'use strict';

/**
 * v6.8.22 (Thẻ 18 / BATCH1 — #9 phần CTV/Combo, #13, đồng bộ #10):
 * - #13.1: Gỡ hoàn toàn publicSummaryBox ([data-tt-quote-public-summary="1"]) ở CtvTools.js, giữ duy nhất ô Nội dung báo giá gửi khách
 * - #13.2: Xóa sạch 100% SĐT & dòng 'Tư vấn và đặt dịch vụ' (kể cả hotline, số chị, contactFooter/brandName thương hiệu riêng) trên CtvTools, ComboQuoteView, Hotel PDF, Combo PDF
 * - #13.3: Chuẩn hóa dòng giá chỉ phòng / nhiều hạng phòng (ca Shilla 23–24/12: 1 Superior + 1 Deluxe) — không lặp 2 dòng 'Người lớn: .../người'
 * - #9.1: Phiên Mã truy cập nhanh (TIMESTRAVEL2027, cookie tt_ctv_sess, 0 Firebase JWT) cấp & gắn mã BG ổn định ở cả Tra kỳ nghỉ & Combo
 * - #9.2: Chuyển từ Tra kỳ nghỉ -> Tính combo với >= 2 hạng phòng thay thế (ca Bliss Hội An: Deluxe + Ocean Deluxe + mức lãi) giữ đủ thông tin và tách phương án độc lập
 * - #10: Đồng bộ clearChildAgesIfZero khi children giảm về 0 tại CtvTools.js & ComboQuoteView.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const ROOT = path.resolve(__dirname, '..');
const { Window } = loadHappyDom();

const PHONE_OR_ADVISORY_RE = /Tư vấn và đặt dịch vụ|Liên hệ tư vấn:|0969[\s.\-]*024[\s.\-]*222|0912[\s.\-]*888[\s.\-]*999|0988[\s.\-]*123[\s.\-]*456|\+84[\s.\-]*912/i;

function makeDomEnv(url = 'https://ctv.timestravel.vn/') {
  const win = new Window({ url });
  const prev = {
    document: globalThis.document,
    window: globalThis.window,
    localStorage: globalThis.localStorage,
    sessionStorage: globalThis.sessionStorage,
    CustomEvent: globalThis.CustomEvent,
    Event: globalThis.Event,
    HTMLElement: globalThis.HTMLElement,
    Node: globalThis.Node
  };
  globalThis.document = win.document;
  globalThis.window = win;
  globalThis.localStorage = win.localStorage;
  globalThis.sessionStorage = win.sessionStorage;
  globalThis.CustomEvent = win.CustomEvent;
  globalThis.Event = win.Event;
  globalThis.HTMLElement = win.HTMLElement;
  globalThis.Node = win.Node;

  win.document.body.innerHTML =
    '<dialog id="tt-quote-builder-modal"><h2 id="tt-quote-builder-title"></h2><div id="tt-quote-builder-body"></div></dialog>';
  const dlg = win.document.getElementById('tt-quote-builder-modal');
  dlg.showModal = () => { dlg.open = true; };
  dlg.close = () => { dlg.open = false; };

  return {
    win,
    doc: win.document,
    cleanup() {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete globalThis[k];
        else globalThis[k] = v;
      }
      win.close();
    }
  };
}

function makeBlissHotel() {
  const hotel = { id: 'h-bliss-v6822', hotelName: 'Bliss Hội An Beach Resort & Wellness', province: 'Hội An', stars: 5 };
  const detail = {
    ...hotel,
    programs: [{
      id: 'p-bliss-2026',
      title: 'Promotion Đông 2026',
      kind: 'promo',
      includes: [{ text: 'Bữa sáng buffet cho 2 khách' }],
      children: [{ text: 'Trẻ dưới 6 tuổi miễn phí ăn sáng' }],
      prices: [{
        rows: [
          {
            room: 'Deluxe',
            rates: [{
              amount: 2200000,
              unit: 'VND/room/night',
              cellStatus: 'PRICE',
              colLabel: '01/12/2026 - 31/12/2026',
              period: { periods: [{ from: '2026-12-01', to: '2026-12-31' }], blackouts: [], weekdayCodes: [] }
            }]
          },
          {
            room: 'Ocean Deluxe',
            rates: [{
              amount: 2600000,
              unit: 'VND/room/night',
              cellStatus: 'PRICE',
              colLabel: '01/12/2026 - 31/12/2026',
              period: { periods: [{ from: '2026-12-01', to: '2026-12-31' }], blackouts: [], weekdayCodes: [] }
            }]
          }
        ]
      }]
    }]
  };
  return { hotel, detail };
}

test('v6.8.22 [TC01] #13.1 & #13.2: CtvTools removes publicSummaryBox & strips 100% phones/advisory lines from textarea, Copy, Share snapshot & Hotel PDF (incl. custom brand)', async () => {
  const { openClientQuoteModal } = await import(repoFileUrl('src', 'views', 'CtvTools.js'));
  const { buildStayQuotePdfDocument } = await import(repoFileUrl('src', 'views', 'QuotePdfBuilder.js'));
  const env = makeDomEnv();

  try {
    env.win.localStorage.setItem('tt_ctv_sender_info', JSON.stringify({
      name: 'Linh Times - 0969 024 222',
      phone: '0969.024.222'
    }));

    const { hotel, detail } = makeBlissHotel();
    let copied = '';
    const sharePayloads = [];

    openClientQuoteModal({
      hotel,
      detail,
      initialBranding: {
        mode: 'custom',
        brandName: 'Minh Anh Travel - 0912.888.999',
        logoDataUrl: '',
        contactFooter: 'Zalo tư vấn: 0912.888.999 · minhanhtravel.vn'
      },
      initial: { fromDate: '2026-12-21', toDate: '2026-12-23', rooms: 1, adults: 2, children: 0, markupPerNight: 300000 },
      onCopy: async (txt) => { copied = txt; },
      quoteShareOptions: {
        transport: async (_url, init) => {
          sharePayloads.push(JSON.parse(String(init?.body || '{}')));
          return {
            ok: true,
            status: 200,
            json: async () => ({ ok: true, quoteCode: 'BG000701', shareToken: 'tok_701', quoteVersion: 1 })
          };
        }
      }
    });

    // 1. publicSummaryBox completely removed; only 1 preview textarea remains with 1 BÁO GIÁ NGHỈ DƯỠNG heading
    assert.equal(env.doc.querySelector('[data-tt-quote-public-summary="1"]'), null, 'publicSummaryBox must be completely removed');
    const previewArea = env.doc.querySelector('[data-tt-quote-preview-area="1"]');
    assert.ok(previewArea, 'Sole customer quote textarea must remain');
    assert.equal((previewArea.value.match(/BÁO GIÁ NGHỈ DƯỠNG/g) || []).length, 1);
    assert.match(previewArea.value, /5\.000\.000đ/);
    assert.doesNotMatch(previewArea.value, PHONE_OR_ADVISORY_RE);

    // 2. Even if someone appends a phone & advisory line manually into textarea, Copy strips it 100%
    previewArea.value += '\nTư vấn và đặt dịch vụ: Mai Khánh Linh - 0969 024 222\nHotline: +84 912 888 999';
    const copyBtn = env.doc.querySelector('[data-tt-copy-quote-zalo="1"]');
    await copyBtn.onclick();
    assert.doesNotMatch(copied, PHONE_OR_ADVISORY_RE, `Copied text leaked phone/advisory:\n${copied}`);
    assert.match(copied, /5\.000\.000đ/, 'Must preserve price');
    assert.match(copied, /21\/12\/2026/, 'Must preserve dates');
    assert.match(copied, /Mã báo giá:\s*BG000701/, 'Must attach issued BG code');

    // 3. Share snapshot sent to /api/quote-share has 0 phones across brandName/brandHotline/senderName/senderPhone/quoteText
    assert.ok(sharePayloads.length >= 1);
    const snap = sharePayloads[0].snapshot;
    assert.equal(snap.brandHotline, '');
    assert.equal(snap.senderPhone, '');
    assert.doesNotMatch(JSON.stringify(snap), PHONE_OR_ADVISORY_RE);

    // 4. Hotel PDF (custom brand AND default Times Travel brand) strips 100% phones while preserving brand name & website
    const pdfCustom = buildStayQuotePdfDocument({
      vm: {
        hotelName: hotel.hotelName,
        stars: 5,
        province: 'Hội An',
        roomName: 'Deluxe',
        fromDate: '2026-12-21',
        toDate: '2026-12-23',
        nights: 2,
        rooms: 1,
        adults: 2,
        declaredChildren: 0,
        childAges: [],
        unit: 'phòng/đêm',
        unitNoun: 'phòng',
        rateStatus: 'EXACT',
        showRoomTotal: true,
        roomTotal: 5000000,
        baseRoomOnlyTotal: 5000000,
        roomPerNight: 2500000,
        childSurchargeStatus: 'NONE',
        showGrandTotal: true,
        grandTotal: 5000000
      },
      policies: { includes: ['Bữa sáng buffet'], childrenAndSurcharges: [], conditions: [] },
      senderName: 'Linh 0969 024 222',
      senderPhone: '0969 024 222',
      branding: {
        mode: 'custom',
        brandName: 'Minh Anh Travel - 0912.888.999',
        logoDataUrl: '',
        contactFooter: 'Hotline: 0912.888.999 · minhanhtravel.vn'
      },
      doc: env.doc
    });
    const pdfCustomTxt = pdfCustom.textContent || '';
    assert.match(pdfCustomTxt, /Minh Anh Travel/);
    assert.match(pdfCustomTxt, /minhanhtravel\.vn/);
    assert.match(pdfCustomTxt, /5\.000\.000đ/);
    assert.doesNotMatch(pdfCustomTxt, PHONE_OR_ADVISORY_RE);

    const pdfTimes = buildStayQuotePdfDocument({
      vm: {
        hotelName: hotel.hotelName,
        stars: 5,
        province: 'Hội An',
        roomName: 'Deluxe',
        fromDate: '2026-12-21',
        toDate: '2026-12-23',
        nights: 2,
        rooms: 1,
        adults: 2,
        declaredChildren: 0,
        childAges: [],
        unit: 'phòng/đêm',
        unitNoun: 'phòng',
        rateStatus: 'EXACT',
        showRoomTotal: true,
        roomTotal: 5000000,
        baseRoomOnlyTotal: 5000000,
        roomPerNight: 2500000,
        childSurchargeStatus: 'NONE',
        showGrandTotal: true,
        grandTotal: 5000000
      },
      policies: { includes: [], childrenAndSurcharges: [], conditions: [] },
      senderName: 'Mai Khánh Linh',
      senderPhone: '0969.024.222',
      branding: { mode: 'times' },
      doc: env.doc
    });
    assert.doesNotMatch(pdfTimes.textContent || '', PHONE_OR_ADVISORY_RE);
  } finally {
    env.cleanup();
  }
});

test('v6.8.22 [TC02] #13.3: Shilla Monogram 23–24/12 (1 Superior + 1 Deluxe, room-only) shows per-room lines with ZERO duplicate "Người lớn: .../người" & ZERO phone across Preview, Copy & Combo PDF', async () => {
  const { mountComboQuoteView } = await import(repoFileUrl('src', 'views', 'ComboQuoteView.js'));
  const { buildComboQuotePdfDocument } = await import(repoFileUrl('src', 'views', 'QuotePdfBuilder.js'));
  const env = makeDomEnv();

  try {
    const host = env.doc.createElement('div');
    env.doc.body.appendChild(host);
    let copied = '';

    const combo = mountComboQuoteView(host, {
      canManageProfit: true,
      initialBranding: {
        mode: 'custom',
        brandName: 'SunSea Travel - 0988 123 456',
        logoDataUrl: '',
        contactFooter: 'Zalo: 0988 123 456'
      },
      initial: {
        hotelName: 'Shilla Monogram Quảng Nam Đà Nẵng',
        fromDate: '2026-12-23',
        toDate: '2026-12-24',
        rooms: [
          { roomName: 'Superior', roomsCount: 1, adults: 2, roomCost: '2.800.000', children: [], infants: 0 },
          { roomName: 'Deluxe', roomsCount: 1, adults: 2, roomCost: '3.600.000', children: [], infants: 0 }
        ],
        profit: { adult: '0' },
        senderName: 'Linh 0969 024 222',
        senderPhone: '0969 024 222'
      },
      onCopy: async (txt) => { copied = txt; }
    });

    const previewText = host.querySelector('[data-combo-zalo-preview="1"]').value;
    const cardText = host.querySelector('[data-combo-preview-card="1"]').textContent;

    await host.querySelector('[data-combo-copy-zalo="1"]').onclick();

    const pdfNode = buildComboQuotePdfDocument({
      sanitizedPayload: combo.getSanitizedPayload(),
      branding: {
        mode: 'custom',
        brandName: 'SunSea Travel - 0988 123 456',
        logoDataUrl: '',
        contactFooter: 'Zalo: 0988 123 456'
      },
      doc: env.doc
    });
    const pdfText = pdfNode.textContent || '';

    for (const [label, surface] of [['PreviewCard', cardText], ['Textarea', previewText], ['Copy', copied], ['ComboPDF', pdfText]]) {
      assert.match(surface, /Superior \(1 phòng × 1 đêm\):\s*2\.800\.000đ/, `${label} missing Superior room line:\n${surface}`);
      assert.match(surface, /Deluxe \(1 phòng × 1 đêm\):\s*3\.600\.000đ/, `${label} missing Deluxe room line:\n${surface}`);
      assert.match(surface, /6\.400\.000đ/, `${label} missing combined total:\n${surface}`);
      assert.equal((surface.match(/Người lớn/g) || []).length, 0, `${label} MUST NOT print duplicate Người lớn: .../người lines:\n${surface}`);
      assert.doesNotMatch(surface, PHONE_OR_ADVISORY_RE, `${label} leaked phone/advisory:\n${surface}`);
    }

    combo.destroy();
  } finally {
    env.cleanup();
  }
});

test('v6.8.22 [TC03] #9.1: Quick Code session (TIMESTRAVEL2027, cookie tt_ctv_sess, 0 Firebase JWT) issues & attaches BG code in BOTH Tra kỳ nghỉ and Tính combo', async () => {
  const { openClientQuoteModal } = await import(repoFileUrl('src', 'views', 'CtvTools.js'));
  const { mountComboQuoteView } = await import(repoFileUrl('src', 'views', 'ComboQuoteView.js'));
  const env = makeDomEnv('https://ctv.timestravel.vn/');

  try {
    // Simulate real Quick Code session (NO Firebase JWT, only session cookie hint + ctv_access_code)
    env.win.__ttCurrentAuthUser = null;
    env.win.__ttHasEdgeSession = true;
    env.win.__ttSessionRole = 'quick_code';
    env.win.sessionStorage.setItem('ctv_access_code', 'TIMESTRAVEL2027');

    const { hotel, detail } = makeBlissHotel();
    const calls = [];
    let seq = 880;
    const mockFetch = async (url, init) => {
      calls.push({ url: String(url), credentials: init?.credentials, headers: init?.headers || {}, body: JSON.parse(String(init?.body || '{}')) });
      const code = `BG000${++seq}`;
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, quoteCode: code, shareToken: `tok_${seq}`, quoteVersion: 1 })
      };
    };

    // 1. Tra kỳ nghỉ (CtvTools) — Copy & Save both issue BG code over cookie credentials with NO Authorization header
    let copiedStay = '';
    const savedQuotes = [];
    openClientQuoteModal({
      hotel,
      detail,
      authState: { unlocked: true, mode: 'quick_code', source: 'access_code' },
      initial: { fromDate: '2026-12-21', toDate: '2026-12-23', rooms: 1, adults: 2, children: 0 },
      onCopy: async (txt) => { copiedStay = txt; },
      onSaveQuote: (q) => { savedQuotes.push(q); },
      quoteShareOptions: { transport: mockFetch }
    });

    await env.doc.querySelector('[data-tt-copy-quote-zalo="1"]').onclick();
    assert.match(copiedStay, /Mã báo giá:\s*BG000881/, 'Quick Code Tra kỳ nghỉ Copy must attach BG code');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].credentials, 'same-origin');
    assert.equal(calls[0].headers.Authorization, undefined, 'Quick Code session has no Firebase JWT');
    assert.equal(calls[0].body.action, 'issue_code');

    // Save reuses the same BG code for unchanged draft without leaking phones
    await env.doc.querySelector('[data-tt-save-quote="1"]').onclick();
    assert.equal(savedQuotes.length, 1);
    assert.equal(savedQuotes[0].quoteCode, 'BG000881');

    // 2. Tính combo (ComboQuoteView) — Copy issues BG code over cookie credentials
    const host = env.doc.createElement('div');
    env.doc.body.appendChild(host);
    let copiedCombo = '';
    const combo = mountComboQuoteView(host, {
      canManageProfit: true,
      initial: {
        hotelName: 'Bliss Hội An Beach Resort & Wellness',
        fromDate: '2026-12-21',
        toDate: '2026-12-23',
        rooms: [{ roomName: 'Deluxe', roomsCount: 1, adults: 2, roomCost: '4.400.000', children: [], infants: 0 }],
        profit: { adult: '300.000' }
      },
      quoteShareOptions: { transport: mockFetch },
      onCopy: async (txt) => { copiedCombo = txt; }
    });

    await host.querySelector('[data-combo-copy-zalo="1"]').onclick();
    assert.match(copiedCombo, /Mã báo giá:\s*BG000882/, 'Quick Code Tính combo Copy must attach BG code');
    assert.doesNotMatch(copiedCombo, PHONE_OR_ADVISORY_RE);
    assert.equal(calls[1].credentials, 'same-origin');
    assert.equal(calls[1].headers.Authorization, undefined);
    combo.destroy();
  } finally {
    env.cleanup();
  }
});

test('v6.8.22 [TC04] #9.2: Bliss Hội An (Tra kỳ nghỉ -> Tính combo with Deluxe + Ocean Deluxe + 300k/night markup) preserves all options as SEPARATE alternatives (never sums into 2 rooms)', async () => {
  const { openClientQuoteModal } = await import(repoFileUrl('src', 'views', 'CtvTools.js'));
  const { buildComboQuotePdfDocument } = await import(repoFileUrl('src', 'views', 'QuotePdfBuilder.js'));
  const env = makeDomEnv();

  try {
    const { hotel, detail } = makeBlissHotel();
    let copiedAlt = '';

    openClientQuoteModal({
      hotel,
      detail,
      initial: { fromDate: '2026-12-21', toDate: '2026-12-23', rooms: 1, adults: 2, children: 0, markupPerNight: 300000 },
      onCopy: async (txt) => { copiedAlt = txt; }
    });

    // Tick second room option "Ocean Deluxe" in Tra kỳ nghỉ
    const extraCheckboxes = [...env.doc.querySelectorAll('.tt-qb-multi-chip input[type="checkbox"]')];
    assert.equal(extraCheckboxes.length, 1, 'Ocean Deluxe checkbox must be present');
    extraCheckboxes[0].checked = true;
    extraCheckboxes[0].onchange();

    // Switch to Tính combo via 1-tap button
    env.doc.querySelector('[data-tt-switch-to-combo="1"]').onclick();

    const comboPane = env.doc.querySelector('.tt-qb-combo-pane');
    const roomBoxes = [...comboPane.querySelectorAll('[data-combo-room-idx]')];
    assert.equal(roomBoxes.length, 2, 'Both Deluxe and Ocean Deluxe must be preserved in Combo');
    assert.equal(roomBoxes[0].getAttribute('data-combo-room-mode'), 'alternative');
    assert.equal(roomBoxes[1].getAttribute('data-combo-room-mode'), 'alternative');

    // Both alternatives keep FULL 2 adults (NOT split into 1+1!) and NO false allocation warning
    const adultInputs = [...comboPane.querySelectorAll('[data-combo-room-adults="1"]')];
    assert.deepEqual(adultInputs.map((i) => i.value), ['2', '2']);
    const allocWarn = comboPane.querySelector('[data-combo-room-allocation-warning="1"]');
    assert.equal(allocWarn.hidden, true, 'Alternative options must NOT trigger room allocation mismatch warning');

    // Check preview text & copy text:
    // Option 1 Deluxe: 2.2M * 2 nights + 300k * 2 nights = 5.000.000đ
    // Option 2 Ocean Deluxe: 2.6M * 2 nights + 300k * 2 nights = 5.800.000đ
    // NEVER summed to 10.800.000đ!
    const comboCopyBtn = comboPane.querySelector('[data-combo-copy-zalo="1"]');
    assert.equal(comboCopyBtn.disabled, false, 'Inherited markup must immediately unlock Copy');
    await comboCopyBtn.onclick();

    assert.match(copiedAlt, /Phương án 1 — Deluxe \(1 phòng × 2 đêm\):\s*5\.000\.000đ/);
    assert.match(copiedAlt, /Phương án 2 — Ocean Deluxe \(1 phòng × 2 đêm\):\s*5\.800\.000đ/);
    assert.ok(!copiedAlt.includes('10.800.000'), 'Alternative options MUST NEVER be summed together into 2 rooms!');
    assert.doesNotMatch(copiedAlt, PHONE_OR_ADVISORY_RE);

    // Also verify Combo PDF for alternative options
    const pdfAlt = buildComboQuotePdfDocument({
      sanitizedPayload: {
        hotelName: hotel.hotelName,
        fromDate: '2026-12-21',
        toDate: '2026-12-23',
        nights: 2,
        isCombo: false,
        canFinalizeClientQuote: true,
        roomCompareMode: 'alternative',
        roomsSummary: 'Deluxe / Ocean Deluxe',
        counts: { adults: 2, children: 0, infants: 0 },
        roomPricingLines: [
          { label: 'Phương án 1 — Deluxe (1 phòng × 2 đêm)', displayTotal: '5.000.000đ', total: 5000000, isAlternative: true },
          { label: 'Phương án 2 — Ocean Deluxe (1 phòng × 2 đêm)', displayTotal: '5.800.000đ', total: 5800000, isAlternative: true }
        ],
        perPersonLines: [],
        grandTotal: 5000000,
        displayGrandTotal: '5.000.000đ'
      },
      doc: env.doc
    });
    const pdfAltTxt = pdfAlt.textContent || '';
    assert.match(pdfAltTxt, /Phương án 1 — Deluxe \(1 phòng × 2 đêm\):\s*5\.000\.000đ/);
    assert.match(pdfAltTxt, /Phương án 2 — Ocean Deluxe \(1 phòng × 2 đêm\):\s*5\.800\.000đ/);
    assert.doesNotMatch(pdfAltTxt, PHONE_OR_ADVISORY_RE);
  } finally {
    env.cleanup();
  }
});

test('v6.8.22 [TC05] #10: clearChildAgesIfZero clears stale child ages/birthdates on 0 -> 1 -> 2 -> 0 -> 1 in BOTH CtvTools & ComboQuoteView', async () => {
  const { openClientQuoteModal } = await import(repoFileUrl('src', 'views', 'CtvTools.js'));
  const { mountComboQuoteView } = await import(repoFileUrl('src', 'views', 'ComboQuoteView.js'));
  const env = makeDomEnv();

  try {
    // 1. CtvTools 0 -> 1 -> 2 -> 0 -> 1
    const { hotel, detail } = makeBlissHotel();
    openClientQuoteModal({
      hotel,
      detail,
      initial: { fromDate: '2026-12-21', toDate: '2026-12-23', rooms: 1, adults: 2, children: 0 }
    });
    const kidsInp = env.doc.querySelectorAll('.tt-qb-pax-row input[type="number"]')[2];
    const agesWrap = env.doc.querySelector('[data-tt-quote-child-ages-wrap="1"]');
    const agesInp = env.doc.querySelector('[data-tt-quote-child-ages-input="1"]');
    const previewTa = env.doc.querySelector('[data-tt-quote-preview-area="1"]');

    assert.equal(agesWrap.hidden, true);
    kidsInp.value = '2';
    kidsInp.oninput();
    assert.equal(agesWrap.hidden, false);
    agesInp.value = '4, 2-2-22';
    agesInp.oninput();
    assert.match(previewTa.value, /2 trẻ em \(tuổi: 4, 4\)/);

    // Drop to 0 via keyup/change -> clears completely
    kidsInp.value = '0';
    kidsInp.onkeyup();
    assert.equal(agesWrap.hidden, true);
    assert.equal(agesInp.value, '');
    assert.match(previewTa.value, /Số lượng:\s*1 phòng · 2 người lớn(?:\r?\n|$)/);
    assert.ok(!previewTa.value.includes('2 trẻ em') && !previewTa.value.includes('tuổi: 4'));

    // Re-increment to 1 -> input stays completely blank (0 stale data!)
    kidsInp.value = '1';
    kidsInp.onchange();
    assert.equal(agesWrap.hidden, false);
    assert.equal(agesInp.value, '');
    assert.match(previewTa.value, /1 trẻ em \(chưa nhập tuổi\)/);

    // 2. ComboQuoteView add child -> type age -> remove to 0 -> add back -> clean empty box
    const host = env.doc.createElement('div');
    env.doc.body.appendChild(host);
    const combo = mountComboQuoteView(host, {
      canManageProfit: true,
      initial: {
        hotelName: 'Bliss Hội An',
        fromDate: '2026-12-21',
        toDate: '2026-12-23',
        rooms: [{ roomName: 'Deluxe', adults: 2, roomCost: '4.400.000', children: [], infants: 0 }],
        profit: { adult: '0' }
      }
    });
    assert.equal(host.querySelector('[data-combo-child-ages-shared="1"]'), null);
    host.querySelector('[data-combo-add-child="1"]').onclick();
    const sharedBox = host.querySelector('[data-combo-child-ages-shared="1"]');
    assert.ok(sharedBox);
    sharedBox.value = '7';
    sharedBox.oninput();
    assert.equal(combo.getState().rooms[0].childAgesRaw, '7');

    // Remove child -> 0 children -> clears childAgesRaw via clearChildAgesIfZero
    host.querySelector('[data-combo-remove-child="1"]').onclick();
    assert.equal(host.querySelector('[data-combo-child-ages-shared="1"]'), null);
    assert.equal(combo.getState().rooms[0].childAgesRaw, '');

    // Add child back -> empty input
    host.querySelector('[data-combo-add-child="1"]').onclick();
    assert.equal(host.querySelector('[data-combo-child-ages-shared="1"]').value, '');
    combo.destroy();
  } finally {
    env.cleanup();
  }
});

test('v6.8.22 [TC06] Hygiene: Zero Emoji Unicode & wired clearChildAgesIfZero + stripPhonesFromQuoteText across owned views', () => {
  const emojiRx = /\p{Extended_Pictographic}/u;
  const files = [
    'src/views/CtvTools.js',
    'src/views/ComboQuoteView.js',
    'src/views/QuotePdfBuilder.js',
    'tests/v6822_quote_combo_nophone.test.cjs'
  ];
  for (const rel of files) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(emojiRx.test(src), false, `Emoji found in ${rel}`);
  }
  const ctvSrc = fs.readFileSync(path.join(ROOT, 'src/views/CtvTools.js'), 'utf8');
  const comboSrc = fs.readFileSync(path.join(ROOT, 'src/views/ComboQuoteView.js'), 'utf8');
  const pdfSrc = fs.readFileSync(path.join(ROOT, 'src/views/QuotePdfBuilder.js'), 'utf8');

  assert.equal(ctvSrc.includes('data-tt-quote-public-summary'), false, 'CtvTools.js must remove publicSummaryBox');
  assert.ok(ctvSrc.includes('stripPhonesFromQuoteText'), 'CtvTools.js must wire stripPhonesFromQuoteText');
  assert.ok(ctvSrc.includes('clearChildAgesIfZero'), 'CtvTools.js must wire clearChildAgesIfZero');
  assert.ok(comboSrc.includes('stripPhonesFromQuoteText'), 'ComboQuoteView.js must wire stripPhonesFromQuoteText');
  assert.ok(comboSrc.includes('clearChildAgesIfZero'), 'ComboQuoteView.js must wire clearChildAgesIfZero');
  assert.ok(pdfSrc.includes('stripPhonesFromQuoteText'), 'QuotePdfBuilder.js must wire stripPhonesFromQuoteText');
  assert.equal(pdfSrc.includes('Tư vấn và đặt dịch vụ'), false, 'QuotePdfBuilder.js must remove advisory contact line');
});
