/**
 * Times Travel CTV v6.10.6 — Commit 2027 Sidecar View (src/views/ops/OpsCommit2027View.js)
 * Implements [T25-M05] "Nhà cung cấp -> Theo dõi số đêm" matching approved M05-01..M05-08 layouts:
 *  - Compact header: "< Nhà cung cấp", "Theo dõi số đêm", sync timestamp & "Làm mới" (keeps Commit 2027 refresh action)
 *  - 3 strictly separated KPI unit groups: ĐÊM PHÒNG | DOANH THU (trđ) | VOUCHER (VC) (Commit/Mua & Đã bán; 0 cross-unit summing; "—" when missing)
 *  - ZERO unit filter controls (removed completely on both Desktop & Mobile)
 *  - Desktop 1-row filter bar (Tìm + Năm + Nhóm + Khu vực + Xuất Excel); Mobile 1-row (Tìm + Bộ lọc popover with Áp dụng/Xóa lọc) + meta bar (số NCC | Hiển thị 10/50/Tất cả | Xuất Excel)
 *  - Summary tab: NO per-row mapping <select>/button clutter; clean "Chờ ghép mã" label; Desktop sticky 12-col table; Mobile compact cards (>= 5 visible on iPhone)
 *  - Monthly tab: Single-pass raw VND -> trđ conversion (divide 1,000,000 once; raw VND preserved in Detail & Excel; never sums rounded values), separate Sheet vs Web sources, Mobile T1..T12 single-month selector (0 12-col horizontal scroll)
 *  - Milestones tab: 1 NCC selector auto-switching between Nights schema (7 cols: Prince/Shilla) and Revenue schema (8 cols in trđ: Marriott/KOI); contract rules/warnings extracted into "Xem quy tắc hợp đồng" modal (never rendered as numeric rows)
 *  - NCC Detail modal (M05-08): 3 tabs Sản lượng | Đơn hàng | Mốc chỉ tiêu, separate Sheet vs Web sources, 1-1 Search -> Review -> Confirm "Ghép mã" respecting existing RBAC [5.1]
 *  - 0 Unicode Emoji, 0 External CDN, inline SVG icons only
 */

const INLINE_STYLE_ID = 'ops-commit2027-v6106';
const SVG_NS = 'http://www.w3.org/2000/svg';
const RAW_VND_AUTO_THRESHOLD = 100_000;
const PROGRESSIVE_BATCH_SIZE = 50;

const RULE_TEXT_KEYWORDS = [
  'quy tac',
  'dieu kien',
  'dieu khoan',
  'luu y',
  'canh bao',
  'loai tru',
  'ghi chu',
  'nguon hop dong',
  'nguon hd',
  'chinh sach',
  'khong ap dung',
  'contract rule',
  'policy',
  'warning',
  'note:'
];

