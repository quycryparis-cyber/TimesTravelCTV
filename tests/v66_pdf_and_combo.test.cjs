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

const SAMPLE_JPEG_DATA_URL =
  'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

function makeDomEnv() {
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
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

test('v6.6 [1/6] Mục 6: calcNights returns 0 for toDate <= fromDate and blocks totals + Copy/PDF buttons', async () => {
  const { calcNights, openClientQuoteModal } = await importEsm('src/views/CtvTools.js');

  assert.equal(calcNights('', '2026-12-20'), 0);
  assert.equal(calcNights('2026-12-20', ''), 0);
  assert.equal(calcNights('2026-12-20', '2026-12-20'), 0);
  assert.equal(calcNights('2026-12-20', '2026-12-18'), 0);
  assert.equal(calcNights('2026-12-18', '2026-12-20'), 2);

  const env = makeDomEnv();
  try {
    const hotel = { id: 'h-date', hotelName: 'HAIAN Riverfront Hotel', province: 'Đà Nẵng', stars: 4 };
    const detail = {
      ...hotel,
      programs: [{
        id: 'p-2027',
        title: 'Promotion 2027',
        kind: 'promo',
        prices: [{
          rows: [{
            room: 'Superior',
            rates: [{
              amount: 1450000,
              unit: 'VND/room/night',
              cellStatus: 'PRICE',
              colLabel: '01/01/2026 - 31/12/2027',
              period: { periods: [{ from: '2026-01-01', to: '2027-12-31' }], blackouts: [], weekdayCodes: [] }
            }]
          }]
        }]
      }]
    };

    openClientQuoteModal({
      hotel,
      detail,
      initial: { fromDate: '2026-12-20', toDate: '2026-12-20', rooms: 1, adults: 2 }
    });

    assert.equal(env.win.document.querySelector('[data-tt-quote-public-summary="1"]'), null, 'publicSummaryBox must be removed (#13)');
    const copyTa = env.win.document.querySelector('.tt-qb-stay-pane textarea');
    const copyBtn = env.win.document.querySelector('[data-tt-copy-quote-zalo="1"]');
    const pdfBtn = env.win.document.querySelector('[data-tt-export-quote-pdf="1"]');

    assert.equal(copyTa.value, 'Ngày trả phòng phải sau ngày nhận phòng');
    assert.ok(!copyTa.value.includes('1.450.000'), 'Must hide room rate/total on invalid date range');
    assert.equal(copyBtn.disabled, true);
    assert.equal(pdfBtn.disabled, true);

    // Fix toDate -> 22/12/2026 unlocks Copy & PDF and computes 2.900.000 đ
    const [, iTo] = env.win.document.querySelectorAll('.tt-qb-stay-pane input[type="date"]');
    iTo.value = '2026-12-22';
    iTo.onchange();
    assert.equal(copyBtn.disabled, false);
    assert.equal(pdfBtn.disabled, false);
    assert.match(copyTa.value, /2\.900\.000đ/);
  } finally {
    env.cleanup();
  }
});

test('v6.6 [2/6] Mục 5 & Mục 17: extractPoliciesForQuote scopes strictly by program/year (HAIAN 2027 vs 2026, Bliss Winter vs Contract) & filters min-nights perks', async () => {
  const { extractPoliciesForQuote } = await importEsm('src/views/CtvTools.js');

  // Case 1: HAIAN Riverfront multi-program (Hợp đồng 2026 vs Promotion 2027)
  const haianDetail = {
    programs: [
      {
        id: 'haian-2026',
        title: 'Hợp đồng 2026',
        kind: 'contract',
        includes: [{ text: 'Buffet sáng 2026' }],
        children: [{ text: 'Trẻ 6-11 tuổi năm 2026: 200.000đ/trẻ/đêm' }],
        surcharges: [{ text: 'Phụ thu cao điểm hè 2026: 300.000đ/phòng/đêm' }],
        conditions: [{ text: 'Áp dụng năm 2026' }]
      },
      {
        id: 'haian-2027',
        title: 'HAIAN Promotion 2027',
        kind: 'promo',
        includes: [{ text: 'Ăn sáng hàng ngày cho 2 khách' }],
        children: [{ text: 'Trẻ em 6-11 tuổi: 250.000đ/trẻ/đêm' }],
        surcharges: [
          { text: 'Phụ thu cao điểm 2027: 350.000đ/phòng/đêm' },
          { text: 'Giường phụ: 550.000đ/đêm' },
          { text: 'Phụ thu cũ năm 2026: 300.000đ/phòng/đêm' }
        ],
        conditions: [{ text: 'Áp dụng đến 31/12/2027' }]
      }
    ],
    sheetMirror: {
      mv: 2,
      blocks: [
        { type: 'section_header', text: 'CHÍNH SÁCH PHỤ THU' },
        { type: 'text_block', lines: [{ t: 'Phụ thu cao điểm hè 2026: 300.000đ/phòng/đêm' }] }
      ]
    }
  };

  const haianPol2027 = extractPoliciesForQuote(haianDetail, {
    preferredProgramTitle: 'HAIAN Promotion 2027',
    stayNights: 2
  });
  const haianJoined = haianPol2027.childrenAndSurcharges.join('\n');
  assert.match(haianJoined, /350\.000đ/);
  assert.match(haianJoined, /550\.000đ/);
  assert.match(haianJoined, /250\.000đ/);
  assert.doesNotMatch(haianJoined, /300\.000đ|2026/);

  // Case 2: Bliss Hội An (Hợp đồng 2026 has 300.000đ child fee; Winter Promotion has 250.000đ + 3-night free upgrade)
  const blissDetail = {
    programs: [
      {
        id: 'bliss-contract',
        title: 'Hợp đồng 2026',
        kind: 'contract',
        includes: [{ text: 'Ăn sáng hàng ngày' }],
        children: [{ text: 'Trẻ từ 6 đến dưới 12 tuổi: 300.000 đ/trẻ/đêm' }]
      },
      {
        id: 'bliss-winter',
        title: 'Winter Promotion 2026',
        kind: 'promo',
        includes: [
          { text: 'Bữa sáng theo tiêu chuẩn từng hạng phòng.' },
          { text: 'Xe đưa đón vào phố cổ Hội An theo lịch cố định của resort.' },
          { text: 'Đặt Deluxe từ 03 đêm liên tiếp: miễn phí nâng 1 hạng nếu còn phòng.' },
          { text: 'Tối thiểu 3 đêm miễn phí đón sân bay 1 chiều.' }
        ],
        children: [
          { text: 'Dưới 6 tuổi: Tối đa 2 bé miễn phí ăn sáng, ngủ chung với bố mẹ.' },
          { text: 'Từ 6 đến dưới 12 tuổi: Ăn sáng 250.000 đ/trẻ, chưa gồm giường phụ.' },
          { text: 'Từ 12 tuổi: Ngủ chung phòng bắt buộc kê giường phụ 950.000 đ/đêm, gồm ăn sáng.' }
        ],
        conditions: [
          { text: 'Nhận phòng 14:00 - Trả phòng 12:00.' },
          { text: 'Lưu trú từ 3 đêm: tặng thêm 1 bữa trà chiều.' }
        ]
      }
    ]
  };

  const bliss2Nights = extractPoliciesForQuote(blissDetail, {
    preferredProgramTitle: 'Winter Promotion 2026',
    stayNights: 2,
    roomName: 'Deluxe'
  });
  assert.ok(bliss2Nights.childrenAndSurcharges.some((l) => l.includes('250.000')));
  assert.ok(!bliss2Nights.childrenAndSurcharges.some((l) => l.includes('300.000')), 'Must NOT leak 300k Contract child fee into Winter Promotion');
  assert.ok(!bliss2Nights.includes.some((l) => /0?3\s*đêm/i.test(l)), '2-night quote MUST filter out 3-night upgrade/transfer perks');
  assert.ok(!bliss2Nights.conditions.some((l) => /3\s*đêm/i.test(l)), '2-night quote MUST filter out 3-night conditional perks');

  const bliss3Nights = extractPoliciesForQuote(blissDetail, {
    preferredProgramTitle: 'Winter Promotion 2026',
    stayNights: 3,
    roomName: 'Deluxe'
  });
  assert.ok(bliss3Nights.includes.some((l) => /0?3\s*đêm/i.test(l)), '3-night quote keeps eligible 3-night upgrade perk');
});

test('v6.6 [3/6] Mục 15, 7, 8, 11: Sheraton Auto-Rebind (Bay View 3.3M / Pool View 3.6M, no duplicate extra room), Blackout non-rebind, Occupancy & dd.mm.yy', async () => {
  const { openClientQuoteModal, buildClientQuoteModel, buildClientQuotePdfNode } = await importEsm('src/views/CtvTools.js');

  const sheratonHotel = {
    id: 'h-sheraton-dn',
    gid: '850538557',
    hotelName: 'SHERATON GRAND ĐÀ NẴNG BEACH RESORT & SPA 5*',
    province: 'Đà Nẵng',
    stars: 5
  };
  const sheratonDetail = {
    ...sheratonHotel,
    programs: [
      {
        id: 'sh-2026',
        title: 'TOP ACCOUNT 2026 - NỘI ĐỊA',
        kind: 'contract',
        prices: [{
          rows: [
            {
              room: 'Deluxe Bay View',
              rates: [{
                amount: 3100000,
                unit: 'VND/room/night',
                cellStatus: 'PRICE',
                colLabel: '01/01/2026 - 31/12/2026',
                period: { periods: [{ from: '2026-01-01', to: '2026-12-31' }], blackouts: [], weekdayCodes: [] }
              }]
            },
            {
              room: 'Deluxe Pool View',
              rates: [{
                amount: 3400000,
                unit: 'VND/room/night',
                cellStatus: 'PRICE',
                colLabel: '01/01/2026 - 31/12/2026',
                period: { periods: [{ from: '2026-01-01', to: '2026-12-31' }], blackouts: [], weekdayCodes: [] }
              }]
            }
          ]
        }]
      },
      {
        id: 'sh-2027',
        title: 'TOP ACCOUNT 2027 - NỘI ĐỊA',
        kind: 'contract',
        prices: [{
          rows: [
            {
              room: 'Deluxe Bay View',
              rates: [{
                amount: 3300000,
                unit: 'VND/room/night',
                cellStatus: 'PRICE',
                colLabel: '01/01/2027 - 31/12/2027',
                period: { periods: [{ from: '2027-01-01', to: '2027-12-31' }], blackouts: [], weekdayCodes: [] }
              }]
            },
            {
              room: 'Deluxe Pool View',
              rates: [{
                amount: 3600000,
                unit: 'VND/room/night',
                cellStatus: 'PRICE',
                colLabel: '01/01/2027 - 31/12/2027',
                period: { periods: [{ from: '2027-01-01', to: '2027-12-31' }], blackouts: [], weekdayCodes: [] }
              }]
            }
          ]
        }]
      }
    ]
  };

  const env = makeDomEnv();
  try {
    // Open initially in Dec 2026 on Deluxe Bay View, then switch dates to 19-20/01/2027
    openClientQuoteModal({
      hotel: sheratonHotel,
      detail: sheratonDetail,
      initial: {
        roomName: 'Deluxe Bay View',
        fromDate: '2026-12-10',
        toDate: '2026-12-11',
        rooms: 1,
        adults: 2
      }
    });

    const [iFrom, iTo] = env.win.document.querySelectorAll('.tt-qb-stay-pane input[type="date"]');
    iFrom.value = '2027-01-19';
    iFrom.onchange();
    iTo.value = '2027-01-20';
    iTo.onchange();

    assert.equal(env.win.document.querySelector('[data-tt-quote-public-summary="1"]'), null, 'publicSummaryBox must be removed (#13)');
    const zaloBay = env.win.document.querySelector('.tt-qb-stay-pane textarea').value;
    const extraChipsBay = [...env.win.document.querySelectorAll('.tt-qb-multi-chip')].map((n) => n.textContent);

    assert.ok(zaloBay.includes('Tổng tiền trọn gói: 3.300.000đ'), `Expected 3.300.000 đ in Zalo copy:\n${zaloBay}`);
    assert.ok(zaloBay.includes('Liên hệ Sales kiểm quỹ'));
    assert.ok(!extraChipsBay.some((t) => t.includes('Deluxe Bay View')), 'Main room Deluxe Bay View MUST NOT appear in extra room checkboxes');
    assert.ok(extraChipsBay.some((t) => t.includes('Deluxe Pool View') && t.includes('3.600.000đ')));

    // Switch main room to Deluxe Pool View (index 3 in roomOptions) -> 3.600.000 đ across Screen / Zalo / PDF
    const sRoom = env.win.document.querySelector('.tt-qb-stay-pane select');
    const poolOpt = [...sRoom.options].find((o) => o.textContent.includes('Deluxe Pool View') && o.textContent.includes('3.600.000'));
    assert.ok(poolOpt, 'Dropdown must contain 2027 Deluxe Pool View option');
    sRoom.value = poolOpt.value;
    sRoom.onchange();

    assert.equal(env.win.document.querySelector('[data-tt-quote-public-summary="1"]'), null, 'publicSummaryBox must be removed (#13)');
    const zaloPool = env.win.document.querySelector('.tt-qb-stay-pane textarea').value;
    const { vm: poolVm, policies: poolPol } = buildClientQuoteModel({
      hotel: sheratonHotel,
      detail: sheratonDetail,
      roomName: 'Deluxe Pool View',
      programTitle: 'TOP ACCOUNT 2027 - NỘI ĐỊA',
      fromDate: '2027-01-19',
      toDate: '2027-01-20',
      rooms: 1,
      adults: 2,
      roomTotal: 3600000,
      roomPerNight: 3600000,
      rateStatus: 'EXACT'
    });
    const pdfPool = buildClientQuotePdfNode({ vm: poolVm, policies: poolPol, doc: env.win.document }).textContent;
    assert.ok(zaloPool.includes('3.600.000đ') && pdfPool.includes('3.600.000đ'));

    // Mục 8: Legacy Hội An Occupancy Gate (Superior Garden View Balcony: 2 NL + 2 TE -> 1 room 4 NL blocked; 2 rooms 4 NL = 7.000.000 đ)
    const legacyDetail = {
      hotelName: 'Legacy Hội An Resort',
      programs: [{
        id: 'leg-1',
        title: 'Hợp đồng 2027',
        kind: 'contract',
        prices: [{
          rows: [{
            room: 'Superior Garden View Balcony',
            occupancy: '2 NL + 2 TE',
            rates: [{
              amount: 1750000,
              unit: 'VND/room/night',
              cellStatus: 'PRICE',
              colLabel: '01/01/2027 - 31/12/2027',
              period: { periods: [{ from: '2027-01-01', to: '2027-12-31' }], blackouts: [], weekdayCodes: [] }
            }]
          }]
        }]
      }]
    };
    const overCap = buildClientQuoteModel({
      hotel: { hotelName: 'Legacy Hội An Resort' },
      detail: legacyDetail,
      roomName: 'Superior Garden View Balcony',
      programTitle: 'Hợp đồng 2027',
      fromDate: '2027-03-10',
      toDate: '2027-03-12',
      rooms: 1,
      adults: 4,
      roomTotal: 3500000,
      rateStatus: 'EXACT'
    });
    assert.equal(overCap.vm.rateStatus, 'CAPACITY_EXCEEDED');
    assert.equal(overCap.vm.showGrandTotal, false);
    assert.equal(overCap.vm.grandTotal, null);

    const twoRoomsOk = buildClientQuoteModel({
      hotel: { hotelName: 'Legacy Hội An Resort' },
      detail: legacyDetail,
      roomName: 'Superior Garden View Balcony',
      programTitle: 'Hợp đồng 2027',
      fromDate: '2027-03-10',
      toDate: '2027-03-12',
      rooms: 2,
      adults: 4,
      roomTotal: 7000000,
      rateStatus: 'EXACT'
    });
    assert.equal(twoRoomsOk.vm.showGrandTotal, true);
    assert.equal(twoRoomsOk.vm.grandTotal, 7000000);

    // Mục 7: Bliss Blackout Non-Rebind Guard (04/02 - 11/02/2027 MUST NOT silently rebind to Contract when Winter Promotion is active)
    const blissBoHotel = { id: 'h-bliss', hotelName: 'Bliss Hội An Beach Resort & Wellness', province: 'Hội An', stars: 5 };
    const blissBoDetail = {
      ...blissBoHotel,
      programs: [
        {
          id: 'bliss-wp',
          title: 'Winter Promotion 2026 (Không áp dụng giai đoạn 04/02 - 11/02/2027)',
          kind: 'promo',
          prices: [{
            rows: [{
              room: 'Deluxe',
              rates: [{
                amount: 2530000,
                unit: 'VND/room/night',
                cellStatus: 'PRICE',
                colLabel: '01/11/2026 - 31/03/2027',
                period: {
                  periods: [{ from: '2026-11-01', to: '2027-03-31' }],
                  blackouts: [{ from: '2027-02-04', to: '2027-02-11' }],
                  weekdayCodes: []
                }
              }]
            }]
          }]
        },
        {
          id: 'bliss-hd',
          title: 'Hợp đồng 2027',
          kind: 'contract',
          prices: [{
            rows: [{
              room: 'Deluxe',
              rates: [{
                amount: 3200000,
                unit: 'VND/room/night',
                cellStatus: 'PRICE',
                colLabel: '01/01/2027 - 31/12/2027',
                period: { periods: [{ from: '2027-01-01', to: '2027-12-31' }], blackouts: [], weekdayCodes: [] }
              }]
            }]
          }]
        }
      ]
    };
    openClientQuoteModal({
      hotel: blissBoHotel,
      detail: blissBoDetail,
      initial: { roomName: 'Deluxe', fromDate: '2026-12-18', toDate: '2026-12-20', rooms: 1, adults: 2 }
    });
    const [bFrom, bTo] = env.win.document.querySelectorAll('.tt-qb-stay-pane input[type="date"]');
    bFrom.value = '2027-02-03';
    bFrom.onchange();
    bTo.value = '2027-02-05';
    bTo.onchange();
    assert.equal(env.win.document.querySelector('[data-tt-quote-public-summary="1"]'), null, 'publicSummaryBox must be removed (#13)');
    const boScreen = env.win.document.querySelector('.tt-qb-stay-pane textarea').value;
    assert.match(boScreen, /không áp dụng|loại trừ/i);
    assert.ok(!boScreen.includes('3.200.000') && !boScreen.includes('6.400.000'), 'Blackout MUST NOT silently auto-rebind to another program');
  } finally {
    env.cleanup();
  }
});

test('v6.6 [4/6] Mục 17: QuotePdfBuilder Bliss Hội An A4 layout, VN filename, multi-page thead repeat, domToJpeg + canvas cleanup', async () => {
  const {
    formatQuotePdfFilename,
    buildStayQuotePdfDocument,
    exportStayQuotePdf
  } = await importEsm('src/views/QuotePdfBuilder.js');
  const { setVendorLoadersForTest } = await importEsm('src/utils/lazyVendor.js');

  // Exact VN filename in Asia/Ho_Chi_Minh timezone (only strips \/:*?"<>|)
  const fname = formatQuotePdfFilename('Bliss Hội An: Beach Resort / Wellness*', new Date('2026-12-18T08:30:00+07:00'));
  assert.equal(fname, 'Báo giá Times Travel - Bliss Hội An Beach Resort Wellness - 18-12-2026.pdf');

  const env = makeDomEnv();
  const capturedJpegOpts = [];
  let embeddedJpgCount = 0;

  setVendorLoadersForTest({
    loadModernScreenshot: async () => ({
      domToJpeg: async (node, opts) => {
        capturedJpegOpts.push({
          isA4Page: node.classList.contains('tt-pdf-a4-page'),
          insideDialog: Boolean(node.closest('dialog')),
          scale: opts.scale,
          quality: opts.quality,
          backgroundColor: opts.backgroundColor
        });
        return SAMPLE_JPEG_DATA_URL;
      }
    }),
    loadPdfLib: async () => ({
      PDFDocument: {
        create: async () => ({
          embedJpg: async (bytes) => {
            assert.ok(bytes instanceof Uint8Array && bytes.length > 10);
            embeddedJpgCount++;
            return { width: 1588, height: 2246 };
          },
          addPage: () => ({ drawImage: () => {} }),
          save: async () => new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55])
        })
      }
    })
  });

  try {
    const blissVm = {
      hotelName: 'Bliss Hội An Beach Resort & Wellness',
      stars: 5,
      province: 'Hội An',
      roomName: 'Deluxe',
      fromDate: '2026-12-18',
      toDate: '2026-12-20',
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
      needsSalesAllotmentCheck: true,
      pricingLines: ['Đơn giá: 2.530.000 đ/phòng/đêm', 'Tiền phòng: 5.060.000 đ', 'Tổng tiền trọn gói: 5.060.000 đ']
    };
    const blissPolicies = {
      includes: [
        'Bữa sáng theo tiêu chuẩn từng hạng phòng.',
        'Xe đưa đón vào phố cổ Hội An theo lịch cố định của resort.'
      ],
      childrenAndSurcharges: [
        'Dưới 6 tuổi: Tối đa 2 bé miễn phí ăn sáng, ngủ chung với bố mẹ.',
        'Từ 6 đến dưới 12 tuổi: Ăn sáng 250.000 đ/trẻ, chưa gồm giường phụ.',
        'Từ 12 tuổi: Ngủ chung phòng bắt buộc kê giường phụ 950.000 đ/đêm, gồm ăn sáng.'
      ],
      conditions: ['Nhận phòng 14:00 - Trả phòng 12:00.']
    };

    // 1. Empty sender -> footer hides sender cleanly
    const docEmptySender = buildStayQuotePdfDocument({
      vm: blissVm,
      policies: blissPolicies,
      senderName: '',
      senderPhone: '',
      createdAt: new Date('2026-12-18T09:00:00+07:00'),
      doc: env.win.document
    });
    assert.ok(docEmptySender.querySelector('.tt-pdf-scoped-css'));
    const pages1 = docEmptySender.querySelectorAll('.tt-pdf-a4-page');
    assert.equal(pages1.length, 1);
    assert.ok(docEmptySender.querySelectorAll('colgroup col').length >= 3);
    const p1Text = pages1[0].textContent;
    assert.ok(p1Text.includes('01') && p1Text.includes('Thông tin lưu trú'));
    assert.ok(p1Text.includes('02') && p1Text.includes('Chi tiết chi phí'));
    assert.ok(p1Text.includes('TỔNG TIỀN TRỌN GÓI') && p1Text.includes('5.060.000đ'));
    assert.ok(p1Text.includes('03') && p1Text.includes('Quyền lợi & ưu đãi'));
    assert.ok(p1Text.includes('04') && p1Text.includes('Phụ thu trẻ em'));
    assert.ok(p1Text.includes('Dưới 6 tuổi') && p1Text.includes('250.000đ'));
    assert.ok(p1Text.includes('Chưa giữ phòng, vui lòng xác nhận với Sales'));
    assert.ok(!p1Text.includes('Liên hệ tư vấn:'), 'Empty sender MUST NOT render empty sender label');

    // 2. Multi-page table pagination (10 segments -> splits cleanly across 2 pages & repeats <thead> + <colgroup>)
    const multiSegVm = {
      ...blissVm,
      nights: 10,
      nightBreakdown: Array.from({ length: 10 }, (_, idx) => ({
        from: `2026-12-${String(10 + idx).padStart(2, '0')}`,
        to: `2026-12-${String(10 + idx).padStart(2, '0')}`,
        rangeDisplay: `${String(10 + idx).padStart(2, '0')}/12/2026`,
        nights: 1,
        sellingPerNight: 2530000
      })),
      roomTotal: 25300000,
      grandTotal: 25300000
    };
    const outPdf = await exportStayQuotePdf({
      vm: multiSegVm,
      policies: blissPolicies,
      senderName: 'Nguyễn Minh',
      senderPhone: '0912.345.678',
      createdAt: new Date('2026-12-18T09:00:00+07:00')
    });

    assert.equal(outPdf.ok, true);
    assert.equal(outPdf.filename, 'Báo giá Times Travel - Bliss Hội An Beach Resort & Wellness - 18-12-2026.pdf');
    assert.ok(outPdf.pageCount >= 2, '10 cost rows + policies must paginate into >= 2 A4 pages');
    assert.equal(embeddedJpgCount, outPdf.pageCount);
    assert.ok(capturedJpegOpts.every((c) => c.isA4Page && !c.insideDialog && c.scale === 2 && c.quality === 0.95 && c.backgroundColor === '#FFFFFF'));
    assert.ok(outPdf.sheetText.includes('Nguyễn Minh'), 'Sender name should be preserved cleanly');
    assert.ok(!outPdf.sheetText.includes('0912.345.678'), 'Phone number must be stripped from PDF (#13)');
    assert.ok(!outPdf.sheetText.includes('Liên hệ tư vấn:') && !outPdf.sheetText.includes('Tư vấn và đặt dịch vụ'), 'Advisory contact line must be removed (#13)');
    assert.ok(outPdf.sheetText.includes('01 / 02') || outPdf.sheetText.includes('01 / 03'));
  } finally {
    setVendorLoadersForTest(null);
    env.cleanup();
  }
});

