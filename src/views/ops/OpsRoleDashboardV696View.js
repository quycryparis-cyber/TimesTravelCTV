/**
 * Times Travel CTV v6.9.6 — 5-Role Dashboard Sidecar (src/views/ops/OpsRoleDashboardV696View.js)
 * Implements T23-M01 + [1.1] + [1.2] + T23-M11.12:
 * - 5 dedicated role-gated dashboards matching approved mockups (img_01-img_10):
 *     1. Founder / Manager (`founder`, `manager`)
 *     2. Tax Accountant NV006 (`accountant_tax`) — strictly 4 VAT shortcuts, 0 NET/Profit/Commission/DirectorDebt
 *     3. General Accountant NV005 (`accountant_general`) — 8 shortcuts, Finance/Debt/Period-end/Closing
 *     4. Payment Accountant NV007 (`accountant_payment`) — 8 shortcuts, Payable/Cashflow/Funds, 0 Profit/Commission/DirectorDebt
 *     5. Sales (`sales`) — 8 shortcuts, KPI progress, departure calendar, 4 personal rank cards (0 peer leak)
 * - Palette: #F4F5F6 surface, #243147 navy text, #B85E38 copper, #257C62 emerald, #C23B3B red,
 *   #FFFFFF cards radius 14px border #E5E9EF, mobile money font 16.5px tabular-nums nowrap (iPhone 390/430px safe)
 * - 100% inline SVG icons & grouped bar chart (0 Unicode Emoji, 0 External CDN)
 */
import { mountDateRangePicker } from '../../utils/DateRangePicker.js';
import {
  openOutsideVoucherModal,
  canActorCreateOutsideVoucherUi,
  openDisbursementApprovalModal,
  canActorApproveDisbursementUi
} from './OpsOutsideVoucherModal.js';
export { openDisbursementApprovalModal };
import {
  OPS_TAX_CSS_CLASSES,
  isTaxAccountantActorUi
} from '../../utils/OpsVatShared.js';

const STYLE_ID = 'ops-role-dashboard-v696-style';

export const V696_DASHBOARD_ROLES = Object.freeze({
  FOUNDER: 'founder',
  MANAGER: 'manager',
  ACCOUNTANT_TAX: 'accountant_tax',
  ACCOUNTANT_GENERAL: 'accountant_general',
  ACCOUNTANT_PAYMENT: 'accountant_payment',
  SALES: 'sales'
});

const VALID_ROLE_SET = new Set(Object.values(V696_DASHBOARD_ROLES));

export const V696_CANONICAL_BRANCHES = Object.freeze([
  { code: 'HQ', label: 'Trụ sở' },
  { code: 'VPHN', label: 'Hà Nội' },
  { code: 'VPĐN', label: 'Đà Nẵng' },
  { code: 'VPPT', label: 'Phú Thọ' },
  { code: 'ONLINE', label: 'Online' }
]);

const BRANCH_FILTER_OPTIONS = Object.freeze([
  { value: '', label: 'Tất cả chi nhánh' },
  { value: 'HQ', label: 'Trụ sở' },
  { value: 'VPHN', label: 'Hà Nội' },
  { value: 'VPĐN', label: 'Đà Nẵng' },
  { value: 'VPPT', label: 'Phú Thọ' },
  { value: 'ONLINE', label: 'Online' }
]);

const FUND_SOURCE_OPTIONS = Object.freeze([
  { value: '', label: 'Tất cả nguồn tiền' },
  { value: 'COMPANY_BANK', label: 'TK Công ty' },
  { value: 'PL_ACCOUNT', label: 'TK PL' },
  { value: 'NTS_ACCOUNT', label: 'TK NTS' },
  { value: 'OTHER_SOURCE', label: 'Nguồn khác' },
  { value: 'SUPPLIER_FUND_OFFSET', label: 'Quỹ NCC (Bù trừ)' }
]);

const PERIOD_OPTIONS = Object.freeze([
  { value: 'this_month', label: 'Tháng này' },
  { value: 'last_month', label: 'Tháng trước' },
  { value: 'this_year', label: 'Năm nay' },
  { value: 'custom', label: 'Chọn kỳ' }
]);

const WEEKDAY_HEADERS = Object.freeze(['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']);

const V696_SCOPED_CSS = `
.ops-r696-page {
  background: #F4F5F6;
  color: #243147;
  min-height: 100%;
  padding: 10px 10px 22px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-family: var(--ops-font-sans, 'Be Vietnam Pro', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif);
  box-sizing: border-box;
}
.ops-r696-page *, .ops-r696-page *::before, .ops-r696-page *::after {
  box-sizing: border-box;
}
@media (min-width: 768px) {
  .ops-r696-page {
    padding: 12px 16px 26px;
    max-width: 1360px;
    margin: 0 auto;
    width: 100%;
  }
}
/* v6.11.65 (Hạng mục 11 D03/D04): Founder Pending Disbursement Approval Row */
.ops-r696-pending-bar {
  background: #FFFFFF;
  border: 1px solid #E5E9EF;
  border-radius: 14px;
  padding: 10px 14px;
  display: flex;
  align-items: center;
  gap: 14px;
  position: relative;
}
.ops-r696-pending-bar::before {
  content: '';
  position: absolute;
  left: 10px;
  top: 10px;
  bottom: 10px;
  width: 3px;
  border-radius: 3px;
  background: #9B4C2B;
}
.ops-r696-pending-lead {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-left: 10px;
  flex-shrink: 0;
  min-width: 134px;
}
.ops-r696-pending-lead-top {
  display: flex;
  align-items: center;
  gap: 7px;
}
.ops-r696-pending-title {
  font-size: 14px;
  font-weight: 800;
  color: #16302B;
}
.ops-r696-pending-cnt {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 22px;
  height: 22px;
  padding: 0 7px;
  border-radius: 999px;
  background: #FCEADF;
  color: #9B4C2B;
  font-size: 12px;
  font-weight: 800;
}
.ops-r696-pending-sub {
  font-size: 12px;
  color: #6B788A;
  font-weight: 500;
}
.ops-r696-pending-items {
  display: flex;
  align-items: center;
  gap: 12px;
  flex: 1;
  min-width: 0;
  overflow-x: auto;
}
.ops-r696-pending-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-left: 14px;
  border-left: 1px solid #EDF1F4;
  flex: 1;
  min-width: 240px;
}
.ops-r696-pending-item-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.ops-r696-pending-item-code {
  font-size: 13.5px;
  font-weight: 800;
  color: #16302B;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ops-r696-pending-item-desc {
  font-size: 12px;
  color: #6B788A;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ops-r696-pending-item-right {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}
.ops-r696-pending-item-amt {
  font-size: 14px;
  font-weight: 800;
  color: #143D33;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.ops-r696-pending-approve-btn {
  border: 1px solid #CBE4D7;
  background: #E7F3EC;
  color: #14483A;
  border-radius: 9px;
  padding: 6px 12px;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
  font-family: inherit;
}
.ops-r696-pending-approve-btn:hover {
  background: #14483A;
  border-color: #14483A;
  color: #FFFFFF;
}
.ops-r696-pending-all-btn {
  border: 0;
  background: transparent;
  color: #9B4C2B;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
  padding: 4px 2px;
  flex-shrink: 0;
  font-family: inherit;
}
@media (max-width: 767px) {
  .ops-r696-pending-bar {
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
    padding: 12px 12px 12px 16px;
  }
  .ops-r696-pending-lead {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    padding-left: 6px;
    min-width: 0;
  }
  .ops-r696-pending-sub {
    display: none;
  }
  .ops-r696-pending-items {
    flex-direction: column;
    align-items: stretch;
    gap: 0;
    overflow: visible;
  }
  .ops-r696-pending-item {
    padding: 9px 0 9px 6px;
    border-left: 0;
    border-top: 1px solid #EDF1F4;
    min-width: 0;
  }
  .ops-r696-pending-item:first-child {
    border-top: 0;
    padding-top: 2px;
  }
  .ops-r696-pending-all-desktop {
    display: none;
  }
}
@media (min-width: 768px) {
  .ops-r696-pending-all-mobile {
    display: none;
  }
}
.ops-r696-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}
.ops-r696-title {
  margin: 0;
  font-size: 26px;
  line-height: 1.18;
  font-weight: 800;
  color: #243147;
  letter-spacing: -0.02em;
}
.ops-r696-subtitle {
  margin: 3px 0 0;
  font-size: 14px;
  font-weight: 600;
  color: #6B788A;
}
.ops-r696-header-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.ops-r696-updated {
  font-size: 11.5px;
  font-weight: 600;
  color: #7B8797;
  white-space: nowrap;
}
.ops-r696-guide-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 6px 11px;
  border-radius: 10px;
  border: 1px solid #E5E9EF;
  background: #FFFFFF;
  color: #243147;
  font-size: 12.5px;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
}
.ops-r696-guide-btn:hover {
  border-color: #B85E38;
  color: #B85E38;
}
.ops-r696-card {
  background: #FFFFFF;
  border: 1px solid #E5E9EF;
  border-radius: 14px;
  padding: 12px;
}
.ops-r696-shortcuts {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px 6px;
  padding: 14px 8px;
}
.ops-r696-shortcut-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 7px;
  border: 0;
  background: transparent;
  padding: 2px;
  cursor: pointer;
  color: #243147;
  min-width: 0;
}
.ops-r696-shortcut-btn:active {
  transform: scale(0.97);
}
.ops-r696-shortcut-icon {
  width: 44px;
  height: 44px;
  border-radius: 999px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.ops-r696-shortcut-icon.is-purple { background: #EFEAFA; color: #6C4EC6; }
.ops-r696-shortcut-icon.is-blue { background: #EAF1FC; color: #3A66B8; }
.ops-r696-shortcut-icon.is-copper { background: #FCEEE6; color: #B85E38; }
.ops-r696-shortcut-icon.is-green { background: #E8F6F0; color: #257C62; }
.ops-r696-shortcut-icon.is-red { background: #FDECEC; color: #C23B3B; }
.ops-r696-shortcut-lbl {
  font-size: 12px;
  line-height: 1.25;
  font-weight: 700;
  color: #243147;
  text-align: center;
  word-break: break-word;
}
.ops-r696-filters {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 9px;
}
@media (min-width: 768px) {
  .ops-r696-filters.is-4 {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
.ops-r696-select {
  width: 100%;
  min-width: 0;
  height: 40px;
  padding: 0 28px 0 12px;
  border-radius: 12px;
  border: 1px solid #E5E9EF;
  background-color: #FFFFFF;
  color: #243147;
  font-size: 13.5px;
  font-weight: 700;
  font-family: inherit;
  cursor: pointer;
  appearance: none;
  background-image: linear-gradient(45deg, transparent 50%, #6B788A 50%), linear-gradient(135deg, #6B788A 50%, transparent 50%);
  background-position: calc(100% - 16px) 17px, calc(100% - 11px) 17px;
  background-size: 5px 5px, 5px 5px;
  background-repeat: no-repeat;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ops-r696-select:disabled {
  background-color: #F8F9FB;
  color: #556275;
  cursor: default;
}
.ops-r696-custom-range {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  background: #FFFFFF;
  border: 1px solid #E5E9EF;
  border-radius: 12px;
  padding: 8px 10px;
}
.ops-r696-custom-apply {
  padding: 7px 14px;
  border-radius: 10px;
  border: 0;
  background: #B85E38;
  color: #FFFFFF;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
}
.ops-r696-section {
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.ops-r696-sec-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.ops-r696-sec-title {
  margin: 0;
  font-size: 17.5px;
  line-height: 1.25;
  font-weight: 800;
  color: #243147;
  letter-spacing: -0.015em;
}
.ops-r696-sec-action {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 0;
  background: transparent;
  padding: 2px 0;
  color: #B85E38;
  font-size: 13.5px;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
}
.ops-r696-sec-action:disabled {
  opacity: 0.55;
  cursor: default;
}
.ops-r696-sec-action.is-loading svg {
  animation: opsR696Spin 0.8s linear infinite;
}
@keyframes opsR696Spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
.ops-r696-sec-select {
  border: 0;
  background: transparent;
  color: #B85E38;
  font-size: 13.5px;
  font-weight: 700;
  font-family: inherit;
  cursor: pointer;
  padding: 2px 4px;
}
.ops-r696-kpi-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 9px;
}
@media (min-width: 900px) {
  .ops-r696-kpi-grid.is-cols-6 {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .ops-r696-kpi-grid.is-cols-4 {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
.ops-r696-kpi-card {
  background: #FFFFFF;
  border: 1px solid #E5E9EF;
  border-radius: 14px;
  padding: 12px 11px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  text-align: left;
  min-width: 0;
  cursor: pointer;
  transition: border-color 0.15s ease;
}
.ops-r696-kpi-card:hover {
  border-color: #CBD5E1;
}
.ops-r696-kpi-card.is-static {
  cursor: default;
}
.ops-r696-kpi-lbl {
  font-size: 12.5px;
  line-height: 1.25;
  font-weight: 600;
  color: #6B788A;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ops-r696-kpi-val {
  font-size: 16.5px;
  line-height: 1.2;
  font-weight: 800;
  color: #243147;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  letter-spacing: -0.02em;
  overflow: hidden;
  text-overflow: ellipsis;
}
@media (min-width: 768px) {
  .ops-r696-kpi-val {
    font-size: 18px;
  }
}
.ops-r696-kpi-val.is-copper { color: #B85E38; }
.ops-r696-kpi-val.is-green { color: #257C62; }
.ops-r696-kpi-val.is-red { color: #C23B3B; }
.ops-r696-kpi-val.is-muted { color: #6B788A; font-size: 15px; }
.ops-r696-kpi-sub {
  font-size: 12px;
  font-weight: 600;
  color: #6B788A;
  line-height: 1.2;
}
.ops-r696-warn-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 10px 12px;
  border-radius: 12px;
  background: #FEF7E6;
  border: 1px solid #F3DFB4;
  color: #855213;
  font-size: 13px;
  font-weight: 700;
  text-align: left;
  cursor: pointer;
}
.ops-r696-warn-bar.is-static {
  cursor: default;
}
.ops-r696-list-card {
  background: #FFFFFF;
  border: 1px solid #E5E9EF;
  border-radius: 14px;
  overflow: hidden;
}
.ops-r696-list-row {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 14px;
  border: 0;
  border-bottom: 1px solid #EEF1F5;
  background: #FFFFFF;
  color: #243147;
  text-align: left;
  cursor: pointer;
  font-family: inherit;
}
.ops-r696-list-row:last-child {
  border-bottom: 0;
}
.ops-r696-list-row:hover {
  background: #FAFBFC;
}
.ops-r696-list-row.is-static {
  cursor: default;
}
.ops-r696-row-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  flex: 1 1 auto;
}
.ops-r696-row-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.ops-r696-row-title {
  font-size: 14px;
  font-weight: 700;
  color: #243147;
  line-height: 1.3;
  word-break: break-word;
}
.ops-r696-row-title.is-regular {
  font-weight: 500;
}
.ops-r696-row-sub {
  font-size: 12px;
  font-weight: 500;
  color: #6B788A;
  line-height: 1.25;
}
.ops-r696-row-val {
  font-size: 15px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  flex-shrink: 0;
}
.ops-r696-row-val.is-green { color: #257C62; }
.ops-r696-row-val.is-copper { color: #B85E38; }
.ops-r696-row-val.is-red { color: #C23B3B; }
.ops-r696-count-pill {
  min-width: 34px;
  height: 26px;
  padding: 0 9px;
  border-radius: 8px;
  background: #FCEEE6;
  color: #B85E38;
  font-size: 13px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.ops-r696-count-plain {
  font-size: 14.5px;
  font-weight: 800;
  color: #B85E38;
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}
.ops-r696-rank-badge {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  background: #FCEEE6;
  color: #B85E38;
  font-size: 13.5px;
  font-weight: 800;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.ops-r696-progress-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}
.ops-r696-progress-track {
  width: 100%;
  height: 8px;
  border-radius: 999px;
  background: #E8ECEF;
  overflow: hidden;
}
.ops-r696-progress-fill {
  height: 100%;
  border-radius: 999px;
  background: #257C62;
  transition: width 0.25s ease;
}
.ops-r696-chart-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}
.ops-r696-chart-title {
  font-size: 14.5px;
  font-weight: 800;
  color: #243147;
}
.ops-r696-chart-pill-sel {
  border: 0;
  border-radius: 10px;
  background: #FCEEE6;
  color: #B85E38;
  padding: 5px 10px;
  font-size: 12.5px;
  font-weight: 800;
  font-family: inherit;
  cursor: pointer;
}
.ops-r696-chart-legend {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 16px;
  margin-bottom: 10px;
}
.ops-r696-legend-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
  color: #6B788A;
}
.ops-r696-legend-dot {
  width: 9px;
  height: 9px;
  border-radius: 3px;
  display: inline-block;
}
.ops-r696-chart-scroll {
  width: 100%;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
}
.ops-r696-chart-svg {
  display: block;
  width: 100%;
  height: auto;
}
.ops-r696-chart-note {
  margin: 8px 0 0;
  font-size: 12px;
  color: #6B788A;
}
.ops-r696-cal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}
.ops-r696-cal-month {
  font-size: 15px;
  font-weight: 800;
  color: #243147;
}
.ops-r696-cal-nav {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.ops-r696-cal-nav-btn {
  border: 0;
  background: transparent;
  color: #B85E38;
  font-size: 13.5px;
  font-weight: 800;
  padding: 3px 6px;
  cursor: pointer;
  border-radius: 8px;
}
.ops-r696-cal-nav-btn:hover {
  background: #FCEEE6;
}
.ops-r696-cal-weekdays {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 4px;
  margin-bottom: 6px;
}
.ops-r696-cal-wday {
  text-align: center;
  font-size: 11.5px;
  font-weight: 700;
  color: #6B788A;
}
.ops-r696-cal-grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 5px;
}
.ops-r696-cal-cell {
  min-height: 46px;
  padding: 4px 2px;
  border-radius: 10px;
  border: 1px solid #EEF1F5;
  background: #FAFBFB;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  cursor: pointer;
  font-family: inherit;
}
.ops-r696-cal-cell.is-out {
  opacity: 0.42;
  cursor: default;
}
.ops-r696-cal-cell.is-today {
  background: #FDF1EA;
  border-color: #B85E38;
}
.ops-r696-cal-day {
  font-size: 12.5px;
  font-weight: 800;
  color: #243147;
  line-height: 1.1;
}
.ops-r696-cal-cnt {
  font-size: 10px;
  font-weight: 700;
  color: #B85E38;
  line-height: 1.1;
  white-space: nowrap;
}
.ops-r696-fund-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.ops-r696-fund-chip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 10px 12px;
  border-radius: 11px;
  border: 1px solid #E5E9EF;
  background: #FAFBFB;
  color: #243147;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  font-family: inherit;
}
.ops-r696-fund-chip:hover {
  border-color: #B85E38;
}
.ops-r696-fund-arrow {
  color: #B85E38;
  font-weight: 800;
}
.ops-r696-empty {
  padding: 14px;
  font-size: 13px;
  color: #6B788A;
  text-align: center;
}
.ops-r696-alert-err {
  background: #FEF2F2;
  border: 1px solid #FECACA;
  color: #B91C1C;
  border-radius: 12px;
  padding: 12px 14px;
  font-size: 13px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.ops-r696-outside-voucher-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 11px 14px;
  border-radius: 14px;
  background: #FFFFFF;
  border: 1px solid #E5E9EF;
}
.ops-r696-ov-bar-title {
  font-size: 13px;
  font-weight: 800;
  color: #243147;
}
.ops-r696-ov-bar-btns {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.ops-r696-ov-btn {
  border-radius: 10px;
  padding: 8px 13px;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  font-family: inherit;
  border: 1px solid transparent;
  white-space: nowrap;
}
.ops-r696-ov-btn.is-pt {
  background: #257C62;
  color: #FFFFFF;
}
.ops-r696-ov-btn.is-pc {
  background: #B85E38;
  color: #FFFFFF;
}
.${OPS_TAX_CSS_CLASSES.dashWrap} {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.${OPS_TAX_CSS_CLASSES.dashHeader} {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.${OPS_TAX_CSS_CLASSES.dashReportBtn} {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 8px 14px;
  border-radius: 10px;
  border: 1px solid #17483E;
  background: #17483E;
  color: #FFFFFF;
  font-size: 13px;
  font-weight: 700;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
}
.${OPS_TAX_CSS_CLASSES.dashReportBtn}:hover {
  background: #123830;
}
.${OPS_TAX_CSS_CLASSES.dashReportBtn}:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
.ops-tax-report-btn-desktop {
  display: none;
}
.ops-tax-report-mobile-block {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  background: #F4F8F5;
  border: 1px solid #CFE3D9;
  border-radius: 14px;
  padding: 13px 14px;
}
@media (min-width: 768px) {
  .ops-tax-report-btn-desktop {
    display: inline-flex;
  }
  .ops-tax-report-mobile-block {
    display: none;
  }
}
.ops-tax-report-inline-panel {
  background: #FFFFFF;
  border: 1px solid #CFE3D9;
  border-radius: 14px;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.ops-tax-report-inline-panel[hidden] {
  display: none !important;
}
.ops-tax-report-inline-controls {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  align-items: center;
}
@media (min-width: 768px) {
  .ops-tax-report-inline-controls {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
.${OPS_TAX_CSS_CLASSES.dashKpiGrid} {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
@media (min-width: 768px) {
  .${OPS_TAX_CSS_CLASSES.dashKpiGrid} {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
.${OPS_TAX_CSS_CLASSES.dashKpiCard} {
  background: #FFFFFF;
  border: 1px solid #E5E9EF;
  border-radius: 14px;
  padding: 14px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  text-align: left;
  cursor: pointer;
  font-family: inherit;
  transition: border-color 0.15s ease, background 0.15s ease;
}
.${OPS_TAX_CSS_CLASSES.dashKpiCard}:hover {
  border-color: #17483E;
  background: #F4F8F5;
}
.ops-tax-kpi-num {
  font-size: 22px;
  line-height: 1.15;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  color: #17483E;
}
.ops-tax-kpi-num.is-red { color: #C23B3B; }
.ops-tax-kpi-num.is-copper { color: #B85E38; }
.ops-tax-kpi-num.is-green { color: #257C62; }
.${OPS_TAX_CSS_CLASSES.dashPriorityTable},
.${OPS_TAX_CSS_CLASSES.dashReconcileCard} {
  background: #FFFFFF;
  border: 1px solid #E5E9EF;
  border-radius: 14px;
  overflow: hidden;
}
.ops-tax-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  white-space: nowrap;
}
.ops-tax-pill.is-overdue { background: #FEE2E2; color: #B91C1C; }
.ops-tax-pill.is-today { background: #FEF3C7; color: #92400E; }
.ops-tax-pill.is-updated { background: #E8F3EE; color: #17483E; }
.ops-tax-pill.is-neutral { background: #F1F5F9; color: #475569; }
.ops-tax-reconcile-summary {
  display: grid;
  grid-template-columns: repeat(1, minmax(0, 1fr));
  gap: 8px;
  padding: 12px;
  background: #F4F8F5;
  border-bottom: 1px solid #E5E9EF;
}
@media (min-width: 768px) {
  .ops-tax-reconcile-summary {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
.ops-tax-reconcile-stat {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 11px;
  border-radius: 10px;
  border: 1px solid #DDE7E2;
  background: #FFFFFF;
  color: #243147;
  font-size: 12.5px;
  font-weight: 700;
  cursor: pointer;
  font-family: inherit;
  text-align: left;
}
.ops-tax-reconcile-stat:hover {
  border-color: #17483E;
}
.ops-tax-view-order-btn {
  padding: 5px 10px;
  border-radius: 8px;
  border: 1px solid #17483E;
  background: #F4F8F5;
}
/* v6.11.70 Tax Accountant Overview (THUE-desktop.png & THUE-mobile.png) */
.ops-tax70-wrap {
  display: flex;
  flex-direction: column;
  gap: 14px;
  width: 100%;
  min-width: 0;
}
.ops-tax70-desk-bar {
  display: none;
}
.ops-tax70-mob-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  border: 1px solid #C5DDD0;
  background: #E3F1EA;
  color: #113B2B;
  border-radius: 12px;
  padding: 9px 14px;
  font-size: 15px;
  font-weight: 800;
  cursor: pointer;
  font-family: inherit;
  text-align: left;
}
.ops-tax70-mob-right {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.ops-tax70-env-pill {
  display: inline-flex;
  align-items: center;
  padding: 3px 11px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.04em;
  background: #CDE5D8;
  color: #134636;
}
.ops-tax70-env-pill.is-pilot {
  background: #FEF3C7;
  color: #92400E;
}
.ops-tax70-row1 {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.ops-tax70-actions {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.ops-tax70-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 40px;
  padding: 8px 10px;
  border-radius: 12px;
  border: 1px solid #D6DFDC;
  background: #FFFFFF;
  color: #132A22;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-family: inherit;
}
.ops-tax70-btn:hover:not(:disabled) {
  border-color: #134636;
  color: #134636;
  background: #F4FAF7;
}
.ops-tax70-btn.is-primary {
  background: #134636;
  border-color: #134636;
  color: #FFFFFF;
}
.ops-tax70-btn.is-primary:hover:not(:disabled) {
  background: #0E372A;
  color: #FFFFFF;
}
.ops-tax70-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
.ops-tax70-tasks-pill {
  background: #142031;
  color: #FFFFFF;
  border-radius: 14px;
  padding: 13px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  flex: 1 1 auto;
}
.ops-tax70-tasks-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.ops-tax70-tasks-txt {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.ops-tax70-tasks-kicker {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.05em;
  color: #9FB0C7;
  text-transform: uppercase;
}
.ops-tax70-tasks-title {
  font-size: 18px;
  font-weight: 800;
  color: #FFFFFF;
  line-height: 1.2;
}
.ops-tax70-tasks-cta {
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.11);
  color: #FFFFFF;
  border-radius: 10px;
  padding: 8px 14px;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
  font-family: inherit;
}
.ops-tax70-tasks-list {
  display: grid;
  grid-template-columns: 1fr;
  gap: 6px;
  border-top: 1px solid rgba(255, 255, 255, 0.14);
  padding-top: 10px;
}
.ops-tax70-task-item {
  width: 100%;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.06);
  color: #FFFFFF;
  border-radius: 10px;
  padding: 9px 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  text-align: left;
  font-size: 13px;
  cursor: pointer;
  font-family: inherit;
}
.ops-tax70-task-item:hover {
  background: rgba(255, 255, 255, 0.14);
}
.ops-tax70-kicker {
  font-size: 12px;
  font-weight: 800;
  letter-spacing: 0.04em;
  color: #5A6B66;
  text-transform: uppercase;
  margin: 0;
}
.ops-tax70-cards {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.ops-tax70-card {
  width: 100%;
  border: 1px solid #DCE5E0;
  background: #FFFFFF;
  border-radius: 14px;
  padding: 13px 14px;
  display: flex;
  flex-direction: column;
  gap: 9px;
  text-align: left;
  cursor: pointer;
  font-family: inherit;
}
.ops-tax70-card:hover {
  border-color: #134636;
  box-shadow: 0 4px 12px rgba(19, 70, 54, 0.08);
}
.ops-tax70-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.ops-tax70-card-left {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
}
.ops-tax70-icon {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: #E5F2EB;
  color: #134636;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 15px;
  font-weight: 800;
  flex-shrink: 0;
}
.ops-tax70-card-title {
  font-size: 14.5px;
  font-weight: 800;
  color: #13221C;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ops-tax70-card-sub {
  font-size: 12.5px;
  color: #6B788A;
  font-weight: 500;
}
.ops-tax70-rep-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.ops-tax70-rep-title {
  margin: 0;
  font-size: 14px;
  font-weight: 800;
  color: #134636;
  text-transform: uppercase;
  letter-spacing: 0.02em;
}
.ops-tax70-rep-ctrls {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.ops-tax70-month-sel {
  height: 36px;
  padding: 0 28px 0 12px;
  border-radius: 10px;
  border: 1px solid #D6DFDC;
  background-color: #FFFFFF;
  color: #132A22;
  font-size: 13px;
  font-weight: 700;
  font-family: inherit;
  cursor: pointer;
  appearance: none;
  background-image: linear-gradient(45deg, transparent 50%, #4B5B56 50%), linear-gradient(135deg, #4B5B56 50%, transparent 50%);
  background-position: calc(100% - 14px) 15px, calc(100% - 9px) 15px;
  background-size: 5px 5px, 5px 5px;
  background-repeat: no-repeat;
}
.ops-tax70-scope-pill {
  display: none;
  align-items: center;
  height: 36px;
  padding: 0 14px;
  border-radius: 10px;
  border: 1px solid #D6DFDC;
  background: #FFFFFF;
  color: #132A22;
  font-size: 13px;
  font-weight: 700;
}
.ops-tax70-mob-scope {
  font-size: 13px;
  color: #5C6B66;
  margin-top: -6px;
}
.ops-tax70-table-card {
  display: none;
  background: #FFFFFF;
  border: 1px solid #DCE5E0;
  border-radius: 14px;
  padding: 14px 16px;
}
.ops-tax70-table {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  font-variant-numeric: tabular-nums;
}
.ops-tax70-table thead th {
  background: #E5F1EA;
  color: #134636;
  font-size: 13px;
  font-weight: 800;
  padding: 10px 14px;
  text-align: left;
}
.ops-tax70-table thead th:first-child { border-radius: 8px 0 0 8px; }
.ops-tax70-table thead th:last-child { border-radius: 0 8px 8px 0; }
.ops-tax70-table thead th.is-right,
.ops-tax70-table tbody td.is-right { text-align: right; }
.ops-tax70-table tbody td {
  padding: 12px 14px;
  border-bottom: 1px solid #EDF2EE;
  font-size: 14px;
  color: #111827;
}
.ops-tax70-table tbody tr:last-child td { border-bottom: 0; }
.ops-tax70-detail-btn {
  border: 0;
  background: transparent;
  color: #9F1239;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  font-family: inherit;
}
.ops-tax70-detail-btn:hover { text-decoration: underline; }
.ops-tax70-mob-list {
  display: flex;
  flex-direction: column;
  background: #FFFFFF;
  border: 1px solid #DCE5E0;
  border-radius: 14px;
  overflow: hidden;
}
.ops-tax70-mob-row {
  width: 100%;
  border: 0;
  border-bottom: 1px solid #EDF2EE;
  background: #FFFFFF;
  padding: 13px 15px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  text-align: left;
  cursor: pointer;
  font-family: inherit;
}
.ops-tax70-mob-row:last-child { border-bottom: 0; }
.ops-tax70-mob-lbl {
  font-size: 15px;
  font-weight: 800;
  color: #13221C;
}
.ops-tax70-mob-val {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  font-size: 16px;
  font-weight: 800;
  color: #134636;
  font-variant-numeric: tabular-nums;
}
@media (min-width: 1024px) {
  .ops-tax70-desk-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    background: #FFFFFF;
    border: 1px solid #DDE5E0;
    border-radius: 14px;
    padding: 9px 16px;
  }
  .ops-tax70-desk-title {
    font-size: 16px;
    font-weight: 800;
    color: #134636;
  }
  .ops-tax70-mob-bar,
  .ops-tax70-mob-scope,
  .ops-tax70-mob-list {
    display: none;
  }
  .ops-tax70-row1 {
    flex-direction: row;
    align-items: stretch;
  }
  .ops-tax70-actions {
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
  }
  .ops-tax70-btn {
    min-height: 44px;
    padding: 8px 18px;
    font-size: 13.5px;
  }
  .ops-tax70-tasks-pill {
    padding: 7px 14px 7px 18px;
    border-radius: 12px;
    min-height: 44px;
    justify-content: center;
  }
  .ops-tax70-tasks-txt {
    flex-direction: row;
    align-items: baseline;
    gap: 16px;
  }
  .ops-tax70-tasks-title { font-size: 15px; }
  .ops-tax70-tasks-cta { padding: 6px 14px; font-size: 12.5px; }
  .ops-tax70-cards { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
  .ops-tax70-scope-pill { display: inline-flex; }
  .ops-tax70-table-card { display: block; }
}
  color: #17483E;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  font-family: inherit;
}
`;

