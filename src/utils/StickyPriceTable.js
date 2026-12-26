/* Times Travel CTV v6.9.4 — Sticky Room-Column Table Controller (T23-M19 + [19.1])
 * Pure Vanilla ESM, 0 Unicode Emoji, 0 External CDN, 0 static Ops/VisualEditor imports.
 * - Freezes ONLY logical column 0 (`c === 0 && colSpan === 1`, including rowSpan > 1 "Hạng phòng" headers)
 *   while strictly excluding merged banners (`colSpan > 1`) and occupancy/price columns (`c >= 1`).
 * - Protects VND price cells with `.tt-price-nowrap` so amounts never wrap mid-number.
 * - Disables CSS `transform: scale` when sticky scroll is active so `position: sticky` works on iOS Safari & Chrome.
 * - Automatically flattens sticky styles when `.tt-export-flat` / PNG export mode is active.
 */

const VND_PRICE_TEXT_RE = /^[\s~<>±+-]*\d{1,3}(?:[.,]\d{3})+(?:\s*(?:đ|₫|vnđ|vnd|k)(?:\/[^\s]{1,12})?)?$/i;

export function isVndPriceText(raw) {
  const s = String(raw || '').trim();
  if (!s) return false;
  return VND_PRICE_TEXT_RE.test(s);
}

/**
 * Decides whether a rendered price table should activate sticky first-column horizontal scrolling.
 * v6.10.1 (Option 2):
 * - Preserves 100% of 1-7 column tables (and any table that fits via 1:1 mirror auto-scale with scrollable=false)
 *   with ZERO sticky override and ZERO forced horizontal scroll.
 * - Activates sticky col 0 ONLY when the table genuinely overflows horizontally (`scrollable === true`,
 *   e.g. 8-11+ col Commitment tables like Wyndham Grand or overflowing DOM tables).
 */
export function resolveStickyMirrorLayout({
  naturalWidth = 0,
  viewportWidth = 0,
  logicalCols = 0,
  scrollable = false,
  isExportFlat = false
} = {}) {
  if (isExportFlat === true) {
    return {
      stickyActive: false,
      disableTransformScale: false,
      compactMobile: false,
      reason: 'export_flat'
    };
  }

  const natW = Number(naturalWidth) || 0;
  const vpW = Number(viewportWidth) || 0;
  const isScrollable = scrollable === true;

  if (!isScrollable) {
    return {
      stickyActive: false,
      disableTransformScale: false,
      compactMobile: false,
      reason: natW <= vpW + 2 ? 'fits_viewport' : 'compact_fit'
    };
  }

  return {
    stickyActive: true,
    disableTransformScale: true,
    compactMobile: vpW > 0 && vpW < 768,
    reason: 'wide_hotel_table'
  };
}

function getDirectRowsFromSection(sectionEl) {
  if (!sectionEl || !sectionEl.children) return [];
  const rows = [];
  for (const child of sectionEl.children) {
    if (child && child.tagName === 'TR') rows.push(child);
  }
  return rows;
}

function getRowCellElements(trEl) {
  if (!trEl || !trEl.children) return [];
  const cells = [];
  for (const child of trEl.children) {
    if (child && (child.tagName === 'TH' || child.tagName === 'TD')) {
      cells.push(child);
    }
  }
  return cells;
}

function getTableRowGroups(tableEl) {
  const groups = [];
  if (!tableEl || !tableEl.children) return groups;
  const directTrs = [];
  for (const child of tableEl.children) {
    if (!child) continue;
    const tag = child.tagName;
    if (tag === 'THEAD' || tag === 'TBODY' || tag === 'TFOOT') {
      const sectionRows = getDirectRowsFromSection(child);
      if (sectionRows.length) groups.push(sectionRows);
    } else if (tag === 'TR') {
      directTrs.push(child);
    }
  }
  if (directTrs.length) groups.push(directTrs);
  return groups;
}

function readSpan(cellEl, prop, attr) {
  const raw = cellEl?.[prop] ?? cellEl?.getAttribute?.(attr) ?? 1;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
}