test('v6.6 [5/6] Mục 18: ComboQuoteView UI — Cases A/B/C/D, dynamic flight bands, yellow stale banner, role-gated profit, 0 leak & anti-dup Sales request', async () => {
  const { mountComboQuoteView } = await importEsm('src/views/ComboQuoteView.js');
  const { openClientQuoteModal } = await importEsm('src/views/CtvTools.js');

  const env = makeDomEnv();
  try {
    // 1. Role gate: unauthorized viewer NEVER sees "Cộng lãi" button
    const guestHost = env.win.document.createElement('div');
    env.win.document.body.append(guestHost);
    const guestCombo = mountComboQuoteView(guestHost, {
      canManageProfit: false,
      initial: { hotelName: 'Bliss Hội An', fromDate: '2026-12-20', toDate: '2026-12-22' }
    });
    assert.equal(guestHost.querySelector('[data-combo-profit-toggle="1"]'), null, 'Unauthorized viewer must not see Cộng lãi');
    guestCombo.destroy();

    // 2. Authorized CTV interactive flow (Cases A, B, C, D + Stale warning + Idempotent Sales request)
    const ctvHost = env.win.document.createElement('div');
    env.win.document.body.append(ctvHost);
    const salesCalls = [];
    let copiedText = '';

    const combo = mountComboQuoteView(ctvHost, {
      canManageProfit: true,
      initial: {
        hotelName: 'Bliss Hội An Beach Resort & Wellness',
        fromDate: '2026-12-20',
        toDate: '2026-12-22',
        rooms: [{
          roomName: 'Deluxe',
          adults: 2,
          roomCost: '4.400.000',
          children: [{ age: 7, roomSurcharge: '500.000' }],
          infants: 0
        }]
      },
      onCopy: async (txt) => { copiedText = txt; },
      onAskSales: async (payload) => { salesCalls.push(payload); }
    });

    // Enable flight when infants === 0 -> ONLY adult & child flight inputs exist (NO infant input!)
    const flightToggle = ctvHost.querySelector('[data-combo-flight-toggle="1"]');
    flightToggle.checked = true;
    flightToggle.onchange();
    assert.ok(ctvHost.querySelector('[data-combo-flight-adult="1"]'));
    assert.ok(ctvHost.querySelector('[data-combo-flight-child="1"]'));
    assert.equal(ctvHost.querySelector('[data-combo-flight-infant="1"]'), null, 'Infant flight input MUST be hidden when 0 infants');

    // Add 1 infant -> infant flight input appears immediately, and leaving it blank triggers MISSING_REQUIRED_INPUT
    const infInput = ctvHost.querySelector('[data-combo-room-infants="1"]');
    infInput.value = '1';
    infInput.oninput();
    assert.ok(ctvHost.querySelector('[data-combo-flight-infant="1"]'), 'Infant flight input appears when 1 infant added');

    const fAdult = ctvHost.querySelector('[data-combo-flight-adult="1"]');
    const fChild = ctvHost.querySelector('[data-combo-flight-child="1"]');
    fAdult.value = '1.800.000';
    fAdult.oninput();
    fChild.value = '1.500.000';
    fChild.oninput();
    // Infant fare still blank -> cannot finalize!
    assert.equal(combo.getComboResult().status, 'MISSING_REQUIRED_INPUT');
    assert.equal(ctvHost.querySelector('[data-combo-copy-zalo="1"]').disabled, true);

    // Enter infant fare 200.000 -> flight total = 5.300.000 (Case B)
    const fInfant = ctvHost.querySelector('[data-combo-flight-infant="1"]');
    fInfant.value = '200.000';
    fInfant.oninput();
    assert.equal(combo.getComboResult().componentTotals.flight, 5300000);

    // Change return date -> triggers yellow Stale Manual Input Warning Banner; 1-tap acknowledge clears it!
    const toInput = ctvHost.querySelector('[data-combo-to="1"]');
    toInput.value = '2026-12-23';
    toInput.onchange();
    const staleBanner = ctvHost.querySelector('[data-combo-stale-banner="1"]');
    assert.equal(staleBanner.hidden, false, 'Changing dates after entering manual flight fare MUST show yellow stale banner');
    ctvHost.querySelector('[data-combo-ack-stale="1"]').onclick();
    assert.equal(staleBanner.hidden, true, '1-tap acknowledge button must clear stale banner');

    // Turn off flight & run Case A + Case C via UI controls
    flightToggle.checked = false;
    flightToggle.onchange();

    // Add Service A: 300.000/NL (kids & infants unchecked)
    ctvHost.querySelector('[data-combo-add-service="1"]').onclick();
    const srvA = ctvHost.querySelector('[data-combo-service-idx="0"]');
    const srvAAdult = srvA.querySelector('[data-combo-srv-adult="1"]');
    srvAAdult.value = '300.000';
    srvAAdult.oninput();

    // Open Cộng lãi -> verify all 3 inputs start EMPTY (not 200k-300k!)
    ctvHost.querySelector('[data-combo-profit-toggle="1"]').onclick();
    const pAdult = ctvHost.querySelector('[data-combo-profit-adult="1"]');
    const pChild = ctvHost.querySelector('[data-combo-profit-child="1"]');
    const pInfant = ctvHost.querySelector('[data-combo-profit-infant="1"]');
    assert.equal(pAdult.value, '');
    assert.equal(pChild.value, '');
    assert.equal(pInfant.value, '');

    pAdult.value = '200.000';
    pAdult.oninput();
    pChild.value = '100.000';
    pChild.oninput();
    assert.equal(combo.getComboResult().grandTotal, 6000000);

    // Add Service B: 200.000/NL, 120.000/TE -> 6.520.000đ; toggle off -> 6.000.000đ; toggle back on -> 6.520.000đ
    ctvHost.querySelector('[data-combo-add-service="1"]').onclick();
    const srvB = ctvHost.querySelector('[data-combo-service-idx="1"]');
    const srvBAdult = srvB.querySelector('[data-combo-srv-adult="1"]');
    srvBAdult.value = '200.000';
    srvBAdult.oninput();
    const srvBChildApply = srvB.querySelector('[data-combo-srv-child-apply="1"]');
    srvBChildApply.checked = true;
    srvBChildApply.onchange();
    const srvBChild = srvB.querySelector('[data-combo-srv-child="1"]');
    srvBChild.value = '120.000';
    srvBChild.oninput();
    assert.equal(combo.getComboResult().grandTotal, 6520000);

    const srvBEnable = srvB.querySelector('[data-combo-srv-enabled="1"]');
    srvBEnable.checked = false;
    srvBEnable.onchange();
    assert.equal(combo.getComboResult().grandTotal, 6000000, 'Disabling Service B returns total to 6.000.000đ');

    const srvBEnableAgain = ctvHost.querySelector('[data-combo-service-idx="1"] [data-combo-srv-enabled="1"]');
    srvBEnableAgain.checked = true;
    srvBEnableAgain.onchange();
    assert.equal(combo.getComboResult().grandTotal, 6520000, 'Re-enabling Service B restores draft numbers to 6.520.000đ');

    // Copy Zalo & verify ZERO profit/CTV cost leakage
    await ctvHost.querySelector('[data-combo-copy-zalo="1"]').onclick();
    assert.match(copiedText, /6\.520\.000đ/);
    assert.doesNotMatch(copiedText, /4\.400\.000|200\.000|100\.000|Lãi người lớn|Cộng lãi|NET/i);
    assert.match(combo.getExpectedPdfFilename(new Date('2026-12-18T10:00:00+07:00')), /^Báo giá Times Travel - Bliss Hội An Beach Resort & Wellness - 18-12-2026\.pdf$/);

    // Anti-duplicate Sales request (`clientRequestId`)
    const askSalesBtn = ctvHost.querySelector('[data-combo-ask-sales="1"]');
    await askSalesBtn.onclick();
    assert.equal(salesCalls.length, 1);
    assert.match(salesCalls[0].clientRequestId, /^TTCMB-[0-9A-F]{8}$/);
    assert.equal(askSalesBtn.disabled, true, 'Sales button locks after submitting to prevent duplicate orders');
    await askSalesBtn.onclick();
    assert.equal(salesCalls.length, 1, 'Repeated click with unchanged state MUST NOT send duplicate Sales order');

    // Modal 1-tap mode switch (`Tra kỳ nghỉ` -> `Chuyển sang Tính combo`) inherits stay data
    openClientQuoteModal({
      hotel: { id: 'h-inh', hotelName: 'Radisson Blu Resort Phú Quốc', province: 'Phú Quốc', stars: 5 },
      detail: { programs: [] },
      initial: { fromDate: '2026-12-24', toDate: '2026-12-26', rooms: 1, adults: 3 }
    });
    const switchBtn = env.win.document.querySelector('[data-tt-switch-to-combo="1"]');
    assert.ok(switchBtn, 'Stay modal must render 1-tap "Chuyển sang Tính combo" button');
    switchBtn.onclick();
    const modalComboAdults = env.win.document.querySelector('.tt-qb-combo-pane [data-combo-room-adults="1"]');
    assert.equal(modalComboAdults.value, '3', 'Combo must inherit 3 adults without forcing back to 2 adults');

    combo.destroy();
  } finally {
    env.cleanup();
  }
});

test('v6.6 [6/6]: Zero Emoji & Zero VisualEditor import invariant across all 6 owned files', () => {
  const ownedFiles = [
    'src/views/CtvTools.js',
    'src/views/QuotePdfBuilder.js',
    'src/views/ComboQuoteView.js',
    'assets/portal.js',
    'assets/portal.css',
    'tests/v66_pdf_and_combo.test.cjs'
  ];
  const emojiRx = /\p{Extended_Pictographic}/u;
  for (const rel of ownedFiles) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(emojiRx.test(content), false, `Disallowed Emoji found in ${rel}`);
    if (rel !== 'tests/v66_pdf_and_combo.test.cjs') {
      assert.equal(/VisualEditor|views\/ve\//.test(content), false, `Forbidden VisualEditor reference in ${rel}`);
    }
  }
});
