'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const importEsm = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);
const LocalParser = require('../src/Parser.js');

function makeCell(text, number = null) {
  return { text: String(text ?? ''), number, links: [] };
}

function makeSheetPrelude(hotelTitle, stayPeriodText) {
  return [
    [makeCell('DANH MỤC KHÁCH SẠN'), makeCell(hotelTitle), makeCell('TRẠNG THÁI DUYỆT'), makeCell('Đã duyệt')],
    [makeCell(''), makeCell('5 sao')],
    [makeCell(''), makeCell('Địa chỉ: Việt Nam')],
    [makeCell('Hotline'), makeCell('0969 024 222')],
    [makeCell('Website'), makeCell('https://timestravel.vn')],
    [makeCell('Thời gian đặt'), makeCell(stayPeriodText)],
    [makeCell('Thời gian lưu trú'), makeCell(stayPeriodText)],
    [makeCell('Ngày cập nhật'), makeCell('22/12/2026')],
    [makeCell('Người phụ trách'), makeCell('Ms. Linh')],
    [makeCell('Đối tượng áp dụng'), makeCell('Khách quốc tịch Việt Nam')]
  ];
}

function buildSilkPathSapaHotel({ promo3NLabel = '03/01 - 06/02/2027 · 3 đêm liên tiếp', promo3NRule = undefined } = {}) {
  return {
    id: 'silk-path-sapa-1877070104',
    gid: '1877070104',
    hotelName: 'SILK PATH GRAND SA PA RESORT & SPA',
    status: 'PUBLISHED',
    stayPeriod: '01/01/2026 - 31/12/2027',
    programs: [
      {
        id: 'sp-commit-2026',
        title: 'COMMIT 2026',
        kind: 'commit',
        quoteMode: 'verified',
        market: 'domestic',
        segment: 'FIT',
        prices: [{
          rows: [{
            room: 'Balcony Classic Garden',
            occupancy: '2 NL',
            rates: [
              {
                colLabel: 'Mùa thường (01/01 - 31/12/2026)',
                amount: 2200000,
                unit: 'VND/room/night',
                cellStatus: 'PRICE',
                period: { periods: [{ from: '2026-01-01', to: '2026-12-31', conflict: false }], blackouts: [], days: '', weekdayCodes: [] }
              },
              {
                colLabel: 'Lễ Tết',
                amount: 3890000,
                unit: 'VND/room/night',
                cellStatus: 'PRICE',
                // Deliberately empty periods + 2026-2027 hotel stayPeriod to verify COMMIT 2026 NEVER leaks into 2027!
                period: { periods: [], blackouts: [], days: '', weekdayCodes: [] }
              }
            ]
          }]
        }]
      },
      {
        id: 'sp-promo-2027',
        title: 'CHƯƠNG TRÌNH PROMOTION 2027',
        kind: 'promo',
        quoteMode: 'verified',
        market: 'domestic',
        segment: 'FIT',
        prices: [{
          rows: [{
            room: 'Balcony Classic Garden',
            occupancy: '2 NL',
            rates: [
              {
                colLabel: '03/01 - 06/02/2027 · Giá thường',
                amount: 2400000,
                unit: 'VND/room/night',
                cellStatus: 'PRICE',
                stayNightsRule: null,
                period: { periods: [{ from: '2027-01-03', to: '2027-02-06', conflict: false }], blackouts: [], days: '', weekdayCodes: [] }
              },
              {
                colLabel: '03/01 - 06/02/2027 · 2 đêm liên tiếp',
                amount: 2350000,
                unit: 'VND/room/night',
                cellStatus: 'PRICE',
                stayNightsRule: { kind: 'exact', nights: 2 },
                period: { periods: [{ from: '2027-01-03', to: '2027-02-06', conflict: false }], blackouts: [], days: '', weekdayCodes: [] }
              },
              {
                colLabel: promo3NLabel,
                amount: 2300000,
                unit: 'VND/room/night',
                cellStatus: 'PRICE',
                ...(promo3NRule !== undefined ? { stayNightsRule: promo3NRule } : {}),
                period: { periods: [{ from: '2027-01-03', to: '2027-02-06', conflict: false }], blackouts: [], days: '', weekdayCodes: [] }
              }
            ]
          }]
        }]
      },
      {
        id: 'sp-contract-2027',
        title: 'HỢP ĐỒNG 2027',
        kind: 'contract',
        quoteMode: 'verified',
        market: 'domestic',
        segment: 'FIT',
        prices: [{
          rows: [{
            room: 'Balcony Classic Garden',
            occupancy: '2 NL',
            rates: [
              {
                colLabel: 'Mùa thấp điểm (03/01 - 06/02/2027) · CN - T5',
                amount: 2550000,
                unit: 'VND/room/night',
                cellStatus: 'PRICE',
                // Deliberately simulate legacy single-Sunday [0] bug to verify runtime self-heal to [0,1,2,3,4]
                period: { periods: [{ from: '2027-01-03', to: '2027-02-06', conflict: false }], blackouts: [], days: 'sunday', weekdayCodes: [0] }
              },
              {
                colLabel: 'Mùa thấp điểm (03/01 - 06/02/2027) · T6 - T7',
                amount: 2950000,
                unit: 'VND/room/night',
                cellStatus: 'PRICE',
                period: { periods: [{ from: '2027-01-03', to: '2027-02-06', conflict: false }], blackouts: [], days: 'weekend', weekdayCodes: [5, 6] }
              },
              {
                colLabel: 'Lễ Tết',
                amount: 3800000,
                unit: 'VND/room/night',
                cellStatus: 'PRICE',
                // Simulate corrupt full-year span on dateless holiday col -> must NOT steal Wed/Thu 27-28/01/2027
                period: { periods: [{ from: '2027-01-01', to: '2027-12-31', conflict: false }], blackouts: [], days: '', weekdayCodes: [] }
              }
            ]
          }]
        }]
      }
    ]
  };
}