const COMMIT_2027_SCOPED_CSS = `
.tt-c27-v6106-root { display: flex; flex-direction: column; gap: 12px; color: #111827; }
.tt-c27-v6106-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.tt-c27-v6106-head-left { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.tt-c27-v6106-back-btn { border: 0; background: transparent; padding: 0; color: #4B5563; font-size: 13px; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; width: fit-content; }
.tt-c27-v6106-back-btn:hover { color: #A3164B; }
.tt-c27-v6106-title { margin: 0; font-size: 24px; font-weight: 800; color: #0F3D32; letter-spacing: -0.02em; line-height: 1.2; }
.tt-c27-v6106-head-right { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.tt-c27-v6106-sync-meta { font-size: 12.5px; color: #6B7280; white-space: nowrap; }
.tt-c27-v6106-sync-meta-mobile { display: none; font-size: 12px; color: #6B7280; margin-top: 2px; }
.tt-c27-v6106-refresh-btn { display: inline-flex; align-items: center; gap: 6px; padding: 7px 14px; border-radius: 10px; border: 1px solid #D1D5DB; background: #FFFFFF; color: #0F3D32; font-size: 13px; font-weight: 700; cursor: pointer; white-space: nowrap; }
.tt-c27-v6106-refresh-btn:hover:not(:disabled) { border-color: #A3164B; color: #A3164B; }
.tt-c27-v6106-refresh-btn:disabled { opacity: 0.6; cursor: not-allowed; }

/* 3-Group KPI Cards — Desktop (3 cards) & Mobile (1 compact 3-col strip) */
.tt-c27-v6106-kpis-desktop { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.tt-c27-v6106-kpi-card { background: #FFFFFF; border: 1px solid #E5E7EB; border-radius: 12px; padding: 12px 16px; display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.tt-c27-v6106-kpi-group-lbl { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: #4B5563; }
.tt-c27-v6106-kpi-pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; align-items: end; }
.tt-c27-v6106-kpi-cell { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.tt-c27-v6106-kpi-cell.is-right { border-left: 1px solid #E5E7EB; padding-left: 14px; }
.tt-c27-v6106-kpi-sublbl { font-size: 11.5px; color: #6B7280; font-weight: 500; }
.tt-c27-v6106-kpi-val { font-size: 21px; font-weight: 800; color: #0F3D32; font-variant-numeric: tabular-nums; line-height: 1.15; }
.tt-c27-v6106-kpi-val.is-green { color: #047857; }

.tt-c27-v6106-kpis-mobile { display: none; background: #FFFFFF; border: 1px solid #E5E7EB; border-radius: 12px; padding: 10px 4px; grid-template-columns: repeat(3, minmax(0, 1fr)); }
.tt-c27-v6106-kpi-mob-col { display: flex; flex-direction: column; gap: 2px; padding: 0 10px; min-width: 0; }
.tt-c27-v6106-kpi-mob-col + .tt-c27-v6106-kpi-mob-col { border-left: 1px solid #E5E7EB; }
.tt-c27-v6106-kpi-mob-unit { font-size: 11.5px; font-weight: 700; color: #4B5563; }
.tt-c27-v6106-kpi-mob-nums { font-size: 14px; font-weight: 800; color: #0F3D32; font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tt-c27-v6106-kpi-mob-sold { color: #047857; }
.tt-c27-v6106-kpi-mob-cap { font-size: 10.5px; color: #6B7280; }

/* 3 Sub-tabs Segmented Pill Bar */
.tt-c27-v6106-subtabs { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px; padding: 4px; border-radius: 12px; border: 1px solid #E5E7EB; background: #FFFFFF; }
.tt-c27-v6106-subtabs.is-two { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.tt-c27-v6106-subtab { min-height: 36px; padding: 6px 10px; border-radius: 9px; border: 0; background: transparent; color: #4B5563; font-size: 13.5px; font-weight: 700; cursor: pointer; text-align: center; transition: background-color 0.15s ease, color 0.15s ease; }
.tt-c27-v6106-subtab.is-active { background: #FCE7F3; color: #A3164B; }

/* Filter Row — Desktop 1-row, Mobile Search + Bộ lọc popover */
.tt-c27-v6106-filters-desktop { display: flex; align-items: center; gap: 8px; flex-wrap: nowrap; }
.tt-c27-v6106-search { flex: 1 1 260px; min-width: 160px; height: 38px; border-radius: 10px; border: 1px solid #D1D5DB; padding: 0 12px; font-size: 13px; background: #FFFFFF; color: #111827; }
.tt-c27-v6106-select { height: 38px; border-radius: 10px; border: 1px solid #D1D5DB; padding: 0 10px; font-size: 13px; font-weight: 600; background: #FFFFFF; color: #0F3D32; cursor: pointer; }
.tt-c27-v6106-export-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 38px; padding: 0 16px; border-radius: 10px; border: 0; background: #A3164B; color: #FFFFFF; font-size: 13px; font-weight: 700; cursor: pointer; white-space: nowrap; }
.tt-c27-v6106-export-btn:hover { background: #881337; }
.tt-c27-v6106-export-btn-soft { display: inline-flex; align-items: center; justify-content: center; gap: 5px; height: 34px; padding: 0 12px; border-radius: 9px; border: 1px solid #D1D5DB; background: #FFFFFF; color: #0F3D32; font-size: 12.5px; font-weight: 700; cursor: pointer; white-space: nowrap; }

.tt-c27-v6106-filters-mobile { display: none; flex-direction: column; gap: 8px; position: relative; }
.tt-c27-v6106-mob-filter-top { display: flex; align-items: center; gap: 8px; }
.tt-c27-v6106-mob-filter-btn { display: inline-flex; align-items: center; justify-content: center; gap: 5px; height: 38px; padding: 0 14px; border-radius: 10px; border: 1px solid #D1D5DB; background: #FFFFFF; color: #0F3D32; font-size: 13px; font-weight: 700; cursor: pointer; white-space: nowrap; }
.tt-c27-v6106-mob-filter-btn.has-active { border-color: #A3164B; background: #FFF1F5; color: #A3164B; }
.tt-c27-v6106-mob-popover { background: #FFFFFF; border: 1px solid #E5E7EB; border-radius: 12px; padding: 12px; box-shadow: 0 10px 24px rgba(15, 23, 42, 0.08); display: flex; flex-direction: column; gap: 10px; }
.tt-c27-v6106-mob-popover-grid { display: grid; grid-template-columns: 1fr; gap: 8px; }
.tt-c27-v6106-mob-popover-field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; font-weight: 600; color: #4B5563; }
.tt-c27-v6106-mob-popover-acts { display: flex; align-items: center; justify-content: flex-end; gap: 8px; padding-top: 4px; }

/* Meta & Page-Size Bar */
.tt-c27-v6106-meta-desktop { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.tt-c27-v6106-meta-count { font-size: 13.5px; font-weight: 700; color: #0F3D32; }
.tt-c27-v6106-meta-right { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.tt-c27-v6106-meta-note { font-size: 12px; color: #6B7280; }
.tt-c27-v6106-pagesize-sel { height: 34px; border-radius: 9px; border: 1px solid #D1D5DB; padding: 0 10px; font-size: 12.5px; font-weight: 700; background: #FFFFFF; color: #0F3D32; cursor: pointer; }
.tt-c27-v6106-meta-mobile { display: none; align-items: center; justify-content: space-between; gap: 8px; }
.tt-c27-v6106-meta-mobile-right { display: flex; align-items: center; gap: 6px; }

/* Desktop Table (sticky header & sticky first col) */
.tt-c27-v6106-desktop-wrap { display: block; overflow-x: auto; max-width: 100%; border: 1px solid #E5E7EB; border-radius: 12px; background: #FFFFFF; }
.tt-c27-v6106-table { width: 100%; border-collapse: separate; border-spacing: 0; font-size: 12.5px; }
.tt-c27-v6106-table thead th { position: sticky; top: 0; z-index: 2; text-align: left; padding: 10px 10px; background: #EDF3F0; color: #1F3A33; font-size: 12px; font-weight: 700; border-bottom: 1px solid #DCE5E0; white-space: nowrap; }
.tt-c27-v6106-table tbody td { padding: 9px 10px; border-bottom: 1px solid #F3F4F6; vertical-align: middle; color: #111827; background: #FFFFFF; }
.tt-c27-v6106-table tbody tr:last-child td { border-bottom: 0; }
.tt-c27-v6106-table tbody tr:hover td { background: #FAFDFB; }
.tt-c27-v6106-table th.is-sticky-col, .tt-c27-v6106-table td.is-sticky-col { position: sticky; left: 0; z-index: 3; }
.tt-c27-v6106-table thead th.is-sticky-col { z-index: 4; background: #EDF3F0; }
.tt-c27-v6106-table tbody tr.is-highlight td { background: #FFF1F5; }
.tt-c27-v6106-table tbody tr.is-web-subrow td { background: #F8FAFC; font-size: 12px; color: #374151; }
.tt-c27-v6106-table th.is-num, .tt-c27-v6106-table td.is-num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.tt-c27-v6106-table th.is-center, .tt-c27-v6106-table td.is-center { text-align: center; white-space: nowrap; }
.tt-c27-v6106-hotel-name { font-weight: 700; color: #0F3D32; line-height: 1.25; }
.tt-c27-v6106-hotel-sub { font-size: 11.5px; color: #6B7280; margin-top: 1px; white-space: nowrap; }
.tt-c27-v6106-sold-green { color: #047857; font-weight: 800; }
.tt-c27-v6106-gap-amber { color: #B45309; font-weight: 700; }
.tt-c27-v6106-num-bold { font-weight: 700; color: #111827; }
.tt-c27-v6106-dash { color: #9CA3AF; }
.tt-c27-v6106-map-link { border: 0; background: transparent; padding: 0; color: #B45309; font-size: 12px; font-weight: 700; cursor: pointer; white-space: nowrap; }
.tt-c27-v6106-map-link:hover { text-decoration: underline; }
.tt-c27-v6106-detail-link { border: 0; background: transparent; padding: 0; color: #A3164B; font-size: 12.5px; font-weight: 700; cursor: pointer; white-space: nowrap; }
.tt-c27-v6106-detail-link:hover { text-decoration: underline; }
.tt-c27-v6106-status-pill { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 700; white-space: nowrap; }
.tt-c27-v6106-status-pill.is-done { background: #ECFDF5; color: #047857; }
.tt-c27-v6106-status-pill.is-progress { background: #FEF3C7; color: #B45309; }
.tt-c27-v6106-status-pill.is-warn { background: #FEF3C7; color: #B45309; }

/* Mobile Cards List */
.tt-c27-v6106-mobile-list { display: none; flex-direction: column; gap: 8px; }
.tt-c27-v6106-mob-card { background: #FFFFFF; border: 1px solid #E5E7EB; border-radius: 12px; padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; cursor: pointer; }
.tt-c27-v6106-mob-card.is-highlight { background: #FFF1F5; border-color: #FBCFE8; }
.tt-c27-v6106-mob-card-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
.tt-c27-v6106-mob-card-title { font-size: 14px; font-weight: 800; color: #0F3D32; line-height: 1.25; }
.tt-c27-v6106-mob-card-sub { font-size: 11.5px; color: #6B7280; margin-top: 1px; }
.tt-c27-v6106-mob-card-metrics { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)) auto; gap: 8px; align-items: end; }
.tt-c27-v6106-mob-metric { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.tt-c27-v6106-mob-metric-lbl { font-size: 11px; color: #6B7280; }
.tt-c27-v6106-mob-metric-val { font-size: 14.5px; font-weight: 800; color: #111827; font-variant-numeric: tabular-nums; }
.tt-c27-v6106-mob-metric-val.is-green { color: #047857; }
.tt-c27-v6106-mob-month-bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.tt-c27-v6106-mob-month-val { font-size: 16px; font-weight: 800; color: #047857; font-variant-numeric: tabular-nums; white-space: nowrap; }
.tt-c27-v6106-mob-card-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; color: #6B7280; }

/* Milestones Bar & Rules */
.tt-c27-v6106-ms-bar { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.tt-c27-v6106-ms-select { min-width: 220px; max-width: 100%; height: 38px; border-radius: 10px; border: 1px solid #D1D5DB; padding: 0 12px; font-size: 13.5px; font-weight: 700; background: #FFFFFF; color: #0F3D32; cursor: pointer; }
.tt-c27-v6106-ms-unit-foot { text-align: right; font-size: 12px; color: #6B7280; margin-top: 6px; }
.tt-c27-v6106-ms-rules-mob-btn { display: none; width: 100%; height: 42px; border-radius: 11px; border: 1px solid #D1D5DB; background: #FFFFFF; color: #0F3D32; font-size: 13.5px; font-weight: 700; cursor: pointer; text-align: center; }

/* Modal Overlay (Detail M05-08 & Contract Rules) */
.tt-c27-v6106-modal-backdrop { position: fixed; inset: 0; z-index: 950; background: rgba(15, 23, 42, 0.45); display: flex; align-items: center; justify-content: center; padding: 14px; }
.tt-c27-v6106-modal-sheet { width: 100%; max-width: 680px; max-height: 90vh; overflow-y: auto; background: #FAFBF9; border-radius: 16px; border: 1px solid #E5E7EB; padding: 16px; display: flex; flex-direction: column; gap: 12px; box-shadow: 0 20px 50px rgba(15, 23, 42, 0.18); }
.tt-c27-v6106-modal-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.tt-c27-v6106-modal-title { margin: 0; font-size: 20px; font-weight: 800; color: #0F3D32; line-height: 1.25; }
.tt-c27-v6106-card { background: #FFFFFF; border: 1px solid #E5E7EB; border-radius: 12px; padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; }
.tt-c27-v6106-card-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 13px; }
.tt-c27-v6106-progress-track { height: 7px; border-radius: 999px; background: #E5E7EB; overflow: hidden; }
.tt-c27-v6106-progress-fill { height: 100%; border-radius: 999px; background: #047857; }
.tt-c27-v6106-map-list { max-height: 200px; overflow-y: auto; border: 1px solid #E5E7EB; border-radius: 10px; background: #FFFFFF; display: flex; flex-direction: column; }
.tt-c27-v6106-map-option { border: 0; border-bottom: 1px solid #F3F4F6; background: #FFFFFF; padding: 8px 10px; text-align: left; cursor: pointer; display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12.5px; color: #111827; }
.tt-c27-v6106-map-option:last-child { border-bottom: 0; }
.tt-c27-v6106-map-option:hover, .tt-c27-v6106-map-option.is-selected { background: #FFF1F5; color: #A3164B; }
.tt-c27-v6106-confirm-box { padding: 10px 12px; border-radius: 10px; background: #FFFBEB; border: 1px solid #FDE68A; display: flex; flex-direction: column; gap: 6px; font-size: 12.5px; color: #78350F; }
.tt-c27-v6106-primary-cta { width: 100%; height: 44px; border-radius: 12px; border: 0; background: #A3164B; color: #FFFFFF; font-size: 14px; font-weight: 700; cursor: pointer; }
.tt-c27-v6106-primary-cta:hover { background: #881337; }
.tt-c27-v6106-banner-warn { padding: 10px 12px; border-radius: 10px; background: #FFFBEB; border: 1px solid #FDE68A; color: #92400E; font-size: 12.5px; }
.tt-c27-v6106-load-more-wrap { display: flex; justify-content: center; padding: 6px 0; }
.tt-c27-v6106-tech-details { font-size: 11.5px; color: #6B7280; }
.tt-c27-v6106-tech-details summary { cursor: pointer; user-select: none; }
.tt-c27-v6106-perm-strip { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; padding: 8px 10px; border-radius: 10px; background: #F8FAFC; border: 1px solid #E5E7EB; font-size: 11.5px; color: #4B5563; }
.tt-c27-v6106-perm-pill { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 999px; background: #FFFFFF; border: 1px solid #E5E7EB; font-weight: 600; color: #374151; }

@media (max-width: 767px) {
  .tt-c27-v6106-title { font-size: 22px; }
  .tt-c27-v6106-sync-meta { display: none; }
  .tt-c27-v6106-sync-meta-mobile { display: block; }
  .tt-c27-v6106-kpis-desktop { display: none; }
  .tt-c27-v6106-kpis-mobile { display: grid; }
  .tt-c27-v6106-filters-desktop { display: none; }
  .tt-c27-v6106-filters-mobile { display: flex; }
  .tt-c27-v6106-meta-desktop { display: none; }
  .tt-c27-v6106-meta-mobile { display: flex; }
  .tt-c27-v6106-desktop-wrap { display: none; }
  .tt-c27-v6106-mobile-list { display: flex; }
  .tt-c27-v6106-ms-bar { flex-direction: column; align-items: stretch; }
  .tt-c27-v6106-ms-select { width: 100%; }
  .tt-c27-v6106-ms-rules-desk-btn { display: none; }
  .tt-c27-v6106-ms-rules-mob-btn { display: block; }
  .tt-c27-v6106-modal-backdrop { padding: 8px; align-items: flex-end; }
  .tt-c27-v6106-modal-sheet { max-height: 92vh; border-radius: 16px 16px 12px 12px; }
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

function makeSvgIcon(doc, type, size = 14) {
  if (!doc?.createElementNS) return null;
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const addPath = (d) => {
    const p = doc.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  };

  if (type === 'refresh') {
    addPath('M21 12a9 9 0 1 1-2.64-6.36');
    addPath('M21 3v6h-6');
  } else if (type === 'download') {
    addPath('M12 3v12');
    addPath('M7 10l5 5 5-5');
    addPath('M4 19h16');
  } else if (type === 'chevron-left') {
    addPath('M15 18l-6-6 6-6');
  } else if (type === 'chevron-right') {
    addPath('M9 18l6-6-6-6');
  }
  return svg;
}

function foldVi(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim();
}

function isFiniteNum(val) {
  if (val === null || val === undefined || val === '') return false;
  const n = Number(val);
  return Number.isFinite(n);
}

export function getCommit2027UnitShort(rowOrUnit) {
  if (typeof rowOrUnit === 'string') {
    const f = foldVi(rowOrUnit);
    if (f.includes('voucher') || f === 'vc') return 'VC';
    if (f.includes('vnd') || f.includes('trd') || f.includes('trieu') || f.includes('doanh thu')) return 'trđ';
    return 'Đêm';
  }
  if (rowOrUnit?.unitDisplay) {
    const ud = String(rowOrUnit.unitDisplay).trim();
    if (ud === 'Đêm' || ud === 'trđ' || ud === 'VC') return ud;
    return getCommit2027UnitShort(ud);
  }
  return getCommit2027UnitShort(rowOrUnit?.unit || '');
}

/**
 * Single-pass raw VND -> trđ (million VND) conversion.
 * - Never divides Đêm or VC.
 * - Never double-divides a value already in trđ.
 * - Returns null for missing/invalid data (so UI renders "—" instead of 0).
 */
export function convertCommit2027RevenueToMillionOnce(rawVal, unitOrOpts = 'trđ') {
  if (!isFiniteNum(rawVal)) return null;
  const n = Number(rawVal);
  const opts = typeof unitOrOpts === 'string' ? { unitShort: unitOrOpts } : (unitOrOpts || {});
  const unitShort = opts.unitShort ? getCommit2027UnitShort(opts.unitShort) : 'trđ';
  const source = opts.source || 'auto';

  if (unitShort !== 'trđ') return n;
  if (n === 0) return 0;
  if (source === 'raw_vnd') return n / 1_000_000;
  if (source === 'million') return n;
  if (Math.abs(n) >= RAW_VND_AUTO_THRESHOLD) {
    return n / 1_000_000;
  }
  return n;
}

/**
 * Preserve raw integer VND for Detail & Excel export without double multiplication.
 */
export function resolveCommit2027RawVnd(rawVal, unitShort = 'trđ') {
  if (!isFiniteNum(rawVal)) return null;
  const n = Number(rawVal);
  if (getCommit2027UnitShort(unitShort) !== 'trđ') return Math.round(n);
  if (n === 0) return 0;
  if (Math.abs(n) >= RAW_VND_AUTO_THRESHOLD) return Math.round(n);
  return Math.round(n * 1_000_000);
}

function fmtIntVi(val) {
  if (!isFiniteNum(val)) return '—';
  return Math.round(Number(val)).toLocaleString('vi-VN');
}

function fmtTrdVi(val, maxFractionDigits = 2) {
  if (!isFiniteNum(val)) return '—';
  const factor = 10 ** maxFractionDigits;
  const rounded = Math.round(Number(val) * factor) / factor;
  if (Object.is(rounded, -0) || rounded === 0) return '0';
  if (Number.isInteger(rounded)) return rounded.toLocaleString('vi-VN');
  return rounded.toLocaleString('vi-VN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxFractionDigits
  });
}

function fmtValueByUnit(val, unitShort, maxFrac = 2) {
  if (!isFiniteNum(val)) return '—';
  return unitShort === 'trđ' ? fmtTrdVi(val, maxFrac) : fmtIntVi(val);
}

function fmtVndVi(val) {
  if (!isFiniteNum(val)) return '—';
  return `${Math.round(Number(val)).toLocaleString('vi-VN')} đ`;
}

function fmtPct(val) {
  if (!isFiniteNum(val)) return '—';
  const rounded = Math.round(Number(val) * 10) / 10;
  if (Number.isInteger(rounded)) return `${rounded.toLocaleString('vi-VN')}%`;
  return `${rounded.toLocaleString('vi-VN', { minimumFractionDigits: 0, maximumFractionDigits: 1 })}%`;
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

function isRowUnmapped(row) {
  return row?.needsSupplierCodeMapping === true || row?.isMapped === false;
}

function getRowDisplayName(row) {
  return String(row?.supplierName || row?.sourceHotelName || row?.hotelName || row?.productCode || '—').trim();
}

function getRowShortCode(row) {
  return String(row?.shortSupplierCode || row?.supplierCode || row?.productCode || '').trim();
}

function getStatusPillMeta(row) {
  if (isRowUnmapped(row)) {
    return { label: 'Chờ ghép mã', cls: 'is-warn', isUnmapped: true };
  }
  const raw = String(row?.contractStatus || '').trim();
  const f = foldVi(raw);
  if (f.includes('da chot') || f.includes('da mua') || f.includes('hoan thanh') || f.includes('hieu luc')) {
    return { label: raw || 'Đã chốt', cls: 'is-done', isUnmapped: false };
  }
  if (f.includes('dang chot') || f.includes('dang theo doi') || f.includes('cho')) {
    return { label: raw || 'Đang theo dõi', cls: 'is-progress', isUnmapped: false };
  }
  if (row?.category === 'top_acc') return { label: 'Đang theo dõi', cls: 'is-progress', isUnmapped: false };
  if (row?.category === 'voucher') return { label: 'Đã mua', cls: 'is-done', isUnmapped: false };
  return { label: raw || 'Đã chốt', cls: 'is-done', isUnmapped: false };
}

function getRowMonthlySheetMap(row, monthlyByProductCode) {
  if (row?.monthlySheet && typeof row.monthlySheet === 'object') return row.monthlySheet;
  if (row?.monthsByStayDate && typeof row.monthsByStayDate === 'object') return row.monthsByStayDate;
  const sp = String(row?.productCode || '').trim().toUpperCase();
  const mRec = sp && monthlyByProductCode ? monthlyByProductCode.get(sp) : null;
  if (mRec?.monthsByStayDate && typeof mRec.monthsByStayDate === 'object') return mRec.monthsByStayDate;
  return null;
}

/**
 * Compute monthly display & raw values for a single row without summing rounded numbers.
 */
export function normalizeRowMonthlySeries(row, monthlyByProductCode = null) {
  const uShort = getCommit2027UnitShort(row);
  const sheetRawMap = getRowMonthlySheetMap(row, monthlyByProductCode) || {};
  const webMap = (row?.monthlyWeb && typeof row.monthlyWeb === 'object') ? row.monthlyWeb : {};

  const sheetDisplayByMonth = {};
  const sheetRawByMonth = {};
  const webDisplayByMonth = {};
  let rawMonthSum = 0;
  let hasAnyRawMonth = false;

  for (let m = 1; m <= 12; m += 1) {
    const mk = `T${m}`;
    const rawS = sheetRawMap[mk];
    if (isFiniteNum(rawS)) {
      const nRaw = Number(rawS);
      sheetRawByMonth[mk] = uShort === 'trđ' ? resolveCommit2027RawVnd(nRaw, 'trđ') : nRaw;
      sheetDisplayByMonth[mk] = convertCommit2027RevenueToMillionOnce(nRaw, { unitShort: uShort, source: 'auto' });
      rawMonthSum += sheetRawByMonth[mk];
      hasAnyRawMonth = true;
    } else {
      sheetRawByMonth[mk] = null;
      sheetDisplayByMonth[mk] = null;
    }

    const rawW = webMap[mk];
    if (!isRowUnmapped(row) && isFiniteNum(rawW)) {
      // commit2027Engine.monthlyWeb is already in trđ for revenue rows, but guard auto if raw VND passed in fixture
      webDisplayByMonth[mk] = convertCommit2027RevenueToMillionOnce(Number(rawW), { unitShort: uShort, source: 'auto' });
    } else {
      webDisplayByMonth[mk] = null;
    }
  }

  // Prefer authoritative sheetSold from source; fallback to converting unrounded raw sum ONCE
  const explicitSheetTotal = row?.sheetSold ?? row?.soldAmount ?? null;
  const sheetTotalDisplay = isFiniteNum(explicitSheetTotal)
    ? convertCommit2027RevenueToMillionOnce(Number(explicitSheetTotal), { unitShort: uShort, source: 'auto' })
    : (hasAnyRawMonth
      ? convertCommit2027RevenueToMillionOnce(rawMonthSum, { unitShort: uShort, source: uShort === 'trđ' ? 'raw_vnd' : 'auto' })
      : null);

  const sheetTotalRaw = isFiniteNum(row?.soldAmount)
    ? resolveCommit2027RawVnd(Number(row.soldAmount), uShort)
    : (hasAnyRawMonth ? rawMonthSum : (isFiniteNum(explicitSheetTotal) ? resolveCommit2027RawVnd(Number(explicitSheetTotal), uShort) : null));

  const webTotalDisplay = isRowUnmapped(row)
    ? null
    : (isFiniteNum(row?.webSold) ? convertCommit2027RevenueToMillionOnce(Number(row.webSold), { unitShort: uShort, source: 'auto' }) : null);

  return {
    unitShort: uShort,
    sheetDisplayByMonth,
    sheetRawByMonth,
    webDisplayByMonth,
    sheetTotalDisplay,
    sheetTotalRaw,
    webTotalDisplay
  };
}

/**
 * Determine whether a milestone entry is actually a contract rule / exclusion / warning text row
 * (which MUST go into "Xem quy tắc hợp đồng", NEVER rendered as a numeric data row).
 */
export function isContractRuleMilestoneRow(ms) {
  if (!ms || typeof ms !== 'object') return false;
  if (ms.isRule === true) return true;
  const rt = foldVi(ms.rowType || ms.type || '');
  if (['rule', 'contract_rule', 'note', 'warning', 'condition', 'exclusion', 'source'].includes(rt)) return true;

  const foldedHotel = foldVi(ms.hotelName || '');
  const foldedPeriod = foldVi(ms.period || '');
  const startsWithRuleKeyword = (txt) => RULE_TEXT_KEYWORDS.some((kw) => txt.startsWith(kw) || txt.includes(`${kw}:`));

  if (startsWithRuleKeyword(foldedHotel) || startsWithRuleKeyword(foldedPeriod)) {
    return true;
  }

  const numericCandidates = [
    ms.baseTargetMillion,
    ms.carryShortfallMillion,
    ms.effectiveTargetMillion,
    ms.soldMillion,
    ms.projectedGapMillion,
    ms.hotelReconciledVnd,
    ms.hotelReconciledMillion,
    ms.postReconcileGapMillion,
    ms.targetNights,
    ms.plannedTarget,
    ms.minTargetNights,
    ms.minTarget,
    ms.soldNights,
    ms.sold,
    ms.remainingPlanNights,
    ms.remainingPlan,
    ms.remainingMinNights,
    ms.remainingMin
  ];
  const hasAnyNumber = numericCandidates.some((v) => isFiniteNum(v));
  if (!hasAnyNumber) return true;
  return false;
}

function isHighlightMilestonePeriod(ms) {
  if (ms?.isHighlight === true || ms?.isMilestoneCheckpoint === true || ms?.isCumulative === true) return true;
  const f = foldVi(ms?.period || '');
  if (!f) return false;
  return /\b\d{1,2}\/\d{1,2}\b/.test(f) || /t\d+\s*\+\s*t\d+/.test(f) || f.includes('luy ke') || f.includes('moc ');
}

function findMatchingSummaryRowForMilestone(hotelName, productCode, rows = []) {
  const cleanSp = String(productCode || '').trim().toUpperCase();
  if (cleanSp) {
    const bySp = rows.find((r) => String(r.productCode || '').trim().toUpperCase() === cleanSp);
    if (bySp) return bySp;
  }
  const fHotel = foldVi(hotelName);
  if (!fHotel) return null;
  const exact = rows.find((r) => foldVi(r.supplierName) === fHotel || foldVi(r.sourceHotelName) === fHotel || foldVi(r.hotelName) === fHotel);
  if (exact) return exact;
  return rows.find((r) => {
    const fSup = foldVi(r.supplierName);
    const fSrc = foldVi(r.sourceHotelName);
    return (fSup && (fSup.includes(fHotel) || fHotel.includes(fSup)))
      || (fSrc && (fSrc.includes(fHotel) || fHotel.includes(fSrc)));
  }) || null;
}

function resolveMilestoneContractSchema(groupEntries, matchedRow) {
  for (const ms of groupEntries) {
    const ct = foldVi(ms.contractType || '');
    if (ct === 'nights' || ct === 'dem') return { schema: 'nights', unitDisplay: 'Đêm' };
    if (ct === 'voucher' || ct === 'vc') return { schema: 'nights', unitDisplay: 'VC' };
    if (ct === 'revenue' || ct === 'doanh thu' || ct === 'trd' || ct === 'vnd') return { schema: 'revenue', unitDisplay: 'trđ' };
    if (ms.unit || ms.unitDisplay) {
      const u = getCommit2027UnitShort(ms.unitDisplay || ms.unit);
      return { schema: u === 'trđ' ? 'revenue' : 'nights', unitDisplay: u };
    }
  }
  if (matchedRow) {
    const u = getCommit2027UnitShort(matchedRow);
    return { schema: u === 'trđ' ? 'revenue' : 'nights', unitDisplay: u };
  }
  const hasExplicitNights = groupEntries.some((ms) => (
    ms.targetNights !== undefined
    || ms.plannedTarget !== undefined
    || ms.minTargetNights !== undefined
    || ms.minTarget !== undefined
    || ms.soldNights !== undefined
  ));
  if (hasExplicitNights) return { schema: 'nights', unitDisplay: 'Đêm' };
  return { schema: 'revenue', unitDisplay: 'trđ' };
}

function normalizeNightsMilestoneEntry(ms, unitDisplay = 'Đêm') {
  const hasExplicit = (
    ms.targetNights !== undefined
    || ms.plannedTarget !== undefined
    || ms.soldNights !== undefined
    || ms.sold !== undefined
    || ms.remainingPlanNights !== undefined
    || ms.remainingPlan !== undefined
  );
  if (hasExplicit) {
    return {
      period: String(ms.period || '—').trim(),
      target: isFiniteNum(ms.targetNights ?? ms.plannedTarget) ? Number(ms.targetNights ?? ms.plannedTarget) : null,
      minTarget: isFiniteNum(ms.minTargetNights ?? ms.minTarget) ? Number(ms.minTargetNights ?? ms.minTarget) : null,
      sold: isFiniteNum(ms.soldNights ?? ms.sold) ? Number(ms.soldNights ?? ms.sold) : null,
      remainingPlan: isFiniteNum(ms.remainingPlanNights ?? ms.remainingPlan) ? Number(ms.remainingPlanNights ?? ms.remainingPlan) : null,
      remainingMin: isFiniteNum(ms.remainingMinNights ?? ms.remainingMin) ? Number(ms.remainingMinNights ?? ms.remainingMin) : null,
      unitDisplay,
      isHighlight: isHighlightMilestonePeriod(ms)
    };
  }

  // Generic Sheet parser column order for Nights table:
  // k[2]=baseTargetMillion (Mục tiêu), k[3]=carryShortfallMillion (Tối thiểu),
  // k[4]=effectiveTargetMillion (Đã bán), k[5]=soldMillion (Còn/KH), k[6]=projectedGapMillion (Còn tối thiểu)
  const target = isFiniteNum(ms.baseTargetMillion) ? Number(ms.baseTargetMillion) : null;
  const minTarget = isFiniteNum(ms.carryShortfallMillion) ? Number(ms.carryShortfallMillion) : null;
  const c4 = isFiniteNum(ms.effectiveTargetMillion) ? Number(ms.effectiveTargetMillion) : null;
  const c5 = isFiniteNum(ms.soldMillion) ? Number(ms.soldMillion) : null;
  const c6 = isFiniteNum(ms.projectedGapMillion) ? Number(ms.projectedGapMillion) : null;

  let sold = null;
  let remainingPlan = null;
  let remainingMin = null;

  if (c4 !== null && c5 !== null && target !== null && Math.abs((c4 + c5) - target) <= 1) {
    sold = c4;
    remainingPlan = c5;
    remainingMin = c6;
  } else if (c4 !== null && c5 === null && c6 === null && target !== null && c4 !== target) {
    sold = c4;
    remainingPlan = Math.max(0, target - c4);
    remainingMin = minTarget !== null ? Math.max(0, minTarget - c4) : null;
  } else {
    sold = c5;
    remainingPlan = c6;
    remainingMin = (minTarget !== null && sold !== null) ? Math.max(0, minTarget - sold) : null;
  }

  return {
    period: String(ms.period || '—').trim(),
    target,
    minTarget,
    sold,
    remainingPlan,
    remainingMin,
    unitDisplay,
    isHighlight: isHighlightMilestonePeriod(ms)
  };
}

function normalizeRevenueMilestoneEntry(ms) {
  const reconciledRaw = isFiniteNum(ms.hotelReconciledVnd)
    ? resolveCommit2027RawVnd(Number(ms.hotelReconciledVnd), 'trđ')
    : (isFiniteNum(ms.hotelReconciledMillion) ? resolveCommit2027RawVnd(Number(ms.hotelReconciledMillion), 'trđ') : null);
  const reconciledDisplay = isFiniteNum(ms.hotelReconciledMillion)
    ? convertCommit2027RevenueToMillionOnce(Number(ms.hotelReconciledMillion), { unitShort: 'trđ', source: 'auto' })
    : (isFiniteNum(ms.hotelReconciledVnd)
      ? convertCommit2027RevenueToMillionOnce(Number(ms.hotelReconciledVnd), { unitShort: 'trđ', source: 'auto' })
      : null);

  return {
    period: String(ms.period || '—').trim(),
    baseTarget: convertCommit2027RevenueToMillionOnce(ms.baseTargetMillion, { unitShort: 'trđ', source: 'auto' }),
    carryShortfall: convertCommit2027RevenueToMillionOnce(ms.carryShortfallMillion, { unitShort: 'trđ', source: 'auto' }),
    effectiveTarget: convertCommit2027RevenueToMillionOnce(ms.effectiveTargetMillion, { unitShort: 'trđ', source: 'auto' }),
    sold: convertCommit2027RevenueToMillionOnce(ms.soldMillion, { unitShort: 'trđ', source: 'auto' }),
    projectedGap: convertCommit2027RevenueToMillionOnce(ms.projectedGapMillion, { unitShort: 'trđ', source: 'auto' }),
    hotelReconciledDisplay: reconciledDisplay,
    hotelReconciledRawVnd: reconciledRaw,
    postReconcileGap: convertCommit2027RevenueToMillionOnce(ms.postReconcileGapMillion, { unitShort: 'trđ', source: 'auto' }),
    isHighlight: isHighlightMilestonePeriod(ms)
  };
}

/**
 * Group milestone rows by NCC, automatically detect contract schema (nights vs revenue),
 * and extract contract rules/conditions/warnings out of numeric table rows.
 */
export function classifyCommit2027MilestonesBySupplier(milestones = [], rows = []) {
  const groupsMap = new Map();
  const globalRules = [];
  let lastGroupKey = '';

  const ensureGroup = (rawName, productCode = '') => {
    const matchedRow = findMatchingSummaryRowForMilestone(rawName, productCode, rows);
    const displayName = matchedRow ? getRowDisplayName(matchedRow) : String(rawName || '').trim();
    const key = matchedRow?.productCode
      ? `sp:${String(matchedRow.productCode).trim().toUpperCase()}`
      : `name:${foldVi(displayName)}`;
    if (!groupsMap.has(key)) {
      groupsMap.set(key, {
        key,
        hotelName: displayName,
        productCode: matchedRow?.productCode || String(productCode || '').trim().toUpperCase(),
        matchedRow: matchedRow || null,
        rawNumericEntries: [],
        rules: []
      });
    }
    return groupsMap.get(key);
  };

  for (const ms of (Array.isArray(milestones) ? milestones : [])) {
    if (!ms || typeof ms !== 'object') continue;
    const rawHotel = String(ms.hotelName || '').trim();
    const rawPeriod = String(ms.period || '').trim();
    const foldedHotel = foldVi(rawHotel);
    const hotelIsRuleLabel = RULE_TEXT_KEYWORDS.some((kw) => foldedHotel.startsWith(kw) || foldedHotel.includes(`${kw}:`));

    if (isContractRuleMilestoneRow(ms)) {
      const ruleText = String(
        ms.ruleText
        || [hotelIsRuleLabel ? rawHotel : '', rawPeriod].filter(Boolean).join(': ')
        || rawHotel
      ).trim();
      if (!ruleText) continue;
      if (!hotelIsRuleLabel && rawHotel) {
        const g = ensureGroup(rawHotel, ms.productCode);
        if (!g.rules.includes(ruleText)) g.rules.push(ruleText);
        lastGroupKey = g.key;
      } else if (lastGroupKey && groupsMap.has(lastGroupKey)) {
        const prev = groupsMap.get(lastGroupKey);
        if (!prev.rules.includes(ruleText)) prev.rules.push(ruleText);
      } else if (!globalRules.includes(ruleText)) {
        globalRules.push(ruleText);
      }
      continue;
    }

    if (!rawHotel) continue;
    const g = ensureGroup(rawHotel, ms.productCode);
    g.rawNumericEntries.push(ms);
    if (Array.isArray(ms.rules)) {
      for (const r of ms.rules) {
        const t = String(r || '').trim();
        if (t && !g.rules.includes(t)) g.rules.push(t);
      }
    }
    if (ms.ruleText) {
      const t = String(ms.ruleText).trim();
      if (t && !g.rules.includes(t)) g.rules.push(t);
    }
    lastGroupKey = g.key;
  }

  const groups = [];
  for (const g of groupsMap.values()) {
    const { schema, unitDisplay } = resolveMilestoneContractSchema(g.rawNumericEntries, g.matchedRow);
    const numericRows = schema === 'nights'
      ? g.rawNumericEntries.map((ms) => normalizeNightsMilestoneEntry(ms, unitDisplay))
      : g.rawNumericEntries.map((ms) => normalizeRevenueMilestoneEntry(ms));

    // Attach matchedRow note/source/warnings into contract rules (never as numeric rows!)
    const rules = g.rules.slice();
    if (g.matchedRow?.note && !rules.includes(g.matchedRow.note)) {
      rules.push(g.matchedRow.note);
    }
    if (Array.isArray(g.matchedRow?.contractRules)) {
      for (const cr of g.matchedRow.contractRules) {
        const t = String(cr || '').trim();
        if (t && !rules.includes(t)) rules.push(t);
      }
    }
    for (const gr of globalRules) {
      if (!rules.includes(gr)) rules.push(gr);
    }

    groups.push({
      key: g.key,
      hotelName: g.hotelName,
      productCode: g.productCode,
      matchedRow: g.matchedRow,
      schema,
      unitDisplay,
      numericRows,
      rules
    });
  }

  return { groups, globalRules };
}

/**
 * Compute strictly separated 3-unit KPI totals (Đêm phòng | Doanh thu trđ | Voucher VC).
 * Never sums across units; excludes Top ACC from Commit/Mua totals; returns null when data missing.
 */
export function computeCommit2027UnitKpis(board, allRows = []) {
  const fromBoard = board?.unitTotals;
  if (fromBoard && fromBoard.nights && fromBoard.revenue && fromBoard.voucher) {
    const pickSold = (sheetVal, webVal, hasSheet) => (isFiniteNum(sheetVal) ? Number(sheetVal) : (hasSheet ? null : (isFiniteNum(webVal) ? Number(webVal) : null)));
    return {
      nights: {
        commit: isFiniteNum(fromBoard.nights.commitTotal) ? Number(fromBoard.nights.commitTotal) : null,
        sold: pickSold(fromBoard.nights.sheetSoldTotal, fromBoard.nights.webSoldTotal, fromBoard.nights.sheetSoldTotal === null && !isFiniteNum(fromBoard.nights.webSoldTotal)),
        sheetSold: isFiniteNum(fromBoard.nights.sheetSoldTotal) ? Number(fromBoard.nights.sheetSoldTotal) : null,
        webSold: isFiniteNum(fromBoard.nights.webSoldTotal) ? Number(fromBoard.nights.webSoldTotal) : null
      },
      revenue: {
        commit: convertCommit2027RevenueToMillionOnce(fromBoard.revenue.commitMillion, { unitShort: 'trđ', source: 'auto' }),
        sold: convertCommit2027RevenueToMillionOnce(
          isFiniteNum(fromBoard.revenue.sheetSoldMillion) ? fromBoard.revenue.sheetSoldMillion : fromBoard.revenue.webSoldMillion,
          { unitShort: 'trđ', source: 'auto' }
        ),
        sheetSold: convertCommit2027RevenueToMillionOnce(fromBoard.revenue.sheetSoldMillion, { unitShort: 'trđ', source: 'auto' }),
        webSold: convertCommit2027RevenueToMillionOnce(fromBoard.revenue.webSoldMillion, { unitShort: 'trđ', source: 'auto' })
      },
      voucher: {
        commit: isFiniteNum(fromBoard.voucher.commitTotal) ? Number(fromBoard.voucher.commitTotal) : null,
        sold: pickSold(fromBoard.voucher.sheetSoldTotal, fromBoard.voucher.webSoldTotal, fromBoard.voucher.sheetSoldTotal === null && !isFiniteNum(fromBoard.voucher.webSoldTotal)),
        sheetSold: isFiniteNum(fromBoard.voucher.sheetSoldTotal) ? Number(fromBoard.voucher.sheetSoldTotal) : null,
        webSold: isFiniteNum(fromBoard.voucher.webSoldTotal) ? Number(fromBoard.voucher.webSoldTotal) : null
      }
    };
  }

  const acc = {
    'Đêm': { commit: 0, hasCommit: false, sold: 0, hasSold: false, web: 0, hasWeb: false },
    'trđ': { commit: 0, hasCommit: false, sold: 0, hasSold: false, web: 0, hasWeb: false },
    'VC': { commit: 0, hasCommit: false, sold: 0, hasSold: false, web: 0, hasWeb: false }
  };

  for (const r of (Array.isArray(allRows) ? allRows : [])) {
    const u = getCommit2027UnitShort(r);
    const b = acc[u] || acc['Đêm'];
    const isTopAcc = r?.category === 'top_acc';
    const cVal = isTopAcc ? null : convertCommit2027RevenueToMillionOnce(r?.commitDisplay ?? r?.commitAmount, { unitShort: u });
    if (isFiniteNum(cVal)) {
      b.commit += Number(cVal);
      b.hasCommit = true;
    }
    const sVal = convertCommit2027RevenueToMillionOnce(r?.sheetSold ?? r?.soldAmount, { unitShort: u });
    if (isFiniteNum(sVal)) {
      b.sold += Number(sVal);
      b.hasSold = true;
    }
    if (!isRowUnmapped(r) && isFiniteNum(r?.webSold)) {
      b.web += Number(convertCommit2027RevenueToMillionOnce(r.webSold, { unitShort: u }));
      b.hasWeb = true;
    }
  }

  return {
    nights: {
      commit: acc['Đêm'].hasCommit ? acc['Đêm'].commit : null,
      sold: acc['Đêm'].hasSold ? acc['Đêm'].sold : (acc['Đêm'].hasWeb ? acc['Đêm'].web : null),
      sheetSold: acc['Đêm'].hasSold ? acc['Đêm'].sold : null,
      webSold: acc['Đêm'].hasWeb ? acc['Đêm'].web : null
    },
    revenue: {
      commit: acc['trđ'].hasCommit ? Math.round(acc['trđ'].commit * 1_000_000) / 1_000_000 : null,
      sold: acc['trđ'].hasSold
        ? Math.round(acc['trđ'].sold * 1_000_000) / 1_000_000
        : (acc['trđ'].hasWeb ? Math.round(acc['trđ'].web * 1_000_000) / 1_000_000 : null),
      sheetSold: acc['trđ'].hasSold ? Math.round(acc['trđ'].sold * 1_000_000) / 1_000_000 : null,
      webSold: acc['trđ'].hasWeb ? Math.round(acc['trđ'].web * 1_000_000) / 1_000_000 : null
    },
    voucher: {
      commit: acc['VC'].hasCommit ? acc['VC'].commit : null,
      sold: acc['VC'].hasSold ? acc['VC'].sold : (acc['VC'].hasWeb ? acc['VC'].web : null),
      sheetSold: acc['VC'].hasSold ? acc['VC'].sold : null,
      webSold: acc['VC'].hasWeb ? acc['VC'].web : null
    }
  };
}

/**
 * Build CSV export preserving raw integer VND / nights / VC (never double-converted),
 * matching the active tab (summary | monthly | milestones), filters & RBAC.
 */
export function buildCommit2027CsvExport(rows = [], year = 2027, opts = {}) {
  const tab = String(opts.tab || 'summary');
  const canViewPerf = opts.canViewPerformanceAndMilestones !== false;
  const list = Array.isArray(rows) ? rows : [];

  if (tab === 'monthly') {
    const headers = ['Mã SP', 'Mã NCC', 'Khách sạn / NCC', 'Nguồn', 'Đơn vị', 'Tổng (gốc)'];
    for (let m = 1; m <= 12; m += 1) headers.push(`T${m}/${year}`);
    const lines = [headers.map(escapeCsvCell).join(',')];
    for (const r of list) {
      const norm = normalizeRowMonthlySeries(r, opts.monthlyByProductCode || null);
      const exportUnit = norm.unitShort === 'trđ' ? 'VND' : norm.unitShort;
      const sheetCols = [
        r.productCode || '',
        getRowShortCode(r),
        getRowDisplayName(r),
        'Sheet',
        exportUnit,
        norm.sheetTotalRaw ?? ''
      ];
      for (let m = 1; m <= 12; m += 1) sheetCols.push(norm.sheetRawByMonth[`T${m}`] ?? '');
      lines.push(sheetCols.map(escapeCsvCell).join(','));

      if (!isRowUnmapped(r)) {
        const webTotalRaw = isFiniteNum(norm.webTotalDisplay)
          ? (norm.unitShort === 'trđ' ? resolveCommit2027RawVnd(norm.webTotalDisplay, 'trđ') : norm.webTotalDisplay)
          : '';
        const webCols = [
          r.productCode || '',
          getRowShortCode(r),
          getRowDisplayName(r),
          'Web',
          exportUnit,
          webTotalRaw
        ];
        for (let m = 1; m <= 12; m += 1) {
          const wv = norm.webDisplayByMonth[`T${m}`];
          webCols.push(isFiniteNum(wv) ? (norm.unitShort === 'trđ' ? resolveCommit2027RawVnd(wv, 'trđ') : wv) : '');
        }
        lines.push(webCols.map(escapeCsvCell).join(','));
      }
    }
    return `\uFEFF${lines.join('\r\n')}`;
  }

  if (tab === 'milestones') {
    if (!canViewPerf) return '\uFEFF';
    const msGroup = opts.milestoneGroup || null;
    if (!msGroup) return '\uFEFF';
    if (msGroup.schema === 'nights') {
      const headers = ['Khách sạn / NCC', 'Kỳ / Mốc', 'Mục tiêu', 'Tối thiểu', 'Đã bán', 'Còn/KH', 'Còn tối thiểu', 'Đơn vị'];
      const lines = [headers.map(escapeCsvCell).join(',')];
      for (const mr of msGroup.numericRows) {
        lines.push([
          msGroup.hotelName,
          mr.period,
          mr.target ?? '',
          mr.minTarget ?? '',
          mr.sold ?? '',
          mr.remainingPlan ?? '',
          mr.remainingMin ?? '',
          mr.unitDisplay
        ].map(escapeCsvCell).join(','));
      }
      return `\uFEFF${lines.join('\r\n')}`;
    }
    const headers = [
      'Khách sạn / NCC',
      'Kỳ / Mốc',
      'Mục tiêu gốc (trđ)',
      'Dồn thiếu (trđ)',
      'Mục tiêu hiệu lực (trđ)',
      'Đã bán (trđ)',
      'Chênh dự kiến (trđ)',
      'KS đối soát (VND)',
      'Chênh sau ĐS (trđ)'
    ];
    const lines = [headers.map(escapeCsvCell).join(',')];
    for (const mr of msGroup.numericRows) {
      lines.push([
        msGroup.hotelName,
        mr.period,
        mr.baseTarget ?? '',
        mr.carryShortfall ?? '',
        mr.effectiveTarget ?? '',
        mr.sold ?? '',
        mr.projectedGap ?? '',
        mr.hotelReconciledRawVnd ?? '',
        mr.postReconcileGap ?? ''
      ].map(escapeCsvCell).join(','));
    }
    return `\uFEFF${lines.join('\r\n')}`;
  }

  // Default: Summary tab (raw VND preserved for revenue rows!)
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
  for (const r of list) {
    const isTopAcc = r.category === 'top_acc';
    const uShort = getCommit2027UnitShort(r);
    const exportUnit = uShort === 'trđ' ? 'VND' : uShort;
    const toRaw = (rawField, dispField) => {
      if (isFiniteNum(rawField)) return uShort === 'trđ' ? resolveCommit2027RawVnd(rawField, 'trđ') : Number(rawField);
      if (isFiniteNum(dispField)) return uShort === 'trđ' ? resolveCommit2027RawVnd(dispField, 'trđ') : Number(dispField);
      return '';
    };
    const commitVal = isTopAcc ? '' : toRaw(r.commitAmount, r.commitDisplay);
    const sheetVal = toRaw(r.soldAmount, r.sheetSold);
    const webVal = isRowUnmapped(r) ? '' : (isFiniteNum(r.webSold) ? (uShort === 'trđ' ? resolveCommit2027RawVnd(r.webSold, 'trđ') : Number(r.webSold)) : '');
    const varVal = isRowUnmapped(r) ? '' : (isFiniteNum(r.variance) ? (uShort === 'trđ' ? resolveCommit2027RawVnd(r.variance, 'trđ') : Number(r.variance)) : '');
    const remVal = isTopAcc ? '' : toRaw(r.remainingAmount, r.remainingDisplay);
    const pctVal = (isTopAcc || !canViewPerf) ? '' : (r.percentAchieved ?? '');
    const q = r.quarterly || {};
    const qRaw = (qv) => (isFiniteNum(qv) ? (uShort === 'trđ' ? resolveCommit2027RawVnd(qv, 'trđ') : Number(qv)) : '');
    lines.push([
      r.productCode || '',
      getRowShortCode(r),
      getRowDisplayName(r),
      r.categoryLabel || r.category || '',
      r.region || '',
      exportUnit,
      commitVal,
      webVal,
      sheetVal,
      varVal,
      remVal,
      pctVal,
      qRaw(q.Q1),
      qRaw(q.Q2),
      qRaw(q.Q3),
      qRaw(q.Q4),
      r.contractStatus || '',
      r.mappingWarning || ''
    ].map(escapeCsvCell).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}`;
}

