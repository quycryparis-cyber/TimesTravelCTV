'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo: __pRepo, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');

const { Window } = __pHappyDom();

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

test('v6.8.28 [#18 P0-1]: cleanSurchargeInternal & stripDateTokensFromSurchargeText never extract 12.202đ from (24.12.2026) and strip Net safely', async () => {
  const {
    cleanSurchargeInternal,
    stripDateTokensFromSurchargeText
  } = await import(__pUrl('src', 'PricingEngine.js'));

  // 1. cleanSurchargeInternal keeps line with Net token, sets hasNetToken=true, strips Net from display text
  const c1 = cleanSurchargeInternal('- VND 2,650,000 Net/người lớn - Bao gồm đồ uống phục vụ không giới hạn');
  assert.equal(c1.blocked, false);
  assert.equal(c1.hasNetToken, true);
  assert.equal(c1.isTaxInclusiveNetFormat, true);
  assert.equal(/\bnett?\b/i.test(c1.text), false, 'Display text must NEVER expose Net/Nett');
  assert.match(c1.text, /2,650,000\/người lớn/);

  // Genuine internal/cost lines stay blocked
  const cBlocked = cleanSurchargeInternal('Giá vốn nội bộ 1.200.000 Net · Tourkit 887766');
  assert.equal(cBlocked.blocked, true);
  assert.equal(cBlocked.text, '');

  // Unverified cost-style NET phrase is flagged hasCostNetPhrase=true
  const cCostNet = cleanSurchargeInternal('Gala Dinner 24.12.2026: Giá NET 2.650.000/người lớn');
  assert.equal(cCostNet.blocked, false);
  assert.equal(cCostNet.hasNetToken, true);
  assert.equal(cCostNet.hasCostNetPhrase, true);
  assert.equal(cCostNet.isTaxInclusiveNetFormat, false);

  // 2. stripDateTokensFromSurchargeText strips all date tokens before money scanning
  const strippedHeader = stripDateTokensFromSurchargeText('1. Bữa tối Giáng Sinh (24.12.2026):');
  assert.equal(strippedHeader.includes('24.12.2026'), false);
  assert.equal(strippedHeader.includes('12.202'), false);
  assert.equal(/\d{1,3}[.,]\d{3}/.test(strippedHeader), false, 'Date (24.12.2026) must NEVER match money regex');

  const strippedSlash = stripDateTokensFromSurchargeText('Gala 31/12/2026 và 24-12-2026: VND 2,650,000/người lớn');
  assert.equal(strippedSlash.includes('31/12/2026'), false);
  assert.equal(strippedSlash.includes('24-12-2026'), false);
  assert.match(strippedSlash, /2,650,000/);
});

