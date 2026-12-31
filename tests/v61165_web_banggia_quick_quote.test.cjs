'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const Parser = require(path.join(ROOT, 'src', 'Parser.js'));

let Pricing;
let MirrorRenderer;

async function loadModules() {
  if (!Pricing) Pricing = await import(pathToFileURL(path.join(ROOT, 'src', 'PricingEngine.js')).href);
  if (!MirrorRenderer) MirrorRenderer = await import(pathToFileURL(path.join(ROOT, 'src', 'utils', 'sheetMirrorRenderer.js')).href);
}

const TMS_HOLIDAY_STR = '01/01; 05–09/02; 30/04–01/05; 29/05, 05/06, 12/06, 19/06, 26/06, 10/07; 24–25/12; 31/12/2027';

const EXPECTED_11_HOLIDAY_SPANS_2027 = [
  { from: '2027-01-01', to: '2027-01-01' },
  { from: '2027-02-05', to: '2027-02-09' },
  { from: '2027-04-30', to: '2027-05-01' },
  { from: '2027-05-29', to: '2027-05-29' },
  { from: '2027-06-05', to: '2027-06-05' },
  { from: '2027-06-12', to: '2027-06-12' },
  { from: '2027-06-19', to: '2027-06-19' },
  { from: '2027-06-26', to: '2027-06-26' },
  { from: '2027-07-10', to: '2027-07-10' },
  { from: '2027-12-24', to: '2027-12-25' },
  { from: '2027-12-31', to: '2027-12-31' }
];

function makeCell(text = '', number = null) {
  return { text: String(text ?? ''), number, links: [] };
}

function buildExactTms54RowSheet() {
  const rows = Array.from({ length: 54 }, () => Array.from({ length: 5 }, () => makeCell('')));
  const set = (r1, c1, text, number = null) => {
    rows[r1 - 1][c1 - 1] = makeCell(text, number);
  };

  // Prelude (Rows 1..10)
  set(1, 1, 'Tên khách sạn');
  set(1, 2, 'ĐN_TMS HOTEL BEACH 5*');
  set(6, 1, 'Thời gian đặt');
  set(6, 2, '01/11/2026 - 31/12/2027');
  set(7, 1, 'Thời gian lưu trú');
  set(7, 2, '01/01/2027 - 31/12/2027');
  set(10, 1, 'Đối tượng áp dụng');
  set(10, 2, 'FIT All Markets');

  // Program 1: Tactical Offer 2027 (Rows 11..30)
  set(11, 1, 'BẢNG GIÁ KHÁCH SẠN — WHOLESALES TACTICAL OFFER 2027\nThời gian lưu trú: 01/01–31/12/2027 · Thị trường: All Markets');
  set(12, 1, 'HẠNG PHÒNG');
  set(12, 2, 'SỐ KHÁCH TIÊU CHUẨN');
  set(12, 3, 'KỲ A');
  set(12, 4, 'KỲ B');
  set(13, 3, '01/01–31/03; 01/06–31/08; 24–31/12/2027');
  set(13, 4, '01/04–31/05; 01/09–23/12/2027');
  set(14, 1, 'Premier Suite City View');
  set(14, 2, '2 NL');
  set(14, 3, '2.450.000', 2450000);
  set(14, 4, '2.215.000', 2215000);
  set(15, 1, 'Premier Suite Partial Ocean');
  set(15, 2, '2 NL');
  set(15, 3, '2.950.000', 2950000);
  set(15, 4, '2.665.000', 2665000);
  set(16, 1, 'Premier Suite Oceanfront');
  set(16, 2, '2 NL');
  set(16, 3, '3.550.000', 3550000);
  set(16, 4, '3.205.000', 3205000);
  set(17, 1, 'Family Suite 2-Bedroom Ocean View');
  set(17, 2, '4 NL');
  set(17, 3, '5.750.000', 5750000);
  set(17, 4, '5.195.000', 5195000);
  set(18, 1, 'Grand Suite 2-Bedroom Connecting Ocean View');
  set(18, 2, '4 NL');
  set(18, 3, '6.150.000', 6150000);
  set(18, 4, '5.545.000', 5545000);

  // Non-price prose: GIÁ BAO GỒM — TACTICAL OFFER (Rows 20..22)
  set(20, 1, 'GIÁ BAO GỒM — TACTICAL OFFER');
  set(21, 1, '• Bữa sáng buffet hàng ngày, thuế và phí phục vụ.');
  set(22, 1, '• Hồ bơi vô cực tầng thượng và phòng gym miễn phí.');

  // 5-col Surcharge Table: BẢNG GIÁ PHỤ THU — TACTICAL OFFER 2027 (Rows 24..30)
  set(24, 1, 'BẢNG GIÁ PHỤ THU — TACTICAL OFFER 2027');
  set(25, 1, 'ĐỐI TƯỢNG');
  set(25, 2, 'KHOẢN PHỤ THU');
  set(25, 3, 'ĐƠN GIÁ (VND)');
  set(25, 4, 'ĐƠN VỊ');
  set(25, 5, 'CHÍNH SÁCH / NGÀY ÁP DỤNG');
  set(26, 1, 'Trẻ dưới 6 tuổi');
  set(26, 2, 'Miễn phí ăn sáng (ngủ chung bố mẹ)');
  set(26, 3, '0');
  set(26, 4, 'trẻ/đêm');
  set(26, 5, 'Tối đa 2 trẻ dưới 12 tuổi/phòng');
  set(27, 1, 'Trẻ 6–dưới 12 tuổi');
  set(27, 2, 'Phụ thu ăn sáng (ngủ chung bố mẹ)');
  set(27, 3, '350.000');
  set(27, 4, 'trẻ/đêm');
  set(27, 5, 'Không kê giường phụ');
  set(28, 1, 'Từ 12 tuổi / Người lớn thêm');
  set(28, 2, 'Giường phụ (bắt buộc)');
  set(28, 3, '750.000');
  set(28, 4, 'giường/đêm');
  set(28, 5, 'Bao gồm ăn sáng');
  // Rows 29..30: A29:A30 and E29:E30 vertically merged!
  set(29, 1, 'Phụ thu Lễ tết, cao điểm');
  set(29, 2, 'Premier Suite');
  set(29, 3, '450.000');
  set(29, 4, 'phòng/đêm');
  set(29, 5, `${TMS_HOLIDAY_STR} · Tối thiểu 2 đêm`);
  set(30, 2, 'Family Suite & Grand Suite');
  set(30, 3, '650.000');
  set(30, 4, 'phòng/đêm');

  // Program 2: Contract Wholesale 2027 (Rows 32..54)
  set(32, 1, 'BẢNG GIÁ KHÁCH SẠN — HỢP ĐỒNG WHOLESALE 2027 · FIT ALL MARKETS\nHiệu lực: 01/01–31/12/2027');
  set(33, 1, 'HẠNG PHÒNG');
  set(33, 2, 'SỐ KHÁCH TIÊU CHUẨN');
  set(33, 3, 'GIÁ THƯỜNG');
  set(33, 5, 'GIÁ LỄ/TẾT');
  set(34, 3, '01/01–31/12/2027 (trừ ngày lễ)');
  set(34, 5, TMS_HOLIDAY_STR);
  set(35, 1, 'Premier Suite City View');
  set(35, 2, '2 NL');
  set(35, 3, '2.450.000', 2450000);
  set(35, 5, '2.900.000', 2900000);
  set(36, 1, 'Premier Suite Partial Ocean');
  set(36, 2, '2 NL');
  set(36, 3, '2.950.000', 2950000);
  set(36, 5, '3.400.000', 3400000);
  set(37, 1, 'Premier Suite Oceanfront');
  set(37, 2, '2 NL');
  set(37, 3, '3.550.000', 3550000);
  set(37, 5, '4.000.000', 4000000);
  set(38, 1, 'Family Suite 2-Bedroom Ocean View');
  set(38, 2, '4 NL');
  set(38, 3, '5.750.000', 5750000);
  set(38, 5, '6.400.000', 6400000);
  set(39, 1, 'Grand Suite 2-Bedroom Connecting Ocean View');
  set(39, 2, '4 NL');
  set(39, 3, '6.150.000', 6150000);
  set(39, 5, '6.800.000', 6800000);

  // Non-price prose: GIÁ BAO GỒM — HỢP ĐỒNG 2027 (Rows 41..42)
  set(41, 1, 'GIÁ BAO GỒM — HỢP ĐỒNG 2027');
  set(42, 1, '• Bữa sáng hàng ngày, VAT, phí dịch vụ, nước uống chào đón.');

  // Surcharge table for Contract 2027 (Rows 44..48)
  set(44, 1, 'BẢNG GIÁ PHỤ THU — HỢP ĐỒNG 2027');
  set(45, 1, 'ĐỐI TƯỢNG');
  set(45, 2, 'KHOẢN PHỤ THU');
  set(45, 3, 'ĐƠN GIÁ (VND)');
  set(45, 4, 'ĐƠN VỊ');
  set(45, 5, 'CHÍNH SÁCH / NGÀY ÁP DỤNG');
  set(46, 1, 'Trẻ dưới 6 tuổi');
  set(46, 2, 'Miễn phí ăn sáng (ngủ chung bố mẹ)');
  set(46, 3, '0');
  set(46, 4, 'trẻ/đêm');
  set(46, 5, 'Tối đa 2 trẻ/phòng');
  set(47, 1, 'Trẻ 6–dưới 12 tuổi');
  set(47, 2, 'Phụ thu ăn sáng (ngủ chung bố mẹ)');
  set(47, 3, '350.000');
  set(47, 4, 'trẻ/đêm');
  set(47, 5, 'Không kê giường phụ');
  set(48, 1, 'Từ 12 tuổi / Người lớn thêm');
  set(48, 2, 'Giường phụ (bắt buộc)');
  set(48, 3, '750.000');
  set(48, 4, 'giường/đêm');
  set(48, 5, 'Bao gồm ăn sáng');

  // Surcharge Limits table (Rows 50..53)
  set(50, 1, 'GIỚI HẠN PHỤ THU — HỢP ĐỒNG 2027');
  set(51, 1, 'Phạm vi');
  set(51, 2, 'Đối tượng / loại');
  set(51, 3, 'Số lượng tối đa');
  set(51, 4, 'Đơn vị');
  set(51, 5, 'Điều kiện');
  set(52, 1, 'Premier Suite');
  set(52, 2, 'Giường phụ');
  set(52, 3, '1', 1);
  set(52, 4, 'giường/phòng');
  set(52, 5, 'Tối đa 3 NL hoặc 2 NL + 2 TE');
  set(53, 1, 'Family Suite & Grand Suite');
  set(53, 2, 'Giường phụ');
  set(53, 3, '1', 1);
  set(53, 4, 'giường/phòng');
  set(53, 5, 'Tối đa 5 NL hoặc 4 NL + 2 TE');

  const merges = [
    'A11:E11', 'A12:A13', 'B12:B13',
    'A20:E20', 'A24:E24', 'A29:A30', 'E29:E30',
    'A32:E32', 'A33:A34', 'B33:B34', 'C33:D33', 'C34:D34',
    'C35:D35', 'C36:D36', 'C37:D37', 'C38:D38', 'C39:D39',
    'A41:E41', 'A44:E44', 'A50:E50'
  ];

  return { gid: 189729657, title: 'ĐN_TMS HOTEL BEACH 5*', rows, merges };
}

