'use strict';

/**
 * Times Travel CTV v6.11.52 (M06 Revision — Bà Nà Hills Desktop Condition Deduplication)
 * Verifies:
 *  - `normalizeNoteLineForDedupeKey` normalizes case, NFC Vietnamese diacritics (preserving distinct
 *    Vietnamese words safely), leading bullets, wrapping parentheses, spacing around `/` and `-`,
 *    and trailing punctuation `[.;,:!?\s]+`.
 *  - Duplicate variants of "Được sử dụng lối đi ưu tiên lên/xuống cáp treo" (different capitalization,
 *    trailing `;`/`.`, `lên / xuống`, `- ` bullet, wrapping `(...)`, or semicolon-joined on 1 line)
 *    collapse to EXACTLY 1 cleanest sentence-case line in Bà Nà Hills Desktop "Điều kiện sử dụng".
 *  - Strictly preserves distinct clauses: height policy `1m - 1m4`, verbatim NCT 70 wording,
 *    per-package notes `I24, I26, I28:I30`, original prices, and Fansipan `B14/A15`.
 *  - Strictly 100% idempotent (`normalizeTicketsCatalogV68(normalizeTicketsCatalogV68(x))` deep-equals first pass).
 *  - Zero Unicode Emoji, Zero External CDN, Zero Ops imports.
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

test('M06-Rev [1/4] normalizeNoteLineForDedupeKey: chuẩn hóa hoa/thường, dấu câu cuối, khoảng trắng quanh / và -, bảo toàn phân biệt dấu tiếng Việt', async () => {
  const norm = await importEsm('src', 'utils', 'TicketCatalogNormalizer.js');

  const variants = [
    'Được sử dụng lối đi ưu tiên lên/xuống cáp treo',
    'được sử dụng lối đi ưu tiên lên/xuống cáp treo;',
    'Được sử dụng lối đi ưu tiên lên / xuống cáp treo.',
    '- Được sử dụng lối đi ưu tiên lên/xuống cáp treo;',
    '• Được sử dụng lối đi ưu tiên lên / xuống cáp treo !',
    '(Được sử dụng lối đi ưu tiên lên/xuống cáp treo);',
    'Đưọc sử dụng lối đi ưu tiên lên/xuống cáp treo:',
    'Được sử dụng lối đi ưu tiên lên/xuống cáp treo'.normalize('NFD')
  ];

  const expectedKey = 'được sử dụng lối đi ưu tiên lên/xuống cáp treo';
  for (const v of variants) {
    assert.equal(norm.normalizeNoteLineForDedupeKey(v), expectedKey, `Variant "${v}" must normalize to canonical dedupe key`);
  }

  // Distinct Vietnamese words differing by diacritics or meaning MUST NEVER collide
  assert.notEqual(
    norm.normalizeNoteLineForDedupeKey('Trẻ em 1m - 1m4 tính vé trẻ em'),
    norm.normalizeNoteLineForDedupeKey('Trẻ em 1m - 1m39 tính vé trẻ em')
  );
  assert.notEqual(
    norm.normalizeNoteLineForDedupeKey('Người cao tuổi (NCT): từ 70 tuổi trở lên'),
    norm.normalizeNoteLineForDedupeKey('Người cao tuổi (NCT): trên 70 tuổi')
  );
  assert.notEqual(
    norm.normalizeNoteLineForDedupeKey('Không làm mất mã QR vé'),
    norm.normalizeNoteLineForDedupeKey('Không làm mắt mã QR vé')
  );
  assert.notEqual(
    norm.normalizeNoteLineForDedupeKey('WOWPASS Silver: Được sử dụng lối đi ưu tiên lên/xuống cáp treo'),
    norm.normalizeNoteLineForDedupeKey('Được sử dụng lối đi ưu tiên lên/xuống cáp treo')
  );
});

test('M06-Rev [2/4] dedupeMultilineNoteText & dedupeTicketNotesList: khử mọi biến thể lặp + câu ghép dấu ; mà giữ bản sạch nhất & 0 cắt nhầm chiều cao/NCT 70', async () => {
  const norm = await importEsm('src', 'utils', 'TicketCatalogNormalizer.js');

  // 1) Same-line semicolon-joined duplicate (both orders) -> single clean sentence
  assert.equal(
    norm.dedupeMultilineNoteText('Được sử dụng lối đi ưu tiên lên/xuống cáp treo; được sử dụng lối đi ưu tiên lên/xuống cáp treo'),
    'Được sử dụng lối đi ưu tiên lên/xuống cáp treo'
  );
  assert.equal(
    norm.dedupeMultilineNoteText('được sử dụng lối đi ưu tiên lên / xuống cáp treo; Được sử dụng lối đi ưu tiên lên/xuống cáp treo'),
    'Được sử dụng lối đi ưu tiên lên/xuống cáp treo'
  );

  // 2) Same-line semicolon-joined mixed duplicate + distinct clause -> drops only duplicate, keeps distinct clause
  assert.equal(
    norm.dedupeMultilineNoteText('• Được sử dụng lối đi ưu tiên lên/xuống cáp treo; được sử dụng lối đi ưu tiên lên / xuống cáp treo; Có giá trị trong ngày sử dụng.'),
    '• Được sử dụng lối đi ưu tiên lên/xuống cáp treo; Có giá trị trong ngày sử dụng.'
  );

  // 3) Dirty variant FIRST across multiline note -> upgrades to cleanest variant (uppercase start, no trailing ';', compact '/')
  const messyMultiline = [
    '- được sử dụng lối đi ưu tiên lên/xuống cáp treo;',
    '• Dưới 1m miễn phí; 1m - 1m4 tính vé trẻ em; trên 1m4 tính vé người lớn.',
    'Được sử dụng lối đi ưu tiên lên / xuống cáp treo.',
    '• Người cao tuổi (NCT): ghi chú gốc có cả từ 70 tuổi trở lên và trên 70 tuổi.',
    'Được sử dụng lối đi ưu tiên lên/xuống cáp treo'
  ].join('\n');
  const cleanedMulti = norm.dedupeMultilineNoteText(messyMultiline);
  const cleanedLines = cleanedMulti.split('\n');
  assert.equal(cleanedLines.length, 3, 'All 3 variants of priority lane must collapse into 1 line');
  assert.equal(cleanedLines[0], 'Được sử dụng lối đi ưu tiên lên/xuống cáp treo', 'Must pick cleanest sentence-case version without trailing ;');
  assert.equal(cleanedLines[1], '• Dưới 1m miễn phí; 1m - 1m4 tính vé trẻ em; trên 1m4 tính vé người lớn.', 'Height policy 1m - 1m4 MUST remain 100% verbatim');
  assert.ok(cleanedLines[2].includes('từ 70 tuổi trở lên') && cleanedLines[2].includes('trên 70 tuổi'), 'NCT 70 wording MUST remain 100% verbatim');
  assert.equal(norm.dedupeMultilineNoteText(cleanedMulti), cleanedMulti, 'dedupeMultilineNoteText MUST be 100% idempotent');

  // 4) Cross-note variants + cross-line semicolon clause overlap across park notes
  const crossNotes = [
    'được sử dụng lối đi ưu tiên lên/xuống cáp treo;\n• Giờ vận hành cáp treo: 08:00 - 17:00.',
    'Được sử dụng lối đi ưu tiên lên/xuống cáp treo; Có giá trị sử dụng 01 lần trong ngày.',
    '- Được sử dụng lối đi ưu tiên lên / xuống cáp treo.'
  ];
  const dedupedList = norm.dedupeTicketNotesList(crossNotes);
  const joined = dedupedList.join('\n');
  assert.equal(
    (joined.match(/lối đi ưu tiên lên\s*\/\s*xuống cáp treo/gi) || []).length,
    1,
    'Priority lane clause must appear EXACTLY ONCE across all park notes'
  );
  assert.ok(joined.includes('Được sử dụng lối đi ưu tiên lên/xuống cáp treo'), 'Cleanest capitalization & slash spacing must win');
  assert.ok(!joined.includes('được sử dụng lối đi ưu tiên lên/xuống cáp treo;'), 'Dirty lowercase semicolon variant must not survive');
  assert.ok(joined.includes('Giờ vận hành cáp treo: 08:00 - 17:00.'), 'Distinct operating-hours clause preserved');
  assert.ok(joined.includes('Có giá trị sử dụng 01 lần trong ngày.'), 'Distinct second semicolon clause preserved');
  assert.deepEqual(norm.dedupeTicketNotesList(dedupedList), dedupedList, 'dedupeTicketNotesList MUST be 100% idempotent');
});

test('M06-Rev [3/4] Bà Nà Hills Desktop (B31/A32 + I24/I26/I28:I30) & Fansipan (B14/A15): 0 lặp trong Điều kiện sử dụng, bảo toàn gói riêng/NCT 70/giá gốc & idempotent 100%', async () => {
  const norm = await importEsm('src', 'utils', 'TicketCatalogNormalizer.js');
  const { createBenchmarkHub } = await importEsm('src', 'views', 'BenchmarkHub.js');

  const rawCatalog = [
    {
      id: 'tk-sw-bana-rev',
      title: 'Sun World Bà Nà Hills',
      destination: 'Đà Nẵng',
      sourceTab: 'VÉ SUNWORLD ',
      sourceGid: '1577846474',
      active: true,
      shortDesc: 'được sử dụng lối đi ưu tiên lên/xuống cáp treo;',
      conditions: [
        'Được sử dụng lối đi ưu tiên lên / xuống cáp treo.',
        'Được sử dụng lối đi ưu tiên lên/xuống cáp treo; được sử dụng lối đi ưu tiên lên/xuống cáp treo'
      ],
      notes: [
        [
          'ĐIỀU KIỆN SỬ DỤNG:',
          '- được sử dụng lối đi ưu tiên lên/xuống cáp treo;',
          '• Dưới 1m miễn vé vào cổng; TE 1m - 1m4; NL trên 1m4.',
          '• Khách cao tuổi (NCT): nguồn ghi cả từ 70 tuổi trở lên và trên 70 tuổi — không tự chuẩn hóa mốc tuổi.',
          '• Được sử dụng lối đi ưu tiên lên/xuống cáp treo',
          '• Vé đã xuất mã QR không hoàn/hủy/đổi ngày.'
        ].join('\n'),
        'GHI CHÚ:\n• Bao gồm tham quan Cầu Vàng và trò chơi Fantasy Park (trừ trò chơi có thưởng; bảo tàng sáp).'
      ],
      prices: [
        { label: 'Cáp treo khứ hồi NL', agencyPrice: 850000, retailPrice: 950000, detailNote: 'I24: Vé cáp treo khứ hồi Bà Nà Hills trong ngày' },
        { label: 'Combo Cáp treo + Buffet NL', agencyPrice: 1180000, retailPrice: 1250000, detailNote: 'I26: Buffet trưa 10:30 - 15:00 tại Four Seasons' },
        { label: 'WOWPASS Silver', agencyPrice: 300000, retailPrice: 300000, detailNote: 'I28: Lối đi ưu tiên cáp treo khứ hồi (Silver)' },
        { label: 'WOWPASS Gold', agencyPrice: 500000, retailPrice: 500000, detailNote: 'I29: Lối đi ưu tiên cáp treo + xe trượt ống (Gold)' },
        { label: 'WOWPASS Platinum', agencyPrice: 700000, retailPrice: 700000, detailNote: 'I30: Lối đi ưu tiên toàn tuyến + hỗ trợ hướng dẫn (Platinum)' }
      ]
    },
    {
      id: 'tk-sw-fansipan-rev',
      title: 'Sun World Fansipan Legend',
      destination: 'Sa Pa',
      sourceTab: 'VÉ SUNWORLD ',
      sourceGid: '1577846474',
      active: true,
      notes: [
        '• B14/A15: Dưới 1m miễn; 1m–1m39 giá TE; trên 1m40 giá NL (đúng 1m40 cần kiểm tra). Combo sử dụng cùng ngày.\n• Xuất vé QR qua cổng trực tiếp theo ngày sử dụng.'
      ],
      prices: [
        { label: 'Cáp treo Fansipan khứ hồi NL', agencyPrice: 802000, retailPrice: 850000, detailNote: 'Cáp treo khứ hồi Fansipan trong ngày' }
      ]
    }
  ];

  // 1) Strict idempotency check on normalizeTicketsCatalogV68
  const pass1 = norm.normalizeTicketsCatalogV68(rawCatalog);
  const pass2 = norm.normalizeTicketsCatalogV68(pass1);
  assert.deepEqual(pass2, pass1, 'normalizeTicketsCatalogV68 MUST be 100% idempotent');

  const banaNorm = pass1.find((t) => t.parkGroupKey === 'sunworld_ba_na_hills');
  assert.ok(banaNorm);
  assert.equal(banaNorm.prices.length, 5, 'All 5 Bà Nà ticket rows preserved');
  assert.equal(banaNorm.prices[0].agencyPrice, 850000);
  assert.equal(banaNorm.prices[0].detailNote, 'I24: Vé cáp treo khứ hồi Bà Nà Hills trong ngày');
  assert.equal(banaNorm.prices[1].detailNote, 'I26: Buffet trưa 10:30 - 15:00 tại Four Seasons');
  assert.equal(banaNorm.prices[2].detailNote, 'I28: Lối đi ưu tiên cáp treo khứ hồi (Silver)');
  assert.equal(banaNorm.prices[3].detailNote, 'I29: Lối đi ưu tiên cáp treo + xe trượt ống (Gold)');
  assert.equal(banaNorm.prices[4].detailNote, 'I30: Lối đi ưu tiên toàn tuyến + hỗ trợ hướng dẫn (Platinum)');

  // 2) Desktop 1280px UI render check (TicketsViewV25 via BenchmarkHub — untouched view)
  await withDom('https://ctv.timestravel.vn/#hub', 1280, 860, async ({ host }) => {
    const hub = createBenchmarkHub(host, { isMobileViewport: () => false });
    hub.setData({
      hotels: [],
      siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [], tickets: pass1, incentives: {} }
    });
    hub.setTab('tickets');
    await settle(25);

    // Open Bà Nà Hills Desktop & expand Điều kiện / Ghi chú chung
    hub.openTicket(banaNorm.id);
    const toggleBtn = host.querySelector(`[data-tt-tkv2-park-notes-toggle="${banaNorm.id}"]`);
    const fullBox = host.querySelector(`[data-tt-tkv2-park-notes-full="${banaNorm.id}"]`);
    assert.ok(toggleBtn && fullBox);
    toggleBtn.click();
    assert.equal(fullBox.hidden, false);

    const usageGroup = fullBox.querySelector('[data-tt-tkv25-note-group="usage_conditions"]');
    assert.ok(usageGroup, 'Bà Nà Desktop MUST render Điều kiện sử dụng group');
    const usageBullets = [...usageGroup.querySelectorAll('li.tt-tkv25-note-bullet')].map((li) => li.textContent.trim());
    const priorityHits = usageBullets.filter((b) => /lối đi ưu tiên lên\s*\/\s*xuống cáp treo/i.test(b));
    assert.equal(priorityHits.length, 1, `Expected EXACTLY 1 priority-lane bullet in Điều kiện sử dụng, got: ${JSON.stringify(usageBullets)}`);
    assert.equal(priorityHits[0], 'Được sử dụng lối đi ưu tiên lên/xuống cáp treo');

    // Also check zero duplicate bullets across ALL groups of Bà Nà Hills
    const allBullets = [...fullBox.querySelectorAll('li.tt-tkv25-note-bullet')].map((li) => li.textContent.trim());
    const allKeys = allBullets.map((b) => norm.normalizeNoteLineForDedupeKey(b));
    assert.equal(new Set(allKeys).size, allKeys.length, 'ZERO duplicate normalized bullets across all Bà Nà groups');
    assert.ok(allBullets.some((b) => b.includes('1m - 1m4')), 'Height policy 1m - 1m4 preserved');
    assert.ok(allBullets.some((b) => b.includes('từ 70 tuổi trở lên') && b.includes('trên 70 tuổi')), 'NCT 70 wording preserved verbatim');
    assert.ok(allBullets.some((b) => b.includes('trừ trò chơi có thưởng; bảo tàng sáp')), 'Parenthetical semicolon clause preserved intact');

    // Verify per-package notes I24, I26, I28, I29, I30 and original prices remain 100% intact
    const banaRows = [...host.querySelectorAll('[data-tt-tkv2-row]')];
    assert.equal(banaRows.length, 5);
    const expectedDetails = [
      'I24: Vé cáp treo khứ hồi Bà Nà Hills trong ngày',
      'I26: Buffet trưa 10:30 - 15:00 tại Four Seasons',
      'I28: Lối đi ưu tiên cáp treo khứ hồi (Silver)',
      'I29: Lối đi ưu tiên cáp treo + xe trượt ống (Gold)',
      'I30: Lối đi ưu tiên toàn tuyến + hỗ trợ hướng dẫn (Platinum)'
    ];
    for (let i = 0; i < expectedDetails.length; i++) {
      banaRows[i].querySelector('[data-tt-tkv2-detail-toggle]').click();
      assert.equal(banaRows[i].querySelector('[data-tt-tkv2-detail-body]').textContent.trim(), expectedDetails[i]);
    }
    assert.match(banaRows[0].textContent, /850\.000đ/);
    assert.match(banaRows[1].textContent, /1\.180\.000đ/);

    // Verify Fansipan B14/A15 Desktop stays clean and grouped
    const fansipanNorm = pass1.find((t) => t.parkGroupKey === 'sunworld_fansipan');
    hub.openTicket(fansipanNorm.id);
    const fToggle = host.querySelector(`[data-tt-tkv2-park-notes-toggle="${fansipanNorm.id}"]`);
    const fFull = host.querySelector(`[data-tt-tkv2-park-notes-full="${fansipanNorm.id}"]`);
    fToggle.click();
    assert.ok(fFull.textContent.includes('B14/A15'));
    assert.ok(fFull.textContent.includes('1m–1m39 giá TE'));
  });
});

test('M06-Rev [4/4] Hygiene: 0 Unicode Emoji, 0 External CDN, 0 Ops imports in owned files', () => {
  const ownedFiles = [
    ['src', 'utils', 'TicketCatalogNormalizer.js'],
    ['tests', 'v61152_rev_m06_banahills.test.cjs']
  ];
  const opsImportRe = /(?:import\s+[^;\n]*['"][^'"]*(?:\/ops\/|VisualEditor\.js|LoyaltyAdminPanel\.js)['"]|import\s*\(\s*['"][^'"]*(?:\/ops\/|VisualEditor\.js|LoyaltyAdminPanel\.js)['"]\s*\))/;
  for (const parts of ownedFiles) {
    const rel = parts.join('/');
    const src = readRepo(...parts);
    const em = src.match(STRICT_EMOJI_RE);
    assert.equal(em, null, `Unicode Emoji "${em?.[0]}" forbidden in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `External CDN forbidden in ${rel}`);
    if (rel.startsWith('src/')) {
      assert.equal(opsImportRe.test(src), false, `Ops/VisualEditor import forbidden in ${rel}`);
    }
  }
});
