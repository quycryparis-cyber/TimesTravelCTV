'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const ROOT = path.resolve(__dirname, '..');
const { Window } = loadHappyDom();

function mountDom(url = 'https://ctv.timestravel.vn/#hub', width = 390, height = 844) {
  const win = new Window({ url, width, height });
  win.innerWidth = width;
  win.innerHeight = height;
  const keys = [
    'window', 'document', 'navigator', 'HTMLElement', 'Node',
    'Event', 'CustomEvent', 'KeyboardEvent', 'localStorage',
    'sessionStorage', 'requestAnimationFrame'
  ];
  const prev = new Map();
  for (const k of keys) prev.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
  const setG = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  setG('window', win);
  setG('document', win.document);
  setG('navigator', win.navigator);
  setG('HTMLElement', win.HTMLElement);
  setG('Node', win.Node);
  setG('Event', win.Event);
  setG('CustomEvent', win.CustomEvent);
  setG('KeyboardEvent', win.KeyboardEvent);
  setG('localStorage', win.localStorage);
  setG('sessionStorage', win.sessionStorage);
  setG('requestAnimationFrame', (cb) => setTimeout(cb, 0));
  return {
    win,
    doc: win.document,
    cleanup: () => {
      for (const [k, d] of prev.entries()) {
        if (d) Object.defineProperty(globalThis, k, d);
        else delete globalThis[k];
      }
      try { win.close(); } catch (_) {}
    }
  };
}

const BA_NA_FULL_TOUR = Object.freeze({
  id: 'lt-53e9fce8a4ed',
  kind: 'landtour',
  title: 'ĐN – BÀ NÀ HILLS',
  destination: 'Đà Nẵng',
  departure: '08:30 – 16:00',
  validPeriod: '20/09/2026 – 31/12/2026',
  validFrom: '2026-09-20',
  validTo: '2026-12-31',
  prices: [
    { label: 'Khách Việt Nam', retailPrice: 1320000, agencyPrice: 1270000, unit: 'khách' },
    { label: 'Trẻ em Việt Nam (1–1,4m)', retailPrice: 1110000, agencyPrice: 1060000, unit: 'khách' },
    { label: 'Khách Quốc tế', retailPrice: 1420000, agencyPrice: 1370000, unit: 'khách' },
    { label: 'Trẻ em Quốc tế (1–1,4m)', retailPrice: 1210000, agencyPrice: 1160000, unit: 'khách' },
    { label: 'Em bé dưới 1m (liên hệ)', retailPrice: null, agencyPrice: null, unit: 'khách' }
  ],
  active: true
});