function ensureStyles(doc) {
  if (!doc || !doc.head) return;
  if (doc.getElementById(STYLE_ID)) return;
  const st = doc.createElement('style');
  st.id = STYLE_ID;
  st.textContent = V696_SCOPED_CSS;
  doc.head.appendChild(st);
}

function el(doc, tag, className = '', text = '') {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null && text !== '') node.textContent = String(text);
  return node;
}

function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function formatVnd(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}đ`;
}

function formatAxisCompact(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || Math.abs(n) < 1) return '0';
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) {
    const b = Math.round((abs / 1_000_000_000) * 10) / 10;
    return `${sign}${String(b).replace('.', ',')} tỷ`;
  }
  if (abs >= 1_000_000) {
    const m = Math.round(abs / 1_000_000);
    return `${sign}${m} tr`;
  }
  if (abs >= 1_000) {
    return `${sign}${Math.round(abs / 1_000)}k`;
  }
  return `${sign}${Math.round(abs)}`;
}

function formatVnTime(ms) {
  const ts = Number.isFinite(Number(ms)) ? Number(ms) : Date.now();
  const vn = new Date(ts + 7 * 3600_000);
  return `${String(vn.getUTCHours()).padStart(2, '0')}:${String(vn.getUTCMinutes()).padStart(2, '0')}`;
}

function getVnTodayInfo() {
  const vn = new Date(Date.now() + 7 * 3600_000);
  const y = vn.getUTCFullYear();
  const m = vn.getUTCMonth() + 1;
  const d = vn.getUTCDate();
  return {
    year: y,
    month: m,
    day: d,
    ym: `${y}-${String(m).padStart(2, '0')}`,
    iso: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  };
}

function shiftYm(ymStr, deltaMonths) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ymStr || ''));
  const base = getVnTodayInfo();
  let y = m ? Number(m[1]) : base.year;
  let mo = m ? Number(m[2]) : base.month;
  mo += deltaMonths;
  while (mo <= 0) {
    mo += 12;
    y -= 1;
  }
  while (mo > 12) {
    mo -= 12;
    y += 1;
  }
  return `${y}-${String(mo).padStart(2, '0')}`;
}

function normalizeBranchCode(raw) {
  const code = String(raw || '').trim();
  if (!code) return '';
  const folded = code
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/Đ/g, 'D')
    .replace(/[^A-Z0-9]/g, '');
  if (folded === 'HQ' || folded === 'HO' || folded === 'TRUSO' || folded === 'HEADOFFICE') return 'HQ';
  if (folded === 'VPHN' || folded === 'HANOI' || folded === 'HN') return 'VPHN';
  if (folded === 'VPDN' || folded === 'DANANG' || folded === 'DN') return 'VPĐN';
  if (folded === 'VPPT' || folded === 'PHUTHO' || folded === 'PT') return 'VPPT';
  if (folded === 'ONLINE' || folded === 'OL') return 'ONLINE';
  return code;
}

function formatBranchShortLabel(rawCode, rawLabel = '') {
  const norm = normalizeBranchCode(rawCode);
  const found = V696_CANONICAL_BRANCHES.find((b) => b.code === norm);
  if (found) return found.label;
  const lbl = String(rawLabel || '').trim();
  if (lbl) return lbl.replace(/^VP\s+/i, '');
  return String(rawCode || '').trim();
}

export function resolveV696DashboardRoleKey(actor = {}, serverRoleKey = '') {
  const a = actor && typeof actor === 'object' ? actor : {};
  const persona = String(a.pilotPersonaActive || '').trim().toLowerCase();
  if (persona === 'accountant_tax') return V696_DASHBOARD_ROLES.ACCOUNTANT_TAX;
  if (persona === 'accountant_payment') return V696_DASHBOARD_ROLES.ACCOUNTANT_PAYMENT;
  if (persona === 'accountant' || persona === 'accountant_general') return V696_DASHBOARD_ROLES.ACCOUNTANT_GENERAL;
  if (persona === 'sales') return V696_DASHBOARD_ROLES.SALES;
  if (persona === 'manager') return V696_DASHBOARD_ROLES.MANAGER;
  if (persona === 'founder' || persona === 'ceo') return V696_DASHBOARD_ROLES.FOUNDER;

  const role = String(a.staffRole || a.role || a.opsRole || '').trim().toLowerCase();
  const staffId = String(a.staffId || '').trim().toUpperCase();
  const email = String(a.email || '').trim().toLowerCase();
  const perms = a.permissions && typeof a.permissions === 'object' ? a.permissions : {};

  // Item 8 (v6.11.68): ADOS (ados@timestravel.vn) ALWAYS gets SALES dashboard (never ACCOUNTANT_PAYMENT)
  if (!persona && email === 'ados@timestravel.vn') {
    return V696_DASHBOARD_ROLES.SALES;
  }

  // Item 6 (v6.11.68): AGM (agm.timestravel@gmail.com / role=agm) ALWAYS gets ACCOUNTANT_PAYMENT dashboard directly
  if (!persona && (email === 'agm.timestravel@gmail.com' || role === 'agm')) {
    return V696_DASHBOARD_ROLES.ACCOUNTANT_PAYMENT;
  }

  const explicitSub = String(a.accountingSubrole || '').trim().toLowerCase();
  if (explicitSub === 'accountant_tax') return V696_DASHBOARD_ROLES.ACCOUNTANT_TAX;
  if (explicitSub === 'accountant_payment') return V696_DASHBOARD_ROLES.ACCOUNTANT_PAYMENT;
  if (explicitSub === 'accountant_general') return V696_DASHBOARD_ROLES.ACCOUNTANT_GENERAL;

  // T29-M02: Verified CEO Phạm Quang Huy (NV002) renders exact Founder dashboard layout
  if (
    a.isCeo === true
    || staffId === 'NV002'
    || email === 'ceo@timestravel.vn'
    || String(a.dashboardMode || '').trim().toLowerCase() === 'founder'
  ) {
    return V696_DASHBOARD_ROLES.FOUNDER;
  }

  if (
    a.isSuperAdmin === true
    || a.isFounderViewer === true
    || a.isFounder === true
    || ['super_admin', 'superadmin', 'founder', 'director', 'ceo'].includes(role)
  ) {
    const srv = String(serverRoleKey || '').trim().toLowerCase();
    if (VALID_ROLE_SET.has(srv)) return srv;
    return V696_DASHBOARD_ROLES.FOUNDER;
  }
  if (isTaxAccountantActorUi(a)) {
    return V696_DASHBOARD_ROLES.ACCOUNTANT_TAX;
  }
  if (
    a.isPaymentAccountant === true
    || role === 'accountant_payment'
    || role === 'ops_payment_only'
    || role === 'payment_accountant'
    || role === 'agm'
    || perms.ops_payment_only === true
    || perms.col_BL === true
    || perms.payment_only === true
  ) {
    return V696_DASHBOARD_ROLES.ACCOUNTANT_PAYMENT;
  }
  if (
    a.isGeneralAccountant === true
    || a.isStrictAccountant === true
    || a.isAccountant === true
    || ['accountant', 'ops_accountant', 'accountant_general', 'internal_accountant', 'ke_toan', 'ketoan', 'finance'].includes(role)
  ) {
    return V696_DASHBOARD_ROLES.ACCOUNTANT_GENERAL;
  }
  if (a.isManager === true || ['manager', 'ops_manager', 'admin'].includes(role)) {
    return V696_DASHBOARD_ROLES.MANAGER;
  }
  const srv = String(serverRoleKey || '').trim().toLowerCase();
  if (VALID_ROLE_SET.has(srv) && srv === V696_DASHBOARD_ROLES.SALES) return V696_DASHBOARD_ROLES.SALES;
  return V696_DASHBOARD_ROLES.SALES;
}

function createIconSvg(doc, name, size = 20) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.9');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const add = (tag, attrs) => {
    const node = doc.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    svg.appendChild(node);
  };

  switch (name) {
    case 'users':
      add('path', { d: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2' });
      add('circle', { cx: 9, cy: 7, r: 3.5 });
      add('path', { d: 'M22 21v-2a4 4 0 0 0-3-3.87' });
      add('path', { d: 'M16 3.13a3.5 3.5 0 0 1 0 6.74' });
      break;
    case 'card':
      add('rect', { x: 2.5, y: 5.5, width: 19, height: 13, rx: 2.5 });
      add('path', { d: 'M2.5 10h19' });
      add('path', { d: 'M6.5 14.5h4' });
      break;
    case 'bars':
      add('path', { d: 'M4 20h16' });
      add('path', { d: 'M7 16v-5' });
      add('path', { d: 'M12 16V7' });
      add('path', { d: 'M17 16v-8' });
      break;
    case 'home':
      add('path', { d: 'M3 10.5L12 3l9 7.5' });
      add('path', { d: 'M5.5 9.5V20h13V9.5' });
      add('path', { d: 'M9.5 20v-5.5h5V20' });
      break;
    case 'doc':
      add('path', { d: 'M6 3.5h8.5L19 8v12.5H6z' });
      add('path', { d: 'M9.5 11.5h5' });
      add('path', { d: 'M9.5 15.5h5' });
      break;
    case 'clock':
      add('circle', { cx: 12, cy: 12, r: 8.5 });
      add('path', { d: 'M12 7.5v5l3 2' });
      break;
    case 'calendar':
      add('rect', { x: 3.5, y: 5, width: 17, height: 15.5, rx: 2.5 });
      add('path', { d: 'M8 3v4M16 3v4M3.5 10h17' });
      break;
    case 'plus':
      add('path', { d: 'M12 5v14M5 12h14' });
      break;
    case 'refresh':
      add('path', { d: 'M20 12a8 8 0 1 1-2.34-5.66L20 8.5M20 4v4.5h-4.5' });
      break;
    case 'warn':
      add('circle', { cx: 12, cy: 12, r: 9 });
      add('path', { d: 'M12 8v5' });
      add('circle', { cx: 12, cy: 16.5, r: 0.7, fill: 'currentColor' });
      break;
    case 'guide':
      add('circle', { cx: 12, cy: 12, r: 9 });
      add('path', { d: 'M9.6 9.5a2.5 2.5 0 0 1 4.8.8c0 1.7-2.4 2.1-2.4 3.4' });
      add('circle', { cx: 12, cy: 17, r: 0.7, fill: 'currentColor' });
      break;
    default:
      add('circle', { cx: 12, cy: 12, r: 8 });
      break;
  }
  return svg;
}

export function normalizeCalendarDaysMap(calendarObj = {}, fallbackYm = '') {
  const ym = /^\d{4}-\d{2}$/.test(String(calendarObj?.ym || ''))
    ? String(calendarObj.ym)
    : (/^\d{4}-\d{2}$/.test(String(fallbackYm || '')) ? String(fallbackYm) : getVnTodayInfo().ym);
  const map = {};
  const raw = calendarObj?.days;
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const cnt = Math.max(0, Math.round(num(item.count ?? item.ordersCount ?? item.total, 0)));
      if (item.date && /^\d{4}-\d{2}-\d{2}$/.test(String(item.date))) {
        map[String(item.date)] = cnt;
      } else if (item.iso && /^\d{4}-\d{2}-\d{2}$/.test(String(item.iso))) {
        map[String(item.iso)] = cnt;
      } else if (Number.isFinite(Number(item.day))) {
        const iso = `${ym}-${String(Math.round(Number(item.day))).padStart(2, '0')}`;
        map[iso] = cnt;
      }
    }
  } else if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw)) {
      const cnt = typeof v === 'object' && v !== null
        ? Math.max(0, Math.round(num(v.count ?? v.ordersCount ?? v.total, 0)))
        : Math.max(0, Math.round(num(v, 0)));
      if (/^\d{4}-\d{2}-\d{2}$/.test(k)) {
        map[k] = cnt;
      } else if (/^\d{1,2}$/.test(k)) {
        map[`${ym}-${String(Number(k)).padStart(2, '0')}`] = cnt;
      }
    }
  }
  return { ym, map };
}

export function buildMonthCalendarGrid(ymStr) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ymStr || ''));
  const today = getVnTodayInfo();
  const year = m ? Number(m[1]) : today.year;
  const month = m ? Number(m[2]) : today.month;
  const firstDayUtc = new Date(Date.UTC(year, month - 1, 1));
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const prevMonthDays = new Date(Date.UTC(year, month - 1, 0)).getUTCDate();
  // Monday=0 .. Sunday=6
  const startOffset = (firstDayUtc.getUTCDay() + 6) % 7;

  const cells = [];
  for (let i = startOffset - 1; i >= 0; i -= 1) {
    cells.push({ day: prevMonthDays - i, inMonth: false, iso: '' });
  }
  for (let d = 1; d <= daysInMonth; d += 1) {
    const iso = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    cells.push({ day: d, inMonth: true, iso, isToday: iso === today.iso });
  }
  let nextDay = 1;
  while (cells.length % 7 !== 0) {
    cells.push({ day: nextDay, inMonth: false, iso: '' });
    nextDay += 1;
  }
  return { year, month, ym: `${year}-${String(month).padStart(2, '0')}`, cells };
}

export function renderFounderTrendSvgChart(doc, rawSeries = [], { onMonthClick = null } = {}) {
  const ns = 'http://www.w3.org/2000/svg';
  const byMonth = new Map();
  if (Array.isArray(rawSeries)) {
    for (let i = 0; i < rawSeries.length; i += 1) {
      const pt = rawSeries[i] || {};
      const mNum = Number(pt.month || (i + 1));
      if (mNum >= 1 && mNum <= 12) {
        byMonth.set(mNum, {
          month: mNum,
          label: String(pt.label || `T${mNum}`),
          revenue: num(pt.revenue ?? pt.revenueVnd, 0),
          cost: num(pt.cost ?? pt.costVnd, 0),
          profit: num(pt.profit ?? pt.profitVnd, 0)
        });
      }
    }
  }
  const items = [];
  for (let m = 1; m <= 12; m += 1) {
    items.push(byMonth.get(m) || { month: m, label: `T${m}`, revenue: 0, cost: 0, profit: 0 });
  }

  let maxVal = 0;
  let minVal = 0;
  for (const pt of items) {
    for (const v of [pt.revenue, pt.cost, pt.profit]) {
      if (v > maxVal) maxVal = v;
      if (v < minVal) minVal = v;
    }
  }

  const svgW = 580;
  const svgH = 205;
  const padL = 48;
  const padR = 10;
  const padT = 14;
  const padB = 28;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const posMax = maxVal > 0 ? maxVal * 1.12 : 1_500_000_000;
  const negMax = minVal < 0 ? Math.abs(minVal) * 1.25 : 0;
  const totalSpan = Math.max(1, posMax + negMax);
  const zeroY = Math.round((padT + (posMax / totalSpan) * plotH) * 100) / 100;

  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'ops-r696-chart-svg');
  svg.setAttribute('data-v696-trend-svg', '1');
  svg.setAttribute('viewBox', `0 0 ${svgW} ${svgH}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Biểu đồ xu hướng kinh doanh 12 tháng T1 đến T12');

  const ticks = [
    { val: posMax, y: padT },
    { val: (posMax * 2) / 3, y: padT + ((posMax / 3) / totalSpan) * plotH },
    { val: posMax / 3, y: padT + (((posMax * 2) / 3) / totalSpan) * plotH },
    { val: 0, y: zeroY }
  ];
  for (const tk of ticks) {
    const line = doc.createElementNS(ns, 'line');
    line.setAttribute('x1', String(padL));
    line.setAttribute('x2', String(svgW - padR));
    line.setAttribute('y1', String(Math.round(tk.y * 100) / 100));
    line.setAttribute('y2', String(Math.round(tk.y * 100) / 100));
    line.setAttribute('stroke', tk.val === 0 ? '#D8DFE8' : '#EEF1F5');
    line.setAttribute('stroke-width', '1');
    if (tk.val === 0) line.setAttribute('data-zero-axis', '1');
    svg.appendChild(line);

    const lbl = doc.createElementNS(ns, 'text');
    lbl.setAttribute('x', String(padL - 6));
    lbl.setAttribute('y', String(Math.round(tk.y * 100) / 100 + 3.5));
    lbl.setAttribute('text-anchor', 'end');
    lbl.setAttribute('font-size', '10.5');
    lbl.setAttribute('fill', '#6B788A');
    lbl.textContent = formatAxisCompact(tk.val);
    svg.appendChild(lbl);
  }

  const groupW = plotW / 12;
  const barW = 7;
  const barGap = 3;
  const tripleW = barW * 3 + barGap * 2;
  const seriesColors = [
    { key: 'revenue', label: 'Doanh thu', color: '#B85E38' },
    { key: 'cost', label: 'Chi phí', color: '#3B4B63' },
    { key: 'profit', label: 'Lợi nhuận', color: '#257C62', negColor: '#C23B3B' }
  ];

  for (let i = 0; i < items.length; i += 1) {
    const pt = items[i];
    const centerX = padL + i * groupW + groupW / 2;
    const startX = centerX - tripleW / 2;

    const grp = doc.createElementNS(ns, 'g');
    grp.setAttribute('data-trend-month', pt.label);
    if (typeof onMonthClick === 'function') {
      grp.style.cursor = 'pointer';
      grp.addEventListener('click', () => onMonthClick(pt));
    }

    seriesColors.forEach((s, sIdx) => {
      const val = num(pt[s.key], 0);
      const isNeg = val < 0;
      const rawH = (Math.abs(val) / totalSpan) * plotH;
      const barH = val === 0 ? 1 : Math.max(3, Math.round(rawH * 100) / 100);
      const barX = Math.round((startX + sIdx * (barW + barGap)) * 100) / 100;
      const barY = isNeg ? zeroY : Math.round((zeroY - barH) * 100) / 100;

      const rect = doc.createElementNS(ns, 'rect');
      rect.setAttribute('x', String(barX));
      rect.setAttribute('y', String(barY));
      rect.setAttribute('width', String(barW));
      rect.setAttribute('height', String(barH));
      rect.setAttribute('rx', '3');
      rect.setAttribute('fill', isNeg ? (s.negColor || '#C23B3B') : s.color);
      rect.setAttribute('data-trend-metric', s.key);
      rect.setAttribute('data-negative-bar', isNeg ? '1' : '0');
      const title = doc.createElementNS(ns, 'title');
      title.textContent = `${pt.label} · ${s.label}: ${formatVnd(val)}`;
      rect.appendChild(title);
      grp.appendChild(rect);
    });

    const xLbl = doc.createElementNS(ns, 'text');
    xLbl.setAttribute('x', String(Math.round(centerX * 100) / 100));
    xLbl.setAttribute('y', String(svgH - 8));
    xLbl.setAttribute('text-anchor', 'middle');
    xLbl.setAttribute('font-size', '10.5');
    xLbl.setAttribute('font-weight', '600');
    xLbl.setAttribute('fill', '#6B788A');
    xLbl.textContent = pt.label;
    grp.appendChild(xLbl);

    svg.appendChild(grp);
  }

  return svg;
}

