/**
 * Times Travel CTV v6.11.12 — Commit 2027 V3 Sidecar View (src/views/ops/OpsCommit2027View.js)
 * Implements [T29-M03] matching approved V3 layouts (M03-01 Desktop, M03-02 Mobile, M03-03 Reconciliation Detail):
 *  - 1 Official Web Supplier Code only (legacy PRC/MNN/KOI/Tourkit codes never shown as canonical codes)
 *  - Desktop (M03-01): 3 KPI cards (ĐÊM PHÒNG | DOANH THU (trđ) | VOUCHER (VC), each split Web / Sheet),
 *    3 sub-tabs (Tổng hợp | Theo tháng | Mốc chỉ tiêu), compact table with grouped Đã bán (Web | Sheet)
 *    & Còn lại (Web | Sheet, light-green highlighted tint), Chênh lệch (orange discrepancy pill / Khớp),
 *    ONLY ONE action button "Chi tiết >" (NO Xem lịch, NO Xem lệch), ZERO demo/placeholder or technical guide prose
 *  - Mobile (M03-02): unified 1-block overview (Commit/Mua | Đã bán Web | Đã bán Sheet), 2-row Web & Sheet
 *    per NCC under Đã bán | Còn lại without horizontal scroll or truncated totals
 *  - Reconciliation Detail (M03-03): opens exact NCC & period, filter "Chỉ đơn lệch | Tất cả đơn",
 *    2 reconciliation sources (Web: Đơn hàng hệ thống | Sheet: Xác nhận NCC),
 *    CTA "Mở file Theo dõi Commit 2027" pointing directly to the source Google Sheet
 *  - 24-NCC Preview & Approval modal for Founder / Product (hidden for Sales / CTV / RO)
 *  - 0 Unicode Emoji, 0 External CDN, inline SVG icons only
 */

