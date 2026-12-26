'use strict';

/**
 * v6.11.4 Wave 1 (w1-stay-modal) — #5 T27-M05:
 * 1. Remove hard-coded 'Deluxe' fallback (Banyan Tree Lang Co -> real Lagoon Pool Villa, first valid priced room)
 * 2. Compact Stay modal matching IMG_10 (Mobile) & IMG_11 (Desktop):
 *    - Desktop 2 compact rows (Program | Room, DateRange | Rooms/Villa | Adults | Children)
 *    - Mobile compact 3-col pax row, conditional child ages (hidden when children === 0)
 *    - Single editable 'Báo giá gửi khách' textarea (no duplicate preview box)
 * 3. A6 Top-Layer <dialog>.showModal() Share Link sheet:
 *    - KOI Resort (valid price): Create link enabled, closing preserves all Stay modal state & manual edits
 *    - Wyndham Grand (missing price / PARTIAL with digits): opens <dialog> with red warning & Create link disabled, closing preserves state
 * 4. Stay -> Combo handoff: exact hotelId/programId/programDisplayTitle/roomName/dates/pax/nightlyRates + 1x markup (never double-counted)
 * 5. Batch 2 StayPricingAdapter seam: LEGACY_V6 passthrough + MODEL_04 evaluator plug-in + BLOCK_UNSTRUCTURED_RULE Fail-Closed lock
 * 6. Static hygiene: Zero Unicode Emoji, Zero CDN, Zero static Ops/VisualEditor imports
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
    Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
  }

  // Track <dialog>.showModal() invocations across all dialogs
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

function makeBanyanTreeFixture() {
  const hotel = {
    id: 'banyan-tree-lang-co',
    hotelName: 'Banyan Tree Lăng Cô',
    fullHotelName: 'Banyan Tree Lăng Cô Resort 5*',
    province: 'Thừa Thiên Huế',
    stars: 5
  };
  const detail = {
    ...hotel,
    programs: [{
      id: 'bt-commit-2027',
      title: 'COMMIT 2027',
      kind: 'commit',
      includes: [{ text: 'Bữa sáng buffet hằng ngày tại nhà hàng The Water Court' }],
      children: [{ text: 'Trẻ dưới 4 tuổi miễn phí ăn sáng chung giường bố mẹ' }],
      prices: [{
        rows: [
          {
            room: 'Hill Pool Villa',
            rates: [{
              amount: 14000000,
              unit: 'VND/villa/night',
              cellStatus: 'PRICE',
              colLabel: '01/06/2027 - 31/08/2027',
              period: { periods: [{ from: '2027-06-01', to: '2027-08-31' }], blackouts: [], weekdayCodes: [] }
            }]
          },
          {
            room: 'Lagoon Pool Villa',
            rates: [{
              amount: 12500000,
              unit: 'VND/villa/night',
              cellStatus: 'PRICE',
              colLabel: '01/01/2027 - 31/05/2027',
              period: { periods: [{ from: '2027-01-01', to: '2027-05-31' }], blackouts: [], weekdayCodes: [] }
            }]
          },
          {
            room: 'Beach Pool Villa',
            rates: [{
              amount: 15000000,
              unit: 'VND/villa/night',
              cellStatus: 'PRICE',
              colLabel: '01/01/2027 - 31/05/2027',
              period: { periods: [{ from: '2027-01-01', to: '2027-05-31' }], blackouts: [], weekdayCodes: [] }
            }]
          }
        ]
      }]
    }]
  };
  return { hotel, detail };
}

function makeKoiResortFixture() {
  const hotel = {
    id: 'koi-resort-dn',
    hotelName: 'KOI Resort & Residence Đà Nẵng',
    province: 'Đà Nẵng',
    stars: 5
  };
  const detail = {
    ...hotel,
    programs: [{
      id: 'koi-commit-2027',
      title: 'COMMIT 2027',
      kind: 'commit',
      includes: [{ text: 'Ăn sáng buffet mỗi ngày' }],
      children: [{ text: 'Trẻ dưới 6 tuổi miễn phí ăn sáng' }],
      prices: [{
        rows: [
          {
            room: 'Garden View Bungalow',
            rates: [{
              amount: 2400000,
              unit: 'VND/room/night',
              cellStatus: 'PRICE',
              colLabel: '01/01/2027 - 31/12/2027',
              period: { periods: [{ from: '2027-01-01', to: '2027-12-31' }], blackouts: [], weekdayCodes: [] }
            }]
          }
        ]
      }]
    }]
  };
  return { hotel, detail };
}

function makeWyndhamMissingPriceFixture() {
  const hotel = {
    id: 'wyndham-grand-dn',
    hotelName: 'Wyndham Grand Đà Nẵng',
    province: 'Đà Nẵng',
    stars: 5
  };
  const detail = {
    ...hotel,
    programs: [{
      id: 'wyndham-2026',
      title: 'Hợp đồng 2026',
      kind: 'contract',
      includes: [{ text: 'Ăn sáng buffet' }],
      prices: [{
        rows: [
          {
            room: 'Superior Ocean View',
            rates: [{
              amount: 2100000,
              unit: 'VND/room/night',
              cellStatus: 'PRICE',
              colLabel: '01/12/2026 - 20/12/2026',
              period: { periods: [{ from: '2026-12-01', to: '2026-12-20' }], blackouts: [], weekdayCodes: [] }
            }]
          }
        ]
      }]
    }]
  };
  return { hotel, detail };
}

test('v6.11.4 [1/6] T27-M05: Banyan Tree removes hard-coded Deluxe, selects first valid priced real room (Lagoon Pool Villa) & preserves real roomName in Combo handoff', async (t) => {
  const env = makeDomEnv();
  t.after(env.cleanup);

  const { openClientQuoteModal, resolveDefaultStayRoomIndex } = await importEsm('src', 'views', 'CtvTools.js');
  const { COMBO_HANDOFF_STORAGE_KEY } = await importEsm('src', 'views', 'ComboQuoteView.js');

  // Source-level audit: zero fallback `|| 'Deluxe'` in CtvTools.js
  const src = readSrc('src', 'views', 'CtvTools.js');
  assert.equal(/\|\|\s*['"]Deluxe['"]/.test(src), false, 'CtvTools.js must NOT hard-code || "Deluxe" fallback');

  // Unit check: resolveDefaultStayRoomIndex ignores non-existent 'Deluxe' and picks first EXACT room (Lagoon Pool Villa)
  const opts = [
    { room: 'Hill Pool Villa', hasRate: false },
    { room: 'Lagoon Pool Villa', hasRate: true },
    { room: 'Beach Pool Villa', hasRate: true }
  ];
  assert.equal(
    resolveDefaultStayRoomIndex(opts, (r) => ({ status: r.hasRate ? 'EXACT' : 'NO_RATE_FOR_DATES' }), 'Deluxe'),
    1,
    'Must pick Lagoon Pool Villa (index 1), never index 0 without price or fake Deluxe'
  );

  // DOM check: even if caller passes stale initial.roomName = 'Deluxe', Banyan Tree picks Lagoon Pool Villa!
  const { hotel, detail } = makeBanyanTreeFixture();
  openClientQuoteModal({
    hotel,
    detail,
    initial: {
      roomName: 'Deluxe',
      fromDate: '2027-02-10',
      toDate: '2027-02-12',
      rooms: 1,
      adults: 2,
      children: 0
    }
  });

  const sRoom = env.doc.querySelector('.tt-qb-stay-pane select');
  assert.ok(sRoom, 'Main room selector must exist');
  const selectedText = sRoom.options[sRoom.selectedIndex]?.textContent || '';
  assert.match(selectedText, /Lagoon Pool Villa/, 'Must auto-select Lagoon Pool Villa (first priced room)');
  assert.doesNotMatch(selectedText, /\bDeluxe\b/i, 'Must NOT contain fake Deluxe');

  const previewVal = env.doc.querySelector('[data-tt-quote-preview-area="1"]').value;
  assert.match(previewVal, /Lagoon Pool Villa/);
  assert.match(previewVal, /25\.000\.000đ/);
  assert.doesNotMatch(previewVal, /\bDeluxe\b/i);

  // Also tick Beach Pool Villa as alternative and switch to Combo -> ZERO 'Deluxe' anywhere in handoff or Combo DOM
  const extraCb = env.doc.querySelector('.tt-qb-multi-chip input[type="checkbox"]');
  assert.ok(extraCb, 'Beach Pool Villa alternative checkbox must exist');
  extraCb.checked = true;
  extraCb.onchange();

  env.doc.querySelector('[data-tt-switch-to-combo="1"]').onclick();
  const stored = JSON.parse(env.win.sessionStorage.getItem(COMBO_HANDOFF_STORAGE_KEY));
  assert.equal(stored.hotelId, 'banyan-tree-lang-co');
  assert.equal(stored.programId, 'bt-commit-2027');
  assert.equal(stored.programDisplayTitle, 'COMMIT 2027');
  assert.equal(stored.roomName, 'Lagoon Pool Villa');
  assert.equal(Array.isArray(stored.selectedRoomOptions), true);
  assert.deepEqual(
    stored.selectedRoomOptions.map((o) => o.roomName),
    ['Lagoon Pool Villa', 'Beach Pool Villa']
  );
  assert.equal(stored.selectedRoomOptions[0].nightlyPrice, 12500000);
  assert.equal(stored.selectedRoomOptions[0].roomCost, 25000000);
  assert.equal(Array.isArray(stored.selectedRoomOptions[0].nightlyRates) && stored.selectedRoomOptions[0].nightlyRates.length > 0, true);
  assert.equal(JSON.stringify(stored).includes('Deluxe'), false, 'Handoff payload must contain ZERO fabricated Deluxe');
});

test('v6.11.4 [2/6] T27-M05 IMG_10 & IMG_11: Compact 2-row Desktop form, 3-col Mobile pax row, conditional child ages & single editable quote textarea', async (t) => {
  const env = makeDomEnv();
  t.after(env.cleanup);

  const { openClientQuoteModal } = await importEsm('src', 'views', 'CtvTools.js');
  const { hotel, detail } = makeKoiResortFixture();

  openClientQuoteModal({
    hotel,
    detail,
    initial: { fromDate: '2027-03-10', toDate: '2027-03-12', rooms: 1, adults: 2, children: 0 }
  });

  // 1. Compact 2-row Desktop structure: Row 1 (Program | Room), Row 2 (DateRange | Rooms/Villa | Adults | Children)
  const formGrid = env.doc.querySelector('[data-tt-stay-form-grid="t27-compact"]');
  assert.ok(formGrid, 'Compact T27 form grid must be mounted');
  const row1 = formGrid.querySelector('[data-tt-stay-row="1"]');
  const row2 = formGrid.querySelector('[data-tt-stay-row="2"]');
  assert.ok(row1 && row2, 'Must render 2 structured compact input rows');
  assert.ok(row1.querySelector('[data-tt-quote-program-field="1"]'), 'Row 1 left: Program field');
  assert.ok(row1.querySelector('[data-tt-quote-program-badge="1"]'), 'Row 1 left: Program badge');
  assert.ok(row1.querySelector('[data-tt-quote-room-field="1"] select'), 'Row 1 right: Room select');
  assert.ok(row2.querySelector('[data-tt-quote-date-box="1"]'), 'Row 2 left: DateRangePicker');
  assert.equal(row2.querySelectorAll('.tt-qb-pax-row input[type="number"]').length, 3, 'Row 2 right: 3 pax inputs');

  // Keep only 1 visible <select> in stay pane (preserve v6841 contract)
  const visibleSelects = [...env.doc.querySelectorAll('.tt-qb-stay-pane select')].filter((s) => !s.closest('[hidden]'));
  assert.equal(visibleSelects.length, 1);

  // 2. Conditional child ages hidden when children === 0, revealed when > 0
  const agesWrap = env.doc.querySelector('[data-tt-quote-child-ages-wrap="1"]');
  assert.equal(agesWrap.hidden, true);
  const kidsInp = row2.querySelectorAll('.tt-qb-pax-row input[type="number"]')[2];
  kidsInp.value = '1';
  kidsInp.oninput();
  assert.equal(agesWrap.hidden, false);
  kidsInp.value = '0';
  kidsInp.oninput();
  assert.equal(agesWrap.hidden, true);

  // 3. Single editable 'Báo giá gửi khách' textarea (no duplicate publicSummaryBox)
  assert.equal(env.doc.querySelector('[data-tt-quote-public-summary="1"]'), null);
  const previewWrap = env.doc.querySelector('[data-tt-quote-preview-wrap="1"]');
  assert.ok(previewWrap && previewWrap.textContent.includes('Báo giá gửi khách'));
  assert.equal(env.doc.querySelectorAll('.tt-qb-stay-pane textarea').length, 1);

  // 4. CSS includes Desktop 2-row grid & Mobile compact rules
  const cssText = env.doc.getElementById('tt-quote-modal-v68-styles')?.textContent || '';
  assert.match(cssText, /\.tt-qb-row1-t27\s*\{/);
  assert.match(cssText, /\.tt-qb-row2-t27\s*\{/);
  assert.match(cssText, /@media\s*\(max-width:\s*767px\)/);

  // 5. Gửi link button exists alongside Tính Combo in secondary actions
  const secondaryTexts = [...env.doc.querySelectorAll('.tt-quote-cta-secondary')].map((b) => b.textContent.trim());
  assert.ok(secondaryTexts.includes('Tính Combo'));
  assert.ok(secondaryTexts.includes('Gửi link'));
});

test('v6.11.4 [3/6] T27-M05 A6: Gửi link opens Top-Layer <dialog>.showModal() & preserves full state on close (KOI valid price + Wyndham missing price)', async (t) => {
  const env = makeDomEnv();
  t.after(env.cleanup);

  const { openClientQuoteModal } = await importEsm('src', 'views', 'CtvTools.js');

  // --- Case A: KOI Resort (valid price) ---
  const koi = makeKoiResortFixture();
  openClientQuoteModal({
    hotel: koi.hotel,
    detail: koi.detail,
    initial: {
      fromDate: '2027-04-10',
      toDate: '2027-04-12',
      rooms: 2,
      adults: 4,
      children: 1,
      childAges: '5',
      markupPerNight: 250000
    }
  });

  const previewArea = env.doc.querySelector('[data-tt-quote-preview-area="1"]');
  const customEditedText = `${previewArea.value}\nGhi chú riêng cho khách VIP KOI.`;
  previewArea.value = customEditedText;

  const shareBtnKoi = env.doc.querySelector('[data-tt-share-quote-link="1"]');
  assert.equal(shareBtnKoi.disabled, false, 'KOI valid quote must enable Gửi link');
  shareBtnKoi.onclick();

  const sheetKoi = env.doc.getElementById('tt-quote-share-sheet-backdrop');
  assert.ok(sheetKoi, 'Share sheet must mount on document.body');
  assert.equal(sheetKoi.tagName.toUpperCase(), 'DIALOG', 'A6: Share sheet MUST be a Top-Layer <dialog>');
  assert.equal(sheetKoi.open, true, 'A6: Share sheet <dialog> must be opened via showModal()');
  assert.ok(env.showModalCalls.includes('tt-quote-share-sheet-backdrop'), 'showModal() must be called on share sheet dialog');
  assert.equal(sheetKoi.style.zIndex, '1000010');

  const createBtnKoi = sheetKoi.querySelector('[data-share-action="create-link"]');
  assert.ok(createBtnKoi && createBtnKoi.disabled === false, 'KOI valid price must enable Tạo link báo giá');
  assert.ok(sheetKoi.querySelector('[data-share-preview="1"]').textContent.includes('Ghi chú riêng cho khách VIP KOI.'));

  // Close share sheet -> Stay modal remains open with 100% state preserved!
  const closeBtnKoi = [...sheetKoi.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Đóng');
  assert.ok(closeBtnKoi);
  closeBtnKoi.click();
  assert.equal(env.doc.getElementById('tt-quote-share-sheet-backdrop'), null, 'Share sheet must close cleanly');
  assert.equal(env.dlg.open, true, 'Parent Stay modal must remain open after closing Share sheet');
  assert.equal(env.doc.querySelector('[data-tt-quote-from="1"]').value, '2027-04-10');
  assert.equal(env.doc.querySelector('[data-tt-quote-to="1"]').value, '2027-04-12');
  const paxAfter = [...env.doc.querySelectorAll('.tt-qb-pax-row input[type="number"]')];
  assert.deepEqual(paxAfter.map((i) => i.value), ['2', '4', '1']);
  assert.equal(env.doc.querySelector('[data-tt-quote-child-ages-input="1"]').value, '5');
  assert.equal(env.doc.querySelector('[data-tt-quote-markup="1"]').value, '250.000đ');
  assert.equal(env.doc.querySelector('[data-tt-quote-preview-area="1"]').value, customEditedText);

  // --- Case B: Wyndham Grand (missing price / PARTIAL dates containing digits) ---
  const wyndham = makeWyndhamMissingPriceFixture();
  openClientQuoteModal({
    hotel: wyndham.hotel,
    detail: wyndham.detail,
    initial: {
      fromDate: '2026-12-19',
      toDate: '2026-12-22', // 2 nights priced + 1 night missing -> PARTIAL (contains digits '1/3 đêm' in pricingLines!)
      rooms: 1,
      adults: 2,
      children: 0
    }
  });

  const shareBtnWyn = env.doc.querySelector('[data-tt-share-quote-link="1"]');
  assert.equal(shareBtnWyn.disabled, false, 'A6: Wyndham missing price still allows opening Gửi link sheet to see red warning');
  shareBtnWyn.onclick();

  const sheetWyn = env.doc.getElementById('tt-quote-share-sheet-backdrop');
  assert.ok(sheetWyn && sheetWyn.tagName.toUpperCase() === 'DIALOG' && sheetWyn.open === true);
  const statusWyn = sheetWyn.querySelector('[data-share-status="1"]');
  assert.match(statusWyn.textContent, /chưa đủ dữ liệu giá hợp lệ/i, 'Must show red warning when price is missing/partial');
  assert.match(String(statusWyn.style.color || ''), /#b91c1c|185,\s*28,\s*28/i);
  const createBtnWyn = sheetWyn.querySelector('[data-share-action="create-link"]');
  assert.equal(createBtnWyn.disabled, true, 'A6: Tạo link báo giá MUST be locked when price is missing/partial');

  // Close Wyndham share sheet -> parent modal stays open with dates preserved
  const closeBtnWyn = [...sheetWyn.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Đóng');
  closeBtnWyn.click();
  assert.equal(env.dlg.open, true);
  assert.equal(env.doc.querySelector('[data-tt-quote-from="1"]').value, '2026-12-19');
  assert.equal(env.doc.querySelector('[data-tt-quote-to="1"]').value, '2026-12-22');
});

test('v6.11.4 [4/6] T27-M05: Stay -> Combo inheritance carries exact nightly rates, pax/infants & applies markup ONCE (never doubled)', async (t) => {
  const env = makeDomEnv();
  t.after(env.cleanup);

  const { openClientQuoteModal } = await importEsm('src', 'views', 'CtvTools.js');
  const { COMBO_HANDOFF_STORAGE_KEY } = await importEsm('src', 'views', 'ComboQuoteView.js');

  const { hotel, detail } = makeBanyanTreeFixture();
  // Add distinct weekday vs weekend rates on Lagoon Pool Villa to prove night-by-night rate inheritance (12.5M + 14.0M = 26.5M)
  detail.programs[0].prices[0].rows[1].rates = [
    {
      amount: 12500000,
      unit: 'VND/villa/night',
      cellStatus: 'PRICE',
      colLabel: 'CN - T5 (01/01/2027 - 31/05/2027)',
      period: { periods: [{ from: '2027-01-01', to: '2027-05-31' }], blackouts: [], days: 'weekday', weekdayCodes: [0, 1, 2, 3, 4] }
    },
    {
      amount: 14000000,
      unit: 'VND/villa/night',
      cellStatus: 'PRICE',
      colLabel: 'T6 - T7 (01/01/2027 - 31/05/2027)',
      period: { periods: [{ from: '2027-01-01', to: '2027-05-31' }], blackouts: [], days: 'weekend', weekdayCodes: [5, 6] }
    }
  ];
  openClientQuoteModal({
    hotel,
    detail,
    canManageProfit: true,
    initial: {
      fromDate: '2027-02-11', // Thu (12.5M) + Fri (14.0M) = 26.5M CTV net
      toDate: '2027-02-13',
      rooms: 1,
      adults: 2,
      children: 1,
      infants: 1,
      childAges: '8',
      markupPerNight: 500000 // +500k/night * 2 nights = +1.0M total profit -> 27.5M client total
    }
  });

  // Verify Stay modal shows 27.500.000đ room total (13.0M Thu + 14.5M Fri) before switch
  const stayText = env.doc.querySelector('[data-tt-quote-preview-area="1"]').value;
  assert.match(stayText, /27\.500\.000đ/);

  // Switch to Combo
  env.doc.querySelector('[data-tt-switch-to-combo="1"]').onclick();

  const handoff = JSON.parse(env.win.sessionStorage.getItem(COMBO_HANDOFF_STORAGE_KEY));
  assert.equal(handoff.hotelId, 'banyan-tree-lang-co');
  assert.equal(handoff.programId, 'bt-commit-2027');
  assert.equal(handoff.programDisplayTitle, 'COMMIT 2027');
  assert.equal(handoff.roomName, 'Lagoon Pool Villa');
  assert.equal(handoff.fromDate, '2027-02-11');
  assert.equal(handoff.toDate, '2027-02-13');
  assert.equal(handoff.rooms, 1);
  assert.equal(handoff.adults, 2);
  assert.equal(handoff.children, 1);
  assert.equal(handoff.infants, 1);
  assert.equal(handoff.childAges, '8');
  // Pure CTV net roomCost (12.5M + 14.0M = 26.5M) + profit applied ONCE (500k/adult * 2 = 1.0M) -> 27.5M total (NEVER 28.5M!)
  assert.equal(handoff.roomCost, 26500000, 'roomCost in handoff must be exact multi-night CTV net cost without markup');
  assert.equal(handoff.stayMarkupPerNight, 500000);

  const comboPane = env.doc.querySelector('.tt-qb-combo-pane');
  const comboCostInp = comboPane.querySelector('[data-combo-room-cost="1"]');
  assert.equal(comboCostInp.value, '26.500.000', 'Combo room cost input must stay 26.500.000 (CTV net)');
  const profitToggle = comboPane.querySelector('[data-combo-profit-toggle="1"]');
  if (profitToggle && !comboPane.querySelector('[data-combo-profit-group="adult"] input')) {
    profitToggle.onclick?.();
  }
  const comboAdultProfit = comboPane.querySelector('[data-combo-profit-group="adult"] input');
  assert.ok(comboAdultProfit && comboAdultProfit.value.includes('500.000'), 'Combo adult profit must be 500.000đ once');
  const comboText = comboPane.textContent || '';
  assert.ok(comboText.includes('27.500.000đ'), 'Combo grand total must be 27.500.000đ (markup counted 1x)');
  assert.equal(comboText.includes('28.500.000đ'), false, 'Markup MUST NEVER be double-counted to 28.500.000đ');
});

test('v6.11.4 [5/6] T27-M05 Batch 2 Seam: StayPricingAdapter routes LEGACY_V6 transparently and plugs MODEL_04 evaluator + BLOCK_UNSTRUCTURED_RULE lock', async (t) => {
  const env = makeDomEnv();
  const { openClientQuoteModal } = await importEsm('src', 'views', 'CtvTools.js');
  const { registerStayPricingModel04Evaluator } = await importEsm('src', 'utils', 'StayPricingAdapter.js');

  t.after(() => {
    registerStayPricingModel04Evaluator(null);
    env.cleanup();
  });

  // 1. Structured Model 04 hotel with registered evaluator returning exact Model 04 rate (4.2M/night -> 8.4M / 2N)
  const m04Hotel = {
    id: 'm04-koi-test',
    hotelName: 'KOI Model 04 Test Resort',
    province: 'Đà Nẵng',
    stars: 5,
    pricingSchemaVersion: '04'
  };
  const m04Detail = {
    ...m04Hotel,
    programs: [{
      id: 'p-m04',
      title: 'MODEL 04 COMMIT 2027',
      kind: 'commit',
      pricingSchemaVersion: '04',
      prices: [{
        rows: [{
          room: 'Ocean Pool Villa',
          rates: [{
            amount: 2000000, // legacy number intentionally different so we prove MODEL_04 evaluator ran
            unit: 'VND/villa/night',
            cellStatus: 'PRICE',
            colLabel: '01/01/2027 - 31/12/2027',
            period: { periods: [{ from: '2027-01-01', to: '2027-12-31' }], blackouts: [], weekdayCodes: [] }
          }]
        }]
      }]
    }]
  };

  let m04CallCount = 0;
  registerStayPricingModel04Evaluator(({ fromDate, toDate }) => {
    m04CallCount += 1;
    return {
      status: 'EXACT',
      nights: [
        { date: fromDate, amount: 4200000, label: 'M04' },
        { date: toDate, amount: 4200000, label: 'M04' }
      ],
      matchedCount: 2,
      totalNights: 2,
      missingDates: [],
      conflictDates: [],
      blackoutNights: [],
      baseTotalPerRoom: 8400000,
      minNightRate: 4200000,
      maxNightRate: 4200000,
      isUniformRate: true,
      segments: [{ from: fromDate, to: toDate, nights: 2, amount: 4200000, label: 'M04' }],
      needsSalesAllotmentCheck: false
    };
  });

  openClientQuoteModal({
    hotel: m04Hotel,
    detail: m04Detail,
    initial: { fromDate: '2027-05-10', toDate: '2027-05-12', rooms: 1, adults: 2, children: 0 }
  });

  assert.ok(m04CallCount > 0, 'Stay modal must route pricing evaluation through StayPricingAdapter MODEL_04 seam');
  const m04Preview = env.doc.querySelector('[data-tt-quote-preview-area="1"]').value;
  assert.match(m04Preview, /8\.400\.000đ/, 'Must render MODEL_04 evaluator rate (8.400.000đ), not legacy 4.000.000đ');

  // 2. Model 04 Fail-Closed BLOCK_UNSTRUCTURED_RULE locks quote actions & shows red lock banner
  registerStayPricingModel04Evaluator(() => ({
    status: 'EXACT',
    baseTotalPerRoom: 8400000,
    minNightRate: 4200000,
    maxNightRate: 4200000,
    isUniformRate: true,
    segments: [],
    blocked: true,
    blockCode: 'BLOCK_UNSTRUCTURED_RULE',
    blockReason: 'Phụ thu bắt buộc chưa chuẩn hóa Mẫu 04 — cần Sales xác nhận'
  }));

  openClientQuoteModal({
    hotel: m04Hotel,
    detail: m04Detail,
    initial: { fromDate: '2027-05-10', toDate: '2027-05-12', rooms: 1, adults: 2, children: 0 }
  });

  assert.equal(env.doc.querySelector('[data-tt-copy-quote-zalo="1"]').disabled, true);
  assert.equal(env.doc.querySelector('[data-tt-export-quote-pdf="1"]').disabled, true);
  assert.equal(env.doc.querySelector('[data-tt-confirm-booking-sales="1"]').disabled, true);
  const lockBanner = env.doc.querySelector('[data-tt-surcharge-lock-banner="1"]');
  assert.equal(lockBanner.hidden, false);
  assert.match(lockBanner.textContent, /Phụ thu bắt buộc chưa chuẩn hóa Mẫu 04/);
});

test('v6.11.4 [6/6] T27-M05 Hygiene: Zero Unicode Emoji, Zero CDN & Zero static Ops/VisualEditor imports in owned files', () => {
  const emojiRx = /\p{Extended_Pictographic}/u;
  const cdnRx = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com/i;
  const forbiddenImportRx = /import\s+[^;]*?(?:VisualEditor|views\/ve\/|views\/ops\/|LoyaltyAdminPanel)/;

  const ctvToolsSrc = readSrc('src', 'views', 'CtvTools.js');
  const testSrc = readSrc('tests', 'v6114_t27_m05_stay_modal.test.cjs');

  assert.equal(emojiRx.test(ctvToolsSrc), false, 'CtvTools.js must have 0 Unicode Emoji');
  assert.equal(cdnRx.test(ctvToolsSrc), false, 'CtvTools.js must have 0 CDN URLs');
  assert.equal(forbiddenImportRx.test(ctvToolsSrc), false, 'CtvTools.js must have 0 static Ops/VisualEditor imports');

  assert.equal(emojiRx.test(testSrc), false, 'Test file must have 0 Unicode Emoji');
  assert.equal(cdnRx.test(testSrc), false, 'Test file must have 0 CDN URLs');
});
