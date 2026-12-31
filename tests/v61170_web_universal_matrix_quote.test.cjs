'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const Parser = require(path.join(ROOT, 'src', 'Parser.js'));
const importEsm = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

const TMS_HOLIDAY_STR = '01/01; 05–09/02; 30/04–01/05; 29/05, 05/06, 12/06, 19/06, 26/06, 10/07; 24–25/12; 31/12/2027';

// ============================================================================
// W-01: Zero-Legacy Grep Gate (Web) + Zero-Emoji + Universal Multi-Zone Split
// ============================================================================
test('v6.11.70 [W-01]: Zero-Legacy Grep Gate across Web owned files + Universal Disjoint Multi-Sub-Brand Split', async () => {
  const { healHotelProgramsV68 } = await importEsm('src/PricingEngine.js');

  const webSourceFiles = [
    'src/Parser.js',
    'src/PricingEngine.js',
    'src/views/CtvTools.js'
  ];
  const forbiddenPatterns = [
    /\bisAngsanaDhawaHotel\b/,
    /\bclassifyAngsanaDhawaTag\b/,
    /\bANGSANA_PROGRAM_TITLE_2027\b/,
    /\bDHAWA_PROGRAM_TITLE_2027\b/,
    /'876259639'|"876259639"/,
    /\/DEN\\s\*DUOI\\s\*\\d\//,
    /\bMONOGRAM\s*LOUNGE\b/i
  ];
  for (const rel of webSourceFiles) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    for (const rx of forbiddenPatterns) {
      assert.equal(rx.test(content), false, `Forbidden legacy pattern ${rx} found in ${rel}`);
    }
  }

  // Zero-Emoji Unicode check across all 5 w-v70-web owned files
  const emojiRx = /\p{Extended_Pictographic}/u;
  for (const rel of [
    ...webSourceFiles,
    'tests/v68_pricing_tickets.test.cjs',
    'tests/v61170_web_universal_matrix_quote.test.cjs'
  ]) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(emojiRx.test(content), false, `Forbidden Unicode emoji found in ${rel}`);
  }

  // Universal Disjoint Room-Set Partition: generic 2-zone hotel fused into 1 legacy program splits cleanly & idempotently
  const fusedGenericHotel = {
    id: 'generic-2zone-resort',
    gid: '11223344',
    hotelName: 'RESORT HAI PHÂN KHU 5 SAO',
    status: 'PUBLISHED',
    stayPeriod: '01/01/2027 - 31/12/2027',
    programs: [{
      id: 'fused-2027',
      title: 'Hợp đồng 2027',
      kind: 'contract',
      prices: [{
        rows: [
          {
            room: 'Oceanfront Villa 1PN',
            occupancy: '2 NL',
            rates: [{ amount: 5200000, unit: 'VND/villa/night', colLabel: '01/01/2027 - 31/12/2027', period: { periods: [{ from: '2027-01-01', to: '2027-12-31' }] } }]
          },
          {
            room: 'Garden Deluxe',
            occupancy: '2 NL',
            rates: [{ amount: 2100000, unit: 'VND/room/night', colLabel: '01/01/2027 - 31/12/2027', period: { periods: [{ from: '2027-01-01', to: '2027-12-31' }] } }]
          }
        ]
      }]
    }],
    sheetMirror: {
      mv: 2,
      sp: [{}],
      blocks: [
        { type: 'program_banner', text: 'KHU BIỂN — HỢP ĐỒNG 2027' },
        {
          type: 'table',
          isRoomRateTable: true,
          hr: 1,
          rows: [
            [{ c: 0, t: 'HẠNG PHÒNG' }, { c: 1, t: '01/01/2027 - 31/12/2027' }],
            [{ c: 0, t: 'Oceanfront Villa 1PN' }, { c: 1, t: '5.200.000', n: 5200000, m: 1 }]
          ]
        },
        { type: 'program_banner', text: 'KHU VƯỜN — HỢP ĐỒNG 2027' },
        {
          type: 'table',
          isRoomRateTable: true,
          hr: 1,
          rows: [
            [{ c: 0, t: 'HẠNG PHÒNG' }, { c: 1, t: '01/01/2027 - 31/12/2027' }],
            [{ c: 0, t: 'Garden Deluxe' }, { c: 1, t: '2.100.000', n: 2100000, m: 1 }]
          ]
        }
      ]
    }
  };
  const split1 = healHotelProgramsV68(fusedGenericHotel);
  const split2 = healHotelProgramsV68(split1);
  assert.equal(split1.programs.length, 2, 'Universal disjoint partition must split fused 2-zone program into 2');
  assert.deepEqual(
    split1.programs.map(p => p.title),
    ['KHU BIỂN — HỢP ĐỒNG 2027', 'KHU VƯỜN — HỢP ĐỒNG 2027']
  );
  assert.equal(split2.programs.length, 2, 'Universal disjoint partition must be strictly idempotent');
  assert.deepEqual(split2.programs.map(p => p.title), split1.programs.map(p => p.title));
});

