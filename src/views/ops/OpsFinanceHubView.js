/**
 * Times Travel CTV v6.8.36 — Finance Hub 4-Zone Architecture (#21, #19, #22, #23)
 * File: src/views/ops/OpsFinanceHubView.js
 * Exports:
 *   - FINANCE_HUB_4_ZONES
 *   - canViewDirectorDebtUi(actor)
 *   - classifyDueStatusVn(dueDateIso, nowMs)
 *   - canActorReceivePaymentDueReminder(actor)
 *   - mountOpsFinanceHubView(host, ctx = {}, params = {})
 *   - renderOpsFinanceHubView (alias)
 * Design contract (v6.8.36):
 *   - Exact 4 approved top zones (#21):
 *       1) Đối soát (default/primary; embeds Hóa đơn VAT cleanly as sub-tab without a 5th top zone;
 *          keeps legacy section='invoices' route alias opening Đối soát -> Hóa đơn VAT)
 *       2) Công nợ (embeds Công nợ Giám đốc as dedicated sub-tab visible ONLY to Accountant & Founder;
 *          completely hidden for Sales/CTV)
 *       3) Lương & hoa hồng (Commissions + Web Payroll/Insurance & Multi-period Cost Allocation helper)
 *       4) Báo cáo (strictly READ-ONLY aggregation — ZERO data-entry forms; embeds Quỹ Dự phòng 5 mã DP
 *          & Báo cáo 2027 7 nhóm x 5 cột preview with "Chờ Lan Anh xác nhận công thức chính thức")
 *   - Preserves VIỆC CỦA TÔI hero card, 24h payment due reminder RBAC, VietQR quick filters,
 *     4 account group chips + separated SUPPLIER_FUND_OFFSET chip, and Điểm QR nhân sự table.
 *   - Zero Unicode Emoji (pure inline SVG), Zero external CDN.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
const LAN_ANH_INTERNAL_ACCOUNTANT_EMAIL = 'dieuhanh.timestravel@gmail.com';
import * as OpsXlsxBuilderMod from '../../utils/OpsXlsxBuilder.js';
const {
  buildOpsWorkbookXlsx,
  coerceAccountingNumberCell,
  triggerXlsxDownload
} = OpsXlsxBuilderMod;
import {
  openOutsideVoucherModal,
  canActorCreateOutsideVoucherUi,
  canActorCreateDisbursementProposalUi,
  canActorViewDisbursementSectionUi,
  canActorClassifyCashflowUi,
  mountOpsDisbursementSection,
  mountOpsCashflowClassifySection
} from './OpsOutsideVoucherModal.js';

export const FINANCE_HUB_4_ZONES = Object.freeze([
  Object.freeze({
    id: 'reconcile',
    legacyKey: 'thuchi',
    label: 'Đối soát',
    desc: 'Thu/Chi, đối soát sao kê ngân hàng và Hóa đơn VAT',
    readOnly: false,
    subTabs: Object.freeze([
      Object.freeze({ id: 'reconcile_2027', label: 'Đối soát & Thu/Chi' }),
      Object.freeze({ id: 'vat_invoices', label: 'Hóa đơn VAT', legacyKey: 'invoices' })
    ])
  }),
  Object.freeze({
    id: 'debts',
    legacyKey: 'congno',
    label: 'Công nợ',
    desc: 'Phải thu khách, phải trả NCC và Công nợ Giám đốc (theo quyền)',
    readOnly: false,
    subTabs: Object.freeze([
      Object.freeze({ id: 'customer_supplier_debt', label: 'Công nợ Khách & NCC' }),
      Object.freeze({ id: 'director_debt', label: 'Công nợ Giám đốc', restrictedRoles: Object.freeze(['accountant', 'founder']) })
    ])
  }),
  Object.freeze({
    id: 'payroll_commissions',
    legacyKey: 'commissions',
    label: 'Lương & hoa hồng',
    desc: 'KPI, Lương & Bảo hiểm và Hoa hồng',
    readOnly: false,
    subTabs: Object.freeze([
      Object.freeze({ id: 'commissions', label: 'KPI · Lương · Hoa hồng' })
    ])
  }),
  Object.freeze({
    id: 'reports',
    legacyKey: 'reports',
    label: 'Báo cáo',
    desc: 'Báo cáo tổng hợp 7 nhóm (Tháng/Quý/Năm), Quỹ dự phòng & Sản lượng NCC',
    readOnly: true,
    subTabs: Object.freeze([
      Object.freeze({ id: 'unified_summary', label: 'Báo cáo tổng hợp' }),
      Object.freeze({ id: 'reserve_funds', label: 'Quỹ dự phòng', legacyKey: 'report_2027_dp' }),
      Object.freeze({ id: 'supplier_nights', label: 'Sản lượng NCC', legacyKey: 'hotel_room_nights' })
    ])
  })
]);

export const DEFAULT_RESERVE_FUND_SEED_UI = Object.freeze([
  Object.freeze({ code: 'DP-DULICH', label: 'Du lịch nhân sự', isDefault: true, sortOrder: 1 }),
  Object.freeze({ code: 'DP-YEP', label: 'YEP / Tổng kết năm', isDefault: true, sortOrder: 2 }),
  Object.freeze({ code: 'DP-THUONG', label: 'Thưởng dự kiến', isDefault: true, sortOrder: 3 }),
  Object.freeze({ code: 'DP-PHUCLOI', label: 'Phúc lợi nhân sự', isDefault: true, sortOrder: 4 }),
  Object.freeze({ code: 'DP-KHAC', label: 'Dự phòng khác', isDefault: true, sortOrder: 5 })
]);

const RESERVE_FUND_M02_STYLE_ID = 'ops-reserve-fund-m02-style';
const RESERVE_FUND_M02_CSS = `
.ops-rf-wrap { display: flex; flex-direction: column; gap: 8px; }
.ops-rf-header { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.ops-rf-title-row { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
.ops-rf-title { margin: 0; font-size: 22px; font-weight: 800; color: #164637; letter-spacing: -0.02em; line-height: 1.2; }
.ops-rf-sub { margin: 0; font-size: 13px; color: #64748B; font-weight: 500; }
.ops-rf-picker-wrap { position: relative; display: inline-flex; align-items: center; }
.ops-rf-picker-btn { display: inline-flex; align-items: center; gap: 8px; padding: 7px 12px; border-radius: 10px; border: 1px solid #D9E2EC; background: #FFFFFF; color: #111827; font-size: 13.5px; font-weight: 700; cursor: pointer; white-space: nowrap; }
.ops-rf-picker-btn:hover { border-color: #1B4D3E; }
.ops-rf-picker-menu { position: absolute; right: 0; top: calc(100% + 6px); z-index: 40; min-width: 210px; max-height: 280px; overflow-y: auto; background: #FFFFFF; border: 1px solid #D9E2EC; border-radius: 12px; box-shadow: 0 10px 28px rgba(16, 42, 67, 0.14); padding: 6px; display: flex; flex-direction: column; gap: 2px; }
.ops-rf-picker-opt { width: 100%; text-align: left; border: 0; background: transparent; padding: 8px 10px; border-radius: 8px; font-size: 13.5px; font-weight: 600; color: #102A43; cursor: pointer; }
.ops-rf-picker-opt:hover { background: #F1F5F9; }
.ops-rf-picker-opt.is-active { background: #E6F2EC; color: #164637; font-weight: 700; }
.ops-rf-kpi-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
@media (min-width: 768px) { .ops-rf-kpi-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; } }
.ops-rf-kpi-card { background: #FFFFFF; border: 1px solid #E2E6E1; border-radius: 12px; padding: 8px 11px; display: flex; flex-direction: column; gap: 4px; }
.ops-rf-kpi-card.is-highlight { background: #FFFFFF; border-color: #E2E6E1; }
.ops-rf-kpi-lbl { font-size: 12.5px; color: #64748B; font-weight: 500; }
.ops-rf-kpi-val { font-size: 19px; font-weight: 800; color: #111827; font-variant-numeric: tabular-nums; line-height: 1.2; }
.ops-rf-main-card { background: #FFFFFF; border: 1px solid #E2E6E1; border-radius: 14px; padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; }
.ops-rf-sec-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.ops-rf-sec-title { margin: 0; font-size: 18px; font-weight: 800; color: #164637; }
.ops-rf-sec-right { display: inline-flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.ops-rf-sec-meta { font-size: 12.5px; color: #64748B; font-weight: 500; }
.ops-rf-create-btn { border: 0; background: #1B4D3E; color: #FFFFFF; border-radius: 10px; padding: 8px 16px; font-size: 13.5px; font-weight: 700; cursor: pointer; white-space: nowrap; }
.ops-rf-create-btn:hover { background: #143B2F; }
.ops-rf-desktop-wrap { display: none; overflow: hidden; }
.ops-rf-table { width: 100%; border-collapse: separate; border-spacing: 0; }
.ops-rf-table thead th { text-align: left; font-size: 13px; font-weight: 700; color: #334E44; background: #E5EFE9; padding: 11px 14px; border-bottom: 1px solid #D5E5DC; }
.ops-rf-table thead th:first-child { border-radius: 8px 0 0 8px; }
.ops-rf-table thead th:last-child { border-radius: 0 8px 8px 0; text-align: right; }
.ops-rf-table thead th.is-right { text-align: right; }
.ops-rf-table tbody td { padding: 13px 14px; border-bottom: 1px solid #EDF2EE; font-size: 14px; color: #111827; vertical-align: middle; font-variant-numeric: tabular-nums; }
.ops-rf-table tbody td.is-right { text-align: right; }
.ops-rf-table tbody tr:last-child td { border-bottom: 0; }
.ops-rf-table tbody tr.is-expanded td { background: #E6F2EC; border-bottom-color: #C5DDD0; }
.ops-rf-table tbody tr.is-expanded td:first-child { border-radius: 8px 0 0 8px; }
.ops-rf-table tbody tr.is-expanded td:last-child { border-radius: 0 8px 8px 0; }
.ops-rf-table tbody tr.ops-rf-inline-tr td { padding: 10px 0 12px; border-bottom: 1px solid #EDF2EE; background: transparent; }
.ops-rf-name-btn { border: 0; background: transparent; padding: 0; text-align: left; cursor: pointer; display: inline-flex; flex-direction: column; gap: 2px; color: #111827; }
.ops-rf-name-line { display: inline-flex; align-items: center; gap: 8px; }
.ops-rf-name-btn:hover .ops-rf-name-txt { color: #164637; text-decoration: underline; }
.ops-rf-name-txt { font-size: 14.5px; font-weight: 700; color: #111827; }
.ops-rf-chevron { font-size: 12px; color: #64748B; transition: transform 0.15s ease; display: inline-block; }
.ops-rf-chevron.is-open { transform: rotate(180deg); color: #164637; }
.ops-rf-monthly-sub { font-size: 12px; color: #64748B; font-weight: 500; }
.ops-rf-val-bold { font-weight: 700; color: #111827; }
.ops-rf-val-green { font-weight: 800; color: #164637; }
.ops-rf-val-muted { color: #7B8794; font-weight: 500; }
.ops-rf-val-warn { color: #B45309; font-weight: 700; }
.ops-rf-inline-drawer { position: relative; background: #F3F8F5; border: 1px solid #C5DDD0; border-radius: 12px; padding: 16px 18px; display: flex; flex-direction: column; gap: 12px; box-sizing: border-box; }
.ops-rf-drawer-top-mobile { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.ops-rf-drawer-title { font-size: 15.5px; font-weight: 800; color: #164637; margin: 0; }
.ops-rf-drawer-close { border: 0; background: transparent; color: #64748B; font-size: 19px; line-height: 1; cursor: pointer; width: 28px; height: 28px; border-radius: 6px; display: inline-flex; align-items: center; justify-content: center; }
.ops-rf-drawer-close:hover { background: #E5EFE9; color: #111827; }
.ops-rf-drawer-close-desktop { position: absolute; top: 10px; right: 12px; }
.ops-rf-unsaved-badge { display: inline-flex; align-items: center; padding: 3px 10px; border-radius: 999px; background: #F9ECD2; color: #8A5A00; font-size: 12px; font-weight: 700; white-space: nowrap; }
.ops-rf-drawer-grid { display: grid; grid-template-columns: 1fr; gap: 14px; }
.ops-rf-drawer-left, .ops-rf-drawer-right { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.ops-rf-name-field-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.ops-rf-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; flex: 1; }
.ops-rf-field-lbl { font-size: 12.5px; font-weight: 600; color: #475569; }
.ops-rf-req { color: #9B1D3D; font-weight: 700; }
.ops-rf-input, .ops-rf-select { width: 100%; box-sizing: border-box; border: 1px solid #CBD5E1; border-radius: 9px; padding: 9px 11px; font-size: 14px; font-weight: 700; color: #111827; background: #FFFFFF; font-family: inherit; font-variant-numeric: tabular-nums; }
.ops-rf-input:focus, .ops-rf-select:focus { outline: none; border-color: #1B4D3E; box-shadow: 0 0 0 2px rgba(27, 77, 62, 0.12); }
.ops-rf-budget-period-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.ops-rf-budget-field { grid-column: 1 / -1; }
.ops-rf-split-banner { background: #DFF0E7; border-radius: 10px; padding: 10px 14px; display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.ops-rf-split-left { font-size: 13px; font-weight: 700; color: #111827; }
.ops-rf-split-right { font-size: 14px; font-weight: 800; color: #164637; font-variant-numeric: tabular-nums; }
.ops-rf-after-alloc { display: flex; flex-direction: column; gap: 2px; }
.ops-rf-after-lbl { font-size: 12.5px; color: #64748B; font-weight: 500; }
.ops-rf-after-val { font-size: 17px; font-weight: 800; color: #111827; font-variant-numeric: tabular-nums; }
.ops-rf-preview-title { font-size: 13.5px; font-weight: 800; color: #111827; margin: 0; }
.ops-rf-preview-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; }
.ops-rf-preview-cell { background: #FFFFFF; border: 1px solid #DCE6E0; border-radius: 8px; padding: 6px 8px; min-height: 44px; display: flex; flex-direction: column; justify-content: space-between; gap: 4px; box-sizing: border-box; }
.ops-rf-preview-cell.is-outside { background: #F8FAF9; border-color: #E5ECE8; }
.ops-rf-preview-cell.is-locked { border-color: #C7D2FE; background: #F5F7FF; }
.ops-rf-preview-m { font-size: 11px; font-weight: 600; color: #64748B; display: flex; align-items: center; justify-content: space-between; gap: 4px; }
.ops-rf-preview-v { font-size: 12px; font-weight: 700; color: #111827; text-align: right; font-variant-numeric: tabular-nums; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ops-rf-preview-cell.is-outside .ops-rf-preview-v { color: #94A3B8; font-weight: 500; }
.ops-rf-preview-footer { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.ops-rf-total-line { font-size: 13.5px; font-weight: 700; color: #111827; font-variant-numeric: tabular-nums; display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; }
.ops-rf-total-val { font-weight: 800; color: #164637; }
.ops-rf-drawer-actions { display: flex; align-items: center; gap: 8px; width: 100%; }
.ops-rf-btn-cancel { flex: 0 0 30%; border: 1px solid #CBD5E1; background: #FFFFFF; color: #111827; border-radius: 9px; padding: 9px 14px; font-size: 13.5px; font-weight: 700; cursor: pointer; }
.ops-rf-btn-cancel:hover { background: #F8FAFC; }
.ops-rf-btn-delete { flex: 0 0 auto; border: 1px solid #FECACA; background: #FFF5F5; color: #B91C1C; border-radius: 9px; padding: 9px 12px; font-size: 13.5px; font-weight: 700; cursor: pointer; white-space: nowrap; }
.ops-rf-btn-delete:hover { background: #FEE2E2; border-color: #FCA5A5; }
.ops-rf-btn-delete:disabled { opacity: 0.6; cursor: not-allowed; }
.ops-rf-btn-save { flex: 1; border: 0; background: #1B4D3E; color: #FFFFFF; border-radius: 9px; padding: 9px 18px; font-size: 13.5px; font-weight: 700; cursor: pointer; }
.ops-rf-btn-save:hover { background: #143B2F; }
.ops-rf-btn-save:disabled, .ops-rf-btn-cancel:disabled { opacity: 0.6; cursor: not-allowed; }
.ops-rf-drawer-err { background: #FEF2F2; border: 1px solid #FECACA; color: #B91C1C; border-radius: 9px; padding: 8px 11px; font-size: 12.5px; font-weight: 600; }
.ops-rf-history-link { border: 0; background: transparent; padding: 0; color: #1B4D3E; font-size: 12.5px; font-weight: 700; cursor: pointer; text-decoration: underline; text-align: left; }
.ops-rf-mobile-list { display: flex; flex-direction: column; gap: 8px; }
.ops-rf-m-row { border: 1px solid #E2E6E1; border-radius: 12px; background: #FFFFFF; overflow: hidden; display: flex; flex-direction: column; }
.ops-rf-m-row.is-expanded { border-color: #C5DDD0; }
.ops-rf-m-headbar { padding: 12px 14px; display: flex; align-items: center; justify-content: space-between; gap: 8px; background: #FFFFFF; }
.ops-rf-m-row.is-expanded .ops-rf-m-headbar { background: #E6F2EC; border-bottom: 1px solid #C5DDD0; }
.ops-rf-m-body { padding: 10px 14px 12px; display: flex; flex-direction: column; gap: 8px; }
.ops-rf-m-grid2x2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 14px; }
.ops-rf-m-cell { display: flex; flex-direction: column; gap: 2px; }
.ops-rf-m-cell-lbl { font-size: 12px; color: #64748B; }
.ops-rf-m-cell-val { font-size: 14px; font-weight: 700; color: #111827; font-variant-numeric: tabular-nums; }
.ops-rf-m-cell-val.is-green { color: #164637; font-weight: 800; }
.ops-rf-m-warn-line { font-size: 12.5px; color: #B45309; background: #FEF3C7; border-radius: 8px; padding: 6px 10px; font-weight: 600; }
.ops-rf-footnote { font-size: 12.5px; color: #64748B; line-height: 1.5; margin: 2px 0 0; }
.ops-rf-excel-btn { border: 1px solid #D4DFD9; background: #FFFFFF; color: #164637; border-radius: 10px; padding: 8px 14px; font-size: 13.5px; font-weight: 700; cursor: pointer; white-space: nowrap; }
.ops-rf-excel-btn:hover { border-color: #164637; background: #F4FAF7; }
.ops-rf-mobile-controls { display: flex; align-items: center; gap: 8px; width: 100%; }
.ops-rf-m-grid4 { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px 8px; }
.ops-rf-m-unbudgeted-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 13px; }
.ops-rf-m-chevron { font-size: 16px; font-weight: 800; color: #9F1239; line-height: 1; }
@media (min-width: 1024px) {
  .ops-rf-desktop-wrap { display: block; }
  .ops-rf-mobile-list { display: none; }
  .ops-rf-drawer-grid { grid-template-columns: minmax(290px, 42%) minmax(0, 58%); gap: 18px; align-items: start; }
  .ops-rf-budget-period-grid { grid-template-columns: minmax(120px, 1.4fr) minmax(96px, 1fr) minmax(96px, 1fr); }
  .ops-rf-budget-field { grid-column: auto; }
  .ops-rf-preview-grid { grid-template-columns: repeat(6, minmax(0, 1fr)); }
  .ops-rf-total-line { width: auto; justify-content: flex-start; }
  .ops-rf-drawer-actions { width: auto; justify-content: flex-end; }
  .ops-rf-btn-cancel { flex: 0 0 auto; min-width: 76px; }
  .ops-rf-btn-save { flex: 0 0 auto; min-width: 132px; }
}
@media (max-width: 1023.98px) {
  .ops-rf-wrap { gap: 10px; }
  .ops-rf-title-row { display: none; }
  .ops-rf-header { flex-direction: column; align-items: stretch; gap: 8px; }
  .ops-rf-sec-right.ops-rf-head-controls { width: 100%; display: flex; flex-direction: column; align-items: stretch; gap: 8px; }
  .ops-rf-mobile-controls { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.9fr) minmax(0, 1fr); gap: 8px; }
  .ops-rf-mobile-controls.is-readonly { grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); }
  .ops-rf-picker-wrap { width: 100%; }
  .ops-rf-picker-btn { width: 100%; justify-content: space-between; padding: 8px 10px; font-size: 13px; border-radius: 10px; }
  .ops-rf-excel-btn { width: 100%; padding: 8px 8px; font-size: 13px; text-align: center; }
  .ops-rf-create-btn { width: 100%; padding: 8px 10px; font-size: 13px; background: #9F1239; border-radius: 10px; text-align: center; }
  .ops-rf-create-btn:hover { background: #881337; }
  .ops-rf-kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0; background: #FFFFFF; border: 1px solid #DDE5E0; border-radius: 14px; overflow: hidden; }
  .ops-rf-kpi-card { border: 0; border-radius: 0; padding: 12px 14px; gap: 4px; border-bottom: 1px solid #EDF2EE; }
  .ops-rf-kpi-card:nth-child(3), .ops-rf-kpi-card:nth-child(4) { border-bottom: 0; }
  .ops-rf-kpi-val { font-size: 19px; color: #113B2B; }
  .ops-rf-main-card { background: transparent; border: 0; padding: 0; gap: 8px; }
  .ops-rf-sec-head { padding: 0 2px; }
  .ops-rf-sec-title { font-size: 16px; }
  .ops-rf-m-headbar { padding: 11px 13px 6px; }
  .ops-rf-m-body { padding: 0 13px 11px; }
  .ops-rf-m-cell-lbl { font-size: 11.5px; }
  .ops-rf-m-cell-val { font-size: 12.5px; }
}
/* v6.11.65 Item #12 + v6.11.69 Unified Mobile Finance Shell + v6.11.79 Rev2 Finance UI */
.ops-fin-unified-bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: nowrap; background: #FFFFFF; border: 1px solid #DDE5E0; border-radius: 14px; padding: 6px 10px; margin-bottom: 10px; }
.ops-fin-unified-right-grp { display: inline-flex; align-items: center; gap: 8px; margin-left: auto; flex-shrink: 0; }
.ops-fin-unified-left { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
.ops-fin-unified-back { display: inline-flex; align-items: center; gap: 5px; border: 1px solid #D5DFDA; background: #F8FAF9; color: #164637; border-radius: 10px; min-height: 36px; padding: 6px 12px; font-size: 13.5px; font-weight: 700; cursor: pointer; white-space: nowrap; }
.ops-fin-unified-back:hover { background: #E9F3EE; border-color: #164637; }
.ops-fin-unified-pills { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.ops-fin-unified-pill { display: inline-flex; align-items: center; justify-content: center; min-height: 36px; border: 1px solid #D9E2DD; background: #FFFFFF; color: #1E293B; border-radius: 10px; padding: 6px 14px; font-size: 13.5px; font-weight: 700; cursor: pointer; white-space: nowrap; transition: background 0.12s ease, border-color 0.12s ease; }
.ops-fin-unified-pill:hover { border-color: #164637; color: #164637; }
.ops-fin-unified-pill.is-active { background: #134636; border-color: #134636; color: #FFFFFF; }
.ops-fin-unified-role { font-size: 12.5px; font-weight: 700; color: #52655D; white-space: nowrap; margin-left: auto; padding-left: 6px; }
.ops-fin-live-pill-slot:empty { display: none; }
.ops-fin-inline-subtabs { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 0 0 10px; }
.ops-fin-inline-subbtn { display: inline-flex; align-items: center; justify-content: center; min-height: 36px; border: 1px solid #D9E2DD; background: #FFFFFF; color: #1E293B; border-radius: 10px; padding: 6px 16px; font-size: 13.5px; font-weight: 700; cursor: pointer; white-space: nowrap; }
.ops-fin-inline-subbtn.is-active { background: #FDF0F3; border-color: #EFC6D1; color: #9F1239; font-weight: 800; }

/* Rev2 Công nợ Single-Row Desktop Bar & Mobile 2-Row Stack */
.ops-debts-top-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin: 0 0 10px; }
.ops-debts-primary-tabs { display: inline-flex; align-items: center; gap: 8px; margin: 0; }
.ops-debts-vdiv { width: 1px; height: 24px; background: #D5DFDA; flex-shrink: 0; }
.ops-debts-side-slot { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex: 1 1 auto; min-width: 0; }

/* Rev2 Phân loại chi Subtabs Row (Danh sách chi | Phân bổ chi phí + right "+ Tạo phân bổ") */
.ops-cf-subtabs-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin: 0 0 10px; }
.ops-cf-subtabs-row .ops-fin-inline-subtabs { margin: 0; }
.ops-cf-create-slot:empty { display: none; }

/* Rev2 Phân bổ chi phí (TaiChinh-Desktop-PhanBoChiPhi & TaiChinh-Mobile-PhanBoChiPhi) */
.ops-ca-wrap { display: flex; flex-direction: column; gap: 10px; width: 100%; min-width: 0; box-sizing: border-box; }
.ops-ca-filter-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.ops-ca-select { min-height: 38px; padding: 6px 12px; border-radius: 10px; border: 1px solid #D6DFDC; background: #FFFFFF; color: #132A22; font-size: 13.5px; font-weight: 700; cursor: pointer; font-family: inherit; }
.ops-ca-search { flex: 1 1 220px; min-width: 170px; min-height: 38px; padding: 6px 12px; border-radius: 10px; border: 1px solid #D6DFDC; background: #FFFFFF; color: #132A22; font-size: 13.5px; font-family: inherit; box-sizing: border-box; }
.ops-ca-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 38px; padding: 6px 14px; border-radius: 10px; border: 1px solid #D6DFDC; background: #FFFFFF; color: #132A22; font-size: 13.5px; font-weight: 700; cursor: pointer; white-space: nowrap; font-family: inherit; }
.ops-ca-btn:hover:not(:disabled) { border-color: #134636; color: #134636; background: #F4FAF7; }
.ops-ca-btn.is-active { background: #FDF0F3; border-color: #9F1239; color: #9F1239; }
.ops-ca-btn.is-primary { background: #134636; border-color: #134636; color: #FFFFFF; }
.ops-ca-btn.is-primary:hover:not(:disabled) { background: #0E372A; color: #FFFFFF; }
.ops-ca-btn:disabled { opacity: 0.55; cursor: not-allowed; }
.ops-ca-summary-4 { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
.ops-ca-kpi-card { background: #FFFFFF; border: 1px solid #DCE5E0; border-radius: 14px; padding: 13px 16px; display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.ops-ca-kpi-lbl { font-size: 12.5px; font-weight: 600; color: #5C6B66; }
.ops-ca-kpi-val { font-size: 21px; font-weight: 800; color: #13221C; font-variant-numeric: tabular-nums; white-space: nowrap; line-height: 1.2; }
.ops-ca-kpi-val.is-terracotta { color: #9A3E1C; }
.ops-ca-meta-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; font-size: 13px; color: #5C6B66; font-weight: 700; }
.ops-ca-desktop-card { display: none; background: #FFFFFF; border: 1px solid #DCE5E0; border-radius: 14px; overflow: hidden; }
.ops-ca-table-scroll { width: 100%; overflow-x: auto; }
.ops-ca-table { width: 100%; border-collapse: collapse; font-size: 13.5px; font-variant-numeric: tabular-nums; }
.ops-ca-table thead th { background: #E3F1EA; color: #134636; font-size: 12.5px; font-weight: 800; padding: 11px 14px; text-align: left; white-space: nowrap; border-bottom: 1px solid #CFE3D8; }
.ops-ca-table thead th.is-num, .ops-ca-table tbody td.is-num, .ops-ca-table tfoot td.is-num { text-align: right; white-space: nowrap; }
.ops-ca-table tbody td { padding: 12px 14px; border-bottom: 1px solid #EDF2EE; vertical-align: middle; color: #13221C; }
.ops-ca-table tbody tr:hover td { background: #F8FBFA; }
.ops-ca-table tfoot td { padding: 12px 14px; background: #FAFBF9; border-top: 1px solid #DCE5E0; font-weight: 800; color: #13221C; }
.ops-ca-title-main { font-weight: 800; color: #13221C; display: block; line-height: 1.3; }
.ops-ca-title-sub { font-size: 12px; color: #697A74; display: block; margin-top: 2px; }
.ops-ca-val-bold { font-weight: 800; color: #13221C; }
.ops-ca-val-terracotta { font-weight: 800; color: #9A3E1C; }
.ops-ca-status-cell { display: flex; flex-direction: column; align-items: flex-start; gap: 3px; }
.ops-ca-status-lbl { font-weight: 700; color: #13221C; font-size: 13px; white-space: nowrap; }
.ops-ca-status-lbl.is-done { color: #134636; }
.ops-ca-status-lbl.is-warn { color: #9A3E1C; }
.ops-ca-detail-link { border: 0; background: transparent; padding: 0; color: #9F1239; font-size: 13px; font-weight: 800; cursor: pointer; white-space: nowrap; font-family: inherit; }
.ops-ca-detail-link:hover { text-decoration: underline; }
.ops-ca-mobile-list { display: flex; flex-direction: column; gap: 10px; }
.ops-ca-mob-card { background: #FFFFFF; border: 1px solid #DCE5E0; border-radius: 14px; padding: 14px 15px; display: flex; flex-direction: column; gap: 10px; }
.ops-ca-mob-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
.ops-ca-mob-title { font-size: 16px; font-weight: 800; color: #134636; line-height: 1.25; }
.ops-ca-mob-meta { font-size: 12.5px; color: #697A74; line-height: 1.4; }
.ops-ca-mob-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 14px; padding-top: 10px; border-top: 1px solid #EDF2EE; }
.ops-ca-mob-cell { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.ops-ca-mob-cell-lbl { font-size: 12px; color: #5C6B66; font-weight: 600; }
.ops-ca-mob-cell-val { font-size: 15px; font-weight: 800; color: #13221C; font-variant-numeric: tabular-nums; white-space: nowrap; }
.ops-ca-mob-cell-val.is-terracotta { color: #9A3E1C; }
.ops-ca-mob-foot { display: flex; align-items: center; justify-content: flex-end; }
.ops-ca-mob-only { display: inline-flex; }
.ops-ca-desk-only { display: none; }
.ops-ca-mob-summary-2x2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); background: #FFFFFF; border: 1px solid #DCE5E0; border-radius: 14px; overflow: hidden; }
.ops-ca-mob-summary-2x2 .ops-ca-kpi-card { border: 0; border-radius: 0; padding: 12px 14px; border-bottom: 1px solid #EDF2EE; border-right: 1px solid #EDF2EE; }
.ops-ca-mob-summary-2x2 .ops-ca-kpi-card:nth-child(2n) { border-right: 0; }
.ops-ca-mob-summary-2x2 .ops-ca-kpi-card:nth-child(3), .ops-ca-mob-summary-2x2 .ops-ca-kpi-card:nth-child(4) { border-bottom: 0; }
.ops-ca-mob-summary-2x2 .ops-ca-kpi-val { font-size: 18px; }
@media (min-width: 1024px) {
  .ops-ca-desktop-card { display: block; }
  .ops-ca-mobile-list { display: none; }
  .ops-ca-mob-only { display: none; }
  .ops-ca-desk-only { display: inline-flex; }
  .ops-ca-mob-summary-2x2 { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; background: transparent; border: 0; overflow: visible; }
  .ops-ca-mob-summary-2x2 .ops-ca-kpi-card { border: 1px solid #DCE5E0; border-radius: 14px; padding: 13px 16px; }
  .ops-ca-mob-summary-2x2 .ops-ca-kpi-val { font-size: 21px; }
}

/* Unified Mobile Finance Shell (04-Menu-tai-chinh-mobile.png) — strictly < 1024px */
.ops-fin-mobile-shell-row { display: none; }
.ops-fin-mobile-hub-bar { display: none; }
@media (max-width: 1023.98px) {
  .ops-fin-unified-bar { background: transparent; border: 0; border-radius: 0; padding: 0; margin-bottom: 8px; }
  .ops-fin-unified-left, .ops-fin-unified-right-grp, .ops-fin-unified-role { display: none; }
  .ops-fin-mobile-shell-row { display: flex; align-items: center; gap: 8px; width: 100%; }
  .ops-fin-mobile-hub-bar { display: flex; align-items: center; gap: 8px; width: 100%; margin-bottom: 6px; }
  .ops-fin-mobile-back-pill { display: inline-flex; align-items: center; gap: 4px; border: 1px solid #D5E0DA; background: #FFFFFF; color: #113B2B; border-radius: 12px; padding: 9px 12px; font-size: 13.5px; font-weight: 800; cursor: pointer; white-space: nowrap; flex-shrink: 0; }
  .ops-fin-mobile-back-pill:active { background: #EEF6F2; }
  .ops-fin-mobile-menu-trigger { flex: 1; min-width: 0; display: inline-flex; align-items: center; justify-content: space-between; gap: 8px; border: 1px solid #C5DDD0; background: #E3F1EA; color: #113B2B; border-radius: 12px; padding: 9px 12px; font-size: 14.5px; font-weight: 800; cursor: pointer; text-align: left; }
  .ops-fin-mobile-menu-trigger-lbl { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .ops-fin-mobile-menu-trigger-right { display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0; }
  .ops-fin-mobile-env-pill { display: inline-flex; align-items: center; padding: 2px 9px; border-radius: 999px; font-size: 11px; font-weight: 800; letter-spacing: 0.03em; background: #CDE5D8; color: #113B2B; }
  .ops-fin-mobile-env-pill.is-pilot { background: #FEF3C7; color: #92400E; }
  .ops-fin-inline-subtabs { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px; background: #FFFFFF; border: 1px solid #DDE5E0; border-radius: 12px; padding: 3px; margin: 0 0 8px; width: 100%; }
  .ops-fin-inline-subbtn { border: 0; border-radius: 9px; background: transparent; color: #1E293B; min-height: 36px; padding: 8px 8px; font-size: 13px; font-weight: 700; text-align: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ops-fin-inline-subbtn.is-active { background: #FDECEF; border-color: transparent; color: #9F1239; font-weight: 800; }
  .ops-debts-top-row { flex-direction: column; align-items: stretch; gap: 8px; }
  .ops-debts-primary-tabs { width: 100%; }
  .ops-debts-vdiv { display: none; }
  .ops-debts-side-slot { width: 100%; flex-direction: column; align-items: stretch; gap: 0; }
  .ops-cf-subtabs-row { flex-direction: column; align-items: stretch; gap: 0; margin-bottom: 8px; }
  .ops-cf-create-slot { display: none; }
  .ops-ca-filter-bar { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 8px; }
  .ops-ca-filter-bar .ops-ca-select-month { grid-column: span 2; width: 100%; min-width: 0; padding: 6px 8px; font-size: 13px; }
  .ops-ca-filter-bar .ops-ca-select-office { grid-column: span 2; width: 100%; min-width: 0; padding: 6px 8px; font-size: 13px; }
  .ops-ca-filter-bar .ops-ca-mob-create-btn { grid-column: span 2; width: 100%; min-width: 0; padding: 6px 6px; font-size: 13px; }
  .ops-ca-filter-bar .ops-ca-select-status { display: none; }
  .ops-ca-filter-bar .ops-ca-search { grid-column: span 4; width: 100%; min-width: 0; }
  .ops-ca-filter-bar .ops-ca-filter-btn { grid-column: span 2; width: 100%; }
}
.ops-fin-mobile-sheet-backdrop { position: fixed; inset: 0; z-index: 9996; background: rgba(15, 23, 42, 0.48); display: flex; align-items: flex-end; justify-content: center; padding: 0; }
.ops-fin-mobile-sheet { width: 100%; max-width: 520px; max-height: 84vh; overflow-y: auto; background: #FFFFFF; border-radius: 22px 22px 0 0; padding: 10px 16px calc(22px + env(safe-area-inset-bottom, 0px)); box-shadow: 0 -10px 30px rgba(15, 23, 42, 0.2); display: flex; flex-direction: column; gap: 12px; box-sizing: border-box; }
.ops-fin-mobile-sheet-handle { width: 42px; height: 4px; border-radius: 999px; background: #CBD5D1; margin: 0 auto 2px; }
.ops-fin-mobile-sheet-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding-bottom: 10px; border-bottom: 1px solid #E5ECE8; }
.ops-fin-mobile-sheet-title { margin: 0; font-size: 20px; font-weight: 800; color: #113B2B; }
.ops-fin-mobile-sheet-close { width: 34px; height: 34px; border-radius: 10px; border: 1px solid #DCE4DF; background: #FFFFFF; color: #113B2B; font-size: 19px; font-weight: 700; line-height: 1; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; }
.ops-fin-mobile-sheet-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.ops-fin-mobile-sheet-card { border: 1px solid #DCE5E0; background: #FFFFFF; border-radius: 14px; padding: 14px 12px; display: flex; align-items: center; justify-content: space-between; gap: 6px; text-align: left; cursor: pointer; min-height: 62px; box-sizing: border-box; }
.ops-fin-mobile-sheet-card:active { background: #F4FAF7; }
.ops-fin-mobile-sheet-card.is-active { background: #E6F4EC; border-color: #A8D4BE; }
.ops-fin-mobile-sheet-card-txt { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.ops-fin-mobile-sheet-card-lbl { font-size: 14px; font-weight: 800; color: #112A22; line-height: 1.25; }
.ops-fin-mobile-sheet-card.is-active .ops-fin-mobile-sheet-card-lbl { color: #113B2B; }
.ops-fin-mobile-sheet-card-sub { font-size: 12px; font-weight: 600; color: #2D5A47; }
.ops-fin-mobile-sheet-card-chev { font-size: 16px; font-weight: 800; color: #3A574D; flex-shrink: 0; }

/* v6.11.65 Item #6 + v6.11.69 Unified Summary Report (B01..B08 + 06-Bao-cao-so-sanh-mobile-gon) */
.ops-ur-wrap { display: flex; flex-direction: column; gap: 12px; }
.ops-ur-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.ops-ur-head-left { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; min-width: 0; }
.ops-ur-title { margin: 0; font-size: 26px; font-weight: 800; color: #134636; letter-spacing: -0.02em; line-height: 1.2; }
.ops-ur-view-switch { display: inline-flex; align-items: center; gap: 8px; }
.ops-ur-view-btn { border: 1px solid #D4DFD9; background: #FFFFFF; color: #164637; border-radius: 10px; padding: 8px 16px; font-size: 13.5px; font-weight: 700; cursor: pointer; white-space: nowrap; }
.ops-ur-view-btn.is-active { background: #DFF0E7; border-color: #A8D2BE; color: #134636; }
.ops-ur-controls { background: #FFFFFF; border: 1px solid #DDE5E0; border-radius: 14px; padding: 9px 12px; display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.ops-ur-ctrl-left { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.ops-ur-ctrl-right { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.ops-ur-period-bar { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.ops-ur-seg { display: inline-flex; align-items: center; gap: 4px; }
.ops-ur-pill { border: 1px solid #D4DFD9; background: #FFFFFF; color: #1E293B; border-radius: 9px; padding: 7px 13px; font-size: 13px; font-weight: 700; cursor: pointer; white-space: nowrap; }
.ops-ur-pill:hover { border-color: #134636; }
.ops-ur-pill.is-active { background: #134636; border-color: #134636; color: #FFFFFF; }
.ops-ur-pill.is-crimson { color: #B1123D; border-color: #EAC4CF; }
.ops-ur-pill.is-crimson:hover { background: #FDF2F5; border-color: #B1123D; }
.ops-ur-pill.is-primary { background: #134636; border-color: #134636; color: #FFFFFF; }
.ops-ur-pill.is-primary:hover { background: #0E372A; }
.ops-ur-picker-wrap { position: relative; display: inline-flex; }
.ops-ur-menu { position: absolute; left: 0; top: calc(100% + 6px); z-index: 50; min-width: 190px; max-height: 270px; overflow-y: auto; background: #FFFFFF; border: 1px solid #D4DFD9; border-radius: 12px; box-shadow: 0 12px 28px rgba(15, 36, 28, 0.14); padding: 6px; display: flex; flex-direction: column; gap: 2px; }
.ops-ur-menu-opt { border: 0; background: transparent; text-align: left; padding: 7px 10px; border-radius: 8px; font-size: 13px; font-weight: 600; color: #1E293B; cursor: pointer; }
.ops-ur-menu-opt:hover { background: #F1F6F3; }
.ops-ur-menu-opt.is-active { background: #DFF0E7; color: #134636; font-weight: 700; }
.ops-ur-kpi-grid { display: none; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
.ops-ur-kpi-card { background: #FFFFFF; border: 1px solid #DDE5E0; border-radius: 12px; padding: 8px 11px; display: flex; flex-direction: column; gap: 4px; }
.ops-ur-kpi-card.is-mint { background: #E3F1EA; border-color: #C2DFD0; }
.ops-ur-kpi-card.is-pink { background: #FCE7EE; border-color: #F3C2D1; }
.ops-ur-kpi-lbl { font-size: 13px; font-weight: 600; color: #475569; }
.ops-ur-kpi-val { font-size: 22px; font-weight: 800; color: #134636; font-variant-numeric: tabular-nums; line-height: 1.2; }
.ops-ur-kpi-val.is-neg { color: #B1123D; }
.ops-ur-desktop-card { display: none; background: #FFFFFF; border: 1px solid #DDE5E0; border-radius: 14px; overflow: hidden; }
.ops-ur-table-scroll { width: 100%; overflow-x: auto; }
.ops-ur-table { width: 100%; border-collapse: collapse; }
.ops-ur-table thead th { background: #E3F1EA; color: #134636; font-size: 13px; font-weight: 800; padding: 10px 12px; text-align: right; border-bottom: 1px solid #CFE3D8; white-space: nowrap; }
.ops-ur-table thead th:first-child { text-align: left; }
.ops-ur-table thead th .ops-ur-th-sub { display: block; font-size: 11px; font-weight: 600; color: #527065; margin-top: 2px; }
.ops-ur-table thead tr.ops-ur-subhdr th { background: #EDF6F1; font-size: 11.5px; font-weight: 700; color: #476359; padding: 6px 10px; }
.ops-ur-table tbody td { padding: 10px 12px; border-bottom: 1px solid #EEF3F0; font-size: 13.5px; color: #1E293B; text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.ops-ur-table tbody td:first-child { text-align: left; white-space: normal; }
.ops-ur-table tbody tr.is-group-row { background: #F5F9F6; }
.ops-ur-table tbody tr.is-group-row td { font-weight: 800; color: #134636; }
.ops-ur-table tbody tr.is-sub-row td:first-child { padding-left: 26px; color: #334155; font-weight: 500; }
.ops-ur-table tbody tr.is-vii-row { background: #E3F1EA; }
.ops-ur-table tbody tr.is-vii-row td { font-weight: 800; color: #134636; border-bottom: 0; }
.ops-ur-table tbody td.is-neg { color: #B1123D; font-weight: 700; }
.ops-ur-table tbody td.is-muted { color: #64748B; }
.ops-ur-group-btn { border: 0; background: transparent; padding: 0; color: inherit; font: inherit; font-weight: 800; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; text-align: left; }
.ops-ur-group-btn:hover { text-decoration: underline; }
.ops-ur-mobile-hero { display: flex; flex-direction: column; gap: 6px; border: 1px solid #C6E1D3; border-radius: 14px; padding: 12px 14px; background: #E3F1EA; }
.ops-ur-mobile-hero.is-pink { background: #FCE7EE; border-color: #F3C2D1; }
.ops-ur-mobile-hero-title { font-size: 14.5px; font-weight: 800; color: #113B2B; }
.ops-ur-mobile-hero-cols { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.ops-ur-mobile-card { background: #FFFFFF; border: 1px solid #DDE5E0; border-radius: 14px; padding: 0; overflow: hidden; display: flex; flex-direction: column; }
.ops-ur-mobile-cmp-table { width: 100%; border-collapse: collapse; font-size: 13px; font-variant-numeric: tabular-nums; }
.ops-ur-mobile-cmp-table thead th { background: #E3F1EA; color: #134636; font-size: 12.5px; font-weight: 800; padding: 9px 10px; text-align: right; border-bottom: 1px solid #CFE3D8; white-space: nowrap; }
.ops-ur-mobile-cmp-table thead th:first-child { text-align: left; }
.ops-ur-mobile-cmp-table tbody td { padding: 9px 10px; border-bottom: 1px solid #EDF2EF; color: #1E293B; text-align: right; white-space: nowrap; vertical-align: middle; }
.ops-ur-mobile-cmp-table tbody td:first-child { text-align: left; white-space: normal; }
.ops-ur-mobile-cmp-table tbody tr.is-m-group td:first-child { font-weight: 800; color: #113B2B; }
.ops-ur-mobile-cmp-table tbody tr.is-m-group td:last-child { font-weight: 800; color: #113B2B; }
.ops-ur-mobile-cmp-table tbody tr.is-m-sub td { background: #FAFCFB; padding-top: 7px; padding-bottom: 7px; font-size: 12.5px; }
.ops-ur-mobile-cmp-table tbody tr.is-m-sub td:first-child { padding-left: 20px; color: #64748B; font-weight: 600; }
.ops-ur-mobile-cmp-table tbody tr.is-m-sub td:last-child { font-weight: 700; color: #1E293B; }
.ops-ur-mobile-cmp-table tbody tr.is-m-vii td { background: #E3F1EA; font-weight: 800; color: #113B2B; border-bottom: 0; }
.ops-ur-mobile-cmp-table tbody td.is-neg { color: #B1123D; font-weight: 700; }
.ops-ur-mobile-cmp-table tbody td.is-muted { color: #64748B; }
.ops-ur-mobile-row-btn { border: 0; background: transparent; padding: 0; color: inherit; font: inherit; font-weight: 800; cursor: pointer; display: inline-flex; align-items: center; justify-content: space-between; gap: 6px; width: 100%; text-align: left; }
.ops-ur-mobile-chev { color: #9F1239; font-weight: 800; font-size: 14px; }
.ops-ur-mobile-row { border: 0; border-bottom: 1px solid #EDF2EF; background: transparent; padding: 11px 14px; display: flex; align-items: center; justify-content: space-between; gap: 10px; width: 100%; text-align: left; cursor: pointer; }
.ops-ur-mobile-row.is-m-sub-row { background: #FAFCFB; padding: 8px 14px 8px 26px; cursor: default; }
.ops-ur-mobile-row.is-m-vii-row { background: #E3F1EA; border-bottom: 0; cursor: default; }
.ops-ur-mobile-row-lbl { font-size: 13.5px; font-weight: 800; color: #134636; }
.ops-ur-mobile-row.is-m-sub-row .ops-ur-mobile-row-lbl { font-size: 12.5px; font-weight: 600; color: #64748B; }
.ops-ur-mobile-row-sub { font-size: 12px; color: #64748B; font-weight: 500; margin-top: 2px; }
.ops-ur-mobile-row-val { font-size: 14px; font-weight: 800; color: #134636; font-variant-numeric: tabular-nums; text-align: right; }
.ops-ur-mobile-actions { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.ops-ur-mobile-actions .ops-ur-pill { padding: 10px 6px; font-size: 13px; text-align: center; border-radius: 12px; }
.ops-ur-mobile-actions .ops-ur-pill.is-crimson { color: #113B2B; border-color: #D4DFD9; }
.ops-ur-mobile-actions .ops-ur-pill.is-primary { background: #9F1239; border-color: #9F1239; color: #FFFFFF; }
.ops-ur-footnote { font-size: 12px; color: #64748B; line-height: 1.5; margin: 0; }
.ops-ur-empty-note { font-size: 12.5px; color: #475569; font-weight: 600; margin: 0; }
@media (min-width: 1024px) {
  .ops-ur-kpi-grid { display: grid; }
  .ops-ur-desktop-card { display: block; }
  .ops-ur-mobile-hero, .ops-ur-mobile-card, .ops-ur-mobile-actions { display: none; }
}
@media (max-width: 1023.98px) {
  .ops-ur-wrap { gap: 9px; }
  .ops-ur-title { display: none; }
  .ops-ur-head-left { width: 100%; }
  .ops-ur-view-switch { width: 100%; display: grid; grid-template-columns: 1fr 1fr; gap: 4px; background: #FFFFFF; border: 1px solid #DDE5E0; border-radius: 12px; padding: 3px; }
  .ops-ur-view-btn { text-align: center; border: 0; border-radius: 9px; padding: 8px 8px; font-size: 13.5px; color: #1E293B; }
  .ops-ur-view-btn.is-active { background: #FDECEF; border-color: transparent; color: #9F1239; font-weight: 800; }
  .ops-ur-ctrl-right { display: none; }
  .ops-ur-controls { background: transparent; border: 0; padding: 0; gap: 8px; }
  .ops-ur-ctrl-left { width: 100%; flex-direction: column; align-items: stretch; gap: 8px; }
  .ops-ur-period-bar { width: 100%; background: #FFFFFF; border: 1px solid #DDE5E0; border-radius: 12px; padding: 5px 6px; display: flex; align-items: center; gap: 5px; flex-wrap: nowrap; }
  .ops-ur-period-bar .ops-ur-seg { gap: 2px; flex-shrink: 0; }
  .ops-ur-period-bar .ops-ur-seg .ops-ur-pill { border: 0; padding: 6px 8px; font-size: 12.5px; border-radius: 8px; }
  .ops-ur-period-bar .ops-ur-picker-wrap { flex: 1; min-width: 0; }
  .ops-ur-period-bar .ops-ur-picker-wrap > .ops-ur-pill { width: 100%; display: inline-flex; align-items: center; justify-content: space-between; gap: 4px; padding: 6px 8px; font-size: 12.5px; overflow: hidden; text-overflow: ellipsis; }
  .ops-ur-mode-seg { width: 100%; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px; background: #FFFFFF; border: 1px solid #DDE5E0; border-radius: 12px; padding: 3px; }
  .ops-ur-mode-seg .ops-ur-pill { border: 0; border-radius: 9px; padding: 8px 6px; font-size: 13px; text-align: center; }
  .ops-ur-mode-seg .ops-ur-pill.is-active { background: #FDECEF; color: #9F1239; font-weight: 800; }
}
/* v6.11.68 Desktop Compactness (>= 1024px ONLY — Mobile < 1024px untouched) */
@media (min-width: 1024px) {
  .ops-fin-unified-bar { padding: 4px 10px; margin-bottom: 6px; gap: 8px; border-radius: 10px; }
  .ops-fin-unified-pill { padding: 5px 11px; font-size: 12.5px; border-radius: 8px; }
  .ops-fin-inline-subtabs { gap: 16px; margin: -2px 0 8px; padding: 0 2px 5px; border-bottom: 1px solid #E4EAE6; }
  .ops-fin-inline-subbtn { border: 0; border-bottom: 2px solid transparent; border-radius: 0; background: transparent; padding: 3px 2px; font-size: 12px; font-weight: 700; color: #64748B; }
  .ops-fin-inline-subbtn:hover { color: #134636; }
  .ops-fin-inline-subbtn.is-active { background: transparent; border-color: transparent; border-bottom-color: #134636; color: #134636; font-weight: 800; }

  .ops-ur-wrap { gap: 8px; }
  .ops-ur-head { gap: 10px; flex-wrap: nowrap; }
  .ops-ur-head-left { gap: 10px; flex-wrap: nowrap; }
  .ops-ur-title { font-size: 20px; white-space: nowrap; }
  .ops-ur-view-switch { gap: 6px; }
  .ops-ur-view-btn { padding: 5px 12px; font-size: 12.5px; border-radius: 8px; }
  .ops-ur-controls { padding: 6px 10px; border-radius: 10px; gap: 8px; }
  .ops-ur-ctrl-left { gap: 6px; }
  .ops-ur-ctrl-right { gap: 6px; flex-wrap: nowrap; }
  .ops-ur-pill { padding: 5px 10px; font-size: 12.5px; border-radius: 8px; }
  [data-unified-period-picker="true"] { width: 150px; min-width: 140px; max-width: 160px; display: inline-flex; align-items: center; justify-content: space-between; }
  .ops-ur-kpi-grid { gap: 8px; }
  .ops-ur-kpi-card { padding: 8px 12px; border-radius: 10px; gap: 2px; }
  .ops-ur-kpi-lbl { font-size: 11.5px; }
  .ops-ur-kpi-val { font-size: 18px; }
  .ops-ur-desktop-card { border-radius: 10px; }
  .ops-ur-table thead th { padding: 7px 10px; font-size: 12px; }
  .ops-ur-table thead tr.ops-ur-subhdr th { padding: 4px 8px; font-size: 11px; }
  .ops-ur-table tbody td { padding: 6px 10px; font-size: 12.5px; }

  .ops-rf-wrap { gap: 8px; }
  .ops-rf-header { gap: 10px; flex-wrap: nowrap; }
  .ops-rf-title-row { gap: 10px; align-items: center; }
  .ops-rf-title { font-size: 20px; white-space: nowrap; }
  .ops-rf-sub { font-size: 12px; }
  .ops-rf-picker-btn { width: 150px; min-width: 140px; max-width: 160px; justify-content: space-between; padding: 5px 11px; font-size: 12.5px; border-radius: 8px; }
  .ops-rf-kpi-grid { gap: 8px; }
  .ops-rf-kpi-card { padding: 8px 12px; border-radius: 10px; gap: 2px; }
  .ops-rf-kpi-lbl { font-size: 11.5px; }
  .ops-rf-kpi-val { font-size: 18px; }
  .ops-rf-main-card { padding: 12px 14px; border-radius: 10px; gap: 8px; }
  .ops-rf-sec-title { font-size: 15.5px; }
  .ops-rf-table thead th { padding: 7px 12px; font-size: 12px; }
  .ops-rf-table tbody td { padding: 8px 12px; font-size: 13px; }
}
/* v6.11.77 (Thẻ 36 — M07, M13, M16, M17 Finance Hub UI) */
.ops-ceo-lock-banner { background: #FEF3C7; border: 1px solid #F59E0B; color: #92400E; border-radius: 12px; padding: 11px 14px; font-size: 13px; font-weight: 600; line-height: 1.45; display: flex; flex-direction: column; gap: 4px; }
.ops-ceo-lock-banner strong { color: #78350F; font-weight: 800; }
.ops-ceo-2way-grid { display: grid; grid-template-columns: repeat(1, minmax(0, 1fr)); gap: 12px; }
@media (min-width: 768px) { .ops-ceo-2way-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
.ops-ceo-ledger-card { background: #FFFFFF; border: 1px solid #DDE5E0; border-radius: 12px; padding: 14px 16px; display: flex; flex-direction: column; gap: 8px; }
.ops-ceo-ledger-card.is-payable { border-left: 4px solid #9F1239; }
.ops-ceo-ledger-card.is-receivable { border-left: 4px solid #164637; }
.ops-ceo-ledger-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.ops-ceo-ledger-title { font-size: 14.5px; font-weight: 800; color: #112A22; margin: 0; }
.ops-ceo-dir-badge { display: inline-flex; align-items: center; padding: 3px 9px; border-radius: 999px; font-size: 11.5px; font-weight: 700; white-space: nowrap; }
.ops-ceo-dir-badge.is-payable { background: #FDECEF; color: #9F1239; }
.ops-ceo-dir-badge.is-receivable { background: #E3F1EA; color: #134636; }
.ops-ceo-metrics-2col { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.ops-ceo-metric-box { background: #F8FAF9; border: 1px solid #E5ECE8; border-radius: 9px; padding: 8px 10px; display: flex; flex-direction: column; gap: 2px; }
.ops-ceo-metric-lbl { font-size: 11.5px; color: #64748B; font-weight: 600; }
.ops-ceo-metric-val { font-size: 15px; font-weight: 800; color: #111827; font-variant-numeric: tabular-nums; }
.ops-ceo-code-btn { border: 0; background: transparent; padding: 0; color: #134636; font-weight: 800; font-size: 13px; cursor: pointer; text-decoration: underline; text-align: left; }
.ops-ur-meta-strip { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; background: #F5F9F6; border: 1px solid #DCE7E0; border-radius: 10px; padding: 7px 12px; font-size: 12px; color: #334E44; }
.ops-ur-axes-pills { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.ops-ur-axis-pill { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 999px; background: #FFFFFF; border: 1px solid #D4DFD9; font-size: 11.5px; font-weight: 600; color: #164637; }
.ops-ur-warnings-banner { display: flex; flex-direction: column; gap: 6px; background: #FFFBEB; border: 1px solid #FDE68A; border-radius: 10px; padding: 9px 12px; font-size: 12.5px; color: #78350F; }
.ops-ur-warnings-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.ops-ur-warnings-title { font-weight: 800; color: #92400E; font-size: 12.5px; }
.ops-ur-warnings-list { display: flex; flex-direction: column; gap: 4px; margin: 0; padding-left: 18px; }
.ops-ur-warning-item { line-height: 1.4; }
.ops-ur-warning-item.is-warn { font-weight: 600; color: #92400E; }
.ops-ur-warning-item.is-info { color: #78350F; }
.ops-ur-v3v10-card, .ops-ur-rf-link-card { background: #FFFFFF; border: 1px solid #DDE5E0; border-radius: 12px; padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; }
.ops-ur-v3v10-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
@media (min-width: 768px) { .ops-ur-v3v10-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
.ops-ur-v3v10-cell { background: #F8FAF9; border: 1px solid #E5ECE8; border-radius: 9px; padding: 7px 10px; display: flex; flex-direction: column; gap: 2px; }
.ops-ur-v3v10-k { font-size: 11.5px; color: #64748B; font-weight: 600; }
.ops-ur-v3v10-v { font-size: 15px; font-weight: 800; color: #134636; font-variant-numeric: tabular-nums; }
.ops-ur-drill-tabs { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 4px; }
.ops-ur-drill-tab { border: 1px solid #D4DFD9; background: #FFFFFF; color: #1E293B; border-radius: 8px; padding: 6px 11px; font-size: 12.5px; font-weight: 700; cursor: pointer; }
.ops-ur-drill-tab.is-active { background: #134636; border-color: #134636; color: #FFFFFF; }
.ops-ur-drill-link { border: 0; background: transparent; padding: 0; color: #1D4ED8; font-weight: 800; font-size: inherit; cursor: pointer; text-decoration: underline; }
.ops-ur-drill-axes { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 4px; font-size: 11.5px; color: #475569; }
.ops-rf-3layer-note { background: #F3F8F5; border: 1px solid #C5DDD0; border-radius: 10px; padding: 10px 13px; font-size: 12.5px; color: #164637; line-height: 1.5; display: flex; flex-direction: column; gap: 4px; }
`;

function ensureReserveFundM02Styles(doc) {
  if (!doc || !doc.head) return;
  if (doc.getElementById(RESERVE_FUND_M02_STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = RESERVE_FUND_M02_STYLE_ID;
  style.textContent = RESERVE_FUND_M02_CSS;
  doc.head.appendChild(style);
}

export function getCurrentVnYearMonth(nowMs = Date.now()) {
  const ms = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const vnDt = new Date(ms + 7 * 3_600_000);
  const year = vnDt.getUTCFullYear();
  const month = vnDt.getUTCMonth() + 1;
  return {
    year,
    month,
    ym: `${year}-${String(month).padStart(2, '0')}`
  };
}

const UNPAID_COST_STATUS_SET = new Set([
  'pending',
  'approved_pending_transfer',
  'transferred_waiting_statement',
  'unpaid',
  'pending_approval',
  'draft',
  'cancelled',
  'voided'
]);

function isVerifiedBankPaidCostItem(it) {
  if (!it || typeof it !== 'object') return false;
  if (it.isUnpaidAccrual === true) return false;
  if (it.statementVerified === false) return false;
  const kind = String(it.kind || '').trim().toLowerCase();
  if (kind.includes('unpaid') || kind.includes('pending') || kind.includes('obligation') || kind.includes('accrual')) {
    return false;
  }
  const st = String(it.status || it.paymentStatus || it.voucherStatus || '').trim().toLowerCase();
  if (st && UNPAID_COST_STATUS_SET.has(st)) return false;
  const hasExplicitPaid = it.paidVnd !== undefined || it.verifiedPaidVnd !== undefined;
  const paidAmt = hasExplicitPaid
    ? Math.max(0, Math.round(Number(it.verifiedPaidVnd ?? it.paidVnd) || 0))
    : Math.max(0, Math.round(Number(it.actualVnd ?? (it.statementVerified === true ? it.amountVnd : 0)) || 0));
  return paidAmt > 0;
}

/**
 * M07 Drilldown Clarity: strictly separates verified bank-paid debits (Thực tế)
 * from total obligations including pending PCs & unpaid supplier payables (Dự kiến).
 * NEVER lists unpaid/pending PCs inside `actualItems`.
 */
export function filterGroupIICostsDrilldownItems(report = {}, mode = 'actual') {
  const dbg = (report && typeof report === 'object' && report.drilldownByGroup && typeof report.drilldownByGroup === 'object')
    ? report.drilldownByGroup
    : {};
  const rawMain = dbg.GROUP_II_COSTS;
  const rawActualArr = Array.isArray(dbg.GROUP_II_COSTS_ACTUAL)
    ? dbg.GROUP_II_COSTS_ACTUAL
    : (rawMain && !Array.isArray(rawMain) && Array.isArray(rawMain.actual)
      ? rawMain.actual
      : (Array.isArray(rawMain) ? rawMain : []));
  const rawProjectedArr = Array.isArray(dbg.GROUP_II_COSTS_PROJECTED)
    ? dbg.GROUP_II_COSTS_PROJECTED
    : (rawMain && !Array.isArray(rawMain) && Array.isArray(rawMain.projected)
      ? rawMain.projected
      : (Array.isArray(rawMain) ? rawMain : []));

  const actualItems = rawActualArr
    .filter((it) => isVerifiedBankPaidCostItem(it))
    .map((it) => {
      const paidAmt = Math.max(0, Math.round(Number(it.verifiedPaidVnd ?? it.paidVnd ?? it.actualVnd ?? it.amountVnd) || 0));
      return {
        ...it,
        verifiedPaidVnd: paidAmt,
        displayAmountVnd: paidAmt,
        isVerifiedActualDebit: true
      };
    });

  const projectedItems = rawProjectedArr
    .filter((it) => it && typeof it === 'object')
    .map((it) => {
      const paidAmt = isVerifiedBankPaidCostItem(it)
        ? Math.max(0, Math.round(Number(it.verifiedPaidVnd ?? it.paidVnd ?? it.actualVnd ?? 0) || 0))
        : 0;
      const remAmt = Math.max(0, Math.round(Number(it.remainingPayableVnd ?? it.unpaidVnd ?? (it.isUnpaidAccrual ? it.amountVnd : 0)) || 0));
      const totalAmt = Math.max(0, Math.round(Number(it.projectedVnd ?? it.totalVnd ?? (paidAmt + remAmt) ?? it.amountVnd) || 0));
      return {
        ...it,
        verifiedPaidVnd: paidAmt,
        remainingPayableVnd: remAmt,
        projectedTotalVnd: totalAmt,
        displayAmountVnd: totalAmt,
        isPendingOrUnpaid: !isVerifiedBankPaidCostItem(it) || remAmt > 0
      };
    })
    .filter((it) => it.projectedTotalVnd > 0 || it.verifiedPaidVnd > 0 || it.remainingPayableVnd > 0);

  const actualTotalVnd = actualItems.reduce((s, x) => s + x.verifiedPaidVnd, 0);
  const projectedTotalVnd = projectedItems.reduce((s, x) => s + x.projectedTotalVnd, 0);
  const unpaidPendingCount = projectedItems.filter((x) => x.isPendingOrUnpaid).length;
  const resolvedMode = ['actual', 'projected', 'compare'].includes(String(mode || '').toLowerCase())
    ? String(mode).toLowerCase()
    : 'actual';

  return {
    mode: resolvedMode,
    actualItems,
    projectedItems,
    actualTotalVnd,
    projectedTotalVnd,
    unpaidPendingCount
  };
}

function normalizeCeoDebtDirectionUi(raw) {
  const s = String(raw || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (
    s === 'ceo_borrows_company'
    || s === 'director_owes_company'
    || s === 'phai_thu'
    || s === 'receivable'
    || s === 'gd_vay_cong_ty'
    || s === 'company_lends_ceo'
  ) {
    return {
      key: 'director_owes_company',
      code: 'CEO_BORROWS_COMPANY',
      side: 'PHAI_THU',
      label: 'Phải thu (GĐ vay Công ty)'
    };
  }
  return {
    key: 'company_owes_director',
    code: 'COMPANY_BORROWS_CEO',
    side: 'PHAI_TRA',
    label: 'Phải trả (Công ty vay GĐ)'
  };
}

/**
 * M13 CEO Debt 2-Way ViewModel:
 * Strictly separates Phải trả (Công ty vay GĐ) vs Phải thu (GĐ vay Công ty),
 * separates Principal vs Interest, builds per-agreement CNGD-2027-001 sub-ledgers,
 * and computes scoped opening-balance lock state (blocking ONLY CEO Debt, never other finance tabs).
 */
export function buildCeoDebt2WayViewModel(rawData = {}) {
  const data = rawData && typeof rawData === 'object' ? rawData : {};
  const parties = Array.isArray(data.parties) ? data.parties : [];

  const createEmptySide = (dirInfo) => ({
    key: dirInfo.key,
    code: dirInfo.code,
    side: dirInfo.side,
    label: dirInfo.label,
    openingPrincipalVnd: 0,
    principalIncreaseVnd: 0,
    principalRepaidVnd: 0,
    closingPrincipalVnd: 0,
    interestInVnd: 0,
    interestOutVnd: 0,
    interestTotalVnd: 0,
    agreementsCount: 0
  });

  const companyOwesDirector = createEmptySide(normalizeCeoDebtDirectionUi('COMPANY_BORROWS_CEO'));
  const directorOwesCompany = createEmptySide(normalizeCeoDebtDirectionUi('CEO_BORROWS_COMPANY'));

  const agreementsMap = new Map();
  const upsertAgreement = (rawAg, fallbackPartyName = '') => {
    if (!rawAg || typeof rawAg !== 'object') return;
    const code = String(rawAg.agreementCode || rawAg.loanCode || rawAg.code || '').trim().toUpperCase();
    if (!code) return;
    const dir = normalizeCeoDebtDirectionUi(rawAg.debtDirection || rawAg.side || rawAg.directionType || 'COMPANY_BORROWS_CEO');
    const existing = agreementsMap.get(code) || {
      agreementCode: code,
      directorParty: String(rawAg.directorParty || rawAg.partyName || fallbackPartyName || '').trim(),
      debtDirection: dir.code,
      directionKey: dir.key,
      side: dir.side,
      directionLabel: dir.label,
      openingPrincipalVnd: Math.max(0, Math.round(Number(rawAg.openingPrincipalVnd ?? rawAg.openingBalance) || 0)),
      principalIncreaseVnd: Math.max(0, Math.round(Number(rawAg.principalIncreaseVnd ?? rawAg.principalVnd ?? rawAg.principalIn) || 0)),
      principalRepaidVnd: Math.max(0, Math.round(Number(rawAg.principalRepaidVnd ?? rawAg.repaidPrincipalVnd ?? rawAg.principalOut) || 0)),
      closingPrincipalVnd: 0,
      interestInVnd: Math.max(0, Math.round(Number(rawAg.interestInVnd ?? rawAg.interestIn) || 0)),
      interestOutVnd: Math.max(0, Math.round(Number(rawAg.interestOutVnd ?? rawAg.interestOut ?? rawAg.interestVnd) || 0)),
      interestTotalVnd: 0,
      startDate: String(rawAg.startDate || rawAg.agreementDate || '').slice(0, 10),
      dueDate: String(rawAg.dueDate || rawAg.maturityDate || '').slice(0, 10),
      status: String(rawAg.status || 'active').trim().toLowerCase(),
      note: String(rawAg.note || '').trim(),
      movements: Array.isArray(rawAg.movements) ? [...rawAg.movements] : []
    };
    if (rawAg.closingPrincipalVnd !== undefined && rawAg.closingPrincipalVnd !== null) {
      existing.closingPrincipalVnd = Math.max(0, Math.round(Number(rawAg.closingPrincipalVnd) || 0));
    } else {
      existing.closingPrincipalVnd = Math.max(0, existing.openingPrincipalVnd + existing.principalIncreaseVnd - existing.principalRepaidVnd);
    }
    existing.interestTotalVnd = rawAg.interestTotalVnd !== undefined && rawAg.interestTotalVnd !== null
      ? Math.max(0, Math.round(Number(rawAg.interestTotalVnd) || 0))
      : (existing.interestInVnd + existing.interestOutVnd);
    agreementsMap.set(code, existing);
  };

  if (Array.isArray(data.agreements)) {
    for (const ag of data.agreements) upsertAgreement(ag);
  }
  for (const p of parties) {
    if (Array.isArray(p?.agreements)) {
      for (const ag of p.agreements) upsertAgreement(ag, p.partyName || p.name);
    }
    const movs = Array.isArray(p?.movements) ? p.movements : [];
    for (const m of movs) {
      const code = String(m?.agreementCode || m?.loanCode || '').trim().toUpperCase();
      if (!code) continue;
      const dir = normalizeCeoDebtDirectionUi(m.debtDirection || m.side || m.directionType || 'COMPANY_BORROWS_CEO');
      if (!agreementsMap.has(code)) {
        agreementsMap.set(code, {
          agreementCode: code,
          directorParty: String(m.directorParty || p.partyName || p.name || '').trim(),
          debtDirection: dir.code,
          directionKey: dir.key,
          side: dir.side,
          directionLabel: dir.label,
          openingPrincipalVnd: 0,
          principalIncreaseVnd: 0,
          principalRepaidVnd: 0,
          closingPrincipalVnd: 0,
          interestInVnd: 0,
          interestOutVnd: 0,
          interestTotalVnd: 0,
          startDate: String(m.entryDate || m.txDate || '').slice(0, 10),
          dueDate: String(m.dueDate || '').slice(0, 10),
          status: 'active',
          note: String(m.note || '').trim(),
          movements: []
        });
      }
      const ag = agreementsMap.get(code);
      if (!ag.movements.some((x) => x.ledgerEntryId && x.ledgerEntryId === m.ledgerEntryId)) {
        ag.movements.push(m);
        const amt = Math.max(0, Math.round(Number(m.amount ?? m.principalAmount ?? m.interestAmount) || 0));
        const isInt = m.isInterest === true;
        const mDir = String(m.direction || 'IN').toUpperCase();
        if (isInt) {
          if (mDir === 'IN') ag.interestInVnd += amt;
          else ag.interestOutVnd += amt;
        } else if (ag.side === 'PHAI_THU') {
          if (mDir === 'OUT') ag.principalIncreaseVnd += amt;
          else ag.principalRepaidVnd += amt;
        } else {
          if (mDir === 'IN') ag.principalIncreaseVnd += amt;
          else ag.principalRepaidVnd += amt;
        }
        ag.closingPrincipalVnd = Math.max(0, ag.openingPrincipalVnd + ag.principalIncreaseVnd - ag.principalRepaidVnd);
        ag.interestTotalVnd = ag.interestInVnd + ag.interestOutVnd;
      }
    }
  }

  const agreements = Array.from(agreementsMap.values()).sort((a, b) => a.agreementCode.localeCompare(b.agreementCode));

  // Aggregate 2-way totals strictly separated (prefer explicit backend 2-way totals if provided)
  const explicitPay = data.companyOwesDirector || data.payablesSummary || data.twoWaySummary?.companyOwesDirector || null;
  const explicitRec = data.directorOwesCompany || data.receivablesSummary || data.twoWaySummary?.directorOwesCompany || null;

  if (explicitPay) {
    companyOwesDirector.openingPrincipalVnd = Math.max(0, Math.round(Number(explicitPay.openingPrincipalVnd ?? explicitPay.openingBalance) || 0));
    companyOwesDirector.principalIncreaseVnd = Math.max(0, Math.round(Number(explicitPay.principalIncreaseVnd ?? explicitPay.totalPrincipalIn) || 0));
    companyOwesDirector.principalRepaidVnd = Math.max(0, Math.round(Number(explicitPay.principalRepaidVnd ?? explicitPay.totalPrincipalOut) || 0));
    companyOwesDirector.closingPrincipalVnd = Math.max(0, Math.round(Number(explicitPay.closingPrincipalVnd ?? explicitPay.closingBalance ?? (companyOwesDirector.openingPrincipalVnd + companyOwesDirector.principalIncreaseVnd - companyOwesDirector.principalRepaidVnd)) || 0));
    companyOwesDirector.interestInVnd = Math.max(0, Math.round(Number(explicitPay.interestInVnd ?? explicitPay.totalInterestIn) || 0));
    companyOwesDirector.interestOutVnd = Math.max(0, Math.round(Number(explicitPay.interestOutVnd ?? explicitPay.totalInterestOut) || 0));
    companyOwesDirector.interestTotalVnd = Math.max(0, Math.round(Number(explicitPay.interestTotalVnd ?? (companyOwesDirector.interestInVnd + companyOwesDirector.interestOutVnd)) || 0));
    companyOwesDirector.agreementsCount = agreements.filter((a) => a.side === 'PHAI_TRA').length;
  }
  if (explicitRec) {
    directorOwesCompany.openingPrincipalVnd = Math.max(0, Math.round(Number(explicitRec.openingPrincipalVnd ?? explicitRec.openingBalance) || 0));
    directorOwesCompany.principalIncreaseVnd = Math.max(0, Math.round(Number(explicitRec.principalIncreaseVnd ?? explicitRec.totalPrincipalOut) || 0));
    directorOwesCompany.principalRepaidVnd = Math.max(0, Math.round(Number(explicitRec.principalRepaidVnd ?? explicitRec.totalPrincipalIn) || 0));
    directorOwesCompany.closingPrincipalVnd = Math.max(0, Math.round(Number(explicitRec.closingPrincipalVnd ?? explicitRec.closingBalance ?? (directorOwesCompany.openingPrincipalVnd + directorOwesCompany.principalIncreaseVnd - directorOwesCompany.principalRepaidVnd)) || 0));
    directorOwesCompany.interestInVnd = Math.max(0, Math.round(Number(explicitRec.interestInVnd ?? explicitRec.totalInterestIn) || 0));
    directorOwesCompany.interestOutVnd = Math.max(0, Math.round(Number(explicitRec.interestOutVnd ?? explicitRec.totalInterestOut) || 0));
    directorOwesCompany.interestTotalVnd = Math.max(0, Math.round(Number(explicitRec.interestTotalVnd ?? (directorOwesCompany.interestInVnd + directorOwesCompany.interestOutVnd)) || 0));
    directorOwesCompany.agreementsCount = agreements.filter((a) => a.side === 'PHAI_THU').length;
  }

  if (!explicitPay && !explicitRec) {
    if (agreements.length > 0) {
      for (const ag of agreements) {
        const target = ag.side === 'PHAI_THU' ? directorOwesCompany : companyOwesDirector;
        target.openingPrincipalVnd += ag.openingPrincipalVnd;
        target.principalIncreaseVnd += ag.principalIncreaseVnd;
        target.principalRepaidVnd += ag.principalRepaidVnd;
        target.closingPrincipalVnd += ag.closingPrincipalVnd;
        target.interestInVnd += ag.interestInVnd;
        target.interestOutVnd += ag.interestOutVnd;
        target.interestTotalVnd += ag.interestTotalVnd;
        target.agreementsCount += 1;
      }
    } else {
      for (const p of parties) {
        const pPay = p.companyOwesDirector || p.payable || null;
        const pRec = p.directorOwesCompany || p.receivable || null;
        if (pPay || pRec) {
          if (pPay) {
            companyOwesDirector.openingPrincipalVnd += Math.max(0, Math.round(Number(pPay.openingBalance ?? pPay.openingPrincipalVnd) || 0));
            companyOwesDirector.principalIncreaseVnd += Math.max(0, Math.round(Number(pPay.principalIn ?? pPay.principalIncreaseVnd) || 0));
            companyOwesDirector.principalRepaidVnd += Math.max(0, Math.round(Number(pPay.principalOut ?? pPay.principalRepaidVnd) || 0));
            companyOwesDirector.closingPrincipalVnd += Math.max(0, Math.round(Number(pPay.closingBalance ?? pPay.closingPrincipalVnd) || 0));
            companyOwesDirector.interestOutVnd += Math.max(0, Math.round(Number(pPay.interestOut ?? pPay.interestVnd) || 0));
            companyOwesDirector.interestTotalVnd += Math.max(0, Math.round(Number(pPay.interestTotalVnd ?? pPay.interestOut ?? pPay.interestVnd) || 0));
          }
          if (pRec) {
            directorOwesCompany.openingPrincipalVnd += Math.max(0, Math.round(Number(pRec.openingBalance ?? pRec.openingPrincipalVnd) || 0));
            directorOwesCompany.principalIncreaseVnd += Math.max(0, Math.round(Number(pRec.principalOut ?? pRec.principalIncreaseVnd) || 0));
            directorOwesCompany.principalRepaidVnd += Math.max(0, Math.round(Number(pRec.principalIn ?? pRec.principalRepaidVnd) || 0));
            directorOwesCompany.closingPrincipalVnd += Math.max(0, Math.round(Number(pRec.closingBalance ?? pRec.closingPrincipalVnd) || 0));
            directorOwesCompany.interestInVnd += Math.max(0, Math.round(Number(pRec.interestIn ?? pRec.interestVnd) || 0));
            directorOwesCompany.interestTotalVnd += Math.max(0, Math.round(Number(pRec.interestTotalVnd ?? pRec.interestIn ?? pRec.interestVnd) || 0));
          }
        } else {
          // Legacy fallback: split positive closing -> Phải trả (Công ty vay GĐ), negative closing -> Phải thu (GĐ vay Công ty)
          const ob = Math.round(Number(p.openingBalance) || 0);
          const cb = Math.round(Number(p.closingPrincipalBalance ?? p.closingBalance ?? ob) || 0);
          const pin = Math.max(0, Math.round(Number(p.totalPrincipalIn) || 0));
          const pout = Math.max(0, Math.round(Number(p.totalPrincipalOut) || 0));
          const iin = Math.max(0, Math.round(Number(p.totalInterestIn) || 0));
          const iout = Math.max(0, Math.round(Number(p.totalInterestOut) || 0));
          if (cb >= 0) {
            companyOwesDirector.openingPrincipalVnd += Math.max(0, ob);
            companyOwesDirector.principalIncreaseVnd += pin;
            companyOwesDirector.principalRepaidVnd += pout;
            companyOwesDirector.closingPrincipalVnd += cb;
            companyOwesDirector.interestOutVnd += iout;
            companyOwesDirector.interestInVnd += iin;
            companyOwesDirector.interestTotalVnd += (iin + iout);
          } else {
            directorOwesCompany.openingPrincipalVnd += Math.abs(Math.min(0, ob));
            directorOwesCompany.principalIncreaseVnd += pout;
            directorOwesCompany.principalRepaidVnd += pin;
            directorOwesCompany.closingPrincipalVnd += Math.abs(cb);
            directorOwesCompany.interestInVnd += iin;
            directorOwesCompany.interestOutVnd += iout;
            directorOwesCompany.interestTotalVnd += (iin + iout);
          }
        }
      }
    }
  }

  const activeParties = parties.filter((p) => p && p.active !== false && p.hidden !== true);
  const unverifiedParties = activeParties
    .filter((p) => String(p.openingStatus || p.openingBalanceStatus || 'PENDING_VERIFICATION').toUpperCase() !== 'VERIFIED')
    .map((p) => String(p.partyName || p.name || '').trim())
    .filter(Boolean);

  const explicitVerified = data.openingVerified === true
    || String(data.openingBalanceStatus || '').toUpperCase() === 'VERIFIED';
  const explicitLocked = data.openingVerified === false
    || String(data.openingBalanceStatus || '').toUpperCase() === 'PENDING_VERIFICATION'
    || data.ceoDebtWriteLocked === true;
  const locked = explicitLocked || (!explicitVerified && unverifiedParties.length > 0);

  return {
    companyOwesDirector,
    directorOwesCompany,
    agreements,
    payablesAgreements: agreements.filter((a) => a.side === 'PHAI_TRA'),
    receivablesAgreements: agreements.filter((a) => a.side === 'PHAI_THU'),
    openingLock: {
      locked,
      scope: 'ceo_debt_only',
      blocksOtherFinanceOps: false,
      unverifiedParties,
      bannerMessage: locked
        ? `Tạm khóa ghi phát sinh Công nợ Giám đốc: Số dư đầu kỳ 01/01/2027 chưa được xác minh (${unverifiedParties.join(', ') || 'chưa duyệt'}). Khóa này CHỈ áp dụng riêng cho Công nợ Giám đốc — KHÔNG chặn Đối soát, Thu/Chi, Thanh toán, VAT hay Báo cáo.`
        : ''
    }
  };
}

/**
 * M16 — Extract 3-Layer Reserve Fund Link for Unified Summary Report & Cashflow Modal.
 */
export function extractReserveFundReportLinkUi(report = {}) {
  const src = report?.reserveFund3Layer
    || report?.reserveFundLink
    || report?.reserveFundSummary
    || report?.reserveFund
    || null;
  if (!src || typeof src !== 'object') {
    return {
      hasReserveSection: false,
      plannedReserveVnd: 0,
      actualReserveOutVnd: 0,
      actualReserveInVnd: 0,
      actualReserveNetVnd: 0,
      yearEndVarianceVnd: 0,
      cashflowAlreadyIncludesReserveActual: true,
      doubleDeductionPrevented: true,
      varianceNote: ''
    };
  }
  const plannedReserveVnd = Math.max(0, Math.round(Number(src.plannedReserveVnd ?? src.managementAccrualVnd ?? src.accruedVnd ?? src.plannedAccrualVnd) || 0));
  const actualReserveOutVnd = Math.max(0, Math.round(Number(src.actualReserveOutVnd ?? src.actualSpendVnd ?? src.actualOutVnd) || 0));
  const actualReserveInVnd = Math.max(0, Math.round(Number(src.actualReserveInVnd ?? src.actualInVnd) || 0));
  const actualReserveNetVnd = src.actualReserveNetVnd !== undefined && src.actualReserveNetVnd !== null
    ? Math.round(Number(src.actualReserveNetVnd) || 0)
    : (actualReserveOutVnd - actualReserveInVnd);
  const yearEndVarianceVnd = src.yearEndReserveVarianceVnd !== undefined && src.yearEndReserveVarianceVnd !== null
    ? Math.round(Number(src.yearEndReserveVarianceVnd) || 0)
    : (plannedReserveVnd - actualReserveNetVnd);
  const cashflowAlreadyIncludesReserveActual = src.cashflowAlreadyIncludesReserveActual !== false;
  return {
    hasReserveSection: true,
    plannedReserveVnd,
    actualReserveOutVnd,
    actualReserveInVnd,
    actualReserveNetVnd,
    yearEndVarianceVnd,
    cashflowAlreadyIncludesReserveActual,
    doubleDeductionPrevented: true,
    varianceNote: String(
      src.varianceNote
      || 'Dự kiến trừ riêng Trích dự phòng (kế hoạch); Thực tế & Dòng tiền chỉ tính Thực chi quỹ đã đối soát sao kê đúng 1 lần (0% trừ kép, bảo toàn nền thưởng 1% theo VII. Lỗ/Lãi thực tế).'
    )
  };
}

/**
 * M17 — Extract V3–V10 order counters & verify algebraic identities:
 *   V6 = V3 - V4
 *   V7 = V3 - V4 - V5
 *   V8 = V9 + V10
 */
export function extractReportV3V10CountersUi(report = {}) {
  const g5 = Array.isArray(report?.groups)
    ? report.groups.find((g) => g && g.id === 'GROUP_V_TOTAL_ORDERS')
    : null;
  const raw = report?.v5OrderCounters
    || report?.orderCountersV3V10
    || report?.v3V10
    || g5?.v3V10
    || g5?.orderCounters
    || null;
  if (!raw || typeof raw !== 'object') {
    return {
      present: false,
      v3: 0,
      v4: 0,
      v5: 0,
      v6: 0,
      v7: 0,
      v8: 0,
      v9: 0,
      v10: 0,
      identitiesHold: true
    };
  }
  const v3 = Math.max(0, Math.round(Number(raw.v3 ?? raw.V3 ?? raw.totalOrders) || 0));
  const v4 = Math.max(0, Math.round(Number(raw.v4 ?? raw.V4 ?? raw.cancelledOrders) || 0));
  const v5 = Math.max(0, Math.round(Number(raw.v5 ?? raw.V5 ?? raw.carryoverOrUnfinishedOrders) || 0));
  const v6 = raw.v6 !== undefined || raw.V6 !== undefined ? Math.round(Number(raw.v6 ?? raw.V6) || 0) : (v3 - v4);
  const v7 = raw.v7 !== undefined || raw.V7 !== undefined ? Math.round(Number(raw.v7 ?? raw.V7) || 0) : (v3 - v4 - v5);
  const v9 = Math.max(0, Math.round(Number(raw.v9 ?? raw.V9 ?? raw.fullyCollectedOrders) || 0));
  const v10 = Math.max(0, Math.round(Number(raw.v10 ?? raw.V10 ?? raw.unpaidOrders) || 0));
  const v8 = raw.v8 !== undefined || raw.V8 !== undefined ? Math.round(Number(raw.v8 ?? raw.V8) || 0) : (v9 + v10);
  const identitiesHold = (v6 === (v3 - v4)) && (v7 === (v3 - v4 - v5)) && (v8 === (v9 + v10));
  return {
    present: true,
    v3,
    v4,
    v5,
    v6,
    v7,
    v8,
    v9,
    v10,
    identitiesHold
  };
}

export function formatReserveCommaNumber(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}${digits}`;
}

export function formatReserveCommaVnd(amount, { showPlus = false } = {}) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : (showPlus && rounded > 0 ? '+' : '');
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}${digits}đ`;
}

export function parseReserveBudgetInput(rawVal) {
  if (rawVal === null || rawVal === undefined) return { ok: true, isEmpty: true, value: null };
  const s = String(rawVal).trim();
  if (!s) return { ok: true, isEmpty: true, value: null };
  const coerced = coerceAccountingNumberCell(s);
  if (coerced === null || !Number.isFinite(coerced)) {
    return { ok: false, isEmpty: false, value: null, message: 'Ngân sách năm phải là số nguyên VND hợp lệ (VD: 120,000,000).' };
  }
  if (coerced < 0) {
    return { ok: false, isEmpty: false, value: null, message: 'Ngân sách năm không được là số âm.' };
  }
  return { ok: true, isEmpty: false, value: coerced };
}

/**
 * Pure 12-month reserve fund preview calculator (exact parity with Wave 0 computeReserveFundMonthlySchedule):
 * - Months outside [fromMonth..toMonth] (not locked) = 0
 * - Locked months retain existingMonthlyPlan[m-1]
 * - Remaining budget evenly integer-divided across unlocked active months; remainder placed on last unlocked active month.
 */
export function computeReserveFundPreview12Months({
  annualBudget = null,
  fromMonth = 1,
  toMonth = 12,
  lockedMonths = [],
  existingMonthlyPlan = null
} = {}) {
  const fMonth = Math.floor(Number(fromMonth) || 1);
  const tMonth = Math.floor(Number(toMonth) || 12);
  if (fMonth < 1 || fMonth > 12 || tMonth < 1 || tMonth > 12 || fMonth > tMonth) {
    return {
      ok: false,
      errorCode: 'INVALID_ALLOCATION_PERIOD',
      message: 'Từ tháng phải nhỏ hơn hoặc bằng Đến tháng (trong khoảng 01..12).',
      fromMonth: fMonth,
      toMonth: tMonth,
      activeMonthCount: 0,
      perMonthAmount: 0,
      remainderAmount: 0,
      monthlyPlan: new Array(12).fill(0),
      totalAllocated: 0,
      lockedMonths: []
    };
  }

  const lockedList = Array.isArray(lockedMonths)
    ? Array.from(new Set(lockedMonths.map((x) => Math.floor(Number(x))).filter((m) => m >= 1 && m <= 12))).sort((a, b) => a - b)
    : [];
  const lockedSet = new Set(lockedList);
  const prevPlan = Array.isArray(existingMonthlyPlan) && existingMonthlyPlan.length === 12
    ? existingMonthlyPlan.map((v) => (v === null || v === undefined ? 0 : Math.max(0, Math.round(Number(v) || 0))))
    : new Array(12).fill(0);

  const activeMonthCount = (tMonth - fMonth) + 1;
  const parsedBudget = annualBudget === null || annualBudget === undefined || annualBudget === ''
    ? 0
    : Math.max(0, Math.round(Number(annualBudget) || 0));

  const monthlyPlan = new Array(12).fill(0);
  let lockedTotal = 0;
  for (const m of lockedList) {
    monthlyPlan[m - 1] = prevPlan[m - 1];
    lockedTotal += prevPlan[m - 1];
  }

  if (parsedBudget === 0 && lockedTotal === 0) {
    return {
      ok: true,
      errorCode: '',
      message: '',
      fromMonth: fMonth,
      toMonth: tMonth,
      activeMonthCount,
      perMonthAmount: 0,
      remainderAmount: 0,
      monthlyPlan,
      totalAllocated: 0,
      lockedMonths: lockedList
    };
  }

  const remaining = parsedBudget - lockedTotal;
  if (remaining < 0) {
    return {
      ok: false,
      errorCode: 'BUDGET_BELOW_LOCKED_MONTHS_SUM',
      message: `Ngân sách năm không được nhỏ hơn tổng các tháng đã khóa (${formatReserveCommaVnd(lockedTotal)}).`,
      fromMonth: fMonth,
      toMonth: tMonth,
      activeMonthCount,
      perMonthAmount: 0,
      remainderAmount: 0,
      monthlyPlan,
      totalAllocated: lockedTotal,
      lockedMonths: lockedList
    };
  }

  const unlockedActive = [];
  for (let m = fMonth; m <= tMonth; m += 1) {
    if (!lockedSet.has(m)) unlockedActive.push(m);
  }

  let perMonthAmount = 0;
  let remainderAmount = 0;
  if (unlockedActive.length === 0) {
    if (remaining !== 0) {
      return {
        ok: false,
        errorCode: 'NO_UNLOCKED_MONTHS_IN_RANGE',
        message: 'Tất cả các tháng trong kỳ đã bị khóa, không thể chia thêm phần chênh lệch.',
        fromMonth: fMonth,
        toMonth: tMonth,
        activeMonthCount,
        perMonthAmount: 0,
        remainderAmount: 0,
        monthlyPlan,
        totalAllocated: lockedTotal,
        lockedMonths: lockedList
      };
    }
  } else {
    const cnt = unlockedActive.length;
    perMonthAmount = Math.floor(remaining / cnt);
    remainderAmount = remaining - (perMonthAmount * cnt);
    for (let i = 0; i < cnt; i += 1) {
      const m = unlockedActive[i];
      monthlyPlan[m - 1] = i === (cnt - 1) ? (perMonthAmount + remainderAmount) : perMonthAmount;
    }
  }

  const totalAllocated = monthlyPlan.reduce((s, v) => s + v, 0);
  return {
    ok: true,
    errorCode: '',
    message: '',
    fromMonth: fMonth,
    toMonth: tMonth,
    activeMonthCount,
    perMonthAmount,
    remainderAmount,
    monthlyPlan,
    totalAllocated,
    lockedMonths: lockedList
  };
}

/**
 * Strict RBAC parity with backend canMutateReserveFund2027 (M35.18):
 * ONLY Founder and General Accountant (Kế toán tổng hợp) may create/rename/edit/allocate Reserve Funds.
 * Payment Accountant (NV007), Tax Accountant (NV006), Sales, CTV, CEO, Manager, and read-only Pilot Persona are strictly read-only.
 */
export function canEditReserveFundsUi(actor = {}, serverCanEdit = null) {
  if (!actor || typeof actor !== 'object') return false;
  if (serverCanEdit === false) return false;
  const isReadOnlyPilot = Boolean(
    actor.isPersonaReadOnly === true
    || (actor.pilotPersonaActive && actor.isPilotInteractiveTest !== true)
  );
  if (isReadOnlyPilot) return false;
  const subrole = resolveAccountingSubroleUi(actor);
  if (subrole === 'accountant_payment' || subrole === 'accountant_tax') return false;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  if ([
    'sales', 'ctv', 'tour_operator', 'operator', 'product', 'it',
    'manager', 'ops_manager', 'ceo', 'payment_accountant', 'tax_accountant',
    'ops_payment_only', 'ops_vat_only'
  ].includes(role)) {
    return false;
  }
  const staffId = String(actor.staffId || '').trim().toUpperCase();
  if (staffId === 'NV006' || staffId === 'NV007' || staffId === 'NV002') return false;
  return Boolean(
    actor.isSuperAdmin === true
    || actor.isFounder === true
    || actor.isFounderViewer === true
    || subrole === 'accountant_general'
    || actor.isGeneralAccountant === true
    || actor.isStrictAccountant === true
    || staffId === 'NV005'
    || ['founder', 'super_admin', 'chief_accountant', 'accountant_general', 'accountant', 'ops_accountant'].includes(role)
  );
}

/**
 * M35.12 + M16 (v6.11.77): Export Reserve Funds 2027 to .xlsx via OpsXlsxBuilder.
 * Defaults month to current Vietnam month (0 hardcoded month 6) and NEVER coerces
 * unconfigured funds into fake 0 ("Chưa đặt ngân sách" / "—").
 */
export function exportReserveFunds2027Xlsx({
  items = [],
  totals = {},
  year = Math.max(2027, getCurrentVnYearMonth().year),
  month = getCurrentVnYearMonth().month,
  download = true,
  filename = ''
} = {}) {
  const safeItems = Array.isArray(items) ? items : [];
  const columns = [
    { key: 'stt', header: 'STT', type: 'number', width: 8 },
    { key: 'code', header: 'Mã quỹ', type: 'string', width: 18 },
    { key: 'label', header: 'Tên quỹ', type: 'string', width: 28 },
    { key: 'periodLabel', header: 'Kỳ phân bổ', type: 'string', width: 18 },
    { key: 'annualBudget', header: 'Ngân sách năm (VND)', type: 'number', width: 20 },
    { key: 'accruedYtd', header: 'Đã trích lũy kế (VND)', type: 'number', width: 20 },
    { key: 'actualNetSpend', header: 'Thực chi lũy kế (VND)', type: 'number', width: 20 },
    { key: 'remainingBudget', header: 'Còn ngân sách (VND)', type: 'number', width: 20 },
    { key: 't1', header: 'T1', type: 'number', width: 14 },
    { key: 't2', header: 'T2', type: 'number', width: 14 },
    { key: 't3', header: 'T3', type: 'number', width: 14 },
    { key: 't4', header: 'T4', type: 'number', width: 14 },
    { key: 't5', header: 'T5', type: 'number', width: 14 },
    { key: 't6', header: 'T6', type: 'number', width: 14 },
    { key: 't7', header: 'T7', type: 'number', width: 14 },
    { key: 't8', header: 'T8', type: 'number', width: 14 },
    { key: 't9', header: 'T9', type: 'number', width: 14 },
    { key: 't10', header: 'T10', type: 'number', width: 14 },
    { key: 't11', header: 'T11', type: 'number', width: 14 },
    { key: 't12', header: 'T12', type: 'number', width: 14 }
  ];

  const rows = safeItems.map((it, idx) => {
    const fm = Math.max(1, Math.min(12, Math.floor(Number(it?.fromMonth) || 1)));
    const tm = Math.max(fm, Math.min(12, Math.floor(Number(it?.toMonth) || 12)));
    const configured = Boolean(it?.budgetConfigured === true);
    const plan = Array.isArray(it?.monthlyPlan) && it.monthlyPlan.length === 12
      ? it.monthlyPlan
      : new Array(12).fill(null);
    const monthCols = {};
    for (let m = 1; m <= 12; m += 1) {
      monthCols[`t${m}`] = configured ? (coerceAccountingNumberCell(plan[m - 1]) ?? 0) : '\u2014';
    }
    return {
      stt: idx + 1,
      code: String(it?.code || ''),
      label: String(it?.label || ''),
      periodLabel: `${String(fm).padStart(2, '0')}/${year} - ${String(tm).padStart(2, '0')}/${year}`,
      annualBudget: configured ? (coerceAccountingNumberCell(it.annualBudget) ?? 0) : 'Chưa đặt ngân sách',
      accruedYtd: configured ? (coerceAccountingNumberCell(it.accruedYtd) ?? 0) : '\u2014',
      actualNetSpend: coerceAccountingNumberCell(it?.actualNetSpend) ?? 0,
      remainingBudget: configured ? (coerceAccountingNumberCell(it.remainingBudget) ?? 0) : '\u2014',
      ...monthCols
    };
  });

  const numOrZero = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const summaryTopRow = {
    stt: '',
    code: 'TỔNG CỘNG',
    label: `${rows.length} quỹ dự phòng`,
    periodLabel: `Lũy kế T${month}/${year}`,
    annualBudget: coerceAccountingNumberCell(totals?.totalAnnualBudget) ?? rows.reduce((s, r) => s + numOrZero(r.annualBudget), 0),
    accruedYtd: coerceAccountingNumberCell(totals?.totalAccruedYtd) ?? rows.reduce((s, r) => s + numOrZero(r.accruedYtd), 0),
    actualNetSpend: coerceAccountingNumberCell(totals?.totalActualNetSpend) ?? rows.reduce((s, r) => s + numOrZero(r.actualNetSpend), 0),
    remainingBudget: coerceAccountingNumberCell(totals?.totalRemainingBudget) ?? rows.reduce((s, r) => s + numOrZero(r.remainingBudget), 0)
  };
  for (let m = 1; m <= 12; m += 1) {
    summaryTopRow[`t${m}`] = rows.reduce((s, r) => s + numOrZero(r[`t${m}`]), 0);
  }

  const bytes = buildOpsWorkbookXlsx({
    sheets: [{
      name: `QuyDuPhong_${year}_T${month}`,
      columns,
      rows,
      summaryTopRow,
      freezeRows: 2
    }],
    canViewFinancialColumns: true,
    canViewNet: true,
    canViewCommission: true,
    canViewActualPaid: true
  });
  const outName = String(filename || `TimesTravel_QuyDuPhong_${year}_T${String(month).padStart(2, '0')}.xlsx`).trim();
  const downloaded = download === false ? false : triggerXlsxDownload(bytes, outName);
  return { ok: true, filename: outName, bytes, downloaded, rowsCount: rows.length };
}

/**
 * M35.12: Export Báo cáo 2027 (7 nhóm x 5 cột) to .xlsx via OpsXlsxBuilder (integer comma accounting cells).
 */
export function exportReport2027Xlsx({
  groups = [],
  mode = 'ACTUAL',
  year = Math.max(2027, getCurrentVnYearMonth().year),
  month = getCurrentVnYearMonth().month,
  download = true,
  filename = ''
} = {}) {
  const safeGroups = Array.isArray(groups) && groups.length ? groups : REPORT_2027_GROUPS_7_UI;
  const activeField = String(mode || 'ACTUAL').toUpperCase() === 'PLANNED' ? 'planned' : 'actual';
  const columns = [
    { key: 'stt', header: 'STT', type: 'number', width: 8 },
    { key: 'label', header: 'Nhóm chỉ tiêu', type: 'string', width: 34 },
    { key: 'VPPT', header: 'VPPT (VND)', type: 'number', width: 18 },
    { key: 'VPDN', header: 'VPĐN (VND)', type: 'number', width: 18 },
    { key: 'VPHN', header: 'VPHN (VND)', type: 'number', width: 18 },
    { key: 'HQ', header: 'Trụ sở (VND)', type: 'number', width: 18 },
    { key: 'TOTAL', header: 'Tổng cộng (VND)', type: 'number', width: 20 }
  ];
  const rows = safeGroups.map((g, idx) => ({
    stt: g.order || (idx + 1),
    label: String(g.label || g.id || ''),
    VPPT: coerceAccountingNumberCell(g?.[activeField]?.VPPT ?? g.VPPT ?? g.columns?.VPPT ?? 0) ?? 0,
    VPDN: coerceAccountingNumberCell(g?.[activeField]?.VPDN ?? g.VPDN ?? g.columns?.VPDN ?? 0) ?? 0,
    VPHN: coerceAccountingNumberCell(g?.[activeField]?.VPHN ?? g.VPHN ?? g.columns?.VPHN ?? 0) ?? 0,
    HQ: coerceAccountingNumberCell(g?.[activeField]?.HQ ?? g.HQ ?? g.columns?.HQ ?? 0) ?? 0,
    TOTAL: coerceAccountingNumberCell(g?.[activeField]?.TOTAL ?? g.TOTAL ?? g.columns?.TOTAL ?? 0) ?? 0
  }));
  const summaryTopRow = {
    stt: '',
    label: `TỔNG CỘNG (${activeField === 'planned' ? 'Kế hoạch' : 'Thực tế'} T${month}/${year})`,
    VPPT: rows.reduce((s, r) => s + r.VPPT, 0),
    VPDN: rows.reduce((s, r) => s + r.VPDN, 0),
    VPHN: rows.reduce((s, r) => s + r.VPHN, 0),
    HQ: rows.reduce((s, r) => s + r.HQ, 0),
    TOTAL: rows.reduce((s, r) => s + r.TOTAL, 0)
  };
  const bytes = buildOpsWorkbookXlsx({
    sheets: [{
      name: `BaoCao2027_T${month}`,
      columns,
      rows,
      summaryTopRow,
      freezeRows: 2
    }],
    canViewFinancialColumns: true,
    canViewNet: true,
    canViewCommission: true,
    canViewActualPaid: true
  });
  const outName = String(filename || `TimesTravel_BaoCao2027_${year}_T${String(month).padStart(2, '0')}.xlsx`).trim();
  const downloaded = download === false ? false : triggerXlsxDownload(bytes, outName);
  return { ok: true, filename: outName, bytes, downloaded, rowsCount: rows.length };
}

/**
 * Item #7 (v6.11.94): Split GROUP_VII_COMPANY_NET_PL sub-rows into pre-VII rows (Trích dự phòng, Thực chi quỹ dự phòng)
 * displayed STRICTLY BEFORE VII. Lỗ / Lãi công ty and post-VII reconciliation rows (Chênh lệch trích vs thực chi).
 */
export function splitUnifiedGroupRowsForDisplay(group = {}) {
  if (!group || typeof group !== 'object') return { preRows: [], postRows: [] };
  const rawSubs = Array.isArray(group.subRows) ? group.subRows : [];
  if (group.id !== 'GROUP_VII_COMPANY_NET_PL') {
    return { preRows: [], postRows: rawSubs };
  }
  const preByKey = new Map();
  const explicitPre = Array.isArray(group.preRows) ? group.preRows : [];
  for (const r of explicitPre) {
    if (r && r.key && !preByKey.has(r.key)) preByKey.set(r.key, r);
  }
  for (const sr of rawSubs) {
    if (!sr || !sr.key) continue;
    const isPre = sr.placement === 'before_vii'
      || sr.key === 'reserve_fund_accrual'
      || sr.key === 'reserve_fund_actual_spend';
    if (isPre && !preByKey.has(sr.key)) preByKey.set(sr.key, sr);
  }
  const preRows = Array.from(preByKey.values());
  const postRows = rawSubs.filter((sr) => sr && sr.key && !preByKey.has(sr.key));
  return { preRows, postRows };
}

/**
 * Item #7 (v6.11.94): Resolve explicit "Tạm tính" + "Chờ NET" (V5) provisional note for Dự kiến column.
 */
export function formatUnifiedProjectedNote(report = {}, activeColKey = 'TOTAL') {
  const safe = report && typeof report === 'object' ? report : {};
  const col = ['VPPT', 'VPDN', 'VPHN', 'HQ', 'TOTAL'].includes(String(activeColKey || '').toUpperCase())
    ? String(activeColKey).toUpperCase()
    : 'TOTAL';
  let v5Count = null;
  if (safe.projectedStatus?.byOffice && Number.isFinite(Number(safe.projectedStatus.byOffice[col]))) {
    v5Count = Math.max(0, Math.round(Number(safe.projectedStatus.byOffice[col])));
  } else if (col === 'TOTAL' && Number.isFinite(Number(safe.projectedStatus?.v5PendingCompletionCount))) {
    v5Count = Math.max(0, Math.round(Number(safe.projectedStatus.v5PendingCompletionCount)));
  }
  if (v5Count === null) {
    const groups = Array.isArray(safe.groups) ? safe.groups : [];
    const g5 = groups.find((g) => g && g.id === 'GROUP_V_TOTAL_ORDERS');
    const v5Sub = Array.isArray(g5?.subRows) ? g5.subRows.find((s) => s && s.key === 'v5_pending_completion') : null;
    const rawV5 = v5Sub?.projected?.[col] ?? v5Sub?.actual?.[col] ?? v5Sub?.projected?.TOTAL ?? v5Sub?.actual?.TOTAL;
    if (rawV5 !== null && rawV5 !== undefined && Number.isFinite(Number(rawV5))) {
      v5Count = Math.max(0, Math.round(Number(rawV5)));
    }
  }
  if (v5Count === null) {
    const fromV3V10 = safe.v3ToV10?.byOffice?.[col]?.v5 ?? safe.v3ToV10?.total?.v5 ?? safe.v5OrderCounters?.v5;
    if (fromV3V10 !== null && fromV3V10 !== undefined && Number.isFinite(Number(fromV3V10))) {
      v5Count = Math.max(0, Math.round(Number(fromV3V10)));
    }
  }
  const warningsList = Array.isArray(safe.dataChecks?.warnings)
    ? safe.dataChecks.warnings
    : (Array.isArray(safe.warnings) ? safe.warnings : []);
  if (v5Count === null) {
    const missWarn = warningsList.find((w) => w && w.code === 'MISSING_NET');
    if (missWarn && Number.isFinite(Number(missWarn.count))) {
      v5Count = Math.max(0, Math.round(Number(missWarn.count)));
    }
  }
  const hasMissingPayrollData = Boolean(
    safe.projectedStatus?.hasMissingPayrollData === true
    || safe.payrollSummary?.hasMissingPayrollData === true
    || warningsList.some((w) => w && w.code === 'MISSING_PAYROLL_DATA')
  );
  const cleanCount = Math.max(0, Number(v5Count) || 0);
  const parts = ['Tạm tính'];
  if (cleanCount > 0) parts.push(`còn ${cleanCount} đơn Chờ NET`);
  if (hasMissingPayrollData) parts.push('Thiếu dữ liệu lương/BH');
  const text = parts.join(' · ');
  return { v5Count: cleanCount, hasMissingPayrollData, isProvisional: true, text };
}

/**
 * v6.11.65 (Item #6): Export Unified Summary Report (7 Lan Anh groups I..VII) to .xlsx.
 * Delegates to OpsXlsxBuilder.buildUnifiedSummaryReportXlsx when available, with full built-in
 * fallback via buildOpsWorkbookXlsx supporting single-mode and side-by-side Compare (Dự kiến | Thực tế).
 */
export function exportUnifiedSummaryReportXlsx({
  report = null,
  mode = 'actual',
  office = 'ALL',
  download = true,
  filename = ''
} = {}) {
  const safeReport = report && typeof report === 'object' ? report : {};
  const resolvedMode = String(mode || safeReport.mode || 'actual').trim().toLowerCase();
  const resolvedOffice = String(office || safeReport.office || 'ALL').trim().toUpperCase();
  const periodKey = String(safeReport.periodKey || getCurrentVnYearMonth().ym).trim();
  const periodLabel = String(safeReport.periodLabel || periodKey).trim();
  const outName = String(
    filename || `TimesTravel_BaoCaoTongHop_${periodKey.replace(/[^0-9A-Za-z_-]/g, '')}_${resolvedMode}.xlsx`
  ).trim();

  if (typeof OpsXlsxBuilderMod.buildUnifiedSummaryReportXlsx === 'function') {
    const allUnits = [
      { key: 'VPPT', label: 'VP Phú Thọ' },
      { key: 'VPDN', label: 'VP Đà Nẵng' },
      { key: 'VPHN', label: 'VP Hà Nội' },
      { key: 'HQ', label: 'Trụ sở' },
      { key: 'TOTAL', label: 'Tổng cộng' }
    ];
    const unitColumns = resolvedOffice !== 'ALL' && allUnits.some((u) => u.key === resolvedOffice && u.key !== 'TOTAL')
      ? [...allUnits.filter((u) => u.key === resolvedOffice), allUnits[4]]
      : allUnits;
    const built = OpsXlsxBuilderMod.buildUnifiedSummaryReportXlsx(safeReport, {
      mode: resolvedMode,
      office: resolvedOffice,
      unitColumns,
      periodLabel
    });
    const bytes = built instanceof Uint8Array ? built : built?.bytes;
    if (bytes instanceof Uint8Array) {
      const downloaded = download === false ? false : triggerXlsxDownload(bytes, outName);
      return { ok: true, filename: outName, bytes, downloaded };
    }
  }

  const allCols = [
    { key: 'VPPT', label: 'VP Phú Thọ' },
    { key: 'VPDN', label: 'VP Đà Nẵng' },
    { key: 'VPHN', label: 'VP Hà Nội' },
    { key: 'HQ', label: 'Trụ sở' },
    { key: 'TOTAL', label: 'Tổng cộng' }
  ];
  const visibleCols = resolvedOffice !== 'ALL' && allCols.some((c) => c.key === resolvedOffice && c.key !== 'TOTAL')
    ? [...allCols.filter((c) => c.key === resolvedOffice), allCols[4]]
    : allCols;

  const isCompare = resolvedMode === 'compare';
  const columns = [{ key: 'label', header: 'Nội dung', type: 'string', width: 38 }];
  if (isCompare) {
    for (const c of visibleCols) {
      columns.push({ key: `${c.key}_projected`, header: `${c.label} (Dự kiến)`, type: 'number', width: 18 });
      columns.push({ key: `${c.key}_actual`, header: `${c.label} (Thực tế)`, type: 'number', width: 18 });
    }
  } else {
    const suffix = resolvedMode === 'projected' ? 'Dự kiến' : 'Thực tế';
    for (const c of visibleCols) {
      columns.push({ key: c.key, header: `${c.label} (${suffix})`, type: 'number', width: 18 });
    }
  }

  const cellVal = (v) => {
    if (v === null || v === undefined) return '\u2014';
    return coerceAccountingNumberCell(v) ?? '\u2014';
  };

  const rows = [];
  const groups = Array.isArray(safeReport.groups) ? safeReport.groups : [];
  for (const g of groups) {
    const pushRow = (label, actualObj, projObj) => {
      const rec = { label };
      if (isCompare) {
        for (const c of visibleCols) {
          rec[`${c.key}_projected`] = cellVal(projObj?.[c.key]);
          rec[`${c.key}_actual`] = cellVal(actualObj?.[c.key]);
        }
      } else {
        const src = resolvedMode === 'projected' ? projObj : actualObj;
        for (const c of visibleCols) {
          rec[c.key] = cellVal(src?.[c.key]);
        }
      }
      rows.push(rec);
    };
    const { preRows, postRows } = splitUnifiedGroupRowsForDisplay(g);
    for (const pr of preRows) {
      if (resolvedMode === 'projected' && pr.key === 'reserve_fund_actual_spend') continue;
      if (resolvedMode === 'actual' && pr.key === 'reserve_fund_accrual') continue;
      pushRow(`   ${pr.label}`, pr.actual, pr.projected);
    }
    pushRow(g.label || g.id, g.actual, g.projected);
    for (const sr of postRows) {
      if (g.id === 'GROUP_I_REVENUE' && sr.key !== 'office_income') continue;
      if (resolvedMode === 'projected' && sr.key === 'reserve_fund_variance') continue;
      pushRow(`   ${sr.label}`, sr.actual, sr.projected);
    }
  }

  const bytes = buildOpsWorkbookXlsx({
    sheets: [{
      name: `BaoCao_${periodKey}`.slice(0, 31),
      columns,
      rows,
      freezeRows: 1
    }],
    canViewFinancialColumns: true,
    canViewNet: true,
    canViewCommission: true,
    canViewActualPaid: true
  });
  const downloaded = download === false ? false : triggerXlsxDownload(bytes, outName);
  return { ok: true, filename: outName, bytes, downloaded, rowsCount: rows.length, periodLabel };
}

const REPORT_2027_COLS_5_UI = Object.freeze([
  Object.freeze({ key: 'VPPT', label: 'VPPT' }),
  Object.freeze({ key: 'VPDN', label: 'VPĐN' }),
  Object.freeze({ key: 'VPHN', label: 'VPHN' }),
  Object.freeze({ key: 'HQ', label: 'Trụ sở' }),
  Object.freeze({ key: 'TOTAL', label: 'Tổng cộng', isTotal: true })
]);

const REPORT_2027_GROUPS_7_UI = Object.freeze([
  Object.freeze({ id: 'REVENUE_AND_GROSS_PROFIT', order: 1, label: 'Doanh thu & Lợi nhuận gộp' }),
  Object.freeze({ id: 'PAYROLL_AND_INSURANCE', order: 2, label: 'Lương & bảo hiểm' }),
  Object.freeze({ id: 'COMMISSIONS', order: 3, label: 'Hoa hồng Sales/CTV' }),
  Object.freeze({ id: 'MARKETING', order: 4, label: 'Marketing (tách riêng Hoa hồng)' }),
  Object.freeze({ id: 'OFFICE_AND_OPERATIONS', order: 5, label: 'Văn phòng & Vận hành' }),
  Object.freeze({ id: 'FINANCE_TAX_AND_OTHER', order: 6, label: 'Tài chính, Thuế & Chi phí khác' }),
  Object.freeze({ id: 'RESERVE_AND_PARTNER_SETTLEMENT', order: 7, label: 'Quỹ dự phòng & Đối tác Commit' })
]);

const DIRECTOR_DEBT_DEFAULT_PARTIES_UI = Object.freeze([
  'Mai Khánh Linh',
  'Phạm Quang Huy'
]);

const REAL_4_SOURCES_UI = Object.freeze([
  Object.freeze({ id: 'COMPANY_BANK', label: 'TK Công ty' }),
  Object.freeze({ id: 'PL_ACCOUNT', label: 'TK PL' }),
  Object.freeze({ id: 'NTS_ACCOUNT', label: 'TK NTS' }),
  Object.freeze({ id: 'OTHER_SOURCE', label: 'Nguồn khác' })
]);

const MULTI_PERIOD_PRESETS = Object.freeze([
  Object.freeze({
    id: 'sms_12',
    label: 'SMS Brandname (12 kỳ)',
    category30: 'VAN_PHONG_DICH_VU',
    opexGroup: 'OPEX_OFFICE',
    defaultPeriods: 12,
    sampleReason: 'Phân bổ chi phí SMS Brandname 12 tháng'
  }),
  Object.freeze({
    id: 'internet_6',
    label: 'Internet văn phòng (6–12 kỳ)',
    category30: 'VAN_PHONG_DICH_VU',
    opexGroup: 'OPEX_OFFICE',
    defaultPeriods: 6,
    sampleReason: 'Phân bổ cước Internet văn phòng nhiều kỳ'
  }),
  Object.freeze({
    id: 'office_rent_3',
    label: 'Thuê văn phòng (3–6 kỳ)',
    category30: 'THUE_VAN_PHONG',
    opexGroup: 'OPEX_OFFICE',
    defaultPeriods: 3,
    sampleReason: 'Phân bổ tiền thuê văn phòng trả trước nhiều tháng'
  })
]);

const HUB_FUND_ACCOUNT_GROUP_CHIPS = Object.freeze([
  { key: 'COMPANY_BANK', label: 'TK Công ty' },
  { key: 'PL_ACCOUNT', label: 'TK PL' },
  { key: 'NTS_ACCOUNT', label: 'TK NTS' },
  { key: 'OTHER_SOURCE', label: 'Nguồn khác' }
]);

const SECTION_META = Object.freeze({
  reconcile: { label: 'Đối soát', route: 'reconcile', mode: 'thuchi' },
  thuchi: { label: 'Đối soát', route: 'reconcile', mode: 'thuchi' },
  invoices: { label: 'Đối soát · Hóa đơn VAT', route: 'invoices', mode: 'invoices' },
  payment: { label: 'Thanh toán', route: 'finance', mode: 'payment' },
  payments: { label: 'Thanh toán', route: 'finance', mode: 'payment' },
  payment_hub: { label: 'Thanh toán', route: 'finance', mode: 'payment' },
  disbursement: { label: 'Đề nghị chi', route: 'finance', mode: 'disbursement' },
  disbursement_proposals: { label: 'Đề nghị chi', route: 'finance', mode: 'disbursement' },
  de_nghi_chi: { label: 'Đề nghị chi', route: 'finance', mode: 'disbursement' },
  cashflow_classify: { label: 'Phân loại chi', route: 'finance', mode: 'cashflow_classify' },
  phan_loai_chi: { label: 'Phân loại chi', route: 'finance', mode: 'cashflow_classify' },
  debts: { label: 'Công nợ', route: 'reconcile', mode: 'congno' },
  congno: { label: 'Công nợ', route: 'reconcile', mode: 'congno' },
  payroll_commissions: { label: 'Lương & hoa hồng', route: 'commissions', mode: 'commissions' },
  commissions: { label: 'Lương & hoa hồng', route: 'commissions', mode: 'commissions' },
  reports: { label: 'Báo cáo', route: 'reports', mode: 'reports' }
});

/**
 * Resolve 3-role accounting subrole on the UI side (parity with Wave 0 resolveAccountingSubrole).
 */
export function resolveAccountingSubroleUi(actor = {}) {
  if (!actor || typeof actor !== 'object') return '';
  const email = String(actor.email || '').trim().toLowerCase();
  const isAdosAccount = email === 'ados@timestravel.vn';
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona === 'accountant_tax') return 'accountant_tax';
  if (persona === 'accountant_payment') return 'accountant_payment';
  if (persona === 'accountant') return 'accountant_general';

  const explicit = String(actor.accountingSubrole || '').trim().toLowerCase();
  if (explicit === 'accountant_general' || explicit === 'accountant_tax') {
    return explicit;
  }
  if (explicit === 'accountant_payment' && !isAdosAccount) {
    return explicit;
  }
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true) return '';

  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const staffId = String(actor.staffId || '').trim().toUpperCase();
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};

  if (
    actor.isTaxAccountant === true
    || role === 'accountant_tax'
    || role === 'ops_vat_only'
    || role === 'vat_accountant'
    || staffId === 'NV006'
    || perms.ops_vat_only === true
    || perms.col_BK === true
    || perms.vat_only === true
  ) {
    return 'accountant_tax';
  }
  if (
    !isAdosAccount
    && (
      actor.isPaymentAccountant === true
      || role === 'accountant_payment'
      || role === 'ops_payment_only'
      || role === 'payment_accountant'
      || staffId === 'NV007'
      || perms.ops_payment_only === true
      || perms.col_BL === true
      || perms.payment_only === true
    )
  ) {
    return 'accountant_payment';
  }
  if (
    actor.isGeneralAccountant === true
    || actor.isStrictAccountant === true
    || actor.isAccountant === true
    || role === 'accountant'
    || role === 'ops_accountant'
    || role === 'accountant_general'
    || staffId === 'NV005'
    || perms.ops_finance === true
  ) {
    return 'accountant_general';
  }
  return '';
}

/**
 * Determine whether actor may access the dedicated "Thanh toán" (OpsPaymentHubView) tab.
 * HARD-HIDES Payment Hub for NV006 (accountant_tax) and Sales/CTV.
 */
export function canAccessPaymentHubUi(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  const sub = resolveAccountingSubroleUi(actor);
  if (sub === 'accountant_tax') return false;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return Boolean(
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || role === 'founder'
    || sub === 'accountant_general'
    || sub === 'accountant_payment'
    || actor.canExecutePayment === true
  );
}

function el(doc, tag, className = '', text = '') {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null && text !== '') node.textContent = String(text);
  return node;
}

function formatVnd(amount, { showPlus = false } = {}) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : (showPlus && rounded > 0 ? '+' : '');
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}đ`;
}

function currentYmIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function addMonthsToYm(ym, offset) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym || '').trim());
  if (!m) return '';
  const baseMonths = Number(m[1]) * 12 + (Number(m[2]) - 1) + Number(offset || 0);
  const y = Math.floor(baseMonths / 12);
  const mo = (baseMonths % 12) + 1;
  return `${y}-${String(mo).padStart(2, '0')}`;
}

function createHubIconSvg(doc, kind) {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('width', '20');
  svg.setAttribute('height', '20');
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

  if (kind === 'thuchi' || kind === 'reconcile') {
    addPath('M3 6.5A1.5 1.5 0 0 1 4.5 5h11A1.5 1.5 0 0 1 17 6.5v7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 13.5v-7z');
    addPath('M3 8.5h14M13 12h1.5');
  } else if (kind === 'reports') {
    addPath('M4 16V10M8.5 16V6M13 16V8.5M16.5 16V4.5M3 16h14');
  } else if (kind === 'chevron') {
    addPath('M7.5 5l5 5-5 5');
  } else if (kind === 'back') {
    addPath('M12.5 5l-5 5 5 5');
  } else if (kind === 'refresh') {
    addPath('M16 10a6 6 0 1 1-1.5-4');
    addPath('M16 4v3.5h-3.5');
  } else if (kind === 'seed') {
    addPath('M10 3v14M3 10h14');
  } else if (kind === 'lock') {
    addPath('M6 9V6.5a4 4 0 0 1 8 0V9M5 9h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z');
  } else if (kind === 'shield') {
    addPath('M10 2.5l6 2.5v4.5c0 4-2.5 6.8-6 8-3.5-1.2-6-4-6-8V5l6-2.5z');
  }
  return svg;
}

function parseIsoDateUtcMs(raw) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(raw || '').trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return Date.UTC(y, mo - 1, d);
}

function getVnIsoDate(nowMs = Date.now()) {
  const ms = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const vnDt = new Date(ms + 7 * 3_600_000);
  const y = vnDt.getUTCFullYear();
  const m = String(vnDt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(vnDt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Classify payment/debt due status in Vietnam timezone (GMT+7):
 *   < 0 days  -> 'overdue'  ('Quá hạn')
 *   0..3 days -> 'due_soon' ('Sắp đến hạn')
 *   > 3 days  -> 'upcoming' ('Chưa đến hạn')
 */
export function classifyDueStatusVn(dueDateIso, nowMs = Date.now()) {
  const todayVn = getVnIsoDate(nowMs);
  const todayMs = parseIsoDateUtcMs(todayVn);
  const raw = String(dueDateIso || '').trim();
  if (!raw || todayMs === null) {
    return { status: 'none', label: 'Chưa đặt hạn', daysRemaining: null, dueDateVn: '', todayVn };
  }
  let dueDateVn = '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    dueDateVn = raw;
  } else {
    const parsedMs = Date.parse(raw);
    if (Number.isFinite(parsedMs)) {
      dueDateVn = getVnIsoDate(parsedMs);
    } else {
      const m = /^(\d{4}-\d{2}-\d{2})/.exec(raw);
      if (m) dueDateVn = m[1];
    }
  }
  const dueMs = parseIsoDateUtcMs(dueDateVn);
  if (dueMs === null) {
    return { status: 'none', label: 'Chưa đặt hạn', daysRemaining: null, dueDateVn: '', todayVn };
  }
  const daysRemaining = Math.round((dueMs - todayMs) / 86_400_000);
  if (daysRemaining < 0) {
    return { status: 'overdue', label: 'Quá hạn', daysRemaining, dueDateVn, todayVn };
  }
  if (daysRemaining <= 3) {
    return { status: 'due_soon', label: 'Sắp đến hạn', daysRemaining, dueDateVn, todayVn };
  }
  return { status: 'upcoming', label: 'Chưa đến hạn', daysRemaining, dueDateVn, todayVn };
}

/**
 * Strictly verify whether actor is allowed to receive 24h payment/deposit due reminders.
 * HARD BLOCKS Sales, CTV, and Lan Anh (internal accountant dieuhanh.timestravel@gmail.com).
 */
export function canActorReceivePaymentDueReminder(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  const email = String(actor.email || '').trim().toLowerCase();
  if (email === LAN_ANH_INTERNAL_ACCOUNTANT_EMAIL) return false;
  if (actor.isInternalAccountantNoDeposit === true) return false;
  const roleText = String(actor.title || actor.accountantSubtype || '').toLowerCase();
  if (roleText.includes('noi bo') || roleText.includes('nội bộ')) return false;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  if (role === 'sales' || role === 'ctv') return false;
  if (actor.canDisbursePayment === true) return true;
  if (actor.permissions && actor.permissions.canDisbursePayment === true) return true;
  if (actor.permissions && actor.permissions.canDisbursePayment === false) return false;
  return Boolean(actor.isStrictAccountant === true);
}

/**
 * Strictly verify whether actor may view the "Công nợ Giám đốc" UI sub-tab (#19).
 * Allowed ONLY for Accountant & Founder. Completely hidden for Sales, CTV, and non-founder Managers.
 */
export function canViewDirectorDebtUi(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  const sub = resolveAccountingSubroleUi(actor);
  if (sub === 'accountant_tax' || sub === 'accountant_payment') return false;
  if (actor.pilotPersonaActive) {
    const pRole = String(actor.pilotPersonaRole || actor.staffRole || actor.role || '').trim().toLowerCase();
    return ['accountant', 'ops_accountant', 'founder', 'super_admin', 'director'].includes(pRole);
  }
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  if (role === 'sales' || role === 'ctv' || role === 'manager' || role === 'ops_manager') {
    if (actor.isStrictAccountant !== true && actor.isSuperAdmin !== true && actor.isFounderViewer !== true) {
      return false;
    }
  }
  if (
    actor.isStrictAccountant === true
    || actor.isAccountant === true
    || actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || actor.isFounder === true
  ) {
    return true;
  }
  return ['accountant', 'ops_accountant', 'founder', 'super_admin', 'director'].includes(role);
}

function isRealFounderActor(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.pilotPersonaActive || actor.isPersonaReadOnly === true) return false;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return Boolean(actor.isSuperAdmin === true || actor.isFounderViewer === true || actor.isFounder === true || role === 'founder' || role === 'super_admin');
}

function canActorMutateFinanceVouchers(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isPersonaReadOnly === true) return false;
  if (actor.pilotPersonaActive) {
    const isInteractiveGeneralAcc = Boolean(
      actor.isPilotInteractiveTest === true
      && actor.isPersonaReadOnly === false
      && (actor.pilotPersonaActive === 'accountant' || actor.pilotPersonaActive === 'accountant_general')
    );
    if (!isInteractiveGeneralAcc) return false;
  }
  if (actor.isFounderViewer === true || actor.isSuperAdmin === true || actor.isCeo === true) return false;
  if (actor.isTaxAccountant === true || actor.isPaymentAccountant === true) return false;
  const staffId = String(actor.staffId || '').trim().toUpperCase();
  return Boolean(
    actor.canMutateFinanceVouchers === true
    && (actor.isStrictAccountant === true || actor.isGeneralAccountant === true || staffId === 'NV005')
  );
}

const VALID_RECONCILE_TAB_SET = new Set([
  'PTC', 'PT', 'PC', 'RECONCILE_2027', 'UNALLOCATED', 'CQ', 'FUND_LEDGER', 'REVIEW_QUEUE', 'IMPORT_SHEET', 'QR_STAFF_POINTS'
]);

function resolveReconcileTabFromParams(p = {}) {
  if (!p || typeof p !== 'object') return '';
  const aliases = { PENDING_RECEIPT: 'PTC', RECEIPT: 'PT', PAYMENT: 'PC' };
  const norm = (raw) => {
    const u = String(raw || '').trim().toUpperCase();
    const mapped = aliases[u] || u;
    return VALID_RECONCILE_TAB_SET.has(mapped) ? mapped : '';
  };
  const byTab = norm(p.tab);
  if (byTab) return byTab;
  const byVoucher = norm(p.voucherType);
  if (byVoucher) return byVoucher;
  const dir = String(p.direction || '').trim().toLowerCase();
  if (dir === 'in') return 'PT';
  if (dir === 'out') return 'PC';
  return '';
}

export function resolveZoneAndSubTab(rawSection, rawSubTab, actor = {}, rawParams = {}) {
  const sec = String(rawSection || '').trim().toLowerCase();
  const sub = String(rawSubTab || '').trim().toLowerCase();
  const allowDirector = canViewDirectorDebtUi(actor);
  const accSubrole = resolveAccountingSubroleUi(actor);
  const allowPaymentHub = canAccessPaymentHubUi(actor);
  const allowDisbursement = canActorViewDisbursementSectionUi(actor);
  const allowClassify = canActorClassifyCashflowUi(actor);
  const hasByProposalPerm = canActorCreateDisbursementProposalUi(actor);
  const hasLegacyPaymentParams = Boolean(
    rawParams && typeof rawParams === 'object'
    && (rawParams.workflowTab || rawParams.codBucket || rawParams.legacyPaymentHub === true)
  );

  // NV006 Tax Accountant: strictly VAT overview (hub) or VAT invoices only —
  // Payment Hub, Đề nghị chi, Phân loại chi, Director Debt, Reserve Funds & P&L strictly hidden
  if (accSubrole === 'accountant_tax') {
    if (!sec || sec === 'hub' || sec === 'overview' || sec === 'dashboard' || sec === 'home' || sec === 'finance') {
      return { zone: 'hub', subTab: '' };
    }
    return { zone: 'reconcile', subTab: 'vat_invoices' };
  }

  // NV007 / AGM Payment Accountant (v6.11.70 AGM Overview + v6.11.68 Payment Hub):
  // Explicit section='hub' renders the AGM Payment Overview (AGM-desktop/mobile);
  // default empty/'overview'/'payment' preserves pending_transfer (E01) compatibility.
  if (accSubrole === 'accountant_payment') {
    if (sec === 'hub' || sec === 'agm_overview' || sec === 'role_overview') {
      return { zone: 'hub', subTab: '' };
    }
    if (!sec || sec === 'overview' || sec === 'home' || sec === 'finance') {
      return { zone: 'payment', subTab: 'pending_transfer' };
    }
    if (sec === 'disbursement' || sec === 'disbursement_proposals' || sec === 'de_nghi_chi' || sec === 'dnc') {
      return allowDisbursement
        ? { zone: 'disbursement', subTab: sub || 'pending_approval' }
        : { zone: 'payment', subTab: 'pending_transfer' };
    }
    if (sec === 'payment' || sec === 'payments' || sec === 'payment_hub' || sec === 'thanhtoan') {
      const cleanPaySub = (!sub || sub === 'overview' || sub === 'payment_hub') ? 'pending_transfer' : sub;
      return { zone: 'payment', subTab: cleanPaySub };
    }
    if (sec === 'debts' || sec === 'congno' || sec === 'debt' || sec === 'receivable' || sec === 'payable') {
      return { zone: 'debts', subTab: 'customer_supplier_debt' };
    }
    if (
      sec === 'reconcile'
      || sec === 'thuchi'
      || sec === 'vouchers'
      || sec === 'cashflow'
      || sub === 'vouchers'
      || sub === 'reconcile_2027'
      || sub === 'pending_receipt'
      || sub === 'receipt'
      || sub === 'payment'
    ) {
      return { zone: 'reconcile', subTab: 'reconcile_2027' };
    }
    return { zone: 'payment', subTab: 'pending_transfer' };
  }

  if (sec === 'disbursement' || sec === 'disbursement_proposals' || sec === 'de_nghi_chi' || sec === 'dnc') {
    return allowDisbursement ? { zone: 'disbursement', subTab: sub || 'pending_approval' } : { zone: 'hub', subTab: '' };
  }

  if (sec === 'cashflow_classify' || sec === 'phan_loai_chi' || sec === 'classify' || sec === 'cost_allocation' || sec === 'phan_bo_chi_phi') {
    const wantsAlloc = sec === 'cost_allocation' || sec === 'phan_bo_chi_phi' || sub === 'cost_allocation' || sub === 'phan_bo_chi_phi';
    return allowClassify ? { zone: 'cashflow_classify', subTab: wantsAlloc ? 'cost_allocation' : (sub || 'unclassified') } : { zone: 'hub', subTab: '' };
  }

  if (sec === 'payment' || sec === 'payments' || sec === 'payment_hub' || sec === 'thanhtoan') {
    return allowPaymentHub ? { zone: 'payment', subTab: 'payment_hub' } : { zone: 'hub', subTab: '' };
  }

  if (!sec || sec === 'hub' || sec === 'overview' || sec === 'home' || sec === 'finance') {
    if (sub === 'vouchers' || sub === 'reconcile' || sub === 'reconcile_2027' || sub === 'pending_receipt' || sub === 'receipt' || sub === 'payment') {
      return { zone: 'reconcile', subTab: 'reconcile_2027' };
    }
    if (sub === 'vat' || sub === 'vat_invoices' || sub === 'invoices') {
      return { zone: 'reconcile', subTab: 'vat_invoices' };
    }
    if (sub === 'commissions' || sub === 'payroll_multi_period') {
      return { zone: 'payroll_commissions', subTab: sub === 'payroll_multi_period' ? 'payroll_multi_period' : 'commissions' };
    }
    if (sub === 'director_debt') {
      return { zone: 'debts', subTab: allowDirector ? 'director_debt' : 'customer_supplier_debt' };
    }
    if (sub === 'debts' || sub === 'congno' || sub === 'customer_supplier_debt') {
      return { zone: 'debts', subTab: 'customer_supplier_debt' };
    }
    return { zone: 'hub', subTab: '' };
  }
  if (sec === 'invoices' || sec === 'vat' || sec === 'hoadon') {
    return { zone: 'reconcile', subTab: 'vat_invoices' };
  }
  if (sec === 'reconcile' || sec === 'thuchi' || sec === 'vouchers' || sec === 'cashflow' || sec === 'ptc' || sec === 'gd' || sec === 'cq') {
    const resolvedSub = (sub === 'vat_invoices' || sub === 'invoices' || sub === 'vat') ? 'vat_invoices' : 'reconcile_2027';
    return { zone: 'reconcile', subTab: resolvedSub };
  }
  if (sec === 'director_debt' || sec === 'congno_giamdoc') {
    return { zone: 'debts', subTab: allowDirector ? 'director_debt' : 'customer_supplier_debt' };
  }
  if (sec === 'debts' || sec === 'congno' || sec === 'debt' || sec === 'receivable' || sec === 'payable') {
    const wantsDirector = sub === 'director_debt' || sub === 'congno_giamdoc';
    return { zone: 'debts', subTab: (wantsDirector && allowDirector) ? 'director_debt' : 'customer_supplier_debt' };
  }
  if (sec === 'payroll_commissions' || sec === 'commissions' || sec === 'hoahong' || sec === 'commission' || sec === 'payroll' || sec === 'luong') {
    const wantsPayroll = sec === 'payroll' || sec === 'luong' || sub === 'payroll_multi_period' || sub === 'payroll' || sub === 'multi_period_cost';
    return { zone: 'payroll_commissions', subTab: wantsPayroll ? 'payroll_multi_period' : 'commissions' };
  }
  if (sec === 'reports' || sec === 'baocao' || sec === 'report' || sec === 'reserve_funds' || sec === 'report_2027' || sec === 'mau6' || sec === 'finance_report' || sec === 'unified_summary' || sec === 'supplier_nights' || sec === 'hotel_room_nights') {
    const wantsReserve = sec === 'reserve_funds' || sub === 'reserve_funds' || sub === 'report_2027_dp';
    const wantsSupplierNights = sec === 'supplier_nights' || sec === 'hotel_room_nights' || sub === 'supplier_nights' || sub === 'hotel_room_nights';
    return { zone: 'reports', subTab: wantsReserve ? 'reserve_funds' : (wantsSupplierNights ? 'supplier_nights' : 'unified_summary') };
  }
  return { zone: 'hub', subTab: '' };
}

/**
 * Pure deterministic multi-period cost allocation schedule builder matching backend
 * functions/api/ops-vouchers.js:buildAllocationSchedule (ZERO fake Live data!).
 */
export function buildCostAllocationScheduleUi(totalAmount, periods, startYm) {
  const n = Math.max(1, Math.min(60, Math.floor(Number(periods) || 1)));
  const total = Math.max(0, Math.round(Number(totalAmount) || 0));
  if (n <= 1 || !/^\d{4}-\d{2}$/.test(String(startYm || '').trim())) return [];
  const base = Math.floor(total / n);
  const schedule = [];
  let allocated = 0;
  for (let i = 0; i < n; i += 1) {
    const amt = i === n - 1 ? (total - allocated) : base;
    allocated += amt;
    schedule.push({
      periodIndex: i + 1,
      ym: addMonthsToYm(startYm, i),
      amount: amt
    });
  }
  return schedule;
}

function formatCostAllocOfficeLabel(code) {
  const c = String(code || '').trim().toUpperCase();
  if (c === 'VPHN') return 'Hà Nội';
  if (c === 'VPDN' || c === 'VPĐN') return 'Đà Nẵng';
  if (c === 'VPPT') return 'Phú Thọ';
  if (c === 'VPHCM') return 'Hồ Chí Minh';
  if (c === 'HQ' || c === 'ALL' || !c) return 'Toàn công ty';
  return c;
}

function formatCostAllocPeriodRange(startYm, endYm) {
  const sm = /^(\d{4})-(\d{2})$/.exec(String(startYm || ''));
  const em = /^(\d{4})-(\d{2})$/.exec(String(endYm || ''));
  if (!sm && !em) return '—';
  if (sm && em && sm[1] === em[1]) {
    return `T${sm[2]}\u2013T${em[2]}/${sm[1]}`;
  }
  if (sm && em) return `T${sm[2]}/${sm[1]}\u2013T${em[2]}/${em[1]}`;
  return startYm || endYm;
}

function formatCostAllocDateVi(raw) {
  const s = String(raw || '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (!m) return s || '—';
  return `${m[3]}/${m[2]}/${m[1]}`;
}

/**
 * Pure normalizer reading ONLY real ops_vouchers_cash multi-period allocation records
 * (`allocationPeriods > 1` or `allocationSchedule.length > 1`) — ZERO fake Live data!
 */
export function normalizeCostAllocationRecords(vouchers = [], selectedYm = '') {
  const ym = /^\d{4}-\d{2}$/.test(String(selectedYm || '').trim())
    ? String(selectedYm).trim()
    : getVnIsoDate().slice(0, 7);
  const list = Array.isArray(vouchers) ? vouchers : [];
  const records = [];

  for (const v of list) {
    if (!v || typeof v !== 'object') continue;
    const st = String(v.status || '').trim().toLowerCase();
    if (st === 'voided' || st === 'cancelled' || st === 'deleted') continue;

    const rawSchedule = Array.isArray(v.allocationSchedule) ? v.allocationSchedule : [];
    const rawPeriods = Math.floor(Number(v.allocationPeriods) || 0);
    const periods = rawSchedule.length > 1 ? rawSchedule.length : rawPeriods;
    if (periods <= 1) continue;

    const totalApprovedVnd = Math.max(0, Math.round(Number(v.amount ?? v.approvedAmount ?? v.totalAmount ?? 0) || 0));
    const fallbackStart = String(
      v.allocationStartMonth
      || v.benefitMonth
      || (v.voucherDate ? String(v.voucherDate).slice(0, 7) : '')
      || (v.statementDate ? String(v.statementDate).slice(0, 7) : '')
      || ym
    ).slice(0, 7);

    const schedule = rawSchedule.length > 1
      ? rawSchedule.map((step, idx) => ({
          periodIndex: Number(step?.periodIndex) || (idx + 1),
          ym: String(step?.ym || addMonthsToYm(fallbackStart, idx)).slice(0, 7),
          amount: Math.max(0, Math.round(Number(step?.amount ?? step?.amountVnd) || 0)),
          locked: Boolean(step?.locked === true || step?.isLocked === true)
        }))
      : buildCostAllocationScheduleUi(totalApprovedVnd, periods, fallbackStart).map((step) => ({
          ...step,
          locked: false
        }));

    if (!schedule.length) continue;

    const startYm = schedule[0].ym;
    const endYm = schedule[schedule.length - 1].ym;

    let actualPaidVnd = 0;
    if (v.verifiedPaidVnd !== undefined && v.verifiedPaidVnd !== null) {
      actualPaidVnd = Math.max(0, Math.round(Number(v.verifiedPaidVnd) || 0));
    } else if (v.actualPaidVnd !== undefined && v.actualPaidVnd !== null) {
      actualPaidVnd = Math.max(0, Math.round(Number(v.actualPaidVnd) || 0));
    } else if (v.paidAmount !== undefined && v.paidAmount !== null) {
      actualPaidVnd = Math.max(0, Math.round(Number(v.paidAmount) || 0));
    } else if (
      Boolean(String(v.statementDate || '').trim())
      || String(v.reconcileStatus || '').toLowerCase() === 'matched'
      || String(v.paymentStatus || '').toLowerCase() === 'paid'
      || st === 'paid'
    ) {
      actualPaidVnd = totalApprovedVnd;
    }

    let expenseThisMonthVnd = 0;
    let allocatedCumulativeVnd = 0;
    const enrichedSchedule = schedule.map((step) => {
      let stepStatus = 'FUTURE';
      if (step.ym < ym) {
        stepStatus = 'ALLOCATED';
        allocatedCumulativeVnd += step.amount;
      } else if (step.ym === ym) {
        stepStatus = 'CURRENT';
        expenseThisMonthVnd += step.amount;
        allocatedCumulativeVnd += step.amount;
      }
      return { ...step, status: stepStatus };
    });

    const remainingAllocVnd = Math.max(0, totalApprovedVnd - allocatedCumulativeVnd);
    let statusKey = 'ALLOCATING';
    let statusLabel = 'Đang phân bổ';
    if (ym < startYm) {
      statusKey = 'NOT_STARTED';
      statusLabel = 'Chưa bắt đầu';
    } else if (remainingAllocVnd <= 0 || ym >= endYm) {
      statusKey = 'COMPLETED';
      statusLabel = 'Đã phân bổ xong';
    }

    const isLocked = Boolean(v.isLocked === true || v.periodLocked === true || v.locked === true);
    const reconciliationDiffVnd = totalApprovedVnd - actualPaidVnd;
    const hasReconciliationMismatch = reconciliationDiffVnd !== 0;

    const rawOffice = String(v.branchOffice || v.officeCode || v.office || 'HQ').trim().toUpperCase();
    const officeCode = rawOffice === 'VPĐN' ? 'VPDN' : (rawOffice || 'HQ');

    records.push({
      id: String(v.id || v.voucherId || v.voucherNo || `alloc_${records.length + 1}`),
      voucherNo: String(v.voucherNo || v.code || '—').trim(),
      title: String(v.reason || v.description || v.note || v.categoryLabel || 'Khoản chi phân bổ').trim(),
      note: String(v.note || '').trim(),
      partyName: String(v.partyName || v.supplierName || '').trim(),
      officeCode,
      officeLabel: formatCostAllocOfficeLabel(officeCode),
      voucherDate: String(v.voucherDate || v.statementDate || v.createdAt || '').slice(0, 10),
      statementDate: String(v.statementDate || '').slice(0, 10),
      txId: String(v.bankTxId || v.txId || (Array.isArray(v.linkedTxIds) ? v.linkedTxIds[0] : '') || '').trim(),
      fundAccountGroup: String(v.accountGroup || v.fundAccountGroup || 'COMPANY_BANK').trim(),
      periods: schedule.length,
      startYm,
      endYm,
      periodRangeLabel: formatCostAllocPeriodRange(startYm, endYm),
      schedule: enrichedSchedule,
      totalApprovedVnd,
      actualPaidVnd,
      expenseThisMonthVnd,
      allocatedCumulativeVnd,
      remainingAllocVnd,
      statusKey,
      statusLabel,
      isLocked,
      hasReconciliationMismatch,
      reconciliationDiffVnd
    });
  }

  return records;
}

/**
 * Pure extractor for Finance Overview (Founder & KTT) reading 100% directly from
 * getUnifiedSummaryReport payload — ZERO custom revenue/cost/profit formulas!
 */
export function extractOverviewMetricsFromUnifiedReport(report, office = 'ALL') {
  const safeOffice = String(office || 'ALL').trim().toUpperCase();
  const colKey = ['VPPT', 'VPDN', 'VPHN', 'HQ'].includes(safeOffice) ? safeOffice : 'TOTAL';
  const groups = Array.isArray(report?.groups) ? report.groups : [];
  const hasData = report?.hasData !== false && groups.length > 0;
  const byId = new Map(groups.map((g) => [g.id, g]));
  const pickVal = (obj) => {
    if (!hasData || !obj || typeof obj !== 'object') return null;
    const raw = obj[colKey];
    if (raw === null || raw === undefined) return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  };
  const g1 = byId.get('GROUP_I_REVENUE');
  const g2 = byId.get('GROUP_II_COSTS');
  const g2Subs = Array.isArray(g2?.subRows) ? g2.subRows : [];
  const g2Paid = g2Subs.find((s) => s.key === 'paid');
  const g2Rem = g2Subs.find((s) => s.key === 'remaining_payable');
  const g4 = byId.get('GROUP_IV_REMAINING_RECEIVABLE');
  const g7 = byId.get('GROUP_VII_COMPANY_NET_PL');

  return {
    colKey,
    hasData,
    groupsById: byId,
    thu: { groupId: 'GROUP_I_REVENUE', projected: pickVal(g1?.projected), actual: pickVal(g1?.actual) },
    chiPhi: { groupId: 'GROUP_II_COSTS', projected: pickVal(g2?.projected), actual: pickVal(g2?.actual) },
    daChi: { groupId: 'GROUP_II_COSTS', projected: pickVal(g2Paid?.projected), actual: pickVal(g2Paid?.actual) },
    conPhaiThu: { groupId: 'GROUP_IV_REMAINING_RECEIVABLE', projected: pickVal(g4?.projected), actual: pickVal(g4?.actual) },
    conPhaiChi: { groupId: 'GROUP_II_COSTS', projected: pickVal(g2Rem?.projected), actual: pickVal(g2Rem?.actual) },
    laiLo: { groupId: 'GROUP_VII_COMPANY_NET_PL', projected: pickVal(g7?.projected), actual: pickVal(g7?.actual) }
  };
}

function buildOverviewMonthOptions(nowMs = Date.now()) {
  const vnNow = getCurrentVnYearMonth(nowMs);
  const maxYr = Math.max(2027, vnNow.year);
  const opts = [];
  for (let yr = 2026; yr <= maxYr; yr += 1) {
    for (let m = 1; m <= 12; m += 1) {
      const mm = String(m).padStart(2, '0');
      opts.push({ key: `${yr}-${mm}`, label: `Tháng ${mm}/${yr}` });
    }
  }
  return opts;
}

const OVERVIEW_MONTH_OPTIONS = Object.freeze(buildOverviewMonthOptions());
const OVERVIEW_OFFICE_OPTIONS = Object.freeze([
  { key: 'ALL', label: 'Toàn công ty' },
  { key: 'VPPT', label: 'VP Phú Thọ' },
  { key: 'VPDN', label: 'VP Đà Nẵng' },
  { key: 'VPHN', label: 'VP Hà Nội' },
  { key: 'HQ', label: 'Trụ sở' }
]);

export function normalizeHubSummary(res = {}) {
  const s = (res && typeof res === 'object') ? (res.summary || res.data || res) : {};
  const counts = (s.counts && typeof s.counts === 'object') ? s.counts : s;

  const recheckOrdersCount = Math.max(0, Number(
    counts.recheckCommentsCount
    ?? counts.recheckOrdersCount
    ?? counts.editRequestsPendingCount
    ?? counts.needFixOrdersCount
    ?? counts.ordersPendingRecheck
    ?? 0
  ) || 0);
  const pendingReceiptsCount = Math.max(0, Number(
    counts.pendingReceiptsCount
    ?? counts.ptcCount
    ?? counts.pendingPtcCount
    ?? 0
  ) || 0);
  const qrAutoReceiptCount = Math.max(0, Number(
    counts.qrAutoReceiptCount
    ?? s.qrAutoReceiptCount
    ?? 0
  ) || 0);
  const mbAutoReceiptLiveEnabled = Boolean(
    s.mbAutoReceiptLiveEnabled === true
    || counts.mbAutoReceiptLiveEnabled === true
    || res?.mbAutoReceiptLiveEnabled === true
  );

  // Mục 4 (v6.11.97): Strictly separate pending IN (GD + PTC) vs pending OUT (GD), with full backward compatibility
  const hasSplitPendingInOut = [
    counts.pendingInGdCount, s.pendingInGdCount, res?.pendingInGdCount,
    counts.pendingInGdAmount, s.pendingInGdAmount, res?.pendingInGdAmount,
    counts.pendingInPtcCount, s.pendingInPtcCount, res?.pendingInPtcCount,
    counts.pendingInPtcAmount, s.pendingInPtcAmount, res?.pendingInPtcAmount,
    counts.pendingOutGdCount, s.pendingOutGdCount, res?.pendingOutGdCount,
    counts.pendingOutGdAmount, s.pendingOutGdAmount, res?.pendingOutGdAmount
  ].some((v) => v !== undefined && v !== null);

  const pendingInGdCount = Math.max(0, Number(
    counts.pendingInGdCount
    ?? s.pendingInGdCount
    ?? res?.pendingInGdCount
    ?? 0
  ) || 0);
  const pendingInGdAmount = Math.max(0, Number(
    s.pendingInGdAmount
    ?? counts.pendingInGdAmount
    ?? res?.pendingInGdAmount
    ?? 0
  ) || 0);
  const pendingInPtcCount = Math.max(0, Number(
    counts.pendingInPtcCount
    ?? s.pendingInPtcCount
    ?? res?.pendingInPtcCount
    ?? pendingReceiptsCount
    ?? 0
  ) || 0);
  const pendingInPtcAmount = Math.max(0, Number(
    s.pendingInPtcAmount
    ?? counts.pendingInPtcAmount
    ?? res?.pendingInPtcAmount
    ?? 0
  ) || 0);
  const pendingOutGdCount = Math.max(0, Number(
    counts.pendingOutGdCount
    ?? s.pendingOutGdCount
    ?? res?.pendingOutGdCount
    ?? 0
  ) || 0);
  const pendingOutGdAmount = Math.max(0, Number(
    s.pendingOutGdAmount
    ?? counts.pendingOutGdAmount
    ?? res?.pendingOutGdAmount
    ?? 0
  ) || 0);
  const pendingInTotalCount = pendingInGdCount + pendingInPtcCount;
  const pendingInAmount = Math.max(0, Number(
    s.pendingInAmount
    ?? counts.pendingInAmount
    ?? res?.pendingInAmount
    ?? (pendingInGdAmount + pendingInPtcAmount)
  ) || 0);

  const unallocatedTxCount = Math.max(0, Number(
    counts.unallocatedTxCount
    ?? counts.unallocatedGdCount
    ?? counts.unallocatedCount
    ?? (hasSplitPendingInOut ? (pendingInGdCount + pendingOutGdCount) : 0)
  ) || 0);
  const unallocatedAmount = Math.max(0, Number(
    s.unallocatedAmount
    ?? counts.unallocatedAmount
    ?? 0
  ) || 0);
  const reviewQueueCount = Math.max(0, Number(
    counts.reviewQueueCount
    ?? counts.reconcileReviewCount
    ?? counts.ambiguousQueueCount
    ?? 0
  ) || 0);
  const pendingVatCount = Math.max(0, Number(
    counts.pendingVatCount
    ?? counts.vatPendingCount
    ?? counts.invoicePendingCount
    ?? 0
  ) || 0);
  const pendingCommissionCount = Math.max(0, Number(
    counts.pendingCommissionCount
    ?? counts.commissionPendingCount
    ?? counts.commissionsPendingCount
    ?? 0
  ) || 0);
  const overdueDebtCount = Math.max(0, Number(
    counts.overdueDebtCount
    ?? counts.overduePayablesCount
    ?? counts.debtOverdueCount
    ?? 0
  ) || 0);
  const dueSoonDebtCount = Math.max(0, Number(
    counts.dueSoonDebtCount
    ?? counts.dueSoonPayablesCount
    ?? counts.debtDueSoonCount
    ?? 0
  ) || 0);
  const upcomingDebtCount = Math.max(0, Number(
    counts.upcomingDebtCount
    ?? 0
  ) || 0);
  const paymentDueReminder24hCount = Math.max(0, Number(
    counts.paymentDueReminder24hCount
    ?? s.paymentDueReminder24hCount
    ?? res?.paymentDueReminder24hCount
    ?? 0
  ) || 0);
  const customerRefundOrdersCount = Math.max(0, Number(
    counts.pendingRefundOrdersCount
    ?? counts.customerRefundOrdersCount
    ?? counts.refundRequiredCount
    ?? 0
  ) || 0);

  const computedTotal = recheckOrdersCount
    + pendingReceiptsCount
    + unallocatedTxCount
    + reviewQueueCount
    + pendingVatCount
    + pendingCommissionCount
    + customerRefundOrdersCount;

  const rawTotal = s.totalMyTasks ?? counts.totalMyTasks ?? s.totalPendingTasks ?? counts.totalPendingTasks;
  const totalPendingTasks = Number.isFinite(Number(rawTotal))
    ? Math.max(0, Number(rawTotal))
    : computedTotal;

  return {
    totalPendingTasks,
    recheckOrdersCount,
    pendingReceiptsCount,
    qrAutoReceiptCount,
    mbAutoReceiptLiveEnabled,
    unallocatedTxCount,
    unallocatedAmount,
    hasSplitPendingInOut,
    pendingInGdCount,
    pendingInGdAmount,
    pendingInPtcCount,
    pendingInPtcAmount,
    pendingInTotalCount,
    pendingInAmount,
    pendingOutGdCount,
    pendingOutGdAmount,
    reviewQueueCount,
    pendingVatCount,
    pendingCommissionCount,
    overdueDebtCount,
    dueSoonDebtCount,
    upcomingDebtCount,
    paymentDueReminder24hCount,
    customerRefundOrdersCount
  };
}

/**
 * Mount Finance Hub Overview (4-Zone Architecture) and coordinate navigation across all sub-screens.
 * @param {HTMLElement} host
 * @param {object} ctx
 * @param {object} params
 * @returns {Promise<Function>} cleanup function
 */
export async function mountOpsFinanceHubView(host, ctx = {}, params = {}) {
  const doc = ctx.doc || host?.ownerDocument || globalThis.document;
  const actor = ctx.actor || {};
  const toast = typeof ctx.onToast === 'function' ? ctx.onToast : () => {};
  const rootModalHost = doc.getElementById('tt-ops-root') || doc.body;

  const activeEnv = String(ctx.bootstrap?.config?.activeDataEnv || 'pilot').trim().toLowerCase();
  const isPersonaReadOnly = Boolean(
    actor.isPersonaReadOnly === true
    || (actor.pilotPersonaActive && actor.isPilotInteractiveTest !== true)
  );
  const canSeedPilot = activeEnv === 'pilot' && !isPersonaReadOnly && Boolean(actor.isSuperAdmin || actor.isStrictAccountant);
  const canMutate = canActorMutateFinanceVouchers(actor);
  const canCreateOutsideVoucher = Boolean(
    canActorCreateOutsideVoucherUi(actor, { dataEnv: activeEnv })
    || (canMutate && (actor.canCreateOutsideVoucher === true || actor.isGeneralAccountant === true || String(actor.staffId || '').trim().toUpperCase() === 'NV005'))
  );
  const canViewTechnicalGuide = Boolean(actor.canViewTechnicalAdmin === true || isRealFounderActor(actor));
  const allowDirectorDebt = canViewDirectorDebtUi(actor);
  const isFounder = isRealFounderActor(actor);
  const accountingSubrole = resolveAccountingSubroleUi(actor);
  const allowPaymentHub = canAccessPaymentHubUi(actor);
  const allowDisbursement = canActorViewDisbursementSectionUi(actor);
  const allowClassify = canActorClassifyCashflowUi(actor);

  let destroyed = false;
  const initialRoute = resolveZoneAndSubTab(params?.section || params?.zone || 'hub', params?.subTab || '', actor, params);
  let activeZone = initialRoute.zone;
  let activeSubTab = initialRoute.subTab;
  let activeSubParams = params && typeof params === 'object' ? { ...params } : {};
  let childCleanup = null;
  let activeModalBackdrop = null;
  let renderSeq = 0;

  let loadingSummary = true;
  let summaryError = '';
  let summary = normalizeHubSummary({});
  let qrStaffPointsSummary = {
    rows: [],
    totals: { staffCount: 0, qrAutoPaidOrdersCount: 0, qrPointsTotal: 0, qrPointsValueVnd: 0 },
    mbAutoReceiptLiveEnabled: false
  };
  let tasksExpanded = false;
  let seeding = false;

  // Director Debt state (#19, #22 + M13 2-Way CNGD-2027-001)
  let directorDebtState = {
    loading: false,
    error: '',
    directionFilter: 'ALL', // 'ALL' | 'PHAI_TRA' | 'PHAI_THU'
    openingVerified: null,
    openingBalanceStatus: '',
    ceoDebtWriteLocked: false,
    companyOwesDirector: null,
    directorOwesCompany: null,
    agreements: [],
    parties: DIRECTOR_DEBT_DEFAULT_PARTIES_UI.map((name) => ({
      partyName: name,
      active: true,
      openingBalance: 0,
      openingStatus: 'PENDING_VERIFICATION',
      totalPrincipalIn: 0,
      totalPrincipalOut: 0,
      closingPrincipalBalance: 0,
      totalInterestIn: 0,
      totalInterestOut: 0,
      netInterest: 0,
      movements: []
    })),
    legacyMigratedCount: 0
  };

  // Reports 2027 & Reserve Funds state (M35.18 + M16: default to current Vietnam month — 0 hardcoded month 6!)
  const vnCurrentYm = getCurrentVnYearMonth(params?.nowMs ?? ctx?.nowMs ?? Date.now());
  const currentVnQuarterKey = `${vnCurrentYm.year}-Q${Math.floor((vnCurrentYm.month - 1) / 3) + 1}`;
  const initRfYear = Number(params?.year) >= 2026 ? Math.floor(Number(params.year)) : Math.max(2027, vnCurrentYm.year);
  const initRfMonth = (Number(params?.month) >= 1 && Number(params?.month) <= 12) ? Math.floor(Number(params.month)) : vnCurrentYm.month;
  let reportsReadOnlyState = {
    loading: false,
    mode: 'ACTUAL', // 'ACTUAL' | 'PLANNED'
    reserveYear: initRfYear,
    reserveMonth: initRfMonth,
    monthMenuOpen: false,
    serverCanEdit: null,
    reserveFunds: {
      stale: false,
      items: [],
      totals: {
        totalAnnualBudget: 0,
        totalPlannedBudget: 0,
        totalAccruedYtd: 0,
        totalActualIn: 0,
        totalActualOut: 0,
        totalActualNetSpend: 0,
        totalRemainingBudget: 0,
        unbudgetedActualSpendVnd: 0
      }
    },
    report2027: {
      formulaPendingLanAnh: true,
      bannerText: 'Chờ Lan Anh xác nhận công thức chính thức',
      groups: REPORT_2027_GROUPS_7_UI.map((g) => ({
        ...g,
        VPPT: 0,
        VPDN: 0,
        VPHN: 0,
        HQ: 0,
        TOTAL: 0
      }))
    }
  };

  // M35.18 Inline editor state (collapsed on initial render -> 0 <form>/<input> in initial DOM!)
  let reserveEditorState = {
    mode: null, // null | 'edit' | 'create'
    surface: 'desktop', // 'desktop' | 'mobile' | 'shared'
    code: '',
    saving: false,
    error: '',
    original: null,
    draft: null
  };

  // v6.11.65 Item #6 + v6.11.89: Unified Summary Report state (default current VN month/quarter/year, ZERO hardcoded 2026-12)
  const initUrPeriodType = ['month', 'quarter', 'year'].includes(String(params?.periodType || '').toLowerCase())
    ? String(params.periodType).toLowerCase()
    : 'month';
  const initUrPeriodKey = String(params?.periodKey || params?.ym || '').trim()
    || (initUrPeriodType === 'year'
      ? String(vnCurrentYm.year)
      : (initUrPeriodType === 'quarter' ? currentVnQuarterKey : vnCurrentYm.ym));
  let unifiedReportState = {
    loading: false,
    error: '',
    periodType: initUrPeriodType,
    periodKey: initUrPeriodKey,
    office: String(params?.office || params?.branch || 'ALL').trim().toUpperCase() || 'ALL',
    mode: ['actual', 'projected', 'compare'].includes(String(params?.mode || '').toLowerCase())
      ? String(params.mode).toLowerCase()
      : 'actual',
    openDropdown: '', // '' | 'period' | 'office'
    data: null
  };

  // v6.11.70 + v6.11.89 Overview state (default current VN month via Asia/Ho_Chi_Minh, ZERO hardcoded 2026-12)
  const initOvPeriodKey = /^\d{4}-\d{2}$/.test(String(params?.periodKey || params?.ym || '').trim())
    ? String(params.periodKey || params.ym).trim()
    : vnCurrentYm.ym;
  let overviewState = {
    periodKey: initOvPeriodKey,
    office: String(params?.office || params?.branch || 'ALL').trim().toUpperCase() || 'ALL',
    loading: false,
    reportData: null,
    agmStats: {
      loaded: false,
      pendingTransfer: null,
      uncSent: null,
      waitingReconcile: null,
      verifiedPaid: null
    },
    taxStats: {
      loaded: false,
      companyUnrequested: null,
      pendingVat: null,
      missingInvoiceNo: null,
      issuedInMonth: null,
      priorityItems: []
    },
    exportingTaxExcel: false
  };

  async function loadOverviewData() {
    if (destroyed) return;
    overviewState.loading = true;
    try {
      if (accountingSubrole === 'accountant_tax') {
        // STRICT RBAC: Tax Accountant ONLY reads tax dashboard / VAT invoice data (ZERO NET/profit/payment/disbursement)
        let res = null;
        if (ctx.client && typeof ctx.client.getRoleDashboardV696 === 'function') {
          res = await ctx.client.getRoleDashboardV696({
            roleKey: 'accountant_tax',
            period: 'this_month',
            ym: overviewState.periodKey
          }).catch(() => null);
        }
        if (destroyed) return;
        if (res && typeof res === 'object') {
          const kpi = res.kpiCards || {};
          const rec = res.orderReconciliation || {};
          const invOv = res.invoiceOverview || {};
          const pickCount = (v) => (v !== null && v !== undefined && Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v))) : null);
          overviewState.taxStats = {
            loaded: true,
            companyUnrequested: pickCount(rec.companyBankUnrequestedCount ?? invOv.missingVatInfoOrders),
            pendingVat: pickCount(kpi.openAllPeriodsCount ?? invOv.pendingVatRequests),
            missingInvoiceNo: pickCount(invOv.pendingDocChecks ?? rec.companyBankUnissuedCount),
            issuedInMonth: pickCount(invOv.issuedInvoices),
            priorityItems: Array.isArray(res.priorityToday) ? res.priorityToday : []
          };
        }
        return;
      }

      if (accountingSubrole === 'accountant_payment') {
        // STRICT RBAC: AGM / Payment Accountant ONLY reads payment/disbursement workflow data (ZERO VAT/profit/approval)
        const [payRes, dncRes] = await Promise.all([
          ctx.client && typeof ctx.client.listPaymentHub === 'function'
            ? ctx.client.listPaymentHub({ ym: overviewState.periodKey }).catch(() => null)
            : Promise.resolve(null),
          ctx.client && typeof ctx.client.listDisbursementProposals === 'function'
            ? ctx.client.listDisbursementProposals({ ym: overviewState.periodKey }).catch(() => null)
            : Promise.resolve(null)
        ]);
        if (destroyed) return;
        if (payRes || dncRes) {
          const pendingArr = Array.isArray(payRes?.pendingTransfer) ? payRes.pendingTransfer : null;
          const waitingArr = Array.isArray(payRes?.transferredWaitingStatement) ? payRes.transferredWaitingStatement : null;
          const recArr = Array.isArray(payRes?.reconciledOnStatement) ? payRes.reconciledOnStatement : null;
          const propsArr = Array.isArray(dncRes?.proposals) ? dncRes.proposals : (Array.isArray(dncRes?.myProposals) ? dncRes.myProposals : []);
          const approvedPc = propsArr.filter((p) => String(p?.status || '').toLowerCase() === 'approved_pending_transfer');
          const uncSentCount = waitingArr !== null
            ? waitingArr.length
            : (approvedPc.length ? approvedPc.filter((p) => p.uncSent === true).length : null);
          const pendingCount = pendingArr !== null
            ? pendingArr.length
            : (dncRes ? approvedPc.length : null);
          const waitRecCount = waitingArr !== null
            ? waitingArr.length
            : (payRes ? 0 : null);
          const verifiedCount = recArr !== null
            ? recArr.length
            : null;
          overviewState.agmStats = {
            loaded: true,
            pendingTransfer: pendingCount,
            uncSent: uncSentCount,
            waitingReconcile: waitRecCount,
            verifiedPaid: verifiedCount
          };
        }
        return;
      }

      // Founder & KTT (accountant_general): 100% shared data from getUnifiedSummaryReport — ZERO custom formulas!
      const q = {
        periodType: 'month',
        periodKey: overviewState.periodKey,
        office: overviewState.office,
        mode: 'compare'
      };
      let res = null;
      if (ctx.client && typeof ctx.client.getUnifiedSummaryReport === 'function') {
        res = await ctx.client.getUnifiedSummaryReport(q).catch(() => null);
      } else if (ctx.client && typeof ctx.client._request === 'function') {
        res = await ctx.client._request('/api/ops-reports', {
          method: 'POST',
          body: { action: 'unified_summary_report', ...q }
        }).catch(() => null);
      }
      if (destroyed) return;
      overviewState.reportData = (res && Array.isArray(res.groups) && res.groups.length > 0) ? res : null;
    } finally {
      overviewState.loading = false;
      if (!destroyed && activeZone === 'hub') renderHub();
    }
  }

  host.innerHTML = '';
  const root = el(doc, 'div', 'ops-fin-hub-page');
  root.setAttribute('data-ops-finance-hub', 'v6836');
  root.setAttribute('data-finance-zones-version', '4zones');
  host.appendChild(root);

  function syncFinanceGuideDomAttrs(zoneVal = activeZone, subTabVal = activeSubTab) {
    const normZone = String(zoneVal || 'hub').trim().toLowerCase() || 'hub';
    const normSub = normZone === 'hub' ? '' : String(subTabVal || '').trim().toLowerCase();
    root.setAttribute('data-finance-active-zone', normZone);
    root.setAttribute('data-finance-active-subtab', normSub);
    if (host && typeof host.setAttribute === 'function') {
      host.setAttribute('data-finance-active-zone', normZone);
      host.setAttribute('data-finance-active-subtab', normSub);
    }
  }
  syncFinanceGuideDomAttrs(activeZone, activeSubTab);

  function closeModal() {
    if (activeModalBackdrop && activeModalBackdrop.parentNode) {
      activeModalBackdrop.parentNode.removeChild(activeModalBackdrop);
    }
    activeModalBackdrop = null;
  }

  function runChildCleanup() {
    closeModal();
    if (typeof childCleanup === 'function') {
      try { childCleanup(); } catch (_) {}
    } else if (childCleanup && typeof childCleanup.destroy === 'function') {
      try { childCleanup.destroy(); } catch (_) {}
    }
    childCleanup = null;
  }

  async function loadSummary() {
    if (destroyed) return;
    loadingSummary = true;
    summaryError = '';
    if (activeZone === 'hub') renderHub();

    try {
      const [sumRes, qrPtsRes] = await Promise.all([
        (accountingSubrole !== 'accountant_tax' && ctx.client && typeof ctx.client.getFinanceHubSummary === 'function')
          ? ctx.client.getFinanceHubSummary({})
          : Promise.resolve({}),
        (accountingSubrole !== 'accountant_tax' && ctx.client && typeof ctx.client.getQrStaffPointsSummary === 'function')
          ? ctx.client.getQrStaffPointsSummary({}).catch(() => null)
          : ((accountingSubrole !== 'accountant_tax' && ctx.client && typeof ctx.client.listQrStaffPoints === 'function')
              ? ctx.client.listQrStaffPoints({}).catch(() => null)
              : ((accountingSubrole !== 'accountant_tax' && ctx.client && typeof ctx.client._request === 'function')
                  ? ctx.client._request('/api/ops-vouchers', { method: 'POST', body: { action: 'qr_staff_points_summary' } }).catch(() => null)
                  : Promise.resolve(null)))
      ]);
      if (destroyed) return;
      summary = normalizeHubSummary(sumRes);
      if (qrPtsRes && Array.isArray(qrPtsRes.rows)) {
        qrStaffPointsSummary = {
          rows: qrPtsRes.rows,
          totals: qrPtsRes.totals || {
            staffCount: qrPtsRes.rows.length,
            qrAutoPaidOrdersCount: qrPtsRes.rows.reduce((s, r) => s + (Number(r.qrAutoPaidOrdersCount) || 0), 0),
            qrPointsTotal: qrPtsRes.rows.reduce((s, r) => s + (Number(r.qrPointsTotal) || 0), 0),
            qrPointsValueVnd: qrPtsRes.rows.reduce((s, r) => s + (Number(r.qrPointsValueVnd) || 0), 0)
          },
          mbAutoReceiptLiveEnabled: qrPtsRes.mbAutoReceiptLiveEnabled === true
        };
      } else {
        qrStaffPointsSummary = {
          ...qrStaffPointsSummary,
          mbAutoReceiptLiveEnabled: summary.mbAutoReceiptLiveEnabled === true
        };
      }
    } catch (err) {
      if (destroyed) return;
      summaryError = err?.message || 'Chưa tải được tổng hợp việc chờ xử lý';
    } finally {
      loadingSummary = false;
      if (!destroyed && activeZone === 'hub') renderHub();
    }
  }

  async function handleSeedPilotThe14() {
    if (!canSeedPilot || seeding) return;
    if (!ctx.client || typeof ctx.client.seedPilotThe14 !== 'function') {
      toast('Chưa kết nối API nạp dữ liệu mẫu Thẻ 14.', 'error');
      return;
    }
    seeding = true;
    renderHub();
    try {
      const res = await ctx.client.seedPilotThe14({});
      if (destroyed) return;
      const countMsg = res?.seededScenariosCount || res?.scenariosCount || 14;
      toast(`Đã nạp thành công dữ liệu mẫu Thẻ 14 (${countMsg} kịch bản Pilot).`, 'success');
      await loadSummary();
    } catch (err) {
      if (destroyed) return;
      toast(`Nạp dữ liệu mẫu Thẻ 14 thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
    } finally {
      seeding = false;
      if (!destroyed && activeZone === 'hub') renderHub();
    }
  }

  function openSection(sectionKey, extraParams = {}) {
    const resolved = resolveZoneAndSubTab(sectionKey, extraParams?.subTab || '', actor, extraParams);
    if (params?.delegateNavigation === true && typeof ctx.onNavigate === 'function') {
      const meta = SECTION_META[sectionKey] || SECTION_META[resolved.zone];
      ctx.onNavigate(meta ? meta.route : 'finance', {
        ...extraParams,
        section: sectionKey,
        zone: resolved.zone,
        subTab: resolved.subTab || sectionKey,
        mode: meta ? meta.mode : undefined
      });
      return;
    }
    activeZone = resolved.zone;
    activeSubTab = resolved.subTab;
    activeSubParams = { ...extraParams, section: sectionKey, zone: resolved.zone, subTab: resolved.subTab };
    syncFinanceGuideDomAttrs(activeZone, activeSubTab);
    if (activeZone === 'hub') {
      runChildCleanup();
      renderHub();
      loadSummary();
      loadOverviewData();
    } else {
      mountSubSection(activeZone, activeSubTab, activeSubParams);
    }
  }

  // --------------------------------------------------------------------------
  // Zone 2 Sub-tab: Công nợ Giám đốc (#19, #22 + M13 2-Way CNGD-2027-001) — Accountant & Founder ONLY
  // --------------------------------------------------------------------------
  async function loadDirectorDebtData() {
    if (!allowDirectorDebt) return;
    directorDebtState.loading = true;
    directorDebtState.error = '';
    try {
      if (ctx.client && typeof ctx.client.listDirectorDebt === 'function') {
        const res = await ctx.client.listDirectorDebt({});
        if (destroyed) return;
        directorDebtState.openingVerified = typeof res?.openingVerified === 'boolean' ? res.openingVerified : null;
        directorDebtState.openingBalanceStatus = String(res?.openingBalanceStatus || res?.directorDebtMeta?.openingBalanceStatus || '').toUpperCase();
        directorDebtState.ceoDebtWriteLocked = res?.ceoDebtWriteLocked === true;
        directorDebtState.companyOwesDirector = res?.companyOwesDirector || res?.payablesSummary || res?.twoWaySummary?.companyOwesDirector || null;
        directorDebtState.directorOwesCompany = res?.directorOwesCompany || res?.receivablesSummary || res?.twoWaySummary?.directorOwesCompany || null;
        directorDebtState.agreements = Array.isArray(res?.agreements) ? res.agreements : [];
        const rawParties = Array.isArray(res?.parties)
          ? res.parties
          : (Array.isArray(res?.items) ? res.items : []);
        if (rawParties.length > 0) {
          directorDebtState.parties = rawParties.map((p) => {
            const openingBalance = Math.round(Number(p.openingBalance) || 0);
            const totalPrincipalIn = Math.max(0, Math.round(Number(p.totalPrincipalIn ?? p.principalIn) || 0));
            const totalPrincipalOut = Math.max(0, Math.round(Number(p.totalPrincipalOut ?? p.principalOut) || 0));
            const closingPrincipalBalance = p.closingPrincipalBalance !== undefined
              ? Math.round(Number(p.closingPrincipalBalance) || 0)
              : (p.closingBalance !== undefined
                  ? Math.round(Number(p.closingBalance) || 0)
                  : (openingBalance + totalPrincipalIn - totalPrincipalOut));
            const totalInterestIn = Math.max(0, Math.round(Number(p.totalInterestIn ?? p.interestIn) || 0));
            const totalInterestOut = Math.max(0, Math.round(Number(p.totalInterestOut ?? p.interestOut) || 0));
            return {
              partyId: String(p.partyId || p.id || p.partyKey || p.partyName || p.name || ''),
              partyName: String(p.partyName || p.name || ''),
              active: p.active !== false && p.isHidden !== true && p.hidden !== true,
              openingBalance,
              openingStatus: String(p.openingStatus || p.openingBalanceStatus || 'PENDING_VERIFICATION').toUpperCase(),
              totalPrincipalIn,
              totalPrincipalOut,
              closingPrincipalBalance,
              totalInterestIn,
              totalInterestOut,
              netInterest: totalInterestIn - totalInterestOut,
              companyOwesDirector: p.companyOwesDirector || p.payable || null,
              directorOwesCompany: p.directorOwesCompany || p.receivable || null,
              agreements: Array.isArray(p.agreements) ? p.agreements : [],
              movements: Array.isArray(p.movements) ? p.movements : []
            };
          });
        }
        directorDebtState.legacyMigratedCount = Math.max(0, Number(res?.legacyMigratedCount || 0) || 0);
      }
    } catch (err) {
      if (destroyed) return;
      directorDebtState.error = err?.message || 'Chưa tải được sổ Công nợ Giám đốc';
    } finally {
      directorDebtState.loading = false;
    }
  }

  function openCeoAgreementSubledgerModal(agreement) {
    closeModal();
    const backdrop = el(doc, 'div', 'ops-modal-backdrop');
    backdrop.setAttribute('data-ceo-agreement-subledger-modal', agreement.agreementCode);
    activeModalBackdrop = backdrop;

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(doc, 'h3', 'ops-modal-title', `Sổ chi tiết thỏa thuận ${agreement.agreementCode} · ${agreement.directorParty}`));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const body = el(doc, 'div', 'ops-form-stack');
    const dirTone = agreement.side === 'PHAI_THU' ? 'is-receivable' : 'is-payable';
    const badgeRow = el(doc, 'div', 'ops-fin-inline-flex');
    badgeRow.append(
      el(doc, 'span', `ops-ceo-dir-badge ${dirTone}`, agreement.directionLabel),
      el(doc, 'span', 'ops-help', `Mã bất biến: ${agreement.agreementCode}${agreement.startDate ? ` · Ngày lập: ${agreement.startDate}` : ''}${agreement.dueDate ? ` · Đáo hạn: ${agreement.dueDate}` : ''}`)
    );
    body.appendChild(badgeRow);

    const mGrid = el(doc, 'div', 'ops-grid-2');
    [
      { lbl: 'Gốc đầu kỳ', val: formatReserveCommaVnd(agreement.openingPrincipalVnd) },
      { lbl: 'Gốc phát sinh tăng', val: formatReserveCommaVnd(agreement.principalIncreaseVnd) },
      { lbl: 'Đã trả gốc', val: formatReserveCommaVnd(agreement.principalRepaidVnd) },
      { lbl: 'Dư gốc còn lại', val: formatReserveCommaVnd(agreement.closingPrincipalVnd) },
      { lbl: 'Tiền lãi (tách riêng — không gộp gốc)', val: formatReserveCommaVnd(agreement.interestTotalVnd) },
      { lbl: 'Trạng thái thỏa thuận', val: agreement.status === 'settled' ? 'Đã tất toán' : 'Đang theo dõi' }
    ].forEach((m) => {
      const box = el(doc, 'div', 'ops-inline-panel');
      box.append(el(doc, 'div', 'ops-help', m.lbl), el(doc, 'strong', '', m.val));
      mGrid.appendChild(box);
    });
    body.appendChild(mGrid);

    body.appendChild(el(doc, 'h4', 'ops-section-title', `Phát sinh theo mã ${agreement.agreementCode} (${agreement.movements.length})`));
    if (!agreement.movements.length) {
      body.appendChild(el(doc, 'div', 'ops-help', 'Chưa phát sinh bút toán chi tiết ngoài số dư đầu kỳ.'));
    } else {
      const mList = el(doc, 'div', 'ops-form-stack');
      for (const mv of agreement.movements) {
        const row = el(doc, 'div', 'ops-inline-panel');
        const kindTxt = mv.isInterest ? 'Lãi (tách riêng)' : 'Gốc';
        const dirTxt = String(mv.direction || '').toUpperCase() === 'OUT' ? 'Chi (OUT)' : 'Thu (IN)';
        row.append(
          el(doc, 'strong', '', `${mv.entryDate || mv.txDate || '\u2014'} · ${dirTxt} · ${kindTxt} · ${formatReserveCommaVnd(mv.amount ?? mv.principalAmount ?? mv.interestAmount ?? 0)}`),
          el(doc, 'div', 'ops-help', mv.note || mv.voucherNo || 'Bút toán Công nợ Giám đốc')
        );
        mList.appendChild(row);
      }
      body.appendChild(mList);
    }

    const actions = el(doc, 'div', 'ops-fin-modal-actions');
    const closeBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Đóng');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', closeModal);
    actions.appendChild(closeBtn);
    body.appendChild(actions);

    backdrop.addEventListener('click', (ev) => { if (ev.target === backdrop) closeModal(); });
    modal.append(head, body);
    backdrop.appendChild(modal);
    rootModalHost.appendChild(backdrop);
  }

  function openDirectorMovementModal(party, direction, onRefresh) {
    if (!canMutate) {
      toast('Chế độ Chỉ xem — chỉ Kế toán thực được ghi nhận Thu / Chi Công nợ Giám đốc.', 'warn');
      return;
    }
    closeModal();
    const isIn = direction === 'IN';
    const backdrop = el(doc, 'div', 'ops-modal-backdrop ops-fin-director-modal-backdrop');
    activeModalBackdrop = backdrop;

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('data-director-movement-modal', direction);

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(doc, 'h3', 'ops-modal-title', `${isIn ? 'Thu (IN)' : 'Chi (OUT)'} · Công nợ Giám đốc · ${party.partyName}`));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const form = el(doc, 'form', 'ops-form-stack');
    const grid1 = el(doc, 'div', 'ops-grid-2');

    const fPrincipal = el(doc, 'label', 'ops-field');
    fPrincipal.appendChild(el(doc, 'span', 'ops-label', 'Số tiền gốc (VND) *'));
    const principalInp = doc.createElement('input');
    principalInp.type = 'number';
    principalInp.min = '0';
    principalInp.className = 'ops-input';
    principalInp.placeholder = 'VD: 5000000';
    principalInp.setAttribute('data-field', 'director-principal-amount');
    fPrincipal.appendChild(principalInp);

    const fInterest = el(doc, 'label', 'ops-field');
    fInterest.appendChild(el(doc, 'span', 'ops-label', 'Tiền lãi tách riêng (VND — không cộng vào gốc)'));
    const interestInp = doc.createElement('input');
    interestInp.type = 'number';
    interestInp.min = '0';
    interestInp.value = '0';
    interestInp.className = 'ops-input';
    interestInp.setAttribute('data-field', 'director-interest-amount');
    fInterest.appendChild(interestInp);
    grid1.append(fPrincipal, fInterest);

    const grid2 = el(doc, 'div', 'ops-grid-2');
    const fSource = el(doc, 'label', 'ops-field');
    fSource.appendChild(el(doc, 'span', 'ops-label', 'Nguồn tiền thực (4 nguồn)'));
    const srcSel = doc.createElement('select');
    srcSel.className = 'ops-select';
    for (const s of REAL_4_SOURCES_UI) {
      const o = doc.createElement('option');
      o.value = s.id;
      o.textContent = s.label;
      srcSel.appendChild(o);
    }
    fSource.appendChild(srcSel);

    const fLoan = el(doc, 'label', 'ops-field');
    fLoan.appendChild(el(doc, 'span', 'ops-label', 'Mã thỏa thuận vay (bất biến, VD: CNGD-2027-001)'));
    const loanInp = doc.createElement('input');
    loanInp.type = 'text';
    loanInp.className = 'ops-input';
    loanInp.placeholder = 'CNGD-2027-001 (để trống để tự sinh mã mới)';
    loanInp.setAttribute('data-field', 'director-agreement-code');
    fLoan.appendChild(loanInp);
    grid2.append(fSource, fLoan);

    const fDebtDir = el(doc, 'label', 'ops-field');
    fDebtDir.appendChild(el(doc, 'span', 'ops-label', 'Chiều công nợ (2 chiều tách biệt) *'));
    const debtDirSel = doc.createElement('select');
    debtDirSel.className = 'ops-select';
    debtDirSel.setAttribute('data-field', 'director-debt-direction');
    [
      { value: 'COMPANY_BORROWS_CEO', label: 'Phải trả (Công ty vay GĐ)' },
      { value: 'CEO_BORROWS_COMPANY', label: 'Phải thu (GĐ vay Công ty)' }
    ].forEach((opt) => {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      debtDirSel.appendChild(o);
    });
    fDebtDir.appendChild(debtDirSel);

    const fNote = el(doc, 'label', 'ops-field');
    fNote.appendChild(el(doc, 'span', 'ops-label', 'Diễn giải & Mã đơn (nếu áp dụng Ngoại lệ 21.5)'));
    const noteInp = doc.createElement('input');
    noteInp.type = 'text';
    noteInp.className = 'ops-input';
    noteInp.placeholder = isIn
      ? 'VD: Giám đốc hoàn trả về TK Công ty (chỉ giảm công nợ GĐ, không cộng trùng doanh thu)'
      : 'VD: Công ty chi trả/tạm ứng Giám đốc';
    fNote.appendChild(noteInp);

    const exNote = el(
      doc,
      'div',
      'ops-alert ops-alert-blue',
      'Quy tắc Ngoại lệ 21.5: Nếu khách chuyển tiền booking vào TK Giám đốc (Nguồn khác + mã đơn TIMESBK), hệ thống ghi đồng thời Thực thu đơn và tăng Công nợ GĐ. Khi Giám đốc chuyển trả về TK Công ty, CHỈ giảm Công nợ GĐ và không cộng đúp đơn.'
    );
    exNote.style.marginBottom = '0';

    const errBox = el(doc, 'div', 'ops-alert ops-alert-red');
    errBox.hidden = true;
    errBox.style.marginBottom = '0';

    const actions = el(doc, 'div', 'ops-fin-modal-actions');
    const cancelBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);
    const saveBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', isIn ? 'Lưu khoản Thu' : 'Lưu khoản Chi');
    saveBtn.type = 'submit';
    actions.append(cancelBtn, saveBtn);

    form.append(grid1, grid2, fDebtDir, fNote, exNote, errBox, actions);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      errBox.hidden = true;
      const principalAmount = Math.max(0, Math.round(Number(principalInp.value) || 0));
      const interestAmount = Math.max(0, Math.round(Number(interestInp.value) || 0));
      if (principalAmount <= 0 && interestAmount <= 0) {
        errBox.textContent = 'Vui lòng nhập Số tiền gốc hoặc Tiền lãi lớn hơn 0.';
        errBox.hidden = false;
        return;
      }
      saveBtn.disabled = true;
      try {
        if (typeof ctx.client?.recordDirectorDebtMovement !== 'function') {
          throw new Error('Chưa kết nối API ghi nhận Công nợ Giám đốc.');
        }
        const agreementCodeVal = loanInp.value.trim().toUpperCase();
        const basePayload = {
          partyName: party.partyName,
          directorParty: party.partyName,
          direction,
          debtDirection: debtDirSel.value,
          accountGroup: srcSel.value,
          agreementCode: agreementCodeVal,
          loanCode: agreementCodeVal,
          note: noteInp.value.trim()
        };
        if (principalAmount > 0) {
          await ctx.client.recordDirectorDebtMovement({
            ...basePayload,
            amount: principalAmount,
            isInterest: false,
            principalAmount,
            interestAmount: 0
          });
        }
        if (interestAmount > 0) {
          await ctx.client.recordDirectorDebtMovement({
            ...basePayload,
            amount: interestAmount,
            isInterest: true,
            principalAmount: 0,
            interestAmount
          });
        }
        toast(`Đã ghi nhận ${isIn ? 'Thu' : 'Chi'} Công nợ Giám đốc (${party.partyName}).`, 'success');
        closeModal();
        await onRefresh();
      } catch (err) {
        errBox.textContent = err?.message || 'Không thể lưu phát sinh Công nợ Giám đốc.';
        errBox.hidden = false;
        saveBtn.disabled = false;
      }
    });

    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeModal();
    });
    modal.append(head, form);
    backdrop.appendChild(modal);
    rootModalHost.appendChild(backdrop);
  }

  function openDirectorOpeningBalanceModal(party, onRefresh) {
    if (!canMutate && !isFounder) {
      toast('Chỉ Kế toán hoặc Founder được nhập/đề xuất số dư đầu kỳ 01/01/2027.', 'warn');
      return;
    }
    closeModal();
    const backdrop = el(doc, 'div', 'ops-modal-backdrop ops-fin-director-opening-backdrop');
    activeModalBackdrop = backdrop;

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('data-director-opening-modal', 'true');

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(doc, 'h3', 'ops-modal-title', `Nhập số dư đầu kỳ 01/01/2027 · ${party.partyName}`));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const zeroFakeNotice = el(
      doc,
      'div',
      'ops-alert ops-alert-blue',
      'Lưu ý quan trọng: Nhập/sửa số dư đầu kỳ 01/01/2027 KHÔNG sinh phiếu thu/chi tiền mặt giả (0 giao dịch tiền mặt ảo), tự động lưu nhật ký kiểm toán và yêu cầu Founder duyệt khi điều chỉnh.'
    );
    zeroFakeNotice.setAttribute('data-zero-fake-cash-notice', 'true');
    zeroFakeNotice.style.marginBottom = '0';

    const form = el(doc, 'form', 'ops-form-stack');
    const fBal = el(doc, 'label', 'ops-field');
    fBal.appendChild(el(doc, 'span', 'ops-label', 'Số dư đầu kỳ tại 01/01/2027 (VND — mặc định 0đ nếu đã đối chiếu sạch)'));
    const balInp = doc.createElement('input');
    balInp.type = 'number';
    balInp.className = 'ops-input';
    balInp.value = String(Math.round(Number(party.openingBalance) || 0));
    balInp.setAttribute('data-field', 'director-opening-balance');
    fBal.appendChild(balInp);

    const fStatus = el(doc, 'label', 'ops-field');
    fStatus.appendChild(el(doc, 'span', 'ops-label', 'Trạng thái xác minh số dư đầu kỳ *'));
    const statusSel = doc.createElement('select');
    statusSel.className = 'ops-select';
    statusSel.setAttribute('data-field', 'director-opening-status');
    [
      { value: 'VERIFIED', label: 'Đã xác minh' },
      { value: 'PENDING_VERIFICATION', label: 'Chờ xác minh' }
    ].forEach((opt) => {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if (party.openingStatus === opt.value) o.selected = true;
      statusSel.appendChild(o);
    });
    fStatus.appendChild(statusSel);

    const fReason = el(doc, 'label', 'ops-field');
    fReason.appendChild(el(doc, 'span', 'ops-label', 'Ghi chú đối chiếu đầu kỳ (lưu lịch sử kiểm toán)'));
    const reasonInp = doc.createElement('input');
    reasonInp.type = 'text';
    reasonInp.className = 'ops-input';
    reasonInp.placeholder = 'VD: Chốt số dư chuyển tiếp từ sổ 2026 sang 01/01/2027';
    fReason.appendChild(reasonInp);

    const errBox = el(doc, 'div', 'ops-alert ops-alert-red');
    errBox.hidden = true;
    errBox.style.marginBottom = '0';

    const actions = el(doc, 'div', 'ops-fin-modal-actions');
    const cancelBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);
    const saveBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Lưu số dư đầu kỳ 01/01/2027');
    saveBtn.type = 'submit';
    actions.append(cancelBtn, saveBtn);

    form.append(zeroFakeNotice, fBal, fStatus, fReason, errBox, actions);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      errBox.hidden = true;
      const openingBalance = Math.round(Number(balInp.value) || 0);
      saveBtn.disabled = true;
      try {
        if (typeof ctx.client?.setDirectorOpeningBalance !== 'function') {
          throw new Error('Chưa kết nối API lưu số dư đầu kỳ 01/01/2027.');
        }
        await ctx.client.setDirectorOpeningBalance({
          partyName: party.partyName,
          directorParty: party.partyName,
          openingDate: '2027-01-01',
          openingBalance,
          openingBalanceStatus: statusSel.value,
          openingStatus: statusSel.value,
          reason: reasonInp.value.trim(),
          noFakeCashTx: true
        });
        toast(`Đã cập nhật số dư đầu kỳ 01/01/2027 cho ${party.partyName} (${statusSel.value === 'VERIFIED' ? 'Đã xác minh' : 'Chờ xác minh'}).`, 'success');
        closeModal();
        await onRefresh();
      } catch (err) {
        errBox.textContent = err?.message || 'Không thể lưu số dư đầu kỳ.';
        errBox.hidden = false;
        saveBtn.disabled = false;
      }
    });

    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeModal();
    });
    modal.append(head, form);
    backdrop.appendChild(modal);
    rootModalHost.appendChild(backdrop);
  }

  async function renderDirectorDebtPanel(subHost) {
    if (!allowDirectorDebt) {
      subHost.innerHTML = '';
      subHost.appendChild(el(doc, 'div', 'ops-alert ops-alert-red', 'Bạn không có quyền truy cập Công nợ Giám đốc.'));
      return;
    }

    const paint = () => {
      if (destroyed) return;
      ensureReserveFundM02Styles(doc);
      subHost.innerHTML = '';
      const wrap = el(doc, 'div', 'ops-form-stack');
      wrap.setAttribute('data-director-debt-panel', 'true');

      const vm = buildCeoDebt2WayViewModel(directorDebtState);

      // M13 Scoped Opening-Balance Lock Banner (ONLY blocks CEO Debt writes, NEVER blocks other finance tabs!)
      if (vm.openingLock.locked) {
        const lockBanner = el(doc, 'div', 'ops-ceo-lock-banner');
        lockBanner.setAttribute('data-ceo-debt-opening-lock-banner', 'true');
        lockBanner.setAttribute('data-lock-scope', 'ceo_debt_only');
        lockBanner.append(
          el(doc, 'strong', '', 'Khóa riêng Công nợ Giám đốc — Chờ xác minh số dư đầu kỳ 01/01/2027'),
          el(doc, 'span', '', vm.openingLock.bannerMessage)
        );
        wrap.appendChild(lockBanner);
      }

      // Migration note replacing old "Công nợ Linh Huy" (#22)
      const migNote = el(
        doc,
        'div',
        'ops-alert ops-alert-blue',
        'Chuyển đổi danh mục (#22): Nhãn cũ "Công nợ Linh Huy" đã được chuẩn hóa thành "Công nợ Giám đốc" với từng đối tượng riêng (Mai Khánh Linh, Phạm Quang Huy). Toàn bộ lịch sử sổ cũ được giữ nguyên 100%, không xóa mất dữ liệu.'
      );
      migNote.setAttribute('data-director-debt-migration-note', 'true');
      migNote.style.marginBottom = '0';
      wrap.appendChild(migNote);

      if (directorDebtState.error) {
        wrap.appendChild(el(doc, 'div', 'ops-alert ops-alert-amber', `Lưu ý: ${directorDebtState.error}. Đang hiển thị cấu trúc chuẩn 2 đối tượng mặc định.`));
      }

      // M13 2-Way Ledger Summary Cards (Strictly separated: Phải trả vs Phải thu + Principal vs Interest!)
      const twoWayGrid = el(doc, 'div', 'ops-ceo-2way-grid');
      twoWayGrid.setAttribute('data-ceo-debt-2way-summary', 'true');

      const buildLedgerSummaryCard = (sideData, isReceivable) => {
        const c = el(doc, 'section', `ops-ceo-ledger-card ${isReceivable ? 'is-receivable' : 'is-payable'}`);
        c.setAttribute('data-ceo-debt-ledger', sideData.key);
        const h = el(doc, 'div', 'ops-ceo-ledger-head');
        h.append(
          el(doc, 'h3', 'ops-ceo-ledger-title', sideData.label),
          el(doc, 'span', `ops-ceo-dir-badge ${isReceivable ? 'is-receivable' : 'is-payable'}`, `${sideData.agreementsCount} thỏa thuận`)
        );
        const mGrid = el(doc, 'div', 'ops-ceo-metrics-2col');
        [
          { key: 'principal_closing', lbl: 'Dư gốc cuối kỳ', val: formatReserveCommaVnd(sideData.closingPrincipalVnd) },
          { key: 'interest_separate', lbl: 'Tiền lãi (tách riêng)', val: formatReserveCommaVnd(sideData.interestTotalVnd) },
          { key: 'principal_opening', lbl: 'Gốc đầu kỳ 01/01/2027', val: formatReserveCommaVnd(sideData.openingPrincipalVnd) },
          { key: 'principal_flow', lbl: 'Tăng / Giảm gốc', val: `+${formatReserveCommaNumber(sideData.principalIncreaseVnd)} / -${formatReserveCommaNumber(sideData.principalRepaidVnd)}` }
        ].forEach((m) => {
          const box = el(doc, 'div', 'ops-ceo-metric-box');
          box.setAttribute('data-ceo-metric', m.key);
          box.append(el(doc, 'span', 'ops-ceo-metric-lbl', m.lbl), el(doc, 'span', 'ops-ceo-metric-val', m.val));
          mGrid.appendChild(box);
        });
        c.append(h, mGrid);
        return c;
      };
      twoWayGrid.append(
        buildLedgerSummaryCard(vm.companyOwesDirector, false),
        buildLedgerSummaryCard(vm.directorOwesCompany, true)
      );
      wrap.appendChild(twoWayGrid);

      // M13 Per-Agreement Sub-Ledger Table (CNGD-2027-001) with 2-Way Direction Filter + Principal vs Interest Columns
      const agCard = el(doc, 'section', 'ops-card');
      agCard.setAttribute('data-ceo-debt-agreements-section', 'true');
      const agHead = el(doc, 'div', 'ops-rf-sec-head');
      agHead.appendChild(el(doc, 'h3', 'ops-section-title', 'Sổ chi tiết theo mã thỏa thuận (CNGD-2027-001)'));
      const filterRow = el(doc, 'div', 'ops-fin-pill-row');
      [
        { key: 'ALL', label: `Tất cả (${vm.agreements.length})` },
        { key: 'PHAI_TRA', label: `Phải trả (Công ty vay GĐ · ${vm.payablesAgreements.length})` },
        { key: 'PHAI_THU', label: `Phải thu (GĐ vay Công ty · ${vm.receivablesAgreements.length})` }
      ].forEach((fOpt) => {
        const fb = el(doc, 'button', `ops-ur-pill${directorDebtState.directionFilter === fOpt.key ? ' is-active' : ''}`, fOpt.label);
        fb.type = 'button';
        fb.setAttribute('data-ceo-debt-direction-filter', fOpt.key);
        fb.addEventListener('click', () => {
          directorDebtState.directionFilter = fOpt.key;
          paint();
        });
        filterRow.appendChild(fb);
      });
      agHead.appendChild(filterRow);
      agCard.appendChild(agHead);

      const visibleAgreements = vm.agreements.filter((ag) => (
        directorDebtState.directionFilter === 'ALL' || ag.side === directorDebtState.directionFilter
      ));

      if (!visibleAgreements.length) {
        agCard.appendChild(el(
          doc,
          'p',
          'ops-help',
          'Chưa có thỏa thuận vay/tạm ứng phát sinh theo mã CNGD-2027-001 trong bộ lọc đang chọn.'
        ));
      } else {
        const agTblWrap = el(doc, 'div', 'ops-table-wrap');
        const agTbl = el(doc, 'table', 'ops-table');
        agTbl.setAttribute('data-ceo-debt-agreements-table', 'true');
        const agThead = doc.createElement('thead');
        const agHr = doc.createElement('tr');
        ['Mã thỏa thuận', 'Đối tượng', 'Chiều công nợ', 'Gốc đầu kỳ', 'Gốc phát sinh', 'Đã trả gốc', 'Gốc còn lại', 'Tiền lãi (tách riêng)', 'Chi tiết'].forEach((h) => {
          agHr.appendChild(el(doc, 'th', '', h));
        });
        agThead.appendChild(agHr);
        agTbl.appendChild(agThead);

        const agTbody = doc.createElement('tbody');
        for (const ag of visibleAgreements) {
          const tr = doc.createElement('tr');
          tr.setAttribute('data-ceo-agreement-row', ag.agreementCode);
          tr.setAttribute('data-ceo-agreement-side', ag.side);
          const tdCode = doc.createElement('td');
          const codeBtn = el(doc, 'button', 'ops-ceo-code-btn', ag.agreementCode);
          codeBtn.type = 'button';
          codeBtn.setAttribute('data-action', 'open-ceo-agreement-subledger');
          codeBtn.setAttribute('data-agreement-code', ag.agreementCode);
          codeBtn.addEventListener('click', () => openCeoAgreementSubledgerModal(ag));
          tdCode.appendChild(codeBtn);

          const tdSide = doc.createElement('td');
          tdSide.appendChild(el(
            doc,
            'span',
            `ops-ceo-dir-badge ${ag.side === 'PHAI_THU' ? 'is-receivable' : 'is-payable'}`,
            ag.directionLabel
          ));

          const tdDet = doc.createElement('td');
          const detBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Xem sổ');
          detBtn.type = 'button';
          detBtn.addEventListener('click', () => openCeoAgreementSubledgerModal(ag));
          tdDet.appendChild(detBtn);

          tr.append(
            tdCode,
            el(doc, 'td', '', ag.directorParty || '\u2014'),
            tdSide,
            el(doc, 'td', 'is-num', formatReserveCommaVnd(ag.openingPrincipalVnd)),
            el(doc, 'td', 'is-num', formatReserveCommaVnd(ag.principalIncreaseVnd)),
            el(doc, 'td', 'is-num', formatReserveCommaVnd(ag.principalRepaidVnd)),
            el(doc, 'td', 'is-num', formatReserveCommaVnd(ag.closingPrincipalVnd)),
            el(doc, 'td', 'is-num', formatReserveCommaVnd(ag.interestTotalVnd)),
            tdDet
          );
          agTbody.appendChild(tr);
        }
        agTbl.appendChild(agTbody);
        agTblWrap.appendChild(agTbl);
        agCard.appendChild(agTblWrap);
      }
      wrap.appendChild(agCard);

      // Party Cards
      const cardsGrid = el(doc, 'div', 'ops-grid-2');
      for (const party of directorDebtState.parties) {
        const card = el(doc, 'article', 'ops-card');
        card.setAttribute('data-director-party-card', party.partyName);
        if (!party.active) card.style.opacity = '0.68';

        const top = el(doc, 'div', 'ops-fin-m-card-top');
        const nameCol = el(doc, 'div', '');
        nameCol.append(
          el(doc, 'strong', 'ops-fin-m-code', party.partyName),
          el(doc, 'div', 'ops-help', party.active ? 'Đang theo dõi' : 'Đã ẩn khỏi chọn mới (vẫn giữ nguyên lịch sử)')
        );
        const isVerified = party.openingStatus === 'VERIFIED';
        const stBadge = el(
          doc,
          'span',
          `ops-fin-pill-tag ${isVerified ? 'is-mint' : 'is-peach'}`,
          isVerified ? 'Đã xác minh' : 'Chờ xác minh'
        );
        stBadge.setAttribute('data-opening-status', party.openingStatus);
        top.append(nameCol, stBadge);
        card.appendChild(top);

        const metrics = el(doc, 'div', 'ops-form-stack');
        metrics.style.margin = '10px 0';
        metrics.append(
          el(doc, 'div', 'ops-help', `Số dư đầu kỳ 01/01/2027: ${formatVnd(party.openingBalance)} (${isVerified ? 'Đã xác minh' : 'Chờ xác minh'})`),
          el(doc, 'div', 'ops-help', `Thu gốc: ${formatVnd(party.totalPrincipalIn)} · Chi gốc: ${formatVnd(party.totalPrincipalOut)}`),
          el(doc, 'strong', '', `Dư cuối gốc (= Dư đầu + Thu gốc - Chi gốc): ${formatVnd(party.closingPrincipalBalance)}`),
          el(doc, 'div', 'ops-help', `Tiền lãi tách riêng (không gộp vào gốc): Thu lãi ${formatVnd(party.totalInterestIn)} · Chi lãi ${formatVnd(party.totalInterestOut)}`)
        );
        card.appendChild(metrics);

        const isPartyMovementBlocked = !canMutate || !party.active || !isVerified || vm.openingLock.locked;
        const btnRow = el(doc, 'div', 'ops-fin-pill-row');
        const thuBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Thu');
        thuBtn.type = 'button';
        thuBtn.disabled = isPartyMovementBlocked;
        thuBtn.setAttribute('data-action', 'director-debt-thu');
        if (!isVerified || vm.openingLock.locked) thuBtn.title = 'Tạm khóa do chưa xác minh số dư đầu kỳ 01/01/2027';
        thuBtn.addEventListener('click', () => openDirectorMovementModal(party, 'IN', async () => {
          await loadDirectorDebtData();
          paint();
        }));

        const chiBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Chi');
        chiBtn.type = 'button';
        chiBtn.disabled = isPartyMovementBlocked;
        chiBtn.setAttribute('data-action', 'director-debt-chi');
        if (!isVerified || vm.openingLock.locked) chiBtn.title = 'Tạm khóa do chưa xác minh số dư đầu kỳ 01/01/2027';
        chiBtn.addEventListener('click', () => openDirectorMovementModal(party, 'OUT', async () => {
          await loadDirectorDebtData();
          paint();
        }));

        const openBalBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Nhập số dư đầu kỳ 01/01/2027');
        openBalBtn.type = 'button';
        openBalBtn.disabled = !canMutate && !isFounder;
        openBalBtn.setAttribute('data-action', 'open-director-opening-balance');
        openBalBtn.addEventListener('click', () => openDirectorOpeningBalanceModal(party, async () => {
          await loadDirectorDebtData();
          paint();
        }));

        btnRow.append(thuBtn, chiBtn, openBalBtn);

        if (isFounder) {
          const toggleHideBtn = el(
            doc,
            'button',
            'ops-btn ops-btn-neutral ops-btn-sm',
            party.active ? 'Ẩn đối tượng' : 'Hiện lại đối tượng'
          );
          toggleHideBtn.type = 'button';
          toggleHideBtn.setAttribute('data-action', 'toggle-director-party-visibility');
          toggleHideBtn.addEventListener('click', async () => {
            try {
              if (typeof ctx.client?.manageDirectorParty === 'function') {
                await ctx.client.manageDirectorParty({
                  operation: party.active ? 'hide' : 'unhide',
                  partyName: party.partyName,
                  directorParty: party.partyName
                });
              }
              party.active = !party.active;
              toast(party.active ? `Đã bật hiển thị ${party.partyName}.` : `Đã ẩn ${party.partyName} (giữ nguyên toàn bộ lịch sử).`, 'success');
              paint();
            } catch (err) {
              toast(`Thao tác thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
            }
          });
          btnRow.appendChild(toggleHideBtn);
        }

        card.appendChild(btnRow);
        cardsGrid.appendChild(card);
      }
      wrap.appendChild(cardsGrid);

      // Founder-only: Thêm/Ẩn đối tượng (STRICTLY NO delete-history button!)
      if (isFounder) {
        const manageCard = el(doc, 'section', 'ops-card');
        manageCard.setAttribute('data-founder-manage-director-party', 'true');
        manageCard.append(
          el(doc, 'h3', 'ops-section-title', 'Quản lý đối tượng Công nợ Giám đốc (Chỉ Founder — Thêm / Ẩn)'),
          el(doc, 'p', 'ops-help', 'Founder có thể thêm đối tượng mới hoặc ẩn đối tượng không còn sử dụng. Hệ thống khóa vĩnh viễn thao tác xóa lịch sử để bảo toàn vết kiểm toán.')
        );
        const addRow = el(doc, 'div', 'ops-fin-inline-flex');
        addRow.style.marginTop = '8px';
        const newNameInp = doc.createElement('input');
        newNameInp.type = 'text';
        newNameInp.className = 'ops-input';
        newNameInp.placeholder = 'Nhập họ tên Giám đốc / Cổ đông mới...';
        newNameInp.setAttribute('data-field', 'new-director-party-name');
        const addBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Thêm đối tượng');
        addBtn.type = 'button';
        addBtn.setAttribute('data-action', 'add-director-party');
        addBtn.addEventListener('click', async () => {
          const cleanName = newNameInp.value.trim();
          if (cleanName.length < 2) {
            toast('Vui lòng nhập tên đối tượng tối thiểu 2 ký tự.', 'warn');
            return;
          }
          addBtn.disabled = true;
          try {
            if (typeof ctx.client?.manageDirectorParty === 'function') {
              await ctx.client.manageDirectorParty({ operation: 'add', partyName: cleanName });
            }
            if (!directorDebtState.parties.some((p) => p.partyName.toLowerCase() === cleanName.toLowerCase())) {
              directorDebtState.parties.push({
                partyName: cleanName,
                active: true,
                openingBalance: 0,
                openingStatus: 'PENDING_VERIFICATION',
                totalPrincipalIn: 0,
                totalPrincipalOut: 0,
                closingPrincipalBalance: 0,
                totalInterestIn: 0,
                totalInterestOut: 0,
                netInterest: 0,
                movements: []
              });
            }
            newNameInp.value = '';
            toast(`Đã thêm đối tượng Công nợ Giám đốc: ${cleanName}.`, 'success');
            paint();
          } catch (err) {
            toast(`Không thể thêm đối tượng: ${err?.message || 'Lỗi máy chủ'}`, 'error');
            addBtn.disabled = false;
          }
        });
        addRow.append(newNameInp, addBtn);
        manageCard.appendChild(addRow);
        wrap.appendChild(manageCard);
      }

      subHost.appendChild(wrap);
    };

    subHost.innerHTML = '<div class="ops-loading-box">Đang tải sổ Công nợ Giám đốc...</div>';
    await loadDirectorDebtData();
    paint();
  }

  // --------------------------------------------------------------------------
  // Zone 3 Tab #2: Lương & Bảo hiểm (KT37.03B lazy-loaded 3-tab + CL module)
  // --------------------------------------------------------------------------
  function renderPayrollOnlyPanel(subHost, subParams = {}) {
    subHost.innerHTML = '';
    subHost.setAttribute('data-payroll-insurance-panel', 'true');
    const loadingBox = el(doc, 'div', 'ops-loading-box', 'Đang tải phân hệ Lương & Bảo hiểm...');
    subHost.appendChild(loadingBox);
    let innerCleanup = null;
    let panelDestroyed = false;

    const rawTab = String(subParams?.payrollTab || subParams?.initialTab || subParams?.tab || '').trim().toLowerCase();
    const initialTab = (rawTab === 'bao-hiem' || rawTab === 'insurance')
      ? 'insurance'
      : ((rawTab === 'quy-tac' || rawTab === 'rules')
        ? 'rules'
        : ((rawTab === 'phieu-luong' || rawTab === 'my_payslip' || rawTab === 'my-payslip')
          ? 'my_payslip'
          : 'payroll'));
    const rawYm = String(subParams?.ym || subParams?.month || '').trim();
    const initialYm = /^\d{4}-\d{2}$/.test(rawYm) ? rawYm : getVnIsoDate().slice(0, 7);
    const activeDataEnv = String(
      ctx.bootstrap?.config?.activeDataEnv
      || ctx.sysConfig?.activeDataEnv
      || 'pilot'
    ).trim().toLowerCase();

    import('./OpsPayrollInsuranceView.js')
      .then((mod) => {
        if (panelDestroyed || destroyed) return null;
        const fn = mod?.mountOpsPayrollInsuranceView || mod?.renderOpsPayrollInsuranceView || mod?.default;
        if (typeof fn !== 'function') {
          throw new Error('PAYROLL_VIEW_UNAVAILABLE');
        }
        return fn(subHost, {
          ...ctx,
          actor: ctx.actor,
          client: ctx.client,
          sysConfig: ctx.bootstrap?.config || ctx.sysConfig || null,
          activeDataEnv,
          onOpenFinanceSection: (sec, p = {}) => openSection(sec, p)
        }, {
          ...subParams,
          initialYm,
          initialTab,
          ym: initialYm
        });
      })
      .then((cleanup) => {
        if (panelDestroyed || destroyed) {
          if (typeof cleanup === 'function') {
            try { cleanup(); } catch (_) {}
          }
          return;
        }
        if (typeof cleanup === 'function') {
          innerCleanup = cleanup;
        }
      })
      .catch((err) => {
        if (panelDestroyed || destroyed) return;
        subHost.innerHTML = '';
        const errBox = el(doc, 'div', 'ops-alert ops-alert-amber');
        errBox.setAttribute('data-payroll-load-error', 'true');
        errBox.textContent = `Không thể tải phân hệ Lương & Bảo hiểm: ${err?.message || 'Lỗi tải module'}`;
        subHost.appendChild(errBox);
      });

    return () => {
      panelDestroyed = true;
      if (typeof innerCleanup === 'function') {
        try { innerCleanup(); } catch (_) {}
        innerCleanup = null;
      }
    };
  }

  // --------------------------------------------------------------------------
  // Phân loại chi -> Sub-tab 2: Phân bổ chi phí (100% real ops_vouchers_cash!)
  // Matches TaiChinh-Desktop-PhanBoChiPhi.png & TaiChinh-Mobile-PhanBoChiPhi.png
  // --------------------------------------------------------------------------
  async function renderCostAllocationPanel(subHost, { createBtnSlot = null, initialYm = '' } = {}) {
    const allocState = {
      ym: /^\d{4}-\d{2}$/.test(String(initialYm || '').trim())
        ? String(initialYm).trim()
        : getVnIsoDate().slice(0, 7),
      office: 'ALL',
      status: 'ALL',
      query: '',
      onlyMismatch: false,
      filterPanelOpen: false,
      pageSize: 10,
      loading: true,
      error: '',
      rawVouchers: []
    };

    const loadAllocationVouchers = async () => {
      allocState.loading = true;
      allocState.error = '';
      paintAlloc();
      try {
        let res = null;
        if (typeof ctx.client?.listVouchers === 'function') {
          res = await ctx.client.listVouchers({ voucherType: 'PC', includeClosures: true });
        } else if (typeof ctx.client?._request === 'function') {
          res = await ctx.client._request('/api/ops-vouchers', {
            method: 'POST',
            body: { action: 'list', voucherType: 'PC', includeClosures: true }
          });
        }
        if (destroyed) return;
        const list = Array.isArray(res?.vouchers)
          ? res.vouchers
          : (Array.isArray(res?.items) ? res.items : []);
        allocState.rawVouchers = list;
      } catch (err) {
        if (destroyed) return;
        allocState.error = err?.message || 'Không thể tải danh sách khoản chi phân bổ.';
      } finally {
        allocState.loading = false;
        if (!destroyed) paintAlloc();
      }
    };

    const openCreateAllocationModal = () => {
      if (!canMutate) {
        toast('Chỉ Kế toán thực được tạo phiếu chi phân bổ nhiều kỳ.', 'warn');
        return;
      }
      closeModal();
      const backdrop = el(doc, 'div', 'ops-modal-backdrop');
      backdrop.setAttribute('data-cost-alloc-create-modal', 'true');
      activeModalBackdrop = backdrop;

      const card = el(doc, 'div', 'ops-modal-card');
      card.setAttribute('role', 'dialog');
      card.setAttribute('aria-modal', 'true');
      card.style.maxWidth = '640px';

      const head = el(doc, 'div', 'ops-rf-drawer-top-mobile');
      head.appendChild(el(doc, 'h3', 'ops-section-title', 'Tạo khoản phân bổ chi phí nhiều kỳ'));
      const closeBtn = el(doc, 'button', 'ops-rf-drawer-close', '\u00d7');
      closeBtn.type = 'button';
      closeBtn.setAttribute('aria-label', 'Đóng');
      closeBtn.addEventListener('click', closeModal);
      head.appendChild(closeBtn);
      card.appendChild(head);

      const presetRow = el(doc, 'div', 'ops-fin-pill-row');
      presetRow.style.margin = '10px 0';

      const form = el(doc, 'form', 'ops-form-stack');
      const g1 = el(doc, 'div', 'ops-grid-3');

      const fAmt = el(doc, 'label', 'ops-field');
      fAmt.appendChild(el(doc, 'span', 'ops-label', 'Tổng tiền thanh toán (VND) *'));
      const amtInp = doc.createElement('input');
      amtInp.type = 'number';
      amtInp.min = '0';
      amtInp.className = 'ops-input';
      amtInp.placeholder = 'VD: 12000000';
      amtInp.setAttribute('data-field', 'multi-period-total');
      fAmt.appendChild(amtInp);

      const fPeriods = el(doc, 'label', 'ops-field');
      fPeriods.appendChild(el(doc, 'span', 'ops-label', 'Số kỳ phân bổ (tháng) *'));
      const periodsInp = doc.createElement('input');
      periodsInp.type = 'number';
      periodsInp.min = '2';
      periodsInp.max = '60';
      periodsInp.className = 'ops-input';
      periodsInp.value = '12';
      periodsInp.setAttribute('data-field', 'multi-period-count');
      fPeriods.appendChild(periodsInp);

      const fStart = el(doc, 'label', 'ops-field');
      fStart.appendChild(el(doc, 'span', 'ops-label', 'Tháng bắt đầu phân bổ *'));
      const startInp = doc.createElement('input');
      startInp.type = 'month';
      startInp.className = 'ops-input';
      startInp.value = allocState.ym || vnCurrentYm.ym;
      startInp.setAttribute('data-field', 'multi-period-start');
      fStart.appendChild(startInp);
      g1.append(fAmt, fPeriods, fStart);

      const g2 = el(doc, 'div', 'ops-grid-2');
      const fOffice = el(doc, 'label', 'ops-field');
      fOffice.appendChild(el(doc, 'span', 'ops-label', 'Văn phòng hưởng chi phí'));
      const officeSel = doc.createElement('select');
      officeSel.className = 'ops-select';
      [
        { value: 'VPHN', label: 'Hà Nội' },
        { value: 'VPDN', label: 'Đà Nẵng' },
        { value: 'VPPT', label: 'Phú Thọ' },
        { value: 'HQ', label: 'Toàn công ty' }
      ].forEach((o) => {
        const opt = doc.createElement('option');
        opt.value = o.value;
        opt.textContent = o.label;
        officeSel.appendChild(opt);
      });
      fOffice.appendChild(officeSel);

      const fReason = el(doc, 'label', 'ops-field');
      fReason.appendChild(el(doc, 'span', 'ops-label', 'Nội dung chi phí phân bổ *'));
      const reasonInp = doc.createElement('input');
      reasonInp.type = 'text';
      reasonInp.className = 'ops-input';
      reasonInp.placeholder = 'VD: Internet văn phòng / SMS doanh nghiệp / Thuê văn phòng';
      fReason.appendChild(reasonInp);
      g2.append(fOffice, fReason);

      let selectedPreset = MULTI_PERIOD_PRESETS[0];
      const scheduleHost = el(doc, 'div', 'ops-inline-panel');
      scheduleHost.setAttribute('data-multi-period-schedule', 'true');

      const updateSchedulePreview = () => {
        const total = Math.max(0, Math.round(Number(amtInp.value) || 0));
        const periods = Math.max(2, Math.min(60, Math.floor(Number(periodsInp.value) || 2)));
        const startYmVal = startInp.value || allocState.ym || vnCurrentYm.ym;
        const preview = buildCostAllocationScheduleUi(total, periods, startYmVal);
        scheduleHost.innerHTML = '';
        if (total <= 0) {
          scheduleHost.appendChild(el(doc, 'span', 'ops-help', 'Nhập Tổng tiền thanh toán > 0 để xem lịch phân bổ từng tháng.'));
          return;
        }
        const baseEach = Math.floor(total / periods);
        const remainder = total - baseEach * periods;
        scheduleHost.appendChild(el(
          doc,
          'strong',
          '',
          `Lịch phân bổ dự kiến (${periods} kỳ · bắt đầu ${startYmVal}): ${formatReserveCommaVnd(baseEach)}/tháng${remainder > 0 ? ` (kỳ cuối +${formatReserveCommaVnd(remainder)})` : ''}`
        ));
        const chips = el(doc, 'div', 'ops-fin-pill-row');
        chips.style.marginTop = '6px';
        for (const step of preview.slice(0, 12)) {
          chips.appendChild(el(doc, 'span', 'ops-fin-pill-tag is-mint', `${step.ym}: ${formatReserveCommaVnd(step.amount)}`));
        }
        if (preview.length > 12) {
          chips.appendChild(el(doc, 'span', 'ops-help', `... còn ${preview.length - 12} kỳ tiếp theo`));
        }
        scheduleHost.appendChild(chips);
      };

      for (const pr of MULTI_PERIOD_PRESETS) {
        const b = el(doc, 'button', 'ops-fin-pill-btn', pr.label);
        b.type = 'button';
        b.setAttribute('data-multi-period-preset', pr.id);
        b.addEventListener('click', () => {
          selectedPreset = pr;
          periodsInp.value = String(pr.defaultPeriods);
          reasonInp.value = pr.sampleReason;
          updateSchedulePreview();
        });
        presetRow.appendChild(b);
      }
      card.appendChild(presetRow);

      amtInp.addEventListener('input', updateSchedulePreview);
      periodsInp.addEventListener('input', updateSchedulePreview);
      startInp.addEventListener('change', updateSchedulePreview);
      updateSchedulePreview();

      const actRow = el(doc, 'div', 'ops-fin-modal-actions');
      const cancelBtn = el(doc, 'button', 'ops-ca-btn', 'Hủy');
      cancelBtn.type = 'button';
      cancelBtn.addEventListener('click', closeModal);
      const submitBtn = el(doc, 'button', 'ops-ca-btn is-primary', 'Ghi nhận phân bổ nhiều kỳ');
      submitBtn.type = 'submit';
      actRow.append(cancelBtn, submitBtn);

      form.append(g1, g2, scheduleHost, actRow);
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const total = Math.max(0, Math.round(Number(amtInp.value) || 0));
        const periods = Math.max(2, Math.min(60, Math.floor(Number(periodsInp.value) || 2)));
        if (total <= 0) {
          toast('Vui lòng nhập Tổng tiền thanh toán > 0.', 'warn');
          return;
        }
        submitBtn.disabled = true;
        try {
          if (typeof ctx.client?.createVoucher === 'function') {
            await ctx.client.createVoucher({
              voucherType: 'PC',
              voucherScope: 'operating_expense',
              businessCategory: selectedPreset.opexGroup,
              opexGroup: selectedPreset.opexGroup,
              category30: selectedPreset.category30,
              accountGroup: 'COMPANY_BANK',
              amount: total,
              allocationPeriods: periods,
              allocationStartMonth: startInp.value || allocState.ym || vnCurrentYm.ym,
              benefitMonth: startInp.value || allocState.ym || vnCurrentYm.ym,
              branchOffice: officeSel.value,
              officeCode: officeSel.value,
              partyName: 'Nhà cung cấp dịch vụ định kỳ',
              reason: reasonInp.value.trim() || selectedPreset.sampleReason
            });
            toast(`Đã tạo phiếu chi phân bổ ${periods} kỳ (${formatReserveCommaVnd(total)}).`, 'success');
            closeModal();
            await loadAllocationVouchers();
          }
        } catch (err) {
          toast(`Lưu thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
        } finally {
          submitBtn.disabled = false;
        }
      });

      card.appendChild(form);
      backdrop.appendChild(card);
      backdrop.addEventListener('click', (ev) => {
        if (ev.target === backdrop) closeModal();
      });
      rootModalHost.appendChild(backdrop);
    };

    const openCostAllocationDetailModal = (rec) => {
      closeModal();
      const backdrop = el(doc, 'div', 'ops-modal-backdrop');
      backdrop.setAttribute('data-cost-alloc-detail-modal', rec.voucherNo);
      activeModalBackdrop = backdrop;

      const card = el(doc, 'div', 'ops-modal-card');
      card.setAttribute('role', 'dialog');
      card.setAttribute('aria-modal', 'true');
      card.style.maxWidth = '720px';

      const head = el(doc, 'div', 'ops-rf-drawer-top-mobile');
      const headLeft = el(doc, 'div', '');
      headLeft.append(
        el(doc, 'h3', 'ops-section-title', `${rec.title} · ${rec.voucherNo}`),
        el(doc, 'div', 'ops-help', `${rec.officeLabel} · ${rec.periodRangeLabel} (${rec.periods} kỳ)`)
      );
      const closeBtn = el(doc, 'button', 'ops-rf-drawer-close', '\u00d7');
      closeBtn.type = 'button';
      closeBtn.setAttribute('aria-label', 'Đóng chi tiết phân bổ');
      closeBtn.addEventListener('click', closeModal);
      head.append(headLeft, closeBtn);
      card.appendChild(head);

      // Metadata + Voucher/TX link + Lock state
      const metaBadges = el(doc, 'div', 'ops-fin-pill-row');
      metaBadges.style.margin = '10px 0';
      const lockBadge = el(
        doc,
        'span',
        `ops-fin-pill-tag ${rec.isLocked ? 'is-peach' : 'is-mint'}`,
        rec.isLocked ? 'Kỳ đã khóa' : 'Đang mở'
      );
      lockBadge.setAttribute('data-cost-alloc-lock-state', rec.isLocked ? 'locked' : 'open');
      metaBadges.appendChild(lockBadge);
      metaBadges.appendChild(el(doc, 'span', 'ops-fin-pill-tag is-lavender', `Mã phiếu: ${rec.voucherNo}`));
      if (rec.txId) {
        const txTag = el(doc, 'span', 'ops-fin-pill-tag is-mint', `Sao kê GD: ${rec.txId}`);
        txTag.setAttribute('data-cost-alloc-tx-link', rec.txId);
        metaBadges.appendChild(txTag);
      }
      if (rec.statementDate) {
        metaBadges.appendChild(el(doc, 'span', 'ops-help', `Ngày sao kê: ${formatCostAllocDateVi(rec.statementDate)}`));
      }
      card.appendChild(metaBadges);

      // Reconciliation warning when approved allocation value differs from actual paid cash
      if (rec.hasReconciliationMismatch) {
        const warnBox = el(
          doc,
          'div',
          'ops-alert ops-alert-amber',
          `Cảnh báo đối soát: Giá trị phân bổ đã duyệt (${formatReserveCommaVnd(rec.totalApprovedVnd)}) đang chênh lệch so với Đã chi thật đối soát sao kê (${formatReserveCommaVnd(rec.actualPaidVnd)}) — Chênh lệch: ${formatReserveCommaVnd(rec.reconciliationDiffVnd)}.`
        );
        warnBox.setAttribute('data-cost-alloc-reconcile-warning', 'true');
        card.appendChild(warnBox);
      }

      // 4 summary metrics inside detail drawer
      const detGrid = el(doc, 'div', 'ops-rf-kpi-grid');
      detGrid.style.margin = '8px 0';
      [
        ['Giá trị phân bổ', formatReserveCommaVnd(rec.totalApprovedVnd)],
        ['Đã chi thật', formatReserveCommaVnd(rec.actualPaidVnd)],
        ['Đã phân bổ lũy kế', formatReserveCommaVnd(rec.allocatedCumulativeVnd)],
        ['Còn phân bổ', formatReserveCommaVnd(rec.remainingAllocVnd)]
      ].forEach(([lbl, val]) => {
        const c = el(doc, 'div', 'ops-rf-kpi-card');
        c.append(el(doc, 'span', 'ops-rf-kpi-lbl', lbl), el(doc, 'strong', 'ops-rf-kpi-val', val));
        detGrid.appendChild(c);
      });
      card.appendChild(detGrid);

      // Period-by-period schedule table
      const schScroll = el(doc, 'div', 'ops-ca-table-scroll');
      schScroll.style.marginTop = '10px';
      const schTbl = el(doc, 'table', 'ops-ca-table');
      schTbl.setAttribute('data-cost-alloc-schedule-table', 'true');
      const sThead = doc.createElement('thead');
      const sHr = doc.createElement('tr');
      ['Kỳ', 'Tháng', 'Giá trị phân bổ', 'Trạng thái kỳ'].forEach((h, i) => {
        sHr.appendChild(el(doc, 'th', i === 2 ? 'is-num' : '', h));
      });
      sThead.appendChild(sHr);
      schTbl.appendChild(sThead);

      const sTbody = doc.createElement('tbody');
      for (const step of rec.schedule) {
        const tr = doc.createElement('tr');
        tr.setAttribute('data-alloc-schedule-ym', step.ym);
        if (step.status === 'CURRENT') tr.style.background = '#EBF7F2';
        const stTxt = step.locked
          ? 'Đã khóa'
          : (step.status === 'CURRENT'
            ? 'Tháng đang xem'
            : (step.status === 'ALLOCATED' ? 'Đã phân bổ' : 'Chờ phân bổ'));
        tr.append(
          el(doc, 'td', '', `Kỳ ${step.periodIndex}/${rec.periods}`),
          el(doc, 'td', '', step.ym),
          el(doc, 'td', 'is-num ops-ca-val-bold', formatReserveCommaVnd(step.amount)),
          el(doc, 'td', '', stTxt)
        );
        sTbody.appendChild(tr);
      }
      schTbl.appendChild(sTbody);
      schScroll.appendChild(schTbl);
      card.appendChild(schScroll);

      const foot = el(doc, 'div', 'ops-fin-modal-actions');
      foot.style.marginTop = '12px';
      const openVoucherBtn = el(doc, 'button', 'ops-ca-btn', `Mở phiếu ${rec.voucherNo} trong Đối soát`);
      openVoucherBtn.type = 'button';
      openVoucherBtn.setAttribute('data-action', 'cost-alloc-open-voucher');
      openVoucherBtn.addEventListener('click', () => {
        closeModal();
        openSection('reconcile', { subTab: 'reconcile_2027', tab: 'PC', voucherNo: rec.voucherNo });
      });
      const doneBtn = el(doc, 'button', 'ops-ca-btn is-primary', 'Đóng');
      doneBtn.type = 'button';
      doneBtn.addEventListener('click', closeModal);
      foot.append(openVoucherBtn, doneBtn);
      card.appendChild(foot);

      backdrop.appendChild(card);
      backdrop.addEventListener('click', (ev) => {
        if (ev.target === backdrop) closeModal();
      });
      rootModalHost.appendChild(backdrop);
    };

    const handleExportCostAllocExcel = (records) => {
      if (!records.length) {
        toast('Chưa có khoản phân bổ chi phí nào để xuất Excel.', 'warn');
        return;
      }
      const rows = [
        ['Khoản chi', 'Mã phiếu', 'Văn phòng', 'Ngày chi', 'Kỳ phân bổ', 'Số kỳ', 'Giá trị phân bổ', 'Đã chi thật', 'Chi phí tháng này', 'Đã phân bổ lũy kế', 'Còn phân bổ', 'Trạng thái'],
        ...records.map((r) => [
          r.title,
          r.voucherNo,
          r.officeLabel,
          formatCostAllocDateVi(r.voucherDate),
          r.periodRangeLabel,
          r.periods,
          coerceAccountingNumberCell(r.totalApprovedVnd),
          coerceAccountingNumberCell(r.actualPaidVnd),
          coerceAccountingNumberCell(r.expenseThisMonthVnd),
          coerceAccountingNumberCell(r.allocatedCumulativeVnd),
          coerceAccountingNumberCell(r.remainingAllocVnd),
          r.statusLabel
        ])
      ];
      const bytes = buildOpsWorkbookXlsx([
        { name: `PhanBoChiPhi_${allocState.ym}`, rows }
      ]);
      triggerXlsxDownload(bytes, `PhanBoChiPhi_${allocState.ym}.xlsx`);
      toast(`Đã xuất Excel Phân bổ chi phí (${records.length} khoản chi).`, 'success');
    };

    const paintAlloc = () => {
      if (destroyed) return;
      subHost.innerHTML = '';

      // Mount right-aligned Desktop "+ Tạo phân bổ" button in subtabs row (strictly gated by canMutate!)
      if (createBtnSlot) {
        createBtnSlot.innerHTML = '';
        if (canMutate) {
          const deskCreateBtn = el(doc, 'button', 'ops-ca-btn', '+ Tạo phân bổ');
          deskCreateBtn.type = 'button';
          deskCreateBtn.setAttribute('data-action', 'create-cost-allocation');
          deskCreateBtn.addEventListener('click', openCreateAllocationModal);
          createBtnSlot.appendChild(deskCreateBtn);
        }
      }

      const wrap = el(doc, 'div', 'ops-ca-wrap');
      wrap.setAttribute('data-cost-allocation-view', 'true');
      wrap.setAttribute('data-cost-alloc-month', allocState.ym);

      const allRecords = normalizeCostAllocationRecords(allocState.rawVouchers, allocState.ym);
      const qLower = allocState.query.trim().toLowerCase();
      const filtered = allRecords.filter((r) => {
        if (allocState.office !== 'ALL' && r.officeCode !== allocState.office) return false;
        if (allocState.status === 'MISMATCH') {
          if (!r.hasReconciliationMismatch) return false;
        } else if (allocState.status !== 'ALL' && r.statusKey !== allocState.status) {
          return false;
        }
        if (allocState.onlyMismatch && !r.hasReconciliationMismatch) return false;
        if (qLower) {
          const hay = `${r.title} ${r.voucherNo} ${r.officeLabel} ${r.partyName} ${r.note}`.toLowerCase();
          if (!hay.includes(qLower)) return false;
        }
        return true;
      });

      const sumTotalApproved = filtered.reduce((s, r) => s + r.totalApprovedVnd, 0);
      const sumActualPaid = filtered.reduce((s, r) => s + r.actualPaidVnd, 0);
      const sumThisMonth = filtered.reduce((s, r) => s + r.expenseThisMonthVnd, 0);
      const sumAllocatedCum = filtered.reduce((s, r) => s + r.allocatedCumulativeVnd, 0);
      const sumRemaining = filtered.reduce((s, r) => s + r.remainingAllocVnd, 0);

      // 1. Filter bar
      const fBar = el(doc, 'div', 'ops-ca-filter-bar');
      fBar.setAttribute('data-cost-alloc-filters', 'true');

      const mSel = doc.createElement('select');
      mSel.className = 'ops-ca-select ops-ca-select-month';
      mSel.setAttribute('data-cost-alloc-filter', 'month');
      mSel.setAttribute('aria-label', 'Chọn tháng phân bổ');
      for (const opt of OVERVIEW_MONTH_OPTIONS) {
        const o = doc.createElement('option');
        o.value = opt.key;
        o.textContent = opt.label;
        if (allocState.ym === opt.key) o.selected = true;
        mSel.appendChild(o);
      }
      mSel.addEventListener('change', () => {
        allocState.ym = mSel.value;
        paintAlloc();
      });

      const oSel = doc.createElement('select');
      oSel.className = 'ops-ca-select ops-ca-select-office';
      oSel.setAttribute('data-cost-alloc-filter', 'office');
      oSel.setAttribute('aria-label', 'Chọn văn phòng');
      [
        { key: 'ALL', label: 'Tất cả văn phòng' },
        { key: 'VPHN', label: 'Hà Nội' },
        { key: 'VPDN', label: 'Đà Nẵng' },
        { key: 'VPPT', label: 'Phú Thọ' },
        { key: 'HQ', label: 'Toàn công ty' }
      ].forEach((o) => {
        const opt = doc.createElement('option');
        opt.value = o.key;
        opt.textContent = o.label;
        if (allocState.office === o.key) opt.selected = true;
        oSel.appendChild(opt);
      });
      oSel.addEventListener('change', () => {
        allocState.office = oSel.value;
        paintAlloc();
      });

      const sSel = doc.createElement('select');
      sSel.className = 'ops-ca-select ops-ca-select-status';
      sSel.setAttribute('data-cost-alloc-filter', 'status');
      sSel.setAttribute('aria-label', 'Trạng thái phân bổ');
      [
        { key: 'ALL', label: 'Trạng thái' },
        { key: 'ALLOCATING', label: 'Đang phân bổ' },
        { key: 'COMPLETED', label: 'Đã phân bổ xong' },
        { key: 'NOT_STARTED', label: 'Chưa bắt đầu' },
        { key: 'MISMATCH', label: 'Chênh lệch đối soát' }
      ].forEach((st) => {
        const opt = doc.createElement('option');
        opt.value = st.key;
        opt.textContent = st.label;
        if (allocState.status === st.key) opt.selected = true;
        sSel.appendChild(opt);
      });
      sSel.addEventListener('change', () => {
        allocState.status = sSel.value;
        paintAlloc();
      });

      const qInp = doc.createElement('input');
      qInp.type = 'search';
      qInp.className = 'ops-ca-search';
      qInp.placeholder = 'Tìm khoản chi, mã phiếu...';
      qInp.value = allocState.query;
      qInp.setAttribute('data-cost-alloc-filter', 'search');
      qInp.addEventListener('input', () => {
        allocState.query = qInp.value;
        paintAlloc();
      });

      const moreBtn = el(doc, 'button', `ops-ca-btn ops-ca-filter-btn${allocState.filterPanelOpen ? ' is-active' : ''}`, 'Bộ lọc');
      moreBtn.type = 'button';
      moreBtn.addEventListener('click', () => {
        allocState.filterPanelOpen = !allocState.filterPanelOpen;
        paintAlloc();
      });

      const excelBtn = el(doc, 'button', 'ops-ca-btn ops-ca-desk-only', 'Xuất Excel');
      excelBtn.type = 'button';
      excelBtn.setAttribute('data-action', 'export-cost-allocation-excel');
      excelBtn.addEventListener('click', () => handleExportCostAllocExcel(filtered));

      fBar.append(mSel, oSel);
      if (canMutate) {
        const mobCreateBtn = el(doc, 'button', 'ops-ca-btn ops-ca-mob-only ops-ca-mob-create-btn', '+ Phân bổ');
        mobCreateBtn.type = 'button';
        mobCreateBtn.setAttribute('data-action', 'create-cost-allocation-mobile');
        mobCreateBtn.addEventListener('click', openCreateAllocationModal);
        fBar.appendChild(mobCreateBtn);
      }
      fBar.append(sSel, qInp, moreBtn, excelBtn);
      wrap.appendChild(fBar);

      if (allocState.filterPanelOpen) {
        const extraRow = el(doc, 'div', 'ops-fin-pill-row');
        const mismatchBtn = el(
          doc,
          'button',
          `ops-fin-pill-btn${allocState.onlyMismatch ? ' is-active' : ''}`,
          'Chỉ khoản chênh lệch đối soát'
        );
        mismatchBtn.type = 'button';
        mismatchBtn.addEventListener('click', () => {
          allocState.onlyMismatch = !allocState.onlyMismatch;
          paintAlloc();
        });
        extraRow.appendChild(mismatchBtn);
        wrap.appendChild(extraRow);
      }

      if (allocState.error) {
        wrap.appendChild(el(doc, 'div', 'ops-alert ops-alert-red', allocState.error));
      }

      // 2. 1 Summary Block of 4 Metrics
      const sumGrid = el(doc, 'div', 'ops-ca-mob-summary-2x2');
      sumGrid.setAttribute('data-cost-alloc-summary', 'true');
      [
        { key: 'total', lbl: 'Tổng giá trị phân bổ', val: sumTotalApproved, cls: '' },
        { key: 'this_month', lbl: 'Chi phí tháng này', val: sumThisMonth, cls: '' },
        { key: 'allocated', lbl: 'Đã phân bổ lũy kế', val: sumAllocatedCum, cls: '' },
        { key: 'remaining', lbl: 'Còn phân bổ', val: sumRemaining, cls: 'is-terracotta' }
      ].forEach((m) => {
        const c = el(doc, 'div', 'ops-ca-kpi-card');
        c.setAttribute('data-cost-alloc-metric', m.key);
        c.append(
          el(doc, 'div', 'ops-ca-kpi-lbl', m.lbl),
          el(doc, 'div', `ops-ca-kpi-val${m.cls ? ` ${m.cls}` : ''}`, formatReserveCommaVnd(m.val))
        );
        sumGrid.appendChild(c);
      });
      wrap.appendChild(sumGrid);

      // 3. Meta bar ({N} khoản chi · Tháng MM/YYYY | 10 dòng v / Xuất Excel ›)
      const ymLabel = (OVERVIEW_MONTH_OPTIONS.find((o) => o.key === allocState.ym)?.label) || `Tháng ${allocState.ym}`;
      const metaRow = el(doc, 'div', 'ops-ca-meta-row');
      metaRow.appendChild(el(doc, 'span', '', `${filtered.length} khoản chi \u00b7 ${ymLabel}`));

      const metaRight = el(doc, 'div', 'ops-fin-inline-flex');
      const psSel = doc.createElement('select');
      psSel.className = 'ops-ca-select ops-ca-desk-only';
      psSel.style.minHeight = '32px';
      psSel.style.fontSize = '12.5px';
      psSel.setAttribute('aria-label', 'Số dòng hiển thị');
      [
        { val: 10, lbl: '10 dòng' },
        { val: 50, lbl: '50 dòng' },
        { val: 9999, lbl: 'Tất cả' }
      ].forEach((opt) => {
        const o = doc.createElement('option');
        o.value = String(opt.val);
        o.textContent = opt.lbl;
        if (allocState.pageSize === opt.val) o.selected = true;
        psSel.appendChild(o);
      });
      psSel.addEventListener('change', () => {
        allocState.pageSize = Number(psSel.value) || 10;
        paintAlloc();
      });

      const mobExcelLink = el(doc, 'button', 'ops-ca-detail-link ops-ca-mob-only', 'Xuất Excel \u203a');
      mobExcelLink.type = 'button';
      mobExcelLink.style.color = '#134636';
      mobExcelLink.addEventListener('click', () => handleExportCostAllocExcel(filtered));

      metaRight.append(psSel, mobExcelLink);
      metaRow.appendChild(metaRight);
      wrap.appendChild(metaRow);

      const visibleRows = filtered.slice(0, allocState.pageSize);

      // 4. Desktop 8-Column Table (exact order from TaiChinh-Desktop-PhanBoChiPhi.png + TỔNG footer)
      const deskCard = el(doc, 'div', 'ops-ca-desktop-card');
      const tScroll = el(doc, 'div', 'ops-ca-table-scroll');
      const table = el(doc, 'table', 'ops-ca-table');
      table.setAttribute('data-cost-alloc-table', 'true');
      const thead = doc.createElement('thead');
      const htr = doc.createElement('tr');
      [
        { lbl: 'Khoản chi / mã phiếu', num: false },
        { lbl: 'Ngày chi', num: false },
        { lbl: 'Kỳ phân bổ', num: false },
        { lbl: 'Đã chi thật', num: true },
        { lbl: 'Chi phí tháng này', num: true },
        { lbl: 'Đã phân bổ', num: true },
        { lbl: 'Còn phân bổ', num: true },
        { lbl: 'Trạng thái', num: false }
      ].forEach((col) => htr.appendChild(el(doc, 'th', col.num ? 'is-num' : '', col.lbl)));
      thead.appendChild(htr);
      table.appendChild(thead);

      const tbody = doc.createElement('tbody');
      if (allocState.loading && !allRecords.length) {
        const tr = doc.createElement('tr');
        const td = el(doc, 'td', 'ops-fin-empty', 'Đang tải danh sách phân bổ chi phí...');
        td.colSpan = 8;
        tr.appendChild(td);
        tbody.appendChild(tr);
      } else if (!visibleRows.length) {
        const tr = doc.createElement('tr');
        const td = el(doc, 'td', 'ops-fin-empty', 'Chưa có khoản chi phân bổ nhiều kỳ nào trong bộ lọc hiện tại.');
        td.colSpan = 8;
        tr.appendChild(td);
        tbody.appendChild(tr);
      } else {
        for (const r of visibleRows) {
          const tr = doc.createElement('tr');
          tr.setAttribute('data-cost-alloc-row', r.voucherNo);

          const tdName = doc.createElement('td');
          tdName.append(
            el(doc, 'span', 'ops-ca-title-main', r.title),
            el(doc, 'span', 'ops-ca-title-sub', `${r.voucherNo} \u00b7 ${r.officeLabel}`)
          );

          const tdDate = el(doc, 'td', '', formatCostAllocDateVi(r.voucherDate));

          const tdPeriod = doc.createElement('td');
          tdPeriod.append(
            el(doc, 'span', 'ops-ca-title-main', r.periodRangeLabel),
            el(doc, 'span', 'ops-ca-title-sub', `${r.periods} kỳ`)
          );

          const tdPaid = el(doc, 'td', 'is-num ops-ca-val-bold', formatReserveCommaVnd(r.actualPaidVnd));
          const tdMonth = el(doc, 'td', 'is-num ops-ca-val-bold', formatReserveCommaVnd(r.expenseThisMonthVnd));
          const tdCum = el(doc, 'td', 'is-num ops-ca-val-bold', formatReserveCommaVnd(r.allocatedCumulativeVnd));
          const tdRem = el(doc, 'td', 'is-num ops-ca-val-terracotta', formatReserveCommaVnd(r.remainingAllocVnd));

          const tdStatus = doc.createElement('td');
          const stWrap = el(doc, 'div', 'ops-ca-status-cell');
          stWrap.appendChild(el(
            doc,
            'span',
            `ops-ca-status-lbl${r.statusKey === 'COMPLETED' ? ' is-done' : (r.hasReconciliationMismatch ? ' is-warn' : '')}`,
            r.statusLabel
          ));
          const detBtn = el(doc, 'button', 'ops-ca-detail-link', 'Chi tiết \u203a');
          detBtn.type = 'button';
          detBtn.setAttribute('data-action', 'open-cost-alloc-detail');
          detBtn.addEventListener('click', () => openCostAllocationDetailModal(r));
          stWrap.appendChild(detBtn);
          tdStatus.appendChild(stWrap);

          tr.append(tdName, tdDate, tdPeriod, tdPaid, tdMonth, tdCum, tdRem, tdStatus);
          tbody.appendChild(tr);
        }
      }
      table.appendChild(tbody);

      const tfoot = doc.createElement('tfoot');
      const ftr = doc.createElement('tr');
      ftr.setAttribute('data-cost-alloc-total-row', 'true');
      ftr.append(
        el(doc, 'td', '', 'TỔNG'),
        el(doc, 'td', '', ''),
        el(doc, 'td', '', ''),
        el(doc, 'td', 'is-num', formatReserveCommaVnd(sumActualPaid)),
        el(doc, 'td', 'is-num', formatReserveCommaVnd(sumThisMonth)),
        el(doc, 'td', 'is-num', formatReserveCommaVnd(sumAllocatedCum)),
        el(doc, 'td', 'is-num ops-ca-val-terracotta', formatReserveCommaVnd(sumRemaining)),
        el(doc, 'td', '', '')
      );
      tfoot.appendChild(ftr);
      table.appendChild(tfoot);
      tScroll.appendChild(table);
      deskCard.appendChild(tScroll);
      wrap.appendChild(deskCard);

      // 5. Mobile Stacked Cards (label on top / single-line comma VND below — NO number wrapping!)
      const mobList = el(doc, 'div', 'ops-ca-mobile-list');
      mobList.setAttribute('data-cost-alloc-mobile-cards', 'true');
      if (allocState.loading && !allRecords.length) {
        mobList.appendChild(el(doc, 'div', 'ops-card ops-fin-empty', 'Đang tải danh sách phân bổ chi phí...'));
      } else if (!visibleRows.length) {
        mobList.appendChild(el(doc, 'div', 'ops-card ops-fin-empty', 'Chưa có khoản chi phân bổ nhiều kỳ nào trong bộ lọc hiện tại.'));
      } else {
        for (const r of visibleRows) {
          const mCard = el(doc, 'article', 'ops-ca-mob-card');
          mCard.setAttribute('data-cost-alloc-mobile-card', r.voucherNo);

          const mHead = el(doc, 'div', 'ops-ca-mob-head');
          const mLeft = el(doc, 'div', '');
          mLeft.append(
            el(doc, 'div', 'ops-ca-mob-title', r.title),
            el(doc, 'div', 'ops-ca-mob-meta', `${r.voucherNo} \u00b7 ${r.officeLabel}`),
            el(doc, 'div', 'ops-ca-mob-meta', `${formatCostAllocDateVi(r.voucherDate)} \u00b7 ${r.periodRangeLabel} \u00b7 ${r.periods} kỳ`)
          );
          mHead.append(mLeft, el(doc, 'span', 'ops-ca-status-lbl', r.statusLabel));
          mCard.appendChild(mHead);

          const mGrid = el(doc, 'div', 'ops-ca-mob-grid');
          [
            ['Đã chi thật', formatReserveCommaVnd(r.actualPaidVnd), ''],
            ['Chi phí tháng này', formatReserveCommaVnd(r.expenseThisMonthVnd), ''],
            ['Đã phân bổ', formatReserveCommaVnd(r.allocatedCumulativeVnd), ''],
            ['Còn phân bổ', formatReserveCommaVnd(r.remainingAllocVnd), 'is-terracotta']
          ].forEach(([lbl, val, cls]) => {
            const cell = el(doc, 'div', 'ops-ca-mob-cell');
            cell.append(
              el(doc, 'span', 'ops-ca-mob-cell-lbl', lbl),
              el(doc, 'span', `ops-ca-mob-cell-val${cls ? ` ${cls}` : ''}`, val)
            );
            mGrid.appendChild(cell);
          });
          mCard.appendChild(mGrid);

          const mFoot = el(doc, 'div', 'ops-ca-mob-foot');
          const mDetBtn = el(doc, 'button', 'ops-ca-detail-link', 'Chi tiết \u203a');
          mDetBtn.type = 'button';
          mDetBtn.setAttribute('data-action', 'open-cost-alloc-detail-mobile');
          mDetBtn.addEventListener('click', () => openCostAllocationDetailModal(r));
          mFoot.appendChild(mDetBtn);
          mCard.appendChild(mFoot);
          mobList.appendChild(mCard);
        }
      }
      wrap.appendChild(mobList);

      subHost.appendChild(wrap);
    };

    paintAlloc();
    await loadAllocationVouchers();
  }

  // --------------------------------------------------------------------------
  // Zone 4 Sub-tab: Quỹ dự phòng (M35.18 IMG_18 Desktop & IMG_19 Mobile) & Báo cáo 2027
  // --------------------------------------------------------------------------
  function normalizeReserveFundItemForUi(it, selectedMonth) {
    const code = String(it?.code || '').trim().toUpperCase();
    const defSeed = DEFAULT_RESERVE_FUND_SEED_UI.find((d) => d.code === code);
    const defLabel = defSeed?.label || code;
    const fromMonth = Math.max(1, Math.min(12, Math.floor(Number(it?.fromMonth) || 1)));
    const toMonth = Math.max(fromMonth, Math.min(12, Math.floor(Number(it?.toMonth) || 12)));
    const lockedMonths = Array.isArray(it?.lockedMonths)
      ? Array.from(new Set(it.lockedMonths.map((x) => Math.floor(Number(x))).filter((m) => m >= 1 && m <= 12))).sort((a, b) => a - b)
      : [];
    const rawAnnual = it?.annualBudget ?? it?.yearlyBudget ?? (it?.budgetConfigured ? it?.plannedBudget : null);
    const annualNum = (rawAnnual !== null && rawAnnual !== undefined && Number(rawAnnual) > 0)
      ? Math.round(Number(rawAnnual))
      : null;
    const budgetConfigured = Boolean(it?.budgetConfigured === true && annualNum !== null && annualNum > 0)
      || (annualNum !== null && annualNum > 0);
    const rawPlan = Array.isArray(it?.monthlyPlan) && it.monthlyPlan.length === 12
      ? it.monthlyPlan.map((v) => (v === null || v === undefined ? 0 : Math.max(0, Math.round(Number(v) || 0))))
      : null;
    const previewPlan = budgetConfigured
      ? (rawPlan || computeReserveFundPreview12Months({ annualBudget: annualNum, fromMonth, toMonth, lockedMonths }).monthlyPlan)
      : new Array(12).fill(null);

    const activeMonths = Math.max(1, (toMonth - fromMonth) + 1);
    const monthlyAccrual = budgetConfigured
      ? Math.round(Number(
          it?.monthlyAccrual !== undefined && it?.monthlyAccrual !== null
            ? it.monthlyAccrual
            : (rawPlan ? rawPlan[selectedMonth - 1] : Math.floor(annualNum / activeMonths))
        ))
      : null;
    const accruedYtd = budgetConfigured
      ? Math.round(Number(
          it?.accruedYtd !== undefined && it?.accruedYtd !== null
            ? it.accruedYtd
            : (it?.accruedToDate !== undefined && it?.accruedToDate !== null
              ? it.accruedToDate
              : previewPlan.slice(0, selectedMonth).reduce((acc, v) => acc + (Number(v) || 0), 0))
        ))
      : null;
    const actualIn = Math.max(0, Math.round(Number(it?.actualIn ?? it?.actualRefund ?? 0) || 0));
    const actualOut = Math.max(0, Math.round(Number(it?.actualOut ?? it?.actualSpend ?? it?.actualOutNet ?? 0) || 0));
    const actualNetSpend = it?.actualNetSpend !== undefined && it?.actualNetSpend !== null
      ? Math.round(Number(it.actualNetSpend) || 0)
      : (it?.spentYtd !== undefined && it?.spentYtd !== null ? Math.round(Number(it.spentYtd) || 0) : (actualOut - actualIn));
    const remainingBudget = budgetConfigured
      ? (it?.remainingBudget !== null && it?.remainingBudget !== undefined
          ? Math.round(Number(it.remainingBudget) || 0)
          : (annualNum - actualNetSpend))
      : null;
    const accrualMinusSpend = budgetConfigured ? (accruedYtd - actualNetSpend) : null;
    const txList = Array.isArray(it?.transactions) ? it.transactions : [];
    const hasHistory = Boolean(it?.hasHistory === true || txList.length > 0 || actualIn > 0 || actualOut > 0);
    const isDefault = Boolean(it?.isDefault === true || defSeed);

    return {
      code,
      label: String(it?.label || it?.name || defLabel),
      isDefault,
      fromMonth,
      toMonth,
      lockedMonths,
      monthlyPlan: previewPlan,
      lockVersion: Math.max(1, Math.floor(Number(it?.lockVersion) || 1)),
      budgetConfigured,
      annualBudget: budgetConfigured ? annualNum : null,
      plannedBudget: budgetConfigured ? annualNum : 0,
      monthlyAccrual,
      accruedYtd,
      actualIn,
      actualOut,
      actualNetSpend,
      remainingBudget,
      accrualMinusSpend,
      hasUnbudgetedSpendAlert: !budgetConfigured && actualNetSpend > 0,
      hasHistory,
      archived: it?.archived === true,
      deleted: it?.deleted === true,
      canDelete: it?.archived !== true && it?.deleted !== true,
      monthlyBreakdown: Array.isArray(it?.monthlyBreakdown) ? it.monthlyBreakdown : [],
      transactions: txList
    };
  }

  function recomputeReserveFundTotalsLocal(items = []) {
    const list = Array.isArray(items) ? items : [];
    const totalAnnualBudget = list.reduce((s, x) => s + (x.budgetConfigured ? (x.annualBudget || 0) : 0), 0);
    const totalAccruedYtd = list.reduce((s, x) => s + (x.budgetConfigured ? (x.accruedYtd || 0) : 0), 0);
    const totalActualIn = list.reduce((s, x) => s + (x.actualIn || 0), 0);
    const totalActualOut = list.reduce((s, x) => s + (x.actualOut || 0), 0);
    const totalActualNetSpend = list.reduce((s, x) => s + (x.actualNetSpend || 0), 0);
    const totalRemainingBudget = list.reduce((s, x) => s + (x.budgetConfigured ? (x.remainingBudget || 0) : 0), 0);
    const unbudgetedActualSpendVnd = list.reduce((s, x) => s + (!x.budgetConfigured ? (x.actualNetSpend || 0) : 0), 0);
    return {
      totalAnnualBudget,
      totalPlannedBudget: totalAnnualBudget,
      totalAccruedYtd,
      totalActualIn,
      totalActualOut,
      totalActualNetSpend,
      totalRemainingBudget,
      unbudgetedActualSpendVnd
    };
  }

  function openReserveFundDetailModal(item) {
    closeModal();
    const backdrop = el(doc, 'div', 'ops-modal-backdrop');
    activeModalBackdrop = backdrop;

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('data-reserve-detail-modal', item.code);

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(doc, 'h3', 'ops-modal-title', `${item.label} · Lũy kế đến tháng ${reportsReadOnlyState.reserveMonth}/${reportsReadOnlyState.reserveYear}`));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.setAttribute('aria-label', 'Đóng chi tiết quỹ');
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const bodyWrap = el(doc, 'div', 'ops-form-stack');

    const kpiGrid = el(doc, 'div', 'ops-grid-2');
    const summaryRows = [
      { lbl: 'Ngân sách năm', val: item.budgetConfigured ? formatReserveCommaVnd(item.annualBudget) : 'Chưa đặt ngân sách' },
      { lbl: 'Đã trích lũy kế', val: item.budgetConfigured ? formatReserveCommaVnd(item.accruedYtd) : '\u2014' },
      { lbl: 'Thực chi lũy kế', val: formatReserveCommaVnd(item.actualNetSpend) },
      { lbl: 'Chênh lệch trích \u2013 chi', val: item.budgetConfigured ? formatReserveCommaVnd(item.accrualMinusSpend, { showPlus: true }) : '\u2014' },
      { lbl: 'Còn ngân sách', val: item.budgetConfigured ? formatReserveCommaVnd(item.remainingBudget) : '\u2014' },
      { lbl: 'Kỳ phân bổ', val: `${String(item.fromMonth || 1).padStart(2, '0')}/${reportsReadOnlyState.reserveYear} \u2013 ${String(item.toMonth || 12).padStart(2, '0')}/${reportsReadOnlyState.reserveYear}` }
    ];
    for (const sr of summaryRows) {
      const box = el(doc, 'div', 'ops-inline-panel');
      box.append(el(doc, 'div', 'ops-help', sr.lbl), el(doc, 'strong', '', sr.val));
      kpiGrid.appendChild(box);
    }
    bodyWrap.appendChild(kpiGrid);

    if (item.hasUnbudgetedSpendAlert) {
      bodyWrap.appendChild(el(
        doc,
        'div',
        'ops-alert ops-alert-amber',
        `Quỹ này chưa đặt ngân sách năm nhưng đã phát sinh thực chi ${formatReserveCommaVnd(item.actualNetSpend)}.`
      ));
    }

    // Monthly breakdown table
    const mbRows = Array.isArray(item.monthlyBreakdown) && item.monthlyBreakdown.length > 0
      ? item.monthlyBreakdown
      : Array.from({ length: reportsReadOnlyState.reserveMonth }, (_, idx) => {
          const m = idx + 1;
          const mVal = item.budgetConfigured && Array.isArray(item.monthlyPlan) ? item.monthlyPlan[m - 1] : null;
          return {
            month: m,
            ym: `${reportsReadOnlyState.reserveYear}-${String(m).padStart(2, '0')}`,
            accruedMonth: mVal,
            actualNetSpend: 0,
            cumulativeNetSpend: 0
          };
        });

    const mbTitle = el(doc, 'h4', 'ops-section-title', 'Chi tiết theo từng tháng');
    const mbWrap = el(doc, 'div', 'ops-table-wrap');
    const mbTable = el(doc, 'table', 'ops-table');
    const mbHead = doc.createElement('thead');
    const mbHr = doc.createElement('tr');
    ['Tháng', 'Trích tháng', 'Thực chi tháng', 'Lũy kế thực chi'].forEach((h) => mbHr.appendChild(el(doc, 'th', '', h)));
    mbHead.appendChild(mbHr);
    mbTable.appendChild(mbHead);
    const mbBody = doc.createElement('tbody');
    for (const mb of mbRows) {
      const tr = doc.createElement('tr');
      tr.append(
        el(doc, 'td', '', `Tháng ${mb.month}/${reportsReadOnlyState.reserveYear}`),
        el(doc, 'td', '', mb.accruedMonth !== null && mb.accruedMonth !== undefined ? formatReserveCommaVnd(mb.accruedMonth) : '\u2014'),
        el(doc, 'td', '', formatReserveCommaVnd(mb.actualNetSpend || 0)),
        el(doc, 'td', '', formatReserveCommaVnd(mb.cumulativeNetSpend || 0))
      );
      mbBody.appendChild(tr);
    }
    mbTable.appendChild(mbBody);
    mbWrap.appendChild(mbTable);
    bodyWrap.append(mbTitle, mbWrap);

    // Transaction history
    const txTitle = el(doc, 'h4', 'ops-section-title', `Lịch sử giao dịch (${item.transactions.length})`);
    bodyWrap.appendChild(txTitle);
    if (!item.transactions.length) {
      bodyWrap.appendChild(el(doc, 'div', 'ops-help', 'Chưa phát sinh giao dịch thực chi nào đến tháng đã chọn.'));
    } else {
      const txList = el(doc, 'div', 'ops-form-stack');
      for (const tx of item.transactions) {
        const row = el(doc, 'div', 'ops-inline-panel');
        row.append(
          el(doc, 'strong', '', `${tx.txDate || tx.ym || '\u2014'} \u00b7 ${formatReserveCommaVnd(tx.signedSpend ?? tx.amount)}`),
          el(doc, 'div', 'ops-help', `${tx.txId ? `${tx.txId} \u00b7 ` : ''}${tx.description || 'Chi quỹ dự phòng'}`)
        );
        txList.appendChild(row);
      }
      bodyWrap.appendChild(txList);
    }

    const actions = el(doc, 'div', 'ops-fin-modal-actions');
    const closeBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Đóng');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', closeModal);
    actions.appendChild(closeBtn);
    bodyWrap.appendChild(actions);

    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeModal();
    });
    modal.append(head, bodyWrap);
    backdrop.appendChild(modal);
    rootModalHost.appendChild(backdrop);
  }

  function applySavedFundLocally(savedFundRaw, isCreate = false) {
    if (!savedFundRaw || typeof savedFundRaw !== 'object') return;
    const selMonth = reportsReadOnlyState.reserveMonth;
    const existingList = Array.isArray(reportsReadOnlyState.reserveFunds.items)
      ? [...reportsReadOnlyState.reserveFunds.items]
      : [];
    const code = String(savedFundRaw.code || '').trim().toUpperCase();
    if (!code) return;
    const prevIdx = existingList.findIndex((x) => x.code === code);
    const prevItem = prevIdx >= 0 ? existingList[prevIdx] : null;
    const mergedRaw = {
      ...(prevItem || {}),
      ...savedFundRaw,
      code,
      // Force recompute accruedYtd & remainingBudget from fresh annualBudget / monthlyPlan
      accruedYtd: undefined,
      accruedToDate: undefined,
      monthlyAccrual: undefined,
      remainingBudget: undefined,
      actualIn: prevItem?.actualIn ?? savedFundRaw.actualIn ?? 0,
      actualOut: prevItem?.actualOut ?? savedFundRaw.actualOut ?? 0,
      actualNetSpend: prevItem?.actualNetSpend ?? savedFundRaw.actualNetSpend ?? 0,
      transactions: prevItem?.transactions || savedFundRaw.transactions || [],
      monthlyBreakdown: prevItem?.monthlyBreakdown || savedFundRaw.monthlyBreakdown || []
    };
    const normalized = normalizeReserveFundItemForUi(mergedRaw, selMonth);
    if (prevIdx >= 0) {
      existingList[prevIdx] = normalized;
    } else if (isCreate || prevIdx < 0) {
      existingList.push(normalized);
    }
    reportsReadOnlyState.reserveFunds = {
      ...reportsReadOnlyState.reserveFunds,
      items: existingList,
      totals: recomputeReserveFundTotalsLocal(existingList)
    };
  }

  async function loadReportsReadOnlyData({ preserveUpdatedFund = null } = {}) {
    reportsReadOnlyState.loading = true;
    const selYear = reportsReadOnlyState.reserveYear;
    const selMonth = reportsReadOnlyState.reserveMonth;
    const selYm = `${selYear}-${String(selMonth).padStart(2, '0')}`;
    try {
      const fetchReservePromise = ctx.client && typeof ctx.client.getReserveFund2027 === 'function'
        ? ctx.client.getReserveFund2027({ year: selYear, month: selMonth, ym: selYm }).catch(() => null)
        : (ctx.client && typeof ctx.client.listReserveFunds === 'function'
            ? ctx.client.listReserveFunds({ year: selYear, month: selMonth, ym: selYm }).catch(() => null)
            : Promise.resolve(null));

      const [rfRes, repRes] = await Promise.all([
        fetchReservePromise,
        ctx.client && typeof ctx.client.getReport2027SevenGroups === 'function'
          ? ctx.client.getReport2027SevenGroups({ mode: reportsReadOnlyState.mode, ym: selYm }).catch(() => null)
          : Promise.resolve(null)
      ]);
      if (destroyed) return;
      if (typeof rfRes?.canEdit === 'boolean') {
        reportsReadOnlyState.serverCanEdit = rfRes.canEdit;
      }
      const hasServerItemsList = Boolean(rfRes && (Array.isArray(rfRes?.summary?.items) || Array.isArray(rfRes?.items)));
      const rfItemsRaw = Array.isArray(rfRes?.summary?.items)
        ? rfRes.summary.items
        : (Array.isArray(rfRes?.items) ? rfRes.items : []);
      if (hasServerItemsList) {
        const activeRawItems = rfItemsRaw.filter((it) => it && typeof it === 'object' && it.archived !== true && it.deleted !== true);
        const normalizedItems = activeRawItems.map((it) => normalizeReserveFundItemForUi(it, selMonth));
        const serverTotals = rfRes?.summary?.totals || rfRes?.totals || null;
        const calcTotals = recomputeReserveFundTotalsLocal(normalizedItems);
        reportsReadOnlyState.reserveFunds = {
          stale: rfRes?.snapshot?.stale === true,
          items: normalizedItems,
          totals: {
            ...calcTotals,
            ...(serverTotals && serverTotals.totalAnnualBudget !== undefined ? {
              totalAnnualBudget: Number(serverTotals.totalAnnualBudget) || 0,
              totalAccruedYtd: Number(serverTotals.totalAccruedYtd ?? serverTotals.totalAccruedToDate ?? calcTotals.totalAccruedYtd) || 0,
              totalActualNetSpend: Number(serverTotals.totalActualNetSpend ?? serverTotals.totalSpentYtd ?? calcTotals.totalActualNetSpend) || 0,
              totalRemainingBudget: Number(serverTotals.totalRemainingBudget ?? calcTotals.totalRemainingBudget) || 0,
              unbudgetedActualSpendVnd: Number(serverTotals.unbudgetedActualSpendVnd ?? calcTotals.unbudgetedActualSpendVnd) || 0
            } : {})
          }
        };
      }
      if (preserveUpdatedFund && preserveUpdatedFund.code) {
        const curMatch = (reportsReadOnlyState.reserveFunds.items || []).find((x) => x.code === preserveUpdatedFund.code);
        const needMerge = !curMatch || (Number(preserveUpdatedFund.lockVersion || 0) > Number(curMatch.lockVersion || 0));
        if (needMerge) {
          applySavedFundLocally(preserveUpdatedFund, !curMatch);
        }
      }
      if (repRes && Array.isArray(repRes.groups) && repRes.groups.length > 0) {
        reportsReadOnlyState.report2027 = {
          formulaPendingLanAnh: repRes.formulaPendingLanAnh !== false && repRes.formulaStatus !== 'CONFIRMED',
          bannerText: String(repRes.bannerText || 'Chờ Lan Anh xác nhận công thức chính thức'),
          groups: repRes.groups
        };
      }
    } finally {
      reportsReadOnlyState.loading = false;
    }
  }

  async function renderReports2027AndReservePanel(subHost) {
    ensureReserveFundM02Styles(doc);

    const isEditorDirty = () => {
      const ed = reserveEditorState;
      if (!ed.mode || !ed.draft) return false;
      if (ed.mode === 'create') return true;
      const o = ed.original || {};
      const d = ed.draft;
      return (
        String(d.label || '').trim() !== String(o.label || '').trim()
        || String(d.annualBudgetText || '').replace(/[,\s.]/g, '') !== String(o.annualBudgetText || '').replace(/[,\s.]/g, '')
        || Number(d.fromMonth) !== Number(o.fromMonth)
        || Number(d.toMonth) !== Number(o.toMonth)
      );
    };

    const closeReserveEditor = () => {
      reserveEditorState = {
        mode: null,
        surface: 'desktop',
        code: '',
        saving: false,
        error: '',
        original: null,
        draft: null
      };
    };

    const openEditReserveFundInline = (item, surface = 'desktop') => {
      if (reserveEditorState.mode === 'edit' && reserveEditorState.code === item.code && reserveEditorState.surface === surface) {
        closeReserveEditor();
        paint();
        return;
      }
      const budgetText = item.budgetConfigured && item.annualBudget > 0
        ? formatReserveCommaNumber(item.annualBudget)
        : '';
      const snap = {
        label: item.label || '',
        annualBudgetText: budgetText,
        fromMonth: item.fromMonth || 1,
        toMonth: item.toMonth || 12
      };
      reserveEditorState = {
        mode: 'edit',
        surface,
        code: item.code,
        saving: false,
        error: '',
        original: { ...snap },
        draft: { ...snap }
      };
      paint();
    };

    const openCreateReserveFundInline = () => {
      if (reserveEditorState.mode === 'create') {
        closeReserveEditor();
        paint();
        return;
      }
      const snap = {
        label: '',
        annualBudgetText: '',
        fromMonth: 1,
        toMonth: 12
      };
      reserveEditorState = {
        mode: 'create',
        surface: 'shared',
        code: '__NEW__',
        saving: false,
        error: '',
        original: { ...snap },
        draft: { ...snap }
      };
      paint();
    };

    const buildInlineReserveEditor = ({ mode, item = null, isMobileSurface = false } = {}) => {
      const ed = reserveEditorState;
      const draft = ed.draft || { label: '', annualBudgetText: '', fromMonth: 1, toMonth: 12 };
      const yr = reportsReadOnlyState.reserveYear;
      const lockedMonths = item?.lockedMonths || [];
      const existingPlan = item?.monthlyPlan || null;

      const drawer = el(doc, 'div', 'ops-rf-inline-drawer');
      drawer.setAttribute('data-reserve-inline-editor', mode === 'create' ? '__NEW__' : (item?.code || ''));
      drawer.setAttribute('data-reserve-editor-mode', mode);
      if (mode === 'edit' && item?.code) {
        // Backward compatibility with v61111 TC04 assertion while rendering inline (NO modal navigation)
        drawer.setAttribute('data-reserve-detail-modal', item.code);
      }

      // Close 'x' button & Mobile top bar ("Chỉnh quỹ" / "Tạo quỹ mới" | "Chưa lưu" | "×")
      const unsavedBadge = el(doc, 'span', 'ops-rf-unsaved-badge', 'Chưa lưu');
      unsavedBadge.setAttribute('data-rf-unsaved-badge', 'true');
      unsavedBadge.hidden = !isEditorDirty();

      const closeBtn = el(doc, 'button', isMobileSurface ? 'ops-rf-drawer-close' : 'ops-rf-drawer-close ops-rf-drawer-close-desktop', '\u00d7');
      closeBtn.type = 'button';
      closeBtn.setAttribute('aria-label', 'Đóng khung chỉnh quỹ');
      closeBtn.setAttribute('data-action', 'close-reserve-inline-editor');
      closeBtn.addEventListener('click', () => {
        closeReserveEditor();
        paint();
      });

      if (isMobileSurface || mode === 'create') {
        const topRow = el(doc, 'div', 'ops-rf-drawer-top-mobile');
        topRow.appendChild(el(doc, 'h4', 'ops-rf-drawer-title', mode === 'create' ? 'Tạo quỹ mới' : 'Chỉnh quỹ'));
        if (isMobileSurface) {
          topRow.appendChild(unsavedBadge);
          topRow.appendChild(closeBtn);
        } else {
          drawer.appendChild(closeBtn);
        }
        drawer.appendChild(topRow);
      } else {
        drawer.appendChild(closeBtn);
      }

      const grid = el(doc, 'div', 'ops-rf-drawer-grid');
      const leftCol = el(doc, 'div', 'ops-rf-drawer-left');
      const rightCol = el(doc, 'div', 'ops-rf-drawer-right');

      // Field 1: Tên quỹ * (+ Desktop inline "Chưa lưu" badge right beside input, matching IMG_18)
      const nameRow = el(doc, 'div', 'ops-rf-name-field-row');
      const fName = el(doc, 'label', 'ops-rf-field');
      const lblName = el(doc, 'span', 'ops-rf-field-lbl');
      lblName.append(doc.createTextNode('Tên quỹ '), el(doc, 'span', 'ops-rf-req', '*'));
      const nameInp = doc.createElement('input');
      nameInp.type = 'text';
      nameInp.className = 'ops-rf-input';
      nameInp.placeholder = 'VD: Đào tạo nội bộ 2027';
      nameInp.value = draft.label || '';
      nameInp.setAttribute('data-rf-field', 'label');
      fName.append(lblName, nameInp);
      nameRow.appendChild(fName);
      if (!isMobileSurface) {
        unsavedBadge.style.marginTop = '18px';
        nameRow.appendChild(unsavedBadge);
      }
      leftCol.appendChild(nameRow);

      // Field Row 2: Ngân sách năm * | Từ tháng * | Đến tháng *
      const bpGrid = el(doc, 'div', 'ops-rf-budget-period-grid');

      const fBudget = el(doc, 'label', 'ops-rf-field ops-rf-budget-field');
      const lblBudget = el(doc, 'span', 'ops-rf-field-lbl');
      lblBudget.append(doc.createTextNode('Ngân sách năm '), el(doc, 'span', 'ops-rf-req', '*'));
      const budgetInp = doc.createElement('input');
      budgetInp.type = 'text';
      budgetInp.inputMode = 'numeric';
      budgetInp.className = 'ops-rf-input';
      budgetInp.placeholder = '120,000,000';
      budgetInp.value = draft.annualBudgetText || '';
      budgetInp.setAttribute('data-rf-field', 'annualBudget');
      fBudget.append(lblBudget, budgetInp);

      const buildMonthSelect = (fieldKey, selectedVal) => {
        const sel = doc.createElement('select');
        sel.className = 'ops-rf-select';
        sel.setAttribute('data-rf-field', fieldKey);
        for (let m = 1; m <= 12; m += 1) {
          const opt = doc.createElement('option');
          opt.value = String(m);
          opt.textContent = `${String(m).padStart(2, '0')}/${yr}`;
          if (Number(selectedVal) === m) opt.selected = true;
          sel.appendChild(opt);
        }
        return sel;
      };

      const fFrom = el(doc, 'label', 'ops-rf-field');
      const lblFrom = el(doc, 'span', 'ops-rf-field-lbl');
      lblFrom.append(doc.createTextNode('Từ tháng '), el(doc, 'span', 'ops-rf-req', '*'));
      const fromSel = buildMonthSelect('fromMonth', draft.fromMonth || 1);
      fFrom.append(lblFrom, fromSel);

      const fTo = el(doc, 'label', 'ops-rf-field');
      const lblTo = el(doc, 'span', 'ops-rf-field-lbl');
      lblTo.append(doc.createTextNode('Đến tháng '), el(doc, 'span', 'ops-rf-req', '*'));
      const toSel = buildMonthSelect('toMonth', draft.toMonth || 12);
      fTo.append(lblTo, toSel);

      bpGrid.append(fBudget, fFrom, fTo);
      leftCol.appendChild(bpGrid);

      // Split summary banner: "Chia đều X tháng" | "10,000,000đ / tháng"
      const splitBanner = el(doc, 'div', 'ops-rf-split-banner');
      splitBanner.setAttribute('data-rf-split-summary', 'true');
      const splitLeft = el(doc, 'span', 'ops-rf-split-left', '');
      const splitRight = el(doc, 'span', 'ops-rf-split-right', '');
      splitBanner.append(splitLeft, splitRight);
      leftCol.appendChild(splitBanner);

      // Desktop-only "Ngân sách sau phân bổ" summary block (matching IMG_18)
      const afterBox = el(doc, 'div', 'ops-rf-after-alloc');
      afterBox.setAttribute('data-rf-after-alloc', 'true');
      afterBox.appendChild(el(doc, 'span', 'ops-rf-after-lbl', 'Ngân sách sau phân bổ'));
      const afterVal = el(doc, 'strong', 'ops-rf-after-val', '0đ');
      afterBox.appendChild(afterVal);
      if (!isMobileSurface) {
        leftCol.appendChild(afterBox);
      }

      if (mode === 'edit' && item && (item.hasHistory || (item.transactions && item.transactions.length > 0))) {
        const histBtn = el(
          doc,
          'button',
          'ops-rf-history-link',
          `Xem lịch sử giao dịch (${item.transactions.length}) · Xóa quỹ sẽ ẩn khỏi danh sách và giữ nguyên bút toán lịch sử`
        );
        histBtn.type = 'button';
        histBtn.setAttribute('data-action', 'open-reserve-fund-history');
        histBtn.addEventListener('click', () => openReserveFundDetailModal(item));
        leftCol.appendChild(histBtn);
      }

      // Right Column: "Xem trước phân bổ 2027" + 12-month grid (6x2 Desktop / 4x3 Mobile)
      rightCol.appendChild(el(doc, 'div', 'ops-rf-preview-title', `Xem trước phân bổ ${yr}`));
      const pvGrid = el(doc, 'div', 'ops-rf-preview-grid');
      pvGrid.setAttribute('data-rf-preview-grid', '12');
      const cellRefs = [];
      for (let m = 1; m <= 12; m += 1) {
        const cell = el(doc, 'div', 'ops-rf-preview-cell');
        cell.setAttribute('data-rf-preview-month', String(m));
        const mTop = el(doc, 'div', 'ops-rf-preview-m', `T${m}`);
        const mVal = el(doc, 'div', 'ops-rf-preview-v', '0');
        cell.append(mTop, mVal);
        pvGrid.appendChild(cell);
        cellRefs.push({ month: m, cell, mTop, mVal });
      }
      rightCol.appendChild(pvGrid);

      const errBox = el(doc, 'div', 'ops-rf-drawer-err', ed.error || '');
      errBox.setAttribute('data-rf-editor-error', 'true');
      errBox.hidden = !ed.error;

      const footerRow = el(doc, 'div', 'ops-rf-preview-footer');
      const totalLine = el(doc, 'div', 'ops-rf-total-line');
      totalLine.setAttribute('data-rf-preview-total', 'true');
      const totalLbl = el(doc, 'span', '', 'Tổng phân bổ:');
      const totalVal = el(doc, 'span', 'ops-rf-total-val', '0đ');
      totalLine.append(totalLbl, totalVal);

      const actBtns = el(doc, 'div', 'ops-rf-drawer-actions');
      if (mode === 'edit' && item && item.code) {
        const deleteBtn = el(doc, 'button', 'ops-rf-btn-delete', 'Xóa quỹ');
        deleteBtn.type = 'button';
        deleteBtn.disabled = ed.saving;
        deleteBtn.setAttribute('data-action', 'delete-reserve-fund');
        deleteBtn.setAttribute('data-fund-code', item.code);
        deleteBtn.addEventListener('click', async () => {
          if (ed.saving) return;
          const hasTxHistory = Boolean(item.hasHistory || (Array.isArray(item.transactions) && item.transactions.length > 0));
          const confirmMsg = hasTxHistory
            ? `Bạn có chắc muốn xóa quỹ "${item.label}" (${item.code})? Quỹ đã có lịch sử giao dịch nên hệ thống sẽ ẩn khỏi danh sách hoạt động và GIỮ NGUYÊN toàn bộ dữ liệu/bút toán lịch sử.`
            : `Bạn có chắc muốn xóa quỹ "${item.label}" (${item.code})? Quỹ sẽ bị xóa khỏi danh sách và không tự tạo lại.`;
          const confirmFn = doc?.defaultView?.confirm || globalThis?.confirm;
          if (typeof confirmFn === 'function' && !confirmFn(confirmMsg)) {
            return;
          }
          if (!ctx.client || typeof ctx.client.deleteReserveFund2027 !== 'function') {
            ed.error = 'Chưa kết nối API xóa quỹ dự phòng (deleteReserveFund2027).';
            errBox.textContent = ed.error;
            errBox.hidden = false;
            return;
          }
          ed.saving = true;
          ed.error = '';
          deleteBtn.disabled = true;
          cancelBtn.disabled = true;
          saveBtn.disabled = true;
          deleteBtn.textContent = 'Đang xóa...';
          try {
            await ctx.client.deleteReserveFund2027({ code: item.code, year: yr });
            if (destroyed) return;
            const remainingItems = (reportsReadOnlyState.reserveFunds.items || []).filter((x) => x.code !== item.code);
            reportsReadOnlyState.reserveFunds = {
              ...reportsReadOnlyState.reserveFunds,
              items: remainingItems,
              totals: recomputeReserveFundTotalsLocal(remainingItems)
            };
            closeReserveEditor();
            await loadReportsReadOnlyData();
            if (destroyed) return;
            toast(
              hasTxHistory
                ? `Đã ẩn quỹ "${item.label}" và giữ nguyên toàn bộ lịch sử giao dịch.`
                : `Đã xóa quỹ "${item.label}" thành công.`,
              'success'
            );
            paint();
          } catch (err) {
            if (destroyed) return;
            ed.saving = false;
            ed.error = err?.message || 'Không thể xóa quỹ dự phòng.';
            errBox.textContent = ed.error;
            errBox.hidden = false;
            deleteBtn.disabled = false;
            cancelBtn.disabled = false;
            saveBtn.disabled = false;
            deleteBtn.textContent = 'Xóa quỹ';
          }
        });
        actBtns.appendChild(deleteBtn);
      }

      const cancelBtn = el(doc, 'button', 'ops-rf-btn-cancel', 'Hủy');
      cancelBtn.type = 'button';
      cancelBtn.disabled = ed.saving;
      cancelBtn.setAttribute('data-action', 'cancel-reserve-inline-editor');
      cancelBtn.addEventListener('click', () => {
        closeReserveEditor();
        paint();
      });

      const saveBtn = el(
        doc,
        'button',
        'ops-rf-btn-save',
        ed.saving ? 'Đang lưu...' : 'Lưu phân bổ'
      );
      saveBtn.type = 'button';
      saveBtn.disabled = ed.saving;
      saveBtn.setAttribute('data-action', 'save-reserve-inline-editor');

      actBtns.append(cancelBtn, saveBtn);
      footerRow.append(totalLine, actBtns);
      rightCol.append(errBox, footerRow);

      grid.append(leftCol, rightCol);
      drawer.appendChild(grid);

      const refreshPreviewDom = () => {
        unsavedBadge.hidden = !isEditorDirty();
        const parsedB = parseReserveBudgetInput(draft.annualBudgetText);
        const fM = Math.floor(Number(draft.fromMonth) || 1);
        const tM = Math.floor(Number(draft.toMonth) || 12);
        const pv = computeReserveFundPreview12Months({
          annualBudget: parsedB.ok && !parsedB.isEmpty ? parsedB.value : 0,
          fromMonth: fM,
          toMonth: tM,
          lockedMonths,
          existingMonthlyPlan: existingPlan
        });

        if (!parsedB.ok) {
          errBox.textContent = parsedB.message;
          errBox.hidden = false;
        } else if (!pv.ok) {
          errBox.textContent = pv.message;
          errBox.hidden = false;
        } else if (!ed.error) {
          errBox.hidden = true;
        }

        const monthCount = pv.ok ? pv.activeMonthCount : 0;
        splitLeft.textContent = monthCount > 0 ? `Chia đều ${monthCount} tháng` : 'Kỳ phân bổ không hợp lệ';
        splitRight.textContent = `${formatReserveCommaVnd(pv.perMonthAmount || 0)} / tháng`;
        afterVal.textContent = formatReserveCommaVnd(pv.totalAllocated || 0);
        totalVal.textContent = formatReserveCommaVnd(pv.totalAllocated || 0);

        for (const ref of cellRefs) {
          const val = pv.monthlyPlan[ref.month - 1] || 0;
          const isLocked = lockedMonths.includes(ref.month);
          const isOutside = !isLocked && (ref.month < fM || ref.month > tM);
          ref.cell.className = `ops-rf-preview-cell${isLocked ? ' is-locked' : (isOutside ? ' is-outside' : '')}`;
          ref.mTop.textContent = isLocked ? `T${ref.month} (Khóa)` : `T${ref.month}`;
          ref.mVal.textContent = formatReserveCommaNumber(val);
        }
      };

      nameInp.addEventListener('input', () => {
        draft.label = nameInp.value;
        ed.error = '';
        refreshPreviewDom();
      });

      budgetInp.addEventListener('input', () => {
        draft.annualBudgetText = budgetInp.value;
        ed.error = '';
        refreshPreviewDom();
      });
      budgetInp.addEventListener('blur', () => {
        const parsedB = parseReserveBudgetInput(budgetInp.value);
        if (parsedB.ok && !parsedB.isEmpty && parsedB.value > 0) {
          const formatted = formatReserveCommaNumber(parsedB.value);
          budgetInp.value = formatted;
          draft.annualBudgetText = formatted;
          refreshPreviewDom();
        }
      });

      fromSel.addEventListener('change', () => {
        draft.fromMonth = Number(fromSel.value) || 1;
        ed.error = '';
        refreshPreviewDom();
      });

      toSel.addEventListener('change', () => {
        draft.toMonth = Number(toSel.value) || 12;
        ed.error = '';
        refreshPreviewDom();
      });

      saveBtn.addEventListener('click', async () => {
        if (ed.saving) return;
        const cleanLabel = String(draft.label || '').trim();
        if (!cleanLabel) {
          ed.error = 'Vui lòng nhập Tên quỹ dự phòng.';
          errBox.textContent = ed.error;
          errBox.hidden = false;
          return;
        }
        const parsedB = parseReserveBudgetInput(draft.annualBudgetText);
        if (!parsedB.ok) {
          ed.error = parsedB.message;
          errBox.textContent = ed.error;
          errBox.hidden = false;
          return;
        }
        const annualVal = parsedB.isEmpty ? null : parsedB.value;
        const fM = Math.floor(Number(draft.fromMonth) || 1);
        const tM = Math.floor(Number(draft.toMonth) || 12);
        const pv = computeReserveFundPreview12Months({
          annualBudget: annualVal,
          fromMonth: fM,
          toMonth: tM,
          lockedMonths,
          existingMonthlyPlan: existingPlan
        });
        if (!pv.ok) {
          ed.error = pv.message;
          errBox.textContent = ed.error;
          errBox.hidden = false;
          return;
        }

        ed.saving = true;
        ed.error = '';
        saveBtn.disabled = true;
        cancelBtn.disabled = true;
        saveBtn.textContent = 'Đang lưu...';

        try {
          let res = null;
          if (mode === 'create') {
            if (!ctx.client || typeof ctx.client.createReserveFund2027 !== 'function') {
              throw new Error('Chưa kết nối API tạo quỹ dự phòng (createReserveFund2027).');
            }
            res = await ctx.client.createReserveFund2027({
              year: yr,
              label: cleanLabel,
              annualBudget: annualVal,
              fromMonth: fM,
              toMonth: tM
            });
          } else {
            if (!ctx.client || typeof ctx.client.saveReserveFund2027 !== 'function') {
              throw new Error('Chưa kết nối API lưu phân bổ quỹ (saveReserveFund2027).');
            }
            res = await ctx.client.saveReserveFund2027({
              year: yr,
              code: item.code,
              label: cleanLabel,
              annualBudget: annualVal,
              fromMonth: fM,
              toMonth: tM,
              expectedLockVersion: item.lockVersion
            });
          }
          if (destroyed) return;
          const savedFund = res?.fund || {
            code: res?.code || item?.code || `DP-${Date.now()}`,
            label: cleanLabel,
            annualBudget: annualVal,
            budgetConfigured: Boolean(annualVal && annualVal > 0),
            fromMonth: fM,
            toMonth: tM,
            monthlyPlan: pv.monthlyPlan,
            lockedMonths,
            lockVersion: Number(res?.lockVersion) || ((item?.lockVersion || 1) + 1)
          };
          applySavedFundLocally(savedFund, mode === 'create');
          closeReserveEditor();
          await loadReportsReadOnlyData({ preserveUpdatedFund: savedFund });
          if (destroyed) return;
          toast(
            mode === 'create'
              ? `Đã tạo quỹ dự phòng "${cleanLabel}" thành công.`
              : `Đã lưu phân bổ quỹ "${cleanLabel}" thành công.`,
            'success'
          );
          paint();
        } catch (err) {
          if (destroyed) return;
          ed.saving = false;
          ed.error = err?.message || 'Không thể lưu phân bổ quỹ dự phòng.';
          errBox.textContent = ed.error;
          errBox.hidden = false;
          saveBtn.disabled = false;
          cancelBtn.disabled = false;
          saveBtn.textContent = 'Lưu phân bổ';
        }
      });

      refreshPreviewDom();
      return drawer;
    };

    const paint = () => {
      if (destroyed) return;
      subHost.innerHTML = '';
      const wrap = el(doc, 'div', 'ops-form-stack');
      wrap.setAttribute('data-reports-readonly', 'true');

      const canEditReserveFunds = canEditReserveFundsUi(actor, reportsReadOnlyState.serverCanEdit);
      const roleSubtitle = isFounder
        ? 'Founder'
        : (accountingSubrole === 'accountant_general'
          ? 'Kế toán tổng hợp'
          : (canEditReserveFunds ? 'Kế toán tổng hợp' : 'Chỉ xem'));

      // 1. Quỹ dự phòng — Approved IMG_18 (Desktop) & IMG_19 (Mobile) + backward-compatible M02 attributes
      const dpSection = el(doc, 'section', 'ops-rf-wrap');
      dpSection.setAttribute('data-reserve-funds-panel', 'true');
      dpSection.setAttribute('data-reserve-design', 'm02-03-04');
      dpSection.setAttribute('data-reserve-design-v35', 'img18-img19');
      dpSection.setAttribute('data-can-edit-reserve-funds', String(canEditReserveFunds));

      // Header row: "Quỹ dự phòng" + role subtitle on left | [Báo cáo tổng hợp | Quỹ dự phòng] switch + [Month | Xuất Excel | + Tạo quỹ] on right
      const rfHead = el(doc, 'div', 'ops-rf-header');
      const rfTitleRow = el(doc, 'div', 'ops-rf-title-row');
      rfTitleRow.append(
        el(doc, 'h2', 'ops-rf-title', 'Quỹ dự phòng'),
        el(doc, 'p', 'ops-rf-sub', roleSubtitle)
      );

      const rfRightControls = el(doc, 'div', 'ops-rf-sec-right ops-rf-head-controls');
      const rfViewSwitch = el(doc, 'div', 'ops-ur-view-switch');
      rfViewSwitch.setAttribute('data-report-view-switch', 'true');
      const goUnifiedBtn = el(doc, 'button', 'ops-ur-view-btn', 'Báo cáo tổng hợp');
      goUnifiedBtn.type = 'button';
      goUnifiedBtn.setAttribute('data-report-view-tab', 'unified');
      goUnifiedBtn.addEventListener('click', () => openSection('reports', { subTab: 'unified_summary' }));
      const stayReserveBtn = el(doc, 'button', 'ops-ur-view-btn is-active', 'Quỹ dự phòng');
      stayReserveBtn.type = 'button';
      stayReserveBtn.setAttribute('data-report-view-tab', 'reserve_funds');
      const goSupplierNightsBtn = el(doc, 'button', 'ops-ur-view-btn', 'Sản lượng NCC');
      goSupplierNightsBtn.type = 'button';
      goSupplierNightsBtn.setAttribute('data-report-view-tab', 'supplier_nights');
      goSupplierNightsBtn.addEventListener('click', () => openSection('reports', { subTab: 'supplier_nights' }));
      rfViewSwitch.append(goUnifiedBtn, stayReserveBtn, goSupplierNightsBtn);
      rfRightControls.appendChild(rfViewSwitch);

      const rfControlsBar = el(doc, 'div', `ops-rf-mobile-controls${canEditReserveFunds ? '' : ' is-readonly'}`);
      rfControlsBar.setAttribute('data-reserve-header-controls', 'true');

      const pickerWrap = el(doc, 'div', 'ops-rf-picker-wrap');
      const pickerBtn = el(doc, 'button', 'ops-rf-picker-btn');
      pickerBtn.type = 'button';
      pickerBtn.setAttribute('data-reserve-month-picker', 'true');
      pickerBtn.setAttribute('aria-haspopup', 'listbox');
      pickerBtn.setAttribute('aria-expanded', reportsReadOnlyState.monthMenuOpen ? 'true' : 'false');
      pickerBtn.append(
        el(doc, 'span', '', `Tháng ${reportsReadOnlyState.reserveMonth}/${reportsReadOnlyState.reserveYear}`),
        el(doc, 'span', '', '\u25BE')
      );
      pickerBtn.addEventListener('click', () => {
        reportsReadOnlyState.monthMenuOpen = !reportsReadOnlyState.monthMenuOpen;
        paint();
      });
      pickerWrap.appendChild(pickerBtn);

      if (reportsReadOnlyState.monthMenuOpen) {
        const menu = el(doc, 'div', 'ops-rf-picker-menu');
        menu.setAttribute('role', 'listbox');
        menu.setAttribute('data-reserve-month-menu', 'true');
        for (let m = 1; m <= 12; m += 1) {
          const isCur = m === reportsReadOnlyState.reserveMonth;
          const optBtn = el(
            doc,
            'button',
            `ops-rf-picker-opt${isCur ? ' is-active' : ''}`,
            `Tháng ${m}/${reportsReadOnlyState.reserveYear}`
          );
          optBtn.type = 'button';
          optBtn.setAttribute('role', 'option');
          optBtn.setAttribute('aria-selected', String(isCur));
          optBtn.setAttribute('data-reserve-month-opt', String(m));
          optBtn.addEventListener('click', async () => {
            reportsReadOnlyState.reserveMonth = m;
            reportsReadOnlyState.monthMenuOpen = false;
            await loadReportsReadOnlyData();
            paint();
          });
          menu.appendChild(optBtn);
        }
        pickerWrap.appendChild(menu);
      }
      rfControlsBar.appendChild(pickerWrap);

      const exportReserveBtn = el(doc, 'button', 'ops-rf-excel-btn', 'Xuất Excel');
      exportReserveBtn.type = 'button';
      exportReserveBtn.setAttribute('data-action', 'export-reserve-funds-xlsx');
      exportReserveBtn.addEventListener('click', () => {
        exportReserveFunds2027Xlsx({
          items: reportsReadOnlyState.reserveFunds.items || [],
          totals: reportsReadOnlyState.reserveFunds.totals || {},
          year: reportsReadOnlyState.reserveYear,
          month: reportsReadOnlyState.reserveMonth,
          download: true
        });
        toast(`Đã xuất Quỹ dự phòng Tháng ${reportsReadOnlyState.reserveMonth}/${reportsReadOnlyState.reserveYear} (.xlsx).`, 'success');
      });
      rfControlsBar.appendChild(exportReserveBtn);

      if (canEditReserveFunds) {
        const createBtn = el(doc, 'button', 'ops-rf-create-btn', '+ Tạo quỹ');
        createBtn.type = 'button';
        createBtn.setAttribute('data-action', 'open-create-reserve-fund');
        createBtn.addEventListener('click', openCreateReserveFundInline);
        rfControlsBar.appendChild(createBtn);
      }

      rfRightControls.appendChild(rfControlsBar);
      rfHead.append(rfTitleRow, rfRightControls);
      dpSection.appendChild(rfHead);

      // 4 Summary KPI Cards (4x1 Desktop, 2x2 Mobile — comma-formatted VND matching 07-Quy-du-phong)
      const totals = reportsReadOnlyState.reserveFunds.totals || {};
      const kpiGrid = el(doc, 'div', 'ops-rf-kpi-grid');
      kpiGrid.setAttribute('data-reserve-kpi-grid', '4');
      const kpiSpecs = [
        { key: 'annual', label: 'Ngân sách năm', val: totals.totalAnnualBudget || 0 },
        { key: 'accrued', label: 'Đã trích lũy kế', val: totals.totalAccruedYtd || 0 },
        { key: 'spent', label: 'Thực chi lũy kế', val: totals.totalActualNetSpend || 0 },
        { key: 'remaining', label: 'Còn ngân sách', val: totals.totalRemainingBudget || 0 }
      ];
      for (const k of kpiSpecs) {
        const card = el(doc, 'div', 'ops-rf-kpi-card');
        card.setAttribute('data-reserve-kpi', k.key);
        card.title = formatReserveCommaVnd(k.val);
        card.append(
          el(doc, 'div', 'ops-rf-kpi-lbl', k.label),
          el(doc, 'div', 'ops-rf-kpi-val', formatReserveCommaVnd(k.val))
        );
        kpiGrid.appendChild(card);
      }
      dpSection.appendChild(kpiGrid);

      if ((totals.unbudgetedActualSpendVnd || 0) > 0) {
        const warnBox = el(
          doc,
          'div',
          'ops-alert ops-alert-amber',
          `Cảnh báo: Đã phát sinh ${formatReserveCommaVnd(totals.unbudgetedActualSpendVnd)} thực chi tại quỹ chưa đặt ngân sách.`
        );
        warnBox.setAttribute('data-reserve-unbudgeted-alert', 'true');
        dpSection.appendChild(warnBox);
      }

      const dpItems = reportsReadOnlyState.reserveFunds.items || [];

      // Main Fund List Card
      const mainCard = el(doc, 'div', 'ops-rf-main-card');
      mainCard.setAttribute('data-reserve-list-card', 'true');

      // Section Header: "<N> quỹ dự phòng" | "Lũy kế đến tháng M"
      const secHead = el(doc, 'div', 'ops-rf-sec-head');
      const secTitle = el(doc, 'h3', 'ops-rf-sec-title', `${dpItems.length} quỹ dự phòng`);
      secTitle.setAttribute('data-reserve-fund-count', String(dpItems.length));
      const secRight = el(doc, 'div', 'ops-rf-sec-right');
      secRight.appendChild(el(doc, 'span', 'ops-rf-sec-meta', `Lũy kế đến tháng ${reportsReadOnlyState.reserveMonth}`));
      secHead.append(secTitle, secRight);
      mainCard.appendChild(secHead);

      // Shared responsive inline create drawer when "+ Tạo quỹ" is active
      if (canEditReserveFunds && reserveEditorState.mode === 'create') {
        mainCard.appendChild(buildInlineReserveEditor({ mode: 'create', isMobileSurface: false }));
      }

      // Desktop 5-Column Table (IMG_18: Tên quỹ | Ngân sách năm | Đã trích | Thực chi | Còn ngân sách)
      const desktopWrap = el(doc, 'div', 'ops-rf-desktop-wrap');
      desktopWrap.setAttribute('data-reserve-desktop-table-wrap', 'true');
      const dpTable = el(doc, 'table', 'ops-rf-table');
      dpTable.setAttribute('data-reserve-funds-table', 'true');
      const dpThead = doc.createElement('thead');
      const dpHr = doc.createElement('tr');
      [
        { label: 'Tên quỹ', right: false },
        { label: 'Ngân sách năm', right: true },
        { label: 'Đã trích', right: true },
        { label: 'Thực chi', right: true },
        { label: 'Còn ngân sách', right: true }
      ].forEach((h) => {
        dpHr.appendChild(el(doc, 'th', h.right ? 'is-right' : '', h.label));
      });
      dpThead.appendChild(dpHr);
      dpTable.appendChild(dpThead);

      const dpTbody = doc.createElement('tbody');
      for (const item of dpItems) {
        const isExpandedDesktop = canEditReserveFunds
          && reserveEditorState.mode === 'edit'
          && reserveEditorState.code === item.code
          && reserveEditorState.surface === 'desktop';

        const tr = doc.createElement('tr');
        tr.setAttribute('data-dp-code', item.code);
        tr.setAttribute('data-reserve-fund-row', item.code);
        if (isExpandedDesktop) tr.classList.add('is-expanded');

        // Col 1: Fund Name button (+ chevron + Trích tháng subtitle when configured)
        const tdName = doc.createElement('td');
        const nameBtn = el(doc, 'button', 'ops-rf-name-btn');
        nameBtn.type = 'button';
        nameBtn.setAttribute('data-action', 'open-reserve-fund-detail');
        nameBtn.setAttribute('data-fund-code', item.code);
        const nameLine = el(doc, 'span', 'ops-rf-name-line');
        nameLine.appendChild(el(doc, 'span', 'ops-rf-name-txt', item.label));
        if (canEditReserveFunds) {
          nameLine.appendChild(el(doc, 'span', `ops-rf-chevron${isExpandedDesktop ? ' is-open' : ''}`, '\u25BE'));
        }
        nameBtn.appendChild(nameLine);
        if (item.budgetConfigured && item.monthlyAccrual !== null) {
          nameBtn.appendChild(el(doc, 'span', 'ops-rf-monthly-sub', `Trích tháng: ${formatReserveCommaVnd(item.monthlyAccrual)}`));
        }
        nameBtn.addEventListener('click', () => {
          if (canEditReserveFunds) {
            openEditReserveFundInline(item, 'desktop');
          } else {
            openReserveFundDetailModal(item);
          }
        });
        tdName.appendChild(nameBtn);

        // Col 2: Ngân sách năm
        const tdBudget = el(
          doc,
          'td',
          `is-right ${item.budgetConfigured ? 'ops-rf-val-bold' : 'ops-rf-val-muted'}`,
          item.budgetConfigured ? formatReserveCommaVnd(item.annualBudget) : 'Chưa đặt ngân sách'
        );

        // Col 3: Đã trích
        const tdAccrued = el(
          doc,
          'td',
          `is-right ${item.budgetConfigured ? 'ops-rf-val-bold' : 'ops-rf-val-muted'}`,
          item.budgetConfigured ? formatReserveCommaVnd(item.accruedYtd) : '\u2014'
        );

        // Col 4: Thực chi
        const tdSpent = el(
          doc,
          'td',
          `is-right ${item.hasUnbudgetedSpendAlert ? 'ops-rf-val-warn' : 'ops-rf-val-bold'}`,
          formatReserveCommaVnd(item.actualNetSpend || 0)
        );
        if (item.hasUnbudgetedSpendAlert) {
          tdSpent.appendChild(el(doc, 'div', 'ops-rf-monthly-sub', 'Cảnh báo: chưa đặt ngân sách'));
        }

        // Col 5: Còn ngân sách
        const tdRemain = el(
          doc,
          'td',
          `is-right ${item.budgetConfigured ? 'ops-rf-val-green' : 'ops-rf-val-muted'}`,
          item.budgetConfigured ? formatReserveCommaVnd(item.remainingBudget) : '\u2014'
        );

        tr.append(tdName, tdBudget, tdAccrued, tdSpent, tdRemain);
        dpTbody.appendChild(tr);

        if (isExpandedDesktop) {
          const editTr = el(doc, 'tr', 'ops-rf-inline-tr');
          editTr.setAttribute('data-reserve-inline-row', item.code);
          const editTd = doc.createElement('td');
          editTd.colSpan = 5;
          editTd.appendChild(buildInlineReserveEditor({ mode: 'edit', item, isMobileSurface: false }));
          editTr.appendChild(editTd);
          dpTbody.appendChild(editTr);
        }
      }
      dpTable.appendChild(dpTbody);
      desktopWrap.appendChild(dpTable);
      mainCard.appendChild(desktopWrap);

      // Mobile Accordion List (IMG_19: 2x2 metrics when budgeted, inline edit card directly under tapped fund row)
      const mobileList = el(doc, 'div', 'ops-rf-mobile-list');
      mobileList.setAttribute('data-reserve-mobile-list', 'true');
      for (const item of dpItems) {
        const isExpandedMobile = canEditReserveFunds
          && reserveEditorState.mode === 'edit'
          && reserveEditorState.code === item.code
          && reserveEditorState.surface === 'mobile';

        const mRow = el(doc, 'div', `ops-rf-m-row${isExpandedMobile ? ' is-expanded' : ''}`);
        mRow.setAttribute('data-reserve-mobile-item', item.code);

        const mHeadBar = el(doc, 'div', 'ops-rf-m-headbar');
        const mNameBtn = el(doc, 'button', 'ops-rf-name-btn');
        mNameBtn.type = 'button';
        mNameBtn.setAttribute('data-action', 'open-reserve-fund-detail-mobile');
        mNameBtn.setAttribute('data-fund-code', item.code);
        mNameBtn.appendChild(el(doc, 'span', 'ops-rf-name-txt', item.label));
        mNameBtn.addEventListener('click', () => {
          if (canEditReserveFunds) {
            openEditReserveFundInline(item, 'mobile');
          } else {
            openReserveFundDetailModal(item);
          }
        });

        const mChevBtn = el(doc, 'span', 'ops-rf-m-chevron', isExpandedMobile ? '\u25BE' : '\u203A');
        mHeadBar.append(mNameBtn, mChevBtn);
        mRow.appendChild(mHeadBar);

        if (isExpandedMobile) {
          const mEditWrap = el(doc, 'div', 'ops-rf-m-body');
          mEditWrap.appendChild(buildInlineReserveEditor({ mode: 'edit', item, isMobileSurface: true }));
          mRow.appendChild(mEditWrap);
        } else if (item.budgetConfigured) {
          const mBody = el(doc, 'div', 'ops-rf-m-body');
          const g4 = el(doc, 'div', 'ops-rf-m-grid4');
          g4.setAttribute('data-reserve-mobile-grid', '4col');
          [
            { lbl: 'Ngân sách', val: formatReserveCommaNumber(item.annualBudget), green: false },
            { lbl: 'Đã trích', val: formatReserveCommaNumber(item.accruedYtd), green: false },
            { lbl: 'Thực chi', val: formatReserveCommaNumber(item.actualNetSpend || 0), green: false },
            { lbl: 'Còn lại', val: formatReserveCommaNumber(item.remainingBudget), green: true }
          ].forEach((cell) => {
            const c = el(doc, 'div', 'ops-rf-m-cell');
            c.append(
              el(doc, 'span', 'ops-rf-m-cell-lbl', cell.lbl),
              el(doc, 'span', `ops-rf-m-cell-val${cell.green ? ' is-green' : ''}`, cell.val)
            );
            g4.appendChild(c);
          });
          mBody.appendChild(g4);
          mRow.appendChild(mBody);
        } else if (item.hasUnbudgetedSpendAlert) {
          const mBody = el(doc, 'div', 'ops-rf-m-body');
          mBody.setAttribute('data-reserve-mobile-unbudgeted', 'true');
          mBody.appendChild(el(
            doc,
            'div',
            'ops-rf-m-warn-line',
            `Cảnh báo: Đã chi thực tế ${formatReserveCommaVnd(item.actualNetSpend)} dù chưa đặt ngân sách`
          ));
          mRow.appendChild(mBody);
        } else {
          const mBody = el(doc, 'div', 'ops-rf-m-body');
          mBody.setAttribute('data-reserve-mobile-unbudgeted', 'true');
          const uFoot = el(doc, 'div', 'ops-rf-m-unbudgeted-foot');
          uFoot.append(
            el(doc, 'span', 'ops-rf-val-muted', 'Chưa đặt ngân sách'),
            el(doc, 'strong', 'ops-rf-val-bold', `Thực chi ${formatReserveCommaVnd(item.actualNetSpend || 0)}`)
          );
          mBody.appendChild(uFoot);
          mRow.appendChild(mBody);
        }
        mobileList.appendChild(mRow);
      }
      mainCard.appendChild(mobileList);
      dpSection.appendChild(mainCard);

      // M16 3-Layer Reserve Fund Accounting & Variance Note (0% double-counting)
      const rfVarianceYtd = (totals.totalAccruedYtd || 0) - (totals.totalActualNetSpend || 0);
      const rf3LayerBox = el(doc, 'div', 'ops-rf-3layer-note');
      rf3LayerBox.setAttribute('data-reserve-3layer-note', 'true');
      rf3LayerBox.append(
        el(
          doc,
          'strong',
          '',
          `Liên kết Báo cáo & Quyết toán cuối năm (0% trừ kép): Trích dự phòng (kế hoạch) = ${formatReserveCommaVnd(totals.totalAccruedYtd || 0)} (Dự kiến) · Thực chi quỹ (đối soát) = ${formatReserveCommaVnd(totals.totalActualNetSpend || 0)} (Thực tế & Dòng tiền) · Chênh lệch trích \u2013 chi = ${formatReserveCommaVnd(rfVarianceYtd, { showPlus: true })}`
        ),
        el(
          doc,
          'span',
          '',
          'Quỹ chưa đặt ngân sách hiển thị "Chưa đặt ngân sách" (không ép về 0). Báo cáo Thực tế & Dòng tiền chỉ ghi nhận Thực chi quỹ có sao kê đối soát đúng 1 lần, bảo toàn nền thưởng 1% theo VII. Lỗ/Lãi công ty Thực tế.'
        )
      );
      dpSection.appendChild(rf3LayerBox);

      dpSection.appendChild(el(
        doc,
        'p',
        'ops-rf-footnote',
        'Đơn vị VND \u00b7 Chạm tên quỹ để xem / chỉnh sửa'
      ));

      wrap.appendChild(dpSection);

      subHost.appendChild(wrap);
    };

    subHost.innerHTML = '<div class="ops-loading-box">Đang tải Quỹ dự phòng...</div>';
    await loadReportsReadOnlyData();
    paint();
  }

  // --------------------------------------------------------------------------
  // Zone 4 Default: 1 màn Báo cáo tổng hợp duy nhất (B01..B08 Desktop & Mobile)
  // --------------------------------------------------------------------------
  const UNIFIED_OFFICE_OPTS = [
    { key: 'ALL', label: 'Toàn công ty', shortLabel: 'Toàn công ty' },
    { key: 'VPPT', label: 'VP Phú Thọ', shortLabel: 'VPPT' },
    { key: 'VPDN', label: 'VP Đà Nẵng', shortLabel: 'VPĐN' },
    { key: 'VPHN', label: 'VP Hà Nội', shortLabel: 'VPHN' },
    { key: 'HQ', label: 'Trụ sở', shortLabel: 'Trụ sở' }
  ];

  const MOBILE_UNIFIED_GROUP_LABELS = Object.freeze({
    GROUP_I_REVENUE: 'I. Thu',
    GROUP_II_COSTS: 'II. Tổng chi phí',
    GROUP_III_BOOKING_PROFIT: 'III. LN booking',
    GROUP_IV_REMAINING_RECEIVABLE: 'IV. Còn phải thu',
    GROUP_V_TOTAL_ORDERS: 'V. Tổng số đơn',
    GROUP_VI_OTHER_COSTS: 'VI. Chi phí khác',
    GROUP_VII_COMPANY_NET_PL: 'VII. Lỗ / Lãi'
  });

  function buildUnifiedPeriodOptions(periodType) {
    const out = [];
    const maxYr = Math.max(2027, vnCurrentYm.year);
    if (periodType === 'year') {
      for (let y = maxYr; y >= 2025; y -= 1) {
        out.push({ key: String(y), label: `Năm ${y}` });
      }
      return out;
    }
    if (periodType === 'quarter') {
      for (let y = maxYr; y >= 2026; y -= 1) {
        for (let q = 4; q >= 1; q -= 1) {
          out.push({ key: `${y}-Q${q}`, label: `Quý ${q}/${y}` });
        }
      }
      return out;
    }
    for (let y = maxYr; y >= 2026; y -= 1) {
      for (let m = 12; m >= 1; m -= 1) {
        out.push({ key: `${y}-${String(m).padStart(2, '0')}`, label: `Tháng ${m}/${y}` });
      }
    }
    return out;
  }

  function formatUnifiedPeriodLabel(periodType, periodKey) {
    const opts = buildUnifiedPeriodOptions(periodType);
    const match = opts.find((o) => o.key === periodKey);
    if (match) return match.label;
    if (periodType === 'year') return `Năm ${periodKey}`;
    const qm = /^(\d{4})-Q([1-4])$/.exec(periodKey);
    if (qm) return `Quý ${qm[2]}/${qm[1]}`;
    const mm = /^(\d{4})-(\d{2})$/.exec(periodKey);
    if (mm) return `Tháng ${Number(mm[2])}/${mm[1]}`;
    return periodKey;
  }

  function buildEmptyUnifiedReportPayload() {
    const label = formatUnifiedPeriodLabel(unifiedReportState.periodType, unifiedReportState.periodKey);
    const nullRow = () => ({ VPPT: null, VPDN: null, VPHN: null, HQ: null, TOTAL: null });
    return {
      ok: true,
      hasData: false,
      emptyPeriodNote: `Chưa có số liệu ${label.toLowerCase()}. Dấu — là chưa có dữ liệu, không phải 0.`,
      periodType: unifiedReportState.periodType,
      periodKey: unifiedReportState.periodKey,
      periodLabel: label,
      office: unifiedReportState.office,
      mode: unifiedReportState.mode,
      columns: [
        { key: 'VPPT', label: 'VP Phú Thọ' },
        { key: 'VPDN', label: 'VP Đà Nẵng' },
        { key: 'VPHN', label: 'VP Hà Nội' },
        { key: 'HQ', label: 'Trụ sở' },
        { key: 'TOTAL', label: 'Tổng cộng', isTotal: true }
      ],
      groups: [
        { id: 'GROUP_I_REVENUE', roman: 'I', order: 1, label: 'I. Thu', unit: 'VND', actual: nullRow(), projected: nullRow(), subRows: [{ key: 'office_income', label: 'Thu văn phòng', actual: nullRow(), projected: nullRow() }] },
        { id: 'GROUP_II_COSTS', roman: 'II', order: 2, label: 'II. Chi phí', unit: 'VND', actual: nullRow(), projected: nullRow(), subRows: [{ key: 'paid', label: 'Đã chi', actual: nullRow(), projected: nullRow() }, { key: 'remaining_payable', label: 'Còn phải chi', actual: nullRow(), projected: nullRow() }] },
        { id: 'GROUP_III_BOOKING_PROFIT', roman: 'III', order: 3, label: 'III. Lợi nhuận booking', unit: 'VND', actual: nullRow(), projected: nullRow(), subRows: [{ key: 'prior_period_booking_profit', label: 'Lợi nhuận booking kỳ trước', actual: nullRow(), projected: nullRow() }, { key: 'profit_after_cost_before_other', label: 'Lợi nhuận sau chi phí (trước chi phí khác)', actual: nullRow(), projected: nullRow() }] },
        { id: 'GROUP_IV_REMAINING_RECEIVABLE', roman: 'IV', order: 4, label: 'IV. Còn phải thu', unit: 'VND', actual: nullRow(), projected: nullRow(), subRows: [] },
        { id: 'GROUP_V_TOTAL_ORDERS', roman: 'V', order: 5, label: 'V. Tổng số đơn trong kỳ', unit: 'COUNT', actual: nullRow(), projected: nullRow(), subRows: [] },
        { id: 'GROUP_VI_OTHER_COSTS', roman: 'VI', order: 6, label: 'VI. Chi phí khác', unit: 'VND', actual: nullRow(), projected: nullRow(), subRows: [] },
        { id: 'GROUP_VII_COMPANY_NET_PL', roman: 'VII', order: 7, label: 'VII. Lỗ / Lãi công ty', unit: 'VND', actual: nullRow(), projected: nullRow(), subRows: [] }
      ],
      kpi: {
        actual: { receivedVnd: null, paidVnd: null, remainingReceivableVnd: null, companyNetProfitLossVnd: null },
        projected: { receivableProjectedVnd: null, costProjectedVnd: null, remainingReceivableVnd: null, companyNetProfitLossVnd: null }
      },
      drilldownByGroup: {},
      cashflowByAccount: { accounts: [], total: { inVnd: 0, outVnd: 0, netVnd: 0, count: 0 }, officeIncomeVnd: 0, transactions: [] },
      dataChecks: { missingNetCount: 0, missingPriceCount: 0, unallocatedBankTxCount: 0, carryoverOrdersCount: 0, warnings: [] }
    };
  }

  async function loadUnifiedSummaryData() {
    unifiedReportState.loading = true;
    unifiedReportState.error = '';
    const query = {
      periodType: unifiedReportState.periodType,
      periodKey: unifiedReportState.periodKey,
      office: unifiedReportState.office,
      mode: unifiedReportState.mode
    };
    try {
      let res = null;
      if (ctx.client && typeof ctx.client.getUnifiedSummaryReport === 'function') {
        res = await ctx.client.getUnifiedSummaryReport(query);
      } else if (ctx.client && typeof ctx.client._request === 'function') {
        res = await ctx.client._request('/api/ops-reports', {
          method: 'POST',
          body: { action: 'unified_summary_report', ...query }
        });
      }
      if (destroyed) return;
      if (res && Array.isArray(res.groups) && res.groups.length > 0) {
        unifiedReportState.data = res;
      } else {
        unifiedReportState.data = buildEmptyUnifiedReportPayload();
      }
    } catch (err) {
      if (destroyed) return;
      unifiedReportState.error = err?.message || 'Chưa tải được Báo cáo tổng hợp';
      if (!unifiedReportState.data) {
        unifiedReportState.data = buildEmptyUnifiedReportPayload();
      }
    } finally {
      unifiedReportState.loading = false;
    }
  }

  function openUnifiedCashflowModal(report) {
    closeModal();
    const backdrop = el(doc, 'div', 'ops-modal-backdrop');
    backdrop.setAttribute('data-unified-cashflow-modal', 'true');
    activeModalBackdrop = backdrop;

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(doc, 'h3', 'ops-modal-title', `Dòng tiền thực thu / chi · ${report.periodLabel || report.periodKey}`));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const body = el(doc, 'div', 'ops-form-stack');
    body.appendChild(el(
      doc,
      'p',
      'ops-help',
      'Tổng hợp các khoản thực thu / thực chi đã đối soát sao kê tách riêng theo 4 nguồn tài khoản (không trộn chi phí nội bộ hay chuyển quỹ CQ).'
    ));

    const cf = report.cashflowByAccount || {};
    const accounts = Array.isArray(cf.accounts) ? cf.accounts : [];
    const tblWrap = el(doc, 'div', 'ops-table-wrap');
    const tbl = el(doc, 'table', 'ops-table');
    tbl.setAttribute('data-unified-cashflow-table', 'true');
    const thead = doc.createElement('thead');
    const hr = doc.createElement('tr');
    ['Nguồn tài khoản', 'Thực thu (VND)', 'Thực chi (VND)', 'Chênh lệch ròng', 'Số GD'].forEach((h) => hr.appendChild(el(doc, 'th', '', h)));
    thead.appendChild(hr);
    tbl.appendChild(thead);

    const tbody = doc.createElement('tbody');
    for (const acc of accounts) {
      const tr = doc.createElement('tr');
      tr.setAttribute('data-cashflow-account', acc.key);
      tr.append(
        el(doc, 'td', '', acc.label || acc.key),
        el(doc, 'td', 'is-num', formatReserveCommaVnd(acc.inVnd || 0)),
        el(doc, 'td', 'is-num', formatReserveCommaVnd(acc.outVnd || 0)),
        el(doc, 'td', 'is-num', formatReserveCommaVnd(acc.netVnd || 0)),
        el(doc, 'td', 'is-num', String(acc.count || 0))
      );
      tbody.appendChild(tr);
    }
    const tot = cf.total || { inVnd: 0, outVnd: 0, netVnd: 0, count: 0 };
    const totTr = doc.createElement('tr');
    totTr.style.fontWeight = '800';
    totTr.append(
      el(doc, 'td', '', 'Tổng dòng tiền thực'),
      el(doc, 'td', 'is-num', formatReserveCommaVnd(tot.inVnd || 0)),
      el(doc, 'td', 'is-num', formatReserveCommaVnd(tot.outVnd || 0)),
      el(doc, 'td', 'is-num', formatReserveCommaVnd(tot.netVnd || 0)),
      el(doc, 'td', 'is-num', String(tot.count || 0))
    );
    tbody.appendChild(totTr);
    tbl.appendChild(tbody);
    tblWrap.appendChild(tbl);
    body.appendChild(tblWrap);

    if (Number(cf.officeIncomeVnd || 0) > 0) {
      body.appendChild(el(
        doc,
        'div',
        'ops-alert ops-alert-blue',
        `Trong đó Thu văn phòng (OFFICE_INCOME, tách biệt thu booking): ${formatReserveCommaVnd(cf.officeIncomeVnd)}.`
      ));
    }

    const rfCf = extractReserveFundReportLinkUi(report);
    if (rfCf.hasReserveSection) {
      const rfCfNote = el(
        doc,
        'div',
        'ops-alert ops-alert-blue',
        `Quỹ dự phòng trong Dòng tiền: Thực chi quỹ (đối soát sao kê) = ${formatReserveCommaVnd(rfCf.actualReserveNetVnd)} đã được tính đúng 1 lần trong Dòng tiền (0% trừ kép). Trích dự phòng (kế hoạch ${formatReserveCommaVnd(rfCf.plannedReserveVnd)}) không phải dòng tiền ngân hàng.`
      );
      rfCfNote.setAttribute('data-cashflow-reserve-note', 'true');
      body.appendChild(rfCfNote);
    }

    const actions = el(doc, 'div', 'ops-fin-modal-actions');
    const closeBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Đóng');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', closeModal);
    actions.appendChild(closeBtn);
    body.appendChild(actions);

    backdrop.addEventListener('click', (ev) => { if (ev.target === backdrop) closeModal(); });
    modal.append(head, body);
    backdrop.appendChild(modal);
    rootModalHost.appendChild(backdrop);
  }

  function openUnifiedDataChecksModal(report) {
    closeModal();
    const backdrop = el(doc, 'div', 'ops-modal-backdrop');
    backdrop.setAttribute('data-unified-datachecks-modal', 'true');
    activeModalBackdrop = backdrop;

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(doc, 'h3', 'ops-modal-title', `Kiểm tra số liệu · ${report.periodLabel || report.periodKey}`));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const body = el(doc, 'div', 'ops-form-stack');
    const dc = report.dataChecks || {};
    const statsGrid = el(doc, 'div', 'ops-rf-kpi-grid');
    [
      { lbl: 'Đơn thiếu giá NET', val: String(dc.missingNetCount || 0) },
      { lbl: 'Đơn thiếu giá bán', val: String(dc.missingPriceCount || 0) },
      { lbl: 'Sao kê chưa phân bổ', val: String(dc.unallocatedBankTxCount || 0) },
      { lbl: 'Đơn chuyển tiếp kỳ trước', val: String(dc.carryoverOrdersCount || 0) }
    ].forEach((st) => {
      const c = el(doc, 'div', 'ops-rf-kpi-card');
      c.append(el(doc, 'div', 'ops-rf-kpi-lbl', st.lbl), el(doc, 'div', 'ops-rf-kpi-val', st.val));
      statsGrid.appendChild(c);
    });
    body.appendChild(statsGrid);

    const warnings = Array.isArray(dc.warnings) ? dc.warnings : [];
    const invalid2001Count = Math.max(0, Number(dc.invalidCheckOut2001Count || (Array.isArray(dc.invalidCheckOutOrders) ? dc.invalidCheckOutOrders.length : 0)) || 0);
    if (invalid2001Count > 0) {
      const w2001 = el(
        doc,
        'div',
        'ops-alert ops-alert-amber',
        `Cảnh báo trục ngày hoàn thành (M17): Có ${invalid2001Count} đơn chứa ngày check-out giả năm <= 2001 — đã chặn không tính hoàn thành dịch vụ.`
      );
      w2001.setAttribute('data-invalid-checkout-2001-warning', 'true');
      body.appendChild(w2001);
    }
    if (!warnings.length && invalid2001Count === 0) {
      body.appendChild(el(doc, 'div', 'ops-alert ops-alert-blue', 'Chưa phát hiện cảnh báo thiếu NET, thiếu giá bán hoặc sao kê treo trong kỳ này.'));
    } else {
      for (const w of warnings) {
        body.appendChild(el(doc, 'div', w.severity === 'warn' ? 'ops-alert ops-alert-amber' : 'ops-alert ops-alert-blue', w.message));
      }
    }

    const ob = report.openingBalance || {};
    body.appendChild(el(
      doc,
      'p',
      'ops-help',
      ob.confirmed
        ? `Số dư đầu kỳ đã xác nhận bởi ${ob.confirmedBy || 'Lan Anh'} (${ob.confirmedAt || '2027-01-01'}).`
        : 'Số dư đầu kỳ 2027 chờ Lan Anh xác nhận từ chốt sổ 2026 (hệ thống không tự gán hoặc hồi tố).'
    ));

    const actions = el(doc, 'div', 'ops-fin-modal-actions');
    const closeBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Đóng');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', closeModal);
    actions.appendChild(closeBtn);
    body.appendChild(actions);

    backdrop.addEventListener('click', (ev) => { if (ev.target === backdrop) closeModal(); });
    modal.append(head, body);
    backdrop.appendChild(modal);
    rootModalHost.appendChild(backdrop);
  }

  function openUnifiedGroupDrilldownModal(report, group, requestedMode = '') {
    closeModal();
    const initialMode = ['actual', 'projected', 'compare'].includes(String(requestedMode || report?.mode || unifiedReportState.mode || '').toLowerCase())
      ? String(requestedMode || report?.mode || unifiedReportState.mode).toLowerCase()
      : 'actual';
    let modalMode = initialMode;

    const backdrop = el(doc, 'div', 'ops-modal-backdrop');
    backdrop.setAttribute('data-unified-drilldown-modal', group.id);
    backdrop.setAttribute('data-drilldown-mode', modalMode);
    activeModalBackdrop = backdrop;

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(doc, 'h3', 'ops-modal-title', `Chi tiết ${group.label} · ${report.periodLabel || report.periodKey}`));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const body = el(doc, 'div', 'ops-form-stack');

    const renderClickableTitle = (it) => {
      const titleWrap = el(doc, 'div', '');
      const ordCode = String(it.orderCode || '').trim();
      const vNo = String(it.voucherNo || '').trim();
      if (ordCode) {
        const oBtn = el(doc, 'button', 'ops-ur-drill-link', ordCode);
        oBtn.type = 'button';
        oBtn.setAttribute('data-action', 'drilldown-open-order');
        oBtn.setAttribute('data-order-code', ordCode);
        oBtn.addEventListener('click', () => {
          closeModal();
          if (typeof ctx.onOpenOrderDetail === 'function') {
            ctx.onOpenOrderDetail(ordCode);
          } else {
            callHostNavigate('orders', { orderCode: ordCode, openOrderCode: ordCode });
          }
        });
        titleWrap.appendChild(oBtn);
        if (vNo) {
          titleWrap.appendChild(doc.createTextNode(' · '));
        }
      }
      if (vNo) {
        const vBtn = el(doc, 'button', 'ops-ur-drill-link', vNo);
        vBtn.type = 'button';
        vBtn.setAttribute('data-action', 'drilldown-open-voucher');
        vBtn.setAttribute('data-voucher-no', vNo);
        vBtn.addEventListener('click', () => {
          closeModal();
          const vTab = /^PC/i.test(vNo) ? 'PC' : (/^PTC/i.test(vNo) ? 'PTC' : 'PT');
          openSection('reconcile', { subTab: 'reconcile_2027', tab: vTab, voucherNo: vNo });
        });
        titleWrap.appendChild(vBtn);
      }
      if (!ordCode && !vNo) {
        titleWrap.appendChild(el(doc, 'strong', '', it.label || it.categoryLabel || 'Khoản mục'));
      }
      if (it.office) {
        titleWrap.appendChild(doc.createTextNode(` · ${it.office}`));
      }
      return titleWrap;
    };

    const appendDateAxesStrip = (row, it) => {
      const parts = [];
      if (it.bookingDate) parts.push(`Đặt: ${it.bookingDate}`);
      if (it.checkOutDate || it.serviceCompletionDate) parts.push(`Hoàn thành DV: ${it.checkOutDate || it.serviceCompletionDate}`);
      if (it.statementDate || it.cashDate || it.bankTxDate) parts.push(`Sao kê: ${it.statementDate || it.cashDate || it.bankTxDate}`);
      if (it.expensePeriod || it.benefitMonth) parts.push(`Kỳ CP: ${it.expensePeriod || it.benefitMonth}`);
      if (parts.length > 0) {
        const ax = el(doc, 'div', 'ops-ur-drill-axes', parts.join(' · '));
        ax.setAttribute('data-drilldown-date-axes', 'true');
        row.appendChild(ax);
      }
    };

    const renderBodyContent = () => {
      body.innerHTML = '';
      backdrop.setAttribute('data-drilldown-mode', modalMode);

      if (group.id === 'GROUP_II_COSTS') {
        // M07 Drilldown Clarity: strictly separate Thực tế (verified bank-paid debits ONLY) vs Dự kiến (pending PCs & obligations)
        const filtered = filterGroupIICostsDrilldownItems(report, modalMode);

        const modeTabs = el(doc, 'div', 'ops-ur-drill-tabs');
        modeTabs.setAttribute('data-group2-drilldown-tabs', 'true');
        [
          { id: 'actual', label: `Thực tế · Đã chi đối soát (${filtered.actualItems.length})` },
          { id: 'projected', label: `Dự kiến · Tổng nghĩa vụ & PC chờ (${filtered.projectedItems.length})` },
          { id: 'compare', label: 'So sánh cả hai' }
        ].forEach((tab) => {
          const tb = el(doc, 'button', `ops-ur-drill-tab${modalMode === tab.id ? ' is-active' : ''}`, tab.label);
          tb.type = 'button';
          tb.setAttribute('data-drilldown-mode-btn', tab.id);
          tb.addEventListener('click', () => {
            modalMode = tab.id;
            renderBodyContent();
          });
          modeTabs.appendChild(tb);
        });
        body.appendChild(modeTabs);

        const renderActualSection = () => {
          const sec = el(doc, 'div', 'ops-form-stack');
          sec.setAttribute('data-drilldown-section', 'actual');
          sec.appendChild(el(
            doc,
            'div',
            'ops-alert ops-alert-blue',
            `Thực tế (CHỈ phiếu chi đã đối soát sao kê ngân hàng): ${filtered.actualItems.length} khoản · Tổng ${formatReserveCommaVnd(filtered.actualTotalVnd)}. Không trộn PC chờ chuyển hoặc công nợ NCC chưa chi.`
          ));
          if (!filtered.actualItems.length) {
            const emptyActual = el(
              doc,
              'div',
              'ops-help',
              'Chưa có khoản thực chi nào đã đối soát sao kê ngân hàng trong kỳ (các PC chờ chuyển / công nợ NCC chưa chi chỉ hiển thị ở tab Dự kiến).'
            );
            emptyActual.setAttribute('data-drilldown-actual-empty', 'true');
            sec.appendChild(emptyActual);
          } else {
            for (const it of filtered.actualItems.slice(0, 60)) {
              const row = el(doc, 'div', 'ops-inline-panel');
              row.setAttribute('data-drilldown-item-kind', 'verified_actual_debit');
              const headLine = renderClickableTitle(it);
              headLine.appendChild(el(doc, 'strong', '', ` · Thực chi đối soát: ${formatReserveCommaVnd(it.verifiedPaidVnd)}`));
              row.appendChild(headLine);
              if (it.note || it.categoryLabel) {
                row.appendChild(el(doc, 'div', 'ops-help', it.note || it.categoryLabel));
              }
              appendDateAxesStrip(row, it);
              sec.appendChild(row);
            }
          }
          body.appendChild(sec);
        };

        const renderProjectedSection = () => {
          const sec = el(doc, 'div', 'ops-form-stack');
          sec.setAttribute('data-drilldown-section', 'projected');
          sec.appendChild(el(
            doc,
            'div',
            'ops-alert ops-alert-amber',
            `Dự kiến (Tổng nghĩa vụ chi phí, gồm Đã chi + PC chờ chuyển / Còn phải chi NCC): ${filtered.projectedItems.length} khoản · Tổng ${formatReserveCommaVnd(filtered.projectedTotalVnd)}.`
          ));
          if (!filtered.projectedItems.length) {
            sec.appendChild(el(doc, 'div', 'ops-help', 'Chưa có nghĩa vụ chi phí dự kiến trong kỳ đang chọn.'));
          } else {
            for (const it of filtered.projectedItems.slice(0, 60)) {
              const row = el(doc, 'div', 'ops-inline-panel');
              row.setAttribute('data-drilldown-item-kind', it.isPendingOrUnpaid ? 'projected_unpaid_obligation' : 'projected_paid');
              const headLine = renderClickableTitle(it);
              headLine.appendChild(el(
                doc,
                'strong',
                '',
                ` · Dự kiến: ${formatReserveCommaVnd(it.projectedTotalVnd)} (Đã chi: ${formatReserveCommaVnd(it.verifiedPaidVnd)} · Còn phải chi: ${formatReserveCommaVnd(it.remainingPayableVnd)})`
              ));
              row.appendChild(headLine);
              if (it.note || it.categoryLabel) {
                row.appendChild(el(doc, 'div', 'ops-help', it.note || it.categoryLabel));
              }
              appendDateAxesStrip(row, it);
              sec.appendChild(row);
            }
          }
          body.appendChild(sec);
        };

        if (modalMode === 'actual') {
          renderActualSection();
        } else if (modalMode === 'projected') {
          renderProjectedSection();
        } else {
          renderActualSection();
          renderProjectedSection();
        }
      } else {
        const items = Array.isArray(report.drilldownByGroup?.[group.id]) ? report.drilldownByGroup[group.id] : [];
        if (!items.length) {
          body.appendChild(el(doc, 'div', 'ops-help', 'Chưa có phát sinh chi tiết cho nhóm chỉ tiêu này trong kỳ đang chọn.'));
        } else {
          const list = el(doc, 'div', 'ops-form-stack');
          for (const it of items.slice(0, 60)) {
            const row = el(doc, 'div', 'ops-inline-panel');
            const headLine = renderClickableTitle(it);
            const amtVal = it.actualVnd ?? it.actualEligibleProfitVnd ?? it.remainingReceivableVnd ?? it.totalVnd ?? it.amountVnd ?? it.salePriceVnd ?? null;
            const projVal = it.projectedVnd ?? it.projectedProfitVnd ?? null;
            const amtLine = amtVal !== null && amtVal !== undefined ? formatReserveCommaVnd(amtVal) : '\u2014';
            const projLine = (projVal !== null && projVal !== undefined && projVal !== amtVal) ? ` (Dự kiến: ${formatReserveCommaVnd(projVal)})` : '';
            headLine.appendChild(el(doc, 'strong', '', ` · ${amtLine}${projLine}`));
            row.append(
              headLine,
              el(doc, 'div', 'ops-help', it.note || it.categoryLabel || it.guestRepName || it.bookingDate || '')
            );
            appendDateAxesStrip(row, it);
            list.appendChild(row);
          }
          body.appendChild(list);
        }
      }

      const actions = el(doc, 'div', 'ops-fin-modal-actions');
      const closeBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Đóng');
      closeBtn.type = 'button';
      closeBtn.addEventListener('click', closeModal);
      actions.appendChild(closeBtn);
      body.appendChild(actions);
    };

    renderBodyContent();

    backdrop.addEventListener('click', (ev) => { if (ev.target === backdrop) closeModal(); });
    modal.append(head, body);
    backdrop.appendChild(modal);
    rootModalHost.appendChild(backdrop);
  }

  async function renderUnifiedSummaryReportPanel(subHost) {
    ensureReserveFundM02Styles(doc);

    const fmtCell = (val, unit = 'VND', withSuffix = false) => {
      if (val === null || val === undefined) return '\u2014';
      const n = Number(val);
      if (!Number.isFinite(n)) return '\u2014';
      if (unit === 'COUNT') return formatReserveCommaNumber(n);
      return withSuffix ? formatReserveCommaVnd(n) : formatReserveCommaNumber(n);
    };

    const paint = () => {
      if (destroyed) return;
      subHost.innerHTML = '';
      const report = unifiedReportState.data || buildEmptyUnifiedReportPayload();
      const mode = unifiedReportState.mode;
      const office = unifiedReportState.office;
      const hasData = report.hasData === true;
      const groups = Array.isArray(report.groups) ? report.groups : [];
      const activeColKey = office !== 'ALL' && ['VPPT', 'VPDN', 'VPHN', 'HQ'].includes(office) ? office : 'TOTAL';

      const wrap = el(doc, 'div', 'ops-ur-wrap');
      wrap.setAttribute('data-unified-summary-report', 'true');
      wrap.setAttribute('data-reports-readonly', 'true');
      wrap.setAttribute('data-unified-mode', mode);
      wrap.setAttribute('data-unified-has-data', String(hasData));

      const makeActionButtons = (surface) => {
        const cfBtn = el(doc, 'button', 'ops-ur-pill', 'Dòng tiền');
        cfBtn.type = 'button';
        cfBtn.setAttribute('data-action', 'open-unified-cashflow');
        cfBtn.setAttribute('data-surface', surface);
        cfBtn.addEventListener('click', () => openUnifiedCashflowModal(report));

        const dcBtn = el(doc, 'button', 'ops-ur-pill is-crimson', 'Kiểm tra số liệu');
        dcBtn.type = 'button';
        dcBtn.setAttribute('data-action', 'open-unified-datachecks');
        dcBtn.setAttribute('data-surface', surface);
        dcBtn.addEventListener('click', () => openUnifiedDataChecksModal(report));

        const expBtn = el(doc, 'button', 'ops-ur-pill is-primary', 'Xuất Excel');
        expBtn.type = 'button';
        expBtn.setAttribute('data-action', 'export-unified-summary-xlsx');
        expBtn.setAttribute('data-surface', surface);
        expBtn.addEventListener('click', () => {
          exportUnifiedSummaryReportXlsx({ report, mode, office, download: true });
          toast(`Đã xuất Báo cáo tổng hợp (${report.periodLabel || report.periodKey}).`, 'success');
        });
        return [cfBtn, dcBtn, expBtn];
      };

      // 1. Compact Single-Row Header: "Báo cáo tổng hợp" + [Báo cáo tổng hợp | Quỹ dự phòng] + Desktop Actions
      const head = el(doc, 'div', 'ops-ur-head');
      head.setAttribute('data-unified-compact-header', 'true');
      const headLeft = el(doc, 'div', 'ops-ur-head-left');
      headLeft.appendChild(el(doc, 'h2', 'ops-ur-title', 'Báo cáo tổng hợp'));
      const viewSwitch = el(doc, 'div', 'ops-ur-view-switch');
      viewSwitch.setAttribute('data-report-view-switch', 'true');
      const btnUnified = el(doc, 'button', 'ops-ur-view-btn is-active', 'Báo cáo tổng hợp');
      btnUnified.type = 'button';
      btnUnified.setAttribute('data-report-view-tab', 'unified');
      const btnReserve = el(doc, 'button', 'ops-ur-view-btn', 'Quỹ dự phòng');
      btnReserve.type = 'button';
      btnReserve.setAttribute('data-report-view-tab', 'reserve_funds');
      btnReserve.addEventListener('click', () => openSection('reports', { subTab: 'reserve_funds' }));
      const btnSupplierNights = el(doc, 'button', 'ops-ur-view-btn', 'Sản lượng NCC');
      btnSupplierNights.type = 'button';
      btnSupplierNights.setAttribute('data-report-view-tab', 'supplier_nights');
      btnSupplierNights.addEventListener('click', () => openSection('reports', { subTab: 'supplier_nights' }));
      viewSwitch.append(btnUnified, btnReserve, btnSupplierNights);
      headLeft.appendChild(viewSwitch);

      const ctrlRight = el(doc, 'div', 'ops-ur-ctrl-right');
      ctrlRight.append(...makeActionButtons('desktop'));
      head.append(headLeft, ctrlRight);
      wrap.appendChild(head);

      // 2. Single-Row Control Bar (B01/B03/B05/B07 Desktop, clean stacked Mobile 06-Bao-cao-so-sanh-mobile-gon)
      const ctrl = el(doc, 'div', 'ops-ur-controls');
      ctrl.setAttribute('data-unified-report-controls', 'true');
      const ctrlLeft = el(doc, 'div', 'ops-ur-ctrl-left');

      const periodBar = el(doc, 'div', 'ops-ur-period-bar');

      // [Tháng | Quý | Năm]
      const pTypeSeg = el(doc, 'div', 'ops-ur-seg');
      [
        { id: 'month', label: 'Tháng', defaultKey: vnCurrentYm.ym },
        { id: 'quarter', label: 'Quý', defaultKey: currentVnQuarterKey },
        { id: 'year', label: 'Năm', defaultKey: String(vnCurrentYm.year) }
      ].forEach((pt) => {
        const b = el(doc, 'button', `ops-ur-pill${unifiedReportState.periodType === pt.id ? ' is-active' : ''}`, pt.label);
        b.type = 'button';
        b.setAttribute('data-unified-period-type', pt.id);
        b.addEventListener('click', async () => {
          if (unifiedReportState.periodType === pt.id) return;
          unifiedReportState.periodType = pt.id;
          unifiedReportState.periodKey = pt.defaultKey;
          unifiedReportState.openDropdown = '';
          await loadUnifiedSummaryData();
          paint();
        });
        pTypeSeg.appendChild(b);
      });
      periodBar.appendChild(pTypeSeg);

      // Period Picker dropdown button (0 <select>/<input> -> 100% read-only compliance)
      const pPickerWrap = el(doc, 'div', 'ops-ur-picker-wrap');
      const fullPeriodLbl = formatUnifiedPeriodLabel(unifiedReportState.periodType, unifiedReportState.periodKey);
      const compactPeriodMatch = /^(\d{4})-(\d{2})$/.exec(unifiedReportState.periodKey);
      const compactPeriodLbl = unifiedReportState.periodType === 'month' && compactPeriodMatch
        ? `${compactPeriodMatch[2]}/${compactPeriodMatch[1]}`
        : fullPeriodLbl;
      const pPickerBtn = el(doc, 'button', 'ops-ur-pill');
      pPickerBtn.type = 'button';
      pPickerBtn.setAttribute('data-unified-period-picker', 'true');
      pPickerBtn.title = fullPeriodLbl;
      pPickerBtn.append(
        el(doc, 'span', '', compactPeriodLbl),
        el(doc, 'span', '', '\u25BE')
      );
      pPickerBtn.addEventListener('click', () => {
        unifiedReportState.openDropdown = unifiedReportState.openDropdown === 'period' ? '' : 'period';
        paint();
      });
      pPickerWrap.appendChild(pPickerBtn);
      if (unifiedReportState.openDropdown === 'period') {
        const menu = el(doc, 'div', 'ops-ur-menu');
        menu.setAttribute('data-unified-period-menu', 'true');
        for (const opt of buildUnifiedPeriodOptions(unifiedReportState.periodType)) {
          const ob = el(doc, 'button', `ops-ur-menu-opt${unifiedReportState.periodKey === opt.key ? ' is-active' : ''}`, opt.label);
          ob.type = 'button';
          ob.setAttribute('data-unified-period-opt', opt.key);
          ob.addEventListener('click', async () => {
            unifiedReportState.periodKey = opt.key;
            unifiedReportState.openDropdown = '';
            await loadUnifiedSummaryData();
            paint();
          });
          menu.appendChild(ob);
        }
        pPickerWrap.appendChild(menu);
      }
      periodBar.appendChild(pPickerWrap);

      // Office Picker dropdown button
      const oPickerWrap = el(doc, 'div', 'ops-ur-picker-wrap');
      const curOfficeObj = UNIFIED_OFFICE_OPTS.find((o) => o.key === office) || UNIFIED_OFFICE_OPTS[0];
      const oPickerBtn = el(doc, 'button', 'ops-ur-pill');
      oPickerBtn.type = 'button';
      oPickerBtn.setAttribute('data-unified-office-picker', 'true');
      oPickerBtn.title = curOfficeObj.label;
      oPickerBtn.append(
        el(doc, 'span', '', curOfficeObj.shortLabel || curOfficeObj.label),
        el(doc, 'span', '', '\u25BE')
      );
      oPickerBtn.addEventListener('click', () => {
        unifiedReportState.openDropdown = unifiedReportState.openDropdown === 'office' ? '' : 'office';
        paint();
      });
      oPickerWrap.appendChild(oPickerBtn);
      if (unifiedReportState.openDropdown === 'office') {
        const menu = el(doc, 'div', 'ops-ur-menu');
        menu.setAttribute('data-unified-office-menu', 'true');
        for (const opt of UNIFIED_OFFICE_OPTS) {
          const ob = el(doc, 'button', `ops-ur-menu-opt${office === opt.key ? ' is-active' : ''}`, opt.label);
          ob.type = 'button';
          ob.setAttribute('data-unified-office-opt', opt.key);
          ob.addEventListener('click', async () => {
            unifiedReportState.office = opt.key;
            unifiedReportState.openDropdown = '';
            await loadUnifiedSummaryData();
            paint();
          });
          menu.appendChild(ob);
        }
        oPickerWrap.appendChild(menu);
      }
      periodBar.appendChild(oPickerWrap);
      ctrlLeft.appendChild(periodBar);

      // [Dự kiến | Thực tế | So sánh]
      const modeSeg = el(doc, 'div', 'ops-ur-seg ops-ur-mode-seg');
      [
        { id: 'projected', label: 'Dự kiến' },
        { id: 'actual', label: 'Thực tế' },
        { id: 'compare', label: 'So sánh' }
      ].forEach((m) => {
        const b = el(doc, 'button', `ops-ur-pill${mode === m.id ? ' is-active' : ''}`, m.label);
        b.type = 'button';
        b.setAttribute('data-unified-mode-btn', m.id);
        b.addEventListener('click', async () => {
          if (unifiedReportState.mode === m.id) return;
          unifiedReportState.mode = m.id;
          unifiedReportState.openDropdown = '';
          await loadUnifiedSummaryData();
          paint();
        });
        modeSeg.appendChild(b);
      });
      ctrlLeft.appendChild(modeSeg);

      ctrl.append(ctrlLeft);
      wrap.appendChild(ctrl);

      // M17 Period Scope & 4 Independent Date Axes Bar
      const periodScopeLabel = unifiedReportState.periodType === 'year'
        ? 'Kỳ Năm'
        : (unifiedReportState.periodType === 'quarter' ? 'Kỳ Quý' : 'Kỳ Tháng');
      const rangeSuffix = (report.periodRange?.start && report.periodRange?.end)
        ? ` (${report.periodRange.start} \u2013 ${report.periodRange.end})`
        : '';
      const metaStrip = el(doc, 'div', 'ops-ur-meta-strip');
      metaStrip.setAttribute('data-unified-period-scope', unifiedReportState.periodType);
      metaStrip.setAttribute('data-unified-4-date-axes', 'true');
      metaStrip.appendChild(el(doc, 'strong', '', `${periodScopeLabel}: ${report.periodLabel || fullPeriodLbl}${rangeSuffix}`));
      const axesPills = el(doc, 'div', 'ops-ur-axes-pills');
      [
        '1. Ngày đặt / KPI',
        '2. Hoàn thành DV (CO)',
        '3. Sao kê NH',
        '4. Kỳ chi phí'
      ].forEach((axLbl) => {
        axesPills.appendChild(el(doc, 'span', 'ops-ur-axis-pill', axLbl));
      });
      const projNoteInfo = formatUnifiedProjectedNote(report, activeColKey);
      if (mode === 'projected' || mode === 'compare') {
        const projBadge = el(doc, 'span', 'ops-ur-axis-pill', `Dự kiến: ${projNoteInfo.text}`);
        projBadge.setAttribute('data-unified-projected-note', 'true');
        projBadge.setAttribute('data-projected-pending-net-count', String(projNoteInfo.v5Count));
        axesPills.appendChild(projBadge);
      }
      metaStrip.appendChild(axesPills);
      wrap.appendChild(metaStrip);

      // Mục 7 (v6.11.97): Render active report warnings banner right at the top of Báo cáo tổng hợp
      // (highlights Chờ NET & Thiếu dữ liệu lương/BH clearly so missing costs are NEVER silently treated as 0đ)
      const rawWarnings = Array.isArray(report.dataChecks?.warnings)
        ? report.dataChecks.warnings
        : (Array.isArray(report.warnings) ? report.warnings : []);
      const hasMissingPayrollWarning = rawWarnings.some((w) => w && w.code === 'MISSING_PAYROLL_DATA');
      const bannerWarnings = rawWarnings.filter((w) => {
        if (!w || !w.message) return false;
        // Avoid duplicating draft payroll text when MISSING_PAYROLL_DATA already explains it
        if (w.code === 'PAYROLL_DRAFT_PENDING' && hasMissingPayrollWarning) return false;
        return true;
      });
      if (hasData && bannerWarnings.length > 0) {
        const warnBanner = el(doc, 'div', 'ops-ur-warnings-banner');
        warnBanner.setAttribute('data-unified-warnings-banner', 'true');
        warnBanner.setAttribute('role', 'status');
        const wHead = el(doc, 'div', 'ops-ur-warnings-head');
        wHead.appendChild(el(doc, 'span', 'ops-ur-warnings-title', `Lưu ý kiểm tra số liệu (${bannerWarnings.length})`));
        const wLink = el(doc, 'button', 'ops-ur-drill-link', 'Xem Kiểm tra số liệu \u203a');
        wLink.type = 'button';
        wLink.setAttribute('data-action', 'open-unified-datachecks-from-banner');
        wLink.addEventListener('click', () => openUnifiedDataChecksModal(report));
        wHead.appendChild(wLink);
        warnBanner.appendChild(wHead);

        const wList = el(doc, 'ul', 'ops-ur-warnings-list');
        for (const w of bannerWarnings) {
          const sevCls = w.severity === 'info' ? 'is-info' : 'is-warn';
          const li = el(doc, 'li', `ops-ur-warning-item ${sevCls}`, w.message);
          if (w.code) li.setAttribute('data-unified-warning-code', String(w.code));
          wList.appendChild(li);
        }
        warnBanner.appendChild(wList);
        wrap.appendChild(warnBanner);
      }

      // Compute 4 KPI cards values from groups (respecting office filter)
      const gById = new Map(groups.map((g) => [g.id, g]));
      const g1 = gById.get('GROUP_I_REVENUE');
      const g2 = gById.get('GROUP_II_COSTS');
      const g2Paid = (g2?.subRows || []).find((s) => s.key === 'paid');
      const g4 = gById.get('GROUP_IV_REMAINING_RECEIVABLE');
      const g7 = gById.get('GROUP_VII_COMPANY_NET_PL');

      const valActualRecv = g1?.actual?.[activeColKey] ?? null;
      const valProjRecv = g1?.projected?.[activeColKey] ?? null;
      const valActualPaid = g2Paid?.actual?.[activeColKey] ?? g2?.actual?.[activeColKey] ?? null;
      const valProjCost = g2?.projected?.[activeColKey] ?? null;
      const valRemRecv = g4?.[mode === 'projected' ? 'projected' : 'actual']?.[activeColKey] ?? null;
      const valActualPL = g7?.actual?.TOTAL ?? null;
      const valProjPL = g7?.projected?.TOTAL ?? null;

      // 3. Desktop 4 KPI Cards (B01/B03/B05/B07)
      const kpiGrid = el(doc, 'div', 'ops-ur-kpi-grid');
      kpiGrid.setAttribute('data-unified-kpi-grid', '4');
      const kpiDefs = mode === 'projected'
        ? [
            { key: 'proj_recv', lbl: 'Tổng phải thu (dự kiến)', val: valProjRecv, tone: '' },
            { key: 'proj_cost', lbl: 'Chi phí dự kiến', val: valProjCost, tone: '' },
            { key: 'rem_recv', lbl: 'Còn phải thu', val: valRemRecv, tone: '' },
            { key: 'proj_pl', lbl: 'Lỗ / Lãi dự kiến', val: valProjPL, tone: (valProjPL !== null && valProjPL < 0) ? 'is-pink' : 'is-mint' }
          ]
        : (mode === 'compare'
          ? [
              { key: 'proj_recv', lbl: 'Thu dự kiến', val: valProjRecv, tone: '' },
              { key: 'act_recv', lbl: 'Thực thu', val: valActualRecv, tone: '' },
              { key: 'proj_pl', lbl: 'Lỗ / Lãi dự kiến', val: valProjPL, tone: (valProjPL !== null && valProjPL < 0) ? 'is-pink' : 'is-mint' },
              { key: 'act_pl', lbl: 'Lỗ / Lãi thực tế', val: valActualPL, tone: (valActualPL !== null && valActualPL < 0) ? 'is-pink' : 'is-mint' }
            ]
          : [
              { key: 'act_recv', lbl: 'Thực thu', val: valActualRecv, tone: '' },
              { key: 'act_paid', lbl: 'Đã chi', val: valActualPaid, tone: '' },
              { key: 'rem_recv', lbl: 'Còn phải thu', val: valRemRecv, tone: '' },
              { key: 'act_pl', lbl: 'Lỗ / Lãi công ty', val: valActualPL, tone: (valActualPL !== null && valActualPL < 0) ? 'is-pink' : 'is-mint' }
            ]);

      for (const kd of kpiDefs) {
        const card = el(doc, 'div', `ops-ur-kpi-card${kd.tone ? ` ${kd.tone}` : ''}`);
        card.setAttribute('data-unified-kpi', kd.key);
        const vEl = el(
          doc,
          'div',
          `ops-ur-kpi-val${(kd.val !== null && kd.val < 0) ? ' is-neg' : ''}`,
          fmtCell(kd.val, 'VND', true)
        );
        card.append(el(doc, 'div', 'ops-ur-kpi-lbl', kd.lbl), vEl);
        if (kd.key === 'proj_pl') {
          const pSub = el(doc, 'div', 'ops-ur-kpi-lbl', projNoteInfo.text);
          pSub.setAttribute('data-projected-provisional-badge', 'true');
          card.appendChild(pSub);
        }
        kpiGrid.appendChild(card);
      }
      wrap.appendChild(kpiGrid);

      // 4. Mobile Hero Card (06-Bao-cao-so-sanh-mobile-gon / B02/B04/B06/B08)
      const mobileHeroProjPL = g7?.projected?.[activeColKey] ?? valProjPL;
      const mobileHeroActPL = g7?.actual?.[activeColKey] ?? valActualPL;
      const mobileHeroIsNeg = mode === 'projected'
        ? (mobileHeroProjPL !== null && mobileHeroProjPL < 0)
        : (mobileHeroActPL !== null && mobileHeroActPL < 0);
      const mobileHero = el(doc, 'div', `ops-ur-mobile-hero${mobileHeroIsNeg ? ' is-pink' : ''}`);
      mobileHero.setAttribute('data-unified-mobile-hero', 'true');
      if (mode === 'compare') {
        mobileHero.appendChild(el(doc, 'div', 'ops-ur-mobile-hero-title', 'Lỗ / Lãi công ty'));
        const cols2 = el(doc, 'div', 'ops-ur-mobile-hero-cols');
        const cProj = el(doc, 'div', '');
        const cProjSub = el(doc, 'div', 'ops-ur-kpi-lbl', projNoteInfo.text);
        cProjSub.setAttribute('data-projected-provisional-badge', 'true');
        cProj.append(
          el(doc, 'div', 'ops-ur-kpi-lbl', 'Dự kiến'),
          el(doc, 'div', `ops-ur-kpi-val${(mobileHeroProjPL !== null && mobileHeroProjPL < 0) ? ' is-neg' : ''}`, fmtCell(mobileHeroProjPL, 'VND', true)),
          cProjSub
        );
        const cAct = el(doc, 'div', '');
        cAct.append(
          el(doc, 'div', 'ops-ur-kpi-lbl', 'Thực tế'),
          el(doc, 'div', `ops-ur-kpi-val${(mobileHeroActPL !== null && mobileHeroActPL < 0) ? ' is-neg' : ''}`, fmtCell(mobileHeroActPL, 'VND', true))
        );
        cols2.append(cProj, cAct);
        mobileHero.appendChild(cols2);
      } else {
        const heroVal = mode === 'projected' ? mobileHeroProjPL : mobileHeroActPL;
        mobileHero.append(
          el(doc, 'div', 'ops-ur-mobile-hero-title', mode === 'projected' ? 'VII. Lỗ / Lãi dự kiến' : 'VII. Lỗ / Lãi công ty'),
          el(doc, 'div', `ops-ur-kpi-val${(heroVal !== null && heroVal < 0) ? ' is-neg' : ''}`, fmtCell(heroVal, 'VND', true))
        );
        if (mode === 'projected') {
          const heroSub = el(doc, 'div', 'ops-ur-kpi-lbl', projNoteInfo.text);
          heroSub.setAttribute('data-projected-provisional-badge', 'true');
          mobileHero.appendChild(heroSub);
        }
      }
      wrap.appendChild(mobileHero);

      // 5. Desktop 7-Group Table (B01, B03, B05, B07)
      const allCols = [
        { key: 'VPPT', label: 'VP Phú Thọ' },
        { key: 'VPDN', label: 'VP Đà Nẵng' },
        { key: 'VPHN', label: 'VP Hà Nội' },
        { key: 'HQ', label: 'Trụ sở' },
        { key: 'TOTAL', label: 'Tổng cộng', isTotal: true }
      ];
      const visibleCols = office !== 'ALL' && ['VPPT', 'VPDN', 'VPHN', 'HQ'].includes(office)
        ? [...allCols.filter((c) => c.key === office), allCols[4]]
        : allCols;

      const desktopCard = el(doc, 'div', 'ops-ur-desktop-card');
      const tableScroll = el(doc, 'div', 'ops-ur-table-scroll');
      const table = el(doc, 'table', 'ops-ur-table');
      table.setAttribute('data-unified-desktop-table', 'true');

      const thead = doc.createElement('thead');
      if (mode === 'compare') {
        const r1 = doc.createElement('tr');
        const thDesc = el(doc, 'th', '', 'Nội dung');
        thDesc.rowSpan = 2;
        r1.appendChild(thDesc);
        for (const col of visibleCols) {
          const th = el(doc, 'th', '', col.label);
          th.colSpan = 2;
          th.style.textAlign = 'center';
          th.setAttribute('data-report-col', col.key);
          r1.appendChild(th);
        }
        const r2 = el(doc, 'tr', 'ops-ur-subhdr');
        for (const col of visibleCols) {
          const thP = el(doc, 'th', '', 'Dự kiến (Tạm tính)');
          thP.setAttribute('data-compare-subcol', `${col.key}_projected`);
          const thA = el(doc, 'th', '', 'Thực tế');
          thA.setAttribute('data-compare-subcol', `${col.key}_actual`);
          r2.append(thP, thA);
        }
        thead.append(r1, r2);
      } else {
        const r1 = doc.createElement('tr');
        r1.appendChild(el(doc, 'th', '', 'Nội dung'));
        const subLbl = mode === 'projected' ? 'Dự kiến (Tạm tính)' : 'Thực tế';
        for (const col of visibleCols) {
          const th = doc.createElement('th');
          th.setAttribute('data-report-col', col.key);
          th.append(
            el(doc, 'span', '', col.label),
            el(doc, 'span', 'ops-ur-th-sub', subLbl)
          );
          r1.appendChild(th);
        }
        thead.appendChild(r1);
      }
      table.appendChild(thead);

      const tbody = doc.createElement('tbody');
      const appendMetricCells = (tr, actualObj, projObj, unit = 'VND', isBoldActual = false) => {
        for (const col of visibleCols) {
          if (mode === 'compare') {
            const pv = projObj?.[col.key] ?? null;
            const av = actualObj?.[col.key] ?? null;
            const tdP = el(doc, 'td', pv === null ? 'is-muted' : (pv < 0 ? 'is-neg' : ''), fmtCell(pv, unit, false));
            const tdA = el(doc, 'td', av === null ? 'is-muted' : (av < 0 ? 'is-neg' : ''), fmtCell(av, unit, false));
            if (isBoldActual && av !== null) tdA.style.fontWeight = '800';
            tr.append(tdP, tdA);
          } else {
            const src = mode === 'projected' ? projObj : actualObj;
            const v = src?.[col.key] ?? null;
            const td = el(doc, 'td', v === null ? 'is-muted' : (v < 0 ? 'is-neg' : ''), fmtCell(v, unit, false));
            tr.appendChild(td);
          }
        }
      };

      for (const g of groups) {
        const isVii = g.id === 'GROUP_VII_COMPANY_NET_PL';
        const { preRows, postRows } = splitUnifiedGroupRowsForDisplay(g);

        // Item #7 (v6.11.94 + v6.11.97): Render Trích dự phòng & Thực chi quỹ dự phòng STRICTLY BEFORE VII. Lỗ / Lãi công ty,
        // and hide non-mode '—' reserve rows (hide Thực chi quỹ DP in Dự kiến; hide Trích dự phòng in Thực tế).
        const visiblePreRows = preRows.filter((pr) => {
          if (mode === 'projected' && pr.key === 'reserve_fund_actual_spend') return false;
          if (mode === 'actual' && pr.key === 'reserve_fund_accrual') return false;
          return true;
        });
        for (const pr of visiblePreRows) {
          const preTr = el(doc, 'tr', 'is-sub-row is-pre-vii-row');
          preTr.setAttribute('data-unified-subrow', pr.key);
          preTr.setAttribute('data-pre-vii-row', 'true');
          preTr.appendChild(el(doc, 'td', '', pr.label));
          appendMetricCells(preTr, pr.actual, pr.projected, g.unit || 'VND', false);
          tbody.appendChild(preTr);
        }

        const tr = el(doc, 'tr', isVii ? 'is-vii-row' : 'is-group-row');
        tr.setAttribute('data-unified-group-row', g.id);
        tr.setAttribute('data-report-group', g.id);

        const tdLbl = doc.createElement('td');
        if (isVii) {
          tdLbl.textContent = g.label;
        } else {
          const btn = el(doc, 'button', 'ops-ur-group-btn', `${g.label} \u203a`);
          btn.type = 'button';
          btn.setAttribute('data-action', 'open-unified-drilldown');
          btn.setAttribute('data-group-id', g.id);
          btn.addEventListener('click', () => openUnifiedGroupDrilldownModal(report, g, mode));
          tdLbl.appendChild(btn);
        }
        tr.appendChild(tdLbl);
        appendMetricCells(tr, g.actual, g.projected, g.unit || 'VND', true);
        tbody.appendChild(tr);

        for (const sr of postRows) {
          if (mode === 'projected' && sr.key === 'reserve_fund_variance') continue;
          // For I. Thu: show Thu văn phòng sub-row cleanly when > 0 so office income is transparent without cluttering B01 when 0
          if (g.id === 'GROUP_I_REVENUE') {
            if (sr.key !== 'office_income') continue;
            const hasOffInc = (Number(sr.actual?.TOTAL || 0) > 0) || (Number(sr.projected?.TOTAL || 0) > 0);
            if (!hasOffInc) continue;
          }
          const subTr = el(doc, 'tr', 'is-sub-row');
          subTr.setAttribute('data-unified-subrow', sr.key);
          const subLabel = (mode === 'compare' && sr.key === 'profit_after_cost_before_other')
            ? 'LN sau chi phí (chưa chi khác)'
            : sr.label;
          subTr.appendChild(el(doc, 'td', '', subLabel));
          appendMetricCells(subTr, sr.actual, sr.projected, g.unit || 'VND', false);
          tbody.appendChild(subTr);
        }
      }
      table.appendChild(tbody);
      tableScroll.appendChild(table);
      desktopCard.appendChild(tableScroll);
      wrap.appendChild(desktopCard);

      // 6. Mobile 7-Group View (06-Bao-cao-so-sanh-mobile-gon: 3-col table with ALL 7 groups + Đã chi / Còn phải chi sub-rows)
      const mobileCard = el(doc, 'div', 'ops-ur-mobile-card');
      mobileCard.setAttribute('data-unified-mobile-list', 'true');

      const getCostSubRowsForMobile = (costGroup) => {
        const rawSubs = Array.isArray(costGroup?.subRows) ? costGroup.subRows : [];
        const paidRow = rawSubs.find((s) => s.key === 'paid') || {
          key: 'paid',
          label: 'Đã chi',
          actual: { [activeColKey]: null },
          projected: { [activeColKey]: null }
        };
        const remRow = rawSubs.find((s) => s.key === 'remaining_payable') || {
          key: 'remaining_payable',
          label: 'Còn phải chi',
          actual: { [activeColKey]: null },
          projected: { [activeColKey]: null }
        };
        return [
          { ...paidRow, label: 'Đã chi' },
          { ...remRow, label: 'Còn phải chi' }
        ];
      };

      if (mode === 'compare') {
        const mTbl = el(doc, 'table', 'ops-ur-mobile-cmp-table');
        mTbl.setAttribute('data-unified-mobile-compare-table', 'true');
        const mThead = doc.createElement('thead');
        const mHr = doc.createElement('tr');
        ['Chỉ tiêu', 'Dự kiến', 'Thực tế'].forEach((h) => mHr.appendChild(el(doc, 'th', '', h)));
        mThead.appendChild(mHr);
        mTbl.appendChild(mThead);

        const mTbody = doc.createElement('tbody');
        for (const g of groups) {
          const isVii = g.id === 'GROUP_VII_COMPANY_NET_PL';
          const { preRows: mPreRows } = splitUnifiedGroupRowsForDisplay(g);
          if (isVii && mPreRows.length > 0) {
            for (const pr of mPreRows) {
              const pTr = el(doc, 'tr', 'is-m-sub is-pre-vii-row');
              pTr.setAttribute('data-unified-mobile-subrow', pr.key);
              pTr.setAttribute('data-pre-vii-row', 'true');
              const ppv = pr.projected?.[activeColKey] ?? null;
              const pav = pr.actual?.[activeColKey] ?? null;
              pTr.append(
                el(doc, 'td', '', pr.key === 'reserve_fund_accrual' ? 'Trích dự phòng' : 'Thực chi quỹ DP'),
                el(doc, 'td', ppv === null ? 'is-muted' : (ppv < 0 ? 'is-neg' : ''), fmtCell(ppv, 'VND', false)),
                el(doc, 'td', pav === null ? 'is-muted' : (pav < 0 ? 'is-neg' : ''), fmtCell(pav, 'VND', false))
              );
              mTbody.appendChild(pTr);
            }
          }
          const shortLbl = MOBILE_UNIFIED_GROUP_LABELS[g.id] || g.label;
          const unitForGroup = (g.unit === 'COUNT' || g.id === 'GROUP_V_TOTAL_ORDERS') ? 'COUNT' : (g.unit || 'VND');
          const tr = el(doc, 'tr', isVii ? 'is-m-vii' : 'is-m-group');
          tr.setAttribute('data-unified-mobile-group', g.id);

          const tdLbl = doc.createElement('td');
          if (isVii) {
            tdLbl.textContent = shortLbl;
          } else {
            const rBtn = el(doc, 'button', 'ops-ur-mobile-row-btn');
            rBtn.type = 'button';
            rBtn.append(el(doc, 'span', '', shortLbl), el(doc, 'span', 'ops-ur-mobile-chev', '\u203A'));
            rBtn.addEventListener('click', () => openUnifiedGroupDrilldownModal(report, g, mode));
            tdLbl.appendChild(rBtn);
          }

          const pv = g.projected?.[activeColKey] ?? null;
          const av = g.actual?.[activeColKey] ?? null;
          const tdP = el(doc, 'td', pv === null ? 'is-muted' : (pv < 0 ? 'is-neg' : ''), fmtCell(pv, unitForGroup, false));
          const tdA = el(doc, 'td', av === null ? 'is-muted' : (av < 0 ? 'is-neg' : ''), fmtCell(av, unitForGroup, false));
          tr.append(tdLbl, tdP, tdA);
          mTbody.appendChild(tr);

          if (g.id === 'GROUP_II_COSTS') {
            for (const sr of getCostSubRowsForMobile(g)) {
              const sTr = el(doc, 'tr', 'is-m-sub');
              sTr.setAttribute('data-unified-mobile-subrow', sr.key);
              const spv = sr.projected?.[activeColKey] ?? null;
              const sav = sr.actual?.[activeColKey] ?? null;
              sTr.append(
                el(doc, 'td', '', sr.label),
                el(doc, 'td', spv === null ? 'is-muted' : (spv < 0 ? 'is-neg' : ''), fmtCell(spv, 'VND', false)),
                el(doc, 'td', sav === null ? 'is-muted' : (sav < 0 ? 'is-neg' : ''), fmtCell(sav, 'VND', false))
              );
              mTbody.appendChild(sTr);
            }
          }
        }
        mTbl.appendChild(mTbody);
        mobileCard.appendChild(mTbl);
      } else {
        for (const g of groups) {
          const isVii = g.id === 'GROUP_VII_COMPANY_NET_PL';
          const { preRows: mSinglePreRows } = splitUnifiedGroupRowsForDisplay(g);
          const visibleMobSinglePreRows = mSinglePreRows.filter((pr) => {
            if (mode === 'projected' && pr.key === 'reserve_fund_actual_spend') return false;
            if (mode === 'actual' && pr.key === 'reserve_fund_accrual') return false;
            return true;
          });
          if (isVii && visibleMobSinglePreRows.length > 0) {
            for (const pr of visibleMobSinglePreRows) {
              const pSrc = mode === 'projected' ? pr.projected : pr.actual;
              const pv = pSrc?.[activeColKey] ?? null;
              const pRow = el(doc, 'div', 'ops-ur-mobile-row is-m-sub-row is-pre-vii-row');
              pRow.setAttribute('data-unified-mobile-subrow', pr.key);
              pRow.setAttribute('data-pre-vii-row', 'true');
              pRow.append(
                el(doc, 'div', 'ops-ur-mobile-row-lbl', pr.key === 'reserve_fund_accrual' ? 'Trích dự phòng' : 'Thực chi quỹ DP'),
                el(doc, 'div', 'ops-ur-mobile-row-val', fmtCell(pv, 'VND', true))
              );
              mobileCard.appendChild(pRow);
            }
          }
          const shortLbl = MOBILE_UNIFIED_GROUP_LABELS[g.id] || g.label;
          const unitForGroup = (g.unit === 'COUNT' || g.id === 'GROUP_V_TOTAL_ORDERS') ? 'COUNT' : (g.unit || 'VND');
          const src = mode === 'projected' ? g.projected : g.actual;
          const v = src?.[activeColKey] ?? null;

          const mRow = isVii
            ? el(doc, 'div', 'ops-ur-mobile-row is-m-vii-row')
            : el(doc, 'button', 'ops-ur-mobile-row');
          if (!isVii) {
            mRow.type = 'button';
            mRow.addEventListener('click', () => openUnifiedGroupDrilldownModal(report, g, mode));
          }
          mRow.setAttribute('data-unified-mobile-group', g.id);
          const lCol = el(doc, 'div', '');
          lCol.appendChild(el(doc, 'div', 'ops-ur-mobile-row-lbl', shortLbl));
          mRow.append(lCol, el(doc, 'div', `ops-ur-mobile-row-val${(v !== null && v < 0) ? ' is-neg' : ''}`, fmtCell(v, unitForGroup, unitForGroup !== 'COUNT')));
          mobileCard.appendChild(mRow);

          if (g.id === 'GROUP_II_COSTS') {
            for (const sr of getCostSubRowsForMobile(g)) {
              const sSrc = mode === 'projected' ? sr.projected : sr.actual;
              const sv = sSrc?.[activeColKey] ?? null;
              const sRow = el(doc, 'div', 'ops-ur-mobile-row is-m-sub-row');
              sRow.setAttribute('data-unified-mobile-subrow', sr.key);
              sRow.append(
                el(doc, 'div', 'ops-ur-mobile-row-lbl', sr.label),
                el(doc, 'div', 'ops-ur-mobile-row-val', fmtCell(sv, 'VND', true))
              );
              mobileCard.appendChild(sRow);
            }
          }
        }
      }
      wrap.appendChild(mobileCard);

      // v6.11.89: Removed duplicate bottom Quỹ dự phòng card — Reserve Fund already has its dedicated
      // top tab [Quỹ dự phòng] AND Group VII sub-rows inside the 7-group table (0% duplication).

      // M17 Order Counter Reconciliation Block (V3..V10: V6=V3-V4, V7=V3-V4-V5, V8=V9+V10)
      const v3v10 = extractReportV3V10CountersUi(report);
      if (v3v10.present) {
        const vCard = el(doc, 'section', 'ops-ur-v3v10-card');
        vCard.setAttribute('data-unified-v3-v10-summary', 'true');
        vCard.setAttribute('data-v3-v10-identities-hold', String(v3v10.identitiesHold));
        vCard.appendChild(el(
          doc,
          'strong',
          'ops-ur-mobile-hero-title',
          `Đối chiếu chỉ tiêu đơn hàng V3\u2013V10 (${v3v10.identitiesHold ? 'Khớp V6=V3-V4 · V7=V3-V4-V5 · V8=V9+V10' : 'Cần kiểm tra lệch công thức V6/V7/V8'})`
        ));
        const vGrid = el(doc, 'div', 'ops-ur-v3v10-grid');
        [
          { key: 'V3', lbl: 'V3 · Tổng đơn phát sinh', val: v3v10.v3 },
          { key: 'V4', lbl: 'V4 · Đơn hủy', val: v3v10.v4 },
          { key: 'V5', lbl: 'V5 · Đơn chuyển kỳ / chưa HT', val: v3v10.v5 },
          { key: 'V6', lbl: 'V6 = V3 - V4 (Hiệu lực)', val: v3v10.v6 },
          { key: 'V7', lbl: 'V7 = V3 - V4 - V5 (Hoàn thành)', val: v3v10.v7 },
          { key: 'V8', lbl: 'V8 = V9 + V10 (Đối chiếu thu)', val: v3v10.v8 },
          { key: 'V9', lbl: 'V9 · Đã thu đủ 100%', val: v3v10.v9 },
          { key: 'V10', lbl: 'V10 · Còn phải thu', val: v3v10.v10 }
        ].forEach((vc) => {
          const cell = el(doc, 'div', 'ops-ur-v3v10-cell');
          cell.setAttribute('data-v-metric', vc.key);
          cell.append(
            el(doc, 'span', 'ops-ur-v3v10-k', vc.lbl),
            el(doc, 'span', 'ops-ur-v3v10-v', formatReserveCommaNumber(vc.val))
          );
          vGrid.appendChild(cell);
        });
        vCard.appendChild(vGrid);
        wrap.appendChild(vCard);
      }

      wrap.appendChild(el(doc, 'p', 'ops-ur-footnote', `Đơn vị: VND, trừ số đơn · Dự kiến = ${projNoteInfo.text} · Thực tế = Đã chi đã đối soát sao kê`));

      // Mobile Bottom Action Buttons (Dòng tiền | Kiểm tra số liệu | Xuất Excel)
      const mobileActions = el(doc, 'div', 'ops-ur-mobile-actions');
      mobileActions.setAttribute('data-unified-mobile-actions', 'true');
      mobileActions.append(...makeActionButtons('mobile'));
      wrap.appendChild(mobileActions);

      // 7. Footnotes & Empty Period Note (B03/B04)
      if (!hasData) {
        const emptyNote = el(
          doc,
          'p',
          'ops-ur-empty-note',
          report.emptyPeriodNote || `Chưa có số liệu ${(report.periodLabel || report.periodKey).toLowerCase()}. Dấu — là chưa có dữ liệu, không phải 0.`
        );
        emptyNote.setAttribute('data-unified-empty-note', 'true');
        wrap.appendChild(emptyNote);
      }

      subHost.appendChild(wrap);
    };

    subHost.innerHTML = '<div class="ops-loading-box">Đang tải Báo cáo tổng hợp...</div>';
    await loadUnifiedSummaryData();
    paint();
  }

  // --------------------------------------------------------------------------
  // Zone 4 Sub-Tab 3 (Item #9 v6.11.94): Sản lượng NCC (Đêm đã bán vs Đêm thực ở)
  // --------------------------------------------------------------------------
  const supplierNightsState = {
    year: String(vnCurrentYm.year),
    month: '',
    loading: false,
    error: '',
    data: null
  };

  async function loadSupplierRoomNightsData() {
    supplierNightsState.loading = true;
    supplierNightsState.error = '';
    try {
      const payload = {
        year: supplierNightsState.year,
        ...(supplierNightsState.month ? { month: supplierNightsState.month } : {})
      };
      let res = null;
      if (ctx.client && typeof ctx.client.getHotelRoomNightsReport === 'function') {
        res = await ctx.client.getHotelRoomNightsReport(payload);
      } else if (ctx.client && typeof ctx.client._request === 'function') {
        res = await ctx.client._request('/api/ops-reports', {
          method: 'POST',
          body: { action: 'hotel_room_nights', ...payload }
        });
      }
      if (destroyed) return;
      supplierNightsState.data = res && res.ok !== false ? res : { ok: true, rows: [], months: [], totalSoldRoomNights: 0, totalStayedRoomNights: 0 };
    } catch (err) {
      if (destroyed) return;
      supplierNightsState.error = err?.message || 'Không thể tải sản lượng NCC.';
      supplierNightsState.data = { ok: false, rows: [], months: [], totalSoldRoomNights: 0, totalStayedRoomNights: 0 };
    } finally {
      supplierNightsState.loading = false;
    }
  }

  async function renderSupplierRoomNightsPanel(subHost) {
    ensureReserveFundM02Styles(doc);

    const paint = () => {
      if (destroyed) return;
      subHost.innerHTML = '';
      const data = supplierNightsState.data || { rows: [], months: [], totalSoldRoomNights: 0, totalStayedRoomNights: 0 };
      const rows = Array.isArray(data.rows) ? data.rows : [];
      const months = Array.isArray(data.months) ? data.months : [];
      const totalSold = Number(data.totalSoldRoomNights ?? data.totalRoomNights ?? 0) || 0;
      const totalStayed = Number(data.totalStayedRoomNights ?? data.totalActualStayedNights ?? 0) || 0;

      const wrap = el(doc, 'div', 'ops-ur-wrap');
      wrap.setAttribute('data-supplier-nights-panel', 'true');

      const head = el(doc, 'div', 'ops-ur-head');
      const headLeft = el(doc, 'div', 'ops-ur-head-left');
      headLeft.appendChild(el(doc, 'h2', 'ops-ur-title', 'Sản lượng NCC'));
      const viewSwitch = el(doc, 'div', 'ops-ur-view-switch');
      viewSwitch.setAttribute('data-report-view-switch', 'true');
      const bUnified = el(doc, 'button', 'ops-ur-view-btn', 'Báo cáo tổng hợp');
      bUnified.type = 'button';
      bUnified.setAttribute('data-report-view-tab', 'unified');
      bUnified.addEventListener('click', () => openSection('reports', { subTab: 'unified_summary' }));
      const bReserve = el(doc, 'button', 'ops-ur-view-btn', 'Quỹ dự phòng');
      bReserve.type = 'button';
      bReserve.setAttribute('data-report-view-tab', 'reserve_funds');
      bReserve.addEventListener('click', () => openSection('reports', { subTab: 'reserve_funds' }));
      const bSup = el(doc, 'button', 'ops-ur-view-btn is-active', 'Sản lượng NCC');
      bSup.type = 'button';
      bSup.setAttribute('data-report-view-tab', 'supplier_nights');
      viewSwitch.append(bUnified, bReserve, bSup);
      headLeft.appendChild(viewSwitch);
      head.appendChild(headLeft);
      wrap.appendChild(head);

      const ctrl = el(doc, 'div', 'ops-ur-controls');
      const yrSeg = el(doc, 'div', 'ops-ur-seg');
      const curYr = Number(vnCurrentYm.year) || 2027;
      for (const yr of [String(curYr), String(curYr - 1), '']) {
        const lbl = yr ? `Năm ${yr}` : 'Tất cả năm';
        const b = el(doc, 'button', `ops-ur-pill${supplierNightsState.year === yr ? ' is-active' : ''}`, lbl);
        b.type = 'button';
        b.setAttribute('data-supplier-nights-year', yr || 'ALL');
        b.addEventListener('click', async () => {
          supplierNightsState.year = yr;
          supplierNightsState.month = '';
          await loadSupplierRoomNightsData();
          paint();
        });
        yrSeg.appendChild(b);
      }
      ctrl.appendChild(yrSeg);
      wrap.appendChild(ctrl);

      const kpiGrid = el(doc, 'div', 'ops-ur-kpi-grid');
      kpiGrid.setAttribute('data-supplier-nights-kpis', 'true');
      [
        { key: 'sold_nights', lbl: 'Số đêm đã bán (lưu đơn hợp lệ)', val: `${formatReserveCommaNumber(totalSold)} đêm`, tone: 'is-mint' },
        { key: 'stayed_nights', lbl: 'Số đêm thực ở (đã qua lưu trú / CO)', val: `${formatReserveCommaNumber(totalStayed)} đêm`, tone: '' },
        { key: 'supplier_count', lbl: 'Số NCC phát sinh sản lượng', val: `${formatReserveCommaNumber(rows.length)} NCC`, tone: '' }
      ].forEach((k) => {
        const card = el(doc, 'div', `ops-ur-kpi-card${k.tone ? ` ${k.tone}` : ''}`);
        card.setAttribute('data-supplier-nights-kpi', k.key);
        card.append(
          el(doc, 'div', 'ops-ur-kpi-lbl', k.lbl),
          el(doc, 'div', 'ops-ur-kpi-val', k.val)
        );
        kpiGrid.appendChild(card);
      });
      wrap.appendChild(kpiGrid);

      if (supplierNightsState.error) {
        wrap.appendChild(el(doc, 'div', 'ops-alert ops-alert-red', supplierNightsState.error));
      } else if (!rows.length) {
        wrap.appendChild(el(doc, 'div', 'ops-help', 'Chưa có sản lượng đêm phòng hợp lệ trong kỳ đang chọn.'));
      } else {
        const desktopCard = el(doc, 'div', 'ops-ur-desktop-card');
        desktopCard.style.display = 'block';
        const scroll = el(doc, 'div', 'ops-ur-table-scroll');
        const tbl = el(doc, 'table', 'ops-ur-table');
        tbl.setAttribute('data-supplier-nights-table', 'true');
        const thead = doc.createElement('thead');
        const hr = doc.createElement('tr');
        hr.appendChild(el(doc, 'th', '', 'Khách sạn / NCC'));
        for (const ym of months) hr.appendChild(el(doc, 'th', '', ym));
        hr.appendChild(el(doc, 'th', '', 'Số đêm đã bán'));
        hr.appendChild(el(doc, 'th', '', 'Số đêm thực ở'));
        thead.appendChild(hr);
        tbl.appendChild(thead);

        const tbody = doc.createElement('tbody');
        for (const r of rows) {
          const tr = doc.createElement('tr');
          const code = String(r.supplierCode || r.supplierName || '').trim();
          tr.setAttribute('data-supplier-row', code);
          const tdName = doc.createElement('td');
          tdName.append(
            el(doc, 'strong', '', r.supplierName || code),
            code && r.supplierName && code !== r.supplierName ? el(doc, 'div', 'ops-help', code) : doc.createTextNode('')
          );
          tr.appendChild(tdName);
          for (const ym of months) {
            const mv = Number(r.soldByMonth?.[ym] ?? r.byMonth?.[ym] ?? 0) || 0;
            tr.appendChild(el(doc, 'td', mv > 0 ? '' : 'is-muted', mv > 0 ? formatReserveCommaNumber(mv) : '\u2014'));
          }
          const soldVal = Number(r.soldRoomNights ?? r.totalRoomNights ?? 0) || 0;
          const stayedVal = Number(r.stayedRoomNights ?? r.actualStayedNights ?? 0) || 0;
          const tdSold = el(doc, 'td', '', formatReserveCommaNumber(soldVal));
          tdSold.style.fontWeight = '800';
          tdSold.setAttribute('data-supplier-sold-nights', String(soldVal));
          const tdStayed = el(doc, 'td', stayedVal > 0 ? '' : 'is-muted', formatReserveCommaNumber(stayedVal));
          tdStayed.setAttribute('data-supplier-stayed-nights', String(stayedVal));
          tr.append(tdSold, tdStayed);
          tbody.appendChild(tr);
        }
        tbl.appendChild(tbody);
        scroll.appendChild(tbl);
        desktopCard.appendChild(scroll);
        wrap.appendChild(desktopCard);
      }

      wrap.appendChild(el(
        doc,
        'p',
        'ops-ur-footnote',
        'Số đêm đã bán tính ngay khi Sales lưu đơn hợp lệ (không đợi CODE / xác nhận NCC / CO / thanh toán). Nháp không tính · Chờ hủy vẫn giữ · Hủy chính thức mới trừ. Số đêm thực ở tách riêng theo các đêm đã qua ngày lưu trú / CO thực tế.'
      ));

      subHost.appendChild(wrap);
    };

    subHost.innerHTML = '<div class="ops-loading-box">Đang tải Sản lượng NCC...</div>';
    await loadSupplierRoomNightsData();
    paint();
  }

  function getAuthorizedMobileFinanceModules(currentId = '') {
    if (accountingSubrole === 'accountant_tax') {
      if (currentId === 'hub') {
        return [
          { id: 'hub', label: 'Dashboard', params: {} },
          { id: 'orders_nav', label: 'Danh sách đơn', navRoute: 'orders', params: { tab: 'all' } },
          { id: 'reconcile', label: 'Hóa đơn VAT', params: { subTab: 'vat_invoices' } }
        ];
      }
      return [{ id: 'reconcile', label: 'Đối soát', params: { subTab: 'vat_invoices' } }];
    }
    const visibleZones = FINANCE_HUB_4_ZONES.filter((z) => {
      if (accountingSubrole === 'accountant_payment') return z.id === 'reconcile' || z.id === 'debts';
      return true;
    });
    const list = [];
    list.push({ id: 'hub', label: accountingSubrole === 'accountant_payment' ? 'Tổng quan' : 'Tổng quan', params: {} });
    if (allowPaymentHub) {
      list.push({ id: 'payment', label: 'Thanh toán', params: { workflowTab: 'pending_transfer' } });
    }
    if (allowDisbursement) {
      list.push({ id: 'disbursement', label: 'Đề nghị chi', params: {} });
    }
    if (allowClassify) {
      list.push({ id: 'cashflow_classify', label: 'Phân loại chi', params: {} });
    }
    for (const z of visibleZones) {
      list.push({ id: z.id, label: z.label, params: {} });
    }
    return list;
  }

  function openFinanceMobileMenuSheet(currentId) {
    closeModal();
    const modules = getAuthorizedMobileFinanceModules(currentId);
    const backdrop = el(doc, 'div', 'ops-fin-mobile-sheet-backdrop');
    backdrop.setAttribute('data-finance-mobile-menu-modal', 'true');
    activeModalBackdrop = backdrop;

    const sheet = el(doc, 'div', 'ops-fin-mobile-sheet');
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');
    sheet.setAttribute('aria-label', 'Tài chính');

    sheet.appendChild(el(doc, 'div', 'ops-fin-mobile-sheet-handle'));

    const head = el(doc, 'div', 'ops-fin-mobile-sheet-head');
    head.appendChild(el(doc, 'h3', 'ops-fin-mobile-sheet-title', accountingSubrole === 'accountant_tax' ? 'Kế toán thuế' : 'Tài chính'));
    const closeBtn = el(doc, 'button', 'ops-fin-mobile-sheet-close', '\u00d7');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Đóng menu Tài chính');
    closeBtn.setAttribute('data-action', 'close-finance-mobile-menu');
    closeBtn.addEventListener('click', closeModal);
    head.appendChild(closeBtn);
    sheet.appendChild(head);

    const grid = el(doc, 'div', 'ops-fin-mobile-sheet-grid');
    grid.setAttribute('data-finance-mobile-menu-grid', String(modules.length));
    for (const mod of modules) {
      const isAct = mod.id === currentId;
      const card = el(doc, 'button', `ops-fin-mobile-sheet-card${isAct ? ' is-active' : ''}`);
      card.type = 'button';
      card.setAttribute('data-finance-mobile-menu-item', mod.id);
      card.setAttribute('data-active', isAct ? 'true' : 'false');
      const txtWrap = el(doc, 'span', 'ops-fin-mobile-sheet-card-txt');
      txtWrap.appendChild(el(doc, 'span', 'ops-fin-mobile-sheet-card-lbl', mod.label));
      if (isAct) {
        txtWrap.appendChild(el(doc, 'span', 'ops-fin-mobile-sheet-card-sub', 'Đang xem'));
      }
      card.append(txtWrap, el(doc, 'span', 'ops-fin-mobile-sheet-card-chev', '\u203A'));
      card.addEventListener('click', () => {
        closeModal();
        if (mod.navRoute) {
          const navFn = typeof ctx.onNavigate === 'function' ? ctx.onNavigate : ctx.navigate;
          if (typeof navFn === 'function') navFn(mod.navRoute, mod.params || {});
          return;
        }
        if (mod.id !== currentId) {
          openSection(mod.id, mod.params || {});
        }
      });
      grid.appendChild(card);
    }
    sheet.appendChild(grid);

    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeModal();
    });
    backdrop.appendChild(sheet);
    rootModalHost.appendChild(backdrop);
  }

  function buildMobileFinanceShellRow(currentId, currentLabel, extraCls = '') {
    const row = el(doc, 'div', `ops-fin-mobile-shell-row${extraCls ? ` ${extraCls}` : ''}`);
    row.setAttribute('data-finance-mobile-bar', 'true');
    if (currentId !== 'hub' && accountingSubrole !== 'accountant_tax') {
      const backPill = el(doc, 'button', 'ops-fin-mobile-back-pill', '\u2039 Tổng quan');
      backPill.type = 'button';
      backPill.setAttribute('data-action', 'back-to-finance-hub-mobile');
      backPill.setAttribute('data-finance-mobile-back', 'true');
      backPill.addEventListener('click', () => openSection('hub', {}));
      row.appendChild(backPill);
    }

    const trigger = el(doc, 'button', 'ops-fin-mobile-menu-trigger');
    trigger.type = 'button';
    trigger.setAttribute('data-action', 'open-finance-mobile-menu');
    trigger.setAttribute('data-finance-mobile-current', currentId);
    trigger.setAttribute('aria-haspopup', 'dialog');

    const lblSpan = el(doc, 'span', 'ops-fin-mobile-menu-trigger-lbl', currentLabel);
    const rightSpan = el(doc, 'span', 'ops-fin-mobile-menu-trigger-right');
    const isLiveEnv = activeEnv === 'live';
    if (!isLiveEnv) {
      const envBadge = el(
        doc,
        'span',
        'ops-fin-mobile-env-pill is-pilot',
        'PILOT'
      );
      rightSpan.appendChild(envBadge);
    }
    const chevSvg = doc.createElementNS(SVG_NS, 'svg');
    chevSvg.setAttribute('viewBox', '0 0 20 20');
    chevSvg.setAttribute('width', '15');
    chevSvg.setAttribute('height', '15');
    chevSvg.setAttribute('fill', 'none');
    chevSvg.setAttribute('stroke', 'currentColor');
    chevSvg.setAttribute('stroke-width', '2.1');
    chevSvg.setAttribute('stroke-linecap', 'round');
    chevSvg.setAttribute('stroke-linejoin', 'round');
    chevSvg.setAttribute('aria-hidden', 'true');
    const chevPath = doc.createElementNS(SVG_NS, 'path');
    chevPath.setAttribute('d', 'M5 7.5l5 5 5-5');
    chevSvg.appendChild(chevPath);
    rightSpan.appendChild(chevSvg);
    trigger.append(lblSpan, rightSpan);
    trigger.addEventListener('click', () => openFinanceMobileMenuSheet(currentId));
    row.appendChild(trigger);
    return row;
  }

  async function mountSubSection(zoneKey, subTabKey, subParams = {}) {
    const seq = ++renderSeq;
    runChildCleanup();
    root.innerHTML = '';

    const isPaymentZone = zoneKey === 'payment' && allowPaymentHub;
    const isDisbursementZone = zoneKey === 'disbursement' && allowDisbursement;
    const isClassifyZone = zoneKey === 'cashflow_classify' && allowClassify;
    const zoneDef = isPaymentZone
      ? { id: 'payment', label: 'Thanh toán', subTabs: [{ id: 'pending_transfer', label: 'Thanh toán' }] }
      : (isDisbursementZone
        ? { id: 'disbursement', label: 'Đề nghị chi', subTabs: [{ id: 'pending_approval', label: 'Đề nghị chi' }] }
        : (isClassifyZone
          ? {
              id: 'cashflow_classify',
              label: 'Phân loại chi',
              subTabs: [
                { id: 'unclassified', label: 'Danh sách chi' },
                { id: 'cost_allocation', label: 'Phân bổ chi phí' }
              ]
            }
          : (FINANCE_HUB_4_ZONES.find((z) => z.id === zoneKey) || FINANCE_HUB_4_ZONES[0])));
    const effectiveSubTab = subTabKey || zoneDef.subTabs[0].id;
    syncFinanceGuideDomAttrs(zoneDef.id, effectiveSubTab);

    // v6.11.65 Item #12 + v6.11.79 Rev2: Unified 1-Row Top Menu (Desktop >= 1024px) & Mobile Shell (< 1024px)
    ensureReserveFundM02Styles(doc);
    const visibleZones = FINANCE_HUB_4_ZONES.filter((z) => {
      if (accountingSubrole === 'accountant_tax') return z.id === 'reconcile';
      if (accountingSubrole === 'accountant_payment') return z.id === 'reconcile' || z.id === 'debts';
      return true;
    });

    const unifiedBar = el(doc, 'div', 'ops-fin-unified-bar');
    unifiedBar.setAttribute('data-finance-topbar', 'unified-1row');
    unifiedBar.setAttribute('data-finance-sub-header', 'true');
    unifiedBar.setAttribute('data-finance-zone-nav', 'true');

    const barLeft = el(doc, 'div', 'ops-fin-unified-left');
    const pillsWrap = el(doc, 'div', 'ops-fin-unified-pills');

    if (accountingSubrole !== 'accountant_tax') {
      const hubBtn = el(doc, 'button', 'ops-fin-unified-pill', 'Tổng quan');
      hubBtn.type = 'button';
      hubBtn.setAttribute('data-action', 'back-to-finance-hub');
      hubBtn.setAttribute('data-finance-tab', 'hub');
      hubBtn.addEventListener('click', () => openSection('hub', {}));
      pillsWrap.appendChild(hubBtn);
    }
    if (allowPaymentHub) {
      const payTabBtn = el(doc, 'button', `ops-fin-unified-pill${zoneDef.id === 'payment' ? ' is-active' : ''}`, 'Thanh toán');
      payTabBtn.type = 'button';
      payTabBtn.setAttribute('data-finance-payment-tab', 'true');
      payTabBtn.setAttribute('data-finance-tab', 'payment');
      payTabBtn.addEventListener('click', () => openSection('payment', { workflowTab: 'pending_transfer' }));
      pillsWrap.appendChild(payTabBtn);
    }
    if (allowDisbursement) {
      const disbTabBtn = el(doc, 'button', `ops-fin-unified-pill${zoneDef.id === 'disbursement' ? ' is-active' : ''}`, 'Đề nghị chi');
      disbTabBtn.type = 'button';
      disbTabBtn.setAttribute('data-finance-disbursement-tab', 'true');
      disbTabBtn.setAttribute('data-finance-tab', 'disbursement');
      disbTabBtn.addEventListener('click', () => openSection('disbursement', {}));
      pillsWrap.appendChild(disbTabBtn);
    }
    if (allowClassify) {
      const cfTabBtn = el(doc, 'button', `ops-fin-unified-pill${zoneDef.id === 'cashflow_classify' ? ' is-active' : ''}`, 'Phân loại chi');
      cfTabBtn.type = 'button';
      cfTabBtn.setAttribute('data-finance-classify-tab', 'true');
      cfTabBtn.setAttribute('data-finance-tab', 'cashflow_classify');
      cfTabBtn.addEventListener('click', () => openSection('cashflow_classify', {}));
      pillsWrap.appendChild(cfTabBtn);
    }
    for (const z of visibleZones) {
      const zb = el(doc, 'button', `ops-fin-unified-pill${zoneDef.id === z.id ? ' is-active' : ''}`, z.label);
      zb.type = 'button';
      zb.setAttribute('data-zone-nav-btn', z.id);
      zb.addEventListener('click', () => openSection(z.id, {}));
      pillsWrap.appendChild(zb);
    }
    barLeft.appendChild(pillsWrap);

    const unifiedLiveSlot = el(doc, 'span', 'ops-fin-live-pill-slot');
    unifiedLiveSlot.setAttribute('data-ops-live-pill-slot', '1');
    const isLiveEnvSub = activeEnv === 'live';
    const subRightGrp = el(doc, 'div', 'ops-fin-unified-right-grp');
    subRightGrp.appendChild(unifiedLiveSlot);
    if (!isLiveEnvSub) {
      subRightGrp.appendChild(el(doc, 'span', 'ops-ov-env-pill is-pilot', 'PILOT'));
    }
    unifiedBar.append(barLeft, subRightGrp, buildMobileFinanceShellRow(zoneDef.id, zoneDef.label));
    root.appendChild(unifiedBar);
    if (typeof ctx.syncLiveStatusPill === 'function') {
      ctx.syncLiveStatusPill();
    }

    // Compact inline sub-tabs:
    // - Reports & Payroll/Commissions: NO outer sub-tabs (handled cleanly inside each module)
    // - Debts: Single horizontal row on Desktop combining [Công nợ Khách & NCC | Công nợ Giám đốc] + divider + [Phải thu khách | Phải trả NCC]
    // - Phân loại chi: [Danh sách chi | Phân bổ chi phí] + right-aligned "+ Tạo phân bổ" slot on Desktop
    const visibleSubTabs = zoneDef.subTabs.filter((st) => {
      if (zoneDef.id === 'reports' || zoneDef.id === 'payroll_commissions') return false;
      if (st.id === 'director_debt' && !allowDirectorDebt) return false;
      if (accountingSubrole === 'accountant_tax' && st.id !== 'vat_invoices') return false;
      if (accountingSubrole === 'accountant_payment' && st.id === 'vat_invoices') return false;
      return true;
    });

    let debtsSideTabsSlot = null;
    let costAllocCreateSlot = null;

    if (zoneDef.id === 'debts') {
      const debtsTopRow = el(doc, 'div', 'ops-debts-top-row');
      debtsTopRow.setAttribute('data-debts-combined-bar', 'true');
      if (visibleSubTabs.length > 1) {
        const inlineSubBar = el(doc, 'div', 'ops-fin-inline-subtabs ops-debts-primary-tabs');
        inlineSubBar.setAttribute('data-zone-subtabs', zoneDef.id);
        for (const st of visibleSubTabs) {
          const sb = el(doc, 'button', `ops-fin-inline-subbtn${effectiveSubTab === st.id ? ' is-active' : ''}`, st.label);
          sb.type = 'button';
          sb.setAttribute('data-zone-subtab', st.id);
          sb.addEventListener('click', () => {
            activeSubTab = st.id;
            mountSubSection(zoneDef.id, st.id, { ...subParams, subTab: st.id });
          });
          inlineSubBar.appendChild(sb);
        }
        debtsTopRow.appendChild(inlineSubBar);
      }
      if (effectiveSubTab !== 'director_debt') {
        if (visibleSubTabs.length > 1) {
          const vdiv = el(doc, 'span', 'ops-debts-vdiv');
          vdiv.setAttribute('aria-hidden', 'true');
          debtsTopRow.appendChild(vdiv);
        }
        debtsSideTabsSlot = el(doc, 'div', 'ops-debts-side-slot');
        debtsSideTabsSlot.setAttribute('data-debts-side-tabs-slot', 'true');
        debtsTopRow.appendChild(debtsSideTabsSlot);
      }
      root.appendChild(debtsTopRow);
    } else if (zoneDef.id === 'cashflow_classify' && visibleSubTabs.length > 1) {
      const cfSubRow = el(doc, 'div', 'ops-cf-subtabs-row');
      const inlineSubBar = el(doc, 'div', 'ops-fin-inline-subtabs');
      inlineSubBar.setAttribute('data-zone-subtabs', zoneDef.id);
      for (const st of visibleSubTabs) {
        const sb = el(doc, 'button', `ops-fin-inline-subbtn${effectiveSubTab === st.id ? ' is-active' : ''}`, st.label);
        sb.type = 'button';
        sb.setAttribute('data-zone-subtab', st.id);
        sb.addEventListener('click', () => {
          activeSubTab = st.id;
          mountSubSection(zoneDef.id, st.id, { ...subParams, subTab: st.id });
        });
        inlineSubBar.appendChild(sb);
      }
      costAllocCreateSlot = el(doc, 'div', 'ops-cf-create-slot');
      costAllocCreateSlot.setAttribute('data-cost-alloc-create-slot', 'true');
      cfSubRow.append(inlineSubBar, costAllocCreateSlot);
      root.appendChild(cfSubRow);
    } else if (visibleSubTabs.length > 1) {
      const inlineSubBar = el(doc, 'div', 'ops-fin-inline-subtabs');
      inlineSubBar.setAttribute('data-zone-subtabs', zoneDef.id);
      for (const st of visibleSubTabs) {
        const sb = el(doc, 'button', `ops-fin-inline-subbtn${effectiveSubTab === st.id ? ' is-active' : ''}`, st.label);
        sb.type = 'button';
        sb.setAttribute('data-zone-subtab', st.id);
        sb.addEventListener('click', () => {
          activeSubTab = st.id;
          mountSubSection(zoneDef.id, st.id, { ...subParams, subTab: st.id });
        });
        inlineSubBar.appendChild(sb);
      }
      root.appendChild(inlineSubBar);
    }

    const subHost = el(doc, 'div', 'ops-fin-subscreen-host');
    subHost.setAttribute('data-active-zone', zoneDef.id);
    subHost.setAttribute('data-active-subtab', effectiveSubTab);
    subHost.innerHTML = '<div class="ops-loading-box">Đang tải màn hình tài chính...</div>';
    root.appendChild(subHost);

    const childCtx = {
      ...ctx,
      ...(debtsSideTabsSlot ? { debtsSideTabsSlot } : {}),
      openRoleGuide: typeof ctx.openRoleGuide === 'function'
        ? (overrideParams = null) => {
            const ov = overrideParams && typeof overrideParams === 'object' ? overrideParams : null;
            const liveCommTab = zoneDef.id === 'payroll_commissions'
              ? String(subHost.querySelector?.('[data-active-main-tab]')?.getAttribute('data-active-main-tab') || '').trim().toLowerCase()
              : '';
            const mappedSub = liveCommTab === 'payroll'
              ? 'payroll'
              : (liveCommTab === 'kpi'
                ? 'kpi'
                : (liveCommTab === 'commission' ? 'commissions' : effectiveSubTab));
            ctx.openRoleGuide({
              section: zoneDef.id,
              zone: zoneDef.id,
              subTab: mappedSub,
              financeSubTab: mappedSub,
              ...(ov || {})
            });
          }
        : ctx.openRoleGuide,
      onBackToFinanceHub: () => openSection('hub', {}),
      onOpenFinanceSection: (sec, p = {}) => openSection(sec, p)
    };

    try {
      let maybeCleanup = null;
      if (zoneDef.id === 'payment' && allowPaymentHub) {
        const mod = await import('./OpsPaymentHubView.js');
        if (destroyed || seq !== renderSeq) return;
        const payParams = {
          ...subParams,
          workflowTab: subParams?.workflowTab || 'pending_transfer'
        };
        maybeCleanup = await mod.mountOpsPaymentHubView(subHost, childCtx, payParams);
      } else if (zoneDef.id === 'disbursement' && allowDisbursement) {
        maybeCleanup = await mountOpsDisbursementSection(subHost, {
          ...childCtx,
          params: { ...subParams, subTab: effectiveSubTab }
        });
      } else if (zoneDef.id === 'cashflow_classify' && allowClassify) {
        if (effectiveSubTab === 'cost_allocation') {
          await renderCostAllocationPanel(subHost, {
            createBtnSlot: costAllocCreateSlot,
            initialYm: subParams?.ym || ''
          });
        } else {
          maybeCleanup = await mountOpsCashflowClassifySection(subHost, {
            ...childCtx,
            params: { ...subParams, subTab: effectiveSubTab }
          });
        }
      } else if (zoneDef.id === 'reconcile') {
        if (effectiveSubTab === 'vat_invoices') {
          const mod = await import('./OpsInvoiceView.js');
          if (destroyed || seq !== renderSeq) return;
          maybeCleanup = await mod.renderOpsInvoiceView(subHost, childCtx, {
            ...subParams,
            embeddedInReconcile: true
          });
        } else {
          const mod = await import('./OpsReconcileView.js');
          if (destroyed || seq !== renderSeq) return;
          const resolvedTab = resolveReconcileTabFromParams(subParams);
          maybeCleanup = await mod.renderOpsReconcileView(subHost, childCtx, {
            ...subParams,
            ...(resolvedTab ? { tab: resolvedTab, voucherType: subParams.voucherType || resolvedTab } : { tab: '' }),
            mode: 'thuchi'
          });
        }
      } else if (zoneDef.id === 'debts') {
        if (effectiveSubTab === 'director_debt' && allowDirectorDebt) {
          await renderDirectorDebtPanel(subHost);
        } else {
          const mod = await import('./OpsReconcileView.js');
          if (destroyed || seq !== renderSeq) return;
          const debtChildParams = {
            ...subParams,
            mode: 'congno'
          };
          const isCustomerDebtFlow = (
            String(debtChildParams.debtSide || '').trim().toLowerCase() === 'customer'
            || String(debtChildParams.debtType || '').trim().toLowerCase() === 'customer_receivable'
            || String(debtChildParams.debtTab || '').trim().toUpperCase() === 'RECEIVABLE'
            || debtChildParams.onlyRemainingPositive === true
          );
          if (isCustomerDebtFlow) {
            delete debtChildParams.fundAccountGroup;
            delete debtChildParams.accountGroup;
            delete debtChildParams.fundSource;
          }
          maybeCleanup = await mod.renderOpsReconcileView(subHost, childCtx, debtChildParams);
        }
      } else if (zoneDef.id === 'payroll_commissions') {
        const mod = await import('./OpsCommissionView.js');
        if (destroyed || seq !== renderSeq) return;
        const commChildParams = {
          ...subParams,
          ...(effectiveSubTab === 'payroll_multi_period' || effectiveSubTab === 'payroll' ? { mainTab: 'payroll' } : {})
        };
        maybeCleanup = await mod.renderOpsCommissionView(subHost, {
          ...childCtx,
          renderPayrollPanel: (targetHost, pParams = {}) => renderPayrollOnlyPanel(targetHost, {
            ...subParams,
            ...(pParams && typeof pParams === 'object' ? pParams : {})
          })
        }, commChildParams);
      } else if (zoneDef.id === 'reports') {
        if (effectiveSubTab === 'reserve_funds' || effectiveSubTab === 'report_2027_dp') {
          await renderReports2027AndReservePanel(subHost);
        } else if (effectiveSubTab === 'supplier_nights' || effectiveSubTab === 'hotel_room_nights') {
          await renderSupplierRoomNightsPanel(subHost);
        } else {
          await renderUnifiedSummaryReportPanel(subHost);
        }
      }
      if (destroyed || seq !== renderSeq) {
        if (typeof maybeCleanup === 'function') {
          try { maybeCleanup(); } catch (_) {}
        }
        return;
      }
      childCleanup = maybeCleanup;
      if (typeof ctx.syncLiveStatusPill === 'function') {
        ctx.syncLiveStatusPill();
      }
    } catch (err) {
      if (destroyed || seq !== renderSeq) return;
      subHost.innerHTML = '';
      const errBox = el(doc, 'div', 'ops-alert ops-alert-red', `Không thể mở mục ${zoneDef.label}: ${err?.message || 'Lỗi tải dữ liệu'}`);
      subHost.appendChild(errBox);
    }
  }

  function callHostNavigate(route, navParams = {}) {
    const fn = typeof ctx.onNavigate === 'function' ? ctx.onNavigate : ctx.navigate;
    if (typeof fn === 'function') fn(route, navParams);
  }

  async function handleOverviewTaxExportExcel() {
    if (overviewState.exportingTaxExcel) return;
    if (!ctx.client || typeof ctx.client.exportTaxReport4Tabs !== 'function') {
      toast('Chưa sẵn sàng kết nối API Báo cáo thuế 4 tab.', 'warn');
      return;
    }
    overviewState.exportingTaxExcel = true;
    renderHub();
    try {
      const ym = overviewState.periodKey || vnCurrentYm.ym;
      const [yy, mm] = ym.split('-').map(Number);
      const lastDay = (yy && mm) ? new Date(Date.UTC(yy, mm, 0)).getUTCDate() : 31;
      const res = await ctx.client.exportTaxReport4Tabs({
        period: 'this_month',
        ym,
        dateFrom: `${ym}-01`,
        dateTo: `${ym}-${String(lastDay).padStart(2, '0')}`,
        branch: ''
      });
      if (destroyed) return;
      const tabs = res?.tabs && typeof res.tabs === 'object' ? res.tabs : {};
      const orderStatusRows = Array.isArray(tabs.orderStatusRows) ? tabs.orderStatusRows : (Array.isArray(res?.orderStatusRows) ? res.orderStatusRows : []);
      const inputInvoiceRows = Array.isArray(tabs.inputInvoiceRows) ? tabs.inputInvoiceRows : (Array.isArray(res?.inputInvoiceRows) ? res.inputInvoiceRows : []);
      const outputInvoiceRows = Array.isArray(tabs.outputInvoiceRows) ? tabs.outputInvoiceRows : (Array.isArray(res?.outputInvoiceRows) ? res.outputInvoiceRows : []);
      const periodLabel = String(res?.periodLabel || ym).trim();
      const fileName = String(res?.fileName || `BaoCaoThue_TimesTravel_${periodLabel.replace(/[^0-9A-Za-z_-]+/g, '_') || 'ky'}.xlsx`).trim();
      if (typeof OpsXlsxBuilderMod.buildTaxReport4TabsXlsx === 'function') {
        const bytes = OpsXlsxBuilderMod.buildTaxReport4TabsXlsx({
          periodLabel,
          orderStatusRows,
          inputInvoiceRows,
          outputInvoiceRows
        });
        triggerXlsxDownload(bytes, fileName);
      }
      toast(`Đã xuất Báo cáo thuế 4 tab (${orderStatusRows.length} đơn · ${outputInvoiceRows.length} HĐ đầu ra · ${inputInvoiceRows.length} HĐ đầu vào).`, 'success');
    } catch (err) {
      if (!destroyed) toast(err?.message || 'Không thể xuất Báo cáo thuế 4 tab.', 'error');
    } finally {
      overviewState.exportingTaxExcel = false;
      if (!destroyed && activeZone === 'hub') renderHub();
    }
  }

  function renderHub() {
    if (destroyed) return;
    ensureReserveFundM02Styles(doc);
    root.innerHTML = '';

    const isLiveEnv = activeEnv === 'live';
    const envLabel = isLiveEnv ? 'LIVE' : 'PILOT';
    const ovRole = accountingSubrole === 'accountant_tax'
      ? 'accountant_tax'
      : (accountingSubrole === 'accountant_payment'
        ? 'accountant_payment'
        : (accountingSubrole === 'accountant_general' ? 'accountant_general' : 'founder'));

    root.setAttribute('data-finance-overview-role', ovRole);
    root.setAttribute('data-finance-overview-version', 'v61170');
    syncFinanceGuideDomAttrs('hub', '');

    const wrap = el(doc, 'div', 'ops-ov-wrap');
    wrap.setAttribute('data-finance-overview-container', ovRole);

    // Helper: Build Month <select> (data-overview-month)
    const buildMonthSelect = () => {
      const sel = doc.createElement('select');
      sel.className = 'ops-ov-select';
      sel.setAttribute('data-overview-month', 'true');
      sel.setAttribute('aria-label', 'Chọn tháng thống kê');
      for (const opt of OVERVIEW_MONTH_OPTIONS) {
        const o = doc.createElement('option');
        o.value = opt.key;
        o.textContent = opt.label;
        if (overviewState.periodKey === opt.key) o.selected = true;
        sel.appendChild(o);
      }
      sel.value = overviewState.periodKey;
      sel.addEventListener('change', () => {
        overviewState.periodKey = sel.value;
        unifiedReportState.periodType = 'month';
        unifiedReportState.periodKey = sel.value;
        loadOverviewData();
      });
      return sel;
    };

    // Helper: Build Office <select> (data-overview-office, Desktop only)
    const buildOfficeSelect = () => {
      const sel = doc.createElement('select');
      sel.className = 'ops-ov-select ops-ov-desktop-only-ctrl';
      sel.setAttribute('data-overview-office', 'true');
      sel.setAttribute('aria-label', 'Chọn phạm vi đơn vị');
      for (const opt of OVERVIEW_OFFICE_OPTIONS) {
        const o = doc.createElement('option');
        o.value = opt.key;
        o.textContent = opt.label;
        if (overviewState.office === opt.key) o.selected = true;
        sel.appendChild(o);
      }
      sel.value = overviewState.office;
      sel.addEventListener('change', () => {
        overviewState.office = sel.value;
        unifiedReportState.office = sel.value;
        loadOverviewData();
      });
      return sel;
    };

    // Helper: Compact warm-amber "{N} việc cần xử lý ›" pill button (Rev2 — replaces bulky dark black bar!)
    const buildCompactTasksPillBtn = (labelText, extraCls = '') => {
      const btn = el(doc, 'button', `ops-ov-tasks-compact-pill${extraCls ? ` ${extraCls}` : ''}`, `${labelText} \u203a`);
      btn.type = 'button';
      btn.setAttribute('data-finance-hero', 'my-tasks');
      btn.setAttribute('data-action', 'toggle-my-tasks');
      btn.setAttribute('aria-expanded', tasksExpanded ? 'true' : 'false');
      btn.addEventListener('click', () => {
        tasksExpanded = !tasksExpanded;
        renderHub();
      });
      return btn;
    };

    // Helper: Compact circular "?" help trigger calling ctx.openRoleGuide(overrideParams) without losing state
    const buildGuideHelpBtn = (extraCls = '') => {
      const btn = el(doc, 'button', `ops-ov-help-btn${extraCls ? ` ${extraCls}` : ''}`, '?');
      btn.type = 'button';
      btn.setAttribute('data-action', 'open-role-guide');
      btn.setAttribute('data-guide-trigger', 'finance');
      btn.setAttribute('aria-label', 'Hướng dẫn màn Tài chính');
      btn.setAttribute('title', 'Hướng dẫn màn Tài chính');
      btn.addEventListener('click', (ev) => {
        if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
        if (typeof ctx.openRoleGuide === 'function') {
          const currentZone = String(activeZone || 'hub').trim().toLowerCase() || 'hub';
          const currentSub = currentZone === 'hub' ? '' : String(activeSubTab || '').trim().toLowerCase();
          const liveCommTab = currentZone === 'payroll_commissions'
            ? String(root.querySelector?.('[data-active-main-tab]')?.getAttribute('data-active-main-tab') || '').trim().toLowerCase()
            : '';
          const resolvedSubTab = liveCommTab === 'payroll'
            ? 'payroll'
            : (liveCommTab === 'kpi'
              ? 'kpi'
              : (liveCommTab === 'commission' ? 'commissions' : currentSub));
          ctx.openRoleGuide({
            section: currentZone,
            zone: currentZone,
            subTab: resolvedSubTab,
            financeSubTab: resolvedSubTab
          });
        }
      });
      return btn;
    };

    const buildTasksExpandableDrawer = (taskItems = []) => {
      if (!tasksExpanded || !taskItems.length) return null;
      const panel = el(doc, 'section', 'ops-ov-tasks-drawer');
      panel.setAttribute('data-finance-tasks-drawer', 'true');
      const dHead = el(doc, 'div', 'ops-ov-tasks-drawer-head');
      dHead.appendChild(el(doc, 'strong', 'ops-ov-tasks-drawer-title', 'Danh sách việc cần xử lý'));
      const closeBtn = el(doc, 'button', 'ops-ov-detail-link', 'Thu gọn \u2039');
      closeBtn.type = 'button';
      closeBtn.addEventListener('click', () => {
        tasksExpanded = false;
        renderHub();
      });
      dHead.appendChild(closeBtn);
      panel.appendChild(dHead);

      const list = el(doc, 'div', 'ops-ov-tasks-drawer-list');
      for (const item of taskItems) {
        const hasPending = item.count !== null && item.count !== undefined && Number(item.count) > 0;
        const row = el(doc, 'button', `ops-fin-m1-task-row${hasPending ? ' is-has-pending' : ''}`);
        row.type = 'button';
        row.setAttribute('data-hub-task', item.key);
        const leftTxt = el(doc, 'span', 'ops-fin-m1-task-lbl', item.label);
        const rightWrap = el(doc, 'span', 'ops-fin-m1-task-right');
        if (item.meta) {
          rightWrap.appendChild(el(doc, 'span', 'ops-fin-m1-task-meta', item.meta));
        }
        if (item.count !== null && item.count !== undefined) {
          const pill = el(
            doc,
            'span',
            `ops-fin-m1-task-badge${hasPending ? ' is-active' : ''}`,
            String(item.count)
          );
          rightWrap.appendChild(pill);
        }
        const chevSvg = createHubIconSvg(doc, 'chevron');
        chevSvg.setAttribute('class', 'ops-fin-m1-task-chev');
        rightWrap.appendChild(chevSvg);
        row.append(leftTxt, rightWrap);
        row.addEventListener('click', item.onClick);
        list.appendChild(row);
      }
      panel.appendChild(list);
      return panel;
    };

    // Helper: Compact tasks pill + "?" guide button + expandable list for role dashboards (Tax / AGM / KTT)
    const buildTasksPill = ({ countText, taskItems = [] }) => {
      const tasksWrap = el(doc, 'div', 'ops-ov-tasks-wrap is-compact');
      const pillRow = el(doc, 'div', 'ops-ov-tasks-pill-grp');
      pillRow.append(buildCompactTasksPillBtn(countText), buildGuideHelpBtn());
      tasksWrap.appendChild(pillRow);
      const drawer = buildTasksExpandableDrawer(taskItems);
      if (drawer) tasksWrap.appendChild(drawer);
      return tasksWrap;
    };

    const fmtOverviewVnd = (val) => {
      if (val === null || val === undefined || !Number.isFinite(Number(val))) return '\u2014';
      return formatReserveCommaVnd(val);
    };

    const fmtOverviewCount = (val) => {
      if (val === null || val === undefined || !Number.isFinite(Number(val))) return '\u2014';
      return formatReserveCommaNumber(val);
    };

    const openUnifiedFromOverview = (groupId = '') => {
      const report = overviewState.reportData;
      if (groupId && report && Array.isArray(report.groups)) {
        const grp = report.groups.find((g) => g.id === groupId);
        const drillItems = Array.isArray(report.drilldownByGroup?.[groupId]) ? report.drilldownByGroup[groupId] : [];
        if (grp && drillItems.length > 0 && groupId !== 'GROUP_VII_COMPANY_NET_PL') {
          openUnifiedGroupDrilldownModal(report, grp, report.mode || 'compare');
          return;
        }
      }
      unifiedReportState.periodType = 'month';
      unifiedReportState.periodKey = overviewState.periodKey;
      unifiedReportState.office = overviewState.office;
      unifiedReportState.mode = 'compare';
      openSection('reports', {
        subTab: 'unified_summary',
        periodType: 'month',
        periodKey: overviewState.periodKey,
        office: overviewState.office,
        mode: 'compare',
        ...(groupId ? { focusGroupId: groupId } : {})
      });
    };

    // =========================================================================
    // ROLE A: KẾ TOÁN THUẾ (accountant_tax — THUE-desktop.png & THUE-mobile.png)
    // ZERO NET / profit / payment / disbursement / commission / director debt!
    // =========================================================================
    if (ovRole === 'accountant_tax') {
      wrap.setAttribute('data-tax-overview-v70', 'true');
      wrap.appendChild(buildMobileFinanceShellRow('hub', 'Dashboard', 'ops-fin-mobile-hub-bar'));

      const deskBar = el(doc, 'div', 'ops-ov-role-topbar');
      deskBar.setAttribute('data-finance-topbar', 'role-overview');
      const taxLiveSlot = el(doc, 'span', 'ops-fin-live-pill-slot');
      taxLiveSlot.setAttribute('data-ops-live-pill-slot', '1');
      deskBar.append(
        el(doc, 'span', 'ops-ov-role-topbar-title', 'Dashboard'),
        taxLiveSlot
      );
      if (!isLiveEnv) {
        deskBar.appendChild(el(doc, 'span', 'ops-ov-env-pill is-pilot', envLabel));
      }
      wrap.appendChild(deskBar);

      const ts = overviewState.taxStats;
      const taxPendingCnt = ts.pendingVat !== null ? ts.pendingVat : null;

      // Row 1: 3 action buttons + dark VIỆC CỦA TÔI pill
      const row1 = el(doc, 'div', 'ops-ov-row1');
      const acts = el(doc, 'div', 'ops-ov-actions is-3');

      const btnOrders = el(doc, 'button', 'ops-ov-btn is-primary', 'Danh sách đơn');
      btnOrders.type = 'button';
      btnOrders.setAttribute('data-action', 'tax-open-orders');
      btnOrders.addEventListener('click', () => callHostNavigate('orders', { tab: 'all' }));

      const btnVat = el(doc, 'button', 'ops-ov-btn', 'Hóa đơn VAT');
      btnVat.type = 'button';
      btnVat.setAttribute('data-action', 'tax-open-vat');
      btnVat.addEventListener('click', () => openSection('invoices', { initialSubTab: 'requests' }));

      const btnExcel = el(doc, 'button', 'ops-ov-btn', overviewState.exportingTaxExcel ? 'Đang xuất...' : 'Xuất Excel');
      btnExcel.type = 'button';
      btnExcel.disabled = overviewState.exportingTaxExcel;
      btnExcel.setAttribute('data-action', 'tax-export-excel');
      btnExcel.addEventListener('click', () => handleOverviewTaxExportExcel());

      acts.append(btnOrders, btnVat, btnExcel);

      const taxTasks = [
        {
          key: 'tax_company_unreq',
          label: 'Đơn công ty chưa yêu cầu VAT',
          count: ts.companyUnrequested,
          onClick: () => callHostNavigate('orders', { hasVatRequest: 'no', vatFilter: 'not_requested', paymentSources: ['company'] })
        },
        {
          key: 'tax_pending_vat',
          label: 'Yêu cầu VAT chờ tiếp nhận / xử lý',
          count: ts.pendingVat,
          onClick: () => openSection('invoices', { initialSubTab: 'requests', initialBucket: 'all_open' })
        },
        {
          key: 'tax_missing_no',
          label: 'Hóa đơn chưa nhập số',
          count: ts.missingInvoiceNo,
          onClick: () => openSection('invoices', { initialSubTab: 'issued', missingInvoiceNo: true })
        }
      ];
      row1.append(
        acts,
        buildTasksPill({
          countText: taxPendingCnt !== null && taxPendingCnt > 0 ? `${taxPendingCnt} việc cần xử lý` : 'Việc cần xử lý',
          taskItems: taxTasks
        })
      );
      wrap.appendChild(row1);

      // Row 2: KẾ TOÁN THUẾ (4 cards)
      wrap.appendChild(el(doc, 'div', 'ops-ov-sec-kicker', 'KẾ TOÁN THUẾ'));
      const taxGrid = el(doc, 'div', 'ops-ov-zones-grid');
      taxGrid.setAttribute('data-tax-overview-cards', '4');

      const taxCards = [
        {
          key: 'unrequested',
          icon: '=',
          title: 'Chưa yêu cầu',
          sub: 'Đơn cần rà VAT',
          onClick: () => callHostNavigate('orders', { hasVatRequest: 'no', vatFilter: 'not_requested' })
        },
        {
          key: 'unaccepted',
          icon: '+',
          title: 'Chờ tiếp nhận',
          sub: 'Yêu cầu mới',
          onClick: () => openSection('invoices', { initialSubTab: 'requests', initialBucket: 'unaccepted' })
        },
        {
          key: 'returned',
          icon: '%',
          title: 'Chờ bổ sung',
          sub: 'Sales cần bổ sung',
          onClick: () => openSection('invoices', { initialSubTab: 'requests', initialBucket: 'returned' })
        },
        {
          key: 'issued',
          icon: '\u203a',
          title: 'Đã xuất VAT',
          sub: 'Tra cứu số hóa đơn',
          onClick: () => openSection('invoices', { initialSubTab: 'issued' })
        }
      ];
      for (const c of taxCards) {
        const cardWrap = el(doc, 'div', 'ops-ov-zone-wrap');
        const btn = el(doc, 'button', 'ops-ov-zone-card');
        btn.type = 'button';
        btn.setAttribute('data-tax-card', c.key);
        const top = el(doc, 'div', 'ops-ov-zone-top');
        const left = el(doc, 'div', 'ops-ov-zone-head-left');
        left.append(
          el(doc, 'span', 'ops-ov-zone-icon', c.icon),
          el(doc, 'span', 'ops-ov-zone-title', c.title)
        );
        top.append(left, el(doc, 'span', 'ops-ov-zone-chev', '\u203a'));
        const body = el(doc, 'div', 'ops-ov-zone-body');
        body.appendChild(el(doc, 'span', 'ops-ov-zone-sub', c.sub));
        btn.append(top, body);
        btn.addEventListener('click', c.onClick);
        cardWrap.appendChild(btn);
        taxGrid.appendChild(cardWrap);
      }
      wrap.appendChild(taxGrid);

      // Row 3: TÌNH HÌNH HÓA ĐƠN VAT (Tháng hiện tại | Theo kỳ)
      const vatSec = el(doc, 'section', 'ops-ov-report-sec');
      vatSec.setAttribute('data-overview-vat-section', 'true');
      const vatHead = el(doc, 'div', 'ops-ov-report-head');
      vatHead.appendChild(el(doc, 'h2', 'ops-ov-report-heading', 'TÌNH HÌNH HÓA ĐƠN VAT'));
      const vatCtrls = el(doc, 'div', 'ops-ov-report-controls');
      vatCtrls.append(buildMonthSelect(), el(doc, 'span', 'ops-ov-scope-pill', 'Theo kỳ'));
      vatHead.appendChild(vatCtrls);
      vatSec.appendChild(vatHead);
      vatSec.appendChild(el(doc, 'div', 'ops-ov-mobile-scope-caption', 'Theo kỳ'));

      const taxMetricRows = [
        {
          key: 'company_unrequested',
          label: 'Đơn công ty cần rà',
          val: fmtOverviewCount(ts.companyUnrequested),
          onClick: () => callHostNavigate('orders', { hasVatRequest: 'no', vatFilter: 'not_requested', paymentSources: ['company'] })
        },
        {
          key: 'pending_vat',
          label: 'Yêu cầu VAT chưa xử lý',
          val: fmtOverviewCount(ts.pendingVat),
          onClick: () => openSection('invoices', { initialSubTab: 'requests', initialBucket: 'all_open' })
        },
        {
          key: 'missing_invoice_no',
          label: 'Hóa đơn chưa nhập số',
          val: fmtOverviewCount(ts.missingInvoiceNo),
          onClick: () => openSection('invoices', { initialSubTab: 'issued', missingInvoiceNo: true })
        },
        {
          key: 'issued_in_month',
          label: 'Đã xuất trong tháng',
          val: fmtOverviewCount(ts.issuedInMonth),
          onClick: () => openSection('invoices', { initialSubTab: 'issued', ym: overviewState.periodKey })
        }
      ];

      // Desktop 3-col table
      const dCard = el(doc, 'div', 'ops-ov-report-card-desktop');
      const tbl = el(doc, 'table', 'ops-ov-table');
      tbl.setAttribute('data-overview-vat-table', 'desktop');
      const thead = doc.createElement('thead');
      const hr = doc.createElement('tr');
      hr.append(el(doc, 'th', '', 'Chỉ tiêu'), el(doc, 'th', 'is-right', 'Số liệu'), el(doc, 'th', 'is-right', 'Chi tiết'));
      thead.appendChild(hr);
      tbl.appendChild(thead);
      const tbody = doc.createElement('tbody');
      for (const r of taxMetricRows) {
        const tr = doc.createElement('tr');
        tr.setAttribute('data-tax-metric', r.key);
        const tdVal = el(doc, 'td', `is-right is-val${r.val === '\u2014' ? ' is-empty' : ''}`, r.val);
        const tdAct = el(doc, 'td', 'is-right');
        const linkBtn = el(doc, 'button', 'ops-ov-detail-link', 'Xem chi tiết \u203a');
        linkBtn.type = 'button';
        linkBtn.addEventListener('click', r.onClick);
        tdAct.appendChild(linkBtn);
        tr.append(el(doc, 'td', 'is-label', r.label), tdVal, tdAct);
        tbody.appendChild(tr);
      }
      tbl.appendChild(tbody);
      dCard.appendChild(tbl);
      vatSec.appendChild(dCard);

      // Mobile 4-row card
      const mCard = el(doc, 'div', 'ops-ov-report-card-mobile');
      mCard.setAttribute('data-overview-vat-list', 'mobile');
      for (const r of taxMetricRows) {
        const rowBtn = el(doc, 'button', 'ops-ov-m-row');
        rowBtn.type = 'button';
        rowBtn.setAttribute('data-tax-mobile-metric', r.key);
        const right = el(doc, 'span', 'ops-ov-m-right');
        right.append(
          el(doc, 'span', 'ops-ov-m-val is-forest', r.val),
          el(doc, 'span', 'ops-ov-m-chev', '\u203a')
        );
        rowBtn.append(el(doc, 'span', 'ops-ov-m-lbl', r.label), right);
        rowBtn.addEventListener('click', r.onClick);
        mCard.appendChild(rowBtn);
      }
      vatSec.appendChild(mCard);

      wrap.appendChild(vatSec);
      root.appendChild(wrap);
    if (typeof ctx.syncLiveStatusPill === 'function') {
      ctx.syncLiveStatusPill();
    }
      return;
    }

    // =========================================================================
    // ROLE B: KẾ TOÁN THANH TOÁN / AGM (accountant_payment — AGM-desktop/mobile)
    // ZERO VAT / disbursement-approval / profit / commission / director debt!
    // =========================================================================
    if (ovRole === 'accountant_payment') {
      wrap.setAttribute('data-agm-overview-v70', 'true');
      wrap.appendChild(buildMobileFinanceShellRow('hub', 'Thanh toán', 'ops-fin-mobile-hub-bar'));

      const deskBar = el(doc, 'div', 'ops-ov-role-topbar');
      deskBar.setAttribute('data-finance-topbar', 'role-overview');
      const agmLiveSlot = el(doc, 'span', 'ops-fin-live-pill-slot');
      agmLiveSlot.setAttribute('data-ops-live-pill-slot', '1');
      deskBar.append(
        el(doc, 'span', 'ops-ov-role-topbar-title', 'Thanh toán'),
        agmLiveSlot
      );
      if (!isLiveEnv) {
        deskBar.appendChild(el(doc, 'span', 'ops-ov-env-pill is-pilot', envLabel));
      }
      wrap.appendChild(deskBar);

      const agm = overviewState.agmStats;
      const agmPendingCount = agm.pendingTransfer !== null ? agm.pendingTransfer : null;

      // Row 1: 3 action buttons + dark VIỆC CỦA TÔI pill
      const row1 = el(doc, 'div', 'ops-ov-row1');
      const acts = el(doc, 'div', 'ops-ov-actions is-3');

      const btnPending = el(doc, 'button', 'ops-ov-btn is-primary', 'Chờ chuyển');
      btnPending.type = 'button';
      btnPending.setAttribute('data-finance-payment-tab', 'true');
      btnPending.setAttribute('data-action', 'agm-open-pending-transfer');
      btnPending.addEventListener('click', () => openSection('payment', { workflowTab: 'pending_transfer' }));

      const btnDnc = el(doc, 'button', 'ops-ov-btn', 'Đề nghị chi');
      btnDnc.type = 'button';
      btnDnc.setAttribute('data-finance-disbursement-tab', 'true');
      btnDnc.setAttribute('data-action', 'agm-open-disbursement');
      btnDnc.addEventListener('click', () => openSection('disbursement', {}));

      const btnUnc = el(doc, 'button', 'ops-ov-btn', 'Chứng từ');
      btnUnc.type = 'button';
      btnUnc.setAttribute('data-action', 'agm-open-unc');
      btnUnc.addEventListener('click', () => openSection('payment', { workflowTab: 'waiting_statement' }));

      acts.append(btnPending, btnDnc, btnUnc);

      const agmTasks = [
        {
          key: 'agm_pending_transfer',
          label: 'Phiếu chi chờ chuyển',
          count: agm.pendingTransfer,
          onClick: () => openSection('payment', { workflowTab: 'pending_transfer' })
        },
        {
          key: 'agm_unc_sent',
          label: 'Chứng từ đã gửi UNC chờ đối soát',
          count: agm.uncSent,
          onClick: () => openSection('payment', { workflowTab: 'waiting_statement' })
        },
        {
          key: 'agm_payable_schedule',
          label: 'Lịch thanh toán NCC',
          count: summary.overdueDebtCount > 0 ? summary.overdueDebtCount : null,
          onClick: () => openSection('debts', { debtSide: 'supplier', debtTab: 'PAYABLE', debtType: 'supplier_payable' })
        }
      ];
      row1.append(
        acts,
        buildTasksPill({
          countText: agmPendingCount !== null && agmPendingCount > 0 ? `${agmPendingCount} việc cần xử lý` : 'Việc cần xử lý',
          taskItems: agmTasks
        })
      );
      wrap.appendChild(row1);

      if (canActorReceivePaymentDueReminder(actor) && summary.paymentDueReminder24hCount > 0) {
        const rem24Banner = el(doc, 'div', 'ops-alert ops-alert-amber');
        rem24Banner.setAttribute('data-payment-due-reminder-24h', 'true');
        rem24Banner.style.display = 'flex';
        rem24Banner.style.alignItems = 'center';
        rem24Banner.style.justifyContent = 'space-between';
        rem24Banner.style.gap = '8px';
        rem24Banner.appendChild(
          el(doc, 'span', '', `Nhắc hạn thanh toán trước 24h: ${summary.paymentDueReminder24hCount} khoản sắp đến hạn cần thanh toán.`)
        );
        const openPayBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Mở Công nợ NCC');
        openPayBtn.type = 'button';
        openPayBtn.addEventListener('click', () => openSection('debts', { debtTab: 'PAYABLE', debtFilter: 'DUE_SOON' }));
        rem24Banner.appendChild(openPayBtn);
        wrap.appendChild(rem24Banner);
      }

      // Row 2: KẾ TOÁN THANH TOÁN (4 cards)
      wrap.appendChild(el(doc, 'div', 'ops-ov-sec-kicker', 'KẾ TOÁN THANH TOÁN'));
      const agmGrid = el(doc, 'div', 'ops-ov-zones-grid');
      agmGrid.setAttribute('data-agm-overview-cards', '4');

      const agmCards = [
        {
          key: 'pending_transfer',
          icon: '=',
          title: 'Chờ chuyển',
          sub: 'Phiếu chi đã duyệt',
          onClick: () => openSection('payment', { workflowTab: 'pending_transfer' })
        },
        {
          key: 'disbursement',
          icon: '+',
          title: 'Đề nghị chi',
          sub: 'Theo dõi yêu cầu',
          onClick: () => openSection('disbursement', {})
        },
        {
          key: 'payment_schedule',
          icon: '%',
          title: 'Lịch thanh toán',
          sub: 'Các hạn chi theo NCC',
          onClick: () => openSection('debts', { debtSide: 'supplier', debtTab: 'PAYABLE', debtType: 'supplier_payable' })
        },
        {
          key: 'unc_vouchers',
          icon: '\u203a',
          title: 'Chứng từ UNC',
          sub: 'Gửi UNC · xem trạng thái',
          onClick: () => openSection('payment', { workflowTab: 'waiting_statement' })
        }
      ];
      for (const c of agmCards) {
        const cardWrap = el(doc, 'div', 'ops-ov-zone-wrap');
        const btn = el(doc, 'button', 'ops-ov-zone-card');
        btn.type = 'button';
        btn.setAttribute('data-agm-card', c.key);
        const top = el(doc, 'div', 'ops-ov-zone-top');
        const left = el(doc, 'div', 'ops-ov-zone-head-left');
        left.append(
          el(doc, 'span', 'ops-ov-zone-icon', c.icon),
          el(doc, 'span', 'ops-ov-zone-title', c.title)
        );
        top.append(left, el(doc, 'span', 'ops-ov-zone-chev', '\u203a'));
        const body = el(doc, 'div', 'ops-ov-zone-body');
        body.appendChild(el(doc, 'span', 'ops-ov-zone-sub', c.sub));
        btn.append(top, body);
        btn.addEventListener('click', c.onClick);
        cardWrap.appendChild(btn);
        agmGrid.appendChild(cardWrap);
      }
      wrap.appendChild(agmGrid);

      // Row 3: THANH TOÁN CẦN XỬ LÝ (Tháng hiện tại | Theo quyền)
      const paySec = el(doc, 'section', 'ops-ov-report-sec');
      paySec.setAttribute('data-overview-payment-section', 'true');
      const payHead = el(doc, 'div', 'ops-ov-report-head');
      payHead.appendChild(el(doc, 'h2', 'ops-ov-report-heading', 'THANH TOÁN CẦN XỬ LÝ'));
      const payCtrls = el(doc, 'div', 'ops-ov-report-controls');
      payCtrls.append(buildMonthSelect(), el(doc, 'span', 'ops-ov-scope-pill', 'Theo quyền'));
      payHead.appendChild(payCtrls);
      paySec.appendChild(payHead);
      paySec.appendChild(el(doc, 'div', 'ops-ov-mobile-scope-caption', 'Theo quyền'));

      const agmRows = [
        {
          key: 'pending_transfer',
          label: 'Chờ chuyển',
          val: fmtOverviewCount(agm.pendingTransfer),
          onClick: () => openSection('payment', { workflowTab: 'pending_transfer' })
        },
        {
          key: 'unc_sent',
          label: 'Đã gửi UNC',
          val: fmtOverviewCount(agm.uncSent),
          onClick: () => openSection('payment', { workflowTab: 'waiting_statement' })
        },
        {
          key: 'waiting_reconcile',
          label: 'Chờ đối soát',
          val: fmtOverviewCount(agm.waitingReconcile),
          onClick: () => openSection('reconcile', { subTab: 'reconcile_2027', tab: 'PC' })
        },
        {
          key: 'verified_paid',
          label: 'Đã chi xác minh',
          val: fmtOverviewCount(agm.verifiedPaid),
          onClick: () => openSection('payment', { workflowTab: 'reconciled' })
        }
      ];

      const dCard = el(doc, 'div', 'ops-ov-report-card-desktop');
      const tbl = el(doc, 'table', 'ops-ov-table');
      tbl.setAttribute('data-overview-payment-table', 'desktop');
      const thead = doc.createElement('thead');
      const hr = doc.createElement('tr');
      hr.append(el(doc, 'th', '', 'Chỉ tiêu'), el(doc, 'th', 'is-right', 'Số liệu'), el(doc, 'th', 'is-right', 'Chi tiết'));
      thead.appendChild(hr);
      tbl.appendChild(thead);
      const tbody = doc.createElement('tbody');
      for (const r of agmRows) {
        const tr = doc.createElement('tr');
        tr.setAttribute('data-agm-metric', r.key);
        const tdVal = el(doc, 'td', `is-right is-val${r.val === '\u2014' ? ' is-empty' : ''}`, r.val);
        const tdAct = el(doc, 'td', 'is-right');
        const linkBtn = el(doc, 'button', 'ops-ov-detail-link', 'Xem chi tiết \u203a');
        linkBtn.type = 'button';
        linkBtn.addEventListener('click', r.onClick);
        tdAct.appendChild(linkBtn);
        tr.append(el(doc, 'td', 'is-label', r.label), tdVal, tdAct);
        tbody.appendChild(tr);
      }
      tbl.appendChild(tbody);
      dCard.appendChild(tbl);
      paySec.appendChild(dCard);

      const mCard = el(doc, 'div', 'ops-ov-report-card-mobile');
      mCard.setAttribute('data-overview-payment-list', 'mobile');
      for (const r of agmRows) {
        const rowBtn = el(doc, 'button', 'ops-ov-m-row');
        rowBtn.type = 'button';
        rowBtn.setAttribute('data-agm-mobile-metric', r.key);
        const right = el(doc, 'span', 'ops-ov-m-right');
        right.append(
          el(doc, 'span', 'ops-ov-m-val is-forest', r.val),
          el(doc, 'span', 'ops-ov-m-chev', '\u203a')
        );
        rowBtn.append(el(doc, 'span', 'ops-ov-m-lbl', r.label), right);
        rowBtn.addEventListener('click', r.onClick);
        mCard.appendChild(rowBtn);
      }
      paySec.appendChild(mCard);

      wrap.appendChild(paySec);
      root.appendChild(wrap);
    if (typeof ctx.syncLiveStatusPill === 'function') {
      ctx.syncLiveStatusPill();
    }
      return;
    }

    // =========================================================================
    // SHARED METRICS FOR FOUNDER & KTT (100% from getUnifiedSummaryReport!)
    // =========================================================================
    const ovMetrics = extractOverviewMetricsFromUnifiedReport(overviewState.reportData, overviewState.office);

    const pendingCashTasks = summary.hasSplitPendingInOut
      ? [
          {
            key: 'pending_in',
            label: 'Thu chờ đối soát',
            count: summary.pendingInTotalCount,
            meta: [
              `${summary.pendingInGdCount} GD`,
              `${summary.pendingInPtcCount} phiếu`,
              ...(summary.pendingInAmount > 0 ? [formatVnd(summary.pendingInAmount)] : [])
            ].join(' · '),
            onClick: () => openSection('reconcile', { subTab: 'reconcile_2027', tab: 'PTC' })
          },
          {
            key: 'pending_out',
            label: 'Chi chờ đối soát',
            count: summary.pendingOutGdCount,
            meta: [
              `${summary.pendingOutGdCount} GD`,
              ...(summary.pendingOutGdAmount > 0 ? [formatVnd(summary.pendingOutGdAmount)] : [])
            ].join(' · '),
            onClick: () => openSection('reconcile', { subTab: 'reconcile_2027', tab: 'PC', quickFilter: 'PENDING_OUTFLOW' })
          }
        ]
      : [
          {
            key: 'ptc',
            label: 'Phiếu thu chờ (PTC)',
            count: summary.pendingReceiptsCount,
            onClick: () => openSection('reconcile', { subTab: 'reconcile_2027', tab: 'PTC' })
          },
          {
            key: 'gd',
            label: 'Tiền chưa phân bổ (GD)',
            count: summary.unallocatedTxCount,
            meta: summary.unallocatedAmount > 0 ? formatVnd(summary.unallocatedAmount) : '',
            onClick: () => openSection('reconcile', { subTab: 'reconcile_2027', tab: 'UNALLOCATED' })
          }
        ];

    const commonTaskBreakdown = [
      {
        key: 'recheck',
        label: 'Đơn chờ kiểm lại (Cần sửa)',
        count: summary.recheckOrdersCount,
        onClick: () => callHostNavigate('orders', { needFixOnly: true })
      },
      ...pendingCashTasks,
      {
        key: 'review_queue',
        label: 'Hàng chờ đối soát',
        count: summary.reviewQueueCount,
        onClick: () => openSection('reconcile', { subTab: 'reconcile_2027', tab: 'REVIEW_QUEUE' })
      },
      {
        key: 'vat',
        label: 'Yêu cầu VAT (trong Đối soát)',
        count: summary.pendingVatCount,
        onClick: () => openSection('invoices', {})
      },
      {
        key: 'commission',
        label: 'Duyệt hoa hồng',
        count: summary.pendingCommissionCount,
        onClick: () => openSection('payroll_commissions', { tab: 'pending' })
      }
    ];

    // =========================================================================
    // ROLE C: KẾ TOÁN TỔNG HỢP (accountant_general — KTT-desktop/mobile)
    // =========================================================================
    if (ovRole === 'accountant_general') {
      wrap.setAttribute('data-ktt-overview-v70', 'true');
      wrap.appendChild(buildMobileFinanceShellRow('hub', 'Tổng quan', 'ops-fin-mobile-hub-bar'));

      const deskBar = el(doc, 'div', 'ops-ov-role-topbar');
      deskBar.setAttribute('data-finance-topbar', 'role-overview');
      const kttLiveSlot = el(doc, 'span', 'ops-fin-live-pill-slot');
      kttLiveSlot.setAttribute('data-ops-live-pill-slot', '1');
      deskBar.append(
        el(doc, 'span', 'ops-ov-role-topbar-title', 'Tổng quan'),
        kttLiveSlot
      );
      if (!isLiveEnv) {
        deskBar.appendChild(el(doc, 'span', 'ops-ov-env-pill is-pilot', envLabel));
      }
      wrap.appendChild(deskBar);

      // Row 1: 3 action buttons ([Thanh toán], [Phiếu thu/chi], [Phân loại chi]) + dark VIỆC CỦA TÔI pill
      const row1 = el(doc, 'div', 'ops-ov-row1');
      const acts = el(doc, 'div', 'ops-ov-actions is-3');

      const btnPay = el(doc, 'button', 'ops-ov-btn is-primary', 'Thanh toán');
      btnPay.type = 'button';
      btnPay.setAttribute('data-finance-payment-tab', 'true');
      btnPay.setAttribute('data-finance-tab', 'payment');
      btnPay.addEventListener('click', () => openSection('payment', { workflowTab: 'pending_transfer' }));

      const btnVch = el(doc, 'button', 'ops-ov-btn', 'Phiếu thu/chi');
      btnVch.type = 'button';
      btnVch.setAttribute('data-action', 'ktt-open-vouchers');
      btnVch.addEventListener('click', () => openSection('reconcile', { subTab: 'reconcile_2027' }));

      const btnClassify = el(doc, 'button', 'ops-ov-btn', 'Phân loại chi');
      btnClassify.type = 'button';
      btnClassify.setAttribute('data-finance-classify-tab', 'true');
      btnClassify.setAttribute('data-finance-tab', 'cashflow_classify');
      btnClassify.addEventListener('click', () => openSection('cashflow_classify', {}));

      acts.append(btnPay, btnVch, btnClassify);
      row1.append(
        acts,
        buildTasksPill({
          countText: loadingSummary
            ? 'Việc cần xử lý'
            : (summary.totalPendingTasks > 0 ? `${summary.totalPendingTasks} việc cần xử lý` : 'Việc cần xử lý'),
          taskItems: commonTaskBreakdown
        })
      );
      wrap.appendChild(row1);

      if (summaryError) {
        const warn = el(doc, 'div', 'ops-alert ops-alert-amber', `Lưu ý: ${summaryError}. Bạn vẫn có thể mở trực tiếp từng khu bên dưới.`);
        warn.style.marginBottom = '0';
        wrap.appendChild(warn);
      }

      // Row 2: KẾ TOÁN TỔNG HỢP (4 cards)
      wrap.appendChild(el(doc, 'div', 'ops-ov-sec-kicker', 'KẾ TOÁN TỔNG HỢP'));
      const kttGrid = el(doc, 'div', 'ops-ov-zones-grid');
      kttGrid.setAttribute('data-finance-zones-count', '4');

      const kttZones = [
        {
          zoneId: 'reconcile',
          legacyModuleKey: 'thuchi',
          icon: '=',
          title: 'Đối soát',
          sub: 'Thu / Chi · Sao kê',
          vatSubLink: summary.pendingVatCount > 0 ? `Hóa đơn VAT (${summary.pendingVatCount} chờ)` : ''
        },
        {
          zoneId: 'debts',
          legacyModuleKey: 'congno',
          icon: '+',
          title: 'Công nợ',
          sub: 'Khách · NCC · Giám đốc'
        },
        {
          zoneId: 'payroll_commissions',
          legacyModuleKey: 'commissions',
          icon: '%',
          title: 'Lương & hoa hồng',
          sub: 'KPI · Lương · Hoa hồng'
        },
        {
          zoneId: 'reports',
          legacyModuleKey: 'reports',
          icon: '\u203a',
          title: 'Báo cáo',
          sub: 'Tổng hợp · Quỹ dự phòng'
        }
      ];

      for (const z of kttZones) {
        const zoneWrap = el(doc, 'div', 'ops-ov-zone-wrap');
        zoneWrap.setAttribute('data-finance-zone', z.zoneId);

        const card = el(doc, 'div', 'ops-ov-zone-card ops-fin-m1-card');
        card.setAttribute('role', 'button');
        card.setAttribute('tabindex', '0');
        card.setAttribute('data-finance-module', z.legacyModuleKey);

        const top = el(doc, 'div', 'ops-ov-zone-top');
        const left = el(doc, 'div', 'ops-ov-zone-head-left');
        left.append(
          el(doc, 'span', 'ops-ov-zone-icon', z.icon),
          el(doc, 'span', 'ops-ov-zone-title', z.title)
        );
        top.append(left, el(doc, 'span', 'ops-ov-zone-chev', '\u203a'));

        const body = el(doc, 'div', 'ops-ov-zone-body');
        body.appendChild(el(doc, 'span', 'ops-ov-zone-sub', z.sub));
        if (z.vatSubLink) {
          const vatLink = el(doc, 'button', 'ops-ov-zone-sublink', z.vatSubLink);
          vatLink.type = 'button';
          vatLink.setAttribute('data-finance-subtab', 'vat_invoices');
          vatLink.setAttribute('data-finance-module', 'invoices');
          vatLink.addEventListener('click', (ev) => {
            ev.stopPropagation();
            openSection('invoices', {});
          });
          body.appendChild(vatLink);
        }

        card.append(top, body);
        card.addEventListener('click', () => openSection(z.zoneId, {}));
        card.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault();
            openSection(z.zoneId, {});
          }
        });

        zoneWrap.appendChild(card);
        kttGrid.appendChild(zoneWrap);
      }
      wrap.appendChild(kttGrid);

      // Row 3: TÌNH HÌNH TÀI CHÍNH (shared getUnifiedSummaryReport — 5 rows)
      const finSec = el(doc, 'section', 'ops-ov-report-sec');
      finSec.setAttribute('data-overview-financial-section', 'true');
      const finHead = el(doc, 'div', 'ops-ov-report-head');
      finHead.appendChild(el(doc, 'h2', 'ops-ov-report-heading', 'TÌNH HÌNH TÀI CHÍNH'));
      const finCtrls = el(doc, 'div', 'ops-ov-report-controls');
      finCtrls.append(buildMonthSelect(), buildOfficeSelect());
      finHead.appendChild(finCtrls);
      finSec.appendChild(finHead);

      const curOfficeLabel = (OVERVIEW_OFFICE_OPTIONS.find((o) => o.key === overviewState.office) || OVERVIEW_OFFICE_OPTIONS[0]).label;
      finSec.appendChild(el(doc, 'div', 'ops-ov-mobile-scope-caption', curOfficeLabel));

      const kttRows = [
        { key: 'thuc_thu', label: 'Thực thu', rawVal: ovMetrics.thu.actual, groupId: ovMetrics.thu.groupId, tone: 'is-forest' },
        { key: 'thuc_chi', label: 'Thực chi', rawVal: ovMetrics.daChi.actual, groupId: ovMetrics.daChi.groupId, tone: '' },
        { key: 'con_phai_thu', label: 'Còn phải thu', rawVal: ovMetrics.conPhaiThu.actual, groupId: ovMetrics.conPhaiThu.groupId, tone: 'is-amber' },
        { key: 'con_phai_chi', label: 'Còn phải chi', rawVal: ovMetrics.conPhaiChi.actual, groupId: ovMetrics.conPhaiChi.groupId, tone: 'is-amber' },
        { key: 'lai_lo', label: 'Lãi / lỗ thực tế', rawVal: ovMetrics.laiLo.actual, groupId: ovMetrics.laiLo.groupId, tone: (ovMetrics.laiLo.actual !== null && ovMetrics.laiLo.actual < 0) ? 'is-neg' : 'is-forest' }
      ];

      // Desktop 3-col table (Chỉ tiêu | Số liệu | Chi tiết)
      const dCard = el(doc, 'div', 'ops-ov-report-card-desktop');
      const tbl = el(doc, 'table', 'ops-ov-table');
      tbl.setAttribute('data-overview-quick-table', 'desktop');
      const thead = doc.createElement('thead');
      const hr = doc.createElement('tr');
      hr.append(el(doc, 'th', '', 'Chỉ tiêu'), el(doc, 'th', 'is-right', 'Số liệu'), el(doc, 'th', 'is-right', 'Chi tiết'));
      thead.appendChild(hr);
      tbl.appendChild(thead);
      const tbody = doc.createElement('tbody');
      for (const r of kttRows) {
        const tr = doc.createElement('tr');
        tr.setAttribute('data-overview-row', r.key);
        const formatted = fmtOverviewVnd(r.rawVal);
        const tdVal = el(
          doc,
          'td',
          `is-right is-val${formatted === '\u2014' ? ' is-empty' : (r.rawVal < 0 ? ' is-neg' : '')}`,
          formatted
        );
        const tdAct = el(doc, 'td', 'is-right');
        const linkBtn = el(doc, 'button', 'ops-ov-detail-link', 'Xem chi tiết \u203a');
        linkBtn.type = 'button';
        linkBtn.addEventListener('click', () => openUnifiedFromOverview(r.groupId));
        tdAct.appendChild(linkBtn);
        tr.append(el(doc, 'td', 'is-label', r.label), tdVal, tdAct);
        tbody.appendChild(tr);
      }
      tbl.appendChild(tbody);
      dCard.appendChild(tbl);
      finSec.appendChild(dCard);

      // Mobile 5-row card
      const mCard = el(doc, 'div', 'ops-ov-report-card-mobile');
      mCard.setAttribute('data-overview-quick-list', 'mobile');
      for (const r of kttRows) {
        const rowBtn = el(doc, 'button', 'ops-ov-m-row');
        rowBtn.type = 'button';
        rowBtn.setAttribute('data-overview-mobile-row', r.key);
        const formatted = fmtOverviewVnd(r.rawVal);
        const right = el(doc, 'span', 'ops-ov-m-right');
        right.append(
          el(doc, 'span', `ops-ov-m-val${formatted === '\u2014' ? ' is-forest' : (r.tone ? ` ${r.tone}` : '')}`, formatted),
          el(doc, 'span', 'ops-ov-m-chev', '\u203a')
        );
        rowBtn.append(el(doc, 'span', 'ops-ov-m-lbl', r.label), right);
        rowBtn.addEventListener('click', () => openUnifiedFromOverview(r.groupId));
        mCard.appendChild(rowBtn);
      }
      finSec.appendChild(mCard);

      wrap.appendChild(finSec);
      root.appendChild(wrap);
    if (typeof ctx.syncLiveStatusPill === 'function') {
      ctx.syncLiveStatusPill();
    }
      return;
    }

    // =========================================================================
    // ROLE D: FOUNDER / MANAGER OVERVIEW (Rev2: TaiChinh-Desktop-TongQuan-MotMenu & TaiChinh-Mobile-TongQuan-ViecCanXuLyGon)
    // - Desktop: 1-row top menu + compact right-aligned "{N} việc cần xử lý ›" + "Làm mới" (NO black bar, NO 3 duplicate quick buttons!)
    // - Mobile: 4 quick buttons below "Tổng quan v"; compact "{N} việc cần xử lý ›" right-aligned on "PHÂN HỆ TÀI CHÍNH" heading row!
    // =========================================================================
    const tasksCountLabel = loadingSummary ? 'Đang tổng hợp...' : `${summary.totalPendingTasks} việc cần xử lý`;

    const unifiedTopBar = el(doc, 'div', 'ops-fin-unified-bar');
    unifiedTopBar.setAttribute('data-finance-topbar', 'unified-1row');
    unifiedTopBar.setAttribute('data-finance-zone-nav', 'true');

    const barLeft = el(doc, 'div', 'ops-fin-unified-left');
    const pillsWrap = el(doc, 'div', 'ops-fin-unified-pills');

    const ovTabBtn = el(doc, 'button', 'ops-fin-unified-pill is-active', 'Tổng quan');
    ovTabBtn.type = 'button';
    ovTabBtn.setAttribute('data-finance-tab', 'hub');
    pillsWrap.appendChild(ovTabBtn);

    if (allowPaymentHub) {
      const payTab = el(doc, 'button', 'ops-fin-unified-pill', 'Thanh toán');
      payTab.type = 'button';
      payTab.setAttribute('data-finance-payment-tab', 'true');
      payTab.setAttribute('data-finance-tab', 'payment');
      payTab.addEventListener('click', () => openSection('payment', { workflowTab: 'pending_transfer' }));
      pillsWrap.appendChild(payTab);
    }
    if (allowDisbursement) {
      const dncTab = el(doc, 'button', 'ops-fin-unified-pill', 'Đề nghị chi');
      dncTab.type = 'button';
      dncTab.setAttribute('data-finance-disbursement-tab', 'true');
      dncTab.setAttribute('data-finance-tab', 'disbursement');
      dncTab.addEventListener('click', () => openSection('disbursement', {}));
      pillsWrap.appendChild(dncTab);
    }
    if (allowClassify) {
      const cfTab = el(doc, 'button', 'ops-fin-unified-pill', 'Phân loại chi');
      cfTab.type = 'button';
      cfTab.setAttribute('data-finance-classify-tab', 'true');
      cfTab.setAttribute('data-finance-tab', 'cashflow_classify');
      cfTab.addEventListener('click', () => openSection('cashflow_classify', {}));
      pillsWrap.appendChild(cfTab);
    }
    for (const z of FINANCE_HUB_4_ZONES) {
      const zb = el(doc, 'button', 'ops-fin-unified-pill', z.label);
      zb.type = 'button';
      zb.setAttribute('data-zone-nav-btn', z.id);
      zb.addEventListener('click', () => openSection(z.id, {}));
      pillsWrap.appendChild(zb);
    }
    barLeft.appendChild(pillsWrap);

    const hubRightGrp = el(doc, 'div', 'ops-fin-unified-right-grp');
    const hubLiveSlot = el(doc, 'span', 'ops-fin-live-pill-slot');
    hubLiveSlot.setAttribute('data-ops-live-pill-slot', '1');
    hubRightGrp.appendChild(hubLiveSlot);
    if (!isLiveEnv) {
      hubRightGrp.appendChild(el(doc, 'span', 'ops-ov-env-pill is-pilot', envLabel));
    }
    const deskTaskGrp = el(doc, 'span', 'ops-ov-tasks-pill-grp ops-ov-tasks-pill-grp-desktop');
    deskTaskGrp.append(
      buildCompactTasksPillBtn(tasksCountLabel, 'ops-ov-tasks-pill-desktop'),
      buildGuideHelpBtn('ops-ov-help-btn-desktop')
    );
    hubRightGrp.appendChild(deskTaskGrp);
    const deskRefreshBtn = el(doc, 'button', 'ops-fin-unified-pill ops-ov-refresh-desktop', 'Làm mới');
    deskRefreshBtn.type = 'button';
    deskRefreshBtn.disabled = loadingSummary;
    deskRefreshBtn.setAttribute('data-action', 'refresh-finance-overview');
    deskRefreshBtn.setAttribute('aria-label', 'Làm mới tổng quan Tài chính');
    deskRefreshBtn.addEventListener('click', () => {
      loadSummary();
      loadOverviewData();
    });
    hubRightGrp.appendChild(deskRefreshBtn);

    unifiedTopBar.append(barLeft, hubRightGrp, buildMobileFinanceShellRow('hub', 'Tổng quan', 'ops-fin-mobile-hub-bar'));
    wrap.appendChild(unifiedTopBar);

    // Mobile-ONLY 4 quick buttons ([Thanh toán], [Đề nghị chi], [Phân loại chi], [Làm mới]) — HIDDEN on Desktop >= 1024px!
    const mobileQuickRow = el(doc, 'div', 'ops-ov-mobile-quick-row');
    mobileQuickRow.setAttribute('data-overview-mobile-quick-actions', 'true');
    const acts = el(doc, 'div', 'ops-ov-actions is-4');

    const btnPay = el(doc, 'button', 'ops-ov-btn is-primary', 'Thanh toán');
    btnPay.type = 'button';
    btnPay.setAttribute('data-finance-mobile-tab', 'payment');
    btnPay.addEventListener('click', () => openSection('payment', { workflowTab: 'pending_transfer' }));

    const btnDnc = el(doc, 'button', 'ops-ov-btn', 'Đề nghị chi');
    btnDnc.type = 'button';
    btnDnc.setAttribute('data-finance-mobile-tab', 'disbursement');
    btnDnc.addEventListener('click', () => openSection('disbursement', {}));

    const btnClassify = el(doc, 'button', 'ops-ov-btn', 'Phân loại chi');
    btnClassify.type = 'button';
    btnClassify.setAttribute('data-finance-mobile-tab', 'cashflow_classify');
    btnClassify.addEventListener('click', () => openSection('cashflow_classify', {}));

    const btnRefresh = el(doc, 'button', 'ops-ov-btn', 'Làm mới');
    btnRefresh.type = 'button';
    btnRefresh.disabled = loadingSummary;
    btnRefresh.setAttribute('data-action', 'refresh-finance-overview-mobile');
    btnRefresh.setAttribute('aria-label', 'Làm mới tổng quan Tài chính');
    btnRefresh.addEventListener('click', () => {
      loadSummary();
      loadOverviewData();
    });

    acts.append(btnPay, btnDnc, btnClassify, btnRefresh);
    mobileQuickRow.appendChild(acts);
    wrap.appendChild(mobileQuickRow);

    if (summaryError) {
      const warn = el(doc, 'div', 'ops-alert ops-alert-amber', `Lưu ý: ${summaryError}. Bạn vẫn có thể mở trực tiếp từng khu bên dưới.`);
      warn.style.marginBottom = '0';
      wrap.appendChild(warn);
    }

    // Row 2: PHÂN HỆ TÀI CHÍNH heading row (+ Mobile right-aligned "{N} việc cần xử lý ›" pill)
    const secHeadRow = el(doc, 'div', 'ops-ov-sec-head-row');
    secHeadRow.setAttribute('data-overview-subsystems-head', 'true');
    const mobTaskGrp = el(doc, 'span', 'ops-ov-tasks-pill-grp ops-ov-tasks-pill-grp-mobile');
    mobTaskGrp.append(
      buildCompactTasksPillBtn(tasksCountLabel, 'ops-ov-tasks-pill-mobile'),
      buildGuideHelpBtn('ops-ov-help-btn-mobile')
    );
    secHeadRow.append(
      el(doc, 'div', 'ops-ov-sec-kicker', 'PHÂN HỆ TÀI CHÍNH'),
      mobTaskGrp
    );
    wrap.appendChild(secHeadRow);

    // Expandable task breakdown drawer (opens when user clicks "{N} việc cần xử lý ›" on Desktop or Mobile)
    const expandedDrawer = buildTasksExpandableDrawer(commonTaskBreakdown);
    if (expandedDrawer) wrap.appendChild(expandedDrawer);

    const zonesGrid = el(doc, 'div', 'ops-ov-zones-grid');
    zonesGrid.setAttribute('data-finance-zones-count', '4');

    const founderZones = [
      {
        zoneId: 'reconcile',
        legacyModuleKey: 'thuchi',
        icon: '=',
        title: 'Đối soát',
        sub: 'Thu / Chi · Sao kê',
        overduePill: '',
        subLink: {
          subTab: 'vat_invoices',
          legacyModuleKey: 'invoices',
          label: `Hóa đơn VAT (${summary.pendingVatCount} chờ)`,
          onClick: () => openSection('invoices', {})
        }
      },
      {
        zoneId: 'debts',
        legacyModuleKey: 'congno',
        icon: 'đ',
        title: 'Công nợ',
        sub: 'Phải thu · Phải trả',
        overduePill: summary.overdueDebtCount > 0 ? `${summary.overdueDebtCount} quá hạn` : '',
        subLink: allowDirectorDebt
          ? {
              subTab: 'director_debt',
              legacyModuleKey: '',
              label: 'Công nợ Giám đốc',
              onClick: () => openSection('debts', { subTab: 'director_debt' })
            }
          : null
      },
      {
        zoneId: 'payroll_commissions',
        legacyModuleKey: 'commissions',
        icon: '%',
        title: 'Lương & hoa hồng',
        sub: 'KPI · Lương · Hoa hồng',
        overduePill: '',
        subLink: null
      },
      {
        zoneId: 'reports',
        legacyModuleKey: 'reports',
        icon: '+',
        title: 'Báo cáo',
        sub: 'Tổng hợp · Quỹ dự phòng',
        overduePill: '',
        subLink: null
      }
    ];

    for (const z of founderZones) {
      const zoneWrap = el(doc, 'div', 'ops-ov-zone-wrap');
      zoneWrap.setAttribute('data-finance-zone', z.zoneId);

      const card = el(doc, 'div', 'ops-ov-zone-card ops-fin-m1-card');
      card.setAttribute('role', 'button');
      card.setAttribute('tabindex', '0');
      card.setAttribute('data-finance-module', z.legacyModuleKey);

      const top = el(doc, 'div', 'ops-ov-zone-top');
      const left = el(doc, 'div', 'ops-ov-zone-head-left');
      left.append(
        el(doc, 'span', 'ops-ov-zone-icon', z.icon),
        el(doc, 'span', 'ops-ov-zone-title', z.title)
      );
      top.append(left, el(doc, 'span', 'ops-ov-zone-chev', '\u203a'));

      const body = el(doc, 'div', 'ops-ov-zone-body');
      const subRow = el(doc, 'div', 'ops-ov-zone-sub-row');
      subRow.appendChild(el(doc, 'span', 'ops-ov-zone-sub', z.sub));
      if (z.overduePill) {
        const pill = el(doc, 'span', 'ops-ov-overdue-pill', z.overduePill);
        pill.setAttribute('data-overdue-pill', 'true');
        subRow.appendChild(pill);
      }
      body.appendChild(subRow);
      if (z.subLink) {
        const slBtn = el(doc, 'button', 'ops-ov-zone-sublink', z.subLink.label);
        slBtn.type = 'button';
        slBtn.setAttribute('data-finance-subtab', z.subLink.subTab);
        if (z.subLink.legacyModuleKey) {
          slBtn.setAttribute('data-finance-module', z.subLink.legacyModuleKey);
        }
        slBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          z.subLink.onClick();
        });
        body.appendChild(slBtn);
      }

      card.append(top, body);
      card.addEventListener('click', () => openSection(z.zoneId, {}));
      card.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          openSection(z.zoneId, {});
        }
      });

      zoneWrap.appendChild(card);
      zonesGrid.appendChild(zoneWrap);
    }
    wrap.appendChild(zonesGrid);

    // Row 3: TÌNH HÌNH TÀI CHÍNH (100% shared from getUnifiedSummaryReport — ZERO custom formulas!)
    const finSec = el(doc, 'section', 'ops-ov-report-sec');
    finSec.setAttribute('data-overview-financial-section', 'true');

    const finHead = el(doc, 'div', 'ops-ov-report-head');
    finHead.appendChild(el(doc, 'h2', 'ops-ov-report-heading', 'TÌNH HÌNH TÀI CHÍNH'));
    const finCtrls = el(doc, 'div', 'ops-ov-report-controls');
    finCtrls.append(buildMonthSelect(), buildOfficeSelect());
    finHead.appendChild(finCtrls);
    finSec.appendChild(finHead);

    // Desktop Card: Báo cáo nhanh + [Mở báo cáo tổng hợp ›] + 4-col x 6-row table
    const dCard = el(doc, 'div', 'ops-ov-report-card-desktop');
    const dCardHead = el(doc, 'div', 'ops-ov-report-card-head');
    dCardHead.appendChild(el(doc, 'h3', 'ops-ov-report-card-title', 'Báo cáo nhanh'));
    const openFullDeskBtn = el(doc, 'button', 'ops-ov-open-full-btn', 'Mở báo cáo tổng hợp \u203a');
    openFullDeskBtn.type = 'button';
    openFullDeskBtn.setAttribute('data-action', 'open-unified-summary-from-overview');
    openFullDeskBtn.addEventListener('click', () => openUnifiedFromOverview(''));
    dCardHead.appendChild(openFullDeskBtn);
    dCard.appendChild(dCardHead);

    const desktopRows = [
      { key: 'thu', label: 'Thu', proj: ovMetrics.thu.projected, act: ovMetrics.thu.actual, groupId: ovMetrics.thu.groupId },
      { key: 'chi_phi', label: 'Chi phí (dự kiến / thực chi)', proj: ovMetrics.chiPhi.projected, act: ovMetrics.chiPhi.actual, groupId: ovMetrics.chiPhi.groupId },
      { key: 'da_chi', label: 'Đã chi', proj: ovMetrics.daChi.projected, act: ovMetrics.daChi.actual, groupId: ovMetrics.daChi.groupId },
      { key: 'con_phai_thu', label: 'Còn phải thu', proj: ovMetrics.conPhaiThu.projected, act: ovMetrics.conPhaiThu.actual, groupId: ovMetrics.conPhaiThu.groupId },
      { key: 'con_phai_chi', label: 'Còn phải chi', proj: ovMetrics.conPhaiChi.projected, act: ovMetrics.conPhaiChi.actual, groupId: ovMetrics.conPhaiChi.groupId },
      { key: 'lai_lo', label: 'Lãi / lỗ công ty', proj: ovMetrics.laiLo.projected, act: ovMetrics.laiLo.actual, groupId: ovMetrics.laiLo.groupId }
    ];

    const tbl = el(doc, 'table', 'ops-ov-table');
    tbl.setAttribute('data-overview-quick-table', 'desktop');
    const thead = doc.createElement('thead');
    const hr = doc.createElement('tr');
    hr.append(
      el(doc, 'th', '', 'Chỉ tiêu'),
      el(doc, 'th', 'is-right', 'Dự kiến'),
      el(doc, 'th', 'is-right', 'Thực tế'),
      el(doc, 'th', 'is-right', 'Chi tiết')
    );
    thead.appendChild(hr);
    tbl.appendChild(thead);

    const tbody = doc.createElement('tbody');
    for (const r of desktopRows) {
      const tr = doc.createElement('tr');
      tr.setAttribute('data-overview-row', r.key);
      const projStr = fmtOverviewVnd(r.proj);
      const actStr = fmtOverviewVnd(r.act);
      const tdProj = el(doc, 'td', `is-right is-val${projStr === '\u2014' ? ' is-empty' : (r.proj < 0 ? ' is-neg' : '')}`, projStr);
      const tdAct = el(doc, 'td', `is-right is-val${actStr === '\u2014' ? ' is-empty' : (r.act < 0 ? ' is-neg' : '')}`, actStr);
      const tdDet = el(doc, 'td', 'is-right');
      const detBtn = el(doc, 'button', 'ops-ov-detail-link', 'Xem chi tiết \u203a');
      detBtn.type = 'button';
      detBtn.setAttribute('data-overview-drilldown', r.key);
      detBtn.addEventListener('click', () => openUnifiedFromOverview(r.groupId));
      tdDet.appendChild(detBtn);
      tr.append(el(doc, 'td', 'is-label', r.label), tdProj, tdAct, tdDet);
      tbody.appendChild(tr);
    }
    tbl.appendChild(tbody);
    dCard.appendChild(tbl);
    finSec.appendChild(dCard);

    // Mobile Card: 5 clickable rows + bottom link "Xem báo cáo tổng hợp ›"
    const mobileRows = [
      { key: 'thuc_thu', label: 'Thực thu', rawVal: ovMetrics.thu.actual, groupId: ovMetrics.thu.groupId, lblCls: '', valCls: 'is-forest' },
      { key: 'thuc_chi', label: 'Thực chi', rawVal: ovMetrics.daChi.actual, groupId: ovMetrics.daChi.groupId, lblCls: '', valCls: '' },
      { key: 'con_phai_thu', label: 'Còn phải thu', rawVal: ovMetrics.conPhaiThu.actual, groupId: ovMetrics.conPhaiThu.groupId, lblCls: '', valCls: 'is-amber' },
      { key: 'con_phai_chi', label: 'Còn phải chi', rawVal: ovMetrics.conPhaiChi.actual, groupId: ovMetrics.conPhaiChi.groupId, lblCls: '', valCls: 'is-amber' },
      {
        key: 'lai_lo',
        label: 'Lãi / lỗ thực tế',
        rawVal: ovMetrics.laiLo.actual,
        groupId: ovMetrics.laiLo.groupId,
        lblCls: 'is-forest',
        valCls: (ovMetrics.laiLo.actual !== null && ovMetrics.laiLo.actual < 0) ? 'is-neg' : 'is-forest'
      }
    ];

    const mCard = el(doc, 'div', 'ops-ov-report-card-mobile');
    mCard.setAttribute('data-overview-quick-list', 'mobile');
    for (const r of mobileRows) {
      const rowBtn = el(doc, 'button', 'ops-ov-m-row');
      rowBtn.type = 'button';
      rowBtn.setAttribute('data-overview-mobile-row', r.key);
      const valStr = fmtOverviewVnd(r.rawVal);
      const right = el(doc, 'span', 'ops-ov-m-right');
      right.append(
        el(doc, 'span', `ops-ov-m-val${r.valCls ? ` ${r.valCls}` : ''}`, valStr),
        el(doc, 'span', 'ops-ov-m-chev', '\u203a')
      );
      rowBtn.append(el(doc, 'span', `ops-ov-m-lbl${r.lblCls ? ` ${r.lblCls}` : ''}`, r.label), right);
      rowBtn.addEventListener('click', () => openUnifiedFromOverview(r.groupId));
      mCard.appendChild(rowBtn);
    }
    finSec.appendChild(mCard);

    const openFullMobBtn = el(doc, 'button', 'ops-ov-mobile-full-link', 'Xem báo cáo tổng hợp \u203a');
    openFullMobBtn.type = 'button';
    openFullMobBtn.setAttribute('data-action', 'open-unified-summary-from-overview-mobile');
    openFullMobBtn.addEventListener('click', () => openUnifiedFromOverview(''));
    finSec.appendChild(openFullMobBtn);

    wrap.appendChild(finSec);
    root.appendChild(wrap);
    if (typeof ctx.syncLiveStatusPill === 'function') {
      ctx.syncLiveStatusPill();
    }
  }

  if (activeZone === 'hub') {
    renderHub();
    await Promise.all([loadSummary(), loadOverviewData()]);
  } else {
    await mountSubSection(activeZone, activeSubTab, activeSubParams);
  }

  return () => {
    destroyed = true;
    runChildCleanup();
    if (host && typeof host.removeAttribute === 'function') {
      host.removeAttribute('data-finance-active-zone');
      host.removeAttribute('data-finance-active-subtab');
    }
  };
}

export { mountOpsFinanceHubView as renderOpsFinanceHubView };
