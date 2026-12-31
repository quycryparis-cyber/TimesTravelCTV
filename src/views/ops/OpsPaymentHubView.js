/**
 * Times Travel CTV v6.11.65 (Hạng mục 12 — KTTT Phương Linh E01..E05)
 * File: src/views/ops/OpsPaymentHubView.js
 * Clean 4-tab Payment Hub matching E01..E03 & E05:
 *   - 4 compact tabs: Chờ chuyển (default) | Chờ đối soát | Đã chi | Đề nghị của tôi
 *   - Top-right primary CTA "+ Đề nghị chi" opening Hạng mục 8 create modal (Chi nội bộ default,
 *     single RPC submitDisbursementProposal, auto-closes with E05 banner "Đã gửi duyệt DNCxxxx").
 *   - Table in Chờ chuyển with inline Copy PC button + "Xem phiếu" opening E02/E03 modal.
 *   - NO "Gửi UNC" / "Đánh dấu đã chuyển" buttons; replaced by tracking-only checkbox
 *     "Đã gửi ủy nhiệm chi" calling ctx.client.togglePcUncSent(...) (NEVER marks Đã chi).
 *   - Preserves RBAC isolation (blocks NV006 Tax; strips NET/Profit/Commission for NV007)
 *     and 1-tap "Cấn trừ NCC" navigation compatibility.
 *   - Zero Unicode Emoji (pure inline SVG), Zero external CDN.
 */
import {
  openCreateDisbursementModal,
  openPaymentVoucherDetailModal,
  openDisbursementApprovalModal,
  formatM07TransferCopyText,
  canActorApproveDisbursementUi
} from './OpsOutsideVoucherModal.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const STYLE_ID = 'ops-payment-hub-v65-style';

export const PAYMENT_SOURCE_OPTIONS = Object.freeze([
  Object.freeze({ value: 'ALL', label: 'Tất cả nguồn chi' }),
  Object.freeze({ value: 'COMPANY_BANK', label: 'TK Công ty' }),
  Object.freeze({ value: 'PL_ACCOUNT', label: 'TK PL' }),
  Object.freeze({ value: 'NTS_ACCOUNT', label: 'TK NTS' }),
  Object.freeze({ value: 'OTHER_SOURCE', label: 'Nguồn khác' })
]);

export const PAYMENT_DUE_FILTER_OPTIONS = Object.freeze([
  Object.freeze({ value: 'ALL', label: 'Tất cả hạn chi' }),
  Object.freeze({ value: 'overdue', label: 'Quá hạn' }),
  Object.freeze({ value: 'today', label: 'Hôm nay' }),
  Object.freeze({ value: 'next_7_days', label: '7 ngày tới' })
]);

export const PAYMENT_NON_CASH_OFFSET_TYPE = Object.freeze({
  value: 'SUPPLIER_FUND_OFFSET',
  label: 'Cấn trừ NCC (nghiệp vụ riêng · không tạo khoản chi ngân hàng)',
  createsBankOutflow: false
});

export const PAYMENT_WORKFLOW_TABS = Object.freeze([
  Object.freeze({ id: 'pending_transfer', key: 'pendingTransfer', label: 'Chờ chuyển' }),
  Object.freeze({ id: 'waiting_reconcile', key: 'waitingReconcile', label: 'Chờ đối soát' }),
  Object.freeze({ id: 'paid', key: 'paid', label: 'Đã chi' }),
  Object.freeze({ id: 'my_proposals', key: 'myProposals', label: 'Đề nghị của tôi' })
]);

export const COD_PRIORITY_BUCKETS_UI = Object.freeze([
  Object.freeze({ id: 'overdue', label: 'Quá hạn', tone: 'is-red', countKey: 'overdueCount', totalKey: 'overdueTotalVnd' }),
  Object.freeze({ id: 'today', label: 'Hôm nay', tone: 'is-amber', countKey: 'todayCount', totalKey: 'todayTotalVnd' }),
  Object.freeze({ id: 'next_7_days', label: '7 ngày', tone: 'is-blue', countKey: 'next7DaysCount', totalKey: 'next7DaysTotalVnd' }),
  Object.freeze({ id: 'future', label: 'Tương lai', tone: 'is-neutral', countKey: 'futureCount', totalKey: 'futureTotalVnd' })
]);