test('v6.10.5 [1/8] LandtourPricingSchema: strict 3-state parser, 2-layer free detection, date stripping & formatLandtourCellPrice', async () => {
  const {
    parseLandtourPriceValue,
    isExplicitFreeLandtourPrice,
    normalizeLandtourPriceRow,
    formatLandtourCellPrice
  } = await import(repoFileUrl('src', 'utils', 'LandtourPricingSchema.js'));

  // Positive prices (including formatted strings and date-stripped strings)
  assert.deepEqual(parseLandtourPriceValue(1320000), { amount: 1320000, isFree: false, isMissing: false });
  assert.deepEqual(parseLandtourPriceValue('1.320.000'), { amount: 1320000, isFree: false, isMissing: false });
  assert.deepEqual(parseLandtourPriceValue('1.320.000đ'), { amount: 1320000, isFree: false, isMissing: false });
  assert.deepEqual(parseLandtourPriceValue('BÀ NÀ 1.1.25 - 1.270.000 VNĐ'), { amount: 1270000, isFree: false, isMissing: false });

  // Date tokens alone must NEVER become a numeric price
  assert.deepEqual(parseLandtourPriceValue('1.1.25'), { amount: null, isFree: false, isMissing: true });
  assert.deepEqual(parseLandtourPriceValue('20.09.2026'), { amount: null, isFree: false, isMissing: true });

  // Explicit free values
  for (const freeVal of [0, '0', '0đ', '0 đ', 'miễn phí', 'Miễn phí', 'FREE', { isFree: true }]) {
    assert.deepEqual(parseLandtourPriceValue(freeVal), { amount: 0, isFree: true, isMissing: false }, `Expected free for ${JSON.stringify(freeVal)}`);
  }

  // Missing values
  for (const missVal of [null, undefined, '', '   ', 'Liên hệ', 'liên hệ', 'Cần kiểm giá', NaN, -500]) {
    assert.deepEqual(parseLandtourPriceValue(missVal), { amount: null, isFree: false, isMissing: true }, `Expected missing for ${String(missVal)}`);
  }

  // 2-layer isExplicitFreeLandtourPrice
  assert.equal(isExplicitFreeLandtourPrice({ label: 'Em bé dưới 1m', retailPrice: 0, agencyPrice: 0 }), true);
  assert.equal(isExplicitFreeLandtourPrice({ label: 'Em bé dưới 1m (liên hệ)', retailPrice: null, agencyPrice: null }), true);
  assert.equal(isExplicitFreeLandtourPrice({ label: 'Trẻ nhỏ (miễn phí)', retailPrice: null, agencyPrice: null }), true);
  assert.equal(isExplicitFreeLandtourPrice({ label: 'Khách đặc biệt', retailPrice: null, agencyPrice: null, isFree: true }), true);
  assert.equal(isExplicitFreeLandtourPrice({ label: 'Em bé dưới 1m', retailPrice: 150000, agencyPrice: 120000 }), false, 'Row with positive price must NOT be treated as free');
  // Rừng Dừa missing-price row MUST NEVER be treated as free!
  assert.equal(isExplicitFreeLandtourPrice({ label: 'Người lớn', retailPrice: null, agencyPrice: null }), false);
  assert.equal(isExplicitFreeLandtourPrice({ label: 'Rừng Dừa – Hội An', retailPrice: '', agencyPrice: undefined }), false);

  // normalizeLandtourPriceRow rewrites "(liên hệ)" -> "(miễn phí)" when free, preserves null when missing
  const normFree = normalizeLandtourPriceRow({ label: 'Em bé dưới 1m (liên hệ)', retailPrice: null, agencyPrice: null });
  assert.deepEqual(normFree, {
    label: 'Em bé dưới 1m (miễn phí)',
    retailPrice: 0,
    agencyPrice: 0,
    isFree: true,
    unit: 'khách'
  });

  const normMissing = normalizeLandtourPriceRow({ label: 'Người lớn', retailPrice: null, agencyPrice: null });
  assert.deepEqual(normMissing, {
    label: 'Người lớn',
    retailPrice: null,
    agencyPrice: null,
    isFree: false,
    unit: 'khách'
  });

  // formatLandtourCellPrice never adds markup to free rows
  assert.equal(formatLandtourCellPrice(0, { isFree: true, markup: 100000 }), 'Miễn phí');
  assert.equal(formatLandtourCellPrice(0, { markup: 200000 }), 'Miễn phí');
  assert.equal(formatLandtourCellPrice(null, { isFree: false, markup: 100000 }), 'Liên hệ');
  assert.equal(formatLandtourCellPrice(null, { missingLabel: 'Cần kiểm giá' }), 'Cần kiểm giá');
  assert.match(formatLandtourCellPrice(1320000, { isFree: false, markup: 100000 }), /^1\.420\.000\s*[₫đ]$/);
});

test('v6.10.5 [2/8] Rule [5.2 A]: All 4 locked Ba Na Hills calculations (CTV net without markup, free infant 0d included in totalPax, customer quote +100k, mixed group)', async () => {
  const { computeLandtourOrderTotals } = await import(repoFileUrl('src', 'utils', 'LandtourPricingSchema.js'));

  const nlVn = { label: 'Người lớn VN', retailPrice: 1320000, agencyPrice: 1270000, isFree: false };
  const teVn = { label: 'Trẻ em VN', retailPrice: 1110000, agencyPrice: 1060000, isFree: false };
  const nlQt = { label: 'Người lớn Quốc tế', retailPrice: 1420000, agencyPrice: 1370000, isFree: false };
  const teQt = { label: 'Trẻ em Quốc tế', retailPrice: 1210000, agencyPrice: 1160000, isFree: false };
  const eb = { label: 'Em bé dưới 1m', retailPrice: 0, agencyPrice: 0, isFree: true };

  // Calc 1: 2 NL VN + 1 EB -> 2.540.000đ sent to Sales (3 khách), even if markup = 100.000đ
  const c1 = computeLandtourOrderTotals({
    selections: [{ ...nlVn, qty: 2 }, { ...eb, qty: 1 }],
    markup: 100000
  });
  assert.equal(c1.ctvNetTotal, 2540000);
  assert.equal(c1.totalPax, 3);
  assert.equal(c1.markupAppliedToCtv, 0);
  assert.deepEqual(c1.breakdownLines, ['2 Người lớn VN', '1 Em bé dưới 1m (Miễn phí)']);

  // Calc 2: 2 NL VN + 1 TE VN + 1 EB -> 3.600.000đ sent to Sales (4 khách)
  const c2 = computeLandtourOrderTotals({
    selections: [{ ...nlVn, qty: 2 }, { ...teVn, qty: 1 }, { ...eb, qty: 1 }],
    markup: 0
  });
  assert.equal(c2.ctvNetTotal, 3600000);
  assert.equal(c2.totalPax, 4);
  assert.deepEqual(c2.breakdownLines, ['2 Người lớn VN', '1 Trẻ em VN', '1 Em bé dưới 1m (Miễn phí)']);

  // Calc 3: Retail 1.320.000đ + markup 100.000đ for 2 NL + 1 EB -> customer quote 2.840.000đ, EB stays 0đ
  const c3 = computeLandtourOrderTotals({
    selections: [{ ...nlVn, qty: 2 }, { ...eb, qty: 1 }],
    markup: 100000
  });
  assert.equal(c3.customerQuoteTotal, 2840000);
  assert.equal(c3.ctvNetTotal, 2540000);
  const ebItem = c3.breakdownItems.find((x) => x.isFree);
  assert.ok(ebItem);
  assert.equal(ebItem.unitCustomerPrice, 0);
  assert.equal(ebItem.lineCustomerTotal, 0);
  assert.equal(ebItem.unitAgencyPrice, 0);

  // Calc 4: Mixed group VN + Quốc tế + EB -> 2*1.27M + 1*1.06M + 1*1.37M + 1*1.16M + 0 = 6.130.000đ (6 khách)
  const c4 = computeLandtourOrderTotals({
    selections: [
      { ...nlVn, qty: 2 },
      { ...teVn, qty: 1 },
      { ...nlQt, qty: 1 },
      { ...teQt, qty: 1 },
      { ...eb, qty: 1 }
    ],
    markup: 100000
  });
  assert.equal(c4.ctvNetTotal, 6130000);
  assert.equal(c4.customerQuoteTotal, 2 * 1420000 + 1210000 + 1520000 + 1310000 + 0);
  assert.equal(c4.totalPax, 6);
  assert.equal(c4.breakdownLines.length, 5);
});

