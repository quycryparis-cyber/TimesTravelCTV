'use strict';
const { resolveWork: __pWork } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const vm = require('node:vm');

function makeGasSandbox(extra = {}) {
  return {
    console,
    Date,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    RegExp,
    Error,
    Utilities: {
      Charset: { UTF_8: 'UTF-8' },
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      computeDigest(_alg, val) {
        return [...crypto.createHash('sha256').update(String(val), 'utf8').digest()];
      },
      computeHmacSha256Signature(val, sec) {
        return [...crypto.createHmac('sha256', String(sec)).update(String(val), 'utf8').digest()];
      },
      formatDate(d) {
        return new Date(d.getTime() + 7 * 3600000).toISOString().slice(0, 10);
      }
    },
    Session: { getScriptTimeZone: () => 'Asia/Ho_Chi_Minh' },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (k === 'CTV_SECRET' ? '0123456789abcdef0123456789abcdef' : '')
      })
    },
    Logger: { log: () => {} },
    ...extra
  };
}
const toPlain = (v) => JSON.parse(JSON.stringify(v));

function loadMergedGasContext(extraSandbox = {}) {
  const mergedPath = __pWork('RC6', 'SOURCE-PRIVATE', 'gas', 'MergedCode.gs');
  const src = fs.readFileSync(mergedPath, 'utf8');
  const ctx = vm.createContext(makeGasSandbox(extraSandbox));
  new vm.Script(src, { filename: 'MergedCode.gs' }).runInContext(ctx);
  return {
    ctx,
    TimesSheet: vm.runInContext('TimesSheet', ctx),
    CTVSync: vm.runInContext('CTVSync', ctx),
    CTV: vm.runInContext('CTV', ctx),
    CTVNative: vm.runInContext('CTVNative', ctx),
    isApprovedPublicWholesaleHeading_: vm.runInContext('isApprovedPublicWholesaleHeading_', ctx),
    isSurchargeOrAddonPriceAnchor_: vm.runInContext('isSurchargeOrAddonPriceAnchor_', ctx),
    SYNC_ALL_BANG_GIA_HOTELS_V65: vm.runInContext('SYNC_ALL_BANG_GIA_HOTELS_V65', ctx),
    SYNC_MAU04_ALL_37_HOTELS: vm.runInContext('SYNC_MAU04_ALL_37_HOTELS', ctx),
    SYNC_MAU04_PRIORITY_8_HOTELS: vm.runInContext('SYNC_MAU04_PRIORITY_8_HOTELS', ctx)
  };
}

function loadStandaloneParserAndSyncContext() {
  const parserPath = __pWork('RC6', 'SOURCE-PRIVATE', 'gas', 'Parser.gs');
  const syncPath = __pWork('RC6', 'SOURCE-PRIVATE', 'gas', 'SyncEngine.gs');
  const ctx = vm.createContext(makeGasSandbox({
    CTV: {
      hash: (v, d) => crypto.createHmac('sha256', '0123456789abcdef0123456789abcdef').update(d + ':' + v).digest('hex'),
      digest: (v) => crypto.createHash('sha256').update(String(v)).digest('hex'),
      props: () => ({ getProperty: () => '' }),
      key: (_cfg, s) => s
    }
  }));
  new vm.Script(fs.readFileSync(parserPath, 'utf8'), { filename: 'Parser.gs' }).runInContext(ctx);
  new vm.Script(fs.readFileSync(syncPath, 'utf8'), { filename: 'SyncEngine.gs' }).runInContext(ctx);
  return {
    TimesSheet: vm.runInContext('TimesSheet', ctx),
    CTVSync: vm.runInContext('CTVSync', ctx),
    isApprovedPublicWholesaleHeading_: vm.runInContext('isApprovedPublicWholesaleHeading_', ctx),
    isSurchargeOrAddonPriceAnchor_: vm.runInContext('isSurchargeOrAddonPriceAnchor_', ctx)
  };
}

function makeCell(text = '', extra = {}) {
  return {
    text: String(text ?? ''),
    number: typeof extra.number === 'number' ? extra.number : null,
    links: extra.links || [],
    bold: Boolean(extra.bold),
    italic: Boolean(extra.italic),
    fontSize: extra.fontSize || 10,
    fontFamily: extra.fontFamily || null,
    background: extra.background || null,
    fg: extra.fg || null,
    align: extra.align || null,
    valign: extra.valign || null,
    wrapStrategy: extra.wrapStrategy || '',
    borders: extra.borders || 0,
    validation: extra.validation
  };
}

function makeRow(vals, minCols = 8) {
  const row = [];
  for (let i = 0; i < Math.max(minCols, vals.length); i++) {
    const v = vals[i];
    if (v && typeof v === 'object' && 'text' in v) row.push(makeCell(v.text, v));
    else row.push(makeCell(v ?? ''));
  }
  return row;
}

const HOLIDAY_DATES_2027_LIST = '01/01; 05–09/02; 30/04–01/05; 29/05, 05/06, 12/06, 19/06, 26/06, 10/07; 24–25/12; 31/12/2027';
const EXPECTED_11_HOLIDAY_SPANS_2027 = [
  '2027-01-01..2027-01-01',
  '2027-02-05..2027-02-09',
  '2027-04-30..2027-05-01',
  '2027-05-29..2027-05-29',
  '2027-06-05..2027-06-05',
  '2027-06-12..2027-06-12',
  '2027-06-19..2027-06-19',
  '2027-06-26..2027-06-26',
  '2027-07-10..2027-07-10',
  '2027-12-24..2027-12-25',
  '2027-12-31..2027-12-31'
];

