'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const ROOT = path.resolve(__dirname, '..');
const { Window } = loadHappyDom();

const SAMPLE_JPEG_DATA_URL =
  'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
const SAMPLE_LOGO_PNG_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRX0AAAAASUVORK5CYII=';

function makeDomEnv() {
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const prev = {
    document: globalThis.document,
    window: globalThis.window,
    localStorage: globalThis.localStorage,
    CustomEvent: globalThis.CustomEvent,
    Event: globalThis.Event
  };
  globalThis.document = win.document;
  globalThis.window = win;
  globalThis.localStorage = win.localStorage;
  globalThis.CustomEvent = win.CustomEvent;
  globalThis.Event = win.Event;
  win.document.body.innerHTML =
    '<dialog id="tt-quote-builder-modal"><h2 id="tt-quote-builder-title"></h2><div id="tt-quote-builder-body"></div></dialog>';
  const dlg = win.document.getElementById('tt-quote-builder-modal');
  dlg.showModal = () => { dlg.open = true; };
  dlg.close = () => { dlg.open = false; };
  return {
    win,
    dlg,
    cleanup() {
      globalThis.document = prev.document;
      globalThis.window = prev.window;
      globalThis.localStorage = prev.localStorage;
      globalThis.CustomEvent = prev.CustomEvent;
      globalThis.Event = prev.Event;
      win.close();
    }
  };
}

function makeMockVendorLoaders() {
  let savedCount = 0;
  return {
    getSavedCount: () => savedCount,
    loaders: {
      loadModernScreenshot: async () => ({
        domToJpeg: async () => SAMPLE_JPEG_DATA_URL
      }),
      loadPdfLib: async () => ({
        PDFDocument: {
          create: async () => ({
            embedJpg: async (bytes) => {
              assert.ok(bytes instanceof Uint8Array && bytes.length > 10);
              return { width: 1588, height: 2246 };
            },
            addPage: () => ({ drawImage: () => {} }),
            save: async () => {
              savedCount += 1;
              return new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55]);
            }
          })
        }
      })
    }
  };
}