test('v6.10.5 [3/8] Rung Dua guard & composite-key duplicate filter (STT 23 Ba Na filtered + metadata merged; unique STT 23 preserved)', async () => {
  const { filterDuplicateLandtourRows } = await import(repoFileUrl('src', 'utils', 'LandtourPricingSchema.js'));
  const { normalizeLandtourItemV2, renderLandtourGridV2 } = await import(repoFileUrl('src', 'views', 'LandtourGridView.js'));

  // Rừng Dừa unverified stays 'Cần kiểm giá'; verified with null prices stays 'Liên hệ' (NEVER 'Miễn phí')
  const rdUnverified = normalizeLandtourItemV2({
    id: 'lt-rd-1',
    title: 'NGŨ HÀNH SƠN - RỪNG DỪA - HỘI AN',
    destination: 'Đà Nẵng',
    prices: [{ label: 'Người lớn', retailPrice: 800000, agencyPrice: 750000 }]
  });
  assert.equal(rdUnverified.priceStatus, 'NEEDS_PRICE_CHECK');
  assert.equal(rdUnverified.priceDisplay, 'Cần kiểm giá');
  assert.equal(rdUnverified.canBookDirect, false);

  const rdNullVerified = normalizeLandtourItemV2({
    id: 'lt-rd-2',
    title: 'Rừng Dừa – Hội An',
    destination: 'Đà Nẵng',
    priceVerified: true,
    prices: [{ label: 'Người lớn', retailPrice: null, agencyPrice: null }]
  });
  assert.equal(rdNullVerified.priceStatus, 'CONTACT');
  assert.equal(rdNullVerified.priceDisplay, 'Liên hệ');
  assert.equal(rdNullVerified.prices[0].isFree, false);
  assert.equal(rdNullVerified.prices[0].retailPrice, null);
  assert.equal(rdNullVerified.prices[0].agencyPrice, null);

  // Bà Nà Hills keeps Em bé isFree: true AND computes minAgencyPrice from positive rows only (1.060.000đ, NOT 0đ!)
  const normBaNa = normalizeLandtourItemV2(BA_NA_FULL_TOUR);
  assert.equal(normBaNa.minAgencyPrice, 1060000);
  const ebRow = normBaNa.prices.find((p) => /Em bé/i.test(p.label));
  assert.ok(ebRow);
  assert.equal(ebRow.isFree, true);
  assert.equal(ebRow.retailPrice, 0);
  assert.equal(ebRow.agencyPrice, 0);
  assert.equal(ebRow.label, 'Em bé dưới 1m (miễn phí)');

  // Composite-key duplicate filter removes 2 duplicate STT 23 Ba Na rows and merges missing metadata into primary
  const primaryMissingMeta = {
    ...structuredClone(BA_NA_FULL_TOUR),
    docSource: null,
    coverUrl: '',
    scheduleImageUrl: '',
    validPeriod: 'Cập nhật từ Google Sheet',
    validFrom: '',
    validTo: ''
  };
  const dupStt23A = {
    id: 'lt-53e9fce8a4ed',
    stt: 23,
    title: 'ĐN – BÀ NÀ HILLS',
    destination: 'Đà Nẵng',
    shortDesc: 'Landtour',
    validPeriod: '20/09/2026 – 31/12/2026',
    validFrom: '2026-09-20',
    validTo: '2026-12-31',
    docSource: { sourceType: 'GOOGLE_DOC', originDocId: 'doc-123' },
    prices: [{ label: '8H30 – 16H', retailPrice: 1320000, agencyPrice: 1270000 }]
  };
  const dupStt23B = {
    id: 'lt-stt23-legacy-copy',
    stt: 23,
    title: 'ĐÀ NẴNG – BÀ NÀ HILLS',
    destination: 'Đà Nẵng',
    shortDesc: 'Landtour',
    coverUrl: 'https://ctv.timestravel.vn/api/media-img?k=landtour-covers%2Fbana.webp',
    scheduleImageUrl: 'assets/landtour-itineraries/dn-ba-na-hills.webp',
    prices: [{ label: '8H30 – 16H', retailPrice: 1320000, agencyPrice: 1270000 }]
  };
  const brandNewStt23Tour = {
    id: 'lt-son-tra-new',
    stt: 23,
    title: 'ĐN – BÁN ĐẢO SƠN TRÀ',
    destination: 'Đà Nẵng',
    prices: [{ label: 'Người lớn', retailPrice: 490000, agencyPrice: 440000 }]
  };

  const filtered = filterDuplicateLandtourRows([dupStt23A, primaryMissingMeta, dupStt23B, brandNewStt23Tour]);
  assert.equal(filtered.length, 2, 'Must drop both duplicate STT 23 Ba Na rows and keep primary + unique tour');
  const keptBaNa = filtered.find((x) => /BÀ NÀ/i.test(x.title));
  assert.ok(keptBaNa);
  assert.equal(keptBaNa.prices.length, 5);
  assert.equal(keptBaNa.docSource?.originDocId, 'doc-123', 'Must preserve docSource from sibling');
  assert.equal(keptBaNa.coverUrl, 'https://ctv.timestravel.vn/api/media-img?k=landtour-covers%2Fbana.webp');
  assert.equal(keptBaNa.scheduleImageUrl, 'assets/landtour-itineraries/dn-ba-na-hills.webp');
  assert.equal(keptBaNa.validPeriod, '20/09/2026 – 31/12/2026');
  assert.equal(keptBaNa.validFrom, '2026-09-20');
  assert.equal(keptBaNa.validTo, '2026-12-31');
  assert.ok(filtered.some((x) => x.id === 'lt-son-tra-new'), 'Unique tour with stt === 23 must NEVER be filtered out');

  // Sole Ba Na record with stt === 23 is never deleted when no other Ba Na exists
  assert.equal(filterDuplicateLandtourRows([dupStt23A]).length, 1);

  // renderLandtourGridV2 applies filterDuplicateLandtourRows on rendered cards
  const dom = mountDom();
  try {
    const host = dom.doc.createElement('div');
    renderLandtourGridV2(host, [dupStt23A, primaryMissingMeta, dupStt23B, brandNewStt23Tour]);
    assert.equal(host.querySelectorAll('.tt-ltv2-card').length, 2);
  } finally {
    dom.cleanup();
  }
});

