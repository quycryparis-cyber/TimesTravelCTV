const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const Parser = require(path.join(ROOT, 'src', 'Parser.js'));

let Pricing;
let M04;
let Hub;

async function loadModules() {
  if (!Pricing) Pricing = await import(pathToFileURL(path.join(ROOT, 'src', 'PricingEngine.js')).href);
  if (!M04) M04 = await import(pathToFileURL(path.join(ROOT, 'src', 'StayPricingEngine04.js')).href);
  if (!Hub) Hub = await import(pathToFileURL(path.join(ROOT, 'src', 'views', 'BenchmarkHub.js')).href);
}

const makeCell = (text, number = null) => ({
  text: String(text ?? ''),
  number: typeof number === 'number' ? number : (typeof text === 'number' ? text : null),
  links: []
});

const slotLines = (slotObj) => (slotObj?.rows || [])
  .map((r) => (r.cells || []).map((c) => String(c?.text || '').trim()).filter(Boolean).join(' · '))
  .filter(Boolean);

function projectSnapshotTab(tab, { clearBookingPeriod = false } = {}) {
  const maxCols = Math.min(64, (tab.values || []).reduce((m, r) => Math.max(m, Array.isArray(r) ? r.length : 0), 0));
  const grid = (tab.values || []).slice(0, 1200).map((r) => Array.from({ length: maxCols }, (_, c) => makeCell((r || [])[c] ?? '')));
  const model = Parser.parse({ gid: Number(tab.gid), title: tab.title, hidden: false, rows: grid, merges: [] });
  const programs = (model.programs || []).map((p, idx) => ({
    id: p.id || `p-${idx}`,
    title: String(p.title || p.label || `CT ${idx + 1}`).trim(),
    label: String(p.title || p.label || `CT ${idx + 1}`).trim(),
    kind: p.kind || 'contract',
    prices: (p.prices || []).map((t) => {
      const colByLetter = new Map((t.columns || []).map((c) => [c.column, c]));
      return {
        preHeaderRows: t.preHeaderRows || [],
        ...(t.tableStayNightsRule ? { tableStayNightsRule: t.tableStayNightsRule } : {}),
        rows: (t.rows || []).map((r) => {
          const room = String(r.room || '').trim();
          const isVilla = /\b(?:VILLA|BIỆT THỰ|BIET THU)\b/i.test(room);
          const rates = (r.cells || []).filter((c) => c && c.amount > 0).map((c) => {
            const colDef = colByLetter.get(c.column) || {};
            const colLabel = (colDef.labels || []).filter(Boolean).join('\n');
            const periods = (colDef.dateSpans || []).filter((sp) => sp && sp.from && sp.to && !sp.conflict);
            return {
              amount: c.amount,
              source: c.source,
              unit: colDef.unit || (isVilla ? 'VND/villa/night' : 'VND/room/night'),
              period: periods.length ? { periods, blackouts: [], days: null, weekdayCodes: [] } : null,
              mode: 'reference_only',
              colLabel: colLabel || null,
              ...(colDef.stayNightsRule ? { stayNightsRule: colDef.stayNightsRule } : {}),
              ...(colDef.condition?.hasCondition ? { condition: colDef.condition } : {}),
              cellStatus: 'PRICE'
            };
          });
          return { room, occupancy: String(r.occupancyRaw || '').trim() || '2 NL', rates };
        }).filter((r) => r.room && r.rates.length)
      };
    }).filter((t) => t.rows.length),
    includes: slotLines(p.slots?.includes),
    children: slotLines(p.slots?.children),
    surcharges: slotLines(p.slots?.supplement),
    conditions: [...slotLines(p.slots?.validity), ...slotLines(p.slots?.terms), ...slotLines(p.slots?.period)],
    notes: slotLines(p.slots?.notes),
    stopSales: p.stopSales || [],
    surchargeLimits: p.surchargeLimits || [],
    quoteMode: 'reference_only'
  }));
  return Pricing.healHotelProgramsV68({
    id: `gid-${tab.gid}`,
    gid: String(tab.gid),
    tabName: tab.title,
    hotelName: model.hotelName || tab.title,
    bookingPeriod: clearBookingPeriod ? '' : (model.bookingPeriod || ''),
    stayPeriod: model.stayPeriod || '',
    stopSales: model.stopSales || [],
    status: 'PUBLISHED',
    programs
  });
}

