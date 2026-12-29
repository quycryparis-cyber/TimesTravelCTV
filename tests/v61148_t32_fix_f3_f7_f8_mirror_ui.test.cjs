'use strict';

/**
 * Times Travel CTV v6.11.48 (Thẻ 32 — Fix F3, F7, F8 1:1 Mirror & UI)
 * Verification suite:
 *  - F3 (M10 Điểm & Hạng): 0-point tiles NEVER glow green on load or when clicked (.is-insufficient.is-selected),
 *    clear shortfall message, only .is-eligible tiles highlight & unlock redeem, tierPoints unchanged.
 *  - F7 (Vé vui chơi): Fansipan/Bà Nà 16-line (2x8) repeat -> exact 2 lines with `\n` (idempotent),
 *    strip "HẾT HẠN" / "Chưa rõ kỳ · Hỏi Sales", cross-note containment dedup, 0 "[object Object]",
 *    Edge API defense-in-depth, TicketsViewV25 0 double mirrorTextBlocks & preview hides when expanded.
 *  - F8 (Bảng giá KS 1:1 Mirror): LE CHAMP TÚ LỆ 4* (Nhà Chan + BẢN THUNG + BẢN AN) coalesces into 1 table
 *    preserving sub-area bg/fg/b/i/fs/ff/a and restoring m:1 markup on 100% room prices;
 *    "Đơn vị tính" appears ONCE at program end; banner/text_block styles & bold after "Điều kiện áp dụng:" preserved;
 *    CSS never overrides Sheet font-family / pre-wrap / font-size.
 *  - Hygiene: 0 Unicode Emoji, 0 External CDN, 0 Ops imports in CTV modules.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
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

test('F3 [1/5] M10 Điểm & Hạng: 0 điểm KHÔNG sáng xanh ô nào (kể cả khi bấm is-selected); chỉ .is-eligible mới nổi bật & mở đổi', async () => {
  const ctvHub = await importEsm('src', 'views', 'CtvHub.js');
  const css = readRepo('assets', 'prompt4.css');

  // CSS contract: .is-insufficient.is-selected MUST stay muted neutral (opacity <= 0.72, #F8F9F7, dashed #94A3B8), NEVER opacity:1 / #F2F8F5 / #1E614E
  const insufSelMatch = /\.tt-loy-m10-redeem-tile\.is-insufficient\.is-selected\{([^}]*)\}/.exec(css);
  assert.ok(insufSelMatch, 'Must define .tt-loy-m10-redeem-tile.is-insufficient.is-selected rule');
  const insufSelBody = insufSelMatch[1];
  assert.doesNotMatch(insufSelBody, /opacity\s*:\s*1\b/i, 'Insufficient selected tile MUST NOT set opacity: 1');
  assert.doesNotMatch(insufSelBody, /#F2F8F5/i, 'Insufficient selected tile MUST NOT use eligible mint background #F2F8F5');
  assert.doesNotMatch(insufSelBody, /#1E614E/i, 'Insufficient selected tile MUST NOT use brand green border #1E614E');
  assert.match(insufSelBody, /opacity\s*:\s*0?\.72\b/i);
  assert.match(insufSelBody, /background\s*:\s*#F8F9F7/i);
  assert.match(insufSelBody, /#94A3B8|#CBD5E1/i);

  const nowMs = Date.parse('2027-02-10T05:00:00Z');

  // Case A: 0 điểm -> 4 tiles rendered, ALL .is-insufficient, ZERO auto-selected on initial load!
  await withDom('https://ctv.timestravel.vn/#hub', 375, 812, async ({ win, host }) => {
    const store = ctvHub.createCtvStore(win.localStorage);
    ctvHub.renderCtvCorner(host, {
      store,
      hotels: [],
      initialTab: 'rewards',
      nowMs,
      loyaltyDetail: { summary: { tierPoints: 0, usablePoints: 0, pendingPoints: 0, pointDebt: 0 } }
    });

    const tiles = [...host.querySelectorAll('[data-redeem-tier-points]')];
    assert.equal(tiles.length, 4);
    assert.ok(tiles.every((t) => t.classList.contains('is-insufficient') && !t.classList.contains('is-eligible')));
    assert.ok(tiles.every((t) => !t.classList.contains('is-selected') && t.getAttribute('aria-pressed') === 'false'),
      'At 0 points, NO insufficient tile should be auto-selected on initial load');
    assert.equal(host.querySelector('[data-ctv-redeem-trigger-btn]'), null);
    assert.equal(
      host.querySelector('[data-ctv-redeem-shortfall="1"]').textContent.trim(),
      'Bạn cần thêm 50 điểm để đổi voucher 50.000đ.'
    );

    // Click 150.000đ tile -> gets is-insufficient + is-selected (still NOT eligible), shortfall updates, CTA still disabled/absent
    tiles[2].click();
    const updatedTiles = [...host.querySelectorAll('[data-redeem-tier-points]')];
    assert.equal(updatedTiles[2].classList.contains('is-insufficient'), true);
    assert.equal(updatedTiles[2].classList.contains('is-selected'), true);
    assert.equal(updatedTiles[2].classList.contains('is-eligible'), false);
    assert.equal(updatedTiles[2].getAttribute('aria-pressed'), 'true');
    assert.equal(
      host.querySelector('[data-ctv-redeem-shortfall="1"]').textContent.trim(),
      'Bạn cần thêm 150 điểm để đổi voucher 150.000đ.'
    );
    assert.equal(host.querySelector('[data-ctv-redeem-trigger-btn]'), null);
  });

  // Case B: 80 điểm -> 50k auto-selected (.is-eligible.is-selected), redeem drops usable to 30 -> tierPoints stays 80 & 0 selected insufficient tiles
  await withDom('https://ctv.timestravel.vn/#hub', 1280, 860, async ({ win, host }) => {
    const store = ctvHub.createCtvStore(win.localStorage);
    ctvHub.renderCtvCorner(host, {
      store,
      hotels: [],
      initialTab: 'rewards',
      nowMs,
      loyaltyDetail: { summary: { tierPoints: 80, usablePoints: 80, pendingPoints: 0, pointDebt: 0 } },
      onRedeemVoucher: async () => ({ ok: true, voucherCode: 'TTVC-F3-50' })
    });

    const t50 = host.querySelector('[data-redeem-tier-points="50"]');
    assert.equal(t50.classList.contains('is-eligible'), true);
    assert.equal(t50.classList.contains('is-selected'), true);
    assert.ok(host.querySelector('[data-ctv-redeem-trigger-btn="1"]'));

    host.querySelector('[data-ctv-redeem-trigger-btn="1"]').click();
    host.querySelector('[data-ctv-redeem-confirm-btn="1"]').click();
    await settle(30);

    assert.match(host.querySelector('[data-ctv-loyalty-stat="tier-points"]').textContent, /80 điểm xếp hạng/);
    const afterTiles = [...host.querySelectorAll('[data-redeem-tier-points]')];
    assert.ok(afterTiles.every((t) => t.classList.contains('is-insufficient') && !t.classList.contains('is-selected')));
    assert.equal(host.querySelector('[data-ctv-redeem-trigger-btn]'), null);
  });
});

test('F7 [2/5] Vé vui chơi Normalizer + Edge API: khử lặp 16 dòng (2x8) -> đúng 2 dòng có \\n, lọc HẾT HẠN, khử lặp chéo Bà Nà, 0 [object Object]', async () => {
  const norm = await importEsm('src', 'utils', 'TicketCatalogNormalizer.js');
  const edge = await importEsm('functions', 'api', 'catalog-edge.js');

  // 1) Fansipan 16-line = 2 lines x 8 repeats (live Sun World bug)
  const twoLines = '• Dưới 1m miễn; 1m–1m39 giá TE; từ 1m4 tính NL.\n• Giá gộp NL/TE là giá chung trên ô gộp.';
  const repeated8x = Array.from({ length: 8 }, () => twoLines).join('\n');
  assert.equal(repeated8x.split('\n').length, 16);

  const cleaned = norm.dedupeMultilineNoteText(repeated8x);
  assert.equal(cleaned, twoLines, '16-line (2x8) note MUST collapse to exact 2 lines with \\n preserved');
  assert.equal(cleaned.split('\n').length, 2);
  assert.equal(norm.dedupeMultilineNoteText(cleaned), cleaned, 'dedupeMultilineNoteText MUST be 100% idempotent');

  // 2) Multi-line block repeat (k = 4 lines x 3) + status garbage lines stripped
  const fourLineBlock = 'Dòng 1: Giờ mở cửa 08:00\nDòng 2: Quét QR tại cổng\nDòng 3: Không hoàn hủy\nDòng 4: Liên hệ Sales nếu đổi ngày';
  const garbageAndRepeat = [
    'HẾT HẠN',
    'HẾT HẠN · Giá chung',
    'Chưa rõ kỳ · Hỏi Sales',
    fourLineBlock,
    fourLineBlock,
    fourLineBlock
  ].join('\n');
  assert.equal(norm.dedupeMultilineNoteText(garbageAndRepeat), fourLineBlock);

  // 3) Bà Nà Hills cross-note containment dedup + normalizeTicketsCatalogV68 preserves \n
  const banaNotesRaw = [
    'HẾT HẠN',
    'Combo Cáp treo + Buffet trưa: áp dụng 10:30 - 15:00 tại nhà hàng Four Seasons',
    'WOWPASS Silver: lối đi ưu tiên cáp treo khứ hồi',
    repeated8x,
    [
      'GHI CHÚ BÀ NÀ HILLS:',
      '• Combo Cáp treo + Buffet trưa: áp dụng 10:30 - 15:00 tại nhà hàng Four Seasons',
      '• WOWPASS Silver: lối đi ưu tiên cáp treo khứ hồi',
      '• Áp dụng xuất vé QR điện tử theo ngày sử dụng'
    ].join('\n')
  ];
  const normalizedParks = norm.normalizeTicketsCatalogV68([
    {
      id: 'tk-sw-bana',
      title: 'SunWorld Bà Nà Hill',
      destination: 'Đà Nẵng',
      sourceTab: 'VÉ SUNWORLD',
      notes: banaNotesRaw,
      prices: [
        { label: 'Cáp treo NL', agencyPrice: 850000, retailPrice: 950000 }
      ]
    }
  ]);
  assert.equal(normalizedParks.length, 1);
  const bana = normalizedParks[0];
  assert.equal(bana.notes.length, 2, 'Should keep 2 deduplicated blocks (2-line quick note + full GHI CHÚ), dropping HẾT HẠN and redundant snippets');
  assert.equal(bana.notes[0], twoLines, 'normalizeTicketsCatalogV68 MUST preserve \\n in notes');
  assert.ok(bana.notes[1].includes('\n'), 'Full GHI CHÚ block MUST preserve \\n');
  assert.equal(bana.notes.some((n) => /HẾT HẠN/i.test(n)), false);

  // 4) extractParkQuickNotes with mirrorNorm text_block object lines -> ZERO "[object Object]"
  const mirrorNorm = {
    mv: 2,
    sp: [{}],
    blocks: [
      {
        type: 'text_block',
        lines: [
          { t: '• Dưới 1m miễn; 1m–1m39 giá TE; từ 1m4 tính NL.', b: 1 },
          { t: '• Giá gộp NL/TE là giá chung trên ô gộp.', b: 0 }
        ]
      }
    ]
  };
  const qn = norm.extractParkQuickNotes(bana, mirrorNorm);
  assert.equal(qn.fullNotes.some((x) => x.includes('[object Object]')), false, 'MUST NEVER produce "[object Object]"');
  assert.equal(qn.quickSummary.length, 2);
  assert.equal(qn.quickSummary[0], '• Dưới 1m miễn; 1m–1m39 giá TE; từ 1m4 tính NL.');
  assert.equal(qn.quickSummary[1], '• Giá gộp NL/TE là giá chung trên ô gộp.');

  // 5) Edge API defense-in-depth on public_bundle / tickets payload
  const edgeNormalized = edge.normalizeKkdayCtvTicketPricing([
    {
      id: 'tk-sw-fansipan',
      title: 'Sun World Fansipan Legend',
      destination: 'Sa Pa',
      sourceTab: 'VÉ SUNWORLD',
      notes: ['HẾT HẠN', 'Chưa rõ kỳ · Hỏi Sales', repeated8x],
      prices: [
        { label: 'Cáp treo Fansipan (NL)', agencyPrice: 802000, retailPrice: 850000 }
      ]
    }
  ]);
  assert.equal(edgeNormalized[0].notes.length, 1);
  assert.equal(edgeNormalized[0].notes[0], twoLines);
});

test('F7 [3/5] TicketsViewV25: 0 lặp 2 lần mirrorTextBlocks, 0 [object Object], giữ xuống dòng & ẩn previewBox khi mở rộng', async () => {
  await withDom('https://ctv.timestravel.vn/#hub', 1280, 860, async ({ host }) => {
    const { createBenchmarkHub } = await importEsm('src', 'views', 'BenchmarkHub.js');
    const twoLines = '• Dưới 1m miễn; 1m–1m39 giá TE.\n• Giá gộp NL/TE là giá chung trên ô gộp.';
    const repeated8x = Array.from({ length: 8 }, () => twoLines).join('\n');

    const hub = createBenchmarkHub(host, {
      isMobileViewport: () => false,
      loadTicketMirror: async () => ({
        sheetMirror: {
          mv: 2,
          sp: [{}],
          blocks: [
            {
              type: 'text_block',
              lines: [
                { t: repeated8x, b: 0 }
              ]
            }
          ]
        }
      })
    });
    hub.setData({
      hotels: [],
      siteContent: {
        design: { heroEnabled: false },
        deals: [],
        inventory: [],
        landtours: [],
        tickets: [
          {
            id: 'tk-sw-fansipan',
            title: 'Sun World Fansipan Legend',
            destination: 'Sa Pa',
            mirrorDocId: 'ticket_fansipan',
            active: true,
            notes: [repeated8x, 'HẾT HẠN · Giá chung'],
            prices: [
              { label: 'Cáp treo khứ hồi (NL)', agencyPrice: 802000, retailPrice: 850000 }
            ]
          }
        ],
        incentives: {}
      }
    });
    hub.setTab('tickets');
    await settle(40);
    // Re-open park now that ticketMirrorCache is hydrated with mirror text_block
    hub.openTicket('tk-sw-fansipan');

    const previewBox = host.querySelector('[data-tt-tkv2-park-notes-preview="tk-sw-fansipan"]');
    const fullBox = host.querySelector('[data-tt-tkv2-park-notes-full="tk-sw-fansipan"]');
    const toggleBtn = host.querySelector('[data-tt-tkv2-park-notes-toggle="tk-sw-fansipan"]');
    assert.ok(previewBox && fullBox && toggleBtn);

    // Collapsed initially: preview visible, full hidden
    assert.equal(previewBox.hidden, false);
    assert.equal(fullBox.hidden, true);
    assert.equal(previewBox.textContent.includes('[object Object]'), false);

    // Expand -> previewBox hides (no duplicate first 2 lines), fullBox renders mirrorTextBlocks ONCE (0 ul duplicate!)
    toggleBtn.click();
    assert.equal(previewBox.hidden, true, 'previewBox MUST hide when notesExpanded === true');
    assert.equal(fullBox.hidden, false);
    assert.equal(fullBox.textContent.includes('[object Object]'), false);
    assert.equal(fullBox.textContent.includes('HẾT HẠN'), false);

    const occurrences = fullBox.textContent.split('Dưới 1m miễn').length - 1;
    assert.equal(occurrences, 1, `Expected "Dưới 1m miễn" to appear EXACTLY ONCE in fullBox, got ${occurrences}`);
    assert.equal(fullBox.querySelectorAll('.tt-mirror-text-block').length, 1);
    assert.equal(fullBox.querySelectorAll('ul.tt-policy-list').length, 0, 'Must NOT duplicate mirrorTextBlocks into ul.tt-policy-list');
  });
});

test('F8 [4/5] LE CHAMP TÚ LỆ 4* 1:1 Mirror Coalescer + m:1 restore + Đơn vị tính 1 lần ở cuối + applyCellStyle & renderMirrorTextBlock', async () => {
  const mirror = await importEsm('src', 'utils', 'sheetMirrorRenderer.js');
  const { createBenchmarkHub } = await importEsm('src', 'views', 'BenchmarkHub.js');
  const css = readRepo('assets', 'prompt4.css');

  // 1) CSS contracts: no !important on font-family overriding Sheet inline fontFamily, pre-wrap on sticky col 0, no 10.5px !important on td/th
  assert.doesNotMatch(css, /\.tt-sheet-table\s+td[\s\S]{0,120}font-family:[^;]*!important/i, 'CSS MUST NOT force !important font-family over Sheet td');
  assert.match(css, /\.tt-sticky-room-table\s+\.tt-sticky-room-col\{[^}]*white-space:\s*pre-wrap\s*!important/i);
  assert.doesNotMatch(css, /\.tt-sticky-room-table\.tt-sticky-compact\s+td[\s\S]{0,120}font-size:\s*10\.5px\s*!important/i);

  // 2) LE CHAMP TÚ LỆ 4* split payload: Nhà Chan + section_header(BẢN THUNG) + table(no m:1) + program_banner(BẢN AN) + table(no m:1) + policy table
  const leChampSheetMirror = {
    mv: 2,
    sp: [
      {},
      { bg: '#C2185B', fg: '#FFFFFF', b: 1, a: 'c', fs: 10, ff: 'Times New Roman' },
      { bg: '#FFFFFF', fg: '#111827', a: 'l', fs: 10, ff: 'Times New Roman' },
      { bg: '#FFFFFF', fg: '#9B1449', b: 1, a: 'c', fs: 10, ff: 'Times New Roman' }
    ],
    blocks: [
      {
        type: 'program_banner',
        text: 'Bảng giá phòng Le Champ Tú Lệ 4* 2026',
        bg: '#1E3A5F',
        fg: '#FFFFFF',
        a: 'l',
        fs: 12,
        ff: 'Times New Roman',
        b: 1
      },
      {
        type: 'table',
        isRoomRateTable: true,
        hr: 1,
        cw: [180, 90, 110, 110],
        rows: [
          [
            { c: 0, t: 'HẠNG PHÒNG', s: 1 },
            { c: 1, t: 'SỐ KHÁCH', s: 1 },
            { c: 2, t: 'CN - T5\n01/04/2026 - 31/10/2026', s: 1 },
            { c: 3, t: 'T6 - T7', s: 1 }
          ],
          [
            { c: 0, t: 'Nhà Chan', cs: 4, s: 1 }
          ],
          [
            { c: 0, t: 'Bungalow Nhà Chan\n(View suối)', s: 2 },
            { c: 1, t: '2 NL', s: 2 },
            { c: 2, t: '1.850.000', m: 1, n: 1850000, u: 'VND/room/night', s: 3 },
            { c: 3, t: '2.150.000', m: 1, n: 2150000, u: 'VND/room/night', s: 3 }
          ]
        ]
      },
      {
        type: 'section_header',
        text: 'BẢN THUNG',
        bg: '#FCE4EC',
        fg: '#7D1643',
        b: 1,
        i: 1,
        a: 'l',
        fs: 11,
        ff: 'Times New Roman'
      },
      {
        type: 'table',
        isRoomRateTable: false,
        hr: 0,
        cw: [180, 90, 110, 110],
        rows: [
          [
            { c: 0, t: 'Bungalow Bản Thung', s: 2 },
            { c: 1, t: '2 NL', s: 2 },
            { c: 2, t: '2.200.000', s: 3 },
            { c: 3, t: '2.500.000', s: 3 }
          ]
        ]
      },
      {
        type: 'program_banner',
        text: 'BẢN AN',
        bg: '#FFF3CD',
        fg: '#5C3D00',
        b: 1,
        a: 'c',
        fs: 11
      },
      {
        type: 'table',
        isRoomRateTable: false,
        hr: 0,
        cw: [180, 90, 110, 110],
        rows: [
          [
            { c: 0, t: 'Villa Bản An', s: 2 },
            { c: 1, t: '4 NL', s: 2 },
            { c: 2, t: '4.100.000', s: 3 },
            { c: 3, t: '4.600.000', s: 3 }
          ]
        ]
      },
      {
        type: 'section_header',
        text: 'Chính sách phụ thu trẻ em',
        bg: '#E8F5E9',
        fg: '#1B5E20',
        a: 'l'
      },
      {
        type: 'table',
        isRoomRateTable: false,
        hr: 1,
        rows: [
          [{ c: 0, t: 'ĐỐI TƯỢNG', s: 1 }, { c: 1, t: 'PHỤ THU', s: 1 }],
          [{ c: 0, t: 'Trẻ em 6-11 tuổi', s: 2 }, { c: 1, t: '350.000', s: 3 }]
        ]
      }
    ]
  };

  const coalesced = mirror.normalizeSheetMirrorPayload(leChampSheetMirror);
  // Expect: [program_banner, ONE merged room table, section_header(Chính sách), policy table]
  assert.equal(coalesced.blocks.length, 4, `Expected 4 blocks after coalescing Nhà Chan + BẢN THUNG + BẢN AN, got ${coalesced.blocks.length}`);
  assert.equal(coalesced.blocks[0].type, 'program_banner');
  assert.equal(coalesced.blocks[1].type, 'table');
  assert.equal(coalesced.blocks[1].isRoomRateTable, true);
  assert.equal(coalesced.blocks[2].type, 'section_header');
  assert.equal(coalesced.blocks[2].text, 'Chính sách phụ thu trẻ em');
  assert.equal(coalesced.blocks[3].type, 'table');

  // Verify merged table rows: 1 hdr + Nhà Chan + row + BẢN THUNG + row + BẢN AN + row = 7 rows
  const mergedTbl = coalesced.blocks[1];
  assert.equal(mergedTbl.rows.length, 7);
  const banThungCell = mergedTbl.rows[3][0];
  assert.equal(banThungCell.t, 'BẢN THUNG');
  assert.equal(banThungCell.cs, 4);
  const banThungStyle = coalesced.sp[banThungCell.s];
  assert.equal(banThungStyle.bg, '#FCE4EC');
  assert.equal(banThungStyle.fg, '#7D1643');
  assert.equal(banThungStyle.b, 1);
  assert.equal(banThungStyle.i, 1);
  assert.equal(banThungStyle.a, 'l');
  assert.equal(banThungStyle.fs, 11);
  assert.equal(banThungStyle.ff, 'Times New Roman');

  // Verify m:1 restored on 100% of room price cells across Nhà Chan, BẢN THUNG, BẢN AN
  const allM1Prices = mergedTbl.rows
    .flat()
    .filter((c) => c && c.m === 1 && Number.isSafeInteger(c.n))
    .map((c) => c.n);
  assert.deepEqual(allM1Prices, [1850000, 2150000, 2200000, 2500000, 4100000, 4600000]);

  // 3) Render full hotel in BenchmarkHub -> Đơn vị tính ONCE at bottom of room table, markup updates all 6 prices, banner styles exact
  await withDom('https://ctv.timestravel.vn/#hub', 1280, 860, async ({ doc, host }) => {
    const hotelSummary = {
      id: 'ht-lechamp',
      hotelName: 'LE CHAMP TÚ LỆ 4*',
      province: 'Yên Bái',
      stars: 4,
      minPrice: 1850000,
      hasDetail: true
    };
    const hotelFull = {
      ...hotelSummary,
      programs: [],
      sheetMirror: leChampSheetMirror
    };
    const hub = createBenchmarkHub(host, {
      isMobileViewport: () => false,
      loadDetail: async () => hotelFull
    });
    hub.setData({
      hotels: [hotelSummary],
      siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [], tickets: [], incentives: {} }
    });
    hub.openHotel('ht-lechamp');
    await settle(40);

    const mirrorWrap = host.querySelector('.tt-sheet-mirror-wrap');
    assert.ok(mirrorWrap);

    // Program banner honors Sheet bg/fg/align/font/casing (textTransform: none)
    const progBanner = mirrorWrap.querySelector('.tt-mirror-prog-banner');
    assert.ok(progBanner);
    assert.equal(progBanner.style.textAlign, 'left');
    const progH2 = progBanner.querySelector('h2');
    assert.equal(progH2.style.textTransform, 'none');
    assert.match(progH2.style.fontFamily, /Times New Roman/i);

    // Footnote "Đơn vị tính: VNĐ/phòng/đêm" appears ONCE, right after merged room table (NOT between Nhà Chan & BẢN THUNG!)
    const footnotes = [...mirrorWrap.querySelectorAll('.tt-table-footnote')];
    assert.equal(footnotes.length, 1, 'Đơn vị tính MUST appear exactly ONCE at bottom of room table');
    assert.match(footnotes[0].textContent, /Đơn vị tính:\s*VNĐ\/phòng\/đêm/);

    // Verify all 6 room prices are data-base-price and update live with +200.000đ markup
    const priceCells = [...mirrorWrap.querySelectorAll('td[data-base-price]')];
    assert.equal(priceCells.length, 6);
    mirror.applyMarkupToMirrorContainer(mirrorWrap, 200000);
    assert.deepEqual(
      priceCells.map((td) => td.textContent),
      ['2.050.000', '2.350.000', '2.400.000', '2.700.000', '4.300.000', '4.800.000']
    );

    // Header cell with date keeps white-space: pre-wrap (preserves \n!)
    const dateHdrTh = mirrorWrap.querySelector('th.tt-hdr-date-cell');
    assert.ok(dateHdrTh);
    assert.equal(dateHdrTh.style.whiteSpace, 'pre-wrap', 'Header date cell MUST preserve white-space: pre-wrap');

    // Body short cell without explicit align stays left-aligned (not randomly forced center!)
    const renderedPlain = mirror.renderSheetMirrorTable(
      {
        type: 'table',
        hr: 1,
        rows: [
          [{ c: 0, t: 'Hạng phòng', s: 0 }, { c: 1, t: 'Ghi chú', s: 0 }],
          [{ c: 0, t: 'Deluxe', s: 0 }, { c: 1, t: '2 NL + 1 TE', s: 0 }]
        ]
      },
      [{}],
      { document: doc, containerWidth: 600 }
    );
    const shortBodyTd = renderedPlain.table.querySelectorAll('tbody td')[1];
    assert.equal(shortBodyTd.style.textAlign, 'left', 'Default body short text without explicit align MUST NOT be force-centered');
    renderedPlain.destroy();

    // renderMirrorTextBlock honors bg/fg/a/b/i/fs/ff AND keeps ln.b === 1 bold even after "Điều kiện áp dụng:"
    const tb = mirror.renderMirrorTextBlock(doc, [
      { t: 'Điều kiện áp dụng:', b: 1 },
      { t: '- Áp dụng cho đặt phòng lẻ', b: 0 },
      {
        t: 'LƯU Ý QUAN TRỌNG VỀ HỦY PHÒNG:',
        b: 1,
        i: 1,
        bg: '#FFF3CD',
        fg: '#8B0000',
        a: 'c',
        fs: 11,
        ff: 'Times New Roman'
      }
    ]);
    const ps = [...tb.querySelectorAll('p')];
    assert.equal(ps.length, 3);
    assert.equal(ps[1].style.fontWeight, '400', 'Normal condition item stays 400');
    assert.equal(ps[2].classList.contains('tt-mt-bold'), true, 'Bold line after Điều kiện áp dụng MUST keep .tt-mt-bold');
    assert.equal(ps[2].style.fontWeight, '700', 'Bold line after Điều kiện áp dụng MUST keep fontWeight 700');
    assert.equal(ps[2].style.fontStyle, 'italic');
    assert.equal(ps[2].style.textAlign, 'center');
    assert.equal(ps[2].style.fontSize, '11pt');
    assert.match(ps[2].style.fontFamily, /Times New Roman/i);
    assert.ok(ps[2].style.backgroundColor, 'Must apply ln.bg');
    assert.ok(ps[2].style.color, 'Must apply readable ln.fg');
  });
});

test('Hygiene [5/5] 0 Unicode Emoji, 0 External CDN, 0 Ops imports across all CTV owned files', () => {
  const ctvFiles = [
    ['src', 'views', 'CtvHub.js'],
    ['src', 'utils', 'TicketCatalogNormalizer.js'],
    ['src', 'views', 'TicketsViewV25.js'],
    ['src', 'views', 'BenchmarkHub.js'],
    ['src', 'utils', 'sheetMirrorRenderer.js'],
    ['assets', 'prompt4.css']
  ];
  const opsImportRe = /(?:import\s+[^;\n]*['"][^'"]*(?:\/ops\/|VisualEditor\.js|LoyaltyAdminPanel\.js)['"]|import\s*\(\s*['"][^'"]*(?:\/ops\/|VisualEditor\.js|LoyaltyAdminPanel\.js)['"]\s*\))/;

  for (const parts of ctvFiles) {
    const rel = parts.join('/');
    const src = readRepo(...parts);
    const em = src.match(STRICT_EMOJI_RE);
    assert.equal(em, null, `Unicode Emoji "${em?.[0]}" forbidden in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `External CDN forbidden in ${rel}`);
    if (rel.endsWith('.js') && !rel.endsWith('BenchmarkHub.js')) {
      assert.equal(opsImportRe.test(src), false, `Ops/VisualEditor import forbidden in CTV file ${rel}`);
    }
  }
});
