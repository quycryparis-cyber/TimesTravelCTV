'use strict';
const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let Window;
try {
  ({ Window } = require(__pWork('tools', 'node_modules', 'happy-dom')));
} catch (_) {
  ({ Window } = require('happy-dom'));
}

const ROOT = path.resolve(__dirname, '..');
const importEsm = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

// Exact live structure of NHAAN RESORT & SPA HOI AN 5* from Sheet 1 / Firestore
const NHAAN_RATES = [
  {
    amount: 2697000,
    unit: 'VND/room/night',
    cellStatus: 'PRICE',
    colLabel: 'MÙA THƯỜNG 01/08 – 30/11/2026 04/05 – 31/05/2027 01/09 – 31/10/2027',
    period: {
      periods: [
        { from: '2026-08-01', to: '2026-11-30', conflict: false },
        { from: '2027-05-04', to: '2027-05-31', conflict: false },
        { from: '2027-09-01', to: '2027-10-31', conflict: false }
      ],
      blackouts: [],
      days: '',
      weekdayCodes: []
    }
  },
  {
    amount: 2867000,
    unit: 'VND/room/night',
    cellStatus: 'PRICE',
    colLabel: 'MÙA CAO ĐIỂM 01/12 – 22/12/2026 08/01 – 05/02/2027 11/02 – 29/04/2027 01/06 – 31/08/2027',
    period: {
      periods: [
        { from: '2026-12-01', to: '2026-12-22', conflict: false },
        { from: '2027-01-08', to: '2027-02-05', conflict: false },
        { from: '2027-02-11', to: '2027-04-29', conflict: false },
        { from: '2027-06-01', to: '2027-08-31', conflict: false }
      ],
      blackouts: [],
      days: '',
      weekdayCodes: []
    }
  },
  {
    amount: 3293000,
    unit: 'VND/room/night',
    cellStatus: 'PRICE',
    colLabel: 'NGÀY ĐỈNH ĐIỂM / LỄ TẾT 29/08 – 01/09/2026 23/12/2026 – 07/01/2027 06/02 – 10/02/2027 30/04 – 03/05/2027',
    period: {
      periods: [
        { from: '2026-08-29', to: '2026-09-01', conflict: false },
        { from: '2026-12-23', to: '2027-01-07', conflict: false },
        { from: '2027-02-06', to: '2027-02-10', conflict: false },
        { from: '2027-04-30', to: '2027-05-03', conflict: false }
      ],
      blackouts: [],
      days: '',
      weekdayCodes: []
    }
  }
];

const NHAAN_HOTEL = {
  id: 'nhaan-live-test',
  hotelName: 'NHAAN RESORT & SPA HOI AN 5*',
  province: 'Hội An',
  stars: 5,
  status: 'PUBLISHED',
  minPrice: 2697000
};

const NHAAN_DETAIL = {
  ...NHAAN_HOTEL,
  programs: [{
    id: 'p1',
    kind: 'promo',
    title: 'OPENING OFFER',
    prices: [{
      rows: [{
        room: 'Guest Room with Balcony (36 SQM - 53)',
        occupancy: '2 NL',
        rates: NHAAN_RATES
      }]
    }],
    includes: [{ text: '- Bữa sáng hàng ngày tại nhà hàng' }],
    children: [{ text: 'Trẻ em từ 06 đến dưới 12 tuổi:' }],
    conditions: [{ text: '- Giờ nhận phòng: 15:00.' }]
  }],
  sheetMirror: {
    mv: 2,
    sp: [{}],
    blocks: [
      { type: 'section_header', text: 'GIÁ BAO GỒM' },
      { type: 'text_block', lines: [{ t: '• Bữa sáng hàng ngày tại nhà hàng\n• Wifi miễn phí' }] },
      { type: 'section_header', text: 'CHÍNH SÁCH TRẺ EM' },
      {
        type: 'text_block',
        lines: [{
          t: '- Tối đa 02 người lớn và 02 trẻ em dưới 12 tuổi.\nTrẻ em từ 06 đến dưới 12 tuổi:\n- 400.000 VNĐ net/trẻ/đêm: Ngủ chung giường với bố mẹ.\n- 850.000 VNĐ net/trẻ/đêm: Sử dụng giường phụ.\n- Giá NET nội bộ cho đại lý: 1.500.000'
        }]
      },
      { type: 'section_header', text: 'ĐIỀU KIỆN ÁP DỤNG' },
      { type: 'text_block', lines: [{ t: '- Giờ nhận phòng: 15:00.\n- Giờ trả phòng: 12:00.' }] }
    ]
  }
};

