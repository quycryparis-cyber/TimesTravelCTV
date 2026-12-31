'use strict';
const { resolveWork: __pWork } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const vm = require('node:vm');

function makeGasSandbox(extra = {}) {
  return {
    console,
    Date,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    RegExp,
    Error,
    Utilities: {
      Charset: { UTF_8: 'UTF-8' },
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      computeDigest(_alg, val) {
        return [...crypto.createHash('sha256').update(String(val), 'utf8').digest()];
      },
      computeHmacSha256Signature(val, sec) {
        return [...crypto.createHmac('sha256', String(sec)).update(String(val), 'utf8').digest()];
      },
      formatDate(d) {
        return new Date(d.getTime() + 7 * 3600000).toISOString().slice(0, 10);
      }
    },
    Session: { getScriptTimeZone: () => 'Asia/Ho_Chi_Minh' },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (k === 'CTV_SECRET' ? '0123456789abcdef0123456789abcdef' : '')
      })
    },
    Logger: { log: () => {} },
    ...extra
  };
}
const toPlain = (v) => JSON.parse(JSON.stringify(v));

function loadMergedGasContext() {
  const mergedPath = __pWork('RC6', 'SOURCE-PRIVATE', 'gas', 'MergedCode.gs');
  const src = fs.readFileSync(mergedPath, 'utf8');
  const ctx = vm.createContext(makeGasSandbox());
  new vm.Script(src, { filename: 'MergedCode.gs' }).runInContext(ctx);
  return {
    name: 'MergedCode.gs',
    TimesSheet: vm.runInContext('TimesSheet', ctx),
    CTVSync: vm.runInContext('CTVSync', ctx),
    runUniversalSelfCheck_: vm.runInContext('runUniversalSelfCheck_', ctx)
  };
}

function loadStandaloneGasContext() {
  const parserPath = __pWork('RC6', 'SOURCE-PRIVATE', 'gas', 'Parser.gs');
  const syncPath = __pWork('RC6', 'SOURCE-PRIVATE', 'gas', 'SyncEngine.gs');
  const ctx = vm.createContext(makeGasSandbox({
    CTV: {
      hash: (v, d) => crypto.createHmac('sha256', '0123456789abcdef0123456789abcdef').update(d + ':' + v).digest('hex'),
      digest: (v) => crypto.createHash('sha256').update(String(v)).digest('hex'),
      props: () => ({ getProperty: () => '' }),
      key: (_cfg, s) => s
    }
  }));
  new vm.Script(fs.readFileSync(parserPath, 'utf8'), { filename: 'Parser.gs' }).runInContext(ctx);
  new vm.Script(fs.readFileSync(syncPath, 'utf8'), { filename: 'SyncEngine.gs' }).runInContext(ctx);
  return {
    name: 'Parser.gs+SyncEngine.gs',
    TimesSheet: vm.runInContext('TimesSheet', ctx),
    CTVSync: vm.runInContext('CTVSync', ctx)
  };
}

function makeCell(text = '', extra = {}) {
  return {
    text: String(text ?? ''),
    number: typeof extra.number === 'number' ? extra.number : null,
    links: extra.links || [],
    bold: Boolean(extra.bold),
    italic: Boolean(extra.italic),
    fontSize: extra.fontSize || 10,
    fontFamily: extra.fontFamily || null,
    background: extra.background || null,
    fg: extra.fg || null,
    align: extra.align || null,
    valign: extra.valign || null,
    wrapStrategy: extra.wrapStrategy || '',
    borders: extra.borders || 0,
    validation: extra.validation
  };
}

function makeRow(vals, minCols = 6) {
  const row = [];
  for (let i = 0; i < Math.max(minCols, vals.length); i++) {
    const v = vals[i];
    if (v && typeof v === 'object' && 'text' in v) row.push(makeCell(v.text, v));
    else row.push(makeCell(v ?? ''));
  }
  return row;
}

function makeHotelPrelude(hotelName, stayPeriod = '01/01/2027 - 31/12/2027', minCols = 6) {
  return [
    makeRow(['', hotelName, '', '', 'Trạng thái duyệt', makeCell('Đã duyệt', { validation: ['Đang sửa', 'Đã duyệt'] })], minCols),
    makeRow(['GIÁ CTV TIMES TRAVEL', '★★★★★ | 5 SAO'], minCols),
    makeRow(['← DANH MỤC KHÁCH SẠN', 'Địa chỉ: 100 Võ Nguyên Giáp, Đà Nẵng'], minCols),
    makeRow(['Hotline', '0236 399 9999'], minCols),
    makeRow(['Website', 'Website: https://example-resort.vn'], minCols),
    makeRow(['Thời gian đặt', '01/11/2026 - 31/12/2027'], minCols),
    makeRow(['Thời gian lưu trú', stayPeriod], minCols),
    makeRow(['Ngày cập nhật', '31/12/2026'], minCols),
    makeRow(['Người phụ trách', 'Sales'], minCols),
    makeRow(['Đối tượng áp dụng', 'Tất cả thị trường - FIT'], minCols)
  ];
}

const HOLIDAY_DATES_2027_LIST = '01/01; 05–09/02; 30/04–01/05; 29/05, 05/06, 12/06, 19/06, 26/06, 10/07; 24–25/12; 31/12/2027';
const EXPECTED_11_HOLIDAY_SPANS_2027 = [
  '2027-01-01..2027-01-01',
  '2027-02-05..2027-02-09',
  '2027-04-30..2027-05-01',
  '2027-05-29..2027-05-29',
  '2027-06-05..2027-06-05',
  '2027-06-12..2027-06-12',
  '2027-06-19..2027-06-19',
  '2027-06-26..2027-06-26',
  '2027-07-10..2027-07-10',
  '2027-12-24..2027-12-25',
  '2027-12-31..2027-12-31'
];

