'use strict';
const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const GAS_DIR = __pWork('RC6', 'SOURCE-PRIVATE', 'gas');
const importEsm = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

function makeCell(text, number = null, extra = {}) {
  return {
    text: String(text ?? ''),
    number,
    links: extra.links || [],
    bold: Boolean(extra.bold),
    italic: Boolean(extra.italic),
    fontSize: extra.fontSize || 10,
    fontFamily: extra.fontFamily || null,
    background: extra.background || null,
    validation: extra.validation ?? false
  };
}

function makeSheetHeaderRows(hotelTitle, extraRows) {
  const rows = [
    [makeCell('DANH MỤC KHÁCH SẠN'), makeCell(hotelTitle), makeCell('TRẠNG THÁI DUYỆT'), makeCell('Đã duyệt', null, { validation: ['Đang sửa', 'Đã duyệt'] })],
    [makeCell(''), makeCell('5 sao')],
    [makeCell(''), makeCell('Địa chỉ: Việt Nam')],
    [makeCell('Hotline'), makeCell('0969 024 222')],
    [makeCell('Website'), makeCell('https://timestravel.vn')],
    [makeCell('Thời gian đặt'), makeCell('01/01/2026 - 31/12/2027')],
    [makeCell('Thời gian lưu trú'), makeCell('01/01/2026 - 31/12/2027')],
    [makeCell('Ngày cập nhật'), makeCell('18/12/2026')],
    [makeCell('Người phụ trách'), makeCell('Ms. Linh')],
    [makeCell('Đối tượng áp dụng'), makeCell('Khách nội địa')],
    ...extraRows
  ];
  return rows;
}

function loadGasBundle(extraGlobals = {}) {
  const parserSrc = fs.readFileSync(path.join(GAS_DIR, 'Parser.gs'), 'utf8');
  const syncSrc = fs.readFileSync(path.join(GAS_DIR, 'SyncEngine.gs'), 'utf8');
  const nativeSrc = fs.readFileSync(path.join(GAS_DIR, 'GoogleNativeEngine.gs'), 'utf8');
  const apiSrc = fs.readFileSync(path.join(GAS_DIR, 'WebAppApi.gs'), 'utf8');
  const secret = 'unit-test-secret-key-32-chars-minimum-v660';
  const webhookKey = 'tt_ai_webhook_key_v660_test_secret';
  const webhookHash = crypto.createHash('sha256').update(webhookKey).digest('hex');

  const propMap = new Map([
    ['CTV_SECRET', secret],
    ['CTV_OTP_RELAY_SECRET', secret],
    ['CTV_AI_WEBHOOK_HASH', webhookHash],
    ['CTV_FS_VAULT_KEY', 'a'.repeat(64)]
  ]);
  const cacheMap = new Map();
  const sentEmails = [];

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
    Utilities: {
      Charset: { UTF_8: 'UTF-8' },
      DigestAlgorithm: { SHA_256: 'SHA-256' },
      computeDigest: (_alg, val) => Array.from(crypto.createHash('sha256').update(String(val), 'utf8').digest()),
      computeHmacSha256Signature: (val, key) => Array.from(crypto.createHmac('sha256', String(key)).update(String(val), 'utf8').digest()),
      base64EncodeWebSafe: (bytes) => Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
      getUuid: () => crypto.randomUUID(),
      formatDate: () => '2026-12-18'
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => cacheMap.get(k) || null,
        put: (k, v) => { cacheMap.set(k, String(v)); },
        remove: (k) => { cacheMap.delete(k); }
      })
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (str) => ({
        setMimeType: () => ({ getContent: () => str })
      })
    },
    MailApp: {
      getRemainingDailyQuota: () => 95,
      sendEmail: (opts) => { sentEmails.push(opts); }
    },
    CTV: {
      config: () => ({ mode: 'PRODUCTION', book: 'BOOK_ID_1', allCatalog: true, approveAllCopy: true, gids: new Set() }),
      eligible: () => true,
      catalogRecord: () => undefined,
      digest: (s) => crypto.createHash('sha256').update(String(s), 'utf8').digest('hex'),
      hash: (v, d) => crypto.createHmac('sha256', secret).update(`${d}:${v}`, 'utf8').digest('hex'),
      key: (_cfg, suffix) => `CTV_RUNTIME_TEST_${suffix}`,
      props: () => ({
        getProperty: (k) => propMap.get(k) || '',
        setProperty: (k, v) => { propMap.set(k, String(v)); },
        deleteProperty: (k) => { propMap.delete(k); },
        getProperties: () => Object.fromEntries(propMap.entries())
      })
    },
    ...extraGlobals
  };

  vm.runInNewContext(
    `${parserSrc}\n${nativeSrc}\n${syncSrc}\n${apiSrc}\nthis.__GAS = { TimesSheet, CTVNative, CTVSync, CTVWeb, syncPriorityHotelsV660 };`,
    ctx,
    { filename: 'GasBundleV660.gs' }
  );
  return { ...ctx.__GAS, secret, webhookKey, cacheMap, sentEmails, propMap };
}

