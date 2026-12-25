'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { loadHappyDom } = require('./_portable.cjs');
const { Window } = loadHappyDom();

const REPO_ROOT = path.resolve(__dirname, '..');
const modUrl = (...segs) => pathToFileURL(path.join(REPO_ROOT, ...segs)).href;

const OWNED_SOURCE_FILES = [
  'src/views/BenchmarkHub.js',
  'src/views/CtvTools.js',
  'src/views/ComboQuoteView.js',
  'src/views/LandtourGridView.js',
  'src/views/LandtourDocViewer.js',
  'src/views/CtvHub.js',
  'src/views/SupportIntake.js'
];

function mountDom(url = 'https://ctv.timestravel.vn/#hub', width = 1280) {
  const win = new Window({ url, width, height: 900 });
  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    navigator: globalThis.navigator,
    HTMLElement: globalThis.HTMLElement,
    Node: globalThis.Node,
    Element: globalThis.Element,
    Event: globalThis.Event,
    CustomEvent: globalThis.CustomEvent,
    location: globalThis.location,
    localStorage: globalThis.localStorage,
    innerWidth: globalThis.innerWidth
  };
  globalThis.window = win;
  globalThis.document = win.document;
  try {
    Object.defineProperty(globalThis, 'navigator', { value: win.navigator, configurable: true, writable: true });
  } catch (_) {}
  globalThis.HTMLElement = win.HTMLElement;
  globalThis.Node = win.Node;
  globalThis.Element = win.Element;
  globalThis.Event = win.Event;
  globalThis.CustomEvent = win.CustomEvent;
  globalThis.location = win.location;
  globalThis.localStorage = win.localStorage;
  globalThis.innerWidth = width;

  // Provide dialog stubs used by CtvTools & SupportIntake
  const quoteDlg = win.document.createElement('dialog');
  quoteDlg.id = 'tt-quote-builder-modal';
  quoteDlg.showModal = () => { quoteDlg.open = true; };
  quoteDlg.close = () => { quoteDlg.open = false; };
  const quoteTitle = win.document.createElement('h2');
  quoteTitle.id = 'tt-quote-builder-title';
  const quoteBody = win.document.createElement('div');
  quoteBody.id = 'tt-quote-builder-body';
  quoteDlg.append(quoteTitle, quoteBody);

  const supportDlg = win.document.createElement('dialog');
  supportDlg.id = 'tt-support-modal';
  supportDlg.showModal = () => { supportDlg.open = true; };
  supportDlg.close = () => { supportDlg.open = false; };
  const supportBody = win.document.createElement('div');
  supportBody.id = 'tt-support-body';
  supportDlg.append(supportBody);

  win.document.body.append(quoteDlg, supportDlg);

  return {
    win,
    doc: win.document,
    cleanup() {
      for (const [k, v] of Object.entries(prev)) {
        if (k === 'navigator') {
          try { Object.defineProperty(globalThis, 'navigator', { value: v, configurable: true, writable: true }); } catch (_) {}
        } else {
          globalThis[k] = v;
        }
      }
      try { win.close(); } catch (_) {}
    }
  };
}

function makeSampleHotel(hotelName = 'Bliss Hội An Beach Resort & Wellness', promoTitle = 'Bliss Hội An WINTER PROMOTION 2026') {
  const hotel = {
    id: 'h-bliss-2026',
    hotelName,
    fullHotelName: hotelName,
    province: 'Hội An',
    area: 'Miền Trung',
    stars: 5,
    minPrice: 2400000,
    specialTypes: ['commit', 'voucher'],
    isCommit: true,
    isVoucher: true
  };
  const detail = {
    ...hotel,
    stayPeriod: '01/11/2026 – 31/03/2027',
    stayInfo: [
      'Nhận phòng từ 15:00 · Trả phòng trước 12:00',
      'Ưu đãi đưọc áp dụng cho kỳ nghỉ từ 02 đêm tại ' + promoTitle
    ],
    programs: [
      {
        id: 'p-bliss-winter',
        title: promoTitle,
        kind: 'promo',
        includes: [
          { text: 'Ăn sáng buffet hàng ngày cho 2 khách tại nhà hàng hướng biển' },
          { text: 'Miễn phí xe đưa đón phố cổ Hội An theo lịch trình resort' }
        ],
        children: [{ text: 'Trẻ dưới 6 tuổi miễn phí ngủ chung bố mẹ' }],
        prices: [
          {
            rows: [
              {
                room: 'Deluxe Garden View',
                rates: [
                  {
                    amount: 2400000,
                    unit: 'VND/room/night',
                    cellStatus: 'PRICE',
                    colLabel: '01/01/2026 - 31/12/2027',
                    period: { periods: [{ from: '2026-01-01', to: '2027-12-31' }], blackouts: [], weekdayCodes: [] }
                  }
                ]
              }
            ]
          }
        ]
      }
    ]
  };
  return { hotel, detail };
}

