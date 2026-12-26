/**
 * Times Travel CTV v6.8.8 — Unified Page-Size Selector & Progressive List Slicer (src/utils/OpsPaginationBar.js)
 * Implements Issue #8:
 * - Uniform "Hiển thị" selector (10 default | 50 | 100 | Toàn bộ with progressive batching) beside/above "Hiển thị X / Y"
 * - Applies filters FIRST, then slices rows cleanly (0 duplicates, preserves active filters on page-size change)
 * - Strictly for filterable Khu lam viec lists (NEVER Dashboard KPI cards or form dropdowns)
 * - Lazy-only Ops module (0 KB CTV isolation), 0 Emoji, 0 CDN
 */

export const OPS_PAGE_SIZE_OPTIONS = Object.freeze([
  { value: '10', label: '10 dòng' },
  { value: '50', label: '50 dòng' },
  { value: '100', label: '100 dòng' },
  { value: 'all', label: 'Toàn bộ' }
]);

const VALID_SIZE_VALUES = new Set(['10', '50', '100', 'all']);
const PROGRESSIVE_BATCH_SIZE = 100;

export function normalizeOpsPageSize(raw, fallback = '10') {
  const s = String(raw ?? '').trim().toLowerCase();
  if (VALID_SIZE_VALUES.has(s)) return s;
  return VALID_SIZE_VALUES.has(String(fallback)) ? String(fallback) : '10';
}

export function createOpsPageSizeState({ defaultSize = '10', batchSize = PROGRESSIVE_BATCH_SIZE } = {}) {
  const cleanBatch = Math.max(20, Math.floor(Number(batchSize) || PROGRESSIVE_BATCH_SIZE));
  let pageSize = normalizeOpsPageSize(defaultSize, '10');
  let visibleLimit = pageSize === 'all' ? cleanBatch : Number(pageSize);

  return {
    getPageSize() {
      return pageSize;
    },
    getVisibleLimit() {
      return visibleLimit;
    },
    setPageSize(nextRaw) {
      const next = normalizeOpsPageSize(nextRaw, pageSize);
      pageSize = next;
      visibleLimit = next === 'all' ? cleanBatch : Number(next);
      return pageSize;
    },
    resetVisibleLimit() {
      visibleLimit = pageSize === 'all' ? cleanBatch : Number(pageSize);
    },
    loadMore(extra = cleanBatch) {
      const step = Math.max(20, Math.floor(Number(extra) || cleanBatch));
      visibleLimit += step;
      return visibleLimit;
    },
    slice(filteredItems = []) {
      const list = Array.isArray(filteredItems) ? filteredItems : [];
      const totalCount = list.length;
      const cap = pageSize === 'all' ? Math.max(cleanBatch, visibleLimit) : Number(pageSize);
      const shownItems = list.slice(0, cap);
      const shownCount = shownItems.length;
      const hasMore = shownCount < totalCount;
      const remainingCount = Math.max(0, totalCount - shownCount);
      return {
        items: shownItems,
        shownCount,
        totalCount,
        hasMore,
        remainingCount,
        pageSize,
        isProgressiveAll: pageSize === 'all'
      };
    }
  };
}

/**
 * Render a compact, accessible "Hiển thị X / Y" + Page-Size selector bar.
 */