function projectParsedToHotelDetail(parsed, { quoteMode = 'verified' } = {}) {
  const slotLines = (slotObj) => (slotObj?.rows || [])
    .map(rw => (rw.cells || []).map(c => String(c?.text || '').trim()).filter(Boolean).join(' · '))
    .filter(Boolean);

  return {
    id: `gid-${parsed.gid}`,
    gid: String(parsed.gid),
    hotelName: parsed.hotelName || parsed.title,
    tabName: parsed.title,
    status: 'PUBLISHED',
    stayPeriod: parsed.stayPeriod,
    bookingPeriod: parsed.bookingPeriod,
    programs: (parsed.programs || []).map((p, idx) => ({
      id: p.id || `p-${idx}`,
      title: String(p.label || `CT ${idx + 1}`).trim(),
      label: String(p.label || `CT ${idx + 1}`).trim(),
      kind: p.kind || 'contract',
      quoteMode,
      market: 'domestic',
      segment: 'FIT',
      prices: (p.prices || []).map(tbl => {
        const colByLetter = new Map((tbl.columns || []).map(c => [c.column, c]));
        return {
          rows: (tbl.rows || []).map(rw => {
            const colMapSeen = new Set();
            const rates = (rw.cells || []).filter(c => c && c.amount > 0).map(c => {
              const colDef = colByLetter.get(c.column) || {};
              const colLabel = (colDef.labels || []).filter(Boolean).join('\n');
              const periods = (colDef.dateSpans || []).filter(sp => sp && sp.from && sp.to && !sp.conflict);
              const blackouts = (colDef.blackouts || []).filter(sp => sp && sp.from && sp.to && !sp.conflict);
              return {
                amount: c.amount,
                unit: colDef.unit || 'VND/room/night',
                period: { periods, blackouts, days: '', weekdayCodes: [] },
                colLabel,
                cellStatus: 'PRICE'
              };
            }).filter(r => {
              const k = `${r.colLabel}|${r.amount}`;
              if (colMapSeen.has(k)) return false;
              colMapSeen.add(k);
              return true;
            });
            const rawOcc = String(rw.occupancyRaw || '').trim() || '2 NL';
            const occAdults = Number(/(\d+)/.exec(rawOcc)?.[1] || 2);
            return {
              room: rw.room,
              occupancy: quoteMode === 'verified'
                ? { minAdults: 1, maxAdults: occAdults, maxChildren: 2, maxGuests: occAdults + 2 }
                : rawOcc,
              rates
            };
          })
        };
      }),
      includes: slotLines(p.slots?.includes),
      children: slotLines(p.slots?.children),
      surcharges: slotLines(p.slots?.supplement),
      conditions: [...slotLines(p.slots?.validity), ...slotLines(p.slots?.terms)],
      notes: slotLines(p.slots?.notes),
      surchargeLimits: p.surchargeLimits || []
    }))
  };
}

