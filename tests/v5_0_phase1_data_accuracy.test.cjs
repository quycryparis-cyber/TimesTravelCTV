'use strict';
const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const Parser = require('../_work/RC6/SOURCE-PRIVATE/gas/Parser.gs');

function cell(text, number = null, links = []) {
  return { text: String(text ?? ''), number, links, bold: false, background: null };
}

function makeBaseRows(hotelTitle, hotlineB4, websiteB5, extraRows) {
  const rows = [
    [cell('DANH MỤC KHÁCH SẠN'), cell(hotelTitle), cell('TRẠNG THÁI DUYỆT'), cell('Đã duyệt', null, [])],
    [cell(''), cell('★★★★★ 5 sao')],
    [cell(''), cell('Địa chỉ: Việt Nam')],
    [cell('Hotline'), cell(hotlineB4)],
    [cell('Website'), cell(websiteB5)],
    [cell('Thời gian đặt'), cell('01/01/2026 - 31/12/2027')],
    [cell('Thời gian lưu trú'), cell('01/01/2026 - 31/12/2027')],
    [cell('Ngày cập nhật'), cell('15/12/2026')],
    [cell('Người phụ trách'), cell('Linh')],
    [cell('Đối tượng áp dụng'), cell('Khách nội địa')],
    ...extraRows
  ];
  rows[0][3].validation = ['Đang sửa', 'Đã duyệt'];
  return rows;
}

test('v5.0 Đợt 1 — Mục 15: Aliana dining table (250k) & Alba holiday surcharge column (300k) excluded from room minPrice', async () => {
  const { computeSafeMinRoomPrice, quoteStay } = await import('../src/PricingEngine.js');

  // 1. Aliana: dining table parsed as addon_service; room minPrice must be 1,650,000 (NOT 250,000)
  const alianaRows = makeBaseRows('ALIANA BOUTIQUE SAPA 4*', 'Hotline: 0214 377 2268 Website: Đang cập nhật', '', [
    [cell('GIÁ HỢP ĐỒNG 2026')],
    [cell('HẠNG PHÒNG'), cell('Số khách'), cell('NGÀY TRONG TUẦN (VNĐ/phòng/đêm)'), cell('CUỐI TUẦN (VNĐ/phòng/đêm)')],
    [cell('Deluxe Window'), cell('2 NL'), cell('1.650.000', 1650000), cell('1.850.000', 1850000)],
    [cell('')],
    [cell('BẢNG GIÁ DỊCH VỤ ĂN UỐNG ĐẶT THÊM')],
    [cell('HẠNG PHÒNG'), cell('Số khách'), cell('GIÁ (VNĐ/người/đêm)')],
    [cell('Ăn sáng đặt thêm'), cell('1 NL'), cell('250.000', 250000)]
  ]);
  const parsedAliana = Parser.parse({ gid: 101, name: 'SP_ALIANA', rows: alianaRows, merges: [] });
  assert.equal(parsedAliana.metadata.hotline, '0214 377 2268');
  assert.equal(parsedAliana.metadata.website, null);
  const diningProg = parsedAliana.programs.find(p => /ĂN UỐNG/i.test(p.label));
  assert.equal(diningProg.kind, 'addon_service');

  const alianaHotel = {
    status: 'PUBLISHED',
    hotelName: 'ALIANA BOUTIQUE SAPA 4*',
    minPrice: 250000,
    programs: [
      {
        title: 'GIÁ HỢP ĐỒNG 2026',
        kind: 'contract',
        prices: [{ rows: [{ room: 'Deluxe Window', occupancy: '2 NL', rates: [{ amount: 1650000, unit: 'VND/room/night', colLabel: 'NGÀY TRONG TUẦN', cellStatus: 'PRICE' }] }] }]
      },
      {
        title: 'BẢNG GIÁ DỊCH VỤ ĂN UỐNG ĐẶT THÊM',
        kind: 'other',
        prices: [{ rows: [{ room: 'Ăn sáng đặt thêm', occupancy: '2 NL', rates: [{ amount: 250000, unit: 'VND/person/night', colLabel: 'GIÁ', cellStatus: 'PRICE' }] }] }]
      }
    ]
  };
  assert.equal(computeSafeMinRoomPrice(alianaHotel), 1650000);

  // 2. Alba: "PHỤ THU LỄ/TẾT" 300k sitting right next to room rate columns must be marked isSupplement & excluded
  const albaRows = makeBaseRows('ALBA WELLNESS VALLEY BY FUSION 5*', 'Hotline: 0234 355 6677', 'Website: https://albawellnessvalley.com', [
    [cell('HỢP ĐỒNG 2026 - 2027')],
    [cell('HẠNG PHÒNG'), cell('Số khách'), cell('Phòng đơn SGL'), cell('Phòng đôi DBL/TWN'), cell('PHỤ THU LỄ/TẾT')],
    [cell('Deluxe'), cell('2 NL'), cell('2.050.000', 2050000), cell('2.450.000', 2450000), cell('300.000', 300000)]
  ]);
  const parsedAlba = Parser.parse({ gid: 102, name: 'HUE_ALBA', rows: albaRows, merges: [] });
  const albaCols = parsedAlba.programs[0].prices[0].columns;
  const holidaySurchargeCol = albaCols.find(c => /PHỤ THU LỄ/i.test(c.labels.join(' ')));
  assert.equal(holidaySurchargeCol.isSupplement, true);
  assert.equal(holidaySurchargeCol.rate, false);

  const albaHotel = {
    status: 'PUBLISHED',
    hotelName: 'ALBA WELLNESS VALLEY BY FUSION 5*',
    programs: [{
      title: 'HỢP ĐỒNG 2026 - 2027',
      kind: 'contract',
      prices: [{
        rows: [{
          room: 'Deluxe',
          occupancy: '2 NL',
          rates: [
            { amount: 2050000, unit: 'VND/room/night', colLabel: 'Flash Sales', cellStatus: 'PRICE', period: { periods: [{ from: '2026-11-01', to: '2027-10-31', conflict: false }], blackouts: [], weekdayCodes: [] } },
            { amount: 300000, unit: 'VND/room/night', colLabel: 'PHỤ THU LỄ/TẾT', cellStatus: 'PRICE', period: { periods: [{ from: '2026-11-01', to: '2027-10-31', conflict: false }], blackouts: [], weekdayCodes: [] } }
          ]
        }]
      }]
    }]
  };
  assert.equal(computeSafeMinRoomPrice(albaHotel), 2050000);
  const q = quoteStay(albaHotel, { from: '2027-02-15', to: '2027-02-17', rooms: 1, adults: 2, childAges: [], market: 'domestic', segment: 'FIT', markup: 0 }, { allowReference: true });
  assert.equal(q.offers[0].nights[0].perUnitBase, 2050000);
});

