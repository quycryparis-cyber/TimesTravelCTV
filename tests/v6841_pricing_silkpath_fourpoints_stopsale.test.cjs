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

function mountDomEnv() {
  const win = new Window({ url: 'https://ctv.timestravel.vn/#hub', width: 1280, height: 900 });
  const keys = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'Event', 'CustomEvent', 'localStorage', 'sessionStorage', 'requestAnimationFrame'];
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
  setG('localStorage', win.localStorage);
  setG('sessionStorage', win.sessionStorage);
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
// 1. T22-M01C: SILK PATH GRAND SA PA 1 DEM + DUPLEX + 2 PRICING TRAPS
// =========================================================================

test('v6.8.41 [T22-M01C Silk Path Sa Pa 1N + Duplex]: Patches Trap 1 (holiday note) & Trap 2 (scoped min-2N note) and parses Duplex after blank/subheading rows', async () => {
  const {
    resolveRoomRatesForStay,
    resolveBestRoomProgramForStay,
    quoteStay
  } = await import(__pUrl('src', 'PricingEngine.js'));

  // Parser recognizes Duplex even after a blank row / sub-heading row and formatted string numbers
  const silkRows = [
    ...makePrelude('SP_SILK PATH GRAND SA PA 5*', '01/01/2026 - 31/12/2026'),
    [makeCell('COMMIT 2026')],
    [makeCell('HẠNG PHÒNG'), makeCell('CN - T5 (01/12/2026 - 31/12/2026)'), makeCell('T6 - T7 (01/12/2026 - 31/12/2026)')],
    [makeCell('Classic Garden'), makeCell('2.550.000', 2550000), makeCell('2.950.000', 2950000)],
    [makeCell(''), makeCell(''), makeCell('')],
    [makeCell('Hạng phòng Suite & Duplex')],
    [makeCell('Duplex'), makeCell('5.250.000'), makeCell('5.650.000')]
  ];
  const parsed = LocalParser.parse({
    gid: 1877070104,
    title: 'SP_SILK PATH GRAND SA PA 5*',
    hidden: false,
    rows: silkRows,
    merges: []
  });
  assert.equal(parsed.programs.length, 1);
  const parsedRooms = parsed.programs[0].prices[0].rows.map((r) => r.room);
  assert.ok(parsedRooms.includes('Duplex'), 'Parser must keep Duplex even after blank row + sub-heading and formatted VND text');
  const duplexParsed = parsed.programs[0].prices[0].rows.find((r) => r.room === 'Duplex');
  assert.deepEqual(duplexParsed.cells.map((c) => c.amount), [5250000, 5650000]);

  // Fixture triggering BOTH Trap 1 (broad holiday note cell mentioning 24/12) & Trap 2 (scoped promo/holiday min 2 nights note in Commit 2026)
  const silkPathTrickyDetail = {
    id: 'silk-path-sapa-1877070104',
    gid: '1877070104',
    hotelName: 'SILK PATH GRAND SA PA RESORT & SPA',
    status: 'PUBLISHED',
    stayPeriod: '01/01/2026 - 31/12/2026',
    programs: [
      {
        id: 'sp-commit-2026',
        title: 'COMMIT 2026',
        kind: 'commit',
        quoteMode: 'verified',
        market: 'domestic',
        segment: 'FIT',
        conditions: [
          { text: 'Chương trình ưu đãi / khuyến mãi yêu cầu tối thiểu 2 đêm liên tiếp.' },
          { text: 'Giai đoạn 30/04/2026 - 01/05/2026 yêu cầu tối thiểu 2 đêm.' }
        ],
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
              },
              {
                colLabel: 'Các ngày lễ 2026 (24/12, 31/12)',
                amount: null,
                unit: 'VND/room/night',
                cellStatus: 'NOT_APPLICABLE',
                displayText: 'Liên hệ Sales kiểm tra thêm phụ thu Gala nếu có',
                period: { periods: [{ from: '2026-01-01', to: '2026-12-31', conflict: false }], blackouts: [], days: '', weekdayCodes: [] }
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
      }
    ]
  };

  // 24-25/12/2026 (Thursday) -> Commit 2026 = 5.250.000đ (NEVER blocked by Trap 1 or Trap 2, NEVER picks 4.95M 2N promo!)
  const best24 = resolveBestRoomProgramForStay(silkPathTrickyDetail, {
    roomName: 'Duplex',
    fromDate: '2026-12-24',
    toDate: '2026-12-25',
    rooms: 1
  });
  assert.equal(best24.program.id, 'sp-commit-2026');
  assert.equal(best24.stay.status, 'EXACT');
  assert.equal(best24.stay.baseTotalPerRoom, 5250000);
  assert.equal(best24.ineligiblePrograms.length, 1);
  assert.match(best24.ineligiblePrograms[0].reason, /Yêu cầu tối thiểu 2 đêm/);

  // 25-26/12/2026 (Friday) -> Commit 2026 = 5.650.000đ
  const best25 = resolveBestRoomProgramForStay(silkPathTrickyDetail, {
    roomName: 'Duplex',
    fromDate: '2026-12-25',
    toDate: '2026-12-26',
    rooms: 1
  });
  assert.equal(best25.program.id, 'sp-commit-2026');
  assert.equal(best25.stay.status, 'EXACT');
  assert.equal(best25.stay.baseTotalPerRoom, 5650000);

  // quoteStay also succeeds for BOTH 1-night stays!
  const q24 = quoteStay(silkPathTrickyDetail, { from: '2026-12-24', to: '2026-12-25', rooms: 1, adults: 2, market: 'domestic', segment: 'FIT', markup: 0 }, { allowReference: true });
  assert.equal(q24.ok, true);
  assert.equal(q24.offers.length, 1);
  assert.equal(q24.offers[0].programId, 'sp-commit-2026');
  assert.equal(q24.offers[0].customerTotal, 5250000);

  const q25 = quoteStay(silkPathTrickyDetail, { from: '2026-12-25', to: '2026-12-26', rooms: 1, adults: 2, market: 'domestic', segment: 'FIT', markup: 0 }, { allowReference: true });
  assert.equal(q25.ok, true);
  assert.equal(q25.offers[0].customerTotal, 5650000);

  // When only 2N promo exists for a 1N query, returns MIN_STAY_NOT_MET with clear reason
  const promoOnly = resolveRoomRatesForStay(silkPathTrickyDetail.programs[1].prices[0].rows[0].rates, '2026-12-24', '2026-12-25', {
    program: silkPathTrickyDetail.programs[1]
  });
  assert.equal(promoOnly.status, 'MIN_STAY_NOT_MET');
  assert.match(promoOnly.reason, /Yêu cầu tối thiểu 2 đêm/);
});