test('v6.8 INV-7 [1/6]: All 4/4 PDF types in Custom Brand mode have ZERO Times Travel traces, exact filename, dot VND format & fonts.load wait', async () => {
  const {
    exportStayQuotePdf,
    exportComboQuotePdf,
    exportGenericServiceQuotePdf,
    formatQuotePdfFilename
  } = await import(repoFileUrl('src', 'views', 'QuotePdfBuilder.js'));
  const { computeComboQuote, toSanitizedClientQuotePayload } = await import(repoFileUrl('src', 'ComboEngine.js'));
  const { setVendorLoadersForTest } = await import(repoFileUrl('src', 'utils', 'lazyVendor.js'));

  const env = makeDomEnv();
  const fontLoadCalls = [];
  env.win.document.fonts = {
    load: async (spec) => { fontLoadCalls.push(spec); return []; },
    ready: Promise.resolve()
  };

  const mock = makeMockVendorLoaders();
  setVendorLoadersForTest(mock.loaders);

  const createdAt = new Date('2026-12-20T09:00:00+07:00');
  const customBranding = {
    mode: 'custom',
    brandName: 'Minh Anh Luxury Travel',
    logoDataUrl: SAMPLE_LOGO_PNG_URL,
    contactFooter: 'Zalo tư vấn: 0912.888.999'
  };

  try {
    // 1. Stay Quote PDF (custom brand)
    const stayRes = await exportStayQuotePdf({
      vm: {
        hotelName: 'Bliss Hội An Beach Resort & Wellness',
        stars: 5,
        province: 'Hội An',
        roomName: 'Deluxe Garden View',
        fromDate: '2026-12-23',
        toDate: '2026-12-25',
        nights: 2,
        rooms: 1,
        adults: 2,
        declaredChildren: 0,
        childAges: [],
        unit: 'phòng/đêm',
        unitNoun: 'phòng',
        rateStatus: 'EXACT',
        showRoomTotal: true,
        roomTotal: 5060000,
        baseRoomOnlyTotal: 5060000,
        roomPerNight: 2530000,
        childSurchargeStatus: 'NONE',
        showGrandTotal: true,
        grandTotal: 5060000,
        needsSalesAllotmentCheck: true
      },
      policies: {
        includes: ['Bữa sáng buffet hằng ngày cho 2 khách'],
        childrenAndSurcharges: ['Dưới 6 tuổi: Miễn phí ăn sáng'],
        conditions: ['Không hoàn hủy sau khi xác nhận đặt phòng']
      },
      branding: customBranding,
      createdAt,
      doc: env.win.document
    });

    assert.equal(stayRes.ok, true);
    assert.equal(stayRes.filename, 'Báo giá Minh Anh Luxury Travel - Bliss Hội An Beach Resort & Wellness - 20-12-2026.pdf');
    assert.doesNotMatch(stayRes.sheetText + stayRes.sheetHtml, /times\s*travel|timestravel\.vn|nâng\s*tầm\s*trải\s*nghiệm/i);
    assert.doesNotMatch(stayRes.sheetText, /ĐIỀU KIỆN ÁP DỤNG|Điều kiện áp dụng|Không hoàn hủy/i);
    assert.match(stayRes.sheetText, /5\.060\.000đ/);
    assert.doesNotMatch(stayRes.sheetText, /5\.060\.000 đ/);
    assert.match(stayRes.sheetText, /Minh Anh Luxury Travel/);
    assert.doesNotMatch(stayRes.sheetText, /0912\.888\.999|Tư vấn và đặt dịch vụ/i, 'Hotel PDF must strip all phone numbers including custom contactFooter (#13)');
    assert.match(stayRes.sheetHtml, /object-fit:\s*contain/i);

    // 2. Combo Quote PDF (custom brand)
    const comboResult = computeComboQuote({
      hotelId: 'h-pq',
      fromDate: '2026-12-23',
      toDate: '2026-12-25',
      rooms: [{ roomName: 'Deluxe', adults: 2, roomCost: '4.400.000' }],
      flight: { enabled: true, adultFare: '1.800.000' },
      profit: { adult: '200.000' }
    });
    const sanitizedCombo = toSanitizedClientQuotePayload(comboResult, {
      hotelName: 'Radisson Blu Resort Phú Quốc',
      fromDate: '2026-12-23',
      toDate: '2026-12-25',
      nights: 2,
      roomsSummary: 'Deluxe',
      conditions: ['Không hoàn hủy vé máy bay']
    });
    const comboRes = await exportComboQuotePdf({
      sanitizedPayload: sanitizedCombo,
      policies: { includes: ['Đón tiễn sân bay theo lịch resort'], conditions: ['Điều kiện ẩn'] },
      branding: customBranding,
      createdAt,
      doc: env.win.document
    });

    assert.equal(comboRes.ok, true);
    assert.equal(comboRes.filename, 'Báo giá Minh Anh Luxury Travel - Radisson Blu Resort Phú Quốc - 20-12-2026.pdf');
    assert.doesNotMatch(comboRes.sheetText + comboRes.sheetHtml, /times\s*travel|timestravel\.vn|nâng\s*tầm\s*trải\s*nghiệm/i);
    assert.doesNotMatch(comboRes.sheetText, /ĐIỀU KIỆN ÁP DỤNG|Điều kiện áp dụng/i);
    assert.match(comboRes.sheetText, /Giá tạm tính\. Phòng và chuyến bay sẽ được kiểm tra lại khi đặt\./);
    assert.match(comboRes.sheetText, /8\.400\.000đ/);

    // 3. Ticket Quote PDF (custom brand)
    const ticketRes = await exportGenericServiceQuotePdf({
      kind: 'ticket',
      title: 'Sun World Fansipan Legend',
      destination: 'Sa Pa',
      rows: [
        { name: 'Cáp treo Fansipan khứ hồi', note: 'Áp dụng khách ngoại tỉnh', adultPrice: 800000, childPrice: 550000 },
        { name: 'Combo Cáp treo + Buffet trưa', note: 'Trọn gói trong ngày', adultPrice: 1050000, childPrice: 750000 }
      ],
      notes: ['Xuất vé QR điện tử sau khi xác nhận thanh toán.'],
      branding: customBranding,
      createdAt,
      doc: env.win.document
    });

    assert.equal(ticketRes.ok, true);
    assert.equal(ticketRes.filename, 'Báo giá Minh Anh Luxury Travel - Sun World Fansipan Legend - 20-12-2026.pdf');
    assert.doesNotMatch(ticketRes.sheetText + ticketRes.sheetHtml, /times\s*travel|timestravel\.vn|nâng\s*tầm\s*trải\s*nghiệm/i);
    assert.match(ticketRes.sheetText, /800\.000đ/);
    assert.match(ticketRes.sheetText, /1\.050\.000đ/);

    // 4. Tour / Landtour Quote PDF (custom brand, empty contactFooter -> hides footer contact cleanly)
    const tourRes = await exportGenericServiceQuotePdf({
      kind: 'tour',
      title: 'Landtour Đà Nẵng - Hội An 3N2Đ',
      destination: 'Đà Nẵng',
      rows: [
        { item: 'Tour trọn gói khách sạn 4 sao', qty: '4 khách', unitPrice: 3450000, lineTotal: 13800000 }
      ],
      notes: ['Xe du lịch đời mới đưa đón theo chương trình.'],
      branding: { mode: 'custom', brandName: 'Hải Đăng Boutique Tours', logoDataUrl: '', contactFooter: '' },
      createdAt,
      doc: env.win.document
    });

    assert.equal(tourRes.ok, true);
    assert.equal(tourRes.filename, 'Báo giá Hải Đăng Boutique Tours - Landtour Đà Nẵng - Hội An 3N2Đ - 20-12-2026.pdf');
    assert.doesNotMatch(tourRes.sheetText + tourRes.sheetHtml, /times\s*travel|timestravel\.vn|nâng\s*tầm\s*trải\s*nghiệm/i);
    assert.match(tourRes.sheetText, /13\.800\.000đ/);

    // Default Times Travel mode filename preserved
    assert.equal(
      formatQuotePdfFilename('Sun World Fansipan Legend', createdAt, { mode: 'times' }),
      'Báo giá Times Travel - Sun World Fansipan Legend - 20-12-2026.pdf'
    );
    assert.ok(fontLoadCalls.length >= 3, 'Must invoke doc.fonts.load before screenshot capture');
    assert.equal(mock.getSavedCount(), 4, 'All 4 PDF types must invoke pdf-lib save()');
  } finally {
    setVendorLoadersForTest(null);
    env.cleanup();
  }
});