const PAYHUB_CSS = `
.ops-payhub-v65 {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: 1360px;
  margin: 0 auto;
  width: 100%;
  box-sizing: border-box;
  color: #16302B;
  font-family: var(--ops-font-sans, 'Be Vietnam Pro', system-ui, -apple-system, 'Segoe UI', sans-serif);
}
.ops-payhub-v65 *, .ops-payhub-v65 *::before, .ops-payhub-v65 *::after {
  box-sizing: border-box;
}
.ops-ph65-top-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.ops-ph65-title-group {
  display: flex;
  align-items: baseline;
  gap: 10px;
  flex-wrap: wrap;
}
.ops-ph65-title {
  margin: 0;
  font-size: 24px;
  font-weight: 800;
  color: #143D33;
  letter-spacing: -0.02em;
}
.ops-ph65-sub {
  font-size: 13.5px;
  font-weight: 600;
  color: #6B7C78;
}
.ops-ph65-top-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.ops-ph65-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 8px 14px;
  border-radius: 10px;
  border: 1px solid #D4DDD8;
  background: #FFFFFF;
  color: #16302B;
  font-size: 13.5px;
  font-weight: 700;
  cursor: pointer;
  font-family: inherit;
  white-space: nowrap;
}
.ops-ph65-btn:hover:not(:disabled) {
  border-color: #14483A;
  color: #14483A;
}
.ops-ph65-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.ops-ph65-btn.is-primary {
  background: #14483A;
  border-color: #14483A;
  color: #FFFFFF;
}
.ops-ph65-btn.is-primary:hover:not(:disabled) {
  background: #0F3A2E;
  color: #FFFFFF;
}
.ops-ph65-btn.is-sm {
  padding: 6px 12px;
  font-size: 12.5px;
  border-radius: 9px;
}
.ops-ph65-tabs-card {
  background: #FFFFFF;
  border: 1px solid #E4EAE7;
  border-radius: 14px;
  padding: 7px 10px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.ops-ph65-tabs {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.ops-ph65-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 8px 14px;
  border-radius: 10px;
  border: 1px solid #DCE5E0;
  background: #FFFFFF;
  color: #243C36;
  font-size: 13.5px;
  font-weight: 700;
  cursor: pointer;
  font-family: inherit;
  white-space: nowrap;
}
.ops-ph65-tab.is-active {
  background: #14483A;
  border-color: #14483A;
  color: #FFFFFF;
}
.ops-ph65-tab-note {
  font-size: 12.5px;
  font-weight: 500;
  color: #6B7C78;
}
.ops-ph65-summary-bar {
  background: #FFFFFF;
  border: 1px solid #E4EAE7;
  border-radius: 14px;
  padding: 8px 11px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.ops-ph65-metrics {
  display: flex;
  align-items: center;
  gap: 18px;
  flex-wrap: wrap;
}
.ops-ph65-metric {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-right: 16px;
  border-right: 1px solid #E8EEEC;
}
.ops-ph65-metric:last-child {
  border-right: 0;
  padding-right: 0;
}
.ops-ph65-metric-lbl {
  font-size: 12px;
  font-weight: 600;
  color: #6B7C78;
}
.ops-ph65-metric-val {
  font-size: 18px;
  font-weight: 800;
  color: #143D33;
  font-variant-numeric: tabular-nums;
}
.ops-ph65-filters {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
  min-width: 240px;
  justify-content: flex-end;
  flex-wrap: wrap;
}
.ops-ph65-input,
.ops-ph65-select {
  border: 1px solid #D8E2DD;
  border-radius: 10px;
  padding: 8px 11px;
  font-size: 13px;
  color: #16302B;
  background: #FFFFFF;
  font-family: inherit;
}
.ops-ph65-input {
  flex: 1;
  min-width: 190px;
  max-width: 320px;
}
.ops-ph65-table-card {
  background: #FFFFFF;
  border: 1px solid #E4EAE7;
  border-radius: 14px;
  overflow: hidden;
}
.ops-ph65-table-wrap {
  width: 100%;
  overflow-x: auto;
}
.ops-ph65-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13.5px;
}
.ops-ph65-table thead th {
  background: #ECF5F0;
  color: #24473D;
  font-size: 12.5px;
  font-weight: 700;
  text-align: left;
  padding: 8px 11px;
  white-space: nowrap;
}
.ops-ph65-table thead th.is-num,
.ops-ph65-table tbody td.is-num {
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.ops-ph65-table tbody td {
  padding: 9px 11px;
  border-bottom: 1px solid #EEF2F0;
  vertical-align: middle;
}
.ops-ph65-table tbody tr:last-child td {
  border-bottom: 0;
}
.ops-ph65-code-cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.ops-ph65-code-top {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.ops-ph65-code-strong {
  font-size: 14px;
  font-weight: 800;
  color: #143D33;
}
.ops-ph65-code-sub {
  font-size: 12px;
  color: #70807C;
}
.ops-ph65-copy-btn {
  border: 0;
  background: transparent;
  color: #546B65;
  width: 24px;
  height: 24px;
  border-radius: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0;
}
.ops-ph65-copy-btn:hover {
  background: #E8F4EE;
  color: #14483A;
}
.ops-ph65-badge {
  display: inline-flex;
  align-items: center;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
}
.ops-ph65-badge.is-amber {
  background: #FEF3E2;
  color: #9A5512;
}
.ops-ph65-badge.is-mint {
  background: #E7F5EE;
  color: #14533C;
}
.ops-ph65-badge.is-blue {
  background: #EBF3FE;
  color: #1E40AF;
}
.ops-ph65-badge.is-danger {
  background: #FEECEC;
  color: #B91C1C;
}
.ops-ph65-badge.is-neutral {
  background: #F1F5F9;
  color: #475569;
}
.ops-ph65-due-warn {
  color: #9A5512;
  font-weight: 700;
}
.ops-ph65-table-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 14px;
  background: #FAFBF9;
  border-top: 1px solid #EEF2F0;
  font-size: 12.5px;
  color: #6B7C78;
}
.ops-ph65-process-bar {
  background: #FFFFFF;
  border: 1px solid #E4EAE7;
  border-radius: 14px;
  padding: 11px 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  font-size: 12.5px;
  color: #6B7C78;
}
.ops-ph65-process-steps {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.ops-ph65-step.is-active {
  color: #9A5512;
  font-weight: 800;
}
.ops-ph65-subfilters {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.ops-ph65-subfilter {
  padding: 7px 13px;
  border-radius: 10px;
  border: 1px solid #DCE5E0;
  background: #FFFFFF;
  color: #243C36;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  font-family: inherit;
}
.ops-ph65-subfilter.is-active {
  background: #E5F3EC;
  border-color: #B4DBC7;
  color: #14483A;
}
.ops-ph65-cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 10px;
}
.ops-ph65-prop-card {
  background: #FFFFFF;
  border: 1px solid #E4EAE7;
  border-radius: 14px;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.ops-ph65-prop-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}
.ops-ph65-prop-mid {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 8px;
  border-bottom: 1px solid #EEF2F0;
}
.ops-ph65-prop-amt {
  font-size: 19px;
  font-weight: 800;
  color: #14483A;
  font-variant-numeric: tabular-nums;
}
.ops-ph65-empty {
  padding: 26px 14px;
  text-align: center;
  color: #6B7C78;
  font-size: 13.5px;
}
.ops-ph65-success-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 14px;
  border-radius: 14px;
  background: #E7F5EE;
  border: 1px solid #B7DEC8;
  color: #14483A;
}
.ops-ph65-success-left {
  display: flex;
  align-items: center;
  gap: 10px;
}
.ops-ph65-success-check {
  width: 28px;
  height: 28px;
  border-radius: 999px;
  background: #14483A;
  color: #FFFFFF;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
@media (min-width: 1024px) {
  .ops-payhub-v65 {
    gap: 8px;
  }
  .ops-ph65-title {
    font-size: 20px;
    line-height: 1.2;
  }
  .ops-ph65-btn {
    padding: 6px 12px;
    font-size: 13px;
  }
  .ops-ph65-tabs-card {
    padding: 6px 10px;
    border-radius: 12px;
  }
  .ops-ph65-tab {
    padding: 5px 12px;
    font-size: 13px;
    border-radius: 8px;
  }
  .ops-ph65-summary-bar {
    padding: 7px 12px;
    border-radius: 12px;
    gap: 10px;
  }
  .ops-ph65-metrics {
    gap: 14px;
  }
  .ops-ph65-metric {
    padding-right: 12px;
  }
  .ops-ph65-metric-val {
    font-size: 15px;
  }
  .ops-ph65-input,
  .ops-ph65-select {
    min-height: 32px;
    padding: 4px 10px;
    font-size: 13px;
  }
  .ops-ph65-table thead th {
    padding: 8px 12px;
    font-size: 12.5px;
  }
  .ops-ph65-table tbody td {
    padding: 7px 12px;
    font-size: 13px;
  }
  .ops-ph65-table-foot,
  .ops-ph65-process-bar {
    padding: 7px 12px;
    font-size: 12.5px;
  }
}
@media (max-width: 1023.98px) {
  .ops-payhub-v65 { gap: 8px; }
  .ops-ph65-title-group { display: none; }
  .ops-ph65-top-row { justify-content: flex-end; }
  .ops-ph65-tabs-card { padding: 4px; border-radius: 12px; gap: 4px; }
  .ops-ph65-tabs { width: 100%; flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; gap: 4px; }
  .ops-ph65-tabs::-webkit-scrollbar { display: none; }
  .ops-ph65-tab { flex: 0 0 auto; padding: 7px 10px; font-size: 12.5px; border-radius: 9px; border: 0; }
  .ops-ph65-tab.is-active { background: #FDECEF; color: #9F1239; font-weight: 800; }
  .ops-ph65-tab-note { display: none; }
  .ops-ph65-summary-bar { padding: 10px 12px; gap: 8px; border-radius: 12px; }
  .ops-ph65-metrics { width: 100%; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .ops-ph65-metric { padding-right: 8px; }
  .ops-ph65-metric-val { font-size: 16px; }
  .ops-ph65-filters { width: 100%; min-width: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .ops-ph65-input { grid-column: 1 / 2; min-width: 0; max-width: none; width: 100%; }
  .ops-ph65-filters [data-action="apply-payment-filter"] { grid-column: 2 / 3; width: 100%; }
  .ops-ph65-select { width: 100%; min-width: 0; }
}
`;

