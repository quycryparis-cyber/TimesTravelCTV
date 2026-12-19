'use strict';
const { resolveWork: __pWork } = require('./_portable.cjs');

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

function makeSheetHeaderRows(hotelTitle, stayPeriodText, extraRows) {
  return [
    [makeCell('DANH MỤC KHÁCH SẠN'), makeCell(hotelTitle), makeCell('TRẠNG THÁI DUYỆT'), makeCell('Đã duyệt', null, { validation: ['Đang sửa', 'Đã duyệt'] })],
    [makeCell(''), makeCell('5 sao')],
    [makeCell(''), makeCell('Địa chỉ: Việt Nam')],
    [makeCell('Hotline'), makeCell('0969 024 222')],
    [makeCell('Website'), makeCell('https://timestravel.vn')],
    [makeCell('Thời gian đặt'), makeCell(stayPeriodText)],
    [makeCell('Thời gian lưu trú'), makeCell(stayPeriodText)],
    [makeCell('Ngày cập nhật'), makeCell('19/12/2026')],
    [makeCell('Người phụ trách'), makeCell('Ms. Linh')],
    [makeCell('Đối tượng áp dụng'), makeCell('Khách nội địa')],
    ...extraRows
  ];
}

function loadGasParserAndSync() {
  const parserSrc = fs.readFileSync(path.join(GAS_DIR, 'Parser.gs'), 'utf8');
  const syncSrc = fs.readFileSync(path.join(GAS_DIR, 'SyncEngine.gs'), 'utf8');
  const secret = 'unit-test-secret-key-v68-pricing-tickets-32chars';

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
      getUuid: () => crypto.randomUUID(),
      formatDate: () => '2026-12-19'
    },
    Session: {
      getScriptTimeZone: () => 'Asia/Ho_Chi_Minh'
    },
    CTV: {
      config: () => ({ mode: 'PRODUCTION', book: 'BOOK_V68', allCatalog: true, approveAllCopy: true, gids: new Set() }),
      eligible: () => true,
      catalogRecord: () => undefined,
      digest: (s) => crypto.createHash('sha256').update(String(s), 'utf8').digest('hex'),
      hash: (v, d) => crypto.createHmac('sha256', secret).update(`${d}:${v}`, 'utf8').digest('hex'),
      key: (_cfg, suffix) => `CTV_TEST_V68_${suffix}`,
      props: () => ({ getProperty: () => '', setProperty: () => {}, deleteProperty: () => {}, getProperties: () => ({}) })
    }
  };

  vm.runInNewContext(
    `${parserSrc}\n${syncSrc}\nthis.__GAS = { TimesSheet, CTVSync };`,
    ctx,
    { filename: 'GasBundleV68.gs' }
  );
  return ctx.__GAS;
}