// ============================================================================
// G-01: Zero-Legacy Grep Gate, vm.Script Syntax, Security Red Gates & Self-Check
// ============================================================================
test('G-01: Zero-Legacy Grep = 0 hits across Parser.gs, SyncEngine.gs, MergedCode.gs + syntax clean + runUniversalSelfCheck_() + 5 security gates', () => {
  const files = ['Parser.gs', 'SyncEngine.gs', 'MergedCode.gs'];
  const banned = [
    ['isPremier', /\bisPremier\b/],
    ['isShilla', /\bisShilla\b/],
    ['isGarrya', /\bisGarrya\b/],
    ['isAngDha', /\bisAngDha\b/],
    ['PREMIER RESIDENCES PHU QUOC', /PREMIER RESIDENCES PHU QUOC/],
    ['SHILLA MONOGRAM', /SHILLA MONOGRAM/],
    ['GARRYA', /GARRYA/],
    ['^(?:ANGSANA|DHAWA)', /\^\(\?:ANGSANA\|DHAWA\)/],
    ['QUYEN LOI MONOGRAM LOUNGE', /QUYEN LOI MONOGRAM LOUNGE/],
    ['QUYEN LOI MONOGRAM VILLA', /QUYEN LOI MONOGRAM VILLA/],
    ['Monogram Villa', /Monogram Villa/],
    ['E59', /\bE59\b/],
    ['Shilla whitelist', /roomTier\s*===\s*'Deluxe'\s*&&\s*x\.requirement\.minNights\s*===\s*2/],
    ['Angsana hardcoded 2027 title', /Hợp đồng 2027 — Angsana Hồ Tràm/],
    ['Dhawa hardcoded 2027 title', /Hợp đồng 2027 — Dhawa Hồ Tràm/],
    ['PRINCE|SEL DE MER', /PRINCE\|SEL DE MER/],
    ['All 98 benefits lines', /All 98 benefits lines/],
    ['runAcceptanceTests', /\brunAcceptanceTests\b/]
  ];

  const hits = [];
  for (const f of files) {
    const p = __pWork('RC6', 'SOURCE-PRIVATE', 'gas', f);
    const src = fs.readFileSync(p, 'utf8');
    new vm.Script(src, { filename: f });
    src.split(/\r?\n/).forEach((line, idx) => {
      for (const [label, re] of banned) {
        if (re.test(line)) hits.push(`${f}:${idx + 1} [${label}] ${line.trim()}`);
      }
      if (line.includes('876259639') && !line.includes('PRIORITY_GIDS_V660')) {
        hits.push(`${f}:${idx + 1} [gid 876259639] ${line.trim()}`);
      }
    });
  }
  assert.deepEqual(hits, [], 'Zero-Tolerance Legacy Grep must have 0 hits');

  const merged = loadMergedGasContext();
  const standalone = loadStandaloneGasContext();
  const selfRes = toPlain(merged.runUniversalSelfCheck_());
  assert.equal(selfRes.ok, true);
  assert.equal(selfRes.schemaVersion, 670);

  // Security red gates intact on both MergedCode.gs and standalone
  for (const env of [merged, standalone]) {
    assert.equal(env.CTVSync.isPrivateMirrorText_('Giá NET 1.500.000'), true);
    assert.equal(env.CTVSync.isPrivateMirrorText_('Wholesales rate 2027'), true);
    assert.equal(env.CTVSync.isPrivateMirrorText_('Hoa hồng 12%'), true);
    assert.equal(env.CTVSync.isPrivateMirrorText_('Ghi chú nội bộ chứng từ'), true);
    assert.equal(env.CTVSync.isPrivateMirrorText_('Mật khẩu & số tài khoản 123456'), true);
    assert.equal(env.CTVSync.isPrivateMirrorText_('BẢNG GIÁ KHÁCH SẠN — WHOLESALES TACTICAL OFFER 2027'), false);
    assert.equal(env.CTVSync.safe('Giá NETT đại lý 1.200.000'), '');
  }
});

