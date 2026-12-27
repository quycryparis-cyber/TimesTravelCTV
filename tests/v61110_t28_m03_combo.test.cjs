'use strict';

/**
 * v6.11.10 (Đợt 3 — T28-M03 w3-combo-stay):
 * 1. HotelSearchPicker & ComboQuoteView NCC autocomplete ("Banyan", diacritic/case-insensitive, acronym, NCC code) + Stay inheritance.
 * 2. Manual-style calculation matching IMG_04 (Mobile) & IMG_05 (Desktop):
 *    - Hotel "Giá phòng/đêm" + "× 2 phòng × 1 đêm = 7.400.000đ", multi-night varying rates grouped honestly (3.4M + 4.9M + 3.4M = 11.7M/3N),
 *    - "+ Thêm hạng phòng" (Alternative split vs Combined sum) + "+ Phụ thu",
 *    - Flight 1-way / Round-trip + optional times (HAN -> DAD 08:30-09:50, DAD -> HAN 17:00-18:20) + "Giá vé/người" + "× 4 NL = 4.800.000đ",
 *    - 4 add buttons (+ Khách sạn, + Vé máy bay, + Xe, + Dịch vụ) & "Tổng dịch vụ".
 * 3. [3.1] Zero "%" profit mode, 3 VND inputs (NL/TE/EB) on 1 row without spinners/steppers, 6 quick presets (0đ..+500k) replacing active group,
 *    exact 1 profit calculation line ("50.000đ × 4 NL = 200.000đ"), label "Giá combo" ("3.100.000đ/người") without duplicate totals, Desktop 2-col & Mobile bar.
 * 4. [3.2] A6 Share Link floating <dialog> overlay from Combo & Stay: preserves 100% form state on close & blocks missing/0đ price.
 * 5. T27-M05 Stay regression (Colline Đà Lạt 07/01/2027): zero empty photo placeholder box before hotel card or room checkboxes.
 * 6. Static hygiene across all 6 owned files: Zero Unicode Emoji, Zero CDN, Zero legacy github.io domain.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readSrc = (...parts) => fs.readFileSync(resolveRepo(...parts), 'utf8');

function makeDomEnv(url = 'https://ctv.timestravel.vn/', width = 1280, height = 900) {
  const win = new Window({ url, width, height });
  win.innerWidth = width;
  win.innerHeight = height;

  const keys = [
    'window', 'document', 'navigator', 'localStorage', 'sessionStorage',
    'HTMLElement', 'Node', 'Event', 'CustomEvent'
  ];
  const prev = new Map();
  for (const k of keys) prev.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
  for (const k of keys) {
    Object.defineProperty(globalThis, k, {
      value: k === 'window' ? win : win[k],
      configurable: true,
      writable: true
    });
  }

  const showModalCalls = [];
  const origCreateElement = win.document.createElement.bind(win.document);
  win.document.createElement = function patchedCreateElement(tag, opts) {
    const node = origCreateElement(tag, opts);
    if (String(tag).toLowerCase() === 'dialog') {
      node.showModal = function mockShowModal() {
        this.open = true;
        this.setAttribute('open', '');
        showModalCalls.push(this.id || this.className || 'dialog');
      };
      node.close = function mockClose() {
        this.open = false;
        this.removeAttribute('open');
      };
    }
    return node;
  };

  win.document.body.innerHTML =
    '<dialog id="tt-quote-builder-modal"><h2 id="tt-quote-builder-title"></h2><div id="tt-quote-builder-body"></div></dialog>';
  const dlg = win.document.getElementById('tt-quote-builder-modal');
  dlg.showModal = function () {
    this.open = true;
    this.setAttribute('open', '');
    showModalCalls.push(this.id);
  };
  dlg.close = function () {
    this.open = false;
    this.removeAttribute('open');
  };

  return {
    win,
    doc: win.document,
    dlg,
    showModalCalls,
    cleanup() {
      for (const [k, d] of prev.entries()) {
        if (d) Object.defineProperty(globalThis, k, d);
        else delete globalThis[k];
      }
      try { win.close(); } catch (_) {}
    }
  };
}

const SAMPLE_CATALOG = [
  {
    id: 'h-banyan-langco',
    supplierCode: 'BTLC01',
    hotelName: 'Banyan Tree Lăng Cô',
    fullHotelName: 'Banyan Tree Lăng Cô Resort 5*',
    province: 'Thừa Thiên Huế',
    area: 'Miền Trung',
    stars: 5,
    aliases: ['Banyan Lang Co', 'Laguna Lang Co']
  },
  {
    id: 'h-shilla-dn',
    supplierCode: 'SHILLA05',
    hotelName: 'Shilla Monogram 5*',
    fullHotelName: 'Shilla Monogram Quảng Nam Đà Nẵng 5*',
    province: 'Quảng Nam',
    area: 'Miền Trung',
    stars: 5
  },
  {
    id: 'h-colline-dl',
    supplierCode: 'COLLINE04',
    hotelName: 'Hôtel Colline Đà Lạt',
    fullHotelName: 'Hôtel Colline Đà Lạt 4*',
    province: 'Lâm Đồng',
    area: 'Tây Nguyên',
    stars: 4
  }
];

const BANYAN_DETAIL = {
  id: 'h-banyan-langco',
  hotelName: 'Banyan Tree Lăng Cô Resort 5*',
  province: 'Thừa Thiên Huế',
  stars: 5,
  programs: [{
    id: 'p-bt-2027',
    title: 'CTKM 2027',
    kind: 'promo',
    prices: [{
      rows: [
        {
          room: 'Lagoon Pool Villa',
          rates: [{
            amount: 9500000,
            unit: 'VND/villa/night',
            cellStatus: 'PRICE',
            colLabel: '01/01/2026 - 31/12/2027',
            period: { periods: [{ from: '2026-01-01', to: '2027-12-31' }], blackouts: [], weekdayCodes: [] }
          }]
        },
        {
          room: 'Beach Pool Villa',
          rates: [{
            amount: 12500000,
            unit: 'VND/villa/night',
            cellStatus: 'PRICE',
            colLabel: '01/01/2026 - 31/12/2027',
            period: { periods: [{ from: '2026-01-01', to: '2027-12-31' }], blackouts: [], weekdayCodes: [] }
          }]
        }
      ]
    }]
  }]
};

test('v6.11.10 [1/6] HotelSearchPicker & ComboQuoteView: typing "Banyan" / acronym / NCC code suggests exact catalog hotel & loads real rooms (0 fake Deluxe)', async (t) => {
  const env = makeDomEnv();
  t.after(env.cleanup);

  const { filterHotelsByQuery } = await importEsm('src', 'utils', 'HotelSearchPicker.js');
  const { mountComboQuoteView } = await importEsm('src', 'views', 'ComboQuoteView.js');

  // 1. Direct query tests: substring, diacritic-insensitive, acronym, NCC code
  assert.equal(filterHotelsByQuery(SAMPLE_CATALOG, 'Banyan')[0]?.id, 'h-banyan-langco');
  assert.equal(filterHotelsByQuery(SAMPLE_CATALOG, 'lang co')[0]?.id, 'h-banyan-langco');
  assert.equal(filterHotelsByQuery(SAMPLE_CATALOG, 'BTLC01')[0]?.id, 'h-banyan-langco');
  assert.equal(filterHotelsByQuery(SAMPLE_CATALOG, 'btlc')[0]?.id, 'h-banyan-langco');
  assert.equal(filterHotelsByQuery(SAMPLE_CATALOG, 'SHILLA05')[0]?.id, 'h-shilla-dn');

  // 2. Typing "Banyan" in ComboQuoteView combobox immediately opens suggestions & loads Banyan detail on select
  const host = env.doc.createElement('div');
  env.doc.body.appendChild(host);
  const combo = mountComboQuoteView(host, {
    ignoreStoredHandoff: true,
    hotels: SAMPLE_CATALOG,
    loadDetail: async (id) => (id === 'h-banyan-langco' ? BANYAN_DETAIL : null),
    initial: { fromDate: '2026-12-27', toDate: '2026-12-28', rooms: 1, adults: 2 }
  });
  t.after(() => combo.destroy());

  const hotelInp = host.querySelector('[data-combo-hotel-name="1"]');
  assert.ok(hotelInp, 'Unified Khách sạn / Điểm đến combobox input must exist');
  hotelInp.value = 'Banyan';
  hotelInp.dispatchEvent(new env.win.Event('input', { bubbles: true }));

  const optBanyan = host.querySelector('.tt-hsp-item[data-hotel-id="h-banyan-langco"]');
  assert.ok(optBanyan, 'Typing "Banyan" must render Banyan Tree Lăng Cô option in suggestion dropdown');
  assert.match(optBanyan.textContent, /Banyan Tree Lăng Cô/);
  assert.match(optBanyan.textContent, /BTLC01/);

  optBanyan.dispatchEvent(new env.win.Event('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(combo.getState().hotelId, 'h-banyan-langco');
  assert.equal(combo.getState().rooms[0].roomName, 'Lagoon Pool Villa');
  assert.equal(combo.getComboResult().componentTotals.room, 9500000);
  assert.doesNotMatch(host.textContent, /\bDeluxe\b/);
});

test('v6.11.10 [2/6] Manual-style calculation (IMG_04/IMG_05): 2 rooms × 1N (7.4M) + Round-trip flight 4 NL (4.8M) = 12.2M + 200k profit = 12.4M (3.1M/pax), multi-night differing rates & Alternative vs Combined rooms', async (t) => {
  const env = makeDomEnv();
  t.after(env.cleanup);

  const { summarizeNightlyRateGroups } = await importEsm('src', 'ComboEngine.js');
  const { mountComboQuoteView } = await importEsm('src', 'views', 'ComboQuoteView.js');

  // A. Pure multi-night differing rates helper: 3.400k + 4.900k + 3.400k = 11.700.000đ/room/3N (2 rooms = 23.400.000đ)
  const multi1 = summarizeNightlyRateGroups([3400000, 4900000, 3400000], 1);
  assert.equal(multi1.isUniform, false);
  assert.equal(multi1.totalNights, 3);
  assert.equal(multi1.perRoomTotal, 11700000);
  assert.equal(multi1.grandTotal, 11700000);
  assert.equal(multi1.groups.length, 2);
  assert.equal(multi1.groups[0].rate, 3400000);
  assert.equal(multi1.groups[0].nights, 2);
  assert.equal(multi1.groups[1].rate, 4900000);
  assert.equal(multi1.groups[1].nights, 1);
  assert.match(multi1.formulaFull, /3\.400\.000đ × 2 đêm \+ 4\.900\.000đ × 1 đêm = 11\.700\.000đ/);

  const multi2 = summarizeNightlyRateGroups([3400000, 4900000, 3400000], 2);
  assert.equal(multi2.grandTotal, 23400000);
  assert.match(multi2.formulaFull, /× 2 phòng = 23\.400\.000đ/);

  // B. Full IMG_04 / IMG_05 sample in ComboQuoteView
  const host = env.doc.createElement('div');
  env.doc.body.appendChild(host);
  const combo = mountComboQuoteView(host, {
    ignoreStoredHandoff: true,
    canManageProfit: true,
    initial: {
      hotelName: 'Shilla Monogram 5*',
      fromDate: '2026-12-27',
      toDate: '2026-12-28',
      rooms: [{
        roomName: 'Superior Partial Ocean View',
        programTitle: 'CTKM',
        roomsCount: 2,
        adults: 4,
        nightlyRates: [{ date: '2026-12-27', rate: 3700000 }],
        roomCost: '7.400.000',
        manualRoomCost: true
      }],
      flight: {
        enabled: true,
        tripType: 'roundtrip',
        route: 'HAN → DAD',
        returnRoute: 'DAD → HAN',
        outboundDepTime: '08:30',
        outboundArrTime: '09:50',
        returnDepTime: '17:00',
        returnArrTime: '18:20',
        adultFare: '1.200.000'
      },
      profit: { adult: '50.000', child: '0', infant: '0' }
    }
  });
  t.after(() => combo.destroy());

  // Check manual-style labels & formulas
  const block2Txt = host.querySelector('[data-combo-block="2"]').textContent;
  assert.match(block2Txt, /Giá phòng\/đêm/);
  assert.doesNotMatch(block2Txt, /Giá CTV cả kỳ/i, 'Must remove old "Giá CTV cả kỳ" label');
  assert.match(host.querySelector('[data-combo-room-formula="1"]').textContent, /× 2 phòng × 1 đêm =.*7\.400\.000đ/);
  assert.match(block2Txt, /Giá vé\/người/);
  assert.match(host.querySelector('[data-combo-flight-formula="1"]').textContent, /× 4 NL =.*4\.800\.000đ/);
  assert.equal(host.querySelector('[data-combo-services-subtotal-val="1"]').textContent.trim(), '12.200.000đ');

  // Check 4 add buttons
  const addBtns = [...host.querySelectorAll('[data-combo-add-bar="1"] > button')].map((b) => b.textContent.trim());
  assert.deepEqual(addBtns, ['+ Khách sạn', '+ Vé máy bay', '+ Xe', '+ Dịch vụ']);

  // Check Flight 1-way vs Round-trip toggle hides return leg cleanly
  assert.ok(host.querySelector('[data-combo-flight-return-route="1"]'), 'Round-trip shows return leg');
  const tripSel = host.querySelector('[data-combo-flight-triptype="1"]');
  tripSel.value = 'oneway';
  tripSel.onchange();
  assert.equal(host.querySelector('[data-combo-flight-return-route="1"]'), null, 'One-way hides return leg');
  tripSel.value = 'roundtrip';
  tripSel.onchange();
  assert.ok(host.querySelector('[data-combo-flight-return-route="1"]'));

  // Check + Phụ thu adds manual surcharge to room total (+500k -> room 7.9M -> grand 12.9M)
  host.querySelector('[data-combo-add-room-surcharge="1"]').onclick();
  const scAmtInp = host.querySelector('[data-combo-surcharge-amount="0"]');
  scAmtInp.value = '500.000';
  scAmtInp.oninput();
  assert.equal(combo.getComboResult().componentTotals.room, 7900000);
  assert.equal(combo.getComboResult().grandTotal, 12900000);

  // Check + Thêm hạng phòng in same hotel -> Alternative vs Combined mode
  host.querySelector('[data-combo-add-room-category="1"]').onclick();
  assert.equal(combo.getState().rooms.length, 2);
  const nightlyInputs = host.querySelectorAll('[data-combo-room-nightly-rate="1"]');
  nightlyInputs[1].value = '4.200.000';
  nightlyInputs[1].oninput();
  // Combined mode (default): sums both rooms (7.9M + 4.2M = 12.1M room total)
  assert.equal(combo.getComboResult().componentTotals.room, 12100000);
  // Switch to Alternative mode: keeps options separate (does NOT sum 7.9M + 4.2M into grandTotal!)
  host.querySelector('[data-combo-room-mode-btn="alternative"]').onclick();
  assert.equal(combo.getSanitizedPayload().roomCompareMode, 'alternative');
  assert.equal(combo.getSanitizedPayload().roomPricingLines.length, 2);
  assert.equal(host.querySelector('[data-combo-grand-total="1"]').hidden, true, 'Alternative mode hides combined grand total');

  // C. Multi-night varying rates rendered cleanly inside room card
  const hostMulti = env.doc.createElement('div');
  env.doc.body.appendChild(hostMulti);
  const comboMulti = mountComboQuoteView(hostMulti, {
    ignoreStoredHandoff: true,
    canManageProfit: true,
    initial: {
      hotelName: 'Resort 3 Đêm Khác Giá',
      fromDate: '2026-12-27',
      toDate: '2026-12-30',
      rooms: [{
        roomName: 'Ocean View',
        roomsCount: 1,
        adults: 2,
        nightlyRates: [
          { date: '2026-12-27', rate: 3400000 },
          { date: '2026-12-28', rate: 4900000 },
          { date: '2026-12-29', rate: 3400000 }
        ]
      }],
      profit: { adult: '0' }
    }
  });
  t.after(() => comboMulti.destroy());
  assert.equal(comboMulti.getComboResult().componentTotals.room, 11700000);
  const tierEl = hostMulti.querySelector('[data-combo-room-nightly-breakdown="1"]');
  assert.equal(tierEl.hidden, false);
  assert.match(tierEl.textContent, /3\.400\.000đ\/đêm × 2 đêm/);
  assert.match(tierEl.textContent, /4\.900\.000đ\/đêm × 1 đêm/);
});

test('v6.11.10 [3/6] [3.1] Zero "%" profit mode, 3 VND inputs (NL/TE/EB) on 1 row without spinners, 6 presets 0đ..+500k, exact 1 profit line & "Giá combo" label', async (t) => {
  const env = makeDomEnv('https://ctv.timestravel.vn/', 390, 844);
  t.after(env.cleanup);

  const { mountComboQuoteView } = await importEsm('src', 'views', 'ComboQuoteView.js');
  const host = env.doc.createElement('div');
  env.doc.body.appendChild(host);

  const combo = mountComboQuoteView(host, {
    ignoreStoredHandoff: true,
    canManageProfit: true,
    initial: {
      hotelName: 'Shilla Monogram 5*',
      fromDate: '2026-12-27',
      toDate: '2026-12-28',
      rooms: [{
        roomName: 'Superior Partial Ocean View',
        roomsCount: 2,
        adults: 4,
        roomCost: '7.400.000',
        manualRoomCost: true
      }],
      flight: { enabled: true, tripType: 'roundtrip', adultFare: '1.200.000' },
      profit: { adult: '50.000', child: '0', infant: '0' }
    }
  });
  t.after(() => combo.destroy());

  const block3 = host.querySelector('[data-combo-block="3"]');
  assert.ok(block3, 'Block 3 Cộng lãi/khách must exist');
  assert.doesNotMatch(block3.textContent, /%/, 'Profit block MUST NOT contain any "%" mode');
  assert.equal(block3.querySelectorAll('.tt-cmi-steppers, .tt-cmi-step').length, 0, 'Profit inputs must have 0 spinner/stepper buttons');

  // 3 VND inputs (NL/TE/EB) in 1 row with inputmode="numeric"
  const pAdult = block3.querySelector('[data-combo-profit-adult="1"]');
  const pChild = block3.querySelector('[data-combo-profit-child="1"]');
  const pInfant = block3.querySelector('[data-combo-profit-infant="1"]');
  assert.ok(pAdult && pChild && pInfant);
  assert.equal(pAdult.inputMode, 'numeric');
  assert.equal(pChild.inputMode, 'numeric');
  assert.equal(pInfant.inputMode, 'numeric');

  // CSS hides number spinners globally inside .tt-combo-wrap
  const styleTxt = env.doc.getElementById('tt-combo-view-styles')?.textContent || '';
  assert.match(styleTxt, /appearance:\s*textfield/);
  assert.match(styleTxt, /::-webkit-inner-spin-button/);

  // 6 quick presets on 1 row: 0đ..+500k (selecting replaces directly)
  const chips = [...block3.querySelectorAll('[data-combo-profit-presets="1"] > button')];
  assert.deepEqual(chips.map((c) => c.textContent.trim()), ['0đ', '+50k', '+100k', '+200k', '+300k', '+500k']);

  // Exact 1 profit calculation line: "50.000đ × 4 NL =" | "200.000đ"
  assert.equal(block3.querySelectorAll('[data-combo-profit-formula="1"]').length, 1);
  const formulaTxt = block3.querySelector('[data-combo-profit-formula="1"]').textContent;
  assert.match(formulaTxt, /50\.000đ × 4 NL =/);
  assert.match(formulaTxt, /200\.000đ/);
  assert.equal(block3.querySelector('[data-combo-profit-total-pill="1"]'), null, 'No duplicate "Tổng lãi:" pill');

  // Clicking +100k replaces 50k directly (NOT cumulative 150k!)
  block3.querySelector('[data-combo-profit-preset="100000"]').onclick();
  assert.equal(combo.getComboResult().componentTotals.profitTotal, 400000);
  assert.match(block3.querySelector('[data-combo-profit-formula="1"]').textContent, /100\.000đ × 4 NL =.*400\.000đ/);
  // Reset back to +50k -> 3.100.000đ/người & 12.400.000đ
  block3.querySelector('[data-combo-profit-preset="50000"]').onclick();

  // "Giá combo" label (NOT "Giá theo đối tượng"), no duplicate total row
  const priceTitle = host.querySelector('[data-combo-price-section-title="1"]');
  assert.equal(priceTitle.textContent.trim(), 'Giá combo');
  assert.doesNotMatch(host.querySelector('[data-combo-allocation-section="1"]').textContent, /Giá theo đối tượng/);
  assert.match(host.querySelector('[data-combo-allocation-table="1"]').textContent, /3\.100\.000đ\/người/);
  assert.match(host.querySelector('[data-combo-grand-total="1"]').textContent, /12\.400\.000đ/);

  // Desktop 2-col placement: sideCol holds profitCard + resultCard
  const sideCol = host.querySelector('.tt-combo-side-col');
  assert.ok(sideCol.contains(block3), 'Desktop right column must contain Cộng lãi/khách');
  assert.ok(sideCol.contains(host.querySelector('[data-combo-grand-total="1"]')), 'Desktop right column must contain TỔNG BÁO GIÁ');
  const desktopBtns = [...host.querySelectorAll('[data-combo-actions-row="1"] > button')].map((b) => b.textContent.trim());
  assert.deepEqual(desktopBtns, ['Xem trước', 'Chốt & gửi Sales']);

  // Mobile fixed bottom bar
  const mobBar = host.querySelector('[data-combo-mobile-bar="1"]');
  assert.match(mobBar.textContent, /TỔNG BÁO GIÁ.*12\.400\.000đ/);
  assert.equal(host.querySelector('[data-combo-mobile-preview="1"]').textContent.trim(), 'Xem trước');
  assert.equal(host.querySelector('[data-combo-mobile-primary="1"]').textContent.trim(), 'Chốt & gửi Sales');
});

test('v6.11.10 [4/6] [3.2] A6 Share Link modal overlay from Combo preserves 100% form state on close & blocks missing/0đ price', async (t) => {
  const env = makeDomEnv();
  t.after(env.cleanup);

  const { mountComboQuoteView } = await importEsm('src', 'views', 'ComboQuoteView.js');
  const host = env.doc.createElement('div');
  env.doc.body.appendChild(host);

  const combo = mountComboQuoteView(host, {
    ignoreStoredHandoff: true,
    canManageProfit: true,
    initial: {
      hotelName: 'Shilla Monogram 5*',
      fromDate: '2026-12-27',
      toDate: '2026-12-28',
      rooms: [{ roomName: 'Superior Partial Ocean View', roomsCount: 2, adults: 4, roomCost: '7.400.000', manualRoomCost: true }],
      flight: { enabled: true, tripType: 'roundtrip', route: 'HAN → DAD', adultFare: '1.200.000' },
      profit: { adult: '50.000' }
    }
  });
  t.after(() => combo.destroy());

  // Case A: Valid price -> opens floating <dialog> A6 overlay -> close preserves 100% state
  combo.openShareSheet();
  const sheetA = env.doc.getElementById('tt-quote-share-sheet-backdrop');
  assert.ok(sheetA && sheetA.tagName.toUpperCase() === 'DIALOG' && sheetA.open === true);
  const createBtnA = sheetA.querySelector('[data-share-action="create-link"]');
  assert.equal(createBtnA.disabled, false, 'Valid combo price unlocks Tạo link báo giá');

  const closeBtnA = [...sheetA.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Đóng');
  closeBtnA.click();
  assert.equal(env.doc.getElementById('tt-quote-share-sheet-backdrop'), null);
  assert.equal(host.querySelector('[data-combo-hotel-name="1"]').value, 'Shilla Monogram 5*');
  assert.equal(host.querySelector('[data-combo-flight-route="1"]').value, 'HAN → DAD');
  assert.equal(combo.getComboResult().grandTotal, 12400000);

  // Case B: Missing price (clear room nightly rate -> empty) -> A6 opens with red warning & locks Tạo link báo giá (NEVER creates 0đ link)
  const nightlyInp = host.querySelector('[data-combo-room-nightly-rate="1"]');
  nightlyInp.value = '';
  nightlyInp.oninput();
  assert.equal(combo.getSanitizedPayload().canFinalizeClientQuote, false);

  combo.openShareSheet();
  const sheetB = env.doc.getElementById('tt-quote-share-sheet-backdrop');
  assert.ok(sheetB && sheetB.open === true);
  assert.match(sheetB.querySelector('[data-share-status="1"]').textContent, /chưa đủ dữ liệu giá hợp lệ/i);
  assert.equal(sheetB.querySelector('[data-share-action="create-link"]').disabled, true, 'Missing price MUST block creating 0đ link');

  const closeBtnB = [...sheetB.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Đóng');
  closeBtnB.click();
  // 100% state preserved after closing blocked A6 modal too!
  assert.equal(host.querySelector('[data-combo-hotel-name="1"]').value, 'Shilla Monogram 5*');
  assert.equal(host.querySelector('[data-combo-flight-route="1"]').value, 'HAN → DAD');
  assert.equal(host.querySelector('[data-combo-flight-adult="1"]').value, '1.200.000');
});

test('v6.11.10 [5/6] T27-M05 Stay regression (Colline Đà Lạt 07/01/2027): zero empty photo placeholder in Stay list & flush-left checkbox in room selector', async (t) => {
  const env = makeDomEnv('https://ctv.timestravel.vn/', 390, 844);
  t.after(env.cleanup);

  // 1. Static check on assets/prompt4.js renderQuotes & assets/portal.css:
  //    When thumbUrl is missing, renderQuotes MUST NOT inject monogram thumbBox and MUST add `no-thumb`
  const prompt4Src = readSrc('assets', 'prompt4.js');
  const renderQuotesIdx = prompt4Src.indexOf('function renderQuotes(view){');
  assert.ok(renderQuotesIdx >= 0, 'renderQuotes must exist in assets/prompt4.js');
  const renderQuotesSlice = prompt4Src.slice(renderQuotesIdx, renderQuotesIdx + 3600);
  assert.match(renderQuotesSlice, /tt-stay-card-top'\+\(thumbUrl\?'':' no-thumb'\)/);
  assert.doesNotMatch(renderQuotesSlice, /thumbBox\.classList\.add\('monogram'\)/, 'Must NOT render empty monogram placeholder when hotel has no photo');
  assert.match(renderQuotesSlice, /if\(thumbBox\)cardTop\.append\(thumbBox,infoBox,priceBox,ctaBox\);\s*else cardTop\.append\(infoBox,priceBox,ctaBox\);/);

  const portalCss = readSrc('assets', 'portal.css');
  assert.match(portalCss, /section\.tt-stay-card-v68\s*>\s*\.tt-stay-card-top\.no-thumb\{grid-template-columns:minmax\(0,1fr\) auto auto\}/);
  assert.match(portalCss, /section\.tt-stay-card-v68\s*>\s*\.tt-stay-card-top\.no-thumb\{grid-template-columns:minmax\(0,1fr\)\}/);
  assert.match(portalCss, /#tt-quote-builder-modal \.p4input label\.tt-qb-multi-chip\{display:grid;grid-template-columns:18px minmax\(0,1fr\) auto/);

  // 2. Live DOM check on Colline Đà Lạt 07/01/2027 (Superior HĐ2027 1.540.000đ/đêm + 13 room options, 0 photo)
  const { openClientQuoteModal } = await importEsm('src', 'views', 'CtvTools.js');
  const collineHotel = {
    id: 'colline-dalat',
    hotelName: 'Hôtel Colline Đà Lạt',
    province: 'Lâm Đồng',
    stars: 4,
    thumbnail: ''
  };
  const collineRooms = [
    'Superior',
    'Deluxe',
    'Premier Deluxe',
    'Deluxe Family',
    'Studio',
    'Signature Suite',
    'Executive Suite',
    'Deluxe Twin',
    'Superior Twin',
    'Premier Twin',
    'Grand Deluxe',
    'Family Suite',
    'Corner Suite'
  ];
  const collineDetail = {
    ...collineHotel,
    programs: [{
      id: 'hd-2027',
      title: 'HĐ 2027',
      kind: 'contract',
      prices: [{
        rows: collineRooms.map((room, idx) => ({
          room,
          rates: [{
            amount: 1540000 + (idx * 200000),
            unit: 'VND/room/night',
            cellStatus: 'PRICE',
            colLabel: '01/01/2027 - 31/12/2027',
            period: { periods: [{ from: '2027-01-01', to: '2027-12-31' }], blackouts: [], weekdayCodes: [] }
          }]
        }))
      }]
    }]
  };

  openClientQuoteModal({
    hotel: collineHotel,
    detail: collineDetail,
    initial: { fromDate: '2027-01-07', toDate: '2027-01-08', rooms: 1, adults: 2, children: 0 }
  });

  const chips = [...env.doc.querySelectorAll('.tt-qb-multi-chip')];
  assert.equal(chips.length, 12, 'Colline 13 rooms -> 1 main + 12 extra room checkboxes');
  for (const chip of chips) {
    assert.equal(chip.firstElementChild?.tagName?.toUpperCase(), 'INPUT', 'Checkbox MUST be first element with 0 empty photo placeholder before it');
    assert.equal(chip.firstElementChild?.type, 'checkbox');
    assert.equal(chip.querySelector('.tt-stay-thumb, img'), null, 'No empty photo placeholder inside multi-room checkbox row');
  }
  const ctvCss = env.doc.getElementById('tt-quote-modal-v68-styles')?.textContent || '';
  assert.match(ctvCss, /\.p4input label\.tt-qb-multi-chip[\s\S]*grid-template-columns:\s*18px minmax\(0, 1fr\) auto/);
});

test('v6.11.10 [6/6] Hygiene across all 6 owned source files: Zero Unicode Emoji, Zero CDN, Zero legacy github.io domain', () => {
  const emojiRx = /\p{Extended_Pictographic}/u;
  const cdnRx = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  const ownedFiles = [
    ['src', 'views', 'ComboQuoteView.js'],
    ['src', 'ComboEngine.js'],
    ['src', 'utils', 'HotelSearchPicker.js'],
    ['src', 'views', 'CtvTools.js'],
    ['assets', 'portal.css'],
    ['assets', 'prompt4.js']
  ];
  for (const parts of ownedFiles) {
    const src = readSrc(...parts);
    const label = parts.join('/');
    assert.equal(emojiRx.test(src), false, `Disallowed Unicode emoji in ${label}`);
    assert.equal(cdnRx.test(src), false, `Disallowed external CDN in ${label}`);
    assert.equal(/github\.io/i.test(src), false, `Legacy github.io domain in ${label}`);
  }
});
