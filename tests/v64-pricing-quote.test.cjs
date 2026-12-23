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

// Minimal valid 1x1 white PNG as data URL for PDF export tests
const SAMPLE_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRX0AAAAASUVORK5CYII=';

function makeDomEnv() {
  const win = new Window({ url: 'https://quycryparis-cyber.github.io/TimesTravelCTV/' });
  const prev = {
    document: globalThis.document,
    window: globalThis.window
  };
  globalThis.document = win.document;
  globalThis.window = win;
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
      win.close();
    }
  };
}

function makeContractHotel({
  programTitle = 'Hợp đồng 2026',
  programKind = 'contract',
  expired = false,
  rates = null,
  childFee = null,
  childRules = null,
  childrenLines = [],
  surchargesLines = []
} = {}) {
  const defaultRates = rates || [{
    amount: 2150000,
    unit: 'VND/room/night',
    cellStatus: 'PRICE',
    colLabel: 'Mùa thường 01/05/2026 - 31/12/2026',
    period: {
      periods: [{ from: '2026-05-01', to: '2026-12-31', conflict: false }],
      blackouts: [],
      days: '',
      weekdayCodes: []
    }
  }];

  const hotel = {
    id: 'h-v64-test',
    hotelName: 'TEST LUXURY RESORT 5*',
    province: 'Đà Nẵng',
    stars: 5,
    status: 'PUBLISHED',
    minPrice: 2150000
  };
  const detail = {
    ...hotel,
    address: 'Võ Nguyên Giáp, Sơn Trà',
    programs: [{
      id: 'p-1',
      title: programTitle,
      kind: programKind,
      expired,
      childFee: childFee || undefined,
      childRules: childRules || undefined,
      prices: [{
        rows: [{
          room: 'Deluxe Ocean View (42m2)',
          occupancy: '2 NL',
          rates: defaultRates
        }]
      }],
      includes: [{ text: 'Buffet sáng hàng ngày cho 2 khách' }],
      children: childrenLines.map(text => ({ text })),
      surcharges: surchargesLines.map(text => ({ text })),
      conditions: [{ text: 'Nhận phòng 15:00 · Trả phòng 12:00' }]
    }]
  };
  return { hotel, detail };
}