// ============================================================================
// G-02: 6 Universal Replacement Rules (0 hardcoded hotel names / gids)
// ============================================================================
test('G-02: Universal multi-zone split, universal inclusion requirements sanitizer, CONFLICT_END_YEAR, SALES_AMOUNT_REQUIRED, GALA_REQUIRED (2028), CHILD_BF_CONFLICT & Intra-Row PRICE_OUTLIER_REVIEW (0 false positives on Villa 4PN)', () => {
  const merged = loadMergedGasContext();
  const standalone = loadStandaloneGasContext();

  const rows = [
    ...makeHotelPrelude('ALPHA COAST RESORT 5*', '01/01/2028 - 31/12/2028', 6),
    // Zone 1 (arbitrary name, 0 legacy hotel keywords)
    makeRow([makeCell('KHU BIỂN — HỢP ĐỒNG 2028', { bold: true, background: '#114B3C', fg: '#ffffff' })]),
    makeRow([makeCell('HẠNG PHÒNG', { bold: true }), makeCell('SỐ KHÁCH', { bold: true }), makeCell('01/01–31/03/2028', { bold: true }), makeCell('01/04–30/06/2028', { bold: true }), makeCell('01/07–30/09/2028', { bold: true }), makeCell('01/10–31/12/2028', { bold: true })]),
    // Row with real intra-row outlier (250.000 vs median 3.500.000)
    makeRow(['Deluxe Ocean', '2 NL', makeCell('3.500.000', { number: 3500000 }), makeCell('3.500.000', { number: 3500000 }), makeCell('3.600.000', { number: 3600000 }), makeCell('250.000', { number: 250000 })]),
    // Luxury Villa 4PN row (25M..30M) -> MUST NOT trigger false positive against Deluxe!
    makeRow(['Villa 4PN Beachfront', '8 NL', makeCell('25.000.000', { number: 25000000 }), makeCell('26.000.000', { number: 26000000 }), makeCell('28.000.000', { number: 28000000 }), makeCell('30.000.000', { number: 30000000 })]),
    makeRow([makeCell('GIÁ BAO GỒM', { bold: true })]),
    makeRow(['• Miễn phí bữa sáng cho trẻ dưới 12 tuổi đi cùng bố mẹ.']),
    makeRow(['• Quyền lợi Club Lounge áp dụng từ hạng Executive Suite trở lên.']),
    makeRow(['• Voucher F&B 500.000đ cho hạng Deluxe trở lên lưu trú từ 2 đêm.']),
    makeRow([makeCell('CHÍNH SÁCH TRẺ EM', { bold: true })]),
    makeRow(['ĐỐI TƯỢNG', 'KHOẢN PHỤ THU', 'ĐƠN GIÁ', 'ĐƠN VỊ', 'GHI CHÚ']),
    makeRow(['Trẻ từ 6 - dưới 12 tuổi', 'Phụ thu ăn sáng ngủ chung', makeCell('450.000', { number: 450000 }), 'trẻ/đêm', 'Bắt buộc']),
    makeRow([makeCell('PHỤ THU', { bold: true })]),
    makeRow(['• Phụ thu sự kiện 15/12/2028 - 10/12/2028: 500.000đ']),
    makeRow(['• Phụ thu cao điểm: [SALES XÁC NHẬN GIÁ BÁN]']),
    makeRow(['• Bữa tối Gala bắt buộc đêm 24/12 và 31/12: 2.500.000đ/NL']),
    makeRow([]),
    // Zone 2 (arbitrary name)
    makeRow([makeCell('KHU VƯỜN — HỢP ĐỒNG 2028', { bold: true, background: '#114B3C', fg: '#ffffff' })]),
    makeRow([makeCell('HẠNG PHÒNG', { bold: true }), makeCell('SỐ KHÁCH', { bold: true }), makeCell('01/01–31/03/2028', { bold: true }), makeCell('01/04–30/06/2028', { bold: true }), makeCell('01/07–30/09/2028', { bold: true }), makeCell('01/10–31/12/2028', { bold: true })]),
    makeRow(['Garden Superior', '2 NL', makeCell('2.500.000', { number: 2500000 }), makeCell('2.600.000', { number: 2600000 }), makeCell('2.700.000', { number: 2700000 }), makeCell('2.800.000', { number: 2800000 })]),
    makeRow(['Garden Pool Villa 4PN', '8 NL', makeCell('25.000.000', { number: 25000000 }), makeCell('26.000.000', { number: 26000000 }), makeCell('27.000.000', { number: 27000000 }), makeCell('28.000.000', { number: 28000000 })])
  ];

  const fixture = { gid: 77001, title: 'ĐN_ALPHA COAST RESORT 5*', hidden: false, rows, merges: [] };
  const pubs = [];
  for (const env of [merged, standalone]) {
    const parsedRaw = env.TimesSheet.parse(fixture);
    const parsed = toPlain(parsedRaw);
    assert.equal(parsed.programs.length, 2, `${env.name}: must split into 2 programs`);
    assert.equal(parsed.programs[0].label, 'KHU BIỂN — HỢP ĐỒNG 2028');
    assert.equal(parsed.programs[1].label, 'KHU VƯỜN — HỢP ĐỒNG 2028');

    const p0Locks = parsed.programs[0].pricingLocks;
    assert.ok(p0Locks.some((l) => l.code === 'CONFLICT_END_YEAR'), `${env.name}: CONFLICT_END_YEAR`);
    assert.ok(p0Locks.some((l) => l.code === 'SALES_AMOUNT_REQUIRED'), `${env.name}: SALES_AMOUNT_REQUIRED`);
    const galaLock = p0Locks.find((l) => l.code === 'GALA_REQUIRED');
    assert.ok(galaLock, `${env.name}: GALA_REQUIRED`);
    assert.deepEqual(galaLock.dates.sort(), ['2028-12-24', '2028-12-31'], `${env.name}: GALA_REQUIRED dates extracted dynamically for 2028`);
    assert.ok(p0Locks.some((l) => l.code === 'CHILD_BF_CONFLICT'), `${env.name}: CHILD_BF_CONFLICT`);

    const outlierLocksP0 = p0Locks.filter((l) => l.code === 'PRICE_OUTLIER_REVIEW');
    assert.equal(outlierLocksP0.length, 1, `${env.name}: must flag ONLY the 250.000 intra-row outlier`);
    assert.equal(outlierLocksP0[0].amount, 250000);
    assert.equal(outlierLocksP0[0].blocking, false);

    // Program 2 has Deluxe 2.5M and Villa 4PN 25M (10x across rows) -> 0 false-positive PRICE_OUTLIER_REVIEW!
    const outlierLocksP1 = parsed.programs[1].pricingLocks.filter((l) => l.code === 'PRICE_OUTLIER_REVIEW');
    assert.deepEqual(outlierLocksP1, [], `${env.name}: Villa 4PN vs Deluxe must produce 0 PRICE_OUTLIER_REVIEW false positives`);

    const pub = toPlain(env.CTVSync.publicModel(parsedRaw, 77001, null, { skipDriveExtraction: true }));
    assert.equal(pub.syncSchemaVersion, 670);
    assert.equal(pub.programs[0].title, 'KHU BIỂN — HỢP ĐỒNG 2028');
    assert.equal(pub.programs[1].title, 'KHU VƯỜN — HỢP ĐỒNG 2028');
    const loungeInc = pub.programs[0].includes.find((x) => /Club Lounge/i.test(x.text));
    const voucherInc = pub.programs[0].includes.find((x) => /Voucher F&B/i.test(x.text));
    assert.deepEqual(loungeInc.requirement, { roomTier: 'Executive Suite', roomTierMode: 'at_least' });
    assert.deepEqual(voucherInc.requirement, { roomTier: 'Deluxe', minNights: 2, roomTierMode: 'at_least' });
    pubs.push(pub);
  }
  assert.deepEqual(pubs[0], pubs[1], 'MergedCode.gs and Parser.gs+SyncEngine.gs must have 100% parity on G-02');
});

// ============================================================================
// G-03: Position-Ordered Token Stream for dates() (Ảnh 1 & FM-2 Counterexamples)
// ============================================================================
test('G-03: Position-Ordered Token Stream resolves Ảnh 1 (11 spans 2027), FM-2 2-year string (0 dates in 2028), multi-segment Tactical/Contract, reverse cross-year, and forward rollover', () => {
  const merged = loadMergedGasContext();
  const standalone = loadStandaloneGasContext();

  for (const env of [merged, standalone]) {
    // 1. Ảnh 1: 11 holiday spans in 2027
    const hol = toPlain(env.TimesSheet.dates(HOLIDAY_DATES_2027_LIST, null));
    assert.deepEqual(hol.map((x) => `${x.from}..${x.to}`).sort(), EXPECTED_11_HOLIDAY_SPANS_2027, `${env.name}: Ảnh 1`);

    // 2. FM-2 Counterexample 1: 2 years in 1 cell -> ZERO dates pushed into 2028!
    const fm2a = toPlain(env.TimesSheet.dates('01/01; 05-09/02; 24-25/12/2026; 31/12/2027', null));
    assert.deepEqual(fm2a.map((x) => `${x.from}..${x.to}`), [
      '2026-01-01..2026-01-01',
      '2026-02-05..2026-02-09',
      '2026-12-24..2026-12-25',
      '2027-12-31..2027-12-31'
    ], `${env.name}: FM-2 Counterexample 1`);
    assert.equal(fm2a.some((x) => x.from.startsWith('2028-') || x.to.startsWith('2028-')), false);

    // 3. FM-2 Counterexample 2: labeled multi-segment
    const fm2b = toPlain(env.TimesSheet.dates('Tactical 2027: 01/11–31/12/2026; Hợp đồng 2027: 01/01–31/12/2027', null));
    assert.deepEqual(fm2b.map((x) => `${x.from}..${x.to}`), [
      '2026-11-01..2026-12-31',
      '2027-01-01..2027-12-31'
    ], `${env.name}: FM-2 Counterexample 2`);

    // 4. Reverse cross-year: "24–25/12; 01/01/2027"
    const revCross = toPlain(env.TimesSheet.dates('24–25/12; 01/01/2027', null));
    assert.deepEqual(revCross.map((x) => `${x.from}..${x.to}`), [
      '2026-12-24..2026-12-25',
      '2027-01-01..2027-01-01'
    ], `${env.name}: Reverse cross-year`);

    // 5. Forward rollover across lines preserved
    const fwd = toPlain(env.TimesSheet.structuredPeriod([
      '01/12 - 22/12/2026\n08 tháng 01 đến 05 tháng 02\n01 tháng 06 đến 31 tháng 08'
    ], null, null));
    assert.deepEqual(fwd.periods.map((x) => `${x.from}..${x.to}`), [
      '2026-12-01..2026-12-22',
      '2027-01-08..2027-02-05',
      '2027-06-01..2027-08-31'
    ], `${env.name}: Forward rollover`);
  }
});