test('M12 [1/5]: Gỡ khóa w.f <= todayIso — lấy giá thấp nhất mọi kỳ còn mở bán (gồm tương lai 2027) trên PricingEngine, StayPricingEngine04 & BenchmarkHub', async () => {
  await loadModules();
  const TODAY = '2026-12-28';

  const hotelPrograms = {
    id: 'm12-future-open',
    bookingPeriod: 'Nay - 31/10/2027',
    programs: [{
      id: 'p-2627',
      title: 'HỢP ĐỒNG 2026-2027 — NỘI ĐỊA',
      kind: 'contract',
      prices: [{
        rows: [{
          room: 'Deluxe',
          rates: [
            { colLabel: 'Đỉnh điểm 23/12/2026 - 04/01/2027', amount: 4190000, period: { periods: [{ from: '2026-12-23', to: '2027-01-04' }] } },
            { colLabel: 'Cao điểm 05/01/2027 - 31/03/2027', amount: 2430000, period: { periods: [{ from: '2027-01-05', to: '2027-03-31' }] } },
            { colLabel: 'Thấp điểm 01/05/2027 - 30/09/2027', amount: 1990000, period: { periods: [{ from: '2027-05-01', to: '2027-09-30' }] } }
          ]
        }]
      }]
    }]
  };

  // 1. Full programs path
  const rProg = Pricing.resolveEffectiveFromPriceForCard(hotelPrograms, TODAY);
  assert.equal(rProg.status, 'ACTIVE');
  assert.equal(rProg.price, 1990000);
  assert.equal(rProg.fromPriceMinNights, null);
  assert.equal(rProg.minNightsLabel, '');

  // 2. Compact effectiveRateWindows path (previously stuck at 4.190k due to w.f <= todayIso!)
  const cardSummary = {
    id: 'm12-future-open',
    effectiveRateWindows: [
      { f: '2026-12-23', t: '2027-01-04', b: '2027-10-31', p: 4190000, k: 'contract', seg: 'FIT', lead: 0 },
      { f: '2027-01-05', t: '2027-03-31', b: '2027-10-31', p: 2430000, k: 'contract', seg: 'FIT', lead: 0 },
      { f: '2027-05-01', t: '2027-09-30', b: '2027-10-31', p: 1990000, k: 'contract', seg: 'FIT', lead: 0 }
    ]
  };
  const rCompact = Pricing.resolveEffectiveFromPriceForCard(cardSummary, TODAY);
  assert.equal(rCompact.status, 'ACTIVE');
  assert.equal(rCompact.price, 1990000);

  // 3. BenchmarkHub.computeUnifiedCardPrice parity
  const rHub = Hub.computeUnifiedCardPrice(cardSummary, TODAY, { skipMemo: true });
  assert.equal(rHub.status, 'ACTIVE');
  assert.equal(rHub.price, 1990000);

  // 4. Legacy pw[] path
  const rPw = Pricing.computeActiveMinRoomPrice({
    id: 'm12-pw',
    pw: [
      { f: '2026-12-23', t: '2027-01-04', p: 4190000, k: 'contract' },
      { f: '2027-05-01', t: '2027-09-30', p: 1990000, k: 'contract' }
    ]
  }, TODAY);
  assert.equal(rPw.status, 'ACTIVE');
  assert.equal(rPw.price, 1990000);

  // 5. StayPricingEngine04 pickModel04CardFromPrice
  const rM04 = M04.pickModel04CardFromPrice({
    programs: [{ program_id: 'P1', market: 'DOM', segment: 'FIT', book_end: '2027-10-31' }],
    records: [
      { rule_id: 'R1', program_id: 'P1', block_type: 'ROOM_PRICE', room_id: 'DLX', room_name: 'Deluxe', stay_from: '2026-12-23', stay_to: '2027-01-04', market: 'DOM', segment: 'FIT', charge_mode: 'BASE', charge_unit: 'ROOM_NIGHT', price_basis: 'CTV', amount: 4190000 },
      { rule_id: 'R2', program_id: 'P1', block_type: 'ROOM_PRICE', room_id: 'DLX', room_name: 'Deluxe', stay_from: '2027-05-01', stay_to: '2027-09-30', market: 'DOM', segment: 'FIT', charge_mode: 'BASE', charge_unit: 'ROOM_NIGHT', price_basis: 'CTV', amount: 1990000 }
    ]
  }, { asOfDate: TODAY });
  assert.equal(rM04.status, 'PRICED');
  assert.equal(rM04.amountVnd, 1990000);
});

