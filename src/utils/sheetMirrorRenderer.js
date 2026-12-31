/* Times Travel CTV — True 1:1 Google Sheet Visual Mirror Engine (v5.2.0)
 * Zero external dependencies, 100% deterministic pure algorithm:
 * - Supports mv:2 (Style Palette `sp`, Google Sheet `cw` pixelSize, 4-bit border mask `bd`, `hr >= 0`)
 *   AND backward-compatible mv:1 legacy sheetMirror blocks with instant phantom-column collapse.
 * - 2-Tier Hue-Preserving WCAG Contrast Guard (`resolveReadableFg`).
 * - Proportional Soft-Compression for 6-7 real columns on Mobile portrait (375px -> 0.70-0.81 crisp scale).
 * - 3-Layer DOM (`.tt-sheet-frame > .tt-sheet-scroll > .tt-sheet-sizer > table[position:absolute]`)
 *   eliminating virtual scrollWidth on 8-11 col tables (s_floor = 0.72) & protecting bottom border (+2px).
 * - Instant (<2ms, 0 reflow) CTV markup updates via `data-base-price`.
 * - Strictly 0 emoji, 0 hint banners, 0 "Xem toàn bảng giá" buttons.
 */

import {
  resolveStickyMirrorLayout,
  applyStickyFirstColumnToTable,
  markExportFlat
} from './StickyPriceTable.js';

const PRICE_LIKE_RE = /^[\s~<>±+-]*\d{1,3}(?:[.,]\d{3})+(?:\s*(?:đ|vnđ|vnd|k))?$/i;
const DATE_TOKEN_RE = /(?:\d{1,2}\+)*\d{1,2}\/\d{1,2}(?:\/\d{2,4})?/g;
const DATE_TOKEN_TEST_RE = /(?:\d{1,2}\+)*\d{1,2}\/\d{1,2}(?:\/\d{2,4})?/;
const DATE_FULL_YEAR_RE = /^((?:\d{1,2}\+)*\d{1,2}\/\d{1,2}\/)(\d{4})$/;
const RANGE_HYPHEN_SPLIT_RE = /([-–—])/g;
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]/gu;
const LEADING_EMOJI_SEP_RE = /(^|\n)[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]+[ \t]?/gu;
const INVISIBLE_SPACE_RE = /[\u200B-\u200D\u2060\uFEFF]/g;
const SERIF_FONT_RE = /(?:times\s*new\s*roman|^times$|georgia|garamond|cambria|palatino|book\s*antiqua|merriweather|playfair|lora|spectral|baskerville|didot|bodoni|serif)/i;
const MONO_FONT_RE = /(?:courier|consolas|monaco|menlo|inconsolata|fira\s*code|source\s*code|mono)/i;
const CURSIVE_FONT_RE = /(?:comic\s*sans|pacifico|caveat|dancing\s*script|lobster|brush\s*script|cursive)/i;

export function cleanSingleLine(s) {
  return String(s ?? '').normalize('NFC').replace(EMOJI_RE, '').replace(INVISIBLE_SPACE_RE, '').replace(/\s+/g, ' ').trim();
}

export function cleanMultiline(s) {
  const normalized = String(s ?? '')
    .normalize('NFC')
    .replace(INVISIBLE_SPACE_RE, '')
    .replace(/\r\n?/g, '\n')
    .replace(LEADING_EMOJI_SEP_RE, '$1')
    .replace(EMOJI_RE, '');
  if (!normalized.trim()) return '';
  return normalized.replace(/^\n+|\n+$/g, '');
}

/**
 * Maps a Google Sheet fontFamily name to a Zero-CDN local font stack with the exact original font first.
 */