function buildExact54RowTmsFixture() {
  const rows = Array.from({ length: 54 }, () => makeRow([], 8));

  // Rows 1..10: Hotel metadata (0-indexed 0..9)
  rows[0] = makeRow(['', 'TMS HOTEL DA NANG BEACH', '', '', '', '', 'Trạng thái duyệt', makeCell('Đã duyệt', { validation: ['Đang sửa', 'Đã duyệt'] })]);
  rows[1] = makeRow(['GIÁ CTV TIMES TRAVEL', '★★★★★  |  5 SAO']);
  rows[2] = makeRow(['← DANH MỤC KHÁCH SẠN', 'Địa chỉ: 292 Võ Nguyên Giáp, Ngũ Hành Sơn, Đà Nẵng 550000, Việt Nam']);
  rows[3] = makeRow(['Hotline', '0236 375 5999']);
  rows[4] = makeRow(['Website', 'Website: https://tmshotel.vn/']);
  rows[5] = makeRow(['Thời gian đặt', 'Tactical 2027: 01/11–31/12/2026; Hợp đồng 2027: 01/01–31/12/2027']);
  rows[6] = makeRow(['Thời gian lưu trú', '01/01/2027 - 31/12/2027']);
  rows[7] = makeRow(['Ngày cập nhật', '31/12/2026']);
  rows[8] = makeRow(['Người phụ trách', 'Linh']);
  rows[9] = makeRow(['Đối tượng áp dụng', 'Tất cả thị trường - FIT dưới 10 phòng']);

  // Row 11 (A11:E11): Multi-line >250 char Tactical Offer banner
  const r11Banner = [
    'BẢNG GIÁ KHÁCH SẠN — WHOLESALES TACTICAL OFFER 2027',
    'Thời gian đặt: 01/11–31/12/2026 · Thời gian lưu trú: 01/01–31/12/2027',
    'Áp dụng cho khách lẻ FIT dưới 10 phòng trên toàn bộ thị trường (đã tính sẵn ưu đãi giảm 10% giá hợp đồng ở Kỳ B vào bảng giá CTV).',
    'Không cộng dồn khuyến mãi khác · Đơn vị: VNĐ/phòng/đêm'
  ].join('\n');
  rows[10] = makeRow([makeCell(r11Banner, { bold: true, background: '#114B3C', fg: '#ffffff' })]);

  // Rows 12–13 (A12:A13, B12:B13): 2-row Tactical header
  rows[11] = makeRow([
    makeCell('HẠNG PHÒNG', { bold: true, background: '#0F3D3E', fg: '#ffffff' }),
    makeCell('SỐ KHÁCH', { bold: true, background: '#0F3D3E', fg: '#ffffff' }),
    makeCell('GIÁ KỲ A', { bold: true, background: '#0F3D3E', fg: '#ffffff' }),
    makeCell('GIÁ KỲ B', { bold: true, background: '#0F3D3E', fg: '#ffffff' }),
    makeCell('GHI CHÚ', { bold: true, background: '#0F3D3E', fg: '#ffffff' })
  ]);
  rows[12] = makeRow([
    '',
    '',
    makeCell('01/01–31/03; 01/06–31/08; 24–31/12/2027', { bold: true, background: '#E2E8F0' }),
    makeCell('01/04–31/05; 01/09–23/12/2027', { bold: true, background: '#E2E8F0' }),
    makeCell('VNĐ/phòng/đêm', { bold: true, background: '#E2E8F0' })
  ]);

  // Rows 14–18: 5 Tactical room rows
  rows[13] = makeRow(['Premier Suite City View · 45 m²', '2 NL', makeCell('2.450.000', { number: 2450000 }), makeCell('2.215.000', { number: 2215000 }), 'Ban công riêng']);
  rows[14] = makeRow(['Premier Suite Partial Ocean · 45 m²', '2 NL', makeCell('2.950.000', { number: 2950000 }), makeCell('2.665.000', { number: 2665000 }), 'Hướng biển xéo']);
  rows[15] = makeRow(['Premier Suite Oceanfront · 45 m²', '2 NL', makeCell('3.550.000', { number: 3550000 }), makeCell('3.205.000', { number: 3205000 }), 'Trực diện biển']);
  rows[16] = makeRow(['Family Suite 2-Bedroom Ocean View · 70 m²', '4 NL', makeCell('5.750.000', { number: 5750000 }), makeCell('5.195.000', { number: 5195000 }), '2 phòng ngủ']);
  rows[17] = makeRow(['Grand Suite 2-Bedroom Connecting Ocean View · 80 m²', '4 NL', makeCell('6.250.000', { number: 6250000 }), makeCell('5.645.000', { number: 5645000 }), '2 phòng ngủ nối thông']);

  // Rows 19–22: GIÁ BAO GỒM — TACTICAL OFFER prose (immediately after price table, zero blank row!)
  rows[18] = makeRow([makeCell('GIÁ BAO GỒM — TACTICAL OFFER', { bold: true, background: '#E2E8F0' })]);
  rows[19] = makeRow(['• Bữa sáng buffet hàng ngày cho số khách tiêu chuẩn, thuế VAT và phí phục vụ.']);
  rows[20] = makeRow(['• Nước uống chào đón, khăn lạnh, Wi-Fi, trà, cà phê và nước suối trong phòng hàng ngày.']);
  rows[21] = makeRow(['• Miễn phí sử dụng hồ bơi vô cực tầng thượng và phòng tập thể dục.']);

  // Rows 23–26: Surcharge Table #1 — GIỚI HẠN PHỤ THU — TACTICAL OFFER 2027 (5 cols)
  rows[22] = makeRow([makeCell('GIỚI HẠN PHỤ THU — TACTICAL OFFER 2027', { bold: true, background: '#FEF3C7' })]);
  rows[23] = makeRow([
    makeCell('PHẠM VI', { bold: true, background: '#F8FAFC' }),
    makeCell('ĐỐI TƯỢNG / LOẠI', { bold: true, background: '#F8FAFC' }),
    makeCell('SỐ LƯỢNG TỐI ĐA', { bold: true, background: '#F8FAFC' }),
    makeCell('ĐƠN VỊ', { bold: true, background: '#F8FAFC' }),
    makeCell('ĐIỀU KIỆN', { bold: true, background: '#F8FAFC' })
  ]);
  rows[24] = makeRow(['Tất cả hạng phòng', 'Trẻ em dưới 12 tuổi ngủ chung', '2', 'trẻ/phòng', 'Ngủ chung giường với bố mẹ']);
  rows[25] = makeRow(['Premier / Family / Grand Suite', 'Giường phụ (Extra bed)', '1', 'giường/phòng', 'Bắt buộc cho khách từ 12 tuổi trở lên']);

  // Rows 27–30: Surcharge Table #2 — BẢNG GIÁ PHỤ THU — TACTICAL OFFER 2027 (trailing \t\t\t\t\t on R27, A29:A30 & E29:E30 vertical merges!)
  rows[26] = makeRow([makeCell('BẢNG GIÁ PHỤ THU — TACTICAL OFFER 2027\t\t\t\t\t', { bold: true, background: '#FEF3C7' })]);
  rows[27] = makeRow([
    makeCell('ĐỐI TƯỢNG', { bold: true, background: '#F8FAFC' }),
    makeCell('KHOẢN PHỤ THU', { bold: true, background: '#F8FAFC' }),
    makeCell('ĐƠN GIÁ (VND)', { bold: true, background: '#F8FAFC' }),
    makeCell('ĐƠN VỊ', { bold: true, background: '#F8FAFC' }),
    makeCell('CHÍNH SÁCH / NGÀY ÁP DỤNG', { bold: true, background: '#F8FAFC' })
  ]);
  rows[28] = makeRow([
    'Phụ thu Lễ tết, cao điểm',
    'Premier Suite',
    makeCell('450.000', { number: 450000 }),
    'phòng/đêm',
    `${HOLIDAY_DATES_2027_LIST}. Tối thiểu 2 đêm`
  ]);
  rows[29] = makeRow([
    '',
    'Family Suite & Grand Suite',
    makeCell('650.000', { number: 650000 }),
    'phòng/đêm',
    ''
  ]);

  // Row 31: Blank separator row
  rows[30] = makeRow([]);

  // Row 32 (A32:E32): Program 2 banner — Contract Wholesale 2027
  rows[31] = makeRow([makeCell(
    'BẢNG GIÁ KHÁCH SẠN — HỢP ĐỒNG WHOLESALE 2027 · FIT ALL MARKETS\nThời gian đặt & lưu trú: 01/01–31/12/2027 · FIT dưới 10 phòng · Giá Lễ/Tết đã bao gồm phụ thu lễ tết',
    { bold: true, background: '#114B3C', fg: '#ffffff' }
  )]);

  // Rows 33–34 (A33:A34, B33:B34, C33:D33, C34:D34): 2-row Contract header
  rows[32] = makeRow([
    makeCell('HẠNG PHÒNG', { bold: true, background: '#0F3D3E', fg: '#ffffff' }),
    makeCell('SỐ KHÁCH', { bold: true, background: '#0F3D3E', fg: '#ffffff' }),
    makeCell('GIÁ HỢP ĐỒNG', { bold: true, background: '#0F3D3E', fg: '#ffffff' }),
    '',
    makeCell('GIÁ LỄ/TẾT', { bold: true, background: '#0F3D3E', fg: '#ffffff' })
  ]);
  rows[33] = makeRow([
    '',
    '',
    makeCell('01/01–31/12/2027 (trừ ngày lễ)', { bold: true, background: '#E2E8F0' }),
    '',
    makeCell(HOLIDAY_DATES_2027_LIST, { bold: true, background: '#E2E8F0' })
  ]);

  // Rows 35–39 (C35:D35..C39:D39): 5 Contract room rows
  rows[34] = makeRow(['Premier Suite City View · 45 m²', '2 NL', makeCell('2.450.000', { number: 2450000 }), '', makeCell('2.900.000', { number: 2900000 })]);
  rows[35] = makeRow(['Premier Suite Partial Ocean · 45 m²', '2 NL', makeCell('2.950.000', { number: 2950000 }), '', makeCell('3.400.000', { number: 3400000 })]);
  rows[36] = makeRow(['Premier Suite Oceanfront · 45 m²', '2 NL', makeCell('3.550.000', { number: 3550000 }), '', makeCell('4.000.000', { number: 4000000 })]);
  rows[37] = makeRow(['Family Suite 2-Bedroom Ocean View · 70 m²', '4 NL', makeCell('5.750.000', { number: 5750000 }), '', makeCell('6.400.000', { number: 6400000 })]);
  rows[38] = makeRow(['Grand Suite 2-Bedroom Connecting Ocean View · 80 m²', '4 NL', makeCell('6.250.000', { number: 6250000 }), '', makeCell('6.900.000', { number: 6900000 })]);

  // Rows 40–43: GIÁ BAO GỒM — HỢP ĐỒNG 2027 prose
  rows[39] = makeRow([makeCell('GIÁ BAO GỒM — HỢP ĐỒNG 2027', { bold: true, background: '#E2E8F0' })]);
  rows[40] = makeRow(['• Bữa sáng buffet tiêu chuẩn, thuế VAT và phí phục vụ.']);
  rows[41] = makeRow(['• Miễn phí Wi-Fi tốc độ cao, nước uống chào đón và nước suối đặt phòng mỗi ngày.']);
  rows[42] = makeRow(['• Miễn phí hồ bơi vô cực tầng thượng và phòng tập gym.']);

  // Rows 44–48: Surcharge Table #3 — BẢNG GIÁ PHỤ THU — HỢP ĐỒNG 2027 (subtitle contains HỢP ĐỒNG!)
  rows[43] = makeRow([makeCell('BẢNG GIÁ PHỤ THU — HỢP ĐỒNG 2027', { bold: true, background: '#FEF3C7' })]);
  rows[44] = makeRow([
    makeCell('ĐỐI TƯỢNG', { bold: true, background: '#F8FAFC' }),
    makeCell('KHOẢN PHỤ THU', { bold: true, background: '#F8FAFC' }),
    makeCell('ĐƠN GIÁ (VND)', { bold: true, background: '#F8FAFC' }),
    makeCell('ĐƠN VỊ', { bold: true, background: '#F8FAFC' }),
    makeCell('CHÍNH SÁCH / NGÀY ÁP DỤNG', { bold: true, background: '#F8FAFC' })
  ]);
  rows[45] = makeRow(['Trẻ dưới 6 tuổi', 'Ngủ chung giường với bố mẹ', 'Miễn phí', 'trẻ/đêm', 'Bao gồm ăn sáng']);
  rows[46] = makeRow(['Trẻ 6–dưới 12 tuổi', 'Phụ thu ngủ chung kèm ăn sáng', makeCell('350.000', { number: 350000 }), 'trẻ/đêm', 'Tối đa 2 trẻ dưới 12 tuổi/phòng']);
  rows[47] = makeRow(['Từ 12 tuổi / người lớn thêm', 'Giường phụ (Extra bed) kèm ăn sáng', makeCell('750.000', { number: 750000 }), 'giường/đêm', 'Bắt buộc kê giường phụ']);

  // Rows 49–54: ĐIỀU KIỆN ÁP DỤNG + THÔNG TIN LƯU TRÚ
  rows[48] = makeRow([makeCell('ĐIỀU KIỆN ÁP DỤNG', { bold: true, background: '#E2E8F0' })]);
  rows[49] = makeRow(['• Giai đoạn Lễ/Tết và cao điểm DIFF yêu cầu lưu trú tối thiểu 2 đêm liên tiếp.']);
  rows[50] = makeRow(['• Thanh toán 100% trước khi nhận phòng; giai đoạn Lễ/Tết không hoàn hủy.']);
  rows[51] = makeRow([makeCell('THÔNG TIN LƯU TRÚ', { bold: true, background: '#E2E8F0' })]);
  rows[52] = makeRow([makeCell('Giờ nhận phòng', { bold: true }), '14:00']);
  rows[53] = makeRow([makeCell('Giờ trả phòng', { bold: true }), '11:00']);

  const merges = [
    'A11:E11', 'A12:A13', 'B12:B13',
    'A29:A30', 'E29:E30',
    'A32:E32', 'A33:A34', 'B33:B34',
    'C33:D33', 'C34:D34',
    'C35:D35', 'C36:D36', 'C37:D37', 'C38:D38', 'C39:D39'
  ];

  assert.equal(rows.length, 54, 'TMS fixture must be exactly 54 rows');
  assert.ok(r11Banner.length > 250 && r11Banner.length <= 600, `R11 multi-line banner must be 251..600 chars (got ${r11Banner.length})`);
  return { gid: 189729657, title: 'ĐN_TMS HOTEL BEACH 5*', hidden: false, rows, merges };
}