test('v6.8 INV-6 [1/5] Radisson Blu Phú Quốc (31/03/2027, 2.430.000đ) & Jardin de Pù Luông (gid 857337425 -> 28/02/2027): never false EXPIRED when prelude is 2026 or 5+ expired 2026 windows exist', async () => {
  const { computeActiveMinRoomPrice, parseFlexibleDateSpans, resolveRoomRatesForStay } = await importEsm('src/PricingEngine.js');
  const LocalParser = require('../src/Parser.js');
  const { TimesSheet, CTVSync } = loadGasParserAndSync();
  const today = '2026-12-19';

  // 1. Radisson Blu: 6 cheaper EXPIRED 2026 windows + 1 active Commitment window to 31/03/2027 (2.430.000đ)
  const radissonProduct = {
    id: 'radisson-pq',
    gid: '959729455',
    hotelName: 'RADISSON BLU RESORT PHÚ QUỐC 5 SAO',
    status: 'PUBLISHED',
    stayPeriod: '01/01/2026 - 31/12/2026',
    programs: [
      {
        title: 'PROMO 2026',
        kind: 'promo',
        prices: [{
          rows: [{
            room: 'Deluxe',
            occupancy: '2 NL',
            rates: [
              { amount: 1500000, colLabel: '01/01/2026 - 31/01/2026', period: { periods: [{ from: '2026-01-01', to: '2026-01-31' }] } },
              { amount: 1550000, colLabel: '01/02/2026 - 28/02/2026', period: { periods: [{ from: '2026-02-01', to: '2026-02-28' }] } },
              { amount: 1600000, colLabel: '01/03/2026 - 31/03/2026', period: { periods: [{ from: '2026-03-01', to: '2026-03-31' }] } },
              { amount: 1650000, colLabel: '01/04/2026 - 30/04/2026', period: { periods: [{ from: '2026-04-01', to: '2026-04-30' }] } },
              { amount: 1700000, colLabel: '01/05/2026 - 31/05/2026', period: { periods: [{ from: '2026-05-01', to: '2026-05-31' }] } },
              { amount: 1750000, colLabel: '01/06/2026 - 30/06/2026', period: { periods: [{ from: '2026-06-01', to: '2026-06-30' }] } }
            ]
          }]
        }]
      },
      {
        title: 'COMMIT 2026 - 2027',
        kind: 'commit',
        prices: [{
          rows: [{
            room: 'Deluxe Room',
            occupancy: '2 NL',
            rates: [{
              amount: 2430000,
              unit: 'VND/room/night',
              cellStatus: 'PRICE',
              colLabel: 'COMMIT MÙA THƯỜNG\n01.11.26 - 22.12.26\n05.01.27 - 04.02.27\n15.02.27 - 31.03.27',
              period: {
                periods: [{ from: '2026-01-01', to: '2026-10-31', conflict: false }],
                blackouts: [],
                days: '',
                weekdayCodes: []
              }
            }]
          }]
        }]
      }
    ]
  };

  // GAS SyncEngine.priceWindowsOf MUST NOT evict the active 2027 window behind 6 cheaper expired 2026 windows!
  const gasPw = CTVSync.priceWindowsOf(radissonProduct, today);
  assert.ok(gasPw.some(w => w.t === '2027-03-31' && w.p === 2430000), 'GAS priceWindowsOf must keep active 31/03/2027 Commitment window');
  const gasMin = CTVSync.minPriceOf(radissonProduct, today);
  assert.equal(gasMin, 2430000);

  // Outer card pw evaluation & detail evaluation must match 100% and NEVER say "còn quỹ"
  const cardEval = computeActiveMinRoomPrice({ id: 'radisson-pq', pw: gasPw, minPrice: gasMin }, today);
  const detailEval = computeActiveMinRoomPrice(radissonProduct, today);
  assert.equal(cardEval.status, 'ACTIVE');
  assert.equal(cardEval.price, 2430000);
  assert.equal(detailEval.status, 'ACTIVE');
  assert.equal(detailEval.price, 2430000);
  assert.equal(/còn\s*quỹ/i.test(cardEval.allotmentLabel || ''), false);
  assert.equal(/còn\s*quỹ/i.test(detailEval.allotmentLabel || ''), false);

  // 2. Jardin de Pù Luông (gid 857337425): open-ended "đến 28/02/2027" + preserved 2026 validity
  assert.deepEqual(parseFlexibleDateSpans('Thời gian đặt/lưu trú: đến 28/02/2027'), [
    { from: '2026-01-01', to: '2027-02-28', conflict: false }
  ]);
  assert.deepEqual(LocalParser.parseFlexibleDateSpans('Áp dụng đến hết 28/02/2027'), [
    { from: '2026-01-01', to: '2027-02-28', conflict: false }
  ]);

  const jardinRows = makeSheetHeaderRows('TH_JARDIN DE PÙ LUÔNG', 'Áp dụng đến 28/02/2027', [
    [makeCell('BẢNG GIÁ HỢP ĐỒNG')],
    [makeCell('HẠNG PHÒNG'), makeCell('SỐ KHÁCH'), makeCell('Ngày thường'), makeCell('Cuối tuần')],
    [makeCell('Bungalow Garden View'), makeCell('2 NL'), makeCell('1.350.000', 1350000), makeCell('1.650.000', 1650000)]
  ]);
  const parsedJardin = TimesSheet.parse({ gid: 857337425, title: 'TH_JARDIN DE PÙ LUÔNG', hidden: false, rows: jardinRows, merges: [] });
  const pubJardin = CTVSync.publicModel(parsedJardin, 857337425);
  const jardinPw = CTVSync.priceWindowsOf(pubJardin, today);
  assert.ok(jardinPw.some(w => w.t === '2027-02-28' && w.p === 1350000), 'Jardin GAS pw must extend to 2027-02-28');

  const jardinCardEval = computeActiveMinRoomPrice({ id: pubJardin.id, pw: jardinPw, stayPeriod: pubJardin.stayPeriod }, today);
  const jardinDetailEval = computeActiveMinRoomPrice(pubJardin, today);
  assert.equal(jardinCardEval.status, 'ACTIVE');
  assert.equal(jardinCardEval.price, 1350000);
  assert.equal(jardinDetailEval.status, 'ACTIVE');
  assert.equal(jardinDetailEval.price, 1350000);

  // Stay check in Feb 2027 succeeds
  const jardinFeb = resolveRoomRatesForStay(pubJardin.programs[0].prices[0].rows[0].rates, '2027-02-10', '2027-02-12', {
    program: pubJardin.programs[0],
    stayPeriod: pubJardin.stayPeriod
  });
  assert.equal(jardinFeb.status, 'EXACT');
  assert.equal(jardinFeb.baseTotalPerRoom, 1350000 * 2);
});