test('v6.10.5 [4/8] Orthogonal 2-axis schema: Cu Lao Cham 2 pickups, 1-price tours, text-only childPolicy (0 % inference), dynamic Senior row', async () => {
  const { detectLandtourPriceSchema } = await import(repoFileUrl('src', 'utils', 'LandtourPricingSchema.js'));

  // 1) Cù Lao Chàm with 2 pickup price rows -> pickup axis (no mixed toggle)
  const clcSchema = detectLandtourPriceSchema({
    id: 'lt-clc',
    title: 'ĐN – CÙ LAO CHÀM',
    prices: [
      { label: 'Đón tại Đà Nẵng', retailPrice: 650000, agencyPrice: 600000 },
      { label: 'Đón tại cảng', retailPrice: 550000, agencyPrice: 500000 }
    ]
  });
  assert.equal(clcSchema.variantAxis.kind, 'pickup');
  assert.equal(clcSchema.variantAxis.allowMixedSplit, false);
  assert.deepEqual(clcSchema.variantAxis.options.map((o) => o.label), ['Đón tại Đà Nẵng', 'Đón tại cảng']);
  assert.equal(clcSchema.getCountersForVariant('pickup_dn')[0].agencyPrice, 600000);
  assert.equal(clcSchema.getCountersForVariant('pickup_port')[0].agencyPrice, 500000);

  // 2) Single-price tour with text-only child policy in notes/childPolicy -> 1 single counter, ZERO % inference!
  const nhsSchema = detectLandtourPriceSchema({
    id: 'lt-nhs',
    title: 'ĐN – NGŨ HÀNH SƠN – HỘI AN',
    prices: [{ label: '16H – 21H', retailPrice: 550000, agencyPrice: 500000 }],
    childPolicy: 'Trẻ em từ 5-9 tuổi tính 50%, trên 9 tuổi như người lớn.',
    notes: 'Tour NHS – Hội An, Huế: trẻ em từ 5-9 tuổi tính 50%.'
  });
  assert.equal(nhsSchema.isSinglePrice, true);
  assert.equal(nhsSchema.variantAxis.kind, 'none');
  assert.equal(nhsSchema.paxCounters.length, 1);
  assert.equal(nhsSchema.paxCounters[0].label, 'Số khách');
  assert.equal(nhsSchema.paxCounters[0].agencyPrice, 500000);

  // 3) Future Sheet adds 'Người cao tuổi' row dynamically -> schema emits counter automatically without code edits
  const futureBaNa = detectLandtourPriceSchema({
    ...structuredClone(BA_NA_FULL_TOUR),
    prices: [
      ...BA_NA_FULL_TOUR.prices,
      { label: 'Người cao tuổi', retailPrice: 1150000, agencyPrice: 1100000, unit: 'khách' }
    ]
  });
  assert.equal(futureBaNa.variantAxis.kind, 'nationality');
  assert.equal(futureBaNa.variantAxis.allowMixedSplit, true);
  const vnCounters = futureBaNa.getCountersForVariant('vn', false);
  assert.ok(vnCounters.some((c) => /Người cao tuổi/i.test(c.label) && c.agencyPrice === 1100000), 'Must dynamically include Người cao tuổi counter');
  assert.ok(vnCounters.some((c) => c.isFree && /Em bé dưới 1m/i.test(c.label)));
  const mixedCounters = futureBaNa.getCountersForVariant('vn', true);
  assert.equal(mixedCounters.filter((c) => c.isFree).length, 1, 'Shared free infant row must appear once in mixed mode');
  assert.equal(mixedCounters.length, 6, 'Mixed mode must contain 2 VN + 2 Intl + 1 EB + 1 Senior');
  const intlAdultCounter = mixedCounters.find((c) => c.key === 'intl_adult_0');
  assert.ok(intlAdultCounter && intlAdultCounter.role === 'adult', 'Khách Quốc tế must classify as adult, never child (QUOC TE != TE)');
  assert.equal(intlAdultCounter.mixedLabel, 'Người lớn Quốc tế');
});