// ============================================================================
// G-04: Table-Level Shared Date Inheritance 3 Tiers (Ảnh 2 & FM-3 Guard)
// ============================================================================
test('G-04: 3-Tier Shared Date Inheritance fixes Ảnh 2 Row 30 (without E29:E30 merge), Tier 3 table_shared, and blocks 5/5 FM-3 negative controls', () => {
  const merged = loadMergedGasContext();
  const standalone = loadStandaloneGasContext();

  const rows = [
    ...makeHotelPrelude('BETA BEACH HOTEL 5*', '01/01/2027 - 31/12/2027', 6),
    makeRow([makeCell('BẢNG GIÁ KHÁCH SẠN — TACTICAL OFFER 2027', { bold: true })]),
    makeRow([makeCell('HẠNG PHÒNG', { bold: true }), makeCell('SỐ KHÁCH', { bold: true }), makeCell('01/01–31/12/2027', { bold: true })]),
    makeRow(['Premier Suite', '2 NL', makeCell('2.450.000', { number: 2450000 })]),
    makeRow([makeCell('BẢNG GIÁ PHỤ THU — TACTICAL OFFER 2027', { bold: true })]),
    makeRow(['ĐỐI TƯỢNG', 'KHOẢN PHỤ THU', 'ĐƠN GIÁ (VND)', 'ĐƠN VỊ', 'CHÍNH SÁCH / NGÀY ÁP DỤNG']),
    // Row 16 (1-indexed): A16:A17 merged ONLY (NO E16:E17 merge!)
    makeRow(['Phụ thu Lễ tết, cao điểm', 'Premier Suite', makeCell('450.000', { number: 450000 }), 'phòng/đêm', `${HOLIDAY_DATES_2027_LIST}. Tối thiểu 2 đêm`]),
    makeRow(['', 'Family Suite & Grand Suite', makeCell('650.000', { number: 650000 }), 'phòng/đêm', 'Áp dụng cho DIFF, tối thiểu 2 đêm']),
    // Tier 3 eligible room row with separate Col A (no merge)
    makeRow(['Phụ thu Cao điểm', 'Presidential Suite', makeCell('1.200.000', { number: 1200000 }), 'phòng/đêm', 'Áp dụng Lễ/Tết']),
    // 5 FM-3 negative controls that MUST NEVER inherit holiday dates
    makeRow(['Phụ thu nhận phòng sớm (Trước 12:00)', 'Tất cả hạng phòng', makeCell('500.000', { number: 500000 }), 'phòng', 'Tùy tình trạng phòng']),
    makeRow(['Phụ thu nâng hạng phòng', 'Ocean View Upgrade', makeCell('600.000', { number: 600000 }), 'phòng/đêm', 'Tùy chọn']),
    makeRow(['Phụ thu thú cưng', 'Pet fee', makeCell('800.000', { number: 800000 }), 'phòng/đêm', 'Liên hệ trước']),
    makeRow(['Phụ thu cuối tuần T6-T7', 'Tất cả hạng phòng', makeCell('300.000', { number: 300000 }), 'phòng/đêm', 'Thứ 6 và Thứ 7 hàng tuần']),
    makeRow(['Phụ thu pháo hoa DIFF (Chưa công bố)', 'Tất cả hạng phòng', 'Liên hệ Sales', 'phòng/đêm', 'Chưa công bố, thông báo sau'])
  ];

  const fixture = { gid: 77002, title: 'ĐN_BETA BEACH HOTEL 5*', hidden: false, rows, merges: ['A16:A17'] };
  const pubs = [];
  for (const env of [merged, standalone]) {
    const parsedRaw = env.TimesSheet.parse(fixture);
    const pub = toPlain(env.CTVSync.publicModel(parsedRaw, 77002, null, { skipDriveExtraction: true }));
    const ss = pub.programs[0].structuredSurcharges;
    assert.ok(Array.isArray(ss) && ss.length === 8, `${env.name}: expected 8 structured surcharges`);

    const rPremier = ss.find((x) => /Premier Suite/i.test(x.item || ''));
    const rFamily = ss.find((x) => /Family Suite & Grand Suite/i.test(x.item || ''));
    const rPres = ss.find((x) => /Presidential Suite/i.test(x.item || ''));

    assert.equal(rPremier.dateSource, 'row');
    assert.equal(rPremier.dates.length, 11);

    // Ảnh 2 Row 30: Tier 2 group_shared + preserves minNights=2 and DIFF note + reflected in surcharges[] text!
    assert.equal(rFamily.dateSource, 'group_shared');
    assert.deepEqual(rFamily.dates.map((d) => `${d.f}..${d.t}`).sort(), EXPECTED_11_HOLIDAY_SPANS_2027);
    assert.equal(rFamily.minNights, 2);
    assert.match(rFamily.note, /DIFF/i);
    const textSurFamily = pub.programs[0].surcharges.find((x) => /Family Suite & Grand Suite/i.test(x.text));
    assert.match(textSurFamily.text, /31\/12\/2027/, `${env.name}: inherited dates must also be appended to legacy surcharges[] text`);
    assert.match(textSurFamily.text, /DIFF/i);

    // Tier 3 table_shared
    assert.equal(rPres.dateSource, 'table_shared');
    assert.equal(rPres.dates.length, 11);

    // FM-3: 0/5 blocked rows may inherit holiday dates!
    const blockedTargets = [
      /nhận phòng sớm/i,
      /nâng hạng phòng/i,
      /thú cưng/i,
      /cuối tuần/i,
      /Chưa công bố/i
    ];
    for (const rx of blockedTargets) {
      const entry = ss.find((x) => rx.test(x.target || ''));
      assert.ok(entry, `${env.name}: expected entry matching ${rx}`);
      assert.equal(entry.dates, undefined, `${env.name}: ${entry.target} MUST NOT inherit holiday dates`);
      assert.equal(entry.dateSource, undefined);
    }
    pubs.push(pub);
  }
  assert.deepEqual(pubs[0], pubs[1], 'MergedCode.gs and Parser.gs+SyncEngine.gs must have 100% parity on G-04');
});

