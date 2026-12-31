/**
 * Times Travel CTV v6.11.34 (Thẻ 31 — M08, M09, M10, M11, M12)
 * LAZY-ONLY CRM Customers View (src/views/ops/OpsCustomersView.js)
 * - NEVER statically imported by CTV portal bundles (0 KB CTV isolation).
 * - M08: Pastel pink compact 1-row 4-filter bar (0 horizontal scroll, 0 clipping at 375px):
 *     Loại khách | Nguồn khách (exact 7 canonical options, 0 'outside_web') | Lợi nhuận (3 levels) | Kích hoạt (6 hierarchical J02 items, excluding Khách lẻ).
 *     Compact header (no 'Toàn hệ thống (Founder)' badge), Danh sách khách (N) + Hiển thị 10 / 50 / Tất cả (Mobile 10, Desktop 50), >= 5 compact cards on iPhone.
 * - M09: 4-tab customer detail (Lịch sử đơn | Công nợ | Thông tin | CSKH), 100% Vietnamese order status labels,
 *     Single Source of Truth debt & profit (Chờ NET / Chờ hoàn), preserves list filters when opening order detail.
 * - M10: Clean profile view (IMG_24/IMG_25), 0-DOM CTV account block for Khách lẻ, no '0 điểm' for unregistered CTV/Agency,
 *     edit mode opens multi-phone & Sales alias, Founder-only (BW) Lock/Unlock, Merge/Split/Transfer & near-match suggestions.
 * - M11: Compact 2-block CSKH (Lịch chăm sóc sorted Quá hạn -> Hôm nay -> Sắp tới with Hoàn tất & Dời lịch + Lịch sử chăm sóc),
 *     Form + CSKH with 4 one-tap pills (Gọi điện/Zalo/Email/Ghi chú), optional Order/Service picker, and green toggle switch Đặt lịch nhắc.
 * - M12: Founder-only (BW) Xuất báo cáo button opens Month/Year modal -> lazy-loads ./OpsCustomerReportExport.js (2-sheet 5-col 0-PII Excel)
 *     and surfaces reconciliationWarning (chưa đối soát) when returned.
 * - Zero Unicode Emoji, Zero external CDN, safe DOM creation only.
 */

const CRM_STYLE_ID = 'tt-ops-crm-view-style-v6108';
const SUPER_ADMIN_EMAIL = 'book.timestravel@gmail.com';
export const CRM_INTERNAL_SUGGESTION_NOTICE_VI = 'Chỉ gợi ý nội bộ cho Sales, hệ thống không tự động gửi tin nhắn cho khách.';
export const CRM_LIVE_DISABLED_MSG_VI = 'Phân hệ Khách hàng (CRM) đang tạm tắt trên Live chờ Founder phê duyệt bảo mật Pilot';

export const CRM_SOURCE_OPTIONS_T31 = Object.freeze([
  Object.freeze({ value: 'all', label: 'Tất cả' }),
  Object.freeze({ value: 'company', label: 'Nguồn công ty' }),
  Object.freeze({ value: 'personal', label: 'Nguồn cá nhân' }),
  Object.freeze({ value: 'online_web', label: 'Nguồn online (từ Web)' }),
  Object.freeze({ value: 'tiktok', label: 'Nguồn TikTok' }),
  Object.freeze({ value: 'fanpage', label: 'Nguồn FanPage' }),
  Object.freeze({ value: 'zalo_oa', label: 'Zalo OA' })
]);

export const CRM_VALID_SOURCE_KEYS_M18 = Object.freeze([
  'company',
  'personal',
  'online_web',
  'tiktok',
  'fanpage',
  'zalo_oa'
]);

function normalizeStrictCrmSourceKey(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  const k = normalizeCrmSourceUi(s, { returnKey: true, defaultKey: '' });
  return CRM_VALID_SOURCE_KEYS_M18.includes(k) ? k : '';
}

function appendCrmRequiredStar(doc, labelEl) {
  if (!doc || !labelEl) return;
  const star = doc.createElement('span');
  star.className = 'ops-req-star';
  star.style.color = '#DC2626';
  star.style.marginLeft = '2px';
  star.setAttribute('aria-hidden', 'true');
  star.textContent = '*';
  labelEl.appendChild(star);
}

export const CRM_PROFIT_OPTIONS_T31 = Object.freeze([
  Object.freeze({ value: 'all', label: 'Tất cả' }),
  Object.freeze({ value: 'profit_desc', label: 'Cao đến thấp' }),
  Object.freeze({ value: 'profit_asc', label: 'Thấp đến cao' })
]);

export const CRM_ACTIVATION_OPTIONS_J02 = Object.freeze([
  Object.freeze({ value: 'all', label: 'Tất cả' }),
  Object.freeze({ value: 'activated', label: 'Đã kích hoạt' }),
  Object.freeze({ value: 'not_activated', label: 'Chưa kích hoạt' }),
  Object.freeze({ value: 'unregistered', label: '\u00A0\u00A0Chưa đăng ký' }),
  Object.freeze({ value: 'pending_activation', label: '\u00A0\u00A0Chờ kích hoạt' }),
  Object.freeze({ value: 'locked', label: 'Đã khóa' })
]);

export const CRM_CARE_PILL_OPTIONS_T31 = Object.freeze([
  Object.freeze({ value: 'call', label: 'Gọi điện' }),
  Object.freeze({ value: 'zalo', label: 'Zalo' }),
  Object.freeze({ value: 'email', label: 'Email' }),
  Object.freeze({ value: 'note', label: 'Ghi chú' })
]);

const ORDER_STATUS_VI_MAP = Object.freeze({
  draft_unsent: 'Nháp chưa gửi',
  draft: 'Nháp chưa gửi',
  new: 'Mới nhận',
  waiting_supplier: 'Chờ NCC xác nhận',
  pending_supplier: 'Chờ NCC xác nhận',
  processing: 'Đang xử lý',
  confirmed: 'Đã xác nhận',
  completed: 'Hoàn thành',
  cancelled: 'Đã hủy',
  canceled: 'Đã hủy',
  partially_cancelled: 'Hủy một phần',
  partial_cancelled: 'Hủy một phần',
  pending_cancel: 'Chờ duyệt hủy',
  cancel_requested: 'Yêu cầu hủy',
  pending_payment: 'Chờ thanh toán',
  unpaid: 'Chưa thanh toán',
  partial_paid: 'Thanh toán một phần',
  partially_paid: 'Thanh toán một phần',
  paid: 'Đã thanh toán',
  pending_refund: 'Chờ hoàn tiền',
  refunded: 'Đã hoàn tiền',
  send_error: 'Lỗi gửi NCC',
  deleted: 'Đã xóa'
});

const CRM_SOURCE_LABEL_BY_KEY = Object.freeze({
  all: 'Tất cả',
  company: 'Nguồn công ty',
  personal: 'Nguồn cá nhân',
  online_web: 'Nguồn online (từ Web)',
  tiktok: 'Nguồn TikTok',
  fanpage: 'Nguồn FanPage',
  zalo_oa: 'Zalo OA'
});

const CRM_VIEW_CSS = `
.ops-crm-root {
  max-width: 1180px;
  margin: 0 auto;
  padding: 10px 10px 72px;
  color: #1F2937;
  font-family: inherit;
  box-sizing: border-box;
}
.ops-crm-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}
.ops-crm-title {
  margin: 0;
  font-size: 19px;
  font-weight: 800;
  color: #0B3D2E;
  letter-spacing: -0.01em;
}
.ops-crm-head-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.ops-crm-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 32px;
  padding: 0 11px;
  border-radius: 9px;
  border: 1px solid #E5D4DA;
  background: #FFFFFF;
  color: #0B3D2E;
  font-family: inherit;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
}
.ops-crm-btn:hover { background: #FFF5F7; border-color: #E8AFC0; }
.ops-crm-btn:disabled { opacity: 0.55; cursor: not-allowed; }
.ops-crm-btn-primary {
  background: #0B3D2E;
  border-color: #0B3D2E;
  color: #FFFFFF;
}
.ops-crm-btn-primary:hover { background: #0E4D3A; border-color: #0E4D3A; }
.ops-crm-btn-maroon {
  background: #7C2D3E;
  border-color: #7C2D3E;
  color: #FFFFFF;
}
.ops-crm-btn-maroon:hover { background: #652332; border-color: #652332; }
.ops-crm-btn-danger {
  background: #FFFFFF;
  border-color: #E5B4BF;
  color: #991B1B;
}
.ops-crm-btn-danger:hover { background: #FEF2F2; border-color: #FCA5A5; }
.ops-crm-btn-mint {
  background: #ECFDF5;
  border-color: #A7F3D0;
  color: #065F46;
}
.ops-crm-btn-mint:hover { background: #D1FAE5; }
.ops-crm-btn-sm {
  height: 28px;
  padding: 0 9px;
  font-size: 11.5px;
}

.ops-crm-search-row {
  margin-bottom: 8px;
}
.ops-crm-input,
.ops-crm-select,
.ops-crm-textarea {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid #E5D4DA;
  border-radius: 10px;
  padding: 7px 10px;
  font-family: inherit;
  font-size: 13px;
  color: #1F2937;
  background: #FFFFFF;
}
.ops-crm-input:focus,
.ops-crm-select:focus,
.ops-crm-textarea:focus {
  outline: none;
  border-color: #0B3D2E;
}

/* Pastel pink compact 1-row 4-filter bar (J01/J03 — 0 horizontal scroll & 0 clipping at 375px) */
.ops-crm-filter-bar {
  display: flex;
  flex-wrap: nowrap;
  align-items: stretch;
  gap: 5px;
  padding: 6px;
  margin-bottom: 8px;
  background: #FFF5F7;
  border: 1px solid #F6CDD9;
  border-radius: 12px;
  overflow: hidden;
  box-sizing: border-box;
}
.ops-crm-filter-item {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.ops-crm-filter-lbl {
  font-size: 10px;
  font-weight: 700;
  color: #7C2D3E;
  line-height: 1.1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  padding-left: 2px;
}
.ops-crm-filter-select {
  width: 100%;
  min-width: 0;
  height: 28px;
  padding: 0 4px;
  border-radius: 8px;
  border: 1px solid #F2BFCF;
  background: #FFEAF0;
  color: #0B3D2E;
  font-family: inherit;
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
  box-sizing: border-box;
}

.ops-crm-list-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}
.ops-crm-list-count {
  font-size: 13px;
  font-weight: 800;
  color: #0B3D2E;
}
.ops-crm-pagesize-select {
  width: auto;
  height: 28px;
  padding: 0 8px;
  border-radius: 8px;
  border: 1px solid #E5D4DA;
  background: #FFFFFF;
  color: #0B3D2E;
  font-family: inherit;
  font-weight: 700;
  font-size: 11.5px;
  cursor: pointer;
}

.ops-crm-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.ops-crm-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  background: #FFFFFF;
  border: 1px solid #ECE7EA;
  border-radius: 11px;
  cursor: pointer;
  transition: border-color 0.15s ease, background 0.15s ease;
}
.ops-crm-card:hover {
  border-color: #E8AFC0;
  background: #FFFBFD;
}
.ops-crm-card.is-selected {
  border-color: #0B3D2E;
  background: #F6FBF9;
}
.ops-crm-card-left {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
}
.ops-crm-avatar {
  width: 34px;
  height: 34px;
  border-radius: 999px;
  background: #E8F1EE;
  color: #0B3D2E;
  font-size: 13px;
  font-weight: 800;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.ops-crm-card-info {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.ops-crm-card-name {
  font-size: 13.5px;
  font-weight: 800;
  color: #111827;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ops-crm-card-sub {
  font-size: 11.5px;
  color: #6B7280;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-variant-numeric: tabular-nums;
}
.ops-crm-card-type-line {
  font-size: 11px;
  font-weight: 700;
  color: #374151;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ops-crm-card-status-row {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
  margin-top: 1px;
}
.ops-crm-sales-tag {
  font-size: 11px;
  color: #6B7280;
  font-weight: 600;
}
.ops-crm-card-right {
  padding-left: 8px;
  border-left: 1px solid #F1ECEF;
  text-align: right;
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 102px;
  font-variant-numeric: tabular-nums;
}
.ops-crm-metric-lbl {
  font-size: 10px;
  color: #6B7280;
  line-height: 1.1;
}
.ops-crm-metric-val {
  font-size: 12.5px;
  font-weight: 800;
  line-height: 1.2;
}
.ops-crm-metric-sub {
  font-size: 10px;
  color: #92400E;
  font-weight: 600;
}
.ops-crm-debt-text { color: #B45309; }
.ops-crm-refund-text { color: #991B1B; }
.ops-crm-profit-text { color: #0B3D2E; }
.ops-crm-pending-net-text { color: #6B7280; font-weight: 700; }

.ops-crm-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 700;
  white-space: nowrap;
}
.ops-crm-pill-type { background: #F3E8FF; color: #5B21B6; }
.ops-crm-pill-source { background: #F3F4F6; color: #374151; }
.ops-crm-pill-active { background: #ECFDF5; color: #065F46; }
.ops-crm-pill-pending { background: #FEF3C7; color: #92400E; }
.ops-crm-pill-locked { background: #FEE2E2; color: #991B1B; }
.ops-crm-pill-unverified { background: #FEF3C7; color: #92400E; }
.ops-crm-pill-overdue { background: #FEE2E2; color: #991B1B; }
.ops-crm-pill-today { background: #FCE7F3; color: #9D174D; }

.ops-crm-pagination {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 8px;
  font-size: 12px;
  color: #4B5563;
}

.ops-crm-detail {
  background: #FFFFFF;
  border: 1px solid #ECE7EA;
  border-radius: 14px;
  padding: 12px;
}
.ops-crm-back-link {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: none;
  background: transparent;
  color: #7C2D3E;
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 700;
  padding: 2px 0;
  margin-bottom: 8px;
  cursor: pointer;
}
.ops-crm-id-card {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid #ECE7EA;
  border-radius: 12px;
  background: #FFFBFD;
  margin-bottom: 10px;
}
.ops-crm-code-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border-radius: 6px;
  background: #FFEAF0;
  color: #7C2D3E;
  font-size: 11.5px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.ops-crm-summary-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin-bottom: 10px;
}
.ops-crm-kpi-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin-bottom: 10px;
}
.ops-crm-kpi-box {
  padding: 9px 10px;
  border-radius: 10px;
  border: 1px solid #ECE7EA;
  background: #FAFAFA;
}
.ops-crm-kpi-lbl { font-size: 11px; color: #6B7280; margin-bottom: 2px; }
.ops-crm-kpi-val { font-size: 14px; font-weight: 800; color: #111827; font-variant-numeric: tabular-nums; }

.ops-crm-tabs {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-bottom: 12px;
  padding: 4px;
  background: #FFF5F7;
  border: 1px solid #F6CDD9;
  border-radius: 11px;
  overflow-x: auto;
}
.ops-crm-tab-btn {
  flex: 1 0 auto;
  height: 31px;
  padding: 0 10px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: #0B3D2E;
  font-family: inherit;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
}
.ops-crm-tab-btn.is-active {
  background: #0B3D2E;
  color: #FFFFFF;
}

.ops-crm-section {
  border: 1px solid #ECEEF2;
  border-radius: 11px;
  padding: 10px 12px;
  margin-bottom: 10px;
  background: #FFFFFF;
}
.ops-crm-section-title {
  margin: 0 0 8px;
  font-size: 13px;
  font-weight: 800;
  color: #0B3D2E;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.ops-crm-kv-list {
  display: flex;
  flex-direction: column;
}
.ops-crm-kv-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 6px 0;
  border-bottom: 1px solid #F3F4F6;
  font-size: 12.5px;
}
.ops-crm-kv-row:last-child { border-bottom: none; }
.ops-crm-kv-key { color: #6B7280; flex-shrink: 0; }
.ops-crm-kv-val { color: #111827; font-weight: 600; text-align: right; min-width: 0; word-break: break-word; }
.ops-crm-inline-readonly {
  border: none;
  background: transparent;
  color: #111827;
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 600;
  text-align: right;
  padding: 0;
  width: auto;
}

.ops-crm-field-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 9px;
}
.ops-crm-field-lbl {
  display: block;
  font-size: 11.5px;
  font-weight: 700;
  color: #4B5563;
  margin-bottom: 4px;
}
.ops-crm-phone-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border: 1px solid #F1F5F9;
  border-radius: 8px;
  margin-bottom: 6px;
  background: #F8FAFC;
}
.ops-crm-inline-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.ops-crm-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.ops-crm-order-card {
  padding: 10px;
  border: 1px solid #ECE7EA;
  border-radius: 10px;
  margin-bottom: 8px;
  background: #FFFFFF;
}
.ops-crm-order-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
  margin-top: 6px;
  font-size: 12px;
}
.ops-crm-order-link {
  border: none;
  background: transparent;
  color: #7C2D3E;
  font-family: inherit;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  padding: 2px 0;
}

/* CSKH Form Pills & Toggle Switch (IMG_27 / IMG_28) */
.ops-crm-care-form {
  padding: 10px;
  border: 1px solid #F4C7D5;
  border-radius: 11px;
  background: #FFFBFD;
  margin-bottom: 10px;
}
.ops-crm-care-pills {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
  margin-bottom: 8px;
}
.ops-crm-care-pill {
  height: 32px;
  border-radius: 999px;
  border: 1px solid #E5D4DA;
  background: #FFFFFF;
  color: #374151;
  font-family: inherit;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}
.ops-crm-care-pill.is-active {
  background: #ECFDF5;
  border-color: #0B3D2E;
  color: #0B3D2E;
}
.ops-crm-switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin: 10px 0 8px;
  font-size: 12.5px;
  font-weight: 700;
  color: #111827;
  cursor: pointer;
}
.ops-crm-switch {
  position: relative;
  display: inline-flex;
  align-items: center;
  width: 42px;
  height: 24px;
  flex-shrink: 0;
}
.ops-crm-switch input {
  opacity: 0;
  width: 0;
  height: 0;
  position: absolute;
}
.ops-crm-switch-slider {
  position: absolute;
  inset: 0;
  border-radius: 999px;
  background: #D1D5DB;
  transition: background 0.15s ease;
}
.ops-crm-switch-slider::before {
  content: '';
  position: absolute;
  left: 3px;
  top: 3px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: #FFFFFF;
  transition: transform 0.15s ease;
}
.ops-crm-switch input:checked + .ops-crm-switch-slider {
  background: #10B981;
}
.ops-crm-switch input:checked + .ops-crm-switch-slider::before {
  transform: translateX(18px);
}
.ops-crm-care-item {
  padding: 9px 10px;
  border: 1px solid #ECEEF2;
  border-radius: 10px;
  margin-bottom: 6px;
  background: #FFFFFF;
  font-size: 12.5px;
}
.ops-crm-care-hist-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 7px 0;
  border-bottom: 1px solid #F3F4F6;
  font-size: 12.5px;
}
.ops-crm-care-hist-row:last-child { border-bottom: none; }
.ops-crm-green-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: #10B981;
  margin-top: 5px;
  flex-shrink: 0;
}
.ops-crm-internal-footnote {
  margin-top: 6px;
  font-size: 11px;
  color: #6B7280;
}
.ops-crm-warning-box {
  padding: 8px 10px;
  border-radius: 9px;
  background: #FFFBEB;
  border: 1px solid #FDE68A;
  color: #92400E;
  font-size: 12px;
  font-weight: 600;
  margin-bottom: 8px;
}
.ops-crm-lock-confirm {
  margin-top: 8px;
  padding: 10px;
  border-radius: 10px;
  border: 1px solid #FCA5A5;
  background: #FEF2F2;
}
.ops-crm-empty {
  padding: 16px 10px;
  text-align: center;
  color: #6B7280;
  font-size: 12.5px;
  background: #F9FAFB;
  border-radius: 10px;
}
.ops-crm-modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(15, 23, 42, 0.45);
  z-index: 120;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12px;
}
.ops-crm-modal {
  width: min(440px, 100%);
  background: #FFFFFF;
  border-radius: 14px;
  padding: 14px;
  box-shadow: 0 18px 42px rgba(15, 23, 42, 0.24);
  max-height: 90vh;
  overflow-y: auto;
}
.ops-crm-modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}
.ops-crm-modal-title {
  margin: 0;
  font-size: 15px;
  font-weight: 800;
  color: #0B3D2E;
}
@media (max-width: 640px) {
  .ops-crm-field-grid { grid-template-columns: 1fr; }
  .ops-crm-kpi-grid { grid-template-columns: 1fr; }
  .ops-crm-root { padding: 8px 8px 72px; }
  .ops-crm-filter-bar { gap: 4px; padding: 5px; }
  .ops-crm-filter-lbl { font-size: 9.5px; }
  .ops-crm-filter-select { font-size: 10.5px; padding: 0 3px; }
  .ops-crm-card { padding: 7px 8px; }
  .ops-crm-card-right { min-width: 92px; padding-left: 6px; }
}
`;