test('v6.10.5 [5/8] LandtourDocViewer UI: adaptive forms, Sales total ignores markup [5.2 A], data-tt-live-sync-hold & RAM draft retention per lt.id', async (t) => {
  const dom = mountDom();
  t.after(dom.cleanup);

  const {
    mountLandtourDocViewer,
    clearLandtourBookingDraftsForTest
  } = await import(repoFileUrl('src', 'views', 'LandtourDocViewer.js'));
  clearLandtourBookingDraftsForTest();
  t.after(clearLandtourBookingDraftsForTest);

  // 1) Single-price tour -> ONLY 1 Số khách box, NO variant bar, NO visible price-group dropdown, policy shown verbatim
  const hostSingle = dom.doc.createElement('div');
  dom.doc.body.appendChild(hostSingle);
  const hSingle = mountLandtourDocViewer(hostSingle, {
    id: 'lt-hue-single',
    title: 'ĐN – HUẾ',
    destination: 'Đà Nẵng',
    departure: '07:30 – 17:45',
    prices: [{ label: '07:30 – 17:45', retailPrice: 840000, agencyPrice: 790000 }],
    childPolicy: 'Trẻ em 5-9 tuổi tính 50%.'
  }, { useItineraryImage: true });
  assert.equal(hostSingle.querySelector('[data-tt-lt-variant-bar]'), null, 'Single-price tour must NOT show variant selector');
  assert.equal(hostSingle.querySelector('[data-tt-lt-book-price-group="1"]').hidden, true, 'Single-price tour must NOT show price group dropdown');
  assert.equal(hostSingle.querySelector('[data-tt-lt-book-pax="1"]').hidden, false);
  assert.match(hostSingle.querySelector('[data-tt-lt-policy-note="1"]')?.textContent || '', /50%/);
  assert.match(hostSingle.querySelector('[data-tt-lt-ctv-total="1"]')?.textContent || '', /1\.580\.000/);
  hSingle.destroy();

  // 2) Cù Lao Chàm -> pickup selector appears and updates total when switching ĐN <-> Cảng
  const hostClc = dom.doc.createElement('div');
  dom.doc.body.appendChild(hostClc);
  const hClc = mountLandtourDocViewer(hostClc, {
    id: 'lt-clc-2pickups',
    title: 'ĐN – CÙ LAO CHÀM',
    destination: 'Đà Nẵng',
    prices: [
      { label: 'Đón tại Đà Nẵng', retailPrice: 650000, agencyPrice: 600000 },
      { label: 'Đón tại cảng', retailPrice: 550000, agencyPrice: 500000 }
    ]
  }, { useItineraryImage: true });
  assert.ok(hostClc.querySelector('[data-tt-lt-variant-bar="pickup"]'));
  assert.equal(hostClc.querySelector('[data-tt-lt-mixed-toggle="1"]'), null);
  assert.match(hostClc.querySelector('[data-tt-lt-ctv-total="1"]').textContent, /1\.200\.000/);
  hostClc.querySelector('[data-tt-lt-variant-opt="pickup_port"]').click();
  assert.match(hostClc.querySelector('[data-tt-lt-ctv-total="1"]').textContent, /1\.000\.000/);
  hClc.destroy();

  // 3) Bà Nà Hills with markup = 100.000đ: steppers + mixed mode + LiveAutoSync hold + RAM draft restore + Sales payload = ctvNetTotal
  const hostBaNa = dom.doc.createElement('div');
  dom.doc.body.appendChild(hostBaNa);
  let capturedModalPayload = null;
  let onSubmitFn = null;
  const openSpy = (payload) => {
    capturedModalPayload = payload;
    onSubmitFn = payload.onSubmit;
    return { close() {} };
  };

  let hBaNa = mountLandtourDocViewer(hostBaNa, structuredClone(BA_NA_FULL_TOUR), {
    useItineraryImage: true,
    markup: 100000,
    openBookingModal: openSpy
  });

  const bar = hostBaNa.querySelector('[data-tt-lt-booking-bar="1"]');
  assert.equal(bar.getAttribute('data-tt-live-sync-hold'), null, 'Hold attribute starts unset before user interaction');

  // Set date, pickup, add 1 TE VN and 1 Em bé dưới 1m (starting from 2 NL VN)
  const dateIn = hostBaNa.querySelector('[data-tt-lt-book-date="1"]');
  dateIn.value = '2027-02-10';
  dateIn.onchange();
  const pickupIn = hostBaNa.querySelector('[data-tt-lt-book-pickup="1"]');
  pickupIn.value = 'KS Balcona Đà Nẵng';
  pickupIn.oninput();

  hostBaNa.querySelector('[data-tt-lt-step-inc="vn_child_1"]').click();
  hostBaNa.querySelector('[data-tt-lt-step-inc="shared_infant_0"]').click();

  // Must set data-tt-live-sync-hold="1"
  assert.equal(bar.getAttribute('data-tt-live-sync-hold'), '1', 'Interacting with stepper must set data-tt-live-sync-hold="1"');
  // 2 NL VN (1.27M) + 1 TE VN (1.06M) + 1 EB (0đ) = 3.600.000đ (4 khách), NOT including 100k markup!
  assert.match(hostBaNa.querySelector('[data-tt-lt-ctv-total="1"]').textContent, /3\.600\.000/);
  assert.match(hostBaNa.querySelector('[data-tt-lt-ctv-total="1"]').textContent, /4 khách/);
  // Retail reference note shows customer quote (+100k on 3 paid pax, 0 on EB): 2*1.42M + 1.21M + 0 = 4.050.000đ
  assert.match(hostBaNa.querySelector('[data-tt-lt-retail-ref="1"]').textContent, /4\.050\.000/);

  // Simulate LiveAutoSync re-render (destroy & remount same lt.id) -> draft MUST be restored 100%!
  hBaNa.destroy();
  hBaNa = mountLandtourDocViewer(hostBaNa, structuredClone(BA_NA_FULL_TOUR), {
    useItineraryImage: true,
    markup: 100000,
    openBookingModal: openSpy
  });
  const barRemounted = hostBaNa.querySelector('[data-tt-lt-booking-bar="1"]');
  assert.equal(barRemounted.getAttribute('data-tt-live-sync-hold'), '1', 'Remounted dirty draft must preserve data-tt-live-sync-hold="1"');
  assert.equal(hostBaNa.querySelector('[data-tt-lt-book-date="1"]').value, '2027-02-10');
  assert.equal(hostBaNa.querySelector('[data-tt-lt-book-pickup="1"]').value, 'KS Balcona Đà Nẵng');
  assert.equal(hostBaNa.querySelector('[data-tt-lt-step-val="vn_child_1"]').textContent, '1');
  assert.equal(hostBaNa.querySelector('[data-tt-lt-step-val="shared_infant_0"]').textContent, '1');
  assert.match(hostBaNa.querySelector('[data-tt-lt-ctv-total="1"]').textContent, /3\.600\.000/);

  // Click CTA -> payload to Sales MUST use ctvNetTotal = 3.600.000đ (markup = 0) & include 4 khách!
  hostBaNa.querySelector('[data-tt-lt-book-cta="1"]').click();
  assert.ok(capturedModalPayload);
  assert.equal(capturedModalPayload.totalVnd, 3600000, 'Sales payload totalVnd must NEVER include retail markup');
  assert.match(capturedModalPayload.paxSummary, /4 khách/);
  assert.match(capturedModalPayload.paxSummary, /Em bé dưới 1m/i);

  // Toggle Mixed Mode (VN + Quốc tế) and add 1 NL QT -> 3.600.000 + 1.370.000 = 4.970.000đ (5 khách)
  const mixCb = hostBaNa.querySelector('[data-tt-lt-mixed-toggle="1"]');
  mixCb.checked = true;
  mixCb.onchange();
  hostBaNa.querySelector('[data-tt-lt-step-inc="intl_adult_0"]').click();
  assert.match(hostBaNa.querySelector('[data-tt-lt-ctv-total="1"]').textContent, /4\.970\.000/);
  assert.match(hostBaNa.querySelector('[data-tt-lt-ctv-total="1"]').textContent, /5 khách/);

  // Submitting clears data-tt-live-sync-hold and draft
  await onSubmitFn({ ok: true });
  assert.equal(barRemounted.getAttribute('data-tt-live-sync-hold'), null, 'Submitting booking must release data-tt-live-sync-hold');
  hBaNa.destroy();
});