test('M12 [2/5]: Loại sạch hết hạn đặt/ở, Stop Sales, GIT, minRooms >= 2, Early Bird (gồm EB30/Đặt sớm 30 ngày), Inbound-only & chưa rõ ngày mở đặt', async () => {
  await loadModules();
  const TODAY = '2026-12-28';

  const mixedHotel = {
    id: 'm12-exclusions',
    bookingPeriod: 'Tùy chương trình',
    stopSales: [{ scope: 'room', roomTypeScope: 'room_specific', roomPatterns: ['blocked room'], fromDate: '2027-01-01', toDate: '2027-12-31' }],
    programs: [
      {
        id: 'p-expired-stay',
        title: 'HĐ 2026 CŨ',
        kind: 'contract',
        prices: [{ rows: [{ room: 'Deluxe', rates: [{ colLabel: '01/01/2026 - 22/12/2026', amount: 700000, period: { periods: [{ from: '2026-01-01', to: '2026-12-22' }] } }] }] }]
      },
      {
        id: 'p-expired-book',
        title: 'PROMO HẾT HẠN ĐẶT',
        kind: 'promo',
        bookTo: '2026-12-23',
        prices: [{ rows: [{ room: 'Deluxe', rates: [{ colLabel: '01/01/2027 - 31/03/2027', amount: 750000, period: { periods: [{ from: '2027-01-01', to: '2027-03-31' }] } }] }] }]
      },
      {
        id: 'p-stopped',
        title: 'STOP SALE PROMO',
        kind: 'promo',
        stopSale: true,
        prices: [{ rows: [{ room: 'Deluxe', rates: [{ colLabel: '01/01/2027 - 31/03/2027', amount: 800000, period: { periods: [{ from: '2027-01-01', to: '2027-03-31' }] } }] }] }]
      },
      {
        id: 'p-inbound-cis',
        title: 'COMMITMENT 2026-2027 | CIS - POLAND - RUS & MONGOLIAN',
        kind: 'commit',
        bookingPeriod: 'Nay - 31/12/2027',
        prices: [{ rows: [{ room: 'Deluxe', rates: [{ colLabel: '01/04/2027 - 30/09/2027', amount: 850000, period: { periods: [{ from: '2027-04-01', to: '2027-09-30' }] } }] }] }]
      },
      {
        id: 'p-unverified-2027',
        title: 'HỢP ĐỒNG 2027 | NỘI ĐỊA',
        kind: 'contract',
        // No own bookingPeriod while hotel.bookingPeriod = 'Tùy chương trình' and all stays >= 2027-01-01
        prices: [{ rows: [{ room: 'Deluxe', rates: [{ colLabel: '01/04/2027 - 30/09/2027', amount: 950000, period: { periods: [{ from: '2027-04-01', to: '2027-09-30' }] } }] }] }]
      },
      {
        id: 'p-open-2027',
        title: 'PROMOTION 2027 | Thị trường chung',
        kind: 'promo',
        bookingPeriod: 'Nay - 31/12/2027',
        prices: [{
          preHeaderRows: ['Áp dụng cho tất cả thị trường, Ngoại trừ CIS-POLAND-RUS & KOREAN & CHINA MAINLAND'],
          rows: [
            { room: 'Blocked Room', rates: [{ colLabel: '01/01/2027 - 31/12/2027', amount: 820000, period: { periods: [{ from: '2027-01-01', to: '2027-12-31' }] } }] },
            {
              room: 'Superior',
              rates: [
                { colLabel: 'Từ 2 phòng trở lên (01/01/2027 - 31/05/2027)', amount: 1050000, period: { periods: [{ from: '2027-01-01', to: '2027-05-31' }] } },
                { colLabel: 'Từ 5 phòng hoặc đặt sớm đặt trước 30 ngày', amount: 1180000, period: { periods: [{ from: '2027-01-01', to: '2027-05-31' }] } },
                { colLabel: 'THẤP ĐIỂM Đặt sớm 30 ngày', amount: 1100000, period: { periods: [{ from: '2027-01-01', to: '2027-05-31' }] } },
                { colLabel: 'EB30 (01/01/2027 - 31/05/2027)', amount: 1120000, period: { periods: [{ from: '2027-01-01', to: '2027-05-31' }] } },
                { colLabel: 'Dưới 5 phòng/đêm (01/01/2027 - 31/05/2027)', amount: 1290000, period: { periods: [{ from: '2027-01-01', to: '2027-05-31' }] } }
              ]
            }
          ]
        }]
      }
    ]
  };

  const res = Pricing.resolveEffectiveFromPriceForCard(mixedHotel, TODAY);
  assert.equal(res.status, 'ACTIVE');
  assert.equal(res.price, 1290000, 'Must skip expired, stop-sale, inbound CIS, unverified 2027, minRooms>=2, EB30, and pick valid FIT rate 1.290k');
  assert.equal(res.needsBookingWindowVerification, true, 'Must flag unverified future 2027 program');
  assert.equal(res.unverifiedFutureCandidate?.price, 950000);

  // StayPricingEngine04 parity: excludes min_rooms=2, EB30, book_start > today, unverified booking period, and 100% STOP_SALE
  const resM04 = M04.pickModel04CardFromPrice({
    booking_period: 'Tùy chương trình',
    programs: [
      { program_id: 'P-OPEN', market: 'DOM', segment: 'FIT', book_start: '2026-12-01', book_end: '2027-12-31' },
      { program_id: 'P-FUTURE-BOOK', market: 'DOM', segment: 'FIT', book_start: '2027-01-15', book_end: '2027-12-31' },
      { program_id: 'P-UNV', market: 'DOM', segment: 'FIT', booking_window_unverified: true }
    ],
    records: [
      { rule_id: 'R-MIN2R', program_id: 'P-OPEN', block_type: 'ROOM_PRICE', room_id: 'SUP', room_name: 'Superior', stay_from: '2027-01-01', stay_to: '2027-05-31', market: 'DOM', segment: 'FIT', min_rooms: 2, charge_mode: 'BASE', charge_unit: 'ROOM_NIGHT', price_basis: 'CTV', amount: 1050000 },
      { rule_id: 'R-EB', program_id: 'P-OPEN', block_type: 'ROOM_PRICE', room_id: 'SUP', room_name: 'Superior', display_name: 'Đặt sớm 30 ngày', stay_from: '2027-01-01', stay_to: '2027-05-31', market: 'DOM', segment: 'FIT', charge_mode: 'BASE', charge_unit: 'ROOM_NIGHT', price_basis: 'CTV', amount: 1100000 },
      { rule_id: 'R-FUTB', program_id: 'P-FUTURE-BOOK', block_type: 'ROOM_PRICE', room_id: 'SUP', room_name: 'Superior', stay_from: '2027-02-01', stay_to: '2027-05-31', market: 'DOM', segment: 'FIT', charge_mode: 'BASE', charge_unit: 'ROOM_NIGHT', price_basis: 'CTV', amount: 990000 },
      { rule_id: 'R-UNV', program_id: 'P-UNV', block_type: 'ROOM_PRICE', room_id: 'SUP', room_name: 'Superior', stay_from: '2027-04-01', stay_to: '2027-09-30', market: 'DOM', segment: 'FIT', charge_mode: 'BASE', charge_unit: 'ROOM_NIGHT', price_basis: 'CTV', amount: 950000 },
      { rule_id: 'R-OK', program_id: 'P-OPEN', block_type: 'ROOM_PRICE', room_id: 'SUP', room_name: 'Superior', stay_from: '2027-01-01', stay_to: '2027-05-31', market: 'DOM', segment: 'FIT', charge_mode: 'BASE', charge_unit: 'ROOM_NIGHT', price_basis: 'CTV', amount: 1290000 }
    ]
  }, { asOfDate: TODAY });
  assert.equal(resM04.status, 'PRICED');
  assert.equal(resM04.amountVnd, 1290000);
  assert.equal(resM04.needsBookingWindowVerification, true);
});