// ============================================================================
// W-02A: Position-Ordered Token Stream Date Engine (Ảnh 1 & FM-2 Counterexamples)
// ============================================================================
test('v6.11.70 [W-02A]: Position-Ordered Token Stream fixes FM-2 multi-year rollover, solves Ảnh 1 (11 spans), & keeps Dec 2026->Jan 2027 rollover', async () => {
  const { parseFlexibleDateSpans } = await importEsm('src/PricingEngine.js');

  for (const [label, fn] of [
    ['Parser.js', (s, y) => Parser.parseFlexibleDateSpans(s, y ?? null)],
    ['PricingEngine.js', (s, y) => parseFlexibleDateSpans(s, y ? { fallbackYear: y } : {})]
  ]) {
    // 1. Ảnh 1: 11 holiday spans in 2027
    const img1 = fn(TMS_HOLIDAY_STR).map(({ from, to }) => ({ from, to }));
    assert.equal(img1.length, 11, `${label}: Ảnh 1 must produce 11 spans`);
    assert.equal(img1.every(sp => sp.from.startsWith('2027-')), true, `${label}: all 11 spans must be in 2027`);

    // 2. FM-2 Counterexample 1: 2-year string MUST NOT push 01/01 into 2028!
    const fm2a = fn('01/01; 05-09/02; 24-25/12/2026; 31/12/2027').map(({ from, to }) => ({ from, to }));
    assert.deepEqual(fm2a, [
      { from: '2026-01-01', to: '2026-01-01' },
      { from: '2026-02-05', to: '2026-02-09' },
      { from: '2026-12-24', to: '2026-12-25' },
      { from: '2027-12-31', to: '2027-12-31' }
    ], `${label}: FM-2 counterexample 1 must keep 01/01 & 05-09/02 in 2026, ZERO dates in 2028`);

    // 3. FM-2 Counterexample 2: List-Segment boundary on "; <Label>:"
    const fm2b = fn('Tactical 2027: 01/11–31/12/2026; Hợp đồng 2027: 01/01–31/12/2027').map(({ from, to }) => ({ from, to }));
    assert.deepEqual(fm2b, [
      { from: '2026-11-01', to: '2026-12-31' },
      { from: '2027-01-01', to: '2027-12-31' }
    ], `${label}: FM-2 counterexample 2 must respect List-Segment boundaries`);

    // 4. Backward cross-year anchor: "24–25/12; 01/01/2027"
    const crossBack = fn('24–25/12; 01/01/2027').map(({ from, to }) => ({ from, to }));
    assert.deepEqual(crossBack, [
      { from: '2026-12-24', to: '2026-12-25' },
      { from: '2027-01-01', to: '2027-01-01' }
    ], `${label}: backward cross-year must shift Dec back to 2026`);

    // 5. Dec 2026 -> Jan 2027 -> Jun 2027 forward rollover preserved
    const roll = fn('01/12 - 22/12/2026\n08 tháng 01 đến 05 tháng 02\n01 tháng 06 đến 31 tháng 08').map(({ from, to }) => ({ from, to }));
    assert.deepEqual(roll, [
      { from: '2026-12-01', to: '2026-12-22' },
      { from: '2027-01-08', to: '2027-02-05' },
      { from: '2027-06-01', to: '2027-08-31' }
    ], `${label}: Dec 2026 -> Jan 2027 forward rollover must remain intact`);
  }
});

// ============================================================================
// W-02: parseAgeBandSpec + Fix Bug 6–dưới 12 + Fail-Closed ONLY on Overlap Age
// ============================================================================
test('v6.11.70 [W-02]: parseAgeBandSpec fixes 6–dưới 12, supports formulas/heights/Negative Unit Guard, & fails closed strictly on overlap age', async () => {
  const { parseAgeBandSpec, evaluateChildSurcharges } = await importEsm('src/PricingEngine.js');

  for (const [name, fn] of [
    ['Parser.parseAgeBandSpec', Parser.parseAgeBandSpec],
    ['PricingEngine.parseAgeBandSpec', parseAgeBandSpec]
  ]) {
    // Age variants
    assert.deepEqual([fn('< 6', { inAgeContext: true }).minAge, fn('< 6', { inAgeContext: true }).maxAge], [0, 5], `${name} < 6`);
    assert.deepEqual([fn('<= 6', { inAgeContext: true }).minAge, fn('<= 6', { inAgeContext: true }).maxAge], [0, 6], `${name} <= 6`);
    assert.deepEqual([fn('≤ 5', { inAgeContext: true }).minAge, fn('≤ 5', { inAgeContext: true }).maxAge], [0, 5], `${name} ≤ 5`);
    assert.deepEqual([fn('0-5.99', { inAgeContext: true }).minAge, fn('0-5.99', { inAgeContext: true }).maxAge], [0, 5], `${name} 0-5.99`);
    assert.deepEqual([fn('Trẻ 6–dưới 12 tuổi').minAge, fn('Trẻ 6–dưới 12 tuổi').maxAge], [6, 11], `${name} 6–dưới 12`);
    assert.deepEqual([fn('Từ 6 - dưới 12 tuổi').minAge, fn('Từ 6 - dưới 12 tuổi').maxAge], [6, 11], `${name} 6 - dưới 12`);
    assert.deepEqual([fn('6-<12', { inAgeContext: true }).minAge, fn('6-<12', { inAgeContext: true }).maxAge], [6, 11], `${name} 6-<12`);
    assert.deepEqual([fn('6 <= tuổi < 12').minAge, fn('6 <= tuổi < 12').maxAge], [6, 11], `${name} 6 <= tuổi < 12`);
    assert.deepEqual([fn('>= 12', { inAgeContext: true }).minAge, fn('>= 12', { inAgeContext: true }).maxAge], [12, null], `${name} >= 12`);
    assert.deepEqual([fn('≥ 12 tuổi').minAge, fn('≥ 12 tuổi').maxAge], [12, null], `${name} ≥ 12`);
    assert.deepEqual([fn('> 11 tuổi').minAge, fn('> 11 tuổi').maxAge], [12, null], `${name} > 11`);
    assert.deepEqual([fn('12+ tuổi').minAge, fn('12+ tuổi').maxAge], [12, null], `${name} 12+`);

    // Height variants
    const hUnder = fn('Trẻ dưới 1m');
    assert.equal(hUnder.kind, 'height_band');
    assert.equal(hUnder.maxHeightCm, 99, `${name} < 1m`);
    const hMid = fn('1m - 1m4');
    assert.equal(hMid.minHeightCm, 100, `${name} 1m-1m4 min`);
    assert.equal(hMid.maxHeightCm, 140, `${name} 1m-1m4 max`);
    const hCm = fn('100cm - 140cm');
    assert.equal(hCm.minHeightCm, 100, `${name} 100cm-140cm min`);
    assert.equal(hCm.maxHeightCm, 140, `${name} 100cm-140cm max`);
    const hGe = fn('>= 1m4');
    assert.equal(hGe.minHeightCm, 140, `${name} >= 1m4`);
    assert.equal(hGe.maxHeightCm, null);

    // Negative Unit Guard (inAgeContext: false)
    assert.equal(fn('<= 500.000đ'), null, `${name} must reject currency`);
    assert.equal(fn('< 5 phòng'), null, `${name} must reject rooms`);
    assert.equal(fn('>= 2 đêm'), null, `${name} must reject nights`);
    assert.equal(fn('>= 14 ngày'), null, `${name} must reject days`);
    assert.equal(fn('<= 10%'), null, `${name} must reject percent`);
  }

  // TMS text child policy: 6–dưới 12 tuổi MUST be 6..11 so 12yo falls into 750.000đ!
  const tmsPolicyLines = [
    'Trẻ dưới 6 tuổi: Miễn phí',
    'Trẻ 6–dưới 12 tuổi: 350.000đ/trẻ/đêm',
    'Từ 12 tuổi: 750.000đ/giường/đêm'
  ];
  const r5 = evaluateChildSurcharges({ declaredChildren: 1, rawChildAges: [5], nights: 1, policyLines: tmsPolicyLines });
  assert.equal(r5.status, 'CONFIRMED');
  assert.equal(r5.childSurchargeTotal, 0);

  const r6 = evaluateChildSurcharges({ declaredChildren: 1, rawChildAges: [6], nights: 1, policyLines: tmsPolicyLines });
  assert.equal(r6.status, 'CONFIRMED');
  assert.equal(r6.childSurchargeTotal, 350000);

  const r11 = evaluateChildSurcharges({ declaredChildren: 1, rawChildAges: [11], nights: 1, policyLines: tmsPolicyLines });
  assert.equal(r11.status, 'CONFIRMED');
  assert.equal(r11.childSurchargeTotal, 350000);

  const r12 = evaluateChildSurcharges({ declaredChildren: 1, rawChildAges: [12], nights: 1, policyLines: tmsPolicyLines });
  assert.equal(r12.status, 'CONFIRMED');
  assert.equal(r12.childSurchargeTotal, 750000, '12yo MUST map to 750.000đ, NEVER fall into 6–dưới 12 (350.000đ)!');

  // Overlapping boundary policy (<= 6t: 0đ, 6-11t: 350.000đ): Fail-Closed ONLY on exact overlap age 6!
  const overlapLines = [
    'Trẻ em <= 6 tuổi: Miễn phí',
    'Trẻ em 6–11 tuổi: 350.000đ/trẻ/đêm'
  ];
  const o4 = evaluateChildSurcharges({ declaredChildren: 1, rawChildAges: [4], nights: 2, policyLines: overlapLines });
  assert.equal(o4.status, 'CONFIRMED');
  assert.equal(o4.childSurchargeTotal, 0, 'Non-overlapping age 4 must price normally');

  const o9 = evaluateChildSurcharges({ declaredChildren: 1, rawChildAges: [9], nights: 2, policyLines: overlapLines });
  assert.equal(o9.status, 'CONFIRMED');
  assert.equal(o9.childSurchargeTotal, 700000, 'Non-overlapping age 9 must price normally');

  const o6 = evaluateChildSurcharges({ declaredChildren: 1, rawChildAges: [6], nights: 2, policyLines: overlapLines });
  assert.equal(o6.status, 'UNCONFIRMED', 'Exact boundary overlap age 6 must Fail-Closed UNCONFIRMED');
  assert.equal(o6.reason, 'AGE_BAND_OVERLAP_UNCONFIRMED');
});