function ensurePayHubStyles(doc) {
  if (!doc || !doc.head) return;
  if (doc.getElementById(STYLE_ID)) return;
  const st = doc.createElement('style');
  st.id = STYLE_ID;
  st.textContent = PAYHUB_CSS;
  doc.head.appendChild(st);
}

function el(doc, tag, className = '', text = '') {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null && text !== '') node.textContent = String(text);
  return node;
}

function formatVndComma(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}${digits}đ`;
}

function formatVndPlain(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0';
  return String(Math.round(Math.abs(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function formatSourceLabel(src) {
  const key = String(src || '').trim().toUpperCase();
  if (key === 'COMPANY_BANK' || key === 'COMPANY_ACCOUNT' || key === 'TK_CONG_TY') return 'TK Công ty';
  if (key === 'PL_ACCOUNT' || key === 'PERSONAL_PL' || key === 'TK_PL') return 'TK PL';
  if (key === 'NTS_ACCOUNT' || key === 'PERSONAL_NTS' || key === 'TK_NTS') return 'TK NTS';
  if (key === 'OTHER_SOURCE' || key === 'CASH') return 'Nguồn khác';
  if (key === 'SUPPLIER_FUND_OFFSET') return 'Cấn trừ NCC';
  return src || 'TK Công ty';
}

function normalizeSourceKey(src) {
  const key = String(src || '').trim().toUpperCase();
  if (key === 'PL_ACCOUNT' || key === 'PERSONAL_PL' || key === 'TK_PL') return 'PL_ACCOUNT';
  if (key === 'NTS_ACCOUNT' || key === 'PERSONAL_NTS' || key === 'TK_NTS') return 'NTS_ACCOUNT';
  if (key === 'OTHER_SOURCE' || key === 'CASH') return 'OTHER_SOURCE';
  return 'COMPANY_BANK';
}

function formatDateVi(raw) {
  const s = String(raw || '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (!m) return s || '—';
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function formatShortDateTimeVi(raw) {
  const s = String(raw || '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})/.exec(s);
  if (m) return `${m[3]}/${m[2]} \u00b7 ${m[4]}:${m[5]}`;
  return formatDateVi(s);
}

const NV007_STRIPPED_KEYS = Object.freeze([
  'orderProfit',
  'profitVnd',
  'profit',
  'grossProfit',
  'accountingGrossProfit',
  'commission',
  'commissionAmount',
  'salesCommissionAmount',
  'totalNet',
  'unitNet',
  'kpiRank'
]);

function stripRestrictedFieldsForPaymentAccountant(row) {
  if (!row || typeof row !== 'object') return row;
  const copy = { ...row };
  for (const k of NV007_STRIPPED_KEYS) {
    if (Object.prototype.hasOwnProperty.call(copy, k)) delete copy[k];
  }
  return copy;
}

function createPayIconSvg(doc, kind) {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('width', '15');
  svg.setAttribute('height', '15');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const addPath = (d) => {
    const p = doc.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  };

  if (kind === 'plus') {
    addPath('M10 4v12M4 10h12');
  } else if (kind === 'copy') {
    addPath('M7 7h8.5v9.5H7z');
    addPath('M4.5 13V4.5H13');
  } else if (kind === 'check') {
    addPath('M4.5 10.5l3.5 3.5 7.5-8');
  } else if (kind === 'offset') {
    addPath('M4 7h11M12 4l3 3-3 3M16 13H5M8 10l-3 3 3 3');
  } else if (kind === 'lock') {
    addPath('M6 9V6.5a4 4 0 0 1 8 0V9M5 9h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z');
  }
  return svg;
}

async function copyTextSafe(text, doc) {
  const val = String(text || '');
  if (!val) return false;
  try {
    const nav = doc?.defaultView?.navigator || globalThis.navigator;
    if (nav?.clipboard && typeof nav.clipboard.writeText === 'function') {
      await nav.clipboard.writeText(val);
      return true;
    }
  } catch (_) {}
  try {
    const ta = doc.createElement('textarea');
    ta.value = val;
    ta.setAttribute('readonly', 'true');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    doc.body.appendChild(ta);
    ta.select();
    if (typeof doc.execCommand === 'function') doc.execCommand('copy');
    doc.body.removeChild(ta);
    return true;
  } catch (_) {
    return false;
  }
}

export function resolvePaymentHubRoleAccess(actor = {}) {
  if (!actor || typeof actor !== 'object') {
    return {
      subrole: '',
      canView: false,
      canMutate: false,
      canApproveAdvance: false,
      isReadOnlyPersona: false
    };
  }
  const explicit = String(actor.accountingSubrole || '').trim().toLowerCase();
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const staffId = String(actor.staffId || '').trim().toUpperCase();
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};

  let subrole = explicit;
  if (!subrole) {
    if (persona === 'accountant_tax') subrole = 'accountant_tax';
    else if (persona === 'accountant_payment') subrole = 'accountant_payment';
    else if (persona === 'accountant') subrole = 'accountant_general';
    else if (actor.isSuperAdmin === true || actor.isFounderViewer === true) subrole = '';
    else if (actor.isTaxAccountant === true || role === 'accountant_tax' || role === 'ops_vat_only' || staffId === 'NV006' || perms.col_BK === true || perms.ops_vat_only === true) subrole = 'accountant_tax';
    else if (actor.isPaymentAccountant === true || role === 'accountant_payment' || role === 'ops_payment_only' || staffId === 'NV007' || perms.col_BL === true || perms.ops_payment_only === true) subrole = 'accountant_payment';
    else if (actor.isGeneralAccountant === true || actor.isStrictAccountant === true || actor.isAccountant === true || role === 'accountant' || role === 'ops_accountant' || staffId === 'NV005' || perms.ops_finance === true) subrole = 'accountant_general';
  }

  const isReadOnlyPersona = Boolean(actor.isPersonaReadOnly === true || actor.isPilotPersonaReadOnly === true || actor.pilotPersonaActive);
  if (subrole === 'accountant_tax') {
    return { subrole, canView: false, canMutate: false, canApproveAdvance: false, isReadOnlyPersona };
  }

  const canView = Boolean(
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || role === 'founder'
    || subrole === 'accountant_general'
    || subrole === 'accountant_payment'
    || actor.canExecutePayment === true
    || actor.canCreateDisbursementProposal === true
    || actor.canManagePaymentUnc === true
  );
  const canMutate = !isReadOnlyPersona && Boolean(
    actor.isSuperAdmin === true
    || subrole === 'accountant_general'
    || subrole === 'accountant_payment'
    || actor.canExecutePayment === true
    || actor.canCreateDisbursementProposal === true
    || actor.canManagePaymentUnc === true
  );
  const canApproveAdvance = !isReadOnlyPersona && Boolean(
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || role === 'founder'
    || subrole === 'accountant_general'
  );

  return { subrole, canView, canMutate, canApproveAdvance, isReadOnlyPersona };
}

function normalizeVoucherRow(raw = {}, { stripForNv007 = false } = {}) {
  const base = stripForNv007 ? stripRestrictedFieldsForPaymentAccountant(raw) : { ...(raw || {}) };
  const statusRaw = String(base.status || '').trim().toLowerCase();
  const mainTabRaw = String(base.mainTab || '').trim().toLowerCase();
  const pcNo = String(base.linkedPcVoucherNo || base.pcVoucherNo || base.voucherNo || base.requestId || '').trim().toUpperCase();
  const dncNo = String(base.proposalNo || base.dncNo || base.linkedDncNo || '').trim().toUpperCase();
  const orderCode = String(base.orderCode || (Array.isArray(base.orderCodes) ? base.orderCodes[0] : '') || '').trim().toUpperCase();
  const amountVnd = Math.max(0, Math.round(Number(base.amountVnd ?? base.approvedAmountVnd ?? base.amount ?? 0) || 0));
  const dueDate = String(base.dueDate || (base.dueAt ? String(base.dueAt).slice(0, 10) : '') || (base.dueAtIso ? String(base.dueAtIso).slice(0, 10) : '') || '').trim();
  let bucket = 'pending_transfer';
  if (statusRaw === 'paid' || statusRaw === 'matched_paid' || statusRaw === 'reconciled' || mainTabRaw === 'paid') {
    bucket = 'paid';
  } else if (
    statusRaw === 'waiting_reconcile'
    || statusRaw === 'partial_paid'
    || statusRaw === 'transferred_waiting_statement'
    || mainTabRaw === 'waiting_reconcile'
  ) {
    bucket = 'waiting_reconcile';
  } else if (statusRaw === 'approved_pending_transfer' || mainTabRaw === 'approved_pending_transfer' || pcNo.startsWith('PC')) {
    bucket = 'pending_transfer';
  } else {
    bucket = statusRaw || 'pending_approval';
  }

  const normInternalPayText = (rawVal, fallback = '—') => {
    const s = String(rawVal || '').trim();
    if (!orderCode) {
      if (!s) return fallback;
      const low = s.toLowerCase();
      if (low === 'chi ngoài đơn' || low === 'chi ngoài đơn hàng' || low === 'chi ngoai don' || low === 'chi ngoai don hang') {
        return 'Chi nội bộ';
      }
    }
    return s || fallback;
  };

  return {
    ...base,
    id: String(base.id || pcNo || dncNo),
    voucherNo: pcNo,
    linkedPcVoucherNo: pcNo,
    proposalNo: dncNo,
    dncNo,
    orderCode,
    kind: String(base.disbursementKind || base.kind || (orderCode ? 'order' : 'outside_order')).trim().toLowerCase(),
    supplierName: normInternalPayText(base.supplierName || base.beneficiaryName || base.recipientName || base.partyName || base.receiverName, orderCode ? 'Nhà cung cấp' : 'Chi nội bộ'),
    content: normInternalPayText(base.content || base.reason || base.description, '—'),
    fundAccountGroup: normalizeSourceKey(base.fundAccountGroup || base.sourceGroup || base.accountGroup || 'COMPANY_BANK'),
    amountVnd,
    dueDate,
    dueAt: String(base.dueAt || base.dueAtIso || dueDate),
    status: statusRaw || (bucket === 'pending_transfer' ? 'approved_pending_transfer' : bucket),
    bucket,
    uncSent: Boolean(base.uncSent === true),
    uncSentAt: String(base.uncSentAt || ''),
    uncSentBy: String(base.uncSentBy || ''),
    approvedByName: String(base.approvedByName || base.issuedByName || 'Founder').trim(),
    transferCopyText: String(base.transferCopyText || formatM07TransferCopyText(pcNo, orderCode)).trim(),
    returnReason: String(base.returnReason || '').trim(),
    createdAt: String(base.submittedAt || base.createdAt || '').trim(),
    isMine: base.isMine !== false
  };
}

function getTodayIsoVn() {
  const vn = new Date(Date.now() + 7 * 3_600_000);
  const y = vn.getUTCFullYear();
  const m = String(vn.getUTCMonth() + 1).padStart(2, '0');
  const d = String(vn.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function matchesDueFilter(row, dueFilter) {
  if (!dueFilter || dueFilter === 'ALL') return true;
  const due = String(row.dueDate || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) return false;
  const today = getTodayIsoVn();
  if (dueFilter === 'overdue') return due < today;
  if (dueFilter === 'today') return due === today;
  if (dueFilter === 'next_7_days') {
    const tMs = Date.parse(`${today}T00:00:00Z`);
    const dMs = Date.parse(`${due}T00:00:00Z`);
    return dMs >= tMs && dMs <= tMs + 7 * 86_400_000;
  }
  return true;
}

/**
 * Mount KTTT Payment Hub ("Tài chính -> Thanh toán" — E01..E03, E05).
 */
export async function mountOpsPaymentHubView(host, ctx = {}, params = {}) {
  const doc = ctx.doc || host?.ownerDocument || globalThis.document;
  const actor = ctx.actor || {};
  const toast = typeof ctx.onToast === 'function' ? ctx.onToast : () => {};
  const access = resolvePaymentHubRoleAccess(actor);
  ensurePayHubStyles(doc);

  host.innerHTML = '';
  const root = el(doc, 'div', 'ops-payhub-page ops-payhub-v65');
  root.setAttribute('data-ops-payment-hub', 'v61165');
  host.appendChild(root);

  if (!access.canView) {
    const blocked = el(
      doc,
      'div',
      'ops-alert ops-alert-red',
      'Vai trò hiện tại (Kế toán Thuế / Hóa đơn VAT hoặc không đủ quyền) không được phép truy cập khu vực Thanh toán.'
    );
    blocked.setAttribute('data-payment-hub-forbidden', 'true');
    root.appendChild(blocked);
    return () => { host.innerHTML = ''; };
  }

  const validTabs = new Set(PAYMENT_WORKFLOW_TABS.map((t) => t.id));
  const deepLinkVoucherNo = String(params?.voucherNo || params?.pcNo || '').trim().toUpperCase();
  const deepLinkProposalNo = String(params?.proposalNo || params?.dncNo || '').trim().toUpperCase();
  let deepLinkHandled = params?.autoOpenPcModal === false;
  const initTabRaw = String(params?.workflowTab || params?.subTab || params?.tab || 'pending_transfer').trim().toLowerCase();
  let activeTab = validTabs.has(initTabRaw) ? initTabRaw : 'pending_transfer';
  if ((deepLinkVoucherNo || deepLinkProposalNo) && !validTabs.has(initTabRaw)) {
    activeTab = 'pending_transfer';
  }
  let mySubFilter = 'pending_approval';
  let searchQ = String(params?.q || '');
  let sourceFilter = String(params?.sourceFilter || 'ALL');
  let dueFilter = 'ALL';
  let destroyed = false;
  let loading = true;
  let loadError = '';
  let copiedPcKey = '';
  let submitSuccessBanner = null;

  let proposalsAll = [];
  let myProposals = [];
  let orderOptions = [];

  const win = doc.defaultView || globalThis.window;
  const onExternalUpdate = () => {
    if (!destroyed) loadHubData();
  };
  if (win && typeof win.addEventListener === 'function') {
    win.addEventListener('tt-ops-disbursement-updated', onExternalUpdate);
  }

  function handleOpenSupplierCreditOffset() {
    if (typeof ctx.onOpenSupplierCreditOffset === 'function') {
      ctx.onOpenSupplierCreditOffset({ source: 'payment_hub', q: searchQ.trim() });
      return;
    }
    if (typeof ctx.onNavigate === 'function') {
      ctx.onNavigate('suppliers', {
        mode: 'credit_offset',
        subview: 'supplier_credits',
        tab: 'credits',
        subTab: 'supplier_credits',
        from: 'payment_hub'
      });
    }
  }

  async function loadHubData() {
    if (destroyed) return;
    loading = true;
    loadError = '';
    render();
    try {
      const strip = access.subrole === 'accountant_payment';
      const reqProposals = (ctx.client && typeof ctx.client.listDisbursementProposals === 'function')
        ? ctx.client.listDisbursementProposals({ status: 'all', sortBy: 'due_asc' }).catch(() => null)
        : Promise.resolve(null);
      const reqLegacyHub = (ctx.client && typeof ctx.client.listPaymentHub === 'function')
        ? ctx.client.listPaymentHub({ q: searchQ.trim(), sourceFilter }).catch(() => null)
        : Promise.resolve(null);

      const [propRes, hubRes] = await Promise.all([reqProposals, reqLegacyHub]);
      if (destroyed) return;

      const byKey = new Map();
      const pushRow = (r) => {
        const norm = normalizeVoucherRow(r, { stripForNv007: strip });
        const key = norm.voucherNo || norm.proposalNo || norm.id;
        if (!key) return;
        if (!byKey.has(key)) byKey.set(key, norm);
      };

      const rawProps = Array.isArray(propRes?.proposals) ? propRes.proposals : [];
      for (const p of rawProps) pushRow(p);

      if (hubRes && typeof hubRes === 'object') {
        for (const p of (Array.isArray(hubRes.pendingTransfer) ? hubRes.pendingTransfer : [])) {
          pushRow({ ...p, status: p.status || 'approved_pending_transfer', mainTab: 'approved_pending_transfer' });
        }
        for (const p of (Array.isArray(hubRes.transferredWaitingStatement) ? hubRes.transferredWaitingStatement : [])) {
          pushRow({ ...p, status: p.status || 'waiting_reconcile', mainTab: 'waiting_reconcile' });
        }
        for (const p of (Array.isArray(hubRes.reconciledOnStatement) ? hubRes.reconciledOnStatement : [])) {
          pushRow({ ...p, status: p.status || 'paid', mainTab: 'paid' });
        }
      }

      proposalsAll = Array.from(byKey.values());
      const rawMine = Array.isArray(propRes?.myProposals)
        ? propRes.myProposals.map((r) => normalizeVoucherRow(r, { stripForNv007: strip }))
        : proposalsAll.filter((r) => r.isMine);
      myProposals = rawMine;

      if (Array.isArray(propRes?.orderOptions) && propRes.orderOptions.length) {
        orderOptions = propRes.orderOptions;
      }
    } catch (err) {
      if (destroyed) return;
      loadError = err?.message || 'Chưa tải được dữ liệu Thanh toán.';
    } finally {
      loading = false;
      if (!destroyed) {
        render();
        if (!deepLinkHandled && (deepLinkVoucherNo || deepLinkProposalNo)) {
          deepLinkHandled = true;
          const matched = proposalsAll.find((r) => (
            (deepLinkVoucherNo && String(r.voucherNo || '').trim().toUpperCase() === deepLinkVoucherNo)
            || (deepLinkProposalNo && String(r.proposalNo || '').trim().toUpperCase() === deepLinkProposalNo)
          ));
          if (matched && validTabs.has(matched.bucket) && activeTab !== matched.bucket) {
            activeTab = matched.bucket;
            render();
          }
          openPcModal(matched || {
            voucherNo: deepLinkVoucherNo,
            linkedPcVoucherNo: deepLinkVoucherNo,
            proposalNo: deepLinkProposalNo,
            dncNo: deepLinkProposalNo,
            amountVnd: Number(params?.amountVnd || 0),
            transferCopyText: String(params?.transferCopyText || ''),
            status: 'approved_pending_transfer'
          });
        }
      }
    }
  }

  function getBucketItems(tabId) {
    const q = searchQ.trim().toLowerCase();
    const list = proposalsAll.filter((r) => {
      if (tabId === 'pending_transfer') return r.bucket === 'pending_transfer' && Boolean(r.voucherNo);
      if (tabId === 'waiting_reconcile') return r.bucket === 'waiting_reconcile';
      if (tabId === 'paid') return r.bucket === 'paid';
      return false;
    });
    return list.filter((r) => {
      if (sourceFilter && sourceFilter !== 'ALL' && r.fundAccountGroup !== sourceFilter) return false;
      if (!matchesDueFilter(r, dueFilter)) return false;
      if (q) {
        const hay = `${r.voucherNo} ${r.proposalNo} ${r.orderCode} ${r.supplierName} ${r.content}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function openPcModal(row) {
    openPaymentVoucherDetailModal(ctx, row, {
      onUpdated: async ({ voucherNo, uncSent }) => {
        row.uncSent = Boolean(uncSent);
        const target = proposalsAll.find((x) => x.voucherNo === voucherNo);
        if (target) target.uncSent = Boolean(uncSent);
        render();
        await loadHubData();
      }
    });
  }

  function openNewProposalModal() {
    if (!access.canMutate) {
      toast('Chế độ Chỉ xem — không thể tạo đề nghị chi.', 'warn');
      return;
    }
    openCreateDisbursementModal(ctx, {
      orderOptions,
      onSubmitted: async ({ mode, proposalNo, proposal }) => {
        submitSuccessBanner = {
          dncNo: proposalNo,
          title: mode === 'draft' ? `Đã lưu nháp ${proposalNo}` : `Đã gửi duyệt ${proposalNo}`,
          sub: 'Đề nghị đã lưu thành công'
        };
        activeTab = 'my_proposals';
        mySubFilter = mode === 'draft' ? 'draft' : 'pending_approval';
        await loadHubData();
        if (!destroyed && proposalNo && !myProposals.some((x) => x.proposalNo === proposalNo)) {
          const fallbackRow = normalizeVoucherRow({
            ...(proposal && typeof proposal === 'object' ? proposal : {}),
            proposalNo,
            status: mode === 'draft' ? 'draft' : 'pending_approval',
            isMine: true
          }, { stripForNv007: access.subrole === 'accountant_payment' });
          myProposals = [fallbackRow, ...myProposals];
          render();
        }
      }
    });
  }

  function render() {
    if (destroyed) return;
    root.innerHTML = '';

    const pendingTransferAll = proposalsAll.filter((r) => r.bucket === 'pending_transfer' && Boolean(r.voucherNo));
    const waitingReconcileAll = proposalsAll.filter((r) => r.bucket === 'waiting_reconcile');
    const paidAll = proposalsAll.filter((r) => r.bucket === 'paid');

    // 1. Header row (E01): "Thanh toán · Kế toán thanh toán" + "+ Đề nghị chi"
    const topRow = el(doc, 'div', 'ops-ph65-top-row');
    const titleGrp = el(doc, 'div', 'ops-ph65-title-group');
    const subRoleText = access.subrole === 'accountant_payment'
      ? 'Kế toán thanh toán'
      : (access.subrole === 'accountant_general' ? 'Kế toán tổng hợp' : 'Quản trị thanh toán');
    const livePillSlot = el(doc, 'span', 'ops-ph65-live-pill-slot');
    livePillSlot.setAttribute('data-ops-live-pill-slot', '1');
    titleGrp.append(
      el(doc, 'h1', 'ops-ph65-title', 'Thanh toán'),
      livePillSlot,
      el(doc, 'span', 'ops-ph65-sub', subRoleText)
    );

    const topActions = el(doc, 'div', 'ops-ph65-top-actions');
    topActions.setAttribute('data-payment-top-actions', 'true');

    if (access.isReadOnlyPersona) {
      const roTag = el(doc, 'span', 'ops-ph65-badge is-amber');
      roTag.append(createPayIconSvg(doc, 'lock'), el(doc, 'span', '', 'Chỉ xem Persona'));
      topActions.appendChild(roTag);
    }

    const btnOffset = el(doc, 'button', 'ops-ph65-btn ops-ph65-btn-sm');
    btnOffset.type = 'button';
    btnOffset.setAttribute('data-action', 'open-supplier-credit-offset');
    btnOffset.setAttribute('data-top-action', 'supplier-credit-offset');
    btnOffset.append(createPayIconSvg(doc, 'offset'), el(doc, 'span', '', 'Cấn trừ NCC'));
    btnOffset.addEventListener('click', handleOpenSupplierCreditOffset);

    const btnNewDnc = el(doc, 'button', 'ops-ph65-btn is-primary');
    btnNewDnc.type = 'button';
    btnNewDnc.disabled = !access.canMutate;
    btnNewDnc.setAttribute('data-action', 'open-create-disbursement-modal');
    btnNewDnc.setAttribute('data-top-action', 'create-disbursement');
    btnNewDnc.append(createPayIconSvg(doc, 'plus'), el(doc, 'span', '', 'Đề nghị chi'));
    btnNewDnc.addEventListener('click', openNewProposalModal);

    topActions.append(btnOffset, btnNewDnc);
    topRow.append(titleGrp, topActions);
    root.appendChild(topRow);

    // 2. 4 Compact Tabs (E01): Chờ chuyển | Chờ đối soát | Đã chi | Đề nghị của tôi
    const tabsCard = el(doc, 'div', 'ops-ph65-tabs-card');
    const tabsRow = el(doc, 'div', 'ops-ph65-tabs');
    tabsRow.setAttribute('role', 'tablist');
    tabsRow.setAttribute('data-payment-workflow-tabs', 'true');
    const tabCounts = {
      pending_transfer: pendingTransferAll.length,
      waiting_reconcile: waitingReconcileAll.length,
      paid: paidAll.length,
      my_proposals: myProposals.length
    };
    for (const t of PAYMENT_WORKFLOW_TABS) {
      const cnt = tabCounts[t.id] || 0;
      const lbl = (t.id === 'pending_transfer' || t.id === 'waiting_reconcile') && cnt > 0
        ? `${t.label} ${cnt}`
        : t.label;
      const btn = el(doc, 'button', `ops-ph65-tab${activeTab === t.id ? ' is-active' : ''}`, lbl);
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', activeTab === t.id ? 'true' : 'false');
      btn.setAttribute('data-workflow-tab', t.id);
      btn.addEventListener('click', () => {
        activeTab = t.id;
        render();
      });
      tabsRow.appendChild(btn);
    }
    tabsCard.append(tabsRow, el(doc, 'span', 'ops-ph65-tab-note', 'Chỉ hiển thị phiếu đã được duyệt'));
    root.appendChild(tabsCard);

    // E05 Confirmation Banner after creating/submitting DNC
    if (submitSuccessBanner) {
      const ban = el(doc, 'div', 'ops-ph65-success-banner');
      ban.setAttribute('data-dnc-submit-success-banner', 'true');
      const left = el(doc, 'div', 'ops-ph65-success-left');
      const chk = el(doc, 'span', 'ops-ph65-success-check');
      chk.appendChild(createPayIconSvg(doc, 'check'));
      const txt = el(doc, 'div', '');
      txt.append(
        el(doc, 'strong', '', submitSuccessBanner.title),
        el(doc, 'div', 'ops-ph65-code-sub', submitSuccessBanner.sub)
      );
      left.append(chk, txt);
      const xBtn = el(doc, 'button', 'ops-ph65-copy-btn', '\u00d7');
      xBtn.type = 'button';
      xBtn.setAttribute('aria-label', 'Đóng thông báo');
      xBtn.addEventListener('click', () => { submitSuccessBanner = null; render(); });
      ban.append(left, xBtn);
      root.appendChild(ban);
    }

    if (loadError) {
      root.appendChild(el(doc, 'div', 'ops-alert ops-alert-amber', loadError));
    }

    if (activeTab === 'my_proposals') {
      renderMyProposalsTab();
    } else {
      renderVoucherTableTab(activeTab);
    }

    if (typeof ctx.syncLiveStatusPill === 'function') {
      ctx.syncLiveStatusPill();
    }

    // Footer process strip (E01)
    const proc = el(doc, 'div', 'ops-ph65-process-bar');
    const steps = el(doc, 'div', 'ops-ph65-process-steps');
    steps.appendChild(el(doc, 'strong', '', 'Quy trình'));
    const stepDefs = [
      { id: 'my_proposals', label: 'Chờ duyệt' },
      { id: 'pending_transfer', label: 'Chờ chuyển' },
      { id: 'waiting_reconcile', label: 'Chờ đối soát' },
      { id: 'paid', label: 'Đã chi' }
    ];
    stepDefs.forEach((st, idx) => {
      if (idx > 0) steps.appendChild(el(doc, 'span', '', '\u203a'));
      steps.appendChild(el(doc, 'span', `ops-ph65-step${activeTab === st.id ? ' is-active' : ''}`, st.label));
    });
    proc.append(steps, el(doc, 'span', '', 'Đã chi khi sao kê khớp'));
    root.appendChild(proc);
  }

  function renderVoucherTableTab(tabId) {
    const visible = getBucketItems(tabId);
    const totalAmt = visible.reduce((sum, r) => sum + (Number(r.amountVnd) || 0), 0);
    const metricLabel = tabId === 'pending_transfer'
      ? 'Tổng chờ chuyển'
      : (tabId === 'waiting_reconcile' ? 'Tổng chờ đối soát' : 'Tổng đã chi');

    // Summary + Filters bar (E01)
    const sumBar = el(doc, 'div', 'ops-ph65-summary-bar');
    const metrics = el(doc, 'div', 'ops-ph65-metrics');
    const mAmt = el(doc, 'div', 'ops-ph65-metric');
    mAmt.append(
      el(doc, 'span', 'ops-ph65-metric-lbl', metricLabel),
      el(doc, 'strong', 'ops-ph65-metric-val', formatVndComma(totalAmt))
    );
    const mCnt = el(doc, 'div', 'ops-ph65-metric');
    mCnt.append(
      el(doc, 'span', 'ops-ph65-metric-lbl', 'Số phiếu'),
      el(doc, 'strong', 'ops-ph65-metric-val', `${visible.length} phiếu`)
    );
    metrics.append(mAmt, mCnt);

    const filters = el(doc, 'div', 'ops-ph65-filters');
    const searchInp = doc.createElement('input');
    searchInp.type = 'search';
    searchInp.className = 'ops-ph65-input';
    searchInp.placeholder = 'Tìm mã PC, mã đơn, người nhận...';
    searchInp.value = searchQ;
    searchInp.setAttribute('data-payment-search', 'true');
    searchInp.addEventListener('input', () => {
      searchQ = searchInp.value;
      render();
    });

    const srcSel = doc.createElement('select');
    srcSel.className = 'ops-ph65-select';
    srcSel.setAttribute('data-payment-source-filter', 'true');
    for (const o of PAYMENT_SOURCE_OPTIONS) {
      const opt = doc.createElement('option');
      opt.value = o.value;
      opt.textContent = o.label;
      if (o.value === sourceFilter) opt.selected = true;
      srcSel.appendChild(opt);
    }
    srcSel.addEventListener('change', () => {
      sourceFilter = srcSel.value;
      render();
    });

    const dueSel = doc.createElement('select');
    dueSel.className = 'ops-ph65-select';
    dueSel.setAttribute('data-payment-due-filter', 'true');
    for (const o of PAYMENT_DUE_FILTER_OPTIONS) {
      const opt = doc.createElement('option');
      opt.value = o.value;
      opt.textContent = o.label;
      if (o.value === dueFilter) opt.selected = true;
      dueSel.appendChild(opt);
    }
    dueSel.addEventListener('change', () => {
      dueFilter = dueSel.value;
      render();
    });

    const filterBtn = el(doc, 'button', 'ops-ph65-btn ops-ph65-btn-sm', 'Bộ lọc');
    filterBtn.type = 'button';
    filterBtn.setAttribute('data-action', 'apply-payment-filter');
    filterBtn.addEventListener('click', () => loadHubData());

    filters.append(searchInp, srcSel, dueSel, filterBtn);
    sumBar.append(metrics, filters);
    root.appendChild(sumBar);

    // Table card (E01)
    const tableCard = el(doc, 'section', 'ops-ph65-table-card');
    const wrap = el(doc, 'div', 'ops-ph65-table-wrap');
    const table = el(doc, 'table', 'ops-ph65-table');
    table.setAttribute('data-payment-workflow-list', tabId);

    const thead = doc.createElement('thead');
    const hr = doc.createElement('tr');
    [
      { label: 'Mã phiếu / Đề nghị', num: false },
      { label: 'Người nhận / Nội dung chi', num: false },
      { label: 'Nguồn chi', num: false },
      { label: 'Hạn thanh toán', num: false },
      { label: 'Số tiền (VND)', num: true },
      { label: 'Trạng thái', num: false },
      { label: 'Thao tác', num: false }
    ].forEach((h) => {
      hr.appendChild(el(doc, 'th', h.num ? 'is-num' : '', h.label));
    });
    thead.appendChild(hr);
    table.appendChild(thead);

    const tbody = doc.createElement('tbody');
    if (!visible.length) {
      const tr = doc.createElement('tr');
      const td = el(doc, 'td', 'ops-ph65-empty', loading ? 'Đang tải danh sách phiếu chi...' : 'Chưa có phiếu chi nào trong mục này.');
      td.colSpan = 7;
      tr.appendChild(td);
      tbody.appendChild(tr);
    } else {
      const todayIso = getTodayIsoVn();
      visible.forEach((row, idx) => {
        const tr = doc.createElement('tr');
        tr.setAttribute('data-payment-voucher-row', row.voucherNo || row.proposalNo);

        // Col 1: PC code + Copy PC button + DNC subcode
        const tdCode = doc.createElement('td');
        const codeCell = el(doc, 'div', 'ops-ph65-code-cell');
        const codeTop = el(doc, 'div', 'ops-ph65-code-top');
        codeTop.appendChild(el(doc, 'strong', 'ops-ph65-code-strong', row.voucherNo || row.proposalNo));
        if (row.voucherNo) {
          const copyBtn = el(doc, 'button', 'ops-ph65-copy-btn');
          copyBtn.type = 'button';
          copyBtn.setAttribute('aria-label', `Sao chép mã ${row.voucherNo}`);
          copyBtn.setAttribute('data-action', 'copy-pc-code');
          copyBtn.setAttribute('data-copy-pc', row.voucherNo);
          copyBtn.appendChild(createPayIconSvg(doc, copiedPcKey === row.voucherNo ? 'check' : 'copy'));
          copyBtn.addEventListener('click', async () => {
            await copyTextSafe(row.voucherNo, doc);
            copiedPcKey = row.voucherNo;
            toast(`Đã sao chép mã ${row.voucherNo}`, 'success');
            render();
          });
          codeTop.appendChild(copyBtn);
        }
        codeCell.appendChild(codeTop);
        if (row.proposalNo) {
          codeCell.appendChild(el(doc, 'span', 'ops-ph65-code-sub', row.proposalNo));
        }
        tdCode.appendChild(codeCell);
        tr.appendChild(tdCode);

        // Col 2: Người nhận / Nội dung chi
        const tdPayee = doc.createElement('td');
        const subParts = [];
        if (row.kind === 'outside_order' && !row.orderCode) subParts.push('Chi nội bộ');
        if (row.content && row.content !== '—') subParts.push(row.content);
        if (row.orderCode) subParts.push(row.orderCode);
        tdPayee.append(
          el(doc, 'div', 'ops-ph65-code-strong', row.supplierName),
          el(doc, 'div', 'ops-ph65-code-sub', subParts.join(' \u00b7 ') || '—')
        );
        tr.appendChild(tdPayee);

        // Col 3: Nguồn chi
        tr.appendChild(el(doc, 'td', '', formatSourceLabel(row.fundAccountGroup)));

        // Col 4: Hạn thanh toán
        const isUrgentDue = Boolean(row.dueDate && row.dueDate <= todayIso);
        tr.appendChild(el(doc, 'td', isUrgentDue ? 'ops-ph65-due-warn' : '', formatDateVi(row.dueDate)));

        // Col 5: Số tiền (VND)
        tr.appendChild(el(doc, 'td', 'is-num ops-ph65-code-strong', formatVndPlain(row.amountVnd)));

        // Col 6: Trạng thái (+ tracking-only badge if uncSent === true)
        const tdSt = doc.createElement('td');
        const stCls = tabId === 'paid' ? 'is-mint' : (tabId === 'waiting_reconcile' ? 'is-blue' : 'is-amber');
        const stLbl = tabId === 'paid' ? 'Đã chi' : (tabId === 'waiting_reconcile' ? 'Chờ đối soát' : 'Chờ chuyển');
        tdSt.appendChild(el(doc, 'span', `ops-ph65-badge ${stCls}`, stLbl));
        if (row.uncSent && tabId !== 'paid') {
          const uncTag = el(doc, 'div', 'ops-ph65-code-sub', 'Đã gửi UNC (theo dõi)');
          uncTag.setAttribute('data-unc-sent-badge', 'true');
          tdSt.appendChild(uncTag);
        }
        tr.appendChild(tdSt);

        // Col 7: Thao tác — ONLY "Xem phiếu" (NO "Gửi UNC" / "Đánh dấu đã chuyển" buttons!)
        const tdAct = doc.createElement('td');
        const viewBtn = el(
          doc,
          'button',
          `ops-ph65-btn ops-ph65-btn-sm${idx === 0 && tabId === 'pending_transfer' ? ' is-primary' : ''}`,
          'Xem phiếu'
        );
        viewBtn.type = 'button';
        viewBtn.setAttribute('data-action', 'view-pc-detail');
        viewBtn.setAttribute('data-pc-code', row.voucherNo || row.proposalNo);
        viewBtn.addEventListener('click', () => openPcModal(row));
        tdAct.appendChild(viewBtn);
        tr.appendChild(tdAct);

        tbody.appendChild(tr);
      });
    }
    table.appendChild(tbody);
    wrap.appendChild(table);
    tableCard.appendChild(wrap);

    const foot = el(doc, 'div', 'ops-ph65-table-foot');
    foot.append(
      el(doc, 'strong', '', `${visible.length} phiếu ${tabId === 'pending_transfer' ? 'chờ chuyển' : (tabId === 'waiting_reconcile' ? 'chờ đối soát' : 'đã chi')}`),
      el(doc, 'span', '', visible.length ? `Hiển thị 1–${visible.length} / ${visible.length}` : 'Hiển thị 0 / 0')
    );
    tableCard.appendChild(foot);
    root.appendChild(tableCard);
  }

  function renderMyProposalsTab() {
    const counts = {
      pending_approval: myProposals.filter((p) => p.status === 'pending_approval').length,
      draft: myProposals.filter((p) => p.status === 'draft').length,
      approved: myProposals.filter((p) => p.status === 'approved_pending_transfer' || p.status === 'waiting_reconcile' || p.status === 'paid' || Boolean(p.voucherNo)).length,
      returned: myProposals.filter((p) => p.status === 'returned').length
    };

    const head = el(doc, 'div', 'ops-ph65-top-row');
    head.appendChild(el(doc, 'h2', 'ops-ph65-title', 'Đề nghị của tôi'));
    root.appendChild(head);

    const subRow = el(doc, 'div', 'ops-ph65-subfilters');
    [
      { id: 'pending_approval', label: `Chờ duyệt${counts.pending_approval ? ` ${counts.pending_approval}` : ''}` },
      { id: 'draft', label: `Nháp${counts.draft ? ` ${counts.draft}` : ''}` },
      { id: 'approved', label: `Đã duyệt${counts.approved ? ` ${counts.approved}` : ''}` },
      { id: 'returned', label: `Bị trả lại${counts.returned ? ` ${counts.returned}` : ''}` }
    ].forEach((sf) => {
      const btn = el(doc, 'button', `ops-ph65-subfilter${mySubFilter === sf.id ? ' is-active' : ''}`, sf.label);
      btn.type = 'button';
      btn.setAttribute('data-my-subfilter', sf.id);
      btn.addEventListener('click', () => {
        mySubFilter = sf.id;
        render();
      });
      subRow.appendChild(btn);
    });
    root.appendChild(subRow);

    const q = searchQ.trim().toLowerCase();
    const list = myProposals.filter((p) => {
      if (mySubFilter === 'pending_approval' && p.status !== 'pending_approval') return false;
      if (mySubFilter === 'draft' && p.status !== 'draft') return false;
      if (mySubFilter === 'returned' && p.status !== 'returned') return false;
      if (mySubFilter === 'approved' && !(p.status === 'approved_pending_transfer' || p.status === 'waiting_reconcile' || p.status === 'paid' || Boolean(p.voucherNo))) return false;
      if (q) {
        const hay = `${p.proposalNo} ${p.voucherNo} ${p.supplierName} ${p.content} ${p.orderCode}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!list.length) {
      const emptyCard = el(doc, 'div', 'ops-ph65-table-card ops-ph65-empty', loading ? 'Đang tải đề nghị của tôi...' : 'Chưa có đề nghị nào trong nhóm này.');
      root.appendChild(emptyCard);
      return;
    }

    const cards = el(doc, 'div', 'ops-ph65-cards');
    cards.setAttribute('data-my-proposals-list', mySubFilter);
    for (const p of list) {
      const card = el(doc, 'article', 'ops-ph65-prop-card');
      card.setAttribute('data-my-proposal-card', p.proposalNo || p.id);

      const top = el(doc, 'div', 'ops-ph65-prop-top');
      top.appendChild(el(doc, 'strong', 'ops-ph65-code-strong', p.proposalNo || p.voucherNo));
      const badgeCls = p.status === 'returned' ? 'is-danger' : (p.voucherNo ? 'is-mint' : 'is-amber');
      const badgeTxt = p.status === 'returned'
        ? 'Bị trả lại'
        : (p.status === 'draft' ? 'Nháp' : (p.voucherNo ? `Đã duyệt · ${p.voucherNo}` : 'Chờ duyệt'));
      top.appendChild(el(doc, 'span', `ops-ph65-badge ${badgeCls}`, badgeTxt));
      card.appendChild(top);

      const mid = el(doc, 'div', 'ops-ph65-prop-mid');
      const leftInfo = el(doc, 'div', '');
      leftInfo.append(
        el(doc, 'div', 'ops-ph65-code-strong', p.kind === 'order' ? `Chi đơn hàng${p.orderCode ? ` · ${p.orderCode}` : ''}` : 'Chi nội bộ'),
        el(doc, 'div', 'ops-ph65-code-sub', p.supplierName || p.content)
      );
      mid.append(leftInfo, el(doc, 'strong', 'ops-ph65-prop-amt', formatVndComma(p.amountVnd)));
      card.appendChild(mid);

      if (p.status === 'returned' && p.returnReason) {
        card.appendChild(el(doc, 'div', 'ops-ph65-badge is-danger', `Lý do: ${p.returnReason}`));
      }

      const meta = el(doc, 'div', 'ops-ph65-top-row');
      const srcCol = el(doc, 'div', '');
      srcCol.append(
        el(doc, 'div', 'ops-ph65-code-sub', 'Nguồn chi'),
        el(doc, 'strong', '', formatSourceLabel(p.fundAccountGroup))
      );
      const dtCol = el(doc, 'div', '');
      dtCol.append(
        el(doc, 'div', 'ops-ph65-code-sub', 'Ngày gửi'),
        el(doc, 'strong', '', formatShortDateTimeVi(p.createdAt))
      );
      meta.append(srcCol, dtCol);
      card.appendChild(meta);

      const viewBtn = el(doc, 'button', 'ops-ph65-btn ops-ph65-btn-sm', p.voucherNo ? `Xem phiếu ${p.voucherNo}` : 'Xem đề nghị');
      viewBtn.type = 'button';
      viewBtn.setAttribute('data-action', 'view-my-proposal');
      viewBtn.addEventListener('click', () => {
        if (p.voucherNo) {
          openPcModal(p);
        } else if (canActorApproveDisbursementUi(actor)) {
          openDisbursementApprovalModal(ctx, p, { onResolved: () => loadHubData() });
        } else {
          openDisbursementApprovalModal(ctx, p, {});
        }
      });
      card.appendChild(viewBtn);

      cards.appendChild(card);
    }
    root.appendChild(cards);
  }

  render();
  await loadHubData();

  return () => {
    destroyed = true;
    if (win && typeof win.removeEventListener === 'function') {
      win.removeEventListener('tt-ops-disbursement-updated', onExternalUpdate);
    }
    host.innerHTML = '';
  };
}

export const renderOpsPaymentHubView = mountOpsPaymentHubView;
