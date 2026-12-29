/**
 * Times Travel CTV v6.8.5 — 4-Mockup Workspace Dashboard + Mẫu 6 Finance Report + Monthly My Orders Export
 * Exports:
 *   - renderOpsDashboardView(hostEl, ctx, params = {})
 *   - renderOpsFinanceReportView(hostEl, ctx, params = {})
 * - Styling: Warm white (#FAF8F5), Inter system stack (0 CDN), terracotta accent (#C86D51),
 *   dark charcoal hero card (#1E242B) for Manager Order Profit, inline <svg> trend arrows (0 Emoji/Dingbats)
 * - Sales view: Viec can lam (clickable -> orders), KET QUA CUA TOI (Hom nay/Thang nay/Chon ky),
 *   Hang doanh thu cua toi (#X / N trong chi nhanh — zero sibling data), Theo doi thanh toan, Lich & hoa hong,
 *   plus quick-access "Xuất đơn của tôi theo tháng" (Excel / Google Trang tính — zero Thực chi column)
 * - Manager view: Dark hero Lai don hang (fail-closed complete NET + chua tru CP van hanh),
 *   4 Finance Groups, Lai theo chi nhanh (VPDN/VPPT/VPHN/ONLINE), Diem can xu ly,
 *   2 compact 3-row vertically scrollable tables (Nhan vien tieu bieu & Khach hang tieu bieu), Room-Nights & .xlsx export
 * - Mẫu 6 Report view (`mode === 'finance_report'` or `subTab === 'reports'`): Tháng/Quý/Năm selector,
 *   strict separation of Dòng tiền đã xác nhận vs Kết quả kinh doanh, carryForwardAdjustments from closed periods,
 *   unallocated confirmed cash notice, Excel export & quick-access Monthly My Orders export.
 */
import { buildOpsWorkbookXlsx, triggerXlsxDownload } from '../../utils/OpsXlsxBuilder.js';
import { mountDateRangePicker } from '../../utils/DateRangePicker.js';
import {
  renderOpsRoleDashboardV696View,
  resolveV696DashboardRoleKey
} from './OpsRoleDashboardV696View.js';
import {
  openOutsideVoucherModal,
  canActorCreateOutsideVoucherUi
} from './OpsOutsideVoucherModal.js';

export { renderOpsRoleDashboardV696View, resolveV696DashboardRoleKey };

const BRANCH_OPTIONS = Object.freeze([
  { value: '', label: 'Tất cả chi nhánh' },
  { value: 'HQ', label: 'Trụ sở' },
  { value: 'VPHN', label: 'VP Hà Nội' },
  { value: 'VPĐN', label: 'VP Đà Nẵng' },
  { value: 'VPPT', label: 'VP Phú Thọ' },
  { value: 'ONLINE', label: 'Online' }
]);

const BRANCH_LABEL_MAP = Object.freeze({
  HQ: 'Trụ sở',
  VPHN: 'VP Hà Nội',
  VPĐN: 'VP Đà Nẵng',
  VPDN: 'VP Đà Nẵng',
  VPPT: 'VP Phú Thọ',
  ONLINE: 'Online'
});

function formatDashboardBranchLabel(rawCode, rawLabel = '') {
  const lbl = String(rawLabel || '').trim();
  if (lbl) return lbl;
  const code = String(rawCode || '').trim();
  if (!code) return '';
  const upper = code.toUpperCase();
  if (BRANCH_LABEL_MAP[upper]) return BRANCH_LABEL_MAP[upper];
  const folded = upper.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/Đ/g, 'D').replace(/[^A-Z0-9]/g, '');
  if (folded === 'HQ' || folded === 'HO' || folded === 'TRUSO' || folded === 'HEADOFFICE') return 'Trụ sở';
  if (folded === 'VPHN' || folded === 'HANOI') return 'VP Hà Nội';
  if (folded === 'VPDN' || folded === 'DANANG') return 'VP Đà Nẵng';
  if (folded === 'VPPT' || folded === 'PHUTHO') return 'VP Phú Thọ';
  if (folded === 'ONLINE') return 'Online';
  return code;
}

function formatVnUpdatedTime(ms) {
  const ts = Number.isFinite(Number(ms)) ? Number(ms) : Date.now();
  const vn = new Date(ts + 7 * 3600_000);
  const hh = String(vn.getUTCHours()).padStart(2, '0');
  const mi = String(vn.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mi}`;
}

function createRefreshIconSvg(doc) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.85');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const p = doc.createElementNS(ns, 'path');
  p.setAttribute('d', 'M16.5 10a6.5 6.5 0 1 1-1.9-4.6L16.5 7M16.5 3.5V7H13');
  svg.appendChild(p);
  return svg;
}

const PERIOD_MODES = Object.freeze([
  { key: 'today', label: 'Hôm nay' },
  { key: 'this_month', label: 'Tháng này' },
  { key: 'custom', label: 'Chọn kỳ' }
]);

const STAFF_SORTS = Object.freeze([
  { key: 'kpi', label: '% đạt KPI' },
  { key: 'profit', label: 'Lãi' },
  { key: 'orders', label: 'Số đơn' }
]);

const REPORT_PERIOD_MODES = Object.freeze([
  { key: 'month', label: 'Tháng' },
  { key: 'quarter', label: 'Quý' },
  { key: 'year', label: 'Năm' }
]);

export const SMART_DASHBOARD_ROLES = Object.freeze({
  FOUNDER: 'founder',
  ACCOUNTANT: 'accountant',
  SALES: 'sales'
});

export const SMART_ROLE_TABS = Object.freeze([
  { key: 'founder', label: 'Founder' },
  { key: 'accountant', label: 'Kế toán' },
  { key: 'sales', label: 'Sales' }
]);

export const SMART_FUND_ACCOUNT_GROUPS = Object.freeze([
  { value: '', label: 'Tất cả nguồn tiền' },
  { value: 'COMPANY_BANK', label: 'TK Công ty' },
  { value: 'PL_ACCOUNT', label: 'TK PL' },
  { value: 'NTS_ACCOUNT', label: 'TK NTS' },
  { value: 'OTHER_SOURCE', label: 'Nguồn khác' },
  { value: 'SUPPLIER_FUND_OFFSET', label: 'Quỹ NCC (Bù trừ)' }
]);

export const SMART_CHART_GRANULARITIES = Object.freeze([
  { key: 'day', label: 'Ngày', defaultPeriods: 7, periodOptions: Object.freeze([7, 14, 30]) },
  { key: 'month', label: 'Tháng', defaultPeriods: 3, periodOptions: Object.freeze([3, 6, 12]) },
  { key: 'year', label: 'Năm', defaultPeriods: 3, periodOptions: Object.freeze([3, 5]) }
]);

export function formatSmartKpiStatus(kpiTargetVnd, achievedVnd = 0) {
  if (kpiTargetVnd === null || kpiTargetVnd === undefined || kpiTargetVnd === '') {
    return { hasKpi: false, percent: null, label: 'Chưa giao KPI' };
  }
  const target = Number(kpiTargetVnd);
  if (!Number.isFinite(target) || target <= 0) {
    return { hasKpi: false, percent: null, label: 'Chưa giao KPI' };
  }
  const achievedNum = Number(achievedVnd);
  const achieved = Number.isFinite(achievedNum) ? achievedNum : 0;
  const percent = Math.round((achieved / target) * 1000) / 10;
  return { hasKpi: true, percent, label: `${percent}%` };
}

export function resolveSmartRoleView(actor = {}, fallbackViewMode = '') {
  if (!actor || typeof actor !== 'object') {
    return fallbackViewMode === 'manager' ? SMART_DASHBOARD_ROLES.FOUNDER : SMART_DASHBOARD_ROLES.SALES;
  }
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona === 'sales' || persona === 'ctv') return SMART_DASHBOARD_ROLES.SALES;
  if (persona === 'accountant') return SMART_DASHBOARD_ROLES.ACCOUNTANT;
  if (persona === 'founder') return SMART_DASHBOARD_ROLES.FOUNDER;

  const roleStr = String(actor.smartDashboardRole || actor.staffRole || actor.role || actor.opsRole || '').trim().toLowerCase();
  if (
    actor.isStrictAccountant === true
    || ['accountant', 'ops_accountant', 'payment_accountant', 'internal_accountant', 'ke_toan', 'ketoan', 'finance'].includes(roleStr)
  ) {
    return SMART_DASHBOARD_ROLES.ACCOUNTANT;
  }
  if (
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || actor.isFounder === true
    || ['founder', 'super_admin', 'superadmin', 'director', 'ceo', 'agm'].includes(roleStr)
  ) {
    return SMART_DASHBOARD_ROLES.FOUNDER;
  }
  if (actor.isAccountant === true) {
    return SMART_DASHBOARD_ROLES.ACCOUNTANT;
  }
  if (actor.isManager === true || ['manager', 'ops_manager', 'admin'].includes(roleStr) || fallbackViewMode === 'manager') {
    return SMART_DASHBOARD_ROLES.FOUNDER;
  }
  return SMART_DASHBOARD_ROLES.SALES;
}

export function canActorSeeDirectorDebt(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona) {
    if (persona === 'founder' || persona === 'accountant') return true;
    return false;
  }
  const roleStr = String(actor.staffRole || actor.role || actor.opsRole || '').trim().toLowerCase();
  if (
    (roleStr === 'sales' || roleStr === 'ctv' || actor.isSales === true || actor.isCtv === true)
    && actor.isSuperAdmin !== true
    && actor.isFounderViewer !== true
    && actor.isFounder !== true
    && actor.isAccountant !== true
    && actor.isStrictAccountant !== true
  ) {
    return false;
  }
  if (
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || actor.isFounder === true
    || actor.isAccountant === true
    || actor.isStrictAccountant === true
  ) {
    return true;
  }
  return [
    'super_admin', 'superadmin', 'founder', 'director', 'ceo',
    'accountant', 'ops_accountant', 'payment_accountant', 'internal_accountant'
  ].includes(roleStr);
}

export function canActorManageSmartKpi(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona) {
    if (persona === 'sales' || persona === 'ctv' || persona === 'accountant' || persona === 'product' || persona === 'operator') return false;
    if (persona === 'founder' || persona === 'manager') return true;
  }
  const roleStr = String(actor.staffRole || actor.role || actor.opsRole || '').trim().toLowerCase();
  if (
    (roleStr === 'sales' || roleStr === 'ctv' || roleStr === 'accountant' || roleStr === 'ops_accountant' || roleStr === 'payment_accountant' || roleStr === 'internal_accountant' || actor.isSales === true || actor.isCtv === true || actor.isStrictAccountant === true || actor.isAccountant === true)
    && actor.isSuperAdmin !== true
    && actor.isManager !== true
    && actor.isAdmin !== true
    && actor.isFounderViewer !== true
    && actor.isFounder !== true
  ) {
    return false;
  }
  return Boolean(
    actor.isSuperAdmin === true
    || actor.isManager === true
    || actor.isAdmin === true
    || actor.isFounderViewer === true
    || actor.isFounder === true
    || ['super_admin', 'superadmin', 'admin', 'founder', 'director', 'agm', 'manager', 'ops_manager'].includes(roleStr)
  );
}

function canActorSwitchSmartRole(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona && persona !== 'founder') return false;
  const roleStr = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return Boolean(
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || actor.isFounder === true
    || ['super_admin', 'superadmin', 'founder', 'director', 'ceo'].includes(roleStr)
  );
}

const SPECIFIC_FUND_ACCOUNT_GROUPS = new Set([
  'COMPANY_BANK',
  'PL_ACCOUNT',
  'NTS_ACCOUNT',
  'OTHER_SOURCE'
]);

const TRUNCATED_COLLECTION_LABELS = Object.freeze({
  ops_orders: 'Đơn hàng',
  ops_vouchers_cash: 'Phiếu thu/chi',
  ops_bank_transactions: 'Sao kê ngân hàng',
  ops_period_closures: 'Sổ chốt kỳ',
  ops_fund_ledgers: 'Sổ quỹ'
});

/**
 * Thẻ 32 M05: Strict 0-DOM gate — ONLY real Founder / SuperAdmin can see/use
 * the "Xem dữ liệu TEST" toggle and setTestDataFlag controls (NEVER Pilot Read-Only or Persona).
 */
export function canActorToggleTestDataView(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isPersonaReadOnly === true) return false;
  if (String(actor.pilotPersonaActive || '').trim()) return false;
  const email = String(actor.email || '').trim().toLowerCase();
  const roleStr = String(actor.staffRole || actor.role || actor.opsRole || '').trim().toLowerCase();
  if (['ceo', 'sales', 'ctv', 'manager', 'ops_manager', 'accountant', 'accountant_general', 'accountant_payment', 'accountant_tax', 'product', 'product_staff', 'it', 'tech'].includes(roleStr)) {
    return false;
  }
  return Boolean(
    actor.isSuperAdmin === true
    || actor.isFounder === true
    || actor.isFounderViewer === true
    || roleStr === 'super_admin'
    || roleStr === 'superadmin'
    || roleStr === 'founder'
    || email === 'book.timestravel@gmail.com'
    || email === 'founder@timestravel.vn'
  );
}

function resolveDebtScopeNote(dataObj = null, fundAccountGroup = '') {
  const apiNote = String(
    dataObj?.debtScopeNote
    || dataObj?.debts?.debtScopeNote
    || dataObj?.debtSummary?.debtScopeNote
    || dataObj?.businessDebt?.debtScopeNote
    || ''
  ).trim();
  if (apiNote) return apiNote;
  const grp = String(fundAccountGroup || '').trim().toUpperCase();
  if (SPECIFIC_FUND_ACCOUNT_GROUPS.has(grp)) {
    const opt = SMART_FUND_ACCOUNT_GROUPS.find((x) => x.value === grp);
    const grpLabel = opt ? opt.label : grp;
    return `Lưu ý phạm vi Công nợ: Đang lọc nguồn "${grpLabel}" — Công nợ vẫn tính theo Đơn hàng, Kỳ lọc và Văn phòng, không chia giả theo từng tài khoản ngân hàng.`;
  }
  return '';
}

function formatCompactVndAxis(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || Math.abs(n) < 1) return '0';
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) {
    const b = Math.round((abs / 1_000_000_000) * 10) / 10;
    return `${sign}${String(b).replace('.', ',')}ty`;
  }
  if (abs >= 1_000_000) {
    const m = Math.round((abs / 1_000_000) * 10) / 10;
    return `${sign}${String(m).replace('.', ',')}tr`;
  }
  if (abs >= 1_000) {
    const k = Math.round(abs / 1_000);
    return `${sign}${k}k`;
  }
  return `${sign}${Math.round(abs)}`;
}

function getSmartChartMetricsForRole(roleView) {
  const r = String(roleView || 'founder').toLowerCase();
  if (r === 'accountant') {
    return [
      { key: 'revenueVnd', label: 'Doanh thu', color: '#12263A' },
      { key: 'actualReceivedVnd', label: 'Thực thu', color: '#0F766E' },
      { key: 'actualPaidVnd', label: 'Thực chi', color: '#64748B' },
      { key: 'profitVnd', label: 'Lợi nhuận', color: '#D96B27', negativeColor: '#B91C1C' }
    ];
  }
  if (r === 'sales') {
    return [
      { key: 'revenueVnd', label: 'Doanh thu', color: '#12263A' },
      { key: 'profitVnd', label: 'Lãi đơn', color: '#D96B27', negativeColor: '#B91C1C' }
    ];
  }
  return [
    { key: 'revenueVnd', label: 'Doanh thu', color: '#12263A' },
    { key: 'costVnd', label: 'Chi phí', color: '#64748B' },
    { key: 'profitVnd', label: 'Lợi nhuận', color: '#D96B27', negativeColor: '#B91C1C' }
  ];
}

function normalizeSmartChartPoint(raw = {}, idx = 0) {
  const p = raw && typeof raw === 'object' ? raw : {};
  const revenueVnd = Number(p.revenueVnd ?? p.revenue ?? p.totalReceivable ?? 0) || 0;
  const costVnd = Number(p.costVnd ?? p.cost ?? p.totalCostVnd ?? p.totalPayable ?? p.totalNet ?? 0) || 0;
  const profitVnd = Number(p.profitVnd ?? p.profit ?? p.netProfitVnd ?? p.orderProfitVnd ?? p.orderProfit ?? (revenueVnd - costVnd)) || 0;
  const actualReceivedVnd = Number(p.actualReceivedVnd ?? p.actualReceived ?? 0) || 0;
  const actualPaidVnd = Number(p.actualPaidVnd ?? p.actualPaid ?? 0) || 0;
  const periodKey = String(p.periodKey || p.key || p.ym || p.date || p.year || `P${idx + 1}`);
  const label = String(p.label || p.periodLabel || (p.ym ? formatMonthLabel(p.ym) : periodKey));
  return {
    periodKey,
    label,
    revenueVnd: Math.round(revenueVnd),
    costVnd: Math.round(costVnd),
    profitVnd: Math.round(profitVnd),
    actualReceivedVnd: Math.round(actualReceivedVnd),
    actualPaidVnd: Math.round(actualPaidVnd)
  };
}

function buildFallbackChartSeries(granularity = 'month', count = 3, coreSummary = {}) {
  const vn = getVnCurrentYm();
  const n = Math.max(1, Math.min(31, Number(count) || 3));
  const out = [];
  if (granularity === 'year') {
    for (let i = n - 1; i >= 0; i -= 1) {
      const yr = vn.year - i;
      const isCur = i === 0;
      out.push(normalizeSmartChartPoint({
        periodKey: String(yr),
        label: String(yr),
        revenueVnd: isCur ? (coreSummary.revenueVnd || 0) : 0,
        costVnd: isCur ? (coreSummary.costVnd || 0) : 0,
        profitVnd: isCur ? (coreSummary.profitVnd || 0) : 0,
        actualReceivedVnd: isCur ? (coreSummary.actualReceivedVnd || 0) : 0,
        actualPaidVnd: isCur ? (coreSummary.actualPaidVnd || 0) : 0
      }));
    }
    return out;
  }
  if (granularity === 'day') {
    const baseMs = Date.now() + 7 * 3600_000;
    for (let i = n - 1; i >= 0; i -= 1) {
      const d = new Date(baseMs - i * 86400_000);
      const iso = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
      const isCur = i === 0;
      out.push(normalizeSmartChartPoint({
        periodKey: iso,
        label: `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`,
        revenueVnd: isCur ? (coreSummary.revenueVnd || 0) : 0,
        costVnd: isCur ? (coreSummary.costVnd || 0) : 0,
        profitVnd: isCur ? (coreSummary.profitVnd || 0) : 0,
        actualReceivedVnd: isCur ? (coreSummary.actualReceivedVnd || 0) : 0,
        actualPaidVnd: isCur ? (coreSummary.actualPaidVnd || 0) : 0
      }));
    }
    return out;
  }
  // Default: month
  for (let i = n - 1; i >= 0; i -= 1) {
    let m = vn.month - i;
    let y = vn.year;
    while (m <= 0) {
      m += 12;
      y -= 1;
    }
    const ym = `${y}-${String(m).padStart(2, '0')}`;
    const isCur = i === 0;
    out.push(normalizeSmartChartPoint({
      periodKey: ym,
      label: formatMonthLabel(ym),
      revenueVnd: isCur ? (coreSummary.revenueVnd || 0) : 0,
      costVnd: isCur ? (coreSummary.costVnd || 0) : 0,
      profitVnd: isCur ? (coreSummary.profitVnd || 0) : 0,
      actualReceivedVnd: isCur ? (coreSummary.actualReceivedVnd || 0) : 0,
      actualPaidVnd: isCur ? (coreSummary.actualPaidVnd || 0) : 0
    }));
  }
  return out;
}

/**
 * Pure SVG Multi-Period Grouped Bar Chart (0 external CDN / 0 chart libs).
 * Supports positive and negative values cleanly around y = zeroY, with horizontal scroll on Mobile <= 767px.
 */
export function renderSmartMultiPeriodBarChart(doc, {
  series = [],
  roleView = 'founder',
  granularity = 'month',
  periodsCount = 3,
  onGranularityChange = null,
  onPeriodsCountChange = null,
  onBarClick = null
} = {}) {
  const ns = 'http://www.w3.org/2000/svg';
  const gran = ['day', 'month', 'year'].includes(String(granularity || '').toLowerCase())
    ? String(granularity).toLowerCase()
    : 'month';
  const granSpec = SMART_CHART_GRANULARITIES.find((g) => g.key === gran) || SMART_CHART_GRANULARITIES[1];
  const activeCount = Math.max(1, Number(periodsCount) || granSpec.defaultPeriods);
  const metricDefs = getSmartChartMetricsForRole(roleView);
  const items = Array.isArray(series) && series.length > 0
    ? series.map((pt, idx) => normalizeSmartChartPoint(pt, idx))
    : buildFallbackChartSeries(gran, activeCount);

  const wrap = el(doc, 'section', 'ops-smart-chart-wrap');
  wrap.setAttribute('data-smart-chart', '1');
  wrap.setAttribute('data-chart-granularity-active', gran);
  wrap.setAttribute('data-chart-periods-active', String(activeCount));

  // Header + Granularity & Period Count Controls
  const head = el(doc, 'div', 'ops-smart-chart-head');
  const titleBox = el(doc, 'div', '');
  titleBox.appendChild(el(doc, 'h2', 'ops-smart-chart-title', 'Biểu đồ cột so sánh nhiều kỳ'));
  const metricNames = metricDefs.map((m) => m.label).join(' \u00b7 ');
  titleBox.appendChild(el(
    doc,
    'p',
    'ops-smart-chart-sub',
    `${metricNames} (Loại 100% đơn hủy \u00b7 Vuốt ngang trên điện thoại)`
  ));

  const controls = el(doc, 'div', 'ops-smart-chart-controls');

  const granPills = el(doc, 'div', 'ops-smart-chart-pills');
  granPills.setAttribute('role', 'tablist');
  granPills.setAttribute('aria-label', 'Độ phân giải biểu đồ');
  granPills.setAttribute('data-smart-chart-granularity-group', '1');
  for (const gSpec of SMART_CHART_GRANULARITIES) {
    const btn = el(doc, 'button', `ops-smart-chart-pill${gran === gSpec.key ? ' is-active' : ''}`, gSpec.label);
    btn.type = 'button';
    btn.setAttribute('data-chart-granularity', gSpec.key);
    btn.setAttribute('aria-pressed', gran === gSpec.key ? 'true' : 'false');
    btn.addEventListener('click', () => {
      if (gran === gSpec.key) return;
      onGranularityChange?.(gSpec.key, gSpec.defaultPeriods);
    });
    granPills.appendChild(btn);
  }

  const periodPills = el(doc, 'div', 'ops-smart-chart-pills');
  periodPills.setAttribute('role', 'group');
  periodPills.setAttribute('aria-label', 'Số kỳ hiển thị');
  periodPills.setAttribute('data-smart-chart-periods-group', '1');
  for (const pNum of granSpec.periodOptions) {
    const pLabel = pNum === 3 ? '3 kỳ gần nhất' : `${pNum} kỳ`;
    const btn = el(doc, 'button', `ops-smart-chart-pill is-accent${activeCount === pNum ? ' is-active' : ''}`, pLabel);
    btn.type = 'button';
    btn.setAttribute('data-chart-periods', String(pNum));
    btn.setAttribute('aria-pressed', activeCount === pNum ? 'true' : 'false');
    btn.addEventListener('click', () => {
      if (activeCount === pNum) return;
      onPeriodsCountChange?.(pNum);
    });
    periodPills.appendChild(btn);
  }

  controls.append(granPills, periodPills);
  head.append(titleBox, controls);
  wrap.appendChild(head);

  // Compute min/max across all visible metric values
  let maxVal = 0;
  let minVal = 0;
  let hasNegative = false;
  for (const pt of items) {
    for (const m of metricDefs) {
      const v = Number(pt[m.key]) || 0;
      if (v > maxVal) maxVal = v;
      if (v < minVal) minVal = v;
      if (v < 0) hasNegative = true;
    }
  }

  // Legend
  const legend = el(doc, 'div', 'ops-smart-chart-legend');
  for (const m of metricDefs) {
    const li = el(doc, 'span', 'ops-smart-legend-item');
    const dot = el(doc, 'span', 'ops-smart-legend-dot');
    dot.style.backgroundColor = m.color;
    li.append(dot, el(doc, 'span', '', m.label));
    legend.appendChild(li);
  }
  if (hasNegative) {
    const negLegend = el(doc, 'span', 'ops-smart-legend-item');
    const negDot = el(doc, 'span', 'ops-smart-legend-dot');
    negDot.style.backgroundColor = '#B91C1C';
    negLegend.append(negDot, el(doc, 'span', '', 'Giá trị âm (dưới trục 0)'));
    legend.appendChild(negLegend);
  }
  wrap.appendChild(legend);

  // SVG Geometry with exact zeroY split for negative bars
  const padTop = 28;
  const padBottom = hasNegative ? 48 : 38;
  const padLeft = 64;
  const padRight = 20;
  const svgHeight = hasNegative ? 290 : 256;
  const plotHeight = svgHeight - padTop - padBottom;

  const posSpan = maxVal > 0 ? maxVal * 1.12 : (minVal < 0 ? Math.abs(minVal) * 0.25 : 1);
  const negSpan = minVal < 0 ? Math.abs(minVal) * 1.18 : 0;
  const totalSpan = Math.max(1, posSpan + negSpan);
  const zeroY = Math.round((padTop + (posSpan / totalSpan) * plotHeight) * 100) / 100;

  const barWidth = 18;
  const barGap = 5;
  const groupInnerW = metricDefs.length * barWidth + Math.max(0, metricDefs.length - 1) * barGap;
  const groupStep = Math.max(88, groupInnerW + 34);
  const svgWidth = Math.max(520, padLeft + padRight + items.length * groupStep);

  const scrollBox = el(doc, 'div', 'ops-smart-chart-scroll');
  scrollBox.setAttribute('data-smart-chart-scroll', '1');

  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'ops-smart-chart-svg');
  svg.setAttribute('data-smart-chart-svg', '1');
  svg.setAttribute('data-granularity', gran);
  svg.setAttribute('data-periods-count', String(items.length));
  svg.setAttribute('data-zero-y', String(zeroY));
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `Biểu đồ cột so sánh ${items.length} kỳ theo ${granSpec.label}`);
  svg.setAttribute('width', String(svgWidth));
  svg.setAttribute('height', String(svgHeight));
  svg.setAttribute('viewBox', `0 0 ${svgWidth} ${svgHeight}`);
  svg.style.minWidth = `${svgWidth}px`;

  // Horizontal grid lines (top, mid-positive, zero, and min-negative if negative exists)
  const gridTicks = [
    { val: posSpan, y: padTop },
    { val: posSpan / 2, y: padTop + (posSpan / 2 / totalSpan) * plotHeight },
    { val: 0, y: zeroY }
  ];
  if (negSpan > 0) {
    gridTicks.push({ val: -negSpan, y: padTop + plotHeight });
  }

  for (const tk of gridTicks) {
    const isZero = tk.val === 0;
    const line = doc.createElementNS(ns, 'line');
    line.setAttribute('x1', String(padLeft));
    line.setAttribute('x2', String(svgWidth - padRight));
    line.setAttribute('y1', String(Math.round(tk.y * 100) / 100));
    line.setAttribute('y2', String(Math.round(tk.y * 100) / 100));
    line.setAttribute('stroke', isZero ? '#12263A' : '#DDD4C6');
    line.setAttribute('stroke-width', isZero ? '2' : '1');
    if (!isZero) line.setAttribute('stroke-dasharray', '3 3');
    if (isZero) {
      line.setAttribute('class', 'ops-smart-chart-zero-axis');
      line.setAttribute('data-zero-axis', '1');
    }
    svg.appendChild(line);

    const lbl = doc.createElementNS(ns, 'text');
    lbl.setAttribute('x', String(padLeft - 8));
    lbl.setAttribute('y', String(Math.round(tk.y * 100) / 100 + 4));
    lbl.setAttribute('text-anchor', 'end');
    lbl.setAttribute('font-size', '11');
    lbl.setAttribute('font-weight', isZero ? '700' : '500');
    lbl.setAttribute('fill', isZero ? '#12263A' : '#5B6777');
    lbl.textContent = formatCompactVndAxis(tk.val);
    svg.appendChild(lbl);
  }

  // Grouped Bars
  items.forEach((pt, pIdx) => {
    const groupCenterX = padLeft + pIdx * groupStep + groupStep / 2;
    const groupStartX = groupCenterX - groupInnerW / 2;

    metricDefs.forEach((m, mIdx) => {
      const val = Number(pt[m.key]) || 0;
      const isNegative = val < 0;
      const rawH = (Math.abs(val) / totalSpan) * plotHeight;
      const barH = val === 0 ? 1 : Math.max(4, Math.round(rawH * 100) / 100);
      const barX = Math.round((groupStartX + mIdx * (barWidth + barGap)) * 100) / 100;
      const barY = isNegative
        ? zeroY
        : Math.round((zeroY - barH) * 100) / 100;

      const rect = doc.createElementNS(ns, 'rect');
      rect.setAttribute('class', `ops-smart-chart-bar${isNegative ? ' is-negative' : ''}`);
      rect.setAttribute('x', String(barX));
      rect.setAttribute('y', String(barY));
      rect.setAttribute('width', String(barWidth));
      rect.setAttribute('height', String(barH));
      rect.setAttribute('rx', '3');
      rect.setAttribute('fill', isNegative ? (m.negativeColor || '#B91C1C') : m.color);
      rect.setAttribute('data-bar-period', pt.periodKey);
      rect.setAttribute('data-bar-metric', m.key);
      rect.setAttribute('data-bar-value', String(val));
      rect.setAttribute('data-negative-bar', isNegative ? '1' : '0');

      const titleNode = doc.createElementNS(ns, 'title');
      titleNode.textContent = `${pt.label} \u00b7 ${m.label}: ${formatVnd(val)}`;
      rect.appendChild(titleNode);

      if (typeof onBarClick === 'function') {
        rect.addEventListener('click', () => onBarClick({
          periodKey: pt.periodKey,
          label: pt.label,
          metricKey: m.key,
          value: val
        }));
      }
      svg.appendChild(rect);

      if (isNegative) {
        const negValTxt = doc.createElementNS(ns, 'text');
        negValTxt.setAttribute('x', String(barX + barWidth / 2));
        negValTxt.setAttribute('y', String(Math.min(svgHeight - 24, barY + barH + 12)));
        negValTxt.setAttribute('text-anchor', 'middle');
        negValTxt.setAttribute('font-size', '10');
        negValTxt.setAttribute('font-weight', '700');
        negValTxt.setAttribute('fill', '#B91C1C');
        negValTxt.textContent = formatCompactVndAxis(val);
        svg.appendChild(negValTxt);
      }
    });

    // X-axis period label cleanly at bottom
    const xLbl = doc.createElementNS(ns, 'text');
    xLbl.setAttribute('x', String(Math.round(groupCenterX * 100) / 100));
    xLbl.setAttribute('y', String(svgHeight - 10));
    xLbl.setAttribute('text-anchor', 'middle');
    xLbl.setAttribute('font-size', '11.5');
    xLbl.setAttribute('font-weight', '700');
    xLbl.setAttribute('fill', '#12263A');
    xLbl.textContent = pt.label;
    svg.appendChild(xLbl);
  });

  scrollBox.appendChild(svg);
  wrap.appendChild(scrollBox);
  return wrap;
}

function getVnCurrentYm() {
  const vn = new Date(Date.now() + 7 * 3600_000);
  const y = vn.getUTCFullYear();
  const m = String(vn.getUTCMonth() + 1).padStart(2, '0');
  return { ym: `${y}-${m}`, year: y, month: Number(m), quarter: Math.floor((Number(m) - 1) / 3) + 1 };
}

function formatReportPeriodSummary(periodMode, year, month, quarter, branch) {
  const scopeLabel = branch ? `Chi nhánh ${branch}` : 'Toàn công ty';
  if (periodMode === 'quarter') {
    return `Quý ${quarter}/${year} \u00b7 ${scopeLabel}`;
  }
  if (periodMode === 'year') {
    return `Năm ${year} \u00b7 ${scopeLabel}`;
  }
  return `Tháng ${String(month).padStart(2, '0')}/${year} \u00b7 ${scopeLabel}`;
}

function formatVnd(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}đ`;
}

function formatShortViDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '').trim());
  if (!m) return String(iso || '');
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function formatMonthLabel(ym) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym || ''));
  if (!m) return String(ym || '');
  return `T${Number(m[2])}/${m[1].slice(2)}`;
}

function todayLocalIso() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function monthStartLocalIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

function el(doc, tag, className = '', text = '') {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null && text !== '') node.textContent = String(text);
  return node;
}

function sortStaffRows(rows = [], sortBy = 'kpi') {
  const list = Array.isArray(rows) ? [...rows] : [];
  list.sort((a, b) => {
    if (sortBy === 'profit') {
      if (b.orderProfit !== a.orderProfit) return b.orderProfit - a.orderProfit;
      return b.ordersCount - a.ordersCount;
    }
    if (sortBy === 'orders') {
      if (b.ordersCount !== a.ordersCount) return b.ordersCount - a.ordersCount;
      return b.orderProfit - a.orderProfit;
    }
    // Default: % dat KPI
    const aHas = a.kpiPercent !== null && a.kpiPercent !== undefined;
    const bHas = b.kpiPercent !== null && b.kpiPercent !== undefined;
    if (aHas && bHas && b.kpiPercent !== a.kpiPercent) return b.kpiPercent - a.kpiPercent;
    if (aHas !== bHas) return aHas ? -1 : 1;
    if (b.orderProfit !== a.orderProfit) return b.orderProfit - a.orderProfit;
    return b.ordersCount - a.ordersCount;
  });
  return list;
}

function buildCancelledOrdersSummaryCard(doc, summary, { showPaid = true } = {}) {
  if (!summary || typeof summary !== 'object') return null;
  const cancelledCount = Math.max(0, Number(summary.cancelledCount ?? summary.fullCancelledCount ?? summary.count ?? 0) || 0);
  const partialCount = Math.max(0, Number(summary.partiallyCancelledCount ?? summary.partialCancelledCount ?? 0) || 0);
  const feeSup = Math.max(0, Math.round(Number(summary.cancelFeeSupplierVnd ?? summary.totalCancelFeeSupplierVnd ?? summary.supplierCancelFeeVnd ?? 0) || 0));
  const feeCust = Math.max(0, Math.round(Number(summary.cancelFeeCustomerVnd ?? summary.totalCancelFeeCustomerVnd ?? summary.customerCancelFeeVnd ?? 0) || 0));
  const refundReq = Math.max(0, Math.round(Number(summary.customerRefundRequired ?? summary.totalCustomerRefundRequired ?? summary.pendingRefundVnd ?? 0) || 0));
  const actualRec = Math.max(0, Math.round(Number(summary.actualReceived ?? summary.totalActualReceived ?? 0) || 0));
  const actualPaid = Math.max(0, Math.round(Number(summary.actualPaid ?? summary.totalActualPaid ?? 0) || 0));

  const card = el(doc, 'section', 'ops-dash-card tt-ops-card-cancelled');
  card.setAttribute('data-cancelled-orders-summary', 'true');
  card.style.borderLeft = '3px solid #9f1239';

  const head = el(doc, 'div', 'ops-dash-card-head');
  head.appendChild(el(doc, 'h2', 'ops-dash-card-title', 'Đơn hủy & Khoản chờ hoàn (Theo dõi riêng)'));
  const countTxt = partialCount > 0
    ? `${cancelledCount} đơn đã hủy \u00b7 ${partialCount} hủy một phần`
    : `${cancelledCount} đơn đã hủy`;
  head.appendChild(el(doc, 'span', 'ops-fin-badge is-red', countTxt));
  card.appendChild(head);

  const note = el(
    doc,
    'p',
    'ops-dash-card-sub',
    'Các đơn ĐÃ HỦY và phần hủy của đơn HỦY MỘT PHẦN đã được loại trừ khỏi Doanh thu, NET, Lợi nhuận và Đêm phòng. Phí hủy và khoản chờ hoàn khách được theo dõi riêng tại đây.'
  );
  note.setAttribute('data-cancelled-exclusion-note', 'true');
  card.appendChild(note);

  const strip = el(doc, 'div', 'ops-dash-mini-strip');
  const metrics = [
    ['Phí hủy NCC', formatVnd(feeSup), 'cancelFeeSupplierVnd'],
    ['Phí hủy thu khách', formatVnd(feeCust), 'cancelFeeCustomerVnd'],
    ['Khoản chờ hoàn khách', formatVnd(refundReq), 'customerRefundRequired']
  ];
  if (actualRec > 0) {
    metrics.push(['Thực thu lịch sử (đơn hủy)', formatVnd(actualRec), 'actualReceived']);
  }
  if (showPaid && actualPaid > 0) {
    metrics.push(['Thực chi lịch sử (đơn hủy)', formatVnd(actualPaid), 'actualPaid']);
  }
  for (const [label, val, key] of metrics) {
    const stat = el(doc, 'div', 'ops-dash-mini-stat');
    stat.setAttribute('data-cancelled-metric', key);
    stat.append(el(doc, 'span', '', label), el(doc, 'strong', '', val));
    strip.appendChild(stat);
  }
  card.appendChild(strip);
  return card;
}

export async function renderOpsFinanceReportView(hostEl, ctx, params = {}) {
  return renderOpsDashboardView(hostEl, ctx, { ...params, mode: 'finance_report' });
}

export const renderOpsFinanceReportsView = renderOpsFinanceReportView;