function getDefaultPageSize(doc) {
  const w = Number(doc?.defaultView?.innerWidth || 1280);
  return w < 768 ? '10' : '50';
}

function filterOrdersForMonth(orders = [], monthKey = '', year = 2027) {
  const list = Array.isArray(orders) ? orders : [];
  const mMatch = /^T(\d{1,2})$/.exec(String(monthKey || '').trim());
  if (!mMatch) return list;
  const targetM = Number(mMatch[1]);
  const ymPrefix = `${year}-${String(targetM).padStart(2, '0')}`;
  return list.filter((o) => {
    const ci = String(o?.checkIn || '').slice(0, 7);
    const co = String(o?.checkOut || '').slice(0, 7);
    if (!ci) return true;
    return ci === ymPrefix || co === ymPrefix || (ci < ymPrefix && co > ymPrefix);
  });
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
  if (state.commitQuery === undefined) state.commitQuery = '';
  if (!state.commitPageSize) state.commitPageSize = getDefaultPageSize(doc);
  if (!state.commitVisibleLimit) {
    state.commitVisibleLimit = state.commitPageSize === 'all' ? PROGRESSIVE_BATCH_SIZE : Number(state.commitPageSize) || 50;
  }
  if (!state.commitSelectedMonth) state.commitSelectedMonth = 'T1';
  if (state.commitMobileFilterOpen === undefined) state.commitMobileFilterOpen = false;
  if (!state.commitDetailTab) state.commitDetailTab = 'volume';
  if (state.commitDetailMapOpen === undefined) state.commitDetailMapOpen = false;
  if (state.commitDetailMapQuery === undefined) state.commitDetailMapQuery = '';
  if (state.commitDetailMapSelectedCode === undefined) state.commitDetailMapSelectedCode = '';

  const onRefresh = typeof opts.onRefresh === 'function' ? opts.onRefresh : () => {};
  const onBackToDirectory = typeof opts.onBackToDirectory === 'function' ? opts.onBackToDirectory : null;
  const onMapProduct = typeof opts.onMapProduct === 'function' ? opts.onMapProduct : null;
  const onStateChange = typeof opts.onStateChange === 'function'
    ? opts.onStateChange
    : () => renderOpsCommit2027View(containerEl, opts);
  const onToast = typeof opts.onToast === 'function' ? opts.onToast : () => {};
  const onExportExcel = typeof opts.onExportExcel === 'function' ? opts.onExportExcel : null;

  containerEl.innerHTML = '';
  const panel = el(doc, 'section', 'tt-c27-panel tt-c27-v6106-root');
  panel.setAttribute('data-commit2027-panel', 'true');
  panel.setAttribute('data-ops-commit2027-view', 'v6106');
  containerEl.appendChild(panel);

  const canViewPerfAndMilestones = board?.canViewPerformanceAndMilestones === true;
  const canMapProduct = board?.canMapProduct === true && !actor?.isPersonaReadOnly && !actor?.isPilotPersonaReadOnly;
  const syncStatus = String(board?.syncStatus || 'not_synced');
  const activeYear = Number(state.commitYear) || 2027;

  // ==================== HEADER ====================
  const headRow = el(doc, 'div', 'tt-c27-v6106-head');
  const headLeft = el(doc, 'div', 'tt-c27-v6106-head-left');
  if (onBackToDirectory) {
    const backBtn = el(doc, 'button', 'tt-c27-v6106-back-btn');
    backBtn.type = 'button';
    backBtn.setAttribute('data-commit2027-action', 'back-directory');
    const bIcon = makeSvgIcon(doc, 'chevron-left', 14);
    if (bIcon) backBtn.appendChild(bIcon);
    backBtn.appendChild(doc.createTextNode('Nhà cung cấp'));
    backBtn.addEventListener('click', () => onBackToDirectory());
    headLeft.appendChild(backBtn);
  }
  headLeft.appendChild(el(doc, 'h2', 'tt-c27-v6106-title', 'Theo dõi số đêm'));
  const syncStampText = (syncStatus === 'synced' && board?.syncedAt)
    ? `Cập nhật ${fmtTimestampVi(board.syncedAt)}`
    : '';
  if (syncStampText) {
    headLeft.appendChild(el(doc, 'div', 'tt-c27-v6106-sync-meta-mobile', syncStampText));
  }
  headRow.appendChild(headLeft);

  const headRight = el(doc, 'div', 'tt-c27-v6106-head-right');
  if (syncStampText) {
    headRight.appendChild(el(doc, 'span', 'tt-c27-v6106-sync-meta', syncStampText));
  }
  const refreshBtn = el(doc, 'button', 'tt-c27-v6106-refresh-btn');
  refreshBtn.type = 'button';
  refreshBtn.setAttribute('data-commit2027-action', 'refresh');
  refreshBtn.disabled = loading;
  const refIcon = makeSvgIcon(doc, 'refresh', 14);
  if (refIcon) refreshBtn.appendChild(refIcon);
  refreshBtn.appendChild(doc.createTextNode(loading ? 'Đang đồng bộ...' : 'Làm mới'));
  refreshBtn.addEventListener('click', () => onRefresh({ forceRefresh: true, year: activeYear }));
  headRight.appendChild(refreshBtn);
  headRow.appendChild(headRight);
  panel.appendChild(headRow);

  // [10.2] Degraded Sheet Zero-Wipe Banner
  if (board?.sheetDegraded === true) {
    const warnBanner = el(doc, 'div', 'tt-c27-v6106-banner-warn');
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
    retryBtn.addEventListener('click', () => onRefresh({ forceRefresh: true, year: activeYear }));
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
  const monthlyByProductCode = new Map();
  for (const mr of monthlyRows) {
    const sp = String(mr?.productCode || '').trim().toUpperCase();
    if (sp) monthlyByProductCode.set(sp, mr);
  }
  const rawMilestones = canViewPerfAndMilestones && Array.isArray(board?.milestones) ? board.milestones : [];

  if (allRows.length === 0 && monthlyRows.length === 0 && rawMilestones.length === 0) {
    const box = el(doc, 'div', 'tt-ol-state-box');
    box.setAttribute('data-commit2027-status', 'empty');
    box.appendChild(el(doc, 'p', 'tt-ol-state-title', '0 cơ sở phù hợp trong bảng Theo dõi Commit 2027'));
    box.appendChild(el(doc, 'div', 'tt-c27-state-desc', 'Nguồn Commit 2027 đã đồng bộ nhưng hiện không có dòng dữ liệu nào.'));
    panel.appendChild(box);
    return;
  }

  // ==================== 3-GROUP KPIs (ĐÊM PHÒNG | DOANH THU trđ | VOUCHER VC) ====================
  const kpis = computeCommit2027UnitKpis(board, allRows);

  const kpiDesktop = el(doc, 'div', 'tt-c27-v6106-kpis-desktop');
  kpiDesktop.setAttribute('data-commit2027-kpis', 'true');
  const kpiGroupDefs = [
    {
      key: 'nights',
      title: 'ĐÊM PHÒNG',
      mobUnit: 'Đêm',
      commitText: fmtIntVi(kpis.nights.commit),
      soldText: fmtIntVi(kpis.nights.sold)
    },
    {
      key: 'revenue',
      title: 'DOANH THU (trđ)',
      mobUnit: 'trđ',
      commitText: fmtTrdVi(kpis.revenue.commit, 2),
      soldText: fmtTrdVi(kpis.revenue.sold, 2)
    },
    {
      key: 'voucher',
      title: 'VOUCHER (VC)',
      mobUnit: 'VC',
      commitText: fmtIntVi(kpis.voucher.commit),
      soldText: fmtIntVi(kpis.voucher.sold)
    }
  ];

  for (const g of kpiGroupDefs) {
    const card = el(doc, 'div', 'tt-c27-v6106-kpi-card');
    card.setAttribute('data-commit2027-kpi-group', g.key);
    card.appendChild(el(doc, 'div', 'tt-c27-v6106-kpi-group-lbl', g.title));

    const pair = el(doc, 'div', 'tt-c27-v6106-kpi-pair');
    const cLeft = el(doc, 'div', 'tt-c27-v6106-kpi-cell');
    cLeft.setAttribute('data-commit2027-kpi', `commit_${g.key}`);
    cLeft.appendChild(el(doc, 'div', 'tt-c27-v6106-kpi-sublbl', 'Commit / Mua'));
    cLeft.appendChild(el(doc, 'div', 'tt-c27-v6106-kpi-val', g.commitText));

    const cRight = el(doc, 'div', 'tt-c27-v6106-kpi-cell is-right');
    cRight.setAttribute('data-commit2027-kpi', `sold_${g.key}`);
    cRight.appendChild(el(doc, 'div', 'tt-c27-v6106-kpi-sublbl', 'Đã bán'));
    cRight.appendChild(el(doc, 'div', 'tt-c27-v6106-kpi-val is-green', g.soldText));

    pair.append(cLeft, cRight);
    card.appendChild(pair);
    kpiDesktop.appendChild(card);
  }
  panel.appendChild(kpiDesktop);

  // Mobile unified 3-column compact KPI bar (M05-05)
  const kpiMobile = el(doc, 'div', 'tt-c27-v6106-kpis-mobile');
  kpiMobile.setAttribute('data-commit2027-kpis-mobile', 'true');
  for (const g of kpiGroupDefs) {
    const col = el(doc, 'div', 'tt-c27-v6106-kpi-mob-col');
    col.setAttribute('data-commit2027-kpi-mobile', g.key);
    col.appendChild(el(doc, 'div', 'tt-c27-v6106-kpi-mob-unit', g.mobUnit));
    const nums = el(doc, 'div', 'tt-c27-v6106-kpi-mob-nums');
    nums.appendChild(doc.createTextNode(`${g.commitText} / `));
    nums.appendChild(el(doc, 'span', 'tt-c27-v6106-kpi-mob-sold', g.soldText));
    col.appendChild(nums);
    col.appendChild(el(doc, 'div', 'tt-c27-v6106-kpi-mob-cap', 'Commit · Đã bán'));
    kpiMobile.appendChild(col);
  }
  panel.appendChild(kpiMobile);

  // ==================== 3 SUB-TABS ====================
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
  const tabRow = el(doc, 'div', `tt-c27-v6106-subtabs${subTabs.length === 2 ? ' is-two' : ''}`);
  tabRow.setAttribute('role', 'tablist');
  for (const t of subTabs) {
    const tb = el(doc, 'button', `tt-c27-v6106-subtab${state.commitSubTab === t.key ? ' is-active' : ''}`, t.label);
    tb.type = 'button';
    tb.setAttribute('role', 'tab');
    tb.setAttribute('data-commit2027-tab', t.key);
    tb.setAttribute('aria-selected', state.commitSubTab === t.key ? 'true' : 'false');
    tb.addEventListener('click', () => {
      state.commitSubTab = t.key;
      state.commitMobileFilterOpen = false;
      onStateChange();
    });
    tabRow.appendChild(tb);
  }
  panel.appendChild(tabRow);

  // ==================== FILTER LOGIC (NO UNIT FILTER!) ====================
  const uniqueRegions = Array.from(
    new Set(allRows.map((r) => String(r.region || '').trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b, 'vi'));

  const qFold = foldVi(state.commitQuery);
  const matchesFilter = (row) => {
    if (state.commitGroupFilter === 'unmapped') {
      if (!isRowUnmapped(row)) return false;
    } else if (state.commitGroupFilter !== 'all' && String(row.category || 'commit') !== state.commitGroupFilter) {
      return false;
    }
    if (state.commitRegionFilter !== 'all' && String(row.region || '').trim() !== state.commitRegionFilter) {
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

  // Pre-classify milestones for both Milestones tab, Detail tab & Export
  const classifiedMilestones = classifyCommit2027MilestonesBySupplier(rawMilestones, allRows);
  const filteredProductCodes = new Set(filteredRows.map((r) => String(r.productCode || '').trim().toUpperCase()).filter(Boolean));
  const visibleMilestoneGroups = (() => {
    const allGroups = classifiedMilestones.groups;
    if (allGroups.length === 0) return [];
    const matched = allGroups.filter((g) => {
      if (g.productCode && filteredProductCodes.has(g.productCode)) return true;
      if (qFold && foldVi(g.hotelName).includes(qFold)) return true;
      if (state.commitGroupFilter === 'all' && state.commitRegionFilter === 'all' && !qFold) return true;
      return false;
    });
    return matched.length > 0 ? matched : allGroups;
  })();

  if (visibleMilestoneGroups.length > 0 && !visibleMilestoneGroups.some((g) => g.key === state.commitMilestoneSupplierKey)) {
    state.commitMilestoneSupplierKey = visibleMilestoneGroups[0].key;
  }
  const activeMilestoneGroup = visibleMilestoneGroups.find((g) => g.key === state.commitMilestoneSupplierKey)
    || visibleMilestoneGroups[0]
    || null;

  const triggerExport = () => {
    const csv = buildCommit2027CsvExport(filteredRows, activeYear, {
      tab: state.commitSubTab,
      canViewPerformanceAndMilestones: canViewPerfAndMilestones,
      monthlyByProductCode,
      milestoneGroup: activeMilestoneGroup
    });
    if (onExportExcel) {
      onExportExcel({
        csv,
        rows: filteredRows,
        year: activeYear,
        tab: state.commitSubTab,
        milestoneGroup: activeMilestoneGroup
      });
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
        a.download = `Commit_${activeYear}_${state.commitSubTab}_TimesTravel.csv`;
        doc.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => UrlApi.revokeObjectURL(url), 1000);
      }
      onToast(`Đã xuất dữ liệu Commit ${activeYear} (${filteredRows.length} NCC).`, 'success');
    } catch (_) {
      onToast('Không thể tải tệp Excel trên trình duyệt hiện tại.', 'warning');
    }
  };

  const resetVisibleLimit = () => {
    state.commitVisibleLimit = state.commitPageSize === 'all'
      ? PROGRESSIVE_BATCH_SIZE
      : (Number(state.commitPageSize) || 50);
  };

  const buildYearSelect = (curVal, attrVal) => {
    const s = doc.createElement('select');
    s.className = 'tt-c27-v6106-select';
    s.setAttribute('aria-label', 'Chọn năm theo dõi');
    s.setAttribute('data-commit2027-filter', attrVal);
    for (const yr of ['2027', '2026']) {
      const o = doc.createElement('option');
      o.value = yr;
      o.textContent = yr;
      if (String(curVal) === yr) o.selected = true;
      s.appendChild(o);
    }
    return s;
  };

  const buildGroupSelect = (curVal, attrVal) => {
    const s = doc.createElement('select');
    s.className = 'tt-c27-v6106-select';
    s.setAttribute('aria-label', 'Lọc theo nhóm sản phẩm');
    s.setAttribute('data-commit2027-filter', attrVal);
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
      if (curVal === val) o.selected = true;
      s.appendChild(o);
    }
    return s;
  };

  const buildRegionSelect = (curVal, attrVal) => {
    const s = doc.createElement('select');
    s.className = 'tt-c27-v6106-select';
    s.setAttribute('aria-label', 'Lọc theo khu vực');
    s.setAttribute('data-commit2027-filter', attrVal);
    const allOpt = doc.createElement('option');
    allOpt.value = 'all';
    allOpt.textContent = 'Tất cả khu vực';
    s.appendChild(allOpt);
    for (const reg of uniqueRegions) {
      const o = doc.createElement('option');
      o.value = reg;
      o.textContent = reg;
      if (curVal === reg) o.selected = true;
      s.appendChild(o);
    }
    return s;
  };

  // DESKTOP 1-ROW FILTER BAR (M05-01..04)
  const filterDesktop = el(doc, 'div', 'tt-c27-v6106-filters-desktop');
  filterDesktop.setAttribute('data-commit2027-filters', 'desktop');

  const qDesk = doc.createElement('input');
  qDesk.type = 'search';
  qDesk.className = 'tt-c27-v6106-search';
  qDesk.placeholder = 'Tìm khách sạn, mã NCC...';
  qDesk.setAttribute('aria-label', 'Tìm khách sạn, mã NCC');
  qDesk.setAttribute('data-commit2027-filter', 'search');
  qDesk.value = state.commitQuery || '';
  qDesk.addEventListener('input', () => {
    state.commitQuery = qDesk.value;
    state._commitFocusTarget = 'search-desktop';
    state._commitFocusPos = qDesk.selectionStart ?? qDesk.value.length;
    resetVisibleLimit();
    onStateChange();
  });
  filterDesktop.appendChild(qDesk);

  const yearDesk = buildYearSelect(state.commitYear, 'year');
  yearDesk.addEventListener('change', () => {
    state.commitYear = yearDesk.value;
    resetVisibleLimit();
    onRefresh({ forceRefresh: false, year: Number(yearDesk.value) || 2027 });
  });
  filterDesktop.appendChild(yearDesk);

  const groupDesk = buildGroupSelect(state.commitGroupFilter, 'group');
  groupDesk.addEventListener('change', () => {
    state.commitGroupFilter = groupDesk.value;
    resetVisibleLimit();
    onStateChange();
  });
  filterDesktop.appendChild(groupDesk);

  const regionDesk = buildRegionSelect(state.commitRegionFilter, 'region');
  regionDesk.addEventListener('change', () => {
    state.commitRegionFilter = regionDesk.value;
    resetVisibleLimit();
    onStateChange();
  });
  filterDesktop.appendChild(regionDesk);

  const exportDeskBtn = el(doc, 'button', 'tt-c27-v6106-export-btn');
  exportDeskBtn.type = 'button';
  exportDeskBtn.setAttribute('data-commit2027-action', 'export-excel');
  const dlDeskIcon = makeSvgIcon(doc, 'download', 14);
  if (dlDeskIcon) exportDeskBtn.appendChild(dlDeskIcon);
  exportDeskBtn.appendChild(doc.createTextNode('Xuất Excel'));
  exportDeskBtn.addEventListener('click', triggerExport);
  filterDesktop.appendChild(exportDeskBtn);
  panel.appendChild(filterDesktop);

  // MOBILE 1-ROW SEARCH + BỘ LỌC POPOVER (M05-05..07)
  const filterMobile = el(doc, 'div', 'tt-c27-v6106-filters-mobile');
  filterMobile.setAttribute('data-commit2027-filters', 'mobile');
  const mobTop = el(doc, 'div', 'tt-c27-v6106-mob-filter-top');

  const qMob = doc.createElement('input');
  qMob.type = 'search';
  qMob.className = 'tt-c27-v6106-search';
  qMob.placeholder = 'Tìm khách sạn, mã NCC...';
  qMob.setAttribute('aria-label', 'Tìm khách sạn, mã NCC');
  qMob.setAttribute('data-commit2027-filter', 'search-mobile');
  qMob.value = state.commitQuery || '';
  qMob.addEventListener('input', () => {
    state.commitQuery = qMob.value;
    state._commitFocusTarget = 'search-mobile';
    state._commitFocusPos = qMob.selectionStart ?? qMob.value.length;
    resetVisibleLimit();
    onStateChange();
  });
  mobTop.appendChild(qMob);

  const activeFilterCount = (state.commitGroupFilter !== 'all' ? 1 : 0)
    + (state.commitRegionFilter !== 'all' ? 1 : 0)
    + (String(state.commitYear) !== '2027' ? 1 : 0);
  const mobFilterBtn = el(
    doc,
    'button',
    `tt-c27-v6106-mob-filter-btn${activeFilterCount > 0 ? ' has-active' : ''}`,
    activeFilterCount > 0 ? `Bộ lọc (${activeFilterCount})` : 'Bộ lọc'
  );
  mobFilterBtn.type = 'button';
  mobFilterBtn.setAttribute('data-commit2027-action', 'mobile-filter-toggle');
  mobFilterBtn.setAttribute('aria-expanded', state.commitMobileFilterOpen ? 'true' : 'false');
  mobFilterBtn.addEventListener('click', () => {
    state.commitMobileFilterOpen = !state.commitMobileFilterOpen;
    onStateChange();
  });
  mobTop.appendChild(mobFilterBtn);
  filterMobile.appendChild(mobTop);

  if (state.commitMobileFilterOpen) {
    const pop = el(doc, 'div', 'tt-c27-v6106-mob-popover');
    pop.setAttribute('data-commit2027-mobile-filter-popover', 'true');
    const popGrid = el(doc, 'div', 'tt-c27-v6106-mob-popover-grid');

    const yWrap = el(doc, 'label', 'tt-c27-v6106-mob-popover-field');
    yWrap.appendChild(el(doc, 'span', '', 'Năm'));
    const yPop = buildYearSelect(state.commitYear, 'mobile-year');
    yWrap.appendChild(yPop);

    const gWrap = el(doc, 'label', 'tt-c27-v6106-mob-popover-field');
    gWrap.appendChild(el(doc, 'span', '', 'Nhóm'));
    const gPop = buildGroupSelect(state.commitGroupFilter, 'mobile-group');
    gWrap.appendChild(gPop);

    const rWrap = el(doc, 'label', 'tt-c27-v6106-mob-popover-field');
    rWrap.appendChild(el(doc, 'span', '', 'Khu vực'));
    const rPop = buildRegionSelect(state.commitRegionFilter, 'mobile-region');
    rWrap.appendChild(rPop);

    popGrid.append(yWrap, gWrap, rWrap);
    pop.appendChild(popGrid);

    const popActs = el(doc, 'div', 'tt-c27-v6106-mob-popover-acts');
    const resetBtn = el(doc, 'button', 'tt-c27-v6106-export-btn-soft', 'Xóa lọc');
    resetBtn.type = 'button';
    resetBtn.setAttribute('data-commit2027-action', 'mobile-filter-reset');
    resetBtn.addEventListener('click', () => {
      const yearChanged = String(state.commitYear) !== '2027';
      state.commitYear = '2027';
      state.commitGroupFilter = 'all';
      state.commitRegionFilter = 'all';
      state.commitMobileFilterOpen = false;
      resetVisibleLimit();
      if (yearChanged) onRefresh({ forceRefresh: false, year: 2027 });
      else onStateChange();
    });

    const applyBtn = el(doc, 'button', 'tt-c27-v6106-export-btn', 'Áp dụng');
    applyBtn.type = 'button';
    applyBtn.style.height = '34px';
    applyBtn.setAttribute('data-commit2027-action', 'mobile-filter-apply');
    applyBtn.addEventListener('click', () => {
      const prevYear = String(state.commitYear);
      state.commitYear = yPop.value;
      state.commitGroupFilter = gPop.value;
      state.commitRegionFilter = rPop.value;
      state.commitMobileFilterOpen = false;
      resetVisibleLimit();
      if (prevYear !== state.commitYear) {
        onRefresh({ forceRefresh: false, year: Number(state.commitYear) || 2027 });
      } else {
        onStateChange();
      }
    });

    popActs.append(resetBtn, applyBtn);
    pop.appendChild(popActs);
    filterMobile.appendChild(pop);
  }
  panel.appendChild(filterMobile);

  // ==================== PAGINATION SLICE ====================
  const pageCap = state.commitPageSize === 'all'
    ? Math.max(PROGRESSIVE_BATCH_SIZE, Number(state.commitVisibleLimit) || PROGRESSIVE_BATCH_SIZE)
    : (Number(state.commitPageSize) || 50);
  const pagedRows = filteredRows.slice(0, pageCap);
  const remainingRowCount = Math.max(0, filteredRows.length - pagedRows.length);

  const buildPageSizeSelect = (modeTag) => {
    const sel = doc.createElement('select');
    sel.className = 'tt-c27-v6106-pagesize-sel';
    sel.setAttribute('aria-label', 'Số dòng hiển thị');
    sel.setAttribute('data-commit2027-page-size', modeTag);
    const optsDef = modeTag === 'mobile'
      ? [['10', '10 dòng'], ['50', '50 dòng'], ['all', 'Tất cả']]
      : [['10', 'Hiển thị 10'], ['50', 'Hiển thị 50'], ['all', 'Hiển thị Tất cả']];
    for (const [val, lbl] of optsDef) {
      const o = doc.createElement('option');
      o.value = val;
      o.textContent = lbl;
      if (String(state.commitPageSize) === val) o.selected = true;
      sel.appendChild(o);
    }
    sel.addEventListener('change', () => {
      state.commitPageSize = sel.value;
      resetVisibleLimit();
      onStateChange();
    });
    return sel;
  };

  const openDetailModal = (row, { tab = 'volume', monthFilter = '', openMapper = false } = {}) => {
    state.commitDetailProductCode = String(row?.productCode || getRowShortCode(row) || getRowDisplayName(row));
    state.commitDetailTab = (tab === 'milestones' && !canViewPerfAndMilestones) ? 'volume' : tab;
    state.commitDetailMonthFilter = monthFilter || '';
    state.commitDetailMapOpen = Boolean(openMapper && canMapProduct && isRowUnmapped(row));
    state.commitDetailMapQuery = '';
    state.commitDetailMapSelectedCode = '';
    onStateChange();
  };

  // ==================== TAB 1: TỔNG HỢP ====================
  if (state.commitSubTab === 'summary') {
    // Desktop Meta Strip (M05-01)
    const metaDesk = el(doc, 'div', 'tt-c27-v6106-meta-desktop');
    metaDesk.appendChild(el(doc, 'span', 'tt-c27-v6106-meta-count', `${filteredRows.length} nhà cung cấp`));
    const metaDeskRight = el(doc, 'div', 'tt-c27-v6106-meta-right');
    metaDeskRight.appendChild(el(doc, 'span', 'tt-c27-v6106-meta-note', '— : chưa đủ số liệu · Chi tiết tách Sheet/Web'));
    metaDeskRight.appendChild(buildPageSizeSelect('desktop'));
    metaDesk.appendChild(metaDeskRight);
    panel.appendChild(metaDesk);

    // Mobile Meta Strip (M05-05): "<N> NCC | 10 dòng v | Xuất Excel"
    const metaMob = el(doc, 'div', 'tt-c27-v6106-meta-mobile');
    metaMob.setAttribute('data-commit2027-meta-mobile', 'true');
    metaMob.appendChild(el(doc, 'span', 'tt-c27-v6106-meta-count', `${filteredRows.length} NCC`));
    const metaMobRight = el(doc, 'div', 'tt-c27-v6106-meta-mobile-right');
    metaMobRight.appendChild(buildPageSizeSelect('mobile'));
    const exportMobBtn = el(doc, 'button', 'tt-c27-v6106-export-btn-soft');
    exportMobBtn.type = 'button';
    exportMobBtn.setAttribute('data-commit2027-action', 'export-excel-mobile');
    const dlMobIcon = makeSvgIcon(doc, 'download', 13);
    if (dlMobIcon) exportMobBtn.appendChild(dlMobIcon);
    exportMobBtn.appendChild(doc.createTextNode('Xuất Excel'));
    exportMobBtn.addEventListener('click', triggerExport);
    metaMobRight.appendChild(exportMobBtn);
    metaMob.appendChild(metaMobRight);
    panel.appendChild(metaMob);

    if (filteredRows.length === 0) {
      const emptyBox = el(doc, 'div', 'tt-ol-state-box');
      emptyBox.appendChild(el(doc, 'div', '', '0 cơ sở phù hợp với bộ lọc hiện tại.'));
      panel.appendChild(emptyBox);
    } else {
      // DESKTOP 12-COL COMPACT TABLE (M05-01 — 0 inline dropdowns/Ghép mã buttons!)
      const dWrap = el(doc, 'div', 'tt-c27-v6106-desktop-wrap');
      const dTbl = el(doc, 'table', 'tt-c27-v6106-table');
      dTbl.setAttribute('data-commit2027-desktop-table', 'true');
      dTbl.setAttribute('data-commit2027-mapped-table', 'true');

      const dThead = doc.createElement('thead');
      const dHr = doc.createElement('tr');
      const deskCols = [
        { lbl: 'Khách sạn / NCC', cls: 'is-sticky-col' },
        { lbl: 'Commit / Mua', cls: 'is-num' },
        { lbl: 'Đã bán', cls: 'is-num' },
        { lbl: 'Còn lại', cls: 'is-num' },
        { lbl: '% đạt', cls: 'is-num' },
        { lbl: 'Quý I', cls: 'is-num' },
        { lbl: 'Quý II', cls: 'is-num' },
        { lbl: 'Quý III', cls: 'is-num' },
        { lbl: 'Quý IV', cls: 'is-num' },
        { lbl: 'Tình trạng', cls: 'is-center' },
        { lbl: 'Đ.vị', cls: 'is-center' },
        { lbl: 'Chi tiết', cls: 'is-center' }
      ];
      for (const c of deskCols) {
        const th = el(doc, 'th', c.cls, c.lbl);
        th.scope = 'col';
        dHr.appendChild(th);
      }
      dThead.appendChild(dHr);
      dTbl.appendChild(dThead);

      const dTbody = doc.createElement('tbody');
      for (const row of pagedRows) {
        const isTopAcc = row.category === 'top_acc';
        const unmapped = isRowUnmapped(row);
        const uShort = getCommit2027UnitShort(row);
        const tr = doc.createElement('tr');
        tr.setAttribute('data-commit2027-row', row.productCode || '');
        if (unmapped) tr.setAttribute('data-commit2027-unmapped-row', row.productCode || '');

        // Col 1: Khách sạn / NCC (sticky left)
        const tdName = el(doc, 'td', 'is-sticky-col');
        tdName.appendChild(el(doc, 'div', 'tt-c27-v6106-hotel-name', getRowDisplayName(row)));
        const subParts = [row.categoryLabel || 'Commit'];
        const sc = getRowShortCode(row);
        if (sc) subParts.push(sc);
        tdName.appendChild(el(doc, 'div', 'tt-c27-v6106-hotel-sub', subParts.join(' · ')));
        tr.appendChild(tdName);

        // Col 2: Commit / Mua
        const commitVal = isTopAcc ? null : convertCommit2027RevenueToMillionOnce(row.commitDisplay ?? row.commitAmount, { unitShort: uShort });
        tr.appendChild(el(doc, 'td', `is-num${isFiniteNum(commitVal) ? ' tt-c27-v6106-num-bold' : ' tt-c27-v6106-dash'}`, fmtValueByUnit(commitVal, uShort, 2)));

        // Col 3: Đã bán
        const sheetSoldVal = convertCommit2027RevenueToMillionOnce(row.sheetSold ?? row.soldAmount, { unitShort: uShort });
        const webSoldVal = unmapped ? null : convertCommit2027RevenueToMillionOnce(row.webSold, { unitShort: uShort });
        const primarySold = isFiniteNum(sheetSoldVal) ? sheetSoldVal : webSoldVal;
        tr.appendChild(el(doc, 'td', `is-num${isFiniteNum(primarySold) ? ' tt-c27-v6106-sold-green' : ' tt-c27-v6106-dash'}`, fmtValueByUnit(primarySold, uShort, 2)));

        // Col 4: Còn lại
        const remVal = isTopAcc ? null : convertCommit2027RevenueToMillionOnce(row.remainingDisplay ?? row.remainingAmount, { unitShort: uShort });
        tr.appendChild(el(doc, 'td', `is-num${isFiniteNum(remVal) ? ' tt-c27-v6106-num-bold' : ' tt-c27-v6106-dash'}`, fmtValueByUnit(remVal, uShort, 2)));

        // Col 5: % đạt (hidden/dash for Top ACC or Sales!)
        const pctVal = (isTopAcc || !canViewPerfAndMilestones) ? null : row.percentAchieved;
        tr.appendChild(el(doc, 'td', `is-num${isFiniteNum(pctVal) ? ' tt-c27-v6106-num-bold' : ' tt-c27-v6106-dash'}`, fmtPct(pctVal)));

        // Cols 6..9: Quý I..IV
        const q = row.quarterly || {};
        for (const qk of ['Q1', 'Q2', 'Q3', 'Q4']) {
          const qv = convertCommit2027RevenueToMillionOnce(q[qk], { unitShort: uShort });
          tr.appendChild(el(doc, 'td', `is-num${isFiniteNum(qv) ? '' : ' tt-c27-v6106-dash'}`, fmtValueByUnit(qv, uShort, 2)));
        }

        // Col 10: Tình trạng ("Chờ ghép mã" clean clickable label if unmapped — NO select/button clutter!)
        const tdStatus = el(doc, 'td', 'is-center');
        const stMeta = getStatusPillMeta(row);
        if (stMeta.isUnmapped) {
          const mapLink = el(doc, 'button', 'tt-c27-v6106-map-link', 'Chờ ghép mã');
          mapLink.type = 'button';
          mapLink.setAttribute('data-commit2027-mapping-warning', 'true');
          mapLink.addEventListener('click', () => openDetailModal(row, { tab: 'volume', openMapper: canMapProduct }));
          tdStatus.appendChild(mapLink);
        } else {
          tdStatus.appendChild(el(doc, 'span', `tt-c27-v6106-status-pill ${stMeta.cls}`, stMeta.label));
        }
        tr.appendChild(tdStatus);

        // Col 11: Đ.vị
        const tdUnit = el(doc, 'td', 'is-center', uShort);
        tdUnit.setAttribute('data-commit2027-unit', uShort);
        tr.appendChild(tdUnit);

        // Col 12: Chi tiết ("Xem chi tiết >")
        const tdAct = el(doc, 'td', 'is-center');
        const detBtn = el(doc, 'button', 'tt-c27-v6106-detail-link', 'Xem chi tiết >');
        detBtn.type = 'button';
        detBtn.setAttribute('data-commit2027-action', 'view-detail');
        detBtn.setAttribute('data-commit2027-product', row.productCode || '');
        detBtn.addEventListener('click', () => openDetailModal(row, { tab: 'volume' }));
        tdAct.appendChild(detBtn);
        tr.appendChild(tdAct);

        dTbody.appendChild(tr);
      }
      dTbl.appendChild(dTbody);
      dWrap.appendChild(dTbl);
      panel.appendChild(dWrap);

      // MOBILE COMPACT CARDS LIST (M05-05: >= 5 cards visible on iPhone)
      const mList = el(doc, 'div', 'tt-c27-v6106-mobile-list');
      mList.setAttribute('data-commit2027-mobile-list', 'true');
      for (const row of pagedRows) {
        const isTopAcc = row.category === 'top_acc';
        const unmapped = isRowUnmapped(row);
        const uShort = getCommit2027UnitShort(row);
        const card = el(doc, 'article', 'tt-c27-v6106-mob-card');
        card.setAttribute('data-commit2027-mobile-card', row.productCode || '');

        const top = el(doc, 'div', 'tt-c27-v6106-mob-card-top');
        const tLeft = el(doc, 'div');
        tLeft.appendChild(el(doc, 'div', 'tt-c27-v6106-mob-card-title', getRowDisplayName(row)));
        const subParts = [row.categoryLabel || 'Commit'];
        const sc = getRowShortCode(row);
        if (sc) subParts.push(sc);
        subParts.push(uShort);
        tLeft.appendChild(el(doc, 'div', 'tt-c27-v6106-mob-card-sub', subParts.join(' · ')));
        top.appendChild(tLeft);

        const stMeta = getStatusPillMeta(row);
        if (stMeta.isUnmapped) {
          const ml = el(doc, 'button', 'tt-c27-v6106-map-link', 'Chờ ghép mã >');
          ml.type = 'button';
          ml.setAttribute('data-commit2027-mapping-warning-mobile', 'true');
          ml.addEventListener('click', (ev) => {
            ev.stopPropagation();
            openDetailModal(row, { tab: 'volume', openMapper: canMapProduct });
          });
          top.appendChild(ml);
        } else {
          top.appendChild(el(doc, 'span', `tt-c27-v6106-status-pill ${stMeta.cls}`, stMeta.label));
        }
        card.appendChild(top);

        const metrics = el(doc, 'div', 'tt-c27-v6106-mob-card-metrics');
        const commitVal = isTopAcc ? null : convertCommit2027RevenueToMillionOnce(row.commitDisplay ?? row.commitAmount, { unitShort: uShort });
        const sheetSoldVal = convertCommit2027RevenueToMillionOnce(row.sheetSold ?? row.soldAmount, { unitShort: uShort });
        const webSoldVal = unmapped ? null : convertCommit2027RevenueToMillionOnce(row.webSold, { unitShort: uShort });
        const primarySold = isFiniteNum(sheetSoldVal) ? sheetSoldVal : webSoldVal;
        const remVal = isTopAcc ? null : convertCommit2027RevenueToMillionOnce(row.remainingDisplay ?? row.remainingAmount, { unitShort: uShort });

        const addMobMetric = (lbl, valText, isGreen = false) => {
          const m = el(doc, 'div', 'tt-c27-v6106-mob-metric');
          m.appendChild(el(doc, 'span', 'tt-c27-v6106-mob-metric-lbl', lbl));
          m.appendChild(el(doc, 'span', `tt-c27-v6106-mob-metric-val${isGreen ? ' is-green' : ''}`, valText));
          metrics.appendChild(m);
        };
        addMobMetric('Commit / Mua', fmtValueByUnit(commitVal, uShort, 2));
        addMobMetric('Đã bán', fmtValueByUnit(primarySold, uShort, 2), isFiniteNum(primarySold));
        addMobMetric('Còn lại', fmtValueByUnit(remVal, uShort, 2));

        const detMobBtn = el(doc, 'button', 'tt-c27-v6106-detail-link', 'Chi tiết >');
        detMobBtn.type = 'button';
        detMobBtn.setAttribute('data-commit2027-action', 'view-detail-mobile');
        detMobBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          openDetailModal(row, { tab: 'volume' });
        });
        metrics.appendChild(detMobBtn);
        card.appendChild(metrics);

        card.addEventListener('click', () => openDetailModal(row, { tab: 'volume' }));
        mList.appendChild(card);
      }
      panel.appendChild(mList);

      if (state.commitPageSize === 'all' && remainingRowCount > 0) {
        const lmWrap = el(doc, 'div', 'tt-c27-v6106-load-more-wrap');
        const nextCount = Math.min(remainingRowCount, PROGRESSIVE_BATCH_SIZE);
        const lmBtn = el(doc, 'button', 'tt-c27-v6106-export-btn-soft', `Tải thêm ${nextCount} NCC (còn ${remainingRowCount})`);
        lmBtn.type = 'button';
        lmBtn.setAttribute('data-commit2027-action', 'load-more');
        lmBtn.addEventListener('click', () => {
          state.commitVisibleLimit = pageCap + PROGRESSIVE_BATCH_SIZE;
          onStateChange();
        });
        lmWrap.appendChild(lmBtn);
        panel.appendChild(lmWrap);
      }
    }
  } else if (state.commitSubTab === 'monthly') {
    // ==================== TAB 2: THEO THÁNG (M05-02 Desktop & M05-06 Mobile) ====================
    // Desktop Meta Header (M05-02)
    const mHeadDesk = el(doc, 'div', 'tt-c27-v6106-meta-desktop');
    mHeadDesk.appendChild(el(doc, 'span', 'tt-c27-v6106-meta-count', 'Sản lượng theo tháng lưu trú'));
    const mHeadRight = el(doc, 'div', 'tt-c27-v6106-meta-right');
    mHeadRight.appendChild(el(doc, 'span', 'tt-c27-v6106-meta-note', 'Đêm và VC: số lượng · Doanh thu: trđ'));
    mHeadRight.appendChild(buildPageSizeSelect('desktop'));
    mHeadDesk.appendChild(mHeadRight);
    panel.appendChild(mHeadDesk);

    if (filteredRows.length === 0) {
      const emptyBox = el(doc, 'div', 'tt-ol-state-box');
      emptyBox.appendChild(el(doc, 'div', '', '0 cơ sở phù hợp với bộ lọc hiện tại.'));
      panel.appendChild(emptyBox);
    } else {
      // DESKTOP MONTHLY TABLE (15 cols: NCC | Đ.vị | Tổng | T1..T12 — single-pass trđ conversion!)
      const mWrap = el(doc, 'div', 'tt-c27-v6106-desktop-wrap');
      const mTbl = el(doc, 'table', 'tt-c27-v6106-table');
      mTbl.setAttribute('data-commit2027-monthly-table', 'true');
      const mThead = doc.createElement('thead');
      const mHr = doc.createElement('tr');
      const mCols = [
        { lbl: 'Khách sạn / NCC', cls: 'is-sticky-col' },
        { lbl: 'Đ.vị', cls: 'is-center' },
        { lbl: 'Tổng', cls: 'is-num' }
      ];
      for (let m = 1; m <= 12; m += 1) mCols.push({ lbl: `T${m}`, cls: 'is-num' });
      for (const c of mCols) {
        const th = el(doc, 'th', c.cls, c.lbl);
        th.scope = 'col';
        mHr.appendChild(th);
      }
      mThead.appendChild(mHr);
      mTbl.appendChild(mThead);

      const mTbody = doc.createElement('tbody');
      for (const row of pagedRows) {
        const unmapped = isRowUnmapped(row);
        const norm = normalizeRowMonthlySeries(row, monthlyByProductCode);
        const uShort = norm.unitShort;

        // Sheet source row
        const trSheet = doc.createElement('tr');
        trSheet.setAttribute('data-commit2027-monthly-row', row.productCode || '');
        trSheet.setAttribute('data-commit2027-monthly-source', 'sheet');
        const tdN = el(doc, 'td', 'is-sticky-col');
        const nameBtn = el(doc, 'button', 'tt-c27-v6106-detail-link', getRowDisplayName(row));
        nameBtn.type = 'button';
        nameBtn.style.color = '#0F3D32';
        nameBtn.addEventListener('click', () => openDetailModal(row, { tab: 'volume' }));
        tdN.appendChild(nameBtn);
        tdN.appendChild(el(doc, 'div', 'tt-c27-v6106-hotel-sub', unmapped ? 'Sheet · chưa ghép Web' : 'Sheet · nguồn Commit'));
        trSheet.appendChild(tdN);

        trSheet.appendChild(el(doc, 'td', 'is-center', uShort));
        trSheet.appendChild(el(
          doc,
          'td',
          `is-num${isFiniteNum(norm.sheetTotalDisplay) ? ' tt-c27-v6106-sold-green' : ' tt-c27-v6106-dash'}`,
          fmtValueByUnit(norm.sheetTotalDisplay, uShort, 2)
        ));
        for (let m = 1; m <= 12; m += 1) {
          const mk = `T${m}`;
          const val = norm.sheetDisplayByMonth[mk];
          const tdM = el(doc, 'td', `is-num${isFiniteNum(val) ? '' : ' tt-c27-v6106-dash'}`, fmtValueByUnit(val, uShort, 2));
          tdM.setAttribute('data-commit2027-month-cell', `${row.productCode || ''}:${mk}`);
          if (isFiniteNum(val)) {
            tdM.style.cursor = 'pointer';
            tdM.addEventListener('click', () => openDetailModal(row, { tab: 'orders', monthFilter: mk }));
          }
          trSheet.appendChild(tdM);
        }
        mTbody.appendChild(trSheet);

        // Separate Web source row when mapped (NEVER summed together with Sheet!)
        if (!unmapped) {
          const trWeb = el(doc, 'tr', 'is-web-subrow');
          trWeb.setAttribute('data-commit2027-monthly-row', row.productCode || '');
          trWeb.setAttribute('data-commit2027-monthly-source', 'web');
          const tdWN = el(doc, 'td', 'is-sticky-col');
          tdWN.appendChild(el(doc, 'div', 'tt-c27-v6106-hotel-sub', `Web (${getRowShortCode(row)}) · đối chiếu`));
          trWeb.appendChild(tdWN);
          trWeb.appendChild(el(doc, 'td', 'is-center', uShort));
          trWeb.appendChild(el(
            doc,
            'td',
            `is-num${isFiniteNum(norm.webTotalDisplay) ? ' tt-c27-v6106-num-bold' : ' tt-c27-v6106-dash'}`,
            fmtValueByUnit(norm.webTotalDisplay, uShort, 2)
          ));
          for (let m = 1; m <= 12; m += 1) {
            const mk = `T${m}`;
            const wv = norm.webDisplayByMonth[mk];
            const showW = isFiniteNum(wv) && Number(wv) > 0;
            const tdWM = el(doc, 'td', `is-num${showW ? '' : ' tt-c27-v6106-dash'}`, showW ? fmtValueByUnit(wv, uShort, 2) : '—');
            if (showW) {
              tdWM.style.cursor = 'pointer';
              tdWM.addEventListener('click', () => openDetailModal(row, { tab: 'orders', monthFilter: mk }));
            }
            trWeb.appendChild(tdWM);
          }
          mTbody.appendChild(trWeb);
        }
      }
      mTbl.appendChild(mTbody);
      mWrap.appendChild(mTbl);
      panel.appendChild(mWrap);

      // MOBILE SINGLE-MONTH SELECTOR T1..T12 (M05-06 — ZERO 12-col horizontal scroll!)
      const mMobWrap = el(doc, 'div', 'tt-c27-v6106-mobile-list');
      mMobWrap.setAttribute('data-commit2027-monthly-mobile', 'true');

      const selMonthNum = Math.max(1, Math.min(12, Number(String(state.commitSelectedMonth || 'T1').replace(/\D/g, '')) || 1));
      const selMonthKey = `T${selMonthNum}`;
      const selMonthLabel = `Tháng ${String(selMonthNum).padStart(2, '0')}/${activeYear}`;

      const monthBar = el(doc, 'div', 'tt-c27-v6106-mob-month-bar');
      monthBar.appendChild(el(doc, 'span', 'tt-c27-v6106-meta-count', selMonthLabel));
      const monthSel = doc.createElement('select');
      monthSel.className = 'tt-c27-v6106-select';
      monthSel.style.height = '34px';
      monthSel.setAttribute('aria-label', 'Chọn tháng lưu trú');
      monthSel.setAttribute('data-commit2027-month-select', 'true');
      for (let m = 1; m <= 12; m += 1) {
        const o = doc.createElement('option');
        o.value = `T${m}`;
        o.textContent = `Tháng ${String(m).padStart(2, '0')}`;
        if (selMonthKey === `T${m}`) o.selected = true;
        monthSel.appendChild(o);
      }
      monthSel.addEventListener('change', () => {
        state.commitSelectedMonth = monthSel.value;
        onStateChange();
      });
      monthBar.appendChild(monthSel);
      mMobWrap.appendChild(monthBar);

      for (const row of pagedRows) {
        const unmapped = isRowUnmapped(row);
        const norm = normalizeRowMonthlySeries(row, monthlyByProductCode);
        const uShort = norm.unitShort;
        const mVal = norm.sheetDisplayByMonth[selMonthKey];
        const wVal = norm.webDisplayByMonth[selMonthKey];

        const card = el(doc, 'article', 'tt-c27-v6106-mob-card');
        card.setAttribute('data-commit2027-monthly-mobile-card', row.productCode || '');

        const top = el(doc, 'div', 'tt-c27-v6106-mob-card-top');
        const tLeft = el(doc, 'div');
        tLeft.appendChild(el(doc, 'div', 'tt-c27-v6106-mob-card-title', getRowDisplayName(row)));
        const srcText = unmapped
          ? `Sheet · ${uShort}`
          : `Sheet · ${uShort} · Web: ${isFiniteNum(wVal) ? fmtValueByUnit(wVal, uShort, 2) : '—'}`;
        tLeft.appendChild(el(doc, 'div', 'tt-c27-v6106-mob-card-sub', srcText));
        top.appendChild(tLeft);

        const rightValText = isFiniteNum(mVal) ? `${fmtValueByUnit(mVal, uShort, 2)} ${uShort}` : '—';
        top.appendChild(el(doc, 'div', 'tt-c27-v6106-mob-month-val', rightValText));
        card.appendChild(top);

        const foot = el(doc, 'div', 'tt-c27-v6106-mob-card-foot');
        foot.appendChild(el(doc, 'span', '', `Cả năm: ${fmtValueByUnit(norm.sheetTotalDisplay, uShort, 2)}`));
        const detLink = el(doc, 'button', 'tt-c27-v6106-detail-link', 'Chi tiết >');
        detLink.type = 'button';
        detLink.addEventListener('click', (ev) => {
          ev.stopPropagation();
          openDetailModal(row, { tab: 'volume', monthFilter: selMonthKey });
        });
        foot.appendChild(detLink);
        card.appendChild(foot);

        card.addEventListener('click', () => openDetailModal(row, { tab: 'volume', monthFilter: selMonthKey }));
        mMobWrap.appendChild(card);
      }
      panel.appendChild(mMobWrap);
    }
  } else if (state.commitSubTab === 'milestones' && canViewPerfAndMilestones) {
    // ==================== TAB 3: MỐC CHỈ TIÊU (M05-03, M05-04, M05-07) ====================
    if (visibleMilestoneGroups.length === 0 || !activeMilestoneGroup) {
      const box = el(doc, 'div', 'tt-ol-state-box');
      box.appendChild(el(doc, 'div', '', 'Chưa có dữ liệu Mốc chỉ tiêu trong bảng Theo dõi Commit 2027.'));
      panel.appendChild(box);
    } else {
      const msBar = el(doc, 'div', 'tt-c27-v6106-ms-bar');
      msBar.setAttribute('data-commit2027-milestone-bar', 'true');

      const msSel = doc.createElement('select');
      msSel.className = 'tt-c27-v6106-ms-select';
      msSel.setAttribute('aria-label', 'Chọn nhà cung cấp xem mốc chỉ tiêu');
      msSel.setAttribute('data-commit2027-milestone-supplier', 'true');
      for (const g of visibleMilestoneGroups) {
        const o = doc.createElement('option');
        o.value = g.key;
        o.textContent = g.hotelName;
        if (g.key === activeMilestoneGroup.key) o.selected = true;
        msSel.appendChild(o);
      }
      msSel.addEventListener('change', () => {
        state.commitMilestoneSupplierKey = msSel.value;
        state.commitContractRulesOpen = false;
        onStateChange();
      });
      msBar.appendChild(msSel);

      const rulesDeskBtn = el(doc, 'button', 'tt-c27-v6106-detail-link tt-c27-v6106-ms-rules-desk-btn', 'Xem quy tắc hợp đồng >');
      rulesDeskBtn.type = 'button';
      rulesDeskBtn.setAttribute('data-commit2027-action', 'open-contract-rules');
      rulesDeskBtn.addEventListener('click', () => {
        state.commitContractRulesOpen = true;
        onStateChange();
      });
      msBar.appendChild(rulesDeskBtn);
      panel.appendChild(msBar);

      // Render Desktop Table & Mobile Cards using the exact schema for activeMilestoneGroup
      const { desktopWrap, mobileWrap, unitFoot } = renderMilestoneGroupContent(doc, activeMilestoneGroup);
      panel.appendChild(desktopWrap);
      panel.appendChild(mobileWrap);
      if (unitFoot) panel.appendChild(unitFoot);

      // Mobile full-width "Quy tắc hợp đồng >" button (M05-07)
      const rulesMobBtn = el(doc, 'button', 'tt-c27-v6106-ms-rules-mob-btn', 'Quy tắc hợp đồng >');
      rulesMobBtn.type = 'button';
      rulesMobBtn.setAttribute('data-commit2027-action', 'open-contract-rules-mobile');
      rulesMobBtn.addEventListener('click', () => {
        state.commitContractRulesOpen = true;
        onStateChange();
      });
      panel.appendChild(rulesMobBtn);
    }
  }

  // [10.2] Least-Privilege Per-File Permissions & Quỹ Ôm Pilot Isolation (collapsed so main screen stays uncluttered!)
  if (board?.filePermissions && Array.isArray(board.filePermissions.files)) {
    const techDet = doc.createElement('details');
    techDet.className = 'tt-c27-v6106-tech-details';
    techDet.appendChild(el(doc, 'summary', '', 'Nguồn đồng bộ & Quyền đọc Service Account'));
    const pStrip = el(doc, 'div', 'tt-c27-v6106-perm-strip');
    pStrip.setAttribute('data-commit2027-permissions-strip', 'true');
    for (const f of board.filePermissions.files) {
      const tagText = f.pilotIsolated
        ? `${f.fileName}: Pilot cô lập (không ghi đè file gốc)`
        : `${f.fileName}: ${f.accessLevel === 'READ_ONLY' ? 'Chỉ đọc' : 'Ghi có giới hạn J:M'}`;
      pStrip.appendChild(el(doc, 'span', 'tt-c27-v6106-perm-pill', tagText));
    }
    techDet.appendChild(pStrip);
    panel.appendChild(techDet);
  }

  // ==================== CONTRACT RULES MODAL ====================
  if (state.commitContractRulesOpen && activeMilestoneGroup && canViewPerfAndMilestones) {
    renderContractRulesModal(doc, panel, activeMilestoneGroup, () => {
      state.commitContractRulesOpen = false;
      onStateChange();
    });
  }

  // ==================== NCC DETAIL MODAL (M05-08) ====================
  if (state.commitDetailProductCode) {
    const detailRow = allRows.find((r) => (
      String(r.productCode || '') === state.commitDetailProductCode
      || getRowShortCode(r) === state.commitDetailProductCode
      || getRowDisplayName(r) === state.commitDetailProductCode
    ));
    if (detailRow) {
      const detailMsGroup = classifiedMilestones.groups.find((g) => (
        (detailRow.productCode && g.productCode === String(detailRow.productCode).trim().toUpperCase())
        || foldVi(g.hotelName) === foldVi(getRowDisplayName(detailRow))
      )) || null;
      renderSupplierDetailModal(doc, panel, {
        row: detailRow,
        year: activeYear,
        state,
        suppliers,
        canViewPerfAndMilestones,
        canMapProduct,
        monthlyByProductCode,
        milestoneGroup: detailMsGroup,
        onMapProduct,
        onToast,
        onStateChange,
        onClose: () => {
          state.commitDetailProductCode = '';
          state.commitDetailMonthFilter = '';
          state.commitDetailMapOpen = false;
          state.commitDetailMapQuery = '';
          state.commitDetailMapSelectedCode = '';
          onStateChange();
        }
      });
    } else {
      state.commitDetailProductCode = '';
    }
  }

  // Restore focus cleanly if user was typing in search input
  if (state._commitFocusTarget) {
    const targetKey = state._commitFocusTarget;
    const pos = state._commitFocusPos;
    state._commitFocusTarget = '';
    const selectorMap = {
      'search-desktop': '[data-commit2027-filter="search"]',
      'search-mobile': '[data-commit2027-filter="search-mobile"]',
      'map-search': '[data-commit2027-map-search="true"]'
    };
    const sel = selectorMap[targetKey];
    const inp = sel ? panel.querySelector(sel) : null;
    if (inp && typeof inp.focus === 'function') {
      try {
        inp.focus();
        if (typeof inp.setSelectionRange === 'function' && Number.isFinite(pos)) {
          inp.setSelectionRange(pos, pos);
        }
      } catch (_) {}
    }
  }
}

