/* Times Travel CTV — Auto-Fit Proportional Table Engine (v5.1.0 + v6.9.4 Sticky Room Column)
 * Pure Vanilla ESM, zero layout reflows (no getBoundingClientRect / canvas.measureText),
 * deterministic 100% in Browser & happy-dom QA.
 */

import {
  resolveStickyMirrorLayout,
  applyStickyFirstColumnToTable
} from './StickyPriceTable.js';

const ASCII_W = new Float32Array(128).fill(0.55);
for (let i = 48; i <= 57; i++) ASCII_W[i] = 0.63; // 0-9 tabular-nums
for (let i = 65; i <= 90; i++) ASCII_W[i] = 0.70; // A-Z
for (const ch of 'WMmw@%&') ASCII_W[ch.charCodeAt(0)] = 0.86;
for (const ch of '.,:;\'!|ilItjf/()[]-') ASCII_W[ch.charCodeAt(0)] = 0.31;
ASCII_W[32] = 0.28; // space

const TIER_ORDER = ['tier-roomy', 'tier-std', 'tier-dense', 'tier-ultra'];
const TIER_CONFIG = {
  'tier-roomy': { fsDesktop: 13.5, hfsDesktop: 12.5, fsMobile: 12.5, padYEm: 0.55, padXEm: 0.72, lh: 1.42 },
  'tier-std':   { fsDesktop: 12.5, hfsDesktop: 11.5, fsMobile: 12.0, padYEm: 0.48, padXEm: 0.58, lh: 1.36 },
  'tier-dense': { fsDesktop: 12.0, hfsDesktop: 11.0, fsMobile: 11.5, padYEm: 0.42, padXEm: 0.48, lh: 1.32 },
  'tier-ultra': { fsDesktop: 11.5, hfsDesktop: 10.5, fsMobile: 11.0, padYEm: 0.38, padXEm: 0.42, lh: 1.28 }
};

const MONEY_PURE_RE = /^[\s~<>±+-]*\d{1,3}(?:[.,]\d{3})+(?:\s*(?:đ|vnđ|vnd|k|\/đêm|\/phòng|\/villa|\/khách))?$/i;
const MONEY_SHORT_RE = /^[\s~<>±+-]*\d+(?:[.,]\d+)?\s*(?:tr|triệu|k)\b/i;
const MONEY_UNIT_SPLIT_RE = /^([\s~<>±+-]*\d{1,3}(?:[.,]\d{3})+)\s+((?:đ|vnđ|vnd)(?:\/[^\s]+)?)$/i;
const DATE_HDR_RE = /(thời\s*gian|giai\s*đoạn|áp\s*dụng|ngày|lưu\s*trú|date|period|stay|hiệu\s*lực)/i;
const DATE_VAL_RE = /\d{1,2}[\/\-.]\d{1,2}(?:[\/\-.]\d{2,4})?|\b\d{1,2}(?:,\d{1,2}){2,}\b/;
const HEADER_FULL_DATE_RE = /(?:\d{1,2}\+)*\d{1,2}\/\d{1,2}\/\d{4}/;
const HEADER_FULL_DATE_G_RE = /((?:\d{1,2}\+)*\d{1,2}\/\d{1,2}\/)(\d{4})/g;
const ROOM_HDR_RE = /(hạng\s*phòng|loại\s*phòng|room|villa|sản\s*phẩm|tuyến|tour|dịch\s*vụ|hạng\s*vé|đối\s*tượng)/i;
const PRICE_EMPTY_PLACEHOLDER_RE = /^(-|–|—|n\/a|na|x|full|hết|hết\s*phòng|liên\s*hệ|theo\s*yêu\s*cầu|\*)$/i;

export function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function charUnitWidth(code) {
  if (code < 128) return ASCII_W[code];
  if (code === 272) return 0.86; // Đ
  if (code === 273) return 0.56; // đ
  if ((code >= 192 && code <= 221) || (code >= 7840 && code <= 7928 && code % 2 === 0)) {
    return 0.70;
  }
  return 0.55;
}

export function estimateTextWidthPx(str, fontPx = 12, isBold = false) {
  const s = String(str || '');
  if (!s) return 0;
  let units = 0;
  for (let i = 0; i < s.length; i++) {
    units += charUnitWidth(s.charCodeAt(i));
  }
  return Math.ceil(units * fontPx * (isBold ? 1.06 : 1.0) * 1.04);
}

export function isPriceValueText(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  return MONEY_PURE_RE.test(s) || MONEY_SHORT_RE.test(s);
}

/**
 * Safely escape HTML and inject <wbr> break hints aware of column type.
 * Never breaks inside numbers (1.030.800.000) or body dd/mm/yyyy dates (01/11/2026).
 * For header date cells (`colType === 'HEADER_DATE'` or `opts.isHeader === true`), applies Hybrid 2-tier
 * protection: `<wbr>` after range hyphens (-, –, —) plus `dd/mm/<wbr><span class="tt-date-year">yyyy</span>`
 * so 4-digit years (e.g. 2026) wrap cleanly inside narrow mobile `thead th` without overlapping neighbor cols.
 */
