'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo: __pRepo, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');

const LocalParser = require('../src/Parser.js');
const { Window } = __pHappyDom();

function makeCell(text, number = null) {
  return { text: String(text ?? ''), number, links: [] };
}

function makePrelude(title, stayPeriod = '01/01/2026 - 31/12/2027') {
  return [
    [makeCell('DANH MỤC KHÁCH SẠN'), makeCell(title), makeCell('TRẠNG THÁI DUYỆT'), makeCell('Đã duyệt')],
    [makeCell(''), makeCell('5 sao')],
    [makeCell(''), makeCell('Địa chỉ: Việt Nam')],
    [makeCell('Hotline'), makeCell('0969 024 222')],
    [makeCell('Website'), makeCell('https://timestravel.vn')],
    [makeCell('Thời gian đặt'), makeCell(stayPeriod)],
    [makeCell('Thời gian lưu trú'), makeCell(stayPeriod)],
    [makeCell('Ngày cập nhật'), makeCell('24/12/2026')],
    [makeCell('Người phụ trách'), makeCell('Ms. Linh')],
    [makeCell('Đối tượng áp dụng'), makeCell('Khách nội địa & Quốc tế')]
  ];
}

function mountQuoteModalDom() {
  const win = new Window({ url: 'https://ctv.timestravel.vn/#hub', width: 1280, height: 900 });
  const keys = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'Event', 'CustomEvent', 'requestAnimationFrame'];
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
  setG('requestAnimationFrame', (cb) => setTimeout(cb, 0));

  win.document.body.innerHTML = `
    <dialog id="tt-quote-builder-modal">
      <h2 id="tt-quote-builder-title"></h2>
      <div id="tt-quote-builder-body"></div>
    </dialog>
  `;
  const dlg = win.document.getElementById('tt-quote-builder-modal');
  dlg.showModal = function () { this.open = true; this.setAttribute('open', ''); };
  dlg.close = function () { this.open = false; this.removeAttribute('open'); };

  const cleanup = () => {
    for (const [k, d] of prev.entries()) {
      if (d) Object.defineProperty(globalThis, k, d);
      else delete globalThis[k];
    }
    try { win.close(); } catch (_) {}
  };
  return { win, doc: win.document, dlg, cleanup };
}

// =========================================================================
// #4.1 SILK PATH GRAND SA PA 2026 — Policy filter, Duplex 24-26/12, Min 2N Promo
// =========================================================================