test('M12 [3/5]: Quy tắc Min đêm [12.1] Phương án A + hiển thị nhãn "Tối thiểu X đêm" sạch trên BenchmarkHub.js', async () => {
  await loadModules();
  const TODAY = '2026-12-28';

  // Case A: Hotel has BOTH minNights=2 (cheaper 1.500k) and minNights<=1 (1.900k) -> MUST prefer minNights<=1 (1.900k, NO min label)
  const mixedMinNights = {
    id: 'm12-mixed-mn',
    effectiveRateWindows: [
      { f: '2027-01-01', t: '2027-03-31', b: '2027-03-31', p: 1500000, k: 'promo', mn: 2 },
      { f: '2027-04-01', t: '2027-10-31', b: '2027-10-31', p: 1900000, k: 'contract', mn: 0 }
    ]
  };
  const rMixed = Pricing.resolveEffectiveFromPriceForCard(mixedMinNights, TODAY);
  assert.equal(rMixed.status, 'ACTIVE');
  assert.equal(rMixed.price, 1900000);
  assert.equal(rMixed.fromPriceMinNights, null);
  assert.equal(rMixed.minNightsLabel, '');
  assert.equal(Hub.formatCardMinNightsLabel(rMixed), '');

  // Case B: 100% valid open rates require Min >= 2 đêm -> pick lowest + return "Tối thiểu X đêm"
  const allMinNights = {
    id: 'm12-all-mn',
    hotelName: 'Resort Min Stay Test',
    effectiveRateWindows: [
      { f: '2026-12-24', t: '2027-01-05', b: '2027-01-05', p: 4800000, k: 'contract', mn: 3 },
      { f: '2027-01-10', t: '2027-03-31', b: '2027-03-31', p: 3200000, k: 'contract', mn: 2 }
    ]
  };
  const rAllMin = Pricing.resolveEffectiveFromPriceForCard(allMinNights, TODAY);
  assert.equal(rAllMin.status, 'ACTIVE');
  assert.equal(rAllMin.price, 3200000);
  assert.equal(rAllMin.fromPriceMinNights, 2);
  assert.equal(rAllMin.minNightsLabel, 'Tối thiểu 2 đêm');

  // BenchmarkHub.computeUnifiedCardPrice & formatCardMinNightsLabel parity
  const rHubMin = Hub.computeUnifiedCardPrice(allMinNights, TODAY, { skipMemo: true });
  assert.equal(rHubMin.status, 'ACTIVE');
  assert.equal(rHubMin.price, 3200000);
  assert.equal(rHubMin.fromPriceMinNights, 2);
  assert.equal(Hub.formatCardMinNightsLabel(rHubMin), 'Tối thiểu 2 đêm');

  // StayPricingEngine04: partial date-scoped MIN_STAY does NOT force minNights>=2; full-coverage MIN_STAY DOES force it
  const m04PartialMin = M04.pickModel04CardFromPrice({
    programs: [{ program_id: 'P1', market: 'DOM', segment: 'FIT', book_end: '2027-05-03' }],
    records: [
      { rule_id: 'R-APR', program_id: 'P1', block_type: 'ROOM_PRICE', room_id: 'V1', room_name: 'Villa', stay_from: '2027-04-01', stay_to: '2027-04-29', market: 'DOM', segment: 'FIT', charge_mode: 'BASE', charge_unit: 'VILLA_NIGHT', price_basis: 'CTV', amount: 6700000 },
      { rule_id: 'RST-29', program_id: 'P1', block_type: 'RESTRICTION', restriction_type: 'MIN_STAY', room_scope: 'ALL', stay_from: '2027-04-29', stay_to: '2027-05-03', min_nights: 2 }
    ]
  }, { asOfDate: TODAY });
  assert.equal(m04PartialMin.amountVnd, 6700000);
  assert.equal(m04PartialMin.fromPriceMinNights, null, '01-28/04 has 0 min nights -> must NOT force Min 2');
  assert.equal(m04PartialMin.minNightsLabel, '');

  const m04FullMin = M04.pickModel04CardFromPrice({
    programs: [{ program_id: 'P1', market: 'DOM', segment: 'FIT', book_end: '2026-12-31' }],
    records: [
      { rule_id: 'R-PEAK', program_id: 'P1', block_type: 'ROOM_PRICE', room_id: 'S1', room_name: 'Suite', stay_from: '2026-12-24', stay_to: '2026-12-31', market: 'DOM', segment: 'FIT', charge_mode: 'BASE', charge_unit: 'ROOM_NIGHT', price_basis: 'CTV', amount: 9500000 },
      { rule_id: 'RST-ALL', program_id: 'P1', block_type: 'RESTRICTION', restriction_type: 'MIN_STAY', room_scope: 'ALL', stay_from: '2026-12-24', stay_to: '2027-01-06', min_nights: 3 }
    ]
  }, { asOfDate: TODAY });
  assert.equal(m04FullMin.status, 'PRICED');
  assert.equal(m04FullMin.amountVnd, 9500000);
  assert.equal(m04FullMin.fromPriceMinNights, 3);
  assert.equal(m04FullMin.minNightsLabel, 'Tối thiểu 3 đêm');
  assert.match(m04FullMin.displayPrice, /Tối thiểu 3 đêm/);

  // DOM check on BenchmarkHub left card rendering of .tt-lc-min-nights
  const hubSrc = fs.readFileSync(path.join(ROOT, 'src', 'views', 'BenchmarkHub.js'), 'utf8');
  assert.match(hubSrc, /tt-lc-min-nights/, 'BenchmarkHub.js must render .tt-lc-min-nights badge on left card when minNights >= 2');
  assert.match(hubSrc, /data-tt-min-nights/, 'BenchmarkHub.js must expose data-tt-min-nights attribute');
  assert.match(hubSrc, /formatCardMinNightsLabel/, 'BenchmarkHub.js must format minNightsLabel consistently across card, detail header, voucher & favorites');
});