// =========================================================================
// 2. T22-M01D: FOUR POINTS DA NANG MULTI-MARKET ACROSS ALL 4 LAYERS
// =========================================================================

test('v6.8.41 [T22-M01D Four Points 2+ Markets]: Keeps rawMarketLabel in program name (0 extra dropdown) synced across CtvTools -> ComboQuoteView -> QuotePdfBuilder -> QuoteShareClient', async (t) => {
  const dom = mountDomEnv();
  t.after(dom.cleanup);

  const { expandMixedMarketRoomRows, resolveBestRoomProgramForStay } = await import(__pUrl('src', 'PricingEngine.js'));
  const { openClientQuoteModal } = await import(__pUrl('src', 'views', 'CtvTools.js'));
  const { mountComboQuoteView } = await import(__pUrl('src', 'views', 'ComboQuoteView.js'));
  const { buildStayQuotePdfDocument, buildComboQuotePdfDocument } = await import(__pUrl('src', 'views', 'QuotePdfBuilder.js'));
  const { createQuoteDraftFingerprint } = await import(__pUrl('src', 'utils', 'QuoteShareClient.js'));

  const fpDetail = {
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
              colLabel: '19/02/2027 - 28/02/2027 · Khách Nội địa',
              amount: 2150000,
              unit: 'VND/room/night',
              cellStatus: 'PRICE',
              period: { periods: [{ from: '2027-02-19', to: '2027-02-28', conflict: false }], blackouts: [], days: '', weekdayCodes: [] }
            },
            {
              colLabel: '19/02/2027 - 28/02/2027 · Các thị trường khác',
              amount: 2250000,
              unit: 'VND/room/night',
              cellStatus: 'PRICE',
              period: { periods: [{ from: '2027-02-19', to: '2027-02-28', conflict: false }], blackouts: [], days: '', weekdayCodes: [] }
            },
            {
              colLabel: '19/02/2027 - 28/02/2027 · Thị trường Hàn Quốc',
              amount: 2350000,
              unit: 'VND/room/night',
              cellStatus: 'PRICE',
              period: { periods: [{ from: '2027-02-19', to: '2027-02-28', conflict: false }], blackouts: [], days: '', weekdayCodes: [] }
            }
          ]
        }]
      }]
    }]
  };

  // Multi-market expansion separates 3 distinct markets with zero collision!
  const expanded = expandMixedMarketRoomRows(fpDetail.programs[0].prices[0].rows, { program: fpDetail.programs[0] });
  assert.equal(expanded.length, 3, 'Must expand 3 distinct markets without collapsing non-domestic buckets');
  assert.equal(expanded[0].rawMarketLabel, 'Khách Nội địa');
  assert.equal(expanded[0].programDisplayTitle, 'COMMIT 2027 · Khách Nội địa');
  assert.equal(expanded[1].rawMarketLabel, 'Các thị trường khác');
  assert.equal(expanded[1].programDisplayTitle, 'COMMIT 2027 · Các thị trường khác');
  assert.equal(expanded[2].rawMarketLabel, 'Thị trường Hàn Quốc');
  assert.equal(expanded[2].programDisplayTitle, 'COMMIT 2027 · Thị trường Hàn Quốc');

  const bestRes = resolveBestRoomProgramForStay(fpDetail, {
    roomName: 'Superior City View',
    fromDate: '2027-02-19',
    toDate: '2027-02-22',
    rooms: 1
  });
  assert.equal(bestRes.eligiblePrograms.length, 3);
  assert.deepEqual(bestRes.eligiblePrograms.map((x) => x.stay.baseTotalPerRoom), [6450000, 6750000, 7050000]);

  // Layer 1: CtvTools shows rawMarketLabel directly inside program name & chips (no extra market dropdown!)
  openClientQuoteModal({
    hotel: fpDetail,
    detail: fpDetail,
    initial: { fromDate: '2027-02-19', toDate: '2027-02-22', rooms: 1, adults: 2 }
  });
  const visibleSelects = [...dom.doc.querySelectorAll('.tt-qb-stay-pane select')].filter((s) => !s.closest('[hidden]'));
  assert.equal(visibleSelects.length, 1, 'Must NOT add any separate market dropdown');
  const selects = visibleSelects;
  const progBadge = dom.doc.querySelector('[data-tt-quote-program-badge="1"]');
  assert.match(progBadge.textContent, /COMMIT 2027 · Khách Nội địa/);
  const stayPreviewText = dom.doc.querySelector('[data-tt-quote-preview-area="1"]').value;
  assert.match(stayPreviewText, /COMMIT 2027 · Khách Nội địa/);
  assert.match(stayPreviewText, /6\.450\.000đ/);

  // Switch dropdown to "Các thị trường khác" -> updates program name & price to 2.25M (6.75M/3N)
  const otherIdx = [...selects[0].options].findIndex((o) => o.textContent.includes('Các thị trường khác'));
  assert.ok(otherIdx >= 0);
  selects[0].value = selects[0].options[otherIdx].value;
  selects[0].onchange();
  assert.match(progBadge.textContent, /COMMIT 2027 · Các thị trường khác/);
  assert.match(dom.doc.querySelector('[data-tt-quote-preview-area="1"]').value, /6\.750\.000đ/);

  // Layer 2: ComboQuoteView also separates all markets & displays programDisplayTitle
  const comboHost = dom.doc.createElement('div');
  dom.doc.body.appendChild(comboHost);
  const combo = mountComboQuoteView(comboHost, {
    hotel: fpDetail,
    detail: fpDetail,
    initial: { fromDate: '2027-02-19', toDate: '2027-02-22', roomCount: 1, adults: 2, profit: { adult: '0' } }
  });
  const comboRoomSel = comboHost.querySelector('[data-combo-room-select="1"]');
  assert.equal(comboRoomSel.options.length, 3, 'ComboQuoteView must separate all 3 Four Points market options');
  assert.ok([...comboRoomSel.options].some((o) => o.textContent.includes('COMMIT 2027 · Khách Nội địa')));
  assert.ok([...comboRoomSel.options].some((o) => o.textContent.includes('COMMIT 2027 · Các thị trường khác')));
  assert.equal(combo.getSanitizedPayload().grandTotal, 6450000);

  // Switch Combo dropdown to Các thị trường khác -> 6.750.000đ + programDisplayTitle synced
  const comboOtherOpt = [...comboRoomSel.options].find((o) => o.textContent.includes('Các thị trường khác'));
  comboRoomSel.value = comboOtherOpt.value;
  comboRoomSel.onchange();
  assert.equal(combo.getSanitizedPayload().grandTotal, 6750000);
  assert.equal(combo.getSanitizedPayload().programDisplayTitle, 'COMMIT 2027 · Các thị trường khác');

  // Layer 3: QuotePdfBuilder carries programDisplayTitle in both Stay PDF and Combo PDF
  const stayPdfDom = buildStayQuotePdfDocument({
    vm: {
      hotelName: fpDetail.hotelName,
      province: 'Đà Nẵng',
      roomName: 'Superior City View',
      programTitle: 'COMMIT 2027',
      programDisplayTitle: 'COMMIT 2027 · Các thị trường khác',
      rawMarketLabel: 'Các thị trường khác',
      fromDate: '2027-02-19',
      toDate: '2027-02-22',
      nights: 3,
      rooms: 1,
      adults: 2,
      showRoomTotal: true,
      showGrandTotal: true,
      roomTotal: 6750000,
      roomPerNight: 2250000,
      grandTotal: 6750000
    },
    doc: dom.doc
  });
  assert.match(stayPdfDom.textContent, /COMMIT 2027 · Các thị trường khác/);

  const comboPdfDom = buildComboQuotePdfDocument({
    sanitizedPayload: combo.getSanitizedPayload(),
    doc: dom.doc
  });
  assert.match(comboPdfDom.textContent, /COMMIT 2027 · Các thị trường khác/);

  // Layer 4: QuoteShareClient fingerprint distinguishes Domestic vs Other Markets
  const fpDom = createQuoteDraftFingerprint({ hotelName: fpDetail.hotelName, programTitle: 'COMMIT 2027 · Khách Nội địa', marketLabel: 'Khách Nội địa', displayGrandTotal: '6.450.000đ' });
  const fpOther = createQuoteDraftFingerprint({ hotelName: fpDetail.hotelName, programTitle: 'COMMIT 2027 · Các thị trường khác', marketLabel: 'Các thị trường khác', displayGrandTotal: '6.750.000đ' });
  assert.notEqual(fpDom, fpOther);
  combo.destroy();
});