test('v6.8.29 [1/5] #9.1: All 8 CTV entry points route to openSharedBookingRequestModal with accurate entryPoint & structured context', async (t) => {
  const dom = mountDom();
  t.after(dom.cleanup);

  const { SHARED_BOOKING_ENTRY_POINTS, openSharedBookingRequestModal } = await import(modUrl('src', 'views', 'SharedBookingRequestModal.js'));
  const { openClientQuoteModal } = await import(modUrl('src', 'views', 'CtvTools.js'));
  const { mountComboQuoteView } = await import(modUrl('src', 'views', 'ComboQuoteView.js'));
  const { createBenchmarkHub } = await import(modUrl('src', 'views', 'BenchmarkHub.js'));
  const { renderLandtourGridV2 } = await import(modUrl('src', 'views', 'LandtourGridView.js'));
  const { mountLandtourDocViewer } = await import(modUrl('src', 'views', 'LandtourDocViewer.js'));
  const { renderCtvCorner, createCtvStore } = await import(modUrl('src', 'views', 'CtvHub.js'));
  const { openFlightBookingRequest, openCtvCornerBookingRequest, openSupportModal } = await import(modUrl('src', 'views', 'SupportIntake.js'));

  const capturedCalls = [];
  const spyModal = (opts) => {
    capturedCalls.push(opts);
    const handle = openSharedBookingRequestModal(opts);
    if (handle && typeof handle.submitChannel === 'function') {
      // Trigger real Web submission inside the live SharedBookingRequestModal to verify end-to-end callback wiring
      handle.submitChannel('web');
      handle.close?.();
    }
    return handle;
  };
  const salesEmail = 'sales.linh@timestravel.vn';
  const salesList = [{ email: salesEmail, name: 'Linh Sales' }];
  const fallbackHits = [];

  // Entry 1: hotel (CtvTools.js)
  const { hotel, detail } = makeSampleHotel();
  openClientQuoteModal({
    hotel,
    detail,
    assignedSalesEmail: salesEmail,
    activeSalesList: salesList,
    openBookingModal: spyModal,
    initial: { fromDate: '2026-12-20', toDate: '2026-12-22', rooms: 2, adults: 4, children: 0 },
    onAskSales: (payload) => { fallbackHits.push({ entry: 'hotel', payload }); }
  });
  const hotelConfirmBtn = dom.doc.querySelector('[data-tt-confirm-booking-sales="1"]');
  assert.equal(hotelConfirmBtn.getAttribute('data-tt-booking-entry'), 'hotel');
  hotelConfirmBtn.onclick();
  dom.doc.querySelector('[data-tt-confirm-booking-submit="1"]').onclick();
  const hotelCall = capturedCalls.find((c) => c.entryPoint === 'hotel');
  assert.ok(hotelCall, 'Entry 1 (hotel) must invoke openSharedBookingRequestModal');
  assert.equal(hotelCall.assignedSalesEmail, salesEmail);
  assert.deepEqual(hotelCall.activeSalesList, salesList);
  assert.equal(hotelCall.totalVnd, 9600000);
  assert.ok(fallbackHits.some((h) => h.entry === 'hotel'), 'Entry 1 fallback callback preserved');

  // Entry 2: combo (ComboQuoteView.js)
  const comboHost = dom.doc.createElement('div');
  dom.doc.body.append(comboHost);
  const comboCtrl = mountComboQuoteView(comboHost, {
    canManageProfit: true,
    assignedSalesEmail: salesEmail,
    activeSalesList: salesList,
    openBookingModal: spyModal,
    initial: {
      hotelId: hotel.id,
      hotelName: hotel.hotelName,
      fromDate: '2026-12-20',
      toDate: '2026-12-22',
      rooms: [{ roomName: 'Deluxe Garden View', roomsCount: 1, adults: 2, roomCost: '4.800.000', infants: 0 }],
      profit: { adult: '200.000' }
    },
    onAskSales: async (payload) => { fallbackHits.push({ entry: 'combo', payload }); }
  });
  const comboConfirmBtn = comboHost.querySelector('[data-combo-confirm-booking-sales="1"]');
  assert.equal(comboConfirmBtn.getAttribute('data-tt-booking-entry'), 'combo');
  comboConfirmBtn.onclick();
  await comboHost.querySelector('[data-combo-confirm-booking-submit="1"]').onclick();
  const comboCall = capturedCalls.find((c) => c.entryPoint === 'combo');
  assert.ok(comboCall, 'Entry 2 (combo) must invoke openSharedBookingRequestModal');
  assert.equal(comboCall.assignedSalesEmail, salesEmail);
  assert.equal(comboCall.totalVnd, 5200000);
  assert.ok(fallbackHits.some((h) => h.entry === 'combo'), 'Entry 2 fallback callback preserved');
  comboCtrl.destroy();

  // Entries 3, 4, 6, 7 via BenchmarkHub
  const hubHost = dom.doc.createElement('div');
  dom.doc.body.append(hubHost);
  const hub = createBenchmarkHub(hubHost, {
    getUser: () => ({ ctvCode: 'C0929', email: 'ctv@timestravel.vn', assignedSalesEmail: salesEmail, activeSalesList: salesList }),
    getQuoteCode: () => 'BG000929',
    openBookingModal: spyModal,
    loadDetail: async () => detail,
    getCatalog: () => ({
      fetchAllotmentFundsV2: async () => ({
        roleScope: 'ctv',
        syncStatus: { ok: true, lastSuccessAt: '2026-12-20T08:00:00Z' },
        funds: [
          {
            fundId: 'f-bliss-tet',
            hotelId: hotel.id,
            hotelName: hotel.hotelName,
            fundName: 'Quỹ Tết Bliss Hội An',
            roomType: 'Deluxe Garden View',
            occasionLabel: 'Tết Dương 2027',
            ctvVisible: true,
            nights: [{ date: '2027-07-01', roomType: 'Deluxe Garden View', available: 4, status: 'AVAILABLE', ctvPriceVnd: 2600000 }]
          }
        ]
      })
    }),
    onAskSales: (payload) => { fallbackHits.push({ entry: payload?.entryPoint || 'hub', payload }); },
    onSubmitTicketInquiry: async (payload) => { fallbackHits.push({ entry: 'ticket', payload }); }
  });

  hub.setData({
    hotels: [hotel],
    siteContent: {
      design: { heroEnabled: false },
      deals: [],
      inventory: [],
      landtours: [],
      tickets: [
        {
          id: 'tk-bana',
          title: 'Sun World Ba Na Hills',
          destination: 'Đà Nẵng',
          active: true,
          prices: [{ label: 'Vé Cáp Treo Người Lớn', agencyPrice: 900000, retailPrice: 950000 }]
        }
      ],
      incentives: {}
    }
  });

  // Entry 3: allotment (BenchmarkHub.js)
  hub.setTab('inventory');
  await new Promise((r) => setTimeout(r, 30));
  const allotAskBtn = hubHost.querySelector('[data-tt-allot-ask-sales="f-bliss-tet"]');
  assert.ok(allotAskBtn, 'Allotment fund card must render Hỏi Sales CTA');
  assert.equal(allotAskBtn.getAttribute('data-tt-booking-entry'), 'allotment');
  allotAskBtn.click();
  const allotCall = capturedCalls.find((c) => c.entryPoint === 'allotment');
  assert.ok(allotCall, 'Entry 3 (allotment) must invoke openSharedBookingRequestModal');
  assert.equal(allotCall.assignedSalesEmail, salesEmail);
  assert.equal(allotCall.totalVnd, 2600000);

  // Entry 4: commit_voucher (BenchmarkHub.js)
  hub.setTab('voucher');
  const voucherCta = hubHost.querySelector('[data-tt-voucher-booking-cta="1"]');
  assert.ok(voucherCta, 'Commit / Voucher pane must render booking CTA');
  assert.equal(voucherCta.getAttribute('data-tt-booking-entry'), 'commit_voucher');
  voucherCta.click();
  const vcCall = capturedCalls.find((c) => c.entryPoint === 'commit_voucher');
  assert.ok(vcCall, 'Entry 4 (commit_voucher) must invoke openSharedBookingRequestModal');
  assert.equal(vcCall.assignedSalesEmail, salesEmail);

  // Entry 5: landtour (LandtourGridView.js + LandtourDocViewer.js with date, pickup, pax, priceGroup)
  const ltGridHost = dom.doc.createElement('div');
  dom.doc.body.append(ltGridHost);
  const ltItem = {
    id: 'lt-bana-1',
    title: 'Đà Nẵng – Bà Nà Hills',
    destination: 'Đà Nẵng',
    departure: '08:00–16:30',
    prices: [
      { label: 'Khách Việt Nam (Có Buffet)', agencyPrice: 1270000, retailPrice: 1350000 },
      { label: 'Khách Quốc tế (Có Buffet)', agencyPrice: 1450000, retailPrice: 1550000 }
    ]
  };
  renderLandtourGridV2(ltGridHost, [ltItem], {
    assignedSalesEmail: salesEmail,
    activeSalesList: salesList,
    openBookingModal: spyModal,
    onAskSales: (payload) => { fallbackHits.push({ entry: 'landtour_grid', payload }); }
  });
  const ltGridBookBtn = ltGridHost.querySelector('[data-tt-landtour-book="lt-bana-1"]');
  assert.ok(ltGridBookBtn, 'LandtourGridView must render quick Đặt tour CTA');
  assert.equal(ltGridBookBtn.getAttribute('data-tt-booking-entry'), 'landtour');
  ltGridBookBtn.click();

  const ltDocHost = dom.doc.createElement('div');
  dom.doc.body.append(ltDocHost);
  const ltHandle = mountLandtourDocViewer(ltDocHost, ltItem, {
    useItineraryImage: true,
    assignedSalesEmail: salesEmail,
    activeSalesList: salesList,
    openBookingModal: spyModal,
    onAskSales: (payload) => { fallbackHits.push({ entry: 'landtour_doc', payload }); }
  });
  const ltDate = ltDocHost.querySelector('[data-tt-lt-book-date="1"]');
  const ltPickup = ltDocHost.querySelector('[data-tt-lt-book-pickup="1"]');
  const ltPax = ltDocHost.querySelector('[data-tt-lt-book-pax="1"]');
  const ltGroup = ltDocHost.querySelector('[data-tt-lt-book-price-group="1"]');
  const ltDocCta = ltDocHost.querySelector('[data-tt-lt-book-cta="1"]');
  assert.ok(ltDate && ltPickup && ltPax && ltGroup && ltDocCta, 'LandtourDocViewer must expose date, pickup, pax, price group & CTA');
  ltDate.value = '2027-01-15';
  ltPickup.value = 'Sảnh KS Meliá Đà Nẵng';
  ltPax.value = '3';
  ltGroup.value = '1';
  ltDocCta.click();
  const ltDocCall = [...capturedCalls].reverse().find((c) => c.entryPoint === 'landtour' && c.useDate === '2027-01-15');
  assert.ok(ltDocCall, 'Entry 5 (landtour) doc viewer must invoke openSharedBookingRequestModal');
  assert.match(ltDocCall.extraBody, /Sảnh KS Meliá Đà Nẵng/);
  assert.match(ltDocCall.paxSummary, /3 khách/);
  assert.match(ltDocCall.paxSummary, /Khách Quốc tế/);
  assert.equal(ltDocCall.totalVnd, 4350000, '3 pax x 1.450.000đ = 4.350.000đ');
  ltHandle.destroy();

  // Entry 6: ticket (BenchmarkHub.js including useDate Ngày sử dụng vé)
  hub.setTab('tickets');
  hubHost.querySelector('[data-tt-tkv2-add]').click();
  const globalTkDate6 = hubHost.querySelector('[data-tt-tkv2-global-use-date="1"]');
  if (globalTkDate6) {
    globalTkDate6.value = '2027-02-20';
    globalTkDate6.dispatchEvent(new dom.win.Event('change', { bubbles: true }));
  }
  hubHost.querySelector('[data-tt-tkv2-open-preview="1"]').click();
  const tkDate = hubHost.querySelector('[data-tt-tkv2-preview-use-date="1"]');
  tkDate.value = '2027-02-20';
  tkDate.dispatchEvent(new dom.win.Event('change', { bubbles: true }));
  const tkSubmitBtn = hubHost.querySelector('[data-tt-tkv2-submit="1"]');
  assert.equal(tkSubmitBtn.getAttribute('data-tt-booking-entry'), 'ticket');
  tkSubmitBtn.click();
  await new Promise((r) => setTimeout(r, 25));
  const ticketCall = capturedCalls.find((c) => c.entryPoint === 'ticket');
  assert.ok(ticketCall, 'Entry 6 (ticket) must invoke openSharedBookingRequestModal');
  assert.equal(ticketCall.useDate, '2027-02-20', 'Ticket booking must pass useDate (Ngày sử dụng vé)');
  assert.equal(ticketCall.totalVnd, 900000);
  assert.ok(fallbackHits.some((h) => h.entry === 'ticket'), 'Entry 6 fallback callback preserved');

  // Entry 7: flight (BenchmarkHub.js + SupportIntake.js)
  hub.setTab('flights');
  const flightBtn = hubHost.querySelector('[data-tt-flight-booking-cta="1"]');
  assert.ok(flightBtn, 'Flights pane must render internal flight booking CTA');
  assert.equal(flightBtn.getAttribute('data-tt-booking-entry'), 'flight');
  flightBtn.click();
  const flightCall = capturedCalls.find((c) => c.entryPoint === 'flight');
  assert.ok(flightCall, 'Entry 7 (flight) must invoke openSharedBookingRequestModal');
  assert.equal(flightCall.assignedSalesEmail, salesEmail);

  openFlightBookingRequest({
    productTitle: 'HAN - DAD Khứ hồi Vietjet',
    stayDates: '10/03/2027 - 12/03/2027',
    paxSummary: '4 người lớn',
    assignedSalesEmail: salesEmail,
    activeSalesList: salesList,
    openBookingModal: spyModal
  });

  // Entry 8: ctv_corner (CtvHub.js + SupportIntake.js)
  const ctvHost = dom.doc.createElement('div');
  dom.doc.body.append(ctvHost);
  const store = createCtvStore(dom.win.localStorage);
  renderCtvCorner(ctvHost, {
    store,
    hotels: [hotel],
    user: { assignedSalesEmail: salesEmail, activeSalesList: salesList },
    openBookingModal: spyModal,
    onAskSales: (payload) => { fallbackHits.push({ entry: 'ctv_corner', payload }); }
  });
  const ctvBookBtn = ctvHost.querySelector('[data-ctv-hub-booking-cta="1"]');
  assert.ok(ctvBookBtn, 'CtvHub must render Góc CTV booking request CTA');
  assert.equal(ctvBookBtn.getAttribute('data-tt-booking-entry'), 'ctv_corner');
  ctvBookBtn.click();
  const ctvCornerCall = capturedCalls.find((c) => c.entryPoint === 'ctv_corner');
  assert.ok(ctvCornerCall, 'Entry 8 (ctv_corner) must invoke openSharedBookingRequestModal');
  assert.equal(ctvCornerCall.assignedSalesEmail, salesEmail);

  // Also verify SupportIntake check_room bridge + helper routes to ctv_corner
  let supportBridgeCalled = 0;
  openSupportModal({
    initialType: 'check_room',
    hotel,
    user: { assignedSalesEmail: salesEmail, activeSalesList: salesList },
    openBookingModal: spyModal,
    onCheckRoomBridge: () => { supportBridgeCalled += 1; }
  });
  assert.equal(supportBridgeCalled, 1, 'SupportIntake check_room must trigger ctv_corner booking bridge & fallback');
  openCtvCornerBookingRequest({ productTitle: 'Yêu cầu CTV Corner', openBookingModal: spyModal });

  // Verify ALL 8 canonical SHARED_BOOKING_ENTRY_POINTS were exercised
  const seenEntries = new Set(capturedCalls.map((c) => c.entryPoint));
  for (const ep of SHARED_BOOKING_ENTRY_POINTS) {
    assert.ok(seenEntries.has(ep), `Missing entryPoint "${ep}" in openSharedBookingRequestModal invocations`);
  }
});

