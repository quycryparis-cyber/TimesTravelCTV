/**
 * Times Travel CTV v6.9.5 — Commit 2027 Sidecar View (src/views/ops/OpsCommit2027View.js)
 * Renders "Theo dõi số đêm" (Commit / Top ACC / Voucher 2027) matching approved Desktop & iPhone layouts:
 *  - 4 KPI cards: Commit (đêm) | Đã bán (đêm) | Commit doanh thu | Đã bán doanh thu (strictly separated units!)
 *  - 3 Sub-tabs: Tổng hợp | Theo tháng | Mốc chỉ tiêu (Mốc chỉ tiêu hidden for Sales)
 *  - Filters: Search + Năm 2027 + Tất cả nhóm + Tất cả khu vực + Xuất Excel
 *  - Desktop 12-col table + Mobile compact 5-col table + parallel Web vs Sheet variance + "Chờ ghép mã NCC" warning
 *  - Zero-Wipe degraded Sheet banner & [10.2] per-file least-privilege + Quỹ Ôm Pilot isolation strip
 *  - 0 Unicode Emoji, 0 External CDN, inline SVG icons only
 */

const INLINE_STYLE_ID = 'ops-commit2027-v695';

const COMMIT_2027_SCOPED_CSS = `
.tt-c27-v695-root { display: flex; flex-direction: column; gap: 12px; }
.tt-c27-v695-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.tt-c27-v695-eyebrow { font-size: 11px; font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase; color: #6B7280; margin: 0 0 2px; }
.tt-c27-v695-back-btn { border: 0; background: transparent; padding: 0; color: #A3164B; font-size: 13px; font-weight: 700; cursor: pointer; margin-bottom: 4px; display: inline-flex; align-items: center; gap: 4px; }
.tt-c27-v695-title { margin: 0; font-size: 22px; font-weight: 800; color: #111827; letter-spacing: -0.02em; }
.tt-c27-v695-subtitle { font-size: 12.5px; color: #6B7280; margin-top: 3px; }
.tt-c27-v695-kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
.tt-c27-v695-kpi { background: #FFFFFF; border: 1px solid #E5E7EB; border-radius: 12px; padding: 12px 14px; display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.tt-c27-v695-kpi-lbl { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.03em; color: #6B7280; }
.tt-c27-v695-kpi-val { font-size: 22px; font-weight: 800; color: #111827; font-variant-numeric: tabular-nums; line-height: 1.15; }
.tt-c27-v695-kpi-val.is-green { color: #047857; }
.tt-c27-v695-kpi-sub { font-size: 11.5px; color: #6B7280; font-variant-numeric: tabular-nums; }
.tt-c27-v695-subtabs { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.tt-c27-v695-subtabs.is-two { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.tt-c27-v695-subtab { min-height: 38px; padding: 6px 10px; border-radius: 10px; border: 1px solid #E5E7EB; background: #FFFFFF; color: #1F2937; font-size: 13px; font-weight: 700; cursor: pointer; text-align: center; }
.tt-c27-v695-subtab.is-active { background: #FFF1F5; border-color: #FBCFE8; color: #A3164B; }
.tt-c27-v695-filters { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.tt-c27-v695-search { flex: 1 1 220px; min-width: 160px; }
.tt-c27-v695-meta-strip { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; font-size: 12px; color: #4B5563; }
.tt-c27-v695-desktop-wrap { display: block; overflow-x: auto; border: 1px solid #E5E7EB; border-radius: 12px; background: #FFFFFF; }
.tt-c27-v695-mobile-wrap { display: none; border: 1px solid #E5E7EB; border-radius: 12px; background: #FFFFFF; overflow: hidden; }
.tt-c27-v695-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
.tt-c27-v695-table th { text-align: left; padding: 10px 10px; background: #F3F4F6; color: #4B5563; font-size: 11.5px; font-weight: 700; border-bottom: 1px solid #E5E7EB; white-space: nowrap; }
.tt-c27-v695-table td { padding: 10px 10px; border-bottom: 1px solid #F3F4F6; vertical-align: middle; color: #111827; }
.tt-c27-v695-table td.is-num, .tt-c27-v695-table th.is-num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.tt-c27-v695-sold-green { color: #047857; font-weight: 800; }
.tt-c27-v695-parallel { font-size: 11px; color: #6B7280; margin-top: 2px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.tt-c27-v695-variance-badge { display: inline-block; padding: 1px 6px; border-radius: 999px; font-size: 10.5px; font-weight: 700; margin-top: 2px; background: #FEF3C7; color: #92400E; }
.tt-c27-v695-variance-badge.is-ok { background: #ECFDF5; color: #047857; }
.tt-c27-v695-warn-badge { display: inline-block; padding: 2px 7px; border-radius: 999px; font-size: 11px; font-weight: 700; background: #FEF3C7; color: #92400E; margin-top: 3px; }
.tt-c27-v695-status-pill { display: inline-block; padding: 3px 9px; border-radius: 999px; font-size: 11.5px; font-weight: 700; white-space: nowrap; }
.tt-c27-v695-status-pill.is-done { background: #ECFDF5; color: #047857; }
.tt-c27-v695-status-pill.is-progress { background: #FEF3C7; color: #B45309; }
.tt-c27-v695-status-pill.is-warn { background: #FEE2E2; color: #B91C1C; }
.tt-c27-v695-detail-btn { border: 0; background: transparent; color: #A3164B; font-weight: 700; font-size: 12.5px; cursor: pointer; white-space: nowrap; padding: 2px 4px; }
.tt-c27-v695-detail-btn:hover { text-decoration: underline; }
.tt-c27-v695-banner-warn { padding: 10px 12px; border-radius: 10px; background: #FFFBEB; border: 1px solid #FDE68A; color: #92400E; font-size: 12.5px; }
.tt-c27-v695-perm-strip { display: flex; flex-wrap: wrap; gap: 6px; padding: 8px 10px; border-radius: 10px; background: #F8FAFC; border: 1px solid #E5E7EB; font-size: 11.5px; color: #4B5563; }
.tt-c27-v695-perm-pill { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 999px; background: #FFFFFF; border: 1px solid #E5E7EB; font-weight: 600; color: #374151; }
.tt-c27-v695-orders-drawer { padding: 12px 14px; border-radius: 12px; background: #F9FAFB; border: 1px solid #E5E7EB; display: flex; flex-direction: column; gap: 8px; }
.tt-c27-v695-footnote { font-size: 11.5px; color: #6B7280; line-height: 1.45; }
@media (max-width: 767px) {
  .tt-c27-v695-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .tt-c27-v695-kpi { padding: 10px 11px; }
  .tt-c27-v695-kpi-val { font-size: 19px; }
  .tt-c27-v695-desktop-wrap { display: none; }
  .tt-c27-v695-mobile-wrap { display: block; }
}
`;