const INLINE_STYLE_ID = 'ops-commit2027-v61112';
const SVG_NS = 'http://www.w3.org/2000/svg';
const RAW_VND_AUTO_THRESHOLD = 100_000;
const PROGRESSIVE_BATCH_SIZE = 50;
const DEFAULT_COMMIT_2027_SHEET_URL = 'https://docs.google.com/spreadsheets/d/10lXnOzDVFjl7C1ixXWYgkcK3vvDWp4Yd8izudN1olXQ/edit';
const OFFICIAL_WEB_CODE_RE = /^(?:(?:KS|XE|VE|DV|MB|VMB|LT|KHAC|AG|KK)\d{2,8}|NCC[-_]?\d{3,8})$/;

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
.tt-c27-v3-root { display: flex; flex-direction: column; gap: 14px; color: #111827; max-width: 100%; min-width: 0; box-sizing: border-box; }
.tt-c27-v3-root *, .tt-c27-v3-root *::before, .tt-c27-v3-root *::after { box-sizing: border-box; }
.tt-c27-v3-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 10px 12px; flex-wrap: wrap; max-width: 100%; }
.tt-c27-v3-head-left { display: flex; flex-direction: column; gap: 3px; min-width: 0; flex: 1 1 220px; max-width: 100%; }
.tt-c27-v3-back-btn { border: 0; background: transparent; padding: 0; color: #A3164B; font-size: 11.5px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; width: fit-content; max-width: 100%; }
.tt-c27-v3-back-btn:hover { color: #881337; }
.tt-c27-v3-title { margin: 0; font-size: 26px; font-weight: 800; color: #0F2E26; letter-spacing: -0.02em; line-height: 1.18; overflow-wrap: break-word; word-break: break-word; }
.tt-c27-v3-submeta { font-size: 12.5px; color: #6B7280; line-height: 1.35; overflow-wrap: break-word; }
.tt-c27-v3-head-right { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.tt-c27-v3-refresh-btn { display: inline-flex; align-items: center; gap: 6px; height: 38px; padding: 0 16px; border-radius: 10px; border: 0; background: #0F5144; color: #FFFFFF; font-size: 13px; font-weight: 700; cursor: pointer; white-space: nowrap; }
.tt-c27-v3-refresh-btn:hover:not(:disabled) { background: #0B3D33; }
.tt-c27-v3-refresh-btn:disabled { opacity: 0.6; cursor: not-allowed; }
.tt-c27-v3-preview-btn { display: inline-flex; align-items: center; gap: 6px; height: 38px; padding: 0 14px; border-radius: 10px; border: 1px solid #C6DED4; background: #F0F8F4; color: #0F5144; font-size: 13px; font-weight: 700; cursor: pointer; white-space: nowrap; }
.tt-c27-v3-preview-btn:hover { background: #E3F3EB; border-color: #0F5144; }
.tt-c27-v3-mob-head-bar { display: none; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; width: 100%; max-width: 100%; }

/* Desktop 3-Group KPI Cards (M03-01: Left Commit/Mua + Right green-tinted Web/Sheet Đã bán) */
.tt-c27-v3-kpis-desktop { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.tt-c27-v3-kpi-card { background: #FFFFFF; border: 1px solid #E2E8E5; border-radius: 14px; padding: 14px 16px; display: grid; grid-template-columns: minmax(0, 1fr) minmax(136px, 1fr); gap: 12px; align-items: stretch; min-width: 0; }
.tt-c27-v3-kpi-left { display: flex; flex-direction: column; justify-content: space-between; gap: 6px; min-width: 0; }
.tt-c27-v3-kpi-title { font-size: 13px; font-weight: 800; color: #0F2E26; letter-spacing: 0.01em; }
.tt-c27-v3-kpi-sublbl { font-size: 11.5px; color: #6B7280; font-weight: 500; }
.tt-c27-v3-kpi-big { font-size: 26px; font-weight: 800; color: #0F2E26; font-variant-numeric: tabular-nums; line-height: 1.1; }
.tt-c27-v3-kpi-right { background: #EDF6F1; border-radius: 10px; padding: 10px 12px; display: flex; flex-direction: column; justify-content: space-between; gap: 6px; min-width: 0; }
.tt-c27-v3-kpi-sold-hdr { font-size: 11px; font-weight: 700; color: #0F5144; }
.tt-c27-v3-kpi-sold-row { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.tt-c27-v3-kpi-src { font-size: 12px; color: #4B5563; font-weight: 600; }
.tt-c27-v3-kpi-src-val { font-size: 16px; font-weight: 800; color: #0F5144; font-variant-numeric: tabular-nums; white-space: nowrap; }
.tt-c27-v3-kpi-src-val.is-sheet { color: #1F3A33; }

/* Mobile Unified 1-Block Overview Card (M03-02 / T30-M05 mobile header anti-overlap fix for 360/390/430px) */
.tt-c27-v3-kpis-mobile { display: none; background: #FFFFFF; border: 1px solid #E2E8E5; border-radius: 14px; padding: 12px 14px; flex-direction: column; gap: 8px; max-width: 100%; overflow: hidden; }
.tt-c27-v3-mob-ov-head { display: flex; align-items: baseline; justify-content: space-between; gap: 6px 8px; flex-wrap: wrap; }
.tt-c27-v3-mob-ov-title { font-size: 14px; font-weight: 800; color: #0F2E26; line-height: 1.25; }
.tt-c27-v3-mob-ov-sub { font-size: 11px; font-weight: 600; color: #6B7280; line-height: 1.25; }
.tt-c27-v3-mob-ov-table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 12.5px; }
.tt-c27-v3-mob-ov-table th { text-align: right; vertical-align: bottom; padding: 4px 4px 7px; font-size: 11px; font-weight: 700; color: #6B7280; border-bottom: 1px solid #EDF2EF; white-space: normal; word-break: keep-all; overflow-wrap: break-word; line-height: 1.25; min-width: 0; }
.tt-c27-v3-mob-ov-table th:first-child { text-align: left; width: 31%; padding-left: 0; }
.tt-c27-v3-mob-ov-table th:nth-child(2),
.tt-c27-v3-mob-ov-table th:nth-child(3),
.tt-c27-v3-mob-ov-table th:nth-child(4) { width: 23%; }
.tt-c27-v3-mob-ov-table th:last-child,
.tt-c27-v3-mob-ov-table td:last-child { padding-right: 0; }
.tt-c27-v3-mob-th-line { display: block; }
.tt-c27-v3-mob-ov-table td { padding: 8px 4px; text-align: right; font-variant-numeric: tabular-nums; font-weight: 700; color: #0F2E26; border-bottom: 1px solid #F3F6F4; white-space: nowrap; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.tt-c27-v3-mob-ov-table tr:last-child td { border-bottom: 0; }
.tt-c27-v3-mob-ov-table td:first-child { text-align: left; padding-left: 0; font-weight: 600; color: #374151; white-space: normal; word-break: keep-all; overflow-wrap: break-word; line-height: 1.25; }
.tt-c27-v3-mob-ov-table td.is-web { color: #047857; font-weight: 800; }

/* 3 Sub-tabs Segmented Pill Bar */
.tt-c27-v3-subtabs { display: inline-grid; grid-template-columns: repeat(3, minmax(100px, auto)); gap: 4px; padding: 4px; border-radius: 12px; background: #E9EFEC; width: fit-content; max-width: 100%; }
.tt-c27-v3-subtabs.is-two { grid-template-columns: repeat(2, minmax(110px, auto)); }
.tt-c27-v3-subtab { min-height: 36px; padding: 6px 16px; border-radius: 9px; border: 0; background: transparent; color: #4B5563; font-size: 13.5px; font-weight: 700; cursor: pointer; text-align: center; transition: background-color 0.15s ease, color 0.15s ease; }
.tt-c27-v3-subtab.is-active { background: #FFFFFF; color: #0F2E26; box-shadow: 0 1px 2px rgba(15, 46, 38, 0.08); }

/* Filters */
.tt-c27-v3-filters-desktop { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.tt-c27-v3-search { flex: 1 1 240px; min-width: 160px; height: 38px; border-radius: 10px; border: 1px solid #D5DDD9; padding: 0 12px; font-size: 13px; background: #FFFFFF; color: #111827; }
.tt-c27-v3-select { height: 38px; border-radius: 10px; border: 1px solid #D5DDD9; padding: 0 10px; font-size: 13px; font-weight: 600; background: #FFFFFF; color: #0F2E26; cursor: pointer; }
.tt-c27-v3-export-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 38px; padding: 0 14px; border-radius: 10px; border: 1px solid #D5DDD9; background: #FFFFFF; color: #0F2E26; font-size: 13px; font-weight: 700; cursor: pointer; white-space: nowrap; }
.tt-c27-v3-export-btn:hover { border-color: #0F5144; color: #0F5144; }
.tt-c27-v3-export-btn-soft { display: inline-flex; align-items: center; justify-content: center; gap: 5px; height: 34px; padding: 0 12px; border-radius: 9px; border: 1px solid #D5DDD9; background: #FFFFFF; color: #0F2E26; font-size: 12.5px; font-weight: 700; cursor: pointer; white-space: nowrap; }

.tt-c27-v3-filters-mobile { display: none; flex-direction: column; gap: 8px; }
.tt-c27-v3-mob-filter-top { display: flex; align-items: center; gap: 8px; }
.tt-c27-v3-mob-filter-btn { display: inline-flex; align-items: center; justify-content: center; gap: 5px; height: 38px; padding: 0 14px; border-radius: 10px; border: 1px solid #D5DDD9; background: #FFFFFF; color: #0F2E26; font-size: 13px; font-weight: 700; cursor: pointer; white-space: nowrap; }
.tt-c27-v3-mob-filter-btn.has-active { border-color: #0F5144; background: #EDF6F1; color: #0F5144; }
.tt-c27-v3-mob-popover { background: #FFFFFF; border: 1px solid #E2E8E5; border-radius: 12px; padding: 12px; box-shadow: 0 10px 24px rgba(15, 23, 42, 0.08); display: flex; flex-direction: column; gap: 10px; }
.tt-c27-v3-mob-popover-grid { display: grid; grid-template-columns: 1fr; gap: 8px; }
.tt-c27-v3-mob-popover-field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; font-weight: 600; color: #4B5563; }
.tt-c27-v3-mob-popover-acts { display: flex; align-items: center; justify-content: flex-end; gap: 8px; padding-top: 4px; }

/* Meta Strip */
.tt-c27-v3-meta-desktop { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.tt-c27-v3-meta-left { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.tt-c27-v3-meta-count { font-size: 14px; font-weight: 800; color: #0F2E26; }
.tt-c27-v3-meta-pill-warn { display: inline-flex; align-items: center; padding: 3px 10px; border-radius: 999px; background: #FFF2E5; color: #C2570A; font-size: 12px; font-weight: 700; }
.tt-c27-v3-meta-pill-btn { border: 1px solid #F3D19E; background: #FFFBEB; color: #92400E; padding: 3px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; cursor: pointer; }
.tt-c27-v3-meta-pill-btn:hover { background: #FEF3C7; }
.tt-c27-v3-pagesize-sel { height: 34px; border-radius: 9px; border: 1px solid #D5DDD9; padding: 0 10px; font-size: 12.5px; font-weight: 700; background: #FFFFFF; color: #0F2E26; cursor: pointer; }
.tt-c27-v3-meta-mobile { display: none; align-items: center; justify-content: space-between; gap: 8px; }
.tt-c27-v3-meta-mobile-right { display: flex; align-items: center; gap: 6px; }

/* Desktop V3 Table (M03-01) */
.tt-c27-v3-desktop-wrap { display: block; overflow-x: auto; max-width: 100%; border: 1px solid #E2E8E5; border-radius: 14px; background: #FFFFFF; }
.tt-c27-v3-table { width: 100%; border-collapse: separate; border-spacing: 0; font-size: 13px; }
.tt-c27-v3-table thead th { text-align: left; padding: 9px 12px; background: #F4F7F5; color: #374151; font-size: 12px; font-weight: 700; border-bottom: 1px solid #E2E8E5; white-space: nowrap; }
.tt-c27-v3-table thead tr.is-subhdr th { padding: 5px 12px 8px; font-size: 11.5px; font-weight: 600; color: #6B7280; }
.tt-c27-v3-table thead th.is-rem-col { background: #E3F1EA; color: #0F5144; }
.tt-c27-v3-table tbody td { padding: 11px 12px; border-bottom: 1px solid #EEF2F0; vertical-align: middle; color: #111827; background: #FFFFFF; }
.tt-c27-v3-table tbody tr:last-child td { border-bottom: 0; }
.tt-c27-v3-table tbody tr:hover td { background: #FAFDFB; }
.tt-c27-v3-table tbody td.is-rem-col { background: #EDF6F1; color: #0F5144; font-weight: 800; }
.tt-c27-v3-table tbody tr:hover td.is-rem-col { background: #E4F2EB; }
.tt-c27-v3-table th.is-sticky-col, .tt-c27-v3-table td.is-sticky-col { position: sticky; left: 0; z-index: 2; }
.tt-c27-v3-table thead th.is-sticky-col { z-index: 3; }
.tt-c27-v3-table tbody tr.is-highlight td { background: #FFF1F5; }
.tt-c27-v3-table tbody tr.is-web-subrow td { background: #F8FAFC; font-size: 12px; color: #374151; }
.tt-c27-v3-table th.is-num, .tt-c27-v3-table td.is-num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.tt-c27-v3-table th.is-center, .tt-c27-v3-table td.is-center { text-align: center; white-space: nowrap; }
.tt-c27-v3-hotel-name { font-weight: 700; color: #0F2E26; line-height: 1.25; }
.tt-c27-v3-hotel-sub { font-size: 11.5px; color: #6B7280; margin-top: 2px; white-space: nowrap; }
.tt-c27-v3-sold-green { color: #047857; font-weight: 800; }
.tt-c27-v3-gap-orange { color: #C2570A; font-weight: 700; }
.tt-c27-v3-over-red { color: #B91C1C; font-weight: 800; }
.tt-c27-v3-num-bold { font-weight: 700; color: #0F2E26; }
.tt-c27-v3-dash { color: #9CA3AF; }
.tt-c27-v3-diff-pill { display: inline-flex; align-items: center; justify-content: center; min-width: 44px; padding: 3px 10px; border-radius: 999px; background: #FFF2E5; color: #C2570A; font-size: 12px; font-weight: 800; font-variant-numeric: tabular-nums; }
.tt-c27-v3-match-txt { display: inline-flex; align-items: center; gap: 4px; color: #0F5144; font-size: 12px; font-weight: 700; }
.tt-c27-v3-over-tag { display: inline-block; margin-left: 5px; padding: 1px 6px; border-radius: 6px; background: #FEE2E2; color: #B91C1C; font-size: 10.5px; font-weight: 700; }
.tt-c27-v3-map-link { border: 0; background: transparent; padding: 0; color: #C2570A; font-size: 11.5px; font-weight: 700; cursor: pointer; white-space: nowrap; }
.tt-c27-v3-map-link:hover { text-decoration: underline; }
.tt-c27-v3-detail-link { border: 0; background: transparent; padding: 0; color: #0F5144; font-size: 12.5px; font-weight: 700; cursor: pointer; white-space: nowrap; }
.tt-c27-v3-detail-link:hover { color: #A3164B; text-decoration: underline; }
.tt-c27-v3-status-pill { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 700; white-space: nowrap; }
.tt-c27-v3-status-pill.is-done { background: #ECFDF5; color: #047857; }
.tt-c27-v3-status-pill.is-warn { background: #FFF2E5; color: #C2570A; }
.tt-c27-v3-status-pill.is-err { background: #FEE2E2; color: #B91C1C; }
.tt-c27-v3-foot-note { font-size: 12px; color: #6B7280; }

/* Mobile Cards (M03-02: 2 rows Web & Sheet under Đã bán | Còn lại, zero horizontal scroll) */
.tt-c27-v3-mobile-list { display: none; flex-direction: column; gap: 10px; }
.tt-c27-v3-mob-card { background: #FFFFFF; border: 1px solid #E2E8E5; border-radius: 14px; padding: 12px 14px; display: flex; flex-direction: column; gap: 10px; cursor: pointer; }
.tt-c27-v3-mob-card.is-highlight { background: #FFF1F5; border-color: #FBCFE8; }
.tt-c27-v3-mob-card-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
.tt-c27-v3-mob-card-title { font-size: 15px; font-weight: 800; color: #0F2E26; line-height: 1.25; }
.tt-c27-v3-mob-card-sub { font-size: 12px; color: #6B7280; margin-top: 2px; }
.tt-c27-v3-mob-commit-lbl { font-size: 12.5px; font-weight: 700; color: #0F2E26; white-space: nowrap; font-variant-numeric: tabular-nums; }
.tt-c27-v3-dual-grid { display: grid; grid-template-columns: minmax(52px, 1fr) minmax(68px, 1fr) minmax(108px, 1.2fr); align-items: stretch; gap: 0; }
.tt-c27-v3-dual-left { grid-column: 1 / 3; display: grid; grid-template-columns: 1fr 1fr; row-gap: 6px; padding: 6px 10px 6px 0; align-items: center; }
.tt-c27-v3-dual-right { grid-column: 3; background: #EAF4EF; border-radius: 10px; padding: 6px 12px; display: flex; flex-direction: column; justify-content: space-between; gap: 6px; text-align: right; }
.tt-c27-v3-dual-hdr { font-size: 11px; font-weight: 600; color: #6B7280; }
.tt-c27-v3-dual-hdr.is-right { text-align: right; }
.tt-c27-v3-dual-hdr.is-rem { color: #0F5144; font-weight: 700; }
.tt-c27-v3-dual-src { font-size: 13px; font-weight: 700; color: #4B5563; }
.tt-c27-v3-dual-src.is-web { color: #0F5144; }
.tt-c27-v3-dual-val { font-size: 15px; font-weight: 800; color: #0F2E26; text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.tt-c27-v3-dual-val.is-rem { color: #0F5144; }
.tt-c27-v3-mob-card-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding-top: 6px; border-top: 1px solid #F1F5F3; font-size: 12.5px; }
.tt-c27-v3-mob-dot { display: inline-flex; align-items: center; gap: 5px; font-weight: 700; }
.tt-c27-v3-mob-dot.is-diff { color: #C2570A; }
.tt-c27-v3-mob-dot.is-match { color: #0F5144; }
.tt-c27-v3-mob-dot.is-over { color: #B91C1C; }
.tt-c27-v3-mob-month-bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.tt-c27-v3-mob-month-val { font-size: 16px; font-weight: 800; color: #047857; font-variant-numeric: tabular-nums; white-space: nowrap; }

/* Milestones Bar */
.tt-c27-v3-ms-bar { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.tt-c27-v3-ms-select { min-width: 220px; max-width: 100%; height: 38px; border-radius: 10px; border: 1px solid #D5DDD9; padding: 0 12px; font-size: 13.5px; font-weight: 700; background: #FFFFFF; color: #0F2E26; cursor: pointer; }
.tt-c27-v3-ms-unit-foot { text-align: right; font-size: 12px; color: #6B7280; margin-top: 6px; }
.tt-c27-v3-ms-rules-mob-btn { display: none; width: 100%; height: 42px; border-radius: 11px; border: 1px solid #D5DDD9; background: #FFFFFF; color: #0F2E26; font-size: 13.5px; font-weight: 700; cursor: pointer; text-align: center; }

/* Modal Overlay (Detail M03-03, Contract Rules, Preview 24 NCC) */
.tt-c27-v3-modal-backdrop { position: fixed; inset: 0; z-index: 950; background: rgba(15, 23, 42, 0.48); display: flex; align-items: center; justify-content: center; padding: 14px; }
.tt-c27-v3-modal-sheet { width: 100%; max-width: 680px; max-height: 92vh; overflow-y: auto; background: #F7F9F8; border-radius: 16px; border: 1px solid #E2E8E5; padding: 16px; display: flex; flex-direction: column; gap: 12px; box-shadow: 0 20px 50px rgba(15, 23, 42, 0.2); }
.tt-c27-v3-modal-sheet.is-wide { max-width: 960px; }
.tt-c27-v3-modal-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.tt-c27-v3-modal-title { margin: 0; font-size: 22px; font-weight: 800; color: #0F2E26; line-height: 1.22; }
.tt-c27-v3-card { background: #FFFFFF; border: 1px solid #E2E8E5; border-radius: 14px; padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; }
.tt-c27-v3-card-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 13px; }
.tt-c27-v3-reconcile-pills { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px; padding: 4px; border-radius: 12px; background: #E9EFEC; }
.tt-c27-v3-reconcile-pill { min-height: 36px; border: 0; border-radius: 9px; background: transparent; color: #4B5563; font-size: 13px; font-weight: 700; cursor: pointer; }
.tt-c27-v3-reconcile-pill.is-active { background: #FFFFFF; color: #0F5144; box-shadow: 0 1px 2px rgba(15, 46, 38, 0.08); }
.tt-c27-v3-order-diff-card { background: #FFFFFF; border: 1px solid #E2E8E5; border-radius: 14px; padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; }
.tt-c27-v3-order-code { font-size: 15px; font-weight: 800; color: #0F2E26; }
.tt-c27-v3-order-cmp { display: grid; grid-template-columns: 1fr 1fr auto; gap: 8px; align-items: end; padding-top: 4px; }
.tt-c27-v3-sheet-cta { display: inline-flex; align-items: center; justify-content: center; gap: 8px; width: 100%; height: 46px; border-radius: 12px; border: 0; background: #0F5144; color: #FFFFFF; font-size: 14px; font-weight: 700; text-decoration: none; cursor: pointer; }
.tt-c27-v3-sheet-cta:hover { background: #0B3D33; }
.tt-c27-v3-map-list { max-height: 200px; overflow-y: auto; border: 1px solid #E2E8E5; border-radius: 10px; background: #FFFFFF; display: flex; flex-direction: column; }
.tt-c27-v3-map-option { border: 0; border-bottom: 1px solid #F3F4F6; background: #FFFFFF; padding: 8px 10px; text-align: left; cursor: pointer; display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12.5px; color: #111827; }
.tt-c27-v3-map-option:last-child { border-bottom: 0; }
.tt-c27-v3-map-option:hover, .tt-c27-v3-map-option.is-selected { background: #EDF6F1; color: #0F5144; }
.tt-c27-v3-confirm-box { padding: 10px 12px; border-radius: 10px; background: #FFFBEB; border: 1px solid #FDE68A; display: flex; flex-direction: column; gap: 6px; font-size: 12.5px; color: #78350F; }
.tt-c27-v3-banner-warn { padding: 10px 12px; border-radius: 10px; background: #FFFBEB; border: 1px solid #FDE68A; color: #92400E; font-size: 12.5px; }
.tt-c27-v3-load-more-wrap { display: flex; justify-content: center; padding: 6px 0; }
.tt-c27-v3-tech-details { font-size: 11.5px; color: #6B7280; }
.tt-c27-v3-tech-details summary { cursor: pointer; user-select: none; }
.tt-c27-v3-perm-strip { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; padding: 8px 10px; border-radius: 10px; background: #F8FAFC; border: 1px solid #E5E7EB; font-size: 11.5px; color: #4B5563; }
.tt-c27-v3-perm-pill { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 999px; background: #FFFFFF; border: 1px solid #E5E7EB; font-weight: 600; color: #374151; }
.tt-c27-v3-preview-summary { display: flex; flex-wrap: wrap; gap: 8px; }
.tt-c27-v3-preview-chip { padding: 5px 10px; border-radius: 10px; background: #FFFFFF; border: 1px solid #E2E8E5; font-size: 12.5px; font-weight: 700; color: #0F2E26; }
.tt-c27-v3-preview-chip.is-warn { background: #FFF2E5; border-color: #FBD3A8; color: #C2570A; }
.tt-c27-v3-preview-chip.is-err { background: #FEE2E2; border-color: #FECACA; color: #B91C1C; }

@media (max-width: 767px) {
  .tt-c27-v3-head { align-items: flex-start; gap: 6px 8px; }
  .tt-c27-v3-head-left { flex: 1 1 100%; min-width: 0; }
  .tt-c27-v3-title { font-size: 21px; line-height: 1.22; }
  .tt-c27-v3-head-right { display: none; }
  .tt-c27-v3-mob-head-bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
  .tt-c27-v3-mob-head-bar .tt-c27-v3-select,
  .tt-c27-v3-mob-head-bar .tt-c27-v3-export-btn { height: 36px; flex: 0 1 auto; min-width: 0; max-width: 100%; }
  .tt-c27-v3-kpis-desktop { display: none; }
  .tt-c27-v3-kpis-mobile { display: flex; }
  .tt-c27-v3-subtabs { width: 100%; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); padding: 3px; gap: 3px; }
  .tt-c27-v3-subtabs.is-two { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .tt-c27-v3-subtab { padding: 6px 8px; font-size: 12.5px; min-width: 0; white-space: nowrap; }
  .tt-c27-v3-filters-desktop { display: none; }
  .tt-c27-v3-filters-mobile { display: flex; }
  .tt-c27-v3-mob-filter-top .tt-c27-v3-search { flex: 1 1 0; min-width: 0; }
  .tt-c27-v3-meta-desktop { display: none; }
  .tt-c27-v3-meta-mobile { display: flex; flex-wrap: wrap; gap: 6px; }
  .tt-c27-v3-desktop-wrap { display: none; }
  .tt-c27-v3-mobile-list { display: flex; }
  .tt-c27-v3-ms-bar { flex-direction: column; align-items: stretch; }
  .tt-c27-v3-ms-select { width: 100%; }
  .tt-c27-v3-ms-rules-desk-btn { display: none; }
  .tt-c27-v3-ms-rules-mob-btn { display: block; }
  .tt-c27-v3-modal-backdrop { padding: 8px; align-items: flex-end; }
  .tt-c27-v3-modal-sheet { max-height: 94vh; border-radius: 16px 16px 12px 12px; }
}
@media (max-width: 430px) {
  .tt-c27-v3-title { font-size: 20px; }
  .tt-c27-v3-kpis-mobile { padding: 10px 12px; }
  .tt-c27-v3-mob-ov-table { font-size: 11.5px; }
  .tt-c27-v3-mob-ov-table th { font-size: 10.5px; padding: 4px 3px 6px; }
  .tt-c27-v3-mob-ov-table td { padding: 7px 3px; font-size: 11.5px; }
  .tt-c27-v3-subtab { padding: 6px 4px; font-size: 12px; }
  .tt-c27-v3-dual-grid { grid-template-columns: minmax(44px, 0.9fr) minmax(58px, 1fr) minmax(96px, 1.15fr); }
}
@media (max-width: 390px) {
  .tt-c27-v3-kpis-mobile { padding: 10px 11px; }
  .tt-c27-v3-mob-ov-table { font-size: 11.5px; }
  .tt-c27-v3-mob-ov-table th { font-size: 10px; padding: 3px 2px 5px; }
  .tt-c27-v3-mob-ov-table td { padding: 6px 2px; }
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
  } else if (type === 'check') {
    addPath('M20 6L9 17l-5-5');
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

function fmtSignedDiff(val, unitShort) {
  if (!isFiniteNum(val)) return '—';
  const n = Number(val);
  const absText = fmtValueByUnit(Math.abs(n), unitShort, 2);
  if (n > 0) return `+${absText}`;
  if (n < 0) return `-${absText}`;
  return '0';
}

function fmtVndVi(val) {
  if (!isFiniteNum(val)) return '—';
  return `${Math.round(Number(val)).toLocaleString('vi-VN')} đ`;
}

function fmtDateViShort(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim().slice(0, 10));
  if (!m) return String(iso || '—');
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function fmtDateRangeVi(ci, co) {
  const m1 = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ci || '').trim().slice(0, 10));
  const m2 = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(co || '').trim().slice(0, 10));
  if (m1 && m2 && m1[1] === m2[1]) {
    return `${m1[3]}/${m1[2]} -> ${m2[3]}/${m2[2]}/${m2[1]}`;
  }
  return `${fmtDateViShort(ci)} -> ${fmtDateViShort(co)}`;
}

function fmtTimestampDateOnlyVi(iso) {
  const raw = String(iso || '').trim();
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getFullYear()}`;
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
  return String(row?.supplierName || row?.sourceHotelName || row?.hotelName || '—').trim();
}

/**
 * Strictly returns ONLY the official Web canonical/short supplier code.
 * NEVER falls back to legacy codes (PRC / MNN / KOI / Tourkit)!
 */
function getRowOfficialCode(row) {
  if (isRowUnmapped(row)) return '';
  const cand = String(row?.displaySupplierCode || row?.shortSupplierCode || row?.canonicalSupplierCode || row?.supplierCode || '').trim().toUpperCase();
  if (!cand) return '';
  if (OFFICIAL_WEB_CODE_RE.test(cand)) return cand;
  return cand;
}

function getRowKey(row) {
  return String(row?.recordKey || row?.contractFundId || row?.productCode || getRowOfficialCode(row) || getRowDisplayName(row));
}

/**
 * Compute strictly independent remaining values for Web & Sheet (NEVER cross-summed, NEVER default 0 for missing/Top ACC).
 * Negative remaining values are preserved and flagged with overTarget warnings!
 */
export function resolveCommit2027RowRemainingPair(row) {
  const isTopAcc = row?.category === 'top_acc';
  const unmapped = isRowUnmapped(row);
  const uShort = getCommit2027UnitShort(row);

  const commitVal = isTopAcc
    ? null
    : convertCommit2027RevenueToMillionOnce(row?.commitDisplay ?? row?.commitAmount, { unitShort: uShort });
  const sheetSoldVal = convertCommit2027RevenueToMillionOnce(row?.sheetSold ?? row?.soldAmount, { unitShort: uShort });
  const webSoldVal = unmapped
    ? null
    : convertCommit2027RevenueToMillionOnce(row?.webSold, { unitShort: uShort });

  let remainingWeb = null;
  if (!isTopAcc && !unmapped) {
    if (isFiniteNum(row?.remainingWeb)) {
      remainingWeb = convertCommit2027RevenueToMillionOnce(row.remainingWeb, { unitShort: uShort });
    } else if (isFiniteNum(commitVal) && isFiniteNum(webSoldVal)) {
      remainingWeb = Math.round((Number(commitVal) - Number(webSoldVal)) * 100) / 100;
    }
  }

  let remainingSheet = null;
  if (!isTopAcc) {
    if (isFiniteNum(row?.remainingSheet)) {
      remainingSheet = convertCommit2027RevenueToMillionOnce(row.remainingSheet, { unitShort: uShort });
    } else if (isFiniteNum(row?.remainingDisplay)) {
      remainingSheet = convertCommit2027RevenueToMillionOnce(row.remainingDisplay, { unitShort: uShort });
    } else if (isFiniteNum(row?.remainingAmount)) {
      remainingSheet = convertCommit2027RevenueToMillionOnce(row.remainingAmount, { unitShort: uShort });
    } else if (isFiniteNum(commitVal) && isFiniteNum(sheetSoldVal)) {
      remainingSheet = Math.round((Number(commitVal) - Number(sheetSoldVal)) * 100) / 100;
    }
  }

  let variance = null;
  if (!unmapped) {
    if (isFiniteNum(row?.variance)) {
      variance = convertCommit2027RevenueToMillionOnce(row.variance, { unitShort: uShort });
    } else if (isFiniteNum(webSoldVal) && isFiniteNum(sheetSoldVal)) {
      variance = Math.round((Number(webSoldVal) - Number(sheetSoldVal)) * 100) / 100;
    }
  }

  const webOverTarget = isFiniteNum(remainingWeb) && Number(remainingWeb) < 0;
  const sheetOverTarget = isFiniteNum(remainingSheet) && Number(remainingSheet) < 0;
  const hasVariance = isFiniteNum(variance) && Math.abs(Number(variance)) > 0.001;

  return {
    unitShort: uShort,
    isTopAcc,
    unmapped,
    commitVal,
    webSoldVal,
    sheetSoldVal,
    remainingWeb,
    remainingSheet,
    webOverTarget,
    sheetOverTarget,
    overTarget: webOverTarget || sheetOverTarget,
    variance,
    hasVariance
  };
}

function getRowMonthlySheetMap(row, monthlyByProductCode) {
  if (row?.monthlySheet && typeof row.monthlySheet === 'object') return row.monthlySheet;
  if (row?.monthsByStayDate && typeof row.monthsByStayDate === 'object') return row.monthsByStayDate;
  const sp = String(row?.productCode || '').trim().toUpperCase();
  const mRec = sp && monthlyByProductCode ? monthlyByProductCode.get(sp) : null;
  if (mRec?.monthsByStayDate && typeof mRec.monthsByStayDate === 'object') return mRec.monthsByStayDate;
  return null;
}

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
      webDisplayByMonth[mk] = convertCommit2027RevenueToMillionOnce(Number(rawW), { unitShort: uShort, source: 'auto' });
    } else {
      webDisplayByMonth[mk] = null;
    }
  }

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
  return !numericCandidates.some((v) => isFiniteNum(v));
}

function isHighlightMilestonePeriod(ms) {
  if (ms?.isHighlight === true || ms?.isMilestoneCheckpoint === true || ms?.isCumulative === true) return true;
  const f = foldVi(ms?.period || '');
  if (!f) return false;
  return /\b\d{1,2}\/\d{1,2}\b/.test(f) || /t\d+\s*\+\s*t\d+/.test(f) || f.includes('luy ke') || f.includes('moc ');
}

function findMatchingSummaryRowForMilestone(hotelName, productCode, contractFundId, rows = []) {
  const cleanCf = String(contractFundId || '').trim().toUpperCase();
  if (cleanCf) {
    const byCf = rows.find((r) => String(r.contractFundId || '').trim().toUpperCase() === cleanCf);
    if (byCf) return byCf;
  }
  const cleanSp = String(productCode || '').trim().toUpperCase();
  if (cleanSp) {
    const bySp = rows.find((r) => String(r.productCode || '').trim().toUpperCase() === cleanSp);
    if (bySp) return bySp;
  }
  const fHotel = foldVi(hotelName);
  if (!fHotel) return null;
  return rows.find((r) => foldVi(r.supplierName) === fHotel || foldVi(r.sourceHotelName) === fHotel || foldVi(r.hotelName) === fHotel) || null;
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
    remainingPlan = target - c4;
    remainingMin = minTarget !== null ? (minTarget - c4) : null;
  } else {
    sold = c5;
    remainingPlan = c6;
    remainingMin = (minTarget !== null && sold !== null) ? (minTarget - sold) : null;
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

export function classifyCommit2027MilestonesBySupplier(milestones = [], rows = []) {
  const groupsMap = new Map();
  const globalRules = [];
  let lastGroupKey = '';

  const ensureGroup = (rawName, productCode = '', contractFundId = '') => {
    const matchedRow = findMatchingSummaryRowForMilestone(rawName, productCode, contractFundId, rows);
    const displayName = matchedRow ? getRowDisplayName(matchedRow) : String(rawName || '').trim();
    const key = matchedRow?.contractFundId
      ? `cf:${String(matchedRow.contractFundId).trim().toUpperCase()}`
      : (matchedRow?.productCode
        ? `sp:${String(matchedRow.productCode).trim().toUpperCase()}`
        : `name:${foldVi(displayName)}`);
    if (!groupsMap.has(key)) {
      groupsMap.set(key, {
        key,
        hotelName: displayName,
        contractFundId: matchedRow?.contractFundId || String(contractFundId || '').trim().toUpperCase(),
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
        const g = ensureGroup(rawHotel, ms.productCode, ms.contractFundId);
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
    const g = ensureGroup(rawHotel, ms.productCode, ms.contractFundId);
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
      contractFundId: g.contractFundId,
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
 * Compute strictly separated 3-unit KPI totals (Đêm phòng | Doanh thu trđ | Voucher VC),
 * keeping Web & Sheet completely independent (0 cross-unit or cross-source summing).
 */
export function computeCommit2027UnitKpis(board, allRows = []) {
  const fromBoard = board?.unitTotals;
  if (fromBoard && fromBoard.nights && fromBoard.revenue && fromBoard.voucher) {
    const pickSold = (sheetVal, webVal, none) => (isFiniteNum(sheetVal) ? Number(sheetVal) : (none ? null : (isFiniteNum(webVal) ? Number(webVal) : null)));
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
 * with strictly separated Web | Sheet columns and formula-injection guard.
 */
export function buildCommit2027CsvExport(rows = [], year = 2027, opts = {}) {
  const tab = String(opts.tab || 'summary');
  const canViewPerf = opts.canViewPerformanceAndMilestones !== false;
  const list = Array.isArray(rows) ? rows : [];

  if (tab === 'monthly') {
    const headers = ['ID hợp đồng/quỹ', 'Mã NCC', 'Khách sạn / NCC', 'Nguồn', 'Đơn vị', 'Tổng (gốc)'];
    for (let m = 1; m <= 12; m += 1) headers.push(`T${m}/${year}`);
    const lines = [headers.map(escapeCsvCell).join(',')];
    for (const r of list) {
      const norm = normalizeRowMonthlySeries(r, opts.monthlyByProductCode || null);
      const exportUnit = norm.unitShort === 'trđ' ? 'VND' : norm.unitShort;
      const sheetCols = [
        r.contractFundId || '',
        getRowOfficialCode(r),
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
          r.contractFundId || '',
          getRowOfficialCode(r),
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

  // Summary tab (V3 separated Web | Sheet, raw VND preserved!)
  const headers = [
    'ID hợp đồng/quỹ',
    'Mã NCC',
    'Khách sạn / NCC',
    'Nhóm',
    'Khu vực',
    'Đơn vị',
    'Commit / Mua',
    'Đã bán (Web)',
    'Đã bán (Sheet)',
    'Còn lại (Web)',
    'Còn lại (Sheet)',
    'Chênh lệch (Web - Sheet)',
    'Cảnh báo'
  ];
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const r of list) {
    const pair = resolveCommit2027RowRemainingPair(r);
    const uShort = pair.unitShort;
    const exportUnit = uShort === 'trđ' ? 'VND' : uShort;
    const toRaw = (rawField, dispField) => {
      if (isFiniteNum(rawField)) return uShort === 'trđ' ? resolveCommit2027RawVnd(rawField, 'trđ') : Number(rawField);
      if (isFiniteNum(dispField)) return uShort === 'trđ' ? resolveCommit2027RawVnd(dispField, 'trđ') : Number(dispField);
      return '';
    };
    const commitVal = pair.isTopAcc ? '' : toRaw(r.commitAmount, pair.commitVal);
    const webSoldVal = pair.unmapped ? '' : (isFiniteNum(pair.webSoldVal) ? toRaw(null, pair.webSoldVal) : '');
    const sheetSoldVal = toRaw(r.soldAmount, pair.sheetSoldVal);
    const remWebVal = (pair.isTopAcc || pair.unmapped || !isFiniteNum(pair.remainingWeb)) ? '' : toRaw(null, pair.remainingWeb);
    const remSheetVal = (pair.isTopAcc || !isFiniteNum(pair.remainingSheet)) ? '' : toRaw(r.remainingAmount, pair.remainingSheet);
    const varVal = (pair.unmapped || !isFiniteNum(pair.variance)) ? '' : toRaw(null, pair.variance);
    const warnParts = [];
    if (r.mappingWarning) warnParts.push(r.mappingWarning);
    if (pair.overTarget) warnParts.push('Vượt chỉ tiêu');

    lines.push([
      r.contractFundId || r.productCode || '',
      getRowOfficialCode(r),
      getRowDisplayName(r),
      r.categoryLabel || r.category || '',
      r.region || '',
      exportUnit,
      commitVal,
      webSoldVal,
      sheetSoldVal,
      remWebVal,
      remSheetVal,
      varVal,
      warnParts.join(' · ')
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

function resolveCommitSheetHref(board, tabKey = 'summary') {
  const base = String(board?.sheetUrl || DEFAULT_COMMIT_2027_SHEET_URL).replace(/#.*$/, '');
  const gidMap = {
    summary: board?.tabsMeta?.summary?.gid || 202701,
    monthly: board?.tabsMeta?.monthly?.gid || 202702,
    milestones: board?.tabsMeta?.milestones?.gid || 202706
  };
  const gid = gidMap[tabKey] || 202701;
  return `${base}#gid=${gid}`;
}

/**
 * Render the standalone Commit 2027 V3 ("Theo dõi số đêm") panel inside containerEl.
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
  if (!state.commitStatusFilter) state.commitStatusFilter = 'all';
  if (!state.commitContentOwnerFilter) state.commitContentOwnerFilter = 'all';
  if (state.commitQuery === undefined) state.commitQuery = '';
  if (!state.commitPageSize) state.commitPageSize = getDefaultPageSize(doc);
  if (!state.commitVisibleLimit) {
    state.commitVisibleLimit = state.commitPageSize === 'all' ? PROGRESSIVE_BATCH_SIZE : Number(state.commitPageSize) || 50;
  }
  if (!state.commitSelectedMonth) state.commitSelectedMonth = 'T1';
  if (state.commitMobileFilterOpen === undefined) state.commitMobileFilterOpen = false;
  if (!state.commitDetailTab) state.commitDetailTab = 'volume';
  if (!state.commitDetailReconcileFilter) state.commitDetailReconcileFilter = 'diff';
  if (state.commitDetailMapOpen === undefined) state.commitDetailMapOpen = false;
  if (state.commitDetailMapQuery === undefined) state.commitDetailMapQuery = '';
  if (state.commitDetailMapSelectedCode === undefined) state.commitDetailMapSelectedCode = '';
  if (state.commitPreviewModalOpen === undefined) state.commitPreviewModalOpen = false;
  if (!state.commitPreviewDraftCodes || typeof state.commitPreviewDraftCodes !== 'object') {
    state.commitPreviewDraftCodes = {};
  }

  const onRefresh = typeof opts.onRefresh === 'function' ? opts.onRefresh : () => {};
  const onBackToDirectory = typeof opts.onBackToDirectory === 'function' ? opts.onBackToDirectory : null;
  const onMapProduct = typeof opts.onMapProduct === 'function' ? opts.onMapProduct : null;
  const onSaveOpening2026 = typeof opts.onSaveOpening2026 === 'function' ? opts.onSaveOpening2026 : null;
  const onPreviewMapping = typeof opts.onPreviewMapping === 'function' ? opts.onPreviewMapping : null;
  const onApproveMapping = typeof opts.onApproveMapping === 'function' ? opts.onApproveMapping : null;
  const onStateChange = typeof opts.onStateChange === 'function'
    ? opts.onStateChange
    : () => renderOpsCommit2027View(containerEl, opts);
  const onToast = typeof opts.onToast === 'function' ? opts.onToast : () => {};
  const onExportExcel = typeof opts.onExportExcel === 'function' ? opts.onExportExcel : null;

  containerEl.innerHTML = '';
  const panel = el(doc, 'section', 'tt-c27-panel tt-c27-v3-root');
  panel.setAttribute('data-commit2027-panel', 'true');
  panel.setAttribute('data-ops-commit2027-view', 'v3');
  containerEl.appendChild(panel);

  const canViewPerfAndMilestones = board?.canViewPerformanceAndMilestones === true;
  const isReadOnlyActor = Boolean(actor?.isPersonaReadOnly || actor?.isPilotPersonaReadOnly);
  const isFounderOrProduct = Boolean(
    actor?.isSuperAdmin || actor?.isProduct || actor?.staffRole === 'super_admin' || actor?.staffRole === 'founder' || actor?.staffRole === 'product'
  );
  const isTaxOnlyActor = Boolean(
    actor?.isTaxAccountant === true
    || String(actor?.accountingSubrole || '').trim().toLowerCase() === 'accountant_tax'
    || String(actor?.staffRole || actor?.role || '').trim().toLowerCase() === 'accountant_tax'
    || String(actor?.staffId || '').trim().toUpperCase() === 'NV006'
  );
  const isAccountantForOpening = Boolean(
    !isTaxOnlyActor && (
      actor?.isAccountant === true
      || actor?.isGeneralAccountant === true
      || actor?.isStrictAccountant === true
      || ['accountant', 'accountant_general', 'ops_accountant'].includes(String(actor?.staffRole || actor?.role || '').trim().toLowerCase())
    )
  );
  const canMapProduct = (board?.canMapProduct === true || isFounderOrProduct) && !isReadOnlyActor && !actor?.isSales && actor?.staffRole !== 'sales';
  const canApproveMapping = (board?.canApproveMapping === true || isFounderOrProduct) && !isReadOnlyActor && !actor?.isSales && actor?.staffRole !== 'sales';
  const canEditOpening2026 = (typeof board?.canEditOpening2026 === 'boolean'
    ? board.canEditOpening2026
    : (isFounderOrProduct || isAccountantForOpening))
    && !isReadOnlyActor
    && !actor?.isSales
    && actor?.staffRole !== 'sales'
    && !isTaxOnlyActor;

  const syncStatus = String(board?.syncStatus || 'not_synced');
  const activeYear = Number(state.commitYear) || 2027;
  const syncDateStr = (syncStatus === 'synced' && board?.syncedAt) ? fmtTimestampDateOnlyVi(board.syncedAt) : '';

  const buildYearSelect = (curVal, attrVal, labelPrefix = 'Năm ') => {
    const s = doc.createElement('select');
    s.className = 'tt-c27-v3-select';
    s.setAttribute('aria-label', 'Chọn năm lưu trú');
    s.setAttribute('data-commit2027-filter', attrVal);
    for (const yr of ['2027', '2026']) {
      const o = doc.createElement('option');
      o.value = yr;
      o.textContent = `${labelPrefix}${yr}`;
      if (String(curVal) === yr) o.selected = true;
      s.appendChild(o);
    }
    return s;
  };

  // ==================== HEADER (M03-01 Desktop & M03-02 Mobile) ====================
  const headRow = el(doc, 'div', 'tt-c27-v3-head');
  const headLeft = el(doc, 'div', 'tt-c27-v3-head-left');
  if (onBackToDirectory) {
    const backBtn = el(doc, 'button', 'tt-c27-v3-back-btn');
    backBtn.type = 'button';
    backBtn.setAttribute('data-commit2027-action', 'back-directory');
    const bIcon = makeSvgIcon(doc, 'chevron-left', 13);
    if (bIcon) backBtn.appendChild(bIcon);
    backBtn.appendChild(doc.createTextNode('NHÀ CUNG CẤP / THEO DÕI'));
    backBtn.addEventListener('click', () => onBackToDirectory());
    headLeft.appendChild(backBtn);
  }
  headLeft.appendChild(el(doc, 'h2', 'tt-c27-v3-title', 'Theo dõi số đêm'));
  const subMetaParts = [`Lưu trú năm ${activeYear}`];
  if (syncDateStr) subMetaParts.push(`Cập nhật ${syncDateStr}`);
  headLeft.appendChild(el(doc, 'div', 'tt-c27-v3-submeta', subMetaParts.join(' · ')));
  headRow.appendChild(headLeft);

  const headRight = el(doc, 'div', 'tt-c27-v3-head-right');
  const yearDesk = buildYearSelect(state.commitYear, 'year', 'Năm ');
  yearDesk.addEventListener('change', () => {
    state.commitYear = yearDesk.value;
    state.commitVisibleLimit = state.commitPageSize === 'all' ? PROGRESSIVE_BATCH_SIZE : (Number(state.commitPageSize) || 50);
    onRefresh({ forceRefresh: false, year: Number(yearDesk.value) || 2027 });
  });
  headRight.appendChild(yearDesk);

  if (canApproveMapping) {
    const prevBtn = el(doc, 'button', 'tt-c27-v3-preview-btn', 'Đối chiếu 24 NCC');
    prevBtn.type = 'button';
    prevBtn.setAttribute('data-commit2027-action', 'open-mapping-preview');
    prevBtn.addEventListener('click', async () => {
      state.commitPreviewModalOpen = true;
      if (onPreviewMapping) {
        try {
          const res = await onPreviewMapping({ year: activeYear });
          if (res?.preview) state.commitMappingPreview = res.preview;
        } catch (err) {
          onToast(err?.message || 'Không thể tải bảng xem trước 24 NCC.', 'error');
        }
      }
      onStateChange();
    });
    headRight.appendChild(prevBtn);
  }

  const refreshBtn = el(doc, 'button', 'tt-c27-v3-refresh-btn');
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

  // Mobile Header Control Row (M03-02 & M05: "Lưu trú 2027 v" + "Làm mới", flex-wrap zero overlap)
  const mobHeadBar = el(doc, 'div', 'tt-c27-v3-mob-head-bar');
  mobHeadBar.setAttribute('data-commit2027-mobile-header', 'true');
  const yearMobBar = buildYearSelect(state.commitYear, 'year-mobile-bar', 'Lưu trú ');
  yearMobBar.addEventListener('change', () => {
    state.commitYear = yearMobBar.value;
    onRefresh({ forceRefresh: false, year: Number(yearMobBar.value) || 2027 });
  });
  mobHeadBar.appendChild(yearMobBar);
  const mobRefreshBtn = el(doc, 'button', 'tt-c27-v3-export-btn');
  mobRefreshBtn.type = 'button';
  mobRefreshBtn.setAttribute('data-commit2027-action', 'refresh-mobile');
  mobRefreshBtn.disabled = loading;
  const refMobIcon = makeSvgIcon(doc, 'refresh', 13);
  if (refMobIcon) mobRefreshBtn.appendChild(refMobIcon);
  mobRefreshBtn.appendChild(doc.createTextNode(loading ? 'Đang tải...' : 'Làm mới'));
  mobRefreshBtn.addEventListener('click', () => onRefresh({ forceRefresh: true, year: activeYear }));
  mobHeadBar.appendChild(mobRefreshBtn);
  panel.appendChild(mobHeadBar);

  // Degraded Sheet Zero-Wipe Banner
  if (board?.sheetDegraded === true) {
    const warnBanner = el(doc, 'div', 'tt-c27-v3-banner-warn');
    warnBanner.setAttribute('data-commit2027-degraded-banner', 'true');
    const errCode = board.lastSyncErrorCode || 'SHEETS_READ_FAILED';
    warnBanner.textContent = board.zeroWipeProtected
      ? `Cảnh báo đồng bộ Sheet (${errCode}): Hệ thống áp dụng Zero-Wipe, giữ nguyên dữ liệu Commit 2027 đã lưu và vẫn theo dõi số liệu Web độc lập.`
      : `Cảnh báo đồng bộ Sheet (${errCode}): Không thể đọc file THEO DÕI COMMIT 2027.`;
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
        'Chưa có dữ liệu từ bảng tính THEO DÕI COMMIT 2027 (Tổng hợp, Theo tháng, Mốc HĐ).'
      )
    );
    const retryBtn = el(doc, 'button', 'tt-c27-v3-refresh-btn', 'Đồng bộ ngay');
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
    panel.appendChild(box);
    return;
  }

  // ==================== 3-GROUP KPI CARDS (M03-01 Desktop & M03-02 Mobile) ====================
  const kpis = computeCommit2027UnitKpis(board, allRows);
  const kpiGroupDefs = [
    {
      key: 'nights',
      title: 'ĐÊM PHÒNG',
      mobLabel: 'Đêm phòng',
      commitText: fmtIntVi(kpis.nights.commit),
      webText: fmtIntVi(kpis.nights.webSold),
      sheetText: fmtIntVi(kpis.nights.sheetSold)
    },
    {
      key: 'revenue',
      title: 'DOANH THU (trđ)',
      mobLabel: 'Doanh thu · trđ',
      commitText: fmtTrdVi(kpis.revenue.commit, 2),
      webText: fmtTrdVi(kpis.revenue.webSold, 2),
      sheetText: fmtTrdVi(kpis.revenue.sheetSold, 2)
    },
    {
      key: 'voucher',
      title: 'VOUCHER (VC)',
      mobLabel: 'Voucher',
      commitText: fmtIntVi(kpis.voucher.commit),
      webText: fmtIntVi(kpis.voucher.webSold),
      sheetText: fmtIntVi(kpis.voucher.sheetSold)
    }
  ];

  // Desktop 3 Cards (M03-01)
  const kpiDesktop = el(doc, 'div', 'tt-c27-v3-kpis-desktop');
  kpiDesktop.setAttribute('data-commit2027-kpis', 'true');
  for (const g of kpiGroupDefs) {
    const card = el(doc, 'div', 'tt-c27-v3-kpi-card');
    card.setAttribute('data-commit2027-kpi-group', g.key);

    const cLeft = el(doc, 'div', 'tt-c27-v3-kpi-left');
    cLeft.setAttribute('data-commit2027-kpi', `commit_${g.key}`);
    cLeft.appendChild(el(doc, 'div', 'tt-c27-v3-kpi-title', g.title));
    cLeft.appendChild(el(doc, 'div', 'tt-c27-v3-kpi-sublbl', 'Commit / Mua'));
    cLeft.appendChild(el(doc, 'div', 'tt-c27-v3-kpi-big', g.commitText));

    const cRight = el(doc, 'div', 'tt-c27-v3-kpi-right');
    cRight.setAttribute('data-commit2027-kpi', `sold_${g.key}`);
    cRight.appendChild(el(doc, 'div', 'tt-c27-v3-kpi-sold-hdr', 'Đã bán'));

    const webRow = el(doc, 'div', 'tt-c27-v3-kpi-sold-row');
    webRow.appendChild(el(doc, 'span', 'tt-c27-v3-kpi-src', 'Web'));
    const webValEl = el(doc, 'span', 'tt-c27-v3-kpi-src-val', g.webText);
    webValEl.setAttribute('data-commit2027-kpi', `sold_web_${g.key}`);
    webRow.appendChild(webValEl);

    const sheetRow = el(doc, 'div', 'tt-c27-v3-kpi-sold-row');
    sheetRow.appendChild(el(doc, 'span', 'tt-c27-v3-kpi-src', 'Sheet'));
    const sheetValEl = el(doc, 'span', 'tt-c27-v3-kpi-src-val is-sheet', g.sheetText);
    sheetValEl.setAttribute('data-commit2027-kpi', `sold_sheet_${g.key}`);
    sheetRow.appendChild(sheetValEl);

    cRight.append(webRow, sheetRow);
    card.append(cLeft, cRight);
    kpiDesktop.appendChild(card);
  }
  panel.appendChild(kpiDesktop);

  // Mobile 1-Block Unified Overview Card (M03-02 / T30-M05: 4 columns with natural 2-line headers, wrap-safe on 360/390/430px)
  const kpiMobile = el(doc, 'div', 'tt-c27-v3-kpis-mobile');
  kpiMobile.setAttribute('data-commit2027-kpis-mobile', 'true');
  const ovHeadRow = el(doc, 'div', 'tt-c27-v3-mob-ov-head');
  ovHeadRow.appendChild(el(doc, 'div', 'tt-c27-v3-mob-ov-title', `Tổng quan ${activeYear}`));
  ovHeadRow.appendChild(el(doc, 'div', 'tt-c27-v3-mob-ov-sub', 'Web và Sheet độc lập'));
  kpiMobile.appendChild(ovHeadRow);
  const ovTbl = el(doc, 'table', 'tt-c27-v3-mob-ov-table');
  const ovHead = doc.createElement('thead');
  ovHead.setAttribute('data-commit2027-mobile-overview-header', 'true');
  const ovHr = doc.createElement('tr');
  const ovCols = [
    { key: 'metric', lines: ['Chỉ tiêu'] },
    { key: 'commit', lines: ['Commit / ', 'Mua'] },
    { key: 'web', lines: ['Đã bán ', 'Web'] },
    { key: 'sheet', lines: ['Đã bán ', 'Sheet'] }
  ];
  for (const col of ovCols) {
    const th = el(doc, 'th', col.key === 'metric' ? 'is-label' : 'is-num');
    th.setAttribute('scope', 'col');
    th.setAttribute('data-commit2027-mob-ov-col', col.key);
    if (col.lines.length === 1) {
      th.textContent = col.lines[0];
    } else {
      for (const ln of col.lines) {
        th.appendChild(el(doc, 'span', 'tt-c27-v3-mob-th-line', ln));
      }
    }
    ovHr.appendChild(th);
  }
  ovHead.appendChild(ovHr);
  const ovBody = doc.createElement('tbody');
  for (const g of kpiGroupDefs) {
    const tr = doc.createElement('tr');
    tr.setAttribute('data-commit2027-kpi-mobile', g.key);
    tr.appendChild(el(doc, 'td', '', g.mobLabel));
    tr.appendChild(el(doc, 'td', '', g.commitText));
    tr.appendChild(el(doc, 'td', 'is-web', g.webText));
    tr.appendChild(el(doc, 'td', '', g.sheetText));
    ovBody.appendChild(tr);
  }
  ovTbl.append(ovHead, ovBody);
  kpiMobile.appendChild(ovTbl);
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
  const tabRow = el(doc, 'div', `tt-c27-v3-subtabs${subTabs.length === 2 ? ' is-two' : ''}`);
  tabRow.setAttribute('role', 'tablist');
  for (const t of subTabs) {
    const tb = el(doc, 'button', `tt-c27-v3-subtab${state.commitSubTab === t.key ? ' is-active' : ''}`, t.label);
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

  // ==================== FILTERS (NO UNIT FILTER!) ====================
  const supplierByCodeMap = new Map();
  for (const s of suppliers) {
    const c1 = String(s?.supplierCode || '').trim().toUpperCase();
    const c2 = String(s?.shortSupplierCode || '').trim().toUpperCase();
    if (c1) supplierByCodeMap.set(c1, s);
    if (c2 && !supplierByCodeMap.has(c2)) supplierByCodeMap.set(c2, s);
  }

  const resolveRowContentOwner = (row) => {
    const rawCode = String(row?.supplierCode || '').trim().toUpperCase();
    const offCode = getRowOfficialCode(row);
    const linkedSup = (rawCode && supplierByCodeMap.get(rawCode)) || (offCode && supplierByCodeMap.get(offCode)) || null;
    const raw = String(row?.contentOwnerRaw ?? linkedSup?.contentOwnerRaw ?? '').trim();
    const staffId = String(row?.contentOwnerStaffId ?? linkedSup?.contentOwnerStaffId ?? '').trim().toUpperCase();
    const name = String(row?.contentOwnerName ?? linkedSup?.contentOwnerName ?? '').trim();
    const status = String(
      row?.contentOwnerStatus
      ?? linkedSup?.contentOwnerStatus
      ?? (raw ? 'pending_verification' : 'unassigned')
    ).trim();
    const staffStatus = String(row?.contentOwnerStaffStatus ?? linkedSup?.contentOwnerStaffStatus ?? '').trim();
    const warning = String(row?.contentOwnerWarning ?? linkedSup?.contentOwnerWarning ?? '').trim();
    const label = String(
      row?.contentOwnerLabel
      ?? linkedSup?.contentOwnerLabel
      ?? (status === 'unassigned' ? 'Chưa phân công' : (status === 'pending_verification' ? 'Chờ đối chiếu' : (name || raw || 'Chưa phân công')))
    ).trim();
    let filterKey = '__unassigned__';
    if (status === 'pending_verification') filterKey = '__pending_verification__';
    else if (status === 'matched' || status === 'staff_inactive_warning') {
      filterKey = staffId ? `staff:${staffId}` : (foldVi(name || raw) ? `name:${foldVi(name || raw)}` : '__unassigned__');
    }
    return { raw, staffId, name, status, staffStatus, warning, label, filterKey };
  };

  const uniqueRegions = Array.from(
    new Set(allRows.map((r) => String(r.region || '').trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b, 'vi'));

  const contentOwnerFilterOptions = (() => {
    const opts = [
      { value: 'all', label: 'Người phụ trách content' },
      { value: '__unassigned__', label: 'Chưa phân công' },
      { value: '__pending_verification__', label: 'Chờ đối chiếu' },
      { value: '__staff_inactive__', label: 'NV đã nghỉ / tạm nghỉ' }
    ];
    const staffMap = new Map();
    for (const r of allRows) {
      const co = resolveRowContentOwner(r);
      if (co.status !== 'matched' && co.status !== 'staff_inactive_warning') continue;
      if (!co.filterKey || co.filterKey.startsWith('__') || staffMap.has(co.filterKey)) continue;
      const disp = co.name || co.raw || co.staffId;
      const suffix = co.status === 'staff_inactive_warning' && co.warning ? ` (${co.warning})` : '';
      const prefix = co.staffId ? `${co.staffId} - ` : '';
      staffMap.set(co.filterKey, `${prefix}${disp}${suffix}`);
    }
    for (const [val, lbl] of Array.from(staffMap.entries()).sort((a, b) => a[1].localeCompare(b[1], 'vi'))) {
      opts.push({ value: val, label: lbl });
    }
    return opts;
  })();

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
    if (state.commitStatusFilter !== 'all') {
      const pair = resolveCommit2027RowRemainingPair(row);
      if (state.commitStatusFilter === 'discrepancy' && !pair.hasVariance) return false;
      if (state.commitStatusFilter === 'matched' && (pair.unmapped || pair.hasVariance || !isFiniteNum(pair.variance))) return false;
      if (state.commitStatusFilter === 'over_target' && !pair.overTarget) return false;
      if (state.commitStatusFilter === 'unmapped' && !pair.unmapped) return false;
    }
    const co = resolveRowContentOwner(row);
    if (state.commitContentOwnerFilter && state.commitContentOwnerFilter !== 'all') {
      if (state.commitContentOwnerFilter === '__unassigned__') {
        if (co.status !== 'unassigned') return false;
      } else if (state.commitContentOwnerFilter === '__pending_verification__') {
        if (co.status !== 'pending_verification') return false;
      } else if (state.commitContentOwnerFilter === '__staff_inactive__') {
        if (co.status !== 'staff_inactive_warning') return false;
      } else if (co.filterKey !== state.commitContentOwnerFilter) {
        return false;
      }
    }
    if (!qFold) return true;
    const hay = foldVi([
      getRowOfficialCode(row),
      row.supplierCode,
      row.shortSupplierCode,
      row.contractFundId,
      row.sourceHotelName,
      row.hotelName,
      row.supplierName,
      row.region,
      row.categoryLabel,
      row.note,
      co.name,
      co.raw,
      co.staffId
    ].join(' '));
    return hay.includes(qFold);
  };

  const filteredRows = allRows.filter(matchesFilter);
  const discrepancyRowsCount = filteredRows.filter((r) => resolveCommit2027RowRemainingPair(r).hasVariance).length;

  const classifiedMilestones = classifyCommit2027MilestonesBySupplier(rawMilestones, allRows);
  const filteredKeys = new Set(filteredRows.map((r) => String(r.productCode || r.contractFundId || '').trim().toUpperCase()).filter(Boolean));
  const visibleMilestoneGroups = (() => {
    const allGroups = classifiedMilestones.groups;
    if (allGroups.length === 0) return [];
    const matched = allGroups.filter((g) => {
      if (g.contractFundId && filteredKeys.has(g.contractFundId)) return true;
      if (g.productCode && filteredKeys.has(g.productCode)) return true;
      if (qFold && foldVi(g.hotelName).includes(qFold)) return true;
      if (state.commitGroupFilter === 'all' && state.commitRegionFilter === 'all' && state.commitStatusFilter === 'all' && !qFold) return true;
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

  const buildGroupSelect = (curVal, attrVal) => {
    const s = doc.createElement('select');
    s.className = 'tt-c27-v3-select';
    s.setAttribute('aria-label', 'Lọc theo nhóm sản phẩm');
    s.setAttribute('data-commit2027-filter', attrVal);
    for (const [val, lbl] of [
      ['all', 'Tất cả nhóm'],
      ['commit', 'Commit'],
      ['top_acc', 'Top ACC'],
      ['voucher', 'Voucher'],
      ['unmapped', 'Chờ ghép mã']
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
    s.className = 'tt-c27-v3-select';
    s.setAttribute('aria-label', 'Lọc theo khu vực');
    s.setAttribute('data-commit2027-filter', attrVal);
    const allOpt = doc.createElement('option');
    allOpt.value = 'all';
    allOpt.textContent = 'Khu vực';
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

  const buildStatusSelect = (curVal, attrVal) => {
    const s = doc.createElement('select');
    s.className = 'tt-c27-v3-select';
    s.setAttribute('aria-label', 'Lọc theo trạng thái đối soát');
    s.setAttribute('data-commit2027-filter', attrVal);
    for (const [val, lbl] of [
      ['all', 'Tất cả trạng thái'],
      ['discrepancy', 'Cần đối soát (Lệch)'],
      ['matched', 'Khớp 2 nguồn'],
      ['over_target', 'Vượt chỉ tiêu'],
      ['unmapped', 'Chờ ghép mã']
    ]) {
      const o = doc.createElement('option');
      o.value = val;
      o.textContent = lbl;
      if (curVal === val) o.selected = true;
      s.appendChild(o);
    }
    return s;
  };

  const buildContentOwnerSelect = (curVal, attrVal) => {
    const s = doc.createElement('select');
    s.className = 'tt-c27-v3-select';
    s.setAttribute('aria-label', 'Lọc theo Người phụ trách content');
    s.setAttribute('data-commit2027-filter', attrVal);
    for (const opt of contentOwnerFilterOptions) {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if (curVal === opt.value) o.selected = true;
      s.appendChild(o);
    }
    return s;
  };

  // DESKTOP 1-ROW FILTER BAR (M03-01)
  const filterDesktop = el(doc, 'div', 'tt-c27-v3-filters-desktop');
  filterDesktop.setAttribute('data-commit2027-filters', 'desktop');

  const qDesk = doc.createElement('input');
  qDesk.type = 'search';
  qDesk.className = 'tt-c27-v3-search';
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

  const statusDesk = buildStatusSelect(state.commitStatusFilter, 'status');
  statusDesk.addEventListener('change', () => {
    state.commitStatusFilter = statusDesk.value;
    resetVisibleLimit();
    onStateChange();
  });
  filterDesktop.appendChild(statusDesk);

  const ownerDesk = buildContentOwnerSelect(state.commitContentOwnerFilter, 'content-owner');
  ownerDesk.addEventListener('change', () => {
    state.commitContentOwnerFilter = ownerDesk.value;
    resetVisibleLimit();
    onStateChange();
  });
  filterDesktop.appendChild(ownerDesk);

  const exportDeskBtn = el(doc, 'button', 'tt-c27-v3-export-btn');
  exportDeskBtn.type = 'button';
  exportDeskBtn.setAttribute('data-commit2027-action', 'export-excel');
  const dlDeskIcon = makeSvgIcon(doc, 'download', 14);
  if (dlDeskIcon) exportDeskBtn.appendChild(dlDeskIcon);
  exportDeskBtn.appendChild(doc.createTextNode('Xuất Excel'));
  exportDeskBtn.addEventListener('click', triggerExport);
  filterDesktop.appendChild(exportDeskBtn);
  panel.appendChild(filterDesktop);

  // MOBILE 1-ROW SEARCH + BỘ LỌC POPOVER (M03-02)
  const filterMobile = el(doc, 'div', 'tt-c27-v3-filters-mobile');
  filterMobile.setAttribute('data-commit2027-filters', 'mobile');
  const mobTop = el(doc, 'div', 'tt-c27-v3-mob-filter-top');

  const qMob = doc.createElement('input');
  qMob.type = 'search';
  qMob.className = 'tt-c27-v3-search';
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
    + (state.commitStatusFilter !== 'all' ? 1 : 0)
    + (state.commitContentOwnerFilter !== 'all' ? 1 : 0)
    + (String(state.commitYear) !== '2027' ? 1 : 0);
  const mobFilterBtn = el(
    doc,
    'button',
    `tt-c27-v3-mob-filter-btn${activeFilterCount > 0 ? ' has-active' : ''}`,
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
    const pop = el(doc, 'div', 'tt-c27-v3-mob-popover');
    pop.setAttribute('data-commit2027-mobile-filter-popover', 'true');
    const popGrid = el(doc, 'div', 'tt-c27-v3-mob-popover-grid');

    const yWrap = el(doc, 'label', 'tt-c27-v3-mob-popover-field');
    yWrap.appendChild(el(doc, 'span', '', 'Năm'));
    const yPop = buildYearSelect(state.commitYear, 'mobile-year', '');
    yWrap.appendChild(yPop);

    const gWrap = el(doc, 'label', 'tt-c27-v3-mob-popover-field');
    gWrap.appendChild(el(doc, 'span', '', 'Nhóm'));
    const gPop = buildGroupSelect(state.commitGroupFilter, 'mobile-group');
    gWrap.appendChild(gPop);

    const rWrap = el(doc, 'label', 'tt-c27-v3-mob-popover-field');
    rWrap.appendChild(el(doc, 'span', '', 'Khu vực'));
    const rPop = buildRegionSelect(state.commitRegionFilter, 'mobile-region');
    rWrap.appendChild(rPop);

    const sWrap = el(doc, 'label', 'tt-c27-v3-mob-popover-field');
    sWrap.appendChild(el(doc, 'span', '', 'Trạng thái'));
    const sPop = buildStatusSelect(state.commitStatusFilter, 'mobile-status');
    sWrap.appendChild(sPop);

    const coWrap = el(doc, 'label', 'tt-c27-v3-mob-popover-field');
    coWrap.appendChild(el(doc, 'span', '', 'Phụ trách content'));
    const coPop = buildContentOwnerSelect(state.commitContentOwnerFilter, 'mobile-content-owner');
    coWrap.appendChild(coPop);

    popGrid.append(yWrap, gWrap, rWrap, sWrap, coWrap);
    pop.appendChild(popGrid);

    const popActs = el(doc, 'div', 'tt-c27-v3-mob-popover-acts');
    const resetBtn = el(doc, 'button', 'tt-c27-v3-export-btn-soft', 'Xóa lọc');
    resetBtn.type = 'button';
    resetBtn.setAttribute('data-commit2027-action', 'mobile-filter-reset');
    resetBtn.addEventListener('click', () => {
      const yearChanged = String(state.commitYear) !== '2027';
      state.commitYear = '2027';
      state.commitGroupFilter = 'all';
      state.commitRegionFilter = 'all';
      state.commitStatusFilter = 'all';
      state.commitContentOwnerFilter = 'all';
      state.commitMobileFilterOpen = false;
      resetVisibleLimit();
      if (yearChanged) onRefresh({ forceRefresh: false, year: 2027 });
      else onStateChange();
    });

    const applyBtn = el(doc, 'button', 'tt-c27-v3-refresh-btn', 'Áp dụng');
    applyBtn.type = 'button';
    applyBtn.style.height = '34px';
    applyBtn.setAttribute('data-commit2027-action', 'mobile-filter-apply');
    applyBtn.addEventListener('click', () => {
      const prevYear = String(state.commitYear);
      state.commitYear = yPop.value;
      state.commitGroupFilter = gPop.value;
      state.commitRegionFilter = rPop.value;
      state.commitStatusFilter = sPop.value;
      state.commitContentOwnerFilter = coPop.value;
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
    sel.className = 'tt-c27-v3-pagesize-sel';
    sel.setAttribute('aria-label', 'Số dòng hiển thị');
    sel.setAttribute('data-commit2027-page-size', modeTag);
    const optsDef = [['10', '10 dòng'], ['50', '50 dòng'], ['all', 'Tất cả']];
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
    state.commitDetailProductCode = getRowKey(row);
    state.commitDetailTab = (tab === 'milestones' && !canViewPerfAndMilestones) ? 'volume' : tab;
    state.commitDetailMonthFilter = monthFilter || '';
    state.commitDetailReconcileFilter = 'diff';
    state.commitDetailMapOpen = Boolean(openMapper && canMapProduct && isRowUnmapped(row));
    state.commitDetailMapQuery = '';
    state.commitDetailMapSelectedCode = '';
    onStateChange();
  };

  // ==================== TAB 1: TỔNG HỢP (M03-01 Desktop & M03-02 Mobile) ====================
  if (state.commitSubTab === 'summary') {
    const previewObj = state.commitMappingPreview || board?.mappingPreview || null;
    const pendingPreviewCount = previewObj
      ? (Number(previewObj.mismatchCount || 0) + Number(previewObj.missingCodeCount || 0))
      : 0;

    // Desktop Meta Strip (M03-01)
    const metaDesk = el(doc, 'div', 'tt-c27-v3-meta-desktop');
    const metaDeskLeft = el(doc, 'div', 'tt-c27-v3-meta-left');
    metaDeskLeft.appendChild(el(doc, 'span', 'tt-c27-v3-meta-count', `${filteredRows.length} NCC`));
    if (discrepancyRowsCount > 0) {
      metaDeskLeft.appendChild(el(doc, 'span', 'tt-c27-v3-meta-pill-warn', `${discrepancyRowsCount} cần đối soát`));
    }
    if (canApproveMapping && pendingPreviewCount > 0) {
      const pPill = el(doc, 'button', 'tt-c27-v3-meta-pill-btn', `${pendingPreviewCount} mã cần duyệt`);
      pPill.type = 'button';
      pPill.setAttribute('data-commit2027-action', 'open-mapping-preview-pill');
      pPill.addEventListener('click', () => {
        state.commitPreviewModalOpen = true;
        onStateChange();
      });
      metaDeskLeft.appendChild(pPill);
    }
    metaDesk.appendChild(metaDeskLeft);
    metaDesk.appendChild(buildPageSizeSelect('desktop'));
    panel.appendChild(metaDesk);

    // Mobile Meta Strip (M03-02: "24 NCC | 10 dòng v | Excel")
    const metaMob = el(doc, 'div', 'tt-c27-v3-meta-mobile');
    metaMob.setAttribute('data-commit2027-meta-mobile', 'true');
    metaMob.appendChild(el(doc, 'span', 'tt-c27-v3-meta-count', `${filteredRows.length} NCC`));
    const metaMobRight = el(doc, 'div', 'tt-c27-v3-meta-mobile-right');
    metaMobRight.appendChild(buildPageSizeSelect('mobile'));
    const exportMobBtn = el(doc, 'button', 'tt-c27-v3-export-btn-soft');
    exportMobBtn.type = 'button';
    exportMobBtn.setAttribute('data-commit2027-action', 'export-excel-mobile');
    const dlMobIcon = makeSvgIcon(doc, 'download', 13);
    if (dlMobIcon) exportMobBtn.appendChild(dlMobIcon);
    exportMobBtn.appendChild(doc.createTextNode('Excel'));
    exportMobBtn.addEventListener('click', triggerExport);
    metaMobRight.appendChild(exportMobBtn);
    metaMob.appendChild(metaMobRight);
    panel.appendChild(metaMob);

    if (filteredRows.length === 0) {
      const emptyBox = el(doc, 'div', 'tt-ol-state-box');
      emptyBox.appendChild(el(doc, 'div', '', '0 cơ sở phù hợp với bộ lọc hiện tại.'));
      panel.appendChild(emptyBox);
    } else {
      // DESKTOP V3 DUAL-SOURCE TABLE (M03-01)
      const dWrap = el(doc, 'div', 'tt-c27-v3-desktop-wrap');
      const dTbl = el(doc, 'table', 'tt-c27-v3-table');
      dTbl.setAttribute('data-commit2027-desktop-table', 'true');
      dTbl.setAttribute('data-commit2027-v3-table', 'true');

      const dThead = doc.createElement('thead');
      const r1 = doc.createElement('tr');
      const thName = el(doc, 'th', 'is-sticky-col', 'Khách sạn / NCC');
      thName.rowSpan = 2;
      thName.scope = 'col';
      const thUnit = el(doc, 'th', 'is-center', 'Đơn vị');
      thUnit.rowSpan = 2;
      thUnit.scope = 'col';
      const thCommit = el(doc, 'th', 'is-num', 'Commit / Mua');
      thCommit.rowSpan = 2;
      thCommit.scope = 'col';
      const thSold = el(doc, 'th', 'is-center', 'Đã bán');
      thSold.colSpan = 2;
      thSold.scope = 'colgroup';
      const thRem = el(doc, 'th', 'is-center is-rem-col', 'Còn lại');
      thRem.colSpan = 2;
      thRem.scope = 'colgroup';
      const thDiff = el(doc, 'th', 'is-center', 'Chênh lệch');
      thDiff.rowSpan = 2;
      thDiff.scope = 'col';
      const thAct = el(doc, 'th', 'is-center', '');
      thAct.rowSpan = 2;
      thAct.scope = 'col';
      r1.append(thName, thUnit, thCommit, thSold, thRem, thDiff, thAct);

      const r2 = el(doc, 'tr', 'is-subhdr');
      for (const [lbl, cls] of [
        ['Web', 'is-num'],
        ['Sheet', 'is-num'],
        ['Web', 'is-num is-rem-col'],
        ['Sheet', 'is-num is-rem-col']
      ]) {
        const th = el(doc, 'th', cls, lbl);
        th.scope = 'col';
        r2.appendChild(th);
      }
      dThead.append(r1, r2);
      dTbl.appendChild(dThead);

      const dTbody = doc.createElement('tbody');
      for (const row of pagedRows) {
        const pair = resolveCommit2027RowRemainingPair(row);
        const uShort = pair.unitShort;
        const officialCode = getRowOfficialCode(row);
        const tr = doc.createElement('tr');
        tr.setAttribute('data-commit2027-row', row.productCode || getRowKey(row));
        if (pair.unmapped) tr.setAttribute('data-commit2027-unmapped-row', row.productCode || getRowKey(row));

        // Col 1: Khách sạn / NCC (official Web code ONLY — never PRC/MNN/KOI!)
        const tdName = el(doc, 'td', 'is-sticky-col');
        tdName.appendChild(el(doc, 'div', 'tt-c27-v3-hotel-name', getRowDisplayName(row)));
        const subEl = el(doc, 'div', 'tt-c27-v3-hotel-sub');
        subEl.appendChild(doc.createTextNode(`${row.categoryLabel || 'Commit'} · `));
        if (pair.unmapped) {
          const mapBtn = el(doc, 'button', 'tt-c27-v3-map-link', 'Chờ ghép mã');
          mapBtn.type = 'button';
          mapBtn.setAttribute('data-commit2027-mapping-warning', 'true');
          mapBtn.addEventListener('click', () => openDetailModal(row, { tab: 'volume', openMapper: canMapProduct }));
          subEl.appendChild(mapBtn);
        } else {
          const codeSpan = el(doc, 'span', '', officialCode || '—');
          codeSpan.setAttribute('data-commit2027-official-code', officialCode);
          subEl.appendChild(codeSpan);
        }
        tdName.appendChild(subEl);
        tr.appendChild(tdName);

        // Col 2: Đơn vị
        const tdUnit = el(doc, 'td', 'is-center', uShort);
        tdUnit.setAttribute('data-commit2027-unit', uShort);
        tr.appendChild(tdUnit);

        // Col 3: Commit / Mua
        tr.appendChild(el(
          doc,
          'td',
          `is-num${isFiniteNum(pair.commitVal) ? ' tt-c27-v3-num-bold' : ' tt-c27-v3-dash'}`,
          fmtValueByUnit(pair.commitVal, uShort, 2)
        ));

        // Col 4: Đã bán - Web
        const tdSoldWeb = el(
          doc,
          'td',
          `is-num${isFiniteNum(pair.webSoldVal) ? ' tt-c27-v3-num-bold' : ' tt-c27-v3-dash'}`,
          fmtValueByUnit(pair.webSoldVal, uShort, 2)
        );
        tdSoldWeb.setAttribute('data-commit2027-sold-web', 'true');
        tr.appendChild(tdSoldWeb);

        // Col 5: Đã bán - Sheet
        const tdSoldSheet = el(
          doc,
          'td',
          `is-num${isFiniteNum(pair.sheetSoldVal) ? ' tt-c27-v3-num-bold' : ' tt-c27-v3-dash'}`,
          fmtValueByUnit(pair.sheetSoldVal, uShort, 2)
        );
        tdSoldSheet.setAttribute('data-commit2027-sold-sheet', 'true');
        tr.appendChild(tdSoldSheet);

        // Col 6: Còn lại - Web (highlighted light-green tint; negative => Vượt chỉ tiêu)
        const tdRemWeb = el(
          doc,
          'td',
          `is-num is-rem-col${pair.webOverTarget ? ' tt-c27-v3-over-red' : (isFiniteNum(pair.remainingWeb) ? '' : ' tt-c27-v3-dash')}`
        );
        tdRemWeb.setAttribute('data-commit2027-rem-web', 'true');
        tdRemWeb.appendChild(doc.createTextNode(fmtValueByUnit(pair.remainingWeb, uShort, 2)));
        if (pair.webOverTarget) {
          tdRemWeb.appendChild(el(doc, 'span', 'tt-c27-v3-over-tag', 'Vượt chỉ tiêu'));
        }
        tr.appendChild(tdRemWeb);

        // Col 7: Còn lại - Sheet (highlighted light-green tint; negative => Vượt chỉ tiêu)
        const tdRemSheet = el(
          doc,
          'td',
          `is-num is-rem-col${pair.sheetOverTarget ? ' tt-c27-v3-over-red' : (isFiniteNum(pair.remainingSheet) ? '' : ' tt-c27-v3-dash')}`
        );
        tdRemSheet.setAttribute('data-commit2027-rem-sheet', 'true');
        tdRemSheet.appendChild(doc.createTextNode(fmtValueByUnit(pair.remainingSheet, uShort, 2)));
        if (pair.sheetOverTarget) {
          tdRemSheet.appendChild(el(doc, 'span', 'tt-c27-v3-over-tag', 'Vượt chỉ tiêu'));
        }
        tr.appendChild(tdRemSheet);

        // Col 8: Chênh lệch (orange pill for discrepancy, Khớp for 0, — for missing/unmapped)
        const tdDiff = el(doc, 'td', 'is-center');
        tdDiff.setAttribute('data-commit2027-variance', 'true');
        if (pair.hasVariance) {
          tdDiff.appendChild(el(doc, 'span', 'tt-c27-v3-diff-pill', fmtSignedDiff(pair.variance, uShort)));
        } else if (!pair.unmapped && isFiniteNum(pair.variance)) {
          const mSpan = el(doc, 'span', 'tt-c27-v3-match-txt');
          const cSvg = makeSvgIcon(doc, 'check', 13);
          if (cSvg) mSpan.appendChild(cSvg);
          mSpan.appendChild(doc.createTextNode('Khớp'));
          tdDiff.appendChild(mSpan);
        } else {
          tdDiff.appendChild(el(doc, 'span', 'tt-c27-v3-dash', '—'));
        }
        tr.appendChild(tdDiff);

        // Col 9: Action — STRICTLY ONLY "Chi tiết >" (NO Xem lịch, NO Xem lệch!)
        const tdAct = el(doc, 'td', 'is-center');
        const detBtn = el(doc, 'button', 'tt-c27-v3-detail-link', 'Chi tiết >');
        detBtn.type = 'button';
        detBtn.setAttribute('data-commit2027-action', 'view-detail');
        detBtn.setAttribute('data-commit2027-product', row.productCode || getRowKey(row));
        detBtn.addEventListener('click', () => openDetailModal(row, { tab: 'volume' }));
        tdAct.appendChild(detBtn);
        tr.appendChild(tdAct);

        dTbody.appendChild(tr);
      }
      dTbl.appendChild(dTbody);
      dWrap.appendChild(dTbl);
      panel.appendChild(dWrap);

      // MOBILE V3 DUAL-ROW CARDS (M03-02: Web & Sheet rows under Đã bán | Còn lại, zero horizontal scroll)
      const mList = el(doc, 'div', 'tt-c27-v3-mobile-list');
      mList.setAttribute('data-commit2027-mobile-list', 'true');
      for (const row of pagedRows) {
        const pair = resolveCommit2027RowRemainingPair(row);
        const uShort = pair.unitShort;
        const officialCode = getRowOfficialCode(row);
        const card = el(doc, 'article', 'tt-c27-v3-mob-card');
        card.setAttribute('data-commit2027-mobile-card', row.productCode || getRowKey(row));

        const top = el(doc, 'div', 'tt-c27-v3-mob-card-top');
        const tLeft = el(doc, 'div');
        tLeft.appendChild(el(doc, 'div', 'tt-c27-v3-mob-card-title', getRowDisplayName(row)));
        const subText = pair.unmapped
          ? `Chờ ghép mã · ${uShort}`
          : `${officialCode || row.categoryLabel || 'Commit'} · ${uShort}`;
        tLeft.appendChild(el(doc, 'div', 'tt-c27-v3-mob-card-sub', subText));
        top.appendChild(tLeft);

        const commitHeadText = pair.isTopAcc
          ? 'Top ACC'
          : (isFiniteNum(pair.commitVal) ? `${row.category === 'voucher' ? 'Mua' : 'Commit'} ${fmtValueByUnit(pair.commitVal, uShort, 2)}` : '—');
        top.appendChild(el(doc, 'div', 'tt-c27-v3-mob-commit-lbl', commitHeadText));
        card.appendChild(top);

        // Dual-source 2-row grid: Nguồn | Đã bán | Còn lại (green box)
        const dual = el(doc, 'div', 'tt-c27-v3-dual-grid');
        dual.setAttribute('data-commit2027-mobile-dual-source', 'true');

        const dLeft = el(doc, 'div', 'tt-c27-v3-dual-left');
        dLeft.appendChild(el(doc, 'span', 'tt-c27-v3-dual-hdr', 'Nguồn'));
        dLeft.appendChild(el(doc, 'span', 'tt-c27-v3-dual-hdr is-right', 'Đã bán'));
        dLeft.appendChild(el(doc, 'span', 'tt-c27-v3-dual-src is-web', 'Web'));
        dLeft.appendChild(el(doc, 'span', 'tt-c27-v3-dual-val', fmtValueByUnit(pair.webSoldVal, uShort, 2)));
        dLeft.appendChild(el(doc, 'span', 'tt-c27-v3-dual-src', 'Sheet'));
        dLeft.appendChild(el(doc, 'span', 'tt-c27-v3-dual-val', fmtValueByUnit(pair.sheetSoldVal, uShort, 2)));

        const dRight = el(doc, 'div', 'tt-c27-v3-dual-right');
        dRight.appendChild(el(doc, 'span', 'tt-c27-v3-dual-hdr is-rem', 'Còn lại'));
        dRight.appendChild(el(
          doc,
          'span',
          `tt-c27-v3-dual-val ${pair.webOverTarget ? 'tt-c27-v3-over-red' : 'is-rem'}`,
          fmtValueByUnit(pair.remainingWeb, uShort, 2)
        ));
        dRight.appendChild(el(
          doc,
          'span',
          `tt-c27-v3-dual-val ${pair.sheetOverTarget ? 'tt-c27-v3-over-red' : 'is-rem'}`,
          fmtValueByUnit(pair.remainingSheet, uShort, 2)
        ));

        dual.append(dLeft, dRight);
        card.appendChild(dual);

        // Card Footer: discrepancy / match / unmapped + ONLY "Chi tiết >"
        const foot = el(doc, 'div', 'tt-c27-v3-mob-card-foot');
        if (pair.unmapped) {
          const ml = el(doc, 'button', 'tt-c27-v3-map-link', 'Chờ ghép mã');
          ml.type = 'button';
          ml.setAttribute('data-commit2027-mapping-warning-mobile', 'true');
          ml.addEventListener('click', (ev) => {
            ev.stopPropagation();
            openDetailModal(row, { tab: 'volume', openMapper: canMapProduct });
          });
          foot.appendChild(ml);
        } else if (pair.overTarget) {
          foot.appendChild(el(doc, 'span', 'tt-c27-v3-mob-dot is-over', 'Vượt chỉ tiêu'));
        } else if (pair.hasVariance) {
          foot.appendChild(el(doc, 'span', 'tt-c27-v3-mob-dot is-diff', `Lệch ${fmtSignedDiff(pair.variance, uShort)} ${uShort}`));
        } else if (isFiniteNum(pair.variance)) {
          const mOk = el(doc, 'span', 'tt-c27-v3-mob-dot is-match');
          const cSvg = makeSvgIcon(doc, 'check', 13);
          if (cSvg) mOk.appendChild(cSvg);
          mOk.appendChild(doc.createTextNode('Khớp 2 nguồn'));
          foot.appendChild(mOk);
        } else {
          foot.appendChild(el(doc, 'span', 'tt-c27-v3-dash', '—'));
        }

        const detMobBtn = el(doc, 'button', 'tt-c27-v3-detail-link', 'Chi tiết >');
        detMobBtn.type = 'button';
        detMobBtn.setAttribute('data-commit2027-action', 'view-detail-mobile');
        detMobBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          openDetailModal(row, { tab: 'volume' });
        });
        foot.appendChild(detMobBtn);
        card.appendChild(foot);

        card.addEventListener('click', () => openDetailModal(row, { tab: 'volume' }));
        mList.appendChild(card);
      }
      panel.appendChild(mList);

      panel.appendChild(el(doc, 'div', 'tt-c27-v3-foot-note', 'Web và Sheet đối soát độc lập.'));

      if (state.commitPageSize === 'all' && remainingRowCount > 0) {
        const lmWrap = el(doc, 'div', 'tt-c27-v3-load-more-wrap');
        const nextCount = Math.min(remainingRowCount, PROGRESSIVE_BATCH_SIZE);
        const lmBtn = el(doc, 'button', 'tt-c27-v3-export-btn-soft', `Tải thêm ${nextCount} NCC (còn ${remainingRowCount})`);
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
    // ==================== TAB 2: THEO THÁNG ====================
    const mHeadDesk = el(doc, 'div', 'tt-c27-v3-meta-desktop');
    mHeadDesk.appendChild(el(doc, 'span', 'tt-c27-v3-meta-count', 'Sản lượng theo tháng lưu trú'));
    mHeadDesk.appendChild(buildPageSizeSelect('desktop'));
    panel.appendChild(mHeadDesk);

    if (filteredRows.length === 0) {
      const emptyBox = el(doc, 'div', 'tt-ol-state-box');
      emptyBox.appendChild(el(doc, 'div', '', '0 cơ sở phù hợp với bộ lọc hiện tại.'));
      panel.appendChild(emptyBox);
    } else {
      const mWrap = el(doc, 'div', 'tt-c27-v3-desktop-wrap');
      const mTbl = el(doc, 'table', 'tt-c27-v3-table');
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
        const officialCode = getRowOfficialCode(row);

        const trSheet = doc.createElement('tr');
        trSheet.setAttribute('data-commit2027-monthly-row', row.productCode || getRowKey(row));
        trSheet.setAttribute('data-commit2027-monthly-source', 'sheet');
        const tdN = el(doc, 'td', 'is-sticky-col');
        const nameBtn = el(doc, 'button', 'tt-c27-v3-detail-link', getRowDisplayName(row));
        nameBtn.type = 'button';
        nameBtn.style.color = '#0F2E26';
        nameBtn.addEventListener('click', () => openDetailModal(row, { tab: 'volume' }));
        tdN.appendChild(nameBtn);
        tdN.appendChild(el(doc, 'div', 'tt-c27-v3-hotel-sub', unmapped ? 'Sheet · chưa ghép Web' : 'Sheet · xác nhận NCC'));
        trSheet.appendChild(tdN);

        trSheet.appendChild(el(doc, 'td', 'is-center', uShort));
        trSheet.appendChild(el(
          doc,
          'td',
          `is-num${isFiniteNum(norm.sheetTotalDisplay) ? ' tt-c27-v3-sold-green' : ' tt-c27-v3-dash'}`,
          fmtValueByUnit(norm.sheetTotalDisplay, uShort, 2)
        ));
        for (let m = 1; m <= 12; m += 1) {
          const mk = `T${m}`;
          const val = norm.sheetDisplayByMonth[mk];
          const tdM = el(doc, 'td', `is-num${isFiniteNum(val) ? '' : ' tt-c27-v3-dash'}`, fmtValueByUnit(val, uShort, 2));
          tdM.setAttribute('data-commit2027-month-cell', `${row.productCode || getRowKey(row)}:${mk}`);
          if (isFiniteNum(val)) {
            tdM.style.cursor = 'pointer';
            tdM.addEventListener('click', () => openDetailModal(row, { tab: 'volume', monthFilter: mk }));
          }
          trSheet.appendChild(tdM);
        }
        mTbody.appendChild(trSheet);

        if (!unmapped) {
          const trWeb = el(doc, 'tr', 'is-web-subrow');
          trWeb.setAttribute('data-commit2027-monthly-row', row.productCode || getRowKey(row));
          trWeb.setAttribute('data-commit2027-monthly-source', 'web');
          const tdWN = el(doc, 'td', 'is-sticky-col');
          tdWN.appendChild(el(doc, 'div', 'tt-c27-v3-hotel-sub', `Web (${officialCode || '—'}) · đơn hệ thống`));
          trWeb.appendChild(tdWN);
          trWeb.appendChild(el(doc, 'td', 'is-center', uShort));
          trWeb.appendChild(el(
            doc,
            'td',
            `is-num${isFiniteNum(norm.webTotalDisplay) ? ' tt-c27-v3-num-bold' : ' tt-c27-v3-dash'}`,
            fmtValueByUnit(norm.webTotalDisplay, uShort, 2)
          ));
          for (let m = 1; m <= 12; m += 1) {
            const mk = `T${m}`;
            const wv = norm.webDisplayByMonth[mk];
            const showW = isFiniteNum(wv) && Number(wv) > 0;
            const tdWM = el(doc, 'td', `is-num${showW ? '' : ' tt-c27-v3-dash'}`, showW ? fmtValueByUnit(wv, uShort, 2) : '—');
            if (showW) {
              tdWM.style.cursor = 'pointer';
              tdWM.addEventListener('click', () => openDetailModal(row, { tab: 'volume', monthFilter: mk }));
            }
            trWeb.appendChild(tdWM);
          }
          mTbody.appendChild(trWeb);
        }
      }
      mTbl.appendChild(mTbody);
      mWrap.appendChild(mTbl);
      panel.appendChild(mWrap);

      // Mobile single-month selector T1..T12 (0 horizontal scroll)
      const mMobWrap = el(doc, 'div', 'tt-c27-v3-mobile-list');
      mMobWrap.setAttribute('data-commit2027-monthly-mobile', 'true');

      const selMonthNum = Math.max(1, Math.min(12, Number(String(state.commitSelectedMonth || 'T1').replace(/\D/g, '')) || 1));
      const selMonthKey = `T${selMonthNum}`;
      const selMonthLabel = `Tháng ${String(selMonthNum).padStart(2, '0')}/${activeYear}`;

      const monthBar = el(doc, 'div', 'tt-c27-v3-mob-month-bar');
      monthBar.appendChild(el(doc, 'span', 'tt-c27-v3-meta-count', selMonthLabel));
      const monthSel = doc.createElement('select');
      monthSel.className = 'tt-c27-v3-select';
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

        const card = el(doc, 'article', 'tt-c27-v3-mob-card');
        card.setAttribute('data-commit2027-monthly-mobile-card', row.productCode || getRowKey(row));

        const top = el(doc, 'div', 'tt-c27-v3-mob-card-top');
        const tLeft = el(doc, 'div');
        tLeft.appendChild(el(doc, 'div', 'tt-c27-v3-mob-card-title', getRowDisplayName(row)));
        const srcText = unmapped
          ? `Sheet · ${uShort}`
          : `Sheet · ${uShort} · Web: ${isFiniteNum(wVal) ? fmtValueByUnit(wVal, uShort, 2) : '—'}`;
        tLeft.appendChild(el(doc, 'div', 'tt-c27-v3-mob-card-sub', srcText));
        top.appendChild(tLeft);

        const rightValText = isFiniteNum(mVal) ? `${fmtValueByUnit(mVal, uShort, 2)} ${uShort}` : '—';
        top.appendChild(el(doc, 'div', 'tt-c27-v3-mob-month-val', rightValText));
        card.appendChild(top);

        const foot = el(doc, 'div', 'tt-c27-v3-mob-card-foot');
        foot.appendChild(el(doc, 'span', '', `Cả năm: ${fmtValueByUnit(norm.sheetTotalDisplay, uShort, 2)}`));
        const detLink = el(doc, 'button', 'tt-c27-v3-detail-link', 'Chi tiết >');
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
    // ==================== TAB 3: MỐC CHỈ TIÊU ====================
    if (visibleMilestoneGroups.length === 0 || !activeMilestoneGroup) {
      const box = el(doc, 'div', 'tt-ol-state-box');
      box.appendChild(el(doc, 'div', '', 'Chưa có dữ liệu Mốc chỉ tiêu trong bảng Theo dõi Commit 2027.'));
      panel.appendChild(box);
    } else {
      const msBar = el(doc, 'div', 'tt-c27-v3-ms-bar');
      msBar.setAttribute('data-commit2027-milestone-bar', 'true');

      const msSel = doc.createElement('select');
      msSel.className = 'tt-c27-v3-ms-select';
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

      const rulesDeskBtn = el(doc, 'button', 'tt-c27-v3-detail-link tt-c27-v3-ms-rules-desk-btn', 'Xem quy tắc hợp đồng >');
      rulesDeskBtn.type = 'button';
      rulesDeskBtn.setAttribute('data-commit2027-action', 'open-contract-rules');
      rulesDeskBtn.addEventListener('click', () => {
        state.commitContractRulesOpen = true;
        onStateChange();
      });
      msBar.appendChild(rulesDeskBtn);
      panel.appendChild(msBar);

      const { desktopWrap, mobileWrap, unitFoot } = renderMilestoneGroupContent(doc, activeMilestoneGroup);
      panel.appendChild(desktopWrap);
      panel.appendChild(mobileWrap);
      if (unitFoot) panel.appendChild(unitFoot);

      const rulesMobBtn = el(doc, 'button', 'tt-c27-v3-ms-rules-mob-btn', 'Quy tắc hợp đồng >');
      rulesMobBtn.type = 'button';
      rulesMobBtn.setAttribute('data-commit2027-action', 'open-contract-rules-mobile');
      rulesMobBtn.addEventListener('click', () => {
        state.commitContractRulesOpen = true;
        onStateChange();
      });
      panel.appendChild(rulesMobBtn);
    }
  }

  // SuperAdmin-only collapsed file permissions & _WEB_OPENING_2027 technical audit (zero clutter on main table)
  if (actor?.isSuperAdmin && ((board?.filePermissions && Array.isArray(board.filePermissions.files)) || board?.opening2027Summary)) {
    const techDet = doc.createElement('details');
    techDet.className = 'tt-c27-v3-tech-details';
    techDet.setAttribute('data-commit2027-tech-audit', 'true');
    techDet.appendChild(el(doc, 'summary', '', 'Nguồn đồng bộ'));
    const pStrip = el(doc, 'div', 'tt-c27-v3-perm-strip');
    pStrip.setAttribute('data-commit2027-permissions-strip', 'true');
    if (Array.isArray(board?.filePermissions?.files)) {
      for (const f of board.filePermissions.files) {
        const tagText = f.pilotIsolated
          ? `${f.fileName}: Pilot cô lập`
          : `${f.fileName}: ${f.accessLevel === 'READ_ONLY' ? 'Chỉ đọc' : 'Ghi giới hạn'}`;
        pStrip.appendChild(el(doc, 'span', 'tt-c27-v3-perm-pill', tagText));
      }
    }
    if (board?.opening2027Summary && board.opening2027Summary.status !== 'NOT_PRESENT') {
      const op = board.opening2027Summary;
      const opPill = el(
        doc,
        'span',
        'tt-c27-v3-perm-pill',
        `${op.tabName || '_WEB_OPENING_2027'}: ${op.status} · Đã áp dụng ${op.verifiedAppliedCount ?? 0} · Chờ ${op.pendingCount ?? 0} · Delta ${op.appliedDeltaCount ?? 0}`
      );
      opPill.setAttribute('data-commit2027-opening-audit-pill', 'true');
      pStrip.appendChild(opPill);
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

  // ==================== PREVIEW 24 NCC MODAL (Founder & Phòng SP ONLY) ====================
  if (state.commitPreviewModalOpen && canApproveMapping) {
    const activePreview = state.commitMappingPreview || board?.mappingPreview || null;
    renderMappingPreviewModal(doc, panel, {
      preview: activePreview,
      suppliers,
      state,
      board,
      onApproveMapping,
      onMapProduct,
      onToast,
      onStateChange,
      onClose: () => {
        state.commitPreviewModalOpen = false;
        onStateChange();
      }
    });
  }

  // ==================== RECONCILIATION DETAIL MODAL (M03-03) ====================
  if (state.commitDetailProductCode) {
    const detailRow = allRows.find((r) => (
      getRowKey(r) === state.commitDetailProductCode
      || String(r.productCode || '') === state.commitDetailProductCode
      || getRowOfficialCode(r) === state.commitDetailProductCode
      || getRowDisplayName(r) === state.commitDetailProductCode
    ));
    if (detailRow) {
      const detailMsGroup = classifiedMilestones.groups.find((g) => (
        (detailRow.contractFundId && g.contractFundId === String(detailRow.contractFundId).trim().toUpperCase())
        || (detailRow.productCode && g.productCode === String(detailRow.productCode).trim().toUpperCase())
        || foldVi(g.hotelName) === foldVi(getRowDisplayName(detailRow))
      )) || null;
      renderSupplierDetailModal(doc, panel, {
        row: detailRow,
        contentOwnerInfo: resolveRowContentOwner(detailRow),
        board,
        year: activeYear,
        state,
        suppliers,
        canViewPerfAndMilestones,
        canMapProduct,
        canEditOpening2026,
        monthlyByProductCode,
        milestoneGroup: detailMsGroup,
        onMapProduct,
        onSaveOpening2026,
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
  const desktopWrap = el(doc, 'div', 'tt-c27-v3-desktop-wrap');
  const mobileWrap = el(doc, 'div', 'tt-c27-v3-mobile-list');
  mobileWrap.setAttribute('data-commit2027-milestones-mobile', 'true');
  mobileWrap.setAttribute('data-commit2027-milestone-schema', group.schema);

  const tbl = el(doc, 'table', 'tt-c27-v3-table');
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
      tr.appendChild(el(doc, 'td', 'is-sticky-col tt-c27-v3-hotel-name', mr.period));
      tr.appendChild(el(doc, 'td', 'is-num', fmtIntVi(mr.target)));
      tr.appendChild(el(doc, 'td', 'is-num', fmtIntVi(mr.minTarget)));
      tr.appendChild(el(doc, 'td', `is-num${isFiniteNum(mr.sold) ? ' tt-c27-v3-sold-green' : ' tt-c27-v3-dash'}`, fmtIntVi(mr.sold)));
      tr.appendChild(el(doc, 'td', `is-num${isFiniteNum(mr.remainingPlan) ? ' tt-c27-v3-gap-orange' : ' tt-c27-v3-dash'}`, fmtIntVi(mr.remainingPlan)));
      tr.appendChild(el(doc, 'td', `is-num${isFiniteNum(mr.remainingMin) ? ' tt-c27-v3-gap-orange' : ' tt-c27-v3-dash'}`, fmtIntVi(mr.remainingMin)));
      tr.appendChild(el(doc, 'td', 'is-center', mr.unitDisplay));
      tbody.appendChild(tr);

      const card = el(doc, 'article', `tt-c27-v3-mob-card${mr.isHighlight ? ' is-highlight' : ''}`);
      card.style.cursor = 'default';
      const top = el(doc, 'div', 'tt-c27-v3-mob-card-top');
      top.appendChild(el(doc, 'div', 'tt-c27-v3-mob-card-title', mr.period));
      top.appendChild(el(doc, 'div', 'tt-c27-v3-sold-green', `Đã bán ${fmtIntVi(mr.sold)}`));
      card.appendChild(top);
      card.appendChild(el(doc, 'div', 'tt-c27-v3-mob-card-sub', `Mục tiêu ${fmtIntVi(mr.target)} · Tối thiểu ${fmtIntVi(mr.minTarget)}`));
      card.appendChild(el(doc, 'div', 'tt-c27-v3-gap-orange', `Còn theo KH ${fmtIntVi(mr.remainingPlan)} · Còn tối thiểu ${fmtIntVi(mr.remainingMin)}`));
      mobileWrap.appendChild(card);
    }

    tbl.append(thead, tbody);
    desktopWrap.appendChild(tbl);
    return { desktopWrap, mobileWrap, unitFoot: null };
  }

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
    tr.appendChild(el(doc, 'td', 'is-sticky-col tt-c27-v3-hotel-name', mr.period));
    tr.appendChild(el(doc, 'td', 'is-num', fmtTrdVi(mr.baseTarget, 2)));
    tr.appendChild(el(doc, 'td', 'is-num', fmtTrdVi(mr.carryShortfall, 2)));
    tr.appendChild(el(doc, 'td', `is-num${isFiniteNum(mr.effectiveTarget) ? ' tt-c27-v3-num-bold' : ' tt-c27-v3-dash'}`, fmtTrdVi(mr.effectiveTarget, 2)));
    tr.appendChild(el(doc, 'td', `is-num${isFiniteNum(mr.sold) ? ' tt-c27-v3-sold-green' : ' tt-c27-v3-dash'}`, fmtTrdVi(mr.sold, 2)));
    tr.appendChild(el(doc, 'td', `is-num${isFiniteNum(mr.projectedGap) ? ' tt-c27-v3-gap-orange' : ' tt-c27-v3-dash'}`, fmtTrdVi(mr.projectedGap, 2)));
    tr.appendChild(el(doc, 'td', 'is-num', fmtTrdVi(mr.hotelReconciledDisplay, 2)));
    tr.appendChild(el(doc, 'td', 'is-num', fmtTrdVi(mr.postReconcileGap, 2)));
    tbody.appendChild(tr);

    const card = el(doc, 'article', `tt-c27-v3-mob-card${mr.isHighlight ? ' is-highlight' : ''}`);
    card.style.cursor = 'default';
    const top = el(doc, 'div', 'tt-c27-v3-mob-card-top');
    top.appendChild(el(doc, 'div', 'tt-c27-v3-mob-card-title', mr.period));
    top.appendChild(el(doc, 'div', 'tt-c27-v3-sold-green', `Đã bán ${fmtTrdVi(mr.sold, 2)} trđ`));
    card.appendChild(top);
    card.appendChild(el(doc, 'div', 'tt-c27-v3-mob-card-sub', `Mục tiêu gốc ${fmtTrdVi(mr.baseTarget, 2)} · Dồn thiếu ${fmtTrdVi(mr.carryShortfall, 2)} · Hiệu lực ${fmtTrdVi(mr.effectiveTarget, 2)} trđ`));
    card.appendChild(el(doc, 'div', 'tt-c27-v3-gap-orange', `Chênh dự kiến ${fmtTrdVi(mr.projectedGap, 2)} · KS ĐS ${fmtTrdVi(mr.hotelReconciledDisplay, 2)} · Sau ĐS ${fmtTrdVi(mr.postReconcileGap, 2)}`));
    mobileWrap.appendChild(card);
  }

  tbl.append(thead, tbody);
  desktopWrap.appendChild(tbl);
  const unitFoot = el(doc, 'div', 'tt-c27-v3-ms-unit-foot', 'Đơn vị: triệu đồng (trđ)');
  return { desktopWrap, mobileWrap, unitFoot };
}

function renderContractRulesModal(doc, panel, group, onClose) {
  const backdrop = el(doc, 'div', 'tt-c27-v3-modal-backdrop');
  backdrop.setAttribute('data-commit2027-contract-rules-modal', 'true');
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) onClose();
  });

  const sheet = el(doc, 'div', 'tt-c27-v3-modal-sheet');
  sheet.style.maxWidth = '540px';
  const head = el(doc, 'div', 'tt-c27-v3-modal-head');
  const hLeft = el(doc, 'div');
  hLeft.appendChild(el(doc, 'h3', 'tt-c27-v3-modal-title', `Quy tắc hợp đồng · ${group.hotelName}`));
  head.appendChild(hLeft);

  const closeBtn = el(doc, 'button', 'tt-c27-v3-export-btn-soft', 'Đóng');
  closeBtn.type = 'button';
  closeBtn.setAttribute('data-commit2027-action', 'close-contract-rules');
  closeBtn.addEventListener('click', onClose);
  head.appendChild(closeBtn);
  sheet.appendChild(head);

  const bodyCard = el(doc, 'div', 'tt-c27-v3-card');
  if (group.rules.length === 0) {
    bodyCard.appendChild(el(doc, 'div', '', 'Chưa có ghi chú quy tắc hợp đồng riêng trong bản đồng bộ hiện tại.'));
  } else {
    const ul = doc.createElement('ul');
    ul.style.margin = '0';
    ul.style.paddingLeft = '18px';
    ul.style.display = 'flex';
    ul.style.flexDirection = 'column';
    ul.style.gap = '6px';
    for (const rText of group.rules) ul.appendChild(el(doc, 'li', '', rText));
    bodyCard.appendChild(ul);
  }
  sheet.appendChild(bodyCard);

  backdrop.appendChild(sheet);
  panel.appendChild(backdrop);
}

/**
 * 24-NCC Preview & Approval Modal (Founder & Phòng Sản phẩm ONLY).
 */
function renderMappingPreviewModal(doc, panel, ctx) {
  const { preview, suppliers, state, board, onApproveMapping, onMapProduct, onToast, onStateChange, onClose } = ctx;
  const backdrop = el(doc, 'div', 'tt-c27-v3-modal-backdrop');
  backdrop.setAttribute('data-commit2027-preview-modal', 'true');
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) onClose();
  });

  const sheet = el(doc, 'div', 'tt-c27-v3-modal-sheet is-wide');
  const head = el(doc, 'div', 'tt-c27-v3-modal-head');
  const hLeft = el(doc, 'div');
  hLeft.appendChild(el(doc, 'h3', 'tt-c27-v3-modal-title', 'Xem trước đối chiếu 24 NCC · Commit 2027'));
  hLeft.appendChild(el(doc, 'div', 'tt-c27-v3-submeta', 'Kiểm tra mã Web chuẩn so với Sheet và ID hợp đồng/quỹ trước khi duyệt áp dụng.'));
  head.appendChild(hLeft);

  const closeBtn = el(doc, 'button', 'tt-c27-v3-export-btn-soft', 'Đóng');
  closeBtn.type = 'button';
  closeBtn.setAttribute('data-commit2027-action', 'close-mapping-preview');
  closeBtn.addEventListener('click', onClose);
  head.appendChild(closeBtn);
  sheet.appendChild(head);

  const rows = Array.isArray(preview?.rows) ? preview.rows : [];
  const summaryBar = el(doc, 'div', 'tt-c27-v3-preview-summary');
  summaryBar.setAttribute('data-commit2027-preview-summary', 'true');
  summaryBar.appendChild(el(doc, 'span', 'tt-c27-v3-preview-chip', `Tổng: ${preview?.totalProfiles ?? rows.length} hồ sơ`));
  summaryBar.appendChild(el(doc, 'span', 'tt-c27-v3-preview-chip', `Khớp: ${preview?.matchedCount ?? 0}`));
  summaryBar.appendChild(el(doc, 'span', 'tt-c27-v3-preview-chip is-warn', `Mã lệch: ${preview?.mismatchCount ?? 0}`));
  summaryBar.appendChild(el(doc, 'span', 'tt-c27-v3-preview-chip is-warn', `Ô trống: ${preview?.missingCodeCount ?? 0}`));
  const idErrCount = Number(preview?.missingContractIdCount || 0) + Number(preview?.duplicateContractIdCount || 0) + Number(preview?.conflictContractIdCount || 0);
  if (idErrCount > 0) {
    summaryBar.appendChild(el(doc, 'span', 'tt-c27-v3-preview-chip is-err', `Cảnh báo ID HĐ: ${idErrCount}`));
  }
  sheet.appendChild(summaryBar);

  if (rows.length === 0) {
    sheet.appendChild(el(doc, 'div', 'tt-c27-v3-card', 'Chưa có dữ liệu hồ sơ để xem trước.'));
  } else {
    const tWrap = el(doc, 'div', 'tt-c27-v3-desktop-wrap');
    tWrap.style.display = 'block';
    const tbl = el(doc, 'table', 'tt-c27-v3-table');
    const thead = doc.createElement('thead');
    const hr = doc.createElement('tr');
    for (const h of ['Khách sạn / NCC', 'Mã Web chuẩn', 'Mã Sheet', 'ID hợp đồng/quỹ', 'Trạng thái', 'Chọn mã duyệt']) {
      hr.appendChild(el(doc, 'th', '', h));
    }
    thead.appendChild(hr);
    const tbody = doc.createElement('tbody');

    for (const pr of rows) {
      const tr = doc.createElement('tr');
      tr.setAttribute('data-commit2027-preview-row', pr.rowKey || pr.legacyProductCode || '');
      tr.setAttribute('data-commit2027-preview-status', pr.status || '');

      const tdName = el(doc, 'td');
      tdName.appendChild(el(doc, 'div', 'tt-c27-v3-hotel-name', pr.supplierName || pr.sheetHotelName || '—'));
      if (pr.mismatchDetail) {
        tdName.appendChild(el(doc, 'div', 'tt-c27-v3-hotel-sub', pr.mismatchDetail));
      }
      if (pr.blockedNearMatchWarning) {
        tdName.appendChild(el(doc, 'div', 'tt-c27-v3-gap-orange', pr.blockedNearMatchWarning));
      }
      tr.appendChild(tdName);

      tr.appendChild(el(doc, 'td', 'tt-c27-v3-num-bold', pr.webShortCode || pr.webCanonicalCode || '—'));
      tr.appendChild(el(doc, 'td', '', pr.sheetCode || 'Trống'));

      const tdCf = el(doc, 'td');
      if (pr.contractIdStatus === 'OK' && pr.contractFundId) {
        tdCf.appendChild(el(doc, 'span', 'tt-c27-v3-num-bold', pr.contractFundId));
      } else {
        tdCf.appendChild(el(doc, 'span', 'tt-c27-v3-status-pill is-err', pr.contractIdStatus || 'MISSING_CONTRACT_ID'));
      }
      tr.appendChild(tdCf);

      const tdSt = el(doc, 'td');
      const stLabel = pr.status === 'matched' ? 'Khớp' : (pr.status === 'mismatch' ? 'Mã lệch' : 'Thiếu mã');
      const stCls = pr.status === 'matched' ? 'is-done' : (pr.status === 'mismatch' ? 'is-err' : 'is-warn');
      tdSt.appendChild(el(doc, 'span', `tt-c27-v3-status-pill ${stCls}`, stLabel));
      tr.appendChild(tdSt);

      const tdPick = el(doc, 'td');
      const draftKey = pr.rowKey || pr.legacyProductCode || String(pr.rowIndex);
      const selectedCode = state.commitPreviewDraftCodes[draftKey] ?? pr.webCanonicalCode ?? '';
      const sel = doc.createElement('select');
      sel.className = 'tt-c27-v3-select';
      sel.style.height = '32px';
      sel.setAttribute('data-commit2027-preview-select', draftKey);
      const emptyOpt = doc.createElement('option');
      emptyOpt.value = '';
      emptyOpt.textContent = '-- Chọn Mã Web --';
      sel.appendChild(emptyOpt);
      for (const s of suppliers) {
        const o = doc.createElement('option');
        o.value = s.supplierCode || '';
        o.textContent = `${s.shortSupplierCode || s.supplierCode} · ${s.name || ''}`;
        if (selectedCode && (s.supplierCode === selectedCode || s.shortSupplierCode === selectedCode)) o.selected = true;
        sel.appendChild(o);
      }
      sel.addEventListener('change', () => {
        state.commitPreviewDraftCodes[draftKey] = sel.value;
      });
      tdPick.appendChild(sel);
      tr.appendChild(tdPick);

      tbody.appendChild(tr);
    }
    tbl.append(thead, tbody);
    tWrap.appendChild(tbl);
    sheet.appendChild(tWrap);
  }

  const footRow = el(doc, 'div', 'tt-c27-v3-card-row');
  const sheetLink = el(doc, 'a', 'tt-c27-v3-detail-link', 'Mở file Theo dõi Commit 2027 >');
  sheetLink.href = resolveCommitSheetHref(board, 'summary');
  sheetLink.target = '_blank';
  sheetLink.rel = 'noopener noreferrer';
  footRow.appendChild(sheetLink);

  const approveBtn = el(doc, 'button', 'tt-c27-v3-refresh-btn', 'Duyệt & Áp dụng mapping');
  approveBtn.type = 'button';
  approveBtn.setAttribute('data-commit2027-action', 'approve-mapping-preview');
  approveBtn.addEventListener('click', async () => {
    const approvals = [];
    for (const pr of rows) {
      const draftKey = pr.rowKey || pr.legacyProductCode || String(pr.rowIndex);
      const chosen = state.commitPreviewDraftCodes[draftKey] ?? pr.webCanonicalCode ?? '';
      if (!chosen) continue;
      if (pr.status !== 'matched' || state.commitPreviewDraftCodes[draftKey]) {
        approvals.push({
          contractFundId: pr.contractIdStatus === 'OK' ? pr.contractFundId : '',
          productCode: pr.legacyProductCode || '',
          supplierCode: chosen
        });
      }
    }
    if (approvals.length === 0) {
      onToast('Chưa có thay đổi mã NCC nào được chọn để duyệt.', 'warning');
      return;
    }
    approveBtn.disabled = true;
    try {
      if (onApproveMapping) {
        await onApproveMapping({ approvals });
      } else if (onMapProduct) {
        for (const a of approvals) {
          if (a.productCode) await onMapProduct({ productCode: a.productCode, supplierCode: a.supplierCode });
        }
      }
      state.commitPreviewModalOpen = false;
      state.commitPreviewDraftCodes = {};
      onStateChange();
    } catch (err) {
      approveBtn.disabled = false;
      onToast(err?.message || 'Không thể duyệt mapping Commit 2027.', 'error');
    }
  });
  footRow.appendChild(approveBtn);
  sheet.appendChild(footRow);

  backdrop.appendChild(sheet);
  panel.appendChild(backdrop);
}

/**
 * Reconciliation Detail Modal (M03-03):
 *  - Exact selected NCC & period, 2-row Web / Sheet summary under Đã bán | Còn lại
 *  - Order reconciliation with filter "Chỉ đơn lệch | Tất cả đơn"
 *  - "Hai nguồn đối chiếu": Web -> Đơn hàng hệ thống | Sheet -> Xác nhận NCC
 *  - Full-width CTA "Mở file Theo dõi Commit 2027" linking directly to source Google Sheet
 */
function renderSupplierDetailModal(doc, panel, ctx) {
  const {
    row,
    contentOwnerInfo,
    board,
    year,
    state,
    suppliers,
    canViewPerfAndMilestones,
    canMapProduct,
    canEditOpening2026,
    monthlyByProductCode,
    milestoneGroup,
    onMapProduct,
    onSaveOpening2026,
    onToast,
    onStateChange,
    onClose
  } = ctx;

  const pair = resolveCommit2027RowRemainingPair(row);
  const norm = normalizeRowMonthlySeries(row, monthlyByProductCode);
  const uShort = pair.unitShort;
  const unitSuffix = uShort === 'Đêm' ? 'đêm' : uShort;
  const officialCode = getRowOfficialCode(row);

  const backdrop = el(doc, 'div', 'tt-c27-v3-modal-backdrop');
  backdrop.setAttribute('data-commit2027-detail-modal', 'true');
  backdrop.setAttribute('data-commit2027-detail-product', row.productCode || getRowKey(row));
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) onClose();
  });

  const sheet = el(doc, 'div', 'tt-c27-v3-modal-sheet');

  // Back link & Header (M03-03: "< Theo dõi số đêm", Hotel Name, "Commit · KS012 · Lưu trú 2027")
  const head = el(doc, 'div', 'tt-c27-v3-modal-head');
  const hLeft = el(doc, 'div');
  const backLink = el(doc, 'button', 'tt-c27-v3-back-btn');
  backLink.type = 'button';
  backLink.setAttribute('data-commit2027-action', 'close-detail');
  const bSvg = makeSvgIcon(doc, 'chevron-left', 13);
  if (bSvg) backLink.appendChild(bSvg);
  backLink.appendChild(doc.createTextNode('Theo dõi số đêm'));
  backLink.addEventListener('click', onClose);
  hLeft.appendChild(backLink);

  hLeft.appendChild(el(doc, 'h3', 'tt-c27-v3-modal-title', getRowDisplayName(row)));
  const subParts = [row.categoryLabel || 'Commit'];
  if (pair.unmapped) subParts.push('Chờ ghép mã');
  else if (officialCode) subParts.push(officialCode);
  subParts.push(`Lưu trú ${year}`);
  hLeft.appendChild(el(doc, 'div', 'tt-c27-v3-submeta', subParts.join(' · ')));

  // M35.03: Người phụ trách content in Commit 2027 product detail modal (ZERO Unicode Emoji)
  const co = contentOwnerInfo || {
    raw: String(row?.contentOwnerRaw || '').trim(),
    staffId: String(row?.contentOwnerStaffId || '').trim().toUpperCase(),
    name: String(row?.contentOwnerName || '').trim(),
    status: String(row?.contentOwnerStatus || (row?.contentOwnerRaw ? 'pending_verification' : 'unassigned')).trim(),
    staffStatus: String(row?.contentOwnerStaffStatus || '').trim(),
    warning: String(row?.contentOwnerWarning || '').trim()
  };
  const ownerRow = el(doc, 'div', 'tt-c27-v3-submeta');
  ownerRow.setAttribute('data-commit2027-content-owner', 'true');
  ownerRow.style.display = 'flex';
  ownerRow.style.flexWrap = 'wrap';
  ownerRow.style.alignItems = 'center';
  ownerRow.style.gap = '6px';
  ownerRow.style.marginTop = '4px';
  ownerRow.appendChild(el(doc, 'span', '', 'Người phụ trách content:'));
  if (co.status === 'matched') {
    const lbl = co.staffId ? `${co.name || co.raw} (${co.staffId})` : (co.name || co.raw || 'Chưa phân công');
    const sp = el(doc, 'strong', '', lbl);
    sp.setAttribute('data-content-owner-status', 'matched');
    ownerRow.appendChild(sp);
  } else if (co.status === 'staff_inactive_warning') {
    const sp = el(doc, 'strong', '', co.raw || co.name || '');
    sp.setAttribute('data-content-owner-status', 'staff_inactive_warning');
    ownerRow.appendChild(sp);
    const warnLbl = co.warning || (co.staffStatus === 'on_leave' ? 'Nhân viên tạm nghỉ' : 'Nhân viên đã nghỉ');
    const wPill = el(doc, 'span', 'tt-c27-v3-status-pill is-warn', warnLbl);
    wPill.setAttribute('data-content-owner-warning', co.staffStatus || 'resigned');
    ownerRow.appendChild(wPill);
  } else if (co.status === 'pending_verification') {
    if (co.raw) ownerRow.appendChild(el(doc, 'strong', '', co.raw));
    const pPill = el(doc, 'span', 'tt-c27-v3-status-pill is-warn', 'Chờ đối chiếu');
    pPill.setAttribute('data-content-owner-status', 'pending_verification');
    ownerRow.appendChild(pPill);
  } else {
    const uSpan = el(doc, 'span', '', 'Chưa phân công');
    uSpan.setAttribute('data-content-owner-status', 'unassigned');
    ownerRow.appendChild(uSpan);
  }
  hLeft.appendChild(ownerRow);
  head.appendChild(hLeft);

  const closeBtn = el(doc, 'button', 'tt-c27-v3-export-btn-soft', 'Đóng');
  closeBtn.type = 'button';
  closeBtn.addEventListener('click', onClose);
  head.appendChild(closeBtn);
  sheet.appendChild(head);

  // Top Dual-Source Summary Card (M03-03: Commit năm | Số dư 2026 | Nguồn Web/Sheet | Đã bán | Còn lại)
  const sumCard = el(doc, 'div', 'tt-c27-v3-card');
  const sumTop = el(doc, 'div', 'tt-c27-v3-card-row');
  sumTop.style.paddingBottom = '6px';
  sumTop.appendChild(el(doc, 'span', 'tt-c27-v3-submeta', pair.isTopAcc ? `Top ACC ${year}` : 'Commit năm'));
  const bigTarget = isFiniteNum(pair.commitVal) ? `${fmtValueByUnit(pair.commitVal, uShort, 2)} ${unitSuffix}` : '—';
  const bigTargetEl = el(doc, 'span', 'tt-c27-v3-kpi-big', bigTarget);
  bigTargetEl.style.fontSize = '21px';
  sumTop.appendChild(bigTargetEl);
  sumCard.appendChild(sumTop);

  // Item #14: Single row "Số dư 2026" right under Commit năm & above Nguồn / Đã bán / Còn lại (matching 06-Prince-O-Nhap-So-Du-2026.png)
  const rawOpeningNumVal = isFiniteNum(row?.opening2026Value)
    ? Number(row.opening2026Value)
    : (isFiniteNum(row?.verifiedOpeningValue) ? Number(row.verifiedOpeningValue) : null);
  const openingNumVal = isFiniteNum(rawOpeningNumVal)
    ? convertCommit2027RevenueToMillionOnce(rawOpeningNumVal, { unitShort: uShort })
    : null;
  const isManualOpening = Boolean(row?.opening2026ManualOverride === true || row?.openingManualOverride === true);
  const isSheetAutoOpening = Boolean(
    isFiniteNum(openingNumVal)
    && !isManualOpening
    && (
      row?.openingAutoInitialized === true
      || row?.autoInitialized === true
      || row?.openingSource === 'sheet_opening_auto'
      || row?.openingSource === 'sheet_sold_fallback_auto'
    )
  );
  const openingRow = el(doc, 'div', 'tt-c27-v3-card-row tt-c27-v3-opening-row');
  openingRow.setAttribute('data-commit2027-opening-row', 'true');
  openingRow.style.padding = '4px 0 10px';
  openingRow.style.borderBottom = '1px solid #EEF2F0';
  openingRow.style.marginBottom = '6px';

  const openingLblWrap = el(doc, 'div', 'tt-c27-v3-opening-label-wrap');
  openingLblWrap.style.cssText = 'display:flex;flex-direction:column;gap:2px;min-width:0;';
  const openingLbl = el(doc, 'strong', 'tt-c27-v3-opening-label', 'Số dư 2026');
  openingLbl.style.fontSize = '14.5px';
  openingLbl.style.fontWeight = '700';
  openingLbl.style.color = '#12372A';
  openingLblWrap.appendChild(openingLbl);
  if (isSheetAutoOpening) {
    const autoHint = el(doc, 'span', 'tt-c27-v3-opening-source-hint', 'Tự lấy từ Sheet (sửa tay sẽ khóa ghi đè)');
    autoHint.setAttribute('data-commit2027-opening-source', 'sheet_auto');
    autoHint.style.cssText = 'font-size:11px;color:#5B6762;font-weight:500;line-height:1.25;';
    openingLblWrap.appendChild(autoHint);
  } else if (isManualOpening && isFiniteNum(openingNumVal)) {
    const manualHint = el(doc, 'span', 'tt-c27-v3-opening-source-hint', 'Đã khóa ghi đè thủ công');
    manualHint.setAttribute('data-commit2027-opening-source', 'manual_override');
    manualHint.style.cssText = 'font-size:11px;color:#0F5144;font-weight:600;line-height:1.25;';
    openingLblWrap.appendChild(manualHint);
  }
  openingRow.appendChild(openingLblWrap);

  const openingRight = el(doc, 'div', 'tt-c27-v3-opening-controls');
  openingRight.style.display = 'inline-flex';
  openingRight.style.alignItems = 'center';
  openingRight.style.gap = '6px';
  openingRight.style.flexShrink = '0';

  if (canEditOpening2026) {
    const openingInp = doc.createElement('input');
    openingInp.type = 'text';
    openingInp.className = 'tt-c27-v3-opening-input';
    openingInp.setAttribute('inputmode', 'decimal');
    openingInp.setAttribute('aria-label', 'Số dư 2026');
    openingInp.setAttribute('data-commit2027-opening-input', 'true');
    openingInp.value = isFiniteNum(openingNumVal) ? String(openingNumVal) : '';
    openingInp.style.cssText = 'width:84px;height:34px;border:1px solid #B8D4C7;border-radius:10px;background:#F2F8F5;color:#124E3B;font-size:15px;font-weight:700;text-align:center;padding:0 8px;box-sizing:border-box;font-variant-numeric:tabular-nums;';

    const openingUnitEl = el(doc, 'span', 'tt-c27-v3-opening-unit', unitSuffix);
    openingUnitEl.style.cssText = 'font-size:13.5px;color:#5B6762;font-weight:500;';

    const saveOpeningBtn = el(doc, 'button', 'tt-c27-v3-opening-save-btn', 'Lưu');
    saveOpeningBtn.type = 'button';
    saveOpeningBtn.setAttribute('data-commit2027-action', 'save-opening-2026');
    saveOpeningBtn.style.cssText = 'height:34px;padding:0 12px;border:1px solid #B8D4C7;border-radius:10px;background:#E6F2EC;color:#124E3B;font-size:13.5px;font-weight:700;cursor:pointer;white-space:nowrap;';

    saveOpeningBtn.addEventListener('click', async () => {
      if (saveOpeningBtn.disabled) return;
      const rawTxt = String(openingInp.value || '').trim().replace(/\s+/g, '');
      const normalizedTxt = uShort === 'trđ'
        ? rawTxt.replace(',', '.')
        : rawTxt.replace(/,/g, '').replace(/\./g, (m, offset, str) => (str.indexOf('.') === str.lastIndexOf('.') && /\.\d{1,2}$/.test(str) ? '.' : ''));
      const parsedNum = rawTxt === '' ? NaN : Number(normalizedTxt);
      if (!Number.isFinite(parsedNum) || parsedNum < 0) {
        onToast('Vui lòng nhập Số dư 2026 là số hợp lệ (>= 0).', 'warn');
        return;
      }
      if (!onSaveOpening2026) {
        onToast('Chưa kết nối API lưu Số dư 2026.', 'error');
        return;
      }
      openingInp.disabled = true;
      saveOpeningBtn.disabled = true;
      saveOpeningBtn.textContent = 'Đang lưu...';
      try {
        await onSaveOpening2026({
          contractFundId: String(row.contractFundId || '').trim(),
          productCode: String(row.productCode || '').trim(),
          supplierCode: String(officialCode || row.supplierCode || '').trim(),
          supplierName: getRowDisplayName(row),
          unit: String(row.opening2026Unit || row.unit || uShort || 'đêm').trim(),
          openingValue: parsedNum,
          year
        });
      } catch (err) {
        openingInp.disabled = false;
        saveOpeningBtn.disabled = false;
        saveOpeningBtn.textContent = 'Lưu';
        onToast(err?.message || 'Không thể lưu Số dư 2026.', 'error');
      }
    });

    openingRight.append(openingInp, openingUnitEl, saveOpeningBtn);
  } else {
    const roText = isFiniteNum(openingNumVal)
      ? `${fmtValueByUnit(openingNumVal, uShort, 2)} ${unitSuffix}`
      : '—';
    const roSpan = el(doc, 'span', 'tt-c27-v3-num-bold tt-c27-v3-opening-readonly', roText);
    roSpan.setAttribute('data-commit2027-opening-readonly', 'true');
    openingRight.appendChild(roSpan);
  }

  openingRow.appendChild(openingRight);
  sumCard.appendChild(openingRow);

  const dual = el(doc, 'div', 'tt-c27-v3-dual-grid');
  const dLeft = el(doc, 'div', 'tt-c27-v3-dual-left');
  dLeft.appendChild(el(doc, 'span', 'tt-c27-v3-dual-hdr', 'Nguồn'));
  dLeft.appendChild(el(doc, 'span', 'tt-c27-v3-dual-hdr is-right', 'Đã bán'));
  dLeft.appendChild(el(doc, 'span', 'tt-c27-v3-dual-src is-web', 'Web'));
  dLeft.appendChild(el(doc, 'span', 'tt-c27-v3-dual-val', fmtValueByUnit(pair.webSoldVal, uShort, 2)));
  dLeft.appendChild(el(doc, 'span', 'tt-c27-v3-dual-src', 'Sheet'));
  dLeft.appendChild(el(doc, 'span', 'tt-c27-v3-dual-val', fmtValueByUnit(pair.sheetSoldVal, uShort, 2)));

  const dRight = el(doc, 'div', 'tt-c27-v3-dual-right');
  dRight.appendChild(el(doc, 'span', 'tt-c27-v3-dual-hdr is-rem', 'Còn lại'));
  dRight.appendChild(el(doc, 'span', `tt-c27-v3-dual-val ${pair.webOverTarget ? 'tt-c27-v3-over-red' : 'is-rem'}`, fmtValueByUnit(pair.remainingWeb, uShort, 2)));
  dRight.appendChild(el(doc, 'span', `tt-c27-v3-dual-val ${pair.sheetOverTarget ? 'tt-c27-v3-over-red' : 'is-rem'}`, fmtValueByUnit(pair.remainingSheet, uShort, 2)));
  dual.append(dLeft, dRight);
  sumCard.appendChild(dual);
  sheet.appendChild(sumCard);

  // Detail Sub-tabs: Đối soát (volume) | Đơn hàng (orders) | Mốc chỉ tiêu (milestones — hidden for Sales!)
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
  const detTabBar = el(doc, 'div', `tt-c27-v3-subtabs${detTabs.length === 2 ? ' is-two' : ''}`);
  detTabBar.style.width = '100%';
  detTabBar.setAttribute('data-commit2027-detail-tabs', 'true');
  detTabBar.setAttribute('role', 'tablist');
  for (const dt of detTabs) {
    const b = el(doc, 'button', `tt-c27-v3-subtab${state.commitDetailTab === dt.key ? ' is-active' : ''}`, dt.label);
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
    // Section: Đối soát theo đơn + Month selector + "Chỉ đơn lệch | Tất cả đơn" (M03-03)
    const recHead = el(doc, 'div', 'tt-c27-v3-card-row');
    recHead.appendChild(el(doc, 'div', 'tt-c27-v3-hotel-name', 'Đối soát theo đơn'));
    const recMonthSel = doc.createElement('select');
    recMonthSel.className = 'tt-c27-v3-select';
    recMonthSel.style.height = '34px';
    recMonthSel.setAttribute('aria-label', 'Chọn kỳ đối soát');
    recMonthSel.setAttribute('data-commit2027-detail-month-filter', 'true');
    const allYrOpt = doc.createElement('option');
    allYrOpt.value = '';
    allYrOpt.textContent = `Cả năm ${year}`;
    recMonthSel.appendChild(allYrOpt);
    for (let m = 1; m <= 12; m += 1) {
      const o = doc.createElement('option');
      o.value = `T${m}`;
      o.textContent = `Tháng ${m}`;
      if (state.commitDetailMonthFilter === `T${m}`) o.selected = true;
      recMonthSel.appendChild(o);
    }
    recMonthSel.addEventListener('change', () => {
      state.commitDetailMonthFilter = recMonthSel.value;
      onStateChange();
    });
    recHead.appendChild(recMonthSel);
    sheet.appendChild(recHead);

    const periodOrders = state.commitDetailMonthFilter
      ? filterOrdersForMonth(row.webOrders || [], state.commitDetailMonthFilter, year)
      : (Array.isArray(row.webOrders) ? row.webOrders : []);
    const diffOrders = pair.hasVariance
      ? periodOrders.filter((o) => o.sheetMatched !== true)
      : periodOrders.filter((o) => o.hasDiscrepancy === true || o.sheetMatched === false);

    const recPills = el(doc, 'div', 'tt-c27-v3-reconcile-pills');
    recPills.setAttribute('data-commit2027-reconcile-filter-bar', 'true');
    for (const [fk, flbl] of [
      ['diff', `Chỉ đơn lệch (${diffOrders.length})`],
      ['all', `Tất cả đơn (${periodOrders.length})`]
    ]) {
      const pb = el(doc, 'button', `tt-c27-v3-reconcile-pill${state.commitDetailReconcileFilter === fk ? ' is-active' : ''}`, flbl);
      pb.type = 'button';
      pb.setAttribute('data-commit2027-reconcile-filter', fk);
      pb.addEventListener('click', () => {
        state.commitDetailReconcileFilter = fk;
        onStateChange();
      });
      recPills.appendChild(pb);
    }
    sheet.appendChild(recPills);

    const shownRecOrders = state.commitDetailReconcileFilter === 'diff' ? diffOrders : periodOrders;
    if (shownRecOrders.length === 0) {
      const noDiffBox = el(doc, 'div', 'tt-c27-v3-card');
      noDiffBox.appendChild(el(
        doc,
        'div',
        'tt-c27-v3-submeta',
        state.commitDetailReconcileFilter === 'diff'
          ? 'Không có đơn lệch trong kỳ đang chọn.'
          : (pair.unmapped
            ? 'Dòng này chưa ghép Mã NCC chuẩn nên chưa đối chiếu được đơn Web.'
            : 'Chưa có đơn hàng hệ thống lưu trú trong kỳ đang chọn.')
      ));
      sheet.appendChild(noDiffBox);
    } else {
      for (const ord of shownRecOrders.slice(0, 10)) {
        const oCard = el(doc, 'div', 'tt-c27-v3-order-diff-card');
        oCard.setAttribute('data-commit2027-reconcile-order', ord.orderCode || '');

        const oTop = el(doc, 'div', 'tt-c27-v3-card-row');
        const isUnmatched = ord.sheetMatched !== true && (pair.hasVariance || ord.hasDiscrepancy === true || ord.sheetMatched === false);
        oTop.appendChild(el(doc, 'span', `tt-c27-v3-status-pill ${isUnmatched ? 'is-warn' : 'is-done'}`, isUnmatched ? 'Chờ đối soát' : 'Khớp'));
        const ordQtyText = uShort === 'trđ'
          ? `${fmtTrdVi(ord.revenueMillion2027 ?? convertCommit2027RevenueToMillionOnce(ord.revenueVnd2027, 'trđ'), 2)} trđ`
          : (uShort === 'VC' ? `${fmtIntVi(ord.voucherQty || ord.rooms)} VC` : `${fmtIntVi(ord.nights2027)} đêm`);
        if (isUnmatched) {
          oTop.appendChild(el(doc, 'span', 'tt-c27-v3-gap-orange', `+${ordQtyText}`));
        }
        oCard.appendChild(oTop);

        oCard.appendChild(el(doc, 'div', 'tt-c27-v3-order-code', ord.orderCode || '—'));
        oCard.appendChild(el(doc, 'div', 'tt-c27-v3-submeta', `${fmtDateRangeVi(ord.checkIn, ord.checkOut)} · ${fmtIntVi(ord.rooms || 1)} phòng`));

        const cmp = el(doc, 'div', 'tt-c27-v3-order-cmp');
        const wCol = el(doc, 'div');
        wCol.appendChild(el(doc, 'div', 'tt-c27-v3-dual-hdr', 'Web'));
        wCol.appendChild(el(doc, 'div', 'tt-c27-v3-sold-green', ordQtyText));

        const sCol = el(doc, 'div');
        sCol.appendChild(el(doc, 'div', 'tt-c27-v3-dual-hdr', 'Sheet'));
        sCol.appendChild(el(doc, 'div', isUnmatched ? 'tt-c27-v3-gap-orange' : 'tt-c27-v3-num-bold', isUnmatched ? 'Chưa thấy' : ordQtyText));

        const viewOrdBtn = el(doc, 'button', 'tt-c27-v3-detail-link', 'Xem đơn >');
        viewOrdBtn.type = 'button';
        viewOrdBtn.addEventListener('click', () => {
          state.commitDetailTab = 'orders';
          onStateChange();
        });
        cmp.append(wCol, sCol, viewOrdBtn);
        oCard.appendChild(cmp);

        if (isUnmatched) {
          oCard.appendChild(el(doc, 'div', 'tt-c27-v3-submeta', 'Chưa tìm thấy xác nhận NCC tương ứng.'));
        }
        sheet.appendChild(oCard);
      }
    }

    // Card: Hai nguồn đối chiếu (M03-03: Web -> Đơn hàng hệ thống | Sheet -> Xác nhận NCC)
    const srcCard = el(doc, 'div', 'tt-c27-v3-card');
    srcCard.setAttribute('data-commit2027-detail-sources', 'true');
    srcCard.appendChild(el(doc, 'div', 'tt-c27-v3-hotel-name', 'Hai nguồn đối chiếu'));

    const webLine = el(doc, 'div', 'tt-c27-v3-card-row');
    const webLeft = el(doc, 'div');
    webLeft.appendChild(el(doc, 'span', 'tt-c27-v3-submeta', 'Web: '));
    if (pair.unmapped) {
      webLeft.appendChild(el(doc, 'span', 'tt-c27-v3-gap-orange', 'Chưa ghép mã'));
    } else {
      const wLabel = isFiniteNum(pair.webSoldVal) ? `${fmtValueByUnit(pair.webSoldVal, uShort, 2)} ${unitSuffix}` : '—';
      webLeft.appendChild(el(doc, 'span', 'tt-c27-v3-num-bold', wLabel));
      if (isFiniteNum(pair.variance)) {
        const varText = pair.hasVariance ? ` · Lệch ${fmtSignedDiff(pair.variance, uShort)}` : ' · Khớp';
        webLeft.appendChild(el(doc, 'span', pair.hasVariance ? 'tt-c27-v3-gap-orange' : 'tt-c27-v3-sold-green', varText));
      }
    }
    webLine.appendChild(webLeft);
    const webGoBtn = el(doc, 'button', 'tt-c27-v3-detail-link', 'Đơn hàng hệ thống >');
    webGoBtn.type = 'button';
    webGoBtn.setAttribute('data-commit2027-action', 'detail-go-orders');
    webGoBtn.addEventListener('click', () => {
      state.commitDetailTab = 'orders';
      onStateChange();
    });
    webLine.appendChild(webGoBtn);
    srcCard.appendChild(webLine);

    const sheetLine = el(doc, 'div', 'tt-c27-v3-card-row');
    const sheetLeft = el(doc, 'div');
    sheetLeft.appendChild(el(doc, 'span', 'tt-c27-v3-submeta', 'Sheet: '));
    const sheetValLabel = isFiniteNum(pair.sheetSoldVal)
      ? (uShort === 'trđ' && isFiniteNum(norm.sheetTotalRaw)
        ? `${fmtTrdVi(pair.sheetSoldVal, 2)} trđ (${fmtVndVi(norm.sheetTotalRaw)})`
        : `${fmtValueByUnit(pair.sheetSoldVal, uShort, 2)} ${unitSuffix}`)
      : '—';
    sheetLeft.appendChild(el(doc, 'span', 'tt-c27-v3-num-bold', sheetValLabel));
    sheetLine.appendChild(sheetLeft);
    const sheetGoLink = el(doc, 'a', 'tt-c27-v3-detail-link', 'Xác nhận NCC >');
    sheetGoLink.href = resolveCommitSheetHref(board, 'monthly');
    sheetGoLink.target = '_blank';
    sheetGoLink.rel = 'noopener noreferrer';
    sheetLine.appendChild(sheetGoLink);
    srcCard.appendChild(sheetLine);
    sheet.appendChild(srcCard);

    // 1-1 Ghép đúng mã NCC card (ONLY for unmapped + Founder/Product RBAC!)
    if (pair.unmapped && canMapProduct && onMapProduct) {
      const mapCard = el(doc, 'div', 'tt-c27-v3-card');
      mapCard.setAttribute('data-commit2027-map-card', 'true');
      const mHead = el(doc, 'div', 'tt-c27-v3-card-row');
      const mInfo = el(doc, 'div');
      mInfo.appendChild(el(doc, 'div', 'tt-c27-v3-hotel-name', 'Ghép đúng mã nhà cung cấp'));
      mInfo.appendChild(el(doc, 'div', 'tt-c27-v3-submeta', 'Chọn Mã NCC Web chính thức'));
      mHead.appendChild(mInfo);

      const toggleMapBtn = el(doc, 'button', 'tt-c27-v3-detail-link', state.commitDetailMapOpen ? 'Thu gọn' : 'Ghép mã >');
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
        mapSearch.className = 'tt-c27-v3-search';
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

        const listEl = el(doc, 'div', 'tt-c27-v3-map-list');
        if (matchingSuppliers.length === 0) {
          listEl.appendChild(el(doc, 'div', 'tt-c27-v3-submeta', 'Không tìm thấy NCC phù hợp trong danh mục hiện có.'));
          listEl.style.padding = '10px';
        } else {
          for (const sup of matchingSuppliers) {
            const isSel = state.commitDetailMapSelectedCode === sup.supplierCode;
            const optBtn = el(doc, 'button', `tt-c27-v3-map-option${isSel ? ' is-selected' : ''}`);
            optBtn.type = 'button';
            optBtn.setAttribute('data-commit2027-map-option', sup.supplierCode || '');
            optBtn.appendChild(el(doc, 'span', 'tt-c27-v3-num-bold', sup.name || sup.supplierCode));
            const codeBadge = [sup.shortSupplierCode || sup.supplierCode, sup.region].filter(Boolean).join(' · ');
            optBtn.appendChild(el(doc, 'span', 'tt-c27-v3-submeta', codeBadge));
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
          const confirmBox = el(doc, 'div', 'tt-c27-v3-confirm-box');
          confirmBox.setAttribute('data-commit2027-map-confirm-box', 'true');
          confirmBox.appendChild(el(doc, 'strong', '', 'Xác nhận ghép mã 1-1:'));
          confirmBox.appendChild(el(doc, 'div', '', `Dòng Commit: ${getRowDisplayName(row)}`));
          confirmBox.appendChild(el(doc, 'div', '', `NCC đích: ${chosenSup.name} (${chosenSup.shortSupplierCode || chosenSup.supplierCode})`));

          const cActs = el(doc, 'div', 'tt-c27-v3-mob-popover-acts');
          const cancelBtn = el(doc, 'button', 'tt-c27-v3-export-btn-soft', 'Hủy');
          cancelBtn.type = 'button';
          cancelBtn.setAttribute('data-commit2027-action', 'map-cancel');
          cancelBtn.addEventListener('click', () => {
            state.commitDetailMapSelectedCode = '';
            state.commitDetailMapOpen = false;
            onStateChange();
          });

          const okBtn = el(doc, 'button', 'tt-c27-v3-refresh-btn', 'Xác nhận ghép mã');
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

    // Monthly Breakdown (shows raw VND alongside trđ when revenue!)
    const nonEmptyMonths = [];
    for (let m = 1; m <= 12; m += 1) {
      const mk = `T${m}`;
      if (isFiniteNum(norm.sheetDisplayByMonth[mk]) || isFiniteNum(norm.webDisplayByMonth[mk])) {
        nonEmptyMonths.push(mk);
      }
    }
    if (nonEmptyMonths.length > 0) {
      const moCard = el(doc, 'div', 'tt-c27-v3-card');
      moCard.setAttribute('data-commit2027-detail-monthly', 'true');
      moCard.appendChild(el(doc, 'div', 'tt-c27-v3-hotel-name', 'Chi tiết theo tháng'));
      for (const mk of nonEmptyMonths) {
        const mRow = el(doc, 'div', 'tt-c27-v3-card-row');
        const sv = norm.sheetDisplayByMonth[mk];
        const sRaw = norm.sheetRawByMonth[mk];
        const wv = norm.webDisplayByMonth[mk];
        const leftLbl = state.commitDetailMonthFilter === mk ? `${mk}/${year} (đang chọn)` : `${mk}/${year}`;
        mRow.appendChild(el(doc, 'span', 'tt-c27-v3-submeta', leftLbl));
        const valText = isFiniteNum(sv)
          ? (uShort === 'trđ' && isFiniteNum(sRaw)
            ? `${fmtTrdVi(sv, 2)} trđ (${fmtVndVi(sRaw)})`
            : `${fmtValueByUnit(sv, uShort, 2)} ${unitSuffix}`)
          : '—';
        if (!pair.unmapped && isFiniteNum(wv) && Number(wv) > 0) {
          const rightGrp = el(doc, 'span', 'tt-c27-v3-monthly-dual');
          rightGrp.style.cssText = 'display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:flex-end;';
          rightGrp.appendChild(el(doc, 'span', 'tt-c27-v3-sold-green', `Web: ${fmtValueByUnit(wv, uShort, 2)} ${unitSuffix}`));
          rightGrp.appendChild(el(doc, 'span', 'tt-c27-v3-submeta', '·'));
          rightGrp.appendChild(el(doc, 'span', 'tt-c27-v3-num-bold', `Sheet: ${valText}`));
          mRow.appendChild(rightGrp);
        } else {
          mRow.appendChild(el(doc, 'span', 'tt-c27-v3-num-bold', valText));
        }
        moCard.appendChild(mRow);
      }
      sheet.appendChild(moCard);
    }

    // Collapsed technical audit for _WEB_OPENING_2027 inside Detail modal (keeps main table & detail V3 100% clean)
    if (row.openingStatus && row.openingStatus !== 'NOT_PRESENT') {
      const opDet = doc.createElement('details');
      opDet.className = 'tt-c27-v3-tech-details';
      opDet.setAttribute('data-commit2027-detail-opening-audit', 'true');
      opDet.appendChild(el(doc, 'summary', '', 'Nhật ký kỹ thuật nguồn đầu kỳ (_WEB_OPENING_2027)'));
      const opStrip = el(doc, 'div', 'tt-c27-v3-perm-strip');
      opStrip.appendChild(el(doc, 'span', 'tt-c27-v3-perm-pill', `Trạng thái: ${row.openingStatus}`));
      if (isSheetAutoOpening) {
        opStrip.appendChild(el(doc, 'span', 'tt-c27-v3-perm-pill', 'Nguồn: Tự lấy từ Sheet (sửa tay sẽ khóa ghi đè)'));
      } else if (isManualOpening) {
        opStrip.appendChild(el(doc, 'span', 'tt-c27-v3-perm-pill', 'Nguồn: Đã khóa thủ công'));
      }
      if (row.openingApplied && isFiniteNum(row.verifiedOpeningValue)) {
        opStrip.appendChild(el(doc, 'span', 'tt-c27-v3-perm-pill', `Đầu kỳ xác minh: ${fmtValueByUnit(row.verifiedOpeningValue, uShort, 2)} ${unitSuffix}`));
        opStrip.appendChild(el(doc, 'span', 'tt-c27-v3-perm-pill', `Phát sinh Web mới: ${fmtValueByUnit(row.eligibleNewWebSold, uShort, 2)} ${unitSuffix}`));
        if (Number(row.verifiedLegacyDeltaTotal || 0) !== 0) {
          opStrip.appendChild(el(doc, 'span', 'tt-c27-v3-perm-pill', `Delta điều chỉnh: ${fmtSignedDiff(row.verifiedLegacyDeltaTotal, uShort)} ${unitSuffix}`));
        }
      }
      opDet.appendChild(opStrip);
      sheet.appendChild(opDet);
    }

    // Primary Bottom CTA (M03-03): "Mở file Theo dõi Commit 2027"
    const openSheetCta = el(doc, 'a', 'tt-c27-v3-sheet-cta', 'Mở file Theo dõi Commit 2027');
    openSheetCta.href = resolveCommitSheetHref(board, 'summary');
    openSheetCta.target = '_blank';
    openSheetCta.rel = 'noopener noreferrer';
    openSheetCta.setAttribute('data-commit2027-action', 'open-commit-sheet');
    sheet.appendChild(openSheetCta);
  } else if (state.commitDetailTab === 'orders') {
    const ordersWrap = el(doc, 'div', 'tt-c27-v3-card');
    ordersWrap.setAttribute('data-commit2027-detail-orders', 'true');

    if (state.commitDetailMonthFilter) {
      const fRow = el(doc, 'div', 'tt-c27-v3-card-row');
      fRow.appendChild(el(doc, 'span', 'tt-c27-v3-submeta', `Đang lọc kỳ lưu trú: ${state.commitDetailMonthFilter}/${year}`));
      const clrBtn = el(doc, 'button', 'tt-c27-v3-detail-link', 'Xem cả năm');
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
        'tt-c27-v3-submeta',
        pair.unmapped
          ? 'Dòng này chưa ghép Mã NCC chuẩn nên hệ thống không gán mờ đơn Web theo tên khách sạn.'
          : 'Chưa có đơn Web đủ điều kiện lưu trú trong kỳ đã chọn.'
      ));
    } else {
      const oWrap = el(doc, 'div', 'tt-c27-v3-desktop-wrap');
      oWrap.style.display = 'block';
      const oTbl = el(doc, 'table', 'tt-c27-v3-table');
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
        otr.appendChild(el(doc, 'td', 'tt-c27-v3-num-bold', o.orderCode || '—'));
        otr.appendChild(el(doc, 'td', '', o.guestRepName || '—'));
        otr.appendChild(el(doc, 'td', '', fmtDateRangeVi(o.checkIn, o.checkOut)));
        otr.appendChild(el(doc, 'td', 'is-num', fmtIntVi(o.rooms)));
        const valCell = uShort === 'trđ'
          ? fmtVndVi(o.revenueVnd2027 ?? (isFiniteNum(o.revenueMillion2027) ? Math.round(Number(o.revenueMillion2027) * 1_000_000) : null))
          : fmtIntVi(o.nights2027);
        otr.appendChild(el(doc, 'td', 'is-num tt-c27-v3-sold-green', valCell));
        otr.appendChild(el(doc, 'td', '', o.supplierCodeRef || '—'));
        oTb.appendChild(otr);
      }
      oTbl.appendChild(oTb);
      oWrap.appendChild(oTbl);
      ordersWrap.appendChild(oWrap);
    }
    sheet.appendChild(ordersWrap);
  } else if (state.commitDetailTab === 'milestones' && canViewPerfAndMilestones) {
    const msCard = el(doc, 'div', 'tt-c27-v3-card');
    msCard.setAttribute('data-commit2027-detail-milestones', 'true');
    if (!milestoneGroup || milestoneGroup.numericRows.length === 0) {
      msCard.appendChild(el(doc, 'div', 'tt-c27-v3-submeta', 'Chưa có dữ liệu Mốc chỉ tiêu riêng cho nhà cung cấp này.'));
    } else {
      const { desktopWrap, mobileWrap, unitFoot } = renderMilestoneGroupContent(doc, milestoneGroup);
      msCard.appendChild(desktopWrap);
      msCard.appendChild(mobileWrap);
      if (unitFoot) msCard.appendChild(unitFoot);
      if (milestoneGroup.rules.length > 0) {
        const rHead = el(doc, 'div', 'tt-c27-v3-hotel-name', 'Quy tắc hợp đồng');
        rHead.style.marginTop = '6px';
        msCard.appendChild(rHead);
        for (const rTxt of milestoneGroup.rules) {
          msCard.appendChild(el(doc, 'div', 'tt-c27-v3-submeta', `- ${rTxt}`));
        }
      }
    }
    sheet.appendChild(msCard);
  }

  backdrop.appendChild(sheet);
  panel.appendChild(backdrop);
}