test('v6.8.33 [#4.1 Silk Path Sa Pa]: Parser & PricingEngine filter policy statement headings, price Duplex 24-25/12=5.250k & 25-26/12=5.650k, isolate 2026 vs 2027, and report "Yêu cầu tối thiểu 2 đêm" for 2N promo while keeping Commit 1N', async () => {
  const {
    isPolicyHeadingProgram,
    isNonRoomProgram,
    healHotelProgramsV68,
    resolveRoomRatesForStay,
    resolveBestRoomProgramForStay,
    quoteStay
  } = await import(__pUrl('src', 'PricingEngine.js'));

  // 1. Parser must NOT create fake rate programs from policy heading rows
  const rows = [
    ...makePrelude('SP_SILK PATH GRAND SA PA 5*', '01/01/2026 - 31/12/2027'),
    [makeCell('COMMIT 2026')],
    [makeCell('HẠNG PHÒNG'), makeCell('Ngày thường (24/12/2026)'), makeCell('Cuối tuần T6-T7 (25/12 - 26/12/2026)')],
    [makeCell('Duplex'), makeCell('5.250.000', 5250000), makeCell('5.650.000', 5650000)],
    [makeCell('Chương trình dịch vụ bao gồm và chính sách như HĐ 2026')],
    [makeCell('Chính sách hoàn hủy theo hợp đồng 2026')],
    [makeCell('CHƯƠNG TRÌNH PROMOTION 2026')],
    [makeCell('Điều kiện: Yêu cầu tối thiểu 2 đêm liên tiếp')],
    [makeCell('HẠNG PHÒNG'), makeCell('01/12/2026 - 31/12/2026 · Tối thiểu 2 đêm')],
    [makeCell('Duplex'), makeCell('4.950.000', 4950000)],
    [makeCell('CHƯƠNG TRÌNH PROMOTION 2027')],
    [makeCell('HẠNG PHÒNG'), makeCell('03/01/2027 - 31/03/2027')],
    [makeCell('Duplex'), makeCell('4.800.000', 4800000)]
  ];

  const parsed = LocalParser.parse({
    gid: 1877070104,
    title: 'SP_SILK PATH GRAND SA PA 5*',
    hidden: false,
    rows,
    merges: []
  });

  assert.equal(parsed.programs.length, 3, 'Must parse exactly 3 real rate programs (Commit 2026, Promo 2026, Promo 2027)');
  assert.equal(
    parsed.programs.some(p => /dịch vụ bao gồm|chính sách như HĐ/i.test(p.label)),
    false,
    'Policy heading row MUST NOT create a fake program'
  );
  assert.equal(LocalParser.isPolicyStatementHeading('Chương trình dịch vụ bao gồm và chính sách như HĐ 2026'), true);
  assert.equal(LocalParser.isPolicyStatementHeading('Chính sách chung & hoàn hủy'), true);
  assert.equal(isPolicyHeadingProgram({ title: 'Chương trình dịch vụ bao gồm và chính sách như HĐ 2026' }), true);
  assert.equal(isNonRoomProgram({ title: 'Chính sách áp dụng theo hợp đồng 2026' }), true);

  // 2. PricingEngine runtime filter + exact 2026 Duplex rates + Promo min 2N
  const silkPathDetail = {
    id: 'silk-path-sapa-1877070104',
    gid: '1877070104',
    hotelName: 'SILK PATH GRAND SA PA RESORT & SPA',
    status: 'PUBLISHED',
    stayPeriod: '01/01/2026 - 31/12/2027',
    programs: [
      {
        id: 'fake-policy-heading',
        title: 'Chương trình dịch vụ bao gồm và chính sách như HĐ 2026',
        kind: 'untyped',
        prices: [{ rows: [{ room: 'Duplex', rates: [{ amount: 1200000, colLabel: '01/01/2026 - 31/12/2026' }] }] }]
      },
      {
        id: 'sp-commit-2026',
        title: 'COMMIT 2026',
        kind: 'commit',
        quoteMode: 'verified',
        market: 'domestic',
        segment: 'FIT',
        prices: [{
          rows: [{
            room: 'Duplex',
            occupancy: '2 NL',
            rates: [
              {
                colLabel: 'CN - T5 (01/12/2026 - 31/12/2026)',
                amount: 5250000,
                unit: 'VND/room/night',
                cellStatus: 'PRICE',
                period: { periods: [{ from: '2026-12-01', to: '2026-12-31', conflict: false }], blackouts: [], days: 'weekday', weekdayCodes: [0, 1, 2, 3, 4] }
              },
              {
                colLabel: 'T6 - T7 (01/12/2026 - 31/12/2026)',
                amount: 5650000,
                unit: 'VND/room/night',
                cellStatus: 'PRICE',
                period: { periods: [{ from: '2026-12-01', to: '2026-12-31', conflict: false }], blackouts: [], days: 'weekend', weekdayCodes: [5, 6] }
              }
            ]
          }]
        }]
      },
      {
        id: 'sp-promo-2026-2n',
        title: 'PROMOTION 2026',
        kind: 'promo',
        quoteMode: 'verified',
        market: 'domestic',
        segment: 'FIT',
        conditions: [{ text: 'Yêu cầu tối thiểu 2 đêm liên tiếp.' }],
        prices: [{
          rows: [{
            room: 'Duplex',
            occupancy: '2 NL',
            rates: [{
              colLabel: '01/12/2026 - 31/12/2026 · Tối thiểu 2 đêm',
              amount: 4950000,
              unit: 'VND/room/night',
              cellStatus: 'PRICE',
              stayNightsRule: { kind: 'min', minNights: 2 },
              period: { periods: [{ from: '2026-12-01', to: '2026-12-31', conflict: false }], blackouts: [], days: '', weekdayCodes: [] }
            }]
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
            room: 'Duplex',
            occupancy: '2 NL',
            rates: [{
              colLabel: '03/01 - 31/03/2027',
              amount: 4800000,
              unit: 'VND/room/night',
              cellStatus: 'PRICE',
              period: { periods: [{ from: '2027-01-03', to: '2027-03-31', conflict: false }], blackouts: [], days: '', weekdayCodes: [] }
            }]
          }]
        }]
      }
    ]
  };

  const healed = healHotelProgramsV68(silkPathDetail);
  assert.equal(healed.programs.some(p => p.id === 'fake-policy-heading'), false, 'healHotelProgramsV68 must strip policy heading pseudo-program');

  // 24-25/12/2026 (Thursday) -> Commit 2026 = 5.250.000đ; Promo 2026 blocked with 'Yêu cầu tối thiểu 2 đêm'; Promo 2027 never leaks
  const commit24 = resolveRoomRatesForStay(silkPathDetail.programs[1].prices[0].rows[0].rates, '2026-12-24', '2026-12-25', {
    program: silkPathDetail.programs[1]
  });
  assert.equal(commit24.status, 'EXACT');
  assert.equal(commit24.baseTotalPerRoom, 5250000);

  // 25-26/12/2026 (Friday) -> Commit 2026 = 5.650.000đ
  const commit25 = resolveRoomRatesForStay(silkPathDetail.programs[1].prices[0].rows[0].rates, '2026-12-25', '2026-12-26', {
    program: silkPathDetail.programs[1]
  });
  assert.equal(commit25.status, 'EXACT');
  assert.equal(commit25.baseTotalPerRoom, 5650000);

  // Promo 2026 on 1 night -> MUST NOT confirm 1 night, returns MIN_STAY_NOT_MET + 'Yêu cầu tối thiểu 2 đêm'
  const promo1N = resolveRoomRatesForStay(silkPathDetail.programs[2].prices[0].rows[0].rates, '2026-12-24', '2026-12-25', {
    program: silkPathDetail.programs[2]
  });
  assert.equal(promo1N.status, 'MIN_STAY_NOT_MET');
  assert.equal(promo1N.requiredMinNights, 2);
  assert.equal(promo1N.reason, 'Yêu cầu tối thiểu 2 đêm');
  assert.equal(promo1N.baseTotalPerRoom, 0);

  // resolveBestRoomProgramForStay on 1 night (24-25/12/2026):
  // returns Commit 2026 (5.250.000đ) as eligible option AND surfaces Promo 2026 in ineligiblePrograms with 'Yêu cầu tối thiểu 2 đêm'
  const best1N = resolveBestRoomProgramForStay(silkPathDetail, {
    roomName: 'Duplex',
    fromDate: '2026-12-24',
    toDate: '2026-12-25',
    rooms: 1
  });
  assert.equal(best1N.programTitle, 'COMMIT 2026');
  assert.equal(best1N.stay.baseTotalPerRoom, 5250000);
  assert.equal(best1N.eligiblePrograms.length, 1);
  assert.equal(best1N.eligiblePrograms[0].programTitle, 'COMMIT 2026');
  assert.equal(best1N.ineligiblePrograms.length, 1);
  assert.equal(best1N.ineligiblePrograms[0].programTitle, 'PROMOTION 2026');
  assert.equal(best1N.ineligiblePrograms[0].reason, 'Yêu cầu tối thiểu 2 đêm');

  // Explicit quoteStay on 1 night (24-25/12/2026) -> returns Commit 2026 5.250.000đ, logs MIN_STAY_NOT_MET for Promo 2026, NEVER leaks Promo 2027
  const q1N = quoteStay(silkPathDetail, {
    from: '2026-12-24',
    to: '2026-12-25',
    rooms: 1,
    adults: 2,
    market: 'domestic',
    segment: 'FIT',
    markup: 0
  }, { allowReference: true });
  assert.equal(q1N.ok, true);
  assert.equal(q1N.offers.length, 1);
  assert.equal(q1N.offers[0].programTitle, 'COMMIT 2026');
  assert.equal(q1N.offers[0].customerTotal, 5250000);
  assert.equal(q1N.offers.some(o => /2027/.test(o.programTitle)), false, 'Promotion 2027 must NEVER leak into 2026');
  assert.ok(q1N.issues.some(i => i.code === 'MIN_STAY_NOT_MET' && /Yêu cầu tối thiểu 2 đêm/.test(i.message)));

  // 2 nights (24-26/12/2026) -> Promo 2026 is now eligible (4.950.000 x 2 = 9.900.000đ) alongside Commit 2026 (5.25M + 5.65M = 10.90M)
  const best2N = resolveBestRoomProgramForStay(silkPathDetail, {
    roomName: 'Duplex',
    fromDate: '2026-12-24',
    toDate: '2026-12-26',
    rooms: 1
  });
  assert.equal(best2N.eligiblePrograms.length, 2);
  assert.equal(best2N.eligiblePrograms[0].programTitle, 'PROMOTION 2026');
  assert.equal(best2N.eligiblePrograms[0].stay.baseTotalPerRoom, 9900000);
  assert.equal(best2N.eligiblePrograms[1].programTitle, 'COMMIT 2026');
  assert.equal(best2N.eligiblePrograms[1].stay.baseTotalPerRoom, 10900000);
});

