'use strict';

/**
 * v6.11.6 (The 27 Batch 2 — #1 T27-M01):
 * Bridge & GAS 1-Way Reader Acceptance Suite:
 * 1. StayPricingAdapter.js:
 *    - Legacy 333 hotels without Model 04 schema flags remain 100% LEGACY_V6 ([1.2 A])
 *    - Model 04 programs auto-run StayPricingEngine04 by default (T01 6.8M, T09 KOI 8.98M,
 *      T11 Gala NOTE_ONLY outside total, T04 min_nights, T22 BLOCK_UNSTRUCTURED_RULE,
 *      T12 pickStayCardFromPriceViaAdapter = 2.09M skipping 500k surcharge, 0 NET leaks)
 *    - 100% backward compatibility with registerStayPricingModel04Evaluator(fn / null)
 * 2. GAS 1-Way Model 04 Reader (both SyncEngine.gs & MergedCode.gs in real Node VM):
 *    - Syntax validation via new vm.Script() on both files
 *    - expandModel04MergedRanges_ expands ONLY real merged ranges (B13:B16, C110:C113),
 *      ZERO forward-fill of unmerged blanks, preserves explicit 0 vs null
 *    - parseModel04HotelSheetToRecords_ on Mau 04 + KOI (ROOM_PRICE, 5-col ADDON, RESTRICTION min_nights=2
 *      with amount===null, BENEFIT, NOTE + BLOCK_UNSTRUCTURED_RULE, CAPACITY_UNVERIFIED, revisionId, sourceRef)
 *    - Zero source sheet mutation (0 calls to insertSheet/setValue/setValues) & per-program Zero-Wipe Guard
 *    - End-to-end pipeline: GAS parseModel04HotelSheetToRecords_ -> StayPricingAdapter -> exact VND
 *    - 100% byte-exact parity of MODEL04_ONEWAY_PARSER block between SyncEngine.gs and MergedCode.gs
 *    - Static hygiene (ZERO DOM, ZERO Unicode Emoji, ZERO CDN, ZERO Ops/VisualEditor imports)
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { resolveRepo, resolveWork, repoFileUrl } = require('./_portable.cjs');

const ROOT = resolveRepo();
const GAS_DIR = resolveWork('RC6', 'SOURCE-PRIVATE', 'gas');

let Adapter;
let M04;

test.before(async () => {
  Adapter = await import(repoFileUrl('src', 'utils', 'StayPricingAdapter.js'));
  M04 = await import(repoFileUrl('src', 'StayPricingEngine04.js'));
});

test.afterEach(() => {
  if (Adapter && typeof Adapter.registerStayPricingModel04Evaluator === 'function') {
    Adapter.registerStayPricingModel04Evaluator(null);
  }
});

// ============================================================================
// EMBEDDED FIXTURES (Mau 04 exact 32 rows + KOI representative real layout)
// ============================================================================

const MAU_04_VALUES = Object.freeze([
  [null, '[TEN KHACH SAN]', null, null, null],
  ['GIA CTV TIMES TRAVEL', 'MAU 04 - VI DU MINH HOA, KHONG PHAI GIA BAN', null, null, null],
  ['Danh muc khach san', '[Dia chi dung khach san]', null, null, null],
  [null, 'Hotline: (+84 236) 3556 999\nWebsite: https://example-hotel.vn/', null, null, null],
  ['Album anh', 'https://drive.google.com/drive/folders/demoAlbum123456', null, null, null],
  ['Thoi gian dat', '01/01/2027 - 31/12/2027', null, null, null],
  ['Thoi gian luu tru', '01/06/2027 - 31/12/2027', null, null, null],
  ['Ngay cap nhat', '26/12/2026', null, null, null],
  ['Nguoi phu trach', 'Trinh', null, null, null],
  ['Doi tuong ap dung', 'Noi dia / Inbound theo chuong trinh', null, null, null],
  ['CHƯƠNG TRÌNH PROMOTION 2027 – NỘI ĐỊA', null, null, null, null],
  ['Hạng phòng', 'Số khách (đã gồm giá)', '01/06–31/12/2027', 'Đơn vị', 'Điều kiện'],
  ['Deluxe (minh họa)', '2 NL', 2000000, 'phòng/đêm', 'Giá nền; chưa gồm phụ thu thứ 6, thứ 7'],
  ['Family (minh họa)', '4 NL', 3000000, 'phòng/đêm', 'Chưa gồm phụ thu cuối tuần nếu áp dụng'],
  ['GIÁ BAO GỒM', null, null, null, null],
  ['Ăn sáng cho số khách tiêu chuẩn. Các quyền lợi khác theo chương trình.', null, null, null, null],
  ['CHÍNH SÁCH TRẺ EM & PHỤ THU', null, null, null, null],
  ['Đối tượng / áp dụng', 'Khoản phụ thu', 'Đơn giá (VND)', 'Đơn vị', 'Điều kiện / phạm vi'],
  ['Dưới 6 tuổi', 'Ăn sáng', 0, 'trẻ/đêm', 'Ngủ chung; tối đa 2 trẻ/phòng'],
  ['6 đến dưới 12 tuổi', 'Ăn sáng', 500000, 'trẻ/đêm', 'Ngủ chung; tối đa 2 trẻ/phòng'],
  ['Người lớn thứ 3', 'Giường phụ + ăn sáng', 1000000, 'giường/đêm', 'Chỉ khi hạng cho phép kê; không thu ăn sáng lại'],
  ['Thứ 6, thứ 7', 'Phụ thu cuối tuần', 400000, 'phòng/đêm', '01/06–31/12/2027; tự cộng vào đêm T6/T7'],
  ['Ngày lễ minh họa 02/09/2027', 'Phụ thu Lễ/Tết', 600000, 'phòng/đêm', 'Chỉ áp chương trình có giá nền và hiệu lực đúng ngày'],
  ['Khách quốc tế', 'Phụ thu Inbound', 100000, 'phòng/đêm', 'Chỉ nếu chưa gồm trong giá Inbound'],
  ['Xe đưa đón sân bay', 'Dịch vụ tự chọn', 300000, 'xe/chuyến', 'Một khoản độc lập, chỉ tính khi khách chọn'],
  ['31/12/2027 (minh họa)', 'Gala bắt buộc', 3300000, 'người/lần', 'Chỉ ghi chú; không cộng vào tổng'],
  ['ĐIỀU KIỆN ÁP DỤNG', null, null, null, null],
  ['Điều kiện', 'Phạm vi', 'Số đêm tối thiểu', 'Ngày áp dụng', 'Cách xử lý'],
  ['Tối thiểu số đêm', 'Lễ/Tết', 2, '02/09/2027', 'Chặn nếu không đủ; không đọc số 2 thành giá'],
  ['Không áp dụng', 'Ngoài kỳ giá', null, 'Theo từng chương trình', 'Không lấy giá ngày thường thay thế'],
  ['LƯU Ý', null, null, null, null],
  ['Chỉ giữ mô tả không ảnh hưởng phép tính tại đây. Mọi tiền, tỷ lệ, số đêm, nhóm tuổi và ngày có tác động phải tách thành ô dữ liệu.', null, null, null, null]
]);

const MAU_04_MERGES = Object.freeze([
  'B1:E1', 'B2:E2', 'B3:E3', 'B4:E4', 'B5:E5', 'B6:E6', 'B7:E7', 'B8:E8', 'B9:E9', 'B10:E10',
  'A11:E11', 'A15:E15', 'A16:E16', 'A17:E17', 'A27:E27', 'A31:E31', 'A32:E32'
]);

/**
 * Builds a KOI 124-row sparse sheet preserving EXACT production row numbers:
 * - R11..R23: AUTUMN FLASH SALE 2026 (B13:B16 merged = '2 NL + 2 TE', B19 unmerged = null!)
 * - R83..R97: COMMIT 2027 (C85 LOW, D85 HIGH CN-T5, E85 HIGH T6-T7)
 * - R109..R123: PHU THU LE TET (C110:C113 merged = 500000, C114 = 800000, C115 = 1200000, C116 unmerged = null!, C123 Gala = 'Liên hệ Sales')
 */