// =========================================================================
// 3. T21-M22D (P0 STOP SALE VILLA) & T21-M22C (GALA NOTE-ONLY)
// =========================================================================

test('v6.8.41 [T21-M22D Stop Sale Villa & T21-M22C Gala Note-Only]: Blocks Chốt & Copy for Villa in Stop Sale while keeping Hỏi Sales & allowing Deluxe; Gala adds 0đ', async (t) => {
  const dom = mountDomEnv();
  t.after(dom.cleanup);

  const { resolveRoomRatesForStay, quoteStay } = await import(__pUrl('src', 'PricingEngine.js'));
  const { openClientQuoteModal } = await import(__pUrl('src', 'views', 'CtvTools.js'));
  const { mountComboQuoteView } = await import(__pUrl('src', 'views', 'ComboQuoteView.js'));

  // 1. Parser extracts structured stopSales[] for Radisson Blu Villas 15/12/2026 - 15/01/2027
  const radissonRows = [
    ...makePrelude('PQ_RADISSON BLU RESORT PHÚ QUỐC 5*', '01/12/2026 - 31/03/2027'),
    [makeCell('COMMIT 2026-2027')],
    [makeCell('HẠNG PHÒNG'), makeCell('01/12/2026 - 31/01/2027')],
    [makeCell('Deluxe Garden View'), makeCell('2.430.000', 2430000)],
    [makeCell('2 Bedroom Pool Villa'), makeCell('8.500.000', 8500000)],
    [makeCell('Tình trạng bán')],
    [makeCell('Stop sale tất cả các hạng Villa từ 15/12/2026 - 15/01/2027')]
  ];
  const parsed = LocalParser.parse({
    gid: 959729455,
    title: 'PQ_RADISSON BLU RESORT PHÚ QUỐC 5*',
    hidden: false,
    rows: radissonRows,
    merges: []
  });
  assert.ok(parsed.stopSales.length >= 1, 'Parser must extract structured stopSales[]');
  const ss = parsed.stopSales[0];
  assert.equal(ss.scope, 'room');
  assert.equal(ss.roomTypeScope, 'villa');
  assert.equal(ss.fromDate, '2026-12-15');
  assert.equal(ss.toDate, '2027-01-15');

  const radissonDetail = {
    id: 'radisson-pq-959729455',
    gid: '959729455',
    hotelName: 'RADISSON BLU RESORT PHÚ QUỐC',
    province: 'Phú Quốc',
    stars: 5,
    status: 'PUBLISHED',
    stayPeriod: '01/12/2026 - 31/03/2027',
    stopSales: parsed.stopSales,
    programs: [{
      id: 'rb-commit',
      title: 'COMMIT 2026-2027',
      kind: 'commit',
      quoteMode: 'verified',
      market: 'domestic',
      segment: 'FIT',
      surcharges: [
        { text: 'Bữa tối Gala Giao thừa 31/12/2026 bắt buộc: 3.300.000đ/người lớn; Trẻ em 6-11 tuổi: 1.650.000đ/trẻ' }
      ],
      prices: [{
        rows: [
          {
            room: '2 Bedroom Pool Villa',
            occupancy: '4 NL',
            rates: [{
              colLabel: '01/12/2026 - 31/01/2027',
              amount: 8500000,
              unit: 'VND/villa/night',
              cellStatus: 'PRICE',
              period: { periods: [{ from: '2026-12-01', to: '2027-01-31', conflict: false }], blackouts: [], days: '', weekdayCodes: [] }
            }]
          },
          {
            room: 'Deluxe Garden View',
            occupancy: '2 NL',
            rates: [{
              colLabel: '01/12/2026 - 31/01/2027',
              amount: 2430000,
              unit: 'VND/room/night',
              cellStatus: 'PRICE',
              period: { periods: [{ from: '2026-12-01', to: '2027-01-31', conflict: false }], blackouts: [], days: '', weekdayCodes: [] }
            }]
          }
        ]
      }]
    }]
  };

  // 2. Engine: Villa on 30/12/2026 - 01/01/2027 -> STOP_SALE; Deluxe on same dates -> EXACT!
  const villaRes = resolveRoomRatesForStay(radissonDetail.programs[0].prices[0].rows[0].rates, '2026-12-30', '2027-01-01', {
    detail: radissonDetail,
    program: radissonDetail.programs[0],
    roomRow: radissonDetail.programs[0].prices[0].rows[0],
    roomName: '2 Bedroom Pool Villa',
    isVilla: true
  });
  assert.equal(villaRes.status, 'STOP_SALE');
  assert.equal(villaRes.stopSaleBlocked, true);
  assert.deepEqual(villaRes.stopSaleNights, ['2026-12-30', '2026-12-31']);

  const deluxeRes = resolveRoomRatesForStay(radissonDetail.programs[0].prices[0].rows[1].rates, '2026-12-30', '2027-01-01', {
    detail: radissonDetail,
    program: radissonDetail.programs[0],
    roomRow: radissonDetail.programs[0].prices[0].rows[1],
    roomName: 'Deluxe Garden View',
    isVilla: false
  });
  assert.equal(deluxeRes.status, 'EXACT');
  assert.equal(deluxeRes.baseTotalPerRoom, 4860000);

  // quoteStay skips Stop Sale Villa and only offers Deluxe
  const qStay = quoteStay(radissonDetail, { from: '2026-12-30', to: '2027-01-01', rooms: 1, adults: 2, market: 'domestic', segment: 'FIT', markup: 0 }, { allowReference: true });
  assert.equal(qStay.ok, true);
  assert.equal(qStay.offers.length, 1);
  assert.equal(qStay.offers[0].room, 'Deluxe Garden View');
  assert.ok(qStay.issues.some((i) => i.code === 'STOP_SELL' && i.room === '2 Bedroom Pool Villa'));

  // 3. CtvTools UI: Villa in Stop Sale locks Copy & Confirm, keeps Hỏi Sales enabled; Deluxe works + Gala 3.300k is NOTE-ONLY (0đ added)
  let salesAsked = 0;
  openClientQuoteModal({
    hotel: radissonDetail,
    detail: radissonDetail,
    initial: { fromDate: '2026-12-30', toDate: '2027-01-01', roomName: '2 Bedroom Pool Villa', rooms: 1, adults: 2 },
    onAskSales: () => { salesAsked += 1; }
  });
  assert.equal(dom.doc.querySelector('[data-tt-copy-quote-zalo="1"]').disabled, true, 'Stop Sale Villa must disable Copy');
  assert.equal(dom.doc.querySelector('[data-tt-confirm-booking-sales="1"]').disabled, true, 'Stop Sale Villa must disable Confirm');
  const askSalesBtn = dom.doc.querySelector('[data-tt-ask-sales-blocked="1"]');
  assert.ok(askSalesBtn && !askSalesBtn.disabled, 'Stop Sale Villa must keep Hỏi Sales enabled');
  askSalesBtn.onclick();
  assert.equal(salesAsked, 1);

  // Switch to Deluxe -> unlocked, room total = 4.860.000đ (0đ Gala added!), Gala 3.300k shown as note only!
  const sel = dom.doc.querySelector('.tt-qb-stay-pane select');
  const delIdx = [...sel.options].findIndex((o) => o.textContent.includes('Deluxe Garden View'));
  sel.value = sel.options[delIdx].value;
  sel.onchange();
  assert.equal(dom.doc.querySelector('[data-tt-copy-quote-zalo="1"]').disabled, false, 'Deluxe room NOT in Villa Stop Sale must stay sellable');
  assert.equal(dom.doc.querySelector('[data-tt-confirm-booking-sales="1"]').disabled, false);
  const delText = dom.doc.querySelector('[data-tt-quote-preview-area="1"]').value;
  assert.match(delText, /4\.860\.000đ/, 'Grand total must stay 4.860.000đ (0đ Gala added)');
  assert.match(delText, /Lưu ý bữa tối Gala/);
  assert.match(delText, /3\.300\.000/);

  // 4. ComboQuoteView also blocks Stop Sale Villa (Copy & Confirm disabled, Hỏi Sales enabled!)
  const comboHost = dom.doc.createElement('div');
  dom.doc.body.appendChild(comboHost);
  const combo = mountComboQuoteView(comboHost, {
    hotel: radissonDetail,
    detail: radissonDetail,
    initial: { fromDate: '2026-12-30', toDate: '2027-01-01', roomName: '2 Bedroom Pool Villa', roomCount: 1, adults: 2, profit: { adult: '0' } }
  });
  assert.equal(combo.getSanitizedPayload().canFinalizeClientQuote, false);
  assert.equal(comboHost.querySelector('[data-combo-copy-zalo="1"]').disabled, true);
  assert.equal(comboHost.querySelector('[data-combo-confirm-booking-sales="1"]').disabled, true);
  assert.equal(comboHost.querySelector('[data-combo-ask-sales="1"]').disabled, false);
  combo.destroy();
});

