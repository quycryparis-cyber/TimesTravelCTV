/**
 * Times Travel CTV v6.11.9 (T28-M06) — Quick Order View V10 (Mobile & Desktop)
 * - 3 tabs: Booking | Dich vu le | Tour
 * - Unified "Ma don / Ma bao gia" + "Tim ma" + checkbox "Da co ma, dien sau"
 * - Readonly GMT+7 booking date ("Ngay dat: DD/MM/YYYY", immutable)
 * - Responsive V10 layout: Desktop 2 columns (Left: Customer + Hotel/Service + Surcharges; Right: Email NCC + Order Summary), Mobile 1 column
 * - Customer block: Loai khach (Khach le | Cong tac vien/Dai ly), mutually exclusive scoped comboboxes, Khach nhan phong * (required, never auto-switches customerType), Dien thoai, + Tao moi khong chan cheo Sales
 * - 1-row pax counters (Nguoi lon, Tre em, Em be); dynamic child/infant age inputs rendered ONLY when children > 0 or infants > 0
 * - [6.1] Strict catalog supplier required for main/group services; NO "+ Tao NCC" button for Sales; optional catalogProducts suggestions; service descriptions saved on order only
 * - Unified CODE label (100% replaces COD on Quick Order form), separate from Supplier Voucher code
 * - Room lines: Hang phong, So phong, Giuong (Double/Twin/King), Giuong phu, Gia ban / phong / dem, NET / phong / dem + multiplication formula line
 * - 4 inline actions (no page nav, no data loss):
 *   - + Hang phong
 *   - + Loai giuong (ONLY when >= 2 rooms, allocation sum always matches total rooms)
 *   - + Phu thu (9 V10 presets, 1 free-editable name, So luong, So dem, Gia ban, NET — NO "/lan", adds sell to Receivable & NET to Cost/Profit)
 *   - + Voucher NCC ([6.2]: ONLY shown when selected supplier has AVAILABLE vouchers via opsClient.listSupplierVouchers; multi-select; NEVER adds to Receivable; previews "Ap dung voucher so: ..." strictly inside Email NCC scope)
 * - Stable idempotencyKey per submission attempt; preserves pricingStatus/null totalReceivable contracts for Tingee QR
 * - Zero Unicode Emoji, Zero external CDN
 */
import { mountDateRangePicker, diffCalendarNights } from '../../utils/DateRangePicker.js';
import {
  resolveHotelRoomTypeOptions,
  normalizeChildAgesText,
  searchSuppliersFuzzy
} from '../../utils/OpsClient.js';
import {
  parseChildAgesAndBirthdates,
  formatChildrenEmailLine,
  clearChildAgesIfZero
} from '../../utils/ChildAgeBirthdateParser.js';
import {
  lookupOpsRoomNightlySellPrice,
  selectEligibleProgram,
  createLookupSequencer
} from '../../utils/OpsRoomPriceLookup.js';
import {
  extractVerifiedSupplierEmails,
  normalizeSupplierCcText
} from '../../utils/OpsSupplierPicker.js';
import { parseStrictVndInput, formatVndNumberDots } from '../../utils/CurrencyMarkupInput.js';
import { canOpenOrderPaymentQrUi, mountInlineOrderPaymentQr } from '../../utils/OpsVietQr.js';
import {
  normalizeBedConfigsForRoomLine,
  collapseLegacyFlatRoomLinesToCategoryBlocks,
  canAddBedConfigRow,
  addBedConfigRowToLine,
  removeBedConfigRowFromLine,
  reconcileBedConfigsToTotalRooms,
  validateBedConfigsSum,
  formatBedConfigsSummaryVi
} from './OpsBedSplitHelper.js';
import {
  isPaymentServiceOnlyOrderSupplier,
  filterOrderCreateSuppliersList,
  isCompactMobileOrderViewport,
  reconcileLineNetWithMaster,
  normalizeOrderTicketPricingResponse,
  normalizeOrderHotelPricingResponse,
  ORDER_CUSTOMER_SOURCES_6,
  MISSING_CUSTOMER_SOURCE_REMINDER,
  normalizeStrictOrderCustomerSourceKey,
  getOrderCustomerSourceLabel,
  resolveInitialOrderCustomerSource,
  populateCustomerSourceSelect,
  renderEmailCcWrapChips,
  openOrderCreateCustomerModal
} from './OpsDetailedOrderView.js';

export {
  isPaymentServiceOnlyOrderSupplier,
  filterOrderCreateSuppliersList,
  ORDER_CUSTOMER_SOURCES_6
};

const ORDER_TABS = [
  { id: 'BOOKING', label: 'Booking', eyebrow: '01 / BOOKING' },
  { id: 'RETAIL_SERVICE', label: 'Dịch vụ lẻ', eyebrow: '01 / DỊCH VỤ LẺ' },
  { id: 'TOUR_GROUP', label: 'Tour', eyebrow: '01 / TOUR' }
];

const RETAIL_SERVICE_TYPES = [
  { value: 'flight', label: 'Vé máy bay' },
  { value: 'voucher', label: 'Voucher' },
  { value: 'car', label: 'Hãng xe' },
  { value: 'ticket', label: 'Vé tham quan' },
  { value: 'restaurant', label: 'Nhà hàng' },
  { value: 'ticket_series', label: 'Series vé' },
  { value: 'landtour', label: 'Landtour' },
  { value: 'other', label: 'Dịch vụ khác' }
];

const QUICK_SERVICE_TYPES = [
  { value: 'hotel', label: 'Khách sạn' },
  ...RETAIL_SERVICE_TYPES
];

const BED_TYPE_OPTIONS = [
  { value: 'Double', label: 'Double' },
  { value: 'Twin', label: 'Twin' },
  { value: 'King', label: 'King' }
];

export const QUICK_ORDER_SURCHARGE_PRESETS_V10 = Object.freeze([
  { id: 'sc_child', label: 'Trẻ em', qtyUnit: 'bé' },
  { id: 'sc_third_adult', label: 'Người lớn thứ 3', qtyUnit: 'người' },
  { id: 'sc_extra_bed', label: 'Giường phụ', qtyUnit: 'giường' },
  { id: 'sc_early_in', label: 'Nhận phòng sớm', qtyUnit: 'phòng' },
  { id: 'sc_late_out', label: 'Trả phòng muộn', qtyUnit: 'phòng' },
  { id: 'sc_meal_gala', label: 'Bữa ăn / Gala', qtyUnit: 'khách' },
  { id: 'sc_holiday', label: 'Lễ / Tết', qtyUnit: 'phòng' },
  { id: 'sc_setup', label: 'Set up phòng', qtyUnit: 'phòng' },
  { id: 'sc_other', label: 'Khác', qtyUnit: 'đơn vị' }
]);

const CATALOG_SUPPLIER_REQUIRED_TYPES = new Set([
  'hotel',
  'voucher',
  'car',
  'ticket',
  'restaurant',
  'flight',
  'ticket_series',
  'landtour',
  'tour_guide',
  'water',
  'mc',
  'team_building',
  'gala_dinner'
]);

const MISSING_CATALOG_SUPPLIER_MSG = 'Vui lòng chọn Nhà cung cấp có thật trong danh mục (liên hệ Phòng Sản phẩm nếu thiếu NCC).';

const MANDATORY_COMPANY_CC = Object.freeze([
  'founder@timestravel.vn',
  'agm.timestravel@gmail.com',
  'dieuhanh.timestravel@gmail.com'
]);

const V10_STYLE_TEXT = `
.ops-qv10-shell {
  width: 100%;
  max-width: 1180px;
  margin: 0 auto;
  padding: 2px 0 12px;
  color: #111827;
}
.ops-qv10-shell [hidden] { display: none !important; }
.ops-qv10-shell .ops-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
.ops-qv10-topbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}
.ops-qv10-title-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.ops-qv10-date-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: 999px;
  background: #F3F4F6;
  border: 1px solid #E5E7EB;
  color: #374151;
  font-size: 12.5px;
  font-weight: 700;
}
.ops-qv10-controls-bar {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 6px;
}
@media (min-width: 1024px) {
  .ops-qv10-controls-bar {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
}
.ops-qv10-tabs {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
  padding: 4px;
  background: #ECEAE4;
  border-radius: 12px;
}
@media (min-width: 1024px) {
  .ops-qv10-tabs {
    min-width: 310px;
    flex: 0 0 auto;
  }
}
.ops-qv10-tab {
  border: 0;
  background: transparent;
  color: #475569;
  font-size: 13.5px;
  font-weight: 700;
  padding: 9px 12px;
  border-radius: 9px;
  cursor: pointer;
  min-height: 40px;
  white-space: nowrap;
}
.ops-qv10-tab.is-active,
.ops-qv10-tab[aria-selected="true"] {
  background: #0F5E4D;
  color: #FFFFFF;
  box-shadow: 0 1px 3px rgba(15, 94, 77, 0.22);
}
.ops-qv10-code-bar {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 6px;
  flex: 1 1 auto;
  min-width: 0;
}
.ops-qv10-code-input-wrap {
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1 1 140px;
  min-width: 0;
}
.ops-qv10-btn-find {
  border: 0;
  background: #A91D3A;
  color: #FFFFFF;
  font-size: 12.5px;
  font-weight: 700;
  padding: 0 12px;
  height: 38px;
  border-radius: 10px;
  cursor: pointer;
  white-space: nowrap;
  flex: 0 0 auto;
}
.ops-qv10-btn-find:disabled { opacity: 0.55; cursor: not-allowed; }
.ops-qv10-attach-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
  color: #374151;
  cursor: pointer;
  min-height: 38px;
  white-space: nowrap;
  flex: 0 0 auto;
}
.ops-qv10-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
  align-items: start;
}
@media (min-width: 1024px) {
  .ops-qv10-layout {
    grid-template-columns: minmax(0, 1.65fr) minmax(300px, 0.95fr);
    gap: 10px;
  }
}
.ops-qv10-col {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}
.ops-qv10-card {
  background: #FFFFFF;
  border: 1px solid #E5E4DF;
  border-radius: 14px;
  padding: 10px 12px;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.03);
}
@media (max-width: 767px) {
  .ops-qv10-card {
    padding: 8px;
  }
}
.ops-qv10-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}
.ops-qv10-card-title-wrap {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.ops-qv10-card-title {
  margin: 0;
  font-size: 16px;
  font-weight: 800;
  color: #111827;
}
.ops-qv10-nights-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  border-radius: 999px;
  background: #E8F5F0;
  color: #0F5E4D;
  font-size: 12px;
  font-weight: 700;
}
.ops-qv10-link-crimson {
  border: 0;
  background: transparent;
  color: #A91D3A;
  font-size: 13px;
  font-weight: 700;
  padding: 4px 2px;
  cursor: pointer;
  white-space: nowrap;
}
.ops-qv10-link-crimson:hover { text-decoration: underline; }
.ops-qv10-link-crimson:disabled { opacity: 0.45; cursor: not-allowed; }
.ops-qv10-cust-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  margin-bottom: 10px;
}
.ops-qv10-cust-grid [data-guest-rep-field="true"] {
  grid-column: 1 / -1;
}
.ops-qv10-cust-grid [data-customer-picker][hidden] {
  display: none !important;
}
.ops-qv10-shell .ops-customer-source-select {
  background: #E8F3EC !important;
  border: 1px solid #8EBCA7 !important;
  color: #164637 !important;
  font-weight: 700 !important;
}
.ops-qv10-shell .ops-customer-source-select.is-empty {
  background: #FFFFFF !important;
  border-color: #D1D5DB !important;
  color: #6B7280 !important;
  font-weight: 500 !important;
}
.ops-qv10-shell .ops-customer-source-hint {
  font-size: 12px;
  font-weight: 600;
  color: #B45309;
  margin: 2px 0 0;
}
.ops-qv10-shell .ops-qv10-mobile-send-email-btn {
  width: 100%;
  margin-top: 8px;
  min-height: 40px;
  border: 1px solid #D1D5DB;
  border-radius: 10px;
  background: #FFFFFF;
  color: #9B1D3D;
  font-size: 13.5px;
  font-weight: 700;
  cursor: pointer;
}
.ops-qv10-shell .ops-qv10-mobile-send-email-btn:hover:not(:disabled) {
  background: #FDF2F6;
  border-color: #E5B4C5;
}
.ops-qv10-shell .ops-qv10-mobile-send-email-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.ops-qv10-shell .ops-qv10-inline-qr-trigger {
  background: #1B4D3E;
  border: 1px solid #1B4D3E;
  color: #FFFFFF;
  border-radius: 10px;
  padding: 7px 16px;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
}
.ops-qv10-shell .ops-qv10-inline-qr-trigger:hover:not(:disabled) {
  background: #133A2E;
}
.ops-qv10-shell .ops-qv10-inline-qr-trigger:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.ops-qv10-shell .ops-v58-metric-profit-box {
  background: #E6F2EC;
  border: 1px solid #C5DDD0;
  border-radius: 10px;
  padding: 6px 10px;
}
@media (min-width: 1024px) {
  .ops-qv10-cust-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
.ops-qv10-pax-row {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
  margin-bottom: 8px;
}
.ops-qv10-stepper {
  display: flex;
  align-items: center;
  border: 1px solid #D1D5DB;
  border-radius: 10px;
  background: #FFFFFF;
  overflow: hidden;
  min-height: 40px;
}
.ops-qv10-step-btn {
  border: 0;
  background: #F9FAFB;
  color: #374151;
  width: 28px;
  min-height: 38px;
  font-size: 15px;
  font-weight: 700;
  cursor: pointer;
  flex: 0 0 auto;
  padding: 0;
}
.ops-qv10-step-btn:hover { background: #F3F4F6; }
.ops-qv10-stepper input {
  border: 0 !important;
  box-shadow: none !important;
  text-align: center;
  width: 100%;
  min-width: 0;
  padding: 4px 2px !important;
  min-height: 38px;
  font-size: 14px;
  font-weight: 700;
  background: transparent;
}
.ops-qv10-ages-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin-top: 6px;
}
@media (min-width: 1024px) {
  .ops-qv10-ages-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
.ops-qv10-type-code-row {
  display: grid;
  grid-template-columns: minmax(0, 62fr) minmax(0, 38fr);
  gap: 10px;
  margin-bottom: 10px;
  align-items: start;
}
.ops-qv10-supplier-row,
.ops-qv10-date-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  margin-bottom: 10px;
}
.ops-qv10-room-box {
  background: transparent;
  border: 0;
  padding: 0;
  border-radius: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.ops-qv10-room-box + .ops-qv10-room-box {
  padding-top: 10px;
  border-top: 1px dashed #E5E7EB;
}
.ops-qv10-bed-single-row {
  display: grid;
  grid-template-columns: minmax(62px, 0.72fr) minmax(88px, 1fr) minmax(116px, 1.28fr);
  gap: 6px;
  align-items: end;
}
.ops-qv10-bed-single-row .ops-input,
.ops-qv10-bed-single-row .ops-select {
  min-width: 0;
  width: 100%;
  padding-left: 8px;
  padding-right: 8px;
}
.ops-qv10-bed-single-row .ops-qv10-room-qty-col input {
  text-align: center;
}
.ops-qv10-bed-multi-total {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.ops-qv10-desktop-total-inline {
  display: none;
}
@media (min-width: 1024px) {
  .ops-qv10-room-box.is-single-bed-row {
    display: grid;
    grid-template-columns: minmax(168px, 2.15fr) 64px minmax(88px, 0.85fr) minmax(112px, 1.05fr) minmax(104px, 1fr) minmax(104px, 1fr);
    column-gap: 8px;
    row-gap: 6px;
    align-items: end;
  }
  .ops-qv10-room-box.is-single-bed-row > .ops-qv10-room-name-wrap,
  .ops-qv10-room-box.is-single-bed-row > [data-bed-config-table="true"],
  .ops-qv10-room-box.is-single-bed-row [data-bed-rows-host="true"],
  .ops-qv10-room-box.is-single-bed-row .ops-qv10-bed-single-row,
  .ops-qv10-room-box.is-single-bed-row > [data-quick-sell-block],
  .ops-qv10-room-box.is-single-bed-row .ops-qv10-price-grid {
    display: contents !important;
  }
  .ops-qv10-room-box.is-single-bed-row .ops-qv10-room-name-col { grid-column: 1; }
  .ops-qv10-room-box.is-single-bed-row .ops-qv10-room-qty-col { grid-column: 2; }
  .ops-qv10-room-box.is-single-bed-row .ops-qv10-bed-type-col { grid-column: 3; }
  .ops-qv10-room-box.is-single-bed-row .ops-qv10-extrabed-col { grid-column: 4; }
  .ops-qv10-room-box.is-single-bed-row .ops-qv10-sell-col { grid-column: 5; }
  .ops-qv10-room-box.is-single-bed-row .ops-qv10-net-col { grid-column: 6; }
  .ops-qv10-room-box.is-single-bed-row [data-room-qty-error],
  .ops-qv10-room-box.is-single-bed-row [data-bed-configs-error],
  .ops-qv10-room-box.is-single-bed-row [data-bed-split-summary],
  .ops-qv10-room-box.is-single-bed-row [data-sell-badge],
  .ops-qv10-room-box.is-single-bed-row [data-ops-program-wrap],
  .ops-qv10-room-box.is-single-bed-row [data-sell-error],
  .ops-qv10-room-box.is-single-bed-row [data-net-error],
  .ops-qv10-room-box.is-single-bed-row [data-sell-breakdown],
  .ops-qv10-room-box.is-single-bed-row [data-sell-line-total],
  .ops-qv10-room-box.is-single-bed-row [data-sell-stale],
  .ops-qv10-room-box.is-single-bed-row .ops-qv10-room-foot-actions,
  .ops-qv10-room-box.is-single-bed-row .ops-qv10-inline-actions {
    grid-column: 1 / -1;
  }
  .ops-qv10-room-box.is-single-bed-row.is-sole-room-line [data-room-calc-line="true"],
  .ops-qv10-room-box.is-single-bed-row.is-sole-room-line [data-sell-breakdown="true"] {
    display: none !important;
  }
  .ops-qv10-desktop-total-inline {
    display: inline-flex;
    align-items: center;
    gap: 12px;
    margin-left: auto;
    font-size: 12.5px;
    color: #475569;
    white-space: nowrap;
  }
  .ops-qv10-desktop-total-inline strong {
    font-size: 14px;
    font-weight: 800;
    color: #0F172A;
  }
}
.ops-qv10-calc-pill {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  border-radius: 10px;
  background: #ECF7F2;
  border: 1px solid #CDE8DD;
  color: #0F5E4D;
  font-size: 13px;
  font-weight: 700;
}
.ops-qv10-inline-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 14px;
  padding: 6px 0 2px;
  margin-top: 2px;
}
.ops-qv10-inline-actions-left {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 14px;
}
.ops-qv10-panel {
  border: 1px solid #E5E7EB;
  border-radius: 12px;
  background: #FAFAF9;
  padding: 12px;
  margin-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.ops-qv10-preset-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}
@media (max-width: 480px) {
  .ops-qv10-preset-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
.ops-qv10-preset-btn {
  border: 1px solid #D1D5DB;
  background: #FFFFFF;
  color: #1F2937;
  border-radius: 9px;
  padding: 8px 10px;
  font-size: 12.5px;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
}
.ops-qv10-preset-btn.is-selected {
  border-color: #0F5E4D;
  background: #ECF7F2;
  color: #0F5E4D;
  font-weight: 700;
}
.ops-qv10-surcharge-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 9px 10px;
  border: 1px solid #E5E7EB;
  border-radius: 10px;
  background: #FFFFFF;
}
.ops-qv10-voucher-item {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  padding: 9px 10px;
  border: 1px solid #E5E7EB;
  border-radius: 10px;
  background: #FFFFFF;
  cursor: pointer;
}
.ops-qv10-voucher-item.is-checked {
  border-color: #0F5E4D;
  background: #F0FAF6;
}
.ops-qv10-voucher-banner {
  padding: 9px 11px;
  border-radius: 10px;
  background: #ECF7F2;
  border: 1px solid #BFE3D5;
  color: #0F5E4D;
  font-size: 12.5px;
}
.ops-qv10-summary-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  font-size: 13.5px;
  color: #374151;
}
.ops-qv10-summary-total {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 10px;
  background: #ECF7F2;
  color: #0F5E4D;
  margin-top: 6px;
}
.ops-qv10-btn-primary {
  border: 0;
  background: #0F5E4D;
  color: #FFFFFF;
  font-size: 14px;
  font-weight: 700;
  border-radius: 12px;
  padding: 11px 14px;
  min-height: 44px;
  cursor: pointer;
  width: 100%;
}
.ops-qv10-btn-primary:hover { background: #0C4E40; }
.ops-qv10-btn-primary:disabled { opacity: 0.55; cursor: not-allowed; }
.ops-qv10-btn-secondary {
  border: 1px solid #CBD5E1;
  background: #FFFFFF;
  color: #0F172A;
  font-size: 14px;
  font-weight: 700;
  border-radius: 12px;
  padding: 11px 14px;
  min-height: 44px;
  cursor: pointer;
  width: 100%;
}
.ops-qv10-btn-secondary:disabled { opacity: 0.55; cursor: not-allowed; }
.ops-qv10-actions-stack {
  display: grid;
  grid-template-columns: minmax(108px, 0.85fr) minmax(0, 1.5fr);
  gap: 8px;
  margin-top: 10px;
}
@media (min-width: 1024px) {
  .ops-qv10-actions-stack {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .ops-qv10-actions-stack [data-action="save-and-email"] { order: 1; }
  .ops-qv10-actions-stack [data-action="save-only"] { order: 2; }
}
.ops-qv10-catalog-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}
.ops-qv10-catalog-chip {
  border: 1px solid #CBD5E1;
  background: #F8FAFC;
  color: #0F172A;
  border-radius: 999px;
  padding: 4px 10px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.ops-qv10-catalog-chip:hover {
  border-color: #0F5E4D;
  color: #0F5E4D;
  background: #ECF7F2;
}
.ops-sup-input-wrap {
  position: relative;
  display: flex;
  align-items: center;
  width: 100%;
}
.ops-sup-input-wrap > input {
  width: 100%;
  padding-right: 34px;
}
.ops-sup-clear-btn {
  position: absolute;
  right: 8px;
  top: 50%;
  transform: translateY(-50%);
  width: 24px;
  height: 24px;
  border: 0;
  border-radius: 999px;
  background: #E5E7EB;
  color: #374151;
  font-size: 15px;
  font-weight: 700;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  cursor: pointer;
  z-index: 2;
}
.ops-sup-clear-btn:hover {
  background: #D1D5DB;
  color: #111827;
}
.ops-sup-clear-btn[hidden] {
  display: none !important;
}

/* v6.11.58 — Desktop 1-row Horizontal Layout, Mobile 4-col with Số đêm *, Inline + Thêm dịch vụ & Uncollapsed To/CC */
.ops-qv10-shell.ops-v58-quick {
  max-width: 1340px;
}
.ops-qv10-shell.ops-v58-quick .ops-req-star {
  color: #DC2626;
  font-weight: 700;
  margin-left: 2px;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-topbar-right {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: nowrap;
  flex-shrink: 0;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-req-legend {
  color: #B91C1C;
  font-size: 12.5px;
  font-weight: 600;
  white-space: nowrap;
}
.ops-qv10-shell.ops-v58-quick .ops-label {
  justify-content: flex-start !important;
  gap: 4px;
}
.ops-qv10-shell.ops-v58-quick .ops-qv10-layout {
  display: flex !important;
  flex-direction: column;
  align-items: stretch !important;
  gap: 8px;
  width: 100%;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-services-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-svc-num {
  display: none;
}
.ops-qv10-shell.ops-v58-quick[data-multi-service="true"] .ops-v58-svc-num {
  display: inline;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-svc-pax {
  display: none;
  color: #64748B;
  font-size: 12.5px;
  font-weight: 500;
  white-space: nowrap;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-svc-head-actions {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-desktop-only {
  display: none;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-icon-btn {
  border: 0;
  background: transparent;
  color: #475569;
  width: 28px;
  height: 28px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-icon-btn:hover {
  background: #F1F5F9;
  color: #0F172A;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-svc-remove-btn {
  border: 0;
  background: transparent;
  color: #94A3B8;
  width: 28px;
  height: 28px;
  border-radius: 8px;
  font-size: 18px;
  font-weight: 700;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-svc-remove-btn:hover {
  background: #FEE2E2;
  color: #B91C1C;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-verified-meta {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: #0F5E4D;
  font-size: 12px;
  font-weight: 600;
  margin-top: 3px;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-room-head {
  display: none;
}
.ops-qv10-shell.ops-v58-quick .ops-qv10-bed-single-row {
  display: grid;
  grid-template-columns: minmax(48px, 0.62fr) minmax(56px, 0.72fr) minmax(80px, 1fr) minmax(98px, 1.24fr);
  gap: 6px;
  align-items: end;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-room-nights-input {
  background: #EDF8F2 !important;
  border: 1.5px solid #86CBB0 !important;
  color: #0F5E4D !important;
  font-weight: 700 !important;
  text-align: center !important;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-room-nights-input[aria-invalid="true"] {
  background: #FEF2F2 !important;
  border-color: #DC2626 !important;
  color: #B91C1C !important;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-room-amount-col,
.ops-qv10-shell.ops-v58-quick .ops-v58-room-del-col {
  display: none;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-room-del-btn {
  border: 0;
  background: transparent;
  color: #64748B;
  width: 26px;
  height: 26px;
  border-radius: 6px;
  font-size: 16px;
  font-weight: 700;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-room-del-btn:hover:not(:disabled) {
  background: #FEE2E2;
  color: #B91C1C;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-room-del-btn:disabled {
  opacity: 0.35;
  cursor: default;
}
.ops-qv10-shell.ops-v58-quick .ops-qv10-desktop-total-inline {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px solid #F1F5F9;
  font-size: 13px;
  color: #64748B;
}
.ops-qv10-shell.ops-v58-quick .ops-qv10-desktop-total-inline strong {
  font-size: 17px;
  font-weight: 800;
  color: #0F5E4D;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-add-service-btn {
  width: 100%;
  min-height: 44px;
  padding: 10px 16px;
  border-radius: 10px;
  border: 1px solid #134E3A;
  background: #134E3A;
  color: #FFFFFF;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-add-service-btn:hover:not(:disabled) {
  background: #0E3B2C;
  border-color: #0E3B2C;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-add-service-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-email-note-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  align-items: start;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-email-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-svc-email-strip {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px dashed #E5E7EB;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-internal-note-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-summary-metrics {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 12px;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-metric {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-metric-label {
  font-size: 12px;
  font-weight: 600;
  color: #64748B;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-metric-val {
  font-size: 16px;
  font-weight: 800;
  color: #111827;
  word-break: break-word;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-metric-crimson {
  color: #A91D3A;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-metric-teal {
  color: #0F5E4D;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-summary-footer {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid #ECEAE4;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-footer-note {
  font-size: 12px;
  color: #64748B;
  margin: 0;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-actions-row {
  display: grid;
  grid-template-columns: auto minmax(96px, 0.9fr) minmax(0, 1.45fr);
  gap: 8px;
  align-items: center;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-btn-cancel {
  border: 1px solid #CBD5E1;
  background: #FFFFFF;
  color: #334155;
  font-size: 13.5px;
  font-weight: 700;
  border-radius: 12px;
  padding: 10px 16px;
  min-height: 44px;
  cursor: pointer;
  white-space: nowrap;
}
.ops-qv10-shell.ops-v58-quick .ops-v58-btn-cancel:hover {
  background: #F8FAFC;
}
.ops-qv10-shell.ops-v58-quick .ops-v64-qr-col {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  justify-content: flex-end;
}
.ops-qv10-shell.ops-v58-quick .ops-v64-email-main-col,
.ops-qv10-shell.ops-v58-quick .ops-v64-supplier-note-col {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.ops-qv10-shell.ops-v58-quick .ops-email-title-group {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex-wrap: nowrap;
}
.ops-qv10-shell.ops-v58-quick .ops-email-status-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.3;
  white-space: nowrap;
  flex-shrink: 0;
  background: #F1F5F9;
  color: #64748B;
  border: 1px solid #E2E8F0;
}
.ops-qv10-shell.ops-v58-quick .ops-email-status-pill.is-verified {
  background: #E6F4EC;
  color: #0F5E4D;
  border-color: #C5E2D2;
}
.ops-qv10-shell.ops-v58-quick .ops-email-status-pill.is-manual {
  background: #FEF3C7;
  color: #B45309;
  border-color: #FDE68A;
}
.ops-qv10-shell.ops-v58-quick .ops-email-status-pill[hidden] {
  display: none !important;
}
@media (min-width: 1024px) {
  .ops-view-host.is-wide-order-form,
  .ops-view-host:has(.ops-quick-wrap),
  .ops-view-host:has(.ops-qv10-shell) {
    max-width: 1360px !important;
  }
  .ops-qv10-shell.ops-v58-quick,
  .ops-quick-wrap {
    max-width: 1340px !important;
    width: 100%;
    padding: 0 0 4px;
  }
  .ops-qv10-shell.ops-v58-quick .ops-qv10-topbar {
    margin-bottom: 2px;
  }
  .ops-qv10-shell.ops-v58-quick .ops-qv9-title {
    color: #134E3A;
    font-size: 19px;
    font-weight: 800;
    line-height: 1.2;
  }
  .ops-qv10-shell.ops-v58-quick > .ops-card {
    background: transparent !important;
    border: 0 !important;
    box-shadow: none !important;
    padding: 0 !important;
  }
  .ops-qv10-shell.ops-v58-quick .ops-qv10-controls-bar {
    background: #FFFFFF;
    border: 1px solid #E5E4DF;
    border-radius: 10px;
    padding: 4px 10px;
    margin-bottom: 4px;
    box-shadow: 0 1px 2px rgba(15, 23, 42, 0.03);
  }
  .ops-qv10-shell.ops-v58-quick .ops-qv10-layout,
  .ops-qv10-shell.ops-v58-quick .ops-v58-services-list {
    gap: 4px;
  }
  .ops-qv10-shell.ops-v58-quick .ops-qv10-card {
    padding: 5px 11px;
    border-radius: 11px;
  }
  .ops-qv10-shell.ops-v58-quick .ops-qv10-card-head {
    margin-bottom: 3px;
  }
  .ops-qv10-shell.ops-v58-quick .ops-input,
  .ops-qv10-shell.ops-v58-quick .ops-select,
  .ops-qv10-shell.ops-v58-quick .tt-drp-trigger {
    height: 30px;
    min-height: 30px;
    padding: 2px 10px;
    line-height: 1.25;
    box-sizing: border-box;
    font-size: 13px;
  }
  .ops-qv10-shell.ops-v58-quick .ops-form-stack {
    gap: 0 !important;
  }
  .ops-qv10-shell.ops-v58-quick .ops-qv9-room-summary {
    display: none !important;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-svc-foot-right-sub,
  .ops-qv10-shell.ops-v58-quick .ops-v58-room-count-sub {
    display: none;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-add-service-btn {
    min-height: 30px;
    padding: 3px 12px;
  }
  .ops-qv10-shell.ops-v58-quick .ops-qv10-controls-bar {
    padding: 3px 10px;
    margin-bottom: 4px;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-summary-metrics {
    padding: 0;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-metric-profit-box,
  .ops-qv10-shell.ops-v58-quick .ops-v58-metric-total-box {
    padding: 4px 10px !important;
  }
  .ops-qv10-shell.ops-v58-quick .ops-qv10-tabs {
    background: transparent;
    padding: 0;
    gap: 8px;
    min-width: 300px;
  }
  .ops-qv10-shell.ops-v58-quick .ops-qv10-tab {
    border: 1px solid #DCDAD4;
    background: #FFFFFF;
    color: #1F2937;
    min-height: 32px;
    padding: 4px 14px;
    border-radius: 9px;
  }
  .ops-qv10-shell.ops-v58-quick .ops-qv10-tab.is-active,
  .ops-qv10-shell.ops-v58-quick .ops-qv10-tab[aria-selected="true"] {
    background: #134E3A;
    border-color: #134E3A;
    color: #FFFFFF;
  }
  .ops-qv10-shell.ops-v58-quick .ops-qv10-btn-find {
    background: #9B1D3D;
    border-radius: 9px;
    padding: 0 18px;
    height: 34px;
  }
  .ops-qv10-shell.ops-v58-quick .ops-qv10-card-title {
    color: #134E3A;
  }
  .ops-qv10-shell.ops-v58-quick .ops-qv10-link-crimson {
    color: #9B1D3D;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-svc-num {
    display: inline;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-svc-pax {
    display: inline-flex;
    align-items: center;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-desktop-only {
    display: inline-flex;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-cust-row {
    display: grid;
    grid-template-columns: minmax(96px, 0.88fr) minmax(126px, 1.2fr) minmax(136px, 1.32fr) minmax(104px, 0.96fr) minmax(130px, 1.22fr) minmax(114px, 0.92fr) minmax(114px, 0.92fr) minmax(114px, 0.92fr);
    gap: 10px;
    align-items: end;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-cust-row > .ops-qv10-cust-grid,
  .ops-qv10-shell.ops-v58-quick .ops-v58-cust-row > .ops-qv10-pax-row {
    display: contents !important;
  }
  .ops-qv10-shell.ops-v58-quick .ops-qv10-cust-grid [data-guest-rep-field="true"] {
    grid-column: auto;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-cust-row .ops-qv10-stepper {
    min-width: 112px;
    height: 34px;
    min-height: 34px;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-cust-row .ops-qv10-step-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    min-width: 32px;
    min-height: 32px;
    height: 32px;
    font-size: 16px;
    font-weight: 700;
    padding: 0;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-cust-row .ops-qv10-stepper input {
    min-width: 36px;
    min-height: 32px;
    height: 32px;
    font-size: 14px;
    font-weight: 700;
    -moz-appearance: textfield;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-cust-row .ops-qv10-stepper input::-webkit-inner-spin-button,
  .ops-qv10-shell.ops-v58-quick .ops-v58-cust-row .ops-qv10-stepper input::-webkit-outer-spin-button {
    -webkit-appearance: none;
    margin: 0;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-svc-meta {
    display: grid;
    grid-template-columns: minmax(124px, 0.92fr) minmax(250px, 2.35fr) minmax(210px, 1.85fr) minmax(135px, 1.1fr);
    gap: 10px;
    align-items: start;
    margin-bottom: 6px;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-svc-meta > .ops-qv10-type-code-row,
  .ops-qv10-shell.ops-v58-quick .ops-v58-svc-meta > .ops-qv10-supplier-row,
  .ops-qv10-shell.ops-v58-quick .ops-v58-svc-meta > .ops-qv10-date-row {
    display: contents !important;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-svc-meta .ops-qv10-type-field { grid-column: 1; grid-row: 1; }
  .ops-qv10-shell.ops-v58-quick .ops-v58-svc-meta .ops-v58-sup-field { grid-column: 2; grid-row: 1; }
  .ops-qv10-shell.ops-v58-quick .ops-v58-svc-meta .ops-v58-date-field { grid-column: 3; grid-row: 1; }
  .ops-qv10-shell.ops-v58-quick .ops-v58-svc-meta .ops-qv10-code-field { grid-column: 4; grid-row: 1; }
  .ops-qv10-shell.ops-v58-quick .ops-v58-room-head {
    display: grid;
    grid-template-columns: minmax(165px, 2.1fr) 78px 72px minmax(92px, 0.9fr) minmax(112px, 1.05fr) minmax(108px, 1.05fr) minmax(104px, 1.05fr) minmax(100px, 0.95fr) 28px;
    gap: 8px;
    padding: 4px 10px;
    background: #F4F3EF;
    border-radius: 8px;
    border-bottom: 0;
    margin-bottom: 4px;
    font-size: 12px;
    font-weight: 700;
    color: #475569;
    align-items: center;
    white-space: nowrap;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-add-service-btn {
    min-height: 34px;
    padding: 6px 12px;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-room-head .ops-v58-rh-right {
    text-align: right;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-room-head .ops-v58-rh-center {
    text-align: center;
  }
  .ops-qv10-shell.ops-v58-quick .ops-qv10-room-box.is-single-bed-row {
    display: grid;
    grid-template-columns: minmax(165px, 2.1fr) 78px 72px minmax(92px, 0.9fr) minmax(112px, 1.05fr) minmax(108px, 1.05fr) minmax(104px, 1.05fr) minmax(100px, 0.95fr) 28px;
    column-gap: 8px;
    row-gap: 6px;
    align-items: center;
  }
  .ops-qv10-shell.ops-v58-quick .ops-qv10-room-box.is-single-bed-row + .ops-qv10-room-box {
    padding-top: 6px;
    border-top: 0;
  }
  .ops-qv10-shell.ops-v58-quick .ops-qv10-room-box.is-single-bed-row .ops-qv10-room-name-col { grid-column: 1; }
  .ops-qv10-shell.ops-v58-quick .ops-qv10-room-box.is-single-bed-row .ops-qv10-room-qty-col { grid-column: 2; }
  .ops-qv10-shell.ops-v58-quick .ops-qv10-room-box.is-single-bed-row .ops-v58-room-nights-col { grid-column: 3; }
  .ops-qv10-shell.ops-v58-quick .ops-qv10-room-box.is-single-bed-row .ops-qv10-bed-type-col { grid-column: 4; }
  .ops-qv10-shell.ops-v58-quick .ops-qv10-room-box.is-single-bed-row .ops-qv10-extrabed-col { grid-column: 5; }
  .ops-qv10-shell.ops-v58-quick .ops-qv10-room-box.is-single-bed-row .ops-qv10-sell-col { grid-column: 6; }
  .ops-qv10-shell.ops-v58-quick .ops-qv10-room-box.is-single-bed-row .ops-qv10-net-col { grid-column: 7; }
  .ops-qv10-shell.ops-v58-quick .ops-qv10-room-box.is-single-bed-row .ops-v58-room-amount-col {
    display: block;
    grid-column: 8;
    text-align: right;
    font-size: 14px;
    font-weight: 800;
    color: #111827;
    white-space: nowrap;
  }
  .ops-qv10-shell.ops-v58-quick .ops-qv10-room-box.is-single-bed-row .ops-v58-room-del-col {
    display: flex;
    grid-column: 9;
    justify-content: center;
    align-items: center;
  }
  .ops-qv10-shell.ops-v58-quick .ops-qv10-room-box.is-single-bed-row .ops-qv10-room-name-col > div:first-child,
  .ops-qv10-shell.ops-v58-quick .ops-qv10-room-box.is-single-bed-row .ops-qv10-room-name-col > label,
  .ops-qv10-shell.ops-v58-quick .ops-qv10-room-box.is-single-bed-row .ops-qv10-room-name-col > .ops-label,
  .ops-qv10-shell.ops-v58-quick .ops-qv10-room-box.is-single-bed-row .ops-qv10-room-qty-col > label,
  .ops-qv10-shell.ops-v58-quick .ops-qv10-room-box.is-single-bed-row .ops-v58-room-nights-col > label,
  .ops-qv10-shell.ops-v58-quick .ops-qv10-room-box.is-single-bed-row .ops-qv10-bed-type-col > label,
  .ops-qv10-shell.ops-v58-quick .ops-qv10-room-box.is-single-bed-row .ops-qv10-extrabed-col > label,
  .ops-qv10-shell.ops-v58-quick .ops-qv10-room-box.is-single-bed-row .ops-qv10-sell-col > label,
  .ops-qv10-shell.ops-v58-quick .ops-qv10-room-box.is-single-bed-row .ops-qv10-net-col > label {
    display: none !important;
  }
  .ops-qv10-shell.ops-v58-quick .ops-qv10-room-box.is-single-bed-row [data-room-calc-line="true"],
  .ops-qv10-shell.ops-v58-quick .ops-qv10-room-box.is-single-bed-row [data-sell-breakdown="true"],
  .ops-qv10-shell.ops-v58-quick .ops-qv10-room-box.is-single-bed-row .ops-qv10-room-foot-actions {
    display: none !important;
  }
  .ops-qv10-shell.ops-v58-quick .ops-qv10-desktop-total-inline {
    display: inline-flex;
    width: auto;
    margin-top: 0;
    padding-top: 0;
    border-top: 0;
    margin-left: auto;
    gap: 14px;
    font-size: 13px;
  }
  .ops-qv10-shell.ops-v58-quick .ops-qv10-desktop-total-inline strong {
    font-size: 14.5px;
    color: #111827;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-email-note-row {
    width: 100%;
    display: grid;
    grid-template-columns: minmax(420px, 1.9fr) minmax(240px, 1fr) minmax(240px, 1fr);
    gap: 10px;
    align-items: stretch;
    background: #FFFFFF;
    border: 1px solid #E5E4DF;
    border-radius: 12px;
    padding: 6px 12px;
    box-shadow: 0 1px 2px rgba(15, 23, 42, 0.03);
    box-sizing: border-box;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-email-note-row > [data-qv10-card="email-supplier"],
  .ops-qv10-shell.ops-v58-quick .ops-v58-email-note-row > [data-qv10-card="email-supplier"] > .ops-field {
    display: contents !important;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v64-email-main-col {
    grid-column: 1;
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v64-email-main-col .ops-qv10-card-head {
    margin-bottom: 0;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v64-supplier-note-col {
    grid-column: 2;
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v64-supplier-note-col > .ops-label {
    margin: 0 !important;
    font-size: 14px;
    font-weight: 800;
    color: #134E3A;
    line-height: 1.3;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v64-supplier-note-col textarea {
    flex: 1 1 auto;
    min-height: 36px;
    height: 36px;
    padding: 4px 10px;
    font-size: 13px;
    border-color: #EED4DC;
    background: #FDFBFC;
    resize: vertical;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-internal-note-card {
    grid-column: 3;
    background: transparent !important;
    border: 0 !important;
    border-radius: 0 !important;
    padding: 0 !important;
    box-shadow: none !important;
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-internal-note-card .ops-qv10-card-head {
    margin-bottom: 0 !important;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-internal-note-card .ops-qv10-card-title {
    font-size: 14px;
    font-weight: 800;
    color: #134E3A;
    line-height: 1.3;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-internal-note-card [data-action="toggle-internal-note"] {
    display: none;
  }
  #tt-ops-root .ops-qv10-shell.ops-v58-quick .ops-v58-internal-note-card textarea[data-field="internalNote"][hidden],
  .ops-qv10-shell.ops-v58-quick .ops-v58-internal-note-card textarea[data-field="internalNote"][hidden] {
    display: block !important;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-internal-note-card textarea {
    flex: 1 1 auto;
    min-height: 36px;
    height: 36px;
    padding: 4px 10px;
    font-size: 13px;
    background: #F9FAFB;
    border-color: #E2E5E9;
    resize: vertical;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-email-grid {
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-email-grid [data-email-row="to"],
  .ops-qv10-shell.ops-v58-quick .ops-v58-email-grid [data-email-row="cc"] {
    display: grid;
    grid-template-columns: 42px minmax(0, 1fr);
    align-items: center;
    gap: 8px;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-email-grid [data-email-row="to"] .ops-room-label-row,
  .ops-qv10-shell.ops-v58-quick .ops-v58-email-grid [data-email-row="cc"] .ops-label {
    margin: 0;
  }
  .ops-qv10-shell.ops-v58-quick .ops-qv10-mobile-send-email-btn {
    display: none;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-svc-email-strip {
    grid-template-columns: minmax(0, 1fr);
    gap: 6px;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-summary-metrics {
    grid-template-columns: minmax(115px, 1fr) minmax(85px, 0.78fr) minmax(135px, 1.15fr) minmax(125px, 1.1fr) minmax(120px, 1.05fr) minmax(150px, 1.25fr) minmax(145px, 1.15fr);
    gap: 12px;
    align-items: center;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-summary-metrics.is-no-payable {
    grid-template-columns: minmax(115px, 1fr) minmax(85px, 0.78fr) minmax(135px, 1.15fr) minmax(125px, 1.1fr) minmax(150px, 1.25fr) minmax(145px, 1.15fr);
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-metric-crimson {
    color: #9B1D3D;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-metric-profit-box {
    background: #E6F4EC;
    border: 1px solid #C5E2D2;
    border-radius: 10px;
    padding: 6px 12px;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-metric-profit-box .ops-v58-metric-val {
    color: #134E3A;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v64-qr-col {
    grid-column: auto;
    justify-content: flex-end;
    align-items: stretch;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v64-qr-col .ops-qv10-inline-qr-trigger {
    width: 100%;
    min-height: 34px;
    padding: 4px 14px;
    background: #134E3A;
    border-color: #134E3A;
    color: #FFFFFF;
    font-size: 14px;
    font-weight: 800;
    border-radius: 10px;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v64-qr-col .ops-qv10-inline-qr-trigger:hover:not(:disabled) {
    background: #0E3B2C;
    border-color: #0E3B2C;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-summary-card {
    padding: 5px 11px !important;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-summary-footer {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    margin-top: 2px;
    padding: 4px 2px 0;
    border-top: 0;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-actions-row {
    display: inline-flex;
    align-items: center;
    gap: 10px;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-actions-row .ops-v58-btn-cancel,
  .ops-qv10-shell.ops-v58-quick .ops-v58-actions-row .ops-qv10-btn-secondary,
  .ops-qv10-shell.ops-v58-quick .ops-v58-actions-row .ops-qv10-btn-primary {
    width: auto;
    min-width: 96px;
    min-height: 32px;
    padding: 4px 16px;
    border-radius: 10px;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-actions-row .ops-qv10-btn-primary {
    background: #134E3A;
  }
  .ops-qv10-shell.ops-v58-quick .ops-v58-actions-row .ops-qv10-btn-primary:hover:not(:disabled) {
    background: #0E3B2C;
  }
}
`;

function normalizeQuickBedType(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'twin') return 'Twin';
  if (s === 'king') return 'King';
  if (s === 'double') return 'Double';
  return 'Double';
}

function normalizeQuickCustomerMode(raw) {
  const u = foldQuickVi(raw).toUpperCase();
  if (
    u === 'CTV_AGENCY'
    || u === 'CTV/AGENCY'
    || u === 'CONG TAC VIEN/DAI LY'
    || u === 'CTV'
    || u === 'CONG TAC VIEN'
    || u === 'AGENCY'
    || u === 'DAI_LY'
    || u === 'DAILY'
    || u === 'DAI LY'
    || u === 'AGENT'
    || u === 'C'
    || u === 'D'
  ) {
    return 'CTV_AGENCY';
  }
  return 'RETAIL';
}

function normalizeQuickCustomerType(raw) {
  const u = foldQuickVi(raw).toUpperCase();
  if (u === 'AGENCY' || u === 'DAI_LY' || u === 'DAILY' || u === 'DAI LY' || u === 'AGENT' || u === 'D') return 'AGENCY';
  if (u === 'CTV' || u === 'CTV_AGENCY' || u === 'CTV/AGENCY' || u === 'CONG TAC VIEN' || u === 'CONG TAC VIEN/DAI LY' || u === 'C') return 'CTV';
  return 'RETAIL';
}

function formatQuickCustomerTypeLabel(raw) {
  const rawUpper = foldQuickVi(raw).toUpperCase();
  if (rawUpper === 'CTV_AGENCY' || rawUpper === 'CTV/AGENCY' || rawUpper === 'CONG TAC VIEN/DAI LY') {
    return 'Cộng tác viên/Đại lý';
  }
  const t = normalizeQuickCustomerType(raw);
  if (t === 'CTV') return 'Cộng tác viên';
  if (t === 'AGENCY') return 'Đại lý';
  return 'Khách lẻ';
}

function filterQuickCustomersByMode(rows, mode, qText = '') {
  const list = Array.isArray(rows) ? rows : [];
  const qFold = foldQuickVi(qText);
  const qDigits = String(qText || '').replace(/\D+/g, '');
  const qCode = String(qText || '').replace(/\s+/g, '').toUpperCase();
  const seen = new Set();
  const out = [];
  for (const c of list) {
    if (!c || typeof c !== 'object') continue;
    const cType = normalizeQuickCustomerType(c.customerType);
    if (mode === 'RETAIL' && cType !== 'RETAIL') continue;
    if (mode === 'CTV_AGENCY' && cType === 'RETAIL') continue;
    if (qFold) {
      const hay = foldQuickVi([
        c.aliasName,
        c.displayName,
        c.officialName,
        c.defaultGuestRepName,
        c.name,
        c.ctvName,
        c.companyName,
        c.email,
        c.customerId,
        c.id,
        c.profileCode,
        c.customerCode,
        c.ctvUid,
        ...(Array.isArray(c.legacyCustomerCodes) ? c.legacyCustomerCodes : [])
      ].filter(Boolean).join(' '));
      const phoneList = [
        String(c.phone || ''),
        ...(Array.isArray(c.phones) ? c.phones.map((p) => (typeof p === 'string' ? p : `${p?.raw || ''} ${p?.digits || ''}`)) : [])
      ].join(' ').replace(/\D+/g, '');
      const codeStr = [
        c.profileCode,
        c.customerCode,
        ...(Array.isArray(c.legacyCustomerCodes) ? c.legacyCustomerCodes : [])
      ].filter(Boolean).join(' ').toUpperCase();
      const textHit = hay.includes(qFold);
      const phoneHit = qDigits.length >= 3 && phoneList.includes(qDigits);
      const codeHit = qCode.length >= 2 && codeStr.includes(qCode);
      if (!textHit && !phoneHit && !codeHit) continue;
    }
    const key = String(c.customerId || c.id || c.profileCode || c.customerCode || `${c.name || c.ctvName || ''}_${c.phone || ''}`);
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    out.push(c);
  }
  return out;
}

function foldQuickVi(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim();
}

function formatQuickVnd(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}đ`;
}

export function normalizeSupplierCcSemicolonT30(rawCc, primaryTo = '') {
  return normalizeSupplierCcText(rawCc, primaryTo);
}

function parseQuickSupplierCc(raw, primaryTo = '') {
  const normalized = normalizeSupplierCcSemicolonT30(raw, primaryTo);
  if (!normalized) return [];
  return normalized
    .split('; ')
    .filter((clean) => clean && !MANDATORY_COMPANY_CC.includes(clean));
}

function ensureCommitStylesheet(doc) {
  const head = doc?.head || doc?.getElementsByTagName?.('head')?.[0];
  if (!head) return;
  if (!head.querySelector('link[data-tt-ops-css="ops-suppliers-commit"]') && !head.querySelector('link[href="./assets/ops-suppliers-commit.css"]')) {
    const link = doc.createElement('link');
    link.rel = 'stylesheet';
    link.href = './assets/ops-suppliers-commit.css';
    link.setAttribute('data-tt-ops-css', 'ops-suppliers-commit');
    head.appendChild(link);
  }
  if (!head.querySelector('link[data-tt-ops-css="ops-quick-v9"]') && !head.querySelector('link[href="./assets/ops-quick-v9.css"]')) {
    const linkV9 = doc.createElement('link');
    linkV9.rel = 'stylesheet';
    linkV9.href = './assets/ops-quick-v9.css';
    linkV9.setAttribute('data-tt-ops-css', 'ops-quick-v9');
    head.appendChild(linkV9);
  }
  if (!head.querySelector('style[data-tt-ops-css="ops-quick-v10"]')) {
    const style = doc.createElement('style');
    style.setAttribute('data-tt-ops-css', 'ops-quick-v10');
    style.textContent = V10_STYLE_TEXT;
    head.appendChild(style);
  }
}

function todayIsoPlus(days = 1) {
  const dt = new Date();
  dt.setDate(dt.getDate() + days);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getVnTodayIso() {
  return new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
}

function formatQuickVnDateTime(tsMs = Date.now()) {
  const ms = Number.isFinite(Number(tsMs)) ? Number(tsMs) : Date.now();
  const vn = new Date(ms + 7 * 3600000);
  const dd = String(vn.getUTCDate()).padStart(2, '0');
  const mm = String(vn.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = vn.getUTCFullYear();
  const hh = String(vn.getUTCHours()).padStart(2, '0');
  const mi = String(vn.getUTCMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${mi} (GMT+7)`;
}

function formatQuickDateVi(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim().slice(0, 10));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

function parseStrictRoomQty(raw) {
  const s = String(raw ?? '').trim();
  if (!s) {
    return { ok: false, value: 0, error: 'Số phòng phải là số nguyên lớn hơn 0.' };
  }
  if (!/^-?\d+$/.test(s)) {
    return { ok: false, value: 0, error: 'Số phòng phải là số nguyên lớn hơn 0 (không nhập số thập phân).' };
  }
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n <= 0) {
    return { ok: false, value: n, error: 'Số phòng phải lớn hơn 0.' };
  }
  return { ok: true, value: n, error: '' };
}

function parseStrictRoomNights(raw) {
  const s = String(raw ?? '').trim();
  if (!s) {
    return { ok: false, value: 0, error: 'Số đêm phải là số nguyên lớn hơn 0.' };
  }
  if (!/^-?\d+$/.test(s)) {
    return { ok: false, value: 0, error: 'Số đêm phải là số nguyên lớn hơn 0.' };
  }
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n <= 0) {
    return { ok: false, value: n, error: 'Số đêm phải lớn hơn 0.' };
  }
  return { ok: true, value: n, error: '' };
}

function resolveVerifiedSupplierEmailsV58(supplier) {
  if (!supplier || typeof supplier !== 'object') {
    return { verified: false, to: '', ccList: [], ccText: '', statusLabel: 'Chưa có email', emailGroup: 'missing_to' };
  }
  const normalizedSup = {
    ...supplier,
    bookingEmail: supplier.bookingEmail || supplier.verifiedEmail || '',
    bookingCcEmails: supplier.bookingCcEmails ?? supplier.bookingCcText ?? supplier.supplierCc ?? supplier.ccEmails ?? ''
  };
  return extractVerifiedSupplierEmails(normalizedSup);
}

function makeRequiredLabel(doc, text, required = false, extraCls = '') {
  const lbl = doc.createElement('label');
  lbl.className = extraCls ? `ops-label ${extraCls}` : 'ops-label';
  lbl.appendChild(doc.createTextNode(text));
  if (required) {
    const star = doc.createElement('span');
    star.className = 'ops-req-star';
    star.setAttribute('aria-hidden', 'true');
    star.textContent = ' *';
    lbl.appendChild(star);
  }
  return lbl;
}

function setLabelWithRequired(doc, lbl, text, required = false) {
  lbl.innerHTML = '';
  lbl.appendChild(doc.createTextNode(text));
  if (required) {
    const star = doc.createElement('span');
    star.className = 'ops-req-star';
    star.setAttribute('aria-hidden', 'true');
    star.textContent = ' *';
    lbl.appendChild(star);
  }
}

function makeVerifiedCheckSvg(doc) {
  const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', '13');
  svg.setAttribute('height', '13');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.5');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const pl = doc.createElementNS('http://www.w3.org/2000/svg', 'polyline');
  pl.setAttribute('points', '20 6 9 17 4 12');
  svg.appendChild(pl);
  return svg;
}

function makeMoreDotsSvg(doc) {
  const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'currentColor');
  svg.setAttribute('aria-hidden', 'true');
  for (const cx of ['5', '12', '19']) {
    const c = doc.createElementNS('http://www.w3.org/2000/svg', 'circle');
    c.setAttribute('cx', cx);
    c.setAttribute('cy', '12');
    c.setAttribute('r', '1.8');
    svg.appendChild(c);
  }
  return svg;
}

function extractQuickVnDateIso(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const ts = Date.parse(s);
  if (!Number.isFinite(ts)) return '';
  return new Date(ts + 7 * 3600000).toISOString().slice(0, 10);
}

function toPositiveVnd(raw) {
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function isCatalogSupplierRequired(serviceType) {
  return CATALOG_SUPPLIER_REQUIRED_TYPES.has(String(serviceType || 'hotel').trim().toLowerCase());
}

function getSurchargePresetMeta(categoryOrLabel) {
  const fold = foldQuickVi(categoryOrLabel);
  const found = QUICK_ORDER_SURCHARGE_PRESETS_V10.find((p) => foldQuickVi(p.label) === fold || p.id === categoryOrLabel);
  return found || QUICK_ORDER_SURCHARGE_PRESETS_V10[QUICK_ORDER_SURCHARGE_PRESETS_V10.length - 1];
}

function makeSurchargeEntry(init = {}, defaultNights = 1) {
  const preset = getSurchargePresetMeta(init.category || init.type || init.label || init.name || 'Trẻ em');
  const label = String(init.label ?? init.name ?? preset.label).trim() || preset.label;
  const qty = Math.max(1, Math.floor(Number(init.qty) || 1));
  const nights = Math.max(1, Math.floor(Number(init.nights ?? init.days ?? defaultNights) || 1));
  const rawSell = init.unitSell ?? init.sellPrice ?? init.amount;
  const unitSell = rawSell !== undefined && rawSell !== null && String(rawSell).trim() !== '' && Number.isFinite(Number(rawSell))
    ? Math.max(0, Math.round(Number(rawSell)))
    : 0;
  const rawNet = init.unitNet;
  const unitNet = rawNet !== undefined && rawNet !== null && String(rawNet).trim() !== '' && Number.isFinite(Number(rawNet))
    ? Math.max(0, Math.round(Number(rawNet)))
    : null;
  return {
    id: String(init.id || `sc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
    category: preset.label,
    qtyUnit: String(init.qtyUnit || preset.qtyUnit || 'đơn vị'),
    label,
    qty,
    nights,
    unitSell,
    unitNet
  };
}

function formatSurchargeFormula(sc) {
  const unitTxt = sc.qtyUnit ? ` ${sc.qtyUnit}` : '';
  const total = Math.round((Number(sc.unitSell) || 0) * Math.max(1, Number(sc.qty) || 1) * Math.max(1, Number(sc.nights) || 1));
  return `${formatQuickVnd(sc.unitSell || 0)} \u00d7 ${sc.qty}${unitTxt} \u00d7 ${sc.nights} đêm = ${formatQuickVnd(total)}`;
}

function buildSupplierVoucherEmailPreview(vouchers = []) {
  const seen = new Set();
  const codes = [];
  for (const v of (Array.isArray(vouchers) ? vouchers : [])) {
    const code = String(v?.voucherCode ?? v?.code ?? '').trim();
    if (!code || seen.has(code)) continue;
    seen.add(code);
    codes.push(code);
  }
  if (!codes.length) return '';
  return `Áp dụng voucher số: ${codes.join(', ')}`;
}

function splitAgeTokens(raw) {
  return String(raw || '')
    .split(/[,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function syncQuickLineBedFields(line) {
  if (!line || typeof line !== 'object') return;
  const configs = Array.isArray(line.bedConfigs) && line.bedConfigs.length > 0
    ? line.bedConfigs
    : normalizeBedConfigsForRoomLine(line);
  line.bedConfigs = configs;
  line.bedType = normalizeQuickBedType(configs[0]?.bedType || line.bedType || 'Double');
  const hasEb = configs.some((c) => c && c.extraBed === true);
  line.extraBed = hasEb;
  line.hasExtraBed = hasEb;
  line.extraBedQty = hasEb
    ? Math.min(20, configs.reduce((acc, c) => acc + (c && c.extraBed ? Math.max(1, Math.floor(Number(c.qty) || 1)) : 0), 0))
    : 0;
}

function makeRoomLine(init = {}, defaultNights = 1) {
  const initSell = toPositiveVnd(init.unitSell ?? init.ctvUnitPrice ?? init.baseUnitSell);
  const initNetRaw = init.unitNet;
  const initNet = initNetRaw !== undefined && initNetRaw !== null && initNetRaw !== '' && Number.isSafeInteger(Number(initNetRaw)) && (Number(initNetRaw) > 0 || init.netManualOverride === true)
    ? Math.max(0, Number(initNetRaw))
    : null;
  const qtyParsed = init.qty === undefined
    ? { ok: true, value: 1, error: '' }
    : parseStrictRoomQty(init.qty);
  const fallbackNights = Math.max(1, Math.floor(Number(defaultNights) || 1));
  const hasExplicitNights = init.nights !== undefined && init.nights !== null && String(init.nights).trim() !== '';
  const nightsParsed = hasExplicitNights
    ? parseStrictRoomNights(init.nights)
    : { ok: true, value: fallbackNights, error: '' };
  const nightsDirty = Boolean(
    init.nightsDirty === true
    || (hasExplicitNights && nightsParsed.ok && nightsParsed.value !== fallbackNights)
  );
  const initHasExtra = init.extraBed === true || init.hasExtraBed === true || Number(init.extraBedQty || 0) > 0;
  const normalizedConfigs = normalizeBedConfigsForRoomLine({
    qty: qtyParsed.ok ? qtyParsed.value : 1,
    bedType: normalizeQuickBedType(init.bedType),
    bedConfigs: Array.isArray(init.bedConfigs) && init.bedConfigs.length > 0 ? init.bedConfigs : undefined,
    extraBed: initHasExtra,
    extraBedCount: initHasExtra ? Math.max(1, Math.floor(Number(init.extraBedQty) || 1)) : 0
  }).map((c) => ({ qty: c.qty, qtyRaw: String(c.qty), bedType: c.bedType, extraBed: Boolean(c.extraBed) }));
  const hasExtra = normalizedConfigs.some((c) => c.extraBed === true);
  const extraBedQty = hasExtra
    ? Math.min(20, normalizedConfigs.reduce((acc, c) => acc + (c.extraBed ? c.qty : 0), 0))
    : 0;
  return {
    unitSell: initSell,
    sellSource: initSell ? String(init.sellSource || 'quote') : String(init.sellSource || ''),
    manualSellOverride: init.manualSellOverride === true,
    lockedKey: '',
    sellStale: false,
    sellInvalid: false,
    unitNet: initNet,
    netInvalid: false,
    netManualOverride: init.netManualOverride === true,
    netScopeKey: String(init.netScopeKey || ''),
    masterNetVnd: init.masterNetVnd !== undefined && init.masterNetVnd !== null && init.masterNetVnd !== '' && Number.isFinite(Number(init.masterNetVnd)) && Number(init.masterNetVnd) > 0
      ? Math.round(Number(init.masterNetVnd))
      : null,
    stayTotalCtvPerRoom: init.stayTotalCtvPerRoom !== undefined && init.stayTotalCtvPerRoom !== null && init.stayTotalCtvPerRoom !== '' && Number.isFinite(Number(init.stayTotalCtvPerRoom)) && Number(init.stayTotalCtvPerRoom) > 0
      ? Math.round(Number(init.stayTotalCtvPerRoom))
      : null,
    stayTotalNetPerRoom: init.stayTotalNetPerRoom !== undefined && init.stayTotalNetPerRoom !== null && init.stayTotalNetPerRoom !== '' && Number.isFinite(Number(init.stayTotalNetPerRoom)) && Number(init.stayTotalNetPerRoom) > 0
      ? Math.round(Number(init.stayTotalNetPerRoom))
      : null,
    nightlyBreakdown: Array.isArray(init.nightlyBreakdown) ? init.nightlyBreakdown : [],
    programTitle: String(init.programTitle || ''),
    roomName: String(init.roomName || ''),
    qty: qtyParsed.value,
    qtyRaw: init.qty === undefined ? '1' : String(init.qty),
    qtyInvalid: !qtyParsed.ok,
    qtyError: qtyParsed.error,
    nights: nightsParsed.ok ? nightsParsed.value : fallbackNights,
    nightsRaw: hasExplicitNights ? String(init.nights) : String(fallbackNights),
    nightsInvalid: !nightsParsed.ok,
    nightsError: nightsParsed.error,
    nightsDirty,
    bedConfigs: normalizedConfigs,
    bedType: normalizedConfigs[0]?.bedType || normalizeQuickBedType(init.bedType),
    bedSplitGroupId: '',
    extraBed: hasExtra,
    hasExtraBed: hasExtra,
    extraBedQty,
    isManualRoom: init.isManualRoom === true,
    selectedProgramKey: String(init.selectedProgramKey || '')
  };
}

function sumHotelRoomNights(roomLines, fallbackNights = 1) {
  if (!Array.isArray(roomLines) || !roomLines.length) return 0;
  let total = 0;
  for (const ln of roomLines) {
    if (!ln || ln.qtyInvalid === true || ln.nightsInvalid === true) continue;
    const q = Number(ln.qty);
    const n = Number(ln.nights || fallbackNights);
    if (Number.isSafeInteger(q) && q > 0 && Number.isSafeInteger(n) && n > 0) {
      total += q * n;
    }
  }
  return total;
}

function sumHotelExtraBeds(roomLines) {
  if (!Array.isArray(roomLines) || !roomLines.length) return 0;
  let total = 0;
  for (const ln of roomLines) {
    if (!ln || ln.qtyInvalid === true) continue;
    if (Array.isArray(ln.bedConfigs) && ln.bedConfigs.length > 0) {
      for (const c of ln.bedConfigs) {
        if (c && c.extraBed === true) {
          const q = Number(c.qty);
          total += Number.isSafeInteger(q) && q > 0 ? q : 1;
        }
      }
    } else if (ln.hasExtraBed && Number(ln.extraBedQty || 0) > 0) {
      total += Math.max(0, Math.floor(Number(ln.extraBedQty) || 0));
    }
  }
  return total;
}

function sumHotelRooms(roomLines) {
  if (!Array.isArray(roomLines) || !roomLines.length) return 0;
  let total = 0;
  for (const ln of roomLines) {
    if (!ln || ln.qtyInvalid === true) continue;
    const n = Number(ln.qty);
    if (Number.isSafeInteger(n) && n > 0) total += n;
  }
  return total;
}

function normalizeOrderTypeInput(raw) {
  const u = String(raw || '').toUpperCase();
  if (u === 'RETAIL_SERVICE' || u === 'DVL' || u === 'TIMESDVL') return 'RETAIL_SERVICE';
  if (u === 'TOUR_GROUP' || u === 'TOUR' || u === 'TIMESTD') return 'TOUR_GROUP';
  return 'BOOKING';
}

function generateAttemptIdempotencyKey() {
  const rand = Math.random().toString(36).slice(2, 10);
  return `ord_${Date.now()}_${rand}`;
}

export function renderOpsQuickOrderView(hostEl, ctx, params = {}) {
  let disposeInner = () => {};
  const mountFresh = (nextParams) => {
    disposeInner = mountQuickOrderInstance(hostEl, ctx, nextParams, {
      onResetForNewOrder: (resetParams = {}) => {
        try { disposeInner(); } catch (_) { /* ignore */ }
        mountFresh(resetParams);
      }
    });
  };
  mountFresh(params);
  return () => {
    try { disposeInner(); } catch (_) { /* ignore */ }
  };
}

function mountQuickOrderInstance(hostEl, ctx, params = {}, hooks = {}) {
  const doc = ctx.doc || hostEl.ownerDocument || document;
  ensureCommitStylesheet(doc);
  hostEl.innerHTML = '';
  if (hostEl?.classList) hostEl.classList.add('is-wide-order-form');

  const initOrderType = normalizeOrderTypeInput(params.orderType);
  const initServiceType = initOrderType === 'BOOKING'
    ? 'hotel'
    : (initOrderType === 'TOUR_GROUP' ? 'landtour' : (params.serviceType || 'flight'));

  const initCheckIn = String(params.checkIn || todayIsoPlus(3));
  const initCheckOut = String(params.checkOut || todayIsoPlus(5));
  const initNights = Math.max(1, diffCalendarNights(initCheckIn, initCheckOut) || 1);

  const initRoomLines = Array.isArray(params.roomLines) && params.roomLines.length
    ? collapseLegacyFlatRoomLinesToCategoryBlocks(
      params.roomLines.map((l) => (l && typeof l === 'object'
        ? {
          ...l,
          extraBed: l.extraBed === true || l.hasExtraBed === true || Number(l.extraBedQty || l.extraBedCount || 0) > 0,
          extraBedCount: Number(l.extraBedCount ?? l.extraBedQty ?? 0) || 0
        }
        : l))
    ).map((rl) => makeRoomLine(rl, initNights))
    : [makeRoomLine({ roomName: params.roomName || '', qty: params.roomsCount || 1, nights: initNights }, initNights)];

  const initSurcharges = Array.isArray(params.surcharges) && params.surcharges.length
    ? params.surcharges.map((s) => makeSurchargeEntry(s, initNights))
    : [];

  const initEmailInfo = params.supplier ? resolveVerifiedSupplierEmailsV58(params.supplier) : null;
  const initVerifiedEmail = String(params.verifiedSupplierEmail || (initEmailInfo?.verified ? initEmailInfo.to : '') || '');
  const initVerifiedCc = Array.isArray(params.verifiedSupplierCc) && params.verifiedSupplierCc.length
    ? params.verifiedSupplierCc
    : (initEmailInfo?.verified ? initEmailInfo.ccList : []);

  const initChildren = Math.max(0, Number(params.children) || 0);
  const initInfants = Math.max(0, Number(params.infants) || 0);
  const initChildAgesRaw = params.childAgesRaw !== undefined && params.childAgesRaw !== null
    ? String(params.childAgesRaw).trim()
    : normalizeChildAgesText(params.childAgesText ?? params.childAges ?? '');
  const initChildTokens = splitAgeTokens(initChildAgesRaw);
  const initChildAgesList = Array.from({ length: initChildren }, (_, i) => initChildTokens[i] || '');
  const initInfantAgesList = Array.from({ length: initInfants }, (_, i) => (Array.isArray(params.infantAges) ? String(params.infantAges[i] || '') : ''));

  const initCustomerMode = normalizeQuickCustomerMode(
    params.customerMode
    || params.customerType
    || ((params.partnerCustomerId || params.agencyId || params.ctvUid || params.ctvName) ? 'CTV_AGENCY' : 'RETAIL')
  );
  const initPartnerCustomerType = initCustomerMode === 'CTV_AGENCY'
    ? (normalizeQuickCustomerType(params.customerType) === 'AGENCY' ? 'AGENCY' : 'CTV')
    : '';
  const initRetailCustomerId = initCustomerMode === 'RETAIL'
    ? String(params.retailCustomerId || params.customerId || '')
    : '';
  const initPartnerCustomerId = initCustomerMode === 'CTV_AGENCY'
    ? String(params.partnerCustomerId || params.agencyId || params.customerId || '')
    : '';

  const state = {
    orderType: initOrderType,
    serviceType: initServiceType,
    customerId: initCustomerMode === 'RETAIL' ? initRetailCustomerId : initPartnerCustomerId,
    guestRepName: String(params.guestRepName || ''),
    guestPhone: String(params.guestPhone || ''),
    customerSource: resolveInitialOrderCustomerSource(params),
    customerSourceTouched: Object.prototype.hasOwnProperty.call(params, 'customerSource')
      ? Boolean(normalizeStrictOrderCustomerSourceKey(params.customerSource))
      : Boolean(params.sourceCtvRequestId || params.fromWebRequest === true || ['web', 'online_web'].includes(String(params.sourceChannel || '').trim().toLowerCase())),
    customerSourceMissing: false,
    payerName: initCustomerMode === 'CTV_AGENCY' ? String(params.payerName || params.ctvName || '') : '',
    guestNote: String(params.guestNote || ''),
    customerMode: initCustomerMode,
    customerType: initCustomerMode === 'RETAIL' ? 'RETAIL' : initPartnerCustomerType,
    partnerCustomerType: initPartnerCustomerType,
    retailCustomerId: initRetailCustomerId,
    retailCustomerName: initCustomerMode === 'RETAIL' ? String(params.retailCustomerName || '') : '',
    retailProfileCode: initCustomerMode === 'RETAIL' ? String(params.retailProfileCode || '') : '',
    partnerCustomerId: initPartnerCustomerId,
    agencyId: initCustomerMode === 'CTV_AGENCY' && initPartnerCustomerType === 'AGENCY'
      ? String(params.agencyId || initPartnerCustomerId || '')
      : '',
    ctvName: initCustomerMode === 'CTV_AGENCY' ? String(params.ctvName || '') : '',
    ctvUid: initCustomerMode === 'CTV_AGENCY' ? String(params.ctvUid || '') : '',
    ctvProfileCode: initCustomerMode === 'CTV_AGENCY' ? String(params.ctvProfileCode || '') : '',
    ctvUnidentified: initCustomerMode === 'CTV_AGENCY' && params.ctvUnidentified === true,
    sourceQuoteCode: String(params.sourceQuoteCode || '').trim().toUpperCase(),
    sourceQuoteVersion: Number(params.sourceQuoteVersion) || 0,
    quotedBaseCtvTotal: Number(params.quotedBaseCtvTotal) || 0,
    quotedClientSellingTotal: Number(params.quotedClientSellingTotal) || 0,
    quoteLinkedOrderCode: String(params.quoteLinkedOrderCode || '').trim().toUpperCase(),
    quoteIsStale: params.quoteIsStale === true,
    allowReuseQuoteCode: false,
    supplierId: String(params.supplierId || params.supplier?.supplierId || params.supplier?.id || ''),
    supplierCode: String(params.supplierCode || params.supplier?.supplierCode || ''),
    supplierCodeRef: String(params.supplierCodeRef || '').trim().toUpperCase(),
    supplierFacilityId: String(params.facilityId || params.hotelId || params.supplier?.catalogHotelId || params.supplier?.facilityId || params.supplier?.hotelId || ''),
    supplierName: String(params.supplierName || params.supplier?.name || params.supplier?.supplierName || ''),
    selectedSupplier: params.supplier || null,
    catalogProducts: Array.isArray(params.supplier?.catalogProducts) ? params.supplier.catalogProducts.slice() : [],
    availableVouchers: [],
    selectedVouchers: Array.isArray(params.supplierVouchers) ? params.supplierVouchers.slice() : [],
    voucherPanelOpen: false,
    voucherSearchText: '',
    surchargePanelOpen: false,
    editingSurchargeIdx: -1,
    surcharges: initSurcharges,
    verifiedSupplierEmail: initVerifiedEmail,
    verifiedSupplierCc: initVerifiedCc,
    bookingEmail: String(params.bookingEmail || initVerifiedEmail || ''),
    supplierCcText: String(params.supplierCcText || (initVerifiedCc.length ? initVerifiedCc.join('; ') : '')),
    checkIn: initCheckIn,
    checkOut: initCheckOut,
    roomName: String(params.roomName || initRoomLines[0]?.roomName || ''),
    roomLines: initRoomLines,
    bedSplitNotice: '',
    roomOptions: [],
    roomOptionsLoading: false,
    roomOptionsError: false,
    routeLabel: String(params.routeLabel || ''),
    tourGroupName: String(params.tourGroupName || ''),
    roomsCount: initOrderType === 'BOOKING' ? sumHotelRooms(initRoomLines) : (params.roomsCount === undefined ? 1 : (parseStrictRoomQty(params.roomsCount).ok ? parseStrictRoomQty(params.roomsCount).value : 0)),
    roomsCountInvalid: initOrderType !== 'BOOKING' && params.roomsCount !== undefined && !parseStrictRoomQty(params.roomsCount).ok,
    roomsCountError: initOrderType !== 'BOOKING' && params.roomsCount !== undefined ? parseStrictRoomQty(params.roomsCount).error : '',
    adults: Math.max(1, Number(params.adults) || 2),
    children: initChildren,
    childAgesList: initChildAgesList,
    childAgesRaw: initChildren > 0 ? initChildAgesRaw : '',
    infants: initInfants,
    infantAgesList: initInfantAgesList,
    supplierNote: String(params.supplierNote || ''),
    internalNote: String(params.internalNote || ''),
    internalNoteOpen: Boolean(String(params.internalNote || '').trim()),
    extraServices: [],
    bookingDate: getVnTodayIso(),
    bookingDateTimeVn: formatQuickVnDateTime(Date.now()),
    createdDateVn: extractQuickVnDateIso(params.createdDateVn || params.createdAt || ''),
    quickSessionIdemKey: `qsk_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
    draftOrderCode: String(params.draftOrderCode || '').trim().toUpperCase(),
    totalReceivable: 0,
    receivableBase: Math.max(0, Math.round(Number(params.totalReceivable) || (params.sourceQuoteCode ? Number(params.quotedBaseCtvTotal) : 0) || 0)),
    receivableLocked: false,
    nonHotelSell: 0,
    nonHotelSellInvalid: false,
    nonHotelNet: null,
    nonHotelNetInvalid: false,
    savedSuccess: null,
    existingOrderCode: String(params.existingOrderCode || '').trim().toUpperCase(),
    existingLookupText: String(params.existingOrderCode || params.sourceQuoteCode || '').trim().toUpperCase(),
    attachLater: params.attachLater === true && !params.existingOrderCode,
    linkedOrder: null,
    linkedItems: [],
    linkedItemId: '',
    urgent: params.urgent === true,
    isOrderLocked: params.isLocked === true || params.orderLocked === true,
    ticketAttractionId: String(params.ticketAttractionId || ''),
    ticketAttractionName: String(params.ticketAttractionName || params.attractionName || ''),
    selectedTicketId: String(params.selectedTicketId || params.ticketId || ''),
    selectedTicketName: String(params.selectedTicketName || params.ticketName || ''),
    ticketScopeKey: String(params.ticketScopeKey || ''),
    ticketSearchQuery: String(params.selectedTicketName || params.ticketName || ''),
    ticketLookup: null,
    ticketLookupLoading: false,
    ticketDropdownOpen: false,
    ticketLines: Array.isArray(params.ticketLines) ? params.ticketLines.map((ln) => ({ ...ln })) : [],
    hotelNetLookup: null,
    hotelNetLookupLoading: false,
    submitting: false,
    showCreateCustomer: false,
    showCreateRetail: false,
    showCreatePartner: false
  };
  state.receivableLocked = state.receivableBase > 0;
  if (state.receivableLocked) {
    for (const ln of state.roomLines) {
      if (!ln.sellSource) ln.sellSource = 'quote';
    }
  }
  if (initOrderType !== 'BOOKING') state.nonHotelSell = state.receivableBase;
  state.totalReceivable = state.receivableBase;

  let suppliersCache = filterOrderCreateSuppliersList(Array.isArray(ctx.state?.suppliersCache) ? ctx.state.suppliersCache : []);
  let drpInstance = null;
  let customerSearchTimer = null;
  let retailSearchTimer = null;
  let partnerSearchTimer = null;
  let retailSearchSeq = 0;
  let partnerSearchSeq = 0;
  let destroyed = false;
  let activeIdempotencyKey = '';
  let activeFingerprint = '';
  let roomLoadSeq = 0;
  let voucherLoadSeq = 0;
  let productLoadSeq = 0;
  let ticketLookupSeq = 0;
  let hotelNetLookupSeq = 0;
  let supplierSwitchSeq = 0;
  let supBlurTimer = null;
  state._supplierSwitchSeq = 0;
  const priceSeq = createLookupSequencer();
  const lineSellUi = new WeakMap();
  const lineSellMeta = new WeakMap();
  const localHotelDetailCache = new Map();
  const hotelDetailInFlight = new Map();
  let priceTimer = null;
  let pricePromise = Promise.resolve();

  const actor = ctx?.bootstrap?.actor || ctx?.actor || {};
  const isPersonaReadOnly = Boolean(
    state.isOrderLocked === true
    || actor.isPilotPersonaReadOnly === true
    || actor.isPersonaReadOnly === true
    || actor.pilotPersonaActive === 'accountant'
    || actor.pilotPersonaActive === 'founder'
  );
  const canCreateEditOrder = Boolean(
    !isPersonaReadOnly
    && actor.canCreateEditOrder !== false
    && actor.permissions?.canCreateEditOrder !== false
  );

  function mkEl(tag, cls = '', text = '') {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  }

  function getCatalogHotels() {
    if (Array.isArray(ctx?.state?.catalogHotels) && ctx.state.catalogHotels.length) return ctx.state.catalogHotels;
    if (Array.isArray(globalThis?.window?.CATALOG?.hotels) && globalThis.window.CATALOG.hotels.length) return globalThis.window.CATALOG.hotels;
    if (Array.isArray(globalThis?.__ttPortalCatalogHotels) && globalThis.__ttPortalCatalogHotels.length) return globalThis.__ttPortalCatalogHotels;
    if (Array.isArray(ctx?.catalogHotels) && ctx.catalogHotels.length) return ctx.catalogHotels;
    return [];
  }

  function resetSubmissionKey() {
    if (state.savedSuccess) return;
    activeIdempotencyKey = '';
    activeFingerprint = '';
  }

  function computeFormFingerprint() {
    return JSON.stringify([
      state.orderType,
      state.serviceType,
      state.customerId,
      state.retailCustomerId,
      state.partnerCustomerId,
      state.agencyId,
      guestNameInput.value.trim(),
      state.customerMode,
      state.customerType,
      state.customerSource,
      retailInput.value.trim(),
      ctvInput.value.trim(),
      state.supplierCode,
      state.supplierCodeRef,
      supInput.value.trim(),
      state.checkIn,
      state.checkOut,
      state.roomName.trim(),
      state.roomLines,
      state.surcharges,
      state.selectedVouchers.map((v) => v.voucherCode),
      state.roomsCount,
      state.adults,
      state.children,
      state.childAgesRaw,
      state.bookingDate,
      state.infants,
      emailInput.value.trim().toLowerCase(),
      supplierCcInput.value.trim().toLowerCase(),
      state.supplierNote.trim(),
      state.internalNote.trim(),
      state.extraServices.map((es) => [
        es.serviceType, es.supplierCode, es.supplierCodeRef, es.supplierName,
        es.checkIn, es.checkOut, es.roomLines, es.surcharges, es.nonHotelSell,
        es.nonHotelNet, es.bookingEmail, es.supplierCcText
      ]),
      computeFinancialSummary().receivable,
      state.existingOrderCode,
      state.attachLater,
      state.urgent
    ]);
  }

  // ---------------------------------------------------------------------------
  // Shell, Header, Readonly GMT+7 Booking Date, 3 Tabs & Unified Code Bar
  // ---------------------------------------------------------------------------
  const wrap = mkEl('div', 'ops-qv10-shell ops-v58-quick ops-quick-wrap');
  wrap.setAttribute('data-quick-order-v10', 'true');
  wrap.setAttribute('data-quick-order-v9', 'true');
  wrap.setAttribute('data-quick-order-v58', 'true');
  wrap.setAttribute('data-multi-service', 'false');

  const topbar = mkEl('div', 'ops-qv10-topbar');
  const titleGroup = mkEl('div', 'ops-qv10-title-group');
  const eyebrow = mkEl('p', 'ops-eyebrow');
  eyebrow.style.margin = '0';
  const title = mkEl('h1', 'ops-page-title ops-qv9-title', 'Tạo đơn nhanh');
  const livePillSlot = mkEl('span', 'ops-qv10-live-pill-slot');
  livePillSlot.setAttribute('data-ops-live-pill-slot', '1');
  if (typeof ctx.renderLiveStatusPill === 'function') {
    const initialPill = ctx.renderLiveStatusPill({ alignRight: false });
    if (initialPill) livePillSlot.appendChild(initialPill);
  }
  titleGroup.append(title, livePillSlot);

  const bookingDateBadge = mkEl('div', 'ops-qv10-date-pill');
  bookingDateBadge.setAttribute('data-booking-date-readonly', 'true');
  bookingDateBadge.setAttribute('data-booking-date-iso', state.bookingDate);
  bookingDateBadge.setAttribute('aria-readonly', 'true');
  const lockSvg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  lockSvg.setAttribute('width', '13');
  lockSvg.setAttribute('height', '13');
  lockSvg.setAttribute('viewBox', '0 0 24 24');
  lockSvg.setAttribute('fill', 'none');
  lockSvg.setAttribute('stroke', 'currentColor');
  lockSvg.setAttribute('stroke-width', '2');
  lockSvg.setAttribute('aria-hidden', 'true');
  lockSvg.innerHTML = '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>';
  const bookingDateText = mkEl('span', '', `Ngày đặt: ${formatQuickDateVi(state.bookingDate)}`);
  bookingDateBadge.append(lockSvg, bookingDateText);
  const bdCompatBox = mkEl('div');
  bdCompatBox.setAttribute('data-booking-date-box', 'true');
  bdCompatBox.hidden = true;
  const bdCompatCreated = mkEl('span', '', state.createdDateVn ? `Ngày tạo: ${formatQuickDateVi(state.createdDateVn)}` : '');
  bdCompatCreated.setAttribute('data-created-date-vn', 'true');
  bdCompatBox.appendChild(bdCompatCreated);

  const topbarRight = mkEl('div', 'ops-v58-topbar-right');
  const reqLegend = mkEl('span', 'ops-v58-req-legend', '* Thông tin bắt buộc');
  reqLegend.setAttribute('data-required-legend', 'true');
  const guideBtn = mkEl('button', 'ops-qv10-help-btn', '?');
  guideBtn.type = 'button';
  guideBtn.setAttribute('data-action', 'open-role-guide');
  guideBtn.setAttribute('data-guide-trigger', 'quick-order');
  guideBtn.setAttribute('aria-label', 'Hướng dẫn màn Tạo đơn nhanh');
  guideBtn.setAttribute('title', 'Hướng dẫn màn Tạo đơn nhanh');
  guideBtn.addEventListener('click', (ev) => {
    if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
    if (typeof ctx.openRoleGuide === 'function') ctx.openRoleGuide();
  });
  topbarRight.append(bookingDateBadge, reqLegend, guideBtn);
  topbar.append(titleGroup, topbarRight, bdCompatBox);

  const card = mkEl('div', 'ops-card');
  card.style.padding = '8px';
  card.style.background = '#F7F6F2';

  const readOnlyBanner = mkEl('div', 'ops-alert ops-alert-amber');
  readOnlyBanner.setAttribute('data-readonly-banner', 'true');
  readOnlyBanner.setAttribute('role', 'status');
  readOnlyBanner.hidden = !isPersonaReadOnly;
  if (isPersonaReadOnly) {
    const personaKey = String(actor.pilotPersonaActive || '').toLowerCase();
    const personaLabel = personaKey === 'accountant' ? ' Kế toán' : (personaKey === 'founder' ? ' Founder' : '');
    readOnlyBanner.textContent = `Đang ở chế độ xem thử vai trò${personaLabel} (chỉ đọc): tài khoản này không được tạo hay sửa đơn nên nút Lưu đơn và Tạo đơn & xem email đã bị khóa.`;
  }

  const errorBox = mkEl('div', 'ops-alert ops-alert-red');
  errorBox.setAttribute('role', 'alert');
  errorBox.hidden = true;

  function showError(msg) {
    if (!msg) {
      errorBox.hidden = true;
      errorBox.textContent = '';
      return;
    }
    errorBox.hidden = false;
    errorBox.textContent = msg;
  }

  // Controls Bar: 3 tabs + unified "Ma don / Ma bao gia" + "Tim ma" + "Da co ma, dien sau"
  const controlsBar = mkEl('div', 'ops-qv10-controls-bar');

  const tabsRow = mkEl('div', 'ops-qv10-tabs');
  tabsRow.setAttribute('role', 'tablist');
  const tabButtons = new Map();
  for (const t of ORDER_TABS) {
    const btn = mkEl('button', 'ops-qv10-tab', t.label);
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('data-order-type', t.id);
    btn.addEventListener('click', () => {
      if (state.orderType === t.id) return;
      state.orderType = t.id;
      if (t.id === 'BOOKING') state.serviceType = 'hotel';
      else if (t.id === 'TOUR_GROUP') state.serviceType = 'landtour';
      else if (state.serviceType === 'hotel') state.serviceType = 'flight';
      resetSubmissionKey();
      syncTabUi();
      loadHotelRoomTypes(state.selectedSupplier, { clearStale: false });
      mountPicker();
    });
    tabButtons.set(t.id, btn);
    tabsRow.appendChild(btn);
  }

  const ORDER_CODE_RE = /^TIMES(?:BK|DVL|TD)\d{3,}$/i;
  const QUOTE_CODE_RE = /^BG\d+/i;

  const codeBar = mkEl('div', 'ops-qv10-code-bar');
  codeBar.setAttribute('data-existing-order-box', 'true');

  const codeInputWrap = mkEl('div', 'ops-qv10-code-input-wrap ops-combo-wrap');
  const unifiedCodeInput = doc.createElement('input');
  unifiedCodeInput.type = 'text';
  unifiedCodeInput.className = 'ops-input';
  unifiedCodeInput.autocomplete = 'off';
  unifiedCodeInput.setAttribute('data-field', 'orderOrQuoteCode');
  unifiedCodeInput.setAttribute('aria-label', 'Mã đơn / Mã báo giá');
  unifiedCodeInput.placeholder = 'Mã đơn / Mã báo giá';
  unifiedCodeInput.value = state.existingLookupText;

  const findCodeBtn = mkEl('button', 'ops-qv10-btn-find', 'Tìm mã');
  findCodeBtn.type = 'button';
  findCodeBtn.setAttribute('data-action', 'lookup-order-or-quote');

  const existDropdown = mkEl('div', 'ops-combo-dropdown');
  existDropdown.hidden = true;

  codeInputWrap.append(unifiedCodeInput, findCodeBtn, existDropdown);

  const attachLabel = mkEl('label', 'ops-qv10-attach-label');
  attachLabel.setAttribute('data-attach-later-label', 'true');
  const attachCheck = doc.createElement('input');
  attachCheck.type = 'checkbox';
  attachCheck.checked = state.attachLater === true;
  attachCheck.setAttribute('data-field', 'attachLater');
  attachLabel.append(attachCheck, doc.createTextNode('Đã có mã, điền sau'));

  codeBar.append(codeInputWrap, attachLabel);
  controlsBar.append(tabsRow, codeBar);

  // Feedback slots right below controls bar (savedSuccess, existing order feedback, quote feedback, pendingDone)
  const topFeedbackStack = mkEl('div');
  topFeedbackStack.style.display = 'flex';
  topFeedbackStack.style.flexDirection = 'column';
  topFeedbackStack.style.gap = '6px';
  topFeedbackStack.style.marginBottom = '0px';
  topFeedbackStack.hidden = true;

  const savedBox = mkEl('div', 'ops-alert ops-alert-green');
  savedBox.setAttribute('data-saved-success', 'true');
  savedBox.style.marginBottom = '0';
  savedBox.hidden = true;

  const existFeedback = mkEl('div');
  existFeedback.setAttribute('data-existing-feedback', 'true');
  existFeedback.style.display = 'flex';
  existFeedback.style.flexDirection = 'column';
  existFeedback.style.gap = '6px';
  existFeedback.hidden = true;

  const quoteFeedbackSlot = mkEl('div');
  quoteFeedbackSlot.setAttribute('data-quote-feedback', 'true');
  quoteFeedbackSlot.style.display = 'flex';
  quoteFeedbackSlot.style.flexDirection = 'column';
  quoteFeedbackSlot.style.gap = '6px';
  quoteFeedbackSlot.hidden = true;

  const pendingDoneBox = mkEl('div', 'ops-alert ops-alert-green');
  pendingDoneBox.setAttribute('data-pending-attach-done', 'true');
  pendingDoneBox.style.marginBottom = '0';
  pendingDoneBox.hidden = true;

  topFeedbackStack.append(savedBox, existFeedback, quoteFeedbackSlot, pendingDoneBox);

  function syncTopFeedbackStackVisibility() {
    const anyVisible = !savedBox.hidden || !existFeedback.hidden || !quoteFeedbackSlot.hidden || !pendingDoneBox.hidden;
    topFeedbackStack.hidden = !anyVisible;
    topFeedbackStack.style.marginBottom = anyVisible ? '6px' : '0px';
  }

  const form = doc.createElement('form');
  form.className = 'ops-form-stack';
  form.setAttribute('novalidate', 'true');
  form.addEventListener('submit', (ev) => ev.preventDefault());

  // ---------------------------------------------------------------------------
  // 1. Customer Card (Khách hàng)
  // ---------------------------------------------------------------------------
  const customerCard = mkEl('div', 'ops-qv10-card');
  customerCard.setAttribute('data-qv10-card', 'customer');

  const custCardHead = mkEl('div', 'ops-qv10-card-head');
  const custCardTitle = mkEl('h2', 'ops-qv10-card-title', 'Khách hàng');
  const openCreateCustBtn = mkEl('button', 'ops-qv10-link-crimson', '+ Tạo khách mới');
  openCreateCustBtn.type = 'button';
  openCreateCustBtn.setAttribute('data-action', 'open-create-customer');
  openCreateCustBtn.disabled = isPersonaReadOnly;
  custCardHead.append(custCardTitle, openCreateCustBtn);

  // Inline create customer panel (header shortcut opens active mode panel)
  const createCustPanel = mkEl('div', 'ops-inline-panel');
  createCustPanel.setAttribute('data-create-customer-panel', 'true');
  createCustPanel.style.marginBottom = '10px';
  createCustPanel.hidden = true;

  // 4-field customer grid: Loại khách * | Khách hàng (optional) | Tên khách * | Điện thoại
  const custDesktopRow = mkEl('div', 'ops-v58-cust-row');
  custDesktopRow.setAttribute('data-v58-customer-row', 'true');
  const custGrid = mkEl('div', 'ops-qv10-cust-grid');

  const custTypeField = mkEl('div', 'ops-field');
  const custTypeLabel = makeRequiredLabel(doc, 'Loại khách', true);
  const custTypeSelect = doc.createElement('select');
  custTypeSelect.className = 'ops-select';
  custTypeSelect.setAttribute('data-field', 'customerType');
  custTypeSelect.innerHTML = '<option value="RETAIL">Khách lẻ</option><option value="CTV_AGENCY">CTV/Đại lý</option>';
  custTypeSelect.value = state.customerMode;
  custTypeField.append(custTypeLabel, custTypeSelect);

  // Scoped combobox for Khách lẻ (CHỈ hiện khi chọn Khách lẻ; ẩn hoàn toàn khi chọn Cộng tác viên/Đại lý — M09-E: 0 nút + Tạo mới trùng)
  const retailField = mkEl('div', 'ops-field ops-combo-wrap');
  retailField.setAttribute('data-customer-picker', 'retail');
  const retailLabel = makeRequiredLabel(doc, 'Khách hàng', false);

  const retailInput = doc.createElement('input');
  retailInput.type = 'text';
  retailInput.className = 'ops-input';
  retailInput.setAttribute('data-field', 'retailCustomerName');
  retailInput.autocomplete = 'off';
  retailInput.placeholder = 'Chọn / tìm khách';
  retailInput.value = state.customerMode === 'RETAIL' && state.retailCustomerName
    ? (state.retailProfileCode ? `${state.retailCustomerName} (${state.retailProfileCode})` : state.retailCustomerName)
    : '';
  const retailDropdown = mkEl('div', 'ops-combo-dropdown');
  retailDropdown.setAttribute('data-retail-crm-dropdown', 'true');
  retailDropdown.hidden = true;
  const retailChipSpan = mkEl('span', 'ops-help');
  retailChipSpan.setAttribute('data-retail-chip', 'true');
  retailChipSpan.style.fontWeight = '600';
  retailField.append(retailLabel, retailInput, retailDropdown, retailChipSpan);

  // Scoped combobox for Cộng tác viên/Đại lý dùng chung (CHỈ hiện khi chọn CTV/Đại lý; ẩn hoàn toàn khi chọn Khách lẻ — M09-E: 0 nút + Tạo mới trùng)
  const ctvField = mkEl('div', 'ops-field ops-combo-wrap');
  ctvField.setAttribute('data-customer-picker', 'partner');
  const ctvLabel = makeRequiredLabel(doc, 'Khách hàng', true);

  const ctvInput = doc.createElement('input');
  ctvInput.type = 'text';
  ctvInput.className = 'ops-input';
  ctvInput.setAttribute('data-field', 'ctvName');
  ctvInput.autocomplete = 'off';
  const partnerDropdown = mkEl('div', 'ops-combo-dropdown');
  partnerDropdown.setAttribute('data-partner-crm-dropdown', 'true');
  partnerDropdown.hidden = true;
  const partnerChipSpan = mkEl('span', 'ops-help');
  partnerChipSpan.setAttribute('data-partner-chip', 'true');
  partnerChipSpan.style.fontWeight = '600';
  ctvField.append(ctvLabel, ctvInput, partnerDropdown, partnerChipSpan);

  const guestNameField = mkEl('div', 'ops-field ops-combo-wrap');
  guestNameField.setAttribute('data-guest-rep-field', 'true');
  const guestNameLabel = makeRequiredLabel(doc, 'Tên khách', true);
  const guestNameInput = doc.createElement('input');
  guestNameInput.type = 'text';
  guestNameInput.className = 'ops-input';
  guestNameInput.setAttribute('data-field', 'guestRepName');
  guestNameInput.setAttribute('required', 'true');
  guestNameInput.autocomplete = 'off';
  guestNameInput.placeholder = 'Nhập tên khách';
  guestNameInput.value = state.guestRepName;
  const custDropdown = mkEl('div', 'ops-combo-dropdown');
  custDropdown.setAttribute('data-guest-crm-dropdown', 'true');
  custDropdown.hidden = true;
  guestNameField.append(guestNameLabel, guestNameInput, custDropdown);

  const phoneField = mkEl('div', 'ops-field');
  const phoneLabel = makeRequiredLabel(doc, 'Điện thoại', false);
  const phoneInput = doc.createElement('input');
  phoneInput.type = 'tel';
  phoneInput.className = 'ops-input';
  phoneInput.setAttribute('data-field', 'guestPhone');
  phoneInput.placeholder = 'Nhập SĐT';
  phoneInput.value = state.guestPhone;
  phoneInput.addEventListener('input', () => {
    state.guestPhone = phoneInput.value.trim();
    resetSubmissionKey();
  });
  phoneField.append(phoneLabel, phoneInput);

  const customerSourceField = mkEl('div', 'ops-field');
  customerSourceField.setAttribute('data-customer-source-field', 'true');
  const customerSourceLabel = makeRequiredLabel(doc, 'Nguồn khách', true);
  const customerSourceSelect = doc.createElement('select');
  customerSourceSelect.className = 'ops-select ops-customer-source-select';
  customerSourceSelect.setAttribute('data-field', 'customerSource');
  customerSourceSelect.setAttribute('required', 'true');
  customerSourceSelect.disabled = isPersonaReadOnly;
  populateCustomerSourceSelect(doc, customerSourceSelect, state.customerSource);
  const customerSourceMissingHint = mkEl('span', 'ops-help ops-customer-source-hint');
  customerSourceMissingHint.setAttribute('data-customer-source-hint', 'true');
  customerSourceMissingHint.hidden = true;
  function syncCustomerSourceFromProfile(c, { notifyMissing = true } = {}) {
    const rawSrc = c?.customerSource || c?.sourceChannel || c?.customerSourceLabel || c?.sourceLabel || '';
    const normSrc = normalizeStrictOrderCustomerSourceKey(rawSrc);
    state.customerSource = normSrc;
    state.customerSourceTouched = Boolean(normSrc);
    state.customerSourceMissing = !normSrc;
    customerSourceSelect.value = normSrc;
    customerSourceSelect.classList.toggle('is-empty', !normSrc);
    if (normSrc) {
      customerSourceMissingHint.textContent = '';
      customerSourceMissingHint.hidden = true;
    } else {
      customerSourceMissingHint.textContent = MISSING_CUSTOMER_SOURCE_REMINDER;
      customerSourceMissingHint.hidden = false;
      if (notifyMissing) {
        ctx.onToast?.(MISSING_CUSTOMER_SOURCE_REMINDER, 'warn');
      }
    }
  }
  customerSourceSelect.addEventListener('change', () => {
    const nextSrc = normalizeStrictOrderCustomerSourceKey(customerSourceSelect.value);
    state.customerSource = nextSrc;
    state.customerSourceTouched = Boolean(nextSrc);
    if (nextSrc) {
      state.customerSourceMissing = false;
      customerSourceMissingHint.textContent = '';
      customerSourceMissingHint.hidden = true;
    }
    customerSourceSelect.classList.toggle('is-empty', !nextSrc);
    resetSubmissionKey();
  });
  customerSourceField.append(customerSourceLabel, customerSourceSelect, customerSourceMissingHint);

  custGrid.append(custTypeField, retailField, ctvField, guestNameField, phoneField, customerSourceField);

  // Full-width inline "+ Tạo mới" Khách lẻ panel (không chặn chéo Sales — backend tự nối trùng SĐT đã xác minh vào cùng ID gốc)
  const createRetailPanel = mkEl('div', 'ops-inline-panel');
  createRetailPanel.setAttribute('data-retail-create-panel', 'true');
  createRetailPanel.style.marginBottom = '10px';
  createRetailPanel.style.width = '100%';
  createRetailPanel.style.boxSizing = 'border-box';
  createRetailPanel.hidden = true;

  const crHead = mkEl('div', 'ops-inline-panel-head');
  const crTitle = mkEl('span', '', 'Tạo mới Khách lẻ tại chỗ');
  const crClose = mkEl('button', 'ops-back-link', 'Đóng');
  crClose.type = 'button';
  crClose.addEventListener('click', () => {
    state.showCreateRetail = false;
    createRetailPanel.hidden = true;
    crDupSlot.hidden = true;
    crDupSlot.innerHTML = '';
  });
  crHead.append(crTitle, crClose);

  const crGrid = mkEl('div');
  crGrid.setAttribute('data-retail-create-fields', 'stack');
  crGrid.style.display = 'flex';
  crGrid.style.flexDirection = 'column';
  crGrid.style.gap = '8px';

  const cpMkField = (labelEl, inputEl) => {
    const f = mkEl('div', 'ops-field');
    labelEl.className = 'ops-label';
    f.append(labelEl, inputEl);
    return f;
  };
  const crNameLbl = mkEl('label', '', 'Tên khách lẻ');
  const crNameInp = doc.createElement('input');
  crNameInp.type = 'text';
  crNameInp.className = 'ops-input';
  crNameInp.setAttribute('data-field', 'newRetailName');
  crNameInp.placeholder = 'Tên khách lẻ *';
  const crPhoneLbl = mkEl('label', '', 'Số điện thoại');
  const crPhoneInp = doc.createElement('input');
  crPhoneInp.type = 'tel';
  crPhoneInp.className = 'ops-input';
  crPhoneInp.setAttribute('data-field', 'newRetailPhone');
  crPhoneInp.placeholder = 'Số điện thoại *';
  const crEmailLbl = mkEl('label', '', 'Email (tùy chọn)');
  const crEmailInp = doc.createElement('input');
  crEmailInp.type = 'email';
  crEmailInp.className = 'ops-input';
  crEmailInp.setAttribute('data-field', 'newRetailEmail');
  crEmailInp.placeholder = 'Email (tùy chọn)';
  crGrid.append(cpMkField(crNameLbl, crNameInp), cpMkField(crPhoneLbl, crPhoneInp), cpMkField(crEmailLbl, crEmailInp));

  const crDupSlot = mkEl('div');
  crDupSlot.setAttribute('data-retail-duplicate-review', 'true');
  crDupSlot.hidden = true;

  const crSaveBtn = mkEl('button', 'ops-btn ops-btn-primary ops-btn-sm', 'Lưu & gắn vào đơn');
  crSaveBtn.type = 'button';
  crSaveBtn.setAttribute('data-action', 'save-new-retail');
  crSaveBtn.style.width = '100%';
  createRetailPanel.append(crHead, crGrid, crDupSlot, crSaveBtn);

  // Full-width inline "+ Tạo mới" Cộng tác viên/Đại lý panel
  const createPartnerPanel = mkEl('div', 'ops-inline-panel');
  createPartnerPanel.setAttribute('data-partner-create-panel', 'true');
  createPartnerPanel.style.marginBottom = '10px';
  createPartnerPanel.style.width = '100%';
  createPartnerPanel.style.boxSizing = 'border-box';
  createPartnerPanel.hidden = true;

  const cpHead = mkEl('div', 'ops-inline-panel-head');
  const cpTitle = mkEl('span', '', 'Tạo mới Cộng tác viên/Đại lý tại chỗ');
  const cpClose = mkEl('button', 'ops-back-link', 'Đóng');
  cpClose.type = 'button';
  cpClose.addEventListener('click', () => {
    state.showCreatePartner = false;
    createPartnerPanel.hidden = true;
    cpDupSlot.hidden = true;
    cpDupSlot.innerHTML = '';
  });
  cpHead.append(cpTitle, cpClose);

  const cpGrid = mkEl('div');
  cpGrid.setAttribute('data-partner-create-fields', 'stack');
  cpGrid.style.display = 'flex';
  cpGrid.style.flexDirection = 'column';
  cpGrid.style.gap = '8px';

  const cpSubTypeLbl = mkEl('label', '', 'Phân loại đối tác');
  const cpSubTypeSel = doc.createElement('select');
  cpSubTypeSel.className = 'ops-select';
  cpSubTypeSel.setAttribute('data-field', 'newPartnerSubType');
  cpSubTypeSel.innerHTML = '<option value="CTV">Cộng tác viên (C)</option><option value="AGENCY">Đại lý (D)</option>';
  cpSubTypeSel.value = 'CTV';

  const cpNameLbl = mkEl('label', '', 'Tên Cộng tác viên/Đại lý');
  const cpNameInp = doc.createElement('input');
  cpNameInp.type = 'text';
  cpNameInp.className = 'ops-input';
  cpNameInp.setAttribute('data-field', 'newPartnerName');
  cpNameInp.placeholder = 'Tên Cộng tác viên / Đại lý *';
  const cpPhoneLbl = mkEl('label', '', 'Số điện thoại');
  const cpPhoneInp = doc.createElement('input');
  cpPhoneInp.type = 'tel';
  cpPhoneInp.className = 'ops-input';
  cpPhoneInp.setAttribute('data-field', 'newPartnerPhone');
  cpPhoneInp.placeholder = 'Số điện thoại *';
  const cpEmailLbl = mkEl('label', '', 'Email (tùy chọn)');
  const cpEmailInp = doc.createElement('input');
  cpEmailInp.type = 'email';
  cpEmailInp.className = 'ops-input';
  cpEmailInp.setAttribute('data-field', 'newPartnerEmail');
  cpEmailInp.placeholder = 'Email (tùy chọn)';
  cpGrid.append(
    cpMkField(cpSubTypeLbl, cpSubTypeSel),
    cpMkField(cpNameLbl, cpNameInp),
    cpMkField(cpPhoneLbl, cpPhoneInp),
    cpMkField(cpEmailLbl, cpEmailInp)
  );

  const cpDupSlot = mkEl('div');
  cpDupSlot.setAttribute('data-duplicate-phone-review', 'true');
  cpDupSlot.hidden = true;

  const cpSaveBtn = mkEl('button', 'ops-btn ops-btn-primary ops-btn-sm', 'Lưu & gắn vào đơn');
  cpSaveBtn.type = 'button';
  cpSaveBtn.setAttribute('data-action', 'save-new-partner');
  cpSaveBtn.style.width = '100%';
  createPartnerPanel.append(cpHead, cpGrid, cpDupSlot, cpSaveBtn);

  function clearPartnerLinksState() {
    state.partnerCustomerType = '';
    state.partnerCustomerId = '';
    state.agencyId = '';
    state.ctvName = '';
    state.ctvUid = '';
    state.ctvProfileCode = '';
    state.payerName = '';
    state.ctvUnidentified = false;
    ctvInput.value = '';
    partnerDropdown.hidden = true;
    createPartnerPanel.hidden = true;
    state.showCreatePartner = false;
    cpDupSlot.hidden = true;
    cpDupSlot.innerHTML = '';
  }

  function clearRetailLinksState() {
    state.retailCustomerId = '';
    state.retailCustomerName = '';
    state.retailProfileCode = '';
    retailInput.value = '';
    retailDropdown.hidden = true;
    createRetailPanel.hidden = true;
    state.showCreateRetail = false;
    crDupSlot.hidden = true;
    crDupSlot.innerHTML = '';
  }

  function resolveQuickPayloadCustomerType() {
    if (state.customerMode === 'RETAIL') return 'RETAIL';
    return state.partnerCustomerType === 'AGENCY' ? 'AGENCY' : 'CTV';
  }

  function applySelectedRetailCustomer(c) {
    const rId = String(c.customerId || c.id || '');
    const rName = String(c.aliasName || c.displayName || c.defaultGuestRepName || c.officialName || c.name || '').trim();
    const rCode = String(c.profileCode || c.customerCode || '').trim();
    state.customerMode = 'RETAIL';
    state.customerType = 'RETAIL';
    custTypeSelect.value = 'RETAIL';
    clearPartnerLinksState();
    state.retailCustomerId = rId;
    state.customerId = rId;
    state.retailCustomerName = rName;
    state.retailProfileCode = rCode;
    retailInput.value = rCode ? `${rName} (${rCode})` : rName;
    retailInput.title = retailInput.value;
    if (!guestNameInput.value.trim() && rName) {
      state.guestRepName = String(c.defaultGuestRepName || rName).trim();
      guestNameInput.value = state.guestRepName;
    }
    if (!phoneInput.value.trim() && c.phone) {
      state.guestPhone = String(c.phone || '').trim();
      phoneInput.value = state.guestPhone;
    }
    syncCustomerSourceFromProfile(c);
    retailDropdown.hidden = true;
    createRetailPanel.hidden = true;
    state.showCreateRetail = false;
    crDupSlot.hidden = true;
    crDupSlot.innerHTML = '';
    syncPartnerFieldUi();
    renderQuoteFeedback();
    resetSubmissionKey();
  }

  function applySelectedPartner(c) {
    const rawType = normalizeQuickCustomerType(c.customerType || state.partnerCustomerType || 'CTV');
    const actualType = rawType === 'AGENCY' ? 'AGENCY' : 'CTV';
    const pId = String(c.customerId || c.id || '');
    const pName = String(c.aliasName || c.displayName || c.ctvName || c.officialName || c.name || c.defaultGuestRepName || '').trim();
    const pCode = String(c.profileCode || c.customerCode || '').trim();
    state.customerMode = 'CTV_AGENCY';
    state.partnerCustomerType = actualType;
    state.customerType = actualType;
    custTypeSelect.value = 'CTV_AGENCY';
    clearRetailLinksState();
    state.partnerCustomerId = pId;
    state.customerId = pId;
    state.agencyId = actualType === 'AGENCY' ? pId : '';
    state.ctvName = pName;
    state.payerName = pName;
    state.ctvUid = String(c.ctvUid || '');
    state.ctvProfileCode = pCode;
    state.ctvUnidentified = false;
    ctvInput.value = pCode ? `${pName} (${pCode})` : pName;
    ctvInput.title = ctvInput.value;
    syncCustomerSourceFromProfile(c);
    partnerDropdown.hidden = true;
    createPartnerPanel.hidden = true;
    state.showCreatePartner = false;
    cpDupSlot.hidden = true;
    cpDupSlot.innerHTML = '';
    syncPartnerFieldUi();
    renderQuoteFeedback();
    resetSubmissionKey();
  }

  function syncPartnerFieldUi() {
    const isRetail = state.customerMode === 'RETAIL';
    if (isRetail) {
      // Hiện duy nhất ô chọn Khách lẻ; ẨN HOÀN TOÀN & disabled ô chọn CTV/Đại lý
      retailField.hidden = false;
      retailField.style.display = '';
      retailInput.disabled = isPersonaReadOnly;
      if (state.retailCustomerName && !retailInput.value.trim()) {
        retailInput.value = state.retailProfileCode
          ? `${state.retailCustomerName} (${state.retailProfileCode})`
          : state.retailCustomerName;
      }
      if (state.retailCustomerName) {
        retailChipSpan.textContent = `Khách lẻ${state.retailProfileCode ? ` · ${state.retailProfileCode}` : ''} · ${state.retailCustomerName}`;
        retailChipSpan.style.color = '#0F5E4D';
        retailChipSpan.hidden = false;
      } else {
        retailChipSpan.textContent = '';
        retailChipSpan.hidden = true;
      }

      ctvField.hidden = true;
      ctvField.style.display = 'none';
      ctvInput.value = '';
      ctvInput.disabled = true;
      partnerDropdown.hidden = true;
      createPartnerPanel.hidden = true;
      state.showCreatePartner = false;
      partnerChipSpan.textContent = '';
      partnerChipSpan.hidden = true;
    } else {
      // Hiện duy nhất ô chọn Cộng tác viên/Đại lý dùng chung; ẨN HOÀN TOÀN & disabled ô chọn Khách lẻ
      retailField.hidden = true;
      retailField.style.display = 'none';
      retailInput.value = '';
      retailInput.disabled = true;
      retailDropdown.hidden = true;
      createRetailPanel.hidden = true;
      state.showCreateRetail = false;
      retailChipSpan.textContent = '';
      retailChipSpan.hidden = true;

      ctvField.hidden = false;
      ctvField.style.display = '';
      ctvInput.disabled = isPersonaReadOnly;
      ctvInput.placeholder = 'Chọn hoặc tìm CTV/Đại lý (tên, SĐT, mã C/D...)';
      if (state.ctvName && !ctvInput.value.trim()) {
        ctvInput.value = state.ctvProfileCode ? `${state.ctvName} (${state.ctvProfileCode})` : state.ctvName;
      }
      const typeLbl = formatQuickCustomerTypeLabel(state.partnerCustomerType || 'CTV_AGENCY');
      cpTitle.textContent = 'Tạo mới Cộng tác viên/Đại lý tại chỗ';
      if (state.ctvName) {
        partnerChipSpan.textContent = `${typeLbl}${state.ctvProfileCode ? ` · ${state.ctvProfileCode}` : ''} · ${state.ctvName}`;
        partnerChipSpan.style.color = '#0F5E4D';
        partnerChipSpan.hidden = false;
      } else if (state.ctvUnidentified) {
        partnerChipSpan.textContent = 'Chưa xác định CTV';
        partnerChipSpan.style.color = '#B45309';
        partnerChipSpan.hidden = false;
      } else {
        partnerChipSpan.textContent = '';
        partnerChipSpan.hidden = true;
      }
    }
    retailInput.title = retailInput.value || '';
    ctvInput.title = ctvInput.value || '';
  }

  let activeCreateCustomerModal = null;
  openCreateCustBtn.addEventListener('click', () => {
    if (isPersonaReadOnly) return;
    if (activeCreateCustomerModal) {
      activeCreateCustomerModal.close();
      activeCreateCustomerModal = null;
    }
    activeCreateCustomerModal = openOrderCreateCustomerModal({
      doc,
      hostEl,
      initialCustomerType: state.customerMode === 'CTV_AGENCY' ? (state.partnerCustomerType || 'CTV') : 'RETAIL',
      initialName: state.customerMode === 'CTV_AGENCY' ? (state.ctvName || '') : (state.retailCustomerName || guestNameInput.value.trim()),
      initialPhone: state.guestPhone || '',
      initialCustomerSource: state.customerSourceTouched ? (state.customerSource || '') : '',
      client: ctx.client,
      onToast: ctx.onToast,
      onSelectCustomer: (cust) => {
        const cType = normalizeQuickCustomerType(cust?.customerType);
        if (cType === 'RETAIL') {
          const createdName = String(cust?.defaultGuestRepName || cust?.aliasName || cust?.name || '').trim();
          const createdPhone = String(cust?.phone || '').trim();
          if (createdName) {
            state.guestRepName = createdName;
            guestNameInput.value = createdName;
          }
          if (createdPhone) {
            state.guestPhone = createdPhone;
            phoneInput.value = createdPhone;
          }
          applySelectedRetailCustomer(cust);
        } else {
          applySelectedPartner(cust);
        }
      },
      onClose: () => {
        activeCreateCustomerModal = null;
      }
    });
  });

  async function doRetailSearch(q) {
    if (state.customerMode !== 'RETAIL') {
      retailDropdown.hidden = true;
      return;
    }
    if (!ctx.client || typeof ctx.client.searchCustomers !== 'function') return;
    const seq = ++retailSearchSeq;
    try {
      const res = await ctx.client.searchCustomers(q, { customerType: 'RETAIL', limit: 100 });
      if (destroyed || seq !== retailSearchSeq || state.customerMode !== 'RETAIL') return;
      const rawRows = Array.isArray(res?.customers) ? res.customers : (Array.isArray(res?.items) ? res.items : []);
      const rows = filterQuickCustomersByMode(rawRows, 'RETAIL', q);
      retailDropdown.innerHTML = '';
      if (!rows.length) {
        const empty = mkEl('div', 'ops-combo-item ops-combo-empty-hint', 'Ko tìm thấy CTV/ khách?\nNhập để tạo ngay!');
        empty.style.whiteSpace = 'pre-line';
        retailDropdown.appendChild(empty);
      } else {
        for (const c of rows.slice(0, 12)) {
          const b = mkEl('button', 'ops-combo-item');
          b.type = 'button';
          const rName = c.aliasName || c.displayName || c.defaultGuestRepName || c.officialName || c.name || 'Chưa rõ tên';
          const rCode = c.profileCode || c.customerCode || c.customerId || '';
          b.append(
            mkEl('span', 'ops-combo-title', rCode ? `${rName} · Khách lẻ · ${rCode}` : `${rName} · Khách lẻ`),
            mkEl('span', 'ops-combo-meta', [c.phone || 'Chưa có SĐT', c.email || ''].filter(Boolean).join(' · '))
          );
          b.addEventListener('mousedown', (ev) => {
            ev.preventDefault();
            applySelectedRetailCustomer(c);
          });
          retailDropdown.appendChild(b);
        }
      }
      retailDropdown.hidden = false;
    } catch (_) {
      retailDropdown.hidden = true;
    }
  }

  retailInput.addEventListener('input', () => {
    if (state.customerMode !== 'RETAIL') {
      retailInput.value = '';
      return;
    }
    state.retailCustomerName = retailInput.value;
    state.retailProfileCode = '';
    state.retailCustomerId = '';
    state.customerId = '';
    clearTimeout(retailSearchTimer);
    const q = retailInput.value.trim();
    retailSearchTimer = setTimeout(() => doRetailSearch(q), 180);
    resetSubmissionKey();
  });
  retailInput.addEventListener('focus', () => {
    if (state.customerMode === 'RETAIL') doRetailSearch(state.retailCustomerId ? '' : retailInput.value.trim());
  });
  retailInput.addEventListener('click', () => {
    if (state.customerMode === 'RETAIL' && retailDropdown.hidden) doRetailSearch(state.retailCustomerId ? '' : retailInput.value.trim());
  });
  retailInput.addEventListener('blur', () => setTimeout(() => { retailDropdown.hidden = true; }, 160));

  crSaveBtn.addEventListener('click', async () => {
    const rName = crNameInp.value.trim();
    const rPhone = crPhoneInp.value.trim();
    const rEmail = crEmailInp.value.trim();
    if (!rName) {
      ctx.onToast?.('Vui lòng nhập Tên khách lẻ.', 'warn');
      crNameInp.focus();
      return;
    }
    if (!rPhone) {
      ctx.onToast?.('Vui lòng nhập Số điện thoại bắt buộc.', 'warn');
      crPhoneInp.focus();
      return;
    }
    const cleanSourceKey = normalizeStrictOrderCustomerSourceKey(state.customerSource);
    if (!cleanSourceKey) {
      ctx.onToast?.('Vui lòng chọn Nguồn khách hàng (bắt buộc) trước khi tạo khách mới.', 'warn');
      customerSourceSelect.classList.add('is-empty');
      customerSourceSelect.focus();
      return;
    }
    if (crSaveBtn.disabled) return;
    crSaveBtn.disabled = true;
    crDupSlot.hidden = true;
    crDupSlot.innerHTML = '';
    try {
      const res = await ctx.client.createCustomer({
        strictRequired: true,
        customerType: 'RETAIL',
        name: rName,
        aliasName: rName,
        defaultGuestRepName: rName,
        phone: rPhone,
        email: rEmail,
        customerSource: cleanSourceKey,
        sourceChannel: cleanSourceKey
      });
      if (destroyed) return;
      const created = res?.customer || res?.data || res || {};
      applySelectedRetailCustomer({
        ...created,
        customerId: created.customerId || created.id || '',
        profileCode: created.profileCode || created.customerCode || '',
        customerType: 'RETAIL',
        aliasName: created.aliasName || created.displayName || rName,
        defaultGuestRepName: created.defaultGuestRepName || rName,
        name: created.name || rName,
        phone: created.phone || rPhone
      });
      ctx.onToast?.(res?.notice || 'Đã tạo mới Khách lẻ và gắn vào đơn.', 'success');
    } catch (err) {
      if (destroyed) return;
      const errCode = String(err?.code || err?.payload?.code || err?.payload?.error || '').toUpperCase();
      const singleEx = err?.payload?.existingCustomer || err?.existingCustomer || null;
      const existingList = Array.isArray(err?.payload?.existingCustomers)
        ? err.payload.existingCustomers
        : (Array.isArray(err?.existingCustomers)
          ? err.existingCustomers
          : (Array.isArray(err?.payload?.matches)
            ? err.payload.matches
            : (singleEx ? [singleEx] : [])));
      if (err?.status === 409 || errCode === 'CUSTOMER_ALREADY_IN_YOUR_LIST' || errCode.includes('DUPLICATE') || existingList.length > 0) {
        if (existingList.length) {
          crDupSlot.hidden = false;
          const warn = mkEl('div', 'ops-alert ops-alert-amber');
          warn.style.marginBottom = '0';
          const wTitle = mkEl('div', '', err?.message || 'Số điện thoại này đã có trong danh sách của bạn — chọn dùng hồ sơ cũ:');
          wTitle.style.fontWeight = '700';
          warn.appendChild(wTitle);
          for (const ex of existingList) {
            const row = mkEl('div');
            row.style.display = 'flex';
            row.style.alignItems = 'center';
            row.style.justifyContent = 'space-between';
            row.style.gap = '8px';
            row.style.marginTop = '6px';
            const exCode = ex.profileCode || ex.customerCode || ex.customerId || '';
            const exName = ex.aliasName || ex.defaultGuestRepName || ex.name || 'Hồ sơ cũ';
            const info = mkEl('span', '', `${exName} · ${formatQuickCustomerTypeLabel(ex.customerType)}${exCode ? ` · ${exCode}` : ''} · ${ex.phone || rPhone}`);
            info.style.fontSize = '12.5px';
            const useBtn = mkEl('button', 'ops-btn ops-btn-outline ops-btn-sm', 'Dùng hồ sơ này');
            useBtn.type = 'button';
            useBtn.setAttribute('data-action', 'use-existing-retail');
            useBtn.addEventListener('click', () => applySelectedRetailCustomer(ex));
            row.append(info, useBtn);
            warn.appendChild(row);
          }
          crDupSlot.appendChild(warn);
        } else {
          const exCode = err?.payload?.existingProfileCode ? ` (${err.payload.existingProfileCode})` : '';
          ctx.onToast?.(`Số điện thoại này đã có trong danh sách khách của bạn${exCode}. Vui lòng chọn từ ô tìm kiếm.`, 'warn');
          doRetailSearch(rPhone);
        }
      } else {
        ctx.onToast?.(err?.message || 'Không thể tạo hồ sơ khách lẻ.', 'error');
      }
    } finally {
      if (!destroyed) crSaveBtn.disabled = false;
    }
  });

  async function doPartnerSearch(q) {
    if (state.customerMode !== 'CTV_AGENCY') {
      partnerDropdown.hidden = true;
      return;
    }
    if (!ctx.client || typeof ctx.client.searchCustomers !== 'function') return;
    const seq = ++partnerSearchSeq;
    try {
      const res = await ctx.client.searchCustomers(q, { customerType: 'ALL', customerMode: 'CTV_AGENCY', limit: 100 });
      if (destroyed || seq !== partnerSearchSeq || state.customerMode !== 'CTV_AGENCY') return;
      const rawRows = Array.isArray(res?.customers) ? res.customers : (Array.isArray(res?.items) ? res.items : []);
      const rows = filterQuickCustomersByMode(rawRows, 'CTV_AGENCY', q);
      partnerDropdown.innerHTML = '';
      if (!rows.length) {
        const empty = mkEl('div', 'ops-combo-item ops-combo-empty-hint', 'Ko tìm thấy CTV/ khách?\nNhập để tạo ngay!');
        empty.style.whiteSpace = 'pre-line';
        partnerDropdown.appendChild(empty);
      } else {
        for (const c of rows.slice(0, 12)) {
          const b = mkEl('button', 'ops-combo-item');
          b.type = 'button';
          const pName = c.aliasName || c.displayName || c.ctvName || c.defaultGuestRepName || c.name || 'Chưa rõ tên';
          const pCode = c.profileCode || c.customerCode || c.customerId || '';
          const pTypeLbl = formatQuickCustomerTypeLabel(c.customerType);
          b.append(
            mkEl('span', 'ops-combo-title', pCode ? `${pName} · ${pTypeLbl} · ${pCode}` : `${pName} · ${pTypeLbl}`),
            mkEl('span', 'ops-combo-meta', [c.phone || 'Chưa có SĐT', c.email || ''].filter(Boolean).join(' · '))
          );
          b.addEventListener('mousedown', (ev) => {
            ev.preventDefault();
            applySelectedPartner(c);
          });
          partnerDropdown.appendChild(b);
        }
      }
      partnerDropdown.hidden = false;
    } catch (_) {
      partnerDropdown.hidden = true;
    }
  }

  ctvInput.addEventListener('input', () => {
    if (state.customerMode !== 'CTV_AGENCY') {
      state.ctvName = '';
      ctvInput.value = '';
      return;
    }
    state.ctvName = ctvInput.value;
    state.payerName = ctvInput.value;
    state.ctvProfileCode = '';
    state.partnerCustomerId = '';
    state.agencyId = '';
    state.ctvUid = '';
    state.customerId = '';
    if (state.ctvName.trim()) state.ctvUnidentified = false;
    clearTimeout(partnerSearchTimer);
    const q = ctvInput.value.trim();
    partnerSearchTimer = setTimeout(() => doPartnerSearch(q), 180);
    resetSubmissionKey();
  });
  ctvInput.addEventListener('focus', () => {
    if (state.customerMode === 'CTV_AGENCY') doPartnerSearch(state.partnerCustomerId ? '' : ctvInput.value.trim());
  });
  ctvInput.addEventListener('click', () => {
    if (state.customerMode === 'CTV_AGENCY' && partnerDropdown.hidden) doPartnerSearch(state.partnerCustomerId ? '' : ctvInput.value.trim());
  });
  ctvInput.addEventListener('blur', () => setTimeout(() => { partnerDropdown.hidden = true; }, 160));

  cpSaveBtn.addEventListener('click', async () => {
    const pSubType = cpSubTypeSel.value === 'AGENCY' ? 'AGENCY' : 'CTV';
    const pName = cpNameInp.value.trim();
    const pPhone = cpPhoneInp.value.trim();
    const pEmail = cpEmailInp.value.trim();
    if (!pName) {
      ctx.onToast?.('Vui lòng nhập Tên Cộng tác viên/Đại lý.', 'warn');
      cpNameInp.focus();
      return;
    }
    if (!pPhone) {
      ctx.onToast?.('Vui lòng nhập Số điện thoại bắt buộc.', 'warn');
      cpPhoneInp.focus();
      return;
    }
    const cleanPartnerSourceKey = normalizeStrictOrderCustomerSourceKey(state.customerSource);
    if (!cleanPartnerSourceKey) {
      ctx.onToast?.('Vui lòng chọn Nguồn khách hàng (bắt buộc) trước khi tạo khách mới.', 'warn');
      customerSourceSelect.classList.add('is-empty');
      customerSourceSelect.focus();
      return;
    }
    if (cpSaveBtn.disabled) return;
    cpSaveBtn.disabled = true;
    cpDupSlot.hidden = true;
    cpDupSlot.innerHTML = '';
    try {
      const res = await ctx.client.createCustomer({
        strictRequired: true,
        customerType: pSubType,
        name: pName,
        aliasName: pName,
        defaultGuestRepName: pName,
        ctvName: pName,
        phone: pPhone,
        email: pEmail,
        customerSource: cleanPartnerSourceKey,
        sourceChannel: cleanPartnerSourceKey
      });
      if (destroyed) return;
      const created = res?.customer || res?.data || res || {};
      const resolvedPartnerType = normalizeQuickCustomerType(created.customerType || pSubType) === 'AGENCY' ? 'AGENCY' : 'CTV';
      applySelectedPartner({
        ...created,
        customerId: created.customerId || created.id || '',
        profileCode: created.profileCode || created.customerCode || '',
        customerType: resolvedPartnerType,
        aliasName: created.aliasName || created.displayName || pName,
        ctvName: created.ctvName || created.name || pName,
        defaultGuestRepName: created.defaultGuestRepName || pName,
        ctvUid: created.ctvUid || '',
        phone: created.phone || pPhone
      });
      ctx.onToast?.(res?.notice || `Đã tạo mới ${formatQuickCustomerTypeLabel(resolvedPartnerType)} và gắn vào đơn.`, 'success');
    } catch (err) {
      if (destroyed) return;
      const errCode = String(err?.code || err?.payload?.code || err?.payload?.error || '').toUpperCase();
      const singleEx = err?.payload?.existingCustomer || err?.existingCustomer || null;
      const existingList = Array.isArray(err?.payload?.existingCustomers)
        ? err.payload.existingCustomers
        : (Array.isArray(err?.existingCustomers)
          ? err.existingCustomers
          : (Array.isArray(err?.payload?.matches)
            ? err.payload.matches
            : (singleEx ? [singleEx] : [])));
      if (err?.status === 409 || errCode === 'CUSTOMER_ALREADY_IN_YOUR_LIST' || errCode.includes('DUPLICATE') || existingList.length > 0) {
        if (existingList.length) {
          cpDupSlot.hidden = false;
          const warn = mkEl('div', 'ops-alert ops-alert-amber');
          warn.style.marginBottom = '0';
          const wTitle = mkEl('div', '', err?.message || 'Số điện thoại này đã tồn tại trong danh sách của bạn — chọn dùng hồ sơ cũ:');
          wTitle.style.fontWeight = '700';
          warn.appendChild(wTitle);
          for (const ex of existingList) {
            const row = mkEl('div');
            row.style.display = 'flex';
            row.style.alignItems = 'center';
            row.style.justifyContent = 'space-between';
            row.style.gap = '8px';
            row.style.marginTop = '6px';
            const exCode = ex.profileCode || ex.customerCode || ex.customerId || '';
            const exName = ex.aliasName || ex.ctvName || ex.defaultGuestRepName || ex.name || 'Hồ sơ cũ';
            const info = mkEl('span', '', `${exName} · ${formatQuickCustomerTypeLabel(ex.customerType)}${exCode ? ` · ${exCode}` : ''} · ${ex.phone || pPhone}`);
            info.style.fontSize = '12.5px';
            const useBtn = mkEl('button', 'ops-btn ops-btn-outline ops-btn-sm', 'Dùng hồ sơ này');
            useBtn.type = 'button';
            useBtn.setAttribute('data-action', 'use-existing-partner');
            useBtn.addEventListener('click', () => applySelectedPartner(ex));
            row.append(info, useBtn);
            warn.appendChild(row);
          }
          cpDupSlot.appendChild(warn);
        } else {
          const exCode = err?.payload?.existingProfileCode ? ` (${err.payload.existingProfileCode})` : '';
          ctx.onToast?.(`Số điện thoại này đã có trong danh sách của bạn${exCode}. Vui lòng chọn từ ô tìm kiếm.`, 'warn');
          doPartnerSearch(pPhone);
        }
      } else {
        ctx.onToast?.(err?.message || 'Không thể tạo hồ sơ Cộng tác viên/Đại lý.', 'error');
      }
    } finally {
      if (!destroyed) cpSaveBtn.disabled = false;
    }
  });

  custTypeSelect.addEventListener('change', () => {
    const nextMode = normalizeQuickCustomerMode(custTypeSelect.value);
    state.customerMode = nextMode;
    custTypeSelect.value = nextMode;
    if (nextMode === 'RETAIL') {
      // Đổi sang Khách lẻ -> XÓA SẠCH ngay mọi liên kết CTV/Đại lý cũ
      clearPartnerLinksState();
      state.customerType = 'RETAIL';
      state.customerId = state.retailCustomerId || '';
    } else {
      // Đổi sang Cộng tác viên/Đại lý -> XÓA SẠCH ngay mọi liên kết Khách lẻ cũ
      clearRetailLinksState();
      state.partnerCustomerType = state.partnerCustomerType === 'AGENCY' ? 'AGENCY' : 'CTV';
      state.customerType = state.partnerCustomerType;
      state.customerId = state.partnerCustomerId || '';
    }
    syncPartnerFieldUi();
    renderQuoteFeedback();
    resetSubmissionKey();
  });
  syncPartnerFieldUi();

  // Chọn gợi ý ở ô Khách nhận phòng *: TUYỆT ĐỐI KHÔNG tự đổi Loại khách hay ghi đè liên kết đối tác!
  function applySelectedCustomer(c) {
    const explicitGuestName = String(c.defaultGuestRepName || c.aliasName || c.name || '').trim();
    if (explicitGuestName) {
      state.guestRepName = explicitGuestName;
      guestNameInput.value = state.guestRepName;
    }
    if (c.phone) {
      state.guestPhone = String(c.phone || '').trim();
      phoneInput.value = state.guestPhone;
    }
    if (c.notes && !state.guestNote) {
      state.guestNote = String(c.notes || '');
    }
    // Chỉ gắn retailCustomerId nếu đang ở chế độ Khách lẻ, bản ghi đích thực là RETAIL và chưa chọn khách lẻ
    if (
      state.customerMode === 'RETAIL'
      && normalizeQuickCustomerType(c.customerType) === 'RETAIL'
    ) {
      const rId = String(c.customerId || c.id || '');
      const rName = String(c.aliasName || c.displayName || c.defaultGuestRepName || c.name || '').trim();
      const rCode = String(c.profileCode || c.customerCode || '').trim();
      if (rId && !state.retailCustomerId) {
        state.retailCustomerId = rId;
        state.customerId = rId;
        state.retailCustomerName = rName;
        state.retailProfileCode = rCode;
        retailInput.value = rCode ? `${rName} (${rCode})` : rName;
    retailInput.title = retailInput.value;
        syncPartnerFieldUi();
      }
      syncCustomerSourceFromProfile(c);
    }
    custDropdown.hidden = true;
    resetSubmissionKey();
  }

  async function doCustomerSearch(q) {
    if (!q || !ctx.client || typeof ctx.client.searchCustomers !== 'function') {
      custDropdown.hidden = true;
      return;
    }
    try {
      const res = await ctx.client.searchCustomers(q);
      if (destroyed) return;
      const list = Array.isArray(res?.customers) ? res.customers : (Array.isArray(res?.items) ? res.items : []);
      custDropdown.innerHTML = '';
      if (!list.length) {
        custDropdown.hidden = true;
        return;
      }
      for (const c of list.slice(0, 8)) {
        const btn = mkEl('button', 'ops-combo-item');
        btn.type = 'button';
        btn.append(
          mkEl('span', 'ops-combo-title', c.defaultGuestRepName || c.aliasName || c.name || 'Chưa rõ tên'),
          mkEl('span', 'ops-combo-meta', [c.phone || 'Chưa có SĐT', formatQuickCustomerTypeLabel(c.customerType)].filter(Boolean).join(' · '))
        );
        btn.addEventListener('mousedown', (ev) => {
          ev.preventDefault();
          applySelectedCustomer(c);
        });
        custDropdown.appendChild(btn);
      }
      custDropdown.hidden = false;
    } catch (_) {
      custDropdown.hidden = true;
    }
  }

  guestNameInput.addEventListener('input', () => {
    state.guestRepName = guestNameInput.value;
    resetSubmissionKey();
    clearTimeout(customerSearchTimer);
    const q = guestNameInput.value.trim();
    customerSearchTimer = setTimeout(() => doCustomerSearch(q), 240);
  });
  guestNameInput.addEventListener('blur', () => setTimeout(() => { custDropdown.hidden = true; }, 160));

  // 1-row pax counters: Người lớn | Trẻ em | Em bé + dynamic child/infant age inputs
  const paxRow = mkEl('div', 'ops-qv10-pax-row');
  paxRow.setAttribute('data-pax-inline', 'true');
  const paxInputs = {};

  function setPaxCount(key, nextVal, minVal) {
    const n = Number.isFinite(Number(nextVal)) ? Math.max(minVal, Math.min(99, Math.floor(Number(nextVal)))) : minVal;
    state[key] = n;
    if (paxInputs[key]) paxInputs[key].value = String(n);
    if (key === 'children') {
      if (n === 0) {
        state.childAgesList = [];
        clearChildAgesIfZero(0, state);
      } else {
        while (state.childAgesList.length < n) state.childAgesList.push('');
        if (state.childAgesList.length > n) state.childAgesList.length = n;
      }
      syncChildAgesFromList();
      renderDynamicAgeInputs();
    } else if (key === 'infants') {
      if (n === 0) {
        state.infantAgesList = [];
      } else {
        while (state.infantAgesList.length < n) state.infantAgesList.push('');
        if (state.infantAgesList.length > n) state.infantAgesList.length = n;
      }
      renderDynamicAgeInputs();
    }
    syncAllServicePaxLabels();
    resetSubmissionKey();
  }

  for (const pDef of [
    { key: 'adults', label: 'Người lớn', min: 1 },
    { key: 'children', label: 'Trẻ em', min: 0 },
    { key: 'infants', label: 'Em bé', min: 0 }
  ]) {
    const f = mkEl('div', 'ops-field');
    const l = mkEl('label', 'ops-label', pDef.label);
    const stepper = mkEl('div', 'ops-qv10-stepper');

    const decBtn = mkEl('button', 'ops-qv10-step-btn', '-');
    decBtn.type = 'button';
    decBtn.setAttribute('data-pax-dec', pDef.key);
    decBtn.setAttribute('aria-label', `Giảm ${pDef.label}`);
    decBtn.addEventListener('click', () => setPaxCount(pDef.key, state[pDef.key] - 1, pDef.min));

    const inp = doc.createElement('input');
    inp.type = 'number';
    inp.min = String(pDef.min);
    inp.max = '99';
    inp.step = '1';
    inp.className = 'ops-input';
    inp.setAttribute('data-pax-field', pDef.key);
    inp.setAttribute('data-qty-field', pDef.key);
    inp.setAttribute('aria-label', pDef.label);
    inp.value = String(state[pDef.key]);
    const onPaxInp = () => {
      const raw = String(inp.value ?? '').trim();
      setPaxCount(pDef.key, raw === '' ? pDef.min : Number(raw), pDef.min);
    };
    inp.addEventListener('input', onPaxInp);
    inp.addEventListener('change', onPaxInp);

    const incBtn = mkEl('button', 'ops-qv10-step-btn', '+');
    incBtn.type = 'button';
    incBtn.setAttribute('data-pax-inc', pDef.key);
    incBtn.setAttribute('aria-label', `Tăng ${pDef.label}`);
    incBtn.addEventListener('click', () => setPaxCount(pDef.key, state[pDef.key] + 1, pDef.min));

    paxInputs[pDef.key] = inp;
    stepper.append(decBtn, inp, incBtn);
    f.append(l, stepper);
    paxRow.appendChild(f);
  }

  // Dynamic Child / Infant Age Inputs Box (hidden & 0 inputs when children === 0 && infants === 0)
  const childAgesBox = mkEl('div', 'ops-field');
  childAgesBox.setAttribute('data-child-ages-box', 'true');
  childAgesBox.hidden = !(state.children > 0 || state.infants > 0);

  const childAgesGrid = mkEl('div', 'ops-qv10-ages-grid');
  childAgesGrid.setAttribute('data-child-ages-grid', 'true');

  const childAgesHint = mkEl('p', 'ops-help');
  childAgesHint.setAttribute('data-child-ages-hint', 'true');
  childAgesHint.hidden = true;

  const childAgesError = mkEl('p', 'ops-help');
  childAgesError.setAttribute('data-child-ages-error', 'true');
  childAgesError.setAttribute('role', 'alert');
  childAgesError.style.color = '#DC2626';
  childAgesError.style.fontWeight = '600';
  childAgesError.hidden = true;

  childAgesBox.append(childAgesGrid, childAgesHint, childAgesError);

  function syncChildAgesFromList() {
    if (state.children <= 0) {
      state.childAgesRaw = '';
      return;
    }
    const nonEmpty = state.childAgesList.map((s) => String(s || '').trim()).filter(Boolean);
    state.childAgesRaw = nonEmpty.join(', ');
  }

  function evaluateChildAges() {
    syncChildAgesFromList();
    return parseChildAgesAndBirthdates(state.children > 0 ? state.childAgesRaw : '', {
      expectedCount: state.children > 0 ? state.children : 0,
      checkInDate: state.checkIn,
      todayIso: getVnTodayIso()
    });
  }

  function renderChildAgesFeedback() {
    const res = evaluateChildAges();
    if (state.children <= 0) {
      childAgesError.hidden = true;
      childAgesError.textContent = '';
      childAgesHint.hidden = true;
      childAgesHint.textContent = '';
      return res;
    }
    if (!res.ok) {
      childAgesError.hidden = false;
      childAgesError.textContent = res.errors.join(' ');
      childAgesHint.hidden = true;
      return res;
    }
    childAgesError.hidden = true;
    childAgesError.textContent = '';
    if (!res.empty) {
      const emailLine = formatChildrenEmailLine({
        childrenCount: state.children,
        childAgesRaw: res.childAgesRaw,
        childAgesEntries: res.childAgesEntries,
        checkInDate: state.checkIn
      });
      childAgesHint.textContent = emailLine ? `Hiển thị trên email: ${emailLine}` : '';
      childAgesHint.hidden = !emailLine;
    } else {
      childAgesHint.hidden = true;
    }
    return res;
  }

  function renderDynamicAgeInputs() {
    childAgesGrid.innerHTML = '';
    const hasKids = state.children > 0 || state.infants > 0;
    childAgesBox.hidden = !hasKids;
    if (!hasKids) {
      renderChildAgesFeedback();
      return;
    }
    for (let i = 0; i < state.children; i += 1) {
      const cell = mkEl('div', 'ops-field');
      const lbl = mkEl('label', 'ops-label', `Tuổi trẻ em ${i + 1}`);
      const inp = doc.createElement('input');
      inp.type = 'text';
      inp.className = 'ops-input';
      inp.setAttribute('data-child-age-input', String(i));
      inp.setAttribute('data-age-group', 'child');
      inp.setAttribute('aria-label', `Tuổi trẻ em ${i + 1}`);
      inp.placeholder = 'VD: 8 hoặc 2-2-2019';
      inp.value = state.childAgesList[i] || '';
      inp.addEventListener('input', () => {
        state.childAgesList[i] = inp.value;
        syncChildAgesFromList();
        renderChildAgesFeedback();
        resetSubmissionKey();
      });
      cell.append(lbl, inp);
      childAgesGrid.appendChild(cell);
    }
    for (let j = 0; j < state.infants; j += 1) {
      const cell = mkEl('div', 'ops-field');
      const lbl = mkEl('label', 'ops-label', `Tuổi em bé ${j + 1}`);
      const inp = doc.createElement('input');
      inp.type = 'text';
      inp.className = 'ops-input';
      inp.setAttribute('data-infant-age-input', String(j));
      inp.setAttribute('data-age-group', 'infant');
      inp.setAttribute('aria-label', `Tuổi em bé ${j + 1}`);
      inp.placeholder = 'VD: 0 hoặc 1 tuổi';
      inp.value = state.infantAgesList[j] || '';
      inp.addEventListener('input', () => {
        state.infantAgesList[j] = inp.value;
        resetSubmissionKey();
      });
      cell.append(lbl, inp);
      childAgesGrid.appendChild(cell);
    }
    renderChildAgesFeedback();
  }

  renderDynamicAgeInputs();

  custDesktopRow.append(custGrid, paxRow);
  customerCard.append(custCardHead, createCustPanel, custDesktopRow, createRetailPanel, createPartnerPanel, childAgesBox);

  function formatServicePaxSummary() {
    return `${state.adults} NL \u00b7 ${state.children} TE \u00b7 ${state.infants} EB`;
  }

  function syncAllServicePaxLabels() {
    const txt = formatServicePaxSummary();
    for (const el of hostEl.querySelectorAll('[data-service-pax-summary="true"]')) {
      el.textContent = txt;
    }
  }

  // ---------------------------------------------------------------------------
  // 2. Hotel / Service Card (01 / Khách sạn + Meta Row + Room Lines + Inline Actions + Surcharges)
  // ---------------------------------------------------------------------------
  const serviceCard = mkEl('div', 'ops-qv10-card');
  serviceCard.setAttribute('data-qv10-card', 'service');
  serviceCard.setAttribute('data-quick-service-index', '0');

  const serviceCardHead = mkEl('div', 'ops-qv10-card-head');
  const serviceTitleWrap = mkEl('div', 'ops-qv10-card-title-wrap');
  const serviceCardTitle = mkEl('h2', 'ops-qv10-card-title');
  const serviceCardNumSpan = mkEl('span', 'ops-v58-svc-num', '01 / ');
  const serviceCardTitleText = mkEl('span', '', 'Khách sạn');
  serviceCardTitleText.setAttribute('data-service-title-text', 'true');
  serviceCardTitle.append(serviceCardNumSpan, serviceCardTitleText);
  const nightsBadge = mkEl('span', 'ops-qv10-nights-badge', `${initNights} đêm`);
  nightsBadge.setAttribute('data-quick-nights-badge', 'true');
  const servicePaxSummaryEl = mkEl('span', 'ops-v58-svc-pax', formatServicePaxSummary());
  servicePaxSummaryEl.setAttribute('data-service-pax-summary', 'true');
  serviceTitleWrap.append(serviceCardTitle, nightsBadge, servicePaxSummaryEl);

  const serviceHeadActions = mkEl('div', 'ops-v58-svc-head-actions');
  const serviceSendEmailBtn = mkEl('button', 'ops-qv10-link-crimson ops-v58-desktop-only', 'Gửi email');
  serviceSendEmailBtn.type = 'button';
  serviceSendEmailBtn.setAttribute('data-action', 'service-send-email');
  serviceSendEmailBtn.disabled = isPersonaReadOnly;
  serviceSendEmailBtn.addEventListener('click', () => {
    if (isPersonaReadOnly) return;
    submitOrder({ openEmailAfter: true });
  });
  const serviceMoreBtn = mkEl('button', 'ops-v58-icon-btn ops-v58-desktop-only');
  serviceMoreBtn.type = 'button';
  serviceMoreBtn.setAttribute('data-action', 'service-more');
  serviceMoreBtn.setAttribute('aria-label', 'Tùy chọn dịch vụ');
  serviceMoreBtn.appendChild(makeMoreDotsSvg(doc));
  serviceMoreBtn.addEventListener('click', () => {
    if (typeof emailInput !== 'undefined' && emailInput) emailInput.focus();
  });
  serviceHeadActions.append(serviceSendEmailBtn, serviceMoreBtn);
  serviceCardHead.append(serviceTitleWrap, serviceHeadActions);

  // Meta row wrapper: Mobile keeps Type+CODE -> Supplier -> Date; Desktop (>=1024px) lays out 1 horizontal row: Loại dịch vụ * | Nhà cung cấp * | Nhận phòng -> Trả phòng * | CODE
  const serviceMetaGrid = mkEl('div', 'ops-v58-svc-meta');
  serviceMetaGrid.setAttribute('data-service-meta-grid', 'true');

  // M09-B: Hàng 1 gồm Loại dịch vụ (~62%, mặc định Khách sạn khi Booking) + CODE (~38%, nhãn CODE / Nhập CODE)
  const serviceTypeCodeRow = mkEl('div', 'ops-qv10-type-code-row');
  serviceTypeCodeRow.setAttribute('data-service-type-code-row', 'true');

  const serviceTypeField = mkEl('div', 'ops-field ops-qv10-type-field');
  const serviceTypeLabel = makeRequiredLabel(doc, 'Loại dịch vụ', true);
  const serviceTypeSelect = doc.createElement('select');
  serviceTypeSelect.className = 'ops-select';
  serviceTypeSelect.setAttribute('data-field', 'serviceType');
  serviceTypeSelect.setAttribute('aria-label', 'Loại dịch vụ');
  for (const st of QUICK_SERVICE_TYPES) {
    const opt = doc.createElement('option');
    opt.value = st.value;
    opt.textContent = st.label;
    serviceTypeSelect.appendChild(opt);
  }
  serviceTypeSelect.value = QUICK_SERVICE_TYPES.some((st) => st.value === state.serviceType) ? state.serviceType : 'hotel';
  serviceTypeSelect.addEventListener('change', () => {
    const nextType = String(serviceTypeSelect.value || 'hotel').trim().toLowerCase();
    if (state.serviceType === nextType) return;
    state.serviceType = nextType;
    if (nextType === 'hotel' && state.orderType === 'RETAIL_SERVICE') {
      state.orderType = 'BOOKING';
    } else if (nextType !== 'hotel' && state.orderType === 'BOOKING') {
      state.orderType = 'RETAIL_SERVICE';
    }
    resetSubmissionKey();
    syncTabUi();
    if (nextType === 'hotel') {
      loadHotelRoomTypes(state.selectedSupplier, { clearStale: false });
      loadQuickHotelNetPricing();
    } else if (nextType === 'ticket') {
      loadQuickTicketPricing();
    }
    mountPicker();
  });
  serviceTypeField.append(serviceTypeLabel, serviceTypeSelect);

  const codField = mkEl('div', 'ops-field ops-qv10-code-field');
  const codLabel = mkEl('label', 'ops-label', 'CODE');
  codLabel.setAttribute('data-field-label', 'supplierCodeRef');
  const codInput = doc.createElement('input');
  codInput.type = 'text';
  codInput.className = 'ops-input';
  codInput.setAttribute('data-field', 'supplierCodeRef');
  codInput.placeholder = 'Nhập CODE';
  codInput.value = state.supplierCodeRef;
  codInput.addEventListener('input', () => {
    state.supplierCodeRef = codInput.value.trim().toUpperCase();
    resetSubmissionKey();
  });
  codField.append(codLabel, codInput);
  serviceTypeCodeRow.append(serviceTypeField, codField);

  // Tour group row (TOUR_GROUP tab)
  const tourGroupRow = mkEl('div', 'ops-grid-2');
  tourGroupRow.style.marginBottom = '10px';
  tourGroupRow.hidden = state.orderType !== 'TOUR_GROUP';

  const tourNameField = mkEl('div', 'ops-field');
  const tourNameLabel = mkEl('label', 'ops-label', 'Tên đoàn / Chương trình tour');
  const tourNameInput = doc.createElement('input');
  tourNameInput.type = 'text';
  tourNameInput.className = 'ops-input';
  tourNameInput.placeholder = 'VD: Đoàn Công ty ABC';
  tourNameInput.value = state.tourGroupName;
  tourNameInput.addEventListener('input', () => {
    state.tourGroupName = tourNameInput.value;
    resetSubmissionKey();
  });
  tourNameField.append(tourNameLabel, tourNameInput);

  const tourRouteField = mkEl('div', 'ops-field');
  const tourRouteLabel = mkEl('label', 'ops-label', 'Tuyến tour');
  const tourRouteInput = doc.createElement('input');
  tourRouteInput.type = 'text';
  tourRouteInput.className = 'ops-input';
  tourRouteInput.placeholder = 'VD: Đà Nẵng – Hội An';
  tourRouteInput.value = state.routeLabel;
  tourRouteInput.addEventListener('input', () => {
    state.routeLabel = tourRouteInput.value;
    resetSubmissionKey();
  });
  tourRouteField.append(tourRouteLabel, tourRouteInput);
  tourGroupRow.append(tourNameField, tourRouteField);

  // M09-B: Hàng 2 full-width riêng cho Nhà cung cấp (catalog-only, 0 "+ Tạo NCC")
  const supplierRow = mkEl('div', 'ops-qv10-supplier-row');
  supplierRow.setAttribute('data-supplier-full-row', 'true');

  const supField = mkEl('div', 'ops-field ops-combo-wrap ops-v58-sup-field');
  const supLabel = makeRequiredLabel(doc, 'Nhà cung cấp', true);
  const supInputWrap = mkEl('div', 'ops-sup-input-wrap');
  supInputWrap.style.position = 'relative';
  supInputWrap.style.display = 'flex';
  supInputWrap.style.alignItems = 'center';
  supInputWrap.style.width = '100%';
  const supInput = doc.createElement('input');
  supInput.type = 'text';
  supInput.className = 'ops-input';
  supInput.setAttribute('data-field', 'supplierName');
  supInput.autocomplete = 'off';
  supInput.placeholder = 'Tìm tên, địa phương hoặc mã NCC...';
  supInput.value = state.supplierName;
  supInput.style.width = '100%';
  supInput.style.paddingRight = '34px';
  supInput.disabled = isPersonaReadOnly;
  const supClearBtn = doc.createElement('button');
  supClearBtn.type = 'button';
  supClearBtn.className = 'ops-sup-clear-btn';
  supClearBtn.setAttribute('data-action', 'clear-supplier');
  supClearBtn.setAttribute('aria-label', 'Xóa nhà cung cấp đã chọn');
  supClearBtn.title = 'Xóa nhà cung cấp đã chọn';
  supClearBtn.textContent = '\u00d7';
  supClearBtn.style.position = 'absolute';
  supClearBtn.style.right = '8px';
  supClearBtn.style.top = '50%';
  supClearBtn.style.transform = 'translateY(-50%)';
  supClearBtn.style.width = '24px';
  supClearBtn.style.height = '24px';
  supClearBtn.style.border = '0';
  supClearBtn.style.borderRadius = '999px';
  supClearBtn.style.background = '#E5E7EB';
  supClearBtn.style.color = '#374151';
  supClearBtn.style.fontSize = '15px';
  supClearBtn.style.fontWeight = '700';
  supClearBtn.style.lineHeight = '1';
  supClearBtn.style.alignItems = 'center';
  supClearBtn.style.justifyContent = 'center';
  supClearBtn.style.padding = '0';
  supClearBtn.style.cursor = 'pointer';
  supClearBtn.style.zIndex = '2';
  supClearBtn.hidden = true;
  supClearBtn.style.display = 'none';
  supInputWrap.append(supInput, supClearBtn);
  const supMetaLine = mkEl('div', 'ops-help');
  supMetaLine.setAttribute('data-supplier-picker-meta', 'true');
  const supDropdown = mkEl('div', 'ops-combo-dropdown');
  supDropdown.setAttribute('data-supplier-picker-menu', 'true');
  supDropdown.hidden = true;
  supField.append(supLabel, supInputWrap, supMetaLine, supDropdown);
  supplierRow.appendChild(supField);

  // Hàng 3: Nhận phòng → Trả phòng / Ngày sử dụng
  const dateRow = mkEl('div', 'ops-qv10-date-row');
  const dateField = mkEl('div', 'ops-field ops-v58-date-field');
  const dateLabel = makeRequiredLabel(doc, 'Nhận phòng \u2192 Trả phòng', true);
  const dateHost = mkEl('div');
  dateField.append(dateLabel, dateHost);
  dateRow.appendChild(dateField);
  serviceMetaGrid.append(serviceTypeCodeRow, supplierRow, dateRow);

  // Catalog Products quick-pick bar ([6.1]: shown ONLY when selected supplier has catalogProducts; never writes to master NCC)
  const catalogProductsWrap = mkEl('div');
  catalogProductsWrap.setAttribute('data-supplier-catalog-products', 'true');
  catalogProductsWrap.style.marginBottom = '10px';
  catalogProductsWrap.hidden = true;

  function renderCatalogProductsSuggestions() {
    catalogProductsWrap.innerHTML = '';
    const prods = Array.isArray(state.catalogProducts) ? state.catalogProducts : [];
    if (!state.supplierCode || prods.length === 0) {
      catalogProductsWrap.hidden = true;
      return;
    }
    catalogProductsWrap.hidden = false;
    const lbl = mkEl('div', 'ops-help', 'Gợi ý sản phẩm / dịch vụ từ danh mục NCC:');
    lbl.style.fontWeight = '600';
    const chips = mkEl('div', 'ops-qv10-catalog-chips');
    for (const prod of prods.slice(0, 12)) {
      const pName = String(prod?.name || prod?.productName || prod?.title || '').trim();
      if (!pName) continue;
      const chip = mkEl('button', 'ops-qv10-catalog-chip', pName);
      chip.type = 'button';
      chip.setAttribute('data-catalog-product-pick', pName);
      chip.addEventListener('click', () => {
        const rawSell = prod?.defaultSellVnd ?? prod?.defaultSell ?? prod?.unitSell;
        const rawNet = prod?.defaultNetVnd ?? prod?.defaultNet ?? prod?.unitNet;
        const hasValidSell = rawSell !== undefined && rawSell !== null && rawSell !== '' && Number(rawSell) > 0;
        const hasValidNet = rawNet !== undefined && rawNet !== null && rawNet !== '' && Number.isFinite(Number(rawNet));
        if (isQuickHotelMode()) {
          if (state.roomLines[0]) {
            state.roomLines[0].roomName = pName;
            state.roomName = pName;
            if (hasValidSell) {
              state.roomLines[0].unitSell = Math.round(Number(rawSell));
              state.roomLines[0].sellSource = 'manual';
              state.roomLines[0].manualSellOverride = true;
            }
            if (hasValidNet) {
              state.roomLines[0].unitNet = Math.max(0, Math.round(Number(rawNet)));
            }
            renderHotelRoomLines();
          }
        } else {
          state.roomName = pName;
          nonHotelDescInput.value = pName;
          if (hasValidSell) {
            state.nonHotelSell = Math.round(Number(rawSell));
            nonHotelSellInput.value = formatVndNumberDots(state.nonHotelSell);
          }
          if (hasValidNet) {
            state.nonHotelNet = Math.max(0, Math.round(Number(rawNet)));
            nonHotelNetInput.value = formatVndNumberDots(state.nonHotelNet);
          }
          syncFinancialUi();
        }
        resetSubmissionKey();
      });
      chips.appendChild(chip);
    }
    catalogProductsWrap.append(lbl, chips);
  }

  async function loadSupplierCatalogProducts(sup) {
    const switchSeq = supplierSwitchSeq;
    const seq = ++productLoadSeq;
    const supCode = String(sup?.supplierCode || sup?.code || '').trim().toUpperCase();
    if (!supCode) {
      state.catalogProducts = [];
      renderCatalogProductsSuggestions();
      return;
    }
    if (Array.isArray(sup?.catalogProducts) && sup.catalogProducts.length > 0) {
      state.catalogProducts = sup.catalogProducts.slice();
      renderCatalogProductsSuggestions();
      return;
    }
    state.catalogProducts = [];
    renderCatalogProductsSuggestions();
    if (typeof ctx?.client?.listSupplierProducts !== 'function') return;
    try {
      const res = await ctx.client.listSupplierProducts({ supplierCode: supCode });
      if (destroyed || seq !== productLoadSeq || switchSeq !== supplierSwitchSeq) return;
      if (String(state.supplierCode || '').trim().toUpperCase() !== supCode) return;
      const list = Array.isArray(res?.products) ? res.products : (Array.isArray(res?.items) ? res.items : []);
      state.catalogProducts = list;
      renderCatalogProductsSuggestions();
    } catch (_) {
      if (!destroyed && seq === productLoadSeq && switchSeq === supplierSwitchSeq) {
        state.catalogProducts = [];
        renderCatalogProductsSuggestions();
      }
    }
  }

  // Non-hotel fields (Dịch vụ lẻ / Tour)
  const nonHotelWrap = mkEl('div');
  nonHotelWrap.setAttribute('data-non-hotel-fields', 'true');
  nonHotelWrap.style.display = 'flex';
  nonHotelWrap.style.flexDirection = 'column';
  nonHotelWrap.style.gap = '10px';
  nonHotelWrap.hidden = state.orderType === 'BOOKING';

  const nonHotelRow1 = mkEl('div', 'ops-grid-2');
  const nonHotelDescField = mkEl('div', 'ops-field');
  const nonHotelDescLabel = mkEl('label', 'ops-label', 'Mô tả dịch vụ / chặng');
  const nonHotelDescInput = doc.createElement('input');
  nonHotelDescInput.type = 'text';
  nonHotelDescInput.className = 'ops-input';
  nonHotelDescInput.setAttribute('data-field', 'serviceDescription');
  nonHotelDescInput.placeholder = 'VD: HAN – DAD · Khứ hồi (chỉ lưu trên đơn)';
  nonHotelDescInput.value = state.roomName;
  nonHotelDescInput.addEventListener('input', () => {
    state.roomName = nonHotelDescInput.value;
    resetSubmissionKey();
  });
  nonHotelDescField.append(nonHotelDescLabel, nonHotelDescInput);

  const nonHotelQtyField = mkEl('div', 'ops-field');
  nonHotelQtyField.setAttribute('data-non-hotel-qty-box', 'true');
  const nonHotelQtyLabel = mkEl('label', 'ops-label', 'Số lượng / đơn vị');
  const roomsCountInputRef = doc.createElement('input');
  roomsCountInputRef.type = 'number';
  roomsCountInputRef.min = '1';
  roomsCountInputRef.max = '999';
  roomsCountInputRef.step = '1';
  roomsCountInputRef.className = 'ops-input';
  roomsCountInputRef.setAttribute('data-qty-field', 'roomsCount');
  roomsCountInputRef.value = String(state.roomsCount);
  const roomsCountErr = mkEl('p', 'ops-help');
  roomsCountErr.style.color = '#DC2626';
  roomsCountErr.style.fontWeight = '600';
  roomsCountErr.setAttribute('role', 'alert');
  roomsCountErr.hidden = true;
  const handleNonHotelQtyChange = () => {
    const parsed = parseStrictRoomQty(roomsCountInputRef.value);
    state.roomsCount = parsed.value;
    state.roomsCountInvalid = !parsed.ok;
    state.roomsCountError = parsed.error;
    roomsCountErr.textContent = parsed.error;
    roomsCountErr.hidden = parsed.ok;
    syncFinancialUi();
    syncActionUi();
    resetSubmissionKey();
  };
  roomsCountInputRef.addEventListener('input', handleNonHotelQtyChange);
  roomsCountInputRef.addEventListener('change', handleNonHotelQtyChange);
  nonHotelQtyField.append(nonHotelQtyLabel, roomsCountInputRef, roomsCountErr);
  nonHotelRow1.append(nonHotelDescField, nonHotelQtyField);

  const nonHotelPriceRow = mkEl('div', 'ops-grid-2');
  const nonHotelSellField = mkEl('div', 'ops-field');
  nonHotelSellField.setAttribute('data-non-hotel-sell-box', 'true');
  const nonHotelSellLabel = mkEl('label', 'ops-label', 'Giá bán dịch vụ (đ)');
  const nonHotelSellInput = doc.createElement('input');
  nonHotelSellInput.type = 'text';
  nonHotelSellInput.inputMode = 'numeric';
  nonHotelSellInput.autocomplete = 'off';
  nonHotelSellInput.className = 'ops-input';
  nonHotelSellInput.setAttribute('data-field', 'nonHotelSellTotal');
  nonHotelSellInput.placeholder = 'VD: 15.000.000';
  nonHotelSellInput.value = state.nonHotelSell > 0 ? formatVndNumberDots(state.nonHotelSell) : '';
  const nonHotelSellError = mkEl('p', 'ops-help');
  nonHotelSellError.style.color = '#DC2626';
  nonHotelSellError.hidden = true;
  nonHotelSellInput.addEventListener('input', () => {
    const parsed = parseStrictVndInput(nonHotelSellInput.value, { allowEmpty: true });
    if (!parsed.ok) {
      state.nonHotelSellInvalid = true;
      state.nonHotelSell = 0;
      nonHotelSellError.textContent = parsed.message || 'Số tiền không đúng định dạng số nguyên VND.';
      nonHotelSellError.hidden = false;
    } else {
      state.nonHotelSellInvalid = false;
      state.nonHotelSell = parsed.value ?? 0;
      nonHotelSellError.hidden = true;
      nonHotelSellError.textContent = '';
    }
    syncFinancialUi();
    resetSubmissionKey();
  });
  nonHotelSellInput.addEventListener('blur', () => {
    if (!state.nonHotelSellInvalid && state.nonHotelSell > 0) nonHotelSellInput.value = formatVndNumberDots(state.nonHotelSell);
  });
  nonHotelSellField.append(nonHotelSellLabel, nonHotelSellInput, nonHotelSellError);

  const nonHotelNetField = mkEl('div', 'ops-field');
  const nonHotelNetLabel = mkEl('label', 'ops-label', 'NET dịch vụ (đ)');
  const nonHotelNetInput = doc.createElement('input');
  nonHotelNetInput.type = 'text';
  nonHotelNetInput.inputMode = 'numeric';
  nonHotelNetInput.autocomplete = 'off';
  nonHotelNetInput.className = 'ops-input';
  nonHotelNetInput.setAttribute('data-field', 'nonHotelNetTotal');
  nonHotelNetInput.placeholder = 'Chờ NET';
  const nonHotelNetError = mkEl('p', 'ops-help');
  nonHotelNetError.style.color = '#DC2626';
  nonHotelNetError.hidden = true;
  nonHotelNetInput.addEventListener('input', () => {
    const parsed = parseStrictVndInput(nonHotelNetInput.value, { allowEmpty: true });
    if (!parsed.ok) {
      state.nonHotelNetInvalid = true;
      state.nonHotelNet = null;
      nonHotelNetError.textContent = parsed.message || 'NET không đúng định dạng số nguyên VND.';
      nonHotelNetError.hidden = false;
    } else {
      state.nonHotelNetInvalid = false;
      state.nonHotelNet = parsed.value;
      nonHotelNetError.hidden = true;
      nonHotelNetError.textContent = '';
    }
    syncFinancialUi();
    resetSubmissionKey();
  });
  nonHotelNetInput.addEventListener('blur', () => {
    if (!state.nonHotelNetInvalid && state.nonHotelNet !== null) nonHotelNetInput.value = formatVndNumberDots(state.nonHotelNet);
  });
  nonHotelNetField.append(nonHotelNetLabel, nonHotelNetInput, nonHotelNetError);

  nonHotelPriceRow.append(nonHotelSellField, nonHotelNetField);
  nonHotelWrap.append(nonHotelRow1, nonHotelPriceRow);

  // Quick Inline Ticket Section (RETAIL_SERVICE + serviceType === 'ticket' — NET-03 / NET-04 / NET-07)
  const quickTicketSection = mkEl('div', 'ops-field');
  quickTicketSection.setAttribute('data-quick-ticket-section', 'true');
  quickTicketSection.hidden = !(state.orderType === 'RETAIL_SERVICE' && state.serviceType === 'ticket');

  function isQuickHotelMode() {
    return state.serviceType === 'hotel';
  }

  function isQuickTicketMode() {
    return state.serviceType === 'ticket';
  }

  function buildQuickTicketScopeKey(ticketId = '') {
    return [
      String(state.supplierCode || state.supplierName || '').trim().toUpperCase(),
      foldQuickVi(state.ticketAttractionId || state.ticketAttractionName || ''),
      String(ticketId || state.selectedTicketId || '').trim(),
      String(state.checkIn || '').trim()
    ].join('|');
  }

  function makeQuickChevronSvg() {
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', '14');
    svg.setAttribute('height', '14');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2.4');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    const p = doc.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    p.setAttribute('points', '9 18 15 12 9 6');
    svg.appendChild(p);
    return svg;
  }

  async function loadQuickTicketPricing({ rerender = true } = {}) {
    if (!isQuickTicketMode()) return null;
    const useDate = String(state.checkIn || '').trim();
    if (!useDate) {
      state.ticketLookup = { ok: true, needsDate: true, useDate: '', attractions: [], tickets: [] };
      state.ticketLookupLoading = false;
      if (rerender) renderQuickTicketSection();
      return state.ticketLookup;
    }
    const supCode = String(state.supplierCode || '').trim().toUpperCase();
    if (!supCode || typeof ctx?.client?.lookupOrderTicketPricingNet !== 'function') {
      state.ticketLookupLoading = false;
      return state.ticketLookup;
    }
    const seq = ++ticketLookupSeq;
    state.ticketLookupLoading = true;
    try {
      const res = await ctx.client.lookupOrderTicketPricingNet({
        supplierCode: supCode,
        attractionId: state.ticketAttractionId || undefined,
        attractionName: state.ticketAttractionName || undefined,
        useDate,
        guestCounts: { adults: state.adults, children: state.children, seniors: 0, infants: state.infants }
      });
      if (destroyed || seq !== ticketLookupSeq) return null;
      const norm = normalizeOrderTicketPricingResponse(res, {
        useDate,
        guestCounts: { adults: state.adults, children: state.children, seniors: 0, infants: state.infants }
      });
      state.ticketLookup = norm;
      state.ticketLookupLoading = false;
      if (!norm.needsDate && state.selectedTicketId && state.ticketLines.length > 0) {
        const matched = norm.tickets.find((t) => t.ticketId === state.selectedTicketId || foldQuickVi(t.name) === foldQuickVi(state.selectedTicketName));
        if (matched) {
          const scopeKey = buildQuickTicketScopeKey(matched.ticketId);
          for (const ln of state.ticketLines) {
            const aud = matched.audiences.find((a) => a.key === ln.audienceKey || a.shortCode === ln.audienceShortCode);
            if (!aud) continue;
            reconcileLineNetWithMaster(ln, aud.netUnitVnd, `${scopeKey}|${aud.key}`, { isOrderLocked: isPersonaReadOnly });
            if (!isPersonaReadOnly && !ln.manualSellOverride && aud.ctvUnitVnd !== null) {
              ln.unitSell = aud.ctvUnitVnd;
            }
          }
          state.ticketScopeKey = scopeKey;
        }
      }
      if (rerender) {
        renderQuickTicketSection();
        syncFinancialUi();
      }
      return norm;
    } catch (_) {
      if (destroyed || seq !== ticketLookupSeq) return null;
      state.ticketLookupLoading = false;
      return state.ticketLookup;
    }
  }

  function applyQuickSelectedTicket(tk) {
    if (!tk || isPersonaReadOnly) return;
    const nextScope = buildQuickTicketScopeKey(tk.ticketId);
    const sameScope = Boolean(state.ticketScopeKey && state.ticketScopeKey === nextScope);
    const prevByAud = new Map();
    if (sameScope) {
      for (const ln of state.ticketLines) {
        if (ln.audienceKey) prevByAud.set(ln.audienceKey, ln);
      }
    }
    state.selectedTicketId = tk.ticketId;
    state.selectedTicketName = tk.name;
    state.ticketSearchQuery = tk.name;
    if (tk.attractionName && !state.ticketAttractionName) {
      state.ticketAttractionName = tk.attractionName;
      state.ticketAttractionId = tk.attractionId || tk.attractionName;
    }
    state.ticketScopeKey = nextScope;
    state.ticketDropdownOpen = false;
    state.roomName = tk.name;

    const activeAuds = tk.audiences.filter((a) => a.defaultQty > 0);
    const chosenAuds = activeAuds.length > 0 ? activeAuds : tk.audiences;
    state.ticketLines = chosenAuds.map((aud) => {
      const prev = prevByAud.get(aud.key);
      const audScope = `${nextScope}|${aud.key}`;
      const ln = {
        audienceKey: aud.key,
        audienceShortCode: aud.shortCode,
        audienceLabel: aud.label,
        ticketId: tk.ticketId,
        ticketName: tk.name,
        rateLineId: aud.rateLineId,
        qty: prev ? prev.qty : Math.max(1, aud.defaultQty || 1),
        unitSell: aud.ctvUnitVnd,
        unitNet: prev && prev.netManualOverride ? prev.unitNet : aud.netUnitVnd,
        netManualOverride: prev ? prev.netManualOverride === true : false,
        netScopeKey: audScope,
        masterNetVnd: aud.netUnitVnd,
        manualSellOverride: false,
        lineNote: prev ? prev.lineNote : ''
      };
      reconcileLineNetWithMaster(ln, aud.netUnitVnd, audScope, { isOrderLocked: isPersonaReadOnly });
      return ln;
    });
    renderQuickTicketSection();
    syncFinancialUi();
    resetSubmissionKey();
  }

  function renderQuickTicketSection() {
    quickTicketSection.innerHTML = '';
    if (!isQuickTicketMode()) {
      quickTicketSection.hidden = true;
      return;
    }
    quickTicketSection.hidden = false;
    const isMob = isCompactMobileOrderViewport(doc);

    const paxParts = [];
    if (state.adults > 0) paxParts.push(`${state.adults} NL`);
    if (state.children > 0) paxParts.push(`${state.children} TE`);
    const sumTicketQty = state.ticketLines.reduce((s, ln) => s + Math.max(0, Math.floor(Number(ln.qty) || 0)), 0);

    const headRow = mkEl('div');
    headRow.style.display = 'flex';
    headRow.style.alignItems = 'center';
    headRow.style.justifyContent = 'space-between';
    headRow.style.gap = '8px';
    headRow.style.marginBottom = '6px';
    const hLbl = mkEl('span', 'ops-label', isMob ? 'Loại vé tham quan' : 'Điểm tham quan & Loại vé');
    hLbl.style.margin = '0';
    const badge = mkEl('span', 'ops-qv10-nights-badge', state.ticketLines.length > 0 && sumTicketQty > 0 ? `${sumTicketQty} vé` : (paxParts.join(' \u00b7 ') || '1 NL'));
    badge.setAttribute('data-ticket-count-badge', 'true');
    headRow.append(hLbl, badge);
    quickTicketSection.appendChild(headRow);

    const attrField = mkEl('div', 'ops-field');
    attrField.style.marginBottom = '8px';
    const attrLbl = mkEl('label', 'ops-label', 'Điểm tham quan');
    const attrInp = doc.createElement('input');
    attrInp.type = 'text';
    attrInp.className = 'ops-input';
    attrInp.setAttribute('data-field', 'ticketAttraction');
    attrInp.placeholder = 'VD: VinWonders Phú Quốc';
    attrInp.value = state.ticketAttractionName || '';
    attrInp.disabled = isPersonaReadOnly;
    attrInp.addEventListener('input', () => {
      state.ticketAttractionName = attrInp.value;
      state.ticketAttractionId = attrInp.value.trim();
      state.ticketScopeKey = '';
      for (const ln of state.ticketLines) {
        ln.netManualOverride = false;
        ln.netScopeKey = '';
      }
      resetSubmissionKey();
    });
    attrInp.addEventListener('change', () => loadQuickTicketPricing());
    attrField.append(attrLbl, attrInp);
    quickTicketSection.appendChild(attrField);

    if (!String(state.checkIn || '').trim()) {
      const needDate = mkEl('div', 'tt-net-inline-state', 'Chọn ngày để xem giá');
      needDate.setAttribute('data-ticket-pricing-state', 'needs_date');
      quickTicketSection.appendChild(needDate);
      return;
    }

    const typeField = mkEl('div', 'ops-field tt-net-inline-dd-anchor');
    if (!isMob) typeField.appendChild(mkEl('label', 'ops-label', 'Loại vé'));
    const tkInp = doc.createElement('input');
    tkInp.type = 'text';
    tkInp.className = 'ops-input';
    tkInp.setAttribute('data-field', 'ticketTypeSearch');
    tkInp.autocomplete = 'off';
    tkInp.placeholder = isMob ? 'Chọn loại vé / chương trình' : 'Chọn loại vé';
    tkInp.value = state.ticketSearchQuery || state.selectedTicketName || '';
    tkInp.disabled = isPersonaReadOnly;

    const tkDd = mkEl('div', `tt-net-inline-dd${isMob ? ' is-mobile' : ''}`);
    tkDd.setAttribute('data-net-inline-dd', 'ticket');
    tkDd.hidden = !state.ticketDropdownOpen;

    const drawTkDd = (qStr) => {
      tkDd.innerHTML = '';
      const lk = state.ticketLookup;
      if (lk?.needsDate || !String(state.checkIn || '').trim()) {
        const st = mkEl('div', 'tt-net-inline-dd-empty', 'Chọn ngày để xem giá');
        st.setAttribute('data-ticket-pricing-state', 'needs_date');
        tkDd.appendChild(st);
        tkDd.hidden = false;
        return;
      }
      const listAll = Array.isArray(lk?.tickets) ? lk.tickets : [];
      const qF = foldQuickVi(qStr);
      const matched = qF ? listAll.filter((t) => foldQuickVi(`${t.name} ${t.attractionName}`).includes(qF)) : listAll;

      if (!isMob) {
        const hd = mkEl('div', 'tt-net-inline-dd-head');
        hd.setAttribute('data-net-dd-header', 'ticket');
        const h3Wrap = mkEl('div', 'tt-net-inline-dd-head-right');
        h3Wrap.append(
          mkEl('span', '', 'NET / vé'),
          mkEl('span', 'tt-net-inline-dd-head-date', formatQuickDateVi(state.checkIn))
        );
        hd.append(mkEl('span', '', 'Loại vé'), mkEl('span', '', 'Giá CTV / vé'), h3Wrap, mkEl('span', '', ''));
        tkDd.appendChild(hd);
      }

      const listEl = mkEl('div', 'tt-net-inline-dd-list');
      if (state.ticketLookupLoading && matched.length === 0) {
        listEl.appendChild(mkEl('div', 'tt-net-inline-dd-empty', 'Đang tải bảng giá vé...'));
      } else if (!matched.length) {
        listEl.appendChild(mkEl('div', 'tt-net-inline-dd-empty', 'Chưa có loại vé áp dụng cho ngày đã chọn.'));
      } else {
        for (const tk of matched) {
          const rowBtn = mkEl('button', `tt-net-inline-dd-item${tk.ticketId === state.selectedTicketId ? ' is-active' : ''}`);
          rowBtn.type = 'button';
          rowBtn.setAttribute('data-net-dd-option', tk.ticketId);
          rowBtn.setAttribute('data-ticket-option-name', tk.name);
          const hasTkCtv = tk.totalCtvVnd !== null && tk.totalCtvVnd !== undefined && Number(tk.totalCtvVnd) > 0;
          const hasTkNet = tk.totalNetVnd !== null && tk.totalNetVnd !== undefined && Number(tk.totalNetVnd) > 0;
          const ctvAria = hasTkCtv ? `${formatVndNumberDots(tk.totalCtvVnd)}đ` : 'Chờ NET';
          const netAria = hasTkNet ? `${formatVndNumberDots(tk.totalNetVnd)}đ` : 'Chờ NET';
          rowBtn.setAttribute('aria-label', `${tk.name}, Giá CTV ${ctvAria}, Giá NET ${netAria}`);

          if (isMob) {
            const leftCol = mkEl('div', 'tt-net-inline-dd-name-col');
            leftCol.appendChild(mkEl('div', 'tt-net-inline-dd-name', tk.name));
            const rightStack = mkEl('div', 'tt-net-inline-dd-prices-stack');
            const topP = mkEl('div', `tt-net-inline-dd-ctv${!hasTkCtv ? ' tt-net-inline-dd-pending' : ''}`, hasTkCtv ? formatVndNumberDots(tk.totalCtvVnd) : 'Chờ NET');
            topP.setAttribute('data-mobile-price', 'ctv');
            const botP = mkEl('div', `tt-net-inline-dd-net${!hasTkNet ? ' tt-net-inline-dd-pending' : ''}`, hasTkNet ? formatVndNumberDots(tk.totalNetVnd) : 'Chờ NET');
            botP.setAttribute('data-mobile-price', 'net');
            rightStack.append(topP, botP);
            rowBtn.append(leftCol, rightStack);
          } else {
            const nameCol = mkEl('div', 'tt-net-inline-dd-name-col');
            nameCol.appendChild(mkEl('div', 'tt-net-inline-dd-name', tk.name));
            if (tk.ruleSummary) nameCol.appendChild(mkEl('div', 'tt-net-inline-dd-sub', tk.ruleSummary));

            const ctvParts = tk.audiences.map((a) => (a.ctvUnitVnd !== null && Number(a.ctvUnitVnd) > 0 ? `${a.shortCode} ${formatVndNumberDots(a.ctvUnitVnd)}` : `${a.shortCode} Chờ NET`));
            const anyTkCtvMiss = tk.audiences.length > 0 ? tk.audiences.some((a) => a.ctvUnitVnd === null || Number(a.ctvUnitVnd) <= 0) : !hasTkCtv;
            const ctvCol = mkEl('div', `tt-net-inline-dd-ctv${anyTkCtvMiss ? ' tt-net-inline-dd-pending' : ''}`, ctvParts.length ? ctvParts.join(' \u00b7 ') : (hasTkCtv ? formatVndNumberDots(tk.totalCtvVnd) : 'Chờ NET'));

            const netCol = mkEl('div', 'tt-net-inline-dd-net');
            const allMiss = tk.audiences.length > 0 && tk.audiences.every((a) => a.netUnitVnd === null);
            const anyMiss = tk.audiences.some((a) => a.netUnitVnd === null);
            if (allMiss || (tk.audiences.length === 0 && tk.totalNetVnd === null)) {
              netCol.classList.add('tt-net-inline-dd-pending');
              netCol.textContent = 'Chờ NET';
            } else if (tk.audiences.length > 0) {
              if (anyMiss) netCol.classList.add('tt-net-inline-dd-pending');
              netCol.textContent = tk.audiences.map((a) => (a.netUnitVnd !== null ? `${a.shortCode} ${formatVndNumberDots(a.netUnitVnd)}` : `${a.shortCode} Chờ NET`)).join(' \u00b7 ');
            } else {
              netCol.textContent = formatVndNumberDots(tk.totalNetVnd);
            }
            const chev = mkEl('span', 'tt-net-inline-dd-chev');
            chev.appendChild(makeQuickChevronSvg());
            rowBtn.append(nameCol, ctvCol, netCol, chev);
          }
          rowBtn.addEventListener('mousedown', (ev) => {
            ev.preventDefault();
            applyQuickSelectedTicket(tk);
          });
          rowBtn.addEventListener('click', (ev) => {
            ev.preventDefault();
            applyQuickSelectedTicket(tk);
          });
          listEl.appendChild(rowBtn);
        }
      }
      tkDd.appendChild(listEl);
      tkDd.hidden = false;
    };

    const openQuickTk = () => {
      if (isPersonaReadOnly) return;
      state.ticketDropdownOpen = true;
      drawTkDd('');
      if (!state.ticketLookup || state.ticketLookup.useDate !== state.checkIn) {
        loadQuickTicketPricing({ rerender: false }).then(() => {
          if (!destroyed && state.ticketDropdownOpen) drawTkDd(tkInp.value === state.selectedTicketName ? '' : tkInp.value);
        });
      }
    };
    tkInp.addEventListener('focus', openQuickTk);
    tkInp.addEventListener('click', openQuickTk);
    tkInp.addEventListener('input', () => {
      state.ticketSearchQuery = tkInp.value;
      state.ticketDropdownOpen = true;
      drawTkDd(tkInp.value);
    });
    tkInp.addEventListener('blur', () => {
      setTimeout(() => {
        state.ticketDropdownOpen = false;
        tkDd.hidden = true;
      }, 160);
    });
    if (state.ticketDropdownOpen) drawTkDd('');
    typeField.append(tkInp, tkDd);
    quickTicketSection.appendChild(typeField);

    if (state.ticketLines.length > 0) {
      const tbl = mkEl('div', 'tt-net-inline-table');
      tbl.setAttribute('data-ticket-audience-table', 'true');
      const hd = mkEl('div', 'tt-net-inline-table-head');
      for (const t of ['Đối tượng', 'SL', 'Giá CTV / vé', 'NET / vé', 'Ghi chú']) hd.appendChild(mkEl('span', '', t));
      tbl.appendChild(hd);

      const ftLeft = mkEl('span');
      ftLeft.setAttribute('data-ticket-table-qty-summary', 'true');
      const ftRight = mkEl('span', 'tt-net-inline-table-total');
      ftRight.setAttribute('data-ticket-table-sell-total', 'true');

      const syncFooter = () => {
        const parts = [];
        let sumQ = 0;
        let sumS = 0;
        let missS = false;
        for (const ln of state.ticketLines) {
          const q = Math.max(0, Math.floor(Number(ln.qty) || 0));
          sumQ += q;
          if (q > 0) {
            parts.push(`${q} ${ln.audienceShortCode || ln.audienceLabel || 'vé'}`);
            if (ln.unitSell === null || ln.unitSell === undefined) missS = true;
            else sumS += Math.round(Number(ln.unitSell) * q);
          }
        }
        badge.textContent = `${sumQ} vé`;
        ftLeft.textContent = `${parts.join(' + ')} = ${sumQ} vé`;
        ftRight.textContent = missS ? 'Chờ NET' : formatQuickVnd(sumS);
      };

      for (const ln of state.ticketLines) {
        const r = mkEl('div', 'tt-net-inline-table-row');
        r.setAttribute('data-ticket-audience-row', ln.audienceKey || '');
        const aLbl = mkEl('div', 'tt-net-inline-table-aud', ln.audienceLabel || '');

        const qI = doc.createElement('input');
        qI.type = 'number';
        qI.min = '0';
        qI.max = '999';
        qI.step = '1';
        qI.className = 'ops-input';
        qI.style.textAlign = 'center';
        qI.setAttribute('data-ticket-line-field', 'qty');
        qI.value = String(ln.qty);
        qI.disabled = isPersonaReadOnly;
        qI.addEventListener('input', () => {
          ln.qty = Math.max(0, Math.floor(Number(qI.value) || 0));
          syncFooter();
          syncFinancialUi();
          resetSubmissionKey();
        });

        const sI = doc.createElement('input');
        sI.type = 'text';
        sI.inputMode = 'numeric';
        sI.className = 'ops-input';
        sI.setAttribute('data-ticket-line-field', 'unitSell');
        sI.setAttribute('data-field', 'unitSell');
        sI.placeholder = 'Chờ NET';
        sI.value = ln.unitSell !== null && ln.unitSell !== undefined ? formatVndNumberDots(ln.unitSell) : '';
        sI.disabled = isPersonaReadOnly;
        sI.addEventListener('input', () => {
          const p = parseStrictVndInput(sI.value, { allowEmpty: true });
          if (p.ok) {
            ln.unitSell = p.value;
            ln.manualSellOverride = true;
            syncFooter();
            syncFinancialUi();
            resetSubmissionKey();
          }
        });

        const nI = doc.createElement('input');
        nI.type = 'text';
        nI.inputMode = 'numeric';
        nI.className = 'ops-input tt-net-inline-input';
        nI.setAttribute('data-ticket-line-field', 'unitNet');
        nI.setAttribute('data-field', 'unitNet');
        nI.placeholder = 'Chờ NET';
        nI.value = ln.unitNet !== null && ln.unitNet !== undefined ? formatVndNumberDots(ln.unitNet) : '';
        nI.disabled = isPersonaReadOnly;
        nI.addEventListener('input', () => {
          const p = parseStrictVndInput(nI.value, { allowEmpty: true });
          if (p.ok) {
            ln.unitNet = p.value;
            ln.netManualOverride = true;
            ln.netScopeKey = ln.netScopeKey || `${buildQuickTicketScopeKey(ln.ticketId)}|${ln.audienceKey}`;
            syncFinancialUi();
            resetSubmissionKey();
          }
        });

        const ntI = doc.createElement('input');
        ntI.type = 'text';
        ntI.className = 'ops-input';
        ntI.setAttribute('data-ticket-line-field', 'lineNote');
        ntI.placeholder = 'Ghi chú dòng vé';
        ntI.value = ln.lineNote || '';
        ntI.disabled = isPersonaReadOnly;
        ntI.addEventListener('input', () => {
          ln.lineNote = ntI.value;
          resetSubmissionKey();
        });

        r.append(aLbl, qI, sI, nI, ntI);
        tbl.appendChild(r);
      }

      const ft = mkEl('div', 'tt-net-inline-table-foot');
      ft.append(ftLeft, ftRight);
      tbl.appendChild(ft);
      syncFooter();
      quickTicketSection.appendChild(tbl);

      const addTkBtn = mkEl('button', 'ops-qv10-link-crimson', '+ Thêm loại vé');
      addTkBtn.type = 'button';
      addTkBtn.setAttribute('data-action', 'add-ticket-type');
      addTkBtn.style.marginTop = '6px';
      addTkBtn.disabled = isPersonaReadOnly;
      addTkBtn.addEventListener('click', () => {
        state.ticketDropdownOpen = true;
        tkInp.focus();
        openQuickTk();
      });
      quickTicketSection.appendChild(addTkBtn);
    }
  }

  // Hotel Room Lines Section
  const hotelRoomsSection = mkEl('div', 'ops-field');
  hotelRoomsSection.setAttribute('data-quick-room-lines', 'true');

  const hotelRoomsStatus = mkEl('div', 'ops-help');
  hotelRoomsStatus.style.fontWeight = '600';
  hotelRoomsStatus.style.marginBottom = '4px';

  const hotelRoomsList = mkEl('div');
  hotelRoomsList.style.display = 'flex';
  hotelRoomsList.style.flexDirection = 'column';
  hotelRoomsList.style.gap = '10px';

  const bedSplitNoticeEl = mkEl('div', 'ops-help');
  bedSplitNoticeEl.setAttribute('data-bed-split-notice', 'true');
  bedSplitNoticeEl.setAttribute('role', 'status');
  bedSplitNoticeEl.style.color = '#0F766E';
  bedSplitNoticeEl.style.fontWeight = '600';
  bedSplitNoticeEl.hidden = true;

  const hotelRoomsSummaryEl = mkEl('div', 'ops-qv9-room-summary');
  hotelRoomsSummaryEl.setAttribute('data-room-bed-summary', 'true');

  function syncHotelRoomsBedSummary() {
    const totalR = sumHotelRooms(state.roomLines);
    const totalEb = sumHotelExtraBeds(state.roomLines);
    const parts = [`${totalR} phòng`];
    if (totalEb > 0) parts.push(`${totalEb} giường phụ`);
    hotelRoomsSummaryEl.textContent = parts.join(' \u00b7 ');
  }

  hotelRoomsSection.append(hotelRoomsStatus, hotelRoomsList, bedSplitNoticeEl, hotelRoomsSummaryEl);

  // ---------------------------------------------------------------------------
  // 4 Inline Action Buttons directly below room block (IMG_11, IMG_13, IMG_20)
  // + Hạng phòng | + Loại giường (>=2 rooms) | + Phụ thu (9 presets) | + Voucher NCC (ONLY when supplier has stock)
  // ---------------------------------------------------------------------------
  const inlineActionsBar = mkEl('div', 'ops-qv10-inline-actions');
  inlineActionsBar.setAttribute('data-quick-inline-actions', 'true');

  const inlineActionsLeft = mkEl('div', 'ops-qv10-inline-actions-left');

  const addRoomLineBtn = mkEl('button', 'ops-qv10-link-crimson', '+ Hạng phòng');
  addRoomLineBtn.type = 'button';
  addRoomLineBtn.setAttribute('data-quick-action', 'add-room-line');
  addRoomLineBtn.addEventListener('click', () => {
    const defaultManual = state.roomOptions.length === 0 && Boolean(state.supplierCode || state.supplierName.trim());
    const newIdx = state.roomLines.length;
    const stayN = currentStayNights();
    state.roomLines.push(makeRoomLine({ isManualRoom: defaultManual, nights: stayN }, stayN));
    state.roomsCount = sumHotelRooms(state.roomLines);
    if (roomsCountInputRef) roomsCountInputRef.value = String(state.roomsCount);
    renderHotelRoomLines({ scrollToIndex: newIdx });
    resetSubmissionKey();
  });

  // Giữ stub ẩn để không trùng nút "+ Loại giường" và vẫn tương thích hợp đồng test cũ
  const barAddBedBtn = mkEl('button', 'ops-qv10-link-crimson', '+ Loại giường');
  barAddBedBtn.type = 'button';
  barAddBedBtn.setAttribute('data-quick-action', 'add-bed-row-bar');
  barAddBedBtn.hidden = true;

  const toggleSurchargeBtn = mkEl('button', 'ops-qv10-link-crimson', '+ Phụ thu');
  toggleSurchargeBtn.type = 'button';
  toggleSurchargeBtn.setAttribute('data-quick-action', 'toggle-surcharge-panel');

  const toggleVoucherBtn = mkEl('button', 'ops-qv10-link-crimson', '+ Voucher NCC');
  toggleVoucherBtn.type = 'button';
  toggleVoucherBtn.setAttribute('data-quick-action', 'toggle-supplier-voucher-panel');
  toggleVoucherBtn.hidden = true;

  inlineActionsLeft.append(addRoomLineBtn, barAddBedBtn, toggleSurchargeBtn, toggleVoucherBtn);

  const quickRoomsTotalInline = mkEl('div', 'ops-qv10-desktop-total-inline');
  quickRoomsTotalInline.setAttribute('data-quick-rooms-total-inline', 'true');
  const quickRoomsTotalMetaEl = mkEl('span', '', '');
  quickRoomsTotalMetaEl.setAttribute('data-rooms-total-meta', 'true');
  const quickRoomsTotalValEl = mkEl('strong', '', '');
  quickRoomsTotalValEl.setAttribute('data-rooms-total-val', 'true');
  quickRoomsTotalInline.append(quickRoomsTotalMetaEl, quickRoomsTotalValEl);

  inlineActionsBar.append(inlineActionsLeft, quickRoomsTotalInline);

  function syncInlineActionsBar() {
    const isHotel = isQuickHotelMode();
    addRoomLineBtn.hidden = !isHotel;
    barAddBedBtn.hidden = true;
    barAddBedBtn.disabled = true;
    const hasAvailVouchers = Boolean(state.supplierCode && state.availableVouchers.length > 0);
    toggleVoucherBtn.hidden = !hasAvailVouchers;
    quickRoomsTotalInline.hidden = !isHotel;
  }

  // ---------------------------------------------------------------------------
  // Inline Surcharge Picker Panel (9 V10 Presets, 0 "/lần") + Surcharges List
  // ---------------------------------------------------------------------------
  const surchargeDraft = {
    category: 'Trẻ em',
    qtyUnit: 'bé',
    label: 'Trẻ em',
    qty: 1,
    nights: initNights,
    unitSell: 0,
    unitNet: null
  };

  const surchargePickerPanel = mkEl('div', 'ops-qv10-panel');
  surchargePickerPanel.setAttribute('data-surcharge-picker-panel', 'true');
  surchargePickerPanel.hidden = true;

  const surPanelHead = mkEl('div', 'ops-inline-panel-head');
  const surPanelTitle = mkEl('span', '', 'Thêm phụ thu');
  const surPanelClose = mkEl('button', 'ops-back-link', 'Đóng');
  surPanelClose.type = 'button';
  surPanelClose.addEventListener('click', () => {
    state.surchargePanelOpen = false;
    state.editingSurchargeIdx = -1;
    surchargePickerPanel.hidden = true;
  });
  surPanelHead.append(surPanelTitle, surPanelClose);

  const surPresetLabel = mkEl('div', 'ops-label', 'Chọn loại phụ thu');
  const surPresetGrid = mkEl('div', 'ops-qv10-preset-grid');
  surPresetGrid.setAttribute('data-surcharge-presets', 'true');

  const surFieldsGrid1 = mkEl('div', 'ops-grid-2');
  const surNameField = mkEl('div', 'ops-field');
  const surNameLbl = mkEl('label', 'ops-label', 'Tên phụ thu');
  const surNameInp = doc.createElement('input');
  surNameInp.type = 'text';
  surNameInp.className = 'ops-input';
  surNameInp.setAttribute('data-surcharge-draft', 'label');
  surNameInp.placeholder = 'Nhập tên phụ thu (sửa tự do)';
  surNameInp.addEventListener('input', () => {
    surchargeDraft.label = surNameInp.value;
    updateSurchargeDraftFormula();
  });
  surNameField.append(surNameLbl, surNameInp);

  const surQtyNightsRow = mkEl('div', 'ops-grid-2');
  const surQtyField = mkEl('div', 'ops-field');
  const surQtyLbl = mkEl('label', 'ops-label', 'Số lượng');
  const surQtyInp = doc.createElement('input');
  surQtyInp.type = 'number';
  surQtyInp.min = '1';
  surQtyInp.step = '1';
  surQtyInp.className = 'ops-input';
  surQtyInp.setAttribute('data-surcharge-draft', 'qty');
  surQtyInp.addEventListener('input', () => {
    surchargeDraft.qty = Math.max(1, Math.floor(Number(surQtyInp.value) || 1));
    updateSurchargeDraftFormula();
  });
  surQtyField.append(surQtyLbl, surQtyInp);

  const surNightsField = mkEl('div', 'ops-field');
  const surNightsLbl = mkEl('label', 'ops-label', 'Số đêm');
  const surNightsInp = doc.createElement('input');
  surNightsInp.type = 'number';
  surNightsInp.min = '1';
  surNightsInp.step = '1';
  surNightsInp.className = 'ops-input';
  surNightsInp.setAttribute('data-surcharge-draft', 'nights');
  surNightsInp.addEventListener('input', () => {
    surchargeDraft.nights = Math.max(1, Math.floor(Number(surNightsInp.value) || 1));
    updateSurchargeDraftFormula();
  });
  surNightsField.append(surNightsLbl, surNightsInp);
  surQtyNightsRow.append(surQtyField, surNightsField);
  surFieldsGrid1.append(surNameField, surQtyNightsRow);

  const surPriceGrid = mkEl('div', 'ops-grid-2');
  const surSellField = mkEl('div', 'ops-field');
  const surSellLbl = mkEl('label', 'ops-label', 'Giá bán');
  const surSellInp = doc.createElement('input');
  surSellInp.type = 'text';
  surSellInp.inputMode = 'numeric';
  surSellInp.className = 'ops-input';
  surSellInp.setAttribute('data-surcharge-draft', 'unitSell');
  surSellInp.placeholder = 'VD: 500.000';
  surSellInp.addEventListener('input', () => {
    const p = parseStrictVndInput(surSellInp.value, { allowEmpty: true });
    surchargeDraft.unitSell = p.ok && p.value !== null ? p.value : 0;
    updateSurchargeDraftFormula();
  });
  surSellField.append(surSellLbl, surSellInp);

  const surNetField = mkEl('div', 'ops-field');
  const surNetLbl = mkEl('label', 'ops-label', 'NET');
  const surNetInp = doc.createElement('input');
  surNetInp.type = 'text';
  surNetInp.inputMode = 'numeric';
  surNetInp.className = 'ops-input';
  surNetInp.setAttribute('data-surcharge-draft', 'unitNet');
  surNetInp.placeholder = 'Chờ NET';
  surNetInp.addEventListener('input', () => {
    const p = parseStrictVndInput(surNetInp.value, { allowEmpty: true });
    surchargeDraft.unitNet = p.ok ? p.value : null;
    updateSurchargeDraftFormula();
  });
  surNetField.append(surNetLbl, surNetInp);
  surPriceGrid.append(surSellField, surNetField);

  const surFormulaPreview = mkEl('div', 'ops-qv10-calc-pill');
  surFormulaPreview.setAttribute('data-surcharge-draft-formula', 'true');

  const surPanelActs = mkEl('div');
  surPanelActs.style.display = 'flex';
  surPanelActs.style.justifyContent = 'flex-end';
  surPanelActs.style.gap = '8px';
  const surCancelBtn = mkEl('button', 'ops-btn ops-btn-outline ops-btn-sm', 'Hủy');
  surCancelBtn.type = 'button';
  surCancelBtn.addEventListener('click', () => {
    state.surchargePanelOpen = false;
    state.editingSurchargeIdx = -1;
    surchargePickerPanel.hidden = true;
  });
  const surConfirmBtn = mkEl('button', 'ops-btn ops-btn-primary ops-btn-sm', 'Thêm phụ thu');
  surConfirmBtn.type = 'button';
  surConfirmBtn.setAttribute('data-action', 'confirm-add-surcharge');
  surConfirmBtn.style.background = '#0F5E4D';
  surConfirmBtn.addEventListener('click', () => {
    const cleanLabel = String(surNameInp.value || '').trim() || surchargeDraft.category || 'Phụ thu';
    const entry = makeSurchargeEntry({
      category: surchargeDraft.category,
      qtyUnit: surchargeDraft.qtyUnit,
      label: cleanLabel,
      qty: Math.max(1, Math.floor(Number(surQtyInp.value) || 1)),
      nights: Math.max(1, Math.floor(Number(surNightsInp.value) || 1)),
      unitSell: surchargeDraft.unitSell,
      unitNet: surchargeDraft.unitNet
    }, currentStayNights());
    if (state.editingSurchargeIdx >= 0 && state.editingSurchargeIdx < state.surcharges.length) {
      state.surcharges[state.editingSurchargeIdx] = entry;
    } else {
      state.surcharges.push(entry);
    }
    state.surchargePanelOpen = false;
    state.editingSurchargeIdx = -1;
    surchargePickerPanel.hidden = true;
    renderSurchargesList();
    syncFinancialUi();
    resetSubmissionKey();
  });
  surPanelActs.append(surCancelBtn, surConfirmBtn);

  const surPresetBtns = new Map();
  for (const preset of QUICK_ORDER_SURCHARGE_PRESETS_V10) {
    const pBtn = mkEl('button', 'ops-qv10-preset-btn', preset.label);
    pBtn.type = 'button';
    pBtn.setAttribute('data-surcharge-preset', preset.label);
    pBtn.addEventListener('click', () => {
      surchargeDraft.category = preset.label;
      surchargeDraft.qtyUnit = preset.qtyUnit;
      surchargeDraft.label = preset.label;
      surNameInp.value = preset.label;
      syncSurchargePresetHighlight();
      updateSurchargeDraftFormula();
    });
    surPresetBtns.set(preset.label, pBtn);
    surPresetGrid.appendChild(pBtn);
  }

  function syncSurchargePresetHighlight() {
    for (const [lbl, btn] of surPresetBtns.entries()) {
      btn.classList.toggle('is-selected', lbl === surchargeDraft.category);
    }
  }

  function updateSurchargeDraftFormula() {
    const previewEntry = {
      ...surchargeDraft,
      qty: Math.max(1, Math.floor(Number(surQtyInp.value) || 1)),
      nights: Math.max(1, Math.floor(Number(surNightsInp.value) || 1))
    };
    const total = Math.round((Number(previewEntry.unitSell) || 0) * previewEntry.qty * previewEntry.nights);
    surFormulaPreview.innerHTML = '';
    surFormulaPreview.append(
      mkEl('span', '', formatSurchargeFormula(previewEntry).split(' = ')[0]),
      mkEl('strong', '', formatQuickVnd(total))
    );
  }

  function openSurchargePanel(editIdx = -1) {
    state.editingSurchargeIdx = editIdx;
    state.surchargePanelOpen = true;
    if (editIdx >= 0 && state.surcharges[editIdx]) {
      const cur = state.surcharges[editIdx];
      surchargeDraft.category = cur.category;
      surchargeDraft.qtyUnit = cur.qtyUnit;
      surchargeDraft.label = cur.label;
      surchargeDraft.qty = cur.qty;
      surchargeDraft.nights = cur.nights;
      surchargeDraft.unitSell = cur.unitSell;
      surchargeDraft.unitNet = cur.unitNet;
      surPanelTitle.textContent = 'Sửa phụ thu';
      surConfirmBtn.textContent = 'Cập nhật phụ thu';
    } else {
      const def = QUICK_ORDER_SURCHARGE_PRESETS_V10[0];
      surchargeDraft.category = def.label;
      surchargeDraft.qtyUnit = def.qtyUnit;
      surchargeDraft.label = def.label;
      surchargeDraft.qty = 1;
      surchargeDraft.nights = currentStayNights();
      surchargeDraft.unitSell = 0;
      surchargeDraft.unitNet = null;
      surPanelTitle.textContent = 'Thêm phụ thu';
      surConfirmBtn.textContent = 'Thêm phụ thu';
    }
    surNameInp.value = surchargeDraft.label;
    surQtyInp.value = String(surchargeDraft.qty);
    surNightsInp.value = String(surchargeDraft.nights);
    surSellInp.value = surchargeDraft.unitSell > 0 ? formatVndNumberDots(surchargeDraft.unitSell) : '';
    surNetInp.value = surchargeDraft.unitNet !== null ? formatVndNumberDots(surchargeDraft.unitNet) : '';
    syncSurchargePresetHighlight();
    updateSurchargeDraftFormula();
    surchargePickerPanel.hidden = false;
  }

  toggleSurchargeBtn.addEventListener('click', () => {
    if (state.surchargePanelOpen && state.editingSurchargeIdx === -1) {
      state.surchargePanelOpen = false;
      surchargePickerPanel.hidden = true;
    } else {
      openSurchargePanel(-1);
    }
  });

  surchargePickerPanel.append(surPanelHead, surPresetLabel, surPresetGrid, surFieldsGrid1, surPriceGrid, surFormulaPreview, surPanelActs);

  // Surcharges List Section ("Phụ thu khách sạn")
  const surchargesListWrap = mkEl('div');
  surchargesListWrap.setAttribute('data-quick-surcharges-list', 'true');
  surchargesListWrap.style.display = 'flex';
  surchargesListWrap.style.flexDirection = 'column';
  surchargesListWrap.style.gap = '6px';
  surchargesListWrap.style.marginTop = '8px';
  surchargesListWrap.hidden = true;

  function renderSurchargesList() {
    surchargesListWrap.innerHTML = '';
    if (!state.surcharges.length) {
      surchargesListWrap.hidden = true;
      return;
    }
    surchargesListWrap.hidden = false;
    const hdr = mkEl('div');
    hdr.style.display = 'flex';
    hdr.style.alignItems = 'center';
    hdr.style.justifyContent = 'space-between';
    const scTotal = state.surcharges.reduce((sum, s) => sum + Math.round((Number(s.unitSell) || 0) * s.qty * s.nights), 0);
    const hdrTitle = mkEl('strong', '', 'Phụ thu khách sạn');
    hdrTitle.style.fontSize = '13px';
    const hdrAmt = mkEl('strong', '', formatQuickVnd(scTotal));
    hdrAmt.style.fontSize = '13px';
    hdrAmt.style.color = '#0F5E4D';
    hdr.append(hdrTitle, hdrAmt);
    surchargesListWrap.appendChild(hdr);

    state.surcharges.forEach((sc, idx) => {
      const row = mkEl('div', 'ops-qv10-surcharge-row');
      row.setAttribute('data-quick-surcharge-item', String(idx));
      const top = mkEl('div');
      top.style.display = 'flex';
      top.style.alignItems = 'center';
      top.style.justifyContent = 'space-between';
      top.style.gap = '8px';

      const left = mkEl('div');
      const titleEl = mkEl('div', '', sc.label);
      titleEl.style.fontWeight = '700';
      titleEl.style.fontSize = '13.5px';
      const formulaEl = mkEl('div', 'ops-help', formatSurchargeFormula(sc));
      formulaEl.setAttribute('data-surcharge-formula', 'true');
      formulaEl.style.marginTop = '2px';
      left.append(titleEl, formulaEl);
      if (sc.unitNet !== null) {
        const netTotal = Math.round(sc.unitNet * sc.qty * sc.nights);
        const netNote = mkEl('div', 'ops-help', `NET: ${formatQuickVnd(sc.unitNet)} \u00d7 ${sc.qty} \u00d7 ${sc.nights} đêm = ${formatQuickVnd(netTotal)}`);
        netNote.style.color = '#475569';
        left.appendChild(netNote);
      }

      const right = mkEl('div');
      right.style.display = 'inline-flex';
      right.style.alignItems = 'center';
      right.style.gap = '8px';
      const amtEl = mkEl('strong', '', formatQuickVnd(Math.round((Number(sc.unitSell) || 0) * sc.qty * sc.nights)));
      amtEl.style.color = '#111827';
      const editBtn = mkEl('button', 'ops-qv10-link-crimson', 'Sửa');
      editBtn.type = 'button';
      editBtn.setAttribute('data-action', 'edit-surcharge');
      editBtn.addEventListener('click', () => openSurchargePanel(idx));
      const delBtn = mkEl('button', 'ops-back-link', 'Xóa');
      delBtn.type = 'button';
      delBtn.setAttribute('data-action', 'remove-surcharge');
      delBtn.style.color = '#B91C1C';
      delBtn.addEventListener('click', () => {
        state.surcharges.splice(idx, 1);
        renderSurchargesList();
        syncFinancialUi();
        resetSubmissionKey();
      });
      right.append(amtEl, editBtn, delBtn);
      top.append(left, right);
      row.appendChild(top);
      surchargesListWrap.appendChild(row);
    });
  }

  // ---------------------------------------------------------------------------
  // Inline Supplier Voucher Picker Panel ([6.2] — ONLY when supplier has AVAILABLE vouchers)
  // ---------------------------------------------------------------------------
  const voucherPanel = mkEl('div', 'ops-qv10-panel');
  voucherPanel.setAttribute('data-supplier-voucher-panel', 'true');
  voucherPanel.hidden = true;

  const attachedVouchersBar = mkEl('div', 'ops-qv10-voucher-banner');
  attachedVouchersBar.setAttribute('data-attached-vouchers-bar', 'true');
  attachedVouchersBar.style.marginTop = '8px';
  attachedVouchersBar.hidden = true;

  let draftVoucherCodeSet = new Set();

  function renderAttachedVouchersBar() {
    attachedVouchersBar.innerHTML = '';
    const sel = state.selectedVouchers;
    if (!sel.length) {
      attachedVouchersBar.hidden = true;
      syncSupplierVoucherEmailPreview();
      return;
    }
    attachedVouchersBar.hidden = false;
    const codes = sel.map((v) => String(v.voucherCode || v.code || '')).filter(Boolean);
    const top = mkEl('div');
    top.style.display = 'flex';
    top.style.alignItems = 'center';
    top.style.justifyContent = 'space-between';
    top.style.gap = '8px';
    top.append(
      mkEl('strong', '', `Đã chọn: ${codes.length} voucher (${codes.join(', ')})`),
      (() => {
        const b = mkEl('button', 'ops-qv10-link-crimson', 'Đổi voucher');
        b.type = 'button';
        b.addEventListener('click', () => openVoucherPanel());
        return b;
      })()
    );
    const note = mkEl('div', '', 'Gắn voucher vào dịch vụ trong đơn. Không cộng lại giá phòng đã nhập.');
    note.style.marginTop = '3px';
    note.style.fontSize = '12px';
    attachedVouchersBar.append(top, note);
    syncSupplierVoucherEmailPreview();
  }

  function renderVoucherPanelContents() {
    voucherPanel.innerHTML = '';
    const hdr = mkEl('div', 'ops-inline-panel-head');
    hdr.append(
      mkEl('span', '', `Thêm Voucher NCC · ${state.supplierName || state.supplierCode}`),
      (() => {
        const cBtn = mkEl('button', 'ops-back-link', 'Đóng');
        cBtn.type = 'button';
        cBtn.addEventListener('click', () => {
          state.voucherPanelOpen = false;
          voucherPanel.hidden = true;
        });
        return cBtn;
      })()
    );

    const searchInp = doc.createElement('input');
    searchInp.type = 'text';
    searchInp.className = 'ops-input';
    searchInp.setAttribute('data-field', 'voucherSearch');
    searchInp.placeholder = 'Nhập mã voucher / loại';
    searchInp.value = state.voucherSearchText;
    searchInp.addEventListener('input', () => {
      state.voucherSearchText = searchInp.value;
      drawVoucherChecklist();
    });

    const listHost = mkEl('div');
    listHost.setAttribute('data-supplier-voucher-list', 'true');
    listHost.style.display = 'flex';
    listHost.style.flexDirection = 'column';
    listHost.style.gap = '6px';

    const summaryBox = mkEl('div', 'ops-qv10-voucher-banner');
    summaryBox.setAttribute('data-supplier-voucher-summary', 'true');

    const footActs = mkEl('div');
    footActs.style.display = 'flex';
    footActs.style.justifyContent = 'flex-end';
    footActs.style.gap = '8px';
    const cancelBtn = mkEl('button', 'ops-btn ops-btn-outline ops-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', () => {
      state.voucherPanelOpen = false;
      voucherPanel.hidden = true;
    });
    const applyBtn = mkEl('button', 'ops-btn ops-btn-primary ops-btn-sm', 'Gắn voucher');
    applyBtn.type = 'button';
    applyBtn.setAttribute('data-action', 'confirm-supplier-vouchers');
    applyBtn.style.background = '#0F5E4D';

    function updateDraftVoucherSummary() {
      const chosen = state.availableVouchers.filter((v) => draftVoucherCodeSet.has(String(v.voucherCode || v.code || '')));
      const codes = chosen.map((v) => String(v.voucherCode || v.code || ''));
      if (codes.length > 0) {
        summaryBox.hidden = false;
        summaryBox.innerHTML = '';
        summaryBox.append(
          mkEl('div', '', `Đã chọn: ${codes.length} voucher (${codes.join(', ')})`),
          mkEl('div', '', 'Gắn voucher vào dịch vụ trong đơn. Không cộng lại giá phòng đã nhập.')
        );
        applyBtn.textContent = `Gắn ${codes.length} voucher`;
      } else {
        summaryBox.hidden = false;
        summaryBox.innerHTML = '';
        summaryBox.append(
          mkEl('div', '', 'Chưa chọn voucher nào.'),
          mkEl('div', '', 'Gắn voucher vào dịch vụ trong đơn. Không cộng lại giá phòng đã nhập.')
        );
        applyBtn.textContent = 'Xác nhận (0 voucher)';
      }
    }

    function drawVoucherChecklist() {
      listHost.innerHTML = '';
      const qFold = foldQuickVi(state.voucherSearchText);
      const filtered = state.availableVouchers.filter((v) => {
        if (!qFold) return true;
        const hay = foldQuickVi(`${v.voucherCode || v.code || ''} ${v.conditionNote || ''} ${v.voucherType || ''} ${v.notes || ''}`);
        return hay.includes(qFold);
      });
      if (!filtered.length) {
        listHost.appendChild(mkEl('div', 'ops-help', 'Không có voucher khả dụng khớp từ khóa.'));
      } else {
        for (const v of filtered) {
          const code = String(v.voucherCode || v.code || '');
          const isChecked = draftVoucherCodeSet.has(code);
          const itemLbl = mkEl('label', `ops-qv10-voucher-item${isChecked ? ' is-checked' : ''}`);
          itemLbl.setAttribute('data-voucher-option', code);
          const chk = doc.createElement('input');
          chk.type = 'checkbox';
          chk.checked = isChecked;
          chk.setAttribute('data-voucher-checkbox', code);
          chk.addEventListener('change', () => {
            if (chk.checked) draftVoucherCodeSet.add(code);
            else draftVoucherCodeSet.delete(code);
            itemLbl.classList.toggle('is-checked', chk.checked);
            updateDraftVoucherSummary();
          });
          const body = mkEl('div');
          body.style.flex = '1 1 auto';
          const line1 = mkEl('div');
          line1.style.display = 'flex';
          line1.style.alignItems = 'center';
          line1.style.justifyContent = 'space-between';
          line1.append(
            mkEl('strong', '', code),
            mkEl('span', 'ops-qv10-nights-badge', 'Khả dụng')
          );
          const metaParts = [
            v.conditionNote || v.voucherType || v.notes || 'Voucher NCC',
            v.validTo || v.expiresAt ? `HSD: ${formatQuickDateVi(String(v.validTo || v.expiresAt).slice(0, 10)) || String(v.validTo || v.expiresAt).slice(0, 10)}` : ''
          ].filter(Boolean);
          body.append(line1, mkEl('div', 'ops-help', metaParts.join(' · ')));
          itemLbl.append(chk, body);
          listHost.appendChild(itemLbl);
        }
      }
      updateDraftVoucherSummary();
    }

    applyBtn.addEventListener('click', () => {
      state.selectedVouchers = state.availableVouchers
        .filter((v) => draftVoucherCodeSet.has(String(v.voucherCode || v.code || '')))
        .map((v) => ({
          voucherKey: String(v.voucherKey || v.id || ''),
          voucherCode: String(v.voucherCode || v.code || ''),
          supplierCode: String(v.supplierCode || state.supplierCode || ''),
          conditionNote: String(v.conditionNote || v.notes || '')
        }));
      state.voucherPanelOpen = false;
      voucherPanel.hidden = true;
      renderAttachedVouchersBar();
      syncFinancialUi();
      resetSubmissionKey();
    });

    footActs.append(cancelBtn, applyBtn);
    voucherPanel.append(hdr, searchInp, listHost, summaryBox, footActs);
    drawVoucherChecklist();
  }

  function openVoucherPanel() {
    if (!state.availableVouchers.length) return;
    draftVoucherCodeSet = new Set(state.selectedVouchers.map((v) => String(v.voucherCode || v.code || '')));
    state.voucherPanelOpen = true;
    renderVoucherPanelContents();
    voucherPanel.hidden = false;
  }

  toggleVoucherBtn.addEventListener('click', () => {
    if (state.voucherPanelOpen) {
      state.voucherPanelOpen = false;
      voucherPanel.hidden = true;
    } else {
      openVoucherPanel();
    }
  });

  async function loadSupplierVouchers(supplierCode, { preserveSelected = false } = {}) {
    const switchSeq = supplierSwitchSeq;
    const seq = ++voucherLoadSeq;
    const cleanCode = String(supplierCode || '').trim().toUpperCase();
    state.availableVouchers = [];
    if (!preserveSelected) state.selectedVouchers = [];
    state.voucherPanelOpen = false;
    voucherPanel.hidden = true;
    renderAttachedVouchersBar();
    syncInlineActionsBar();
    if (!cleanCode || typeof ctx?.client?.listSupplierVouchers !== 'function') return;
    try {
      const res = await ctx.client.listSupplierVouchers({ supplierCode: cleanCode });
      if (destroyed || seq !== voucherLoadSeq || switchSeq !== supplierSwitchSeq) return;
      if (String(state.supplierCode || '').trim().toUpperCase() !== cleanCode) return;
      const rawList = Array.isArray(res?.vouchers) ? res.vouchers : (Array.isArray(res?.items) ? res.items : []);
      state.availableVouchers = rawList.filter((v) => v && String(v.status || '').trim().toUpperCase() === 'AVAILABLE');
      syncInlineActionsBar();
    } catch (_) {
      if (!destroyed && seq === voucherLoadSeq && switchSeq === supplierSwitchSeq) {
        state.availableVouchers = [];
        syncInlineActionsBar();
      }
    }
  }

  const inlineActionsSlot = mkEl('div');
  inlineActionsSlot.setAttribute('data-quick-inline-actions-slot', 'true');
  inlineActionsSlot.appendChild(inlineActionsBar);

  serviceCard.append(
    serviceCardHead,
    serviceMetaGrid,
    tourGroupRow,
    catalogProductsWrap,
    hotelRoomsSection,
    quickTicketSection,
    nonHotelWrap,
    inlineActionsSlot,
    surchargePickerPanel,
    voucherPanel,
    attachedVouchersBar,
    surchargesListWrap
  );

  // ---------------------------------------------------------------------------
  // 3. Hotel Room Lines Renderer (M09-D: IMG_21 Mobile & IMG_22 Desktop — 0 duplicate Số phòng)
  // ---------------------------------------------------------------------------
  function renderHotelRoomLines({ scrollToIndex = -1 } = {}) {
    // Re-home inlineActionsBar before wiping hotelRoomsList so event listeners stay intact
    if (inlineActionsBar.parentElement !== inlineActionsSlot) {
      inlineActionsSlot.appendChild(inlineActionsBar);
    }
    const existingInlineBedBtn = inlineActionsLeft.querySelector('[data-quick-action="add-bed-row"]');
    if (existingInlineBedBtn) existingInlineBedBtn.remove();

    hotelRoomsList.innerHTML = '';
    if (!isQuickHotelMode()) {
      hotelRoomsSection.hidden = true;
      syncInlineActionsBar();
      return;
    }
    hotelRoomsSection.hidden = false;

    const options = Array.isArray(state.roomOptions) ? state.roomOptions : [];
    const netHotelRooms = Array.isArray(state.hotelNetLookup?.rooms) ? state.hotelNetLookup.rooms : [];
    const hasNetHotelRooms = netHotelRooms.length > 0;
    const hasAnyCatalogRooms = options.length > 0 || hasNetHotelRooms;
    const hasHotelInput = Boolean(state.supplierCode || state.supplierName.trim());
    if (!hasHotelInput) {
      hotelRoomsStatus.textContent = '';
    } else if (state.roomOptionsLoading && !hasNetHotelRooms) {
      hotelRoomsStatus.textContent = 'Đang tải danh mục hạng phòng...';
      hotelRoomsStatus.style.color = '#6B7280';
    } else if (state.roomOptionsError && !hasAnyCatalogRooms) {
      hotelRoomsStatus.textContent = 'Chưa tải được hạng phòng';
      hotelRoomsStatus.style.color = '#B91C1C';
    } else if (hasNetHotelRooms) {
      hotelRoomsStatus.textContent = '';
    } else if (options.length > 0) {
      hotelRoomsStatus.textContent = `${options.length} hạng phòng từ bảng giá`;
      hotelRoomsStatus.style.color = '#0F5E4D';
    } else {
      hotelRoomsStatus.textContent = '';
    }
    bedSplitNoticeEl.textContent = state.bedSplitNotice || '';
    bedSplitNoticeEl.hidden = !state.bedSplitNotice;

    if (!state.roomLines.length) {
      const stayN = currentStayNights();
      state.roomLines.push(makeRoomLine({ nights: stayN }, stayN));
    }

    // Desktop (>= 1024px) single clean 8-column header row matching Chị Linh's Desktop mockup
    const desktopRoomHead = mkEl('div', 'ops-v58-room-head');
    desktopRoomHead.setAttribute('data-v58-room-head', 'true');
    const headSpecs = [
      { text: 'Hạng phòng', req: true, cls: '' },
      { text: 'Số phòng', req: true, cls: 'ops-v58-rh-center' },
      { text: 'Số đêm', req: true, cls: 'ops-v58-rh-center' },
      { text: 'Loại giường', req: false, cls: '' },
      { text: 'Giường phụ', req: false, cls: '' },
      { text: 'Giá bán / đêm', req: false, cls: '' },
      { text: 'NET / đêm', req: false, cls: '' },
      { text: 'Thành tiền', req: false, cls: 'ops-v58-rh-right' },
      { text: '', req: false, cls: '' }
    ];
    for (const hs of headSpecs) {
      const cell = mkEl('span', hs.cls);
      if (hs.text) {
        cell.appendChild(doc.createTextNode(hs.text));
        if (hs.req) {
          const st = doc.createElement('span');
          st.className = 'ops-req-star';
          st.setAttribute('aria-hidden', 'true');
          st.textContent = ' *';
          cell.appendChild(st);
        }
      }
      desktopRoomHead.appendChild(cell);
    }
    hotelRoomsList.appendChild(desktopRoomHead);

    const isSoleRoomLine = state.roomLines.length === 1;

    state.roomLines.forEach((line, idx) => {
      syncQuickLineBedFields(line);
      const isSingleBed = line.bedConfigs.length === 1;

      const box = mkEl('div', `ops-qv10-room-box${isSingleBed ? ' is-single-bed-row' : ' is-multi-bed-row'}${isSoleRoomLine ? ' is-sole-room-line' : ''}`);
      box.setAttribute('data-quick-room-line', String(idx));

      const roomNameWrap = mkEl('div', 'ops-qv10-room-name-wrap');
      const roomNameCol = mkEl('div', 'ops-field ops-qv10-room-name-col');

      const topRow = mkEl('div');
      topRow.style.display = 'flex';
      topRow.style.alignItems = 'center';
      topRow.style.justifyContent = 'space-between';
      topRow.style.gap = '6px';
      topRow.style.flexWrap = 'wrap';

      const leftMeta = mkEl('div');
      leftMeta.style.display = 'inline-flex';
      leftMeta.style.alignItems = 'center';
      leftMeta.style.gap = '6px';
      const lineTitle = makeRequiredLabel(doc, state.roomLines.length > 1 ? `Hạng phòng #${idx + 1}` : 'Hạng phòng', true);
      lineTitle.style.margin = '0';
      leftMeta.appendChild(lineTitle);

      const isManualState = hasHotelInput && !state.roomOptionsLoading && !state.roomOptionsError && (line.isManualRoom || !hasAnyCatalogRooms);
      if (isManualState) {
        const manualBadge = mkEl('span', 'ops-manual-badge', 'Nhập tay');
        manualBadge.setAttribute('data-manual-room-badge', 'true');
        leftMeta.appendChild(manualBadge);
      }
      if (hasAnyCatalogRooms && line.isManualRoom) {
        const backCatalogBtn = mkEl('button', 'ops-room-mode-btn', 'Chọn theo KS');
        backCatalogBtn.type = 'button';
        backCatalogBtn.addEventListener('click', () => {
          line.isManualRoom = false;
          const curFold = line.roomName.trim().toLowerCase();
          if (!options.some((o) => o.trim().toLowerCase() === curFold)) line.roomName = '';
          state.roomName = state.roomLines[0]?.roomName || '';
          schedulePriceLookup();
          renderHotelRoomLines();
          resetSubmissionKey();
        });
        leftMeta.appendChild(backCatalogBtn);
      }
      topRow.appendChild(leftMeta);
      roomNameCol.appendChild(topRow);

      const qtyColErr = mkEl('p', 'ops-help');
      qtyColErr.setAttribute('data-room-qty-error', 'true');
      qtyColErr.setAttribute('role', 'alert');
      qtyColErr.style.color = '#DC2626';
      qtyColErr.style.fontWeight = '600';
      qtyColErr.style.margin = '0';
      qtyColErr.hidden = !line.qtyInvalid;
      qtyColErr.textContent = line.qtyInvalid ? (line.qtyError || 'Số phòng phải lớn hơn 0.') : '';

      // Room picker states
      if (!hasHotelInput) {
        const noHotelBox = mkEl('div', 'ops-help', 'Chọn nhà cung cấp khách sạn trước');
        noHotelBox.setAttribute('data-room-picker-state', 'no_hotel');
        roomNameCol.appendChild(noHotelBox);
      } else if (state.roomOptionsLoading && !hasNetHotelRooms) {
        const ldBox = mkEl('div', 'ops-help', 'Đang tải danh mục hạng phòng...');
        ldBox.setAttribute('data-room-picker-state', 'loading');
        roomNameCol.appendChild(ldBox);
      } else if (state.roomOptionsError && options.length === 0) {
        const errBox = mkEl('div');
        errBox.setAttribute('data-room-picker-state', 'error');
        errBox.style.display = 'flex';
        errBox.style.alignItems = 'center';
        errBox.style.gap = '8px';
        const errTxt = mkEl('span', 'ops-help', 'Chưa tải được hạng phòng');
        errTxt.style.color = '#B91C1C';
        const retryBtn = mkEl('button', 'ops-room-mode-btn', 'Thử lại');
        retryBtn.type = 'button';
        retryBtn.setAttribute('data-action', 'retry-room-types');
        retryBtn.addEventListener('click', () => loadHotelRoomTypes(state.selectedSupplier, { clearStale: false, forceRefresh: true }));
        errBox.append(errTxt, retryBtn);
        roomNameCol.appendChild(errBox);
      } else if (hasAnyCatalogRooms && !line.isManualRoom) {
        const isMobRoom = isCompactMobileOrderViewport(doc);
        const comboWrap = mkEl('div', 'ops-combo-wrap tt-net-inline-dd-anchor');
        comboWrap.setAttribute('data-room-picker-state', 'catalog');
        const roomSearchInp = doc.createElement('input');
        roomSearchInp.type = 'text';
        roomSearchInp.className = 'ops-input';
        roomSearchInp.setAttribute('data-field', 'roomTypeSelect');
        roomSearchInp.setAttribute('aria-label', 'Chọn hoặc lọc hạng phòng của khách sạn');
        roomSearchInp.autocomplete = 'off';
        roomSearchInp.placeholder = isMobRoom ? 'Chọn hạng phòng / chương trình' : 'Chọn hạng phòng';
        roomSearchInp.value = line.roomName;
        roomSearchInp.disabled = isPersonaReadOnly;

        const useWideNetDd = hasNetHotelRooms || !isMobRoom;
        const roomDd = mkEl('div', useWideNetDd ? `tt-net-inline-dd${isMobRoom ? ' is-mobile' : ''}` : 'ops-combo-dropdown');
        if (useWideNetDd) roomDd.setAttribute('data-net-inline-dd', 'hotel');
        roomDd.hidden = true;

        let openBreakdownId = '';
        let ddInteractLock = false;

        const applyQuickHotelNetOption = (opt) => {
          if (isPersonaReadOnly) return;
          const prevScope = line.netScopeKey || lineSellKey(line);
          line.isManualRoom = false;
          line.roomName = opt.roomName;
          line.programTitle = opt.programTitle || '';
          line.isMultiProgramBlended = Boolean(opt.isMultiProgramBlended);
          line.nightlyBreakdown = Array.isArray(opt.nightlyBreakdown) ? opt.nightlyBreakdown : [];
          state.roomName = state.roomLines[0]?.roomName || '';
          const nextScope = lineSellKey(line);
          line.stayTotalCtvPerRoom = opt.totalCtvVnd;
          line.unitSell = opt.unitCtvPerNight;
          line.sellSource = 'auto';
          line.manualSellOverride = false;
          line.sellInvalid = false;
          if (prevScope !== nextScope) {
            line.netManualOverride = false;
            line.netScopeKey = nextScope;
          }
          reconcileLineNetWithMaster(line, opt.unitNetPerNight, nextScope, { isOrderLocked: isPersonaReadOnly });
          if (!line.netManualOverride) {
            line.stayTotalNetPerRoom = opt.totalNetVnd;
            line.unitNet = opt.unitNetPerNight;
          }
          roomSearchInp.value = opt.roomName;
          roomDd.hidden = true;
          renderHotelRoomLines();
          syncFinancialUi();
          resetSubmissionKey();
        };

        const drawRoomDd = (qStr) => {
          roomDd.innerHTML = '';
          const qF = foldQuickVi(qStr);
          const liveNetRooms = Array.isArray(state.hotelNetLookup?.rooms) ? state.hotelNetLookup.rooms : [];
          if (liveNetRooms.length > 0) {
            roomDd.className = `tt-net-inline-dd${isMobRoom ? ' is-mobile' : ''}`;
            roomDd.setAttribute('data-net-inline-dd', 'hotel');
            roomDd.removeAttribute('data-net-dd-source');
            const nightsCnt = Math.max(1, state.hotelNetLookup?.nights || currentStayNights());
            if (!isMobRoom) {
              const hd = mkEl('div', 'tt-net-inline-dd-head');
              hd.setAttribute('data-net-dd-header', 'hotel');
              hd.append(
                mkEl('span', '', 'Hạng phòng'),
                mkEl('span', '', `Giá CTV / ${nightsCnt} đêm`),
                mkEl('span', '', `NET / ${nightsCnt} đêm`),
                mkEl('span', '', '')
              );
              roomDd.appendChild(hd);
            }
            const listEl = mkEl('div', 'tt-net-inline-dd-list');
            const matched = qF ? liveNetRooms.filter((o) => foldQuickVi(o.roomName).includes(qF)) : liveNetRooms;
            if (!matched.length) {
              listEl.appendChild(mkEl('div', 'tt-net-inline-dd-empty', 'Không có hạng phòng khớp từ khóa.'));
            } else {
              for (const opt of matched) {
                const rowWrap = mkEl('div');
                const rowBtn = mkEl('div', `tt-net-inline-dd-item${foldQuickVi(opt.roomName) === foldQuickVi(line.roomName) ? ' is-active' : ''}`);
                rowBtn.setAttribute('role', 'button');
                rowBtn.tabIndex = 0;
                rowBtn.setAttribute('data-net-dd-option', opt.roomName);
                if (opt.isMultiProgramBlended) {
                  rowBtn.setAttribute('data-multi-program-blended', 'true');
                }
                const hasOptCtv = opt.totalCtvVnd !== null && opt.totalCtvVnd !== undefined && Number(opt.totalCtvVnd) > 0;
                const hasOptNet = opt.totalNetVnd !== null && opt.totalNetVnd !== undefined && Number(opt.totalNetVnd) > 0;
                const ctvAria = hasOptCtv ? `${formatVndNumberDots(opt.totalCtvVnd)}đ` : 'Chờ NET';
                const netAria = hasOptNet ? `${formatVndNumberDots(opt.totalNetVnd)}đ` : 'Chờ NET';
                rowBtn.setAttribute('aria-label', `${opt.roomName}, Giá CTV ${ctvAria}, Giá NET ${netAria}`);

                const toggleBd = (ev) => {
                  ev.preventDefault();
                  ev.stopPropagation();
                  ddInteractLock = true;
                  openBreakdownId = openBreakdownId === opt.roomId ? '' : opt.roomId;
                  drawRoomDd(qStr);
                  setTimeout(() => { ddInteractLock = false; }, 180);
                };

                if (isMobRoom) {
                  const leftCol = mkEl('div', 'tt-net-inline-dd-name-col');
                  leftCol.appendChild(mkEl('div', 'tt-net-inline-dd-name', opt.roomName));
                  const rightStack = mkEl('div', 'tt-net-inline-dd-prices-stack');
                  const topP = mkEl('button', `tt-net-inline-dd-price-btn tt-net-inline-dd-ctv${!hasOptCtv ? ' tt-net-inline-dd-pending' : ''}`, hasOptCtv ? formatVndNumberDots(opt.totalCtvVnd) : 'Chờ NET');
                  topP.type = 'button';
                  topP.setAttribute('data-mobile-price', 'ctv');
                  topP.setAttribute('data-net-dd-price-trigger', 'true');
                  topP.addEventListener('mousedown', toggleBd);
                  topP.addEventListener('click', toggleBd);

                  const botP = mkEl('button', `tt-net-inline-dd-price-btn tt-net-inline-dd-net${!hasOptNet ? ' tt-net-inline-dd-pending' : ''}`, hasOptNet ? formatVndNumberDots(opt.totalNetVnd) : 'Chờ NET');
                  botP.type = 'button';
                  botP.setAttribute('data-mobile-price', 'net');
                  botP.setAttribute('data-net-dd-price-trigger', 'true');
                  botP.addEventListener('mousedown', toggleBd);
                  botP.addEventListener('click', toggleBd);

                  rightStack.append(topP, botP);
                  rowBtn.append(leftCol, rightStack);
                } else {
                  const nameCol = mkEl('div', 'tt-net-inline-dd-name-col');
                  nameCol.appendChild(mkEl('div', 'tt-net-inline-dd-name', opt.roomName));
                  if (opt.occupancyLabel) nameCol.appendChild(mkEl('div', 'tt-net-inline-dd-sub', opt.occupancyLabel));

                  const ctvBtn = mkEl('button', `tt-net-inline-dd-price-btn tt-net-inline-dd-ctv${!hasOptCtv ? ' tt-net-inline-dd-pending' : ''}`, hasOptCtv ? formatVndNumberDots(opt.totalCtvVnd) : 'Chờ NET');
                  ctvBtn.type = 'button';
                  ctvBtn.setAttribute('data-net-dd-price-trigger', 'true');
                  ctvBtn.addEventListener('mousedown', toggleBd);
                  ctvBtn.addEventListener('click', toggleBd);

                  const netBtn = mkEl('button', `tt-net-inline-dd-price-btn tt-net-inline-dd-net${!hasOptNet ? ' tt-net-inline-dd-pending' : ''}`, hasOptNet ? formatVndNumberDots(opt.totalNetVnd) : 'Chờ NET');
                  netBtn.type = 'button';
                  netBtn.setAttribute('data-net-dd-price-trigger', 'true');
                  netBtn.addEventListener('mousedown', toggleBd);
                  netBtn.addEventListener('click', toggleBd);

                  const chev = mkEl('span', 'tt-net-inline-dd-chev');
                  chev.appendChild(makeQuickChevronSvg());
                  rowBtn.append(nameCol, ctvBtn, netBtn, chev);
                }

                rowBtn.addEventListener('mousedown', (ev) => {
                  if (ev.target?.closest?.('[data-net-dd-price-trigger="true"]')) return;
                  ev.preventDefault();
                  applyQuickHotelNetOption(opt);
                });
                rowBtn.addEventListener('click', (ev) => {
                  if (ev.target?.closest?.('[data-net-dd-price-trigger="true"]')) return;
                  ev.preventDefault();
                  applyQuickHotelNetOption(opt);
                });
                rowWrap.appendChild(rowBtn);

                if (openBreakdownId === opt.roomId && opt.nightlyBreakdown.length > 0) {
                  const bdBox = mkEl('div', 'tt-net-inline-dd-breakdown');
                  bdBox.setAttribute('data-nightly-breakdown-popover', opt.roomName);
                  if (opt.isMultiProgramBlended) {
                    bdBox.setAttribute('data-multi-program-blended', 'true');
                  }
                  for (const ng of opt.nightlyBreakdown) {
                    const br = mkEl('div', 'tt-net-inline-dd-breakdown-row');
                    const rPrices = mkEl('span', 'tt-net-inline-dd-breakdown-prices');
                    const hasNightCtv = ng.ctvVnd !== null && ng.ctvVnd !== undefined && Number(ng.ctvVnd) > 0;
                    const hasNightNet = ng.netVnd !== null && ng.netVnd !== undefined && Number(ng.netVnd) > 0;
                    const cSp = mkEl('strong', hasNightCtv ? '' : 'tt-net-inline-dd-pending', hasNightCtv ? formatVndNumberDots(ng.ctvVnd) : 'Chờ NET');
                    if (hasNightCtv) cSp.style.color = '#0D5A4D';
                    const nSp = mkEl('span', hasNightNet ? '' : 'tt-net-inline-dd-pending', hasNightNet ? formatVndNumberDots(ng.netVnd) : 'Chờ NET');
                    rPrices.append(cSp, nSp);
                    const datePart = formatQuickDateVi(ng.date) || ng.date;
                    const progPart = opt.isMultiProgramBlended && ng.programName ? String(ng.programName).trim() : '';
                    const lblEl = mkEl('span', '', [datePart, ng.dayType, progPart].filter(Boolean).join(' \u00b7 '));
                    if (progPart) lblEl.setAttribute('data-night-program', progPart);
                    br.append(lblEl, rPrices);
                    bdBox.appendChild(br);
                  }
                  rowWrap.appendChild(bdBox);
                }
                listEl.appendChild(rowWrap);
              }
            }
            roomDd.appendChild(listEl);
            const manOptBtn = mkEl('button', 'tt-net-inline-dd-manual', 'Nhập tay hạng phòng khác');
            manOptBtn.type = 'button';
            manOptBtn.addEventListener('mousedown', (ev) => {
              ev.preventDefault();
              line.isManualRoom = true;
              roomDd.hidden = true;
              renderHotelRoomLines();
              resetSubmissionKey();
            });
            roomDd.appendChild(manOptBtn);
            roomDd.hidden = false;
            return;
          }

          if (!isMobRoom) {
            // Desktop (NET-05): ALWAYS keep wide 3-column .tt-net-inline-dd even before NET v4 loads (never collapse to narrow .ops-combo-dropdown)
            roomDd.className = 'tt-net-inline-dd';
            roomDd.setAttribute('data-net-inline-dd', 'hotel');
            roomDd.setAttribute('data-net-dd-source', 'catalog');
            const nightsCnt = Math.max(1, currentStayNights());
            const hd = mkEl('div', 'tt-net-inline-dd-head');
            hd.setAttribute('data-net-dd-header', 'hotel');
            hd.append(
              mkEl('span', '', 'Hạng phòng'),
              mkEl('span', '', `Giá CTV / ${nightsCnt} đêm`),
              mkEl('span', '', `NET / ${nightsCnt} đêm`),
              mkEl('span', '', '')
            );
            roomDd.appendChild(hd);
            const listEl = mkEl('div', 'tt-net-inline-dd-list');
            const matched = qF ? options.filter((o) => foldQuickVi(o).includes(qF)) : options;
            if (!matched.length) {
              listEl.appendChild(mkEl('div', 'tt-net-inline-dd-empty', 'Không có hạng phòng khớp từ khóa.'));
            } else {
              for (const optName of matched.slice(0, 40)) {
                const rowBtn = mkEl('div', `tt-net-inline-dd-item${foldQuickVi(optName) === foldQuickVi(line.roomName) ? ' is-active' : ''}`);
                rowBtn.setAttribute('role', 'button');
                rowBtn.tabIndex = 0;
                rowBtn.setAttribute('data-net-dd-option', optName);
                rowBtn.setAttribute('data-catalog-fallback-option', 'true');
                rowBtn.setAttribute('aria-label', `${optName}, Giá CTV Chờ NET, Giá NET Chờ NET`);

                const nameCol = mkEl('div', 'tt-net-inline-dd-name-col');
                nameCol.appendChild(mkEl('div', 'tt-net-inline-dd-name', optName));
                const ctvCol = mkEl('div', 'tt-net-inline-dd-ctv tt-net-inline-dd-pending', 'Chờ NET');
                const netCol = mkEl('div', 'tt-net-inline-dd-net tt-net-inline-dd-pending', 'Chờ NET');
                const chev = mkEl('span', 'tt-net-inline-dd-chev');
                chev.appendChild(makeQuickChevronSvg());
                rowBtn.append(nameCol, ctvCol, netCol, chev);

                const pickCatalogOpt = (ev) => {
                  ev.preventDefault();
                  line.isManualRoom = false;
                  line.roomName = optName;
                  line.stayTotalCtvPerRoom = null;
                  line.stayTotalNetPerRoom = null;
                  line.netManualOverride = false;
                  state.roomName = state.roomLines[0]?.roomName || '';
                  roomSearchInp.value = optName;
                  roomDd.hidden = true;
                  resetSubmissionKey();
                  schedulePriceLookup();
                };
                rowBtn.addEventListener('mousedown', pickCatalogOpt);
                rowBtn.addEventListener('click', pickCatalogOpt);
                listEl.appendChild(rowBtn);
              }
            }
            roomDd.appendChild(listEl);
            const manOptBtn = mkEl('button', 'tt-net-inline-dd-manual', 'Nhập tay hạng phòng khác');
            manOptBtn.type = 'button';
            manOptBtn.addEventListener('mousedown', (ev) => {
              ev.preventDefault();
              line.isManualRoom = true;
              roomDd.hidden = true;
              renderHotelRoomLines();
              resetSubmissionKey();
            });
            roomDd.appendChild(manOptBtn);
            roomDd.hidden = false;
            return;
          }

          const matched = qF ? options.filter((o) => foldQuickVi(o).includes(qF)) : options;
          for (const optName of matched.slice(0, 40)) {
            const b = mkEl('button', 'ops-combo-item', optName);
            b.type = 'button';
            b.addEventListener('mousedown', (ev) => {
              ev.preventDefault();
              line.isManualRoom = false;
              line.roomName = optName;
              line.stayTotalCtvPerRoom = null;
              line.stayTotalNetPerRoom = null;
              line.netManualOverride = false;
              state.roomName = state.roomLines[0]?.roomName || '';
              roomSearchInp.value = optName;
              roomDd.hidden = true;
              resetSubmissionKey();
              schedulePriceLookup();
            });
            roomDd.appendChild(b);
          }
          const manOptBtn = mkEl('button', 'ops-combo-create-btn', 'Nhập tay hạng phòng khác');
          manOptBtn.type = 'button';
          manOptBtn.addEventListener('mousedown', (ev) => {
            ev.preventDefault();
            line.isManualRoom = true;
            roomDd.hidden = true;
            renderHotelRoomLines();
            resetSubmissionKey();
          });
          roomDd.appendChild(manOptBtn);
          roomDd.hidden = false;
        };

        roomSearchInp.addEventListener('focus', () => drawRoomDd(''));
        roomSearchInp.addEventListener('click', () => drawRoomDd(''));
        roomSearchInp.addEventListener('input', () => {
          line.roomName = roomSearchInp.value;
          state.roomName = state.roomLines[0]?.roomName || '';
          drawRoomDd(roomSearchInp.value);
          resetSubmissionKey();
          schedulePriceLookup();
        });
        roomSearchInp.addEventListener('blur', () => setTimeout(() => { if (!ddInteractLock) roomDd.hidden = true; }, 160));
        comboWrap.append(roomSearchInp, roomDd);
        roomNameCol.appendChild(comboWrap);
      } else {
        const roomInput = doc.createElement('input');
        roomInput.type = 'text';
        roomInput.className = 'ops-input';
        roomInput.setAttribute('data-field', 'roomName');
        roomInput.setAttribute('data-room-picker-state', 'manual');
        roomInput.placeholder = 'VD: Superior Partial Ocean View';
        roomInput.value = line.roomName;
        roomInput.addEventListener('input', () => {
          line.roomName = roomInput.value;
          state.roomName = state.roomLines[0]?.roomName || '';
          resetSubmissionKey();
          schedulePriceLookup();
        });
        roomNameCol.appendChild(roomInput);
      }

      roomNameWrap.appendChild(roomNameCol);
      box.append(roomNameWrap, qtyColErr);

      // Bed Configs table (M09-D: 1 ô Số phòng duy nhất khi single-bed; bảng tách giường khi >=2 dòng)
      const bedTableWrap = mkEl('div');
      bedTableWrap.setAttribute('data-bed-config-table', 'true');
      bedTableWrap.style.display = 'flex';
      bedTableWrap.style.flexDirection = 'column';
      bedTableWrap.style.gap = '6px';

      const bedRowsHost = mkEl('div');
      bedRowsHost.setAttribute('data-bed-rows-host', 'true');
      bedRowsHost.style.display = 'flex';
      bedRowsHost.style.flexDirection = 'column';
      bedRowsHost.style.gap = '6px';

      const bedConfigsErrEl = mkEl('p', 'ops-help');
      bedConfigsErrEl.setAttribute('data-bed-configs-error', 'true');
      bedConfigsErrEl.setAttribute('role', 'alert');
      bedConfigsErrEl.style.color = '#DC2626';
      bedConfigsErrEl.style.fontWeight = '600';
      bedConfigsErrEl.style.margin = '0';
      bedConfigsErrEl.hidden = true;

      const bedSplitInfoEl = mkEl('div', 'ops-help');
      bedSplitInfoEl.setAttribute('data-bed-split-summary', 'true');
      bedSplitInfoEl.style.color = '#0F5E4D';
      bedSplitInfoEl.style.fontWeight = '600';
      bedSplitInfoEl.hidden = true;

      const addBedRowBtn = mkEl('button', 'ops-qv10-link-crimson', '+ Loại giường');
      addBedRowBtn.type = 'button';
      addBedRowBtn.setAttribute('data-quick-action', 'add-bed-row');
      addBedRowBtn.style.alignSelf = 'flex-start';

      const syncBedConfigsFeedback = () => {
        if (line.qtyInvalid === true) {
          bedConfigsErrEl.hidden = true;
          bedConfigsErrEl.textContent = '';
          bedSplitInfoEl.hidden = true;
          addBedRowBtn.hidden = true;
          addBedRowBtn.disabled = true;
          addBedRowBtn.setAttribute('aria-disabled', 'true');
          syncInlineActionsBar();
          return;
        }
        const sumCheck = validateBedConfigsSum(line);
        bedConfigsErrEl.hidden = sumCheck.ok;
        bedConfigsErrEl.textContent = sumCheck.ok ? '' : sumCheck.error;
        if (sumCheck.ok && line.bedConfigs.length > 1) {
          bedSplitInfoEl.hidden = false;
          bedSplitInfoEl.textContent = `Tổng ${line.qty} phòng (${formatBedConfigsSummaryVi(line)}) · Không cộng thêm số phòng đã chọn.`;
        } else {
          bedSplitInfoEl.hidden = true;
          bedSplitInfoEl.textContent = '';
        }
        const canSplit = sumCheck.ok && canAddBedConfigRow(line);
        addBedRowBtn.hidden = !canSplit;
        addBedRowBtn.disabled = !canSplit;
        addBedRowBtn.setAttribute('aria-disabled', canSplit ? 'false' : 'true');
        syncInlineActionsBar();
      };

      const applyTotalRoomQtyChange = (rawVal, inputEl) => {
        const prevCount = line.bedConfigs.length;
        const parsed = parseStrictRoomQty(rawVal);
        line.qtyRaw = rawVal;
        line.qty = parsed.value;
        line.qtyInvalid = !parsed.ok;
        line.qtyError = parsed.error;
        qtyColErr.hidden = parsed.ok;
        qtyColErr.textContent = parsed.error;
        if (!parsed.ok) {
          if (inputEl) {
            inputEl.setAttribute('aria-invalid', 'true');
            inputEl.style.borderColor = '#DC2626';
          }
        } else {
          if (inputEl) {
            inputEl.removeAttribute('aria-invalid');
            inputEl.style.borderColor = '';
          }
          const rec = reconcileBedConfigsToTotalRooms(line, parsed.value);
          line.bedConfigs = rec.line.bedConfigs.map((c) => ({ ...c, qtyRaw: String(c.qty) }));
          syncQuickLineBedFields(line);
          state.bedSplitNotice = rec.message || '';
          bedSplitNoticeEl.textContent = state.bedSplitNotice;
          bedSplitNoticeEl.hidden = !state.bedSplitNotice;
          if (rec.message) ctx.onToast?.(rec.message, 'info');
        }
        state.roomsCount = sumHotelRooms(state.roomLines);
        state.roomsCountInvalid = state.roomLines.some((ln) => ln.qtyInvalid || !Number.isSafeInteger(Number(ln.qty)) || Number(ln.qty) <= 0);
        if (roomsCountInputRef) roomsCountInputRef.value = String(state.roomsCount);
        const structureChanged = prevCount !== line.bedConfigs.length;
        if (structureChanged || line.bedConfigs.length > 1) {
          renderBedConfigRows();
        } else {
          syncBedConfigsFeedback();
        }
        syncHotelRoomsBedSummary();
        resetSubmissionKey();
        if (parsed.ok) schedulePriceLookup();
        refreshAllSellUi();
        syncActionUi();
      };

      const applyLineNightsChange = (rawVal, inputEl) => {
        const parsed = parseStrictRoomNights(rawVal);
        line.nightsRaw = rawVal;
        line.nightsDirty = true;
        line.nightsInvalid = !parsed.ok;
        line.nightsError = parsed.error;
        if (parsed.ok) {
          line.nights = parsed.value;
          if (inputEl) {
            inputEl.removeAttribute('aria-invalid');
          }
          if (!line.qtyInvalid) {
            qtyColErr.hidden = true;
            qtyColErr.textContent = '';
          }
        } else {
          line.nights = 0;
          if (inputEl) {
            inputEl.setAttribute('aria-invalid', 'true');
          }
          qtyColErr.hidden = false;
          qtyColErr.textContent = parsed.error;
        }
        updateLineSellUi(line);
        syncFinancialUi();
        syncActionUi();
        resetSubmissionKey();
      };

      let lineNightsInputRef = null;

      const renderBedConfigRows = () => {
        bedRowsHost.innerHTML = '';
        lineNightsInputRef = null;
        syncQuickLineBedFields(line);
        const configs = line.bedConfigs;
        const single = configs.length === 1;
        box.classList.toggle('is-single-bed-row', single);
        box.classList.toggle('is-multi-bed-row', !single);

        if (single) {
          const cfg = configs[0];
          const rEl = mkEl('div', 'ops-qv10-bed-single-row');
          rEl.setAttribute('data-bed-config-row', '0');

          const qtyCol = mkEl('div', 'ops-field ops-qv10-room-qty-col');
          const qtyLbl = makeRequiredLabel(doc, 'Số phòng', true);
          const qtyInp = doc.createElement('input');
          qtyInp.type = 'number';
          qtyInp.min = '1';
          qtyInp.max = '99';
          qtyInp.step = '1';
          qtyInp.className = 'ops-input';
          qtyInp.setAttribute('data-field', 'roomQty');
          qtyInp.setAttribute('data-bed-field', 'qty');
          qtyInp.setAttribute('aria-label', 'Số phòng');
          qtyInp.value = line.qtyRaw !== undefined ? String(line.qtyRaw) : String(line.qty);
          qtyInp.disabled = isPersonaReadOnly;
          if (line.qtyInvalid) {
            qtyInp.setAttribute('aria-invalid', 'true');
            qtyInp.style.borderColor = '#DC2626';
          }
          const onSingleQty = () => applyTotalRoomQtyChange(qtyInp.value, qtyInp);
          qtyInp.addEventListener('input', onSingleQty);
          qtyInp.addEventListener('change', onSingleQty);
          qtyCol.append(qtyLbl, qtyInp);

          const nightsCol = mkEl('div', 'ops-field ops-v58-room-nights-col');
          const nightsLbl = makeRequiredLabel(doc, 'Số đêm', true);
          const nightsInp = doc.createElement('input');
          nightsInp.type = 'number';
          nightsInp.min = '1';
          nightsInp.max = '365';
          nightsInp.step = '1';
          nightsInp.className = 'ops-input ops-v58-room-nights-input';
          nightsInp.setAttribute('data-room-line-nights', 'true');
          nightsInp.setAttribute('data-field', 'roomNights');
          nightsInp.setAttribute('aria-label', 'Số đêm');
          nightsInp.value = line.nightsRaw !== undefined ? String(line.nightsRaw) : String(lineStayNights(line));
          nightsInp.disabled = isPersonaReadOnly;
          if (line.nightsInvalid) {
            nightsInp.setAttribute('aria-invalid', 'true');
          }
          const onNightsChange = () => applyLineNightsChange(nightsInp.value, nightsInp);
          nightsInp.addEventListener('input', onNightsChange);
          nightsInp.addEventListener('change', onNightsChange);
          lineNightsInputRef = nightsInp;
          nightsCol.append(nightsLbl, nightsInp);

          const bedCol = mkEl('div', 'ops-field ops-qv10-bed-type-col');
          const bedLbl = makeRequiredLabel(doc, 'Loại giường', false);
          const subBedSel = doc.createElement('select');
          subBedSel.className = 'ops-select';
          subBedSel.setAttribute('data-bed-field', 'bedType');
          subBedSel.setAttribute('data-field', 'bedType');
          subBedSel.setAttribute('aria-label', 'Loại giường');
          for (const optDef of BED_TYPE_OPTIONS) {
            const o = doc.createElement('option');
            o.value = optDef.value;
            o.textContent = optDef.label;
            subBedSel.appendChild(o);
          }
          subBedSel.value = normalizeQuickBedType(cfg.bedType);
          subBedSel.addEventListener('change', () => {
            cfg.bedType = normalizeQuickBedType(subBedSel.value);
            syncQuickLineBedFields(line);
            syncBedConfigsFeedback();
            resetSubmissionKey();
          });
          bedCol.append(bedLbl, subBedSel);

          const ebCol = mkEl('div', 'ops-field ops-qv10-extrabed-col');
          const ebLbl = makeRequiredLabel(doc, 'Giường phụ', false);
          const subEbSel = doc.createElement('select');
          subEbSel.className = 'ops-select';
          subEbSel.setAttribute('data-bed-field', 'extraBed');
          subEbSel.setAttribute('data-field', 'hasExtraBed');
          subEbSel.setAttribute('aria-label', 'Giường phụ');
          subEbSel.innerHTML = '<option value="no">Không thêm</option><option value="yes">Có</option>';
          subEbSel.value = cfg.extraBed ? 'yes' : 'no';
          subEbSel.addEventListener('change', () => {
            cfg.extraBed = subEbSel.value === 'yes';
            syncQuickLineBedFields(line);
            syncBedConfigsFeedback();
            syncHotelRoomsBedSummary();
            resetSubmissionKey();
          });
          ebCol.append(ebLbl, subEbSel);

          rEl.append(qtyCol, nightsCol, bedCol, ebCol);
          bedRowsHost.appendChild(rEl);
          syncBedConfigsFeedback();
          return;
        }

        // Multi-bed split mode (>= 2 bed rows): compact Tổng số phòng + Số đêm * header + sub-table
        const multiTotalBar = mkEl('div', 'ops-qv10-bed-multi-total');
        const multiLeft = mkEl('div');
        multiLeft.style.display = 'inline-flex';
        multiLeft.style.alignItems = 'center';
        multiLeft.style.gap = '8px';
        const multiTotalLbl = makeRequiredLabel(doc, 'Tổng số phòng', true);
        multiTotalLbl.style.margin = '0';
        const multiTotalInp = doc.createElement('input');
        multiTotalInp.type = 'number';
        multiTotalInp.min = '1';
        multiTotalInp.max = '99';
        multiTotalInp.step = '1';
        multiTotalInp.className = 'ops-input';
        multiTotalInp.setAttribute('data-field', 'roomQty');
        multiTotalInp.setAttribute('aria-label', 'Tổng số phòng');
        multiTotalInp.style.width = '68px';
        multiTotalInp.style.textAlign = 'center';
        multiTotalInp.style.padding = '5px 8px';
        multiTotalInp.value = line.qtyRaw !== undefined ? String(line.qtyRaw) : String(line.qty);
        if (line.qtyInvalid) {
          multiTotalInp.setAttribute('aria-invalid', 'true');
          multiTotalInp.style.borderColor = '#DC2626';
        }
        const onMultiTotal = () => applyTotalRoomQtyChange(multiTotalInp.value, multiTotalInp);
        multiTotalInp.addEventListener('input', onMultiTotal);
        multiTotalInp.addEventListener('change', onMultiTotal);
        multiLeft.append(multiTotalLbl, multiTotalInp);

        const multiRight = mkEl('div');
        multiRight.style.display = 'inline-flex';
        multiRight.style.alignItems = 'center';
        multiRight.style.gap = '6px';
        const multiNightsLbl = makeRequiredLabel(doc, 'Số đêm', true);
        multiNightsLbl.style.margin = '0';
        const multiNightsInp = doc.createElement('input');
        multiNightsInp.type = 'number';
        multiNightsInp.min = '1';
        multiNightsInp.max = '365';
        multiNightsInp.step = '1';
        multiNightsInp.className = 'ops-input ops-v58-room-nights-input';
        multiNightsInp.setAttribute('data-room-line-nights', 'true');
        multiNightsInp.setAttribute('data-field', 'roomNights');
        multiNightsInp.setAttribute('aria-label', 'Số đêm');
        multiNightsInp.style.width = '64px';
        multiNightsInp.style.padding = '5px 8px';
        multiNightsInp.value = line.nightsRaw !== undefined ? String(line.nightsRaw) : String(lineStayNights(line));
        if (line.nightsInvalid) multiNightsInp.setAttribute('aria-invalid', 'true');
        const onMultiNights = () => applyLineNightsChange(multiNightsInp.value, multiNightsInp);
        multiNightsInp.addEventListener('input', onMultiNights);
        multiNightsInp.addEventListener('change', onMultiNights);
        lineNightsInputRef = multiNightsInp;
        multiRight.append(multiNightsLbl, multiNightsInp);

        multiTotalBar.append(multiLeft, multiRight);
        bedRowsHost.appendChild(multiTotalBar);

        const bedHeadRow = mkEl('div');
        bedHeadRow.style.display = 'grid';
        bedHeadRow.style.gridTemplateColumns = 'minmax(58px, 0.7fr) minmax(88px, 1fr) minmax(110px, 1.2fr) 26px';
        bedHeadRow.style.gap = '6px';
        bedHeadRow.style.alignItems = 'center';
        for (const hTxt of ['Số phòng', 'Loại giường', 'Giường phụ', '']) {
          const hSpan = mkEl('span', 'ops-label', hTxt);
          hSpan.style.margin = '0';
          hSpan.style.fontSize = '11.5px';
          bedHeadRow.appendChild(hSpan);
        }
        bedRowsHost.appendChild(bedHeadRow);

        configs.forEach((cfg, cIdx) => {
          const rEl = mkEl('div');
          rEl.setAttribute('data-bed-config-row', String(cIdx));
          rEl.style.display = 'grid';
          rEl.style.gridTemplateColumns = 'minmax(58px, 0.7fr) minmax(88px, 1fr) minmax(110px, 1.2fr) 26px';
          rEl.style.gap = '6px';
          rEl.style.alignItems = 'center';

          const subQtyInp = doc.createElement('input');
          subQtyInp.type = 'number';
          subQtyInp.min = '1';
          subQtyInp.max = '99';
          subQtyInp.step = '1';
          subQtyInp.className = 'ops-input';
          subQtyInp.setAttribute('data-bed-field', 'qty');
          subQtyInp.setAttribute('aria-label', `Số phòng dòng giường ${cIdx + 1}`);
          subQtyInp.style.padding = '6px 8px';
          subQtyInp.style.textAlign = 'center';
          subQtyInp.value = cfg.qtyRaw !== undefined ? String(cfg.qtyRaw) : String(cfg.qty);
          const onSubQtyChange = () => {
            cfg.qtyRaw = subQtyInp.value;
            const parsedSub = parseStrictRoomQty(subQtyInp.value);
            cfg.qty = parsedSub.ok ? parsedSub.value : 0;
            syncQuickLineBedFields(line);
            syncBedConfigsFeedback();
            syncHotelRoomsBedSummary();
            resetSubmissionKey();
            syncActionUi();
          };
          subQtyInp.addEventListener('input', onSubQtyChange);
          subQtyInp.addEventListener('change', onSubQtyChange);

          const subBedSel = doc.createElement('select');
          subBedSel.className = 'ops-select';
          subBedSel.setAttribute('data-bed-field', 'bedType');
          subBedSel.setAttribute('data-field', 'bedType');
          subBedSel.setAttribute('aria-label', `Loại giường dòng ${cIdx + 1}`);
          for (const optDef of BED_TYPE_OPTIONS) {
            const o = doc.createElement('option');
            o.value = optDef.value;
            o.textContent = optDef.label;
            subBedSel.appendChild(o);
          }
          subBedSel.value = normalizeQuickBedType(cfg.bedType);
          subBedSel.addEventListener('change', () => {
            cfg.bedType = normalizeQuickBedType(subBedSel.value);
            syncQuickLineBedFields(line);
            syncBedConfigsFeedback();
            resetSubmissionKey();
          });

          const subEbSel = doc.createElement('select');
          subEbSel.className = 'ops-select';
          subEbSel.setAttribute('data-bed-field', 'extraBed');
          subEbSel.setAttribute('data-field', 'hasExtraBed');
          subEbSel.setAttribute('aria-label', `Giường phụ dòng ${cIdx + 1}`);
          subEbSel.innerHTML = '<option value="no">Không thêm</option><option value="yes">Có</option>';
          subEbSel.value = cfg.extraBed ? 'yes' : 'no';
          subEbSel.addEventListener('change', () => {
            cfg.extraBed = subEbSel.value === 'yes';
            syncQuickLineBedFields(line);
            syncBedConfigsFeedback();
            syncHotelRoomsBedSummary();
            resetSubmissionKey();
          });

          const rmSubBtn = mkEl('button', 'ops-back-link', '\u00d7');
          rmSubBtn.type = 'button';
          rmSubBtn.setAttribute('data-bed-action', 'remove-bed-config');
          rmSubBtn.setAttribute('aria-label', `Xóa dòng loại giường ${cIdx + 1}`);
          rmSubBtn.style.color = '#B91C1C';
          rmSubBtn.style.fontSize = '16px';
          rmSubBtn.style.fontWeight = '700';
          rmSubBtn.style.padding = '0';
          rmSubBtn.style.minWidth = '24px';
          rmSubBtn.style.textAlign = 'center';
          rmSubBtn.addEventListener('click', () => {
            const nextLine = removeBedConfigRowFromLine(line, cIdx);
            line.bedConfigs = nextLine.bedConfigs.map((c) => ({ ...c, qtyRaw: String(c.qty) }));
            syncQuickLineBedFields(line);
            state.bedSplitNotice = '';
            bedSplitNoticeEl.textContent = '';
            bedSplitNoticeEl.hidden = true;
            renderBedConfigRows();
            syncHotelRoomsBedSummary();
            resetSubmissionKey();
            syncActionUi();
          });

          rEl.append(subQtyInp, subBedSel, subEbSel, rmSubBtn);
          bedRowsHost.appendChild(rEl);
        });
        syncBedConfigsFeedback();
      };

      addBedRowBtn.addEventListener('click', () => {
        if (line.qtyInvalid === true || !validateBedConfigsSum(line).ok || !canAddBedConfigRow(line)) return;
        const nextLine = addBedConfigRowToLine(line);
        if (!Array.isArray(nextLine.bedConfigs) || nextLine.bedConfigs.length <= line.bedConfigs.length) return;
        line.bedConfigs = nextLine.bedConfigs.map((c) => ({ ...c, qtyRaw: String(c.qty) }));
        syncQuickLineBedFields(line);
        state.bedSplitNotice = '';
        bedSplitNoticeEl.textContent = '';
        bedSplitNoticeEl.hidden = true;
        renderBedConfigRows();
        syncHotelRoomsBedSummary();
        resetSubmissionKey();
        syncActionUi();
      });

      renderBedConfigRows();
      bedTableWrap.append(bedRowsHost, bedConfigsErrEl, bedSplitInfoEl);
      if (!isSoleRoomLine) {
        bedTableWrap.appendChild(addBedRowBtn);
      }
      box.appendChild(bedTableWrap);

      // Price row: Giá bán / đêm | NET / đêm + Mint Multiplication Pill
      const sellWrap = mkEl('div');
      sellWrap.setAttribute('data-quick-sell-block', String(idx));
      sellWrap.style.display = 'flex';
      sellWrap.style.flexDirection = 'column';
      sellWrap.style.gap = '6px';

      const priceGrid = mkEl('div', 'ops-grid-2 ops-qv10-price-grid');

      const sellCol = mkEl('div', 'ops-field ops-qv10-sell-col');
      const sellLbl = mkEl('label', 'ops-label', 'Giá bán / đêm');
      const sellInput = doc.createElement('input');
      sellInput.type = 'text';
      sellInput.inputMode = 'numeric';
      sellInput.autocomplete = 'off';
      sellInput.className = 'ops-input';
      sellInput.setAttribute('data-field', 'unitSell');
      sellInput.value = !line.sellInvalid && line.unitSell ? formatVndNumberDots(line.unitSell) : '';
      sellCol.append(sellLbl, sellInput);

      const netCol = mkEl('div', 'ops-field ops-qv10-net-col');
      const netLbl = mkEl('label', 'ops-label', 'NET / đêm');
      const netInput = doc.createElement('input');
      netInput.type = 'text';
      netInput.inputMode = 'numeric';
      netInput.autocomplete = 'off';
      netInput.className = 'ops-input tt-net-inline-input';
      netInput.setAttribute('data-field', 'unitNet');
      netInput.placeholder = 'Chờ NET';
      netInput.value = line.unitNet !== null && line.unitNet !== undefined && (line.unitNet > 0 || line.netManualOverride === true)
        ? formatVndNumberDots(line.unitNet)
        : '';
      netInput.disabled = isPersonaReadOnly;
      netCol.append(netLbl, netInput);
      priceGrid.append(sellCol, netCol);

      const sellBadge = mkEl('span', 'ops-help');
      sellBadge.setAttribute('data-sell-badge', 'true');
      sellBadge.style.fontWeight = '600';
      sellBadge.style.color = '#0F5E4D';
      sellBadge.hidden = true;

      const sellProgramSlot = mkEl('div');
      sellProgramSlot.setAttribute('data-ops-program-wrap', 'true');
      sellProgramSlot.style.display = 'flex';
      sellProgramSlot.style.flexWrap = 'wrap';
      sellProgramSlot.style.alignItems = 'center';
      sellProgramSlot.style.gap = '6px';
      sellProgramSlot.hidden = true;

      const sellError = mkEl('p', 'ops-help');
      sellError.setAttribute('data-sell-error', 'true');
      sellError.style.color = '#DC2626';
      sellError.hidden = true;

      const netError = mkEl('p', 'ops-help');
      netError.setAttribute('data-net-error', 'true');
      netError.style.color = '#DC2626';
      netError.hidden = true;

      // V10 Multiplication Pill ("2 phòng × 2 đêm = 14.800.000đ")
      const calcPill = mkEl('div', 'ops-qv10-calc-pill');
      calcPill.setAttribute('data-room-calc-line', 'true');
      calcPill.hidden = true;

      const sellBreakdown = mkEl('div', 'ops-help');
      sellBreakdown.setAttribute('data-sell-breakdown', 'true');
      sellBreakdown.style.display = 'flex';
      sellBreakdown.style.flexDirection = 'column';
      sellBreakdown.style.gap = '2px';

      const sellLineTotal = mkEl('div');
      sellLineTotal.setAttribute('data-sell-line-total', 'true');
      sellLineTotal.style.fontWeight = '700';
      sellLineTotal.style.fontSize = '13px';
      sellLineTotal.hidden = true;

      const sellStaleBox = mkEl('div', 'ops-alert ops-alert-amber');
      sellStaleBox.setAttribute('data-sell-stale', 'true');
      sellStaleBox.style.marginBottom = '0';
      sellStaleBox.hidden = true;

      // Desktop column 8 (Thành tiền) + column 9 (× remove room line)
      const desktopAmountCol = mkEl('div', 'ops-v58-room-amount-col', '0đ');
      desktopAmountCol.setAttribute('data-room-line-amount', 'true');

      const desktopDelCol = mkEl('div', 'ops-v58-room-del-col');
      const desktopDelBtn = mkEl('button', 'ops-v58-room-del-btn', '\u00d7');
      desktopDelBtn.type = 'button';
      desktopDelBtn.setAttribute('data-quick-action', 'remove-room-line-inline');
      desktopDelBtn.setAttribute('aria-label', `Xóa hạng phòng #${idx + 1}`);
      desktopDelBtn.disabled = isPersonaReadOnly || state.roomLines.length <= 1;
      desktopDelBtn.addEventListener('click', () => {
        if (isPersonaReadOnly || state.roomLines.length <= 1) return;
        state.roomLines.splice(idx, 1);
        state.bedSplitNotice = '';
        state.roomName = state.roomLines[0]?.roomName || '';
        state.roomsCount = sumHotelRooms(state.roomLines);
        if (roomsCountInputRef) roomsCountInputRef.value = String(state.roomsCount);
        renderHotelRoomLines();
        resetSubmissionKey();
        schedulePriceLookup();
      });
      desktopDelCol.appendChild(desktopDelBtn);

      sellWrap.append(priceGrid, desktopAmountCol, desktopDelCol, calcPill, sellBadge, sellProgramSlot, sellError, netError, sellBreakdown, sellLineTotal, sellStaleBox);
      box.appendChild(sellWrap);

      lineSellUi.set(line, {
        sellInput,
        netInput,
        nightsInput: lineNightsInputRef,
        amountEl: desktopAmountCol,
        calcPill,
        sellBadge,
        sellProgramSlot,
        sellError,
        netError,
        sellBreakdown,
        sellLineTotal,
        sellStaleBox
      });

      sellInput.addEventListener('input', () => {
        const parsed = parseStrictVndInput(sellInput.value, { allowEmpty: true });
        if (!parsed.ok || parsed.value === 0) {
          line.sellInvalid = true;
          line.unitSell = null;
          line.sellSource = 'manual';
          line.manualSellOverride = true;
          line.lockedKey = lineSellKey(line);
          line.sellStale = false;
          lineSellMeta.delete(line);
          sellError.textContent = parsed.ok ? 'Giá bán phải lớn hơn 0đ.' : (parsed.message || 'Giá bán không đúng định dạng số nguyên VND.');
          sellError.hidden = false;
        } else if (parsed.value === null) {
          line.sellInvalid = false;
          line.unitSell = null;
          line.sellSource = '';
          line.manualSellOverride = false;
          line.lockedKey = '';
          line.sellStale = false;
          lineSellMeta.delete(line);
          if (state.receivableLocked) state.receivableLocked = false;
          sellError.hidden = true;
          sellError.textContent = '';
          schedulePriceLookup({ immediate: true });
        } else {
          line.sellInvalid = false;
          line.unitSell = parsed.value;
          line.sellSource = 'manual';
          line.manualSellOverride = true;
          line.lockedKey = lineSellKey(line);
          line.sellStale = false;
          lineSellMeta.delete(line);
          sellError.hidden = true;
          sellError.textContent = '';
        }
        updateLineSellUi(line);
        syncFinancialUi();
        resetSubmissionKey();
      });
      sellInput.addEventListener('blur', () => {
        if (line.sellSource === 'manual' && !line.sellInvalid && line.unitSell) {
          sellInput.value = formatVndNumberDots(line.unitSell);
        }
      });

      netInput.addEventListener('input', () => {
        const parsed = parseStrictVndInput(netInput.value, { allowEmpty: true });
        if (parsed.ok) {
          line.unitNet = parsed.value;
          line.netManualOverride = true;
          line.stayTotalNetPerRoom = null;
          line.netScopeKey = lineSellKey(line);
          line.netInvalid = false;
          netError.hidden = true;
          netError.textContent = '';
        } else {
          line.unitNet = null;
          line.netInvalid = true;
          netError.textContent = parsed.message || 'NET không đúng định dạng số nguyên VND.';
          netError.hidden = false;
        }
        syncFinancialUi();
        resetSubmissionKey();
      });
      netInput.addEventListener('blur', () => {
        if (!line.netInvalid && line.unitNet !== null && line.unitNet !== undefined) {
          netInput.value = formatVndNumberDots(line.unitNet);
        }
      });

      updateLineSellUi(line);

      if (isSoleRoomLine) {
        inlineActionsLeft.insertBefore(addBedRowBtn, toggleSurchargeBtn);
        box.appendChild(inlineActionsBar);
      }

      if (state.roomLines.length > 1) {
        const blockFoot = mkEl('div', 'ops-qv10-room-foot-actions');
        blockFoot.style.display = 'flex';
        blockFoot.style.justifyContent = 'flex-end';
        const delBtn = mkEl('button', 'ops-back-link', 'Xóa hạng');
        delBtn.type = 'button';
        delBtn.setAttribute('data-quick-action', 'remove-room-line');
        delBtn.style.color = '#B91C1C';
        delBtn.style.fontWeight = '600';
        delBtn.addEventListener('click', () => {
          state.roomLines.splice(idx, 1);
          state.bedSplitNotice = '';
          state.roomName = state.roomLines[0]?.roomName || '';
          state.roomsCount = sumHotelRooms(state.roomLines);
          if (roomsCountInputRef) roomsCountInputRef.value = String(state.roomsCount);
          renderHotelRoomLines();
          resetSubmissionKey();
          schedulePriceLookup();
        });
        blockFoot.appendChild(delBtn);
        box.appendChild(blockFoot);
      }

      hotelRoomsList.appendChild(box);
    });
    syncHotelRoomsBedSummary();
    syncInlineActionsBar();
    syncFinancialUi();
    if (Number.isInteger(scrollToIndex) && scrollToIndex >= 0) {
      const targetBox = hotelRoomsList.querySelector(`[data-quick-room-line="${scrollToIndex}"]`);
      if (targetBox && typeof targetBox.scrollIntoView === 'function') {
        try { targetBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (_) { /* ignore */ }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 4. Pricing, Surcharges & Financial Calculations (Tiền phòng, Phụ thu, Phải thu, Lợi nhuận)
  // ---------------------------------------------------------------------------
  function lineStayNights(line, fallbackNights = null) {
    const fb = fallbackNights !== null ? fallbackNights : currentStayNights();
    if (line && line.nightsInvalid === true) return 0;
    return Math.max(1, Math.floor(Number(line?.nights) || fb || 1));
  }

  function hasHotelTarget() {
    return Boolean(state.selectedSupplier || state.supplierCode || state.supplierFacilityId || state.supplierName.trim());
  }

  function lineSellKey(line) {
    return [
      String(state.supplierFacilityId || state.supplierCode || state.supplierName || '').trim().toLowerCase(),
      String(line?.roomName || '').trim().toLowerCase(),
      state.checkIn || '',
      state.checkOut || ''
    ].join('|');
  }

  function hasInvalidExtraServiceQtyOrNights() {
    for (const svc of state.extraServices) {
      if (svc.serviceType === 'hotel') {
        if (!Array.isArray(svc.roomLines) || svc.roomLines.length === 0) return true;
        if (svc.roomLines.some((ln) => (
          ln.qtyInvalid === true
          || !Number.isSafeInteger(Number(ln.qty))
          || Number(ln.qty) <= 0
          || ln.nightsInvalid === true
          || !Number.isSafeInteger(Number(ln.nights))
          || Number(ln.nights) <= 0
        ))) return true;
      } else if (!Number.isSafeInteger(Number(svc.roomsCount)) || Number(svc.roomsCount) <= 0) {
        return true;
      }
    }
    return false;
  }

  function hasInvalidRoomNights() {
    if (isQuickHotelMode()) {
      if (state.roomLines.some((ln) => ln.nightsInvalid === true || !Number.isSafeInteger(Number(ln.nights)) || Number(ln.nights) <= 0)) {
        return true;
      }
    }
    for (const svc of state.extraServices) {
      if (svc.serviceType === 'hotel' && svc.roomLines.some((ln) => ln.nightsInvalid === true || !Number.isSafeInteger(Number(ln.nights)) || Number(ln.nights) <= 0)) {
        return true;
      }
    }
    return false;
  }

  function hasInvalidRoomQty() {
    if (isQuickHotelMode()) {
      if (
        !Array.isArray(state.roomLines)
        || state.roomLines.length === 0
        || state.roomLines.some((ln) => ln.qtyInvalid === true || !Number.isSafeInteger(Number(ln.qty)) || Number(ln.qty) <= 0)
      ) return true;
    } else if (state.roomsCountInvalid === true || !Number.isSafeInteger(Number(state.roomsCount)) || Number(state.roomsCount) <= 0) {
      return true;
    }
    return hasInvalidExtraServiceQtyOrNights();
  }

  function getLineSellTotal(line, svcNights = null) {
    if (!line || line.qtyInvalid === true || line.nightsInvalid === true) return null;
    const qty = Number(line.qty);
    if (!Number.isSafeInteger(qty) || qty <= 0) return null;
    const stayN = svcNights !== null ? svcNights : currentStayNights();
    const lnNights = lineStayNights(line, stayN);
    if (!Number.isSafeInteger(lnNights) || lnNights <= 0) return null;
    const sameAsStay = line.nightsDirty !== true && lnNights === stayN;
    if (sameAsStay && line.sellSource !== 'manual' && line.stayTotalCtvPerRoom !== null && line.stayTotalCtvPerRoom !== undefined && Number.isFinite(Number(line.stayTotalCtvPerRoom)) && Number(line.stayTotalCtvPerRoom) > 0) {
      return Math.round(Number(line.stayTotalCtvPerRoom) * qty);
    }
    const meta = lineSellMeta.get(line);
    if (sameAsStay && line.sellSource === 'auto' && meta?.lookup?.ok) return meta.lookup.totalPerRoom * qty;
    const unit = toPositiveVnd(line.unitSell);
    if (unit && line.sellInvalid !== true) return unit * lnNights * qty;
    return null;
  }

  function getLineNetTotal(line, svcNights = null) {
    if (!line || line.qtyInvalid === true || line.nightsInvalid === true || line.netInvalid === true) return null;
    const qty = Number(line.qty);
    if (!Number.isSafeInteger(qty) || qty <= 0) return null;
    const stayN = svcNights !== null ? svcNights : currentStayNights();
    const lnNights = lineStayNights(line, stayN);
    if (!Number.isSafeInteger(lnNights) || lnNights <= 0) return null;
    const sameAsStay = line.nightsDirty !== true && lnNights === stayN;
    if (sameAsStay && !line.netManualOverride && line.stayTotalNetPerRoom !== null && line.stayTotalNetPerRoom !== undefined && Number.isFinite(Number(line.stayTotalNetPerRoom)) && Number(line.stayTotalNetPerRoom) > 0) {
      return Math.round(Number(line.stayTotalNetPerRoom) * qty);
    }
    if (line.unitNet === null || line.unitNet === undefined) return null;
    return Math.round(Number(line.unitNet) * lnNights * qty);
  }

  function computeExtraServiceFinancial(svc) {
    const isSingle = svc.serviceType !== 'hotel' && ['flight', 'ticket', 'restaurant', 'voucher', 'ticket_series'].includes(svc.serviceType);
    const svcNights = isSingle ? 1 : Math.max(1, diffCalendarNights(svc.checkIn, svc.checkOut) || 1);
    const scSell = (svc.surcharges || []).reduce((sum, s) => sum + Math.round((Number(s.unitSell) || 0) * s.qty * s.nights), 0);
    const scMissingNet = (svc.surcharges || []).some((s) => s.unitNet === null || s.unitNet === undefined);
    const scNet = (svc.surcharges || []).reduce((sum, s) => sum + (s.unitNet !== null && s.unitNet !== undefined ? Math.round(Number(s.unitNet) * s.qty * s.nights) : 0), 0);

    if (svc.serviceType === 'hotel') {
      const lines = Array.isArray(svc.roomLines) ? svc.roomLines : [];
      const lineTotals = lines.map((ln) => getLineSellTotal(ln, svcNights));
      const complete = lines.length > 0 && lineTotals.every((t) => t !== null);
      const roomTotal = complete ? lineTotals.reduce((s, t) => s + t, 0) : lineTotals.reduce((s, t) => s + (t || 0), 0);
      const lineNets = lines.map((ln) => getLineNetTotal(ln, svcNights));
      const hasCompleteNet = lines.length > 0 && lineNets.every((n) => n !== null) && !scMissingNet;
      const totalNet = hasCompleteNet ? (lineNets.reduce((s, n) => s + n, 0) + scNet) : null;
      return { serviceSell: roomTotal, surchargeSell: scSell, totalSell: roomTotal + scSell, totalNet, complete };
    }
    const baseSell = Number(svc.nonHotelSell) > 0 ? Math.round(Number(svc.nonHotelSell)) : 0;
    const hasNet = svc.nonHotelNet !== null && svc.nonHotelNet !== undefined && !svc.nonHotelNetInvalid && !scMissingNet;
    const totalNet = hasNet ? (Math.round(Number(svc.nonHotelNet)) + scNet) : null;
    return { serviceSell: baseSell, surchargeSell: scSell, totalSell: baseSell + scSell, totalNet, complete: (baseSell + scSell) > 0 };
  }

  function computeFinancialSummary() {
    const primarySurchargeSell = state.surcharges.reduce((sum, s) => sum + Math.round((Number(s.unitSell) || 0) * s.qty * s.nights), 0);
    const primaryMissingScNet = state.surcharges.some((s) => s.unitNet === null || s.unitNet === undefined);
    const primarySurchargeNet = state.surcharges.reduce((sum, s) => sum + (s.unitNet !== null && s.unitNet !== undefined ? Math.round(Number(s.unitNet) * s.qty * s.nights) : 0), 0);

    if (hasInvalidRoomQty() || hasInvalidRoomNights()) {
      return {
        primaryRoomTotal: 0,
        roomTotal: 0,
        surchargeSellTotal: primarySurchargeSell,
        adjustmentTotal: 0,
        receivable: 0,
        totalNet: null,
        profit: null,
        complete: false,
        source: 'invalid_qty'
      };
    }

    const extraFins = state.extraServices.map((svc) => computeExtraServiceFinancial(svc));
    const extraServiceSell = extraFins.reduce((s, f) => s + f.serviceSell, 0);
    const extraSurchargeSell = extraFins.reduce((s, f) => s + f.surchargeSell, 0);
    const extraAllComplete = extraFins.every((f) => f.complete);
    const extraAllNet = extraFins.every((f) => f.totalNet !== null);
    const extraTotalNet = extraAllNet ? extraFins.reduce((s, f) => s + (f.totalNet || 0), 0) : null;

    let primaryRoomTotal = 0;
    let primaryComplete = false;
    let primaryTotalNet = null;
    let source = 'incomplete';

    if (isQuickTicketMode()) {
      const activeLines = state.ticketLines.filter((ln) => Math.max(0, Math.floor(Number(ln.qty) || 0)) > 0);
      if (activeLines.length === 0) {
        source = 'ticket_pending';
      } else {
        const allSell = activeLines.every((ln) => ln.unitSell !== null && ln.unitSell !== undefined && Number.isFinite(Number(ln.unitSell)));
        primaryRoomTotal = allSell
          ? activeLines.reduce((s, ln) => s + Math.round(Number(ln.unitSell) * Number(ln.qty)), 0)
          : 0;
        const allNet = activeLines.every((ln) => ln.unitNet !== null && ln.unitNet !== undefined && Number.isFinite(Number(ln.unitNet))) && !primaryMissingScNet;
        primaryTotalNet = allNet
          ? (activeLines.reduce((s, ln) => s + Math.round(Number(ln.unitNet) * Number(ln.qty)), 0) + primarySurchargeNet)
          : null;
        primaryComplete = allSell && (primaryRoomTotal + primarySurchargeSell) > 0;
        source = 'ticket';
      }
    } else if (!isQuickHotelMode()) {
      primaryRoomTotal = state.nonHotelSell > 0 ? state.nonHotelSell : (state.receivableBase || 0);
      primaryComplete = (primaryRoomTotal + primarySurchargeSell) > 0;
      const hasBaseNet = state.nonHotelNet !== null && state.nonHotelNet !== undefined && !state.nonHotelNetInvalid;
      primaryTotalNet = hasBaseNet && !primaryMissingScNet ? state.nonHotelNet + primarySurchargeNet : null;
      source = 'manual';
    } else {
      const lines = Array.isArray(state.roomLines) ? state.roomLines : [];
      const anyManual = lines.some((ln) => ln.sellSource === 'manual');
      const lineTotals = lines.map((ln) => getLineSellTotal(ln));
      if (state.receivableLocked && state.receivableBase > 0 && !anyManual) {
        primaryRoomTotal = state.receivableBase;
        primaryComplete = true;
        source = 'quote';
      } else if (lines.length && lineTotals.every((t) => t !== null)) {
        primaryRoomTotal = lineTotals.reduce((s, t) => s + t, 0);
        primaryComplete = true;
        source = 'lines';
      } else if (state.receivableLocked && state.receivableBase > 0) {
        primaryRoomTotal = state.receivableBase;
        primaryComplete = true;
        source = 'quote';
      }
      const lineNetTotals = lines.map((ln) => getLineNetTotal(ln));
      const allNetPresent = lines.length > 0 && lineNetTotals.every((n) => n !== null) && !primaryMissingScNet;
      primaryTotalNet = allNetPresent ? (lineNetTotals.reduce((s, n) => s + n, 0) + primarySurchargeNet) : null;
    }

    const roomTotal = primaryRoomTotal + extraServiceSell;
    const surchargeSellTotal = primarySurchargeSell + extraSurchargeSell;
    const complete = primaryComplete && (state.extraServices.length === 0 || extraAllComplete);
    // Supplier vouchers NEVER add to receivable!
    const receivable = complete ? (roomTotal + surchargeSellTotal) : 0;
    const totalNet = primaryTotalNet !== null && extraTotalNet !== null ? (primaryTotalNet + extraTotalNet) : null;
    const profit = complete && totalNet !== null ? (receivable - totalNet) : null;

    return {
      primaryRoomTotal,
      roomTotal,
      surchargeSellTotal,
      adjustmentTotal: 0,
      receivable,
      totalNet,
      profit,
      complete,
      source
    };
  }

  function updateLineSellUi(line) {
    const ui = lineSellUi.get(line);
    if (!ui) return;
    const meta = lineSellMeta.get(line);
    const lookup = meta?.lookup || null;
    const qtyValid = line.qtyInvalid !== true && Number.isSafeInteger(Number(line.qty)) && Number(line.qty) > 0;
    const nightsValid = line.nightsInvalid !== true && Number.isSafeInteger(Number(line.nights || currentStayNights())) && Number(line.nights || currentStayNights()) > 0;
    const qty = qtyValid ? Number(line.qty) : 0;
    const nights = nightsValid ? lineStayNights(line) : 0;
    const locked = line.sellSource === 'manual' || line.sellSource === 'quote';
    const loading = Boolean(meta?.loading) && !lookup && !locked;
    const total = getLineSellTotal(line);

    if (ui.amountEl) {
      ui.amountEl.textContent = (qtyValid && nightsValid && total !== null) ? formatQuickVnd(total) : (total === 0 ? '0đ' : '—');
    }

    if (line.sellSource !== 'manual') {
      ui.sellInput.value = line.unitSell ? formatVndNumberDots(line.unitSell) : '';
    }
    if (loading) ui.sellInput.placeholder = 'Đang tra giá...';
    else if (lookup && lookup.ok && !lookup.isUniformRate && line.sellSource === 'auto') ui.sellInput.placeholder = 'Giá theo từng đêm';
    else if (lookup && !lookup.ok && !locked) ui.sellInput.placeholder = 'Chưa có giá';
    else ui.sellInput.placeholder = 'VD: 3.000.000';

    // V10 + M09-D Mint Multiplication Pill: "2 phòng × 2 đêm" (left) | "14.800.000đ" (right)
    if (qtyValid && nightsValid && total !== null) {
      ui.calcPill.hidden = false;
      ui.calcPill.innerHTML = '';
      const metaSpan = mkEl('span', 'ops-qv10-calc-meta');
      const eqSr = mkEl('span', 'ops-sr-only', ' = ');
      metaSpan.append(doc.createTextNode(`${qty} phòng \u00d7 ${nights} đêm`), eqSr);
      ui.calcPill.append(metaSpan, mkEl('strong', '', formatQuickVnd(total)));
    } else {
      ui.calcPill.hidden = true;
      ui.calcPill.innerHTML = '';
    }

    let badge = '';
    if (line.sellSource === 'manual') badge = 'Giá bán sửa tay';
    else if (line.sellSource === 'quote') badge = state.sourceQuoteCode ? `Giá theo báo giá ${state.sourceQuoteCode}` : 'Giữ giá đã chốt';
    else if (lookup && lookup.programBadgeText) badge = lookup.programBadgeText;
    ui.sellBadge.textContent = badge;
    ui.sellBadge.hidden = !badge;

    if (ui.sellProgramSlot) {
      ui.sellProgramSlot.innerHTML = '';
      if (!locked && lookup && lookup.ok && Array.isArray(lookup.eligiblePrograms) && lookup.eligiblePrograms.length > 1) {
        const pLbl = mkEl('label', '', 'Đổi chương trình:');
        pLbl.style.fontSize = '11.5px';
        pLbl.style.fontWeight = '600';
        pLbl.style.color = '#475569';
        const pSel = doc.createElement('select');
        pSel.className = 'ops-input';
        pSel.setAttribute('data-ops-program-select', 'true');
        pSel.style.fontSize = '12px';
        pSel.style.minHeight = '34px';
        pSel.style.width = 'auto';
        for (const p of lookup.eligiblePrograms) {
          const opt = doc.createElement('option');
          opt.value = p.key;
          const totalForQty = Math.round((Number(p.totalPerRoom) || 0) * qty);
          opt.textContent = `${p.title}${p.isLowest ? ' (Thấp nhất)' : ''} — ${formatQuickVnd(totalForQty)}`;
          if (p.key === lookup.selectedProgramKey || p.selected) opt.selected = true;
          pSel.appendChild(opt);
        }
        pSel.addEventListener('change', () => {
          const nextLk = selectEligibleProgram(lookup, pSel.value);
          if (!nextLk || !nextLk.ok) return;
          line.selectedProgramKey = nextLk.selectedProgramKey || '';
          applyLookupToLine(line, nextLk, meta?.sig || '');
          updateLineSellUi(line);
          syncFinancialUi();
          resetSubmissionKey();
        });
        ui.sellProgramSlot.append(pLbl, pSel);
        ui.sellProgramSlot.hidden = false;
      } else {
        ui.sellProgramSlot.hidden = true;
      }
    }

    ui.sellBreakdown.innerHTML = '';
    const addLine = (txt) => ui.sellBreakdown.appendChild(mkEl('div', '', txt));
    if (!qtyValid) {
      addLine('Số phòng phải là số nguyên lớn hơn 0 — chưa tính thành tiền.');
    } else if (loading) {
      addLine('Đang tra giá bán theo từng đêm...');
    } else if (locked) {
      if (line.sellSource === 'manual' && line.sellInvalid) {
        addLine('Giá bán chưa hợp lệ — chưa tính được thành tiền.');
      } else if (line.unitSell) {
        addLine(`${formatQuickVnd(line.unitSell)}/đêm \u00d7 ${qty} phòng \u00d7 ${nights} đêm = ${formatQuickVnd(line.unitSell * nights * qty)}`);
      }
    } else if (lookup) {
      if (lookup.ok) {
        if (lookup.isUniformRate) {
          addLine(`${formatQuickVnd(lookup.unitSellPerNight)}/đêm \u00d7 ${qty} phòng \u00d7 ${lookup.nightsCount} đêm = ${formatQuickVnd(lookup.totalPerRoom * qty)}`);
        } else {
          for (const seg of lookup.segments) addLine(seg.label);
          addLine(`Tổng: ${formatQuickVnd(lookup.totalPerRoom * qty)} (${qty} phòng)`);
        }
      } else {
        if (Array.isArray(lookup.segments)) {
          for (const seg of lookup.segments) addLine(seg.label);
        }
        addLine(lookup.summaryText || 'Chưa có giá');
      }
    }

    if (!qtyValid) {
      ui.sellLineTotal.textContent = 'Thành tiền: Số phòng không hợp lệ';
      ui.sellLineTotal.hidden = false;
    } else if (total !== null) {
      ui.sellLineTotal.textContent = `Thành tiền: ${formatQuickVnd(total)}`;
      ui.sellLineTotal.hidden = true; // Shown cleanly in calcPill
    } else if (lookup && !lookup.ok && !locked) {
      ui.sellLineTotal.textContent = 'Thành tiền: Chưa có giá';
      ui.sellLineTotal.hidden = false;
    } else {
      ui.sellLineTotal.textContent = '';
      ui.sellLineTotal.hidden = true;
    }

    ui.sellStaleBox.innerHTML = '';
    if (line.sellStale && locked) {
      ui.sellStaleBox.hidden = false;
      const srcText = line.sellSource === 'manual' ? 'bạn đã sửa tay' : 'theo báo giá';
      ui.sellStaleBox.appendChild(mkEl('div', '', `Đang giữ giá bán cũ${line.unitSell ? ` ${formatQuickVnd(line.unitSell)}/đêm` : ''} (${srcText}) dù khách sạn / hạng phòng / ngày đã đổi.`));
      const refetchBtn = mkEl('button', 'ops-btn ops-btn-outline ops-btn-sm', 'Lấy lại giá web theo kỳ mới');
      refetchBtn.type = 'button';
      refetchBtn.setAttribute('data-action', 'refetch-web-sell');
      refetchBtn.style.marginTop = '6px';
      refetchBtn.addEventListener('click', () => {
        line.sellSource = '';
        line.manualSellOverride = false;
        line.sellInvalid = false;
        line.unitSell = null;
        line.lockedKey = '';
        line.sellStale = false;
        lineSellMeta.delete(line);
        if (state.receivableLocked) state.receivableLocked = false;
        ui.sellError.hidden = true;
        ui.sellError.textContent = '';
        updateLineSellUi(line);
        syncFinancialUi();
        resetSubmissionKey();
        schedulePriceLookup({ immediate: true });
      });
      ui.sellStaleBox.appendChild(refetchBtn);
    } else {
      ui.sellStaleBox.hidden = true;
    }
  }

  function refreshAllSellUi() {
    for (const ln of state.roomLines) updateLineSellUi(ln);
    syncFinancialUi();
  }

  function refreshLineSellFlags() {
    for (const ln of state.roomLines) {
      const key = lineSellKey(ln);
      if (ln.sellSource === 'manual' || ln.sellSource === 'quote') {
        if (!ln.lockedKey) ln.lockedKey = key;
        ln.sellStale = ln.lockedKey !== key;
        continue;
      }
      ln.sellStale = false;
      const meta = lineSellMeta.get(ln);
      if (meta && meta.key !== key) {
        ln.selectedProgramKey = '';
        if (ln.sellSource === 'auto') {
          ln.sellSource = '';
          ln.unitSell = null;
        }
        lineSellMeta.delete(ln);
      }
    }
  }

  function hotelHasPrograms(h) {
    return Boolean(h && typeof h === 'object' && Array.isArray(h.programs) && h.programs.length > 0);
  }

  async function resolveHotelDetailForLookup() {
    const sup = state.selectedSupplier && typeof state.selectedSupplier === 'object'
      ? state.selectedSupplier
      : {
        supplierCode: state.supplierCode,
        catalogHotelId: state.supplierFacilityId,
        facilityId: state.supplierFacilityId,
        supplierName: state.supplierName,
        name: state.supplierName
      };
    const catalog = getCatalogHotels();
    const resolved = resolveHotelRoomTypeOptions(sup, catalog);
    const hid = String(resolved?.matchedHotelId || sup.catalogHotelId || sup.facilityId || sup.hotelId || '').trim();
    const key = hid.toLowerCase();
    if (!key) return null;
    const sharedCache = ctx?.state?.hotelDetailCache instanceof Map ? ctx.state.hotelDetailCache : null;
    const cached = (sharedCache && sharedCache.get(key)) || localHotelDetailCache.get(key);
    if (hotelHasPrograms(cached)) return cached;
    const inIndex = catalog.find((h) => String(h?.id || h?.hotelId || h?.facilityId || '').trim().toLowerCase() === key) || null;
    if (hotelHasPrograms(inIndex)) return inIndex;
    if (hotelHasPrograms(inIndex?.detail)) return inIndex.detail;
    if (typeof ctx?.client?.fetchHotelCatalogFull !== 'function') return inIndex;
    let pending = hotelDetailInFlight.get(key);
    if (!pending) {
      pending = Promise.resolve()
        .then(() => ctx.client.fetchHotelCatalogFull(hid))
        .then((detail) => {
          if (detail && typeof detail === 'object') {
            localHotelDetailCache.set(key, detail);
            if (sharedCache) sharedCache.set(key, detail);
            return detail;
          }
          return null;
        })
        .catch(() => null)
        .finally(() => { hotelDetailInFlight.delete(key); });
      hotelDetailInFlight.set(key, pending);
    }
    const fetched = await pending;
    return fetched || inIndex;
  }

  function applyLookupToLine(line, lookup, sig) {
    lineSellMeta.set(line, { loading: false, lookup, key: lineSellKey(line), sig });
    line.sellStale = false;
    if (lookup && lookup.ok) {
      line.sellSource = 'auto';
      line.manualSellOverride = false;
      line.selectedProgramKey = lookup.selectedProgramKey || '';
      line.unitSell = lookup.isUniformRate ? lookup.unitSellPerNight : null;
    } else {
      line.sellSource = '';
      line.manualSellOverride = false;
      line.selectedProgramKey = '';
      line.unitSell = null;
    }
  }

  async function runPriceLookup() {
    priceTimer = null;
    const token = priceSeq.next();
    if (destroyed) return;
    refreshLineSellFlags();
    if (!isQuickHotelMode()) {
      refreshAllSellUi();
      return;
    }
    const autoLines = [];
    for (const ln of state.roomLines) {
      if (ln.sellSource === 'manual' || ln.sellSource === 'quote') continue;
      if (!String(ln.roomName || '').trim() || !state.checkIn || !state.checkOut || !hasHotelTarget()) {
        if (ln.sellSource === 'auto') {
          ln.sellSource = '';
          ln.unitSell = null;
        }
        lineSellMeta.delete(ln);
        continue;
      }
      const sig = `${lineSellKey(ln)}|${Math.max(1, Math.floor(Number(ln.qty) || 1))}|${state.bookingDate}`;
      const prev = lineSellMeta.get(ln);
      if (prev && !prev.loading && prev.sig === sig) continue;
      lineSellMeta.set(ln, { loading: true, lookup: prev?.lookup || null, key: lineSellKey(ln), sig });
      autoLines.push({ ln, sig });
    }
    if (!autoLines.length) {
      refreshAllSellUi();
      return;
    }
    refreshAllSellUi();
    let detail = null;
    try {
      detail = await resolveHotelDetailForLookup();
    } catch (_) {
      detail = null;
    }
    if (destroyed || !priceSeq.isCurrent(token)) return;
    for (const { ln, sig } of autoLines) {
      if (!state.roomLines.includes(ln)) continue;
      if (ln.sellSource === 'manual' || ln.sellSource === 'quote') continue;
      if (!detail) {
        lineSellMeta.set(ln, {
          loading: false,
          key: lineSellKey(ln),
          sig: '',
          lookup: {
            ok: false,
            status: 'NO_DETAIL',
            programTitle: '',
            programBadgeText: '',
            segments: [],
            nights: [],
            summaryText: 'Chưa có giá — vui lòng nhập giá bán thủ công.'
          }
        });
        ln.sellSource = '';
        ln.unitSell = null;
        continue;
      }
      const lookup = lookupOpsRoomNightlySellPrice(detail, {
        roomName: ln.roomName,
        checkIn: state.checkIn,
        checkOut: state.checkOut,
        rooms: Math.max(1, Math.floor(Number(ln.qty) || 1)),
        bookingDate: state.bookingDate,
        preferredProgramKey: ln.selectedProgramKey || undefined
      });
      applyLookupToLine(ln, lookup, sig);
    }
    refreshAllSellUi();
  }

  function schedulePriceLookup({ immediate = false } = {}) {
    clearTimeout(priceTimer);
    priceTimer = null;
    priceSeq.invalidate();
    refreshLineSellFlags();
    refreshAllSellUi();
    if (immediate) {
      pricePromise = runPriceLookup();
      return pricePromise;
    }
    priceTimer = setTimeout(() => {
      pricePromise = runPriceLookup();
    }, 220);
    return null;
  }

  async function flushPriceLookup() {
    if (priceTimer) {
      clearTimeout(priceTimer);
      priceTimer = null;
      pricePromise = runPriceLookup();
    }
    await pricePromise;
  }

  async function loadHotelRoomTypes(supplierObj, { clearStale = false, forceRefresh = false } = {}) {
    if (!isQuickHotelMode()) {
      state.roomOptions = [];
      state.roomOptionsLoading = false;
      state.roomOptionsError = false;
      renderHotelRoomLines();
      return;
    }

    const supForLookup = supplierObj && typeof supplierObj === 'object'
      ? supplierObj
      : {
        supplierCode: state.supplierCode,
        catalogHotelId: state.supplierFacilityId,
        facilityId: state.supplierFacilityId,
        supplierName: state.supplierName,
        name: state.supplierName
      };

    const hasTarget = Boolean(
      supForLookup.supplierCode || supForLookup.catalogHotelId || supForLookup.facilityId || supForLookup.hotelId || String(supForLookup.supplierName || supForLookup.name || '').trim()
    );
    if (!hasTarget) {
      state.roomOptions = [];
      state.roomOptionsLoading = false;
      state.roomOptionsError = false;
      renderHotelRoomLines();
      return;
    }

    const switchSeq = supplierSwitchSeq;
    const mySeq = ++roomLoadSeq;
    state.roomOptionsError = false;
    const syncResolved = resolveHotelRoomTypeOptions(supForLookup, getCatalogHotels());
    const syncOpts = Array.isArray(syncResolved?.options) ? syncResolved.options : [];
    state.roomOptions = syncOpts;

    const applyResolvedOptions = (options, hasErr = false) => {
      state.roomOptions = options;
      state.roomOptionsError = Boolean(hasErr && options.length === 0);
      if (clearStale) {
        for (const ln of state.roomLines) {
          if (ln.roomName) {
            const fold = ln.roomName.trim().toLowerCase();
            if (!options.some((opt) => opt.trim().toLowerCase() === fold)) ln.roomName = '';
          }
          if (options.length > 0) ln.isManualRoom = false;
        }
        state.roomName = state.roomLines[0]?.roomName || '';
      } else if (options.length > 0) {
        for (const ln of state.roomLines) {
          if (!ln.roomName) ln.isManualRoom = false;
        }
      }
      renderHotelRoomLines();
    };

    if (typeof ctx.getHotelRoomTypes === 'function') {
      if (syncOpts.length > 0 && !forceRefresh) {
        applyResolvedOptions(syncOpts, false);
      } else {
        state.roomOptionsLoading = true;
        renderHotelRoomLines();
      }
      try {
        const asyncRes = await ctx.getHotelRoomTypes(supForLookup, { forceRefresh });
        if (destroyed || mySeq !== roomLoadSeq || switchSeq !== supplierSwitchSeq) return;
        state.roomOptionsLoading = false;
        const asyncOpts = Array.isArray(asyncRes?.options) ? asyncRes.options : syncOpts;
        const hasErr = Boolean(asyncRes?.loadError && asyncOpts.length === 0);
        applyResolvedOptions(asyncOpts, hasErr);
      } catch (_) {
        if (destroyed || mySeq !== roomLoadSeq || switchSeq !== supplierSwitchSeq) return;
        state.roomOptionsLoading = false;
        applyResolvedOptions(syncOpts, syncOpts.length === 0);
      }
      return;
    }

    state.roomOptionsLoading = false;
    applyResolvedOptions(syncOpts, false);
  }

  function enrichQuickHotelNetLookup(norm, rawRes) {
    if (!norm || !Array.isArray(norm.rooms) || norm.rooms.length === 0) return norm;
    const rawList = Array.isArray(rawRes?.rooms)
      ? rawRes.rooms
      : (Array.isArray(rawRes?.roomOptions) ? rawRes.roomOptions : (Array.isArray(rawRes?.items) ? rawRes.items : []));
    const byId = new Map();
    const byFoldName = new Map();
    for (const raw of rawList) {
      if (!raw || typeof raw !== 'object') continue;
      const rName = String(raw.roomName || raw.name || raw.title || '').trim();
      const rId = String(raw.roomId || raw.roomKey || raw.productId || raw.rateLineId || rName).trim();
      if (rId && !byId.has(rId)) byId.set(rId, raw);
      const folded = foldQuickVi(rName);
      if (folded && !byFoldName.has(folded)) byFoldName.set(folded, raw);
    }
    for (const rm of norm.rooms) {
      const rawRm = byId.get(rm.roomId) || byFoldName.get(foldQuickVi(rm.roomName)) || null;
      const rawBd = Array.isArray(rawRm?.nightlyBreakdown)
        ? rawRm.nightlyBreakdown
        : (Array.isArray(rawRm?.nightsBreakdown) ? rawRm.nightsBreakdown : (Array.isArray(rawRm?.breakdown) ? rawRm.breakdown : []));
      const progNames = new Set();
      if (Array.isArray(rm.nightlyBreakdown)) {
        rm.nightlyBreakdown = rm.nightlyBreakdown.map((ng, idx) => {
          const rawNg = rawBd[idx] || rawBd.find((x) => String(x?.date || x?.nightDate || '').trim() === ng.date) || null;
          const pName = String(rawNg?.programName || rawNg?.program || ng.programName || '').trim();
          if (pName) progNames.add(pName);
          return {
            ...ng,
            programName: pName
          };
        });
      }
      rm.isMultiProgramBlended = typeof rawRm?.isMultiProgramBlended === 'boolean'
        ? rawRm.isMultiProgramBlended
        : progNames.size >= 2;
    }
    return norm;
  }

  async function loadQuickHotelNetPricing({ rerender = true } = {}) {
    if (!isQuickHotelMode()) {
      state.hotelNetLookup = null;
      state.hotelNetLookupLoading = false;
      return null;
    }
    const supCode = String(state.supplierCode || '').trim().toUpperCase();
    const nights = diffCalendarNights(state.checkIn, state.checkOut);
    if (!supCode || !state.checkIn || !state.checkOut || nights <= 0 || typeof ctx?.client?.lookupOrderHotelPricingNet !== 'function') {
      state.hotelNetLookup = null;
      state.hotelNetLookupLoading = false;
      return null;
    }
    const seq = ++hotelNetLookupSeq;
    state.hotelNetLookupLoading = true;
    try {
      const res = await ctx.client.lookupOrderHotelPricingNet({
        supplierCode: supCode,
        facilityId: state.supplierFacilityId || undefined,
        checkIn: state.checkIn,
        checkOut: state.checkOut,
        roomsCount: Math.max(1, sumHotelRooms(state.roomLines)),
        adults: state.adults,
        children: state.children
      });
      if (destroyed || seq !== hotelNetLookupSeq) return null;
      const norm = enrichQuickHotelNetLookup(
        normalizeOrderHotelPricingResponse(res, { nights }),
        res
      );
      state.hotelNetLookup = norm;
      state.hotelNetLookupLoading = false;
      for (const ln of state.roomLines) {
        if (!ln.roomName) continue;
        const matched = norm.rooms.find((r) => foldQuickVi(r.roomName) === foldQuickVi(ln.roomName));
        if (!matched) continue;
        const rmScope = lineSellKey(ln);
        if (!isPersonaReadOnly && ln.sellSource !== 'manual' && ln.sellSource !== 'quote' && matched.totalCtvVnd !== null) {
          ln.stayTotalCtvPerRoom = matched.totalCtvVnd;
          ln.unitSell = matched.unitCtvPerNight;
          ln.programTitle = matched.programTitle;
          ln.isMultiProgramBlended = Boolean(matched.isMultiProgramBlended);
          ln.nightlyBreakdown = matched.nightlyBreakdown;
        }
        reconcileLineNetWithMaster(ln, matched.unitNetPerNight, rmScope, { isOrderLocked: isPersonaReadOnly });
        if (!isPersonaReadOnly && !ln.netManualOverride) {
          ln.stayTotalNetPerRoom = matched.totalNetVnd;
          ln.unitNet = matched.unitNetPerNight;
        }
      }
      if (rerender) {
        renderHotelRoomLines();
        syncFinancialUi();
      }
      return norm;
    } catch (_) {
      if (destroyed || seq !== hotelNetLookupSeq) return null;
      state.hotelNetLookupLoading = false;
      return null;
    }
  }

  // ---------------------------------------------------------------------------
  // 5. Catalog-Only Supplier Picker ([6.1]: NO "+ Tạo NCC", NO temporary supplier creation)
  // ---------------------------------------------------------------------------
  function isServiceDirtyForSwitch() {
    const hasRoomFilled = state.roomLines.length > 1
      || state.roomLines.some((ln) => Boolean(ln.roomName.trim() || (ln.bedType && ln.bedType !== 'Double') || ln.hasExtraBed));
    const hasEmailFilled = Boolean(emailInput.value.trim() || supplierCcInput.value.trim());
    return hasRoomFilled || hasEmailFilled || state.selectedVouchers.length > 0;
  }

  function clearRoomsAndEmailsOnSupplierChange() {
    supplierSwitchSeq += 1;
    state._supplierSwitchSeq = supplierSwitchSeq;
    roomLoadSeq += 1;
    productLoadSeq += 1;
    voucherLoadSeq += 1;
    ticketLookupSeq += 1;
    hotelNetLookupSeq += 1;
    priceSeq.invalidate();
    state.receivableLocked = false;
    state.receivableBase = 0;
    state.bedSplitNotice = '';
    state.roomLines = [makeRoomLine({ nights: currentStayNights() }, currentStayNights())];
    state.roomName = '';
    state.roomsCount = 1;
    state.roomOptions = [];
    state.roomOptionsLoading = false;
    state.roomOptionsError = false;
    if (roomsCountInputRef) roomsCountInputRef.value = '1';
    state.verifiedSupplierEmail = '';
    state.verifiedSupplierCc = [];
    state.bookingEmail = '';
    state.supplierCcText = '';
    emailInput.value = '';
    supplierCcInput.value = '';
    state.availableVouchers = [];
    state.selectedVouchers = [];
    draftVoucherCodeSet.clear();
    state.voucherPanelOpen = false;
    voucherPanel.hidden = true;
    state.catalogProducts = [];
    state.ticketAttractionId = '';
    state.ticketAttractionName = '';
    state.selectedTicketId = '';
    state.selectedTicketName = '';
    state.ticketScopeKey = '';
    state.ticketSearchQuery = '';
    state.ticketLines = [];
    state.ticketLookup = null;
    state.ticketLookupLoading = false;
    state.ticketDropdownOpen = false;
    state.hotelNetLookup = null;
    state.hotelNetLookupLoading = false;
    renderAttachedVouchersBar();
    renderCatalogProductsSuggestions();
    syncInlineActionsBar();
  }

  function syncSupplierClearBtn() {
    const isLocked = Boolean(isPersonaReadOnly || state.isOrderLocked === true || supInput.disabled || supInput.readOnly);
    const hasValue = Boolean(
      String(supInput.value || '').trim()
      || state.selectedSupplier
      || String(state.supplierId || '').trim()
      || String(state.supplierCode || '').trim()
      || String(state.supplierFacilityId || '').trim()
      || String(state.supplierName || '').trim()
    );
    const show = !isLocked && hasValue;
    supClearBtn.hidden = !show;
    supClearBtn.disabled = !show;
    supClearBtn.style.display = show ? 'inline-flex' : 'none';
  }

  function clearSelectedSupplier({ focusAndOpen = true } = {}) {
    if (isPersonaReadOnly || state.isOrderLocked === true || supInput.disabled || supInput.readOnly) return;
    if (supBlurTimer) {
      clearTimeout(supBlurTimer);
      supBlurTimer = null;
    }
    clearRoomsAndEmailsOnSupplierChange();
    state.selectedSupplier = null;
    state.supplierId = '';
    state.supplierCode = '';
    state.supplierFacilityId = '';
    state.supplierName = '';
    state.supplierCodeRef = '';
    codInput.value = '';
    supInput.value = '';
    state.nonHotelSell = 0;
    state.nonHotelSellInvalid = false;
    nonHotelSellInput.value = '';
    nonHotelSellError.hidden = true;
    nonHotelSellError.textContent = '';
    state.nonHotelNet = null;
    state.nonHotelNetInvalid = false;
    nonHotelNetInput.value = '';
    nonHotelNetError.hidden = true;
    nonHotelNetError.textContent = '';
    nonHotelDescInput.value = '';
    updateSupplierMetaLine();
    updateEmailHint();
    renderHotelRoomLines();
    renderQuickTicketSection();
    syncFinancialUi();
    syncActionUi();
    syncSupplierClearBtn();
    resetSubmissionKey();
    if (focusAndOpen) {
      supInput.focus();
      renderSupplierDropdown();
      ensureSuppliersLoaded().then(() => {
        if (!destroyed && !supDropdown.hidden) renderSupplierDropdown();
      });
    }
  }

  function updateSupplierMetaLine() {
    supMetaLine.innerHTML = '';
    if (state.selectedSupplier && state.supplierCode) {
      const emailInfo = resolveVerifiedSupplierEmailsV58(state.selectedSupplier);
      if (emailInfo.verified) {
        const badge = mkEl('span', 'ops-v58-verified-meta');
        badge.setAttribute('data-supplier-verified-badge', 'true');
        const badgeText = emailInfo.statusLabel === 'Chốt theo Sales' ? 'Chốt theo Sales' : 'NCC đã xác minh';
        badge.append(makeVerifiedCheckSvg(doc), doc.createTextNode(badgeText));
        supMetaLine.appendChild(badge);
        supMetaLine.style.color = '#0F5E4D';
      } else {
        const loc = state.selectedSupplier.region || state.selectedSupplier.location || state.selectedSupplier.province || '';
        supMetaLine.textContent = [state.supplierCode, loc, emailInfo.statusLabel].filter(Boolean).join(' \u00b7 ');
        supMetaLine.style.color = '#92400E';
      }
    } else if (supInput.value.trim() && isCatalogSupplierRequired(state.serviceType)) {
      supMetaLine.textContent = 'Chưa chọn NCC từ danh mục (vui lòng chọn trong danh sách gợi ý).';
      supMetaLine.style.color = '#B45309';
    } else {
      supMetaLine.textContent = '';
    }
  }

  function selectCatalogSupplier(sup) {
    // v6.11.58 ITEM 5: IMMEDIATELY clear old supplier's rooms, vouchers, To & CC and fill new supplier's verified To & CC (0 stale email carryover!)
    clearRoomsAndEmailsOnSupplierChange();
    state.selectedSupplier = sup;
    state.supplierId = String(sup.supplierId || sup.id || sup.supplierCode || sup.code || '').trim();
    state.supplierCode = String(sup.supplierCode || sup.code || '').trim().toUpperCase();
    state.supplierFacilityId = String(sup.catalogHotelId || sup.facilityId || sup.hotelId || '');
    state.supplierName = String(sup.name || sup.supplierName || '');
    supInput.value = state.supplierName;
    supDropdown.hidden = true;

    const emailInfo = resolveVerifiedSupplierEmailsV58(sup);
    if (emailInfo.verified) {
      state.verifiedSupplierEmail = emailInfo.to;
      state.verifiedSupplierEmailStatusLabel = emailInfo.statusLabel || 'Đã xác minh';
      state.bookingEmail = emailInfo.to;
      const ccText = normalizeSupplierCcSemicolonT30(emailInfo.ccList, emailInfo.to);
      state.verifiedSupplierCc = parseQuickSupplierCc(ccText, emailInfo.to);
      state.supplierCcText = state.verifiedSupplierCc.join('; ');
    } else {
      state.verifiedSupplierEmail = '';
      state.verifiedSupplierEmailStatusLabel = '';
      state.bookingEmail = '';
      state.verifiedSupplierCc = [];
      state.supplierCcText = '';
    }
    emailInput.value = state.bookingEmail;
    supplierCcInput.value = state.supplierCcText;
    updateSupplierMetaLine();
    syncSupplierClearBtn();
    updateEmailHint();
    loadHotelRoomTypes(sup, { clearStale: true });
    loadQuickHotelNetPricing();
    if (isQuickTicketMode()) loadQuickTicketPricing();
    loadSupplierCatalogProducts(sup);
    loadSupplierVouchers(state.supplierCode);
    resetSubmissionKey();
    schedulePriceLookup();
  }

  function renderSupplierDropdown() {
    const rawQ = supInput.value.trim();
    const isExactSelectedName = Boolean(
      state.selectedSupplier
      && rawQ
      && foldQuickVi(rawQ) === foldQuickVi(state.selectedSupplier.name || state.selectedSupplier.supplierName || '')
    );
    const q = isExactSelectedName ? '' : rawQ;
    const svcFilter = isQuickHotelMode() ? 'hotel' : '';
    const selectableSuppliers = filterOrderCreateSuppliersList(suppliersCache);
    const matches = searchSuppliersFuzzy(selectableSuppliers, q, { serviceType: svcFilter, limit: 20 });
    supDropdown.innerHTML = '';
    if (!matches.length) {
      const empty = mkEl('div', 'ops-combo-item');
      empty.textContent = q
        ? `Không tìm thấy "${q}" trong Danh mục NCC. Liên hệ Phòng Sản phẩm nếu thiếu NCC.`
        : 'Nhập tên cơ sở, địa phương hoặc mã NCC để tìm trong danh mục...';
      supDropdown.appendChild(empty);
    } else {
      for (const s of matches) {
        const btn = mkEl('button', 'ops-combo-item');
        btn.type = 'button';
        btn.setAttribute('data-supplier-option', String(s.supplierCode || s.code || ''));
        const loc = s.region || s.location || s.province || '';
        const code = s.supplierCode || s.code || '';
        const emailInfo = resolveVerifiedSupplierEmailsV58(s);
        btn.append(
          mkEl('span', 'ops-combo-title', s.name || s.supplierName || code),
          mkEl('span', 'ops-combo-meta', [loc, code, emailInfo.statusLabel].filter(Boolean).join(' · '))
        );
        btn.addEventListener('mousedown', (ev) => {
          ev.preventDefault();
          selectCatalogSupplier(s);
        });
        supDropdown.appendChild(btn);
      }
    }
    // [6.1] Strictly NO "+ Tạo NCC" or "+ Lưu tạm" button here!
    supDropdown.hidden = false;
  }

  supClearBtn.addEventListener('mousedown', (ev) => {
    ev.preventDefault();
  });
  supClearBtn.addEventListener('click', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    clearSelectedSupplier({ focusAndOpen: true });
  });

  supInput.addEventListener('focus', () => {
    if (supBlurTimer) {
      clearTimeout(supBlurTimer);
      supBlurTimer = null;
    }
    ensureSuppliersLoaded().then(() => {
      if (!destroyed && !supDropdown.hidden) renderSupplierDropdown();
    });
    renderSupplierDropdown();
  });
  supInput.addEventListener('input', () => {
    const val = supInput.value.trim();
    if (state.selectedSupplier && foldQuickVi(val) !== foldQuickVi(state.selectedSupplier.name || state.selectedSupplier.supplierName || '')) {
      clearRoomsAndEmailsOnSupplierChange();
      state.selectedSupplier = null;
      state.supplierId = '';
      state.supplierCode = '';
      state.supplierFacilityId = '';
      state.supplierName = val;
      state.roomOptions = [];
      updateEmailHint();
      renderHotelRoomLines();
      schedulePriceLookup();
    } else if (!val) {
      if (state.selectedSupplier || state.supplierCode) clearRoomsAndEmailsOnSupplierChange();
      state.selectedSupplier = null;
      state.supplierId = '';
      state.supplierCode = '';
      state.supplierFacilityId = '';
      state.supplierName = '';
      state.roomOptions = [];
      updateEmailHint();
      renderHotelRoomLines();
      schedulePriceLookup();
    } else {
      state.supplierName = val;
    }
    updateSupplierMetaLine();
    syncSupplierClearBtn();
    renderSupplierDropdown();
    resetSubmissionKey();
  });
  supInput.addEventListener('blur', () => {
    if (supBlurTimer) clearTimeout(supBlurTimer);
    supBlurTimer = setTimeout(() => {
      supBlurTimer = null;
      supDropdown.hidden = true;
    }, 150);
  });

  // ---------------------------------------------------------------------------
  // 6. Email NCC Card (Directly visible To & CC, NOT collapsed!) + Ghi chú nội bộ Card
  // ---------------------------------------------------------------------------
  const emailNccCard = mkEl('div', 'ops-qv10-card');
  emailNccCard.setAttribute('data-qv10-card', 'email-supplier');
  emailNccCard.setAttribute('data-qv9-card', 'email-supplier');

  const emailNccHead = mkEl('div', 'ops-qv10-card-head');
  const emailNccTitleGroup = mkEl('div', 'ops-email-title-group');
  const emailNccTitle = mkEl('h2', 'ops-qv10-card-title', isCompactMobileOrderViewport(doc) ? 'Email nhà cung cấp' : 'Email NCC');
  emailNccTitle.setAttribute('data-email-card-title', 'true');
  const emailStatusTag = mkEl('span', 'ops-email-status-pill');
  emailStatusTag.setAttribute('data-email-status-tag', 'true');
  emailNccTitleGroup.append(emailNccTitle, emailStatusTag);

  const urgentLabel = mkEl('label', 'ops-qv9-urgent-pill');
  const urgentCheckbox = doc.createElement('input');
  urgentCheckbox.type = 'checkbox';
  urgentCheckbox.setAttribute('data-field', 'urgent');
  urgentCheckbox.checked = state.urgent === true;
  urgentCheckbox.disabled = isPersonaReadOnly;
  urgentCheckbox.addEventListener('change', () => {
    state.urgent = urgentCheckbox.checked;
    resetSubmissionKey();
  });
  urgentLabel.append(urgentCheckbox, doc.createTextNode('Gấp'));
  emailNccHead.append(emailNccTitleGroup, urgentLabel);

  const emailToCcGrid = mkEl('div', 'ops-v58-email-grid');
  emailToCcGrid.setAttribute('data-email-tocc-visible', 'true');

  const emailToCol = mkEl('div', 'ops-field');
  emailToCol.setAttribute('data-email-row', 'to');
  const emailLabelRow = mkEl('div', 'ops-room-label-row');
  const emailLabel = mkEl('label', 'ops-label');
  const emailLabelText = mkEl('span', '', isCompactMobileOrderViewport(doc) ? 'To (Người nhận)' : 'To');
  emailLabelText.setAttribute('data-email-to-label', 'true');
  emailLabel.append(emailLabelText);
  emailLabelRow.append(emailLabel);

  const emailInput = doc.createElement('input');
  emailInput.type = 'email';
  emailInput.className = 'ops-input';
  emailInput.setAttribute('data-field', 'bookingEmail');
  emailInput.placeholder = 'booking@hotel.com';
  emailInput.value = state.bookingEmail;
  emailInput.disabled = isPersonaReadOnly;
  emailInput.addEventListener('input', () => {
    state.bookingEmail = emailInput.value.trim();
    updateEmailHint();
    resetSubmissionKey();
  });
  emailToCol.append(emailLabelRow, emailInput);

  const emailCcCol = mkEl('div', 'ops-field');
  emailCcCol.setAttribute('data-email-row', 'cc');
  const supplierCcLabel = makeRequiredLabel(doc, 'CC', false);
  supplierCcLabel.setAttribute('data-email-cc-label', 'true');
  const supplierCcInputWrap = mkEl('div');
  supplierCcInputWrap.style.minWidth = '0';
  supplierCcInputWrap.style.width = '100%';
  const supplierCcInput = doc.createElement('input');
  supplierCcInput.type = 'text';
  supplierCcInput.className = 'ops-input';
  supplierCcInput.setAttribute('data-field', 'supplierCc');
  supplierCcInput.placeholder = 'sales@hotel.com';
  supplierCcInput.value = normalizeSupplierCcSemicolonT30(state.supplierCcText, state.bookingEmail || state.verifiedSupplierEmail) || state.supplierCcText;
  supplierCcInput.disabled = isPersonaReadOnly;
  const supplierCcWrapList = mkEl('div', 'ops-email-cc-chips');
  supplierCcWrapList.setAttribute('data-email-cc-wrap-list', 'true');
  renderEmailCcWrapChips(doc, supplierCcWrapList, supplierCcInput.value, state.bookingEmail);
  supplierCcInput.addEventListener('input', () => {
    state.supplierCcText = supplierCcInput.value;
    renderEmailCcWrapChips(doc, supplierCcWrapList, supplierCcInput.value, emailInput.value);
    resetSubmissionKey();
  });
  supplierCcInput.addEventListener('blur', () => {
    const formatted = parseQuickSupplierCc(supplierCcInput.value, emailInput.value || state.verifiedSupplierEmail).join('; ');
    if (formatted || !supplierCcInput.value.trim()) {
      supplierCcInput.value = formatted;
      state.supplierCcText = formatted;
    }
    renderEmailCcWrapChips(doc, supplierCcWrapList, supplierCcInput.value, emailInput.value);
  });
  supplierCcInputWrap.append(supplierCcInput, supplierCcWrapList);
  emailCcCol.append(supplierCcLabel, supplierCcInputWrap);

  emailToCcGrid.append(emailToCol, emailCcCol);

  const mobileQuickSendEmailBtn = mkEl('button', 'ops-qv10-mobile-send-email-btn', 'Gửi email');
  mobileQuickSendEmailBtn.type = 'button';
  mobileQuickSendEmailBtn.setAttribute('data-action', 'mobile-quick-send-email');
  mobileQuickSendEmailBtn.disabled = isPersonaReadOnly;
  mobileQuickSendEmailBtn.addEventListener('click', () => {
    if (isPersonaReadOnly) return;
    submitOrder({ openEmailAfter: true });
  });

  const emailField = mkEl('div', 'ops-field');
  const noteLabel = makeRequiredLabel(doc, 'Ghi chú cho nhà cung cấp', false);
  noteLabel.style.marginTop = '8px';
  const noteTextarea = doc.createElement('textarea');
  noteTextarea.className = 'ops-textarea ops-note-box';
  noteTextarea.setAttribute('data-field', 'supplierNote');
  noteTextarea.rows = 3;
  noteTextarea.placeholder = 'Nhập ghi chú cho NCC...';
  noteTextarea.value = state.supplierNote;
  noteTextarea.disabled = isPersonaReadOnly;
  noteTextarea.addEventListener('input', () => {
    state.supplierNote = noteTextarea.value;
    resetSubmissionKey();
  });

  // Voucher NCC preview line — strictly inside Email nhà cung cấp scope ([6.2])
  const voucherEmailPreviewBox = mkEl('div', 'ops-qv10-voucher-banner');
  voucherEmailPreviewBox.setAttribute('data-supplier-voucher-email-preview', 'true');
  voucherEmailPreviewBox.style.marginTop = '8px';
  voucherEmailPreviewBox.hidden = true;

  function syncSupplierVoucherEmailPreview() {
    const line = buildSupplierVoucherEmailPreview(state.selectedVouchers);
    voucherEmailPreviewBox.textContent = line;
    voucherEmailPreviewBox.hidden = !line;
  }

  const emailFootRow = mkEl('div');
  emailFootRow.style.display = 'flex';
  emailFootRow.style.alignItems = 'center';
  emailFootRow.style.justifyContent = 'space-between';
  emailFootRow.style.flexWrap = 'wrap';
  emailFootRow.style.gap = '8px';
  emailFootRow.style.marginTop = '8px';

  const useLastRecipientBtn = mkEl('button', 'ops-qv10-link-crimson', 'Dùng email lần trước');
  useLastRecipientBtn.type = 'button';
  useLastRecipientBtn.setAttribute('data-quick-action', 'use-last-recipient');
  useLastRecipientBtn.hidden = !state.supplierCode;

  const isPilotEnv = String(ctx?.bootstrap?.config?.activeDataEnv || 'pilot').toLowerCase() !== 'live';
  const quickPilotSimRow = mkEl('div');
  quickPilotSimRow.setAttribute('data-quick-pilot-sim', 'true');
  quickPilotSimRow.style.display = 'flex';
  quickPilotSimRow.style.flexWrap = 'wrap';
  quickPilotSimRow.style.gap = '6px';
  quickPilotSimRow.hidden = !(isPilotEnv && state.supplierCode);

  const quickSimOkBtn = mkEl('button', 'ops-room-mode-btn', 'Mô phỏng gửi thành công');
  quickSimOkBtn.type = 'button';
  quickSimOkBtn.setAttribute('data-quick-action', 'simulate-pilot-success');
  const quickSimErrBtn = mkEl('button', 'ops-room-mode-btn', 'Mô phỏng gửi lỗi');
  quickSimErrBtn.type = 'button';
  quickSimErrBtn.setAttribute('data-quick-action', 'simulate-pilot-error');
  quickPilotSimRow.append(quickSimOkBtn, quickSimErrBtn);

  emailFootRow.append(quickPilotSimRow, useLastRecipientBtn);
  const emailMainCol = mkEl('div', 'ops-v64-email-main-col');
  emailMainCol.setAttribute('data-quick-email-main-col', 'true');
  emailMainCol.append(emailNccHead, emailToCcGrid, mobileQuickSendEmailBtn, voucherEmailPreviewBox, emailFootRow);

  const supplierNoteCol = mkEl('div', 'ops-field ops-v64-supplier-note-col');
  supplierNoteCol.setAttribute('data-quick-supplier-note-col', 'true');
  supplierNoteCol.append(noteLabel, noteTextarea);

  emailField.append(emailMainCol, supplierNoteCol);
  emailNccCard.append(emailField);

  // Ghi chú nội bộ card (matching Desktop mockup right next to Ghi chú cho nhà cung cấp)
  const internalNoteCard = mkEl('div', 'ops-qv10-card ops-v58-internal-note-card');
  internalNoteCard.setAttribute('data-qv10-card', 'internal-note');
  const internalNoteHead = mkEl('div', 'ops-qv10-card-head');
  internalNoteHead.style.marginBottom = '4px';
  const internalNoteTitle = mkEl('h2', 'ops-qv10-card-title', 'Ghi chú nội bộ');
  const toggleInternalNoteBtn = mkEl('button', 'ops-back-link', state.internalNoteOpen ? 'Thu gọn' : '+ Nhập ghi chú');
  toggleInternalNoteBtn.type = 'button';
  toggleInternalNoteBtn.setAttribute('data-action', 'toggle-internal-note');
  internalNoteHead.append(internalNoteTitle, toggleInternalNoteBtn);

  const internalNoteTextarea = doc.createElement('textarea');
  internalNoteTextarea.className = 'ops-textarea';
  internalNoteTextarea.setAttribute('data-field', 'internalNote');
  internalNoteTextarea.rows = 3;
  internalNoteTextarea.placeholder = 'Nhập ghi chú nội bộ...';
  internalNoteTextarea.value = state.internalNote;
  internalNoteTextarea.disabled = isPersonaReadOnly;
  internalNoteTextarea.hidden = !state.internalNoteOpen;
  internalNoteTextarea.addEventListener('input', () => {
    state.internalNote = internalNoteTextarea.value;
    resetSubmissionKey();
  });
  toggleInternalNoteBtn.addEventListener('click', () => {
    state.internalNoteOpen = !state.internalNoteOpen;
    internalNoteTextarea.hidden = !state.internalNoteOpen;
    toggleInternalNoteBtn.textContent = state.internalNoteOpen ? 'Thu gọn' : '+ Nhập ghi chú';
    if (state.internalNoteOpen) internalNoteTextarea.focus();
  });
  internalNoteCard.append(internalNoteHead, internalNoteTextarea);

  function syncQuickEmailActionsVisibility() {
    useLastRecipientBtn.hidden = !state.supplierCode;
    quickPilotSimRow.hidden = !(isPilotEnv && state.supplierCode);
    emailFootRow.hidden = useLastRecipientBtn.hidden && quickPilotSimRow.hidden;
    if (isPersonaReadOnly) {
      quickSimOkBtn.disabled = true;
      quickSimErrBtn.disabled = true;
    }
  }

  useLastRecipientBtn.addEventListener('click', async () => {
    if (!state.supplierCode || typeof ctx?.client?.getLastSenderRecipient !== 'function') return;
    const reqSwitchSeq = supplierSwitchSeq;
    const reqSupCode = String(state.supplierCode || '').trim().toUpperCase();
    useLastRecipientBtn.disabled = true;
    try {
      const res = await ctx.client.getLastSenderRecipient(reqSupCode);
      if (destroyed || reqSwitchSeq !== supplierSwitchSeq || String(state.supplierCode || '').trim().toUpperCase() !== reqSupCode) return;
      if (!res?.found || !res?.recipient?.to) {
        ctx.onToast?.(`Chưa có lịch sử gửi thành công trước đó cho ${reqSupCode}.`, 'warn');
        return;
      }
      state.bookingEmail = res.recipient.to;
      emailInput.value = res.recipient.to;
      state.supplierCcText = parseQuickSupplierCc(res.recipient.supplierCc, res.recipient.to).join('; ');
      supplierCcInput.value = state.supplierCcText;
      updateEmailHint();
      resetSubmissionKey();
      ctx.onToast?.('Đã điền email & CC phía NCC từ lần gửi gần nhất.', 'success');
    } catch (err) {
      if (!destroyed && reqSwitchSeq === supplierSwitchSeq) ctx.onToast?.(err?.message || 'Không thể tải email lần trước.', 'error');
    } finally {
      if (!destroyed) useLastRecipientBtn.disabled = false;
    }
  });

  async function runQuickPilotSim(outcome) {
    if (isPersonaReadOnly || !state.supplierCode || typeof ctx?.client?.simulatePilotEmailSend !== 'function') return;
    const to = emailInput.value.trim().toLowerCase();
    if (outcome === 'success' && (!to || !to.includes('@'))) {
      ctx.onToast?.('Vui lòng nhập email người nhận hợp lệ để mô phỏng.', 'warn');
      emailInput.focus();
      return;
    }
    const supplierCc = parseQuickSupplierCc(supplierCcInput.value, to);
    quickSimOkBtn.disabled = true;
    quickSimErrBtn.disabled = true;
    try {
      const res = await ctx.client.simulatePilotEmailSend({
        supplierCode: state.supplierCode,
        to,
        supplierCc,
        cc: [...MANDATORY_COMPANY_CC, ...supplierCc],
        outcome
      });
      if (!destroyed) ctx.onToast?.(res?.message || (outcome === 'success' ? 'Mô phỏng gửi thành công (Pilot).' : 'Mô phỏng gửi lỗi (Pilot).'), outcome === 'success' ? 'success' : 'warn');
    } catch (err) {
      if (!destroyed) ctx.onToast?.(err?.message || 'Không thể chạy mô phỏng Pilot.', 'error');
    } finally {
      if (!destroyed && !isPersonaReadOnly) {
        quickSimOkBtn.disabled = false;
        quickSimErrBtn.disabled = false;
      }
    }
  }
  quickSimOkBtn.addEventListener('click', () => runQuickPilotSim('success'));
  quickSimErrBtn.addEventListener('click', () => runQuickPilotSim('error'));

  function updateEmailHint() {
    syncQuickEmailActionsVisibility();
    renderEmailCcWrapChips(doc, supplierCcWrapList, state.supplierCcText, state.bookingEmail);
    if (state.verifiedSupplierEmail && state.bookingEmail.toLowerCase() === state.verifiedSupplierEmail.toLowerCase()) {
      const ccNote = state.verifiedSupplierCc.length ? ` (+${state.verifiedSupplierCc.length} CC)` : '';
      const verifiedStatusLbl = state.verifiedSupplierEmailStatusLabel || 'Đã xác minh';
      emailStatusTag.textContent = `${verifiedStatusLbl}${ccNote}`;
      emailStatusTag.classList.add('is-verified');
      emailStatusTag.classList.remove('is-manual');
      emailStatusTag.hidden = false;
    } else if (state.bookingEmail) {
      emailStatusTag.textContent = 'Nhập tay cho đơn này';
      emailStatusTag.classList.remove('is-verified');
      emailStatusTag.classList.add('is-manual');
      emailStatusTag.hidden = false;
    } else if (state.supplierCode) {
      emailStatusTag.textContent = 'Chưa có email xác minh';
      emailStatusTag.classList.remove('is-verified', 'is-manual');
      emailStatusTag.hidden = false;
    } else {
      emailStatusTag.textContent = '';
      emailStatusTag.classList.remove('is-verified', 'is-manual');
      emailStatusTag.hidden = true;
    }
  }
  updateEmailHint();

  // ---------------------------------------------------------------------------
  // 6B. Inline Multi-Service Stack (+ Thêm dịch vụ — v6.11.58 ITEM 1)
  // ---------------------------------------------------------------------------
  const extraServicesHost = mkEl('div', 'ops-v58-services-list');
  extraServicesHost.setAttribute('data-quick-extra-services', 'true');
  const extraDrpInstances = [];

  function destroyExtraServicePickers() {
    while (extraDrpInstances.length) {
      const inst = extraDrpInstances.pop();
      try { inst?.destroy?.(); } catch (_) { /* ignore */ }
    }
  }

  function makeExtraServiceState() {
    const stayN = currentStayNights();
    return {
      id: `esvc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      serviceType: 'hotel',
      supplierId: '',
      supplierCode: '',
      supplierFacilityId: '',
      supplierName: '',
      supplierCodeRef: '',
      selectedSupplier: null,
      checkIn: state.checkIn || todayIsoPlus(3),
      checkOut: state.checkOut || todayIsoPlus(5),
      roomLines: [makeRoomLine({ nights: stayN }, stayN)],
      roomOptions: [],
      roomsCount: 1,
      roomName: '',
      nonHotelSell: 0,
      nonHotelSellInvalid: false,
      nonHotelNet: null,
      nonHotelNetInvalid: false,
      surcharges: [],
      verifiedSupplierEmail: '',
      verifiedSupplierCc: [],
      bookingEmail: '',
      supplierCcText: '',
      supplierNote: ''
    };
  }

  function syncMultiServiceAttr() {
    wrap.setAttribute('data-multi-service', state.extraServices.length > 0 ? 'true' : 'false');
  }

  function renderExtraServicesList() {
    destroyExtraServicePickers();
    extraServicesHost.innerHTML = '';
    syncMultiServiceAttr();

    state.extraServices.forEach((svc, eIdx) => {
      const displayIdx = eIdx + 2;
      const numPrefix = `${String(displayIdx).padStart(2, '0')} / `;
      const isSingleSvc = svc.serviceType !== 'hotel' && ['flight', 'ticket', 'restaurant', 'voucher', 'ticket_series'].includes(svc.serviceType);
      const getSvcNights = () => (isSingleSvc ? 1 : Math.max(1, diffCalendarNights(svc.checkIn, svc.checkOut) || 1));

      const sCard = mkEl('div', 'ops-qv10-card');
      sCard.setAttribute('data-qv10-card', 'service');
      sCard.setAttribute('data-quick-service-index', String(displayIdx - 1));
      sCard.setAttribute('data-service-type', svc.serviceType);

      const sHead = mkEl('div', 'ops-qv10-card-head');
      const sTitleWrap = mkEl('div', 'ops-qv10-card-title-wrap');
      const svcMeta = QUICK_SERVICE_TYPES.find((st) => st.value === svc.serviceType) || QUICK_SERVICE_TYPES[0];
      const sTitle = mkEl('h2', 'ops-qv10-card-title');
      sTitle.append(mkEl('span', 'ops-v58-svc-num', numPrefix), mkEl('span', '', svcMeta.label));
      const sNightsBadge = mkEl('span', 'ops-qv10-nights-badge', `${getSvcNights()} đêm`);
      sNightsBadge.setAttribute('data-quick-nights-badge', 'true');
      sNightsBadge.hidden = isSingleSvc;
      const sPaxEl = mkEl('span', 'ops-v58-svc-pax', formatServicePaxSummary());
      sPaxEl.setAttribute('data-service-pax-summary', 'true');
      sTitleWrap.append(sTitle, sNightsBadge, sPaxEl);

      const sHeadActs = mkEl('div', 'ops-v58-svc-head-actions');
      const sRemoveBtn = mkEl('button', 'ops-v58-svc-remove-btn', '\u00d7');
      sRemoveBtn.type = 'button';
      sRemoveBtn.setAttribute('data-action', 'remove-service');
      sRemoveBtn.setAttribute('aria-label', `Xóa dịch vụ ${displayIdx}`);
      sRemoveBtn.disabled = isPersonaReadOnly;
      sRemoveBtn.addEventListener('click', () => {
        state.extraServices.splice(eIdx, 1);
        renderExtraServicesList();
        syncFinancialUi();
        syncActionUi();
        resetSubmissionKey();
      });
      sHeadActs.appendChild(sRemoveBtn);
      sHead.append(sTitleWrap, sHeadActs);

      // Meta row: Loại dịch vụ * | Nhà cung cấp * | Nhận phòng -> Trả phòng * | CODE
      const sMetaGrid = mkEl('div', 'ops-v58-svc-meta');
      const sTypeCodeRow = mkEl('div', 'ops-qv10-type-code-row');
      sTypeCodeRow.setAttribute('data-service-type-code-row', 'true');

      const sTypeField = mkEl('div', 'ops-field ops-qv10-type-field');
      const sTypeSel = doc.createElement('select');
      sTypeSel.className = 'ops-select';
      sTypeSel.setAttribute('data-field', 'serviceType');
      sTypeSel.disabled = isPersonaReadOnly;
      for (const st of QUICK_SERVICE_TYPES) {
        const o = doc.createElement('option');
        o.value = st.value;
        o.textContent = st.label;
        sTypeSel.appendChild(o);
      }
      sTypeSel.value = svc.serviceType;
      sTypeSel.addEventListener('change', () => {
        svc.serviceType = String(sTypeSel.value || 'hotel').trim().toLowerCase();
        renderExtraServicesList();
        syncFinancialUi();
        resetSubmissionKey();
      });
      sTypeField.append(makeRequiredLabel(doc, 'Loại dịch vụ', true), sTypeSel);

      const sCodField = mkEl('div', 'ops-field ops-qv10-code-field');
      const sCodInp = doc.createElement('input');
      sCodInp.type = 'text';
      sCodInp.className = 'ops-input';
      sCodInp.setAttribute('data-field', 'supplierCodeRef');
      sCodInp.placeholder = 'Nhập CODE';
      sCodInp.value = svc.supplierCodeRef;
      sCodInp.disabled = isPersonaReadOnly;
      sCodInp.addEventListener('input', () => {
        svc.supplierCodeRef = sCodInp.value.trim().toUpperCase();
        resetSubmissionKey();
      });
      sCodField.append(makeRequiredLabel(doc, 'CODE', false), sCodInp);
      sTypeCodeRow.append(sTypeField, sCodField);

      // Supplier field with clear × & verified badge
      const sSupRow = mkEl('div', 'ops-qv10-supplier-row');
      sSupRow.setAttribute('data-supplier-full-row', 'true');
      const sSupField = mkEl('div', 'ops-field ops-combo-wrap ops-v58-sup-field');
      const sSupWrap = mkEl('div', 'ops-sup-input-wrap');
      const sSupInp = doc.createElement('input');
      sSupInp.type = 'text';
      sSupInp.className = 'ops-input';
      sSupInp.setAttribute('data-field', 'supplierName');
      sSupInp.autocomplete = 'off';
      sSupInp.placeholder = 'Tìm tên, địa phương hoặc mã NCC...';
      sSupInp.value = svc.supplierName;
      sSupInp.disabled = isPersonaReadOnly;

      const sSupClear = doc.createElement('button');
      sSupClear.type = 'button';
      sSupClear.className = 'ops-sup-clear-btn';
      sSupClear.setAttribute('data-action', 'clear-supplier');
      sSupClear.setAttribute('aria-label', 'Xóa nhà cung cấp đã chọn');
      sSupClear.textContent = '\u00d7';

      const sSupMeta = mkEl('div', 'ops-help');
      const sSupDd = mkEl('div', 'ops-combo-dropdown');
      sSupDd.setAttribute('data-supplier-picker-menu', 'true');
      sSupDd.hidden = true;

      // Directly visible Email NCC (To & CC) inputs for this service card
      const sEmailStrip = mkEl('div', 'ops-v58-svc-email-strip');
      sEmailStrip.setAttribute('data-email-tocc-visible', 'true');
      const sToCol = mkEl('div', 'ops-field');
      sToCol.setAttribute('data-email-row', 'to');
      const sToInp = doc.createElement('input');
      sToInp.type = 'email';
      sToInp.className = 'ops-input';
      sToInp.setAttribute('data-field', 'bookingEmail');
      sToInp.placeholder = 'booking@hotel.com';
      sToInp.value = svc.bookingEmail;
      sToInp.disabled = isPersonaReadOnly;
      sToInp.addEventListener('input', () => {
        svc.bookingEmail = sToInp.value.trim();
        resetSubmissionKey();
      });
      sToCol.append(makeRequiredLabel(doc, isCompactMobileOrderViewport(doc) ? 'To (Người nhận)' : 'To', false), sToInp);

      const sCcCol = mkEl('div', 'ops-field');
      sCcCol.setAttribute('data-email-row', 'cc');
      const sCcInp = doc.createElement('input');
      sCcInp.type = 'text';
      sCcInp.className = 'ops-input';
      sCcInp.setAttribute('data-field', 'supplierCc');
      sCcInp.placeholder = 'sales@hotel.com';
      sCcInp.value = svc.supplierCcText;
      sCcInp.disabled = isPersonaReadOnly;
      const sCcChips = mkEl('div', 'ops-email-cc-chips');
      sCcChips.setAttribute('data-email-cc-wrap-list', 'true');
      renderEmailCcWrapChips(doc, sCcChips, svc.supplierCcText, svc.bookingEmail);
      sCcInp.addEventListener('input', () => {
        svc.supplierCcText = sCcInp.value;
        renderEmailCcWrapChips(doc, sCcChips, svc.supplierCcText, svc.bookingEmail);
        resetSubmissionKey();
      });
      sCcCol.append(makeRequiredLabel(doc, 'CC', false), sCcInp, sCcChips);
      sEmailStrip.append(sToCol, sCcCol);

      const syncExtraSupMeta = () => {
        sSupMeta.innerHTML = '';
        const hasV = Boolean(svc.supplierName || svc.supplierCode || sSupInp.value.trim());
        sSupClear.hidden = isPersonaReadOnly || !hasV;
        sSupClear.style.display = sSupClear.hidden ? 'none' : 'inline-flex';
        if (svc.selectedSupplier && svc.supplierCode) {
          const ei = resolveVerifiedSupplierEmailsV58(svc.selectedSupplier);
          if (ei.verified) {
            const b = mkEl('span', 'ops-v58-verified-meta');
            b.setAttribute('data-supplier-verified-badge', 'true');
            const badgeText = ei.statusLabel === 'Chốt theo Sales' ? 'Chốt theo Sales' : 'NCC đã xác minh';
            b.append(makeVerifiedCheckSvg(doc), doc.createTextNode(badgeText));
            sSupMeta.appendChild(b);
          } else {
            sSupMeta.textContent = [svc.supplierCode, ei.statusLabel].filter(Boolean).join(' \u00b7 ');
            sSupMeta.style.color = '#92400E';
          }
        }
      };

      const clearExtraSupplier = () => {
        svc.selectedSupplier = null;
        svc.supplierId = '';
        svc.supplierCode = '';
        svc.supplierFacilityId = '';
        svc.supplierName = '';
        svc.supplierCodeRef = '';
        svc.verifiedSupplierEmail = '';
        svc.verifiedSupplierCc = [];
        svc.bookingEmail = '';
        svc.supplierCcText = '';
        sSupInp.value = '';
        sCodInp.value = '';
        sToInp.value = '';
        sCcInp.value = '';
        syncExtraSupMeta();
        resetSubmissionKey();
      };

      const selectExtraSupplier = (sup) => {
        clearExtraSupplier();
        svc.selectedSupplier = sup;
        svc.supplierId = String(sup.supplierId || sup.id || sup.supplierCode || sup.code || '').trim();
        svc.supplierCode = String(sup.supplierCode || sup.code || '').trim().toUpperCase();
        svc.supplierFacilityId = String(sup.catalogHotelId || sup.facilityId || sup.hotelId || '');
        svc.supplierName = String(sup.name || sup.supplierName || '');
        sSupInp.value = svc.supplierName;
        sSupDd.hidden = true;
        const ei = resolveVerifiedSupplierEmailsV58(sup);
        if (ei.verified) {
          svc.verifiedSupplierEmail = ei.to;
          svc.bookingEmail = ei.to;
          const ccTxt = normalizeSupplierCcSemicolonT30(ei.ccList, ei.to);
          svc.verifiedSupplierCc = parseQuickSupplierCc(ccTxt, ei.to);
          svc.supplierCcText = svc.verifiedSupplierCc.join('; ');
        }
        sToInp.value = svc.bookingEmail;
        sCcInp.value = svc.supplierCcText;
        syncExtraSupMeta();
        resetSubmissionKey();
      };

      const drawExtraSupDd = () => {
        const rawQ = sSupInp.value.trim();
        const isExactSel = Boolean(
          svc.selectedSupplier
          && rawQ
          && foldQuickVi(rawQ) === foldQuickVi(svc.selectedSupplier.name || svc.selectedSupplier.supplierName || '')
        );
        const q = isExactSel ? '' : rawQ;
        const svcFilter = svc.serviceType === 'hotel' ? 'hotel' : '';
        const matches = searchSuppliersFuzzy(filterOrderCreateSuppliersList(suppliersCache), q, { serviceType: svcFilter, limit: 15 });
        sSupDd.innerHTML = '';
        if (!matches.length) {
          sSupDd.appendChild(mkEl('div', 'ops-combo-item', q ? `Không tìm thấy "${q}" trong Danh mục NCC.` : 'Nhập tên hoặc mã NCC...'));
        } else {
          for (const s of matches) {
            const b = mkEl('button', 'ops-combo-item');
            b.type = 'button';
            b.setAttribute('data-supplier-option', String(s.supplierCode || s.code || ''));
            const ei = resolveVerifiedSupplierEmailsV58(s);
            b.append(
              mkEl('span', 'ops-combo-title', s.name || s.supplierName || s.supplierCode || ''),
              mkEl('span', 'ops-combo-meta', [s.region || s.location || '', s.supplierCode || '', ei.statusLabel].filter(Boolean).join(' \u00b7 '))
            );
            b.addEventListener('mousedown', (ev) => {
              ev.preventDefault();
              selectExtraSupplier(s);
            });
            sSupDd.appendChild(b);
          }
        }
        sSupDd.hidden = false;
      };

      sSupClear.addEventListener('mousedown', (ev) => ev.preventDefault());
      sSupClear.addEventListener('click', (ev) => {
        ev.preventDefault();
        clearExtraSupplier();
        sSupInp.focus();
        drawExtraSupDd();
      });
      sSupInp.addEventListener('focus', () => {
        ensureSuppliersLoaded().then(() => { if (!destroyed && !sSupDd.hidden) drawExtraSupDd(); });
        drawExtraSupDd();
      });
      sSupInp.addEventListener('input', () => {
        const val = sSupInp.value.trim();
        if (svc.selectedSupplier && foldQuickVi(val) !== foldQuickVi(svc.selectedSupplier.name || svc.selectedSupplier.supplierName || '')) {
          clearExtraSupplier();
          sSupInp.value = val;
          svc.supplierName = val;
        } else {
          svc.supplierName = val;
        }
        syncExtraSupMeta();
        drawExtraSupDd();
        resetSubmissionKey();
      });
      sSupInp.addEventListener('blur', () => setTimeout(() => { sSupDd.hidden = true; }, 150));
      syncExtraSupMeta();
      sSupWrap.append(sSupInp, sSupClear);
      sSupField.append(makeRequiredLabel(doc, 'Nhà cung cấp', true), sSupWrap, sSupMeta, sSupDd);
      sSupRow.appendChild(sSupField);

      // Date field
      const sDateRow = mkEl('div', 'ops-qv10-date-row');
      const sDateField = mkEl('div', 'ops-field ops-v58-date-field');
      const sDateLbl = makeRequiredLabel(doc, svc.serviceType === 'hotel' ? 'Nhận phòng \u2192 Trả phòng' : (svc.serviceType === 'flight' ? 'Ngày bay' : 'Ngày sử dụng'), true);
      const sDateHost = mkEl('div');
      sDateField.append(sDateLbl, sDateHost);
      sDateRow.appendChild(sDateField);
      sMetaGrid.append(sTypeCodeRow, sSupRow, sDateRow);

      // Body: hotel room lines OR non-hotel inputs
      const sBody = mkEl('div');
      const sFooter = mkEl('div', 'ops-qv10-inline-actions');
      const sFootLeft = mkEl('div', 'ops-qv10-inline-actions-left');
      const sFootSummary = mkEl('div', 'ops-qv10-desktop-total-inline');
      const sFootMeta = mkEl('span');
      const sFootVal = mkEl('strong');
      sFootSummary.append(sFootMeta, sFootVal);

      const syncExtraSvcSummary = () => {
        const ef = computeExtraServiceFinancial(svc);
        if (svc.serviceType === 'hotel') {
          const tR = sumHotelRooms(svc.roomLines);
          const tRN = sumHotelRoomNights(svc.roomLines, getSvcNights());
          sFootMeta.textContent = svc.roomLines.length > 1
            ? `${tR} phòng \u00b7 ${tRN} đêm phòng`
            : `${tR} phòng \u00d7 ${lineStayNights(svc.roomLines[0], getSvcNights())} đêm`;
          sFootVal.textContent = formatQuickVnd(ef.totalSell);
        } else {
          sFootMeta.textContent = `${svc.roomsCount || 1} đơn vị`;
          sFootVal.textContent = formatQuickVnd(ef.totalSell);
        }
        syncFinancialUi();
      };

      const drawExtraBody = () => {
        sBody.innerHTML = '';
        if (svc.serviceType === 'hotel') {
          const rHead = mkEl('div', 'ops-v58-room-head');
          for (const hs of [
            { text: 'Hạng phòng', req: true, cls: '' },
            { text: 'Số phòng', req: true, cls: 'ops-v58-rh-center' },
            { text: 'Số đêm', req: true, cls: 'ops-v58-rh-center' },
            { text: 'Loại giường', req: false, cls: '' },
            { text: 'Giường phụ', req: false, cls: '' },
            { text: 'Giá bán / đêm', req: false, cls: '' },
            { text: 'NET / đêm', req: false, cls: '' },
            { text: 'Thành tiền', req: false, cls: 'ops-v58-rh-right' },
            { text: '', req: false, cls: '' }
          ]) {
            const c = mkEl('span', hs.cls);
            if (hs.text) {
              c.appendChild(doc.createTextNode(hs.text));
              if (hs.req) {
                const st = doc.createElement('span');
                st.className = 'ops-req-star';
                st.textContent = ' *';
                c.appendChild(st);
              }
            }
            rHead.appendChild(c);
          }
          sBody.appendChild(rHead);

          svc.roomLines.forEach((ln, rIdx) => {
            const box = mkEl('div', 'ops-qv10-room-box is-single-bed-row');
            box.setAttribute('data-quick-room-line', String(rIdx));

            const nameWrap = mkEl('div', 'ops-qv10-room-name-wrap');
            const nameCol = mkEl('div', 'ops-field ops-qv10-room-name-col');
            const nameTop = mkEl('div');
            nameTop.appendChild(makeRequiredLabel(doc, 'Hạng phòng', true));
            const nameInp = doc.createElement('input');
            nameInp.type = 'text';
            nameInp.className = 'ops-input';
            nameInp.setAttribute('data-field', 'roomName');
            nameInp.placeholder = 'Nhập hạng phòng';
            nameInp.value = ln.roomName;
            nameInp.disabled = isPersonaReadOnly;
            nameInp.addEventListener('input', () => {
              ln.roomName = nameInp.value;
              resetSubmissionKey();
            });
            nameCol.append(nameTop, nameInp);
            nameWrap.appendChild(nameCol);

            const bedWrap = mkEl('div');
            bedWrap.setAttribute('data-bed-config-table', 'true');
            const bedHost = mkEl('div');
            bedHost.setAttribute('data-bed-rows-host', 'true');
            const rRow = mkEl('div', 'ops-qv10-bed-single-row');

            const amtCol = mkEl('div', 'ops-v58-room-amount-col');
            amtCol.setAttribute('data-room-line-amount', 'true');
            const updateExtraLineAmt = () => {
              const t = getLineSellTotal(ln, getSvcNights());
              amtCol.textContent = t !== null ? formatQuickVnd(t) : '0đ';
              syncExtraSvcSummary();
            };

            const qCol = mkEl('div', 'ops-field ops-qv10-room-qty-col');
            const qInp = doc.createElement('input');
            qInp.type = 'number';
            qInp.min = '1';
            qInp.step = '1';
            qInp.className = 'ops-input';
            qInp.setAttribute('data-field', 'roomQty');
            qInp.value = String(ln.qty);
            qInp.disabled = isPersonaReadOnly;
            qInp.addEventListener('input', () => {
              const p = parseStrictRoomQty(qInp.value);
              ln.qtyRaw = qInp.value;
              ln.qty = p.value;
              ln.qtyInvalid = !p.ok;
              updateExtraLineAmt();
              syncActionUi();
              resetSubmissionKey();
            });
            qCol.append(makeRequiredLabel(doc, 'Số phòng', true), qInp);

            const nCol = mkEl('div', 'ops-field ops-v58-room-nights-col');
            const nInp = doc.createElement('input');
            nInp.type = 'number';
            nInp.min = '1';
            nInp.step = '1';
            nInp.className = 'ops-input ops-v58-room-nights-input';
            nInp.setAttribute('data-room-line-nights', 'true');
            nInp.setAttribute('data-field', 'roomNights');
            nInp.value = String(lineStayNights(ln, getSvcNights()));
            nInp.disabled = isPersonaReadOnly;
            nInp.addEventListener('input', () => {
              const p = parseStrictRoomNights(nInp.value);
              ln.nightsRaw = nInp.value;
              ln.nightsDirty = true;
              ln.nights = p.ok ? p.value : 0;
              ln.nightsInvalid = !p.ok;
              updateExtraLineAmt();
              syncActionUi();
              resetSubmissionKey();
            });
            nCol.append(makeRequiredLabel(doc, 'Số đêm', true), nInp);

            const bCol = mkEl('div', 'ops-field ops-qv10-bed-type-col');
            const bSel = doc.createElement('select');
            bSel.className = 'ops-select';
            bSel.setAttribute('data-field', 'bedType');
            for (const oDef of BED_TYPE_OPTIONS) {
              const o = doc.createElement('option');
              o.value = oDef.value;
              o.textContent = oDef.label;
              bSel.appendChild(o);
            }
            bSel.value = normalizeQuickBedType(ln.bedType);
            bSel.addEventListener('change', () => {
              ln.bedType = normalizeQuickBedType(bSel.value);
              if (ln.bedConfigs?.[0]) ln.bedConfigs[0].bedType = ln.bedType;
              resetSubmissionKey();
            });
            bCol.append(makeRequiredLabel(doc, 'Loại giường', false), bSel);

            const ebCol = mkEl('div', 'ops-field ops-qv10-extrabed-col');
            const ebSel = doc.createElement('select');
            ebSel.className = 'ops-select';
            ebSel.setAttribute('data-field', 'hasExtraBed');
            ebSel.innerHTML = '<option value="no">Không thêm</option><option value="yes">Có</option>';
            ebSel.value = ln.hasExtraBed ? 'yes' : 'no';
            ebSel.addEventListener('change', () => {
              const yes = ebSel.value === 'yes';
              ln.hasExtraBed = yes;
              ln.extraBed = yes;
              if (ln.bedConfigs?.[0]) ln.bedConfigs[0].extraBed = yes;
              resetSubmissionKey();
            });
            ebCol.append(makeRequiredLabel(doc, 'Giường phụ', false), ebSel);

            rRow.append(qCol, nCol, bCol, ebCol);
            bedHost.appendChild(rRow);
            bedWrap.appendChild(bedHost);

            const pWrap = mkEl('div');
            pWrap.setAttribute('data-quick-sell-block', String(rIdx));
            const pGrid = mkEl('div', 'ops-grid-2 ops-qv10-price-grid');

            const sellCol = mkEl('div', 'ops-field ops-qv10-sell-col');
            const sellInp = doc.createElement('input');
            sellInp.type = 'text';
            sellInp.inputMode = 'numeric';
            sellInp.className = 'ops-input';
            sellInp.setAttribute('data-field', 'unitSell');
            sellInp.placeholder = 'Nhập giá bán';
            sellInp.value = ln.unitSell ? formatVndNumberDots(ln.unitSell) : '';
            sellInp.disabled = isPersonaReadOnly;
            sellInp.addEventListener('input', () => {
              const p = parseStrictVndInput(sellInp.value, { allowEmpty: true });
              ln.sellInvalid = !p.ok || p.value === 0;
              ln.unitSell = p.ok && p.value ? p.value : null;
              ln.sellSource = ln.unitSell ? 'manual' : '';
              ln.manualSellOverride = Boolean(ln.unitSell);
              updateExtraLineAmt();
              resetSubmissionKey();
            });
            sellCol.append(makeRequiredLabel(doc, 'Giá bán / đêm', false), sellInp);

            const netCol = mkEl('div', 'ops-field ops-qv10-net-col');
            const netInp = doc.createElement('input');
            netInp.type = 'text';
            netInp.inputMode = 'numeric';
            netInp.className = 'ops-input tt-net-inline-input';
            netInp.setAttribute('data-field', 'unitNet');
            netInp.placeholder = 'Chờ NET';
            netInp.value = ln.unitNet !== null && ln.unitNet !== undefined ? formatVndNumberDots(ln.unitNet) : '';
            netInp.disabled = isPersonaReadOnly;
            netInp.addEventListener('input', () => {
              const p = parseStrictVndInput(netInp.value, { allowEmpty: true });
              ln.netInvalid = !p.ok;
              ln.unitNet = p.ok ? p.value : null;
              ln.netManualOverride = true;
              updateExtraLineAmt();
              resetSubmissionKey();
            });
            netCol.append(makeRequiredLabel(doc, 'NET / đêm', false), netInp);

            const delCol = mkEl('div', 'ops-v58-room-del-col');
            const delBtn = mkEl('button', 'ops-v58-room-del-btn', '\u00d7');
            delBtn.type = 'button';
            delBtn.disabled = isPersonaReadOnly || svc.roomLines.length <= 1;
            delBtn.addEventListener('click', () => {
              if (svc.roomLines.length <= 1) return;
              svc.roomLines.splice(rIdx, 1);
              drawExtraBody();
              resetSubmissionKey();
            });
            delCol.appendChild(delBtn);

            pGrid.append(sellCol, netCol);
            pWrap.append(pGrid, amtCol, delCol);
            box.append(nameWrap, bedWrap, pWrap);
            sBody.appendChild(box);
            updateExtraLineAmt();
          });
        } else {
          const g1 = mkEl('div', 'ops-grid-2');
          const dF = mkEl('div', 'ops-field');
          const dInp = doc.createElement('input');
          dInp.type = 'text';
          dInp.className = 'ops-input';
          dInp.setAttribute('data-field', 'serviceDescription');
          dInp.placeholder = 'Mô tả dịch vụ / tuyến';
          dInp.value = svc.roomName;
          dInp.addEventListener('input', () => { svc.roomName = dInp.value; resetSubmissionKey(); });
          dF.append(makeRequiredLabel(doc, 'Mô tả dịch vụ', false), dInp);

          const qF = mkEl('div', 'ops-field');
          const qInp = doc.createElement('input');
          qInp.type = 'number';
          qInp.min = '1';
          qInp.step = '1';
          qInp.className = 'ops-input';
          qInp.setAttribute('data-qty-field', 'roomsCount');
          qInp.value = String(svc.roomsCount || 1);
          qInp.addEventListener('input', () => {
            const p = parseStrictRoomQty(qInp.value);
            svc.roomsCount = p.ok ? p.value : 0;
            syncExtraSvcSummary();
            syncActionUi();
            resetSubmissionKey();
          });
          qF.append(makeRequiredLabel(doc, 'Số lượng', true), qInp);
          g1.append(dF, qF);

          const g2 = mkEl('div', 'ops-grid-2');
          g2.style.marginTop = '8px';
          const sF = mkEl('div', 'ops-field');
          const sInp = doc.createElement('input');
          sInp.type = 'text';
          sInp.inputMode = 'numeric';
          sInp.className = 'ops-input';
          sInp.setAttribute('data-field', 'nonHotelSellTotal');
          sInp.placeholder = 'VD: 1.400.000';
          sInp.value = svc.nonHotelSell > 0 ? formatVndNumberDots(svc.nonHotelSell) : '';
          sInp.addEventListener('input', () => {
            const p = parseStrictVndInput(sInp.value, { allowEmpty: true });
            svc.nonHotelSellInvalid = !p.ok;
            svc.nonHotelSell = p.ok && p.value ? p.value : 0;
            syncExtraSvcSummary();
            resetSubmissionKey();
          });
          sF.append(makeRequiredLabel(doc, 'Giá bán (đ)', false), sInp);

          const nF = mkEl('div', 'ops-field');
          const nInp = doc.createElement('input');
          nInp.type = 'text';
          nInp.inputMode = 'numeric';
          nInp.className = 'ops-input';
          nInp.setAttribute('data-field', 'nonHotelNetTotal');
          nInp.placeholder = 'Chờ NET';
          nInp.value = svc.nonHotelNet !== null && svc.nonHotelNet !== undefined ? formatVndNumberDots(svc.nonHotelNet) : '';
          nInp.addEventListener('input', () => {
            const p = parseStrictVndInput(nInp.value, { allowEmpty: true });
            svc.nonHotelNetInvalid = !p.ok;
            svc.nonHotelNet = p.ok ? p.value : null;
            syncExtraSvcSummary();
            resetSubmissionKey();
          });
          nF.append(makeRequiredLabel(doc, 'NET (đ)', false), nInp);
          g2.append(sF, nF);
          sBody.append(g1, g2);
          syncExtraSvcSummary();
        }
      };

      if (svc.serviceType === 'hotel') {
        const addExtraRoomBtn = mkEl('button', 'ops-qv10-link-crimson', '+ Hạng phòng');
        addExtraRoomBtn.type = 'button';
        addExtraRoomBtn.setAttribute('data-quick-action', 'add-room-line');
        addExtraRoomBtn.disabled = isPersonaReadOnly;
        addExtraRoomBtn.addEventListener('click', () => {
          const sn = getSvcNights();
          svc.roomLines.push(makeRoomLine({ nights: sn }, sn));
          drawExtraBody();
          resetSubmissionKey();
        });
        sFootLeft.appendChild(addExtraRoomBtn);
      }

      const addExtraScBtn = mkEl('button', 'ops-qv10-link-crimson', '+ Phụ thu');
      addExtraScBtn.type = 'button';
      addExtraScBtn.disabled = isPersonaReadOnly;
      const extraScHost = mkEl('div');
      extraScHost.style.display = 'flex';
      extraScHost.style.flexDirection = 'column';
      extraScHost.style.gap = '6px';
      extraScHost.style.marginTop = '6px';
      const drawExtraSc = () => {
        extraScHost.innerHTML = '';
        svc.surcharges.forEach((sc, scIdx) => {
          const row = mkEl('div', 'ops-qv10-surcharge-row');
          const grid = mkEl('div', 'ops-grid-2');
          const lblInp = doc.createElement('input');
          lblInp.type = 'text';
          lblInp.className = 'ops-input';
          lblInp.placeholder = 'Tên phụ thu';
          lblInp.value = sc.label;
          lblInp.addEventListener('input', () => { sc.label = lblInp.value; resetSubmissionKey(); });
          const sellInp = doc.createElement('input');
          sellInp.type = 'text';
          sellInp.inputMode = 'numeric';
          sellInp.className = 'ops-input';
          sellInp.placeholder = 'Giá phụ thu';
          sellInp.value = sc.unitSell > 0 ? formatVndNumberDots(sc.unitSell) : '';
          sellInp.addEventListener('input', () => {
            const p = parseStrictVndInput(sellInp.value, { allowEmpty: true });
            sc.unitSell = p.ok && p.value ? p.value : 0;
            syncExtraSvcSummary();
            resetSubmissionKey();
          });
          grid.append(lblInp, sellInp);
          const rmSc = mkEl('button', 'ops-back-link', 'Xóa phụ thu');
          rmSc.type = 'button';
          rmSc.style.color = '#B91C1C';
          rmSc.style.alignSelf = 'flex-end';
          rmSc.addEventListener('click', () => {
            svc.surcharges.splice(scIdx, 1);
            drawExtraSc();
            syncExtraSvcSummary();
            resetSubmissionKey();
          });
          row.append(grid, rmSc);
          extraScHost.appendChild(row);
        });
      };
      addExtraScBtn.addEventListener('click', () => {
        svc.surcharges.push(makeSurchargeEntry({ label: 'Phụ thu', qty: 1, nights: getSvcNights(), unitSell: 0, unitNet: null }, getSvcNights()));
        drawExtraSc();
        syncExtraSvcSummary();
        resetSubmissionKey();
      });
      sFootLeft.appendChild(addExtraScBtn);
      sFooter.append(sFootLeft, sFootSummary);

      const sDrp = mountDateRangePicker(sDateHost, {
        doc,
        singleDate: isSingleSvc,
        fromDate: svc.checkIn,
        toDate: isSingleSvc ? svc.checkIn : svc.checkOut,
        onChange: (range) => {
          svc.checkIn = String(range?.fromDate || '').trim();
          svc.checkOut = isSingleSvc ? svc.checkIn : String(range?.toDate || '').trim();
          const nextN = getSvcNights();
          sNightsBadge.textContent = `${nextN} đêm`;
          for (const ln of svc.roomLines) {
            if (ln.nightsDirty !== true) {
              ln.nights = nextN;
              ln.nightsRaw = String(nextN);
            }
          }
          drawExtraBody();
          resetSubmissionKey();
        }
      });
      extraDrpInstances.push(sDrp);

      drawExtraBody();
      drawExtraSc();
      sCard.append(sHead, sMetaGrid, sBody, sFooter, extraScHost, sEmailStrip);
      extraServicesHost.appendChild(sCard);
    });
    syncFinancialUi();
  }

  const addServiceBtn = mkEl('button', 'ops-v58-add-service-btn', '+ Thêm dịch vụ');
  addServiceBtn.type = 'button';
  addServiceBtn.setAttribute('data-action', 'add-service');
  addServiceBtn.hidden = !canCreateEditOrder;
  addServiceBtn.disabled = !canCreateEditOrder;
  addServiceBtn.addEventListener('click', () => {
    if (!canCreateEditOrder) return;
    state.extraServices.push(makeExtraServiceState());
    renderExtraServicesList();
    syncActionUi();
    resetSubmissionKey();
    ensureSuppliersLoaded();
  });

  // ---------------------------------------------------------------------------
  // 7. Bottom Summary Card (6 Metrics on 1 Desktop Row + Footer Note + Hủy | Lưu đơn | Tạo đơn & xem email)
  // ---------------------------------------------------------------------------
  const summaryCard = mkEl('div', 'ops-qv10-card ops-v58-summary-card');
  summaryCard.setAttribute('data-qv10-card', 'order-summary');
  summaryCard.setAttribute('data-receivable-box', 'true');

  const summaryMetricsGrid = mkEl('div', 'ops-v58-summary-metrics');
  summaryMetricsGrid.setAttribute('data-summary-metrics-row', 'true');

  const mkMetric = (labelText, valueAttr, valInit, valExtraCls = '') => {
    const col = mkEl('div', 'ops-v58-metric');
    const lbl = mkEl('span', 'ops-v58-metric-label', labelText);
    const val = mkEl('strong', `ops-v58-metric-val${valExtraCls ? ` ${valExtraCls}` : ''}`, valInit);
    val.setAttribute(valueAttr, 'true');
    col.append(lbl, val);
    return { col, lbl, val };
  };

  const mServiceTotal = mkMetric('Tổng dịch vụ', 'data-summary-room-total', '0đ');
  const roomTotalLbl = mServiceTotal.lbl;
  const roomTotalVal = mServiceTotal.val;

  const mSurcharge = mkMetric('Phụ thu', 'data-summary-surcharge-total', '0đ');
  const surchargeTotalVal = mSurcharge.val;

  const mAdjustment = mkMetric('Giảm giá / điều chỉnh', 'data-summary-adjustment-total', '0đ');

  const mReceivable = mkMetric('Tổng phải thu', 'data-receivable-value', 'Chưa đủ giá', 'ops-v58-metric-crimson');
  mReceivable.col.classList.add('ops-v58-metric-receivable-qr');
  const receivableValue = mReceivable.val;

  const quickInlineQrTriggerBtn = mkEl('button', 'ops-qv10-inline-qr-trigger', 'Tạo QR');
  quickInlineQrTriggerBtn.type = 'button';
  quickInlineQrTriggerBtn.setAttribute('data-action', 'toggle-quick-inline-qr');
  quickInlineQrTriggerBtn.setAttribute('aria-expanded', 'false');
  quickInlineQrTriggerBtn.disabled = isPersonaReadOnly;
  const quickInlineQrTriggerWrap = mkEl('div', 'ops-qv10-inline-qr-trigger-row ops-v64-qr-col');
  quickInlineQrTriggerWrap.setAttribute('data-summary-qr-col', 'true');
  quickInlineQrTriggerWrap.appendChild(quickInlineQrTriggerBtn);

  const canViewQuickNet = actor.canViewNet !== false && actor.permissions?.canViewNet !== false;
  const mPayable = mkMetric('Tổng phải chi', 'data-summary-payable-total', 'Chờ NET');
  mPayable.col.hidden = !canViewQuickNet;
  const payableTotalVal = mPayable.val;

  const mProfit = mkMetric('Lợi nhuận', 'data-summary-profit-value', 'Chờ NET', 'ops-v58-metric-teal');
  mProfit.col.classList.add('ops-v58-metric-profit-box');
  const profitLine = mProfit.val;
  const profitSrPrefix = mkEl('span', 'ops-sr-only', 'Lợi nhuận: ');
  const profitAmountSpan = mkEl('span', '', 'Chờ NET');
  profitAmountSpan.setAttribute('data-summary-profit-amount', 'true');
  profitLine.textContent = '';
  profitLine.append(profitSrPrefix, profitAmountSpan);

  summaryMetricsGrid.classList.toggle('is-no-payable', !canViewQuickNet);
  summaryMetricsGrid.append(
    mServiceTotal.col,
    mSurcharge.col,
    mAdjustment.col,
    mReceivable.col,
    mPayable.col,
    mProfit.col,
    quickInlineQrTriggerWrap
  );

  const receivableNote = mkEl('p', 'ops-help');
  receivableNote.setAttribute('data-receivable-note', 'true');
  receivableNote.hidden = true;

  const summaryFooter = mkEl('div', 'ops-v58-summary-footer');
  summaryFooter.setAttribute('data-quick-bottom-footer', 'true');
  const footerNoteWrap = mkEl('div');
  const quickFooterNote = mkEl('p', 'ops-v58-footer-note', 'CODE và NET có thể bổ sung sau');
  quickFooterNote.setAttribute('data-quick-footer-note', 'true');
  const footnote = mkEl('p', 'ops-help');
  footnote.style.marginTop = '4px';
  footnote.hidden = true;
  footerNoteWrap.append(quickFooterNote, receivableNote, footnote);

  const actionsStack = mkEl('div', 'ops-v58-actions-row');
  const cancelBtn = mkEl('button', 'ops-v58-btn-cancel', 'Hủy');
  cancelBtn.type = 'button';
  cancelBtn.setAttribute('data-action', 'cancel-order');
  cancelBtn.addEventListener('click', () => {
    if (typeof ctx.onCancel === 'function') ctx.onCancel();
    else if (typeof ctx.navigate === 'function') ctx.navigate('orders');
    else if (typeof hooks.onResetForNewOrder === 'function') hooks.onResetForNewOrder({ orderType: state.orderType });
  });

  const saveOnlyBtn = mkEl('button', 'ops-qv10-btn-secondary', 'Lưu đơn');
  saveOnlyBtn.type = 'button';
  saveOnlyBtn.setAttribute('data-action', 'save-only');

  const saveAndEmailBtn = mkEl('button', 'ops-qv10-btn-primary', 'Tạo đơn & xem email');
  saveAndEmailBtn.type = 'button';
  saveAndEmailBtn.setAttribute('data-action', 'save-and-email');

  actionsStack.append(cancelBtn, saveOnlyBtn, saveAndEmailBtn);
  summaryFooter.append(footerNoteWrap, actionsStack);
  const quickInlineQrSlot = mkEl('div', 'ops-qv10-inline-qr-slot');
  quickInlineQrSlot.setAttribute('data-quick-inline-qr-slot', 'true');
  quickInlineQrSlot.hidden = true;

  let quickInlineQrCtrl = null;
  let quickInlineQrOpen = false;
  let quickInlineQrBusy = false;

  function collapseQuickInlineQr() {
    quickInlineQrOpen = false;
    if (quickInlineQrCtrl) {
      try { quickInlineQrCtrl.destroy(); } catch (_) {}
      quickInlineQrCtrl = null;
    }
    quickInlineQrSlot.innerHTML = '';
    quickInlineQrSlot.hidden = true;
    quickInlineQrTriggerBtn.setAttribute('aria-expanded', 'false');
  }

  async function openOrToggleQuickInlineQr({ forceOpen = false } = {}) {
    if (destroyed || isPersonaReadOnly || quickInlineQrBusy) return;
    if (quickInlineQrOpen && !forceOpen) {
      collapseQuickInlineQr();
      return;
    }
    const finNow = computeFinancialSummary();
    if (!finNow.complete || Math.round(Number(finNow.receivable) || 0) <= 0) {
      const msg = 'Vui lòng nhập đầy đủ giá bán (> 0đ) trước khi tạo mã QR.';
      showError(msg);
      ctx.onToast?.(msg, 'warn');
      return;
    }

    quickInlineQrBusy = true;
    quickInlineQrTriggerBtn.disabled = true;
    try {
      if (!state.savedSuccess?.orderCode) {
        const saveRes = await submitOrder({ openEmailAfter: false, stayForInlineQr: true });
        if (destroyed || !saveRes?.ok || !state.savedSuccess?.orderCode) return;
      }
      const sv = state.savedSuccess;
      const rawTotal = sv.totalReceivable === null || sv.totalReceivable === undefined
        ? null
        : Math.max(0, Math.round(Number(sv.totalReceivable) || 0));
      const actualReceived = sv.actualReceived !== undefined && sv.actualReceived !== null
        ? Math.max(0, Math.round(Number(sv.actualReceived) || 0))
        : (rawTotal === null ? 0 : Math.max(0, rawTotal - (Number(sv.remainingReceivable) || 0)));
      const qrOrder = {
        orderCode: sv.orderCode,
        pricingStatus: sv.pricingStatus || (rawTotal === null ? 'PENDING_PRICE' : ''),
        totalReceivable: rawTotal,
        actualReceived,
        remainingReceivable: rawTotal === null ? 0 : Math.max(0, Math.round(Number(sv.remainingReceivable) || 0)),
        customerType: resolveQuickPayloadCustomerType()
      };
      const qrElig = canOpenOrderPaymentQrUi(qrOrder, { allowOverRemaining: false });
      if (!qrElig.ok) {
        ctx.onToast?.(qrElig.message, 'warn');
        return;
      }
      collapseQuickInlineQr();
      const dataEnv = String(ctx?.bootstrap?.config?.activeDataEnv || 'pilot').toLowerCase();
      const bankAccounts = ctx?.bootstrap?.config?.financeLiveConfig?.bankAccounts
        || ctx?.bootstrap?.financeLiveConfig?.bankAccounts
        || [];
      quickInlineQrSlot.hidden = false;
      quickInlineQrCtrl = mountInlineOrderPaymentQr({
        container: quickInlineQrSlot,
        order: qrOrder,
        dataEnv,
        bankAccounts,
        allowOverRemaining: false,
        autoGenerate: true,
        opsClient: ctx.client,
        payerType: state.customerMode === 'CTV_AGENCY' ? 'CTV' : 'CUSTOMER',
        touchpoint: 'quick_order',
        doc,
        onToast: ctx.onToast,
        onCollapse: collapseQuickInlineQr
      });
      quickInlineQrOpen = true;
      quickInlineQrTriggerBtn.setAttribute('aria-expanded', 'true');
    } catch (err) {
      if (!destroyed) ctx.onToast?.(err?.message || 'Không thể mở khung QR thanh toán.', 'error');
    } finally {
      if (!destroyed) {
        quickInlineQrBusy = false;
        quickInlineQrTriggerBtn.disabled = isPersonaReadOnly || state.submitting;
      }
    }
  }

  quickInlineQrTriggerBtn.addEventListener('click', () => {
    openOrToggleQuickInlineQr({ forceOpen: false });
  });

  summaryCard.append(summaryMetricsGrid, quickInlineQrSlot);

  function syncFinancialUi() {
    const fin = computeFinancialSummary();
    state.totalReceivable = fin.receivable;
    const isHotel = isQuickHotelMode();
    roomTotalLbl.textContent = 'Tổng dịch vụ';
    roomTotalVal.textContent = fin.roomTotal > 0 ? formatQuickVnd(fin.roomTotal) : '0đ';
    surchargeTotalVal.textContent = formatQuickVnd(fin.surchargeSellTotal);
    mAdjustment.val.textContent = formatQuickVnd(fin.adjustmentTotal || 0);
    payableTotalVal.textContent = fin.totalNet !== null ? formatQuickVnd(fin.totalNet) : 'Chờ NET';

    if (isHotel) {
      const totalR = sumHotelRooms(state.roomLines);
      const totalRN = sumHotelRoomNights(state.roomLines, currentStayNights());
      if (state.roomLines.length > 1) {
        quickRoomsTotalMetaEl.textContent = `${totalR} phòng \u00b7 ${totalRN} đêm phòng`;
      } else {
        const line0Nights = lineStayNights(state.roomLines[0]);
        quickRoomsTotalMetaEl.textContent = `${totalR} phòng \u00d7 ${line0Nights} đêm`;
      }
      const primarySvcTotal = fin.primaryRoomTotal + state.surcharges.reduce((sum, s) => sum + Math.round((Number(s.unitSell) || 0) * s.qty * s.nights), 0);
      quickRoomsTotalValEl.textContent = primarySvcTotal > 0 ? formatQuickVnd(primarySvcTotal) : (fin.complete ? '0đ' : 'Chưa có giá');
    }

    summaryCard.setAttribute('data-receivable-complete', fin.complete ? 'true' : 'false');
    summaryCard.setAttribute('data-receivable-amount', String(fin.receivable));

    if (fin.source === 'invalid_qty') {
      receivableValue.textContent = hasInvalidRoomNights() ? 'Số đêm không hợp lệ' : 'Số phòng không hợp lệ';
      receivableNote.textContent = hasInvalidRoomNights()
        ? 'Số đêm phải là số nguyên lớn hơn 0.'
        : 'Số phòng phải là số nguyên lớn hơn 0.';
      receivableNote.hidden = false;
      profitSrPrefix.textContent = 'Lợi nhuận: ';
      profitAmountSpan.textContent = '—';
      return fin;
    }
    receivableNote.textContent = '';
    receivableNote.hidden = true;

    if (fin.complete) {
      receivableValue.textContent = formatQuickVnd(fin.receivable);
    } else {
      receivableValue.textContent = isHotel ? 'Chưa đủ giá' : 'Chưa nhập';
    }
    if (fin.profit !== null) {
      profitSrPrefix.textContent = 'Lợi nhuận ';
      profitAmountSpan.textContent = formatQuickVnd(fin.profit);
    } else {
      profitSrPrefix.textContent = 'Lợi nhuận: ';
      profitAmountSpan.textContent = 'Chờ NET';
    }
    return fin;
  }

  // ---------------------------------------------------------------------------
  // 8. Layout Assembly (v6.11.58 Full-Width Vertical Stack matching Desktop & Mobile Mockups)
  // ---------------------------------------------------------------------------
  const servicesListHost = mkEl('div', 'ops-v58-services-list');
  servicesListHost.setAttribute('data-quick-services-list', 'true');
  servicesListHost.append(serviceCard, extraServicesHost);

  const emailAndNoteRow = mkEl('div', 'ops-v58-email-note-row');
  emailAndNoteRow.setAttribute('data-email-note-row', 'true');
  emailAndNoteRow.append(emailNccCard, internalNoteCard);

  const detailSection = mkEl('div', 'ops-qv10-layout ops-v58-quick-layout');
  detailSection.setAttribute('data-quick-detail-section', 'true');
  detailSection.append(customerCard, servicesListHost, addServiceBtn, emailAndNoteRow, summaryCard, summaryFooter);

  form.append(topFeedbackStack, detailSection);
  card.append(readOnlyBanner, errorBox, controlsBar, form);
  wrap.append(topbar, card);
  hostEl.appendChild(wrap);

  // ---------------------------------------------------------------------------
  // 9. Unified Code Lookup (BG Quote + Existing Order + Mode C Pending Attach)
  // ---------------------------------------------------------------------------
  const existUi = { loading: false, error: '' };
  let existSearchTimer = null;
  let existSearchSeq = 0;
  let activeConfirmEl = null;
  let lastPendingSentFp = '';

  function fmtIsoVi(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
  }

  function parseStayDateText(raw) {
    const s = String(raw || '').trim();
    let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    m = /^(\d{1,2})[/\-.](\d{1,2})(?:[/\-.](\d{2,4}))?$/.exec(s);
    if (!m) return '';
    const dd = Number(m[1]);
    const mm = Number(m[2]);
    let yy = m[3] ? Number(m[3]) : new Date().getFullYear();
    if (yy < 100) yy += 2000;
    if (dd < 1 || dd > 31 || mm < 1 || mm > 12) return '';
    return `${String(yy).padStart(4, '0')}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
  }

  function getLinkMode() {
    if (state.attachLater) return 'C';
    if (state.linkedOrder) return 'A';
    return 'B';
  }

  function clearLinkedOrder() {
    state.linkedOrder = null;
    state.linkedItems = [];
    state.linkedItemId = '';
    state.existingOrderCode = '';
  }

  function closeExistDropdown() {
    existDropdown.hidden = true;
    existDropdown.innerHTML = '';
  }

  function eligibleLinkedItems() {
    const live = (state.linkedItems || []).filter((it) => String(it?.itemStatus || '').toLowerCase() !== 'cancelled');
    const hotels = live.filter((it) => String(it?.serviceType || 'hotel').toLowerCase() === 'hotel');
    return hotels.length ? hotels : live;
  }

  function syncActionUi() {
    const mode = getLinkMode();
    const isA = mode === 'A';
    const isC = mode === 'C';
    const qtyBlocked = !isA && (hasInvalidRoomQty() || hasInvalidRoomNights());
    form.setAttribute('data-link-mode', mode);
    detailSection.style.display = isA ? 'none' : '';
    addServiceBtn.hidden = !canCreateEditOrder || isA;
    addServiceBtn.disabled = !canCreateEditOrder || isA || state.submitting;
    saveOnlyBtn.hidden = isA || isC;
    saveOnlyBtn.disabled = isPersonaReadOnly || state.submitting || qtyBlocked;
    saveAndEmailBtn.disabled = isPersonaReadOnly || state.submitting || qtyBlocked;
    serviceSendEmailBtn.disabled = isPersonaReadOnly || state.submitting || qtyBlocked;
    mobileQuickSendEmailBtn.disabled = isPersonaReadOnly || state.submitting || qtyBlocked;
    if (!state.submitting) {
      if (isA) saveAndEmailBtn.textContent = 'Soạn email';
      else if (isC) saveAndEmailBtn.textContent = 'Soạn & gửi (Chờ gắn đơn)';
      else saveAndEmailBtn.textContent = 'Tạo đơn & xem email';
    }
    if (!isPersonaReadOnly) {
      if (isA) {
        footnote.textContent = 'Không tạo đơn mới; lưu email vào dịch vụ đã chọn.';
        footnote.hidden = false;
      } else if (isC) {
        footnote.textContent = 'Chờ gắn đơn — không cấp mã tạm.';
        footnote.hidden = false;
      } else {
        footnote.textContent = '';
        footnote.hidden = true;
      }
    }
  }

  function renderQuoteFeedback() {
    quoteFeedbackSlot.innerHTML = '';
    const hasQuote = Boolean(state.sourceQuoteCode);
    quoteFeedbackSlot.hidden = !hasQuote;
    syncTopFeedbackStackVisibility();
    if (!hasQuote) return;

    const infoLine = mkEl('div', 'ops-alert ops-alert-blue');
    infoLine.style.marginBottom = '0';
    const parts = [`Đã nạp mã báo giá ${state.sourceQuoteCode}`];
    if (state.quotedBaseCtvTotal > 0) parts.push(`Phải thu Times: ${formatQuickVnd(state.quotedBaseCtvTotal)}`);
    infoLine.textContent = parts.join(' \u00b7 ');
    quoteFeedbackSlot.appendChild(infoLine);

    if (state.quotedClientSellingTotal > 0) {
      const sellRef = mkEl('div', 'ops-help', `Giá CTV báo khách (tham khảo): ${formatQuickVnd(state.quotedClientSellingTotal)}`);
      sellRef.setAttribute('data-quote-client-selling', 'true');
      sellRef.style.fontWeight = '700';
      quoteFeedbackSlot.appendChild(sellRef);
    }
    if (state.quoteIsStale) {
      const staleEl = mkEl('div', 'ops-alert ops-alert-amber', 'Cảnh báo: Báo giá này đã cũ hoặc có thể đã thay đổi giá — vui lòng kiểm tra lại giá trước khi lưu đơn.');
      staleEl.setAttribute('data-quote-stale-warning', 'true');
      staleEl.style.marginBottom = '0';
      quoteFeedbackSlot.appendChild(staleEl);
    }
    if (state.quoteLinkedOrderCode) {
      const linkedBox = mkEl('div', 'ops-alert ops-alert-amber');
      linkedBox.setAttribute('data-quote-linked-warning', 'true');
      linkedBox.style.marginBottom = '0';
      linkedBox.style.display = 'flex';
      linkedBox.style.flexDirection = 'column';
      linkedBox.style.gap = '6px';
      linkedBox.appendChild(mkEl('div', '', `Mã báo giá ${state.sourceQuoteCode} đã gắn với đơn ${state.quoteLinkedOrderCode}.`));
      const lActs = mkEl('div');
      lActs.style.display = 'flex';
      lActs.style.flexWrap = 'wrap';
      lActs.style.alignItems = 'center';
      lActs.style.gap = '8px';
      const openOldBtn = mkEl('button', 'ops-btn ops-btn-primary ops-btn-sm', `Mở đơn hiện có (${state.quoteLinkedOrderCode})`);
      openOldBtn.type = 'button';
      openOldBtn.setAttribute('data-action', 'open-linked-order');
      openOldBtn.addEventListener('click', () => {
        if (typeof ctx.onOpenOrderDetail === 'function') ctx.onOpenOrderDetail(state.quoteLinkedOrderCode);
        else if (typeof ctx.navigate === 'function') ctx.navigate('order-detail', { orderCode: state.quoteLinkedOrderCode });
      });
      const reuseLbl = mkEl('label');
      reuseLbl.style.display = 'inline-flex';
      reuseLbl.style.alignItems = 'center';
      reuseLbl.style.gap = '6px';
      reuseLbl.style.fontSize = '12px';
      reuseLbl.style.fontWeight = '600';
      const reuseChk = doc.createElement('input');
      reuseChk.type = 'checkbox';
      reuseChk.setAttribute('data-field', 'allowReuseQuoteCode');
      reuseChk.checked = state.allowReuseQuoteCode;
      reuseChk.addEventListener('change', () => {
        state.allowReuseQuoteCode = reuseChk.checked;
        resetSubmissionKey();
      });
      reuseLbl.append(reuseChk, doc.createTextNode('Xác nhận dùng lại cho giao dịch khác'));
      lActs.append(openOldBtn, reuseLbl);
      linkedBox.appendChild(lActs);
      quoteFeedbackSlot.appendChild(linkedBox);
    }
  }

  async function handleLookupQuoteCode(rawCodeInput) {
    const rawCode = String(rawCodeInput || unifiedCodeInput.value || '').trim().toUpperCase();
    if (!rawCode) {
      ctx.onToast?.('Vui lòng nhập mã báo giá (VD: BG000001).', 'warn');
      unifiedCodeInput.focus();
      return;
    }
    if (!ctx.client || typeof ctx.client.lookupQuoteByCode !== 'function') {
      ctx.onToast?.('Chưa sẵn sàng tra cứu mã báo giá.', 'warn');
      return;
    }
    findCodeBtn.disabled = true;
    findCodeBtn.textContent = 'Đang tìm...';
    showError('');
    try {
      const res = await ctx.client.lookupQuoteByCode(rawCode);
      if (destroyed) return;
      const q = res?.quote || res?.data || res || {};
      const quoteCode = String(q.quoteCode || rawCode).trim().toUpperCase();
      const hotels = Array.isArray(q.hotels) && q.hotels.length ? q.hotels : [];
      const baseCtvTotal = Math.max(0, Math.round(Number(q.baseCtvTotal ?? q.ctvTotal ?? 0) || 0));
      const clientSellingTotal = Math.max(0, Math.round(Number(q.clientSellingTotal ?? q.grandTotal ?? 0) || 0));
      const hasCtvIdentity = Boolean(q.ctvUid || q.ctvProfileCode || q.ctvName);
      const isStale = Boolean(q.isStale === true || q.expired === true || q.priceChanged === true);
      const linkedOrderCode = String(q.linkedOrderCode || '').trim().toUpperCase();

      if (hotels.length > 1) {
        const mappedItems = hotels.map((h) => ({
          serviceType: 'hotel',
          supplierName: String(h.hotelName || h.name || ''),
          facilityId: String(h.hotelId || h.catalogHotelId || h.facilityId || ''),
          checkIn: String(h.fromDate || h.checkIn || q.fromDate || todayIsoPlus(3)),
          checkOut: String(h.toDate || h.checkOut || q.toDate || todayIsoPlus(5)),
          adults: Math.max(1, Number(h.adults ?? q.adults ?? 2)),
          children: Math.max(0, Number(h.children ?? q.children ?? 0)),
          childAgesText: normalizeChildAgesText(h.childAges ?? q.childAges ?? ''),
          roomLines: (Array.isArray(h.rooms) && h.rooms.length ? h.rooms : [{ roomName: h.roomName || '', qty: h.roomsCount || 1 }]).map((r) => ({
            roomName: String(r.roomName || r.name || ''),
            qty: Math.max(1, Number(r.qty || r.rooms || 1)),
            bedType: normalizeQuickBedType(r.bedType),
            unitSell: Number.isFinite(Number(r.ctvUnitPrice ?? r.baseUnitSell)) ? Number(r.ctvUnitPrice ?? r.baseUnitSell) : null
          })),
          expanded: true
        }));
        const handoffPayload = {
          orderType: 'BOOKING',
          sourceQuoteCode: quoteCode,
          sourceQuoteVersion: Number(q.quoteVersion || q.version || 1),
          quotedBaseCtvTotal: baseCtvTotal,
          quotedClientSellingTotal: clientSellingTotal,
          quoteLinkedOrderCode: linkedOrderCode,
          quoteIsStale: isStale,
          quickTotalReceivable: baseCtvTotal,
          customerType: 'CTV',
          ctvUid: String(q.ctvUid || ''),
          ctvName: String(q.ctvName || ''),
          ctvProfileCode: String(q.ctvProfileCode || ''),
          ctvUnidentified: !hasCtvIdentity,
          guestRepName: String(q.guestRepName || state.guestRepName || ''),
          guestPhone: String(q.guestPhone || state.guestPhone || ''),
          items: mappedItems,
          guestEditorOpen: true
        };
        ctx.onToast?.(`Báo giá ${quoteCode} có ${hotels.length} khách sạn — đã chuyển sang Tạo đơn chi tiết.`, 'info');
        if (typeof ctx.onHandoffToDetailed === 'function') ctx.onHandoffToDetailed(handoffPayload);
        else if (typeof ctx.onOpenDetailedOrder === 'function') ctx.onOpenDetailedOrder(handoffPayload);
        else if (typeof ctx.navigate === 'function') ctx.navigate('create-order', handoffPayload);
        return;
      }

      state.sourceQuoteCode = quoteCode;
      state.sourceQuoteVersion = Number(q.quoteVersion || q.version || 1);
      state.quotedBaseCtvTotal = baseCtvTotal;
      state.quotedClientSellingTotal = clientSellingTotal;
      state.quoteLinkedOrderCode = linkedOrderCode;
      state.quoteIsStale = isStale;
      state.allowReuseQuoteCode = false;
      state.existingLookupText = quoteCode;
      unifiedCodeInput.value = quoteCode;

      clearRetailLinksState();
      state.customerMode = 'CTV_AGENCY';
      state.partnerCustomerType = normalizeQuickCustomerType(q.customerType) === 'AGENCY' ? 'AGENCY' : 'CTV';
      state.customerType = state.partnerCustomerType;
      custTypeSelect.value = 'CTV_AGENCY';
      if (hasCtvIdentity) {
        state.ctvUid = String(q.ctvUid || '');
        state.ctvName = String(q.ctvName || '');
        state.ctvProfileCode = String(q.ctvProfileCode || '');
        state.payerName = state.ctvName;
        state.ctvUnidentified = false;
      } else {
        state.ctvUid = '';
        state.ctvName = '';
        state.ctvProfileCode = '';
        state.payerName = '';
        state.ctvUnidentified = true;
      }
      syncPartnerFieldUi();

      if (baseCtvTotal > 0) {
        state.receivableBase = baseCtvTotal;
        state.receivableLocked = true;
        state.totalReceivable = baseCtvTotal;
        if (!isQuickHotelMode()) {
          state.nonHotelSell = baseCtvTotal;
          nonHotelSellInput.value = formatVndNumberDots(baseCtvTotal);
        }
      }

      const primaryHotel = hotels[0] || {};
      const hotelName = String(primaryHotel.hotelName || q.hotelName || '').trim();
      const hotelId = String(primaryHotel.hotelId || primaryHotel.catalogHotelId || q.hotelId || '').trim();
      const fromDate = String(primaryHotel.fromDate || q.fromDate || '').slice(0, 10);
      const toDate = String(primaryHotel.toDate || q.toDate || '').slice(0, 10);
      if (fromDate) state.checkIn = fromDate;
      if (toDate) state.checkOut = toDate;
      if (Number.isFinite(Number(q.adults)) && Number(q.adults) > 0) setPaxCount('adults', Number(q.adults), 1);
      if (Number.isFinite(Number(q.children)) && Number(q.children) >= 0) {
        setPaxCount('children', Number(q.children), 0);
        if (q.childAges !== undefined || q.childAgesText !== undefined) {
          const toks = splitAgeTokens(normalizeChildAgesText(q.childAgesText ?? q.childAges ?? ''));
          state.childAgesList = Array.from({ length: state.children }, (_, i) => toks[i] || '');
          syncChildAgesFromList();
          renderDynamicAgeInputs();
        }
      }

      const qRooms = Array.isArray(primaryHotel.rooms) && primaryHotel.rooms.length
        ? primaryHotel.rooms
        : (Array.isArray(q.rooms) ? q.rooms : []);
      if (qRooms.length > 0) {
        state.bedSplitNotice = '';
        state.roomLines = qRooms.map((r) => makeRoomLine({
          roomName: r.roomName || r.name || '',
          qty: r.qty || r.rooms || 1,
          nights: currentStayNights(),
          bedType: r.bedType || 'Double',
          unitSell: r.ctvUnitPrice ?? r.baseUnitSell ?? r.unitSell
        }));
        state.roomName = state.roomLines[0]?.roomName || '';
        state.roomsCount = sumHotelRooms(state.roomLines);
      }
      if (state.receivableLocked) {
        for (const ln of state.roomLines) {
          if (!ln.sellSource) ln.sellSource = 'quote';
          ln.lockedKey = '';
        }
      }

      if (hotelName) {
        await ensureSuppliersLoaded();
        const nameFold = foldQuickVi(hotelName);
        const matchedSup = suppliersCache.find((s) => (
          (hotelId && String(s.catalogHotelId || s.facilityId || s.hotelId || '').trim().toLowerCase() === hotelId.toLowerCase())
          || foldQuickVi(s.name || s.supplierName || '') === nameFold
        ));
        if (matchedSup) {
          supplierSwitchSeq += 1;
          state._supplierSwitchSeq = supplierSwitchSeq;
          roomLoadSeq += 1;
          productLoadSeq += 1;
          voucherLoadSeq += 1;
          state.availableVouchers = [];
          state.selectedVouchers = [];
          draftVoucherCodeSet.clear();
          state.voucherPanelOpen = false;
          voucherPanel.hidden = true;
          state.verifiedSupplierEmail = '';
          state.verifiedSupplierCc = [];
          state.bookingEmail = '';
          state.supplierCcText = '';
          emailInput.value = '';
          supplierCcInput.value = '';
          state.selectedSupplier = matchedSup;
          state.supplierId = String(matchedSup.supplierId || matchedSup.id || matchedSup.supplierCode || matchedSup.code || '').trim();
          state.supplierCode = String(matchedSup.supplierCode || matchedSup.code || '').trim().toUpperCase();
          state.supplierFacilityId = String(matchedSup.catalogHotelId || matchedSup.facilityId || matchedSup.hotelId || hotelId);
          state.supplierName = String(matchedSup.name || matchedSup.supplierName || hotelName);
          supInput.value = state.supplierName;
          const info = extractVerifiedSupplierEmails(matchedSup);
          if (info.verified) {
            state.verifiedSupplierEmail = info.to;
            state.bookingEmail = info.to;
            state.verifiedSupplierCc = parseQuickSupplierCc(normalizeSupplierCcSemicolonT30(info.ccList, info.to), info.to);
            state.supplierCcText = state.verifiedSupplierCc.join('; ');
            emailInput.value = state.bookingEmail;
            supplierCcInput.value = state.supplierCcText;
          }
          updateEmailHint();
          updateSupplierMetaLine();
          syncSupplierClearBtn();
          renderAttachedVouchersBar();
          loadHotelRoomTypes(matchedSup, { clearStale: false });
          loadSupplierCatalogProducts(matchedSup);
          loadSupplierVouchers(state.supplierCode);
        } else {
          supplierSwitchSeq += 1;
          state._supplierSwitchSeq = supplierSwitchSeq;
          roomLoadSeq += 1;
          productLoadSeq += 1;
          voucherLoadSeq += 1;
          state.selectedSupplier = null;
          state.supplierId = '';
          state.supplierCode = '';
          state.verifiedSupplierEmail = '';
          state.verifiedSupplierCc = [];
          state.bookingEmail = '';
          state.supplierCcText = '';
          emailInput.value = '';
          supplierCcInput.value = '';
          state.availableVouchers = [];
          state.selectedVouchers = [];
          draftVoucherCodeSet.clear();
          state.supplierName = hotelName;
          state.supplierFacilityId = hotelId;
          supInput.value = hotelName;
          updateEmailHint();
          updateSupplierMetaLine();
          syncSupplierClearBtn();
          renderAttachedVouchersBar();
          loadHotelRoomTypes({ supplierName: hotelName, name: hotelName, facilityId: hotelId, catalogHotelId: hotelId }, { clearStale: false });
        }
      }

      mountPicker();
      renderHotelRoomLines();
      renderQuoteFeedback();
      resetSubmissionKey();
      schedulePriceLookup({ immediate: true });
      ctx.onToast?.(`Đã lấy dữ liệu từ báo giá ${quoteCode}.`, 'success');
    } catch (err) {
      if (!destroyed) showError(err?.message || `Không tìm thấy mã báo giá ${rawCode}.`);
    } finally {
      if (!destroyed) {
        findCodeBtn.disabled = false;
        findCodeBtn.textContent = 'Tìm mã';
      }
    }
  }

  function renderExistFeedback() {
    existFeedback.innerHTML = '';
    let hasContent = false;
    if (state.attachLater) {
      const info = mkEl('div', 'ops-alert ops-alert-blue', 'Đã có mã, điền sau — chưa cấp mã, lưu tại Đơn hàng > Chờ gắn đơn.');
      info.setAttribute('data-existing-state', 'pending-attach');
      info.style.marginBottom = '0';
      existFeedback.appendChild(info);
      hasContent = true;
    } else if (existUi.loading) {
      existFeedback.appendChild(mkEl('div', 'ops-help', 'Đang tìm đơn...'));
      hasContent = true;
    } else if (existUi.error) {
      const err = mkEl('div', 'ops-alert ops-alert-red', existUi.error);
      err.setAttribute('data-existing-state', 'error');
      err.style.marginBottom = '0';
      existFeedback.appendChild(err);
      hasContent = true;
    } else if (state.linkedOrder) {
      hasContent = true;
      const ord = state.linkedOrder;
      const headRow = mkEl('div', 'ops-alert ops-alert-blue');
      headRow.setAttribute('data-existing-state', 'linked');
      headRow.style.marginBottom = '0';
      headRow.style.display = 'flex';
      headRow.style.flexWrap = 'wrap';
      headRow.style.alignItems = 'center';
      headRow.style.gap = '8px';
      const clearBtn = mkEl('button', 'ops-btn ops-btn-outline ops-btn-sm', 'Bỏ chọn đơn');
      clearBtn.type = 'button';
      clearBtn.setAttribute('data-action', 'clear-linked-order');
      clearBtn.style.marginLeft = 'auto';
      clearBtn.addEventListener('click', () => {
        clearLinkedOrder();
        state.existingLookupText = '';
        unifiedCodeInput.value = '';
        existUi.error = '';
        resetSubmissionKey();
        renderExistFeedback();
        syncActionUi();
      });
      headRow.append(
        mkEl('strong', '', ord.orderCode || state.existingOrderCode),
        mkEl('span', '', [ord.guestRepName ? `Khách: ${ord.guestRepName}` : '', ord.ctvName ? `CTV/Đại lý: ${ord.ctvName}` : ''].filter(Boolean).join(' · ')),
        clearBtn
      );
      existFeedback.appendChild(headRow);

      const cand = eligibleLinkedItems();
      if (!cand.length) {
        existFeedback.appendChild(mkEl('div', 'ops-alert ops-alert-amber', 'Đơn này chưa có dịch vụ nào để soạn email. Mở chi tiết đơn để thêm dịch vụ trước.'));
        const openBtn = mkEl('button', 'ops-btn ops-btn-outline ops-btn-sm', 'Mở chi tiết đơn');
        openBtn.type = 'button';
        openBtn.style.alignSelf = 'flex-start';
        openBtn.addEventListener('click', () => {
          if (typeof ctx.onOpenOrderDetail === 'function') ctx.onOpenOrderDetail(ord.orderCode);
        });
        existFeedback.appendChild(openBtn);
      } else {
        existFeedback.appendChild(mkEl('div', 'ops-help', 'Chọn dịch vụ cần soạn email:'));
        const listWrap = mkEl('div');
        listWrap.setAttribute('data-linked-items', 'true');
        listWrap.style.display = 'flex';
        listWrap.style.flexDirection = 'column';
        listWrap.style.gap = '4px';
        for (const it of cand) {
          const row = mkEl('label');
          row.style.display = 'flex';
          row.style.alignItems = 'flex-start';
          row.style.gap = '8px';
          row.style.padding = '6px 8px';
          row.style.border = '1px solid #E2E8F0';
          row.style.borderRadius = '8px';
          row.style.fontSize = '13px';
          row.style.cursor = 'pointer';
          const radio = doc.createElement('input');
          radio.type = 'radio';
          radio.name = 'quick-linked-item';
          radio.value = it.itemId;
          radio.checked = state.linkedItemId === it.itemId;
          radio.setAttribute('data-linked-item-id', it.itemId);
          radio.addEventListener('change', () => {
            state.linkedItemId = it.itemId;
            showError('');
            resetSubmissionKey();
          });
          const dateTxt = it.checkIn ? ` · ${fmtIsoVi(it.checkIn)}${it.checkOut && it.checkOut !== it.checkIn ? ` \u2192 ${fmtIsoVi(it.checkOut)}` : ''}` : '';
          const roomTxt = it.roomsCount ? ` · ${it.roomsCount} phòng` : '';
          const codTxt = it.supplierCodeRef ? ` · CODE ${it.supplierCodeRef}` : '';
          row.append(radio, mkEl('span', '', `${it.supplierName || it.title || 'Dịch vụ'}${dateTxt}${roomTxt}${codTxt}`));
          listWrap.appendChild(row);
        }
        existFeedback.appendChild(listWrap);
      }
    }
    existFeedback.hidden = !hasContent || Boolean(state.savedSuccess);
    syncTopFeedbackStackVisibility();
  }

  async function loadLinkedOrder(rawCode) {
    const code = String(rawCode || '').trim().toUpperCase();
    const seq = ++existSearchSeq;
    clearLinkedOrder();
    existUi.loading = true;
    existUi.error = '';
    closeExistDropdown();
    renderExistFeedback();
    syncActionUi();
    try {
      const res = await ctx.client.getOrderDetail(code);
      if (destroyed || seq !== existSearchSeq) return;
      const ord = res?.order || res?.data?.order || null;
      if (!ord || !String(ord.orderCode || '').trim()) throw Object.assign(new Error('NOT_FOUND'), { status: 404 });
      const ordStatus = String(ord.status || '').toLowerCase();
      if (ord.isLocked === true || ord.isDeleted === true || ordStatus === 'cancelled' || ordStatus === 'deleted') {
        existUi.loading = false;
        existUi.error = `Đơn ${code} đang khóa hoặc đã hủy/xóa, không thể soạn email vào đơn này.`;
        renderExistFeedback();
        syncActionUi();
        return;
      }
      const rawItems = Array.isArray(res?.items) ? res.items : (Array.isArray(res?.orderItems) ? res.orderItems : []);
      state.linkedOrder = ord;
      state.linkedItems = rawItems.map((it, i) => ({
        ...it,
        itemId: it.itemId || it.id || `item_${String(i + 1).padStart(2, '0')}`
      }));
      state.existingOrderCode = String(ord.orderCode).trim().toUpperCase();
      unifiedCodeInput.value = state.existingOrderCode;
      state.existingLookupText = state.existingOrderCode;
      const cand = eligibleLinkedItems();
      if (cand.length === 1) state.linkedItemId = cand[0].itemId;
      existUi.loading = false;
      resetSubmissionKey();
    } catch (err) {
      if (destroyed || seq !== existSearchSeq) return;
      existUi.loading = false;
      const errCode = String(err?.code || err?.payload?.error || '').toUpperCase();
      const notFound = err?.status === 404 || /NOT_FOUND/.test(errCode) || /NOT_FOUND/i.test(String(err?.message || ''));
      existUi.error = notFound
        ? `Không tìm thấy đơn ${code}. Kiểm tra lại mã hoặc xóa ô này để tạo đơn mới.`
        : `Không kiểm tra được đơn ${code}: ${err?.message || 'lỗi kết nối'}.`;
    }
    renderExistFeedback();
    syncActionUi();
  }

  function renderExistDropdown(rows, queryText) {
    existDropdown.innerHTML = '';
    if (!rows.length) {
      const empty = mkEl('div', 'ops-combo-item');
      empty.appendChild(mkEl('span', 'ops-combo-meta', `Chưa có đơn khớp "${queryText}". Xóa ô này nếu muốn tạo đơn mới.`));
      existDropdown.appendChild(empty);
      existDropdown.hidden = false;
      return;
    }
    for (const row of rows) {
      const btn = mkEl('button', 'ops-combo-item');
      btn.type = 'button';
      btn.setAttribute('data-order-code', row.orderCode);
      btn.appendChild(mkEl('span', 'ops-combo-title', row.orderCode));
      const dateTxt = row.checkIn ? `${fmtIsoVi(row.checkIn)}${row.checkOut && row.checkOut !== row.checkIn ? ` \u2192 ${fmtIsoVi(row.checkOut)}` : ''}` : '';
      btn.appendChild(mkEl('span', 'ops-combo-meta', [row.guestRepName, row.primaryServiceName || row.supplierName, dateTxt].filter(Boolean).join(' · ')));
      btn.addEventListener('click', () => loadLinkedOrder(row.orderCode));
      existDropdown.appendChild(btn);
    }
    existDropdown.hidden = false;
  }

  async function runExistSearch(raw) {
    const upper = String(raw || '').trim().toUpperCase().replace(/\s+/g, '');
    if (QUOTE_CODE_RE.test(upper)) {
      await handleLookupQuoteCode(upper);
      return;
    }
    if (ORDER_CODE_RE.test(upper)) {
      await loadLinkedOrder(upper);
      return;
    }
    const seq = ++existSearchSeq;
    const dateIso = parseStayDateText(raw);
    if (!dateIso && String(raw).trim().length < 2) return;
    if (!ctx.client || typeof ctx.client.listOrders !== 'function') return;
    existUi.loading = true;
    existUi.error = '';
    renderExistFeedback();
    try {
      const filter = { q: dateIso ? '' : String(raw).trim(), limit: 12 };
      if (dateIso) {
        filter.checkInFrom = dateIso;
        filter.checkInTo = dateIso;
        filter.dateFrom = dateIso;
        filter.dateTo = dateIso;
      }
      const res = await ctx.client.listOrders(filter);
      if (destroyed || seq !== existSearchSeq) return;
      const rawList = res?.orders || res?.items || res?.rows || [];
      const rows = (Array.isArray(rawList) ? rawList : [])
        .filter((o) => o && o.orderCode && o.isDeleted !== true && String(o.status || '').toLowerCase() !== 'cancelled')
        .slice(0, 12)
        .map((o) => ({
          orderCode: String(o.orderCode).trim().toUpperCase(),
          guestRepName: String(o.guestRepName || '').trim(),
          primaryServiceName: String(o.primaryServiceName || o.supplierName || '').trim(),
          checkIn: String(o.hotelCheckInMin || o.checkIn || '').slice(0, 10),
          checkOut: String(o.hotelCheckOutMax || o.checkOut || '').slice(0, 10)
        }));
      existUi.loading = false;
      renderExistFeedback();
      renderExistDropdown(rows, String(raw).trim());
    } catch (err) {
      if (destroyed || seq !== existSearchSeq) return;
      existUi.loading = false;
      existUi.error = `Không tìm được đơn: ${err?.message || 'lỗi kết nối'}.`;
      renderExistFeedback();
    }
  }

  unifiedCodeInput.addEventListener('input', () => {
    const raw = unifiedCodeInput.value.trim();
    state.existingLookupText = raw;
    clearLinkedOrder();
    existSearchSeq += 1;
    existUi.error = '';
    existUi.loading = false;
    resetSubmissionKey();
    clearTimeout(existSearchTimer);
    closeExistDropdown();
    renderExistFeedback();
    syncActionUi();
    if (!raw || QUOTE_CODE_RE.test(raw.toUpperCase())) return;
    existSearchTimer = setTimeout(() => runExistSearch(raw), 280);
  });

  unifiedCodeInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      runExistSearch(unifiedCodeInput.value);
    }
  });

  findCodeBtn.addEventListener('click', () => {
    const raw = unifiedCodeInput.value.trim();
    if (!raw) {
      ctx.onToast?.('Vui lòng nhập mã đơn (TIMESBK...) hoặc mã báo giá (BG...).', 'warn');
      unifiedCodeInput.focus();
      return;
    }
    runExistSearch(raw);
  });

  attachCheck.addEventListener('change', () => {
    state.attachLater = attachCheck.checked;
    clearTimeout(existSearchTimer);
    existSearchSeq += 1;
    existUi.loading = false;
    existUi.error = '';
    if (state.attachLater) {
      clearLinkedOrder();
      state.existingLookupText = '';
      unifiedCodeInput.value = '';
      closeExistDropdown();
    }
    unifiedCodeInput.disabled = state.attachLater || isPersonaReadOnly;
    findCodeBtn.disabled = state.attachLater || isPersonaReadOnly;
    showError('');
    resetSubmissionKey();
    renderExistFeedback();
    syncActionUi();
  });

  function confirmPendingAttachSend(info) {
    return new Promise((resolve) => {
      const backdrop = mkEl('div');
      backdrop.setAttribute('data-pending-attach-confirm', 'true');
      backdrop.setAttribute('role', 'dialog');
      backdrop.setAttribute('aria-modal', 'true');
      backdrop.style.position = 'fixed';
      backdrop.style.inset = '0';
      backdrop.style.zIndex = '1200';
      backdrop.style.display = 'flex';
      backdrop.style.alignItems = 'center';
      backdrop.style.justifyContent = 'center';
      backdrop.style.padding = '16px';
      backdrop.style.background = 'rgba(15, 23, 42, 0.45)';
      const box = mkEl('div', 'ops-card');
      box.style.width = '100%';
      box.style.maxWidth = '460px';
      box.style.background = '#FFFFFF';
      box.style.display = 'flex';
      box.style.flexDirection = 'column';
      box.style.gap = '10px';
      box.appendChild(mkEl('h3', 'ops-od-block-title', 'Gửi email NCC (Chờ gắn đơn)'));
      for (const ln of [
        `Tới: ${info.to}`,
        info.cc.length ? `CC: ${info.cc.join('; ')}` : '',
        `Nhà cung cấp: ${info.supplierName}`,
        `Khách nhận phòng: ${info.guestRepName}`,
        info.stayText ? `Ngày ở: ${info.stayText}` : '',
        info.roomText ? `Phòng: ${info.roomText}` : ''
      ].filter(Boolean)) {
        box.appendChild(mkEl('div', '', ln));
      }
      box.appendChild(mkEl('div', 'ops-help', 'Không tạo mã TIMESBK. Luồng thư được lưu ở Đơn hàng > Chờ gắn đơn để gắn vào đơn sau.'));
      const acts = mkEl('div');
      acts.style.display = 'flex';
      acts.style.justifyContent = 'flex-end';
      acts.style.gap = '8px';
      const cancelBtn = mkEl('button', 'ops-btn ops-btn-outline ops-btn-sm', 'Hủy');
      cancelBtn.type = 'button';
      const okBtn = mkEl('button', 'ops-btn ops-btn-primary ops-btn-sm', 'Gửi email');
      okBtn.type = 'button';
      okBtn.setAttribute('data-action', 'confirm-pending-attach-send');
      const finish = (val) => {
        if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
        activeConfirmEl = null;
        resolve(val);
      };
      cancelBtn.addEventListener('click', () => finish(false));
      okBtn.addEventListener('click', () => finish(true));
      backdrop.addEventListener('click', (ev) => {
        if (ev.target === backdrop) finish(false);
      });
      acts.append(cancelBtn, okBtn);
      box.appendChild(acts);
      backdrop.appendChild(box);
      (doc.body || hostEl).appendChild(backdrop);
      activeConfirmEl = { el: backdrop, cancel: () => finish(false) };
    });
  }

  async function copyTextToClipboard(text) {
    try {
      const nav = globalThis.navigator;
      if (nav && nav.clipboard && typeof nav.clipboard.writeText === 'function') {
        await nav.clipboard.writeText(text);
        return true;
      }
    } catch (_) { /* fall through */ }
    try {
      const ta = doc.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', 'true');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      (doc.body || hostEl).appendChild(ta);
      ta.select();
      const ok = typeof doc.execCommand === 'function' ? doc.execCommand('copy') : false;
      if (ta.parentNode) ta.parentNode.removeChild(ta);
      return Boolean(ok);
    } catch (_) {
      return false;
    }
  }

  function renderSavedSuccess() {
    savedBox.innerHTML = '';
    const sv = state.savedSuccess;
    const isSaved = Boolean(sv);
    savedBox.hidden = !isSaved;
    if (!isSaved) {
      renderExistFeedback();
      syncTopFeedbackStackVisibility();
      return;
    }
    existFeedback.hidden = true;
    syncTopFeedbackStackVisibility();
    const codeLabel = mkEl('div', 'ops-label', 'Mã nội bộ');
    const codeEl = mkEl('strong', '', sv.orderCode || 'Đã lưu');
    codeEl.setAttribute('data-saved-order-code', 'true');
    codeEl.style.display = 'block';
    codeEl.style.fontSize = '20px';
    codeEl.style.letterSpacing = '0.02em';
    const createdDateStr = sv.createdDateVn || state.createdDateVn || '';
    const savedCreatedEl = createdDateStr ? mkEl('div', 'ops-help', `Ngày tạo: ${formatQuickDateVi(createdDateStr)}`) : null;
    if (savedCreatedEl) savedCreatedEl.setAttribute('data-saved-created-date-vn', 'true');

    const acts = mkEl('div');
    acts.style.display = 'flex';
    acts.style.flexWrap = 'wrap';
    acts.style.gap = '8px';
    acts.style.marginTop = '8px';
    const mkAct = (text, action) => {
      const b = mkEl('button', 'ops-btn ops-btn-outline ops-btn-sm', text);
      b.type = 'button';
      b.setAttribute('data-action', action);
      b.style.minHeight = '40px';
      b.style.flex = '1 1 auto';
      return b;
    };
    const copyBtn = mkAct('Sao chép', 'copy-order-code');
    const qrBtn = mkAct('Tạo QR', 'open-quick-order-qr');
    const openBtn = mkAct('Mở chi tiết', 'open-saved-order');
    const newBtn = mkAct('Tạo đơn mới', 'new-order');
    newBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';

    const svIsPendingPrice = String(sv.pricingStatus || '').trim().toUpperCase() === 'PENDING_PRICE'
      || sv.totalReceivable === null
      || sv.totalReceivable === undefined
      || (Number(sv.totalReceivable) || 0) <= 0;
    const svQrOrder = {
      orderCode: sv.orderCode,
      pricingStatus: sv.pricingStatus || (svIsPendingPrice ? 'PENDING_PRICE' : ''),
      totalReceivable: svIsPendingPrice ? null : Math.max(0, Math.round(Number(sv.totalReceivable) || 0)),
      actualReceived: sv.actualReceived !== undefined && sv.actualReceived !== null
        ? Math.max(0, Math.round(Number(sv.actualReceived) || 0))
        : (svIsPendingPrice ? 0 : Math.max(0, Math.round(Number(sv.totalReceivable) || 0) - (Number(sv.remainingReceivable) || 0))),
      remainingReceivable: svIsPendingPrice ? 0 : Math.max(0, Math.round(Number(sv.remainingReceivable) || 0)),
      customerType: resolveQuickPayloadCustomerType()
    };
    const svQrElig = canOpenOrderPaymentQrUi(svQrOrder, { allowOverRemaining: false });
    copyBtn.disabled = !sv.orderCode;
    qrBtn.disabled = !svQrElig.ok;
    qrBtn.title = svQrElig.ok
      ? `Tạo mã QR thanh toán cho đơn ${sv.orderCode}`
      : svQrElig.message;
    openBtn.disabled = !sv.orderCode;
    copyBtn.addEventListener('click', async () => {
      const ok = await copyTextToClipboard(sv.orderCode);
      if (destroyed) return;
      ctx.onToast?.(ok ? `Đã sao chép mã ${sv.orderCode}.` : 'Không sao chép được, vui lòng chép thủ công.', ok ? 'success' : 'warn');
    });
    qrBtn.addEventListener('click', () => {
      if (!svQrElig.ok) {
        ctx.onToast?.(svQrElig.message, 'warn');
        return;
      }
      openOrToggleQuickInlineQr({ forceOpen: false });
    });
    openBtn.addEventListener('click', () => {
      if (typeof ctx.onOpenOrderDetail === 'function') ctx.onOpenOrderDetail(sv.orderCode);
      else if (typeof ctx.navigate === 'function') ctx.navigate('order-detail', { orderCode: sv.orderCode });
    });
    newBtn.addEventListener('click', () => {
      if (typeof hooks.onResetForNewOrder === 'function') {
        hooks.onResetForNewOrder({ orderType: state.orderType, serviceType: state.orderType === 'RETAIL_SERVICE' ? state.serviceType : undefined });
      }
    });
    acts.append(copyBtn, qrBtn, openBtn, newBtn);
    if (savedCreatedEl) savedBox.append(codeLabel, codeEl, savedCreatedEl, acts);
    else savedBox.append(codeLabel, codeEl, acts);
  }

  function showPendingAttachDone(res) {
    pendingDoneBox.innerHTML = '';
    pendingDoneBox.hidden = false;
    syncTopFeedbackStackVisibility();
    const simulated = res?.simulated === true || res?.deliveryMode === 'PILOT_SIMULATED';
    const msg = mkEl('div', '', `${simulated ? 'Đã mô phỏng gửi email (Pilot) và lưu' : 'Đã gửi email tới NCC và lưu'} vào mục "Chờ gắn đơn" trong Đơn hàng.`);
    const acts = mkEl('div');
    acts.style.display = 'flex';
    acts.style.flexWrap = 'wrap';
    acts.style.gap = '8px';
    acts.style.marginTop = '8px';
    const openBtn = mkEl('button', 'ops-btn ops-btn-primary ops-btn-sm', 'Mở Chờ gắn đơn');
    openBtn.type = 'button';
    openBtn.setAttribute('data-action', 'open-pending-attach-list');
    openBtn.addEventListener('click', () => {
      if (typeof ctx.navigate === 'function') ctx.navigate('orders', { orderType: 'PENDING_ATTACH' });
      else if (typeof ctx.onNavigate === 'function') ctx.onNavigate('orders', { orderType: 'PENDING_ATTACH' });
    });
    const againBtn = mkEl('button', 'ops-btn ops-btn-outline ops-btn-sm', 'Soạn luồng khác');
    againBtn.type = 'button';
    againBtn.addEventListener('click', () => {
      pendingDoneBox.hidden = true;
      syncTopFeedbackStackVisibility();
      lastPendingSentFp = '';
      resetSubmissionKey();
    });
    acts.append(openBtn, againBtn);
    pendingDoneBox.append(msg, acts);
  }

  // ---------------------------------------------------------------------------
  // 10. Tab & Date Picker Synchronization
  // ---------------------------------------------------------------------------
  function syncTabUi() {
    const tabMeta = ORDER_TABS.find((t) => t.id === state.orderType) || ORDER_TABS[0];
    eyebrow.textContent = tabMeta.eyebrow;
    for (const [id, btn] of tabButtons.entries()) {
      const active = id === state.orderType;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }
    if (QUICK_SERVICE_TYPES.some((st) => st.value === state.serviceType)) {
      serviceTypeSelect.value = state.serviceType;
    }
    const isHotel = isQuickHotelMode();
    const isTicketMode = isQuickTicketMode();
    tourGroupRow.hidden = state.orderType !== 'TOUR_GROUP';
    hotelRoomsSection.hidden = !isHotel;
    quickTicketSection.hidden = !isTicketMode;
    nonHotelWrap.hidden = isHotel || isTicketMode;
    nightsBadge.hidden = isSingleDateOrder();

    const activeSvcMeta = QUICK_SERVICE_TYPES.find((st) => st.value === state.serviceType);
    if (isHotel) {
      serviceCardTitleText.textContent = 'Khách sạn';
      setLabelWithRequired(doc, supLabel, 'Nhà cung cấp', true);
      setLabelWithRequired(doc, dateLabel, 'Nhận phòng \u2192 Trả phòng', true);
    } else if (state.orderType === 'TOUR_GROUP') {
      serviceCardTitleText.textContent = activeSvcMeta?.label || 'Tour';
      setLabelWithRequired(doc, supLabel, 'Nhà cung cấp chính / Landtour', true);
      setLabelWithRequired(doc, dateLabel, 'Ngày đi \u2192 Ngày về', true);
      nonHotelDescLabel.textContent = 'Gói / Hạng dịch vụ';
      nonHotelDescInput.placeholder = 'VD: Tour 3N2Đ tiêu chuẩn 4 sao';
    } else {
      serviceCardTitleText.textContent = activeSvcMeta?.label || 'Dịch vụ lẻ';
      setLabelWithRequired(doc, supLabel, 'Nhà cung cấp', true);
      setLabelWithRequired(doc, dateLabel, state.serviceType === 'flight' ? 'Ngày bay' : 'Ngày sử dụng', true);
      nonHotelDescLabel.textContent = 'Mô tả dịch vụ / chặng';
      nonHotelDescInput.placeholder = state.serviceType === 'flight' ? 'VD: HAN – DAD · Khứ hồi (chỉ lưu trên đơn)' : 'VD: Xe 16 chỗ đón sân bay (chỉ lưu trên đơn)';
    }
    updateSupplierMetaLine();
    syncSupplierClearBtn();
    renderHotelRoomLines();
    renderQuickTicketSection();
    syncInlineActionsBar();
    syncFinancialUi();
  }

  function isSingleDateOrder() {
    return !isQuickHotelMode() && state.orderType !== 'TOUR_GROUP' && ['flight', 'ticket', 'restaurant', 'voucher', 'ticket_series'].includes(state.serviceType);
  }

  function currentStayNights() {
    if (isSingleDateOrder()) return 1;
    return Math.max(1, diffCalendarNights(state.checkIn, state.checkOut) || 1);
  }

  function syncRoomLinesNights() {
    const n = currentStayNights();
    for (const ln of state.roomLines) {
      if (ln.nightsDirty !== true) {
        ln.nights = n;
        ln.nightsRaw = String(n);
        ln.nightsInvalid = false;
        ln.nightsError = '';
        const ui = lineSellUi.get(ln);
        if (ui?.nightsInput) ui.nightsInput.value = String(n);
      }
    }
    nightsBadge.textContent = `${n} đêm`;
    nightsBadge.hidden = isSingleDateOrder();
    dateField.setAttribute('data-quick-nights', String(n));
    dateField.setAttribute('data-check-in', state.checkIn || '');
    dateField.setAttribute('data-check-out', state.checkOut || '');
  }

  function mountPicker() {
    if (drpInstance) {
      drpInstance.destroy();
      drpInstance = null;
    }
    dateHost.innerHTML = '';
    const isSingle = isSingleDateOrder();
    drpInstance = mountDateRangePicker(dateHost, {
      doc,
      singleDate: isSingle,
      fromDate: state.checkIn,
      toDate: isSingle ? state.checkIn : state.checkOut,
      onChange: (range) => {
        const nextFrom = String(range?.fromDate || '').trim();
        const nextTo = isSingle ? nextFrom : String(range?.toDate || '').trim();
        state.checkIn = nextFrom;
        state.checkOut = nextTo;
        for (const ln of state.roomLines) {
          ln.netManualOverride = false;
          ln.netScopeKey = '';
          ln.stayTotalCtvPerRoom = null;
          ln.stayTotalNetPerRoom = null;
        }
        state.ticketScopeKey = '';
        for (const tln of state.ticketLines) {
          tln.netManualOverride = false;
          tln.netScopeKey = '';
        }
        syncRoomLinesNights();
        resetSubmissionKey();
        renderChildAgesFeedback();
        schedulePriceLookup();
        if (isQuickHotelMode()) loadQuickHotelNetPricing();
        else if (isQuickTicketMode()) loadQuickTicketPricing();
      }
    });
    const synced = drpInstance.getRange();
    if (synced.fromDate) state.checkIn = synced.fromDate;
    state.checkOut = isSingle ? (synced.fromDate || state.checkIn) : (synced.toDate || '');
    syncRoomLinesNights();
  }

  async function ensureSuppliersLoaded() {
    if (suppliersCache.length) return suppliersCache;
    if (!ctx?.client || typeof ctx.client.listSuppliers !== 'function') return suppliersCache;
    try {
      const res = await ctx.client.listSuppliers({ limit: 500, forOrderCreate: true });
      const rawList = Array.isArray(res?.suppliers) ? res.suppliers : (Array.isArray(res?.items) ? res.items : []);
      const list = filterOrderCreateSuppliersList(rawList);
      suppliersCache = list;
      if (ctx.state) ctx.state.suppliersCache = list;
    } catch {
      suppliersCache = [];
    }
    return suppliersCache;
  }

  const onOutsideClick = (ev) => {
    if (!guestNameField.contains(ev.target)) custDropdown.hidden = true;
    if (!retailField.contains(ev.target)) retailDropdown.hidden = true;
    if (!ctvField.contains(ev.target)) partnerDropdown.hidden = true;
    if (!codeInputWrap.contains(ev.target)) existDropdown.hidden = true;
    if (!supField.contains(ev.target)) supDropdown.hidden = true;
  };
  doc.addEventListener('click', onOutsideClick);

  // ---------------------------------------------------------------------------
  // 11. Submit Order (with [6.1] Strict Catalog Supplier & [6.2] Supplier Vouchers)
  // ---------------------------------------------------------------------------
  async function submitOrder({ openEmailAfter, stayForInlineQr = false }) {
    if (state.submitting) return { ok: false };
    showError('');

    const linkMode = getLinkMode();
    if (linkMode === 'A') {
      if (!state.linkedOrder || !state.existingOrderCode) {
        showError('Chưa chọn được đơn có sẵn. Dán lại mã TIMESBK hoặc chọn một đơn trong gợi ý.');
        unifiedCodeInput.focus();
        return;
      }
      const linkedItem = (state.linkedItems || []).find((it) => it.itemId === state.linkedItemId);
      if (!linkedItem) {
        showError('Vui lòng chọn dịch vụ trong đơn để soạn email.');
        return;
      }
      const linkedSt = String(linkedItem.itemStatus || 'draft_unsent');
      const threadMode = linkedSt === 'waiting_supplier' || linkedSt === 'confirmed' || linkedSt === 'completed';
      ctx.onToast?.(`Mở email cho dịch vụ trong đơn ${state.existingOrderCode}.`, 'info');
      const linkedRawTotal = state.linkedOrder?.totalReceivable;
      const linkedPricingStatus = String(state.linkedOrder?.pricingStatus || '').trim().toUpperCase()
        || (linkedRawTotal === null ? 'PENDING_PRICE' : '');
      const linkedTotalReceivable = linkedPricingStatus === 'PENDING_PRICE' || linkedRawTotal === null
        ? null
        : (linkedRawTotal === undefined ? 0 : Math.max(0, Math.round(Number(linkedRawTotal) || 0)));
      const linkedActualReceived = Math.max(0, Math.round(Number(state.linkedOrder?.actualReceived) || 0));
      const linkedRemainingReceivable = linkedTotalReceivable === null
        ? 0
        : Math.max(0, Math.round(Number(state.linkedOrder?.remainingReceivable ?? (linkedTotalReceivable - linkedActualReceived)) || 0));
      ctx.onOpenEmailPreview?.({
        orderCode: state.existingOrderCode,
        itemId: linkedItem.itemId,
        items: state.linkedItems,
        itemStatus: linkedSt,
        mode: threadMode ? 'thread' : 'compose',
        urgent: state.urgent,
        customNote: String(linkedItem.supplierNote || '').trim(),
        returnTo: 'order-detail',
        fromQuickOrder: true,
        pendingAttach: false,
        pricingStatus: linkedPricingStatus,
        totalReceivable: linkedTotalReceivable,
        actualReceived: linkedActualReceived,
        remainingReceivable: linkedRemainingReceivable
      });
      return;
    }

    if (linkMode === 'B' && state.existingLookupText && !state.sourceQuoteCode) {
      showError(existUi.error || 'Ô "Mã đơn / Mã báo giá" chưa chọn được đơn. Chọn một đơn trong gợi ý hoặc xóa ô này để tạo đơn mới.');
      unifiedCodeInput.focus();
      return;
    }

    // [6.1] Strictly require real catalog supplier from ops_suppliers for main/group services
    const requiresCatalogSup = isCatalogSupplierRequired(state.serviceType);
    const supplierName = String(state.selectedSupplier?.name || state.selectedSupplier?.supplierName || supInput.value || state.supplierName || '').trim();
    if (!supplierName && !state.supplierCode) {
      showError('Vui lòng chọn Khách sạn / nhà cung cấp có thật trong danh mục (liên hệ Phòng Sản phẩm nếu thiếu NCC).');
      supInput.focus();
      return;
    }
    if (requiresCatalogSup && !state.supplierCode) {
      showError(MISSING_CATALOG_SUPPLIER_MSG);
      supInput.focus();
      return;
    }

    const guestRepName = guestNameInput.value.trim();
    if (!guestRepName) {
      showError('Vui lòng nhập tên Khách nhận phòng (*).');
      guestNameInput.focus();
      return;
    }
    const cleanCustomerSource = normalizeStrictOrderCustomerSourceKey(state.customerSource);
    if (!cleanCustomerSource) {
      showError(state.customerSourceMissing ? MISSING_CUSTOMER_SOURCE_REMINDER : 'Vui lòng chọn Nguồn khách hàng (*).');
      customerSourceSelect.focus();
      return;
    }
    if (state.customerMode === 'CTV_AGENCY' && !ctvInput.value.trim() && !state.ctvUnidentified) {
      showError('Vui lòng chọn Khách hàng CTV/Đại lý (*).');
      ctvInput.focus();
      return;
    }

    const isSingleDate = isSingleDateOrder();
    if (drpInstance && typeof drpInstance.getRange === 'function') {
      const committed = drpInstance.getRange();
      if (committed.fromDate) state.checkIn = committed.fromDate;
      state.checkOut = isSingleDate ? (committed.fromDate || state.checkIn) : (committed.toDate || '');
    }
    syncRoomLinesNights();
    if (!state.checkIn) {
      showError('Vui lòng chọn ngày nhận phòng / ngày sử dụng.');
      return;
    }
    if (!isSingleDate && (state.serviceType === 'hotel' || state.orderType === 'TOUR_GROUP')) {
      if (!state.checkOut || diffCalendarNights(state.checkIn, state.checkOut) <= 0) {
        showError('Vui lòng chọn ngày trả phòng sau ngày nhận phòng.');
        return;
      }
    }
    if (hasInvalidRoomNights()) {
      showError('Số đêm phải là số nguyên lớn hơn 0. Vui lòng kiểm tra lại ô Số đêm.');
      return;
    }
    if (hasInvalidRoomQty()) {
      showError('Số phòng phải là số nguyên lớn hơn 0. Vui lòng kiểm tra lại ô Số phòng.');
      return;
    }
    for (let eIdx = 0; eIdx < state.extraServices.length; eIdx += 1) {
      const es = state.extraServices[eIdx];
      const esLabel = `Dịch vụ #${eIdx + 2}`;
      const esSupName = String(es.selectedSupplier?.name || es.selectedSupplier?.supplierName || es.supplierName || '').trim();
      if (!esSupName && !es.supplierCode) {
        showError(`${esLabel}: Vui lòng chọn Nhà cung cấp trong danh mục.`);
        return;
      }
      if (isCatalogSupplierRequired(es.serviceType) && !es.supplierCode) {
        showError(`${esLabel}: ${MISSING_CATALOG_SUPPLIER_MSG}`);
        return;
      }
      if (!es.checkIn) {
        showError(`${esLabel}: Vui lòng chọn ngày nhận phòng / ngày sử dụng.`);
        return;
      }
      if (es.serviceType === 'hotel' && (!es.checkOut || diffCalendarNights(es.checkIn, es.checkOut) <= 0)) {
        showError(`${esLabel}: Vui lòng chọn ngày trả phòng sau ngày nhận phòng.`);
        return;
      }
    }
    if (isQuickHotelMode()) {
      for (const ln of state.roomLines) {
        const bedCheck = validateBedConfigsSum(ln);
        if (!bedCheck.ok) {
          showError(bedCheck.error || 'Tổng phân bổ loại giường chưa khớp tổng số phòng.');
          return;
        }
      }
    }

    const childEval = renderChildAgesFeedback();
    if (state.children > 0 && state.childAgesRaw && !childEval.ok) {
      showError(childEval.errors[0] || 'Tuổi trẻ em chưa hợp lệ.');
      return;
    }

    state.submitting = true;
    try {
      await flushPriceLookup();
    } finally {
      state.submitting = false;
    }
    if (destroyed) return;

    if (isQuickHotelMode()) {
      const badSell = state.roomLines.find((ln) => ln.sellInvalid === true);
      if (badSell) {
        showError('Giá bán ở bảng phòng chưa hợp lệ (cần số nguyên VND lớn hơn 0đ).');
        lineSellUi.get(badSell)?.sellInput.focus();
        return;
      }
      const badNet = state.roomLines.find((ln) => ln.netInvalid === true);
      if (badNet) {
        showError('NET / đêm chưa hợp lệ (cần số nguyên VND).');
        lineSellUi.get(badNet)?.netInput.focus();
        return;
      }
    } else if (state.nonHotelSellInvalid) {
      showError('Giá bán dịch vụ không đúng định dạng số nguyên VND.');
      nonHotelSellInput.focus();
      return;
    } else if (state.nonHotelNetInvalid) {
      showError('NET dịch vụ không đúng định dạng số nguyên VND.');
      nonHotelNetInput.focus();
      return;
    }

    const fin = syncFinancialUi();
    const nights = state.serviceType === 'hotel' || state.orderType === 'TOUR_GROUP'
      ? Math.max(1, diffCalendarNights(state.checkIn, state.checkOut) || 1)
      : 1;
    const manualEmail = emailInput.value.trim().toLowerCase();
    const bookingEmailOverride = manualEmail && manualEmail !== state.verifiedSupplierEmail.toLowerCase() ? manualEmail : '';
    const supplierCc = parseQuickSupplierCc(supplierCcInput.value, manualEmail || state.verifiedSupplierEmail);

    const fp = computeFormFingerprint();
    if (!activeIdempotencyKey || (!state.savedSuccess && activeFingerprint !== fp)) {
      activeIdempotencyKey = generateAttemptIdempotencyKey();
      activeFingerprint = fp;
    }

    const isPartnerMode = state.customerMode === 'CTV_AGENCY';
    const payloadCustomerType = resolveQuickPayloadCustomerType();
    const cleanPartnerName = isPartnerMode
      ? (state.ctvName.trim() || ctvInput.value.trim())
      : '';

    const normalizedHotelRoomLines = state.serviceType === 'hotel'
      ? state.roomLines.map((ln) => {
        syncQuickLineBedFields(ln);
        const cleanConfigs = normalizeBedConfigsForRoomLine(ln).map((c) => ({
          qty: c.qty,
          bedType: c.bedType,
          extraBed: Boolean(c.extraBed)
        }));
        const hasEb = cleanConfigs.some((c) => c.extraBed === true);
        const ebQty = hasEb
          ? Math.min(20, cleanConfigs.reduce((acc, c) => acc + (c.extraBed ? c.qty : 0), 0))
          : 0;
        const isManual = Boolean(ln.isManualRoom || state.roomOptions.length === 0);
        const meta = lineSellMeta.get(ln);
        const lk = ln.sellSource === 'auto' && meta?.lookup?.ok ? meta.lookup : null;
        const unitNet = ln.unitNet !== null && ln.unitNet !== undefined ? Math.round(Number(ln.unitNet)) : null;
        const sellTotal = getLineSellTotal(ln);
        const lineNights = lineStayNights(ln, nights);
        return {
          roomName: String(ln.roomName || '').trim() || 'Hạng phòng tiêu chuẩn',
          qty: Number(ln.qty),
          nights: lineNights,
          bedType: cleanConfigs[0]?.bedType || normalizeQuickBedType(ln.bedType),
          bedConfigs: cleanConfigs,
          extraBed: hasEb,
          hasExtraBed: hasEb,
          extraBedQty: ebQty,
          isManualRoom: isManual,
          unitSell: toPositiveVnd(ln.unitSell),
          sellSource: ln.sellSource || '',
          manualSellOverride: ln.manualSellOverride === true,
          sellTotal,
          programTitle: lk ? String(lk.programTitle || '') : '',
          nightlySell: lk ? lk.nights.map((n) => ({ date: n.date, amount: n.amount })) : [],
          unitNet,
          netStatus: unitNet === null ? 'missing' : (unitNet === 0 ? 'zero' : 'set'),
          netManualOverride: ln.netManualOverride === true,
          ...(ln.netScopeKey ? { netScopeKey: ln.netScopeKey } : {}),
          ...(ln.stayTotalCtvPerRoom !== null && ln.stayTotalCtvPerRoom !== undefined ? { stayTotalCtvPerRoom: ln.stayTotalCtvPerRoom } : {}),
          ...(ln.stayTotalNetPerRoom !== null && ln.stayTotalNetPerRoom !== undefined ? { stayTotalNetPerRoom: ln.stayTotalNetPerRoom } : {}),
          ...(Array.isArray(ln.nightlyBreakdown) && ln.nightlyBreakdown.length > 0 ? { nightlyBreakdown: ln.nightlyBreakdown } : {})
        };
      })
      : (isQuickTicketMode()
        ? state.ticketLines.filter((ln) => Math.max(0, Math.floor(Number(ln.qty) || 0)) > 0).map((ln) => {
          const uNet = ln.unitNet !== null && ln.unitNet !== undefined ? Math.round(Number(ln.unitNet)) : null;
          const uSell = ln.unitSell !== null && ln.unitSell !== undefined ? Math.round(Number(ln.unitSell)) : 0;
          const q = Math.max(1, Math.floor(Number(ln.qty) || 1));
          return {
            roomName: `${ln.ticketName || state.selectedTicketName || 'Vé tham quan'} - ${ln.audienceLabel || ''}`.trim(),
            audienceKey: ln.audienceKey || '',
            audienceLabel: ln.audienceLabel || '',
            ticketId: ln.ticketId || state.selectedTicketId || '',
            ticketName: ln.ticketName || state.selectedTicketName || '',
            qty: q,
            nights: 1,
            unitSell: uSell,
            sellTotal: uSell * q,
            unitNet: uNet,
            netStatus: uNet === null ? 'missing' : (uNet === 0 ? 'zero' : 'set'),
            netManualOverride: ln.netManualOverride === true,
            ...(ln.netScopeKey ? { netScopeKey: ln.netScopeKey } : {}),
            ...(ln.lineNote ? { lineNote: String(ln.lineNote).trim() } : {})
          };
        })
        : []);

    const totalRoomsCount = state.serviceType === 'hotel'
      ? sumHotelRooms(normalizedHotelRoomLines)
      : Number(state.roomsCount);

    const roomSummaryText = state.serviceType === 'hotel'
      ? (normalizedHotelRoomLines.map((r) => {
        const hasSplitOrEb = Array.isArray(r.bedConfigs) && (r.bedConfigs.length > 1 || r.bedConfigs.some((c) => c.extraBed));
        const cfgSummary = hasSplitOrEb ? formatBedConfigsSummaryVi(r) : '';
        return cfgSummary ? `${r.roomName} (${cfgSummary})` : r.roomName;
      }).filter(Boolean).join(', ') || 'Tiêu chuẩn')
      : (nonHotelDescInput.value.trim() || supplierName);

    const normalizedSurcharges = state.surcharges.map((sc) => {
      const qty = Math.max(1, Math.floor(Number(sc.qty) || 1));
      const scNights = Math.max(1, Math.floor(Number(sc.nights) || 1));
      const unitSell = Math.max(0, Math.round(Number(sc.unitSell) || 0));
      const unitNet = sc.unitNet !== null && sc.unitNet !== undefined ? Math.max(0, Math.round(Number(sc.unitNet))) : null;
      const sellTotal = unitSell * qty * scNights;
      return {
        category: sc.category,
        type: sc.category,
        label: sc.label,
        name: sc.label,
        qty,
        nights: scNights,
        unitLabel: 'đêm',
        unitSell,
        sellTotal,
        unitNet,
        netStatus: unitNet === null ? 'missing' : (unitNet === 0 ? 'zero' : 'set'),
        amount: sellTotal
      };
    });

    const attachedVouchersPayload = state.selectedVouchers.map((v) => ({
      voucherKey: String(v.voucherKey || v.id || ''),
      voucherCode: String(v.voucherCode || v.code || ''),
      supplierCode: String(v.supplierCode || state.supplierCode || ''),
      conditionNote: String(v.conditionNote || v.notes || '')
    }));

    const resolvedReceivableForPayload = fin.complete && fin.receivable > 0 ? fin.receivable : null;
    const cleanCod = String(codInput.value || state.supplierCodeRef || '').trim().toUpperCase();

    const primaryItemPayload = {
      serviceType: state.serviceType,
      supplierCode: state.supplierCode,
      supplierCodeRef: cleanCod,
      supplierCodes: cleanCod ? [cleanCod] : [],
      facilityId: state.supplierFacilityId || '',
      supplierName,
      title: supplierName,
      checkIn: state.checkIn,
      checkOut: state.checkOut || state.checkIn,
      nights,
      adults: state.adults,
      children: state.children,
      childAgesRaw: state.children > 0 ? (childEval.childAgesRaw || '') : '',
      childAgesEntries: state.children > 0 ? (childEval.childAgesEntries || []) : [],
      childAgesText: state.children > 0 ? (childEval.agesCsv || '') : '',
      childAgesPublic: state.children > 0 ? (childEval.childAgesPublic || []) : [],
      infants: state.infants,
      infantAges: state.infants > 0 ? state.infantAgesList.map((x) => String(x || '').trim()).filter(Boolean) : [],
      roomsCount: totalRoomsCount,
      roomSummary: roomSummaryText,
      roomManualEntry: state.serviceType === 'hotel' && normalizedHotelRoomLines.some((r) => r.isManualRoom),
      routeLabel: state.orderType === 'TOUR_GROUP' ? state.routeLabel : '',
      verifiedSupplierEmail: state.verifiedSupplierEmail,
      bookingEmailOverride,
      bookingCcOverride: supplierCc,
      supplierCc,
      supplierNote: state.supplierNote.trim(),
      roomLines: normalizedHotelRoomLines,
      surcharges: normalizedSurcharges,
      supplierVouchers: attachedVouchersPayload,
      ...(!isQuickHotelMode() && state.nonHotelNet !== null ? { netAmount: state.nonHotelNet, unitNet: state.nonHotelNet, netStatus: state.nonHotelNet === 0 ? 'zero' : 'set' } : {})
    };

    const extraItemsPayload = state.extraServices.map((es) => {
      const esIsHotel = es.serviceType === 'hotel';
      const esIsSingle = !esIsHotel && ['flight', 'ticket', 'restaurant', 'voucher', 'ticket_series'].includes(es.serviceType);
      const esNights = esIsSingle ? 1 : Math.max(1, diffCalendarNights(es.checkIn, es.checkOut) || 1);
      const esSupName = String(es.selectedSupplier?.name || es.selectedSupplier?.supplierName || es.supplierName || '').trim();
      const esManualEmail = String(es.bookingEmail || '').trim().toLowerCase();
      const esVerifiedEmail = String(es.verifiedSupplierEmail || '').trim().toLowerCase();
      const esEmailOverride = esManualEmail && esManualEmail !== esVerifiedEmail ? esManualEmail : '';
      const esCc = parseQuickSupplierCc(es.supplierCcText, esManualEmail || esVerifiedEmail);
      const esCod = String(es.supplierCodeRef || '').trim().toUpperCase();
      const esRoomLines = esIsHotel
        ? es.roomLines.map((ln) => {
          const lnNights = lineStayNights(ln, esNights);
          const uNet = ln.unitNet !== null && ln.unitNet !== undefined ? Math.round(Number(ln.unitNet)) : null;
          const sellTot = getLineSellTotal(ln, esNights);
          return {
            roomName: String(ln.roomName || '').trim() || 'Hạng phòng tiêu chuẩn',
            qty: Number(ln.qty),
            nights: lnNights,
            bedType: normalizeQuickBedType(ln.bedType),
            bedConfigs: normalizeBedConfigsForRoomLine(ln),
            extraBed: Boolean(ln.hasExtraBed),
            hasExtraBed: Boolean(ln.hasExtraBed),
            extraBedQty: ln.hasExtraBed ? Number(ln.qty) : 0,
            unitSell: toPositiveVnd(ln.unitSell),
            sellSource: ln.sellSource || '',
            manualSellOverride: ln.manualSellOverride === true,
            sellTotal: sellTot,
            unitNet: uNet,
            netStatus: uNet === null ? 'missing' : (uNet === 0 ? 'zero' : 'set'),
            netManualOverride: ln.netManualOverride === true
          };
        })
        : [];
      const esSurcharges = (es.surcharges || []).map((sc) => {
        const q = Math.max(1, Math.floor(Number(sc.qty) || 1));
        const sn = Math.max(1, Math.floor(Number(sc.nights) || 1));
        const us = Math.max(0, Math.round(Number(sc.unitSell) || 0));
        const un = sc.unitNet !== null && sc.unitNet !== undefined ? Math.max(0, Math.round(Number(sc.unitNet))) : null;
        return {
          category: sc.category,
          type: sc.category,
          label: sc.label,
          name: sc.label,
          qty: q,
          nights: sn,
          unitLabel: 'đêm',
          unitSell: us,
          sellTotal: us * q * sn,
          unitNet: un,
          netStatus: un === null ? 'missing' : (un === 0 ? 'zero' : 'set'),
          amount: us * q * sn
        };
      });
      const esFin = computeExtraServiceFinancial(es);
      return {
        serviceType: es.serviceType,
        supplierCode: es.supplierCode,
        supplierCodeRef: esCod,
        supplierCodes: esCod ? [esCod] : [],
        facilityId: es.supplierFacilityId || '',
        supplierName: esSupName,
        title: esSupName,
        checkIn: es.checkIn,
        checkOut: esIsSingle ? es.checkIn : (es.checkOut || es.checkIn),
        nights: esNights,
        adults: state.adults,
        children: state.children,
        infants: state.infants,
        roomsCount: esIsHotel ? sumHotelRooms(esRoomLines) : Number(es.roomsCount || 1),
        roomSummary: esIsHotel ? (esRoomLines.map((r) => r.roomName).join(', ') || 'Tiêu chuẩn') : (es.roomName || esSupName),
        verifiedSupplierEmail: es.verifiedSupplierEmail,
        bookingEmailOverride: esEmailOverride,
        bookingCcOverride: esCc,
        supplierCc: esCc,
        supplierNote: String(es.supplierNote || '').trim(),
        roomLines: esRoomLines,
        surcharges: esSurcharges,
        sellingAmount: esFin.totalSell > 0 ? esFin.totalSell : undefined,
        ...(!esIsHotel && es.nonHotelNet !== null ? { netAmount: es.nonHotelNet, unitNet: es.nonHotelNet, netStatus: es.nonHotelNet === 0 ? 'zero' : 'set' } : {})
      };
    });

    const allItemsPayload = [primaryItemPayload, ...extraItemsPayload];

    const payload = {
      idempotencyKey: activeIdempotencyKey,
      quickSessionIdemKey: state.quickSessionIdemKey,
      ...(state.draftOrderCode ? { draftOrderCode: state.draftOrderCode } : {}),
      orderType: state.orderType,
      bookingIntent: 'confirm_booking',
      sourceCtvRequestId: params.sourceCtvRequestId || undefined,
      sourceQuoteCode: state.sourceQuoteCode || undefined,
      sourceQuoteVersion: state.sourceQuoteVersion || undefined,
      quotedClientSellingTotal: state.quotedClientSellingTotal || undefined,
      allowReuseQuoteCode: state.allowReuseQuoteCode === true ? true : undefined,
      customerId: isPartnerMode
        ? (state.partnerCustomerId || undefined)
        : (state.retailCustomerId || state.customerId || undefined),
      customerMode: state.customerMode,
      customerType: payloadCustomerType,
      retailCustomerId: isPartnerMode ? '' : (state.retailCustomerId || state.customerId || ''),
      partnerCustomerId: isPartnerMode ? (state.partnerCustomerId || '') : '',
      agencyId: isPartnerMode && payloadCustomerType === 'AGENCY' ? (state.agencyId || state.partnerCustomerId || '') : '',
      guestRepName,
      guestPhone: state.guestPhone,
      customerSource: cleanCustomerSource,
      customerSourceLabel: getOrderCustomerSourceLabel(cleanCustomerSource),
      strictCustomerSource: true,
      payerName: cleanPartnerName,
      guestNote: state.guestNote,
      internalNote: state.internalNote.trim(),
      ctvName: cleanPartnerName,
      ctvUid: isPartnerMode ? state.ctvUid : '',
      ctvProfileCode: isPartnerMode ? state.ctvProfileCode : '',
      ctvUnidentified: isPartnerMode && state.ctvUnidentified === true ? true : undefined,
      tourGroupName: state.orderType === 'TOUR_GROUP' ? (state.tourGroupName || guestRepName) : '',
      bookingDate: state.bookingDate,
      totalReceivable: resolvedReceivableForPayload,
      pricingStatus: resolvedReceivableForPayload === null ? 'PENDING_PRICE' : undefined,
      urgent: state.urgent,
      supplierVouchers: attachedVouchersPayload,
      item: primaryItemPayload,
      items: allItemsPayload
    };

    if (linkMode === 'C') {
      const pendingTo = manualEmail || state.verifiedSupplierEmail;
      if (!pendingTo || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(pendingTo)) {
        showError('Vui lòng nhập email NCC hợp lệ để gửi (Chờ gắn đơn).');
        emailInput.focus();
        return;
      }
      if (lastPendingSentFp && lastPendingSentFp === fp) {
        showError('Luồng này vừa được gửi. Thay đổi thông tin hoặc bấm "Soạn luồng khác" trước khi gửi tiếp.');
        return;
      }
      const stayText = `${fmtIsoVi(state.checkIn)}${state.checkOut && state.checkOut !== state.checkIn ? ` \u2192 ${fmtIsoVi(state.checkOut)}` : ''}`;
      const confirmed = await confirmPendingAttachSend({
        to: pendingTo,
        cc: supplierCc,
        supplierName,
        guestRepName,
        stayText,
        roomText: state.serviceType === 'hotel' ? `${totalRoomsCount} phòng · ${nights} đêm` : ''
      });
      if (!confirmed || destroyed) return;

      state.submitting = true;
      saveOnlyBtn.disabled = true;
      saveAndEmailBtn.disabled = true;
      const prevPendingText = saveAndEmailBtn.textContent;
      saveAndEmailBtn.textContent = 'Đang gửi...';
      try {
        const pendRes = await ctx.client.sendPendingAttachQuickEmail({
          ...payload,
          pendingAttach: true,
          to: pendingTo,
          cc: supplierCc,
          supplierNote: state.supplierNote.trim()
        });
        if (destroyed) return;
        lastPendingSentFp = fp;
        resetSubmissionKey();
        ctx.onToast?.('Đã gửi email NCC. Luồng được lưu vào mục "Chờ gắn đơn".', 'success');
        showPendingAttachDone(pendRes);
      } catch (err) {
        if (!destroyed) showError(err?.message || 'Không thể gửi email (Chờ gắn đơn).');
      } finally {
        if (!destroyed) {
          state.submitting = false;
          saveOnlyBtn.disabled = isPersonaReadOnly;
          saveAndEmailBtn.disabled = isPersonaReadOnly;
          saveAndEmailBtn.textContent = prevPendingText;
        }
      }
      return;
    }

    state.submitting = true;
    saveOnlyBtn.disabled = true;
    saveAndEmailBtn.disabled = true;
    const prevSaveText = saveOnlyBtn.textContent;
    const prevEmailText = saveAndEmailBtn.textContent;
    if (openEmailAfter) saveAndEmailBtn.textContent = 'Đang tạo đơn...';
    else saveOnlyBtn.textContent = 'Đang lưu...';

    try {
      const res = await ctx.client.createQuickOrder(payload);
      if (destroyed) return;
      const orderCode = res?.order?.orderCode || res?.orderCode || '';
      const resItems = Array.isArray(res?.items) ? res.items : (Array.isArray(res?.orderItems) ? res.orderItems : (res?.item ? [res.item] : []));
      const itemId = res?.itemId || resItems[0]?.itemId || resItems[0]?.id || 'item_01';
      const savedTotalReceivable = res?.order?.totalReceivable === null || (res?.order?.totalReceivable === undefined && payload.totalReceivable === null)
        ? null
        : Math.max(0, Math.round(Number(res?.order?.totalReceivable ?? payload.totalReceivable) || 0));
      const savedRemainingReceivable = savedTotalReceivable === null
        ? 0
        : Math.max(0, Math.round(Number(res?.order?.remainingReceivable ?? (savedTotalReceivable - (Number(res?.order?.actualReceived) || 0))) || 0));

      if (orderCode) state.draftOrderCode = orderCode;
      const savedCreatedDateVn = extractQuickVnDateIso(res?.order?.createdDateVn || res?.order?.createdAt || '') || getVnTodayIso();
      state.createdDateVn = savedCreatedDateVn;
      bdCompatCreated.textContent = `Ngày tạo: ${formatQuickDateVi(savedCreatedDateVn)}`;
      const savedPricingStatus = String(res?.order?.pricingStatus || '').trim().toUpperCase()
        || (savedTotalReceivable === null ? 'PENDING_PRICE' : (savedTotalReceivable > 0 ? 'COMPLETE' : ''));
      const savedActualReceived = Math.max(0, Math.round(Number(res?.order?.actualReceived) || 0));
      state.savedSuccess = {
        orderCode,
        idempotencyKey: payload.idempotencyKey,
        totalReceivable: savedTotalReceivable,
        actualReceived: savedActualReceived,
        remainingReceivable: savedRemainingReceivable,
        pricingStatus: savedPricingStatus,
        createdDateVn: savedCreatedDateVn
      };
      renderSavedSuccess();

      if (stayForInlineQr) {
        ctx.onToast?.(`Đã lưu đơn ${orderCode} (Chưa gửi email). Đang mở mã QR thanh toán...`, 'success');
        return { ok: true, orderCode, savedSuccess: state.savedSuccess };
      }

      if (openEmailAfter) {
        ctx.onToast?.(`Đã tạo đơn ${orderCode}. Mở bản xem trước email.`, 'success');
        ctx.onOpenEmailPreview?.({
          orderCode,
          itemId,
          items: resItems,
          urgent: state.urgent,
          customNote: state.supplierNote.trim(),
          supplierVouchers: attachedVouchersPayload,
          returnTo: 'order-detail',
          fromQuickOrder: true,
          pendingAttach: false,
          pricingStatus: savedPricingStatus,
          totalReceivable: savedTotalReceivable,
          actualReceived: savedActualReceived,
          remainingReceivable: savedRemainingReceivable
        });
      } else {
        ctx.onToast?.(`Đã lưu đơn ${orderCode} (Chưa gửi email).`, 'success');
      }
      return { ok: true, orderCode, savedSuccess: state.savedSuccess };
    } catch (err) {
      if (!destroyed) {
        const errCode = String(err?.code || err?.payload?.error || '');
        if (err?.status === 409 || errCode === 'QUOTE_CODE_ALREADY_ORDERED') {
          state.quoteLinkedOrderCode = String(err?.payload?.existingOrderCode || state.quoteLinkedOrderCode || '').trim().toUpperCase();
          renderQuoteFeedback();
        }
        showError(err?.message || 'Không thể lưu đơn. Vui lòng thử lại.');
      }
      return { ok: false };
    } finally {
      if (!destroyed) {
        state.submitting = false;
        saveOnlyBtn.textContent = prevSaveText;
        saveAndEmailBtn.textContent = prevEmailText;
        syncActionUi();
      }
    }
  }

  if (isPersonaReadOnly) {
    saveOnlyBtn.disabled = true;
    saveAndEmailBtn.disabled = true;
    footnote.textContent = 'Đang ở chế độ xem thử vai trò (chỉ đọc) — không thể tạo đơn mới.';
    footnote.hidden = false;
  }

  saveOnlyBtn.addEventListener('click', () => {
    if (isPersonaReadOnly) return;
    submitOrder({ openEmailAfter: false });
  });
  saveAndEmailBtn.addEventListener('click', () => {
    if (isPersonaReadOnly) return;
    submitOrder({ openEmailAfter: true });
  });

  // Initial render & async data hydration
  syncTabUi();
  renderQuoteFeedback();
  renderSurchargesList();
  renderAttachedVouchersBar();
  renderCatalogProductsSuggestions();
  unifiedCodeInput.disabled = state.attachLater || isPersonaReadOnly;
  findCodeBtn.disabled = state.attachLater || isPersonaReadOnly;
  attachCheck.disabled = isPersonaReadOnly;
  renderExistFeedback();
  syncActionUi();
  if (state.existingLookupText && !state.attachLater && !state.sourceQuoteCode) runExistSearch(state.existingLookupText);
  loadHotelRoomTypes(state.selectedSupplier, { clearStale: false });
  loadQuickHotelNetPricing();
  if (isQuickTicketMode() && state.supplierCode && state.checkIn) {
    loadQuickTicketPricing();
  }
  if (state.supplierCode) {
    loadSupplierCatalogProducts(state.selectedSupplier || { supplierCode: state.supplierCode });
    loadSupplierVouchers(state.supplierCode, { preserveSelected: true });
  }
  mountPicker();
  schedulePriceLookup({ immediate: true });
  ensureSuppliersLoaded();
  if (typeof ctx.ensureCatalogHotelsLoaded === 'function') {
    Promise.resolve(ctx.ensureCatalogHotelsLoaded()).then(() => {
      if (!destroyed && state.selectedSupplier && state.roomOptions.length === 0) {
        loadHotelRoomTypes(state.selectedSupplier, { clearStale: false });
      }
      if (!destroyed) schedulePriceLookup();
    }).catch(() => null);
  }

  return () => {
    destroyed = true;
    if (hostEl?.classList) hostEl.classList.remove('is-wide-order-form');
    collapseQuickInlineQr();
    if (activeCreateCustomerModal) {
      activeCreateCustomerModal.close();
      activeCreateCustomerModal = null;
    }
    clearTimeout(customerSearchTimer);
    clearTimeout(retailSearchTimer);
    clearTimeout(partnerSearchTimer);
    clearTimeout(existSearchTimer);
    clearTimeout(priceTimer);
    clearTimeout(supBlurTimer);
    priceSeq.invalidate();
    if (activeConfirmEl) activeConfirmEl.cancel();
    doc.removeEventListener('click', onOutsideClick);
    if (drpInstance) {
      drpInstance.destroy();
      drpInstance = null;
    }
    destroyExtraServicePickers();
  };
}