test('v6.10.5 [6/8] QuotePdfBuilder: Landtour PDF prints Miễn phí for free rows (0 markup) vs Liên hệ for null/missing', async (t) => {
  const dom = mountDom();
  t.after(dom.cleanup);

  const { buildGenericServiceQuotePdfDocument } = await import(repoFileUrl('src', 'views', 'QuotePdfBuilder.js'));

  const pdfNode = buildGenericServiceQuotePdfDocument({
    kind: 'landtour',
    title: 'ĐN – BÀ NÀ HILLS',
    destination: 'Đà Nẵng',
    validPeriod: '20/09/2026 – 31/12/2026',
    rows: [
      { label: 'Khách Việt Nam', sellingPrice: 1420000, unit: 'khách' },
      { label: 'Em bé dưới 1m', sellingPrice: 0, isFree: true, markup: 100000, unit: 'khách' },
      { label: 'Phụ thu riêng', sellingPrice: null, isFree: false, unit: 'khách' }
    ],
    notes: [],
    doc: dom.doc
  });

  const rows = [...pdfNode.querySelectorAll('.tt-pdf-cost-table tbody tr')].map((tr) => (
    [...tr.querySelectorAll('td')].map((td) => td.textContent.trim())
  ));
  assert.equal(rows.length, 3);
  assert.equal(rows[0][2], '1.420.000đ');
  assert.equal(rows[1][2], 'Miễn phí', 'Free row with isFree: true must render Miễn phí (0 markup)');
  assert.equal(rows[2][2], 'Liên hệ', 'Null/missing row must render Liên hệ');

  // Explicit lineTotals mode also renders Miễn phí on both unitPrice and lineTotal for free rows
  const pdfWithTotals = buildGenericServiceQuotePdfDocument({
    kind: 'landtour',
    title: 'ĐN – BÀ NÀ HILLS',
    destination: 'Đà Nẵng',
    rows: [
      { item: 'Người lớn VN', qty: '2 khách', unitPrice: 1420000, lineTotal: 2840000 },
      { item: 'Em bé dưới 1m', qty: '1 khách', unitPrice: 0, lineTotal: 0, isFree: true }
    ],
    doc: dom.doc
  });
  const totalRows = [...pdfWithTotals.querySelectorAll('.tt-pdf-cost-table tbody tr')].map((tr) => (
    [...tr.querySelectorAll('td')].map((td) => td.textContent.trim())
  ));
  assert.equal(totalRows[0][3], '2.840.000đ');
  assert.equal(totalRows[1][2], 'Miễn phí');
  assert.equal(totalRows[1][3], 'Miễn phí');
});