test('v5.0 Đợt 1 — Mục 1: Prince COMMITMENT 2027 (no false OVERLAPPING_PERIODS) & Child Policy header separation', () => {
  const princeRows = makeBaseRows('PRINCE HOTEL 5*', 'Hotline: 0236 123 4567 Website: princehoteldanang.com', '', [
    [cell('COMMITMENT 2027')],
    [cell('HẠNG PHÒNG'), cell('Số khách'), cell('COMMIT NỘI ĐỊA · MÙA THƯỜNG 01/01 - 31/03/2027 TRỪ LỄ TẾT'), cell('CÁC NGÀY LỄ 01/01/2027 05/02 - 09/02/2027')],
    [cell('Superior City View'), cell('2 khách'), cell('1.600.000', 1600000), cell('1.900.000', 1900000)],
    [cell('')],
    [cell('CHÍNH SÁCH TRẺ EM')],
    [cell('Độ tuổi'), cell('Ăn sáng / Ngủ chung'), cell('Giường phụ kèm sáng')],
    [cell('Trẻ em dưới 6 tuổi'), cell('Miễn Phí'), cell('450.000 (Tùy chọn)')],
    [cell('Trẻ em từ 6–11 tuổi'), cell('200.000'), cell('450.000 (Tùy chọn)')]
  ]);
  const parsed = Parser.parse({ gid: 103, name: 'DN_PRINCE', rows: princeRows, merges: [] });
  assert.equal(parsed.metadata.hotline, '0236 123 4567');
  assert.equal(parsed.metadata.website, 'https://princehoteldanang.com');

  const commitProg = parsed.programs[0];
  assert.equal(commitProg.pricingLocks.some(l => /OVERLAP/.test(l.code)), false, 'TRỪ LỄ TẾT should inherit holiday blackouts and avoid false OVERLAP');
  const child0 = commitProg.children[0].text;
  assert.ok(!/Miễn\s*Phí\s*:\s*450\.000/i.test(child0), `Must not glue Miễn Phí: 450.000, got: ${child0}`);
  assert.ok(child0.includes('Ăn sáng / Ngủ chung: Miễn Phí') && child0.includes('Giường phụ kèm sáng: 450.000'));
});