// =========================================================================
// 4. T21-M09 (BENEFITS), T21-M21 (CHILD 6-11 BREAKFAST & >=12 AUTO-ADULT)
// =========================================================================

test('v6.8.41 [T21-M09 Benefits & T21-M21 Child 6-11 Breakfast & >=12t Adult]: Filters Sheraton 1/2/3N + Shilla Corner Suite/Deluxe, never defaults 6-11t breakfast to 0đ, auto-promotes >=12t', async (t) => {
  const dom = mountDomEnv();
  t.after(dom.cleanup);

  const { evaluateChildSurcharges } = await import(__pUrl('src', 'PricingEngine.js'));
  const { extractPoliciesForQuote, openClientQuoteModal } = await import(__pUrl('src', 'views', 'CtvTools.js'));
  const { mountComboQuoteView } = await import(__pUrl('src', 'views', 'ComboQuoteView.js'));

  // 1. Sheraton Grand Đà Nẵng 1N / 2N / 3N benefits filtering
  const sheratonDetail = {
    id: 'sheraton-dn',
    hotelName: 'Sheraton Grand Đà Nẵng Resort',
    province: 'Đà Nẵng',
    stars: 5,
    programs: [{
      id: 'sh-2027',
      title: 'PROMOTION 2027',
      kind: 'promo',
      includes: [
        { text: 'Buffet sáng hàng ngày tại nhà hàng Table 88' },
        { text: 'Tặng 1 set trà chiều cho khách ở từ 2 đêm liên tiếp', requirement: { minNights: 2 } },
        {
          text: 'Miễn phí nâng 1 hạng phòng cho khách ở từ 3 đêm',
          requirement: {
            minNights: 3,
            upgradeMap: {
              'Deluxe': 'Deluxe Pool View',
              'Deluxe Pool View': 'Deluxe Ocean View'
            }
          }
        }
      ],
      children: [
        { text: 'Trẻ em 6 - 11 tuổi: ngủ chung giường bố mẹ, phụ thu bữa sáng 288.000đ/trẻ/đêm' }
      ],
      prices: [{
        rows: [{
          room: 'Deluxe',
          occupancy: '2 NL + 2 TE',
          rates: [{
            colLabel: '01/01/2027 - 31/12/2027',
            amount: 3300000,
            unit: 'VND/room/night',
            cellStatus: 'PRICE',
            period: { periods: [{ from: '2027-01-01', to: '2027-12-31', conflict: false }], blackouts: [], days: '', weekdayCodes: [] }
          }]
        }]
      }]
    }]
  };

  const pol1N = extractPoliciesForQuote(sheratonDetail, { preferredProgramTitle: 'PROMOTION 2027', stayNights: 1, roomName: 'Deluxe' });
  assert.ok(pol1N.includes.some((l) => /Buffet sáng/i.test(l)), '1N must keep shared Buffet sáng');
  assert.equal(pol1N.includes.some((l) => /trà chiều/i.test(l)), false, '1N must NOT show afternoon tea');
  assert.equal(pol1N.includes.some((l) => /nâng 1 hạng/i.test(l)), false, '1N must NOT show upgrade');

  const pol2N = extractPoliciesForQuote(sheratonDetail, { preferredProgramTitle: 'PROMOTION 2027', stayNights: 2, roomName: 'Deluxe' });
  assert.ok(pol2N.includes.some((l) => /Buffet sáng/i.test(l)));
  assert.ok(pol2N.includes.some((l) => /trà chiều/i.test(l)), '2N must show afternoon tea');
  assert.equal(pol2N.includes.some((l) => /nâng 1 hạng/i.test(l)), false, '2N must NOT show 3N upgrade');

  const pol3N = extractPoliciesForQuote(sheratonDetail, { preferredProgramTitle: 'PROMOTION 2027', stayNights: 3, roomName: 'Deluxe' });
  assert.ok(pol3N.includes.some((l) => /Buffet sáng/i.test(l)), '3N upgrade must NOT cut shared Buffet sáng');
  assert.ok(pol3N.includes.some((l) => /trà chiều/i.test(l)));
  assert.ok(pol3N.includes.some((l) => /Deluxe Pool View/i.test(l)), '3N must map Deluxe -> Deluxe Pool View');

  // 2. Shilla Monogram Corner Suite+ Monogram Lounge & Deluxe+ >=2N F&B 500k (no cross-year bleed)
  const shillaDetail = {
    id: 'shilla-qn',
    hotelName: 'Shilla Monogram Quảng Nam Đà Nẵng',
    programs: [{
      id: 'sm-2027',
      title: 'COMMIT 2027',
      kind: 'commit',
      includes: [
        { text: 'Buffet sáng hàng ngày' },
        { text: 'Quyền lợi Monogram Lounge áp dụng từ hạng Corner Suite trở lên' },
        { text: 'Tặng F&B credit 500.000đ cho hạng Deluxe trở lên lưu trú từ 2 đêm' },
        { text: 'Ưu đãi năm 2026 tặng đón tiễn sân bay' }
      ]
    }]
  };
  const smCorner2N = extractPoliciesForQuote(shillaDetail, { preferredProgramTitle: 'COMMIT 2027', stayNights: 2, roomName: 'Corner Suite' });
  assert.ok(smCorner2N.includes.some((l) => /Monogram Lounge/i.test(l)));
  assert.ok(smCorner2N.includes.some((l) => /500\.000đ/i.test(l)));
  assert.equal(smCorner2N.includes.some((l) => /2026/.test(l)), false, 'Must NEVER pull 2026 benefit into 2027');

  const smDeluxe2N = extractPoliciesForQuote(shillaDetail, { preferredProgramTitle: 'COMMIT 2027', stayNights: 2, roomName: 'Deluxe' });
  assert.equal(smDeluxe2N.includes.some((l) => /Monogram Lounge/i.test(l)), false, 'Deluxe must NOT receive Corner Suite+ Monogram Lounge');
  assert.ok(smDeluxe2N.includes.some((l) => /500\.000đ/i.test(l)), 'Deluxe >=2N must receive F&B 500k');

  const smDeluxe1N = extractPoliciesForQuote(shillaDetail, { preferredProgramTitle: 'COMMIT 2027', stayNights: 1, roomName: 'Deluxe' });
  assert.equal(smDeluxe1N.includes.some((l) => /500\.000đ/i.test(l)), false, 'Deluxe 1N must NOT receive >=2N F&B 500k');

  // 3. Child 6-11 breakfast surcharge (288k/trẻ/đêm) NEVER defaults to 0đ when unconfirmed
  const bfUnconf = evaluateChildSurcharges({
    declaredChildren: 1,
    rawChildAges: ['8'],
    nights: 2,
    policyLines: sheratonDetail.programs[0].children
  });
  assert.equal(bfUnconf.status, 'UNCONFIRMED');
  assert.equal(bfUnconf.childSurchargeTotal, null);
  assert.equal(bfUnconf.reason, 'CHILD_BREAKFAST_CONFIRMATION_REQUIRED');
  assert.match(bfUnconf.note, /288\.000đ/);

  const bfIncl = evaluateChildSurcharges({
    declaredChildren: 1,
    rawChildAges: ['8'],
    nights: 2,
    policyLines: sheratonDetail.programs[0].children,
    childBreakfastChoice: 'include'
  });
  assert.equal(bfIncl.status, 'CONFIRMED');
  assert.equal(bfIncl.childSurchargeTotal, 576000);

  const bfExcl = evaluateChildSurcharges({
    declaredChildren: 1,
    rawChildAges: ['8'],
    nights: 2,
    policyLines: sheratonDetail.programs[0].children,
    childBreakfastChoice: 'exclude'
  });
  assert.equal(bfExcl.status, 'CONFIRMED');
  assert.equal(bfExcl.childSurchargeTotal, 0);

  // CtvTools UI shows breakfast choice selector & auto-promotes >=12 tuổi to Adult!
  openClientQuoteModal({
    hotel: sheratonDetail,
    detail: sheratonDetail,
    initial: { fromDate: '2027-03-10', toDate: '2027-03-12', rooms: 1, adults: 1, children: 2, childAges: '8, 13' }
  });
  const paxInputs = [...dom.doc.querySelectorAll('.tt-qb-pax-row input[type="number"]')];
  assert.equal(paxInputs[1].value, '2', 'CtvTools must auto-promote 13yo to Adult (1 -> 2 NL)');
  assert.equal(paxInputs[2].value, '1', 'CtvTools must update remaining children count (2 -> 1 TE)');
  assert.equal(dom.doc.querySelector('[data-tt-quote-child-ages-input="1"]').value, '8');

  const bfSelect = dom.doc.querySelector('[data-tt-child-breakfast-select="1"]');
  assert.ok(bfSelect && !dom.doc.querySelector('[data-tt-child-breakfast-wrap="1"]').hidden, 'Breakfast selector must be visible for 8yo child');
  bfSelect.value = 'include';
  bfSelect.onchange();
  assert.match(dom.doc.querySelector('[data-tt-quote-preview-area="1"]').value, /576\.000đ/);

  // ComboQuoteView auto-promotes >=12yo on onchange / onblur / promote button without requiring delete & re-type
  const comboHost = dom.doc.createElement('div');
  dom.doc.body.appendChild(comboHost);
  const combo = mountComboQuoteView(comboHost, {
    hotel: sheratonDetail,
    detail: sheratonDetail,
    initial: { fromDate: '2027-03-10', toDate: '2027-03-12', roomCount: 1, adults: 2, children: 2, childAges: '6, 8', profit: { adult: '0' } }
  });
  const comboAgeBox = comboHost.querySelector('[data-combo-child-ages-shared="1"]');
  comboAgeBox.value = '13, 8';
  comboAgeBox.onchange();
  assert.equal(combo.getState().rooms[0].adults, 3, 'ComboQuoteView must auto-promote 13yo to Adult on change');
  assert.equal(combo.getState().rooms[0].children.length, 1);
  assert.equal(combo.getState().rooms[0].children[0].age, 8);
  combo.destroy();
});