// =========================================================================
// #4.2 GALA DINNER NOTE-ONLY VS NON-GALA MANDATORY SURCHARGE (2-WAY REGRESSION)
// =========================================================================

test('v6.8.33 [#4.2 Gala Note-Only]: Radisson Blu 24/12 & 31/12 -> room 4.190.000đ + galaNotes[] (0 lock on 4 buttons), FB includedInPackage=true, missing child Gala age never locks, while non-Gala holiday surcharge stays locked', async (t) => {
  const dom = mountQuoteModalDom();
  t.after(dom.cleanup);

  const {
    isGalaMealSurcharge,
    evaluateStaySurcharges
  } = await import(__pUrl('src', 'PricingEngine.js'));
  const {
    buildClientQuoteModel,
    renderClientQuoteText,
    buildFbPostText,
    openClientQuoteModal
  } = await import(__pUrl('src', 'views', 'CtvTools.js'));

  // 1. Two-part Gala classifier prevents misclassifying room holiday surcharges as Gala
  assert.equal(isGalaMealSurcharge('1. Bữa tối Giáng Sinh (24.12.2026)'), true);
  assert.equal(isGalaMealSurcharge('Gala Dinner 31/12/2026: 3.300.000đ/NL'), true);
  assert.equal(isGalaMealSurcharge('Phụ thu phòng đêm Giáng Sinh 24/12: 1.000.000đ/phòng/đêm'), false);
  assert.equal(isGalaMealSurcharge('Phụ thu Lễ Giao Thừa 31/12: 800.000đ/villa/đêm', 'VND/villa/night'), false);

  const radissonDetail = {
    id: 'radisson-pq-959729455',
    gid: '959729455',
    hotelName: 'RADISSON BLU RESORT PHÚ QUỐC 5 SAO',
    province: 'Phú Quốc',
    stars: 5,
    status: 'PUBLISHED',
    programs: [{
      id: 'p-commit-2627',
      title: 'COMMIT 2026 - 2027',
      kind: 'commit',
      surchargeNetVerifiedAsCtv: false, // Even with unverified Net on Gala, Gala is NOTE-ONLY and must NOT lock quote buttons!
      prices: [{
        rows: [{
          room: 'Deluxe',
          occupancy: '2 NL + 2 TE',
          rates: [{
            amount: 4190000,
            unit: 'VND/room/night',
            cellStatus: 'PRICE',
            colLabel: '23.12.26 - 04.01.27',
            period: { periods: [{ from: '2026-12-23', to: '2027-01-04', conflict: false }], blackouts: [], weekdayCodes: [] }
          }]
        }]
      }],
      surcharges: [
        '***BỮA ĂN BẮT BUỘC GIAI ĐOẠN LỄ TẾT:',
        '1. Bữa tối Giáng Sinh (24.12.2026):',
        '- VND 2,650,000 Net/người lớn - Bao gồm đồ uống phục vụ không giới hạn',
        '- Tính phí 50% cho trẻ từ 6 – 8 tuổi',
        '- Miễn phí cho trẻ từ 0-5 tuổi',
        '2. Bữa tối Giao Thừa (31.12.2026):',
        '- VND 3,300,000 Net/người lớn',
        '- Tính phí 50% cho trẻ từ 6 – 11 tuổi',
        '- Miễn phí cho trẻ từ 0 – 5 tuổi'
      ],
      includes: ['Ăn sáng buffet hàng ngày']
    }]
  };

  // 2. Radisson Blu 24-25/12 Deluxe 2 NL -> Room total 4.190.000đ, Gala in galaNotes[] = 2.650.000đ/NL (5.300.000đ/2NL), 4 buttons UNLOCKED
  openClientQuoteModal({
    hotel: radissonDetail,
    detail: radissonDetail,
    initial: { fromDate: '2026-12-24', toDate: '2026-12-25', rooms: 1, adults: 2, children: 0 }
  });

  const copyBtn = dom.doc.querySelector('[data-tt-copy-quote-zalo="1"]');
  const pdfBtn = dom.doc.querySelector('[data-tt-export-quote-pdf="1"]');
  const shareBtn = dom.doc.querySelector('[data-tt-share-quote-link="1"]');
  const confirmBtn = dom.doc.querySelector('[data-tt-confirm-booking-sales="1"]');
  const banner = dom.doc.querySelector('[data-tt-surcharge-lock-banner="1"]');
  const preview = dom.doc.querySelector('[data-tt-quote-preview-area="1"]');

  assert.equal(copyBtn.disabled, false, 'Gala note-only must NOT lock Copy button');
  assert.equal(pdfBtn.disabled, false, 'Gala note-only must NOT lock PDF button');
  assert.equal(shareBtn.disabled, false, 'Gala note-only must NOT lock Share link button');
  assert.equal(confirmBtn.disabled, false, 'Gala note-only must NOT lock Confirm booking button');
  assert.equal(banner.hidden, true, 'Surcharge lock banner must stay hidden for Gala-only stay');
  assert.match(preview.value, /Tổng tiền trọn gói:\s*4\.190\.000đ/);
  assert.match(preview.value, /Lưu ý bữa tối Gala \(chưa cộng vào tổng\):/);
  assert.match(preview.value, /2\.650\.000đ\/NL/);
  assert.match(preview.value, /5\.300\.000đ\/2NL/);

  // 3. Radisson Blu 31/12 -> 3.300.000đ/NL in galaNotes[]
  const sur31 = evaluateStaySurcharges({
    program: radissonDetail.programs[0],
    detail: radissonDetail,
    roomName: 'Deluxe',
    fromDate: '2026-12-31',
    toDate: '2027-01-01',
    rooms: 1,
    adults: 2,
    children: 2,
    rawChildAges: [] // Missing child ages on Gala must NEVER push CHILD_GALA_AGE_REQUIRED to unconfirmedMandatoryItems!
  });
  assert.equal(sur31.mandatoryTotal, 0);
  assert.equal(sur31.blockQuoteActions, false);
  assert.equal(sur31.unconfirmedMandatoryItems.length, 0);
  assert.equal(sur31.galaNotes.length, 1);
  assert.equal(sur31.galaNotes[0].adultAmount, 3300000);
  assert.equal(sur31.galaNotes[0].adultTotalForStay, 6600000);
  assert.match(sur31.galaNotes[0].childPolicySummary, /tuổi/i);

  // 4. Full Board (FB) package -> includedInPackage = true, noteText explains dinner already included
  const fbProgram = {
    id: 'p-fb-2026',
    title: 'GÓI FULL BOARD (FB) 2026',
    kind: 'package',
    includes: ['Đã bao gồm ăn 3 bữa (sáng, trưa, tối) hàng ngày'],
    surcharges: [
      '1. Bữa tối Giáng Sinh (24.12.2026):',
      '- VND 2,650,000 Net/người lớn'
    ],
    mandatoryFees: [
      { label: 'Bữa tối Gala Giáng Sinh', dates: ['2026-12-24'], amount: 2650000, unit: 'VND/adult/night' }
    ]
  };
  const surFb = evaluateStaySurcharges({
    program: fbProgram,
    fromDate: '2026-12-24',
    toDate: '2026-12-25',
    rooms: 1,
    adults: 2
  });
  assert.equal(surFb.mandatoryTotal, 0);
  assert.equal(surFb.blockQuoteActions, false);
  assert.ok(surFb.galaNotes.length >= 1);
  assert.equal(surFb.galaNotes[0].includedInPackage, true);
  assert.equal(surFb.galaNotes[0].adultTotalForStay, 0);
  assert.match(surFb.galaNotes[0].noteText, /đã bao gồm bữa tối/i);

  // 5. FB post text surfaces Gala note cleanly
  const fbText = buildFbPostText({ hotel: radissonDetail, detail: radissonDetail, templateId: 'deal' });
  assert.match(fbText, /Lưu ý bữa tối Gala/);

  // 6. Combined stay: Non-Gala mandatory room holiday surcharge (500k) + Gala Dinner (2.65M/NL)
  // Room holiday surcharge IS added to mandatoryTotal (500k), Gala is ONLY in galaNotes[]!
  const mixedProgram = {
    id: 'p-mixed',
    title: 'HỢP ĐỒNG 2026',
    kind: 'contract',
    prices: [{
      rows: [{
        room: 'Deluxe',
        occupancy: '2 NL',
        rates: [{
          amount: 3000000,
          unit: 'VND/room/night',
          cellStatus: 'PRICE',
          period: { periods: [{ from: '2026-12-01', to: '2026-12-31', conflict: false }], blackouts: [], weekdayCodes: [] }
        }]
      }]
    }],
    surcharges: [
      'Phụ thu phòng đêm Giáng Sinh 24/12/2026: 500.000 VNĐ/phòng/đêm',
      'Bữa tối Gala Giáng Sinh 24/12/2026 (Bắt buộc): 2.650.000 VNĐ/người lớn'
    ]
  };
  const mixedModel = buildClientQuoteModel({
    hotel: { hotelName: 'MIXED RESORT 5*', stars: 5 },
    detail: { programs: [mixedProgram] },
    roomName: 'Deluxe',
    programTitle: mixedProgram.title,
    fromDate: '2026-12-24',
    toDate: '2026-12-25',
    rooms: 1,
    adults: 2,
    roomTotal: 3000000,
    roomPerNight: 3000000,
    rateStatus: 'EXACT'
  });
  assert.equal(mixedModel.vm.mandatorySurchargeTotal, 500000, 'Non-Gala holiday room surcharge MUST still be added');
  assert.equal(mixedModel.vm.grandTotal, 3500000, 'Grand total = room 3M + room holiday 500k (NOT Gala)');
  assert.equal(mixedModel.vm.galaNotes.length, 1);
  const mixedTxt = renderClientQuoteText(mixedModel);
  assert.match(mixedTxt, /3\.500\.000/);
  assert.match(mixedTxt, /Lưu ý bữa tối Gala/);
});