test('v5.4 [1/4]: NHAAN 17/12–20/12/2026 resolves MÙA CAO ĐIỂM (2.867.000 x 3 = 8.601.000), NOT low-season 2.697.000', async () => {
  const { resolveRoomRatesForStay } = await importEsm('src/PricingEngine.js');
  const res = resolveRoomRatesForStay(NHAAN_RATES, '2026-12-17', '2026-12-20', { programTitle: 'OPENING OFFER' });
  assert.equal(res.status, 'EXACT');
  assert.equal(res.totalNights, 3);
  assert.equal(res.isUniformRate, true);
  assert.equal(res.minNightRate, 2867000);
  assert.equal(res.baseTotalPerRoom, 8601000);
  assert.equal(res.segments.length, 1);
  assert.equal(res.segments[0].label, 'MÙA CAO ĐIỂM');
});

test('v5.4 [2/4]: Cross-season stay (21/12–24/12/2026) splits night-by-night & Holiday (29/08/2026) overrides broader Regular span', async () => {
  const { resolveRoomRatesForStay, quoteStay } = await importEsm('src/PricingEngine.js');

  // Cross-season: 21/12 + 22/12 Cao điểm (2.867.000) + 23/12 Lễ Tết (3.293.000) = 9.027.000
  const cross = resolveRoomRatesForStay(NHAAN_RATES, '2026-12-21', '2026-12-24');
  assert.equal(cross.status, 'EXACT');
  assert.equal(cross.isUniformRate, false);
  assert.equal(cross.baseTotalPerRoom, 2867000 * 2 + 3293000);
  assert.equal(cross.segments.length, 2);
  assert.equal(cross.segments[0].nights, 2);
  assert.equal(cross.segments[0].amount, 2867000);
  assert.equal(cross.segments[1].nights, 1);
  assert.equal(cross.segments[1].amount, 3293000);

  // Overlapping Holiday 29/08–01/09/2026 (4 days) vs Regular 01/08–30/11/2026 (122 days) -> Holiday MUST win!
  const hol = resolveRoomRatesForStay(NHAAN_RATES, '2026-08-29', '2026-08-31');
  assert.equal(hol.status, 'EXACT');
  assert.equal(hol.minNightRate, 3293000, '4-day Holiday period must strictly override 122-day Regular season');
  assert.equal(hol.baseTotalPerRoom, 6586000);

  // Also verify quoteStay({ allowReference: true }) picks Holiday 3.293.000 on 29/08/2026!
  const stayOut = quoteStay(NHAAN_DETAIL, { from: '2026-08-29', to: '2026-08-31', rooms: 1, adults: 2, market: 'domestic', segment: 'FIT' }, { allowReference: true });
  assert.equal(stayOut.offers.length, 1);
  assert.equal(stayOut.offers[0].customerTotal, 6586000);

  // Out-of-contract dates (Nov 2027) -> NEVER silently fall back to low-season 2.697.000!
  const outOfRange = resolveRoomRatesForStay(NHAAN_RATES, '2027-11-15', '2027-11-17');
  assert.equal(outOfRange.status, 'NO_RATE_FOR_DATES');
  assert.equal(outOfRange.baseTotalPerRoom, 0);
});