test('v6.6 [1/6] Mục 11 — Radisson Blu Phú Quốc (gid=959729455): Unicode dashes, multiline dd.mm.yy, Deluxe 18-19/12/2026 = 2.430.000 & Cần Sales kiểm (never Hết hạn)', async () => {
  const {
    normalizeViDateText,
    parseFlexibleDateSpans,
    resolveRoomRatesForStay,
    computeActiveMinRoomPrice
  } = await importEsm('src/PricingEngine.js');
  const LocalParser = require('../src/Parser.js');
  const { TimesSheet } = loadGasBundle();

  // All Unicode dashes [\u2010-\u2015\u2212] normalize to ASCII '-'
  const allDashes = '01\u201011\u201126 \u2012 22\u201312\u201426 | 05\u201509/02/2027 | 08\u221212/02/2027';
  assert.equal(normalizeViDateText(allDashes).includes('\u2013'), false);
  assert.equal(LocalParser.normalizeViDateText(allDashes), '01-11-26 - 22-12-26 | 05-09/02/2027 | 08-12/02/2027');

  const radissonCol = '01.11.26 - 22.12.26\n05.01.27 - 04.02.27\n15.02.27 - 31.03.27';
  const expectedSpans = [
    { from: '2026-11-01', to: '2026-12-22', conflict: false },
    { from: '2027-01-05', to: '2027-02-04', conflict: false },
    { from: '2027-02-15', to: '2027-03-31', conflict: false }
  ];
  assert.deepEqual(parseFlexibleDateSpans(radissonCol), expectedSpans);
  assert.deepEqual(JSON.parse(JSON.stringify(TimesSheet.structuredPeriod([radissonCol]).periods)), expectedSpans);

  // Left-shorthand, year-less inheritance from parent season, and single holiday dates
  assert.deepEqual(parseFlexibleDateSpans('05–09/02/2027, 08–12/02/2027'), [
    { from: '2027-02-05', to: '2027-02-09', conflict: false },
    { from: '2027-02-08', to: '2027-02-12', conflict: false }
  ]);
  assert.deepEqual(
    parseFlexibleDateSpans('24/12/2026; 31/12', {
      stayWindows: [{ from: '2026-11-01', to: '2027-02-28' }]
    }),
    [
      { from: '2026-12-24', to: '2026-12-24', conflict: false },
      { from: '2026-12-31', to: '2026-12-31', conflict: false }
    ]
  );

  // Runtime Self-Healing: even if legacy Firestore cached stale 2026-01-31 periods, dd.mm.yy in colLabel self-heals!
  const radissonRates = [{
    amount: 2430000,
    unit: 'VND/room/night',
    cellStatus: 'PRICE',
    colLabel: `COMMIT MÙA THƯỜNG\n${radissonCol}`,
    period: {
      periods: [{ from: '2025-11-01', to: '2026-01-31', conflict: false }],
      blackouts: [],
      days: '',
      weekdayCodes: []
    }
  }];

  const stay = resolveRoomRatesForStay(radissonRates, '2026-12-18', '2026-12-19', {
    programTitle: 'COMMIT 2026 - 2027',
    programKind: 'commit'
  });
  assert.equal(stay.status, 'EXACT');
  assert.equal(stay.rateValidityStatus, 'VALID');
  assert.equal(stay.baseTotalPerRoom, 2430000);
  assert.equal(stay.needsSalesAllotmentCheck, true);
  assert.equal(stay.allotmentStatus, 'NEEDS_SALES_CHECK');
  assert.equal(stay.allotmentLabel, 'Cần Sales kiểm');

  const radissonHotel = {
    id: 'radisson-pq-959729455',
    gid: '959729455',
    hotelName: 'RADISSON BLU RESORT PHÚ QUỐC 5 SAO',
    status: 'PUBLISHED',
    programs: [{
      title: 'COMMIT 2026 - 2027',
      kind: 'commit',
      prices: [{ rows: [{ room: 'Deluxe Room', occupancy: '2 NL', rates: radissonRates }] }]
    }]
  };
  const minRes = computeActiveMinRoomPrice(radissonHotel, '2026-12-18');
  assert.equal(minRes.status, 'ACTIVE', 'Radisson Blu MUST NOT report EXPIRED while Commit runs to 31/03/2027');
  assert.equal(minRes.price, 2430000);
  assert.equal(minRes.allotmentLabel, 'Cần Sales kiểm');
});