// ============================================================================
// TEST 1: Trailing-year date engine (Parser.js & PricingEngine.js)
// ============================================================================
test('v6.11.65 [1/7]: Trailing-year holiday list resolves ALL 11 spans in 2027 (0 dropped, 0 in 2028) + multi-line + dayLists', async () => {
  await loadModules();

  const pSpans = Parser.parseFlexibleDateSpans(TMS_HOLIDAY_STR, null, null, null);
  const eSpans = Pricing.parseFlexibleDateSpans(TMS_HOLIDAY_STR, {});

  for (const [name, list] of [['Parser', pSpans], ['PricingEngine', eSpans]]) {
    const sorted = list
      .map(({ from, to }) => ({ from, to }))
      .sort((a, b) => a.from.localeCompare(b.from));
    assert.equal(sorted.length, 11, `${name} must return all 11 holiday spans`);
    assert.equal(sorted.some(sp => sp.from.startsWith('2028') || sp.to.startsWith('2028')), false, `${name} must NEVER roll over to 2028`);
    assert.deepEqual(sorted, EXPECTED_11_HOLIDAY_SPANS_2027, `${name} must match exact 11 spans in 2027`);
  }

  // Multi-line holiday block where /2027 only appears on final line
  const multiLineHoliday = 'GIÁ LỄ/TẾT\n01/01; 05–09/02; 30/04–01/05\n29/05, 05/06, 12/06, 19/06, 26/06, 10/07\n24–25/12; 31/12/2027';
  const eMulti = Pricing.parseFlexibleDateSpans(multiLineHoliday, {})
    .map(({ from, to }) => ({ from, to }))
    .sort((a, b) => a.from.localeCompare(b.from));
  assert.deepEqual(eMulti, EXPECTED_11_HOLIDAY_SPANS_2027);
  const pMulti = Parser.parseFlexibleDateSpans(multiLineHoliday, null)
    .map(({ from, to }) => ({ from, to }))
    .sort((a, b) => a.from.localeCompare(b.from));
  assert.deepEqual(pMulti, EXPECTED_11_HOLIDAY_SPANS_2027);

  // Leading-year sequential rollover MUST still roll Dec 2026 -> Jan 2027 -> Jun 2027!
  const rollTxt = '01/12 - 22/12/2026\n08 tháng 01 đến 05 tháng 02\n01 tháng 06 đến 31 tháng 08';
  const expectedRoll = [
    { from: '2026-12-01', to: '2026-12-22', conflict: false },
    { from: '2027-01-08', to: '2027-02-05', conflict: false },
    { from: '2027-06-01', to: '2027-08-31', conflict: false }
  ];
  assert.deepEqual(Pricing.parseFlexibleDateSpans(rollTxt, {}), expectedRoll);
  assert.deepEqual(Parser.parseFlexibleDateSpans(rollTxt, null), expectedRoll);

  // Day-list support in Parser.js (01,02/09/2026 & 29+30+31/8)
  const dl1 = Parser.parseFlexibleDateSpans('01,02/09/2026', null);
  assert.deepEqual(dl1.map(x => x.from), ['2026-09-01', '2026-09-02']);
  const dl2 = Parser.parseFlexibleDateSpans('29+30+31/8', 2027);
  assert.deepEqual(dl2.map(x => x.from), ['2027-08-29', '2027-08-30', '2027-08-31']);
});