// ============================================================================
// G-05: parseAgeBandSpec_() Universal Age & Height Parser + Negative Unit Guard
// ============================================================================
test('G-05: parseAgeBandSpec_() handles all Vietnamese/English/math/height formats, Negative Unit Guard, and AGE_BAND_OVERLAP_REVIEW', () => {
  const merged = loadMergedGasContext();
  const standalone = loadStandaloneGasContext();

  for (const env of [merged, standalone]) {
    const fn = env.TimesSheet.parseAgeBandSpec_;
    const check = (txt, opts, exp) => {
      const got = toPlain(fn(txt, opts));
      for (const [k, v] of Object.entries(exp)) {
        assert.equal(got?.[k], v, `${env.name}: "${txt}" field ${k} expected ${v}, got ${got?.[k]}`);
      }
    };
    check('< 6', { inAgeContext: true }, { minAge: 0, maxAge: 5, maxInclusive: false, rawMaxAge: 6 });
    check('<= 6', { inAgeContext: true }, { minAge: 0, maxAge: 6, maxInclusive: true });
    check('≤ 5', { inAgeContext: true }, { minAge: 0, maxAge: 5, maxInclusive: true });
    check('0-5.99', { inAgeContext: true }, { minAge: 0, maxAge: 5, maxInclusive: true, rawMaxAge: 5.99 });
    check('Trẻ 6–dưới 12 tuổi', {}, { kind: 'child', minAge: 6, maxAge: 11, maxInclusive: false, rawMaxAge: 12 });
    check('6 - <12', { inAgeContext: true }, { minAge: 6, maxAge: 11, maxInclusive: false, rawMaxAge: 12 });
    check('6 <= tuổi < 12', {}, { minAge: 6, maxAge: 11, minInclusive: true, maxInclusive: false, rawMaxAge: 12 });
    check('>= 12', { inAgeContext: true }, { kind: 'adult', minAge: 12, minInclusive: true });
    check('≥ 12 tuổi', {}, { kind: 'adult', minAge: 12, minInclusive: true });
    check('> 11 tuổi', {}, { kind: 'adult', minAge: 12, minInclusive: false });
    check('12+', { inAgeContext: true }, { kind: 'adult', minAge: 12, minInclusive: true });
    check('< 1m', {}, { kind: 'height_band', minHeightCm: 0, maxHeightCm: 99, maxInclusive: false });
    check('1m - 1m4', {}, { kind: 'height_band', minHeightCm: 100, maxHeightCm: 140 });
    check('100cm - 140cm', {}, { kind: 'height_band', minHeightCm: 100, maxHeightCm: 140 });
    check('>= 1m4', {}, { kind: 'height_band', minHeightCm: 140, minInclusive: true });

    // Negative Unit Guard (inAgeContext: false) -> MUST return null
    for (const neg of ['<= 500.000đ', '< 5 phòng', '>= 2 đêm', '>= 14 ngày', '<= 10%']) {
      assert.equal(fn(neg, { inAgeContext: false }), null, `${env.name}: Negative Unit Guard must reject "${neg}"`);
    }

    // Overlapping boundary <= 6 and 6-11 -> preserves 0..6 and 6..11 + attaches AGE_BAND_OVERLAP_REVIEW
    const ovRows = [
      ...makeHotelPrelude('GAMMA RESORT 5*'),
      makeRow([makeCell('HỢP ĐỒNG 2027', { bold: true })]),
      makeRow([makeCell('HẠNG PHÒNG', { bold: true }), makeCell('01/01–31/12/2027', { bold: true })]),
      makeRow(['Deluxe', makeCell('2.000.000', { number: 2000000 })]),
      makeRow([makeCell('CHÍNH SÁCH TRẺ EM', { bold: true })]),
      makeRow(['ĐỐI TƯỢNG', 'KHOẢN PHỤ THU', 'ĐƠN GIÁ', 'ĐƠN VỊ']),
      makeRow(['Trẻ <= 6 tuổi', 'Ngủ chung', 'Miễn phí', 'trẻ/đêm']),
      makeRow(['Trẻ 6-11 tuổi', 'Ngủ chung kèm ăn sáng', makeCell('350.000', { number: 350000 }), 'trẻ/đêm'])
    ];
    const parsedOv = toPlain(env.TimesSheet.parse({ gid: 77003, title: 'ĐN_GAMMA RESORT 5*', hidden: false, rows: ovRows, merges: [] }));
    const sc = parsedOv.programs[0].structuredChildren;
    assert.equal(sc[0].ageBand.maxAge, 6);
    assert.equal(sc[1].ageBand.minAge, 6);
    assert.equal(sc[1].ageBand.maxAge, 11);
    const ovLock = parsedOv.programs[0].pricingLocks.find((l) => l.code === 'AGE_BAND_OVERLAP_REVIEW');
    assert.ok(ovLock, `${env.name}: must emit AGE_BAND_OVERLAP_REVIEW`);
    assert.equal(ovLock.overlapAge, 6);
  }
});