test('v6.4 Mục 12 [1/6]: Empty child age "" and incomplete ages NEVER coerce to 0-year-old free; forbid "Tổng tiền trọn gói"', async () => {
  const { parseAndValidateChildAges, evaluateChildSurcharges } = await importEsm('src/PricingEngine.js');
  const { openClientQuoteModal } = await importEsm('src/views/CtvTools.js');

  // Unit check: "" -> INCOMPLETE (never [0]!)
  assert.equal(parseAndValidateChildAges('', 1).status, 'INCOMPLETE');
  assert.deepEqual(parseAndValidateChildAges('', 1).ages, []);
  assert.equal(parseAndValidateChildAges('4, ', 2).status, 'INCOMPLETE');
  assert.equal(parseAndValidateChildAges([''], 1).status, 'INCOMPLETE');
  assert.equal(parseAndValidateChildAges('0', 1).status, 'COMPLETE');
  assert.deepEqual(parseAndValidateChildAges('0', 1).ages, [0]);

  // Band 0..5 free, 6..11 300k/child/night
  const bands = [
    { minAge: 0, maxAge: 5, amount: 0, unit: 'VND/child/night', free: true },
    { minAge: 6, maxAge: 11, amount: 300000, unit: 'VND/child/night', free: false }
  ];
  assert.equal(
    evaluateChildSurcharges({ declaredChildren: 1, rawChildAges: '', nights: 2, structuredBands: bands }).status,
    'UNCONFIRMED'
  );
  assert.equal(
    evaluateChildSurcharges({ declaredChildren: 1, rawChildAges: '13', nights: 2, structuredBands: bands }).status,
    'UNCONFIRMED'
  );

  // Interactive modal check with declaredChildren=1 & empty childAges ""
  const env = makeDomEnv();
  try {
    const { hotel, detail } = makeContractHotel({ childRules: bands });
    openClientQuoteModal({
      hotel,
      detail,
      initial: { fromDate: '2026-08-10', toDate: '2026-08-12', rooms: 1, adults: 2, children: 1, childAges: '' }
    });
    assert.equal(env.win.document.querySelector('[data-tt-quote-public-summary="1"]'), null, 'publicSummaryBox must be removed (#13)');
    const copyText = env.win.document.querySelector('#tt-quote-builder-body textarea').value;

    for (const surface of [copyText]) {
      assert.match(surface, /Tiền phòng:.*4\.300\.000đ/, `Expected room total on surface:\n${surface}`);
      assert.ok(surface.includes('Chưa gồm phụ thu trẻ em, nếu có'), `Expected unconfirmed child notice:\n${surface}`);
      assert.ok(!surface.includes('Tổng tiền trọn gói'), `FORBIDDEN phrase "Tổng tiền trọn gói" leaked:\n${surface}`);
      assert.ok(!surface.includes('Miễn phí theo chính sách'), `Empty age "" MUST NOT coerce to 0yo free:\n${surface}`);
    }

    // Typing genuine "0" age switches to CONFIRMED all-free
    const ageInput = env.win.document.querySelector('#tt-quote-builder-body input[placeholder*="trẻ em"]');
    ageInput.value = '0';
    ageInput.oninput();
    const copyAfter0 = env.win.document.querySelector('#tt-quote-builder-body textarea').value;
    assert.ok(copyAfter0.includes('Phụ thu trẻ em: 0đ (Miễn phí theo chính sách)'));
    assert.ok(copyAfter0.includes('Tổng tiền (đã gồm phụ thu trẻ em): 4.300.000đ'));

    // Typing out-of-range age "14" reverts to UNCONFIRMED (no "Tổng tiền trọn gói")
    ageInput.value = '14';
    ageInput.oninput();
    const copyAfter14 = env.win.document.querySelector('#tt-quote-builder-body textarea').value;
    assert.match(copyAfter14, /Tiền phòng:.*4\.300\.000đ/);
    assert.ok(copyAfter14.includes('Chưa gồm phụ thu trẻ em, nếu có'));
    assert.ok(!copyAfter14.includes('Tổng tiền trọn gói'));
  } finally {
    env.cleanup();
  }
});