// ============================================================================
// 1. Generalized Public BẢNG GIÁ / WHOLESALE Heading Security & Parity (3 files)
// ============================================================================
test('v6.11.65 [1/6] Generalized Public BẢNG GIÁ / WHOLESALE heading rule stays 100% in sync across MergedCode.gs, Parser.gs, and SyncEngine.gs with zero internal leak', () => {
  const merged = loadMergedGasContext();
  const standalone = loadStandaloneParserAndSyncContext();

  const longBanner280 = [
    'BẢNG GIÁ KHÁCH SẠN — HỢP ĐỒNG WHOLESALE 2027 · FIT ALL MARKETS',
    'Thời gian đặt: 01/11/2026 - 31/12/2027 · Lưu trú: 01/01/2027 - 31/12/2027',
    'Áp dụng khách lẻ FIT dưới 10 phòng cho mọi thị trường. Giá đã bao gồm bữa sáng buffet hàng ngày, thuế giá trị gia tăng và phí phục vụ.'
  ].join('\n');
  assert.ok(longBanner280.length > 250 && longBanner280.length <= 600);

  const allowed = [
    'CHƯƠNG TRÌNH WHOLESALE 2026–2027',
    'BẢNG GIÁ WHOLESALE 2026–2027',
    'II. CHƯƠNG TRÌNH WHOLESALE 2026–2027',
    'BẢNG GIÁ KHÁCH SẠN — WHOLESALES TACTICAL OFFER 2027',
    'BẢNG GIÁ KHÁCH SẠN — HỢP ĐỒNG WHOLESALE 2027 · FIT ALL MARKETS',
    'HỢP ĐỒNG WHOLESALE 2027',
    'GÓI PHÒNG WHOLESALE 2027',
    'COMBO WHOLESALE 2027',
    'PACKAGE WHOLESALE 2027',
    'TARIFF WHOLESALE 2027',
    longBanner280
  ];

  const blocked = [
    'Wholesale',
    'Wholesale rate 2026',
    'Giá NET wholesale',
    'Wholesale nội bộ',
    'CHƯƠNG TRÌNH WHOLESALE NET 2026',
    'CHƯƠNG TRÌNH WHOLESALE NETT 2026',
    'BẢNG GIÁ WHOLESALE NỘI BỘ 2026',
    'CHƯƠNG TRÌNH WHOLESALE GIÁ VỐN',
    'CHƯƠNG TRÌNH WHOLESALE HOA HỒNG',
    'BẢNG GIÁ WHOLESALE COMMISSION',
    'BẢNG GIÁ KHÁCH SẠN — HỢP ĐỒNG WHOLESALE 2027\nGhi chú nội bộ: Giá nhập 1.800.000',
    'BẢNG GIÁ KHÁCH SẠN — HỢP ĐỒNG WHOLESALE 2027\nSố tài khoản công ty 123456',
    'BẢNG GIÁ KHÁCH SẠN — HỢP ĐỒNG WHOLESALE 2027\nMã Tourkit: TK-999',
    'BẢNG GIÁ KHÁCH SẠN — HỢP ĐỒNG WHOLESALE 2027\n' + 'A'.repeat(600)
  ];

  for (const env of [merged, standalone]) {
    for (const s of allowed) {
      assert.equal(env.isApprovedPublicWholesaleHeading_(s), true, `Must allow: ${s.slice(0, 80)}`);
      assert.equal(env.CTVSync.isApprovedPublicWholesaleHeading_(s), true, `CTVSync must allow: ${s.slice(0, 80)}`);
      assert.equal(env.CTVSync.isPrivateMirrorText_(s), false, `isPrivateMirrorText_ must allow: ${s.slice(0, 80)}`);
      assert.ok(env.CTVSync.safe(s, 700).length > 0, `CTVSync.safe must allow: ${s.slice(0, 80)}`);
      assert.ok(env.CTVSync.safeMultilineNote_(s, 700).length > 0, `safeMultilineNote_ must allow: ${s.slice(0, 80)}`);
    }
    for (const s of blocked) {
      assert.equal(env.isApprovedPublicWholesaleHeading_(s), false, `Must BLOCK: ${s.slice(0, 80)}`);
      assert.equal(env.CTVSync.isApprovedPublicWholesaleHeading_(s), false, `CTVSync must BLOCK: ${s.slice(0, 80)}`);
      assert.equal(env.CTVSync.isPrivateMirrorText_(s), true, `isPrivateMirrorText_ must BLOCK: ${s.slice(0, 80)}`);
      assert.equal(env.CTVSync.safe(s, 700), '', `CTVSync.safe must BLOCK: ${s.slice(0, 80)}`);
      assert.equal(env.CTVSync.safeMultilineNote_(s, 700), '', `safeMultilineNote_ must BLOCK: ${s.slice(0, 80)}`);
    }
  }
});

