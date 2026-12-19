'use strict';
const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let Window;
for (const candidate of [
  __pWork('tools', 'node_modules', 'happy-dom'),
  'happy-dom',
  __pWork("tools", "node_modules", "happy-dom")
]) {
  try {
    ({ Window } = require(candidate));
    if (Window) break;
  } catch (_) {}
}

const ROOT = path.resolve(__dirname, '..');
const importEsm = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

test('v6.6 Wave 0 [1/5]: FirestoreCatalog Đà Nẵng 485 Trần Hưng Đạo + sanitizeCompanyDirectory + Auth Grace Rule', async () => {
  const {
    DEFAULT_COMPANY_DIRECTORY,
    DEFAULT_PUBLIC_SIGNUP_CODE,
    sanitizeCompanyDirectory,
    isCtvAccountApproved,
    canUnlockCtvVault
  } = await importEsm('src/FirestoreCatalog.js');

  assert.equal(DEFAULT_PUBLIC_SIGNUP_CODE, 'TIMES160120');
  assert.equal(DEFAULT_COMPANY_DIRECTORY.offices[0].address, '415 Nguyễn Khang, Cầu Giấy, Hà Nội');
  assert.equal(DEFAULT_COMPANY_DIRECTORY.offices[1].address, 'LA18 Khu đô thị Thương Mại Việt Trì, Phú Thọ');
  assert.equal(DEFAULT_COMPANY_DIRECTORY.offices[2].address, '485 Trần Hưng Đạo, Phường An Hải, Đà Nẵng');

  const staleDir = {
    companyName: 'CÔNG TY TNHH TIMES TRAVEL VIỆT NAM',
    offices: [
      { city: 'Hà Nội', address: '415 Nguyễn Khang, Cầu Giấy, Hà Nội' },
      { city: 'Phú Thọ', address: 'LA18 Khu đô thị Thương Mại Việt Trì, Phú Thọ' },
      { city: 'Đà Nẵng', address: '465 Trần Hưng Đạo, Phường An Hải, Đà Nẵng' }
    ]
  };
  const cleaned = sanitizeCompanyDirectory(staleDir);
  assert.equal(cleaned.offices[2].address, '485 Trần Hưng Đạo, Phường An Hải, Đà Nẵng');
  assert.equal(cleaned.offices[0].address, '415 Nguyễn Khang, Cầu Giấy, Hà Nội');
  assert.equal(cleaned.offices[1].address, 'LA18 Khu đô thị Thương Mại Việt Trì, Phú Thọ');

  // Legacy Grace Rule: null doc or doc without approvalStatus -> approved
  assert.equal(isCtvAccountApproved(null, {}), true);
  assert.equal(isCtvAccountApproved({ uid: 'legacy-1' }, {}), true);
  assert.equal(isCtvAccountApproved({ approvalStatus: 'APPROVED' }, {}), true);
  assert.equal(isCtvAccountApproved({ approvalStatus: 'PENDING_APPROVAL' }, {}), false);
  assert.equal(isCtvAccountApproved({ approvalStatus: 'REJECTED' }, {}), false);
  assert.equal(isCtvAccountApproved({ approvalStatus: 'PENDING_APPROVAL' }, { isSuperAdmin: true }), true);

  assert.equal(canUnlockCtvVault({ uid: 'u1', approvalStatus: 'PENDING_APPROVAL' }), false);
  assert.equal(canUnlockCtvVault({ uid: 'u1', pendingVerify: true, approvalStatus: 'APPROVED' }), false);
  assert.equal(canUnlockCtvVault({ uid: 'u1', approvalStatus: 'APPROVED' }), true);
  assert.equal(canUnlockCtvVault({ uid: 'legacy-ctv' }), true);
});

test('v6.6 Wave 0 [2/5]: HotelSearchPicker diacritic-insensitive search + region display + 1-tap selection', async () => {
  const {
    filterHotelsByQuery,
    formatHotelOptionLabel,
    mountHotelSearchPicker
  } = await importEsm('src/utils/HotelSearchPicker.js');

  const sampleHotels = [
    { id: 'h-rad-pq', hotelName: 'Radisson Blu Resort Phú Quốc', province: 'Phú Quốc', area: 'Miền Nam' },
    { id: 'h-rad-cr', hotelName: 'Radisson Blu Resort Cam Ranh', province: 'Khánh Hòa', city: 'Cam Ranh', area: 'Miền Trung' },
    { id: 'h-bliss', hotelName: 'Bliss Hội An Beach Resort & Wellness', province: 'Quảng Nam', city: 'Hội An', area: 'Miền Trung' },
    { id: 'h-legacy', hotelName: 'Legacy Hội An Resort', province: 'Hội An', area: 'Miền Trung' }
  ];

  const radMatches = filterHotelsByQuery(sampleHotels, 'radisson');
  assert.equal(radMatches.length, 2);
  assert.match(formatHotelOptionLabel(radMatches[0]), /Cam Ranh|Phú Quốc/);

  const hoiAnMatches = filterHotelsByQuery(sampleHotels, 'hoi an');
  assert.equal(hoiAnMatches.length, 2);

  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  try {
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);
    let selected = null;
    const picker = mountHotelSearchPicker(host, {
      hotels: sampleHotels,
      value: '',
      onChange: (val) => { selected = val; }
    });
    assert.equal(picker.getValue(), '');
    assert.match(host.querySelector('.tt-hsp-trigger-label').textContent, /Không gắn khách sạn/);

    picker.open();
    const search = host.querySelector('.tt-hsp-search');
    search.value = 'radisson phu quoc';
    search.dispatchEvent(new win.Event('input'));
    const options = host.querySelectorAll('.tt-hsp-item');
    // Option 0 is "Không gắn khách sạn", Option 1 is Radisson Blu Phú Quốc
    assert.equal(options.length, 2);
    options[1].click();
    assert.equal(selected, 'h-rad-pq');
    assert.equal(picker.getValue(), 'h-rad-pq');
    picker.destroy();
  } finally {
    win.close();
  }
});