function buildEmpyreanNhaTrangHotel({ asMirrorOnly = false } = {}) {
  const mirrorBlocks = [
    { type: 'program_banner', text: 'COMMITMENT 2026 — KHÁCH QUỐC TỊCH VIỆT NAM' },
    {
      type: 'table',
      hr: 2,
      isRoomRateTable: true,
      rows: [
        [
          { t: 'HẠNG PHÒNG', c: 0, rs: 2 },
          { t: 'Mùa thường (Tháng 9 - 12/2026)', c: 1 },
          { t: 'Lễ 31/12/2026', c: 2 }
        ],
        [
          { t: 'Khách quốc tịch Việt Nam', c: 1 },
          { t: 'Điều kiện riêng 31/12', c: 2 }
        ],
        [
          { t: 'Deluxe City', c: 0 },
          { t: '1.030.000', c: 1, n: 1030000 },
          { t: 'Áp giá hợp đồng bên dưới', c: 2 }
        ],
        [
          { t: 'Deluxe Ocean (king only)', c: 0 },
          { t: '1.140.000', c: 1, n: 1140000 },
          { t: 'Case by case', c: 2 }
        ],
        [
          { t: 'Deluxe Ocean with Balcony', c: 0 },
          { t: '1.240.000', c: 1, n: 1240000 },
          { t: 'Case by case', c: 2 }
        ],
        [
          { t: 'Executive Suite', c: 0 },
          { t: 'Case by case', c: 1 },
          { t: 'Case by case', c: 2 }
        ]
      ]
    }
  ];

  const commitProg = {
    id: 'empyrean-nt-commit-2026',
    title: 'COMMITMENT 2026 — KHÁCH QUỐC TỊCH VIỆT NAM',
    kind: 'commit',
    quoteMode: 'verified',
    market: 'domestic',
    segment: 'FIT',
    prices: [{
      rows: [
        {
          room: 'Deluxe City',
          occupancy: '2 NL',
          rates: [
            {
              colLabel: 'Mùa thường Tháng 9 - 12/2026 · Khách quốc tịch Việt Nam',
              amount: 1030000,
              unit: 'VND/room/night',
              cellStatus: 'PRICE',
              period: { periods: [{ from: '2026-09-01', to: '2026-12-31', conflict: false }], blackouts: [], days: '', weekdayCodes: [] }
            },
            {
              colLabel: 'Lễ 31/12/2026',
              amount: null,
              unit: 'VND/room/night',
              cellStatus: 'NOT_APPLICABLE',
              displayText: 'Áp giá hợp đồng bên dưới',
              period: { periods: [{ from: '2026-12-31', to: '2026-12-31', conflict: false }], blackouts: [], days: '', weekdayCodes: [] }
            }
          ]
        },
        {
          room: 'Deluxe Ocean (king only)',
          occupancy: '2 NL',
          rates: [
            {
              colLabel: 'Mùa thường Tháng 9 - 12/2026 · Khách quốc tịch Việt Nam',
              amount: 1140000,
              unit: 'VND/room/night',
              cellStatus: 'PRICE',
              period: { periods: [{ from: '2026-09-01', to: '2026-12-31', conflict: false }], blackouts: [], days: '', weekdayCodes: [] }
            },
            {
              colLabel: 'Lễ 31/12/2026',
              amount: null,
              unit: 'VND/room/night',
              cellStatus: 'CASE_BY_CASE',
              displayText: 'Case by case',
              period: { periods: [{ from: '2026-12-31', to: '2026-12-31', conflict: false }], blackouts: [], days: '', weekdayCodes: [] }
            }
          ]
        },
        {
          room: 'Deluxe Ocean with Balcony',
          occupancy: '2 NL',
          rates: [
            {
              colLabel: 'Mùa thường Tháng 9 - 12/2026 · Khách quốc tịch Việt Nam',
              amount: 1240000,
              unit: 'VND/room/night',
              cellStatus: 'PRICE',
              period: { periods: [{ from: '2026-09-01', to: '2026-12-31', conflict: false }], blackouts: [], days: '', weekdayCodes: [] }
            },
            {
              colLabel: 'Lễ 31/12/2026',
              amount: null,
              unit: 'VND/room/night',
              cellStatus: 'CASE_BY_CASE',
              displayText: 'Case by case',
              period: { periods: [{ from: '2026-12-31', to: '2026-12-31', conflict: false }], blackouts: [], days: '', weekdayCodes: [] }
            }
          ]
        },
        {
          room: 'Executive Suite',
          occupancy: '2 NL',
          rates: [
            {
              colLabel: 'Mùa thường Tháng 9 - 12/2026',
              amount: null,
              unit: 'VND/room/night',
              cellStatus: 'CASE_BY_CASE',
              displayText: 'Case by case',
              period: { periods: [{ from: '2026-09-01', to: '2026-12-31', conflict: false }], blackouts: [], days: '', weekdayCodes: [] }
            }
          ]
        }
      ]
    }]
  };

  const contract2026 = {
    id: 'empyrean-nt-contract-2026',
    title: 'HỢP ĐỒNG 2026',
    kind: 'contract',
    quoteMode: 'verified',
    market: 'domestic',
    segment: 'FIT',
    prices: [{
      rows: [{
        room: 'Deluxe City',
        occupancy: '2 NL',
        rates: [
          {
            colLabel: 'Mùa thường (01/09 - 30/12/2026)',
            amount: 1350000,
            unit: 'VND/room/night',
            cellStatus: 'PRICE',
            period: { periods: [{ from: '2026-09-01', to: '2026-12-30', conflict: false }], blackouts: [], days: '', weekdayCodes: [] }
          },
          {
            colLabel: 'Lễ 31/12/2026',
            amount: 1850000,
            unit: 'VND/room/night',
            cellStatus: 'PRICE',
            period: { periods: [{ from: '2026-12-31', to: '2026-12-31', conflict: false }], blackouts: [], days: '', weekdayCodes: [] }
          }
        ]
      }]
    }]
  };

  return {
    id: 'empyrean-nha-trang-561416767',
    gid: '561416767',
    hotelName: 'THE EMPYREAN NHA TRANG',
    status: 'PUBLISHED',
    stayPeriod: '01/01/2026 - 31/12/2027',
    programs: asMirrorOnly ? [contract2026] : [commitProg, contract2026],
    sheetMirror: { mv: 2, sp: [{}], blocks: mirrorBlocks }
  };
}