// ============================================================================
// 2. Trailing-Year Date Engine & Leading-Year Rollover Parity
// ============================================================================
test('v6.11.65 [2/6] Trailing-year date parsing resolves all 11 TMS 2027 holiday spans, Kỳ A/B, multi-line trailing /2027, AND preserves 2026->2027 rollover', () => {
  const merged = loadMergedGasContext();
  const standalone = loadStandaloneParserAndSyncContext();

  for (const env of [merged, standalone]) {
    // 11 holiday spans in 2027 with defaultYear = null
    const holSpans = toPlain(env.TimesSheet.dates(HOLIDAY_DATES_2027_LIST, null, null, { lastYear: null, lastMonth: 0 }));
    const holKeys = holSpans.map((sp) => `${sp.from}..${sp.to}`).sort();
    assert.deepEqual(holKeys, EXPECTED_11_HOLIDAY_SPANS_2027);
    assert.ok(holSpans.every((sp) => sp.from.startsWith('2027-') && sp.to.startsWith('2027-')), 'Zero spans may roll over to 2028');

    // Kỳ A & Kỳ B trailing-year spans with defaultYear = null
    const kyA = toPlain(env.TimesSheet.dates('01/01–31/03; 01/06–31/08; 24–31/12/2027', null));
    assert.deepEqual(kyA.map((sp) => `${sp.from}..${sp.to}`).sort(), [
      '2027-01-01..2027-03-31',
      '2027-06-01..2027-08-31',
      '2027-12-24..2027-12-31'
    ]);
    const kyB = toPlain(env.TimesSheet.dates('01/04–31/05; 01/09–23/12/2027', null));
    assert.deepEqual(kyB.map((sp) => `${sp.from}..${sp.to}`).sort(), [
      '2027-04-01..2027-05-31',
      '2027-09-01..2027-12-23'
    ]);

    // Multi-line header where /2027 sits ONLY on the final line
    const multiHol = toPlain(env.TimesSheet.structuredPeriod([
      'GIÁ LỄ/TẾT\n01/01; 05–09/02; 30/04–01/05\n29/05, 05/06, 12/06, 19/06, 26/06, 10/07\n24–25/12; 31/12/2027'
    ], null, null));
    assert.deepEqual(multiHol.periods.map((sp) => `${sp.from}..${sp.to}`).sort(), EXPECTED_11_HOLIDAY_SPANS_2027);

    // Leading-year Dec 2026 -> Jan 2027 rollover must stay intact
    const rollover = toPlain(env.TimesSheet.structuredPeriod([
      '01/12 - 22/12/2026\n08 tháng 01 đến 05 tháng 02\n01 tháng 06 đến 31 tháng 08'
    ], null, null));
    assert.deepEqual(rollover.periods.map((sp) => `${sp.from}..${sp.to}`), [
      '2026-12-01..2026-12-22',
      '2027-01-08..2027-02-05',
      '2027-06-01..2027-08-31'
    ]);
  }
});