test('v6.8 INV-6 [2/5] Brics Boutique Đà Lạt (gid 1282383958): prelude 2026 does NOT break Hợp đồng 2027 (rows 49-52, Superior 900.000đ) and preserves active 2026 contract', async () => {
  const { computeActiveMinRoomPrice, healHotelProgramsV68, resolveRoomRatesForStay } = await importEsm('src/PricingEngine.js');
  const { TimesSheet, CTVSync } = loadGasParserAndSync();
  const today = '2026-12-19';

  // Build sheet matching real Brics structure: prelude = 2026, Hợp đồng 2026 in upper rows, Hợp đồng 2027 at rows 49-52!
  const extraRows = [];
  extraRows.push([makeCell('HỢP ĐỒNG 2026')]); // row 11
  extraRows.push([makeCell('HẠNG PHÒNG'), makeCell('SỐ KHÁCH'), makeCell('Ngày thường (01/01 - 31/12)')]); // row 12
  extraRows.push([makeCell('Superior'), makeCell('2 NL'), makeCell('850.000', 850000)]); // row 13
  // Pad rows 14..48 so Hợp đồng 2027 starts at exact row 49 (index 48)
  while (10 + extraRows.length < 48) {
    extraRows.push([makeCell('')]);
  }
  extraRows.push([makeCell('BẢNG GIÁ HỢP ĐỒNG 2027')]); // row 49
  extraRows.push([makeCell('HẠNG PHÒNG / ROOM TYPE'), makeCell('SỐ KHÁCH'), makeCell('Mùa cao điểm ngày thường (01/01 - 31/12)')]); // row 50
  extraRows.push([makeCell('Superior'), makeCell('2 NL'), makeCell('900.000', 900000)]); // row 51
  extraRows.push([makeCell('Deluxe'), makeCell('2 NL'), makeCell('1.100.000', 1100000)]); // row 52

  const bricsRows = makeSheetHeaderRows('DL_BRICS BOUTIQUE ĐÀ LẠT', '01/01/2026 - 31/12/2026', extraRows);
  assert.equal(bricsRows[48][0].text, 'BẢNG GIÁ HỢP ĐỒNG 2027');

  // 1. GAS Parser.gs + SyncEngine.gs preserve BOTH 2026 and 2027 contracts with correct years!
  const parsedBrics = TimesSheet.parse({ gid: 1282383958, title: 'DL_BRICS BOUTIQUE ĐÀ LẠT', hidden: false, rows: bricsRows, merges: [] });
  const pubBrics = CTVSync.publicModel(parsedBrics, 1282383958);
  assert.equal(pubBrics.programs.length, 2, 'Must preserve both Hợp đồng 2026 and Hợp đồng 2027');
  const p2026 = pubBrics.programs.find(p => /2026/.test(p.title));
  const p2027 = pubBrics.programs.find(p => /2027/.test(p.title));
  assert.ok(p2026, 'Active 2026 contract must remain preserved');
  assert.ok(p2027, 'Hợp đồng 2027 at rows 49-52 must be synced');

  const sup2027 = p2027.prices[0].rows.find(r => r.room === 'Superior');
  assert.equal(sup2027.rates[0].amount, 900000);
  assert.deepEqual(
    JSON.parse(JSON.stringify(sup2027.rates[0].period.periods)),
    [{ from: '2027-01-01', to: '2027-12-31', conflict: false }],
    '2026 prelude MUST NOT force Hợp đồng 2027 year-less dates back into 2026!'
  );

  const stay2027 = resolveRoomRatesForStay(sup2027.rates, '2027-03-10', '2027-03-12', {
    program: p2027,
    stayPeriod: '01/01/2026 - 31/12/2026'
  });
  assert.equal(stay2027.status, 'EXACT');
  assert.equal(stay2027.baseTotalPerRoom, 1800000);

  // 2. Client T=0 SheetMirror Recovery Hook recovers Brics 2027 when legacy Firestore only stored 2026, AND is idempotent!
  const legacyBrics = {
    id: 'brics-1282383958',
    gid: '1282383958',
    hotelName: 'BRICS BOUTIQUE HOTEL ĐÀ LẠT',
    status: 'PUBLISHED',
    stayPeriod: '01/01/2026 - 31/12/2026',
    programs: [{
      id: 'brics-old-2026',
      title: 'Hợp đồng 2026',
      kind: 'contract',
      prices: [{
        rows: [{
          room: 'Superior',
          occupancy: '2 NL',
          rates: [{ amount: 850000, colLabel: '01/01/2026 - 30/11/2026', period: { periods: [{ from: '2026-01-01', to: '2026-11-30' }] } }]
        }]
      }]
    }],
    sheetMirror: {
      mv: 2,
      sp: [{}],
      blocks: [
        { type: 'program_banner', text: 'HỢP ĐỒNG 2027' },
        {
          type: 'table',
          hr: 1,
          isRoomRateTable: true,
          rows: [
            [{ t: 'HẠNG PHÒNG', c: 0 }, { t: 'SỐ KHÁCH', c: 1 }, { t: 'Mùa cao điểm ngày thường', c: 2 }],
            [{ t: 'Superior', c: 0 }, { t: '2 NL', c: 1 }, { t: '900.000', c: 2, n: 900000, m: 1 }]
          ]
        }
      ]
    }
  };

  const healedOnce = healHotelProgramsV68(legacyBrics);
  assert.equal(healedOnce.programs.length, 2, 'T=0 recovery must restore Hợp đồng 2027 while preserving Hợp đồng 2026');
  const healedTwice = healHotelProgramsV68(healedOnce);
  assert.equal(healedTwice.programs.length, 2, 'T=0 recovery MUST be strictly idempotent (never duplicate)');
  const bricsEval = computeActiveMinRoomPrice(healedOnce, today);
  assert.equal(bricsEval.status, 'ACTIVE');
  assert.equal(bricsEval.price, 900000);
});