// ============================================================================
// TEST 2 & 3 & 4: Kỳ A, Kỳ B, Cross-period (Kỳ A + Kỳ B), and 3-period Kỳ A/B/C
// ============================================================================
test('v6.11.65 [2/7]: TMS Kỳ A (10–12/01), Kỳ B (10–12/04), Cross-period (31/03–02/04) & Kỳ C multi-period quoting', async () => {
  await loadModules();

  const parsed = Parser.parse(buildExactTms54RowSheet());
  assert.equal(parsed.programs.length, 2, 'Must parse exactly 2 room programs (Tactical + Contract)');
  assert.equal(parsed.programs[0].kind, 'promo');
  assert.equal(parsed.programs[1].kind, 'contract');

  // Verify Row 30 vertical-merge inheritance in Parser.js
  const tactSupRows = parsed.programs[0].slots.supplement.rows;
  const row30 = tactSupRows.find(r => r.row === 30);
  assert.ok(row30, 'Row 30 must be parsed inside Tactical supplement slot');
  const row30Texts = row30.cells.map(c => c.text);
  assert.ok(row30Texts.some(t => /Phụ thu Lễ tết, cao điểm/i.test(t)), 'Row 30 must inherit Col A subject via A29:A30');
  assert.ok(row30Texts.some(t => /Family Suite & Grand Suite/i.test(t)), 'Row 30 must keep Col B item');
  assert.ok(row30Texts.some(t => /650\.000/.test(t)), 'Row 30 must keep Col C price 650.000');
  assert.ok(row30Texts.some(t => /31\/12\/2027/.test(t) && /05–09\/02/.test(t)), 'Row 30 must inherit full Col E holiday dates via E29:E30');

  // Verify Contract Col C "(trừ ngày lễ)" inherits all 11 holiday blackouts in Parser.js
  const contractCols = parsed.programs[1].prices[0].columns;
  const normalCol = contractCols.find(c => (c.labels || []).join(' ').includes('trừ ngày lễ'));
  const holCol = contractCols.find(c => (c.labels || []).join(' ').includes('GIÁ LỄ/TẾT'));
  assert.equal(holCol?.dateSpans?.length, 11, 'GIÁ LỄ/TẾT column must resolve all 11 holiday spans in 2027');
  assert.equal(normalCol?.blackouts?.length, 11, '(trừ ngày lễ) column must inherit all 11 holiday blackouts');

  const hotel = projectParsedToHotelDetail(parsed, { quoteMode: 'verified' });

  // Case 2: Kỳ A (2027-01-10 -> 2027-01-12, Premier Suite City View)
  const qA = Pricing.quoteStay(hotel, {
    from: '2027-01-10',
    to: '2027-01-12',
    rooms: 1,
    adults: 2,
    market: 'domestic',
    segment: 'FIT',
    bookingDateIso: '2026-12-28'
  });
  assert.equal(qA.ok, true);
  const qATact = qA.offers.find(o => /TACTICAL/i.test(o.programTitle) && o.room === 'Premier Suite City View');
  const qACont = qA.offers.find(o => /HỢP ĐỒNG/i.test(o.programTitle) && o.room === 'Premier Suite City View');
  assert.equal(qATact?.ctvTotal, 4900000, 'Kỳ A Tactical Premier Suite City View = 4.900.000');
  assert.equal(qACont?.ctvTotal, 4900000, 'Kỳ A Contract Premier Suite City View = 4.900.000');

  // Case 3: Kỳ B (2027-04-10 -> 2027-04-12, Premier Suite City View)
  const qB = Pricing.quoteStay(hotel, {
    from: '2027-04-10',
    to: '2027-04-12',
    rooms: 1,
    adults: 2,
    market: 'domestic',
    segment: 'FIT',
    bookingDateIso: '2026-12-28'
  });
  assert.equal(qB.ok, true);
  const qBTact = qB.offers.find(o => /TACTICAL/i.test(o.programTitle) && o.room === 'Premier Suite City View');
  const qBCont = qB.offers.find(o => /HỢP ĐỒNG/i.test(o.programTitle) && o.room === 'Premier Suite City View');
  assert.equal(qBTact?.ctvTotal, 4430000, 'Kỳ B Tactical Premier Suite City View = 4.430.000');
  assert.equal(qBCont?.ctvTotal, 4900000, 'Kỳ B Contract Premier Suite City View = 4.900.000');

  // Case 4: Cross-period (2027-03-31 -> 2027-04-02, 1 night Kỳ A + 1 night Kỳ B)
  const qCross = Pricing.quoteStay(hotel, {
    from: '2027-03-31',
    to: '2027-04-02',
    rooms: 1,
    adults: 2,
    market: 'domestic',
    segment: 'FIT',
    bookingDateIso: '2026-12-28'
  });
  assert.equal(qCross.ok, true);
  const qCrossTact = qCross.offers.find(o => /TACTICAL/i.test(o.programTitle) && o.room === 'Premier Suite City View');
  assert.equal(qCrossTact?.ctvTotal, 4665000, 'Cross-period Tactical = 2.450.000 + 2.215.000 = 4.665.000');
  assert.deepEqual(qCrossTact.nights.map(n => n.perUnitBase), [2450000, 2215000]);

  // Verify 3-period Kỳ A / Kỳ B / Kỳ C footer-legend resolution too
  const hotel3Period = {
    id: 'tms-3period',
    status: 'PUBLISHED',
    hotelName: 'TMS 3-Period Test',
    programs: [{
      id: 'p-3k',
      title: 'BẢNG GIÁ KHÁCH SẠN — TACTICAL OFFER 2027',
      kind: 'promo',
      quoteMode: 'verified',
      market: 'domestic',
      segment: 'FIT',
      notes: [
        'Kỳ A: 01/01–31/03/2027',
        'Kỳ B: 01/04–31/08/2027',
        'Kỳ C: 01/09–31/12/2027'
      ],
      prices: [{
        rows: [{
          room: 'Premier Suite City View',
          occupancy: { minAdults: 1, maxAdults: 2, maxChildren: 2, maxGuests: 4 },
          rates: [
            { colLabel: 'GIÁ KỲ A', amount: 2450000, unit: 'VND/room/night' },
            { colLabel: 'GIÁ KỲ B', amount: 2215000, unit: 'VND/room/night' },
            { colLabel: 'GIÁ KỲ C', amount: 2600000, unit: 'VND/room/night' }
          ]
        }]
      }]
    }]
  };
  const qC = Pricing.quoteStay(hotel3Period, {
    from: '2027-08-31',
    to: '2027-09-02',
    rooms: 1,
    adults: 2,
    market: 'domestic',
    segment: 'FIT',
    bookingDateIso: '2026-12-28'
  });
  assert.equal(qC.ok, true);
  assert.equal(qC.offers[0].ctvTotal, 2215000 + 2600000);
});

