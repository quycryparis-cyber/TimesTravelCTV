'use strict';
const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let Window;
try {
  ({ Window } = require(__pWork('tools', 'node_modules', 'happy-dom')));
} catch (_) {
  ({ Window } = require('happy-dom'));
}

const ROOT = path.resolve(__dirname, '..');

async function importEsm(relPath) {
  return import(pathToFileURL(path.join(ROOT, relPath)).href);
}

test('v6.4 Mục 9 [1/7]: renderMirrorTextBlock preserves Sheet \\n verbatim without splitting hyphens and applies mobile wrap CSS', async () => {
  const { renderMirrorTextBlock } = await importEsm('src/utils/sheetMirrorRenderer.js');
  const win = new Window({ url: 'https://quycryparis-cyber.github.io/TimesTravelCTV/' });

  const lines = [
    { t: 'Chính sách ưu đãi - giảm 10% - áp dụng 01/05 - 30/06/2026\n- Tặng ăn sáng - không hoàn hủy\n+ Phụ thu cuối tuần 300.000đ', b: 1 },
    { t: '   \u200B  \uFEFF  ' }, // invisible whitespace only -> skipped
    { t: '- Đón tiễn sân bay theo lịch trình - liên hệ trước 24h' },
    { t: '\u{1F525} Lưu ý quan trọng:\nDòng 1\n\nDòng 2', i: 1, fs: 10, ff: 'Roboto' }
  ];

  const box = renderMirrorTextBlock(win.document, lines, { className: 'tt-policies-anchor tt-mirror-text-block' });
  assert.equal(box.className, 'tt-policies-anchor tt-mirror-text-block');

  const paras = [...box.querySelectorAll('p')];
  assert.equal(paras.length, 3, 'Must NOT split paragraphs on "-" or "\\n"; empty invisible-only line must be skipped');

  assert.equal(
    paras[0].textContent,
    'Chính sách ưu đãi - giảm 10% - áp dụng 01/05 - 30/06/2026\n- Tặng ăn sáng - không hoàn hủy\n+ Phụ thu cuối tuần 300.000đ'
  );
  assert.ok(paras[0].classList.contains('tt-mt-bold'));
  assert.equal(paras[0].style.whiteSpace, 'pre-wrap');
  assert.equal(paras[0].style.overflowWrap, 'break-word');
  assert.equal(paras[0].style.wordBreak, 'normal');

  assert.equal(paras[1].textContent, '- Đón tiễn sân bay theo lịch trình - liên hệ trước 24h');
  assert.ok(paras[1].classList.contains('tt-mt-bullet'));

  assert.equal(paras[2].textContent, 'Lưu ý quan trọng:\nDòng 1\n\nDòng 2');
  assert.equal(paras[2].style.fontStyle, 'italic');
  assert.equal(paras[2].style.fontSize, '10pt');
  assert.match(paras[2].style.fontFamily, /^['"]?Roboto['"]?,\s*Arial,\s*sans-serif$/);

  win.close();
});

test('v6.4 Mục 9 [2/7]: appendProtectedDateNodes converts every \\n to <br> without splitting on hyphens', async () => {
  const { appendProtectedDateNodes } = await importEsm('src/utils/sheetMirrorRenderer.js');
  const win = new Window({ url: 'https://quycryparis-cyber.github.io/TimesTravelCTV/' });
  const td = win.document.createElement('td');

  appendProtectedDateNodes(
    win.document,
    td,
    'Giai đoạn 01/05 - 31/05/2026 - áp dụng CN-T5\nPhụ thu cuối tuần - ngày lễ 30+31/12\n\nGhi chú riêng'
  );

  const brs = td.querySelectorAll('br');
  assert.equal(brs.length, 3, 'Must emit exact 3 <br> nodes for 3 newline characters (including blank line)');

  const dateTokens = [...td.querySelectorAll('span.tt-date-token')].map((s) => s.textContent);
  assert.deepEqual(dateTokens, ['01/05', '31/05/2026', '30+31/12']);
  assert.ok(td.textContent.includes('áp dụng CN-T5'), 'Hyphens must remain intact on the same line');

  win.close();
});

test('v6.4 Mục 10 [3/7]: normalizeSheetMirrorPayload preserves ff and fs (including fs === 10) for both mv:1 and mv:2', async () => {
  const { normalizeSheetMirrorPayload, resolveMirrorFontFamily } = await importEsm('src/utils/sheetMirrorRenderer.js');

  // Local Zero-CDN font mapping checks
  assert.equal(resolveMirrorFontFamily('Roboto'), "'Roboto', Arial, sans-serif");
  assert.equal(resolveMirrorFontFamily('Times New Roman'), "'Times New Roman', serif");
  assert.equal(resolveMirrorFontFamily('Georgia'), "'Georgia', 'Times New Roman', serif");
  assert.equal(resolveMirrorFontFamily('Courier New'), "'Courier New', monospace");
  assert.equal(resolveMirrorFontFamily('Arial'), "'Arial', sans-serif");
  assert.equal(resolveMirrorFontFamily(''), '');

  // mv:1 legacy payload with fs: 10, fs: 8, fs: 22 and ff
  const mv1 = [
    {
      type: 'table',
      headerRows: 1,
      rows: [
        [
          { t: 'Hạng phòng', fs: 10, ff: 'Roboto', b: 1, bg: '#E8F5E9' },
          { t: 'Giá', fs: 22, ff: 'Times New Roman', b: 1 }
        ],
        [
          { t: 'Deluxe', fs: 8, ff: 'Calibri', i: 1 },
          { t: '2.500.000', m: 1, n: 2500000, fs: 10, ff: 'Roboto' }
        ]
      ]
    }
  ];
  const norm1 = normalizeSheetMirrorPayload(mv1);
  assert.equal(norm1.mv, 1);
  const s0 = norm1.sp[norm1.blocks[0].rows[0][0].s];
  const s1 = norm1.sp[norm1.blocks[0].rows[0][1].s];
  const s2 = norm1.sp[norm1.blocks[0].rows[1][0].s];
  const s3 = norm1.sp[norm1.blocks[0].rows[1][1].s];
  assert.equal(s0.fs, 10, 'mv:1 must preserve fs === 10');
  assert.equal(s0.ff, 'Roboto');
  assert.equal(s1.fs, 22);
  assert.equal(s1.ff, 'Times New Roman');
  assert.equal(s2.fs, 8);
  assert.equal(s2.ff, 'Calibri');
  assert.equal(s2.i, 1);
  assert.equal(s3.fs, 10);
  assert.equal(s3.ff, 'Roboto');

  // mv:2 payload pass-through
  const mv2 = {
    mv: 2,
    sp: [
      { fs: 10, ff: 'Times New Roman', bg: '#ffffff', fg: '#111827' },
      { fs: 14, ff: 'Roboto', b: 1, bg: '#114B3C', fg: '#ffffff' }
    ],
    blocks: [{ type: 'table', hr: 1, rows: [[{ c: 0, t: 'A', s: 1 }], [{ c: 0, t: 'B', s: 0 }]] }]
  };
  const norm2 = normalizeSheetMirrorPayload(mv2);
  assert.equal(norm2.mv, 2);
  assert.equal(norm2.sp[0].fs, 10);
  assert.equal(norm2.sp[0].ff, 'Times New Roman');
  assert.equal(norm2.sp[1].fs, 14);
  assert.equal(norm2.sp[1].ff, 'Roboto');
});

test('v6.4 Mục 10 [4/7]: renderSheetMirrorTable applies exact pt fontSize (including 10pt, 8pt, 22pt), fontFamily, and data-tt-mirror-exact="1"', async () => {
  const { renderSheetMirrorTable } = await importEsm('src/utils/sheetMirrorRenderer.js');
  const win = new Window({ url: 'https://quycryparis-cyber.github.io/TimesTravelCTV/' });

  const sp = [
    { bg: '#ffffff', fg: '#111827', fs: 10, ff: 'Roboto', bd: 15 },
    { bg: '#114B3C', fg: '#ffffff', fs: 22, ff: 'Times New Roman', b: 1, a: 'c', bd: 15 },
    { bg: '#FEF3C7', fg: '#92400E', fs: 8, ff: 'Georgia', i: 1, a: 'r', bd: 15 }
  ];
  const block = {
    type: 'table',
    hr: 1,
    rows: [
      [{ c: 0, t: 'HẠNG PHÒNG', s: 1 }, { c: 1, t: 'GIÁ PHÒNG', s: 1 }],
      [{ c: 0, t: 'Deluxe\nOcean View', s: 0 }, { c: 1, t: '3.200.000', m: 1, n: 3200000, s: 2 }]
    ]
  };

  const rendered = renderSheetMirrorTable(block, sp, { document: win.document, containerWidth: 375, markup: 0 });
  assert.equal(rendered.table.getAttribute('data-tt-mirror-exact'), '1');

  const th0 = rendered.table.querySelector('thead th');
  assert.equal(th0.style.fontSize, '22pt', '22pt must NOT be multiplied by 1.1 or clamped to 18px');
  assert.match(th0.style.fontFamily, /^['"]Times New Roman['"],\s*serif$/);
  assert.equal(th0.style.fontWeight, '700');

  const tds = rendered.table.querySelectorAll('tbody td');
  assert.equal(tds[0].style.fontSize, '10pt', '10pt must be explicitly applied as 10pt (no !== 10 exclusion)');
  assert.match(tds[0].style.fontFamily, /^['"]?Roboto['"]?,\s*Arial,\s*sans-serif$/);
  assert.equal(tds[0].querySelectorAll('br').length, 1);

  assert.equal(tds[1].style.fontSize, '8pt', '8pt must NOT be clamped to 9px');
  assert.match(tds[1].style.fontFamily, /^['"]?Georgia['"]?,\s*['"]Times New Roman['"],\s*serif$/);
  assert.equal(tds[1].style.fontStyle, 'italic');
  assert.equal(tds[1].style.textAlign, 'right');

  rendered.destroy();
  win.close();
});

test('v6.4 Mục 10 [5/7]: tableAutoFit completely skips tables marked data-tt-mirror-exact="1" while still enhancing regular tables', async () => {
  const { renderSheetMirrorTable } = await importEsm('src/utils/sheetMirrorRenderer.js');
  const { enhanceDomTableAutoFit, applyAutoFitColgroup, analyzeTableSchema } = await importEsm('src/utils/tableAutoFit.js');
  const win = new Window({ url: 'https://quycryparis-cyber.github.io/TimesTravelCTV/' });

  const sp = [{ fs: 10, ff: 'Roboto', bg: '#ffffff', fg: '#111827' }];
  const block = {
    type: 'table',
    hr: 1,
    cw: [180, 120],
    rows: [
      [{ c: 0, t: 'Hạng phòng', s: 0 }, { c: 1, t: 'Giá', s: 0 }],
      [{ c: 0, t: 'Deluxe', s: 0 }, { c: 1, t: '2.000.000', m: 1, n: 2000000, s: 0 }]
    ]
  };

  const rendered = renderSheetMirrorTable(block, sp, { document: win.document, containerWidth: 375 });
  const mirrorTable = rendered.table;
  const origTableWidth = mirrorTable.style.width;
  const origColWidths = [...mirrorTable.querySelectorAll('colgroup col')].map((c) => c.style.width);
  const origTdFont = mirrorTable.querySelector('tbody td').style.fontFamily;
  const origTdSize = mirrorTable.querySelector('tbody td').style.fontSize;

  // 1. enhanceDomTableAutoFit must skip completely
  const res = enhanceDomTableAutoFit(mirrorTable, { viewportMode: 'mobile', containerWidth: 375 });
  assert.equal(res, null, 'enhanceDomTableAutoFit must return null for data-tt-mirror-exact="1"');
  assert.equal(mirrorTable.getAttribute('data-autofit'), null);
  assert.equal(mirrorTable.getAttribute('data-density'), null);
  assert.equal(mirrorTable.style.width, origTableWidth);
  assert.deepEqual([...mirrorTable.querySelectorAll('colgroup col')].map((c) => c.style.width), origColWidths);

  // 2. applyAutoFitColgroup directly must also skip completely
  const fakeSchema = analyzeTableSchema(mirrorTable, { viewportMode: 'mobile', containerWidth: 375 });
  applyAutoFitColgroup(mirrorTable, fakeSchema, 375);
  assert.equal(mirrorTable.getAttribute('data-autofit'), null);
  assert.equal(mirrorTable.style.width, origTableWidth);
  assert.deepEqual([...mirrorTable.querySelectorAll('colgroup col')].map((c) => c.style.width), origColWidths);
  assert.equal(mirrorTable.querySelector('tbody td').style.fontFamily, origTdFont);
  assert.equal(mirrorTable.querySelector('tbody td').style.fontSize, origTdSize);

  // 3. Regular non-mirror table MUST still be enhanced
  const normalTbl = win.document.createElement('table');
  normalTbl.innerHTML = '<thead><tr><th>Hạng phòng</th><th>Giá</th></tr></thead><tbody><tr><td>Superior</td><td>1.500.000</td></tr></tbody>';
  const normalSchema = enhanceDomTableAutoFit(normalTbl, { viewportMode: 'desktop', containerWidth: 720 });
  assert.ok(normalSchema && normalSchema.colCount === 2);
  assert.equal(normalTbl.getAttribute('data-autofit'), '1');

  rendered.destroy();
  win.close();
});

test('v6.4 Mục 11 [6/7]: PEAK SEASONS (2 data cols + 3 redundant empty cols under cs:5 banner) prunes to 2 cols and stretches full width', async () => {
  const { buildOccupancyGrid, pruneRedundantEmptyColumns, renderSheetMirrorTable } = await importEsm('src/utils/sheetMirrorRenderer.js');
  const win = new Window({ url: 'https://quycryparis-cyber.github.io/TimesTravelCTV/' });

  const sp = [
    { bg: '#ffffff', fg: '#111827', fs: 10 },
    { bg: '#114B3C', fg: '#ffffff', b: 1, a: 'c', fs: 11 }
  ];
  const peakRows = [
    [{ c: 0, t: 'PEAK SEASONS 2026', cs: 5, s: 1 }],
    [
      { c: 0, t: 'Giai đoạn', s: 1 },
      { c: 1, t: 'Phụ thu / đêm', s: 1 },
      { c: 2, t: '', s: 0 },
      { c: 3, t: '   \u00A0  ', s: 0 },
      { c: 4, t: '\u200B', s: 0 }
    ],
    [
      { c: 0, t: '30/04 - 03/05/2026', s: 0 },
      { c: 1, t: '500.000', m: 1, n: 500000, s: 0 },
      { c: 2, t: '', s: 0 },
      { c: 3, t: '', s: 0 },
      { c: 4, t: '', s: 0 }
    ],
    [
      { c: 0, t: '02/09/2026', s: 0 },
      { c: 1, t: '600.000', m: 1, n: 600000, s: 0 },
      { c: 2, t: '', s: 0 },
      { c: 3, t: '', s: 0 },
      { c: 4, t: '', s: 0 }
    ]
  ];
  const rawCw = [150, 100, 95, 95, 95];

  // Verify buildOccupancyGrid records originRow & originCol for cs:5 banner tails
  const occ = buildOccupancyGrid(peakRows);
  assert.equal(occ.rowCount, 4);
  assert.equal(occ.colCount, 5);
  assert.equal(occ.grid[0][0].originCol, 0);
  assert.equal(occ.grid[0][0].originRow, 0);
  assert.equal(occ.grid[0][4].originCol, 0, 'Banner tail at col 4 must point back to originCol 0');
  assert.equal(occ.grid[0][4].isOrigin, false);

  // Verify pruneRedundantEmptyColumns cuts trailing cols 2,3,4, shrinks banner cs 5 -> 2, and slices cw
  const pruned = pruneRedundantEmptyColumns(peakRows, rawCw, sp);
  assert.deepEqual(pruned.keptCols, [0, 1]);
  assert.deepEqual(pruned.prunedCols, [2, 3, 4]);
  assert.equal(pruned.logicalCols, 2);
  assert.deepEqual(pruned.colWidths, [150, 100]);
  assert.equal(pruned.rows[0][0].cs, 2, 'Merged header banner must shrink cs from 5 to 2');
  assert.equal(pruned.rows[1].length, 2);
  assert.equal(pruned.rows[2].length, 2);

  // Verify end-to-end renderSheetMirrorTable + Phase 4 stretch fits full 375px container width
  const rendered = renderSheetMirrorTable(
    { type: 'table', hr: 2, cw: rawCw, rows: peakRows },
    sp,
    { document: win.document, containerWidth: 375, markup: 0 }
  );
  assert.equal(rendered.metrics.logicalCols, 2);
  assert.equal(rendered.metrics.naturalWidth, 375, 'Pruned 2-col PEAK SEASONS table must stretch to 100% of containerWidth');
  assert.equal(rendered.metrics.scale, 1);
  assert.equal(rendered.metrics.scrollable, false);
  assert.equal(rendered.table.querySelectorAll('colgroup col').length, 2);
  assert.equal(rendered.table.querySelector('thead tr:first-child th').colSpan, 2);

  rendered.destroy();
  win.close();
});

test('v6.4 Mục 11 [7/7]: Preserves meaningful empty cells (Phụ thu Lễ), single-col colored headers, middle-col pruning & rowSpan integrity', async () => {
  const { pruneRedundantEmptyColumns, renderSheetMirrorTable } = await importEsm('src/utils/sheetMirrorRenderer.js');
  const win = new Window({ url: 'https://quycryparis-cyber.github.io/TimesTravelCTV/' });

  // Case A: Header "Phụ thu Lễ" with empty room price cells underneath -> MUST KEEP col 2 and its empty cells!
  const holidayRows = [
    [
      { c: 0, t: 'Hạng phòng' },
      { c: 1, t: 'Giá phòng' },
      { c: 2, t: 'Phụ thu Lễ' }
    ],
    [
      { c: 0, t: 'Deluxe Garden' },
      { c: 1, t: '2.100.000', m: 1, n: 2100000 },
      { c: 2, t: '' }
    ],
    [
      { c: 0, t: 'Suite Ocean' },
      { c: 1, t: '3.600.000', m: 1, n: 3600000 },
      { c: 2, t: '' }
    ]
  ];
  const resHoliday = pruneRedundantEmptyColumns(holidayRows, [180, 110, 110]);
  assert.deepEqual(resHoliday.keptCols, [0, 1, 2], 'Column with header "Phụ thu Lễ" must NEVER be pruned');
  assert.deepEqual(resHoliday.prunedCols, []);
  assert.equal(resHoliday.rows[1].length, 3);
  assert.equal(resHoliday.rows[1][2].t, '', 'Meaningful empty cell under "Phụ thu Lễ" must remain');

  // Case B: Single-column colored header (cs === 1, non-white bg) kept; middle blank spacer col pruned; rowSpan conserved
  const mixedRows = [
    [
      { c: 0, t: 'Giai đoạn', rs: 2 },
      { c: 1, t: '', cs: 1 }, // truly empty middle column -> pruned
      { c: 2, t: 'Bảng giá', cs: 2 }, // spans kept cols 2 & 3 -> stays cs: 2
      { c: 4, t: '' } // trailing empty col -> pruned
    ],
    [
      { c: 1, t: '' },
      { c: 2, t: 'BB' },
      { c: 3, t: '', bg: '#E8F5E9', cs: 1 }, // single-col non-white bg -> KEPT!
      { c: 4, t: '' }
    ],
    [
      { c: 0, t: '01/05 - 31/08', rs: 2 },
      { c: 1, t: '' },
      { c: 2, t: '2.500.000', m: 1, n: 2500000 },
      { c: 3, t: '' },
      { c: 4, t: '' }
    ],
    [
      // row 3 col 0 covered by rowSpan=2 from row 2
      { c: 1, t: '' },
      { c: 2, t: '2.800.000', m: 1, n: 2800000 },
      { c: 3, t: '' },
      { c: 4, t: '' }
    ]
  ];
  const resMixed = pruneRedundantEmptyColumns(mixedRows, [120, 40, 100, 90, 80]);
  assert.deepEqual(resMixed.keptCols, [0, 2, 3]);
  assert.deepEqual(resMixed.prunedCols, [1, 4]);
  assert.deepEqual(resMixed.colWidths, [120, 100, 90]);
  assert.equal(resMixed.rows[0][0].c, 0);
  assert.equal(resMixed.rows[0][0].rs, 2);
  assert.equal(resMixed.rows[0][1].c, 1);
  assert.equal(resMixed.rows[0][1].cs, 2);
  assert.equal(resMixed.rows[3].length, 2, 'Row 3 covered by col 0 rowSpan=2 must keep exact 2 cells at new cols 1 & 2');
  assert.equal(resMixed.rows[3][0].c, 1);
  assert.equal(resMixed.rows[3][1].c, 2);

  // Render holiday table in DOM to ensure 3 columns & empty cell present
  const rendered = renderSheetMirrorTable(
    { type: 'table', hr: 1, rows: holidayRows },
    [{}],
    { document: win.document, containerWidth: 375 }
  );
  assert.equal(rendered.table.querySelectorAll('thead th').length, 3);
  assert.equal(rendered.table.querySelectorAll('tbody tr')[0].querySelectorAll('td').length, 3);
  assert.equal(rendered.table.querySelectorAll('tbody tr')[0].querySelectorAll('td')[2].textContent, '');

  rendered.destroy();
  win.close();
});