// =========================================================================
// SILK PATH GRAND SA PA (#24.1) — 6 CASES
// =========================================================================

test('v6.8.22 [#24.1 SP-1] Parser & PricingEngine parseStayNightsRule handles 1/2/3N exact, min >=3N, ignores blackout "(8 đêm)", and attaches rule to parsed columns', async () => {
  const { parseStayNightsRule } = await importEsm('src/PricingEngine.js');

  for (const fn of [LocalParser.parseStayNightsRule, parseStayNightsRule]) {
    assert.equal(fn('03/01 - 06/02/2027 · Giá thường'), null);
    assert.deepEqual(fn('03/01 - 06/02/2027 · 1 đêm'), { kind: 'exact', nights: 1 });
    assert.deepEqual(fn('03/01 - 06/02/2027 · 2 đêm liên tiếp'), { kind: 'exact', nights: 2 });
    assert.deepEqual(fn('03/01 - 06/02/2027 · 3 đêm liên tiếp'), { kind: 'exact', nights: 3 });
    assert.deepEqual(fn('03/01 - 06/02/2027 · Từ 3 đêm trở lên'), { kind: 'min', minNights: 3 });
    assert.deepEqual(fn('Tối thiểu 3 đêm'), { kind: 'min', minNights: 3 });
    assert.deepEqual(fn('>= 3 đêm'), { kind: 'min', minNights: 3 });
    assert.deepEqual(fn('Từ 3 đêm'), { kind: 'min', minNights: 3 });
    assert.equal(
      fn('WINTER PROMOTION 2026 (01/11/2026 - 28/02/2027) - Không áp dụng trong giai đoạn 04/02 – 11/02/2027 (8 đêm)'),
      null,
      'Must NOT parse "(8 đêm)" inside semantic blackout clause as stayNightsRule'
    );
  }

  // Verify LocalParser.parse() extracts stayNightsRule onto Promotion 2027 columns
  const rows = [
    ...makeSheetPrelude('SP_SILK PATH GRAND SA PA', '03/01/2027 - 31/12/2027'),
    [makeCell('CHƯƠNG TRÌNH PROMOTION 2027')],
    [makeCell('HẠNG PHÒNG'), makeCell('03/01 - 06/02/2027'), makeCell(''), makeCell('')],
    [makeCell(''), makeCell('Giá thường'), makeCell('2 đêm liên tiếp'), makeCell('3 đêm liên tiếp')],
    [makeCell('Balcony Classic Garden'), makeCell('2.400.000', 2400000), makeCell('2.350.000', 2350000), makeCell('2.300.000', 2300000)]
  ];
  const parsed = LocalParser.parse({
    gid: 1877070104,
    title: 'SP_SILK PATH GRAND SA PA',
    hidden: false,
    rows,
    merges: ['B12:D12']
  });
  assert.equal(parsed.programs.length, 1);
  assert.equal(parsed.programs[0].kind, 'promo');
  const cols = parsed.programs[0].prices[0].columns;
  assert.equal(cols[1].stayNightsRule, null);
  assert.deepEqual(cols[2].stayNightsRule, { kind: 'exact', nights: 2 });
  assert.deepEqual(cols[3].stayNightsRule, { kind: 'exact', nights: 3 });
});