test('v6.6 Wave 0 [3/5]: ComboEngine mandatory Cases A, B, C, D (Mục 18 Thẻ 8)', async () => {
  const {
    COMBO_QUOTE_STATUS,
    parseVndInteger,
    computeComboQuote,
    toSanitizedClientQuotePayload,
    renderComboClientText
  } = await importEsm('src/ComboEngine.js');

  // Case D currency parser: "3.400.000" -> 3400000 (never loses trailing zeros)
  assert.equal(parseVndInteger('3.400.000'), 3400000);
  assert.equal(parseVndInteger('3,400,000 đ'), 3400000);
  assert.equal(parseVndInteger(''), null);

  // Case A: Room 4.400.000 (2 NL + 1 TE + 1 EB), Child room surcharge 500.000, Service A 300.000/NL (2 kids free),
  // Profit: NL 200.000, TE 100.000, EB blank -> NL 2.700.000 x 2, TE 600.000, EB Miễn phí, Total = 6.000.000
  const baseCaseA = {
    hotelId: 'h-test',
    fromDate: '2026-12-20',
    toDate: '2026-12-22',
    rooms: [{
      roomName: 'Deluxe',
      adults: 2,
      roomCost: '4.400.000',
      children: [{ age: 7, roomSurcharge: '500.000' }],
      infants: 1
    }],
    services: [{
      id: 'srv-a',
      name: 'Vé vui chơi A',
      enabled: true,
      pricingMode: 'per_person',
      applyAdults: true,
      adultPrice: '300.000',
      applyChildren: false,
      applyInfants: false
    }],
    profit: { adult: '200.000', child: '100.000', infant: '' }
  };

  const resA1 = computeComboQuote(baseCaseA);
  assert.equal(resA1.status, COMBO_QUOTE_STATUS.READY_CLIENT_QUOTE);
  assert.equal(resA1.grandTotal, 6000000);
  const adultLineA = resA1.perPersonLines.find((l) => l.group === 'adult');
  const childLineA = resA1.perPersonLines.find((l) => l.group === 'child');
  const infantLineA = resA1.perPersonLines.find((l) => l.group === 'infant');
  assert.equal(adultLineA.unitPrice, 2700000);
  assert.equal(adultLineA.count, 2);
  assert.equal(childLineA.unitPrice, 600000);
  assert.equal(infantLineA.isFreeDisplay, true);
  assert.equal(infantLineA.displayUnitPrice, 'Miễn phí');

  // Case A part 2: Infant profit = 50.000 -> only infant line changes, total = 6.050.000
  const resA2 = computeComboQuote({
    ...baseCaseA,
    profit: { adult: '200.000', child: '100.000', infant: '50.000' }
  });
  assert.equal(resA2.grandTotal, 6050000);
  const infantLineA2 = resA2.perPersonLines.find((l) => l.group === 'infant');
  assert.equal(infantLineA2.isFreeDisplay, false);
  assert.equal(infantLineA2.unitPrice, 50000);
  assert.equal(resA2.perPersonLines.find((l) => l.group === 'adult').unitPrice, 2700000);

  // Case B: Flight 2 NL x 1.800.000 + 1 TE x 1.500.000 + 1 EB x 200.000 = 5.300.000 flight total
  const resB1 = computeComboQuote({
    ...baseCaseA,
    services: [],
    flight: {
      enabled: true,
      adultFare: '1.800.000',
      childFare: '1.500.000',
      infantFare: '200.000'
    }
  });
  assert.equal(resB1.componentTotals.flight, 5300000);

  // Case B part 2: Clear infant flight fare -> MISSING_REQUIRED_INPUT, grandTotal = null!
  const resBMissing = computeComboQuote({
    ...baseCaseA,
    services: [],
    flight: {
      enabled: true,
      adultFare: '1.800.000',
      childFare: '1.500.000',
      infantFare: ''
    }
  });
  assert.equal(resBMissing.status, COMBO_QUOTE_STATUS.MISSING_REQUIRED_INPUT);
  assert.equal(resBMissing.grandTotal, null);
  assert.ok(resBMissing.missingFields.some((f) => f.code === 'flight_infant'));

  // Case B part 3: DOB age-bracket crossover between outbound & return leg
  const resBCrossover = computeComboQuote({
    ...baseCaseA,
    fromDate: '2027-05-10',
    toDate: '2027-05-15',
    flight: {
      enabled: true,
      outboundDate: '2027-05-10',
      returnDate: '2027-05-15',
      adultFare: '1.800.000',
      childFare: '1.500.000',
      infantFare: '200.000',
      passengerDobs: [{ label: 'Bé An', dob: '2025-05-12' }] // turns 2 on 2027-05-12!
    }
  });
  assert.equal(resBCrossover.status, COMBO_QUOTE_STATUS.AGE_BRACKET_CROSSOVER_NEEDS_SALES);
  assert.equal(resBCrossover.ageWarnings.length, 1);

  // Case C: Add Service B (200k/NL, 120k/TE, EB free) -> NL 2.900.000 x 2, TE 720.000, Total = 6.520.000; disable B -> 6.000.000
  const serviceB = {
    id: 'srv-b',
    name: 'Tour ngày B',
    enabled: true,
    pricingMode: 'per_person',
    applyAdults: true,
    adultPrice: '200.000',
    applyChildren: true,
    childPrice: '120.000',
    applyInfants: false
  };
  const resCOn = computeComboQuote({
    ...baseCaseA,
    services: [...baseCaseA.services, serviceB]
  });
  assert.equal(resCOn.grandTotal, 6520000);
  assert.equal(resCOn.perPersonLines.find((l) => l.group === 'adult').unitPrice, 2900000);
  assert.equal(resCOn.perPersonLines.find((l) => l.group === 'child').unitPrice, 720000);

  const resCOff = computeComboQuote({
    ...baseCaseA,
    services: [...baseCaseA.services, { ...serviceB, enabled: false }]
  });
  assert.equal(resCOff.grandTotal, 6000000);

  // Zero profit leakage in sanitized payload & Zalo text
  const sanitized = toSanitizedClientQuotePayload(resCOn, {
    hotelName: 'Bliss Hội An',
    fromDate: '20/12/2026',
    toDate: '22/12/2026',
    nights: 2
  });
  const serialized = JSON.stringify(sanitized);
  assert.equal(serialized.includes('profitTotal'), false);
  assert.equal(serialized.includes('200000'), false);
  const zaloText = renderComboClientText(sanitized);
  assert.match(zaloText, /6\.520\.000đ/);
  assert.doesNotMatch(zaloText, /Cộng lãi|Lãi người lớn|Giá NET/i);
});