test('v6.4 Mục 12 [2/6]: Confirmed child surcharge splits 3 lines, NEVER multiplies by rooms, and fails closed on ambiguous text policy', async () => {
  const { buildClientQuoteModel, buildClientQuoteText } = await importEsm('src/views/CtvTools.js');

  const bands = [
    { minAge: 0, maxAge: 5, amount: 0, unit: 'VND/child/night', free: true },
    { minAge: 6, maxAge: 11, amount: 300000, unit: 'VND/child/night', free: false }
  ];
  const { hotel, detail } = makeContractHotel({ childRules: bands });

  // 2 rooms x 2 nights x 2.000.000 = 8.000.000 roomTotal; 2 kids (4yo free + 8yo 300k/night) x 2 nights = 600.000 (NOT 1.200.000!)
  const { vm } = buildClientQuoteModel({
    hotel,
    detail,
    roomName: 'Deluxe Ocean View (42m2)',
    programTitle: 'Hợp đồng 2026',
    fromDate: '2026-08-10',
    toDate: '2026-08-12',
    rooms: 2,
    adults: 4,
    declaredChildren: 2,
    rawChildAges: '4, 8',
    roomTotal: 8000000,
    roomPerNight: 2000000,
    rateStatus: 'EXACT'
  });

  assert.equal(vm.childSurchargeStatus, 'CONFIRMED');
  assert.equal(vm.roomTotal, 8000000);
  assert.equal(vm.childSurchargeTotal, 600000, 'Child surcharge MUST NOT be multiplied by room count (2)');
  assert.equal(vm.grandTotal, 8600000);

  const txt = buildClientQuoteText({
    hotel,
    detail,
    roomName: 'Deluxe Ocean View (42m2)',
    programTitle: 'Hợp đồng 2026',
    fromDate: '2026-08-10',
    toDate: '2026-08-12',
    rooms: 2,
    adults: 4,
    declaredChildren: 2,
    rawChildAges: '4, 8',
    roomTotal: 8000000,
    roomPerNight: 2000000,
    rateStatus: 'EXACT'
  });
  const iRoom = txt.search(/Tiền phòng:.*8\.000\.000đ/);
  const iChild = txt.indexOf('Phụ thu trẻ em: 600.000đ');
  const iGrand = txt.indexOf('Tổng tiền (đã gồm phụ thu trẻ em): 8.600.000đ');
  assert.ok(iRoom > 0 && iChild > iRoom && iGrand > iChild, `Must render 3 lines in exact order:\n${txt}`);

  // Ambiguous multi-branch policy ("Ngủ chung giường" / "Giường phụ") -> fail-closed UNCONFIRMED
  const ambig = makeContractHotel({
    childrenLines: [
      'Trẻ em từ 6 đến 11 tuổi: 400.000 đ/trẻ/đêm ngủ chung giường với bố mẹ',
      'Trẻ em từ 6 đến 11 tuổi: 850.000 đ/trẻ/đêm kê giường phụ'
    ]
  });
  const ambigTxt = buildClientQuoteText({
    hotel: ambig.hotel,
    detail: ambig.detail,
    roomName: 'Deluxe Ocean View (42m2)',
    programTitle: 'Hợp đồng 2026',
    fromDate: '2026-08-10',
    toDate: '2026-08-12',
    rooms: 1,
    adults: 2,
    declaredChildren: 1,
    rawChildAges: '8',
    roomTotal: 4300000,
    roomPerNight: 2150000,
    rateStatus: 'EXACT'
  });
  assert.match(ambigTxt, /Tiền phòng:.*4\.300\.000đ/);
  assert.ok(ambigTxt.includes('Chưa gồm phụ thu trẻ em, nếu có'));
  assert.ok(!ambigTxt.includes('Tổng tiền trọn gói'));
  assert.ok(!ambigTxt.includes('Phụ thu trẻ em:'));

  // Strict unambiguous text policy (no structured bands) -> CONFIRMED
  const strictText = makeContractHotel({
    childrenLines: [
      'Trẻ em dưới 6 tuổi: miễn phí',
      'Trẻ em từ 6 đến 11 tuổi: 350.000 đ/trẻ/đêm'
    ]
  });
  const strictModel = buildClientQuoteModel({
    hotel: strictText.hotel,
    detail: strictText.detail,
    roomName: 'Deluxe Ocean View (42m2)',
    programTitle: 'Hợp đồng 2026',
    fromDate: '2026-08-10',
    toDate: '2026-08-12',
    rooms: 1,
    adults: 2,
    declaredChildren: 1,
    rawChildAges: '9',
    roomTotal: 4300000,
    roomPerNight: 2150000,
    rateStatus: 'EXACT'
  });
  assert.equal(strictModel.vm.childSurchargeStatus, 'CONFIRMED');
  assert.equal(strictModel.vm.childSurchargeTotal, 700000);
  assert.equal(strictModel.vm.grandTotal, 5000000);
});