test('v6.8.22 [#24.1 SP-2] Silk Path Sa Pa Promotion 2027 — 1 night (27–28/01/2027) = 2.400.000đ, 0 false CONFLICT', async () => {
  const { resolveRoomRatesForStay } = await importEsm('src/PricingEngine.js');
  const hotel = buildSilkPathSapaHotel();
  const promo = hotel.programs[1];
  const rates = promo.prices[0].rows[0].rates;

  const stay1N = resolveRoomRatesForStay(rates, '2027-01-27', '2027-01-28', {
    program: promo,
    programTitle: promo.title,
    programKind: promo.kind
  });
  assert.equal(stay1N.status, 'EXACT');
  assert.deepEqual(stay1N.conflictDates, []);
  assert.equal(stay1N.baseTotalPerRoom, 2400000);
  assert.equal(stay1N.nights[0].amount, 2400000);
});

test('v6.8.22 [#24.1 SP-3] Silk Path Sa Pa Promotion 2027 — 2 nights (27–29/01/2027) = 2.350.000đ × 2 = 4.700.000đ (resolveRoomRatesForStay & quoteStay)', async () => {
  const { resolveRoomRatesForStay, quoteStay } = await importEsm('src/PricingEngine.js');
  const hotel = buildSilkPathSapaHotel();
  const promo = hotel.programs[1];
  const rates = promo.prices[0].rows[0].rates;

  const stay2N = resolveRoomRatesForStay(rates, '2027-01-27', '2027-01-29', {
    program: promo,
    programTitle: promo.title,
    programKind: promo.kind
  });
  assert.equal(stay2N.status, 'EXACT');
  assert.deepEqual(stay2N.conflictDates, []);
  assert.equal(stay2N.baseTotalPerRoom, 4700000);
  assert.equal(stay2N.minNightRate, 2350000);
  assert.equal(stay2N.maxNightRate, 2350000);

  const q = quoteStay(hotel, {
    from: '2027-01-27',
    to: '2027-01-29',
    rooms: 1,
    adults: 2,
    market: 'domestic',
    segment: 'FIT',
    markup: 0
  }, { allowReference: true });
  assert.equal(q.ok, true);
  assert.equal(q.offers[0].programTitle, 'CHƯƠNG TRÌNH PROMOTION 2027');
  assert.equal(q.offers[0].customerTotal, 4700000);
  assert.equal(q.offers.some(o => o.programTitle === 'COMMIT 2026'), false, 'COMMIT 2026 must NEVER appear for 2027 stay');
});

test('v6.8.22 [#24.1 SP-4] Silk Path Sa Pa Promotion 2027 — 3 nights (26–29/01/2027) = 2.300.000đ × 3 = 6.900.000đ, 0 false CONFLICT', async () => {
  const { resolveRoomRatesForStay } = await importEsm('src/PricingEngine.js');
  const hotel = buildSilkPathSapaHotel();
  const promo = hotel.programs[1];
  const rates = promo.prices[0].rows[0].rates;

  const stay3N = resolveRoomRatesForStay(rates, '2027-01-26', '2027-01-29', {
    program: promo,
    programTitle: promo.title,
    programKind: promo.kind
  });
  assert.equal(stay3N.status, 'EXACT');
  assert.deepEqual(stay3N.conflictDates, []);
  assert.equal(stay3N.baseTotalPerRoom, 6900000);
  assert.equal(stay3N.minNightRate, 2300000);
});