function renderMilestoneGroupContent(doc, group) {
  const desktopWrap = el(doc, 'div', 'tt-c27-v6106-desktop-wrap');
  const mobileWrap = el(doc, 'div', 'tt-c27-v6106-mobile-list');
  mobileWrap.setAttribute('data-commit2027-milestones-mobile', 'true');
  mobileWrap.setAttribute('data-commit2027-milestone-schema', group.schema);

  const tbl = el(doc, 'table', 'tt-c27-v6106-table');
  tbl.setAttribute('data-commit2027-milestones-table', 'true');
  tbl.setAttribute('data-commit2027-milestone-schema', group.schema);
  const thead = doc.createElement('thead');
  const hr = doc.createElement('tr');
  const tbody = doc.createElement('tbody');

  if (group.schema === 'nights') {
    const cols = [
      { lbl: 'Kỳ / Mốc', cls: 'is-sticky-col' },
      { lbl: 'Mục tiêu', cls: 'is-num' },
      { lbl: 'Tối thiểu', cls: 'is-num' },
      { lbl: 'Đã bán', cls: 'is-num' },
      { lbl: 'Còn/KH', cls: 'is-num' },
      { lbl: 'Còn tối thiểu', cls: 'is-num' },
      { lbl: 'Đơn vị', cls: 'is-center' }
    ];
    for (const c of cols) {
      const th = el(doc, 'th', c.cls, c.lbl);
      th.scope = 'col';
      hr.appendChild(th);
    }
    thead.appendChild(hr);

    for (const mr of group.numericRows) {
      const tr = el(doc, 'tr', mr.isHighlight ? 'is-highlight' : '');
      tr.setAttribute('data-commit2027-milestone-row', mr.period);
      tr.appendChild(el(doc, 'td', 'is-sticky-col tt-c27-v6106-hotel-name', mr.period));
      tr.appendChild(el(doc, 'td', 'is-num', fmtIntVi(mr.target)));
      tr.appendChild(el(doc, 'td', 'is-num', fmtIntVi(mr.minTarget)));
      tr.appendChild(el(doc, 'td', `is-num${isFiniteNum(mr.sold) ? ' tt-c27-v6106-sold-green' : ' tt-c27-v6106-dash'}`, fmtIntVi(mr.sold)));
      tr.appendChild(el(doc, 'td', `is-num${isFiniteNum(mr.remainingPlan) ? ' tt-c27-v6106-gap-amber' : ' tt-c27-v6106-dash'}`, fmtIntVi(mr.remainingPlan)));
      tr.appendChild(el(doc, 'td', `is-num${isFiniteNum(mr.remainingMin) ? ' tt-c27-v6106-gap-amber' : ' tt-c27-v6106-dash'}`, fmtIntVi(mr.remainingMin)));
      tr.appendChild(el(doc, 'td', 'is-center', mr.unitDisplay));
      tbody.appendChild(tr);

      // Mobile card (M05-07)
      const card = el(doc, 'article', `tt-c27-v6106-mob-card${mr.isHighlight ? ' is-highlight' : ''}`);
      card.style.cursor = 'default';
      const top = el(doc, 'div', 'tt-c27-v6106-mob-card-top');
      top.appendChild(el(doc, 'div', 'tt-c27-v6106-mob-card-title', mr.period));
      top.appendChild(el(doc, 'div', 'tt-c27-v6106-sold-green', `Đã bán ${fmtIntVi(mr.sold)}`));
      card.appendChild(top);
      card.appendChild(el(doc, 'div', 'tt-c27-v6106-mob-card-sub', `Mục tiêu ${fmtIntVi(mr.target)} · Tối thiểu ${fmtIntVi(mr.minTarget)}`));
      card.appendChild(el(doc, 'div', 'tt-c27-v6106-gap-amber', `Còn theo KH ${fmtIntVi(mr.remainingPlan)} · Còn tối thiểu ${fmtIntVi(mr.remainingMin)}`));
      mobileWrap.appendChild(card);
    }

    tbl.append(thead, tbody);
    desktopWrap.appendChild(tbl);
    return { desktopWrap, mobileWrap, unitFoot: null };
  }

  // Revenue schema (M05-04 Marriott / KOI: 8 cols in trđ)
  const cols = [
    { lbl: 'Kỳ / Mốc', cls: 'is-sticky-col' },
    { lbl: 'Mục tiêu gốc', cls: 'is-num' },
    { lbl: 'Dồn thiếu', cls: 'is-num' },
    { lbl: 'Mục tiêu hiệu lực', cls: 'is-num' },
    { lbl: 'Đã bán', cls: 'is-num' },
    { lbl: 'Chênh dự kiến', cls: 'is-num' },
    { lbl: 'KS đối soát', cls: 'is-num' },
    { lbl: 'Chênh sau ĐS', cls: 'is-num' }
  ];
  for (const c of cols) {
    const th = el(doc, 'th', c.cls, c.lbl);
    th.scope = 'col';
    hr.appendChild(th);
  }
  thead.appendChild(hr);

  for (const mr of group.numericRows) {
    const tr = el(doc, 'tr', mr.isHighlight ? 'is-highlight' : '');
    tr.setAttribute('data-commit2027-milestone-row', mr.period);
    tr.appendChild(el(doc, 'td', 'is-sticky-col tt-c27-v6106-hotel-name', mr.period));
    tr.appendChild(el(doc, 'td', 'is-num', fmtTrdVi(mr.baseTarget, 2)));
    tr.appendChild(el(doc, 'td', 'is-num', fmtTrdVi(mr.carryShortfall, 2)));
    tr.appendChild(el(doc, 'td', `is-num${isFiniteNum(mr.effectiveTarget) ? ' tt-c27-v6106-num-bold' : ' tt-c27-v6106-dash'}`, fmtTrdVi(mr.effectiveTarget, 2)));
    tr.appendChild(el(doc, 'td', `is-num${isFiniteNum(mr.sold) ? ' tt-c27-v6106-sold-green' : ' tt-c27-v6106-dash'}`, fmtTrdVi(mr.sold, 2)));
    tr.appendChild(el(doc, 'td', `is-num${isFiniteNum(mr.projectedGap) ? ' tt-c27-v6106-gap-amber' : ' tt-c27-v6106-dash'}`, fmtTrdVi(mr.projectedGap, 2)));
    tr.appendChild(el(doc, 'td', 'is-num', fmtTrdVi(mr.hotelReconciledDisplay, 2)));
    tr.appendChild(el(doc, 'td', 'is-num', fmtTrdVi(mr.postReconcileGap, 2)));
    tbody.appendChild(tr);

    // Mobile card for Revenue milestones
    const card = el(doc, 'article', `tt-c27-v6106-mob-card${mr.isHighlight ? ' is-highlight' : ''}`);
    card.style.cursor = 'default';
    const top = el(doc, 'div', 'tt-c27-v6106-mob-card-top');
    top.appendChild(el(doc, 'div', 'tt-c27-v6106-mob-card-title', mr.period));
    top.appendChild(el(doc, 'div', 'tt-c27-v6106-sold-green', `Đã bán ${fmtTrdVi(mr.sold, 2)} trđ`));
    card.appendChild(top);
    card.appendChild(el(doc, 'div', 'tt-c27-v6106-mob-card-sub', `Mục tiêu gốc ${fmtTrdVi(mr.baseTarget, 2)} · Dồn thiếu ${fmtTrdVi(mr.carryShortfall, 2)} · Hiệu lực ${fmtTrdVi(mr.effectiveTarget, 2)} trđ`));
    card.appendChild(el(doc, 'div', 'tt-c27-v6106-gap-amber', `Chênh dự kiến ${fmtTrdVi(mr.projectedGap, 2)} · KS ĐS ${fmtTrdVi(mr.hotelReconciledDisplay, 2)} · Sau ĐS ${fmtTrdVi(mr.postReconcileGap, 2)}`));
    mobileWrap.appendChild(card);
  }

  tbl.append(thead, tbody);
  desktopWrap.appendChild(tbl);
  const unitFoot = el(doc, 'div', 'tt-c27-v6106-ms-unit-foot', 'Đơn vị: triệu đồng (trđ)');
  return { desktopWrap, mobileWrap, unitFoot };
}