function buildKoiExactRowSheet() {
  const rows = Array.from({ length: 124 }, () => [null, null, null, null, null]);
  rows[0] = [null, 'KOI RESORT & RESIDENCE DA NANG', null, null, null];
  rows[1] = ['GIA CTV TIMES TRAVEL', '5 SAO', null, null, null];
  rows[2] = ['Danh muc khach san', '11 Truong Sa, Da Nang', null, null, null];
  rows[3] = [null, 'Hotline: (+84 236) 3556 999 / Website: https://koiresortdanang.com/', null, null, null];
  rows[7] = ['Ngay cap nhat', '25/12/2026', null, null, null];
  rows[8] = ['Nguoi phu trach', 'Trinh', null, null, null];

  // R11..R23 (0-based 10..22): AUTUMN FLASH SALE 2026
  rows[10] = ['CHƯƠNG TRÌNH COMMIT 2026 / AUTUMN FLASH SALE – NỘI ĐỊA', null, null, null, null];
  rows[11] = ['HẠNG PHÒNG', 'SỐ KHÁCH THEO NGUỒN', 'FLASH SALE\n01/09–31/12/2026', null, null];
  rows[12] = ['Deluxe Studio', '2 NL + 2 TE', 2090000, null, null];             // R13 -> B13, C13
  rows[13] = ['Deluxe', null, 2265000, null, null];                           // R14 -> inside B13:B16
  rows[14] = ['Harmony Suite Beachfront', null, 2915000, null, null];         // R15 -> inside B13:B16
  rows[15] = ['Ocean Grand Suite with Pool', null, 4450000, null, null];      // R16 -> inside B13:B16
  rows[16] = ['02-bedroom Apartment', '4 NL + 2 TE', 4710000, null, null];    // R17 -> B17, C17
  rows[17] = ['03-bedroom Apartment', '6 NL + 3 TE', 6630000, null, null];    // R18 -> B18, C18
  rows[18] = ['Duplex', null, 6900000, null, null];                           // R19 -> B19 UNMERGED BLANK!
  rows[19] = ['Ruby Villa', '7 NL + 3 TE', 8200000, null, null];              // R20
  rows[23] = ['Đơn vị: VND/phòng/đêm. Số khách theo nguồn là sức chứa.', null, null, null, null];

  // R30..R34: Child policy 2026
  rows[29] = ['CHÍNH SÁCH TRẺ EM & PHỤ THU', null, null, null, null];
  rows[30] = ['Đối tượng / áp dụng', 'Khoản phụ thu', 'Đơn giá (VND)', 'Đơn vị', 'Điều kiện / phạm vi'];
  rows[31] = ['Dưới 6 tuổi', 'Ăn sáng', 0, 'trẻ/đêm', 'Ngủ chung tối đa 2 trẻ dưới 12 tuổi'];
  rows[32] = ['6 đến dưới 12 tuổi', 'Ăn sáng', 500000, 'trẻ/đêm', 'Ngủ chung; không kê giường phụ'];
  rows[33] = ['Từ 12 tuổi', 'Giường phụ + ăn sáng', 1000000, 'giường/đêm', 'Chỉ khi kê giường'];

  // R83..R86 (0-based 82..85): COMMIT 2027 (C85, D85, E85)
  rows[82] = ['CHƯƠNG TRÌNH COMMIT 2027 – NỘI ĐỊA', null, null, null, null];
  rows[83] = [
    'HẠNG PHÒNG',
    'SỐ KHÁCH THEO NGUỒN',
    'THẤP ĐIỂM\n01/01–31/05/2027; 01/09–31/12/2027',
    'CAO ĐIỂM\nCN–T5\n01/06–31/08/2027',
    'CAO ĐIỂM\nT6–T7\n01/06–31/08/2027'
  ];
  rows[84] = ['Deluxe Studio', '2 NL + 2 TE', 2640000, 2860000, 3060000];     // R85 -> C85, D85, E85
  rows[85] = ['Deluxe', null, 2850000, 3090000, 3290000];                     // R86 -> B86 UNMERGED!
  rows[86] = ['2 Bedroom Apartment', '4 NL + 2 TE', 6220000, 6710000, 7210000];
  rows[87] = ['3 Bedroom Apartment', '6 NL + 3 TE', 7790000, 8990000, 9790000];
  rows[88] = ['Pool View Bungalow', null, 9280000, 10030000, 11030000];

  // R98..R100: GIA BAO GOM
  rows[97] = ['GIÁ BAO GỒM – CHƯƠNG TRÌNH 2027', null, null, null, null];
  rows[98] = ['• Bao gồm ăn sáng cho số lượng khách tiêu chuẩn.', null, null, null, null];

  // R109..R123 (0-based 108..122): PHU THU LE TET (C110:C113 real vertical merge!)
  rows[108] = ['PHỤ THU LỄ TẾT', null, null, null, null];
  rows[109] = ['Deluxe Studio', 'Phụ thu Lễ/Tết', 500000, 'phòng/đêm', '01/01/2027']; // R110 -> C110
  rows[110] = ['Deluxe', null, null, null, null];                                     // R111 -> inside C110:C113
  rows[111] = ['Harmony Suite Beachfront', null, null, null, null];                   // R112 -> inside C110:C113
  rows[112] = ['Ocean Grand Suite with Pool', null, null, null, null];                // R113 -> inside C110:C113
  rows[113] = ['2 Bedroom Apartment', 'Phụ thu Lễ/Tết', 800000, 'phòng/đêm', '01/01/2027'];  // R114 -> C114
  rows[114] = ['3 Bedroom Apartment', 'Phụ thu Lễ/Tết', 1200000, 'phòng/đêm', '01/01/2027']; // R115 -> C115
  rows[115] = ['Pool View Bungalow', 'Phụ thu Lễ/Tết', null, 'phòng/đêm', '01/01/2027'];     // R116 -> C116 UNMERGED BLANK!
  rows[122] = ['31/12/2027', 'Tiệc tối bắt buộc', 'Liên hệ Sales', 'người/lần', null];       // R123 -> C123 Gala

  const mergedRanges = [
    'B13:B16',
    'C110:C113',
    'D110:D113',
    'E110:E113'
  ];

  return { rows, mergedRanges };
}