test('v6.8 INV-6 [3/5] Angsana & Dhawa Hồ Tràm (gid 876259639): syncs blocks at rows 11 & 98 and splits into 2 idempotent programs (never 4, never "còn quỹ")', async () => {
  const {
    healHotelProgramsV68,
    computeActiveMinRoomPrice,
    ANGSANA_PROGRAM_TITLE_2027,
    DHAWA_PROGRAM_TITLE_2027
  } = await importEsm('src/PricingEngine.js');
  const { PortalSource } = await importEsm('src/PortalData.js');
  const { TimesSheet, CTVSync } = loadGasParserAndSync();
  const today = '2026-12-19';

  // 1. Real sheet with Angsana at row 11 and Dhawa at row 98 (with metadata rows between banner and HẠNG PHÒNG)
  const extraRows = [];
  extraRows.push([makeCell('ANGSANA HỒ TRÀM — HỢP ĐỒNG 2027')]); // row 11
  extraRows.push([makeCell('Thời gian đặt: Từ nay đến 31/12/2027')]); // row 12
  extraRows.push([makeCell('Thời gian lưu trú: 03/01/2027 - 31/12/2027')]); // row 13
  extraRows.push([makeCell('Đối tượng: Khách nội địa')]); // row 14
  extraRows.push([makeCell('')]); // row 15
  extraRows.push([makeCell('HẠNG PHÒNG'), makeCell('SỐ KHÁCH'), makeCell('NGÀY Ở'), makeCell('03/01/2027 - 31/03/2027')]); // row 16
  extraRows.push([makeCell('Garden View Suite'), makeCell('2 NL'), makeCell('Ngày thường'), makeCell('2.800.000', 2800000)]); // row 17
  extraRows.push([makeCell(''), makeCell('2 NL'), makeCell('Thứ bảy'), makeCell('3.900.000', 3900000)]); // row 18

  while (10 + extraRows.length < 97) {
    extraRows.push([makeCell('')]);
  }
  extraRows.push([makeCell('DHAWA HỒ TRÀM — HỢP ĐỒNG 2027')]); // row 98
  extraRows.push([makeCell('Thời gian lưu trú: 03/01/2027 - 31/12/2027')]); // row 99
  extraRows.push([makeCell('HẠNG PHÒNG'), makeCell('SỐ KHÁCH'), makeCell('NGÀY Ở'), makeCell('03/01/2027 - 31/03/2027')]); // row 100
  extraRows.push([makeCell('Superior Room'), makeCell('2 NL'), makeCell('Ngày thường'), makeCell('1.950.000', 1950000)]); // row 101
  extraRows.push([makeCell(''), makeCell('2 NL'), makeCell('Thứ bảy'), makeCell('2.650.000', 2650000)]); // row 102

  const angsanaSheetRows = makeSheetHeaderRows('VT_ANGSANA & DHAWA HỒ TRÀM 5 SAO', '01/01/2026 - 31/12/2026', extraRows);
  assert.equal(angsanaSheetRows[10][0].text, 'ANGSANA HỒ TRÀM — HỢP ĐỒNG 2027');
  assert.equal(angsanaSheetRows[97][0].text, 'DHAWA HỒ TRÀM — HỢP ĐỒNG 2027');

  const parsed = TimesSheet.parse({
    gid: 876259639,
    title: 'VT_ANGSANA & DHAWA HỒ TRÀM 5*',
    hidden: false,
    rows: angsanaSheetRows,
    merges: ['A17:A18', 'A101:A102']
  });
  const pub = CTVSync.publicModel(parsed, 876259639);
  assert.equal(pub.programs.length, 2, 'GAS must sync both row 11 (Angsana) and row 98 (Dhawa) as 2 distinct programs');
  assert.equal(pub.programs[0].title, ANGSANA_PROGRAM_TITLE_2027);
  assert.equal(pub.programs[1].title, DHAWA_PROGRAM_TITLE_2027);

  // Running client healHotelProgramsV68 on already-synced GAS output MUST keep strictly 2 programs (NEVER 4!)
  const healedAfterGas1 = healHotelProgramsV68(pub);
  const healedAfterGas2 = healHotelProgramsV68(healedAfterGas1);
  assert.equal(healedAfterGas1.programs.length, 2);
  assert.equal(healedAfterGas2.programs.length, 2);
  assert.deepEqual(
    healedAfterGas2.programs.map(p => p.title),
    [ANGSANA_PROGRAM_TITLE_2027, DHAWA_PROGRAM_TITLE_2027]
  );

  // 2. T=0 Client recovery when legacy Firestore had fallback "Bảng giá (Hỏi Sales)" + sheetMirror
  const staleAngsana = {
    id: 'angsana-876259639',
    gid: '876259639',
    hotelName: 'ANGSANA & DHAWA HỒ TRÀM 5 SAO',
    status: 'PUBLISHED',
    pricingStatus: 'CONTACT_SALES',
    programs: [{ title: 'Bảng giá (Hỏi Sales)', kind: 'other', prices: [] }],
    sheetMirror: pub.sheetMirror
  };
  const t0Run1 = healHotelProgramsV68(staleAngsana);
  const t0Run2 = healHotelProgramsV68(t0Run1);
  assert.equal(t0Run1.pricingStatus, 'READY');
  assert.equal(t0Run1.programs.length, 2);
  assert.equal(t0Run2.programs.length, 2, 'T=0 recovery hook must remain idempotent across repeated invocations');
  assert.deepEqual(t0Run2.programs.map(p => p.title), [ANGSANA_PROGRAM_TITLE_2027, DHAWA_PROGRAM_TITLE_2027]);

  const evalAng = computeActiveMinRoomPrice(t0Run2, today);
  assert.equal(evalAng.status, 'ACTIVE');
  assert.equal(evalAng.price, 1950000);
  assert.equal(/còn\s*quỹ/i.test(JSON.stringify(evalAng)), false);

  // 3. PortalSource.detail automatically heals stale Angsana detail from Firestore/Edge at T=0
  const fakeEndpoint = 'https://script.google.com/macros/s/' + 'A'.repeat(36) + '/exec';
  const mockIdb = { get: async () => null, put: async () => {}, getMany: async () => new Map() };
  const ps = new PortalSource({
    endpoint: fakeEndpoint,
    idbCache: mockIdb,
    cacheStorage: null,
    firestore: {
      fetchHotelFullEdge: async () => ({ product: staleAngsana, media: null })
    }
  });
  ps.vaultKey = 'a'.repeat(64);
  ps.items = [{ id: 'angsana-876259639', gid: '876259639', hotelName: 'ANGSANA & DHAWA HỒ TRÀM 5 SAO', status: 'PUBLISHED', h: 'abc12345' }];
  const det = await ps.detail('angsana-876259639');
  assert.equal(det.programs.length, 2);
  assert.deepEqual(det.programs.map(p => p.title), [ANGSANA_PROGRAM_TITLE_2027, DHAWA_PROGRAM_TITLE_2027]);
});