test('v5.0 Đợt 1 — Mục 10 & 13: Meliá Vinpearl HP separates Package 01 (BB) from Package 02 (HB) + Hotline/Website split', async () => {
  const { splitHotlineAndWebsite, formatChildPolicyLine, extractStructuredIncludesAndOffers } = await import('../src/views/BenchmarkHub.js');

  // Mục 13 Hotline vs Website split
  const h1 = splitHotlineAndWebsite('19000 88882 Website: mandalahotels.com.vn', null);
  assert.equal(h1.hotline, '19000 88882');
  assert.equal(h1.website, 'https://mandalahotels.com.vn');
  const h2 = splitHotlineAndWebsite('0214 377 2268 Website: Đang cập nhật', null);
  assert.equal(h2.hotline, '0214 377 2268');
  assert.equal(h2.website, '');

  // Mục 1 Legacy child policy safeguard
  const chFix = formatChildPolicyLine('Trẻ em dưới 6 tuổi — Miễn Phí: 450.000 (Tùy chọn)');
  assert.ok(!/Miễn\s*Phí\s*:\s*450\.000/i.test(chFix));
  assert.ok(chFix.includes('Ngủ chung (ăn sáng): Miễn Phí') && chFix.includes('Giường phụ kèm sáng: 450.000'));

  // Mục 10 Meliá Vinpearl HP glued blob splitting into Package 01 (BB) vs Package 02 (HB) + Offers separation
  const meliaProg = {
    title: 'FAMILY PACKAGES 01',
    prices: [{ rows: [{ room: 'Deluxe', rates: [
      { amount: 1950000, colLabel: 'FAMILY PACKAGES 01 Room (BB) & Vinwonder ticket' },
      { amount: 2900000, colLabel: 'FAMILY PACKAGES 02 Room (HB) & Vinwonder ticket' }
    ] }] }],
    includes: [{
      text: 'QUYỀN LỢI THEO GÓI — 01 đêm lưu trú cho 02 người lớn và 01 trẻ em dưới 06 tuổi đã bao gồm bữa sáng · Miễn phí vé vui chơi Safari & Game tại Vinwonder cho 02 người lớn và 01 trẻ em dưới 06 tuổi, cao dưới 1m40. · Ưu đãi giảm 20% các dịch vụ tại khách sạn trong thời gian lưu trú · Miễn phí sử dụng bể bơi: 01 đêm lưu trú cho 02 người lớn và 01 trẻ em dưới 06 tuổi đã bao gồm bữa sáng · Miễn phí vé vui chơi Safari & Game tại Vinwonder cho 02 người lớn và 01 trẻ em dưới 06 tuổi, cao dưới 1m40. · Miễn phí 01 bữa ăn (trưa hoặc tối) theo thực đơn Bếp trưởng cho 02 người lớn và 01 trẻ em dưới 06 tuổi. · Ưu đãi giảm 20% các dịch vụ tại khách sạn trong thời gian lưu trú · Miễn phí sử dụng bể bơi'
    }]
  };
  const structured = extractStructuredIncludesAndOffers(meliaProg);
  assert.equal(structured.packages.length, 2, 'Must split Package 01 and Package 02 cleanly');
  const pkg1Text = structured.packages[0].groups.flatMap(g => g.items).join(' ');
  const pkg2Text = structured.packages[1].groups.flatMap(g => g.items).join(' ');
  assert.ok(!/Bếp trưởng/i.test(pkg1Text), 'Package 01 (BB) must NOT contain Chef Lunch/Dinner from Package 02');
  assert.ok(/Bếp trưởng/i.test(pkg2Text), 'Package 02 (HB) must contain Chef Lunch/Dinner');
  assert.ok(structured.packages[0].offers.some(o => /giảm 20%/i.test(o)), '20% discount must be separated into offers block');
  assert.ok(structured.packages[0].groups.some(g => g.label === 'Lưu trú & bữa ăn'));
  assert.ok(structured.packages[0].groups.some(g => g.label === 'Vé vui chơi'));
  assert.ok(structured.packages[0].groups.some(g => g.label === 'Tiện ích'));
});

test('v5.0 Đợt 1 — MergedCode.gs syntax & targeted sync helper present', () => {
  const gs = fs.readFileSync(__pWork('RC6', 'SOURCE-PRIVATE', 'gas', 'MergedCode.gs'), 'utf8');
  assert.doesNotThrow(() => new Function(gs), 'MergedCode.gs must pass V8 syntax validation');
  assert.ok(gs.includes('function SYNC_TARGETED_HOTELS_V5'), 'Targeted 45-hotel sync function must be present');
  assert.ok(gs.includes('explicitSurchargeCol'), 'Surcharge column guard must be present in MergedCode.gs');
});