function buildFallbackPayloadFromLegacy(roleKey, smartData, dashData) {
  const sd = smartData && typeof smartData === 'object' ? smartData : {};
  const wd = dashData && typeof dashData === 'object' ? dashData : {};
  const sum = sd.summary || sd.coreMetrics || {};
  const f4 = wd.finance4Groups || {};
  const g1 = f4.group1OnOrders || {};
  const g2 = f4.group2CashAndDebt || {};
  const g3 = f4.group3OperatingExpenses || {};
  const myM = wd.myMetrics || {};
  const ym = String(sd.ym || wd.ym || getVnTodayInfo().ym);

  if (roleKey === V696_DASHBOARD_ROLES.ACCOUNTANT_TAX) {
    return {
      ok: true,
      roleKey,
      ym,
      invoiceOverview: {
        pendingVatRequests: 0,
        issuedInvoices: 0,
        missingSupplierInvoices: 0,
        receivedSupplierInvoices: 0,
        missingVatInfoOrders: 0,
        pendingDocChecks: 0,
        outputCoverageNumerator: 0,
        outputCoverageDenominator: 0
      },
      actionQueue: { missingCustomerInfo: 0, reconcileSupplierInvoices: 0 }
    };
  }
  if (roleKey === V696_DASHBOARD_ROLES.ACCOUNTANT_PAYMENT) {
    return {
      ok: true,
      roleKey,
      ym,
      supplierPayments: {
        remainingPayable: num(sd.businessDebt?.supplierPayableVnd ?? g2.remainingPayable, 0),
        remainingCount: 0,
        dueTodayAmount: 0,
        dueTodayCount: 0,
        overdueAmount: 0,
        overdueCount: 0,
        dueNext7DaysAmount: 0,
        dueNext7DaysCount: 0,
        laterOrNoDueCount: 0
      },
      paymentPriorities: [],
      actualCashflow: {
        confirmedReceived: num(sum.actualReceivedVnd ?? g2.actualReceived, 0),
        confirmedPaid: num(sum.actualPaidVnd ?? g2.actualPaid, 0),
        pendingReconcileCash: 0,
        pendingDisbursementCount: 0
      },
      fundSources: { companyBank: 0, plBank: 0, ntsBank: 0, otherBank: 0 },
      actionQueue: { paymentRequests: 0, unreconciledUnc: num(sum.unreconciledCount, 0), missingDueDate: 0 },
      supplierFunds: {
        prepaidBalance: num(sum.supplierFundBalanceVnd ?? sd.supplierFundSummary?.totalBalanceVnd, 0),
        activeVouchersCount: num(sum.supplierVoucherAvailableCount ?? sd.supplierFundSummary?.availableVoucherCount, 0),
        incompleteAllocationsCount: 0
      }
    };
  }
  if (roleKey === V696_DASHBOARD_ROLES.ACCOUNTANT_GENERAL) {
    const realized = num(sum.profitVnd ?? wd.heroOrderProfit?.value, 0);
    const opex = num(sum.opexVnd ?? g3.totalOpex, 0);
    return {
      ok: true,
      roleKey,
      ym,
      financialOverview: {
        totalReceivable: num(sum.revenueVnd ?? g1.totalReceivable, 0),
        confirmedReceived: num(sum.actualReceivedVnd ?? g2.actualReceived, 0),
        remainingReceivable: num(sum.remainingReceivableVnd ?? g2.remainingReceivable, 0),
        remainingPayable: num(sd.businessDebt?.supplierPayableVnd ?? g2.remainingPayable, 0),
        projectedProfit: realized,
        realizedProfit: realized
      },
      costAndProfit: {
        operatingExpense: opex,
        realizedProfitAfterOpEx: realized - opex,
        missingNetOrdersCount: 0,
        unallocatedCount: 0
      },
      debts: {
        customerReceivable: num(sd.businessDebt?.customerReceivableVnd ?? g2.remainingReceivable, 0),
        supplierPayable: num(sd.businessDebt?.supplierPayableVnd ?? g2.remainingPayable, 0),
        staffAdvance: num(sd.businessDebt?.staffAdvanceVnd, 0),
        hasDirectorDebtBook: true
      },
      periodEndTasks: {
        pendingReconcileReceipts: num(sum.unreconciledCount, 0),
        unallocatedItems: 0,
        missingNetOrders: 0,
        pendingCommissionApproval: 0,
        unclassifiedExpenses: 0
      },
      cancelledOrdersSummary: sd.cancelledOrdersSummary || wd.cancelledOrdersSummary || null
    };
  }
  if (roleKey === V696_DASHBOARD_ROLES.SALES) {
    const rev = num(sum.revenueVnd ?? myM.totalReceivable, 0);
    const rec = num(sum.actualReceivedVnd ?? myM.actualReceived, 0);
    const prof = num(sum.profitVnd ?? myM.orderProfit, 0);
    const target = sum.kpiTargetVnd ?? myM.myKpiTargetVnd ?? null;
    const pct = target && Number(target) > 0 ? Math.round((prof / Number(target)) * 100) : null;
    return {
      ok: true,
      roleKey,
      ym,
      selfResults: {
        revenue: rev,
        received: rec,
        remainingReceivable: num(sum.remainingReceivableVnd ?? myM.remainingReceivable, Math.max(0, rev - rec)),
        ordersCount: num(myM.orderCount, 0),
        projectedProfit: prof,
        realizedProfit: prof
      },
      kpiProgress: {
        pct,
        targetVnd: target ? num(target, 0) : null,
        actualVnd: prof,
        achieved: Boolean(pct !== null && pct >= 100)
      },
      actionQueue: {
        unclaimedCtvRequests: 0,
        pendingCodeOrders: num(sd.salesTodo?.todoCounts?.waitingCodeCount ?? wd.todoCounts?.waitingCodeCount, 0),
        missingNetOrders: 0
      },
      departureCalendar: { ym, days: {} },
      myRanks: {
        branchRevenueRank: wd.myBranchRank?.myRank || null,
        companyRevenueRank: null,
        branchProfitRank: null,
        companyProfitRank: null,
        basis: 'actual_fully_collected'
      },
      myTopCustomers: [],
      cancelledOrdersSummary: sd.cancelledOrdersSummary || wd.cancelledOrdersSummary || null
    };
  }
  // Founder / Manager fallback
  const rev = num(sum.revenueVnd ?? g1.totalReceivable, 0);
  const net = num(sum.costVnd ?? g1.totalPayable, 0);
  const prof = num(sum.profitVnd ?? wd.heroOrderProfit?.value, 0);
  const opex = num(sum.opexVnd ?? g3.totalOpex, 0);
  return {
    ok: true,
    roleKey,
    ym,
    financialSummary: {
      totalReceivable: rev,
      actualReceived: num(sum.actualReceivedVnd ?? g2.actualReceived, 0),
      remainingReceivable: num(sum.remainingReceivableVnd ?? g2.remainingReceivable, 0),
      totalNet: net,
      actualPaid: num(sum.actualPaidVnd ?? g2.actualPaid, 0),
      remainingPayable: num(sd.businessDebt?.supplierPayableVnd ?? g2.remainingPayable, 0),
      missingNetOrdersCount: 0
    },
    profitSummary: {
      projectedProfit: prof,
      realizedProfit: prof,
      operatingExpense: opex,
      realizedProfitAfterOpEx: prof - opex
    },
    monthlyTrend: [],
    branchNetProfits: Array.isArray(sd.branchProfitBreakdown || wd.branchProfitBreakdown)
      ? (sd.branchProfitBreakdown || wd.branchProfitBreakdown).map((b) => ({
        branchCode: b.branchCode,
        label: b.branchLabel,
        netProfit: num(b.orderProfit, 0)
      }))
      : [],
    actionQueue: {
      overdueCtvRequests: 0,
      pendingReconcileReceipts: num(sum.unreconciledCount, 0),
      missingNetOrders: 0
    },
    serviceCalendar: { ym, days: {} },
    topSales: Array.isArray(sd.topStaff || wd.topStaff) ? (sd.topStaff || wd.topStaff) : [],
    topLoyalCustomers: Array.isArray(sd.topCustomers || wd.topCustomers) ? (sd.topCustomers || wd.topCustomers) : [],
    cancelledOrdersSummary: sd.cancelledOrdersSummary || wd.cancelledOrdersSummary || null
  };
}

function buildCancelledSummaryCard(doc, summary, { showPaid = true } = {}) {
  if (!summary || typeof summary !== 'object') return null;
  const cancelledCount = Math.max(0, num(summary.cancelledCount ?? summary.fullCancelledCount ?? summary.count, 0));
  const partialCount = Math.max(0, num(summary.partiallyCancelledCount ?? summary.partialCancelledCount, 0));
  if (cancelledCount <= 0 && partialCount <= 0) return null;
  const card = el(doc, 'section', 'ops-r696-card');
  card.setAttribute('data-cancelled-orders-summary', 'true');
  card.style.borderLeft = '3px solid #C23B3B';

  const head = el(doc, 'div', 'ops-r696-sec-head');
  head.appendChild(el(doc, 'strong', 'ops-r696-row-title', 'Đơn hủy & Khoản chờ hoàn (Theo dõi riêng)'));
  const badgeText = partialCount > 0
    ? `${cancelledCount} đã hủy · ${partialCount} hủy một phần`
    : `${cancelledCount} đơn đã hủy`;
  head.appendChild(el(doc, 'span', 'ops-r696-count-pill', badgeText));
  card.appendChild(head);

  const sub = el(
    doc,
    'p',
    'ops-r696-chart-note',
    'Các đơn đã hủy đã được loại trừ khỏi Doanh thu, NET và Lợi nhuận.'
  );
  sub.setAttribute('data-cancelled-exclusion-note', 'true');
  card.appendChild(sub);

  const metrics = [
    ['Phí hủy NCC', formatVnd(num(summary.cancelFeeSupplierVnd ?? summary.totalCancelFeeSupplierVnd, 0)), 'cancelFeeSupplierVnd'],
    ['Phí hủy thu khách', formatVnd(num(summary.cancelFeeCustomerVnd ?? summary.totalCancelFeeCustomerVnd, 0)), 'cancelFeeCustomerVnd'],
    ['Khoản chờ hoàn khách', formatVnd(num(summary.customerRefundRequired ?? summary.totalCustomerRefundRequired, 0)), 'customerRefundRequired']
  ];
  if (showPaid && num(summary.actualPaid ?? summary.totalActualPaid, 0) > 0) {
    metrics.push(['Thực chi lịch sử (đơn hủy)', formatVnd(num(summary.actualPaid ?? summary.totalActualPaid, 0)), 'actualPaid']);
  }
  const grid = el(doc, 'div', 'ops-r696-kpi-grid');
  grid.style.marginTop = '8px';
  for (const [label, val, key] of metrics) {
    const cell = el(doc, 'div', 'ops-r696-kpi-card is-static');
    cell.setAttribute('data-cancelled-metric', key);
    cell.append(el(doc, 'span', 'ops-r696-kpi-lbl', label), el(doc, 'strong', 'ops-r696-kpi-val', val));
    grid.appendChild(cell);
  }
  card.appendChild(grid);
  return card;
}