// =========================================================================
// 5. M19A/B (ROOMCOUNT & STALE ISOLATION), M22A/B (FIT >=9 & CAPACITY), M05 & M04.4
// =========================================================================

test('v6.8.41 [M19A/B, M22A/B, T22-M05 & T21-M04.4]: Syncs roomCount, isolates stale per service, enforces FIT >=9 & Capacity locks, renders 1-line label & swapped buttons, zero emoji', async (t) => {
  const dom = mountDomEnv();
  t.after(dom.cleanup);

  const { computeComboQuote } = await import(__pUrl('src', 'ComboEngine.js'));
  const { openClientQuoteModal } = await import(__pUrl('src', 'views', 'CtvTools.js'));
  const { mountComboQuoteView } = await import(__pUrl('src', 'views', 'ComboQuoteView.js'));

  const sampleHotel = {
    id: 'h-ux',
    hotelName: 'Radisson Blu Resort Cam Ranh',
    province: 'Khánh Hòa',
    stars: 5,
    status: 'PUBLISHED',
    programs: [{
      id: 'p-fit',
      title: 'COMMIT 2027',
      kind: 'commit',
      segment: 'FIT',
      prices: [{
        rows: [
          {
            room: 'Deluxe Ocean View',
            occupancy: { maxAdults: 2, maxChildren: 2, maxGuests: 4 },
            rates: [{
              colLabel: '01/01/2027 - 31/12/2027',
              amount: 2500000,
              unit: 'VND/room/night',
              cellStatus: 'PRICE',
              period: { periods: [{ from: '2027-01-01', to: '2027-12-31', conflict: false }], blackouts: [], days: '', weekdayCodes: [] }
            }]
          },
          {
            room: 'Executive Suite',
            occupancy: { maxAdults: 2, maxChildren: 2, maxGuests: 4 },
            rates: [{
              colLabel: '01/01/2027 - 31/12/2027',
              amount: 4000000,
              unit: 'VND/room/night',
              cellStatus: 'PRICE',
              period: { periods: [{ from: '2027-01-01', to: '2027-12-31', conflict: false }], blackouts: [], days: '', weekdayCodes: [] }
            }]
          }
        ]
      }]
    }]
  };

  // M19A + T22-M05 + T21-M04.4 in CtvTools
  openClientQuoteModal({
    hotel: sampleHotel,
    detail: sampleHotel,
    initial: { fromDate: '2027-04-10', toDate: '2027-04-12', rooms: 3, adults: 6, children: 0 }
  });

  // T22-M05: 1-line label "Hạng phòng chính (bấm để thay đổi)" with .tt-label-hint
  const mainRoomLbl = dom.doc.querySelector('.tt-qb-stay-pane .tt-room-main-label');
  assert.ok(mainRoomLbl, 'CtvTools must render .tt-room-main-label');
  assert.equal(mainRoomLbl.textContent.trim(), 'Hạng phòng chính (bấm để thay đổi)');
  assert.equal(mainRoomLbl.querySelector('.tt-label-hint')?.textContent.trim(), '(bấm để thay đổi)');

  // Changing main room replaces current room, does NOT increase rooms count!
  const staySel = dom.doc.querySelector('.tt-qb-stay-pane select');
  staySel.value = '1';
  staySel.onchange();
  assert.equal(dom.doc.querySelectorAll('.tt-qb-pax-row input[type="number"]')[0].value, '3', 'Switching main room must keep rooms=3, never add extra room');

  // T21-M04.4: CSS order places Copy Left (1) / Confirm Right (2) & confirm modal places Hủy Left / Xác nhận Right
  const stayCss = dom.doc.getElementById('tt-quote-modal-v68-styles').textContent;
  assert.match(stayCss, /\[data-tt-copy-quote-zalo="1"\]\s*\{\s*order:\s*1;/);
  assert.match(stayCss, /\[data-tt-confirm-booking-sales="1"\]\s*\{\s*order:\s*2;/);
  dom.doc.querySelector('[data-tt-confirm-booking-sales="1"]').onclick();
  const confirmPanelBtns = [...dom.doc.querySelectorAll('[data-tt-confirm-booking-panel="1"] button')].map((b) => b.textContent.trim());
  assert.deepEqual(confirmPanelBtns, ['Hủy', 'Xác nhận chốt đơn & gửi Sales'], 'Confirm dialog must put Hủy Left / Xác nhận Right');
  dom.doc.querySelector('[data-tt-confirm-booking-cancel="1"]').onclick();

  // M19A: Switching Tra kỳ nghỉ (3 rooms) -> Tính combo preserves roomCount = 3!
  dom.doc.querySelector('[data-tt-switch-to-combo="1"]').onclick();
  const comboPane = dom.doc.querySelector('.tt-qb-combo-pane');
  assert.equal(comboPane.querySelector('[data-combo-room-qty="1"]').value, '3', 'M19A: Combo must inherit roomCount=3 from Tra kỳ nghỉ');
  const comboMainLbl = comboPane.querySelector('.tt-room-main-label');
  assert.ok(comboMainLbl, 'ComboQuoteView must render .tt-room-main-label');
  assert.equal(comboMainLbl.textContent.trim(), 'Hạng phòng chính (bấm để thay đổi)');
  assert.equal(comboMainLbl.querySelector('.tt-label-hint')?.textContent.trim(), '(bấm để thay đổi)');

  // M19B: Isolated stale warnings — adding Transfer after entering Flight fare MUST NOT mark Flight stale!
  const comboHost = dom.doc.createElement('div');
  dom.doc.body.appendChild(comboHost);
  const combo = mountComboQuoteView(comboHost, {
    hotel: sampleHotel,
    detail: sampleHotel,
    initial: { fromDate: '2027-04-10', toDate: '2027-04-12', roomCount: 1, adults: 2, profit: { adult: '100.000' } }
  });
  const flToggle = comboHost.querySelector('[data-combo-flight-toggle="1"]');
  flToggle.checked = true;
  flToggle.onchange();
  const flAdult = comboHost.querySelector('[data-combo-flight-adult="1"]');
  flAdult.value = '2.000.000';
  flAdult.oninput();
  assert.equal(combo.getComboResult().staleFields.length, 0);

  // Now enable Transfer & type transfer amount -> Flight MUST NOT become stale!
  const trToggle = comboHost.querySelector('[data-combo-transfer-toggle="1"]');
  trToggle.checked = true;
  trToggle.onchange();
  assert.equal(combo.getComboResult().staleFields.some((s) => s.code === 'flight_stale'), false, 'M19B: Toggling Transfer MUST NOT make Flight stale');
  const trAmt = comboHost.querySelector('[data-combo-transfer-amount="1"]');
  trAmt.value = '600.000';
  trAmt.oninput();
  assert.equal(combo.getComboResult().staleFields.length, 0, 'M19B: Entering Transfer amount MUST NOT make Flight stale');

  // Verify ComboEngine direct call with isolated signatures
  const directRes = computeComboQuote({
    hotelId: 'h-ux',
    fromDate: '2027-04-10',
    toDate: '2027-04-12',
    rooms: [{ roomName: 'Deluxe Ocean View', adults: 2, roomCost: 5000000 }],
    flight: { enabled: true, adultFare: 2000000, lastConfirmedSignature: combo.getComboResult().flightSignature },
    transfer: { enabled: true, direction: 'pickup', route: 'CXR - Hotel', totalAmount: 600000 },
    profit: { adult: 0 }
  });
  assert.equal(directRes.staleFields.length, 0);

  // Combo confirm modal: Hủy left / Xác nhận right
  comboHost.querySelector('[data-combo-confirm-booking-sales="1"]').onclick();
  const comboConfirmBtns = [...comboHost.querySelectorAll('[data-combo-confirm-booking-panel="1"] button')].map((b) => b.textContent.trim());
  assert.deepEqual(comboConfirmBtns, ['Hủy', 'Xác nhận chốt đơn & gửi Sales']);

  // M22A: FIT >= 9 rooms blocks finalize & keeps Hỏi Sales!
  openClientQuoteModal({
    hotel: sampleHotel,
    detail: sampleHotel,
    initial: { fromDate: '2027-04-10', toDate: '2027-04-12', rooms: 9, adults: 18, children: 0 }
  });
  assert.equal(dom.doc.querySelector('[data-tt-confirm-booking-sales="1"]').disabled, true, 'M22A: FIT >= 9 rooms must block Confirm');
  assert.equal(dom.doc.querySelector('[data-tt-copy-quote-zalo="1"]').disabled, true, 'M22A: FIT >= 9 rooms must block Copy');
  assert.match(dom.doc.querySelector('[data-tt-surcharge-lock-banner="1"]').textContent, /9 phòng|FIT|GIT/);
  assert.ok(dom.doc.querySelector('[data-tt-ask-sales-blocked="1"]'));

  // M22B: CAPACITY_EXCEEDED uniformly locks Copy/PDF/Share/Confirm in CtvTools
  openClientQuoteModal({
    hotel: sampleHotel,
    detail: sampleHotel,
    initial: { fromDate: '2027-04-10', toDate: '2027-04-12', rooms: 1, adults: 4, children: 0 }
  });
  assert.equal(dom.doc.querySelector('[data-tt-copy-quote-zalo="1"]').disabled, true, 'M22B: CAPACITY_EXCEEDED must lock Copy');
  assert.equal(dom.doc.querySelector('[data-tt-confirm-booking-sales="1"]').disabled, true, 'M22B: CAPACITY_EXCEEDED must lock Confirm');
  assert.ok(dom.doc.querySelector('[data-tt-ask-sales-blocked="1"]'));

  combo.destroy();

  // Zero Unicode Emoji invariant across all owned files
  const emojiRx = /\p{Extended_Pictographic}/u;
  const filesToCheck = [
    'src/Parser.js',
    'src/PricingEngine.js',
    'src/ComboEngine.js',
    'src/views/CtvTools.js',
    'src/views/ComboQuoteView.js',
    'src/views/QuotePdfBuilder.js',
    'src/utils/QuoteShareClient.js',
    'tests/v6841_pricing_silkpath_fourpoints_stopsale.test.cjs'
  ];
  for (const rel of filesToCheck) {
    const content = fs.readFileSync(__pRepo(rel), 'utf8');
    assert.equal(emojiRx.test(content), false, `Disallowed Unicode Emoji found in ${rel}`);
  }
});