test('v6.4 Mục 12 [3/6]: 3-surface parity (Screen / Copy / PDF) + ZERO NET/CTV/profit leakage + off-modal capture + print fallback', async () => {
  const { openClientQuoteModal, exportClientQuotePdf, buildClientQuoteModel } = await importEsm('src/views/CtvTools.js');
  const { setVendorLoadersForTest } = await importEsm('src/utils/lazyVendor.js');

  const bands = [
    { minAge: 0, maxAge: 5, amount: 0, unit: 'VND/child/night', free: true },
    { minAge: 6, maxAge: 11, amount: 225000, unit: 'VND/child/night', free: false }
  ];
  const { hotel, detail } = makeContractHotel({
    programTitle: 'CTKM Hè 2026',
    programKind: 'promo',
    childRules: bands
  });

  // CTV base: 2.150.000/night -> 2 nights = 4.300.000; markup +300k/night -> profit = 600.000;
  // Selling room: 2.450.000/night -> 4.900.000; 1 child 8yo x 2 nights = 450.000; Grand total = 5.350.000!
  const env = makeDomEnv();
  let capturedNodeInsideDialog = null;
  let capturedPdfText = '';
  let pdfSavedCalls = 0;
  let copiedPayload = '';

  setVendorLoadersForTest({
    loadModernScreenshot: async () => ({
      domToPng: async (node) => {
        capturedNodeInsideDialog = Boolean(node.closest('dialog'));
        capturedPdfText = node.textContent || '';
        return SAMPLE_PNG_DATA_URL;
      }
    }),
    loadPdfLib: async () => ({
      PDFDocument: {
        create: async () => ({
          embedPng: async (bytes) => {
            assert.ok(bytes instanceof Uint8Array && bytes.length > 10);
            return { width: 1588, height: 1800 };
          },
          addPage: () => ({ drawImage: () => {} }),
          save: async () => {
            pdfSavedCalls++;
            return new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55]);
          }
        })
      }
    })
  });

  try {
    openClientQuoteModal({
      hotel,
      detail,
      initial: {
        fromDate: '2026-08-10',
        toDate: '2026-08-12',
        rooms: 1,
        adults: 2,
        children: 1,
        childAges: '8',
        markupPerNight: 300000
      },
      onCopy: async (text) => { copiedPayload = text; }
    });

    assert.equal(env.win.document.querySelector('[data-tt-quote-public-summary="1"]'), null, 'publicSummaryBox must be removed (#13)');
    const screenText = env.win.document.querySelector('[data-tt-quote-preview-area="1"]').value;
    // Updated for Thẻ 19 #9.3: Hotel Quote primary copy button label is "Sao chép gửi khách"
    const copyBtn = env.win.document.querySelector('[data-tt-copy-quote-zalo="1"]')
      || [...env.win.document.querySelectorAll('#tt-quote-builder-body button')]
        .find(b => b.textContent.includes('Sao chép gửi khách') || b.textContent.includes('Sao chép báo giá'));
    const pdfBtn = env.win.document.querySelector('[data-tt-export-quote-pdf="1"]');
    assert.ok(copyBtn && pdfBtn, 'Modal must render both Copy Zalo and Export PDF buttons');

    await copyBtn.onclick();
    await pdfBtn.onclick();
    const brandConfirmBtn = env.win.document.querySelector('[data-pdf-brand-export="1"]');
    if (brandConfirmBtn) await brandConfirmBtn.onclick();

    assert.equal(pdfSavedCalls, 1, 'PDF export must invoke pdf-lib save()');
    assert.equal(capturedNodeInsideDialog, false, 'PDF capture node MUST be mounted outside <dialog> so modal scrollbars never clip it');

    // All 3 surfaces MUST match exact public totals and NEVER leak CTV cost / NET / markup / profit
    for (const [label, surface] of [['Screen', screenText], ['Copy', copiedPayload], ['PDF', capturedPdfText]]) {
      assert.match(surface, /Tiền phòng:.*4\.900\.000đ/, `${label} missing room total:\n${surface}`);
      assert.ok(surface.includes('Phụ thu trẻ em: 450.000đ'), `${label} missing child surcharge:\n${surface}`);
      assert.ok(surface.includes('Tổng tiền (đã gồm phụ thu trẻ em): 5.350.000đ'), `${label} missing grand total:\n${surface}`);
      assert.ok(surface.includes('Liên hệ Sales kiểm quỹ'), `${label} missing CTKM sales check:\n${surface}`);
      // ZERO leakage of CTV cost (2.150.000 / 4.300.000) or profit (600.000) or internal terms
      assert.ok(!surface.includes('2.150.000'), `${label} leaked CTV nightly cost!`);
      assert.ok(!surface.includes('4.300.000'), `${label} leaked CTV total cost!`);
      assert.ok(!surface.includes('600.000'), `${label} leaked CTV markup/profit!`);
      assert.ok(!/\bNET\b|giá\s*vốn|lãi\s*dự\s*kiến/i.test(surface), `${label} leaked internal pricing wording!`);
    }

    // Fallback to window.print() when screenshot/pdf-lib throws
    let printCalled = 0;
    env.win.print = () => { printCalled++; };
    setVendorLoadersForTest({
      loadModernScreenshot: async () => { throw new Error('Canvas unsupported'); },
      loadPdfLib: async () => { throw new Error('PDFLib unavailable'); }
    });
    const { vm, policies } = buildClientQuoteModel({
      hotel,
      detail,
      roomName: 'Deluxe Ocean View (42m2)',
      programTitle: 'CTKM Hè 2026',
      programKind: 'promo',
      fromDate: '2026-08-10',
      toDate: '2026-08-12',
      rooms: 1,
      adults: 2,
      declaredChildren: 1,
      rawChildAges: '8',
      roomTotal: 4900000,
      roomPerNight: 2450000,
      rateStatus: 'EXACT'
    });
    const fallbackRes = await exportClientQuotePdf({ vm, policies });
    assert.equal(fallbackRes.ok, true);
    assert.equal(fallbackRes.mode, 'print');
    assert.equal(printCalled, 1, 'Must fall back to window.print() when modern-screenshot/pdf-lib fails');
  } finally {
    setVendorLoadersForTest(null);
    env.cleanup();
  }
});