test('v6.8.22 [#24.1 SP-5] Silk Path Sa Pa Promotion 2027 — 4 nights Fail-Closed (STAY_NIGHTS_UNSPECIFIED_FOR_LONG_STAY) vs explicit "từ 3 đêm trở lên"', async () => {
  const { resolveRoomRatesForStay, buildPublicQuoteViewModel } = await importEsm('src/PricingEngine.js');

  // Case A: official source only says "3 đêm liên tiếp" (exact) -> MUST Fail-Closed for 4 nights!
  const exactOnlyHotel = buildSilkPathSapaHotel({
    promo3NLabel: '03/01 - 06/02/2027 · 3 đêm liên tiếp',
    promo3NRule: { kind: 'exact', nights: 3 }
  });
  const exactPromo = exactOnlyHotel.programs[1];
  const stay4NBlocked = resolveRoomRatesForStay(exactPromo.prices[0].rows[0].rates, '2027-01-25', '2027-01-29', {
    program: exactPromo,
    programTitle: exactPromo.title,
    programKind: exactPromo.kind
  });
  assert.equal(stay4NBlocked.status, 'STAY_NIGHTS_UNSPECIFIED_FOR_LONG_STAY');
  assert.equal(stay4NBlocked.code, 'STAY_NIGHTS_UNSPECIFIED_FOR_LONG_STAY');
  assert.equal(stay4NBlocked.baseTotalPerRoom, 0);
  assert.equal(stay4NBlocked.maxSpecifiedStayNights, 3);
  assert.equal(stay4NBlocked.stayNightsVerificationRequired, true);
  assert.deepEqual(stay4NBlocked.conflictDates, []);

  const vmBlocked = buildPublicQuoteViewModel({
    hotelName: exactOnlyHotel.hotelName,
    roomName: 'Balcony Classic Garden',
    programTitle: exactPromo.title,
    fromDate: '2027-01-25',
    toDate: '2027-01-29',
    rateStatus: stay4NBlocked.status
  });
  assert.equal(vmBlocked.showRoomTotal, false);
  assert.equal(vmBlocked.showGrandTotal, false);
  assert.match(vmBlocked.statusNote, /Product|Sales/i);

  // Case B: official source explicitly says "Từ 3 đêm trở lên" (min) -> 4 nights = 2.300.000đ × 4 = 9.200.000đ!
  const minRuleHotel = buildSilkPathSapaHotel({
    promo3NLabel: '03/01 - 06/02/2027 · Từ 3 đêm trở lên',
    promo3NRule: { kind: 'min', minNights: 3 }
  });
  const minPromo = minRuleHotel.programs[1];
  const stay4NAllowed = resolveRoomRatesForStay(minPromo.prices[0].rows[0].rates, '2027-01-25', '2027-01-29', {
    program: minPromo,
    programTitle: minPromo.title,
    programKind: minPromo.kind
  });
  assert.equal(stay4NAllowed.status, 'EXACT');
  assert.equal(stay4NAllowed.baseTotalPerRoom, 9200000);
});

test('v6.8.22 [#24.1 SP-6 + #11 Bridge] Silk Path Sa Pa Hợp đồng CN–T5=2.55tr (never 3.8tr/3.89tr), OpsRoomPriceLookup matches Balcony Classic Garden & returns sorted eligiblePrograms[]', async () => {
  const { resolveRoomRatesForStay } = await importEsm('src/PricingEngine.js');
  const { lookupOpsRoomNightlySellPrice } = await importEsm('src/utils/OpsRoomPriceLookup.js');
  const hotel = buildSilkPathSapaHotel();

  // 1. Contract 2027 on Wed-Thu (27-29/01/2027): MUST match CN-T5 (2.550.000đ), NOT holiday 3.800.000đ!
  const contract = hotel.programs[2];
  const cWeekday = resolveRoomRatesForStay(contract.prices[0].rows[0].rates, '2027-01-27', '2027-01-29', {
    program: contract,
    programTitle: contract.title,
    programKind: contract.kind
  });
  assert.equal(cWeekday.status, 'EXACT');
  assert.equal(cWeekday.baseTotalPerRoom, 5100000);
  assert.equal(cWeekday.minNightRate, 2550000);

  // 2. Contract 2027 on Fri-Sat (29-31/01/2027): MUST match T6-T7 (2.950.000đ)!
  const cWeekend = resolveRoomRatesForStay(contract.prices[0].rows[0].rates, '2027-01-29', '2027-01-31', {
    program: contract,
    programTitle: contract.title,
    programKind: contract.kind
  });
  assert.equal(cWeekend.status, 'EXACT');
  assert.equal(cWeekend.baseTotalPerRoom, 5900000);

  // 3. COMMIT 2026 on 27-29/01/2027: MUST return NO_RATE_FOR_DATES (never 3.890.000đ!)
  const commit2026 = hotel.programs[0];
  const cOld = resolveRoomRatesForStay(commit2026.prices[0].rows[0].rates, '2027-01-27', '2027-01-29', {
    program: commit2026,
    programTitle: commit2026.title,
    programKind: commit2026.kind,
    stayPeriod: hotel.stayPeriod
  });
  assert.equal(cOld.status, 'NO_RATE_FOR_DATES');
  assert.equal(cOld.baseTotalPerRoom, 0);

  // 4. OpsRoomPriceLookup matches messy / prefix / alias forms of "Balcony Classic Garden" AND outputs sorted eligiblePrograms[]
  for (const roomVariant of [
    'Balcony Classic Garden',
    '  - Balcony   Classic Garden (33m2) ',
    '1. Phòng Balcony Classic Garden View',
    'Classic Garden'
  ]) {
    const res = lookupOpsRoomNightlySellPrice(hotel, {
      roomName: roomVariant,
      checkIn: '2027-01-27',
      checkOut: '2027-01-29',
      rooms: 1,
      bookingDate: '2026-12-22'
    });
    assert.equal(res.ok, true, `Must match room variant "${roomVariant}"`);
    assert.equal(res.status, 'EXACT');
    assert.equal(res.programTitle, 'CHƯƠNG TRÌNH PROMOTION 2027');
    assert.equal(res.totalForRooms, 4700000);
    assert.ok(Array.isArray(res.eligiblePrograms));
    assert.equal(res.eligiblePrograms.length, 2, 'Must exclude COMMIT 2026 and include Promotion 2027 + Hợp đồng 2027');
    assert.equal(res.eligiblePrograms[0].programTitle, 'CHƯƠNG TRÌNH PROMOTION 2027');
    assert.equal(res.eligiblePrograms[0].totalForRooms, 4700000);
    assert.equal(res.eligiblePrograms[0].isLowest, true);
    assert.equal(res.eligiblePrograms[0].selected, true);
    assert.equal(res.eligiblePrograms[1].programTitle, 'HỢP ĐỒNG 2027');
    assert.equal(res.eligiblePrograms[1].totalForRooms, 5100000);
    assert.equal(res.eligiblePrograms[1].isLowest, false);
  }

  // 5. 4-night stay when explicitly selecting Promotion 2027 -> returns STAY_NIGHTS_UNSPECIFIED_FOR_LONG_STAY while still listing Hợp đồng 2027 in eligiblePrograms[]
  const res4NPromo = lookupOpsRoomNightlySellPrice(hotel, {
    roomName: 'Balcony Classic Garden',
    preferredProgramTitle: 'CHƯƠNG TRÌNH PROMOTION 2027',
    checkIn: '2027-01-25',
    checkOut: '2027-01-29',
    rooms: 1,
    bookingDate: '2026-12-22'
  });
  assert.equal(res4NPromo.ok, false);
  assert.equal(res4NPromo.status, 'STAY_NIGHTS_UNSPECIFIED_FOR_LONG_STAY');
  assert.equal(res4NPromo.totalForRooms, null);
  assert.equal(res4NPromo.eligiblePrograms.length, 1);
  assert.equal(res4NPromo.eligiblePrograms[0].programTitle, 'HỢP ĐỒNG 2027');
  assert.equal(res4NPromo.eligiblePrograms[0].totalForRooms, 10200000);
});