// ============================================================================
// W-03: Unified parseRoomOccupancySpec + checkOccupancyAllocation (HOẶC + Multi-room + Age)
// ============================================================================
test('v6.11.70 [W-03]: Unified checkOccupancyAllocation parity between evaluateOccupancyForStay & quoteStay on HOẶC multi-room & child-age promotion', async () => {
  const { parseRoomOccupancySpec, evaluateOccupancyForStay, quoteStay } = await importEsm('src/PricingEngine.js');

  // 1. parseRoomOccupancySpec breadth check
  assert.equal(parseRoomOccupancySpec(null, '2 NL').maxAdults, 2);
  assert.equal(parseRoomOccupancySpec(null, '4 NL').maxAdults, 4);
  assert.equal(parseRoomOccupancySpec(null, '2').maxAdults, 2);
  assert.equal(parseRoomOccupancySpec(null, '2 pax').maxAdults, 2);
  const specRange = parseRoomOccupancySpec(null, '2-3 NL');
  assert.equal(specRange.standardAdults, 2);
  assert.equal(specRange.maxAdults, 3);
  const specCompact = parseRoomOccupancySpec(null, '2A+1C');
  assert.equal(specCompact.maxAdults, 2);
  assert.equal(specCompact.maxChildren, 1);
  const spec1PN = parseRoomOccupancySpec(null, '1 PN (2 NL)');
  assert.equal(spec1PN.bedrooms, 1);
  assert.equal(spec1PN.maxAdults, 2);
  const spec2BR = parseRoomOccupancySpec(null, '2BR');
  assert.equal(spec2BR.bedrooms, 2);
  assert.equal(spec2BR.maxAdults, 4);
  const specIncChild = parseRoomOccupancySpec(null, '2 NL + 2 TE < 6t');
  assert.equal(specIncChild.includedChildren.length, 1);
  assert.equal(specIncChild.includedChildren[0].ageBand.maxAge, 5);
  const specAdultsOnly = parseRoomOccupancySpec(null, 'Adults only / Không nhận trẻ em');
  assert.equal(specAdultsOnly.adultsOnly, true);
  assert.equal(specAdultsOnly.maxChildren, 0);

  // Helper to build a single-room verified hotel for parity testing
  const makeHotel = (occStr) => ({
    id: 'occ-parity-hotel',
    status: 'PUBLISHED',
    hotelName: 'OCCUPANCY TEST HOTEL',
    programs: [{
      id: 'p-occ',
      title: 'Hợp đồng 2027',
      kind: 'contract',
      quoteMode: 'verified',
      market: 'domestic',
      segment: 'FIT',
      childRules: [
        { minAge: 0, maxAge: 5, amount: 0, unit: 'VND/child/night' },
        { minAge: 6, maxAge: 11, amount: 350000, unit: 'VND/child/night' }
      ],
      prices: [{
        rows: [{
          room: 'Deluxe Suite',
          occupancy: occStr,
          rates: [{
            colLabel: '01/01/2027 - 31/12/2027',
            amount: 2500000,
            unit: 'VND/room/night',
            cellStatus: 'PRICE',
            period: { periods: [{ from: '2027-01-01', to: '2027-12-31', conflict: false }], blackouts: [], days: '', weekdayCodes: [] }
          }]
        }]
      }]
    }]
  });

  // 2. "Tối đa 3 NL hoặc 2 NL + 2 TE"
  const occOr = 'Tối đa 3 NL hoặc 2 NL + 2 TE';
  const hotelOr = makeHotel(occOr);
  const casesOr = [
    { rooms: 1, adults: 3, childAges: [], expectOk: true },
    { rooms: 1, adults: 2, childAges: [4, 8], expectOk: true },
    { rooms: 1, adults: 3, childAges: [5], expectOk: false },
    { rooms: 1, adults: 3, childAges: [4, 8], expectOk: false },
    { rooms: 2, adults: 5, childAges: [4, 8], expectOk: true }, // 1p x 3NL + 1p x (2NL+2TE)
    { rooms: 2, adults: 6, childAges: [4, 8], expectOk: false }
  ];
  for (const tc of casesOr) {
    const evalOcc = evaluateOccupancyForStay({
      occupancy: occOr,
      rooms: tc.rooms,
      adults: tc.adults,
      children: tc.childAges.length,
      childAges: tc.childAges
    });
    const q = quoteStay(hotelOr, {
      from: '2027-05-10',
      to: '2027-05-12',
      rooms: tc.rooms,
      adults: tc.adults,
      childAges: tc.childAges,
      market: 'domestic',
      segment: 'FIT'
    });
    assert.equal(evalOcc.ok, tc.expectOk, `evaluateOccupancyForStay mismatch for ${JSON.stringify(tc)}`);
    assert.equal(q.ok, tc.expectOk, `quoteStay mismatch for ${JSON.stringify(tc)}`);
  }

  // 3. "Tối đa 3 NL hoặc 2 NL + 2 TE (< 6t)"
  const occOrAge = 'Tối đa 3 NL hoặc 2 NL + 2 TE (< 6t)';
  const hotelOrAge = makeHotel(occOrAge);

  // 3a. 1p, 2 NL + 2 TE [4, 9] -> CAPACITY_EXCEEDED (ALTERNATIVE_OCCUPANCY_AGE_EXCEEDED) on BOTH engines
  const eAgeEx = evaluateOccupancyForStay({ occupancy: occOrAge, rooms: 1, adults: 2, children: 2, childAges: [4, 9] });
  assert.equal(eAgeEx.ok, false);
  assert.equal(eAgeEx.status, 'CAPACITY_EXCEEDED');
  assert.equal(eAgeEx.code, 'ALTERNATIVE_OCCUPANCY_AGE_EXCEEDED');
  const qAgeEx = quoteStay(hotelOrAge, { from: '2027-05-10', to: '2027-05-12', rooms: 1, adults: 2, childAges: [4, 9], market: 'domestic', segment: 'FIT' });
  assert.equal(qAgeEx.ok, false);

  // 3b. 1p, 2 NL + 1 TE [9] -> OK_WITH_CHILD_PROMOTED on BOTH engines
  const eProm = evaluateOccupancyForStay({ occupancy: occOrAge, rooms: 1, adults: 2, children: 1, childAges: [9] });
  assert.equal(eProm.ok, true);
  assert.equal(eProm.status, 'OK_WITH_CHILD_PROMOTED');
  const qProm = quoteStay(hotelOrAge, { from: '2027-05-10', to: '2027-05-12', rooms: 1, adults: 2, childAges: [9], market: 'domestic', segment: 'FIT' });
  assert.equal(qProm.ok, true);
  assert.equal(qProm.offers[0].ctvTotal, 5000000 + 700000, 'Room 5.0M + 9yo child surcharge 700k = 5.7M');

  // 3c. 1p, 2 NL + 2 TE unentered ages -> AGE_VERIFICATION_REQUIRED
  const eNeedAge = evaluateOccupancyForStay({ occupancy: occOrAge, rooms: 1, adults: 2, children: 2, childAges: [] });
  assert.equal(eNeedAge.ok, true);
  assert.equal(eNeedAge.status, 'AGE_VERIFICATION_REQUIRED');
  assert.equal(eNeedAge.requiresChildAgeCheck, true);
  const qNeedAgeRef = quoteStay(hotelOrAge, { from: '2027-05-10', to: '2027-05-12', rooms: 1, adults: 2, children: 2, childAges: [], market: 'domestic', segment: 'FIT' }, { allowReference: true });
  assert.equal(qNeedAgeRef.ok, true);
  assert.equal(qNeedAgeRef.offers[0].surchargeUnconfirmed, true);
});