// ============================================================================
// G-06: parseOccupancySpec_() Universal Occupancy Parser + Sparse v670 Emit
// ============================================================================
test('G-06: parseOccupancySpec_() parses all occupancy formats, HOẶC alternatives, bedrooms, adultsOnly, and emits occupancySpec sparsely', () => {
  const merged = loadMergedGasContext();
  const standalone = loadStandaloneGasContext();

  for (const env of [merged, standalone]) {
    const fn = env.TimesSheet.parseOccupancySpec_;
    assert.deepEqual(toPlain(fn('2 NL')), { standardAdults: 2, maxAdults: 2, maxGuests: 2 });
    assert.equal(env.TimesSheet.isDefaultTwoAdultsSpec_(fn('2 NL')), true);
    assert.deepEqual(toPlain(fn('4 NL')), { standardAdults: 4, maxAdults: 4, maxGuests: 4 });
    assert.deepEqual(toPlain(fn('2A1C')), { standardAdults: 2, maxAdults: 2, maxChildren: 1, maxGuests: 3, includedChildren: [{ count: 1 }] });

    const a2c2 = toPlain(fn('2A + 2C (<12)'));
    assert.equal(a2c2.standardAdults, 2);
    assert.equal(a2c2.maxChildren, 2);
    assert.equal(a2c2.includedChildren[0].ageBand.maxAge, 11);

    const nl2te2u6 = toPlain(fn('2 NL + 2 TE < 6t'));
    assert.equal(nl2te2u6.includedChildren[0].count, 2);
    assert.equal(nl2te2u6.includedChildren[0].ageBand.maxAge, 5);

    const br1 = toPlain(fn('1 PN (2 NL)'));
    assert.equal(br1.bedrooms, 1);
    assert.equal(br1.standardAdults, 2);

    const v3 = toPlain(fn('Villa 3PN — 6 NL + 3 TE'));
    assert.equal(v3.bedrooms, 3);
    assert.equal(v3.standardAdults, 6);
    assert.equal(v3.maxChildren, 3);
    assert.equal(v3.maxGuests, 9);

    const alt1 = toPlain(fn('Tối đa 3 NL hoặc 2 NL + 2 TE'));
    assert.equal(alt1.standardAdults, 2);
    assert.equal(alt1.maxAdults, 3);
    assert.equal(alt1.maxChildren, 2);
    assert.equal(alt1.maxGuests, 4);
    assert.equal(alt1.alternatives.length, 2);
    assert.deepEqual(alt1.alternatives[0], { adults: 3, children: 0, totalGuests: 3 });
    assert.deepEqual(alt1.alternatives[1], { adults: 2, children: 2, totalGuests: 4 });

    const alt2 = toPlain(fn('2 NL + 2 TE hoặc 3 NL + 1 TE'));
    assert.equal(alt2.alternatives.length, 2);
    assert.deepEqual(alt2.alternatives[1], { adults: 3, children: 1, totalGuests: 4 });

    const rng = toPlain(fn('2-3 NL'));
    assert.equal(rng.standardAdults, 2);
    assert.equal(rng.maxAdults, 3);

    const ao = toPlain(fn('Adults only / Không nhận trẻ em'));
    assert.equal(ao.adultsOnly, true);
    assert.equal(ao.maxChildren, 0);

    // Sparse emission in publicModel: omit for "2 NL", emit for "4 NL" & "HOẶC"
    const occRows = [
      ...makeHotelPrelude('DELTA HOTEL 5*'),
      makeRow([makeCell('HỢP ĐỒNG 2027', { bold: true })]),
      makeRow([makeCell('HẠNG PHÒNG', { bold: true }), makeCell('SỐ KHÁCH', { bold: true }), makeCell('01/01–31/12/2027', { bold: true })]),
      makeRow(['Deluxe', '2 NL', makeCell('2.000.000', { number: 2000000 })]),
      makeRow(['Family Suite', '4 NL', makeCell('5.000.000', { number: 5000000 })]),
      makeRow(['Premier', 'Tối đa 3 NL hoặc 2 NL + 2 TE', makeCell('3.200.000', { number: 3200000 })])
    ];
    const pub = toPlain(env.CTVSync.publicModel(env.TimesSheet.parse({ gid: 77004, title: 'ĐN_DELTA HOTEL 5*', hidden: false, rows: occRows, merges: [] }), 77004, null, { skipDriveExtraction: true }));
    const pRows = pub.programs[0].prices[0].rows;
    assert.equal(pRows[0].occupancy, '2 NL');
    assert.equal(pRows[0].occupancySpec, undefined, `${env.name}: default 2 NL must omit occupancySpec`);
    assert.equal(pRows[1].occupancy, '4 NL');
    assert.equal(pRows[1].occupancySpec.standardAdults, 4);
    assert.equal(pRows[2].occupancy, 'Tối đa 3 NL hoặc 2 NL + 2 TE');
    assert.equal(pRows[2].occupancySpec.alternatives.length, 2);
  }
});