// =========================================================================
// THE EMPYREAN NHA TRANG (#24.2) — 4 CASES
// =========================================================================

test('v6.8.22 [#24.2 EM-1] The Empyrean Nha Trang Commitment 2026 (Sep–Dec 2026 VN): 22–24/12 Deluxe City=2.060.000đ, Deluxe Ocean=1.140.000đ, Deluxe Ocean with Balcony=1.240.000đ (direct + sheetMirror recovery + Parser)', async () => {
  const { healHotelProgramsV68 } = await importEsm('src/PricingEngine.js');
  const { lookupOpsRoomNightlySellPrice } = await importEsm('src/utils/OpsRoomPriceLookup.js');

  // 1. Direct & T=0 sheetMirror recovery (when Firestore missed Commitment 2026)
  for (const mode of [false, true]) {
    const hotel = buildEmpyreanNhaTrangHotel({ asMirrorOnly: mode });
    const healed = healHotelProgramsV68(hotel);
    assert.ok(healed.programs.some(p => /COMMITMENT\s*2026/i.test(p.title)), `Commitment 2026 must exist (mirrorOnly=${mode})`);

    const city = lookupOpsRoomNightlySellPrice(hotel, {
      roomName: 'Deluxe City',
      checkIn: '2026-12-22',
      checkOut: '2026-12-24',
      rooms: 1,
      bookingDate: '2026-12-20',
      market: 'domestic'
    });
    assert.equal(city.ok, true);
    assert.match(city.programTitle, /COMMITMENT\s*2026/i);
    assert.equal(city.unitSellPerNight, 1030000);
    assert.equal(city.totalForRooms, 2060000);

    const ocean = lookupOpsRoomNightlySellPrice(hotel, {
      roomName: 'Deluxe Ocean (king only)',
      checkIn: '2026-12-22',
      checkOut: '2026-12-24',
      rooms: 1,
      bookingDate: '2026-12-20',
      market: 'domestic'
    });
    assert.equal(ocean.ok, true);
    assert.equal(ocean.unitSellPerNight, 1140000);
    assert.equal(ocean.totalForRooms, 2280000);

    const oceanBalcony = lookupOpsRoomNightlySellPrice(hotel, {
      roomName: 'Deluxe Ocean with Balcony',
      checkIn: '2026-12-22',
      checkOut: '2026-12-24',
      rooms: 1,
      bookingDate: '2026-12-20',
      market: 'domestic'
    });
    assert.equal(oceanBalcony.ok, true);
    assert.equal(oceanBalcony.unitSellPerNight, 1240000);
    assert.equal(oceanBalcony.totalForRooms, 2480000);

    // "Case by case" room must NEVER auto-fill 0đ or copy another room's rate
    const suite = lookupOpsRoomNightlySellPrice(hotel, {
      roomName: 'Executive Suite',
      checkIn: '2026-12-22',
      checkOut: '2026-12-24',
      rooms: 1,
      bookingDate: '2026-12-20'
    });
    assert.equal(suite.ok, false);
    assert.equal(suite.totalForRooms, null);
  }

  // 2. Parser.js detects "THE EMPYREAN NHA TRANG - COMMITMENT 2026" and preserves Case by case / special cells
  const empRows = [
    ...makeSheetPrelude('NT_THE EMPYREAN NHA TRANG', '01/01/2026 - 31/12/2026'),
    [makeCell('THE EMPYREAN NHA TRANG - COMMITMENT 2026 (KHÁCH QUỐC TỊCH VIỆT NAM)')],
    [makeCell('HẠNG PHÒNG'), makeCell('Mùa thường Tháng 9 - 12/2026'), makeCell('Lễ 31/12/2026')],
    [makeCell('Deluxe City'), makeCell('1.030.000', 1030000), makeCell('Áp giá hợp đồng bên dưới')],
    [makeCell('Deluxe Ocean (king only)'), makeCell('1.140.000', 1140000), makeCell('Case by case')],
    [makeCell('Deluxe Ocean with Balcony'), makeCell('1.240.000', 1240000), makeCell('Case by case')]
  ];
  const parsedEmp = LocalParser.parse({ gid: 561416767, title: 'NT_THE EMPYREAN NHA TRANG', hidden: false, rows: empRows, merges: [] });
  assert.equal(parsedEmp.programs.length, 1);
  assert.equal(parsedEmp.programs[0].kind, 'commit');
  assert.equal(parsedEmp.programs[0].prices[0].rows.length, 3);
  assert.equal(parsedEmp.programs[0].prices[0].rows[0].cells[0].amount, 1030000);
  assert.equal(parsedEmp.programs[0].prices[0].rows[0].specialCells[0].cellStatus, 'NOT_APPLICABLE');
  assert.equal(parsedEmp.programs[0].prices[0].rows[1].specialCells[0].cellStatus, 'CASE_BY_CASE');
});