test('v5.4 [3/4]: Interactive openClientQuoteModal recalculates dates live, preserves full child surcharge without "net" word & blocks wholesale NET', async () => {
  const { openClientQuoteModal } = await importEsm('src/views/CtvTools.js');
  const win = new Window({ url: 'https://quycryparis-cyber.github.io/TimesTravelCTV/' });
  const prevDoc = globalThis.document;
  globalThis.document = win.document;

  try {
    win.document.body.innerHTML = '<dialog id="tt-quote-builder-modal"><h2 id="tt-quote-builder-title"></h2><div id="tt-quote-builder-body"></div></dialog>';
    const dlg = win.document.getElementById('tt-quote-builder-modal');
    dlg.showModal = () => { dlg.open = true; };
    dlg.close = () => { dlg.open = false; };

    openClientQuoteModal({
      hotel: NHAAN_HOTEL,
      detail: NHAAN_DETAIL,
      initial: { fromDate: '2026-12-17', toDate: '2026-12-20', rooms: 1, adults: 2 }
    });

    const ta = win.document.querySelector('#tt-quote-builder-body textarea');
    const sel = win.document.querySelector('#tt-quote-builder-body select');
    const dateInputs = win.document.querySelectorAll('#tt-quote-builder-body input[type="date"]');
    const [iFrom, iTo] = dateInputs;

    // 1. Initial 17/12–20/12 -> 2.867.000 / 8.601.000!
    assert.ok(sel.options[0].textContent.includes('2.867.000'), `Dropdown must show High Season 2.867.000, got: ${sel.options[0].textContent}`);
    assert.ok(ta.value.includes('2.867.000 đ/phòng/đêm'), `Quote must show 2.867.000, got:\n${ta.value}`);
    assert.ok(ta.value.includes('8.601.000 đ'), `Quote total must be 8.601.000, got:\n${ta.value}`);
    assert.ok(!ta.value.includes('2.697.000'), 'Must NOT leak low-season 2.697.000 into High Season quote');

    // Full child policy restored with "VNĐ net/" scrubbed to "VNĐ/", wholesale NET line blocked!
    assert.ok(ta.value.includes('400.000 VNĐ/trẻ/đêm'), 'Must include 6-12 child sharing surcharge without word "net"');
    assert.ok(ta.value.includes('850.000 VNĐ/trẻ/đêm'), 'Must include extra bed surcharge');
    assert.ok(!/1\.500\.000|NET nội bộ/i.test(ta.value), 'Must block wholesale internal NET line');

    // 2. Switch dates to cross-season 21/12–24/12 -> breakdown with both 2.867.000 and 3.293.000 = 9.027.000!
    iFrom.value = '2026-12-21';
    iFrom.onchange();
    iTo.value = '2026-12-24';
    iTo.onchange();
    assert.ok(ta.value.includes('Chi tiết đơn giá theo ngày:'));
    assert.ok(ta.value.includes('2.867.000 đ/phòng/đêm') && ta.value.includes('3.293.000 đ/phòng/đêm'));
    assert.ok(ta.value.includes('9.027.000 đ'));

    // 3. Switch dates to out-of-range 15/11/2027–17/11/2027 -> NO wrong price!
    iFrom.value = '2027-11-15';
    iFrom.onchange();
    iTo.value = '2027-11-17';
    iTo.onchange();
    assert.ok(sel.options[0].textContent.includes('Chưa có giá ngày chọn'));
    assert.ok(ta.value.includes('Liên hệ kiểm quỹ & xác nhận theo giai đoạn chọn'));
    assert.ok(!ta.value.includes('2.697.000'));
  } finally {
    globalThis.document = prevDoc;
    win.close();
  }
});