test('v6.8 INV-6 [4/5] TicketCatalogNormalizer via PortalData.js & GAS SyncEngine.gs: blocks 5012026/15012026, keeps 1012000/500000, Fansipan Cable Car price, 1 card/park, no hardcoded QR boilerplate', async () => {
  const {
    normalizeTicketsCatalogV68,
    isDateMasqueradingAsPrice,
    stripDateTokensBeforePriceParse
  } = await importEsm('src/PortalData.js');
  const { CTVSync } = loadGasParserAndSync();

  // 1. Pure guard assertions
  assert.equal(isDateMasqueradingAsPrice(5012026), true);
  assert.equal(isDateMasqueradingAsPrice(15012026), true);
  assert.equal(isDateMasqueradingAsPrice(1012000), false);
  assert.equal(isDateMasqueradingAsPrice(500000), false);
  assert.equal(stripDateTokensBeforePriceParse('Sun World Fansipan Legend (Update 05/01/2026)'), 'Sun World Fansipan Legend');

  // 2. PortalData.normalizeTicketsCatalogV68 merges fragmented Fansipan & Ba Na rows into 1 card/park
  const dirtyTickets = [
    {
      id: 'tk-1',
      title: 'Sun World Fansipan Legend (Update 05/01/2026)',
      destination: 'Sa Pa',
      shortDesc: 'Vé QR code qua cổng trực tiếp, xuất vé nhanh — KHÔNG hoàn/hủy/đổi.',
      prices: [
        { label: 'Cập nhật (Update 05/01/2026)', retailPrice: 5012026, agencyPrice: 5012026 },
        { label: 'Tàu hỏa leo núi Mường Hoa khứ hồi', retailPrice: 180000, agencyPrice: 150000 },
        { label: 'Buffet ăn trưa Vân Sam', retailPrice: 300000, agencyPrice: 280000 }
      ],
      notes: ['Vé QR code qua cổng trực tiếp, xuất vé nhanh — KHÔNG hoàn/hủy/đổi.']
    },
    {
      id: 'tk-2',
      title: 'Cáp treo Fansipan Sapa (Update 15/01/2026)',
      destination: 'Sa Pa',
      shortDesc: '',
      prices: [
        { label: 'Vé Cáp treo Fansipan (Người lớn)', retailPrice: 850000, agencyPrice: 802000 },
        { label: 'Vé Cáp treo Fansipan (Trẻ em)', retailPrice: 550000, agencyPrice: 526000 },
        { label: 'Combo Cáp treo + Buffet (Update 15/01/2026)', retailPrice: 15012026, agencyPrice: 1012000 }
      ],
      notes: ['Trẻ em dưới 1m miễn phí theo quy định Sun World.']
    },
    {
      id: 'tk-3',
      title: 'Sun World Bà Nà Hills',
      destination: 'Đà Nẵng',
      shortDesc: '',
      prices: [
        { label: 'Vé Cáp treo Bà Nà Hills (Người lớn)', retailPrice: 950000, agencyPrice: 900000 },
        { label: 'Vé Cáp treo Bà Nà Hills (Trẻ em)', retailPrice: 500000, agencyPrice: 500000 }
      ],
      notes: []
    },
    {
      id: 'tk-4',
      title: 'Bảng giá Bà Nà Hills Đà Nẵng',
      destination: 'Đà Nẵng',
      shortDesc: 'Vé QR code qua cổng trực tiếp, xuất vé nhanh — KHÔNG hoàn/hủy/đổi.',
      prices: [
        { label: 'Vé Cáp treo Bà Nà Hills (Người lớn)', retailPrice: 950000, agencyPrice: 900000 }
      ],
      notes: []
    }
  ];

  const clean1 = normalizeTicketsCatalogV68(dirtyTickets);
  const clean2 = normalizeTicketsCatalogV68(clean1);
  assert.deepEqual(clean2, clean1, 'normalizeTicketsCatalogV68 must be strictly idempotent');
  assert.equal(clean1.length, 2, 'Must group into strictly 1 card per amusement park (Fansipan + Bà Nà Hills)');

  const fansipan = clean1.find(t => t.parkGroupKey === 'sunworld_fansipan');
  assert.ok(fansipan);
  assert.equal(fansipan.cardFromPrice, 526000, 'Fansipan cardFromPrice must pick main Cable Car (526.000đ), NOT Muong Hoa 150.000đ');
  assert.equal(fansipan.prices.some(p => p.retailPrice === 5012026 || p.agencyPrice === 5012026), false);
  assert.equal(fansipan.prices.some(p => p.retailPrice === 15012026 || p.agencyPrice === 15012026), false);
  assert.equal(fansipan.prices.some(p => p.agencyPrice === 1012000), true, 'Legitimate price 1.012.000đ must be preserved');
  assert.equal(fansipan.shortDesc, '', 'Hardcoded QR boilerplate must be stripped');
  assert.deepEqual(fansipan.notes, ['Trẻ em dưới 1m miễn phí theo quy định Sun World.']);

  const bana = clean1.find(t => t.parkGroupKey === 'sunworld_ba_na_hills');
  assert.ok(bana);
  assert.equal(bana.cardFromPrice, 500000, 'Legitimate price 500.000đ must be preserved');

  // 3. Root GAS SyncEngine.parseTicketsFromSheet test: strips (Update 05/01/2026) and removes hardcoded QR fallback!
  const makeMockTicketSheet = (name, grid) => ({
    getName: () => name,
    isSheetHidden: () => false,
    getSheetId: () => 555,
    getLastRow: () => grid.length,
    getLastColumn: () => Math.max(...grid.map(r => r.length)),
    getRange: (_r, _c, nr, nc) => ({
      getDisplayValues: () => grid.slice(0, nr).map(row => Array.from({ length: nc }, (_, i) => String(row[i] ?? ''))),
      getMergedRanges: () => []
    })
  });
  const swSheet = makeMockTicketSheet('VÉ SUNWORLD', [
    ['Khu vực', 'Loại vé', 'Công bố NL', 'Công bố TE', 'Đại lý NL', 'Đại lý TE', 'Thông tin chi tiết'],
    ['Sun World Fansipan Legend (Update 05/01/2026)', 'Header ngày (Update 05/01/2026)', '05/01/2026', '15/01/2026', '(Update 05/01/2026)', '', ''],
    ['Sun World Fansipan Legend (Update 05/01/2026)', 'Cáp treo Fansipan', '850.000', '550.000', '802.000', '526.000', '']
  ]);
  const vinSheet = makeMockTicketSheet('VÉ VINWONDERS', [
    ['TIMES TRAVEL', '', '', '', '', '', '', '', ''],
    ['Nhóm vé', 'Loại vé', '>=140cm', '100-140', '>=60t', 'ĐL >=140', 'ĐL 100-140', 'ĐL >=60t', 'Ghi chú'],
    ['Phú Quốc (Update 05/01/2026)', 'Vé vào cổng VinWonders', '950.000', '710.000', '710.000', '900.000', '680.000', '680.000', '']
  ]);
  const gasTickets = CTVSync.parseTicketsFromSheet({ getSheets: () => [swSheet, vinSheet] });
  assert.equal(gasTickets.length, 2);
  const gasFan = gasTickets.find(t => /Fansipan/i.test(t.title));
  const gasVin = gasTickets.find(t => /VinWonders/i.test(t.title));
  assert.ok(gasFan);
  assert.ok(gasVin);
  assert.equal(gasFan.shortDesc, '', 'GAS SunWorld parser must NOT hardcode QR/no-refund text when Sheet cell is blank');
  assert.equal(gasVin.shortDesc, '', 'GAS VinWonders parser must NOT hardcode QR/no-refund text when Sheet cell is blank');
  assert.equal(gasFan.prices.some(p => p.retailPrice === 5012026 || p.agencyPrice === 5012026 || p.retailPrice === 15012026), false);
  assert.equal(gasFan.prices.some(p => p.agencyPrice === 802000), true);
  assert.equal(gasFan.prices.some(p => p.agencyPrice === 526000), true);
});