test('M12 [4/5]: Kiểm chứng thực tế trên snapshot thật 37/37 tab File Chuẩn cho 8 ca trọng điểm & các ca biên (28/12 & 29/12/2026)', async () => {
  await loadModules();
  const snapPath = 'C:\\Users\\DANGPC\\.gemini\\antigravity\\brain\\02a8b3dc-1077-46bd-93ef-5de34749e38c\\scratch\\sheet_37_snapshots.json';
  if (!fs.existsSync(snapPath)) return;

  const snap = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
  const tabs = Object.values(snap.tabs || {});
  assert.equal(tabs.length, 37);

  const byGid = (gid, opts) => {
    const tab = tabs.find((x) => String(x.gid) === String(gid));
    assert.ok(tab, `Missing tab gid=${gid} in snapshot`);
    return projectSnapshotTab(tab, opts);
  };

  for (const TODAY of ['2026-12-28', '2026-12-29']) {
    // 1. Wyndham Grand PQ (gid 704709667): C33 = 1.807.000đ (01/04-31/10/2027, 0 min nights; excludes CIS/Chinese & Min 2 peak)
    const wyndham = Pricing.resolveEffectiveFromPriceForCard(byGid('704709667'), TODAY);
    assert.equal(wyndham.status, 'ACTIVE');
    assert.equal(wyndham.price, 1807000);
    assert.equal(wyndham.fromPriceMinNights, null);
    assert.equal(wyndham.selectedMeta?.sourceCell, 'C33');

    // 2. Radisson Blu PQ (gid 959729455): C14 = 2.430.000đ (not 4.190.000đ peak)
    const radPq = Pricing.resolveEffectiveFromPriceForCard(byGid('959729455'), TODAY);
    assert.equal(radPq.status, 'ACTIVE');
    assert.equal(radPq.price, 2430000);
    assert.equal(radPq.fromPriceMinNights, null);
    assert.equal(radPq.selectedMeta?.sourceCell, 'C14');

    // 3. Dusit HN (gid 1535094410): E14 = 2.800.000đ (Low 01/05-30/09/2027, 0 min nights)
    const dusit = Pricing.resolveEffectiveFromPriceForCard(byGid('1535094410'), TODAY);
    assert.equal(dusit.status, 'ACTIVE');
    assert.equal(dusit.price, 2800000);
    assert.equal(dusit.fromPriceMinNights, null);
    assert.equal(dusit.selectedMeta?.sourceCell, 'E14');

    // 4. An Lâm NVB (gid 1657766877): G13 = 6.700.000đ (01-29/04/2027, 0 min nights on 01-28/04)
    const anLam = Pricing.resolveEffectiveFromPriceForCard(byGid('1657766877'), TODAY);
    assert.equal(anLam.status, 'ACTIVE');
    assert.equal(anLam.price, 6700000);
    assert.equal(anLam.fromPriceMinNights, null);
    assert.equal(anLam.selectedMeta?.sourceCell, 'G13');

    // 5. Alibu NT (gid 832749674): C14 = 3.740.000đ (0 min nights)
    const alibu = Pricing.resolveEffectiveFromPriceForCard(byGid('832749674'), TODAY);
    assert.equal(alibu.status, 'ACTIVE');
    assert.equal(alibu.price, 3740000);
    assert.equal(alibu.fromPriceMinNights, null);
    assert.equal(alibu.selectedMeta?.sourceCell, 'C14');

    // 6. Premier Residences PQ (gid 795695692): D52 = 2.530.000đ (01/04-31/10/2027, 0 min nights)
    const premier = Pricing.resolveEffectiveFromPriceForCard(byGid('795695692'), TODAY);
    assert.equal(premier.status, 'ACTIVE');
    assert.equal(premier.price, 2530000);
    assert.equal(premier.fromPriceMinNights, null);
    assert.equal(premier.selectedMeta?.sourceCell, 'D52');

    // 7. Hải An Riverfront ĐN (gid 537069082): C49 = 1.240.000đ (excludes D49 = 1.180.000đ >=5 rooms / EB30)
    const haian = Pricing.resolveEffectiveFromPriceForCard(byGid('537069082'), TODAY);
    assert.equal(haian.status, 'ACTIVE');
    assert.equal(haian.price, 1240000);
    assert.equal(haian.fromPriceMinNights, null);
    assert.equal(haian.selectedMeta?.sourceCell, 'C49');

    // 8. Regent PQ (gid 1546808459): PA1 confirmed-open HĐ 2026 = 18.170.000đ + Tối thiểu X đêm + warning for HĐ 2027 (13.870.000đ)
    const regentPa1 = Pricing.resolveEffectiveFromPriceForCard(byGid('1546808459'), TODAY);
    assert.equal(regentPa1.status, 'ACTIVE');
    assert.equal(regentPa1.price, 18170000);
    assert.ok(regentPa1.fromPriceMinNights >= 3, `Regent HĐ 2026 peak must carry minNights >= 3 (got ${regentPa1.fromPriceMinNights})`);
    assert.match(regentPa1.minNightsLabel, /^Tối thiểu \d+ đêm$/);
    assert.equal(regentPa1.needsBookingWindowVerification, true);
    assert.equal(regentPa1.unverifiedFutureCandidate?.price, 13870000);

    // Regent PA2 (when SP confirms HĐ 2027 is open for booking) -> 13.870.000đ, 0 min nights
    const regentPa2 = Pricing.resolveEffectiveFromPriceForCard(byGid('1546808459', { clearBookingPeriod: true }), TODAY);
    assert.equal(regentPa2.status, 'ACTIVE');
    assert.equal(regentPa2.price, 13870000);
    assert.equal(regentPa2.fromPriceMinNights, null);

    // Bonus empirical checks from the 37 tabs:
    // - Radisson Blu Cam Ranh (4033136): B6 = Đến hết 23/12/2026 -> EXPIRED
    assert.equal(Pricing.resolveEffectiveFromPriceForCard(byGid('4033136'), TODAY).status, 'EXPIRED');
    // - Odin Hotel (1477032688): C40 = 850.000đ (excludes E40 = 800k Đặt sớm 30 ngày)
    assert.equal(Pricing.resolveEffectiveFromPriceForCard(byGid('1477032688'), TODAY).price, 850000);
    // - Adora Art (1706187618): F14 = 1.550.000đ (excludes E14 = 1.450k GIT >= 6 rooms)
    assert.equal(Pricing.resolveEffectiveFromPriceForCard(byGid('1706187618'), TODAY).price, 1550000);
  }
});