test('v6.4 Mục 13 [4/6]: Promotion/CTKM, Commit 2027, Commit 2026/Voucher add "Liên hệ Sales kiểm quỹ" while regular contract does not', async () => {
  const { resolveRoomRatesForStay } = await importEsm('src/PricingEngine.js');
  const { buildClientQuoteModel, buildClientQuoteText } = await importEsm('src/views/CtvTools.js');

  const sampleRates = [{
    amount: 2500000,
    unit: 'VND/room/night',
    cellStatus: 'PRICE',
    colLabel: '01/01/2026 - 31/12/2027',
    period: { periods: [{ from: '2026-01-01', to: '2027-12-31', conflict: false }], blackouts: [], weekdayCodes: [] }
  }];

  const allotmentPrograms = [
    { title: 'CTKM Flash Sale Hè 2026', kind: 'promo' },
    { title: 'Commit 2027 · Quỹ phòng ưu tiên', kind: 'commit' },
    { title: 'Commit 2026 / Voucher nghỉ dưỡng', kind: 'voucher' }
  ];

  for (const p of allotmentPrograms) {
    const stay = resolveRoomRatesForStay(sampleRates, '2027-02-10', '2027-02-12', {
      programTitle: p.title,
      programKind: p.kind
    });
    assert.equal(stay.status, 'EXACT');
    assert.equal(stay.needsSalesAllotmentCheck, true, `${p.title} must require sales allotment check`);

    const { hotel, detail } = makeContractHotel({ programTitle: p.title, programKind: p.kind, rates: sampleRates });
    const { vm } = buildClientQuoteModel({
      hotel,
      detail,
      roomName: 'Deluxe Ocean View (42m2)',
      programTitle: p.title,
      programKind: p.kind,
      fromDate: '2027-02-10',
      toDate: '2027-02-12',
      rooms: 1,
      adults: 2,
      roomTotal: stay.baseTotalPerRoom,
      roomPerNight: stay.minNightRate,
      rateStatus: stay.status,
      needsSalesAllotmentCheck: stay.needsSalesAllotmentCheck
    });
    assert.equal(vm.showRoomTotal, true);
    assert.equal(vm.roomTotal, 5000000);
    assert.equal(vm.needsSalesAllotmentCheck, true);

    const text = buildClientQuoteText({
      hotel,
      detail,
      roomName: 'Deluxe Ocean View (42m2)',
      programTitle: p.title,
      programKind: p.kind,
      fromDate: '2027-02-10',
      toDate: '2027-02-12',
      rooms: 1,
      adults: 2,
      roomTotal: stay.baseTotalPerRoom,
      roomPerNight: stay.minNightRate,
      rateStatus: stay.status,
      needsSalesAllotmentCheck: stay.needsSalesAllotmentCheck
    });
    assert.match(text, /Tiền phòng:.*5\.000\.000đ/);
    assert.ok(text.includes('Liên hệ Sales kiểm quỹ'));
  }

  // Ordinary contract does NOT add "Liên hệ Sales kiểm quỹ"
  const contractStay = resolveRoomRatesForStay(sampleRates, '2026-08-10', '2026-08-12', {
    programTitle: 'Hợp đồng 2026',
    programKind: 'contract'
  });
  assert.equal(contractStay.needsSalesAllotmentCheck, false);
  const { hotel, detail } = makeContractHotel({ programTitle: 'Hợp đồng 2026', programKind: 'contract', rates: sampleRates });
  const contractText = buildClientQuoteText({
    hotel,
    detail,
    roomName: 'Deluxe Ocean View (42m2)',
    programTitle: 'Hợp đồng 2026',
    programKind: 'contract',
    fromDate: '2026-08-10',
    toDate: '2026-08-12',
    rooms: 1,
    adults: 2,
    roomTotal: contractStay.baseTotalPerRoom,
    roomPerNight: contractStay.minNightRate,
    rateStatus: contractStay.status,
    needsSalesAllotmentCheck: contractStay.needsSalesAllotmentCheck
  });
  assert.ok(!contractText.includes('Liên hệ Sales kiểm quỹ'));
});