function ensureCrmStyles(doc) {
  if (!doc || !doc.head || typeof doc.getElementById !== 'function') return;
  const existing = doc.getElementById(CRM_STYLE_ID);
  if (existing) {
    existing.textContent = CRM_VIEW_CSS;
    return;
  }
  const st = doc.createElement('style');
  st.id = CRM_STYLE_ID;
  st.textContent = CRM_VIEW_CSS;
  doc.head.appendChild(st);
}

function isCheckboxRbacSourceUi(src) {
  const s = String(src || '').trim().toLowerCase();
  return s === 'phan_quyen_75col_a_bw' || s === 'phan_quyen_76col_a_bx' || s === 'phan_quyen_78col_a_bz';
}

function formatVnd(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}đ`;
}

function formatDateVi(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const mIso = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(s);
  if (mIso) {
    return mIso[4] ? `${mIso[3]}/${mIso[2]}/${mIso[1]} · ${mIso[4]}:${mIso[5]}` : `${mIso[3]}/${mIso[2]}/${mIso[1]}`;
  }
  return s;
}

function formatShortDayMonthTime(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const mIso = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(s);
  if (mIso) {
    return mIso[4] ? `${mIso[3]}/${mIso[2]} · ${mIso[4]}:${mIso[5]}` : `${mIso[3]}/${mIso[2]}`;
  }
  return s;
}

export function formatOrderStatusViUi(rawStatus) {
  const raw = String(rawStatus ?? '').trim();
  if (!raw) return ORDER_STATUS_VI_MAP.draft_unsent;
  const key = raw.toLowerCase().replace(/[\s-]+/g, '_');
  if (Object.prototype.hasOwnProperty.call(ORDER_STATUS_VI_MAP, key)) {
    return ORDER_STATUS_VI_MAP[key];
  }
  return raw;
}

function foldSourceToken(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function normalizeCrmSourceUi(raw, { returnKey = false, defaultKey = 'personal' } = {}) {
  const f = foldSourceToken(raw);
  let key = defaultKey;
  if (!f) {
    key = defaultKey;
  } else if (f === 'all' || f === 'tat ca') {
    key = 'all';
  } else if (f === 'company' || f === 'cong ty' || f === 'nguon cong ty' || f === 'cty' || f === 'hotline') {
    key = 'company';
  } else if (
    f === 'online web'
    || f === 'online'
    || f === 'web'
    || f === 'ctv web'
    || f === 'website'
    || f === 'nguon online'
    || f === 'nguon online tu web'
    || f === 'tu web'
  ) {
    key = 'online_web';
  } else if (f === 'tiktok' || f === 'tik tok' || f === 'nguon tiktok' || f === 'nguon tik tok') {
    key = 'tiktok';
  } else if (f === 'fanpage' || f === 'fan page' || f === 'facebook' || f === 'fb' || f === 'nguon fanpage') {
    key = 'fanpage';
  } else if (f === 'zalo oa' || f === 'zalooa' || f === 'oa' || f === 'nguon zalo oa') {
    key = 'zalo_oa';
  } else if (
    f === 'personal'
    || f === 'ca nhan'
    || f === 'nguon ca nhan'
    || f === 'outside web'
    || f === 'ngoai web'
    || f === 'zalo'
    || f === 'sales'
    || f === 'direct'
    || f === 'gioi thieu'
    || f === 'khach cu'
  ) {
    key = 'personal';
  }
  if (returnKey) return key;
  return CRM_SOURCE_LABEL_BY_KEY[key] || CRM_SOURCE_LABEL_BY_KEY.personal;
}

function normalizeCustomerType(raw) {
  const t = String(raw || '').trim().toUpperCase();
  if (t === 'CTV') return 'CTV';
  if (t === 'AGENCY' || t === 'DAI_LY' || t === 'ĐẠI LÝ') return 'AGENCY';
  return 'RETAIL';
}

function getCustomerTypeLabel(raw) {
  const t = normalizeCustomerType(raw);
  if (t === 'CTV') return 'CTV';
  if (t === 'AGENCY') return 'Đại lý';
  return 'Khách lẻ';
}

function normalizeActivationStatus(raw) {
  const s = String(raw || '').trim().toUpperCase();
  if (s === 'ACTIVATED' || s === 'APPROVED' || s === 'ACTIVE') return 'ACTIVATED';
  if (s === 'PENDING_ACTIVATION' || s === 'PENDING') return 'PENDING_ACTIVATION';
  if (s === 'LOCKED' || s === 'DISABLED') return 'LOCKED';
  return 'UNREGISTERED';
}

function getActivationBadgeInfo(raw) {
  const s = normalizeActivationStatus(raw);
  if (s === 'ACTIVATED') return { label: 'Đã kích hoạt', cls: 'ops-crm-pill-active', group: 'activated', subkey: 'activated' };
  if (s === 'PENDING_ACTIVATION') return { label: 'Chờ kích hoạt', cls: 'ops-crm-pill-pending', group: 'not_activated', subkey: 'pending_activation' };
  if (s === 'LOCKED') return { label: 'Đã khóa', cls: 'ops-crm-pill-locked', group: 'locked', subkey: 'locked' };
  return { label: 'Chưa đăng ký', cls: 'ops-crm-pill-unverified', group: 'not_activated', subkey: 'unregistered' };
}

function formatCareTypeLabel(raw) {
  const k = String(raw || '').trim().toLowerCase();
  if (k === 'call' || k === 'gọi điện' || k === 'điện thoại') return 'Gọi điện';
  if (k === 'zalo' || k === 'nhắn zalo') return 'Zalo';
  if (k === 'email' || k === 'gửi email') return 'Email';
  if (k === 'note' || k === 'ghi chú' || k === 'other' || k === 'khác') return 'Ghi chú';
  return String(raw || 'Ghi chú').trim();
}

export function resolveCrmUiPermissions(actor, sysConfig = null) {
  const cfg = sysConfig && typeof sysConfig === 'object' ? sysConfig : null;
  const activeDataEnv = String(cfg?.activeDataEnv || 'pilot').trim().toLowerCase();
  const crmEnabledLive = cfg?.crmEnabledLive === true;
  if (activeDataEnv === 'live' && !crmEnabledLive) {
    return {
      allowed: false,
      liveDisabled: true,
      scope: 'none',
      canExportReport: false,
      canLockCtv: false,
      canManageMasterCrm: false,
      readOnly: true
    };
  }
  if (!actor || typeof actor !== 'object') {
    return {
      allowed: false,
      liveDisabled: false,
      scope: 'none',
      canExportReport: false,
      canLockCtv: false,
      canManageMasterCrm: false,
      readOnly: true
    };
  }
  const statusLower = String(actor.status || actor.trangThai || '').trim().toLowerCase();
  if (
    actor.active === false
    || actor.departed === true
    || actor.isDeleted === true
    || actor.loginLocked === true
    || ['inactive', 'departed', 'resigned', 'locked', 'deleted', 'disabled', 'nghi viec', 'nghỉ việc'].includes(statusLower)
  ) {
    return {
      allowed: false,
      liveDisabled: false,
      scope: 'none',
      canExportReport: false,
      canLockCtv: false,
      canManageMasterCrm: false,
      readOnly: true
    };
  }

  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const subrole = String(actor.accountingSubrole || '').trim().toLowerCase();
  const email = String(actor.email || '').trim().toLowerCase();
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};

  if (persona) {
    if (['accountant', 'accountant_tax', 'accountant_payment', 'product', 'it', 'ctv'].includes(persona)) {
      return {
        allowed: false,
        liveDisabled: false,
        scope: 'none',
        canExportReport: false,
        canLockCtv: false,
        canManageMasterCrm: false,
        readOnly: true
      };
    }
    if (persona === 'founder') {
      return {
        allowed: true,
        liveDisabled: false,
        scope: 'all',
        canExportReport: true,
        canLockCtv: false,
        canManageMasterCrm: false,
        readOnly: true
      };
    }
    if (persona === 'sales' || persona === 'manager') {
      return {
        allowed: true,
        liveDisabled: false,
        scope: 'self',
        canExportReport: false,
        canLockCtv: false,
        canManageMasterCrm: false,
        readOnly: actor.isPersonaReadOnly === true || actor.isPilotPersonaReadOnly === true
      };
    }
  }

  // 76-col PHÂN QUYỀN (BO / BP / BW): Export & Master actions STRICTLY Founder BW ONLY; Lan Anh BP is strictly Read-Only 0-DOM!
  const explicitBW = actor.canManageMasterCrm === true || perms.canManageMasterCrm === true || perms.col_BW === true;
  const explicitBP = actor.canReadCompanyCrm === true || perms.canReadCompanyCrm === true || perms.col_BP === true;
  const explicitBO = actor.canUsePersonalCrm === true || perms.canUsePersonalCrm === true || perms.col_BO === true;
  const hasExplicitCrmFlags = (
    isCheckboxRbacSourceUi(actor.rbacSource)
    || actor.canUsePersonalCrm !== undefined
    || actor.canReadCompanyCrm !== undefined
    || actor.canManageMasterCrm !== undefined
    || perms.col_BO !== undefined
    || perms.col_BP !== undefined
    || perms.col_BW !== undefined
  );
  if (!persona && hasExplicitCrmFlags) {
    if (explicitBW) {
      return {
        allowed: true,
        liveDisabled: false,
        scope: 'all',
        canExportReport: true,
        canLockCtv: true,
        canManageMasterCrm: true,
        readOnly: false
      };
    }
    if (explicitBP) {
      return {
        allowed: true,
        liveDisabled: false,
        scope: 'all',
        canExportReport: false,
        canLockCtv: false,
        canManageMasterCrm: false,
        readOnly: true
      };
    }
    if (explicitBO) {
      return {
        allowed: true,
        liveDisabled: false,
        scope: 'self',
        canExportReport: false,
        canLockCtv: false,
        canManageMasterCrm: false,
        readOnly: actor.isPersonaReadOnly === true || actor.isPilotPersonaReadOnly === true
      };
    }
    return {
      allowed: false,
      liveDisabled: false,
      scope: 'none',
      canExportReport: false,
      canLockCtv: false,
      canManageMasterCrm: false,
      readOnly: true
    };
  }

  const isBlocked = Boolean(
    actor.isAccountant === true
    || actor.isStrictAccountant === true
    || actor.isGeneralAccountant === true
    || actor.isTaxAccountant === true
    || actor.isPaymentAccountant === true
    || ['accountant_general', 'accountant_tax', 'accountant_payment'].includes(subrole)
    || actor.isProduct === true
    || actor.isCtv === true
    || ['accountant', 'ops_accountant', 'accountant_general', 'accountant_tax', 'accountant_payment', 'ops_vat_only', 'ops_payment_only', 'ke_toan', 'product', 'product_staff', 'ops_product', 'it', 'admin_it', 'ctv', 'guest', 'quick_code', 'access_code'].includes(role)
  );
  if (isBlocked && actor.isSuperAdmin !== true && email !== SUPER_ADMIN_EMAIL && role !== 'founder' && actor.isFounderViewer !== true) {
    return {
      allowed: false,
      liveDisabled: false,
      scope: 'none',
      canExportReport: false,
      canLockCtv: false,
      canManageMasterCrm: false,
      readOnly: true
    };
  }
  if (role === 'it' || role === 'admin_it') {
    return {
      allowed: false,
      liveDisabled: false,
      scope: 'none',
      canExportReport: false,
      canLockCtv: false,
      canManageMasterCrm: false,
      readOnly: true
    };
  }
  if (actor.isSuperAdmin === true || email === SUPER_ADMIN_EMAIL || role === 'super_admin' || role === 'founder' || actor.isFounderViewer === true) {
    return {
      allowed: true,
      liveDisabled: false,
      scope: 'all',
      canExportReport: true,
      canLockCtv: true,
      canManageMasterCrm: true,
      readOnly: false
    };
  }
  if (actor.isSales === true || actor.isManager === true || ['sales', 'ops_sales', 'sale', 'manager', 'ops_manager', 'agm', 'team_lead', 'operator', 'ops_operator'].includes(role)) {
    return {
      allowed: true,
      liveDisabled: false,
      scope: 'self',
      canExportReport: false,
      canLockCtv: false,
      canManageMasterCrm: false,
      readOnly: false
    };
  }
  return {
    allowed: false,
    liveDisabled: false,
    scope: 'none',
    canExportReport: false,
    canLockCtv: false,
    canManageMasterCrm: false,
    readOnly: true
  };
}

function normalizePhoneList(profile) {
  const list = [];
  const seen = new Set();
  const pushPhone = (item) => {
    if (!item) return;
    const raw = typeof item === 'string' ? item : String(item.raw || item.phone || item.digits || '');
    const digits = String((typeof item === 'object' && item.digits) || raw.replace(/\D/g, '')).trim();
    const display = raw.trim() || digits;
    if (!display) return;
    const key = digits || display;
    if (seen.has(key)) return;
    seen.add(key);
    list.push({
      raw: display,
      digits,
      verified: typeof item === 'object' ? item.verified === true : false,
      addedBySalesEmail: typeof item === 'object' ? String(item.addedBySalesEmail || '') : '',
      addedAt: typeof item === 'object' ? String(item.addedAt || '') : ''
    });
  };
  if (Array.isArray(profile?.phones)) {
    for (const p of profile.phones) pushPhone(p);
  }
  if (profile?.phone) {
    pushPhone({ raw: profile.phone, verified: profile.phoneVerified === true || profile.verified === true });
  }
  return list;
}

function normalizeCustomerRow(raw = {}) {
  const phones = normalizePhoneList(raw);
  const primaryPhone = phones[0]?.raw || String(raw.phone || '');
  const customerType = normalizeCustomerType(raw.customerType);
  const profileCode = String(raw.profileCode || raw.customerCode || '').trim().toUpperCase();
  const officialName = String(raw.officialName || raw.defaultGuestRepName || raw.ctvName || raw.name || '').trim();
  const aliasName = String(raw.aliasName || '').trim();
  const sourceKey = normalizeCrmSourceUi(raw.sourceChannel || raw.sourceLabel || raw.source || '', { returnKey: true, defaultKey: 'personal' });
  const sourceLabel = normalizeCrmSourceUi(sourceKey);
  const ordersCount = Math.max(0, Math.round(Number(raw.validOrdersCount ?? raw.ordersCount ?? raw.totalOrders ?? 0) || 0));
  const pendingNetCount = Math.max(0, Math.round(Number(raw.pendingNetCount ?? raw.pendingNetOrdersCount ?? 0) || 0));
  const completeNetOrdersCount = raw.completeNetOrdersCount !== undefined
    ? Math.max(0, Math.round(Number(raw.completeNetOrdersCount) || 0))
    : Math.max(0, ordersCount - pendingNetCount);
  const allPendingNet = raw.allPendingNet === true
    || (ordersCount > 0 && completeNetOrdersCount === 0 && pendingNetCount > 0)
    || (raw.totalProfitVnd === null && pendingNetCount > 0);
  const totalProfitVnd = raw.completeNetProfitVnd !== undefined
    ? Math.round(Number(raw.completeNetProfitVnd) || 0)
    : Math.round(Number(raw.totalProfitVnd ?? raw.profitVnd ?? 0) || 0);
  const salesNamesArr = Array.isArray(raw.assignedSalesNames)
    ? raw.assignedSalesNames.filter(Boolean)
    : (Array.isArray(raw.salesLinks)
      ? raw.salesLinks.map((l) => l?.salesName || l?.salesEmail).filter(Boolean)
      : []);
  const salesName = String(raw.salesName || salesNamesArr.join(', ') || '').trim();

  return {
    customerId: String(raw.customerId || raw.id || ''),
    profileCode,
    customerCode: String(raw.customerCode || profileCode),
    legacyCustomerCodes: Array.isArray(raw.legacyCustomerCodes) ? raw.legacyCustomerCodes : [],
    customerType,
    officialName,
    aliasName,
    displayName: aliasName || officialName || profileCode || 'Khách hàng',
    phone: primaryPhone,
    phones,
    email: String(raw.email || raw.ctvEmail || '').trim(),
    address: String(raw.address || '').trim(),
    province: String(raw.province || raw.city || '').trim(),
    birthDate: String(raw.birthDate || raw.dob || '').trim(),
    sourceKey,
    sourceLabel,
    activationStatus: customerType === 'RETAIL' ? '' : normalizeActivationStatus(raw.activationStatus),
    ctvUid: customerType === 'RETAIL' ? '' : String(raw.ctvUid || '').trim(),
    ctvCode: customerType === 'RETAIL' ? '' : String(raw.ctvCode || '').trim(),
    loyaltyPoints: raw.loyaltyPoints !== undefined && raw.loyaltyPoints !== null ? Math.round(Number(raw.loyaltyPoints) || 0) : null,
    loyaltyTier: String(raw.loyaltyTier || '').trim(),
    salesName,
    salesEmail: String(raw.salesEmail || '').trim(),
    createdByName: String(raw.createdByName || raw.createdBy || salesName || '').trim(),
    createdAt: String(raw.createdAt || '').trim(),
    ordersCount,
    totalRevenueVnd: Math.max(0, Math.round(Number(raw.totalRevenueVnd ?? raw.totalReceivableVnd ?? 0) || 0)),
    actualReceivedVnd: Math.max(0, Math.round(Number(raw.actualReceivedVnd ?? raw.totalReceivedVnd ?? 0) || 0)),
    totalProfitVnd,
    pendingNetCount,
    completeNetOrdersCount,
    allPendingNet,
    remainingDebtVnd: Math.max(0, Math.round(Number(raw.remainingDebtVnd ?? raw.remainingReceivable ?? 0) || 0)),
    pendingRefundVnd: Math.max(0, Math.round(Number(raw.pendingRefundVnd ?? 0) || 0)),
    lastOrderAt: String(raw.lastOrderAt || '').trim(),
    companyName: String(raw.companyName || '').trim(),
    notes: String(raw.notes || '').trim(),
    verified: raw.verified === true || phones.some((p) => p.verified === true)
  };
}

function classifyCareScheduleUrgency(reminderAt) {
  const s = String(reminderAt || '').trim();
  const now = new Date();
  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  const datePart = m ? m[1] : '';
  const ts = Date.parse(s);
  if (!datePart) return { bucket: 'upcoming', rank: 2, badge: 'Sắp tới', cls: 'ops-crm-pill-active', ts: Number.MAX_SAFE_INTEGER };
  if (datePart < todayIso || (datePart === todayIso && Number.isFinite(ts) && ts < now.getTime())) {
    if (datePart < todayIso) {
      return { bucket: 'overdue', rank: 0, badge: 'QUÁ HẠN', cls: 'ops-crm-pill-overdue', ts: Number.isFinite(ts) ? ts : 0 };
    }
  }
  if (datePart === todayIso) {
    return { bucket: 'today', rank: 1, badge: 'HÔM NAY', cls: 'ops-crm-pill-today', ts: Number.isFinite(ts) ? ts : now.getTime() };
  }
  const dParts = datePart.split('-');
  return {
    bucket: 'upcoming',
    rank: 2,
    badge: `${dParts[2]}/${dParts[1]}`,
    cls: 'ops-crm-pill-active',
    ts: Number.isFinite(ts) ? ts : Number.MAX_SAFE_INTEGER
  };
}

function sortCareSchedules(schedules = []) {
  return schedules
    .filter((sc) => sc && !sc.completedAt && String(sc.status || '').toLowerCase() !== 'completed')
    .map((sc) => ({ sc, meta: classifyCareScheduleUrgency(sc.reminderAt) }))
    .sort((a, b) => (a.meta.rank - b.meta.rank) || (a.meta.ts - b.meta.ts));
}

function isMobileViewport(doc) {
  const win = doc?.defaultView || globalThis.window;
  const w = Number(win?.innerWidth || 0);
  return w > 0 && w <= 768;
}

export async function renderOpsCustomersView(hostEl, ctx = {}, params = {}) {
  const doc = ctx.doc || globalThis.document;
  if (!hostEl || !doc) return null;
  ensureCrmStyles(doc);

  const client = ctx.client || {};
  const actor = ctx.actor || {};
  const sysConfig = ctx.bootstrap?.config || ctx.sysConfig || null;
  const access = resolveCrmUiPermissions(actor, sysConfig);
  const toast = typeof ctx.onToast === 'function'
    ? ctx.onToast
    : (typeof ctx.toast === 'function' ? ctx.toast : () => {});

  hostEl.innerHTML = '';

  if (!access.allowed) {
    const box = doc.createElement('div');
    box.className = access.liveDisabled ? 'ops-alert ops-alert-amber' : 'ops-alert ops-alert-red';
    box.setAttribute(access.liveDisabled ? 'data-ops-crm-live-locked' : 'data-ops-access-denied', 'customers');
    box.textContent = access.liveDisabled
      ? CRM_LIVE_DISABLED_MSG_VI
      : 'Tài khoản của bạn không có quyền truy cập phân hệ Khách hàng (CRM).';
    hostEl.appendChild(box);
    return null;
  }

  let destroyed = false;
  const defaultPageSize = isMobileViewport(doc) ? '10' : '50';
  const savedList = (ctx.state && typeof ctx.state === 'object' && ctx.state.crmListState)
    ? ctx.state.crmListState
    : null;
  const nowDate = new Date();

  const state = {
    search: String(params?.q ?? savedList?.search ?? '').trim(),
    customerType: String(savedList?.customerType || 'all'),
    sourceFilter: String(savedList?.sourceFilter || 'all'),
    profitFilter: String(savedList?.profitFilter || 'all'),
    activationFilter: String(savedList?.activationFilter || 'all'),
    pageSize: String(savedList?.pageSize || defaultPageSize),
    page: Number(savedList?.page || 1) || 1,
    loadingList: false,
    customers: [],
    totalFromServer: 0,
    selectedCustomerId: String(params?.customerId || savedList?.selectedCustomerId || '').trim(),
    activeDetailTab: String(savedList?.activeDetailTab || 'orders'),
    loadingDetail: false,
    detail: null,
    profileEditMode: false,
    careFormOpen: false,
    careTypeSelected: 'call',
    careReminderOn: false,
    rescheduleOpenLogId: '',
    lockConfirmOpen: false,
    founderActionPanel: '', // '' | 'merge' | 'split' | 'transfer'
    addModalOpen: false,
    exportModalOpen: false,
    exportMonth: nowDate.getMonth() + 1,
    exportYear: nowDate.getFullYear(),
    exportWarning: '',
    exportingReport: false,
    backfillModalOpen: false,
    backfillLoading: false,
    backfillApplying: false,
    backfillDryRunResult: null,
    backfillApplyResult: null
  };

  function persistListState() {
    if (!ctx.state || typeof ctx.state !== 'object') return;
    ctx.state.crmListState = {
      search: state.search,
      customerType: state.customerType,
      sourceFilter: state.sourceFilter,
      profitFilter: state.profitFilter,
      activationFilter: state.activationFilter,
      pageSize: state.pageSize,
      page: state.page,
      selectedCustomerId: state.selectedCustomerId,
      activeDetailTab: state.activeDetailTab
    };
  }

  const root = doc.createElement('section');
  root.className = 'ops-crm-root';
  root.setAttribute('data-ops-crm-view', 'v61134');
  root.setAttribute('data-crm-scope', access.scope);
  hostEl.appendChild(root);

  function getFilteredCustomers() {
    const q = state.search.trim().toLowerCase();
    const list = state.customers.filter((c) => {
      if (state.customerType !== 'all' && c.customerType !== state.customerType) return false;
      if (state.sourceFilter !== 'all' && c.sourceKey !== state.sourceFilter) return false;

      if (state.activationFilter !== 'all') {
        // M08 strict rule: Khách lẻ (RETAIL) NEVER matches any activation filter except 'all'
        if (c.customerType === 'RETAIL') return false;
        const actInfo = getActivationBadgeInfo(c.activationStatus);
        if (state.activationFilter === 'activated' && actInfo.subkey !== 'activated') return false;
        if (state.activationFilter === 'not_activated' && actInfo.group !== 'not_activated') return false;
        if (state.activationFilter === 'unregistered' && actInfo.subkey !== 'unregistered') return false;
        if (state.activationFilter === 'pending_activation' && actInfo.subkey !== 'pending_activation') return false;
        if (state.activationFilter === 'locked' && actInfo.subkey !== 'locked') return false;
      }

      if (q) {
        const hay = [
          c.profileCode,
          c.customerCode,
          c.officialName,
          c.aliasName,
          c.phone,
          ...c.phones.map((p) => p.raw),
          c.sourceLabel
        ].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (state.profitFilter === 'profit_desc') {
      list.sort((a, b) => {
        if (a.allPendingNet !== b.allPendingNet) return a.allPendingNet ? 1 : -1;
        return b.totalProfitVnd - a.totalProfitVnd;
      });
    } else if (state.profitFilter === 'profit_asc') {
      list.sort((a, b) => {
        if (a.allPendingNet !== b.allPendingNet) return a.allPendingNet ? 1 : -1;
        return a.totalProfitVnd - b.totalProfitVnd;
      });
    }
    return list;
  }

  async function loadList() {
    if (destroyed) return;
    state.loadingList = true;
    render();
    try {
      const apiFilter = {
        q: state.search,
        customerType: state.customerType,
        sourceFilter: state.sourceFilter,
        profitFilter: state.profitFilter,
        activationFilter: state.activationFilter,
        limit: state.pageSize === 'all' ? 'all' : Number(state.pageSize),
        page: state.page
      };
      let res = null;
      if (typeof client.listCrmCustomers === 'function') {
        res = await client.listCrmCustomers(apiFilter);
      } else if (typeof client.searchCustomers === 'function') {
        res = await client.searchCustomers(state.search, apiFilter);
      }
      if (destroyed) return;
      const rawList = Array.isArray(res?.customers)
        ? res.customers
        : (Array.isArray(res?.items) ? res.items : []);
      state.customers = rawList.map(normalizeCustomerRow);
      state.totalFromServer = Number(res?.total ?? state.customers.length) || state.customers.length;
    } catch (err) {
      if (!destroyed) {
        toast(err?.message || 'Không tải được danh sách khách hàng CRM.', 'error');
      }
    } finally {
      if (!destroyed) {
        state.loadingList = false;
        render();
      }
    }
  }

  async function openCustomerDetail(customerId, keepTab = false) {
    if (destroyed || !customerId) return;
    state.selectedCustomerId = customerId;
    if (!keepTab) state.activeDetailTab = 'orders';
    state.profileEditMode = false;
    state.careFormOpen = false;
    state.careTypeSelected = 'call';
    state.careReminderOn = false;
    state.rescheduleOpenLogId = '';
    state.lockConfirmOpen = false;
    state.founderActionPanel = '';
    state.loadingDetail = true;
    persistListState();
    render();
    try {
      let res = null;
      if (typeof client.getCrmCustomerDetail === 'function') {
        res = await client.getCrmCustomerDetail(customerId);
      }
      let nearMatches = Array.isArray(res?.nearMatchSuggestions) ? res.nearMatchSuggestions : [];
      if (access.canManageMasterCrm === true && nearMatches.length === 0 && typeof client.getCrmNearMatchSuggestions === 'function') {
        try {
          const nmRes = await client.getCrmNearMatchSuggestions({ customerId });
          if (Array.isArray(nmRes?.suggestions)) nearMatches = nmRes.suggestions;
          else if (Array.isArray(nmRes?.items)) nearMatches = nmRes.items;
        } catch (_) {}
      }
      if (destroyed) return;
      const baseFromList = state.customers.find((x) => x.customerId === customerId) || {};
      const profileRaw = res?.profile || res?.customer || baseFromList;
      const orders = Array.isArray(res?.orders) ? res.orders : [];
      const debtsArr = Array.isArray(res?.debts) ? res.debts : null;
      const debtsObj = (res?.debtSummary && typeof res.debtSummary === 'object')
        ? res.debtSummary
        : ((!debtsArr && res?.debts && typeof res.debts === 'object') ? res.debts : {});
      const mergedProfileInput = {
        ...baseFromList,
        ...profileRaw,
        ...(debtsObj.validOrdersCount !== undefined ? { validOrdersCount: debtsObj.validOrdersCount, ordersCount: debtsObj.validOrdersCount } : (debtsObj.ordersCount !== undefined ? { ordersCount: debtsObj.ordersCount } : {})),
        ...(debtsObj.totalRevenueVnd !== undefined ? { totalRevenueVnd: debtsObj.totalRevenueVnd } : (debtsObj.totalReceivableVnd !== undefined ? { totalRevenueVnd: debtsObj.totalReceivableVnd } : {})),
        ...(debtsObj.actualReceivedVnd !== undefined ? { actualReceivedVnd: debtsObj.actualReceivedVnd } : (debtsObj.totalReceivedVnd !== undefined ? { actualReceivedVnd: debtsObj.totalReceivedVnd } : {})),
        ...(debtsObj.remainingDebtVnd !== undefined ? { remainingDebtVnd: debtsObj.remainingDebtVnd } : {}),
        ...(debtsObj.pendingRefundVnd !== undefined ? { pendingRefundVnd: debtsObj.pendingRefundVnd } : {}),
        ...(debtsObj.completeNetProfitVnd !== undefined ? { completeNetProfitVnd: debtsObj.completeNetProfitVnd, totalProfitVnd: debtsObj.completeNetProfitVnd } : (debtsObj.totalProfitVnd !== undefined ? { totalProfitVnd: debtsObj.totalProfitVnd } : {})),
        ...(debtsObj.completeNetOrdersCount !== undefined ? { completeNetOrdersCount: debtsObj.completeNetOrdersCount } : {}),
        ...(debtsObj.pendingNetCount !== undefined ? { pendingNetCount: debtsObj.pendingNetCount } : {}),
        ...(debtsObj.allPendingNet !== undefined ? { allPendingNet: debtsObj.allPendingNet } : {})
      };
      const profile = normalizeCustomerRow(mergedProfileInput);
      const rawCare = res?.careLogs;
      const careLogs = Array.isArray(rawCare)
        ? rawCare
        : (Array.isArray(rawCare?.items)
          ? rawCare.items
          : (Array.isArray(res?.careHistory) ? res.careHistory : []));
      const careSchedules = Array.isArray(res?.careSchedules)
        ? res.careSchedules
        : (Array.isArray(rawCare?.upcomingReminders)
          ? rawCare.upcomingReminders
          : careLogs.filter((l) => l && (l.hasReminder === true || Boolean(l.reminderAt))));
      const careSuggestions = Array.isArray(res?.suggestions)
        ? res.suggestions
        : (Array.isArray(res?.careSuggestions) ? res.careSuggestions : []);

      const totalReceivableVnd = Math.round(Number(debtsObj.totalReceivableVnd ?? profile.totalRevenueVnd ?? 0) || 0);
      const totalReceivedVnd = Math.round(Number(debtsObj.totalReceivedVnd ?? debtsObj.actualReceivedVnd ?? Math.max(0, totalReceivableVnd - profile.remainingDebtVnd)) || 0);
      const remainingDebtVnd = Math.max(0, Math.round(Number(debtsObj.remainingDebtVnd ?? profile.remainingDebtVnd ?? 0) || 0));
      const pendingRefundVnd = Math.max(0, Math.round(Number(debtsObj.pendingRefundVnd ?? profile.pendingRefundVnd ?? 0) || 0));

      // Keep list row synced with Single Source of Truth detail numbers (0đ drift)
      const listIdx = state.customers.findIndex((x) => x.customerId === customerId);
      if (listIdx >= 0) {
        state.customers[listIdx] = {
          ...state.customers[listIdx],
          ordersCount: profile.ordersCount,
          remainingDebtVnd,
          pendingRefundVnd,
          totalRevenueVnd: totalReceivableVnd,
          actualReceivedVnd: totalReceivedVnd,
          totalProfitVnd: profile.totalProfitVnd,
          completeNetOrdersCount: profile.completeNetOrdersCount,
          pendingNetCount: profile.pendingNetCount,
          allPendingNet: profile.allPendingNet
        };
      }

      state.detail = {
        profile,
        orders,
        debts: {
          totalReceivableVnd,
          totalReceivedVnd,
          remainingDebtVnd,
          pendingRefundVnd,
          items: debtsArr
            || (Array.isArray(debtsObj.items)
              ? debtsObj.items
              : orders.filter((o) => Number(o?.remainingDebtVnd ?? o?.remainingReceivable ?? 0) > 0 || Number(o?.pendingRefundVnd ?? 0) > 0))
        },
        careLogs,
        careSchedules,
        careSuggestions,
        nearMatchSuggestions: nearMatches
      };
    } catch (err) {
      if (!destroyed) {
        toast(err?.message || 'Không tải được hồ sơ khách hàng.', 'error');
      }
    } finally {
      if (!destroyed) {
        state.loadingDetail = false;
        render();
      }
    }
  }

  async function executeExportMonthlyReport() {
    if (!access.canExportReport || state.exportingReport) return;
    state.exportingReport = true;
    state.exportWarning = '';
    render();
    try {
      const mm = String(Math.min(12, Math.max(1, Number(state.exportMonth) || (nowDate.getMonth() + 1)))).padStart(2, '0');
      const yyyy = Number(state.exportYear) || nowDate.getFullYear();
      const period = `${yyyy}-${mm}`;
      const reportPayload = typeof client.getCrmFounderMonthlyReport === 'function'
        ? await client.getCrmFounderMonthlyReport({ periodType: 'month', periodValue: period, period, year: yyyy, month: Number(mm) })
        : { periodType: 'month', periodValue: period, period, performanceRows: state.customers, debtRows: state.customers };
      if (destroyed) return;
      const exportMod = await import('./OpsCustomerReportExport.js');
      const result = exportMod.exportFounderCrmMonthlyXlsx(reportPayload, {
        filename: `TimesTravel_CRM_BaoCao_${period}.xlsx`
      });
      if (result.reconciliationWarning || reportPayload?.reconciliationWarning || reportPayload?.hasUnreconciledData) {
        state.exportWarning = String(
          result.reconciliationWarning
          || reportPayload?.reconciliationWarning
          || 'Kỳ số liệu chưa đối soát đầy đủ'
        );
        toast(`Đã xuất ${result.filename} — Lưu ý: ${state.exportWarning}`, 'warn');
      } else {
        state.exportModalOpen = false;
        toast(`Đã xuất báo cáo CRM ${period} (${result.filename}) — 2 sheet, 0-PII.`, 'success');
      }
    } catch (err) {
      if (!destroyed) {
        toast(err?.message || 'Không thể xuất báo cáo tháng CRM.', 'error');
      }
    } finally {
      if (!destroyed) {
        state.exportingReport = false;
        render();
      }
    }
  }

  function renderHeader() {
    const head = doc.createElement('div');
    head.className = 'ops-crm-head';

    const title = doc.createElement('h1');
    title.className = 'ops-crm-title';
    title.textContent = 'Khách hàng';

    const actions = doc.createElement('div');
    actions.className = 'ops-crm-head-actions';

    if (!access.readOnly) {
      const addBtn = doc.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'ops-crm-btn ops-crm-btn-primary';
      addBtn.setAttribute('data-action', 'crm-add-customer');
      addBtn.textContent = '+ Thêm';
      addBtn.addEventListener('click', () => {
        state.addModalOpen = true;
        render();
      });
      actions.appendChild(addBtn);
    }

    // Export Report button: STRICTLY Founder (BW) ONLY — 0-DOM for Lan Anh (BP) & Sales!
    if (access.canExportReport === true) {
      const expBtn = doc.createElement('button');
      expBtn.type = 'button';
      expBtn.className = 'ops-crm-btn';
      expBtn.setAttribute('data-action', 'crm-export-report');
      expBtn.textContent = 'Xuất báo cáo';
      expBtn.addEventListener('click', () => {
        state.exportWarning = '';
        state.exportModalOpen = true;
        render();
      });
      actions.appendChild(expBtn);
    }

    // Backfill CRM Live button: STRICTLY Founder (BW) ONLY — 0-DOM for Lan Anh (BP) & Sales (BO)!
    if (access.canManageMasterCrm === true) {
      const bfBtn = doc.createElement('button');
      bfBtn.type = 'button';
      bfBtn.className = 'ops-crm-btn';
      bfBtn.setAttribute('data-action', 'crm-open-backfill');
      bfBtn.textContent = 'Backfill CRM';
      bfBtn.addEventListener('click', () => {
        state.backfillModalOpen = true;
        render();
      });
      actions.appendChild(bfBtn);
    }

    head.append(title, actions);
    return head;
  }

  function renderSearchAndFilters() {
    const frag = doc.createDocumentFragment();

    // Full-width search bar (J01/J03)
    const searchRow = doc.createElement('div');
    searchRow.className = 'ops-crm-search-row';
    const searchInput = doc.createElement('input');
    searchInput.type = 'search';
    searchInput.className = 'ops-crm-input';
    searchInput.setAttribute('data-crm-search', '1');
    searchInput.setAttribute('aria-label', 'Tìm kiếm khách hàng');
    searchInput.placeholder = 'Tìm tên khách, số điện thoại, mã KH';
    searchInput.value = state.search;
    searchInput.addEventListener('input', (ev) => {
      state.search = String(ev.target.value || '');
      state.page = 1;
      persistListState();
      renderListOnly();
    });
    searchRow.appendChild(searchInput);
    frag.appendChild(searchRow);

    // Pastel pink 1-row 4-filter bar (0 clipping, 0 horizontal scroll at 375px)
    const filterBar = doc.createElement('div');
    filterBar.className = 'ops-crm-filter-bar';
    filterBar.setAttribute('data-crm-filter-bar', '1');
    filterBar.setAttribute('role', 'region');
    filterBar.setAttribute('aria-label', 'Bộ lọc khách hàng');

    const makeFilterCol = (filterKey, captionLabel, options, currentVal, onChange) => {
      const wrap = doc.createElement('div');
      wrap.className = 'ops-crm-filter-item';
      const lbl = doc.createElement('span');
      lbl.className = 'ops-crm-filter-lbl';
      lbl.textContent = captionLabel;
      const sel = doc.createElement('select');
      sel.className = 'ops-crm-filter-select';
      sel.setAttribute('data-crm-filter', filterKey);
      sel.setAttribute('aria-label', captionLabel);
      for (const optDef of options) {
        const opt = doc.createElement('option');
        opt.value = optDef.value;
        opt.textContent = optDef.label;
        if (currentVal === optDef.value) opt.selected = true;
        sel.appendChild(opt);
      }
      sel.value = currentVal;
      sel.addEventListener('change', (ev) => {
        onChange(String(ev.target.value || 'all'));
        state.page = 1;
        persistListState();
        renderListOnly();
      });
      wrap.append(lbl, sel);
      return wrap;
    };

    filterBar.append(
      makeFilterCol(
        'customerType',
        'Loại khách',
        [
          { value: 'all', label: 'Tất cả' },
          { value: 'CTV', label: 'CTV' },
          { value: 'AGENCY', label: 'Đại lý' },
          { value: 'RETAIL', label: 'Khách lẻ' }
        ],
        state.customerType,
        (v) => { state.customerType = v; }
      ),
      makeFilterCol(
        'sourceFilter',
        'Nguồn khách',
        CRM_SOURCE_OPTIONS_T31,
        state.sourceFilter,
        (v) => { state.sourceFilter = v; }
      ),
      makeFilterCol(
        'profitFilter',
        'Lợi nhuận',
        CRM_PROFIT_OPTIONS_T31,
        state.profitFilter,
        (v) => { state.profitFilter = v; }
      ),
      makeFilterCol(
        'activationFilter',
        'Kích hoạt',
        CRM_ACTIVATION_OPTIONS_J02,
        state.activationFilter,
        (v) => { state.activationFilter = v; }
      )
    );

    frag.appendChild(filterBar);
    return frag;
  }

  let listContainerEl = null;

  function formatProfitDisplay(c) {
    const pend = Math.max(0, Math.round(Number(c?.pendingNetCount) || 0));
    const completeCnt = Math.max(0, Math.round(Number(c?.completeNetOrdersCount) || 0));
    const totalOrders = Math.max(0, Math.round(Number(c?.ordersCount) || 0));
    if (c.allPendingNet || (pend > 0 && completeCnt === 0) || (totalOrders > 0 && pend >= totalOrders)) {
      return {
        main: pend > 0 ? `Chờ NET (${pend} đơn)` : 'Chờ NET',
        sub: '',
        isPending: true
      };
    }
    if (pend > 0) {
      return {
        main: formatVnd(c.totalProfitVnd),
        sub: `· (+ còn ${pend} đơn Chờ NET)`,
        isPending: false
      };
    }
    return { main: formatVnd(c.totalProfitVnd), sub: '', isPending: false };
  }

  function renderCustomerListInto(container) {
    container.innerHTML = '';

    const filtered = getFilteredCustomers();

    // Row 3: Danh sách khách (N) + Hiển thị 10 / 50 / Tất cả (J01/J03)
    const listHead = doc.createElement('div');
    listHead.className = 'ops-crm-list-header';
    const countEl = doc.createElement('div');
    countEl.className = 'ops-crm-list-count';
    countEl.setAttribute('data-crm-list-count', '1');
    countEl.textContent = `Danh sách khách (${filtered.length})`;

    const psSelect = doc.createElement('select');
    psSelect.className = 'ops-crm-pagesize-select';
    psSelect.setAttribute('data-crm-page-size', '1');
    psSelect.setAttribute('aria-label', 'Số khách hiển thị');
    for (const [val, txt] of [['10', 'Hiển thị 10'], ['50', 'Hiển thị 50'], ['all', 'Tất cả']]) {
      const opt = doc.createElement('option');
      opt.value = val;
      opt.textContent = txt;
      if (state.pageSize === val) opt.selected = true;
      psSelect.appendChild(opt);
    }
    psSelect.value = state.pageSize;
    psSelect.addEventListener('change', (ev) => {
      state.pageSize = String(ev.target.value || defaultPageSize);
      state.page = 1;
      persistListState();
      if (state.totalFromServer > state.customers.length && typeof client.listCrmCustomers === 'function') {
        loadList();
      } else {
        renderListOnly();
      }
    });
    listHead.append(countEl, psSelect);
    container.appendChild(listHead);

    if (state.loadingList) {
      const loading = doc.createElement('div');
      loading.className = 'ops-crm-empty';
      loading.textContent = 'Đang tải danh sách khách hàng...';
      container.appendChild(loading);
      return;
    }

    if (!filtered.length) {
      const empty = doc.createElement('div');
      empty.className = 'ops-crm-empty';
      empty.textContent = 'Chưa có khách hàng phù hợp với bộ lọc hiện tại.';
      container.appendChild(empty);
      return;
    }

    const limitNum = state.pageSize === 'all' ? filtered.length : Math.max(1, Number(state.pageSize) || 10);
    const totalPages = Math.max(1, Math.ceil(filtered.length / limitNum));
    if (state.page > totalPages) state.page = totalPages;
    const startIdx = (state.page - 1) * limitNum;
    const pageRows = filtered.slice(startIdx, startIdx + limitNum);

    const listEl = doc.createElement('div');
    listEl.className = 'ops-crm-list';
    listEl.setAttribute('data-crm-list', '1');

    for (const c of pageRows) {
      const card = doc.createElement('div');
      card.className = `ops-crm-card${c.customerId === state.selectedCustomerId ? ' is-selected' : ''}`;
      card.setAttribute('role', 'button');
      card.setAttribute('tabindex', '0');
      card.setAttribute('data-crm-customer-row', c.customerId);
      card.setAttribute('data-crm-code', c.profileCode || '');
      card.setAttribute('data-crm-type', c.customerType);

      const left = doc.createElement('div');
      left.className = 'ops-crm-card-left';
      const avatar = doc.createElement('div');
      avatar.className = 'ops-crm-avatar';
      avatar.textContent = (c.displayName || 'K').trim().charAt(0).toUpperCase();

      const info = doc.createElement('div');
      info.className = 'ops-crm-card-info';
      const nameEl = doc.createElement('div');
      nameEl.className = 'ops-crm-card-name';
      nameEl.textContent = c.displayName;

      const subEl = doc.createElement('div');
      subEl.className = 'ops-crm-card-sub';
      subEl.textContent = [c.profileCode || '---', c.phone || 'Chưa có SĐT'].filter(Boolean).join(' · ');

      const typeLine = doc.createElement('div');
      typeLine.className = 'ops-crm-card-type-line';
      typeLine.textContent = `${getCustomerTypeLabel(c.customerType)} · ${c.sourceLabel}`;

      info.append(nameEl, subEl, typeLine);

      // Status & Sales row: Khách lẻ MUST NOT show CTV activation badge; Sales hides own Sales name!
      const showActivation = c.customerType !== 'RETAIL';
      const showSales = access.scope === 'all' && Boolean(c.salesName);
      if (showActivation || showSales) {
        const statusRow = doc.createElement('div');
        statusRow.className = 'ops-crm-card-status-row';
        if (showActivation) {
          const actMeta = getActivationBadgeInfo(c.activationStatus);
          const actPill = doc.createElement('span');
          actPill.className = `ops-crm-pill ${actMeta.cls}`;
          actPill.setAttribute('data-crm-activation-badge', actMeta.subkey);
          actPill.textContent = actMeta.label;
          statusRow.appendChild(actPill);
        }
        if (showSales) {
          const salesEl = doc.createElement('span');
          salesEl.className = 'ops-crm-sales-tag';
          salesEl.setAttribute('data-crm-sales-owner', '1');
          salesEl.textContent = showActivation ? `· ${c.salesName}` : c.salesName;
          statusRow.appendChild(salesEl);
        }
        info.appendChild(statusRow);
      }

      left.append(avatar, info);

      // Right column: Còn phải thu (or Chờ hoàn) + Lợi nhuận (with Chờ NET guard)
      const right = doc.createElement('div');
      right.className = 'ops-crm-card-right';

      const debtLbl = doc.createElement('div');
      debtLbl.className = 'ops-crm-metric-lbl';
      debtLbl.textContent = (c.pendingRefundVnd > 0 && c.remainingDebtVnd === 0) ? 'Chờ hoàn' : 'Còn phải thu';
      const debtVal = doc.createElement('div');
      if (c.pendingRefundVnd > 0 && c.remainingDebtVnd === 0) {
        debtVal.className = 'ops-crm-metric-val ops-crm-refund-text';
        debtVal.textContent = formatVnd(c.pendingRefundVnd);
      } else {
        debtVal.className = `ops-crm-metric-val ${c.remainingDebtVnd > 0 ? 'ops-crm-debt-text' : 'ops-crm-profit-text'}`;
        debtVal.textContent = formatVnd(c.remainingDebtVnd);
      }
      right.append(debtLbl, debtVal);

      if (c.pendingRefundVnd > 0 && c.remainingDebtVnd > 0) {
        const refSub = doc.createElement('div');
        refSub.className = 'ops-crm-metric-sub ops-crm-refund-text';
        refSub.textContent = `Chờ hoàn ${formatVnd(c.pendingRefundVnd)}`;
        right.appendChild(refSub);
      }

      const profDisplay = formatProfitDisplay(c);
      const profLbl = doc.createElement('div');
      profLbl.className = 'ops-crm-metric-lbl';
      profLbl.textContent = 'Lợi nhuận';
      const profVal = doc.createElement('div');
      profVal.className = `ops-crm-metric-val ${profDisplay.isPending ? 'ops-crm-pending-net-text' : 'ops-crm-profit-text'}`;
      profVal.textContent = profDisplay.main;
      right.append(profLbl, profVal);
      if (profDisplay.sub) {
        const profSub = doc.createElement('div');
        profSub.className = 'ops-crm-metric-sub';
        profSub.textContent = profDisplay.sub;
        right.appendChild(profSub);
      }

      card.append(left, right);
      const onOpen = () => openCustomerDetail(c.customerId);
      card.addEventListener('click', onOpen);
      card.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          onOpen();
        }
      });
      listEl.appendChild(card);
    }

    container.appendChild(listEl);

    const pager = doc.createElement('div');
    pager.className = 'ops-crm-pagination';
    pager.setAttribute('data-crm-pagination', '1');
    const info = doc.createElement('span');
    info.textContent = `Hiển thị ${startIdx + 1}–${startIdx + pageRows.length} / ${filtered.length} khách hàng`;
    pager.appendChild(info);

    if (totalPages > 1) {
      const btnWrap = doc.createElement('div');
      btnWrap.className = 'ops-crm-inline-row';
      const prevBtn = doc.createElement('button');
      prevBtn.type = 'button';
      prevBtn.className = 'ops-crm-btn ops-crm-btn-sm';
      prevBtn.disabled = state.page <= 1;
      prevBtn.textContent = 'Trước';
      prevBtn.addEventListener('click', () => {
        if (state.page > 1) {
          state.page -= 1;
          persistListState();
          renderListOnly();
        }
      });
      const pageTxt = doc.createElement('span');
      pageTxt.textContent = `${state.page}/${totalPages}`;
      const nextBtn = doc.createElement('button');
      nextBtn.type = 'button';
      nextBtn.className = 'ops-crm-btn ops-crm-btn-sm';
      nextBtn.disabled = state.page >= totalPages;
      nextBtn.textContent = 'Sau';
      nextBtn.addEventListener('click', () => {
        if (state.page < totalPages) {
          state.page += 1;
          persistListState();
          renderListOnly();
        }
      });
      btnWrap.append(prevBtn, pageTxt, nextBtn);
      pager.appendChild(btnWrap);
    }
    container.appendChild(pager);
  }

  function renderListOnly() {
    if (listContainerEl && !state.selectedCustomerId) {
      renderCustomerListInto(listContainerEl);
    }
  }

  function handleOpenOrderFromCrm(orderCode) {
    if (!orderCode) return;
    persistListState();
    if (typeof ctx.onOpenOrderDetail === 'function') {
      ctx.onOpenOrderDetail(orderCode);
    }
  }

  function renderDetailOrdersTab(detail) {
    const wrap = doc.createElement('div');
    wrap.setAttribute('data-crm-panel', 'orders');

    if (!detail.orders.length) {
      const empty = doc.createElement('div');
      empty.className = 'ops-crm-empty';
      empty.textContent = 'Chưa có đơn hàng nào trong phạm vi của bạn.';
      wrap.appendChild(empty);
      return wrap;
    }

    for (const ord of detail.orders) {
      const row = doc.createElement('div');
      row.className = 'ops-crm-order-card';
      row.setAttribute('data-crm-order-item', String(ord.orderCode || ''));

      const top = doc.createElement('div');
      top.className = 'ops-crm-card-top';
      const codeBtn = doc.createElement('button');
      codeBtn.type = 'button';
      codeBtn.className = 'ops-crm-order-link';
      codeBtn.style.fontSize = '13.5px';
      codeBtn.textContent = String(ord.orderCode || 'Đơn hàng');
      codeBtn.addEventListener('click', () => handleOpenOrderFromCrm(ord.orderCode));

      const status = doc.createElement('span');
      status.className = 'ops-crm-pill ops-crm-pill-type';
      status.setAttribute('data-crm-order-status-vi', '1');
      status.textContent = formatOrderStatusViUi(ord.statusVi || ord.statusLabel || ord.status);
      top.append(codeBtn, status);

      const firstItem = Array.isArray(ord.items) && ord.items.length > 0 && ord.items[0] && typeof ord.items[0] === 'object'
        ? ord.items[0]
        : null;
      const desc = doc.createElement('div');
      desc.style.fontWeight = '700';
      desc.style.fontSize = '13px';
      desc.style.marginTop = '3px';
      desc.textContent = String(
        ord.serviceName || ord.hotelName || firstItem?.serviceName || firstItem?.hotelName || firstItem?.itemName || 'Dịch vụ lưu trú'
      ).trim();

      const bookingDateRaw = String(ord.bookingDate || ord.bookedDate || ord.bookedAt || ord.createdDateVn || ord.createdAt || '').trim();
      const checkInRaw = String(ord.checkIn || ord.checkInDate || firstItem?.checkIn || firstItem?.checkInDate || firstItem?.departureDate || '').trim();
      const checkOutRaw = String(ord.checkOut || ord.checkOutDate || firstItem?.checkOut || firstItem?.checkOutDate || firstItem?.returnDate || '').trim();
      const metaParts = [];
      if (bookingDateRaw) {
        metaParts.push(`Ngày đặt: ${formatDateVi(bookingDateRaw.slice(0, 10))}`);
      }
      if (checkInRaw && checkOutRaw) {
        metaParts.push(`Nhận phòng: ${formatDateVi(checkInRaw)} – Trả phòng: ${formatDateVi(checkOutRaw)}`);
      } else if (checkInRaw) {
        metaParts.push(`Nhận phòng: ${formatDateVi(checkInRaw)}`);
      } else if (checkOutRaw) {
        metaParts.push(`Trả phòng: ${formatDateVi(checkOutRaw)}`);
      }
      if (access.scope === 'all' && (ord.salesName || ord.salesEmail)) {
        metaParts.push(`Sales: ${ord.salesName || ord.salesEmail}`);
      }
      const metaEl = doc.createElement('div');
      metaEl.style.fontSize = '11.5px';
      metaEl.style.color = '#6B7280';
      metaEl.setAttribute('data-crm-order-dates', '1');
      metaEl.textContent = metaParts.join(' · ');

      const recVnd = Math.round(Number(ord.totalReceivableVnd ?? ord.totalReceivable ?? ord.totalRevenueVnd ?? 0) || 0);
      const paidVnd = Math.round(Number(ord.actualReceivedVnd ?? ord.actualReceived ?? 0) || 0);
      const remVnd = Math.max(0, Math.round(Number(ord.remainingDebtVnd ?? ord.remainingReceivable ?? Math.max(0, recVnd - paidVnd)) || 0));
      const pendRef = Math.max(0, Math.round(Number(ord.pendingRefundVnd ?? 0) || 0));
      const rawProf = ord.orderProfitVnd !== undefined ? ord.orderProfitVnd : (ord.orderProfit !== undefined ? ord.orderProfit : ord.profitVnd);
      const isPendingNet = ord.hasCompleteNet === false || rawProf === null || rawProf === undefined;

      const grid = doc.createElement('div');
      grid.className = 'ops-crm-order-grid';
      const mkCell = (lbl, val, cls = '') => {
        const d = doc.createElement('div');
        d.textContent = `${lbl}: `;
        const b = doc.createElement('strong');
        if (cls) b.className = cls;
        b.textContent = val;
        d.appendChild(b);
        return d;
      };
      grid.append(
        mkCell('Phải thu', formatVnd(recVnd)),
        mkCell('Đã thu', formatVnd(paidVnd)),
        pendRef > 0
          ? mkCell('Chờ hoàn', formatVnd(pendRef), 'ops-crm-refund-text')
          : mkCell('Còn phải thu', formatVnd(remVnd), remVnd > 0 ? 'ops-crm-debt-text' : 'ops-crm-profit-text'),
        mkCell('Lợi nhuận', isPendingNet ? 'Chờ NET' : formatVnd(rawProf), isPendingNet ? 'ops-crm-pending-net-text' : 'ops-crm-profit-text')
      );

      row.append(top, desc);
      if (metaParts.length) row.appendChild(metaEl);
      row.appendChild(grid);

      if (ord.orderCode && typeof ctx.onOpenOrderDetail === 'function') {
        const foot = doc.createElement('div');
        foot.style.textAlign = 'right';
        foot.style.marginTop = '4px';
        const viewBtn = doc.createElement('button');
        viewBtn.type = 'button';
        viewBtn.className = 'ops-crm-order-link';
        viewBtn.textContent = 'Xem đơn >';
        viewBtn.addEventListener('click', () => handleOpenOrderFromCrm(ord.orderCode));
        foot.appendChild(viewBtn);
        row.appendChild(foot);
      }

      wrap.appendChild(row);
    }
    return wrap;
  }

  function renderDetailDebtsTab(detail) {
    const wrap = doc.createElement('div');
    wrap.setAttribute('data-crm-panel', 'debts');

    const kpiGrid = doc.createElement('div');
    kpiGrid.className = 'ops-crm-kpi-grid';
    const kpis = [
      { key: 'totalReceivable', label: 'Tổng phải thu', value: formatVnd(detail.debts.totalReceivableVnd), cls: '' },
      { key: 'totalReceived', label: 'Đã thu', value: formatVnd(detail.debts.totalReceivedVnd), cls: 'ops-crm-profit-text' },
      {
        key: 'remainingDebt',
        label: detail.debts.pendingRefundVnd > 0 && detail.debts.remainingDebtVnd === 0 ? 'Chờ hoàn' : 'Còn phải thu',
        value: detail.debts.pendingRefundVnd > 0 && detail.debts.remainingDebtVnd === 0
          ? formatVnd(detail.debts.pendingRefundVnd)
          : formatVnd(detail.debts.remainingDebtVnd),
        cls: detail.debts.pendingRefundVnd > 0 && detail.debts.remainingDebtVnd === 0
          ? 'ops-crm-refund-text'
          : (detail.debts.remainingDebtVnd > 0 ? 'ops-crm-debt-text' : 'ops-crm-profit-text')
      }
    ];
    for (const k of kpis) {
      const box = doc.createElement('div');
      box.className = 'ops-crm-kpi-box';
      box.setAttribute('data-crm-debt-kpi', k.key);
      const lbl = doc.createElement('div');
      lbl.className = 'ops-crm-kpi-lbl';
      lbl.textContent = k.label;
      const val = doc.createElement('div');
      val.className = `ops-crm-kpi-val ${k.cls}`;
      val.textContent = k.value;
      box.append(lbl, val);
      kpiGrid.appendChild(box);
    }
    wrap.appendChild(kpiGrid);

    if (detail.debts.pendingRefundVnd > 0) {
      const refAlert = doc.createElement('div');
      refAlert.className = 'ops-crm-warning-box';
      refAlert.setAttribute('data-crm-pending-refund-alert', '1');
      refAlert.textContent = `Chờ hoàn tiền khách: ${formatVnd(detail.debts.pendingRefundVnd)} (từ đơn hủy đã thu tiền chưa hoàn).`;
      wrap.appendChild(refAlert);
    }

    const items = Array.isArray(detail.debts.items) ? detail.debts.items : [];
    if (!items.length) {
      const empty = doc.createElement('div');
      empty.className = 'ops-crm-empty';
      empty.textContent = 'Không có khoản công nợ tồn đọng trong phạm vi hiện tại.';
      wrap.appendChild(empty);
      return wrap;
    }

    for (const item of items) {
      const row = doc.createElement('div');
      row.className = 'ops-crm-order-card';
      const top = doc.createElement('div');
      top.className = 'ops-crm-card-top';
      const title = doc.createElement('strong');
      title.style.color = '#7C2D3E';
      title.textContent = String(item.orderCode || 'Khoản công nợ');
      const pendRef = Math.max(0, Math.round(Number(item.pendingRefundVnd ?? 0) || 0));
      const rem = Math.max(0, Math.round(Number(item.remainingDebtVnd ?? item.remainingReceivable ?? 0) || 0));
      const badge = doc.createElement('span');
      badge.className = `ops-crm-pill ${pendRef > 0 ? 'ops-crm-pill-locked' : 'ops-crm-pill-pending'}`;
      badge.textContent = pendRef > 0 ? `Chờ hoàn ${formatVnd(pendRef)}` : `Còn phải thu ${formatVnd(rem)}`;
      top.append(title, badge);

      const info = doc.createElement('div');
      info.style.fontSize = '12px';
      info.style.color = '#4B5563';
      info.style.marginTop = '4px';
      info.textContent = `Tổng: ${formatVnd(item.totalReceivableVnd ?? item.totalReceivable ?? 0)} · Đã thu: ${formatVnd(item.actualReceivedVnd ?? item.actualReceived ?? 0)} · Còn lại: ${formatVnd(rem)}`;
      row.append(top, info);

      if (item.orderCode && typeof ctx.onOpenOrderDetail === 'function') {
        const foot = doc.createElement('div');
        foot.style.textAlign = 'right';
        foot.style.marginTop = '4px';
        const viewBtn = doc.createElement('button');
        viewBtn.type = 'button';
        viewBtn.className = 'ops-crm-order-link';
        viewBtn.textContent = 'Xem đơn >';
        viewBtn.addEventListener('click', () => handleOpenOrderFromCrm(item.orderCode));
        foot.appendChild(viewBtn);
        row.appendChild(foot);
      }
      wrap.appendChild(row);
    }
    return wrap;
  }

  function renderDetailProfileTab(detail) {
    const p = detail.profile;
    const wrap = doc.createElement('div');
    wrap.setAttribute('data-crm-panel', 'profile');

    // Block 1: Tài khoản CTV / Đại lý — STRICTLY 0-DOM for Khách lẻ (RETAIL)!
    if (p.customerType === 'CTV' || p.customerType === 'AGENCY') {
      const secAcc = doc.createElement('div');
      secAcc.className = 'ops-crm-section';
      secAcc.setAttribute('data-crm-ctv-account-block', '1');

      const secAccTitle = doc.createElement('div');
      secAccTitle.className = 'ops-crm-section-title';
      const titleTxt = doc.createElement('span');
      titleTxt.textContent = 'Tài khoản CTV / Đại lý';
      secAccTitle.appendChild(titleTxt);

      // Lock / Unlock button right at header corner (J04) — STRICTLY Founder (BW) ONLY, 0-DOM for Sales & Lan Anh BP!
      const isLocked = normalizeActivationStatus(p.activationStatus) === 'LOCKED';
      if (access.canLockCtv === true) {
        const lockBtn = doc.createElement('button');
        lockBtn.type = 'button';
        lockBtn.className = isLocked ? 'ops-crm-btn ops-crm-btn-sm' : 'ops-crm-btn ops-crm-btn-danger ops-crm-btn-sm';
        lockBtn.setAttribute('data-action', 'crm-toggle-ctv-lock');
        lockBtn.textContent = isLocked ? 'Mở khóa tài khoản CTV' : 'Khóa tài khoản CTV';
        lockBtn.addEventListener('click', () => {
          state.lockConfirmOpen = !state.lockConfirmOpen;
          render();
        });
        secAccTitle.appendChild(lockBtn);
      }
      secAcc.appendChild(secAccTitle);

      const actInfo = getActivationBadgeInfo(p.activationStatus);
      const isUnregistered = normalizeActivationStatus(p.activationStatus) === 'UNREGISTERED';

      const accList = doc.createElement('div');
      accList.className = 'ops-crm-kv-list';

      const rSt = doc.createElement('div');
      rSt.className = 'ops-crm-kv-row';
      const kSt = doc.createElement('span');
      kSt.className = 'ops-crm-kv-key';
      kSt.textContent = 'Trạng thái';
      const stPill = doc.createElement('span');
      stPill.className = `ops-crm-pill ${actInfo.cls}`;
      stPill.setAttribute('data-crm-activation-status', p.activationStatus);
      stPill.textContent = actInfo.label;
      rSt.append(kSt, stPill);
      accList.appendChild(rSt);

      const rCode = doc.createElement('div');
      rCode.className = 'ops-crm-kv-row';
      const kCode = doc.createElement('span');
      kCode.className = 'ops-crm-kv-key';
      kCode.textContent = 'Mã CTV / Tài khoản';
      const vCode = doc.createElement('span');
      vCode.className = 'ops-crm-kv-val';
      vCode.style.color = '#7C2D3E';
      vCode.textContent = isUnregistered ? 'Chưa đăng ký' : (p.ctvCode || p.ctvUid || p.profileCode || '---');
      rCode.append(kCode, vCode);
      accList.appendChild(rCode);

      // Unregistered CTV/Agency MUST NOT show '0 điểm'
      const rPts = doc.createElement('div');
      rPts.className = 'ops-crm-kv-row';
      const kPts = doc.createElement('span');
      kPts.className = 'ops-crm-kv-key';
      kPts.textContent = 'Điểm & Hạng thành viên';
      const vPts = doc.createElement('span');
      vPts.className = 'ops-crm-kv-val';
      vPts.setAttribute('data-crm-loyalty-summary', '1');
      if (isUnregistered) {
        vPts.textContent = 'Chưa đăng ký tài khoản';
      } else {
        const ptsTxt = p.loyaltyPoints !== null ? `${p.loyaltyPoints} điểm` : 'Chưa cập nhật';
        const tierTxt = p.loyaltyTier || 'Bạc';
        vPts.textContent = `${ptsTxt} · Hạng ${tierTxt}`;
      }
      rPts.append(kPts, vPts);
      accList.appendChild(rPts);

      secAcc.appendChild(accList);

      if (access.canLockCtv === true && state.lockConfirmOpen) {
        const confirmBox = doc.createElement('div');
        confirmBox.className = 'ops-crm-lock-confirm';
        confirmBox.setAttribute('data-crm-lock-confirm', '1');
        const warn = doc.createElement('p');
        warn.style.margin = '0 0 8px';
        warn.style.fontSize = '12px';
        warn.style.color = '#991B1B';
        warn.textContent = isLocked
          ? 'Xác nhận mở khóa để tài khoản CTV đăng nhập lại vào Cổng CTV (bảo toàn đơn hàng, điểm và voucher).'
          : 'Cảnh báo: Khóa tài khoản CTV sẽ thu hồi phiên đăng nhập tức thì trên mọi thiết bị (đá phiên tức thì) và chặn đăng nhập lại; toàn bộ đơn hàng, điểm và voucher được bảo toàn.';
        const reasonInp = doc.createElement('input');
        reasonInp.type = 'text';
        reasonInp.className = 'ops-crm-input';
        reasonInp.setAttribute('data-crm-lock-reason', '1');
        reasonInp.placeholder = isLocked ? 'Lý do mở khóa tài khoản...' : 'Nhập lý do khóa tài khoản CTV (bắt buộc)...';
        const btnRow = doc.createElement('div');
        btnRow.className = 'ops-crm-inline-row';
        btnRow.style.marginTop = '8px';
        const confirmBtn = doc.createElement('button');
        confirmBtn.type = 'button';
        confirmBtn.className = isLocked ? 'ops-crm-btn ops-crm-btn-primary ops-crm-btn-sm' : 'ops-crm-btn ops-crm-btn-danger ops-crm-btn-sm';
        confirmBtn.setAttribute('data-action', 'crm-confirm-ctv-lock');
        confirmBtn.textContent = isLocked ? 'Xác nhận mở khóa' : 'Xác nhận khóa & đá phiên ngay';
        confirmBtn.addEventListener('click', async () => {
          const reason = reasonInp.value.trim();
          if (!isLocked && !reason) {
            toast('Vui lòng nhập lý do khóa tài khoản CTV.', 'warn');
            return;
          }
          try {
            if (isLocked) {
              if (typeof client.unlockCtvAccountFromCrm === 'function') {
                await client.unlockCtvAccountFromCrm(p.customerId, p.ctvUid, reason || 'Founder mở khóa');
              }
              p.activationStatus = 'ACTIVATED';
              toast('Đã mở khóa tài khoản CTV thành công.', 'success');
            } else {
              if (typeof client.lockCtvAccountFromCrm === 'function') {
                await client.lockCtvAccountFromCrm(p.customerId, p.ctvUid, reason);
              }
              p.activationStatus = 'LOCKED';
              toast('Đã khóa tài khoản CTV và thu hồi phiên đăng nhập tức thì.', 'success');
            }
            const idxInList = state.customers.findIndex((x) => x.customerId === p.customerId);
            if (idxInList >= 0) state.customers[idxInList].activationStatus = p.activationStatus;
            state.lockConfirmOpen = false;
            render();
          } catch (err) {
            toast(err?.message || 'Không thể cập nhật trạng thái khóa tài khoản CTV.', 'error');
          }
        });
        const cancelBtn = doc.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'ops-crm-btn ops-crm-btn-sm';
        cancelBtn.textContent = 'Hủy';
        cancelBtn.addEventListener('click', () => {
          state.lockConfirmOpen = false;
          render();
        });
        btnRow.append(confirmBtn, cancelBtn);
        confirmBox.append(warn, reasonInp, btnRow);
        secAcc.appendChild(confirmBox);
      }

      wrap.appendChild(secAcc);
    }

    // Block 2: Thông tin khách hàng (clean view IMG_24/IMG_25; click Sửa to open multi-phone & Sales alias editing)
    const secInfo = doc.createElement('div');
    secInfo.className = 'ops-crm-section';
    const secInfoTitle = doc.createElement('div');
    secInfoTitle.className = 'ops-crm-section-title';
    const infoTitleTxt = doc.createElement('span');
    infoTitleTxt.textContent = 'Thông tin khách hàng';
    secInfoTitle.appendChild(infoTitleTxt);

    if (!access.readOnly) {
      const editBtn = doc.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'ops-crm-btn ops-crm-btn-sm';
      editBtn.setAttribute('data-action', 'crm-toggle-edit-profile');
      editBtn.textContent = state.profileEditMode ? 'Đóng sửa' : 'Sửa';
      editBtn.addEventListener('click', () => {
        state.profileEditMode = !state.profileEditMode;
        render();
      });
      secInfoTitle.appendChild(editBtn);
    }
    secInfo.appendChild(secInfoTitle);

    const kvList = doc.createElement('div');
    kvList.className = 'ops-crm-kv-list';
    const appendKv = (keyText, valNodeOrText, dataAttr = '') => {
      const row = doc.createElement('div');
      row.className = 'ops-crm-kv-row';
      const k = doc.createElement('span');
      k.className = 'ops-crm-kv-key';
      k.textContent = keyText;
      const v = doc.createElement('span');
      v.className = 'ops-crm-kv-val';
      if (dataAttr) v.setAttribute(dataAttr, '1');
      if (typeof valNodeOrText === 'string') v.textContent = valNodeOrText || '---';
      else if (valNodeOrText) v.appendChild(valNodeOrText);
      row.append(k, v);
      kvList.appendChild(row);
    };

    appendKv('Mã khách hàng', p.profileCode || '---', 'data-crm-profile-code');
    appendKv('Loại khách', getCustomerTypeLabel(p.customerType));
    appendKv('Tên khách hàng', p.officialName || p.displayName || '---', 'data-crm-official-name');
    if (p.aliasName && p.aliasName !== p.officialName) {
      appendKv('Tên gọi riêng', p.aliasName);
    }

    // Ngày sinh (compact display in view mode keeping data-crm-birthdate-input="1" for DOM parity; ZERO Giới tính!)
    const dobViewInp = doc.createElement('input');
    dobViewInp.type = 'date';
    dobViewInp.className = state.profileEditMode ? 'ops-crm-input' : 'ops-crm-inline-readonly';
    dobViewInp.setAttribute('data-crm-birthdate-input', '1');
    dobViewInp.value = /^\d{4}-\d{2}-\d{2}$/.test(p.birthDate) ? p.birthDate : '';
    dobViewInp.readOnly = !state.profileEditMode || access.readOnly;
    dobViewInp.disabled = !state.profileEditMode || access.readOnly;
    appendKv('Ngày sinh', dobViewInp);

    // Phones summary in view mode (shows verified/unverified badges cleanly)
    const phonesSummaryWrap = doc.createElement('div');
    phonesSummaryWrap.style.display = 'flex';
    phonesSummaryWrap.style.flexDirection = 'column';
    phonesSummaryWrap.style.alignItems = 'flex-end';
    phonesSummaryWrap.style.gap = '3px';
    if (!p.phones.length) {
      phonesSummaryWrap.textContent = 'Chưa có SĐT';
    } else {
      for (const ph of p.phones) {
        const line = doc.createElement('div');
        line.className = 'ops-crm-inline-row';
        line.style.justifyContent = 'flex-end';
        const numSpan = doc.createElement('span');
        numSpan.textContent = ph.raw;
        const badge = doc.createElement('span');
        badge.className = `ops-crm-pill ${ph.verified ? 'ops-crm-pill-active' : 'ops-crm-pill-unverified'}`;
        badge.setAttribute('data-phone-verified', ph.verified ? 'true' : 'false');
        badge.textContent = ph.verified ? 'Đã xác thực' : 'Chưa xác thực';
        line.append(numSpan, badge);
        phonesSummaryWrap.appendChild(line);
      }
    }
    appendKv('Điện thoại', phonesSummaryWrap);
    appendKv('Email', p.email || '---');
    appendKv('Địa chỉ', p.address || '---');
    appendKv('Tỉnh / TP', p.province || '---');
    appendKv('Nguồn khách', p.sourceLabel);

    // Founder view adds Phụ trách & Người tạo right above Ngày tạo (IMG_25)
    if (access.scope === 'all') {
      appendKv('Phụ trách', p.salesName || '---');
      appendKv('Người tạo', p.createdByName || '---');
    }
    appendKv('Ngày tạo', formatDateVi(p.createdAt) || '---');
    secInfo.appendChild(kvList);

    // Edit Mode Panel (opened ONLY on clicking Sửa; allows editing aliasName, birthDate, source, and adding multiple phones)
    if (!access.readOnly && state.profileEditMode) {
      const editBox = doc.createElement('div');
      editBox.setAttribute('data-crm-profile-edit-panel', '1');
      editBox.style.marginTop = '10px';
      editBox.style.paddingTop = '10px';
      editBox.style.borderTop = '1px dashed #E5D4DA';

      // Sales private alias
      const aliasWrap = doc.createElement('div');
      aliasWrap.style.marginBottom = '8px';
      const lAlias = doc.createElement('label');
      lAlias.className = 'ops-crm-field-lbl';
      lAlias.textContent = 'Tên gọi riêng do Sales đặt (không đổi tên gốc)';
      const aliasRow = doc.createElement('div');
      aliasRow.className = 'ops-crm-inline-row';
      const aliasInp = doc.createElement('input');
      aliasInp.type = 'text';
      aliasInp.className = 'ops-crm-input';
      aliasInp.style.flex = '1';
      aliasInp.setAttribute('data-crm-alias-input', '1');
      aliasInp.value = p.aliasName || '';
      aliasInp.placeholder = 'Nhập tên gợi nhớ riêng của bạn...';
      const saveAliasBtn = doc.createElement('button');
      saveAliasBtn.type = 'button';
      saveAliasBtn.className = 'ops-crm-btn ops-crm-btn-sm';
      saveAliasBtn.setAttribute('data-action', 'crm-save-alias');
      saveAliasBtn.textContent = 'Lưu tên';
      saveAliasBtn.addEventListener('click', async () => {
        const nextAlias = aliasInp.value.trim();
        try {
          if (typeof client.updateCrmCustomerAlias === 'function') {
            await client.updateCrmCustomerAlias(p.customerId, nextAlias);
          }
          p.aliasName = nextAlias;
          p.displayName = nextAlias || p.officialName || p.profileCode;
          toast('Đã lưu tên gọi riêng của bạn.', 'success');
          render();
        } catch (err) {
          toast(err?.message || 'Không thể lưu tên gọi riêng.', 'error');
        }
      });
      aliasRow.append(aliasInp, saveAliasBtn);
      aliasWrap.append(lAlias, aliasRow);

      // Source & Birthdate save
      const srcWrap = doc.createElement('div');
      srcWrap.className = 'ops-crm-field-grid';
      srcWrap.style.marginBottom = '8px';

      const srcCol = doc.createElement('div');
      const srcLbl = doc.createElement('label');
      srcLbl.className = 'ops-crm-field-lbl';
      srcLbl.textContent = 'Nguồn khách';
      appendCrmRequiredStar(doc, srcLbl);
      const srcSel = doc.createElement('select');
      srcSel.className = 'ops-crm-select';
      srcSel.setAttribute('data-crm-edit-source', '1');
      srcSel.required = true;
      const optEditEmpty = doc.createElement('option');
      optEditEmpty.value = '';
      optEditEmpty.textContent = '-- Chọn nguồn khách --';
      srcSel.appendChild(optEditEmpty);
      const validEditSrcKey = normalizeStrictCrmSourceKey(p.sourceKey);
      for (const optDef of CRM_SOURCE_OPTIONS_T31.filter((x) => x.value !== 'all')) {
        const o = doc.createElement('option');
        o.value = optDef.value;
        o.textContent = optDef.label;
        if (validEditSrcKey === optDef.value) o.selected = true;
        srcSel.appendChild(o);
      }
      srcCol.append(srcLbl, srcSel);

      const emailCol = doc.createElement('div');
      const emailLbl = doc.createElement('label');
      emailLbl.className = 'ops-crm-field-lbl';
      emailLbl.textContent = 'Email';
      const emailInp = doc.createElement('input');
      emailInp.type = 'email';
      emailInp.className = 'ops-crm-input';
      emailInp.value = p.email || '';
      emailCol.append(emailLbl, emailInp);
      srcWrap.append(srcCol, emailCol);

      const saveProfBtn = doc.createElement('button');
      saveProfBtn.type = 'button';
      saveProfBtn.className = 'ops-crm-btn ops-crm-btn-primary ops-crm-btn-sm';
      saveProfBtn.setAttribute('data-action', 'crm-save-profile');
      saveProfBtn.style.marginBottom = '10px';
      saveProfBtn.textContent = 'Lưu thông tin';
      saveProfBtn.addEventListener('click', async () => {
        const nextDob = dobViewInp.value.trim();
        const nextSourceKey = normalizeStrictCrmSourceKey(srcSel.value);
        const nextEmail = emailInp.value.trim();
        if (!nextSourceKey) {
          toast('Vui lòng chọn Nguồn khách hàng (bắt buộc).', 'warn');
          srcSel.focus();
          return;
        }
        try {
          if (typeof client.updateCrmCustomerProfile === 'function') {
            await client.updateCrmCustomerProfile(p.customerId, {
              strictRequired: true,
              birthDate: nextDob,
              customerSource: nextSourceKey,
              sourceChannel: nextSourceKey,
              sourceLabel: normalizeCrmSourceUi(nextSourceKey),
              email: nextEmail
            });
          }
          p.birthDate = nextDob;
          p.sourceKey = nextSourceKey;
          p.sourceLabel = normalizeCrmSourceUi(nextSourceKey);
          p.email = nextEmail;
          toast('Đã cập nhật thông tin khách hàng.', 'success');
          render();
        } catch (err) {
          toast(err?.message || 'Không thể cập nhật thông tin khách hàng.', 'error');
        }
      });

      // Multi-phone addition
      const phoneLbl = doc.createElement('label');
      phoneLbl.className = 'ops-crm-field-lbl';
      phoneLbl.textContent = 'Thêm số điện thoại phụ';
      const addPhRow = doc.createElement('div');
      addPhRow.className = 'ops-crm-inline-row';
      const addPhInp = doc.createElement('input');
      addPhInp.type = 'tel';
      addPhInp.className = 'ops-crm-input';
      addPhInp.style.flex = '1';
      addPhInp.setAttribute('data-crm-add-phone-input', '1');
      addPhInp.placeholder = 'Nhập số điện thoại phụ...';
      const addPhBtn = doc.createElement('button');
      addPhBtn.type = 'button';
      addPhBtn.className = 'ops-crm-btn ops-crm-btn-sm';
      addPhBtn.setAttribute('data-action', 'crm-add-phone');
      addPhBtn.textContent = '+ Thêm SĐT';
      addPhBtn.addEventListener('click', async () => {
        const phoneVal = addPhInp.value.trim();
        if (!phoneVal) {
          toast('Vui lòng nhập số điện thoại cần thêm.', 'warn');
          return;
        }
        try {
          if (typeof client.addCrmCustomerPhone === 'function') {
            await client.addCrmCustomerPhone(p.customerId, phoneVal);
          }
          p.phones.push({ raw: phoneVal, digits: phoneVal.replace(/\D/g, ''), verified: false });
          toast('Đã thêm số điện thoại phụ (Chưa xác thực).', 'success');
          render();
        } catch (err) {
          toast(err?.message || 'Không thể thêm số điện thoại.', 'error');
        }
      });
      addPhRow.append(addPhInp, addPhBtn);

      editBox.append(aliasWrap, srcWrap, saveProfBtn, phoneLbl, addPhRow);
      secInfo.appendChild(editBox);
    }

    wrap.appendChild(secInfo);

    // Block 3 (Bottom of Tab Thông tin): Founder (BW) ONLY Master Actions (Ghép / Tách / Chuyển phụ trách + Near-match suggestions)
    if (access.canManageMasterCrm === true) {
      const secMaster = doc.createElement('div');
      secMaster.className = 'ops-crm-section';
      secMaster.setAttribute('data-crm-founder-master-actions', '1');

      const mTitle = doc.createElement('div');
      mTitle.className = 'ops-crm-section-title';
      mTitle.textContent = 'Quản trị hồ sơ gốc (Chỉ Founder)';
      secMaster.appendChild(mTitle);

      const mBtnRow = doc.createElement('div');
      mBtnRow.className = 'ops-crm-inline-row';
      for (const [actKey, actAttr, actLabel] of [
        ['merge', 'crm-merge-profile', 'Ghép hồ sơ'],
        ['split', 'crm-split-profile', 'Tách hồ sơ'],
        ['transfer', 'crm-transfer-owner', 'Chuyển phụ trách']
      ]) {
        const b = doc.createElement('button');
        b.type = 'button';
        b.className = `ops-crm-btn ops-crm-btn-sm${state.founderActionPanel === actKey ? ' ops-crm-btn-primary' : ''}`;
        b.setAttribute('data-action', actAttr);
        b.textContent = actLabel;
        b.addEventListener('click', () => {
          state.founderActionPanel = state.founderActionPanel === actKey ? '' : actKey;
          render();
        });
        mBtnRow.appendChild(b);
      }
      secMaster.appendChild(mBtnRow);

      if (state.founderActionPanel) {
        const actForm = doc.createElement('div');
        actForm.style.marginTop = '8px';
        actForm.style.padding = '8px';
        actForm.style.borderRadius = '9px';
        actForm.style.background = '#FFF5F7';
        actForm.setAttribute('data-crm-founder-action-form', state.founderActionPanel);

        const inp = doc.createElement('input');
        inp.type = 'text';
        inp.className = 'ops-crm-input';
        inp.style.marginBottom = '6px';
        inp.placeholder = state.founderActionPanel === 'merge'
          ? 'Nhập mã/ID hồ sơ phụ cần ghép vào hồ sơ này...'
          : (state.founderActionPanel === 'split'
            ? 'Nhập SĐT hoặc Sales cần tách thành hồ sơ riêng...'
            : 'Nhập email Sales mới được chuyển phụ trách...');

        const submitAct = doc.createElement('button');
        submitAct.type = 'button';
        submitAct.className = 'ops-crm-btn ops-crm-btn-primary ops-crm-btn-sm';
        submitAct.textContent = 'Xác nhận thực hiện';
        submitAct.addEventListener('click', async () => {
          const val = inp.value.trim();
          if (!val) {
            toast('Vui lòng nhập thông tin cần xử lý.', 'warn');
            return;
          }
          try {
            if (state.founderActionPanel === 'merge' && typeof client.resolveCrmFounderMergeClaim === 'function') {
              await client.resolveCrmFounderMergeClaim({
                mode: 'merge',
                targetCustomerId: p.customerId,
                sourceCustomerIds: [val]
              });
              toast('Đã gửi lệnh ghép hồ sơ gốc.', 'success');
            } else if (state.founderActionPanel === 'split' && typeof client.resolveCrmFounderMergeClaim === 'function') {
              await client.resolveCrmFounderMergeClaim({
                mode: 'split',
                targetCustomerId: p.customerId,
                splitTarget: val
              });
              toast('Đã gửi lệnh tách hồ sơ.', 'success');
            } else if (state.founderActionPanel === 'transfer' && typeof client.updateCrmCustomerProfile === 'function') {
              await client.updateCrmCustomerProfile(p.customerId, { transferSalesEmail: val });
              toast('Đã chuyển Sales phụ trách hồ sơ.', 'success');
            }
            state.founderActionPanel = '';
            render();
          } catch (err) {
            toast(err?.message || 'Không thể thực hiện thao tác quản trị hồ sơ.', 'error');
          }
        });
        actForm.append(inp, submitAct);
        secMaster.appendChild(actForm);
      }

      // Near-match suggestions block for Founder manual approval (ZERO auto-merge!)
      const nmWrap = doc.createElement('div');
      nmWrap.setAttribute('data-crm-near-match-suggestions', '1');
      nmWrap.style.marginTop = '10px';
      const nmTitle = doc.createElement('div');
      nmTitle.style.fontSize = '12px';
      nmTitle.style.fontWeight = '700';
      nmTitle.style.color = '#7C2D3E';
      nmTitle.style.marginBottom = '4px';
      nmTitle.textContent = 'Gợi ý hồ sơ gần giống cần Founder duyệt (không tự gộp)';
      nmWrap.appendChild(nmTitle);

      const nearList = Array.isArray(detail.nearMatchSuggestions) ? detail.nearMatchSuggestions : [];
      if (!nearList.length) {
        const emptyNm = doc.createElement('div');
        emptyNm.style.fontSize = '11.5px';
        emptyNm.style.color = '#6B7280';
        emptyNm.textContent = 'Chưa phát hiện hồ sơ gần giống cần duyệt.';
        nmWrap.appendChild(emptyNm);
      } else {
        for (const nm of nearList) {
          const nmItem = doc.createElement('div');
          nmItem.className = 'ops-crm-phone-row';
          nmItem.setAttribute('data-crm-near-match-item', String(nm.customerId || nm.candidateCustomerId || ''));
          const nmTxt = doc.createElement('span');
          nmTxt.style.fontSize = '12px';
          nmTxt.textContent = `${nm.profileCode || nm.candidateCode || '---'} · ${nm.officialName || nm.candidateName || ''} (${nm.reason || 'Gần giống tên'})`;
          const nmBtn = doc.createElement('button');
          nmBtn.type = 'button';
          nmBtn.className = 'ops-crm-btn ops-crm-btn-sm';
          nmBtn.textContent = 'Duyệt ghép';
          nmBtn.addEventListener('click', async () => {
            try {
              if (typeof client.resolveCrmFounderMergeClaim === 'function') {
                await client.resolveCrmFounderMergeClaim({
                  ticketId: nm.ticketId || nm.id || '',
                  targetCustomerId: p.customerId,
                  sourceCustomerIds: [nm.candidateCustomerId || nm.customerId]
                });
              }
              toast('Đã duyệt ghép hồ sơ gợi ý.', 'success');
              await openCustomerDetail(p.customerId, true);
            } catch (err) {
              toast(err?.message || 'Không thể duyệt ghép hồ sơ.', 'error');
            }
          });
          nmItem.append(nmTxt, nmBtn);
          nmWrap.appendChild(nmItem);
        }
      }
      secMaster.appendChild(nmWrap);
      wrap.appendChild(secMaster);
    }

    return wrap;
  }

  function renderDetailCareTab(detail) {
    const p = detail.profile;
    const wrap = doc.createElement('div');
    wrap.setAttribute('data-crm-panel', 'care');

    // Block 1: Lịch chăm sóc (with + CSKH button right at header per IMG_27)
    const secSched = doc.createElement('div');
    secSched.className = 'ops-crm-section';
    secSched.setAttribute('data-crm-care-schedules', '1');

    const secSchedTitle = doc.createElement('div');
    secSchedTitle.className = 'ops-crm-section-title';
    const sortedSchedules = sortCareSchedules(detail.careSchedules);
    const schedLbl = doc.createElement('span');
    schedLbl.textContent = `Lịch chăm sóc (${sortedSchedules.length})`;
    secSchedTitle.appendChild(schedLbl);

    if (!access.readOnly) {
      const openCareBtn = doc.createElement('button');
      openCareBtn.type = 'button';
      openCareBtn.className = 'ops-crm-btn ops-crm-btn-maroon ops-crm-btn-sm';
      openCareBtn.setAttribute('data-action', 'crm-open-care-form');
      openCareBtn.textContent = state.careFormOpen ? 'Đóng' : '+ CSKH';
      openCareBtn.addEventListener('click', () => {
        state.careFormOpen = !state.careFormOpen;
        if (!state.careFormOpen) state.careReminderOn = false;
        render();
      });
      secSchedTitle.appendChild(openCareBtn);
    }
    secSched.appendChild(secSchedTitle);

    // Form Thêm CSKH (IMG_28): 4 one-tap pills + Note + Optional Order/Service + Toggle Switch Đặt lịch nhắc
    if (state.careFormOpen && !access.readOnly) {
      const form = doc.createElement('form');
      form.className = 'ops-crm-care-form';
      form.setAttribute('data-crm-care-form', '1');

      const fHead = doc.createElement('div');
      fHead.className = 'ops-crm-card-top';
      fHead.style.marginBottom = '8px';
      const fTitle = doc.createElement('strong');
      fTitle.style.color = '#0B3D2E';
      fTitle.style.fontSize = '13.5px';
      fTitle.textContent = 'Thêm CSKH';
      const fClose = doc.createElement('button');
      fClose.type = 'button';
      fClose.className = 'ops-crm-order-link';
      fClose.setAttribute('aria-label', 'Đóng form CSKH');
      fClose.textContent = '×';
      fClose.addEventListener('click', () => {
        state.careFormOpen = false;
        state.careReminderOn = false;
        render();
      });
      fHead.append(fTitle, fClose);

      const pillLbl = doc.createElement('span');
      pillLbl.className = 'ops-crm-field-lbl';
      pillLbl.textContent = 'Hình thức';
      const pillGroup = doc.createElement('div');
      pillGroup.className = 'ops-crm-care-pills';
      pillGroup.setAttribute('data-crm-care-type-pills', '1');
      pillGroup.setAttribute('role', 'group');
      pillGroup.setAttribute('aria-label', 'Hình thức chăm sóc');

      const pillButtons = [];
      for (const opt of CRM_CARE_PILL_OPTIONS_T31) {
        const pb = doc.createElement('button');
        pb.type = 'button';
        const active = state.careTypeSelected === opt.value;
        pb.className = `ops-crm-care-pill${active ? ' is-active' : ''}`;
        pb.setAttribute('data-crm-care-pill', opt.value);
        pb.setAttribute('aria-pressed', active ? 'true' : 'false');
        pb.textContent = opt.label;
        pb.addEventListener('click', () => {
          state.careTypeSelected = opt.value;
          for (const btn of pillButtons) {
            const isOn = btn.getAttribute('data-crm-care-pill') === state.careTypeSelected;
            btn.classList.toggle('is-active', isOn);
            btn.setAttribute('aria-pressed', isOn ? 'true' : 'false');
          }
        });
        pillButtons.push(pb);
        pillGroup.appendChild(pb);
      }

      const noteLbl = doc.createElement('label');
      noteLbl.className = 'ops-crm-field-lbl';
      noteLbl.textContent = 'Nội dung';
      const noteTa = doc.createElement('textarea');
      noteTa.className = 'ops-crm-textarea';
      noteTa.rows = 3;
      noteTa.setAttribute('data-crm-care-note', '1');
      noteTa.placeholder = 'Ghi nhận nội dung trao đổi hoặc việc cần nhắc...';

      // Optional Order / Service selector (NOT mandatory)
      const ordLbl = doc.createElement('label');
      ordLbl.className = 'ops-crm-field-lbl';
      ordLbl.style.marginTop = '8px';
      ordLbl.textContent = 'Đơn hàng / Dịch vụ liên quan (tùy chọn)';
      const ordSel = doc.createElement('select');
      ordSel.className = 'ops-crm-select';
      ordSel.setAttribute('data-crm-care-order-select', '1');
      const noneOpt = doc.createElement('option');
      noneOpt.value = '';
      noneOpt.textContent = '-- Không chọn đơn cụ thể --';
      ordSel.appendChild(noneOpt);
      for (const o of detail.orders) {
        const oo = doc.createElement('option');
        oo.value = String(o.orderCode || '');
        oo.textContent = [o.orderCode, o.serviceName || o.hotelName].filter(Boolean).join(' · ');
        ordSel.appendChild(oo);
      }
      const svcInp = doc.createElement('input');
      svcInp.type = 'text';
      svcInp.className = 'ops-crm-input';
      svcInp.style.marginTop = '6px';
      svcInp.setAttribute('data-crm-care-service-input', '1');
      svcInp.placeholder = 'Hoặc ghi tên dịch vụ tùy chọn (VD: Combo Phú Quốc)...';

      // Green toggle switch Đặt lịch nhắc (OFF by default!)
      const toggleRow = doc.createElement('label');
      toggleRow.className = 'ops-crm-switch-row';
      const toggleTxt = doc.createElement('span');
      toggleTxt.textContent = 'Đặt lịch nhắc';
      const switchWrap = doc.createElement('span');
      switchWrap.className = 'ops-crm-switch';
      const toggleChk = doc.createElement('input');
      toggleChk.type = 'checkbox';
      toggleChk.setAttribute('data-crm-care-reminder-toggle', '1');
      toggleChk.checked = state.careReminderOn;
      const slider = doc.createElement('span');
      slider.className = 'ops-crm-switch-slider';
      switchWrap.append(toggleChk, slider);
      toggleRow.append(toggleTxt, switchWrap);

      const reminderBox = doc.createElement('div');
      reminderBox.className = 'ops-crm-field-grid';
      reminderBox.setAttribute('data-crm-care-reminder-fields', '1');
      reminderBox.hidden = !state.careReminderOn;

      const dWrap = doc.createElement('div');
      const dLbl = doc.createElement('label');
      dLbl.className = 'ops-crm-field-lbl';
      dLbl.textContent = 'Ngày';
      const dInp = doc.createElement('input');
      dInp.type = 'date';
      dInp.className = 'ops-crm-input';
      dInp.setAttribute('data-crm-care-reminder-date', '1');
      dWrap.append(dLbl, dInp);

      const tWrap = doc.createElement('div');
      const tLbl = doc.createElement('label');
      tLbl.className = 'ops-crm-field-lbl';
      tLbl.textContent = 'Giờ';
      const tInp = doc.createElement('input');
      tInp.type = 'time';
      tInp.className = 'ops-crm-input';
      tInp.setAttribute('data-crm-care-reminder-time', '1');
      tWrap.append(tLbl, tInp);

      reminderBox.append(dWrap, tWrap);

      toggleChk.addEventListener('change', () => {
        state.careReminderOn = Boolean(toggleChk.checked);
        reminderBox.hidden = !state.careReminderOn;
      });

      const actRow = doc.createElement('div');
      actRow.style.display = 'grid';
      actRow.style.gridTemplateColumns = '32% 1fr';
      actRow.style.gap = '8px';
      actRow.style.marginTop = '10px';
      const cancelBtn = doc.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'ops-crm-btn';
      cancelBtn.textContent = 'Hủy';
      cancelBtn.addEventListener('click', () => {
        state.careFormOpen = false;
        state.careReminderOn = false;
        render();
      });
      const submitBtn = doc.createElement('button');
      submitBtn.type = 'submit';
      submitBtn.className = 'ops-crm-btn ops-crm-btn-maroon';
      submitBtn.setAttribute('data-action', 'crm-submit-care');
      submitBtn.textContent = 'Lưu';
      actRow.append(cancelBtn, submitBtn);

      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const note = noteTa.value.trim();
        if (!note) {
          toast('Vui lòng nhập nội dung chăm sóc.', 'warn');
          return;
        }
        const hasReminder = Boolean(toggleChk.checked);
        let reminderAt = '';
        if (hasReminder) {
          if (!dInp.value) {
            toast('Vui lòng chọn ngày nhắc.', 'warn');
            return;
          }
          reminderAt = `${dInp.value}T${tInp.value || '09:00'}:00`;
        }
        const linkedOrderCode = ordSel.value.trim();
        const linkedServiceLabel = svcInp.value.trim();
        const payload = {
          careType: state.careTypeSelected || 'call',
          note,
          ...(linkedOrderCode ? { orderCode: linkedOrderCode, linkedOrderCode } : {}),
          ...(linkedServiceLabel ? { serviceLabel: linkedServiceLabel, linkedServiceLabel } : {}),
          hasReminder,
          reminderAt
        };
        try {
          let createdLog = null;
          if (typeof client.addCrmCareLog === 'function') {
            const res = await client.addCrmCareLog(p.customerId, payload);
            createdLog = res?.careLog || res?.log || null;
          }
          const finalLog = createdLog || {
            logId: `care_${Date.now()}`,
            ...payload,
            salesName: actor.name || actor.email || 'Sales',
            createdAt: new Date().toISOString()
          };
          detail.careLogs.unshift(finalLog);
          if (finalLog.hasReminder && finalLog.reminderAt) {
            detail.careSchedules.unshift(finalLog);
          }
          state.careFormOpen = false;
          state.careReminderOn = false;
          toast('Đã lưu ghi nhận CSKH.', 'success');
          render();
        } catch (err) {
          toast(err?.message || 'Không thể lưu ghi nhận CSKH.', 'error');
        }
      });

      form.append(fHead, pillLbl, pillGroup, noteLbl, noteTa, ordLbl, ordSel, svcInp, toggleRow, reminderBox, actRow);
      secSched.appendChild(form);
    }

    if (!sortedSchedules.length) {
      const emp = doc.createElement('div');
      emp.className = 'ops-crm-empty';
      emp.textContent = 'Chưa có lịch hẹn chăm sóc nào.';
      secSched.appendChild(emp);
    } else {
      for (const { sc, meta } of sortedSchedules) {
        const logId = String(sc.logId || sc.id || '');
        const item = doc.createElement('div');
        item.className = 'ops-crm-care-item';
        item.setAttribute('data-crm-schedule-item', logId);
        item.setAttribute('data-crm-schedule-bucket', meta.bucket);

        const top = doc.createElement('div');
        top.className = 'ops-crm-card-top';
        const pill = doc.createElement('span');
        pill.className = `ops-crm-pill ${meta.cls}`;
        pill.textContent = meta.badge;
        const dt = doc.createElement('span');
        dt.style.fontSize = '11.5px';
        dt.style.color = '#6B7280';
        dt.textContent = formatShortDayMonthTime(sc.reminderAt);
        top.append(pill, dt);

        const body = doc.createElement('div');
        body.style.fontWeight = '700';
        body.style.marginTop = '4px';
        body.textContent = String(sc.note || '');

        item.append(top, body);

        const subText = [sc.linkedServiceLabel || sc.serviceLabel, sc.linkedOrderCode || sc.orderCode].filter(Boolean).join(' · ');
        if (subText) {
          const sub = doc.createElement('div');
          sub.style.fontSize = '11.5px';
          sub.style.color = '#6B7280';
          sub.textContent = subText;
          item.appendChild(sub);
        }

        if (!access.readOnly && logId) {
          const actBar = doc.createElement('div');
          actBar.className = 'ops-crm-card-top';
          actBar.style.marginTop = '7px';
          const reschedBtn = doc.createElement('button');
          reschedBtn.type = 'button';
          reschedBtn.className = 'ops-crm-order-link';
          reschedBtn.setAttribute('data-action', 'crm-reschedule-care');
          reschedBtn.setAttribute('data-care-log-id', logId);
          reschedBtn.textContent = 'Dời lịch';
          reschedBtn.addEventListener('click', () => {
            state.rescheduleOpenLogId = state.rescheduleOpenLogId === logId ? '' : logId;
            render();
          });

          const doneBtn = doc.createElement('button');
          doneBtn.type = 'button';
          doneBtn.className = 'ops-crm-btn ops-crm-btn-mint ops-crm-btn-sm';
          doneBtn.setAttribute('data-action', 'crm-complete-care');
          doneBtn.setAttribute('data-care-log-id', logId);
          doneBtn.textContent = 'Hoàn tất';
          doneBtn.addEventListener('click', async () => {
            try {
              if (typeof client.completeCrmCareLog === 'function') {
                await client.completeCrmCareLog(p.customerId, logId);
              }
              sc.status = 'completed';
              sc.completedAt = new Date().toISOString();
              if (!detail.careLogs.some((x) => (x.logId || x.id) === logId)) {
                detail.careLogs.unshift(sc);
              }
              toast('Đã hoàn tất lịch chăm sóc.', 'success');
              render();
            } catch (err) {
              toast(err?.message || 'Không thể hoàn tất lịch chăm sóc.', 'error');
            }
          });
          actBar.append(reschedBtn, doneBtn);
          item.appendChild(actBar);

          if (state.rescheduleOpenLogId === logId) {
            const rsBox = doc.createElement('div');
            rsBox.className = 'ops-crm-inline-row';
            rsBox.style.marginTop = '6px';
            rsBox.setAttribute('data-crm-reschedule-box', logId);
            const rsDate = doc.createElement('input');
            rsDate.type = 'date';
            rsDate.className = 'ops-crm-input';
            rsDate.style.flex = '1';
            rsDate.setAttribute('data-crm-reschedule-date', '1');
            const rsTime = doc.createElement('input');
            rsTime.type = 'time';
            rsTime.className = 'ops-crm-input';
            rsTime.style.width = '105px';
            rsTime.setAttribute('data-crm-reschedule-time', '1');
            rsTime.value = '09:00';
            const rsSave = doc.createElement('button');
            rsSave.type = 'button';
            rsSave.className = 'ops-crm-btn ops-crm-btn-primary ops-crm-btn-sm';
            rsSave.setAttribute('data-action', 'crm-confirm-reschedule-care');
            rsSave.textContent = 'Lưu dời lịch';
            rsSave.addEventListener('click', async () => {
              if (!rsDate.value) {
                toast('Vui lòng chọn ngày dời lịch.', 'warn');
                return;
              }
              const nextReminderAt = `${rsDate.value}T${rsTime.value || '09:00'}:00`;
              try {
                if (typeof client.rescheduleCrmCareLog === 'function') {
                  await client.rescheduleCrmCareLog(p.customerId, logId, { reminderAt: nextReminderAt });
                }
                sc.reminderAt = nextReminderAt;
                state.rescheduleOpenLogId = '';
                toast('Đã dời lịch chăm sóc.', 'success');
                render();
              } catch (err) {
                toast(err?.message || 'Không thể dời lịch chăm sóc.', 'error');
              }
            });
            rsBox.append(rsDate, rsTime, rsSave);
            item.appendChild(rsBox);
          }
        }
        secSched.appendChild(item);
      }
    }
    wrap.appendChild(secSched);

    // Block 2: Lịch sử chăm sóc (IMG_27 clean compact list)
    const secHist = doc.createElement('div');
    secHist.className = 'ops-crm-section';
    secHist.setAttribute('data-crm-care-history', '1');
    const secHistTitle = doc.createElement('div');
    secHistTitle.className = 'ops-crm-section-title';
    secHistTitle.textContent = `Lịch sử chăm sóc (${detail.careLogs.length})`;
    secHist.appendChild(secHistTitle);

    if (!detail.careLogs.length) {
      const emp = doc.createElement('div');
      emp.className = 'ops-crm-empty';
      emp.textContent = 'Chưa có lịch sử chăm sóc.';
      secHist.appendChild(emp);
    } else {
      for (const lg of detail.careLogs) {
        const row = doc.createElement('div');
        row.className = 'ops-crm-care-hist-row';
        const dot = doc.createElement('span');
        dot.className = 'ops-crm-green-dot';
        const content = doc.createElement('div');
        content.style.flex = '1';
        content.style.minWidth = '0';
        const head = doc.createElement('div');
        head.className = 'ops-crm-card-top';
        const dtEl = doc.createElement('span');
        dtEl.style.fontSize = '11.5px';
        dtEl.style.color = '#6B7280';
        dtEl.textContent = formatShortDayMonthTime(lg.completedAt || lg.createdAt || lg.reminderAt);
        const typeEl = doc.createElement('strong');
        typeEl.style.fontSize = '11.5px';
        typeEl.style.color = '#0B3D2E';
        typeEl.textContent = formatCareTypeLabel(lg.careType);
        head.append(dtEl, typeEl);
        const body = doc.createElement('div');
        body.style.fontWeight = '600';
        body.style.marginTop = '2px';
        body.textContent = String(lg.note || '');
        content.append(head, body);
        row.append(dot, content);
        secHist.appendChild(row);
      }
    }
    wrap.appendChild(secHist);

    // Compact internal-only footnote (replaces verbose explanation box while preserving internal-only notice & backend hints)
    const footSuggestions = doc.createElement('div');
    footSuggestions.setAttribute('data-crm-care-suggestions', '1');
    footSuggestions.className = 'ops-crm-internal-footnote';
    const notice = doc.createElement('div');
    notice.setAttribute('data-crm-internal-only-notice', '1');
    notice.textContent = CRM_INTERNAL_SUGGESTION_NOTICE_VI;
    footSuggestions.appendChild(notice);
    if (Array.isArray(detail.careSuggestions) && detail.careSuggestions.length > 0) {
      for (const s of detail.careSuggestions) {
        const hint = doc.createElement('div');
        hint.style.marginTop = '3px';
        hint.textContent = String(s.text || s.detail || s.message || s.title || '');
        footSuggestions.appendChild(hint);
      }
    }
    wrap.appendChild(footSuggestions);

    return wrap;
  }

  function renderDetailView() {
    const panel = doc.createElement('div');
    panel.className = 'ops-crm-detail';
    panel.setAttribute('data-crm-detail-panel', '1');

    const backBtn = doc.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'ops-crm-back-link';
    backBtn.setAttribute('data-action', 'crm-back-list');
    backBtn.textContent = '< Danh sách khách hàng';
    backBtn.addEventListener('click', () => {
      state.selectedCustomerId = '';
      state.detail = null;
      state.profileEditMode = false;
      state.careFormOpen = false;
      state.careReminderOn = false;
      state.rescheduleOpenLogId = '';
      state.lockConfirmOpen = false;
      state.founderActionPanel = '';
      persistListState();
      render();
    });
    panel.appendChild(backBtn);

    if (state.loadingDetail || !state.detail) {
      const loading = doc.createElement('div');
      loading.className = 'ops-crm-empty';
      loading.textContent = 'Đang tải chi tiết khách hàng...';
      panel.appendChild(loading);
      return panel;
    }

    const p = state.detail.profile;

    // Identity Card (IMG_20 / IMG_23 / IMG_24 / IMG_25)
    const idCard = doc.createElement('div');
    idCard.className = 'ops-crm-id-card';
    const av = doc.createElement('div');
    av.className = 'ops-crm-avatar';
    av.style.width = '40px';
    av.style.height = '40px';
    av.textContent = (p.displayName || 'K').trim().charAt(0).toUpperCase();
    const idInfo = doc.createElement('div');
    idInfo.style.minWidth = '0';
    idInfo.style.flex = '1';
    const idName = doc.createElement('div');
    idName.style.fontSize = '15px';
    idName.style.fontWeight = '800';
    idName.textContent = p.displayName;
    const idSub = doc.createElement('div');
    idSub.className = 'ops-crm-inline-row';
    idSub.style.marginTop = '3px';
    const codeB = doc.createElement('span');
    codeB.className = 'ops-crm-code-badge';
    codeB.textContent = p.profileCode || '---';
    const phSpan = doc.createElement('span');
    phSpan.style.fontSize = '12px';
    phSpan.style.color = '#4B5563';
    phSpan.textContent = p.phone || 'Chưa có SĐT';
    idSub.append(codeB, phSpan);

    const pillsRow = doc.createElement('div');
    pillsRow.className = 'ops-crm-inline-row';
    pillsRow.style.marginTop = '4px';
    const tPill = doc.createElement('span');
    tPill.className = 'ops-crm-pill ops-crm-pill-type';
    tPill.textContent = getCustomerTypeLabel(p.customerType);
    const sPill = doc.createElement('span');
    sPill.className = 'ops-crm-pill ops-crm-pill-source';
    sPill.textContent = p.sourceLabel;
    pillsRow.append(tPill, sPill);
    idInfo.append(idName, idSub, pillsRow);
    idCard.append(av, idInfo);
    panel.appendChild(idCard);

    // 2x2 Summary KPI Card: visible on orders & debts tabs, hidden on profile tab (IMG_24/IMG_25)
    if (state.activeDetailTab === 'orders' || state.activeDetailTab === 'debts') {
      const sumGrid = doc.createElement('div');
      sumGrid.className = 'ops-crm-summary-grid';
      const profDisp = formatProfitDisplay(p);
      const sumSpecs = [
        { lbl: 'Tổng đơn', val: String(p.ordersCount || state.detail.orders.length), cls: '' },
        { lbl: 'Tổng phải thu', val: formatVnd(state.detail.debts.totalReceivableVnd), cls: '' },
        {
          lbl: state.detail.debts.pendingRefundVnd > 0 && state.detail.debts.remainingDebtVnd === 0 ? 'Chờ hoàn' : 'Còn phải thu',
          val: state.detail.debts.pendingRefundVnd > 0 && state.detail.debts.remainingDebtVnd === 0
            ? formatVnd(state.detail.debts.pendingRefundVnd)
            : formatVnd(state.detail.debts.remainingDebtVnd),
          cls: state.detail.debts.pendingRefundVnd > 0 && state.detail.debts.remainingDebtVnd === 0
            ? 'ops-crm-refund-text'
            : (state.detail.debts.remainingDebtVnd > 0 ? 'ops-crm-debt-text' : 'ops-crm-profit-text')
        },
        {
          lbl: 'Tổng lợi nhuận',
          val: profDisp.sub ? `${profDisp.main} ${profDisp.sub}` : profDisp.main,
          cls: profDisp.isPending ? 'ops-crm-pending-net-text' : 'ops-crm-profit-text'
        }
      ];
      for (const s of sumSpecs) {
        const box = doc.createElement('div');
        box.className = 'ops-crm-kpi-box';
        const l = doc.createElement('div');
        l.className = 'ops-crm-kpi-lbl';
        l.textContent = s.lbl;
        const v = doc.createElement('div');
        v.className = `ops-crm-kpi-val ${s.cls}`;
        v.textContent = s.val;
        box.append(l, v);
        sumGrid.appendChild(box);
      }
      panel.appendChild(sumGrid);
    }

    // 4-tab bar: Lịch sử đơn | Công nợ | Thông tin | CSKH
    const tabs = doc.createElement('div');
    tabs.className = 'ops-crm-tabs';
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('data-crm-detail-tabs', '1');
    const tabSpecs = [
      { key: 'orders', label: 'Lịch sử đơn' },
      { key: 'debts', label: 'Công nợ' },
      { key: 'profile', label: 'Thông tin' },
      { key: 'care', label: 'CSKH' }
    ];
    for (const sp of tabSpecs) {
      const tb = doc.createElement('button');
      tb.type = 'button';
      tb.setAttribute('role', 'tab');
      tb.className = `ops-crm-tab-btn${state.activeDetailTab === sp.key ? ' is-active' : ''}`;
      tb.setAttribute('aria-selected', state.activeDetailTab === sp.key ? 'true' : 'false');
      tb.setAttribute('data-crm-tab', sp.key);
      tb.textContent = sp.label;
      tb.addEventListener('click', () => {
        if (state.activeDetailTab === sp.key) return;
        state.activeDetailTab = sp.key;
        persistListState();
        render();
      });
      tabs.appendChild(tb);
    }
    panel.appendChild(tabs);

    if (state.activeDetailTab === 'orders') {
      panel.appendChild(renderDetailOrdersTab(state.detail));
    } else if (state.activeDetailTab === 'debts') {
      panel.appendChild(renderDetailDebtsTab(state.detail));
    } else if (state.activeDetailTab === 'profile') {
      panel.appendChild(renderDetailProfileTab(state.detail));
    } else {
      panel.appendChild(renderDetailCareTab(state.detail));
    }

    return panel;
  }

  function renderExportReportModal() {
    const backdrop = doc.createElement('div');
    backdrop.className = 'ops-crm-modal-backdrop';
    backdrop.setAttribute('data-crm-export-modal', '1');
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop && !state.exportingReport) {
        state.exportModalOpen = false;
        render();
      }
    });

    const modal = doc.createElement('div');
    modal.className = 'ops-crm-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-label', 'Xuất báo cáo CRM theo Tháng/Năm');

    const head = doc.createElement('div');
    head.className = 'ops-crm-modal-head';
    const title = doc.createElement('h3');
    title.className = 'ops-crm-modal-title';
    title.textContent = 'Xuất báo cáo CRM (Excel)';
    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ops-crm-order-link';
    closeBtn.textContent = '×';
    closeBtn.disabled = state.exportingReport;
    closeBtn.addEventListener('click', () => {
      state.exportModalOpen = false;
      render();
    });
    head.append(title, closeBtn);

    const desc = doc.createElement('div');
    desc.style.fontSize = '12px';
    desc.style.color = '#4B5563';
    desc.style.marginBottom = '10px';
    desc.textContent = 'Xuất 2 sheet chuẩn 0-PII: Lợi nhuận theo khách & Sổ công nợ 5 cột theo ngày đặt đơn chính thức.';

    const grid = doc.createElement('div');
    grid.className = 'ops-crm-field-grid';
    grid.style.marginBottom = '10px';

    const mWrap = doc.createElement('div');
    const mLbl = doc.createElement('label');
    mLbl.className = 'ops-crm-field-lbl';
    mLbl.textContent = 'Tháng';
    const mSel = doc.createElement('select');
    mSel.className = 'ops-crm-select';
    mSel.setAttribute('data-crm-export-month', '1');
    for (let m = 1; m <= 12; m++) {
      const opt = doc.createElement('option');
      opt.value = String(m);
      opt.textContent = `Tháng ${m}`;
      if (Number(state.exportMonth) === m) opt.selected = true;
      mSel.appendChild(opt);
    }
    mSel.value = String(state.exportMonth);
    mSel.addEventListener('change', (ev) => {
      state.exportMonth = Number(ev.target.value) || (nowDate.getMonth() + 1);
    });
    mWrap.append(mLbl, mSel);

    const yWrap = doc.createElement('div');
    const yLbl = doc.createElement('label');
    yLbl.className = 'ops-crm-field-lbl';
    yLbl.textContent = 'Năm';
    const ySel = doc.createElement('select');
    ySel.className = 'ops-crm-select';
    ySel.setAttribute('data-crm-export-year', '1');
    const baseYear = nowDate.getFullYear();
    for (const y of [baseYear - 1, baseYear, baseYear + 1]) {
      const opt = doc.createElement('option');
      opt.value = String(y);
      opt.textContent = String(y);
      if (Number(state.exportYear) === y) opt.selected = true;
      ySel.appendChild(opt);
    }
    ySel.value = String(state.exportYear);
    ySel.addEventListener('change', (ev) => {
      state.exportYear = Number(ev.target.value) || baseYear;
    });
    yWrap.append(yLbl, ySel);

    grid.append(mWrap, yWrap);

    const warnBox = doc.createElement('div');
    warnBox.className = 'ops-crm-warning-box';
    warnBox.setAttribute('data-crm-export-warning', '1');
    warnBox.hidden = !state.exportWarning;
    warnBox.textContent = state.exportWarning ? `Cảnh báo: ${state.exportWarning}` : '';

    const foot = doc.createElement('div');
    foot.className = 'ops-crm-inline-row';
    foot.style.justifyContent = 'flex-end';
    const cancelBtn = doc.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'ops-crm-btn';
    cancelBtn.setAttribute('data-action', 'crm-export-cancel');
    cancelBtn.disabled = state.exportingReport;
    cancelBtn.textContent = 'Hủy';
    cancelBtn.addEventListener('click', () => {
      state.exportModalOpen = false;
      render();
    });
    const confirmBtn = doc.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.className = 'ops-crm-btn ops-crm-btn-primary';
    confirmBtn.setAttribute('data-action', 'crm-export-confirm');
    confirmBtn.disabled = state.exportingReport;
    confirmBtn.textContent = state.exportingReport ? 'Đang xuất...' : 'Xuất Excel';
    confirmBtn.addEventListener('click', () => executeExportMonthlyReport());
    foot.append(cancelBtn, confirmBtn);

    modal.append(head, desc, grid, warnBox, foot);
    backdrop.appendChild(modal);
    return backdrop;
  }

  function renderAddCustomerModal() {
    const backdrop = doc.createElement('div');
    backdrop.className = 'ops-crm-modal-backdrop';
    backdrop.setAttribute('data-crm-add-modal', '1');
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) {
        state.addModalOpen = false;
        render();
      }
    });

    const modal = doc.createElement('div');
    modal.className = 'ops-crm-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-label', 'Thêm khách hàng mới');

    const head = doc.createElement('div');
    head.className = 'ops-crm-modal-head';
    const title = doc.createElement('h3');
    title.className = 'ops-crm-modal-title';
    title.textContent = 'Thêm khách hàng mới';
    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ops-crm-btn ops-crm-btn-sm';
    closeBtn.textContent = 'Đóng';
    closeBtn.addEventListener('click', () => {
      state.addModalOpen = false;
      render();
    });
    head.append(title, closeBtn);

    const form = doc.createElement('form');
    const feedback = doc.createElement('div');
    feedback.className = 'ops-crm-warning-box';
    feedback.hidden = true;

    const addField = (labelText, inputEl, { required = false } = {}) => {
      const wrap = doc.createElement('div');
      wrap.style.marginBottom = '9px';
      const lbl = doc.createElement('label');
      lbl.className = 'ops-crm-field-lbl';
      lbl.textContent = labelText;
      if (required) appendCrmRequiredStar(doc, lbl);
      wrap.append(lbl, inputEl);
      return wrap;
    };

    const typeSel = doc.createElement('select');
    typeSel.className = 'ops-crm-select';
    typeSel.setAttribute('data-crm-new-type', '1');
    for (const [v, t] of [['RETAIL', 'Khách lẻ'], ['CTV', 'CTV'], ['AGENCY', 'Đại lý']]) {
      const o = doc.createElement('option');
      o.value = v;
      o.textContent = t;
      typeSel.appendChild(o);
    }

    const nameInp = doc.createElement('input');
    nameInp.type = 'text';
    nameInp.className = 'ops-crm-input';
    nameInp.setAttribute('data-crm-new-name', '1');
    nameInp.placeholder = 'Tên khách hàng / Tên liên hệ';

    const phoneInp = doc.createElement('input');
    phoneInp.type = 'tel';
    phoneInp.className = 'ops-crm-input';
    phoneInp.setAttribute('data-crm-new-phone', '1');
    phoneInp.placeholder = 'Số điện thoại';

    const sourceSel = doc.createElement('select');
    sourceSel.className = 'ops-crm-select';
    sourceSel.setAttribute('data-crm-new-source', '1');
    sourceSel.required = true;
    const optNewEmpty = doc.createElement('option');
    optNewEmpty.value = '';
    optNewEmpty.textContent = '-- Chọn nguồn khách --';
    sourceSel.appendChild(optNewEmpty);
    for (const optDef of CRM_SOURCE_OPTIONS_T31.filter((x) => x.value !== 'all')) {
      const o = doc.createElement('option');
      o.value = optDef.value;
      o.textContent = optDef.label;
      if (optDef.value === 'company') o.selected = true;
      sourceSel.appendChild(o);
    }

    const birthInp = doc.createElement('input');
    birthInp.type = 'date';
    birthInp.className = 'ops-crm-input';
    birthInp.setAttribute('data-crm-new-birthdate', '1');

    const submitBtn = doc.createElement('button');
    submitBtn.type = 'submit';
    submitBtn.className = 'ops-crm-btn ops-crm-btn-primary';
    submitBtn.setAttribute('data-action', 'crm-submit-new-customer');
    submitBtn.textContent = 'Lưu khách hàng';

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const nameVal = nameInp.value.trim();
      const phoneVal = phoneInp.value.trim();
      const cleanSrcKey = normalizeStrictCrmSourceKey(sourceSel.value);
      if (!nameVal) {
        feedback.hidden = false;
        feedback.textContent = 'Vui lòng nhập tên khách hàng.';
        return;
      }
      if (!cleanSrcKey) {
        feedback.hidden = false;
        feedback.textContent = 'Vui lòng chọn Nguồn khách hàng (bắt buộc).';
        sourceSel.focus();
        return;
      }
      submitBtn.disabled = true;
      try {
        const res = typeof client.createCrmCustomer === 'function'
          ? await client.createCrmCustomer({
            strictRequired: true,
            customerType: typeSel.value,
            defaultGuestRepName: nameVal,
            aliasName: nameVal,
            phone: phoneVal,
            customerSource: cleanSrcKey,
            sourceChannel: cleanSrcKey,
            sourceLabel: normalizeCrmSourceUi(cleanSrcKey),
            birthDate: birthInp.value.trim()
          })
          : null;
        const created = res?.customer ? normalizeCustomerRow(res.customer) : null;
        if (created && created.customerId) {
          state.customers.unshift(created);
        }
        state.addModalOpen = false;
        toast('Đã thêm khách hàng mới.', 'success');
        render();
      } catch (err) {
        feedback.hidden = false;
        feedback.textContent = err?.code === 'CUSTOMER_ALREADY_IN_YOUR_LIST'
          ? 'Khách hàng đã có trong danh sách.'
          : (err?.message || 'Không thể thêm khách hàng.');
      } finally {
        submitBtn.disabled = false;
      }
    });

    form.append(
      feedback,
      addField('Loại khách', typeSel, { required: true }),
      addField('Tên khách hàng / Tên liên hệ', nameInp, { required: true }),
      addField('Số điện thoại', phoneInp, { required: true }),
      addField('Nguồn khách', sourceSel, { required: true }),
      addField('Ngày sinh', birthInp),
      submitBtn
    );

    modal.append(head, form);
    backdrop.appendChild(modal);
    return backdrop;
  }

  function downloadBackfillBackupJson(dryRes) {
    const win = doc?.defaultView || globalThis.window;
    const BlobCtor = win?.Blob || globalThis.Blob;
    const UrlApi = win?.URL || globalThis.URL;
    const snap = dryRes?.summary?.backupSnapshot || dryRes?.backupSnapshot || [];
    const payload = {
      exportedAt: new Date().toISOString(),
      dataEnv: dryRes?.dataEnv || 'live',
      recordsCount: Array.isArray(snap) ? snap.length : 0,
      backupSnapshot: snap
    };
    const jsonText = JSON.stringify(payload, null, 2);
    const filename = `TimesTravel_CRM_Backup_${new Date().toISOString().slice(0, 10)}.json`;
    if (typeof BlobCtor === 'function' && UrlApi && typeof UrlApi.createObjectURL === 'function') {
      const blob = new BlobCtor([jsonText], { type: 'application/json;charset=utf-8' });
      const url = UrlApi.createObjectURL(blob);
      const a = doc.createElement('a');
      a.href = url;
      a.download = filename;
      doc.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => { try { UrlApi.revokeObjectURL(url); } catch (_) {} }, 1000);
    }
    toast(`Đã tải bản sao lưu ${filename} (${payload.recordsCount} bản ghi).`, 'success');
  }

  function renderBackfillModal() {
    const backdrop = doc.createElement('div');
    backdrop.className = 'ops-crm-modal-backdrop';
    backdrop.setAttribute('data-crm-backfill-modal', '1');
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop && !state.backfillLoading && !state.backfillApplying) {
        state.backfillModalOpen = false;
        render();
      }
    });

    const modal = doc.createElement('div');
    modal.className = 'ops-crm-modal';
    modal.style.width = 'min(540px, 100%)';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-label', 'Backfill CRM Live an toàn 2 bước');

    const head = doc.createElement('div');
    head.className = 'ops-crm-modal-head';
    const title = doc.createElement('h3');
    title.className = 'ops-crm-modal-title';
    title.textContent = 'Backfill CRM Live (Chỉ Founder · Không xóa hồ sơ)';
    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ops-crm-order-link';
    closeBtn.textContent = '×';
    closeBtn.disabled = state.backfillLoading || state.backfillApplying;
    closeBtn.addEventListener('click', () => {
      state.backfillModalOpen = false;
      render();
    });
    head.append(title, closeBtn);

    // Step 1: DryRun & Download JSON Backup
    const step1 = doc.createElement('div');
    step1.className = 'ops-crm-section';
    step1.setAttribute('data-crm-backfill-step', '1');
    const s1Title = doc.createElement('div');
    s1Title.className = 'ops-crm-section-title';
    s1Title.textContent = 'Bước 1: Chạy Xem thử (dryRun) & Tải bản sao lưu JSON';
    const s1Desc = doc.createElement('div');
    s1Desc.style.fontSize = '12px';
    s1Desc.style.color = '#4B5563';
    s1Desc.style.marginBottom = '8px';
    s1Desc.textContent = 'Quét 100% nguồn Web (portal_ctv_accounts + ops_orders), xem trước số liệu thay đổi và tải bản sao lưu nguyên trạng trước khi ghi.';

    const s1Btns = doc.createElement('div');
    s1Btns.className = 'ops-crm-inline-row';
    const dryBtn = doc.createElement('button');
    dryBtn.type = 'button';
    dryBtn.className = 'ops-crm-btn ops-crm-btn-primary ops-crm-btn-sm';
    dryBtn.setAttribute('data-action', 'crm-backfill-dry-run');
    dryBtn.disabled = state.backfillLoading || state.backfillApplying;
    dryBtn.textContent = state.backfillLoading ? 'Đang quét xem thử...' : 'Chạy Xem thử (dryRun)';
    dryBtn.addEventListener('click', async () => {
      if (state.backfillLoading || typeof client.backfillCrmLive !== 'function') return;
      state.backfillLoading = true;
      render();
      try {
        const res = await client.backfillCrmLive({ dryRun: true, chunkSize: 15 });
        if (!destroyed) {
          state.backfillDryRunResult = res || null;
          toast('Đã hoàn tất chạy Xem thử (dryRun) Backfill CRM.', 'success');
        }
      } catch (err) {
        if (!destroyed) toast(err?.message || 'Không thể chạy Xem thử Backfill CRM.', 'error');
      } finally {
        if (!destroyed) {
          state.backfillLoading = false;
          render();
        }
      }
    });

    const dlBtn = doc.createElement('button');
    dlBtn.type = 'button';
    dlBtn.className = 'ops-crm-btn ops-crm-btn-sm';
    dlBtn.setAttribute('data-action', 'crm-backfill-download-backup');
    dlBtn.disabled = !state.backfillDryRunResult || state.backfillLoading;
    dlBtn.textContent = 'Tải bản sao lưu JSON';
    dlBtn.addEventListener('click', () => {
      if (state.backfillDryRunResult) downloadBackfillBackupJson(state.backfillDryRunResult);
    });
    s1Btns.append(dryBtn, dlBtn);
    step1.append(s1Title, s1Desc, s1Btns);

    if (state.backfillDryRunResult) {
      const sum = state.backfillDryRunResult.summary || state.backfillDryRunResult.stats || {};
      const snapArr = Array.isArray(sum.backupSnapshot)
        ? sum.backupSnapshot
        : (Array.isArray(state.backfillDryRunResult.backupSnapshot) ? state.backfillDryRunResult.backupSnapshot : []);
      const sumBox = doc.createElement('div');
      sumBox.className = 'ops-crm-kv-list';
      sumBox.style.marginTop = '8px';
      sumBox.setAttribute('data-crm-backfill-summary', '1');
      const rowsMeta = [
        ['Tài khoản CTV/Đại lý (portal_ctv_accounts)', Number(sum.ctvAccountsCount) || 0],
        ['Khách phát hiện từ đơn hàng (ops_orders)', Number(sum.orderCustomersCount) || 0],
        ['Hồ sơ hiện có (ops_customers)', Number(sum.existingCustomersCount) || 0],
        ['Hồ sơ cần bổ sung mới', Number(sum.toAddCount) || 0],
        ['Hồ sơ/link cần hiệu chỉnh công nợ & lợi nhuận', Number(sum.toReconcileMetricsCount) || 0],
        ['Nhóm trùng SĐT', Number(sum.duplicateGroupsCount) || 0],
        ['Ca gần giống / chưa xác định chờ Founder duyệt', Number(sum.ambiguousCount) || 0],
        ['Bản ghi trong bản sao lưu an toàn (backupSnapshot)', snapArr.length]
      ];
      for (const [kTxt, vNum] of rowsMeta) {
        const r = doc.createElement('div');
        r.className = 'ops-crm-kv-row';
        const k = doc.createElement('span');
        k.className = 'ops-crm-kv-key';
        k.textContent = kTxt;
        const v = doc.createElement('span');
        v.className = 'ops-crm-kv-val';
        v.textContent = String(vNum);
        r.append(k, v);
        sumBox.appendChild(r);
      }
      step1.appendChild(sumBox);

      const previewList = Array.isArray(sum.reconcileMetricsPreview) ? sum.reconcileMetricsPreview : [];
      if (previewList.length > 0) {
        const pvWrap = doc.createElement('div');
        pvWrap.style.marginTop = '8px';
        pvWrap.setAttribute('data-crm-backfill-preview', '1');
        const pvTitle = doc.createElement('div');
        pvTitle.style.fontSize = '11.5px';
        pvTitle.style.fontWeight = '700';
        pvTitle.style.color = '#7C2D3E';
        pvTitle.style.marginBottom = '4px';
        pvTitle.textContent = `Chi tiết chênh lệch công nợ / lợi nhuận (${previewList.length} hồ sơ):`;
        pvWrap.appendChild(pvTitle);
        for (const item of previewList.slice(0, 8)) {
          const line = doc.createElement('div');
          line.style.fontSize = '11.5px';
          line.style.color = '#374151';
          line.style.padding = '3px 0';
          line.textContent = `${item.profileCode || item.customerId}: ${formatVnd(item.beforeRemainingDebtVnd)} -> ${formatVnd(item.afterRemainingDebtVnd)} · ${item.validOrdersCount} đơn hợp lệ · loại ${item.draftExcludedCount || 0} nháp · ${item.pendingNetCount || 0} đơn Chờ NET`;
          pvWrap.appendChild(line);
        }
        step1.appendChild(pvWrap);
      }
    }

    // Step 2: Safe Batched Apply (Zero-Wipe)
    const step2 = doc.createElement('div');
    step2.className = 'ops-crm-section';
    step2.setAttribute('data-crm-backfill-step', '2');
    const s2Title = doc.createElement('div');
    s2Title.className = 'ops-crm-section-title';
    s2Title.textContent = 'Bước 2: Áp dụng theo lô an toàn (không xóa hồ sơ)';
    const s2Desc = doc.createElement('div');
    s2Desc.style.fontSize = '12px';
    s2Desc.style.color = '#4B5563';
    s2Desc.style.marginBottom = '8px';
    s2Desc.textContent = 'Áp dụng từng lô <= 15 mục, tuyệt đối không xóa hồ sơ cũ và không tự gộp ca trùng gần giống.';

    const applyBtn = doc.createElement('button');
    applyBtn.type = 'button';
    applyBtn.className = 'ops-crm-btn ops-crm-btn-maroon ops-crm-btn-sm';
    applyBtn.setAttribute('data-action', 'crm-backfill-apply');
    applyBtn.disabled = !state.backfillDryRunResult || state.backfillLoading || state.backfillApplying;
    applyBtn.textContent = state.backfillApplying ? 'Đang áp dụng theo lô...' : 'Áp dụng theo lô an toàn';
    applyBtn.addEventListener('click', async () => {
      if (state.backfillApplying || typeof client.backfillCrmLive !== 'function') return;
      state.backfillApplying = true;
      render();
      try {
        const res = await client.backfillCrmLive({ dryRun: false, chunkSize: 15 });
        if (!destroyed) {
          state.backfillApplyResult = res || null;
          const applied = Number(res?.stats?.appliedCount || 0);
          const rem = Number(res?.stats?.remainingCount || 0);
          toast(
            rem > 0
              ? `Đã áp dụng ${applied} mục, còn lại ${rem} mục — bấm tiếp để hoàn tất.`
              : `Đã áp dụng xong (${applied} mục), dữ liệu CRM đã khớp 100%.`,
            'success'
          );
          await loadList();
        }
      } catch (err) {
        if (!destroyed) toast(err?.message || 'Không thể áp dụng Backfill CRM.', 'error');
      } finally {
        if (!destroyed) {
          state.backfillApplying = false;
          render();
        }
      }
    });
    step2.append(s2Title, s2Desc, applyBtn);

    if (state.backfillApplyResult) {
      const st = state.backfillApplyResult.stats || {};
      const resNote = doc.createElement('div');
      resNote.className = 'ops-crm-warning-box';
      resNote.style.marginTop = '8px';
      resNote.setAttribute('data-crm-backfill-apply-result', '1');
      resNote.textContent = `Đã áp dụng: ${Number(st.appliedCount || 0)} mục · Còn lại: ${Number(st.remainingCount || 0)} mục · Không xóa hồ sơ cũ.`;
      step2.appendChild(resNote);
    }

    modal.append(head, step1, step2);
    backdrop.appendChild(modal);
    return backdrop;
  }

  function render() {
    if (destroyed) return;
    root.innerHTML = '';
    root.appendChild(renderHeader());

    if (state.selectedCustomerId) {
      listContainerEl = null;
      root.appendChild(renderDetailView());
    } else {
      root.appendChild(renderSearchAndFilters());
      listContainerEl = doc.createElement('div');
      listContainerEl.setAttribute('data-crm-list-host', '1');
      root.appendChild(listContainerEl);
      renderCustomerListInto(listContainerEl);
    }

    if (state.addModalOpen) {
      root.appendChild(renderAddCustomerModal());
    }
    if (state.exportModalOpen && access.canExportReport === true) {
      root.appendChild(renderExportReportModal());
    }
    if (state.backfillModalOpen && access.canManageMasterCrm === true) {
      root.appendChild(renderBackfillModal());
    }
  }

  render();
  await loadList();
  if (!destroyed && state.selectedCustomerId) {
    await openCustomerDetail(state.selectedCustomerId, true);
  }

  return function destroy() {
    destroyed = true;
  };
}