test('M12 [5/5]: Bảo chứng 0 hardcode số tiền từng khách sạn, 0 Unicode Emoji & 0 External CDN trên cả 4 file sở hữu', () => {
  const ownedSources = [
    path.join(ROOT, 'src', 'PricingEngine.js'),
    path.join(ROOT, 'src', 'StayPricingEngine04.js'),
    path.join(ROOT, 'src', 'Parser.js'),
    path.join(ROOT, 'src', 'FirestoreCatalog.js'),
    path.join(ROOT, 'functions', 'api', 'catalog-edge.js'),
    path.join(ROOT, 'src', 'views', 'BenchmarkHub.js')
  ];
  const forbiddenHardcodedPrices = [
    '1807000', '2430000', '2800000', '6700000', '3740000',
    '2530000', '1240000', '13870000', '18170000', '1180000'
  ];
  const emojiRx = /\p{Extended_Pictographic}/u;
  const cdnRx = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com/i;

  for (const fp of ownedSources) {
    const src = fs.readFileSync(fp, 'utf8');
    const rel = path.relative(ROOT, fp);
    assert.equal(emojiRx.test(src), false, `${rel} must contain 0 Unicode Emoji`);
    assert.equal(cdnRx.test(src), false, `${rel} must contain 0 External CDN links`);
    for (const num of forbiddenHardcodedPrices) {
      assert.equal(
        new RegExp(`\\b${num}\\b`).test(src),
        false,
        `${rel} must NOT hardcode hotel price ${num}`
      );
    }
  }
});