// ============================================================================
// W-04: T=0 Web Self-Heal (v660) + Ảnh 2 Row 30 + Ảnh 5 Orientation D + v670 Anti-Double-Count
// ============================================================================
test('v6.11.70 [W-04]: T=0 Self-Heal (3-tier date inheritance Row 30 + FM-3 guard + Ảnh 5 Virtual Grid rs:3 meals) & v670 Anti-Double-Count', async () => {
  const {
    healHotelProgramsV68,
    evaluateStaySurcharges,
    classifyMirrorTableOrientation,
    extractStructuredMealsFromMirrorTable,
    expandMirrorTableToVirtualGrid
  } = await importEsm('src/PricingEngine.js');
  const { buildClientQuoteModel } = await importEsm('src/views/CtvTools.js');

  // 1. Ảnh 5 Orientation D table (rs: 3 vertical merge on "Trẻ em dưới 6 tuổi")
  const mealTableBlk = {
    type: 'table',
    isRoomRateTable: false,
    hr: 1,
    rows: [
      [
        { c: 0, t: 'TIÊU CHÍ' },
        { c: 1, t: 'CHI TIẾT' },
        { c: 2, t: 'Từ 12 tuổi' },
        { c: 3, t: 'Từ 6 - dưới 12 tuổi' },
        { c: 4, t: 'Trẻ em dưới 6 tuổi' }
      ],
      [
        { c: 0, t: 'Half Board' },
        { c: 1, t: '1 bữa trưa hoặc tối' },
        { c: 2, t: '850.000', n: 850000 },
        { c: 3, t: '425.000', n: 425000 },
        { c: 4, t: 'Giá áp dụng theo thực đơn trẻ em tại nhà hàng', rs: 3 }
      ],
      [
        { c: 0, t: 'Full Board' },
        { c: 1, t: '1 bữa trưa + 1 bữa tối' },
        { c: 2, t: '1.500.000', n: 1500000 },
        { c: 3, t: '750.000', n: 750000 }
      ],
      [
        { c: 0, t: 'Full Board Plant – Based' },
        { c: 1, t: 'Thực đơn chay 2 bữa' },
        { c: 2, t: '1.350.000', n: 1350000 },
        { c: 3, t: '675.000', n: 675000 }
      ]
    ]
  };

  assert.equal(classifyMirrorTableOrientation(mealTableBlk, 'BẢNG GIÁ BỮA ĂN BỔ SUNG 2027'), 'D');
  const vGrid = expandMirrorTableToVirtualGrid(mealTableBlk);
  assert.equal(vGrid.grid[3][4].cell.t, 'Giá áp dụng theo thực đơn trẻ em tại nhà hàng', 'Virtual grid must expand rs:3 vertical merge to row 3');

  const meals9 = extractStructuredMealsFromMirrorTable(mealTableBlk, 'BẢNG GIÁ BỮA ĂN BỔ SUNG 2027', 2027, []);
  assert.equal(meals9.length, 9, 'Ảnh 5 must unpivot into exact 3 x 3 = 9 structuredMeals entries');
  const under6Meals = meals9.filter(m => m.ageBand?.maxAge === 5);
  assert.equal(under6Meals.length, 3);
  assert.equal(under6Meals.every(m => m.textPolicy === 'Giá áp dụng theo thực đơn trẻ em tại nhà hàng'), true);
  assert.equal(meals9.filter(m => m.ageBand?.minAge === 6 && m.ageBand?.maxAge === 11).length, 3);
  assert.equal(meals9.filter(m => m.ageBand?.minAge === 12 && m.ageBand?.maxAge === null).length, 3);

  // 2. Legacy v660 doc: Row 30 WITHOUT E29:E30 merge + 5 FM-3 negative guard rows + Ảnh 5 in sheetMirror
  const v660Doc = {
    id: 'tms-v660-t0',
    gid: '189729657',
    hotelName: 'ĐN_TMS HOTEL BEACH 5*',
    status: 'PUBLISHED',
    stayPeriod: '01/01/2027 - 31/12/2027',
    programs: [{
      id: 'tms-tact-v660',
      title: 'BẢNG GIÁ KHÁCH SẠN — WHOLESALES TACTICAL OFFER 2027',
      kind: 'promo',
      quoteMode: 'verified',
      market: 'domestic',
      segment: 'FIT',
      prices: [{
        rows: [
          {
            room: 'Premier Suite City View',
            occupancy: '2 NL',
            rates: [{ colLabel: '01/01/2027 - 31/12/2027', amount: 2450000, unit: 'VND/room/night', cellStatus: 'PRICE', period: { periods: [{ from: '2027-01-01', to: '2027-12-31' }] } }]
          },
          {
            room: 'Family Suite 2-Bedroom Ocean View',
            occupancy: '4 NL',
            rates: [{ colLabel: '01/01/2027 - 31/12/2027', amount: 5195000, unit: 'VND/room/night', cellStatus: 'PRICE', period: { periods: [{ from: '2027-01-01', to: '2027-12-31' }] } }]
          }
        ]
      }],
      surcharges: [
        `Phụ thu Lễ tết, cao điểm · Premier Suite · 450.000 · phòng/đêm · ${TMS_HOLIDAY_STR}`,
        'Phụ thu Lễ tết, cao điểm · Family Suite & Grand Suite · 650.000 · phòng/đêm · Áp dụng cho DIFF, tối thiểu 2 đêm',
        'Phụ thu nhận phòng sớm · Trước 12:00 · 500.000 · phòng/đêm · Tùy tình trạng phòng',
        'Phụ thu nâng hạng phòng · Nâng hạng Ocean View · 400.000 · phòng/đêm · Theo yêu cầu',
        'Phụ thu thú cưng · Pet dưới 10kg · 300.000 · phòng/đêm · Đăng ký trước',
        'Phụ thu cuối tuần · T6-T7 · 200.000 · phòng/đêm · Cuối tuần',
        'Phụ thu pháo hoa DIFF · Pháo hoa · 600.000 · phòng/đêm · Chưa công bố lịch'
      ]
    }],
    sheetMirror: {
      mv: 2,
      sp: [{}],
      blocks: [
        { type: 'section_header', text: 'BẢNG GIÁ BỮA ĂN BỔ SUNG 2027' },
        mealTableBlk
      ]
    }
  };

  const healed660 = healHotelProgramsV68(v660Doc);
  assert.equal(healed660.programs.length, 1, 'Orientation D meal table must NEVER be recovered as a fake room program');
  assert.equal(healed660.programs[0].structuredMeals?.length, 9, 'T=0 Self-Heal must populate 9 structuredMeals from sheetMirror');
  // Verify 0/5 FM-3 negative guard rows inherited holiday dates!
  assert.equal(healed660.programs[0].mandatoryFees.length, 2, 'ONLY Row 29 & Row 30 should derive holiday mandatoryFees (0/5 guard rows)');
  const row30Fee = healed660.programs[0].mandatoryFees.find(f => f.amount === 650000);
  assert.ok(row30Fee, 'Row 30 (650k) must inherit 11 holiday periods via Tier 2/3');
  assert.equal(row30Fee.minNights, 2, 'Row 30 must retain its own minNights: 2');
  assert.ok(row30Fee.dates.includes('2027-04-30') && row30Fee.dates.includes('2027-05-01'));

  // Quote Family Suite on 30/04–02/05/2027 (2 nights: 30/04 + 01/05) -> adds 650.000 x 2 = 1.300.000đ, meals stay optional (0đ added!)
  const { vm } = buildClientQuoteModel({
    hotel: healed660,
    detail: healed660,
    roomName: 'Family Suite 2-Bedroom Ocean View',
    programTitle: healed660.programs[0].title,
    fromDate: '2027-04-30',
    toDate: '2027-05-02',
    rooms: 1,
    adults: 4,
    roomTotal: 5195000 * 2,
    roomPerNight: 5195000,
    rateStatus: 'EXACT'
  });
  assert.equal(vm.mandatorySurchargeTotal, 1300000, 'Row 30 holiday surcharge = 650k x 2 = 1.300.000đ');
  assert.equal(vm.grandTotal, 5195000 * 2 + 1300000, 'Optional structuredMeals MUST add 0đ to grandTotal');
  assert.equal(vm.mealOptions.length, 9);
  assert.ok(vm.optionalSurchargeNotes.some(n => /Dịch vụ bữa ăn bổ sung tùy chọn — chưa cộng vào giá phòng/.test(n)));
  assert.ok(vm.optionalSurchargeNotes.some(n => /Half Board/.test(n) && /850\.000đ/.test(n) && /thực đơn trẻ em tại nhà hàng/.test(n)));
  assert.ok(vm.optionalSurchargeNotes.some(n => /Full Board Plant/.test(n) && /1\.350\.000đ/.test(n)));

  // 3. v670 Doc with BOTH structuredSurcharges[]/structuredMeals[] AND flat surcharges[] -> ZERO double-counting!
  const v670Doc = {
    id: 'tms-v670-dedupe',
    status: 'PUBLISHED',
    hotelName: 'TMS V670 TEST',
    syncSchemaVersion: 670,
    programs: [
      {
        id: 'p-room-670',
        title: 'TACTICAL OFFER 2027',
        kind: 'promo',
        prices: [{
          rows: [{
            room: 'Family Suite 2-Bedroom Ocean View',
            occupancy: '4 NL',
            rates: [{ colLabel: '01/01/2027 - 31/12/2027', amount: 5195000, unit: 'VND/room/night', period: { periods: [{ from: '2027-01-01', to: '2027-12-31' }] } }]
          }]
        }],
        structuredSurcharges: [{
          target: 'Phụ thu Lễ tết, cao điểm',
          item: 'Family Suite & Grand Suite',
          roomScope: 'Family Suite & Grand Suite',
          amount: 650000,
          unit: 'VND/room/night',
          dates: [{ f: '2027-04-30', t: '2027-05-01' }],
          dateSource: 'group_shared',
          minNights: 2,
          note: 'Áp dụng cho DIFF, tối thiểu 2 đêm'
        }],
        surcharges: [
          `Phụ thu Lễ tết, cao điểm · Family Suite & Grand Suite · 650.000 · phòng/đêm · ${TMS_HOLIDAY_STR}`
        ],
        structuredMeals: meals9
      },
      {
        id: 'p-addon-670',
        title: 'BẢNG GIÁ BỮA ĂN BỔ SUNG 2027',
        kind: 'addon_service',
        attachedRoomProgramId: 'p-room-670',
        prices: [],
        structuredMeals: meals9
      }
    ]
  };
  const sur670 = evaluateStaySurcharges({
    program: v670Doc.programs[0],
    detail: v670Doc,
    roomName: 'Family Suite 2-Bedroom Ocean View',
    fromDate: '2027-04-30',
    toDate: '2027-05-02',
    rooms: 1,
    adults: 4
  });
  assert.equal(sur670.mandatoryTotal, 1300000, 'v670 MUST NOT double-count mandatory holiday surcharge (1.3M, NOT 2.6M!)');
  assert.equal(sur670.mealOptions.length, 9, 'v670 seenMealKeys MUST deduplicate identical meals across room & addon_service');
  const halfBoardOptLines = sur670.optionalItems.filter(o => /Half Board/i.test(o.label));
  assert.equal(halfBoardOptLines.length, 1, 'v670 seenOptionalKeys MUST prevent duplicate Half Board optional lines');
});