test('v6.10.5 [7/8] LandtourEditor: Admin price editor preserves 0 (isFree: true, Miễn phí) vs blank (null, Liên hệ) & buildLandtourPostText', async (t) => {
  const dom = mountDom();
  t.after(dom.cleanup);

  const { renderLandtourEditor, buildLandtourPostText } = await import(repoFileUrl('src', 'views', 'LandtourEditor.js'));

  // buildLandtourPostText prints Miễn phí for isFree: true (never adds markup) and Liên hệ for null
  const postText = buildLandtourPostText({
    kind: 'landtour',
    title: 'ĐN – BÀ NÀ HILLS',
    destination: 'Đà Nẵng',
    validPeriod: '20/09/2026 – 31/12/2026',
    prices: [
      { label: 'Khách Việt Nam', retailPrice: 1320000, agencyPrice: 1270000, isFree: false, unit: 'khách' },
      { label: 'Em bé dưới 1m', retailPrice: 0, agencyPrice: 0, isFree: true, unit: 'khách' },
      { label: 'Dịch vụ tùy chọn', retailPrice: null, agencyPrice: null, isFree: false, unit: 'khách' }
    ]
  }, 100000);
  assert.match(postText, /Khách Việt Nam: 1\.420\.000\s*[₫đ]\/khách/);
  assert.match(postText, /Em bé dưới 1m: Miễn phí/);
  assert.match(postText, /Dịch vụ tùy chọn: Liên hệ/);
  assert.doesNotMatch(postText, /Em bé dưới 1m:\s*100\.000/);

  // Admin editor UI preserves '0' (isFree: true) vs '' (null) without coercion
  let savedItems = null;
  const host = dom.doc.createElement('div');
  dom.doc.body.appendChild(host);
  renderLandtourEditor(host, {
    editTourId: 'lt-ed-1',
    landtours: [{
      id: 'lt-ed-1',
      kind: 'landtour',
      title: 'ĐN – BÀ NÀ HILLS',
      destination: 'Đà Nẵng',
      prices: [
        { label: 'Khách Việt Nam', retailPrice: 1320000, agencyPrice: 1270000, isFree: false, unit: 'khách' },
        { label: 'Em bé dưới 1m', retailPrice: 0, agencyPrice: 0, isFree: true, unit: 'khách' },
        { label: 'Tùy chọn chưa báo giá', retailPrice: null, agencyPrice: null, isFree: false, unit: 'khách' }
      ],
      active: true
    }],
    getAdminToken: async () => 'tok-admin',
    firestore: {
      saveLandtours: async (items) => { savedItems = structuredClone(items); }
    }
  });

  // Row 0 positive
  assert.equal(host.querySelector('[data-tt-lt-ed-retail="0"]').value, '1320000');
  assert.equal(host.querySelector('[data-tt-lt-ed-agency="0"]').value, '1270000');
  assert.equal(host.querySelector('[data-tt-lt-ed-free="0"]').checked, false);

  // Row 1 free (0) -> displays '0' and checked free box + 'Miễn phí (0đ)' badge
  assert.equal(host.querySelector('[data-tt-lt-ed-retail="1"]').value, '0');
  assert.equal(host.querySelector('[data-tt-lt-ed-agency="1"]').value, '0');
  assert.equal(host.querySelector('[data-tt-lt-ed-free="1"]').checked, true);
  assert.match(host.querySelector('[data-tt-lt-ed-price-badge="1"]').textContent, /Miễn phí \(0đ\)/);

  // Row 2 missing (null) -> displays '' (NOT '0'!) and unchecked free box + 'Liên hệ' badge
  assert.equal(host.querySelector('[data-tt-lt-ed-retail="2"]').value, '');
  assert.equal(host.querySelector('[data-tt-lt-ed-agency="2"]').value, '');
  assert.equal(host.querySelector('[data-tt-lt-ed-free="2"]').checked, false);
  assert.match(host.querySelector('[data-tt-lt-ed-price-badge="2"]').textContent, /Liên hệ/);

  // Save and verify persisted payload preserves 3 states accurately
  const saveBtn = [...host.querySelectorAll('button')].find((b) => b.textContent.includes('Lưu & Đăng lên web'));
  assert.ok(saveBtn);
  await saveBtn.onclick();
  assert.ok(Array.isArray(savedItems) && savedItems.length === 1);
  const savedPrices = savedItems[0].prices;
  assert.equal(savedPrices.length, 3);
  assert.deepEqual(savedPrices[0], { label: 'Khách Việt Nam', retailPrice: 1320000, agencyPrice: 1270000, isFree: false, unit: 'khách' });
  assert.deepEqual(savedPrices[1], { label: 'Em bé dưới 1m', retailPrice: 0, agencyPrice: 0, isFree: true, unit: 'khách' });
  assert.deepEqual(savedPrices[2], { label: 'Tùy chọn chưa báo giá', retailPrice: null, agencyPrice: null, isFree: false, unit: 'khách' });
});