export async function renderOpsDashboardView(hostEl, ctx, params = {}) {
  const isInitialReportMode = params.mode === 'finance_report'
    || params.subTab === 'reports'
    || params.view === 'finance_report';

  // v6.9.6 (T23-M01): Delegate to 5-role sidecar whenever getRoleDashboardV696 is wired on OpsClient
  // (keeps 100% compatibility with Finance Mẫu 6 report mode, KPI setup modal, and legacy smart/workspace tests)
  if (
    !isInitialReportMode
    && params.legacySmart !== true
    && params.openKpiModal !== true
    && typeof ctx?.client?.getRoleDashboardV696 === 'function'
  ) {
    return renderOpsRoleDashboardV696View(hostEl, ctx, params);
  }

  const doc = ctx.doc || document;
  const actor = ctx.actor || {};
  const canViewAllBranches = actor.canViewAllBranches === true || actor.isSuperAdmin === true || actor.isAccountant === true;
  const isManagerRole = Boolean(actor.isSuperAdmin || actor.isManager || actor.isAccountant);
  const canSeeActualPaid = Boolean(
    actor.canSeeActualPaid !== false
    && (actor.canSeeActualPaid === true || actor.isSuperAdmin || actor.isAccountant || actor.isManager)
  );
  const vnNow = getVnCurrentYm();
  const canSwitchSmartRole = canActorSwitchSmartRole(actor);
  const canManageKpi = canActorManageSmartKpi(actor);
  const actorCanSeeDirectorDebt = canActorSeeDirectorDebt(actor);
  const canToggleTestData = canActorToggleTestDataView(actor);

  const initialChartGran = ['day', 'month', 'year'].includes(String(params.chartGranularity || '').toLowerCase())
    ? String(params.chartGranularity).toLowerCase()
    : 'month';
  const initialGranSpec = SMART_CHART_GRANULARITIES.find((g) => g.key === initialChartGran) || SMART_CHART_GRANULARITIES[1];

  const state = {
    surface: isInitialReportMode ? 'finance_report' : 'dashboard',
    roleView: ['founder', 'accountant', 'sales'].includes(String(params.roleView || '').toLowerCase())
      ? String(params.roleView).toLowerCase()
      : resolveSmartRoleView(actor),
    userSwitchedRole: Boolean(params.roleView),
    mode: (!isInitialReportMode && (params.mode || params.period)) ? String(params.mode || params.period) : 'this_month',
    ym: /^\d{4}-\d{2}$/.test(String(params.ym || '')) ? String(params.ym) : vnNow.ym,
    fromIso: params.fromIso || params.dateFrom || monthStartLocalIso(),
    toIso: params.toIso || params.dateTo || todayLocalIso(),
    branch: params.branch || params.branchCode || (canViewAllBranches ? '' : (actor.branchCode || '')),
    fundAccountGroup: String(params.fundAccountGroup || params.fundSource || '').trim(),
    chartGranularity: initialChartGran,
    chartPeriods: Math.max(1, Number(params.chartPeriods) || initialGranSpec.defaultPeriods),
    staffSort: 'kpi',
    showRoomNights: false,
    // Single KPI modal state (1 nơi nhập KPI duy nhất trên Web)
    kpiModalOpen: false,
    kpiModalYm: /^\d{4}-\d{2}$/.test(String(params.ym || '')) ? String(params.ym) : vnNow.ym,
    kpiModalLoading: false,
    kpiModalSaving: false,
    kpiModalError: '',
    kpiModalRows: [],
    // Mẫu 6 Báo cáo state
    reportPeriodMode: ['month', 'quarter', 'year'].includes(String(params.periodMode || '').toLowerCase())
      ? String(params.periodMode).toLowerCase()
      : 'month',
    reportYear: Number(params.year) || vnNow.year,
    reportMonth: Number(params.month) || vnNow.month,
    reportQuarter: Number(params.quarter) || vnNow.quarter,
    // Issue #7 Xuất đơn của tôi theo tháng state
    myExportOpen: Boolean(params.openMyOrdersExport),
    myExportYm: /^\d{4}-\d{2}$/.test(String(params.ym || '')) ? String(params.ym) : vnNow.ym,
    myExportBusy: '',
    myExportResult: null,
    myExportError: '',
    myExportDraftOrderCode: '',
    myExportDraftNote: '',
    // Thẻ 32 M05: Real Founder-only TEST data view & setTestDataFlag state
    includeTestData: Boolean(canToggleTestData && params.includeTestData === true),
    testDataMode: String(
      params.testDataMode
      || (canToggleTestData && params.includeTestData === true ? 'only_test' : 'exclude_test')
    ).trim(),
    testFlagBusy: false,
    testFlagTargetType: 'voucher',
    testFlagIdsInput: '',
    testFlagReasonInput: ''
  };

  let destroyed = false;
  let activePeriodPicker = null;
  let dashData = null;
  let smartData = null;
  let reportData = null;
  let roomNightsData = null;
  let exporting = false;
  let loadError = '';
  let selectedStaff = null;
  let isRefreshing = false;
  let loadSeq = 0;
  let lastUpdatedAtMs = Date.now();

  function callNavigate(route, navParams = {}) {
    const fn = typeof ctx.onNavigate === 'function' ? ctx.onNavigate : ctx.navigate;
    if (typeof fn === 'function') fn(route, navParams);
  }

  hostEl.innerHTML = '';
  const root = doc.createElement('div');
  root.className = state.surface === 'finance_report' ? 'ops-dash-page' : 'ops-dash-page ops-smart-dash';
  root.setAttribute('data-ops-view', state.surface === 'finance_report' ? 'finance-report' : 'dashboard');
  hostEl.appendChild(root);

  function buildDashboardPayload() {
    const out = { mode: state.mode };
    if (state.mode === 'custom') {
      out.fromIso = state.fromIso;
      out.toIso = state.toIso;
    }
    if (state.branch && canViewAllBranches) {
      out.branch = state.branch;
    }
    if (state.fundAccountGroup) {
      out.fundAccountGroup = state.fundAccountGroup;
    }
    if (canToggleTestData && state.includeTestData) {
      out.includeTestData = true;
      out.testDataMode = state.testDataMode === 'include_all' ? 'include_all' : 'only_test';
    }
    return out;
  }

  function buildSmartDashboardPayload() {
    const out = {
      roleView: state.roleView,
      period: state.mode,
      chartGranularity: state.chartGranularity,
      chartPeriods: state.chartPeriods,
      granularity: state.chartGranularity,
      count: state.chartPeriods
    };
    if (state.mode === 'custom') {
      out.dateFrom = state.fromIso;
      out.dateTo = state.toIso;
    }
    if (state.branch) {
      out.branch = state.branch;
    }
    if (state.fundAccountGroup) {
      out.fundAccountGroup = state.fundAccountGroup;
    }
    if (canToggleTestData && state.includeTestData) {
      out.includeTestData = true;
      out.testDataMode = state.testDataMode === 'include_all' ? 'include_all' : 'only_test';
    }
    return out;
  }

  function resolveSmartActiveDateRange() {
    const period = String(state.mode || 'this_month').trim();
    const rawYm = String(smartData?.filters?.periodYm || smartData?.ym || dashData?.ym || state.ym || vnNow.ym).trim();
    const baseYm = /^\d{4}-\d{2}$/.test(rawYm) ? rawYm : vnNow.ym;
    if (period === 'custom') {
      const dateFrom = String(state.fromIso || '').trim();
      const dateTo = String(state.toIso || '').trim();
      const customYm = /^\d{4}-\d{2}/.test(dateFrom) ? dateFrom.slice(0, 7) : baseYm;
      return { period, ym: customYm, dateFrom, dateTo };
    }
    if (period === 'today') {
      const td = todayLocalIso();
      return { period, ym: td.slice(0, 7), dateFrom: td, dateTo: td };
    }
    if (period === 'this_year') {
      const yr = baseYm.slice(0, 4);
      return { period, ym: baseYm, dateFrom: `${yr}-01-01`, dateTo: `${yr}-12-31` };
    }
    let activeYm = baseYm;
    if (period === 'last_month') {
      const srvFilterYm = String(smartData?.filters?.periodYm || smartData?.filters?.ym || '').trim();
      if (/^\d{4}-\d{2}$/.test(srvFilterYm)) {
        activeYm = srvFilterYm;
      } else if (activeYm === state.ym) {
        const [y0, m0] = activeYm.split('-').map(Number);
        const prevM = m0 === 1 ? 12 : m0 - 1;
        const prevY = m0 === 1 ? y0 - 1 : y0;
        activeYm = `${prevY}-${String(prevM).padStart(2, '0')}`;
      }
    }
    const [yy, mm] = activeYm.split('-').map(Number);
    const lastDay = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
    return {
      period,
      ym: activeYm,
      dateFrom: `${activeYm}-01`,
      dateTo: `${activeYm}-${String(lastDay).padStart(2, '0')}`
    };
  }

  function buildSmartFinanceDrilldown(extra = {}, { includeFundSource = true } = {}) {
    const range = resolveSmartActiveDateRange();
    const out = {
      ym: range.ym,
      period: range.period,
      dateFrom: range.dateFrom,
      dateTo: range.dateTo,
      excludeCancelled: true,
      ...extra
    };
    if (state.branch) {
      out.branch = state.branch;
      out.branchCode = state.branch;
    }
    if (includeFundSource && state.fundAccountGroup) {
      out.fundAccountGroup = state.fundAccountGroup;
    } else if (!includeFundSource) {
      delete out.fundAccountGroup;
      delete out.accountGroup;
      delete out.fundSource;
    }
    return out;
  }

  function buildSmartDrilldownFilter(extra = {}) {
    const out = {
      tab: 'all',
      orderType: 'ALL',
      period: state.mode,
      excludeCancelled: true,
      ...extra
    };
    if (state.mode === 'custom') {
      if (state.fromIso) out.dateFrom = state.fromIso;
      if (state.toIso) out.dateTo = state.toIso;
    }
    if (state.branch) out.branch = state.branch;
    if (state.fundAccountGroup) out.fundAccountGroup = state.fundAccountGroup;
    return out;
  }

  function getEffectiveRoleView() {
    if (!canSwitchSmartRole) {
      const base = resolveSmartRoleView(actor, dashData?.viewMode || '');
      if (dashData?.viewMode === 'sales' && !actorCanSeeDirectorDebt && !isManagerRole) {
        return SMART_DASHBOARD_ROLES.SALES;
      }
      return base;
    }
    return ['founder', 'accountant', 'sales'].includes(state.roleView)
      ? state.roleView
      : SMART_DASHBOARD_ROLES.FOUNDER;
  }

  function buildNormalizedSmartState(activeRoleView) {
    const sd = smartData && typeof smartData === 'object' ? smartData : null;
    const wd = dashData && typeof dashData === 'object' ? dashData : {};
    const f4 = wd.finance4Groups || {};
    const g1 = f4.group1OnOrders || {};
    const g2 = f4.group2CashAndDebt || {};
    const g3 = f4.group3OperatingExpenses || {};
    const myM = wd.myMetrics || {};
    const sum = sd?.summary || sd?.coreMetrics || sd?.metrics || sd?.kpis || {};
    const isSales = activeRoleView === SMART_DASHBOARD_ROLES.SALES;

    const revenueVnd = Math.round(Number(
      sum.revenueVnd ?? sum.revenue ?? (isSales ? myM.totalReceivable : g1.totalReceivable) ?? 0
    ) || 0);
    const costVnd = isSales
      ? 0
      : Math.round(Number(sum.costVnd ?? sum.cost ?? sum.totalCostVnd ?? g1.totalPayable ?? 0) || 0);
    const profitVnd = Math.round(Number(
      sum.profitVnd ?? sum.profit ?? sum.netProfitVnd
      ?? (isSales ? myM.orderProfit : (wd.heroOrderProfit?.value ?? g1.orderProfitOperational))
      ?? 0
    ) || 0);
    const actualReceivedVnd = Math.round(Number(
      sum.actualReceivedVnd ?? sum.actualReceived ?? (isSales ? myM.actualReceived : g2.actualReceived) ?? 0
    ) || 0);
    const actualPaidVnd = isSales
      ? 0
      : Math.round(Number(sum.actualPaidVnd ?? sum.actualPaid ?? g2.actualPaid ?? 0) || 0);
    const remainingReceivableVnd = Math.round(Number(
      sum.remainingReceivableVnd ?? sum.remainingReceivable ?? sd?.businessDebt?.customerReceivableVnd ?? (isSales ? myM.remainingReceivable : g2.remainingReceivable) ?? 0
    ) || 0);
    const opexVnd = isSales
      ? 0
      : Math.round(Number(sum.opexVnd ?? sum.operatingExpenseVnd ?? g3.totalOpex ?? 0) || 0);
    const unreconciledCount = Math.max(0, Math.round(Number(
      sum.unreconciledCount ?? sum.pendingReconcileCount ?? sd?.reconcileSummary?.unreconciledCount ?? 0
    ) || 0));
    const supplierFundBalanceVnd = isSales
      ? 0
      : Math.round(Number(
        sum.supplierFundBalanceVnd ?? sd?.supplierFundSummary?.totalBalanceVnd ?? 0
      ) || 0);
    const supplierVoucherAvailableCount = isSales
      ? 0
      : Math.max(0, Math.round(Number(
        sum.supplierVoucherAvailableCount ?? sd?.supplierFundSummary?.availableVoucherCount ?? 0
      ) || 0));

    const kpiRaw = sd?.myKpi || sd?.kpiSummary || {};
    const rawTarget = kpiRaw.kpiTargetVnd !== undefined
      ? kpiRaw.kpiTargetVnd
      : (sum.kpiTargetVnd !== undefined ? sum.kpiTargetVnd : myM.myKpiTargetVnd);
    const rawAchieved = kpiRaw.achievedVnd !== undefined
      ? kpiRaw.achievedVnd
      : (sum.kpiAchievedVnd !== undefined ? sum.kpiAchievedVnd : profitVnd);
    const myKpiStatus = formatSmartKpiStatus(rawTarget, rawAchieved);

    const debtsRaw = sd?.businessDebt || sd?.debts || sd?.debtSummary || sd?.debtTable || {};
    const businessDebts = {
      customerReceivableVnd: Math.round(Number(
        debtsRaw.customerReceivableVnd ?? debtsRaw.business?.customerReceivableVnd ?? remainingReceivableVnd
      ) || 0),
      supplierPayableVnd: isSales
        ? 0
        : Math.round(Number(
          debtsRaw.supplierPayableVnd ?? debtsRaw.business?.supplierPayableVnd ?? g2.remainingPayable ?? 0
        ) || 0),
      staffAdvanceVnd: Math.round(Number(
        debtsRaw.staffAdvanceVnd ?? debtsRaw.business?.staffAdvanceVnd ?? 0
      ) || 0)
    };

    const showDirectorDebtRow = actorCanSeeDirectorDebt
      && (activeRoleView === SMART_DASHBOARD_ROLES.FOUNDER || activeRoleView === SMART_DASHBOARD_ROLES.ACCOUNTANT);
    const dirRaw = sd?.directorDebtRow || sd?.directorDebt || sd?.directorDebtSummary || debtsRaw.directorDebt || {};
    const directorDebt = showDirectorDebtRow
      ? {
        balanceVnd: Math.round(Number(
          dirRaw.netDirectorBalanceVnd ?? dirRaw.balanceVnd ?? dirRaw.netBalanceVnd ?? dirRaw.closingBalance ?? dirRaw.closingBalanceVnd
          ?? debtsRaw.directorDebtVnd ?? 0
        ) || 0),
        partyCount: Math.max(0, Number(dirRaw.partiesCount ?? dirRaw.partyCount ?? 0) || 0),
        label: String(dirRaw.label || 'Công nợ Giám đốc')
      }
      : null;

    const rawChartSeries = sd?.multiPeriodSeries
      || sd?.chart?.series
      || sd?.chart?.periods
      || sd?.multiPeriodChart?.series
      || sd?.multiPeriodChart?.periods
      || sd?.chartSeries
      || sd?.series
      || [];
    const chartSeries = Array.isArray(rawChartSeries) && rawChartSeries.length > 0
      ? rawChartSeries.map((pt, idx) => normalizeSmartChartPoint(pt, idx))
      : buildFallbackChartSeries(state.chartGranularity, state.chartPeriods, {
        revenueVnd,
        costVnd,
        profitVnd,
        actualReceivedVnd,
        actualPaidVnd
      });

    return {
      core: {
        revenueVnd,
        costVnd,
        profitVnd,
        actualReceivedVnd,
        actualPaidVnd,
        remainingReceivableVnd,
        opexVnd,
        unreconciledCount,
        supplierFundBalanceVnd,
        supplierVoucherAvailableCount,
        myKpiTargetVnd: rawTarget ?? null,
        myKpiStatus
      },
      businessDebts,
      directorDebt,
      showDirectorDebtRow,
      chartSeries,
      ym: String(sd?.filters?.periodYm || sd?.ym || wd?.ym || vnNow.ym)
    };
  }

  async function openSmartKpiModal() {
    if (!canManageKpi) return;
    state.kpiModalOpen = true;
    state.kpiModalError = '';
    state.kpiModalYm = String(smartData?.filters?.periodYm || smartData?.ym || dashData?.ym || state.kpiModalYm || vnNow.ym);
    state.kpiModalLoading = true;
    render();
    try {
      let rows = [];
      if (typeof ctx.client?.listKpiTargets === 'function') {
        const res = await ctx.client.listKpiTargets({ ym: state.kpiModalYm });
        if (destroyed) return;
        const targetsMap = res?.targets && typeof res.targets === 'object' ? res.targets : {};
        const staffList = Array.isArray(res?.staffList) ? res.staffList : [];
        const seen = new Set();
        for (const s of staffList) {
          const sid = String(s?.staffId || '').trim();
          if (!sid || seen.has(sid)) continue;
          seen.add(sid);
          const t = targetsMap[sid] || targetsMap[sid.toUpperCase()] || {};
          rows.push({
            staffId: sid,
            staffName: String(s?.name || s?.staffName || t.staffName || ''),
            staffEmail: String(s?.email || s?.staffEmail || t.staffEmail || ''),
            branchCode: String(t.branchCode || s?.branchCode || state.branch || 'VPĐN'),
            kpiTargetVnd: t.kpiTargetVnd !== undefined && t.kpiTargetVnd !== null ? String(t.kpiTargetVnd) : ''
          });
        }
        for (const [sid, t] of Object.entries(targetsMap)) {
          if (!sid || seen.has(sid)) continue;
          seen.add(sid);
          rows.push({
            staffId: sid,
            staffName: String(t?.staffName || ''),
            staffEmail: String(t?.staffEmail || ''),
            branchCode: String(t?.branchCode || t?.branch || state.branch || 'VPĐN'),
            kpiTargetVnd: t?.kpiTargetVnd !== undefined && t?.kpiTargetVnd !== null ? String(t.kpiTargetVnd) : ''
          });
        }
      }
      if (!rows.length) {
        const fallbackStaff = Array.isArray(smartData?.staffKpiRows)
          ? smartData.staffKpiRows
          : (Array.isArray(smartData?.staffKpis)
            ? smartData.staffKpis
            : (Array.isArray(dashData?.topStaff) ? dashData.topStaff : []));
        rows = fallbackStaff.map((s, idx) => ({
          staffId: String(s?.staffId || `NV${String(idx + 1).padStart(3, '0')}`),
          staffName: String(s?.staffName || s?.name || ''),
          staffEmail: String(s?.staffEmail || s?.email || ''),
          branchCode: String(s?.branchCode || state.branch || 'VPĐN'),
          kpiTargetVnd: s?.kpiTargetVnd !== undefined && s?.kpiTargetVnd !== null ? String(s.kpiTargetVnd) : ''
        }));
      }
      if (!rows.length) {
        rows.push({
          staffId: '',
          staffName: '',
          staffEmail: '',
          branchCode: state.branch || 'VPĐN',
          kpiTargetVnd: ''
        });
      }
      state.kpiModalRows = rows;
    } catch (err) {
      if (destroyed) return;
      state.kpiModalError = err?.message || 'Không tải được danh sách chỉ tiêu KPI.';
      if (!state.kpiModalRows.length) {
        state.kpiModalRows = [{ staffId: '', staffName: '', staffEmail: '', branchCode: state.branch || 'VPĐN', kpiTargetVnd: '' }];
      }
    } finally {
      state.kpiModalLoading = false;
      if (!destroyed) render();
    }
  }

  async function handleSaveSmartKpiModal() {
    if (!canManageKpi || state.kpiModalSaving) return;
    const cleanedTargets = [];
    for (const row of state.kpiModalRows) {
      const sid = String(row?.staffId || '').trim();
      if (!sid) continue;
      const rawVal = String(row?.kpiTargetVnd ?? '').replace(/[.,\sđvnd]/gi, '').trim();
      const numVal = rawVal ? Number(rawVal) : NaN;
      if (!Number.isFinite(numVal) || numVal <= 0) continue;
      cleanedTargets.push({
        staffId: sid,
        staffName: String(row?.staffName || '').trim(),
        staffEmail: String(row?.staffEmail || '').trim(),
        branchCode: String(row?.branchCode || 'VPĐN').trim(),
        branch: String(row?.branchCode || 'VPĐN').trim(),
        kpiTargetVnd: Math.round(numVal),
        targetProfitVnd: Math.round(numVal)
      });
    }
    if (!cleanedTargets.length) {
      state.kpiModalError = 'Vui lòng nhập ít nhất 1 dòng có Mã NV và Chỉ tiêu KPI (> 0).';
      render();
      return;
    }
    state.kpiModalSaving = true;
    state.kpiModalError = '';
    render();
    try {
      if (typeof ctx.client?.saveKpiTargets !== 'function') {
        throw new Error('Chưa kết nối API lưu chỉ tiêu KPI (saveKpiTargets).');
      }
      await ctx.client.saveKpiTargets({
        ym: state.kpiModalYm,
        targets: cleanedTargets
      });
      if (destroyed) return;
      state.kpiModalOpen = false;
      ctx.onToast?.(`Đã lưu chỉ tiêu KPI tháng ${state.kpiModalYm} (${cleanedTargets.length} nhân sự).`, 'success');
      await loadAll();
    } catch (err) {
      if (destroyed) return;
      state.kpiModalError = err?.message || 'Lưu chỉ tiêu KPI thất bại.';
      ctx.onToast?.(state.kpiModalError, 'error');
    } finally {
      state.kpiModalSaving = false;
      if (!destroyed) render();
    }
  }

  function renderSmartKpiModal() {
    if (!state.kpiModalOpen || !canManageKpi) return null;
    const backdrop = el(doc, 'div', 'ops-modal-backdrop');
    backdrop.setAttribute('data-smart-kpi-backdrop', '1');
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) {
        state.kpiModalOpen = false;
        render();
      }
    });

    const modal = el(doc, 'div', 'ops-modal ops-smart-kpi-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-label', 'Thiết lập KPI tháng');
    modal.setAttribute('data-smart-kpi-modal', '1');

    const head = el(doc, 'div', 'ops-modal-head');
    const titleWrap = el(doc, 'div', '');
    titleWrap.appendChild(el(doc, 'h3', 'ops-modal-title', 'Thiết lập KPI tháng (1 nơi nhập duy nhất trên Web)'));
    titleWrap.appendChild(el(
      doc,
      'p',
      'ops-dash-card-sub',
      'Nhập theo (Mã NV, Văn phòng, Kỳ tháng). Nhân sự chưa có mục tiêu sẽ hiển thị "Chưa giao KPI" (không tự suy theo chức danh).'
    ));
    const closeBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Đóng');
    closeBtn.addEventListener('click', () => {
      state.kpiModalOpen = false;
      render();
    });
    head.append(titleWrap, closeBtn);
    modal.appendChild(head);

    const monthRow = el(doc, 'div', 'ops-dash-inline-btns');
    monthRow.style.alignItems = 'center';
    const ymLbl = el(doc, 'label', '', 'Kỳ tháng:');
    const ymInp = doc.createElement('input');
    ymInp.type = 'month';
    ymInp.className = 'ops-input';
    ymInp.value = state.kpiModalYm;
    ymInp.setAttribute('data-kpi-modal-ym', '1');
    ymInp.addEventListener('change', () => {
      if (/^\d{4}-\d{2}$/.test(ymInp.value)) {
        state.kpiModalYm = ymInp.value;
        openSmartKpiModal();
      }
    });
    monthRow.append(ymLbl, ymInp);
    modal.appendChild(monthRow);

    if (state.kpiModalError) {
      modal.appendChild(el(doc, 'div', 'ops-alert ops-alert-red', state.kpiModalError));
    }

    if (state.kpiModalLoading) {
      modal.appendChild(el(doc, 'div', 'ops-loading-box', 'Đang tải bảng chỉ tiêu KPI...'));
    } else {
      const rowsWrap = el(doc, 'div', 'ops-smart-kpi-modal-rows');
      state.kpiModalRows.forEach((row, idx) => {
        const line = el(doc, 'div', 'ops-smart-kpi-modal-row');
        line.setAttribute('data-kpi-modal-row', String(idx));

        const inpId = doc.createElement('input');
        inpId.type = 'text';
        inpId.className = 'ops-input';
        inpId.placeholder = 'Mã NV (vd: NV001)';
        inpId.value = row.staffId || '';
        inpId.setAttribute('data-kpi-field', 'staffId');
        inpId.addEventListener('input', () => { row.staffId = inpId.value; });

        const inpName = doc.createElement('input');
        inpName.type = 'text';
        inpName.className = 'ops-input';
        inpName.placeholder = 'Họ tên nhân viên';
        inpName.value = row.staffName || '';
        inpName.setAttribute('data-kpi-field', 'staffName');
        inpName.addEventListener('input', () => { row.staffName = inpName.value; });

        const selBranch = doc.createElement('select');
        selBranch.className = 'ops-select';
        selBranch.setAttribute('data-kpi-field', 'branchCode');
        for (const bOpt of BRANCH_OPTIONS.filter((b) => b.value)) {
          const o = doc.createElement('option');
          o.value = bOpt.value;
          o.textContent = bOpt.value;
          if ((row.branchCode || 'VPĐN') === bOpt.value) o.selected = true;
          selBranch.appendChild(o);
        }
        selBranch.addEventListener('change', () => { row.branchCode = selBranch.value; });

        const inpTarget = doc.createElement('input');
        inpTarget.type = 'number';
        inpTarget.min = '0';
        inpTarget.step = '100000';
        inpTarget.className = 'ops-input';
        inpTarget.placeholder = 'Chưa giao KPI';
        inpTarget.value = row.kpiTargetVnd || '';
        inpTarget.setAttribute('data-kpi-field', 'kpiTargetVnd');
        inpTarget.addEventListener('input', () => { row.kpiTargetVnd = inpTarget.value; });

        const delBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Xóa');
        delBtn.type = 'button';
        delBtn.addEventListener('click', () => {
          state.kpiModalRows.splice(idx, 1);
          render();
        });

        line.append(inpId, inpName, selBranch, inpTarget, delBtn);
        rowsWrap.appendChild(line);
      });
      modal.appendChild(rowsWrap);
    }

    const foot = el(doc, 'div', 'ops-dash-inline-btns');
    foot.style.justifyContent = 'space-between';

    const addRowBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', '+ Thêm dòng NV');
    addRowBtn.type = 'button';
    addRowBtn.setAttribute('data-action', 'add-smart-kpi-row');
    addRowBtn.addEventListener('click', () => {
      state.kpiModalRows.push({
        staffId: '',
        staffName: '',
        staffEmail: '',
        branchCode: state.branch || 'VPĐN',
        kpiTargetVnd: ''
      });
      render();
    });

    const rightBtns = el(doc, 'div', 'ops-dash-inline-btns');
    rightBtns.style.marginTop = '0';
    const cancelBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', () => {
      state.kpiModalOpen = false;
      render();
    });
    const saveBtn = el(
      doc,
      'button',
      'ops-smart-btn-primary',
      state.kpiModalSaving ? 'Đang lưu...' : 'Lưu chỉ tiêu KPI'
    );
    saveBtn.type = 'button';
    saveBtn.disabled = state.kpiModalSaving;
    saveBtn.setAttribute('data-action', 'save-smart-kpi-modal');
    saveBtn.addEventListener('click', () => handleSaveSmartKpiModal());

    rightBtns.append(cancelBtn, saveBtn);
    foot.append(addRowBtn, rightBtns);
    modal.appendChild(foot);
    backdrop.appendChild(modal);
    return backdrop;
  }

  async function handleSetTestDataFlag({ targetType = 'voucher', ids = [], isTestData = true, reason = '' } = {}) {
    if (!canToggleTestData || state.testFlagBusy) return;
    const cleanIds = (Array.isArray(ids) ? ids : String(ids || '').split(/[\s,;]+/))
      .map((x) => String(x || '').trim().toUpperCase())
      .filter(Boolean);
    if (!cleanIds.length) {
      ctx.onToast?.('Vui lòng nhập ít nhất 1 mã đơn hoặc mã phiếu cần gắn/gỡ cờ TEST.', 'warn');
      return;
    }
    state.testFlagBusy = true;
    render();
    try {
      const apiClient = ctx.opsClient || ctx.client;
      const normType = ['order', 'voucher', 'bundle'].includes(String(targetType || '').toLowerCase())
        ? String(targetType).toLowerCase()
        : 'voucher';
      const orderCodes = [];
      const voucherIds = [];
      const proposalNos = [];
      if (normType === 'order') {
        orderCodes.push(...cleanIds);
      } else if (normType === 'voucher') {
        voucherIds.push(...cleanIds);
      } else {
        for (const cid of cleanIds) {
          if (/^TIMESBK/i.test(cid)) orderCodes.push(cid);
          else if (/^DNC\d+/i.test(cid)) proposalNos.push(cid);
          else voucherIds.push(cid);
        }
      }
      const body = {
        targetType: normType,
        ids: cleanIds,
        ...(orderCodes.length ? { orderCodes } : {}),
        ...(voucherIds.length ? { voucherIds } : {}),
        ...(proposalNos.length ? { proposalNos } : {}),
        isTestData: Boolean(isTestData),
        reason: String(reason || '').trim()
      };
      if (apiClient && typeof apiClient.setTestDataFlag === 'function') {
        await apiClient.setTestDataFlag(body);
      } else if (apiClient && typeof apiClient._request === 'function') {
        await apiClient._request('/api/ops-vouchers', {
          method: 'POST',
          body: { action: 'set_test_data_flag', ...body }
        });
      } else {
        throw new Error('Chưa kết nối API gắn/gỡ cờ TEST (setTestDataFlag).');
      }
      if (destroyed) return;
      state.testFlagIdsInput = '';
      state.testFlagReasonInput = '';
      ctx.onToast?.(
        isTestData
          ? `Đã gắn cờ dữ liệu TEST cho ${cleanIds.join(', ')} (tách khỏi báo cáo thật & điểm QR thật).`
          : `Đã gỡ cờ dữ liệu TEST cho ${cleanIds.join(', ')} (khôi phục về dữ liệu thật).`,
        'success'
      );
      state.testFlagBusy = false;
      await loadAll();
    } catch (err) {
      if (destroyed) return;
      state.testFlagBusy = false;
      ctx.onToast?.(`Cập nhật cờ TEST thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
      render();
    }
  }

  function buildDataTruncatedBanner(dataObj) {
    const isTruncated = Boolean(
      dataObj?.dataTruncatedWarning === true
      || dataObj?.meta?.dataTruncatedWarning === true
      || dataObj?.meta?.truncatedOrders === true
      || dataObj?.meta?.truncatedVouchers === true
    );
    if (!isTruncated) return null;
    const rawCols = Array.isArray(dataObj?.truncatedCollections)
      ? dataObj.truncatedCollections
      : (Array.isArray(dataObj?.meta?.truncatedCollections) ? dataObj.meta.truncatedCollections : []);
    const colLabels = rawCols
      .map((c) => TRUNCATED_COLLECTION_LABELS[String(c || '').trim()] || String(c || '').trim())
      .filter(Boolean);
    const colSuffix = colLabels.length > 0 ? ` (${colLabels.join(', ')})` : '';
    const notice = el(
      doc,
      'div',
      'ops-alert ops-alert-amber',
      `Cảnh báo chạm trần dữ liệu truy vấn${colSuffix}: Số liệu kỳ lọc vượt giới hạn tải nhanh (2.000 bản ghi/nhóm). Vui lòng thu hẹp kỳ lọc hoặc chi nhánh để đối chiếu chính xác tuyệt đối.`
    );
    notice.setAttribute('data-data-truncated-warning', 'true');
    notice.setAttribute('data-dash-truncated-warning', 'true');
    return notice;
  }

  function buildTestDataToggleControl() {
    if (!canToggleTestData) return null;
    const btn = el(
      doc,
      'button',
      `ops-btn ops-btn-sm ${state.includeTestData ? 'ops-dash-btn-terracotta' : 'ops-btn-outline'}`,
      state.includeTestData ? 'Đang xem dữ liệu TEST' : 'Xem dữ liệu TEST'
    );
    btn.type = 'button';
    btn.setAttribute('data-test-data-toggle', 'true');
    btn.setAttribute('data-action', 'toggle-test-data-mode');
    btn.setAttribute('aria-pressed', state.includeTestData ? 'true' : 'false');
    btn.addEventListener('click', () => {
      state.includeTestData = !state.includeTestData;
      state.testDataMode = state.includeTestData ? 'only_test' : 'exclude_test';
      loadAll();
    });
    return btn;
  }

  function buildTestDataLookupPanel(dataObj) {
    if (!canToggleTestData || !state.includeTestData) return null;
    const panel = el(doc, 'section', 'ops-dash-card');
    panel.setAttribute('data-test-data-panel', 'true');
    panel.style.background = '#FFFBEB';
    panel.style.borderColor = '#F59E0B';

    const head = el(doc, 'div', 'ops-dash-card-head');
    const info = el(doc, 'div', '');
    info.appendChild(el(doc, 'h2', 'ops-dash-card-title', 'Chế độ tra cứu dữ liệu TEST (Chỉ Founder / SuperAdmin)'));
    info.appendChild(el(
      doc,
      'p',
      'ops-dash-card-sub',
      'Bản ghi gắn cờ isTestData được tách riêng khỏi báo cáo thật, công nợ và điểm QR thật (không xóa lịch sử).'
    ));

    const modeWrap = el(doc, 'div', 'ops-dash-inline-btns');
    modeWrap.style.marginTop = '0';
    const modeSel = doc.createElement('select');
    modeSel.className = 'ops-select';
    modeSel.setAttribute('aria-label', 'Chế độ lọc dữ liệu TEST');
    modeSel.setAttribute('data-test-data-mode-select', 'true');
    [
      { value: 'only_test', label: 'Chỉ dữ liệu TEST' },
      { value: 'include_all', label: 'Gộp cả dữ liệu thật + TEST' }
    ].forEach((opt) => {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if (state.testDataMode === opt.value) o.selected = true;
      modeSel.appendChild(o);
    });
    modeSel.addEventListener('change', () => {
      state.testDataMode = modeSel.value === 'include_all' ? 'include_all' : 'only_test';
      loadAll();
    });
    modeWrap.appendChild(modeSel);
    head.append(info, modeWrap);
    panel.appendChild(head);

    // Existing test records returned by API (if any) with 1-click tag/untag buttons
    const records = Array.isArray(dataObj?.testDataRecords)
      ? dataObj.testDataRecords
      : (Array.isArray(dataObj?.testRecords) ? dataObj.testRecords : []);
    if (records.length > 0) {
      const list = el(doc, 'div', 'ops-dash-compact-list');
      list.setAttribute('data-test-data-records-list', 'true');
      for (const rec of records.slice(0, 20)) {
        const recId = String(rec.id || rec.voucherNo || rec.orderCode || '').trim();
        if (!recId) continue;
        const recType = String(rec.recordType || rec.targetType || (rec.voucherNo ? 'voucher' : 'order')).trim().toLowerCase();
        const recAmount = Number(rec.amountVnd ?? rec.amount ?? 0) || 0;
        const isCurrentlyTest = rec.isTestData !== false;
        const row = el(doc, 'div', 'ops-dash-list-row');
        row.setAttribute('data-test-record-id', recId);
        const left = el(doc, 'div', 'ops-dash-list-left');
        left.append(
          el(doc, 'strong', '', `${recId}${rec.orderCode && rec.orderCode !== recId ? ` \u00b7 ${rec.orderCode}` : ''}`),
          el(doc, 'span', 'ops-dash-list-sub', [rec.label || rec.partyName || '', recAmount > 0 ? formatVnd(recAmount) : '', isCurrentlyTest ? 'Đang gắn cờ TEST' : 'Dữ liệu thật'].filter(Boolean).join(' \u00b7 '))
        );
        const toggleBtn = el(
          doc,
          'button',
          'ops-btn ops-btn-outline ops-btn-sm',
          isCurrentlyTest ? 'Gỡ cờ TEST' : 'Gắn cờ TEST'
        );
        toggleBtn.type = 'button';
        toggleBtn.disabled = state.testFlagBusy;
        toggleBtn.setAttribute('data-action', 'set-test-data-flag');
        toggleBtn.setAttribute('data-target-id', recId);
        toggleBtn.setAttribute('data-next-is-test', isCurrentlyTest ? 'false' : 'true');
        toggleBtn.addEventListener('click', () => {
          handleSetTestDataFlag({
            targetType: recType,
            ids: [recId],
            isTestData: !isCurrentlyTest,
            reason: isCurrentlyTest ? 'Founder gỡ cờ TEST' : 'Founder gắn cờ TEST'
          });
        });
        row.append(left, toggleBtn);
        list.appendChild(row);
      }
      panel.appendChild(list);
    }

    // Manual tag/untag toolbar for arbitrary IDs (e.g. PT1001, PT1002 or TIMESBKxxxx)
    const formRow = el(doc, 'div', 'ops-dash-inline-btns');
    formRow.style.alignItems = 'center';
    formRow.setAttribute('data-test-data-flag-form', 'true');

    const typeSel = doc.createElement('select');
    typeSel.className = 'ops-select';
    typeSel.setAttribute('aria-label', 'Loại đối tượng gắn cờ TEST');
    typeSel.setAttribute('data-test-flag-field', 'targetType');
    [
      { value: 'voucher', label: 'Phiếu thu/chi' },
      { value: 'order', label: 'Đơn hàng' },
      { value: 'bundle', label: 'Trọn bộ đơn + phiếu' }
    ].forEach((t) => {
      const o = doc.createElement('option');
      o.value = t.value;
      o.textContent = t.label;
      if (state.testFlagTargetType === t.value) o.selected = true;
      typeSel.appendChild(o);
    });
    typeSel.addEventListener('change', () => { state.testFlagTargetType = typeSel.value; });

    const idsInp = doc.createElement('input');
    idsInp.type = 'text';
    idsInp.className = 'ops-input';
    idsInp.style.flex = '1 1 180px';
    idsInp.placeholder = 'Nhập mã (vd: PT1001, PT1002)...';
    idsInp.value = state.testFlagIdsInput;
    idsInp.setAttribute('data-test-flag-field', 'ids');
    idsInp.addEventListener('input', () => { state.testFlagIdsInput = idsInp.value; });

    const reasonInp = doc.createElement('input');
    reasonInp.type = 'text';
    reasonInp.className = 'ops-input';
    reasonInp.style.flex = '1 1 160px';
    reasonInp.placeholder = 'Lý do (tùy chọn)';
    reasonInp.value = state.testFlagReasonInput;
    reasonInp.setAttribute('data-test-flag-field', 'reason');
    reasonInp.addEventListener('input', () => { state.testFlagReasonInput = reasonInp.value; });

    const markBtn = el(doc, 'button', 'ops-btn ops-dash-btn-terracotta ops-btn-sm', state.testFlagBusy ? 'Đang lưu...' : 'Gắn cờ TEST');
    markBtn.type = 'button';
    markBtn.disabled = state.testFlagBusy;
    markBtn.setAttribute('data-action', 'mark-test-data-flag');
    markBtn.addEventListener('click', () => {
      handleSetTestDataFlag({
        targetType: state.testFlagTargetType,
        ids: state.testFlagIdsInput,
        isTestData: true,
        reason: state.testFlagReasonInput
      });
    });

    const unmarkBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Gỡ cờ TEST');
    unmarkBtn.type = 'button';
    unmarkBtn.disabled = state.testFlagBusy;
    unmarkBtn.setAttribute('data-action', 'unmark-test-data-flag');
    unmarkBtn.addEventListener('click', () => {
      handleSetTestDataFlag({
        targetType: state.testFlagTargetType,
        ids: state.testFlagIdsInput,
        isTestData: false,
        reason: state.testFlagReasonInput
      });
    });

    formRow.append(typeSel, idsInp, reasonInp, markBtn, unmarkBtn);
    panel.appendChild(formRow);
    return panel;
  }

  function renderSmartDashboardSection(activeRoleView) {
    const smart = buildNormalizedSmartState(activeRoleView);
    const { core, businessDebts, directorDebt, showDirectorDebtRow, chartSeries } = smart;

    root.setAttribute('data-smart-dashboard', '1');
    root.setAttribute('data-smart-role-view', activeRoleView);

    // 1. v6.8.41 (T22-M02): Compact 1-line Header on light page background (ZERO navy banner, ZERO duplicate actions)
    const header = el(doc, 'header', 'ops-dash-compact-bar');
    header.setAttribute('data-dash-compact-header', 'true');
    header.setAttribute('data-ops-dashboard-compact', 'true');

    const hLeft = el(doc, 'div', 'ops-dash-compact-left');
    const actorSum = (smartData?.actorSummary && typeof smartData.actorSummary === 'object')
      ? smartData.actorSummary
      : (dashData?.actorSummary && typeof dashData.actorSummary === 'object' ? dashData.actorSummary : {});
    const salesRealName = String(actorSum.name || actor.name || actor.displayName || 'Sales').trim();
    const salesRealBranch = formatDashboardBranchLabel(
      actorSum.branchCode || actor.branchCode || '',
      actorSum.branchLabel || actor.branchLabel || ''
    );
    const titleText = activeRoleView === SMART_DASHBOARD_ROLES.ACCOUNTANT
      ? 'Tài chính'
      : (activeRoleView === SMART_DASHBOARD_ROLES.SALES
        ? (salesRealBranch ? `${salesRealName} \u00b7 ${salesRealBranch}` : salesRealName)
        : 'Điều hành');
    const titleEl = el(doc, 'h1', 'ops-dash-compact-title', titleText);
    titleEl.setAttribute('data-dash-compact-title', 'true');
    const updatedEl = el(
      doc,
      'span',
      'ops-dash-updated-at',
      `Cập nhật ${formatVnUpdatedTime(lastUpdatedAtMs)}`
    );
    updatedEl.setAttribute('data-dash-updated-at', 'true');
    hLeft.append(titleEl, updatedEl);

    const hRight = el(doc, 'div', 'ops-dash-compact-right');
    if (canSwitchSmartRole) {
      const lensSelect = doc.createElement('select');
      lensSelect.className = 'ops-dash-lens-select';
      lensSelect.setAttribute('aria-label', 'Chuyển góc nhìn Dashboard');
      lensSelect.setAttribute('data-smart-role-switcher', '1');
      for (const tab of SMART_ROLE_TABS) {
        const opt = doc.createElement('option');
        opt.value = tab.key;
        opt.textContent = `Góc nhìn: ${tab.label}`;
        opt.setAttribute('data-smart-role-opt', tab.key);
        if (activeRoleView === tab.key) opt.selected = true;
        lensSelect.appendChild(opt);
      }
      lensSelect.addEventListener('change', () => {
        const nextRole = lensSelect.value;
        if (!['founder', 'accountant', 'sales'].includes(nextRole) || state.roleView === nextRole) return;
        state.roleView = nextRole;
        state.userSwitchedRole = true;
        loadAll();
      });
      hRight.appendChild(lensSelect);
    }

    const refreshBtn = doc.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = `ops-dash-refresh-btn${isRefreshing ? ' is-loading' : ''}`;
    refreshBtn.setAttribute('data-action', 'refresh-dashboard');
    refreshBtn.setAttribute('aria-label', 'Làm mới số liệu');
    refreshBtn.setAttribute('title', 'Làm mới số liệu');
    refreshBtn.disabled = isRefreshing;
    refreshBtn.appendChild(createRefreshIconSvg(doc));
    refreshBtn.addEventListener('click', () => loadAll({ isManualRefresh: true }));
    hRight.appendChild(refreshBtn);

    header.append(hLeft, hRight);
    root.appendChild(header);

    // Thẻ 25 #4: Quick outside-order voucher actions on Smart Dashboard ONLY when canCreateOutsideVoucher === true (NV005 Lan Anh)
    const activeDataEnv = String(ctx?.bootstrap?.config?.activeDataEnv || actor?.dataEnv || 'pilot').trim().toLowerCase();
    if (canActorCreateOutsideVoucherUi(actor, { dataEnv: activeDataEnv })) {
      const ovBar = el(doc, 'section', 'ops-dash-card');
      ovBar.setAttribute('data-outside-voucher-quick-actions', 'true');
      ovBar.style.display = 'flex';
      ovBar.style.flexWrap = 'wrap';
      ovBar.style.alignItems = 'center';
      ovBar.style.justifyContent = 'space-between';
      ovBar.style.gap = '10px';
      ovBar.appendChild(el(doc, 'strong', '', 'Lập phiếu thu/chi ngoài đơn'));
      const ovBtns = el(doc, 'div', 'ops-fin-inline-flex');
      ovBtns.style.gap = '8px';
      const modalHost = doc.getElementById('tt-ops-root') || doc.body;

      const ptBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', '+ Lập phiếu thu');
      ptBtn.type = 'button';
      ptBtn.setAttribute('data-action', 'open-outside-voucher-pt');
      ptBtn.setAttribute('data-outside-voucher-btn', 'PT');
      ptBtn.addEventListener('click', () => {
        openOutsideVoucherModal({
          voucherType: 'PT',
          client: ctx.client,
          actor,
          doc,
          hostEl: modalHost,
          toast: ctx.onToast,
          dataEnv: activeDataEnv
        });
      });

      const pcBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', '+ Lập phiếu chi');
      pcBtn.type = 'button';
      pcBtn.setAttribute('data-action', 'open-outside-voucher-pc');
      pcBtn.setAttribute('data-outside-voucher-btn', 'PC');
      pcBtn.addEventListener('click', () => {
        openOutsideVoucherModal({
          voucherType: 'PC',
          client: ctx.client,
          actor,
          doc,
          hostEl: modalHost,
          toast: ctx.onToast,
          dataEnv: activeDataEnv
        });
      });

      ovBtns.append(ptBtn, pcBtn);
      ovBar.appendChild(ovBtns);
      root.appendChild(ovBar);
    }

    const smartTruncBanner = buildDataTruncatedBanner(smartData);
    if (smartTruncBanner) {
      root.appendChild(smartTruncBanner);
    }

    // 2. Smart Filter Toolbar (Period + Branch + Fund Account Group)
    const toolbar = el(doc, 'div', 'ops-smart-toolbar');
    toolbar.appendChild(buildPeriodToolbar());

    const filters = el(doc, 'div', 'ops-smart-filters');
    if (canViewAllBranches && activeRoleView !== SMART_DASHBOARD_ROLES.SALES) {
      const brSelect = doc.createElement('select');
      brSelect.className = 'ops-smart-select';
      brSelect.setAttribute('aria-label', 'Lọc theo chi nhánh');
      brSelect.setAttribute('data-smart-filter', 'branch');
      for (const opt of BRANCH_OPTIONS) {
        const o = doc.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        if (state.branch === opt.value) o.selected = true;
        brSelect.appendChild(o);
      }
      brSelect.addEventListener('change', () => {
        state.branch = brSelect.value;
        loadAll();
      });
      filters.appendChild(brSelect);
    }

    if (activeRoleView !== SMART_DASHBOARD_ROLES.SALES) {
      const fundSelect = doc.createElement('select');
      fundSelect.className = 'ops-smart-select';
      fundSelect.setAttribute('aria-label', 'Lọc theo nguồn tiền');
      fundSelect.setAttribute('data-smart-filter', 'fundAccountGroup');
      for (const opt of SMART_FUND_ACCOUNT_GROUPS) {
        const o = doc.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        if (state.fundAccountGroup === opt.value) o.selected = true;
        fundSelect.appendChild(o);
      }
      fundSelect.addEventListener('change', () => {
        state.fundAccountGroup = fundSelect.value;
        loadAll();
      });
      filters.appendChild(fundSelect);

      const testToggleBtn = buildTestDataToggleControl();
      if (testToggleBtn) filters.appendChild(testToggleBtn);
    }
    if (filters.childNodes.length > 0) toolbar.appendChild(filters);
    root.appendChild(toolbar);

    if (activeRoleView !== SMART_DASHBOARD_ROLES.SALES) {
      const smartTestPanel = buildTestDataLookupPanel(smartData);
      if (smartTestPanel) root.appendChild(smartTestPanel);
    }

    // 3. Smart KPI Grid (all cards have data-drilldown-key & click -> onNavigate)
    const kpiGrid = el(doc, 'section', 'ops-smart-kpi-grid');
    kpiGrid.setAttribute('data-smart-kpi-grid', '1');
    kpiGrid.setAttribute('aria-label', 'Chỉ số KPI chính');

    const kpiSpecs = activeRoleView === SMART_DASHBOARD_ROLES.SALES
      ? [
        {
          key: 'sales_revenue',
          label: 'Doanh thu của tôi',
          value: formatVnd(core.revenueVnd),
          sub: 'Loại 100% đơn hủy',
          action: 'Mở đơn hàng đã lọc',
          variant: 'is-hero',
          nav: ['orders', buildSmartDrilldownFilter({ scope: 'mine', metric: 'revenue' })]
        },
        {
          key: 'sales_profit',
          label: 'Lãi đơn của tôi',
          value: formatVnd(core.profitVnd),
          isNegative: core.profitVnd < 0,
          sub: 'Chỉ tính đơn đủ giá NET',
          action: 'Xem chi tiết đơn',
          variant: 'is-accent',
          nav: ['orders', buildSmartDrilldownFilter({ scope: 'mine', metric: 'profit' })]
        },
        {
          key: 'sales_kpi',
          label: 'Chỉ tiêu KPI tháng',
          value: core.myKpiStatus.hasKpi ? core.myKpiStatus.label : 'Chưa giao KPI',
          sub: core.myKpiStatus.hasKpi
            ? `Mục tiêu: ${formatVnd(core.myKpiTargetVnd)}`
            : 'Chưa giao KPI (không tự suy theo chức danh)',
          action: 'Xem đơn trong kỳ',
          nav: ['orders', buildSmartDrilldownFilter({ scope: 'mine' })]
        },
        {
          key: 'sales_unpaid',
          label: 'Khách còn phải thu',
          value: formatVnd(core.remainingReceivableVnd),
          sub: `Thực thu kỳ này: ${formatVnd(core.actualReceivedVnd)}`,
          action: 'Mở đơn còn công nợ',
          nav: ['orders', buildSmartDrilldownFilter({ todoFilter: 'unpaid', scope: 'mine' })]
        }
      ]
      : (activeRoleView === SMART_DASHBOARD_ROLES.ACCOUNTANT
        ? [
          {
            key: 'revenue',
            label: 'Doanh thu (Khớp Founder)',
            value: formatVnd(core.revenueVnd),
            sub: 'Loại 100% đơn hủy',
            action: 'Mở danh sách đơn',
            variant: 'is-hero',
            nav: ['orders', buildSmartDrilldownFilter({ metric: 'revenue' })]
          },
          {
            key: 'actual_received',
            label: 'Thực thu đã xác nhận',
            value: formatVnd(core.actualReceivedVnd),
            sub: 'Khớp sao kê & Phiếu thu',
            action: 'Mở Đối soát thu',
            nav: ['finance', buildSmartFinanceDrilldown({
              section: 'reconcile',
              subTab: 'reconcile_2027',
              mode: 'thuchi',
              tab: 'PT',
              voucherType: 'PT',
              direction: 'in'
            }, { includeFundSource: true })]
          },
          {
            key: 'actual_paid',
            label: 'Thực chi đã xác nhận',
            value: formatVnd(core.actualPaidVnd),
            sub: 'Đã tách chuyển quỹ nội bộ',
            action: 'Mở Đối soát chi',
            nav: ['finance', buildSmartFinanceDrilldown({
              section: 'reconcile',
              subTab: 'reconcile_2027',
              mode: 'thuchi',
              tab: 'PC',
              voucherType: 'PC',
              direction: 'out',
              pcStatus: 'PAID'
            }, { includeFundSource: true })]
          },
          {
            key: 'profit',
            label: 'Lợi nhuận (Khớp Founder)',
            value: formatVnd(core.profitVnd),
            isNegative: core.profitVnd < 0,
            sub: `CP vận hành: ${formatVnd(core.opexVnd)}`,
            action: 'Mở Báo cáo chi tiết',
            variant: 'is-accent',
            nav: ['finance', buildSmartDrilldownFilter({ subTab: 'reports', metric: 'profit' })]
          },
          {
            key: 'unreconciled_tx',
            label: 'GD chưa đối soát / PTC',
            value: `${core.unreconciledCount} giao dịch`,
            sub: 'Cần khớp mã đơn / kiểm tra',
            action: 'Mở Đối soát 2027',
            nav: ['finance', buildSmartDrilldownFilter({ subTab: 'reconcile', todoFilter: 'unreconciled' })]
          },
          {
            key: 'supplier_fund',
            label: 'Quỹ & Kho Voucher NCC',
            value: formatVnd(core.supplierFundBalanceVnd),
            sub: `${core.supplierVoucherAvailableCount} mã Voucher sẵn sàng`,
            action: 'Mở Quỹ & Kho Voucher',
            nav: ['suppliers', buildSmartDrilldownFilter({ subview: 'fund_voucher' })]
          }
        ]
        : [
          {
            key: 'revenue',
            label: 'Doanh thu (Khớp Kế toán)',
            value: formatVnd(core.revenueVnd),
            sub: 'Loại 100% đơn hủy',
            action: 'Mở danh sách đơn',
            variant: 'is-hero',
            nav: ['orders', buildSmartDrilldownFilter({ metric: 'revenue' })]
          },
          {
            key: 'cost',
            label: 'Chi phí / Giá vốn NET',
            value: formatVnd(core.costVnd),
            sub: `CP vận hành: ${formatVnd(core.opexVnd)}`,
            action: 'Xem chi phí trên đơn',
            nav: ['orders', buildSmartDrilldownFilter({ metric: 'cost' })]
          },
          {
            key: 'profit',
            label: 'Lợi nhuận (Khớp Kế toán)',
            value: formatVnd(core.profitVnd),
            isNegative: core.profitVnd < 0,
            sub: 'Đồng bộ 100% giữa Founder & Kế toán',
            action: 'Mở Báo cáo lợi nhuận',
            variant: 'is-accent',
            nav: ['finance', buildSmartDrilldownFilter({ subTab: 'reports', metric: 'profit' })]
          },
          {
            key: 'actual_received',
            label: 'Thực thu',
            value: formatVnd(core.actualReceivedVnd),
            sub: `Còn phải thu: ${formatVnd(core.remainingReceivableVnd)}`,
            action: 'Mở Đối soát thu',
            nav: ['finance', buildSmartFinanceDrilldown({
              section: 'reconcile',
              subTab: 'reconcile_2027',
              mode: 'thuchi',
              tab: 'PT',
              voucherType: 'PT',
              direction: 'in'
            }, { includeFundSource: true })]
          },
          {
            key: 'actual_paid',
            label: 'Thực chi',
            value: formatVnd(core.actualPaidVnd),
            sub: 'Dòng tiền chi thực tế',
            action: 'Mở Đối soát chi',
            nav: ['finance', buildSmartFinanceDrilldown({
              section: 'reconcile',
              subTab: 'reconcile_2027',
              mode: 'thuchi',
              tab: 'PC',
              voucherType: 'PC',
              direction: 'out',
              pcStatus: 'PAID'
            }, { includeFundSource: true })]
          },
          {
            key: 'supplier_fund',
            label: 'Quỹ & Kho Voucher NCC',
            value: formatVnd(core.supplierFundBalanceVnd),
            sub: `${core.supplierVoucherAvailableCount} mã Voucher sẵn sàng`,
            action: 'Mở Quỹ & Kho Voucher',
            nav: ['suppliers', buildSmartDrilldownFilter({ subview: 'fund_voucher' })]
          }
        ]);

    for (const spec of kpiSpecs) {
      const card = doc.createElement('button');
      card.type = 'button';
      card.className = `ops-smart-kpi-card${spec.variant ? ` ${spec.variant}` : ''}`;
      card.setAttribute('data-drilldown-key', spec.key);
      card.appendChild(el(doc, 'span', 'ops-smart-kpi-lbl', spec.label));
      const valNode = el(doc, 'strong', `ops-smart-kpi-val${spec.isNegative ? ' is-negative' : ''}`, spec.value);
      card.appendChild(valNode);
      card.appendChild(el(doc, 'span', 'ops-smart-kpi-sub', spec.sub));
      card.appendChild(el(doc, 'span', 'ops-smart-kpi-action', spec.action));
      card.addEventListener('click', () => callNavigate(spec.nav[0], spec.nav[1]));
      kpiGrid.appendChild(card);
    }
    root.appendChild(kpiGrid);

    // 4. Multi-Period Grouped Bar Chart (Pure SVG)
    const chartEl = renderSmartMultiPeriodBarChart(doc, {
      series: chartSeries,
      roleView: activeRoleView,
      granularity: state.chartGranularity,
      periodsCount: state.chartPeriods,
      onGranularityChange: (nextGran, nextDefaultCount) => {
        state.chartGranularity = nextGran;
        state.chartPeriods = nextDefaultCount;
        loadAll();
      },
      onPeriodsCountChange: (nextCount) => {
        state.chartPeriods = nextCount;
        loadAll();
      },
      onBarClick: ({ periodKey, metricKey }) => {
        if (metricKey === 'actualReceivedVnd' || metricKey === 'actualPaidVnd') {
          const isRecv = metricKey === 'actualReceivedVnd';
          const barYm = /^\d{4}-\d{2}$/.test(String(periodKey || '')) ? String(periodKey) : undefined;
          callNavigate('finance', buildSmartFinanceDrilldown({
            section: 'reconcile',
            subTab: 'reconcile_2027',
            mode: 'thuchi',
            tab: isRecv ? 'PT' : 'PC',
            voucherType: isRecv ? 'PT' : 'PC',
            periodKey,
            ...(barYm ? { ym: barYm } : {}),
            direction: isRecv ? 'in' : 'out'
          }, { includeFundSource: true }));
        } else {
          callNavigate('orders', buildSmartDrilldownFilter({
            periodKey,
            metric: metricKey
          }));
        }
      }
    });
    root.appendChild(chartEl);

    // 5. Separated Debt Card (.ops-smart-debt-card / .ops-smart-debt-table)
    const debtCard = el(doc, 'section', 'ops-smart-debt-card');
    debtCard.setAttribute('data-smart-debt-card', '1');
    const debtHead = el(doc, 'div', 'ops-dash-card-head');
    const debtTitleBox = el(doc, 'div', '');
    debtTitleBox.appendChild(el(
      doc,
      'h2',
      'ops-smart-chart-title',
      showDirectorDebtRow ? 'Bảng Công nợ (Tách riêng Công nợ kinh doanh & Giám đốc)' : 'Bảng Công nợ kinh doanh'
    ));
    debtTitleBox.appendChild(el(
      doc,
      'p',
      'ops-smart-chart-sub',
      'Bấm từng dòng công nợ để mở đúng danh sách đã lọc (loại 100% đơn hủy).'
    ));
    debtHead.appendChild(debtTitleBox);
    debtCard.appendChild(debtHead);

    const smartDebtScopeNote = resolveDebtScopeNote(smartData, state.fundAccountGroup);
    if (smartDebtScopeNote) {
      const scopeBanner = el(doc, 'div', 'ops-alert ops-alert-amber', smartDebtScopeNote);
      scopeBanner.setAttribute('data-debt-scope-note', 'true');
      debtCard.appendChild(scopeBanner);
    }

    const tblWrap = el(doc, 'div', 'ops-smart-debt-table-wrap');
    const tbl = el(doc, 'table', 'ops-smart-debt-table');
    tbl.setAttribute('data-smart-debt-table', '1');

    const thead = doc.createElement('thead');
    const hRow = doc.createElement('tr');
    ['Hạng mục công nợ', 'Phạm vi', 'Số dư hiện tại', 'Thao tác'].forEach((h, idx) => {
      hRow.appendChild(el(doc, 'th', idx === 2 ? 'is-num' : '', h));
    });
    thead.appendChild(hRow);
    tbl.appendChild(thead);

    // Business debt tbody
    const bizBody = doc.createElement('tbody');
    bizBody.setAttribute('data-smart-business-debt-group', '1');
    const bizHdr = doc.createElement('tr');
    bizHdr.className = 'ops-smart-debt-group-hdr';
    const bizHdrTd = el(doc, 'td', '', 'Khu công nợ kinh doanh');
    bizHdrTd.colSpan = 4;
    bizHdr.appendChild(bizHdrTd);
    bizBody.appendChild(bizHdr);

    const bizRows = [
      {
        key: 'debt_customer_receivable',
        label: 'Phải thu khách hàng',
        scope: activeRoleView === SMART_DASHBOARD_ROLES.SALES ? 'Đơn tôi phụ trách' : 'Toàn phạm vi lọc',
        amountVnd: businessDebts.customerReceivableVnd,
        action: 'Xem danh sách',
        nav: activeRoleView === SMART_DASHBOARD_ROLES.SALES
          ? ['orders', buildSmartDrilldownFilter({ todoFilter: 'unpaid', scope: 'mine' })]
          : ['finance', buildSmartFinanceDrilldown({
            section: 'debts',
            subTab: 'debts',
            mode: 'congno',
            debtSide: 'customer',
            debtTab: 'RECEIVABLE',
            debtType: 'customer_receivable',
            onlyRemainingPositive: true
          }, { includeFundSource: false })]
      }
    ];
    if (activeRoleView !== SMART_DASHBOARD_ROLES.SALES) {
      bizRows.push({
        key: 'debt_supplier_payable',
        label: 'Phải trả NCC',
        scope: 'Đối chiếu dịch vụ NCC',
        amountVnd: businessDebts.supplierPayableVnd,
        action: 'Mở công nợ NCC',
        nav: ['finance', buildSmartFinanceDrilldown({
          section: 'debts',
          subTab: 'debts',
          mode: 'congno',
          debtSide: 'supplier',
          debtTab: 'PAYABLE',
          debtType: 'supplier_payable'
        }, { includeFundSource: false })]
      });
    }
    bizRows.push({
      key: 'debt_staff_advance',
      label: 'Tạm ứng nhân viên',
      scope: 'Tạm ứng & hoàn ứng vận hành',
      amountVnd: businessDebts.staffAdvanceVnd,
      action: 'Mở danh sách',
      nav: activeRoleView === SMART_DASHBOARD_ROLES.SALES
        ? ['orders', buildSmartDrilldownFilter({ todoFilter: 'staff_advance', scope: 'mine' })]
        : ['finance', buildSmartDrilldownFilter({ section: 'debts', subTab: 'debts', debtType: 'staff_advance' })]
    });

    for (const rSpec of bizRows) {
      const tr = doc.createElement('tr');
      tr.className = 'ops-smart-debt-row';
      tr.setAttribute('data-drilldown-key', rSpec.key);
      tr.setAttribute('tabindex', '0');
      const tdLbl = el(doc, 'td', '');
      tdLbl.appendChild(el(doc, 'strong', '', rSpec.label));
      const tdScope = el(doc, 'td', '', rSpec.scope);
      const tdAmt = el(doc, 'td', 'is-num', formatVnd(rSpec.amountVnd));
      const tdAct = doc.createElement('td');
      const actBtn = el(doc, 'button', 'ops-fin-link-btn', rSpec.action);
      actBtn.type = 'button';
      actBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        callNavigate(rSpec.nav[0], rSpec.nav[1]);
      });
      tdAct.appendChild(actBtn);
      tr.append(tdLbl, tdScope, tdAmt, tdAct);
      tr.addEventListener('click', () => callNavigate(rSpec.nav[0], rSpec.nav[1]));
      bizBody.appendChild(tr);
    }
    tbl.appendChild(bizBody);

    // Separate Director Debt tbody — STRICTLY Founder & Accountant ONLY; NEVER rendered for Sales!
    if (showDirectorDebtRow && directorDebt) {
      const dirBody = doc.createElement('tbody');
      dirBody.setAttribute('data-smart-director-debt-section', '1');

      const dirHdr = doc.createElement('tr');
      dirHdr.className = 'ops-smart-debt-group-hdr';
      const dirHdrTd = el(doc, 'td', '', 'Khu tách riêng: Công nợ Giám đốc (Không gộp vào công nợ kinh doanh)');
      dirHdrTd.colSpan = 4;
      dirHdr.appendChild(dirHdrTd);
      dirBody.appendChild(dirHdr);

      const dirRow = doc.createElement('tr');
      dirRow.className = 'ops-smart-director-row';
      dirRow.setAttribute('data-smart-director-debt-row', '1');
      dirRow.setAttribute('data-drilldown-key', 'director_debt');
      dirRow.setAttribute('tabindex', '0');

      const tdName = doc.createElement('td');
      tdName.appendChild(el(doc, 'strong', '', 'Công nợ Giám đốc'));
      tdName.appendChild(el(doc, 'span', 'ops-smart-director-badge', 'Chỉ Founder & Kế toán'));

      const tdMeta = el(
        doc,
        'td',
        '',
        directorDebt.partyCount > 0 ? `${directorDebt.partyCount} đối tượng theo dõi riêng` : 'Sổ công nợ tách riêng'
      );
      const tdBal = el(doc, 'td', 'is-num', formatVnd(directorDebt.balanceVnd));
      const tdOpen = doc.createElement('td');
      const openDirBtn = el(doc, 'button', 'ops-fin-link-btn', 'Mở sổ Công nợ GĐ');
      openDirBtn.type = 'button';
      openDirBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        callNavigate('finance', buildSmartDrilldownFilter({ section: 'congno', subTab: 'director_debt' }));
      });
      tdOpen.appendChild(openDirBtn);

      dirRow.append(tdName, tdMeta, tdBal, tdOpen);
      dirRow.addEventListener('click', () => {
        callNavigate('finance', buildSmartDrilldownFilter({ section: 'congno', subTab: 'director_debt' }));
      });
      dirBody.appendChild(dirRow);
      tbl.appendChild(dirBody);
    }

    tblWrap.appendChild(tbl);
    debtCard.appendChild(tblWrap);
    root.appendChild(debtCard);

    const modalNode = renderSmartKpiModal();
    if (modalNode) root.appendChild(modalNode);
  }

  function buildReportPayload() {
    const out = {
      periodMode: state.reportPeriodMode,
      periodType: state.reportPeriodMode,
      year: state.reportYear
    };
    if (state.reportPeriodMode === 'month') {
      out.month = state.reportMonth;
      out.ym = `${state.reportYear}-${String(state.reportMonth).padStart(2, '0')}`;
    } else if (state.reportPeriodMode === 'quarter') {
      out.quarter = state.reportQuarter;
    }
    if (state.branch && canViewAllBranches) {
      out.branch = state.branch;
    }
    if (state.fundAccountGroup) {
      out.fundAccountGroup = state.fundAccountGroup;
    }
    if (canToggleTestData && state.includeTestData) {
      out.includeTestData = true;
      out.testDataMode = state.testDataMode === 'include_all' ? 'include_all' : 'only_test';
    }
    return out;
  }

  async function loadAll({ isManualRefresh = false } = {}) {
    if (destroyed) return;
    if (isManualRefresh && isRefreshing) return;
    const mySeq = ++loadSeq;
    isRefreshing = true;
    loadError = '';
    root.setAttribute('data-ops-view', state.surface === 'finance_report' ? 'finance-report' : 'dashboard');

    if (isManualRefresh) {
      const existingRefBtn = root.querySelector('[data-action="refresh-dashboard"]');
      if (existingRefBtn) {
        existingRefBtn.disabled = true;
        existingRefBtn.classList.add('is-loading');
      }
    }

    if (state.surface === 'finance_report') {
      if (!isManualRefresh) {
        root.innerHTML = '<div class="ops-loading-box">Đang tổng hợp Báo cáo tài chính (Mẫu 6)...</div>';
      }
      try {
        const repPayload = buildReportPayload();
        const tasks = [ctx.client.getFinanceDashboard(repPayload)];
        if (isManagerRole && typeof ctx.client?.getHotelRoomNightsReport === 'function') {
          const rnFilter = { yearFilter: String(state.reportYear) };
          if (state.reportPeriodMode === 'month') {
            rnFilter.monthFilter = `${state.reportYear}-${String(state.reportMonth).padStart(2, '0')}`;
          }
          if (state.branch && canViewAllBranches) rnFilter.branch = state.branch;
          tasks.push(ctx.client.getHotelRoomNightsReport(rnFilter).catch(() => null));
        }
        const [rep, rn = null] = await Promise.all(tasks);
        if (destroyed || mySeq !== loadSeq) return;
        reportData = rep || {};
        roomNightsData = rn;
        lastUpdatedAtMs = Date.now();
        isRefreshing = false;
        render();
      } catch (err) {
        if (destroyed || mySeq !== loadSeq) return;
        isRefreshing = false;
        loadError = err?.message || 'Lỗi tải dữ liệu Báo cáo tài chính';
        renderError();
      }
      return;
    }

    if (!isManualRefresh) {
      root.innerHTML = '<div class="ops-loading-box">Đang tổng hợp Dashboard điều hành & chỉ số kinh doanh...</div>';
    }
    try {
      const payload = buildDashboardPayload();
      const smartPayload = buildSmartDashboardPayload();
      const hasSmartApi = typeof ctx.client?.getSmartDashboard === 'function';
      const hasLegacyApi = typeof ctx.client?.getWorkspaceDashboard === 'function';

      // v6.8.41 (T22-M01B/M02): Single source of truth smart_dashboard (avoid redundant parallel workspace_dashboard reads)
      let smartRes = null;
      let dashRes = null;
      if (hasSmartApi) {
        try {
          smartRes = await ctx.client.getSmartDashboard(smartPayload);
        } catch (smartErr) {
          if (!hasLegacyApi) throw smartErr;
          dashRes = await ctx.client.getWorkspaceDashboard(payload);
        }
      } else if (hasLegacyApi) {
        dashRes = await ctx.client.getWorkspaceDashboard(payload);
      }
      if (destroyed || mySeq !== loadSeq) return;

      smartData = smartRes && smartRes.ok !== false ? smartRes : null;
      dashData = dashRes && typeof dashRes === 'object' ? dashRes : {};

      const serverRoleRaw = smartData?.smartRole || smartData?.roleView;
      if (!state.userSwitchedRole && serverRoleRaw && ['founder', 'accountant', 'sales'].includes(String(serverRoleRaw).toLowerCase())) {
        const serverRole = String(serverRoleRaw).toLowerCase();
        if (canSwitchSmartRole || serverRole === resolveSmartRoleView(actor, dashData?.viewMode || '')) {
          state.roleView = serverRole;
        }
      }
      lastUpdatedAtMs = Date.now();
      isRefreshing = false;
      render();
    } catch (err) {
      if (destroyed || mySeq !== loadSeq) return;
      isRefreshing = false;
      loadError = err?.message || 'Lỗi tải dữ liệu Dashboard';
      renderError();
    }
  }

  function renderError() {
    root.innerHTML = '';
    const box = el(doc, 'div', 'ops-alert ops-alert-red', `Không thể tải dữ liệu: ${loadError}`);
    const retry = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Thử lại');
    retry.type = 'button';
    retry.addEventListener('click', () => loadAll());
    root.append(box, retry);
  }

  async function handleExportExcel() {
    if (exporting) return;
    exporting = true;
    render();
    try {
      let payload;
      let fallbackNameTag;
      if (state.surface === 'finance_report') {
        payload = buildReportPayload();
        fallbackNameTag = state.reportPeriodMode === 'quarter'
          ? `${state.reportYear}-Q${state.reportQuarter}`
          : (state.reportPeriodMode === 'year'
            ? `${state.reportYear}`
            : `${state.reportYear}-${String(state.reportMonth).padStart(2, '0')}`);
      } else {
        const ym = String(dashData?.ym || todayLocalIso().slice(0, 7));
        const parts = ym.split('-');
        payload = {
          periodMode: 'month',
          periodType: 'month',
          year: Number(parts[0]) || new Date().getFullYear(),
          month: Number(parts[1]) || (new Date().getMonth() + 1)
        };
        if (state.branch && canViewAllBranches) payload.branch = state.branch;
        fallbackNameTag = ym;
      }
      const data = await ctx.client.getExcelExportData(payload);
      if (destroyed) return;
      const perms = data?.permissions && typeof data.permissions === 'object' ? data.permissions : {};
      const canViewFinancialColumns = Boolean(
        perms.canViewFinancialColumns !== undefined ? perms.canViewFinancialColumns : actor.canViewFinancialColumns
      );
      const canViewNet = Boolean(perms.canViewNet !== undefined ? perms.canViewNet : canViewFinancialColumns);
      const canViewCommission = Boolean(
        perms.canViewCommission !== undefined ? perms.canViewCommission : isManagerRole
      );
      const allowActualPaid = Boolean(
        perms.canSeeActualPaid !== undefined ? perms.canSeeActualPaid : canSeeActualPaid
      );
      const bytes = buildOpsWorkbookXlsx({
        sheets: Array.isArray(data?.sheets) ? data.sheets : [],
        canViewFinancialColumns,
        canViewNet,
        canViewCommission,
        canViewActualPaid: allowActualPaid
      });
      const fileName = data?.fileName || `TimesTravel_BaoCao_${fallbackNameTag}.xlsx`;
      triggerXlsxDownload(bytes, fileName);
      ctx.onToast?.(`Đã xuất tệp Excel ${fileName} thành công.`, 'success');
    } catch (err) {
      ctx.onToast?.(`Xuất Excel thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
    } finally {
      exporting = false;
      if (!destroyed) render();
    }
  }

  async function handleExportMyOrdersMonthly(exportMode = 'xlsx_data', manualNotesPatch = null) {
    if (state.myExportBusy) return;
    const ym = /^\d{4}-\d{2}$/.test(String(state.myExportYm || '')) ? state.myExportYm : vnNow.ym;
    state.myExportBusy = exportMode;
    state.myExportError = '';
    render();
    try {
      const payload = {
        ym,
        mode: exportMode,
        format: canSeeActualPaid ? 'kieu_giang_23' : 'sales_14'
      };
      if (manualNotesPatch && typeof manualNotesPatch === 'object' && Object.keys(manualNotesPatch).length > 0) {
        payload.manualNotesPatch = manualNotesPatch;
      }
      const res = await ctx.client.exportMyOrdersMonthly(payload);
      if (destroyed) return;
      state.myExportResult = res;
      const spec = res?.spec || {};
      if (exportMode === 'xlsx_data') {
        const allowActualPaid = Boolean(spec.canSeeActualPaid === true && canSeeActualPaid);
        const bytes = buildOpsWorkbookXlsx({
          sheets: [{
            name: res?.tabName || `T${ym.slice(5, 7)} EXPORT ${ym.slice(0, 4)}`,
            columns: Array.isArray(spec.columns) ? spec.columns : [],
            rows: Array.isArray(spec.rows) ? spec.rows : [],
            summaryTopRow: spec.summaryTopRow || null
          }],
          canViewFinancialColumns: true,
          canViewNet: true,
          canViewCommission: true,
          canViewActualPaid: allowActualPaid
        });
        const fileName = res?.fileName || `TimesTravel_DonHang_${res?.staffId || actor.staffId || 'NV001'}_${ym.slice(0, 4)}_T${ym.slice(5, 7)}.xlsx`;
        triggerXlsxDownload(bytes, fileName);
        ctx.onToast?.(`Đã tải ${fileName} (${spec?.totals?.orderCount || 0} đơn trong tháng ${ym}).`, 'success');
      } else {
        const isLiveWrite = Boolean(
          (res?.tabUrl || res?.spreadsheetUrl)
          && res?.isPreviewOnly !== true
          && res?.driver !== 'pilot_sheet_mirror'
          && res?.mode !== 'pilot_mirror_preview'
        );
        const driverText = isLiveWrite
          ? 'Google Trang tính (Live Drive)'
          : 'Bản xem trước Pilot (chưa ghi Google Drive thật)';
        ctx.onToast?.(
          `Đã lưu ${res?.fileName || ''} · tab ${res?.tabName || ''} (${driverText}, bảo toàn ${Number(res?.preservedManualNotesCount) || 0} ghi chú tay).`,
          isLiveWrite ? 'success' : 'info'
        );
      }
    } catch (err) {
      if (destroyed) return;
      const msg = err?.code === 'EXPORT_IN_PROGRESS'
        ? 'Đang có phiên xuất khác cho nhân sự này (khóa 45 giây). Vui lòng thử lại sau ít giây.'
        : (err?.code === 'MISSING_EXPORT_DRIVE_FOLDER'
          ? 'Môi trường Live chưa cấu hình thư mục Drive xuất báo cáo (OPS_EXPORT_DRIVE_FOLDER_ID).'
          : (err?.message || 'Xuất đơn theo tháng thất bại'));
      state.myExportError = msg;
      ctx.onToast?.(msg, 'error');
    } finally {
      state.myExportBusy = '';
      if (!destroyed) render();
    }
  }

  function buildMyOrdersMonthlyCard() {
    const card = el(doc, 'section', 'ops-dash-card');
    card.setAttribute('data-monthly-my-orders-export', 'true');

    const head = el(doc, 'div', 'ops-dash-card-head');
    const info = el(doc, 'div', '');
    info.appendChild(el(doc, 'h2', 'ops-dash-card-title', 'Xuất "Đơn của tôi" theo tháng (Excel & Google Trang tính)'));
    info.appendChild(el(
      doc,
      'p',
      'ops-dash-card-sub',
      canSeeActualPaid
        ? 'Lấy 100% đơn trong tháng tạo đơn (giờ VN GMT+7), Dòng 1 Tổng · Dòng 2 Tiêu đề · Dòng 3+ 1 đơn 1 dòng kiểu số VND, bảo toàn 100% cột Ghi chú riêng.'
        : 'Lấy 100% đơn bạn phụ trách trong tháng (giờ VN GMT+7), 1 đơn 1 dòng kiểu số VND, tự động bỏ hẳn cột Thực chi và bảo toàn 100% Ghi chú riêng.'
    ));
    head.appendChild(info);

    if (state.surface === 'dashboard') {
      const closeBtn = el(doc, 'button', 'ops-code-edit-btn', 'Thu gọn');
      closeBtn.type = 'button';
      closeBtn.addEventListener('click', () => {
        state.myExportOpen = false;
        render();
      });
      head.appendChild(closeBtn);
    }
    card.appendChild(head);

    const controls = el(doc, 'div', 'ops-dash-inline-btns');
    controls.style.alignItems = 'center';

    const monthInput = doc.createElement('input');
    monthInput.type = 'month';
    monthInput.className = 'ops-input ops-dash-date-input';
    monthInput.value = state.myExportYm;
    monthInput.setAttribute('aria-label', 'Chọn tháng tạo đơn (GMT+7)');
    monthInput.setAttribute('data-my-export-ym', 'true');
    monthInput.addEventListener('change', () => {
      if (/^\d{4}-\d{2}$/.test(monthInput.value)) {
        state.myExportYm = monthInput.value;
      }
    });

    const btnXlsx = el(
      doc,
      'button',
      'ops-btn ops-dash-btn-terracotta ops-btn-sm',
      state.myExportBusy === 'xlsx_data' ? 'Đang tạo Excel...' : 'Tải Excel (.xlsx)'
    );
    btnXlsx.type = 'button';
    btnXlsx.disabled = Boolean(state.myExportBusy);
    btnXlsx.setAttribute('data-action', 'export-my-orders-xlsx');
    btnXlsx.addEventListener('click', () => handleExportMyOrdersMonthly('xlsx_data'));

    const btnGsheet = el(
      doc,
      'button',
      'ops-btn ops-btn-outline ops-btn-sm',
      state.myExportBusy === 'gsheet' ? 'Đang lưu Google Trang tính...' : 'Lưu Google Trang tính'
    );
    btnGsheet.type = 'button';
    btnGsheet.disabled = Boolean(state.myExportBusy);
    btnGsheet.setAttribute('data-action', 'export-my-orders-gsheet');
    btnGsheet.addEventListener('click', () => handleExportMyOrdersMonthly('gsheet'));

    controls.append(monthInput, btnXlsx, btnGsheet);
    card.appendChild(controls);

    if (state.myExportError) {
      card.appendChild(el(doc, 'div', 'ops-alert ops-alert-red', state.myExportError));
    }

    if (state.myExportResult && state.myExportResult.spec) {
      const res = state.myExportResult;
      const spec = res.spec;
      const tot = spec.totals || {};
      const box = el(doc, 'div', 'ops-dash-staff-summary');
      box.setAttribute('data-my-export-result', res.mode || 'xlsx_data');

      const liveUrl = String(res.tabUrl || res.spreadsheetUrl || '').trim();
      const isLiveVerifiedWrite = Boolean(
        liveUrl
        && res.isPreviewOnly !== true
        && res.driver !== 'pilot_sheet_mirror'
        && res.mode !== 'pilot_mirror_preview'
      );
      const isPilotPreview = !isLiveVerifiedWrite && (res.mode === 'gsheet' || res.mode === 'pilot_mirror_preview' || res.driver === 'pilot_sheet_mirror' || res.isPreviewOnly === true);

      const topLine = el(doc, 'div', 'ops-dash-card-head');
      topLine.appendChild(el(
        doc,
        'strong',
        '',
        `${res.fileName || ''} \u00b7 Tab: ${res.tabName || ''}`
      ));
      const badgeLabel = res.mode === 'xlsx_data'
        ? 'Excel (.xlsx)'
        : (isLiveVerifiedWrite ? 'Google Trang tính (Live)' : 'Xem trước Pilot (chưa ghi Drive)');
      topLine.appendChild(el(doc, 'span', `ops-fin-badge ${isPilotPreview ? 'is-amber' : 'is-green'}`, badgeLabel));
      box.appendChild(topLine);

      if (isPilotPreview) {
        const previewBanner = el(
          doc,
          'div',
          'ops-dash-warn-chip',
          'Bản xem trước Pilot: dữ liệu chỉ lưu tại Pilot Sheet Mirror nội bộ (chưa ghi vào Google Drive thật).'
        );
        previewBanner.setAttribute('data-pilot-preview-banner', 'true');
        box.appendChild(previewBanner);
      }

      const summaryLine = el(
        doc,
        'div',
        'ops-dash-cell-sub',
        `${Number(tot.orderCount) || 0} đơn \u00b7 Tổng thu ${formatVnd(tot.totalReceivable || 0)} \u00b7 Thực thu ${formatVnd(tot.actualReceived || 0)} \u00b7 Lãi đủ NET ${formatVnd(tot.orderProfit || 0)}${res.mode !== 'xlsx_data' ? ` \u00b7 Bảo toàn ${Number(res.preservedManualNotesCount) || 0} ghi chú riêng` : ''}`
      );
      box.appendChild(summaryLine);

      if (Number(spec.missingNetOrdersCount) > 0) {
        box.appendChild(el(
          doc,
          'div',
          'ops-dash-warn-chip',
          `Lưu ý: Có ${spec.missingNetOrdersCount} đơn đang ở trạng thái "Chờ NET" (không gán lãi = 0 và không cộng vào tổng lãi).`
        ));
      }

      if (isLiveVerifiedWrite) {
        const link = doc.createElement('a');
        link.href = liveUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.className = 'ops-fin-link-btn';
        link.setAttribute('data-action', 'open-live-gsheet');
        link.textContent = `Mở Google Trang tính (${res.fileName || 'File'} · ${res.tabName || ''})`;
        box.appendChild(link);
      }

      // On Pilot Sheet Mirror, allow quick test of preserving 'Ghi chú riêng (Nhập tay)'
      if (res.driver === 'pilot_sheet_mirror' && Array.isArray(spec.rows) && spec.rows.length > 0) {
        const noteForm = el(doc, 'div', 'ops-dash-inline-btns');
        noteForm.style.alignItems = 'center';
        const selOrder = doc.createElement('select');
        selOrder.className = 'ops-select';
        selOrder.setAttribute('aria-label', 'Chọn đơn để nhập Ghi chú riêng');
        for (const r of spec.rows.slice(0, 50)) {
          const opt = doc.createElement('option');
          opt.value = r.orderCode;
          opt.textContent = `${r.orderCode}${r.manualPrivateNote ? ' (đã có ghi chú)' : ''}`;
          if (state.myExportDraftOrderCode === r.orderCode) opt.selected = true;
          selOrder.appendChild(opt);
        }
        if (!state.myExportDraftOrderCode) state.myExportDraftOrderCode = spec.rows[0].orderCode;
        selOrder.addEventListener('change', () => {
          state.myExportDraftOrderCode = selOrder.value;
          const found = spec.rows.find((x) => x.orderCode === selOrder.value);
          state.myExportDraftNote = found?.manualPrivateNote || '';
          render();
        });

        const inpNote = doc.createElement('input');
        inpNote.type = 'text';
        inpNote.className = 'ops-input';
        inpNote.placeholder = 'Nhập Ghi chú riêng (Nhập tay) để kiểm thử bảo toàn...';
        inpNote.value = state.myExportDraftNote;
        inpNote.style.flex = '1 1 200px';
        inpNote.addEventListener('input', () => { state.myExportDraftNote = inpNote.value; });

        const saveNoteBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Lưu ghi chú & Xuất lại');
        saveNoteBtn.type = 'button';
        saveNoteBtn.disabled = Boolean(state.myExportBusy);
        saveNoteBtn.addEventListener('click', () => {
          if (!state.myExportDraftOrderCode) return;
          handleExportMyOrdersMonthly('gsheet', { [state.myExportDraftOrderCode]: state.myExportDraftNote });
        });

        noteForm.append(selOrder, inpNote, saveNoteBtn);
        box.appendChild(noteForm);
      }

      card.appendChild(box);
    }

    return card;
  }

  function buildPeriodToolbar() {
    const bar = el(doc, 'div', 'ops-dash-period-bar');
    const pills = el(doc, 'div', 'ops-dash-period-pills');
    pills.setAttribute('role', 'tablist');
    pills.setAttribute('aria-label', 'Chọn kỳ thống kê');

    for (const pm of PERIOD_MODES) {
      const btn = el(doc, 'button', `ops-dash-period-btn${state.mode === pm.key ? ' is-active' : ''}`, pm.label);
      btn.type = 'button';
      btn.setAttribute('data-period-mode', pm.key);
      btn.addEventListener('click', () => {
        if (state.mode === pm.key && pm.key !== 'custom') return;
        state.mode = pm.key;
        if (pm.key === 'custom') {
          render();
        } else {
          loadAll();
        }
      });
      pills.appendChild(btn);
    }
    bar.appendChild(pills);

    if (state.mode === 'custom') {
      const rangeBox = el(doc, 'div', 'ops-dash-custom-range');
      const drpHost = el(doc, 'div', 'ops-dash-drp-host');
      drpHost.setAttribute('data-dash-drp', 'custom-period');
      if (activePeriodPicker) {
        try { activePeriodPicker.destroy(); } catch (_) {}
        activePeriodPicker = null;
      }
      activePeriodPicker = mountDateRangePicker(drpHost, {
        doc,
        allowSameDay: true,
        placeholder: 'Chọn khoảng ngày',
        fromDate: state.fromIso || '',
        toDate: state.toIso || '',
        fromInputAttrs: {
          'data-dash-filter': 'fromIso',
          'aria-label': 'Từ ngày'
        },
        toInputAttrs: {
          'data-dash-filter': 'toIso',
          'aria-label': 'Đến ngày'
        },
        onChange: (range) => {
          state.fromIso = range?.fromDate || '';
          state.toIso = range?.toDate || '';
        }
      });

      const applyBtn = el(doc, 'button', 'ops-btn ops-dash-btn-terracotta ops-btn-sm', 'Áp dụng');
      applyBtn.type = 'button';
      applyBtn.addEventListener('click', () => {
        if (activePeriodPicker) {
          const cur = activePeriodPicker.getRange();
          state.fromIso = cur?.fromDate || '';
          state.toIso = cur?.toDate || '';
        }
        if (!state.fromIso || !state.toIso) {
          ctx.onToast?.('Vui lòng chọn khoảng ngày cần xem.', 'error');
          return;
        }
        loadAll();
      });

      rangeBox.append(drpHost, applyBtn);
      bar.appendChild(rangeBox);
    }

    const p = dashData?.periods;
    if (p && p.currStart && p.currEnd) {
      const rangeText = p.currStart === p.currEnd
        ? formatShortViDate(p.currStart)
        : `${formatShortViDate(p.currStart)} - ${formatShortViDate(p.currEnd)}`;
      const prevText = p.prevStart === p.prevEnd
        ? formatShortViDate(p.prevStart)
        : `${formatShortViDate(p.prevStart)} - ${formatShortViDate(p.prevEnd)}`;
      const caption = el(
        doc,
        'div',
        'ops-dash-period-caption',
        `Kỳ hiện tại: ${rangeText} (${p.dayCount || 1} ngày) \u00b7 So với kỳ trước: ${prevText} (${p.prevDayCount || p.dayCount || 1} ngày)`
      );
      bar.appendChild(caption);
    }
    return bar;
  }

  /* ==================== SALES OPERATIONAL BLOCKS (T22-M02: hydrated from smart_dashboard, zero KPI duplication) ==================== */
  function renderSalesOperationalBlocks() {
    const actorInfo = smartData?.actorSummary || dashData?.actorSummary || {};
    const salesTodo = smartData?.salesTodo && typeof smartData.salesTodo === 'object' ? smartData.salesTodo : {};
    const todo = salesTodo.todoCounts || dashData?.todoCounts || {};
    const pay = dashData?.paymentTracking || {};
    const sched = dashData?.scheduleAndCommission || {};
    const pendingPay = Array.isArray(salesTodo.pendingPaymentOrders)
      ? salesTodo.pendingPaymentOrders
      : (Array.isArray(pay.pendingPaymentOrders) ? pay.pendingPaymentOrders : []);
    const upcoming = Array.isArray(salesTodo.upcomingOrders)
      ? salesTodo.upcomingOrders
      : (Array.isArray(sched.upcomingOrders) ? sched.upcomingOrders : []);

    // Section 1: Việc cần làm (clickable cards -> orders with pre-applied status/todo filter)
    const todoSec = el(doc, 'section', 'ops-dash-section');
    todoSec.setAttribute('data-sales-section', 'todo');
    todoSec.appendChild(el(doc, 'h2', 'ops-dash-sec-title', 'Việc cần làm'));

    const todoGrid = el(doc, 'div', 'ops-dash-todo-grid');
    const todoSpecs = [
      {
        key: 'unsent',
        label: 'Chưa gửi NCC',
        sub: 'Đơn nháp hoặc lỗi gửi cần xử lý',
        count: Number(todo.unsentCount) || 0,
        tone: 'warn',
        status: 'draft_unsent'
      },
      {
        key: 'waiting',
        label: 'Chờ NCC trả code',
        sub: 'Đã gửi mail, chờ xác nhận',
        count: Number(todo.waitingCodeCount) || 0,
        tone: 'accent',
        status: 'waiting_supplier'
      },
      {
        key: 'unreturned',
        label: 'Có code chưa trả khách',
        sub: 'Đã có code xác nhận, cần bàn giao',
        count: Number(todo.hasCodeUnreturnedCount) || 0,
        tone: 'dark',
        todoFilter: 'has_code_unreturned'
      }
    ];
    for (const item of todoSpecs) {
      const card = doc.createElement('button');
      card.type = 'button';
      card.className = `ops-dash-todo-card is-${item.tone}`;
      card.setAttribute('data-todo-card', item.key);
      const num = el(doc, 'div', 'ops-dash-todo-num', String(item.count));
      const lbl = el(doc, 'div', 'ops-dash-todo-lbl', item.label);
      const sub = el(doc, 'div', 'ops-dash-todo-sub', item.sub);
      card.append(num, lbl, sub);
      card.addEventListener('click', () => {
        const baseNav = buildSmartDrilldownFilter({
          tab: 'all',
          orderType: 'ALL',
          status: '',
          todoFilter: '',
          netFilter: ''
        });
        if (item.todoFilter) {
          callNavigate('orders', { ...baseNav, todoFilter: item.todoFilter, status: '', netFilter: '' });
        } else {
          const explicitTodo = item.key === 'unsent'
            ? 'unsent_orders'
            : (item.key === 'waiting' ? 'waiting_code' : '');
          callNavigate('orders', { ...baseNav, status: item.status || '', todoFilter: explicitTodo, netFilter: '' });
        }
      });
      todoGrid.appendChild(card);
    }
    todoSec.appendChild(todoGrid);
    root.appendChild(todoSec);

    const salesCancelledCard = buildCancelledOrdersSummaryCard(
      doc,
      smartData?.cancelledOrdersSummary || dashData?.cancelledOrdersSummary,
      { showPaid: false }
    );
    if (salesCancelledCard) {
      root.appendChild(salesCancelledCard);
    }

    // Section 2: Theo dõi thanh toán & Lịch & hoa hồng (2-col grid)
    const bottomGrid = el(doc, 'div', 'ops-dash-two-col');

    const payCard = el(doc, 'section', 'ops-dash-card');
    payCard.appendChild(el(doc, 'h2', 'ops-dash-card-title', 'Theo dõi thanh toán'));
    if (!pendingPay.length) {
      payCard.appendChild(el(doc, 'div', 'ops-dash-empty-sm', 'Không có đơn còn công nợ.'));
    } else {
      const list = el(doc, 'div', 'ops-dash-compact-list');
      for (const o of pendingPay) {
        const row = doc.createElement('button');
        row.type = 'button';
        row.className = 'ops-dash-list-row';
        const left = el(doc, 'div', 'ops-dash-list-left');
        left.append(
          el(doc, 'strong', '', `${o.orderCode} \u00b7 ${o.guestRepName || 'Khách'}`),
          el(doc, 'span', 'ops-dash-list-sub', `${o.primaryServiceName || 'Dịch vụ'}${o.checkIn ? ` \u00b7 CI ${formatShortViDate(o.checkIn)}` : ''}`)
        );
        const right = el(doc, 'div', 'ops-dash-list-right');
        right.appendChild(el(doc, 'strong', o.isOverdue ? 'is-danger' : 'is-accent', formatVnd(o.remainingReceivable)));
        row.append(left, right);
        row.addEventListener('click', () => ctx.onOpenOrderDetail?.(o.orderCode));
        list.appendChild(row);
      }
      payCard.appendChild(list);
    }

    const schedCard = el(doc, 'section', 'ops-dash-card');
    const schedHead = el(doc, 'div', 'ops-dash-card-head');
    schedHead.appendChild(el(doc, 'h2', 'ops-dash-card-title', 'Lịch & hoa hồng'));
    const commBtn = el(doc, 'button', 'ops-fin-link-btn', 'Xem bảng hoa hồng');
    commBtn.type = 'button';
    commBtn.addEventListener('click', () => {
      const resolvedYm = smartData?.ym || dashData?.ym
        || (state.mode === 'custom' && state.fromIso ? String(state.fromIso).slice(0, 7) : todayLocalIso().slice(0, 7));
      const resolvedBranch = state.branch || actorInfo.branchCode || actor.branchCode || '';
      callNavigate('finance', {
        subTab: 'commissions',
        ym: resolvedYm,
        month: resolvedYm,
        branchCode: resolvedBranch,
        branch: resolvedBranch
      });
    });
    schedHead.appendChild(commBtn);
    schedCard.appendChild(schedHead);

    if (!upcoming.length) {
      schedCard.appendChild(el(doc, 'div', 'ops-dash-empty-sm', 'Không có lịch khách check-in trong 7 ngày tới.'));
    } else {
      const list = el(doc, 'div', 'ops-dash-compact-list');
      for (const o of upcoming) {
        const row = doc.createElement('button');
        row.type = 'button';
        row.className = 'ops-dash-list-row';
        const left = el(doc, 'div', 'ops-dash-list-left');
        left.append(
          el(doc, 'strong', '', `${o.orderCode} \u00b7 ${o.guestRepName || 'Khách'}`),
          el(doc, 'span', 'ops-dash-list-sub', o.primaryServiceName || 'Dịch vụ')
        );
        const right = el(doc, 'div', 'ops-dash-list-right');
        right.append(
          el(doc, 'strong', '', formatShortViDate(o.checkIn)),
          el(doc, 'span', 'ops-dash-list-sub', o.primarySupplierCodeRef ? `CODE: ${o.primarySupplierCodeRef}` : 'Chưa có code')
        );
        row.append(left, right);
        row.addEventListener('click', () => ctx.onOpenOrderDetail?.(o.orderCode));
        list.appendChild(row);
      }
      schedCard.appendChild(list);
    }

    bottomGrid.append(payCard, schedCard);
    root.appendChild(bottomGrid);
  }

  /* ==================== FOUNDER / ACCOUNTANT OPERATIONAL BLOCKS (T22-M02: ZERO dark hero, ZERO duplicate 4-groups) ==================== */
  function renderManagerOperationalBlocks() {
    const branches = Array.isArray(smartData?.branchProfitBreakdown)
      ? smartData.branchProfitBreakdown
      : (Array.isArray(dashData?.branchProfitBreakdown) ? dashData.branchProfitBreakdown : []);
    const attentionObj = smartData?.attentionPoints || dashData?.attentionPoints || {};
    const attItems = Array.isArray(attentionObj)
      ? attentionObj
      : (Array.isArray(attentionObj.items) ? attentionObj.items : []);
    const orderBreakdown = Array.isArray(smartData?.orderBreakdown) ? smartData.orderBreakdown : [];
    const topStaffRaw = Array.isArray(smartData?.topStaff)
      ? smartData.topStaff
      : (Array.isArray(dashData?.topStaff) ? dashData.topStaff : []);
    const topCustomers = Array.isArray(smartData?.topCustomers)
      ? smartData.topCustomers
      : (Array.isArray(dashData?.topCustomers) ? dashData.topCustomers : []);

    const cancelledSummary = smartData?.cancelledOrdersSummary || dashData?.cancelledOrdersSummary;
    const mgrCancelledCard = buildCancelledOrdersSummaryCard(doc, cancelledSummary, { showPaid: canSeeActualPaid });
    if (mgrCancelledCard) {
      root.appendChild(mgrCancelledCard);
    }

    // Mid Row: Lãi theo chi nhánh + Điểm cần xử lý (only render when data exists or show compact cards)
    if (branches.length > 0 || attItems.length > 0) {
      const midGrid = el(doc, 'div', 'ops-dash-two-col');

      if (branches.length > 0) {
        const branchCard = el(doc, 'section', 'ops-dash-card');
        branchCard.setAttribute('data-branch-breakdown', 'true');
        branchCard.appendChild(el(doc, 'h2', 'ops-dash-card-title', 'Lãi theo chi nhánh'));
        const brList = el(doc, 'div', 'ops-dash-branch-list');
        for (const b of branches) {
          const bCode = String(b.branchCode || '').trim();
          const bLabel = formatDashboardBranchLabel(bCode, b.branchLabel);
          const row = doc.createElement('button');
          row.type = 'button';
          row.className = `ops-dash-branch-row${state.branch === bCode ? ' is-selected' : ''}`;
          row.setAttribute('data-branch-row', bCode);
          const top = el(doc, 'div', 'ops-dash-branch-top');
          top.append(
            el(doc, 'strong', '', bLabel),
            el(doc, 'span', 'ops-dash-branch-val', formatVnd(b.orderProfit || 0))
          );
          const track = el(doc, 'div', 'ops-dash-bar-track');
          const fill = el(doc, 'div', 'ops-dash-bar-fill');
          fill.style.width = `${Math.min(100, Math.max(0, Number(b.sharePct) || 0))}%`;
          track.appendChild(fill);
          const meta = el(
            doc,
            'div',
            'ops-dash-branch-meta',
            `${Number(b.ordersCount) || 0} đơn \u00b7 Tỷ trọng ${Number(b.sharePct) || 0}%${Number(b.incompleteNetCount) > 0 ? ` \u00b7 ${b.incompleteNetCount} đơn thiếu NET` : ''}`
          );
          row.append(top, track, meta);
          if (canViewAllBranches) {
            row.addEventListener('click', () => {
              state.branch = state.branch === bCode ? '' : bCode;
              loadAll();
            });
          }
          brList.appendChild(row);
        }
        branchCard.appendChild(brList);
        midGrid.appendChild(branchCard);
      }

      if (attItems.length > 0) {
        const attCard = el(doc, 'section', 'ops-dash-card');
        attCard.setAttribute('data-attention-points', 'true');
        attCard.appendChild(el(doc, 'h2', 'ops-dash-card-title', 'Điểm cần xử lý'));
        const attList = el(doc, 'div', 'ops-dash-att-list');
        for (const item of attItems) {
          const btn = doc.createElement('button');
          btn.type = 'button';
          btn.className = `ops-dash-att-row is-${item.tone || 'neutral'}`;
          if (item.key) btn.setAttribute('data-attention-key', String(item.key));
          btn.append(
            el(doc, 'span', 'ops-dash-att-lbl', item.label || ''),
            el(doc, 'strong', 'ops-dash-att-count', String(Number(item.count) || 0))
          );
          btn.addEventListener('click', () => {
            const baseOrderNav = buildSmartDrilldownFilter({
              tab: 'all',
              orderType: 'ALL',
              status: '',
              todoFilter: '',
              netFilter: ''
            });
            const navParams = item.filterParams && typeof item.filterParams === 'object'
              ? { ...baseOrderNav, ...item.filterParams, tab: 'all', orderType: 'ALL' }
              : baseOrderNav;
            const isCommissionCard = item.key === 'pending_commission'
              || navParams.subTab === 'commissions'
              || /hoa hồng/i.test(String(item.label || ''));
            if (isCommissionCard) {
              const resolvedYm = String(
                navParams.ym
                || navParams.month
                || smartData?.ym
                || dashData?.ym
                || (state.mode === 'custom' && state.fromIso ? String(state.fromIso).slice(0, 7) : todayLocalIso().slice(0, 7))
              ).trim();
              const resolvedStatus = String(
                navParams.status || navParams.commissionTab || navParams.tab || 'pending'
              ).trim().toLowerCase();
              const resolvedBranch = navParams.branchCode !== undefined
                ? String(navParams.branchCode || '').trim()
                : (navParams.branch !== undefined
                  ? String(navParams.branch || '').trim()
                  : (canViewAllBranches
                    ? String(state.branch || '').trim()
                    : String(state.branch || actor.branchCode || '').trim()));
              navParams.subTab = 'commissions';
              navParams.ym = resolvedYm;
              navParams.month = resolvedYm;
              navParams.status = resolvedStatus;
              navParams.tab = resolvedStatus;
              navParams.branchCode = resolvedBranch;
              navParams.branch = resolvedBranch;
            } else {
              // T21-M14 & T21-M18A: Always force clean tab/orderType/status reset so stale tab or status never leaks
              navParams.tab = 'all';
              navParams.orderType = 'ALL';
              if (item.key === 'missing_net') {
                navParams.netFilter = 'missing_net';
                navParams.todoFilter = '';
                navParams.status = '';
              } else if (item.key === 'has_code_unreturned') {
                navParams.todoFilter = 'has_code_unreturned';
                navParams.netFilter = '';
                navParams.status = '';
              } else if (item.key === 'waiting_code') {
                navParams.todoFilter = 'waiting_code';
                navParams.netFilter = '';
                navParams.status = 'waiting_supplier';
              } else if (item.key === 'unsent_orders') {
                navParams.todoFilter = 'unsent_orders';
                navParams.netFilter = '';
                navParams.status = 'draft_unsent';
              }
            }
            callNavigate(item.targetRoute || 'orders', navParams);
          });
          attList.appendChild(btn);
        }
        attCard.appendChild(attList);
        midGrid.appendChild(attCard);
      }
      root.appendChild(midGrid);
    }

    // Order Breakdown Verification Table (matches orderBreakdown 1:1 between Founder & Accountant)
    if (orderBreakdown.length > 0) {
      const bdCard = el(doc, 'section', 'ops-dash-breakdown-card');
      bdCard.setAttribute('data-order-breakdown-card', '1');
      const bdHead = el(doc, 'div', 'ops-dash-card-head');
      bdHead.appendChild(el(doc, 'h2', 'ops-dash-card-title', `Đối chiếu đơn trong kỳ (${orderBreakdown.length} đơn)`));
      const openListBtn = el(doc, 'button', 'ops-fin-link-btn', 'Mở danh sách đơn đã lọc');
      openListBtn.type = 'button';
      openListBtn.addEventListener('click', () => callNavigate('orders', buildSmartDrilldownFilter({})));
      bdHead.appendChild(openListBtn);
      bdCard.appendChild(bdHead);

      const bdScroll = el(doc, 'div', 'ops-dash-breakdown-scroll');
      const tbl = el(doc, 'table', 'ops-dash-compact-table');
      tbl.setAttribute('data-order-breakdown-table', '1');
      const thead = doc.createElement('thead');
      const hr = doc.createElement('tr');
      ['Mã đơn', 'Ngày', 'Chi nhánh', 'Doanh thu', 'NET', 'Lãi đơn'].forEach((h, i) => {
        hr.appendChild(el(doc, 'th', i >= 3 ? 'is-num' : '', h));
      });
      thead.appendChild(hr);
      tbl.appendChild(thead);

      const tbody = doc.createElement('tbody');
      for (const row of orderBreakdown.slice(0, 100)) {
        const tr = doc.createElement('tr');
        tr.setAttribute('data-breakdown-order', String(row.orderCode || ''));
        const tdCode = doc.createElement('td');
        const codeBtn = el(doc, 'button', 'ops-dash-staff-link', String(row.orderCode || ''));
        codeBtn.type = 'button';
        codeBtn.addEventListener('click', () => ctx.onOpenOrderDetail?.(row.orderCode));
        tdCode.appendChild(codeBtn);

        const tdDate = el(doc, 'td', '', row.dateIso ? formatShortViDate(row.dateIso) : 'Thiếu ngày đặt');
        const tdBr = el(doc, 'td', '', formatDashboardBranchLabel(row.branchCode));
        const isPending = String(row.pricingStatus || '').toUpperCase() === 'PENDING_PRICE' || row.revenueVnd === null;
        const tdRev = el(doc, 'td', 'is-num', isPending ? 'Chờ giá bán' : formatVnd(row.revenueVnd || 0));
        const tdNet = el(doc, 'td', 'is-num', row.hasMissingNet ? 'Thiếu NET' : formatVnd(row.netVnd || 0));
        const tdProf = el(
          doc,
          'td',
          'is-num ops-dash-num-strong',
          isPending ? 'Chờ giá bán' : (row.hasMissingNet ? 'Chờ NET' : formatVnd(row.orderProfitVnd || 0))
        );
        tr.append(tdCode, tdDate, tdBr, tdRev, tdNet, tdProf);
        tbody.appendChild(tr);
      }
      tbl.appendChild(tbody);
      bdScroll.appendChild(tbl);
      bdCard.appendChild(bdScroll);
      root.appendChild(bdCard);
    }

    // Compact Top Staff & Top Customers (when provided)
    if (topStaffRaw.length > 0 || topCustomers.length > 0) {
      const tablesGrid = el(doc, 'div', 'ops-dash-two-col');

      if (topStaffRaw.length > 0) {
        const staffCard = el(doc, 'section', 'ops-dash-card');
        staffCard.setAttribute('data-top-staff-card', 'true');
        const stHead = el(doc, 'div', 'ops-dash-card-head');
        const stTitleWrap = el(doc, 'div', '');
        stTitleWrap.appendChild(el(doc, 'h2', 'ops-dash-card-title', 'Nhân viên tiêu biểu'));
        stTitleWrap.appendChild(el(doc, 'p', 'ops-dash-card-sub', 'Bấm tên nhân viên để xem nhanh kết quả hoặc mở đơn hàng.'));

        const stControls = el(doc, 'div', 'ops-dash-sort-pills');
        for (const sOpt of STAFF_SORTS) {
          const sb = el(doc, 'button', `ops-dash-sort-btn${state.staffSort === sOpt.key ? ' is-active' : ''}`, sOpt.label);
          sb.type = 'button';
          sb.setAttribute('data-staff-sort', sOpt.key);
          sb.addEventListener('click', () => {
            state.staffSort = sOpt.key;
            render();
          });
          stControls.appendChild(sb);
        }
        stHead.append(stTitleWrap, stControls);
        staffCard.appendChild(stHead);

        const sortedStaff = sortStaffRows(topStaffRaw, state.staffSort);
        const wrap = el(doc, 'div', 'ops-dash-scroll-3rows');
        const tbl = el(doc, 'table', 'ops-dash-compact-table');
        const thead = doc.createElement('thead');
        const hr = doc.createElement('tr');
        ['Nhân viên', '% đạt KPI', 'Lãi đơn', 'Số đơn'].forEach((h, idx) => {
          hr.appendChild(el(doc, 'th', idx > 0 ? 'is-num' : '', h));
        });
        thead.appendChild(hr);
        tbl.appendChild(thead);

        const tbody = doc.createElement('tbody');
        for (const s of sortedStaff) {
          const tr = doc.createElement('tr');
          const tdName = doc.createElement('td');
          const nameBtn = el(doc, 'button', 'ops-dash-staff-link', s.staffName || 'Nhân viên');
          nameBtn.type = 'button';
          nameBtn.addEventListener('click', () => {
            selectedStaff = s;
            render();
          });
          const meta = el(
            doc,
            'div',
            'ops-dash-cell-sub',
            [s.staffId || '', formatDashboardBranchLabel(s.branchCode)].filter(Boolean).join(' \u00b7 ')
          );
          tdName.append(nameBtn, meta);

          const tdKpi = el(doc, 'td', 'is-num');
          const rowKpiTarget = s.kpiTargetVnd !== undefined ? s.kpiTargetVnd : (s.kpiPercent !== null && s.kpiPercent !== undefined ? 1 : null);
          if (rowKpiTarget === null || rowKpiTarget === undefined || Number(rowKpiTarget) <= 0 || s.kpiPercent === null || s.kpiPercent === undefined) {
            tdKpi.appendChild(el(doc, 'span', 'ops-fin-badge is-neutral ops-smart-kpi-empty-tag', 'Chưa giao KPI'));
          } else {
            const pctTone = s.kpiPercent >= 100 ? 'is-green' : (s.kpiPercent >= 70 ? 'is-amber' : 'is-red');
            tdKpi.appendChild(el(doc, 'span', `ops-fin-badge ${pctTone}`, `${s.kpiPercent}%`));
          }

          const tdProfit = el(doc, 'td', 'is-num ops-dash-num-strong', formatVnd(s.orderProfit || 0));
          const tdOrders = el(doc, 'td', 'is-num', String(Number(s.ordersCount) || 0));
          tr.append(tdName, tdKpi, tdProfit, tdOrders);
          tbody.appendChild(tr);
        }
        tbl.appendChild(tbody);
        wrap.appendChild(tbl);
        staffCard.appendChild(wrap);

        if (selectedStaff) {
          const pop = el(doc, 'div', 'ops-dash-staff-summary');
          const popHead = el(doc, 'div', 'ops-dash-card-head');
          popHead.appendChild(el(
            doc,
            'strong',
            '',
            `${selectedStaff.staffName}${selectedStaff.staffId ? ` (${selectedStaff.staffId})` : ''} \u00b7 ${formatDashboardBranchLabel(selectedStaff.branchCode)}`
          ));
          const closePop = el(doc, 'button', 'ops-code-edit-btn', 'Đóng');
          closePop.type = 'button';
          closePop.addEventListener('click', () => {
            selectedStaff = null;
            render();
          });
          popHead.appendChild(closePop);

          const popMeta = el(
            doc,
            'div',
            'ops-dash-cell-sub',
            `Lãi: ${formatVnd(selectedStaff.orderProfit)} \u00b7 Doanh thu: ${formatVnd(selectedStaff.totalReceivable)} \u00b7 ${selectedStaff.ordersCount} đơn \u00b7 KPI: ${selectedStaff.kpiPercent !== null && selectedStaff.kpiPercent !== undefined ? (selectedStaff.kpiLabel || `${selectedStaff.kpiPercent}%`) : 'Chưa giao KPI'}`
          );
          const openOrdersBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Xem đơn hàng của nhân viên này');
          openOrdersBtn.type = 'button';
          openOrdersBtn.addEventListener('click', () => {
            callNavigate('orders', { salesEmail: selectedStaff.staffEmail || '' });
          });
          pop.append(popHead, popMeta, openOrdersBtn);
          staffCard.appendChild(pop);
        }

        tablesGrid.appendChild(staffCard);
      }

      if (topCustomers.length > 0) {
        const custCard = el(doc, 'section', 'ops-dash-card');
        custCard.setAttribute('data-top-customers-card', 'true');
        custCard.appendChild(el(doc, 'h2', 'ops-dash-card-title', 'Khách hàng tiêu biểu'));
        custCard.appendChild(el(
          doc,
          'p',
          'ops-dash-card-sub',
          'Đơn hoàn thành (không hủy) \u00b7 Đơn đa dịch vụ đếm 1 lần \u00b7 Ẩn SĐT bảo mật.'
        ));

        const wrap = el(doc, 'div', 'ops-dash-scroll-3rows');
        const tbl = el(doc, 'table', 'ops-dash-compact-table');
        const thead = doc.createElement('thead');
        const hr = doc.createElement('tr');
        ['Mã', 'Khách hàng / CTV', 'Số đơn', 'Tổng chi tiêu'].forEach((h, idx) => {
          hr.appendChild(el(doc, 'th', idx >= 2 ? 'is-num' : '', h));
        });
        thead.appendChild(hr);
        tbl.appendChild(thead);

        const tbody = doc.createElement('tbody');
        for (const c of topCustomers) {
          const tr = doc.createElement('tr');
          const tdCode = doc.createElement('td');
          const isCtv = c.customerType === 'CTV';
          tdCode.appendChild(el(
            doc,
            'span',
            `ops-fin-badge ${isCtv ? 'is-brand' : 'is-blue'}`,
            c.displayCode || (isCtv ? 'CTV' : 'KH')
          ));

          const tdName = doc.createElement('td');
          tdName.appendChild(el(doc, 'div', 'ops-dash-cust-name', c.customerName || 'Khách hàng'));
          tdName.appendChild(el(doc, 'div', 'ops-dash-cell-sub', isCtv ? 'Cộng tác viên' : 'Khách lẻ'));

          const tdCnt = el(doc, 'td', 'is-num', String(Number(c.completedOrdersCount) || 0));
          const tdSpend = el(doc, 'td', 'is-num ops-dash-num-strong', formatVnd(c.totalSpend || 0));
          tr.append(tdCode, tdName, tdCnt, tdSpend);
          tbody.appendChild(tr);
        }
        tbl.appendChild(tbody);
        wrap.appendChild(tbl);
        custCard.appendChild(wrap);
        tablesGrid.appendChild(custCard);
      }

      root.appendChild(tablesGrid);
    }
  }

  /* ==================== MẪU 6: FINANCE REPORT VIEW (Tháng / Quý / Năm) ==================== */
  function renderFinanceReportView() {
    const rep = reportData || {};
    const perms = rep.permissions || {};
    const allowFin = Boolean(perms.canViewFinancialColumns !== undefined ? perms.canViewFinancialColumns : isManagerRole);
    const allowPaid = Boolean(perms.canSeeActualPaid !== undefined ? perms.canSeeActualPaid : canSeeActualPaid);
    const cash = rep.confirmedCashFlow || {};
    const pnl = rep.businessPnl || {};
    const closure = rep.closureStatus || {};
    const carryForwards = Array.isArray(rep.carryForwardAdjustments) ? rep.carryForwardAdjustments : [];

    // Breadcrumb & Header
    const header = el(doc, 'header', 'ops-dash-header');
    const headLeft = el(doc, 'div', 'ops-dash-head-left');

    const crumbRow = el(doc, 'div', 'ops-dash-inline-btns');
    crumbRow.style.marginTop = '0';
    crumbRow.style.alignItems = 'center';
    const backFinBtn = el(doc, 'button', 'ops-fin-link-btn', 'TÀI CHÍNH');
    backFinBtn.type = 'button';
    backFinBtn.addEventListener('click', () => {
      if (isInitialReportMode) ctx.navigate?.('finance', {});
      else {
        state.surface = 'dashboard';
        loadAll();
      }
    });
    crumbRow.append(
      backFinBtn,
      el(doc, 'span', 'ops-dash-cell-sub', '>'),
      el(doc, 'strong', 'ops-dash-cell-sub', 'Báo cáo')
    );
    headLeft.appendChild(crumbRow);
    headLeft.appendChild(el(doc, 'h1', 'ops-dash-title', 'Báo cáo'));
    headLeft.appendChild(el(doc, 'p', 'ops-dash-card-sub', 'Dòng tiền và lợi nhuận là hai nhóm số riêng'));

    const headRight = el(doc, 'div', 'ops-dash-head-actions');
    if (!isInitialReportMode) {
      const backDashBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Quay lại Dashboard');
      backDashBtn.type = 'button';
      backDashBtn.addEventListener('click', () => {
        state.surface = 'dashboard';
        loadAll();
      });
      headRight.appendChild(backDashBtn);
    }
    const refreshBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Làm mới');
    refreshBtn.type = 'button';
    refreshBtn.addEventListener('click', () => loadAll());
    headRight.appendChild(refreshBtn);

    header.append(headLeft, headRight);
    root.appendChild(header);

    const repTruncBanner = buildDataTruncatedBanner(rep);
    if (repTruncBanner) {
      root.appendChild(repTruncBanner);
    }

    // Period Segmented Tabs (Tháng / Quý / Năm) + Period Selector + Xuất Excel
    const filterCard = el(doc, 'section', 'ops-dash-card');
    filterCard.setAttribute('data-report-period-controls', 'true');

    const pills = el(doc, 'div', 'ops-dash-period-pills');
    pills.setAttribute('role', 'tablist');
    pills.setAttribute('aria-label', 'Chọn kỳ báo cáo');
    for (const pm of REPORT_PERIOD_MODES) {
      const btn = el(doc, 'button', `ops-dash-period-btn${state.reportPeriodMode === pm.key ? ' is-active' : ''}`, pm.label);
      btn.type = 'button';
      btn.setAttribute('data-report-period-mode', pm.key);
      btn.addEventListener('click', () => {
        if (state.reportPeriodMode === pm.key) return;
        state.reportPeriodMode = pm.key;
        loadAll();
      });
      pills.appendChild(btn);
    }
    filterCard.appendChild(pills);

    const pickerRow = el(doc, 'div', 'ops-dash-inline-btns');
    pickerRow.style.alignItems = 'center';
    pickerRow.style.justifyContent = 'space-between';

    const leftPickers = el(doc, 'div', 'ops-dash-inline-btns');
    leftPickers.style.alignItems = 'center';
    leftPickers.style.marginTop = '0';

    if (state.reportPeriodMode === 'month') {
      const inpYm = doc.createElement('input');
      inpYm.type = 'month';
      inpYm.className = 'ops-input ops-dash-date-input';
      inpYm.value = `${state.reportYear}-${String(state.reportMonth).padStart(2, '0')}`;
      inpYm.setAttribute('aria-label', 'Chọn tháng báo cáo');
      inpYm.addEventListener('change', () => {
        const m = /^(\d{4})-(\d{2})$/.exec(inpYm.value || '');
        if (!m) return;
        state.reportYear = Number(m[1]);
        state.reportMonth = Number(m[2]);
        loadAll();
      });
      leftPickers.appendChild(inpYm);
    } else if (state.reportPeriodMode === 'quarter') {
      const selQ = doc.createElement('select');
      selQ.className = 'ops-select';
      selQ.setAttribute('aria-label', 'Chọn quý');
      for (let q = 1; q <= 4; q++) {
        const opt = doc.createElement('option');
        opt.value = String(q);
        opt.textContent = `Quý ${q}`;
        if (state.reportQuarter === q) opt.selected = true;
        selQ.appendChild(opt);
      }
      selQ.addEventListener('change', () => {
        state.reportQuarter = Number(selQ.value) || 1;
        loadAll();
      });

      const selY = doc.createElement('select');
      selY.className = 'ops-select';
      selY.setAttribute('aria-label', 'Chọn năm');
      for (let y = vnNow.year + 1; y >= vnNow.year - 3; y--) {
        const opt = doc.createElement('option');
        opt.value = String(y);
        opt.textContent = `Năm ${y}`;
        if (state.reportYear === y) opt.selected = true;
        selY.appendChild(opt);
      }
      selY.addEventListener('change', () => {
        state.reportYear = Number(selY.value) || vnNow.year;
        loadAll();
      });
      leftPickers.append(selQ, selY);
    } else {
      const selY = doc.createElement('select');
      selY.className = 'ops-select';
      selY.setAttribute('aria-label', 'Chọn năm báo cáo');
      for (let y = vnNow.year + 1; y >= vnNow.year - 3; y--) {
        const opt = doc.createElement('option');
        opt.value = String(y);
        opt.textContent = `Năm ${y}`;
        if (state.reportYear === y) opt.selected = true;
        selY.appendChild(opt);
      }
      selY.addEventListener('change', () => {
        state.reportYear = Number(selY.value) || vnNow.year;
        loadAll();
      });
      leftPickers.appendChild(selY);
    }

    if (canViewAllBranches) {
      const brSelect = doc.createElement('select');
      brSelect.className = 'ops-select ops-dash-branch-select';
      brSelect.setAttribute('aria-label', 'Lọc theo chi nhánh');
      brSelect.setAttribute('data-report-filter', 'branch');
      for (const opt of BRANCH_OPTIONS) {
        const o = doc.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        if (state.branch === opt.value) o.selected = true;
        brSelect.appendChild(o);
      }
      brSelect.addEventListener('change', () => {
        state.branch = brSelect.value;
        loadAll();
      });
      leftPickers.appendChild(brSelect);
    }

    if (allowFin) {
      const fundSelect = doc.createElement('select');
      fundSelect.className = 'ops-select ops-dash-branch-select';
      fundSelect.setAttribute('aria-label', 'Lọc theo nguồn tiền');
      fundSelect.setAttribute('data-report-filter', 'fundAccountGroup');
      for (const opt of SMART_FUND_ACCOUNT_GROUPS) {
        const o = doc.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        if (state.fundAccountGroup === opt.value) o.selected = true;
        fundSelect.appendChild(o);
      }
      fundSelect.addEventListener('change', () => {
        state.fundAccountGroup = fundSelect.value;
        loadAll();
      });
      leftPickers.appendChild(fundSelect);
    }

    leftPickers.appendChild(el(
      doc,
      'span',
      'ops-fin-badge is-neutral',
      formatReportPeriodSummary(state.reportPeriodMode, state.reportYear, state.reportMonth, state.reportQuarter, formatDashboardBranchLabel(state.branch))
    ));

    const expExcelBtn = el(doc, 'button', 'ops-btn ops-dash-btn-terracotta ops-btn-sm', exporting ? 'Đang xuất...' : 'Xuất Excel');
    expExcelBtn.type = 'button';
    expExcelBtn.disabled = exporting;
    expExcelBtn.setAttribute('data-action', 'export-report-xlsx');
    expExcelBtn.addEventListener('click', () => handleExportExcel());

    const repRightControls = el(doc, 'div', 'ops-dash-inline-btns');
    repRightControls.style.marginTop = '0';
    repRightControls.style.alignItems = 'center';
    const repTestToggle = buildTestDataToggleControl();
    if (repTestToggle) repRightControls.appendChild(repTestToggle);
    repRightControls.appendChild(expExcelBtn);

    pickerRow.append(leftPickers, repRightControls);
    filterCard.appendChild(pickerRow);
    root.appendChild(filterCard);

    const repTestPanel = buildTestDataLookupPanel(rep);
    if (repTestPanel) {
      root.appendChild(repTestPanel);
    }

    // Section 1: DÒNG TIỀN ĐÃ XÁC NHẬN (strictly separated from PnL)
    const cashSec = el(doc, 'section', 'ops-dash-section');
    cashSec.setAttribute('data-report-section', 'confirmed-cash-flow');
    cashSec.appendChild(el(doc, 'h2', 'ops-dash-sec-title', 'DÒNG TIỀN ĐÃ XÁC NHẬN'));

    if (allowFin && allowPaid) {
      const cashGrid = el(doc, 'div', 'ops-dash-two-col');

      const cIn = el(doc, 'article', 'ops-dash-card');
      cIn.appendChild(el(doc, 'div', 'ops-dash-card-lbl', 'THỰC THU'));
      const cInVal = el(doc, 'div', 'ops-dash-kpi-val', formatVnd(cash.actualReceived || 0));
      cInVal.style.color = '#0F766E';
      cIn.appendChild(cInVal);

      const cOut = el(doc, 'article', 'ops-dash-card');
      cOut.appendChild(el(doc, 'div', 'ops-dash-card-lbl', 'THỰC CHI'));
      cOut.appendChild(el(doc, 'div', 'ops-dash-kpi-val', formatVnd(cash.actualPaid || 0)));

      cashGrid.append(cIn, cOut);
      cashSec.appendChild(cashGrid);

      const netBar = el(doc, 'div', 'ops-dash-card');
      netBar.style.background = '#ECFDF5';
      netBar.style.borderColor = '#A7F3D0';
      const netRow = el(doc, 'div', 'ops-dash-kv-row');
      const netLbl = el(doc, 'strong', '', 'Dòng tiền ròng');
      netLbl.style.color = '#065F46';
      const netVal = el(doc, 'strong', '', formatVnd(cash.netCashFlow || 0));
      netVal.style.fontSize = '16px';
      netVal.style.color = Number(cash.netCashFlow || 0) >= 0 ? '#065F46' : '#B91C1C';
      netRow.append(netLbl, netVal);
      netBar.appendChild(netRow);
      cashSec.appendChild(netBar);

      if (Number(cash.excludedFundTransferCount) > 0) {
        cashSec.appendChild(el(
          doc,
          'div',
          'ops-dash-cell-sub',
          `Đã tự động loại trừ ${cash.excludedFundTransferCount} phiếu Chuyển quỹ / Hoàn ứng (CQ) (${formatVnd(cash.excludedFundTransferTotal || 0)}) khỏi doanh thu & chi phí.`
        ));
      }
    } else {
      // Sales strict RBAC: ONLY Thực thu — ZERO Thực chi or Net Cash Flow
      const cInOnly = el(doc, 'article', 'ops-dash-card');
      cInOnly.appendChild(el(doc, 'div', 'ops-dash-card-lbl', 'THỰC THU (ĐƠN CỦA TÔI)'));
      cInOnly.appendChild(el(doc, 'div', 'ops-dash-kpi-val', formatVnd(cash.actualReceived || 0)));
      cashSec.appendChild(cInOnly);
    }
    root.appendChild(cashSec);

    // Section 2: KẾT QUẢ KINH DOANH
    const pnlSec = el(doc, 'section', 'ops-dash-section');
    pnlSec.setAttribute('data-report-section', 'business-pnl');
    pnlSec.appendChild(el(doc, 'h2', 'ops-dash-sec-title', 'KẾT QUẢ KINH DOANH'));

    const pnlCard = el(doc, 'div', 'ops-dash-card');
    if (allowFin) {
      const kv = el(doc, 'div', 'ops-dash-kv-list');
      kv.style.borderTop = '0';
      kv.style.paddingTop = '0';

      const r1 = el(doc, 'div', 'ops-dash-kv-row');
      r1.append(
        el(doc, 'span', '', 'Lãi đơn đã xác minh'),
        el(doc, 'strong', '', formatVnd(pnl.verifiedOrderProfit || 0))
      );
      kv.appendChild(r1);

      const r2 = el(doc, 'div', 'ops-dash-kv-row');
      r2.append(
        el(doc, 'span', '', 'Chi phí vận hành'),
        el(doc, 'strong', '', formatVnd(pnl.operatingExpenseTotal || 0))
      );
      kv.appendChild(r2);

      const r3 = el(doc, 'div', 'ops-dash-kv-row is-emphasis');
      const r3Val = el(doc, 'strong', '', formatVnd(pnl.profitAfterOperatingExpenses || 0));
      r3Val.style.color = Number(pnl.profitAfterOperatingExpenses || 0) >= 0 ? '#0F766E' : '#B91C1C';
      r3.append(el(doc, 'span', '', 'Lãi sau chi phí'), r3Val);
      kv.appendChild(r3);

      if (pnl.vatConfigured && pnl.accountingGrossProfit !== null && pnl.accountingGrossProfit !== undefined) {
        const rVat = el(doc, 'div', 'ops-dash-kv-row');
        rVat.append(
          el(doc, 'span', '', 'Lãi gộp kế toán (sau VAT & ADJ)'),
          el(doc, 'strong', '', formatVnd(pnl.accountingGrossProfit))
        );
        kv.appendChild(rVat);
      }

      pnlCard.appendChild(kv);

      if (Number(pnl.incompleteNetOrdersCount) > 0) {
        pnlCard.appendChild(el(
          doc,
          'div',
          'ops-dash-warn-chip',
          `Có ${pnl.incompleteNetOrdersCount} đơn đang Chờ NET được tách riêng, không cộng vào Lãi đơn đã xác minh.`
        ));
      }
    } else {
      pnlCard.appendChild(el(
        doc,
        'div',
        'ops-dash-empty-sm',
        'Báo cáo Kết quả kinh doanh toàn công ty chỉ hiển thị cho Quản lý, Kế toán và Ban giám đốc.'
      ));
    }
    pnlSec.appendChild(pnlCard);
    root.appendChild(pnlSec);

    // Section 2b: CÔNG NỢ (Tách phạm vi rõ ràng khỏi bộ lọc tài khoản ngân hàng — Thẻ 32 M08)
    const repDebts = rep.debts || rep.debtSummary || rep.businessDebt || {};
    const repMetrics = rep.metrics || {};
    const repReceivableVnd = Math.round(Number(
      repDebts.customerReceivableVnd ?? repDebts.remainingReceivable ?? repMetrics.remainingReceivable ?? 0
    ) || 0);
    const repPayableVnd = Math.round(Number(
      repDebts.supplierPayableVnd ?? repDebts.remainingPayable ?? repMetrics.remainingPayable ?? 0
    ) || 0);
    const repAdvanceVnd = Math.round(Number(
      repDebts.staffAdvanceVnd ?? 0
    ) || 0);
    const repDebtScopeNote = resolveDebtScopeNote(rep, state.fundAccountGroup);

    const debtSec = el(doc, 'section', 'ops-dash-section');
    debtSec.setAttribute('data-report-section', 'debt-summary');
    debtSec.appendChild(el(doc, 'h2', 'ops-dash-sec-title', 'CÔNG NỢ'));
    const repDebtCard = el(doc, 'div', 'ops-dash-card');
    repDebtCard.setAttribute('data-report-debt-card', 'true');
    if (repDebtScopeNote) {
      const noteBox = el(doc, 'div', 'ops-alert ops-alert-amber', repDebtScopeNote);
      noteBox.setAttribute('data-debt-scope-note', 'true');
      repDebtCard.appendChild(noteBox);
    }
    const debtKv = el(doc, 'div', 'ops-dash-kv-list');
    debtKv.style.borderTop = '0';
    debtKv.style.paddingTop = '0';

    const dr1 = el(doc, 'div', 'ops-dash-kv-row');
    dr1.append(el(doc, 'span', '', 'Phải thu khách hàng'), el(doc, 'strong', '', formatVnd(repReceivableVnd)));
    debtKv.appendChild(dr1);

    if (allowFin && allowPaid) {
      const dr2 = el(doc, 'div', 'ops-dash-kv-row');
      dr2.append(el(doc, 'span', '', 'Phải trả NCC'), el(doc, 'strong', '', formatVnd(repPayableVnd)));
      debtKv.appendChild(dr2);

      const dr3 = el(doc, 'div', 'ops-dash-kv-row');
      dr3.append(el(doc, 'span', '', 'Tạm ứng nhân viên'), el(doc, 'strong', '', formatVnd(repAdvanceVnd)));
      debtKv.appendChild(dr3);
    }
    repDebtCard.appendChild(debtKv);
    debtSec.appendChild(repDebtCard);
    root.appendChild(debtSec);

    // Section 3: Closure status banner + Carry-forward adjustments + Unallocated confirmed cash banner
    const noticesSec = el(doc, 'section', 'ops-dash-section');

    const closureCard = el(doc, 'div', 'ops-dash-card');
    closureCard.setAttribute('data-closure-banner', closure.isClosed ? 'closed' : 'open');
    if (closure.isClosed) {
      closureCard.style.background = '#ECFDF5';
      closureCard.style.borderColor = '#A7F3D0';
      const title = el(doc, 'strong', '', `Kỳ kế toán đã chốt (${closure.periodKey || ''})`);
      title.style.color = '#065F46';
      const desc = el(
        doc,
        'div',
        'ops-dash-cell-sub',
        `Số liệu kỳ đã đóng băng bất biến${closure.closedAt ? ` lúc ${formatShortViDate(closure.closedAt)}` : ''}${closure.closedByName || closure.closedBy ? ` bởi ${closure.closedByName || closure.closedBy}` : ''}. Mọi phát sinh sửa đơn sau chốt kỳ được ghi nhận qua điều chỉnh chuyển kỳ.`
      );
      closureCard.append(title, desc);
    } else {
      closureCard.style.background = '#FEF3E7';
      closureCard.style.borderColor = '#F2D3C8';
      const title = el(doc, 'strong', '', 'Kỳ kế toán chưa chốt');
      title.style.color = '#9A3412';
      const desc = el(
        doc,
        'div',
        'ops-dash-cell-sub',
        'Lãi/lỗ đang tạm tính; không lấy dòng tiền ròng làm lãi.'
      );
      closureCard.append(title, desc);
    }
    noticesSec.appendChild(closureCard);

    if (allowFin && carryForwards.length > 0) {
      const cfCard = el(doc, 'div', 'ops-dash-card');
      cfCard.setAttribute('data-carry-forward-adjustments', String(carryForwards.length));
      cfCard.appendChild(el(
        doc,
        'h2',
        'ops-dash-card-title',
        `Bút toán điều chỉnh chuyển kỳ từ tháng đã chốt (${carryForwards.length})`
      ));
      const cfList = el(doc, 'div', 'ops-dash-compact-list');
      for (const adj of carryForwards) {
        const item = el(doc, 'div', 'ops-dash-list-row');
        const left = el(doc, 'div', 'ops-dash-list-left');
        const headTxt = [
          adj.sourceClosedPeriod ? `Từ kỳ ${adj.sourceClosedPeriod}` : '',
          adj.targetPeriod ? `-> ${adj.targetPeriod}` : '',
          adj.orderCode || adj.voucherNo || ''
        ].filter(Boolean).join(' \u00b7 ');
        left.append(
          el(doc, 'strong', '', headTxt || adj.adjustmentId),
          el(doc, 'span', 'ops-dash-list-sub', adj.reason || 'Điều chỉnh chuyển kỳ')
        );
        const right = el(doc, 'div', 'ops-dash-list-right');
        right.appendChild(el(doc, 'strong', Number(adj.signedAmount) < 0 ? 'is-danger' : 'is-accent', formatVnd(adj.signedAmount || 0)));
        if (adj.commissionReviewRequired) {
          right.appendChild(el(doc, 'span', 'ops-fin-badge is-amber', 'Rà lại hoa hồng'));
        }
        item.append(left, right);
        cfList.appendChild(item);
      }
      cfCard.appendChild(cfList);
      noticesSec.appendChild(cfCard);
    }

    if (allowFin) {
      const unallocCard = el(doc, 'div', 'ops-dash-card');
      unallocCard.style.background = '#ECFDF5';
      unallocCard.style.borderColor = '#A7F3D0';
      const uTitle = el(
        doc,
        'strong',
        '',
        Number(cash.unallocatedConfirmedCount) > 0
          ? `Tiền đã xác nhận nhưng chưa phân bổ (${cash.unallocatedConfirmedCount} GD \u00b7 ${formatVnd(cash.unallocatedConfirmedAmount || 0)})`
          : 'Tiền đã xác nhận nhưng chưa phân bổ'
      );
      uTitle.style.color = '#065F46';
      const uDesc = el(
        doc,
        'div',
        'ops-dash-cell-sub',
        'Tính một lần ở tổng công ty, chưa gán vào kết quả từng đơn.'
      );
      unallocCard.append(uTitle, uDesc);
      noticesSec.appendChild(unallocCard);
    }
    const repCancelledCard = buildCancelledOrdersSummaryCard(doc, rep.cancelledOrdersSummary, { showPaid: allowPaid });
    if (repCancelledCard) {
      noticesSec.appendChild(repCancelledCard);
    }
    root.appendChild(noticesSec);

    // Section 4: Collapsible Hotel Room-Nights Monthly Production Table inside Tài chính -> Báo cáo
    if (allowFin && roomNightsData && Array.isArray(roomNightsData.rows)) {
      const rnCard = el(doc, 'section', 'ops-dash-card');
      const rnHead = el(doc, 'div', 'ops-dash-card-head');
      const rnInfo = el(doc, 'div', '');
      rnInfo.appendChild(el(doc, 'h2', 'ops-dash-card-title', 'Sản lượng Khách sạn (Room night theo tháng lưu trú)'));
      rnInfo.appendChild(el(
        doc,
        'p',
        'ops-dash-card-sub',
        `Tổng ${Number(roomNightsData.totalRoomNights) || 0} đêm phòng trên ${roomNightsData.rows.length} khách sạn.`
      ));
      const toggleRn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', state.showRoomNights ? 'Thu gọn' : 'Xem bảng chi tiết');
      toggleRn.type = 'button';
      toggleRn.addEventListener('click', () => {
        state.showRoomNights = !state.showRoomNights;
        render();
      });
      rnHead.append(rnInfo, toggleRn);
      rnCard.appendChild(rnHead);

      if (state.showRoomNights) {
        const rnMonths = Array.isArray(roomNightsData.months) ? roomNightsData.months : [];
        if (!roomNightsData.rows.length || !rnMonths.length) {
          rnCard.appendChild(el(doc, 'div', 'ops-dash-empty-sm', 'Chưa có dữ liệu Room night trong năm hiện tại.'));
        } else {
          const tWrap = el(doc, 'div', 'ops-fin-table-wrap');
          const tbl = el(doc, 'table', 'ops-fin-table ops-bi-rn-table');
          const thead = doc.createElement('thead');
          const hr = doc.createElement('tr');
          hr.appendChild(el(doc, 'th', 'is-sticky-col', 'Khách sạn / NCC'));
          for (const ym of rnMonths) hr.appendChild(el(doc, 'th', 'is-num', formatMonthLabel(ym)));
          hr.appendChild(el(doc, 'th', 'is-num', 'Tổng RN'));
          thead.appendChild(hr);
          tbl.appendChild(thead);

          const tbody = doc.createElement('tbody');
          for (const r of roomNightsData.rows) {
            const tr = doc.createElement('tr');
            const tdSup = el(doc, 'td', 'is-sticky-col');
            tdSup.append(
              el(doc, 'div', 'ops-bi-sup-name', r.supplierName || r.supplierCode || 'Khách sạn'),
              el(doc, 'div', 'ops-comm-cell-sub', r.supplierCode || '')
            );
            tr.appendChild(tdSup);
            for (const ym of rnMonths) {
              const v = Number(r.byMonth?.[ym]) || 0;
              tr.appendChild(el(doc, 'td', 'is-num', v > 0 ? String(v) : '-'));
            }
            tr.appendChild(el(doc, 'td', 'is-num ops-bi-rn-total', String(Number(r.totalRoomNights) || 0)));
            tbody.appendChild(tr);
          }
          tbl.appendChild(tbody);
          tWrap.appendChild(tbl);
          rnCard.appendChild(tWrap);
        }
      }
      root.appendChild(rnCard);
    }

    // Section 5: Quick-access "Xuất đơn của tôi theo tháng" (Excel & Google Trang tính)
    root.appendChild(buildMyOrdersMonthlyCard());
  }

  function destroyActivePeriodPicker() {
    if (activePeriodPicker) {
      try { activePeriodPicker.destroy(); } catch (_) {}
      activePeriodPicker = null;
    }
  }

  function render() {
    if (destroyed) return;
    destroyActivePeriodPicker();
    root.innerHTML = '';
    if (state.surface === 'finance_report') {
      root.className = 'ops-dash-page';
      root.removeAttribute('data-smart-dashboard');
      renderFinanceReportView();
      return;
    }
    root.className = 'ops-dash-page ops-smart-dash';
    const activeRoleView = getEffectiveRoleView();
    renderSmartDashboardSection(activeRoleView);
    if (activeRoleView === SMART_DASHBOARD_ROLES.SALES) {
      renderSalesOperationalBlocks();
    } else {
      renderManagerOperationalBlocks();
    }
  }

  await loadAll();
  if (!destroyed && params.openKpiModal === true && canManageKpi) {
    await openSmartKpiModal();
  }

  return () => {
    destroyed = true;
    destroyActivePeriodPicker();
  };
}
