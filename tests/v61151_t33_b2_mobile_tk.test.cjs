'use strict';

/**
 * Times Travel CTV v6.11.51 (Thẻ 33 — Đợt 2: M01 Mobile '>' Nav Scroll & M06 Vé vui chơi Dedup + Grouped Bullets)
 * Verification suite:
 *  - M01 (Chốt [1.1] Chọn A): Mobile <=768px opens ONLY `.tt-nav-scroll-btn.is-next` on right edge of `#p4nav`
 *    while keeping `.is-prev` hidden; smooth scroll reaches `Vé vui chơi` & end then auto-hides/disables;
 *    0 navigation/active-tab change, 0 horizontal page overflow; Desktop >=769px keeps both `<` and `>`.
 *  - M06 (Chốt [6.1] Chọn A): `dedupeMultilineNoteText` & `dedupeTicketNotesList` deduplicate blocks of ANY
 *    length (`k = 1..floor(n/2)`), flattened inline `•` repeats, and park-wide line-level duplicates across ALL
 *    parks (Fansipan, Bà Nà Hills, Hòn Thơm, Hạ Long, VinWonders); safe `'VÉ SUNWORLD '` / `gid=1577846474`
 *    matching; `TicketsViewV25.js` renders line-by-line grouped bullets inline (Chiều cao/độ tuổi, Điều kiện sử
 *    dụng, Bao gồm/không bao gồm, Gói riêng), preserves verbatim per-package notes (I24, I26, I28:I30), original
 *    prices, and NEVER alters NCT 70 age wording.
 *  - Hygiene: 0 Unicode Emoji, 0 External CDN, 0 Ops imports in CTV modules.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (...parts) => fs.readFileSync(resolveRepo(...parts), 'utf8');
const settle = (ms = 25) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.com|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com)/i;

async function withDom(url = 'https://ctv.timestravel.vn/#hub', width = 1280, height = 860, fn) {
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

function extractInitP4NavScrollBlock(prompt4JsSrc) {
  const startIdx = prompt4JsSrc.indexOf('let syncP4NavScrollControls=null;');
  assert.ok(startIdx >= 0, 'Must locate initP4NavDesktopScroll in assets/prompt4.js');
  const endToken = 'syncP4NavScrollControls=()=>requestAnimationFrame(update);\n requestAnimationFrame(update);\n})();';
  const altEndToken = 'syncP4NavScrollControls=()=>requestAnimationFrame(update);\r\n requestAnimationFrame(update);\r\n})();';
  let endIdx = prompt4JsSrc.indexOf(endToken, startIdx);
  let tokLen = endToken.length;
  if (endIdx < 0) {
    endIdx = prompt4JsSrc.indexOf(altEndToken, startIdx);
    tokLen = altEndToken.length;
  }
  assert.ok(endIdx > startIdx, 'Must locate end of initP4NavDesktopScroll IIFE');
  return prompt4JsSrc.slice(startIdx, endIdx + tokLen);
}

test('M01 [1/4] CSS & JS contract: Mobile <=768px CHỈ hiện .is-next ở mép phải, GIỮ ẨN .is-prev, cuộn tới Vé vui chơi/cuối tự ẩn, giữ nguyên Desktop', async () => {
  const css = readRepo('assets', 'prompt4.css');
  const jsSrc = readRepo('assets', 'prompt4.js');

  // 1) CSS checks: @media (max-width:768px) explicitly hides .is-prev and shows .is-next
  const mobMediaMatch = /@media\s*\(max-width:768px\)\{([\s\S]*?)\.tt-nav-scroll-btn\.is-next:active\{[^}]*\}\s*\}/.exec(css);
  assert.ok(mobMediaMatch, 'Must define Mobile <=768px nav scroll rules in assets/prompt4.css');
  const mobCss = mobMediaMatch[1];
  assert.match(mobCss, /\.tt-nav-scroll-shell\{[^}]*overflow-x:clip/);
  assert.match(mobCss, /\.tt-nav-scroll-btn\.is-prev\{[^}]*display:none\s*!important/);
  assert.match(mobCss, /\.tt-nav-scroll-btn\.is-next\{[^}]*display:inline-flex/);
  assert.match(mobCss, /\.tt-nav-scroll-btn\.is-next\{[^}]*right:4px/);
  assert.match(mobCss, /\.tt-nav-scroll-btn\.is-next\[hidden\]\{[^}]*display:none\s*!important/);
  assert.match(mobCss, /\.tt-nav-scroll-shell\.has-overflow-right::after\{/);
  assert.match(mobCss, /\.tt-nav-scroll-shell\.has-overflow-left::before\{[^}]*display:none\s*!important/);

  // Desktop >=769px keeps BOTH .is-prev and .is-next untouched
  assert.match(css, /@media\s*\(min-width:769px\)\{[\s\S]*?\.tt-nav-scroll-btn\.is-prev\{left:4px\}[\s\S]*?\.tt-nav-scroll-btn\.is-next\{right:4px\}/);

  const navBlockCode = extractInitP4NavScrollBlock(jsSrc);

  // 2) Live DOM behavior on Mobile 375px (iPhone)
  await withDom('https://ctv.timestravel.vn/#hub', 375, 812, async ({ win, doc, host }) => {
    win.matchMedia = (q) => ({ matches: /max-width:\s*768px/.test(q) ? win.innerWidth <= 768 : false });
    const nav = doc.createElement('nav');
    nav.id = 'p4nav';
    nav.className = 'p4nav tt-single-nav';
    const tabs = ['Khách sạn', 'Danh mục KS', 'Quỹ phòng', 'Commit / Voucher', 'Tra kỳ nghỉ', 'Landtour', 'Vé vui chơi'];
    tabs.forEach((lbl, idx) => {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = 'action' + (idx === 0 ? ' active' : '');
      b.dataset.hubTab = `tab-${idx}`;
      b.textContent = lbl;
      nav.appendChild(b);
    });
    host.appendChild(nav);

    // Mock scrollable overflow metrics: clientWidth=350, scrollWidth=920 (maxScroll=570)
    let curScrollLeft = 0;
    Object.defineProperty(nav, 'clientWidth', { get: () => 350, configurable: true });
    Object.defineProperty(nav, 'scrollWidth', { get: () => 920, configurable: true });
    Object.defineProperty(nav, 'scrollLeft', {
      get: () => curScrollLeft,
      set: (v) => { curScrollLeft = Math.max(0, Math.min(570, Number(v) || 0)); },
      configurable: true
    });
    nav.scrollTo = ({ left }) => {
      curScrollLeft = Math.max(0, Math.min(570, Number(left) || 0));
      nav.dispatchEvent(new win.Event('scroll'));
    };

    let navClickCount = 0;
    nav.addEventListener('click', () => { navClickCount += 1; });

    const sandbox = {
      $: (id) => doc.getElementById(id),
      window: win,
      document: doc,
      requestAnimationFrame: (cb) => cb(),
      setTimeout: (cb) => cb()
    };
    vm.runInNewContext(navBlockCode, sandbox);

    const shell = host.querySelector('.tt-nav-scroll-shell');
    const prevBtn = shell.querySelector('.tt-nav-scroll-btn.is-prev');
    const nextBtn = shell.querySelector('.tt-nav-scroll-btn.is-next');
    assert.ok(shell && prevBtn && nextBtn, 'Shell and arrow buttons must mount');

    // Initial state on Mobile (scrollLeft=0): ONLY .is-next is visible, .is-prev is hidden
    assert.equal(prevBtn.hidden, true, 'Mobile <=768px MUST hide .is-prev at start');
    assert.equal(prevBtn.disabled, true);
    assert.equal(nextBtn.hidden, false, 'Mobile <=768px MUST show .is-next when overflowing right');
    assert.equal(nextBtn.disabled, false);
    assert.equal(shell.classList.contains('has-overflow-right'), true);
    assert.equal(shell.classList.contains('has-overflow-left'), false);

    // Tap '>' once -> scrolls right smoothly, NEVER triggers nav click/route change, .is-prev STAYS hidden!
    const activeBefore = nav.querySelector('.action.active').textContent;
    const hashBefore = win.location.hash;
    nextBtn.click();
    assert.ok(curScrollLeft >= 200 && curScrollLeft < 570, `Expected mid scroll, got ${curScrollLeft}`);
    assert.equal(prevBtn.hidden, true, 'Mobile <=768px MUST keep .is-prev HIDDEN even after scrolling right');
    assert.equal(shell.classList.contains('has-overflow-left'), false);
    assert.equal(nextBtn.hidden, false, '.is-next stays visible while more items remain');
    assert.equal(navClickCount, 0, 'Clicking > must NOT bubble into #p4nav item click');
    assert.equal(nav.querySelector('.action.active').textContent, activeBefore, 'Active tab must NOT change');
    assert.equal(win.location.hash, hashBefore, 'Route hash must NOT change');

    // Tap '>' until reaching the end (Vé vui chơi / last item) -> auto-hides & disables
    nextBtn.click();
    nextBtn.click();
    assert.equal(curScrollLeft, 570, 'Repeated taps on > must reach the last item');
    assert.equal(nextBtn.hidden, true, '.is-next MUST auto-hide at right end');
    assert.equal(nextBtn.disabled, true);
    assert.equal(prevBtn.hidden, true, '.is-prev MUST remain hidden on mobile');
    assert.equal(shell.classList.contains('has-overflow-right'), false);

    // Manual swipe back left -> .is-next reappears, .is-prev stays hidden
    curScrollLeft = 140;
    nav.dispatchEvent(new win.Event('scroll'));
    assert.equal(nextBtn.hidden, false, '.is-next must reappear after swiping back');
    assert.equal(prevBtn.hidden, true, '.is-prev stays hidden on mobile during swipe');
  });

  // 3) Desktop 1280px keeps BOTH '<' and '>'
  await withDom('https://ctv.timestravel.vn/#hub', 1280, 860, async ({ win, doc, host }) => {
    win.matchMedia = (q) => ({ matches: /max-width:\s*768px/.test(q) ? win.innerWidth <= 768 : false });
    const nav = doc.createElement('nav');
    nav.id = 'p4nav';
    nav.className = 'p4nav tt-single-nav';
    host.appendChild(nav);

    let curScrollLeft = 0;
    Object.defineProperty(nav, 'clientWidth', { get: () => 900, configurable: true });
    Object.defineProperty(nav, 'scrollWidth', { get: () => 1400, configurable: true });
    Object.defineProperty(nav, 'scrollLeft', {
      get: () => curScrollLeft,
      set: (v) => { curScrollLeft = Math.max(0, Math.min(500, Number(v) || 0)); },
      configurable: true
    });
    nav.scrollTo = ({ left }) => {
      curScrollLeft = Math.max(0, Math.min(500, Number(left) || 0));
      nav.dispatchEvent(new win.Event('scroll'));
    };

    const sandbox = {
      $: (id) => doc.getElementById(id),
      window: win,
      document: doc,
      requestAnimationFrame: (cb) => cb(),
      setTimeout: (cb) => cb()
    };
    vm.runInNewContext(navBlockCode, sandbox);

    const shell = host.querySelector('.tt-nav-scroll-shell');
    const prevBtn = shell.querySelector('.tt-nav-scroll-btn.is-prev');
    const nextBtn = shell.querySelector('.tt-nav-scroll-btn.is-next');

    assert.equal(prevBtn.hidden, true);
    assert.equal(nextBtn.hidden, false);

    nextBtn.click();
    assert.equal(curScrollLeft, 260);
    assert.equal(prevBtn.hidden, false, 'Desktop >=769px MUST still show .is-prev after scrolling right');
    assert.equal(nextBtn.hidden, false);

    prevBtn.click();
    assert.equal(curScrollLeft, 0);
    assert.equal(prevBtn.hidden, true);
  });
});

test('M06 [2/4] TicketCatalogNormalizer: khử khối lặp mọi độ dài (k=8, k=10), tách inline bullet, khử lặp cấp dòng toàn cơ sở, khớp tab VÉ SUNWORLD gid=1577846474 & giữ nguyên mốc NCT 70', async () => {
  const norm = await importEsm('src', 'utils', 'TicketCatalogNormalizer.js');

  // 1) Block repeat with k=8 lines (exceeds legacy k<=6 cap) repeated 3x -> exact 8 lines
  const eightLines = Array.from({ length: 8 }, (_, i) => `• Quy định số ${i + 1}: Áp dụng theo điều khoản nguồn khu vui chơi`).join('\n');
  const repeated3x8 = [eightLines, eightLines, eightLines].join('\n');
  assert.equal(repeated3x8.split('\n').length, 24);
  const cleaned8 = norm.dedupeMultilineNoteText(repeated3x8);
  assert.equal(cleaned8, eightLines, 'Must deduplicate block length k=8 (beyond legacy 6-line cap)');
  assert.equal(norm.dedupeMultilineNoteText(cleaned8), cleaned8, 'Must be 100% idempotent');

  // 2) Block repeat with k=10 lines repeated 2x -> exact 10 lines
  const tenLines = Array.from({ length: 10 }, (_, i) => `Điều khoản ${i + 1}: Nội dung chi tiết số ${i + 1}`).join('\n');
  const cleaned10 = norm.dedupeMultilineNoteText(`${tenLines}\n${tenLines}`);
  assert.equal(cleaned10, tenLines, 'Must deduplicate block length k=10');

  // 3) Live IMG_14 Fansipan single-line inline `•` repeated 8x -> exact 2 lines separated by \n
  const fansipanInlineUnit = '• Dưới 1m miễn; 1m–1m39 giá TE; trên 1m40 giá NL (đúng 1m40 cần kiểm tra). Combo sử dụng cùng ngày. • Giá gộp NL/TE là giá chung trên ô gộp.';
  const fansipanInline8x = Array.from({ length: 8 }, () => fansipanInlineUnit).join(' ');
  const fansipanClean = norm.dedupeMultilineNoteText(fansipanInline8x);
  assert.equal(
    fansipanClean,
    '• Dưới 1m miễn; 1m–1m39 giá TE; trên 1m40 giá NL (đúng 1m40 cần kiểm tra). Combo sử dụng cùng ngày.\n• Giá gộp NL/TE là giá chung trên ô gộp.'
  );

  // 4) Live IMG_14 Bà Nà Hills inline `•` repeated 8x + long GHI CHÚ with conflicting NCT 70 wording -> 0 repeat & NCT 70 untouched
  const banaInlineUnit = '• Dưới 1m miễn vé vào cổng; TE 1m–1m40; NL trên 1m4. Mốc NCT 70 tuổi mâu thuẫn trong nguồn: kiểm tra và cần giấy tờ. • Combo cáp + buffet/voucher ẩm thực: cáp trong 3 ngày, F&B 1 lần. WOWPASS giá gộp: kiểm tra giá trước khi book.';
  const banaInline8x = Array.from({ length: 8 }, () => banaInlineUnit).join(' ');
  const banaLongNote = [
    "• CẦN GẮN Ý KIẾN Mâu thuẫn độ tuổi người cao tuổi ghi là 'trên 70 tuổi'; ghi chú gốc có cả 'từ 70 tuổi trở lên' và 'trên 70 tuổi'. Không tự chuẩn hóa mốc tuổi. GHI CHÚ: • Giá vé cho khách cao tuổi (CT) được áp dụng cho du khách từ 70 tuổi trở lên (có năm sinh từ 1955 trở về trước) và có giấy tờ tùy thân chứng minh năm sinh. • Người lớn (NL): cao trên 1m4 (trừ dịch vụ Trò chơi Máng trượt Trò chơi leo núi) • Người cao tuổi (NCT): trên 70 tuổi, tính từ năm sinh."
  ].join('\n');

  // 5) Park-wide line-level seen-set across multiple notes (partial overlap between Note 1 and Note 2)
  const partialOverlapNotes = [
    banaInline8x,
    '- Dưới 1m miễn vé vào cổng; TE 1m–1m40; NL trên 1m4. Mốc NCT 70 tuổi mâu thuẫn trong nguồn: kiểm tra và cần giấy tờ.\n• Quà tặng lưu niệm: Mũ/ áo mưa. Được ưu tiên xem show After Glow.',
    banaLongNote
  ];
  const dedupedParkList = norm.dedupeTicketNotesList(partialOverlapNotes);
  const allDedupedText = dedupedParkList.join('\n');
  assert.equal(
    allDedupedText.split('Dưới 1m miễn vé vào cổng').length - 1,
    1,
    'Line-level park seen-set must keep shared condition EXACTLY ONCE even with different bullet prefixes (- vs •)'
  );
  assert.ok(allDedupedText.includes('Quà tặng lưu niệm: Mũ/ áo mưa'), 'Unique clause from overlapping note MUST be preserved');
  assert.ok(allDedupedText.includes('từ 70 tuổi trở lên'), 'Must preserve NCT 70 wording verbatim');
  assert.ok(allDedupedText.includes('trên 70 tuổi'), 'Must preserve NCT 70 wording verbatim');
  assert.deepEqual(norm.dedupeTicketNotesList(dedupedParkList), dedupedParkList, 'dedupeTicketNotesList MUST be 100% idempotent');

  // 6) groupTicketNotesForDisplay categorizes into 4 clean groups with 0 duplicates and verbatim NCT 70
  const groups = norm.groupTicketNotesForDisplay(partialOverlapNotes);
  const groupKeys = groups.map((g) => g.key);
  assert.ok(groupKeys.includes('height_age'), 'Must group Chiều cao / độ tuổi');
  assert.ok(groupKeys.includes('inclusions'), 'Must group Bao gồm / không bao gồm');
  assert.ok(groupKeys.includes('packages'), 'Must group Gói riêng');
  const flatItems = groups.flatMap((g) => g.items);
  assert.equal(flatItems.filter((x) => x.includes('Dưới 1m miễn vé vào cổng')).length, 1);
  assert.ok(flatItems.some((x) => x.includes('từ 70 tuổi trở lên') && x.includes('trên 70 tuổi')), 'NCT 70 wording untouched');

  // 7) Safe Sun World tab matching ('VÉ SUNWORLD ' trailing space & gid=1577846474)
  assert.equal(norm.SUNWORLD_TICKETS_SHEET_GID, '1577846474');
  assert.equal(norm.isSunWorldSourceTab('VÉ SUNWORLD '), true);
  assert.equal(norm.isSunWorldSourceTab('VÉ SUNWORLD'), true);
  assert.equal(norm.isSunWorldSourceTab('1577846474'), true);
  assert.equal(norm.isSunWorldSourceTab({ sourceTab: 'VÉ SUNWORLD ', sourceGid: '1577846474' }), true);
  assert.equal(norm.isSunWorldSourceTab({ sourceGid: '1577846474' }), true);
  assert.equal(norm.isSunWorldSourceTab('VÉ VINWONDERS'), false);

  const normalizedSw = norm.normalizeTicketsCatalogV68([
    {
      id: 'tk-sw-bana',
      title: 'Sun World Bà Nà Hills',
      destination: 'Đà Nẵng',
      sourceTab: 'VÉ SUNWORLD ',
      sourceGid: '1577846474',
      notes: partialOverlapNotes,
      prices: [
        { label: 'Cáp treo NL', agencyPrice: 850000, retailPrice: 950000, detailNote: 'Ghi chú gói I24: Vé cáp treo khứ hồi trong ngày' },
        { label: 'Combo Cáp + Buffet NL', agencyPrice: 1180000, retailPrice: 1250000, detailNote: 'Ghi chú gói I26: Buffet trưa 10:30 - 15:00 tại Four Seasons' },
        { label: 'WOWPASS Silver', agencyPrice: 300000, retailPrice: 300000, detailNote: 'Ghi chú gói I28: Lối đi ưu tiên cáp treo khứ hồi' }
      ]
    }
  ]);
  assert.equal(normalizedSw.length, 1);
  assert.equal(normalizedSw[0].sourceTab, 'VÉ SUNWORLD');
  assert.equal(normalizedSw[0].sourceGid, '1577846474');
  assert.equal(normalizedSw[0].prices[0].agencyPrice, 850000);
  assert.equal(normalizedSw[0].prices[0].detailNote, 'Ghi chú gói I24: Vé cáp treo khứ hồi trong ngày');
  assert.equal(normalizedSw[0].prices[1].detailNote, 'Ghi chú gói I26: Buffet trưa 10:30 - 15:00 tại Four Seasons');
  assert.equal(normalizedSw[0].prices[2].detailNote, 'Ghi chú gói I28: Lối đi ưu tiên cáp treo khứ hồi');
});

test('M06 [3/4] TicketsViewV25 UI (Desktop & Mobile): TẤT CẢ khu Vé vui chơi tách bullet theo nhóm tiêu đề, 0 lặp, giữ gói riêng I24/I26/I28 & giá gốc & mốc NCT 70', async () => {
  const { createBenchmarkHub } = await importEsm('src', 'views', 'BenchmarkHub.js');

  const multiParkFixtures = [
    {
      id: 'tk-sw-fansipan',
      title: 'Sun World Fansipan Legend',
      destination: 'Sa Pa',
      sourceTab: 'VÉ SUNWORLD ',
      sourceGid: '1577846474',
      active: true,
      notes: [
        Array.from({ length: 8 }, () => '• Dưới 1m miễn; 1m–1m39 giá TE; trên 1m40 giá NL. • Giá gộp NL/TE là giá chung trên ô gộp.').join(' '),
        '• Xuất vé QR qua cổng trực tiếp theo ngày sử dụng.'
      ],
      prices: [
        { label: 'Cáp treo khứ hồi NL', agencyPrice: 802000, retailPrice: 850000, detailNote: 'I24: Cáp treo khứ hồi trong ngày' }
      ]
    },
    {
      id: 'tk-sw-bana',
      title: 'Sun World Bà Nà Hills',
      destination: 'Đà Nẵng',
      sourceTab: 'VÉ SUNWORLD ',
      sourceGid: '1577846474',
      active: true,
      notes: [
        Array.from({ length: 8 }, () => '• Dưới 1m miễn vé vào cổng; TE 1m–1m40; NL trên 1m4. Mốc NCT 70 tuổi mâu thuẫn trong nguồn: kiểm tra và cần giấy tờ. • Combo cáp + buffet: cáp trong 3 ngày, F&B 1 lần.').join(' '),
        "GHI CHÚ: • Khách cao tuổi áp dụng từ 70 tuổi trở lên và ghi chú gốc có cả 'trên 70 tuổi'. Không tự chuẩn hóa mốc tuổi. • Bao gồm các trò chơi Fantasy Park (trừ trò chơi có thưởng)."
      ],
      prices: [
        { label: 'Combo Cáp + Buffet NL', agencyPrice: 1180000, retailPrice: 1250000, detailNote: 'I26: Bao gồm buffet trưa Four Seasons' },
        { label: 'WOWPASS Gold', agencyPrice: 500000, retailPrice: 500000, detailNote: 'I28: Lối đi ưu tiên toàn tuyến' }
      ]
    },
    {
      id: 'tk-sw-honthom',
      title: 'Sun World Hòn Thơm',
      destination: 'Phú Quốc',
      sourceTab: 'VÉ SUNWORLD ',
      sourceGid: '1577846474',
      active: true,
      notes: [
        Array.from({ length: 3 }, () => [
          '• Dưới 1m miễn phí cáp treo Hòn Thơm.',
          '• Trẻ em 1m–1m4 tính vé trẻ em.',
          '• Người lớn trên 1m4 tính vé người lớn.',
          '• Bao gồm công viên nước Aquatopia và Exotica.',
          '• Xuất mã QR theo ngày sử dụng đã chọn.',
          '• Không hoàn hủy sau khi xuất mã vé.',
          '• Giờ vận hành cáp treo 09:00 - 17:00.'
        ].join('\n')).join('\n')
      ],
      prices: [
        { label: 'Cáp treo Hòn Thơm NL', agencyPrice: 600000, retailPrice: 650000, detailNote: 'I29: Cáp treo 2 chiều + Aquatopia' }
      ]
    },
    {
      id: 'tk-sw-halong',
      title: 'Sun World Hạ Long',
      destination: 'Hạ Long',
      sourceTab: 'VÉ SUNWORLD ',
      sourceGid: '1577846474',
      active: true,
      notes: [
        '• Dưới 1m miễn phí; 1m–1m4 tính giá TE; trên 1m4 giá NL. • Dưới 1m miễn phí; 1m–1m4 tính giá TE; trên 1m4 giá NL. • Xuất QR trực tiếp tại cổng.'
      ],
      prices: [
        { label: 'Cáp treo Nữ Hoàng NL', agencyPrice: 340000, retailPrice: 360000, detailNote: 'I30: Vé cáp treo Nữ Hoàng + Đồi Mặt Trời' }
      ]
    },
    {
      id: 'tk-vin-pq',
      title: 'VinWonders Phú Quốc',
      destination: 'Phú Quốc',
      sourceTab: 'VÉ VINWONDERS',
      active: true,
      notes: [
        '• Trẻ em dưới 1m miễn phí vào cổng.\n• Không hoàn hủy sau khi xuất vé QR VinWonders.',
        '• Trẻ em dưới 1m miễn phí vào cổng.\n• Combo VinWonders & Safari dùng trong cùng 01 ngày.'
      ],
      prices: [
        { label: 'Vé vào cửa VinWonders NL', agencyPrice: 802000, retailPrice: 850000 }
      ]
    }
  ];

  // Desktop verification across ALL 5 parks
  await withDom('https://ctv.timestravel.vn/#hub', 1280, 860, async ({ doc, host }) => {
    const hub = createBenchmarkHub(host, { isMobileViewport: () => false });
    hub.setData({
      hotels: [],
      siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [], tickets: multiParkFixtures, incentives: {} }
    });
    hub.setTab('tickets');
    await settle(25);

    for (const park of multiParkFixtures) {
      hub.openTicket(park.id);
      const toggleBtn = host.querySelector(`[data-tt-tkv2-park-notes-toggle="${park.id}"]`);
      const fullBox = host.querySelector(`[data-tt-tkv2-park-notes-full="${park.id}"]`);
      assert.ok(toggleBtn && fullBox, `Park ${park.id} must have Điều kiện / Ghi chú chung`);

      toggleBtn.click();
      assert.equal(fullBox.hidden, false, `Park ${park.id} notes must expand inline`);
      assert.equal(doc.querySelectorAll('dialog[open]').length, 0, 'Must expand inline without modal');

      const groupedWrap = fullBox.querySelector('[data-tt-tkv25-notes-grouped="1"]');
      assert.ok(groupedWrap, `Park ${park.id} must render grouped bullet wrapper`);
      const bullets = [...groupedWrap.querySelectorAll('li.tt-tkv25-note-bullet')].map((li) => li.textContent.trim());
      assert.ok(bullets.length >= 2, `Park ${park.id} must split regulations into multiple bullet lines`);
      // Verify 0 duplicate bullets inside this park
      const normSet = new Set(bullets.map((b) => b.toLowerCase()));
      assert.equal(normSet.size, bullets.length, `Park ${park.id} MUST have 0 duplicate bullet lines`);
    }

    // Specific verification on Bà Nà Hills: NCT 70 verbatim + package notes I26/I28 + original prices
    hub.openTicket('tk-sw-bana');
    const banaFull = host.querySelector('[data-tt-tkv2-park-notes-full="tk-sw-bana"]');
    assert.equal(banaFull.hidden, false);
    assert.equal(banaFull.textContent.split('Dưới 1m miễn vé vào cổng').length - 1, 1);
    assert.ok(banaFull.textContent.includes('từ 70 tuổi trở lên'));
    assert.ok(banaFull.textContent.includes('trên 70 tuổi'));

    const banaRows = [...host.querySelectorAll('[data-tt-tkv2-row]')];
    assert.equal(banaRows.length, 2);
    assert.match(banaRows[0].textContent, /1\.180\.000đ/);
    assert.match(banaRows[0].textContent, /1\.250\.000đ/);
    banaRows[0].querySelector('[data-tt-tkv2-detail-toggle]').click();
    assert.equal(banaRows[0].querySelector('[data-tt-tkv2-detail-body]').textContent.trim(), 'I26: Bao gồm buffet trưa Four Seasons');
    banaRows[1].querySelector('[data-tt-tkv2-detail-toggle]').click();
    assert.equal(banaRows[1].querySelector('[data-tt-tkv2-detail-body]').textContent.trim(), 'I28: Lối đi ưu tiên toàn tuyến');
  });

  // Mobile 375px verification on Bà Nà Hills & Hòn Thơm
  await withDom('https://ctv.timestravel.vn/#hub', 375, 812, async ({ doc, host }) => {
    const hub = createBenchmarkHub(host, { isMobileViewport: () => true });
    hub.setData({
      hotels: [],
      siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [], tickets: multiParkFixtures, incentives: {} }
    });
    hub.setTab('tickets');
    await settle(25);

    host.querySelector('[data-tt-tkv2-park="tk-sw-honthom"] .tt-tkv2-park-trigger').click();
    const toggleBtn = host.querySelector('[data-tt-tkv2-park-notes-toggle="tk-sw-honthom"]');
    const fullBox = host.querySelector('[data-tt-tkv2-park-notes-full="tk-sw-honthom"]');
    toggleBtn.click();
    assert.equal(fullBox.hidden, false);
    assert.equal(doc.querySelectorAll('dialog[open]').length, 0);
    const bullets = [...fullBox.querySelectorAll('li.tt-tkv25-note-bullet')];
    assert.equal(bullets.length, 7, 'Hòn Thơm 7-line block repeated 3x (21 lines) MUST collapse to exact 7 clean bullet lines on Mobile');
    assert.equal(fullBox.textContent.split('Dưới 1m miễn phí cáp treo Hòn Thơm').length - 1, 1);
  });
});

test('Hygiene [4/4] 0 Unicode Emoji, 0 External CDN, 0 Ops imports across all owned files', () => {
  const ownedFiles = [
    ['assets', 'prompt4.css'],
    ['assets', 'prompt4.js'],
    ['src', 'utils', 'TicketCatalogNormalizer.js'],
    ['src', 'views', 'TicketsViewV25.js'],
    ['tests', 'v61151_t33_b2_mobile_tk.test.cjs']
  ];
  const opsImportRe = /(?:import\s+[^;\n]*['"][^'"]*(?:\/ops\/|VisualEditor\.js|LoyaltyAdminPanel\.js)['"]|import\s*\(\s*['"][^'"]*(?:\/ops\/|VisualEditor\.js|LoyaltyAdminPanel\.js)['"]\s*\))/;

  for (const parts of ownedFiles) {
    const rel = parts.join('/');
    const src = readRepo(...parts);
    const em = src.match(STRICT_EMOJI_RE);
    assert.equal(em, null, `Unicode Emoji "${em?.[0]}" forbidden in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `External CDN forbidden in ${rel}`);
    if (rel.startsWith('src/')) {
      assert.equal(opsImportRe.test(src), false, `Ops/VisualEditor import forbidden in CTV file ${rel}`);
    }
  }
});
