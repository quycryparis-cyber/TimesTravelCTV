'use strict';
const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const vm = require('node:vm');

const { Window } = __pHappyDom();

function withDomWindow(url, fn) {
  const win = new Window({ url });
  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    location: globalThis.location,
    HTMLElement: globalThis.HTMLElement,
    Node: globalThis.Node,
    Event: globalThis.Event,
    CustomEvent: globalThis.CustomEvent,
    localStorage: globalThis.localStorage
  };
  Object.assign(globalThis, {
    window: win,
    document: win.document,
    location: win.location,
    HTMLElement: win.HTMLElement,
    Node: win.Node,
    Event: win.Event,
    CustomEvent: win.CustomEvent,
    localStorage: win.localStorage
  });
  return Promise.resolve()
    .then(() => fn(win))
    .finally(() => {
      Object.assign(globalThis, prev);
      win.close();
    });
}

function loadMergedGasContext() {
  const mergedPath = __pWork('RC6', 'SOURCE-PRIVATE', 'gas', 'MergedCode.gs');
  const src = fs.readFileSync(mergedPath, 'utf8');
  const script = new vm.Script(src, { filename: 'MergedCode.gs' });
  const sandbox = {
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
    Logger: { log: () => {} }
  };
  const ctx = vm.createContext(sandbox);
  script.runInContext(ctx);
  return {
    TimesSheet: vm.runInContext('TimesSheet', ctx),
    CTVSync: vm.runInContext('CTVSync', ctx),
    isApprovedPublicWholesaleHeading_: vm.runInContext('isApprovedPublicWholesaleHeading_', ctx)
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

function makeRow(vals, minCols = 8) {
  const row = [];
  for (let i = 0; i < Math.max(minCols, vals.length); i++) {
    const v = vals[i];
    if (v && typeof v === 'object' && 'text' in v) row.push(makeCell(v.text, v));
    else row.push(makeCell(v ?? ''));
  }
  return row;
}

function buildBaseMau04Rows(hotelTitle, totalRows = 86) {
  const rows = Array.from({ length: totalRows }, () => makeRow([], 8));
  rows[0] = makeRow([hotelTitle, '', '', '', '', '', 'Trạng thái duyệt', makeCell('Đã duyệt', { validation: ['Đang sửa', 'Đã duyệt'] })]);
  rows[1] = makeRow(['★★★★★', '5 sao']);
  rows[2] = makeRow(['← DANH MỤC KHÁCH SẠN', 'Địa chỉ: 02 Lê Lợi, TP Huế']);
  rows[3] = makeRow(['Hotline', '0234 397 5555']);
  rows[4] = makeRow(['Website', 'Website: silkpathhotel.com']);
  rows[5] = makeRow(['Thời gian đặt', '01/01/2026 - 31/12/2026']);
  rows[6] = makeRow(['Thời gian lưu trú', '01/01/2026 - 31/12/2026']);
  rows[7] = makeRow(['Ngày cập nhật', '21/12/2026']);
  rows[8] = makeRow(['Đối tượng áp dụng', 'Khách lẻ FIT']);
  return rows;
}

// ============================================================================
// 1. #11 — Silk Path Huế (rows 74–82) in MergedCode.gs (TimesSheet + CTVSync)
// ============================================================================
test('v6.8.19 #11 [1/6] MergedCode.gs: Silk Path Huế rows 74–82 preserve both early check-in points (row 79 with \\n and Phụ thu keyword), exact order & >240 char note', () => {
  const { TimesSheet, CTVSync } = loadMergedGasContext();
  const rows = buildBaseMau04Rows('SILK PATH GRAND HUE HOTEL & SPA', 86);

  // Program 1 + simple rate table (rows 11-14)
  rows[10] = makeRow([makeCell('CHƯƠNG TRÌNH HỢP ĐỒNG 2026', { bold: true, background: '#114B3C' })]);
  rows[11] = makeRow([makeCell('Hạng phòng', { bold: true }), makeCell('Số khách', { bold: true }), makeCell('01/01/2026 - 31/12/2026', { bold: true })]);
  rows[12] = makeRow(['Deluxe', '2 NL', makeCell('2.150.000', { number: 2150000 })]);

  // Silk Path Huế rows 74–82 (0-indexed 73..81)
  rows[73] = makeRow([makeCell('THÔNG TIN LƯU TRÚ', { bold: true, background: '#E2E8F0' })]);
  rows[74] = makeRow([makeCell('Giờ nhận phòng', { bold: true }), '14:00']);
  rows[75] = makeRow([makeCell('Giờ trả phòng', { bold: true }), '12:00']);
  rows[76] = makeRow(['- Quý khách vui lòng xuất trình CCCD/Hộ chiếu khi làm thủ tục nhận phòng']);
  rows[77] = makeRow(['- Không mang thú cưng vào khu nghỉ dưỡng']);
  // Row 79 (index 78): contains BOTH "Phụ thu" keyword AND internal \n with 2 early check-in points!
  rows[78] = makeRow([
    makeCell('Phụ thu nhận phòng sớm', { bold: true }),
    '- Nhận phòng sớm trước 06:00: phụ thu 100% giá phòng 01 đêm\n- Nhận phòng sớm từ 06:00 - 14:00: phụ thu 50% giá phòng 01 đêm'
  ]);
  // Row 80 (index 79): late check-out
  rows[79] = makeRow([
    makeCell('Phụ thu trả phòng muộn', { bold: true }),
    '- Trả phòng muộn từ 12:00 - 18:00: phụ thu 50% giá phòng 01 đêm\n- Trả phòng muộn sau 18:00: phụ thu 100% giá phòng 01 đêm'
  ]);
  // Rows 81–82 (index 80..81): Lưu ý > 240 chars
  const longNote = 'Lưu ý: Việc nhận phòng sớm hoặc trả phòng muộn hoàn toàn tùy thuộc tình trạng phòng trống thực tế tại thời điểm khách đến làm thủ tục và có thể phát sinh phụ thu theo biểu giá công bố của Silk Path Grand Hue Hotel & Spa trong các giai đoạn cuối tuần và cao điểm lễ tết năm 2026.';
  assert.ok(longNote.length > 240, 'Test fixture note must exceed legacy 240-char safe() cutoff');
  rows[80] = makeRow([longNote]);
  rows[81] = makeRow(['- Miễn phí gửi hành lý tại quầy lễ tân trước giờ nhận phòng và sau giờ trả phòng']);

  const parsed = TimesSheet.parse({
    gid: 74082,
    title: 'HUẾ_SILK PATH 5*',
    hidden: false,
    rows,
    merges: []
  });

  // Verify stayInfo preserves all lines in exact order, including BOTH early check-in points before late check-out
  const stay = parsed.stayInfo;
  const idxCheckIn = stay.findIndex((s) => /14:00/.test(s));
  const idxCheckOut = stay.findIndex((s) => /12:00/.test(s));
  const idxEarly1 = stay.findIndex((s) => /Nhận phòng sớm trước 06:00.*100%/.test(s));
  const idxEarly2 = stay.findIndex((s) => /Nhận phòng sớm từ 06:00 - 14:00.*50%/.test(s));
  const idxLate1 = stay.findIndex((s) => /Trả phòng muộn từ 12:00 - 18:00.*50%/.test(s));
  const idxLate2 = stay.findIndex((s) => /Trả phòng muộn sau 18:00.*100%/.test(s));
  const idxLongNote = stay.findIndex((s) => /Silk Path Grand Hue Hotel/.test(s));
  const idxLuggage = stay.findIndex((s) => /Miễn phí gửi hành lý/.test(s));

  assert.ok(idxCheckIn >= 0, 'Must capture 14:00 check-in');
  assert.ok(idxCheckOut > idxCheckIn, '12:00 check-out must follow 14:00 check-in');
  assert.ok(idxEarly1 > idxCheckOut, 'Early check-in point #1 (row 79) must NOT be dropped by Phụ thu classifier');
  assert.ok(idxEarly2 > idxEarly1, 'Early check-in point #2 (row 79 after \\n) must be split into separate item right after point #1');
  assert.ok(idxLate1 > idxEarly2, 'Late check-out (row 80) must appear AFTER both early check-in points');
  assert.ok(idxLate2 > idxLate1, 'Late check-out point #2 must follow point #1');
  assert.ok(idxLongNote > idxLate2, 'Lưu ý (row 81) must stay in checkin section');
  assert.ok(idxLuggage > idxLongNote, 'Row 82 must stay in checkin section');

  // Verify CTVSync.publicModel keeps full stayInfo without compressing \n or dropping >240-char note
  const pub = CTVSync.publicModel(parsed, 74082, null, { skipDriveExtraction: true });
  assert.ok(pub.stayInfo.some((s) => /14:00/.test(s)));
  assert.ok(pub.stayInfo.some((s) => /12:00/.test(s)));
  assert.ok(pub.stayInfo.some((s) => /Nhận phòng sớm trước 06:00.*100%/.test(s)));
  assert.ok(pub.stayInfo.some((s) => /Nhận phòng sớm từ 06:00 - 14:00.*50%/.test(s)));
  assert.ok(pub.stayInfo.some((s) => /Silk Path Grand Hue Hotel/.test(s)), 'Note > 240 chars must NOT be dropped by CTVSync');

  // Verify sheetMirror preserves THÔNG TIN LƯU TRÚ section and multi-line \n in row 79
  const mirrorBlocks = pub.sheetMirror.blocks;
  const stayHdrIdx = mirrorBlocks.findIndex((b) => b.type === 'section_header' && /THÔNG TIN LƯU TRÚ/i.test(b.text));
  assert.ok(stayHdrIdx >= 0, 'sheetMirror must contain THÔNG TIN LƯU TRÚ section_header');
  const stayTextBlock = mirrorBlocks[stayHdrIdx + 1];
  assert.equal(stayTextBlock?.type, 'text_block', 'Rows 75–82 under THÔNG TIN LƯU TRÚ must remain a text_block (not split into a table)');
  const mirrorJoined = stayTextBlock.lines.map((l) => l.t).join('\n');
  assert.match(mirrorJoined, /14:00/);
  assert.match(mirrorJoined, /12:00/);
  assert.match(mirrorJoined, /Nhận phòng sớm trước 06:00.*100%[^\n]*\n- Nhận phòng sớm từ 06:00 - 14:00.*50%/);
});

test('v6.8.19 #11 [2/6] MergedCode.gs: THÔNG TIN LƯU TRÚ placed outside/before any program (current === null) is still captured into stayInfo', () => {
  const { TimesSheet } = loadMergedGasContext();
  const rows = buildBaseMau04Rows('RESORT PRE-PROGRAM STAY INFO', 25);

  // Put THÔNG TIN LƯU TRÚ BEFORE program 1 (rows 11-14)
  rows[10] = makeRow([makeCell('THÔNG TIN LƯU TRÚ', { bold: true })]);
  rows[11] = makeRow(['Giờ nhận phòng: 14:00']);
  rows[12] = makeRow(['Giờ trả phòng: 12:00']);
  rows[13] = makeRow(['Phụ thu nhận phòng sớm:\n- Trước 06:00: 100%\n- 06:00 - 14:00: 50%']);

  // Program 1 starts at row 16
  rows[15] = makeRow([makeCell('CHƯƠNG TRÌNH HỢP ĐỒNG 2026', { bold: true })]);
  rows[16] = makeRow(['Hạng phòng', 'Số khách', '01/01/2026 - 31/12/2026']);
  rows[17] = makeRow(['Superior', '2 NL', makeCell('1.500.000', { number: 1500000 })]);

  const parsed = TimesSheet.parse({ gid: 74083, title: 'TEST_PRE_STAY', hidden: false, rows, merges: [] });
  assert.ok(parsed.stayInfo.some((s) => /14:00/.test(s)));
  assert.ok(parsed.stayInfo.some((s) => /12:00/.test(s)));
  assert.ok(parsed.stayInfo.some((s) => /Trước 06:00: 100%/.test(s)));
  assert.ok(parsed.stayInfo.some((s) => /06:00 - 14:00: 50%/.test(s)));
});

// ============================================================================
// 2. #11 + v6.11.50 — Frontend BenchmarkHub.js, prompt4.js & sheetMirrorRenderer.js
// ============================================================================
test('v6.8.19 #11 + v6.11.50 [3/6] BenchmarkHub.js & sheetMirrorRenderer.js: omits synthetic "Thông tin lưu trú" in top meta table & fallback outside sheetMirror (375px + 1280px), while keeping normalizeStayInfoItems export & 1:1 sheetMirror', async () => {
  const { normalizeStayInfoItems } = await import(__pUrl('src', 'views', 'BenchmarkHub.js'));
  const { cleanMultiline, renderMirrorTextBlock } = await import(__pUrl('src', 'utils', 'sheetMirrorRenderer.js'));

  // Backward-compatible export check: normalizeStayInfoItems stays exported & cleans bullets / splits \n
  const items = normalizeStayInfoItems([
    '• Giờ nhận phòng: 14:00',
    '- Giờ trả phòng: 12:00',
    '• - Nhận phòng sớm trước 06:00: phụ thu 100%\n- Nhận phòng sớm từ 06:00 - 14:00: phụ thu 50%',
    '+ Trả phòng muộn sau 18:00: phụ thu 100%'
  ]);
  assert.deepEqual(items, [
    'Giờ nhận phòng: 14:00',
    'Giờ trả phòng: 12:00',
    'Nhận phòng sớm trước 06:00: phụ thu 100%',
    'Nhận phòng sớm từ 06:00 - 14:00: phụ thu 50%',
    'Trả phòng muộn sau 18:00: phụ thu 100%'
  ]);

  // cleanMultiline strips per-line leading emoji space cleanly
  assert.equal(
    cleanMultiline('\u{1F4CC} Nhận phòng sớm:\n\u{1F539} Trước 06:00: 100%\n\u{1F539} 06:00 - 14:00: 50%'),
    'Nhận phòng sớm:\nTrước 06:00: 100%\n06:00 - 14:00: 50%'
  );

  // Verify fallback detail flow in assets/prompt4.js no longer renders tt-stayinfo-bar / "Thông tin lưu trú:"
  const prompt4Src = fs.readFileSync(__pRepo('assets', 'prompt4.js'), 'utf8');
  assert.doesNotMatch(prompt4Src, /tt-stayinfo-bar/, 'assets/prompt4.js must not render synthetic tt-stayinfo-bar');
  assert.doesNotMatch(prompt4Src, /Thông tin lưu trú:/, 'assets/prompt4.js must not render synthetic "Thông tin lưu trú:" row');

  // Render full hotel detail on BOTH Mobile (375px) & Desktop (1280px)
  for (const width of [375, 1280]) {
    await withDomWindow('https://ctv.timestravel.vn/', async (win) => {
      win.innerWidth = width;
      const { createBenchmarkHub } = await import(__pUrl('src', 'views', 'BenchmarkHub.js'));
      const host = win.document.createElement('section');
      win.document.body.appendChild(host);

      const silkPathBase = {
        id: 'h-silk-hue',
        hotelName: 'Silk Path Grand Hue Hotel & Spa',
        province: 'Huế',
        area: 'Miền Trung',
        stars: 5,
        address: '02 Lê Lợi, TP Huế',
        hotline: '0234 397 5555',
        website: 'https://silkpathhotel.com',
        bookingPeriod: '01/01/2026 - 31/12/2026',
        stayPeriod: '01/01/2026 - 31/12/2026',
        updatedAt: '2026-12-21',
        targetAudience: 'Khách lẻ FIT',
        // Legacy Firestore stayInfo data MUST NOT synthesize top meta row or bottom fallback block
        stayInfo: [
          'Giờ nhận phòng: 14:00',
          'Giờ trả phòng: 12:00',
          '- Nhận phòng sớm trước 06:00: phụ thu 100% giá phòng\n- Nhận phòng sớm từ 06:00 - 14:00: phụ thu 50% giá phòng',
          '• Trả phòng muộn sau 18:00: phụ thu 100% giá phòng'
        ],
        programs: [{
          title: 'Hợp đồng 2026',
          kind: 'contract',
          prices: [{ rows: [{ room: 'Deluxe', occupancy: '2 NL', rates: [{ amount: 2150000, unit: 'VND/room/night', colLabel: '01/01 - 31/12/2026' }] }] }]
        }]
      };

      const silkPathWithMirror = {
        ...silkPathBase,
        sheetMirror: {
          mv: 2,
          sp: [{}],
          blocks: [
            { type: 'section_header', text: 'THÔNG TIN LƯU TRÚ' },
            {
              type: 'text_block',
              lines: [
                { t: 'Giờ nhận phòng: 14:00' },
                { t: 'Giờ trả phòng: 12:00' },
                { t: 'Phụ thu nhận phòng sớm:\n- Trước 06:00: 100%\n- Từ 06:00 - 14:00: 50%' }
              ]
            }
          ]
        }
      };

      const silkPathNoMirror = {
        ...silkPathBase,
        id: 'h-silk-no-mirror',
        sheetMirror: null
      };

      // Case A: Hotel WITH sheetMirror + legacy full.stayInfo
      const hub = createBenchmarkHub(host, {
        loadDetail: async (id) => (id === 'h-silk-no-mirror' ? silkPathNoMirror : silkPathWithMirror)
      });
      hub.setData({
        hotels: [
          { id: 'h-silk-hue', hotelName: silkPathBase.hotelName, province: 'Huế', area: 'Miền Trung', stars: 5, minPrice: 2150000 },
          { id: 'h-silk-no-mirror', hotelName: 'Silk Path No Mirror', province: 'Huế', area: 'Miền Trung', stars: 5, minPrice: 2150000 }
        ],
        siteContent: { design: {}, deals: [], inventory: [], landtours: [], tickets: [] }
      });
      hub.openHotel('h-silk-hue');
      await new Promise((r) => setTimeout(r, 30));

      const metaTable = host.querySelector('.tt-sheet-meta-table');
      assert.ok(metaTable, `width=${width}: top metadata table must render`);
      const metaHeaders = [...metaTable.querySelectorAll('th')].map((th) => th.textContent.trim());
      assert.deepEqual(metaHeaders, [
        'Địa chỉ',
        'Hotline KS',
        'Website',
        'Thời gian đặt',
        'Thời gian lưu trú',
        'Ngày cập nhật',
        'Đối tượng áp dụng'
      ], `width=${width}: top metadata table must keep all 7 standard fields and NEVER include "Thông tin lưu trú"`);
      assert.equal(metaTable.querySelector('.tt-stay-info-list'), null, `width=${width}: must not render .tt-stay-info-list in .tt-sheet-meta-table`);
      assert.equal(metaTable.querySelector('.tt-stay-info-item'), null, `width=${width}: must not render .tt-stay-info-item in .tt-sheet-meta-table`);
      assert.doesNotMatch(metaTable.textContent, /Thông tin lưu trú/i, `width=${width}: meta table must not contain "Thông tin lưu trú"`);

      // Original 1:1 sheetMirror THÔNG TIN LƯU TRÚ section remains intact below
      const mirrorSec = host.querySelector('.tt-sheet-mirror-wrap');
      assert.ok(mirrorSec, `width=${width}: sheetMirror must still render`);
      assert.match(mirrorSec.textContent, /THÔNG TIN LƯU TRÚ/);
      assert.match(mirrorSec.textContent, /Giờ nhận phòng: 14:00/);
      assert.equal(host.querySelector('.tt-sheet-policies .tt-stay-info-list'), null, `width=${width}: must not render fallback .tt-stay-info-list outside sheetMirror`);

      // Case B: Hotel WITHOUT sheetMirror + legacy full.stayInfo -> ZERO "Thông tin lưu trú" anywhere
      hub.openHotel('h-silk-no-mirror');
      await new Promise((r) => setTimeout(r, 30));

      const metaTableB = host.querySelector('.tt-sheet-meta-table');
      assert.ok(metaTableB, `width=${width} (no mirror): top metadata table must render`);
      const metaHeadersB = [...metaTableB.querySelectorAll('th')].map((th) => th.textContent.trim());
      assert.equal(metaHeadersB.includes('Thông tin lưu trú'), false, `width=${width} (no mirror): must not render "Thông tin lưu trú" row in .tt-sheet-meta-table`);
      assert.equal(host.querySelector('.tt-stay-info-list'), null, `width=${width} (no mirror): must not render fallback .tt-stay-info-list`);
      assert.equal(host.querySelector('.tt-stay-info-item'), null, `width=${width} (no mirror): must not render fallback .tt-stay-info-item`);
      const fallbackBars = [...host.querySelectorAll('.tt-sheet-policies .tt-sheet-sec-bar')].map((el) => el.textContent.trim());
      assert.equal(fallbackBars.some((t) => /THÔNG TIN LƯU TRÚ/i.test(t)), false, `width=${width} (no mirror): must not render fallback THÔNG TIN LƯU TRÚ block outside sheetMirror`);
      assert.doesNotMatch(host.textContent, /Thông tin lưu trú/i, `width=${width} (no mirror): hotel detail without sheetMirror must not synthesize "Thông tin lưu trú"`);

      // Also verify renderMirrorTextBlock preserves \n in mirror block
      const mirrorBox = renderMirrorTextBlock(win.document, silkPathWithMirror.sheetMirror.blocks[1].lines);
      const paras = [...mirrorBox.querySelectorAll('p')];
      assert.equal(paras.length, 3);
      assert.equal(paras[2].textContent, 'Phụ thu nhận phòng sớm:\n- Trước 06:00: 100%\n- Từ 06:00 - 14:00: 50%');
      assert.equal(paras[2].style.whiteSpace, 'pre-wrap');
    });
  }
});

// ============================================================================
// 3. #12 — Angsana Lăng Cô (CHƯƠNG TRÌNH WHOLESALE 2026–2027, A58:H60)
// ============================================================================
test('v6.8.19 #12 [4/6] MergedCode.gs: narrow WHOLESALE whitelist allows approved public headings and hard-blocks NET/nội bộ/giá vốn/chứng từ at all 4 gates', () => {
  const { isApprovedPublicWholesaleHeading_, CTVSync } = loadMergedGasContext();

  const allowed = [
    'CHƯƠNG TRÌNH WHOLESALE 2026–2027',
    'CHƯƠNG TRÌNH WHOLESALE 2026 - 2027',
    'BẢNG GIÁ WHOLESALE 2026–2027',
    'CHƯƠNG TRÌNH GIÁ WHOLESALE 2026–2027',
    'II. CHƯƠNG TRÌNH WHOLESALE 2026–2027'
  ];
  for (const s of allowed) {
    assert.equal(isApprovedPublicWholesaleHeading_(s), true, `Must allow approved heading: ${s}`);
    assert.equal(CTVSync.safe(s, 200), s, `CTVSync.safe must allow approved heading: ${s}`);
    assert.equal(CTVSync.isPrivateMirrorText_(s), false, `isPrivateMirrorText_ must allow approved heading: ${s}`);
  }

  const blocked = [
    'Giá NET wholesale',
    'CHƯƠNG TRÌNH WHOLESALE NET 2026',
    'CHƯƠNG TRÌNH WHOLESALE NETT 2026',
    'Wholesale nội bộ',
    'BẢNG GIÁ WHOLESALE NỘI BỘ 2026',
    'CHƯƠNG TRÌNH WHOLESALE GIÁ VỐN',
    'Giá vốn',
    'Chứng từ',
    'Chứng từ wholesale',
    'CHƯƠNG TRÌNH WHOLESALE HOA HỒNG',
    'BẢNG GIÁ WHOLESALE COMMISSION',
    'Wholesale',
    'Wholesale rate 2026',
    'CHƯƠNG TRÌNH WHOLESALE MẬT KHẨU',
    'CHƯƠNG TRÌNH WHOLESALE SỐ TÀI KHOẢN'
  ];
  for (const s of blocked) {
    assert.equal(isApprovedPublicWholesaleHeading_(s), false, `Must BLOCK: ${s}`);
    assert.equal(CTVSync.safe(s, 200), '', `CTVSync.safe must BLOCK: ${s}`);
    assert.equal(CTVSync.isPrivateMirrorText_(s), true, `isPrivateMirrorText_ must BLOCK: ${s}`);
  }
});

test('v6.8.19 #12 [5/6] MergedCode.gs: Angsana Lăng Cô A58:H60 splits CHƯƠNG TRÌNH WHOLESALE 2026–2027 independently from CHARA in both programs[] and sheetMirror while blocking NET wholesale', () => {
  const { TimesSheet, CTVSync } = loadMergedGasContext();
  const rows = buildBaseMau04Rows('ANGSANA LĂNG CÔ', 70);

  // Program 1: CHARA (rows 11–14)
  rows[10] = makeRow([makeCell('CHƯƠNG TRÌNH PROMO CHARA 2026', { bold: true, background: '#114B3C' })]);
  rows[11] = makeRow([makeCell('Hạng phòng', { bold: true }), makeCell('Số khách', { bold: true }), makeCell('01/04/2026 - 31/05/2026', { bold: true })]);
  rows[12] = makeRow(['Garden Balcony Grand', '2 NL', makeCell('3.900.000', { number: 3900000 })]);

  // Rows 58–60 (0-indexed 57..59): CHƯƠNG TRÌNH WHOLESALE 2026–2027 (A58:H60)
  rows[57] = makeRow([makeCell('CHƯƠNG TRÌNH WHOLESALE 2026–2027', { bold: true, background: '#E0F2FE' })]);
  rows[58] = makeRow([makeCell('Hạng phòng', { bold: true }), makeCell('Số khách', { bold: true }), makeCell('01/06/2026 - 20/08/2026', { bold: true })]);
  rows[59] = makeRow(['Garden Balcony Grand', '2 NL', makeCell('4.500.000', { number: 4500000 })]);

  // Malicious internal rows that MUST stay hard-blocked
  rows[63] = makeRow([makeCell('Giá NET wholesale nội bộ: 3.100.000', { bold: true })]);
  rows[64] = makeRow(['Chứng từ thanh toán ngân hàng nội bộ']);

  const parsed = TimesSheet.parse({
    gid: 58060,
    title: 'HUẾ_ANGSANA LĂNG CÔ 5*',
    hidden: false,
    rows,
    merges: ['A58:H58']
  });

  // Must produce 2 distinct programs: CHARA and CHƯƠNG TRÌNH WHOLESALE 2026–2027 (kind: contract)
  assert.equal(parsed.programs.length, 2, 'Wholesale must be split into its own independent program, not attached to CHARA');
  assert.match(parsed.programs[0].label, /CHARA/i);
  assert.equal(parsed.programs[1].label, 'CHƯƠNG TRÌNH WHOLESALE 2026–2027');
  assert.equal(parsed.programs[1].kind, 'contract');

  const pub = CTVSync.publicModel(parsed, 58060, null, { skipDriveExtraction: true });
  assert.equal(pub.programs.length, 2);
  const wsProg = pub.programs.find((p) => p.title === 'CHƯƠNG TRÌNH WHOLESALE 2026–2027');
  assert.ok(wsProg, 'Public programs[] must include CHƯƠNG TRÌNH WHOLESALE 2026–2027');
  assert.equal(wsProg.kind, 'contract');
  assert.equal(wsProg.prices[0].rows[0].rates[0].amount, 4500000);
  assert.match(wsProg.prices[0].rows[0].rates[0].colLabel, /01\/06\/2026 - 20\/08\/2026/);

  // Verify CHARA does NOT contain the 4.500.000 Wholesale rate
  const charaProg = pub.programs.find((p) => /CHARA/i.test(p.title));
  assert.ok(charaProg);
  assert.equal(charaProg.prices.length, 1);
  assert.equal(charaProg.prices[0].rows[0].rates[0].amount, 3900000);

  // Verify sheetMirror puts program_banner 'CHƯƠNG TRÌNH WHOLESALE 2026–2027' right above the 01/06-20/08/2026 table
  const blocks = pub.sheetMirror.blocks;
  const wsBannerIdx = blocks.findIndex((b) => b.type === 'program_banner' && b.text === 'CHƯƠNG TRÌNH WHOLESALE 2026–2027');
  assert.ok(wsBannerIdx >= 0, 'sheetMirror must emit program_banner for CHƯƠNG TRÌNH WHOLESALE 2026–2027');
  const nextTable = blocks[wsBannerIdx + 1];
  assert.equal(nextTable?.type, 'table', 'Rate table must appear immediately below CHƯƠNG TRÌNH WHOLESALE 2026–2027 banner');
  const tblStr = JSON.stringify(nextTable);
  assert.match(tblStr, /01\/06\/2026 - 20\/08\/2026/);
  assert.match(tblStr, /4\.500\.000/);

  // Verify ZERO leakage of NET wholesale / nội bộ / chứng từ across entire public payload
  const serializedPub = JSON.stringify(pub);
  assert.doesNotMatch(serializedPub, /Giá NET wholesale|3\.100\.000|Chứng từ thanh toán|ngân hàng nội bộ/i);
});

// ============================================================================
// 4. #5 — Multi-badge Commit / Voucher / Top Account hook on BenchmarkHub.js
// ============================================================================
test('v6.8.19 #5 [6/6] BenchmarkHub.js: multi-badge Commit + Top Account without card duplication, excludes Quỹ Ôm-only, preserves legacy voucherCatalog with 0 fake badges', async () => {
  await withDomWindow('https://ctv.timestravel.vn/', async (win) => {
    win.innerWidth = 1280;
    const {
      createBenchmarkHub,
      resolveHotelFundBadges,
      hasPublicFundGroupMembership,
      resolveVoucherCatalogHotelsWithFundGroups
    } = await import(__pUrl('src', 'views', 'BenchmarkHub.js'));

    const hMulti = {
      id: 'h-multi',
      hotelName: 'Angsana Lăng Cô',
      area: 'Miền Trung',
      province: 'Huế',
      fundGroups: ['commit', 'top_account'],
      minPrice: 4500000,
      status: 'PUBLISHED'
    };
    const hQuyOmOnly = {
      id: 'h-quy-om',
      hotelName: 'Resort Quỹ Ôm Riêng',
      area: 'Miền Nam',
      province: 'Phú Quốc',
      fundGroups: ['quy_om'],
      specialTypes: [],
      minPrice: 2200000,
      status: 'PUBLISHED'
    };
    const hLegacyPending = {
      id: 'h-legacy-pending',
      hotelName: 'Khách sạn Danh Mục Cũ',
      area: 'Miền Bắc',
      province: 'Hà Nội',
      specialTypes: [],
      fundGroups: [],
      legacyCommitVoucherPending: true,
      minPrice: 1800000,
      status: 'PUBLISHED'
    };
    const hManualOld = {
      id: 'h-manual-old',
      hotelName: 'Khách sạn Thủ Công Cũ',
      area: 'Miền Trung',
      province: 'Đà Nẵng',
      specialTypes: [],
      minPrice: 1900000,
      status: 'PUBLISHED'
    };
    const hExcluded = {
      id: 'h-exc',
      hotelName: 'Khách sạn Đã Ẩn',
      area: 'Miền Nam',
      province: 'Phú Quốc',
      fundGroups: ['commit', 'voucher'],
      minPrice: 2000000,
      status: 'PUBLISHED'
    };

    // Pure helper checks
    assert.deepEqual(resolveHotelFundBadges(hMulti).map((b) => b.label), ['Commit', 'Top Account']);
    assert.deepEqual(resolveHotelFundBadges(hQuyOmOnly), []);
    assert.equal(hasPublicFundGroupMembership(hQuyOmOnly), false, 'Quỹ Ôm-only hotel must NOT enter Commit/Voucher');
    assert.deepEqual(resolveHotelFundBadges(hLegacyPending), [], 'Legacy pending hotel must NOT get fabricated Commit/Voucher/Top Account badge');
    assert.equal(hasPublicFundGroupMembership(hLegacyPending), true, 'Legacy pending hotel must stay in Commit/Voucher catalog (0 reset)');

    // Pass duplicate hMulti entry in list to verify 0 card duplication
    const resolved = resolveVoucherCatalogHotelsWithFundGroups(
      [hMulti, { ...hMulti }, hQuyOmOnly, hLegacyPending, hManualOld, hExcluded],
      { includedIds: ['h-manual-old'], excludedIds: ['h-exc'] },
      { isStaff: false, nowDate: '2026-12-21' }
    );
    assert.deepEqual(resolved.map((h) => h.id), ['h-multi', 'h-legacy-pending', 'h-manual-old']);

    // Render in BenchmarkHub DOM
    const host = win.document.createElement('section');
    win.document.body.appendChild(host);
    const hub = createBenchmarkHub(host, {
      canManageVoucherCatalog: false,
      loadDetail: async (id) => ({ id, hotelName: hMulti.hotelName, programs: [] })
    });
    hub.setData({
      hotels: [hMulti, hQuyOmOnly, hLegacyPending, hManualOld, hExcluded],
      siteContent: {
        design: { voucherCatalog: { includedIds: ['h-manual-old'], excludedIds: ['h-exc'] } },
        deals: [], inventory: [], landtours: [], tickets: []
      }
    });
    hub.setTab('voucher');

    // Exactly 1 card per hotel on left list (0 duplication, 0 Quỹ Ôm-only, 0 excluded)
    const leftCards = [...host.querySelectorAll('.tt-split-left [data-tt-hotel-card]')];
    assert.deepEqual(leftCards.map((c) => c.getAttribute('data-tt-hotel-card')).sort(), ['h-legacy-pending', 'h-manual-old', 'h-multi']);

    // Single h-multi card shows BOTH Commit + Top Account badges
    const multiLeftCard = host.querySelector('.tt-split-left [data-tt-hotel-card="h-multi"]');
    const leftBadgeTexts = [...multiLeftCard.querySelectorAll('[data-tt-fund-badge]')].map((el) => el.textContent);
    assert.deepEqual(leftBadgeTexts, ['Commit', 'Top Account']);

    // Right pane summary row for h-multi also shows BOTH Commit + Top Account badges, exactly 1 row
    const multiRightRows = [...host.querySelectorAll('.tt-vc-row[data-tt-entity-id="h-multi"]')];
    assert.equal(multiRightRows.length, 1, 'h-multi must render exactly 1 row (no duplication)');
    assert.deepEqual(
      [...multiRightRows[0].querySelectorAll('[data-tt-fund-badge]')].map((el) => el.textContent),
      ['Commit', 'Top Account']
    );

    // Legacy pending & manual old rows must have ZERO fabricated Commit/Voucher/Top Account badges
    const legacyRow = host.querySelector('.tt-vc-row[data-tt-entity-id="h-legacy-pending"]');
    assert.ok(legacyRow, 'Legacy pending hotel must remain visible');
    assert.equal(legacyRow.querySelectorAll('[data-tt-fund-badge]').length, 0);
    assert.doesNotMatch(legacyRow.textContent, /\bCommit\b|\bVoucher\b|\bTop Account\b/);

    const manualRow = host.querySelector('.tt-vc-row[data-tt-entity-id="h-manual-old"]');
    assert.ok(manualRow, 'Manually included old hotel must remain visible');
    assert.equal(manualRow.querySelectorAll('[data-tt-fund-badge]').length, 0);
    assert.doesNotMatch(manualRow.textContent, /\bCommit\b|\bVoucher\b|\bTop Account\b/);

    // Quỹ Ôm-only hotel must NOT appear in Voucher/Commit pane
    assert.equal(host.querySelector('.tt-vc-row[data-tt-entity-id="h-quy-om"]'), null);
  });
});
