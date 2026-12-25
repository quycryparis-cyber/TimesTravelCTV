/**
 * Times Travel CTV v6.9.5 — Monthly Tiered Commissions (3-Screen UI: img_29–img_32),
 * Versioned Policy / KPI / Retention / Mentorship Editor, Immutable Period Closure ([13.1]),
 * Independent Order Lock vs Commission Approval & 6-Pillar 2027 Dry-Run.
 * File: src/views/ops/OpsCommissionView.js
 * Export: renderOpsCommissionView(hostEl, ctx, params = {})
 * Hygiene: Zero Unicode Emoji, Zero External CDN, 0 ESLint errors.
 */

import {
  createOpsPageSizeState,
  renderOpsPageSizeBar,
  renderOpsLoadMoreButton
} from '../../utils/OpsPaginationBar.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const V695_STYLE_ID = 'ops-comm-v695-styles';

const BLOCKER_MESSAGES = {
  ORDER_NET_INCOMPLETE: 'Thiếu giá NET (chưa thể tính lợi nhuận đơn)',
  LOYALTY_GRACE_UNRESOLVED: 'Điểm thưởng CTV đang ân hạn 24h hoặc chờ xử lý',
  ORDER_LOCKED: 'Đơn đã được khóa trước đó',
  LOCK_PERMISSION_DENIED: 'Tài khoản không có quyền khóa/mở khóa đơn',
  PERIOD_ALREADY_LOCKED: 'Kỳ hoa hồng đã chốt khóa bất biến, không được ghi đè hồi tố'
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

const MONTHLY_STATUS_OPTIONS = Object.freeze([
  { value: 'ALL', label: 'Tất cả trạng thái' },
  { value: 'READY_TO_LOCK', label: 'Chờ chốt' },
  { value: 'LOCKED', label: 'Đã chốt' },
  { value: 'MISSING_NET', label: 'Thiếu NET' },
  { value: 'INSUFFICIENT_DATA', label: 'Chưa đủ dữ liệu' }
]);

const V695_SCOPED_CSS = `
.ops-comm-page { display:flex; flex-direction:column; gap:14px; color:#182420; font-family:'Be Vietnam Pro',system-ui,-apple-system,'Segoe UI',Roboto,sans-serif; }
.ops-comm-breadcrumb { font-size:12.5px; color:#5C6B66; font-weight:500; }
.ops-comm-hero { display:flex; flex-wrap:wrap; align-items:flex-start; justify-content:space-between; gap:12px; }
.ops-comm-hero-title { margin:0; font-size:24px; font-weight:800; color:#113B2B; letter-spacing:-0.02em; }
.ops-comm-hero-sub { margin:4px 0 0; font-size:13.5px; color:#5C6B66; }
.ops-comm-hero-actions { display:flex; flex-wrap:wrap; align-items:center; gap:8px; }
.ops-comm-btn { display:inline-flex; align-items:center; justify-content:center; gap:6px; padding:9px 15px; border-radius:10px; font-size:13.5px; font-weight:700; cursor:pointer; border:1px solid #D8DFDC; background:#FFFFFF; color:#182420; transition:background 0.15s,border-color 0.15s; }
.ops-comm-btn:hover:not(:disabled) { background:#F5F8F6; border-color:#B7C4BF; }
.ops-comm-btn:disabled { opacity:0.55; cursor:not-allowed; }
.ops-comm-btn.is-burgundy { background:#9F1239; border-color:#9F1239; color:#FFFFFF; }
.ops-comm-btn.is-burgundy:hover:not(:disabled) { background:#881337; }
.ops-comm-btn.is-forest { background:#113B2B; border-color:#113B2B; color:#FFFFFF; }
.ops-comm-btn.is-sm { padding:6px 11px; font-size:12.5px; border-radius:8px; }
.ops-comm-screen-tabs { display:flex; flex-wrap:wrap; gap:8px; }
.ops-comm-screen-tab { padding:9px 16px; border-radius:10px; border:1px solid #DCE2DF; background:#FFFFFF; color:#182420; font-size:13.5px; font-weight:700; cursor:pointer; }
.ops-comm-screen-tab.is-active { background:#113B2B; border-color:#113B2B; color:#FFFFFF; }
.ops-comm-kpi-grid-4 { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:12px; }
.ops-comm-kpi-box { background:#FFFFFF; border:1px solid #E2E7E4; border-radius:14px; padding:14px 16px; display:flex; flex-direction:column; gap:4px; min-width:0; }
.ops-comm-kpi-box.is-mint { background:#EAF4EE; border-color:#C6E0D1; }
.ops-comm-kpi-label { font-size:12.5px; font-weight:700; color:#4D5E58; }
.ops-comm-kpi-val { font-size:22px; font-weight:800; color:#113B2B; font-variant-numeric:tabular-nums; word-break:break-word; }
.ops-comm-kpi-sub { font-size:12px; color:#697A74; }
.ops-comm-filter-strip { display:flex; flex-wrap:wrap; align-items:center; gap:8px; }
.ops-comm-filter-strip .ops-input, .ops-comm-filter-strip .ops-select { min-height:38px; border-radius:10px; }
.ops-comm-filter-search { flex:1 1 220px; min-width:180px; }
.ops-comm-unit-note { margin-left:auto; font-size:12px; color:#697A74; font-weight:600; }
.ops-comm-table-card { background:#FFFFFF; border:1px solid #E2E7E4; border-radius:14px; overflow:hidden; }
.ops-comm-table-scroll { width:100%; overflow-x:auto; }
.ops-comm-monthly-table { width:100%; border-collapse:collapse; font-size:13.5px; font-variant-numeric:tabular-nums; min-width:740px; }
.ops-comm-monthly-table thead th { background:#113B2B; color:#FFFFFF; font-weight:700; padding:12px 14px; text-align:left; font-size:12.5px; white-space:nowrap; }
.ops-comm-monthly-table tbody td { padding:13px 14px; border-bottom:1px solid #EDF1EF; vertical-align:middle; }
.ops-comm-monthly-table tbody tr { cursor:pointer; transition:background 0.12s; }
.ops-comm-monthly-table tbody tr:hover { background:#F7FAF8; }
.ops-comm-monthly-table tfoot td { padding:13px 14px; font-weight:800; background:#F8FAF9; border-top:1px solid #DCE3DF; color:#113B2B; }
.ops-comm-num { text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap; }
.ops-comm-staff-name { font-weight:800; color:#113B2B; display:block; }
.ops-comm-staff-branch { font-size:12px; color:#697A74; display:block; margin-top:2px; }
.ops-comm-status-pill { display:inline-flex; align-items:center; justify-content:center; padding:5px 12px; border-radius:999px; font-size:12.5px; font-weight:700; white-space:nowrap; }
.ops-comm-status-pill.is-mint { background:#EAF4EE; color:#113B2B; }
.ops-comm-status-pill.is-locked { background:#113B2B; color:#FFFFFF; }
.ops-comm-status-pill.is-amber { background:#FEF3C7; color:#92400E; }
.ops-comm-status-pill.is-neutral { background:#F1F4F2; color:#4D5E58; }
.ops-comm-chevron-btn { border:0; background:transparent; color:#5C6B66; font-size:18px; font-weight:700; cursor:pointer; padding:4px 8px; }
.ops-comm-amber-bar { background:#FEF3C7; border:1px solid #FDE68A; color:#92400E; border-radius:12px; padding:12px 15px; font-size:13.5px; font-weight:600; }
.ops-comm-mobile-list { display:none; flex-direction:column; gap:10px; }
.ops-comm-mobile-card { background:#FFFFFF; border:1px solid #E2E7E4; border-radius:14px; padding:14px; display:flex; flex-direction:column; gap:10px; cursor:pointer; }
.ops-comm-mobile-card-top { display:flex; align-items:flex-start; justify-content:space-between; gap:8px; }
.ops-comm-mobile-metrics { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:8px; padding-top:10px; border-top:1px solid #EDF1EF; }
.ops-comm-mobile-m-lbl { font-size:11.5px; color:#697A74; }
.ops-comm-mobile-m-val { font-size:14px; font-weight:800; color:#113B2B; font-variant-numeric:tabular-nums; margin-top:2px; }
.ops-comm-mobile-footer { display:none; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; }
.ops-comm-policy-grid { display:grid; grid-template-columns:280px minmax(0,1fr); gap:14px; align-items:start; }
.ops-comm-policy-sidebar { background:#FFFFFF; border:1px solid #E2E7E4; border-radius:14px; padding:14px; display:flex; flex-direction:column; gap:10px; }
.ops-comm-policy-staff-btn { width:100%; text-align:left; background:#FFFFFF; border:1px solid #E2E7E4; border-radius:12px; padding:10px 12px; display:flex; align-items:center; justify-content:space-between; gap:8px; cursor:pointer; }
.ops-comm-policy-staff-btn.is-active { background:#EAF4EE; border-color:#113B2B; }
.ops-comm-policy-editor { background:#FFFFFF; border:1px solid #E2E7E4; border-radius:14px; padding:18px; display:flex; flex-direction:column; gap:16px; }
.ops-comm-policy-tier-row { display:grid; grid-template-columns:1.2fr 1.2fr 1fr 0.7fr auto; gap:8px; align-items:center; }
.ops-comm-policy-cards-3 { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:10px; }
.ops-comm-policy-mini-card { border:1px solid #E2E7E4; border-radius:12px; padding:12px; background:#FAFBF9; display:flex; flex-direction:column; gap:6px; }
.ops-comm-preview-bar { background:#EAF4EE; border:1px solid #C6E0D1; border-radius:12px; padding:14px 16px; display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px; }
.ops-comm-my-wrap { max-width:560px; width:100%; margin:0 auto; display:flex; flex-direction:column; gap:12px; }
.ops-comm-my-bar-2 { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; }
.ops-comm-my-kpi-card { background:#FFFFFF; border:1px solid #E2E7E4; border-radius:14px; padding:14px 16px; display:flex; flex-direction:column; gap:8px; }
.ops-comm-progress-track { width:100%; height:9px; background:#E5ECE8; border-radius:999px; overflow:hidden; }
.ops-comm-progress-fill { height:100%; background:#2E8B57; border-radius:999px; transition:width 0.2s; }
.ops-comm-my-order-card { background:#FFFFFF; border:1px solid #E2E7E4; border-radius:14px; padding:13px 15px; display:flex; align-items:center; justify-content:space-between; gap:10px; cursor:pointer; }
.ops-comm-adj-card { background:#FFFFFF; border:1px solid #FDE68A; border-left:4px solid #D97706; border-radius:12px; padding:12px 14px; display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px; }
@media (max-width: 900px) {
  .ops-comm-kpi-grid-4 { grid-template-columns:repeat(2,minmax(0,1fr)); }
  .ops-comm-policy-grid { grid-template-columns:1fr; }
  .ops-comm-policy-cards-3 { grid-template-columns:1fr; }
  .ops-comm-policy-tier-row { grid-template-columns:1fr 1fr; }
}
@media (max-width: 720px) {
  .ops-comm-table-card { display:none; }
  .ops-comm-mobile-list { display:flex; }
  .ops-comm-mobile-footer { display:grid; }
  .ops-comm-hero-actions { display:none; }
}
`;

function ensureScopedStyles(doc, rootEl) {
  if (!doc) return;
  if (doc.getElementById && doc.getElementById(V695_STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = V695_STYLE_ID;
  style.textContent = V695_SCOPED_CSS;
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
  } else if (kind === 'unlock') {
    addPath('M6 9V6.5a4 4 0 0 1 7.6-1.6M5 9h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z');
  } else if (kind === 'chevron') {
    addPath('M7.5 5l5 5-5 5');
  }
  return svg;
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

function isSalesOnlyActor(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || actor.isFounder === true
    || actor.isManager === true
    || actor.isAccountant === true
    || actor.isStrictAccountant === true
    || actor.isGeneralAccountant === true
    || actor.canViewAllBranches === true
    || actor.canLockOrder === true
    || actor.canApproveCommission === true
  ) {
    return false;
  }
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  if (['super_admin', 'admin', 'founder', 'director', 'agm', 'manager', 'ops_manager', 'team_lead', 'accountant', 'ops_accountant', 'accountant_general'].includes(role)) {
    return false;
  }
  return Boolean(actor.isSales === true || role === 'sales' || role === '' || actor.pilotPersonaActive === 'sales');
}

function canActorManagePeriodAndPolicy(actor = {}, monthlyRes = null) {
  if (!actor || typeof actor !== 'object' || actor.isPersonaReadOnly === true) return false;
  if (monthlyRes && typeof monthlyRes.canLockPeriod === 'boolean') return monthlyRes.canLockPeriod;
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true || actor.isFounder === true) return true;
  if (actor.isGeneralAccountant === true || actor.isStrictAccountant === true || actor.canMutateFinanceVouchers === true) return true;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return ['super_admin', 'founder', 'accountant', 'ops_accountant', 'accountant_general'].includes(role);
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
  // #7.5 Independent Lock vs Commission: NEVER couple isLocked to approvalStatus!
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

  if (existing && typeof existing === 'object') {
    return {
      policyId: String(existing.policyId || existing.id || ''),
      version: Math.max(1, Number(existing.version) || 1),
      effectiveFrom: String(existing.effectiveFrom || '2027-01-01').slice(0, 10),
      effectiveTo: existing.effectiveTo ? String(existing.effectiveTo).slice(0, 10) : '',
      staffId: defaultStaffId,
      staffName: defaultStaffName,
      salesEmail: defaultEmail,
      kpiTargetVnd: existing.kpiTargetVnd ? String(existing.kpiTargetVnd) : '',
      kpiBonusPct: Number(existing.kpiBonusPct ?? 5),
      kpiPenaltyEnabled: existing.kpiPenaltyEnabled === true,
      kpiPenaltyPct: Number(existing.kpiPenaltyPct ?? 5),
      retentionPct: Number(existing.retentionPct ?? 0),
      profitTiers: Array.isArray(existing.profitTiers)
        ? existing.profitTiers.map((t) => ({
            label: String(t.label || ''),
            customerSource: String(t.customerSource || 'self_found'),
            minProfitVnd: String(t.minProfitVnd ?? 0),
            maxProfitVnd: t.maxProfitVnd === null || t.maxProfitVnd === undefined ? '' : String(t.maxProfitVnd),
            ratePct: String(t.ratePct ?? '')
          }))
        : [],
      mentorshipConfigs: Array.isArray(existing.mentorshipConfigs)
        ? existing.mentorshipConfigs.map((m) => ({
            mentorStaffId: String(m.mentorStaffId || '').toUpperCase(),
            menteeStaffId: String(m.menteeStaffId || '').toUpperCase(),
            startDate: String(m.startDate || todayIso()).slice(0, 10),
            firstYearRatePct: String(m.firstYearRatePct ?? 10),
            minMonthlyProfitVnd: String(m.minMonthlyProfitVnd ?? 6000000)
          }))
        : [],
      notes: String(existing.notes || '')
    };
  }
  // Never pre-fill default 15/20/25% when a staff has not configured a policy yet
  return {
    policyId: '',
    version: 1,
    effectiveFrom: '2027-01-01',
    effectiveTo: '',
    staffId: defaultStaffId,
    staffName: defaultStaffName,
    salesEmail: defaultEmail,
    kpiTargetVnd: '',
    kpiBonusPct: 5,
    kpiPenaltyEnabled: false,
    kpiPenaltyPct: 5,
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
        baseProfit: missingNet ? null : Math.max(0, Number(o.baseProfit) || 0),
        missingNet,
        eligibilityStatus: missingNet ? 'missing_net' : 'eligible',
        eligibilityLabel: missingNet ? 'Thiếu NET' : 'Đủ tiền · chờ chốt',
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
      statusCode = 'INSUFFICIENT_DATA';
      statusLabel = 'Chưa đủ dữ liệu';
    } else if (staffMissing > 0 && !hasAnyValid) {
      statusCode = 'MISSING_NET';
      statusLabel = 'Thiếu NET';
    } else if (staffMissing > 0) {
      statusCode = 'MISSING_NET';
      statusLabel = 'Thiếu NET';
    }

    const rowComm = hasRule && hasAnyValid ? staffComm : null;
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
      kpiPct: null,
      appliedRatePct: null,
      projectedCommission: rowComm,
      eligibleCommission: rowComm,
      fullTierCommission: rowComm,
      alreadyCreditedCommission: 0,
      catchUpDelta: rowComm,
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

  return {
    ok: true,
    ym,
    periodKey: ym,
    periodStatus: 'OPEN',
    projectedCommission,
    eligibleCommission,
    yearEndRetention,
    estimatedPayout,
    summary: {
      projectedCommission,
      eligibleCommission,
      yearEndRetention,
      estimatedPayout,
      lockedCommission: 0,
      paidCommission: 0,
      totalEligibleProfitVnd,
      totalBaseCommissionVnd: eligibleCommission,
      totalBonusVnd: 0,
      totalPenaltyVnd: 0,
      totalBonusPenaltyNetVnd: 0,
      missingNetOrdersCount,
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

function statusPillClass(statusCode) {
  if (statusCode === 'LOCKED') return 'is-locked';
  if (statusCode === 'READY_TO_LOCK') return 'is-mint';
  if (statusCode === 'MISSING_NET') return 'is-amber';
  return 'is-neutral';
}

export async function renderOpsCommissionView(hostEl, ctx, params = {}) {
  const doc = ctx.doc || document;
  const actor = ctx.actor || {};
  const salesPrivate = isSalesOnlyActor(actor);
  const canViewAllBranches = actor.canViewAllBranches === true || actor.isSuperAdmin === true || actor.isAccountant === true || actor.isFounderViewer === true || actor.isFounder === true;
  const canMutate = canActorMutateFinanceVouchers(actor);

  let destroyed = false;
  let activeModalBackdrop = null;
  let boardResponse = null;
  let monthlyResponse = null;
  let busyOrderCode = '';
  let busyLockPeriod = false;
  let busyAdjustmentId = '';

  // Top-level screen tab for Admin/Founder/Accountant/Manager: 'monthly' | 'policy' | 'payroll'
  const rawScreenParam = String(params?.screen || params?.view || params?.tab || '').trim().toLowerCase();
  let activeScreen = rawScreenParam === 'policy'
    ? 'policy'
    : (rawScreenParam === 'payroll' ? 'payroll' : 'monthly');

  // Legacy order-level reconciliation tab (preserved 100% for Dashboard drill-down & v6.8.29 tests)
  const rawInitTab = String(params?.status || params?.commissionTab || params?.tab || '').trim().toLowerCase();
  const normalizedInitTab = rawInitTab === 'waiting' || rawInitTab === 'pending_commission'
    ? 'pending'
    : (rawInitTab === 'locked' ? 'approved' : rawInitTab);
  let activeTab = ['pending', 'approved', 'paid', 'policy'].includes(normalizedInitTab) ? normalizedInitTab : 'approved';
  if (activeTab === 'policy') activeScreen = 'policy';
  let filterOpen = false;

  // Sales Screen 3 ("Hoa hồng của tôi") order filter: 'all' | 'eligible' | 'pending'
  let myOrdersFilter = 'all';

  // Policy config state (Screen 2: "Cách tính hoa hồng")
  let policiesLoaded = false;
  let policiesLoading = false;
  let savingPolicy = false;
  let previewingPolicy = false;
  let policyHistoryOpen = false;
  let policiesList = [];
  let selectedPolicyStaffId = 'ALL';
  let policySidebarSearch = '';
  let policySidebarBranch = '';
  let policySampleProfitVnd = 40000000;
  let policyPreviewResult = null;
  let policyDraft = createPolicyDraftForStaff(null, { staffId: 'ALL', staffName: 'Quy chế chung' });

  // v6.8.25: 6-Pillar 2027 dry-run simulation state
  let sim2027Loading = false;
  let sim2027Result = null;
  let sim2027Error = '';

  const now = new Date();
  const defaultMonth = params?.ym !== undefined
    ? String(params.ym)
    : (params?.month !== undefined
      ? String(params.month)
      : `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`);

  const initialBranch = params?.branchCode !== undefined
    ? String(params.branchCode || '').trim()
    : (params?.branch !== undefined
      ? String(params.branch || '').trim()
      : (canViewAllBranches ? '' : String(actor.branchCode || actor.branch || '').trim()));

  const filters = {
    month: defaultMonth,
    branch: initialBranch,
    statusFilter: 'ALL',
    salesEmail: params?.salesEmail || '',
    lockFilter: 'all',
    query: ''
  };

  const pageState = createOpsPageSizeState({ defaultSize: '10', batchSize: 100 });

  hostEl.innerHTML = '';
  ensureScopedStyles(doc, hostEl);
  const root = el(doc, 'div', 'ops-comm-page');
  hostEl.appendChild(root);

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

  function openStaffDetailModal(row) {
    closeModal();
    const mountTarget = ctx.rootEl || hostEl;
    const backdrop = el(doc, 'div', 'ops-modal-backdrop');
    backdrop.setAttribute('data-modal', 'staff-commission-detail');
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeModal();
    });

    const modal = el(doc, 'div', 'ops-modal');
    modal.style.maxWidth = '720px';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-label', `Chi tiết hoa hồng ${row.staffName}`);

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(doc, 'h3', 'ops-modal-title', `${row.staffName}${row.staffId ? ` · ${row.staffId}` : ''}`));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.setAttribute('aria-label', 'Đóng');
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const basisBox = el(doc, 'div', 'ops-comm-preview-bar');
    const basisLeft = el(doc, 'div', '');
    basisLeft.append(
      el(doc, 'div', 'ops-comm-kpi-label', `Căn cứ tính (${row.policySourceLabel || 'Chưa khai báo'})`),
      el(
        doc,
        'div',
        'ops-help',
        row.appliedRatePct !== null && row.appliedRatePct !== undefined
          ? `Bậc áp dụng toàn phần: ${row.appliedRatePct}% · LN đủ ĐK: ${formatVnd(row.eligibleProfitVnd)} · Đã ghi nhận trước đó: ${formatVnd(row.alreadyCreditedCommission || 0)} · Bù chênh lệch tăng bậc: ${formatVnd(row.catchUpDelta ?? row.fullTierCommission ?? 0)}`
          : 'Nhân viên chưa có quy chế áp dụng hoặc toàn bộ đơn đang thiếu NET (tuyệt đối không áp mặc định 15/20/25%).'
      )
    );
    basisBox.appendChild(basisLeft);
    basisBox.appendChild(el(doc, 'span', `ops-comm-status-pill ${statusPillClass(row.statusCode)}`, row.statusLabel || 'Chờ chốt'));

    const ordersList = Array.isArray(row.orders) ? row.orders : [];
    const listWrap = el(doc, 'div', 'ops-form-stack');
    listWrap.style.marginTop = '12px';
    listWrap.appendChild(el(doc, 'div', 'ops-label', `Danh sách đơn hàng trong kỳ (${ordersList.length} đơn)`));

    if (!ordersList.length) {
      listWrap.appendChild(el(doc, 'div', 'ops-fin-empty', 'Không có đơn hàng nào trong kỳ này.'));
    } else {
      for (const ord of ordersList) {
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

    const foot = el(doc, 'div', 'ops-fin-modal-actions');
    const closeBtn = el(doc, 'button', 'ops-comm-btn is-sm', 'Đóng');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', closeModal);
    foot.appendChild(closeBtn);

    modal.append(head, basisBox, listWrap, foot);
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
        if (typeof ctx.client?.lockCommissionPeriod === 'function') {
          await ctx.client.lockCommissionPeriod({ periodKey: filters.month, note: String(ta.value || '').trim() });
        } else if (typeof ctx.client?._request === 'function') {
          await ctx.client._request('/api/ops-commissions', {
            method: 'POST',
            body: { action: 'lock_period', periodKey: filters.month, note: String(ta.value || '').trim() }
          });
        } else {
          throw new Error('Chưa kết nối API chốt kỳ hoa hồng.');
        }
        closeModal();
        ctx.onToast?.(`Đã chốt kỳ hoa hồng ${formatMonthLabelVi(filters.month)} (không tự phát sinh phiếu chi).`, 'success');
        await loadBoard();
      } catch (err) {
        errBox.textContent = err?.message || 'Không thể chốt kỳ hoa hồng.';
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

  async function openMyPolicyModal() {
    if (!policiesLoaded) {
      await loadPolicies();
    }
    closeModal();
    const mountTarget = ctx.rootEl || hostEl;
    const backdrop = el(doc, 'div', 'ops-modal-backdrop');
    backdrop.setAttribute('data-modal', 'my-commission-policy');
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeModal();
    });

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-label', 'Chi tiết quy chế hoa hồng của tôi');

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(doc, 'h3', 'ops-modal-title', 'Chi tiết quy chế của tôi'));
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
        'Hiện chưa có quy chế tỷ lệ hoa hồng được khai báo riêng cho tài khoản này (hệ thống không áp mặc định 15/20/25%).'
      ));
    } else {
      bodyWrap.appendChild(el(doc, 'div', 'ops-help', `Áp dụng từ: ${formatIsoToDdMmYyyy(ownPolicy.effectiveFrom)} · Phiên bản v${ownPolicy.version || 1}`));
      for (const t of ownPolicy.profitTiers) {
        const rangeTxt = t.maxProfitVnd
          ? `${formatNumberPlain(t.minProfitVnd)}đ – ${formatNumberPlain(t.maxProfitVnd)}đ`
          : `Từ ${formatNumberPlain(t.minProfitVnd)}đ trở lên`;
        bodyWrap.appendChild(el(doc, 'div', 'ops-comm-policy-mini-card', `${t.label || 'Mức lợi nhuận'}: ${rangeTxt} -> ${t.ratePct}%`));
      }
      bodyWrap.appendChild(el(doc, 'div', 'ops-help', `Giữ lại cuối năm: ${Number(ownPolicy.retentionPct || 0)}% · Thưởng vượt KPI: ${Number(ownPolicy.kpiBonusPct || 0)}%`));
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

  async function handleExportMonthlyExcel() {
    const monthlyData = getEffectiveMonthlyData();
    try {
      const xlsxMod = await import('../../utils/OpsXlsxBuilder.js');
      const staffRows = (monthlyData.rows || []).map((r) => ({
        staffId: r.staffId || '',
        staffName: r.staffName || '',
        branchLabel: r.branchLabel || r.branchCode || '',
        eligibleProfitVnd: r.eligibleProfitVnd ?? '',
        kpiPct: r.kpiPct !== null && r.kpiPct !== undefined ? `${r.kpiPct}%` : '—',
        fullTierCommission: r.fullTierCommission ?? '',
        bonusPenaltyNetVnd: r.bonusPenaltyNetVnd ?? '',
        retentionAmount: r.retentionAmount ?? '',
        netPayout: r.netPayout ?? '',
        statusLabel: r.statusLabel || ''
      }));
      const orderRows = [];
      for (const r of (monthlyData.rows || [])) {
        for (const o of (r.orders || [])) {
          orderRows.push({
            staffId: r.staffId || '',
            staffName: r.staffName || '',
            orderCode: o.orderCode || '',
            guestRepName: o.guestRepName || '',
            baseProfit: o.baseProfit ?? '',
            appliedRatePct: o.appliedRatePct ?? '',
            estimatedCommissionVnd: o.estimatedCommissionVnd ?? '',
            eligibilityLabel: o.eligibilityLabel || ''
          });
        }
      }
      const bytes = xlsxMod.buildOpsWorkbookXlsx({
        canViewFinancialColumns: true,
        canViewNet: true,
        canViewCommission: true,
        sheets: [
          {
            name: `HoaHong_${filters.month || 'Thang'}`,
            columns: [
              { key: 'staffId', header: 'Mã NV', type: 'string', width: 12 },
              { key: 'staffName', header: 'Nhân viên', type: 'string', width: 22 },
              { key: 'branchLabel', header: 'Văn phòng', type: 'string', width: 16 },
              { key: 'eligibleProfitVnd', header: 'LN đủ ĐK', type: 'number', width: 16 },
              { key: 'kpiPct', header: 'KPI', type: 'string', width: 10 },
              { key: 'fullTierCommission', header: 'Hoa hồng', type: 'number', width: 16 },
              { key: 'bonusPenaltyNetVnd', header: 'Thưởng / phạt', type: 'number', width: 14 },
              { key: 'retentionAmount', header: 'Giữ lại', type: 'number', width: 14 },
              { key: 'netPayout', header: 'Thực nhận', type: 'number', width: 16 },
              { key: 'statusLabel', header: 'Trạng thái', type: 'string', width: 18 }
            ],
            rows: staffRows
          },
          {
            name: 'ChiTietDon',
            columns: [
              { key: 'staffId', header: 'Mã NV', type: 'string', width: 12 },
              { key: 'staffName', header: 'Nhân viên', type: 'string', width: 22 },
              { key: 'orderCode', header: 'Mã đơn', type: 'string', width: 18 },
              { key: 'guestRepName', header: 'Khách đại diện', type: 'string', width: 22 },
              { key: 'baseProfit', header: 'Lợi nhuận đơn', type: 'number', width: 16 },
              { key: 'appliedRatePct', header: 'Tỷ lệ %', type: 'number', width: 10 },
              { key: 'estimatedCommissionVnd', header: 'Hoa hồng dự tính', type: 'number', width: 16 },
              { key: 'eligibilityLabel', header: 'Trạng thái', type: 'string', width: 18 }
            ],
            rows: orderRows
          }
        ]
      });
      if (typeof Blob !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
        const url = URL.createObjectURL(blob);
        const a = doc.createElement('a');
        a.href = url;
        a.download = `BangHoaHong_${String(filters.month || 'thang').replace(/[^0-9A-Za-z_-]/g, '')}.xlsx`;
        doc.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      ctx.onToast?.(`Đã xuất file Excel Bảng hoa hồng ${formatMonthLabelVi(filters.month)}.`, 'success');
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
      if (typeof ctx.client?.reviewCommissionAdjustment === 'function') {
        await ctx.client.reviewCommissionAdjustment({ adjustmentDocId: id, adjustmentId: adj.adjustmentId, decision });
      } else if (typeof ctx.client?._request === 'function') {
        await ctx.client._request('/api/ops-commissions', {
          method: 'POST',
          body: { action: 'review_adjustment', adjustmentDocId: id, adjustmentId: adj.adjustmentId, decision }
        });
      }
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
      if (typeof ctx.client?._request === 'function') {
        await ctx.client._request('/api/ops-commissions', {
          method: 'POST',
          body: {
            action: 'create_adjustment',
            periodKey: variance.periodKey || filters.month,
            staffId: variance.staffId,
            orderCode: variance.orderCode,
            recomputedCommission: variance.recomputedCommission,
            reason: variance.reason
          }
        });
      }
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
      kpiTargetVnd: String(policyDraft.kpiTargetVnd || '').trim()
        ? Math.max(0, Math.round(Number(String(policyDraft.kpiTargetVnd).replace(/\D/g, '')) || 0))
        : null,
      kpiBonusPct: Math.max(0, Math.min(50, Number(policyDraft.kpiBonusPct) || 0)),
      kpiPenaltyEnabled: policyDraft.kpiPenaltyEnabled === true,
      kpiPenaltyPct: Math.max(0, Math.min(50, Number(policyDraft.kpiPenaltyPct) || 0)),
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
          firstYearRatePct: Math.max(0, Math.min(100, Number(m.firstYearRatePct ?? 10) || 10)),
          minMonthlyProfitVnd: Math.max(0, Math.round(Number(String(m.minMonthlyProfitVnd ?? '6000000').replace(/\D/g, '')) || 6000000)),
          calculationEnabled: false,
          note: 'Chỉ lưu cấu hình, chưa tự tính tiền do chờ chốt 4 quy tắc ngưỡng'
        })),
      notes: String(policyDraft.notes || '').trim()
    };
  }

  async function loadPolicies() {
    if (!ctx.client || typeof ctx.client.getCommissionPolicies !== 'function') {
      policiesLoaded = true;
      return;
    }
    policiesLoading = true;
    render();
    try {
      const res = await ctx.client.getCommissionPolicies({});
      if (destroyed) return;
      policiesList = Array.isArray(res?.policies) ? res.policies : (Array.isArray(res?.items) ? res.items : []);
      const matched = policiesList.find((p) => String(p.staffId || 'ALL').toUpperCase() === selectedPolicyStaffId)
        || (selectedPolicyStaffId === 'ALL' ? policiesList[0] : null);
      if (matched) {
        policyDraft = createPolicyDraftForStaff(matched, { staffId: selectedPolicyStaffId });
      }
      policiesLoaded = true;
    } catch (err) {
      if (destroyed) return;
      ctx.onToast?.(`Chưa tải được cấu hình chính sách: ${err?.message || 'Lỗi máy chủ'}`, 'warn');
      policiesLoaded = true;
    } finally {
      policiesLoading = false;
      if (!destroyed) render();
    }
  }

  async function handlePreviewPolicy() {
    if (previewingPolicy) return;
    const payload = buildPolicyPayloadFromDraft();
    previewingPolicy = true;
    render();
    try {
      let res = null;
      if (typeof ctx.client?.previewCommissionPolicy === 'function') {
        res = await ctx.client.previewCommissionPolicy({
          staffId: payload.staffId,
          policy: payload,
          sampleProfitVnd: policySampleProfitVnd
        });
      } else if (typeof ctx.client?._request === 'function') {
        res = await ctx.client._request('/api/ops-commissions', {
          method: 'POST',
          body: { action: 'preview_policy', staffId: payload.staffId, policy: payload, sampleProfitVnd: policySampleProfitVnd }
        });
      } else {
        // Pure local preview fallback when client mock omits previewCommissionPolicy
        const tiers = [...(payload.profitTiers || [])].sort((a, b) => a.minProfitVnd - b.minProfitVnd);
        if (!tiers.length) {
          res = { ok: true, dryRun: true, persisted: false, preview: { ok: false, status: 'INSUFFICIENT_DATA', statusLabel: 'Chưa đủ dữ liệu', fullTierCommission: null } };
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
    const canEdit = canActorManagePeriodAndPolicy(actor, monthlyResponse);
    if (!canEdit || savingPolicy) return;
    if (!ctx.client || typeof ctx.client.saveCommissionPolicy !== 'function') {
      ctx.onToast?.('Chưa kết nối API lưu chính sách hoa hồng.', 'error');
      return;
    }
    savingPolicy = true;
    render();
    try {
      const payload = buildPolicyPayloadFromDraft();
      // Bump version if saving a new revision for an existing policy
      if (!payload.policyId) {
        const existingVersions = policiesList
          .filter((p) => String(p.staffId || 'ALL').toUpperCase() === payload.staffId)
          .map((p) => Number(p.version) || 1);
        if (existingVersions.length > 0 && payload.version <= Math.max(...existingVersions)) {
          payload.version = Math.max(...existingVersions) + 1;
        }
      }
      await ctx.client.saveCommissionPolicy(payload);
      ctx.onToast?.(`Đã lưu phiên bản quy chế v${payload.version} cho ${payload.staffId}.`, 'success');
      await loadPolicies();
      await loadBoard();
    } catch (err) {
      ctx.onToast?.(`Lưu chính sách thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
    } finally {
      savingPolicy = false;
      if (!destroyed) render();
    }
  }

  async function handleRunSimulation2027() {
    if (sim2027Loading) return;
    sim2027Loading = true;
    sim2027Error = '';
    render();
    try {
      let res = null;
      if (ctx.client && typeof ctx.client.simulateCommission2027 === 'function') {
        res = await ctx.client.simulateCommission2027({ mode: 'simulation' });
      } else if (ctx.client && typeof ctx.client._request === 'function') {
        res = await ctx.client._request('/api/ops-commissions', {
          method: 'POST',
          body: { action: 'simulate_commission_2027', mode: 'simulation' }
        });
      } else {
        throw new Error('Chưa kết nối API chạy thử hoa hồng 2027.');
      }
      if (destroyed) return;
      sim2027Result = res || null;
      ctx.onToast?.('Đã chạy xong bộ dữ liệu giả nghiệm thu hoa hồng 2027 (6 trụ cột).', 'success');
    } catch (err) {
      if (destroyed) return;
      sim2027Error = err?.message || 'Không thể chạy thử bộ dữ liệu giả 2027.';
      ctx.onToast?.(sim2027Error, 'error');
    } finally {
      sim2027Loading = false;
      if (!destroyed) render();
    }
  }

  function buildCommission2027TableSection(rows, meta = {}) {
    const sec = el(doc, 'section', 'ops-card ops-form-stack');
    sec.setAttribute('data-panel', 'commission-2027-matrix');

    const headRow = el(doc, 'div', 'ops-fin-card-top');
    const titleWrap = el(doc, 'div', '');
    titleWrap.append(
      el(doc, 'h2', 'ops-section-title', 'Bảng đối soát Hoa hồng 6 Trụ cột 2027'),
      el(
        doc,
        'p',
        'ops-help',
        meta.dryRun !== false
          ? `Chế độ chạy thử nghiệm thu (Kỳ chi: ${meta.payoutPeriod || '2027-02'}) — Chỉ bật tính thật 2027 sau khi Kế toán nghiệm thu bộ dữ liệu giả.`
          : `Chế độ tính thật 2027 (Kỳ chi: ${meta.payoutPeriod || '—'}) — Kế toán đã xác nhận nghiệm thu.`
      )
    );
    headRow.appendChild(titleWrap);
    sec.appendChild(headRow);

    if (sim2027Error) {
      sec.appendChild(el(doc, 'div', 'ops-alert ops-alert-red', sim2027Error));
    }

    const tableWrap = el(doc, 'div', 'ops-table-wrap');
    const table = el(doc, 'table', 'ops-table');
    table.setAttribute('data-commission-2027-table', 'true');
    const thead = doc.createElement('thead');
    const htr = doc.createElement('tr');
    [
      'Mã NV',
      'Quy chế',
      'Tháng đặt',
      'Lợi nhuận đơn',
      'Nhóm KPI / Bậc toàn phần',
      'Thưởng vượt / Hướng dẫn / QL VP',
      'Giữ lại 5%',
      'Thực chi kỳ này',
      'Truy lĩnh / Điều chỉnh kỳ sau',
      'Trạng thái'
    ].forEach((colLabel) => {
      htr.appendChild(el(doc, 'th', '', colLabel));
    });
    thead.appendChild(htr);
    table.appendChild(thead);

    const tbody = doc.createElement('tbody');
    for (const r of rows) {
      const tr = doc.createElement('tr');
      tr.setAttribute('data-staff-id', String(r.staffId || ''));
      const kpiAndTier = [r.kpiGroup || 'NO_KPI', r.tierLabel || (r.tierRatePct !== null && r.tierRatePct !== undefined ? `${r.tierRatePct}%` : '—')].join(' · ');
      const bonusSummary = [
        `Vượt: ${formatVnd(r.kpiBonusVnd || 0)}`,
        `HD: ${formatVnd(r.mentorBonusVnd || 0)}`,
        `QLVP: ${formatVnd(r.branchManagerBonusVnd || 0)}`
      ].join(' / ');
      const retroAndAdj = (Number(r.retroactiveAdjustmentVnd) || 0) + (Number(r.nextPeriodAdjustmentVnd) || 0);
      const statusText = r.statusLabel || 'Chưa có quy tắc';
      const isAlertStatus = ['RULE_MISSING', 'PENDING_CONFIRMATION', 'PENDING_DIRECTOR_DECISION'].includes(String(r.statusCode || ''));

      tr.appendChild(el(doc, 'td', '', `${r.staffId || '—'}${r.staffName ? ` · ${r.staffName}` : ''}`));
      tr.appendChild(el(doc, 'td', '', r.regimeLabel || (r.regime === 'LEGACY_2026' ? '2026 cũ' : '2027 mới')));
      tr.appendChild(el(doc, 'td', '', r.bookingMonth || '—'));
      tr.appendChild(el(doc, 'td', '', r.orderProfitVnd !== null && r.orderProfitVnd !== undefined ? formatVnd(r.orderProfitVnd) : '—'));
      tr.appendChild(el(doc, 'td', '', kpiAndTier));
      tr.appendChild(el(doc, 'td', '', bonusSummary));
      tr.appendChild(el(doc, 'td', '', r.retained5PctVnd !== null && r.retained5PctVnd !== undefined ? formatVnd(r.retained5PctVnd) : '—'));
      tr.appendChild(el(doc, 'td', '', r.netPayableThisPeriodVnd !== null && r.netPayableThisPeriodVnd !== undefined ? formatVnd(r.netPayableThisPeriodVnd) : '—'));
      tr.appendChild(el(doc, 'td', '', formatVnd(retroAndAdj)));
      const tdStatus = doc.createElement('td');
      tdStatus.appendChild(el(doc, 'span', `ops-fin-pill-tag ${isAlertStatus ? 'is-peach' : 'is-mint'}`, statusText));
      tr.appendChild(tdStatus);
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    tableWrap.appendChild(table);
    sec.appendChild(tableWrap);

    if (Array.isArray(meta.adjustments) && meta.adjustments.length > 0) {
      const adjBox = el(doc, 'div', 'ops-alert ops-alert-amber');
      adjBox.appendChild(el(
        doc,
        'div',
        '',
        `Điều chỉnh kỳ sau (đơn hủy sau khi khóa kỳ): ${meta.adjustments.map((a) => `${a.orderCode} (${a.staffId}): ${formatVnd(a.deltaCommissionVnd)}`).join(' · ')}`
      ));
      sec.appendChild(adjBox);
    }

    return sec;
  }

  async function loadBoard() {
    if (destroyed) return;
    root.innerHTML = '<div class="ops-loading-box">Đang tải bảng hoa hồng tháng & đối soát kỳ...</div>';
    try {
      const reqFilter = {};
      if (filters.month) {
        reqFilter.month = filters.month;
        reqFilter.ym = filters.month;
      }
      if (filters.branch) {
        reqFilter.branch = filters.branch;
        reqFilter.branchCode = filters.branch;
      }
      if (filters.salesEmail) reqFilter.salesEmail = filters.salesEmail;

      const tasks = [];
      if (typeof ctx.client?.getCommissionBoard === 'function') {
        tasks.push(ctx.client.getCommissionBoard(reqFilter).catch((e) => ({ _error: e })));
      } else {
        tasks.push(Promise.resolve(null));
      }
      if (typeof ctx.client?.getMonthlyCommissionBoard === 'function') {
        tasks.push(ctx.client.getMonthlyCommissionBoard(reqFilter).catch(() => null));
      } else {
        tasks.push(Promise.resolve(null));
      }

      const [boardRes, monthlyRes] = await Promise.all(tasks);
      if (destroyed) return;
      if (boardRes && boardRes._error && !monthlyRes) {
        throw boardRes._error;
      }
      boardResponse = (boardRes && !boardRes._error) ? boardRes : null;
      monthlyResponse = monthlyRes && monthlyRes.ok ? monthlyRes : null;
      render();
    } catch (err) {
      if (destroyed) return;
      root.innerHTML = '';
      const errBox = el(doc, 'div', 'ops-alert ops-alert-red', `Không thể tải bảng hoa hồng: ${err?.message || 'Lỗi kết nối máy chủ'}`);
      const retryBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Thử lại');
      retryBtn.type = 'button';
      retryBtn.addEventListener('click', () => loadBoard());
      root.append(errBox, retryBtn);
    }
  }

  /* ==================== SCREEN 3: SALES PRIVATE VIEW ("Hoa hồng của tôi" — img_31) ==================== */
  function renderSalesPrivateScreen(monthlyData) {
    root.setAttribute('data-comm-screen', 'my_commission');
    const wrap = el(doc, 'div', 'ops-comm-my-wrap');

    wrap.appendChild(el(doc, 'div', 'ops-comm-breadcrumb', '\u2039 Tài chính'));
    wrap.appendChild(el(doc, 'h1', 'ops-comm-hero-title', 'Hoa hồng của tôi'));

    // Month picker + Chi tiết quy chế
    const bar2 = el(doc, 'div', 'ops-comm-my-bar-2');
    const mInp = doc.createElement('input');
    mInp.type = 'month';
    mInp.className = 'ops-input';
    mInp.value = filters.month;
    mInp.setAttribute('aria-label', 'Chọn tháng');
    mInp.addEventListener('change', () => {
      filters.month = mInp.value;
      loadBoard();
    });
    const policyDetailBtn = el(doc, 'button', 'ops-comm-btn', 'Chi tiết quy chế');
    policyDetailBtn.type = 'button';
    policyDetailBtn.setAttribute('data-action', 'open-my-policy-modal');
    policyDetailBtn.addEventListener('click', () => openMyPolicyModal());
    bar2.append(mInp, policyDetailBtn);
    wrap.appendChild(bar2);

    const myRow = (Array.isArray(monthlyData?.rows) && monthlyData.rows[0]) ? monthlyData.rows[0] : null;
    const myKpiPct = myRow?.kpiPct ?? null;
    const myOrders = Array.isArray(myRow?.orders) ? myRow.orders : [];
    const summary = monthlyData?.summary || {};

    // KPI tháng card with green progress bar
    const kpiCard = el(doc, 'section', 'ops-comm-my-kpi-card');
    kpiCard.setAttribute('data-my-kpi-card', 'true');
    const kpiHead = el(doc, 'div', 'ops-comm-mobile-card-top');
    kpiHead.append(
      el(doc, 'strong', '', 'KPI tháng'),
      el(doc, 'strong', 'ops-comm-kpi-val', myKpiPct !== null ? `${myKpiPct}%` : '—')
    );
    kpiHead.lastChild.style.fontSize = '18px';
    const track = el(doc, 'div', 'ops-comm-progress-track');
    const fill = el(doc, 'div', 'ops-comm-progress-fill');
    fill.style.width = `${Math.max(0, Math.min(100, Number(myKpiPct) || 0))}%`;
    track.appendChild(fill);
    const kpiSub = myKpiPct === null
      ? 'Chưa có chỉ tiêu KPI tháng này'
      : (myKpiPct >= 100 ? 'Đã đạt KPI · xem căn cứ' : 'Đang tiến tới KPI · xem căn cứ');
    kpiCard.append(kpiHead, track, el(doc, 'div', 'ops-comm-kpi-sub', kpiSub));
    wrap.appendChild(kpiCard);

    // 4 cards (2x2): Dự kiến | Đủ điều kiện | Đã chốt | Đã chi
    const grid2x2 = el(doc, 'div', 'ops-comm-my-bar-2');
    const hasConfigured = myRow ? myRow.statusCode !== 'INSUFFICIENT_DATA' : true;
    const projectedVal = myRow ? myRow.projectedCommission : (summary.projectedCommission ?? 0);
    const eligibleVal = myRow ? myRow.eligibleCommission : (summary.eligibleCommission ?? 0);
    const lockedVal = myRow ? (myRow.lockedCommission ?? 0) : (summary.lockedCommission ?? 0);
    const paidVal = myRow ? (myRow.paidCommission ?? 0) : (summary.paidCommission ?? 0);
    const retentionVal = myRow ? (myRow.retentionAmount ?? 0) : (summary.yearEndRetention ?? 0);
    const netPayoutVal = myRow ? myRow.netPayout : (summary.estimatedPayout ?? 0);

    const makeMyBox = (key, lbl, val, isMint = false) => {
      const box = el(doc, 'div', `ops-comm-kpi-box${isMint ? ' is-mint' : ''}`);
      box.setAttribute('data-my-kpi', key);
      box.append(
        el(doc, 'div', 'ops-comm-kpi-label', lbl),
        el(doc, 'div', 'ops-comm-kpi-val', val === null || val === undefined ? 'Chưa đủ dữ liệu' : formatVnd(val))
      );
      return box;
    };
    grid2x2.append(
      makeMyBox('projected', 'Dự kiến', hasConfigured ? projectedVal : null, false),
      makeMyBox('eligible', 'Đủ điều kiện', hasConfigured ? eligibleVal : null, true),
      makeMyBox('locked', 'Đã chốt', lockedVal, false),
      makeMyBox('paid', 'Đã chi', paidVal, false)
    );
    wrap.appendChild(grid2x2);

    // Highlight card: Dự kiến thực nhận sau giữ lại
    const netBox = el(doc, 'div', 'ops-comm-kpi-box is-mint');
    netBox.setAttribute('data-my-kpi', 'netPayout');
    const netTop = el(doc, 'div', 'ops-comm-mobile-card-top');
    const netLeft = el(doc, 'div', '');
    netLeft.append(
      el(doc, 'div', 'ops-comm-kpi-label', 'Dự kiến thực nhận sau giữ lại'),
      el(doc, 'div', 'ops-comm-kpi-val', hasConfigured && netPayoutVal !== null ? formatVnd(netPayoutVal) : 'Chưa đủ dữ liệu')
    );
    const retRight = el(doc, 'div', 'ops-comm-kpi-label', `Giữ lại: ${retentionVal !== null ? formatVnd(retentionVal) : '—'}`);
    retRight.style.alignSelf = 'flex-end';
    netTop.append(netLeft, retRight);
    netBox.appendChild(netTop);
    wrap.appendChild(netBox);

    // Đơn hàng của tôi + 3 filter tabs: Tất cả | Đủ điều kiện | Chờ bổ sung
    wrap.appendChild(el(doc, 'h2', 'ops-section-title', 'Đơn hàng của tôi'));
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

    const filteredMyOrders = myOrders.filter((o) => {
      if (myOrdersFilter === 'eligible') return o.eligibilityStatus === 'eligible';
      if (myOrdersFilter === 'pending') return o.eligibilityStatus !== 'eligible';
      return true;
    });

    if (!filteredMyOrders.length) {
      wrap.appendChild(el(doc, 'div', 'ops-card ops-fin-empty', 'Chưa có đơn hàng nào khớp bộ lọc trong tháng này.'));
    } else {
      for (const ord of filteredMyOrders) {
        const card = el(doc, 'div', 'ops-comm-my-order-card');
        card.setAttribute('data-my-order-code', ord.orderCode);
        const left = el(doc, 'div', '');
        left.append(
          el(doc, 'strong', '', ord.orderCode),
          el(doc, 'div', 'ops-comm-kpi-sub', ord.eligibilityLabel || 'Đủ tiền · chờ chốt')
        );
        let pillText = 'Chờ tính';
        let pillCls = 'is-amber';
        if (ord.missingNet) {
          pillText = 'Chờ tính';
          pillCls = 'is-amber';
        } else if (ord.eligibilityStatus === 'pending_collection') {
          pillText = 'Dự kiến';
          pillCls = 'is-amber';
        } else if (ord.estimatedCommissionVnd !== null && ord.estimatedCommissionVnd !== undefined) {
          pillText = formatVnd(ord.estimatedCommissionVnd);
          pillCls = 'is-mint';
        } else {
          pillText = 'Chờ tính';
          pillCls = 'is-amber';
        }
        card.append(left, el(doc, 'span', `ops-comm-status-pill ${pillCls}`, pillText));
        card.addEventListener('click', () => ctx.onOpenOrderDetail?.(ord.orderCode));
        wrap.appendChild(card);
      }
    }

    wrap.appendChild(el(doc, 'div', 'ops-comm-amber-bar', 'Duyệt đơn ≠ chốt hoa hồng ≠ đã chi. Không tự phát sinh phiếu chi.'));
    root.appendChild(wrap);
  }

  /* ==================== SCREEN 2: POLICY CONFIG ("Cách tính hoa hồng" — img_30) ==================== */
  function buildPolicyConfigPanel(monthlyData) {
    const canEdit = canActorManagePeriodAndPolicy(actor, monthlyResponse);
    const wrap = el(doc, 'div', 'ops-form-stack');
    wrap.setAttribute('data-panel', 'commission-policy-config');
    wrap.setAttribute('data-comm-screen', 'policy_config');

    if (policiesLoading) {
      wrap.appendChild(el(doc, 'div', 'ops-loading-box', 'Đang tải cấu hình Cách tính hoa hồng / KPI / Người hướng dẫn...'));
      return wrap;
    }

    const layout = el(doc, 'div', 'ops-comm-policy-grid');

    // LEFT COLUMN: Danh sách nhân viên (img_30)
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

    // Top item: Quy chế chung (ALL)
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

    // Directory of staff from monthlyData.staffDirectory + policiesList
    const dirMap = new Map();
    for (const st of (Array.isArray(monthlyData?.staffDirectory) ? monthlyData.staffDirectory : [])) {
      const sid = String(st.staffId || '').toUpperCase();
      if (!sid || sid === 'ALL') continue;
      dirMap.set(sid, { ...st, staffId: sid });
    }
    for (const p of policiesList) {
      const sid = String(p.staffId || 'ALL').toUpperCase();
      if (sid === 'ALL') continue;
      if (!dirMap.has(sid)) {
        dirMap.set(sid, {
          staffId: sid,
          staffName: p.staffName || sid,
          salesEmail: p.salesEmail || '',
          branchCode: '',
          branchLabel: '',
          hasPersonalPolicy: true,
          policySourceLabel: 'Quy chế riêng'
        });
      } else {
        dirMap.get(sid).hasPersonalPolicy = true;
        dirMap.get(sid).policySourceLabel = 'Quy chế riêng';
      }
    }

    const qSide = policySidebarSearch.trim().toLowerCase();
    const staffEntries = Array.from(dirMap.values()).filter((st) => {
      if (policySidebarBranch && String(st.branchCode || '').toUpperCase() !== policySidebarBranch.toUpperCase()) return false;
      if (qSide) {
        const hay = `${st.staffName} ${st.staffId} ${st.branchLabel} ${st.salesEmail}`.toLowerCase();
        if (!hay.includes(qSide)) return false;
      }
      return true;
    });

    for (const st of staffEntries) {
      const hasPersonal = policiesList.some((p) => String(p.staffId || '').toUpperCase() === st.staffId);
      const statusTxt = hasPersonal ? 'Quy chế riêng' : 'Chưa khai báo';
      const btn = el(doc, 'button', `ops-comm-policy-staff-btn${selectedPolicyStaffId === st.staffId ? ' is-active' : ''}`);
      btn.type = 'button';
      btn.setAttribute('data-policy-staff', st.staffId);
      const left = el(doc, 'div', '');
      left.append(
        el(doc, 'span', 'ops-comm-staff-name', st.staffName),
        el(doc, 'span', 'ops-comm-staff-branch', [st.branchLabel || st.branchCode, statusTxt].filter(Boolean).join(' · '))
      );
      btn.append(left, createCommSvgIcon(doc, 'chevron'));
      btn.addEventListener('click', () => selectPolicyStaff(st));
      sidebar.appendChild(btn);
    }

    // RIGHT COLUMN: Editor Pane (img_30)
    const pane = el(doc, 'section', 'ops-comm-policy-editor');
    pane.setAttribute('data-policy-editor-pane', 'true');

    const paneHead = el(doc, 'div', 'ops-comm-hero');
    const pTitleWrap = el(doc, 'div', '');
    pTitleWrap.append(
      el(doc, 'h2', 'ops-section-title', `${policyDraft.staffName || policyDraft.staffId} · ${policyDraft.staffId}`),
      el(doc, 'p', 'ops-help', 'Quy chế theo mã nhân viên ổn định (staffId), lưu lịch sử theo ngày hiệu lực.')
    );
    const effBadge = el(doc, 'span', 'ops-comm-status-pill is-mint', `Áp dụng từ ${formatIsoToDdMmYyyy(policyDraft.effectiveFrom)}`);
    effBadge.setAttribute('data-policy-effective-badge', 'true');
    paneHead.append(pTitleWrap, effBadge);
    pane.appendChild(paneHead);

    // Optional Version History Drawer
    const staffVersions = policiesList.filter((p) => String(p.staffId || 'ALL').toUpperCase() === selectedPolicyStaffId);
    if (policyHistoryOpen) {
      const histCard = el(doc, 'div', 'ops-comm-policy-mini-card');
      histCard.setAttribute('data-policy-history', 'true');
      histCard.appendChild(el(doc, 'strong', '', `Lịch sử phiên bản (${staffVersions.length})`));
      if (!staffVersions.length) {
        histCard.appendChild(el(doc, 'div', 'ops-help', 'Chưa có phiên bản nào được lưu cho nhân viên này.'));
      } else {
        const pillRow = el(doc, 'div', 'ops-fin-pill-row');
        for (const p of staffVersions) {
          const pid = String(p.policyId || p.id || '');
          const b = el(
            doc,
            'button',
            `ops-fin-pill-btn${policyDraft.policyId === pid ? ' is-active' : ''}`,
            `v${p.version || 1} · từ ${formatIsoToDdMmYyyy(p.effectiveFrom)} · ${p.updatedByName || p.updatedBy || 'Kế toán'}`
          );
          b.type = 'button';
          b.addEventListener('click', () => {
            policyDraft = createPolicyDraftForStaff(p, { staffId: selectedPolicyStaffId, staffName: policyDraft.staffName });
            render();
          });
          pillRow.appendChild(b);
        }
        histCard.appendChild(pillRow);
      }
      pane.appendChild(histCard);
    }

    // Metadata row: Mã NV, Hiệu lực từ ngày, Phiên bản
    const metaGrid = el(doc, 'div', 'ops-grid-3');
    const fStaff = el(doc, 'label', 'ops-field');
    fStaff.appendChild(el(doc, 'span', 'ops-label', 'Mã NV áp dụng (staffId ổn định)'));
    const iStaff = doc.createElement('input');
    iStaff.type = 'text';
    iStaff.className = 'ops-input';
    iStaff.value = policyDraft.staffId;
    iStaff.disabled = !canEdit;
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
    iFrom.disabled = !canEdit;
    iFrom.addEventListener('change', () => {
      policyDraft.effectiveFrom = iFrom.value;
      render();
    });
    fFrom.appendChild(iFrom);

    const fVer = el(doc, 'label', 'ops-field');
    fVer.appendChild(el(doc, 'span', 'ops-label', 'Phiên bản'));
    const iVer = doc.createElement('input');
    iVer.type = 'number';
    iVer.min = '1';
    iVer.className = 'ops-input';
    iVer.value = String(policyDraft.version || 1);
    iVer.disabled = !canEdit;
    iVer.addEventListener('input', () => { policyDraft.version = Math.max(1, Number(iVer.value) || 1); });
    fVer.appendChild(iVer);
    metaGrid.append(fStaff, fFrom, fVer);
    pane.appendChild(metaGrid);

    // Block 1: 1. Tỷ lệ hoa hồng (img_30)
    const sec1 = el(doc, 'div', 'ops-form-stack');
    sec1.appendChild(el(doc, 'h3', 'ops-gl-sub-title', '1. Tỷ lệ hoa hồng'));

    const colHdr = el(doc, 'div', 'ops-comm-policy-tier-row');
    colHdr.append(
      el(doc, 'span', 'ops-label', 'Nguồn khách'),
      el(doc, 'span', 'ops-label', 'Mức lợi nhuận từ (VND)'),
      el(doc, 'span', 'ops-label', 'Mức lợi nhuận đến'),
      el(doc, 'span', 'ops-label', 'Tỷ lệ %'),
      el(doc, 'span', 'ops-label', 'Sửa')
    );
    sec1.appendChild(colHdr);

    if (!policyDraft.profitTiers.length) {
      sec1.appendChild(el(
        doc,
        'div',
        'ops-comm-amber-bar',
        'Chưa khai báo tỷ lệ hoa hồng (tuyệt đối không áp mặc định 15/20/25%). Bấm "+ Thêm mức riêng" để thiết lập.'
      ));
    } else {
      policyDraft.profitTiers.forEach((tier, idx) => {
        const row = el(doc, 'div', 'ops-comm-policy-tier-row');
        const sSrc = doc.createElement('select');
        sSrc.className = 'ops-select';
        sSrc.disabled = !canEdit;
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
        iMin.placeholder = '0';
        iMin.value = tier.minProfitVnd;
        iMin.disabled = !canEdit;
        iMin.addEventListener('input', () => { tier.minProfitVnd = iMin.value; });

        const iMax = doc.createElement('input');
        iMax.type = 'number';
        iMax.className = 'ops-input';
        iMax.placeholder = 'Không giới hạn';
        iMax.value = tier.maxProfitVnd;
        iMax.disabled = !canEdit;
        iMax.addEventListener('input', () => { tier.maxProfitVnd = iMax.value; });

        const iRate = doc.createElement('input');
        iRate.type = 'number';
        iRate.min = '0';
        iRate.max = '100';
        iRate.step = '0.5';
        iRate.className = 'ops-input';
        iRate.placeholder = '%';
        iRate.value = tier.ratePct;
        iRate.disabled = !canEdit;
        iRate.addEventListener('input', () => { tier.ratePct = iRate.value; });

        row.append(sSrc, iMin, iMax, iRate);
        if (canEdit) {
          const delBtn = el(doc, 'button', 'ops-btn ops-btn-danger-soft ops-btn-sm', 'Xóa');
          delBtn.type = 'button';
          delBtn.addEventListener('click', () => {
            policyDraft.profitTiers.splice(idx, 1);
            render();
          });
          row.appendChild(delBtn);
        } else {
          row.appendChild(el(doc, 'span', 'ops-help', 'Chỉ xem'));
        }
        sec1.appendChild(row);
      });
    }

    if (canEdit) {
      const addWrap = el(doc, 'div', '');
      const addTierBtn = el(doc, 'button', 'ops-comm-btn is-sm', '+ Thêm mức riêng');
      addTierBtn.type = 'button';
      addTierBtn.setAttribute('data-action', 'add-profit-tier');
      addTierBtn.addEventListener('click', () => {
        policyDraft.profitTiers.push({
          label: `Bậc ${policyDraft.profitTiers.length + 1}`,
          customerSource: 'self_found',
          minProfitVnd: '0',
          maxProfitVnd: '',
          ratePct: ''
        });
        render();
      });
      addWrap.appendChild(addTierBtn);
      sec1.appendChild(addWrap);
    }
    pane.appendChild(sec1);

    // Block 2: 2. KPI, giữ lại và hướng dẫn (img_30 — 3 cards)
    const sec2 = el(doc, 'div', 'ops-form-stack');
    sec2.appendChild(el(doc, 'h3', 'ops-gl-sub-title', '2. KPI, giữ lại và hướng dẫn'));
    const cards3 = el(doc, 'div', 'ops-comm-policy-cards-3');

    // Card 2A: KPI
    const kpiCard = el(doc, 'div', 'ops-comm-policy-mini-card');
    kpiCard.appendChild(el(doc, 'strong', '', 'KPI'));
    const iKpiTarget = doc.createElement('input');
    iKpiTarget.type = 'number';
    iKpiTarget.className = 'ops-input';
    iKpiTarget.placeholder = 'Chỉ tiêu LN tháng (VND)';
    iKpiTarget.value = policyDraft.kpiTargetVnd;
    iKpiTarget.disabled = !canEdit;
    iKpiTarget.addEventListener('input', () => { policyDraft.kpiTargetVnd = iKpiTarget.value; });

    const iBonus = doc.createElement('input');
    iBonus.type = 'number';
    iBonus.min = '0';
    iBonus.max = '50';
    iBonus.className = 'ops-input';
    iBonus.placeholder = 'Thưởng vượt KPI (%)';
    iBonus.value = String(policyDraft.kpiBonusPct ?? 5);
    iBonus.disabled = !canEdit;
    iBonus.addEventListener('input', () => { policyDraft.kpiBonusPct = Number(iBonus.value) || 0; });

    const penLbl = el(doc, 'label', 'ops-gl-checkbox-row');
    const penCb = doc.createElement('input');
    penCb.type = 'checkbox';
    penCb.checked = policyDraft.kpiPenaltyEnabled === true;
    penCb.disabled = !canEdit;
    penCb.setAttribute('data-field', 'kpiPenaltyEnabled');
    penCb.addEventListener('change', () => {
      policyDraft.kpiPenaltyEnabled = penCb.checked;
      render();
    });
    penLbl.append(penCb, el(doc, 'span', '', `Trừ phạt KPI (${policyDraft.kpiPenaltyPct ?? 5}%)`));
    kpiCard.append(el(doc, 'span', 'ops-help', 'Chỉ tiêu KPI tháng (VND)'), iKpiTarget, el(doc, 'span', 'ops-help', 'Thưởng vượt KPI (%)'), iBonus, penLbl);

    // Card 2B: Giữ lại cuối năm
    const retCard = el(doc, 'div', 'ops-comm-policy-mini-card');
    retCard.appendChild(el(doc, 'strong', '', 'Giữ lại cuối năm'));
    const iRet = doc.createElement('input');
    iRet.type = 'number';
    iRet.min = '0';
    iRet.max = '50';
    iRet.step = '0.5';
    iRet.className = 'ops-input';
    iRet.placeholder = 'VD: 5';
    iRet.value = String(policyDraft.retentionPct ?? 0);
    iRet.disabled = !canEdit;
    iRet.setAttribute('data-field', 'retentionPct');
    iRet.addEventListener('input', () => { policyDraft.retentionPct = Number(iRet.value) || 0; });
    retCard.append(
      el(doc, 'span', 'ops-help', 'Tỷ lệ giữ lại cuối năm (%) theo quy chế từng người'),
      iRet,
      el(doc, 'span', 'ops-help', 'Áp dụng tách riêng trên Thực nhận kỳ chi.')
    );

    // Card 2C: Người hướng dẫn
    const mentorCard = el(doc, 'div', 'ops-comm-policy-mini-card');
    mentorCard.appendChild(el(doc, 'strong', '', 'Người hướng dẫn'));
    const mentorNotice = el(
      doc,
      'div',
      'ops-help',
      'Chỉ lưu cấu hình, chưa tự tính tiền do chờ chốt 4 quy tắc ngưỡng'
    );
    mentorNotice.setAttribute('data-mentorship-config-only', 'true');
    mentorCard.appendChild(mentorNotice);
    if (canEdit) {
      const addMentorBtn = el(doc, 'button', 'ops-comm-btn is-sm', '+ Thêm cặp hướng dẫn');
      addMentorBtn.type = 'button';
      addMentorBtn.addEventListener('click', () => {
        policyDraft.mentorshipConfigs.push({
          mentorStaffId: selectedPolicyStaffId !== 'ALL' ? selectedPolicyStaffId : '',
          menteeStaffId: '',
          startDate: todayIso(),
          firstYearRatePct: '10',
          minMonthlyProfitVnd: '6000000'
        });
        render();
      });
      mentorCard.appendChild(addMentorBtn);
    }
    for (let idx = 0; idx < policyDraft.mentorshipConfigs.length; idx++) {
      const m = policyDraft.mentorshipConfigs[idx];
      const mRow = el(doc, 'div', 'ops-fin-inline-flex');
      mRow.style.gap = '6px';
      const iM = doc.createElement('input');
      iM.type = 'text';
      iM.className = 'ops-input';
      iM.placeholder = 'Mã Mentor';
      iM.value = m.mentorStaffId;
      iM.disabled = !canEdit;
      iM.addEventListener('input', () => { m.mentorStaffId = iM.value.toUpperCase(); });
      const iMe = doc.createElement('input');
      iMe.type = 'text';
      iMe.className = 'ops-input';
      iMe.placeholder = 'Mã Mentee';
      iMe.value = m.menteeStaffId;
      iMe.disabled = !canEdit;
      iMe.addEventListener('input', () => { m.menteeStaffId = iMe.value.toUpperCase(); });
      mRow.append(iM, iMe);
      if (canEdit) {
        const rm = el(doc, 'button', 'ops-btn ops-btn-danger-soft ops-btn-sm', 'Xóa');
        rm.type = 'button';
        rm.addEventListener('click', () => {
          policyDraft.mentorshipConfigs.splice(idx, 1);
          render();
        });
        mRow.appendChild(rm);
      }
      mentorCard.appendChild(mRow);
    }

    cards3.append(kpiCard, retCard, mentorCard);
    sec2.appendChild(cards3);
    pane.appendChild(sec2);

    // Bottom Mint Preview & Save Bar (img_30)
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
    iSample.style.width = '150px';
    iSample.value = String(policySampleProfitVnd);
    iSample.setAttribute('data-field', 'sampleProfitVnd');
    iSample.addEventListener('input', () => {
      policySampleProfitVnd = Math.max(0, Math.round(Number(iSample.value) || 0));
    });
    sampleRow.appendChild(iSample);

    let previewLineText = 'Bấm "Xem thử kết quả" để kiểm tra mức hoa hồng trước khi lưu.';
    if (policyPreviewResult) {
      if (policyPreviewResult.ok === false) {
        previewLineText = `Kết quả xem thử: ${policyPreviewResult.statusLabel || 'Chưa đủ dữ liệu'} (không áp mặc định 15/20/25%).`;
      } else {
        previewLineText = `Hoa hồng cơ bản: ${formatVnd(policyPreviewResult.fullTierCommission)} (${policyPreviewResult.appliedRatePct ?? 0}%) · Giữ lại: ${formatVnd(policyPreviewResult.retentionAmount || 0)} · Thực nhận: ${formatVnd(policyPreviewResult.netPayout || 0)}`;
      }
    }
    const prevResultEl = el(doc, 'strong', '', previewLineText);
    prevResultEl.style.color = '#113B2B';
    prevResultEl.setAttribute('data-policy-preview-output', 'true');
    prevLeft.append(sampleRow, prevResultEl);

    const prevRight = el(doc, 'div', 'ops-fin-inline-flex');
    prevRight.style.gap = '8px';
    if (canEdit) {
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

  /* ==================== SCREEN 1: MONTHLY COMMISSION BOARD (img_29 & img_32) ==================== */
  function buildMonthlyBoardSection(monthlyData) {
    const sec = el(doc, 'div', 'ops-form-stack');
    sec.setAttribute('data-comm-screen', 'monthly_board');

    const summary = monthlyData?.summary || {};
    const isLockedPeriod = monthlyData?.periodStatus === 'LOCKED';
    const canManage = canActorManagePeriodAndPolicy(actor, monthlyResponse);

    // 4 KPI Cards (img_29)
    const kpi4 = el(doc, 'div', 'ops-comm-kpi-grid-4');
    kpi4.setAttribute('data-monthly-kpi-4', 'true');
    const makeKpi = (key, title, val, sub, isMint = false) => {
      const c = el(doc, 'div', `ops-comm-kpi-box${isMint ? ' is-mint' : ''}`);
      c.setAttribute('data-kpi-card', key);
      c.append(
        el(doc, 'div', 'ops-comm-kpi-label', title),
        el(doc, 'div', 'ops-comm-kpi-val', val === null || val === undefined ? '—' : formatVnd(val)),
        el(doc, 'div', 'ops-comm-kpi-sub', sub)
      );
      return c;
    };
    kpi4.append(
      makeKpi('projectedCommission', 'Hoa hồng dự kiến', monthlyData.projectedCommission ?? summary.projectedCommission ?? 0, 'Bao gồm đơn chưa đủ điều kiện', false),
      makeKpi('eligibleCommission', 'Đủ điều kiện', monthlyData.eligibleCommission ?? summary.eligibleCommission ?? 0, isLockedPeriod ? 'Đã chốt kỳ' : 'Chờ chốt kỳ', false),
      makeKpi('yearEndRetention', 'Giữ lại cuối năm', monthlyData.yearEndRetention ?? summary.yearEndRetention ?? 0, 'Theo quy chế từng người', false),
      makeKpi('estimatedPayout', 'Dự kiến phải chi', monthlyData.estimatedPayout ?? summary.estimatedPayout ?? 0, 'Sau điều chỉnh & giữ lại', true)
    );
    sec.appendChild(kpi4);

    // Filter Strip (img_29)
    const filterStrip = el(doc, 'div', 'ops-comm-filter-strip');
    filterStrip.setAttribute('data-monthly-filters', 'true');

    const iMonth = doc.createElement('input');
    iMonth.type = 'month';
    iMonth.className = 'ops-input';
    iMonth.value = filters.month;
    iMonth.setAttribute('data-filter', 'month');
    iMonth.addEventListener('change', () => {
      filters.month = iMonth.value;
      pageState.resetVisibleLimit();
      loadBoard();
    });
    filterStrip.appendChild(iMonth);

    if (canViewAllBranches) {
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
        pageState.resetVisibleLimit();
        loadBoard();
      });
      filterStrip.appendChild(sBranch);
    }

    const sStatus = doc.createElement('select');
    sStatus.className = 'ops-select';
    sStatus.setAttribute('data-filter', 'status');
    for (const opt of MONTHLY_STATUS_OPTIONS) {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if (filters.statusFilter === opt.value) o.selected = true;
      sStatus.appendChild(o);
    }
    sStatus.addEventListener('change', () => {
      filters.statusFilter = sStatus.value;
      render();
    });
    filterStrip.appendChild(sStatus);

    const iSearch = doc.createElement('input');
    iSearch.type = 'search';
    iSearch.className = 'ops-input ops-comm-filter-search';
    iSearch.placeholder = 'Tìm tên nhân viên hoặc mã NV';
    iSearch.value = filters.query;
    iSearch.setAttribute('data-filter', 'search');
    iSearch.addEventListener('input', () => {
      filters.query = iSearch.value;
      render();
    });
    filterStrip.appendChild(iSearch);
    filterStrip.appendChild(el(doc, 'span', 'ops-comm-unit-note', 'Đơn vị: VND'));
    sec.appendChild(filterStrip);

    // Filter monthly staff rows
    const qLower = filters.query.trim().toLowerCase();
    const visibleStaffRows = (Array.isArray(monthlyData.rows) ? monthlyData.rows : []).filter((r) => {
      if (filters.statusFilter && filters.statusFilter !== 'ALL' && r.statusCode !== filters.statusFilter) return false;
      if (qLower) {
        const hay = `${r.staffName} ${r.staffId} ${r.salesEmail} ${r.branchLabel} ${r.branchCode}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });

    // Desktop Table: 1 row / staff (img_29)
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
      { label: 'Thưởng / phạt', num: true },
      { label: 'Giữ lại', num: true },
      { label: 'Thực nhận', num: true },
      { label: 'Trạng thái', num: false },
      { label: '', num: false }
    ].forEach((c) => {
      const th = el(doc, 'th', c.num ? 'ops-comm-num' : '', c.label);
      htr.appendChild(th);
    });
    thead.appendChild(htr);
    table.appendChild(thead);

    const tbody = doc.createElement('tbody');
    let sumProfit = 0;
    let sumComm = 0;
    let sumBonusPen = 0;
    let sumRet = 0;
    let sumNet = 0;

    if (!visibleStaffRows.length) {
      const tr = doc.createElement('tr');
      const td = el(doc, 'td', 'ops-fin-empty', 'Chưa có nhân viên nào có dữ liệu hoa hồng trong kỳ này.');
      td.colSpan = 9;
      tr.appendChild(td);
      tbody.appendChild(tr);
    } else {
      for (const r of visibleStaffRows) {
        if (r.eligibleProfitVnd !== null && Number.isFinite(Number(r.eligibleProfitVnd))) sumProfit += Number(r.eligibleProfitVnd);
        if (r.fullTierCommission !== null && Number.isFinite(Number(r.fullTierCommission))) sumComm += Number(r.fullTierCommission);
        if (r.bonusPenaltyNetVnd !== null && Number.isFinite(Number(r.bonusPenaltyNetVnd))) sumBonusPen += Number(r.bonusPenaltyNetVnd);
        if (r.retentionAmount !== null && Number.isFinite(Number(r.retentionAmount))) sumRet += Number(r.retentionAmount);
        if (r.netPayout !== null && Number.isFinite(Number(r.netPayout))) sumNet += Number(r.netPayout);

        const tr = doc.createElement('tr');
        tr.setAttribute('data-staff-row-id', String(r.staffId || ''));
        tr.setAttribute('data-staff-email', String(r.salesEmail || ''));
        tr.addEventListener('click', () => openStaffDetailModal(r));

        const tdStaff = doc.createElement('td');
        tdStaff.append(
          el(doc, 'span', 'ops-comm-staff-name', r.staffName || r.staffId || '—'),
          el(doc, 'span', 'ops-comm-staff-branch', r.branchLabel || r.branchCode || '—')
        );

        const tdProfit = el(doc, 'td', 'ops-comm-num', formatNumberPlain(r.eligibleProfitVnd));
        const tdKpi = el(doc, 'td', 'ops-comm-num', r.kpiPct !== null && r.kpiPct !== undefined ? `${r.kpiPct}%` : '—');
        const tdComm = el(doc, 'td', 'ops-comm-num', formatNumberPlain(r.fullTierCommission));
        const tdBp = el(doc, 'td', 'ops-comm-num', formatSignedNumberPlain(r.bonusPenaltyNetVnd));
        const tdRet = el(doc, 'td', 'ops-comm-num', formatNumberPlain(r.retentionAmount));
        const tdNet = el(doc, 'td', 'ops-comm-num', formatNumberPlain(r.netPayout));
        tdNet.style.fontWeight = '800';

        const tdStatus = doc.createElement('td');
        tdStatus.appendChild(el(doc, 'span', `ops-comm-status-pill ${statusPillClass(r.statusCode)}`, r.statusLabel || 'Chờ chốt'));

        const tdAct = doc.createElement('td');
        const chevBtn = el(doc, 'button', 'ops-comm-chevron-btn', '\u203a');
        chevBtn.type = 'button';
        chevBtn.setAttribute('aria-label', `Xem chi tiết đơn của ${r.staffName}`);
        tdAct.appendChild(chevBtn);

        tr.append(tdStaff, tdProfit, tdKpi, tdComm, tdBp, tdRet, tdNet, tdStatus, tdAct);
        tbody.appendChild(tr);
      }
    }
    table.appendChild(tbody);

    // TỔNG footer row (img_29)
    const tfoot = doc.createElement('tfoot');
    const ftr = doc.createElement('tr');
    ftr.setAttribute('data-monthly-total-row', 'true');
    ftr.append(
      el(doc, 'td', '', 'TỔNG'),
      el(doc, 'td', 'ops-comm-num', formatNumberPlain(sumProfit)),
      el(doc, 'td', 'ops-comm-num', ''),
      el(doc, 'td', 'ops-comm-num', formatNumberPlain(sumComm)),
      el(doc, 'td', 'ops-comm-num', formatSignedNumberPlain(sumBonusPen)),
      el(doc, 'td', 'ops-comm-num', formatNumberPlain(sumRet)),
      el(doc, 'td', 'ops-comm-num', formatNumberPlain(sumNet)),
      el(doc, 'td', '', ''),
      el(doc, 'td', '', '')
    );
    tfoot.appendChild(ftr);
    table.appendChild(tfoot);
    tableScroll.appendChild(table);
    tableCard.appendChild(tableScroll);
    sec.appendChild(tableCard);

    // Mobile Cards (img_32)
    const mobileList = el(doc, 'div', 'ops-comm-mobile-list');
    mobileList.setAttribute('data-monthly-mobile-cards', 'true');
    for (const r of visibleStaffRows) {
      const mc = el(doc, 'article', 'ops-comm-mobile-card');
      mc.setAttribute('data-mobile-staff-id', String(r.staffId || ''));
      mc.addEventListener('click', () => openStaffDetailModal(r));
      const top = el(doc, 'div', 'ops-comm-mobile-card-top');
      const left = el(doc, 'div', '');
      left.append(
        el(doc, 'span', 'ops-comm-staff-name', r.staffName || r.staffId),
        el(doc, 'span', 'ops-comm-staff-branch', r.branchLabel || r.branchCode || '—')
      );
      top.append(left, el(doc, 'span', `ops-comm-status-pill ${statusPillClass(r.statusCode)}`, r.statusLabel || 'Chờ chốt'));

      const met3 = el(doc, 'div', 'ops-comm-mobile-metrics');
      const m1 = el(doc, 'div', '');
      m1.append(el(doc, 'div', 'ops-comm-mobile-m-lbl', 'LN đủ ĐK'), el(doc, 'div', 'ops-comm-mobile-m-val', r.eligibleProfitVnd !== null ? formatVnd(r.eligibleProfitVnd) : '—'));
      const m2 = el(doc, 'div', '');
      m2.append(el(doc, 'div', 'ops-comm-mobile-m-lbl', 'KPI'), el(doc, 'div', 'ops-comm-mobile-m-val', r.kpiPct !== null && r.kpiPct !== undefined ? `${r.kpiPct}%` : '—'));
      const m3 = el(doc, 'div', '');
      m3.append(el(doc, 'div', 'ops-comm-mobile-m-lbl', 'Thực nhận'), el(doc, 'div', 'ops-comm-mobile-m-val', r.netPayout !== null ? formatVnd(r.netPayout) : '—'));
      met3.append(m1, m2, m3);

      mc.append(top, met3);
      mobileList.appendChild(mc);
    }
    sec.appendChild(mobileList);

    // Mobile Bottom Full-Width Buttons (img_32)
    const mobFooter = el(doc, 'div', 'ops-comm-mobile-footer');
    mobFooter.setAttribute('data-mobile-footer-actions', 'true');
    const mobExcelBtn = el(doc, 'button', 'ops-comm-btn', 'Xuất Excel');
    mobExcelBtn.type = 'button';
    mobExcelBtn.addEventListener('click', () => handleExportMonthlyExcel());
    const mobLockBtn = el(doc, 'button', 'ops-comm-btn is-burgundy', isLockedPeriod ? 'Kỳ đã chốt' : 'Kiểm tra & chốt kỳ');
    mobLockBtn.type = 'button';
    mobLockBtn.disabled = isLockedPeriod || !canManage || busyLockPeriod;
    mobLockBtn.addEventListener('click', () => openLockPeriodModal(monthlyData));
    mobFooter.append(mobExcelBtn, mobLockBtn);
    sec.appendChild(mobFooter);

    // Amber Warning Banner (img_29)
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
        el(doc, 'p', 'ops-help', 'Kỳ hoa hồng đã chốt là bất biến — không sửa hồi tố. Phát sinh hủy/hoàn/thu muộn tạo dòng điều chỉnh chờ Kế toán tổng hợp / Founder duyệt (autoDeducted = false, autoPaid = false).')
      );

      for (const v of variances) {
        const alreadyLogged = adjustments.some((a) => a.staffId === v.staffId && a.orderCode === v.orderCode && a.periodKey === v.periodKey);
        if (alreadyLogged) continue;
        const vCard = el(doc, 'div', 'ops-comm-adj-card');
        vCard.appendChild(el(
          doc,
          'div',
          '',
          `Phát hiện chênh lệch mới · ${v.staffId} · ${v.orderCode}: Khóa ${formatVnd(v.lockedCommission)} -> Tính lại ${formatVnd(v.recomputedCommission)} (Chênh lệch ${formatVnd(v.deltaVnd)})`
        ));
        if (canManage) {
          const logBtn = el(doc, 'button', 'ops-comm-btn is-sm', 'Ghi nhận điều chỉnh chờ duyệt');
          logBtn.type = 'button';
          logBtn.addEventListener('click', () => handleCreateAdjustmentFromVariance(v));
          vCard.appendChild(logBtn);
        }
        adjSec.appendChild(vCard);
      }

      if (!adjustments.length && !variances.length) {
        adjSec.appendChild(el(doc, 'div', 'ops-help', 'Kỳ đã chốt ổn định — chưa phát sinh chênh lệch cần điều chỉnh.'));
      } else {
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

          if (adj.status === 'PENDING_APPROVAL' && (monthlyData.canReviewAdjustments || canManage)) {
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
      }

      sec.appendChild(adjSec);
    }

    return sec;
  }

  /* ==================== TAB 3: PAYROLL & INSURANCE BRIDGE ("Lương & bảo hiểm") ==================== */
  function buildPayrollBridgePanel(monthlyData) {
    const sec = el(doc, 'section', 'ops-card ops-form-stack');
    sec.setAttribute('data-comm-screen', 'payroll_insurance');
    const summary = monthlyData?.summary || {};
    sec.append(
      el(doc, 'h2', 'ops-section-title', `Lương & bảo hiểm · ${formatMonthLabelVi(filters.month)}`),
      el(doc, 'p', 'ops-help', 'Tổng hợp liên thông từ Bảng hoa hồng tháng sang kỳ lương & bảo hiểm. Duyệt đơn ≠ chốt hoa hồng ≠ đã chi; không tự phát sinh phiếu chi.'),
      el(doc, 'div', 'ops-comm-preview-bar', `Dự kiến hoa hồng thực nhận chuyển sang kỳ chi lương: ${formatVnd(summary.estimatedPayout || 0)} · Quỹ giữ lại cuối năm: ${formatVnd(summary.yearEndRetention || 0)}`)
    );
    if (typeof ctx.onOpenFinanceSection === 'function') {
      const openBtn = el(doc, 'button', 'ops-comm-btn is-forest is-sm', 'Mở Bảng lương & phân bổ nhiều kỳ');
      openBtn.type = 'button';
      openBtn.addEventListener('click', () => ctx.onOpenFinanceSection('payroll_commissions', { subTab: 'payroll_multi_period' }));
      sec.appendChild(openBtn);
    }
    return sec;
  }

  /* ==================== MAIN RENDER ==================== */
  function render() {
    if (destroyed) return;
    root.innerHTML = '';
    root.setAttribute('data-active-comm-tab', activeTab);
    root.setAttribute('data-active-comm-screen', activeScreen);
    root.setAttribute('data-comm-month', filters.month || '');
    root.setAttribute('data-comm-branch', filters.branch || '');

    const monthlyData = getEffectiveMonthlyData();

    // SCREEN 3: Sales Private View (100% isolated from admin tabs & colleagues!)
    if (salesPrivate) {
      renderSalesPrivateScreen(monthlyData);
      return;
    }

    const cfg = ctx.bootstrap?.config || {};
    const finCfg = cfg.financeLiveConfig || {};
    const ruleConfigured = boardResponse?.ruleConfigured !== undefined
      ? Boolean(boardResponse.ruleConfigured)
      : (boardResponse?.commissionRuleConfigured !== undefined
        ? Boolean(boardResponse.commissionRuleConfigured)
        : Boolean(finCfg.commissionRuleConfigured));
    const canLockOrder = resolveCanLockOrder(actor, cfg, boardResponse);
    const canApproveCommission = resolveCanApproveCommission(actor, cfg, boardResponse);
    const canManage = canActorManagePeriodAndPolicy(actor, monthlyResponse);
    const isLockedPeriod = monthlyData?.periodStatus === 'LOCKED';

    // Breadcrumb + Hero Header (img_29 & img_30)
    root.appendChild(el(doc, 'div', 'ops-comm-breadcrumb', 'Tài chính / Lương & hoa hồng'));

    const hero = el(doc, 'div', 'ops-comm-hero');
    const hLeft = el(doc, 'div', '');
    if (activeScreen === 'policy') {
      hLeft.append(
        el(doc, 'h1', 'ops-comm-hero-title', 'Cách tính hoa hồng'),
        el(doc, 'p', 'ops-comm-hero-sub', 'Quy chế riêng theo từng nhân viên, lưu theo ngày hiệu lực.')
      );
    } else if (activeScreen === 'payroll') {
      hLeft.append(
        el(doc, 'h1', 'ops-comm-hero-title', 'Lương & bảo hiểm'),
        el(doc, 'p', 'ops-comm-hero-sub', 'Liên thông số liệu hoa hồng đã chốt sang kỳ chi lương.')
      );
    } else {
      hLeft.append(
        el(doc, 'h1', 'ops-comm-hero-title', 'Bảng hoa hồng tháng'),
        el(doc, 'p', 'ops-comm-hero-sub', 'Một dòng mỗi nhân viên, bấm tên để xem các đơn và căn cứ tính.')
      );
    }

    const hActions = el(doc, 'div', 'ops-comm-hero-actions');
    if (activeScreen === 'policy') {
      const histBtn = el(doc, 'button', 'ops-comm-btn', 'Lịch sử thay đổi');
      histBtn.type = 'button';
      histBtn.setAttribute('data-action', 'toggle-policy-history');
      histBtn.addEventListener('click', () => {
        policyHistoryOpen = !policyHistoryOpen;
        render();
      });

      const prevBtn = el(doc, 'button', 'ops-comm-btn is-burgundy', previewingPolicy ? 'Đang tính thử...' : 'Xem thử kết quả');
      prevBtn.type = 'button';
      prevBtn.setAttribute('data-action', 'preview-commission-policy');
      prevBtn.disabled = previewingPolicy;
      prevBtn.addEventListener('click', () => handlePreviewPolicy());

      hActions.append(histBtn, prevBtn);
    } else {
      const excelBtn = el(doc, 'button', 'ops-comm-btn', 'Xuất Excel');
      excelBtn.type = 'button';
      excelBtn.setAttribute('data-action', 'export-monthly-excel');
      excelBtn.addEventListener('click', () => handleExportMonthlyExcel());

      const lockBtn = el(doc, 'button', 'ops-comm-btn is-burgundy', isLockedPeriod ? 'Kỳ đã chốt' : 'Kiểm tra & chốt kỳ');
      lockBtn.type = 'button';
      lockBtn.setAttribute('data-action', 'lock-commission-period');
      lockBtn.disabled = isLockedPeriod || !canManage || busyLockPeriod;
      lockBtn.addEventListener('click', () => openLockPeriodModal(monthlyData));

      const sim2027Btn = el(
        doc,
        'button',
        'ops-comm-btn is-sm',
        sim2027Loading ? 'Đang chạy thử 2027...' : 'Chạy thử nghiệm thu bộ dữ liệu giả 2027'
      );
      sim2027Btn.type = 'button';
      sim2027Btn.setAttribute('data-action', 'simulate-commission-2027');
      sim2027Btn.disabled = sim2027Loading;
      sim2027Btn.addEventListener('click', () => handleRunSimulation2027());

      hActions.append(excelBtn, lockBtn, sim2027Btn);
    }
    hero.append(hLeft, hActions);
    root.appendChild(hero);

    // 3 Sub-Tabs: Bảng hoa hồng tháng | Cách tính hoa hồng | Lương & bảo hiểm (img_29 & img_30)
    const screenTabs = el(doc, 'div', 'ops-comm-screen-tabs');
    screenTabs.setAttribute('data-comm-screen-tabs', 'true');
    [
      { key: 'monthly', label: 'Bảng hoa hồng tháng' },
      { key: 'policy', label: 'Cách tính hoa hồng' },
      { key: 'payroll', label: 'Lương & bảo hiểm' }
    ].forEach((t) => {
      const b = el(doc, 'button', `ops-comm-screen-tab${activeScreen === t.key ? ' is-active' : ''}`, t.label);
      b.type = 'button';
      b.setAttribute('data-comm-screen-tab', t.key);
      b.addEventListener('click', () => {
        activeScreen = t.key;
        if (t.key === 'policy' && !policiesLoaded) {
          loadPolicies();
        } else {
          render();
        }
      });
      screenTabs.appendChild(b);
    });
    root.appendChild(screenTabs);

    if (activeScreen === 'policy') {
      root.appendChild(buildPolicyConfigPanel(monthlyData));
      return;
    }

    if (activeScreen === 'payroll') {
      root.appendChild(buildPayrollBridgePanel(monthlyData));
      return;
    }

    // SCREEN 1: Monthly Tiered Commission Board (img_29 & img_32)
    root.appendChild(buildMonthlyBoardSection(monthlyData));

    // 6-Pillar 2027 Dry-Run Table (shown after clicking "Chạy thử nghiệm thu bộ dữ liệu giả 2027")
    const commission2027Rows = Array.isArray(sim2027Result?.rows)
      ? sim2027Result.rows
      : (Array.isArray(boardResponse?.commission2027Rows) ? boardResponse.commission2027Rows : null);
    if (commission2027Rows && commission2027Rows.length > 0) {
      root.appendChild(buildCommission2027TableSection(commission2027Rows, {
        dryRun: sim2027Result ? sim2027Result.dryRun : true,
        payoutPeriod: sim2027Result?.payoutPeriod || boardResponse?.payoutPeriod || filters.month,
        adjustments: sim2027Result?.adjustments || boardResponse?.commission2027Adjustments || []
      }));
    } else if (sim2027Error) {
      root.appendChild(el(doc, 'div', 'ops-alert ops-alert-red', sim2027Error));
    }

    // Carry-Forward Adjustment Variance Alert Banner (closed period changes)
    const carryForwardList = Array.isArray(boardResponse?.carryForwardAdjustments)
      ? boardResponse.carryForwardAdjustments
      : (Array.isArray(boardResponse?.commissionVarianceAlerts) ? boardResponse.commissionVarianceAlerts : []);
    if (carryForwardList.length > 0) {
      const cfWarn = el(doc, 'div', 'ops-alert ops-alert-amber');
      cfWarn.setAttribute('data-carry-forward-alert', 'true');
      cfWarn.style.marginBottom = '0';
      cfWarn.appendChild(el(
        doc,
        'strong',
        '',
        `Cảnh báo rà chênh lệch hoa hồng: Phát hiện ${carryForwardList.length} bút toán điều chỉnh chuyển kỳ từ kỳ kế toán đã chốt.`
      ));
      const ul = el(doc, 'div', 'ops-help');
      ul.style.marginTop = '4px';
      ul.textContent = carryForwardList
        .slice(0, 5)
        .map((c) => `${c.orderCode || c.periodKey || 'Kỳ chốt'}: ${formatVnd(c.deltaAmount ?? c.amount ?? 0)} (${c.reason || 'Chuyển kỳ'})`)
        .join(' · ');
      cfWarn.appendChild(ul);
      root.appendChild(cfWarn);
    }

    /* ==================== INDEPENDENT ORDER-LEVEL RECONCILIATION (Khóa đơn vs Duyệt hoa hồng) ==================== */
    if (!canMutate) {
      const ro = el(doc, 'div', 'ops-fin-readonly-strip');
      ro.setAttribute('data-readonly-finance', 'true');
      ro.append(createCommSvgIcon(doc, 'lock'), el(doc, 'span', '', 'Chế độ Chỉ xem đối soát đơn (chỉ Kế toán được duyệt hoa hồng từng đơn hoặc khóa/mở khóa đơn)'));
      root.appendChild(ro);
    }

    const segBar = el(doc, 'div', 'ops-fin-seg-tabs');
    [
      { key: 'pending', label: 'Chờ duyệt' },
      { key: 'approved', label: 'Đã chốt' },
      { key: 'paid', label: 'Đã chi' }
    ].forEach((t) => {
      const b = el(doc, 'button', `ops-fin-seg-btn${activeTab === t.key ? ' is-active' : ''}`, t.label);
      b.type = 'button';
      b.setAttribute('data-comm-tab', t.key);
      b.addEventListener('click', () => {
        activeTab = t.key;
        pageState.resetVisibleLimit();
        render();
      });
      segBar.appendChild(b);
    });
    root.appendChild(segBar);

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
    root.appendChild(kpi2);

    if (cancelledExcludedCount > 0) {
      const cancelExclNote = el(
        doc,
        'div',
        'ops-alert ops-alert-amber',
        `Đã loại trừ ${cancelledExcludedCount} đơn ĐÃ HỦY khỏi tổng hoa hồng chi trả (đơn hủy một phần chỉ tính trên phần dịch vụ còn hiệu lực).`
      );
      cancelExclNote.setAttribute('data-cancelled-excluded-note', String(cancelledExcludedCount));
      root.appendChild(cancelExclNote);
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
      pageState.resetVisibleLimit();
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
    root.appendChild(searchRow);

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
      sLock.addEventListener('change', () => { filters.lockFilter = sLock.value; pageState.resetVisibleLimit(); render(); });
      fLock.appendChild(sLock);
      filterCard.appendChild(fLock);
      root.appendChild(filterCard);
    }

    const qLower = filters.query.trim().toLowerCase();
    const seenComm = new Set();
    const visibleVms = activeVms.filter((vm) => {
      const dedupeKey = String(vm.orderCode || vm.commissionId || '').trim().toUpperCase();
      if (dedupeKey) {
        if (seenComm.has(dedupeKey)) return false;
        seenComm.add(dedupeKey);
      }
      if (activeTab === 'pending' && (vm.approvalStatus === 'approved' || vm.payoutStatus === 'paid')) return false;
      if (activeTab === 'approved' && (vm.approvalStatus !== 'approved' || vm.payoutStatus === 'paid')) return false;
      if (activeTab === 'paid' && vm.payoutStatus !== 'paid') return false;
      if (filters.lockFilter === 'locked' && !vm.isLocked) return false;
      if (filters.lockFilter === 'unlocked' && vm.isLocked) return false;
      if (filters.lockFilter === 'blocked' && vm.blockers.length === 0 && vm.baseProfit !== null) return false;
      if (qLower) {
        const hay = `${vm.orderCode} ${vm.salesName} ${vm.salesEmail} ${vm.branch} ${vm.guestRepName}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });

    const sliced = pageState.slice(visibleVms);

    root.appendChild(el(doc, 'div', 'ops-fin-m1-sec-label', 'ĐỐI SOÁT HOA HỒNG'));
    root.appendChild(
      renderOpsPageSizeBar({
        doc,
        totalCount: sliced.totalCount,
        shownCount: sliced.shownCount,
        unitLabel: 'đơn hoa hồng',
        pageSize: sliced.pageSize,
        extraClass: 'ops-fin-page-size-bar',
        onPageSizeChange: (nextSize) => {
          pageState.setPageSize(nextSize);
          render();
        }
      })
    );

    if (!visibleVms.length) {
      root.appendChild(el(doc, 'div', 'ops-card ops-fin-empty', 'Không có đơn hàng nào khớp trạng thái hoa hồng hiện tại.'));
    } else {
      const cardsWrap = el(doc, 'div', 'ops-form-stack');
      for (const vm of sliced.items) {
        const isMissing = vm.baseProfit === null || vm.calcStatus === 'missing_data';
        const card = el(doc, 'article', `ops-fin-m-card${vm.isPartiallyCancelled ? ' tt-ops-card-cancelled' : ''}`);
        card.setAttribute('data-order-code', vm.orderCode);
        card.setAttribute('data-order-locked', vm.isLocked ? 'true' : 'false');
        card.setAttribute('data-commission-status', vm.approvalStatus);
        card.setAttribute('data-lock-comm-combo', vm.comboCode);
        if (vm.isPartiallyCancelled) {
          card.style.borderLeft = '3px solid #9f1239';
        }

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

        card.appendChild(el(
          doc,
          'div',
          'ops-fin-m-meta',
          [`NVPT: ${vm.salesName || vm.salesEmail || '—'}`, vm.branch].filter(Boolean).join(' \u00b7 ')
        ));

        if (vm.warnings.length > 0 && vm.approvalStatus !== 'approved') {
          const warnWrap = el(doc, 'div', 'ops-comm-blockers');
          for (const wCode of vm.warnings) {
            warnWrap.appendChild(el(doc, 'div', 'ops-comm-blocker-item', `Cảnh báo (${wCode}): ${describeBlocker(wCode)}`));
          }
          card.appendChild(warnWrap);
        }

        // #7.5 Two separate independent columns/controls: Khóa đơn vs Duyệt hoa hồng (4 combinations supported)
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

        // Column 1: Khóa đơn (independent inline SVG lock icon + lock/unlock control)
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
          const lockTip = 'Đơn đã khóa — chỉ Kế toán có quyền Mở khóa mới sửa được';
          const lockInd = el(doc, 'span', 'ops-comm-lock-indicator');
          lockInd.setAttribute('data-order-locked', 'true');
          lockInd.setAttribute('title', lockTip);
          lockInd.setAttribute('aria-label', lockTip);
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

        // Column 2: Duyệt hoa hồng (independent commission approval status + controls)
        const commCol = el(doc, 'div', 'ops-comm-col-approval');
        commCol.setAttribute('data-control-col', 'commission-approval');
        commCol.style.display = 'flex';
        commCol.style.flexDirection = 'column';
        commCol.style.gap = '6px';
        commCol.appendChild(el(doc, 'span', 'ops-label', 'Duyệt hoa hồng'));

        const commStateRow = el(doc, 'div', 'ops-fin-inline-flex');
        commStateRow.style.alignItems = 'center';
        commStateRow.style.gap = '6px';
        const commStateLabel = vm.approvalStatus === 'approved'
          ? 'Đã duyệt'
          : (vm.approvalStatus === 'rejected' ? 'Không duyệt' : 'Chờ duyệt');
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

        const foot = el(doc, 'div', 'ops-fin-m-card-foot');
        const statusPieces = [];
        if (vm.baseProfit === null) statusPieces.push('Thiếu NET');
        else statusPieces.push(vm.payoutStatus === 'paid' ? 'Đã chi trả' : 'Chưa chi');
        foot.appendChild(el(doc, 'span', 'ops-fin-m-foot-note', statusPieces.join(' \u00b7 ')));

        const actWrap = el(doc, 'div', 'ops-fin-inline-flex');
        const detailBtn = el(doc, 'button', 'ops-btn ops-fin-btn-outline-terracotta ops-btn-sm', isMissing ? 'Xem dữ liệu' : 'Xem chi tiết');
        detailBtn.type = 'button';
        detailBtn.addEventListener('click', () => ctx.onOpenOrderDetail?.(vm.orderCode));
        actWrap.appendChild(detailBtn);

        foot.appendChild(actWrap);
        card.appendChild(foot);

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
      root.appendChild(cardsWrap);

      if (sliced.isProgressiveAll && sliced.hasMore) {
        const moreBtn = renderOpsLoadMoreButton({
          doc,
          remainingCount: sliced.remainingCount,
          batchSize: 100,
          unitLabel: 'đơn hoa hồng',
          onLoadMore: () => {
            pageState.loadMore();
            render();
          }
        });
        if (moreBtn) root.appendChild(moreBtn);
      }
    }

    const mintBox = el(doc, 'div', 'ops-fin-mint-note');
    mintBox.append(
      el(doc, 'div', 'ops-fin-mint-note-title', 'Đã duyệt không có nghĩa đã chi'),
      el(doc, 'div', 'ops-fin-mint-note-desc', 'Thiếu NET không tự ghi 0 và không cản Kế toán duyệt.')
    );
    root.appendChild(mintBox);
  }

  if (activeScreen === 'policy') {
    await Promise.all([loadBoard(), loadPolicies()]);
  } else {
    await loadBoard();
  }

  return () => {
    destroyed = true;
    closeModal();
    doc.removeEventListener('keydown', onKeyDown);
  };
}