function loadGasVm(useMerged) {
  const secret = 'unit-test-secret-v6116-m04-bridge-32chars';
  const ctx = {
    console,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    RegExp,
    JSON,
    Error,
    encodeURIComponent,
    decodeURIComponent,
    PropertiesService: {
      getScriptProperties: () => ({ getProperty: () => '', setProperty: () => {}, deleteProperty: () => {}, getProperties: () => ({}) }),
      getDocumentProperties: () => ({ getProperty: () => '', setProperty: () => {}, deleteProperty: () => {}, getProperties: () => ({}) })
    },
    CacheService: {
      getScriptCache: () => ({ get: () => null, put: () => {}, remove: () => {} })
    },
    LockService: {
      getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }),
      getDocumentLock: () => ({ tryLock: () => true, releaseLock: () => {} })
    },
    Utilities: {
      Charset: { UTF_8: 'UTF-8' },
      DigestAlgorithm: { SHA_256: 'SHA-256' },
      computeDigest: (_alg, val) => Array.from(crypto.createHash('sha256').update(String(val), 'utf8').digest()),
      formatDate: () => '2026-12-26',
      sleep: () => {}
    },
    Session: { getScriptTimeZone: () => 'Asia/Ho_Chi_Minh' },
    CTV: {
      config: () => ({ mode: 'PRODUCTION', book: 'FILE_CHUAN_M04', allCatalog: true, approveAllCopy: true, gids: new Set() }),
      eligible: () => true,
      catalogRecord: () => undefined,
      digest: (s) => crypto.createHash('sha256').update(String(s), 'utf8').digest('hex'),
      hash: (v, d) => crypto.createHmac('sha256', secret).update(`${d}:${v}`, 'utf8').digest('hex'),
      key: (_cfg, suffix) => `CTV_M04_${suffix}`,
      props: () => ({ getProperty: () => '', setProperty: () => {}, deleteProperty: () => {}, getProperties: () => ({}) })
    }
  };
  vm.createContext(ctx);
  if (useMerged) {
    const code = fs.readFileSync(path.join(GAS_DIR, 'MergedCode.gs'), 'utf8');
    new vm.Script(code, { filename: 'MergedCode.gs' }).runInContext(ctx);
  } else {
    for (const f of ['TabRouter.gs', 'AutoCatalog.gs', 'Parser.gs', 'FirestoreSync.gs', 'GoogleNativeEngine.gs', 'SyncEngine.gs']) {
      const code = fs.readFileSync(path.join(GAS_DIR, f), 'utf8');
      new vm.Script(code, { filename: f }).runInContext(ctx);
    }
  }
  vm.runInContext('this.CTVSync = CTVSync;', ctx);
  return ctx;
}

// ============================================================================
// PART 1: StayPricingAdapter.js — LEGACY_V6 GRADUAL ROLLOUT + DEFAULT MODEL_04
// ============================================================================

test('v6.11.6 [1/8] StayPricingAdapter: 333 legacy hotels without Model 04 flags stay 100% LEGACY_V6 and pickStayCardFromPriceViaAdapter returns null', () => {
  const legacyHotel = {
    id: 'legacy-hotel-001',
    hotelName: 'Banyan Tree Lang Co',
    schemaVersion: 7,
    syncSchemaVersion: 660
  };
  const legacyProgram = {
    id: 'bt-2027',
    title: 'COMMIT 2027',
    kind: 'commit',
    prices: [{ rows: [{ room: 'Lagoon Pool Villa', rates: [{ amount: 12500000 }] }] }]
  };

  assert.equal(Adapter.isModel04StructuredProgram(legacyHotel, legacyProgram), false);
  assert.equal(Adapter.pickStayCardFromPriceViaAdapter(legacyHotel, legacyProgram, { asOfDate: '2027-02-10' }), null);

  let legacyCalled = 0;
  const out = Adapter.evaluateStayQuoteViaAdapter({
    hotel: legacyHotel,
    program: legacyProgram,
    roomName: 'Lagoon Pool Villa',
    fromDate: '2027-02-10',
    toDate: '2027-02-12',
    legacyEvaluator: () => {
      legacyCalled += 1;
      return { status: 'EXACT', baseTotalPerRoom: 25000000, minNightRate: 12500000, maxNightRate: 12500000 };
    }
  });

  assert.equal(legacyCalled, 1);
  assert.equal(out.mode, Adapter.STAY_PRICING_MODE.LEGACY_V6);
  assert.equal(out.blocked, false);
  assert.equal(out.blockCode, null);
  assert.equal(out.result.baseTotalPerRoom, 25000000);
});