function ensureCommit2027ScopedStyles(doc) {
  const head = doc?.head;
  if (!head) return;
  if (head.querySelector(`style[data-tt-ops-inline-style="${INLINE_STYLE_ID}"]`)) return;
  const st = doc.createElement('style');
  st.setAttribute('data-tt-ops-inline-style', INLINE_STYLE_ID);
  st.textContent = COMMIT_2027_SCOPED_CSS;
  head.appendChild(st);
}

function el(doc, tag, className = '', text = '') {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== '') node.textContent = text;
  return node;
}

function foldVi(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim();
}

function fmtNum(val) {
  if (val === null || val === undefined || val === '') return '—';
  const n = Number(val);
  if (!Number.isFinite(n)) return '—';
  return Math.round(n).toLocaleString('vi-VN');
}

function fmtDec(val) {
  if (val === null || val === undefined || val === '') return '—';
  const n = Number(val);
  if (!Number.isFinite(n)) return '—';
  if (Number.isInteger(n)) return n.toLocaleString('vi-VN');
  return n.toLocaleString('vi-VN', { minimumFractionDigits: 0, maximumFractionDigits: 1 });
}

function fmtPct(val) {
  if (val === null || val === undefined || val === '') return '—';
  const n = Number(val);
  if (!Number.isFinite(n)) return '—';
  return `${n.toLocaleString('vi-VN', { minimumFractionDigits: 0, maximumFractionDigits: 1 })}%`;
}

function fmtTimestampVi(iso) {
  const raw = String(iso || '').trim();
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mi} · ${dd}/${mm}/${d.getFullYear()}`;
}

function escapeCsvCell(val) {
  const s = String(val ?? '');
  const guarded = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  if (/[",\r\n]/.test(guarded)) return `"${guarded.replace(/"/g, '""')}"`;
  return guarded;
}

function getUnitShort(row) {
  if (row?.unitDisplay) return String(row.unitDisplay);
  const u = foldVi(row?.unit || '');
  if (u.includes('voucher') || u === 'vc') return 'VC';
  if (u.includes('vnd') || u.includes('trd') || u.includes('trieu')) return 'trđ';
  return 'Đêm';
}

function getStatusPillMeta(row) {
  if (row?.needsSupplierCodeMapping || row?.isMapped === false) {
    return { label: row?.mappingWarning || 'Chờ ghép mã NCC', cls: 'is-warn' };
  }
  const raw = String(row?.contractStatus || '').trim();
  const f = foldVi(raw);
  if (f.includes('da chot') || f.includes('da mua') || f.includes('hoan thanh') || f.includes('hieu luc')) {
    return { label: raw || 'Đã chốt', cls: 'is-done' };
  }
  if (f.includes('dang chot') || f.includes('dang theo doi') || f.includes('cho')) {
    return { label: raw || 'Đang theo dõi', cls: 'is-progress' };
  }
  if (row?.category === 'top_acc') return { label: 'Đang theo dõi', cls: 'is-progress' };
  if (row?.category === 'voucher') return { label: 'Đã mua', cls: 'is-done' };
  return { label: raw || 'Đã chốt', cls: 'is-done' };
}