test('v6.8 INV-7 [2/6]: openPdfBrandPreviewModal toggles Times Travel <-> Custom brand, persists localStorage + onSaveBranding & updates live preview', async () => {
  const {
    openPdfBrandPreviewModal,
    buildGenericServiceQuotePdfDocument,
    exportGenericServiceQuotePdf,
    CUSTOM_PDF_BRANDING_STORAGE_KEY
  } = await import(repoFileUrl('src', 'views', 'QuotePdfBuilder.js'));
  const { setVendorLoadersForTest } = await import(repoFileUrl('src', 'utils', 'lazyVendor.js'));

  const env = makeDomEnv();
  const mock = makeMockVendorLoaders();
  setVendorLoadersForTest(mock.loaders);

  try {
    let savedBrandingArg = null;
    const ctrl = openPdfBrandPreviewModal({
      title: 'Xem trước PDF Vé vui chơi',
      doc: env.win.document,
      onSaveBranding: async (b) => { savedBrandingArg = b; },
      buildDocumentFn: (branding, d) => buildGenericServiceQuotePdfDocument({
        kind: 'ticket',
        title: 'Sun World Bà Nà Hills',
        destination: 'Đà Nẵng',
        rows: [{ name: 'Cáp treo khứ hồi', adultPrice: 900000, childPrice: 750000 }],
        branding,
        doc: d
      }),
      exportFn: (branding) => exportGenericServiceQuotePdf({
        kind: 'ticket',
        title: 'Sun World Bà Nà Hills',
        destination: 'Đà Nẵng',
        rows: [{ name: 'Cáp treo khứ hồi', adultPrice: 900000, childPrice: 750000 }],
        branding,
        createdAt: new Date('2026-12-21T08:00:00+07:00'),
        doc: env.win.document
      })
    });

    // Default mode = Times Travel
    const previewHost = env.win.document.querySelector('[data-pdf-brand-preview-host="1"]');
    assert.match(previewHost.textContent, /TIMES TRAVEL/);
    assert.equal(env.win.document.querySelector('[data-pdf-brand-custom-fields="1"]').hidden, true);

    // Switch to "Thương hiệu của tôi"
    env.win.document.querySelector('[data-pdf-brand-mode="custom"]').onclick();
    assert.equal(env.win.document.querySelector('[data-pdf-brand-custom-fields="1"]').hidden, false);

    const nameInp = env.win.document.querySelector('[data-pdf-brand-name="1"]');
    nameInp.value = 'An Nhiên Holidays';
    nameInp.oninput();
    const contactInp = env.win.document.querySelector('[data-pdf-brand-contact="1"]');
    contactInp.value = 'Hotline 0905.111.222';
    contactInp.oninput();

    assert.match(previewHost.textContent, /An Nhiên Holidays/);
    assert.doesNotMatch(previewHost.textContent + previewHost.innerHTML, /times\s*travel|timestravel\.vn/i);

    const exported = await ctrl.triggerExport();
    assert.equal(exported.ok, true);
    assert.equal(exported.filename, 'Báo giá An Nhiên Holidays - Sun World Bà Nà Hills - 21-12-2026.pdf');
    assert.equal(savedBrandingArg?.mode, 'custom');
    assert.equal(savedBrandingArg?.brandName, 'An Nhiên Holidays');

    const stored = JSON.parse(env.win.localStorage.getItem(CUSTOM_PDF_BRANDING_STORAGE_KEY));
    assert.equal(stored.mode, 'custom');
    assert.equal(stored.brandName, 'An Nhiên Holidays');
    assert.equal(stored.contactFooter, 'Hotline 0905.111.222');

    ctrl.close();
  } finally {
    setVendorLoadersForTest(null);
    env.cleanup();
  }
});