// ============================================================================
// W-05: Orientation B Transposed Recovery + Combined 5-Image E2E Quote Flow
// ============================================================================
test('v6.11.70 [W-05]: Orientation B transposed table recovery (Deluxe room vs Pool Villa unit) + Combined 5-Image E2E Quote', async () => {
  const { healHotelProgramsV68, quoteStay } = await importEsm('src/PricingEngine.js');
  const { buildClientQuoteModel } = await importEsm('src/views/CtvTools.js');

  // Orientation B hotel in sheetMirror (Col A = Period including Christmas/New Year, Col B = Deluxe, Col C = Pool Villa 2PN)
  const orientBHotel = {
    id: 'orient-b-e2e',
    status: 'PUBLISHED',
    hotelName: 'RESORT CHUYỂN VỊ 5 SAO',
    stayPeriod: '01/04/2027 - 01/01/2028',
    programs: [{ title: 'Bảng giá (Hỏi Sales)', kind: 'other', prices: [] }],
    sheetMirror: {
      mv: 2,
      sp: [{}],
      blocks: [
        { type: 'program_banner', text: 'HỢP ĐỒNG CHUYỂN VỊ 2027' },
        {
          type: 'table',
          isRoomRateTable: true,
          hr: 1,
          rows: [
            [{ c: 0, t: 'THỜI GIAN LƯU TRÚ' }, { c: 1, t: 'Deluxe Ocean' }, { c: 2, t: 'Pool Villa 2PN' }],
            [{ c: 0, t: 'Thấp điểm 01/04–31/05/2027' }, { c: 1, t: '2.400.000', n: 2400000, m: 1 }, { c: 2, t: '6.800.000', n: 6800000, m: 1 }],
            [{ c: 0, t: 'Cao điểm Giáng sinh & Năm mới 24/12/2027–01/01/2028' }, { c: 1, t: '3.600.000', n: 3600000, m: 1 }, { c: 2, t: '9.500.000', n: 9500000, m: 1 }]
          ]
        }
      ]
    }
  };

  const healedB = healHotelProgramsV68(orientBHotel);
  assert.equal(healedB.pricingStatus, 'READY');
  assert.equal(healedB.programs.length, 1);
  assert.equal(healedB.programs[0].prices[0].tableOrientation, 'B');
  const deluxeRow = healedB.programs[0].prices[0].rows.find(r => r.room === 'Deluxe Ocean');
  const villaRow = healedB.programs[0].prices[0].rows.find(r => r.room === 'Pool Villa 2PN');
  assert.ok(deluxeRow && villaRow);
  assert.equal(deluxeRow.rates[0].unit, 'VND/room/night');
  assert.equal(villaRow.rates[0].unit, 'VND/villa/night');

  // Quote Christmas stay on Orientation B Villa (24-26/12/2027 -> 9.500.000 x 2 = 19.000.000đ)
  const qXmas = quoteStay(healedB, {
    from: '2027-12-24',
    to: '2027-12-26',
    rooms: 1,
    adults: 4,
    market: 'domestic',
    segment: 'FIT'
  }, { allowReference: true });
  assert.equal(qXmas.ok, true);
  const villaOffer = qXmas.offers.find(o => o.room === 'Pool Villa 2PN');
  assert.equal(villaOffer?.ctvTotal, 19000000);

  // Full Combined v670 E2E payload (all 5 images together: 11 holiday spans + Row 30 DIFF + 6–dưới 12 vs 12+ + HOẶC occupancy + Orientation D meals)
  const combinedV670 = {
    id: 'combined-5img-v670',
    status: 'PUBLISHED',
    hotelName: 'UNIVERSAL 5-IMAGE RESORT 5*',
    syncSchemaVersion: 670,
    stayPeriod: '01/01/2027 - 31/12/2027',
    programs: [
      {
        id: 'prog-main-2027',
        title: 'BẢNG GIÁ KHÁCH SẠN — TACTICAL OFFER 2027',
        kind: 'promo',
        quoteMode: 'verified',
        market: 'domestic',
        segment: 'FIT',
        prices: [{
          rows: [{
            room: 'Family Suite 2-Bedroom Ocean View',
            occupancy: 'Tối đa 5 NL hoặc 4 NL + 2 TE',
            occupancySpec: {
              standardAdults: 4,
              maxAdults: 5,
              maxChildren: 2,
              maxGuests: 6,
              alternatives: [
                { adults: 5, children: 0, totalGuests: 5 },
                { adults: 4, children: 2, totalGuests: 6 }
              ]
            },
            rates: [{
              colLabel: 'KỲ B · 01/04–31/05/2027',
              amount: 5195000,
              unit: 'VND/room/night',
              cellStatus: 'PRICE',
              period: { periods: [{ from: '2027-04-01', to: '2027-05-31', conflict: false }], blackouts: [], days: '', weekdayCodes: [] }
            }]
          }]
        }],
        structuredChildren: [
          { ageBand: { kind: 'child', minAge: 0, maxAge: 5 }, amount: 0, unit: 'VND/child/night' },
          { ageBand: { kind: 'child', minAge: 6, maxAge: 11 }, amount: 350000, unit: 'VND/child/night' },
          { ageBand: { kind: 'adult', minAge: 12, maxAge: null }, amount: 750000, unit: 'VND/child/night', isExtraBed: true }
        ],
        structuredSurcharges: [{
          target: 'Phụ thu Lễ tết, cao điểm',
          item: 'Family Suite & Grand Suite',
          roomScope: 'Family Suite & Grand Suite',
          amount: 650000,
          unit: 'VND/room/night',
          dates: [{ f: '2027-04-30', t: '2027-05-01' }],
          dateSource: 'group_shared',
          minNights: 2,
          note: 'Áp dụng cho DIFF, tối thiểu 2 đêm'
        }]
      },
      {
        id: 'prog-meals-2027',
        title: 'BẢNG GIÁ BỮA ĂN BỔ SUNG 2027',
        kind: 'addon_service',
        attachedRoomProgramId: 'prog-main-2027',
        prices: [],
        structuredMeals: [
          { service: 'Half Board', targetLabel: 'Từ 12 tuổi', ageBand: { kind: 'adult', minAge: 12, maxAge: null }, amount: 850000, unit: 'VND/person/meal', mandatory: false },
          { service: 'Half Board', targetLabel: 'Từ 6 - dưới 12 tuổi', ageBand: { kind: 'child', minAge: 6, maxAge: 11 }, amount: 425000, unit: 'VND/person/meal', mandatory: false },
          { service: 'Half Board', targetLabel: 'Trẻ em dưới 6 tuổi', ageBand: { kind: 'child', minAge: 0, maxAge: 5 }, textPolicy: 'Giá áp dụng theo thực đơn trẻ em tại nhà hàng', unit: 'VND/person/meal', mandatory: false }
        ]
      }
    ]
  };

  // E2E quoteStay: 4 NL + 2 TE (age 8 = 350k/night, age 12 = 750k/night), 2 nights 30/04–02/05/2027
  // Room: 5.195.000 x 2 = 10.390.000; Holiday surcharge: 650.000 x 2 = 1.300.000; Child: (350.000 + 750.000) x 2 = 2.200.000 -> Total = 13.890.000đ!
  const qE2E = quoteStay(combinedV670, {
    from: '2027-04-30',
    to: '2027-05-02',
    rooms: 1,
    adults: 4,
    childAges: [8, 12],
    market: 'domestic',
    segment: 'FIT'
  });
  assert.equal(qE2E.ok, true);
  assert.equal(qE2E.offers.length, 1);
  assert.equal(qE2E.offers[0].ctvTotal, 10390000 + 1300000 + 2200000);

  // E2E CtvTools.buildClientQuoteModel: matches exact VND + surfaces attached addon_service meals as optional (0đ added)
  const healedE2E = healHotelProgramsV68(combinedV670);
  const { vm: vmE2E } = buildClientQuoteModel({
    hotel: healedE2E,
    detail: healedE2E,
    roomName: 'Family Suite 2-Bedroom Ocean View',
    programTitle: healedE2E.programs[0].title,
    fromDate: '2027-04-30',
    toDate: '2027-05-02',
    rooms: 1,
    adults: 4,
    children: 2,
    childAges: [8, 12],
    roomTotal: 10390000,
    roomPerNight: 5195000,
    rateStatus: 'EXACT'
  });
  assert.equal(vmE2E.mandatorySurchargeTotal, 1300000);
  assert.equal(vmE2E.childSurchargeTotal, 2200000);
  assert.equal(vmE2E.grandTotal, 13890000);
  assert.equal(vmE2E.mealOptions.length, 3);
  assert.ok(vmE2E.optionalSurchargeNotes.some(n => /Half Board/.test(n) && /850\.000đ/.test(n)));
});