test('v6.8.22 [#24.2 EM-2] Strict branch separation: The Empyrean Nha Trang vs The Empyrean Cam Ranh NEVER cross-contaminate', async () => {
  const { isMismatchedBranchProgram, healHotelProgramsV68 } = await importEsm('src/PricingEngine.js');
  const { lookupOpsRoomNightlySellPrice } = await importEsm('src/utils/OpsRoomPriceLookup.js');

  const camRanhHotel = {
    id: 'empyrean-cam-ranh-999',
    gid: '999888777',
    hotelName: 'THE EMPYREAN CAM RANH RESORT',
    status: 'PUBLISHED',
    stayPeriod: '01/01/2026 - 31/12/2026',
    programs: [
      {
        id: 'wrong-nt-leak',
        title: 'THE EMPYREAN NHA TRANG — COMMITMENT 2026',
        kind: 'commit',
        prices: [{
          rows: [{
            room: 'Deluxe City',
            rates: [{
              colLabel: 'Tháng 9 - 12/2026',
              amount: 1030000,
              unit: 'VND/room/night',
              period: { periods: [{ from: '2026-09-01', to: '2026-12-31', conflict: false }], blackouts: [], days: '', weekdayCodes: [] }
            }]
          }]
        }]
      }
    ]
  };

  assert.equal(isMismatchedBranchProgram(camRanhHotel, 'THE EMPYREAN NHA TRANG — COMMITMENT 2026'), true);
  assert.equal(isMismatchedBranchProgram({ hotelName: 'THE EMPYREAN NHA TRANG' }, 'THE EMPYREAN CAM RANH — COMMITMENT 2026'), true);
  assert.equal(isMismatchedBranchProgram({ hotelName: 'THE EMPYREAN NHA TRANG' }, 'COMMITMENT 2026 — KHÁCH QUỐC TỊCH VIỆT NAM'), false);

  const healedCamRanh = healHotelProgramsV68(camRanhHotel);
  assert.equal(healedCamRanh.programs.length, 0, 'Cam Ranh must strip any leaked Nha Trang program');

  const crLookup = lookupOpsRoomNightlySellPrice(camRanhHotel, {
    roomName: 'Deluxe City',
    checkIn: '2026-12-22',
    checkOut: '2026-12-24',
    rooms: 1
  });
  assert.equal(crLookup.ok, false);
  assert.equal(crLookup.totalForRooms, null);
});