// ============================================================================
// 3. Exact 54-Row ĐN_TMS HOTEL BEACH 5* End-to-End Test (MergedCode.gs + Parser.gs + SyncEngine.gs)
// ============================================================================
test('v6.11.65 [3/6] Exact 54-row ĐN_TMS HOTEL BEACH 5*: 2 programs (promo + contract), 100% clean mirror blocks, isRoomRateTable=false on all 3 surcharge tables, vertical-merge Row 30, child routing, holiday blackouts & 0 OVERLAPPING_PERIODS', () => {
  const merged = loadMergedGasContext();
  const standalone = loadStandaloneParserAndSyncContext();
  const fixture = buildExact54RowTmsFixture();

  for (const [envName, env] of [['MergedCode.gs', merged], ['Parser.gs+SyncEngine.gs', standalone]]) {
    const parsedRaw = env.TimesSheet.parse(fixture);
    const parsed = toPlain(parsedRaw);

    // 1. Exactly 2 distinct programs: promo (Tactical Offer) + contract (Hợp đồng Wholesale)
    assert.equal(parsed.programs.length, 2, `${envName}: must parse exactly 2 distinct programs`);
    assert.equal(parsed.programs[0].kind, 'promo', `${envName}: Program 1 (Tactical Offer) must be 'promo'`);
    assert.match(parsed.programs[0].label, /^BẢNG GIÁ KHÁCH SẠN — WHOLESALES TACTICAL OFFER 2027/);
    assert.equal(parsed.programs[1].kind, 'contract', `${envName}: Program 2 (Hợp đồng Wholesale) must be 'contract'`);
    assert.match(parsed.programs[1].label, /^BẢNG GIÁ KHÁCH SẠN — HỢP ĐỒNG WHOLESALE 2027 · FIT ALL MARKETS/);

    // 2. Program 1 (Tactical): Kỳ A & Kỳ B exact 2027 spans + 5 rooms
    const p1Tbl = parsed.programs[0].prices[0];
    assert.equal(p1Tbl.rows.length, 5, `${envName}: Tactical must have 5 rooms`);
    const colKyA = p1Tbl.columns.find((c) => c.column === 'C');
    const colKyB = p1Tbl.columns.find((c) => c.column === 'D');
    assert.deepEqual(colKyA.period.periods.map((sp) => `${sp.from}..${sp.to}`).sort(), [
      '2027-01-01..2027-03-31',
      '2027-06-01..2027-08-31',
      '2027-12-24..2027-12-31'
    ], `${envName}: Tactical Kỳ A must resolve all 3 spans in 2027`);
    assert.deepEqual(colKyB.period.periods.map((sp) => `${sp.from}..${sp.to}`).sort(), [
      '2027-04-01..2027-05-31',
      '2027-09-01..2027-12-23'
    ], `${envName}: Tactical Kỳ B must resolve all 2 spans in 2027`);

    // 3. Program 1 vertical-merge inheritance on Row 30 (A29:A30 & E29:E30)
    const r29Entry = parsed.programs[0].surcharges.find((x) => /Premier Suite/.test(x.text) && /450\.000/.test(x.text));
    const r30Entry = parsed.programs[0].surcharges.find((x) => /Family Suite & Grand Suite/.test(x.text) && /650\.000/.test(x.text));
    assert.ok(r29Entry, `${envName}: Row 29 Premier Suite 450.000 surcharge must exist`);
    assert.ok(r30Entry, `${envName}: Row 30 Family Suite & Grand Suite 650.000 surcharge must exist`);
    assert.equal(r30Entry.cell, 'A30', `${envName}: Row 30 must preserve merged Col A letter`);
    assert.match(r30Entry.text, /Phụ thu Lễ tết, cao điểm/, `${envName}: Row 30 must inherit Col A from A29:A30`);
    assert.match(r30Entry.text, /01\/01; 05–09\/02;.*31\/12\/2027/, `${envName}: Row 30 must inherit full 2027 holiday dates from E29:E30`);
    assert.match(r30Entry.text, /Tối thiểu 2 đêm/, `${envName}: Row 30 must inherit min-nights policy from E29:E30`);

    // 4. Program 2 (Contract): C33:D33/C34:D34/C35:D35..C39:D39 merged standard rate + E GIÁ LỄ/TẾT
    const p2Tbl = parsed.programs[1].prices[0];
    assert.equal(p2Tbl.rows.length, 5, `${envName}: Contract must have 5 rooms`);
    const p2StdCol = p2Tbl.columns.find((c) => c.column === 'C');
    const p2HolCol = p2Tbl.columns.find((c) => c.column === 'E');
    assert.deepEqual(p2StdCol.period.periods.map((sp) => `${sp.from}..${sp.to}`), ['2027-01-01..2027-12-31']);
    assert.deepEqual(p2HolCol.period.periods.map((sp) => `${sp.from}..${sp.to}`).sort(), EXPECTED_11_HOLIDAY_SPANS_2027, `${envName}: Contract GIÁ LỄ/TẾT must resolve all 11 2027 spans`);
    assert.deepEqual(p2StdCol.period.blackouts.map((sp) => `${sp.from}..${sp.to}`).sort(), EXPECTED_11_HOLIDAY_SPANS_2027, `${envName}: Contract (trừ ngày lễ) must inherit all 11 holiday spans as blackouts`);

    // Zero OVERLAPPING_PERIODS or OVERLAP_* locks on BOTH programs!
    for (const pr of parsed.programs) {
      const overlapLocks = (pr.pricingLocks || []).filter((l) => /OVERLAP/i.test(l.code));
      assert.deepEqual(overlapLocks, [], `${envName}: Program ${pr.label} must have ZERO OVERLAPPING_PERIODS locks`);
    }

    // 5. Program 2 child & extra-bed rows in BẢNG GIÁ PHỤ THU — HỢP ĐỒNG 2027 routed into BOTH surcharges & children (deduped)
    assert.ok(parsed.programs[1].children.some((x) => /Trẻ dưới 6 tuổi.*Miễn phí/i.test(x.text)), `${envName}: child <6 must be in current.children`);
    assert.ok(parsed.programs[1].children.some((x) => /Trẻ 6–dưới 12 tuổi.*350\.000/i.test(x.text)), `${envName}: child 6-12 must be in current.children`);
    assert.ok(parsed.programs[1].children.some((x) => /Từ 12 tuổi.*750\.000/i.test(x.text)), `${envName}: extra bed >=12 must be in current.children`);
    // Limit rows must NOT pollute current.children
    assert.equal(parsed.programs[0].children.some((x) => /SỐ LƯỢNG TỐI ĐA/i.test(x.text)), false, `${envName}: limit table must not pollute current.children`);

    // 6. Public model & sheetMirror assertions
    const pubRaw = env.CTVSync.publicModel(parsedRaw, 189729657, null, { skipDriveExtraction: true });
    const pub = toPlain(pubRaw);
    assert.equal(pub.programs.length, 2, `${envName}: publicModel must expose both programs`);
    assert.equal(pub.programs[0].kind, 'promo');
    assert.equal(pub.programs[1].kind, 'contract');
    assert.equal(pub.programs[0].reviewLocks.filter((c) => /OVERLAP/i.test(c)).length, 0);
    assert.equal(pub.programs[1].reviewLocks.filter((c) => /OVERLAP/i.test(c)).length, 0);

    const blocks = pub.sheetMirror.blocks;
    // Exactly 2 program_banner blocks (Tactical >250 chars + Contract Wholesale)
    const banners = blocks.filter((b) => b.type === 'program_banner');
    assert.equal(banners.length, 2, `${envName}: sheetMirror must emit exactly 2 program_banner blocks`);
    assert.match(banners[0].text, /^BẢNG GIÁ KHÁCH SẠN — WHOLESALES TACTICAL OFFER 2027/);
    assert.ok(banners[0].text.length > 250, `${envName}: full >250-char multi-line banner must be preserved in sheetMirror`);
    assert.match(banners[1].text, /^BẢNG GIÁ KHÁCH SẠN — HỢP ĐỒNG WHOLESALE 2027 · FIT ALL MARKETS/);

    // Clean separation of GIÁ BAO GỒM prose (section_header + text_block, NEVER inside room table)
    for (const incTitle of ['GIÁ BAO GỒM — TACTICAL OFFER', 'GIÁ BAO GỒM — HỢP ĐỒNG 2027']) {
      const idx = blocks.findIndex((b) => b.type === 'section_header' && b.text === incTitle);
      assert.ok(idx >= 0, `${envName}: ${incTitle} must be a section_header`);
      assert.equal(blocks[idx + 1]?.type, 'text_block', `${envName}: prose under ${incTitle} must be a clean text_block`);
    }

    // All 3 surcharge/limit headers MUST be section_header (NEVER program_banner!) with trailing \t stripped on R27
    for (const secTitle of [
      'GIỚI HẠN PHỤ THU — TACTICAL OFFER 2027',
      'BẢNG GIÁ PHỤ THU — TACTICAL OFFER 2027',
      'BẢNG GIÁ PHỤ THU — HỢP ĐỒNG 2027'
    ]) {
      assert.ok(
        blocks.some((b) => b.type === 'section_header' && b.text === secTitle),
        `${envName}: ${secTitle} must be a clean section_header`
      );
      assert.equal(
        blocks.some((b) => b.type === 'program_banner' && b.text.includes(secTitle)),
        false,
        `${envName}: ${secTitle} must NEVER be a program_banner`
      );
    }

    // Exactly 5 tables total: 2 room-rate tables (isRoomRateTable: true) + 3 surcharge/limit tables (isRoomRateTable: false)
    const tables = blocks.filter((b) => b.type === 'table');
    assert.equal(tables.length, 5, `${envName}: sheetMirror must preserve all 5 separate tables without cross-table coalescing`);
    const roomTables = tables.filter((t) => t.isRoomRateTable === true);
    const nonRoomTables = tables.filter((t) => t.isRoomRateTable === false);
    assert.equal(roomTables.length, 2, `${envName}: exactly 2 room-rate tables`);
    assert.equal(nonRoomTables.length, 3, `${envName}: ALL 3 surcharge/limit tables (incl. Row 44 HỢP ĐỒNG 2027!) must have isRoomRateTable: false`);

    // Specifically verify the table right after Row 44 BẢNG GIÁ PHỤ THU — HỢP ĐỒNG 2027 has isRoomRateTable === false and zero m:1 flags
    const r44Idx = blocks.findIndex((b) => b.type === 'section_header' && b.text === 'BẢNG GIÁ PHỤ THU — HỢP ĐỒNG 2027');
    assert.equal(blocks[r44Idx + 1]?.type, 'table');
    assert.equal(blocks[r44Idx + 1]?.isRoomRateTable, false, `${envName}: Row 44 table must have isRoomRateTable: false even with HỢP ĐỒNG subtitle`);
    assert.equal(
      blocks[r44Idx + 1].rows.some((rw) => rw.some((c) => c && c.m === 1)),
      false,
      `${envName}: Row 44 surcharge table must have ZERO m:1 room markup flags`
    );

    // Pre-write guard passes with 0 auditWarnings
    const guardRes = toPlain(env.CTVSync.assertHotelMirrorPreWriteGuard_(pubRaw, pubRaw.sheetMirror));
    assert.equal(guardRes.ok, true);
    assert.deepEqual(guardRes.auditWarnings, []);
  }
});