test('v6.8 [3/6]: CtvTools pink modal — 1-box DateRangePicker, CurrencyMarkupInput (700.000đ preserved), 3-5 extra rooms + Xem thêm, conditional child ages, no Điều kiện áp dụng in Zalo', async () => {
  const { openClientQuoteModal, extractPoliciesForQuote } = await import(repoFileUrl('src', 'views', 'CtvTools.js'));
  const env = makeDomEnv();

  try {
    const rooms = [
      'Deluxe Garden View',
      'Deluxe Ocean View',
      'Premier Lagoon',
      'Grand Suite',
      'Executive Beachfront',
      'One Bedroom Pool Villa',
      'Two Bedroom Pool Villa'
    ].map((room, idx) => ({
      room,
      rates: [{
        amount: 2000000 + idx * 300000,
        unit: 'VND/room/night',
        cellStatus: 'PRICE',
        colLabel: '01/01/2026 - 31/12/2027',
        period: { periods: [{ from: '2026-01-01', to: '2027-12-31' }], blackouts: [], weekdayCodes: [] }
      }]
    }));

    const hotel = { id: 'h-pink', hotelName: 'Bliss Hội An Resort', province: 'Hội An', stars: 5 };
    const detail = {
      ...hotel,
      programs: [{
        id: 'p-2027',
        title: 'Hợp đồng 2027 — Gói Ưu Đãi Toàn Diện',
        kind: 'contract',
        includes: [{ text: 'Ăn sáng buffet cho 2 khách' }],
        children: [{ text: 'Trẻ dưới 6 tuổi miễn phí' }],
        conditions: [{ text: 'Không hoàn hủy trong vòng 14 ngày trước khi nhận phòng' }],
        prices: [{ rows: rooms }]
      }]
    };

    // Source policies MUST preserve conditions!
    const sourcePol = extractPoliciesForQuote(detail, { preferredProgramTitle: 'Hợp đồng 2027 — Gói Ưu Đãi Toàn Diện', stayNights: 2 });
    assert.ok(sourcePol.conditions.some((c) => c.includes('Không hoàn hủy')), 'Source table policies must retain conditions');

    openClientQuoteModal({
      hotel,
      detail,
      initial: { fromDate: '2026-12-23', toDate: '2026-12-25', rooms: 1, adults: 2, children: 0 }
    });

    // 1. Unified DateRangePicker mounted with 2 sr-only proxy inputs
    const drp = env.win.document.querySelector('.tt-qb-stay-pane [data-tt-drp="range"]');
    assert.ok(drp, 'DateRangePicker must be mounted inside stay modal');
    const proxyDates = env.win.document.querySelectorAll('.tt-qb-stay-pane input[type="date"]');
    assert.equal(proxyDates.length, 2);
    assert.match(drp.querySelector('.tt-drp-label').textContent, /23\/12 → 25\/12 · 2 đêm/);

    // 2. Full program badge separated from room select (not truncated!)
    const progBadge = env.win.document.querySelector('[data-tt-quote-program-badge="1"]');
    assert.match(progBadge.textContent, /Hợp đồng 2027 — Gói Ưu Đãi Toàn Diện/);

    // 3. Rooms + Adults + Children in same row, and Child Ages hidden when children === 0
    assert.equal(env.win.document.querySelectorAll('.tt-qb-pax-row input[type="number"]').length, 3);
    const agesWrap = env.win.document.querySelector('[data-tt-quote-child-ages-wrap="1"]');
    assert.equal(agesWrap.hidden, true, 'Child ages input must be hidden when 0 children');

    // Increase children to 1 -> reveals child ages input
    const kidsInput = env.win.document.querySelectorAll('.tt-qb-pax-row input[type="number"]')[2];
    kidsInput.value = '1';
    kidsInput.oninput();
    assert.equal(agesWrap.hidden, false, 'Child ages input must show when children > 0');
    kidsInput.value = '0';
    kidsInput.oninput();
    assert.equal(agesWrap.hidden, true);

    // 4. Extra rooms grouped by program: 1 program title, 4 visible by default (within 3-5), "Xem thêm hạng phòng ↓" expands rest!
    const extraGroups = env.win.document.querySelectorAll('[data-tt-extra-group]');
    assert.equal(extraGroups.length, 1, 'Program title printed once per group');
    const chipsBefore = [...extraGroups[0].querySelectorAll('.tt-qb-multi-chip')];
    assert.equal(chipsBefore.length, 6, '6 remaining rooms (excluding main room)');
    assert.equal(chipsBefore.filter((c) => !c.hidden).length, 4, 'Default shows 4 rooms (within 3-5)');
    const expandBtn = extraGroups[0].querySelector('[data-tt-extra-expand="1"]');
    assert.ok(expandBtn && expandBtn.textContent.includes('Xem thêm hạng phòng ↓'));
    expandBtn.onclick();
    const chipsAfter = [...env.win.document.querySelectorAll('[data-tt-extra-group] .tt-qb-multi-chip')];
    assert.equal(chipsAfter.filter((c) => !c.hidden).length, 6, 'Clicking Xem thêm reveals all 6 extra rooms');

    // 5. CurrencyMarkupInput: typing custom 700000 preserves exact 700.000đ & updates quote to 5.400.000đ (2 nights x 2.7M)
    const markupInp = env.win.document.querySelector('[data-tt-quote-markup="1"]');
    markupInp.value = '700000';
    markupInp.dispatchEvent(new env.win.Event('input', { bubbles: true }));
    assert.equal(markupInp.value, '700.000đ', 'Must preserve custom non-preset markup 700.000đ');

    const zaloTxt = env.win.document.querySelector('.tt-qb-stay-pane textarea').value;
    assert.match(zaloTxt, /5\.400\.000đ/, '2 nights x (2.000.000 + 700.000) = 5.400.000đ');
    assert.doesNotMatch(zaloTxt, /5\.400\.000 đ/);
    // Mục 11.3: ZERO "Điều kiện áp dụng" in Zalo copy text
    assert.doesNotMatch(zaloTxt, /Điều kiện áp dụng|Không hoàn hủy trong vòng 14 ngày/i);
  } finally {
    env.cleanup();
  }
});