test('v6.8.22 [#24.2 EM-3] The Empyrean Nha Trang handles 31/12/2026 separately: never pulls normal-season 1.030.000đ or auto-fills Case by case', async () => {
  const { resolveRoomRatesForStay } = await importEsm('src/PricingEngine.js');
  const { lookupOpsRoomNightlySellPrice } = await importEsm('src/utils/OpsRoomPriceLookup.js');
  const hotel = buildEmpyreanNhaTrangHotel();
  const commit = hotel.programs[0];

  // 1. Deluxe City on 31/12/2026 in Commitment 2026 ("Áp giá hợp đồng bên dưới") -> MUST NOT use 1.030.000đ!
  const nyCommit = resolveRoomRatesForStay(commit.prices[0].rows[0].rates, '2026-12-31', '2027-01-01', {
    program: commit,
    programTitle: commit.title,
    programKind: commit.kind
  });
  assert.notEqual(nyCommit.status, 'EXACT');
  assert.equal(nyCommit.baseTotalPerRoom, 0);
  assert.deepEqual(nyCommit.missingDates, ['2026-12-31']);
  assert.deepEqual(nyCommit.specialConditionDates, ['2026-12-31']);

  // 2. Deluxe Ocean on 31/12/2026 ("Case by case") -> MUST NOT use 1.140.000đ!
  const nyOcean = resolveRoomRatesForStay(commit.prices[0].rows[1].rates, '2026-12-31', '2027-01-01', {
    program: commit,
    programTitle: commit.title,
    programKind: commit.kind
  });
  assert.notEqual(nyOcean.status, 'EXACT');
  assert.equal(nyOcean.baseTotalPerRoom, 0);
  assert.deepEqual(nyOcean.missingDates, ['2026-12-31']);

  // 3. Auto-lookup on 31/12/2026 for Deluxe City falls cleanly to HỢP ĐỒNG 2026 (1.850.000đ), NEVER Commitment normal-season 1.030.000đ!
  const nyLookup = lookupOpsRoomNightlySellPrice(hotel, {
    roomName: 'Deluxe City',
    checkIn: '2026-12-31',
    checkOut: '2027-01-01',
    rooms: 1,
    bookingDate: '2026-12-20'
  });
  assert.equal(nyLookup.ok, true);
  assert.equal(nyLookup.programTitle, 'HỢP ĐỒNG 2026');
  assert.equal(nyLookup.totalForRooms, 1850000);
});

test('v6.8.22 [#24.2 EM-4] Strict Year Boundary (30/12/2026–02/01/2027): 0% of 2027 nights ever inherit 2026 Commitment rates', async () => {
  const { resolveRoomRatesForStay } = await importEsm('src/PricingEngine.js');
  const { lookupOpsRoomNightlySellPrice } = await importEsm('src/utils/OpsRoomPriceLookup.js');
  const hotel = buildEmpyreanNhaTrangHotel();

  // 1. Standard Commitment 2026 across 30/12/2026 -> 02/01/2027 (nights: 12-30, 12-31, 01-01)
  const crossLookup = lookupOpsRoomNightlySellPrice(hotel, {
    roomName: 'Deluxe City',
    preferredProgramTitle: 'COMMITMENT 2026',
    checkIn: '2026-12-30',
    checkOut: '2027-01-02',
    rooms: 1,
    bookingDate: '2026-12-20'
  });
  assert.equal(crossLookup.ok, false);
  assert.equal(crossLookup.status, 'PARTIAL');
  assert.equal(crossLookup.totalForRooms, null);
  assert.equal(crossLookup.nights[0].date, '2026-12-30');
  assert.equal(crossLookup.nights[0].amount, 1030000);
  assert.equal(crossLookup.nights[1].date, '2026-12-31');
  assert.equal(crossLookup.nights[1].amount, null);
  assert.equal(crossLookup.nights[2].date, '2027-01-01');
  assert.equal(crossLookup.nights[2].amount, null, '2027-01-01 MUST NEVER pull 2026 Commitment price');
  assert.ok(crossLookup.missingDates.includes('2027-01-01'));

  // 2. Even an open-period (periods: []) Commitment 2026 rate with 2026-2027 hotel stayPeriod MUST block 2027 nights!
  const openCommitRates = [{
    colLabel: 'Mùa thường khách Việt Nam',
    amount: 1030000,
    unit: 'VND/room/night',
    cellStatus: 'PRICE',
    period: { periods: [], blackouts: [], days: '', weekdayCodes: [] }
  }];
  const crossOpen = resolveRoomRatesForStay(openCommitRates, '2026-12-30', '2027-01-02', {
    programTitle: 'COMMITMENT 2026',
    programKind: 'commit',
    stayPeriod: '01/01/2026 - 31/12/2027'
  });
  assert.equal(crossOpen.status, 'PARTIAL');
  assert.equal(crossOpen.baseTotalPerRoom, 0);
  const night2027 = crossOpen.nights.find(n => n.date === '2027-01-01');
  assert.equal(night2027.matched, false);
  assert.equal(night2027.amount, null);
  assert.deepEqual(crossOpen.missingDates, ['2027-01-01']);
});