// ============================================================================
// W-06: Verifier Regression — Sibling Room-Scoped v670 Surcharge Suppression + GAS roomTierMode ('at_least' / 'exact')
// ============================================================================
test('v6.11.71 [W-06]: Sibling roomScope-filtered v670 surcharge is NEVER resurrected from legacy text + GAS roomTierMode at_least/exact parity', async () => {
  const { evaluateStaySurcharges } = await importEsm('src/PricingEngine.js');
  const { extractPoliciesForQuote } = await importEsm('src/views/CtvTools.js');

  const dualRowV670 = {
    id: 'tms-dual-row-v670',
    status: 'PUBLISHED',
    hotelName: 'TMS HOTEL BEACH 5*',
    syncSchemaVersion: 670,
    programs: [{
      id: 'p-tac-2027',
      title: 'TACTICAL OFFER 2027',
      kind: 'promo',
      prices: [{
        rows: [
          {
            room: 'Premier Suite City View',
            occupancy: '2 NL',
            rates: [{ colLabel: '01/01–31/12/2027', amount: 2450000, unit: 'VND/room/night', period: { periods: [{ from: '2027-01-01', to: '2027-12-31' }] } }]
          },
          {
            room: 'Family Suite 2-Bedroom Ocean View',
            occupancy: '4 NL',
            rates: [{ colLabel: '01/01–31/12/2027', amount: 4200000, unit: 'VND/room/night', period: { periods: [{ from: '2027-01-01', to: '2027-12-31' }] } }]
          }
        ]
      }],
      structuredSurcharges: [
        {
          target: 'Phụ thu Lễ Tết',
          item: 'Premier Suite & Ocean Studio',
          roomScope: 'Premier Suite & Ocean Studio',
          amount: 450000,
          unit: 'VND/room/night',
          dates: [{ f: '2027-04-30', t: '2027-05-01' }],
          dateSource: 'row'
        },
        {
          target: 'Phụ thu Lễ Tết',
          item: 'Family Suite & Grand Suite',
          roomScope: 'Family Suite & Grand Suite',
          amount: 650000,
          unit: 'VND/room/night',
          dates: [{ f: '2027-04-30', t: '2027-05-01' }],
          dateSource: 'group_shared'
        }
      ],
      // Legacy parallel text emitted by GAS v670 for backward compatibility
      surcharges: [
        'Phụ thu Lễ Tết — ÁP DỤNG: Premier Suite & Ocean Studio · MỨC PHỤ THU: 450.000 · ĐƠN VỊ: phòng/đêm · NGÀY ÁP DỤNG: 30/04–01/05/2027',
        'Phụ thu Lễ Tết — ÁP DỤNG: Family Suite & Grand Suite · MỨC PHỤ THU: 650.000 · ĐƠN VỊ: phòng/đêm · NGÀY ÁP DỤNG: 30/04–01/05/2027'
      ],
      includes: [
        { text: 'Miễn phí đồ uống chào mừng tại Club', requirement: { roomTier: 'Deluxe', roomTierMode: 'at_least' } },
        { text: 'Quản gia riêng biệt thự', requirement: { roomTier: 'Pool Villa', roomTierMode: 'exact' } }
      ]
    }]
  };

  // 1. Family Suite on 30/04->01/05 (1 night): MUST charge ONLY 650.000đ (NEVER resurrect Premier Suite's 450.000đ!)
  const famSur = evaluateStaySurcharges({
    program: dualRowV670.programs[0],
    detail: dualRowV670,
    roomName: 'Family Suite 2-Bedroom Ocean View',
    fromDate: '2027-04-30',
    toDate: '2027-05-01',
    rooms: 1,
    adults: 4
  });
  assert.equal(famSur.mandatoryTotal, 650000, 'Family Suite MUST charge strictly 650k, NEVER 1.1M (650k + 450k)');

  // 2. Premier Suite on 30/04->01/05 (1 night): MUST charge ONLY 450.000đ (NEVER resurrect Family Suite's 650.000đ!)
  const premSur = evaluateStaySurcharges({
    program: dualRowV670.programs[0],
    detail: dualRowV670,
    roomName: 'Premier Suite City View',
    fromDate: '2027-04-30',
    toDate: '2027-05-01',
    rooms: 1,
    adults: 2
  });
  assert.equal(premSur.mandatoryTotal, 450000, 'Premier Suite MUST charge strictly 450k, NEVER 1.1M');

  // 3. GAS roomTierMode ('at_least' / 'exact') parity in CtvTools.extractPoliciesForQuote
  const polGrand = extractPoliciesForQuote(dualRowV670, {
    preferredProgramTitle: 'TACTICAL OFFER 2027',
    roomName: 'Grand Suite Ocean View',
    stayNights: 2
  });
  assert.ok(polGrand.includes.some(l => /Miễn phí đồ uống chào mừng tại Club/.test(l)), 'Grand Suite (rank 7 >= Deluxe rank 2) MUST keep roomTierMode=at_least perk');
  assert.equal(polGrand.includes.some(l => /Quản gia riêng biệt thự/.test(l)), false, 'Grand Suite MUST NOT receive roomTierMode=exact Pool Villa perk');

  const polSup = extractPoliciesForQuote(dualRowV670, {
    preferredProgramTitle: 'TACTICAL OFFER 2027',
    roomName: 'Superior Garden View',
    stayNights: 2
  });
  assert.equal(polSup.includes.some(l => /Miễn phí đồ uống chào mừng tại Club/.test(l)), false, 'Superior (rank 1 < Deluxe rank 2) MUST NOT receive roomTierMode=at_least Deluxe perk');

  // 4. Live Smoke Regression: GAS raw Vietnamese unit ("phòng/đêm") in structuredSurcharges[] + Model04 "VND/room/night" in surchargeFees[] -> ZERO double-counting!
  const liveTmsMixedUnits = {
    id: 'tms-live-unit-dedupe',
    status: 'PUBLISHED',
    hotelName: 'TMS HOTEL BEACH 5*',
    syncSchemaVersion: 670,
    programs: [{
      id: 'p-tac-live',
      title: 'WHOLESALES TACTICAL OFFER 2027',
      kind: 'promo',
      prices: [{
        rows: [{
          room: 'Family Suite 2-Bedroom Ocean View',
          occupancy: '4 NL',
          rates: [{ colLabel: '01/04–31/05/2027', amount: 5195000, unit: 'VND/room/night', period: { periods: [{ from: '2027-04-01', to: '2027-05-31' }] } }]
        }]
      }],
      mandatoryFees: [{
        label: 'Phụ thu Lễ/Tết (Family Suite & Grand Suite)',
        roomScope: 'Family Suite & Grand Suite',
        amount: 650000,
        unit: 'VND/room/night',
        dates: ['2027-04-30', '2027-05-01']
      }],
      structuredSurcharges: [{
        target: 'Phụ thu Lễ tết, cao điểm',
        item: 'Family Suite & Grand Suite',
        roomScope: 'Family Suite & Grand Suite',
        amount: 650000,
        unit: 'phòng/đêm',
        dates: [{ f: '2027-04-30', t: '2027-05-01' }],
        dateSource: 'group_shared'
      }],
      surcharges: [
        'Phụ thu Lễ tết, cao điểm — KHOẢN PHỤ THU: Family Suite & Grand Suite · ĐƠN GIÁ (VND): 650.000 · ĐƠN VỊ: phòng/đêm · CHÍNH SÁCH / NGÀY ÁP DỤNG: 30/04–01/05/2027'
      ]
    }]
  };
  const liveSur = evaluateStaySurcharges({
    program: liveTmsMixedUnits.programs[0],
    detail: liveTmsMixedUnits,
    roomName: 'Family Suite 2-Bedroom Ocean View',
    fromDate: '2027-04-30',
    toDate: '2027-05-02',
    rooms: 1,
    adults: 4
  });
  assert.equal(liveSur.mandatoryTotal, 1300000, 'Live TMS mixed units (VND/room/night + phòng/đêm + text) MUST charge strictly 1.3M (NEVER 2.6M!)');
  assert.equal(liveSur.mandatoryItems.length, 1, 'MUST emit exactly 1 deduplicated mandatory holiday surcharge line');
});