test('v6.8 INV-6 [5/5] Audit script emits 3 distinct buckets & Zero-Emoji invariant holds across all w1-pricing-sync owned files', async () => {
  const { runAudit } = require('../scripts/audit_catalog_rates_v68.cjs');
  const report = await runAudit(['--today', '2026-12-19']);
  assert.equal(report.schemaVersion, 'v6.8.0-catalog-audit');
  assert.ok(Array.isArray(report.CLIENT_PRICING_BUG_FIXED) && report.CLIENT_PRICING_BUG_FIXED.length >= 2);
  assert.ok(Array.isArray(report.GAS_PARSER_DROPPED_ROWS) && report.GAS_PARSER_DROPPED_ROWS.length >= 2);
  assert.ok(Array.isArray(report.SOURCE_SHEET_MISSING_RATE) && report.SOURCE_SHEET_MISSING_RATE.length >= 1);

  // Zero-Emoji Unicode check across all owned tracked files
  const emojiRx = /\p{Extended_Pictographic}/u;
  const ownedFiles = [
    'src/PricingEngine.js',
    'src/Parser.js',
    'src/PortalData.js',
    'scripts/audit_catalog_rates_v68.cjs',
    'tests/v68_pricing_tickets.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(emojiRx.test(content), false, `Forbidden Unicode emoji found in ${rel}`);
  }
});