test('v6.8.29 [2/5] #9.3: Hotel Quote bar preserves 2 Primary + 4 Secondary CTA hierarchy with semantic classes on Mobile & Desktop', async (t) => {
  const dom = mountDom();
  t.after(dom.cleanup);

  const { openClientQuoteModal } = await import(modUrl('src', 'views', 'CtvTools.js'));
  const { hotel, detail } = makeSampleHotel();

  openClientQuoteModal({
    hotel,
    detail,
    initial: { fromDate: '2026-12-20', toDate: '2026-12-22', rooms: 1, adults: 2, children: 0 }
  });

  const ctaBar = dom.doc.querySelector('[data-tt-quote-cta-bar="1"]');
  assert.ok(ctaBar, 'Hotel Quote must render .tt-quote-cta-bar container');

  const primaryBtns = [...ctaBar.querySelectorAll('button.tt-quote-cta-primary')];
  const secondaryBtns = [...ctaBar.querySelectorAll('button.tt-quote-cta-secondary')];

  assert.equal(primaryBtns.length, 2, 'Must have exactly 2 Primary CTA buttons');
  assert.deepEqual(
    primaryBtns.map((b) => b.textContent.trim()),
    ['Chốt đơn & gửi Sales', 'Sao chép gửi khách']
  );

  assert.equal(secondaryBtns.length, 4, 'Must have exactly 4 Secondary CTA buttons');
  assert.deepEqual(
    secondaryBtns.map((b) => b.textContent.trim()),
    ['Lưu báo giá', 'Xuất PDF', 'Tính Combo', 'Gửi link']
  );

  // Preserve backward-compatible DOM hooks for existing suites
  assert.equal(dom.doc.querySelectorAll('[data-tt-quote-actions="1"] > button').length, 5);
  assert.ok(dom.doc.querySelector('[data-tt-quote-share-bar="1"] button[data-tt-share-quote-link="1"]'));

  // Verify responsive CSS hierarchy rules injected into <head>
  const styleEl = dom.doc.getElementById('tt-quote-modal-v68-styles');
  assert.ok(styleEl, 'CtvTools must inject quote modal CSS');
  assert.match(styleEl.textContent, /\.tt-quote-cta-bar\s*\{/);
  assert.match(styleEl.textContent, /\.tt-quote-cta-primary\s*\{/);
  assert.match(styleEl.textContent, /\.tt-quote-cta-secondary\s*\{/);
  assert.match(styleEl.textContent, /@media\s*\(max-width:\s*767px\)/);
});

test('v6.8.29 [3/5] #9.4: Bliss Hội An Unicode NFD -> NFC normalization & zero "đưọc" typo hygiene across BenchmarkHub & CtvTools', async (t) => {
  const dom = mountDom();
  t.after(dom.cleanup);

  const { createBenchmarkHub, normalizeHotelPromoTextNfc } = await import(modUrl('src', 'views', 'BenchmarkHub.js'));
  const { openClientQuoteModal, extractPoliciesForQuote, normalizeHotelPromoTextNfc: ctvNormNfc } = await import(modUrl('src', 'views', 'CtvTools.js'));

  const nfcExpected = 'Bliss Hội An WINTER PROMOTION 2026';
  const nfdBroken = nfcExpected.normalize('NFD');
  assert.notEqual(nfdBroken, nfcExpected, 'Test precondition: NFD string differs from NFC');

  assert.equal(normalizeHotelPromoTextNfc(nfdBroken), nfcExpected);
  assert.equal(ctvNormNfc(nfdBroken), nfcExpected);
  assert.equal(normalizeHotelPromoTextNfc('Ưu đãi đưọc áp dụng'), 'Ưu đãi được áp dụng');
  assert.equal(ctvNormNfc('Ưu đãi đưọc áp dụng'), 'Ưu đãi được áp dụng');

  // Verify BenchmarkHub DOM rendering normalizes NFD promo, stayInfo & benefits to NFC
  const { hotel, detail } = makeSampleHotel('Bliss Hội An Beach Resort'.normalize('NFD'), nfdBroken);
  const host = dom.doc.createElement('div');
  dom.doc.body.append(host);
  const hub = createBenchmarkHub(host, {
    loadDetail: async () => detail
  });
  hub.setData({
    hotels: [hotel],
    siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [], tickets: [], incentives: {} }
  });
  hub.openHotel(hotel.id);
  await new Promise((r) => setTimeout(r, 30));

  const renderedText = host.textContent;
  assert.ok(renderedText.includes(nfcExpected), 'BenchmarkHub must render NFC "Bliss Hội An WINTER PROMOTION 2026"');
  assert.equal(renderedText.includes(nfdBroken), false, 'BenchmarkHub must not leave raw NFD decomposed diacritics in DOM');
  assert.equal(renderedText.includes('đưọc'), false, 'BenchmarkHub must fix "đưọc" typos');

  // Verify CtvTools extractPoliciesForQuote & modal quote preview normalize NFD -> NFC
  const pol = extractPoliciesForQuote(detail, { preferredProgramTitle: nfdBroken, stayNights: 2 });
  assert.equal(pol.programTitle, nfcExpected);

  openClientQuoteModal({
    hotel,
    detail,
    initial: { fromDate: '2026-12-20', toDate: '2026-12-22', rooms: 1, adults: 2, children: 0 }
  });
  const progBadge = dom.doc.querySelector('[data-tt-quote-program-badge="1"]');
  const previewVal = dom.doc.querySelector('[data-tt-quote-preview-area="1"]').value;
  assert.ok(progBadge.textContent.includes(nfcExpected), 'CtvTools program badge must render NFC title');
  assert.equal(progBadge.textContent.includes(nfdBroken), false, 'CtvTools program badge must not contain NFD');
  assert.equal(previewVal, previewVal.normalize('NFC'), 'CtvTools quote preview must be pure NFC');

  // Source-level audit: ZERO "đưọc" typos in any of the 7 owned files
  for (const rel of OWNED_SOURCE_FILES) {
    const src = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    // Allow only the defensive regex literal `/đưọc/g` / `/Đưọc/g` inside normalizeHotelPromoTextNfc
    const stripped = src.replace(/\/[đĐ]ưọc\/g/g, '');
    assert.equal(/[đĐ]ưọc/i.test(stripped), false, `Found forbidden typo "đưọc" in ${rel}`);
  }
});

test('v6.8.29 [4/5] #9.4: CTV Corner points guide states 2 điểm / đêm (Web) & 1 điểm / đêm (ngoài Web), hotel/villa only, 1 điểm = 1.000đ', async (t) => {
  const dom = mountDom();
  t.after(dom.cleanup);

  const { renderCtvCorner, createCtvStore } = await import(modUrl('src', 'views', 'CtvHub.js'));
  const store = createCtvStore(dom.win.localStorage);

  const rewardsHost = dom.doc.createElement('div');
  dom.doc.body.append(rewardsHost);
  renderCtvCorner(rewardsHost, {
    store,
    hotels: [],
    initialTab: 'rewards',
    loyaltyDetail: { usablePoints: 50, tierPoints: 80, pendingPoints: 4 }
  });

  const guide = rewardsHost.querySelector('[data-ctv-loyalty-points-guide="1"]');
  assert.ok(guide, 'CTV Corner rewards tab must render points guide box');
  assert.match(rewardsHost.textContent, /2 điểm\s*\/\s*đêm phòng/i, 'Must state 2 điểm / đêm phòng for Web bookings');
  assert.match(rewardsHost.textContent, /đặt qua Web/i);
  assert.match(rewardsHost.textContent, /1 điểm\s*\/\s*đêm phòng/i, 'Must state 1 điểm / đêm phòng for outside-Web bookings');
  assert.match(rewardsHost.textContent, /ngoài Web/i);
  assert.match(rewardsHost.textContent, /phòng khách sạn\/villa/i);
  assert.match(rewardsHost.textContent, /1 điểm\s*=\s*1\.000đ/i);

  const ordersHost = dom.doc.createElement('div');
  dom.doc.body.append(ordersHost);
  renderCtvCorner(ordersHost, {
    store,
    hotels: [],
    bookings: [],
    initialTab: 'orders'
  });
  assert.match(ordersHost.textContent, /2 điểm\s*\/\s*đêm phòng.*qua Web/i);
  assert.match(ordersHost.textContent, /1 điểm\s*\/\s*đêm phòng.*ngoài Web/i);
});

test('v6.8.29 [5/5] Hygiene: Zero ops imports in CTV views & Zero Unicode Emoji across all owned files', () => {
  const emojiRx = /\p{Extended_Pictographic}/u;
  const opsImportRx = /(?:from\s+['"][^'"]*\/ops\/|import\s*\(\s*['"][^'"]*\/ops\/)/i;

  for (const rel of [...OWNED_SOURCE_FILES, 'tests/v6829_portal_8entries_bliss.test.cjs']) {
    const src = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    const emojiMatch = src.match(emojiRx);
    assert.equal(emojiMatch, null, `Forbidden Unicode Emoji "${emojiMatch?.[0]}" found in ${rel}`);
    if (rel.startsWith('src/')) {
      assert.equal(opsImportRx.test(src), false, `Forbidden ops/* import found in CTV bundle file ${rel}`);
    }
  }
});