// ============================================================================
// G-07: 4-Orientation Matrix (A/B/C/D) + Ảnh 5 BẢNG GIÁ BỮA ĂN + Dual-Pointer
// ============================================================================
test('G-07: Orientation D (Ảnh 5 3x3=9 meals + vertical merge + Dual-Pointer), Orientation B (transposed Giáng sinh & Năm mới m=1 + Villa unit), and 3 boundary cases', () => {
  const merged = loadMergedGasContext();
  const standalone = loadStandaloneGasContext();

  // Fixture 1: Room program + Ảnh 5 BẢNG GIÁ BỮA ĂN BỔ SUNG (Orientation D) + Dual-Pointer return
  const mealRows = [
    ...makeHotelPrelude('EPSILON WELLNESS RESORT 5*', '01/01/2027 - 31/12/2027', 6),
    makeRow([makeCell('BẢNG GIÁ KHÁCH SẠN — TACTICAL OFFER 2027', { bold: true, background: '#114B3C', fg: '#ffffff' })]),
    makeRow([makeCell('HẠNG PHÒNG', { bold: true }), makeCell('SỐ KHÁCH', { bold: true }), makeCell('01/01–31/12/2027', { bold: true })]),
    makeRow(['One Bedroom Pool Villa', '2 NL', makeCell('8.500.000', { number: 8500000 })]),
    makeRow([]),
    makeRow([makeCell('BẢNG GIÁ BỮA ĂN BỔ SUNG', { bold: true, background: '#FEF3C7' })]),
    makeRow([
      makeCell('Loại bữa ăn', { bold: true }),
      makeCell('Chi tiết', { bold: true }),
      makeCell('Từ 12 tuổi', { bold: true }),
      makeCell('Từ 6 - dưới 12 tuổi', { bold: true }),
      makeCell('Trẻ em dưới 6 tuổi', { bold: true })
    ]),
    // Rows 17..19 (1-indexed): E17:E19 vertically merged textPolicy!
    makeRow(['Half Board', 'Bữa sáng + 1 bữa chính', makeCell('950.000', { number: 950000 }), makeCell('475.000', { number: 475000 }), 'Giá áp dụng theo thực đơn trẻ em tại nhà hàng']),
    makeRow(['Full Board', 'Bữa sáng + trưa + tối', makeCell('1.750.000', { number: 1750000 }), makeCell('875.000', { number: 875000 }), '']),
    makeRow(['Full Board Plant – Based', 'Thực đơn thực dưỡng 3 bữa', makeCell('1.550.000', { number: 1550000 }), makeCell('775.000', { number: 775000 }), '']),
    // Dual-Pointer: meal-context line stays on addon_service
    makeRow(['Bao gồm: nước lọc và trà/cà phê trong bữa ăn']),
    // Dual-Pointer: room-level section headings return to lastRoomProgram!
    makeRow([makeCell('ĐIỀU KIỆN ÁP DỤNG', { bold: true })]),
    makeRow(['• Thanh toán 100% trước ngày nhận phòng 14 ngày.']),
    makeRow([makeCell('GIÁ BAO GỒM — TACTICAL OFFER', { bold: true })]),
    makeRow(['• Miễn phí 80 phút trị liệu spa mỗi đêm cho mỗi khách.'])
  ];
  const mealFixture = { gid: 77005, title: 'ĐN_EPSILON WELLNESS RESORT 5*', hidden: false, rows: mealRows, merges: ['E17:E19'] };

  // Fixture 2: Orientation B (Transposed: Col A = Periods incl. "Giáng sinh & Năm mới", Col B = Deluxe Ocean, Col C = Pool Villa 2PN)
  const transRows = [
    ...makeHotelPrelude('ZETA TRANSPOSED RESORT 5*', '01/04/2027 - 01/01/2028', 6),
    makeRow([makeCell('BẢNG GIÁ KHÁCH SẠN — HỢP ĐỒNG 2027', { bold: true, background: '#114B3C', fg: '#ffffff' })]),
    makeRow([
      makeCell('Giai đoạn', { bold: true, background: '#0F3D3E', fg: '#ffffff' }),
      makeCell('Deluxe Ocean', { bold: true, background: '#0F3D3E', fg: '#ffffff' }),
      makeCell('Pool Villa 2PN', { bold: true, background: '#0F3D3E', fg: '#ffffff' })
    ]),
    makeRow(['Thấp điểm 01/04–31/05/2027', makeCell('2.800.000', { number: 2800000 }), makeCell('9.500.000', { number: 9500000 })]),
    makeRow(['Cao điểm Giáng sinh & Năm mới 24/12–01/01/2028', makeCell('4.200.000', { number: 4200000 }), makeCell('14.000.000', { number: 14000000 })])
  ];
  const transFixture = { gid: 77006, title: 'ĐN_ZETA TRANSPOSED RESORT 5*', hidden: false, rows: transRows, merges: [] };

  const mealPubs = [];
  const transPubs = [];
  for (const env of [merged, standalone]) {
    // --- Orientation D + Dual-Pointer ---
    const parsedMeal = env.TimesSheet.parse(mealFixture);
    const pubMeal = toPlain(env.CTVSync.publicModel(parsedMeal, 77005, null, { skipDriveExtraction: true }));
    assert.equal(pubMeal.programs.length, 2, `${env.name}: room program + addon_service`);
    const roomProg = pubMeal.programs[0];
    const mealProg = pubMeal.programs[1];
    assert.equal(mealProg.kind, 'addon_service');
    assert.equal(mealProg.attachedRoomProgramId, '77005:11');
    assert.equal(mealProg.structuredMeals.length, 9, `${env.name}: Ảnh 5 must unpivot 3x3=9 structuredMeals`);
    const textPolicyMeals = mealProg.structuredMeals.filter((m) => m.textPolicy && /thực đơn trẻ em/i.test(m.textPolicy));
    assert.equal(textPolicyMeals.length, 3, `${env.name}: vertical merge E17:E19 must propagate textPolicy to all 3 meals`);
    assert.equal(mealProg.structuredMeals.filter((m) => Number.isSafeInteger(m.amount)).length, 6);

    // Dual-Pointer routing assertions
    assert.ok(mealProg.includes.some((x) => /nước lọc và trà\/cà phê trong bữa ăn/i.test(x.text)), `${env.name}: meal note stays on addon_service`);
    assert.ok(roomProg.conditions.some((x) => /Thanh toán 100% trước ngày nhận phòng 14 ngày/i.test(x.text)), `${env.name}: ĐIỀU KIỆN ÁP DỤNG returns to lastRoomProgram`);
    assert.ok(roomProg.includes.some((x) => /80 phút trị liệu spa/i.test(x.text)), `${env.name}: GIÁ BAO GỒM returns to lastRoomProgram`);

    // Mirror & minPriceOf guard for Orientation D
    const mirrorTables = pubMeal.sheetMirror.blocks.filter((b) => b.type === 'table');
    assert.equal(mirrorTables.length, 2);
    assert.equal(mirrorTables[0].isRoomRateTable, true);
    assert.equal(mirrorTables[1].isRoomRateTable, false, `${env.name}: Orientation D meal table must have isRoomRateTable=false`);
    assert.equal(mirrorTables[1].rows.some((rw) => rw.some((c) => c && c.m === 1)), false, `${env.name}: Orientation D must have 0 cells with m=1`);
    assert.equal(env.CTVSync.minPriceOf(pubMeal, '2027-01-15'), 8500000, `${env.name}: minPriceOf must NOT leak meal price 475k/950k`);
    mealPubs.push(pubMeal);

    // --- Orientation B ---
    const parsedTrans = env.TimesSheet.parse(transFixture);
    const pubTrans = toPlain(env.CTVSync.publicModel(parsedTrans, 77006, null, { skipDriveExtraction: true }));
    const tTbl = pubTrans.programs[0].prices[0];
    assert.equal(tTbl.tableOrientation, 'B');
    assert.equal(tTbl.rows.length, 2, `${env.name}: Orientation B must transpose into 2 room rows`);
    const rDlx = tTbl.rows.find((r) => /Deluxe Ocean/i.test(r.room));
    const rVil = tTbl.rows.find((r) => /Pool Villa 2PN/i.test(r.room));
    assert.equal(rDlx.rates.length, 2);
    assert.equal(rDlx.rates[0].unit, 'VND/room/night');
    assert.equal(rVil.rates[0].unit, 'VND/villa/night');
    assert.equal(rVil.rates[1].amount, 14000000);

    // Mirror Orientation B: Giáng sinh & Năm mới row STILL gets m=1, Col B = room/night, Col C = villa/night!
    const mTblB = pubTrans.sheetMirror.blocks.find((b) => b.type === 'table');
    assert.equal(mTblB.isRoomRateTable, true);
    assert.equal(mTblB.tableOrientation, 'B');
    const xmasRow = mTblB.rows.find((rw) => /Giáng sinh/i.test(rw[0]?.t || ''));
    assert.ok(xmasRow, `${env.name}: Giáng sinh row must exist in mirror`);
    assert.equal(xmasRow[1].m, 1, `${env.name}: Giáng sinh row Deluxe cell must keep m=1`);
    assert.equal(xmasRow[1].u, 'VND/room/night');
    assert.equal(xmasRow[2].m, 1, `${env.name}: Giáng sinh row Villa cell must keep m=1`);
    assert.equal(xmasRow[2].u, 'VND/villa/night');
    transPubs.push(pubTrans);

    // --- 3 Orientation Boundary Cases ---
    const cls = env.TimesSheet.classifyTableOrientation_;
    // Case 1: Orientation A + 2 surcharge cols at end -> still 'A'
    const boundA = cls([
      [{ text: 'Hạng phòng' }, { text: '01/01-31/03/2027' }, { text: '01/04-30/06/2027' }, { text: '01/07-31/12/2027' }, { text: 'Trẻ em 6-11 tuổi' }, { text: 'Giường phụ >= 12 tuổi' }],
      [{ text: 'Deluxe' }, { text: '2.000.000', number: 2000000 }, { text: '2.200.000', number: 2200000 }, { text: '2.500.000', number: 2500000 }, { text: '300.000', number: 300000 }, { text: '700.000', number: 700000 }]
    ], 1, 'BẢNG GIÁ PHÒNG 2027');
    assert.equal(boundA.orientation, 'A');

    // Case 2: Orientation B with 2 columns -> 'B'
    const boundB = cls([
      [{ text: 'Giai đoạn' }, { text: 'Deluxe Ocean' }],
      [{ text: '01/01-31/05/2027' }, { text: '2.100.000', number: 2100000 }],
      [{ text: '01/06-31/12/2027' }, { text: '2.600.000', number: 2600000 }]
    ], 1, 'BẢNG GIÁ HỢP ĐỒNG 2027');
    assert.equal(boundB.orientation, 'B');

    // Case 3: BẢNG GIÁ DỊCH VỤ without Chi tiết column -> 'D'
    const boundD = cls([
      [{ text: 'Dịch vụ' }, { text: 'Người lớn >= 12 tuổi' }, { text: 'Trẻ em 6-11 tuổi' }],
      [{ text: 'Buffet tối' }, { text: '650.000', number: 650000 }, { text: '325.000', number: 325000 }]
    ], 1, 'BẢNG GIÁ DỊCH VỤ BỔ SUNG');
    assert.equal(boundD.orientation, 'D');
  }
  assert.deepEqual(mealPubs[0], mealPubs[1], 'MergedCode.gs and Parser.gs+SyncEngine.gs parity on Orientation D');
  assert.deepEqual(transPubs[0], transPubs[1], 'MergedCode.gs and Parser.gs+SyncEngine.gs parity on Orientation B');
});