// ============================================================================
// 4. Anchor Mutual Exclusion & Addon vs Surcharge Program Routing
// ============================================================================
test('v6.11.65 [4/6] Universal anchor classifiers cleanly separate room-rate anchors, surcharge anchors, addon_service anchors, and non-price narrative headers', () => {
  const { TimesSheet, CTVSync, isSurchargeOrAddonPriceAnchor_ } = loadMergedGasContext();

  // Surcharge & addon anchors MUST return true for isSurchargeOrAddonPriceAnchor_ and false for isRoomRatePriceAnchor_
  const nonRoomAnchors = [
    'BẢNG GIÁ PHỤ THU — HỢP ĐỒNG 2027',
    'II. BẢNG GIÁ PHỤ THU — TACTICAL OFFER 2027',
    'BẢNG GIÁ CHÍNH SÁCH TRẺ EM 2027',
    'BẢNG GIÁ TRẺ EM & GIƯỜNG PHỤ',
    'BẢNG GIÁ GIƯỜNG PHỤ 2027',
    'BẢNG GIÁ EXTRA BED 2027',
    'BẢNG GIÁ BỮA ĂN & BUFFET 2027',
    'BẢNG GIÁ TIỆC TỐI GALA DINNER',
    'BẢNG GIÁ SPA 2027',
    'BẢNG GIÁ XE ĐƯA ĐÓN SÂN BAY',
    'BẢNG GIÁ DỊCH VỤ BỔ SUNG 2027',
    'BẢNG GIÁ LỄ/TẾT — PHỤ THU 2027'
  ];
  for (const h of nonRoomAnchors) {
    assert.equal(isSurchargeOrAddonPriceAnchor_(h), true, `Must be surcharge/addon anchor: ${h}`);
    assert.equal(CTVSync.isRoomRatePriceAnchor_(h), false, `Must NOT be room-rate anchor: ${h}`);
  }

  // Room-rate anchors MUST return false for isSurchargeOrAddonPriceAnchor_ and true for isRoomRatePriceAnchor_
  const roomAnchors = [
    'BẢNG GIÁ KHÁCH SẠN — WHOLESALES TACTICAL OFFER 2027',
    'BẢNG GIÁ KHÁCH SẠN — HỢP ĐỒNG WHOLESALE 2027 · FIT ALL MARKETS',
    'BẢNG GIÁ PHÒNG 2027',
    'BẢNG GIÁ GÓI — FAMILY PACKAGE 2027',
    'BẢNG GIÁ LỄ/TẾT 2027',
    'CHƯƠNG TRÌNH WHOLESALE 2026–2027',
    'TARIFF 2027'
  ];
  for (const h of roomAnchors) {
    assert.equal(isSurchargeOrAddonPriceAnchor_(h), false, `Must NOT be surcharge/addon anchor: ${h}`);
    assert.equal(CTVSync.isRoomRatePriceAnchor_(h), true, `Must be room-rate anchor: ${h}`);
  }

  // Verify addon_service (BẢNG GIÁ BỮA ĂN) creates its own addon_service program while BẢNG GIÁ PHỤ THU stays attached to active room program
  const rows = Array.from({ length: 24 }, () => makeRow([], 6));
  rows[0] = makeRow(['', 'TEST RESORT 5*', '', '', 'Trạng thái duyệt', makeCell('Đã duyệt', { validation: ['Đang sửa', 'Đã duyệt'] })]);
  rows[2] = makeRow(['← DANH MỤC KHÁCH SẠN', 'Địa chỉ: Đà Nẵng']);
  rows[4] = makeRow(['Website', 'Website: https://example.com']);
  rows[10] = makeRow([makeCell('BẢNG GIÁ KHÁCH SẠN — HỢP ĐỒNG 2027', { bold: true })]);
  rows[11] = makeRow([makeCell('HẠNG PHÒNG', { bold: true }), makeCell('SỐ KHÁCH', { bold: true }), makeCell('01/01–31/12/2027', { bold: true })]);
  rows[12] = makeRow(['Deluxe', '2 NL', makeCell('2.000.000', { number: 2000000 })]);
  rows[13] = makeRow([makeCell('BẢNG GIÁ PHỤ THU — HỢP ĐỒNG 2027', { bold: true })]);
  rows[14] = makeRow(['ĐỐI TƯỢNG', 'KHOẢN PHỤ THU', 'ĐƠN GIÁ', 'ĐƠN VỊ', 'CHÍNH SÁCH / NGÀY ÁP DỤNG']);
  rows[15] = makeRow(['Phụ thu Lễ', 'Deluxe', makeCell('500.000', { number: 500000 }), 'phòng/đêm', '01/01/2027']);
  rows[16] = makeRow([]);
  rows[17] = makeRow([makeCell('BẢNG GIÁ BỮA ĂN 2027', { bold: true })]);
  rows[18] = makeRow([makeCell('DỊCH VỤ', { bold: true }), makeCell('01/01–31/12/2027 (VNĐ/người/bữa)', { bold: true })]);
  rows[19] = makeRow(['Buffet tối', makeCell('650.000', { number: 650000 })]);

  const parsed = TimesSheet.parse({ gid: 99001, title: 'ĐN_TEST RESORT 5*', hidden: false, rows, merges: [] });
  assert.equal(parsed.programs.length, 2);
  assert.equal(parsed.programs[0].kind, 'contract');
  assert.equal(parsed.programs[0].surcharges.length, 1);
  assert.equal(parsed.programs[1].kind, 'addon_service');
});