// =========================================================================
// #6 FOUR POINTS BY SHERATON ĐÀ NẴNG COMMIT 2027 — 2 Markets & Hidden Tab gid=1806463916
// =========================================================================

test('v6.8.33 [#6 Four Points Da Nang Commit 2027]: Separates Domestic (2.15M -> 6.45M/3N) & Other Markets/Inbound (2.25M -> 6.75M/3N) for 19-22/02/2027 with 0 false CONFLICT and drops hidden tab gid=1806463916', async (t) => {
  const dom = mountQuoteModalDom();
  t.after(dom.cleanup);

  const {
    annotateProgramMarketLabels,
    expandMixedMarketRoomRows,
    resolveBestRoomProgramForStay,
    buildPricingOptionIdentityKey,
    isIgnoredHiddenHotelTab,
    healHotelProgramsV68,
    quoteStay
  } = await import(__pUrl('src', 'PricingEngine.js'));
  const { openClientQuoteModal } = await import(__pUrl('src', 'views', 'CtvTools.js'));
  const {
    normalizeIndexItemsWithEffectiveWindows,
    isIgnoredHiddenHotelItem
  } = await import(__pUrl('functions', 'api', 'catalog-edge.js'));

  // 1. Parser tags market columns cleanly
  const fpRows = [
    ...makePrelude('DN_FOUR POINTS BY SHERATON ĐÀ NẴNG 5*', '01/01/2027 - 31/12/2027'),
    [makeCell('COMMIT 2027')],
    [makeCell('HẠNG PHÒNG'), makeCell('01/01/2027 - 31/03/2027 · Khách Nội địa'), makeCell('01/01/2027 - 31/03/2027 · Các thị trường khác')],
    [makeCell('Superior City View'), makeCell('2.150.000', 2150000), makeCell('2.250.000', 2250000)]
  ];
  const parsedFp = LocalParser.parse({
    gid: 1026729019,
    title: 'DN_FOUR POINTS BY SHERATON ĐÀ NẴNG 5*',
    hidden: false,
    rows: fpRows,
    merges: []
  });
  assert.equal(parsedFp.programs[0].prices[0].columns[1].market, 'domestic');
  assert.equal(parsedFp.programs[0].prices[0].columns[2].market, 'inbound');

  // 2. Hidden legacy tab gid=1806463916 is rejected by Parser, PricingEngine, AND catalog-edge
  assert.throws(() => LocalParser.parse({ gid: 1806463916, title: 'OLD FOUR POINTS', hidden: true, rows: fpRows }), /ẩn/);
  assert.equal(isIgnoredHiddenHotelTab({ gid: '1806463916', hotelName: 'Four Points Old' }), true);
  assert.equal(isIgnoredHiddenHotelItem({ id: 'four-points-1806463916', gid: '1806463916', hotelName: 'Four Points Old' }), true);

  const filteredIndex = normalizeIndexItemsWithEffectiveWindows([
    { id: 'four-points-1806463916', gid: '1806463916', hotelName: 'Four Points Old Hidden', minPrice: 1800000 },
    { id: 'four-points-1026729019', gid: '1026729019', hotelName: 'Four Points by Sheraton Đà Nẵng', minPrice: 2150000 }
  ], '2026-12-24');
  assert.equal(filteredIndex.length, 1);
  assert.equal(filteredIndex[0].gid, '1026729019');

  const healedOldTab = healHotelProgramsV68({
    id: 'four-points-1806463916',
    gid: '1806463916',
    hotelName: 'Four Points Old',
    programs: [{ id: 'old', title: 'COMMIT 2026', prices: [] }]
  });
  assert.equal(healedOldTab.programs.length, 0);

  // 3. Single room row containing BOTH Nội địa (2.15M) and Các thị trường khác/Inbound (2.25M) + booking window condition
  const fourPointsDetail = {
    id: 'four-points-1026729019',
    gid: '1026729019',
    hotelName: 'FOUR POINTS BY SHERATON ĐÀ NẴNG',
    province: 'Đà Nẵng',
    stars: 5,
    status: 'PUBLISHED',
    stayPeriod: '01/01/2027 - 31/12/2027',
    programs: [{
      id: 'fp-commit-2027',
      title: 'COMMIT 2027',
      kind: 'commit',
      quoteMode: 'verified',
      segment: 'FIT',
      prices: [{
        rows: [{
          room: 'Superior City View',
          occupancy: '2 NL',
          rates: [
            {
              colLabel: '19/02/2027 - 28/02/2027 · Nội địa · Đặt trước 30 ngày',
              amount: 2150000,
              unit: 'VND/room/night',
              cellStatus: 'PRICE',
              period: { periods: [{ from: '2027-02-19', to: '2027-02-28', conflict: false }], blackouts: [], days: '', weekdayCodes: [] }
            },
            {
              colLabel: '19/02/2027 - 28/02/2027 · Nội địa · Đặt trong vòng 30 ngày trước check-in',
              amount: 2350000,
              unit: 'VND/room/night',
              cellStatus: 'PRICE',
              period: { periods: [{ from: '2027-02-19', to: '2027-02-28', conflict: false }], blackouts: [], days: '', weekdayCodes: [] }
            },
            {
              colLabel: '19/02/2027 - 28/02/2027 · Các thị trường khác · Đặt trước 30 ngày',
              amount: 2250000,
              unit: 'VND/room/night',
              cellStatus: 'PRICE',
              period: { periods: [{ from: '2027-02-19', to: '2027-02-28', conflict: false }], blackouts: [], days: '', weekdayCodes: [] }
            },
            {
              colLabel: '19/02/2027 - 28/02/2027 · Các thị trường khác · Đặt trong vòng 30 ngày trước check-in',
              amount: 2450000,
              unit: 'VND/room/night',
              cellStatus: 'PRICE',
              period: { periods: [{ from: '2027-02-19', to: '2027-02-28', conflict: false }], blackouts: [], days: '', weekdayCodes: [] }
            }
          ]
        }]
      }]
    }]
  };

  // Distinct identity keys by (program + room + marketSegment + bookingWindowCondition)
  const kDom = buildPricingOptionIdentityKey({ programId: 'fp-commit-2027', roomName: 'Superior City View', marketSegment: 'domestic', bookingWindowCondition: 'd:30..' });
  const kInb = buildPricingOptionIdentityKey({ programId: 'fp-commit-2027', roomName: 'Superior City View', marketSegment: 'inbound', bookingWindowCondition: 'd:30..' });
  assert.notEqual(kDom, kInb);

  const expanded = expandMixedMarketRoomRows(fourPointsDetail.programs[0].prices[0].rows, { program: fourPointsDetail.programs[0] });
  assert.equal(expanded.length, 2, 'Mixed market row must split cleanly into Nội địa & Các thị trường khác / Inbound');
  assert.equal(expanded[0].market, 'domestic');
  assert.equal(expanded[0].marketLabel, 'Nội địa');
  assert.equal(expanded[1].market, 'inbound');
  assert.match(expanded[1].marketLabel, /Các thị trường khác|Inbound/);

  const annotated = annotateProgramMarketLabels(fourPointsDetail);
  assert.equal(annotated.programs[0].prices[0].rows.length, 2);

  // 19-22/02/2027 (3 nights), booked on 2026-12-24 (>30 days lead):
  // MUST return BOTH Domestic (6.450.000đ) AND Other Markets/Inbound (6.750.000đ) with ZERO CONFLICT!
  const bestRes = resolveBestRoomProgramForStay(fourPointsDetail, {
    roomName: 'Superior City View',
    fromDate: '2027-02-19',
    toDate: '2027-02-22',
    rooms: 1,
    bookingDateIso: '2026-12-24'
  });
  assert.equal(bestRes.eligiblePrograms.length, 2, 'Both Nội địa and Các thị trường khác / Inbound must be returned');
  const domOpt = bestRes.eligiblePrograms.find(x => x.market === 'domestic');
  const inbOpt = bestRes.eligiblePrograms.find(x => x.market === 'inbound');
  assert.ok(domOpt && inbOpt);
  assert.equal(domOpt.stay.status, 'EXACT');
  assert.equal(domOpt.stay.baseTotalPerRoom, 6450000);
  assert.equal(inbOpt.stay.status, 'EXACT');
  assert.equal(inbOpt.stay.baseTotalPerRoom, 6750000);

  // Verify quoteStay strictly respects requested market without picking cheapest wrong market
  const qInb = quoteStay(fourPointsDetail, {
    from: '2027-02-19',
    to: '2027-02-22',
    rooms: 1,
    adults: 2,
    market: 'inbound',
    segment: 'FIT',
    markup: 0,
    bookingDateIso: '2026-12-24'
  }, { allowReference: true });
  assert.equal(qInb.ok, true);
  assert.equal(qInb.offers[0].customerTotal, 6750000, 'Inbound quote MUST return 6.750.000đ, NEVER Domestic 6.450.000đ');

  const qDom = quoteStay(fourPointsDetail, {
    from: '2027-02-19',
    to: '2027-02-22',
    rooms: 1,
    adults: 2,
    market: 'domestic',
    segment: 'FIT',
    markup: 0,
    bookingDateIso: '2026-12-24'
  }, { allowReference: true });
  assert.equal(qDom.ok, true);
  assert.equal(qDom.offers[0].customerTotal, 6450000);

  // DOM check: openClientQuoteModal displays BOTH market options with explicit market labels and NO "Mâu thuẫn giá"
  openClientQuoteModal({
    hotel: fourPointsDetail,
    detail: fourPointsDetail,
    initial: { fromDate: '2027-02-19', toDate: '2027-02-22', bookingDateIso: '2026-12-24', rooms: 1, adults: 2 }
  });
  const opts = [...dom.doc.querySelectorAll('#tt-quote-builder-body select option')];
  assert.equal(opts.length, 2, 'CtvTools modal must display both Nội địa and Các thị trường khác / Inbound options');
  assert.equal(opts.some(o => /Mâu thuẫn giá/i.test(o.textContent)), false, 'Must NEVER report false Mâu thuẫn giá');
  assert.ok(opts.some(o => o.textContent.includes('[Nội địa]') && o.textContent.includes('2.150.000')));
  assert.ok(opts.some(o => /Các thị trường khác|Inbound/.test(o.textContent) && o.textContent.includes('2.250.000')));
});