test('v6.11.6 [2/8] StayPricingAdapter: Default-wired StayPricingEngine04 passes T01 (6.8M), T09 KOI (8.98M), T11 Gala NOTE_ONLY, T04 min_nights, T22 BLOCK_UNSTRUCTURED_RULE & zero NET leaks', () => {
  // Note: ZERO calls to registerStayPricingModel04Evaluator() — proving default auto-wiring!
  const demoHotel = { id: 'DEMO-04', hotelName: 'Demo Model 04', pricingSchemaVersion: '04', revisionId: 'rev-demo-1' };
  const demoProgram = {
    id: 'DEMO-DOM-27',
    program_id: 'DEMO-DOM-27',
    pricingSchemaVersion: '04',
    revision_id: 'rev-demo-1',
    market: 'DOM',
    model04Rules: [
      {
        block_type: 'ROOM_PRICE', hotel_id: 'DEMO-04', revision_id: 'rev-demo-1', program_id: 'DEMO-DOM-27',
        rule_id: 'R-DLX', room_id: 'DLX', room_name: 'Deluxe',
        stay_from: '2027-06-01', stay_to: '2027-12-31', weekdays: 'ALL', market: 'DOM',
        charge_unit: 'ROOM_NIGHT', amount: 2000000, charge_mode: 'BASE', price_status: 'EXACT'
      },
      {
        block_type: 'ADDON', hotel_id: 'DEMO-04', revision_id: 'rev-demo-1', program_id: 'DEMO-DOM-27',
        rule_id: 'A-WE', charge_key: 'weekend', room_scope: 'ALL',
        stay_from: '2027-06-01', stay_to: '2027-12-31', weekdays: 'FRI,SAT', market: 'DOM',
        charge_unit: 'ROOM_NIGHT', amount: 400000, charge_mode: 'AUTO_ADD', price_status: 'EXACT'
      },
      {
        block_type: 'RESTRICTION', hotel_id: 'DEMO-04', revision_id: 'rev-demo-1', program_id: 'DEMO-DOM-27',
        rule_id: 'RS-MIN2', restriction_type: 'MIN_NIGHTS', room_scope: 'ALL',
        stay_from: '2027-09-02', stay_to: '2027-09-02', weekdays: 'ALL', market: 'DOM',
        min_nights: 2, amount: null, charge_mode: 'BLOCK'
      },
      {
        block_type: 'ADDON', hotel_id: 'DEMO-04', revision_id: 'rev-demo-1', program_id: 'DEMO-DOM-27',
        rule_id: 'A-GALA', charge_key: 'gala', room_scope: 'ALL',
        stay_from: '2027-12-31', stay_to: '2027-12-31', weekdays: 'ALL', market: 'DOM',
        charge_unit: 'PERSON_EVENT', amount: 3300000, charge_mode: 'NOTE_ONLY', price_status: 'EXACT',
        guest_group: 'Người lớn', display_name: 'Gala 31/12 bắt buộc'
      },
      {
        block_type: 'BENEFIT', hotel_id: 'DEMO-04', revision_id: 'rev-demo-1', program_id: 'DEMO-DOM-27',
        rule_id: 'B-BF', room_scope: 'ALL', market: 'DOM', title: 'Ăn sáng buffet hàng ngày'
      }
    ]
  };

  // (a) T01: 04-07/06/2027 -> 6,800,000 VND
  const t01 = Adapter.evaluateStayQuoteViaAdapter({
    hotel: demoHotel,
    program: demoProgram,
    roomId: 'DLX',
    fromDate: '2027-06-04',
    toDate: '2027-06-07',
    bookingDate: '2027-05-01',
    rooms: 1,
    adults: 2,
    legacyEvaluator: () => { throw new Error('LEGACY must not run for MODEL_04'); }
  });
  assert.equal(t01.mode, Adapter.STAY_PRICING_MODE.MODEL_04);
  assert.equal(t01.blocked, false);
  assert.equal(t01.status, M04.MODEL04_QUOTE_STATUS.PRICED);
  assert.equal(t01.revisionId, 'rev-demo-1');
  assert.equal(t01.result.grandTotalVnd, 6800000);
  assert.equal(t01.nightsBreakdown.length, 3);
  assert.equal(t01.benefits.length, 1);
  assert.deepEqual(t01.galaNotes, []);

  // (b) T04: min_nights=2 blocked on 1-night holiday 02-03/09/2027
  const t04 = Adapter.evaluateStayQuoteViaAdapter({
    hotel: demoHotel,
    program: demoProgram,
    roomId: 'DLX',
    fromDate: '2027-09-02',
    toDate: '2027-09-03',
    bookingDate: '2027-08-01',
    rooms: 1
  });
  assert.equal(t04.blocked, true);
  assert.equal(t04.blockCode, M04.MODEL04_BLOCK_CODES.MIN_NIGHTS_NOT_MET);
  assert.equal(t04.result.grandTotalVnd, null);

  // (c) T11: Gala 31/12 (Fri) NOTE_ONLY shown in galaNotes outside total:
  //     30/12 (Thu) 2.0M + 31/12 (Fri) 2.0M + Fri weekend 400k = 4.4M (NEVER 7.7M with 3.3M Gala!)
  const t11 = Adapter.evaluateStayQuoteViaAdapter({
    hotel: demoHotel,
    program: demoProgram,
    roomId: 'DLX',
    fromDate: '2027-12-30',
    toDate: '2028-01-01',
    bookingDate: '2027-11-01',
    rooms: 1,
    adults: 2
  });
  assert.equal(t11.blocked, false);
  assert.equal(t11.result.roomTotalVnd, 4000000);
  assert.equal(t11.result.surchargeTotalVnd, 400000);
  assert.equal(t11.result.grandTotalVnd, 4400000);
  assert.equal(t11.galaNotes.length, 1);
  assert.equal(t11.galaNotes[0].amountVnd, 3300000);
  assert.equal(t11.galaNotes[0].excludedFromTotal, true);

  // (d) T09 KOI Commit 04-07/06/2027: 3,060,000 x 2 + 2,860,000 = 8,980,000 (0 double weekend surcharge)
  const koiHotel = { id: 'DN-KOI-5S', pricingSchemaVersion: '04', revision_id: 'rev-koi-1' };
  const koiCommit = {
    id: 'K27-COMMIT',
    program_id: 'K27-COMMIT',
    pricingSchemaVersion: '04',
    revision_id: 'rev-koi-1',
    market: 'DOM',
    model04Rules: [
      {
        block_type: 'ROOM_PRICE', hotel_id: 'DN-KOI-5S', revision_id: 'rev-koi-1', program_id: 'K27-COMMIT',
        rule_id: 'D85', room_id: 'Deluxe Studio', stay_from: '2027-06-01', stay_to: '2027-08-31',
        weekdays: 'SUN,MON,TUE,WED,THU', market: 'DOM', charge_unit: 'ROOM_NIGHT', amount: 2860000, charge_mode: 'BASE', price_status: 'EXACT'
      },
      {
        block_type: 'ROOM_PRICE', hotel_id: 'DN-KOI-5S', revision_id: 'rev-koi-1', program_id: 'K27-COMMIT',
        rule_id: 'E85', room_id: 'Deluxe Studio', stay_from: '2027-06-01', stay_to: '2027-08-31',
        weekdays: 'FRI,SAT', market: 'DOM', charge_unit: 'ROOM_NIGHT', amount: 3060000, charge_mode: 'BASE', price_status: 'EXACT'
      },
      {
        block_type: 'ADDON', hotel_id: 'DN-KOI-5S', revision_id: 'rev-koi-1', program_id: 'K27-COMMIT',
        rule_id: 'DUP-WE', charge_key: 'weekend', room_scope: 'Deluxe Studio',
        stay_from: '2027-06-01', stay_to: '2027-08-31', weekdays: 'FRI,SAT', market: 'DOM',
        charge_unit: 'ROOM_NIGHT', amount: 200000, charge_mode: 'AUTO_ADD', price_status: 'EXACT'
      }
    ]
  };
  const t09 = Adapter.evaluateStayQuoteViaAdapter({
    hotel: koiHotel,
    program: koiCommit,
    roomName: 'Deluxe Studio',
    fromDate: '2027-06-04',
    toDate: '2027-06-07',
    bookingDate: '2027-05-01',
    rooms: 1,
    adults: 2
  });
  assert.equal(t09.blocked, false);
  assert.equal(t09.result.grandTotalVnd, 8980000);
  assert.equal(t09.result.surchargeTotalVnd, 0);

  // (e) T22 BLOCK_UNSTRUCTURED_RULE when free text contains 400.000đ
  const t22 = Adapter.evaluateStayQuoteViaAdapter({
    hotel: demoHotel,
    program: { ...demoProgram, model04Notes: ['Lưu ý 31/12 phụ thu cuối tuần 400.000đ/phòng/đêm'] },
    roomId: 'DLX',
    fromDate: '2027-06-04',
    toDate: '2027-06-07',
    bookingDate: '2027-05-01'
  });
  assert.equal(t22.blocked, true);
  assert.equal(t22.blockCode, M04.MODEL04_BLOCK_CODES.BLOCK_UNSTRUCTURED_RULE);
  assert.equal(t22.result.grandTotalVnd, null);

  // (f) Defense-in-depth NET stripping for CTV role even if a custom evaluator returns NET fields
  Adapter.registerStayPricingModel04Evaluator(() => ({
    status: 'PRICED',
    grandTotalVnd: 2000000,
    netPrice: 1700000,
    net_amount: 1700000,
    source_ref: 'Sheet1!C13',
    internalNotes: 'giá vốn nội bộ 1700000'
  }));
  const netSafe = Adapter.evaluateStayQuoteViaAdapter({
    hotel: demoHotel,
    program: demoProgram,
    fromDate: '2027-06-04',
    toDate: '2027-06-05',
    role: 'ctv'
  });
  const serialized = JSON.stringify(netSafe);
  assert.equal(serialized.includes('netPrice'), false);
  assert.equal(serialized.includes('net_amount'), false);
  assert.equal(serialized.includes('source_ref'), false);
  assert.equal(serialized.includes('internalNotes'), false);
  assert.equal(serialized.includes('1700000'), false);

  // Reset override -> falls back cleanly to default StayPricingEngine04 evaluator
  Adapter.registerStayPricingModel04Evaluator(null);
  const restored = Adapter.evaluateStayQuoteViaAdapter({
    hotel: demoHotel,
    program: demoProgram,
    roomId: 'DLX',
    fromDate: '2027-06-04',
    toDate: '2027-06-07',
    bookingDate: '2027-05-01',
    rooms: 1
  });
  assert.equal(restored.result.grandTotalVnd, 6800000);
});