function isExportFlatContext(tableEl, wrapEl, explicitFlag) {
  if (explicitFlag === true) return true;
  if (tableEl?.classList?.contains('tt-export-flat')) return true;
  if (wrapEl?.classList?.contains('tt-export-flat')) return true;
  if (tableEl?.closest?.('.tt-export-flat, .tt-export-stage')) return true;
  if (wrapEl?.closest?.('.tt-export-flat, .tt-export-stage')) return true;
  return false;
}

/**
 * Marks an element (or export stage) with `.tt-export-flat` to flatten all sticky columns during PNG export.
 */
export function markExportFlat(el) {
  if (el && el.classList) {
    el.classList.add('tt-export-flat');
  }
  return el;
}

/**
 * Applies sticky logical column 0 (`Hạng phòng`) classes and `.tt-price-nowrap` protection to a DOM `<table>`.
 * Tracks active `rowSpan` across rows within each table section (`thead`/`tbody`/`tfoot`) so cells shifted by a
 * previous row's `rowSpan` (e.g. `Số khách` at logical col 1) are NEVER mistakenly marked sticky.
 */
export function applyStickyFirstColumnToTable(
  tableEl,
  { stickyActive = false, wrapEl = null, isExportFlat = false } = {}
) {
  if (!tableEl) {
    return { stickyActive: false, stickyCells: 0, priceCells: 0 };
  }

  const container =
    wrapEl ||
    tableEl.closest?.('.tt-sheet-scroll, .tt-table-viewport, .p4scroll, .tt-sheet-table-wrap') ||
    tableEl.parentElement ||
    null;

  const exportFlat = isExportFlatContext(tableEl, container, isExportFlat);
  if (exportFlat && tableEl.classList) {
    tableEl.classList.add('tt-export-flat');
  }

  const effectiveSticky = Boolean(stickyActive) && !exportFlat;

  if (container && container.classList) {
    container.classList.toggle('tt-sticky-room-wrap', effectiveSticky);
    if (effectiveSticky && container.style) {
      container.style.overflowX = 'auto';
    }
  }

  if (tableEl.classList) {
    tableEl.classList.toggle('tt-sticky-room-table', effectiveSticky);
    if (!effectiveSticky) {
      tableEl.classList.remove('tt-sticky-compact');
    }
  }
  if (effectiveSticky && tableEl.style) {
    tableEl.style.transform = 'none';
  }

  let stickyCells = 0;
  let priceCells = 0;

  const groups = getTableRowGroups(tableEl);
  for (const rows of groups) {
    const occupied = [];
    for (let r = 0; r < rows.length; r++) {
      if (!occupied[r]) occupied[r] = [];
      let c = 0;
      const cells = getRowCellElements(rows[r]);
      for (const cellEl of cells) {
        while (occupied[r][c]) c++;
        const rs = readSpan(cellEl, 'rowSpan', 'rowspan');
        const cs = readSpan(cellEl, 'colSpan', 'colspan');

        const isLogicalCol0Single = c === 0 && cs === 1;
        const shouldStickCell = effectiveSticky && isLogicalCol0Single;

        if (cellEl.classList) {
          cellEl.classList.toggle('tt-sticky-room-col', shouldStickCell);
        }
        if (shouldStickCell) {
          cellEl.setAttribute?.('data-sticky-room-col', '1');
          stickyCells++;
        } else {
          cellEl.removeAttribute?.('data-sticky-room-col');
        }

        const hasBasePriceAttr = Boolean(cellEl.hasAttribute?.('data-base-price'));
        const isNoteCell = Boolean(cellEl.classList?.contains('tt-price-note'));
        const isPriceCell =
          !isNoteCell &&
          (hasBasePriceAttr || isVndPriceText(cellEl.textContent));

        if (cellEl.classList) {
          cellEl.classList.toggle('tt-price-nowrap', isPriceCell);
        }
        if (isPriceCell) {
          priceCells++;
        }

        for (let dr = 0; dr < rs; dr++) {
          if (!occupied[r + dr]) occupied[r + dr] = [];
          for (let dc = 0; dc < cs; dc++) {
            occupied[r + dr][c + dc] = true;
          }
        }
        c += cs;
      }
    }
  }

  return {
    stickyActive: effectiveSticky,
    stickyCells,
    priceCells
  };
}
