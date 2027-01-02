/**
 * Times Travel CTV v6.11.0 (Thẻ 26 Đợt 2 — #3 T26-M03)
 * Unified KPI & Commission 2027 UI matching 100% mockups M03-01..M03-08:
 * - Founder / SuperAdmin: 3 primary tabs [KPI | Hoa hồng | Thiết lập]
 *     - Thiết lập has 4 compact sub-pills: [Chỉ tiêu KPI | Quy chế hoa hồng | Mentor – Mentee | Giữ lại 5% & LN cty]
 *       + Cashflow 2026-2027 source status & Fail-Closed Dry-Run button (_WEB_KPI_SYNC_2027)
 * - General Accountant (NV005): 2 tabs [KPI | Hoa hồng] (company scope + lock/export; read-only KPI targets & policies)
 * - Manager (Quản lý VP): 2 tabs [KPI (own branch read-only, 0 edit) | Hoa hồng (personal only, 0 peer leak)]
 * - Sales: 2 tabs [KPI | Hoa hồng] (ZERO "của tôi", inline "?" rule explanation)
 * - Payment Accountant (NV007): minimalist "Chi hoa hồng đã duyệt" screen calling payment_approved_payouts
 *   with exact 7 allowlist columns (0 KPI tab, 0 Setup tab, 0 profit/rate %)
 * - NV006 / Product / CTV / IT: hard access-denied view (0 API calls)
 * - Separate "Thưởng điểm QR Tingee" line (0% retention), "Chờ công thức" for PENDING_FORMULA (never 0đ),
 *   "Live đang khóa (Pilot)" safety badge, Server Pagination (10 / 50 / Tất cả),
 *   Mobile 320-430px 0 horizontal scroll, Desktop 1024-1920px 1 row/staff.
 * Hygiene: Zero Unicode Emoji, Zero External CDN, XSS-safe DOM APIs, 0 ESLint errors.
 */

import {
  createOpsPageSizeState,
  renderOpsPageSizeBar,
  renderOpsLoadMoreButton
} from '../../utils/OpsPaginationBar.js';
import { resolveCommissionTabGuide } from '../../utils/OpsWorkspaceGuideData.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const V6110_STYLE_ID = 'ops-comm-v6110-styles';

const BLOCKER_MESSAGES = {
  ORDER_NET_INCOMPLETE: 'Thiếu giá NET (chưa thể tính lợi nhuận đơn)',
  LOYALTY_GRACE_UNRESOLVED: 'Điểm thưởng CTV đang ân hạn 24h hoặc chờ xử lý',
  ORDER_LOCKED: 'Đơn đã được khóa trước đó',
  LOCK_PERMISSION_DENIED: 'Tài khoản không có quyền khóa/mở khóa đơn',
  PERIOD_ALREADY_LOCKED: 'Kỳ hoa hồng đã chốt khóa bất biến, không được ghi đè hồi tố',
  COMMISSION_2027_LIVE_LOCKED: 'Hoa hồng 2027 đang khóa trên Live chờ Founder nghiệm thu Pilot'
};

const CUSTOMER_SOURCE_OPTIONS = Object.freeze([
  { value: 'self_found', label: 'Khách cá nhân' },
  { value: 'company_lead', label: 'Khách công ty' },
  { value: 'ctv', label: 'Khách qua CTV' },
  { value: 'all', label: 'Tất cả nguồn khách' }
]);

const BRANCH_FILTER_OPTIONS = Object.freeze([
  { value: '', label: 'Tất cả văn phòng' },
  { value: 'VPHN', label: 'Hà Nội' },
  { value: 'VPĐN', label: 'Đà Nẵng' },
  { value: 'VPPT', label: 'Phú Thọ' },
  { value: 'VPHCM', label: 'Hồ Chí Minh' },
  { value: 'HQ', label: 'Trụ sở' },
  { value: 'ONLINE', label: 'Online' }
]);

const MONTHLY_STATUS_PILLS = Object.freeze([
  { value: 'ALL', label: 'Tất cả' },
  { value: 'READY_TO_LOCK', label: 'Chờ chốt' },
  { value: 'LOCKED', label: 'Đã chốt' },
  { value: 'PAID', label: 'Đã chi' },
  { value: 'MISSING_NET', label: 'Thiếu NET' },
  { value: 'PENDING_FORMULA', label: 'Chờ công thức' }
]);

const KPI_STATUS_FILTERS = Object.freeze([
  { value: 'ALL', label: 'Tất cả mức KPI' },
  { value: 'ACHIEVED', label: 'Đạt (>= 100%)' },
  { value: 'NEAR', label: 'Sát KPI (95–<100%)' },
  { value: 'BELOW', label: 'Dưới 95%' },
  { value: 'NO_TARGET', label: 'Chưa giao KPI' }
]);

const SERVER_PAGE_SIZE_OPTIONS = Object.freeze([
  { value: '10', label: '10 dòng' },
  { value: '50', label: '50 dòng' },
  { value: 'all', label: 'Tất cả' }
]);

const SETUP_SUBPILLS = Object.freeze([
  { key: 'targets', label: 'Chỉ tiêu KPI' },
  { key: 'policy', label: 'Quy chế hoa hồng' },
  { key: 'mentor', label: 'Mentor – Mentee' },
  { key: 'retention_company', label: 'Giữ lại 5% & LN cty' }
]);

const V6110_SCOPED_CSS = `
.ops-comm-page { display:flex; flex-direction:column; gap:8px; color:#182420; font-family:'Be Vietnam Pro',system-ui,-apple-system,'Segoe UI',Roboto,sans-serif; max-width:100%; overflow-x:hidden; box-sizing:border-box; }
.ops-comm-page *, .ops-comm-page *::before, .ops-comm-page *::after { box-sizing:border-box; }
.ops-comm-breadcrumb { font-size:12.5px; color:#5C6B66; font-weight:500; }
.ops-comm-hero { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px; }
.ops-comm-hero-left { display:flex; flex-wrap:wrap; align-items:center; gap:8px; min-width:0; }
.ops-comm-hero-title { margin:0; font-size:22px; font-weight:800; color:#113B2B; letter-spacing:-0.02em; }
.ops-comm-hero-sub { margin:2px 0 0; font-size:13px; color:#5C6B66; width:100%; }
.ops-comm-hero-actions { display:flex; flex-wrap:wrap; align-items:center; gap:8px; }
.ops-comm-live-lock-badge { display:inline-flex; align-items:center; gap:5px; padding:4px 10px; border-radius:999px; background:#FEF3C7; border:1px solid #F59E0B; color:#92400E; font-size:11.5px; font-weight:800; white-space:nowrap; }
.ops-comm-help-btn { width:32px; height:32px; border-radius:999px; border:1px solid #D8DFDC; background:#FFFFFF; color:#113B2B; font-size:14px; font-weight:800; cursor:pointer; display:inline-flex; align-items:center; justify-content:center; flex-shrink:0; }
.ops-comm-help-btn:hover, .ops-comm-help-btn[aria-expanded="true"] { background:#FDF2F4; border-color:#9F1239; color:#9F1239; }
.ops-comm-help-box { background:#FFFFFF; border:1px solid #E5D4D8; border-left:4px solid #9F1239; border-radius:12px; padding:12px 14px; font-size:13px; line-height:1.5; color:#2B3A35; display:flex; flex-direction:column; gap:6px; }
.ops-comm-help-box ul { margin:4px 0 0; padding-left:18px; display:flex; flex-direction:column; gap:4px; }
.ops-comm-btn { display:inline-flex; align-items:center; justify-content:center; gap:6px; padding:9px 14px; border-radius:10px; font-size:13.5px; font-weight:700; cursor:pointer; border:1px solid #D8DFDC; background:#FFFFFF; color:#182420; transition:background 0.15s,border-color 0.15s; white-space:nowrap; }
.ops-comm-btn:hover:not(:disabled) { background:#F5F8F6; border-color:#B7C4BF; }
.ops-comm-btn:disabled { opacity:0.55; cursor:not-allowed; }
.ops-comm-btn.is-burgundy { background:#9F1239; border-color:#9F1239; color:#FFFFFF; }
.ops-comm-btn.is-burgundy:hover:not(:disabled) { background:#881337; }
.ops-comm-btn.is-forest { background:#113B2B; border-color:#113B2B; color:#FFFFFF; }
.ops-comm-btn.is-sm { padding:6px 11px; font-size:12.5px; border-radius:8px; }
.ops-comm-main-tabs { display:grid; grid-auto-flow:column; grid-auto-columns:minmax(0,1fr); gap:4px; background:#FFFFFF; border:1px solid #E4E8E6; border-radius:12px; padding:4px; }
.ops-comm-main-tab { padding:9px 10px; border-radius:9px; border:0; background:transparent; color:#53635D; font-size:13.5px; font-weight:700; cursor:pointer; text-align:center; white-space:nowrap; }
.ops-comm-main-tab.is-active { background:#FDF2F4; color:#9F1239; }
.ops-comm-setup-pills { display:flex; flex-wrap:wrap; gap:6px; }
.ops-comm-setup-pill { padding:7px 12px; border-radius:999px; border:1px solid #DCE2DF; background:#FFFFFF; color:#3F4F4A; font-size:12.5px; font-weight:700; cursor:pointer; white-space:nowrap; }
.ops-comm-setup-pill.is-active { background:#9F1239; border-color:#9F1239; color:#FFFFFF; }
.ops-comm-kpi-grid-4 { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:10px; }
.ops-comm-kpi-grid-5 { display:grid; grid-template-columns:repeat(5,minmax(0,1fr)); gap:10px; }
@media (max-width: 1120px) { .ops-comm-kpi-grid-5 { grid-template-columns:repeat(3,minmax(0,1fr)); } }
@media (max-width: 640px) { .ops-comm-kpi-grid-5 { grid-template-columns:repeat(2,minmax(0,1fr)); } }
.ops-comm-kpi-inline-badge { display:inline-flex; align-items:center; gap:4px; margin-top:3px; padding:2px 7px; border-radius:999px; font-size:10.5px; font-weight:700; white-space:nowrap; }
.ops-comm-kpi-inline-badge.is-waiting-service { background:#EFF6FF; border:1px solid #BFDBFE; color:#1D4ED8; }
.ops-comm-kpi-inline-badge.is-missing-net { background:#FEF3C7; border:1px solid #FDE68A; color:#92400E; }
.ops-comm-kpi-inline-badge.is-retro { background:#F3E8FF; border:1px solid #DDD6FE; color:#6D28D9; }
.ops-comm-kpi-mob-card { display:flex; flex-direction:column; gap:7px; background:#FFFFFF; border:1px solid #DDE5E0; border-radius:12px; padding:10px 12px; cursor:pointer; }
.ops-comm-kpi-mob-card:active { background:#F5FAF7; }
.ops-comm-kpi-mob-card-top { display:flex; align-items:flex-start; justify-content:space-between; gap:8px; }
.ops-comm-kpi-mob-metrics { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:6px; padding-top:6px; border-top:1px solid #EEF2F0; }
.ops-comm-kpi-mob-metric { display:flex; flex-direction:column; gap:1px; min-width:0; }
.ops-comm-kpi-mob-metric-lbl { font-size:10.5px; color:#5C6B66; font-weight:600; }
.ops-comm-kpi-mob-metric-val { font-size:12.5px; font-weight:800; color:#112A22; font-variant-numeric:tabular-nums; white-space:nowrap; }
.ops-comm-kpi-mob-badges { display:flex; flex-wrap:wrap; gap:5px; }
.ops-comm-kpi-editor-inline { background:#FAFCFB; border:1px solid #CFE0D7; border-radius:14px; padding:12px; display:flex; flex-direction:column; gap:10px; }
.ops-comm-kpi-box { background:#FFFFFF; border:1px solid #E2E7E4; border-radius:12px; padding:8px 11px; display:flex; flex-direction:column; gap:2px; min-width:0; }
.ops-comm-kpi-box.is-mint { background:#EAF4EE; border-color:#C6E0D1; }
.ops-comm-kpi-label { font-size:12px; font-weight:600; color:#5C6B66; }
.ops-comm-kpi-val { font-size:20px; font-weight:800; color:#113B2B; font-variant-numeric:tabular-nums; word-break:break-word; }
.ops-comm-kpi-val.is-amber { color:#B45309; }
.ops-comm-kpi-val.is-burgundy { color:#9F1239; }
.ops-comm-kpi-sub { font-size:11.5px; color:#697A74; }
.ops-comm-forest-hero { background:#113B2B; color:#FFFFFF; border-radius:16px; padding:16px; display:flex; flex-direction:column; gap:10px; }
.ops-comm-forest-eyebrow { font-size:11.5px; font-weight:700; letter-spacing:0.04em; opacity:0.86; text-transform:uppercase; }
.ops-comm-forest-row { display:flex; align-items:baseline; justify-content:space-between; gap:8px; flex-wrap:wrap; }
.ops-comm-forest-big { font-size:30px; font-weight:800; line-height:1.1; font-variant-numeric:tabular-nums; }
.ops-comm-forest-frac { font-size:14px; font-weight:700; opacity:0.92; font-variant-numeric:tabular-nums; }
.ops-comm-forest-note { font-size:12.5px; opacity:0.9; }
.ops-comm-progress-track { width:100%; height:8px; background:#E5ECE8; border-radius:999px; overflow:hidden; }
.ops-comm-forest-hero .ops-comm-progress-track { background:rgba(255,255,255,0.22); }
.ops-comm-progress-fill { height:100%; border-radius:999px; transition:width 0.2s; background:#16794B; }
.ops-comm-progress-fill.is-amber { background:#D97706; }
.ops-comm-progress-fill.is-burgundy { background:#9F1239; }
.ops-comm-kpi-mobile-summary { display:none; background:#FFFFFF; border:1px solid #DDE5E0; border-radius:14px; padding:12px 14px; flex-direction:column; gap:8px; }
.ops-comm-kpi-mob-top { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; }
.ops-comm-kpi-mob-col { display:flex; flex-direction:column; gap:2px; min-width:0; }
.ops-comm-kpi-mob-col + .ops-comm-kpi-mob-col { border-left:1px solid #E5ECE8; padding-left:12px; }
.ops-comm-kpi-mob-counts { font-size:12px; color:#64748B; font-weight:500; line-height:1.35; }
.ops-comm-kpi-mob-hdr { display:grid; grid-template-columns:minmax(0,1.65fr) minmax(0,0.75fr) minmax(0,0.55fr) minmax(0,0.7fr); gap:6px; padding:8px 12px; background:#E3F1EA; border-radius:10px; font-size:12px; font-weight:800; color:#113B2B; align-items:center; }
.ops-comm-kpi-mob-hdr span:not(:first-child) { text-align:right; }
.ops-comm-kpi-mob-row { display:grid; grid-template-columns:minmax(0,1.65fr) minmax(0,0.75fr) minmax(0,0.55fr) minmax(0,0.7fr); gap:6px; align-items:center; background:#FFFFFF; border:1px solid #DDE5E0; border-radius:12px; padding:10px 12px; cursor:pointer; }
.ops-comm-kpi-mob-row:active { background:#F5FAF7; }
.ops-comm-kpi-mob-num { text-align:right; font-size:13px; font-weight:800; color:#112A22; font-variant-numeric:tabular-nums; white-space:nowrap; }
.ops-comm-kpi-mob-pct { display:inline-flex; align-items:center; justify-content:flex-end; gap:5px; font-size:13px; font-weight:800; font-variant-numeric:tabular-nums; white-space:nowrap; }
.ops-comm-kpi-mob-chev { color:#9F1239; font-weight:800; font-size:14px; }
.ops-comm-kpi-counts-3 { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:6px; padding-top:8px; border-top:1px solid #EDF1EF; font-size:12px; }
.ops-comm-filter-strip { display:flex; flex-wrap:wrap; align-items:center; gap:8px; }
.ops-comm-filter-strip .ops-input, .ops-comm-filter-strip .ops-select { min-height:38px; border-radius:10px; max-width:100%; }
.ops-comm-filter-search { flex:1 1 200px; min-width:140px; }
.ops-comm-filter-page-size { margin-left:auto; flex:0 0 auto; width:auto !important; }
.ops-comm-status-pills { display:flex; flex-wrap:wrap; gap:6px; }
.ops-comm-status-filter-btn { padding:6px 12px; border-radius:999px; border:1px solid #DCE2DF; background:#FFFFFF; color:#4D5E58; font-size:12.5px; font-weight:700; cursor:pointer; }
.ops-comm-status-filter-btn.is-active { background:#FDF2F4; border-color:#9F1239; color:#9F1239; }
.ops-comm-meta-bar { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px; font-size:12.5px; color:#5C6B66; }
.ops-comm-meta-left { display:flex; flex-wrap:wrap; align-items:center; gap:10px; }
.ops-comm-meta-right { display:flex; flex-wrap:wrap; align-items:center; gap:6px; }
.ops-comm-page-select { min-height:32px; padding:4px 10px; border-radius:8px; border:1px solid #D8DFDC; background:#FFFFFF; color:#182420; font-size:12.5px; font-weight:700; cursor:pointer; }
.ops-comm-table-card { background:#FFFFFF; border:1px solid #E2E7E4; border-radius:14px; overflow:hidden; }
.ops-comm-table-scroll { width:100%; overflow-x:auto; }
.ops-comm-monthly-table { width:100%; border-collapse:collapse; font-size:13.5px; font-variant-numeric:tabular-nums; }
.ops-comm-monthly-table thead th { background:#F5F7F6; color:#3E504A; font-weight:700; padding:8px 10px; text-align:left; font-size:12px; white-space:nowrap; border-bottom:1px solid #E4E9E7; }
.ops-comm-monthly-table tbody td { padding:8px 10px; border-bottom:1px solid #EDF1EF; vertical-align:middle; }
.ops-comm-monthly-table tbody tr { cursor:pointer; transition:background 0.12s; }
.ops-comm-monthly-table tbody tr:hover { background:#F8FAF9; }
.ops-comm-monthly-table tfoot td { padding:12px; font-weight:800; background:#F8FAF9; border-top:1px solid #DCE3DF; color:#113B2B; }
.ops-comm-num { text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap; }
.ops-comm-staff-name { font-weight:800; color:#113B2B; display:block; }
.ops-comm-staff-branch { font-size:12px; color:#697A74; display:block; margin-top:2px; }
.ops-comm-status-pill { display:inline-flex; align-items:center; justify-content:center; padding:4px 10px; border-radius:999px; font-size:12px; font-weight:700; white-space:nowrap; }
.ops-comm-status-pill.is-mint { background:#EAF4EE; color:#113B2B; }
.ops-comm-status-pill.is-locked { background:#113B2B; color:#FFFFFF; }
.ops-comm-status-pill.is-amber { background:#FEF3C7; color:#92400E; }
.ops-comm-status-pill.is-burgundy { background:#FDF2F4; color:#9F1239; }
.ops-comm-status-pill.is-neutral { background:#F1F4F2; color:#4D5E58; }
.ops-comm-link-cta { border:0; background:transparent; color:#9F1239; font-size:12.5px; font-weight:700; cursor:pointer; padding:4px 6px; white-space:nowrap; }
.ops-comm-amber-bar { background:#FEF3C7; border:1px solid #FDE68A; color:#92400E; border-radius:12px; padding:11px 14px; font-size:13px; font-weight:600; }
.ops-comm-rose-bar { background:#FDF2F4; border:1px solid #FBCFE8; color:#9F1239; border-radius:12px; padding:10px 14px; font-size:13px; font-weight:700; display:flex; align-items:center; justify-content:space-between; gap:8px; }
.ops-comm-mobile-list { display:none; flex-direction:column; gap:10px; }
.ops-comm-mobile-card { background:#FFFFFF; border:1px solid #E2E7E4; border-radius:14px; padding:13px 14px; display:flex; flex-direction:column; gap:8px; cursor:pointer; }
.ops-comm-mobile-card-top { display:flex; align-items:flex-start; justify-content:space-between; gap:8px; }
.ops-comm-mobile-metrics { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:8px; padding-top:8px; border-top:1px solid #EDF1EF; }
.ops-comm-mobile-m-lbl { font-size:11.5px; color:#697A74; }
.ops-comm-mobile-m-val { font-size:13.5px; font-weight:800; color:#113B2B; font-variant-numeric:tabular-nums; margin-top:2px; }
.ops-comm-mobile-footer { display:none; grid-template-columns:1fr; gap:8px; }
.ops-comm-breakdown-card { background:#FFFFFF; border:1px solid #E2E7E4; border-radius:14px; padding:14px 16px; display:flex; flex-direction:column; gap:10px; }
.ops-comm-breakdown-row { display:flex; align-items:flex-start; justify-content:space-between; gap:10px; font-size:13.5px; }
.ops-comm-breakdown-row.is-total { padding-top:10px; border-top:1px solid #E4E9E7; font-weight:800; font-size:16px; color:#9F1239; }
.ops-comm-breakdown-sub { font-size:11.5px; color:#5C6B66; margin-top:2px; }
.ops-comm-nav-row { width:100%; background:#FFFFFF; border:1px solid #E2E7E4; border-radius:12px; padding:12px 14px; display:flex; align-items:center; justify-content:space-between; gap:8px; cursor:pointer; font-size:13.5px; font-weight:700; color:#182420; text-align:left; }
.ops-comm-nav-row:hover { background:#FAFBF9; border-color:#CBD5D1; }
.ops-comm-two-col { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; }
.ops-comm-kpi-input { width:110px; max-width:100%; padding:8px 10px; border-radius:10px; border:1px solid #EEDB9B; background:#FEF9E7; color:#113B2B; font-weight:800; font-size:14px; text-align:right; font-variant-numeric:tabular-nums; }
.ops-comm-sheet-box { background:#FFFFFF; border:1px solid #DCE5E0; border-radius:14px; padding:14px; display:flex; flex-direction:column; gap:10px; }
.ops-comm-policy-grid { display:grid; grid-template-columns:270px minmax(0,1fr); gap:14px; align-items:start; }
.ops-comm-policy-sidebar { background:#FFFFFF; border:1px solid #E2E7E4; border-radius:14px; padding:14px; display:flex; flex-direction:column; gap:10px; }
.ops-comm-policy-staff-btn { width:100%; text-align:left; background:#FFFFFF; border:1px solid #E2E7E4; border-radius:12px; padding:10px 12px; display:flex; align-items:center; justify-content:space-between; gap:8px; cursor:pointer; }
.ops-comm-policy-staff-btn.is-active { background:#EAF4EE; border-color:#113B2B; }
.ops-comm-policy-editor { background:#FFFFFF; border:1px solid #E2E7E4; border-radius:14px; padding:16px; display:flex; flex-direction:column; gap:14px; }
.ops-comm-policy-tier-row { display:grid; grid-template-columns:1.2fr 1.1fr 1fr 0.7fr auto; gap:8px; align-items:center; }
.ops-comm-policy-cards-3 { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:10px; }
.ops-comm-policy-mini-card { border:1px solid #E2E7E4; border-radius:12px; padding:12px; background:#FAFBF9; display:flex; flex-direction:column; gap:6px; }
.ops-comm-preview-bar { background:#EAF4EE; border:1px solid #C6E0D1; border-radius:12px; padding:13px 15px; display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px; }
.ops-comm-personal-wrap { max-width:600px; width:100%; margin:0 auto; display:flex; flex-direction:column; gap:12px; }
.ops-comm-my-order-card { background:#FFFFFF; border:1px solid #E2E7E4; border-radius:13px; padding:12px 14px; display:flex; align-items:center; justify-content:space-between; gap:10px; cursor:pointer; }
.ops-comm-adj-card { background:#FFFFFF; border:1px solid #FDE68A; border-left:4px solid #D97706; border-radius:12px; padding:12px 14px; display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px; }
.ops-comm-inline-bar { width:92px; height:7px; background:#E5ECE8; border-radius:999px; overflow:hidden; display:inline-block; vertical-align:middle; }
.ops-comm-t27-audit { background:#FFFFFF; border:1px solid #D8E2DD; border-radius:14px; padding:12px 14px; display:flex; flex-direction:column; gap:12px; }
.ops-comm-t27-audit > summary { cursor:pointer; font-size:14px; font-weight:800; color:#113B2B; list-style:none; display:flex; align-items:center; justify-content:space-between; gap:8px; }
.ops-comm-t27-audit > summary::-webkit-details-marker { display:none; }
.ops-comm-t27-audit-body { display:flex; flex-direction:column; gap:12px; padding-top:10px; border-top:1px solid #E8EEEC; }
.ops-comm-t27-lock-banner { background:#FEF3C7; border:1px solid #F59E0B; color:#92400E; border-radius:10px; padding:9px 12px; font-size:12.5px; font-weight:700; }
.ops-comm-t27-summary-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(130px,1fr)); gap:8px; }
.ops-comm-t27-stat { background:#F8FAF9; border:1px solid #E2E8E5; border-radius:10px; padding:8px 10px; display:flex; flex-direction:column; gap:2px; }
.ops-comm-t27-stat-lbl { font-size:11.5px; color:#5C6B66; font-weight:600; }
.ops-comm-t27-stat-val { font-size:16px; font-weight:800; color:#113B2B; font-variant-numeric:tabular-nums; }
.ops-comm-t27-stat-val.is-warn { color:#9F1239; }
.ops-comm-unassigned-pill { display:inline-flex; align-items:center; padding:3px 9px; border-radius:999px; background:#F1F5F4; border:1px solid #D5DFDC; color:#475569; font-size:12px; font-weight:700; white-space:nowrap; }
.ops-comm-sync-pill { display:inline-flex; align-items:center; padding:2px 8px; border-radius:999px; font-size:11px; font-weight:700; white-space:nowrap; }
.ops-comm-sync-pill.is-pending { background:#FEF3C7; border:1px solid #F59E0B; color:#92400E; }
.ops-comm-sync-pill.is-synced { background:#EAF4EE; border:1px solid #B7DEC9; color:#113B2B; }
.ops-comm-conflict-warn { background:#FFFBEB; border:1px solid #FDE68A; border-left:4px solid #D97706; border-radius:12px; padding:11px 14px; font-size:13px; color:#78350F; display:flex; flex-direction:column; gap:6px; }
.ops-comm-writeback-bar { background:#FEF3C7; border:1px solid #F59E0B; border-radius:12px; padding:11px 14px; font-size:13px; color:#78350F; display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px; }
.ops-comm-manager-card { background:#FFFFFF; border:1px solid #DCE5E2; border-left:4px solid #113B2B; border-radius:14px; padding:14px 16px; display:flex; flex-direction:column; gap:10px; }
.ops-comm-target-ctrl { display:flex; align-items:center; gap:6px; flex-wrap:wrap; justify-content:flex-end; }
.ops-comm-conflict-modal-list { display:flex; flex-direction:column; gap:10px; max-height:360px; overflow-y:auto; margin:10px 0; }
.ops-comm-conflict-row { border:1px solid #E2E7E4; border-radius:12px; padding:11px 12px; background:#FAFBF9; display:flex; flex-direction:column; gap:8px; }
.ops-comm-conflict-vals { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; font-size:12.5px; }
.ops-comm-conflict-choice { display:flex; flex-wrap:wrap; gap:8px; }
.ops-comm-6states-wrap { background:#FFFFFF; border:1px solid #DCE5E0; border-radius:14px; padding:12px 14px; display:flex; flex-direction:column; gap:10px; }
.ops-comm-6states-head { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px; }
.ops-comm-6states-title { margin:0; font-size:13.5px; font-weight:800; color:#113B2B; }
.ops-comm-6states-badge { display:inline-flex; align-items:center; padding:3px 10px; border-radius:999px; font-size:11.5px; font-weight:700; background:#FEF3C7; color:#92400E; border:1px solid #FDE68A; }
.ops-comm-6states-badge.is-live { background:#EAF4EE; color:#113B2B; border-color:#B7DEC9; }
.ops-comm-6states-grid { display:grid; grid-template-columns:repeat(6,minmax(0,1fr)); gap:8px; }
.ops-comm-6state-card { background:#F8FAF9; border:1px solid #E2E8E5; border-radius:11px; padding:10px 11px; display:flex; flex-direction:column; gap:4px; }
.ops-comm-6state-card.is-mint { background:#EAF4EE; border-color:#C6E0D1; }
.ops-comm-6state-card.is-amber { background:#FFFBEB; border-color:#FDE68A; }
.ops-comm-6state-lbl { font-size:11.5px; font-weight:700; color:#475569; line-height:1.3; }
.ops-comm-6state-val { font-size:15.5px; font-weight:800; color:#113B2B; font-variant-numeric:tabular-nums; line-height:1.2; }
.ops-comm-6state-val.is-amber { color:#B45309; font-size:13px; }
.ops-comm-6state-sub { font-size:11px; color:#64748B; line-height:1.3; }
@media (max-width: 1023.98px) {
  .ops-comm-page { gap:8px; }
  .ops-comm-page .ops-form-stack { gap:8px; }
  .ops-comm-hero { gap:8px; }
  .ops-comm-hero-left { display:none; }
  .ops-comm-hero .ops-comm-main-tabs { order:1; flex:1 0 100%; width:100%; padding:3px; border-radius:12px; }
  .ops-comm-main-tab { padding:8px 6px; font-size:13px; border-radius:9px; color:#1E293B; }
  .ops-comm-main-tab.is-active { background:#FDECEF; color:#9F1239; font-weight:800; }
  .ops-comm-hero-actions { order:2; width:100%; justify-content:flex-end; gap:6px; }
  .ops-comm-filter-strip { display:grid; grid-template-columns:repeat(6,minmax(0,1fr)); gap:8px; align-items:center; }
  .ops-comm-filter-strip input[type="month"] { grid-column:span 3; width:100%; min-height:38px; padding:6px 10px; font-size:13px; }
  .ops-comm-filter-strip .ops-select { grid-column:span 3; width:100%; min-height:38px; padding:6px 10px; font-size:13px; }
  .ops-comm-filter-strip .ops-comm-filter-search { grid-column:span 4; width:100%; min-width:0; min-height:38px; padding:6px 10px; font-size:13px; }
  .ops-comm-filter-strip .ops-comm-btn { grid-column:span 2; width:100%; min-height:38px; padding:6px 8px; font-size:13px; }
  .ops-comm-filter-strip .ops-comm-filter-page-size { grid-column:span 6; justify-self:end; width:auto !important; min-height:32px; padding:4px 10px; font-size:12.5px; }
  .ops-comm-table-card { display:none; }
  .ops-comm-mobile-list { display:flex; gap:7px; }
  .ops-comm-mobile-footer { display:grid; }
  .ops-comm-kpi-grid-4.is-kpi-desktop-4 { display:none; }
  .ops-comm-kpi-mobile-summary { display:flex; }
}
/* v6.11.68 Desktop Compactness (>= 1024px ONLY — matches 01-KPI-hoa-hong-desktop-gon.png; Mobile < 1024px untouched) */
@media (min-width: 1024px) {
  .ops-comm-page { gap:8px; }
  .ops-comm-page .ops-form-stack { gap:8px; }
  .ops-comm-hero { flex-wrap:nowrap; align-items:center; gap:10px; }
  .ops-comm-hero-left { flex-wrap:nowrap; gap:10px; align-items:center; }
  .ops-comm-hero-title { font-size:20px; white-space:nowrap; }
  .ops-comm-hero-actions { margin-left:auto; flex-wrap:nowrap; gap:6px; }
  .ops-comm-main-tabs { display:inline-flex; align-items:center; gap:6px; background:transparent; border:0; border-radius:0; padding:0; width:auto; }
  .ops-comm-main-tab { padding:5px 14px; border-radius:8px; border:1px solid #DCE3DF; background:#FFFFFF; color:#1E293B; font-size:13px; font-weight:700; min-width:74px; }
  .ops-comm-main-tab:hover { border-color:#9F1239; color:#9F1239; }
  .ops-comm-main-tab.is-active { background:#FDF2F4; border-color:#F3C2D1; color:#9F1239; }

  .ops-comm-filter-strip { flex-wrap:nowrap; align-items:center; gap:8px; }
  .ops-comm-filter-strip input[type="month"] { width:150px !important; min-width:145px; max-width:160px; flex:0 0 150px; min-height:34px; padding:5px 10px; font-size:13px; border-radius:8px; }
  .ops-comm-filter-strip .ops-select { width:175px !important; min-width:150px; max-width:195px; flex:0 0 175px; min-height:34px; padding:5px 10px; font-size:13px; border-radius:8px; }
  .ops-comm-filter-strip .ops-comm-filter-search { width:auto !important; flex:1 1 220px; min-width:180px; min-height:34px; padding:5px 10px; font-size:13px; border-radius:8px; }
  .ops-comm-filter-strip .ops-comm-btn { min-height:34px; padding:5px 12px; flex:0 0 auto; border-radius:8px; }
  .ops-comm-filter-strip .ops-comm-filter-page-size { margin-left:auto; flex:0 0 auto; width:auto !important; min-height:34px; padding:5px 10px; border-radius:8px; }

  .ops-comm-kpi-grid-4 { gap:0; background:#FFFFFF; border:1px solid #E2E7E4; border-radius:10px; overflow:hidden; }
  .ops-comm-kpi-box { border:0; border-right:1px solid #EDF1EF; border-radius:0; padding:8px 12px; gap:2px; }
  .ops-comm-kpi-box:last-child { border-right:0; }
  .ops-comm-kpi-label { font-size:11.5px; }
  .ops-comm-kpi-val { font-size:18px; line-height:1.2; }
  .ops-comm-kpi-sub { font-size:11px; }

  .ops-comm-meta-bar { font-size:12px; gap:6px; padding:0 2px; }
  .ops-comm-table-card { border-radius:10px; }
  .ops-comm-monthly-table { font-size:13px; }
  .ops-comm-monthly-table thead th { padding:7px 12px; font-size:12px; background:#EBF1EE; }
  .ops-comm-monthly-table tbody td { padding:6px 12px; line-height:1.25; }
  .ops-comm-monthly-table tfoot td { padding:8px 12px; }
  .ops-comm-staff-name { font-size:13px; }
  .ops-comm-staff-branch { font-size:11px; margin-top:1px; }
  .ops-comm-6states-wrap { padding:8px 12px; gap:6px; border-radius:10px; }
  .ops-comm-6state-card { padding:7px 9px; border-radius:8px; }
  .ops-comm-6state-val { font-size:14px; }
}
/* v6.11.79 Rev2 — Exact 3-Tab Lương & Hoa hồng (TaiChinh-Desktop-KPI-BaMuc & TaiChinh-Mobile-KPI-BaMuc) */
.ops-comm-live-pill-slot:empty { display:none; }
.ops-comm-kpi-unified-card { background:#FFFFFF; border:1px solid #DDE5E0; border-radius:14px; overflow:hidden; gap:0; }
.ops-comm-kpi-unified-card .ops-comm-kpi-box { border:0; border-right:1px solid #EDF1EF; border-radius:0; padding:12px 16px; gap:4px; }
.ops-comm-kpi-unified-card .ops-comm-kpi-box:last-child { border-right:0; }
.ops-comm-kpi-unified-card .ops-comm-kpi-label { font-size:12.5px; color:#5C6B66; font-weight:600; }
.ops-comm-kpi-unified-card .ops-comm-kpi-val { font-size:21px; font-weight:800; color:#113B2B; line-height:1.2; white-space:nowrap; }
.ops-comm-kpi-unified-card .ops-comm-kpi-val.is-amber { color:#B45309; }
.ops-comm-kpi-unified-card .ops-comm-kpi-sub { font-size:11.5px; color:#697A74; line-height:1.3; }
.ops-comm-kpi-unified-card .ops-comm-progress-track { margin-top:4px; height:6px; }
.ops-comm-filter-page-pill { display:inline-flex; align-items:center; gap:4px; flex:0 0 auto; }
.ops-comm-filter-page-btn { border:1px solid #D8DFDC; background:#FFFFFF; color:#182420; border-radius:9px; min-height:34px; padding:5px 11px; font-size:12.5px; font-weight:700; cursor:pointer; white-space:nowrap; }
.ops-comm-filter-page-btn:hover:not(:disabled) { border-color:#113B2B; color:#113B2B; background:#F4FAF7; }
.ops-comm-filter-page-btn:disabled { opacity:0.5; cursor:default; }
.ops-comm-mob-inline-util { display:none; }
.ops-comm-kpi-mob-page-row { display:none; justify-content:flex-end; align-items:center; gap:6px; font-size:12.5px; font-weight:700; color:#3F4F4A; }
.ops-comm-kpi-mob-table-card { display:none; background:#FFFFFF; border:1px solid #DDE5E0; border-radius:14px; overflow:hidden; flex-direction:column; }
.ops-comm-kpi-mob-tbl-head { display:grid; grid-template-columns:minmax(0,1.7fr) minmax(32px,0.5fr) minmax(38px,0.58fr) minmax(32px,0.48fr) minmax(56px,0.72fr); gap:6px; padding:9px 12px; background:#E3F1EA; color:#113B2B; font-size:12px; font-weight:800; align-items:center; }
.ops-comm-kpi-mob-tbl-head span:not(:first-child) { text-align:right; }
.ops-comm-kpi-mob-tbl-row { display:grid; grid-template-columns:minmax(0,1.7fr) minmax(32px,0.5fr) minmax(38px,0.58fr) minmax(32px,0.48fr) minmax(56px,0.72fr); gap:6px; padding:11px 12px; border-top:1px solid #EDF2EE; align-items:center; cursor:pointer; background:#FFFFFF; }
.ops-comm-kpi-mob-tbl-row:first-of-type { border-top:0; }
.ops-comm-kpi-mob-tbl-row:active { background:#F5FAF7; }
.ops-comm-kpi-mob-tbl-pct-cell { display:flex; flex-direction:column; align-items:flex-end; gap:4px; }
.ops-comm-kpi-mob-tbl-mini-bar { width:44px; height:4px; border-radius:999px; background:#E5ECE8; overflow:hidden; }
.ops-comm-subview-bar { display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; background:#FFFFFF; border:1px solid #DDE5E0; border-radius:12px; padding:6px 10px; }
.ops-comm-subview-tabs { display:inline-flex; align-items:center; gap:6px; }
.ops-comm-subview-btn { border:1px solid #DCE3DF; background:#FFFFFF; color:#1E293B; border-radius:9px; padding:6px 14px; font-size:13px; font-weight:700; cursor:pointer; white-space:nowrap; }
.ops-comm-subview-btn.is-active { background:#FDF2F4; border-color:#F3C2D1; color:#9F1239; font-weight:800; }
.ops-comm-kpi-mob-top3 { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:8px; }
.ops-comm-kpi-mob-col3 { display:flex; flex-direction:column; gap:2px; min-width:0; }
.ops-comm-kpi-mob-col3 + .ops-comm-kpi-mob-col3 { border-left:1px solid #E5ECE8; padding-left:9px; }
.ops-comm-kpi-mob-col3-lbl { font-size:11.5px; color:#5C6B66; font-weight:600; white-space:nowrap; }
.ops-comm-kpi-mob-col3-val { font-size:18px; font-weight:800; color:#113B2B; font-variant-numeric:tabular-nums; line-height:1.2; white-space:nowrap; }
.ops-comm-kpi-mob-col3-sub { font-size:11px; color:#697A74; line-height:1.25; }
@media (max-width: 1023.98px) {
  .ops-comm-hero.is-kpi-tab .ops-comm-hero-actions { display:none; }
  .ops-comm-mob-inline-util { display:inline-flex; align-items:center; justify-content:center; }
  .ops-comm-kpi-grid-5.ops-comm-kpi-unified-card { display:none; }
  .ops-comm-filter-strip.is-kpi-filter-rev2 { display:flex; flex-wrap:wrap; gap:7px; align-items:center; }
  .ops-comm-filter-strip.is-kpi-filter-rev2 input[type="month"] { flex:1 1 118px; min-width:110px; width:auto; }
  .ops-comm-filter-strip.is-kpi-filter-rev2 .ops-select { flex:1 1 116px; min-width:108px; width:auto; }
  .ops-comm-filter-strip.is-kpi-filter-rev2 .ops-comm-mob-inline-help { flex:0 0 36px; width:36px; height:36px; min-height:36px; padding:0; }
  .ops-comm-filter-strip.is-kpi-filter-rev2 .ops-comm-mob-inline-excel { flex:0 0 auto; min-height:36px; padding:6px 10px; font-size:12.5px; }
  .ops-comm-filter-strip.is-kpi-filter-rev2 .ops-comm-filter-search { flex:1 1 155px; min-width:130px; min-height:36px; }
  .ops-comm-filter-strip.is-kpi-filter-rev2 .ops-comm-kpi-filter-btn { flex:0 0 auto; min-height:36px; padding:6px 12px; width:auto; }
  .ops-comm-filter-strip.is-kpi-filter-rev2 .ops-comm-filter-page-size { flex:0 0 auto; margin-left:0; min-height:36px; padding:5px 8px; width:auto !important; }
  .ops-comm-filter-strip.is-kpi-filter-rev2 .ops-comm-filter-page-pill { display:none; }
  .ops-comm-kpi-mob-page-row { display:flex; }
  .ops-comm-kpi-mob-table-card { display:flex; }
  .ops-comm-mobile-list.is-kpi-legacy-cards { display:none; }
}
@media (min-width: 1024px) {
  .ops-comm-hero { justify-content:space-between; }
  .ops-comm-main-tab { min-height:36px; padding:6px 16px; font-size:13.5px; border-radius:10px; }
  .ops-comm-monthly-table thead th { background:#E3F1EA; color:#113B2B; padding:10px 12px; font-size:12.5px; }
  .ops-comm-monthly-table tbody td { padding:10px 12px; }
}
@media (max-width: 1100px) {
  .ops-comm-6states-grid { grid-template-columns:repeat(3,minmax(0,1fr)); }
}
@media (max-width: 900px) {
  .ops-comm-kpi-grid-4 { grid-template-columns:repeat(2,minmax(0,1fr)); }
  .ops-comm-6states-grid { grid-template-columns:repeat(2,minmax(0,1fr)); }
  .ops-comm-policy-grid { grid-template-columns:1fr; }
  .ops-comm-policy-cards-3 { grid-template-columns:1fr; }
  .ops-comm-policy-tier-row { grid-template-columns:1fr 1fr; }
}
`;

function ensureScopedStyles(doc, rootEl) {
  if (!doc) return;
  if (doc.getElementById && doc.getElementById(V6110_STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = V6110_STYLE_ID;
  style.textContent = V6110_SCOPED_CSS;
  if (doc.head) doc.head.appendChild(style);
  else if (rootEl) rootEl.appendChild(style);
}

function formatVnd(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}đ`;
}

function formatVndComma(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}${digits}đ`;
}

function formatMillionVi(amount) {
  if (amount === null || amount === undefined || !Number.isFinite(Number(amount))) return '—';
  const m = Number(amount) / 1_000_000;
  const rounded = Math.round(m * 100) / 100;
  const str = Number.isInteger(rounded)
    ? String(rounded)
    : String(rounded).replace('.', ',');
  return `${str} trđ`;
}

function formatMillionPlain(amount) {
  if (amount === null || amount === undefined || !Number.isFinite(Number(amount))) return '—';
  const m = Number(amount) / 1_000_000;
  const rounded = Math.round(m * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded).replace('.', ',');
}

function formatSignedMillionVi(amount) {
  if (amount === null || amount === undefined || !Number.isFinite(Number(amount))) return '—';
  const n = Number(amount);
  const sign = n >= 0 ? '+' : '';
  return `${sign}${formatMillionVi(n)}`;
}

function formatPctVi(pct) {
  if (pct === null || pct === undefined || !Number.isFinite(Number(pct))) return '—';
  const r = Math.round(Number(pct) * 10) / 10;
  return `${String(r).replace('.', ',')}%`;
}

function formatNumberPlain(amount) {
  const n = Number(amount);
  if (amount === null || amount === undefined || !Number.isFinite(n)) return '—';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}`;
}

function formatSignedNumberPlain(amount) {
  const n = Number(amount);
  if (amount === null || amount === undefined || !Number.isFinite(n)) return '—';
  const rounded = Math.round(n);
  if (rounded === 0) return '0';
  const sign = rounded > 0 ? '+' : '-';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}`;
}

function formatMonthLabelVi(ym) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym || '').trim());
  if (!m) return String(ym || 'Tháng hiện tại');
  return `Tháng ${m[2]}/${m[1]}`;
}

function shiftMonthYm(ym, delta) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym || '').trim());
  if (!m) return ym;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function formatIsoToDdMmYyyy(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '').trim());
  if (!m) return String(iso || '01/01/2027');
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatDateTimeVi(raw) {
  if (!raw) return '—';
  const d = new Date(raw);
  if (!Number.isFinite(d.getTime())) return String(raw);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${mi}`;
}

function el(doc, tag, className = '', text = '') {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null && text !== '') node.textContent = String(text);
  return node;
}

function createCommSvgIcon(doc, kind) {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('width', '15');
  svg.setAttribute('height', '15');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.9');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const addPath = (d) => {
    const p = doc.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  };
  if (kind === 'check') {
    addPath('M4.5 10.5l3.5 3.5 7.5-8');
  } else if (kind === 'x') {
    addPath('M5.5 5.5l9 9M14.5 5.5l-9 9');
  } else if (kind === 'search') {
    addPath('M14.5 14.5L17.5 17.5');
    const c = doc.createElementNS(SVG_NS, 'circle');
    c.setAttribute('cx', '9');
    c.setAttribute('cy', '9');
    c.setAttribute('r', '5.5');
    svg.appendChild(c);
  } else if (kind === 'filter') {
    addPath('M3 5h14M5 10h10M8 15h4');
  } else if (kind === 'lock') {
    addPath('M6 9V6.5a4 4 0 0 1 8 0V9M5 9h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z');
  } else if (kind === 'chevron') {
    addPath('M7.5 5l5 5-5 5');
  }
  return svg;
}

/**
 * 7-Role UI Resolver mirroring backend resolveCommissionRbacRole (Default-Deny).
 * IT is permitted strictly as 'it_pilot' on Pilot for mock acceptance verification;
 * hard-denied on Live.
 */
export function resolveCommissionUiRole(actor = {}, opts = {}) {
  if (!actor || typeof actor !== 'object') return 'denied';
  const dataEnv = String(opts?.dataEnv || actor.dataEnv || '').trim().toLowerCase();
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona === 'it') {
    return dataEnv === 'pilot' ? 'it_pilot' : 'denied';
  }
  if (persona === 'ctv' || persona === 'product' || persona === 'accountant_tax') {
    return 'denied';
  }
  if (persona === 'accountant_payment') return 'accountant_payment';
  if (persona === 'accountant') return 'accountant_general';
  if (persona === 'manager') return 'manager';
  if (persona === 'sales') return 'sales';
  if (persona === 'founder') return 'founder';

  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const sub = String(actor.accountingSubrole || '').trim().toLowerCase();
  const staffId = String(actor.staffId || actor.staffCode || '').trim().toUpperCase();

  // Explicit IT / Tech: strictly Pilot-only mock acceptance ('it_pilot'), hard-denied on Live
  const isItRole = actor.isIt === true
    || actor.isTech === true
    || ['it', 'tech', 'it_admin', 'developer'].includes(role);
  if (isItRole) {
    return dataEnv === 'pilot' ? 'it_pilot' : 'denied';
  }

  // Explicit CTV / Product / Tax Accountant hard-deny
  if (
    actor.isCtv === true
    || role === 'ctv'
    || actor.isProduct === true
    || ['product', 'product_staff', 'ops_product', 'san_pham'].includes(role)
    || actor.isTaxAccountant === true
    || sub === 'accountant_tax'
    || role === 'accountant_tax'
    || staffId === 'NV006'
  ) {
    if (actor.isSuperAdmin !== true && actor.isFounderViewer !== true && actor.isFounder !== true) {
      return 'denied';
    }
    if (actor.isTaxAccountant === true || staffId === 'NV006') {
      return 'denied';
    }
  }

  // Founder / SuperAdmin
  if (
    actor.isSuperAdmin === true
    || actor.isFounder === true
    || actor.isFounderViewer === true
    || role === 'super_admin'
    || role === 'founder'
  ) {
    return 'founder';
  }

  // Payment Accountant NV007
  if (
    actor.isPaymentAccountant === true
    || sub === 'accountant_payment'
    || role === 'accountant_payment'
    || staffId === 'NV007'
  ) {
    return 'accountant_payment';
  }

  // General Accountant NV005
  if (
    actor.isGeneralAccountant === true
    || actor.isStrictAccountant === true
    || sub === 'accountant_general'
    || role === 'accountant_general'
    || role === 'accountant'
    || role === 'ops_accountant'
    || staffId === 'NV005'
    || actor.isAccountant === true
  ) {
    return 'accountant_general';
  }

  // Manager (Quản lý VP)
  if (
    actor.isManager === true
    || ['manager', 'ops_manager', 'branch_manager', 'team_lead'].includes(role)
  ) {
    return 'manager';
  }

  // Sales / Tour Operator
  if (
    actor.isSales === true
    || ['sales', 'ops_sales', 'tour_operator', 'operator'].includes(role)
    || Boolean(actor.email || staffId)
  ) {
    return 'sales';
  }

  return 'denied';
}

function canActorMutateFinanceVouchers(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isPersonaReadOnly === true) return false;
  if (typeof actor.canMutateFinanceVouchers === 'boolean') return actor.canMutateFinanceVouchers;
  if (actor.isStrictAccountant === true || actor.isGeneralAccountant === true) return true;
  if (actor.isFounderViewer === true || actor.isSuperAdmin === true) return false;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return role === 'accountant' || role === 'ops_accountant' || role === 'accountant_general';
}

function describeBlocker(code) {
  const key = String(code || '').trim().toUpperCase();
  return BLOCKER_MESSAGES[key] || String(code || 'Chưa đủ điều kiện khóa');
}

function resolveCanLockOrder(actor, config, boardRes) {
  if (!canActorMutateFinanceVouchers(actor)) return false;
  if (boardRes && typeof boardRes.canLockOrder === 'boolean') return boardRes.canLockOrder;
  if (actor?.canLockOrder === true || actor?.isStrictAccountant === true) return true;
  const email = String(actor?.email || '').trim().toLowerCase();
  if (!email) return false;
  const approvers = Array.isArray(config?.financeLiveConfig?.lockApproverEmails)
    ? config.financeLiveConfig.lockApproverEmails.map((x) => String(x || '').trim().toLowerCase())
    : [];
  return approvers.includes(email);
}

function resolveCanApproveCommission(actor, config, boardRes) {
  if (!canActorMutateFinanceVouchers(actor)) return false;
  if (boardRes && typeof boardRes.canApproveCommission === 'boolean') return boardRes.canApproveCommission;
  if (actor?.canApproveCommission === true || actor?.isStrictAccountant === true) return true;
  return resolveCanLockOrder(actor, config, boardRes);
}

function normalizeStaffGroups(boardRes) {
  const rawGroups = boardRes?.byStaff || boardRes?.staffBoards || boardRes?.staffGroups || boardRes?.groups;
  if (Array.isArray(rawGroups) && rawGroups.length > 0) {
    return rawGroups.map((g) => {
      const orders = Array.isArray(g.orders) ? g.orders : (Array.isArray(g.items) ? g.items : []);
      return {
        salesEmail: String(g.salesEmail || g.email || 'chua-gan-sales').toLowerCase(),
        salesName: String(g.salesName || g.name || g.salesEmail || 'Chưa gán nhân sự'),
        branch: String(g.branch || ''),
        orders
      };
    });
  }
  const flat = Array.isArray(boardRes?.orders)
    ? boardRes.orders
    : (Array.isArray(boardRes?.items) ? boardRes.items : (Array.isArray(boardRes?.rows) ? boardRes.rows : []));

  const map = new Map();
  for (const row of flat) {
    if (!row || typeof row !== 'object') continue;
    const email = String(row.salesEmail || 'chua-gan-sales').trim().toLowerCase() || 'chua-gan-sales';
    if (!map.has(email)) {
      map.set(email, {
        salesEmail: email,
        salesName: String(row.salesName || row.salesEmail || 'Chưa gán nhân sự'),
        branch: String(row.branch || ''),
        orders: []
      });
    }
    map.get(email).orders.push(row);
  }
  return Array.from(map.values()).sort((a, b) => a.salesName.localeCompare(b.salesName, 'vi'));
}

function computeOrderViewModel(raw, ruleConfigured) {
  const orderCode = String(raw.orderCode || '');
  const orderStatus = String(raw.status || '').trim().toLowerCase();
  const isCancelled = orderStatus === 'cancelled' || orderStatus === 'deleted' || raw.isDeleted === true;
  const isPartiallyCancelled = orderStatus === 'partially_cancelled';
  const isLocked = raw.isLocked === true;
  const blockers = Array.isArray(raw.blockers) ? raw.blockers.map((x) => String(x)) : [];
  const warnings = Array.isArray(raw.warnings) ? raw.warnings.map((x) => String(x)) : blockers;
  const baseProfit = raw.baseProfit !== undefined && raw.baseProfit !== null
    ? Number(raw.baseProfit)
    : (raw.orderProfit !== undefined && raw.orderProfit !== null ? Number(raw.orderProfit) : null);
  const salesCommissionAmount = raw.salesCommissionAmount !== undefined && raw.salesCommissionAmount !== null
    ? Number(raw.salesCommissionAmount)
    : null;
  const companyRetainedAmount = raw.companyRetainedAmount !== undefined && raw.companyRetainedAmount !== null
    ? Number(raw.companyRetainedAmount)
    : null;
  const canLock = raw.canLock !== undefined
    ? Boolean(raw.canLock) && !isLocked
    : (!isLocked && blockers.length === 0 && baseProfit !== null);
  const rawApproval = String(raw.approvalStatus || raw.commissionStatus || 'pending').trim().toLowerCase();
  const approvalStatus = rawApproval === 'rejected'
    ? 'rejected'
    : ((rawApproval === 'approved' || rawApproval === 'paid') ? 'approved' : 'pending');
  const calcStatus = String(raw.calcStatus || (baseProfit !== null && ruleConfigured && salesCommissionAmount !== null ? 'ready' : 'missing_data')).toLowerCase();
  const payoutStatus = String(raw.payoutStatus || raw.commissionPayoutStatus || 'unpaid').toLowerCase();
  const unlockHistory = Array.isArray(raw.unlockHistory) ? raw.unlockHistory : [];
  const comboCode = `${isLocked ? 'LOCKED' : 'UNLOCKED'}__${approvalStatus === 'approved' ? 'COMM_APPROVED' : 'COMM_UNAPPROVED'}`;

  return {
    raw,
    orderCode,
    guestRepName: String(raw.guestRepName || ''),
    primaryServiceName: String(raw.primaryServiceName || ''),
    status: orderStatus,
    isCancelled,
    isPartiallyCancelled,
    branch: String(raw.branch || raw.branchCode || ''),
    salesEmail: String(raw.salesEmail || ''),
    salesName: String(raw.salesName || ''),
    totalReceivable: Number(raw.totalReceivable) || 0,
    actualReceived: Number(raw.actualReceived) || 0,
    baseProfit,
    ruleConfigured: raw.ruleConfigured !== undefined ? Boolean(raw.ruleConfigured) : ruleConfigured,
    salesRatePct: raw.salesRatePct !== undefined && raw.salesRatePct !== null ? Number(raw.salesRatePct) : null,
    salesCommissionAmount,
    companyRetainedAmount,
    isLocked,
    lockedBy: String(raw.lockedBy || ''),
    lockedAt: String(raw.lockedAt || ''),
    commissionId: String(raw.commissionId || ''),
    approvalStatus,
    comboCode,
    calcStatus,
    payoutStatus,
    warnings,
    blockers,
    canLock,
    unlockHistory
  };
}

function createPolicyDraftForStaff(existing = null, targetStaff = null) {
  const defaultStaffId = String(targetStaff?.staffId || existing?.staffId || 'ALL').trim().toUpperCase() || 'ALL';
  const defaultStaffName = String(targetStaff?.staffName || existing?.staffName || (defaultStaffId === 'ALL' ? 'Quy chế chung' : defaultStaffId));
  const defaultEmail = String(targetStaff?.salesEmail || existing?.salesEmail || '').trim().toLowerCase();
  const defaultRole = String(targetStaff?.role || targetStaff?.staffRole || existing?.role || existing?.staffRole || (defaultStaffId === 'ALL' ? 'shared' : 'sales')).trim().toLowerCase();
  const defaultStaffTitle = String(
    targetStaff?.staffTitle || targetStaff?.position || targetStaff?.roleLabel
    || existing?.staffTitle || existing?.position || existing?.roleLabel
    || (defaultStaffId === 'ALL' ? 'Quy chế chung' : (defaultRole === 'manager' ? 'Branch Manager' : 'Sales Executive'))
  ).trim();

  if (existing && typeof existing === 'object') {
    const rawTiers = Array.isArray(existing.profitTiers)
      ? existing.profitTiers
      : (Array.isArray(existing.tiers) ? existing.tiers : []);
    return {
      policyId: String(existing.policyId || existing.id || ''),
      version: Math.max(1, Number(existing.version) || 1),
      effectiveFrom: String(existing.effectiveFrom || '2027-01-01').slice(0, 10),
      effectiveTo: existing.effectiveTo ? String(existing.effectiveTo).slice(0, 10) : '',
      staffId: defaultStaffId,
      staffName: defaultStaffName,
      salesEmail: defaultEmail,
      role: defaultRole,
      staffTitle: defaultStaffTitle,
      roleSource: String(existing.roleSource || (targetStaff?.staffTitle ? 'ops_staff_profiles' : '')),
      sheetRoleOriginal: String(existing.sheetRoleOriginal || ''),
      kpiGroup: String(existing.kpiGroup || ''),
      flatRatePct: existing.flatRatePct ?? existing.baseRatePct ?? null,
      exceptionType: String(existing.exceptionType || ''),
      exceptionCode: String(existing.exceptionCode || ''),
      exceptionRatePct: existing.exceptionRatePct ?? null,
      noPenaltyException: existing.noPenaltyException === true,
      isBranchManager: existing.isBranchManager === true,
      branchKpiTargetVnd: existing.branchKpiTargetVnd ?? null,
      branchManagerBonusPct: existing.branchManagerBonusPct ?? null,
      mentorStartDate: String(existing.mentorStartDate || ''),
      source: String(existing.source || ''),
      changeHistory: Array.isArray(existing.changeHistory) ? existing.changeHistory : [],
      kpiTargetVnd: existing.kpiTargetVnd ? String(existing.kpiTargetVnd) : '',
      kpiBonusPct: Number(existing.kpiBonusPct ?? 5),
      kpiPenaltyEnabled: existing.kpiPenaltyEnabled === true,
      kpiPenaltyPct: Number(existing.kpiPenaltyPct ?? 5),
      retentionEnabled: existing.retentionEnabled === true || Number(existing.retentionPct || 0) > 0,
      retentionPct: Number(existing.retentionPct ?? 0),
      profitTiers: rawTiers.map((t) => ({
        label: String(t.label || ''),
        customerSource: String(t.customerSource || 'self_found'),
        minProfitVnd: String(t.minProfitVnd ?? 0),
        maxProfitVnd: t.maxProfitVnd === null || t.maxProfitVnd === undefined ? '' : String(t.maxProfitVnd),
        ratePct: String(t.ratePct ?? '')
      })),
      mentorshipConfigs: Array.isArray(existing.mentorshipConfigs)
        ? existing.mentorshipConfigs.map((m) => ({
            mentorStaffId: String(m.mentorStaffId || '').toUpperCase(),
            menteeStaffId: String(m.menteeStaffId || '').toUpperCase(),
            startDate: String(m.startDate || todayIso()).slice(0, 10),
            firstYearRatePct: String(m.firstYearRatePct ?? 10),
            secondYearRatePct: String(m.secondYearRatePct ?? 5),
            minMonthlyProfitVnd: String(m.minMonthlyProfitVnd ?? 6000000)
          }))
        : [],
      notes: String(existing.notes || '')
    };
  }
  return {
    policyId: '',
    version: 1,
    effectiveFrom: '2027-01-01',
    effectiveTo: '',
    staffId: defaultStaffId,
    staffName: defaultStaffName,
    salesEmail: defaultEmail,
    role: defaultRole,
    staffTitle: defaultStaffTitle,
    roleSource: targetStaff?.staffTitle ? 'ops_staff_profiles' : '',
    sheetRoleOriginal: '',
    kpiGroup: '',
    flatRatePct: null,
    exceptionType: '',
    exceptionCode: '',
    exceptionRatePct: null,
    noPenaltyException: false,
    isBranchManager: false,
    branchKpiTargetVnd: null,
    branchManagerBonusPct: null,
    mentorStartDate: '',
    source: '',
    changeHistory: [],
    kpiTargetVnd: '',
    kpiBonusPct: 5,
    kpiPenaltyEnabled: false,
    kpiPenaltyPct: 5,
    retentionEnabled: false,
    retentionPct: 0,
    profitTiers: [],
    mentorshipConfigs: [],
    notes: ''
  };
}

function buildFallbackMonthlyFromLegacyBoard(boardRes, ym, ruleConfigured) {
  const groups = normalizeStaffGroups(boardRes || {});
  const rows = [];
  let projectedCommission = 0;
  let eligibleCommission = 0;
  let yearEndRetention = 0;
  let estimatedPayout = 0;
  let totalEligibleProfitVnd = 0;
  let missingNetOrdersCount = 0;
  let hasFormulaCount = 0;
  let pendingFormulaCount = 0;

  for (const grp of groups) {
    const activeOrders = (grp.orders || []).filter((o) => {
      const st = String(o?.status || '').toLowerCase();
      return st !== 'cancelled' && st !== 'deleted' && o?.isDeleted !== true;
    });
    if (!activeOrders.length) continue;

    let staffProfit = 0;
    let staffComm = 0;
    let staffMissing = 0;
    let hasAnyValid = false;
    const mappedOrders = activeOrders.map((o) => {
      const missingNet = o.baseProfit === null || o.baseProfit === undefined || Number(o.netMissingCount || 0) > 0;
      if (missingNet) {
        staffMissing += 1;
      } else {
        hasAnyValid = true;
        staffProfit += Math.max(0, Number(o.baseProfit) || 0);
        if (o.salesCommissionAmount !== null && o.salesCommissionAmount !== undefined) {
          staffComm += Math.max(0, Number(o.salesCommissionAmount) || 0);
        }
      }
      return {
        orderCode: String(o.orderCode || ''),
        guestRepName: String(o.guestRepName || ''),
        primaryServiceName: String(o.primaryServiceName || ''),
        bookedDate: String(o.bookedDate || o.createdAt || ''),
        baseProfit: missingNet ? null : Math.max(0, Number(o.baseProfit) || 0),
        missingNet,
        eligibilityStatus: missingNet ? 'missing_net' : 'eligible',
        eligibilityLabel: missingNet ? 'Thiếu NET' : 'Đủ điều kiện',
        estimatedCommissionVnd: (!missingNet && o.salesCommissionAmount !== null && o.salesCommissionAmount !== undefined)
          ? Number(o.salesCommissionAmount)
          : null,
        isLocked: o.isLocked === true,
        approvalStatus: String(o.approvalStatus || o.commissionStatus || 'pending'),
        payoutStatus: String(o.payoutStatus || 'unpaid')
      };
    });

    const hasRule = ruleConfigured || mappedOrders.some((o) => o.estimatedCommissionVnd !== null);
    let statusCode = 'READY_TO_LOCK';
    let statusLabel = 'Chờ chốt';
    if (!hasRule) {
      statusCode = 'PENDING_FORMULA';
      statusLabel = 'Chờ công thức';
    } else if (staffMissing > 0) {
      statusCode = 'MISSING_NET';
      statusLabel = 'Thiếu NET';
    }

    const rowComm = hasRule && hasAnyValid ? staffComm : null;
    if (statusCode === 'PENDING_FORMULA') {
      pendingFormulaCount += 1;
    } else {
      hasFormulaCount += 1;
    }
    if (hasAnyValid) totalEligibleProfitVnd += staffProfit;
    if (rowComm !== null) {
      projectedCommission += rowComm;
      eligibleCommission += rowComm;
      estimatedPayout += rowComm;
    }
    missingNetOrdersCount += staffMissing;

    rows.push({
      staffId: String(grp.staffId || grp.salesEmail || '').toUpperCase(),
      staffName: grp.salesName,
      salesEmail: grp.salesEmail,
      branchCode: grp.branch,
      branchLabel: grp.branch,
      policyScope: hasRule ? 'shared' : 'none',
      policySourceLabel: hasRule ? 'Quy chế chung' : 'Chưa khai báo',
      eligibleProfitVnd: hasAnyValid ? staffProfit : null,
      projectedProfitVnd: hasAnyValid ? staffProfit : null,
      kpiTargetVnd: null,
      kpiPct: null,
      appliedRatePct: null,
      projectedCommission: rowComm,
      eligibleCommission: rowComm,
      fullTierCommission: rowComm,
      alreadyCreditedCommission: 0,
      catchUpDelta: rowComm,
      retroactiveAdjustmentVnd: 0,
      mentorBonusVnd: 0,
      qrTingeeRewardVnd: 0,
      qrTingeeLineLabel: 'Thưởng điểm QR Tingee',
      bonusVnd: 0,
      penaltyVnd: 0,
      bonusPenaltyNetVnd: rowComm !== null ? 0 : null,
      retentionPct: 0,
      retentionAmount: rowComm !== null ? 0 : null,
      netPayout: rowComm,
      lockedCommission: 0,
      paidCommission: 0,
      missingNetCount: staffMissing,
      ordersCount: mappedOrders.length,
      orders: mappedOrders,
      statusCode,
      statusLabel,
      isPeriodLocked: false
    });
  }

  const allPendingFormula = rows.length > 0 && hasFormulaCount === 0 && pendingFormulaCount > 0;
  const outProjected = allPendingFormula ? null : projectedCommission;
  const outEligible = allPendingFormula ? null : eligibleCommission;
  const outRetention = allPendingFormula ? null : yearEndRetention;
  const outEstimated = allPendingFormula ? null : estimatedPayout;

  return {
    ok: true,
    ym,
    periodKey: ym,
    periodStatus: 'OPEN',
    displayStatus: allPendingFormula ? 'PENDING_FORMULA' : 'OPEN',
    hasFormulaCount,
    projectedCommission: outProjected,
    eligibleCommission: outEligible,
    yearEndRetention: outRetention,
    estimatedPayout: outEstimated,
    summary: {
      projectedCommission: outProjected,
      eligibleCommission: outEligible,
      yearEndRetention: outRetention,
      estimatedPayout: outEstimated,
      lockedCommission: 0,
      paidCommission: 0,
      totalEligibleProfitVnd,
      totalBaseCommissionVnd: outEligible,
      totalBonusVnd: 0,
      totalPenaltyVnd: 0,
      totalBonusPenaltyNetVnd: 0,
      missingNetOrdersCount,
      pendingFormulaCount,
      hasFormulaCount,
      displayStatus: allPendingFormula ? 'PENDING_FORMULA' : 'OPEN',
      staffCount: rows.length
    },
    rows,
    staffDirectory: rows.map((r) => ({
      staffId: r.staffId,
      staffName: r.staffName,
      salesEmail: r.salesEmail,
      branchCode: r.branchCode,
      branchLabel: r.branchLabel,
      policyScope: r.policyScope,
      policySourceLabel: r.policySourceLabel
    })),
    adjustments: [],
    pendingAdjustments: [],
    detectedVariances: [],
    warningBanner: missingNetOrdersCount > 0
      ? `${missingNetOrdersCount} đơn thiếu NET: chưa tính tiền. Duyệt đơn ≠ chốt hoa hồng ≠ đã chi. Không tự phát sinh phiếu chi.`
      : 'Duyệt đơn ≠ chốt hoa hồng ≠ đã chi. Không tự phát sinh phiếu chi.'
  };
}

function isRowPendingFormula(row) {
  if (!row || typeof row !== 'object') return false;
  const code = String(row.statusCode || '').trim().toUpperCase();
  return code === 'PENDING_FORMULA' || code === 'RULE_MISSING';
}

function getRowDisplayStatusLabel(row) {
  if (isRowPendingFormula(row)) return 'Chờ công thức';
  return String(row?.statusLabel || 'Chờ chốt');
}

function statusPillClass(statusCode) {
  const code = String(statusCode || '').toUpperCase();
  if (code === 'LOCKED') return 'is-locked';
  if (code === 'READY_TO_LOCK' || code === 'READY' || code === 'PAID') return 'is-mint';
  if (code === 'MISSING_NET' || code === 'PENDING_CONFIRMATION') return 'is-amber';
  if (code === 'PENDING_FORMULA' || code === 'RULE_MISSING') return 'is-burgundy';
  return 'is-neutral';
}

function kpiBarToneClass(pct) {
  const n = Number(pct);
  if (!Number.isFinite(n)) return 'is-amber';
  if (n >= 100) return '';
  if (n >= 95) return 'is-amber';
  return 'is-burgundy';
}

function paginateRowsClientFallback(rows, page, pageSize) {
  const list = Array.isArray(rows) ? rows : [];
  const totalItems = list.length;
  if (pageSize === 'all' || Number(pageSize) <= 0) {
    return {
      items: list,
      pagination: { page: 1, pageSize: 'all', totalItems, totalPages: 1 }
    };
  }
  const size = Math.max(1, Number(pageSize) || 10);
  const totalPages = Math.max(1, Math.ceil(totalItems / size));
  const safePage = Math.max(1, Math.min(totalPages, Number(page) || 1));
  const start = (safePage - 1) * size;
  return {
    items: list.slice(start, start + size),
    pagination: { page: safePage, pageSize: size, totalItems, totalPages }
  };
}

function buildKpiDraftKey(staffId = '', branchCode = '') {
  const sid = String(staffId || '').trim().toUpperCase();
  const br = String(branchCode || '').trim().toUpperCase();
  return br ? `${sid}__${br}` : sid;
}

/**
 * M10 (Thẻ 36): Period-scoped draft key `${ym}::${compositeKey}` so 01/2027 NEVER leaks 12/2026 values.
 */
export function buildPeriodKpiDraftKey(periodYm = '', compositeKey = '') {
  const ym = String(periodYm || '').trim();
  const ck = String(compositeKey || '').trim().toUpperCase();
  return `${ym}::${ck}`;
}

/**
 * M11 (Thẻ 36): Builds KPI & Commission Excel workbook sheets including:
 *   1. KPI_<month>: Kỳ, Mã NV, Nhân viên, Văn phòng, Chỉ tiêu KPI, LN dự kiến, LN thực tế, LN đủ điều kiện, % Đạt KPI, Chênh lệch, Chờ NET, Đã thu đủ / chờ dịch vụ, Truy lĩnh kỳ cũ, Trạng thái
 *   2. ChiTietDon_KPI_<month>: Order-level detail & exclusion sheet (Chờ NET / Đã thu đủ / chờ dịch vụ / Chưa thu đủ PT / Truy lĩnh kỳ cũ)
 *   3. HoaHong_<month>: Monthly commission payout sheet
 */
export function buildCommissionKpiExportSheets({
  periodYm = '',
  kpiRows = [],
  monthlyRows = [],
  isRowPendingFormulaFn = (r) => Boolean(r && (r.statusCode === 'PENDING_FORMULA' || r.statusCode === 'RULE_MISSING')),
  getRowDisplayStatusLabelFn = (r) => String(r?.statusLabel || 'Chờ chốt')
} = {}) {
  const cleanYm = String(periodYm || 'Thang').trim() || 'Thang';
  const kRows = Array.isArray(kpiRows) ? kpiRows : [];
  const mRows = Array.isArray(monthlyRows) ? monthlyRows : [];

  const kpiExportRows = kRows.map((r) => {
    const missingNetCount = Math.max(0, Number(r.missingNetCount || 0) || 0);
    const paidWaitingServiceCount = Math.max(0, Number(r.paidWaitingServiceCount || 0) || 0);
    const priorRetroVnd = Math.max(0, Number(r.priorPeriodRetroProfitVnd || 0) || 0);
    const statusTags = [];
    if (r.kpiTargetVnd === null || r.kpiTargetVnd === undefined) statusTags.push('Chưa giao KPI');
    if (missingNetCount > 0) statusTags.push(`Chờ NET (${missingNetCount})`);
    if (paidWaitingServiceCount > 0) statusTags.push(`Đã thu đủ / chờ dịch vụ (${paidWaitingServiceCount})`);
    if (priorRetroVnd > 0) statusTags.push('Có truy lĩnh kỳ cũ');
    if (statusTags.length === 0) statusTags.push('Đủ điều kiện');

    return {
      periodYm: cleanYm,
      staffId: r.staffId || '',
      staffName: r.staffName || '',
      branchLabel: r.branchLabel || r.branchCode || '',
      kpiTargetVnd: r.kpiTargetVnd ?? '',
      expectedProfitVnd: Number(r.expectedProfitVnd ?? r.projectedProfitVnd ?? r.eligibleProfitVnd ?? 0) || 0,
      actualProfitVnd: Number(r.actualProfitVnd ?? r.eligibleProfitVnd ?? 0) || 0,
      eligibleProfitVnd: Number(r.eligibleProfitVnd ?? 0) || 0,
      kpiPct: r.kpiPct !== null && r.kpiPct !== undefined ? `${r.kpiPct}%` : 'Chưa giao KPI',
      diffVnd: r.diffVnd ?? '',
      missingNetCount,
      paidWaitingServiceCount,
      priorPeriodRetroProfitVnd: priorRetroVnd,
      kpiTrackingStatus: statusTags.join(' · ')
    };
  });

  const orderDetailRows = [];
  const seenOrderStaff = new Set();
  for (const r of kRows) {
    const orders = Array.isArray(r.orders) ? r.orders : [];
    for (const o of orders) {
      const dedup = `${r.staffId}::${o.orderCode || ''}`;
      if (o.orderCode && seenOrderStaff.has(dedup)) continue;
      if (o.orderCode) seenOrderStaff.add(dedup);
      const isMissingNet = o.missingNet === true;
      const isWaitingService = o.paidWaitingService === true;
      const isPriorRetro = o.isPriorPeriodRetro === true;
      const kpiOrderStatus = isMissingNet
        ? 'Chờ NET'
        : (o.isFullyCollected === true || o.eligibilityStatus === 'eligible'
          ? (isWaitingService ? 'Đã thu đủ / chờ dịch vụ' : (isPriorRetro ? 'Truy lĩnh kỳ cũ' : 'Đủ điều kiện'))
          : 'Chưa thu đủ PT xác minh');
      const exclusionNote = o.exclusionReason
        || (isMissingNet
          ? 'Thiếu giá vốn NET (Chờ NET)'
          : (isWaitingService
            ? 'Đã tính KPI (đủ PT + NET + không hủy); theo dõi chờ check-out'
            : (isPriorRetro
              ? `Truy lĩnh kỳ ${o.bookingMonth || ''} (tách riêng khỏi KPI kỳ ${cleanYm})`
              : (o.eligibilityStatus === 'pending_collection' ? 'Chưa thu đủ 100% qua Phiếu thu ngân hàng xác minh' : ''))));
      orderDetailRows.push({
        periodYm: cleanYm,
        staffId: r.staffId || '',
        staffName: r.staffName || '',
        orderCode: o.orderCode || '',
        bookedDate: o.bookedDate || '',
        bookingMonth: o.bookingMonth || '',
        checkOut: o.checkOut || '',
        totalReceivable: Number.isFinite(Number(o.totalReceivable)) ? Number(o.totalReceivable) : '',
        totalPayable: isMissingNet || o.totalPayable === null || o.totalPayable === undefined ? 'Chờ NET' : Number(o.totalPayable),
        baseProfit: isMissingNet || o.baseProfit === null || o.baseProfit === undefined ? 'Chờ NET' : Number(o.baseProfit),
        actualReceived: Number.isFinite(Number(o.verifiedPtReceivedVnd ?? o.actualReceived)) ? Number(o.verifiedPtReceivedVnd ?? o.actualReceived) : '',
        kpiOrderStatus,
        exclusionNote
      });
    }
  }

  const staffRows = mRows.map((r) => ({
    periodYm: cleanYm,
    staffId: r.staffId || '',
    staffName: r.staffName || '',
    branchLabel: r.branchLabel || r.branchCode || '',
    expectedProfitVnd: Number(r.expectedProfitVnd ?? r.projectedProfitVnd ?? r.eligibleProfitVnd ?? 0) || 0,
    actualProfitVnd: Number(r.actualProfitVnd ?? r.eligibleProfitVnd ?? 0) || 0,
    eligibleProfitVnd: r.eligibleProfitVnd ?? '',
    kpiPct: r.kpiPct !== null && r.kpiPct !== undefined ? `${r.kpiPct}%` : 'Chưa giao KPI',
    fullTierCommission: isRowPendingFormulaFn(r) ? 'Chưa có công thức' : (r.fullTierCommission ?? ''),
    kpiBonusVnd: isRowPendingFormulaFn(r) ? '' : Number(r.kpiBonusVnd || 0),
    branchManagerBonusVnd: isRowPendingFormulaFn(r) ? '' : Number(r.branchManagerBonusVnd || 0),
    retroactiveAdjustmentVnd: isRowPendingFormulaFn(r) ? '' : Number(r.retroactiveAdjustmentVnd || 0),
    qrTingeeRewardVnd: Number(r.qrTingeeRewardVnd || 0),
    retentionAmount: isRowPendingFormulaFn(r) ? '' : (r.retained5PctVnd ?? r.retentionAmount ?? ''),
    netPayout: isRowPendingFormulaFn(r) ? 'Chưa có công thức' : (r.netPayableThisPeriodVnd ?? r.netPayout ?? ''),
    statusLabel: getRowDisplayStatusLabelFn(r)
  }));

  return [
    {
      name: `KPI_${cleanYm}`,
      columns: [
        { key: 'periodYm', header: 'Kỳ', type: 'string', width: 11 },
        { key: 'staffId', header: 'Mã NV', type: 'string', width: 11 },
        { key: 'staffName', header: 'Nhân viên', type: 'string', width: 22 },
        { key: 'branchLabel', header: 'Văn phòng', type: 'string', width: 15 },
        { key: 'kpiTargetVnd', header: 'Chỉ tiêu KPI', type: 'number', width: 16 },
        { key: 'expectedProfitVnd', header: 'LN dự kiến', type: 'number', width: 16 },
        { key: 'actualProfitVnd', header: 'LN thực tế', type: 'number', width: 16 },
        { key: 'eligibleProfitVnd', header: 'LN đủ điều kiện', type: 'number', width: 16 },
        { key: 'kpiPct', header: '% Đạt KPI', type: 'string', width: 13 },
        { key: 'diffVnd', header: 'Chênh lệch', type: 'number', width: 16 },
        { key: 'missingNetCount', header: 'Chờ NET (đơn)', type: 'number', width: 14 },
        { key: 'paidWaitingServiceCount', header: 'Đã thu đủ / chờ dịch vụ', type: 'number', width: 22 },
        { key: 'priorPeriodRetroProfitVnd', header: 'Truy lĩnh kỳ cũ', type: 'number', width: 16 },
        { key: 'kpiTrackingStatus', header: 'Trạng thái', type: 'string', width: 28 }
      ],
      rows: kpiExportRows
    },
    {
      name: `ChiTietDon_KPI_${cleanYm}`,
      columns: [
        { key: 'periodYm', header: 'Kỳ báo cáo', type: 'string', width: 12 },
        { key: 'staffId', header: 'Mã NV', type: 'string', width: 11 },
        { key: 'staffName', header: 'Nhân viên', type: 'string', width: 20 },
        { key: 'orderCode', header: 'Mã đơn', type: 'string', width: 16 },
        { key: 'bookedDate', header: 'Ngày đặt', type: 'string', width: 13 },
        { key: 'bookingMonth', header: 'Kỳ đặt', type: 'string', width: 11 },
        { key: 'checkOut', header: 'Check-out', type: 'string', width: 13 },
        { key: 'totalReceivable', header: 'Phải thu', type: 'number', width: 15 },
        { key: 'totalPayable', header: 'Giá vốn NET', type: 'number', width: 15 },
        { key: 'baseProfit', header: 'LN đơn', type: 'number', width: 15 },
        { key: 'actualReceived', header: 'Đã thu PT xác minh', type: 'number', width: 18 },
        { key: 'kpiOrderStatus', header: 'Trạng thái KPI', type: 'string', width: 24 },
        { key: 'exclusionNote', header: 'Lý do loại trừ / Ghi chú', type: 'string', width: 34 }
      ],
      rows: orderDetailRows
    },
    {
      name: `HoaHong_${cleanYm}`,
      columns: [
        { key: 'periodYm', header: 'Kỳ', type: 'string', width: 11 },
        { key: 'staffId', header: 'Mã NV', type: 'string', width: 12 },
        { key: 'staffName', header: 'Nhân viên', type: 'string', width: 22 },
        { key: 'branchLabel', header: 'Văn phòng', type: 'string', width: 16 },
        { key: 'expectedProfitVnd', header: 'LN dự kiến', type: 'number', width: 16 },
        { key: 'actualProfitVnd', header: 'LN thực tế', type: 'number', width: 16 },
        { key: 'eligibleProfitVnd', header: 'LN đủ ĐK', type: 'number', width: 16 },
        { key: 'kpiPct', header: 'KPI', type: 'string', width: 12 },
        { key: 'fullTierCommission', header: 'Hoa hồng', type: 'number', width: 16 },
        { key: 'kpiBonusVnd', header: 'Thưởng vượt KPI (+5%)', type: 'number', width: 18 },
        { key: 'branchManagerBonusVnd', header: 'Thưởng VPĐN (+2%)', type: 'number', width: 16 },
        { key: 'retroactiveAdjustmentVnd', header: 'Truy lĩnh kỳ cũ', type: 'number', width: 16 },
        { key: 'qrTingeeRewardVnd', header: 'Thưởng điểm QR Tingee', type: 'number', width: 18 },
        { key: 'retentionAmount', header: 'Giữ lại 5%', type: 'number', width: 14 },
        { key: 'netPayout', header: 'Thực nhận', type: 'number', width: 16 },
        { key: 'statusLabel', header: 'Trạng thái', type: 'string', width: 18 }
      ],
      rows: staffRows
    }
  ];
}

function normalizePositiveKpiTargetUi(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n);
}

function normalizeSingleKpiRow(item, { targetsMap, compositeTargetsMap, monthlyById, forceManager = false }) {
  const sid = String(item?.staffId || '').trim().toUpperCase();
  if (!sid) return null;
  const branchCode = String(item.branchCode || item.branch || '').trim();
  const ck = String(item.compositeKey || buildKpiDraftKey(sid, branchCode));
  const mRow = monthlyById.get(sid) || null;
  const tObj = (compositeTargetsMap && (compositeTargetsMap[ck] || compositeTargetsMap[ck.toUpperCase()]))
    || targetsMap[sid]
    || null;
  const effectiveBranch = branchCode || String(mRow?.branchCode || tObj?.branchCode || '').trim();
  const effectiveCk = String(item.compositeKey || buildKpiDraftKey(sid, effectiveBranch));
  const rawTarget = item.kpiTargetVnd !== undefined
    ? item.kpiTargetVnd
    : (item.targetVnd !== undefined
      ? item.targetVnd
      : (item.targetProfitVnd !== undefined
        ? item.targetProfitVnd
        : (tObj?.kpiTargetVnd !== undefined
          ? tObj.kpiTargetVnd
          : (tObj?.targetVnd ?? mRow?.kpiTargetVnd ?? null))));
  const numTarget = normalizePositiveKpiTargetUi(rawTarget);
  const eligibleProfitVnd = item.eligibleProfitVnd ?? item.actualProfitVnd ?? item.actualVnd ?? mRow?.eligibleProfitVnd ?? 0;
  const actualProfitRaw = item.actualProfitVnd ?? mRow?.actualProfitVnd ?? eligibleProfitVnd;
  const expectedProfitRaw = item.expectedProfitVnd ?? item.projectedProfitVnd ?? mRow?.expectedProfitVnd ?? mRow?.projectedProfitVnd ?? eligibleProfitVnd;
  const numEligible = Math.max(0, Number(eligibleProfitVnd) || 0);
  const numActual = Math.max(0, Number(actualProfitRaw) || 0);
  const numExpected = Math.max(numActual, Number(expectedProfitRaw) || 0);
  const missingNetCount = Math.max(0, Number(item.missingNetCount ?? mRow?.missingNetCount ?? 0) || 0);
  const paidWaitingServiceCount = Math.max(0, Number(item.paidWaitingServiceCount ?? mRow?.paidWaitingServiceCount ?? 0) || 0);
  const paidWaitingServiceProfitVnd = Math.max(0, Number(item.paidWaitingServiceProfitVnd ?? mRow?.paidWaitingServiceProfitVnd ?? 0) || 0);
  const priorPeriodRetroProfitVnd = Math.max(0, Number(item.priorPeriodRetroProfitVnd ?? mRow?.priorPeriodRetroProfitVnd ?? 0) || 0);
  const kpiPct = numTarget === null
    ? null
    : (item.kpiPct !== undefined && item.kpiPct !== null
      ? Number(item.kpiPct)
      : Number(((numEligible / numTarget) * 100).toFixed(1)));
  const rawLastSynced = item.lastSyncedSheetTargetVnd !== undefined
    ? item.lastSyncedSheetTargetVnd
    : (tObj?.lastSyncedSheetTargetVnd !== undefined ? tObj.lastSyncedSheetTargetVnd : numTarget);
  const lastSyncedSheetTargetVnd = normalizePositiveKpiTargetUi(rawLastSynced);
  const sheetSyncState = String(
    item.sheetSyncState
    || tObj?.sheetSyncState
    || (numTarget !== null ? 'synced' : 'unassigned')
  ).trim().toLowerCase();
  const isBranchManager = Boolean(
    forceManager
    || item.isBranchManager === true
    || String(item.role || '').trim().toLowerCase() === 'manager'
  );
  return {
    staffId: sid,
    staffName: String(item.staffName || item.name || mRow?.staffName || tObj?.staffName || sid),
    salesEmail: String(item.salesEmail || item.staffEmail || item.email || mRow?.salesEmail || tObj?.staffEmail || ''),
    branchCode: effectiveBranch,
    branchLabel: String(item.branchLabel || item.branch || mRow?.branchLabel || tObj?.branch || effectiveBranch || ''),
    compositeKey: effectiveCk,
    role: String(item.role || (isBranchManager ? 'manager' : 'sales')),
    kpiGroup: item.kpiGroup || null,
    isBranchManager,
    kpiTargetVnd: numTarget,
    hasKpi: numTarget !== null,
    kpiStatusLabel: numTarget !== null ? 'Đã giao KPI' : 'Chưa giao KPI',
    expectedProfitVnd: numExpected,
    projectedProfitVnd: numExpected,
    actualProfitVnd: numActual,
    eligibleProfitVnd: numEligible,
    pendingProfitVnd: Math.max(0, numExpected - numActual),
    missingNetCount,
    paidWaitingServiceCount,
    paidWaitingServiceProfitVnd,
    priorPeriodRetroProfitVnd,
    kpiPct,
    diffVnd: numTarget !== null ? (numEligible - numTarget) : null,
    sheetSyncState,
    lastSyncedSheetTargetVnd,
    lastSyncedSheetAt: String(item.lastSyncedSheetAt || tObj?.lastSyncedSheetAt || ''),
    orders: Array.isArray(item.orders) ? item.orders : (Array.isArray(mRow?.orders) ? mRow.orders : []),
    priorAdjustments: Array.isArray(item.priorAdjustments) && item.priorAdjustments.length > 0
      ? item.priorAdjustments
      : (Array.isArray(mRow?.priorAdjustments) ? mRow.priorAdjustments : [])
  };
}

function normalizeKpiBoardPayload(kpiRes, monthlyData) {
  const targetsMap = kpiRes?.targets && typeof kpiRes.targets === 'object' ? kpiRes.targets : {};
  const compositeTargetsMap = kpiRes?.targetsByCompositeKey && typeof kpiRes.targetsByCompositeKey === 'object'
    ? kpiRes.targetsByCompositeKey
    : {};
  const monthlyRows = Array.isArray(monthlyData?.rows) ? monthlyData.rows : [];
  const monthlyById = new Map();
  for (const r of monthlyRows) {
    const sid = String(r.staffId || '').trim().toUpperCase();
    if (sid) monthlyById.set(sid, r);
  }

  const hasExplicitSalesRows = Array.isArray(kpiRes?.salesKpiRows);
  const rawManagerList = Array.isArray(kpiRes?.managerKpiRows) ? kpiRes.managerKpiRows : [];
  const excludedConflictStaff = Array.isArray(kpiRes?.excludedConflictStaff) ? kpiRes.excludedConflictStaff : [];

  const salesKpiRows = [];
  const managerKpiRows = [];
  const seenSales = new Set();
  const seenManagers = new Set();

  for (const mItem of rawManagerList) {
    const row = normalizeSingleKpiRow(mItem, { targetsMap, compositeTargetsMap, monthlyById, forceManager: true });
    if (!row) continue;
    const dedupKey = row.compositeKey || row.staffId;
    if (seenManagers.has(dedupKey)) continue;
    seenManagers.add(dedupKey);
    managerKpiRows.push(row);
  }

  if (hasExplicitSalesRows) {
    for (const sItem of kpiRes.salesKpiRows) {
      const row = normalizeSingleKpiRow(sItem, { targetsMap, compositeTargetsMap, monthlyById, forceManager: false });
      if (!row) continue;
      const dedupKey = row.compositeKey || row.staffId;
      if (row.isBranchManager) {
        if (!seenManagers.has(dedupKey)) {
          seenManagers.add(dedupKey);
          managerKpiRows.push(row);
        }
        continue;
      }
      if (seenSales.has(dedupKey)) continue;
      seenSales.add(dedupKey);
      salesKpiRows.push(row);
    }
  } else {
    const rawList = Array.isArray(kpiRes?.items)
      ? kpiRes.items
      : (Array.isArray(kpiRes?.kpiRows)
        ? kpiRes.kpiRows
        : (Array.isArray(kpiRes?.staffRows)
          ? kpiRes.staffRows
          : (Array.isArray(kpiRes?.rows) ? kpiRes.rows : null)));

    if (rawList && rawList.length > 0) {
      for (const item of rawList) {
        const row = normalizeSingleKpiRow(item, { targetsMap, compositeTargetsMap, monthlyById, forceManager: false });
        if (!row) continue;
        const dedupKey = row.compositeKey || row.staffId;
        if (row.isBranchManager) {
          if (!seenManagers.has(dedupKey)) {
            seenManagers.add(dedupKey);
            managerKpiRows.push(row);
          }
          continue;
        }
        if (seenSales.has(dedupKey)) continue;
        seenSales.add(dedupKey);
        salesKpiRows.push(row);
      }
    } else {
      const compositeKeys = Object.keys(compositeTargetsMap);
      if (compositeKeys.length > 0) {
        for (const ck of compositeKeys) {
          const tObj = compositeTargetsMap[ck];
          if (!tObj || typeof tObj !== 'object') continue;
          const row = normalizeSingleKpiRow(
            { ...tObj, compositeKey: ck },
            { targetsMap, compositeTargetsMap, monthlyById, forceManager: false }
          );
          if (!row) continue;
          const dedupKey = row.compositeKey || row.staffId;
          if (row.isBranchManager) {
            if (!seenManagers.has(dedupKey)) {
              seenManagers.add(dedupKey);
              managerKpiRows.push(row);
            }
            continue;
          }
          if (seenSales.has(dedupKey)) continue;
          seenSales.add(dedupKey);
          salesKpiRows.push(row);
        }
      } else {
        const allIds = new Set([
          ...Object.keys(targetsMap).map((k) => String(k).toUpperCase()),
          ...monthlyRows.map((r) => String(r.staffId || '').toUpperCase()).filter(Boolean)
        ]);
        for (const sid of allIds) {
          const mRow = monthlyById.get(sid) || {};
          const tObj = targetsMap[sid] || {};
          const row = normalizeSingleKpiRow(
            { staffId: sid, ...mRow, ...tObj },
            { targetsMap, compositeTargetsMap, monthlyById, forceManager: false }
          );
          if (!row) continue;
          const dedupKey = row.compositeKey || row.staffId;
          if (row.isBranchManager) {
            if (!seenManagers.has(dedupKey)) {
              seenManagers.add(dedupKey);
              managerKpiRows.push(row);
            }
            continue;
          }
          if (seenSales.has(dedupKey)) continue;
          seenSales.add(dedupKey);
          salesKpiRows.push(row);
        }
      }
    }
  }

  const pendingWritebackRows = [];
  const seenPending = new Set();
  for (const r of [...salesKpiRows, ...managerKpiRows]) {
    if (r.sheetSyncState === 'pending_writeback' && !seenPending.has(r.compositeKey)) {
      seenPending.add(r.compositeKey);
      pendingWritebackRows.push(r);
    }
  }
  if (Array.isArray(kpiRes?.pendingWebWritebacks)) {
    for (const pw of kpiRes.pendingWebWritebacks) {
      const sid = String(pw?.staffId || '').trim().toUpperCase();
      if (!sid) continue;
      const ck = String(pw?.compositeKey || buildKpiDraftKey(sid, pw?.branchCode || ''));
      if (seenPending.has(ck)) continue;
      seenPending.add(ck);
      pendingWritebackRows.push({
        staffId: sid,
        staffName: String(pw?.staffName || sid),
        branchCode: String(pw?.branchCode || ''),
        compositeKey: ck,
        kpiTargetVnd: normalizePositiveKpiTargetUi(pw?.kpiTargetVnd),
        sheetSyncState: 'pending_writeback'
      });
    }
  }

  return {
    salesKpiRows,
    managerKpiRows,
    excludedConflictStaff,
    pendingWritebackRows,
    sheetWriteWarning: String(kpiRes?.sheetWriteWarning || '').trim(),
    hasExplicit4GateData: hasExplicitSalesRows
  };
}

function normalizeKpiBoardRows(kpiRes, monthlyData) {
  return normalizeKpiBoardPayload(kpiRes, monthlyData).salesKpiRows;
}

export async function renderOpsCommissionView(hostEl, ctx, params = {}) {
  const doc = ctx.doc || document;
  const actor = ctx.actor || {};
  const activeDataEnv = String(
    params?.dataEnv || ctx.bootstrap?.config?.activeDataEnv || actor.dataEnv || ''
  ).trim().toLowerCase();
  const uiRole = resolveCommissionUiRole(actor, { dataEnv: activeDataEnv });

  hostEl.innerHTML = '';
  ensureScopedStyles(doc, hostEl);
  const root = el(doc, 'div', 'ops-comm-page');
  root.setAttribute('data-comm-role', uiRole);
  hostEl.appendChild(root);

  // HARD ACCESS DENY for NV006 / Product / CTV / IT on Live (0 API calls!)
  if (uiRole === 'denied') {
    const denyBox = el(
      doc,
      'div',
      'ops-alert ops-alert-red',
      'Tài khoản của bạn không có quyền truy cập phân hệ KPI & Hoa hồng.'
    );
    denyBox.setAttribute('data-comm-access-denied', 'true');
    root.appendChild(denyBox);
    return () => {};
  }

  const isFounder = uiRole === 'founder';
  const isItPilot = uiRole === 'it_pilot';
  const isGeneralAccountant = uiRole === 'accountant_general';
  const isManager = uiRole === 'manager';
  const isSales = uiRole === 'sales';
  const isPaymentAccountant = uiRole === 'accountant_payment';
  const isCompanyViewer = isFounder || isGeneralAccountant;
  const canSeeTechnicalBlocks = Boolean(
    isItPilot
    || (
      isFounder
      && actor.isPersonaReadOnly !== true
      && actor.canViewTechnicalAdmin !== false
      && !(actor.pilotPersonaActive && actor.isPilotInteractiveTest !== true)
    )
  );
  const canSeeT27Audit = canSeeTechnicalBlocks;
  // M10 (Chốt A): Open separate KPI target edit/copy/save permission for BOTH Founder AND Lan Anh (NV005 / accountant_general),
  // while keeping Commission Policy / Rules / Mentor / Retention configuration strictly Founder-only!
  const canEditKpiTargets = (isFounder || isGeneralAccountant) && actor.isPersonaReadOnly !== true;
  const canEditPolicies = isFounder && actor.isPersonaReadOnly !== true;
  const canLockPeriod = (isFounder || isGeneralAccountant) && actor.isPersonaReadOnly !== true;
  const canMutate = canActorMutateFinanceVouchers(actor);

  function isHistoricalKpiMonthLocked(ym) {
    const clean = String(ym || '').trim();
    return Boolean(/^\d{4}-\d{2}$/.test(clean) && clean <= '2026-12');
  }

  let destroyed = false;
  let activeModalBackdrop = null;
  let boardResponse = null;
  let monthlyResponse = null;
  let kpiResponse = null;
  let paymentPayoutsResponse = null;
  let busyOrderCode = '';
  let busyLockPeriod = false;
  let busyAdjustmentId = '';

  // Inline "?" help toggle
  let helpGuideOpen = false;

  // Determine initial main tab: EXACTLY 3 horizontal tabs: 'kpi' | 'payroll' | 'commission'
  // Thiết lập lives strictly inside the 'commission' tab (Founder only)!
  const rawScreenParam = String(params?.screen || params?.view || '').trim().toLowerCase();
  const rawTabParam = String(params?.tab || params?.commissionTab || '').trim().toLowerCase();
  const rawMainTabParam = String(params?.mainTab || params?.subTab || '').trim().toLowerCase();
  const rawPayrollTabParam = String(params?.payrollTab || '').trim().toLowerCase();
  const rawStatusParam = String(params?.status || '').trim().toLowerCase();
  let payrollPanelCleanup = null;

  let activeMainTab = 'kpi';
  let commissionSubView = 'board'; // 'board' | 'setup' (Founder only inside Hoa hồng)
  if (rawScreenParam === 'setup' || rawScreenParam === 'policy' || rawTabParam === 'setup' || rawTabParam === 'policy') {
    activeMainTab = isFounder ? 'commission' : 'kpi';
    commissionSubView = isFounder ? 'setup' : 'board';
  } else if (
    rawScreenParam === 'payroll'
    || rawTabParam === 'payroll'
    || rawMainTabParam === 'payroll'
    || rawMainTabParam === 'payroll_multi_period'
  ) {
    activeMainTab = 'payroll';
  } else if (
    rawScreenParam === 'commission'
    || rawScreenParam === 'monthly'
    || rawScreenParam === 'hoa_hong'
    || rawTabParam === 'commission'
    || rawTabParam === 'monthly'
    || rawMainTabParam === 'commission'
    || Boolean(rawStatusParam)
  ) {
    activeMainTab = 'commission';
  } else if (rawScreenParam === 'kpi' || rawTabParam === 'kpi' || rawMainTabParam === 'kpi') {
    activeMainTab = 'kpi';
  }

  // 4 Setup sub-pills inside Thiết lập (Founder only): 'targets' | 'policy' | 'mentor' | 'retention_company'
  let activeSetupPill = 'targets';
  if (rawScreenParam === 'policy' || rawTabParam === 'policy' || params?.setupPill === 'policy') {
    activeSetupPill = 'policy';
  } else if (params?.setupPill === 'mentor') {
    activeSetupPill = 'mentor';
  } else if (params?.setupPill === 'retention_company' || params?.setupPill === 'retention') {
    activeSetupPill = 'retention_company';
  }

  // Selected staff for M03-03 KPI detail drill-down
  let selectedKpiDetailStaffId = '';
  let kpiDetailSubTab = 'current_orders'; // 'current_orders' | 'prior_adjustments'

  // Sales / Manager personal order drill-down panel on Hoa hồng tab (M03-08)
  let personalCommDetailSection = ''; // '' | 'unmet_orders' | 'order_breakdown' | 'history'
  let myOrdersFilter = 'all';

  // Legacy order-level reconciliation tab (preserved for v6828 & v6829 tests)
  const normalizedInitTab = rawStatusParam === 'waiting' || rawStatusParam === 'pending_commission'
    ? 'pending'
    : (rawStatusParam === 'locked' ? 'approved' : rawStatusParam);
  let activeOrderTab = ['pending', 'approved', 'paid'].includes(normalizedInitTab) ? normalizedInitTab : 'approved';
  let filterOpen = false;
  let kpiFilterOpen = false;

  // Policy / Setup state
  let policiesLoaded = false;
  let policiesLoading = false;
  let savingPolicy = false;
  let previewingPolicy = false;
  let migratingPrivate = false;
  let migratePrivateResult = null;
  let syncingPoliciesSheet = false;
  let syncPoliciesSheetResult = null;
  let runningPilot7Step = false;
  let pilot7StepResult = null;
  let policyHistoryOpen = false;
  let policiesList = [];
  let selectedPolicyStaffId = 'ALL';
  let policySidebarSearch = '';
  let policySidebarBranch = '';
  let policySampleProfitVnd = 40000000;
  let policyPreviewResult = null;
  let policyDraft = createPolicyDraftForStaff(null, { staffId: 'ALL', staffName: 'Quy chế chung' });

  // KPI Targets editor state (M03-04 + M10 period-scoped drafts) & 2-way Row 68 Sheet Sync state
  let kpiTargetDrafts = {}; // `${ym}::${compositeKey}` -> string million value
  const kpiClearedKeys = new Set(); // `${ym}::${compositeKey}`
  const kpiUserEditedKeys = new Set(); // `${ym}::${compositeKey}` (explicitly typed or copied via button in current period)
  let kpiTargetEditorOpen = false; // Inline KPI target editor panel on KPI tab for Lan Anh (NV005)
  let savingKpiTargets = false;
  let retryingKpiWriteback = false;
  let kpiSheetWriteWarning = '';
  let kpiPendingWritebackKeys = [];
  let dryRunningSheetSync = false;
  let dryRunSheetSyncResult = null;

  // T27-M02 Collapsible Audit & 10-Case Mock Acceptance state (Founder & IT Pilot only)
  let t27AuditOpen = isItPilot;
  let t27MappingAuditRunning = false;
  let t27MappingAuditResult = null;
  let t27MappingAuditError = '';
  let t27MockAcceptanceRunning = false;
  let t27MockAcceptanceResult = null;
  let t27MockAcceptanceError = '';

  // Mentor – Mentee & Retention 5% / Company Net Profit setup state
  let settingsLoadedData = null;
  let mentorPairsDraft = [];
  let savingMentorPairs = false;
  let retentionConfigDraft = {}; // staffId -> { enabled: boolean, pct: number }
  let companyNetProfitPrevMonthDraft = '';
  let companyNetProfitConfirmedDraft = false;
  let savingRetentionAndCompany = false;

  // Server pagination state (10 / 50 / Tất cả)
  let kpiPage = 1;
  let kpiPageSize = '10';
  let commPage = 1;
  let commPageSize = '10';
  let payPage = 1;
  let payPageSize = '10';

  const now = new Date();
  const defaultMonth = params?.ym !== undefined
    ? String(params.ym)
    : (params?.month !== undefined
      ? String(params.month)
      : `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`);

  const initialBranch = isCompanyViewer
    ? String(params?.branchCode ?? params?.branch ?? '').trim()
    : String(actor.branchCode || actor.branch || params?.branchCode || params?.branch || '').trim();

  const filters = {
    month: defaultMonth,
    branch: initialBranch,
    statusFilter: 'ALL',
    kpiStatusFilter: 'ALL',
    salesEmail: params?.salesEmail || '',
    lockFilter: 'all',
    query: '',
    kpiQuery: ''
  };

  const orderPageState = createOpsPageSizeState({ defaultSize: '10', batchSize: 100 });

  function closeModal() {
    if (activeModalBackdrop && activeModalBackdrop.parentNode) {
      activeModalBackdrop.parentNode.removeChild(activeModalBackdrop);
    }
    activeModalBackdrop = null;
  }

  function onKeyDown(ev) {
    if (ev.key === 'Escape' && activeModalBackdrop) closeModal();
  }
  doc.addEventListener('keydown', onKeyDown);

  async function callApi(namedMethod, endpoint, body) {
    if (ctx.client && typeof ctx.client[namedMethod] === 'function') {
      return ctx.client[namedMethod](body);
    }
    if (ctx.client && typeof ctx.client._request === 'function') {
      return ctx.client._request(endpoint, { method: 'POST', body });
    }
    return null;
  }

  function isCommission2027LiveEnabled() {
    if (monthlyResponse && typeof monthlyResponse.commission2027LiveEnabled === 'boolean') {
      return monthlyResponse.commission2027LiveEnabled;
    }
    if (kpiResponse && typeof kpiResponse.commission2027LiveEnabled === 'boolean') {
      return kpiResponse.commission2027LiveEnabled;
    }
    return ctx.bootstrap?.config?.financeLiveConfig?.commission2027LiveEnabled === true;
  }

  function getEffectiveMonthlyData() {
    const cfg = ctx.bootstrap?.config || {};
    const finCfg = cfg.financeLiveConfig || {};
    const ruleConfigured = boardResponse?.ruleConfigured !== undefined
      ? Boolean(boardResponse.ruleConfigured)
      : (boardResponse?.commissionRuleConfigured !== undefined
        ? Boolean(boardResponse.commissionRuleConfigured)
        : Boolean(finCfg.commissionRuleConfigured));
    if (monthlyResponse && monthlyResponse.ok) return monthlyResponse;
    return buildFallbackMonthlyFromLegacyBoard(boardResponse || {}, filters.month, ruleConfigured);
  }

  function setSelectedMonth(nextYm) {
    const clean = String(nextYm || '').trim();
    filters.month = clean;
    kpiTargetDrafts = {};
    kpiClearedKeys.clear();
    kpiUserEditedKeys.clear();
    kpiSheetWriteWarning = '';
    kpiPage = 1;
    commPage = 1;
    orderPageState.resetVisibleLimit();
    loadBoard();
  }

  function syncDraftsFromLoadedData(opts = {}) {
    const forceSettings = opts?.forceFromSettings === true;
    const monthlyData = getEffectiveMonthlyData();
    const kpiPayload = normalizeKpiBoardPayload(kpiResponse, monthlyData);
    const kpiRows = kpiPayload.salesKpiRows;
    const allEditableKpiRows = [...kpiPayload.salesKpiRows, ...kpiPayload.managerKpiRows];

    // M10 (Chốt A): Populate KPI target drafts strictly keyed by `${ym}::${compositeKey}`
    // Never preserve stale values from another month; never pre-fill 12/2026 into 01/2027!
    const currentYm = String(filters.month || '').trim();
    const nextTargets = {};
    for (const r of allEditableKpiRows) {
      const dk = r.compositeKey || buildKpiDraftKey(r.staffId, r.branchCode);
      const pKey = buildPeriodKpiDraftKey(currentYm, dk);
      if (kpiUserEditedKeys.has(pKey) && kpiTargetDrafts[pKey] !== undefined) {
        nextTargets[pKey] = kpiTargetDrafts[pKey];
      } else if (r.kpiTargetVnd !== null && r.kpiTargetVnd !== undefined) {
        nextTargets[pKey] = String(Math.round((Number(r.kpiTargetVnd) / 1_000_000) * 100) / 100);
      } else {
        nextTargets[pKey] = '';
      }
    }
    kpiTargetDrafts = nextTargets;
    if (kpiPayload.sheetWriteWarning) {
      kpiSheetWriteWarning = kpiPayload.sheetWriteWarning;
    }
    if (kpiPayload.pendingWritebackRows.length > 0) {
      kpiPendingWritebackKeys = kpiPayload.pendingWritebackRows.map((x) => x.compositeKey || x.staffId);
    } else if (!kpiPayload.sheetWriteWarning && !savingKpiTargets) {
      kpiPendingWritebackKeys = [];
    }

    // Populate Retention drafts from get_commission_settings first, then policies + directory
    const settingsRet = (settingsLoadedData?.retentionByStaff && typeof settingsLoadedData.retentionByStaff === 'object')
      ? settingsLoadedData.retentionByStaff
      : {};
    const dir = Array.isArray(monthlyData?.staffDirectory) && monthlyData.staffDirectory.length
      ? monthlyData.staffDirectory
      : kpiRows;
    const allStaffIds = new Set([
      ...dir.map((st) => String(st.staffId || '').trim().toUpperCase()).filter((sid) => sid && sid !== 'ALL'),
      ...Object.keys(settingsRet).map((sid) => String(sid || '').trim().toUpperCase()).filter((sid) => sid && sid !== 'ALL')
    ]);
    for (const sid of allStaffIds) {
      const st = dir.find((x) => String(x.staffId || '').trim().toUpperCase() === sid) || { staffId: sid, staffName: sid };
      const sCfg = settingsRet[sid];
      if (!retentionConfigDraft[sid] || (forceSettings && sCfg)) {
        const pol = policiesList.find((p) => String(p.staffId || '').toUpperCase() === sid);
        const pct = sCfg ? Number(sCfg.retentionPct ?? 0) : (pol ? Number(pol.retentionPct ?? 0) : 0);
        const enabled = sCfg
          ? (sCfg.retentionEnabled === true || pct > 0)
          : (pol ? (pol.retentionEnabled === true || pct > 0) : false);
        retentionConfigDraft[sid] = {
          staffName: st.staffName || sid,
          branchLabel: st.branchLabel || st.branchCode || '',
          enabled,
          pct: pct > 0 ? pct : 5
        };
      }
    }

    // Populate Mentor pairs from get_commission_settings first, then fallback to policiesList
    const settingsPairs = Array.isArray(settingsLoadedData?.mentorshipPairs) ? settingsLoadedData.mentorshipPairs : [];
    if ((forceSettings && settingsPairs.length > 0) || (mentorPairsDraft.length === 0 && (settingsPairs.length > 0 || policiesList.length > 0))) {
      const seen = new Set();
      const rebuilt = [];
      const sources = settingsPairs.length > 0
        ? [settingsPairs]
        : policiesList.map((p) => (Array.isArray(p.mentorshipConfigs) ? p.mentorshipConfigs : (Array.isArray(p.mentorshipPairs) ? p.mentorshipPairs : [])));
      for (const list of sources) {
        for (const m of list) {
          const mId = String(m.mentorStaffId || '').trim().toUpperCase();
          const eId = String(m.menteeStaffId || '').trim().toUpperCase();
          if (!mId || !eId) continue;
          const k = `${mId}__${eId}`;
          if (seen.has(k)) continue;
          seen.add(k);
          rebuilt.push({
            mentorStaffId: mId,
            menteeStaffId: eId,
            startDate: String(m.startDate || m.mentorStartDate || '2027-01-01').slice(0, 10)
          });
        }
      }
      if (rebuilt.length > 0 || forceSettings) {
        mentorPairsDraft = rebuilt;
      }
    }

    const cnpCfg = settingsLoadedData?.companyNetProfitConfig;
    if (cnpCfg && cnpCfg.confirmedCompanyNetProfitPrevMonth !== undefined && cnpCfg.confirmedCompanyNetProfitPrevMonth !== null && (forceSettings || companyNetProfitPrevMonthDraft === '')) {
      companyNetProfitPrevMonthDraft = String(cnpCfg.confirmedCompanyNetProfitPrevMonth);
      companyNetProfitConfirmedDraft = cnpCfg.confirmed !== false;
    } else if (companyNetProfitPrevMonthDraft === '' && monthlyData?.confirmedCompanyNetProfitPrevMonth !== undefined && monthlyData?.confirmedCompanyNetProfitPrevMonth !== null) {
      companyNetProfitPrevMonthDraft = String(monthlyData.confirmedCompanyNetProfitPrevMonth);
      companyNetProfitConfirmedDraft = monthlyData.companyNetProfitPrevMonthConfirmed !== false;
    }
  }

  /* ==================== DATA LOADERS ==================== */
  async function loadPaymentApprovedPayouts() {
    if (destroyed) return;
    root.innerHTML = '<div class="ops-loading-box">Đang tải danh sách chi hoa hồng đã duyệt...</div>';
    try {
      const res = await callApi('getPaymentApprovedPayouts', '/api/ops-commissions', {
        action: 'payment_approved_payouts',
        ym: filters.month,
        periodKey: filters.month,
        page: payPage,
        pageSize: payPageSize === 'all' ? 'all' : Number(payPageSize)
      });
      if (destroyed) return;
      paymentPayoutsResponse = res && res.ok !== false ? res : { ok: true, rows: [], items: [] };
      render();
    } catch (err) {
      if (destroyed) return;
      root.innerHTML = '';
      const errBox = el(doc, 'div', 'ops-alert ops-alert-red', `Không thể tải danh sách chi hoa hồng đã duyệt: ${err?.message || 'Lỗi máy chủ'}`);
      const retry = el(doc, 'button', 'ops-comm-btn is-sm', 'Thử lại');
      retry.type = 'button';
      retry.addEventListener('click', () => loadPaymentApprovedPayouts());
      root.append(errBox, retry);
    }
  }

  async function loadPolicies() {
    if (!ctx.client) {
      policiesLoaded = true;
      return;
    }
    policiesLoading = true;
    render();
    try {
      const [res, settingsRes] = await Promise.all([
        callApi('getCommissionPolicies', '/api/ops-commissions', { action: 'list_policies' }),
        callApi('getCommissionSettings', '/api/ops-commissions', {
          action: 'get_commission_settings',
          ym: filters.month,
          periodKey: filters.month
        }).catch(() => null)
      ]);
      if (destroyed) return;
      policiesList = Array.isArray(res?.policies) ? res.policies : (Array.isArray(res?.items) ? res.items : []);
      if (settingsRes && settingsRes.ok !== false) {
        settingsLoadedData = settingsRes;
      }
      const matched = policiesList.find((p) => String(p.staffId || 'ALL').toUpperCase() === selectedPolicyStaffId)
        || (selectedPolicyStaffId === 'ALL' ? policiesList[0] : null);
      if (matched) {
        policyDraft = createPolicyDraftForStaff(matched, { staffId: selectedPolicyStaffId });
      }
      policiesLoaded = true;
      syncDraftsFromLoadedData({ forceFromSettings: Boolean(settingsRes && settingsRes.ok !== false) });
    } catch (err) {
      if (destroyed) return;
      ctx.onToast?.(`Chưa tải được cấu hình quy chế: ${err?.message || 'Lỗi máy chủ'}`, 'warn');
      policiesLoaded = true;
    } finally {
      policiesLoading = false;
      if (!destroyed) render();
    }
  }

  async function loadBoard() {
    if (destroyed) return;
    if (isPaymentAccountant) {
      await loadPaymentApprovedPayouts();
      return;
    }
    root.innerHTML = '<div class="ops-loading-box">Đang tải dữ liệu KPI & Hoa hồng...</div>';
    try {
      const reqFilter = {
        month: filters.month,
        ym: filters.month
      };
      if (filters.branch) {
        reqFilter.branch = filters.branch;
        reqFilter.branchCode = filters.branch;
      }
      if (filters.salesEmail) reqFilter.salesEmail = filters.salesEmail;

      const commFilter = {
        ...reqFilter,
        page: commPage,
        pageSize: commPageSize === 'all' ? 'all' : Number(commPageSize)
      };
      const kpiFilter = {
        ...reqFilter,
        page: kpiPage,
        pageSize: kpiPageSize === 'all' ? 'all' : Number(kpiPageSize)
      };

      const boardTask = typeof ctx.client?.getCommissionBoard === 'function'
        ? ctx.client.getCommissionBoard(reqFilter).catch((e) => ({ _error: e }))
        : Promise.resolve(null);

      const monthlyTask = typeof ctx.client?.getMonthlyCommissionBoard === 'function'
        ? ctx.client.getMonthlyCommissionBoard(commFilter).catch(() => null)
        : (typeof ctx.client?._request === 'function'
          ? ctx.client._request('/api/ops-commissions', { method: 'POST', body: { action: 'monthly_board', ...commFilter } }).catch(() => null)
          : Promise.resolve(null));

      const kpiTask = (async () => {
        let primaryRes = null;
        if (typeof ctx.client?.getKpiReport === 'function') {
          primaryRes = await ctx.client.getKpiReport(kpiFilter).catch(() => null);
        } else if (typeof ctx.client?._request === 'function') {
          const r1 = await ctx.client._request('/api/ops-reports', { method: 'POST', body: { action: 'kpi', ...kpiFilter } }).catch(() => null);
          if (r1 && r1.ok) primaryRes = r1;
        }
        if (typeof ctx.client?.listKpiTargets === 'function') {
          const listRes = await ctx.client.listKpiTargets(kpiFilter).catch(() => null);
          if (listRes && listRes.ok !== false) {
            if (!primaryRes) return listRes;
            return {
              ...primaryRes,
              salesKpiRows: Array.isArray(primaryRes.salesKpiRows)
                ? primaryRes.salesKpiRows
                : (Array.isArray(listRes.salesKpiRows) ? listRes.salesKpiRows : undefined),
              managerKpiRows: Array.isArray(primaryRes.managerKpiRows)
                ? primaryRes.managerKpiRows
                : (Array.isArray(listRes.managerKpiRows) ? listRes.managerKpiRows : undefined),
              excludedConflictStaff: Array.isArray(primaryRes.excludedConflictStaff)
                ? primaryRes.excludedConflictStaff
                : (Array.isArray(listRes.excludedConflictStaff) ? listRes.excludedConflictStaff : undefined),
              targets: { ...(listRes.targets || {}), ...(primaryRes.targets || {}) },
              targetsByCompositeKey: {
                ...(listRes.targetsByCompositeKey || {}),
                ...(primaryRes.targetsByCompositeKey || {})
              },
              pendingWebWritebacks: primaryRes.pendingWebWritebacks || listRes.pendingWebWritebacks,
              sheetWriteWarning: primaryRes.sheetWriteWarning || listRes.sheetWriteWarning || ''
            };
          }
        }
        return primaryRes;
      })();

      const [boardRes, monthlyRes, kpiRes] = await Promise.all([boardTask, monthlyTask, kpiTask]);
      if (destroyed) return;
      if (boardRes && boardRes._error && !monthlyRes && !kpiRes) {
        throw boardRes._error;
      }
      boardResponse = (boardRes && !boardRes._error) ? boardRes : null;
      monthlyResponse = monthlyRes && monthlyRes.ok ? monthlyRes : null;
      kpiResponse = kpiRes && kpiRes.ok ? kpiRes : null;
      syncDraftsFromLoadedData();
      render();
    } catch (err) {
      if (destroyed) return;
      root.innerHTML = '';
      const errBox = el(doc, 'div', 'ops-alert ops-alert-red', `Không thể tải KPI & Hoa hồng: ${err?.message || 'Lỗi kết nối máy chủ'}`);
      const retryBtn = el(doc, 'button', 'ops-comm-btn is-sm', 'Thử lại');
      retryBtn.type = 'button';
      retryBtn.addEventListener('click', () => loadBoard());
      root.append(errBox, retryBtn);
    }
  }

  /* ==================== MODALS & ACTIONS ==================== */
  function openUnlockModal(orderVm) {
    if (!canMutate) return;
    closeModal();
    const mountTarget = ctx.rootEl || hostEl;
    const backdrop = el(doc, 'div', 'ops-modal-backdrop ops-comm-unlock-backdrop');
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeModal();
    });

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-label', `Mở khóa đơn ${orderVm.orderCode}`);

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(doc, 'h3', 'ops-modal-title', `Mở khóa đơn · ${orderVm.orderCode}`));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.setAttribute('aria-label', 'Đóng');
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const warn = el(doc, 'div', 'ops-alert ops-alert-amber', 'Mở khóa đơn sẽ ghi vết vĩnh viễn vào lịch sử mở khóa (unlockHistory) và nhật ký kiểm toán. Nếu kỳ kế toán đã chốt, thay đổi sẽ tạo bút toán chuyển kỳ.');
    const field = el(doc, 'div', 'ops-field');
    const lbl = el(doc, 'label', 'ops-label', 'Lý do mở khóa đơn (tối thiểu 5 ký tự) *');
    lbl.setAttribute('for', 'ops-unlock-reason-input');
    const ta = doc.createElement('textarea');
    ta.id = 'ops-unlock-reason-input';
    ta.className = 'ops-textarea';
    ta.placeholder = 'Ví dụ: Cập nhật bổ sung phụ thu từ khách sạn...';
    ta.rows = 3;
    const errText = el(doc, 'p', 'ops-fin-error-text');
    errText.hidden = true;
    field.append(lbl, ta, errText);

    const actions = el(doc, 'div', 'ops-fin-modal-actions');
    const cancelBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);
    const submitBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Xác nhận mở khóa đơn');
    submitBtn.type = 'button';
    submitBtn.addEventListener('click', async () => {
      const reason = String(ta.value || '').trim();
      if (reason.length < 5) {
        errText.textContent = 'Vui lòng nhập lý do mở khóa tối thiểu 5 ký tự.';
        errText.hidden = false;
        ta.focus();
        return;
      }
      errText.hidden = true;
      submitBtn.disabled = true;
      cancelBtn.disabled = true;
      submitBtn.textContent = 'Đang mở khóa...';
      try {
        await ctx.client.unlockOrder(orderVm.orderCode, reason);
        closeModal();
        ctx.onToast?.(`Đã mở khóa đơn ${orderVm.orderCode} và lưu lịch sử kiểm toán.`, 'success');
        await loadBoard();
      } catch (err) {
        errText.textContent = err?.message || 'Không thể mở khóa đơn.';
        errText.hidden = false;
        submitBtn.disabled = false;
        cancelBtn.disabled = false;
        submitBtn.textContent = 'Xác nhận mở khóa đơn';
      }
    });

    actions.append(cancelBtn, submitBtn);
    modal.append(head, warn, field, actions);
    backdrop.appendChild(modal);
    mountTarget.appendChild(backdrop);
    activeModalBackdrop = backdrop;
    ta.focus();
  }

  /**
   * M03-06: Staff Monthly Commission Detail Modal (with Tổng hợp | Theo đơn | Lịch sử
   * AND explicit Thưởng điểm QR Tingee separate line — 0% retention).
   */
  function openStaffDetailModal(row) {
    closeModal();
    const mountTarget = ctx.rootEl || hostEl;
    const backdrop = el(doc, 'div', 'ops-modal-backdrop');
    backdrop.setAttribute('data-modal', 'staff-commission-detail');
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeModal();
    });

    const modal = el(doc, 'div', 'ops-modal');
    modal.style.maxWidth = '680px';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-label', `Chi tiết hoa hồng ${row.staffName || row.staffId}`);

    let detailTab = 'summary'; // 'summary' | 'orders' | 'history'

    const renderModalBody = () => {
      modal.innerHTML = '';
      const head = el(doc, 'div', 'ops-modal-head');
      const hTitleWrap = el(doc, 'div', 'ops-comm-hero-left');
      hTitleWrap.append(
        el(doc, 'h3', 'ops-modal-title', 'Chi tiết hoa hồng'),
        el(doc, 'span', `ops-comm-status-pill ${statusPillClass(row.statusCode)}`, getRowDisplayStatusLabel(row))
      );
      const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
      xBtn.type = 'button';
      xBtn.setAttribute('aria-label', 'Đóng');
      xBtn.addEventListener('click', closeModal);
      head.append(hTitleWrap, xBtn);
      modal.appendChild(head);

      // Staff header strip (M03-06)
      const staffHead = el(doc, 'div', 'ops-comm-mobile-card-top');
      staffHead.style.marginBottom = '10px';
      const sLeft = el(doc, 'div', '');
      sLeft.append(
        el(doc, 'strong', '', `${row.staffName || row.staffId}${row.branchLabel ? ` · ${row.branchLabel}` : ''}`),
        el(doc, 'div', 'ops-help', `Kỳ chi: ${formatMonthLabelVi(filters.month)} · ${row.staffId || ''}`)
      );
      const sRight = el(doc, 'span', 'ops-comm-kpi-val is-amber', row.kpiPct !== null && row.kpiPct !== undefined ? `${formatPctVi(row.kpiPct)} KPI` : 'Chưa có KPI');
      sRight.style.fontSize = '13.5px';
      staffHead.append(sLeft, sRight);
      modal.appendChild(staffHead);

      // 3 sub-tabs: Tổng hợp | Theo đơn | Lịch sử
      const subBar = el(doc, 'div', 'ops-comm-main-tabs');
      subBar.style.marginBottom = '12px';
      [
        { key: 'summary', label: 'Tổng hợp' },
        { key: 'orders', label: 'Theo đơn' },
        { key: 'history', label: 'Lịch sử' }
      ].forEach((t) => {
        const b = el(doc, 'button', `ops-comm-main-tab${detailTab === t.key ? ' is-active' : ''}`, t.label);
        b.type = 'button';
        b.setAttribute('data-detail-subtab', t.key);
        b.addEventListener('click', () => {
          detailTab = t.key;
          renderModalBody();
        });
        subBar.appendChild(b);
      });
      modal.appendChild(subBar);

      const pendingFormula = isRowPendingFormula(row);
      const ordersList = Array.isArray(row.orders) ? row.orders : [];
      const pendingOrders = ordersList.filter((o) => o.missingNet || o.eligibilityStatus !== 'eligible');
      const qrRewardVnd = Math.max(0, Number(row.qrTingeeRewardVnd ?? 0) || 0);

      if (detailTab === 'summary') {
        const bd = el(doc, 'div', 'ops-comm-breakdown-card');
        const addLine = (label, valText, opts = {}) => {
          const r = el(doc, 'div', `ops-comm-breakdown-row${opts.isTotal ? ' is-total' : ''}`);
          if (opts.lineKey) r.setAttribute('data-comm-line', opts.lineKey);
          const lWrap = el(doc, 'div', '');
          lWrap.appendChild(el(doc, 'span', '', label));
          if (opts.sub) lWrap.appendChild(el(doc, 'div', 'ops-comm-breakdown-sub', opts.sub));
          const vEl = el(doc, 'strong', 'ops-comm-num', valText);
          if (opts.tone === 'amber') vEl.style.color = '#B45309';
          if (opts.tone === 'green') vEl.style.color = '#16794B';
          r.append(lWrap, vEl);
          bd.appendChild(r);
        };

        const baseCommVal = row.baseCommissionVnd ?? row.fullTierCommission;
        const retroVal = Number(row.retroactiveAdjustmentVnd ?? 0) || 0;
        const kpiAdjVal = (Number(row.kpiBonusVnd ?? 0) || 0) - (Number(row.kpiPenaltyVnd ?? 0) || 0);
        const mentorVal = Number(row.mentorBonusVnd ?? 0) || 0;
        const otherAdjVal = Number(row.otherAdjustmentVnd ?? 0) || 0;
        const retVal = row.retained5PctVnd ?? row.retentionAmount;
        const netVal = row.netPayableThisPeriodVnd ?? row.netPayout;

        addLine('Hoa hồng kỳ này', pendingFormula ? 'Chờ công thức' : (baseCommVal !== null && baseCommVal !== undefined ? formatVnd(baseCommVal) : '—'));
        addLine('Truy lĩnh kỳ trước', pendingFormula ? '—' : formatVnd(retroVal));
        addLine('Thưởng/phạt KPI', pendingFormula ? '—' : (kpiAdjVal === 0 ? '0đ' : `${kpiAdjVal > 0 ? '+' : ''}${formatVnd(kpiAdjVal)}`));
        addLine('Thưởng hướng dẫn', pendingFormula ? '—' : (mentorVal > 0 ? `+${formatVnd(mentorVal)}` : '0đ'), { tone: mentorVal > 0 ? 'green' : '' });
        addLine(
          row.qrTingeeLineLabel || 'Thưởng điểm QR Tingee',
          qrRewardVnd > 0 ? `+${formatVnd(qrRewardVnd)}` : '0đ',
          {
            lineKey: 'qr_tingee',
            tone: qrRewardVnd > 0 ? 'green' : '',
            sub: 'Không áp khấu trừ giữ lại 5% (100 điểm QR Tingee = 100.000đ)'
          }
        );
        addLine('Điều chỉnh khác', otherAdjVal === 0 ? '0đ' : formatVnd(otherAdjVal));
        addLine(
          'Giữ lại cuối năm',
          pendingFormula ? 'Chờ công thức' : (retVal ? `-${formatVnd(Math.abs(Number(retVal)))}` : '0đ'),
          { sub: 'Chỉ áp trên hoa hồng theo quy chế từng nhân sự, không khấu trừ trên QR Tingee' }
        );
        addLine(
          'Dự kiến thực nhận',
          pendingFormula ? 'Chờ công thức' : (netVal !== null && netVal !== undefined ? formatVnd(netVal) : 'Chờ công thức'),
          { isTotal: true, lineKey: 'net_payout' }
        );
        modal.appendChild(bd);

        // Basis note
        const basisNote = el(
          doc,
          'div',
          'ops-help',
          pendingFormula
            ? 'Nhân sự chưa được chốt quy chế hoa hồng 2027 — hệ thống giữ trạng thái Chờ công thức (tuyệt đối không tự gán 0đ hay mặc định 15/20/25%).'
            : `Căn cứ tính (${row.policySourceLabel || 'Quy chế 2027'}): Bậc ${row.appliedRatePct ?? row.tierRatePct ?? '—'}% · LN đủ ĐK: ${formatVnd(row.eligibleProfitVnd ?? 0)}`
        );
        basisNote.style.marginTop = '8px';
        modal.appendChild(basisNote);

        // Pending collection amber card (M03-06)
        if (pendingOrders.length > 0) {
          const pendBox = el(doc, 'div', 'ops-comm-amber-bar');
          pendBox.style.marginTop = '10px';
          pendBox.style.display = 'flex';
          pendBox.style.justifyContent = 'space-between';
          pendBox.style.alignItems = 'center';
          const pLeft = el(doc, 'div', '');
          pLeft.append(
            el(doc, 'strong', '', `${pendingOrders.length} đơn chờ thu đủ / thiếu NET`),
            el(doc, 'div', 'ops-help', 'Chưa đưa vào tiền thực nhận')
          );
          const pBtn = el(doc, 'button', 'ops-comm-link-cta', 'Xem \u203a');
          pBtn.type = 'button';
          pBtn.addEventListener('click', () => {
            detailTab = 'orders';
            renderModalBody();
          });
          pendBox.append(pLeft, pBtn);
          modal.appendChild(pendBox);
        }
      }

      if (detailTab === 'orders' || detailTab === 'summary') {
        const listWrap = el(doc, 'div', 'ops-form-stack');
        listWrap.style.marginTop = '12px';
        listWrap.appendChild(el(doc, 'div', 'ops-label', `Danh sách đơn hàng trong kỳ (${ordersList.length} đơn)`));
        if (!ordersList.length) {
          listWrap.appendChild(el(doc, 'div', 'ops-fin-empty', 'Không có đơn hàng nào trong kỳ này.'));
        } else {
          const shownOrders = detailTab === 'summary' ? ordersList.slice(0, 5) : ordersList;
          for (const ord of shownOrders) {
            const oCard = el(doc, 'div', 'ops-comm-my-order-card');
            oCard.setAttribute('data-detail-order-code', ord.orderCode);
            const left = el(doc, 'div', '');
            left.append(
              el(doc, 'strong', '', ord.orderCode),
              el(doc, 'div', 'ops-help', [ord.guestRepName || ord.primaryServiceName, ord.eligibilityLabel].filter(Boolean).join(' · '))
            );
            const right = el(doc, 'div', '');
            right.style.textAlign = 'right';
            right.append(
              el(doc, 'div', 'ops-comm-kpi-label', ord.missingNet ? 'Thiếu NET' : `LN: ${formatVnd(ord.baseProfit)}`),
              el(
                doc,
                'span',
                `ops-comm-status-pill ${ord.missingNet || ord.eligibilityStatus === 'pending_collection' ? 'is-amber' : 'is-mint'}`,
                ord.missingNet ? 'Chờ tính' : (ord.estimatedCommissionVnd !== null ? formatVnd(ord.estimatedCommissionVnd) : 'Dự kiến')
              )
            );
            oCard.append(left, right);
            oCard.addEventListener('click', () => {
              closeModal();
              ctx.onOpenOrderDetail?.(ord.orderCode);
            });
            listWrap.appendChild(oCard);
          }
        }
        modal.appendChild(listWrap);
      }

      if (detailTab === 'history') {
        const hWrap = el(doc, 'div', 'ops-comm-breakdown-card');
        hWrap.append(
          el(doc, 'div', 'ops-comm-breakdown-row', ''),
          el(doc, 'div', 'ops-help', `Đã chốt kỳ: ${formatVnd(row.lockedCommission || 0)} · Đã chi: ${formatVnd(row.paidCommission || 0)} · Quỹ giữ lại cuối năm lũy kế: ${formatVnd(row.retained5PctVnd ?? row.retentionAmount ?? 0)}`),
          el(doc, 'div', 'ops-help', 'Mọi thay đổi phát sinh sau chốt kỳ đều ghi thành dòng điều chỉnh chờ duyệt, không sửa hồi tố kỳ đã khóa.')
        );
        modal.appendChild(hWrap);
      }

      const foot = el(doc, 'div', 'ops-fin-modal-actions');
      foot.style.marginTop = '12px';
      const backBtn = el(doc, 'button', 'ops-comm-btn is-burgundy is-sm', 'Về bảng hoa hồng');
      backBtn.type = 'button';
      backBtn.addEventListener('click', closeModal);
      foot.appendChild(backBtn);
      modal.appendChild(foot);
    };

    renderModalBody();
    backdrop.appendChild(modal);
    mountTarget.appendChild(backdrop);
    activeModalBackdrop = backdrop;
  }

  function openLockPeriodModal(monthlyData) {
    closeModal();
    const mountTarget = ctx.rootEl || hostEl;
    const backdrop = el(doc, 'div', 'ops-modal-backdrop');
    backdrop.setAttribute('data-modal', 'lock-commission-period');
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeModal();
    });

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-label', `Kiểm tra và chốt kỳ ${filters.month}`);

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(doc, 'h3', 'ops-modal-title', `Kiểm tra & chốt kỳ · ${formatMonthLabelVi(filters.month)}`));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const summary = monthlyData?.summary || {};
    const warn = el(
      doc,
      'div',
      'ops-comm-amber-bar',
      'Duyệt đơn ≠ chốt hoa hồng ≠ đã chi. Chốt kỳ sẽ lưu bản chụp bất biến vào ops_commission_closures (áp dụng từ 01/01/2027) và KHÔNG tự phát sinh phiếu chi. Nếu sau này có hủy/hoàn/thu muộn, hệ thống chỉ tạo dòng điều chỉnh chờ duyệt.'
    );

    const checkList = el(doc, 'div', 'ops-form-stack');
    checkList.style.marginTop = '10px';
    checkList.append(
      el(doc, 'div', '', `Nhân viên trong bảng: ${summary.staffCount || 0}`),
      el(doc, 'div', '', `Tổng đủ điều kiện: ${formatVnd(summary.eligibleCommission || 0)}`),
      el(doc, 'div', '', `Tổng giữ lại cuối năm: ${formatVnd(summary.yearEndRetention || 0)}`),
      el(doc, 'div', '', `Dự kiến phải chi: ${formatVnd(summary.estimatedPayout || 0)}`),
      el(doc, 'div', 'ops-help', `Số đơn thiếu NET (chưa tính tiền): ${summary.missingNetOrdersCount || 0}`)
    );

    const noteField = el(doc, 'div', 'ops-field');
    noteField.style.marginTop = '10px';
    noteField.appendChild(el(doc, 'label', 'ops-label', 'Ghi chú chốt kỳ (tùy chọn)'));
    const ta = doc.createElement('textarea');
    ta.className = 'ops-textarea';
    ta.rows = 2;
    ta.placeholder = 'VD: Đã đối chiếu sổ quỹ & hoàn tất rà soát NET tháng...';
    noteField.appendChild(ta);

    const errBox = el(doc, 'p', 'ops-fin-error-text');
    errBox.hidden = true;

    const actions = el(doc, 'div', 'ops-fin-modal-actions');
    const cancelBtn = el(doc, 'button', 'ops-comm-btn is-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);

    const confirmBtn = el(doc, 'button', 'ops-comm-btn is-burgundy is-sm', 'Xác nhận chốt kỳ');
    confirmBtn.type = 'button';
    confirmBtn.setAttribute('data-action', 'confirm-lock-period');
    confirmBtn.addEventListener('click', async () => {
      if (busyLockPeriod) return;
      busyLockPeriod = true;
      confirmBtn.disabled = true;
      confirmBtn.textContent = 'Đang chốt kỳ...';
      errBox.hidden = true;
      try {
        await callApi('lockCommissionPeriod', '/api/ops-commissions', {
          action: 'lock_period',
          periodKey: filters.month,
          note: String(ta.value || '').trim()
        });
        closeModal();
        ctx.onToast?.(`Đã chốt kỳ hoa hồng ${formatMonthLabelVi(filters.month)} (không tự phát sinh phiếu chi).`, 'success');
        await loadBoard();
      } catch (err) {
        errBox.textContent = BLOCKER_MESSAGES[String(err?.code || '').toUpperCase()] || err?.message || 'Không thể chốt kỳ hoa hồng.';
        errBox.hidden = false;
        confirmBtn.disabled = false;
        confirmBtn.textContent = 'Xác nhận chốt kỳ';
      } finally {
        busyLockPeriod = false;
      }
    });

    actions.append(cancelBtn, confirmBtn);
    modal.append(head, warn, checkList, noteField, errBox, actions);
    backdrop.appendChild(modal);
    mountTarget.appendChild(backdrop);
    activeModalBackdrop = backdrop;
  }

  async function openPersonalPolicyModal() {
    if (!policiesLoaded) {
      await loadPolicies();
    }
    closeModal();
    const mountTarget = ctx.rootEl || hostEl;
    const backdrop = el(doc, 'div', 'ops-modal-backdrop');
    backdrop.setAttribute('data-modal', 'personal-commission-policy');
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeModal();
    });

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-label', 'Căn cứ tính theo quy chế');

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(doc, 'h3', 'ops-modal-title', 'Căn cứ tính theo quy chế'));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const bodyWrap = el(doc, 'div', 'ops-form-stack');
    const ownPolicy = policiesList.find((p) => String(p.staffId || '').toUpperCase() !== 'ALL')
      || policiesList[0]
      || null;

    if (!ownPolicy || !Array.isArray(ownPolicy.profitTiers) || ownPolicy.profitTiers.length === 0) {
      bodyWrap.appendChild(el(
        doc,
        'div',
        'ops-comm-amber-bar',
        'Trạng thái: Chờ công thức — hiện chưa có quy chế tỷ lệ hoa hồng 2027 được khai báo cho tài khoản này (hệ thống không áp mặc định 15/20/25%).'
      ));
    } else {
      bodyWrap.appendChild(el(doc, 'div', 'ops-help', `Áp dụng từ: ${formatIsoToDdMmYyyy(ownPolicy.effectiveFrom)} · Phiên bản v${ownPolicy.version || 1}`));
      for (const t of ownPolicy.profitTiers) {
        const rangeTxt = t.maxProfitVnd
          ? `${formatNumberPlain(t.minProfitVnd)}đ – ${formatNumberPlain(t.maxProfitVnd)}đ`
          : `Từ ${formatNumberPlain(t.minProfitVnd)}đ trở lên`;
        bodyWrap.appendChild(el(doc, 'div', 'ops-comm-policy-mini-card', `${t.label || 'Mức lợi nhuận'}: ${rangeTxt} -> ${t.ratePct}%`));
      }
      bodyWrap.appendChild(el(doc, 'div', 'ops-help', `Giữ lại cuối năm: ${Number(ownPolicy.retentionPct || 0)}% (không áp dụng cho Thưởng điểm QR Tingee) · Thưởng vượt KPI: ${Number(ownPolicy.kpiBonusPct || 0)}%`));
    }

    const foot = el(doc, 'div', 'ops-fin-modal-actions');
    const closeBtn = el(doc, 'button', 'ops-comm-btn is-sm', 'Đóng');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', closeModal);
    foot.appendChild(closeBtn);

    modal.append(head, bodyWrap, foot);
    backdrop.appendChild(modal);
    mountTarget.appendChild(backdrop);
    activeModalBackdrop = backdrop;
  }

  async function handleExportExcel() {
    const monthlyData = getEffectiveMonthlyData();
    try {
      const xlsxMod = await import('../../utils/OpsXlsxBuilder.js');
      const kpiPayload = normalizeKpiBoardPayload(kpiResponse, monthlyData);
      const kpiRows = [...kpiPayload.salesKpiRows, ...kpiPayload.managerKpiRows];
      const sheets = buildCommissionKpiExportSheets({
        periodYm: filters.month || 'Thang',
        kpiRows,
        monthlyRows: monthlyData.rows || [],
        isRowPendingFormulaFn: isRowPendingFormula,
        getRowDisplayStatusLabelFn: getRowDisplayStatusLabel
      });

      const bytes = xlsxMod.buildOpsWorkbookXlsx({
        canViewFinancialColumns: true,
        canViewNet: true,
        canViewCommission: true,
        sheets
      });
      if (typeof Blob !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
        const url = URL.createObjectURL(blob);
        const a = doc.createElement('a');
        a.href = url;
        a.download = `KPI_HoaHong_${String(filters.month || 'thang').replace(/[^0-9A-Za-z_-]/g, '')}.xlsx`;
        doc.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      ctx.onToast?.(`Đã xuất file Excel KPI & Hoa hồng ${formatMonthLabelVi(filters.month)}.`, 'success');
    } catch (err) {
      ctx.onToast?.(`Xuất Excel thất bại: ${err?.message || 'Lỗi tạo tệp'}`, 'error');
    }
  }

  async function handleReviewAdjustment(adj, decision) {
    const id = adj?.adjustmentDocId || adj?.adjustmentId;
    if (!id || busyAdjustmentId) return;
    busyAdjustmentId = id;
    render();
    try {
      await callApi('reviewCommissionAdjustment', '/api/ops-commissions', {
        action: 'review_adjustment',
        adjustmentDocId: id,
        adjustmentId: adj.adjustmentId,
        decision
      });
      ctx.onToast?.(
        decision === 'approve'
          ? `Đã duyệt dòng điều chỉnh ${adj.orderCode || adj.staffId} (kỳ chốt gốc giữ nguyên bất biến).`
          : `Đã từ chối dòng điều chỉnh ${adj.orderCode || adj.staffId}.`,
        'success'
      );
      busyAdjustmentId = '';
      await loadBoard();
    } catch (err) {
      busyAdjustmentId = '';
      ctx.onToast?.(err?.message || 'Không thể xử lý dòng điều chỉnh.', 'error');
      render();
    }
  }

  async function handleCreateAdjustmentFromVariance(variance) {
    if (!variance || busyAdjustmentId) return;
    busyAdjustmentId = variance.adjustmentId || 'creating';
    render();
    try {
      await callApi('createCommissionAdjustment', '/api/ops-commissions', {
        action: 'create_adjustment',
        periodKey: variance.periodKey || filters.month,
        staffId: variance.staffId,
        orderCode: variance.orderCode,
        recomputedCommission: variance.recomputedCommission,
        reason: variance.reason
      });
      ctx.onToast?.('Đã ghi nhận dòng điều chỉnh chờ duyệt (không tự trừ, không sửa kỳ đã chốt).', 'success');
      busyAdjustmentId = '';
      await loadBoard();
    } catch (err) {
      busyAdjustmentId = '';
      ctx.onToast?.(err?.message || 'Không thể tạo dòng điều chỉnh.', 'error');
      render();
    }
  }

  async function handleLockOrder(orderVm) {
    if (!canMutate || busyOrderCode || !orderVm.orderCode) return;
    busyOrderCode = orderVm.orderCode;
    render();
    try {
      if (typeof ctx.client?.lockOrder === 'function') {
        await ctx.client.lockOrder(orderVm.orderCode, '');
      } else if (typeof ctx.client?._request === 'function') {
        await ctx.client._request('/api/ops-orders', {
          method: 'POST',
          body: { action: 'lock_order', orderCode: orderVm.orderCode }
        });
      } else {
        throw new Error('Chưa kết nối API khóa đơn độc lập.');
      }
      ctx.onToast?.(`Đã khóa đơn ${orderVm.orderCode} (độc lập với trạng thái duyệt hoa hồng).`, 'success');
      busyOrderCode = '';
      await loadBoard();
    } catch (err) {
      busyOrderCode = '';
      const code = String(err?.code || '').toUpperCase();
      ctx.onToast?.(BLOCKER_MESSAGES[code] || err?.message || 'Không thể khóa đơn.', 'error');
      render();
    }
  }

  async function handleCommissionDecision(orderVm, decision) {
    if (!canMutate || busyOrderCode || !orderVm.orderCode) return;
    busyOrderCode = orderVm.orderCode;
    render();
    try {
      await ctx.client.setCommissionDecision(orderVm.orderCode, decision);
      ctx.onToast?.(
        decision === 'approved'
          ? `Đã duyệt hoa hồng đơn ${orderVm.orderCode} (không thay đổi trạng thái Khóa đơn).`
          : `Đã chuyển Không duyệt hoa hồng đơn ${orderVm.orderCode} (không thay đổi trạng thái Khóa đơn).`,
        'success'
      );
      busyOrderCode = '';
      await loadBoard();
    } catch (err) {
      busyOrderCode = '';
      const code = String(err?.code || '').toUpperCase();
      ctx.onToast?.(BLOCKER_MESSAGES[code] || err?.message || 'Không thể cập nhật quyết định hoa hồng.', 'error');
      render();
    }
  }

  function openKpiSheetConflictModal(conflicts = [], { retryPendingWriteback = false } = {}) {
    if (!Array.isArray(conflicts) || conflicts.length === 0) return;
    closeModal();
    const mountTarget = ctx.rootEl || hostEl;
    const backdrop = el(doc, 'div', 'ops-modal-backdrop');
    backdrop.setAttribute('data-modal-backdrop', 'kpi-sheet-conflict');
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeModal();
    });

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-label', 'Xung đột đồng bộ KPI 2 chiều với Google Sheet');
    modal.setAttribute('data-modal', 'kpi-sheet-conflict');

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(doc, 'h3', 'ops-modal-title', 'Xung đột chỉ tiêu KPI 2 chiều (409 KPI_SHEET_CONFLICT)'));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.setAttribute('aria-label', 'Đóng');
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const intro = el(
      doc,
      'div',
      'ops-alert ops-alert-amber',
      `Ô E hàng 68+ trên Google Sheet Dòng tiền 2026–2027 đã thay đổi đồng thời với Web cho ${conflicts.length} nhân sự. Vui lòng chọn giữ bản Sheet hay ghi đè bằng bản Web cho từng nhân sự (mặc định chưa ghi đè để bảo toàn dữ liệu).`
    );

    const decisions = new Map();
    for (const c of conflicts) {
      const key = String(c.compositeKey || buildKpiDraftKey(c.staffId, c.branchCode)).toUpperCase();
      decisions.set(key, 'keep_sheet');
    }

    const bulkRow = el(doc, 'div', 'ops-comm-hero-actions');
    const allWebBtn = el(doc, 'button', 'ops-comm-btn is-sm', 'Chọn ghi đè tất cả bằng bản Web');
    allWebBtn.type = 'button';
    allWebBtn.setAttribute('data-action', 'conflict-select-all-web');
    const allSheetBtn = el(doc, 'button', 'ops-comm-btn is-sm', 'Chọn giữ tất cả theo bản Sheet');
    allSheetBtn.type = 'button';
    allSheetBtn.setAttribute('data-action', 'conflict-select-all-sheet');
    bulkRow.append(allWebBtn, allSheetBtn);

    const listEl = el(doc, 'div', 'ops-comm-conflict-modal-list');

    function fmtConflictVal(val) {
      const n = normalizePositiveKpiTargetUi(val);
      return n === null ? 'Chưa giao KPI (trống)' : `${formatVnd(n)} (${formatMillionVi(n)})`;
    }

    const rowControls = [];
    for (const c of conflicts) {
      const sid = String(c.staffId || '').trim().toUpperCase();
      const br = String(c.branchCode || '').trim();
      const ck = String(c.compositeKey || buildKpiDraftKey(sid, br)).toUpperCase();
      const rowBox = el(doc, 'div', 'ops-comm-conflict-row');
      rowBox.setAttribute('data-kpi-conflict-item', sid);
      rowBox.setAttribute('data-kpi-conflict-key', ck);

      const topInfo = el(doc, 'div', 'ops-comm-meta-bar');
      topInfo.append(
        el(doc, 'strong', '', `${c.staffName || sid} (${sid})${br ? ` · ${br}` : ''}`),
        el(doc, 'span', 'ops-help', c.sourceRowNumber ? `Ô E${c.sourceRowNumber}` : 'Hàng 68+ cột E')
      );

      const vals = el(doc, 'div', 'ops-comm-conflict-vals');
      const webBox = el(doc, 'div', '');
      webBox.append(
        el(doc, 'div', 'ops-comm-kpi-label', 'Bản bạn nhập trên Web'),
        el(doc, 'strong', '', fmtConflictVal(c.webValue))
      );
      const sheetBox = el(doc, 'div', '');
      sheetBox.append(
        el(doc, 'div', 'ops-comm-kpi-label', 'Bản hiện tại trên Sheet'),
        el(doc, 'strong', '', fmtConflictVal(c.sheetValue))
      );
      vals.append(webBox, sheetBox);

      const choiceWrap = el(doc, 'div', 'ops-comm-conflict-choice');
      const btnOverwrite = el(doc, 'button', 'ops-comm-status-filter-btn', 'Ghi đè bằng bản Web');
      btnOverwrite.type = 'button';
      btnOverwrite.setAttribute('data-conflict-choice', 'overwrite_web');
      btnOverwrite.setAttribute('data-staff-id', sid);

      const btnKeepSheet = el(doc, 'button', 'ops-comm-status-filter-btn is-active', 'Bỏ qua, giữ bản Sheet');
      btnKeepSheet.type = 'button';
      btnKeepSheet.setAttribute('data-conflict-choice', 'keep_sheet');
      btnKeepSheet.setAttribute('data-staff-id', sid);

      const syncChoiceClasses = () => {
        const cur = decisions.get(ck);
        btnOverwrite.classList.toggle('is-active', cur === 'overwrite_web');
        btnKeepSheet.classList.toggle('is-active', cur === 'keep_sheet');
      };
      btnOverwrite.addEventListener('click', () => {
        decisions.set(ck, 'overwrite_web');
        syncChoiceClasses();
      });
      btnKeepSheet.addEventListener('click', () => {
        decisions.set(ck, 'keep_sheet');
        syncChoiceClasses();
      });
      rowControls.push({ ck, sid, conflict: c, syncChoiceClasses });

      choiceWrap.append(btnOverwrite, btnKeepSheet);
      rowBox.append(topInfo, vals, choiceWrap);
      listEl.appendChild(rowBox);
    }

    allWebBtn.addEventListener('click', () => {
      for (const rc of rowControls) {
        decisions.set(rc.ck, 'overwrite_web');
        rc.syncChoiceClasses();
      }
    });
    allSheetBtn.addEventListener('click', () => {
      for (const rc of rowControls) {
        decisions.set(rc.ck, 'keep_sheet');
        rc.syncChoiceClasses();
      }
    });

    const actions = el(doc, 'div', 'ops-modal-actions');
    const cancelBtn = el(doc, 'button', 'ops-comm-btn is-sm', 'Đóng');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);

    const confirmBtn = el(doc, 'button', 'ops-comm-btn is-burgundy is-sm', 'Xác nhận xử lý xung đột');
    confirmBtn.type = 'button';
    confirmBtn.setAttribute('data-action', 'confirm-kpi-conflict-resolution');
    confirmBtn.addEventListener('click', async () => {
      const forceOverwriteStaffIds = [];
      const skipConflictStaffIds = [];
      for (const rc of rowControls) {
        if (decisions.get(rc.ck) === 'overwrite_web') {
          forceOverwriteStaffIds.push(rc.sid);
        } else {
          skipConflictStaffIds.push(rc.sid);
          const sv = normalizePositiveKpiTargetUi(rc.conflict.sheetValue);
          const draftKey = rc.conflict.compositeKey || buildKpiDraftKey(rc.sid, rc.conflict.branchCode);
          kpiTargetDrafts[draftKey] = sv !== null ? String(Math.round((sv / 1_000_000) * 100) / 100) : '';
          kpiClearedKeys.delete(draftKey);
        }
      }
      closeModal();
      await handleSaveKpiTargets({
        forceOverwriteStaffIds,
        skipConflictStaffIds,
        retryPendingWriteback
      });
    });

    actions.append(cancelBtn, confirmBtn);
    modal.append(head, intro, bulkRow, listEl, actions);
    backdrop.appendChild(modal);
    mountTarget.appendChild(backdrop);
    activeModalBackdrop = backdrop;
  }

  async function handleSaveKpiTargets(opts = {}) {
    if (!canEditKpiTargets || savingKpiTargets) return;
    if (isHistoricalKpiMonthLocked(filters.month)) {
      ctx.onToast?.('Kỳ lịch sử 12/2026 đã khóa — không được chỉnh sửa chỉ tiêu KPI lịch sử.', 'warn');
      return;
    }
    const forceOverwriteStaffIds = Array.isArray(opts.forceOverwriteStaffIds) ? opts.forceOverwriteStaffIds : [];
    const skipConflictStaffIds = Array.isArray(opts.skipConflictStaffIds) ? opts.skipConflictStaffIds : [];
    const retryPendingWriteback = opts.retryPendingWriteback === true;

    savingKpiTargets = true;
    if (retryPendingWriteback) retryingKpiWriteback = true;
    render();
    try {
      const monthlyData = getEffectiveMonthlyData();
      const kpiPayload = normalizeKpiBoardPayload(kpiResponse, monthlyData);
      const allEditableRows = [...kpiPayload.salesKpiRows, ...kpiPayload.managerKpiRows];
      const targets = [];

      const targetSourceTag = isFounder ? 'founder_web_row68' : 'accountant_general_web_row68';
      for (const r of allEditableRows) {
        const dk = r.compositeKey || buildKpiDraftKey(r.staffId, r.branchCode);
        const pKey = buildPeriodKpiDraftKey(filters.month, dk);
        const rawMillion = String(kpiTargetDrafts[pKey] ?? '').trim().replace(',', '.');
        const expectedLastSynced = r.lastSyncedSheetTargetVnd !== undefined ? r.lastSyncedSheetTargetVnd : r.kpiTargetVnd;

        if (!rawMillion) {
          // Support explicitly clearing an assigned KPI target back to null ("Chưa giao KPI")
          if (r.kpiTargetVnd !== null || kpiClearedKeys.has(pKey)) {
            targets.push({
              staffId: r.staffId,
              staffName: r.staffName,
              staffEmail: r.salesEmail,
              branchCode: r.branchCode,
              branch: r.branchLabel || r.branchCode,
              compositeKey: dk,
              periodYm: filters.month,
              isBranchManager: Boolean(r.isBranchManager),
              kpiTargetVnd: null,
              targetVnd: null,
              clearToNull: true,
              expectedLastSyncedSheetTargetVnd: expectedLastSynced,
              source: targetSourceTag
            });
          }
          continue;
        }

        const n = Number(rawMillion);
        if (!Number.isFinite(n) || n <= 0) continue;
        const vnd = Math.round(n * 1_000_000);
        targets.push({
          staffId: r.staffId,
          staffName: r.staffName,
          staffEmail: r.salesEmail,
          branchCode: r.branchCode,
          branch: r.branchLabel || r.branchCode,
          compositeKey: dk,
          periodYm: filters.month,
          isBranchManager: Boolean(r.isBranchManager),
          kpiTargetVnd: vnd,
          targetVnd: vnd,
          expectedLastSyncedSheetTargetVnd: expectedLastSynced,
          source: targetSourceTag
        });
      }

      const payload = {
        action: 'save_kpi_targets',
        ym: filters.month,
        periodYm: filters.month,
        merge: true,
        targets
      };
      if (forceOverwriteStaffIds.length > 0) payload.forceOverwriteStaffIds = forceOverwriteStaffIds;
      if (skipConflictStaffIds.length > 0) payload.skipConflictStaffIds = skipConflictStaffIds;
      if (retryPendingWriteback) {
        payload.retryPendingWriteback = true;
        payload.retrySheetWriteback = true;
      }

      const res = await callApi('saveKpiTargets', '/api/ops-reports', payload);
      if (destroyed) return;

      // Handle 409 KPI_SHEET_CONFLICT returned gracefully as response payload
      const resErrCode = String(res?.errorCode || res?.error || '').toUpperCase();
      if (res && res.ok === false && resErrCode === 'KPI_SHEET_CONFLICT') {
        const conflicts = Array.isArray(res.conflicts) ? res.conflicts : [];
        openKpiSheetConflictModal(conflicts, { retryPendingWriteback });
        return;
      }

      const isPendingWriteback = Boolean(
        res?.sheetSyncState === 'pending_writeback'
        || res?.sheetWriteWarning
        || Number(res?.pendingWritebackCount) > 0
      );
      kpiClearedKeys.clear();
      kpiUserEditedKeys.clear();
      if (isPendingWriteback) {
        kpiSheetWriteWarning = String(
          res?.sheetWriteWarning
          || 'Đã lưu an toàn vào Firestore (pending_writeback). Google Sheets đang bận — bấm "Thử đồng bộ lại Sheet" khi sẵn sàng.'
        );
        kpiPendingWritebackKeys = Array.isArray(res?.pendingWritebackKeys)
          ? res.pendingWritebackKeys
          : targets.map((t) => t.compositeKey || t.staffId);
        ctx.onToast?.(kpiSheetWriteWarning, 'warn');
      } else {
        kpiSheetWriteWarning = '';
        kpiPendingWritebackKeys = [];
        ctx.onToast?.(`Đã lưu & đồng bộ 2 chiều chỉ tiêu KPI ${formatMonthLabelVi(filters.month)} (ô E hàng 68+).`, 'success');
      }
      await loadBoard();
    } catch (err) {
      if (destroyed) return;
      const errCode = String(err?.code || err?.payload?.errorCode || err?.payload?.error || '').toUpperCase();
      if (err?.status === 409 && errCode === 'KPI_SHEET_CONFLICT') {
        const conflicts = Array.isArray(err?.payload?.conflicts) ? err.payload.conflicts : [];
        openKpiSheetConflictModal(conflicts, { retryPendingWriteback });
        return;
      }
      if (err?.status === 409 && errCode === 'KPI_SHEET_DUPLICATE_KEY') {
        ctx.onToast?.('Phát hiện trùng dòng (Kỳ + Mã NV + VP) trên Google Sheet Dòng tiền 2026–2027. Vui lòng xử lý dòng trùng trên Sheet trước khi ghi.', 'error');
        return;
      }
      ctx.onToast?.(`Lưu chỉ tiêu KPI thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
    } finally {
      savingKpiTargets = false;
      retryingKpiWriteback = false;
      if (!destroyed) render();
    }
  }

  async function handleRetryKpiSheetWriteback() {
    await handleSaveKpiTargets({ retryPendingWriteback: true });
  }

  async function handleCopyPreviousKpiTargets() {
    if (!canEditKpiTargets) return;
    if (isHistoricalKpiMonthLocked(filters.month)) {
      ctx.onToast?.('Kỳ lịch sử 12/2026 đã khóa — không được ghi đè chỉ tiêu lịch sử.', 'warn');
      return;
    }
    const prevYm = shiftMonthYm(filters.month, -1);
    try {
      const prevRes = await callApi('getKpiReport', '/api/ops-reports', { action: 'kpi', ym: prevYm, month: prevYm })
        || await callApi('listKpiTargets', '/api/ops-reports', { action: 'list_kpi_targets', ym: prevYm, month: prevYm });
      const prevPayload = normalizeKpiBoardPayload(prevRes, { rows: [] });
      const prevRows = [...prevPayload.salesKpiRows, ...prevPayload.managerKpiRows];
      let copied = 0;
      for (const pr of prevRows) {
        if (pr.kpiTargetVnd !== null && pr.kpiTargetVnd > 0) {
          const dk = pr.compositeKey || buildKpiDraftKey(pr.staffId, pr.branchCode);
          const pKey = buildPeriodKpiDraftKey(filters.month, dk);
          kpiTargetDrafts[pKey] = String(Math.round((pr.kpiTargetVnd / 1_000_000) * 100) / 100);
          kpiUserEditedKeys.add(pKey);
          kpiClearedKeys.delete(pKey);
          copied += 1;
        }
      }
      ctx.onToast?.(
        copied > 0
          ? `Đã nạp ${copied} chỉ tiêu từ ${formatMonthLabelVi(prevYm)} — bấm "Lưu chỉ tiêu" để xác nhận.`
          : `Không tìm thấy chỉ tiêu KPI của ${formatMonthLabelVi(prevYm)}.`,
        copied > 0 ? 'success' : 'warn'
      );
      render();
    } catch (err) {
      ctx.onToast?.(`Sao chép kỳ cũ thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
    }
  }

  async function handleDryRunKpiSheetSync() {
    if (dryRunningSheetSync) return;
    dryRunningSheetSync = true;
    render();
    try {
      const res = await callApi('dryRunKpiSheetSync', '/api/ops-reports', {
        action: 'dry_run_kpi_sheet_sync',
        ym: filters.month,
        periodYm: filters.month,
        tabName: '_WEB_KPI_SYNC_2027'
      });
      if (destroyed) return;
      dryRunSheetSyncResult = res || { ok: true, dryRun: true, tabName: '_WEB_KPI_SYNC_2027', rowCount: 0 };
      ctx.onToast?.('Đã chạy Dry-Run đồng bộ _WEB_KPI_SYNC_2027 (chế độ an toàn Fail-Closed, chưa ghi trực tiếp Sheet).', 'success');
    } catch (err) {
      if (destroyed) return;
      dryRunSheetSyncResult = { ok: false, error: err?.message || 'Không thể chạy Dry-Run đồng bộ Sheet.' };
      ctx.onToast?.(dryRunSheetSyncResult.error, 'error');
    } finally {
      dryRunningSheetSync = false;
      if (!destroyed) render();
    }
  }

  async function handleT27StaffIdentityMappingAudit() {
    if (!isFounder || t27MappingAuditRunning) return;
    t27AuditOpen = true;
    t27MappingAuditRunning = true;
    t27MappingAuditError = '';
    render();
    try {
      const res = await callApi('auditStaffIdentityMapping', '/api/ops-commissions', {
        action: 'staff_identity_mapping_audit',
        ...(activeDataEnv ? { dataEnv: activeDataEnv } : {})
      });
      if (destroyed) return;
      t27MappingAuditResult = res || null;
      const conflictCount = Number(res?.summary?.conflictCount ?? res?.conflicts?.length ?? 0);
      ctx.onToast?.(
        conflictCount > 0
          ? `Kiểm định Mapping NV hoàn tất: phát hiện ${conflictCount} xung đột/chặn cần rà soát.`
          : 'Kiểm định Mapping NV hoàn tất: 0 xung đột.',
        conflictCount > 0 ? 'warn' : 'success'
      );
    } catch (err) {
      if (destroyed) return;
      if (err?.payload && (err.payload.summary || Array.isArray(err.payload.conflicts))) {
        t27MappingAuditResult = err.payload;
        t27MappingAuditError = '';
      } else {
        t27MappingAuditError = err?.message || 'Không thể chạy kiểm định Mapping NV.';
        ctx.onToast?.(t27MappingAuditError, 'error');
      }
    } finally {
      t27MappingAuditRunning = false;
      if (!destroyed) render();
    }
  }

  async function handleT27RunMockAcceptance() {
    if (!canSeeT27Audit || t27MockAcceptanceRunning) return;
    t27AuditOpen = true;
    t27MockAcceptanceRunning = true;
    t27MockAcceptanceError = '';
    render();
    try {
      const res = await callApi('runCommission2027MockAcceptance', '/api/ops-commissions', {
        action: 'run_commission_2027_mock_acceptance',
        dataEnv: activeDataEnv === 'live' && isFounder ? 'live' : 'pilot'
      });
      if (destroyed) return;
      t27MockAcceptanceResult = res || null;
      const passed = Number(res?.passedCases ?? 0);
      const total = Number(res?.totalCases ?? (Array.isArray(res?.cases) ? res.cases.length : 0));
      ctx.onToast?.(`Báo cáo Test Ca Biên (100% Dữ liệu giả): ${passed}/${total} ca đạt.`, passed === total && total > 0 ? 'success' : 'warn');
    } catch (err) {
      if (destroyed) return;
      t27MockAcceptanceError = err?.message || 'Không thể chạy Báo cáo Test Ca Biên dữ liệu giả.';
      ctx.onToast?.(t27MockAcceptanceError, 'error');
    } finally {
      t27MockAcceptanceRunning = false;
      if (!destroyed) render();
    }
  }

  async function handleMigratePoliciesToPrivate() {
    if (!canEditPolicies || migratingPrivate) return;
    migratingPrivate = true;
    render();
    try {
      const res = await callApi('migratePoliciesToPrivate', '/api/ops-commissions', {
        action: 'migrate_policies_to_private'
      });
      if (destroyed) return;
      migratePrivateResult = res || { ok: true };
      ctx.onToast?.('Đã đồng bộ di trú quy chế sang kho riêng tư ops_commission_policies_private.', 'success');
      await loadPolicies();
    } catch (err) {
      if (destroyed) return;
      ctx.onToast?.(`Di trú kho quy chế thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
    } finally {
      migratingPrivate = false;
      if (!destroyed) render();
    }
  }

  async function handleSyncCommissionPolicies2027() {
    if (!isCompanyViewer || actor.isPersonaReadOnly === true || syncingPoliciesSheet) return;
    syncingPoliciesSheet = true;
    render();
    try {
      const res = await callApi('syncCommissionPolicies2027', '/api/ops-commissions', {
        action: 'sync_commission_policies_2027',
        force: true,
        ...(activeDataEnv ? { dataEnv: activeDataEnv } : {})
      });
      if (destroyed) return;
      syncPoliciesSheetResult = res || { ok: false, error: 'SYNC_EMPTY_RESPONSE' };
      const committed = Number(res?.committedCount ?? res?.validCount ?? 0);
      const retWarnCount = Array.isArray(res?.retentionWarnings) ? res.retentionWarnings.length : 0;
      if (res && res.ok) {
        ctx.onToast?.(
          retWarnCount > 0
            ? `Đã đồng bộ ${committed} quy chế THONG_SO_HOA_HONG_2027 (${retWarnCount} cảnh báo giữ nguyên giữ lại 5%).`
            : `Đã đồng bộ ${committed} quy chế THONG_SO_HOA_HONG_2027 từ Sheet.`,
          retWarnCount > 0 ? 'warn' : 'success'
        );
        await loadBoard();
        if (isFounder && policiesLoaded) await loadPolicies();
      } else {
        ctx.onToast?.(`Đồng bộ công thức từ Sheet chưa thành công: ${res?.errorCode || res?.error || 'Kiểm tra quyền Sheet'}`, 'warn');
      }
    } catch (err) {
      if (destroyed) return;
      syncPoliciesSheetResult = { ok: false, error: err?.message || 'Không thể đồng bộ công thức từ Sheet.' };
      ctx.onToast?.(syncPoliciesSheetResult.error, 'error');
    } finally {
      syncingPoliciesSheet = false;
      if (!destroyed) render();
    }
  }

  async function handleRunPilot7StepAcceptance() {
    if ((!isCompanyViewer && !isItPilot) || runningPilot7Step) return;
    runningPilot7Step = true;
    render();
    try {
      const pilotYm = filters.month && filters.month >= '2027-01' ? filters.month : '2027-01';
      const res = await callApi('runPilot7StepAcceptance', '/api/ops-commissions', {
        action: 'run_pilot_7step_acceptance',
        dataEnv: 'pilot',
        testMode: true,
        ym: pilotYm
      });
      if (destroyed) return;
      pilot7StepResult = res || null;
      const passed = Number(res?.passedSteps ?? (Array.isArray(res?.steps) ? res.steps.filter((s) => s?.passed).length : 0));
      const total = Number(res?.totalSteps ?? (Array.isArray(res?.steps) ? res.steps.length : 7));
      const allPassed = res?.allPassed !== undefined ? Boolean(res.allPassed) : (res?.ok === true && passed === total);
      ctx.onToast?.(
        res?.message || `Nghiệm thu TEST 7 bước cô lập (${res?.isolatedPrefix || `pilot__${pilotYm}`}): ${passed}/${total} bước đạt (0% chạm Live · Đã dọn sạch / 0 bản ghi rác).`,
        allPassed ? 'success' : 'warn'
      );
    } catch (err) {
      if (destroyed) return;
      const errPayload = err?.payload && typeof err.payload === 'object' ? err.payload : null;
      if (errPayload && Array.isArray(errPayload.steps) && errPayload.steps.length > 0) {
        const passed = Number(errPayload.passedSteps ?? errPayload.steps.filter((s) => s?.passed).length);
        const total = Number(errPayload.totalSteps ?? errPayload.steps.length);
        pilot7StepResult = {
          ...errPayload,
          passedSteps: passed,
          totalSteps: total,
          allPassed: passed === total,
          message: errPayload.message || `Nghiệm thu TEST 7 bước: ${passed}/${total} bước đạt (0% chạm Live).`
        };
        ctx.onToast?.(pilot7StepResult.message, passed === total ? 'success' : 'warn');
      } else {
        const rawMsg = String(err?.message || '').trim();
        const friendlyMsg = (!rawMsg || /^HTTP_\d+$/i.test(rawMsg))
          ? 'Không thể hoàn tất nghiệm thu TEST 7 bước (vui lòng tải lại trang hoặc kiểm tra kết nối máy chủ).'
          : rawMsg;
        pilot7StepResult = {
          ok: false,
          allPassed: false,
          error: friendlyMsg,
          message: friendlyMsg
        };
        ctx.onToast?.(friendlyMsg, 'error');
      }
    } finally {
      runningPilot7Step = false;
      if (!destroyed) render();
    }
  }

  function selectPolicyStaff(staffEntry) {
    const sid = String(staffEntry?.staffId || 'ALL').trim().toUpperCase() || 'ALL';
    selectedPolicyStaffId = sid;
    policyPreviewResult = null;
    const matched = policiesList.find((p) => String(p.staffId || 'ALL').trim().toUpperCase() === sid) || null;
    policyDraft = createPolicyDraftForStaff(matched, staffEntry || { staffId: sid, staffName: sid === 'ALL' ? 'Quy chế chung' : sid });
    render();
  }

  function buildPolicyPayloadFromDraft() {
    return {
      policyId: policyDraft.policyId || undefined,
      version: Math.max(1, Number(policyDraft.version) || 1),
      effectiveFrom: policyDraft.effectiveFrom || '2027-01-01',
      effectiveTo: policyDraft.effectiveTo || '',
      staffId: String(policyDraft.staffId || selectedPolicyStaffId || 'ALL').trim().toUpperCase() || 'ALL',
      staffName: String(policyDraft.staffName || '').trim(),
      salesEmail: String(policyDraft.salesEmail || '').trim().toLowerCase(),
      ...(policyDraft.kpiGroup ? { kpiGroup: policyDraft.kpiGroup } : {}),
      ...(policyDraft.flatRatePct !== null && policyDraft.flatRatePct !== undefined && policyDraft.flatRatePct !== '' ? { flatRatePct: Number(policyDraft.flatRatePct) } : {}),
      ...(policyDraft.exceptionType ? { exceptionType: policyDraft.exceptionType } : {}),
      ...(policyDraft.exceptionCode ? { exceptionCode: policyDraft.exceptionCode } : {}),
      ...(policyDraft.exceptionRatePct !== null && policyDraft.exceptionRatePct !== undefined && policyDraft.exceptionRatePct !== '' ? { exceptionRatePct: Number(policyDraft.exceptionRatePct) } : {}),
      ...(policyDraft.noPenaltyException === true ? { noPenaltyException: true } : {}),
      ...(policyDraft.isBranchManager === true ? { isBranchManager: true } : {}),
      ...(policyDraft.branchKpiTargetVnd !== null && policyDraft.branchKpiTargetVnd !== undefined && policyDraft.branchKpiTargetVnd !== '' ? { branchKpiTargetVnd: Number(policyDraft.branchKpiTargetVnd) } : {}),
      ...(policyDraft.branchManagerBonusPct !== null && policyDraft.branchManagerBonusPct !== undefined && policyDraft.branchManagerBonusPct !== '' ? { branchManagerBonusPct: Number(policyDraft.branchManagerBonusPct) } : {}),
      ...(policyDraft.mentorStartDate ? { mentorStartDate: policyDraft.mentorStartDate } : {}),
      kpiTargetVnd: String(policyDraft.kpiTargetVnd || '').trim()
        ? Math.max(0, Math.round(Number(String(policyDraft.kpiTargetVnd).replace(/\D/g, '')) || 0))
        : null,
      kpiBonusPct: Math.max(0, Math.min(50, Number(policyDraft.kpiBonusPct) || 0)),
      kpiPenaltyEnabled: policyDraft.kpiPenaltyEnabled === true,
      kpiPenaltyPct: Math.max(0, Math.min(50, Number(policyDraft.kpiPenaltyPct) || 0)),
      retentionEnabled: policyDraft.retentionEnabled === true || Number(policyDraft.retentionPct || 0) > 0,
      retentionPct: Math.max(0, Math.min(100, Number(policyDraft.retentionPct) || 0)),
      profitTiers: (policyDraft.profitTiers || [])
        .filter((t) => String(t.ratePct ?? '').trim() !== '')
        .map((t) => ({
          label: String(t.label || 'Theo bậc đã khai báo').trim(),
          customerSource: String(t.customerSource || 'self_found'),
          minProfitVnd: Math.max(0, Math.round(Number(String(t.minProfitVnd || '0').replace(/\D/g, '')) || 0)),
          maxProfitVnd: String(t.maxProfitVnd || '').trim() === ''
            ? null
            : Math.max(0, Math.round(Number(String(t.maxProfitVnd).replace(/\D/g, '')) || 0)),
          ratePct: Math.max(0, Math.min(100, Number(t.ratePct) || 0))
        })),
      mentorshipConfigs: (policyDraft.mentorshipConfigs || [])
        .filter((m) => String(m.mentorStaffId || '').trim() && String(m.menteeStaffId || '').trim())
        .map((m) => ({
          mentorStaffId: String(m.mentorStaffId).trim().toUpperCase(),
          menteeStaffId: String(m.menteeStaffId).trim().toUpperCase(),
          startDate: String(m.startDate || todayIso()).slice(0, 10),
          firstYearRatePct: 10,
          secondYearRatePct: 5,
          minMonthlyProfitVnd: 6000000
        })),
      notes: String(policyDraft.notes || '').trim()
    };
  }

  async function handlePreviewPolicy() {
    if (previewingPolicy) return;
    const payload = buildPolicyPayloadFromDraft();
    previewingPolicy = true;
    render();
    try {
      let res = await callApi('previewCommissionPolicy', '/api/ops-commissions', {
        action: 'preview_policy',
        staffId: payload.staffId,
        policy: payload,
        sampleProfitVnd: policySampleProfitVnd
      });
      if (!res) {
        const tiers = [...(payload.profitTiers || [])].sort((a, b) => a.minProfitVnd - b.minProfitVnd);
        if (!tiers.length) {
          res = { ok: true, dryRun: true, persisted: false, preview: { ok: false, status: 'PENDING_FORMULA', statusLabel: 'Chờ công thức', fullTierCommission: null } };
        } else {
          let tier = tiers[0];
          for (const t of tiers) {
            if (policySampleProfitVnd >= t.minProfitVnd && (t.maxProfitVnd === null || policySampleProfitVnd <= t.maxProfitVnd)) tier = t;
          }
          const fullComm = Math.round((policySampleProfitVnd * tier.ratePct) / 100);
          const retAmt = Math.round((fullComm * (payload.retentionPct || 0)) / 100);
          res = {
            ok: true,
            dryRun: true,
            persisted: false,
            preview: {
              ok: true,
              appliedRatePct: tier.ratePct,
              fullTierCommission: fullComm,
              retentionAmount: retAmt,
              netPayout: Math.max(0, fullComm - retAmt)
            }
          };
        }
      }
      if (destroyed) return;
      policyPreviewResult = res?.preview || null;
    } catch (err) {
      if (destroyed) return;
      ctx.onToast?.(`Xem thử quy chế thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
    } finally {
      previewingPolicy = false;
      if (!destroyed) render();
    }
  }

  async function handleSavePolicy() {
    if (!canEditPolicies || savingPolicy) return;
    savingPolicy = true;
    render();
    try {
      const payload = buildPolicyPayloadFromDraft();
      if (!payload.policyId) {
        const existingVersions = policiesList
          .filter((p) => String(p.staffId || 'ALL').toUpperCase() === payload.staffId)
          .map((p) => Number(p.version) || 1);
        if (existingVersions.length > 0 && payload.version <= Math.max(...existingVersions)) {
          payload.version = Math.max(...existingVersions) + 1;
        }
      }
      if (typeof ctx.client?.saveCommissionPolicy === 'function') {
        await ctx.client.saveCommissionPolicy(payload);
      } else {
        await callApi('saveCommissionPolicy', '/api/ops-commissions', { action: 'save_policy', policy: payload });
      }
      ctx.onToast?.(`Đã lưu phiên bản quy chế v${payload.version} cho ${payload.staffId} vào kho riêng tư.`, 'success');
      await loadPolicies();
      await loadBoard();
    } catch (err) {
      ctx.onToast?.(`Lưu chính sách thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
    } finally {
      savingPolicy = false;
      if (!destroyed) render();
    }
  }

  async function handleSaveMentorPairs() {
    if (!canEditPolicies || savingMentorPairs) return;
    savingMentorPairs = true;
    render();
    try {
      const cleanPairs = mentorPairsDraft
        .filter((m) => String(m.mentorStaffId || '').trim() && String(m.menteeStaffId || '').trim())
        .map((m) => ({
          mentorStaffId: String(m.mentorStaffId).trim().toUpperCase(),
          menteeStaffId: String(m.menteeStaffId).trim().toUpperCase(),
          startDate: String(m.startDate || '2027-01-01').slice(0, 10),
          firstYearRatePct: 10,
          secondYearRatePct: 5,
          minMonthlyProfitVnd: 6000000
        }));
      await callApi('saveMentorshipConfig', '/api/ops-commissions', {
        action: 'save_mentorship_config',
        mentorshipPairs: cleanPairs
      });
      ctx.onToast?.(`Đã lưu ${cleanPairs.length} cặp Mentor – Mentee (có phiên bản & nhật ký kiểm toán).`, 'success');
      await loadPolicies();
    } catch (err) {
      ctx.onToast?.(`Lưu cấu hình Mentor – Mentee thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
    } finally {
      savingMentorPairs = false;
      if (!destroyed) render();
    }
  }

  async function handleSaveRetentionAndCompanyProfit() {
    if (!canEditPolicies || savingRetentionAndCompany) return;
    savingRetentionAndCompany = true;
    render();
    try {
      const retentionByStaff = {};
      for (const [sid, cfg] of Object.entries(retentionConfigDraft)) {
        retentionByStaff[sid] = {
          retentionEnabled: cfg.enabled === true,
          retentionPct: cfg.enabled === true ? Math.max(0, Math.min(50, Number(cfg.pct) || 5)) : 0
        };
      }
      await callApi('saveRetentionConfig', '/api/ops-commissions', {
        action: 'save_retention_config',
        retentionByStaff
      });
      const rawProfit = String(companyNetProfitPrevMonthDraft || '').replace(/[.,\sđvnd]/gi, '').trim();
      const parsedProfit = rawProfit ? Number(rawProfit) : null;
      if (parsedProfit !== null && Number.isFinite(parsedProfit) && parsedProfit >= 0) {
        await callApi('saveCompanyNetProfit', '/api/ops-commissions', {
          action: 'save_company_net_profit',
          periodKey: filters.month,
          ym: filters.month,
          confirmedCompanyNetProfitPrevMonth: Math.round(parsedProfit),
          confirmed: companyNetProfitConfirmedDraft === true
        });
      }
      ctx.onToast?.('Đã lưu cấu hình Giữ lại cuối năm 5% & LN ròng công ty tháng trước đã chốt KT.', 'success');
      await loadPolicies();
      await loadBoard();
    } catch (err) {
      ctx.onToast?.(`Lưu cấu hình thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
    } finally {
      savingRetentionAndCompany = false;
      if (!destroyed) render();
    }
  }

  /* ==================== SHARED HEADER, HELP BOX & SERVER PAGINATION BAR ==================== */
  function renderHelpBox() {
    const guide = resolveCommissionTabGuide(activeMainTab, actor);
    const box = el(doc, 'section', 'ops-comm-help-box');
    box.setAttribute('data-comm-help-inline', 'true');
    box.setAttribute('data-comm-help-tab', guide.tabKey);
    box.setAttribute('data-comm-help-role', guide.roleKey);

    const head = el(doc, 'div', 'ops-comm-help-head');
    head.append(
      el(doc, 'strong', '', guide.title),
      el(doc, 'span', 'ops-comm-help-role', guide.roleLabel)
    );
    box.appendChild(head);

    if (guide.intro) {
      box.appendChild(el(doc, 'p', 'ops-comm-help-intro', guide.intro));
    }

    const ul = doc.createElement('ul');
    (guide.bullets || []).forEach((t) => ul.appendChild(el(doc, 'li', '', t)));
    box.appendChild(ul);

    if (guide.note) {
      box.appendChild(el(doc, 'p', 'ops-comm-help-note', guide.note));
    }
    return box;
  }

  function toggleHelpGuideInPlace() {
    helpGuideOpen = !helpGuideOpen;
    root.querySelectorAll('[data-action="toggle-comm-help"], [data-action="toggle-comm-help-mobile"]').forEach((btn) => {
      btn.setAttribute('aria-expanded', helpGuideOpen ? 'true' : 'false');
    });
    const existing = root.querySelector('[data-comm-help-inline="true"]');
    if (existing) existing.remove();
    if (helpGuideOpen) {
      const header = root.querySelector('[data-comm-compact-header="true"]');
      const helpBox = renderHelpBox();
      if (header && header.parentNode) {
        header.parentNode.insertBefore(helpBox, header.nextSibling);
      } else {
        root.appendChild(helpBox);
      }
    }
  }

  function renderServerPaginationBar({
    totalItems,
    page,
    pageSize,
    totalPages,
    unitLabel = 'nhân viên',
    extraSummary = '',
    onPageSizeChange,
    onPageChange,
    hidePageSizeSelect = false
  }) {
    const bar = el(doc, 'div', 'ops-comm-meta-bar');
    bar.setAttribute('data-server-pagination', 'true');
    const left = el(doc, 'div', 'ops-comm-meta-left');
    left.appendChild(el(doc, 'strong', '', `${totalItems} ${unitLabel}`));
    if (extraSummary) {
      left.appendChild(el(doc, 'span', '', extraSummary));
    }

    const right = el(doc, 'div', 'ops-comm-meta-right');
    if (!hidePageSizeSelect) {
      const sel = doc.createElement('select');
      sel.className = 'ops-comm-page-select';
      sel.setAttribute('data-server-page-size', 'true');
      sel.setAttribute('aria-label', 'Số dòng hiển thị');
      for (const opt of SERVER_PAGE_SIZE_OPTIONS) {
        const o = doc.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        if (String(pageSize) === opt.value) o.selected = true;
        sel.appendChild(o);
      }
      sel.addEventListener('change', () => onPageSizeChange(sel.value));
      right.appendChild(sel);
    }

    if (totalPages > 1) {
      const prevBtn = el(doc, 'button', 'ops-comm-btn is-sm', '\u2039');
      prevBtn.type = 'button';
      prevBtn.setAttribute('data-server-page-nav', 'prev');
      prevBtn.disabled = page <= 1;
      prevBtn.addEventListener('click', () => onPageChange(Math.max(1, page - 1)));

      const pageLbl = el(doc, 'span', '', `Trang ${page}/${totalPages}`);
      pageLbl.setAttribute('data-server-page-indicator', `${page}/${totalPages}`);

      const nextBtn = el(doc, 'button', 'ops-comm-btn is-sm', '\u203a');
      nextBtn.type = 'button';
      nextBtn.setAttribute('data-server-page-nav', 'next');
      nextBtn.disabled = page >= totalPages;
      nextBtn.addEventListener('click', () => onPageChange(Math.min(totalPages, page + 1)));

      right.append(prevBtn, pageLbl, nextBtn);
    }

    bar.append(left, right);
    return bar;
  }

  /* ==================== NV007 MINIMALIST SCREEN ("Chi hoa hồng đã duyệt") ==================== */
  function renderPaymentAccountantScreen() {
    root.setAttribute('data-comm-screen', 'payment_approved_payouts');

    const hero = el(doc, 'div', 'ops-comm-hero');
    const hLeft = el(doc, 'div', 'ops-comm-hero-left');
    const payLiveSlot = el(doc, 'span', 'ops-comm-live-pill-slot');
    payLiveSlot.setAttribute('data-ops-live-pill-slot', '1');
    hLeft.append(
      el(doc, 'h1', 'ops-comm-hero-title', 'Chi hoa hồng đã duyệt'),
      payLiveSlot,
      el(doc, 'p', 'ops-comm-hero-sub', 'Danh sách các khoản chi đã được duyệt theo kỳ (chỉ hiển thị thông tin chứng từ chi).')
    );
    const hActions = el(doc, 'div', 'ops-comm-hero-actions');
    const mInp = doc.createElement('input');
    mInp.type = 'month';
    mInp.className = 'ops-input';
    mInp.value = filters.month;
    mInp.setAttribute('aria-label', 'Chọn kỳ chi');
    mInp.addEventListener('change', () => {
      filters.month = mInp.value;
      payPage = 1;
      loadPaymentApprovedPayouts();
    });
    hActions.appendChild(mInp);
    hero.append(hLeft, hActions);
    root.appendChild(hero);

    const rawRows = Array.isArray(paymentPayoutsResponse?.items)
      ? paymentPayoutsResponse.items
      : (Array.isArray(paymentPayoutsResponse?.rows) ? paymentPayoutsResponse.rows : []);

    // Strict 7-field allowlist projection on UI side as defense-in-depth
    const safeRows = rawRows.map((r) => ({
      voucherNo: String(r?.voucherNo || '—'),
      orderCode: String(r?.orderCode || '—'),
      periodKey: String(r?.periodKey || filters.month || '—'),
      staffId: String(r?.staffId || '—'),
      staffName: String(r?.staffName || '—'),
      approvedPayoutVnd: Math.max(0, Math.round(Number(r?.approvedPayoutVnd || 0))),
      payoutStatus: String(r?.payoutStatus || 'approved_waiting_payment')
    }));

    const srvPag = paymentPayoutsResponse?.pagination || null;
    const paged = srvPag
      ? { items: safeRows, pagination: srvPag }
      : paginateRowsClientFallback(safeRows, payPage, payPageSize);

    root.appendChild(renderServerPaginationBar({
      totalItems: paged.pagination.totalItems,
      page: paged.pagination.page,
      pageSize: payPageSize,
      totalPages: paged.pagination.totalPages,
      unitLabel: 'khoản chi duyệt',
      onPageSizeChange: (nextSize) => {
        payPageSize = nextSize;
        payPage = 1;
        loadPaymentApprovedPayouts();
      },
      onPageChange: (nextPage) => {
        payPage = nextPage;
        loadPaymentApprovedPayouts();
      }
    }));

    // Desktop 7-column allowlist table
    const tableCard = el(doc, 'div', 'ops-comm-table-card');
    const tableScroll = el(doc, 'div', 'ops-comm-table-scroll');
    const table = el(doc, 'table', 'ops-comm-monthly-table');
    table.setAttribute('data-nv007-payout-table', 'true');
    const thead = doc.createElement('thead');
    const htr = doc.createElement('tr');
    [
      { key: 'voucherNo', label: 'Mã PC' },
      { key: 'orderCode', label: 'Mã đơn' },
      { key: 'periodKey', label: 'Kỳ chi' },
      { key: 'staffId', label: 'Mã NV' },
      { key: 'staffName', label: 'Nhân viên' },
      { key: 'approvedPayoutVnd', label: 'Số tiền chi duyệt', num: true },
      { key: 'payoutStatus', label: 'Trạng thái' }
    ].forEach((col) => {
      const th = el(doc, 'th', col.num ? 'ops-comm-num' : '', col.label);
      th.setAttribute('data-allowlist-col', col.key);
      htr.appendChild(th);
    });
    thead.appendChild(htr);
    table.appendChild(thead);

    const tbody = doc.createElement('tbody');
    if (!paged.items.length) {
      const tr = doc.createElement('tr');
      const td = el(doc, 'td', 'ops-fin-empty', 'Chưa có khoản hoa hồng đã duyệt chờ chi trong kỳ này.');
      td.colSpan = 7;
      tr.appendChild(td);
      tbody.appendChild(tr);
    } else {
      for (const r of paged.items) {
        const tr = doc.createElement('tr');
        tr.setAttribute('data-payout-row-voucher', r.voucherNo);
        const statusText = r.payoutStatus === 'paid' ? 'Đã chi' : 'Chờ chi';
        tr.append(
          el(doc, 'td', '', r.voucherNo),
          el(doc, 'td', '', r.orderCode),
          el(doc, 'td', '', r.periodKey),
          el(doc, 'td', '', r.staffId),
          el(doc, 'td', '', r.staffName),
          el(doc, 'td', 'ops-comm-num', formatVnd(r.approvedPayoutVnd)),
          el(doc, 'td', '', statusText)
        );
        tbody.appendChild(tr);
      }
    }
    table.appendChild(tbody);
    tableScroll.appendChild(table);
    tableCard.appendChild(tableScroll);
    root.appendChild(tableCard);

    // Mobile cards (0 horizontal scroll)
    const mList = el(doc, 'div', 'ops-comm-mobile-list');
    mList.setAttribute('data-nv007-mobile-cards', 'true');
    for (const r of paged.items) {
      const card = el(doc, 'article', 'ops-comm-mobile-card');
      const top = el(doc, 'div', 'ops-comm-mobile-card-top');
      const left = el(doc, 'div', '');
      left.append(
        el(doc, 'span', 'ops-comm-staff-name', `${r.staffName} (${r.staffId})`),
        el(doc, 'span', 'ops-comm-staff-branch', `${r.voucherNo} · ${r.orderCode} · ${r.periodKey}`)
      );
      const right = el(doc, 'div', '');
      right.style.textAlign = 'right';
      right.append(
        el(doc, 'strong', 'ops-comm-kpi-val', formatVnd(r.approvedPayoutVnd)),
        el(doc, 'div', 'ops-help', r.payoutStatus === 'paid' ? 'Đã chi' : 'Chờ chi')
      );
      right.firstChild.style.fontSize = '15px';
      top.append(left, right);
      card.appendChild(top);
      mList.appendChild(card);
    }
    root.appendChild(mList);
  }

  /* ==================== TAB 1: KPI (M03-01, M03-02, M03-03, M03-07) ==================== */
  function buildPersonalKpiSection(kpiRow, { showBackBtn = false } = {}) {
    const wrap = el(doc, 'div', 'ops-comm-personal-wrap');
    wrap.setAttribute('data-comm-screen', showBackBtn ? 'kpi_staff_detail' : 'sales_kpi');

    if (showBackBtn) {
      const backBtn = el(doc, 'button', 'ops-comm-btn is-sm', '\u2039 Về bảng KPI');
      backBtn.type = 'button';
      backBtn.setAttribute('data-action', 'back-to-kpi-list');
      backBtn.style.alignSelf = 'flex-start';
      backBtn.addEventListener('click', () => {
        selectedKpiDetailStaffId = '';
        render();
      });
      wrap.appendChild(backBtn);
    }

    // Period selector
    const periodRow = el(doc, 'div', 'ops-comm-filter-strip');
    const mInp = doc.createElement('input');
    mInp.type = 'month';
    mInp.className = 'ops-input';
    mInp.value = filters.month;
    mInp.style.flex = '1 1 180px';
    mInp.setAttribute('aria-label', 'Chọn kỳ KPI');
    mInp.addEventListener('change', () => {
      setSelectedMonth(mInp.value);
    });
    periodRow.appendChild(mInp);
    wrap.appendChild(periodRow);

    const targetVnd = kpiRow?.kpiTargetVnd ?? null;
    const eligibleVnd = Number(kpiRow?.eligibleProfitVnd || 0);
    const actualVnd = Number(kpiRow?.actualProfitVnd ?? eligibleVnd) || 0;
    const expectedVnd = Math.max(actualVnd, Number(kpiRow?.expectedProfitVnd ?? kpiRow?.projectedProfitVnd ?? 0) || 0);
    const pendingVnd = Math.max(0, expectedVnd - actualVnd);
    const missingNetCount = Math.max(0, Number(kpiRow?.missingNetCount || 0) || 0);
    const waitingServiceCount = Math.max(0, Number(kpiRow?.paidWaitingServiceCount || 0) || 0);
    const pct = kpiRow?.kpiPct ?? (targetVnd ? Number(((eligibleVnd / targetVnd) * 100).toFixed(1)) : null);
    const remainVnd = targetVnd !== null ? Math.max(0, targetVnd - eligibleVnd) : null;

    // Dark Forest Green Hero Card (M03-03 / M03-07)
    const heroCard = el(doc, 'section', 'ops-comm-forest-hero');
    heroCard.setAttribute('data-kpi-hero-card', 'true');
    heroCard.appendChild(el(
      doc,
      'div',
      'ops-comm-forest-eyebrow',
      showBackBtn
        ? `${kpiRow?.staffName || kpiRow?.staffId || 'Nhân viên'}${kpiRow?.branchLabel ? ` · ${kpiRow.branchLabel}` : ''}`
        : 'TIẾN ĐỘ KPI'
    ));
    const bigRow = el(doc, 'div', 'ops-comm-forest-row');
    bigRow.append(
      el(doc, 'div', 'ops-comm-forest-big', pct !== null ? formatPctVi(pct) : 'Chưa giao KPI'),
      el(
        doc,
        'div',
        'ops-comm-forest-frac',
        targetVnd !== null ? `${formatMillionPlain(eligibleVnd)} / ${formatMillionVi(targetVnd)}` : `${formatMillionVi(eligibleVnd)}`
      )
    );
    const track = el(doc, 'div', 'ops-comm-progress-track');
    const fill = el(doc, 'div', `ops-comm-progress-fill ${kpiBarToneClass(pct)}`);
    fill.style.width = `${Math.max(0, Math.min(100, Number(pct) || 0))}%`;
    track.appendChild(fill);
    const noteText = targetVnd === null
      ? 'Chưa giao chỉ tiêu KPI cho kỳ này'
      : (remainVnd > 0 ? `Còn ${formatMillionVi(remainVnd)} để đạt KPI` : 'Đã hoàn thành chỉ tiêu KPI kỳ này');
    heroCard.append(bigRow, track, el(doc, 'div', 'ops-comm-forest-note', noteText));
    wrap.appendChild(heroCard);

    // 2-col card: LN dự kiến | LN thực tế (LN đủ ĐK)
    const twoCol = el(doc, 'div', 'ops-comm-two-col');
    const cProj = el(doc, 'div', 'ops-comm-kpi-box');
    cProj.setAttribute('data-kpi-personal-card', 'expectedProfit');
    cProj.append(
      el(doc, 'div', 'ops-comm-kpi-label', 'LN dự kiến'),
      el(doc, 'div', 'ops-comm-kpi-val', formatMillionVi(expectedVnd)),
      el(
        doc,
        'div',
        'ops-comm-kpi-sub',
        [
          pendingVnd > 0 ? `${formatMillionVi(pendingVnd)} chờ PT xác minh` : 'Đã thu đủ PT',
          missingNetCount > 0 ? `${missingNetCount} đơn Chờ NET` : ''
        ].filter(Boolean).join(' · ')
      )
    );
    const cElig = el(doc, 'div', 'ops-comm-kpi-box');
    cElig.setAttribute('data-kpi-personal-card', 'actualProfit');
    cElig.append(
      el(doc, 'div', 'ops-comm-kpi-label', 'LN thực tế'),
      el(doc, 'div', 'ops-comm-kpi-val', formatMillionVi(actualVnd)),
      el(
        doc,
        'div',
        'ops-comm-kpi-sub',
        waitingServiceCount > 0
          ? `LN đủ ĐK · ${waitingServiceCount} đơn Đã thu đủ / chờ dịch vụ`
          : 'LN đủ điều kiện (PT ngân hàng + NET)'
      )
    );
    twoCol.append(cProj, cElig);
    wrap.appendChild(twoCol);

    // Soft notice bar for pending profit (M03-07)
    if (pendingVnd > 0 && !showBackBtn) {
      const rose = el(doc, 'div', 'ops-comm-rose-bar');
      rose.append(
        el(doc, 'span', '', `${formatMillionVi(pendingVnd)} chờ đủ điều kiện`),
        el(doc, 'span', '', 'Xem \u203a')
      );
      wrap.appendChild(rose);
    }

    // M03-03 sub-pills: Đơn kỳ này | Điều chỉnh kỳ trước
    if (showBackBtn) {
      const subPills = el(doc, 'div', 'ops-comm-main-tabs');
      [
        { key: 'current_orders', label: 'Đơn kỳ này' },
        { key: 'prior_adjustments', label: 'Điều chỉnh kỳ trước' }
      ].forEach((sp) => {
        const b = el(doc, 'button', `ops-comm-main-tab${kpiDetailSubTab === sp.key ? ' is-active' : ''}`, sp.label);
        b.type = 'button';
        b.addEventListener('click', () => {
          kpiDetailSubTab = sp.key;
          render();
        });
        subPills.appendChild(b);
      });
      wrap.appendChild(subPills);
    }

    const orders = Array.isArray(kpiRow?.orders) ? kpiRow.orders : [];
    const listHead = el(doc, 'div', 'ops-comm-meta-bar');
    listHead.append(
      el(doc, 'strong', '', showBackBtn ? 'Tất cả đơn' : 'Đơn hàng trong kỳ'),
      el(doc, 'span', 'ops-help', `${orders.length} đơn`)
    );
    wrap.appendChild(listHead);

    if (showBackBtn && kpiDetailSubTab === 'prior_adjustments') {
      const adjs = Array.isArray(kpiRow?.priorAdjustments) ? kpiRow.priorAdjustments : [];
      if (!adjs.length) {
        wrap.appendChild(el(doc, 'div', 'ops-card ops-fin-empty', 'Không có điều chỉnh KPI kỳ trước trong tháng này.'));
      } else {
        for (const a of adjs) {
          wrap.appendChild(el(doc, 'div', 'ops-comm-adj-card', `${a.orderCode || a.periodKey}: ${formatVnd(a.deltaVnd || 0)} (${a.reason || ''})`));
        }
      }
    } else if (!orders.length) {
      wrap.appendChild(el(doc, 'div', 'ops-card ops-fin-empty', 'Chưa có đơn hàng nào trong kỳ này.'));
    } else {
      for (const ord of orders) {
        const card = el(doc, 'div', 'ops-comm-my-order-card');
        card.setAttribute('data-kpi-order-code', ord.orderCode);
        const left = el(doc, 'div', '');
        const ordPillLabel = ord.missingNet
          ? 'Chờ NET'
          : (ord.paidWaitingService
            ? 'Đã thu đủ / chờ dịch vụ'
            : (ord.isPriorPeriodRetro
              ? `Truy lĩnh kỳ ${ord.bookingMonth || ''}`
              : (ord.eligibilityStatus === 'eligible' ? 'Đủ điều kiện' : 'Chờ thu đủ')));
        const ordPillCls = ord.missingNet || ord.eligibilityStatus !== 'eligible'
          ? 'is-amber'
          : (ord.paidWaitingService ? 'is-neutral' : 'is-mint');
        left.append(
          el(doc, 'strong', '', ord.orderCode || '—'),
          el(doc, 'div', 'ops-help', [ord.bookedDate ? formatIsoToDdMmYyyy(ord.bookedDate).slice(0, 5) : '', ord.guestRepName || ord.primaryServiceName || 'Booking'].filter(Boolean).join(' · ')),
          el(doc, 'span', `ops-comm-status-pill ${ordPillCls}`, ordPillLabel)
        );
        const right = el(doc, 'div', '');
        right.style.textAlign = 'right';
        right.append(
          el(doc, 'strong', 'ops-comm-kpi-val', ord.missingNet ? 'Chờ NET' : formatMillionVi(ord.baseProfit)),
          el(doc, 'div', 'ops-comm-link-cta', 'Chi tiết \u203a')
        );
        right.firstChild.style.fontSize = '15px';
        card.append(left, right);
        card.addEventListener('click', () => ctx.onOpenOrderDetail?.(ord.orderCode));
        wrap.appendChild(card);
      }
    }

    return wrap;
  }

  function buildExcludedConflictStaffWarning(excludedConflictStaff = []) {
    if (!Array.isArray(excludedConflictStaff) || excludedConflictStaff.length === 0) return null;
    const box = el(doc, 'section', 'ops-comm-conflict-warn');
    box.setAttribute('data-kpi-conflict-staff-warning', 'true');
    box.appendChild(el(
      doc,
      'strong',
      '',
      `Lưu ý xác minh nội bộ (${excludedConflictStaff.length} nhân sự tạm loại khỏi danh sách áp KPI do lệch trạng thái/quy chế giữa các tab Sheet):`
    ));
    const itemsText = excludedConflictStaff
      .map((s) => {
        const sid = String(s?.staffId || '').trim();
        const sname = String(s?.staffName || s?.fullName || '').trim();
        const reason = String(s?.reason || s?.detail || 'Đang chờ xác minh chéo tab').trim();
        return `${sid}${sname && sname !== sid ? ` (${sname})` : ''} — ${reason}`;
      })
      .join(' · ');
    box.appendChild(el(doc, 'div', '', itemsText));
    return box;
  }

  function buildPendingWritebackBanner(pendingWritebackRows = []) {
    const hasPending = (Array.isArray(pendingWritebackRows) && pendingWritebackRows.length > 0)
      || Boolean(kpiSheetWriteWarning)
      || kpiPendingWritebackKeys.length > 0;
    if (!hasPending) return null;
    const bar = el(doc, 'section', 'ops-comm-writeback-bar');
    bar.setAttribute('data-kpi-pending-writeback-banner', 'true');
    bar.setAttribute('data-sheet-sync-state', 'pending_writeback');
    const info = el(doc, 'div', '');
    const names = (pendingWritebackRows || [])
      .map((r) => `${r.staffId}${r.staffName && r.staffName !== r.staffId ? ` (${r.staffName})` : ''}`)
      .filter(Boolean);
    info.appendChild(el(
      doc,
      'strong',
      '',
      'Trạng thái đồng bộ 2 chiều: Chờ đồng bộ lại Google Sheet (pending_writeback)'
    ));
    info.appendChild(el(
      doc,
      'div',
      '',
      kpiSheetWriteWarning
        || `Dữ liệu đã lưu an toàn trên Web (Firestore), chưa ghi được ô E hàng 68+ do Google Sheets bận${names.length ? `: ${names.join(', ')}` : ''}.`
    ));
    bar.appendChild(info);
    if (canEditKpiTargets && !isHistoricalKpiMonthLocked(filters.month)) {
      const retryBtn = el(
        doc,
        'button',
        'ops-comm-btn is-forest is-sm',
        retryingKpiWriteback ? 'Đang thử đồng bộ...' : 'Thử đồng bộ lại Sheet'
      );
      retryBtn.type = 'button';
      retryBtn.setAttribute('data-action', 'retry-kpi-sheet-writeback');
      retryBtn.disabled = savingKpiTargets || retryingKpiWriteback;
      retryBtn.addEventListener('click', () => handleRetryKpiSheetWriteback());
      bar.appendChild(retryBtn);
    }
    return bar;
  }

  function buildCompanyOrBranchKpiSection(monthlyData) {
    const kpiPayload = normalizeKpiBoardPayload(kpiResponse, monthlyData);
    const allKpiRows = kpiPayload.salesKpiRows;
    const managerKpiRows = kpiPayload.managerKpiRows;
    const excludedConflictStaff = kpiPayload.excludedConflictStaff;
    const pendingWritebackRows = kpiPayload.pendingWritebackRows;

    // M03-03: Staff KPI drill-down view
    if (selectedKpiDetailStaffId) {
      const matched = [...allKpiRows, ...managerKpiRows].find((r) => r.staffId === selectedKpiDetailStaffId);
      if (matched) {
        return buildPersonalKpiSection(matched, { showBackBtn: true });
      }
      selectedKpiDetailStaffId = '';
    }

    const sec = el(doc, 'div', 'ops-form-stack');
    sec.setAttribute('data-comm-screen', 'kpi_board');

    // Filter rows first so pagination controls can sit inline on Desktop 1-row filter bar
    const q = filters.kpiQuery.trim().toLowerCase();
    const filtered = allKpiRows.filter((r) => {
      if (q) {
        const hay = `${r.staffName} ${r.staffId} ${r.branchLabel} ${r.branchCode}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (filters.kpiStatusFilter === 'ACHIEVED') return r.kpiPct !== null && r.kpiPct >= 100;
      if (filters.kpiStatusFilter === 'NEAR') return r.kpiPct !== null && r.kpiPct >= 95 && r.kpiPct < 100;
      if (filters.kpiStatusFilter === 'BELOW') return r.kpiPct !== null && r.kpiPct < 95;
      if (filters.kpiStatusFilter === 'NO_TARGET') return r.kpiTargetVnd === null;
      return true;
    });

    const srvPag = kpiResponse?.pagination && !q && filters.kpiStatusFilter === 'ALL' ? kpiResponse.pagination : null;
    const paged = srvPag
      ? { items: filtered, pagination: srvPag }
      : paginateRowsClientFallback(filtered, kpiPage, kpiPageSize);
    const kpiCurPage = Math.max(1, Number(paged.pagination.page) || 1);
    const kpiTotalPages = Math.max(1, Number(paged.pagination.totalPages) || 1);

    // Filter row (Rev2: Desktop 1-row [Tháng | Tất cả VP | Tìm... | Bộ lọc | 10 dòng | Trang 1/N ›]; Mobile 2 rows)
    const filterRow = el(doc, 'div', 'ops-comm-filter-strip is-kpi-filter-rev2');
    filterRow.setAttribute('data-kpi-filter-row', 'true');
    const iMonth = doc.createElement('input');
    iMonth.type = 'month';
    iMonth.className = 'ops-input';
    iMonth.value = filters.month;
    iMonth.setAttribute('data-kpi-filter', 'month');
    iMonth.addEventListener('change', () => {
      setSelectedMonth(iMonth.value);
    });
    filterRow.appendChild(iMonth);

    const sBranch = doc.createElement('select');
    sBranch.className = 'ops-select';
    sBranch.setAttribute('data-kpi-filter', 'branch');
    sBranch.disabled = isManager; // Manager strictly locked to own branch!
    for (const opt of BRANCH_FILTER_OPTIONS) {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if (filters.branch === opt.value) o.selected = true;
      sBranch.appendChild(o);
    }
    sBranch.addEventListener('change', () => {
      filters.branch = sBranch.value;
      kpiPage = 1;
      loadBoard();
    });
    filterRow.appendChild(sBranch);

    // Mobile-only inline "?" & "Xuất Excel" on Row 1 (matches TaiChinh-Mobile-KPI-BaMuc.png)
    const mobHelpBtn = el(doc, 'button', 'ops-comm-help-btn ops-comm-mob-inline-util ops-comm-mob-inline-help', '?');
    mobHelpBtn.type = 'button';
    mobHelpBtn.setAttribute('data-action', 'toggle-comm-help-mobile');
    mobHelpBtn.setAttribute('aria-label', 'Hướng dẫn cách tính KPI và Hoa hồng 2027');
    mobHelpBtn.setAttribute('aria-expanded', helpGuideOpen ? 'true' : 'false');
    mobHelpBtn.addEventListener('click', () => {
      toggleHelpGuideInPlace();
    });
    filterRow.appendChild(mobHelpBtn);

    if (isCompanyViewer) {
      const mobExcelBtn = el(doc, 'button', 'ops-comm-btn is-sm ops-comm-mob-inline-util ops-comm-mob-inline-excel', 'Xuất Excel');
      mobExcelBtn.type = 'button';
      mobExcelBtn.setAttribute('data-action', 'export-monthly-excel-mobile');
      mobExcelBtn.addEventListener('click', () => handleExportExcel());
      filterRow.appendChild(mobExcelBtn);
    }

    const iSearch = doc.createElement('input');
    iSearch.type = 'search';
    iSearch.className = 'ops-input ops-comm-filter-search';
    iSearch.placeholder = 'Tìm tên nhân viên...';
    iSearch.value = filters.kpiQuery;
    iSearch.setAttribute('data-kpi-filter', 'search');
    iSearch.addEventListener('input', () => {
      filters.kpiQuery = iSearch.value;
      kpiPage = 1;
      render();
    });
    filterRow.appendChild(iSearch);

    const fBtn = el(doc, 'button', 'ops-comm-btn is-sm ops-comm-kpi-filter-btn', 'Bộ lọc');
    fBtn.type = 'button';
    fBtn.addEventListener('click', () => {
      kpiFilterOpen = !kpiFilterOpen;
      render();
    });
    filterRow.appendChild(fBtn);

    const kpiPageSel = doc.createElement('select');
    kpiPageSel.className = 'ops-comm-page-select ops-comm-filter-page-size';
    kpiPageSel.setAttribute('data-server-page-size', 'true');
    kpiPageSel.setAttribute('aria-label', 'Số dòng hiển thị');
    for (const opt of SERVER_PAGE_SIZE_OPTIONS) {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if (String(kpiPageSize) === opt.value) o.selected = true;
      kpiPageSel.appendChild(o);
    }
    kpiPageSel.addEventListener('change', () => {
      kpiPageSize = kpiPageSel.value;
      kpiPage = 1;
      loadBoard();
    });
    filterRow.appendChild(kpiPageSel);

    // Inline Desktop Pagination control on the SAME filter row (Trang 1/N ›)
    const deskPageWrap = el(doc, 'div', 'ops-comm-filter-page-pill');
    deskPageWrap.setAttribute('data-server-pagination', 'true');
    if (kpiCurPage > 1) {
      const prevBtn = el(doc, 'button', 'ops-comm-filter-page-btn', '\u2039');
      prevBtn.type = 'button';
      prevBtn.setAttribute('data-server-page-nav', 'prev');
      prevBtn.setAttribute('aria-label', 'Trang trước');
      prevBtn.addEventListener('click', () => {
        kpiPage = Math.max(1, kpiCurPage - 1);
        loadBoard();
      });
      deskPageWrap.appendChild(prevBtn);
    }
    const pagePillBtn = el(
      doc,
      'button',
      'ops-comm-filter-page-btn',
      `Trang ${kpiCurPage}/${kpiTotalPages}${kpiCurPage < kpiTotalPages ? ' \u203a' : ''}`
    );
    pagePillBtn.type = 'button';
    pagePillBtn.setAttribute('data-server-page-indicator', `${kpiCurPage}/${kpiTotalPages}`);
    pagePillBtn.setAttribute('data-server-page-nav', 'next');
    pagePillBtn.disabled = kpiCurPage >= kpiTotalPages;
    pagePillBtn.addEventListener('click', () => {
      if (kpiCurPage < kpiTotalPages) {
        kpiPage = Math.min(kpiTotalPages, kpiCurPage + 1);
        loadBoard();
      }
    });
    deskPageWrap.appendChild(pagePillBtn);
    filterRow.appendChild(deskPageWrap);

    // M10 (Chốt A): Dedicated KPI target edit/copy/save button on KPI tab for Lan Anh (NV005 / accountant_general)
    // without exposing Founder-only Commission Policy / Rules Thiết lập panel!
    if (canEditKpiTargets && !isFounder) {
      const kpiEditBtn = el(
        doc,
        'button',
        `ops-comm-btn is-sm${kpiTargetEditorOpen ? ' is-forest' : ' is-burgundy'}`,
        kpiTargetEditorOpen ? 'Đóng nhập KPI kỳ' : 'Giao & lưu KPI kỳ'
      );
      kpiEditBtn.type = 'button';
      kpiEditBtn.setAttribute('data-action', 'toggle-kpi-target-editor');
      kpiEditBtn.addEventListener('click', () => {
        kpiTargetEditorOpen = !kpiTargetEditorOpen;
        render();
      });
      filterRow.appendChild(kpiEditBtn);
    }
    sec.appendChild(filterRow);

    if (canEditKpiTargets && !isFounder && kpiTargetEditorOpen) {
      const editorBox = el(doc, 'section', 'ops-comm-kpi-editor-inline');
      editorBox.setAttribute('data-kpi-accountant-editor', 'true');
      editorBox.appendChild(el(
        doc,
        'div',
        'ops-help',
        'Quyền Kế toán tổng hợp (NV005): nhập, sao chép kỳ cũ và lưu Chỉ tiêu KPI theo kỳ (Quy chế hoa hồng vẫn do Founder quản trị riêng).'
      ));
      editorBox.appendChild(buildSetupTargetsSubpanel(monthlyData));
      sec.appendChild(editorBox);
    }

    if (kpiFilterOpen) {
      const pRow = el(doc, 'div', 'ops-comm-status-pills');
      for (const kf of KPI_STATUS_FILTERS) {
        const b = el(doc, 'button', `ops-comm-status-filter-btn${filters.kpiStatusFilter === kf.value ? ' is-active' : ''}`, kf.label);
        b.type = 'button';
        b.addEventListener('click', () => {
          filters.kpiStatusFilter = kf.value;
          kpiPage = 1;
          render();
        });
        pRow.appendChild(b);
      }
      sec.appendChild(pRow);
    }

    if (isManager) {
      const roNote = el(doc, 'div', 'ops-help', 'Phạm vi Quản lý văn phòng: chỉ xem KPI nhân sự thuộc văn phòng phụ trách (chỉ đọc, không sửa chỉ tiêu).');
      roNote.setAttribute('data-manager-kpi-readonly', 'true');
      sec.appendChild(roNote);
    }

    // Aggregate KPI totals — EXCLUDE unassigned (kpiTargetVnd == null) from achievement rate denominator & numerator!
    const assignedRows = filtered.filter((r) => r.kpiTargetVnd !== null && r.kpiTargetVnd > 0);
    const unassignedCnt = filtered.length - assignedRows.length;
    const totalTargetVnd = assignedRows.reduce((s, r) => s + Number(r.kpiTargetVnd), 0);
    const totalEligibleForRateVnd = assignedRows.reduce((s, r) => s + (Number(r.eligibleProfitVnd) || 0), 0);
    const totalExpectedVnd = filtered.reduce((s, r) => s + (Number(r.expectedProfitVnd ?? r.projectedProfitVnd ?? r.eligibleProfitVnd) || 0), 0);
    const totalActualVnd = filtered.reduce((s, r) => s + (Number(r.actualProfitVnd ?? r.eligibleProfitVnd) || 0), 0);
    const totalMissingNetCnt = filtered.reduce((s, r) => s + (Number(r.missingNetCount) || 0), 0);
    const totalWaitingSvcCnt = filtered.reduce((s, r) => s + (Number(r.paidWaitingServiceCount) || 0), 0);
    const overallPct = totalTargetVnd > 0 ? Number(((totalEligibleForRateVnd / totalTargetVnd) * 100).toFixed(1)) : null;
    const overallShortfallVnd = Math.max(0, totalTargetVnd - totalEligibleForRateVnd);
    const achievedCnt = assignedRows.filter((r) => r.kpiPct !== null && r.kpiPct >= 100).length;
    const nearCnt = assignedRows.filter((r) => r.kpiPct !== null && r.kpiPct >= 95 && r.kpiPct < 100).length;
    const belowCnt = assignedRows.filter((r) => r.kpiPct !== null && r.kpiPct < 95).length;

    const wbBanner = buildPendingWritebackBanner(pendingWritebackRows);
    if (wbBanner) sec.appendChild(wbBanner);
    const conflictWarn = buildExcludedConflictStaffWarning(excludedConflictStaff);
    if (conflictWarn) sec.appendChild(conflictWarn);

    // Desktop 1 Unified 5-Metric KPI Card (Rev2 TaiChinh-Desktop-KPI-BaMuc.png — NO duplicate staff count bar!)
    const desk5 = el(doc, 'div', 'ops-comm-kpi-grid-5 ops-comm-kpi-unified-card is-kpi-desktop-4');
    desk5.setAttribute('data-kpi-summary-desktop', 'true');
    const mkBox = (key, lbl, val, cls = '', sub = '', withProgressPct = null) => {
      const box = el(doc, 'div', 'ops-comm-kpi-box');
      box.setAttribute('data-kpi-summary-card', key);
      box.append(el(doc, 'div', 'ops-comm-kpi-label', lbl), el(doc, 'div', `ops-comm-kpi-val${cls ? ` ${cls}` : ''}`, val));
      if (sub) box.appendChild(el(doc, 'div', 'ops-comm-kpi-sub', sub));
      if (withProgressPct !== null) {
        const pTrack = el(doc, 'div', 'ops-comm-progress-track');
        const pFill = el(doc, 'div', `ops-comm-progress-fill ${kpiBarToneClass(withProgressPct)}`);
        pFill.style.width = `${Math.max(0, Math.min(100, Number(withProgressPct) || 0))}%`;
        pTrack.appendChild(pFill);
        box.appendChild(pTrack);
      }
      return box;
    };
    const targetSub = totalTargetVnd > 0
      ? `${assignedRows.length} chỉ tiêu · ${formatVndComma(totalTargetVnd)}`
      : 'Chưa có chỉ tiêu kỳ này';
    const expectedSub = totalMissingNetCnt > 0
      ? `${totalMissingNetCnt} đơn Chờ NET`
      : 'Đơn kỳ đặt (đủ NET, không hủy)';
    const actualSub = totalWaitingSvcCnt > 0
      ? `Đủ điều kiện PT xác minh + NET · ${totalWaitingSvcCnt} chờ DV`
      : 'Đủ điều kiện PT xác minh + NET';
    const pctSub = `${filtered.length} nhân viên · ${achievedCnt} đạt · ${nearCnt} sát KPI`;
    const shortfallSub = `${belowCnt} dưới 95%${unassignedCnt > 0 ? ` · ${unassignedCnt} chưa giao KPI` : ''}`;
    desk5.append(
      mkBox('target', 'Chỉ tiêu KPI', totalTargetVnd > 0 ? formatMillionVi(totalTargetVnd) : 'Chưa giao KPI', '', targetSub),
      mkBox('expected', 'LN dự kiến', formatMillionVi(totalExpectedVnd), '', expectedSub),
      mkBox('actual', 'LN thực tế', formatMillionVi(totalActualVnd), '', actualSub),
      mkBox('pct', 'Hoàn thành', overallPct !== null ? formatPctVi(overallPct) : 'Chưa giao KPI', '', pctSub, overallPct ?? 0),
      mkBox('shortfall', 'Còn thiếu', totalTargetVnd > 0 ? formatMillionVi(overallShortfallVnd) : '—', overallShortfallVnd > 0 ? 'is-amber' : '', shortfallSub)
    );
    sec.appendChild(desk5);

    // Mobile ONE Compact KPI Summary Card (Rev2 TaiChinh-Mobile-KPI-BaMuc.png)
    const mobSum = el(doc, 'section', 'ops-comm-kpi-mobile-summary');
    mobSum.setAttribute('data-kpi-summary-mobile', 'true');
    const mobTop = el(doc, 'div', 'ops-comm-kpi-mob-top3');
    const mkMobCol = (lbl, val, sub) => {
      const c = el(doc, 'div', 'ops-comm-kpi-mob-col3');
      c.append(
        el(doc, 'div', 'ops-comm-kpi-mob-col3-lbl', lbl),
        el(doc, 'div', 'ops-comm-kpi-mob-col3-val', val),
        el(doc, 'div', 'ops-comm-kpi-mob-col3-sub', sub)
      );
      return c;
    };
    mobTop.append(
      mkMobCol('Chỉ tiêu KPI', totalTargetVnd > 0 ? formatMillionVi(totalTargetVnd) : 'Chưa giao', totalTargetVnd > 0 ? `${assignedRows.length} chỉ tiêu` : 'Chưa giao'),
      mkMobCol('LN dự kiến', formatMillionVi(totalExpectedVnd), totalMissingNetCnt > 0 ? `${totalMissingNetCnt} đơn Chờ NET` : 'Đơn kỳ đặt'),
      mkMobCol('LN thực tế', formatMillionVi(totalActualVnd), 'Đủ PT + NET')
    );
    const mTrack = el(doc, 'div', 'ops-comm-progress-track');
    const mFill = el(doc, 'div', `ops-comm-progress-fill ${kpiBarToneClass(overallPct)}`);
    mFill.style.width = `${Math.max(0, Math.min(100, Number(overallPct) || 0))}%`;
    mTrack.appendChild(mFill);
    const mLine = el(doc, 'div', 'ops-comm-mobile-card-top');
    mLine.append(
      el(doc, 'strong', '', overallPct !== null ? `${formatPctVi(overallPct)} hoàn thành` : 'Chưa giao KPI'),
      el(doc, 'span', 'ops-comm-kpi-val is-amber', totalTargetVnd > 0 ? `Còn thiếu ${formatMillionVi(overallShortfallVnd)}` : 'Chưa có mẫu số KPI')
    );
    mLine.lastChild.style.fontSize = '13px';
    const mCounts = el(
      doc,
      'div',
      'ops-comm-kpi-mob-counts',
      `${filtered.length} NV \u00b7 ${achievedCnt} đạt \u00b7 ${belowCnt} dưới 95% \u00b7 ${unassignedCnt} chưa giao KPI \u00b7 ${nearCnt} sát KPI`
    );
    mobSum.append(mobTop, mTrack, mLine, mCounts);
    sec.appendChild(mobSum);

    // Mobile compact page indicator right-aligned above list (Trang 1/N ›)
    if (kpiTotalPages > 1) {
      const mPageRow = el(doc, 'div', 'ops-comm-kpi-mob-page-row');
      if (kpiCurPage > 1) {
        const mPrev = el(doc, 'button', 'ops-comm-link-cta', '\u2039 Trang trước');
        mPrev.type = 'button';
        mPrev.addEventListener('click', () => {
          kpiPage = Math.max(1, kpiCurPage - 1);
          loadBoard();
        });
        mPageRow.appendChild(mPrev);
      }
      const mNext = el(
        doc,
        'button',
        'ops-comm-link-cta',
        `Trang ${kpiCurPage}/${kpiTotalPages}${kpiCurPage < kpiTotalPages ? ' \u203a' : ''}`
      );
      mNext.type = 'button';
      mNext.style.color = '#1E293B';
      mNext.disabled = kpiCurPage >= kpiTotalPages;
      mNext.addEventListener('click', () => {
        if (kpiCurPage < kpiTotalPages) {
          kpiPage = Math.min(kpiTotalPages, kpiCurPage + 1);
          loadBoard();
        }
      });
      mPageRow.appendChild(mNext);
      sec.appendChild(mPageRow);
    }

    // Desktop 1-row/NV KPI Table (M03-02 + M11: LN dự kiến & LN thực tế alongside KPI)
    const tableCard = el(doc, 'div', 'ops-comm-table-card');
    const tableScroll = el(doc, 'div', 'ops-comm-table-scroll');
    const table = el(doc, 'table', 'ops-comm-monthly-table');
    table.setAttribute('data-kpi-staff-table', 'true');
    const thead = doc.createElement('thead');
    const htr = doc.createElement('tr');
    [
      { label: 'Nhân viên / VP', num: false, col: 'staff' },
      { label: 'KPI (trđ)', num: true, col: 'kpi' },
      { label: 'LN dự kiến (trđ)', num: true, col: 'expectedProfit' },
      { label: 'LN thực tế (trđ)', num: true, col: 'actualProfit' },
      { label: '% đạt', num: true, col: 'kpiPct' },
      { label: 'Tiến độ', num: false, col: 'progress' },
      { label: 'Chênh lệch', num: true, col: 'diff' },
      { label: 'Chi tiết', num: true, col: 'action' }
    ].forEach((c) => {
      const th = el(doc, 'th', c.num ? 'ops-comm-num' : '', c.label);
      th.setAttribute('data-kpi-col', c.col);
      htr.appendChild(th);
    });
    thead.appendChild(htr);
    table.appendChild(thead);

    const tbody = doc.createElement('tbody');
    if (!paged.items.length) {
      const tr = doc.createElement('tr');
      const td = el(doc, 'td', 'ops-fin-empty', 'Chưa có dữ liệu KPI nhân viên trong kỳ này.');
      td.colSpan = 8;
      tr.appendChild(td);
      tbody.appendChild(tr);
    } else {
      for (const r of paged.items) {
        const tr = doc.createElement('tr');
        tr.setAttribute('data-kpi-staff-row', r.staffId);
        if (r.kpiTargetVnd === null) tr.setAttribute('data-kpi-unassigned', 'true');
        tr.addEventListener('click', () => {
          selectedKpiDetailStaffId = r.staffId;
          kpiDetailSubTab = 'current_orders';
          render();
        });
        const tdStaff = doc.createElement('td');
        tdStaff.append(
          el(doc, 'span', 'ops-comm-staff-name', r.staffName),
          el(doc, 'span', 'ops-comm-staff-branch', r.branchLabel || r.branchCode || '—')
        );
        if (r.sheetSyncState === 'pending_writeback') {
          const pTag = el(doc, 'span', 'ops-comm-sync-pill is-pending', 'Chờ đồng bộ Sheet');
          pTag.setAttribute('data-kpi-sync-state', 'pending_writeback');
          tdStaff.appendChild(pTag);
        }
        if (r.priorPeriodRetroProfitVnd > 0) {
          const retroTag = el(doc, 'div', 'ops-comm-kpi-inline-badge is-retro', `Truy lĩnh kỳ cũ: +${formatMillionVi(r.priorPeriodRetroProfitVnd)}`);
          retroTag.setAttribute('data-kpi-prior-retro', 'true');
          tdStaff.appendChild(retroTag);
        }
        const tdTarget = doc.createElement('td');
        tdTarget.className = 'ops-comm-num';
        if (r.kpiTargetVnd === null) {
          const uBadge = el(doc, 'span', 'ops-comm-unassigned-pill', 'Chưa giao KPI');
          uBadge.setAttribute('data-kpi-unassigned-label', 'true');
          tdTarget.appendChild(uBadge);
        } else {
          tdTarget.textContent = formatMillionPlain(r.kpiTargetVnd);
        }
        const tdExpected = doc.createElement('td');
        tdExpected.className = 'ops-comm-num';
        tdExpected.setAttribute('data-kpi-col', 'expectedProfit');
        tdExpected.appendChild(el(doc, 'div', '', formatMillionPlain(r.expectedProfitVnd ?? r.projectedProfitVnd ?? r.eligibleProfitVnd)));
        if (r.missingNetCount > 0) {
          const mnTag = el(doc, 'span', 'ops-comm-kpi-inline-badge is-missing-net', `Chờ NET (${r.missingNetCount})`);
          mnTag.setAttribute('data-kpi-missing-net-badge', 'true');
          tdExpected.appendChild(mnTag);
        }
        const tdActual = doc.createElement('td');
        tdActual.className = 'ops-comm-num';
        tdActual.setAttribute('data-kpi-col', 'actualProfit');
        tdActual.appendChild(el(doc, 'div', '', formatMillionPlain(r.actualProfitVnd ?? r.eligibleProfitVnd)));
        if (r.paidWaitingServiceCount > 0) {
          const wsTag = el(doc, 'span', 'ops-comm-kpi-inline-badge is-waiting-service', `Đã thu đủ / chờ dịch vụ (${r.paidWaitingServiceCount})`);
          wsTag.setAttribute('data-kpi-waiting-service-badge', 'true');
          tdActual.appendChild(wsTag);
        }
        const tdPct = el(doc, 'td', 'ops-comm-num', r.kpiTargetVnd === null ? 'Chưa giao KPI' : formatPctVi(r.kpiPct));
        tdPct.style.fontWeight = '800';
        const tdBar = doc.createElement('td');
        const barWrap = el(doc, 'div', 'ops-comm-inline-bar');
        const fill = el(doc, 'div', `ops-comm-progress-fill ${kpiBarToneClass(r.kpiPct)}`);
        fill.style.width = `${Math.max(0, Math.min(100, Number(r.kpiPct) || 0))}%`;
        barWrap.appendChild(fill);
        tdBar.appendChild(barWrap);
        const tdDiff = el(doc, 'td', 'ops-comm-num', r.kpiTargetVnd === null ? '—' : formatSignedMillionVi(r.diffVnd));
        const tdAct = doc.createElement('td');
        const btn = el(doc, 'button', 'ops-comm-link-cta', 'Chi tiết \u203a');
        btn.type = 'button';
        tdAct.appendChild(btn);

        tr.append(tdStaff, tdTarget, tdExpected, tdActual, tdPct, tdBar, tdDiff, tdAct);
        tbody.appendChild(tr);
      }
    }
    table.appendChild(tbody);
    tableScroll.appendChild(table);
    tableCard.appendChild(tableScroll);
    sec.appendChild(tableCard);

    // Mobile compact KPI table card (Rev2 TaiChinh-Mobile-KPI-BaMuc.png: Nhân viên | KPI | LN DK | LN TT | % đạt)
    const mobTblCard = el(doc, 'div', 'ops-comm-kpi-mob-table-card');
    mobTblCard.setAttribute('data-kpi-mobile-cards', 'true');
    const mobTblHead = el(doc, 'div', 'ops-comm-kpi-mob-tbl-head');
    ['Nhân viên', 'KPI', 'LN DK', 'LN TT', '% đạt'].forEach((h) => mobTblHead.appendChild(el(doc, 'span', '', h)));
    mobTblCard.appendChild(mobTblHead);

    if (!paged.items.length) {
      mobTblCard.appendChild(el(doc, 'div', 'ops-fin-empty', 'Chưa có dữ liệu KPI nhân viên trong kỳ này.'));
    } else {
      for (const r of paged.items) {
        const row = el(doc, 'article', 'ops-comm-kpi-mob-tbl-row');
        row.setAttribute('data-kpi-mobile-staff', r.staffId);
        row.addEventListener('click', () => {
          selectedKpiDetailStaffId = r.staffId;
          kpiDetailSubTab = 'current_orders';
          render();
        });
        const remVal = r.kpiTargetVnd !== null ? Math.max(0, Number(r.kpiTargetVnd) - Number(r.eligibleProfitVnd || 0)) : null;
        const left = el(doc, 'div', '');
        left.style.minWidth = '0';
        const subParts = [r.branchLabel || r.branchCode || '—'];
        if (remVal !== null && remVal > 0) subParts.push(`Còn ${formatMillionVi(remVal)}`);
        else if (r.kpiTargetVnd === null) subParts.push('Chưa giao');
        left.append(
          el(doc, 'span', 'ops-comm-staff-name', r.staffName),
          el(doc, 'span', 'ops-comm-staff-branch', subParts.join(' · '))
        );

        const colKpi = el(doc, 'span', 'ops-comm-kpi-mob-num', r.kpiTargetVnd !== null ? formatMillionPlain(r.kpiTargetVnd) : '—');
        colKpi.setAttribute('data-kpi-mobile-col', 'kpi');
        const colExp = el(doc, 'span', 'ops-comm-kpi-mob-num', formatMillionPlain(r.expectedProfitVnd ?? r.projectedProfitVnd ?? r.eligibleProfitVnd));
        colExp.setAttribute('data-kpi-mobile-col', 'expectedProfit');
        const colAct = el(doc, 'span', 'ops-comm-kpi-mob-num', formatMillionPlain(r.actualProfitVnd ?? r.eligibleProfitVnd));
        colAct.setAttribute('data-kpi-mobile-col', 'actualProfit');

        const pctCell = el(doc, 'div', 'ops-comm-kpi-mob-tbl-pct-cell');
        const pctLine = el(doc, 'span', 'ops-comm-kpi-mob-pct');
        const pctTxt = el(doc, 'span', '', r.kpiTargetVnd === null ? '—' : formatPctVi(r.kpiPct));
        pctTxt.style.color = r.kpiTargetVnd === null ? '#475569' : (r.kpiPct !== null && r.kpiPct >= 100 ? '#16794B' : (r.kpiPct !== null && r.kpiPct >= 95 ? '#B45309' : '#113B2B'));
        pctLine.append(pctTxt, el(doc, 'span', 'ops-comm-kpi-mob-chev', '\u203A'));
        const miniBar = el(doc, 'div', 'ops-comm-kpi-mob-tbl-mini-bar');
        const miniFill = el(doc, 'div', `ops-comm-progress-fill ${kpiBarToneClass(r.kpiPct)}`);
        miniFill.style.width = `${Math.max(0, Math.min(100, Number(r.kpiPct) || 0))}%`;
        miniBar.appendChild(miniFill);
        pctCell.append(pctLine, miniBar);

        row.append(left, colKpi, colExp, colAct, pctCell);
        mobTblCard.appendChild(row);
      }
    }
    sec.appendChild(mobTblCard);

    // Independent Manager / Sales Manager KPI block (separated from Sales KPI group & denominator)
    const filteredManagers = managerKpiRows.filter((r) => {
      if (!q) return true;
      return `${r.staffName} ${r.staffId} ${r.branchLabel} ${r.branchCode}`.toLowerCase().includes(q);
    });
    if (filteredManagers.length > 0) {
      const mgrSec = el(doc, 'section', 'ops-comm-manager-card');
      mgrSec.setAttribute('data-kpi-manager-section', 'true');
      const mHead = el(doc, 'div', 'ops-comm-meta-bar');
      mHead.append(
        el(doc, 'strong', '', `Nhóm Quản lý / Sales Manager (${filteredManagers.length} nhân sự)`),
        el(doc, 'span', 'ops-help', 'Tách riêng khỏi nhóm KPI Sales — không cộng gộp và không tự điền 0 nếu chưa giao.')
      );
      mgrSec.appendChild(mHead);

      for (const mr of filteredManagers) {
        const mRow = el(doc, 'div', 'ops-comm-breakdown-row');
        mRow.style.alignItems = 'center';
        mRow.setAttribute('data-kpi-manager-row', mr.staffId);
        const mLeft = el(doc, 'div', '');
        mLeft.append(
          el(doc, 'span', 'ops-comm-staff-name', `${mr.staffName} (${mr.staffId})`),
          el(doc, 'span', 'ops-comm-staff-branch', `${mr.branchLabel || mr.branchCode || '—'} · Quản lý văn phòng`)
        );
        const mRight = el(doc, 'div', 'ops-comm-target-ctrl');
        if (mr.kpiTargetVnd === null) {
          const uPill = el(doc, 'span', 'ops-comm-unassigned-pill', 'Chưa giao KPI');
          uPill.setAttribute('data-kpi-unassigned-label', 'true');
          mRight.appendChild(uPill);
        } else {
          mRight.appendChild(el(doc, 'strong', 'ops-comm-num', formatMillionVi(mr.kpiTargetVnd)));
          if (mr.kpiPct !== null) {
            mRight.appendChild(el(doc, 'span', 'ops-comm-status-pill is-mint', formatPctVi(mr.kpiPct)));
          }
        }
        mRow.append(mLeft, mRight);
        mgrSec.appendChild(mRow);
      }
      sec.appendChild(mgrSec);
    }

    return sec;
  }

  /* ==================== 6-STATE COMMISSION STRIP (v6.11.65 Item #6) ==================== */
  function buildCommission6StatesStrip(monthlyData, { allPendingFormula = false, isLockedPeriod = false, isPersonal = false } = {}) {
    const raw6 = monthlyData?.sixStatesSummary || monthlyData?.summary?.sixStatesSummary || null;
    const rowsList = Array.isArray(monthlyData?.rows) ? monthlyData.rows : [];
    const liveEnabled = isCommission2027LiveEnabled();

    const deriveFallbackAmount = (key) => {
      if (allPendingFormula) return null;
      let sum = 0;
      for (const r of rowsList) {
        const s6 = r?.sixStates;
        if (s6 && s6[key] !== undefined && s6[key] !== null) {
          sum += Number(s6[key]) || 0;
          continue;
        }
        if (key === 'projected') sum += Number(r?.projectedCommission ?? r?.eligibleCommission ?? 0) || 0;
        else if (key === 'ineligible_unpaid_or_missing_net') {
          sum += Math.max(0, (Number(r?.projectedCommission ?? 0) || 0) - (Number(r?.eligibleCommission ?? 0) || 0));
        } else if (key === 'eligible_pending_close') {
          sum += isLockedPeriod ? 0 : (Number(r?.netPayableThisPeriodVnd ?? r?.netPayout ?? 0) || 0);
        } else if (key === 'closed_payable') {
          const paid = Number(r?.paidCommission ?? 0) || 0;
          sum += isLockedPeriod ? Math.max(0, (Number(r?.netPayableThisPeriodVnd ?? r?.netPayout ?? 0) || 0) - paid) : 0;
        } else if (key === 'held_5pct_reserve') {
          sum += Number(r?.retained5PctVnd ?? r?.retentionAmount ?? 0) || 0;
        } else if (key === 'paid_reconciled') {
          sum += Number(r?.paidCommission ?? 0) || 0;
        }
      }
      return Math.round(sum);
    };

    const getStateVal = (key) => {
      if (allPendingFormula) return null;
      const obj = raw6?.states?.[key] || raw6?.[key];
      if (obj && obj.amountVnd !== undefined) return obj.amountVnd;
      return deriveFallbackAmount(key);
    };

    const ineligMeta = raw6?.states?.ineligible_unpaid_or_missing_net || raw6?.ineligible_unpaid_or_missing_net || {};
    const heldMeta = raw6?.states?.held_5pct_reserve || raw6?.held_5pct_reserve || {};
    const qrExempt = Math.max(0, Number(heldMeta.retentionExemptQrVnd ?? raw6?.retentionExemptQrVnd ?? monthlyData?.totalQrTingeeRewardVnd ?? 0) || 0);
    const unpaidCnt = Number(ineligMeta.unpaidOrderCount || 0);
    const missNetCnt = Number(ineligMeta.missingNetOrderCount || 0);

    const wrap = el(doc, 'section', 'ops-comm-6states-wrap');
    wrap.setAttribute('data-commission-6states-strip', 'true');
    wrap.setAttribute('data-commission-scope', isPersonal ? 'self' : 'company');

    const head = el(doc, 'div', 'ops-comm-6states-head');
    head.appendChild(el(
      doc,
      'h4',
      'ops-comm-6states-title',
      isPersonal ? '6 trạng thái hoa hồng cá nhân' : 'Theo dõi 6 trạng thái hoa hồng'
    ));
    const lockBadge = el(
      doc,
      'span',
      `ops-comm-6states-badge${liveEnabled ? ' is-live' : ''}`,
      liveEnabled
        ? 'Chốt/chi thật (Live): ĐÃ BẬT'
        : 'Chốt/chi thật (Live): ĐANG KHÓA (chờ Founder duyệt)'
    );
    lockBadge.setAttribute('data-commission-live-lock-badge', String(liveEnabled));
    head.appendChild(lockBadge);
    wrap.appendChild(head);

    const grid = el(doc, 'div', 'ops-comm-6states-grid');
    const specs = [
      {
        key: 'projected',
        label: '1. HH dự kiến',
        sub: 'Ước tính toàn bộ đơn trong kỳ',
        tone: ''
      },
      {
        key: 'ineligible_unpaid_or_missing_net',
        label: '2. Chưa thu đủ / thiếu NET',
        sub: (unpaidCnt > 0 || missNetCnt > 0)
          ? `${unpaidCnt} chưa thu đủ · ${missNetCnt} thiếu NET`
          : 'Đơn chưa đủ điều kiện tính HH',
        tone: 'is-amber'
      },
      {
        key: 'eligible_pending_close',
        label: '3. Đủ điều kiện chờ chốt',
        sub: isLockedPeriod ? 'Kỳ đã chốt khóa' : 'Đã thu đủ 100% & đủ NET',
        tone: ''
      },
      {
        key: 'closed_payable',
        label: '4. Đã chốt còn phải trả',
        sub: isLockedPeriod ? 'Chờ chuyển khoản theo sao kê' : 'Chưa chốt kỳ',
        tone: ''
      },
      {
        key: 'held_5pct_reserve',
        label: '5. HH 5% giữ lại',
        sub: qrExempt > 0
          ? `Cuối năm · Miễn 5% QR (${formatVnd(qrExempt)})`
          : 'Tích lũy cuối năm · Miễn 5% QR Tingee',
        tone: ''
      },
      {
        key: 'paid_reconciled',
        label: '6. HH đã chi',
        sub: 'Chỉ xác nhận khi khớp sao kê',
        tone: 'is-mint'
      }
    ];

    for (const sp of specs) {
      const val = getStateVal(sp.key);
      const isPending = allPendingFormula || val === null;
      const card = el(doc, 'div', `ops-comm-6state-card${sp.tone ? ` ${sp.tone}` : ''}`);
      card.setAttribute('data-comm-state-card', sp.key);
      if (isPending) card.setAttribute('data-pending-formula', 'true');
      card.append(
        el(doc, 'div', 'ops-comm-6state-lbl', sp.label),
        el(
          doc,
          'div',
          `ops-comm-6state-val${isPending ? ' is-amber' : ''}`,
          isPending ? 'Chưa có công thức' : formatVnd(val)
        ),
        el(doc, 'div', 'ops-comm-6state-sub', isPending ? 'Chờ công thức hiệu lực' : sp.sub)
      );
      grid.appendChild(card);
    }

    wrap.appendChild(grid);
    return wrap;
  }

  /* ==================== TAB 2: HOA HỒNG — PERSONAL (Sales & Manager — M03-08) ==================== */
  function buildPersonalCommissionSection(monthlyData) {
    const wrap = el(doc, 'div', 'ops-comm-personal-wrap');
    wrap.setAttribute('data-comm-screen', 'personal_commission');

    // Period selector
    const periodRow = el(doc, 'div', 'ops-comm-filter-strip');
    const mInp = doc.createElement('input');
    mInp.type = 'month';
    mInp.className = 'ops-input';
    mInp.value = filters.month;
    mInp.style.flex = '1 1 180px';
    mInp.setAttribute('aria-label', 'Chọn kỳ hoa hồng');
    mInp.addEventListener('change', () => {
      setSelectedMonth(mInp.value);
    });
    periodRow.appendChild(mInp);
    wrap.appendChild(periodRow);

    const myRow = (Array.isArray(monthlyData?.rows) && monthlyData.rows[0]) ? monthlyData.rows[0] : null;
    const pendingFormula = isRowPendingFormula(myRow);
    const myOrders = Array.isArray(myRow?.orders) ? myRow.orders : [];
    const unmetOrders = myOrders.filter((o) => o.missingNet || o.eligibilityStatus !== 'eligible');
    const qrRewardVnd = Math.max(0, Number(myRow?.qrTingeeRewardVnd ?? 0) || 0);
    const baseComm = myRow?.baseCommissionVnd ?? myRow?.fullTierCommission ?? myRow?.eligibleCommission ?? null;
    const retroVnd = Number(myRow?.retroactiveAdjustmentVnd ?? 0) || 0;
    const kpiBonusPen = (Number(myRow?.kpiBonusVnd ?? 0) || 0) - (Number(myRow?.kpiPenaltyVnd ?? 0) || 0);
    const mentorVnd = Number(myRow?.mentorBonusVnd ?? 0) || 0;
    const otherAdj = Number(myRow?.otherAdjustmentVnd ?? 0) || 0;
    const retVnd = myRow?.retained5PctVnd ?? myRow?.retentionAmount ?? 0;
    const netPayoutVal = myRow ? (myRow.netPayableThisPeriodVnd ?? myRow.netPayout) : null;

    // Dark Forest Green Hero Card (M03-08)
    const heroCard = el(doc, 'section', 'ops-comm-forest-hero');
    heroCard.setAttribute('data-personal-comm-hero', 'true');
    if (pendingFormula) heroCard.setAttribute('data-pending-formula', 'true');
    heroCard.appendChild(el(doc, 'div', 'ops-comm-forest-eyebrow', 'Dự kiến thực nhận'));
    heroCard.appendChild(el(
      doc,
      'div',
      'ops-comm-forest-big',
      pendingFormula ? 'Chờ công thức' : (netPayoutVal !== null && netPayoutVal !== undefined ? formatVnd(netPayoutVal) : 'Chờ công thức')
    ));
    const pillRow = el(doc, 'div', '');
    pillRow.appendChild(el(
      doc,
      'span',
      `ops-comm-status-pill ${statusPillClass(myRow?.statusCode || 'READY_TO_LOCK')}`,
      myRow ? getRowDisplayStatusLabel(myRow) : 'Chờ chốt'
    ));
    heroCard.appendChild(pillRow);
    wrap.appendChild(heroCard);

    // 6-State Commission Strip (strictly self-scoped for Sales)
    wrap.appendChild(buildCommission6StatesStrip(monthlyData, {
      allPendingFormula: pendingFormula,
      isLockedPeriod: String(monthlyData?.periodStatus || '').toUpperCase() === 'LOCKED',
      isPersonal: true
    }));

    // Breakdown Card (M03-08 + separate Thưởng điểm QR Tingee line)
    const bd = el(doc, 'section', 'ops-comm-breakdown-card');
    bd.setAttribute('data-personal-comm-breakdown', 'true');
    const addLine = (label, valText, opts = {}) => {
      const r = el(doc, 'div', 'ops-comm-breakdown-row');
      if (opts.lineKey) r.setAttribute('data-comm-line', opts.lineKey);
      const lWrap = el(doc, 'div', '');
      lWrap.appendChild(el(doc, 'span', '', label));
      if (opts.sub) lWrap.appendChild(el(doc, 'div', 'ops-comm-breakdown-sub', opts.sub));
      const vEl = el(doc, 'strong', 'ops-comm-num', valText);
      if (opts.tone === 'green') vEl.style.color = '#16794B';
      r.append(lWrap, vEl);
      bd.appendChild(r);
    };

    addLine('Hoa hồng kỳ này', pendingFormula ? 'Chờ công thức' : (baseComm !== null ? formatVnd(baseComm) : 'Chờ công thức'));
    addLine('Truy lĩnh kỳ trước', pendingFormula ? '—' : formatVnd(retroVnd));
    addLine('Thưởng/phạt KPI', pendingFormula ? '—' : (kpiBonusPen === 0 ? '0đ' : `${kpiBonusPen > 0 ? '+' : ''}${formatVnd(kpiBonusPen)}`));
    addLine('Thưởng hướng dẫn', pendingFormula ? '—' : (mentorVnd > 0 ? `+${formatVnd(mentorVnd)}` : '0đ'), { tone: mentorVnd > 0 ? 'green' : '' });
    addLine(
      myRow?.qrTingeeLineLabel || 'Thưởng điểm QR Tingee',
      qrRewardVnd > 0 ? `+${formatVnd(qrRewardVnd)}` : '0đ',
      {
        lineKey: 'qr_tingee',
        tone: qrRewardVnd > 0 ? 'green' : '',
        sub: 'Không áp khấu trừ giữ lại 5% (100 điểm QR Tingee = 100.000đ)'
      }
    );
    addLine('Điều chỉnh khác', otherAdj === 0 ? '0đ' : formatVnd(otherAdj));
    addLine('Giữ lại cuối năm', pendingFormula ? 'Chờ công thức' : (retVnd ? `-${formatVnd(Math.abs(Number(retVnd)))}` : '0đ'));
    wrap.appendChild(bd);

    // 4 Navigation / Expandable Rows matching M03-08 (ZERO "của tôi"!)
    const navItems = [
      {
        key: 'policy_basis',
        label: 'Căn cứ tính theo quy chế',
        right: 'Xem \u203a',
        onClick: () => openPersonalPolicyModal()
      },
      {
        key: 'unmet_orders',
        label: 'Đơn chưa đủ điều kiện',
        right: `${unmetOrders.length} đơn \u203a`,
        onClick: () => {
          personalCommDetailSection = personalCommDetailSection === 'unmet_orders' ? '' : 'unmet_orders';
          myOrdersFilter = 'pending';
          render();
        }
      },
      {
        key: 'order_breakdown',
        label: 'Chi tiết hoa hồng từng đơn',
        right: 'Xem \u203a',
        onClick: () => {
          personalCommDetailSection = personalCommDetailSection === 'order_breakdown' ? '' : 'order_breakdown';
          myOrdersFilter = 'all';
          render();
        }
      },
      {
        key: 'history',
        label: 'Lịch sử đã chi & giữ lại',
        right: 'Xem \u203a',
        onClick: () => {
          personalCommDetailSection = personalCommDetailSection === 'history' ? '' : 'history';
          render();
        }
      }
    ];

    for (const item of navItems) {
      const btn = el(doc, 'button', 'ops-comm-nav-row');
      btn.type = 'button';
      btn.setAttribute('data-personal-nav', item.key);
      btn.append(el(doc, 'span', '', item.label), el(doc, 'span', 'ops-comm-link-cta', item.right));
      btn.addEventListener('click', item.onClick);
      wrap.appendChild(btn);
    }

    // Inline expandable detail section
    if (personalCommDetailSection === 'order_breakdown' || personalCommDetailSection === 'unmet_orders') {
      const filterRow = el(doc, 'div', 'ops-fin-seg-tabs');
      [
        { key: 'all', label: 'Tất cả' },
        { key: 'eligible', label: 'Đủ điều kiện' },
        { key: 'pending', label: 'Chờ bổ sung' }
      ].forEach((tab) => {
        const btn = el(doc, 'button', `ops-fin-seg-btn${myOrdersFilter === tab.key ? ' is-active' : ''}`, tab.label);
        btn.type = 'button';
        btn.setAttribute('data-my-orders-filter', tab.key);
        btn.addEventListener('click', () => {
          myOrdersFilter = tab.key;
          render();
        });
        filterRow.appendChild(btn);
      });
      wrap.appendChild(filterRow);

      const shown = myOrders.filter((o) => {
        if (myOrdersFilter === 'eligible') return o.eligibilityStatus === 'eligible' && !o.missingNet;
        if (myOrdersFilter === 'pending') return o.eligibilityStatus !== 'eligible' || o.missingNet;
        return true;
      });
      if (!shown.length) {
        wrap.appendChild(el(doc, 'div', 'ops-card ops-fin-empty', 'Không có đơn hàng nào khớp bộ lọc trong kỳ này.'));
      } else {
        for (const ord of shown) {
          const card = el(doc, 'div', 'ops-comm-my-order-card');
          card.setAttribute('data-my-order-code', ord.orderCode);
          const left = el(doc, 'div', '');
          left.append(
            el(doc, 'strong', '', ord.orderCode),
            el(doc, 'div', 'ops-comm-kpi-sub', ord.eligibilityLabel || 'Đủ điều kiện · chờ chốt')
          );
          const pillTxt = ord.missingNet
            ? 'Thiếu NET'
            : (ord.eligibilityStatus === 'pending_collection'
              ? 'Chờ thu đủ'
              : (ord.estimatedCommissionVnd !== null && ord.estimatedCommissionVnd !== undefined ? formatVnd(ord.estimatedCommissionVnd) : 'Chờ tính'));
          const pillCls = (ord.missingNet || ord.eligibilityStatus === 'pending_collection') ? 'is-amber' : 'is-mint';
          card.append(left, el(doc, 'span', `ops-comm-status-pill ${pillCls}`, pillTxt));
          card.addEventListener('click', () => ctx.onOpenOrderDetail?.(ord.orderCode));
          wrap.appendChild(card);
        }
      }
    } else if (personalCommDetailSection === 'history') {
      const histCard = el(doc, 'div', 'ops-comm-breakdown-card');
      histCard.append(
        el(doc, 'strong', '', 'Lịch sử đã chi & giữ lại cuối năm'),
        el(doc, 'div', 'ops-help', `Đã chốt kỳ: ${formatVnd(myRow?.lockedCommission || 0)} · Đã chi: ${formatVnd(myRow?.paidCommission || 0)} · Quỹ giữ lại cuối năm: ${formatVnd(retVnd || 0)}`)
      );
      wrap.appendChild(histCard);
    }

    wrap.appendChild(el(doc, 'div', 'ops-comm-amber-bar', 'Duyệt đơn ≠ chốt hoa hồng ≠ đã chi. Không tự phát sinh phiếu chi.'));
    return wrap;
  }

  /* ==================== TAB 2: HOA HỒNG — COMPANY BOARD (Founder & NV005 — M03-05) ==================== */
  function buildMonthlyBoardSection(monthlyData) {
    const sec = el(doc, 'div', 'ops-form-stack');
    sec.setAttribute('data-comm-screen', 'monthly_board');

    const summary = monthlyData?.summary || {};
    const isLockedPeriod = monthlyData?.periodStatus === 'LOCKED';

    // Filters: Month + Branch + Search (M03-05)
    const filterStrip = el(doc, 'div', 'ops-comm-filter-strip');
    filterStrip.setAttribute('data-monthly-filters', 'true');

    const iMonth = doc.createElement('input');
    iMonth.type = 'month';
    iMonth.className = 'ops-input';
    iMonth.value = filters.month;
    iMonth.setAttribute('data-filter', 'month');
    iMonth.addEventListener('change', () => {
      setSelectedMonth(iMonth.value);
    });
    filterStrip.appendChild(iMonth);

    const sBranch = doc.createElement('select');
    sBranch.className = 'ops-select';
    sBranch.setAttribute('data-filter', 'branch');
    for (const opt of BRANCH_FILTER_OPTIONS) {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if (filters.branch === opt.value) o.selected = true;
      sBranch.appendChild(o);
    }
    sBranch.addEventListener('change', () => {
      filters.branch = sBranch.value;
      commPage = 1;
      orderPageState.resetVisibleLimit();
      loadBoard();
    });
    filterStrip.appendChild(sBranch);

    const iSearch = doc.createElement('input');
    iSearch.type = 'search';
    iSearch.className = 'ops-input ops-comm-filter-search';
    iSearch.placeholder = 'Tìm nhân viên...';
    iSearch.value = filters.query;
    iSearch.setAttribute('data-filter', 'search');
    iSearch.addEventListener('input', () => {
      filters.query = iSearch.value;
      commPage = 1;
      render();
    });
    filterStrip.appendChild(iSearch);

    const commPageSel = doc.createElement('select');
    commPageSel.className = 'ops-comm-page-select ops-comm-filter-page-size';
    commPageSel.setAttribute('data-server-page-size', 'true');
    commPageSel.setAttribute('aria-label', 'Số dòng hiển thị');
    for (const opt of SERVER_PAGE_SIZE_OPTIONS) {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if (String(commPageSize) === opt.value) o.selected = true;
      commPageSel.appendChild(o);
    }
    commPageSel.addEventListener('change', () => {
      commPageSize = commPageSel.value;
      commPage = 1;
      loadBoard();
    });
    filterStrip.appendChild(commPageSel);
    sec.appendChild(filterStrip);

    // 4 KPI Summary Cards (M03-05 & M35.14: NEVER render fake 0đ when projectedCommission/eligibleCommission is null or all rows PENDING_FORMULA!)
    const allRowsList = Array.isArray(monthlyData.rows) ? monthlyData.rows : [];
    const allPendingFormula = Boolean(
      monthlyData.displayStatus === 'PENDING_FORMULA'
      || summary.displayStatus === 'PENDING_FORMULA'
      || (allRowsList.length > 0 && allRowsList.every((r) => isRowPendingFormula(r)))
    );
    const resolveSummaryVal = (topVal, sumVal) => (topVal !== undefined ? topVal : sumVal);
    const rawProjected = resolveSummaryVal(monthlyData.projectedCommission, summary.projectedCommission);
    const rawEligible = resolveSummaryVal(monthlyData.eligibleCommission, summary.eligibleCommission);
    const rawRetention = resolveSummaryVal(monthlyData.yearEndRetention, summary.yearEndRetention);
    const rawEstimated = resolveSummaryVal(monthlyData.estimatedPayout, summary.estimatedPayout);

    const kpi4 = el(doc, 'div', 'ops-comm-kpi-grid-4');
    kpi4.setAttribute('data-monthly-kpi-4', 'true');
    if (allPendingFormula) kpi4.setAttribute('data-all-pending-formula', 'true');
    const makeKpi = (key, title, val, sub, isMint = false) => {
      const isPendingVal = allPendingFormula || val === null;
      const c = el(doc, 'div', `ops-comm-kpi-box${isMint ? ' is-mint' : ''}`);
      c.setAttribute('data-kpi-card', key);
      if (isPendingVal) c.setAttribute('data-pending-formula', 'true');
      const displayText = isPendingVal
        ? 'Chưa có công thức'
        : (val === undefined ? '—' : formatVnd(val));
      const valEl = el(doc, 'div', `ops-comm-kpi-val${isPendingVal ? ' is-amber' : ''}`, displayText);
      c.append(
        el(doc, 'div', 'ops-comm-kpi-label', title),
        valEl,
        el(doc, 'div', 'ops-comm-kpi-sub', isPendingVal ? 'Chưa có công thức áp dụng cho kỳ này' : sub)
      );
      return c;
    };
    kpi4.append(
      makeKpi('projectedCommission', 'Dự kiến', rawProjected, 'Bao gồm đơn chưa đủ điều kiện', false),
      makeKpi('eligibleCommission', 'Đủ điều kiện', rawEligible, isLockedPeriod ? 'Đã chốt kỳ' : 'Chờ chốt kỳ', false),
      makeKpi('yearEndRetention', 'Giữ lại', rawRetention, 'Theo quy chế từng nhân sự', false),
      makeKpi('estimatedPayout', 'Dự kiến chi', rawEstimated, 'Sau giữ lại & gồm QR Tingee', true)
    );
    sec.appendChild(kpi4);

    // 6-State Commission Strip (v6.11.65 Item #6: 6 canonical states)
    sec.appendChild(buildCommission6StatesStrip(monthlyData, {
      allPendingFormula,
      isLockedPeriod,
      isPersonal: false
    }));

    if (allPendingFormula || monthlyData.formulaEffectiveNote) {
      const effText = monthlyData.formulaEffectiveNote
        || 'Kỳ này chưa có công thức hoa hồng áp dụng. Bảng THONG_SO_HOA_HONG_2027 có hiệu lực từ 01/01/2027 — không áp ngược vào kỳ lương thật trước 01/2027 và không hiển thị 0đ giả.';
      const effBar = el(doc, 'div', 'ops-comm-amber-bar', effText);
      effBar.setAttribute('data-formula-effective-notice', 'true');
      sec.appendChild(effBar);
    }

    // Status filter pills (M03-05)
    const statusPills = el(doc, 'div', 'ops-comm-status-pills');
    for (const st of MONTHLY_STATUS_PILLS) {
      const b = el(doc, 'button', `ops-comm-status-filter-btn${filters.statusFilter === st.value ? ' is-active' : ''}`, st.label);
      b.type = 'button';
      b.setAttribute('data-comm-status-pill', st.value);
      b.addEventListener('click', () => {
        filters.statusFilter = st.value;
        commPage = 1;
        render();
      });
      statusPills.appendChild(b);
    }
    sec.appendChild(statusPills);

    // Filter rows
    const qLower = filters.query.trim().toLowerCase();
    const visibleStaffRows = (Array.isArray(monthlyData.rows) ? monthlyData.rows : []).filter((r) => {
      if (filters.statusFilter && filters.statusFilter !== 'ALL') {
        if (filters.statusFilter === 'PENDING_FORMULA') {
          if (!isRowPendingFormula(r)) return false;
        } else if (filters.statusFilter === 'READY_TO_LOCK') {
          if (r.statusCode !== 'READY' && r.statusCode !== 'READY_TO_LOCK') return false;
        } else if (filters.statusFilter === 'PAID') {
          if (r.statusCode !== 'PAID' && Number(r.paidCommission || 0) <= 0) return false;
        } else if (r.statusCode !== filters.statusFilter) {
          return false;
        }
      }
      if (qLower) {
        const hay = `${r.staffName} ${r.staffId} ${r.salesEmail} ${r.branchLabel} ${r.branchCode}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });

    const srvPag = monthlyData?.pagination && !qLower && filters.statusFilter === 'ALL' ? monthlyData.pagination : null;
    const paged = srvPag
      ? { items: visibleStaffRows, pagination: srvPag }
      : paginateRowsClientFallback(visibleStaffRows, commPage, commPageSize);

    sec.appendChild(renderServerPaginationBar({
      totalItems: paged.pagination.totalItems ?? paged.pagination.totalRows ?? visibleStaffRows.length,
      page: paged.pagination.page,
      pageSize: commPageSize,
      totalPages: paged.pagination.totalPages,
      unitLabel: 'nhân viên',
      hidePageSizeSelect: true,
      onPageSizeChange: (nextSize) => {
        commPageSize = nextSize;
        commPage = 1;
        loadBoard();
      },
      onPageChange: (nextPage) => {
        commPage = nextPage;
        loadBoard();
      }
    }));

    // Desktop Table: 1 row / NV
    const tableCard = el(doc, 'div', 'ops-comm-table-card');
    const tableScroll = el(doc, 'div', 'ops-comm-table-scroll');
    const table = el(doc, 'table', 'ops-comm-monthly-table');
    table.setAttribute('data-monthly-staff-table', 'true');

    const thead = doc.createElement('thead');
    const htr = doc.createElement('tr');
    [
      { label: 'Nhân viên / VP', num: false },
      { label: 'LN đủ ĐK', num: true },
      { label: 'KPI', num: true },
      { label: 'Hoa hồng', num: true },
      { label: 'Thưởng QR Tingee', num: true },
      { label: 'Giữ lại', num: true },
      { label: 'Thực nhận', num: true },
      { label: 'Trạng thái', num: false },
      { label: '', num: false }
    ].forEach((c) => htr.appendChild(el(doc, 'th', c.num ? 'ops-comm-num' : '', c.label)));
    thead.appendChild(htr);
    table.appendChild(thead);

    const tbody = doc.createElement('tbody');
    let sumProfit = 0;
    let sumComm = 0;
    let sumQr = 0;
    let sumRet = 0;
    let sumNet = 0;

    if (!paged.items.length) {
      const tr = doc.createElement('tr');
      const td = el(doc, 'td', 'ops-fin-empty', 'Chưa có nhân viên nào có dữ liệu hoa hồng trong kỳ này.');
      td.colSpan = 9;
      tr.appendChild(td);
      tbody.appendChild(tr);
    } else {
      for (const r of paged.items) {
        const pendingFormula = isRowPendingFormula(r);
        const qrVal = Math.max(0, Number(r.qrTingeeRewardVnd || 0));
        const commVal = r.baseCommissionVnd ?? r.fullTierCommission;
        const retVal = r.retained5PctVnd ?? r.retentionAmount;
        const netVal = r.netPayableThisPeriodVnd ?? r.netPayout;

        if (r.eligibleProfitVnd !== null && Number.isFinite(Number(r.eligibleProfitVnd))) sumProfit += Number(r.eligibleProfitVnd);
        if (!pendingFormula && commVal !== null && Number.isFinite(Number(commVal))) sumComm += Number(commVal);
        sumQr += qrVal;
        if (!pendingFormula && retVal !== null && Number.isFinite(Number(retVal))) sumRet += Number(retVal);
        if (!pendingFormula && netVal !== null && Number.isFinite(Number(netVal))) sumNet += Number(netVal);

        const tr = doc.createElement('tr');
        tr.setAttribute('data-staff-row-id', String(r.staffId || ''));
        tr.setAttribute('data-staff-email', String(r.salesEmail || ''));
        if (pendingFormula) tr.setAttribute('data-pending-formula', 'true');
        tr.addEventListener('click', () => openStaffDetailModal(r));

        const tdStaff = doc.createElement('td');
        tdStaff.append(
          el(doc, 'span', 'ops-comm-staff-name', r.staffName || r.staffId || '—'),
          el(doc, 'span', 'ops-comm-staff-branch', r.branchLabel || r.branchCode || '—')
        );

        const tdProfit = el(doc, 'td', 'ops-comm-num', formatNumberPlain(r.eligibleProfitVnd));
        const tdKpi = el(doc, 'td', 'ops-comm-num', r.kpiPct !== null && r.kpiPct !== undefined ? formatPctVi(r.kpiPct) : '—');
        const tdComm = el(doc, 'td', 'ops-comm-num', pendingFormula ? 'Chờ công thức' : formatNumberPlain(commVal));
        const tdQr = el(doc, 'td', 'ops-comm-num', qrVal > 0 ? `+${formatNumberPlain(qrVal)}` : '0');
        const tdRet = el(doc, 'td', 'ops-comm-num', pendingFormula ? '—' : formatNumberPlain(retVal));
        const tdNet = el(doc, 'td', 'ops-comm-num', pendingFormula ? 'Chờ công thức' : formatNumberPlain(netVal));
        tdNet.style.fontWeight = '800';

        const tdStatus = doc.createElement('td');
        tdStatus.appendChild(el(doc, 'span', `ops-comm-status-pill ${statusPillClass(r.statusCode)}`, getRowDisplayStatusLabel(r)));

        const tdAct = doc.createElement('td');
        const btn = el(doc, 'button', 'ops-comm-link-cta', 'Chi tiết \u203a');
        btn.type = 'button';
        tdAct.appendChild(btn);

        tr.append(tdStaff, tdProfit, tdKpi, tdComm, tdQr, tdRet, tdNet, tdStatus, tdAct);
        tbody.appendChild(tr);
      }
    }
    table.appendChild(tbody);

    const tfoot = doc.createElement('tfoot');
    const ftr = doc.createElement('tr');
    ftr.setAttribute('data-monthly-total-row', 'true');
    ftr.append(
      el(doc, 'td', '', 'TỔNG'),
      el(doc, 'td', 'ops-comm-num', formatNumberPlain(sumProfit)),
      el(doc, 'td', 'ops-comm-num', ''),
      el(doc, 'td', 'ops-comm-num', allPendingFormula ? 'Chưa có công thức' : formatNumberPlain(sumComm)),
      el(doc, 'td', 'ops-comm-num', formatNumberPlain(sumQr)),
      el(doc, 'td', 'ops-comm-num', allPendingFormula ? '—' : formatNumberPlain(sumRet)),
      el(doc, 'td', 'ops-comm-num', allPendingFormula ? 'Chưa có công thức' : formatNumberPlain(sumNet)),
      el(doc, 'td', '', ''),
      el(doc, 'td', '', '')
    );
    tfoot.appendChild(ftr);
    table.appendChild(tfoot);
    tableScroll.appendChild(table);
    tableCard.appendChild(tableScroll);
    sec.appendChild(tableCard);

    // Mobile Stacked Cards (M03-05 — 0 horizontal scroll)
    const mobileList = el(doc, 'div', 'ops-comm-mobile-list');
    mobileList.setAttribute('data-monthly-mobile-cards', 'true');
    for (const r of paged.items) {
      const pendingFormula = isRowPendingFormula(r);
      const netVal = r.netPayableThisPeriodVnd ?? r.netPayout;
      const mc = el(doc, 'article', 'ops-comm-mobile-card');
      mc.setAttribute('data-mobile-staff-id', String(r.staffId || ''));
      mc.addEventListener('click', () => openStaffDetailModal(r));
      const top = el(doc, 'div', 'ops-comm-mobile-card-top');
      const left = el(doc, 'div', '');
      left.append(
        el(doc, 'span', 'ops-comm-staff-name', `${r.staffName || r.staffId}${r.branchLabel ? ` · ${r.branchLabel}` : ''}`),
        el(doc, 'span', 'ops-comm-staff-branch', `KPI ${r.kpiPct !== null && r.kpiPct !== undefined ? formatPctVi(r.kpiPct) : '—'}`)
      );
      const right = el(doc, 'div', '');
      right.style.textAlign = 'right';
      const valEl = el(doc, 'strong', 'ops-comm-kpi-val is-burgundy', pendingFormula ? 'Chờ công thức' : (netVal !== null && netVal !== undefined ? formatVnd(netVal) : '—'));
      valEl.style.fontSize = '15px';
      right.append(valEl, el(doc, 'div', '', ''));
      right.lastChild.appendChild(el(doc, 'span', `ops-comm-status-pill ${statusPillClass(r.statusCode)}`, getRowDisplayStatusLabel(r)));
      top.append(left, right);
      mc.appendChild(top);
      mobileList.appendChild(mc);
    }
    sec.appendChild(mobileList);

    // Bottom CTA bar: Kiểm tra & chốt kỳ + Đồng bộ công thức từ Sheet + Nghiệm thu TEST 7 bước (Pilot)
    const footerActions = el(doc, 'div', 'ops-comm-hero-actions');
    const lockBtn = el(doc, 'button', 'ops-comm-btn is-burgundy', isLockedPeriod ? 'Kỳ đã chốt' : 'Kiểm tra & chốt kỳ');
    lockBtn.type = 'button';
    lockBtn.setAttribute('data-action', 'lock-commission-period');
    lockBtn.disabled = isLockedPeriod || !canLockPeriod || busyLockPeriod;
    lockBtn.addEventListener('click', () => openLockPeriodModal(monthlyData));
    footerActions.appendChild(lockBtn);

    if (isCompanyViewer && actor.isPersonaReadOnly !== true) {
      const syncSheetBtn = el(
        doc,
        'button',
        'ops-comm-btn is-forest is-sm',
        syncingPoliciesSheet ? 'Đang đồng bộ Sheet...' : 'Đồng bộ công thức từ Sheet'
      );
      syncSheetBtn.type = 'button';
      syncSheetBtn.setAttribute('data-action', 'sync-commission-policies-2027');
      syncSheetBtn.disabled = syncingPoliciesSheet;
      syncSheetBtn.addEventListener('click', () => handleSyncCommissionPolicies2027());
      footerActions.appendChild(syncSheetBtn);

      const test7Btn = el(
        doc,
        'button',
        'ops-comm-btn is-sm',
        runningPilot7Step ? 'Đang chạy TEST 7 bước...' : 'Nghiệm thu TEST 7 bước (Pilot)'
      );
      test7Btn.type = 'button';
      test7Btn.setAttribute('data-action', 'run-pilot-7step-acceptance');
      test7Btn.disabled = runningPilot7Step;
      test7Btn.addEventListener('click', () => handleRunPilot7StepAcceptance());
      footerActions.appendChild(test7Btn);
    }

    // Switch directly to tab #2 (Lương & Bảo hiểm)
    const payrollBtn = el(doc, 'button', 'ops-comm-btn is-sm', 'Lương & Bảo hiểm');
    payrollBtn.type = 'button';
    payrollBtn.setAttribute('data-action', 'open-payroll-insurance');
    payrollBtn.addEventListener('click', () => {
      activeMainTab = 'payroll';
      render();
    });
    footerActions.appendChild(payrollBtn);
    sec.appendChild(footerActions);

    if (syncPoliciesSheetResult) {
      const retWarns = Array.isArray(syncPoliciesSheetResult.retentionWarnings) ? syncPoliciesSheetResult.retentionWarnings : [];
      const syncMsg = syncPoliciesSheetResult.ok
        ? `Đồng bộ THONG_SO_HOA_HONG_2027: ${syncPoliciesSheetResult.committedCount ?? 0} quy chế (${syncPoliciesSheetResult.validCount ?? 0} hợp lệ · ${syncPoliciesSheetResult.pendingFormulaCount ?? 0} Chờ công thức${retWarns.length > 0 ? ` · ${retWarns.length} cảnh báo giữ nguyên giữ lại 5%` : ''}).`
        : `Đồng bộ THONG_SO_HOA_HONG_2027 chưa hoàn tất: ${syncPoliciesSheetResult.errorCode || syncPoliciesSheetResult.error || 'Lỗi đọc Sheet'} (Zero-Wipe giữ nguyên dữ liệu cũ).`;
      const sBar = el(doc, 'div', syncPoliciesSheetResult.ok ? 'ops-comm-preview-bar' : 'ops-alert ops-alert-amber', syncMsg);
      sBar.setAttribute('data-sync-commission-sheet-result', 'true');
      sec.appendChild(sBar);
    }

    if (pilot7StepResult) {
      const pSteps = Array.isArray(pilot7StepResult.steps) ? pilot7StepResult.steps : [];
      const pPassed = Number(
        pilot7StepResult.passedSteps ?? (pSteps.length > 0 ? pSteps.filter((s) => s?.passed).length : 0)
      );
      const pTotal = Number(pilot7StepResult.totalSteps ?? (pSteps.length > 0 ? pSteps.length : 7));
      const pAllPassed = pilot7StepResult.allPassed !== undefined
        ? Boolean(pilot7StepResult.allPassed)
        : (pilot7StepResult.ok === true && pPassed === pTotal);
      const livePeriod = String(pilot7StepResult.livePeriodProtected || 'live__2026-12');
      const liveUntouched = pilot7StepResult.liveUntouched !== false;
      const cleanupVerified = pilot7StepResult.cleanupVerified !== false && pSteps.length > 0;
      const cleanupSummary = String(
        pilot7StepResult.cleanupSummary
        || 'Chạy cô lập hoàn toàn trên bộ nhớ thử nghiệm (Pilot) — 0 ghi dữ liệu Live, 0 phát sinh chứng từ/bản ghi rác cần xóa.'
      );
      const liveEnabledState = pilot7StepResult.commission2027LiveEnabled === true;

      const pCard = el(doc, 'section', 'ops-card ops-form-stack');
      pCard.setAttribute('data-pilot-7step-result', 'true');
      pCard.style.border = pAllPassed ? '1px solid #B7DEC9' : '1px solid #F59E0B';
      pCard.style.background = '#FFFFFF';
      pCard.style.gap = '10px';

      const pHead = el(doc, 'div', '');
      pHead.style.display = 'flex';
      pHead.style.flexWrap = 'wrap';
      pHead.style.alignItems = 'center';
      pHead.style.justifyContent = 'space-between';
      pHead.style.gap = '8px';

      const pHeadLeft = el(doc, 'div', '');
      pHeadLeft.style.display = 'flex';
      pHeadLeft.style.flexWrap = 'wrap';
      pHeadLeft.style.alignItems = 'center';
      pHeadLeft.style.gap = '8px';

      const pTitle = el(
        doc,
        'strong',
        '',
        `Kết quả nghiệm thu TEST 7 bước cô lập (${pilot7StepResult.isolatedPrefix || 'pilot__2027-01'})`
      );
      const pScoreBadge = el(
        doc,
        'span',
        `ops-comm-status-pill ${pAllPassed ? 'is-mint' : 'is-amber'}`,
        pAllPassed ? `${pPassed}/${pTotal} bước ĐẠT` : `${pPassed}/${pTotal} bước đạt`
      );
      pScoreBadge.setAttribute('data-pilot-7step-badge', 'score');
      pHeadLeft.append(pTitle, pScoreBadge);

      const closeBtn = el(doc, 'button', 'ops-comm-btn is-sm', 'Đóng kết quả TEST');
      closeBtn.type = 'button';
      closeBtn.setAttribute('data-action', 'close-pilot-7step-result');
      closeBtn.addEventListener('click', () => {
        pilot7StepResult = null;
        render();
      });

      pHead.append(pHeadLeft, closeBtn);
      pCard.appendChild(pHead);

      if (pSteps.length > 0 || pilot7StepResult.ok) {
        const badgeRow = el(doc, 'div', '');
        badgeRow.setAttribute('data-pilot-7step-verifications', 'true');
        badgeRow.style.display = 'flex';
        badgeRow.style.flexWrap = 'wrap';
        badgeRow.style.gap = '6px';

        const liveBadge = el(
          doc,
          'span',
          `ops-comm-status-pill ${liveUntouched ? 'is-mint' : 'is-burgundy'}`,
          liveUntouched ? `0% chạm Live (${livePeriod})` : `Cảnh báo phạm vi Live (${livePeriod})`
        );
        liveBadge.setAttribute('data-pilot-7step-badge', 'live-untouched');

        const cleanBadge = el(
          doc,
          'span',
          `ops-comm-status-pill ${cleanupVerified ? 'is-mint' : 'is-amber'}`,
          cleanupVerified ? 'Đã dọn sạch / 0 bản ghi rác' : 'Cần kiểm tra dọn dữ liệu thử nghiệm'
        );
        cleanBadge.setAttribute('data-pilot-7step-badge', 'cleanup');

        const lockStateBadge = el(
          doc,
          'span',
          `ops-comm-status-pill ${liveEnabledState ? 'is-amber' : 'is-neutral'}`,
          liveEnabledState
            ? 'Khóa hoa hồng thật (Live): Đang bật Live 2027'
            : 'Khóa hoa hồng thật (Live): Đang khóa an toàn'
        );
        lockStateBadge.setAttribute('data-pilot-7step-badge', 'live-lock-state');

        badgeRow.append(liveBadge, cleanBadge, lockStateBadge);
        pCard.appendChild(badgeRow);

        const cleanNote = el(doc, 'div', 'ops-help', cleanupSummary);
        cleanNote.setAttribute('data-pilot-7step-cleanup-summary', 'true');
        pCard.appendChild(cleanNote);
      } else if (pilot7StepResult.error || pilot7StepResult.message) {
        const errBar = el(doc, 'div', 'ops-alert ops-alert-amber', String(pilot7StepResult.message || pilot7StepResult.error));
        pCard.appendChild(errBar);
      }

      if (pSteps.length > 0) {
        const stepList = el(doc, 'div', '');
        stepList.setAttribute('data-pilot-7step-list', 'true');
        stepList.style.display = 'flex';
        stepList.style.flexDirection = 'column';
        stepList.style.gap = '6px';

        for (const st of pSteps) {
          const row = el(doc, 'div', '');
          row.setAttribute('data-pilot-7step-item', String(st.step ?? ''));
          row.style.border = st.passed ? '1px solid #E2E7E4' : '1px solid #FCA5A5';
          row.style.background = st.passed ? '#FAFBF9' : '#FEF2F2';
          row.style.borderRadius = '10px';
          row.style.padding = '8px 10px';
          row.style.display = 'flex';
          row.style.flexDirection = 'column';
          row.style.gap = '3px';

          const topLine = el(doc, 'div', '');
          topLine.style.display = 'flex';
          topLine.style.alignItems = 'center';
          topLine.style.gap = '8px';
          topLine.style.flexWrap = 'wrap';

          const stPill = el(
            doc,
            'span',
            `ops-comm-status-pill ${st.passed ? 'is-mint' : 'is-burgundy'}`,
            st.passed ? 'ĐẠT' : 'LỖI'
          );
          const stTitle = el(doc, 'strong', '', `Bước ${st.step}: ${st.title || ''}`);
          topLine.append(stPill, stTitle);
          row.appendChild(topLine);

          if (st.detail) {
            const detEl = el(doc, 'div', 'ops-help', String(st.detail));
            detEl.setAttribute('data-pilot-7step-detail', String(st.step ?? ''));
            detEl.style.color = '#334155';
            row.appendChild(detEl);
          }
          stepList.appendChild(row);
        }
        pCard.appendChild(stepList);
      }
      sec.appendChild(pCard);
    }

    const amberWarn = el(
      doc,
      'div',
      'ops-comm-amber-bar',
      monthlyData.warningBanner || 'Duyệt đơn ≠ chốt hoa hồng ≠ đã chi. Không tự phát sinh phiếu chi.'
    );
    amberWarn.setAttribute('data-step-separation-warning', 'true');
    sec.appendChild(amberWarn);

    // Locked-Period Adjustments Section ([13.1])
    const adjustments = Array.isArray(monthlyData.adjustments) ? monthlyData.adjustments : [];
    const variances = Array.isArray(monthlyData.detectedVariances) ? monthlyData.detectedVariances : [];
    if (isLockedPeriod || adjustments.length > 0 || variances.length > 0) {
      const adjSec = el(doc, 'section', 'ops-card ops-form-stack');
      adjSec.setAttribute('data-adjustments-section', 'true');
      adjSec.append(
        el(doc, 'h2', 'ops-section-title', `Điều chỉnh chờ duyệt trên kỳ đã chốt (${adjustments.filter((a) => a.status === 'PENDING_APPROVAL').length})`),
        el(doc, 'p', 'ops-help', 'Kỳ hoa hồng đã chốt là bất biến — không sửa hồi tố. Phát sinh hủy/hoàn/thu muộn tạo dòng điều chỉnh chờ Kế toán tổng hợp / Founder duyệt.')
      );

      for (const v of variances) {
        const alreadyLogged = adjustments.some((a) => a.staffId === v.staffId && a.orderCode === v.orderCode && a.periodKey === v.periodKey);
        if (alreadyLogged) continue;
        const vCard = el(doc, 'div', 'ops-comm-adj-card');
        vCard.appendChild(el(doc, 'div', '', `Phát hiện chênh lệch mới · ${v.staffId} · ${v.orderCode}: Khóa ${formatVnd(v.lockedCommission)} -> Tính lại ${formatVnd(v.recomputedCommission)} (${formatVnd(v.deltaVnd)})`));
        if (canLockPeriod) {
          const logBtn = el(doc, 'button', 'ops-comm-btn is-sm', 'Ghi nhận điều chỉnh chờ duyệt');
          logBtn.type = 'button';
          logBtn.addEventListener('click', () => handleCreateAdjustmentFromVariance(v));
          vCard.appendChild(logBtn);
        }
        adjSec.appendChild(vCard);
      }

      for (const adj of adjustments) {
        const aCard = el(doc, 'div', 'ops-comm-adj-card');
        aCard.setAttribute('data-adjustment-id', String(adj.adjustmentId || adj.adjustmentDocId || ''));
        aCard.setAttribute('data-adjustment-status', String(adj.status || 'PENDING_APPROVAL'));
        const left = el(doc, 'div', '');
        left.append(
          el(doc, 'strong', '', `${adj.periodKey} · ${adj.staffName || adj.staffId}${adj.orderCode ? ` · ${adj.orderCode}` : ''}`),
          el(doc, 'div', 'ops-help', `Kỳ chốt: ${formatVnd(adj.lockedCommission)} · Tính lại: ${formatVnd(adj.recomputedCommission)} · Chênh lệch: ${formatVnd(adj.deltaVnd)} · ${adj.reason || ''}`)
        );
        const right = el(doc, 'div', 'ops-fin-inline-flex');
        right.style.gap = '6px';
        const pillCls = adj.status === 'APPROVED' ? 'is-mint' : (adj.status === 'REJECTED' ? 'is-neutral' : 'is-amber');
        right.appendChild(el(doc, 'span', `ops-comm-status-pill ${pillCls}`, adj.statusLabel || adj.status));
        if (adj.status === 'PENDING_APPROVAL' && (monthlyData.canReviewAdjustments || canLockPeriod)) {
          const appBtn = el(doc, 'button', 'ops-comm-btn is-forest is-sm', 'Duyệt điều chỉnh');
          appBtn.type = 'button';
          appBtn.setAttribute('data-action', 'approve-adjustment');
          appBtn.disabled = Boolean(busyAdjustmentId);
          appBtn.addEventListener('click', () => handleReviewAdjustment(adj, 'approve'));
          const rejBtn = el(doc, 'button', 'ops-comm-btn is-sm', 'Từ chối');
          rejBtn.type = 'button';
          rejBtn.setAttribute('data-action', 'reject-adjustment');
          rejBtn.disabled = Boolean(busyAdjustmentId);
          rejBtn.addEventListener('click', () => handleReviewAdjustment(adj, 'reject'));
          right.append(appBtn, rejBtn);
        }
        aCard.append(left, right);
        adjSec.appendChild(aCard);
      }
      sec.appendChild(adjSec);
    }

    return sec;
  }

  /* ==================== ORDER-LEVEL INDEPENDENT LOCK / APPROVAL RECONCILIATION ==================== */
  function buildOrderLevelReconciliationSection() {
    const wrap = el(doc, 'div', 'ops-form-stack');
    const cfg = ctx.bootstrap?.config || {};
    const finCfg = cfg.financeLiveConfig || {};
    const ruleConfigured = boardResponse?.ruleConfigured !== undefined
      ? Boolean(boardResponse.ruleConfigured)
      : (boardResponse?.commissionRuleConfigured !== undefined
        ? Boolean(boardResponse.commissionRuleConfigured)
        : Boolean(finCfg.commissionRuleConfigured));
    const canLockOrder = resolveCanLockOrder(actor, cfg, boardResponse);
    const canApproveCommission = resolveCanApproveCommission(actor, cfg, boardResponse);

    const carryForwardList = Array.isArray(boardResponse?.carryForwardAdjustments)
      ? boardResponse.carryForwardAdjustments
      : (Array.isArray(boardResponse?.commissionVarianceAlerts) ? boardResponse.commissionVarianceAlerts : []);
    if (carryForwardList.length > 0) {
      const cfWarn = el(doc, 'div', 'ops-alert ops-alert-amber');
      cfWarn.setAttribute('data-carry-forward-alert', 'true');
      cfWarn.appendChild(el(doc, 'strong', '', `Cảnh báo rà chênh lệch hoa hồng: Phát hiện ${carryForwardList.length} bút toán điều chỉnh chuyển kỳ từ kỳ kế toán đã chốt.`));
      wrap.appendChild(cfWarn);
    }

    const segBar = el(doc, 'div', 'ops-fin-seg-tabs');
    [
      { key: 'pending', label: 'Chờ duyệt' },
      { key: 'approved', label: 'Đã chốt' },
      { key: 'paid', label: 'Đã chi' }
    ].forEach((t) => {
      const b = el(doc, 'button', `ops-fin-seg-btn${activeOrderTab === t.key ? ' is-active' : ''}`, t.label);
      b.type = 'button';
      b.setAttribute('data-comm-tab', t.key);
      b.addEventListener('click', () => {
        activeOrderTab = t.key;
        orderPageState.resetVisibleLimit();
        render();
      });
      segBar.appendChild(b);
    });
    wrap.appendChild(segBar);

    const rawGroups = normalizeStaffGroups(boardResponse || {});
    const allVms = [];
    for (const grp of rawGroups) {
      for (const o of grp.orders) {
        const vm = computeOrderViewModel(o, ruleConfigured);
        if (!vm.salesName) vm.salesName = grp.salesName;
        if (!vm.branch) vm.branch = grp.branch;
        allVms.push(vm);
      }
    }

    const activeVms = allVms.filter((vm) => !vm.isCancelled);
    const cancelledExcludedCount = allVms.length - activeVms.length;
    const approvedUnpaidSum = activeVms
      .filter((vm) => vm.approvalStatus === 'approved' && vm.payoutStatus !== 'paid' && vm.salesCommissionAmount !== null)
      .reduce((s, vm) => s + vm.salesCommissionAmount, 0);
    const missingDataCount = activeVms.filter((vm) => vm.calcStatus === 'missing_data' || vm.baseProfit === null).length;

    const kpi2 = el(doc, 'div', 'ops-fin-m-kpi-2');
    const k1 = el(doc, 'div', 'ops-fin-m-kpi-card');
    k1.setAttribute('data-comm-summary-approved-unpaid', String(approvedUnpaidSum));
    k1.append(
      el(doc, 'div', 'ops-fin-m-kpi-lbl', 'ĐÃ CHỐT, CHƯA CHI'),
      el(doc, 'div', 'ops-fin-m-kpi-val', ruleConfigured ? formatVnd(approvedUnpaidSum) : 'Chờ công thức')
    );
    const k2 = el(doc, 'div', 'ops-fin-m-kpi-card');
    k2.append(
      el(doc, 'div', 'ops-fin-m-kpi-lbl', 'CHỜ TÍNH SỐ TIỀN'),
      el(doc, 'div', 'ops-fin-m-kpi-val is-terracotta', `${missingDataCount} đơn`)
    );
    kpi2.append(k1, k2);
    wrap.appendChild(kpi2);

    if (cancelledExcludedCount > 0) {
      const cancelExclNote = el(
        doc,
        'div',
        'ops-alert ops-alert-amber',
        `Đã loại trừ ${cancelledExcludedCount} đơn ĐÃ HỦY khỏi tổng hoa hồng chi trả (đơn hủy một phần chỉ tính trên phần dịch vụ còn hiệu lực).`
      );
      cancelExclNote.setAttribute('data-cancelled-excluded-note', String(cancelledExcludedCount));
      wrap.appendChild(cancelExclNote);
    }

    const searchRow = el(doc, 'div', 'ops-fin-search-row');
    const searchBox = el(doc, 'div', 'ops-fin-search-wrap');
    searchBox.appendChild(createCommSvgIcon(doc, 'search'));
    const iQuery = doc.createElement('input');
    iQuery.type = 'search';
    iQuery.className = 'ops-fin-search-input';
    iQuery.placeholder = 'Tìm Sales, mã đơn, văn phòng...';
    iQuery.value = filters.query;
    iQuery.addEventListener('input', () => {
      filters.query = iQuery.value;
      orderPageState.resetVisibleLimit();
      render();
    });
    searchBox.appendChild(iQuery);

    const filtBtn = el(doc, 'button', `ops-fin-filter-btn${filterOpen ? ' is-active' : ''}`);
    filtBtn.type = 'button';
    filtBtn.append(createCommSvgIcon(doc, 'filter'), el(doc, 'span', '', 'Bộ lọc'));
    filtBtn.addEventListener('click', () => {
      filterOpen = !filterOpen;
      render();
    });
    searchRow.append(searchBox, filtBtn);
    wrap.appendChild(searchRow);

    if (filterOpen) {
      const filterCard = el(doc, 'section', 'ops-card ops-fin-filter-grid');
      const fLock = el(doc, 'label', 'ops-field');
      fLock.appendChild(el(doc, 'span', 'ops-label', 'Trạng thái khóa đơn'));
      const sLock = doc.createElement('select');
      sLock.className = 'ops-select';
      [
        { v: 'all', t: 'Tất cả đơn' },
        { v: 'locked', t: 'Đã khóa' },
        { v: 'unlocked', t: 'Đang mở' },
        { v: 'blocked', t: 'Thiếu NET / cảnh báo' }
      ].forEach((opt) => {
        const o = doc.createElement('option');
        o.value = opt.v;
        o.textContent = opt.t;
        if (filters.lockFilter === opt.v) o.selected = true;
        sLock.appendChild(o);
      });
      sLock.addEventListener('change', () => { filters.lockFilter = sLock.value; orderPageState.resetVisibleLimit(); render(); });
      fLock.appendChild(sLock);
      filterCard.appendChild(fLock);
      wrap.appendChild(filterCard);
    }

    const qLower = filters.query.trim().toLowerCase();
    const seenComm = new Set();
    const visibleVms = activeVms.filter((vm) => {
      const dedupeKey = String(vm.orderCode || vm.commissionId || '').trim().toUpperCase();
      if (dedupeKey) {
        if (seenComm.has(dedupeKey)) return false;
        seenComm.add(dedupeKey);
      }
      if (activeOrderTab === 'pending' && (vm.approvalStatus === 'approved' || vm.payoutStatus === 'paid')) return false;
      if (activeOrderTab === 'approved' && (vm.approvalStatus !== 'approved' || vm.payoutStatus === 'paid')) return false;
      if (activeOrderTab === 'paid' && vm.payoutStatus !== 'paid') return false;
      if (filters.lockFilter === 'locked' && !vm.isLocked) return false;
      if (filters.lockFilter === 'unlocked' && vm.isLocked) return false;
      if (filters.lockFilter === 'blocked' && vm.blockers.length === 0 && vm.baseProfit !== null) return false;
      if (qLower) {
        const hay = `${vm.orderCode} ${vm.salesName} ${vm.salesEmail} ${vm.branch} ${vm.guestRepName}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });

    const sliced = orderPageState.slice(visibleVms);
    wrap.appendChild(el(doc, 'div', 'ops-fin-m1-sec-label', 'ĐỐI SOÁT HOA HỒNG THEO ĐƠN'));
    wrap.appendChild(renderOpsPageSizeBar({
      doc,
      totalCount: sliced.totalCount,
      shownCount: sliced.shownCount,
      unitLabel: 'đơn hoa hồng',
      pageSize: sliced.pageSize,
      extraClass: 'ops-fin-page-size-bar',
      onPageSizeChange: (nextSize) => {
        orderPageState.setPageSize(nextSize);
        render();
      }
    }));

    if (!visibleVms.length) {
      wrap.appendChild(el(doc, 'div', 'ops-card ops-fin-empty', 'Không có đơn hàng nào khớp trạng thái hoa hồng hiện tại.'));
    } else {
      const cardsWrap = el(doc, 'div', 'ops-form-stack');
      for (const vm of sliced.items) {
        const isMissing = vm.baseProfit === null || vm.calcStatus === 'missing_data';
        const card = el(doc, 'article', `ops-fin-m-card${vm.isPartiallyCancelled ? ' tt-ops-card-cancelled' : ''}`);
        card.setAttribute('data-order-code', vm.orderCode);
        card.setAttribute('data-order-locked', vm.isLocked ? 'true' : 'false');
        card.setAttribute('data-commission-status', vm.approvalStatus);
        card.setAttribute('data-lock-comm-combo', vm.comboCode);
        if (vm.isPartiallyCancelled) card.style.borderLeft = '3px solid #9f1239';

        const top = el(doc, 'div', 'ops-fin-m-card-top');
        const topTags = el(doc, 'div', 'ops-fin-inline-flex');
        let badgeTxt = 'CHỜ DUYỆT';
        let badgeCls = 'is-peach';
        if (vm.payoutStatus === 'paid') {
          badgeTxt = 'ĐÃ CHI';
          badgeCls = 'is-mint';
        } else if (vm.approvalStatus === 'approved') {
          badgeTxt = isMissing ? 'CHỜ TÍNH SỐ TIỀN' : 'ĐÃ CHỐT';
          badgeCls = isMissing ? 'is-peach' : 'is-mint';
        } else if (vm.approvalStatus === 'rejected') {
          badgeTxt = 'KHÔNG DUYỆT';
          badgeCls = 'is-peach';
        }
        topTags.appendChild(el(doc, 'span', `ops-fin-pill-tag ${badgeCls}`, badgeTxt));
        if (vm.isPartiallyCancelled) {
          const partBadge = el(doc, 'span', 'ops-fin-pill-tag', 'HỦY MỘT PHẦN');
          partBadge.setAttribute('data-cancel-badge', 'partially_cancelled');
          partBadge.style.background = '#FFE4E6';
          partBadge.style.color = '#9F1239';
          topTags.appendChild(partBadge);
        }
        top.appendChild(topTags);

        if (vm.salesCommissionAmount !== null && Number.isFinite(vm.salesCommissionAmount)) {
          top.appendChild(el(doc, 'strong', 'ops-fin-m-amount', formatVnd(vm.salesCommissionAmount)));
        } else if (vm.baseProfit !== null && Number.isFinite(vm.baseProfit)) {
          top.appendChild(el(doc, 'span', 'ops-help', `LN nền: ${formatVnd(vm.baseProfit)}`));
        } else {
          top.appendChild(el(doc, 'span', 'ops-help', 'Chờ NET'));
        }
        card.appendChild(top);

        const codeBtn = el(doc, 'button', 'ops-fin-m-code-btn', vm.orderCode || '—');
        codeBtn.type = 'button';
        codeBtn.addEventListener('click', () => ctx.onOpenOrderDetail?.(vm.orderCode));
        card.appendChild(codeBtn);

        card.appendChild(el(doc, 'div', 'ops-fin-m-meta', [`NVPT: ${vm.salesName || vm.salesEmail || '—'}`, vm.branch].filter(Boolean).join(' \u00b7 ')));

        if (vm.warnings.length > 0 && vm.approvalStatus !== 'approved') {
          const warnWrap = el(doc, 'div', 'ops-comm-blockers');
          for (const wCode of vm.warnings) {
            warnWrap.appendChild(el(doc, 'div', 'ops-comm-blocker-item', `Cảnh báo (${wCode}): ${describeBlocker(wCode)}`));
          }
          card.appendChild(warnWrap);
        }

        const ctrlCols = el(doc, 'div', 'ops-comm-independent-cols');
        ctrlCols.setAttribute('data-independent-controls', 'true');
        ctrlCols.style.display = 'grid';
        ctrlCols.style.gridTemplateColumns = 'repeat(2, minmax(0, 1fr))';
        ctrlCols.style.gap = '10px';
        ctrlCols.style.marginTop = '10px';
        ctrlCols.style.padding = '8px 10px';
        ctrlCols.style.borderRadius = '10px';
        ctrlCols.style.background = '#FAF8F5';
        ctrlCols.style.border = '1px solid #EAE2E5';

        const lockCol = el(doc, 'div', 'ops-comm-col-lock');
        lockCol.setAttribute('data-control-col', 'order-lock');
        lockCol.style.display = 'flex';
        lockCol.style.flexDirection = 'column';
        lockCol.style.gap = '6px';
        lockCol.appendChild(el(doc, 'span', 'ops-label', 'Khóa đơn'));

        const lockStateRow = el(doc, 'div', 'ops-fin-inline-flex');
        lockStateRow.style.alignItems = 'center';
        lockStateRow.style.gap = '6px';
        if (vm.isLocked) {
          const lockInd = el(doc, 'span', 'ops-comm-lock-indicator');
          lockInd.setAttribute('data-order-locked', 'true');
          lockInd.style.display = 'inline-flex';
          lockInd.style.alignItems = 'center';
          lockInd.style.gap = '4px';
          lockInd.style.color = '#9F1239';
          lockInd.style.fontWeight = '700';
          lockInd.style.fontSize = '12.5px';
          lockInd.append(createCommSvgIcon(doc, 'lock'), el(doc, 'span', '', 'Đã khóa'));
          lockStateRow.appendChild(lockInd);
        } else {
          const openTxt = el(doc, 'span', 'ops-help', 'Đang mở');
          openTxt.setAttribute('data-order-locked', 'false');
          lockStateRow.appendChild(openTxt);
        }
        if (canLockOrder) {
          if (vm.isLocked) {
            const unlockBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Mở khóa đơn');
            unlockBtn.type = 'button';
            unlockBtn.setAttribute('data-action', 'unlock-order');
            unlockBtn.disabled = busyOrderCode === vm.orderCode;
            unlockBtn.addEventListener('click', () => openUnlockModal(vm));
            lockStateRow.appendChild(unlockBtn);
          } else {
            const lockBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Khóa đơn');
            lockBtn.type = 'button';
            lockBtn.setAttribute('data-action', 'lock-order');
            lockBtn.disabled = busyOrderCode === vm.orderCode;
            lockBtn.addEventListener('click', () => handleLockOrder(vm));
            lockStateRow.appendChild(lockBtn);
          }
        }
        lockCol.appendChild(lockStateRow);

        const commCol = el(doc, 'div', 'ops-comm-col-approval');
        commCol.setAttribute('data-control-col', 'commission-approval');
        commCol.style.display = 'flex';
        commCol.style.flexDirection = 'column';
        commCol.style.gap = '6px';
        commCol.appendChild(el(doc, 'span', 'ops-label', 'Duyệt hoa hồng'));

        const commStateRow = el(doc, 'div', 'ops-fin-inline-flex');
        commStateRow.style.alignItems = 'center';
        commStateRow.style.gap = '6px';
        const commStateLabel = vm.approvalStatus === 'approved' ? 'Đã duyệt' : (vm.approvalStatus === 'rejected' ? 'Không duyệt' : 'Chờ duyệt');
        const commStateEl = el(doc, 'span', 'ops-help', commStateLabel);
        commStateEl.setAttribute('data-comm-approval-state', vm.approvalStatus);
        commStateRow.appendChild(commStateEl);

        if (canApproveCommission) {
          const approveBtn = el(doc, 'button', `tt-ol-comm-btn is-approve${vm.approvalStatus === 'approved' ? ' is-active' : ''}`);
          approveBtn.type = 'button';
          approveBtn.setAttribute('data-action', 'approve-commission');
          approveBtn.disabled = busyOrderCode === vm.orderCode;
          approveBtn.append(createCommSvgIcon(doc, 'check'), doc.createTextNode(busyOrderCode === vm.orderCode ? '...' : 'Duyệt'));
          approveBtn.addEventListener('click', () => handleCommissionDecision(vm, 'approved'));

          const rejectBtn = el(doc, 'button', `tt-ol-comm-btn is-reject${vm.approvalStatus === 'rejected' ? ' is-active' : ''}`);
          rejectBtn.type = 'button';
          rejectBtn.setAttribute('data-action', 'reject-commission');
          rejectBtn.disabled = busyOrderCode === vm.orderCode;
          rejectBtn.append(createCommSvgIcon(doc, 'x'), doc.createTextNode('K.duyệt'));
          rejectBtn.addEventListener('click', () => handleCommissionDecision(vm, 'rejected'));

          commStateRow.append(approveBtn, rejectBtn);
        }
        commCol.appendChild(commStateRow);
        ctrlCols.append(lockCol, commCol);
        card.appendChild(ctrlCols);

        if (vm.unlockHistory.length > 0) {
          const histDetails = el(doc, 'details', 'ops-comm-history');
          histDetails.appendChild(el(doc, 'summary', '', `Lịch sử mở khóa (${vm.unlockHistory.length})`));
          const ul = el(doc, 'ul', 'ops-comm-history-list');
          for (const h of vm.unlockHistory) {
            ul.appendChild(el(doc, 'li', '', `${formatDateTimeVi(h.unlockedAt || h.at)} · ${h.unlockedBy || h.by || 'Kế toán'}: ${h.reason || '—'}`));
          }
          histDetails.appendChild(ul);
          card.appendChild(histDetails);
        }
        cardsWrap.appendChild(card);
      }
      wrap.appendChild(cardsWrap);

      if (sliced.isProgressiveAll && sliced.hasMore) {
        const moreBtn = renderOpsLoadMoreButton({
          doc,
          remainingCount: sliced.remainingCount,
          batchSize: 100,
          unitLabel: 'đơn hoa hồng',
          onLoadMore: () => {
            orderPageState.loadMore();
            render();
          }
        });
        if (moreBtn) wrap.appendChild(moreBtn);
      }
    }

    return wrap;
  }

  /* ==================== TAB 3: THIẾT LẬP (Founder ONLY — 4 compact sub-pills) ==================== */
  function buildSetupTargetsSubpanel(monthlyData) {
    const wrap = el(doc, 'div', 'ops-form-stack');
    wrap.setAttribute('data-setup-panel', 'targets');

    const kpiPayload = normalizeKpiBoardPayload(kpiResponse, monthlyData);
    const salesKpiRows = kpiPayload.salesKpiRows;
    const managerKpiRows = kpiPayload.managerKpiRows;
    const excludedConflictStaff = kpiPayload.excludedConflictStaff;
    const pendingWritebackRows = kpiPayload.pendingWritebackRows;

    // Filter bar (M03-04)
    const fRow = el(doc, 'div', 'ops-comm-filter-strip');
    const iMonth = doc.createElement('input');
    iMonth.type = 'month';
    iMonth.className = 'ops-input';
    iMonth.value = filters.month;
    iMonth.setAttribute('data-setup-kpi-month', 'true');
    iMonth.addEventListener('change', () => {
      setSelectedMonth(iMonth.value);
    });
    const sBranch = doc.createElement('select');
    sBranch.className = 'ops-select';
    for (const opt of BRANCH_FILTER_OPTIONS) {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if (filters.branch === opt.value) o.selected = true;
      sBranch.appendChild(o);
    }
    sBranch.addEventListener('change', () => {
      filters.branch = sBranch.value;
      loadBoard();
    });
    const iSearch = doc.createElement('input');
    iSearch.type = 'search';
    iSearch.className = 'ops-input ops-comm-filter-search';
    iSearch.placeholder = 'Tìm nhân viên...';
    iSearch.value = filters.kpiQuery;
    iSearch.addEventListener('input', () => {
      filters.kpiQuery = iSearch.value;
      render();
    });
    fRow.append(iMonth, sBranch, iSearch);
    wrap.appendChild(fRow);

    const isHistLocked = isHistoricalKpiMonthLocked(filters.month);
    const q = filters.kpiQuery.trim().toLowerCase();
    // Dynamic 4-gate API list (ZERO hardcoded staff ID exclusions!)
    const shownSales = salesKpiRows.filter((r) => (
      !q || `${r.staffName} ${r.staffId} ${r.branchLabel} ${r.branchCode}`.toLowerCase().includes(q)
    ));
    const shownManagers = managerKpiRows.filter((r) => (
      !q || `${r.staffName} ${r.staffId} ${r.branchLabel} ${r.branchCode}`.toLowerCase().includes(q)
    ));

    if (isHistLocked) {
      const lockNotice = el(
        doc,
        'div',
        'ops-alert ops-alert-amber',
        'Kỳ lịch sử 12/2026 đã khóa — chỉ xem, không chỉnh sửa dữ liệu lịch sử.'
      );
      lockNotice.setAttribute('data-kpi-history-locked', '2026-12');
      wrap.appendChild(lockNotice);
    }

    const wbBanner = buildPendingWritebackBanner(pendingWritebackRows);
    if (wbBanner) wrap.appendChild(wbBanner);
    const conflictWarn = buildExcludedConflictStaffWarning(excludedConflictStaff);
    if (conflictWarn) wrap.appendChild(conflictWarn);

    const metaRow = el(doc, 'div', 'ops-comm-meta-bar');
    const countLabel = el(doc, 'strong', '', `${shownSales.length} nhân viên áp KPI`);
    countLabel.setAttribute('data-kpi-sales-count', String(shownSales.length));
    metaRow.append(
      countLabel,
      el(doc, 'span', 'ops-help', 'Đơn vị nhập: triệu đồng (trđ) · Để trống = Chưa giao KPI (không gán 0)')
    );
    wrap.appendChild(metaRow);

    const card = el(doc, 'div', 'ops-comm-breakdown-card');
    card.setAttribute('data-kpi-sales-targets-card', 'true');
    const hdr = el(doc, 'div', 'ops-comm-breakdown-row');
    hdr.append(el(doc, 'span', 'ops-comm-kpi-label', 'Nhân viên Sales áp KPI / VP'), el(doc, 'span', 'ops-comm-kpi-label', 'Chỉ tiêu (trđ)'));
    card.appendChild(hdr);

    function renderTargetEditorRow(r, { totalContainerCard = null, totalRowList = null } = {}) {
      const dk = r.compositeKey || buildKpiDraftKey(r.staffId, r.branchCode);
      const pKey = buildPeriodKpiDraftKey(filters.month, dk);
      const curStr = kpiTargetDrafts[pKey] !== undefined
        ? kpiTargetDrafts[pKey]
        : (r.kpiTargetVnd !== null && r.kpiTargetVnd !== undefined
          ? String(Math.round((r.kpiTargetVnd / 1_000_000) * 100) / 100)
          : '');
      const parsed = Number(String(curStr).replace(',', '.'));
      const hasVal = Boolean(String(curStr).trim() && Number.isFinite(parsed) && parsed > 0);

      const rowEl = el(doc, 'div', 'ops-comm-breakdown-row');
      rowEl.style.alignItems = 'center';
      rowEl.setAttribute('data-kpi-target-row', r.staffId);
      rowEl.setAttribute('data-kpi-composite-key', dk);
      rowEl.setAttribute('data-kpi-period-draft-key', pKey);
      if (!hasVal) rowEl.setAttribute('data-kpi-unassigned', 'true');

      const lWrap = el(doc, 'div', '');
      lWrap.append(
        el(doc, 'span', 'ops-comm-staff-name', `${r.staffName} (${r.staffId})`),
        el(doc, 'span', 'ops-comm-staff-branch', r.branchLabel || r.branchCode || '—')
      );
      if (r.sheetSyncState === 'pending_writeback' || kpiPendingWritebackKeys.includes(dk)) {
        const sTag = el(doc, 'span', 'ops-comm-sync-pill is-pending', 'Chờ đồng bộ Sheet');
        sTag.setAttribute('data-kpi-sync-state', 'pending_writeback');
        lWrap.appendChild(sTag);
      }

      const rWrap = el(doc, 'div', 'ops-comm-target-ctrl');
      const statusBadge = el(doc, 'span', 'ops-comm-unassigned-pill', 'Chưa giao KPI');
      statusBadge.setAttribute('data-kpi-unassigned-label', 'true');
      statusBadge.style.display = hasVal ? 'none' : 'inline-flex';
      rWrap.appendChild(statusBadge);

      const inp = doc.createElement('input');
      inp.type = 'number';
      inp.step = '0.5';
      inp.min = '0';
      inp.className = 'ops-comm-kpi-input';
      inp.value = curStr;
      inp.placeholder = 'Chưa giao KPI';
      inp.setAttribute('data-kpi-target-input', r.staffId);
      inp.setAttribute('data-kpi-composite-key', dk);
      inp.setAttribute('data-kpi-period-draft-key', pKey);
      inp.setAttribute('aria-label', `Chỉ tiêu KPI (trđ) cho ${r.staffName}`);
      inp.disabled = !canEditKpiTargets || isHistLocked;

      const clearBtn = el(doc, 'button', 'ops-comm-link-cta', 'Xóa trắng');
      clearBtn.type = 'button';
      clearBtn.setAttribute('data-action', 'clear-kpi-target');
      clearBtn.setAttribute('data-staff-id', r.staffId);
      clearBtn.setAttribute('data-kpi-composite-key', dk);
      clearBtn.disabled = !canEditKpiTargets || isHistLocked;
      clearBtn.style.display = hasVal && canEditKpiTargets && !isHistLocked ? '' : 'none';

      const updateRowAndTotals = () => {
        const valTrim = String(inp.value || '').trim();
        const numV = Number(valTrim.replace(',', '.'));
        const nowHasVal = Boolean(valTrim && Number.isFinite(numV) && numV > 0);
        kpiTargetDrafts[pKey] = inp.value;
        kpiUserEditedKeys.add(pKey);
        if (!nowHasVal) {
          kpiClearedKeys.add(pKey);
          rowEl.setAttribute('data-kpi-unassigned', 'true');
        } else {
          kpiClearedKeys.delete(pKey);
          rowEl.removeAttribute('data-kpi-unassigned');
        }
        statusBadge.style.display = nowHasVal ? 'none' : 'inline-flex';
        clearBtn.style.display = nowHasVal && canEditKpiTargets && !isHistLocked ? '' : 'none';
        if (totalContainerCard && Array.isArray(totalRowList)) {
          const totalEl = totalContainerCard.querySelector('[data-kpi-targets-total="true"]');
          if (totalEl) {
            let sum = 0;
            for (const rowItem of totalRowList) {
              const rKey = rowItem.compositeKey || buildKpiDraftKey(rowItem.staffId, rowItem.branchCode);
              const rPKey = buildPeriodKpiDraftKey(filters.month, rKey);
              const v = Number(String(kpiTargetDrafts[rPKey] ?? '').replace(',', '.'));
              if (Number.isFinite(v) && v > 0) sum += v;
            }
            totalEl.textContent = sum > 0
              ? `${String(Math.round(sum * 100) / 100).replace('.', ',')} trđ`
              : 'Chưa giao KPI';
          }
        }
      };

      inp.addEventListener('input', updateRowAndTotals);
      clearBtn.addEventListener('click', () => {
        inp.value = '';
        updateRowAndTotals();
      });

      rWrap.append(inp, clearBtn);
      rowEl.append(lWrap, rWrap);
      return { rowEl, parsedMillion: hasVal ? parsed : 0 };
    }

    let totalMillion = 0;
    if (!shownSales.length) {
      card.appendChild(el(doc, 'div', 'ops-fin-empty', 'Chưa có danh sách nhân sự áp KPI cho kỳ này.'));
    } else {
      for (const r of shownSales) {
        const { rowEl, parsedMillion } = renderTargetEditorRow(r, {
          totalContainerCard: card,
          totalRowList: shownSales
        });
        totalMillion += parsedMillion;
        card.appendChild(rowEl);
      }
    }

    const totalRow = el(doc, 'div', 'ops-comm-breakdown-row is-total');
    totalRow.style.color = '#113B2B';
    const totalValEl = el(doc, 'strong', '', totalMillion > 0 ? `${String(Math.round(totalMillion * 100) / 100).replace('.', ',')} trđ` : 'Chưa giao KPI');
    totalValEl.setAttribute('data-kpi-targets-total', 'true');
    totalRow.append(el(doc, 'span', '', 'Tổng chỉ tiêu Sales'), totalValEl);
    card.appendChild(totalRow);
    wrap.appendChild(card);

    // Independent Manager / Sales Manager block (separated from Sales KPI group & total, 0 auto-fill 0)
    if (shownManagers.length > 0) {
      const mgrCard = el(doc, 'section', 'ops-comm-manager-card');
      mgrCard.setAttribute('data-kpi-setup-manager-section', 'true');
      const mHdr = el(doc, 'div', 'ops-comm-meta-bar');
      mHdr.append(
        el(doc, 'strong', '', `Nhóm Quản lý / Sales Manager (${shownManagers.length} nhân sự)`),
        el(doc, 'span', 'ops-help', 'Tách riêng khỏi nhóm KPI Sales · Để trống = Chưa giao KPI (không tự điền 0).')
      );
      mgrCard.appendChild(mHdr);
      for (const mr of shownManagers) {
        const { rowEl } = renderTargetEditorRow(mr);
        rowEl.setAttribute('data-kpi-manager-row', mr.staffId);
        mgrCard.appendChild(rowEl);
      }
      wrap.appendChild(mgrCard);
    }

    // M03-04 action buttons: Sao chép kỳ cũ | Lưu chỉ tiêu
    const btnRow = el(doc, 'div', 'ops-comm-two-col');
    const copyBtn = el(doc, 'button', 'ops-comm-btn', 'Sao chép kỳ cũ');
    copyBtn.type = 'button';
    copyBtn.setAttribute('data-action', 'copy-prev-kpi-targets');
    copyBtn.disabled = !canEditKpiTargets || isHistLocked;
    copyBtn.addEventListener('click', () => handleCopyPreviousKpiTargets());

    const saveBtn = el(doc, 'button', 'ops-comm-btn is-burgundy', savingKpiTargets ? 'Đang lưu...' : 'Lưu chỉ tiêu');
    saveBtn.type = 'button';
    saveBtn.setAttribute('data-action', 'save-kpi-targets');
    saveBtn.disabled = !canEditKpiTargets || isHistLocked || savingKpiTargets;
    saveBtn.addEventListener('click', () => handleSaveKpiTargets());
    btnRow.append(copyBtn, saveBtn);
    wrap.appendChild(btnRow);

    // Cashflow 2026-2027 Sheet Source Status + Fail-Closed Technical Dry-Run (Founder / IT Technical Admin ONLY)
    if (canSeeTechnicalBlocks) {
      const syncBox = el(doc, 'section', 'ops-comm-sheet-box');
      syncBox.setAttribute('data-kpi-sheet-sync-box', 'true');
      syncBox.setAttribute('data-comm-tech-section', 'true');
      const syncTop = el(doc, 'div', 'ops-comm-hero');
      const syncLeft = el(doc, 'div', '');
      syncLeft.append(
        el(doc, 'strong', '', 'Khu kỹ thuật · Nguồn File Dòng tiền 2026-2027 (gid=2026102601)'),
        el(doc, 'div', 'ops-help', 'Từ 12/2026 đọc chỉ tiêu KPI từ File Dòng tiền 2026-2027 (hàng 68 cột E; kỳ 2026-12 dùng mã NV chuẩn cột ẩn AY, từ 01/2027 dùng cột C; bảo toàn 100% kỳ <= 11/2026 & bản sửa tay của Founder). Ghi ngược sang tab riêng _WEB_KPI_SYNC_2027 mặc định khóa Dry-Run.')
      );
      const syncBtn = el(doc, 'button', 'ops-comm-btn is-forest is-sm', dryRunningSheetSync ? 'Đang chạy Dry-Run...' : 'Dry-Run đồng bộ _WEB_KPI_SYNC_2027');
      syncBtn.type = 'button';
      syncBtn.setAttribute('data-action', 'dry-run-kpi-sheet-sync');
      syncBtn.disabled = dryRunningSheetSync;
      syncBtn.addEventListener('click', () => handleDryRunKpiSheetSync());
      syncTop.append(syncLeft, syncBtn);
      syncBox.appendChild(syncTop);

      if (dryRunSheetSyncResult) {
        const totalPrepared = dryRunSheetSyncResult.rowCount ?? dryRunSheetSyncResult.plan?.rowCount ?? 0;
        const newCount = dryRunSheetSyncResult.newRowCount ?? (Array.isArray(dryRunSheetSyncResult.newRows) ? dryRunSheetSyncResult.newRows.length : totalPrepared);
        const dedupedCount = Number(
          dryRunSheetSyncResult.dedupedCount
          ?? (Array.isArray(dryRunSheetSyncResult.skippedDuplicateKeys) ? dryRunSheetSyncResult.skippedDuplicateKeys.length : 0)
        ) || 0;
        const keyCount = Array.isArray(dryRunSheetSyncResult.idempotencyKeys) ? dryRunSheetSyncResult.idempotencyKeys.length : 0;
        const writeModeText = (dryRunSheetSyncResult.canWrite === true && dryRunSheetSyncResult.writeEnabled === true)
          ? 'Đã mở ghi'
          : 'Fail-Closed Dry-Run (0 ghi Sheet)';
        const rBox = el(
          doc,
          'div',
          dryRunSheetSyncResult.ok ? 'ops-comm-preview-bar' : 'ops-alert ops-alert-red',
          dryRunSheetSyncResult.ok
            ? `Dry-Run _WEB_KPI_SYNC_2027: ${totalPrepared} dòng chuẩn bị (${newCount} mới · Chống trùng idempotencyKey: ${keyCount} khóa / bỏ qua ${dedupedCount} trùng) · Chế độ: ${writeModeText}`
            : dryRunSheetSyncResult.error
        );
        rBox.setAttribute('data-dry-run-sheet-result', 'true');
        rBox.setAttribute('data-dry-run-deduped-count', String(dedupedCount));
        rBox.setAttribute('data-dry-run-idempotency-count', String(keyCount));
        syncBox.appendChild(rBox);
      }
      wrap.appendChild(syncBox);
    }

    return wrap;
  }

  function buildSetupPolicySubpanel(monthlyData) {
    const wrap = el(doc, 'div', 'ops-form-stack');
    wrap.setAttribute('data-panel', 'commission-policy-config');
    wrap.setAttribute('data-comm-screen', 'policy_config');
    wrap.setAttribute('data-setup-panel', 'policy');

    if (policiesLoading) {
      wrap.appendChild(el(doc, 'div', 'ops-loading-box', 'Đang tải cấu hình Quy chế hoa hồng...'));
      return wrap;
    }

    // Header bar with Lịch sử thay đổi, Xem thử kết quả & Migrate private store
    const topActions = el(doc, 'div', 'ops-comm-hero-actions');
    const histBtn = el(doc, 'button', 'ops-comm-btn is-sm', 'Lịch sử thay đổi');
    histBtn.type = 'button';
    histBtn.setAttribute('data-action', 'toggle-policy-history');
    histBtn.addEventListener('click', () => {
      policyHistoryOpen = !policyHistoryOpen;
      render();
    });

    const prevBtn = el(doc, 'button', 'ops-comm-btn is-burgundy is-sm', previewingPolicy ? 'Đang tính thử...' : 'Xem thử kết quả');
    prevBtn.type = 'button';
    prevBtn.setAttribute('data-action', 'preview-commission-policy');
    prevBtn.disabled = previewingPolicy;
    prevBtn.addEventListener('click', () => handlePreviewPolicy());

    const migBtn = el(doc, 'button', 'ops-comm-btn is-sm', migratingPrivate ? 'Đang di trú...' : 'Đồng bộ kho quy chế riêng tư');
    migBtn.type = 'button';
    migBtn.setAttribute('data-action', 'migrate-policies-private');
    migBtn.disabled = !canEditPolicies || migratingPrivate;
    migBtn.addEventListener('click', () => handleMigratePoliciesToPrivate());

    const sheetSyncBtn = el(doc, 'button', 'ops-comm-btn is-forest is-sm', syncingPoliciesSheet ? 'Đang đồng bộ Sheet...' : 'Đồng bộ công thức từ Sheet');
    sheetSyncBtn.type = 'button';
    sheetSyncBtn.setAttribute('data-action', 'sync-commission-policies-2027');
    sheetSyncBtn.disabled = !canEditPolicies || syncingPoliciesSheet;
    sheetSyncBtn.addEventListener('click', () => handleSyncCommissionPolicies2027());

    topActions.append(histBtn, prevBtn, sheetSyncBtn, migBtn);
    wrap.appendChild(topActions);

    if (syncPoliciesSheetResult) {
      const retWarns = Array.isArray(syncPoliciesSheetResult.retentionWarnings) ? syncPoliciesSheetResult.retentionWarnings : [];
      const syncMsg = syncPoliciesSheetResult.ok
        ? `Đồng bộ THONG_SO_HOA_HONG_2027: ${syncPoliciesSheetResult.committedCount ?? 0} quy chế (${syncPoliciesSheetResult.validCount ?? 0} hợp lệ · ${syncPoliciesSheetResult.pendingFormulaCount ?? 0} Chờ công thức${retWarns.length > 0 ? ` · ${retWarns.length} cảnh báo giữ nguyên giữ lại 5%` : ''}).`
        : `Đồng bộ THONG_SO_HOA_HONG_2027 thất bại: ${syncPoliciesSheetResult.errorCode || syncPoliciesSheetResult.error || 'Lỗi đọc Sheet'}.`;
      const sBar = el(doc, 'div', syncPoliciesSheetResult.ok ? 'ops-comm-preview-bar' : 'ops-alert ops-alert-amber', syncMsg);
      sBar.setAttribute('data-sync-commission-sheet-result', 'true');
      wrap.appendChild(sBar);
    }

    if (migratePrivateResult) {
      wrap.appendChild(el(doc, 'div', 'ops-comm-preview-bar', `Kho quy chế riêng tư ops_commission_policies_private đã đồng bộ (${migratePrivateResult.migratedCount ?? 0} bản ghi).`));
    }

    const layout = el(doc, 'div', 'ops-comm-policy-grid');
    const sidebar = el(doc, 'aside', 'ops-comm-policy-sidebar');
    sidebar.setAttribute('data-policy-staff-sidebar', 'true');
    sidebar.appendChild(el(doc, 'h2', 'ops-section-title', 'Danh sách nhân viên'));

    const sInput = doc.createElement('input');
    sInput.type = 'search';
    sInput.className = 'ops-input';
    sInput.placeholder = 'Tìm tên, mã NV hoặc VP';
    sInput.value = policySidebarSearch;
    sInput.addEventListener('input', () => {
      policySidebarSearch = sInput.value;
      render();
    });

    const bSel = doc.createElement('select');
    bSel.className = 'ops-select';
    for (const opt of BRANCH_FILTER_OPTIONS) {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if (policySidebarBranch === opt.value) o.selected = true;
      bSel.appendChild(o);
    }
    bSel.addEventListener('change', () => {
      policySidebarBranch = bSel.value;
      render();
    });
    sidebar.append(sInput, bSel);

    const sharedBtn = el(doc, 'button', `ops-comm-policy-staff-btn${selectedPolicyStaffId === 'ALL' ? ' is-active' : ''}`);
    sharedBtn.type = 'button';
    sharedBtn.setAttribute('data-policy-staff', 'ALL');
    const sharedLeft = el(doc, 'div', '');
    sharedLeft.append(
      el(doc, 'span', 'ops-comm-staff-name', 'Quy chế chung'),
      el(doc, 'span', 'ops-comm-staff-branch', 'Mẫu mặc định')
    );
    sharedBtn.append(sharedLeft, createCommSvgIcon(doc, 'chevron'));
    sharedBtn.addEventListener('click', () => selectPolicyStaff({ staffId: 'ALL', staffName: 'Quy chế chung' }));
    sidebar.appendChild(sharedBtn);

    const dirMap = new Map();
    for (const st of (Array.isArray(monthlyData?.staffDirectory) ? monthlyData.staffDirectory : [])) {
      const sid = String(st.staffId || '').toUpperCase();
      if (!sid || sid === 'ALL') continue;
      dirMap.set(sid, { ...st, staffId: sid });
    }
    for (const p of policiesList) {
      const sid = String(p.staffId || 'ALL').toUpperCase();
      if (sid === 'ALL') continue;
      const pTitle = String(p.staffTitle || p.position || p.roleLabel || '').trim();
      const existingDir = dirMap.get(sid);
      if (!existingDir) {
        dirMap.set(sid, {
          staffId: sid,
          staffName: p.staffName || sid,
          salesEmail: p.salesEmail || '',
          branchCode: p.branchCode || '',
          branchLabel: p.branchLabel || p.branchCode || '',
          role: p.role || p.staffRole || 'sales',
          staffTitle: pTitle,
          position: pTitle,
          roleLabel: pTitle,
          policySourceLabel: 'Quy chế riêng'
        });
      } else if (pTitle && !existingDir.staffTitle) {
        dirMap.set(sid, {
          ...existingDir,
          role: p.role || existingDir.role || 'sales',
          staffTitle: pTitle,
          position: pTitle,
          roleLabel: pTitle
        });
      }
    }

    const qSide = policySidebarSearch.trim().toLowerCase();
    const staffEntries = Array.from(dirMap.values()).filter((st) => {
      if (policySidebarBranch && String(st.branchCode || '').toUpperCase() !== policySidebarBranch.toUpperCase()) return false;
      if (qSide) {
        const hay = `${st.staffName} ${st.staffId} ${st.branchLabel} ${st.salesEmail} ${st.staffTitle || st.position || ''}`.toLowerCase();
        if (!hay.includes(qSide)) return false;
      }
      return true;
    });

    for (const st of staffEntries) {
      const matchedPol = policiesList.find((p) => String(p.staffId || '').toUpperCase() === st.staffId);
      const hasPersonal = Boolean(matchedPol);
      const liveTitle = String(st.staffTitle || st.position || st.roleLabel || matchedPol?.staffTitle || matchedPol?.position || '').trim();
      const btn = el(doc, 'button', `ops-comm-policy-staff-btn${selectedPolicyStaffId === st.staffId ? ' is-active' : ''}`);
      btn.type = 'button';
      btn.setAttribute('data-policy-staff', st.staffId);
      if (liveTitle) btn.setAttribute('data-policy-staff-role', liveTitle);
      const left = el(doc, 'div', '');
      left.append(
        el(doc, 'span', 'ops-comm-staff-name', st.staffName),
        el(doc, 'span', 'ops-comm-staff-branch', [liveTitle, st.branchLabel || st.branchCode, hasPersonal ? 'Quy chế riêng' : 'Chờ công thức'].filter(Boolean).join(' · '))
      );
      btn.append(left, createCommSvgIcon(doc, 'chevron'));
      btn.addEventListener('click', () => selectPolicyStaff({ ...st, staffTitle: liveTitle }));
      sidebar.appendChild(btn);
    }

    const pane = el(doc, 'section', 'ops-comm-policy-editor');
    pane.setAttribute('data-policy-editor-pane', 'true');

    const activeDirEntry = selectedPolicyStaffId !== 'ALL' ? dirMap.get(selectedPolicyStaffId) : null;
    const editorLiveTitle = selectedPolicyStaffId === 'ALL'
      ? 'Quy chế chung'
      : String(activeDirEntry?.staffTitle || policyDraft.staffTitle || policyDraft.position || '').trim();
    const paneHead = el(doc, 'div', 'ops-comm-hero');
    const pTitleWrap = el(doc, 'div', '');
    pTitleWrap.append(
      el(doc, 'h2', 'ops-section-title', `${policyDraft.staffName || policyDraft.staffId} · ${policyDraft.staffId}`),
      el(doc, 'p', 'ops-help', '1 nguồn quy tắc đồng bộ Web/Sheet theo staffId + ngày hiệu lực (chức vụ nối thời gian thực từ PHÂN QUYỀN, bảo toàn 100% mức % & ngoại lệ).')
    );
    const headBadges = el(doc, 'div', 'ops-fin-inline-flex');
    headBadges.style.gap = '6px';
    headBadges.style.flexWrap = 'wrap';
    if (editorLiveTitle && selectedPolicyStaffId !== 'ALL') {
      const roleBadge = el(doc, 'span', 'ops-comm-status-pill is-slate', `Chức vụ: ${editorLiveTitle}`);
      roleBadge.setAttribute('data-policy-editor-role', editorLiveTitle);
      headBadges.appendChild(roleBadge);
    }
    const effBadge = el(doc, 'span', 'ops-comm-status-pill is-mint', `Áp dụng từ ${formatIsoToDdMmYyyy(policyDraft.effectiveFrom)}`);
    effBadge.setAttribute('data-policy-effective-badge', 'true');
    headBadges.appendChild(effBadge);
    paneHead.append(pTitleWrap, headBadges);
    pane.appendChild(paneHead);

    const preservedMetaParts = [];
    if (policyDraft.kpiGroup) preservedMetaParts.push(`Nhóm KPI: ${policyDraft.kpiGroup}`);
    if (policyDraft.exceptionType && policyDraft.exceptionType !== 'NONE') preservedMetaParts.push(`Ngoại lệ: ${policyDraft.exceptionType}`);
    if (policyDraft.noPenaltyException === true) preservedMetaParts.push('Miễn phạt KPI');
    if (policyDraft.flatRatePct !== null && policyDraft.flatRatePct !== undefined && policyDraft.flatRatePct !== '') {
      preservedMetaParts.push(`Mức phẳng: ${policyDraft.flatRatePct}%`);
    }
    if (preservedMetaParts.length > 0) {
      const metaStrip = el(doc, 'div', 'ops-comm-preview-bar', `Thông số bảo toàn: ${preservedMetaParts.join(' · ')}`);
      metaStrip.setAttribute('data-policy-preserved-meta', 'true');
      pane.appendChild(metaStrip);
    }

    const staffVersions = policiesList.filter((p) => String(p.staffId || 'ALL').toUpperCase() === selectedPolicyStaffId);
    const changeHistoryItems = Array.isArray(policyDraft.changeHistory) ? policyDraft.changeHistory : [];
    if (policyHistoryOpen) {
      const histCard = el(doc, 'div', 'ops-comm-policy-mini-card');
      histCard.setAttribute('data-policy-history', 'true');
      histCard.appendChild(el(doc, 'strong', '', `Lịch sử phiên bản (${staffVersions.length}) · Nhật ký thay đổi (${changeHistoryItems.length})`));
      if (!staffVersions.length && !changeHistoryItems.length) {
        histCard.appendChild(el(doc, 'div', 'ops-help', 'Chưa có phiên bản nào được lưu cho nhân viên này.'));
      } else {
        if (staffVersions.length > 0) {
          const pillRow = el(doc, 'div', 'ops-fin-pill-row');
          for (const p of staffVersions) {
            const pid = String(p.policyId || p.id || '');
            const b = el(doc, 'button', `ops-fin-pill-btn${policyDraft.policyId === pid ? ' is-active' : ''}`, `v${p.version || 1} · từ ${formatIsoToDdMmYyyy(p.effectiveFrom)}`);
            b.type = 'button';
            b.addEventListener('click', () => {
              policyDraft = createPolicyDraftForStaff(p, {
                staffId: selectedPolicyStaffId,
                staffName: policyDraft.staffName,
                staffTitle: editorLiveTitle
              });
              render();
            });
            pillRow.appendChild(b);
          }
          histCard.appendChild(pillRow);
        }
        if (changeHistoryItems.length > 0) {
          const hList = el(doc, 'div', 'ops-form-stack');
          hList.setAttribute('data-policy-change-history-list', 'true');
          for (const h of [...changeHistoryItems].reverse().slice(0, 10)) {
            const hLine = [
              `v${h.version || 1}`,
              h.effectiveFrom ? `hiệu lực ${formatIsoToDdMmYyyy(h.effectiveFrom)}` : '',
              h.updatedByName || h.updatedBy || '',
              h.source || '',
              h.summary || ''
            ].filter(Boolean).join(' · ');
            hList.appendChild(el(doc, 'div', 'ops-help', hLine));
          }
          histCard.appendChild(hList);
        }
      }
      pane.appendChild(histCard);
    }

    const metaGrid = el(doc, 'div', 'ops-grid-3');
    const fStaff = el(doc, 'label', 'ops-field');
    fStaff.appendChild(el(doc, 'span', 'ops-label', 'Mã NV áp dụng'));
    const iStaff = doc.createElement('input');
    iStaff.type = 'text';
    iStaff.className = 'ops-input';
    iStaff.value = policyDraft.staffId;
    iStaff.disabled = !canEditPolicies;
    iStaff.addEventListener('input', () => {
      policyDraft.staffId = iStaff.value.toUpperCase();
      selectedPolicyStaffId = policyDraft.staffId || 'ALL';
    });
    fStaff.appendChild(iStaff);

    const fFrom = el(doc, 'label', 'ops-field');
    fFrom.appendChild(el(doc, 'span', 'ops-label', 'Ngày hiệu lực'));
    const iFrom = doc.createElement('input');
    iFrom.type = 'date';
    iFrom.className = 'ops-input';
    iFrom.value = policyDraft.effectiveFrom;
    iFrom.disabled = !canEditPolicies;
    iFrom.addEventListener('change', () => { policyDraft.effectiveFrom = iFrom.value; render(); });
    fFrom.appendChild(iFrom);

    const fVer = el(doc, 'label', 'ops-field');
    fVer.appendChild(el(doc, 'span', 'ops-label', 'Phiên bản'));
    const iVer = doc.createElement('input');
    iVer.type = 'number';
    iVer.min = '1';
    iVer.className = 'ops-input';
    iVer.value = String(policyDraft.version || 1);
    iVer.disabled = !canEditPolicies;
    iVer.addEventListener('input', () => { policyDraft.version = Math.max(1, Number(iVer.value) || 1); });
    fVer.appendChild(iVer);
    metaGrid.append(fStaff, fFrom, fVer);
    pane.appendChild(metaGrid);

    const sec1 = el(doc, 'div', 'ops-form-stack');
    sec1.appendChild(el(doc, 'h3', 'ops-gl-sub-title', '1. Tỷ lệ hoa hồng theo bậc lợi nhuận'));
    if (!policyDraft.profitTiers.length) {
      sec1.appendChild(el(doc, 'div', 'ops-comm-amber-bar', 'Chưa khai báo tỷ lệ hoa hồng (trạng thái Chờ công thức, không tự áp mặc định 15/20/25%). Bấm "+ Thêm mức riêng" để thiết lập.'));
    } else {
      policyDraft.profitTiers.forEach((tier, idx) => {
        const row = el(doc, 'div', 'ops-comm-policy-tier-row');
        const sSrc = doc.createElement('select');
        sSrc.className = 'ops-select';
        sSrc.disabled = !canEditPolicies;
        for (const opt of CUSTOMER_SOURCE_OPTIONS) {
          const o = doc.createElement('option');
          o.value = opt.value;
          o.textContent = opt.label;
          if (tier.customerSource === opt.value) o.selected = true;
          sSrc.appendChild(o);
        }
        sSrc.addEventListener('change', () => { tier.customerSource = sSrc.value; });

        const iMin = doc.createElement('input');
        iMin.type = 'number';
        iMin.className = 'ops-input';
        iMin.placeholder = 'Từ (VND)';
        iMin.value = tier.minProfitVnd;
        iMin.disabled = !canEditPolicies;
        iMin.addEventListener('input', () => { tier.minProfitVnd = iMin.value; });

        const iMax = doc.createElement('input');
        iMax.type = 'number';
        iMax.className = 'ops-input';
        iMax.placeholder = 'Không giới hạn';
        iMax.value = tier.maxProfitVnd;
        iMax.disabled = !canEditPolicies;
        iMax.addEventListener('input', () => { tier.maxProfitVnd = iMax.value; });

        const iRate = doc.createElement('input');
        iRate.type = 'number';
        iRate.min = '0';
        iRate.max = '100';
        iRate.step = '0.5';
        iRate.className = 'ops-input';
        iRate.placeholder = '%';
        iRate.value = tier.ratePct;
        iRate.disabled = !canEditPolicies;
        iRate.addEventListener('input', () => { tier.ratePct = iRate.value; });

        row.append(sSrc, iMin, iMax, iRate);
        if (canEditPolicies) {
          const delBtn = el(doc, 'button', 'ops-btn ops-btn-danger-soft ops-btn-sm', 'Xóa');
          delBtn.type = 'button';
          delBtn.addEventListener('click', () => { policyDraft.profitTiers.splice(idx, 1); render(); });
          row.appendChild(delBtn);
        }
        sec1.appendChild(row);
      });
    }
    if (canEditPolicies) {
      const addTierBtn = el(doc, 'button', 'ops-comm-btn is-sm', '+ Thêm mức riêng');
      addTierBtn.type = 'button';
      addTierBtn.setAttribute('data-action', 'add-profit-tier');
      addTierBtn.style.alignSelf = 'flex-start';
      addTierBtn.addEventListener('click', () => {
        policyDraft.profitTiers.push({ label: `Bậc ${policyDraft.profitTiers.length + 1}`, customerSource: 'self_found', minProfitVnd: '0', maxProfitVnd: '', ratePct: '' });
        render();
      });
      sec1.appendChild(addTierBtn);
    }
    pane.appendChild(sec1);

    const previewBar = el(doc, 'div', 'ops-comm-preview-bar');
    previewBar.setAttribute('data-policy-preview-bar', 'true');
    const prevLeft = el(doc, 'div', '');
    prevLeft.style.display = 'flex';
    prevLeft.style.flexDirection = 'column';
    prevLeft.style.gap = '6px';
    const sampleRow = el(doc, 'div', 'ops-fin-inline-flex');
    sampleRow.style.alignItems = 'center';
    sampleRow.style.gap = '8px';
    sampleRow.appendChild(el(doc, 'span', 'ops-comm-kpi-label', 'Xem thử theo lợi nhuận minh họa'));
    const iSample = doc.createElement('input');
    iSample.type = 'number';
    iSample.className = 'ops-input';
    iSample.style.width = '140px';
    iSample.value = String(policySampleProfitVnd);
    iSample.setAttribute('data-field', 'sampleProfitVnd');
    iSample.addEventListener('input', () => { policySampleProfitVnd = Math.max(0, Math.round(Number(iSample.value) || 0)); });
    sampleRow.appendChild(iSample);

    let previewLineText = 'Bấm "Xem thử kết quả" để kiểm tra mức hoa hồng trước khi lưu.';
    if (policyPreviewResult) {
      previewLineText = policyPreviewResult.ok === false
        ? `Kết quả xem thử: ${policyPreviewResult.statusLabel || 'Chờ công thức'} (không áp mặc định 15/20/25%).`
        : `Hoa hồng cơ bản: ${formatVnd(policyPreviewResult.fullTierCommission)} (${policyPreviewResult.appliedRatePct ?? 0}%) · Giữ lại: ${formatVnd(policyPreviewResult.retentionAmount || 0)} · Thực nhận: ${formatVnd(policyPreviewResult.netPayout || 0)}`;
    }
    const prevResultEl = el(doc, 'strong', '', previewLineText);
    prevResultEl.style.color = '#113B2B';
    prevResultEl.setAttribute('data-policy-preview-output', 'true');
    prevLeft.append(sampleRow, prevResultEl);

    const prevRight = el(doc, 'div', 'ops-fin-inline-flex');
    prevRight.style.gap = '8px';
    if (canEditPolicies) {
      const saveBtn = el(doc, 'button', 'ops-comm-btn is-burgundy', savingPolicy ? 'Đang lưu...' : 'Lưu phiên bản mới');
      saveBtn.type = 'button';
      saveBtn.setAttribute('data-action', 'save-commission-policy');
      saveBtn.disabled = savingPolicy;
      saveBtn.addEventListener('click', () => handleSavePolicy());
      prevRight.appendChild(saveBtn);
    }
    previewBar.append(prevLeft, prevRight);
    pane.appendChild(previewBar);

    layout.append(sidebar, pane);
    wrap.appendChild(layout);
    return wrap;
  }

  function buildSetupMentorSubpanel() {
    const wrap = el(doc, 'div', 'ops-form-stack');
    wrap.setAttribute('data-setup-panel', 'mentor');

    const card = el(doc, 'section', 'ops-comm-breakdown-card');
    card.append(
      el(doc, 'h3', 'ops-section-title', 'Cấu hình cặp Mentor – Mentee 2027'),
      el(doc, 'p', 'ops-help', 'Điều kiện thưởng hướng dẫn: Mentee đạt LN đủ điều kiện lớn hơn 6.000.000đ/tháng (6.000.000đ chẵn = 0đ). Năm 1 (0–11 tháng): 10%, Năm 2 (12–23 tháng): 5%, từ tháng thứ 24 trở đi: 0%.')
    );

    if (!mentorPairsDraft.length) {
      card.appendChild(el(doc, 'div', 'ops-help', 'Chưa khai báo cặp Mentor – Mentee nào. Bấm "+ Thêm cặp Mentor – Mentee" để thiết lập theo staffId & ngày bắt đầu.'));
    } else {
      mentorPairsDraft.forEach((pair, idx) => {
        const r = el(doc, 'div', 'ops-comm-filter-strip');
        r.setAttribute('data-mentor-pair-row', String(idx));
        const iMentor = doc.createElement('input');
        iMentor.type = 'text';
        iMentor.className = 'ops-input';
        iMentor.placeholder = 'Mã Mentor (VD: NV019)';
        iMentor.value = pair.mentorStaffId;
        iMentor.disabled = !canEditPolicies;
        iMentor.addEventListener('input', () => { pair.mentorStaffId = iMentor.value.toUpperCase(); });

        const iMentee = doc.createElement('input');
        iMentee.type = 'text';
        iMentee.className = 'ops-input';
        iMentee.placeholder = 'Mã Mentee (VD: NV025)';
        iMentee.value = pair.menteeStaffId;
        iMentee.disabled = !canEditPolicies;
        iMentee.addEventListener('input', () => { pair.menteeStaffId = iMentee.value.toUpperCase(); });

        const iDate = doc.createElement('input');
        iDate.type = 'date';
        iDate.className = 'ops-input';
        iDate.value = pair.startDate;
        iDate.disabled = !canEditPolicies;
        iDate.addEventListener('change', () => { pair.startDate = iDate.value; });

        const delBtn = el(doc, 'button', 'ops-btn ops-btn-danger-soft ops-btn-sm', 'Xóa');
        delBtn.type = 'button';
        delBtn.disabled = !canEditPolicies;
        delBtn.addEventListener('click', () => {
          mentorPairsDraft.splice(idx, 1);
          render();
        });
        r.append(iMentor, iMentee, iDate, delBtn);
        card.appendChild(r);
      });
    }

    const actions = el(doc, 'div', 'ops-comm-hero-actions');
    const addBtn = el(doc, 'button', 'ops-comm-btn is-sm', '+ Thêm cặp Mentor – Mentee');
    addBtn.type = 'button';
    addBtn.setAttribute('data-action', 'add-mentor-pair');
    addBtn.disabled = !canEditPolicies;
    addBtn.addEventListener('click', () => {
      mentorPairsDraft.push({ mentorStaffId: '', menteeStaffId: '', startDate: '2027-01-01' });
      render();
    });
    const saveBtn = el(doc, 'button', 'ops-comm-btn is-burgundy is-sm', savingMentorPairs ? 'Đang lưu...' : 'Lưu cặp Mentor – Mentee');
    saveBtn.type = 'button';
    saveBtn.setAttribute('data-action', 'save-mentor-pairs');
    saveBtn.disabled = !canEditPolicies || savingMentorPairs;
    saveBtn.addEventListener('click', () => handleSaveMentorPairs());
    actions.append(addBtn, saveBtn);
    card.appendChild(actions);

    wrap.appendChild(card);
    return wrap;
  }

  function buildSetupRetentionAndCompanySubpanel() {
    const wrap = el(doc, 'div', 'ops-form-stack');
    wrap.setAttribute('data-setup-panel', 'retention_company');

    // Part A: Per-Sales 5% Year-End Retention
    const retCard = el(doc, 'section', 'ops-comm-breakdown-card');
    retCard.append(
      el(doc, 'h3', 'ops-section-title', 'Giữ lại cuối năm 5% theo từng Sales'),
      el(doc, 'p', 'ops-help', 'Chỉ áp dụng cho nhóm Sales được cấu hình trong quy chế; KHÔNG áp mặc định cho người ngoài nhóm, KHÔNG khấu trừ trên Thưởng điểm QR Tingee và không hồi tố kỳ đã khóa.')
    );

    const entries = Object.entries(retentionConfigDraft);
    if (!entries.length) {
      retCard.appendChild(el(doc, 'div', 'ops-help', 'Chưa có danh sách Sales để cấu hình giữ lại 5%.'));
    } else {
      for (const [sid, cfg] of entries) {
        const row = el(doc, 'div', 'ops-comm-breakdown-row');
        row.style.alignItems = 'center';
        row.setAttribute('data-retention-staff-row', sid);
        const lWrap = el(doc, 'label', 'ops-gl-checkbox-row');
        const cb = doc.createElement('input');
        cb.type = 'checkbox';
        cb.checked = cfg.enabled === true;
        cb.disabled = !canEditPolicies;
        cb.addEventListener('change', () => { cfg.enabled = cb.checked; render(); });
        lWrap.append(cb, el(doc, 'span', '', `${cfg.staffName || sid} (${sid})${cfg.branchLabel ? ` · ${cfg.branchLabel}` : ''}`));

        const pctInp = doc.createElement('input');
        pctInp.type = 'number';
        pctInp.min = '0';
        pctInp.max = '50';
        pctInp.step = '0.5';
        pctInp.className = 'ops-comm-kpi-input';
        pctInp.style.width = '84px';
        pctInp.value = String(cfg.enabled ? (cfg.pct ?? 5) : 0);
        pctInp.disabled = !canEditPolicies || !cfg.enabled;
        pctInp.setAttribute('aria-label', `Tỷ lệ giữ lại % cho ${sid}`);
        pctInp.addEventListener('input', () => { cfg.pct = Math.max(0, Math.min(50, Number(pctInp.value) || 0)); });
        row.append(lWrap, pctInp);
        retCard.appendChild(row);
      }
    }
    wrap.appendChild(retCard);

    // Part B: Confirmed Prior-Month Company Net Profit (NV005 +1%)
    const ctyCard = el(doc, 'section', 'ops-comm-breakdown-card');
    ctyCard.append(
      el(doc, 'h3', 'ops-section-title', 'Lợi nhuận ròng công ty tháng trước đã chốt KT (NV005 · +1%)'),
      el(doc, 'p', 'ops-help', 'Nhập và xác nhận duy nhất 1 con số LN công ty sau hết chi phí của tháng trước đã chốt Kế toán (không tự lấy LN dự kiến). Nếu chưa xác nhận, dòng NV005 giữ trạng thái Chờ KT chốt LN công ty.')
    );

    const ctyRow = el(doc, 'div', 'ops-comm-filter-strip');
    const ctyInp = doc.createElement('input');
    ctyInp.type = 'number';
    ctyInp.className = 'ops-input';
    ctyInp.placeholder = 'VD: 250000000';
    ctyInp.value = companyNetProfitPrevMonthDraft;
    ctyInp.disabled = !canEditPolicies;
    ctyInp.setAttribute('data-field', 'confirmedCompanyNetProfitPrevMonth');
    ctyInp.addEventListener('input', () => { companyNetProfitPrevMonthDraft = ctyInp.value; });

    const confLbl = el(doc, 'label', 'ops-gl-checkbox-row');
    const confCb = doc.createElement('input');
    confCb.type = 'checkbox';
    confCb.checked = companyNetProfitConfirmedDraft === true;
    confCb.disabled = !canEditPolicies;
    confCb.addEventListener('change', () => { companyNetProfitConfirmedDraft = confCb.checked; });
    confLbl.append(confCb, el(doc, 'span', '', 'Đã xác nhận số chốt Kế toán tháng trước'));
    ctyRow.append(ctyInp, confLbl);
    ctyCard.appendChild(ctyRow);

    const saveBtn = el(doc, 'button', 'ops-comm-btn is-burgundy is-sm', savingRetentionAndCompany ? 'Đang lưu...' : 'Lưu cấu hình giữ lại 5% & LN cty');
    saveBtn.type = 'button';
    saveBtn.setAttribute('data-action', 'save-retention-company');
    saveBtn.style.alignSelf = 'flex-start';
    saveBtn.disabled = !canEditPolicies || savingRetentionAndCompany;
    saveBtn.addEventListener('click', () => handleSaveRetentionAndCompanyProfit());
    ctyCard.appendChild(saveBtn);
    wrap.appendChild(ctyCard);

    // Part C: Preserve Lương & bảo hiểm bridge
    const payrollCard = el(doc, 'section', 'ops-comm-sheet-box');
    payrollCard.setAttribute('data-payroll-insurance-bridge', 'true');
    payrollCard.append(
      el(doc, 'strong', '', 'Lương & bảo hiểm'),
      el(doc, 'p', 'ops-help', 'Mục Lương & bảo hiểm và phân bổ chi phí nhiều kỳ vẫn được giữ nguyên trong phân hệ Tài chính, liên thông độc lập với bảng hoa hồng đã chốt.')
    );
    if (typeof ctx.onOpenFinanceSection === 'function') {
      const openPayrollBtn = el(doc, 'button', 'ops-comm-btn is-forest is-sm', 'Mở Lương & bảo hiểm');
      openPayrollBtn.type = 'button';
      openPayrollBtn.style.alignSelf = 'flex-start';
      openPayrollBtn.addEventListener('click', () => ctx.onOpenFinanceSection('payroll_commissions', { subTab: 'payroll_multi_period' }));
      payrollCard.appendChild(openPayrollBtn);
    }
    wrap.appendChild(payrollCard);

    return wrap;
  }

  function buildSetupTabSection(monthlyData) {
    const sec = el(doc, 'div', 'ops-form-stack');
    sec.setAttribute('data-comm-screen', 'setup');

    // Exact 4 compact sub-pills
    const pillBar = el(doc, 'div', 'ops-comm-setup-pills');
    pillBar.setAttribute('data-setup-subpills', 'true');
    for (const sp of SETUP_SUBPILLS) {
      const btn = el(doc, 'button', `ops-comm-setup-pill${activeSetupPill === sp.key ? ' is-active' : ''}`, sp.label);
      btn.type = 'button';
      btn.setAttribute('data-setup-subpill', sp.key);
      btn.addEventListener('click', () => {
        activeSetupPill = sp.key;
        if ((sp.key === 'policy' || sp.key === 'mentor' || sp.key === 'retention_company') && !policiesLoaded) {
          loadPolicies();
        } else {
          render();
        }
      });
      pillBar.appendChild(btn);
    }
    sec.appendChild(pillBar);

    if (activeSetupPill === 'targets') {
      sec.appendChild(buildSetupTargetsSubpanel(monthlyData));
    } else if (activeSetupPill === 'policy') {
      sec.appendChild(buildSetupPolicySubpanel(monthlyData));
    } else if (activeSetupPill === 'mentor') {
      sec.appendChild(buildSetupMentorSubpanel());
    } else {
      sec.appendChild(buildSetupRetentionAndCompanySubpanel());
    }

    return sec;
  }

  /* ==================== T27-M02 COLLAPSIBLE ACCEPTANCE BLOCK (Founder & IT Pilot ONLY) ==================== */
  function buildT27AuditCollapsibleSection() {
    const details = el(doc, 'details', 'ops-comm-t27-audit');
    details.setAttribute('data-tt-t27-comm-audit', '1');
    if (t27AuditOpen) details.open = true;

    const summary = el(doc, 'summary', '');
    summary.setAttribute('data-action', 'toggle-t27-comm-audit');
    const summaryTitle = el(
      doc,
      'span',
      '',
      'Nghiệm thu Thẻ 27 — Mapping Định danh, Quy chế 11 cột & Ca biên 2027 (Dữ liệu giả)'
    );
    const summaryToggleTag = el(doc, 'span', 'ops-comm-status-pill is-neutral', t27AuditOpen ? 'Thu gọn' : 'Mở rộng');
    summary.append(summaryTitle, summaryToggleTag);
    summary.addEventListener('click', (ev) => {
      ev.preventDefault();
      t27AuditOpen = !t27AuditOpen;
      details.open = t27AuditOpen;
      summaryToggleTag.textContent = t27AuditOpen ? 'Thu gọn' : 'Mở rộng';
    });
    details.appendChild(summary);

    const body = el(doc, 'div', 'ops-comm-t27-audit-body');

    const lockBanner = el(
      doc,
      'div',
      'ops-comm-t27-lock-banner',
      'Đang khóa tiền thật (commission2027LiveEnabled = false) — Chỉ chạy thử nghiệm & chờ Founder duyệt'
    );
    lockBanner.setAttribute('data-t27-live-lock-status', '1');
    body.appendChild(lockBanner);

    const btnBar = el(doc, 'div', 'ops-comm-hero-actions');

    if (isFounder) {
      const auditBtn = el(
        doc,
        'button',
        'ops-comm-btn is-forest is-sm',
        t27MappingAuditRunning
          ? 'Đang kiểm định Mapping NV...'
          : 'Kiểm định Mapping NV (NV024 / 4 mã lịch sử / thiếu email)'
      );
      auditBtn.type = 'button';
      auditBtn.setAttribute('data-action', 't27-staff-identity-mapping-audit');
      auditBtn.disabled = t27MappingAuditRunning;
      auditBtn.addEventListener('click', () => handleT27StaffIdentityMappingAudit());
      btnBar.appendChild(auditBtn);
    }

    const mockBtn = el(
      doc,
      'button',
      'ops-comm-btn is-burgundy is-sm',
      t27MockAcceptanceRunning
        ? 'Đang chạy Báo cáo Test Ca Biên...'
        : 'Chạy Báo cáo Test Ca Biên (100% Dữ liệu giả)'
    );
    mockBtn.type = 'button';
    mockBtn.setAttribute('data-action', 't27-run-mock-acceptance');
    mockBtn.disabled = t27MockAcceptanceRunning;
    mockBtn.addEventListener('click', () => handleT27RunMockAcceptance());
    btnBar.appendChild(mockBtn);

    body.appendChild(btnBar);

    if (isItPilot) {
      body.appendChild(el(
        doc,
        'div',
        'ops-help',
        'Chế độ IT Pilot: chỉ được phép chạy Báo cáo Test Ca Biên bằng 100% dữ liệu giả (0 đọc/ghi dữ liệu thật).'
      ));
    }

    if (t27MappingAuditError) {
      body.appendChild(el(doc, 'div', 'ops-alert ops-alert-red', t27MappingAuditError));
    }

    if (t27MappingAuditResult) {
      const mWrap = el(doc, 'div', 'ops-form-stack');
      mWrap.setAttribute('data-t27-mapping-audit-result', '1');
      const s = t27MappingAuditResult.summary || {};
      const srcLabel = String(t27MappingAuditResult.source || 'ops_staff_identity_mapping');
      const collLabel = String(t27MappingAuditResult.collection || 'ops_staff_identity_mapping');

      mWrap.appendChild(el(
        doc,
        'div',
        'ops-help',
        `Nguồn kiểm định: ${srcLabel} · Bảng: ${collLabel} · Tổng hồ sơ: ${s.total ?? t27MappingAuditResult.totalRows ?? 0}`
      ));

      const statGrid = el(doc, 'div', 'ops-comm-t27-summary-grid');
      const addStat = (lbl, val, warn = false) => {
        const box = el(doc, 'div', 'ops-comm-t27-stat');
        box.append(
          el(doc, 'span', 'ops-comm-t27-stat-lbl', lbl),
          el(doc, 'strong', `ops-comm-t27-stat-val${warn ? ' is-warn' : ''}`, String(val ?? 0))
        );
        statGrid.appendChild(box);
      };
      addStat('NV hợp lệ (Active)', s.activeVerifiedCount ?? (t27MappingAuditResult.activeMappings?.length || 0));
      addStat('Khóa nghỉ việc (NV024)', s.lockedHistoricalDepartedCount ?? 0);
      addStat('Khóa mã Dòng tiền lịch sử', s.lockedHistoricalCashflowAliasCount ?? 0);
      addStat('Thiếu email (Chặn quyền)', s.blockedMissingEmailCount ?? 0, Number(s.blockedMissingEmailCount || 0) > 0);
      addStat('Trùng email', s.conflictDuplicateEmailCount ?? 0, Number(s.conflictDuplicateEmailCount || 0) > 0);
      addStat('Tổng xung đột', s.conflictCount ?? (t27MappingAuditResult.conflicts?.length || 0), Number(s.conflictCount || t27MappingAuditResult.conflicts?.length || 0) > 0);
      mWrap.appendChild(statGrid);

      const histLocks = Array.isArray(t27MappingAuditResult.historicalLocks) ? t27MappingAuditResult.historicalLocks : [];
      const conflicts = Array.isArray(t27MappingAuditResult.conflicts) ? t27MappingAuditResult.conflicts : [];
      const tableRows = [
        ...histLocks.map((h) => ({
          staffId: h.staffId || h.historicalCashflowCode || '—',
          category: h.status === 'LOCKED_HISTORICAL_DEPARTED' ? 'Khóa lịch sử nghỉ việc' : 'Khóa mã Dòng tiền lịch sử',
          status: h.status || 'LOCKED',
          detail: h.referenceCurrentStaffId
            ? `Giữ riêng readOnlyHistory=true, allowAutoMerge=false (tham chiếu ${h.referenceCurrentStaffId})`
            : 'Khóa cứng, cấm tái gán cho nhân sự mới (readOnlyHistory=true)'
        })),
        ...conflicts.map((c) => ({
          staffId: c.staffId || '—',
          category: 'Xung đột / Chặn cấp quyền',
          status: c.code || c.status || 'CONFLICT',
          detail: c.message || 'Chặn cấp quyền Fail-Closed (canGrantPermission=false)'
        }))
      ];

      if (tableRows.length > 0) {
        const tScroll = el(doc, 'div', 'ops-comm-table-scroll');
        const tbl = el(doc, 'table', 'ops-comm-monthly-table');
        tbl.setAttribute('data-t27-mapping-table', '1');
        const thd = doc.createElement('thead');
        const htr = doc.createElement('tr');
        ['Mã NV / Mã lịch sử', 'Phân loại', 'Mã trạng thái', 'Diễn giải kiểm định'].forEach((h) => {
          htr.appendChild(el(doc, 'th', '', h));
        });
        thd.appendChild(htr);
        tbl.appendChild(thd);
        const tbd = doc.createElement('tbody');
        for (const r of tableRows) {
          const tr = doc.createElement('tr');
          tr.setAttribute('data-t27-mapping-row', r.staffId);
          tr.append(
            el(doc, 'td', '', r.staffId),
            el(doc, 'td', '', r.category),
            el(doc, 'td', '', r.status),
            el(doc, 'td', '', r.detail)
          );
          tbd.appendChild(tr);
        }
        tbl.appendChild(tbd);
        tScroll.appendChild(tbl);
        mWrap.appendChild(tScroll);
      }

      body.appendChild(mWrap);
    }

    if (t27MockAcceptanceError) {
      body.appendChild(el(doc, 'div', 'ops-alert ops-alert-red', t27MockAcceptanceError));
    }

    if (t27MockAcceptanceResult) {
      const aWrap = el(doc, 'div', 'ops-form-stack');
      aWrap.setAttribute('data-t27-mock-acceptance-result', '1');
      const cases = Array.isArray(t27MockAcceptanceResult.cases) ? t27MockAcceptanceResult.cases : [];
      const passedCases = Number(t27MockAcceptanceResult.passedCases ?? cases.filter((c) => c.passed).length);
      const totalCases = Number(t27MockAcceptanceResult.totalCases ?? cases.length);

      const summaryBar = el(
        doc,
        'div',
        passedCases === totalCases && totalCases > 0 ? 'ops-comm-preview-bar' : 'ops-comm-amber-bar',
        `Kết quả Nghiệm thu Ca Biên (100% Dữ liệu giả): ${passedCases}/${totalCases} ca biên ĐẠT · commission2027LiveEnabled = false · Chờ Founder duyệt`
      );
      summaryBar.setAttribute('data-t27-mock-summary', `${passedCases}/${totalCases}`);
      aWrap.appendChild(summaryBar);

      if (cases.length > 0) {
        const tScroll = el(doc, 'div', 'ops-comm-table-scroll');
        const tbl = el(doc, 'table', 'ops-comm-monthly-table');
        tbl.setAttribute('data-t27-mock-table', '1');
        const thd = doc.createElement('thead');
        const htr = doc.createElement('tr');
        ['STT', 'Ca biên kiểm định', 'Kết quả', 'Chi tiết kiểm chứng'].forEach((h) => {
          htr.appendChild(el(doc, 'th', '', h));
        });
        thd.appendChild(htr);
        tbl.appendChild(thd);
        const tbd = doc.createElement('tbody');
        for (const c of cases) {
          const tr = doc.createElement('tr');
          tr.setAttribute('data-t27-mock-case', String(c.key || c.id || ''));
          tr.setAttribute('data-t27-mock-passed', c.passed === true ? 'true' : 'false');
          const assertions = Array.isArray(c.assertions) ? c.assertions : [];
          const okCount = assertions.filter((a) => a.passed === true).length;
          const tdStatus = doc.createElement('td');
          tdStatus.appendChild(el(
            doc,
            'span',
            `ops-comm-status-pill ${c.passed === true ? 'is-mint' : 'is-burgundy'}`,
            c.passed === true ? `ĐẠT (${okCount}/${assertions.length})` : `LỖI (${okCount}/${assertions.length})`
          ));
          tr.append(
            el(doc, 'td', '', `#${c.id ?? ''}`),
            el(doc, 'td', '', c.title || c.key || '—'),
            tdStatus,
            el(doc, 'td', '', assertions.map((a) => a.label).join(' | ') || '—')
          );
          tbd.appendChild(tr);
        }
        tbl.appendChild(tbd);
        tScroll.appendChild(tbl);
        aWrap.appendChild(tScroll);
      }

      body.appendChild(aWrap);
    }

    details.appendChild(body);
    return details;
  }

  /* ==================== MAIN RENDER ==================== */
  function render() {
    if (destroyed) return;
    root.innerHTML = '';
    root.setAttribute('data-comm-role', uiRole);
    root.setAttribute('data-active-comm-tab', activeOrderTab);
    root.setAttribute('data-active-main-tab', activeMainTab);
    root.setAttribute('data-comm-month', filters.month || '');
    root.setAttribute('data-comm-branch', filters.branch || '');

    // NV007 Payment Accountant: ONLY minimalist 7-column approved payouts screen!
    if (isPaymentAccountant) {
      renderPaymentAccountantScreen();
      return;
    }

    // IT Pilot: ONLY the T27 100% Mock Acceptance Verification screen (0 real KPI / Commission data!)
    if (isItPilot) {
      const itHero = el(doc, 'div', 'ops-comm-hero');
      const itLeft = el(doc, 'div', 'ops-comm-hero-left');
      const itLiveSlot = el(doc, 'span', 'ops-comm-live-pill-slot');
      itLiveSlot.setAttribute('data-ops-live-pill-slot', '1');
      itLeft.append(
        el(doc, 'h1', 'ops-comm-hero-title', 'KPI & Hoa hồng'),
        itLiveSlot,
        el(doc, 'span', 'ops-comm-live-lock-badge', 'Live đang khóa (Pilot)')
      );
      itHero.appendChild(itLeft);
      root.appendChild(itHero);
      root.appendChild(buildT27AuditCollapsibleSection());
      if (typeof ctx.syncLiveStatusPill === 'function') ctx.syncLiveStatusPill();
      return;
    }

    const monthlyData = getEffectiveMonthlyData();

    // Header (Rev2 TaiChinh-Desktop-KPI-BaMuc.png & TaiChinh-Mobile-KPI-BaMuc.png — NO duplicate "KPI & Hoa hồng" H1!)
    // Exact 3 horizontal tabs in order: [KPI | Lương & Bảo hiểm | Hoa hồng]
    const hero = el(doc, 'div', `ops-comm-hero${activeMainTab === 'kpi' ? ' is-kpi-tab' : ''}`);
    hero.setAttribute('data-comm-compact-header', 'true');

    const mainTabSpecs = [
      { key: 'kpi', label: 'KPI' },
      { key: 'payroll', label: 'Lương & Bảo hiểm' },
      { key: 'commission', label: 'Hoa hồng' }
    ];

    const mainTabsEl = el(doc, 'div', 'ops-comm-main-tabs');
    mainTabsEl.setAttribute('data-comm-main-tabs', 'true');
    mainTabsEl.setAttribute('role', 'tablist');
    for (const tab of mainTabSpecs) {
      const btn = el(doc, 'button', `ops-comm-main-tab${activeMainTab === tab.key ? ' is-active' : ''}`, tab.label);
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', activeMainTab === tab.key ? 'true' : 'false');
      btn.setAttribute('data-comm-main-tab', tab.key);
      btn.addEventListener('click', () => {
        activeMainTab = tab.key;
        selectedKpiDetailStaffId = '';
        if (tab.key === 'commission' && commissionSubView === 'setup' && !policiesLoaded) {
          loadPolicies();
        } else {
          render();
        }
      });
      mainTabsEl.appendChild(btn);
    }

    const hActions = el(doc, 'div', 'ops-comm-hero-actions');
    const helpBtn = el(doc, 'button', 'ops-comm-help-btn', '?');
    helpBtn.type = 'button';
    helpBtn.setAttribute('data-action', 'toggle-comm-help');
    helpBtn.setAttribute('aria-label', 'Hướng dẫn cách tính KPI và Hoa hồng 2027');
    helpBtn.setAttribute('aria-expanded', helpGuideOpen ? 'true' : 'false');
    helpBtn.addEventListener('click', () => {
      toggleHelpGuideInPlace();
    });
    hActions.appendChild(helpBtn);

    if (isCompanyViewer && activeMainTab !== 'payroll' && !(activeMainTab === 'commission' && commissionSubView === 'setup')) {
      const excelBtn = el(doc, 'button', 'ops-comm-btn is-sm', 'Xuất Excel');
      excelBtn.type = 'button';
      excelBtn.setAttribute('data-action', 'export-monthly-excel');
      excelBtn.addEventListener('click', () => handleExportExcel());
      hActions.appendChild(excelBtn);
    }
    hero.append(mainTabsEl, hActions);
    root.appendChild(hero);

    if (helpGuideOpen) {
      root.appendChild(renderHelpBox());
    }

    if (typeof payrollPanelCleanup === 'function') {
      try { payrollPanelCleanup(); } catch (_) {}
      payrollPanelCleanup = null;
    }

    // Render active main tab content
    if (activeMainTab === 'kpi') {
      if (isSales) {
        const kpiRows = normalizeKpiBoardRows(kpiResponse, monthlyData);
        root.appendChild(buildPersonalKpiSection(kpiRows[0] || null, { showBackBtn: false }));
      } else {
        root.appendChild(buildCompanyOrBranchKpiSection(monthlyData));
      }
    } else if (activeMainTab === 'payroll') {
      const payrollHost = el(doc, 'div', 'ops-form-stack');
      payrollHost.setAttribute('data-comm-screen', 'payroll_insurance');
      if (typeof ctx.renderPayrollPanel === 'function') {
        const maybePayrollCleanup = ctx.renderPayrollPanel(payrollHost, {
          payrollTab: rawPayrollTabParam || undefined,
          ym: filters.month || (params?.ym ? String(params.ym).trim() : undefined)
        });
        if (typeof maybePayrollCleanup === 'function') {
          payrollPanelCleanup = maybePayrollCleanup;
        }
      } else {
        const payrollCard = el(doc, 'section', 'ops-card');
        payrollCard.setAttribute('data-payroll-insurance-panel', 'true');
        payrollCard.append(
          el(doc, 'h2', 'ops-section-title', 'Bảng lương & Bảo hiểm nhân sự (Tách riêng Marketing & Hoa hồng)'),
          el(doc, 'p', 'ops-help', 'Ghi nhận chi phí Lương & bảo hiểm theo đúng Mục 3/30 và phân tách rõ văn phòng (VPPT, VPĐN, VPHN, Trụ sở) để lên Báo cáo 2027 (7 nhóm x 5 cột).')
        );
        payrollHost.appendChild(payrollCard);
      }
      root.appendChild(payrollHost);
    } else {
      // activeMainTab === 'commission': Move Thiết lập strictly INSIDE Hoa hồng tab (Founder-only!)
      const commTabWrap = el(doc, 'div', 'ops-form-stack');
      commTabWrap.setAttribute('data-comm-tab-container', 'commission');

      if (isFounder) {
        const subBar = el(doc, 'div', 'ops-comm-subview-bar');
        subBar.setAttribute('data-comm-subview-bar', 'true');
        const subTabs = el(doc, 'div', 'ops-comm-subview-tabs');
        [
          { key: 'board', label: 'Bảng hoa hồng' },
          { key: 'setup', label: 'Thiết lập' }
        ].forEach((sv) => {
          const sb = el(doc, 'button', `ops-comm-subview-btn${commissionSubView === sv.key ? ' is-active' : ''}`, sv.label);
          sb.type = 'button';
          sb.setAttribute('data-comm-subview', sv.key);
          if (sv.key === 'setup') sb.setAttribute('data-action', 'open-comm-setup');
          sb.addEventListener('click', () => {
            commissionSubView = sv.key;
            if (sv.key === 'setup' && !policiesLoaded) {
              loadPolicies();
            } else {
              render();
            }
          });
          subTabs.appendChild(sb);
        });
        subBar.appendChild(subTabs);
        commTabWrap.appendChild(subBar);
      }

      if (isFounder && commissionSubView === 'setup') {
        commTabWrap.appendChild(buildSetupTabSection(monthlyData));
      } else if (isSales || isManager) {
        // Sales / Manager (personal only)
        commTabWrap.appendChild(buildPersonalCommissionSection(monthlyData));
        if (isManager && rawStatusParam && boardResponse && Array.isArray(boardResponse.orders) && boardResponse.orders.length > 0) {
          commTabWrap.appendChild(buildOrderLevelReconciliationSection());
        }
      } else {
        // Founder & NV005: Company Monthly Board (M03-05) + Independent Order-Level Reconciliation
        commTabWrap.appendChild(buildMonthlyBoardSection(monthlyData));
        if (boardResponse && (Array.isArray(boardResponse.orders) || Array.isArray(boardResponse.byStaff) || Array.isArray(boardResponse.items))) {
          commTabWrap.appendChild(buildOrderLevelReconciliationSection());
        }
      }
      root.appendChild(commTabWrap);
    }

    // T27-M02 Collapsible Acceptance Block: strictly Founder/IT Technical Admin only (hidden 100% for Accountant/Sales/Manager/CEO/Read-Only Persona)
    if (canSeeTechnicalBlocks) {
      const techSection = el(doc, 'section', 'ops-comm-tech-section');
      techSection.setAttribute('data-comm-tech-section', 'true');
      techSection.appendChild(buildT27AuditCollapsibleSection());
      root.appendChild(techSection);
    }

    if (typeof ctx.syncLiveStatusPill === 'function') {
      ctx.syncLiveStatusPill();
    }
  }

  if (isPaymentAccountant) {
    await loadPaymentApprovedPayouts();
  } else if (isItPilot) {
    render();
  } else if (activeMainTab === 'commission' && commissionSubView === 'setup' && isFounder) {
    await Promise.all([loadBoard(), loadPolicies()]);
  } else {
    await loadBoard();
  }

  return () => {
    destroyed = true;
    if (typeof payrollPanelCleanup === 'function') {
      try { payrollPanelCleanup(); } catch (_) {}
      payrollPanelCleanup = null;
    }
    closeModal();
    doc.removeEventListener('keydown', onKeyDown);
  };
}