test('M12 [6/7]: E2E catalog-edge normalizeIndexItemsWithEffectiveWindows -> PricingEngine.resolveEffectiveFromPriceForCard bảo toàn metadata & Phương án A', async () => {
  await loadModules();
  const Edge = await import(pathToFileURL(path.join(ROOT, 'functions', 'api', 'catalog-edge.js')).href);
  const FC = await import(pathToFileURL(path.join(ROOT, 'src', 'FirestoreCatalog.js')).href);
  const TODAY = '2026-12-29';

  // Repro 1 từ Verifier QA Round 1:
  // [1.500k mn:2, 1.900k mn:0, 1.100k lead:30, 900k bf:2027-01-01]
  // catalog-edge.js KHÔNG được xóa mn/lead/bf/seg/mr/cond/bookingWindowUnverified, và phải trả 1.900.000đ ACTIVE (không tụt về 900k hay 1.500k!)
  const mixedHotel = {
    id: 'e2e-mixed-meta',
    name: 'Test Mixed Meta Hotel',
    effectiveRateWindows: [
      { f: '2027-01-01', t: '2027-12-31', p: 1500000, k: 'contract', mn: 2, seg: 'FIT', lead: 0 },
      { f: '2027-04-01', t: '2027-10-31', p: 1900000, k: 'contract', seg: 'FIT', lead: 0 },
      { f: '2027-04-01', t: '2027-10-31', p: 1100000, k: 'promo', seg: 'FIT', lead: 30, cond: 'Đặt trước ≥30 ngày' },
      { f: '2027-04-01', t: '2027-10-31', bf: '2027-01-01', p: 900000, k: 'promo', seg: 'FIT', lead: 0 }
    ]
  };
  const [normMixed] = Edge.normalizeIndexItemsWithEffectiveWindows([mixedHotel], TODAY);
  assert.equal(normMixed.minPrice, 1900000, 'catalog-edge must pick 1.900k (FIT open-sale mn<=1)');
  assert.equal(normMixed.effectiveRateWindows.find((w) => w.p === 1500000)?.mn, 2, 'mn:2 preserved');
  assert.equal(normMixed.effectiveRateWindows.find((w) => w.p === 1100000)?.lead, 30, 'lead:30 preserved');
  assert.equal(normMixed.effectiveRateWindows.find((w) => w.p === 900000)?.bf, '2027-01-01', 'bf preserved');
  const cardMixed = Pricing.resolveEffectiveFromPriceForCard(normMixed, TODAY);
  assert.equal(cardMixed.status, 'ACTIVE');
  assert.equal(cardMixed.price, 1900000);
  assert.equal(cardMixed.minNightsLabel, '');
  assert.equal(cardMixed.needsBookingWindowVerification, true, 'future bf:2027-01-01 surfaced for sales warning');

  // Repro 2 từ Verifier QA Round 1: Regent-like [18.170k mn:5] + unverified future [13.870k bookingWindowUnverified:true]
  const regentLike = {
    id: 'e2e-regent-like',
    name: 'Test Regent Like',
    effectiveRateWindows: [
      { f: '2026-12-24', t: '2026-12-31', p: 18170000, k: 'contract', mn: 5, seg: 'FIT', lead: 0 },
      { f: '2027-04-01', t: '2027-10-31', p: 13870000, k: 'contract', bookingWindowUnverified: true, seg: 'FIT', lead: 0 }
    ]
  };
  const [normRegent] = Edge.normalizeIndexItemsWithEffectiveWindows([regentLike], TODAY);
  assert.equal(normRegent.minPrice, 18170000);
  assert.equal(normRegent.fromPriceMinNights, 5);
  assert.equal(normRegent.minNightsLabel, 'Tối thiểu 5 đêm');
  assert.equal(normRegent.effectiveRateWindows.find((w) => w.p === 13870000)?.bookingWindowUnverified, true);
  const cardRegent = Pricing.resolveEffectiveFromPriceForCard(normRegent, TODAY);
  assert.equal(cardRegent.status, 'ACTIVE');
  assert.equal(cardRegent.price, 18170000);
  assert.equal(cardRegent.fromPriceMinNights, 5);
  assert.equal(cardRegent.minNightsLabel, 'Tối thiểu 5 đêm');
  assert.equal(cardRegent.needsBookingWindowVerification, true);

  // Repro 3: Radisson-like future low-season 2.430k vs peak 4.190k (bỏ khóa w.f <= today)
  const radissonLike = {
    id: 'e2e-radisson-like',
    name: 'Test Radisson Like',
    effectiveRateWindows: [
      { f: '2026-12-23', t: '2027-01-04', p: 4190000, k: 'contract' },
      { f: '2027-01-05', t: '2027-03-31', p: 2430000, k: 'contract' }
    ]
  };
  const [normRad] = Edge.normalizeIndexItemsWithEffectiveWindows([radissonLike], TODAY);
  assert.equal(normRad.minPrice, 2430000, 'catalog-edge must not lock w.f <= today');
  const cardRad = Pricing.resolveEffectiveFromPriceForCard(normRad, TODAY);
  assert.equal(cardRad.status, 'ACTIVE');
  assert.equal(cardRad.price, 2430000);

  // Repro 4: FirestoreCatalog.buildCompactEffectiveRateWindows preserves mr, mn, bookingWindowUnverified & non-eviction
  const fcWins = FC.buildCompactEffectiveRateWindows({
    bookingPeriod: 'Tùy chương trình',
    programs: [
      {
        title: 'HĐ 2026-2027 Nội địa',
        kind: 'contract',
        prices: [{
          rows: [{
            room: 'Deluxe',
            rates: [
              { amount: 1500000, colLabel: 'Cao điểm 01/01/2027-31/12/2027', stayNightsRule: { minNights: 2 }, period: { periods: [{ from: '2027-01-01', to: '2027-12-31' }] } },
              { amount: 1900000, colLabel: 'Thấp điểm 20/12/2026-31/10/2027', period: { periods: [{ from: '2026-12-20', to: '2027-10-31' }] } },
              { amount: 1200000, colLabel: 'Thị trường tiếng Trung 2027', period: { periods: [{ from: '2027-01-01', to: '2027-12-31' }] } },
              { amount: 1100000, colLabel: 'Từ 3 phòng', minRooms: 3, period: { periods: [{ from: '2027-01-01', to: '2027-12-31' }] } }
            ]
          }]
        }]
      },
      {
        title: 'HĐ 2027 Tương lai chưa rõ mở đặt',
        kind: 'contract',
        prices: [{
          rows: [{
            room: 'Deluxe',
            rates: [{ amount: 1300000, colLabel: '01/04/2027-31/10/2027', period: { periods: [{ from: '2027-04-01', to: '2027-10-31' }] } }]
          }]
        }]
      }
    ]
  }, TODAY);
  const [normFc] = Edge.normalizeIndexItemsWithEffectiveWindows([{ id: 'fc-e2e', effectiveRateWindows: fcWins }], TODAY);
  const cardFc = Pricing.resolveEffectiveFromPriceForCard(normFc, TODAY);
  assert.equal(cardFc.status, 'ACTIVE');
  assert.equal(cardFc.price, 1900000, 'FirestoreCatalog -> Edge -> Card picks verified open-sale mn<=1 (1.900k)');
  assert.equal(cardFc.minNightsLabel, '');
  assert.equal(cardFc.needsBookingWindowVerification, true, 'purely-future 2027 program flagged unverified');
});