export function buildCommit2027CsvExport(rows = [], year = 2027) {
  const headers = [
    'Mã SP',
    'Mã NCC',
    'Khách sạn / NCC',
    'Nhóm',
    'Khu vực',
    'Đơn vị',
    'Commit / Mua',
    'Đã bán (Web)',
    'Đã bán (Sheet)',
    'Chênh lệch (Web - Sheet)',
    'Còn lại',
    '% đạt',
    `Quý I/${year}`,
    `Quý II/${year}`,
    `Quý III/${year}`,
    `Quý IV/${year}`,
    'Tình trạng',
    'Cảnh báo ghép mã'
  ];
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const r of (Array.isArray(rows) ? rows : [])) {
    const isTopAcc = r.category === 'top_acc';
    const commitVal = isTopAcc ? '' : (r.commitDisplay ?? r.commitAmount ?? '');
    const sheetVal = r.sheetSold ?? r.soldAmount ?? '';
    const webVal = r.webSold ?? '';
    const varVal = r.variance ?? '';
    const remVal = isTopAcc ? '' : (r.remainingDisplay ?? r.remainingAmount ?? '');
    const pctVal = isTopAcc ? '' : (r.percentAchieved ?? '');
    const q = r.quarterly || {};
    lines.push([
      r.productCode || '',
      r.shortSupplierCode || r.supplierCode || '',
      r.supplierName || r.sourceHotelName || '',
      r.categoryLabel || r.category || '',
      r.region || '',
      getUnitShort(r),
      commitVal,
      webVal,
      sheetVal,
      varVal,
      remVal,
      pctVal,
      q.Q1 ?? '',
      q.Q2 ?? '',
      q.Q3 ?? '',
      q.Q4 ?? '',
      r.contractStatus || '',
      r.mappingWarning || ''
    ].map(escapeCsvCell).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}`;
}

/**
 * Render the standalone Commit 2027 ("Theo dõi số đêm") panel inside containerEl.
 */
export function renderOpsCommit2027View(containerEl, opts = {}) {
  if (!containerEl) return;
  const doc = opts.doc || containerEl.ownerDocument || document;
  ensureCommit2027ScopedStyles(doc);

  const board = opts.board || null;
  const loading = Boolean(opts.loading);
  const loadedOnce = Boolean(opts.loadedOnce);
  const errorMsg = String(opts.error || '');
  const suppliers = Array.isArray(opts.suppliers) ? opts.suppliers : [];
  const actor = opts.actor || {};
  const state = opts.state || {};
  if (!state.commitSubTab) state.commitSubTab = 'summary';
  if (!state.commitYear) state.commitYear = String(board?.targetYear || 2027);
  if (!state.commitGroupFilter) state.commitGroupFilter = 'all';
  if (!state.commitRegionFilter) state.commitRegionFilter = 'all';
  if (!state.commitUnitFilter) state.commitUnitFilter = 'all';
  if (state.commitQuery === undefined) state.commitQuery = '';

  const onRefresh = typeof opts.onRefresh === 'function' ? opts.onRefresh : () => {};
  const onBackToDirectory = typeof opts.onBackToDirectory === 'function' ? opts.onBackToDirectory : null;
  const onMapProduct = typeof opts.onMapProduct === 'function' ? opts.onMapProduct : null;
  const onStateChange = typeof opts.onStateChange === 'function' ? opts.onStateChange : () => renderOpsCommit2027View(containerEl, opts);
  const onToast = typeof opts.onToast === 'function' ? opts.onToast : () => {};
  const onExportExcel = typeof opts.onExportExcel === 'function' ? opts.onExportExcel : null;

  containerEl.innerHTML = '';
  const panel = el(doc, 'section', 'tt-c27-panel tt-c27-v695-root');
  panel.setAttribute('data-commit2027-panel', 'true');
  panel.setAttribute('data-ops-commit2027-view', 'v695');
  containerEl.appendChild(panel);

  const canViewPerfAndMilestones = board?.canViewPerformanceAndMilestones === true;
  const canMapProduct = board?.canMapProduct === true && !actor?.isPersonaReadOnly && !actor?.isPilotPersonaReadOnly;
  const syncStatus = String(board?.syncStatus || 'not_synced');

  // Header
  const headRow = el(doc, 'div', 'tt-c27-v695-head');
  const headLeft = el(doc, 'div');
  if (onBackToDirectory) {
    const backBtn = el(doc, 'button', 'tt-c27-v695-back-btn', '< Nhà cung cấp');
    backBtn.type = 'button';
    backBtn.setAttribute('data-commit2027-action', 'back-directory');
    backBtn.addEventListener('click', () => onBackToDirectory());
    headLeft.appendChild(backBtn);
  }
  headLeft.appendChild(el(doc, 'p', 'tt-c27-v695-eyebrow', 'NHÀ CUNG CẤP / THEO DÕI SỐ ĐÊM'));
  headLeft.appendChild(el(doc, 'h2', 'tt-c27-v695-title', 'Theo dõi số đêm'));
  const subParts = ['Theo dõi Commit, Top Account và Voucher theo tháng lưu trú.'];
  if (syncStatus === 'synced' && board?.syncedAt) {
    subParts.push(`Cập nhật: ${fmtTimestampVi(board.syncedAt)}`);
  }
  headLeft.appendChild(el(doc, 'div', 'tt-c27-v695-subtitle', subParts.join(' · ')));
  headRow.appendChild(headLeft);

  const headActs = el(doc, 'div', 'tt-ol-head-actions');
  const refreshBtn = el(
    doc,
    'button',
    'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm',
    loading ? 'Đang đồng bộ...' : 'Làm mới Commit 2027'
  );
  refreshBtn.type = 'button';
  refreshBtn.setAttribute('data-commit2027-action', 'refresh');
  refreshBtn.disabled = loading;
  refreshBtn.addEventListener('click', () => onRefresh({ forceRefresh: true, year: Number(state.commitYear) || 2027 }));
  headActs.appendChild(refreshBtn);
  headRow.appendChild(headActs);
  panel.appendChild(headRow);

  // [10.2] Degraded Sheet Zero-Wipe Banner
  if (board?.sheetDegraded === true) {
    const warnBanner = el(doc, 'div', 'tt-c27-v695-banner-warn');
    warnBanner.setAttribute('data-commit2027-degraded-banner', 'true');
    const errCode = board.lastSyncErrorCode || 'SHEETS_READ_FAILED';
    warnBanner.textContent = board.zeroWipeProtected
      ? `Cảnh báo đồng bộ Sheet (${errCode}): Hệ thống áp dụng Zero-Wipe, giữ nguyên 100% bản chụp Commit 2027 cũ (không xóa dữ liệu) và vẫn theo dõi số liệu Web độc lập.`
      : `Cảnh báo đồng bộ Sheet (${errCode}): Không thể đọc Google Sheet THEO DÕI COMMIT 2027. Vui lòng kiểm tra quyền đọc tối thiểu của Service Account.`;
    panel.appendChild(warnBanner);
  }

  if (loading && !loadedOnce) {
    const box = el(doc, 'div', 'tt-ol-state-box');
    box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Đang tải bảng Theo dõi số đêm & Commit 2027...'));
    panel.appendChild(box);
    return;
  }

  if (errorMsg) {
    const box = el(doc, 'div', 'tt-ol-state-box is-error');
    box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Không thể tải dữ liệu Commit 2027'));
    box.appendChild(el(doc, 'div', '', errorMsg));
    panel.appendChild(box);
    return;
  }

  // Distinct State #1: NOT SYNCED
  if (syncStatus === 'not_synced') {
    const box = el(doc, 'div', 'tt-ol-state-box tt-c27-not-synced');
    box.setAttribute('data-commit2027-status', 'not_synced');
    box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Chưa đồng bộ từ file Theo dõi Commit 2027'));
    box.appendChild(
      el(
        doc,
        'div',
        'tt-c27-state-desc',
        'Chưa có dữ liệu từ bảng tính THEO DÕI COMMIT 2027 (3 tab: Tổng hợp, Theo tháng, Mốc HĐ). Hệ thống phân biệt trạng thái chưa đồng bộ này với danh sách 0 cơ sở phù hợp.'
      )
    );
    const retryBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Thử đồng bộ lại');
    retryBtn.type = 'button';
    retryBtn.style.marginTop = '8px';
    retryBtn.addEventListener('click', () => onRefresh({ forceRefresh: true, year: Number(state.commitYear) || 2027 }));
    box.appendChild(retryBtn);
    panel.appendChild(box);
    return;
  }

  const mappedItems = Array.isArray(board?.mappedItems) ? board.mappedItems : [];
  const unmappedItems = Array.isArray(board?.unmappedItems) ? board.unmappedItems : [];
  const allRows = Array.isArray(board?.rows) && board.rows.length > 0
    ? board.rows
    : [...mappedItems, ...unmappedItems];
  const monthlyRows = Array.isArray(board?.monthlyRows) ? board.monthlyRows : [];
  const milestones = canViewPerfAndMilestones && Array.isArray(board?.milestones) ? board.milestones : [];

  if (allRows.length === 0 && monthlyRows.length === 0 && milestones.length === 0) {
    const box = el(doc, 'div', 'tt-ol-state-box');
    box.setAttribute('data-commit2027-status', 'empty');
    box.appendChild(el(doc, 'p', 'tt-ol-state-title', '0 cơ sở phù hợp trong bảng Theo dõi Commit 2027'));
    box.appendChild(el(doc, 'div', 'tt-c27-state-desc', 'Nguồn Commit 2027 đã đồng bộ nhưng hiện không có dòng dữ liệu nào.'));
    panel.appendChild(box);
    return;
  }

  // Compute strict 3-unit KPI totals (prefer server unitTotals; fallback compute per-unit without cross-unit summing)
  const unitTotals = board?.unitTotals || (() => {
    const nightsRows = allRows.filter((r) => getUnitShort(r) === 'Đêm');
    const revRows = allRows.filter((r) => getUnitShort(r) === 'trđ');
    const vcRows = allRows.filter((r) => getUnitShort(r) === 'VC');
    const sumKey = (list, k, skipTopAcc = false) => {
      const filt = skipTopAcc ? list.filter((x) => x.category !== 'top_acc') : list;
      const vals = filt.map((x) => x[k]).filter((v) => v !== null && v !== undefined && Number.isFinite(Number(v)));
      return vals.length ? vals.reduce((a, b) => a + Number(b), 0) : null;
    };
    return {
      nights: {
        commitTotal: sumKey(nightsRows, 'commitDisplay', true) ?? sumKey(nightsRows, 'commitAmount', true),
        sheetSoldTotal: sumKey(nightsRows, 'sheetSold') ?? sumKey(nightsRows, 'soldAmount'),
        webSoldTotal: sumKey(nightsRows, 'webSold') ?? 0
      },
      revenue: {
        commitMillion: sumKey(revRows, 'commitDisplay', true) ?? sumKey(revRows, 'commitAmount', true),
        sheetSoldMillion: sumKey(revRows, 'sheetSold') ?? sumKey(revRows, 'soldAmount'),
        webSoldMillion: sumKey(revRows, 'webSold') ?? 0
      },
      voucher: {
        commitTotal: sumKey(vcRows, 'commitDisplay', true) ?? sumKey(vcRows, 'commitAmount', true),
        sheetSoldTotal: sumKey(vcRows, 'sheetSold') ?? sumKey(vcRows, 'soldAmount'),
        webSoldTotal: sumKey(vcRows, 'webSold') ?? 0
      }
    };
  })();

  // 4 KPI Cards (img_27 & img_28 exact order & labels — strictly separated units!)
  const kpiGrid = el(doc, 'div', 'tt-c27-v695-kpis');
  kpiGrid.setAttribute('data-commit2027-kpis', 'true');
  const addKpiCard = (key, label, valueText, subText = '', isGreen = false) => {
    const card = el(doc, 'div', 'tt-c27-v695-kpi');
    card.setAttribute('data-commit2027-kpi', key);
    card.appendChild(el(doc, 'div', 'tt-c27-v695-kpi-lbl', label));
    card.appendChild(el(doc, 'div', `tt-c27-v695-kpi-val${isGreen ? ' is-green' : ''}`, valueText));
    if (subText) card.appendChild(el(doc, 'div', 'tt-c27-v695-kpi-sub', subText));
    kpiGrid.appendChild(card);
  };

  const soldNightsPrimary = unitTotals.nights.sheetSoldTotal !== null
    ? unitTotals.nights.sheetSoldTotal
    : unitTotals.nights.webSoldTotal;
  const soldRevPrimary = unitTotals.revenue.sheetSoldMillion !== null
    ? unitTotals.revenue.sheetSoldMillion
    : unitTotals.revenue.webSoldMillion;

  addKpiCard(
    'commit_nights',
    'Commit (đêm)',
    fmtNum(unitTotals.nights.commitTotal),
    unitTotals.voucher.commitTotal !== null ? `Voucher riêng: ${fmtNum(unitTotals.voucher.commitTotal)} VC` : ''
  );
  addKpiCard(
    'sold_nights',
    'Đã bán (đêm)',
    fmtNum(soldNightsPrimary),
    `Web: ${fmtNum(unitTotals.nights.webSoldTotal)} · Sheet: ${fmtNum(unitTotals.nights.sheetSoldTotal)}`,
    true
  );
  addKpiCard(
    'commit_revenue',
    'Commit doanh thu',
    unitTotals.revenue.commitMillion !== null ? `${fmtDec(unitTotals.revenue.commitMillion)} trđ` : '—',
    'Tách riêng đơn vị trđ'
  );
  addKpiCard(
    'sold_revenue',
    'Đã bán doanh thu',
    soldRevPrimary !== null ? `${fmtDec(soldRevPrimary)} trđ` : '—',
    `Web: ${fmtDec(unitTotals.revenue.webSoldMillion)} · Sheet: ${fmtDec(unitTotals.revenue.sheetSoldMillion)} trđ`,
    true
  );
  panel.appendChild(kpiGrid);

  // 3 Sub-tabs: Tổng hợp | Theo tháng | Mốc chỉ tiêu (Mốc chỉ tiêu hidden for Sales!)
  const subTabs = [
    { key: 'summary', label: 'Tổng hợp' },
    { key: 'monthly', label: 'Theo tháng' }
  ];
  if (canViewPerfAndMilestones) {
    subTabs.push({ key: 'milestones', label: 'Mốc chỉ tiêu' });
  }
  if (!subTabs.some((t) => t.key === state.commitSubTab)) {
    state.commitSubTab = 'summary';
  }
  const tabRow = el(doc, 'div', `tt-c27-v695-subtabs${subTabs.length === 2 ? ' is-two' : ''}`);
  tabRow.setAttribute('role', 'tablist');
  for (const t of subTabs) {
    const tb = el(doc, 'button', `tt-c27-v695-subtab${state.commitSubTab === t.key ? ' is-active' : ''}`, t.label);
    tb.type = 'button';
    tb.setAttribute('role', 'tab');
    tb.setAttribute('data-commit2027-tab', t.key);
    tb.setAttribute('aria-selected', state.commitSubTab === t.key ? 'true' : 'false');
    tb.addEventListener('click', () => {
      state.commitSubTab = t.key;
      onStateChange();
    });
    tabRow.appendChild(tb);
  }
  panel.appendChild(tabRow);

  // Filter Bar: Search + Năm 2027 + Tất cả nhóm + Tất cả khu vực + Xuất Excel
  const filterRow = el(doc, 'div', 'tt-c27-v695-filters');
  filterRow.setAttribute('data-commit2027-filters', 'true');

  const qInput = doc.createElement('input');
  qInput.type = 'search';
  qInput.className = 'tt-ol-input tt-c27-v695-search';
  qInput.placeholder = 'Tìm khách sạn, mã NCC...';
  qInput.setAttribute('aria-label', 'Tìm khách sạn, mã NCC');
  qInput.setAttribute('data-commit2027-filter', 'search');
  qInput.value = state.commitQuery || '';
  qInput.addEventListener('input', () => {
    state.commitQuery = qInput.value;
    onStateChange();
  });
  filterRow.appendChild(qInput);

  const yearSel = doc.createElement('select');
  yearSel.className = 'tt-ol-select';
  yearSel.setAttribute('aria-label', 'Chọn năm theo dõi');
  yearSel.setAttribute('data-commit2027-filter', 'year');
  for (const yr of ['2027', '2026']) {
    const o = doc.createElement('option');
    o.value = yr;
    o.textContent = `Năm ${yr}`;
    if (String(state.commitYear) === yr) o.selected = true;
    yearSel.appendChild(o);
  }
  yearSel.addEventListener('change', () => {
    state.commitYear = yearSel.value;
    onRefresh({ forceRefresh: false, year: Number(yearSel.value) || 2027 });
  });
  filterRow.appendChild(yearSel);

  const groupSel = doc.createElement('select');
  groupSel.className = 'tt-ol-select';
  groupSel.setAttribute('aria-label', 'Lọc theo nhóm sản phẩm');
  groupSel.setAttribute('data-commit2027-filter', 'group');
  for (const [val, lbl] of [
    ['all', 'Tất cả nhóm'],
    ['commit', 'Commit'],
    ['top_acc', 'Top ACC'],
    ['voucher', 'Voucher'],
    ['unmapped', 'Chờ ghép mã NCC']
  ]) {
    const o = doc.createElement('option');
    o.value = val;
    o.textContent = lbl;
    if (state.commitGroupFilter === val) o.selected = true;
    groupSel.appendChild(o);
  }
  groupSel.addEventListener('change', () => {
    state.commitGroupFilter = groupSel.value;
    onStateChange();
  });
  filterRow.appendChild(groupSel);

  const uniqueRegions = Array.from(
    new Set(allRows.map((r) => String(r.region || '').trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b, 'vi'));
  const regionSel = doc.createElement('select');
  regionSel.className = 'tt-ol-select';
  regionSel.setAttribute('aria-label', 'Lọc theo khu vực');
  regionSel.setAttribute('data-commit2027-filter', 'region');
  const allRegOpt = doc.createElement('option');
  allRegOpt.value = 'all';
  allRegOpt.textContent = 'Tất cả khu vực';
  regionSel.appendChild(allRegOpt);
  for (const reg of uniqueRegions) {
    const o = doc.createElement('option');
    o.value = reg;
    o.textContent = reg;
    if (state.commitRegionFilter === reg) o.selected = true;
    regionSel.appendChild(o);
  }
  regionSel.addEventListener('change', () => {
    state.commitRegionFilter = regionSel.value;
    onStateChange();
  });
  filterRow.appendChild(regionSel);

  const qFold = foldVi(state.commitQuery);
  const matchesFilter = (row) => {
    if (state.commitGroupFilter === 'unmapped') {
      if (!row.needsSupplierCodeMapping && row.isMapped !== false) return false;
    } else if (state.commitGroupFilter !== 'all' && String(row.category || 'commit') !== state.commitGroupFilter) {
      return false;
    }
    if (state.commitRegionFilter !== 'all' && String(row.region || '').trim() !== state.commitRegionFilter) {
      return false;
    }
    if (state.commitUnitFilter !== 'all' && getUnitShort(row) !== state.commitUnitFilter) {
      return false;
    }
    if (!qFold) return true;
    const hay = foldVi([
      row.productCode,
      row.tourkitCode,
      row.sourceHotelName,
      row.hotelName,
      row.supplierCode,
      row.shortSupplierCode,
      row.supplierName,
      row.region,
      row.categoryLabel,
      row.note
    ].join(' '));
    return hay.includes(qFold);
  };

  const filteredRows = allRows.filter(matchesFilter);

  const exportBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Xuất Excel');
  exportBtn.type = 'button';
  exportBtn.setAttribute('data-commit2027-action', 'export-excel');
  exportBtn.addEventListener('click', () => {
    const csv = buildCommit2027CsvExport(filteredRows, Number(state.commitYear) || 2027);
    if (onExportExcel) {
      onExportExcel({ csv, rows: filteredRows, year: Number(state.commitYear) || 2027 });
      return;
    }
    try {
      const BlobCtor = doc.defaultView?.Blob || globalThis.Blob;
      const UrlApi = doc.defaultView?.URL || globalThis.URL;
      if (BlobCtor && UrlApi && typeof UrlApi.createObjectURL === 'function') {
        const blob = new BlobCtor([csv], { type: 'text/csv;charset=utf-8;' });
        const url = UrlApi.createObjectURL(blob);
        const a = doc.createElement('a');
        a.href = url;
        a.download = `Commit_${state.commitYear || 2027}_TimesTravel.csv`;
        doc.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => UrlApi.revokeObjectURL(url), 1000);
      }
      onToast(`Đã xuất ${filteredRows.length} dòng Commit ${state.commitYear || 2027}.`, 'success');
    } catch (_) {
      onToast('Không thể tải tệp Excel trên trình duyệt hiện tại.', 'warning');
    }
  });
  filterRow.appendChild(exportBtn);
  panel.appendChild(filterRow);

  // Unit filter chips strip (Đêm | trđ | VC — independent!)
  const metaStrip = el(doc, 'div', 'tt-c27-v695-meta-strip');
  const leftMeta = el(doc, 'div');
  leftMeta.appendChild(el(doc, 'strong', '', 'Nhóm sản phẩm: Commit · Top ACC · Voucher'));
  metaStrip.appendChild(leftMeta);

  const unitChips = el(doc, 'div', 'tt-ol-head-actions');
  for (const [uk, ul] of [['all', 'Tất cả Đ.vị'], ['Đêm', 'Đêm'], ['trđ', 'trđ'], ['VC', 'VC']]) {
    const ub = el(
      doc,
      'button',
      `tt-ol-btn tt-ol-btn-sm ${state.commitUnitFilter === uk ? 'tt-ol-btn-primary' : 'tt-ol-btn-soft'}`,
      ul
    );
    ub.type = 'button';
    ub.setAttribute('data-commit2027-unit-filter', uk);
    ub.addEventListener('click', () => {
      state.commitUnitFilter = uk;
      onStateChange();
    });
    unitChips.appendChild(ub);
  }
  metaStrip.appendChild(unitChips);
  metaStrip.appendChild(el(doc, 'span', '', '— = chưa đủ số liệu · Đơn vị không gộp chung'));
  panel.appendChild(metaStrip);

  // Order detail drawer slot (opened when clicking "Xem đơn >" or hotel name on Mobile)
  const ordersDrawerSlot = el(doc, 'div');
  ordersDrawerSlot.setAttribute('data-commit2027-orders-drawer', 'true');
  ordersDrawerSlot.hidden = true;

  const openOrdersDrawer = (row) => {
    ordersDrawerSlot.innerHTML = '';
    ordersDrawerSlot.hidden = false;
    const box = el(doc, 'div', 'tt-c27-v695-orders-drawer');
    const top = el(doc, 'div', 'tt-c27-v695-head');
    const titleWrap = el(doc, 'div');
    titleWrap.appendChild(
      el(
        doc,
        'strong',
        '',
        `Chi tiết đối chiếu Web vs Sheet · ${row.supplierName || row.sourceHotelName} (${row.shortSupplierCode || row.supplierCode || row.productCode})`
      )
    );
    const uShort = getUnitShort(row);
    const subInfo = row.isMapped === false
      ? `Trạng thái: ${row.mappingWarning || 'Chờ ghép mã NCC'} · Sheet: ${fmtDec(row.sheetSold ?? row.soldAmount)} ${uShort} · Web: — (cần ghép mã NCC chuẩn)`
      : `Web: ${fmtDec(row.webSold)} ${uShort} · Sheet Commit: ${fmtDec(row.sheetSold ?? row.soldAmount)} ${uShort} · Chênh lệch: ${row.variance === null || row.variance === undefined ? '—' : `${row.variance > 0 ? '+' : ''}${fmtDec(row.variance)} ${uShort}`}`;
    titleWrap.appendChild(el(doc, 'div', 'tt-c27-v695-subtitle', subInfo));
    top.appendChild(titleWrap);

    const closeBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Đóng');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => {
      ordersDrawerSlot.hidden = true;
      ordersDrawerSlot.innerHTML = '';
    });
    top.appendChild(closeBtn);
    box.appendChild(top);

    const orders = Array.isArray(row.webOrders) ? row.webOrders : [];
    if (orders.length === 0) {
      box.appendChild(
        el(
          doc,
          'div',
          'tt-ol-meta-hint',
          row.isMapped === false
            ? 'Dòng này chưa được ghép mã NCC chuẩn nên hệ thống không gán mờ đơn Web theo tên khách sạn.'
            : 'Chưa có đơn Web đủ điều kiện (đã có CODE xác nhận) lưu trú trong năm đã chọn.'
        )
      );
    } else {
      const oTbl = el(doc, 'table', 'tt-c27-v695-table');
      const oTh = doc.createElement('thead');
      const oHr = doc.createElement('tr');
      for (const h of ['Mã đơn', 'Khách đại diện', 'Check-in / Check-out', 'Phòng', 'Đêm 2027', 'CODE KS']) {
        oHr.appendChild(el(doc, 'th', '', h));
      }
      oTh.appendChild(oHr);
      oTbl.appendChild(oTh);
      const oTb = doc.createElement('tbody');
      for (const o of orders.slice(0, 50)) {
        const otr = doc.createElement('tr');
        otr.appendChild(el(doc, 'td', 'tt-sup-code', o.orderCode || '—'));
        otr.appendChild(el(doc, 'td', '', o.guestRepName || '—'));
        otr.appendChild(el(doc, 'td', '', `${o.checkIn || '—'} -> ${o.checkOut || '—'}`));
        otr.appendChild(el(doc, 'td', 'is-num', fmtNum(o.rooms)));
        otr.appendChild(el(doc, 'td', 'is-num tt-c27-v695-sold-green', fmtNum(o.nights2027)));
        otr.appendChild(el(doc, 'td', '', o.supplierCodeRef || '—'));
        oTb.appendChild(otr);
      }
      oTbl.appendChild(oTb);
      box.appendChild(oTbl);
    }
    ordersDrawerSlot.appendChild(box);
  };

  if (state.commitSubTab === 'summary') {
    if (filteredRows.length === 0) {
      const emptyBox = el(doc, 'div', 'tt-ol-state-box');
      emptyBox.appendChild(el(doc, 'div', '', '0 cơ sở phù hợp với bộ lọc hiện tại.'));
      panel.appendChild(emptyBox);
    } else {
      // DESKTOP 12-COL TABLE (matching img_28!)
      const dWrap = el(doc, 'div', 'tt-c27-v695-desktop-wrap');
      const dTbl = el(doc, 'table', 'tt-c27-v695-table');
      dTbl.setAttribute('data-commit2027-desktop-table', 'true');
      dTbl.setAttribute('data-commit2027-mapped-table', 'true');
      const dThead = doc.createElement('thead');
      const dHr = doc.createElement('tr');
      const deskCols = [
        { lbl: 'Khách sạn / NCC', num: false },
        { lbl: 'Commit / Mua', num: true },
        { lbl: 'Đã bán', num: true },
        { lbl: 'Còn lại', num: true },
        { lbl: '% đạt', num: true },
        { lbl: 'Quý I', num: true },
        { lbl: 'Quý II', num: true },
        { lbl: 'Quý III', num: true },
        { lbl: 'Quý IV', num: true },
        { lbl: 'Tình trạng', num: false },
        { lbl: 'Đơn vị', num: false },
        { lbl: 'Chi tiết', num: false }
      ];
      for (const c of deskCols) {
        const th = el(doc, 'th', c.num ? 'is-num' : '', c.lbl);
        th.scope = 'col';
        dHr.appendChild(th);
      }
      dThead.appendChild(dHr);
      dTbl.appendChild(dThead);

      const dTbody = doc.createElement('tbody');
      for (const row of filteredRows) {
        const isTopAcc = row.category === 'top_acc';
        const isUnmapped = row.needsSupplierCodeMapping === true || row.isMapped === false;
        const uShort = getUnitShort(row);
        const tr = doc.createElement('tr');
        tr.setAttribute('data-commit2027-row', row.productCode || '');
        if (isUnmapped) tr.setAttribute('data-commit2027-unmapped-row', row.productCode || '');

        // Col 1: Khách sạn / NCC
        const tdName = doc.createElement('td');
        tdName.appendChild(el(doc, 'div', 'tt-ol-num-strong', row.supplierName || row.sourceHotelName || '—'));
        const metaLineParts = [row.categoryLabel || 'Commit'];
        if (row.shortSupplierCode || row.supplierCode) metaLineParts.push(row.shortSupplierCode || row.supplierCode);
        else if (row.productCode) metaLineParts.push(row.productCode);
        if (row.region) metaLineParts.push(row.region);
        tdName.appendChild(el(doc, 'div', 'tt-ol-td-staff-branch', metaLineParts.join(' · ')));

        if (isUnmapped) {
          const warnEl = el(doc, 'span', 'tt-c27-v695-warn-badge', row.mappingWarning || 'Chờ ghép mã NCC');
          warnEl.setAttribute('data-commit2027-mapping-warning', 'true');
          tdName.appendChild(warnEl);

          if (canMapProduct && onMapProduct) {
            const mapCtrls = el(doc, 'div', 'tt-ol-head-actions');
            mapCtrls.style.marginTop = '4px';
            const sel = doc.createElement('select');
            sel.className = 'tt-ol-select';
            sel.style.maxWidth = '190px';
            sel.setAttribute('data-commit2027-map-select', row.productCode || '');
            const opt0 = doc.createElement('option');
            opt0.value = '';
            opt0.textContent = '-- Ghép mã NCC --';
            sel.appendChild(opt0);
            for (const sup of suppliers) {
              const o = doc.createElement('option');
              o.value = sup.supplierCode;
              o.textContent = `${sup.shortSupplierCode || sup.supplierCode} — ${sup.name}`;
              sel.appendChild(o);
            }
            const mapBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Ghép mã');
            mapBtn.type = 'button';
            mapBtn.setAttribute('data-commit2027-map-btn', row.productCode || '');
            mapBtn.addEventListener('click', async () => {
              if (!sel.value) {
                onToast(`Vui lòng chọn đúng mã NCC cho ${row.productCode}.`, 'warning');
                return;
              }
              mapBtn.disabled = true;
              await onMapProduct({ productCode: row.productCode, supplierCode: sel.value });
            });
            mapCtrls.append(sel, mapBtn);
            tdName.appendChild(mapCtrls);
          }
        }
        tr.appendChild(tdName);

        // Col 2: Commit / Mua
        const commitVal = isTopAcc ? null : (row.commitDisplay ?? row.commitAmount);
        tr.appendChild(el(doc, 'td', 'is-num', uShort === 'trđ' ? fmtDec(commitVal) : fmtNum(commitVal)));

        // Col 3: Đã bán (Parallel Independent Web vs Sheet!)
        const tdSold = doc.createElement('td');
        tdSold.className = 'is-num';
        const sheetSoldVal = row.sheetSold ?? row.soldAmount ?? null;
        const primarySold = sheetSoldVal !== null ? sheetSoldVal : (isUnmapped ? null : row.webSold);
        tdSold.appendChild(
          el(doc, 'div', 'tt-c27-v695-sold-green', uShort === 'trđ' ? fmtDec(primarySold) : fmtNum(primarySold))
        );
        const parallelLine = el(
          doc,
          'div',
          'tt-c27-v695-parallel',
          `Web: ${isUnmapped ? '—' : (uShort === 'trđ' ? fmtDec(row.webSold) : fmtNum(row.webSold))} | Sheet: ${uShort === 'trđ' ? fmtDec(sheetSoldVal) : fmtNum(sheetSoldVal)}`
        );
        parallelLine.setAttribute('data-commit2027-parallel', row.productCode || '');
        tdSold.appendChild(parallelLine);
        if (!isUnmapped && row.variance !== null && row.variance !== undefined) {
          const isZero = Math.abs(Number(row.variance)) <= 0.001;
          const vBadge = el(
            doc,
            'span',
            `tt-c27-v695-variance-badge${isZero ? ' is-ok' : ''}`,
            isZero ? 'Khớp' : `Lệch ${row.variance > 0 ? '+' : ''}${fmtDec(row.variance)}`
          );
          vBadge.setAttribute('data-commit2027-variance', String(row.variance));
          tdSold.appendChild(vBadge);
        }
        tr.appendChild(tdSold);

        // Col 4: Còn lại
        const remVal = isTopAcc ? null : (row.remainingDisplay ?? row.remainingAmount);
        const tdRem = el(doc, 'td', 'is-num', uShort === 'trđ' ? fmtDec(remVal) : fmtNum(remVal));
        tdRem.style.fontWeight = '700';
        tr.appendChild(tdRem);

        // Col 5: % đạt (hidden/dash for Top ACC or Sales!)
        const pctVal = (isTopAcc || !canViewPerfAndMilestones) ? null : row.percentAchieved;
        tr.appendChild(el(doc, 'td', 'is-num', fmtPct(pctVal)));

        // Cols 6..9: Quý I..IV
        const q = row.quarterly || {};
        for (const qk of ['Q1', 'Q2', 'Q3', 'Q4']) {
          const qv = q[qk];
          tr.appendChild(el(doc, 'td', 'is-num', uShort === 'trđ' ? fmtDec(qv) : fmtNum(qv)));
        }

        // Col 10: Tình trạng
        const tdStatus = doc.createElement('td');
        const stMeta = getStatusPillMeta(row);
        tdStatus.appendChild(el(doc, 'span', `tt-c27-v695-status-pill ${stMeta.cls}`, stMeta.label));
        tr.appendChild(tdStatus);

        // Col 11: Đơn vị
        const tdUnit = el(doc, 'td', '', uShort);
        tdUnit.setAttribute('data-commit2027-unit', uShort);
        tr.appendChild(tdUnit);

        // Col 12: Chi tiết ("Xem đơn >")
        const tdAct = doc.createElement('td');
        const detBtn = el(doc, 'button', 'tt-c27-v695-detail-btn', 'Xem đơn >');
        detBtn.type = 'button';
        detBtn.setAttribute('data-commit2027-action', 'view-orders');
        detBtn.setAttribute('data-commit2027-product', row.productCode || '');
        detBtn.addEventListener('click', () => openOrdersDrawer(row));
        tdAct.appendChild(detBtn);
        tr.appendChild(tdAct);

        dTbody.appendChild(tr);
      }
      dTbl.appendChild(dTbody);
      dWrap.appendChild(dTbl);
      panel.appendChild(dWrap);

      // MOBILE COMPACT 5-COL TABLE (matching img_27!)
      const mWrap = el(doc, 'div', 'tt-c27-v695-mobile-wrap');
      const mTbl = el(doc, 'table', 'tt-c27-v695-table');
      mTbl.setAttribute('data-commit2027-mobile-table', 'true');
      const mThead = doc.createElement('thead');
      const mHr = doc.createElement('tr');
      for (const [lbl, isNum] of [['Khách sạn', false], ['CK/Mua', true], ['Đã bán', true], ['Còn lại', true], ['Đ.vị', false]]) {
        mHr.appendChild(el(doc, 'th', isNum ? 'is-num' : '', lbl));
      }
      mThead.appendChild(mHr);
      mTbl.appendChild(mThead);

      const mTbody = doc.createElement('tbody');
      for (const row of filteredRows) {
        const isTopAcc = row.category === 'top_acc';
        const isUnmapped = row.needsSupplierCodeMapping === true || row.isMapped === false;
        const uShort = getUnitShort(row);
        const tr = doc.createElement('tr');
        tr.setAttribute('data-commit2027-mobile-row', row.productCode || '');

        const tdH = doc.createElement('td');
        tdH.appendChild(el(doc, 'div', 'tt-ol-num-strong', row.supplierName || row.sourceHotelName || '—'));
        const linkBtn = el(doc, 'button', 'tt-c27-v695-detail-btn', `${row.categoryLabel || 'Commit'} >`);
        linkBtn.type = 'button';
        linkBtn.style.padding = '0';
        linkBtn.addEventListener('click', () => openOrdersDrawer(row));
        tdH.appendChild(linkBtn);
        if (isUnmapped) {
          tdH.appendChild(doc.createElement('br'));
          tdH.appendChild(el(doc, 'span', 'tt-c27-v695-warn-badge', row.mappingWarning || 'Chờ ghép mã NCC'));
        }
        tr.appendChild(tdH);

        const commitVal = isTopAcc ? null : (row.commitDisplay ?? row.commitAmount);
        tr.appendChild(el(doc, 'td', 'is-num', uShort === 'trđ' ? fmtDec(commitVal) : fmtNum(commitVal)));

        const sheetSoldVal = row.sheetSold ?? row.soldAmount ?? null;
        const primarySold = sheetSoldVal !== null ? sheetSoldVal : (isUnmapped ? null : row.webSold);
        const tdS = doc.createElement('td');
        tdS.className = 'is-num';
        tdS.appendChild(el(doc, 'div', 'tt-c27-v695-sold-green', uShort === 'trđ' ? fmtDec(primarySold) : fmtNum(primarySold)));
        if (!isUnmapped && row.hasVariance) {
          tdS.appendChild(el(doc, 'div', 'tt-c27-v695-parallel', `W:${fmtDec(row.webSold)}`));
        }
        tr.appendChild(tdS);

        const remVal = isTopAcc ? null : (row.remainingDisplay ?? row.remainingAmount);
        tr.appendChild(el(doc, 'td', 'is-num', uShort === 'trđ' ? fmtDec(remVal) : fmtNum(remVal)));
        tr.appendChild(el(doc, 'td', '', uShort));

        mTbody.appendChild(tr);
      }
      mTbl.appendChild(mTbody);
      mWrap.appendChild(mTbl);
      panel.appendChild(mWrap);
    }

    panel.appendChild(ordersDrawerSlot);
  } else if (state.commitSubTab === 'monthly') {
    const mWrap = el(doc, 'div', 'tt-c27-v695-desktop-wrap');
    mWrap.style.display = 'block';
    const mTbl = el(doc, 'table', 'tt-c27-v695-table');
    mTbl.setAttribute('data-commit2027-monthly-table', 'true');
    const mThead = doc.createElement('thead');
    const mHr = doc.createElement('tr');
    const cols = ['Khách sạn / NCC', 'Nguồn', 'Đ.vị', 'Tổng'];
    for (let m = 1; m <= 12; m += 1) cols.push(`T${m}`);
    for (const c of cols) mHr.appendChild(el(doc, 'th', '', c));
    mThead.appendChild(mHr);
    mTbl.appendChild(mThead);

    const mTbody = doc.createElement('tbody');
    for (const row of filteredRows) {
      const uShort = getUnitShort(row);
      const isUnmapped = row.needsSupplierCodeMapping === true || row.isMapped === false;
      const addMonthRow = (sourceTag, totalVal, monthObj) => {
        const tr = doc.createElement('tr');
        const tdN = doc.createElement('td');
        tdN.appendChild(el(doc, 'div', 'tt-ol-num-strong', row.supplierName || row.sourceHotelName || '—'));
        if (isUnmapped) tdN.appendChild(el(doc, 'span', 'tt-c27-v695-warn-badge', row.mappingWarning || 'Chờ ghép mã NCC'));
        tr.appendChild(tdN);
        tr.appendChild(el(doc, 'td', '', sourceTag));
        tr.appendChild(el(doc, 'td', '', uShort));
        tr.appendChild(el(doc, 'td', 'is-num tt-ol-num-strong', uShort === 'trđ' ? fmtDec(totalVal) : fmtNum(totalVal)));
        const mo = monthObj && typeof monthObj === 'object' ? monthObj : {};
        for (let m = 1; m <= 12; m += 1) {
          tr.appendChild(el(doc, 'td', 'is-num', uShort === 'trđ' ? fmtDec(mo[`T${m}`]) : fmtNum(mo[`T${m}`])));
        }
        mTbody.appendChild(tr);
      };
      addMonthRow('Sheet', row.sheetSold ?? row.soldAmount, row.monthlySheet || row.monthsByStayDate);
      if (!isUnmapped) {
        addMonthRow('Web', row.webSold, row.monthlyWeb);
      }
    }
    mTbl.appendChild(mTbody);
    mWrap.appendChild(mTbl);
    panel.appendChild(mWrap);
  } else if (state.commitSubTab === 'milestones' && canViewPerfAndMilestones) {
    if (milestones.length === 0) {
      const box = el(doc, 'div', 'tt-ol-state-box');
      box.appendChild(el(doc, 'div', '', 'Chưa có dữ liệu Mốc chỉ tiêu trong bảng Theo dõi Commit 2027.'));
      panel.appendChild(box);
    } else {
      const msWrap = el(doc, 'div', 'tt-c27-v695-desktop-wrap');
      msWrap.style.display = 'block';
      const msTbl = el(doc, 'table', 'tt-c27-v695-table');
      msTbl.setAttribute('data-commit2027-milestones-table', 'true');
      const msThead = doc.createElement('thead');
      const msHr = doc.createElement('tr');
      for (const h of [
        'Khách sạn / NCC',
        'Kỳ mốc',
        'Mục tiêu gốc (trđ)',
        'Dồn thiếu (trđ)',
        'Mục tiêu hiệu lực (trđ)',
        'Đã bán (trđ)',
        'Chênh lệch dự kiến (trđ)',
        'KS đối soát (VND)',
        'Chênh lệch sau ĐS (trđ)'
      ]) {
        msHr.appendChild(el(doc, 'th', '', h));
      }
      msThead.appendChild(msHr);
      msTbl.appendChild(msThead);

      const msTbody = doc.createElement('tbody');
      for (const ms of milestones) {
        const tr = doc.createElement('tr');
        tr.appendChild(el(doc, 'td', 'tt-ol-num-strong', ms.hotelName || '—'));
        tr.appendChild(el(doc, 'td', '', ms.period || '—'));
        tr.appendChild(el(doc, 'td', 'is-num', fmtDec(ms.baseTargetMillion)));
        tr.appendChild(el(doc, 'td', 'is-num', fmtDec(ms.carryShortfallMillion)));
        tr.appendChild(el(doc, 'td', 'is-num', fmtDec(ms.effectiveTargetMillion)));
        tr.appendChild(el(doc, 'td', 'is-num tt-c27-v695-sold-green', fmtDec(ms.soldMillion)));
        tr.appendChild(el(doc, 'td', 'is-num', fmtDec(ms.projectedGapMillion)));
        tr.appendChild(el(doc, 'td', 'is-num', fmtNum(ms.hotelReconciledVnd)));
        tr.appendChild(el(doc, 'td', 'is-num', fmtDec(ms.postReconcileGapMillion)));
        msTbody.appendChild(tr);
      }
      msTbl.appendChild(msTbody);
      msWrap.appendChild(msTbl);
      panel.appendChild(msWrap);
    }
  }

  // [10.2] Least-Privilege Per-File Permissions & Quỹ Ôm Pilot Isolation Strip
  if (board?.filePermissions && Array.isArray(board.filePermissions.files)) {
    const pStrip = el(doc, 'div', 'tt-c27-v695-perm-strip');
    pStrip.setAttribute('data-commit2027-permissions-strip', 'true');
    pStrip.appendChild(el(doc, 'strong', '', 'Quyền tối thiểu Service Account:'));
    for (const f of board.filePermissions.files) {
      const tagText = f.pilotIsolated
        ? `${f.fileName}: Pilot cô lập (không ghi đè file gốc)`
        : `${f.fileName}: ${f.accessLevel === 'READ_ONLY' ? 'Chỉ đọc' : 'Ghi có giới hạn J:M'}`;
      pStrip.appendChild(el(doc, 'span', 'tt-c27-v695-perm-pill', tagText));
    }
    panel.appendChild(pStrip);
  }

  panel.appendChild(
    el(
      doc,
      'div',
      'tt-c27-v695-footnote',
      'trđ = triệu đồng · VC = voucher. KPI Commit tách riêng Top Account và Voucher; chỉ tính đơn đủ điều kiện (đã có CODE). Web và Sheet Commit theo dõi độc lập để đối chiếu lệch.'
    )
  );
}