function renderContractRulesModal(doc, panel, group, onClose) {
  const backdrop = el(doc, 'div', 'tt-c27-v6106-modal-backdrop');
  backdrop.setAttribute('data-commit2027-contract-rules-modal', 'true');
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) onClose();
  });

  const sheet = el(doc, 'div', 'tt-c27-v6106-modal-sheet');
  sheet.style.maxWidth = '540px';
  const head = el(doc, 'div', 'tt-c27-v6106-modal-head');
  const hLeft = el(doc, 'div');
  hLeft.appendChild(el(doc, 'h3', 'tt-c27-v6106-modal-title', `Quy tắc hợp đồng · ${group.hotelName}`));
  const contractTypeLabel = group.schema === 'nights'
    ? `Loại cam kết: Đêm phòng / Số lượng (${group.unitDisplay})`
    : 'Loại cam kết: Doanh thu (trđ · giữ số VND gốc trong Chi tiết & Excel)';
  hLeft.appendChild(el(doc, 'div', 'tt-c27-v6106-mob-card-sub', contractTypeLabel));
  head.appendChild(hLeft);

  const closeBtn = el(doc, 'button', 'tt-c27-v6106-export-btn-soft', 'Đóng');
  closeBtn.type = 'button';
  closeBtn.setAttribute('data-commit2027-action', 'close-contract-rules');
  closeBtn.addEventListener('click', onClose);
  head.appendChild(closeBtn);
  sheet.appendChild(head);

  const bodyCard = el(doc, 'div', 'tt-c27-v6106-card');
  if (group.matchedRow?.sourceLabel) {
    bodyCard.appendChild(el(doc, 'div', 'tt-c27-v6106-mob-card-sub', `Nguồn hợp đồng: ${group.matchedRow.sourceLabel}`));
  }
  if (group.matchedRow?.contractStatus) {
    bodyCard.appendChild(el(doc, 'div', 'tt-c27-v6106-mob-card-sub', `Tình trạng: ${group.matchedRow.contractStatus}`));
  }

  if (group.rules.length === 0) {
    bodyCard.appendChild(el(doc, 'div', '', 'Chưa có ghi chú quy tắc, điều kiện loại trừ hoặc cảnh báo riêng trong bản đồng bộ hiện tại.'));
  } else {
    const ul = doc.createElement('ul');
    ul.style.margin = '0';
    ul.style.paddingLeft = '18px';
    ul.style.display = 'flex';
    ul.style.flexDirection = 'column';
    ul.style.gap = '6px';
    for (const rText of group.rules) {
      ul.appendChild(el(doc, 'li', '', rText));
    }
    bodyCard.appendChild(ul);
  }
  sheet.appendChild(bodyCard);

  backdrop.appendChild(sheet);
  panel.appendChild(backdrop);
}