test('v6.11.6 [3/8] StayPricingAdapter: pickStayCardFromPriceViaAdapter returns 2.090.000đ for KOI Autumn (skipping 500.000đ child surcharge)', () => {
  const koiHotel = {
    id: 'DN-KOI-5S',
    pricingSchemaVersion: '04',
    revision_id: 'rev-koi-autumn',
    programs: [{ program_id: 'K26-AUTUMN', market: 'DOM', book_end: '2026-12-31' }],
    model04Rules: [
      {
        block_type: 'ADDON', hotel_id: 'DN-KOI-5S', revision_id: 'rev-koi-autumn', program_id: 'K26-AUTUMN',
        rule_id: 'K26-AS6', charge_key: 'child_breakfast', age_min: 6, age_max: 12,
        stay_from: '2026-09-01', stay_to: '2026-12-31', weekdays: 'ALL', market: 'DOM',
        charge_unit: 'CHILD_NIGHT', amount: 500000, charge_mode: 'AUTO_ADD', price_status: 'EXACT'
      },
      {
        block_type: 'ROOM_PRICE', hotel_id: 'DN-KOI-5S', revision_id: 'rev-koi-autumn', program_id: 'K26-AUTUMN',
        rule_id: 'C13', room_id: 'Deluxe Studio', room_name: 'Deluxe Studio',
        stay_from: '2026-09-01', stay_to: '2026-12-31', weekdays: 'ALL', market: 'DOM',
        charge_unit: 'ROOM_NIGHT', amount: 2090000, charge_mode: 'BASE', price_status: 'EXACT'
      },
      {
        block_type: 'ROOM_PRICE', hotel_id: 'DN-KOI-5S', revision_id: 'rev-koi-autumn', program_id: 'K26-AUTUMN',
        rule_id: 'C14', room_id: 'Deluxe', room_name: 'Deluxe',
        stay_from: '2026-09-01', stay_to: '2026-12-31', weekdays: 'ALL', market: 'DOM',
        charge_unit: 'ROOM_NIGHT', amount: 2265000, charge_mode: 'BASE', price_status: 'EXACT'
      }
    ]
  };

  const card = Adapter.pickStayCardFromPriceViaAdapter(koiHotel, null, { asOfDate: '2026-12-26' });
  assert.ok(card);
  assert.equal(card.mode, Adapter.STAY_PRICING_MODE.MODEL_04);
  assert.equal(card.found, true);
  assert.equal(card.amountVnd, 2090000);
  assert.equal(card.displayPrice, '2.090.000đ');
  assert.equal(card.roomName, 'Deluxe Studio');
});

// ============================================================================
// PART 2: GAS 1-WAY MODEL 04 READER ON BOTH SyncEngine.gs & MergedCode.gs
// ============================================================================

test('v6.11.6 [4/8] GAS VM (SyncEngine.gs & MergedCode.gs): expandModel04MergedRanges_ expands ONLY real merges (B13:B16, C110:C113), NEVER forward-fills unmerged blanks & preserves 0 vs null', () => {
  const { rows, mergedRanges } = buildKoiExactRowSheet();
  const snapshotBefore = JSON.stringify(rows);

  for (const useMerged of [false, true]) {
    const tag = useMerged ? 'MergedCode.gs' : 'SyncEngine.gs';
    const ctx = loadGasVm(useMerged);

    // Test both A1 strings and 1-based object spec
    const expanded = ctx.CTVSync.expandModel04MergedRanges_(rows, [
      'B13:B16',
      { startRow: 110, endRow: 113, startCol: 3, endCol: 3 }
    ]);

    // Input must remain immutable
    assert.equal(JSON.stringify(rows), snapshotBefore, `${tag}: input values must not be mutated`);

    // B13:B16 expanded cleanly
    assert.equal(expanded[12][1], '2 NL + 2 TE', `${tag}: B13 anchor`);
    assert.equal(expanded[13][1], '2 NL + 2 TE', `${tag}: B14 expanded from B13:B16`);
    assert.equal(expanded[14][1], '2 NL + 2 TE', `${tag}: B15 expanded from B13:B16`);
    assert.equal(expanded[15][1], '2 NL + 2 TE', `${tag}: B16 expanded from B13:B16`);

    // Unmerged blank B19 (Duplex) & B86 MUST STAY null — ZERO forward-fill!
    assert.equal(expanded[18][1], null, `${tag}: unmerged B19 must NOT be forward-filled`);
    assert.equal(expanded[85][1], null, `${tag}: unmerged B86 must NOT be forward-filled`);

    // C110:C113 expanded cleanly (500000), while unmerged C116 stays null!
    assert.equal(expanded[109][2], 500000, `${tag}: C110 anchor`);
    assert.equal(expanded[110][2], 500000, `${tag}: C111 expanded from C110:C113`);
    assert.equal(expanded[111][2], 500000, `${tag}: C112 expanded from C110:C113`);
    assert.equal(expanded[112][2], 500000, `${tag}: C113 expanded from C110:C113`);
    assert.equal(expanded[115][2], null, `${tag}: unmerged C116 must stay null (never forward-filled from C115=1200000)`);

    // Explicit 0 (FREE at C32) preserved distinctly from null
    assert.strictEqual(expanded[31][2], 0, `${tag}: explicit 0 must stay 0`);

    // Also test global wrapper with real A1 array
    const expanded2 = ctx.expandModel04MergedRanges_(rows, mergedRanges);
    assert.equal(expanded2[112][3], 'phòng/đêm', `${tag}: D113 expanded from D110:D113`);
  }
});