test('v6.8 [4/6]: CtvTools 5 bottom buttons — Copy Zalo NEVER fires booking event; Confirm Booking & Send to Sales dispatches times-request-draft with quotedRoomNights', async () => {
  const { openClientQuoteModal } = await import(repoFileUrl('src', 'views', 'CtvTools.js'));
  const env = makeDomEnv();

  try {
    const hotel = { id: 'h-book-1', hotelName: 'Meliá Đà Nẵng Beach Resort', province: 'Đà Nẵng', stars: 5 };
    const detail = {
      ...hotel,
      programs: [{
        id: 'p-1',
        title: 'Hợp đồng 2027',
        kind: 'contract',
        prices: [{
          rows: [{
            room: 'Deluxe Ocean View',
            rates: [{
              amount: 2500000,
              unit: 'VND/room/night',
              cellStatus: 'PRICE',
              colLabel: '01/01/2026 - 31/12/2027',
              period: { periods: [{ from: '2026-01-01', to: '2027-12-31' }], blackouts: [], weekdayCodes: [] }
            }]
          }]
        }]
      }]
    };

    const draftEvents = [];
    const salesCalls = [];
    let copiedText = '';
    env.win.document.addEventListener('times-request-draft', (ev) => {
      draftEvents.push(ev.detail);
    });

    openClientQuoteModal({
      hotel,
      detail,
      initial: { fromDate: '2026-12-23', toDate: '2026-12-26', rooms: 2, adults: 4 },
      onCopy: async (txt) => { copiedText = txt; },
      onAskSales: (payload) => { salesCalls.push(payload); }
    });

    // Exactly 5 bottom buttons
    const actionBtns = env.win.document.querySelectorAll('[data-tt-quote-actions="1"] > button');
    assert.equal(actionBtns.length, 5, 'Must have exactly 5 bottom action buttons');

    // Step 1: Click Copy Zalo -> ONLY copies text, ZERO draft events, ZERO sales calls!
    const copyBtn = env.win.document.querySelector('[data-tt-copy-quote-zalo="1"]');
    await copyBtn.onclick();
    assert.ok(copiedText.includes('15.000.000đ'), '2 rooms x 3 nights x 2.5M = 15.000.000đ');
    assert.equal(draftEvents.length, 0, 'Copy Zalo MUST NEVER dispatch times-request-draft');
    assert.equal(salesCalls.length, 0, 'Copy Zalo MUST NEVER call onAskSales');

    // Step 2: Click "Chốt đơn & gửi Sales" -> shows confirmation panel first (still 0 events!)
    const confirmBtn = env.win.document.querySelector('[data-tt-confirm-booking-sales="1"]');
    confirmBtn.onclick();
    const confirmPanel = env.win.document.querySelector('[data-tt-confirm-booking-panel="1"]');
    assert.equal(confirmPanel.hidden, false, 'Confirmation panel must open before sending order');
    assert.match(confirmPanel.textContent, /2 phòng × 3 đêm = 6 đêm phòng/);
    assert.equal(draftEvents.length, 0, 'Opening confirmation step must not dispatch event yet');

    // Step 3: Click "Xác nhận chốt đơn & gửi Sales" -> opens SharedBookingRequestModal (#9.1), click Web submit -> dispatches CustomEvent
    const submitBtn = env.win.document.querySelector('[data-tt-confirm-booking-submit="1"]');
    submitBtn.onclick();
    const sbmWebBtn = env.win.document.querySelector('[data-tt-sbm="btn-web"]');
    if (sbmWebBtn) {
      sbmWebBtn.click();
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(draftEvents.length, 1);
    assert.equal(draftEvents[0].roomsCount, 2);
    assert.equal(draftEvents[0].nightsCount, 3);
    assert.equal(draftEvents[0].quotedRoomNights, 6);
    assert.equal(draftEvents[0].orderIntent, 'CONFIRM_BOOKING');
    assert.equal(salesCalls.length, 1);
    assert.equal(salesCalls[0].quotedRoomNights, 6);
    assert.equal(salesCalls[0].orderIntent, 'CONFIRM_BOOKING');
  } finally {
    env.cleanup();
  }
});

test('v6.8 INV-7 [5/6]: ComboQuoteView 1-screen — 6 presets (data-combo-add-service on Dịch vụ khác), optional flight schedule ("Tạm tính – chưa chốt chuyến bay"), "Chưa nhập" missing badge & copy lock, manual-only single supplement', async () => {
  const { mountComboQuoteView } = await import(repoFileUrl('src', 'views', 'ComboQuoteView.js'));
  const env = makeDomEnv();

  try {
    const host = env.win.document.createElement('div');
    env.win.document.body.append(host);
    let copiedText = '';

    const combo = mountComboQuoteView(host, {
      canManageProfit: true,
      initial: {
        hotelName: 'InterContinental Đà Nẵng',
        fromDate: '2026-12-23',
        toDate: '2026-12-25',
        // 1 adult (odd headcount) -> MUST NOT auto-add single-room supplement!
        rooms: [{ roomName: 'Classic Room', adults: 1, roomCost: '4.000.000', infants: 0 }],
        profit: { adult: '200.000' }
      },
      onCopy: async (txt) => { copiedText = txt; }
    });

    // 1. DateRangePicker mounted with proxy inputs
    assert.ok(host.querySelector('[data-tt-drp="range"]'));
    assert.ok(host.querySelector('[data-combo-from="1"]'));
    assert.ok(host.querySelector('[data-combo-to="1"]'));

    // 2. Odd headcount (1 adult) does NOT auto-add single supplement (4.000.000 + 200.000 = 4.200.000đ)
    assert.equal(combo.getComboResult().grandTotal, 4200000);

    // 3. "+ Thêm dịch vụ" opens 6 presets, with data-combo-add-service="1" on "Dịch vụ khác"
    const addMenuBtn = host.querySelector('[data-combo-add-menu-toggle="1"]');
    const presetMenu = host.querySelector('[data-combo-preset-menu="1"]');
    assert.equal(presetMenu.hidden, true);
    addMenuBtn.onclick();
    assert.equal(presetMenu.hidden, false);
    const presetBtns = [...presetMenu.querySelectorAll('[data-combo-preset]')];
    assert.deepEqual(
      presetBtns.map((b) => b.textContent),
      ['Vé máy bay', 'Xe', 'Giường phụ', 'Bữa ăn', 'Vé tham quan', 'Dịch vụ khác']
    );
    const otherPresetBtn = presetMenu.querySelector('[data-combo-preset="other"]');
    assert.equal(otherPresetBtn.getAttribute('data-combo-add-service'), '1');

    // 4. Enable Flight via preset -> flight itinerary is shown ONLY now, NOT required for copying!
    presetMenu.querySelector('[data-combo-preset="flight"]').onclick();
    assert.ok(host.querySelector('[data-combo-flight-triptype="1"]'));
    assert.ok(host.querySelector('[data-combo-flight-out-nextday="1"]'));

    // Adult fare blank -> "Chưa nhập" badge visible AND copy button locked!
    const flightMissingBadge = host.querySelector('[data-combo-missing-badge="flight_adult"]');
    assert.equal(flightMissingBadge.hidden, false);
    assert.equal(flightMissingBadge.textContent, 'Chưa nhập');
    assert.equal(host.querySelector('[data-combo-copy-zalo="1"]').disabled, true);

    // Enter adult fare 1.800.000 WITHOUT route/times -> unlocks Copy AND includes "Tạm tính – chưa chốt chuyến bay"!
    const fAdult = host.querySelector('[data-combo-flight-adult="1"]');
    fAdult.value = '1.800.000';
    fAdult.oninput();
    assert.equal(flightMissingBadge.hidden, true);
    assert.equal(host.querySelector('[data-combo-copy-zalo="1"]').disabled, false);
    assert.equal(host.querySelector('[data-combo-provisional-badge="1"]').textContent, 'Tạm tính – chưa chốt chuyến bay');

    await host.querySelector('[data-combo-copy-zalo="1"]').onclick();
    assert.match(copiedText, /Giá tạm tính\. Phòng và chuyến bay sẽ được kiểm tra lại khi đặt\./);
    assert.match(copiedText, /6\.000\.000đ/);
    assert.doesNotMatch(copiedText, /4\.000\.000|200\.000|Lãi người lớn|Cộng lãi/i);

    // 5. Add "Bữa ăn" preset with blank price -> marks "Chưa nhập" AND locks copy (never 0đ!)
    presetMenu.querySelector('[data-combo-preset="meal"]').onclick();
    const mealBadge = host.querySelector('[data-combo-missing-badge="service_0_adult"]');
    assert.ok(mealBadge && mealBadge.hidden === false && mealBadge.textContent === 'Chưa nhập');
    assert.equal(host.querySelector('[data-combo-copy-zalo="1"]').disabled, true);

    // 6. Updated per T23-M14 (v6.9.4): 1 horizontal row of 3 equal buttons ("Sao chép báo giá"), NO "Thêm" toggle/menu
    assert.equal(host.querySelector('[data-combo-copy-zalo="1"]').textContent.trim(), 'Sao chép báo giá');
    assert.equal(host.querySelector('[data-combo-more-toggle="1"]'), null);
    assert.equal(host.querySelector('[data-combo-more-menu="1"]'), null);
    assert.ok(host.querySelector('[data-combo-share-link="1"]'));
    assert.ok(host.querySelector('[data-combo-ask-sales="1"]'));

    combo.destroy();
  } finally {
    env.cleanup();
  }
});

test('v6.8 [6/6]: Zero Emoji Unicode, Zero Google Fonts CDN & Zero VisualEditor import across all 5 owned files', () => {
  const owned = [
    'src/views/CtvTools.js',
    'src/views/ComboQuoteView.js',
    'src/ComboEngine.js',
    'src/views/QuotePdfBuilder.js',
    'tests/v68_quote_combo_pdf.test.cjs'
  ];
  const emojiRx = /\p{Extended_Pictographic}/u;
  for (const rel of owned) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(emojiRx.test(content), false, `Disallowed Emoji found in ${rel}`);
    assert.equal(/fonts\.googleapis\.com|fonts\.gstatic\.com/i.test(content), false, `Disallowed Google Fonts CDN in ${rel}`);
    if (!rel.startsWith('tests/')) {
      assert.equal(/VisualEditor|views\/ve\/|LoyaltyAdminPanel/.test(content), false, `Forbidden import in ${rel}`);
    }
  }
});