function renderSupplierDetailModal(doc, panel, ctx) {
  const {
    row,
    year,
    state,
    suppliers,
    canViewPerfAndMilestones,
    canMapProduct,
    monthlyByProductCode,
    milestoneGroup,
    onMapProduct,
    onToast,
    onStateChange,
    onClose
  } = ctx;

  const isTopAcc = row.category === 'top_acc';
  const unmapped = isRowUnmapped(row);
  const norm = normalizeRowMonthlySeries(row, monthlyByProductCode);
  const uShort = norm.unitShort;
  const unitSuffix = uShort === 'Đêm' ? 'đêm' : uShort;

  const backdrop = el(doc, 'div', 'tt-c27-v6106-modal-backdrop');
  backdrop.setAttribute('data-commit2027-detail-modal', 'true');
  backdrop.setAttribute('data-commit2027-detail-product', row.productCode || '');
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) onClose();
  });

  const sheet = el(doc, 'div', 'tt-c27-v6106-modal-sheet');

  // Top Header
  const head = el(doc, 'div', 'tt-c27-v6106-modal-head');
  const hLeft = el(doc, 'div');
  hLeft.appendChild(el(doc, 'h3', 'tt-c27-v6106-modal-title', getRowDisplayName(row)));
  head.appendChild(hLeft);

  const closeBtn = el(doc, 'button', 'tt-c27-v6106-export-btn-soft', 'Đóng');
  closeBtn.type = 'button';
  closeBtn.setAttribute('data-commit2027-action', 'close-detail');
  closeBtn.addEventListener('click', onClose);
  head.appendChild(closeBtn);
  sheet.appendChild(head);

  // Status + Code strip
  const statusRow = el(doc, 'div', 'tt-c27-v6106-card-row');
  if (unmapped) {
    const warnPill = el(doc, 'span', 'tt-c27-v6106-status-pill is-warn', 'Chờ ghép mã NCC');
    warnPill.setAttribute('data-commit2027-detail-unmapped-pill', 'true');
    statusRow.appendChild(warnPill);
  } else {
    statusRow.appendChild(el(doc, 'span', 'tt-c27-v6106-status-pill is-done', `Đã ghép mã · ${getRowShortCode(row)}`));
  }
  statusRow.appendChild(el(doc, 'span', 'tt-c27-v6106-mob-card-sub', `${row.categoryLabel || 'Commit'} · ${row.productCode || getRowShortCode(row)}`));
  sheet.appendChild(statusRow);

  // Summary Progress Card
  const commitVal = isTopAcc ? null : convertCommit2027RevenueToMillionOnce(row.commitDisplay ?? row.commitAmount, { unitShort: uShort });
  const sheetSoldVal = norm.sheetTotalDisplay;
  const webSoldVal = norm.webTotalDisplay;
  const primarySold = isFiniteNum(sheetSoldVal) ? sheetSoldVal : webSoldVal;
  const remVal = isTopAcc ? null : convertCommit2027RevenueToMillionOnce(row.remainingDisplay ?? row.remainingAmount, { unitShort: uShort });
  const pctVal = (isTopAcc || !canViewPerfAndMilestones) ? null : row.percentAchieved;

  const progCard = el(doc, 'div', 'tt-c27-v6106-card');
  const progTop = el(doc, 'div', 'tt-c27-v6106-card-row');
  const progLeft = el(doc, 'div');
  progLeft.appendChild(el(doc, 'div', 'tt-c27-v6106-mob-card-sub', isTopAcc ? `Top ACC ${year}` : `Cam kết ${year}`));
  const bigCommit = isFiniteNum(commitVal) ? `${fmtValueByUnit(commitVal, uShort, 2)} ${unitSuffix}` : '—';
  progLeft.appendChild(el(doc, 'div', 'tt-c27-v6106-kpi-val', bigCommit));
  progTop.appendChild(progLeft);
  if (canViewPerfAndMilestones && !isTopAcc) {
    progTop.appendChild(el(doc, 'div', 'tt-c27-v6106-kpi-val is-green', fmtPct(pctVal)));
  }
  progCard.appendChild(progTop);

  if (!isTopAcc && isFiniteNum(pctVal)) {
    const track = el(doc, 'div', 'tt-c27-v6106-progress-track');
    const fill = el(doc, 'div', 'tt-c27-v6106-progress-fill');
    fill.style.width = `${Math.max(2, Math.min(100, Number(pctVal) || 0))}%`;
    track.appendChild(fill);
    progCard.appendChild(track);
  }
  const remSummary = isTopAcc
    ? `Đã bán ${fmtValueByUnit(primarySold, uShort, 2)} ${unitSuffix}`
    : `Đã bán ${fmtValueByUnit(primarySold, uShort, 2)} · Còn ${fmtValueByUnit(remVal, uShort, 2)} ${unitSuffix}`;
  progCard.appendChild(el(doc, 'div', 'tt-c27-v6106-mob-card-sub', remSummary));
  sheet.appendChild(progCard);

  // 3 Detail Tabs: Sản lượng | Đơn hàng | Mốc chỉ tiêu
  const ordersCount = Array.isArray(row.webOrders) ? row.webOrders.length : 0;
  const detTabs = [
    { key: 'volume', label: 'Sản lượng' },
    { key: 'orders', label: ordersCount > 0 ? `Đơn hàng (${ordersCount})` : 'Đơn hàng' }
  ];
  if (canViewPerfAndMilestones) {
    detTabs.push({ key: 'milestones', label: 'Mốc chỉ tiêu' });
  }
  if (!detTabs.some((t) => t.key === state.commitDetailTab)) {
    state.commitDetailTab = 'volume';
  }
  const detTabBar = el(doc, 'div', `tt-c27-v6106-subtabs${detTabs.length === 2 ? ' is-two' : ''}`);
  detTabBar.setAttribute('data-commit2027-detail-tabs', 'true');
  detTabBar.setAttribute('role', 'tablist');
  for (const dt of detTabs) {
    const b = el(doc, 'button', `tt-c27-v6106-subtab${state.commitDetailTab === dt.key ? ' is-active' : ''}`, dt.label);
    b.type = 'button';
    b.setAttribute('role', 'tab');
    b.setAttribute('data-commit2027-detail-tab', dt.key);
    b.setAttribute('aria-selected', state.commitDetailTab === dt.key ? 'true' : 'false');
    b.addEventListener('click', () => {
      state.commitDetailTab = dt.key;
      onStateChange();
    });
    detTabBar.appendChild(b);
  }
  sheet.appendChild(detTabBar);

  if (state.commitDetailTab === 'volume') {
    // Card 1: Nguồn đối chiếu (Sheet vs Web strictly separated!)
    const srcCard = el(doc, 'div', 'tt-c27-v6106-card');
    srcCard.setAttribute('data-commit2027-detail-sources', 'true');
    srcCard.appendChild(el(doc, 'div', 'tt-c27-v6106-hotel-name', 'Nguồn đối chiếu'));

    const sheetLine = el(doc, 'div', 'tt-c27-v6106-card-row');
    sheetLine.appendChild(el(doc, 'span', 'tt-c27-v6106-mob-card-sub', 'Sheet'));
    const sheetValLabel = isFiniteNum(sheetSoldVal)
      ? (uShort === 'trđ' && isFiniteNum(norm.sheetTotalRaw)
        ? `${fmtTrdVi(sheetSoldVal, 2)} trđ (${fmtVndVi(norm.sheetTotalRaw)})`
        : `${fmtValueByUnit(sheetSoldVal, uShort, 2)} ${unitSuffix}`)
      : '—';
    sheetLine.appendChild(el(doc, 'span', 'tt-c27-v6106-num-bold', sheetValLabel));
    srcCard.appendChild(sheetLine);

    const webLine = el(doc, 'div', 'tt-c27-v6106-card-row');
    webLine.appendChild(el(doc, 'span', 'tt-c27-v6106-mob-card-sub', 'Web'));
    if (unmapped) {
      webLine.appendChild(el(doc, 'span', 'tt-c27-v6106-gap-amber', 'Chưa ghép mã'));
    } else {
      const wLabel = isFiniteNum(webSoldVal)
        ? `${fmtValueByUnit(webSoldVal, uShort, 2)} ${unitSuffix}`
        : '—';
      const wRight = el(doc, 'span', 'tt-c27-v6106-num-bold', wLabel);
      if (isFiniteNum(row.variance)) {
        const isZero = Math.abs(Number(row.variance)) <= 0.001;
        const varText = isZero ? ' · Khớp' : ` · Lệch ${Number(row.variance) > 0 ? '+' : ''}${fmtValueByUnit(row.variance, uShort, 2)}`;
        wRight.appendChild(el(doc, 'span', isZero ? 'tt-c27-v6106-sold-green' : 'tt-c27-v6106-gap-amber', varText));
      }
      webLine.appendChild(wRight);
    }
    srcCard.appendChild(webLine);
    sheet.appendChild(srcCard);

    // Card 2: 1-1 Ghép đúng mã nhà cung cấp (ONLY for unmapped + RBAC canMapProduct!)
    if (unmapped && canMapProduct && onMapProduct) {
      const mapCard = el(doc, 'div', 'tt-c27-v6106-card');
      mapCard.setAttribute('data-commit2027-map-card', 'true');
      const mHead = el(doc, 'div', 'tt-c27-v6106-card-row');
      const mInfo = el(doc, 'div');
      mInfo.appendChild(el(doc, 'div', 'tt-c27-v6106-hotel-name', 'Ghép đúng mã nhà cung cấp'));
      mInfo.appendChild(el(doc, 'div', 'tt-c27-v6106-mob-card-sub', 'Chọn NCC hiện có'));
      mHead.appendChild(mInfo);

      const toggleMapBtn = el(
        doc,
        'button',
        'tt-c27-v6106-detail-link',
        state.commitDetailMapOpen ? 'Thu gọn' : 'Ghép mã >'
      );
      toggleMapBtn.type = 'button';
      toggleMapBtn.setAttribute('data-commit2027-action', 'open-map-picker');
      toggleMapBtn.addEventListener('click', () => {
        state.commitDetailMapOpen = !state.commitDetailMapOpen;
        if (!state.commitDetailMapOpen) {
          state.commitDetailMapSelectedCode = '';
          state.commitDetailMapQuery = '';
        }
        onStateChange();
      });
      mHead.appendChild(toggleMapBtn);
      mapCard.appendChild(mHead);

      if (state.commitDetailMapOpen) {
        const flow = el(doc, 'div');
        flow.style.display = 'flex';
        flow.style.flexDirection = 'column';
        flow.style.gap = '8px';
        flow.setAttribute('data-commit2027-map-flow', 'true');

        const mapSearch = doc.createElement('input');
        mapSearch.type = 'search';
        mapSearch.className = 'tt-c27-v6106-search';
        mapSearch.style.width = '100%';
        mapSearch.placeholder = 'Tìm mã hoặc tên NCC hiện có...';
        mapSearch.setAttribute('aria-label', 'Tìm mã hoặc tên NCC hiện có');
        mapSearch.setAttribute('data-commit2027-map-search', 'true');
        mapSearch.value = state.commitDetailMapQuery || '';
        mapSearch.addEventListener('input', () => {
          state.commitDetailMapQuery = mapSearch.value;
          state._commitFocusTarget = 'map-search';
          state._commitFocusPos = mapSearch.selectionStart ?? mapSearch.value.length;
          onStateChange();
        });
        flow.appendChild(mapSearch);

        const mq = foldVi(state.commitDetailMapQuery);
        const matchingSuppliers = suppliers.filter((s) => {
          if (!mq) return true;
          const hay = foldVi([s.supplierCode, s.shortSupplierCode, s.name, s.region].join(' '));
          return hay.includes(mq);
        }).slice(0, 30);

        const listEl = el(doc, 'div', 'tt-c27-v6106-map-list');
        if (matchingSuppliers.length === 0) {
          listEl.appendChild(el(doc, 'div', 'tt-c27-v6106-mob-card-sub', 'Không tìm thấy NCC phù hợp trong danh mục hiện có.'));
          listEl.style.padding = '10px';
        } else {
          for (const sup of matchingSuppliers) {
            const isSel = state.commitDetailMapSelectedCode === sup.supplierCode;
            const optBtn = el(doc, 'button', `tt-c27-v6106-map-option${isSel ? ' is-selected' : ''}`);
            optBtn.type = 'button';
            optBtn.setAttribute('data-commit2027-map-option', sup.supplierCode || '');
            optBtn.appendChild(el(doc, 'span', 'tt-c27-v6106-num-bold', sup.name || sup.supplierCode));
            const codeBadge = [sup.shortSupplierCode || sup.supplierCode, sup.region].filter(Boolean).join(' · ');
            optBtn.appendChild(el(doc, 'span', 'tt-c27-v6106-mob-card-sub', codeBadge));
            optBtn.addEventListener('click', () => {
              state.commitDetailMapSelectedCode = sup.supplierCode;
              onStateChange();
            });
            listEl.appendChild(optBtn);
          }
        }
        flow.appendChild(listEl);

        const chosenSup = suppliers.find((s) => s.supplierCode === state.commitDetailMapSelectedCode) || null;
        if (chosenSup) {
          const confirmBox = el(doc, 'div', 'tt-c27-v6106-confirm-box');
          confirmBox.setAttribute('data-commit2027-map-confirm-box', 'true');
          confirmBox.appendChild(el(doc, 'strong', '', 'Xác nhận ghép mã 1-1:'));
          confirmBox.appendChild(el(doc, 'div', '', `Dòng Commit: ${getRowDisplayName(row)} (${row.productCode})`));
          confirmBox.appendChild(el(doc, 'div', '', `NCC đích: ${chosenSup.name} (${chosenSup.shortSupplierCode || chosenSup.supplierCode})`));

          const cActs = el(doc, 'div', 'tt-c27-v6106-mob-popover-acts');
          const cancelBtn = el(doc, 'button', 'tt-c27-v6106-export-btn-soft', 'Hủy');
          cancelBtn.type = 'button';
          cancelBtn.setAttribute('data-commit2027-action', 'map-cancel');
          cancelBtn.addEventListener('click', () => {
            state.commitDetailMapSelectedCode = '';
            state.commitDetailMapOpen = false;
            onStateChange();
          });

          const okBtn = el(doc, 'button', 'tt-c27-v6106-export-btn', 'Xác nhận ghép mã');
          okBtn.type = 'button';
          okBtn.style.height = '34px';
          okBtn.setAttribute('data-commit2027-action', 'map-confirm');
          okBtn.addEventListener('click', async () => {
            okBtn.disabled = true;
            try {
              await onMapProduct({ productCode: row.productCode, supplierCode: chosenSup.supplierCode });
              state.commitDetailMapSelectedCode = '';
              state.commitDetailMapOpen = false;
            } catch (err) {
              okBtn.disabled = false;
              onToast(err?.message || 'Không thể ghép mã NCC.', 'error');
            }
          });
          cActs.append(cancelBtn, okBtn);
          confirmBox.appendChild(cActs);
          flow.appendChild(confirmBox);
        }

        mapCard.appendChild(flow);
      }
      sheet.appendChild(mapCard);
    }

    // Section: Theo quý (M05-08)
    sheet.appendChild(el(doc, 'div', 'tt-c27-v6106-hotel-name', 'Theo quý'));
    const q = row.quarterly || {};
    for (const [qk, qLbl] of [['Q1', 'Quý I'], ['Q2', 'Quý II'], ['Q3', 'Quý III'], ['Q4', 'Quý IV']]) {
      const qCard = el(doc, 'div', 'tt-c27-v6106-card');
      qCard.style.padding = '9px 12px';
      const qRow = el(doc, 'div', 'tt-c27-v6106-card-row');
      qRow.appendChild(el(doc, 'span', 'tt-c27-v6106-mob-card-sub', qLbl));
      const qVal = convertCommit2027RevenueToMillionOnce(q[qk], { unitShort: uShort });
      qRow.appendChild(el(
        doc,
        'span',
        isFiniteNum(qVal) ? 'tt-c27-v6106-num-bold' : 'tt-c27-v6106-dash',
        isFiniteNum(qVal) ? `${fmtValueByUnit(qVal, uShort, 2)} ${unitSuffix}` : '—'
      ));
      qCard.appendChild(qRow);
      sheet.appendChild(qCard);
    }

    // Monthly Breakdown (shows raw VND alongside trđ when revenue!)
    const nonEmptyMonths = [];
    for (let m = 1; m <= 12; m += 1) {
      const mk = `T${m}`;
      if (isFiniteNum(norm.sheetDisplayByMonth[mk]) || isFiniteNum(norm.webDisplayByMonth[mk])) {
        nonEmptyMonths.push(mk);
      }
    }
    if (nonEmptyMonths.length > 0) {
      const moCard = el(doc, 'div', 'tt-c27-v6106-card');
      moCard.setAttribute('data-commit2027-detail-monthly', 'true');
      moCard.appendChild(el(doc, 'div', 'tt-c27-v6106-hotel-name', 'Chi tiết theo tháng'));
      for (const mk of nonEmptyMonths) {
        const mRow = el(doc, 'div', 'tt-c27-v6106-card-row');
        const sv = norm.sheetDisplayByMonth[mk];
        const sRaw = norm.sheetRawByMonth[mk];
        const leftLbl = state.commitDetailMonthFilter === mk ? `${mk}/${year} (đang chọn)` : `${mk}/${year}`;
        mRow.appendChild(el(doc, 'span', 'tt-c27-v6106-mob-card-sub', leftLbl));
        const valText = isFiniteNum(sv)
          ? (uShort === 'trđ' && isFiniteNum(sRaw)
            ? `${fmtTrdVi(sv, 2)} trđ (${fmtVndVi(sRaw)})`
            : `${fmtValueByUnit(sv, uShort, 2)} ${unitSuffix}`)
          : '—';
        mRow.appendChild(el(doc, 'span', 'tt-c27-v6106-num-bold', valText));
        moCard.appendChild(mRow);
      }
      sheet.appendChild(moCard);
    }

    // Bottom primary CTA ("Xem chi tiết đơn hàng" — M05-08)
    const goOrdersBtn = el(doc, 'button', 'tt-c27-v6106-primary-cta', 'Xem chi tiết đơn hàng');
    goOrdersBtn.type = 'button';
    goOrdersBtn.setAttribute('data-commit2027-action', 'detail-go-orders');
    goOrdersBtn.addEventListener('click', () => {
      state.commitDetailTab = 'orders';
      onStateChange();
    });
    sheet.appendChild(goOrdersBtn);
  } else if (state.commitDetailTab === 'orders') {
    const ordersWrap = el(doc, 'div', 'tt-c27-v6106-card');
    ordersWrap.setAttribute('data-commit2027-detail-orders', 'true');

    if (state.commitDetailMonthFilter) {
      const fRow = el(doc, 'div', 'tt-c27-v6106-card-row');
      fRow.appendChild(el(doc, 'span', 'tt-c27-v6106-mob-card-sub', `Đang lọc kỳ lưu trú: ${state.commitDetailMonthFilter}/${year}`));
      const clrBtn = el(doc, 'button', 'tt-c27-v6106-detail-link', 'Xem cả năm');
      clrBtn.type = 'button';
      clrBtn.addEventListener('click', () => {
        state.commitDetailMonthFilter = '';
        onStateChange();
      });
      fRow.appendChild(clrBtn);
      ordersWrap.appendChild(fRow);
    }

    const allOrders = Array.isArray(row.webOrders) ? row.webOrders : [];
    const shownOrders = state.commitDetailMonthFilter
      ? filterOrdersForMonth(allOrders, state.commitDetailMonthFilter, year)
      : allOrders;

    if (shownOrders.length === 0) {
      ordersWrap.appendChild(el(
        doc,
        'div',
        'tt-c27-v6106-mob-card-sub',
        unmapped
          ? 'Dòng này chưa được ghép mã NCC chuẩn nên hệ thống không gán mờ đơn Web theo tên khách sạn.'
          : 'Chưa có đơn Web đủ điều kiện (đã có CODE xác nhận) lưu trú trong kỳ đã chọn.'
      ));
    } else {
      const oWrap = el(doc, 'div', 'tt-c27-v6106-desktop-wrap');
      oWrap.style.display = 'block';
      const oTbl = el(doc, 'table', 'tt-c27-v6106-table');
      const oTh = doc.createElement('thead');
      const oHr = doc.createElement('tr');
      const headers = uShort === 'trđ'
        ? ['Mã đơn', 'Khách đại diện', 'Lưu trú', 'Phòng', 'Doanh thu (VND)', 'CODE KS']
        : ['Mã đơn', 'Khách đại diện', 'Lưu trú', 'Phòng', `Đêm ${year}`, 'CODE KS'];
      for (const h of headers) oHr.appendChild(el(doc, 'th', '', h));
      oTh.appendChild(oHr);
      oTbl.appendChild(oTh);
      const oTb = doc.createElement('tbody');
      for (const o of shownOrders.slice(0, 50)) {
        const otr = doc.createElement('tr');
        otr.appendChild(el(doc, 'td', 'tt-c27-v6106-num-bold', o.orderCode || '—'));
        otr.appendChild(el(doc, 'td', '', o.guestRepName || '—'));
        otr.appendChild(el(doc, 'td', '', `${o.checkIn || '—'} -> ${o.checkOut || '—'}`));
        otr.appendChild(el(doc, 'td', 'is-num', fmtIntVi(o.rooms)));
        const valCell = uShort === 'trđ'
          ? fmtVndVi(o.revenueVnd2027 ?? (isFiniteNum(o.revenueMillion2027) ? Math.round(Number(o.revenueMillion2027) * 1_000_000) : null))
          : fmtIntVi(o.nights2027);
        otr.appendChild(el(doc, 'td', 'is-num tt-c27-v6106-sold-green', valCell));
        otr.appendChild(el(doc, 'td', '', o.supplierCodeRef || '—'));
        oTb.appendChild(otr);
      }
      oTbl.appendChild(oTb);
      oWrap.appendChild(oTbl);
      ordersWrap.appendChild(oWrap);
    }
    sheet.appendChild(ordersWrap);
  } else if (state.commitDetailTab === 'milestones' && canViewPerfAndMilestones) {
    const msCard = el(doc, 'div', 'tt-c27-v6106-card');
    msCard.setAttribute('data-commit2027-detail-milestones', 'true');
    if (!milestoneGroup || milestoneGroup.numericRows.length === 0) {
      msCard.appendChild(el(doc, 'div', 'tt-c27-v6106-mob-card-sub', 'Chưa có dữ liệu Mốc chỉ tiêu riêng cho nhà cung cấp này.'));
    } else {
      const { desktopWrap, mobileWrap, unitFoot } = renderMilestoneGroupContent(doc, milestoneGroup);
      msCard.appendChild(desktopWrap);
      msCard.appendChild(mobileWrap);
      if (unitFoot) msCard.appendChild(unitFoot);
      if (milestoneGroup.rules.length > 0) {
        const rHead = el(doc, 'div', 'tt-c27-v6106-hotel-name', 'Quy tắc hợp đồng');
        rHead.style.marginTop = '6px';
        msCard.appendChild(rHead);
        for (const rTxt of milestoneGroup.rules) {
          msCard.appendChild(el(doc, 'div', 'tt-c27-v6106-mob-card-sub', `- ${rTxt}`));
        }
      }
    }
    sheet.appendChild(msCard);
  }

  backdrop.appendChild(sheet);
  panel.appendChild(backdrop);
}