export function injectSafeWbr(rawText, colType = 'MIXED_GENERIC', opts = {}) {
  const text = String(rawText ?? '');
  if (!text) return '';

  const isHeaderDate = colType === 'HEADER_DATE' || Boolean(opts && opts.isHeader);

  if (colType === 'MONEY_PRICE' && !isHeaderDate) {
    const trimmed = text.trim();
    const m = trimmed.match(MONEY_UNIT_SPLIT_RE);
    if (m) {
      return `<span class="tt-num-atom">${escapeHtml(m[1])}</span> <span class="tt-unit-atom">${escapeHtml(m[2])}</span>`;
    }
    if (isPriceValueText(trimmed)) {
      return `<span class="tt-num-atom">${escapeHtml(trimmed)}</span>`;
    }
    return escapeHtml(text).replace(/\n/g, '<br>');
  }

  // Insert null-char sentinel BEFORE escapeHtml so HTML entities (&lt;, &amp;, &#39;) are never split by ';' rules!
  let marked = text;
  if (isHeaderDate) {
    marked = marked
      .replace(/,(?!\s)(?!\d{3}(?:[,.]|$))/g, ',\u0000')
      .replace(/;(?!\s)/g, ';\u0000')
      .replace(/(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\s*([–—\-])\s*(\d{1,2}\/\d{1,2})/g, '$1 $2\u0000 $3')
      .replace(/([–—\-])(?=\s*\d{1,2}\/\d{1,2})/g, '$1\u0000');
    const escaped = escapeHtml(marked).replace(/\u0000+/g, '<wbr>').replace(/\n/g, '<br>');
    return escaped.replace(
      HEADER_FULL_DATE_G_RE,
      '<span class="tt-date-token tt-hdr-date-token" style="white-space:normal;display:inline;overflow-wrap:break-word;max-width:100%">$1<wbr><span class="tt-date-year" style="white-space:nowrap;display:inline-block">$2</span></span>'
    );
  }
  if (colType === 'DATE_RANGE') {
    marked = marked
      .replace(/,(?!\s)(?!\d{3}(?:[,.]|$))/g, ',\u0000')
      .replace(/;(?!\s)/g, ';\u0000')
      .replace(/(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\s*([–\-])\s*(\d{1,2}\/\d{1,2})/g, '$1 $2\u0000 $3');
  } else {
    marked = marked.replace(/[^\s]{17,}/g, (tok) => {
      if (/\d{1,2}\/\d{1,2}(?:\/\d{2,4})?/.test(tok)) return tok;
      return tok.replace(/([/,])(?!\s)/g, '$1\u0000');
    });
  }
  return escapeHtml(marked).replace(/\u0000/g, '<wbr>').replace(/\n/g, '<br>');
}

function splitAtomicTokens(text, colType) {
  const s = String(text || '').trim();
  if (!s) return [];
  if (colType === 'DATE_RANGE') {
    const withHints = s
      .replace(/,(?!\s)(?!\d{3}(?:[,.]|$))/g, ', ')
      .replace(/;(?!\s)/g, '; ')
      .replace(/(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\s*([–\-])\s*(\d{1,2}\/\d{1,2})/g, '$1 $2 $3');
    return withHints.split(/\s+/).filter(Boolean);
  }
  const tokens = [];
  for (const part of s.split(/\s+/)) {
    if (!part) continue;
    // Allow natural break after hyphen or en-dash (Inter-connecting -> 'Inter-', 'connecting'; 01/04/2026–29/04/2026)
    if (/[–—\-]/.test(part) && !/^\d+[-–—]\d+$/.test(part)) {
      const subs = part.split(/([–—\-])/);
      let acc = '';
      for (let i = 0; i < subs.length; i++) {
        const piece = subs[i];
        if (!piece) continue;
        if (piece === '-' || piece === '–' || piece === '—') {
          if (acc) {
            tokens.push(acc + piece);
            acc = '';
          } else {
            tokens.push(piece);
          }
        } else {
          if (acc) tokens.push(acc);
          acc = piece;
        }
      }
      if (acc) tokens.push(acc);
    } else if (part.length > 16 && part.includes('/')) {
      const subs = part.split('/');
      for (let i = 0; i < subs.length; i++) {
        const piece = i < subs.length - 1 ? subs[i] + '/' : subs[i];
        if (piece) tokens.push(piece);
      }
    } else {
      tokens.push(part);
    }
  }
  return tokens;
}

function normalizeCell(cell) {
  if (!cell || typeof cell !== 'object') {
    return { text: String(cell ?? ''), rowSpan: 1, colSpan: 1, isNumeric: false, raw: cell };
  }
  const rs = Math.max(1, Number(cell.rowSpan ?? cell.rs ?? 1) || 1);
  const cs = Math.max(1, Number(cell.colSpan ?? cell.cs ?? 1) || 1);
  const text = String(cell.text ?? cell.t ?? '');
  const isNumeric = Boolean(cell.isNumeric || (cell.m === 1 && Number.isSafeInteger(cell.n)));
  return {
    text,
    rowSpan: rs,
    colSpan: cs,
    isNumeric,
    bold: Boolean(cell.bold ?? cell.b),
    raw: cell
  };
}

export function buildVirtualGrid(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const grid = [];
  let maxCols = 0;
  for (let r = 0; r < list.length; r++) {
    if (!grid[r]) grid[r] = [];
    const rowCells = Array.isArray(list[r]) ? list[r] : (Array.isArray(list[r]?.cells) ? list[r].cells : []);
    let c = 0;
    for (const rawCell of rowCells) {
      while (grid[r][c]) c++;
      const norm = normalizeCell(rawCell);
      const token = { cell: norm, r, c, rs: norm.rowSpan, cs: norm.colSpan, isOrigin: true };
      for (let dr = 0; dr < norm.rowSpan; dr++) {
        if (!grid[r + dr]) grid[r + dr] = [];
        for (let dc = 0; dc < norm.colSpan; dc++) {
          grid[r + dr][c + dc] = (dr === 0 && dc === 0)
            ? token
            : { cell: norm, r, c, rs: norm.rowSpan, cs: norm.colSpan, isOrigin: false };
        }
      }
      c += norm.colSpan;
    }
    if (c > maxCols) maxCols = c;
  }
  return { grid, rowCount: list.length, colCount: maxCols };
}

function percentile(sortedNums, p) {
  if (!sortedNums.length) return 0;
  const idx = Math.min(sortedNums.length - 1, Math.max(0, Math.floor((sortedNums.length - 1) * p)));
  return sortedNums[idx];
}

function pickDensityTier(colCount, viewportMode) {
  let idx = colCount <= 5 ? 0 : colCount <= 7 ? 1 : colCount <= 9 ? 2 : 3;
  if (viewportMode === 'fullscreen' && idx > 0) idx -= 1;
  return TIER_ORDER[idx];
}

export function extractTableModelFromDom(tableEl) {
  const readSection = (sec) => {
    if (!sec) return [];
    return [...sec.querySelectorAll(':scope > tr')].map((tr) =>
      [...tr.children]
        .filter((n) => n.tagName === 'TH' || n.tagName === 'TD')
        .map((cell) => ({
          text: String(cell.textContent || '').trim(),
          rowSpan: Math.max(1, Number(cell.rowSpan || cell.getAttribute?.('rowspan') || 1) || 1),
          colSpan: Math.max(1, Number(cell.colSpan || cell.getAttribute?.('colspan') || 1) || 1),
          isNumeric: cell.classList?.contains('tt-price-cell') || cell.classList?.contains('tt-sheet-num'),
          bold: cell.tagName === 'TH' || cell.classList?.contains('tt-mirror-bold'),
          el: cell
        }))
    );
  };
  const thead = tableEl.querySelector(':scope > thead');
  const tbody = tableEl.querySelector(':scope > tbody');
  return {
    theadRows: readSection(thead),
    tbodyRows: readSection(tbody)
  };
}

export function analyzeTableSchema(tableModel, options = {}) {
  const model = tableModel && typeof tableModel.querySelector === 'function'
    ? extractTableModelFromDom(tableModel)
    : (tableModel || { theadRows: [], tbodyRows: [] });

  const viewportMode = options.viewportMode || 'desktop';
  const containerWidth = Math.max(280, Number(options.containerWidth || (viewportMode === 'mobile' ? 375 : 800)) || 800);

  const headV = buildVirtualGrid(model.theadRows);
  const bodyV = buildVirtualGrid(model.tbodyRows);
  const colCount = Math.max(1, headV.colCount, bodyV.colCount);

  const densityTier = pickDensityTier(colCount, viewportMode);
  const tier = TIER_CONFIG[densityTier];
  const fontSizePx = viewportMode === 'mobile' ? tier.fsMobile : tier.fsDesktop;
  const hdrFontSizePx = viewportMode === 'mobile' ? Math.max(10.5, tier.fsMobile - 0.5) : tier.hfsDesktop;
  const padX = Math.round(fontSizePx * tier.padXEm * 10) / 10;
  const padY = Math.round(fontSizePx * tier.padYEm * 10) / 10;
  const pxOverhead = Math.ceil(2 * padX + 2);

  // Gather per-column header texts and body cell samples (skip colspan > 1 banner rows)
  const colStats = Array.from({ length: colCount }, (_, c) => ({
    index: c,
    hdrSingleTexts: [],
    bodyTexts: [],
    numTexts: [],
    nonEmptyCount: 0,
    priceMatchCount: 0,
    placeholderCount: 0,
    dateMatchCount: 0,
    rowSpanGt1Rows: 0,
    hasRowSpanGt1: false
  }));

  for (let r = 0; r < headV.rowCount; r++) {
    for (let c = 0; c < colCount; c++) {
      const slot = headV.grid[r]?.[c];
      if (!slot || !slot.isOrigin) continue;
      if (slot.cs === 1 && slot.cell.text.trim()) {
        colStats[c].hdrSingleTexts.push(slot.cell.text.trim());
      }
    }
  }

  for (let r = 0; r < bodyV.rowCount; r++) {
    for (let c = 0; c < colCount; c++) {
      const slot = bodyV.grid[r]?.[c];
      if (!slot) continue;
      if (slot.cs > 1) continue; // full/partial banner row
      if (slot.rs > 1) {
        colStats[c].hasRowSpanGt1 = true;
        colStats[c].rowSpanGt1Rows++;
      }
      if (!slot.isOrigin) continue;
      const t = slot.cell.text.trim();
      if (!t) continue;
      colStats[c].nonEmptyCount++;
      colStats[c].bodyTexts.push(t);
      if (slot.cell.isNumeric || isPriceValueText(t)) {
        colStats[c].priceMatchCount++;
        colStats[c].numTexts.push(t);
      } else if (PRICE_EMPTY_PLACEHOLDER_RE.test(t)) {
        colStats[c].placeholderCount++;
      }
      if (DATE_VAL_RE.test(t)) {
        colStats[c].dateMatchCount++;
      }
    }
  }

  // Classify each physical column into 1 of 6 semantic types
  let roomColAssigned = false;
  const columns = colStats.map((st, c) => {
    const hdrJoined = st.hdrSingleTexts.join(' ');
    const lengths = st.bodyTexts.map((s) => s.length).sort((a, b) => a - b);
    const medLen = percentile(lengths, 0.5);
    const p90Len = percentile(lengths, 0.9);
    const p95Len = percentile(lengths, 0.95);
    const effectivePriceDenom = Math.max(1, st.nonEmptyCount - st.placeholderCount);
    const priceRatio = st.numTexts.length > 0 ? (st.priceMatchCount / effectivePriceDenom) : 0;
    const dateRatio = st.nonEmptyCount > 0 ? (st.dateMatchCount / st.nonEmptyCount) : 0;
    const rowSpanRatio = bodyV.rowCount > 0 ? (st.rowSpanGt1Rows / bodyV.rowCount) : 0;

    let type = 'MIXED_GENERIC';
    if (st.priceMatchCount > 0 && priceRatio >= 0.55) {
      type = 'MONEY_PRICE';
    } else if (
      DATE_HDR_RE.test(hdrJoined) ||
      dateRatio >= 0.4 ||
      (c === 0 && rowSpanRatio >= 0.25 && !ROOM_HDR_RE.test(hdrJoined))
    ) {
      type = 'DATE_RANGE';
    } else if (
      !roomColAssigned && (
        ROOM_HDR_RE.test(hdrJoined) ||
        (c <= 1 && medLen >= 6 && medLen <= 60)
      )
    ) {
      type = 'ROOM_NAME';
      roomColAssigned = true;
    } else if (p95Len > 0 && p95Len <= 10 && st.hdrSingleTexts.every((h) => h.length <= 16)) {
      type = 'CODE_SHORT';
    } else if (p90Len > 48 || st.bodyTexts.some((t) => t.includes('\n') && t.length > 48)) {
      type = 'LONG_TEXT';
    } else if (!roomColAssigned && c === 0) {
      type = 'ROOM_NAME';
      roomColAssigned = true;
    }

    // Measure header and body token/line widths in px
    let maxHdrWordPx = 0;
    let maxHdrLinePx = 0;
    let hasHdrFullDate = false;
    let maxHdrDatePartPx = 0;
    for (const h of st.hdrSingleTexts) {
      if (HEADER_FULL_DATE_RE.test(h)) {
        hasHdrFullDate = true;
        HEADER_FULL_DATE_G_RE.lastIndex = 0;
        let dm;
        while ((dm = HEADER_FULL_DATE_G_RE.exec(h)) !== null) {
          maxHdrDatePartPx = Math.max(
            maxHdrDatePartPx,
            estimateTextWidthPx(dm[1], hdrFontSizePx, true),
            estimateTextWidthPx(dm[2], hdrFontSizePx, true)
          );
        }
      }
      for (const ln of h.split('\n')) {
        const lpx = estimateTextWidthPx(ln.trim(), hdrFontSizePx, true);
        if (lpx > maxHdrLinePx) maxHdrLinePx = lpx;
        for (const tok of splitAtomicTokens(ln, 'MIXED_GENERIC')) {
          const wpx = estimateTextWidthPx(tok.slice(0, 18), hdrFontSizePx, true);
          if (wpx > maxHdrWordPx) maxHdrWordPx = wpx;
        }
      }
    }

    let maxAtomicTokenPx = maxHdrWordPx;
    const lineWidths = [];
    for (const val of st.bodyTexts) {
      for (const ln of val.split('\n')) {
        const trimmed = ln.trim();
        if (!trimmed) continue;
        lineWidths.push(estimateTextWidthPx(trimmed, fontSizePx, type === 'ROOM_NAME'));
        for (const tok of splitAtomicTokens(trimmed, type)) {
          const capped = tok.length > 20 ? tok.slice(0, 18) : tok;
          const wpx = estimateTextWidthPx(capped, fontSizePx, type === 'ROOM_NAME');
          if (wpx > maxAtomicTokenPx) maxAtomicTokenPx = wpx;
        }
      }
    }
    lineWidths.sort((a, b) => a - b);
    const p85LinePx = percentile(lineWidths, 0.85);
    const p90LinePx = percentile(lineWidths, 0.90);
    const maxLinePx = lineWidths.length ? lineWidths[lineWidths.length - 1] : maxHdrLinePx;

    let minWidthPx = 80;
    let idealWidthPx = 120;

    if (type === 'MONEY_PRICE') {
      let maxNumPx = 0;
      for (const nv of st.numTexts) {
        const m = nv.match(MONEY_UNIT_SPLIT_RE);
        if (m && densityTier === 'tier-ultra') {
          const numOnly = estimateTextWidthPx(m[1], fontSizePx, true);
          if (numOnly > maxNumPx) maxNumPx = numOnly;
        } else {
          const fullPx = estimateTextWidthPx(nv, fontSizePx, true);
          if (fullPx > maxNumPx) maxNumPx = fullPx;
        }
      }
      // Guarantee strict non-overlapping minimum width for numeric prices
      minWidthPx = Math.max(maxNumPx, Math.min(maxHdrWordPx, 92)) + pxOverhead + 4;
      if (st.numTexts.some((nv) => nv.length >= 9)) {
        minWidthPx = Math.max(minWidthPx, 86);
      }
      idealWidthPx = Math.max(minWidthPx, Math.min(Math.max(maxHdrLinePx, maxNumPx) + pxOverhead + 4, Math.ceil(minWidthPx * 1.22)));
    } else if (type === 'DATE_RANGE') {
      minWidthPx = Math.max(Math.min(maxAtomicTokenPx, 96) + pxOverhead, 84);
      idealWidthPx = Math.max(minWidthPx, Math.min(Math.max(p90LinePx, maxHdrLinePx) + pxOverhead, 138));
    } else if (type === 'ROOM_NAME') {
      minWidthPx = Math.max(Math.min(maxAtomicTokenPx, 148) + pxOverhead, 118);
      idealWidthPx = Math.max(minWidthPx, Math.min(Math.max(p90LinePx, maxHdrLinePx) + pxOverhead, 235));
    } else if (type === 'CODE_SHORT') {
      minWidthPx = Math.max(Math.min(maxAtomicTokenPx, 82) + pxOverhead, 56);
      idealWidthPx = Math.max(minWidthPx, Math.min(Math.max(maxLinePx, maxHdrLinePx) + pxOverhead, 96));
    } else {
      minWidthPx = Math.max(Math.min(maxAtomicTokenPx, 140) + pxOverhead, 135);
      idealWidthPx = Math.max(minWidthPx, Math.min(Math.max(p85LinePx, maxHdrLinePx) + pxOverhead, 290));
    }

    if (hasHdrFullDate) {
      const hdrDateMin = Math.max(62, maxHdrDatePartPx + pxOverhead + 2);
      minWidthPx = Math.max(minWidthPx, hdrDateMin);
      idealWidthPx = Math.max(idealWidthPx, minWidthPx);
    }

    return {
      index: c,
      type,
      hasRowSpanGt1: st.hasRowSpanGt1,
      minWidthPx: Math.ceil(minWidthPx),
      idealWidthPx: Math.ceil(Math.max(minWidthPx, idealWidthPx)),
      finalWidthPx: Math.ceil(minWidthPx),
      widthPct: 0
    };
  });

  // Multi-tier Header Balancing for colspan > 1 cells in thead
  for (let r = 0; r < headV.rowCount; r++) {
    for (let c = 0; c < colCount; c++) {
      const slot = headV.grid[r]?.[c];
      if (!slot || !slot.isOrigin || slot.cs <= 1) continue;
      const txt = slot.cell.text.trim();
      if (!txt) continue;
      // Skip full-table title banners spanning all columns
      if (slot.cs >= colCount) continue;
      let maxHWord = 0;
      for (const tok of splitAtomicTokens(txt, 'MIXED_GENERIC')) {
        const wpx = estimateTextWidthPx(tok.slice(0, 18), hdrFontSizePx, true);
        if (wpx > maxHWord) maxHWord = wpx;
      }
      const req = Math.max(maxHWord, Math.ceil(estimateTextWidthPx(txt, hdrFontSizePx, true) / 2)) + pxOverhead;
      let spanSum = 0;
      const endC = Math.min(colCount, c + slot.cs);
      for (let i = c; i < endC; i++) spanSum += columns[i].minWidthPx;
      if (spanSum < req) {
        const delta = Math.ceil((req - spanSum) / Math.max(1, endC - c));
        for (let i = c; i < endC; i++) {
          columns[i].minWidthPx += delta;
          columns[i].idealWidthPx = Math.max(columns[i].idealWidthPx, columns[i].minWidthPx);
        }
      }
    }
  }

  const sumMinWidth = columns.reduce((s, col) => s + col.minWidthPx, 0);
  const needsHorizontalScroll = sumMinWidth > containerWidth;

  if (!needsHorizontalScroll) {
    const spare = containerWidth - sumMinWidth;
    const flexWeights = columns.map((col) => {
      const baseFlex = Math.max(0, col.idealWidthPx - col.minWidthPx);
      const mult = (col.type === 'ROOM_NAME' || col.type === 'LONG_TEXT') ? 1.5
        : (col.type === 'MONEY_PRICE' ? 0.35 : 0.8);
      return baseFlex * mult + (col.type === 'MONEY_PRICE' ? 1 : 4);
    });
    const totalFlex = flexWeights.reduce((a, b) => a + b, 0) || 1;
    let accPct = 0;
    for (let i = 0; i < columns.length; i++) {
      const extra = (spare * flexWeights[i]) / totalFlex;
      columns[i].finalWidthPx = Math.round(columns[i].minWidthPx + extra);
      if (i === columns.length - 1) {
        columns[i].widthPct = Math.max(1, Math.round((100 - accPct) * 100) / 100);
      } else {
        const pct = Math.round(((columns[i].finalWidthPx / containerWidth) * 100) * 100) / 100;
        columns[i].widthPct = pct;
        accPct += pct;
      }
    }
  } else {
    for (const col of columns) {
      col.finalWidthPx = col.minWidthPx;
      col.widthPct = Math.round(((col.minWidthPx / sumMinWidth) * 100) * 100) / 100;
    }
  }

  const shouldFlattenPeriodOnMobile =
    viewportMode === 'mobile' &&
    colCount >= 3 &&
    columns[0]?.type === 'DATE_RANGE' &&
    Boolean(columns[0]?.hasRowSpanGt1);

  let stickyColIndex = -1;
  if (shouldFlattenPeriodOnMobile) {
    // After flattening, physical col 1 (ROOM_NAME) moves cleanly to col 0!
    stickyColIndex = 0;
  } else if (columns[0] && columns[0].type === 'ROOM_NAME' && !columns[0].hasRowSpanGt1) {
    stickyColIndex = 0;
  }

  return {
    colCount,
    densityTier,
    fontSizePx,
    hdrFontSizePx,
    padX,
    padY,
    columns,
    sumMinWidth,
    tableWidthPx: needsHorizontalScroll ? sumMinWidth : containerWidth,
    needsHorizontalScroll,
    stickyColIndex,
    shouldFlattenPeriodOnMobile
  };
}

/**
 * Transform multi-tier thead & rowspan tbody on Mobile when col 0 is DATE_RANGE with rowSpan > 1.
 * Strictly conserves total colSpan === (colCount - 1) across every thead and tbody row.
 * Zero emoji in group banner text ("Giai đoạn: ...").
 */
export function transformMobilePeriodTable(tableModel, schema) {
  const colCount = schema?.colCount || 0;
  if (!schema?.shouldFlattenPeriodOnMobile || colCount < 3) {
    return {
      flattened: false,
      colCount,
      theadRows: tableModel.theadRows || [],
      tbodyRows: tableModel.tbodyRows || []
    };
  }

  const newColCount = colCount - 1;
  const headV = buildVirtualGrid(tableModel.theadRows || []);
  const bodyV = buildVirtualGrid(tableModel.tbodyRows || []);

  // Transform thead: remove origin cells at (c === 0 && cs === 1), decrement cs by 1 if (c === 0 && cs > 1)
  const newTheadRows = [];
  for (let r = 0; r < headV.rowCount; r++) {
    const outRow = [];
    for (let c = 0; c < colCount; c++) {
      const slot = headV.grid[r]?.[c];
      if (!slot || !slot.isOrigin) continue;
      if (c === 0) {
        if (slot.cs === 1) continue; // Drop DATE_RANGE column header cell completely
        outRow.push({
          ...slot.cell.raw,
          text: slot.cell.text,
          t: slot.cell.text,
          rowSpan: slot.rs,
          rs: slot.rs,
          colSpan: slot.cs - 1,
          cs: slot.cs - 1
        });
      } else {
        outRow.push({
          ...slot.cell.raw,
          text: slot.cell.text,
          t: slot.cell.text,
          rowSpan: slot.rs,
          rs: slot.rs,
          colSpan: slot.cs,
          cs: slot.cs
        });
      }
    }
    if (outRow.length) newTheadRows.push(outRow);
  }

  // Transform tbody: hoist col 0 period changes into plain-text group rows
  const newTbodyRows = [];
  let lastPeriod = null;
  for (let r = 0; r < bodyV.rowCount; r++) {
    const slot0 = bodyV.grid[r]?.[0];
    if (slot0 && slot0.isOrigin && slot0.cs >= colCount) {
      // Full-width banner row inside tbody -> shrink colSpan by 1
      newTbodyRows.push([{
        ...slot0.cell.raw,
        text: slot0.cell.text,
        t: slot0.cell.text,
        rowSpan: slot0.rs,
        rs: slot0.rs,
        colSpan: newColCount,
        cs: newColCount,
        isFullBanner: true
      }]);
      continue;
    }

    const periodText = slot0 ? String(slot0.cell.text || '').replace(/\s+/g, ' ').trim() : '';
    if (periodText && periodText !== lastPeriod) {
      newTbodyRows.push([{
        text: `Giai đoạn: ${periodText}`,
        t: `Giai đoạn: ${periodText}`,
        rowSpan: 1,
        rs: 1,
        colSpan: newColCount,
        cs: newColCount,
        isPeriodGroupRow: true
      }]);
      lastPeriod = periodText;
    }

    const outRow = [];
    for (let c = 1; c < colCount; c++) {
      const slot = bodyV.grid[r]?.[c];
      if (!slot || !slot.isOrigin) continue;
      outRow.push({
        ...slot.cell.raw,
        text: slot.cell.text,
        t: slot.cell.text,
        rowSpan: slot.rs,
        rs: slot.rs,
        colSpan: slot.cs,
        cs: slot.cs
      });
    }
    if (outRow.length) newTbodyRows.push(outRow);
  }

  return {
    flattened: true,
    colCount: newColCount,
    theadRows: newTheadRows,
    tbodyRows: newTbodyRows
  };
}

export function applyAutoFitColgroup(tableEl, schema, containerWidth) {
  if (!tableEl || !schema) return;
  if (tableEl.getAttribute?.('data-tt-mirror-exact') === '1') return;
  const doc = tableEl.ownerDocument || globalThis.document;
  const boxW = Math.max(280, Number(containerWidth || schema.tableWidthPx || 800) || 800);

  tableEl.setAttribute('data-autofit', '1');
  tableEl.setAttribute('data-density', schema.densityTier);

  let cg = tableEl.querySelector(':scope > colgroup');
  if (!cg) {
    cg = doc.createElement('colgroup');
    tableEl.insertBefore(cg, tableEl.firstChild);
  } else {
    cg.replaceChildren();
  }

  const overflows = schema.sumMinWidth > boxW;
  if (overflows) {
    tableEl.style.width = `${schema.sumMinWidth}px`;
    tableEl.style.minWidth = `${schema.sumMinWidth}px`;
    for (const col of schema.columns) {
      const colEl = doc.createElement('col');
      colEl.style.width = `${col.minWidthPx}px`;
      colEl.setAttribute('data-col-type', col.type);
      cg.appendChild(colEl);
    }
  } else {
    tableEl.style.width = '100%';
    tableEl.style.minWidth = '0';
    for (const col of schema.columns) {
      const colEl = doc.createElement('col');
      colEl.style.width = `${col.widthPct}%`;
      colEl.setAttribute('data-col-type', col.type);
      cg.appendChild(colEl);
    }
  }

  const vp = tableEl.closest?.('.tt-table-viewport, .p4scroll, .tt-sheet-table-wrap');
  if (vp) {
    vp.classList.add('tt-table-viewport');
    vp.classList.toggle('has-overflow-right', overflows);
    const staleHint = vp.nextElementSibling;
    if (staleHint && staleHint.classList?.contains('tt-table-scroll-hint')) {
      staleHint.remove();
    }
  }
}

/**
 * Convenience helper to apply Auto-Fit <colgroup>, safe <wbr>, and smart sticky
 * to any already-built DOM <table> (Allotment, Stay Search, Tickets, Landtour prices, Merged rate tables).
 */
export function enhanceDomTableAutoFit(tableEl, options = {}) {
  if (!tableEl) return null;
  if (tableEl.getAttribute?.('data-tt-mirror-exact') === '1') return null;
  const viewportMode = options.viewportMode || (
    (globalThis.innerWidth || 1024) <= 720 ? 'mobile' : 'desktop'
  );
  const containerWidth = Number(options.containerWidth) ||
    tableEl.parentElement?.clientWidth ||
    (viewportMode === 'mobile' ? Math.max(320, (globalThis.innerWidth || 390) - 28) : 800);

  const model = extractTableModelFromDom(tableEl);
  const schema = analyzeTableSchema(model, { viewportMode, containerWidth });
  applyAutoFitColgroup(tableEl, schema, containerWidth);

  // Mark sticky column cells safely (only if stickyColIndex === 0 and no rowspan conflict)
  const thead = tableEl.querySelector(':scope > thead');
  const tbody = tableEl.querySelector(':scope > tbody');
  const markSection = (sec, isHdr) => {
    if (!sec) return;
    const rows = [...sec.querySelectorAll(':scope > tr')];
    const vGrid = buildVirtualGrid(rows.map((tr) =>
      [...tr.children].filter((n) => n.tagName === 'TH' || n.tagName === 'TD').map((el) => ({
        text: el.textContent || '',
        rowSpan: Math.max(1, Number(el.rowSpan || el.getAttribute?.('rowspan') || 1) || 1),
        colSpan: Math.max(1, Number(el.colSpan || el.getAttribute?.('colspan') || 1) || 1),
        el
      }))
    ));
    for (let r = 0; r < vGrid.rowCount; r++) {
      for (let c = 0; c < schema.colCount; c++) {
        const slot = vGrid.grid[r]?.[c];
        if (!slot || !slot.isOrigin) continue;
        const cellEl = slot.cell.raw?.el;
        if (!cellEl) continue;
        const colInfo = schema.columns[c];
        if (schema.stickyColIndex === c && slot.cs === 1 && slot.rs === 1) {
          cellEl.setAttribute('data-sticky-col', '1');
        } else {
          cellEl.removeAttribute('data-sticky-col');
        }
        if (isHdr && cellEl.tagName === 'TH') {
          const hdrTxt = String(cellEl.textContent || '').trim();
          if (hdrTxt && HEADER_FULL_DATE_RE.test(hdrTxt)) {
            cellEl.classList.add('tt-hdr-date-cell');
            if (cellEl.style) {
              cellEl.style.whiteSpace = 'normal';
              cellEl.style.overflowWrap = 'break-word';
              cellEl.style.wordBreak = 'normal';
              cellEl.style.overflow = 'hidden';
            }
            const hasInteractiveChild = Boolean(cellEl.querySelector?.('button, input, select, textarea, a'));
            if (!hasInteractiveChild && cellEl.getAttribute?.('data-tt-hdr-date-safe') !== '1') {
              const doc = tableEl.ownerDocument || globalThis.document;
              if (doc && typeof doc.createElement === 'function' && typeof doc.createTextNode === 'function') {
                const rawLines = String(cellEl.textContent || '').replace(/\r\n?/g, '\n').split('\n');
                cellEl.replaceChildren();
                rawLines.forEach((ln, li) => {
                  if (li > 0) cellEl.appendChild(doc.createElement('br'));
                  let last = 0;
                  HEADER_FULL_DATE_G_RE.lastIndex = 0;
                  let m;
                  const appendSeg = (seg) => {
                    if (!seg) return;
                    const parts = seg.split(/([-–—])/);
                    for (const p of parts) {
                      if (!p) continue;
                      cellEl.appendChild(doc.createTextNode(p));
                      if (p === '-' || p === '–' || p === '—') cellEl.appendChild(doc.createElement('wbr'));
                    }
                  };
                  while ((m = HEADER_FULL_DATE_G_RE.exec(ln)) !== null) {
                    if (m.index > last) appendSeg(ln.slice(last, m.index));
                    const sp = doc.createElement('span');
                    sp.className = 'tt-date-token tt-hdr-date-token';
                    if (sp.style) {
                      sp.style.whiteSpace = 'normal';
                      sp.style.display = 'inline';
                      sp.style.overflowWrap = 'break-word';
                      sp.style.maxWidth = '100%';
                    }
                    sp.appendChild(doc.createTextNode(m[1]));
                    sp.appendChild(doc.createElement('wbr'));
                    const yr = doc.createElement('span');
                    yr.className = 'tt-date-year';
                    if (yr.style) {
                      yr.style.whiteSpace = 'nowrap';
                      yr.style.display = 'inline-block';
                    }
                    yr.textContent = m[2];
                    sp.appendChild(yr);
                    cellEl.appendChild(sp);
                    last = m.index + m[0].length;
                  }
                  if (last < ln.length) appendSeg(ln.slice(last));
                });
                cellEl.setAttribute('data-tt-hdr-date-safe', '1');
              }
            }
          }
        }
        if (!isHdr && colInfo?.type === 'MONEY_PRICE' && slot.cs === 1) {
          const txt = String(cellEl.textContent || '').trim();
          if (txt && !isPriceValueText(txt) && !PRICE_EMPTY_PLACEHOLDER_RE.test(txt) && txt.length > 12) {
            cellEl.classList.remove('tt-price-cell', 'tt-sheet-num');
            cellEl.classList.add('tt-price-note');
          }
        }
      }
    }
  };
  markSection(thead, true);
  markSection(tbody, false);

  const wrapEl =
    tableEl.closest?.('.tt-table-viewport, .p4scroll, .tt-sheet-table-wrap') ||
    tableEl.parentElement ||
    null;
  const isExportFlat = Boolean(
    options.isExportFlat ||
    tableEl.classList?.contains('tt-export-flat') ||
    tableEl.closest?.('.tt-export-flat, .tt-export-stage')
  );
  const stickyDecision = resolveStickyMirrorLayout({
    naturalWidth: schema.sumMinWidth,
    viewportWidth: containerWidth,
    logicalCols: schema.colCount,
    scrollable: schema.needsHorizontalScroll,
    isExportFlat
  });
  applyStickyFirstColumnToTable(tableEl, {
    stickyActive: stickyDecision.stickyActive,
    wrapEl,
    isExportFlat
  });
  schema.stickyActive = stickyDecision.stickyActive;
  schema.stickyReason = stickyDecision.reason;

  return schema;
}