export function renderOpsPageSizeBar({
  doc,
  totalCount = 0,
  shownCount = 0,
  unitLabel = 'mục',
  pageSize = '10',
  onPageSizeChange = null,
  extraClass = '',
  options = null,
  titleText = '',
  selectLabel = 'Hiển thị'
} = {}) {
  const d = doc || globalThis.document;
  const bar = d.createElement('div');
  bar.className = `ops-page-size-bar ${extraClass}`.trim();
  bar.setAttribute('data-ops-page-size-bar', '1');

  const countSpan = d.createElement('span');
  countSpan.className = titleText ? 'ops-page-size-title' : 'ops-page-size-count';
  countSpan.textContent = titleText
    ? String(titleText)
    : `Hiển thị ${shownCount} / ${totalCount} ${unitLabel}`;

  const ctrlWrap = d.createElement('label');
  ctrlWrap.className = 'ops-page-size-ctrl';

  const lbl = d.createElement('span');
  lbl.className = 'ops-page-size-label';
  lbl.textContent = String(selectLabel || 'Hiển thị');

  const select = d.createElement('select');
  select.className = 'ops-page-size-select';
  select.setAttribute('aria-label', 'Số dòng hiển thị');
  select.setAttribute('data-ops-page-size-select', '1');
  const resolvedOptions = (Array.isArray(options) && options.length > 0)
    ? options
      .map((opt) => ({
        value: normalizeOpsPageSize(opt?.value, '10'),
        label: String(opt?.label || opt?.value || '').trim()
      }))
      .filter((opt) => opt.label)
    : OPS_PAGE_SIZE_OPTIONS;
  const optionValues = new Set(resolvedOptions.map((o) => o.value));
  const fallbackVal = resolvedOptions[0]?.value || '10';
  const normalizedCurrent = normalizeOpsPageSize(pageSize, fallbackVal);
  const current = optionValues.has(normalizedCurrent) ? normalizedCurrent : fallbackVal;
  for (const opt of resolvedOptions) {
    const o = d.createElement('option');
    o.value = opt.value;
    o.textContent = opt.label;
    if (opt.value === current) o.selected = true;
    select.appendChild(o);
  }
  select.addEventListener('change', () => {
    const next = normalizeOpsPageSize(select.value, fallbackVal);
    if (typeof onPageSizeChange === 'function') onPageSizeChange(next);
  });

  ctrlWrap.append(lbl, select);
  bar.append(countSpan, ctrlWrap);
  return bar;
}

/**
 * Render a progressive "Tải thêm" footer button when pageSize === 'all' and remainingCount > 0.
 */
export function renderOpsLoadMoreButton({
  doc,
  remainingCount = 0,
  batchSize = PROGRESSIVE_BATCH_SIZE,
  unitLabel = 'mục',
  onLoadMore = null
} = {}) {
  if (remainingCount <= 0) return null;
  const d = doc || globalThis.document;
  const wrap = d.createElement('div');
  wrap.className = 'ops-page-load-more-wrap';
  const btn = d.createElement('button');
  btn.type = 'button';
  btn.className = 'ops-btn ops-btn-outline ops-btn-sm ops-page-load-more-btn';
  const nextCount = Math.min(remainingCount, Math.max(20, Math.floor(Number(batchSize) || PROGRESSIVE_BATCH_SIZE)));
  btn.textContent = `Tải thêm ${nextCount} ${unitLabel} (còn ${remainingCount})`;
  btn.addEventListener('click', () => {
    if (typeof onLoadMore !== 'function') return;
    const win = d.defaultView || globalThis.window || null;
    const savedX = win ? (win.scrollX ?? win.pageXOffset ?? 0) : 0;
    const savedY = win ? (win.scrollY ?? win.pageYOffset ?? 0) : 0;
    const scrollEl = d.scrollingElement || d.documentElement || null;
    const savedDocTop = scrollEl ? Number(scrollEl.scrollTop || 0) : 0;
    const savedAncestors = [];
    let cur = wrap.parentElement;
    while (cur && cur !== d.body && cur !== d.documentElement) {
      if (Number(cur.scrollTop || 0) > 0 || Number(cur.scrollLeft || 0) > 0) {
        savedAncestors.push({ el: cur, top: cur.scrollTop, left: cur.scrollLeft });
      }
      cur = cur.parentElement;
    }
    try { if (typeof btn.blur === 'function') btn.blur(); } catch (_) {}

    onLoadMore();

    const restoreScroll = () => {
      for (const a of savedAncestors) {
        try {
          a.el.scrollTop = a.top;
          a.el.scrollLeft = a.left;
        } catch (_) {}
      }
      if (win && typeof win.scrollTo === 'function') {
        try {
          win.scrollTo({ left: savedX, top: Math.max(savedY, savedDocTop), behavior: 'instant' });
        } catch (_) {
          try { win.scrollTo(savedX, Math.max(savedY, savedDocTop)); } catch (__) {}
        }
      } else if (scrollEl) {
        try { scrollEl.scrollTop = Math.max(savedY, savedDocTop); } catch (_) {}
      }
    };

    restoreScroll();
    if (win && typeof win.requestAnimationFrame === 'function') {
      win.requestAnimationFrame(() => {
        restoreScroll();
        if (typeof win.setTimeout === 'function') {
          win.setTimeout(restoreScroll, 0);
        }
      });
    }
  });
  wrap.appendChild(btn);
  return wrap;
}