// ============================================================================
// TEST 5: Holiday Tết (06–08/02/2027): Contract GIÁ LỄ/TẾT + Tactical room-scoped surcharge
// ============================================================================
test('v6.11.65 [3/7]: Holiday Tết (06–08/02/2027) — Contract GIÁ LỄ/TẾT blackout parity & Tactical room-scoped holiday surcharges', async () => {
  await loadModules();

  const parsed = Parser.parse(buildExactTms54RowSheet());
  const hotel = projectParsedToHotelDetail(parsed, { quoteMode: 'verified' });

  // Also test Contract WITHOUT pre-populated period.blackouts to prove PricingEngine runtime sibling blackout parity!
  const contractNoPreBo = structuredClone(hotel);
  const contProg = contractNoPreBo.programs.find(p => /HỢP ĐỒNG/i.test(p.title));
  for (const rw of contProg.prices[0].rows) {
    for (const rt of rw.rates) {
      rt.period = { periods: [], blackouts: [], days: '', weekdayCodes: [] };
    }
  }

  // 5A. Premier Suite City View (2 NL, 2 nights Tết 2027-02-06 -> 2027-02-08)
  const qTetPremier = Pricing.quoteStay(contractNoPreBo, {
    from: '2027-02-06',
    to: '2027-02-08',
    rooms: 1,
    adults: 2,
    market: 'domestic',
    segment: 'FIT',
    bookingDateIso: '2026-12-28'
  });
  assert.equal(qTetPremier.ok, true);
  const contPrem = qTetPremier.offers.find(o => /HỢP ĐỒNG/i.test(o.programTitle) && o.room === 'Premier Suite City View');
  const tactPrem = qTetPremier.offers.find(o => /TACTICAL/i.test(o.programTitle) && o.room === 'Premier Suite City View');
  assert.ok(contPrem, 'Contract Premier Suite City View must return exact Tết quote without OVERLAPPING_RATES');
  assert.equal(contPrem.ctvTotal, 5800000, 'Contract Tết Premier Suite = 2 x 2.900.000 = 5.800.000 (NOT 2.450.000!)');
  assert.deepEqual(contPrem.nights.map(n => n.perUnitBase), [2900000, 2900000]);

  assert.ok(tactPrem, 'Tactical Premier Suite City View must return exact Tết quote');
  assert.equal(tactPrem.nights.reduce((s, n) => s + n.base, 0), 4900000, 'Tactical Tết base room = 4.900.000');
  assert.equal(tactPrem.nights.reduce((s, n) => s + n.supplement, 0), 900000, 'Tactical Tết Premier Suite surcharge = 2 x 450.000 = 900.000 (NOT 650.000!)');
  assert.equal(tactPrem.ctvTotal, 5800000, 'Tactical Tết Premier Suite total = 4.900.000 + 900.000 = 5.800.000');

  // Direct resolveRoomRatesForStay check on Contract Tết
  const contPremRates = contProg.prices[0].rows.find(r => r.room === 'Premier Suite City View').rates;
  const directContTet = Pricing.resolveRoomRatesForStay(contPremRates, '2027-02-06', '2027-02-08', {
    program: contProg,
    programTitle: contProg.title,
    stayPeriod: hotel.stayPeriod
  });
  assert.equal(directContTet.status, 'EXACT');
  assert.equal(directContTet.baseTotalPerRoom, 5800000);

  // 5B. Family Suite 2-Bedroom Ocean View (4 NL, 2 nights Tết 2027-02-06 -> 2027-02-08)
  const qTetFamily = Pricing.quoteStay(contractNoPreBo, {
    from: '2027-02-06',
    to: '2027-02-08',
    rooms: 1,
    adults: 4,
    market: 'domestic',
    segment: 'FIT',
    bookingDateIso: '2026-12-28'
  });
  assert.equal(qTetFamily.ok, true);
  const contFam = qTetFamily.offers.find(o => /HỢP ĐỒNG/i.test(o.programTitle) && o.room === 'Family Suite 2-Bedroom Ocean View');
  const tactFam = qTetFamily.offers.find(o => /TACTICAL/i.test(o.programTitle) && o.room === 'Family Suite 2-Bedroom Ocean View');
  assert.equal(contFam?.ctvTotal, 12800000, 'Contract Tết Family Suite = 2 x 6.400.000 = 12.800.000');
  assert.equal(tactFam?.nights.reduce((s, n) => s + n.base, 0), 11500000, 'Tactical Tết Family Suite base room = 11.500.000');
  assert.equal(tactFam?.nights.reduce((s, n) => s + n.supplement, 0), 1300000, 'Tactical Tết Family Suite surcharge = 2 x 650.000 = 1.300.000 (NOT 450.000!)');
  assert.equal(tactFam?.ctvTotal, 12800000, 'Tactical Tết Family Suite total = 11.500.000 + 1.300.000 = 12.800.000');
});

// ============================================================================
// TEST 6: evaluateStaySurcharges room-scoped filtering + splitSurchargeClauses + mirror rs/cs fallback
// ============================================================================
test('v6.11.65 [4/7]: Room-scoped holiday surcharges on both labeled text & legacy/mirror-only rs/cs payload (0 semicolon shatter)', async () => {
  await loadModules();

  // 6A. Direct labeled surcharge text (exact format produced from 5-col table)
  const progLabeled = {
    id: 'tms-tactical-labeled',
    title: 'BẢNG GIÁ KHÁCH SẠN — WHOLESALES TACTICAL OFFER 2027',
    kind: 'promo',
    surcharges: [
      `Phụ thu Lễ tết, cao điểm — KHOẢN PHỤ THU: Premier Suite · ĐƠN GIÁ (VND): 450.000 · ĐƠN VỊ: phòng/đêm · CHÍNH SÁCH / NGÀY ÁP DỤNG: ${TMS_HOLIDAY_STR}`,
      `Phụ thu Lễ tết, cao điểm — KHOẢN PHỤ THU: Family Suite & Grand Suite · ĐƠN GIÁ (VND): 650.000 · ĐƠN VỊ: phòng/đêm · CHÍNH SÁCH / NGÀY ÁP DỤNG: ${TMS_HOLIDAY_STR}`
    ]
  };

  const surPrem = Pricing.evaluateStaySurcharges({
    program: progLabeled,
    roomName: 'Premier Suite City View',
    fromDate: '2027-02-06',
    toDate: '2027-02-08',
    rooms: 1,
    adults: 2
  });
  assert.equal(surPrem.status, 'CONFIRMED');
  assert.equal(surPrem.mandatoryTotal, 900000, 'Premier Suite City View must apply ONLY 450.000 x 2 = 900.000');
  assert.equal(surPrem.mandatoryItems.length, 1);
  assert.equal(surPrem.mandatoryItems[0].unitAmount, 450000);

  const surFam = Pricing.evaluateStaySurcharges({
    program: progLabeled,
    roomName: 'Family Suite 2-Bedroom Ocean View',
    fromDate: '2027-02-06',
    toDate: '2027-02-08',
    rooms: 1,
    adults: 4
  });
  assert.equal(surFam.status, 'CONFIRMED');
  assert.equal(surFam.mandatoryTotal, 1300000, 'Family Suite 2-Bedroom must apply ONLY 650.000 x 2 = 1.300.000');
  assert.equal(surFam.mandatoryItems.length, 1);
  assert.equal(surFam.mandatoryItems[0].unitAmount, 650000);

  const surGrand = Pricing.evaluateStaySurcharges({
    program: progLabeled,
    roomName: 'Grand Suite 2-Bedroom Connecting Ocean View',
    fromDate: '2027-06-12',
    toDate: '2027-06-13',
    rooms: 1,
    adults: 4
  });
  assert.equal(surGrand.status, 'CONFIRMED');
  assert.equal(surGrand.mandatoryTotal, 650000, 'Grand Suite on DIFF night 12/06/2027 must apply ONLY 650.000 x 1');

  // 6B. Legacy mirror-only payload (program.surcharges=[], multi-line program_banner, rs:2 merges on Row 29->30!)
  const mirrorOnlyDetail = {
    id: 'tms-mirror-only',
    status: 'PUBLISHED',
    hotelName: 'ĐN_TMS HOTEL BEACH 5*',
    stayPeriod: '01/01/2027 - 31/12/2027',
    programs: [{
      id: 'tms-tact-legacy',
      title: 'BẢNG GIÁ KHÁCH SẠN — WHOLESALES TACTICAL OFFER 2027',
      kind: 'promo',
      surcharges: [],
      prices: []
    }],
    sheetMirror: {
      mv: 2,
      sp: [{}],
      blocks: [
        {
          type: 'program_banner',
          text: 'BẢNG GIÁ KHÁCH SẠN — WHOLESALES TACTICAL OFFER 2027\nThời gian lưu trú: 01/01–31/12/2027 · All Markets'
        },
        { type: 'section_header', text: 'BẢNG GIÁ PHỤ THU — TACTICAL OFFER 2027' },
        {
          type: 'table',
          isRoomRateTable: false,
          hr: 1,
          rows: [
            [
              { c: 0, t: 'ĐỐI TƯỢNG' },
              { c: 1, t: 'KHOẢN PHỤ THU' },
              { c: 2, t: 'ĐƠN GIÁ (VND)' },
              { c: 3, t: 'ĐƠN VỊ' },
              { c: 4, t: 'CHÍNH SÁCH / NGÀY ÁP DỤNG' }
            ],
            [
              { c: 0, t: 'Phụ thu Lễ tết, cao điểm', rs: 2 },
              { c: 1, t: 'Premier Suite' },
              { c: 2, t: '450.000' },
              { c: 3, t: 'phòng/đêm' },
              { c: 4, t: `${TMS_HOLIDAY_STR}\nTối thiểu 2 đêm`, rs: 2 }
            ],
            [
              { c: 1, t: 'Family Suite & Grand Suite' },
              { c: 2, t: '650.000' },
              { c: 3, t: 'phòng/đêm' }
            ]
          ]
        }
      ]
    }
  };

  const mirPrem = Pricing.evaluateStaySurcharges({
    program: mirrorOnlyDetail.programs[0],
    detail: mirrorOnlyDetail,
    roomName: 'Premier Suite City View',
    fromDate: '2027-02-06',
    toDate: '2027-02-08',
    rooms: 1,
    adults: 2
  });
  assert.equal(mirPrem.status, 'CONFIRMED');
  assert.equal(mirPrem.mandatoryTotal, 900000, 'Mirror-only Premier Suite = 900.000');

  const mirFam = Pricing.evaluateStaySurcharges({
    program: mirrorOnlyDetail.programs[0],
    detail: mirrorOnlyDetail,
    roomName: 'Family Suite 2-Bedroom Ocean View',
    fromDate: '2027-02-06',
    toDate: '2027-02-08',
    rooms: 1,
    adults: 4
  });
  assert.equal(mirFam.status, 'CONFIRMED');
  assert.equal(mirFam.mandatoryTotal, 1300000, 'Mirror-only Row 30 (inheriting rs:2 Col A & Col E) Family Suite = 1.300.000');

  const mirGrand = Pricing.evaluateStaySurcharges({
    program: mirrorOnlyDetail.programs[0],
    detail: mirrorOnlyDetail,
    roomName: 'Grand Suite 2-Bedroom Connecting Ocean View',
    fromDate: '2027-12-31',
    toDate: '2028-01-01',
    rooms: 1,
    adults: 4
  });
  assert.equal(mirGrand.status, 'CONFIRMED');
  assert.equal(mirGrand.mandatoryTotal, 650000, 'Mirror-only Row 30 Grand Suite 31/12/2027 = 650.000');
});