test('v6.10.5 [8/8] Policy hygiene: Zero Unicode Emoji, Zero external CDN & Zero Ops/VisualEditor imports across all 6 owned files', () => {
  const emojiRx = /\p{Extended_Pictographic}/u;
  const cdnRx = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)/i;
  const forbiddenImportRx = /(?:from\s+['"][^'"]*(?:\/ops\/|VisualEditor|views\/ve\/|LoyaltyAdminPanel)|import\s*\(\s*['"][^'"]*(?:\/ops\/|VisualEditor|views\/ve\/|LoyaltyAdminPanel))/i;

  const ownedFiles = [
    ['src', 'utils', 'LandtourPricingSchema.js'],
    ['src', 'views', 'LandtourGridView.js'],
    ['src', 'views', 'LandtourDocViewer.js'],
    ['src', 'views', 'LandtourEditor.js'],
    ['src', 'views', 'QuotePdfBuilder.js'],
    ['tests', 'v6105_landtour_core.test.cjs']
  ];

  for (const parts of ownedFiles) {
    const src = fs.readFileSync(path.join(ROOT, ...parts), 'utf8');
    const emojiHit = src.match(emojiRx);
    assert.equal(emojiHit, null, `Disallowed Unicode Emoji "${emojiHit?.[0]}" in ${parts.join('/')}`);
    assert.equal(cdnRx.test(src), false, `Disallowed external CDN in ${parts.join('/')}`);
    if (parts[0] === 'src') {
      assert.equal(forbiddenImportRx.test(src), false, `Disallowed Ops/VisualEditor import in ${parts.join('/')}`);
    }
  }
});