export async function renderOpsRoleDashboardV696View(hostEl, ctx = {}, params = {}) {
  const doc = ctx.doc || hostEl?.ownerDocument || document;
  const actor = ctx.actor || {};
  ensureStyles(doc);

  const initialRoleKey = resolveV696DashboardRoleKey(actor, params.roleKey || '');
  const canViewAllBranches = Boolean(
    actor.canViewAllBranches === true
    || actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || initialRoleKey === V696_DASHBOARD_ROLES.FOUNDER
    || initialRoleKey === V696_DASHBOARD_ROLES.ACCOUNTANT_TAX
    || initialRoleKey === V696_DASHBOARD_ROLES.ACCOUNTANT_GENERAL
    || initialRoleKey === V696_DASHBOARD_ROLES.ACCOUNTANT_PAYMENT
  );
  const todayInfo = getVnTodayInfo();

  const defaultDateMode = initialRoleKey === V696_DASHBOARD_ROLES.ACCOUNTANT_TAX
    ? 'invoice_period'
    : (initialRoleKey === V696_DASHBOARD_ROLES.ACCOUNTANT_PAYMENT ? 'payment_due' : 'booked_date');

  const initialPeriod = String(params.period || 'this_month');
  const initialSubPeriod = (initialPeriod === 'this_month' || initialPeriod === 'last_month' || initialPeriod === 'this_year')
    ? initialPeriod
    : 'this_month';
  const initialYm = /^\d{4}-\d{2}$/.test(String(params.ym || '')) ? String(params.ym) : todayInfo.ym;
  const initialCalYm = /^\d{4}-\d{2}$/.test(String(params.calendarYm || '')) ? String(params.calendarYm) : initialYm;

  const state = {
    roleKey: initialRoleKey,
    dateMode: String(params.dateMode || defaultDateMode),
    period: initialPeriod,
    fromIso: String(params.fromIso || params.dateFrom || `${todayInfo.ym}-01`),
    toIso: String(params.toIso || params.dateTo || todayInfo.iso),
    ym: initialYm,
    resolvedYm: initialYm,
    calendarYm: initialCalYm,
    calendarPinned: /^\d{4}-\d{2}$/.test(String(params.calendarYm || '')),
    branch: canViewAllBranches
      ? String(params.branch || '')
      : normalizeBranchCode(params.branch || actor.branchCode || ''),
    fundSource: String(params.fundSource || params.fundAccountGroup || ''),
    status: String(params.status || ''),
    trendRange: String(params.trendRange || (initialPeriod === 'last_month' || initialPeriod === 'this_month' ? initialPeriod : 'this_year')),
    topSalesSort: (() => {
      const raw = String(params.topSalesSort || 'actual_profit').trim().toLowerCase();
      if (raw === 'revenue' || raw === 'doanh_thu') return 'revenue';
      if (raw === 'expected_profit' || raw === 'expectedprofit' || raw === 'projected_profit' || raw === 'projectedprofit') {
        return 'expected_profit';
      }
      return 'actual_profit';
    })(),
    topCustomersSort: String(params.topCustomersSort || 'revenue'),
    cashflowPeriod: String(params.cashflowPeriod || initialSubPeriod),
    salesRankPeriod: String(params.salesRankPeriod || initialSubPeriod)
  };

  let destroyed = false;
  let activePeriodPicker = null;
  let data = null;
  let loadError = '';
  let isRefreshing = false;
  let loadSeq = 0;
  let lastUpdatedMs = Date.now();
  let taxReportOpen = Boolean(params.openTaxReport === true);
  let exportingTaxReport4Tabs = false;
  let taxTasksExpanded = false;

  function callNavigate(route, navParams = {}) {
    const fn = typeof ctx.onNavigate === 'function' ? ctx.onNavigate : ctx.navigate;
    if (typeof fn === 'function') fn(route, navParams);
  }

  function resolveActiveNavDateRange() {
    const baseYm = /^\d{4}-\d{2}$/.test(String(state.resolvedYm || ''))
      ? String(state.resolvedYm)
      : (/^\d{4}-\d{2}$/.test(String(state.ym || '')) ? String(state.ym) : todayInfo.ym);
    const period = String(state.period || 'this_month').trim();
    if (period === 'custom') {
      const dateFrom = String(state.fromIso || '').trim();
      const dateTo = String(state.toIso || '').trim();
      const customYm = /^\d{4}-\d{2}/.test(dateFrom) ? dateFrom.slice(0, 7) : baseYm;
      return { period, ym: customYm, dateFrom, dateTo };
    }
    if (period === 'today') {
      return { period, ym: todayInfo.ym, dateFrom: todayInfo.iso, dateTo: todayInfo.iso };
    }
    if (period === 'this_year') {
      const yearStr = baseYm.slice(0, 4);
      return {
        period,
        ym: baseYm,
        dateFrom: `${yearStr}-01-01`,
        dateTo: `${yearStr}-12-31`
      };
    }
    let activeYm = baseYm;
    if (period === 'last_month') {
      const srvFilterYm = String(data?.filters?.ym || '').trim();
      if (/^\d{4}-\d{2}$/.test(srvFilterYm)) {
        activeYm = srvFilterYm;
      } else if (activeYm === state.ym) {
        activeYm = shiftYm(state.ym, -1);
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

  function buildFinanceNavParams(extra = {}, { includeFundSource = true } = {}) {
    const range = resolveActiveNavDateRange();
    const out = {
      ym: range.ym,
      period: range.period,
      dateFrom: range.dateFrom,
      dateTo: range.dateTo,
      branch: state.branch,
      branchCode: state.branch,
      ...extra
    };
    if (includeFundSource) {
      out.fundAccountGroup = state.fundSource || '';
    } else {
      delete out.fundAccountGroup;
      delete out.accountGroup;
      delete out.fundSource;
    }
    return out;
  }

  hostEl.innerHTML = '';
  const root = el(doc, 'div', 'ops-r696-page');
  root.setAttribute('data-ops-view', 'dashboard');
  root.setAttribute('data-ops-role-dashboard', 'v696');
  root.setAttribute('data-ops-dashboard-compact', 'true');
  root.setAttribute('data-role-key', state.roleKey);
  hostEl.appendChild(root);

  let pendingDisbursements = [];
  const win = doc.defaultView || globalThis.window;
  const isFounderApprover = () => state.roleKey === V696_DASHBOARD_ROLES.FOUNDER && canActorApproveDisbursementUi(actor);

  async function loadPendingDisbursements() {
    if (destroyed || !isFounderApprover()) {
      pendingDisbursements = [];
      return;
    }
    if (!ctx.client || typeof ctx.client.listDisbursementProposals !== 'function') {
      pendingDisbursements = [];
      return;
    }
    try {
      const res = await ctx.client.listDisbursementProposals({ status: 'pending_approval', sortBy: 'due_asc' });
      if (destroyed) return;
      const list = Array.isArray(res?.proposals) ? res.proposals : (Array.isArray(res?.items) ? res.items : []);
      pendingDisbursements = list.filter((p) => String(p?.status || 'pending_approval').trim().toLowerCase() === 'pending_approval');
    } catch (_) {
      // Non-blocking: keep Dashboard rendering even if proposals endpoint fails
    }
  }

  const onDisbursementUpdated = async () => {
    if (destroyed || !isFounderApprover()) return;
    await loadPendingDisbursements();
    if (!destroyed) render();
  };
  if (win && typeof win.addEventListener === 'function') {
    win.addEventListener('tt-ops-disbursement-updated', onDisbursementUpdated);
  }

  function buildRequestPayload() {
    const out = {
      roleKey: state.roleKey,
      dateMode: state.dateMode,
      period: state.period,
      ym: state.ym,
      branch: state.branch,
      fundSource: state.fundSource,
      status: state.status,
      topSalesSort: state.topSalesSort,
      topCustomersSort: state.topCustomersSort
    };
    if (state.calendarPinned && /^\d{4}-\d{2}$/.test(String(state.calendarYm || ''))) {
      out.calendarYm = state.calendarYm;
    }
    if (state.period === 'custom') {
      out.fromIso = state.fromIso;
      out.toIso = state.toIso;
      out.dateFrom = state.fromIso;
      out.dateTo = state.toIso;
    }
    return out;
  }

  function applyTopPeriodChange(v) {
    state.period = v;
    state.calendarPinned = false;
    if (v === 'this_month' || v === 'last_month' || v === 'this_year') {
      state.trendRange = v;
      state.cashflowPeriod = v;
      state.salesRankPeriod = v;
    }
    if (v === 'custom') render();
    else loadAll();
  }

  function destroyPeriodPicker() {
    if (activePeriodPicker) {
      try { activePeriodPicker.destroy(); } catch (_) {}
      activePeriodPicker = null;
    }
  }

  async function loadAll({ isManualRefresh = false } = {}) {
    if (destroyed) return;
    if (isManualRefresh && isRefreshing) return;
    const mySeq = ++loadSeq;
    isRefreshing = true;
    loadError = '';

    if (isManualRefresh) {
      const refBtn = root.querySelector('[data-action="refresh-dashboard"]');
      if (refBtn) {
        refBtn.disabled = true;
        refBtn.classList.add('is-loading');
      }
    } else if (!data) {
      root.innerHTML = '<div class="ops-loading-box">Đang tải Dashboard...</div>';
    }

    try {
      const req = buildRequestPayload();
      let res = null;
      if (typeof ctx.client?.getRoleDashboardV696 === 'function') {
        try {
          res = await ctx.client.getRoleDashboardV696(req);
        } catch (primaryErr) {
          if (typeof ctx.client?.getSmartDashboard === 'function') {
            const smart = await ctx.client.getSmartDashboard({ period: state.period, branch: state.branch, fundAccountGroup: state.fundSource });
            res = buildFallbackPayloadFromLegacy(state.roleKey, smart, null);
          } else if (typeof ctx.client?.getWorkspaceDashboard === 'function') {
            const legacy = await ctx.client.getWorkspaceDashboard({ mode: state.period, branch: state.branch });
            res = buildFallbackPayloadFromLegacy(state.roleKey, null, legacy);
          } else {
            throw primaryErr;
          }
        }
      } else if (typeof ctx.client?.getSmartDashboard === 'function') {
        const smart = await ctx.client.getSmartDashboard({ period: state.period, branch: state.branch, fundAccountGroup: state.fundSource });
        res = buildFallbackPayloadFromLegacy(state.roleKey, smart, null);
      } else if (typeof ctx.client?.getWorkspaceDashboard === 'function') {
        const legacy = await ctx.client.getWorkspaceDashboard({ mode: state.period, branch: state.branch });
        res = buildFallbackPayloadFromLegacy(state.roleKey, null, legacy);
      } else {
        res = buildFallbackPayloadFromLegacy(state.roleKey, null, null);
      }

      if (destroyed || mySeq !== loadSeq) return;
      data = res && typeof res === 'object' ? res : {};
      state.roleKey = resolveV696DashboardRoleKey(actor, data.roleKey || '');
      if (isFounderApprover()) {
        await loadPendingDisbursements();
        if (destroyed || mySeq !== loadSeq) return;
      } else {
        pendingDisbursements = [];
      }
      const respYm = String(data.filters?.ym || data.ym || '').trim();
      if (/^\d{4}-\d{2}$/.test(respYm)) {
        state.resolvedYm = respYm;
        if (!isManualRefresh && !params.ym && state.period === 'this_month') {
          state.ym = respYm;
        }
      }
      const respCalYm = String(
        data.serviceCalendar?.ym
        || data.departureCalendar?.ym
        || data.filters?.calendarYm
        || respYm
        || ''
      ).trim();
      if (/^\d{4}-\d{2}$/.test(respCalYm)) {
        state.calendarYm = respCalYm;
      }
      root.setAttribute('data-role-key', state.roleKey);
      lastUpdatedMs = Date.now();
      isRefreshing = false;
      render();
    } catch (err) {
      if (destroyed || mySeq !== loadSeq) return;
      isRefreshing = false;
      loadError = err?.message || 'Không thể tải dữ liệu Dashboard';
      render();
    }
  }

  function renderHeader(subtitleText) {
    const header = el(doc, 'header', 'ops-r696-header');
    header.setAttribute('data-dash-compact-header', 'true');
    const left = el(doc, 'div', '');
    const title = el(doc, 'h1', 'ops-r696-title', 'Dashboard');
    title.setAttribute('data-dash-compact-title', 'true');
    const sub = el(doc, 'p', 'ops-r696-subtitle', subtitleText);
    left.append(title, sub);

    const right = el(doc, 'div', 'ops-r696-header-right');
    const liveSlot = el(doc, 'span', 'ops-r696-live-slot');
    liveSlot.setAttribute('data-ops-live-pill-slot', '1');
    if (typeof ctx.renderLiveStatusPill === 'function') {
      const initialPill = ctx.renderLiveStatusPill({ alignRight: false });
      if (initialPill) liveSlot.appendChild(initialPill);
    }
    right.appendChild(liveSlot);
    const upd = el(doc, 'span', 'ops-r696-updated', `Cập nhật ${formatVnTime(lastUpdatedMs)}`);
    upd.setAttribute('data-dash-updated-at', 'true');
    right.appendChild(upd);

    const guideBtn = doc.createElement('button');
    guideBtn.type = 'button';
    guideBtn.className = 'ops-r696-guide-btn';
    guideBtn.setAttribute('data-action', 'open-role-guide');
    guideBtn.append(createIconSvg(doc, 'guide', 15), el(doc, 'span', '', 'Hướng dẫn'));
    guideBtn.addEventListener('click', () => {
      if (typeof ctx.openRoleGuide === 'function') {
        ctx.openRoleGuide();
      } else {
        ctx.onToast?.('Mở menu góc trên để xem Hướng dẫn Khu làm việc theo vai trò.', 'info');
      }
    });
    right.appendChild(guideBtn);

    header.append(left, right);
    return header;
  }

  function renderShortcutCard(items, { attrName = 'data-v696-shortcut' } = {}) {
    const card = el(doc, 'section', 'ops-r696-card ops-r696-shortcuts');
    card.setAttribute('data-v696-shortcuts', String(items.length));
    for (const item of items) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'ops-r696-shortcut-btn';
      btn.setAttribute(attrName, item.key);
      const circle = el(doc, 'span', `ops-r696-shortcut-icon is-${item.tone || 'blue'}`);
      circle.appendChild(createIconSvg(doc, item.icon, 20));
      const lbl = el(doc, 'span', 'ops-r696-shortcut-lbl', item.label);
      btn.append(circle, lbl);
      btn.addEventListener('click', () => item.onClick?.());
      card.appendChild(btn);
    }
    return card;
  }

  function makeSelect(options, value, ariaLabel, filterKey, { disabled = false, onChange } = {}) {
    const sel = doc.createElement('select');
    sel.className = 'ops-r696-select';
    sel.setAttribute('aria-label', ariaLabel);
    sel.setAttribute('data-v696-filter', filterKey);
    sel.disabled = Boolean(disabled);
    for (const opt of options) {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if (String(value) === String(opt.value)) o.selected = true;
      sel.appendChild(o);
    }
    sel.value = String(value);
    sel.addEventListener('change', () => onChange?.(sel.value));
    return sel;
  }

  function renderCustomDateRangeRowIfNeeded(parent) {
    if (state.period !== 'custom') return;
    const row = el(doc, 'div', 'ops-r696-custom-range ops-dash-custom-range');
    const drpHost = el(doc, 'div', 'ops-dash-drp-host');
    drpHost.setAttribute('data-dash-drp', 'custom-period');
    destroyPeriodPicker();
    activePeriodPicker = mountDateRangePicker(drpHost, {
      doc,
      allowSameDay: true,
      placeholder: 'Chọn khoảng ngày',
      fromDate: state.fromIso,
      toDate: state.toIso,
      fromInputAttrs: { 'data-dash-filter': 'fromIso', 'aria-label': 'Từ ngày' },
      toInputAttrs: { 'data-dash-filter': 'toIso', 'aria-label': 'Đến ngày' },
      onChange: (range) => {
        state.fromIso = range?.fromDate || '';
        state.toIso = range?.toDate || '';
      }
    });
    const applyBtn = el(doc, 'button', 'ops-r696-custom-apply', 'Áp dụng');
    applyBtn.type = 'button';
    applyBtn.addEventListener('click', () => {
      if (activePeriodPicker) {
        const cur = activePeriodPicker.getRange();
        state.fromIso = cur?.fromDate || '';
        state.toIso = cur?.toDate || '';
      }
      loadAll();
    });
    row.append(drpHost, applyBtn);
    parent.appendChild(row);
  }

  function makeRefreshActionBtn() {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = `ops-r696-sec-action${isRefreshing ? ' is-loading' : ''}`;
    btn.setAttribute('data-action', 'refresh-dashboard');
    btn.disabled = isRefreshing;
    btn.append(createIconSvg(doc, 'refresh', 14), el(doc, 'span', '', 'Làm mới'));
    btn.addEventListener('click', () => loadAll({ isManualRefresh: true }));
    return btn;
  }

  function makeLinkActionBtn(label, onClick) {
    const btn = el(doc, 'button', 'ops-r696-sec-action', label);
    btn.type = 'button';
    btn.addEventListener('click', () => onClick?.());
    return btn;
  }

  function renderKpiCard(spec) {
    const isClickable = typeof spec.onClick === 'function';
    const card = doc.createElement(isClickable ? 'button' : 'div');
    if (isClickable) card.type = 'button';
    card.className = `ops-r696-kpi-card${isClickable ? '' : ' is-static'}`;
    if (spec.key) card.setAttribute('data-kpi-card', spec.key);
    if (spec.attrName && spec.attrVal) card.setAttribute(spec.attrName, spec.attrVal);
    card.appendChild(el(doc, 'span', 'ops-r696-kpi-lbl', spec.label));
    const valCls = `ops-r696-kpi-val${spec.tone ? ` is-${spec.tone}` : ''}`;
    card.appendChild(el(doc, 'strong', valCls, spec.value));
    if (spec.sub) {
      card.appendChild(el(doc, 'span', 'ops-r696-kpi-sub', spec.sub));
    }
    if (isClickable) card.addEventListener('click', () => spec.onClick());
    return card;
  }

  function renderWarningBar(text, onClick = null) {
    const tag = typeof onClick === 'function' ? 'button' : 'div';
    const bar = doc.createElement(tag);
    if (tag === 'button') bar.type = 'button';
    bar.className = `ops-r696-warn-bar${typeof onClick === 'function' ? '' : ' is-static'}`;
    bar.setAttribute('data-v696-warn-bar', '1');
    bar.append(createIconSvg(doc, 'warn', 17), el(doc, 'span', '', text));
    if (typeof onClick === 'function') bar.addEventListener('click', () => onClick());
    return bar;
  }

  function renderCalendarSection({ title, calendarObj, caption, scopeMine = false }) {
    const { ym, map } = normalizeCalendarDaysMap(calendarObj, state.calendarYm || state.resolvedYm || state.ym);
    const gridData = buildMonthCalendarGrid(ym);
    const sec = el(doc, 'section', 'ops-r696-section');
    sec.setAttribute('data-v696-calendar', scopeMine ? 'sales_departure' : 'service_calendar');

    const head = el(doc, 'div', 'ops-r696-sec-head');
    head.appendChild(el(doc, 'h2', 'ops-r696-sec-title', title));
    head.appendChild(el(doc, 'span', 'ops-r696-sec-action', `Tháng ${String(gridData.month).padStart(2, '0')}/${gridData.year}`));
    sec.appendChild(head);

    const card = el(doc, 'div', 'ops-r696-card');
    const cHead = el(doc, 'div', 'ops-r696-cal-head');
    cHead.appendChild(el(doc, 'span', 'ops-r696-cal-month', `Tháng ${gridData.month}, ${gridData.year}`));

    const nav = el(doc, 'div', 'ops-r696-cal-nav');
    const prevBtn = el(doc, 'button', 'ops-r696-cal-nav-btn', '<');
    prevBtn.type = 'button';
    prevBtn.setAttribute('aria-label', 'Tháng trước');
    prevBtn.setAttribute('data-cal-nav', 'prev');
    prevBtn.addEventListener('click', () => {
      state.calendarYm = shiftYm(gridData.ym, -1);
      state.calendarPinned = true;
      loadAll();
    });

    const todayBtn = el(doc, 'button', 'ops-r696-cal-nav-btn', 'Hôm nay');
    todayBtn.type = 'button';
    todayBtn.setAttribute('data-cal-nav', 'today');
    todayBtn.addEventListener('click', () => {
      state.calendarYm = getVnTodayInfo().ym;
      state.calendarPinned = true;
      loadAll();
    });

    const nextBtn = el(doc, 'button', 'ops-r696-cal-nav-btn', '>');
    nextBtn.type = 'button';
    nextBtn.setAttribute('aria-label', 'Tháng sau');
    nextBtn.setAttribute('data-cal-nav', 'next');
    nextBtn.addEventListener('click', () => {
      state.calendarYm = shiftYm(gridData.ym, 1);
      state.calendarPinned = true;
      loadAll();
    });

    nav.append(prevBtn, todayBtn, nextBtn);
    cHead.appendChild(nav);
    card.appendChild(cHead);

    const wRow = el(doc, 'div', 'ops-r696-cal-weekdays');
    for (const wd of WEEKDAY_HEADERS) {
      wRow.appendChild(el(doc, 'span', 'ops-r696-cal-wday', wd));
    }
    card.appendChild(wRow);

    const grid = el(doc, 'div', 'ops-r696-cal-grid');
    for (const cell of gridData.cells) {
      const cnt = cell.inMonth ? num(map[cell.iso], 0) : 0;
      const cellEl = doc.createElement(cell.inMonth ? 'button' : 'div');
      if (cell.inMonth) {
        cellEl.type = 'button';
        cellEl.setAttribute('data-cal-date', cell.iso);
        cellEl.setAttribute('data-cal-count', String(cnt));
      }
      cellEl.className = `ops-r696-cal-cell${cell.inMonth ? '' : ' is-out'}${cell.isToday ? ' is-today' : ''}`;
      cellEl.appendChild(el(doc, 'span', 'ops-r696-cal-day', String(cell.day)));
      if (cell.inMonth && cnt > 0) {
        cellEl.appendChild(el(doc, 'span', 'ops-r696-cal-cnt', `${cnt} đơn`));
      }
      if (cell.inMonth) {
        cellEl.addEventListener('click', () => {
          const navP = {
            tab: 'all',
            orderType: 'ALL',
            dateFrom: cell.iso,
            dateTo: cell.iso,
            serviceDate: cell.iso
          };
          if (state.branch) navP.branch = state.branch;
          if (scopeMine) navP.scope = 'mine';
          callNavigate('orders', navP);
        });
      }
      grid.appendChild(cellEl);
    }
    card.appendChild(grid);
    card.appendChild(el(doc, 'p', 'ops-r696-chart-note', caption));
    sec.appendChild(card);
    return sec;
  }

  /* ==================== 1. FOUNDER / MANAGER ==================== */
  function renderFounderManagerView() {
    const isManager = state.roleKey === V696_DASHBOARD_ROLES.MANAGER;
    const scopeText = state.branch ? formatBranchShortLabel(state.branch) : 'Toàn công ty';
    const subLabel = isManager ? `Quản lý · ${scopeText}` : `Founder · ${scopeText}`;
    root.appendChild(renderHeader(subLabel));

    // 4 circular shortcuts (img_01)
    root.appendChild(renderShortcutCard([
      {
        key: 'ctv_requests',
        label: 'Yêu cầu CTV',
        icon: 'users',
        tone: 'purple',
        onClick: () => callNavigate('orders', { tab: 'ctv_requests', orderType: 'CTV_REQUESTS', branch: state.branch })
      },
      {
        key: 'debts',
        label: 'Công nợ',
        icon: 'card',
        tone: 'blue',
        onClick: () => callNavigate('finance', buildFinanceNavParams({
          section: 'debts',
          subTab: 'customer_supplier_debt',
          mode: 'congno'
        }, { includeFundSource: false }))
      },
      {
        key: 'kpi_commissions',
        label: 'KPI & Hoa hồng',
        icon: 'bars',
        tone: 'copper',
        onClick: () => callNavigate('finance', { subTab: 'commissions', screen: 'kpi', ym: state.ym, branchCode: state.branch, branch: state.branch })
      },
      {
        key: 'supplier_funds',
        label: 'Quỹ NCC',
        icon: 'home',
        tone: 'green',
        onClick: () => callNavigate('suppliers', { subview: 'fund_voucher', branch: state.branch })
      }
    ]));

    // v6.11.65 (Hạng mục 11 D03/D04): "Chờ chị duyệt" row ONLY for Founder (canApproveDisbursement),
    // placed directly BELOW 4 shortcuts and BEFORE 4 filter dropdowns!
    if (isFounderApprover()) {
      const pendingList = Array.isArray(pendingDisbursements) ? pendingDisbursements : [];
      if (pendingList.length > 0) {
        const bar = el(doc, 'section', 'ops-r696-pending-bar');
        bar.setAttribute('data-founder-pending-disbursements', 'true');
        bar.setAttribute('data-pending-count', String(pendingList.length));

        const openAll = () => callNavigate('finance', { section: 'disbursement', subTab: 'pending_approval' });

        const lead = el(doc, 'div', 'ops-r696-pending-lead');
        const leadTop = el(doc, 'div', 'ops-r696-pending-lead-top');
        leadTop.append(
          el(doc, 'span', 'ops-r696-pending-title', 'Chờ chị duyệt'),
          el(doc, 'span', 'ops-r696-pending-cnt', String(pendingList.length))
        );
        const allMobBtn = el(doc, 'button', 'ops-r696-pending-all-btn ops-r696-pending-all-mobile', 'Tất cả \u203a');
        allMobBtn.type = 'button';
        allMobBtn.setAttribute('data-action', 'founder-dash-pending-all-mobile');
        allMobBtn.addEventListener('click', openAll);
        lead.append(leadTop, el(doc, 'span', 'ops-r696-pending-sub', 'Đề nghị chi'), allMobBtn);
        bar.appendChild(lead);

        const itemsWrap = el(doc, 'div', 'ops-r696-pending-items');
        for (const p of pendingList.slice(0, 3)) {
          const dncNo = String(p.proposalNo || p.dncNo || p.id || '').trim().toUpperCase();
          const proposer = String(p.createdByName || 'Phương Linh').trim();
          const kindRaw = String(p.disbursementKind || p.kind || (p.orderCode ? 'order' : 'outside_order')).trim().toLowerCase();
          const kindLabel = kindRaw === 'order' ? 'Chi đơn hàng' : 'Chi nội bộ';
          const amt = Math.max(0, Math.round(Number(p.amountVnd ?? p.amount ?? 0) || 0));
          const amtStr = `${String(amt).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}đ`;

          const slot = el(doc, 'div', 'ops-r696-pending-item');
          slot.setAttribute('data-founder-pending-item', dncNo);

          const meta = el(doc, 'div', 'ops-r696-pending-item-meta');
          meta.append(
            el(doc, 'span', 'ops-r696-pending-item-code', `${dncNo} \u00b7 ${proposer}`),
            el(doc, 'span', 'ops-r696-pending-item-desc', `${kindLabel}${p.content ? ` \u00b7 ${p.content}` : ''}`)
          );

          const right = el(doc, 'div', 'ops-r696-pending-item-right');
          right.appendChild(el(doc, 'strong', 'ops-r696-pending-item-amt', amtStr));
          const approveBtn = el(doc, 'button', 'ops-r696-pending-approve-btn', 'Duyệt \u203a');
          approveBtn.type = 'button';
          approveBtn.setAttribute('data-action', 'founder-dash-approve-dnc');
          approveBtn.setAttribute('data-dnc-no', dncNo);
          approveBtn.addEventListener('click', () => {
            openDisbursementApprovalModal(ctx, p, {
              onResolved: async () => {
                await loadPendingDisbursements();
                if (!destroyed) render();
                if (typeof ctx.onRefreshNotifications === 'function') {
                  ctx.onRefreshNotifications();
                }
              }
            });
          });
          right.appendChild(approveBtn);

          slot.append(meta, right);
          itemsWrap.appendChild(slot);
        }
        bar.appendChild(itemsWrap);

        const allDeskBtn = el(doc, 'button', 'ops-r696-pending-all-btn ops-r696-pending-all-desktop', 'Tất cả \u203a');
        allDeskBtn.type = 'button';
        allDeskBtn.setAttribute('data-action', 'founder-dash-pending-all');
        allDeskBtn.addEventListener('click', openAll);
        bar.appendChild(allDeskBtn);

        root.appendChild(bar);
      } else {
        const collapsed = el(doc, 'div', '');
        collapsed.hidden = true;
        collapsed.setAttribute('data-founder-pending-disbursements', 'true');
        collapsed.setAttribute('data-founder-pending-collapsed', 'true');
        collapsed.setAttribute('data-pending-count', '0');
        root.appendChild(collapsed);
      }
    }

    // 4 filter dropdowns
    const filterGrid = el(doc, 'div', 'ops-r696-filters is-4');
    filterGrid.append(
      makeSelect(
        [
          { value: 'booked_date', label: 'Ngày đặt' },
          { value: 'check_in', label: 'Ngày khởi hành' }
        ],
        state.dateMode,
        'Chế độ ngày',
        'dateMode',
        { onChange: (v) => { state.dateMode = v; loadAll(); } }
      ),
      makeSelect(
        PERIOD_OPTIONS,
        state.period,
        'Kỳ thống kê',
        'period',
        {
          onChange: (v) => applyTopPeriodChange(v)
        }
      ),
      makeSelect(
        BRANCH_FILTER_OPTIONS,
        state.branch,
        'Chi nhánh',
        'branch',
        {
          disabled: !canViewAllBranches,
          onChange: (v) => { state.branch = v; loadAll(); }
        }
      ),
      makeSelect(
        FUND_SOURCE_OPTIONS,
        state.fundSource,
        'Nguồn tiền',
        'fundSource',
        { onChange: (v) => { state.fundSource = v; loadAll(); } }
      )
    );
    root.appendChild(filterGrid);
    renderCustomDateRangeRowIfNeeded(root);

    // Tổng quan tài chính (6 KPI cards + amber missing-NET bar)
    const fin = data?.financialSummary || {};
    const finSec = el(doc, 'section', 'ops-r696-section');
    finSec.setAttribute('data-v696-section', 'financial_summary');
    const finHead = el(doc, 'div', 'ops-r696-sec-head');
    finHead.append(el(doc, 'h2', 'ops-r696-sec-title', 'Tổng quan tài chính'), makeRefreshActionBtn());
    finSec.appendChild(finHead);

    const finGrid = el(doc, 'div', 'ops-r696-kpi-grid is-cols-6');
    const finSpecs = [
      { key: 'total_receivable', label: 'Tổng phải thu', value: formatVnd(num(fin.totalReceivable)), onClick: () => callNavigate('orders', { tab: 'all', branch: state.branch }) },
      {
        key: 'actual_received',
        label: 'Đã thu',
        value: formatVnd(num(fin.actualReceived)),
        onClick: () => callNavigate('finance', buildFinanceNavParams({
          section: 'reconcile',
          subTab: 'reconcile_2027',
          mode: 'thuchi',
          tab: 'PT',
          voucherType: 'PT',
          direction: 'in'
        }, { includeFundSource: true }))
      },
      {
        key: 'remaining_receivable',
        label: 'Còn phải thu',
        value: formatVnd(num(fin.remainingReceivable)),
        tone: 'copper',
        onClick: () => callNavigate('finance', buildFinanceNavParams({
          section: 'debts',
          subTab: 'customer_supplier_debt',
          mode: 'congno',
          debtSide: 'customer',
          debtTab: 'RECEIVABLE',
          debtType: 'customer_receivable',
          onlyRemainingPositive: true
        }, { includeFundSource: false }))
      },
      { key: 'total_net', label: 'Tổng NET đơn', value: formatVnd(num(fin.totalNet)), onClick: () => callNavigate('orders', { tab: 'all', branch: state.branch }) },
      {
        key: 'actual_paid',
        label: 'Đã chi NCC',
        value: formatVnd(num(fin.actualPaid)),
        onClick: () => callNavigate('finance', buildFinanceNavParams({
          section: 'reconcile',
          subTab: 'reconcile_2027',
          mode: 'thuchi',
          tab: 'PC',
          voucherType: 'PC',
          direction: 'out',
          pcStatus: 'PAID'
        }, { includeFundSource: true }))
      },
      {
        key: 'remaining_payable',
        label: 'Còn phải trả NCC',
        value: formatVnd(num(fin.remainingPayable)),
        tone: 'copper',
        onClick: () => callNavigate('finance', buildFinanceNavParams({
          section: 'debts',
          subTab: 'customer_supplier_debt',
          mode: 'congno',
          debtSide: 'supplier',
          debtTab: 'PAYABLE',
          debtType: 'supplier_payable'
        }, { includeFundSource: false }))
      }
    ];
    for (const sp of finSpecs) finGrid.appendChild(renderKpiCard(sp));
    finSec.appendChild(finGrid);

    const missingNetCount = Math.max(0, Math.round(num(fin.missingNetOrdersCount)));
    if (missingNetCount > 0) {
      finSec.appendChild(renderWarningBar(
        `${missingNetCount} đơn chưa đủ NET · Không tính vào lãi`,
        () => callNavigate('orders', { tab: 'all', orderType: 'ALL', netFilter: 'missing_net', branch: state.branch })
      ));
    }
    root.appendChild(finSec);

    const cancelledCard = buildCancelledSummaryCard(doc, data?.cancelledOrdersSummary, { showPaid: true });
    if (cancelledCard) root.appendChild(cancelledCard);

    // Lợi nhuận & hiệu quả (4 cards)
    const prof = data?.profitSummary || {};
    const profSec = el(doc, 'section', 'ops-r696-section');
    profSec.setAttribute('data-v696-section', 'profit_summary');
    const profHead = el(doc, 'div', 'ops-r696-sec-head');
    profHead.append(
      el(doc, 'h2', 'ops-r696-sec-title', 'Lợi nhuận & hiệu quả'),
      makeLinkActionBtn('Báo cáo >', () => callNavigate('finance', { section: 'reports', subTab: 'bi_dashboard', branch: state.branch }))
    );
    profSec.appendChild(profHead);

    const profGrid = el(doc, 'div', 'ops-r696-kpi-grid is-cols-4');
    const projProf = num(prof.projectedProfit);
    const realProf = num(prof.realizedProfit);
    const opex = num(prof.operatingExpense);
    const netAfterOpex = num(prof.realizedProfitAfterOpEx);
    const profSpecs = [
      { key: 'projected_profit', label: 'Lợi nhuận dự kiến', value: formatVnd(projProf), tone: projProf < 0 ? 'red' : 'green' },
      { key: 'realized_profit', label: 'Lợi nhuận thực tế', value: formatVnd(realProf), tone: realProf < 0 ? 'red' : 'green' },
      { key: 'operating_expense', label: 'Chi phí vận hành', value: formatVnd(opex) },
      { key: 'realized_profit_after_opex', label: 'LN thực tế sau CP', value: formatVnd(netAfterOpex), tone: netAfterOpex < 0 ? 'red' : 'green' }
    ];
    for (const sp of profSpecs) profGrid.appendChild(renderKpiCard(sp));
    profSec.appendChild(profGrid);
    root.appendChild(profSec);

    // Xu hướng kinh doanh (Inline SVG grouped bar chart T1-T12)
    const trendSec = el(doc, 'section', 'ops-r696-section');
    trendSec.setAttribute('data-v696-section', 'business_trend');
    trendSec.appendChild(el(doc, 'h2', 'ops-r696-sec-title', 'Xu hướng kinh doanh'));
    const trendCard = el(doc, 'div', 'ops-r696-card');

    const tHead = el(doc, 'div', 'ops-r696-chart-head');
    tHead.appendChild(el(doc, 'span', 'ops-r696-chart-title', 'Doanh thu · Chi phí · Lợi nhuận'));
    const tSel = doc.createElement('select');
    tSel.className = 'ops-r696-chart-pill-sel';
    tSel.setAttribute('aria-label', 'Kỳ biểu đồ xu hướng');
    for (const [val, lbl] of [['this_year', 'Năm nay'], ['this_month', 'Tháng này'], ['last_month', 'Tháng trước']]) {
      const o = doc.createElement('option');
      o.value = val;
      o.textContent = lbl;
      if (state.trendRange === val) o.selected = true;
      tSel.appendChild(o);
    }
    tSel.value = state.trendRange;
    tSel.addEventListener('change', () => {
      state.trendRange = tSel.value;
      state.period = tSel.value;
      state.calendarPinned = false;
      loadAll();
    });
    tHead.appendChild(tSel);
    trendCard.appendChild(tHead);

    const legend = el(doc, 'div', 'ops-r696-chart-legend');
    for (const [lbl, col] of [['Doanh thu', '#B85E38'], ['Chi phí', '#3B4B63'], ['Lợi nhuận', '#257C62']]) {
      const item = el(doc, 'span', 'ops-r696-legend-item');
      const dot = el(doc, 'span', 'ops-r696-legend-dot');
      dot.style.backgroundColor = col;
      item.append(dot, el(doc, 'span', '', lbl));
      legend.appendChild(item);
    }
    trendCard.appendChild(legend);

    const chartScroll = el(doc, 'div', 'ops-r696-chart-scroll');
    const yearNum = Number(String(state.resolvedYm || state.ym || todayInfo.ym).slice(0, 4)) || todayInfo.year;
    chartScroll.appendChild(renderFounderTrendSvgChart(doc, data?.monthlyTrend || [], {
      onMonthClick: (pt) => {
        const clickedYm = `${yearNum}-${String(pt.month).padStart(2, '0')}`;
        callNavigate('orders', { tab: 'all', orderType: 'ALL', ym: clickedYm, branch: state.branch });
      }
    }));
    trendCard.appendChild(chartScroll);
    trendCard.appendChild(el(doc, 'p', 'ops-r696-chart-note', 'Có thể chuyển ngày, tháng, năm; chạm để xem chi tiết.'));
    trendSec.appendChild(trendCard);
    root.appendChild(trendSec);

    // LN sau CP theo đơn vị (all 5 canonical units)
    const unitSec = el(doc, 'section', 'ops-r696-section');
    unitSec.setAttribute('data-v696-section', 'branch_net_profits');
    const unitHead = el(doc, 'div', 'ops-r696-sec-head');
    unitHead.append(
      el(doc, 'h2', 'ops-r696-sec-title', 'LN sau CP theo đơn vị'),
      makeLinkActionBtn('Chi tiết >', () => callNavigate('finance', { section: 'reports', subTab: 'bi_dashboard' }))
    );
    unitSec.appendChild(unitHead);

    const incomingUnits = new Map();
    for (const row of (Array.isArray(data?.branchNetProfits) ? data.branchNetProfits : [])) {
      const norm = normalizeBranchCode(row?.branchCode || row?.label);
      if (norm) incomingUnits.set(norm, num(row.netProfit ?? row.realizedProfitAfterOpEx ?? row.orderProfit ?? row.profit, 0));
    }
    const unitCard = el(doc, 'div', 'ops-r696-list-card');
    for (const br of V696_CANONICAL_BRANCHES) {
      const val = incomingUnits.has(br.code) ? incomingUnits.get(br.code) : 0;
      const row = doc.createElement('button');
      row.type = 'button';
      row.className = 'ops-r696-list-row';
      row.setAttribute('data-unit-branch', br.code);
      row.append(
        el(doc, 'span', 'ops-r696-row-title', br.label),
        el(doc, 'span', `ops-r696-row-val ${val < 0 ? 'is-red' : 'is-green'}`, formatVnd(val))
      );
      if (canViewAllBranches) {
        row.addEventListener('click', () => {
          state.branch = state.branch === br.code ? '' : br.code;
          loadAll();
        });
      }
      unitCard.appendChild(row);
    }
    unitSec.appendChild(unitCard);
    root.appendChild(unitSec);

    // Cần xử lý (3 rows)
    const aq = data?.actionQueue || {};
    const todoSec = el(doc, 'section', 'ops-r696-section');
    todoSec.setAttribute('data-v696-section', 'action_queue');
    const todoHead = el(doc, 'div', 'ops-r696-sec-head');
    todoHead.append(
      el(doc, 'h2', 'ops-r696-sec-title', 'Cần xử lý'),
      makeLinkActionBtn('Xem tất cả >', () => callNavigate('orders', { tab: 'all', branch: state.branch }))
    );
    todoSec.appendChild(todoHead);
    const todoCard = el(doc, 'div', 'ops-r696-list-card');
    const todoRows = [
      {
        key: 'overdue_ctv',
        label: 'Yêu cầu CTV quá hạn',
        count: Math.max(0, Math.round(num(aq.overdueCtvRequests))),
        onClick: () => callNavigate('orders', { tab: 'ctv_requests', orderType: 'CTV_REQUESTS', overdueOnly: true, branch: state.branch })
      },
      {
        key: 'pending_reconcile',
        label: 'Phiếu thu chờ đối soát',
        count: Math.max(0, Math.round(num(aq.pendingReconcileReceipts))),
        onClick: () => callNavigate('finance', { section: 'reconcile', subTab: 'reconcile_2027', todoFilter: 'unreconciled', branch: state.branch })
      },
      {
        key: 'missing_net',
        label: 'Đơn thiếu NET',
        count: Math.max(0, Math.round(num(aq.missingNetOrders))),
        onClick: () => callNavigate('orders', { tab: 'all', orderType: 'ALL', netFilter: 'missing_net', branch: state.branch })
      }
    ];
    for (const tr of todoRows) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'ops-r696-list-row';
      btn.setAttribute('data-action-queue-item', tr.key);
      btn.append(
        el(doc, 'span', 'ops-r696-row-title is-regular', tr.label),
        el(doc, 'span', 'ops-r696-count-pill', String(tr.count))
      );
      btn.addEventListener('click', () => tr.onClick());
      todoCard.appendChild(btn);
    }
    todoSec.appendChild(todoCard);
    root.appendChild(todoSec);

    // Lịch dịch vụ (img_03)
    root.appendChild(renderCalendarSection({
      title: 'Lịch dịch vụ',
      calendarObj: data?.serviceCalendar || {},
      caption: 'Chạm ngày để xem đơn sử dụng dịch vụ.',
      scopeMine: false
    }));

    // Top Sales (Founder, CEO & Manager ONLY — 3 separated metrics sharing top period/branch filter)
    const topSalesSec = el(doc, 'section', 'ops-r696-section');
    topSalesSec.setAttribute('data-v696-section', 'top_sales');
    const tsHead = el(doc, 'div', 'ops-r696-sec-head');
    tsHead.appendChild(el(doc, 'h2', 'ops-r696-sec-title', 'Top Sales'));
    const tsSel = doc.createElement('select');
    tsSel.className = 'ops-r696-sec-select';
    tsSel.setAttribute('aria-label', 'Sắp xếp Top Sales');
    tsSel.setAttribute('data-top-sales-sort', 'true');
    for (const [val, lbl] of [
      ['actual_profit', 'Lãi đơn thực tế'],
      ['expected_profit', 'Lãi đơn dự kiến'],
      ['revenue', 'Doanh thu']
    ]) {
      const o = doc.createElement('option');
      o.value = val;
      o.textContent = lbl;
      if (state.topSalesSort === val) o.selected = true;
      tsSel.appendChild(o);
    }
    tsSel.value = state.topSalesSort;
    tsSel.addEventListener('change', () => {
      state.topSalesSort = tsSel.value;
      loadAll();
    });
    tsHead.appendChild(tsSel);
    topSalesSec.appendChild(tsHead);

    const tsCard = el(doc, 'div', 'ops-r696-list-card');
    const topSalesList = Array.isArray(data?.topSales) ? data.topSales.slice(0, 5) : [];
    if (!topSalesList.length) {
      tsCard.appendChild(el(doc, 'div', 'ops-r696-empty', 'Chưa có dữ liệu Top Sales trong kỳ lọc.'));
    } else {
      topSalesList.forEach((s, idx) => {
        const row = doc.createElement('button');
        row.type = 'button';
        row.className = 'ops-r696-list-row';
        row.setAttribute('data-top-sales-row', String(idx + 1));
        const left = el(doc, 'div', 'ops-r696-row-left');
        left.appendChild(el(doc, 'span', 'ops-r696-rank-badge', String(idx + 1)));
        const txt = el(doc, 'div', 'ops-r696-row-text');
        txt.appendChild(el(doc, 'span', 'ops-r696-row-title', String(s.name || s.salesName || s.staffName || 'Sales')));
        const brTxt = formatBranchShortLabel(s.branchCode || s.branch, s.branchLabel || '');
        if (brTxt) txt.appendChild(el(doc, 'span', 'ops-r696-row-sub', brTxt));
        left.appendChild(txt);
        const amount = state.topSalesSort === 'revenue'
          ? num(s.revenueVnd ?? s.revenue ?? s.totalReceivable ?? s.value, 0)
          : (state.topSalesSort === 'expected_profit'
              ? num(s.expectedProfitVnd ?? s.projectedProfit ?? s.orderProfit ?? s.value, 0)
              : num(s.actualProfitVnd ?? s.realizedProfit ?? s.orderProfit ?? s.profit ?? s.value, 0));
        row.append(left, el(doc, 'span', `ops-r696-row-val ${amount < 0 ? 'is-red' : 'is-green'}`, formatVnd(amount)));
        row.addEventListener('click', () => {
          if (s.email || s.staffEmail) {
            callNavigate('orders', { tab: 'all', salesEmail: s.email || s.staffEmail });
          }
        });
        tsCard.appendChild(row);
      });
    }
    topSalesSec.appendChild(tsCard);
    root.appendChild(topSalesSec);

    // Top khách hàng trung thành
    root.appendChild(renderLoyalCustomersSection(data?.topLoyalCustomers || [], false));
  }

  function renderLoyalCustomersSection(listRaw, scopeMine) {
    const custSec = el(doc, 'section', 'ops-r696-section');
    custSec.setAttribute('data-v696-section', 'top_loyal_customers');
    const head = el(doc, 'div', 'ops-r696-sec-head');
    head.appendChild(el(doc, 'h2', 'ops-r696-sec-title', 'Top khách hàng trung thành'));
    const cSel = doc.createElement('select');
    cSel.className = 'ops-r696-sec-select';
    cSel.setAttribute('aria-label', 'Sắp xếp Top khách hàng');
    for (const [val, lbl] of [['revenue', 'Doanh thu'], ['orders', 'Số đơn']]) {
      const o = doc.createElement('option');
      o.value = val;
      o.textContent = lbl;
      if (state.topCustomersSort === val) o.selected = true;
      cSel.appendChild(o);
    }
    cSel.value = state.topCustomersSort;
    cSel.addEventListener('change', () => {
      state.topCustomersSort = cSel.value;
      loadAll();
    });
    head.appendChild(cSel);
    custSec.appendChild(head);

    const card = el(doc, 'div', 'ops-r696-list-card');
    const items = Array.isArray(listRaw) ? listRaw.slice(0, 5) : [];
    if (!items.length) {
      card.appendChild(el(doc, 'div', 'ops-r696-empty', 'Chưa có dữ liệu khách hàng trung thành trong kỳ lọc.'));
    } else {
      items.forEach((c, idx) => {
        const row = doc.createElement('div');
        row.className = 'ops-r696-list-row is-static';
        row.setAttribute('data-loyal-customer-row', String(idx + 1));
        const name = String(c.name || c.customerName || 'Khách hàng');
        const cnt = Math.max(0, Math.round(num(c.orderCount ?? c.ordersCount ?? c.completedOrdersCount, 0)));
        const rev = num(c.revenue ?? c.totalSpend, 0);
        row.append(
          el(doc, 'span', 'ops-r696-row-title', `${name} · ${cnt} đơn`),
          el(doc, 'span', 'ops-r696-row-val is-green', formatVnd(rev))
        );
        if (scopeMine) row.setAttribute('data-scope', 'mine');
        card.appendChild(row);
      });
    }
    custSec.appendChild(card);
    return custSec;
  }

  /* ==================== 2. KE TOAN THUE (Thẻ 33 — IMG_12/IMG_13 & Chốt 11:35) ==================== */
  function formatIsoDateShortVi(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '').trim());
    if (!m) return '';
    return `${m[3]}/${m[2]}/${m[1]}`;
  }

  function sortTaxPriorityItems(rawItems) {
    const list = Array.isArray(rawItems) ? rawItems.slice() : [];
    const rankOf = (it) => {
      const ds = String(it?.dueState || '').trim().toLowerCase();
      const bk = String(it?.vatBucket?.bucket || it?.bucket || '').trim().toLowerCase();
      if (ds === 'overdue' || it?.isOverdue === true) return 0;
      if (ds === 'due_today' || it?.isDueToday === true) return 1;
      if (bk === 'sales_updated' || it?.isSalesUpdated === true || it?.resubmittedAfterReturn === true) return 2;
      if (bk === 'unaccepted') return 3;
      return 4;
    };
    return list.sort((a, b) => {
      const ra = rankOf(a);
      const rb = rankOf(b);
      if (ra !== rb) return ra - rb;
      const da = String(a?.internalDeadline || '9999-12-31');
      const db = String(b?.internalDeadline || '9999-12-31');
      return da.localeCompare(db);
    });
  }

  async function handleExportTaxReport4Tabs(btnEl) {
    if (exportingTaxReport4Tabs) return;
    if (!ctx.client || typeof ctx.client.exportTaxReport4Tabs !== 'function') {
      ctx.onToast?.('Chưa sẵn sàng kết nối API Báo cáo thuế 4 tab.', 'warn');
      return;
    }
    exportingTaxReport4Tabs = true;
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = 'Đang xuất Excel 4 tab...';
    }
    try {
      const range = resolveActiveNavDateRange();
      const res = await ctx.client.exportTaxReport4Tabs({
        period: range.period,
        ym: range.ym,
        dateFrom: range.dateFrom,
        dateTo: range.dateTo,
        branch: state.branch || ''
      });
      if (destroyed) return;
      const tabs = res?.tabs && typeof res.tabs === 'object' ? res.tabs : {};
      const orderStatusRows = Array.isArray(tabs.orderStatusRows)
        ? tabs.orderStatusRows
        : (Array.isArray(res?.orderStatusRows) ? res.orderStatusRows : []);
      const inputInvoiceRows = Array.isArray(tabs.inputInvoiceRows)
        ? tabs.inputInvoiceRows
        : (Array.isArray(res?.inputInvoiceRows) ? res.inputInvoiceRows : []);
      const outputInvoiceRows = Array.isArray(tabs.outputInvoiceRows)
        ? tabs.outputInvoiceRows
        : (Array.isArray(res?.outputInvoiceRows) ? res.outputInvoiceRows : []);
      const periodLabel = String(res?.periodLabel || range.ym || '').trim();
      const fileName = String(res?.fileName || `BaoCaoThue_TimesTravel_${periodLabel.replace(/[^0-9A-Za-z_-]+/g, '_') || 'ky'}.xlsx`).trim();

      const {
        buildTaxReport4TabsXlsx,
        triggerXlsxDownload
      } = await import('../../utils/OpsXlsxBuilder.js');
      const bytes = buildTaxReport4TabsXlsx({
        periodLabel,
        orderStatusRows,
        inputInvoiceRows,
        outputInvoiceRows
      });
      triggerXlsxDownload(bytes, fileName);
      ctx.onToast?.(
        `Đã xuất Báo cáo thuế 4 tab (${orderStatusRows.length} đơn · ${outputInvoiceRows.length} HĐ đầu ra · ${inputInvoiceRows.length} HĐ đầu vào).`,
        'success'
      );
    } catch (err) {
      if (!destroyed) {
        ctx.onToast?.(err?.message || 'Không thể xuất Báo cáo thuế 4 tab.', 'error');
      }
    } finally {
      exportingTaxReport4Tabs = false;
      if (!destroyed && btnEl) {
        btnEl.disabled = false;
        btnEl.textContent = 'Xuất Excel 4 tab';
      }
    }
  }

  function renderTaxInlineReportPanel() {
    const panel = el(doc, 'section', 'ops-tax-report-inline-panel');
    panel.setAttribute('data-tax-report-inline-panel', '1');
    panel.hidden = !taxReportOpen;

    const pHead = el(doc, 'div', 'ops-r696-sec-head');
    const titleWrap = el(doc, 'div', 'ops-r696-row-text');
    titleWrap.append(
      el(doc, 'h2', 'ops-r696-sec-title', 'Báo cáo thuế theo kỳ'),
      el(doc, 'span', 'ops-r696-row-sub', 'Xuất tệp Excel 4 tab: Tình trạng đơn · Tổng hợp · Đầu vào · Đầu ra')
    );
    const closeBtn = el(doc, 'button', 'ops-r696-guide-btn', 'Thu gọn');
    closeBtn.type = 'button';
    closeBtn.setAttribute('data-action', 'close-tax-report-inline');
    closeBtn.addEventListener('click', () => {
      taxReportOpen = false;
      render();
    });
    pHead.append(titleWrap, closeBtn);
    panel.appendChild(pHead);

    const controls = el(doc, 'div', 'ops-tax-report-inline-controls');
    controls.append(
      makeSelect(
        PERIOD_OPTIONS,
        state.period,
        'Kỳ báo cáo thuế',
        'period',
        { onChange: (v) => applyTopPeriodChange(v) }
      ),
      makeSelect(
        BRANCH_FILTER_OPTIONS,
        state.branch,
        'Chi nhánh báo cáo thuế',
        'branch',
        { onChange: (v) => { state.branch = v; loadAll(); } }
      )
    );

    const exportBtn = el(doc, 'button', OPS_TAX_CSS_CLASSES.dashReportBtn, exportingTaxReport4Tabs ? 'Đang xuất Excel 4 tab...' : 'Xuất Excel 4 tab');
    exportBtn.type = 'button';
    exportBtn.setAttribute('data-action', 'export-tax-report-4tabs');
    exportBtn.disabled = exportingTaxReport4Tabs;
    exportBtn.addEventListener('click', () => handleExportTaxReport4Tabs(exportBtn));
    controls.appendChild(exportBtn);

    panel.appendChild(controls);
    renderCustomDateRangeRowIfNeeded(panel);
    return panel;
  }

  function renderTaxAccountantView() {
    const wrap = el(doc, 'div', `${OPS_TAX_CSS_CLASSES.dashWrap} ops-tax70-wrap`);
    wrap.setAttribute('data-tax-dashboard-v33', '1');
    wrap.setAttribute('data-tax-overview-v70', 'true');
    wrap.setAttribute('data-finance-overview-role', 'accountant_tax');

    const activeEnv = String(ctx?.bootstrap?.config?.activeDataEnv || 'live').trim().toLowerCase();
    const isLiveEnv = activeEnv === 'live';
    const envLabel = isLiveEnv ? 'LIVE' : 'PILOT';

    // Desktop sub-header bar ("Dashboard" | "LIVE") & Mobile selector bar ("Dashboard" | "LIVE" | "v")
    const deskBar = el(doc, 'div', 'ops-tax70-desk-bar');
    deskBar.setAttribute('data-finance-topbar', 'role-overview');
    deskBar.append(
      el(doc, 'span', 'ops-tax70-desk-title', 'Dashboard'),
      el(doc, 'span', `ops-tax70-env-pill${isLiveEnv ? '' : ' is-pilot'}`, envLabel)
    );
    wrap.appendChild(deskBar);

    const mobBar = el(doc, 'button', 'ops-tax70-mob-bar');
    mobBar.type = 'button';
    mobBar.setAttribute('data-action', 'tax-mobile-nav-trigger');
    const mobRight = el(doc, 'span', 'ops-tax70-mob-right');
    mobRight.append(
      el(doc, 'span', `ops-tax70-env-pill${isLiveEnv ? '' : ' is-pilot'}`, envLabel),
      el(doc, 'span', '', '\u25be')
    );
    mobBar.append(el(doc, 'span', '', 'Dashboard'), mobRight);
    mobBar.addEventListener('click', () => callNavigate('invoices', { initialSubTab: 'requests' }));
    wrap.appendChild(mobBar);

    // Extract ONLY VAT-safe metrics (STRICT ZERO NET / profit / payment / disbursement / commission / director debt!)
    const kpiData = data?.kpiCards || {};
    const legacyInv = data?.invoiceOverview || {};
    const rec = data?.orderReconciliation || {};
    const priorityRows = sortTaxPriorityItems(data?.priorityToday);

    const pickTaxCount = (val) => {
      if (val === null || val === undefined) return null;
      const n = Number(val);
      return Number.isFinite(n) ? Math.max(0, Math.round(n)) : null;
    };
    const fmtTaxCount = (val) => (val === null ? '\u2014' : String(val).replace(/\B(?=(\d{3})+(?!\d))/g, ','));

    const openAllCount = pickTaxCount(kpiData.openAllPeriodsCount ?? legacyInv.pendingVatRequests);
    const companyUnreqCount = pickTaxCount(rec.companyBankUnrequestedCount ?? legacyInv.missingVatInfoOrders);
    const missingNoCount = pickTaxCount(legacyInv.pendingDocChecks ?? rec.companyBankUnissuedCount);
    const issuedMonthCount = pickTaxCount(legacyInv.issuedInvoices);

    // Row 1: 3 Action Buttons ([Danh sách đơn], [Hóa đơn VAT], [Xuất Excel]) + Dark VIỆC CỦA TÔI Pill
    const row1 = el(doc, 'div', 'ops-tax70-row1');
    const acts = el(doc, 'div', 'ops-tax70-actions');

    const btnOrders = el(doc, 'button', 'ops-tax70-btn is-primary', 'Danh sách đơn');
    btnOrders.type = 'button';
    btnOrders.setAttribute('data-action', 'tax-open-orders');
    btnOrders.addEventListener('click', () => callNavigate('orders', { tab: 'all' }));

    const btnVat = el(doc, 'button', 'ops-tax70-btn', 'Hóa đơn VAT');
    btnVat.type = 'button';
    btnVat.setAttribute('data-action', 'tax-open-vat');
    btnVat.addEventListener('click', () => callNavigate('invoices', { initialSubTab: 'requests' }));

    const btnExcel = el(doc, 'button', 'ops-tax70-btn', exportingTaxReport4Tabs ? 'Đang xuất...' : 'Xuất Excel');
    btnExcel.type = 'button';
    btnExcel.disabled = exportingTaxReport4Tabs;
    btnExcel.setAttribute('data-action', 'export-tax-report-4tabs');
    btnExcel.addEventListener('click', () => handleExportTaxReport4Tabs(btnExcel));

    acts.append(btnOrders, btnVat, btnExcel);

    const tasksPill = el(doc, 'section', 'ops-tax70-tasks-pill');
    tasksPill.setAttribute('data-finance-hero', 'my-tasks');
    const tasksBar = el(doc, 'div', 'ops-tax70-tasks-bar');
    const tasksTxt = el(doc, 'div', 'ops-tax70-tasks-txt');
    tasksTxt.append(
      el(doc, 'span', 'ops-tax70-tasks-kicker', 'VIỆC CỦA TÔI'),
      el(
        doc,
        'span',
        'ops-tax70-tasks-title',
        openAllCount !== null && openAllCount > 0 ? `${openAllCount} việc cần xử lý` : 'Việc cần xử lý'
      )
    );
    const tasksCta = el(
      doc,
      'button',
      'ops-tax70-tasks-cta',
      taxTasksExpanded ? 'Thu gọn \u2039' : 'Mở danh sách \u203a'
    );
    tasksCta.type = 'button';
    tasksCta.setAttribute('data-action', 'toggle-my-tasks');
    tasksCta.addEventListener('click', () => {
      taxTasksExpanded = !taxTasksExpanded;
      render();
    });
    tasksBar.append(tasksTxt, tasksCta);
    tasksPill.appendChild(tasksBar);

    if (taxTasksExpanded) {
      const list = el(doc, 'div', 'ops-tax70-tasks-list');
      if (priorityRows.length > 0) {
        for (const item of priorityRows.slice(0, 6)) {
          const companyOrCust = String(item.companyName || item.customerOrCompanyName || item.guestRepName || 'Hồ sơ VAT').trim();
          const rowBtn = el(doc, 'button', 'ops-tax70-task-item');
          rowBtn.type = 'button';
          rowBtn.setAttribute('data-tax-priority-order', String(item.orderCode || ''));
          rowBtn.append(
            el(doc, 'span', '', `${item.orderCode || ''} \u00b7 ${companyOrCust}`),
            el(doc, 'span', '', `${String(item.vatBucket?.labelVi || item.vatStatusLabel || 'Chờ tiếp nhận')} \u203a`)
          );
          rowBtn.addEventListener('click', () => {
            callNavigate('invoices', {
              initialSubTab: 'requests',
              orderCode: String(item.orderCode || ''),
              requestId: String(item.requestId || '')
            });
          });
          list.appendChild(rowBtn);
        }
      } else {
        const quickLinks = [
          { label: 'Đơn công ty cần rà VAT', val: fmtTaxCount(companyUnreqCount), onClick: () => callNavigate('orders', { hasVatRequest: 'no', vatFilter: 'not_requested', paymentSources: ['company'] }) },
          { label: 'Yêu cầu VAT chưa xử lý', val: fmtTaxCount(openAllCount), onClick: () => callNavigate('invoices', { initialSubTab: 'requests', initialBucket: 'all_open' }) },
          { label: 'Hóa đơn chưa nhập số', val: fmtTaxCount(missingNoCount), onClick: () => callNavigate('invoices', { initialSubTab: 'issued', missingInvoiceNo: true }) }
        ];
        for (const ql of quickLinks) {
          const rowBtn = el(doc, 'button', 'ops-tax70-task-item');
          rowBtn.type = 'button';
          rowBtn.append(el(doc, 'span', '', ql.label), el(doc, 'span', '', `${ql.val} \u203a`));
          rowBtn.addEventListener('click', ql.onClick);
          list.appendChild(rowBtn);
        }
      }
      tasksPill.appendChild(list);
    }

    row1.append(acts, tasksPill);
    wrap.appendChild(row1);

    // Row 2: KẾ TOÁN THUẾ — 4 cards (Desktop 4-col, Mobile 2x2)
    wrap.appendChild(el(doc, 'div', 'ops-tax70-kicker', 'KẾ TOÁN THUẾ'));
    const cardsGrid = el(doc, 'section', 'ops-tax70-cards');
    cardsGrid.setAttribute('data-tax-overview-cards', '4');

    const cardSpecs = [
      {
        key: 'unrequested',
        icon: '=',
        title: 'Chưa yêu cầu',
        sub: 'Đơn cần rà VAT',
        onClick: () => callNavigate('orders', { hasVatRequest: 'no', vatFilter: 'not_requested' })
      },
      {
        key: 'unaccepted',
        icon: '+',
        title: 'Chờ tiếp nhận',
        sub: 'Yêu cầu mới',
        onClick: () => callNavigate('invoices', { initialSubTab: 'requests', initialBucket: 'unaccepted' })
      },
      {
        key: 'returned',
        icon: '%',
        title: 'Chờ bổ sung',
        sub: 'Sales cần bổ sung',
        onClick: () => callNavigate('invoices', { initialSubTab: 'requests', initialBucket: 'returned' })
      },
      {
        key: 'issued',
        icon: '\u203a',
        title: 'Đã xuất VAT',
        sub: 'Tra cứu số hóa đơn',
        onClick: () => callNavigate('invoices', { initialSubTab: 'issued' })
      }
    ];

    for (const c of cardSpecs) {
      const cardBtn = el(doc, 'button', 'ops-tax70-card');
      cardBtn.type = 'button';
      cardBtn.setAttribute('data-tax-card', c.key);
      const top = el(doc, 'div', 'ops-tax70-card-top');
      const left = el(doc, 'div', 'ops-tax70-card-left');
      left.append(
        el(doc, 'span', 'ops-tax70-icon', c.icon),
        el(doc, 'span', 'ops-tax70-card-title', c.title)
      );
      top.append(left, el(doc, 'span', '', '\u203a'));
      cardBtn.append(top, el(doc, 'span', 'ops-tax70-card-sub', c.sub));
      cardBtn.addEventListener('click', c.onClick);
      cardsGrid.appendChild(cardBtn);
    }
    wrap.appendChild(cardsGrid);

    // Row 3: TÌNH HÌNH HÓA ĐƠN VAT (Tháng 12/2026 | Theo kỳ)
    const vatSec = el(doc, 'section', 'ops-r696-section');
    vatSec.setAttribute('data-overview-vat-section', 'true');
    const repHead = el(doc, 'div', 'ops-tax70-rep-head');
    repHead.appendChild(el(doc, 'h2', 'ops-tax70-rep-title', 'TÌNH HÌNH HÓA ĐƠN VAT'));

    const repCtrls = el(doc, 'div', 'ops-tax70-rep-ctrls');
    const monthSel = doc.createElement('select');
    monthSel.className = 'ops-tax70-month-sel';
    monthSel.setAttribute('data-overview-month', 'true');
    monthSel.setAttribute('aria-label', 'Chọn tháng hóa đơn VAT');
    const selectedYm = /^\d{4}-\d{2}$/.test(String(state.ym || '')) ? state.ym : '2026-12';
    for (const yr of [2026, 2027]) {
      for (let m = 1; m <= 12; m += 1) {
        const mm = String(m).padStart(2, '0');
        const val = `${yr}-${mm}`;
        const opt = doc.createElement('option');
        opt.value = val;
        opt.textContent = `Tháng ${mm}/${yr}`;
        if (selectedYm === val) opt.selected = true;
        monthSel.appendChild(opt);
      }
    }
    monthSel.value = selectedYm;
    monthSel.addEventListener('change', () => {
      state.ym = monthSel.value;
      state.period = 'this_month';
      loadAll();
    });
    repCtrls.append(monthSel, el(doc, 'span', 'ops-tax70-scope-pill', 'Theo kỳ'));
    repHead.appendChild(repCtrls);
    vatSec.appendChild(repHead);
    vatSec.appendChild(el(doc, 'div', 'ops-tax70-mob-scope', 'Theo kỳ'));

    const vatRows = [
      {
        key: 'company_unrequested',
        label: 'Đơn công ty cần rà',
        val: fmtTaxCount(companyUnreqCount),
        onClick: () => callNavigate('orders', { hasVatRequest: 'no', vatFilter: 'not_requested', paymentSources: ['company'] })
      },
      {
        key: 'pending_vat',
        label: 'Yêu cầu VAT chưa xử lý',
        val: fmtTaxCount(openAllCount),
        onClick: () => callNavigate('invoices', { initialSubTab: 'requests', initialBucket: 'all_open' })
      },
      {
        key: 'missing_invoice_no',
        label: 'Hóa đơn chưa nhập số',
        val: fmtTaxCount(missingNoCount),
        onClick: () => callNavigate('invoices', { initialSubTab: 'issued', missingInvoiceNo: true })
      },
      {
        key: 'issued_in_month',
        label: 'Đã xuất trong tháng',
        val: fmtTaxCount(issuedMonthCount),
        onClick: () => callNavigate('invoices', { initialSubTab: 'issued', ym: selectedYm })
      }
    ];

    // Desktop 3-column table (Chỉ tiêu | Số liệu | Chi tiết)
    const tblCard = el(doc, 'div', 'ops-tax70-table-card');
    const tbl = el(doc, 'table', 'ops-tax70-table');
    tbl.setAttribute('data-overview-vat-table', 'desktop');
    const thead = doc.createElement('thead');
    const hr = doc.createElement('tr');
    hr.append(el(doc, 'th', '', 'Chỉ tiêu'), el(doc, 'th', 'is-right', 'Số liệu'), el(doc, 'th', 'is-right', 'Chi tiết'));
    thead.appendChild(hr);
    tbl.appendChild(thead);
    const tbody = doc.createElement('tbody');
    for (const r of vatRows) {
      const tr = doc.createElement('tr');
      tr.setAttribute('data-tax-metric', r.key);
      const tdLbl = el(doc, 'td', '', r.label);
      tdLbl.style.fontWeight = '700';
      const tdVal = el(doc, 'td', 'is-right', r.val);
      tdVal.style.fontWeight = '800';
      const tdAct = el(doc, 'td', 'is-right');
      const detBtn = el(doc, 'button', 'ops-tax70-detail-btn', 'Xem chi tiết \u203a');
      detBtn.type = 'button';
      detBtn.addEventListener('click', r.onClick);
      tdAct.appendChild(detBtn);
      tr.append(tdLbl, tdVal, tdAct);
      tbody.appendChild(tr);
    }
    tbl.appendChild(tbody);
    tblCard.appendChild(tbl);
    vatSec.appendChild(tblCard);

    // Mobile 4-row card
    const mobList = el(doc, 'div', 'ops-tax70-mob-list');
    mobList.setAttribute('data-overview-vat-list', 'mobile');
    for (const r of vatRows) {
      const rowBtn = el(doc, 'button', 'ops-tax70-mob-row');
      rowBtn.type = 'button';
      rowBtn.setAttribute('data-tax-mobile-metric', r.key);
      const right = el(doc, 'span', 'ops-tax70-mob-val');
      right.append(el(doc, 'span', '', r.val), el(doc, 'span', '', '\u203a'));
      rowBtn.append(el(doc, 'span', 'ops-tax70-mob-lbl', r.label), right);
      rowBtn.addEventListener('click', r.onClick);
      mobList.appendChild(rowBtn);
    }
    vatSec.appendChild(mobList);

    wrap.appendChild(vatSec);
    root.appendChild(wrap);
  }

  function renderOutsideVoucherQuickBar() {
    const activeEnv = String(ctx?.bootstrap?.config?.activeDataEnv || actor?.dataEnv || 'pilot').trim().toLowerCase();
    if (!canActorCreateOutsideVoucherUi(actor, { dataEnv: activeEnv })) return null;
    const bar = el(doc, 'section', 'ops-r696-outside-voucher-bar');
    bar.setAttribute('data-outside-voucher-quick-actions', 'true');
    bar.appendChild(el(doc, 'span', 'ops-r696-ov-bar-title', 'Lập phiếu thu/chi ngoài đơn'));

    const btns = el(doc, 'div', 'ops-r696-ov-bar-btns');
    const modalHost = doc.getElementById('tt-ops-root') || doc.body;

    const ptBtn = el(doc, 'button', 'ops-r696-ov-btn is-pt', '+ Lập phiếu thu');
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
        dataEnv: activeEnv
      });
    });

    const pcBtn = el(doc, 'button', 'ops-r696-ov-btn is-pc', '+ Lập phiếu chi');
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
        dataEnv: activeEnv
      });
    });

    btns.append(ptBtn, pcBtn);
    bar.appendChild(btns);
    return bar;
  }

  /* ==================== 3. KE TOAN TONG HOP (NV005 — img_05, img_06) ==================== */
  function renderGeneralAccountantView() {
    root.appendChild(renderHeader('Kế toán tổng hợp'));

    // 8 shortcuts (2x4)
    root.appendChild(renderShortcutCard([
      { key: 'reconcile', label: 'Đối soát', icon: 'doc', tone: 'blue', onClick: () => callNavigate('finance', { section: 'reconcile', subTab: 'reconcile_2027' }) },
      { key: 'debts', label: 'Công nợ', icon: 'card', tone: 'green', onClick: () => callNavigate('finance', { section: 'debts', subTab: 'debts' }) },
      { key: 'approve_commissions', label: 'Duyệt hoa hồng', icon: 'bars', tone: 'copper', onClick: () => callNavigate('finance', { subTab: 'commissions', screen: 'commission', status: 'pending', ym: state.ym }) },
      { key: 'monthly_report', label: 'Báo cáo tháng', icon: 'doc', tone: 'purple', onClick: () => callNavigate('finance', { section: 'reports', subTab: 'bi_dashboard' }) },
      { key: 'ptc', label: 'Phiếu thu chờ', icon: 'clock', tone: 'copper', onClick: () => callNavigate('finance', buildFinanceNavParams({ section: 'reconcile', subTab: 'reconcile_2027', mode: 'thuchi', tab: 'PTC', voucherType: 'PTC' }, { includeFundSource: true })) },
      { key: 'pt', label: 'Phiếu thu', icon: 'doc', tone: 'green', onClick: () => callNavigate('finance', buildFinanceNavParams({ section: 'reconcile', subTab: 'reconcile_2027', mode: 'thuchi', tab: 'PT', voucherType: 'PT', direction: 'in' }, { includeFundSource: true })) },
      { key: 'pc', label: 'Phiếu chi', icon: 'card', tone: 'red', onClick: () => callNavigate('finance', buildFinanceNavParams({ section: 'reconcile', subTab: 'reconcile_2027', mode: 'thuchi', tab: 'PC', voucherType: 'PC', direction: 'out' }, { includeFundSource: true })) },
      { key: 'expenses', label: 'Chi phí', icon: 'bars', tone: 'blue', onClick: () => callNavigate('finance', { section: 'payroll_commissions', subTab: 'payroll_multi_period' }) }
    ]));

    // Quick outside-order voucher buttons ONLY for Lan Anh (NV005 / canCreateOutsideVoucher === true)
    const outsideQuickBar = renderOutsideVoucherQuickBar();
    if (outsideQuickBar) root.appendChild(outsideQuickBar);

    // 4 filters
    const filterGrid = el(doc, 'div', 'ops-r696-filters is-4');
    filterGrid.append(
      makeSelect(
        [{ value: 'booked_date', label: 'Ngày đặt' }, { value: 'check_in', label: 'Ngày check-in' }],
        state.dateMode,
        'Chế độ ngày',
        'dateMode',
        { onChange: (v) => { state.dateMode = v; loadAll(); } }
      ),
      makeSelect(
        PERIOD_OPTIONS,
        state.period,
        'Kỳ thống kê',
        'period',
        {
          onChange: (v) => applyTopPeriodChange(v)
        }
      ),
      makeSelect(
        BRANCH_FILTER_OPTIONS,
        state.branch,
        'Chi nhánh',
        'branch',
        { onChange: (v) => { state.branch = v; loadAll(); } }
      ),
      makeSelect(
        FUND_SOURCE_OPTIONS,
        state.fundSource,
        'Nguồn tiền',
        'fundSource',
        { onChange: (v) => { state.fundSource = v; loadAll(); } }
      )
    );
    root.appendChild(filterGrid);
    renderCustomDateRangeRowIfNeeded(root);

    // Đối chiếu tài chính (6 cards)
    const fo = data?.financialOverview || {};
    const foSec = el(doc, 'section', 'ops-r696-section');
    foSec.setAttribute('data-v696-section', 'general_financial_overview');
    const foHead = el(doc, 'div', 'ops-r696-sec-head');
    foHead.append(el(doc, 'h2', 'ops-r696-sec-title', 'Đối chiếu tài chính'), makeRefreshActionBtn());
    foSec.appendChild(foHead);

    const foGrid = el(doc, 'div', 'ops-r696-kpi-grid is-cols-6');
    const projP = num(fo.projectedProfit);
    const realP = num(fo.realizedProfit);
    for (const sp of [
      { key: 'total_receivable', label: 'Tổng phải thu', value: formatVnd(num(fo.totalReceivable)) },
      {
        key: 'confirmed_received',
        label: 'Thực thu đã xác nhận',
        value: formatVnd(num(fo.confirmedReceived)),
        onClick: () => callNavigate('finance', buildFinanceNavParams({
          section: 'reconcile',
          subTab: 'reconcile_2027',
          mode: 'thuchi',
          tab: 'PT',
          voucherType: 'PT',
          direction: 'in'
        }, { includeFundSource: true }))
      },
      {
        key: 'remaining_receivable',
        label: 'Còn phải thu',
        value: formatVnd(num(fo.remainingReceivable)),
        tone: 'copper',
        onClick: () => callNavigate('finance', buildFinanceNavParams({
          section: 'debts',
          subTab: 'customer_supplier_debt',
          mode: 'congno',
          debtSide: 'customer',
          debtTab: 'RECEIVABLE',
          debtType: 'customer_receivable',
          onlyRemainingPositive: true
        }, { includeFundSource: false }))
      },
      {
        key: 'remaining_payable',
        label: 'Còn phải trả NCC',
        value: formatVnd(num(fo.remainingPayable)),
        tone: 'copper',
        onClick: () => callNavigate('finance', buildFinanceNavParams({
          section: 'debts',
          subTab: 'customer_supplier_debt',
          mode: 'congno',
          debtSide: 'supplier',
          debtTab: 'PAYABLE',
          debtType: 'supplier_payable'
        }, { includeFundSource: false }))
      },
      { key: 'projected_profit', label: 'Lợi nhuận dự kiến', value: formatVnd(projP), tone: projP < 0 ? 'red' : 'green' },
      { key: 'realized_profit', label: 'Lợi nhuận thực tế', value: formatVnd(realP), tone: realP < 0 ? 'red' : 'green' }
    ]) {
      foGrid.appendChild(renderKpiCard(sp));
    }
    foSec.appendChild(foGrid);
    root.appendChild(foSec);

    const cancelledCard = buildCancelledSummaryCard(doc, data?.cancelledOrdersSummary, { showPaid: true });
    if (cancelledCard) root.appendChild(cancelledCard);

    // Chi phí & lợi nhuận (2 cards + amber warning bar)
    const cp = data?.costAndProfit || {};
    const cpSec = el(doc, 'section', 'ops-r696-section');
    cpSec.setAttribute('data-v696-section', 'cost_and_profit');
    const cpHead = el(doc, 'div', 'ops-r696-sec-head');
    cpHead.append(
      el(doc, 'h2', 'ops-r696-sec-title', 'Chi phí & lợi nhuận'),
      makeLinkActionBtn('Báo cáo >', () => callNavigate('finance', { section: 'reports', subTab: 'bi_dashboard' }))
    );
    cpSec.appendChild(cpHead);
    const cpGrid = el(doc, 'div', 'ops-r696-kpi-grid');
    const afterOp = num(cp.realizedProfitAfterOpEx);
    cpGrid.append(
      renderKpiCard({ key: 'operating_expense', label: 'Chi phí vận hành', value: formatVnd(num(cp.operatingExpense)) }),
      renderKpiCard({ key: 'realized_after_opex', label: 'LN thực tế sau CP', value: formatVnd(afterOp), tone: afterOp < 0 ? 'red' : 'green' })
    );
    cpSec.appendChild(cpGrid);
    const missNet = Math.max(0, Math.round(num(cp.missingNetOrdersCount)));
    const unalloc = Math.max(0, Math.round(num(cp.unallocatedCount)));
    if (missNet > 0 || unalloc > 0) {
      cpSec.appendChild(renderWarningBar(
        `${missNet} đơn thiếu NET · ${unalloc} khoản chờ phân bổ`,
        () => callNavigate('finance', { section: 'reconcile', subTab: 'reconcile_2027' })
      ));
    }
    root.appendChild(cpSec);

    // Công nợ (4 rows incl. Công nợ Giám đốc · Xem sổ riêng)
    const debts = data?.debts || {};
    const debtSec = el(doc, 'section', 'ops-r696-section');
    debtSec.setAttribute('data-v696-section', 'general_debts');
    const debtHead = el(doc, 'div', 'ops-r696-sec-head');
    debtHead.append(
      el(doc, 'h2', 'ops-r696-sec-title', 'Công nợ'),
      makeLinkActionBtn('Chi tiết >', () => callNavigate('finance', { section: 'debts', subTab: 'debts' }))
    );
    debtSec.appendChild(debtHead);
    const debtCard = el(doc, 'div', 'ops-r696-list-card');
    for (const dRow of [
      {
        key: 'customer_receivable',
        label: 'Phải thu khách',
        right: formatVnd(num(debts.customerReceivable)),
        onClick: () => callNavigate('finance', buildFinanceNavParams({
          section: 'debts',
          subTab: 'customer_supplier_debt',
          mode: 'congno',
          debtSide: 'customer',
          debtTab: 'RECEIVABLE',
          debtType: 'customer_receivable',
          onlyRemainingPositive: true
        }, { includeFundSource: false }))
      },
      {
        key: 'supplier_payable',
        label: 'Phải trả NCC',
        right: formatVnd(num(debts.supplierPayable)),
        onClick: () => callNavigate('finance', buildFinanceNavParams({
          section: 'debts',
          subTab: 'customer_supplier_debt',
          mode: 'congno',
          debtSide: 'supplier',
          debtTab: 'PAYABLE',
          debtType: 'supplier_payable'
        }, { includeFundSource: false }))
      },
      {
        key: 'staff_advance',
        label: 'Tạm ứng nhân viên',
        right: formatVnd(num(debts.staffAdvance)),
        onClick: () => callNavigate('finance', { section: 'debts', subTab: 'debts', debtType: 'staff_advance' })
      },
      {
        key: 'director_debt',
        label: 'Công nợ Giám đốc',
        right: 'Xem sổ riêng',
        onClick: () => callNavigate('finance', { section: 'congno', subTab: 'director_debt' })
      }
    ]) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'ops-r696-list-row';
      btn.setAttribute('data-debt-row', dRow.key);
      btn.append(
        el(doc, 'span', 'ops-r696-row-title', dRow.label),
        el(doc, 'span', 'ops-r696-row-val is-green', dRow.right)
      );
      btn.addEventListener('click', () => dRow.onClick());
      debtCard.appendChild(btn);
    }
    debtSec.appendChild(debtCard);
    root.appendChild(debtSec);

    // Công việc cuối kỳ (5 rows)
    const pe = data?.periodEndTasks || {};
    const peSec = el(doc, 'section', 'ops-r696-section');
    peSec.setAttribute('data-v696-section', 'period_end_tasks');
    const peHead = el(doc, 'div', 'ops-r696-sec-head');
    peHead.append(
      el(doc, 'h2', 'ops-r696-sec-title', 'Công việc cuối kỳ'),
      makeLinkActionBtn('Báo cáo >', () => callNavigate('finance', { section: 'reports', subTab: 'bi_dashboard' }))
    );
    peSec.appendChild(peHead);
    const peCard = el(doc, 'div', 'ops-r696-list-card');
    for (const task of [
      { key: 'pending_reconcile', label: 'Phiếu thu chờ đối soát', count: Math.max(0, Math.round(num(pe.pendingReconcileReceipts))), onClick: () => callNavigate('finance', { section: 'reconcile', subTab: 'reconcile_2027' }) },
      { key: 'unallocated', label: 'Khoản chưa phân bổ', count: Math.max(0, Math.round(num(pe.unallocatedItems))), onClick: () => callNavigate('finance', { section: 'reconcile', subTab: 'reconcile_2027', todoFilter: 'unallocated' }) },
      { key: 'missing_net', label: 'Đơn thiếu NET', count: Math.max(0, Math.round(num(pe.missingNetOrders))), onClick: () => callNavigate('orders', { tab: 'all', netFilter: 'missing_net' }) },
      { key: 'pending_comm', label: 'Đơn chờ duyệt hoa hồng', count: Math.max(0, Math.round(num(pe.pendingCommissionApproval))), onClick: () => callNavigate('finance', { subTab: 'commissions', status: 'pending', ym: state.ym }) },
      { key: 'unclassified_exp', label: 'Chi phí chờ phân loại', count: Math.max(0, Math.round(num(pe.unclassifiedExpenses))), onClick: () => callNavigate('finance', { section: 'payroll_commissions', subTab: 'payroll_multi_period' }) }
    ]) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'ops-r696-list-row';
      btn.setAttribute('data-period-end-task', task.key);
      btn.append(
        el(doc, 'span', 'ops-r696-row-title is-regular', task.label),
        el(doc, 'span', 'ops-r696-count-pill', String(task.count))
      );
      btn.addEventListener('click', () => task.onClick());
      peCard.appendChild(btn);
    }
    peSec.appendChild(peCard);
    root.appendChild(peSec);

    // Báo cáo & chốt kỳ (3 rows)
    const rcSec = el(doc, 'section', 'ops-r696-section');
    rcSec.setAttribute('data-v696-section', 'reports_and_closing');
    const rcHead = el(doc, 'div', 'ops-r696-sec-head');
    rcHead.append(
      el(doc, 'h2', 'ops-r696-sec-title', 'Báo cáo & chốt kỳ'),
      makeLinkActionBtn('Chi tiết >', () => callNavigate('finance', { section: 'reports', subTab: 'bi_dashboard' }))
    );
    rcSec.appendChild(rcHead);
    const rcCard = el(doc, 'div', 'ops-r696-list-card');
    for (const rSpec of [
      { key: 'mau6', label: 'Báo cáo tháng (Mẫu 6)', action: 'Xem >', onClick: () => callNavigate('finance', { section: 'reports', subTab: 'bi_dashboard' }) },
      { key: 'branch_reconcile', label: 'Đối chiếu theo chi nhánh / trụ sở', action: 'Xem >', onClick: () => callNavigate('finance', { section: 'reports', subTab: 'report_2027_dp' }) },
      { key: 'close_period', label: 'Chốt kỳ sau khi đã đối soát', action: 'Kiểm tra >', onClick: () => callNavigate('finance', { section: 'reconcile', subTab: 'reconcile_2027', action: 'close_period' }) }
    ]) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'ops-r696-list-row';
      btn.setAttribute('data-report-closing-row', rSpec.key);
      btn.append(
        el(doc, 'span', 'ops-r696-row-title', rSpec.label),
        el(doc, 'span', 'ops-r696-row-val is-copper', rSpec.action)
      );
      btn.addEventListener('click', () => rSpec.onClick());
      rcCard.appendChild(btn);
    }
    rcSec.appendChild(rcCard);
    root.appendChild(rcSec);
  }

  /* ==================== 4. KE TOAN THANH TOAN (NV007 — img_07, img_08) ==================== */
  function renderPaymentAccountantView() {
    root.appendChild(renderHeader('Kế toán thanh toán'));

    // 8 shortcuts (2x4)
    root.appendChild(renderShortcutCard([
      { key: 'payable_ncc', label: 'Phải trả NCC', icon: 'card', tone: 'blue', onClick: () => callNavigate('finance', { section: 'debts', subTab: 'debts', debtType: 'supplier_payable' }) },
      { key: 'due_today', label: 'Đến hạn', icon: 'calendar', tone: 'copper', onClick: () => callNavigate('orders', { tab: 'all', todoFilter: 'payment_due_today', branch: state.branch }) },
      { key: 'overdue', label: 'Quá hạn', icon: 'clock', tone: 'red', onClick: () => callNavigate('orders', { tab: 'all', todoFilter: 'payment_overdue', branch: state.branch }) },
      { key: 'supplier_funds', label: 'Quỹ NCC', icon: 'home', tone: 'green', onClick: () => callNavigate('suppliers', { subview: 'fund_voucher', branch: state.branch }) },
      { key: 'ptc', label: 'Phiếu thu chờ', icon: 'clock', tone: 'copper', onClick: () => callNavigate('finance', buildFinanceNavParams({ section: 'reconcile', subTab: 'reconcile_2027', mode: 'thuchi', tab: 'PTC', voucherType: 'PTC' }, { includeFundSource: true })) },
      { key: 'pt', label: 'Phiếu thu', icon: 'doc', tone: 'green', onClick: () => callNavigate('finance', buildFinanceNavParams({ section: 'reconcile', subTab: 'reconcile_2027', mode: 'thuchi', tab: 'PT', voucherType: 'PT', direction: 'in' }, { includeFundSource: true })) },
      { key: 'pc', label: 'Phiếu chi', icon: 'card', tone: 'red', onClick: () => callNavigate('finance', buildFinanceNavParams({ section: 'reconcile', subTab: 'reconcile_2027', mode: 'thuchi', tab: 'PC', voucherType: 'PC', direction: 'out' }, { includeFundSource: true })) },
      { key: 'bank_reconcile', label: 'Đối soát NH', icon: 'doc', tone: 'purple', onClick: () => callNavigate('finance', { subTab: 'vouchers', view: 'bank_reconcile' }) }
    ]));

    // 2 filters
    const filterGrid = el(doc, 'div', 'ops-r696-filters');
    filterGrid.append(
      makeSelect(
        [{ value: 'payment_due', label: 'Hạn thanh toán' }, { value: 'booked_date', label: 'Ngày đặt' }],
        state.dateMode,
        'Chế độ lọc hạn',
        'dateMode',
        { onChange: (v) => { state.dateMode = v; loadAll(); } }
      ),
      makeSelect(
        BRANCH_FILTER_OPTIONS,
        state.branch,
        'Chi nhánh',
        'branch',
        { onChange: (v) => { state.branch = v; loadAll(); } }
      )
    );
    root.appendChild(filterGrid);

    // Thanh toán nhà cung cấp (4 cards + amber warning bar)
    const sp = data?.supplierPayments || {};
    const paySec = el(doc, 'section', 'ops-r696-section');
    paySec.setAttribute('data-v696-section', 'supplier_payments');
    const payHead = el(doc, 'div', 'ops-r696-sec-head');
    payHead.append(el(doc, 'h2', 'ops-r696-sec-title', 'Thanh toán nhà cung cấp'), makeRefreshActionBtn());
    paySec.appendChild(payHead);

    const payGrid = el(doc, 'div', 'ops-r696-kpi-grid is-cols-4');
    for (const c of [
      { key: 'remaining_payable', label: 'Còn phải trả NCC', value: formatVnd(num(sp.remainingPayable)), sub: `${Math.max(0, Math.round(num(sp.remainingCount)))} khoản` },
      { key: 'due_today', label: 'Đến hạn hôm nay', value: formatVnd(num(sp.dueTodayAmount)), tone: 'copper', sub: `${Math.max(0, Math.round(num(sp.dueTodayCount)))} khoản` },
      { key: 'overdue', label: 'Quá hạn', value: formatVnd(num(sp.overdueAmount)), tone: 'red', sub: `${Math.max(0, Math.round(num(sp.overdueCount)))} khoản` },
      { key: 'due_7d', label: 'Sắp đến hạn (7 ngày)', value: formatVnd(num(sp.dueNext7DaysAmount)), tone: 'copper', sub: `${Math.max(0, Math.round(num(sp.dueNext7DaysCount)))} khoản` }
    ]) {
      payGrid.appendChild(renderKpiCard(c));
    }
    paySec.appendChild(payGrid);

    const laterCnt = Math.max(0, Math.round(num(sp.laterOrNoDueCount)));
    paySec.appendChild(renderWarningBar(`Còn ${laterCnt} khoản hạn xa hơn hoặc chưa có hạn.`));
    root.appendChild(paySec);

    // Ưu tiên thanh toán
    const prioSec = el(doc, 'section', 'ops-r696-section');
    prioSec.setAttribute('data-v696-section', 'payment_priorities');
    const prioHead = el(doc, 'div', 'ops-r696-sec-head');
    prioHead.append(
      el(doc, 'h2', 'ops-r696-sec-title', 'Ưu tiên thanh toán'),
      makeLinkActionBtn('Xem tất cả >', () => callNavigate('orders', { tab: 'all', todoFilter: 'payment_overdue', branch: state.branch }))
    );
    prioSec.appendChild(prioHead);
    const prioCard = el(doc, 'div', 'ops-r696-list-card');
    const prios = Array.isArray(data?.paymentPriorities) ? data.paymentPriorities.slice(0, 10) : [];
    if (!prios.length) {
      prioCard.appendChild(el(doc, 'div', 'ops-r696-empty', 'Không có khoản thanh toán quá hạn hoặc đến hạn gấp.'));
    } else {
      for (const item of prios) {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'ops-r696-list-row';
        btn.setAttribute('data-priority-order', String(item.orderCode || ''));
        const txt = el(doc, 'div', 'ops-r696-row-text');
        txt.append(
          el(doc, 'span', 'ops-r696-row-title', `${item.supplierName || 'NCC'} · ${item.orderCode || ''}`),
          el(doc, 'span', 'ops-r696-row-sub', item.dueLabel || item.dueDate || '')
        );
        btn.append(
          txt,
          el(doc, 'span', `ops-r696-row-val ${item.isOverdue ? 'is-red' : 'is-copper'}`, formatVnd(num(item.amount)))
        );
        btn.addEventListener('click', () => {
          if (item.orderCode && typeof ctx.onOpenOrderDetail === 'function') {
            ctx.onOpenOrderDetail(item.orderCode);
          } else {
            callNavigate('orders', { tab: 'all', q: item.orderCode || '' });
          }
        });
        prioCard.appendChild(btn);
      }
    }
    prioSec.appendChild(prioCard);
    root.appendChild(prioSec);

    // Dòng tiền thực tế (4 cards)
    const cf = data?.actualCashflow || {};
    const cfSec = el(doc, 'section', 'ops-r696-section');
    cfSec.setAttribute('data-v696-section', 'actual_cashflow');
    const cfHead = el(doc, 'div', 'ops-r696-sec-head');
    cfHead.appendChild(el(doc, 'h2', 'ops-r696-sec-title', 'Dòng tiền thực tế'));
    const cfSel = doc.createElement('select');
    cfSel.className = 'ops-r696-sec-select';
    cfSel.setAttribute('aria-label', 'Kỳ dòng tiền thực tế');
    for (const [val, lbl] of [['this_month', 'Tháng này'], ['last_month', 'Tháng trước'], ['this_year', 'Năm nay']]) {
      const o = doc.createElement('option');
      o.value = val;
      o.textContent = lbl;
      if (state.cashflowPeriod === val) o.selected = true;
      cfSel.appendChild(o);
    }
    cfSel.value = state.cashflowPeriod;
    cfSel.addEventListener('change', () => {
      state.cashflowPeriod = cfSel.value;
      state.period = cfSel.value;
      state.calendarPinned = false;
      loadAll();
    });
    cfHead.appendChild(cfSel);
    cfSec.appendChild(cfHead);

    const cfGrid = el(doc, 'div', 'ops-r696-kpi-grid is-cols-4');
    for (const c of [
      {
        key: 'confirmed_received',
        label: 'Thực thu đã xác nhận',
        value: formatVnd(num(cf.confirmedReceived)),
        tone: 'green',
        onClick: () => callNavigate('finance', buildFinanceNavParams({
          section: 'reconcile',
          subTab: 'reconcile_2027',
          mode: 'thuchi',
          tab: 'PT',
          voucherType: 'PT',
          direction: 'in'
        }, { includeFundSource: true }))
      },
      {
        key: 'confirmed_paid',
        label: 'Thực chi đã xác nhận',
        value: formatVnd(num(cf.confirmedPaid)),
        onClick: () => callNavigate('finance', buildFinanceNavParams({
          section: 'reconcile',
          subTab: 'reconcile_2027',
          mode: 'thuchi',
          tab: 'PC',
          voucherType: 'PC',
          direction: 'out',
          pcStatus: 'PAID'
        }, { includeFundSource: true }))
      },
      { key: 'pending_reconcile_cash', label: 'Tiền chờ đối soát', value: formatVnd(num(cf.pendingReconcileCash)), tone: 'copper' },
      { key: 'pending_disbursement', label: 'Phiếu chi chờ xử lý', value: `${Math.max(0, Math.round(num(cf.pendingDisbursementCount)))} phiếu`, tone: 'copper' }
    ]) {
      cfGrid.appendChild(renderKpiCard(c));
    }
    cfSec.appendChild(cfGrid);
    root.appendChild(cfSec);

    // Nguồn tiền (4 chips: TK Công ty, TK PL, TK NTS, Nguồn khác)
    const fsSec = el(doc, 'section', 'ops-r696-section');
    fsSec.setAttribute('data-v696-section', 'fund_sources');
    const fsHead = el(doc, 'div', 'ops-r696-sec-head');
    fsHead.append(
      el(doc, 'h2', 'ops-r696-sec-title', 'Nguồn tiền'),
      makeLinkActionBtn('Chi tiết >', () => callNavigate('finance', { subTab: 'vouchers' }))
    );
    fsSec.appendChild(fsHead);
    const fsCard = el(doc, 'div', 'ops-r696-card ops-r696-fund-grid');
    for (const chip of [
      { code: 'COMPANY_BANK', label: 'TK Công ty' },
      { code: 'PL_ACCOUNT', label: 'TK PL' },
      { code: 'NTS_ACCOUNT', label: 'TK NTS' },
      { code: 'OTHER_SOURCE', label: 'Nguồn khác' }
    ]) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'ops-r696-fund-chip';
      btn.setAttribute('data-fund-source-chip', chip.code);
      btn.append(el(doc, 'span', '', chip.label), el(doc, 'span', 'ops-r696-fund-arrow', '>'));
      btn.addEventListener('click', () => callNavigate('finance', { subTab: 'vouchers', fundAccountGroup: chip.code }));
      fsCard.appendChild(btn);
    }
    fsSec.appendChild(fsCard);
    root.appendChild(fsSec);

    // Cần xử lý (3 rows)
    const aq = data?.actionQueue || {};
    const todoSec = el(doc, 'section', 'ops-r696-section');
    todoSec.setAttribute('data-v696-section', 'payment_action_queue');
    const todoHead = el(doc, 'div', 'ops-r696-sec-head');
    todoHead.append(
      el(doc, 'h2', 'ops-r696-sec-title', 'Cần xử lý'),
      makeLinkActionBtn('Xem tất cả >', () => callNavigate('finance', { subTab: 'vouchers' }))
    );
    todoSec.appendChild(todoHead);
    const todoCard = el(doc, 'div', 'ops-r696-list-card');
    for (const r of [
      { key: 'payment_requests', label: 'Yêu cầu thanh toán NCC', count: Math.max(0, Math.round(num(aq.paymentRequests))), onClick: () => callNavigate('finance', { subTab: 'vouchers', voucherType: 'PC' }) },
      { key: 'unreconciled_unc', label: 'UNC / tiền về chưa đối soát', count: Math.max(0, Math.round(num(aq.unreconciledUnc))), onClick: () => callNavigate('finance', { subTab: 'vouchers', voucherType: 'PTC' }) },
      { key: 'missing_due_date', label: 'Thiếu hạn thanh toán', count: Math.max(0, Math.round(num(aq.missingDueDate))), onClick: () => callNavigate('orders', { tab: 'all', todoFilter: 'missing_payment_due' }) }
    ]) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'ops-r696-list-row';
      btn.setAttribute('data-action-queue-item', r.key);
      btn.append(
        el(doc, 'span', 'ops-r696-row-title is-regular', r.label),
        el(doc, 'span', 'ops-r696-count-pill', String(r.count))
      );
      btn.addEventListener('click', () => r.onClick());
      todoCard.appendChild(btn);
    }
    todoSec.appendChild(todoCard);
    root.appendChild(todoSec);

    // Quỹ NCC (3 rows)
    const sf = data?.supplierFunds || {};
    const sfSec = el(doc, 'section', 'ops-r696-section');
    sfSec.setAttribute('data-v696-section', 'supplier_funds');
    const sfHead = el(doc, 'div', 'ops-r696-sec-head');
    sfHead.append(
      el(doc, 'h2', 'ops-r696-sec-title', 'Quỹ NCC'),
      makeLinkActionBtn('Chi tiết >', () => callNavigate('suppliers', { subview: 'fund_voucher' }))
    );
    sfSec.appendChild(sfHead);
    const sfCard = el(doc, 'div', 'ops-r696-list-card');
    for (const r of [
      { key: 'prepaid_balance', label: 'Quỹ trả trước', val: formatVnd(num(sf.prepaidBalance)) },
      { key: 'active_vouchers', label: 'Voucher còn sử dụng', val: `${Math.max(0, Math.round(num(sf.activeVouchersCount)))} mã` },
      { key: 'incomplete_allocations', label: 'Phân bổ chưa hoàn tất', val: `${Math.max(0, Math.round(num(sf.incompleteAllocationsCount)))} đơn` }
    ]) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'ops-r696-list-row';
      btn.setAttribute('data-supplier-fund-row', r.key);
      btn.append(
        el(doc, 'span', 'ops-r696-row-title', r.label),
        el(doc, 'span', 'ops-r696-row-val is-green', r.val)
      );
      btn.addEventListener('click', () => callNavigate('suppliers', { subview: 'fund_voucher' }));
      sfCard.appendChild(btn);
    }
    sfSec.appendChild(sfCard);
    root.appendChild(sfSec);
  }

  /* ==================== 5. SALES (img_09, img_10, Chot [1.1]) ==================== */
  function renderSalesView() {
    const actorName = String(actor.name || actor.displayName || '').trim();
    const actorBr = formatBranchShortLabel(actor.branchCode || '', actor.branchLabel || '');
    const subParts = ['Sales'];
    if (actorName && actorName.toLowerCase() !== 'sales') subParts.push(actorName);
    if (actorBr) subParts.push(actorBr);
    root.appendChild(renderHeader(subParts.join(' · ')));

    // 8 shortcuts (2x4)
    root.appendChild(renderShortcutCard([
      { key: 'ctv_requests', label: 'Yêu cầu CTV', icon: 'users', tone: 'purple', onClick: () => callNavigate('orders', { tab: 'ctv_requests', orderType: 'CTV_REQUESTS' }) },
      { key: 'quotes', label: 'Báo giá', icon: 'doc', tone: 'blue', onClick: () => callNavigate('orders', { tab: 'ctv_requests', orderType: 'CTV_REQUESTS', category: 'quote' }) },
      { key: 'create_order', label: 'Tạo đơn', icon: 'plus', tone: 'copper', onClick: () => callNavigate('quick-order', {}) },
      { key: 'customers', label: 'Khách hàng', icon: 'users', tone: 'green', onClick: () => callNavigate('orders', { tab: 'all', scope: 'mine' }) },
      { key: 'commissions', label: 'Hoa hồng', icon: 'card', tone: 'copper', onClick: () => callNavigate('finance', { subTab: 'commissions', screen: 'commission', ym: state.ym }) },
      { key: 'kpi', label: 'KPI', icon: 'bars', tone: 'green', onClick: () => callNavigate('finance', { subTab: 'commissions', screen: 'kpi', ym: state.ym }) },
      { key: 'debts', label: 'Công nợ', icon: 'card', tone: 'blue', onClick: () => callNavigate('orders', { tab: 'all', todoFilter: 'unpaid', scope: 'mine' }) },
      { key: 'loyalty', label: 'Điểm thưởng', icon: 'clock', tone: 'purple', onClick: () => callNavigate('loyalty', {}) }
    ]));

    // 2 filters
    const filterGrid = el(doc, 'div', 'ops-r696-filters');
    filterGrid.append(
      makeSelect(
        [{ value: 'booked_date', label: 'Ngày đặt' }, { value: 'check_in', label: 'Ngày khởi hành' }],
        state.dateMode,
        'Chế độ ngày',
        'dateMode',
        { onChange: (v) => { state.dateMode = v; loadAll(); } }
      ),
      makeSelect(
        PERIOD_OPTIONS,
        state.period,
        'Kỳ thống kê',
        'period',
        {
          onChange: (v) => applyTopPeriodChange(v)
        }
      )
    );
    root.appendChild(filterGrid);
    renderCustomDateRangeRowIfNeeded(root);

    // Kết quả kinh doanh (6 cards — strictly personal)
    const sr = data?.selfResults || {};
    const resSec = el(doc, 'section', 'ops-r696-section');
    resSec.setAttribute('data-v696-section', 'sales_results');
    const resHead = el(doc, 'div', 'ops-r696-sec-head');
    resHead.append(el(doc, 'h2', 'ops-r696-sec-title', 'Kết quả kinh doanh'), makeRefreshActionBtn());
    resSec.appendChild(resHead);

    const resGrid = el(doc, 'div', 'ops-r696-kpi-grid is-cols-6');
    const projP = num(sr.projectedProfit);
    const realP = num(sr.realizedProfit);
    for (const c of [
      { key: 'sales_revenue', label: 'Doanh thu', value: formatVnd(num(sr.revenue)), onClick: () => callNavigate('orders', { tab: 'all', scope: 'mine' }) },
      { key: 'sales_received', label: 'Đã thu', value: formatVnd(num(sr.received)), tone: 'green', onClick: () => callNavigate('orders', { tab: 'all', scope: 'mine' }) },
      { key: 'sales_remaining', label: 'Còn phải thu', value: formatVnd(num(sr.remainingReceivable)), tone: 'copper', onClick: () => callNavigate('orders', { tab: 'all', todoFilter: 'unpaid', scope: 'mine' }) },
      { key: 'sales_orders', label: 'Đơn hàng', value: `${Math.max(0, Math.round(num(sr.ordersCount)))} đơn`, onClick: () => callNavigate('orders', { tab: 'all', scope: 'mine' }) },
      { key: 'sales_projected_profit', label: 'Lợi nhuận dự kiến', value: formatVnd(projP), tone: projP < 0 ? 'red' : 'green' },
      { key: 'sales_realized_profit', label: 'Lợi nhuận thực tế', value: formatVnd(realP), tone: realP < 0 ? 'red' : 'green' }
    ]) {
      resGrid.appendChild(renderKpiCard(c));
    }
    resSec.appendChild(resGrid);
    root.appendChild(resSec);

    const cancelledCard = buildCancelledSummaryCard(doc, data?.cancelledOrdersSummary, { showPaid: false });
    if (cancelledCard) root.appendChild(cancelledCard);

    // Tiến độ KPI tháng
    const kp = data?.kpiProgress || {};
    const hasKpi = kp.pct !== null && kp.pct !== undefined && Number.isFinite(Number(kp.pct)) && (kp.targetVnd === undefined || kp.targetVnd === null || Number(kp.targetVnd) > 0);
    const kpiPct = hasKpi ? Math.max(0, Math.round(Number(kp.pct))) : 0;

    const kpiSec = el(doc, 'section', 'ops-r696-section');
    kpiSec.setAttribute('data-v696-section', 'sales_kpi_progress');
    const kpiHead = el(doc, 'div', 'ops-r696-sec-head');
    kpiHead.append(
      el(doc, 'h2', 'ops-r696-sec-title', 'Tiến độ KPI tháng'),
      makeLinkActionBtn('Chi tiết >', () => callNavigate('finance', { subTab: 'commissions', screen: 'kpi', ym: state.ym }))
    );
    kpiSec.appendChild(kpiHead);
    const kpiCard = el(doc, 'div', 'ops-r696-card');
    const kpHead = el(doc, 'div', 'ops-r696-progress-head');
    kpHead.append(
      el(doc, 'span', 'ops-r696-row-title', 'Tiến độ theo KPI được giao'),
      el(doc, 'span', `ops-r696-row-val ${hasKpi ? 'is-green' : ''}`, hasKpi ? `${kpiPct}%` : 'Chưa giao KPI')
    );
    const kpTrack = el(doc, 'div', 'ops-r696-progress-track');
    const kpFill = el(doc, 'div', 'ops-r696-progress-fill');
    kpFill.style.width = `${Math.min(100, kpiPct)}%`;
    kpTrack.appendChild(kpFill);
    kpiCard.append(kpHead, kpTrack);
    kpiSec.appendChild(kpiCard);
    root.appendChild(kpiSec);

    // Cần xử lý (3 rows)
    const aq = data?.actionQueue || {};
    const todoSec = el(doc, 'section', 'ops-r696-section');
    todoSec.setAttribute('data-v696-section', 'sales_action_queue');
    const todoHead = el(doc, 'div', 'ops-r696-sec-head');
    todoHead.append(
      el(doc, 'h2', 'ops-r696-sec-title', 'Cần xử lý'),
      makeLinkActionBtn('Xem tất cả >', () => callNavigate('orders', { tab: 'all', scope: 'mine' }))
    );
    todoSec.appendChild(todoHead);
    const todoCard = el(doc, 'div', 'ops-r696-list-card');
    for (const r of [
      { key: 'unclaimed_ctv', label: 'Yêu cầu CTV chưa tiếp nhận', count: Math.max(0, Math.round(num(aq.unclaimedCtvRequests))), onClick: () => callNavigate('orders', { tab: 'ctv_requests', orderType: 'CTV_REQUESTS' }) },
      { key: 'pending_code', label: 'Đơn chờ CODE / gửi khách', count: Math.max(0, Math.round(num(aq.pendingCodeOrders))), onClick: () => callNavigate('orders', { tab: 'all', todoFilter: 'waiting_code', scope: 'mine' }) },
      { key: 'missing_net', label: 'Đơn chưa đủ giá NET', count: Math.max(0, Math.round(num(aq.missingNetOrders))), onClick: () => callNavigate('orders', { tab: 'all', netFilter: 'missing_net', scope: 'mine' }) }
    ]) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'ops-r696-list-row';
      btn.setAttribute('data-action-queue-item', r.key);
      btn.append(
        el(doc, 'span', 'ops-r696-row-title is-regular', r.label),
        el(doc, 'span', 'ops-r696-count-plain', String(r.count))
      );
      btn.addEventListener('click', () => r.onClick());
      todoCard.appendChild(btn);
    }
    todoSec.appendChild(todoCard);
    root.appendChild(todoSec);

    // Lịch khởi hành (personal only)
    root.appendChild(renderCalendarSection({
      title: 'Lịch khởi hành',
      calendarObj: data?.departureCalendar || {},
      caption: 'Chạm ngày để mở danh sách đơn.',
      scopeMine: true
    }));

    // Xếp hạng Sales (Chốt [1.1] — STRICTLY 4 personal rank cards, ZERO peer names/IDs/amounts!)
    const ranks = data?.myRanks || {};
    const fmtRank = (val) => {
      const r = Math.round(num(val, 0));
      return r > 0 ? `Hạng ${r}` : 'Chưa có hạng';
    };
    const rankSec = el(doc, 'section', 'ops-r696-section');
    rankSec.setAttribute('data-v696-section', 'sales_personal_ranks');
    const rkHead = el(doc, 'div', 'ops-r696-sec-head');
    rkHead.appendChild(el(doc, 'h2', 'ops-r696-sec-title', 'Xếp hạng Sales'));
    const rkSel = doc.createElement('select');
    rkSel.className = 'ops-r696-sec-select';
    rkSel.setAttribute('aria-label', 'Kỳ xếp hạng Sales');
    for (const [val, lbl] of [['this_month', 'Tháng này'], ['last_month', 'Tháng trước'], ['this_year', 'Năm nay']]) {
      const o = doc.createElement('option');
      o.value = val;
      o.textContent = lbl;
      if (state.salesRankPeriod === val) o.selected = true;
      rkSel.appendChild(o);
    }
    rkSel.value = state.salesRankPeriod;
    rkSel.addEventListener('change', () => {
      state.salesRankPeriod = rkSel.value;
      state.period = rkSel.value;
      state.calendarPinned = false;
      loadAll();
    });
    rkHead.appendChild(rkSel);
    rankSec.appendChild(rkHead);

    const rkGrid = el(doc, 'div', 'ops-r696-kpi-grid');
    for (const rc of [
      { key: 'branch_revenue', label: 'Doanh thu · Chi nhánh', value: fmtRank(ranks.branchRevenueRank), tone: num(ranks.branchRevenueRank) > 0 ? 'copper' : 'muted' },
      { key: 'company_revenue', label: 'Doanh thu · Toàn công ty', value: fmtRank(ranks.companyRevenueRank), tone: num(ranks.companyRevenueRank) > 0 ? 'copper' : 'muted' },
      { key: 'branch_profit', label: 'Lợi nhuận · Chi nhánh', value: fmtRank(ranks.branchProfitRank), tone: num(ranks.branchProfitRank) > 0 ? 'green' : 'muted' },
      { key: 'company_profit', label: 'Lợi nhuận · Toàn công ty', value: fmtRank(ranks.companyProfitRank), tone: num(ranks.companyProfitRank) > 0 ? 'green' : 'muted' }
    ]) {
      rkGrid.appendChild(renderKpiCard({
        label: rc.label,
        value: rc.value,
        tone: rc.tone,
        attrName: 'data-sales-rank-card',
        attrVal: rc.key
      }));
    }
    rankSec.appendChild(rkGrid);
    rankSec.appendChild(el(doc, 'p', 'ops-r696-chart-note', 'Xếp hạng cá nhân theo doanh thu & lợi nhuận thực tế đã thu đủ (không hiển thị số liệu đồng nghiệp).'));
    root.appendChild(rankSec);

    // Top khách hàng trung thành (ONLY this Sales' own customers)
    root.appendChild(renderLoyalCustomersSection(data?.myTopCustomers || [], true));
  }

  function render() {
    if (destroyed) return;
    destroyPeriodPicker();
    root.innerHTML = '';
    root.setAttribute('data-role-key', state.roleKey);

    if (loadError) {
      const box = el(doc, 'div', 'ops-r696-alert-err');
      box.appendChild(el(doc, 'span', '', `Không thể tải Dashboard: ${loadError}`));
      const retry = el(doc, 'button', 'ops-r696-custom-apply', 'Thử lại');
      retry.type = 'button';
      retry.addEventListener('click', () => loadAll());
      box.appendChild(retry);
      root.appendChild(box);
      return;
    }

    if (state.roleKey === V696_DASHBOARD_ROLES.ACCOUNTANT_TAX) {
      renderTaxAccountantView();
    } else if (state.roleKey === V696_DASHBOARD_ROLES.ACCOUNTANT_GENERAL) {
      renderGeneralAccountantView();
    } else if (state.roleKey === V696_DASHBOARD_ROLES.ACCOUNTANT_PAYMENT) {
      renderPaymentAccountantView();
    } else if (state.roleKey === V696_DASHBOARD_ROLES.SALES) {
      renderSalesView();
    } else {
      renderFounderManagerView();
    }
    if (typeof ctx.syncLiveStatusPill === 'function') {
      ctx.syncLiveStatusPill();
    }
  }

  await loadAll();

  return () => {
    destroyed = true;
    if (win && typeof win.removeEventListener === 'function') {
      win.removeEventListener('tt-ops-disbursement-updated', onDisbursementUpdated);
    }
    destroyPeriodPicker();
  };
}