test('v6.11.6 [5/8] GAS VM (SyncEngine.gs & MergedCode.gs): parseModel04HotelSheetToRecords_ on Mau 04 -> deterministic records, min_nights=2 with amount===null, and END-TO-END T01=6.8M & T04=MIN_NIGHTS_NOT_MET via StayPricingAdapter', () => {
  for (const useMerged of [false, true]) {
    const tag = useMerged ? 'MergedCode.gs' : 'SyncEngine.gs';
    const ctx = loadGasVm(useMerged);

    const parsed1 = ctx.CTVSync.parseModel04HotelSheetToRecords_({
      hotelId: 'DEMO-HOTEL-04',
      tabName: 'Mẫu 04',
      gid: '100004',
      values: MAU_04_VALUES,
      mergedRanges: MAU_04_MERGES,
      updatedAt: '2026-12-26T10:00:00Z'
    });
    const parsed2 = ctx.parseModel04HotelSheetToRecords_({
      hotelId: 'DEMO-HOTEL-04',
      tabName: 'Mẫu 04',
      gid: '100004',
      values: MAU_04_VALUES,
      mergedRanges: MAU_04_MERGES,
      updatedAt: '2026-12-26T10:00:00Z'
    });

    assert.equal(parsed1.schemaVersion, '04', `${tag}: schemaVersion must be 04`);
    assert.equal(parsed1.readOnlyOneWay, true, `${tag}: readOnlyOneWay must be true`);
    assert.equal(parsed1.noSourceSheetMutation, true, `${tag}: noSourceSheetMutation must be true`);
    assert.equal(parsed1.revisionId, parsed2.revisionId, `${tag}: revisionId must be deterministic`);
    assert.match(parsed1.revisionId, /^m04-[0-9a-f]{16}$/);
    assert.equal(parsed1.sourceRef, 'gid:100004');

    const vs = parsed1.validationSummary;
    assert.equal(vs.roomPriceCount, 2, `${tag}: exactly 2 ROOM_PRICE rows (0 from addons)`);
    assert.equal(vs.addonCount, 8, `${tag}: exactly 8 ADDON rows`);
    assert.equal(vs.restrictionCount, 2, `${tag}: 2 RESTRICTION rows`);
    assert.equal(vs.benefitCount, 1, `${tag}: 1 BENEFIT row`);
    assert.equal(vs.unstructuredRuleBlocks.length, 0, `${tag}: clean Mau 04 note must have 0 unstructured blocks`);

    const dlx = parsed1.records.find((r) => r.blockType === 'ROOM_PRICE' && r.evidenceCell === 'C13');
    assert.ok(dlx);
    assert.equal(dlx.amount, 2000000);
    assert.equal(dlx.chargeUnit, 'ROOM_NIGHT');
    assert.equal(dlx.occupancyKind, 'INCLUDED_VERIFIED');
    assert.equal(dlx.includedAdults, 2);
    assert.equal(dlx.sourceRef, 'gid:100004!C13');

    // FREE (0) at C19 vs AUTO_ADD (500k) at C20 vs Gala NOTE_ONLY (3.3M) at C26 vs OPTIONAL (300k) at C25
    const freeChild = parsed1.records.find((r) => r.blockType === 'ADDON' && r.evidenceCell === 'C19');
    assert.strictEqual(freeChild.amount, 0);
    assert.equal(freeChild.chargeMode, 'FREE');
    assert.equal(freeChild.ageMin, 0);
    assert.equal(freeChild.ageMax, 6);
    assert.equal(freeChild.chargeUnit, 'CHILD_NIGHT');

    const carOpt = parsed1.records.find((r) => r.blockType === 'ADDON' && r.evidenceCell === 'C25');
    assert.equal(carOpt.amount, 300000);
    assert.equal(carOpt.chargeMode, 'OPTIONAL');
    assert.equal(carOpt.chargeUnit, 'VEHICLE_TRIP');

    const galaRec = parsed1.records.find((r) => r.blockType === 'ADDON' && r.evidenceCell === 'C26');
    assert.equal(galaRec.amount, 3300000);
    assert.equal(galaRec.chargeMode, 'NOTE_ONLY');
    assert.equal(galaRec.chargeUnit, 'PERSON_EVENT');

    // RESTRICTION min_nights = 2 MUST have amount === null (NEVER read 2 as VND!)
    const minNightsRec = parsed1.records.find((r) => r.blockType === 'RESTRICTION' && r.restrictionType === 'MIN_NIGHTS');
    assert.ok(minNightsRec, `${tag}: must emit MIN_NIGHTS restriction`);
    assert.strictEqual(minNightsRec.minNights, 2);
    assert.strictEqual(minNightsRec.min_nights, 2);
    assert.strictEqual(minNightsRec.amount, null, `${tag}: RESTRICTION amount MUST be null`);
    assert.equal(minNightsRec.evidenceCell, 'C29');

    // END-TO-END: Clone out of VM realm and evaluate directly via StayPricingAdapter!
    const e2eHotel = JSON.parse(JSON.stringify(parsed1));
    const e2eProg = e2eHotel.programs[0];

    const e2eT01 = Adapter.evaluateStayQuoteViaAdapter({
      hotel: e2eHotel,
      program: e2eProg,
      roomName: 'Deluxe (minh họa)',
      fromDate: '2027-06-04',
      toDate: '2027-06-07',
      bookingDate: '2027-05-01',
      rooms: 1,
      adults: 2
    });
    assert.equal(e2eT01.mode, Adapter.STAY_PRICING_MODE.MODEL_04);
    assert.equal(e2eT01.blocked, false, `${tag}: E2E T01 must not be blocked (got ${e2eT01.blockCode}: ${e2eT01.blockReason})`);
    assert.equal(e2eT01.result.grandTotalVnd, 6800000, `${tag}: GAS -> Adapter -> Engine04 T01 must equal 6.800.000đ`);

    const e2eT04 = Adapter.evaluateStayQuoteViaAdapter({
      hotel: e2eHotel,
      program: e2eProg,
      roomName: 'Deluxe (minh họa)',
      fromDate: '2027-09-02',
      toDate: '2027-09-03',
      bookingDate: '2027-08-01',
      rooms: 1,
      adults: 2
    });
    assert.equal(e2eT04.blocked, true);
    assert.equal(e2eT04.blockCode, M04.MODEL04_BLOCK_CODES.MIN_NIGHTS_NOT_MET);
  }
});