test('v6.6 [2/6] Mục 7 & Mục 6 — Bliss Hội An (gid=1112921349): extractSemanticBlackouts 04-11/02/2027 -> BLACKOUT_DATES, 24-26/12 = 5.560.000 (optional Noel Gala separated), 31/12 mandatory 1.300.000/NL', async () => {
  const {
    extractSemanticBlackouts,
    resolveRoomRatesForStay,
    evaluateStaySurcharges,
    buildPublicQuoteViewModel
  } = await importEsm('src/PricingEngine.js');
  const { TimesSheet } = loadGasBundle();

  const promoHeader = 'WINTER PROMOTION 2026 (01/11/2026 - 28/02/2027) - Không áp dụng trong giai đoạn 04/02 – 11/02/2027 (8 đêm)';
  assert.deepEqual(extractSemanticBlackouts(promoHeader), [
    { from: '2027-02-04', to: '2027-02-11', conflict: false }
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(TimesSheet.extractSemanticBlackouts(promoHeader))), [
    { from: '2027-02-04', to: '2027-02-11', conflict: false }
  ]);

  // Verify GAS Parser puts 01/11/2026-28/02/2027 in periods and 04/02-11/02/2027 in blackouts (never positive!)
  const gasPeriod = JSON.parse(JSON.stringify(TimesSheet.structuredPeriod([promoHeader])));
  assert.deepEqual(gasPeriod.periods, [{ from: '2026-11-01', to: '2027-02-28', conflict: false }]);
  assert.deepEqual(gasPeriod.blackouts, [{ from: '2027-02-04', to: '2027-02-11', conflict: false }]);

  const blissProgram = {
    id: 'bliss-winter-2026',
    title: 'WINTER PROMOTION 2026',
    kind: 'promo',
    prices: [{
      rows: [{
        room: 'Deluxe',
        occupancy: '2 NL + 2 TE',
        rates: [{
          amount: 2530000,
          unit: 'VND/room/night',
          cellStatus: 'PRICE',
          colLabel: '01/11/2026 - 28/02/2027',
          period: {
            periods: [{ from: '2026-11-01', to: '2027-02-28', conflict: false }],
            blackouts: [],
            days: '',
            weekdayCodes: []
          }
        }]
      }]
    }],
    conditions: [
      { text: 'Chương trình Winter Promotion không áp dụng giai đoạn 04/02 - 11/02/2027 (8 đêm).' },
      { text: 'Ưu đãi ở từ 03 đêm miễn phí nâng hạng (không áp dụng dịp Lễ 24/12 - 02/01/2027).' }
    ],
    surcharges: [
      { text: 'Phụ thu phòng đêm Lễ 24/12/2026: 500.000 VNĐ/phòng/đêm' },
      { text: 'Tiệc tối Đêm Noel 24/12/2026 (Tùy chọn): 1.200.000 VNĐ/NL' },
      { text: 'Tiệc tối Đêm Giao thừa 31/12/2026 (Bắt buộc): 1.300.000 VNĐ/NL' }
    ]
  };
  const blissRates = blissProgram.prices[0].rows[0].rates;

  // Blackout stay 1: 03-05/02/2027 (1 valid night 03/02 + 1 blackout night 04/02)
  const bo1 = resolveRoomRatesForStay(blissRates, '2027-02-03', '2027-02-05', { program: blissProgram });
  assert.equal(bo1.status, 'BLACKOUT_DATES');
  assert.deepEqual(bo1.blackoutNights, ['2027-02-04']);
  assert.equal(bo1.baseTotalPerRoom, 0);

  const vmBo1 = buildPublicQuoteViewModel({
    hotelName: 'Bliss Hội An Beach Resort & Wellness',
    roomName: 'Deluxe',
    program: blissProgram,
    programTitle: blissProgram.title,
    programKind: 'promo',
    fromDate: '2027-02-03',
    toDate: '2027-02-05',
    nights: 2,
    rooms: 1,
    adults: 2,
    rateStatus: bo1.status,
    roomTotal: bo1.baseTotalPerRoom,
    blackoutNights: bo1.blackoutNights
  });
  assert.equal(vmBo1.showRoomTotal, false);
  assert.equal(vmBo1.showGrandTotal, false);
  assert.equal(vmBo1.grandTotal, null);
  assert.ok(vmBo1.statusNote.includes('2027-02-04'));

  // Blackout stay 2: 04-06/02/2027 (2 blackout nights 04/02 & 05/02)
  const bo2 = resolveRoomRatesForStay(blissRates, '2027-02-04', '2027-02-06', { program: blissProgram });
  assert.equal(bo2.status, 'BLACKOUT_DATES');
  assert.deepEqual(bo2.blackoutNights, ['2027-02-04', '2027-02-05']);
  assert.equal(bo2.baseTotalPerRoom, 0);

  // Control stay: 28/02-02/03/2027 (01/03 is out-of-season, NOT blackout)
  const ctrl = resolveRoomRatesForStay(blissRates, '2027-02-28', '2027-03-02', { program: blissProgram });
  assert.equal(ctrl.status, 'PARTIAL');
  assert.deepEqual(ctrl.blackoutNights, []);
  assert.deepEqual(ctrl.missingDates, ['2027-03-01']);

  // Festive stay 1: 24-26/12/2026 (1 phòng, 2 NL) -> 2.530.000 x 2 + 500.000 = 5.560.000đ; Noel Gala separated as optional!
  const stayNoel = resolveRoomRatesForStay(blissRates, '2026-12-24', '2026-12-26', { program: blissProgram });
  assert.equal(stayNoel.status, 'EXACT');
  assert.equal(stayNoel.baseTotalPerRoom, 5060000);

  const surNoel = evaluateStaySurcharges({
    program: blissProgram,
    roomName: 'Deluxe',
    fromDate: '2026-12-24',
    toDate: '2026-12-26',
    rooms: 1,
    adults: 2,
    children: 0
  });
  assert.equal(surNoel.status, 'CONFIRMED');
  assert.equal(surNoel.mandatoryTotal, 500000);
  assert.equal(surNoel.optionalItems.length, 1);
  assert.ok(/Noel/i.test(surNoel.optionalItems[0].label));

  const vmNoel = buildPublicQuoteViewModel({
    hotelName: 'Bliss Hội An Beach Resort & Wellness',
    roomName: 'Deluxe',
    program: blissProgram,
    programTitle: blissProgram.title,
    programKind: 'promo',
    fromDate: '2026-12-24',
    toDate: '2026-12-26',
    rooms: 1,
    adults: 2,
    rateStatus: stayNoel.status,
    roomTotal: stayNoel.baseTotalPerRoom,
    roomPerNight: stayNoel.minNightRate
  });
  assert.equal(vmNoel.showGrandTotal, true);
  assert.equal(vmNoel.mandatorySurchargeTotal, 500000);
  assert.equal(vmNoel.grandTotal, 5560000);
  assert.equal(vmNoel.optionalSurcharges.length, 1);

  // Festive stay 2: 31/12/2026 - 01/01/2027 (1 phòng, 2 NL) -> Updated per The 20 #4.2: Gala Dinner Le/Tet chi ghi chu, khong cong tong
  const stayNye = resolveRoomRatesForStay(blissRates, '2026-12-31', '2027-01-01', { program: blissProgram });
  assert.equal(stayNye.status, 'EXACT');
  const vmNye = buildPublicQuoteViewModel({
    hotelName: 'Bliss Hội An Beach Resort & Wellness',
    roomName: 'Deluxe',
    program: blissProgram,
    programTitle: blissProgram.title,
    programKind: 'promo',
    fromDate: '2026-12-31',
    toDate: '2027-01-01',
    rooms: 1,
    adults: 2,
    rateStatus: stayNye.status,
    roomTotal: stayNye.baseTotalPerRoom,
    roomPerNight: stayNye.minNightRate
  });
  assert.equal(vmNye.mandatorySurchargeTotal, 0);
  assert.equal(vmNye.grandTotal, 2530000);
  assert.equal(vmNye.galaNotes.length, 1);
  assert.equal(vmNye.galaNotes[0].adultAmount, 1300000);
  assert.equal(vmNye.galaNotes[0].adultTotalForStay, 2600000);
});