// ============================================================================
// TEST 7: Child surcharges (4yo + 8yo = 700.000; 13yo extra bed = 1.500.000)
// ============================================================================
test('v6.11.65 [5/7]: Child surcharges on Premier Suite City View (2NL+4yo+8yo -> 700.000; 2NL+13yo -> 1.500.000 extra bed)', async () => {
  await loadModules();

  const parsed = Parser.parse(buildExactTms54RowSheet());
  const rawHotel = projectParsedToHotelDetail(parsed, { quoteMode: 'verified' });
  const healed = Pricing.healHotelProgramsV68(rawHotel);
  const tactProg = healed.programs.find(p => /TACTICAL/i.test(p.title));
  assert.ok(Array.isArray(tactProg.childRules) && tactProg.childRules.length === 3, 'Must derive all 3 child/extra-bed bands (0-5, 6-11, 12-17)');

  // 2 NL + 1 TE 4 tuổi + 1 TE 8 tuổi, 2 nights -> 0 + 350.000 x 2 = 700.000
  const chEval1 = Pricing.evaluateChildSurcharges({
    declaredChildren: 2,
    rawChildAges: [4, 8],
    nights: 2,
    structuredBands: tactProg.childRules
  });
  assert.equal(chEval1.status, 'CONFIRMED');
  assert.equal(chEval1.childSurchargeTotal, 700000);

  const qCh1 = Pricing.quoteStay(rawHotel, {
    from: '2027-01-10',
    to: '2027-01-12',
    rooms: 1,
    adults: 2,
    childAges: [4, 8],
    market: 'domestic',
    segment: 'FIT',
    bookingDateIso: '2026-12-28'
  });
  assert.equal(qCh1.ok, true);
  const qCh1Tact = qCh1.offers.find(o => /TACTICAL/i.test(o.programTitle) && o.room === 'Premier Suite City View');
  assert.equal(qCh1Tact?.ctvTotal, 4900000 + 700000, '2 nights room 4.900.000 + child 700.000 = 5.600.000');

  // 2 NL + 1 TE 13 tuổi, 2 nights -> extra bed 750.000 x 2 = 1.500.000
  const chEval2 = Pricing.evaluateChildSurcharges({
    declaredChildren: 1,
    rawChildAges: [13],
    nights: 2,
    structuredBands: tactProg.childRules
  });
  assert.equal(chEval2.status, 'CONFIRMED');
  assert.equal(chEval2.childSurchargeTotal, 1500000);

  const qCh2 = Pricing.quoteStay(rawHotel, {
    from: '2027-01-10',
    to: '2027-01-12',
    rooms: 1,
    adults: 2,
    childAges: [13],
    market: 'domestic',
    segment: 'FIT',
    bookingDateIso: '2026-12-28'
  });
  assert.equal(qCh2.ok, true);
  const qCh2Tact = qCh2.offers.find(o => /TACTICAL/i.test(o.programTitle) && o.room === 'Premier Suite City View');
  assert.equal(qCh2Tact?.ctvTotal, 4900000 + 1500000, '2 nights room 4.900.000 + extra bed 1.500.000 = 6.400.000');
});