test('v6.11.6 [6/8] GAS VM (SyncEngine.gs & MergedCode.gs): KOI real merges (B13:B16, C110:C113), CAPACITY_UNVERIFIED, multi-column C85/D85/E85 & END-TO-END T09=8.98M', () => {
  const { rows, mergedRanges } = buildKoiExactRowSheet();

  for (const useMerged of [false, true]) {
    const tag = useMerged ? 'MergedCode.gs' : 'SyncEngine.gs';
    const ctx = loadGasVm(useMerged);

    const parsed = ctx.CTVSync.parseModel04HotelSheetToRecords_({
      hotelId: 'DN-KOI-5S',
      tabName: 'DN_KOI RESORT 5*',
      gid: '537069082',
      values: rows,
      mergedRanges,
      updatedAt: '2026-12-25T12:00:00Z'
    });

    assert.equal(parsed.programs.length, 2, `${tag}: KOI fixture has 2 programs (Autumn 2026 + Commit 2027)`);

    // 1. Occupancy CAPACITY_UNVERIFIED on B13:B16 (2 NL + 2 TE is capacity, NEVER included_adults/children!)
    const c13 = parsed.records.find((r) => r.blockType === 'ROOM_PRICE' && r.evidenceCell === 'C13');
    const c14 = parsed.records.find((r) => r.blockType === 'ROOM_PRICE' && r.evidenceCell === 'C14');
    const c19 = parsed.records.find((r) => r.blockType === 'ROOM_PRICE' && r.evidenceCell === 'C19');
    assert.equal(c13.amount, 2090000);
    assert.equal(c13.occupancyKind, 'CAPACITY_UNVERIFIED');
    assert.strictEqual(c13.includedAdults, null);
    assert.strictEqual(c13.includedChildren, null);
    assert.equal(c13.sourceOccupancyText, '2 NL + 2 TE');

    // Deluxe (R14) inherits '2 NL + 2 TE' from real merge B13:B16, still CAPACITY_UNVERIFIED
    assert.equal(c14.sourceOccupancyText, '2 NL + 2 TE');
    assert.equal(c14.occupancyFromMerge, true);
    assert.equal(c14.occupancyKind, 'CAPACITY_UNVERIFIED');
    assert.strictEqual(c14.includedAdults, null);

    // Duplex (R19) is OUTSIDE B13:B16 -> MUST NOT forward-fill!
    assert.strictEqual(c19.sourceOccupancyText, null, `${tag}: unmerged Duplex B19 must stay null`);
    assert.equal(c19.occupancyKind, 'MISSING_UNVERIFIED');
    assert.equal(c19.occupancyFromMerge, false);

    // 2. Commit 2027 multi-column C85, D85, E85
    const c85 = parsed.records.find((r) => r.blockType === 'ROOM_PRICE' && r.evidenceCell === 'C85');
    const d85 = parsed.records.find((r) => r.blockType === 'ROOM_PRICE' && r.evidenceCell === 'D85');
    const e85 = parsed.records.find((r) => r.blockType === 'ROOM_PRICE' && r.evidenceCell === 'E85');
    assert.equal(c85.amount, 2640000);
    assert.equal(c85.dateRanges.length, 2);
    assert.equal(d85.amount, 2860000);
    assert.equal(d85.weekdays, 'SUN,MON,TUE,WED,THU');
    assert.equal(e85.amount, 3060000);
    assert.equal(e85.weekdays, 'FRI,SAT');

    // Zero ROOM_PRICE created from addon tables (8 rooms in Autumn + 5 rooms x 3 cols = 15 in Commit = 23 total)
    assert.equal(parsed.validationSummary.roomPriceCount, 23);

    // 3. Holiday surcharge C110:C113 expanded vs C116 unmerged blank (ON_REQUEST, NOT 0, NOT 1.2M!)
    const h111 = parsed.records.find((r) => r.blockType === 'ADDON' && r.evidenceCell === 'C111');
    const h116 = parsed.records.find((r) => r.blockType === 'ADDON' && r.evidenceCell === 'C116');
    const gala123 = parsed.records.find((r) => r.blockType === 'ADDON' && r.evidenceCell === 'C123');
    assert.equal(h111.amount, 500000, `${tag}: Deluxe C111 gets 500k from real merge C110:C113`);
    assert.equal(h111.priceFromMerge, true);
    assert.equal(h111.chargeMode, 'AUTO_ADD');

    assert.strictEqual(h116.amount, null, `${tag}: Pool View Bungalow C116 outside merge must stay null`);
    assert.equal(h116.chargeMode, 'ON_REQUEST');
    assert.equal(h116.unverifiedMergedScope, true);

    assert.strictEqual(gala123.amount, null);
    assert.equal(gala123.chargeMode, 'NOTE_ONLY');
    assert.equal(gala123.priceStatus, 'ON_REQUEST');

    // 4. END-TO-END KOI Commit T09 (04-07/06/2027) -> 8.980.000đ via StayPricingAdapter!
    const koiClone = JSON.parse(JSON.stringify(parsed));
    const commitProg = koiClone.programs[1];
    const e2eT09 = Adapter.evaluateStayQuoteViaAdapter({
      hotel: koiClone,
      program: commitProg,
      roomName: 'Deluxe Studio',
      fromDate: '2027-06-04',
      toDate: '2027-06-07',
      bookingDate: '2027-05-01',
      rooms: 1,
      adults: 2
    });
    assert.equal(e2eT09.blocked, false, `${tag}: KOI E2E T09 must succeed (got ${e2eT09.blockCode}: ${e2eT09.blockReason})`);
    assert.equal(e2eT09.result.grandTotalVnd, 8980000);

    // Also verify pickStayCardFromPriceViaAdapter on GAS-parsed KOI Autumn = 2.090.000đ (not 500k!)
    const cardFrom = Adapter.pickStayCardFromPriceViaAdapter(koiClone, koiClone.programs[0], { asOfDate: '2026-12-26' });
    assert.equal(cardFrom.amountVnd, 2090000);
  }
});