test('v6.6 [3/6] Mục 5 & Mục 6 — HAIAN Riverfront (gid=537069082): <5 rooms vs >=5 rooms/30d lead boundary (29 vs 30), "Không áp dụng" Suite fallback (4.970.000), Tet 5.600.000 & 2026 isolation', async () => {
  const {
    parseRateColumnCondition,
    resolveRoomRatesForStay,
    evaluateStaySurcharges,
    buildPublicQuoteViewModel
  } = await importEsm('src/PricingEngine.js');

  const cUnder5 = parseRateColumnCondition('Dưới 5 phòng/đêm');
  assert.deepEqual(cUnder5, { minRooms: null, maxRooms: 4, minLeadDays: null, maxLeadDays: null, mode: 'AND', hasCondition: true });

  const cPromo = parseRateColumnCondition('Từ 5 phòng hoặc đặt sớm đặt trước 30 ngày');
  assert.deepEqual(cPromo, { minRooms: 5, maxRooms: null, minLeadDays: 30, maxLeadDays: null, mode: 'OR', hasCondition: true });

  const haianDetail = {
    id: 'haian-537069082',
    gid: '537069082',
    hotelName: 'HAIAN RIVERFRONT HOTEL DA NANG 4 SAO',
    status: 'PUBLISHED',
    programs: [
      {
        id: 'haian-2026',
        title: 'PROMOTION 2026',
        kind: 'promo',
        prices: [],
        surcharges: [{ text: 'Phụ thu Lễ Tết 2026 (05/02 - 09/02/2026): 300.000 VNĐ/phòng/đêm' }]
      },
      {
        id: 'haian-2027',
        title: 'PROMOTION 2027',
        kind: 'promo',
        prices: [{
          rows: [
            {
              room: 'Superior',
              occupancy: '2 NL',
              rates: [
                {
                  amount: 1240000,
                  unit: 'VND/room/night',
                  cellStatus: 'PRICE',
                  colLabel: '01/01/2027 - 31/05/2027 · Dưới 5 phòng/đêm',
                  period: { periods: [{ from: '2027-01-01', to: '2027-05-31', conflict: false }], blackouts: [], weekdayCodes: [] }
                },
                {
                  amount: 1180000,
                  unit: 'VND/room/night',
                  cellStatus: 'PRICE',
                  colLabel: '01/01/2027 - 31/05/2027 · Từ 5 phòng hoặc đặt sớm đặt trước 30 ngày',
                  period: { periods: [{ from: '2027-01-01', to: '2027-05-31', conflict: false }], blackouts: [], weekdayCodes: [] }
                },
                {
                  amount: 1310000,
                  unit: 'VND/room/night',
                  cellStatus: 'PRICE',
                  colLabel: '01/06/2027 - 31/08/2027 · Dưới 5 phòng/đêm',
                  period: { periods: [{ from: '2027-06-01', to: '2027-08-31', conflict: false }], blackouts: [], weekdayCodes: [] }
                },
                {
                  amount: 1250000,
                  unit: 'VND/room/night',
                  cellStatus: 'PRICE',
                  colLabel: '01/06/2027 - 31/08/2027 · Từ 5 phòng hoặc đặt sớm đặt trước 30 ngày',
                  period: { periods: [{ from: '2027-06-01', to: '2027-08-31', conflict: false }], blackouts: [], weekdayCodes: [] }
                }
              ]
            },
            {
              room: 'HAI AN Suite',
              occupancy: '2 NL',
              rates: [
                {
                  amount: 2450000,
                  unit: 'VND/room/night',
                  cellStatus: 'PRICE',
                  colLabel: '01/01/2027 - 31/05/2027 · Dưới 5 phòng/đêm',
                  period: { periods: [{ from: '2027-01-01', to: '2027-05-31', conflict: false }], blackouts: [], weekdayCodes: [] }
                },
                {
                  amount: null,
                  unit: 'VND/room/night',
                  cellStatus: 'STOP_SELL',
                  stopSell: true,
                  colLabel: '01/01/2027 - 31/05/2027 · Từ 5 phòng hoặc đặt sớm đặt trước 30 ngày',
                  period: { periods: [{ from: '2027-01-01', to: '2027-05-31', conflict: false }], blackouts: [], weekdayCodes: [] }
                },
                {
                  amount: 2520000,
                  unit: 'VND/room/night',
                  cellStatus: 'PRICE',
                  colLabel: '01/06/2027 - 31/08/2027 · Dưới 5 phòng/đêm',
                  period: { periods: [{ from: '2027-06-01', to: '2027-08-31', conflict: false }], blackouts: [], weekdayCodes: [] }
                },
                {
                  amount: null,
                  unit: 'VND/room/night',
                  cellStatus: 'NOT_APPLICABLE',
                  colLabel: '01/06/2027 - 31/08/2027 · Từ 5 phòng hoặc đặt sớm đặt trước 30 ngày',
                  period: { periods: [{ from: '2027-06-01', to: '2027-08-31', conflict: false }], blackouts: [], weekdayCodes: [] }
                }
              ]
            }
          ]
        }],
        surcharges: [
          { text: 'Phụ thu giai đoạn cao điểm / Lễ Tết: 350.000 VNĐ/phòng/đêm' },
          { text: '- Tết Dương lịch: 01/01/2027' },
          { text: '- Tết Âm lịch: 05–09/02/2027' },
          { text: 'Giường phụ: 550.000 VNĐ/giường/đêm' },
          { text: 'Trẻ em từ 6 - 11 tuổi: 250.000 VNĐ/trẻ/đêm' }
        ]
      }
    ]
  };

  const prog2027 = haianDetail.programs[1];
  const supRates = prog2027.prices[0].rows[0].rates;
  const suiteRates = prog2027.prices[0].rows[1].rates;

  // Superior 10-12/01/2027: 29 days lead vs 30 days lead (ZERO CONFLICT!)
  const supJan29 = resolveRoomRatesForStay(supRates, '2027-01-10', '2027-01-12', { rooms: 1, bookingDateIso: '2026-12-12', program: prog2027 });
  assert.equal(supJan29.status, 'EXACT');
  assert.equal(supJan29.leadDays, 29);
  assert.equal(supJan29.baseTotalPerRoom, 1240000 * 2);

  const supJan30 = resolveRoomRatesForStay(supRates, '2027-01-10', '2027-01-12', { rooms: 1, bookingDateIso: '2026-12-11', program: prog2027 });
  assert.equal(supJan30.status, 'EXACT');
  assert.equal(supJan30.leadDays, 30);
  assert.equal(supJan30.baseTotalPerRoom, 1180000 * 2);

  // Superior 10-12/07/2027: 29 days lead vs 30 days lead (ZERO CONFLICT!)
  const supJul29 = resolveRoomRatesForStay(supRates, '2027-07-10', '2027-07-12', { rooms: 1, bookingDateIso: '2027-06-11', program: prog2027 });
  assert.equal(supJul29.status, 'EXACT');
  assert.equal(supJul29.baseTotalPerRoom, 1310000 * 2);

  const supJul30 = resolveRoomRatesForStay(supRates, '2027-07-10', '2027-07-12', { rooms: 1, bookingDateIso: '2027-06-10', program: prog2027 });
  assert.equal(supJul30.status, 'EXACT');
  assert.equal(supJul30.baseTotalPerRoom, 1250000 * 2);

  // HAI AN Suite 31/05-02/06/2027 across 2 seasons when >=30 days lead OR >=5 rooms -> Fallback to <5 rooms = 4.970.000đ!
  const suiteCrossEarly = resolveRoomRatesForStay(suiteRates, '2027-05-31', '2027-06-02', { rooms: 1, bookingDateIso: '2026-12-18', program: prog2027 });
  assert.equal(suiteCrossEarly.status, 'EXACT');
  assert.equal(suiteCrossEarly.baseTotalPerRoom, 2450000 + 2520000);
  assert.equal(suiteCrossEarly.baseTotalPerRoom, 4970000);

  const suiteCross5Rooms = resolveRoomRatesForStay(suiteRates, '2027-05-31', '2027-06-02', { rooms: 5, bookingDateIso: '2027-05-25', program: prog2027 });
  assert.equal(suiteCross5Rooms.status, 'EXACT');
  assert.equal(suiteCross5Rooms.usedConditionFallback, true);
  assert.equal(suiteCross5Rooms.baseTotalPerRoom, 4970000);

  // HAI AN Suite 05-07/02/2027 (1 phòng, 2 NL) -> 4.900.000 + 350.000 x 2 = 5.600.000đ (strictly 2027 surcharge, NOT 300k 2026)
  const suiteTet = resolveRoomRatesForStay(suiteRates, '2027-02-05', '2027-02-07', { rooms: 1, bookingDateIso: '2026-12-18', program: prog2027 });
  assert.equal(suiteTet.status, 'EXACT');
  assert.equal(suiteTet.baseTotalPerRoom, 4900000);

  const surTet = evaluateStaySurcharges({
    program: prog2027,
    detail: haianDetail,
    roomName: 'HAI AN Suite',
    fromDate: '2027-02-05',
    toDate: '2027-02-07',
    rooms: 1,
    adults: 2,
    children: 0
  });
  assert.equal(surTet.status, 'CONFIRMED');
  assert.equal(surTet.mandatoryTotal, 700000);

  const vmSuiteTet = buildPublicQuoteViewModel({
    hotelName: haianDetail.hotelName,
    roomName: 'HAI AN Suite',
    program: prog2027,
    detail: haianDetail,
    programTitle: 'PROMOTION 2027',
    programKind: 'promo',
    fromDate: '2027-02-05',
    toDate: '2027-02-07',
    rooms: 1,
    adults: 2,
    rateStatus: suiteTet.status,
    roomTotal: suiteTet.baseTotalPerRoom,
    roomPerNight: suiteTet.minNightRate
  });
  assert.equal(vmSuiteTet.showGrandTotal, true);
  assert.equal(vmSuiteTet.grandTotal, 5600000);
});