// ============================================================================
// TEST 8: Universal BẢNG GIÁ anchor & Non-price narrative separation (Parser + Mirror Recovery)
// ============================================================================
test('v6.11.65 [6/7]: Universal BẢNG GIÁ anchor splits programs cleanly & NEVER turns GIÁ BAO GỒM / BẢNG GIÁ PHỤ THU / CHÍNH SÁCH TRẺ EM into fake programs', async () => {
  await loadModules();

  const bodyRows = [
    [makeCell('BẢNG GIÁ PHÒNG — MÙA HÈ 2027')],
    [makeCell('HẠNG PHÒNG'), makeCell('01/01/2027 - 31/12/2027')],
    [makeCell('Deluxe'), makeCell('2.000.000', 2000000)],
    [makeCell('BẢNG GIÁ CHÍNH SÁCH TRẺ EM 2027')],
    [makeCell('Trẻ dưới 6 tuổi'), makeCell('Miễn phí')],
    [makeCell('BẢNG GIÁ TRẺ EM — BỔ SUNG')],
    [makeCell('Trẻ 6–11 tuổi'), makeCell('350.000')],
    [makeCell('BẢNG GIÁ GIƯỜNG PHỤ 2027')],
    [makeCell('Giường phụ'), makeCell('750.000')],
    [makeCell('GIÁ BAO GỒM — TACTICAL OFFER')],
    [makeCell('Buffet sáng mỗi ngày')],
    [makeCell('BẢNG GIÁ PHỤ THU — HỢP ĐỒNG 2027')],
    [makeCell('Phụ thu Lễ Tết'), makeCell('450.000')],
    [makeCell('BẢNG GIÁ COMMIT 2027')],
    [makeCell('HẠNG PHÒNG'), makeCell('01/01/2027 - 31/12/2027')],
    [makeCell('Deluxe'), makeCell('1.850.000', 1850000)],
    [makeCell('BẢNG GIÁ LỄ/TẾT 2027')],
    [makeCell('HẠNG PHÒNG'), makeCell('05–09/02/2027')],
    [makeCell('Deluxe'), makeCell('2.900.000', 2900000)],
    [makeCell('BẢNG GIÁ GÓI — WELLNESS COMBO 2027')],
    [makeCell('HẠNG PHÒNG'), makeCell('01/01/2027 - 31/12/2027')],
    [makeCell('Deluxe'), makeCell('3.200.000', 3200000)]
  ];
  const rows = [
    ...Array.from({ length: 10 }, () => [makeCell(''), makeCell('')]),
    ...bodyRows
  ];
  rows[0][0] = makeCell('Tên KS');
  rows[0][1] = makeCell('UNIVERSAL ANCHOR TEST');

  const parsed = Parser.parse({ gid: 99001, title: 'ANCHOR_TEST', rows, merges: [] });
  assert.deepEqual(
    parsed.programs.map(p => p.kind),
    ['contract', 'commit', 'holiday', 'package'],
    'Non-surcharge BẢNG GIÁ headers split cleanly; surcharge/child/includes NEVER spawn programs or fuse into room matrix'
  );
  // Confirm Deluxe matrix in program 0 has ONLY 1 row (closed by BẢNG GIÁ CHÍNH SÁCH TRẺ EM)
  assert.equal(parsed.programs[0].prices[0].rows.length, 1);

  // Mirror recovery MUST NOT spawn fake room-rate programs from BẢNG GIÁ PHỤ THU — HỢP ĐỒNG 2027 / GIỚI HẠN PHỤ THU / BẢNG GIÁ CHÍNH SÁCH TRẺ EM / GIÁ BAO GỒM
  const mirrorRecoveryHotel = {
    id: 'tms-recovery-test',
    gid: '189729657',
    status: 'PUBLISHED',
    hotelName: 'ĐN_TMS HOTEL BEACH 5*',
    programs: [],
    sheetMirror: {
      mv: 2,
      sp: [{}],
      blocks: [
        { type: 'program_banner', text: 'BẢNG GIÁ KHÁCH SẠN — HỢP ĐỒNG WHOLESALE 2027 · FIT ALL MARKETS' },
        {
          type: 'table',
          isRoomRateTable: true,
          hr: 1,
          rows: [
            [{ c: 0, t: 'HẠNG PHÒNG' }, { c: 1, t: '01/01–31/12/2027 (trừ ngày lễ)' }, { c: 2, t: `GIÁ LỄ/TẾT\n${TMS_HOLIDAY_STR}` }],
            [{ c: 0, t: 'Premier Suite City View' }, { c: 1, t: '2.450.000', m: 1, n: 2450000 }, { c: 2, t: '2.900.000', m: 1, n: 2900000 }]
          ]
        },
        { type: 'section_header', text: 'GIÁ BAO GỒM — HỢP ĐỒNG 2027' },
        { type: 'text_block', lines: [{ t: '• Bữa sáng hàng ngày' }] },
        { type: 'section_header', text: 'BẢNG GIÁ PHỤ THU — HỢP ĐỒNG 2027' },
        {
          type: 'table',
          isRoomRateTable: false,
          hr: 1,
          rows: [
            [{ c: 0, t: 'ĐỐI TƯỢNG' }, { c: 1, t: 'KHOẢN PHỤ THU' }, { c: 2, t: 'ĐƠN GIÁ (VND)' }],
            [{ c: 0, t: 'Phụ thu Lễ tết' }, { c: 1, t: 'Premier Suite' }, { c: 2, t: '450.000' }]
          ]
        },
        { type: 'section_header', text: 'BẢNG GIÁ CHÍNH SÁCH TRẺ EM — HỢP ĐỒNG 2027' },
        {
          type: 'table',
          isRoomRateTable: false,
          hr: 1,
          rows: [
            [{ c: 0, t: 'ĐỐI TƯỢNG' }, { c: 1, t: 'ĐƠN GIÁ (VND)' }],
            [{ c: 0, t: 'Trẻ 6–11 tuổi' }, { c: 1, t: '350.000' }]
          ]
        },
        { type: 'section_header', text: 'GIỚI HẠN PHỤ THU — HỢP ĐỒNG 2027' },
        {
          type: 'table',
          isRoomRateTable: false,
          hr: 1,
          rows: [
            [{ c: 0, t: 'Phạm vi' }, { c: 1, t: 'Đối tượng' }, { c: 2, t: 'Số lượng tối đa' }],
            [{ c: 0, t: 'Premier Suite' }, { c: 1, t: 'Giường phụ' }, { c: 2, t: '1' }]
          ]
        }
      ]
    }
  };
  const healedRecovery = Pricing.healHotelProgramsV68(mirrorRecoveryHotel);
  assert.equal(healedRecovery.programs.length, 1, 'Mirror recovery must recover ONLY the 1 real Contract program (0 fake surcharge/child/limit programs)');
  assert.match(healedRecovery.programs[0].title, /HỢP ĐỒNG WHOLESALE 2027/);
  assert.equal(healedRecovery.programs[0].prices[0].rows.length, 1);

  // Also verify recovered Contract table has sibling holiday blackouts so 06/02/2027 picks 2.900.000!
  const recTet = Pricing.resolveRoomRatesForStay(
    healedRecovery.programs[0].prices[0].rows[0].rates,
    '2027-02-06',
    '2027-02-08',
    { program: healedRecovery.programs[0], programTitle: healedRecovery.programs[0].title }
  );
  assert.equal(recTet.status, 'EXACT');
  assert.equal(recTet.baseTotalPerRoom, 5800000);
});