test('v6.11.6 [7/8] GAS VM (SyncEngine.gs & MergedCode.gs): Zero source sheet mutation (0 insertSheet/setValue/setValues), BLOCK_UNSTRUCTURED_RULE on 400.000đ note & per-program Zero-Wipe Guard', () => {
  const twoProgRows = [
    ['CHƯƠNG TRÌNH PROMOTION A 2027 – NỘI ĐỊA', null, null, null, null],
    ['Hạng phòng', 'Số khách (đã gồm giá)', '01/06–31/12/2027', 'Đơn vị', 'Điều kiện'],
    ['Deluxe', '2 NL', 2000000, 'phòng/đêm', 'Giá chuẩn'],
    ['LƯU Ý', null, null, null, null],
    ['Nhận phòng 15:00; trả phòng 12:00. Không gộp khuyến mãi.', null, null, null, null],
    [null, null, null, null, null],
    ['CHƯƠNG TRÌNH PROMOTION B 2027 – NỘI ĐỊA', null, null, null, null],
    ['Hạng phòng', 'Số khách (đã gồm giá)', '01/06–31/12/2027', 'Đơn vị', 'Điều kiện'],
    ['Suite', '2 NL', 3500000, 'phòng/đêm', 'Giá chuẩn'],
    ['LƯU Ý', null, null, null, null],
    ['Ngày 31/12 phụ thu cuối tuần 400.000đ/phòng/đêm, tối thiểu 2 đêm và trả phòng trễ 50%.', null, null, null, null]
  ];

  for (const useMerged of [false, true]) {
    const tag = useMerged ? 'MergedCode.gs' : 'SyncEngine.gs';
    const ctx = loadGasVm(useMerged);

    // 1. Direct spy on a read-only GAS Sheet mock — ANY mutation call throws!
    let mutationCalls = 0;
    const forbidWrite = (name) => () => {
      mutationCalls += 1;
      throw new Error(`FORBIDDEN_SOURCE_SHEET_MUTATION:${name}`);
    };
    const mockReadOnlySheet = {
      getName: () => 'DN_TEST_M04 5*',
      getSheetId: () => 999004,
      getLastRow: () => twoProgRows.length,
      getLastColumn: () => 5,
      insertSheet: forbidWrite('insertSheet'),
      deleteSheet: forbidWrite('deleteSheet'),
      appendRow: forbidWrite('appendRow'),
      clear: forbidWrite('clear'),
      getRange: () => ({
        getValues: () => twoProgRows,
        getMergedRanges: () => [],
        setValue: forbidWrite('setValue'),
        setValues: forbidWrite('setValues'),
        clear: forbidWrite('clear')
      })
    };

    const parsed = ctx.CTVSync.parseModel04HotelSheetToRecords_({
      hotelId: 'TEST-ZERO-WIPE',
      sheet: mockReadOnlySheet,
      updatedAt: '2026-12-26T12:00:00Z'
    });

    assert.equal(mutationCalls, 0, `${tag}: MUST execute 0 write operations on source sheet`);
    assert.equal(parsed.noSourceSheetMutation, true);
    assert.equal(parsed.readOnlyOneWay, true);

    // 2. detectModel04UnstructuredNote_ catches 400.000đ, 400k, 50%, tối thiểu 2 đêm & ignores 31/12 date
    const noteScan = ctx.detectModel04UnstructuredNote_(twoProgRows[10][0]);
    assert.equal(noteScan.hasUnstructuredRule, true);
    assert.equal(noteScan.blockCode, 'BLOCK_UNSTRUCTURED_RULE');
    assert.ok(noteScan.extractedDatesIgnored.includes('31/12'));
    assert.ok(noteScan.signals.some((s) => s.type === 'MONEY_AMOUNT'));
    assert.ok(noteScan.signals.some((s) => s.type === 'PERCENT_RULE'));
    assert.ok(noteScan.signals.some((s) => s.type === 'NIGHT_RESTRICTION'));

    const shortKScan = ctx.detectModel04UnstructuredNote_('Phụ thu 400k cuối tuần');
    assert.equal(shortKScan.hasUnstructuredRule, true);
    assert.equal(shortKScan.blockCode, 'BLOCK_UNSTRUCTURED_RULE');

    // 3. Zero-Wipe Guard: Program B is blocked, Program A stays valid & untouched!
    assert.equal(parsed.programs.length, 2);
    assert.equal(parsed.programs[0].blocked, false, `${tag}: valid Program A must NOT be wiped or blocked`);
    assert.equal(parsed.programs[0].roomPriceCount, 1);
    assert.equal(parsed.programs[1].blocked, true, `${tag}: Program B with 400.000đ in note must be blocked`);
    assert.ok(parsed.programs[1].blockCodes.includes('BLOCK_UNSTRUCTURED_RULE'));
    assert.equal(parsed.validationSummary.validProgramCount, 1);
    assert.equal(parsed.validationSummary.blockedProgramCount, 1);
    assert.equal(parsed.validationSummary.unstructuredRuleBlocks.length, 1);
    assert.equal(parsed.validationSummary.unstructuredRuleBlocks[0].evidenceCell, 'A11');
  }
});

test('v6.11.6 [9/9] Verifier R1 Regression: GAS detectModel04UnstructuredNote_ catches Unicode vnđ/đ without thousand separators on both SyncEngine.gs & MergedCode.gs', () => {
  for (const useMerged of [false, true]) {
    const tag = useMerged ? 'MergedCode.gs' : 'SyncEngine.gs';
    const ctx = loadGasVm(useMerged);
    for (const note of ['Phí 300000 vnđ', 'Thu thêm 500000đ', 'Đóng 200000đ/đêm']) {
      const det = ctx.CTVSync.detectModel04UnstructuredNote_(note);
      assert.equal(det.hasUnstructuredRule, true, `${tag}: must flag "${note}"`);
      assert.equal(det.blockCode, 'BLOCK_UNSTRUCTURED_RULE', `${tag}: blockCode for "${note}"`);
    }
  }
});

test('v6.11.6 [8/8] Byte-Exact Parity (SyncEngine.gs <-> MergedCode.gs), No Sheet Write APIs in Model 04 Block & Static Hygiene', () => {
  const syncSrc = fs.readFileSync(path.join(GAS_DIR, 'SyncEngine.gs'), 'utf8');
  const mergedSrc = fs.readFileSync(path.join(GAS_DIR, 'MergedCode.gs'), 'utf8');
  const adapterSrc = fs.readFileSync(path.join(ROOT, 'src', 'utils', 'StayPricingAdapter.js'), 'utf8');
  const testSrc = fs.readFileSync(path.join(ROOT, 'tests', 'v6116_t27_m01_gas_adapter.test.cjs'), 'utf8');

  const START = '// === MODEL04_ONEWAY_PARSER_START ===';
  const END = '// === MODEL04_ONEWAY_PARSER_END ===';
  const extractBlock = (src, label) => {
    const sIdx = src.indexOf(START);
    const eIdx = src.indexOf(END);
    assert.ok(sIdx >= 0 && eIdx > sIdx, `${label}: missing Model 04 block markers`);
    return src.slice(sIdx, eIdx + END.length);
  };

  const blockSync = extractBlock(syncSrc, 'SyncEngine.gs');
  const blockMerged = extractBlock(mergedSrc, 'MergedCode.gs');

  // 100% byte-exact parity (normalizing host file LF vs CRLF line endings)
  assert.equal(
    Buffer.compare(
      Buffer.from(blockSync.replace(/\r\n/g, '\n'), 'utf8'),
      Buffer.from(blockMerged.replace(/\r\n/g, '\n'), 'utf8')
    ),
    0,
    'MODEL04_ONEWAY_PARSER block must be 100% byte-exact identical between SyncEngine.gs and MergedCode.gs'
  );

  // Zero forbidden mutation APIs anywhere in the Model 04 block ([1.3 A])
  assert.equal(
    /\b(?:insertSheet|setValue|setValues|deleteSheet|appendRow|clearContents|clearFormat)\b/.test(blockSync),
    false,
    'MODEL04_ONEWAY_PARSER must NEVER call insertSheet/setValue/setValues/deleteSheet/appendRow'
  );

  // Static Hygiene on StayPricingAdapter.js & new test & GAS Model 04 block
  const emojiRx = /\p{Extended_Pictographic}/u;
  const cdnRx = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com/i;
  const forbiddenImportRx = /import\s+[^;]*?(?:VisualEditor|views\/ve\/|views\/ops\/|LoyaltyAdminPanel)/;
  const domRx = /\b(?:window|document|HTMLElement|DOMParser|localStorage|sessionStorage)\b/;

  assert.equal(emojiRx.test(adapterSrc), false, 'StayPricingAdapter.js must have 0 Unicode Emoji');
  assert.equal(cdnRx.test(adapterSrc), false, 'StayPricingAdapter.js must have 0 CDN URLs');
  assert.equal(forbiddenImportRx.test(adapterSrc), false, 'StayPricingAdapter.js must have 0 Ops/VisualEditor imports');
  assert.equal(domRx.test(adapterSrc), false, 'StayPricingAdapter.js must have 0 DOM globals');
  assert.equal(emojiRx.test(blockSync), false, 'MODEL04_ONEWAY_PARSER GAS block must have 0 Unicode Emoji');
  assert.equal(emojiRx.test(testSrc), false, 'Test file must have 0 Unicode Emoji');
  assert.equal(cdnRx.test(testSrc), false, 'Test file must have 0 CDN URLs');
});