test('v6.6 [4/6] Mục 6 & Mục 8 — Legacy Hội An (gid=1788326048): INVALID_DATES gate, Tet 08-10/02/2027 = 3.900.000, CAPACITY_EXCEEDED (1p 4NL blocked vs 2p 4NL = 7.000.000) & Provisional label', async () => {
  const {
    resolveRoomRatesForStay,
    evaluateOccupancyForStay,
    buildPublicQuoteViewModel
  } = await importEsm('src/PricingEngine.js');

  const legacyProg = {
    id: 'legacy-2027',
    title: 'HỢP ĐỒNG 2027',
    kind: 'contract',
    prices: [{
      rows: [{
        room: 'Superior Garden View Balcony',
        occupancy: '2 người lớn + 2 trẻ em',
        rates: [{
          amount: 1750000,
          unit: 'VND/room/night',
          cellStatus: 'PRICE',
          colLabel: '01/01/2027 - 31/12/2027',
          period: { periods: [{ from: '2027-01-01', to: '2027-12-31', conflict: false }], blackouts: [], weekdayCodes: [] }
        }]
      }]
    }],
    surcharges: [
      { text: 'Phụ thu Lễ/Tết (01/01/2027, 08–12/02/2027, 02/09/2027): 200.000 VNĐ/phòng/đêm' },
      { text: 'Phụ thu Lễ 30/04 - 01/05/2027 (Bắt buộc): Liên hệ Sales xác nhận mức phụ thu' },
      { text: 'Giường phụ: 750.000 VNĐ/giường/đêm (chỉ áp dụng hạng Suite)' }
    ]
  };
  const legacyRow = legacyProg.prices[0].rows[0];
  const legacyRates = legacyRow.rates;

  // 1. Date Gate: !fromDate, !toDate, toDate <= fromDate -> INVALID_DATES / INVALID_DATE_RANGE / baseTotalPerRoom: null
  for (const [f, t] of [['', '2027-01-10'], ['2027-01-10', ''], ['2027-01-10', '2027-01-10'], ['2027-01-12', '2027-01-10']]) {
    const inv = resolveRoomRatesForStay(legacyRates, f, t);
    assert.equal(inv.status, 'INVALID_DATES');
    assert.equal(inv.code, 'INVALID_DATE_RANGE');
    assert.equal(inv.baseTotalPerRoom, null);
  }

  // 2. Tet 08-10/02/2027 (1 phòng, 2 NL) = 3.500.000 + 200.000 x 2 = 3.900.000đ
  const tetStay = resolveRoomRatesForStay(legacyRates, '2027-02-08', '2027-02-10', { program: legacyProg });
  assert.equal(tetStay.status, 'EXACT');
  assert.equal(tetStay.baseTotalPerRoom, 3500000);

  const vmTet = buildPublicQuoteViewModel({
    hotelName: 'Legacy Hội An Resort',
    roomName: legacyRow.room,
    roomRow: legacyRow,
    program: legacyProg,
    programTitle: legacyProg.title,
    programKind: 'contract',
    fromDate: '2027-02-08',
    toDate: '2027-02-10',
    rooms: 1,
    adults: 2,
    rateStatus: tetStay.status,
    roomTotal: tetStay.baseTotalPerRoom,
    roomPerNight: tetStay.minNightRate
  });
  assert.equal(vmTet.showGrandTotal, true);
  assert.equal(vmTet.grandTotal, 3900000);

  // 3. Occupancy Guard: 1 phòng, 4 NL -> CAPACITY_EXCEEDED (blocks 3.500.000đ; does NOT auto-add extra bed!)
  const occ1p4a = evaluateOccupancyForStay({
    roomRow: legacyRow,
    roomName: legacyRow.room,
    program: legacyProg,
    rooms: 1,
    adults: 4,
    children: 0
  });
  assert.equal(occ1p4a.ok, false);
  assert.equal(occ1p4a.status, 'CAPACITY_EXCEEDED');
  assert.equal(occ1p4a.recommendedMinRooms, 2);

  const regStay = resolveRoomRatesForStay(legacyRates, '2027-01-08', '2027-01-10', { program: legacyProg });
  const vm1p4a = buildPublicQuoteViewModel({
    hotelName: 'Legacy Hội An Resort',
    roomName: legacyRow.room,
    roomRow: legacyRow,
    program: legacyProg,
    programTitle: legacyProg.title,
    programKind: 'contract',
    fromDate: '2027-01-08',
    toDate: '2027-01-10',
    rooms: 1,
    adults: 4,
    rateStatus: regStay.status,
    roomTotal: regStay.baseTotalPerRoom,
    roomPerNight: regStay.minNightRate
  });
  assert.equal(vm1p4a.rateStatus, 'CAPACITY_EXCEEDED');
  assert.equal(vm1p4a.occupancyStatus, 'CAPACITY_EXCEEDED');
  assert.equal(vm1p4a.showRoomTotal, false);
  assert.equal(vm1p4a.showGrandTotal, false);
  assert.equal(vm1p4a.grandTotal, null);
  assert.equal(vm1p4a.pricingLines.some(l => l.includes('3.500.000')), false);

  // 4. Control Occupancy: 2 phòng, 4 NL on 08-10/01/2027 -> 7.000.000đ
  const vm2p4a = buildPublicQuoteViewModel({
    hotelName: 'Legacy Hội An Resort',
    roomName: legacyRow.room,
    roomRow: legacyRow,
    program: legacyProg,
    programTitle: legacyProg.title,
    programKind: 'contract',
    fromDate: '2027-01-08',
    toDate: '2027-01-10',
    rooms: 2,
    adults: 4,
    rateStatus: regStay.status,
    roomTotal: regStay.baseTotalPerRoom * 2,
    roomPerNight: regStay.minNightRate
  });
  assert.equal(vm2p4a.rateStatus, 'EXACT');
  assert.equal(vm2p4a.occupancyStatus, 'OK');
  assert.equal(vm2p4a.showGrandTotal, true);
  assert.equal(vm2p4a.grandTotal, 7000000);

  // 5. Unconfirmed Mandatory Holiday Surcharge (30/04 - 02/05/2027) -> showGrandTotal: false, provisionalRoomLabel: 'Tạm tính tiền phòng'
  const mayStay = resolveRoomRatesForStay(legacyRates, '2027-04-30', '2027-05-02', { program: legacyProg });
  const vmMay = buildPublicQuoteViewModel({
    hotelName: 'Legacy Hội An Resort',
    roomName: legacyRow.room,
    roomRow: legacyRow,
    program: legacyProg,
    programTitle: legacyProg.title,
    programKind: 'contract',
    fromDate: '2027-04-30',
    toDate: '2027-05-02',
    rooms: 1,
    adults: 2,
    rateStatus: mayStay.status,
    roomTotal: mayStay.baseTotalPerRoom,
    roomPerNight: mayStay.minNightRate
  });
  assert.equal(vmMay.showRoomTotal, true);
  assert.equal(vmMay.showGrandTotal, false);
  assert.equal(vmMay.grandTotal, null);
  assert.equal(vmMay.provisionalRoomLabel, 'Tạm tính tiền phòng');
  assert.ok(vmMay.pricingLines.some(l => l.startsWith('Tạm tính tiền phòng: 3.500.000 đ')));
  assert.equal(vmMay.pricingLines.some(l => l.includes('Tổng tiền trọn gói')), false);
});