test('v6.6 Wave 0 [4/5]: Exact-First division (250k/4 = 62.5k single line) & Euclidean 1.000đ Triple split (4M/3)', async () => {
  const { computeComboQuote } = await importEsm('src/ComboEngine.js');

  // Exact-First: 250.000 / 4 adults -> 1 single line 4 x 62.500 = 250.000
  const exactRes = computeComboQuote({
    rooms: [{ roomName: 'Family', adults: 4, roomCost: 250000 }],
    profit: { adult: 0 }
  });
  assert.equal(exactRes.perPersonLines.length, 1);
  assert.equal(exactRes.perPersonLines[0].count, 4);
  assert.equal(exactRes.perPersonLines[0].unitPrice, 62500);
  assert.equal(exactRes.grandTotal, 250000);

  // Euclidean 1.000đ step: Triple room 4.000.000 / 3 adults -> 2 x 1.333.000 + 1 x 1.334.000 = 4.000.000
  const tripleRes = computeComboQuote({
    rooms: [{ roomName: 'Triple', adults: 3, roomCost: 4000000 }],
    profit: { adult: 0 }
  });
  assert.equal(tripleRes.perPersonLines.length, 2);
  assert.equal(tripleRes.perPersonLines[0].count, 2);
  assert.equal(tripleRes.perPersonLines[0].unitPrice, 1333000);
  assert.equal(tripleRes.perPersonLines[1].count, 1);
  assert.equal(tripleRes.perPersonLines[1].unitPrice, 1334000);
  assert.equal(
    tripleRes.perPersonLines.reduce((s, l) => s + l.count * l.unitPrice, 0),
    4000000
  );
});

test('v6.6 Wave 0 [5/5]: Zero Emoji & Zero VisualEditor import invariant across Wave 0 files', () => {
  const files = ['src/FirestoreCatalog.js', 'src/utils/HotelSearchPicker.js', 'src/ComboEngine.js'];
  const emojiRx = /\p{Extended_Pictographic}/u;
  for (const rel of files) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(emojiRx.test(src), false, `Emoji found in ${rel}`);
    assert.equal(/VisualEditor|views\/ve\//.test(src), false, `Forbidden VisualEditor import in ${rel}`);
  }
});