test('v6.4 Mục 13 [5/6]: PARTIAL, NO_RATE_FOR_DATES, CONFLICT, EXPIRED_PROGRAM show ZERO numeric totals across Screen/Copy/PDF', async () => {
  const { openClientQuoteModal, buildClientQuotePdfNode, buildClientQuoteModel } = await importEsm('src/views/CtvTools.js');

  const scenarios = [
    {
      name: 'PARTIAL (1 night priced, 1 night missing)',
      fromDate: '2026-08-31',
      toDate: '2026-09-02',
      expectedStatus: 'PARTIAL',
      expectedText: 'Thiếu giá cho một số đêm',
      hotelOpts: {
        programTitle: 'Commit 2027',
        programKind: 'commit',
        rates: [{
          amount: 2500000,
          unit: 'VND/room/night',
          cellStatus: 'PRICE',
          colLabel: '01/08/2026 - 31/08/2026',
          period: { periods: [{ from: '2026-08-01', to: '2026-08-31', conflict: false }], blackouts: [], weekdayCodes: [] }
        }]
      }
    },
    {
      name: 'NO_RATE_FOR_DATES',
      fromDate: '2027-11-10',
      toDate: '2027-11-12',
      expectedStatus: 'NO_RATE_FOR_DATES',
      expectedText: 'Chưa có giá áp dụng cho giai đoạn chọn',
      hotelOpts: {
        programTitle: 'Hợp đồng 2026',
        programKind: 'contract'
      }
    },
    {
      name: 'CONFLICT (overlapping same-scope different prices)',
      fromDate: '2026-08-10',
      toDate: '2026-08-12',
      expectedStatus: 'CONFLICT',
      expectedText: 'Dữ liệu giá có mâu thuẫn',
      hotelOpts: {
        programTitle: 'CTKM 2026',
        programKind: 'promo',
        rates: [
          {
            amount: 2500000,
            unit: 'VND/room/night',
            cellStatus: 'PRICE',
            colLabel: 'Giai đoạn A 01/08/2026 - 31/08/2026',
            period: { periods: [{ from: '2026-08-01', to: '2026-08-31', conflict: false }], blackouts: [], weekdayCodes: [] }
          },
          {
            amount: 2900000,
            unit: 'VND/room/night',
            cellStatus: 'PRICE',
            colLabel: 'Giai đoạn B 01/08/2026 - 31/08/2026',
            period: { periods: [{ from: '2026-08-01', to: '2026-08-31', conflict: false }], blackouts: [], weekdayCodes: [] }
          }
        ]
      }
    },
    {
      name: 'EXPIRED_PROGRAM',
      fromDate: '2026-08-10',
      toDate: '2026-08-12',
      expectedStatus: 'EXPIRED_PROGRAM',
      expectedText: 'Chương trình đã hết hiệu lực',
      hotelOpts: {
        programTitle: 'Commit 2026',
        programKind: 'commit',
        expired: true
      }
    }
  ];

  for (const sc of scenarios) {
    const env = makeDomEnv();
    try {
      const { hotel, detail } = makeContractHotel(sc.hotelOpts);
      openClientQuoteModal({
        hotel,
        detail,
        initial: { fromDate: sc.fromDate, toDate: sc.toDate, rooms: 1, adults: 2 }
      });

      assert.equal(env.win.document.querySelector('[data-tt-quote-public-summary="1"]'), null, 'publicSummaryBox must be removed (#13)');
      const screenText = env.win.document.querySelector('[data-tt-quote-preview-area="1"]').value;
      const copyText = env.win.document.querySelector('#tt-quote-builder-body textarea').value;
      const { vm, policies } = buildClientQuoteModel({
        hotel,
        detail,
        roomName: 'Deluxe Ocean View (42m2)',
        programTitle: sc.hotelOpts.programTitle,
        programKind: sc.hotelOpts.programKind,
        expired: Boolean(sc.hotelOpts.expired),
        fromDate: sc.fromDate,
        toDate: sc.toDate,
        rooms: 1,
        adults: 2,
        rateStatus: sc.expectedStatus,
        roomTotal: 5000000
      });
      const pdfText = buildClientQuotePdfNode({ vm, policies, doc: env.win.document }).textContent;

      assert.equal(vm.showRoomTotal, false, `${sc.name}: showRoomTotal must be false`);
      assert.equal(vm.showGrandTotal, false, `${sc.name}: showGrandTotal must be false`);
      assert.equal(vm.roomTotal, null, `${sc.name}: roomTotal must be null`);
      assert.equal(vm.grandTotal, null, `${sc.name}: grandTotal must be null`);

      for (const [surfaceName, content] of [['Screen', screenText], ['Copy', copyText], ['PDF', pdfText]]) {
        assert.ok(content.includes(sc.expectedText), `${sc.name} [${surfaceName}] missing expected note:\n${content}`);
        assert.ok(!/Tiền phòng:\s*\d|Tổng tiền/.test(content), `${sc.name} [${surfaceName}] MUST NOT show any numeric total:\n${content}`);
        assert.ok(!/2\.500\.000|2\.900\.000|2\.150\.000|4\.300\.000|5\.000\.000/.test(content), `${sc.name} [${surfaceName}] leaked rate figure:\n${content}`);
      }
    } finally {
      env.cleanup();
    }
  }
});

