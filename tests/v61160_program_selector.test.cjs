'use strict';

/**
 * Times Travel CTV v6.11.60 (Thẻ 35 — Wave 0: Program Selector UX & Header Scroll Offset)
 * Verification suite:
 *  1. Parser.js: excludes policy/condition negation rows ("Khuyến mãi không áp dụng đồng thời...")
 *     from program_banner / promo while preserving real programs and THÔNG TIN LƯU TRÚ.
 *  2. BenchmarkHub.js: isRealProgramBannerForJumpBar filters out notes, bullets, >90-char prose,
 *     and orphan banners without rate tables; allows short text_block between banner and rate table.
 *  3. Silk Path Huế DOM render: 4 real programs + 1 misclassified note banner -> exactly 4 jump buttons,
 *     no 26-char truncation (keeps 2026/2027), note & rate tables & THÔNG TIN LƯU TRÚ remain 100% intact.
 *  4. Header offset & scroll compensation: measureFixedHeaderOffset accounts for roleplay banner,
 *     mast, tt-mast-ql, tt-sticky-backbar + 12px buffer; clicking jump button scrolls with exact offset
 *     (both window.scrollTo and scrollable rightPane).
 *  5. CSS contract: Desktop flex-wrap, Mobile 2-col grid + last-child:nth-child(odd) full span,
 *     no overflow-x:auto / ellipsis truncation, scroll-margin-top 128px desktop / 118px mobile.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const LocalParser = require(resolveRepo('src', 'Parser.js'));
const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (...parts) => fs.readFileSync(resolveRepo(...parts), 'utf8');
const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]/u;

function makeCell(text = '', number = null) {
  return { text: String(text ?? ''), number, links: [], bold: false, italic: false };
}

async function withDom(url = 'https://ctv.timestravel.vn/#hub', width = 1366, height = 768, fn) {
  const win = new Window({ url, width, height });
  win.innerWidth = width;
  win.innerHeight = height;
  const keys = [
    'window', 'document', 'navigator', 'location', 'localStorage', 'sessionStorage',
    'HTMLElement', 'Element', 'Node', 'Event', 'CustomEvent', 'KeyboardEvent', 'requestAnimationFrame'
  ];
  const prev = new Map();
  for (const k of keys) prev.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
  for (const k of keys) {
    Object.defineProperty(globalThis, k, {
      value: k === 'window' ? win : (k === 'requestAnimationFrame' ? (cb) => setTimeout(cb, 0) : win[k]),
      configurable: true,
      writable: true
    });
  }
  try {
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);
    return await fn({ win, doc: win.document, host });
  } finally {
    for (const [k, d] of prev.entries()) {
      if (d) Object.defineProperty(globalThis, k, d);
      else delete globalThis[k];
    }
    try { await win.happyDOM.close(); } catch (_) {}
  }
}

function buildRateTable(roomName, priceNum, isRoomRateTable = true) {
  return {
    type: 'table',
    isRoomRateTable,
    hr: 1,
    rows: [
      [{ c: 0, t: 'HẠNG PHÒNG', s: 1 }, { c: 1, t: 'GIÁ PHÒNG', s: 1 }],
      [{ c: 0, t: roomName, s: 2 }, { c: 1, t: priceNum.toLocaleString('vi-VN'), n: priceNum, m: 1, u: 'VND/room/night', s: 3 }]
    ]
  };
}

function buildSilkPathHueMirror() {
  return {
    mv: 2,
    sp: [
      {},
      { bg: '#8B1538', fg: '#FFFFFF', b: 1, a: 'c' },
      { bg: '#FFFFFF', fg: '#1E293B', b: 0, a: 'l' },
      { bg: '#FFFFFF', fg: '#1E293B', b: 0, a: 'r' }
    ],
    blocks: [
      { type: 'program_banner', text: 'Promotion 2026 (01/08–31/12)', bg: '#FDE5D4', fg: '#1E293B', b: 1, a: 'c' },
      { type: 'text_block', lines: [{ t: 'Áp dụng cho đặt phòng từ 01/08 đến 31/12/2026', b: 0 }] },
      buildRateTable('Deluxe', 1850000, true),
      // Misclassified policy note stored as program_banner in legacy sheetMirror
      {
        type: 'program_banner',
        text: 'Khuyến mãi không áp dụng đồng thời với các chương trình ưu đãi khác',
        bg: '#FFF8E7',
        fg: '#7C2D12',
        b: 0,
        a: 'l'
      },
      { type: 'program_banner', text: 'Promotion 2027 · Cập nhật 14/12', bg: '#FDE5D4', fg: '#1E293B', b: 1, a: 'c' },
      buildRateTable('Deluxe', 1900000, true),
      { type: 'text_block', lines: [{ t: 'Giá đã bao gồm bữa sáng cho 02 khách/phòng.', b: 0 }] },
      { type: 'program_banner', text: 'Giá nội địa 2026', bg: '#FDE5D4', fg: '#1E293B', b: 1, a: 'c' },
      buildRateTable('Classic', 2050000, true),
      { type: 'program_banner', text: 'Hợp đồng 2027', bg: '#FDE5D4', fg: '#1E293B', b: 1, a: 'c' },
      buildRateTable('Classic', 2150000, true),
      { type: 'section_header', text: 'THÔNG TIN LƯU TRÚ', bg: '#E6F0EC', fg: '#133C31', b: 1, a: 'l' },
      {
        type: 'text_block',
        lines: [
          { t: 'Giờ nhận phòng: 14:00 · Giờ trả phòng: 12:00', b: 0 },
          { t: 'Miễn phí bể bơi bốn mùa và phòng gym', b: 0 }
        ]
      }
    ]
  };
}

test('[1/5] Parser.js: loại trừ câu điều kiện/phủ định khuyến mãi khỏi program_banner/promo và giữ nguyên THÔNG TIN LƯU TRÚ', () => {
  const excludedSamples = [
    'Khuyến mãi không áp dụng đồng thời với các chương trình ưu đãi khác',
    '- Khuyến mãi không cộng dồn với các CTKM khác',
    'Ưu đãi không kết hợp voucher giảm giá',
    'Promotion không đồng thời với hợp đồng công ty',
    'Promo chỉ áp dụng cho khách đặt lẻ nội địa',
    'Chương trình khuyến mãi không áp dụng giai đoạn Lễ Tết'
  ];
  for (const sample of excludedSamples) {
    assert.equal(
      LocalParser.isPolicyStatementHeading(sample),
      true,
      `Expected isPolicyStatementHeading("${sample}") to be true`
    );
  }

  const allowedSamples = [
    'Promotion 2026',
    'Promotion 2027 · update 14/12',
    'Khuyến mãi hè 2026',
    'Hợp đồng 2027'
  ];
  for (const sample of allowedSamples) {
    assert.equal(
      LocalParser.isPolicyStatementHeading(sample),
      false,
      `Expected isPolicyStatementHeading("${sample}") to be false`
    );
  }

  const rows = [
    [makeCell('DANH MỤC KHÁCH SẠN'), makeCell('HUE_SILK PATH GRAND HUE 5*'), makeCell('TRẠNG THÁI DUYỆT'), makeCell('Đã duyệt')],
    [makeCell(''), makeCell('5 sao')],
    [makeCell(''), makeCell('Địa chỉ: 02 Lê Lợi, Huế')],
    [makeCell('Hotline'), makeCell('+84 234 397 5555')],
    [makeCell('Website'), makeCell('https://silkpathhotel.com/vi/hue/')],
    [makeCell('Thời gian đặt'), makeCell('01/01/2026 - 31/12/2027')],
    [makeCell('Thời gian lưu trú'), makeCell('01/01/2026 - 31/12/2027')],
    [makeCell('Ngày cập nhật'), makeCell('19/07/2026')],
    [makeCell('Người phụ trách'), makeCell('Ms. Linh')],
    [makeCell('Đối tượng áp dụng'), makeCell('Khách nội địa')],
    [makeCell('PROMOTION 2026')],
    [makeCell('HẠNG PHÒNG'), makeCell('01/08/2026 - 31/12/2026')],
    [makeCell('Deluxe'), makeCell('1.850.000', 1850000)],
    [makeCell('Khuyến mãi không áp dụng đồng thời với các chương trình ưu đãi khác')],
    [makeCell('PROMOTION 2027')],
    [makeCell('HẠNG PHÒNG'), makeCell('03/01/2027 - 31/03/2027')],
    [makeCell('Deluxe'), makeCell('1.900.000', 1900000)],
    [makeCell('HỢP ĐỒNG 2027')],
    [makeCell('HẠNG PHÒNG'), makeCell('01/01/2027 - 31/12/2027')],
    [makeCell('Classic'), makeCell('2.150.000', 2150000)],
    [makeCell('THÔNG TIN LƯU TRÚ')],
    [makeCell('Giờ nhận phòng 14:00 - Trả phòng 12:00')]
  ];

  const parsed = LocalParser.parse({
    gid: 9993501,
    title: 'HUE_SILK PATH GRAND HUE 5*',
    hidden: false,
    rows,
    merges: []
  });

  assert.equal(parsed.programs.length, 3, 'Must parse exactly 3 real programs without creating a fake promo from note row');
  assert.equal(
    parsed.programs.some((p) => /không áp dụng đồng thời/i.test(p.label || p.title || '')),
    false,
    'Negation note row MUST NOT become a program'
  );
  const allParsedText = JSON.stringify(parsed);
  assert.match(allParsedText, /14:00/, 'THÔNG TIN LƯU TRÚ must remain preserved in parsed output');
});

test('[2/5] isRealProgramBannerForJumpBar & splitProgramJumpLabel: lọc chuẩn ghi chú, bullet, chuỗi >90 ký tự, banner mồ côi và không cắt cụt tên', async () => {
  const hubMod = await importEsm('src', 'views', 'BenchmarkHub.js');
  const { isRealProgramBannerForJumpBar, splitProgramJumpLabel } = hubMod;

  const mirror = buildSilkPathHueMirror();
  const extraBlocks = [
    ...mirror.blocks,
    { type: 'program_banner', text: '- Lưu ý: Giá chưa bao gồm phụ thu cuối tuần' },
    buildRateTable('Deluxe', 2000000, true),
    {
      type: 'program_banner',
      text: 'Đây là đoạn văn mô tả điều kiện chương trình ưu đãi đặc biệt kéo dài hơn chín mươi ký tự nên không phải tiêu đề nút chọn chương trình'
    },
    buildRateTable('Deluxe', 2000000, true),
    { type: 'program_banner', text: 'Promotion 2028 (chưa có bảng giá)' },
    { type: 'text_block', lines: [{ t: 'Đang cập nhật' }] },
    { type: 'program_banner', text: 'Chính sách hoàn hủy 2027' },
    buildRateTable('Deluxe', 2000000, false)
  ];

  // 4 real Silk Path Huế banners (indices 0, 4, 7, 9)
  assert.equal(isRealProgramBannerForJumpBar(extraBlocks, 0), true, 'Promotion 2026 with intermediate text_block must be real');
  assert.equal(isRealProgramBannerForJumpBar(extraBlocks, 3), false, 'Khuyến mãi không áp dụng đồng thời must be excluded');
  assert.equal(isRealProgramBannerForJumpBar(extraBlocks, 4), true, 'Promotion 2027 must be real');
  assert.equal(isRealProgramBannerForJumpBar(extraBlocks, 7), true, 'Giá nội địa 2026 must be real');
  assert.equal(isRealProgramBannerForJumpBar(extraBlocks, 9), true, 'Hợp đồng 2027 must be real');

  // Extra invalid banners
  assert.equal(isRealProgramBannerForJumpBar(extraBlocks, 13), false, 'Bullet-prefixed banner must be excluded');
  assert.equal(isRealProgramBannerForJumpBar(extraBlocks, 15), false, '>90-char prose banner must be excluded');
  assert.equal(isRealProgramBannerForJumpBar(extraBlocks, 17), false, 'Orphan banner without following rate table must be excluded');
  assert.equal(isRealProgramBannerForJumpBar(extraBlocks, 19), false, 'Policy banner with non-rate table must be excluded');

  // splitProgramJumpLabel checks
  assert.deepEqual(splitProgramJumpLabel('Promotion 2026 (01/08–31/12)'), {
    main: 'Promotion 2026',
    sub: '01/08–31/12'
  });
  assert.deepEqual(splitProgramJumpLabel('Promotion 2027 · Cập nhật 14/12'), {
    main: 'Promotion 2027',
    sub: 'Cập nhật 14/12'
  });
  assert.deepEqual(splitProgramJumpLabel('Giá nội địa 2026'), {
    main: 'Giá nội địa 2026',
    sub: ''
  });
  const longName = 'CHƯƠNG TRÌNH KHUYẾN MÃI MÙA HÈ SILK PATH GRAND HUẾ 2027';
  const splitLong = splitProgramJumpLabel(longName);
  assert.equal(splitLong.main, longName, 'Long program title MUST NOT be truncated at 26 chars');
  assert.match(splitLong.main, /2027/, 'Year 2027 MUST stay intact');
});

test('[3/5] BenchmarkHub DOM (Silk Path Huế): xuất đúng 4 nút Chọn chương trình, không cụt tên/năm, giữ nguyên ghi chú & THÔNG TIN LƯU TRÚ', async () => {
  const { createBenchmarkHub } = await importEsm('src', 'views', 'BenchmarkHub.js');

  await withDom('https://ctv.timestravel.vn/#hub', 1366, 768, async ({ host }) => {
    const hotelSummary = {
      id: 'ht-silkpath-hue',
      hotelName: 'SILK PATH GRAND HUẾ 5*',
      province: 'Huế',
      stars: 5,
      minPrice: 1850000,
      hasDetail: true
    };
    const hotelFull = {
      ...hotelSummary,
      hotline: '+84 234 397 5555',
      website: 'https://silkpathhotel.com/vi/hue/',
      bookingPeriod: 'Tùy chương trình',
      stayPeriod: 'Tùy chương trình',
      sheetUpdatedDate: '19/07/2026',
      targetAudience: 'Khách nội địa',
      programs: [],
      sheetMirror: buildSilkPathHueMirror()
    };

    const hub = createBenchmarkHub(host, {
      isMobileViewport: () => false,
      loadDetail: async () => hotelFull
    });
    hub.setData({
      hotels: [hotelSummary],
      siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [], tickets: [], incentives: {} }
    });
    hub.openHotel('ht-silkpath-hue');
    await settle(40);

    const jumpBar = host.querySelector('.tt-prog-jump-bar');
    assert.ok(jumpBar, 'Must render .tt-prog-jump-bar');
    const titleEl = jumpBar.querySelector('.tt-prog-jump-title');
    assert.ok(titleEl, 'Must render CHỌN CHƯƠNG TRÌNH heading');
    assert.equal(titleEl.textContent.trim(), 'CHỌN CHƯƠNG TRÌNH');

    const btns = [...jumpBar.querySelectorAll('.tt-prog-jump-list .tt-prog-jump-btn')];
    assert.equal(btns.length, 4, 'Silk Path Huế MUST render exactly 4 jump buttons (note excluded)');

    const mains = btns.map((b) => b.querySelector('.tt-prog-jump-main')?.textContent.trim());
    const subs = btns.map((b) => b.querySelector('.tt-prog-jump-sub')?.textContent.trim() || '');
    assert.deepEqual(mains, ['Promotion 2026', 'Promotion 2027', 'Giá nội địa 2026', 'Hợp đồng 2027']);
    assert.deepEqual(subs, ['01/08–31/12', 'Cập nhật 14/12', '', '']);

    // Default active on first button
    assert.equal(btns[0].classList.contains('active'), true);
    assert.equal(btns[0].getAttribute('aria-pressed'), 'true');
    assert.equal(btns[1].classList.contains('active'), false);

    // Note row MUST still be rendered in mirror DOM (not removed or hidden!)
    const mirrorWrap = host.querySelector('.tt-sheet-mirror-wrap');
    assert.ok(mirrorWrap);
    assert.match(
      mirrorWrap.textContent,
      /Khuyến mãi không áp dụng đồng thời với các chương trình ưu đãi khác/,
      'Policy note MUST stay visible in the rate table DOM'
    );

    // THÔNG TIN LƯU TRÚ MUST remain 100% intact
    assert.match(mirrorWrap.textContent, /THÔNG TIN LƯU TRÚ/);
    assert.match(mirrorWrap.textContent, /Giờ nhận phòng: 14:00/);
    assert.match(mirrorWrap.textContent, /Miễn phí bể bơi bốn mùa/);

    // No truncation on long title (> 26 chars) with year 2027
    const longMirror = {
      ...buildSilkPathHueMirror(),
      blocks: [
        { type: 'program_banner', text: 'BẢNG GIÁ KHUYẾN MÃI HÈ ĐẶC BIỆT SILK PATH HUẾ 2026', bg: '#FDE5D4', fg: '#1E293B', b: 1, a: 'c' },
        buildRateTable('Deluxe', 1850000, true),
        { type: 'program_banner', text: 'BẢNG GIÁ KHUYẾN MÃI THU ĐÔNG SILK PATH HUẾ 2027', bg: '#FDE5D4', fg: '#1E293B', b: 1, a: 'c' },
        buildRateTable('Deluxe', 1900000, true)
      ]
    };
    const hub2Host = host.ownerDocument.createElement('div');
    host.ownerDocument.body.appendChild(hub2Host);
    const hub2 = createBenchmarkHub(hub2Host, {
      isMobileViewport: () => false,
      loadDetail: async () => ({ ...hotelFull, id: 'ht-long-title', sheetMirror: longMirror })
    });
    hub2.setData({
      hotels: [{ ...hotelSummary, id: 'ht-long-title' }],
      siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [], tickets: [], incentives: {} }
    });
    hub2.openHotel('ht-long-title');
    await settle(40);
    const longBtns = [...hub2Host.querySelectorAll('.tt-prog-jump-btn .tt-prog-jump-main')].map((n) => n.textContent.trim());
    assert.deepEqual(longBtns, [
      'BẢNG GIÁ KHUYẾN MÃI HÈ ĐẶC BIỆT SILK PATH HUẾ 2026',
      'BẢNG GIÁ KHUYẾN MÃI THU ĐÔNG SILK PATH HUẾ 2027'
    ]);
    assert.equal(longBtns.some((t) => t.includes('…')), false, 'Button label MUST NOT be truncated with ellipsis');
  });
});

test('[4/5] Sticky Header Offset & Click Scroll Handler: đo đủ roleplay/mast/sticky-backbar + 12px và bù offset khi click chọn chương trình', async () => {
  const { createBenchmarkHub, measureFixedHeaderOffset, scrollToProgramTarget } = await importEsm('src', 'views', 'BenchmarkHub.js');

  await withDom('https://ctv.timestravel.vn/#hub', 1366, 768, async ({ win, doc, host }) => {
    // Mount sticky header stack: roleplay banner (40px) + mast (68px) + sticky backbar (48px) => bottom = 156px
    const roleplay = doc.createElement('div');
    roleplay.className = 'tt-roleplay-banner';
    roleplay.style.position = 'sticky';
    roleplay.getBoundingClientRect = () => ({ top: 0, bottom: 40, height: 40, left: 0, right: 1366, width: 1366 });

    const mast = doc.createElement('header');
    mast.className = 'mast tt-mast-ql';
    mast.style.position = 'sticky';
    mast.getBoundingClientRect = () => ({ top: 40, bottom: 108, height: 68, left: 0, right: 1366, width: 1366 });

    const backbar = doc.createElement('div');
    backbar.className = 'tt-sticky-backbar';
    backbar.style.position = 'sticky';
    backbar.getBoundingClientRect = () => ({ top: 108, bottom: 156, height: 48, left: 0, right: 1366, width: 1366 });

    // Hidden & non-sticky noise elements MUST be ignored
    const hiddenBanner = doc.createElement('div');
    hiddenBanner.className = 'tt-roleplay-banner';
    hiddenBanner.hidden = true;
    hiddenBanner.style.position = 'sticky';
    hiddenBanner.getBoundingClientRect = () => ({ top: 0, bottom: 200, height: 200, left: 0, right: 1366, width: 1366 });

    const staticBar = doc.createElement('div');
    staticBar.className = 'tt-topbar';
    staticBar.style.position = 'static';
    staticBar.getBoundingClientRect = () => ({ top: 0, bottom: 210, height: 210, left: 0, right: 1366, width: 1366 });

    doc.body.prepend(roleplay, mast, backbar, hiddenBanner, staticBar);

    const measured = measureFixedHeaderOffset(doc, win);
    assert.equal(measured, 168, 'Offset must be max sticky bottom (156) + 12px buffer = 168px');

    // Render Silk Path Huế and spy on window.scrollTo when clicking Promotion 2027
    const hotelSummary = {
      id: 'ht-silkpath-scroll',
      hotelName: 'SILK PATH GRAND HUẾ 5*',
      province: 'Huế',
      stars: 5,
      minPrice: 1850000,
      hasDetail: true
    };
    const hub = createBenchmarkHub(host, {
      isMobileViewport: () => false,
      loadDetail: async () => ({ ...hotelSummary, programs: [], sheetMirror: buildSilkPathHueMirror() })
    });
    hub.setData({
      hotels: [hotelSummary],
      siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [], tickets: [], incentives: {} }
    });
    hub.openHotel('ht-silkpath-scroll');
    await settle(40);

    const scrollCalls = [];
    let rawScrollIntoViewCalled = false;
    Object.defineProperty(win, 'scrollY', { value: 200, configurable: true });
    win.scrollTo = (arg) => scrollCalls.push(arg);

    const promo2027Banner = [...host.querySelectorAll('.tt-mirror-prog-banner')].find((b) => /Promotion 2027/i.test(b.textContent));
    assert.ok(promo2027Banner, 'Must find Promotion 2027 banner in DOM');
    promo2027Banner.getBoundingClientRect = () => ({ top: 640, bottom: 690, height: 50, left: 0, right: 800, width: 800 });
    promo2027Banner.scrollIntoView = () => { rawScrollIntoViewCalled = true; };

    const promo2027Btn = [...host.querySelectorAll('.tt-prog-jump-btn')].find((b) => /Promotion 2027/i.test(b.textContent));
    assert.ok(promo2027Btn);
    promo2027Btn.click();

    assert.equal(promo2027Btn.classList.contains('active'), true, 'Clicked button must become active');
    assert.equal(rawScrollIntoViewCalled, false, 'Click handler MUST NOT rely on raw scrollIntoView when window.scrollTo works');
    assert.equal(scrollCalls.length, 1, 'Click handler must call window.scrollTo once');
    // Expected top = rect.top (640) + scrollY (200) - offset (168) = 672
    assert.deepEqual(scrollCalls[0], { top: 672, behavior: 'smooth' });

    // Also test scrollable rightPane inner container case
    const hostScrollCalls = [];
    const mockPane = doc.createElement('div');
    mockPane.style.overflowY = 'auto';
    Object.defineProperty(mockPane, 'scrollHeight', { value: 2400 });
    Object.defineProperty(mockPane, 'clientHeight', { value: 700 });
    mockPane.scrollTop = 100;
    mockPane.getBoundingClientRect = () => ({ top: 120, bottom: 820, height: 700, left: 400, right: 1366, width: 966 });
    mockPane.scrollTo = (arg) => hostScrollCalls.push(arg);

    scrollToProgramTarget(promo2027Banner, mockPane, { doc, win });
    assert.equal(hostScrollCalls.length, 1, 'Scrollable rightPane must scroll via scrollHost.scrollTo');
    // padInsideHost = max(12, 168 - 120) = 48 => relTop = 100 + (640 - 120) - 48 = 572
    assert.deepEqual(hostScrollCalls[0], { top: 572, behavior: 'smooth' });
  });
});

test('[5/5] CSS contract (Mobile 2 cột + odd full-span + scroll-margin-top + 0 overflow-x:auto) & Hygiene', () => {
  const css = readRepo('assets', 'prompt4.css');
  const bh = readRepo('src', 'views', 'BenchmarkHub.js');
  const parser = readRepo('src', 'Parser.js');

  // Desktop jump list flex-wrap, no horizontal scroll
  const jumpListMatch = /\.tt-prog-jump-list\{([^}]*)\}/.exec(css);
  assert.ok(jumpListMatch, 'Must define .tt-prog-jump-list');
  assert.match(jumpListMatch[1], /display\s*:\s*flex/i);
  assert.match(jumpListMatch[1], /flex-wrap\s*:\s*wrap/i);
  assert.doesNotMatch(jumpListMatch[1], /overflow-x\s*:\s*auto/i);

  const jumpBtnMatch = /\.tt-prog-jump-btn\{([^}]*)\}/.exec(css);
  assert.ok(jumpBtnMatch, 'Must define .tt-prog-jump-btn');
  assert.doesNotMatch(jumpBtnMatch[1], /text-overflow\s*:\s*ellipsis/i);
  assert.doesNotMatch(jumpBtnMatch[1], /white-space\s*:\s*nowrap/i);

  // Mobile media query: 2-column grid + odd last child spans 2 columns + 118px scroll-margin-top
  assert.match(
    css,
    /@media\s*\(max-width\s*:\s*720px\)[\s\S]*?\.tt-prog-jump-list\{[^}]*display\s*:\s*grid[^}]*grid-template-columns\s*:\s*repeat\(\s*2\s*,\s*minmax\(\s*0\s*,\s*1fr\s*\)\s*\)/i,
    'Mobile <=720px must use 2-column CSS grid for .tt-prog-jump-list'
  );
  assert.match(
    css,
    /\.tt-prog-jump-btn:last-child:nth-child\(odd\)\{[^}]*grid-column\s*:\s*1\s*\/\s*-1/i,
    'Odd last button on mobile MUST span both columns (grid-column: 1 / -1)'
  );
  assert.match(
    css,
    /\.tt-sheet-prog-banner,\s*\.tt-mirror-prog-banner,\s*\.tt-sheet-prog-sec\{[^}]*scroll-margin-top\s*:\s*calc\(var\(--tt-pilot-banner-h,\s*0px\)\s*\+\s*128px\s*\+\s*env\(safe-area-inset-top,\s*0px\)\)/i,
    'Desktop must set scroll-margin-top with 128px offset'
  );
  assert.match(
    css,
    /@media\s*\(max-width\s*:\s*720px\)[\s\S]*?\.tt-sheet-prog-banner,\s*\.tt-mirror-prog-banner,\s*\.tt-sheet-prog-sec\{[^}]*scroll-margin-top\s*:\s*calc\(var\(--tt-pilot-banner-h,\s*0px\)\s*\+\s*118px\s*\+\s*env\(safe-area-inset-top,\s*0px\)\)/i,
    'Mobile <=720px must set scroll-margin-top with 118px offset'
  );

  // BenchmarkHub must NOT truncate jump bar label at 26 chars and MUST use measureFixedHeaderOffset
  assert.doesNotMatch(bh, /curTitle\.length\s*>\s*26/, 'Must remove 26-char truncation in BenchmarkHub.js');
  assert.match(bh, /scrollToProgramTarget\(/, 'Jump button click handler must use offset-compensated scrollToProgramTarget');

  // Hygiene: zero Unicode Emoji in owned files
  for (const [name, content] of [['src/Parser.js', parser], ['src/views/BenchmarkHub.js', bh], ['assets/prompt4.css', css]]) {
    const em = content.match(STRICT_EMOJI_RE);
    assert.equal(em, null, `Unicode Emoji "${em?.[0]}" forbidden in ${name}`);
  }
});