// ============================================================================
// 5. Internal Data Leak Protection (NET / nội bộ / giá vốn / hoa hồng / STK)
// ============================================================================
test('v6.11.65 [5/6] Zero internal leak in programs[] and sheetMirror when malicious NET/wholesale/nội bộ rows are injected into TMS fixture', () => {
  const { TimesSheet, CTVSync } = loadMergedGasContext();
  const fixture = buildExact54RowTmsFixture();

  // Inject malicious internal rows at the end (including plural WHOLESALES, bare NET, đại lý/CTV NET, and general hoa hồng)
  fixture.rows.push(
    makeRow([makeCell('Giá NET wholesale nội bộ: 1.750.000', { bold: true })]),
    makeRow([makeCell('BẢNG GIÁ WHOLESALE NỘI BỘ 2027', { bold: true })]),
    makeRow(['Chứng từ thanh toán số tài khoản ngân hàng 999888777']),
    makeRow(['CHƯƠNG TRÌNH WHOLESALE HOA HỒNG 15%']),
    makeRow([makeCell('Wholesales rate 2027: 1.500.000', { bold: true })]),
    makeRow([makeCell('BẢNG GIÁ KHÁCH SẠN — WHOLESALES NET 2027', { bold: true })]),
    makeRow([makeCell('BẢNG GIÁ KHÁCH SẠN — WHOLESALES HOA HỒNG 15%', { bold: true })]),
    makeRow(['Giá NET 1.200.000']),
    makeRow(['Giá NET đại lý 1.150.000']),
    makeRow(['Giá NET CTV 1.250.000']),
    makeRow(['hoa hồng 20%'])
  );

  const parsed = TimesSheet.parse(fixture);
  const pub = CTVSync.publicModel(parsed, 189729657, null, { skipDriveExtraction: true });
  const serialized = JSON.stringify(pub);

  assert.doesNotMatch(
    serialized,
    /1\.750\.000|Giá NET wholesale|WHOLESALE NỘI BỘ|999888777|HOA HỒNG 15%|Wholesales rate 2027|1\.500\.000|WHOLESALES NET 2027|Giá NET 1\.200\.000|Giá NET đại lý|1\.150\.000|Giá NET CTV|1\.250\.000|hoa hồng 20%/i
  );
  assert.equal(pub.programs.length, 2, 'Malicious wholesale headings must NOT spawn extra programs');
  assert.equal(CTVSync.isPrivateMirrorText_('VND 2,650,000 Net/người lớn'), false, 'Public Net/người lớn gala text must remain allowed');
  assert.equal(CTVSync.isPrivateMirrorText_('BẢNG GIÁ KHÁCH SẠN — WHOLESALES TACTICAL OFFER 2027'), false, 'Public WHOLESALES TACTICAL OFFER banner must remain allowed');
  assert.equal(CTVSync.isPrivateMirrorText_('Wholesales rate 2027: 1.500.000'), true, 'Plural bare Wholesales rate must be blocked');
  assert.equal(CTVSync.isPrivateMirrorText_('Giá NET 1.200.000'), true, 'Bare Giá NET must be blocked');
  assert.equal(CTVSync.isPrivateMirrorText_('Giá NET đại lý 1.150.000'), true, 'Giá NET đại lý must be blocked');
  assert.equal(CTVSync.isPrivateMirrorText_('hoa hồng 20%'), true, 'General hoa hồng must be blocked');
});