test('v6.4 [6/6]: Portal.js wired to PricingEngine ViewModel + Zero Emoji invariant across owned files', () => {
  const ctvTools = fs.readFileSync(path.join(ROOT, 'src/views/CtvTools.js'), 'utf8');
  const portalJs = fs.readFileSync(path.join(ROOT, 'assets/portal.js'), 'utf8');
  const portalCss = fs.readFileSync(path.join(ROOT, 'assets/portal.css'), 'utf8');

  assert.ok(ctvTools.includes('buildPublicQuoteViewModel'));
  assert.ok(ctvTools.includes('loadModernScreenshot') && ctvTools.includes('loadPdfLib'));
  assert.ok(portalJs.includes("from '../src/PricingEngine.js'"));
  assert.ok(portalJs.includes('buildPublicQuoteViewModel') && portalJs.includes('classifyProgramAllotmentNeed'));
  assert.ok(portalJs.includes('Liên hệ Sales kiểm quỹ'));
  assert.ok(portalCss.includes('.tt-quote-pdf-stage') && portalCss.includes('.tt-quote-public-summary'));

  const emojiRx = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]/u;
  assert.equal(emojiRx.test(ctvTools), false, 'Emoji found in src/views/CtvTools.js');
  assert.equal(emojiRx.test(portalJs), false, 'Emoji found in assets/portal.js');
});