test('v6.6 [5/6] Mục 14 & Mục 15 — Angsana & Dhawa Hồ Tràm (gid=876259639) 3-tier weekday merge + 14/15d lead & Sheraton Grand Đà Nẵng (gid=850538557) auto-rebind', async () => {
  const {
    parseRateColumnCondition,
    mergeSplitWeekdayRoomRows,
    resolveRoomRatesForStay,
    resolveBestRoomProgramForStay,
    buildPublicQuoteViewModel
  } = await importEsm('src/PricingEngine.js');
  const { TimesSheet, CTVSync } = loadGasBundle();

  // Verify parseRateColumnCondition on Angsana columns
  assert.deepEqual(parseRateColumnCondition('Đặt 0-14 ngày trước check-in'), {
    minRooms: null, maxRooms: null, minLeadDays: 0, maxLeadDays: 14, mode: 'AND', hasCondition: true
  });
  assert.deepEqual(parseRateColumnCondition('Ít nhất 15 ngày trước ngày đến'), {
    minRooms: null, maxRooms: null, minLeadDays: 15, maxLeadDays: null, mode: 'AND', hasCondition: true
  });

  // 1. GAS Parser.gs: parse Angsana 3-row NGÀY Ở table ("Ngày thường", "Thứ sáu", "Thứ bảy") -> merges into 1 canonical room
  const angsanaSheetRows = makeSheetHeaderRows('VT_ANGSANA & DHAWA HỒ TRÀM 5 SAO', [
    [makeCell('BẢNG GIÁ HỢP ĐỒNG 2027 (03/01/2027 - 05/02/2027)')],
    [makeCell('HẠNG PHÒNG'), makeCell('SỐ KHÁCH'), makeCell('NGÀY Ở'), makeCell('Đặt 0-14 ngày trước check-in'), makeCell('Ít nhất 15 ngày trước ngày đến')],
    [makeCell('Garden View Suite King/Twin'), makeCell('2 NL'), makeCell('Ngày thường'), makeCell('3.000.000', 3000000), makeCell('2.800.000', 2800000)],
    [makeCell(''), makeCell('2 NL'), makeCell('Thứ sáu'), makeCell('3.500.000', 3500000), makeCell('3.300.000', 3300000)],
    [makeCell(''), makeCell('2 NL'), makeCell('Thứ bảy'), makeCell('4.100.000', 4100000), makeCell('3.900.000', 3900000)]
  ]);
  const parsedAngsana = TimesSheet.parse({
    gid: 876259639,
    title: 'VT_ANGSANA & DHAWA HỒ TRÀM 5*',
    hidden: false,
    rows: angsanaSheetRows,
    merges: ['A13:A15']
  });
  const pubAngsana = CTVSync.publicModel(parsedAngsana, 876259639);
  assert.equal(pubAngsana.gid, '876259639');
  assert.ok(pubAngsana.syncSchemaVersion >= 660, 'syncSchemaVersion must be >= 660');
  const pubRows = pubAngsana.programs[0].prices[0].rows;
  assert.equal(pubRows.length, 1, 'Ngày thường / Thứ sáu / Thứ bảy MUST merge into 1 canonical room row');
  assert.equal(pubRows[0].room, 'Garden View Suite King/Twin');

  // Boundary check 14 vs 15 lead days on Wednesday 20/01/2027 -> Thursday 21/01/2027
  const ang14 = resolveRoomRatesForStay(pubRows[0].rates, '2027-01-20', '2027-01-21', {
    bookingDateIso: '2027-01-06',
    programTitle: pubAngsana.programs[0].title
  });
  assert.equal(ang14.status, 'EXACT');
  assert.equal(ang14.leadDays, 14);
  assert.equal(ang14.baseTotalPerRoom, 3000000);

  const ang15 = resolveRoomRatesForStay(pubRows[0].rates, '2027-01-20', '2027-01-21', {
    bookingDateIso: '2027-01-05',
    programTitle: pubAngsana.programs[0].title
  });
  assert.equal(ang15.status, 'EXACT');
  assert.equal(ang15.leadDays, 15);
  assert.equal(ang15.baseTotalPerRoom, 2800000);

  // Cross-weekday stay Thu 21/01 -> Sun 24/01/2027 (>=15d lead): Thu (2.8M) + Fri (3.3M) + Sat (3.9M) = 10.000.000đ!
  const angThuSun = resolveRoomRatesForStay(pubRows[0].rates, '2027-01-21', '2027-01-24', {
    bookingDateIso: '2027-01-01',
    programTitle: pubAngsana.programs[0].title
  });
  assert.equal(angThuSun.status, 'EXACT');
  assert.equal(angThuSun.baseTotalPerRoom, 2800000 + 3300000 + 3900000);

  // 2. Runtime Self-Healing mergeSplitWeekdayRoomRows on pre-sync split rows (where old GAS put [0,1,2,3,4,5] on Ngày thường!)
  const legacySplitRows = [
    {
      room: 'Garden View Suite King/Twin · Ngày thường',
      occupancy: '2 NL',
      rates: [{ amount: 2800000, colLabel: '03/01 - 05/02/2027 · Ít nhất 15 ngày trước ngày đến', period: { periods: [{ from: '2027-01-03', to: '2027-02-05' }], blackouts: [], weekdayCodes: [0, 1, 2, 3, 4, 5] } }]
    },
    {
      room: 'Garden View Suite King/Twin · Thứ sáu',
      occupancy: '2 NL',
      rates: [{ amount: 3300000, colLabel: '03/01 - 05/02/2027 · Ít nhất 15 ngày trước ngày đến', period: { periods: [{ from: '2027-01-03', to: '2027-02-05' }], blackouts: [], weekdayCodes: [] } }]
    },
    {
      room: 'Garden View Suite King/Twin · Thứ bảy',
      occupancy: '2 NL',
      rates: [{ amount: 3900000, colLabel: '03/01 - 05/02/2027 · Ít nhất 15 ngày trước ngày đến', period: { periods: [{ from: '2027-01-03', to: '2027-02-05' }], blackouts: [], weekdayCodes: [6] } }]
    }
  ];
  const healed = mergeSplitWeekdayRoomRows(legacySplitRows);
  assert.equal(healed.length, 1);
  assert.equal(healed[0].room, 'Garden View Suite King/Twin');
  const healedFri = resolveRoomRatesForStay(healed[0].rates, '2027-01-22', '2027-01-23', { bookingDateIso: '2027-01-01' });
  assert.equal(healedFri.status, 'EXACT');
  assert.equal(healedFri.baseTotalPerRoom, 3300000, 'Healed Friday night MUST pick 3.300.000 without colliding with Ngày thường');

  // 3. Sheraton Grand Đà Nẵng (gid=850538557): 19-20/01/2027 auto-rebind to TOP ACCOUNT 2027 - NỘI ĐỊA
  const sheratonDetail = {
    id: 'sheraton-850538557',
    gid: '850538557',
    hotelName: 'SHERATON GRAND ĐÀ NẴNG RESORT 5 SAO',
    status: 'PUBLISHED',
    programs: [
      {
        title: 'TOP ACCOUNT 2026 - NỘI ĐỊA',
        kind: 'top_account',
        prices: [{
          rows: [
            { room: 'Deluxe Bay View', occupancy: '2 NL', rates: [{ amount: 3100000, colLabel: 'LOW 01/01 - 31/12/2026', period: { periods: [{ from: '2026-01-01', to: '2026-12-31' }], blackouts: [], weekdayCodes: [] } }] },
            { room: 'Deluxe Pool View', occupancy: '2 NL', rates: [{ amount: 3400000, colLabel: 'LOW 01/01 - 31/12/2026', period: { periods: [{ from: '2026-01-01', to: '2026-12-31' }], blackouts: [], weekdayCodes: [] } }] }
          ]
        }]
      },
      {
        title: 'TOP ACCOUNT 2027 - NỘI ĐỊA',
        kind: 'top_account',
        prices: [{
          rows: [
            { room: 'Deluxe Bay View', occupancy: '2 NL', rates: [{ amount: 3300000, colLabel: 'LOW\n01/01 - 04/02/2027', period: { periods: [{ from: '2027-01-01', to: '2027-02-04' }], blackouts: [], weekdayCodes: [] } }] },
            { room: 'Deluxe Pool View', occupancy: '2 NL', rates: [{ amount: 3600000, colLabel: 'LOW\n01/01 - 04/02/2027', period: { periods: [{ from: '2027-01-01', to: '2027-02-04' }], blackouts: [], weekdayCodes: [] } }] }
          ]
        }]
      }
    ]
  };

  const bayRebound = resolveBestRoomProgramForStay(sheratonDetail, {
    roomName: 'Deluxe Bay View',
    preferredProgramTitle: 'TOP ACCOUNT 2026 - NỘI ĐỊA',
    fromDate: '2027-01-19',
    toDate: '2027-01-20',
    rooms: 1
  });
  assert.equal(bayRebound.rebound, true);
  assert.equal(bayRebound.programTitle, 'TOP ACCOUNT 2027 - NỘI ĐỊA');
  assert.equal(bayRebound.stay.status, 'EXACT');
  assert.equal(bayRebound.stay.baseTotalPerRoom, 3300000);

  const poolRebound = resolveBestRoomProgramForStay(sheratonDetail, {
    roomName: 'Deluxe Pool View',
    preferredProgramTitle: 'TOP ACCOUNT 2026 - NỘI ĐỊA',
    fromDate: '2027-01-19',
    toDate: '2027-01-20',
    rooms: 1
  });
  assert.equal(poolRebound.stay.baseTotalPerRoom, 3600000);

  const vmSheraton = buildPublicQuoteViewModel({
    hotelName: sheratonDetail.hotelName,
    roomName: 'Deluxe Bay View',
    programTitle: bayRebound.programTitle,
    programKind: 'top_account',
    fromDate: '2027-01-19',
    toDate: '2027-01-20',
    rooms: 1,
    adults: 2,
    rateStatus: bayRebound.stay.status,
    roomTotal: bayRebound.stay.baseTotalPerRoom,
    roomPerNight: bayRebound.stay.minNightRate
  });
  assert.equal(vmSheraton.showGrandTotal, true);
  assert.equal(vmSheraton.grandTotal, 3300000);
  assert.equal(vmSheraton.needsSalesAllotmentCheck, true);
  assert.equal(vmSheraton.allotmentLabel, 'Cần Sales kiểm');
});