// =========================================================================
// #13.2 VOCO BÀ NÀ & TMS 2026 vs 2027 PERIOD ISOLATION
// =========================================================================

test('v6.8.33 [#13.2 VOCO Ma Belle / Bà Nà & TMS 2026 vs 2027]: Strictly separates 2026 and 2027 rate periods without cross-year bleed', async () => {
  const { resolveRoomRatesForStay, resolveBestRoomProgramForStay, quoteStay } = await import(__pUrl('src', 'PricingEngine.js'));

  const vocoDetail = {
    id: 'voco-bana-2026-2027',
    gid: '777111222',
    hotelName: 'VOCO BÀ NÀ / MA BELLE ĐÀ NẴNG 5*',
    status: 'PUBLISHED',
    stayPeriod: '01/01/2026 - 31/12/2027',
    programs: [
      {
        id: 'voco-2026',
        title: 'HỢP ĐỒNG 2026',
        kind: 'contract',
        quoteMode: 'verified',
        market: 'domestic',
        segment: 'FIT',
        prices: [{
          rows: [{
            room: 'Deluxe King',
            occupancy: '2 NL',
            rates: [{
              colLabel: 'Mùa thường 01/01 - 31/12/2026',
              amount: 2100000,
              unit: 'VND/room/night',
              cellStatus: 'PRICE',
              period: { periods: [{ from: '2026-01-01', to: '2026-12-31', conflict: false }], blackouts: [], weekdayCodes: [] }
            }]
          }]
        }]
      },
      {
        id: 'voco-2027',
        title: 'HỢP ĐỒNG 2027',
        kind: 'contract',
        quoteMode: 'verified',
        market: 'domestic',
        segment: 'FIT',
        prices: [{
          rows: [{
            room: 'Deluxe King',
            occupancy: '2 NL',
            rates: [{
              colLabel: 'Mùa thường 01/01 - 31/12/2027',
              amount: 2350000,
              unit: 'VND/room/night',
              cellStatus: 'PRICE',
              period: { periods: [{ from: '2027-01-01', to: '2027-12-31', conflict: false }], blackouts: [], weekdayCodes: [] }
            }]
          }]
        }]
      }
    ]
  };

  const tmsDetail = {
    id: 'tms-danang-2026-2027',
    gid: '888222333',
    hotelName: 'TMS HOTEL DA NANG BEACH 5*',
    status: 'PUBLISHED',
    stayPeriod: '01/01/2026 - 31/12/2027',
    programs: [
      {
        id: 'tms-commit-2026',
        title: 'COMMIT 2026',
        kind: 'commit',
        quoteMode: 'verified',
        market: 'domestic',
        segment: 'FIT',
        prices: [{
          rows: [{
            room: 'Premier Suite City View',
            occupancy: '2 NL',
            rates: [{
              colLabel: 'Giá 2026',
              amount: 1650000,
              unit: 'VND/room/night',
              cellStatus: 'PRICE',
              period: { periods: [], blackouts: [], weekdayCodes: [] }
            }]
          }]
        }]
      },
      {
        id: 'tms-commit-2027',
        title: 'COMMIT 2027',
        kind: 'commit',
        quoteMode: 'verified',
        market: 'domestic',
        segment: 'FIT',
        prices: [{
          rows: [{
            room: 'Premier Suite City View',
            occupancy: '2 NL',
            rates: [{
              colLabel: 'Giá 2027',
              amount: 1850000,
              unit: 'VND/room/night',
              cellStatus: 'PRICE',
              period: { periods: [], blackouts: [], weekdayCodes: [] }
            }]
          }]
        }]
      }
    ]
  };

  // VOCO 2026 stay -> strictly 2026 rate (2.100.000đ)
  const voco26 = resolveBestRoomProgramForStay(vocoDetail, { roomName: 'Deluxe King', fromDate: '2026-12-20', toDate: '2026-12-22' });
  assert.equal(voco26.programTitle, 'HỢP ĐỒNG 2026');
  assert.equal(voco26.stay.baseTotalPerRoom, 4200000);
  assert.equal(voco26.eligiblePrograms.length, 1);

  // VOCO 2027 stay -> strictly 2027 rate (2.350.000đ)
  const voco27 = resolveBestRoomProgramForStay(vocoDetail, { roomName: 'Deluxe King', fromDate: '2027-01-10', toDate: '2027-01-12' });
  assert.equal(voco27.programTitle, 'HỢP ĐỒNG 2027');
  assert.equal(voco27.stay.baseTotalPerRoom, 4700000);
  assert.equal(voco27.eligiblePrograms.length, 1);

  // TMS 2026 vs 2027 with open period: strict year fence guarantees 0 bleed across years
  const tms26 = resolveRoomRatesForStay(tmsDetail.programs[0].prices[0].rows[0].rates, '2026-12-28', '2026-12-30', {
    program: tmsDetail.programs[0],
    stayPeriod: tmsDetail.stayPeriod
  });
  assert.equal(tms26.status, 'EXACT');
  assert.equal(tms26.baseTotalPerRoom, 3300000);

  const tms26On2027 = resolveRoomRatesForStay(tmsDetail.programs[0].prices[0].rows[0].rates, '2027-01-05', '2027-01-07', {
    program: tmsDetail.programs[0],
    stayPeriod: tmsDetail.stayPeriod
  });
  assert.equal(tms26On2027.status, 'NO_RATE_FOR_DATES', 'TMS COMMIT 2026 must NEVER bleed into 2027');

  const tmsQ27 = quoteStay(tmsDetail, {
    from: '2027-01-05',
    to: '2027-01-07',
    rooms: 1,
    adults: 2,
    market: 'domestic',
    segment: 'FIT',
    markup: 0
  }, { allowReference: true });
  assert.equal(tmsQ27.ok, true);
  assert.equal(tmsQ27.offers.length, 1);
  assert.equal(tmsQ27.offers[0].programTitle, 'COMMIT 2027');
  assert.equal(tmsQ27.offers[0].customerTotal, 3700000);

  // Cross-year stay (31/12/2026 -> 02/01/2027) must NOT illegally pull 2026 rate into 2027 night
  const tmsCross = resolveRoomRatesForStay(tmsDetail.programs[0].prices[0].rows[0].rates, '2026-12-31', '2027-01-02', {
    program: tmsDetail.programs[0],
    stayPeriod: tmsDetail.stayPeriod
  });
  assert.equal(tmsCross.status, 'PARTIAL');
  assert.deepEqual(tmsCross.missingDates, ['2027-01-01']);
});

// =========================================================================
// HYGIENE: Zero Unicode Emoji in owned files
// =========================================================================

test('v6.8.33 [Hygiene]: Zero Unicode emoji across all w1-pricing-hotels owned files', () => {
  const emojiRx = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  for (const rel of [
    ['src', 'Parser.js'],
    ['src', 'PricingEngine.js'],
    ['src', 'views', 'CtvTools.js'],
    ['functions', 'api', 'catalog-edge.js'],
    ['tests', 'v6828_pricing_tickets.test.cjs'],
    ['tests', 'v6833_pricing_gala_hotels.test.cjs']
  ]) {
    const src = fs.readFileSync(__pRepo(...rel), 'utf8');
    assert.equal(emojiRx.test(src), false, `Forbidden Unicode emoji found in ${rel.join('/')}`);
  }
});