test('v6.4 Verifier Regression [7/8]: Saturday Holiday rate strictly overrides full-season Weekend rate while seasonal High-Season Weekend still beats High-Season All-Week', async () => {
  const { resolveRoomRatesForStay } = await import('../src/PricingEngine.js');
  // Case A: 2026-08-29 is Saturday inside Holiday 29/08-02/09 (4.200.000) vs full-season Weekend T6-T7 01/06-30/09 (2.500.000)
  const holidayVsWeekend = resolveRoomRatesForStay([
    { amount: 2500000, colLabel: 'Giá cuối tuần (T6-T7)', period: { periods: [{ from: '2026-06-01', to: '2026-09-30' }], blackouts: [], weekdayCodes: [5, 6] } },
    { amount: 4200000, colLabel: 'Giá Ngày Lễ 02/09 (29/08-02/09)', period: { periods: [{ from: '2026-08-29', to: '2026-09-02' }], blackouts: [], weekdayCodes: [] } }
  ], '2026-08-29', '2026-08-30', { programTitle: 'Hợp đồng 2026' });
  assert.equal(holidayVsWeekend.status, 'EXACT');
  assert.equal(holidayVsWeekend.baseTotalPerRoom, 4200000, 'Holiday Saturday MUST pick 4.200.000, NOT 2.500.000');

  // Case B: Broad High-Season all-week (122 days, 2.000.000) vs High-Season Weekend T6-T7 (122 days, 2.600.000)
  const seasonWknd = resolveRoomRatesForStay([
    { amount: 2000000, colLabel: 'MÙA CAO ĐIỂM (01/06-30/09)', period: { periods: [{ from: '2026-06-01', to: '2026-09-30' }], blackouts: [], weekdayCodes: [] } },
    { amount: 2600000, colLabel: 'MÙA CAO ĐIỂM CUỐI TUẦN T6-T7 (01/06-30/09)', period: { periods: [{ from: '2026-06-01', to: '2026-09-30' }], blackouts: [], weekdayCodes: [5, 6] } }
  ], '2026-07-04', '2026-07-05', { programTitle: 'Hợp đồng 2026' });
  assert.equal(seasonWknd.status, 'EXACT');
  assert.equal(seasonWknd.baseTotalPerRoom, 2600000, 'High-season weekend MUST override high-season all-week');
});

test('v6.4 Verifier Regression [8/8]: extractPoliciesForQuote blocks "Giá NET cho CTV" while keeping legitimate child surcharge "350.000 VNĐ net/trẻ/đêm"', async () => {
  const { extractPoliciesForQuote, renderClientQuoteText, buildClientQuoteModel } = await import('../src/views/CtvTools.js');
  const detail = {
    sheetMirror: {
      mv: 2,
      blocks: [
        { type: 'section_header', text: 'CHÍNH SÁCH TRẺ EM & PHỤ THU' },
        {
          type: 'text_block',
          lines: [
            { t: 'Giá NET cho CTV: 1.500.000đ' },
            { t: 'Giá đại lý: 1.450.000đ' },
            { t: 'Trẻ từ 6 đến 11 tuổi: 350.000 VNĐ net/trẻ/đêm' }
          ]
        }
      ]
    },
    programs: []
  };
  const pol = extractPoliciesForQuote(detail);
  const joined = pol.childrenAndSurcharges.join('\n');
  assert.doesNotMatch(joined, /Giá NET cho CTV|1\.500\.000|Giá đại lý/i);
  assert.match(joined, /350\.000\s*VNĐ\/trẻ\/đêm/i);

  const model = buildClientQuoteModel({
    hotel: { hotelName: 'Shilla Monogram', province: 'Đà Nẵng', stars: 5 },
    detail,
    roomName: 'Superior',
    fromDate: '2026-12-17',
    toDate: '2026-12-19',
    rooms: 1,
    adults: 2,
    children: 0,
    sellingTotal: 6400000,
    sellingPerNight: 3200000,
    rateStatus: 'EXACT'
  });
  const zaloTxt = renderClientQuoteText(model, detail, '');
  assert.doesNotMatch(zaloTxt, /Giá NET|cho CTV|Giá đại lý|1\.500\.000/i);
});