test('M12 [7/7]: GAS MergedCode.gs VM (CTVSync.priceWindowsOf & minPriceOf) không để mn>=2 nuốt mn<=1, chặn stopSale/Inbound & khớp 8/8 KS trọng điểm', async () => {
  await loadModules();
  const vm = require('node:vm');
  const Edge = await import(pathToFileURL(path.join(ROOT, 'functions', 'api', 'catalog-edge.js')).href);
  const FC = await import(pathToFileURL(path.join(ROOT, 'src', 'FirestoreCatalog.js')).href);
  const gasPath = path.join(ROOT, '_work', 'RC6', 'SOURCE-PRIVATE', 'gas', 'MergedCode.gs');
  if (!fs.existsSync(gasPath)) return; // private folder not present in public CI checkout

  const code = fs.readFileSync(gasPath, 'utf8');
  const sandbox = { console, Date, Math, JSON, RegExp, Object, Array, String, Number, Boolean, Map, Set, Error, parseInt, parseFloat, isFinite, isNaN };
  vm.createContext(sandbox);
  const { CTVSync } = vm.runInContext(`${code}\n;({ CTVSync });`, sandbox);
  const TODAY = '2026-12-29';

  // Repro 1 từ Verifier QA Round 1: [1.500k mn:2 (2027-01-01..2027-12-31), 1.900k mn:0 (2027-04-01..2027-10-31)]
  // + stopSale rate (800k) + Inbound Tiếng Trung / Hàn Quốc / Ấn Độ (900k) + Domestic ngoại trừ Trung Quốc (1.900k)
  const syntheticHotel = {
    bookingPeriod: 'Nay - 31/12/2027',
    programs: [
      {
        title: 'HĐ 2027 Nội địa (ngoại trừ Trung Quốc, Hàn Quốc)',
        kind: 'contract',
        prices: [{
          rows: [{
            room: 'Deluxe',
            rates: [
              { amount: 1500000, colLabel: '01/01/2027 - 31/12/2027 Tối thiểu 2 đêm', stayNightsRule: { minNights: 2 }, period: { periods: [{ from: '2027-01-01', to: '2027-12-31' }] } },
              { amount: 1900000, colLabel: '01/04/2027 - 31/10/2027', period: { periods: [{ from: '2027-04-01', to: '2027-10-31' }] } },
              { amount: 800000, colLabel: '01/04/2027 - 31/10/2027', stopSale: true, period: { periods: [{ from: '2027-04-01', to: '2027-10-31' }] } },
              { amount: 850000, colLabel: '01/04/2027 - 31/10/2027', cellStatus: 'STOP_SELL', period: { periods: [{ from: '2027-04-01', to: '2027-10-31' }] } }
            ]
          }]
        }]
      },
      {
        title: 'HĐ 2027 Thị trường tiếng Trung / Hàn Quốc / Ấn Độ',
        kind: 'contract',
        prices: [{
          rows: [{
            room: 'Deluxe',
            rates: [{ amount: 900000, colLabel: '01/04/2027 - 31/10/2027', period: { periods: [{ from: '2027-04-01', to: '2027-10-31' }] } }]
          }]
        }]
      },
      {
        title: 'CT Đã dừng bán 2027',
        kind: 'promo',
        stopSale: true,
        prices: [{
          rows: [{
            room: 'Deluxe',
            rates: [{ amount: 700000, colLabel: '01/04/2027 - 31/10/2027', period: { periods: [{ from: '2027-04-01', to: '2027-10-31' }] } }]
          }]
        }]
      }
    ]
  };
  const pwSyn = CTVSync.priceWindowsOf(syntheticHotel, TODAY);
  assert.ok(pwSyn.some((w) => w.p === 1900000 && !w.mn), '1.900k mn:0 must NOT be evicted by cheaper 1.500k mn:2');
  assert.equal(pwSyn.some((w) => w.p <= 900000), false, 'stopSale/STOP_SELL/Inbound rates must be filtered out');
  assert.equal(CTVSync.minPriceOf(syntheticHotel, TODAY), 1900000, 'CTVSync.minPriceOf must return 1.900k (PA A)');

  // 4-Layer Real Snapshot Parity on all 8 priority hotels (when local snapshot is available)
  const snapPath = 'C:/Users/DANGPC/.gemini/antigravity/brain/02a8b3dc-1077-46bd-93ef-5de34749e38c/scratch/sheet_37_snapshots.json';
  if (fs.existsSync(snapPath)) {
    const snaps = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
    const tabs = Object.values(snaps.tabs || {});
    const expected8 = [
      { gid: '704709667', price: 1807000, mn: '' },
      { gid: '959729455', price: 2430000, mn: '' },
      { gid: '1535094410', price: 2800000, mn: '' },
      { gid: '1657766877', price: 6700000, mn: '' },
      { gid: '832749674', price: 3740000, mn: '' },
      { gid: '795695692', price: 2530000, mn: '' },
      { gid: '537069082', price: 1240000, mn: '' },
      { gid: '1546808459', price: 18170000, mn: 'Tối thiểu 5 đêm' }
    ];
    for (const exp of expected8) {
      const tab = tabs.find((t) => String(t.gid) === exp.gid);
      assert.ok(tab, `Snapshot tab ${exp.gid} must exist`);
      const detail = projectSnapshotTab(tab);
      const pe = Pricing.resolveEffectiveFromPriceForCard(detail, TODAY);
      const pw = CTVSync.priceWindowsOf(detail, TODAY);
      const gasMin = CTVSync.minPriceOf(detail, TODAY);
      const [normGas] = Edge.normalizeIndexItemsWithEffectiveWindows([{ id: exp.gid, name: tab.title, effectiveRateWindows: pw, minPrice: gasMin }], TODAY);
      const cardGas = Pricing.resolveEffectiveFromPriceForCard(normGas, TODAY);
      const fcWin = FC.buildCompactEffectiveRateWindows(detail, TODAY);
      const [normFc] = Edge.normalizeIndexItemsWithEffectiveWindows([{ id: exp.gid, name: tab.title, effectiveRateWindows: fcWin }], TODAY);
      const cardFc = Pricing.resolveEffectiveFromPriceForCard(normFc, TODAY);

      assert.equal(pe.price, exp.price, `${tab.title} PricingEngine price`);
      assert.equal(gasMin, exp.price, `${tab.title} GAS minPriceOf`);
      assert.equal(normGas.minPrice, exp.price, `${tab.title} GAS->Edge minPrice`);
      assert.equal(cardGas.price, exp.price, `${tab.title} GAS->Edge->Card price`);
      assert.equal(cardGas.minNightsLabel, exp.mn, `${tab.title} GAS->Edge->Card minNightsLabel`);
      assert.equal(cardFc.price, exp.price, `${tab.title} FC->Edge->Card price`);
      assert.equal(cardFc.minNightsLabel, exp.mn, `${tab.title} FC->Edge->Card minNightsLabel`);
    }
  }
});