// ============================================================================
// TEST 9: sheetMirrorRenderer multi-line preservation & zero accidental coalescing
// ============================================================================
test('v6.11.65 [7/7]: sheetMirrorRenderer preserves multi-line banners & never merges tables across BẢNG GIÁ / GIÁ BAO GỒM / non-room tables', async () => {
  await loadModules();

  const bannerTxt = 'BẢNG GIÁ KHÁCH SẠN — WHOLESALES TACTICAL OFFER 2027\nThời gian lưu trú: 01/01–31/12/2027';
  assert.equal(MirrorRenderer.cleanMultiline(bannerTxt), bannerTxt);

  const payload = {
    mv: 2,
    sp: [{}],
    blocks: [
      { type: 'program_banner', text: bannerTxt },
      {
        type: 'table',
        isRoomRateTable: true,
        hr: 1,
        rows: [
          [{ c: 0, t: 'HẠNG PHÒNG' }, { c: 1, t: 'KỲ A' }, { c: 2, t: 'KỲ B' }],
          [{ c: 0, t: 'Premier Suite City View' }, { c: 1, t: '2.450.000', m: 1, n: 2450000 }, { c: 2, t: '2.215.000', m: 1, n: 2215000 }]
        ]
      },
      { type: 'section_header', text: 'GIÁ BAO GỒM — TACTICAL OFFER' },
      { type: 'text_block', lines: [{ t: '• Bữa sáng hàng ngày' }] },
      { type: 'section_header', text: 'BẢNG GIÁ PHỤ THU — TACTICAL OFFER 2027' },
      {
        type: 'table',
        isRoomRateTable: false,
        hr: 0,
        rows: [
          [{ c: 0, t: 'Phụ thu Lễ tết, cao điểm' }, { c: 1, t: 'Premier Suite' }, { c: 2, t: '450.000' }]
        ]
      },
      { type: 'program_banner', text: 'BẢNG GIÁ KHÁCH SẠN — HỢP ĐỒNG WHOLESALE 2027 · FIT ALL MARKETS' },
      {
        type: 'table',
        isRoomRateTable: true,
        hr: 1,
        rows: [
          [{ c: 0, t: 'HẠNG PHÒNG' }, { c: 1, t: '01/01–31/12/2027 (trừ ngày lễ)' }, { c: 2, t: 'GIÁ LỄ/TẾT' }],
          [{ c: 0, t: 'Premier Suite City View' }, { c: 1, t: '2.450.000', m: 1, n: 2450000 }, { c: 2, t: '2.900.000', m: 1, n: 2900000 }]
        ]
      }
    ]
  };

  const normalized = MirrorRenderer.normalizeSheetMirrorPayload(payload);
  const tables = normalized.blocks.filter(b => b && b.type === 'table');
  assert.equal(tables.length, 3, 'Must keep Tactical room table, Surcharge table, and Contract room table strictly separate');
  assert.equal(tables[0].rows.length, 2);
  assert.equal(tables[1].isRoomRateTable, false);
  assert.equal(tables[2].rows.length, 2);
});

test('v6.11.67 [8/8]: CtvTools detectBlackoutNightsForRoomOption does NOT override EXACT sibling GIÁ LỄ/TẾT nights while preserving true program blackouts (Bliss)', async () => {
  await loadModules();
  const { detectBlackoutNightsForRoomOption } = await import(pathToFileURL(path.join(ROOT, 'src', 'views', 'CtvTools.js')).href);
  const contractRo = {
    program: 'BẢNG GIÁ KHÁCH SẠN — HỢP ĐỒNG WHOLESALE 2027 · FIT ALL MARKETS',
    room: 'Premier Suite City View (DBL/TWN) · 45 m²',
    rates: [
      {
        amount: 2450000,
        colLabel: 'GIÁ HỢP ĐỒNG (VND/phòng/đêm) · 01/01–31/12/2027 (trừ ngày lễ)',
        period: {
          periods: [{ from: '2027-01-01', to: '2027-12-31', conflict: false }],
          blackouts: [{ from: '2027-02-05', to: '2027-02-09', conflict: false }]
        }
      },
      {
        amount: 2900000,
        colLabel: 'GIÁ LỄ/TẾT (VND/phòng/đêm) · 01/01; 05–09/02; 30/04–01/05; 31/12/2027',
        period: {
          periods: [{ from: '2027-02-05', to: '2027-02-09', conflict: false }],
          blackouts: []
        }
      }
    ]
  };
  const exactEval = Pricing.resolveRoomRatesForStay(contractRo.rates, '2027-02-06', '2027-02-08', {
    programTitle: contractRo.program,
    stayPeriodText: '01/01–31/12/2027',
    rooms: 1,
    adults: 2,
    children: 0
  });
  assert.equal(exactEval.status, 'EXACT');
  assert.equal(exactEval.baseTotalPerRoom, 5800000);
  const hitsContract = detectBlackoutNightsForRoomOption(contractRo, '2027-02-06', '2027-02-08', exactEval);
  assert.deepEqual(hitsContract, [], 'Matched sibling GIÁ LỄ/TẾT nights MUST NOT be flagged as BLACKOUT_DATES');

  // True blackout promo without holiday column MUST still flag BLACKOUT_DATES
  const blissPromoRo = {
    program: 'WINTER PROMOTION 2027',
    prog: { conditions: [{ text: 'Không áp dụng giai đoạn 04/02 - 11/02/2027' }] },
    rates: [
      {
        amount: 2780000,
        colLabel: '01/01/2027 - 31/03/2027',
        period: { periods: [{ from: '2027-01-01', to: '2027-03-31', conflict: false }], blackouts: [] }
      }
    ]
  };
  const hitsBliss = detectBlackoutNightsForRoomOption(blissPromoRo, '2027-02-06', '2027-02-08', {
    status: 'EXACT',
    nights: [
      { date: '2027-02-06', matched: true, colLabel: '01/01/2027 - 31/03/2027' },
      { date: '2027-02-07', matched: true, colLabel: '01/01/2027 - 31/03/2027' }
    ]
  });
  assert.deepEqual(hitsBliss, ['2027-02-06', '2027-02-07'], 'True program blackout without dedicated GIÁ LỄ/TẾT column MUST stay blocked');
});