test('v6.8.28 [#18 P0-2] + v6.8.33 [#4.2]: Radisson Blu Phu Quoc multi-line Gala 24-25/12/2026 Deluxe 45m2 = 4.190.000đ room total + galaNotes[] NOTE-ONLY (no 12.202đ, check-out 24/12 = 0 Gala)', async () => {
  // Updated per The 20 #4.2: Gala Dinner Le/Tet chi ghi chu, khong cong tong
  const {
    evaluateStaySurcharges,
    buildPublicQuoteViewModel
  } = await import(__pUrl('src', 'PricingEngine.js'));
  const { buildClientQuoteModel, renderClientQuoteText } = await import(__pUrl('src', 'views', 'CtvTools.js'));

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
      prices: [{
        rows: [{
          room: 'Deluxe 45m2',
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
  const prog = radissonDetail.programs[0];

  // Case A: 24-25/12/2026, Deluxe 45m2, 1 phòng, 2 NL -> Room total = 4.190.000đ, Gala moved to galaNotes[] (2.650.000đ/NL, 5.300.000đ/2NL)
  const sur24 = evaluateStaySurcharges({
    program: prog,
    detail: radissonDetail,
    roomName: 'Deluxe 45m2',
    fromDate: '2026-12-24',
    toDate: '2026-12-25',
    rooms: 1,
    adults: 2,
    children: 0
  });
  assert.equal(sur24.status, 'NONE');
  assert.equal(sur24.hasUnconfirmedMandatorySurcharge, false);
  assert.equal(sur24.blockQuoteActions, false);
  assert.equal(sur24.mandatoryTotal, 0);
  assert.equal(sur24.galaNotes.length, 1);
  assert.deepEqual(sur24.galaNotes[0].dates, ['2026-12-24']);
  assert.equal(sur24.galaNotes[0].adultAmount, 2650000);
  assert.equal(sur24.galaNotes[0].adultsCount, 2);
  assert.equal(sur24.galaNotes[0].adultTotalForStay, 5300000);
  assert.equal(sur24.galaNotes[0].includedInPackage, false);

  const { vm, policies } = buildClientQuoteModel({
    hotel: radissonDetail,
    detail: radissonDetail,
    roomName: 'Deluxe 45m2',
    programTitle: prog.title,
    programId: prog.id,
    programKind: prog.kind,
    fromDate: '2026-12-24',
    toDate: '2026-12-25',
    rooms: 1,
    adults: 2,
    children: 0,
    roomTotal: 4190000,
    roomPerNight: 4190000,
    rateStatus: 'EXACT'
  });
  assert.equal(vm.hasUnconfirmedMandatorySurcharge, false);
  assert.equal(vm.mandatorySurchargeTotal, 0);
  assert.equal(vm.grandTotal, 4190000);
  assert.equal(vm.galaNotes.length, 1);
  const text = renderClientQuoteText({ vm, policies, hotel: radissonDetail, detail: radissonDetail });
  assert.equal(/12\.202\s*(?:đ|₫|vnd|vnđ)/i.test(text), false, 'Quote must NEVER contain corrupted 12.202đ');
  assert.equal(/24\.404\s*(?:đ|₫|vnd|vnđ)/i.test(text), false, 'Quote must NEVER contain 2x 12.202 = 24.404đ');
  assert.equal(/\bnett?\b/i.test(text), false, 'Public quote must NEVER leak Net/Nett');
  assert.match(text, /4\.190\.000/);
  assert.match(text, /Lưu ý bữa tối Gala/);
  assert.match(text, /2\.650\.000/);
  assert.match(text, /5\.300\.000/);

  // Case B: Check-out on 24/12 (23-24/12/2026) -> NO Christmas Gala charged or noted!
  const surCheckout24 = evaluateStaySurcharges({
    program: prog,
    detail: radissonDetail,
    roomName: 'Deluxe 45m2',
    fromDate: '2026-12-23',
    toDate: '2026-12-24',
    rooms: 1,
    adults: 2,
    children: 0
  });
  assert.equal(surCheckout24.status, 'NONE');
  assert.equal(surCheckout24.mandatoryTotal, 0);
  assert.equal(surCheckout24.galaNotes.length, 0);

  // Case C: Multi-night (23-26/12/2026 = 3 nights, crossing 24/12 once), 2 rooms, 4 NL + 2 TE (5t free, 7t 50%)
  const surMulti = evaluateStaySurcharges({
    program: prog,
    detail: radissonDetail,
    roomName: 'Deluxe 45m2',
    fromDate: '2026-12-23',
    toDate: '2026-12-26',
    rooms: 2,
    adults: 4,
    children: 2,
    rawChildAges: [5, 7]
  });
  assert.equal(surMulti.mandatoryTotal, 0);
  assert.equal(surMulti.blockQuoteActions, false);
  assert.equal(surMulti.galaNotes.length, 1);
  assert.deepEqual(surMulti.galaNotes[0].dates, ['2026-12-24']);
  assert.equal(surMulti.galaNotes[0].adultTotalForStay, 4 * 2650000);
  assert.match(surMulti.galaNotes[0].childPolicySummary, /50%|miễn phí/i);

  // Case D: 31/12 Gala -> galaNotes[] shows 3.300.000đ/NL, mandatoryTotal = 0
  const surNye = evaluateStaySurcharges({
    program: prog,
    detail: radissonDetail,
    roomName: 'Deluxe 45m2',
    fromDate: '2026-12-30',
    toDate: '2027-01-02',
    rooms: 2,
    adults: 4,
    children: 2,
    rawChildAges: [5, 10]
  });
  assert.equal(surNye.mandatoryTotal, 0);
  assert.equal(surNye.galaNotes.length, 1);
  assert.equal(surNye.galaNotes[0].adultAmount, 3300000);
  assert.equal(surNye.galaNotes[0].adultTotalForStay, 4 * 3300000);

  // Case E: 24/12 Gala with 10t child -> room grandTotal does NOT include Gala; galaNotes[] records policy cleanly
  const vmAdultChild = buildPublicQuoteViewModel({
    hotelName: radissonDetail.hotelName,
    roomName: 'Deluxe 45m2',
    program: prog,
    detail: radissonDetail,
    fromDate: '2026-12-24',
    toDate: '2026-12-25',
    rooms: 1,
    adults: 2,
    declaredChildren: 1,
    rawChildAges: [10],
    rateStatus: 'EXACT',
    roomTotal: 4190000,
    roomPerNight: 4190000
  });
  assert.equal(vmAdultChild.mandatorySurchargeTotal, 0);
  assert.equal(vmAdultChild.galaNotes.length, 1);
  assert.equal(vmAdultChild.blockQuoteActions, false);
});

test('v6.8.28 [#18 P0-3] + v6.8.33 [#4.2]: Unverified NET / missing non-Gala mandatory holiday surcharge locks ALL 4 quote buttons in CtvTools and displays "Cần Sales kiểm phụ thu"', async (t) => {
  // Updated per The 20 #4.2: Gala Dinner Le/Tet chi ghi chu, khong cong tong; non-Gala mandatory holiday surcharges still lock all 4 quote buttons
  const dom = mountQuoteModalDom();
  t.after(dom.cleanup);

  const { evaluateStaySurcharges } = await import(__pUrl('src', 'PricingEngine.js'));
  const { openClientQuoteModal } = await import(__pUrl('src', 'views', 'CtvTools.js'));

  const unverifiedDetail = {
    id: 'hotel-unverified-holiday-surcharge',
    hotelName: 'RESORT TEST UNVERIFIED HOLIDAY SURCHARGE 5*',
    province: 'Phú Quốc',
    stars: 5,
    status: 'PUBLISHED',
    programs: [{
      id: 'p1',
      title: 'HỢP ĐỒNG 2026',
      kind: 'contract',
      surchargeNetVerifiedAsCtv: false,
      prices: [{
        rows: [{
          room: 'Deluxe Ocean',
          occupancy: '2 NL',
          rates: [{
            amount: 3500000,
            unit: 'VND/room/night',
            cellStatus: 'PRICE',
            colLabel: '01/12/2026 - 31/12/2026',
            period: { periods: [{ from: '2026-12-01', to: '2026-12-31', conflict: false }], blackouts: [], weekdayCodes: [] }
          }]
        }]
      }],
      surcharges: [
        'Phụ thu phòng đêm Lễ Giáng Sinh (24.12.2026): 1,200,000 Net/phòng/đêm'
      ]
    }]
  };

  // Engine level verification
  const surUnv = evaluateStaySurcharges({
    program: unverifiedDetail.programs[0],
    detail: unverifiedDetail,
    roomName: 'Deluxe Ocean',
    fromDate: '2026-12-24',
    toDate: '2026-12-25',
    rooms: 1,
    adults: 2,
    children: 0
  });
  assert.equal(surUnv.status, 'UNCONFIRMED_MANDATORY');
  assert.equal(surUnv.mandatorySurchargeVerification, 'UNVERIFIED_NET');
  assert.equal(surUnv.hasUnconfirmedMandatorySurcharge, true);
  assert.equal(surUnv.unconfirmedReason, 'Cần Sales kiểm phụ thu');
  assert.equal(surUnv.blockQuoteActions, true);

  // Also test cost-phrase NET on non-Gala mandatory holiday room surcharge without explicit flag
  const surCostPhrase = evaluateStaySurcharges({
    program: {
      title: 'HỢP ĐỒNG 2026',
      surcharges: ['Phụ thu phòng Lễ Giáng Sinh (24.12.2026): Giá NET 1.000.000đ/phòng/đêm']
    },
    fromDate: '2026-12-24',
    toDate: '2026-12-25',
    rooms: 1,
    adults: 2
  });
  assert.equal(surCostPhrase.hasUnconfirmedMandatorySurcharge, true);
  assert.equal(surCostPhrase.mandatorySurchargeVerification, 'UNVERIFIED_NET');
  assert.equal(surCostPhrase.unconfirmedReason, 'Cần Sales kiểm phụ thu');

  // DOM level: openClientQuoteModal on 24-25/12/2026 must HARD-LOCK all 4 buttons + show 'Cần Sales kiểm phụ thu'
  openClientQuoteModal({
    hotel: unverifiedDetail,
    detail: unverifiedDetail,
    initial: { fromDate: '2026-12-24', toDate: '2026-12-25', rooms: 1, adults: 2, children: 0 }
  });

  const copyBtn = dom.doc.querySelector('[data-tt-copy-quote-zalo="1"]');
  const pdfBtn = dom.doc.querySelector('[data-tt-export-quote-pdf="1"]');
  const shareBtn = dom.doc.querySelector('[data-tt-share-quote-link="1"]');
  const confirmBtn = dom.doc.querySelector('[data-tt-confirm-booking-sales="1"]');
  const banner = dom.doc.querySelector('[data-tt-surcharge-lock-banner="1"]');

  assert.equal(copyBtn.disabled, true, 'Copy button MUST be locked');
  assert.equal(pdfBtn.disabled, true, 'Export PDF button MUST be locked');
  assert.equal(shareBtn.disabled, true, 'Share link button MUST be locked');
  assert.equal(confirmBtn.disabled, true, 'Chốt đơn & gửi Sales button MUST be locked');
  assert.equal(banner.hidden, false, 'Surcharge lock banner MUST be visible');
  assert.match(banner.textContent, /Cần Sales kiểm phụ thu/);

  // Switch dates to 22-23/12/2026 (non-holiday) -> all 4 buttons unlock cleanly
  const iFrom = dom.doc.querySelector('[data-tt-quote-from="1"]');
  const iTo = dom.doc.querySelector('[data-tt-quote-to="1"]');
  iFrom.value = '2026-12-22';
  iTo.value = '2026-12-23';
  iTo.dispatchEvent(new dom.win.Event('change', { bubbles: true }));

  assert.equal(copyBtn.disabled, false);
  assert.equal(pdfBtn.disabled, false);
  assert.equal(shareBtn.disabled, false);
  assert.equal(confirmBtn.disabled, false);
  assert.equal(banner.hidden, true);
});

test('v6.8.28 [#18 P0-4]: 20 Domestic / Inbound duplicate room rows carry explicit Nội địa & Inbound labels', async (t) => {
  const dom = mountQuoteModalDom();
  t.after(dom.cleanup);

  const { annotateProgramMarketLabels } = await import(__pUrl('src', 'PricingEngine.js'));
  const { openClientQuoteModal } = await import(__pUrl('src', 'views', 'CtvTools.js'));

  const roomNames = [
    'Deluxe Garden', 'Deluxe Ocean', 'Executive Lounge', 'Junior Suite', 'Executive Suite',
    '1BR Pool Villa', '2BR Pool Villa', '3BR Pool Villa', '3BR Beachfront Villa', '6BR Pool Villa'
  ];
  const makeRows = (market, baseAmt) => roomNames.map((room, i) => ({
    room,
    market,
    rates: [{
      amount: baseAmt + i * 200000,
      unit: 'VND/room/night',
      cellStatus: 'PRICE',
      market,
      colLabel: `01/11/2026 - 31/03/2027 (${market === 'domestic' ? 'Nội địa' : 'Inbound'})`,
      period: { periods: [{ from: '2026-11-01', to: '2027-03-31', conflict: false }], blackouts: [], weekdayCodes: [] }
    }]
  }));

  const radisson20 = {
    id: 'radisson-pq-20',
    hotelName: 'RADISSON BLU RESORT PHÚ QUỐC 5*',
    province: 'Phú Quốc',
    stars: 5,
    status: 'PUBLISHED',
    programs: [{
      id: 'p-hd',
      title: 'HỢP ĐỒNG 2026 - 2027',
      kind: 'contract',
      prices: [
        { title: 'Bảng giá khách Nội địa', rows: makeRows('domestic', 2430000) },
        { title: 'Bảng giá khách Inbound', rows: makeRows('inbound', 2730000) }
      ]
    }]
  };

  const annotated = annotateProgramMarketLabels(radisson20);
  const allRows = annotated.programs[0].prices.flatMap((tbl) => tbl.rows);
  assert.equal(allRows.length, 20);
  assert.equal(allRows.filter((r) => r.marketLabel === 'Nội địa').length, 10);
  assert.equal(allRows.filter((r) => r.marketLabel === 'Inbound').length, 10);

  openClientQuoteModal({
    hotel: radisson20,
    detail: radisson20,
    initial: { fromDate: '2026-12-18', toDate: '2026-12-19', rooms: 1, adults: 2 }
  });

  const opts = [...dom.doc.querySelectorAll('#tt-quote-builder-body select option')];
  assert.equal(opts.length, 20, 'All 20 room rows (10 Nội địa + 10 Inbound) must render');
  const domOpts = opts.filter((o) => o.textContent.includes('[Nội địa]') && o.getAttribute('data-market') === 'Nội địa');
  const inbOpts = opts.filter((o) => o.textContent.includes('[Inbound]') && o.getAttribute('data-market') === 'Inbound');
  assert.equal(domOpts.length, 10, '10 rows must carry explicit [Nội địa] label');
  assert.equal(inbOpts.length, 10, '10 rows must carry explicit [Inbound] label');
  assert.match(domOpts[0].textContent, /2\.430\.000/);
  assert.match(inbOpts[0].textContent, /2\.730\.000/);
});

test('v6.8.28 [#18 P1-1]: resolveEffectiveFromPriceForCard unifies M Village (1.050k not expired 815k), Radisson Blu (active 2.430k not Hết hạn), and runs 330 hotels in < 20ms', async () => {
  const { resolveEffectiveFromPriceForCard } = await import(__pUrl('src', 'PricingEngine.js'));
  const { buildCompactEffectiveRateWindows } = await import(__pUrl('src', 'FirestoreCatalog.js'));

  // M Village: 815k expired 2026-10-31 vs active 1.050k through 2027-03-31
  const mVillage = {
    id: 'mvillage-hcm',
    hotelName: 'M Village Living',
    minPrice: 815000,
    effectiveRateWindows: [
      { f: '2026-01-01', t: '2026-10-31', b: '2026-10-31', p: 815000, k: 'promo' },
      { f: '2026-11-01', t: '2027-03-31', b: '', p: 1050000, k: 'contract' }
    ]
  };
  const mvRes = resolveEffectiveFromPriceForCard(mVillage, '2026-12-23');
  assert.equal(mvRes.status, 'ACTIVE');
  assert.equal(mvRes.price, 1050000, 'Must ignore expired 815k window and return active 1.050k');

  // Booking cutoff b < todayIso is also skipped
  const bookingCutoffHotel = {
    id: 'cutoff-test',
    effectiveRateWindows: [
      { f: '2026-11-01', t: '2027-03-31', b: '2026-12-15', p: 1800000, k: 'promo' },
      { f: '2026-11-01', t: '2027-03-31', b: '2027-03-31', p: 2430000, k: 'commit' }
    ]
  };
  const cutRes = resolveEffectiveFromPriceForCard(bookingCutoffHotel, '2026-12-23');
  assert.equal(cutRes.status, 'ACTIVE');
  assert.equal(cutRes.price, 2430000);
  assert.equal(cutRes.allotmentLabel, 'Cần Sales kiểm');

  // Wave 0 buildCompactEffectiveRateWindows compatibility
  const compactWins = buildCompactEffectiveRateWindows({
    ratePrograms: [
      { stayFrom: '2026-01-01', stayTo: '2026-10-31', rows: [{ rates: [{ amount: 815000 }] }] },
      { stayFrom: '2026-11-01', stayTo: '2027-03-31', rows: [{ rates: [{ amount: 2430000 }] }] }
    ]
  });
  const radSummary = { id: 'rad-pq', effectiveRateWindows: compactWins };
  const radRes = resolveEffectiveFromPriceForCard(radSummary, '2026-12-23');
  assert.equal(radRes.status, 'ACTIVE');
  assert.equal(radRes.price, 2430000);

  // All windows expired -> EXPIRED
  const expHotel = {
    id: 'expired-h',
    effectiveRateWindows: [{ f: '2025-01-01', t: '2025-12-31', b: '', p: 900000 }]
  };
  assert.equal(resolveEffectiveFromPriceForCard(expHotel, '2026-12-23').status, 'EXPIRED');

  // Mobile perf benchmark: 330 hotels < 20ms
  const batch330 = Array.from({ length: 330 }, (_, i) => ({
    id: `h-${i}`,
    effectiveRateWindows: [
      { f: '2026-01-01', t: '2026-10-31', b: '', p: 800000 + i * 1000 },
      { f: '2026-11-01', t: '2027-03-31', b: '', p: 1100000 + i * 1000 }
    ]
  }));
  const t0 = performance.now();
  const prices = batch330.map((h) => resolveEffectiveFromPriceForCard(h, '2026-12-23').price);
  const elapsedMs = performance.now() - t0;
  assert.equal(prices[0], 1100000);
  assert.ok(elapsedMs < 20, `330-hotel card price calc must run < 20ms (actual ${elapsedMs.toFixed(2)}ms)`);
});

test('v6.8.28 [#18 P1-2]: TicketCatalogNormalizer handles 4-col Fansipan (D:G) vs 6-col Ba Na (B:G), Price Pair Guard, typo đưọc->được, and useDate field', async () => {
  const {
    extractTicketPriceRowsFromMirror,
    normalizeTicketsCatalogV68,
    normalizeTicketDisplayText,
    computeTicketCartSummary
  } = await import(__pUrl('src', 'utils', 'TicketCatalogNormalizer.js'));

  // 1. Typo normalization 'đưọc' -> 'được' (Unicode NFC)
  assert.equal(normalizeTicketDisplayText('Vé đưọc sử dụng trong ngày, không đưọc hoàn hủy'), 'Vé được sử dụng trong ngày, không được hoàn hủy');

  // 2. Fansipan 4-col (D:G) with empty leading B:C columns and numeric-only bad rows
  const fansipanMirror = {
    blocks: [
      { type: 'program_banner', text: 'SUN WORLD FANSIPAN LEGEND (SA PA)' },
      {
        type: 'table',
        headerRows: 1,
        rows: [
          [{ t: '' }, { t: '' }, { t: 'Loại vé' }, { t: 'Giá công bố' }, { t: 'Giá đại lý' }, { t: 'Điều kiện' }],
          [{ t: '' }, { t: '' }, { t: 'Cáp treo khứ hồi Người lớn' }, { t: '1.000.000' }, { t: '950.000' }, { t: 'Vé đưọc xuất QR nhanh, áp dụng cuối tuần' }],
          [{ t: '' }, { t: '' }, { t: 'Cáp treo khứ hồi Trẻ em (1m-1m4)' }, { t: '650.000' }, { t: '600.000' }, { t: 'Trẻ em 1m - 1m4' }],
          [{ t: '' }, { t: '' }, { t: '1.300.000' }, { t: '1.300.000' }, { t: '1.250.000' }, { t: '1.000.000' }],
          [{ t: '' }, { t: '' }, { t: 'Dòng trống thiếu giá' }, { t: '' }, { t: '' }, { t: '650.000' }]
        ]
      }
    ]
  };
  const fanRows = extractTicketPriceRowsFromMirror(fansipanMirror);
  assert.equal(fanRows.length, 2, 'Must hide numeric-only title row (1.300.000) and empty-price row');
  assert.equal(fanRows[0].label, 'Cáp treo khứ hồi Người lớn');
  assert.equal(fanRows[0].publicPrice, 1000000);
  assert.equal(fanRows[0].ctvPrice, 950000);
  assert.equal(fanRows[0].priceStatus, 'CONFIRMED');
  assert.equal(fanRows[0].condition.includes('được'), true);
  assert.equal(fanRows[0].condition.includes('đưọc'), false);
  assert.equal('useDate' in fanRows[0], true, 'useDate field must exist for preview before sending to Sales');
  assert.equal(fanRows.some((r) => /1\.300\.000|1\.000\.000|650\.000/.test(r.label)), false, 'Price numbers must NEVER become ticket name');
  assert.equal(fanRows.some((r) => /^[\d.,]+$/.test(r.condition)), false, 'Price numbers must NEVER leak into Điều kiện');

  // 3. Ba Na Hills 6-col (B:G): 2-row header with Công bố (NL/TE/NCT) + Đại lý (NL/TE/NCT)
  const baNaMirror = {
    blocks: [
      { type: 'program_banner', text: 'SUN WORLD BÀ NÀ HILLS' },
      {
        type: 'table',
        headerRows: 2,
        rows: [
          [{ t: 'Loại vé', rs: 2 }, { t: 'GIÁ CÔNG BỐ', cs: 3 }, { t: 'GIÁ ĐẠI LÝ', cs: 3 }, { t: 'Ghi chú', rs: 2 }],
          [{ t: 'NL (>=1m4)' }, { t: 'TE (1m-1m4)' }, { t: 'NCT (>=60t)' }, { t: 'NL (>=1m4)' }, { t: 'TE (1m-1m4)' }, { t: 'NCT (>=60t)' }],
          [{ t: 'Vé vào cổng + Cáp treo' }, { t: '950.000' }, { t: '750.000' }, { t: '750.000' }, { t: '880.000' }, { t: '700.000' }, { t: '700.000' }, { t: 'Áp dụng ngày thường & cuối tuần, đưọc vào Cầu Vàng' }]
        ]
      }
    ]
  };
  const bnRows = extractTicketPriceRowsFromMirror(baNaMirror);
  assert.equal(bnRows.length, 3, 'Ba Na 6-col table must pair NL, TE, NCT cleanly into 3 ticket rows');
  const bnNl = bnRows.find((r) => /Người lớn$/.test(r.label) || /\(Người lớn\)/.test(r.label));
  const bnTe = bnRows.find((r) => /\(Trẻ em\)/.test(r.label));
  const bnNct = bnRows.find((r) => /\(Người lớn tuổi\)/.test(r.label));
  assert.equal(bnNl.publicPrice, 950000);
  assert.equal(bnNl.ctvPrice, 880000);
  assert.equal(bnTe.publicPrice, 750000);
  assert.equal(bnTe.ctvPrice, 700000);
  assert.equal(bnNct.publicPrice, 750000);
  assert.equal(bnNct.ctvPrice, 700000);
  assert.equal(bnNl.condition.includes('được vào Cầu Vàng'), true);

  // 4. Price Pair Guard: inverted columns where CTV > Public must flag anomaly and block confirmed CTV price
  const invertedMirror = {
    blocks: [{
      type: 'table',
      headerRows: 1,
      rows: [
        [{ t: 'Loại vé' }, { t: 'Giá công bố' }, { t: 'Giá đại lý' }],
        [{ t: 'Combo Cáp treo + Buffet' }, { t: '950.000' }, { t: '1.300.000' }]
      ]
    }]
  };
  const invRows = extractTicketPriceRowsFromMirror(invertedMirror);
  assert.equal(invRows.length, 1);
  assert.equal(invRows[0].pricePairAnomaly, true);
  assert.equal(invRows[0].priceGuardReason, 'CTV_EXCEEDS_PUBLIC');
  assert.equal(invRows[0].ctvPrice, null, 'Price Pair Guard must refuse inverted ctvPrice > publicPrice');
  assert.equal(invRows[0].priceStatus, 'CONFIRM_SALES');

  // 5. Catalog normalization + idempotency + useDate cart summary
  const cat = normalizeTicketsCatalogV68([{
    id: 'tk-sw-fan',
    title: 'Sun World Fansipan Legend',
    destination: 'Sa Pa',
    notes: ['Vé đưọc dùng 1 lần trong ngày'],
    prices: [
      { label: 'Cáp treo Người lớn (Cuối tuần)', ctvPrice: 950000, publicPrice: 1000000, useDate: '2026-12-27' },
      { label: '1.000.000', ctvPrice: 1000000, publicPrice: 1000000 }
    ]
  }]);
  assert.deepEqual(normalizeTicketsCatalogV68(cat), cat, 'Must remain strictly idempotent');
  assert.equal(cat[0].prices.length, 1);
  assert.equal(cat[0].prices[0].useDate, '2026-12-27');
  assert.equal(cat[0].notes[0], 'Vé được dùng 1 lần trong ngày');

  const cartSum = computeTicketCartSummary([{ ...cat[0].prices[0], qty: 2 }]);
  assert.equal(cartSum.missingUseDate, false);
  assert.equal(cartSum.confirmedTotal, 1900000);
});

test('v6.8.28 [#18 Hygiene]: Zero forbidden emoji in modified W1A source files', () => {
  const emojiRx = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  for (const rel of [
    ['src', 'PricingEngine.js'],
    ['src', 'utils', 'TicketCatalogNormalizer.js'],
    ['src', 'views', 'CtvTools.js']
  ]) {
    const content = fs.readFileSync(__pRepo(...rel), 'utf8');
    assert.equal(emojiRx.test(content), false, `Forbidden emoji found in ${rel.join('/')}`);
  }
});