test('v6.6 [6/6] Mục 1, 2, 14 — GAS st.ff fontFamily, 485 Trần Hưng Đạo, fallbackProduct gid, syncPriorityHotelsV660, sendCtvOtpEmail & Zero-Emoji invariant', () => {
  const { TimesSheet, CTVNative, CTVSync, CTVWeb, secret, webhookKey, sentEmails } = loadGasBundle();

  // 1. GoogleNativeEngine -> Parser -> SyncEngine extracts st.ff (fontFamily) into sheetMirror.sp
  assert.ok(CTVNative.FIELDS_GRID.includes('fontFamily'), 'FIELDS_GRID must request textFormat.fontFamily');
  const adapted = CTVNative.adaptSheetGridToParserInput_({
    properties: { sheetId: 876259639, title: 'VT_ANGSANA & DHAWA HỒ TRÀM 5*', hidden: false },
    merges: [],
    data: [{
      rowData: [
        {
          values: [
            { formattedValue: 'DANH MỤC KHÁCH SẠN' },
            { formattedValue: 'ANGSANA HỒ TRÀM', effectiveFormat: { textFormat: { bold: true, fontFamily: 'Times New Roman' } } },
            { formattedValue: 'TRẠNG THÁI DUYỆT' },
            { formattedValue: 'Đã duyệt', dataValidation: { condition: { type: 'ONE_OF_LIST', values: [{ userEnteredValue: 'Đang sửa' }, { userEnteredValue: 'Đã duyệt' }] } } }
          ]
        },
        ...Array.from({ length: 9 }, () => ({ values: [{ formattedValue: '' }] })),
        { values: [{ formattedValue: 'HỢP ĐỒNG 2027', effectiveFormat: { textFormat: { bold: true, fontFamily: 'Montserrat' } } }] },
        { values: [{ formattedValue: 'HẠNG PHÒNG' }, { formattedValue: '01/01 - 31/12/2027', effectiveFormat: { textFormat: { bold: true, fontFamily: 'Roboto' } } }] },
        { values: [{ formattedValue: 'Garden View Suite', effectiveFormat: { textFormat: { fontFamily: 'Times New Roman' } } }, { formattedValue: '2.800.000', effectiveValue: { numberValue: 2800000 } }] }
      ]
    }]
  }, 'BOOK_ID_1', new Map(), new Map());
  assert.equal(adapted.rows[12][0].fontFamily, 'Times New Roman');
  const parsed = TimesSheet.parse(adapted);
  const pub = CTVSync.publicModel(parsed, 876259639);
  assert.ok(pub.syncSchemaVersion >= 660, 'syncSchemaVersion must be >= 660');
  assert.ok(pub.sheetMirror.sp.some(st => st.ff === 'Times New Roman'), 'sheetMirror.sp must contain st.ff = Times New Roman');

  // 2. fallbackProduct preserves gid: String(tabMeta.gid || '') and syncSchemaVersion: 660
  const mockFallbackSheet = {
    getSheetId: () => 876259639,
    getName: () => 'VT_ANGSANA & DHAWA HỒ TRÀM 5*',
    getLastRow: () => 0,
    getLastColumn: () => 0
  };
  const mockBook = { getSheetByName: () => null, getSheets: () => [] };
  const fb = CTVSync.fallbackProduct(mockFallbackSheet, mockBook, { gid: '876259639' }, 'NO_PUBLIC_PRICE');
  assert.equal(fb.gid, '876259639');
  assert.ok(fb.syncSchemaVersion >= 660, 'fallback syncSchemaVersion must be >= 660');

  // 3. SyncEngine.parseCompanyDirectory uses 485 Trần Hưng Đạo, Phường An Hải, Đà Nẵng
  const mockDirSheet = {
    getName: () => 'THÔNG TIN LIÊN HỆ',
    getLastRow: () => 8,
    getLastColumn: () => 6,
    getRange: () => ({
      getDisplayValues: () => Array.from({ length: 8 }, () => ['', '', '', '', '', '']),
      getRichTextValues: () => []
    })
  };
  const dir = CTVSync.parseCompanyDirectory({
    getSheetByName: (n) => (n === 'THÔNG TIN LIÊN HỆ' ? mockDirSheet : null),
    getSheets: () => [mockDirSheet]
  });
  const dnOffice = dir.offices.find(o => o.city === 'Đà Nẵng');
  assert.equal(dnOffice.address, '485 Trần Hưng Đạo, Phường An Hải, Đà Nẵng');
  assert.equal(dir.offices.find(o => o.city === 'Hà Nội').address, '415 Nguyễn Khang, Cầu Giấy, Hà Nội');
  assert.equal(dir.offices.find(o => o.city === 'Phú Thọ').address, 'LA18 Khu đô thị Thương Mại Việt Trì, Phú Thọ');

  // 4. PRIORITY_GIDS_V660 contains exact 6 priority hotel gids
  assert.deepEqual([...CTVSync.PRIORITY_GIDS_V660], [
    '537069082', '1788326048', '1112921349', '959729455', '876259639', '850538557'
  ]);

  // 5. WebAppApi sendCtvOtpEmail: HMAC-SHA256 verification, email dispatch & CacheService rate-limit cooldown
  const email = 'ctv.tester@example.com';
  const otpCode = '682941';
  const fullName = 'Nguyễn Văn A';
  const ts = Date.now();
  const sig = crypto.createHmac('sha256', secret).update(`${email}|${otpCode}|${ts}`).digest('hex');

  const badSigRes = CTVWeb.handle('POST', {
    postData: { contents: JSON.stringify({ action: 'sendCtvOtpEmail', email, otpCode, fullName, ts, sig: '0'.repeat(64) }) }
  });
  assert.equal(badSigRes.ok, false);
  assert.equal(badSigRes.status, 401);
  assert.equal(sentEmails.length, 0);

  const okOtpRes = CTVWeb.handle('POST', {
    postData: { contents: JSON.stringify({ action: 'sendCtvOtpEmail', email, otpCode, fullName, ts, sig }) }
  });
  assert.equal(okOtpRes.ok, true);
  assert.equal(okOtpRes.status, 200);
  assert.equal(sentEmails.length, 1);
  assert.equal(sentEmails[0].to, email);
  assert.ok(sentEmails[0].body.includes(otpCode));
  assert.ok(sentEmails[0].body.includes('485 Trần Hưng Đạo'));

  // Immediate second request within 55s cooldown -> 429 OTP_COOLDOWN
  const cooldownRes = CTVWeb.handle('POST', {
    postData: { contents: JSON.stringify({ action: 'sendCtvOtpEmail', email, otpCode, fullName, ts, webhookKey }) }
  });
  assert.equal(cooldownRes.ok, false);
  assert.equal(cooldownRes.status, 429);
  assert.equal(cooldownRes.error, 'OTP_COOLDOWN');

  // MergedCode.gs includes all new v6.6 symbols
  const mergedSrc = fs.readFileSync(path.join(GAS_DIR, 'MergedCode.gs'), 'utf8');
  assert.ok(mergedSrc.includes('syncPriorityHotelsV660'));
  assert.ok(mergedSrc.includes('sendCtvOtpEmail'));
  assert.ok(mergedSrc.includes('aiProductSyncPriority660'));
  assert.ok(mergedSrc.includes('485 Trần Hưng Đạo, Phường An Hải, Đà Nẵng'));

  // Zero-Emoji invariant across all owned JS/test files
  const emojiRx = /\p{Extended_Pictographic}/u;
  for (const rel of ['src/PricingEngine.js', 'src/Parser.js', 'tests/v66_pricing_6hotels.test.cjs']) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(emojiRx.test(content), false, `Forbidden emoji found in ${rel}`);
  }
});