// ============================================================================
// G-08: Byte-Budget Guard 700 KB (716800 bytes)
// ============================================================================
test('G-08: Byte-Budget Guard trims rawFallback when payload exceeds 700 KB while preserving 100% sheetMirror and programs[]', () => {
  const merged = loadMergedGasContext();
  const standalone = loadStandaloneGasContext();

  const longDesc = 'Hướng biển ban công rộng đầy đủ tiện nghi cao cấp tiêu chuẩn 5 sao kèm bể bơi vô cực';
  const rows = [
    ...makeHotelPrelude('OMEGA MEGA RESORT 5*', '01/01/2027 - 31/12/2027', 8),
    makeRow([makeCell('BẢNG GIÁ KHÁCH SẠN — HỢP ĐỒNG 2027', { bold: true })], 8),
    makeRow([
      makeCell('HẠNG PHÒNG', { bold: true }),
      makeCell('SỐ KHÁCH', { bold: true }),
      makeCell('01/01–28/02/2027', { bold: true }),
      makeCell('01/03–30/04/2027', { bold: true }),
      makeCell('01/05–30/06/2027', { bold: true }),
      makeCell('01/07–31/08/2027', { bold: true }),
      makeCell('01/09–31/10/2027', { bold: true }),
      makeCell('01/11–31/12/2027', { bold: true })
    ], 8)
  ];
  // 260 rows with rich cells to push rawFallback + sheetMirror + programs over 700 KB
  for (let i = 1; i <= 260; i++) {
    rows.push(makeRow([
      `Deluxe Suite Wing ${i} - ${longDesc}`,
      '2 NL + 2 TE < 12t',
      makeCell('2.500.000', { number: 2500000 }),
      makeCell('2.600.000', { number: 2600000 }),
      makeCell('2.700.000', { number: 2700000 }),
      makeCell('2.800.000', { number: 2800000 }),
      makeCell('2.900.000', { number: 2900000 }),
      makeCell('3.000.000', { number: 3000000 })
    ], 8));
  }
  const fixture = { gid: 77008, title: 'ĐN_OMEGA MEGA RESORT 5*', hidden: false, rows, merges: [] };

  for (const env of [merged, standalone]) {
    const parsed = env.TimesSheet.parse(fixture);
    const pub = toPlain(env.CTVSync.publicModel(parsed, 77008, null, { skipDriveExtraction: true }));
    const bytes = Buffer.byteLength(JSON.stringify(pub), 'utf8');
    assert.equal(pub.syncSchemaVersion, 670);
    assert.equal(pub.byteBudgetTrimmed, true, `${env.name}: heavy 260-row tab must trigger Byte-Budget Guard`);
    assert.equal(pub.rawFallback.available, false);
    assert.deepEqual(pub.rawFallback.tables, []);
    assert.ok(pub.sheetMirror.blocks.length > 0, `${env.name}: sheetMirror must be preserved 100%`);
    assert.equal(pub.programs[0].prices[0].rows.length, 260, `${env.name}: all 260 room rows in programs[] must be preserved`);
    assert.ok(bytes < 716800, `${env.name}: payload (${bytes} bytes) must stay below 716800 byte soft cap`);
  }
});