export function resolveMirrorFontFamily(rawFontFamily) {
  const raw = String(rawFontFamily || '').trim();
  if (!raw) return '';
  const primary = raw.split(',')[0].replace(/["';{}<>\\]/g, '').trim();
  if (!primary) return '';
  const low = primary.toLowerCase();
  if (low === 'sans-serif' || low === 'serif' || low === 'monospace' || low === 'cursive' || low === 'fantasy' || low === 'system-ui') {
    return low;
  }
  const quoted = `'${primary}'`;
  if (MONO_FONT_RE.test(primary)) {
    return low === 'courier new' ? `${quoted}, monospace` : `${quoted}, 'Courier New', monospace`;
  }
  if (SERIF_FONT_RE.test(primary) && !/sans[\s-]*serif/i.test(primary)) {
    return low === 'times new roman' ? `${quoted}, serif` : `${quoted}, 'Times New Roman', serif`;
  }
  if (CURSIVE_FONT_RE.test(primary)) {
    return `${quoted}, cursive, sans-serif`;
  }
  if (low === 'arial') {
    return `${quoted}, sans-serif`;
  }
  return `${quoted}, Arial, sans-serif`;
}

/**
 * Fixed-point HTML5 invariant: rowSpan > 1 MUST NEVER cross the <thead>/<tbody> boundary!
 * Fixes all 127 tables across 91 hotels (InterContinental, Sunset Sanato, Centara...).
 */
export function lockHeaderRowSpan(rows, initialHr) {
  const list = Array.isArray(rows) ? rows : [];
  let hr = Math.max(0, Math.min(Number(initialHr) || 0, list.length));
  let changed = true;
  while (changed && hr > 0 && hr < list.length) {
    changed = false;
    for (let r = 0; r < hr; r++) {
      for (const cell of (list[r] || [])) {
        const rs = Math.max(1, Number(cell?.rs ?? cell?.rowSpan ?? 1) || 1);
        if (rs > 1 && r + rs > hr) {
          hr = Math.min(list.length, r + rs);
          changed = true;
        }
      }
    }
  }
  if (hr >= list.length) {
    return { hr: 0, markAllHeaderInBody: list.length > 0 };
  }
  return { hr, markAllHeaderInBody: false };
}

/**
 * Zero-Active-RowSpan Slicer for modern-screenshot PNG export:
 * Never slices mid-rowSpan (protects Wyndham rs=7 and Angsana 42-row sub-headers).
 */
export function buildSafeExportPages(rows, hr = 0, { maxBodyPx = 2600, rowHeightsPx = null, exportContainer = null } = {}) {
  if (exportContainer) markExportFlat(exportContainer);
  const list = Array.isArray(rows) ? rows : [];
  const totalRows = list.length;
  const safeHr = Math.max(0, Math.min(Number(hr) || 0, totalRows));
  if (totalRows <= safeHr) {
    return totalRows
      ? [{ headerRange: null, bodyStart: 0, bodyEnd: totalRows, exportFlat: true, exportFlatClass: 'tt-export-flat' }]
      : [];
  }

  const activeSpans = new Int32Array(totalRows + 1);
  for (let r = 0; r < totalRows; r++) {
    for (const cell of (list[r] || [])) {
      const rs = Math.max(1, Number(cell?.rs ?? cell?.rowSpan ?? 1) || 1);
      if (rs > 1) {
        const end = Math.min(totalRows, r + rs);
        for (let k = r + 1; k < end; k++) activeSpans[k]++;
      }
    }
  }

  const cleanCuts = [];
  for (let r = safeHr; r <= totalRows; r++) {
    if (activeSpans[r] === 0) cleanCuts.push(r);
  }
  if (cleanCuts[0] !== safeHr) cleanCuts.unshift(safeHr);
  if (cleanCuts[cleanCuts.length - 1] !== totalRows) cleanCuts.push(totalRows);

  const isRepeatedSubHeader = (r) => {
    const rw = list[r] || [];
    if (rw.length < 2) return false;
    const joined = rw.map((c) => String(c?.t || '').toUpperCase()).join(' ');
    const hasPrice = rw.some((c) => c?.m === 1 || isPriceLikeText(c?.t));
    return !hasPrice && /(?:HẠNG PHÒNG|LOẠI PHÒNG|ROOM TYPE|SỐ KHÁCH|NGÀY Ở)/.test(joined);
  };

  const pages = [];
  let curStart = safeHr;
  let curHeight = 0;
  let activeHdr = safeHr > 0 ? [0, safeHr] : null;

  for (let i = 0; i < cleanCuts.length - 1; i++) {
    const segStart = cleanCuts[i];
    const segEnd = cleanCuts[i + 1];
    let segHeight = 0;
    for (let r = segStart; r < segEnd; r++) {
      segHeight += (Array.isArray(rowHeightsPx) && rowHeightsPx[r]) ? rowHeightsPx[r] : 44;
    }

    const startsSub = segStart > safeHr && isRepeatedSubHeader(segStart);
    if (startsSub && curStart < segStart && curHeight > 600) {
      pages.push({ headerRange: activeHdr, bodyStart: curStart, bodyEnd: segStart, exportFlat: true, exportFlatClass: 'tt-export-flat' });
      curStart = segStart;
      curHeight = 0;
    }
    if (curHeight > 0 && curHeight + segHeight > maxBodyPx) {
      pages.push({ headerRange: activeHdr, bodyStart: curStart, bodyEnd: segStart, exportFlat: true, exportFlatClass: 'tt-export-flat' });
      curStart = segStart;
      curHeight = 0;
    }
    if (startsSub) {
      let subLen = 1;
      for (const c of (list[segStart] || [])) {
        subLen = Math.max(subLen, Number(c?.rs || 1));
      }
      activeHdr = [segStart, Math.min(segEnd, segStart + subLen)];
    }
    curHeight += segHeight;
  }

  if (curStart < totalRows) {
    pages.push({ headerRange: activeHdr, bodyStart: curStart, bodyEnd: totalRows, exportFlat: true, exportFlatClass: 'tt-export-flat' });
  }
  return pages;
}

/**
 * Pure DOM text renderer (zero .innerHTML): preserves \n via <br> and wraps date tokens.
 * Hybrid 2-tier protection for header cells (`opts.isHeader === true`):
 *  - Tier 1: inserts <wbr> after range hyphens (-, –, —) between/around date tokens so ranges wrap cleanly first.
 *  - Tier 2: wraps full dd/mm/yyyy header tokens with `dd/mm/<wbr><span class="tt-date-year">yyyy</span>` and
 *    allows safe wrapping inside the cell so 4-digit years (e.g. 2026) stay intact and never overlap adjacent columns.
 * Body `td` cells keep the exact nowrap `.tt-date-token` behavior with 0 regression.
 */
export function appendProtectedDateNodes(doc, container, rawText, opts = {}) {
  const txt = cleanMultiline(rawText);
  if (!txt) return;
  const isHeader = Boolean(opts && opts.isHeader);
  const appendHeaderPlainChunk = (chunk, hasDateOnLine) => {
    if (!chunk) return;
    if (!isHeader || !hasDateOnLine || !/[-–—]/.test(chunk)) {
      container.appendChild(doc.createTextNode(chunk));
      return;
    }
    const parts = chunk.split(RANGE_HYPHEN_SPLIT_RE);
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (!part) continue;
      container.appendChild(doc.createTextNode(part));
      if (part === '-' || part === '–' || part === '—') {
        container.appendChild(doc.createElement('wbr'));
      }
    }
  };
  const lines = txt.split('\n');
  lines.forEach((line, li) => {
    if (li > 0) container.appendChild(doc.createElement('br'));
    const hasDateOnLine = DATE_TOKEN_TEST_RE.test(line);
    let last = 0;
    DATE_TOKEN_RE.lastIndex = 0;
    let m;
    while ((m = DATE_TOKEN_RE.exec(line)) !== null) {
      if (m.index > last) {
        appendHeaderPlainChunk(line.slice(last, m.index), hasDateOnLine);
      }
      const sp = doc.createElement('span');
      if (isHeader) {
        sp.className = 'tt-date-token tt-hdr-date-token';
        if (sp.style) {
          sp.style.whiteSpace = 'normal';
          sp.style.display = 'inline';
          sp.style.overflowWrap = 'break-word';
          sp.style.maxWidth = '100%';
        }
        const ym = DATE_FULL_YEAR_RE.exec(m[0]);
        if (ym) {
          sp.appendChild(doc.createTextNode(ym[1]));
          sp.appendChild(doc.createElement('wbr'));
          const yrSpan = doc.createElement('span');
          yrSpan.className = 'tt-date-year';
          if (yrSpan.style) {
            yrSpan.style.whiteSpace = 'nowrap';
            yrSpan.style.display = 'inline-block';
          }
          yrSpan.textContent = ym[2];
          sp.appendChild(yrSpan);
        } else {
          sp.textContent = m[0];
        }
      } else {
        sp.className = 'tt-date-token';
        sp.textContent = m[0];
      }
      container.appendChild(sp);
      last = m.index + m[0].length;
    }
    if (last < line.length) {
      appendHeaderPlainChunk(line.slice(last), hasDateOnLine);
    }
  });
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export function formatVndDot(num) {
  const n = Math.round(Number(num) || 0);
  return n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

export function isPriceLikeText(str) {
  return PRICE_LIKE_RE.test(String(str || '').trim());
}

function parseHexRgb(hex) {
  const clean = String(hex || '').trim().replace(/^#/, '');
  let full = clean;
  if (full.length === 3) full = full[0] + full[0] + full[1] + full[1] + full[2] + full[2];
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return { r: 255, g: 255, b: 255 };
  const n = parseInt(full, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function rgbToHex({ r, g, b }) {
  const rr = clamp(Math.round(r), 0, 255);
  const gg = clamp(Math.round(g), 0, 255);
  const bb = clamp(Math.round(b), 0, 255);
  return '#' + ((1 << 24) | (rr << 16) | (gg << 8) | bb).toString(16).slice(1);
}

function relLuminance({ r, g, b }) {
  const lin = (v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrastRatioHex(hexA, hexB) {
  const la = relLuminance(parseHexRgb(hexA));
  const lb = relLuminance(parseHexRgb(hexB));
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function contrastRatioLum(la, lb) {
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function rgbToHsl(r, g, b) {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb(h, s, l) {
  if (s === 0) {
    const v = Math.round(l * 255);
    return { r: v, g: v, b: v };
  }
  const hue2rgb = (p, q, t) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return {
    r: Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    g: Math.round(hue2rgb(p, q, h) * 255),
    b: Math.round(hue2rgb(p, q, h - 1 / 3) * 255)
  };
}

/**
 * 2-Tier Hue-Preserving WCAG Contrast Guard:
 * - Tier 0 (CR >= 3.0): 100% untouched original Sheet color.
 * - Tier 1 (1.45 <= CR < 3.0): Binary-search HSL luminance keeping exact Hue & Saturation (preserves gold/blue tones).
 * - Tier 2 (CR < 1.45): Rescue unreadable pairs (red on hot-pink CR=1.07, white on white CR=1.00) to #111827 or #ffffff.
 */
export function resolveReadableFg(bgHex, fgHex) {
  const bgSafe = bgHex && /^#[0-9a-fA-F]{3,6}$/.test(bgHex) ? bgHex : '#ffffff';
  const fgSafe = fgHex && /^#[0-9a-fA-F]{3,6}$/.test(fgHex) ? fgHex : '#111827';
  const bg = parseHexRgb(bgSafe);
  const fg = parseHexRgb(fgSafe);
  const bgLum = relLuminance(bg);
  const cr = contrastRatioLum(bgLum, relLuminance(fg));

  if (cr >= 3.0) return fgSafe;
  if (cr < 1.45) {
    const darkCr = contrastRatioLum(bgLum, relLuminance({ r: 17, g: 24, b: 39 }));
    const lightCr = contrastRatioLum(bgLum, 1);
    return darkCr >= lightCr ? '#111827' : '#ffffff';
  }

  const [h, s, l0] = rgbToHsl(fg.r, fg.g, fg.b);
  const darken = bgLum > 0.35;
  let lo = darken ? 0.14 : l0;
  let hi = darken ? l0 : 0.96;
  let bestHex = darken ? '#111827' : '#ffffff';

  for (let i = 0; i < 8; i++) {
    const mid = (lo + hi) / 2;
    const cand = hslToRgb(h, Math.min(1, s), mid);
    const candCr = contrastRatioLum(bgLum, relLuminance(cand));
    if (candCr >= 3.6) {
      bestHex = rgbToHex(cand);
      if (darken) lo = mid;
      else hi = mid;
    } else {
      if (darken) hi = mid;
      else lo = mid;
    }
  }
  return bestHex;
}

/**
 * Reconstructs physical column index `c` for every cell in every row using active rowSpan tracking.
 */
export function placeRowCellsWithColIndex(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const occupied = [];
  let maxCols = 0;
  const placed = list.map((row, r) => {
    if (!occupied[r]) occupied[r] = [];
    let c = 0;
    const out = [];
    for (const rawCell of (row || [])) {
      while (occupied[r][c]) c++;
      const rs = Math.max(1, Number(rawCell?.rs ?? rawCell?.rowSpan ?? 1) || 1);
      const cs = Math.max(1, Number(rawCell?.cs ?? rawCell?.colSpan ?? 1) || 1);
      out.push({ ...rawCell, c, rs, cs });
      for (let dr = 0; dr < rs; dr++) {
        if (!occupied[r + dr]) occupied[r + dr] = [];
        for (let dc = 0; dc < cs; dc++) occupied[r + dr][c + dc] = true;
      }
      c += cs;
    }
    if (c > maxCols) maxCols = c;
    return out;
  });
  return { placedRows: placed, colCount: maxCols };
}

/**
 * Column Boundary Invariant: collapses phantom merged sub-columns (e.g. Park Hyatt 7 -> 5 real cols)
 * while strictly conserving every real split boundary (e.g. Silkotel Extra bed cs:4 stays exact!).
 */
export function normalizePhantomColumns(rows, rawColWidths = null) {
  const { placedRows, colCount } = placeRowCellsWithColIndex(rows);
  if (colCount <= 1) {
    return {
      rows: placedRows,
      colWidths: Array.isArray(rawColWidths) ? rawColWidths.slice(0, colCount) : null,
      origCols: colCount,
      logicalCols: colCount
    };
  }

  const activeBoundary = new Array(colCount + 1).fill(false);
  activeBoundary[0] = true;
  activeBoundary[colCount] = true;

  for (const row of placedRows) {
    for (const cell of row) {
      if (cell.isEmptyFiller) continue;
      activeBoundary[cell.c] = true;
      activeBoundary[Math.min(colCount, cell.c + (cell.cs || 1))] = true;
    }
  }

  const logicalRanges = [];
  let start = 0;
  for (let b = 1; b <= colCount; b++) {
    if (activeBoundary[b]) {
      logicalRanges.push([start, b]);
      start = b;
    }
  }

  const colToLogical = new Array(colCount + 1);
  const hasRawW = Array.isArray(rawColWidths) && rawColWidths.length >= colCount;
  const newColWidths = hasRawW ? [] : null;

  logicalRanges.forEach(([s, e], li) => {
    for (let k = s; k < e; k++) colToLogical[k] = li;
    colToLogical[e] = li + 1;
    if (hasRawW) {
      let sumW = 0;
      for (let k = s; k < e; k++) sumW += Math.max(12, Number(rawColWidths[k] || 95));
      newColWidths.push(Math.round(sumW));
    }
  });

  const normalizedRows = placedRows.map((row) =>
    row.map((cell) => {
      const newC = colToLogical[cell.c];
      const newEnd = colToLogical[Math.min(colCount, cell.c + (cell.cs || 1))];
      return {
        ...cell,
        c: newC,
        cs: Math.max(1, newEnd - newC)
      };
    })
  );

  return {
    rows: normalizedRows,
    colWidths: newColWidths,
    origCols: colCount,
    logicalCols: logicalRanges.length
  };
}

function hasNonWhiteBg(bg) {
  if (!bg || typeof bg !== 'string') return false;
  const norm = bg.trim().toLowerCase();
  if (!norm || norm === 'transparent' || norm === 'none') return false;
  if (norm === '#fff' || norm === '#ffffff' || norm === 'white') return false;
  if (/^rgba?\(\s*255\s*,\s*255\s*,\s*255(?:\s*,\s*1(?:\.0+)?)?\s*\)$/.test(norm)) return false;
  if (/^rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*0(?:\.0+)?\s*\)$/.test(norm)) return false;
  return true;
}

/**
 * Expands every cell (including rowSpan / colSpan) into a 2D occupancy matrix M[r][c]
 * storing { originRow, originCol, isOrigin, cell }.
 */
export function buildOccupancyGrid(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const rowCount = list.length;
  const grid = Array.from({ length: rowCount }, () => []);
  let colCount = 0;

  for (let r = 0; r < rowCount; r++) {
    if (!grid[r]) grid[r] = [];
    let c = 0;
    for (const rawCell of (list[r] || [])) {
      while (grid[r][c]) c++;
      const rs = Math.max(1, Number(rawCell?.rs ?? rawCell?.rowSpan ?? 1) || 1);
      const cs = Math.max(1, Number(rawCell?.cs ?? rawCell?.colSpan ?? 1) || 1);
      if (typeof rawCell?.c === 'number' && Number.isInteger(rawCell.c) && rawCell.c > c) {
        let canAdvance = true;
        for (let probe = rawCell.c; probe < rawCell.c + cs; probe++) {
          if (grid[r][probe]) {
            canAdvance = false;
            break;
          }
        }
        if (canAdvance) c = rawCell.c;
      }
      const cell = { ...rawCell, c, rs, cs };
      for (let dr = 0; dr < rs; dr++) {
        if (!grid[r + dr]) grid[r + dr] = [];
        for (let dc = 0; dc < cs; dc++) {
          grid[r + dr][c + dc] = {
            originRow: r,
            originCol: c,
            isOrigin: dr === 0 && dc === 0,
            cell
          };
        }
      }
      c += cs;
    }
    if (c > colCount) colCount = c;
    if (grid[r].length > colCount) colCount = grid[r].length;
  }

  for (let r = 0; r < grid.length; r++) {
    if (grid[r].length > colCount) colCount = grid[r].length;
  }

  return { grid, rowCount, colCount };
}

/**
 * Mục 11 (Thẻ 7): Prunes redundant empty columns via 2D occupancy matrix M[r][c].
 * Keeps column c iff at least one row r has an origin cell at c (originCol === c) with:
 * - non-empty visible text after stripping invisible whitespace (cleanMultiline(cell.t)), OR
 * - numeric price flag cell.m === 1, OR
 * - single-column origin cell (cs === 1) with a non-white background color.
 * Horizontal span tails (originCol < c) NEVER keep column c; instead the origin cell shrinks cs
 * to the intersection of [originCol, originCol + origCs) with kept columns K, and colWidths is sliced by K.
 */
export function pruneRedundantEmptyColumns(rows, colWidths = null, palette = null) {
  const { grid, rowCount, colCount } = buildOccupancyGrid(rows);
  if (colCount === 0 || rowCount === 0) {
    return {
      rows: Array.isArray(rows) ? rows : [],
      colWidths: Array.isArray(colWidths) ? colWidths.slice(0, colCount) : null,
      keptCols: [],
      prunedCols: [],
      origCols: colCount,
      logicalCols: colCount
    };
  }

  const keptCols = [];
  const prunedCols = [];
  const keptSet = new Set();

  for (let c = 0; c < colCount; c++) {
    let keep = false;
    for (let r = 0; r < rowCount; r++) {
      const slot = grid[r]?.[c];
      if (!slot || slot.originCol !== c || slot.originRow !== r) continue;
      const cell = slot.cell;
      if (!cell || cell.isEmptyFiller) continue;
      const hasText = cleanMultiline(cell.t ?? cell.text ?? '').length > 0;
      const hasNumericPrice = cell.m === 1;
      const cellBg = cell.bg || (Array.isArray(palette) ? palette[cell.s || 0]?.bg : '');
      const hasSingleColBg = (cell.cs || 1) === 1 && hasNonWhiteBg(cellBg);
      if (hasText || hasNumericPrice || hasSingleColBg) {
        keep = true;
        break;
      }
    }
    if (keep) {
      keptCols.push(c);
      keptSet.add(c);
    } else {
      prunedCols.push(c);
    }
  }

  // Safety guard: never collapse an entirely blank table to 0 columns
  if (keptCols.length === 0) {
    const allCols = Array.from({ length: colCount }, (_, i) => i);
    const fallbackRows = [];
    for (let r = 0; r < rowCount; r++) {
      const outRow = [];
      for (let c = 0; c < colCount; c++) {
        const slot = grid[r]?.[c];
        if (slot && slot.isOrigin) outRow.push({ ...slot.cell });
      }
      fallbackRows.push(outRow);
    }
    return {
      rows: fallbackRows,
      colWidths: Array.isArray(colWidths) ? colWidths.slice(0, colCount) : null,
      keptCols: allCols,
      prunedCols: [],
      origCols: colCount,
      logicalCols: colCount
    };
  }

  const oldToNewCol = new Map();
  keptCols.forEach((origC, newIdx) => oldToNewCol.set(origC, newIdx));

  const prunedRows = [];
  for (let r = 0; r < rowCount; r++) {
    const outRow = [];
    for (let c = 0; c < colCount; c++) {
      const slot = grid[r]?.[c];
      if (!slot || !slot.isOrigin) continue;
      const cell = slot.cell;
      const origCs = Math.max(1, Number(cell.cs || 1));
      let firstKept = -1;
      let newCs = 0;
      for (let k = c; k < c + origCs; k++) {
        if (keptSet.has(k)) {
          if (firstKept === -1) firstKept = k;
          newCs++;
        }
      }
      if (newCs === 0) continue;
      outRow.push({
        ...cell,
        c: oldToNewCol.get(firstKept),
        cs: newCs
      });
    }
    prunedRows.push(outRow);
  }

  let nextColWidths = null;
  if (Array.isArray(colWidths) && colWidths.length > 0) {
    nextColWidths = keptCols.map((origC) => (origC < colWidths.length ? colWidths[origC] : 95));
  }

  return {
    rows: prunedRows,
    colWidths: nextColWidths,
    keptCols,
    prunedCols,
    origCols: colCount,
    logicalCols: keptCols.length
  };
}

function inferLogicalColCount(placedRows, rawColWidths) {
  let maxC = Array.isArray(rawColWidths) ? rawColWidths.length : 0;
  for (const row of (placedRows || [])) {
    for (const cell of (row || [])) {
      const end = (Number(cell.c) || 0) + Math.max(1, Number(cell.cs || 1));
      if (end > maxC) maxC = end;
    }
  }
  return maxC;
}

/**
 * Frozen v5.2.0 `computeMirrorColWidths`:
 * - Measures m:1 price cells at worst-case `basePrice + 500000` (zero reflow on markup toggle).
 * - Clamps Sheet pixelSize outliers (8..462px -> 36..320px).
 * - Redistributes cs > 1 constraints instead of skipping merged cells.
 * - Phase 3.5 Weighted Soft-Compression brings 6-7 real-col tables into crisp 480-536px on Mobile portrait (scale 0.70-0.81).
 */
export function computeMirrorColWidths(rows, rawColWidths, containerWidth, opts = {}) {
  const placed = (rows || []).every((r) => (r || []).every((c) => typeof c.c === 'number'))
    ? rows
    : placeRowCellsWithColIndex(rows).placedRows;
  const numCols = inferLogicalColCount(placed, rawColWidths);
  if (numCols === 0) return { colWidths: [], naturalWidth: 0, logicalCols: 0 };

  const vpW = Math.max(300, Number(containerWidth) || 375);
  const isMobile = vpW < 640;
  const isDenseMobile = isMobile && numCols >= 6;
  const hasSheetWidths = Array.isArray(rawColWidths) && rawColWidths.length === numCols;

  const FONT_PX = opts.fontPx || 11;
  const CELL_PAD_X = isDenseMobile ? 8 : 10;
  const MAX_MARKUP = 500000;

  const estPx = (str, isBold = false, isNum = false) => {
    const s = String(str || '').trim();
    if (!s) return 0;
    return Math.ceil(s.length * FONT_PX * (isNum ? 0.62 : (isBold ? 0.59 : 0.55)));
  };

  const palette = Array.isArray(opts.palette) ? opts.palette : null;
  const headerRowsCount = Math.max(0, Number(opts.headerRows || 0) || 0);

  const stats = Array.from({ length: numCols }, (_, j) => ({
    kind: 'filler',
    hasPrice: false,
    hasSingle: false,
    hasHdrDate: false,
    maxPricePx: 0,
    maxHdrDatePartPx: 0,
    maxWordPx: 0,
    maxLinePx: 0,
    maxLen: 0,
    sheetW: hasSheetWidths ? clamp(Number(rawColWidths[j]) || 90, 36, 320) : 0
  }));

  placed.forEach((row, ri) => {
    const isHdrRow = ri < headerRowsCount;
    for (const cell of row) {
      if ((cell.cs || 1) !== 1) continue;
      const st = stats[cell.c];
      if (!st) continue;
      st.hasSingle = true;
      const text = String(cell.t || '').trim();
      if (!text) continue;
      st.maxLen = Math.max(st.maxLen, text.length);

      if (cell.m === 1 && typeof cell.n === 'number') {
        st.hasPrice = true;
        const worstStr = formatVndDot(cell.n + MAX_MARKUP) + (cell.sf || '');
        st.maxPricePx = Math.max(st.maxPricePx, estPx(worstStr, true, true));
      } else if (isPriceLikeText(text)) {
        st.hasPrice = true;
        st.maxPricePx = Math.max(st.maxPricePx, estPx(text, true, true));
      }

      if (isHdrRow && DATE_TOKEN_TEST_RE.test(text)) {
        st.hasHdrDate = true;
        const cellFsPt = Number(palette?.[cell.s || 0]?.fs || 0);
        const effFontPx = Number.isFinite(cellFsPt) && cellFsPt > 0
          ? clamp(Math.round(cellFsPt * 1.333), FONT_PX, 15)
          : FONT_PX;
        DATE_TOKEN_RE.lastIndex = 0;
        let dm;
        while ((dm = DATE_TOKEN_RE.exec(text)) !== null) {
          const ym = DATE_FULL_YEAR_RE.exec(dm[0]);
          const pieces = ym ? [ym[1], ym[2]] : [dm[0]];
          for (const pc of pieces) {
            const px = Math.ceil(pc.length * effFontPx * 0.62);
            st.maxHdrDatePartPx = Math.max(st.maxHdrDatePartPx, px);
          }
        }
      }

      for (const line of text.split('\n')) {
        st.maxLinePx = Math.max(st.maxLinePx, estPx(line, !!cell.b, false));
        for (const w of line.trim().split(/\s+/)) {
          const capped = w.length > 16 ? w.slice(0, 16) : w;
          st.maxWordPx = Math.max(st.maxWordPx, estPx(capped, !!cell.b, false));
        }
      }
    }
  });

  const wHardMin = new Array(numCols).fill(42);
  const wCap = new Array(numCols).fill(180);
  const wPref = new Array(numCols).fill(80);

  for (let j = 0; j < numCols; j++) {
    const st = stats[j];
    const isCol0 = (j === 0);

    if (st.hasPrice) {
      st.kind = 'price';
      // T30-3 (v6.11.41): Guarantee sufficient width for 8-digit VND prices (10-11 chars e.g. 21.580.000, 36.800.000)
      // at 10pt (~13.3px) plus clear left/right padding so adjacent Villa price cells never jam together.
      wHardMin[j] = Math.max(88, Math.ceil(st.maxPricePx * 1.18) + CELL_PAD_X + 10);
      wCap[j] = Math.max(wHardMin[j] + 12, 114);
    } else if (st.maxLen > 0 && st.maxLen <= 14) {
      st.kind = 'short';
      const baseFloor = st.maxLen <= 3 ? 36 : 52;
      wHardMin[j] = Math.max(baseFloor, st.maxWordPx + CELL_PAD_X + 4);
      wCap[j] = isDenseMobile
        ? Math.max(wHardMin[j] + 8, Math.min(84, st.maxLinePx + CELL_PAD_X + 4))
        : Math.max(wHardMin[j] + 16, Math.min(118, st.maxLinePx + CELL_PAD_X + 8));
    } else if (st.hasSingle) {
      st.kind = 'text';
      if (isDenseMobile) {
        wHardMin[j] = Math.max(isCol0 ? 86 : 64, Math.min(96, st.maxWordPx + CELL_PAD_X + 2));
        wCap[j] = isCol0
          ? (numCols === 6 ? 132 : 120)
          : (numCols === 6 ? 106 : 94);
      } else {
        wHardMin[j] = Math.max(isCol0 ? 102 : 72, Math.min(120, st.maxWordPx + CELL_PAD_X + 4));
        wCap[j] = isCol0 ? 220 : 175;
      }
    } else {
      st.kind = 'filler';
      wHardMin[j] = 44;
      wCap[j] = isDenseMobile ? 82 : 108;
    }

    if (st.hasHdrDate) {
      const hdrDateFloor = Math.max(62, st.maxHdrDatePartPx + CELL_PAD_X + 4);
      wHardMin[j] = Math.max(wHardMin[j], hdrDateFloor);
      wCap[j] = Math.max(wCap[j], wHardMin[j] + 6);
    }

    if (hasSheetWidths) {
      const density = isDenseMobile ? 0.64 : (isMobile ? 0.78 : 0.95);
      wPref[j] = clamp(Math.round(st.sheetW * density), wHardMin[j], wCap[j]);
    } else {
      const estContent = st.hasPrice
        ? wHardMin[j] + 4
        : Math.min(wCap[j], Math.max(wHardMin[j], Math.round(st.maxLinePx * 0.68 + CELL_PAD_X)));
      wPref[j] = clamp(estContent, wHardMin[j], wCap[j]);
    }
  }

  // Phase 3: Constraint redistribution for cs > 1 merged cells
  for (const row of placed) {
    for (const cell of row) {
      const cs = cell.cs || 1;
      if (cs <= 1) continue;
      const s = cell.c;
      const e = Math.min(numCols, s + cs);
      if (e <= s) continue;
      const text = String(cell.t || '').trim();
      if (!text) continue;

      let reqPx = 0;
      if (cell.m === 1 && typeof cell.n === 'number') {
        reqPx = estPx(formatVndDot(cell.n + MAX_MARKUP) + (cell.sf || ''), true, true) + CELL_PAD_X + 2;
      } else {
        const longestWord = text.split(/\s+/).reduce((a, b) => (b.length > a.length ? b : a), '');
        reqPx = estPx(longestWord.slice(0, 16), !!cell.b, false) + CELL_PAD_X + 4;
      }

      let spanW = 0;
      for (let k = s; k < e; k++) spanW += wPref[k];
      if (spanW < reqPx) {
        const deficit = reqPx - spanW;
        const wSum = wPref.slice(s, e).reduce((a, b) => a + b, 0) || (e - s);
        for (let k = s; k < e; k++) {
          wPref[k] += Math.ceil(deficit * (wPref[k] / wSum));
          wHardMin[k] = Math.max(wHardMin[k], wPref[k]);
        }
      }
    }
  }

  // Phase 3.5: Weighted Soft-Compression for 6-7 col tables on Mobile portrait -> crisp 0.70-0.81 scale
  let totalW = wPref.reduce((a, b) => a + b, 0);
  if (isMobile && (numCols === 6 || numCols === 7)) {
    const wTarget = numCols === 6
      ? Math.max(480, Math.round(vpW / 0.74))
      : Math.max(510, Math.round(vpW / 0.70));

    if (totalW > wTarget) {
      const needCut = totalW - wTarget;
      const weights = stats.map((st, j) => {
        const slack = Math.max(0, wPref[j] - wHardMin[j]);
        if (slack === 0) return 0;
        const priority = st.kind === 'text' ? 1.6 : (st.kind === 'price' ? 0.4 : 0.25);
        return slack * priority;
      });
      const weightSum = weights.reduce((a, b) => a + b, 0);
      if (weightSum > 0) {
        for (let j = 0; j < numCols; j++) {
          if (weights[j] <= 0) continue;
          const cut = Math.min(wPref[j] - wHardMin[j], Math.floor(needCut * (weights[j] / weightSum)));
          wPref[j] -= cut;
        }
        totalW = wPref.reduce((a, b) => a + b, 0);
      }
    }
  }

  // Phase 4: Stretch proportionally to 100% when natural width fits inside containerWidth
  if (totalW < vpW && totalW > 0) {
    const ratio = vpW / totalW;
    let acc = 0;
    for (let j = 0; j < numCols; j++) {
      wPref[j] = (j === numCols - 1)
        ? Math.max(wHardMin[j], vpW - acc)
        : Math.round(wPref[j] * ratio);
      acc += wPref[j];
    }
    totalW = vpW;
  }

  return { colWidths: wPref, naturalWidth: totalW, logicalCols: numCols };
}

/**
 * Computes exact display scale and scrollability for 3-layer DOM.
 * v6.11.41 (T30-3): On Mobile (< 768px) when multi-column tables overflow viewport (`naturalWidth > vpW`),
 * NEVER squish/distort price columns into 375px — allow smooth horizontal scrolling strictly inside
 * `.tt-sheet-scroll` (`scrollable: true`, `scale: 1`) while `.tt-sheet-tbl-frame` clips page overflow.
 */
export function computeMirrorScale(naturalWidth, containerWidth) {
  const vpW = Math.max(300, Number(containerWidth) || 375);
  const natW = Math.max(vpW, Number(naturalWidth) || vpW);
  if (natW <= vpW + 1) {
    return { scale: 1, scaledWidth: vpW, scrollable: false };
  }
  const fitRatio = vpW / natW;
  if (vpW >= 768) {
    const scale = Math.max(0.72, Math.floor(fitRatio * 1000) / 1000);
    const scaledWidth = Math.ceil(natW * scale);
    return { scale, scaledWidth, scrollable: scaledWidth > vpW + 2 };
  }
  return { scale: 1, scaledWidth: natW, scrollable: true };
}

const SUB_AREA_DISALLOW_RE = /\b(?:CHUONG\s*TRINH|CTKM|HOP\s*DONG|CONTRACT|WHOLESALES?|TACTICAL|PROMOTION|PROMO|FLASH\s*SALE|COMMIT|VOUCHER|TOP\s*ACCOUNT|BANG\s*GIA|COMBO|PACKAGE|GOI\s*UU\s*DAI|UU\s*DAI|OFFER|EARLY\s*BIRD|LONG\s*STAY|CHINH\s*SACH|PHU\s*THU|GIOI\s*HAN\s*PHU\s*THU|SURCHARGE|GIA\s*BAO\s*GOM|BAO\s*GOM|INCLUSION|KHONG\s*BAO\s*GOM|EXCLUSION|TRE\s*EM|CHILD|GIUONG\s*PHU|EXTRA\s*BED|BUA\s*AN|AN\s*TOI|AN\s*TRUA|DINNER|LUNCH|GALA|HOAN\s*HUY|HUY\s*PHONG|CANCEL|DIEU\s*KIEN|QUY\s*DINH|LUU\s*Y|GHI\s*CHU|NOTE|REMARK|POLICY|TERMS|THOI\s*GIAN\s*AP\s*DUNG|THONG\s*TIN\s*LUU\s*TRU|NHAN\s*PHONG|TRA\s*PHONG|CHECK\s*IN|CHECK\s*OUT|DON\s*TIEN|XE\s*DUA\s*DON|SHUTTLE|THU\s*CUNG|PET|HOI\s*NGHI|MEETING|SPA|DICH\s*VU\s*KHAC|TIEN\s*ICH)\b/i;
const POLICY_TABLE_HDR_RE = /\b(?:PHU\s*THU|SURCHARGE|TRE\s*EM|CHILD|DO\s*TUOI|GIUONG\s*PHU|EXTRA\s*BED|BUA\s*AN|HOAN\s*HUY|HUY\s*PHONG|CANCEL|DICH\s*VU|DOI\s*TUONG)\b/i;
const ROOM_TABLE_HDR_RE = /\b(?:HANG\s*PHONG|LOAI\s*PHONG|ROOM\s*TYPE|ROOM\s*CATEGORY|VILLA|BUNGALOW)\b/i;
const NON_PRICE_COL_HDR_RE = /\b(?:SO\s*KHACH|SUC\s*CHUA|PAX|DIEN\s*TICH|M2|PHU\s*THU|TRE\s*EM|GIUONG\s*PHU|EXTRA\s*BED|GHI\s*CHU|NOTE|MO\s*TA|TIEN\s*ICH|LOAI\s*GIUONG|BED)\b/i;
const CLEAN_ROOM_VND_RE = /^\s*(\d{1,3}(?:[.,]\d{3})+)\s*((?:đ|vnđ|vnd)?)\s*$/i;

function foldAsciiMirror(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

function parseCleanRoomPriceVnd(rawText) {
  const m = CLEAN_ROOM_VND_RE.exec(String(rawText ?? ''));
  if (!m) return null;
  const n = Number(m[1].replace(/[.,]/g, ''));
  if (!Number.isSafeInteger(n) || n < 250000 || n > 500000000) return null;
  return { n, sf: m[2] ? m[2] : '' };
}

function extractSubAreaBridgeInfo(blk) {
  if (!blk || typeof blk !== 'object') return null;
  if (blk.type === 'section_header' || blk.type === 'program_banner') {
    const rawTxt = cleanMultiline(blk.text || '');
    if (!rawTxt || rawTxt.length > 220) return null;
    const lines = rawTxt.split('\n').map((s) => s.trim()).filter(Boolean);
    if (!lines.length || lines.length > 2) return null;
    if (lines[0].length > 90 || /^[-•+*]\s/.test(lines[0])) return null;
    const folded0 = foldAsciiMirror(lines[0]);
    const foldedAll = foldAsciiMirror(rawTxt);
    if (!folded0) return null;
    if (SUB_AREA_DISALLOW_RE.test(folded0)) return null;
    if (lines.length === 1 && SUB_AREA_DISALLOW_RE.test(foldedAll)) return null;
    return {
      text: rawTxt,
      bg: blk.bg || '',
      fg: blk.fg || '',
      b: blk.b !== undefined ? (blk.b ? 1 : 0) : 1,
      i: blk.i ? 1 : 0,
      a: blk.a || (lines.length === 2 ? 'c' : 'l'),
      fs: blk.fs,
      ff: blk.ff || blk.fontFamily || ''
    };
  }
  if (blk.type === 'text_block' && Array.isArray(blk.lines) && blk.lines.length >= 1 && blk.lines.length <= 2) {
    const lineObjs = blk.lines.map((ln) => (typeof ln === 'string' ? { t: ln } : (ln || {})));
    const combined = cleanMultiline(lineObjs.map((l) => String(l.t || '')).filter(Boolean).join('\n'));
    if (!combined || combined.length > 220) return null;
    const lines = combined.split('\n').map((s) => s.trim()).filter(Boolean);
    if (!lines.length || lines.length > 2) return null;
    if (lines[0].length > 90 || /^[-•+*]\s/.test(lines[0])) return null;
    const firstObj = lineObjs[0] || {};
    const hasHeadingSignal = Boolean(
      firstObj.b
      || hasNonWhiteBg(firstObj.bg)
      || (lines[0] === lines[0].toUpperCase() && /[A-ZÀ-Ỹ]/.test(lines[0]))
    );
    if (!hasHeadingSignal) return null;
    const folded0 = foldAsciiMirror(lines[0]);
    if (!folded0 || SUB_AREA_DISALLOW_RE.test(folded0)) return null;
    if (lines.length === 1 && SUB_AREA_DISALLOW_RE.test(foldAsciiMirror(combined))) return null;
    return {
      text: combined,
      bg: firstObj.bg || '',
      fg: firstObj.fg || '',
      b: firstObj.b !== undefined ? (firstObj.b ? 1 : 0) : 1,
      i: firstObj.i ? 1 : 0,
      a: firstObj.a || (hasNonWhiteBg(firstObj.bg) ? 'c' : 'l'),
      fs: firstObj.fs,
      ff: firstObj.ff || firstObj.fontFamily || ''
    };
  }
  return null;
}

function isRoomSubAreaHeaderBlock(blk) {
  return Boolean(extractSubAreaBridgeInfo(blk));
}

function tableHasRoomPrices(blk) {
  if (!blk || blk.type !== 'table' || !Array.isArray(blk.rows)) return false;
  for (const row of blk.rows) {
    for (const cell of (row || [])) {
      if (!cell || typeof cell !== 'object') continue;
      if (cell.m === 1 && Number.isSafeInteger(cell.n) && cell.n >= 250000) return true;
      if (parseCleanRoomPriceVnd(cell.t)) return true;
    }
  }
  return false;
}

function isLikelyRoomRateTableBlock(blk) {
  if (!blk || blk.type !== 'table' || !Array.isArray(blk.rows) || !blk.rows.length) return false;
  if (blk.isRoomRateTable === true) return true;
  if (blk.isRoomRateTable === false) return false;
  const hr = Math.max(0, Number(blk.hr ?? blk.headerRows ?? 0));
  const hdrText = foldAsciiMirror(
    blk.rows.slice(0, Math.max(1, hr)).flat().map((c) => c?.t || '').join(' ')
  );
  if (POLICY_TABLE_HDR_RE.test(hdrText) && !ROOM_TABLE_HDR_RE.test(hdrText)) return false;
  return tableHasRoomPrices(blk);
}

function collectRoomPriceColContext(tableBlk) {
  const { placedRows, colCount } = placeRowCellsWithColIndex(tableBlk.rows || []);
  const hr = Math.max(0, Number(tableBlk.hr ?? tableBlk.headerRows ?? 0));
  const priceColIndices = new Set();
  const nonPriceColIndices = new Set([0]);
  let defaultUnit = '';

  for (let ri = 0; ri < Math.min(hr, placedRows.length); ri++) {
    for (const cell of (placedRows[ri] || [])) {
      const folded = foldAsciiMirror(cell.t);
      if (NON_PRICE_COL_HDR_RE.test(folded) && (cell.cs || 1) === 1) {
        nonPriceColIndices.add(cell.c);
      }
    }
  }
  for (let ri = hr; ri < placedRows.length; ri++) {
    for (const cell of (placedRows[ri] || [])) {
      if (cell.m === 1 && Number.isSafeInteger(cell.n)) {
        if (!defaultUnit && cell.u) defaultUnit = cell.u;
        const cs = Math.max(1, Number(cell.cs || 1));
        for (let k = 0; k < cs; k++) priceColIndices.add(cell.c + k);
      }
    }
  }
  if (!defaultUnit && tableBlk.isRoomRateTable) defaultUnit = 'VND/room/night';
  return { colCount, hr, priceColIndices, nonPriceColIndices, defaultUnit };
}

function canCoalesceNextRoomTable(prevTbl, nextTbl, prevCtx) {
  if (!nextTbl || nextTbl.type !== 'table' || !Array.isArray(nextTbl.rows) || !nextTbl.rows.length) return false;
  if (nextTbl.isRoomRateTable === false) return false;
  const nextHr = Math.max(0, Number(nextTbl.hr ?? nextTbl.headerRows ?? 0));
  if (nextHr > 1) return false;
  if (nextHr === 1) {
    const hdrText = foldAsciiMirror((nextTbl.rows[0] || []).map((c) => c?.t || '').join(' '));
    if (POLICY_TABLE_HDR_RE.test(hdrText) && !ROOM_TABLE_HDR_RE.test(hdrText)) return false;
  }
  const { colCount: nextCols } = placeRowCellsWithColIndex(nextTbl.rows);
  if (nextCols < 2 || prevCtx.colCount < 2) return false;
  const hasPrices = tableHasRoomPrices(nextTbl);
  const sameCols = nextCols === prevCtx.colCount || Math.abs(nextCols - prevCtx.colCount) <= 1;
  return hasPrices && (sameCols || nextTbl.isRoomRateTable === true);
}

function restoreMarkupOnMergedRows(rows, nextHr, prevCtx, prevFirstHeaderText) {
  const { placedRows } = placeRowCellsWithColIndex(rows);
  const outRows = [];
  for (let ri = 0; ri < placedRows.length; ri++) {
    const row = placedRows[ri] || [];
    const isHdrRow = ri < nextHr;
    if (isHdrRow) {
      const rowText = foldAsciiMirror(row.map((c) => c?.t || '').join(' '));
      if (prevFirstHeaderText && rowText === prevFirstHeaderText) {
        continue; // Drop exact duplicate column header row
      }
      outRows.push(row.map((c) => ({ ...c })));
      continue;
    }
    const nextRow = row.map((cell) => {
      if (cell.m === 1 && Number.isSafeInteger(cell.n)) {
        return (!cell.u && prevCtx.defaultUnit) ? { ...cell, u: prevCtx.defaultUnit } : { ...cell };
      }
      const cIdx = Number(cell.c || 0);
      const cs = Math.max(1, Number(cell.cs || 1));
      if (cIdx === 0 && cs === 1) return { ...cell };
      let overlapsPriceCol = prevCtx.priceColIndices.size === 0;
      let isExplicitNonPrice = true;
      for (let k = 0; k < cs; k++) {
        if (prevCtx.priceColIndices.has(cIdx + k)) overlapsPriceCol = true;
        if (!prevCtx.nonPriceColIndices.has(cIdx + k)) isExplicitNonPrice = false;
      }
      if (!overlapsPriceCol || isExplicitNonPrice) return { ...cell };
      const parsed = parseCleanRoomPriceVnd(cell.t);
      if (!parsed) return { ...cell };
      return {
        ...cell,
        m: 1,
        n: parsed.n,
        ...(prevCtx.defaultUnit && !cell.u ? { u: prevCtx.defaultUnit } : {}),
        ...(parsed.sf && !cell.sf ? { sf: parsed.sf } : {})
      };
    });
    outRows.push(nextRow);
  }
  return outRows;
}

function internPaletteStyleObj(palette, styleObj) {
  const clean = {};
  if (styleObj.bg && styleObj.bg.toLowerCase() !== '#ffffff') clean.bg = styleObj.bg;
  if (styleObj.fg && styleObj.fg.toLowerCase() !== '#000000' && styleObj.fg.toLowerCase() !== '#111827') clean.fg = styleObj.fg;
  if (styleObj.b) clean.b = 1;
  if (styleObj.i) clean.i = 1;
  const rawA = String(styleObj.a || '').trim().toLowerCase();
  if (rawA === 'l' || rawA === 'left') clean.a = 'l';
  else if (rawA === 'c' || rawA === 'center') clean.a = 'c';
  else if (rawA === 'r' || rawA === 'right') clean.a = 'r';
  if (styleObj.v === 't' || styleObj.v === 'b') clean.v = styleObj.v;
  const fsNum = Number(styleObj.fs);
  if (Number.isFinite(fsNum) && fsNum > 0) clean.fs = fsNum;
  const ffStr = String(styleObj.ff || styleObj.fontFamily || '').trim();
  if (ffStr) clean.ff = ffStr;
  if (styleObj.bd) clean.bd = styleObj.bd;
  const key = JSON.stringify(clean);
  for (let i = 0; i < palette.length; i++) {
    if (JSON.stringify(palette[i] || {}) === key) return i;
  }
  palette.push(clean);
  return palette.length - 1;
}

/**
 * Client-Side Mirror Coalescer (v6.11.48 F8):
 * Merges split room-rate tables like `[table(isRoomRateTable), subAreaHeader(BẢN THUNG/BẢN AN), table(hr<=1)]`
 * into 1 continuous table, converting the sub-area banner into a full-colspan sub-header row (preserving
 * bg/fg/b/i/fs/ff/a) AND restoring `m: 1` markup metadata on room prices in the lower table.
 */
function coalesceSplitRoomRateBlocks(rawBlocks, palette) {
  if (!Array.isArray(rawBlocks) || rawBlocks.length < 2) return rawBlocks;
  const out = [];
  let i = 0;

  while (i < rawBlocks.length) {
    const cur = rawBlocks[i];
    if (!cur || cur.type !== 'table' || !isLikelyRoomRateTableBlock(cur)) {
      out.push(cur);
      i++;
      continue;
    }

    let merged = {
      ...cur,
      isRoomRateTable: true,
      rows: (cur.rows || []).map((r) => (Array.isArray(r) ? r.map((c) => ({ ...c })) : []))
    };
    let prevCtx = collectRoomPriceColContext(merged);
    const prevFirstHeaderText = prevCtx.hr > 0
      ? foldAsciiMirror((merged.rows[0] || []).map((c) => c?.t || '').join(' '))
      : '';
    let j = i + 1;

    while (j < rawBlocks.length) {
      const b1 = rawBlocks[j];
      const b2 = rawBlocks[j + 1];

      // Pattern 1: [roomTable] + [sub-area section_header/program_banner/text_block] + [continuation table]
      const bridgeInfo = extractSubAreaBridgeInfo(b1);
      if (bridgeInfo && canCoalesceNextRoomTable(merged, b2, prevCtx)) {
        const nextCols = placeRowCellsWithColIndex(b2.rows).colCount;
        const spanCols = Math.max(prevCtx.colCount, nextCols);
        const subStyleIdx = internPaletteStyleObj(palette, {
          bg: bridgeInfo.bg || '',
          fg: bridgeInfo.fg || '',
          b: bridgeInfo.b,
          i: bridgeInfo.i,
          a: bridgeInfo.a || 'l',
          fs: bridgeInfo.fs,
          ff: bridgeInfo.ff || '',
          bd: 15
        });
        merged.rows.push([
          {
            c: 0,
            t: cleanMultiline(bridgeInfo.text || ''),
            cs: spanCols,
            rs: 1,
            s: subStyleIdx,
            _subAreaHeader: 1
          }
        ]);
        const nextHr = Math.max(0, Number(b2.hr ?? b2.headerRows ?? 0));
        const restored = restoreMarkupOnMergedRows(b2.rows, nextHr, prevCtx, prevFirstHeaderText);
        merged.rows.push(...restored);
        prevCtx = collectRoomPriceColContext(merged);
        j += 2;
        continue;
      }

      // Pattern 2: [roomTable] + [continuation table with hr === 0] (split only by a blank row)
      if (b1 && b1.type === 'table' && Number(b1.hr ?? b1.headerRows ?? 0) === 0 && canCoalesceNextRoomTable(merged, b1, prevCtx)) {
        const restored = restoreMarkupOnMergedRows(b1.rows, 0, prevCtx, prevFirstHeaderText);
        merged.rows.push(...restored);
        prevCtx = collectRoomPriceColContext(merged);
        j += 1;
        continue;
      }

      break;
    }

    out.push(merged);
    i = j;
  }

  return out;
}

/**
 * Normalizes both mv:2 (`{ mv: 2, sp, blocks }`) and legacy mv:1 (`Array<block>`) into unified `{ mv, sp, blocks }`.
 */
export function normalizeSheetMirrorPayload(sheetMirror) {
  if (!sheetMirror) return { mv: 2, sp: [{}], blocks: [] };
  if (!Array.isArray(sheetMirror) && sheetMirror.mv === 2 && Array.isArray(sheetMirror.blocks)) {
    const sp = Array.isArray(sheetMirror.sp) && sheetMirror.sp.length
      ? sheetMirror.sp.map((st) => (st && typeof st === 'object' ? { ...st } : {}))
      : [{}];
    const coalescedBlocks = coalesceSplitRoomRateBlocks(sheetMirror.blocks, sp);
    return {
      mv: 2,
      sp,
      blocks: coalescedBlocks
    };
  }
  // Legacy mv:1 array -> adapt cleanly in memory with immediate phantom-column collapse & style extraction
  const rawBlocks = Array.isArray(sheetMirror) ? sheetMirror : [];
  const palette = [{}];
  const paletteIdx = new Map([['{}', 0]]);
  const internStyle = (obj) => {
    const clean = {};
    if (obj.bg && obj.bg.toLowerCase() !== '#ffffff') clean.bg = obj.bg;
    if (obj.fg && obj.fg.toLowerCase() !== '#000000' && obj.fg.toLowerCase() !== '#111827') clean.fg = obj.fg;
    if (obj.b) clean.b = 1;
    if (obj.i) clean.i = 1;
    if (obj.a === 'l' || obj.a === 'c' || obj.a === 'r') clean.a = obj.a;
    if (obj.v === 't' || obj.v === 'b') clean.v = obj.v;
    const fsNum = Number(obj.fs);
    if (Number.isFinite(fsNum) && fsNum > 0) clean.fs = fsNum;
    const ffStr = String(obj.ff || obj.fontFamily || '').trim();
    if (ffStr) clean.ff = ffStr;
    if (obj.bd) clean.bd = obj.bd;
    const k = JSON.stringify(clean);
    if (paletteIdx.has(k)) return paletteIdx.get(k);
    const id = palette.length;
    palette.push(clean);
    paletteIdx.set(k, id);
    return id;
  };

  const blocks = rawBlocks.map((blk) => {
    if (!blk || blk.type !== 'table') return blk;
    const norm = normalizePhantomColumns(blk.rows || [], blk.cw || null);
    // In mv:1, detect real header rows safely (never treat rows containing m:1 room prices as header!)
    let hr = 0;
    const rawHr = Number(blk.headerRows || 0);
    for (let r = 0; r < Math.min(rawHr, norm.rows.length); r++) {
      if ((norm.rows[r] || []).some((c) => c.m === 1)) break;
      hr = r + 1;
    }
    const adaptedRows = norm.rows.map((row, ri) =>
      row.map((cell) => {
        const isPrice = cell.m === 1 || isPriceLikeText(cell.t);
        const rawAlign = String(cell.a || '').trim().toLowerCase();
        const resolvedAlign = (rawAlign === 'l' || rawAlign === 'c' || rawAlign === 'r')
          ? rawAlign
          : ((ri < hr || isPrice) ? 'c' : '');
        const sIdx = internStyle({
          bg: cell.bg || '',
          fg: cell.fg || '',
          b: cell.b ? 1 : 0,
          i: cell.i ? 1 : 0,
          a: resolvedAlign,
          v: cell.v || '',
          fs: cell.fs,
          ff: cell.ff || cell.fontFamily || '',
          bd: cell.bd ?? 15
        });
        const out = { t: cell.t ?? '', c: cell.c };
        if (sIdx > 0) out.s = sIdx;
        if (cell.rs > 1) out.rs = cell.rs;
        if (cell.cs > 1) out.cs = cell.cs;
        if (cell.m === 1 && Number.isSafeInteger(cell.n)) {
          out.m = 1;
          out.n = cell.n;
          if (cell.u) out.u = cell.u;
          if (cell.sf) out.sf = cell.sf;
        }
        return out;
      })
    );
    return {
      ...blk,
      hr,
      cw: norm.colWidths,
      rows: adaptedRows
    };
  });

  const coalescedBlocks = coalesceSplitRoomRateBlocks(blocks, palette);
  return { mv: 1, sp: palette, blocks: coalescedBlocks };
}

function applyCellStyle(td, styleObj, resolvedFg, cellCtx = {}) {
  const st = styleObj || {};
  const bg = st.bg && st.bg.toLowerCase() !== '#ffffff' ? st.bg : '#ffffff';
  td.style.backgroundColor = bg;
  td.style.color = resolvedFg;
  if (st.b) td.style.fontWeight = '700';
  if (st.i) td.style.fontStyle = 'italic';

  // v6.11.48 strict 1:1 alignment contract ('l'|'c'|'r'|'' DEFAULT):
  // Always honor explicit Sheet alignment ('l' -> left, 'c' -> center, 'r' -> right);
  // for DEFAULT (''), center only headers & prices; preserve left-alignment on body text cells.
  const align = String(st.a || '').trim().toLowerCase();
  if (align === 'l' || align === 'left') td.style.textAlign = 'left';
  else if (align === 'c' || align === 'center') td.style.textAlign = 'center';
  else if (align === 'r' || align === 'right') td.style.textAlign = 'right';
  else {
    const isHdr = Boolean(cellCtx.isHeader);
    const isPrice = Boolean(cellCtx.isPrice);
    if (isHdr || isPrice) td.style.textAlign = 'center';
    else td.style.textAlign = 'left';
  }

  // Preserve 100% of leading/consecutive spaces and line breaks from Google Sheets on ALL text cells,
  // including header cells (use white-space: pre-wrap + overflow-wrap: break-word + <wbr> so \n is never lost).
  if (!cellCtx.isPrice) {
    const isHdr = Boolean(cellCtx.isHeader);
    const hasHdrDate = isHdr && DATE_TOKEN_TEST_RE.test(String(cellCtx.text || ''));
    td.style.whiteSpace = 'pre-wrap';
    td.style.overflowWrap = 'break-word';
    td.style.wordBreak = 'normal';
    if (isHdr) {
      td.style.overflow = 'hidden';
      td.style.boxSizing = 'border-box';
      if (hasHdrDate) {
        td.classList.add('tt-hdr-date-cell');
        td.style.lineHeight = '1.25';
      }
    }
  }

  if (st.v === 't') td.style.verticalAlign = 'top';
  else if (st.v === 'b') td.style.verticalAlign = 'bottom';
  else td.style.verticalAlign = 'middle';

  const fsNum = Number(st.fs);
  if (Number.isFinite(fsNum) && fsNum > 0) {
    td.style.fontSize = `${fsNum}pt`;
  }
  const mappedFont = resolveMirrorFontFamily(st.ff || st.fontFamily);
  if (mappedFont) {
    td.style.fontFamily = mappedFont;
  }

  // Always keep clean subtle gridlines; emphasize explicit Sheet borders when bd mask is set
  const bd = Number(st.bd || 0);
  if (bd > 0) {
    const bLine = '1px solid #CBD5E1';
    if (bd & 1) td.style.borderTop = bLine;
    if (bd & 2) td.style.borderRight = bLine;
    if (bd & 4) td.style.borderBottom = bLine;
    if (bd & 8) td.style.borderLeft = bLine;
  }
}

/**
 * Renders a single mv:2 (or adapted mv:1) table block into the 3-layer responsive DOM:
 * `.tt-sheet-frame > .tt-sheet-scroll > .tt-sheet-sizer > table.tt-sheet-table`
 * Returns `{ frame, table, syncLayout, destroy }`.
 */
export function renderSheetMirrorTable(block, palette = [{}], opts = {}) {
  const doc = opts.document || globalThis.document;
  const markup = Number(opts.markup || 0);
  const initialWidth = Math.max(300, Number(opts.containerWidth || 375));
  const isExportFlat = Boolean(opts.isExportFlat || opts.exportFlat || opts.disableResizeObserver || block?.exportFlat);

  // Pre-resolve readable foreground colors once for the entire palette (< 0.2ms)
  const resolvedPalette = (palette || [{}]).map((st) => {
    const s = st || {};
    const bg = s.bg && s.bg.toLowerCase() !== '#ffffff' ? s.bg : '#ffffff';
    const rawFg = s.fg || '#111827';
    return { ...s, _resolvedFg: resolveReadableFg(bg, rawFg) };
  });

  // Ensure rows are phantom-normalized, prune redundant empty columns, and enforce HTML5 rowSpan-thead invariant!
  const norm = normalizePhantomColumns(block.rows || [], block.cw || null);
  const pruned = pruneRedundantEmptyColumns(norm.rows, norm.colWidths, resolvedPalette);
  const rows = pruned.rows;
  const rawCw = pruned.colWidths;
  const locked = lockHeaderRowSpan(rows, block.hr ?? block.headerRows ?? 0);
  const hr = locked.hr;
  const allHeaderInBody = Boolean(block.allHeader || locked.markAllHeaderInBody);

  const frame = doc.createElement('div');
  frame.className = 'tt-sheet-tbl-frame tt-sheet-frame';
  frame.style.maxWidth = '100%';
  frame.style.overflowX = 'clip';
  const scroll = doc.createElement('div');
  scroll.className = 'tt-sheet-scroll';
  scroll.style.maxWidth = '100%';
  scroll.style.webkitOverflowScrolling = 'touch';
  const sizer = doc.createElement('div');
  sizer.className = 'tt-sheet-sizer';

  const table = doc.createElement('table');
  table.className = 'tt-sheet-table';
  table.setAttribute('data-tt-mirror-exact', '1');
  if (isExportFlat) {
    markExportFlat(frame);
    markExportFlat(scroll);
    markExportFlat(table);
  }
  const colgroup = doc.createElement('colgroup');
  table.appendChild(colgroup);

  const thead = doc.createElement('thead');
  const tbody = doc.createElement('tbody');

  rows.forEach((row, ri) => {
    const isHdr = ri < hr;
    const isHeaderStyleRow = isHdr || allHeaderInBody;
    const tr = doc.createElement('tr');
    if (allHeaderInBody) tr.className = 'tt-header-row';
    // IMPORTANT: Keep empty <tr></tr> for rows 100% covered by rowSpan > 1 from above!
    for (const cell of (row || [])) {
      const isTh = isHdr;
      const td = doc.createElement(isTh ? 'th' : 'td');
      if (isTh) td.scope = 'col';
      if ((cell.rs || 1) > 1) td.rowSpan = cell.rs;
      if ((cell.cs || 1) > 1) td.colSpan = cell.cs;

      const isNumericPrice = cell.m === 1 && Number.isSafeInteger(cell.n);
      const rawTxt = String(cell.t ?? '');
      const st = resolvedPalette[cell.s || 0] || resolvedPalette[0] || { _resolvedFg: '#111827' };
      applyCellStyle(td, st, st._resolvedFg, {
        isHeader: isHeaderStyleRow,
        isPrice: isNumericPrice || isPriceLikeText(rawTxt),
        colIdx: cell.c || 0,
        text: rawTxt
      });

      if (isNumericPrice) {
        const cleanSf = cell.sf ? String(cell.sf).normalize('NFC') : '';
        td.classList.add('tt-m1-price');
        td.setAttribute('data-base-price', String(cell.n));
        if (cell.pt) td.setAttribute('data-price-type', String(cell.pt));
        if (cleanSf) td.setAttribute('data-price-suffix', cleanSf);
        td.textContent = formatVndDot(cell.n + markup) + cleanSf;
      } else {
        appendProtectedDateNodes(doc, td, rawTxt, { isHeader: isHeaderStyleRow });
        if (isPriceLikeText(rawTxt)) td.classList.add('tt-m1-price');
      }
      tr.appendChild(td);
    }
    if (isHdr) thead.appendChild(tr);
    else tbody.appendChild(tr);
  });

  if (thead.childElementCount) table.appendChild(thead);
  if (tbody.childElementCount) table.appendChild(tbody);
  sizer.appendChild(table);
  scroll.appendChild(sizer);
  frame.appendChild(scroll);

  let currentScale = 1;
  let currentNatW = initialWidth;

  const updateScrollShadow = () => {
    const hasMore = scroll.scrollWidth > scroll.clientWidth + 2 &&
      (scroll.scrollLeft + scroll.clientWidth < scroll.scrollWidth - 2);
    frame.classList.toggle('has-scroll-right', hasMore);
  };

  const syncLayout = (explicitVpW = null) => {
    const vpW = Math.max(300, Number(explicitVpW) || scroll.clientWidth || frame.clientWidth || initialWidth);
    const { colWidths, naturalWidth, logicalCols } = computeMirrorColWidths(rows, rawCw, vpW, {
      headerRows: hr,
      palette: resolvedPalette
    });
    const { scale, scaledWidth, scrollable } = computeMirrorScale(naturalWidth, vpW, logicalCols);
    const stickyDecision = resolveStickyMirrorLayout({
      naturalWidth,
      viewportWidth: vpW,
      logicalCols,
      scrollable,
      isExportFlat
    });

    const compactMobileSticky = Boolean(stickyDecision.stickyActive && stickyDecision.compactMobile);
    const effectiveColWidths = colWidths.slice();
    if (compactMobileSticky && effectiveColWidths.length > 1) {
      // Cap sticky column 0 at <= 30% of mobile viewport (88..116px) so it never swallows price columns
      const col0Cap = Math.max(88, Math.min(116, Math.round(vpW * 0.30)));
      if (effectiveColWidths[0] > col0Cap) {
        effectiveColWidths[0] = col0Cap;
      }
      // Give scrolling columns clean horizontal breathing room at compact 10.5px font so VND digits never jam together
      for (let j = 1; j < effectiveColWidths.length; j++) {
        effectiveColWidths[j] = Math.max(66, effectiveColWidths[j] + 4);
      }
    }
    const effectiveNaturalWidth = compactMobileSticky
      ? effectiveColWidths.reduce((a, b) => a + b, 0)
      : naturalWidth;

    const effectiveScale = stickyDecision.disableTransformScale ? 1 : scale;
    const effectiveScaledWidth = stickyDecision.disableTransformScale ? effectiveNaturalWidth : scaledWidth;
    const effectiveScrollable = stickyDecision.stickyActive ? true : scrollable;

    currentScale = effectiveScale;
    currentNatW = effectiveNaturalWidth;

    colgroup.replaceChildren();
    for (const w of effectiveColWidths) {
      const col = doc.createElement('col');
      col.style.width = `${w}px`;
      colgroup.appendChild(col);
    }

    table.style.width = `${effectiveNaturalWidth}px`;
    table.style.transform = effectiveScale < 0.999 ? `scale(${effectiveScale})` : 'none';
    if (table.classList) {
      table.classList.toggle('tt-sticky-compact', compactMobileSticky);
    }
    sizer.style.width = `${effectiveScaledWidth}px`;

    if (stickyDecision.stickyActive) {
      sizer.style.height = 'auto';
    } else {
      const rawH = table.offsetHeight || table.scrollHeight || 0;
      if (rawH > 0) {
        sizer.style.height = `${Math.ceil(rawH * effectiveScale) + 2}px`;
      } else {
        // Fallback height estimation in headless/happy-dom before layout
        const estH = Math.max(44, rows.length * 30);
        sizer.style.height = `${Math.ceil(estH * effectiveScale) + 2}px`;
      }
    }

    applyStickyFirstColumnToTable(table, {
      stickyActive: stickyDecision.stickyActive,
      wrapEl: scroll,
      isExportFlat
    });

    frame.setAttribute('data-scrollable', effectiveScrollable ? '1' : '0');
    frame.setAttribute('data-sticky-room', stickyDecision.stickyActive ? '1' : '0');
    frame.setAttribute('data-sticky-compact', compactMobileSticky ? '1' : '0');
    scroll.style.overflowX = effectiveScrollable ? 'auto' : 'hidden';
    frame.classList.toggle('has-scroll-right', effectiveScrollable);
    return {
      colWidths: effectiveColWidths,
      naturalWidth: effectiveNaturalWidth,
      scale,
      scaledWidth,
      scrollable,
      logicalCols,
      stickyActive: stickyDecision.stickyActive,
      compactMobile: compactMobileSticky,
      stickyReason: stickyDecision.reason,
      disableTransformScale: stickyDecision.disableTransformScale,
      effectiveScale,
      effectiveScrollable
    };
  };

  const initialMetrics = syncLayout(initialWidth);

  const onScroll = () => updateScrollShadow();
  scroll.addEventListener('scroll', onScroll, { passive: true });

  let roOuter = null;
  let roTable = null;
  let destroyed = false;

  if (!opts.disableResizeObserver && typeof globalThis.ResizeObserver === 'function') {
    let timer = null;
    roOuter = new globalThis.ResizeObserver(() => {
      if (destroyed) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { if (!destroyed) syncLayout(); }, 60);
    });
    roOuter.observe(scroll);

    roTable = new globalThis.ResizeObserver(() => {
      if (destroyed) return;
      if (frame.getAttribute('data-sticky-room') === '1') {
        sizer.style.height = 'auto';
      } else {
        const rawH = table.offsetHeight || 0;
        if (rawH > 0) {
          sizer.style.height = `${Math.ceil(rawH * currentScale) + 2}px`;
        }
      }
      updateScrollShadow();
    });
    roTable.observe(table);
  }

  if (doc.fonts && doc.fonts.ready && typeof doc.fonts.ready.then === 'function') {
    doc.fonts.ready.then(() => {
      if (!destroyed) syncLayout();
    }).catch(() => {});
  }

  const destroy = () => {
    destroyed = true;
    scroll.removeEventListener('scroll', onScroll);
    try { roOuter?.disconnect(); } catch (_) {}
    try { roTable?.disconnect(); } catch (_) {}
  };

  return { frame, scroll, sizer, table, metrics: initialMetrics, syncLayout, destroy };
}

const MIRROR_COND_HEADING_RX = /^((?:[-•*+]\s*)?điều\s*kiện\s*áp\s*dụng\s*[:：])([\s\S]*)$/iu;

/**
 * Mục 9 (Thẻ 7) & Mục 4 (Thẻ 8): Shared text_block renderer preserving exact Sheet \n breaks without auto-splitting hyphens.
 * Relies on white-space: pre-wrap; overflow-wrap: break-word; word-break: normal; for clean Mobile wrapping.
 * For "Điều kiện áp dụng:" blocks/lines, applies semi-bold (600) only to the heading/prefix and normal weight (400) to condition items.
 */
export function renderMirrorTextBlock(doc, lines = [], opts = {}) {
  const d = doc || globalThis.document;
  const tbBox = d.createElement('div');
  tbBox.className = opts.className || 'tt-mirror-text-block';
  let inConditionBlock = false;

  const applyInlineFontMeta = (pNode, lnObj) => {
    if (!pNode.style) return;
    pNode.style.whiteSpace = 'pre-wrap';
    pNode.style.overflowWrap = 'break-word';
    pNode.style.wordBreak = 'normal';
    if (lnObj && typeof lnObj === 'object') {
      const hasBg = typeof lnObj.bg === 'string' && /^#[0-9a-fA-F]{3,6}$/.test(lnObj.bg.trim())
        && lnObj.bg.trim().toLowerCase() !== '#ffffff';
      const hasFg = typeof lnObj.fg === 'string' && /^#[0-9a-fA-F]{3,6}$/.test(lnObj.fg.trim());
      const bgHex = hasBg ? lnObj.bg.trim() : '#ffffff';
      if (hasBg) {
        pNode.style.backgroundColor = bgHex;
        pNode.style.padding = '3px 6px';
        pNode.style.borderRadius = '4px';
      }
      if (hasFg || hasBg) {
        pNode.style.color = resolveReadableFg(bgHex, hasFg ? lnObj.fg.trim() : '#111827');
      }
      const rawA = String(lnObj.a || '').trim().toLowerCase();
      if (rawA === 'l' || rawA === 'left') pNode.style.textAlign = 'left';
      else if (rawA === 'c' || rawA === 'center') pNode.style.textAlign = 'center';
      else if (rawA === 'r' || rawA === 'right') pNode.style.textAlign = 'right';
      if (lnObj.b) pNode.style.fontWeight = '700';
      if (lnObj.i) pNode.style.fontStyle = 'italic';
      const fsNum = Number(lnObj.fs);
      if (Number.isFinite(fsNum) && fsNum > 0) pNode.style.fontSize = `${fsNum}pt`;
      const mappedFont = resolveMirrorFontFamily(lnObj.ff || lnObj.fontFamily);
      if (mappedFont) pNode.style.fontFamily = mappedFont;
    }
  };

  for (const ln of (Array.isArray(lines) ? lines : [])) {
    const rawText = typeof ln === 'string' ? ln : (ln?.t ?? '');
    const cleaned = cleanMultiline(rawText);
    if (!cleaned) continue;
    const p = d.createElement('p');
    const isSingleLine = !cleaned.includes('\n');
    const trimmedStart = cleaned.trimStart();
    const isSubPlus = isSingleLine && /^\+\s/.test(trimmedStart);
    const isDash = isSingleLine && /^[-•*]\s/.test(trimmedStart);
    const condMatch = MIRROR_COND_HEADING_RX.exec(cleaned);
    const cls = ['tt-mt-line'];
    if (isSubPlus) cls.push('tt-mt-sub');
    else if (isDash) cls.push('tt-mt-bullet');

    if (condMatch) {
      inConditionBlock = true;
      const prefix = condMatch[1];
      const rest = condMatch[2] || '';
      const isTitleOnly = rest.trim() === '';
      cls.push(isTitleOnly ? 'tt-mt-cond-title' : 'tt-mt-cond-inline');
      p.className = cls.join(' ');
      applyInlineFontMeta(p, ln);
      if (p.style) {
        p.style.fontWeight = isTitleOnly ? '600' : '400';
      }
      if (typeof d.createTextNode === 'function') {
        const strong = d.createElement('strong');
        strong.className = 'tt-mt-cond-prefix';
        if (strong.style) strong.style.fontWeight = '600';
        strong.textContent = isTitleOnly ? cleaned : prefix;
        p.appendChild(strong);
        if (!isTitleOnly && rest) {
          p.appendChild(d.createTextNode(rest));
        }
      } else {
        p.textContent = cleaned;
      }
      tbBox.appendChild(p);
      continue;
    }

    const hasExplicitBold = Boolean(ln && typeof ln === 'object' && ln.b);
    if (inConditionBlock) {
      cls.push('tt-mt-cond-item');
      if (hasExplicitBold) cls.push('tt-mt-bold');
      p.className = cls.join(' ');
      applyInlineFontMeta(p, ln);
      // v6.11.48 F8: Honor explicit Sheet bold (ln.b === 1) on lines/headings below "Điều kiện áp dụng:"!
      if (p.style && !hasExplicitBold) {
        p.style.fontWeight = '400';
      }
      p.textContent = cleaned;
      tbBox.appendChild(p);
      continue;
    }

    if (hasExplicitBold) cls.push('tt-mt-bold');
    p.className = cls.join(' ');
    applyInlineFontMeta(p, ln);
    p.textContent = cleaned;
    tbBox.appendChild(p);
  }
  return tbBox;
}

/**
 * Instant (<2ms, 0 reflow) markup update across all m:1 price cells inside a container.
 */
export function applyMarkupToMirrorContainer(container, markupDelta) {
  if (!container) return 0;
  const delta = Number(markupDelta || 0);
  const cells = container.querySelectorAll('td[data-base-price], th[data-base-price]');
  let count = 0;
  for (const el of cells) {
    const base = Number(el.getAttribute('data-base-price'));
    if (!Number.isSafeInteger(base)) continue;
    const sf = el.getAttribute('data-price-suffix') || '';
    el.textContent = formatVndDot(base + delta) + sf;
    count++;
  }
  return count;
}