test('v5.5 [4/5]: Vietnamese written dates ("01 tháng 09 đến 31 tháng 12 và 1 tháng 6 đến 31 tháng 8") + 4-tier year inference in PricingEngine & Parser.gs', async () => {
  const { normalizeViDateText, resolveRoomRatesForStay } = await importEsm('src/PricingEngine.js');
  const parser = require(__pWork("RC6", "SOURCE-PRIVATE", "gas", "Parser.gs"));

  assert.equal(
    normalizeViDateText('01 tháng 09 đến 31 tháng 12 và 1 tháng 6 đến 31 tháng 8'),
    '01/09 đến 31/12 và 1/6 đến 31/8'
  );
  assert.equal(normalizeViDateText('ngày 01 tháng 09 năm 2026'), '01/09/2026');

  // 1. Multi-range written Vietnamese dates inside a single cell under HỢP ĐỒNG 2026
  const multiRates = [{
    amount: 2100000,
    unit: 'VND/room/night',
    cellStatus: 'PRICE',
    colLabel: '01 tháng 09 đến 31 tháng 12 và 1 tháng 6 đến 31 tháng 8',
    period: { periods: [], blackouts: [], days: '', weekdayCodes: [] }
  }];
  const hitSep = resolveRoomRatesForStay(multiRates, '2026-09-10', '2026-09-12', { programTitle: 'HỢP ĐỒNG 2026' });
  assert.equal(hitSep.status, 'EXACT');
  assert.equal(hitSep.baseTotalPerRoom, 4200000);
  const hitJul = resolveRoomRatesForStay(multiRates, '2026-07-05', '2026-07-06', { programTitle: 'HỢP ĐỒNG 2026' });
  assert.equal(hitJul.status, 'EXACT');
  assert.equal(hitJul.baseTotalPerRoom, 2100000);

  // 2. 12-month cross-year contract (01/10/2026 - 30/09/2027): bare "01 tháng 09" uniquely resolves to 2027-09-01!
  const singleDateRates = [{
    amount: 3500000,
    unit: 'VND/room/night',
    cellStatus: 'PRICE',
    colLabel: 'Lễ 01 tháng 09',
    period: { periods: [], blackouts: [], days: '', weekdayCodes: [] }
  }];
  const hitUnique2027 = resolveRoomRatesForStay(singleDateRates, '2027-09-01', '2027-09-02', {
    programTitle: 'HỢP ĐỒNG 2026 - 2027',
    stayPeriod: '01/10/2026 - 30/09/2027'
  });
  assert.equal(hitUnique2027.status, 'EXACT');
  assert.equal(hitUnique2027.minNightRate, 3500000);
  // 2026-09-01 is outside 01/10/2026 - 30/09/2027 -> must NOT match!
  const miss2026 = resolveRoomRatesForStay(singleDateRates, '2026-09-01', '2026-09-02', {
    programTitle: 'HỢP ĐỒNG 2026 - 2027',
    stayPeriod: '01/10/2026 - 30/09/2027'
  });
  assert.equal(miss2026.status, 'NO_RATE_FOR_DATES');

  // 3. Sequential rollover inside 1 cell: 01/12 - 22/12/2026 followed by 08/01 - 05/02 (auto-rolls to 2027!)
  const spRoll = parser.structuredPeriod(['01/12 - 22/12/2026\n08 tháng 01 đến 05 tháng 02\n01 tháng 06 đến 31 tháng 08']);
  assert.deepEqual(spRoll.periods, [
    { from: '2026-12-01', to: '2026-12-22', conflict: false },
    { from: '2027-01-08', to: '2027-02-05', conflict: false },
    { from: '2027-06-01', to: '2027-08-31', conflict: false }
  ]);

  // 4. Ambiguous >12-month window (01/08/2026 - 31/10/2027 has TWO Sept 1s) -> refuses to guess randomly!
  const spAmbig = parser.structuredPeriod(['01 tháng 09'], null, [{ from: '2026-08-01', to: '2027-10-31' }]);
  assert.equal(spAmbig.periods.length, 0, 'Must not randomly guess year when >12-month contract contains two 01/09s');
});

test('v5.5->v6.0 [5/5]: PWA version alignment across all 6 files', () => {
  const pkgVer = JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8')).version;
  const minor = pkgVer.split('.').slice(0, 2).join('.');
  const pwaJs = fs.readFileSync(path.join(ROOT, 'assets/pwa.js'), 'utf8');
  const swJs = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const idxHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const catHtml = fs.readFileSync(path.join(ROOT, 'catalog.html'), 'utf8');
  const lazyVendor = fs.readFileSync(path.join(ROOT, 'src/utils/lazyVendor.js'), 'utf8');

  assert.match(pkgVer, /^\d+\.\d+\.\d+$/);
  assert.ok(pwaJs.includes(`APP_VERSION='${pkgVer}'`));
  assert.ok(swJs.includes(`v${minor}-pro-1`) && swJs.includes(`timestravel-ctv-vendor-v${pkgVer}`));
  assert.ok(idxHtml.includes(`prompt4.js?v=v${minor}`) && idxHtml.includes(`pwa.js?v=v${minor}`));
  assert.ok(catHtml.includes(`prompt4.js?v=v${minor}`) && catHtml.includes(`pwa.js?v=v${minor}`));
  assert.ok(lazyVendor.includes(`VENDOR_VER = '${pkgVer}'`));
});