// ============================================================================
// 6. Live Sync Helper SYNC_ALL_BANG_GIA_HOTELS_V65 (cursor-safe + legacy intact)
// ============================================================================
test('v6.11.65 [6/6] SYNC_ALL_BANG_GIA_HOTELS_V65 scans eligible BẢNG GIÁ/WHOLESALE tabs cursor-safely, calls syncDirtyHotelGidsV4_({forceUpsert:true}), and keeps SYNC_MAU04 helpers intact', () => {
  const syncedBatches = [];
  const makeMockSheet = (gid, name, hidden, rowsData) => ({
    getSheetId: () => gid,
    getName: () => name,
    isSheetHidden: () => hidden,
    getLastRow: () => rowsData.length,
    getLastColumn: () => rowsData.reduce((m, r) => Math.max(m, r.length), 0),
    getRange: (_r, _c, nr, nc) => ({
      getDisplayValues: () => rowsData.slice(0, nr).map((r) => Array.from({ length: nc }, (_, i) => String(r[i] || '')))
    })
  });

  const mockSheets = [
    makeMockSheet(101, 'ĐN_TMS HOTEL BEACH 5*', false, [
      ['TMS'], ['5 sao'], ['ĐC'], ['HL'], ['Web'], ['BẢNG GIÁ KHÁCH SẠN — WHOLESALES TACTICAL OFFER 2027']
    ]),
    makeMockSheet(102, 'HUẾ_ANGSANA LĂNG CÔ 5*', false, [
      ['ANGSANA'], ['5 sao'], ['ĐC'], ['HL'], ['Web'], ['CHƯƠNG TRÌNH WHOLESALE 2026–2027']
    ]),
    makeMockSheet(103, 'HN_LEGACY HOTEL 4*', false, [
      ['LEGACY'], ['4 sao'], ['ĐC'], ['HL'], ['Web'], ['CHƯƠNG TRÌNH HỢP ĐỒNG 2026']
    ]),
    makeMockSheet(104, 'HIDDEN_WHOLESALE', true, [
      ['HIDDEN'], ['5 sao'], ['ĐC'], ['HL'], ['Web'], ['BẢNG GIÁ WHOLESALE 2027']
    ]),
    makeMockSheet(105, 'ĐN_NEW BANG GIA 5*', false, [
      ['NEW'], ['5 sao'], ['ĐC'], ['HL'], ['Web'], ['BẢNG GIÁ PHÒNG 2027']
    ])
  ];

  const { ctx, SYNC_ALL_BANG_GIA_HOTELS_V65, SYNC_MAU04_ALL_37_HOTELS, SYNC_MAU04_PRIORITY_8_HOTELS } = loadMergedGasContext();
  assert.equal(typeof SYNC_ALL_BANG_GIA_HOTELS_V65, 'function');
  assert.equal(typeof SYNC_MAU04_ALL_37_HOTELS, 'function');
  assert.equal(typeof SYNC_MAU04_PRIORITY_8_HOTELS, 'function');

  // Wire mock CTV.config / CTV.eligible / CTVSync.open / CTVNative.syncDirtyHotelGidsV4_ inside VM context
  ctx.__mockSheets = mockSheets;
  ctx.__syncedBatches = syncedBatches;
  vm.runInContext(`
    CTV.config = () => ({ mode: 'PRODUCTION', book: 'MOCK_BOOK', allCatalog: true, gids: new Set() });
    CTVSync.open = () => ({ getSheets: () => __mockSheets });
    CTVNative.syncDirtyHotelGidsV4_ = (gids, opts) => {
      __syncedBatches.push({ gids: gids.slice(), opts });
      return { ok: true, changed: gids.length, partial: false, remainingGids: [] };
    };
  `, ctx);

  // Full pass from offset 0: matches 101 (BẢNG GIÁ/WHOLESALES), 102 (WHOLESALE), 105 (BẢNG GIÁ); skips 103 (no match) and 104 (hidden)
  const res1 = toPlain(SYNC_ALL_BANG_GIA_HOTELS_V65(0));
  assert.equal(res1.ok, true);
  assert.equal(res1.partial, false);
  assert.equal(res1.nextOffset, null);
  assert.equal(res1.totalEligibleTabs, 4);
  assert.deepEqual(res1.matchedGids, ['101', '102', '105']);
  assert.deepEqual(res1.processedGids, ['101', '102', '105']);
  assert.equal(syncedBatches.length, 1);
  assert.deepEqual(toPlain(syncedBatches[0].gids), ['101', '102', '105']);
  assert.equal(syncedBatches[0].opts.forceUpsert, true);

  // Cursor resume test from startOffset = 2 (eligibleSheets[2] = 103, eligibleSheets[3] = 105)
  syncedBatches.length = 0;
  const res2 = toPlain(SYNC_ALL_BANG_GIA_HOTELS_V65(2));
  assert.equal(res2.ok, true);
  assert.equal(res2.startOffset, 2);
  assert.deepEqual(res2.matchedGids, ['105']);
  assert.deepEqual(res2.processedGids, ['105']);

  // Budget (>220s) cursor-stop test: simulate partial response from syncDirtyHotelGidsV4_
  syncedBatches.length = 0;
  vm.runInContext(`
    CTVNative.syncDirtyHotelGidsV4_ = (gids, opts) => {
      __syncedBatches.push({ gids: gids.slice(), opts });
      return { ok: true, changed: 1, partial: true, remainingGids: gids.slice(1) };
    };
  `, ctx);
  const res3 = toPlain(SYNC_ALL_BANG_GIA_HOTELS_V65(0));
  assert.equal(res3.partial, true);
  assert.deepEqual(res3.processedGids, ['101']);
  assert.equal(res3.nextOffset, 1, 'nextOffset must point to exact eligible tab index of first unprocessed GID (102)');
});
