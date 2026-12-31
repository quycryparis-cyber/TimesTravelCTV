/**
 * Times Travel CTV v6.10.7 (Thẻ 25 #4 / T25-M04)
 * Unified Outside-Order Voucher Modal Sidecar (LAZY-ONLY — 0 import into CTV bundle)
 * File: src/views/ops/OpsOutsideVoucherModal.js
 *
 * Shared 100% by Dashboard (OpsDashboardView / OpsRoleDashboardV696View) & Đối soát (OpsReconcileView / OpsFinanceHubView):
 *   - 1 form, 1 API (`client.createVoucher` with idempotent `clientRequestId`), 1 code sequence (`PT1001..` / `PC1001..`).
 *   - Strict RBAC:
 *       * ONLY Lan Anh (NV005 / pilot Lan Anh) -> `canCreateOutsideVoucher`
 *       * ONLY real Founder -> `canApprovePaymentVoucher`
 *       * ONLY Phương Linh (NV007) -> `canDisburseApprovedPayment`
 *   - Post-save behavior: STAYS on current screen (0 navigation), keeps modal open in saved state showing
 *     voucher code (`PTxxxx`/`PCxxxx`), status (`Chờ Founder duyệt` for PC), `Sao chép mã` (+ `Đã sao chép`), and `Đóng`.
 *   - Zero Unicode Emoji, Zero External CDN.
 */
import { bindVndMoneyInput, parseStrictVndInput, formatVndNumberDots } from '../../utils/CurrencyMarkupInput.js';

const STYLE_ID = 'ops-outside-voucher-modal-style';

const LAN_ANH_STAFF_ID = 'NV005';
const TAX_ACCOUNTANT_STAFF_ID = 'NV006';
const PAYMENT_ACCOUNTANT_STAFF_ID = 'NV007';
const LAN_ANH_INTERNAL_EMAIL = 'dieuhanh.timestravel@gmail.com';
const FOUNDER_SUPER_ADMIN_EMAIL = 'book.timestravel@gmail.com';

export const WAITING_STATEMENT_LABEL = 'Chờ sao kê';
export const OFFSET_SOURCE_NOTE = 'Chỉ phân bổ giá vốn, không tạo dòng tiền ngân hàng';

export const OUTSIDE_VOUCHER_ACCOUNT_GROUPS = Object.freeze([
  Object.freeze({ value: 'COMPANY_BANK', label: 'TK Công ty', isOffset: false }),
  Object.freeze({ value: 'PL_ACCOUNT', label: 'TK PL', isOffset: false }),
  Object.freeze({ value: 'NTS_ACCOUNT', label: 'TK NTS', isOffset: false }),
  Object.freeze({ value: 'OTHER_SOURCE', label: 'Nguồn khác', isOffset: false }),
  Object.freeze({
    value: 'SUPPLIER_FUND_OFFSET',
    label: 'Bù trừ Quỹ/Công nợ NCC',
    isOffset: true,
    note: OFFSET_SOURCE_NOTE
  })
]);

export const OUTSIDE_VOUCHER_CATEGORIES_30 = Object.freeze([
  Object.freeze({ id: 'THANH_TOAN_NCC', label: 'Thanh toán NCC', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'HOAN_TIEN_KHACH', label: 'Hoàn tiền khách', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'LUONG_BAO_HIEM', label: 'Lương & bảo hiểm', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'HOA_HONG_SALES_CTV', label: 'Hoa hồng Sales/CTV', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'THUONG_PHUC_LOI', label: 'Thưởng & phúc lợi nhân sự', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'MARKETING', label: 'Marketing', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'THUE_VAN_PHONG', label: 'Thuê văn phòng', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'VAN_PHONG_DICH_VU', label: 'Văn phòng & dịch vụ', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'CONG_TAC_KHAO_SAT', label: 'Công tác & khảo sát', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'TIEP_KHACH_DOI_TAC', label: 'Tiếp khách & đối tác', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'PHI_NGAN_HANG', label: 'Phí ngân hàng', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'THUE_NSNN', label: 'Thuế / NSNN', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'MUA_SAM_TAI_SAN', label: 'Mua sắm & tài sản', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'CHI_PHI_KHAC', label: 'Chi phí khác', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'COC_TRA_TRUOC_NCC', label: 'Cọc/trả trước NCC', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'TAM_UNG', label: 'Tạm ứng', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'HOAN_UNG', label: 'Hoàn ứng', directions: Object.freeze(['IN']) }),
  Object.freeze({ id: 'CHUYEN_TIEN_NOI_BO', label: 'Chuyển tiền nội bộ', directions: Object.freeze(['IN', 'OUT']) }),
  Object.freeze({ id: 'BU_TRU_CONG_NO_QUY', label: 'Bù trừ công nợ/quỹ', directions: Object.freeze(['IN', 'OUT']) }),
  Object.freeze({ id: 'KHOAN_CHUA_XAC_DINH', label: 'Khoản chưa xác định', directions: Object.freeze(['IN', 'OUT']) }),
  Object.freeze({ id: 'CONG_NO_GIAM_DOC', label: 'Công nợ Giám đốc', directions: Object.freeze(['IN', 'OUT']) }),
  Object.freeze({ id: 'QUY_DU_PHONG', label: 'Quỹ dự phòng', directions: Object.freeze(['IN', 'OUT']) }),
  Object.freeze({ id: 'NAP_QUY_NCC', label: 'Nạp quỹ NCC', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'HOAN_TIEN_NCC', label: 'Hoàn tiền NCC', directions: Object.freeze(['IN']) }),
  Object.freeze({ id: 'INCENTIVE_CASHBACK_NCC', label: 'Incentive/Cashback NCC', directions: Object.freeze(['IN']) }),
  Object.freeze({ id: 'LAI_NGAN_HANG', label: 'Lãi ngân hàng', directions: Object.freeze(['IN']) }),
  Object.freeze({ id: 'THU_KHAC', label: 'Thu khác', directions: Object.freeze(['IN']) }),
  Object.freeze({ id: 'NHAN_COC_DOI_TAC_COMMIT', label: 'Nhận cọc đối tác Commit', directions: Object.freeze(['IN']) }),
  Object.freeze({ id: 'HOAN_COC_DOI_TAC_COMMIT', label: 'Hoàn cọc đối tác Commit', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'THANH_TOAN_LOI_NHUAN_DOI_TAC', label: 'Thanh toán lợi nhuận đối tác', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'THU_VAN_PHONG_TRU_SO', label: 'Thu văn phòng - Trụ sở', directions: Object.freeze(['IN']), officeBranchCode: 'HQ', businessCategory: 'OFFICE_INCOME' }),
  Object.freeze({ id: 'THU_VAN_PHONG_HA_NOI', label: 'Thu văn phòng - Hà Nội', directions: Object.freeze(['IN']), officeBranchCode: 'VPHN', businessCategory: 'OFFICE_INCOME' }),
  Object.freeze({ id: 'THU_VAN_PHONG_DA_NANG', label: 'Thu văn phòng - Đà Nẵng', directions: Object.freeze(['IN']), officeBranchCode: 'VPDN', businessCategory: 'OFFICE_INCOME' }),
  Object.freeze({ id: 'THU_VAN_PHONG_PHU_THO', label: 'Thu văn phòng - Phú Thọ', directions: Object.freeze(['IN']), officeBranchCode: 'VPPT', businessCategory: 'OFFICE_INCOME' })
]);

export const OFFICE_BRANCH_LABELS_UI = Object.freeze({
  HQ: 'Trụ sở (HQ)',
  VPHN: 'Hà Nội (VPHN)',
  VPDN: 'Đà Nẵng (VPDN)',
  VPPT: 'Phú Thọ (VPPT)'
});

export const DEFAULT_RESERVE_FUNDS_UI = Object.freeze([
  Object.freeze({ code: 'DP-DULICH', label: 'Du lịch nhân sự' }),
  Object.freeze({ code: 'DP-YEP', label: 'YEP / Tổng kết năm' }),
  Object.freeze({ code: 'DP-THUONG', label: 'Thưởng dự kiến' }),
  Object.freeze({ code: 'DP-PHUCLOI', label: 'Phúc lợi nhân sự' }),
  Object.freeze({ code: 'DP-KHAC', label: 'Dự phòng khác' })
]);

export function normalizeDynamicReserveFundsList(rawItems = []) {
  const byCode = new Map();
  for (const def of DEFAULT_RESERVE_FUNDS_UI) {
    byCode.set(def.code, { code: def.code, label: def.label });
  }
  const src = Array.isArray(rawItems) ? rawItems : [];
  for (const it of src) {
    if (!it || typeof it !== 'object') continue;
    const rawCode = String(it.code || it.fundCode || it.reserveFundCode || '').trim().toUpperCase();
    if (!rawCode || !/^DP-[A-Z0-9_-]{2,40}$/.test(rawCode)) continue;
    const label = String(it.label || it.name || byCode.get(rawCode)?.label || rawCode).trim();
    byCode.set(rawCode, { code: rawCode, label: label || rawCode });
  }
  return Array.from(byCode.values());
}

export async function fetchDynamicReserveFunds(client, { year = 2027, month = 6 } = {}) {
  const fallback = normalizeDynamicReserveFundsList([]);
  if (!client || typeof client !== 'object') return fallback;
  try {
    let res = null;
    if (typeof client.getReserveFund2027 === 'function') {
      res = await client.getReserveFund2027({ year, month });
    } else if (typeof client.listReserveFunds === 'function') {
      res = await client.listReserveFunds({ year, month });
    }
    const items = Array.isArray(res?.summary?.items)
      ? res.summary.items
      : (Array.isArray(res?.items) ? res.items : []);
    return normalizeDynamicReserveFundsList(items);
  } catch (_) {
    return fallback;
  }
}

export const OUTSIDE_PC_APPROVAL_STATUS_LABELS = Object.freeze({
  pending_approval: 'Chờ Founder duyệt',
  approved_waiting_payment: 'Chờ thanh toán',
  rejected: 'Từ chối duyệt'
});

export const OUTSIDE_PC_DISBURSEMENT_STATUS_LABELS = Object.freeze({
  unpaid: 'Chưa chuyển tiền',
  transferred_waiting_statement: 'Đã chuyển – chờ sao kê',
  matched_paid: 'Đã chi (khớp sao kê)'
});

const MODAL_CSS = `
.ops-ov-backdrop {
  position: fixed;
  inset: 0;
  z-index: 9998;
  background: rgba(15, 23, 42, 0.52);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 14px;
  box-sizing: border-box;
}
.ops-ov-dialog {
  width: 100%;
  max-width: 560px;
  max-height: 92vh;
  overflow-y: auto;
  background: #FFFFFF;
  color: #1E293B;
  border-radius: 16px;
  border: 1px solid #E2E8F0;
  box-shadow: 0 20px 50px rgba(15, 23, 42, 0.24);
  padding: 18px 20px 20px;
  box-sizing: border-box;
  font-family: var(--ops-font-sans, 'Be Vietnam Pro', system-ui, -apple-system, 'Segoe UI', sans-serif);
}
.ops-ov-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-bottom: 12px;
  border-bottom: 1px solid #E2E8F0;
  margin-bottom: 14px;
}
.ops-ov-title {
  margin: 0;
  font-size: 16.5px;
  font-weight: 800;
  color: #1E293B;
}
.ops-ov-close {
  border: 1px solid #E2E8F0;
  background: #F8FAFC;
  color: #475569;
  border-radius: 9px;
  width: 32px;
  height: 32px;
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
}
.ops-ov-close:hover {
  border-color: #CBD5E1;
  color: #0F172A;
}
.ops-ov-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.ops-ov-grid2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
@media (max-width: 520px) {
  .ops-ov-grid2 {
    grid-template-columns: 1fr;
  }
}
.ops-ov-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.ops-ov-label {
  font-size: 12.5px;
  font-weight: 700;
  color: #334155;
}
.ops-ov-input,
.ops-ov-select,
.ops-ov-textarea {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid #CBD5E1;
  border-radius: 10px;
  padding: 9px 11px;
  font-size: 13.5px;
  color: #0F172A;
  background: #FFFFFF;
  font-family: inherit;
}
.ops-ov-input[readonly],
.ops-ov-input:disabled {
  background: #F1F5F9;
  color: #64748B;
  cursor: not-allowed;
}
.ops-ov-note {
  padding: 9px 12px;
  border-radius: 10px;
  font-size: 12.5px;
  line-height: 1.45;
  font-weight: 600;
}
.ops-ov-note.is-info {
  background: #EFF6FF;
  border: 1px solid #BFDBFE;
  color: #1E40AF;
}
.ops-ov-note.is-amber {
  background: #FEF3C7;
  border: 1px solid #FDE68A;
  color: #92400E;
}
.ops-ov-note.is-error {
  background: #FEF2F2;
  border: 1px solid #FECACA;
  color: #B91C1C;
}
.ops-ov-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 6px;
}
.ops-ov-btn {
  border-radius: 10px;
  padding: 9px 15px;
  font-size: 13.5px;
  font-weight: 700;
  cursor: pointer;
  font-family: inherit;
  border: 1px solid transparent;
}
.ops-ov-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
.ops-ov-btn-neutral {
  background: #F1F5F9;
  border-color: #CBD5E1;
  color: #334155;
}
.ops-ov-btn-primary {
  background: #B85E38;
  color: #FFFFFF;
}
.ops-ov-btn-outline {
  background: #FFFFFF;
  border-color: #B85E38;
  color: #B85E38;
}
.ops-ov-saved-box {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.ops-ov-saved-hero {
  background: #ECFDF5;
  border: 1px solid #A7F3D0;
  border-radius: 12px;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.ops-ov-saved-kicker {
  font-size: 12px;
  font-weight: 700;
  color: #065F46;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
.ops-ov-saved-code {
  font-size: 22px;
  font-weight: 800;
  color: #0F172A;
  letter-spacing: 0.02em;
  font-variant-numeric: tabular-nums;
}
.ops-ov-saved-meta {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  background: #F8FAFC;
  border: 1px solid #E2E8F0;
  border-radius: 12px;
  padding: 12px;
  font-size: 13px;
}
.ops-ov-copy-feedback {
  font-size: 12.5px;
  font-weight: 700;
  color: #047857;
}
/* v6.11.65: Shared D05/D06 Approval Modal, E02/E03 PC Detail Modal, E05 Banner & Searchable Autocomplete */
.ops-v65-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 10020;
  background: rgba(15, 23, 42, 0.48);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  box-sizing: border-box;
  font-family: var(--ops-font-sans, 'Be Vietnam Pro', system-ui, -apple-system, 'Segoe UI', sans-serif);
}
.ops-v65-modal-sheet {
  width: 100%;
  max-width: 560px;
  max-height: 92vh;
  overflow-y: auto;
  background: #FFFFFF;
  color: #16302B;
  border-radius: 18px;
  border: 1px solid #E4EAE7;
  box-shadow: 0 24px 60px rgba(15, 23, 42, 0.24);
  padding: 20px 22px 18px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.ops-v65-sheet-handle {
  display: none;
  width: 44px;
  height: 4px;
  border-radius: 999px;
  background: #CBD5E1;
  margin: -6px auto 2px;
}
@media (max-width: 767px) {
  .ops-v65-modal-backdrop {
    align-items: flex-end;
    padding: 0;
  }
  .ops-v65-modal-sheet {
    max-width: 100%;
    max-height: 92vh;
    border-radius: 22px 22px 0 0;
    padding: 14px 18px 22px;
    border-bottom: 0;
  }
  .ops-v65-sheet-handle {
    display: block;
  }
}
.ops-v65-modal-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}
.ops-v65-modal-title-wrap {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.ops-v65-modal-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.ops-v65-modal-title {
  margin: 0;
  font-size: 20px;
  line-height: 1.25;
  font-weight: 800;
  color: #143D33;
  letter-spacing: -0.015em;
}
.ops-v65-modal-sub {
  margin: 0;
  font-size: 13px;
  font-weight: 500;
  color: #64748B;
}
.ops-v65-close-btn {
  border: 0;
  background: transparent;
  color: #556677;
  width: 32px;
  height: 32px;
  border-radius: 10px;
  font-size: 22px;
  line-height: 1;
  cursor: pointer;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.ops-v65-close-btn:hover {
  background: #F1F5F9;
  color: #0F172A;
}
.ops-v65-kicker-pill {
  display: inline-flex;
  align-items: center;
  width: fit-content;
  padding: 4px 12px;
  border-radius: 999px;
  background: #E8F5EE;
  color: #14533C;
  font-size: 12px;
  font-weight: 700;
}
.ops-v65-status-pill {
  display: inline-flex;
  align-items: center;
  padding: 4px 12px;
  border-radius: 999px;
  font-size: 12.5px;
  font-weight: 700;
  white-space: nowrap;
}
.ops-v65-status-pill.is-amber {
  background: #FEF3E2;
  color: #9A5512;
}
.ops-v65-status-pill.is-mint {
  background: #E6F6EE;
  color: #116443;
}
.ops-v65-status-pill.is-danger {
  background: #FEECEC;
  color: #B91C1C;
}
.ops-v65-amount-hero {
  background: #EBF6F0;
  border-radius: 14px;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.ops-v65-amount-hero-lbl {
  font-size: 13px;
  font-weight: 600;
  color: #2A5C4A;
}
.ops-v65-amount-hero-val {
  font-size: 28px;
  line-height: 1.1;
  font-weight: 800;
  color: #14483A;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.ops-v65-kv-list {
  display: flex;
  flex-direction: column;
  margin: 0;
}
.ops-v65-kv-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 0;
  border-bottom: 1px solid #EEF2F0;
  font-size: 14px;
}
.ops-v65-kv-row:last-child {
  border-bottom: 0;
}
.ops-v65-kv-lbl {
  color: #6B7C78;
  font-weight: 500;
  flex-shrink: 0;
}
.ops-v65-kv-val {
  color: #16302B;
  font-weight: 700;
  text-align: right;
  word-break: break-word;
}
.ops-v65-grid2-meta {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px 18px;
  padding: 2px 0;
}
.ops-v65-meta-cell {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding-bottom: 10px;
  border-bottom: 1px solid #EEF2F0;
  min-width: 0;
}
.ops-v65-meta-lbl {
  font-size: 12.5px;
  font-weight: 500;
  color: #6B7C78;
}
.ops-v65-meta-val {
  font-size: 14.5px;
  font-weight: 700;
  color: #16302B;
  word-break: break-word;
}
.ops-v65-meta-val.is-due {
  color: #9A5512;
}
.ops-v65-transfer-box {
  border: 1px solid #E2E9E5;
  border-radius: 14px;
  padding: 12px 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.ops-v65-transfer-text-wrap {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.ops-v65-transfer-code {
  font-size: 16px;
  font-weight: 800;
  color: #143D33;
  letter-spacing: 0.01em;
}
.ops-v65-transfer-btns {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.ops-v65-order-link-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 2px 0;
  font-size: 14px;
  font-weight: 700;
  color: #16302B;
}
.ops-v65-unc-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 13px 14px;
  border-radius: 14px;
  border: 1px solid #DCE5E0;
  background: #FAFBF9;
  cursor: pointer;
  user-select: none;
}
.ops-v65-unc-card input[type="checkbox"] {
  width: 20px;
  height: 20px;
  accent-color: #14483A;
  cursor: pointer;
  flex-shrink: 0;
}
.ops-v65-unc-label {
  font-size: 14.5px;
  font-weight: 700;
  color: #143D33;
}
.ops-v65-return-input {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid #EAE6DD;
  background: #F6F4EF;
  border-radius: 12px;
  padding: 11px 13px;
  font-size: 13.5px;
  color: #1E293B;
  font-family: inherit;
}
.ops-v65-return-input:focus {
  outline: none;
  border-color: #14483A;
  background: #FFFFFF;
}
.ops-v65-attach-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 13.5px;
  font-weight: 700;
  color: #16302B;
}
.ops-v65-attach-link {
  border: 0;
  background: transparent;
  color: #9E2A3B;
  font-size: 13.5px;
  font-weight: 700;
  cursor: pointer;
  padding: 2px 4px;
}
.ops-v65-modal-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.ops-v65-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border-radius: 12px;
  padding: 11px 14px;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
  font-family: inherit;
  border: 1px solid #D4DDD8;
  background: #FFFFFF;
  color: #16302B;
}
.ops-v65-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
.ops-v65-btn.is-primary {
  background: #14483A;
  border-color: #14483A;
  color: #FFFFFF;
}
.ops-v65-btn.is-primary:hover:not(:disabled) {
  background: #0F3A2E;
}
.ops-v65-btn.is-sm {
  padding: 7px 12px;
  font-size: 12.5px;
  border-radius: 9px;
}
.ops-v65-copy-icon-btn {
  border: 0;
  background: transparent;
  color: #47605A;
  width: 28px;
  height: 28px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0;
}
.ops-v65-copy-icon-btn:hover {
  background: #EDF5F1;
  color: #14483A;
}
.ops-v65-footer-caption {
  text-align: center;
  font-size: 12px;
  color: #6B7C78;
  margin: -2px 0 0;
}
.ops-v65-success-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 14px;
  border-radius: 14px;
  background: #E7F5EE;
  border: 1px solid #B7DEC8;
  color: #14483A;
  margin-bottom: 10px;
}
.ops-v65-success-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.ops-v65-success-icon {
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
.ops-v65-ac-wrap {
  position: relative;
}
.ops-v65-ac-menu {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  z-index: 40;
  background: #FFFFFF;
  border: 1px solid #CBD5E1;
  border-radius: 10px;
  box-shadow: 0 10px 24px rgba(15, 23, 42, 0.14);
  max-height: 200px;
  overflow-y: auto;
  padding: 4px;
}
.ops-v65-ac-item {
  width: 100%;
  border: 0;
  background: transparent;
  text-align: left;
  padding: 7px 9px;
  border-radius: 8px;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-family: inherit;
  color: #0F172A;
}
.ops-v65-ac-item:hover {
  background: #EDF6F1;
}
.ops-v65-ac-item strong {
  font-size: 13px;
  color: #143D33;
}
.ops-v65-ac-item span {
  font-size: 11.5px;
  color: #64748B;
}
@media (max-width: 1023.98px) {
  .ops-m07-page { gap: 8px; }
  .ops-m07-back-link { display: none; }
  .ops-m07-page-title { font-size: 18px; }
  .ops-m07-tabs { padding: 3px; border-radius: 12px; gap: 4px; }
  .ops-m07-tab-btn { padding: 7px 6px; font-size: 12.5px; border-radius: 9px; }
  .ops-m07-tab-btn.is-active { background: #FDECEF; color: #9F1239; font-weight: 800; }
}
`;

function ensureModalStyles(doc) {
  if (!doc || !doc.head) return;
  if (doc.getElementById(STYLE_ID)) return;
  const st = doc.createElement('style');
  st.id = STYLE_ID;
  st.textContent = MODAL_CSS;
  doc.head.appendChild(st);
}

function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getVnTodayIso() {
  const vn = new Date(Date.now() + 7 * 3_600_000);
  const y = vn.getUTCFullYear();
  const m = String(vn.getUTCMonth() + 1).padStart(2, '0');
  const d = String(vn.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatDateVi(raw) {
  const s = String(raw || '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (!m) return s || WAITING_STATEMENT_LABEL;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function formatVnd(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}đ`;
}

/**
 * Strict UI RBAC check matching Wave 0 `canActorCreateOutsideVoucher`:
 * ONLY Lan Anh (NV005 / pilot Lan Anh) may create outside-order PT / PC vouchers.
 * NEVER loosens NV006, NV007, Founder, Sales, Manager, CTV, or Pilot Persona into creation.
 */
export function canActorCreateOutsideVoucherUi(actor = {}, opts = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.pilotPersonaActive || actor.isPersonaPreview === true || actor.isPersonaReadOnly === true) {
    return false;
  }
  if (
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || actor.isFounder === true
    || actor.isTaxAccountant === true
    || actor.isPaymentAccountant === true
  ) {
    return false;
  }
  const subrole = String(actor.accountingSubrole || '').trim().toLowerCase();
  if (subrole === 'accountant_tax' || subrole === 'accountant_payment') return false;

  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  if ([
    'super_admin', 'founder', 'manager', 'ops_manager', 'agm', 'director',
    'team_lead', 'sales', 'product', 'operator', 'ctv',
    'accountant_tax', 'accountant_payment', 'ops_vat_only', 'ops_payment_only', 'payment_accountant', 'vat_accountant'
  ].includes(role)) {
    return false;
  }

  const staffId = String(actor.staffId || '').trim().toUpperCase();
  if (staffId === TAX_ACCOUNTANT_STAFF_ID || staffId === PAYMENT_ACCOUNTANT_STAFF_ID) return false;

  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  if (perms.ops_vat_only === true || perms.col_BK === true || perms.ops_payment_only === true || perms.col_BL === true) {
    return false;
  }

  if (actor.canCreateOutsideVoucher === false || perms.canCreateOutsideVoucher === false) return false;
  if (actor.canCreateOutsideVoucher === true || perms.canCreateOutsideVoucher === true) return true;

  if (staffId === LAN_ANH_STAFF_ID || perms.explicitLanAnhVoucherCreator === true) {
    return true;
  }
  const dataEnv = String(opts?.dataEnv || actor.dataEnv || 'pilot').trim().toLowerCase();
  const email = String(actor.email || '').trim().toLowerCase();
  if (dataEnv !== 'live' && email === LAN_ANH_INTERNAL_EMAIL) {
    return true;
  }
  return false;
}

/**
 * Strict UI RBAC check matching Wave 0 `canActorApproveOutsidePaymentVoucher`:
 * ONLY real Founder may approve/reject outside-order PC vouchers.
 */
export function canActorApprovePaymentVoucherUi(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.pilotPersonaActive || actor.isPersonaPreview === true || actor.isPersonaReadOnly === true) {
    return false;
  }
  if (actor.isTaxAccountant === true || actor.isPaymentAccountant === true || actor.isGeneralAccountant === true) {
    return false;
  }
  const staffId = String(actor.staffId || '').trim().toUpperCase();
  if (staffId === LAN_ANH_STAFF_ID || staffId === TAX_ACCOUNTANT_STAFF_ID || staffId === PAYMENT_ACCOUNTANT_STAFF_ID) {
    return false;
  }
  const subrole = String(actor.accountingSubrole || '').trim().toLowerCase();
  if (subrole === 'accountant_general' || subrole === 'accountant_tax' || subrole === 'accountant_payment') {
    return false;
  }
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  if (actor.canApprovePaymentVoucher === false || perms.canApprovePaymentVoucher === false) return false;
  if (actor.canApprovePaymentVoucher === true || perms.canApprovePaymentVoucher === true) return true;

  const email = String(actor.email || '').trim().toLowerCase();
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return Boolean(
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || actor.isFounder === true
    || email === FOUNDER_SUPER_ADMIN_EMAIL
    || role === 'super_admin'
    || role === 'founder'
  );
}

/**
 * Strict UI RBAC check matching Wave 0 `canActorDisburseApprovedPc`:
 * ONLY Phương Linh Payment Accountant (NV007) may execute payment & upload UNC for approved outside-order PCs.
 */
export function canActorDisburseApprovedPaymentUi(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.pilotPersonaActive || actor.isPersonaPreview === true || actor.isPersonaReadOnly === true) {
    return false;
  }
  if (
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || actor.isFounder === true
    || actor.isTaxAccountant === true
    || actor.isGeneralAccountant === true
  ) {
    return false;
  }
  const staffId = String(actor.staffId || '').trim().toUpperCase();
  if (staffId === LAN_ANH_STAFF_ID || staffId === TAX_ACCOUNTANT_STAFF_ID) return false;

  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  if (actor.canDisburseApprovedPayment === false || perms.canDisburseApprovedPayment === false) return false;
  if (actor.canDisburseApprovedPayment === true || perms.canDisburseApprovedPayment === true) return true;

  const subrole = String(actor.accountingSubrole || '').trim().toLowerCase();
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return Boolean(
    actor.isPaymentAccountant === true
    || staffId === PAYMENT_ACCOUNTANT_STAFF_ID
    || subrole === 'accountant_payment'
    || role === 'accountant_payment'
    || role === 'ops_payment_only'
    || role === 'payment_accountant'
    || perms.ops_payment_only === true
    || perms.col_BL === true
  );
}

/**
 * Resolve 2-layer approval & disbursement status metadata for an outside-order voucher.
 */
export function getOutsideVoucherStatusMeta(voucher = {}) {
  const v = voucher && typeof voucher === 'object' ? voucher : {};
  const no = String(v.voucherNo || '').trim().toUpperCase();
  const rawType = String(v.voucherType || v.type || '').trim().toUpperCase();
  const voucherType = rawType === 'PC' || rawType === 'PAYMENT' || /^PC/i.test(no) ? 'PC' : 'PT';
  const orderCode = String(v.orderCode || '').trim();
  const isOutsideVoucher = Boolean(
    v.isOutsideOrder === true
    || (!orderCode && (voucherType === 'PC' || voucherType === 'PT'))
    || v.voucherScope === 'operating_expense'
    || v.voucherScope === 'general_receipt'
    || v.approvalStatus
    || v.disbursementStatus
  );

  const rawApproval = String(v.approvalStatus || '').trim().toLowerCase();
  let approvalStatus = '';
  if (voucherType === 'PC' && isOutsideVoucher) {
    if (rawApproval === 'approved_waiting_payment' || rawApproval === 'approved') {
      approvalStatus = 'approved_waiting_payment';
    } else if (rawApproval === 'rejected') {
      approvalStatus = 'rejected';
    } else {
      approvalStatus = 'pending_approval';
    }
  } else if (rawApproval) {
    approvalStatus = rawApproval;
  }

  const rawDisb = String(v.disbursementStatus || '').trim().toLowerCase();
  let disbursementStatus = '';
  if (voucherType === 'PC' && isOutsideVoucher) {
    if (rawDisb === 'matched_paid' || rawDisb === 'paid') {
      disbursementStatus = 'matched_paid';
    } else if (rawDisb === 'transferred_waiting_statement') {
      disbursementStatus = 'transferred_waiting_statement';
    } else {
      disbursementStatus = 'unpaid';
    }
  } else if (rawDisb) {
    disbursementStatus = rawDisb;
  }

  const approvalLabel = OUTSIDE_PC_APPROVAL_STATUS_LABELS[approvalStatus] || '';
  const approvalTone = approvalStatus === 'approved_waiting_payment'
    ? 'is-mint'
    : (approvalStatus === 'rejected' ? 'is-danger' : 'is-peach');

  const disbursementLabel = OUTSIDE_PC_DISBURSEMENT_STATUS_LABELS[disbursementStatus] || '';
  const disbursementTone = disbursementStatus === 'matched_paid'
    ? 'is-mint'
    : (disbursementStatus === 'transferred_waiting_statement' ? 'is-lavender' : 'is-neutral');

  const rawVoucherDate = String(v.voucherDate || v.txDate || v.createdAt || '').trim();
  const rawStatementDate = String(v.statementDate || '').trim();

  return {
    voucherType,
    isOutsideVoucher,
    approvalStatus,
    approvalLabel,
    approvalTone,
    disbursementStatus,
    disbursementLabel,
    disbursementTone,
    voucherDateDisplay: rawVoucherDate ? formatDateVi(rawVoucherDate) : '—',
    statementDateDisplay: rawStatementDate ? formatDateVi(rawStatementDate) : WAITING_STATEMENT_LABEL,
    hasStatementDate: Boolean(rawStatementDate)
  };
}

export function filterOutsideCategoriesByVoucherType(voucherType = 'PT', categories = OUTSIDE_VOUCHER_CATEGORIES_30) {
  const vt = String(voucherType || 'PT').trim().toUpperCase() === 'PC' ? 'PC' : 'PT';
  const dir = vt === 'PC' ? 'OUT' : 'IN';
  const list = Array.isArray(categories) && categories.length ? categories : OUTSIDE_VOUCHER_CATEGORIES_30;
  return list.filter((c) => !Array.isArray(c.directions) || c.directions.includes(dir));
}

/**
 * Pure HTML builder for unit/DOM testing of the outside-order voucher form.
 */
export function buildOutsideVoucherFormHtml({
  voucherType = 'PT',
  accountGroups = OUTSIDE_VOUCHER_ACCOUNT_GROUPS,
  categories = OUTSIDE_VOUCHER_CATEGORIES_30,
  reserveFunds = DEFAULT_RESERVE_FUNDS_UI,
  voucherDate = getVnTodayIso(),
  selectedAccountGroup = 'COMPANY_BANK',
  prefill = {}
} = {}) {
  const vt = String(voucherType || 'PT').trim().toUpperCase() === 'PC' ? 'PC' : 'PT';
  const groups = Array.isArray(accountGroups) && accountGroups.length ? accountGroups : OUTSIDE_VOUCHER_ACCOUNT_GROUPS;
  const filteredCats = filterOutsideCategoriesByVoucherType(vt, categories);
  const rfList = normalizeDynamicReserveFundsList(reserveFunds);
  const partyLabel = vt === 'PC' ? 'Người nhận / Đối tượng *' : 'Người nộp / Đối tượng *';
  const isOffset = selectedAccountGroup === 'SUPPLIER_FUND_OFFSET';
  const isReserveCategory = String(prefill.category30 || '').trim().toUpperCase() === 'QUY_DU_PHONG';
  const selectedReserveCode = String(prefill.reserveFundCode || '').trim().toUpperCase();

  const groupOptsHtml = groups.map((g) => (
    `<option value="${escapeHtml(g.value)}"${g.value === selectedAccountGroup ? ' selected' : ''}>${escapeHtml(g.label)}</option>`
  )).join('');

  const catOptsHtml = [
    `<option value="">-- Chọn Mục Thu/Chi 2027 (${vt === 'PC' ? 'Chi' : 'Thu'}) --</option>`,
    ...filteredCats.map((c) => (
      `<option value="${escapeHtml(c.id)}"${prefill.category30 === c.id ? ' selected' : ''}>${escapeHtml(c.label)}</option>`
    ))
  ].join('');

  const rfOptsHtml = [
    '<option value="">-- Chọn Quỹ dự phòng --</option>',
    ...rfList.map((rf) => (
      `<option value="${escapeHtml(rf.code)}"${selectedReserveCode === rf.code ? ' selected' : ''}>${escapeHtml(rf.label)}</option>`
    ))
  ].join('');

  return [
    `<form class="ops-ov-form" data-outside-voucher-form="true" data-voucher-type="${vt}">`,
    vt === 'PC'
      ? '<div class="ops-ov-note is-info" data-pc-workflow-note="true">Phiếu chi ngoài đơn luôn khởi tạo ở trạng thái Chờ Founder duyệt. Sau khi Founder duyệt, Kế toán thanh toán Phương Linh (NV007) mới thực hiện chuyển tiền và tải UNC.</div>'
      : '<div class="ops-ov-note is-info" data-pt-workflow-note="true">Phiếu thu ngoài đơn dùng chung một biểu mẫu, một API và một bộ mã PT cho cả Dashboard và Đối soát.</div>',
    '<div class="ops-ov-grid2">',
    '<label class="ops-ov-field"><span class="ops-ov-label">Loại phiếu *</span>',
    `<select class="ops-ov-select" name="voucherType" data-field="voucherType">`,
    `<option value="PT"${vt === 'PT' ? ' selected' : ''}>Phiếu thu ngoài đơn (PT)</option>`,
    `<option value="PC"${vt === 'PC' ? ' selected' : ''}>Phiếu chi ngoài đơn (PC)</option>`,
    '</select></label>',
    '<label class="ops-ov-field"><span class="ops-ov-label">Số tiền (VND) *</span>',
    `<input type="text" inputmode="numeric" class="ops-ov-input" name="amount" data-field="amount" value="${escapeHtml(prefill.amount ? formatVndNumberDots(prefill.amount) : '')}" placeholder="VD: 2.500.000" />`,
    '<div class="ops-fin-vnd-err" data-amount-error="true" hidden></div>',
    '</label></div>',
    '<div class="ops-ov-grid2">',
    '<label class="ops-ov-field"><span class="ops-ov-label">Tài khoản / Nguồn *</span>',
    `<select class="ops-ov-select" name="accountGroup" data-field="accountGroup">${groupOptsHtml}</select></label>`,
    '<label class="ops-ov-field"><span class="ops-ov-label">Mục thu/chi (30 danh mục 2027) *</span>',
    `<select class="ops-ov-select" name="category30" data-field="category30">${catOptsHtml}</select></label>`,
    '</div>',
    `<div class="ops-ov-note is-amber" data-offset-source-note="true"${isOffset ? '' : ' hidden'}>${escapeHtml(OFFSET_SOURCE_NOTE)}</div>`,
    '<div class="ops-ov-note is-info" data-office-income-branch-note="true" hidden></div>',
    `<label class="ops-ov-field" data-reserve-fund-field-wrap="true"${isReserveCategory ? '' : ' hidden'}>`,
    '<span class="ops-ov-label">Quỹ dự phòng (nạp động) *</span>',
    `<select class="ops-ov-select" name="reserveFundCode" data-field="reserveFundCode">${rfOptsHtml}</select>`,
    '</label>',
    '<label class="ops-ov-field">',
    `<span class="ops-ov-label" data-party-label="true">${escapeHtml(partyLabel)}</span>`,
    `<input type="text" class="ops-ov-input" name="partyName" data-field="partyName" value="${escapeHtml(prefill.partyName || '')}" placeholder="Nhập tên đối tượng hoặc người nộp/nhận" />`,
    '</label>',
    '<div class="ops-ov-grid2">',
    '<label class="ops-ov-field"><span class="ops-ov-label">Ngày thu/chi *</span>',
    `<input type="date" class="ops-ov-input" name="voucherDate" data-field="voucherDate" value="${escapeHtml(prefill.voucherDate || voucherDate)}" />`,
    '</label>',
    '<label class="ops-ov-field"><span class="ops-ov-label">Ngày chứng từ (Chỉ đọc từ sao kê)</span>',
    `<input type="text" class="ops-ov-input" name="statementDate" data-field="statementDate" data-readonly-statement-date="true" value="${escapeHtml(WAITING_STATEMENT_LABEL)}" readonly disabled aria-readonly="true" />`,
    '</label></div>',
    '<label class="ops-ov-field"><span class="ops-ov-label">Diễn giải / Ghi chú *</span>',
    `<textarea class="ops-ov-textarea" rows="3" name="reason" data-field="reason" placeholder="Ghi rõ nội dung phiếu thu/chi ngoài đơn...">${escapeHtml(prefill.reason || '')}</textarea>`,
    '</label>',
    '<div class="ops-ov-note is-error" data-form-error="true" hidden></div>',
    '<div class="ops-ov-actions">',
    '<button type="button" class="ops-ov-btn ops-ov-btn-neutral" data-action="cancel-outside-voucher">Hủy</button>',
    `<button type="submit" class="ops-ov-btn ops-ov-btn-primary" data-action="submit-outside-voucher">${vt === 'PC' ? 'Lưu Phiếu chi' : 'Lưu Phiếu thu'}</button>`,
    '</div>',
    '</form>'
  ].join('');
}

/**
 * Pure HTML builder for the post-save modal state (stays on current screen).
 */
export function buildOutsideVoucherSavedHtml({
  voucherNo = '',
  voucherType = 'PT',
  amount = 0,
  accountGroupLabel = 'TK Công ty',
  isOffsetSource = false,
  approvalStatus = '',
  disbursementStatus = '',
  voucherDate = '',
  statementDate = '',
  copied = false
} = {}) {
  const vt = String(voucherType || 'PT').trim().toUpperCase() === 'PC' ? 'PC' : 'PT';
  const meta = getOutsideVoucherStatusMeta({
    voucherNo,
    voucherType: vt,
    isOutsideOrder: true,
    approvalStatus: approvalStatus || (vt === 'PC' ? 'pending_approval' : ''),
    disbursementStatus: disbursementStatus || (vt === 'PC' ? 'unpaid' : ''),
    voucherDate,
    statementDate
  });
  const statusDisplay = vt === 'PC'
    ? (meta.approvalLabel || 'Chờ Founder duyệt')
    : 'Đã lập phiếu thu ngoài đơn';

  return [
    '<div class="ops-ov-saved-box" data-outside-voucher-saved="true">',
    '<div class="ops-ov-saved-hero">',
    `<div class="ops-ov-saved-kicker">${vt === 'PC' ? 'Đã lưu Phiếu chi ngoài đơn' : 'Đã lưu Phiếu thu ngoài đơn'}</div>`,
    `<div class="ops-ov-saved-code" data-created-voucher-no="${escapeHtml(voucherNo)}">${escapeHtml(voucherNo || '—')}</div>`,
    `<div class="ops-ov-note is-info" data-saved-status-label="true" data-saved-approval-status="${escapeHtml(meta.approvalStatus)}" data-saved-disbursement-status="${escapeHtml(meta.disbursementStatus)}">Trạng thái: ${escapeHtml(statusDisplay)}${vt === 'PC' && meta.disbursementLabel ? ` · ${escapeHtml(meta.disbursementLabel)}` : ''}</div>`,
    '</div>',
    '<div class="ops-ov-saved-meta">',
    `<div><span>Số tiền:</span><br/><strong>${escapeHtml(formatVnd(amount))}</strong></div>`,
    `<div><span>Tài khoản / Nguồn:</span><br/><strong>${escapeHtml(accountGroupLabel)}</strong></div>`,
    `<div><span>Ngày thu/chi:</span><br/><strong data-saved-voucher-date="true">${escapeHtml(meta.voucherDateDisplay)}</strong></div>`,
    `<div><span>Ngày chứng từ:</span><br/><strong data-saved-statement-date="true">${escapeHtml(meta.statementDateDisplay)}</strong></div>`,
    '</div>',
    isOffsetSource
      ? `<div class="ops-ov-note is-amber" data-offset-source-note="true">${escapeHtml(OFFSET_SOURCE_NOTE)}</div>`
      : '',
    `<div class="ops-ov-copy-feedback" data-copy-feedback="true"${copied ? '' : ' hidden'}>${copied ? 'Đã sao chép' : ''}</div>`,
    '<div class="ops-ov-actions">',
    '<button type="button" class="ops-ov-btn ops-ov-btn-outline" data-action="copy-voucher-no">Sao chép mã</button>',
    '<button type="button" class="ops-ov-btn ops-ov-btn-primary" data-action="close-outside-voucher-modal">Đóng</button>',
    '</div>',
    '</div>'
  ].join('');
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
    if (typeof doc.execCommand === 'function') {
      doc.execCommand('copy');
    }
    doc.body.removeChild(ta);
    return true;
  } catch (_) {
    return false;
  }
}

/**
 * Open the unified Outside-Order Voucher Modal (PT / PC).
 * Shared identically by Dashboard and Đối soát.
 * Stays on the current screen after saving (0 navigation).
 */
export function openOutsideVoucherModal({
  voucherType = 'PT',
  client = null,
  actor = {},
  onSaved = null,
  onClose = null,
  accountGroups = OUTSIDE_VOUCHER_ACCOUNT_GROUPS,
  categories = OUTSIDE_VOUCHER_CATEGORIES_30,
  reserveFunds = null,
  doc = globalThis.document,
  hostEl = null,
  toast = null,
  dataEnv = '',
  prefill = {}
} = {}) {
  const envStr = String(dataEnv || actor?.dataEnv || 'pilot').trim().toLowerCase();
  if (!canActorCreateOutsideVoucherUi(actor, { dataEnv: envStr })) {
    const msg = 'Chỉ Kế toán tổng hợp Lan Anh (NV005) mới có quyền lập phiếu thu/chi ngoài đơn.';
    if (typeof toast === 'function') toast(msg, 'warn');
    return {
      ok: false,
      blocked: true,
      error: 'OUTSIDE_VOUCHER_CREATOR_FORBIDDEN',
      message: msg,
      close: () => {}
    };
  }

  const targetDoc = doc || globalThis.document;
  ensureModalStyles(targetDoc);
  const mountHost = hostEl || targetDoc.getElementById('tt-ops-root') || targetDoc.body;

  // Close any existing outside-voucher modal to prevent duplicate overlays
  const prev = targetDoc.querySelector('[data-outside-voucher-modal="true"]');
  if (prev && prev.parentNode) {
    prev.parentNode.removeChild(prev);
  }

  let currentType = String(voucherType || 'PT').trim().toUpperCase() === 'PC' ? 'PC' : 'PT';
  const groupsList = Array.isArray(accountGroups) && accountGroups.length
    ? accountGroups
    : OUTSIDE_VOUCHER_ACCOUNT_GROUPS;
  const categoriesList = Array.isArray(categories) && categories.length
    ? categories
    : OUTSIDE_VOUCHER_CATEGORIES_30;
  let activeRequestId = `ovreq_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  let closed = false;

  const backdrop = targetDoc.createElement('div');
  backdrop.className = 'ops-ov-backdrop';
  backdrop.setAttribute('data-outside-voucher-modal', 'true');
  backdrop.setAttribute('data-outside-voucher-type', currentType);

  const dialog = targetDoc.createElement('div');
  dialog.className = 'ops-ov-dialog';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-label', currentType === 'PC' ? 'Lập Phiếu chi ngoài đơn' : 'Lập Phiếu thu ngoài đơn');

  const head = targetDoc.createElement('div');
  head.className = 'ops-ov-head';
  const titleEl = targetDoc.createElement('h3');
  titleEl.className = 'ops-ov-title';
  titleEl.textContent = currentType === 'PC' ? 'Lập Phiếu chi ngoài đơn (PC)' : 'Lập Phiếu thu ngoài đơn (PT)';

  const closeX = targetDoc.createElement('button');
  closeX.type = 'button';
  closeX.className = 'ops-ov-close';
  closeX.textContent = '\u00d7';
  closeX.setAttribute('aria-label', 'Đóng');
  head.append(titleEl, closeX);

  const bodyWrap = targetDoc.createElement('div');
  bodyWrap.className = 'ops-ov-body';
  bodyWrap.innerHTML = buildOutsideVoucherFormHtml({
    voucherType: currentType,
    accountGroups: groupsList,
    categories: categoriesList,
    reserveFunds: Array.isArray(reserveFunds) && reserveFunds.length ? reserveFunds : DEFAULT_RESERVE_FUNDS_UI,
    voucherDate: prefill.voucherDate || getVnTodayIso(),
    selectedAccountGroup: prefill.accountGroup || 'COMPANY_BANK',
    prefill
  });

  dialog.append(head, bodyWrap);
  backdrop.appendChild(dialog);
  mountHost.appendChild(backdrop);

  function closeModal() {
    if (closed) return;
    closed = true;
    targetDoc.removeEventListener('keydown', onKeyDown);
    if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
    if (typeof onClose === 'function') {
      try { onClose(); } catch (_) {}
    }
  }

  function onKeyDown(ev) {
    if (ev.key === 'Escape') closeModal();
  }
  targetDoc.addEventListener('keydown', onKeyDown);
  closeX.addEventListener('click', closeModal);
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) closeModal();
  });

  const formEl = bodyWrap.querySelector('[data-outside-voucher-form="true"]');
  const typeSel = formEl.querySelector('[data-field="voucherType"]');
  const amtInp = formEl.querySelector('[data-field="amount"]');
  const amtErrEl = formEl.querySelector('[data-amount-error="true"]');
  const accSel = formEl.querySelector('[data-field="accountGroup"]');
  const catSel = formEl.querySelector('[data-field="category30"]');
  const rfWrap = formEl.querySelector('[data-reserve-fund-field-wrap="true"]');
  const rfSel = formEl.querySelector('[data-field="reserveFundCode"]');
  const partyInp = formEl.querySelector('[data-field="partyName"]');
  const partyLblEl = formEl.querySelector('[data-party-label="true"]');
  const dateInp = formEl.querySelector('[data-field="voucherDate"]');
  const reasonInp = formEl.querySelector('[data-field="reason"]');
  const offsetNoteEl = formEl.querySelector('[data-offset-source-note="true"]');
  const officeBranchNoteEl = formEl.querySelector('[data-office-income-branch-note="true"]');
  const errBox = formEl.querySelector('[data-form-error="true"]');
  const cancelBtn = formEl.querySelector('[data-action="cancel-outside-voucher"]');
  const submitBtn = formEl.querySelector('[data-action="submit-outside-voucher"]');

  bindVndMoneyInput(amtInp, { allowEmpty: false, errorEl: amtErrEl });

  function syncTypeUi() {
    currentType = typeSel.value === 'PC' ? 'PC' : 'PT';
    backdrop.setAttribute('data-outside-voucher-type', currentType);
    formEl.setAttribute('data-voucher-type', currentType);
    titleEl.textContent = currentType === 'PC' ? 'Lập Phiếu chi ngoài đơn (PC)' : 'Lập Phiếu thu ngoài đơn (PT)';
    dialog.setAttribute('aria-label', titleEl.textContent);
    if (partyLblEl) {
      partyLblEl.textContent = currentType === 'PC' ? 'Người nhận / Đối tượng *' : 'Người nộp / Đối tượng *';
    }
    if (submitBtn) {
      submitBtn.textContent = currentType === 'PC' ? 'Lưu Phiếu chi' : 'Lưu Phiếu thu';
    }
    const existingInfo = formEl.querySelector('[data-pc-workflow-note], [data-pt-workflow-note]');
    if (existingInfo) {
      if (currentType === 'PC') {
        existingInfo.removeAttribute('data-pt-workflow-note');
        existingInfo.setAttribute('data-pc-workflow-note', 'true');
        existingInfo.textContent = 'Phiếu chi ngoài đơn luôn khởi tạo ở trạng thái Chờ Founder duyệt. Sau khi Founder duyệt, Kế toán thanh toán Phương Linh (NV007) mới thực hiện chuyển tiền và tải UNC.';
      } else {
        existingInfo.removeAttribute('data-pc-workflow-note');
        existingInfo.setAttribute('data-pt-workflow-note', 'true');
        existingInfo.textContent = 'Phiếu thu ngoài đơn dùng chung một biểu mẫu, một API và một bộ mã PT cho cả Dashboard và Đối soát.';
      }
    }
    const prevCat = catSel.value;
    const allowedCats = filterOutsideCategoriesByVoucherType(currentType, categoriesList);
    catSel.innerHTML = '';
    const blankOpt = targetDoc.createElement('option');
    blankOpt.value = '';
    blankOpt.textContent = `-- Chọn Mục Thu/Chi 2027 (${currentType === 'PC' ? 'Chi' : 'Thu'}) --`;
    catSel.appendChild(blankOpt);
    for (const c of allowedCats) {
      const o = targetDoc.createElement('option');
      o.value = c.id;
      o.textContent = c.label;
      if (c.id === prevCat) o.selected = true;
      catSel.appendChild(o);
    }
  }

  let dynamicReserveFundsLoaded = Array.isArray(reserveFunds) && reserveFunds.length > 0;
  function repopulateReserveFundOptions(list) {
    if (!rfSel) return;
    const prevVal = String(rfSel.value || prefill.reserveFundCode || '').trim().toUpperCase();
    rfSel.innerHTML = '';
    const blank = targetDoc.createElement('option');
    blank.value = '';
    blank.textContent = '-- Chọn Quỹ dự phòng --';
    rfSel.appendChild(blank);
    for (const rf of normalizeDynamicReserveFundsList(list)) {
      const o = targetDoc.createElement('option');
      o.value = rf.code;
      o.textContent = rf.label;
      if (rf.code === prevVal) o.selected = true;
      rfSel.appendChild(o);
    }
  }
  async function ensureDynamicReserveFundsLoaded() {
    if (dynamicReserveFundsLoaded || !client) return;
    dynamicReserveFundsLoaded = true;
    const list = await fetchDynamicReserveFunds(client, {});
    if (!closed) repopulateReserveFundOptions(list);
  }
  function findSelectedCategoryMeta() {
    const val = String(catSel?.value || '').trim().toUpperCase();
    if (!val) return null;
    return categoriesList.find((c) => String(c.id || '').toUpperCase() === val) || null;
  }

  function syncReserveFundField() {
    if (rfWrap) {
      const isRf = String(catSel?.value || '').trim().toUpperCase() === 'QUY_DU_PHONG';
      rfWrap.hidden = !isRf;
      if (isRf) ensureDynamicReserveFundsLoaded();
    }
    if (officeBranchNoteEl) {
      const catMeta = findSelectedCategoryMeta();
      const officeCode = String(catMeta?.officeBranchCode || '').trim().toUpperCase();
      if (officeCode) {
        const officeLbl = OFFICE_BRANCH_LABELS_UI[officeCode] || officeCode;
        officeBranchNoteEl.textContent = `Tự động gán Thu văn phòng (OFFICE_INCOME) · Văn phòng: ${officeLbl}`;
        officeBranchNoteEl.setAttribute('data-office-branch-code', officeCode);
        officeBranchNoteEl.hidden = false;
      } else {
        officeBranchNoteEl.textContent = '';
        officeBranchNoteEl.removeAttribute('data-office-branch-code');
        officeBranchNoteEl.hidden = true;
      }
    }
  }

  function syncOffsetNote() {
    if (!offsetNoteEl) return;
    offsetNoteEl.hidden = accSel.value !== 'SUPPLIER_FUND_OFFSET';
  }

  typeSel.addEventListener('change', () => {
    syncTypeUi();
    syncReserveFundField();
  });
  accSel.addEventListener('change', syncOffsetNote);
  catSel.addEventListener('change', syncReserveFundField);
  cancelBtn.addEventListener('click', closeModal);
  syncOffsetNote();
  syncReserveFundField();

  function renderSavedState(savedInfo) {
    titleEl.textContent = savedInfo.voucherType === 'PC'
      ? 'Đã lập Phiếu chi ngoài đơn'
      : 'Đã lập Phiếu thu ngoài đơn';
    bodyWrap.innerHTML = buildOutsideVoucherSavedHtml(savedInfo);

    const copyBtn = bodyWrap.querySelector('[data-action="copy-voucher-no"]');
    const feedbackEl = bodyWrap.querySelector('[data-copy-feedback="true"]');
    const doneCloseBtn = bodyWrap.querySelector('[data-action="close-outside-voucher-modal"]');

    if (copyBtn) {
      copyBtn.addEventListener('click', async () => {
        await copyTextSafe(savedInfo.voucherNo, targetDoc);
        if (feedbackEl) {
          feedbackEl.textContent = 'Đã sao chép';
          feedbackEl.hidden = false;
        }
        copyBtn.textContent = 'Đã sao chép';
        if (typeof toast === 'function') {
          toast(`Đã sao chép mã phiếu ${savedInfo.voucherNo}.`, 'success');
        }
      });
    }
    if (doneCloseBtn) {
      doneCloseBtn.addEventListener('click', closeModal);
    }
  }

  formEl.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    errBox.hidden = true;

    const parsedAmt = parseStrictVndInput(amtInp.value, { allowEmpty: false });
    if (!parsedAmt.ok || !Number.isFinite(parsedAmt.value) || parsedAmt.value <= 0) {
      errBox.textContent = parsedAmt.message || 'Vui lòng nhập số tiền VND dương hợp lệ.';
      errBox.hidden = false;
      return;
    }

    const amount = parsedAmt.value;
    const accountGroup = accSel.value || 'COMPANY_BANK';
    const category30 = String(catSel.value || '').trim();
    const reserveFundCode = category30 === 'QUY_DU_PHONG' ? String(rfSel?.value || '').trim().toUpperCase() : '';
    const partyName = String(partyInp.value || '').trim();
    const voucherDate = String(dateInp.value || '').trim() || getVnTodayIso();
    const reason = String(reasonInp.value || '').trim();

    if (!category30) {
      errBox.textContent = 'Vui lòng chọn Mục thu/chi trong 30 danh mục 2027.';
      errBox.hidden = false;
      return;
    }
    if (category30 === 'QUY_DU_PHONG' && !reserveFundCode) {
      errBox.textContent = 'Vui lòng chọn Quỹ dự phòng tương ứng.';
      errBox.hidden = false;
      return;
    }
    if (!partyName) {
      errBox.textContent = 'Vui lòng nhập Đối tượng / Người nộp-nhận.';
      errBox.hidden = false;
      return;
    }
    if (!reason) {
      errBox.textContent = 'Vui lòng nhập Diễn giải / Ghi chú.';
      errBox.hidden = false;
      return;
    }
    if (!client || typeof client.createVoucher !== 'function') {
      errBox.textContent = 'Chưa kết nối API lập phiếu thu/chi (client.createVoucher).';
      errBox.hidden = false;
      return;
    }

    const isOffset = accountGroup === 'SUPPLIER_FUND_OFFSET';
    const groupObj = groupsList.find((g) => g.value === accountGroup);
    const chosenCatMeta = findSelectedCategoryMeta();
    const officeBranchCode = String(chosenCatMeta?.officeBranchCode || '').trim().toUpperCase();
    const isOfficeIncome = Boolean(officeBranchCode || chosenCatMeta?.businessCategory === 'OFFICE_INCOME');
    const payload = {
      voucherType: currentType,
      voucherScope: currentType === 'PC' ? 'operating_expense' : 'general_receipt',
      isOutsideOrder: true,
      orderCode: '',
      amount,
      accountGroup,
      fundAccountGroup: accountGroup,
      paymentMethod: isOffset ? 'supplier_fund' : 'bank_transfer',
      isCostAllocationOnly: isOffset,
      createsBankCashflow: !isOffset,
      category30,
      ...(isOfficeIncome ? {
        businessCategory: 'OFFICE_INCOME',
        officeBranchCode,
        branchCode: officeBranchCode,
        branchOffice: officeBranchCode,
        branch: officeBranchCode
      } : {}),
      ...(reserveFundCode ? { reserveFundCode, dpCode: reserveFundCode } : {}),
      partyName,
      payerName: currentType === 'PT' ? partyName : '',
      receiverName: currentType === 'PC' ? partyName : '',
      voucherDate,
      statementDate: '',
      reason,
      note: reason,
      clientRequestId: activeRequestId
    };

    submitBtn.disabled = true;
    try {
      const res = await client.createVoucher(payload);
      const createdVoucher = res?.voucher && typeof res.voucher === 'object' ? res.voucher : {};
      const voucherNo = String(
        res?.voucherNo
        || createdVoucher.voucherNo
        || res?.data?.voucherNo
        || ''
      ).trim();

      const savedInfo = {
        voucherNo: voucherNo || (currentType === 'PC' ? 'PC' : 'PT'),
        voucherType: currentType,
        amount,
        accountGroup,
        accountGroupLabel: groupObj ? groupObj.label : accountGroup,
        isOffsetSource: isOffset,
        approvalStatus: String(
          createdVoucher.approvalStatus
          || res?.approvalStatus
          || (currentType === 'PC' ? 'pending_approval' : '')
        ).trim().toLowerCase(),
        disbursementStatus: String(
          createdVoucher.disbursementStatus
          || res?.disbursementStatus
          || (currentType === 'PC' ? 'unpaid' : '')
        ).trim().toLowerCase(),
        voucherDate: String(createdVoucher.voucherDate || voucherDate),
        statementDate: String(createdVoucher.statementDate || res?.statementDate || '')
      };

      // Keep modal open on the current screen (0 navigation)
      renderSavedState(savedInfo);
      if (typeof toast === 'function') {
        toast(`Đã tạo phiếu ${savedInfo.voucherNo} thành công.`, 'success');
      }
      if (typeof onSaved === 'function') {
        try {
          await onSaved(res, savedInfo);
        } catch (_) {}
      }
    } catch (err) {
      errBox.textContent = err?.message || 'Không thể lưu phiếu thu/chi ngoài đơn.';
      errBox.hidden = false;
      submitBtn.disabled = false;
    }
  });

  return {
    ok: true,
    blocked: false,
    backdrop,
    dialog,
    close: closeModal
  };
}

/* ============================================================================
 * Thẻ 32 — M07 (v6.11.46): Additive UI Mounts for Đề nghị chi (Mẫu 1/2/3)
 * & Phân loại chi (Mẫu 5)
 *   - 100% backward compatible: preserves all legacy OpsOutsideVoucherModal exports
 *   - Strict 0-DOM RBAC locks (NV007 Mẫu 3 has ONLY 1 button "Sao chép mã phiếu chi";
 *     NV006 & Sales see 0-DOM for both sections)
 *   - Zero Unicode Emoji (pure inline SVG), Zero External CDN, 0 KB CTV isolation
 * ============================================================================ */

const M07_SVG_NS = 'http://www.w3.org/2000/svg';

export const M07_DISBURSEMENT_TABS = Object.freeze([
  Object.freeze({ id: 'pending_approval', label: 'Chờ duyệt' }),
  Object.freeze({ id: 'approved_pending_transfer', label: 'Chờ chuyển' }),
  Object.freeze({ id: 'waiting_reconcile', label: 'Chờ đối soát' }),
  Object.freeze({ id: 'paid', label: 'Đã chi' })
]);

export const M07_DISBURSEMENT_SORT_OPTIONS = Object.freeze([
  Object.freeze({ value: 'due_asc', label: 'Hạn chi gần nhất' }),
  Object.freeze({ value: 'amount_desc', label: 'Số tiền lớn nhất' }),
  Object.freeze({ value: 'newest', label: 'Mới nhất' }),
  Object.freeze({ value: 'priority', label: 'Ưu tiên' })
]);

export const M07_FUND_SOURCES_4 = Object.freeze([
  Object.freeze({ value: 'COMPANY_BANK', label: 'TK Công ty' }),
  Object.freeze({ value: 'PL_ACCOUNT', label: 'TK PL' }),
  Object.freeze({ value: 'NTS_ACCOUNT', label: 'TK NTS' }),
  Object.freeze({ value: 'OTHER_SOURCE', label: 'Nguồn khác' })
]);

export const M07_CASHFLOW_CLASSIFY_TABS = Object.freeze([
  Object.freeze({ id: 'unclassified', label: 'Chờ phân loại' }),
  Object.freeze({ id: 'classified', label: 'Đã phân loại' }),
  Object.freeze({ id: 'all', label: 'Tất cả' })
]);

function isM07ReadOnlyPilotUi(actor = {}) {
  if (!actor || typeof actor !== 'object') return true;
  if (actor.isPilotInteractiveTest === true && actor.isPersonaReadOnly === false) {
    return false;
  }
  return Boolean(
    actor.isPersonaReadOnly === true
    || actor.isPersonaPreview === true
    || actor.pilotPersonaActive === 'accountant'
    || actor.pilotPersonaActive === 'accountant_general'
    || actor.pilotPersonaActive === 'accountant_tax'
    || actor.pilotPersonaActive === 'accountant_payment'
    || actor.pilotPersonaActive === 'founder'
    || actor.pilotPersonaActive === 'ceo'
  );
}

function isM07RealFounderUi(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (isM07ReadOnlyPilotUi(actor) || actor.pilotPersonaActive) return false;
  const email = String(actor.email || '').trim().toLowerCase();
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return Boolean(
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || actor.isFounder === true
    || role === 'super_admin'
    || role === 'founder'
    || email === FOUNDER_SUPER_ADMIN_EMAIL
    || email === 'founder@timestravel.vn'
  );
}

function isM07PaymentAccountantUi(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (isM07RealFounderUi(actor)) return false;
  const sid = String(actor.staffId || '').trim().toUpperCase();
  const sub = String(actor.accountingSubrole || '').trim().toLowerCase();
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  return Boolean(
    actor.isPaymentAccountant === true
    || sid === PAYMENT_ACCOUNTANT_STAFF_ID
    || sub === 'accountant_payment'
    || role === 'accountant_payment'
    || role === 'ops_payment_only'
    || role === 'payment_accountant'
    || perms.ops_payment_only === true
  );
}

function isM07TaxAccountantUi(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (isM07RealFounderUi(actor)) return false;
  const sid = String(actor.staffId || '').trim().toUpperCase();
  const sub = String(actor.accountingSubrole || '').trim().toLowerCase();
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  return Boolean(
    actor.isTaxAccountant === true
    || sid === TAX_ACCOUNTANT_STAFF_ID
    || sub === 'accountant_tax'
    || role === 'accountant_tax'
    || role === 'ops_vat_only'
    || role === 'vat_accountant'
    || perms.ops_vat_only === true
    || perms.col_BK === true
  );
}

/**
 * M07 BY guard (UI parity with Wave 0 canCreateDisbursementProposalActor):
 * Real Founder/SuperAdmin OR explicit BY (canCreateDisbursementProposal / col_BY).
 */
export function canActorCreateDisbursementProposalUi(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (isM07TaxAccountantUi(actor)) return false;
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  if (actor.canCreateDisbursementProposal === false || perms.col_BY === false) return false;
  if (isM07RealFounderUi(actor)) return true;
  return Boolean(
    actor.canCreateDisbursementProposal === true
    || perms.canCreateDisbursementProposal === true
    || perms.col_BY === true
  );
}

/**
 * M07 BT guard (UI parity with Wave 0 canApproveDisbursementActor):
 * Real Founder/SuperAdmin OR explicit BT (canApproveDisbursement / col_BT).
 * Hard-blocks NV007 Payment Accountant & NV006 Tax Accountant.
 */
export function canActorApproveDisbursementUi(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (isM07TaxAccountantUi(actor) || isM07PaymentAccountantUi(actor)) return false;
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  if (actor.canApproveDisbursement === false || perms.col_BT === false) return false;
  if (isM07RealFounderUi(actor)) return true;
  return Boolean(
    actor.canApproveDisbursement === true
    || perms.canApproveDisbursement === true
    || perms.col_BT === true
  );
}

/**
 * M07 AO guard (UI parity with Wave 0 canIssuePaymentVoucherActor):
 * Real Founder/SuperAdmin OR explicit AO (canCreatePaymentVoucher / col_AO).
 * HARD-BLOCKS NV007 Payment Accountant ALWAYS (even if poisoned with AO).
 */
export function canActorIssuePcFromDisbursementUi(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (isM07TaxAccountantUi(actor) || isM07PaymentAccountantUi(actor)) return false;
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  if (actor.canCreatePaymentVoucher === false || perms.col_AO === false) return false;
  if (isM07RealFounderUi(actor)) return true;
  return Boolean(
    actor.canCreatePaymentVoucher === true
    || perms.canCreatePaymentVoucher === true
    || perms.col_AO === true
  );
}

/**
 * M07 Đề nghị chi visibility guard: BY | BT | AO | BL (0-DOM for NV006, Sales, CTV).
 */
export function canActorViewDisbursementSectionUi(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (isM07TaxAccountantUi(actor)) return false;
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  const hasBl = Boolean(
    isM07PaymentAccountantUi(actor)
    || actor.canManagePaymentUnc === true
    || perms.canManagePaymentUnc === true
    || perms.col_BL === true
  );
  return Boolean(
    canActorCreateDisbursementProposalUi(actor)
    || canActorApproveDisbursementUi(actor)
    || canActorIssuePcFromDisbursementUi(actor)
    || hasBl
  );
}

/**
 * M07 BZ guard (UI parity with Wave 0 canClassifyCashflowActor):
 * Real Founder/SuperAdmin OR explicit BZ (canClassifyCashflow / col_BZ).
 * Strict 0-DOM for NV007, NV006, Sales, CTV.
 */
export function canActorClassifyCashflowUi(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (isM07TaxAccountantUi(actor) || isM07PaymentAccountantUi(actor)) return false;
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  if (actor.canClassifyCashflow === false || perms.col_BZ === false) return false;
  if (isM07RealFounderUi(actor)) return true;
  return Boolean(
    actor.canClassifyCashflow === true
    || perms.canClassifyCashflow === true
    || perms.col_BZ === true
  );
}

/**
 * Canonical bank transfer copy string for Mẫu 3 ("PC0001 TIMESBK2626" or "PC0001").
 */
export function formatM07TransferCopyText(pcVoucherNo, orderCode = '') {
  const pc = String(pcVoucherNo || '').trim().toUpperCase();
  const ord = String(orderCode || '').trim().toUpperCase();
  if (!pc) return '';
  return ord ? `${pc} ${ord}` : pc;
}

function formatM07FundLabel(raw) {
  const u = String(raw || '').trim().toUpperCase();
  if (u === 'COMPANY_BANK' || u === 'COMPANY_ACCOUNT' || u === 'TK_CONG_TY') return 'TK Công ty';
  if (u === 'PL_ACCOUNT' || u === 'TK_PL') return 'TK PL';
  if (u === 'NTS_ACCOUNT' || u === 'TK_NTS') return 'TK NTS';
  if (u === 'OTHER_SOURCE' || u === 'NGUON_KHAC' || u === 'CASH') return 'Nguồn khác';
  return raw ? String(raw) : 'TK Công ty';
}

function normalizeM07FundValue(raw) {
  const u = String(raw || '').trim().toUpperCase();
  if (u === 'PL_ACCOUNT' || u === 'TK_PL' || u === 'TK PL') return 'PL_ACCOUNT';
  if (u === 'NTS_ACCOUNT' || u === 'TK_NTS' || u === 'TK NTS') return 'NTS_ACCOUNT';
  if (u === 'OTHER_SOURCE' || u === 'NGUON_KHAC' || u === 'CASH') return 'OTHER_SOURCE';
  return 'COMPANY_BANK';
}

function formatM07DateTimeVi(raw) {
  const s = String(raw || '').trim();
  if (!s) return 'Chưa đặt hạn';
  const isoDt = /^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})/.exec(s);
  if (isoDt) {
    return `${isoDt[3]}/${isoDt[2]}/${isoDt[1]} \u00b7 ${isoDt[4]}:${isoDt[5]}`;
  }
  const isoD = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (isoD) {
    return `${isoD[3]}/${isoD[2]}/${isoD[1]}`;
  }
  return s;
}

function formatM07ShortDueVi(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const isoDt = /^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})/.exec(s);
  if (isoDt) return `${isoDt[3]}/${isoDt[2]} \u00b7 ${isoDt[4]}:${isoDt[5]}`;
  const isoD = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (isoD) return `${isoD[3]}/${isoD[2]}`;
  return s;
}

function normalizeProposalStatus(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'draft') return 'draft';
  if (s === 'returned' || s === 'rejected') return 'returned';
  if (s === 'approved_pending_transfer' || s === 'approved_waiting_payment' || s === 'approved' || s === 'pending_transfer') {
    return 'approved_pending_transfer';
  }
  if (s === 'waiting_reconcile' || s === 'transferred_waiting_statement' || s === 'partial_paid') {
    return s === 'partial_paid' ? 'partial_paid' : 'waiting_reconcile';
  }
  if (s === 'paid' || s === 'matched_paid' || s === 'reconciled') return 'paid';
  if (s === 'cancelled' || s === 'voided') return 'cancelled';
  return 'pending_approval';
}

function proposalStatusLabel(status) {
  const map = {
    draft: 'Nháp',
    pending_approval: 'Chờ duyệt',
    returned: 'Bị trả lại',
    pending_transfer: 'Chờ chuyển',
    approved_pending_transfer: 'Chờ chuyển',
    waiting_reconcile: 'Chờ đối soát',
    partial_paid: 'Chi một phần',
    paid: 'Đã chi',
    cancelled: 'Đã hủy'
  };
  return map[status] || 'Chờ duyệt';
}

function m07El(doc, tag, className = '', text = '') {
  const n = doc.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined && text !== null && text !== '') n.textContent = String(text);
  return n;
}

function createM07IconSvg(doc, kind) {
  const svg = doc.createElementNS(M07_SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.9');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const add = (d) => {
    const p = doc.createElementNS(M07_SVG_NS, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  };
  if (kind === 'back') add('M12.5 5l-5 5 5 5');
  else if (kind === 'chevron') add('M7.5 5l5 5-5 5');
  else if (kind === 'check') add('M4.5 10.5l3.5 3.5 7.5-8');
  else if (kind === 'copy') {
    add('M7 7h8.5v9.5H7z');
    add('M4.5 13V4.5H13');
  } else if (kind === 'clip') {
    add('M14.5 7.5l-5.6 5.6a2.1 2.1 0 0 1-3-3l6.2-6.2a3.2 3.2 0 1 1 4.5 4.5l-6.3 6.3a4.3 4.3 0 0 1-6.1-6.1l5.6-5.6');
  } else if (kind === 'alert') {
    add('M10 3.5L17.5 16.5H2.5L10 3.5z');
    add('M10 8.5v3.5');
    add('M10 14.3h.01');
  }
  return svg;
}

function normalizeOrderOptions(rawOrders = []) {
  const list = Array.isArray(rawOrders) ? rawOrders : [];
  const out = [];
  for (const o of list) {
    if (!o || typeof o !== 'object') continue;
    const orderCode = String(o.orderCode || o.code || '').trim().toUpperCase();
    if (!orderCode) continue;
    const suppliers = [];
    const rawSupList = Array.isArray(o.suppliers) && o.suppliers.length
      ? o.suppliers
      : (Array.isArray(o.supplierOptions) && o.supplierOptions.length ? o.supplierOptions : null);
    if (rawSupList) {
      for (const s of rawSupList) {
        if (!s || typeof s !== 'object') continue;
        const name = String(s.supplierName || s.name || '').trim();
        const code = String(s.supplierCode || s.code || '').trim().toUpperCase();
        const totalPay = Math.max(0, Math.round(Number(s.totalPayableVnd ?? s.payableVnd ?? s.totalPayable ?? s.totalNet ?? 0) || 0));
        const paid = Math.max(0, Math.round(Number(s.paidVnd ?? s.alreadyPaidVnd ?? s.actualPaidVnd ?? s.actualPaid ?? 0) || 0));
        const rem = s.remainingToPayVnd !== undefined
          ? Math.max(0, Math.round(Number(s.remainingToPayVnd) || 0))
          : Math.max(0, totalPay - paid);
        suppliers.push({
          supplierCode: code,
          supplierName: name || code || 'Nhà cung cấp',
          totalPayableVnd: totalPay,
          paidBeforeVnd: paid,
          remainingToPayVnd: rem
        });
      }
    } else if (Array.isArray(o.items) && o.items.length) {
      const bySup = new Map();
      for (const it of o.items) {
        if (!it || it.itemStatus === 'cancelled') continue;
        const code = String(it.supplierCode || '').trim().toUpperCase();
        const name = String(it.supplierName || it.title || code || 'Nhà cung cấp').trim();
        const key = code || name.toLowerCase();
        const prev = bySup.get(key) || {
          supplierCode: code,
          supplierName: name,
          totalPayableVnd: 0,
          paidBeforeVnd: 0,
          remainingToPayVnd: 0
        };
        const net = Math.max(0, Math.round(Number(it.totalNet ?? it.netTotal ?? it.payableAmount ?? 0) || 0));
        const paid = Math.max(0, Math.round(Number(it.actualPaid ?? it.paidVnd ?? 0) || 0));
        prev.totalPayableVnd += net;
        prev.paidBeforeVnd += paid;
        prev.remainingToPayVnd = Math.max(0, prev.totalPayableVnd - prev.paidBeforeVnd);
        bySup.set(key, prev);
      }
      suppliers.push(...bySup.values());
    }
    if (!suppliers.length) {
      const name = String(o.supplierName || o.hotelName || '').trim();
      const code = String(o.supplierCode || '').trim().toUpperCase();
      const totalPay = Math.max(0, Math.round(Number(o.totalPayable ?? o.totalNet ?? 0) || 0));
      const paid = Math.max(0, Math.round(Number(o.actualPaid ?? o.paidBeforeVnd ?? 0) || 0));
      const rem = o.remainingToPayVnd !== undefined
        ? Math.max(0, Math.round(Number(o.remainingToPayVnd) || 0))
        : (o.remainingPayable !== undefined ? Math.max(0, Math.round(Number(o.remainingPayable) || 0)) : Math.max(0, totalPay - paid));
      if (name || code || totalPay > 0 || rem > 0) {
        suppliers.push({
          supplierCode: code,
          supplierName: name || code || 'Nhà cung cấp',
          totalPayableVnd: totalPay,
          paidBeforeVnd: paid,
          remainingToPayVnd: rem
        });
      }
    }
    const totalReceivable = Math.max(0, Math.round(Number(o.totalReceivable ?? o.customerReceivableVnd ?? 0) || 0));
    const customerPaidVnd = Math.max(0, Math.round(Number(o.customerPaidVnd ?? o.actualReceived ?? 0) || 0));
    const customerShortfallVnd = o.customerShortfallVnd !== undefined
      ? Math.max(0, Math.round(Number(o.customerShortfallVnd) || 0))
      : Math.max(0, totalReceivable - customerPaidVnd);
    out.push({
      orderCode,
      suppliers,
      totalReceivable,
      customerPaidVnd,
      customerShortfallVnd,
      insufficientCustomerReceipt: o.insufficientCustomerReceipt === true || (totalReceivable > 0 && customerShortfallVnd > 0)
    });
  }
  return out;
}

function normalizeInternalLabelUi(raw, { hasOrderCode = false, fallback = '' } = {}) {
  const s = String(raw || '').trim();
  if (!hasOrderCode) {
    if (!s) return fallback;
    const low = s.toLowerCase();
    if (low === 'chi ngoài đơn' || low === 'chi ngoài đơn hàng' || low === 'chi ngoai don' || low === 'chi ngoai don hang') {
      return 'Chi nội bộ';
    }
  }
  return s || fallback;
}

function normalizeProposalRecord(raw = {}) {
  const p = raw && typeof raw === 'object' ? raw : {};
  const dncNo = String(p.dncNo || p.proposalNo || p.code || p.id || '').trim().toUpperCase();
  const status = normalizeProposalStatus(p.status);
  const kindRaw = String(p.kind || p.disbursementKind || (p.orderCode ? 'order' : 'outside_order')).trim().toLowerCase();
  const kind = kindRaw === 'outside_order' || kindRaw === 'outside' ? 'outside_order' : 'order';
  const orderCode = kind === 'order' ? String(p.orderCode || '').trim().toUpperCase() : '';
  const hasOrderCode = Boolean(orderCode);
  const pcVoucherNo = String(p.linkedPcVoucherNo || p.pcVoucherNo || p.voucherNo || '').trim().toUpperCase();
  const amountVnd = Math.max(0, Math.round(Number(p.amountVnd ?? p.amount ?? 0) || 0));
  const paidBeforeVnd = Math.max(0, Math.round(Number(p.paidBeforeVnd ?? p.supplierAlreadyPaidBeforeVnd ?? p.previousPaidVnd ?? p.alreadyPaidVnd ?? 0) || 0));
  const actualPaidVnd = Math.max(0, Math.round(Number(p.actualPaidVnd ?? (status === 'paid' ? amountVnd : 0)) || 0));
  const remainingToPayVnd = p.remainingToPayVnd !== undefined
    ? Math.max(0, Math.round(Number(p.remainingToPayVnd) || 0))
    : Math.max(0, amountVnd - actualPaidVnd);
  const customerPaidVnd = Math.max(0, Math.round(Number(p.customerPaidVnd ?? 0) || 0));
  const customerShortfallVnd = Math.max(0, Math.round(Number(p.customerShortfallVnd ?? 0) || 0));
  const insufficientCustomerReceipt = Boolean(p.insufficientCustomerReceipt === true || customerShortfallVnd > 0);
  const attachments = Array.isArray(p.attachments)
    ? p.attachments.map((a) => (typeof a === 'string' ? { fileName: a } : a)).filter(Boolean)
    : [];
  return {
    id: String(p.id || dncNo),
    dncNo: dncNo || 'DNC',
    status,
    kind,
    orderCode,
    supplierCode: String(p.supplierCode || '').trim().toUpperCase(),
    supplierName: normalizeInternalLabelUi(
      p.supplierName || p.supplierShortName || p.beneficiaryName || p.recipientName,
      { hasOrderCode, fallback: kind === 'outside_order' ? 'Chi nội bộ' : 'Nhà cung cấp' }
    ),
    supplierShortName: normalizeInternalLabelUi(
      p.supplierShortName || p.supplierName || p.beneficiaryName || p.recipientName,
      { hasOrderCode, fallback: '' }
    ),
    amountVnd,
    paidBeforeVnd,
    actualPaidVnd,
    remainingToPayVnd,
    dueAt: String(p.dueAt || p.dueAtIso || p.paymentDueAt || (p.dueDate ? `${p.dueDate}${p.dueTime ? `T${p.dueTime}` : ''}` : '') || '').trim(),
    fundAccountGroup: normalizeM07FundValue(p.fundAccountGroup || p.accountGroup || p.sourceGroup || 'COMPANY_BANK'),
    content: normalizeInternalLabelUi(p.content || p.reason || p.description, { hasOrderCode, fallback: '' }),
    attachments,
    createdByName: String(p.createdByName || p.proposerName || p.createdByEmail || 'Phương Linh').trim(),
    createdByEmail: String(p.createdByEmail || '').trim().toLowerCase(),
    createdByStaffId: String(p.createdByStaffId || '').trim().toUpperCase(),
    createdAt: String(p.createdAt || '').trim(),
    priorityRank: Number(p.priorityRank ?? p.priority ?? (p.isPriority ? 1 : 0)) || 0,
    isPriority: Boolean(p.isPriority === true || Number(p.priorityRank || p.priority || 0) > 0),
    returnReason: String(p.returnReason || '').trim(),
    approvedByName: String(p.approvedByName || p.issuedByName || 'Founder').trim(),
    linkedPcVoucherNo: pcVoucherNo,
    transferCopyText: String(p.transferCopyText || formatM07TransferCopyText(pcVoucherNo, orderCode)).trim(),
    uncSent: Boolean(p.uncSent === true),
    uncSentAt: String(p.uncSentAt || '').trim(),
    uncSentBy: String(p.uncSentBy || '').trim(),
    statementDate: String(p.statementDate || p.reconciledStatementDate || '').trim(),
    reconciledBankTxId: String(p.reconciledBankTxId || p.linkedBankTxId || '').trim(),
    customerPaidVnd,
    customerShortfallVnd,
    insufficientCustomerReceipt
  };
}

function sortM07Proposals(list = [], sortBy = 'due_asc') {
  const arr = [...list];
  const parseTs = (s, fallback) => {
    const ms = Date.parse(String(s || ''));
    return Number.isFinite(ms) ? ms : fallback;
  };
  if (sortBy === 'amount_desc') {
    arr.sort((a, b) => (b.amountVnd - a.amountVnd) || a.dncNo.localeCompare(b.dncNo));
  } else if (sortBy === 'newest') {
    arr.sort((a, b) => (parseTs(b.createdAt, 0) - parseTs(a.createdAt, 0)) || b.dncNo.localeCompare(a.dncNo));
  } else if (sortBy === 'priority') {
    arr.sort((a, b) => {
      const pDiff = (b.priorityRank - a.priorityRank) || (Number(b.isPriority) - Number(a.isPriority));
      if (pDiff !== 0) return pDiff;
      return parseTs(a.dueAt, Number.MAX_SAFE_INTEGER) - parseTs(b.dueAt, Number.MAX_SAFE_INTEGER);
    });
  } else {
    // due_asc: nearest due date first
    arr.sort((a, b) => {
      const diff = parseTs(a.dueAt, Number.MAX_SAFE_INTEGER) - parseTs(b.dueAt, Number.MAX_SAFE_INTEGER);
      return diff !== 0 ? diff : a.dncNo.localeCompare(b.dncNo);
    });
  }
  return arr;
}

/**
 * Mount M07 Đề nghị chi (Mẫu 1 — Phương Linh BY, Mẫu 2 — Founder BT / Lan Anh AO, Mẫu 3 — Chờ chuyển BL).
 * Additive export inside OpsOutsideVoucherModal.js (preserves 100% legacy exports).
 * @param {HTMLElement} hostEl
 * @param {object} ctx
 * @returns {Promise<Function>} cleanup function
 */
export async function mountOpsDisbursementSection(hostEl, ctx = {}) {
  const doc = ctx.doc || hostEl?.ownerDocument || globalThis.document;
  const actor = ctx.actor || {};
  const client = ctx.client || ctx.opsClient || null;
  const toast = typeof ctx.onToast === 'function' ? ctx.onToast : () => {};
  const params = ctx.params && typeof ctx.params === 'object' ? ctx.params : {};

  if (!hostEl) return () => {};

  const canView = canActorViewDisbursementSectionUi(actor);
  if (!canView) {
    // Strict 0-DOM lock for unauthorized roles (NV006, Sales, CTV)
    hostEl.innerHTML = '';
    return () => { hostEl.innerHTML = ''; };
  }

  const isReadOnlyPilot = isM07ReadOnlyPilotUi(actor);
  const isRealFounder = isM07RealFounderUi(actor);
  const isPaymentAcc = isM07PaymentAccountantUi(actor);
  const canCreate = canActorCreateDisbursementProposalUi(actor) && !isReadOnlyPilot;
  const canApprove = canActorApproveDisbursementUi(actor) && !isReadOnlyPilot;
  const canIssuePc = canActorIssuePcFromDisbursementUi(actor) && !isReadOnlyPilot;
  // Reviewer mode (Mẫu 2) for Founder (BT) & Lan Anh (AO/BT), NEVER for NV007!
  const isReviewerRole = !isPaymentAcc && (canActorApproveDisbursementUi(actor) || canActorIssuePcFromDisbursementUi(actor));

  const validTabIds = new Set(M07_DISBURSEMENT_TABS.map((t) => t.id));
  const reqTab = String(params.tab || params.subTab || '').trim().toLowerCase();
  let activeTab = validTabIds.has(reqTab) ? reqTab : 'pending_approval';
  let sortBy = 'due_asc';
  let mySubFilter = 'pending_approval';
  let founderCreateDrawerOpen = false;
  let destroyed = false;
  let loading = true;
  let loadError = '';
  let proposals = [];
  let orderOptions = normalizeOrderOptions(ctx.orderOptions || ctx.orders || []);
  let supplierDirectory = Array.isArray(ctx.suppliers) ? ctx.suppliers : [];
  let selectedDncNo = '';
  let selectedTransferPcNo = '';
  let returnBoxOpen = false;
  let returnReasonDraft = '';
  let returnError = '';
  let actionBusy = false;
  let copiedPcKey = '';
  let lastSubmitBanner = null;
  let liveFormInputs = {};

  ensureModalStyles(doc);

  function makeDraftClientRequestId() {
    return `dncform_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }

  let formState = {
    draftClientRequestId: makeDraftClientRequestId(),
    editingDncNo: '',
    editingReturnReason: '',
    editingStatus: '',
    kind: 'outside_order',
    orderCode: '',
    supplierCode: '',
    supplierName: '',
    amountRaw: '',
    dueAt: '',
    fundAccountGroup: 'COMPANY_BANK',
    content: '',
    attachments: [],
    formError: '',
    saving: false
  };

  hostEl.innerHTML = '';
  const root = m07El(doc, 'div', 'ops-m07-shell');
  root.setAttribute('data-ops-disbursement-section', 'm07');
  root.setAttribute('data-m07-role-mode', isPaymentAcc ? 'nv007_payment' : (isReviewerRole ? 'approver' : 'proposer'));
  hostEl.appendChild(root);

  function getSelectedOrderObj() {
    if (formState.kind !== 'order' || !formState.orderCode) return null;
    return orderOptions.find((o) => o.orderCode === formState.orderCode) || null;
  }

  function getSelectedSupplierMeta() {
    const ord = getSelectedOrderObj();
    if (!ord || !ord.suppliers.length) return null;
    if (formState.supplierCode) {
      const byCode = ord.suppliers.find((s) => s.supplierCode === formState.supplierCode);
      if (byCode) return byCode;
    }
    if (formState.supplierName) {
      const byName = ord.suppliers.find((s) => s.supplierName.toLowerCase() === formState.supplierName.toLowerCase());
      if (byName) return byName;
    }
    return ord.suppliers[0] || null;
  }

  function resetForm() {
    formState = {
      draftClientRequestId: makeDraftClientRequestId(),
      editingDncNo: '',
      editingReturnReason: '',
      editingStatus: '',
      kind: 'outside_order',
      orderCode: '',
      supplierCode: '',
      supplierName: '',
      amountRaw: '',
      dueAt: '',
      fundAccountGroup: 'COMPANY_BANK',
      content: '',
      attachments: [],
      formError: '',
      saving: false
    };
  }

  function populateFormForEdit(item) {
    formState = {
      draftClientRequestId: makeDraftClientRequestId(),
      editingDncNo: item.dncNo,
      editingReturnReason: item.returnReason || '',
      editingStatus: item.status,
      kind: item.kind,
      orderCode: item.orderCode || '',
      supplierCode: item.supplierCode || '',
      supplierName: item.supplierName || '',
      amountRaw: item.amountVnd > 0 ? formatVndNumberDots(item.amountVnd) : '',
      dueAt: item.dueAt || '',
      fundAccountGroup: item.fundAccountGroup || 'COMPANY_BANK',
      content: item.content || '',
      attachments: Array.isArray(item.attachments) ? [...item.attachments] : [],
      formError: '',
      saving: false
    };
    render();
  }

  async function refreshOrderDisbursementInfo(orderCode) {
    const code = String(orderCode || '').trim().toUpperCase();
    if (!code || !client || typeof client.listDisbursementProposals !== 'function') return;
    try {
      const res = await client.listDisbursementProposals({ status: 'all', sortBy, orderCode: code });
      if (destroyed) return;
      const info = res?.orderDisbursementInfo;
      if (!info || typeof info !== 'object') return;
      const normalized = normalizeOrderOptions([{ ...info, orderCode: info.orderCode || code }])[0];
      if (!normalized) return;
      const idx = orderOptions.findIndex((x) => x.orderCode === normalized.orderCode);
      if (idx >= 0) orderOptions[idx] = normalized;
      else orderOptions.push(normalized);
      if (formState.orderCode === normalized.orderCode && normalized.suppliers.length > 0) {
        const curExists = normalized.suppliers.some((s) =>
          (formState.supplierCode && s.supplierCode === formState.supplierCode)
          || (formState.supplierName && s.supplierName.toLowerCase() === formState.supplierName.toLowerCase())
        );
        if (!curExists) {
          formState.supplierCode = normalized.suppliers[0].supplierCode;
          formState.supplierName = normalized.suppliers[0].supplierName;
        }
      }
      render();
    } catch {
      // Non-blocking enrichment: keep local orderOptions metadata
    }
  }

  async function loadData() {
    if (destroyed) return;
    loading = true;
    loadError = '';
    render();
    try {
      const reqList = client && typeof client.listDisbursementProposals === 'function'
        ? client.listDisbursementProposals({ status: 'all', sortBy })
        : Promise.resolve({ ok: true, proposals: [] });
      const reqOrders = (!orderOptions.length && client && typeof client.listOrders === 'function')
        ? client.listOrders({ limit: 80 }).catch(() => ({ orders: [] }))
        : Promise.resolve(null);
      const reqSuppliers = (!supplierDirectory.length && client && typeof client.listSuppliers === 'function')
        ? client.listSuppliers({ limit: 120 }).catch(() => ({ suppliers: [] }))
        : Promise.resolve(null);

      const [res, ordRes, supRes] = await Promise.all([reqList, reqOrders, reqSuppliers]);
      if (destroyed) return;

      const rawList = Array.isArray(res?.proposals)
        ? res.proposals
        : (Array.isArray(res?.items) ? res.items : []);
      proposals = rawList.map(normalizeProposalRecord);

      if (Array.isArray(res?.orderOptions) && res.orderOptions.length) {
        orderOptions = normalizeOrderOptions(res.orderOptions);
      } else if (Array.isArray(res?.orders) && res.orders.length) {
        orderOptions = normalizeOrderOptions(res.orders);
      } else if (ordRes && Array.isArray(ordRes.orders) && ordRes.orders.length) {
        orderOptions = normalizeOrderOptions(ordRes.orders);
      }
      if (supRes && Array.isArray(supRes.suppliers) && supRes.suppliers.length) {
        supplierDirectory = supRes.suppliers;
      }
    } catch (err) {
      if (destroyed) return;
      loadError = err?.message || 'Chưa tải được danh sách đề nghị chi.';
    } finally {
      loading = false;
      if (!destroyed) render();
    }
  }

  function syncLiveDomInputsIntoFormState() {
    if (liveFormInputs.amtInp) formState.amountRaw = String(liveFormInputs.amtInp.value || '');
    if (liveFormInputs.supInp) formState.supplierName = String(liveFormInputs.supInp.value || '');
    if (liveFormInputs.contentInp) formState.content = String(liveFormInputs.contentInp.value || '');
    if (liveFormInputs.dueInp) formState.dueAt = String(liveFormInputs.dueInp.value || '');
    if (liveFormInputs.ordInp && formState.kind === 'order') {
      formState.orderCode = String(liveFormInputs.ordInp.value || '').trim().toUpperCase();
    }
    if (liveFormInputs.srcSel) formState.fundAccountGroup = String(liveFormInputs.srcSel.value || 'COMPANY_BANK');
  }

  function validateFormInputs() {
    syncLiveDomInputsIntoFormState();
    const parsedAmt = parseStrictVndInput(formState.amountRaw, { allowEmpty: false });
    if (!parsedAmt.ok || !Number.isFinite(parsedAmt.value) || parsedAmt.value <= 0) {
      return { ok: false, message: parsedAmt.message || 'Vui lòng nhập Số tiền đề nghị dương hợp lệ.' };
    }
    if (formState.kind === 'order' && !String(formState.orderCode || '').trim()) {
      return { ok: false, message: 'Vui lòng chọn hoặc nhập Mã đơn hàng.' };
    }
    if (!String(formState.supplierName || '').trim()) {
      return { ok: false, message: 'Vui lòng nhập Nhà cung cấp / Người nhận.' };
    }
    if (!String(formState.content || '').trim()) {
      return { ok: false, message: 'Vui lòng nhập Nội dung chi.' };
    }
    const ordObj = getSelectedOrderObj();
    const supObj = getSelectedSupplierMeta();
    const rawDueAt = String(formState.dueAt || '').trim();
    const dueMatch = rawDueAt.match(/^(\d{4}-\d{2}-\d{2})(?:[T\s](\d{2}:\d{2}))?/);
    const dueDate = dueMatch ? dueMatch[1] : '';
    const dueTime = dueMatch && dueMatch[2] ? dueMatch[2] : '';
    return {
      ok: true,
      payload: {
        ...(formState.editingDncNo ? { proposalNo: formState.editingDncNo, dncNo: formState.editingDncNo } : {}),
        clientRequestId: formState.draftClientRequestId,
        kind: formState.kind,
        disbursementKind: formState.kind,
        orderCode: formState.kind === 'order' ? String(formState.orderCode || '').trim().toUpperCase() : '',
        supplierCode: formState.kind === 'order' ? String(formState.supplierCode || supObj?.supplierCode || '').trim().toUpperCase() : '',
        supplierName: String(formState.supplierName || '').trim(),
        amountVnd: parsedAmt.value,
        amount: parsedAmt.value,
        dueAt: rawDueAt,
        ...(dueDate ? { dueDate } : {}),
        ...(dueTime ? { dueTime } : {}),
        fundAccountGroup: normalizeM07FundValue(formState.fundAccountGroup),
        content: String(formState.content || '').trim(),
        attachments: formState.attachments,
        ...(supObj ? { remainingToPayVnd: supObj.remainingToPayVnd, paidBeforeVnd: supObj.paidBeforeVnd } : {}),
        ...(ordObj ? {
          customerPaidVnd: ordObj.customerPaidVnd,
          customerShortfallVnd: ordObj.customerShortfallVnd,
          insufficientCustomerReceipt: ordObj.insufficientCustomerReceipt
        } : {})
      }
    };
  }

  async function handleSaveOrSubmit(mode) {
    if (!canCreate || formState.saving) return;
    formState.formError = '';
    const v = validateFormInputs();
    if (!v.ok) {
      formState.formError = v.message;
      render();
      return;
    }
    formState.saving = true;
    render();
    try {
      if (mode === 'draft') {
        if (!client || typeof client.saveDisbursementProposal !== 'function') {
          throw new Error('Chưa kết nối API Lưu nháp đề nghị chi.');
        }
        const saved = await client.saveDisbursementProposal({ ...v.payload, status: 'draft' });
        const dncCode = saved?.proposalNo || saved?.dncNo || saved?.proposal?.proposalNo || saved?.proposal?.dncNo || formState.editingDncNo || '';
        toast(`Đã lưu nháp đề nghị chi${dncCode ? ` ${dncCode}` : ''}. Chưa gửi thông báo Founder.`, 'success');
        resetForm();
        mySubFilter = 'draft';
        await loadData();
      } else {
        if (!client || typeof client.submitDisbursementProposal !== 'function') {
          throw new Error('Chưa kết nối API Gửi duyệt đề nghị chi.');
        }
        const subRes = await client.submitDisbursementProposal({
          ...v.payload,
          clientRequestId: formState.draftClientRequestId
        });
        const finalCode = String(
          subRes?.proposalNo || subRes?.dncNo || subRes?.proposal?.proposalNo || subRes?.proposal?.dncNo || formState.editingDncNo || ''
        ).trim().toUpperCase();
        lastSubmitBanner = {
          dncNo: finalCode,
          title: `Đã gửi duyệt ${finalCode || 'đề nghị chi'}`,
          sub: 'Đề nghị đã lưu thành công'
        };
        toast(`Đã gửi duyệt ${finalCode || 'đề nghị chi'}`, 'success');
        resetForm();
        mySubFilter = 'pending_approval';
        founderCreateDrawerOpen = false;
        await loadData();
      }
    } catch (err) {
      formState.formError = err?.message || 'Không thể xử lý đề nghị chi.';
      formState.saving = false;
      render();
    }
  }

  async function handleQuickSubmitDraft(item) {
    if (!canCreate || actionBusy) return;
    if (!client || typeof client.submitDisbursementProposal !== 'function') {
      toast('Chưa kết nối API Gửi duyệt đề nghị chi.', 'error');
      return;
    }
    actionBusy = true;
    render();
    try {
      await client.submitDisbursementProposal({ proposalNo: item.dncNo, dncNo: item.dncNo, proposalId: item.id });
      toast(`Đã gửi duyệt ${item.dncNo} tới Founder.`, 'success');
      mySubFilter = 'pending_approval';
      await loadData();
    } catch (err) {
      toast(err?.message || 'Không thể gửi duyệt đề nghị chi.', 'error');
    } finally {
      actionBusy = false;
      if (!destroyed) render();
    }
  }

  async function handleApproveProposal(item) {
    if (!canApprove || actionBusy) return;
    if (!client || typeof client.approveDisbursementProposal !== 'function') {
      toast('Chưa kết nối API Duyệt đề nghị chi.', 'error');
      return;
    }
    actionBusy = true;
    render();
    try {
      const res = await client.approveDisbursementProposal({
        proposalNo: item.dncNo,
        dncNo: item.dncNo,
        proposalId: item.id
      });
      const pcNo = res?.pcVoucherNo || res?.voucherNo || res?.proposal?.linkedPcVoucherNo || '';
      toast(`Đã duyệt chi ${item.dncNo}${pcNo ? ` và cấp mã ${pcNo}` : ''}. Chuyển Chờ chuyển.`, 'success');
      returnBoxOpen = false;
      returnReasonDraft = '';
      await loadData();
    } catch (err) {
      toast(err?.message || 'Không thể duyệt đề nghị chi.', 'error');
    } finally {
      actionBusy = false;
      if (!destroyed) render();
    }
  }

  async function handleIssuePcFromProposal(item) {
    if (!canIssuePc || actionBusy) return;
    if (!client || typeof client.issuePcFromDisbursementProposal !== 'function') {
      toast('Chưa kết nối API Lập phiếu chi từ đề nghị.', 'error');
      return;
    }
    actionBusy = true;
    render();
    try {
      const res = await client.issuePcFromDisbursementProposal({
        proposalNo: item.dncNo,
        dncNo: item.dncNo,
        proposalId: item.id
      });
      const pcNo = res?.pcVoucherNo || res?.voucherNo || res?.proposal?.linkedPcVoucherNo || '';
      toast(`Đã lập phiếu chi${pcNo ? ` ${pcNo}` : ''} từ ${item.dncNo}. Chuyển Chờ chuyển.`, 'success');
      returnBoxOpen = false;
      returnReasonDraft = '';
      await loadData();
    } catch (err) {
      toast(err?.message || 'Không thể lập phiếu chi từ đề nghị.', 'error');
    } finally {
      actionBusy = false;
      if (!destroyed) render();
    }
  }

  async function handleReturnProposal(item) {
    if (!canApprove || actionBusy) return;
    const reason = String(returnReasonDraft || '').trim();
    if (!reason) {
      returnError = 'Vui lòng nhập lý do trả lại đề nghị chi.';
      render();
      return;
    }
    if (!client || typeof client.returnDisbursementProposal !== 'function') {
      returnError = 'Chưa kết nối API Trả lại đề nghị chi.';
      render();
      return;
    }
    returnError = '';
    actionBusy = true;
    render();
    try {
      await client.returnDisbursementProposal({
        proposalNo: item.dncNo,
        dncNo: item.dncNo,
        proposalId: item.id,
        returnReason: reason
      });
      toast(`Đã trả lại đề nghị ${item.dncNo} để chỉnh sửa.`, 'success');
      returnBoxOpen = false;
      returnReasonDraft = '';
      await loadData();
    } catch (err) {
      returnError = err?.message || 'Không thể trả lại đề nghị chi.';
    } finally {
      actionBusy = false;
      if (!destroyed) render();
    }
  }

  function renderCreateProposalCard() {
    const card = m07El(doc, 'section', 'ops-m07-card');
    card.setAttribute('data-dnc-create-form', 'true');

    const titleRow = m07El(doc, 'div', 'ops-m07-card-head');
    titleRow.appendChild(m07El(doc, 'h2', 'ops-m07-card-title', formState.editingDncNo ? `Sửa đề nghị ${formState.editingDncNo}` : 'Tạo đề nghị chi'));
    if (formState.editingDncNo) {
      const resetBtn = m07El(doc, 'button', 'ops-m07-link-btn', 'Tạo mới');
      resetBtn.type = 'button';
      resetBtn.addEventListener('click', () => { resetForm(); render(); });
      titleRow.appendChild(resetBtn);
    }
    card.appendChild(titleRow);

    if (formState.editingDncNo && formState.editingStatus === 'returned' && formState.editingReturnReason) {
      const retBanner = m07El(doc, 'div', 'ops-m07-alert is-danger');
      retBanner.setAttribute('data-dnc-return-reason-banner', 'true');
      retBanner.append(
        createM07IconSvg(doc, 'alert'),
        m07El(doc, 'span', '', `Bị trả lại: ${formState.editingReturnReason}`)
      );
      card.appendChild(retBanner);
    }

    const form = m07El(doc, 'div', 'ops-m07-form');
    liveFormInputs = {};

    // Row 1: Loại chi (Chi nội bộ mặc định) | Mã đơn (CHỈ hiện khi chọn Chi đơn hàng, ô gõ tìm kiếm)
    const row1 = m07El(doc, 'div', formState.kind === 'order' ? 'ops-m07-grid2' : 'ops-m07-form');
    const fKind = m07El(doc, 'label', 'ops-m07-field');
    fKind.appendChild(m07El(doc, 'span', 'ops-m07-label', 'Loại chi'));
    const kindSel = doc.createElement('select');
    kindSel.className = 'ops-m07-select';
    kindSel.setAttribute('data-dnc-field', 'kind');
    [
      { value: 'outside_order', label: 'Chi nội bộ' },
      { value: 'order', label: 'Chi đơn hàng' }
    ].forEach((opt) => {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if (formState.kind === opt.value) o.selected = true;
      kindSel.appendChild(o);
    });
    kindSel.addEventListener('change', () => {
      formState.kind = kindSel.value === 'order' ? 'order' : 'outside_order';
      if (formState.kind === 'outside_order') {
        formState.orderCode = '';
        formState.supplierCode = '';
      }
      render();
    });
    fKind.appendChild(kindSel);
    row1.appendChild(fKind);

    if (formState.kind === 'order') {
      const fOrder = m07El(doc, 'div', 'ops-m07-field ops-v65-ac-wrap');
      fOrder.setAttribute('data-dnc-order-field-wrap', 'true');
      fOrder.appendChild(m07El(doc, 'span', 'ops-m07-label', 'Mã đơn'));
      const ordInp = doc.createElement('input');
      ordInp.type = 'text';
      ordInp.className = 'ops-m07-input';
      ordInp.placeholder = 'Gõ tìm mã đơn (VD: TIMESBK2626)...';
      ordInp.value = formState.orderCode;
      ordInp.autocomplete = 'off';
      ordInp.setAttribute('data-dnc-field', 'orderCode');
      ordInp.setAttribute('data-dnc-order-search', 'true');
      liveFormInputs.ordInp = ordInp;

      const ordMenu = m07El(doc, 'div', 'ops-v65-ac-menu');
      ordMenu.setAttribute('data-dnc-order-suggestions', 'true');
      ordMenu.hidden = true;

      const pickOrder = (o) => {
        formState.orderCode = o.orderCode;
        ordInp.value = o.orderCode;
        ordMenu.hidden = true;
        if (o.suppliers && o.suppliers.length > 0) {
          formState.supplierCode = o.suppliers[0].supplierCode;
          formState.supplierName = o.suppliers[0].supplierName;
        }
        render();
        refreshOrderDisbursementInfo(o.orderCode);
      };

      const populateOrderMenu = (qStr) => {
        const q = String(qStr || '').trim().toLowerCase();
        const matches = orderOptions.filter((o) => {
          if (!q) return true;
          const supTxt = (o.suppliers || []).map((s) => `${s.supplierCode} ${s.supplierName}`).join(' ');
          return `${o.orderCode} ${supTxt}`.toLowerCase().includes(q);
        }).slice(0, 12);
        ordMenu.innerHTML = '';
        if (!matches.length) {
          ordMenu.hidden = true;
          return;
        }
        for (const o of matches) {
          const btn = m07El(doc, 'button', 'ops-v65-ac-item');
          btn.type = 'button';
          btn.setAttribute('data-dnc-order-option', o.orderCode);
          const firstSup = o.suppliers && o.suppliers[0] ? o.suppliers[0].supplierName : '';
          btn.append(
            m07El(doc, 'strong', '', o.orderCode),
            ...(firstSup ? [m07El(doc, 'span', '', firstSup)] : [])
          );
          btn.addEventListener('mousedown', (ev) => {
            ev.preventDefault();
            pickOrder(o);
          });
          btn.addEventListener('click', () => pickOrder(o));
          ordMenu.appendChild(btn);
        }
        ordMenu.hidden = false;
      };

      ordInp.addEventListener('focus', () => populateOrderMenu(ordInp.value));
      ordInp.addEventListener('input', () => {
        formState.orderCode = String(ordInp.value || '').trim().toUpperCase();
        populateOrderMenu(ordInp.value);
      });
      ordInp.addEventListener('change', () => {
        const code = String(ordInp.value || '').trim().toUpperCase();
        formState.orderCode = code;
        const exact = orderOptions.find((x) => x.orderCode === code);
        if (exact) {
          if (exact.suppliers && exact.suppliers.length > 0) {
            formState.supplierCode = exact.suppliers[0].supplierCode;
            formState.supplierName = exact.suppliers[0].supplierName;
          }
          render();
          refreshOrderDisbursementInfo(code);
        } else if (code) {
          refreshOrderDisbursementInfo(code);
        }
      });
      ordInp.addEventListener('blur', () => {
        setTimeout(() => { ordMenu.hidden = true; }, 120);
      });

      fOrder.append(ordInp, ordMenu);
      row1.appendChild(fOrder);
    }
    form.appendChild(row1);

    // Row 2: Nhà cung cấp / Người nhận (searchable autocomplete từ danh sách NCC, cho phép nhập tự do)
    const selectedOrderObj = getSelectedOrderObj();
    const fSup = m07El(doc, 'div', 'ops-m07-field ops-v65-ac-wrap');
    fSup.appendChild(m07El(doc, 'span', 'ops-m07-label', 'Nhà cung cấp / Người nhận'));
    if (formState.kind === 'order' && selectedOrderObj && selectedOrderObj.suppliers.length > 1) {
      const supSel = doc.createElement('select');
      supSel.className = 'ops-m07-select';
      supSel.setAttribute('data-dnc-field', 'supplierSelect');
      for (const s of selectedOrderObj.suppliers) {
        const opt = doc.createElement('option');
        opt.value = s.supplierCode || s.supplierName;
        opt.textContent = `${s.supplierName} (Còn phải chi: ${formatVnd(s.remainingToPayVnd)})`;
        if (
          (formState.supplierCode && s.supplierCode === formState.supplierCode)
          || (!formState.supplierCode && s.supplierName === formState.supplierName)
        ) {
          opt.selected = true;
        }
        supSel.appendChild(opt);
      }
      supSel.addEventListener('change', () => {
        const picked = selectedOrderObj.suppliers.find((s) => (s.supplierCode || s.supplierName) === supSel.value);
        if (picked) {
          formState.supplierCode = picked.supplierCode;
          formState.supplierName = picked.supplierName;
          render();
        }
      });
      fSup.appendChild(supSel);
    }
    const supInp = doc.createElement('input');
    supInp.type = 'text';
    supInp.className = 'ops-m07-input';
    supInp.setAttribute('data-dnc-field', 'supplierName');
    supInp.autocomplete = 'off';
    supInp.value = formState.supplierName;
    supInp.placeholder = formState.kind === 'outside_order'
      ? 'Gõ tìm NCC hoặc nhập tự do tên đơn vị / người nhận'
      : 'Chọn hoặc nhập tên nhà cung cấp';
    liveFormInputs.supInp = supInp;

    const supMenu = m07El(doc, 'div', 'ops-v65-ac-menu');
    supMenu.setAttribute('data-dnc-supplier-suggestions', 'true');
    supMenu.hidden = true;

    const buildSupplierCandidates = () => {
      const seen = new Set();
      const out = [];
      const add = (code, name) => {
        const cleanName = String(name || '').trim();
        const cleanCode = String(code || '').trim().toUpperCase();
        if (!cleanName) return;
        const k = `${cleanCode}|${cleanName.toLowerCase()}`;
        if (seen.has(k)) return;
        seen.add(k);
        out.push({ supplierCode: cleanCode, supplierName: cleanName });
      };
      if (selectedOrderObj && Array.isArray(selectedOrderObj.suppliers)) {
        for (const s of selectedOrderObj.suppliers) add(s.supplierCode, s.supplierName);
      }
      for (const s of supplierDirectory) {
        add(s?.supplierCode || s?.code, s?.name || s?.supplierName || s?.shortName);
      }
      for (const o of orderOptions) {
        for (const s of (o.suppliers || [])) add(s.supplierCode, s.supplierName);
      }
      return out;
    };

    const populateSupplierMenu = (qStr) => {
      const q = String(qStr || '').trim().toLowerCase();
      const matches = buildSupplierCandidates().filter((s) => {
        if (!q) return true;
        return `${s.supplierCode} ${s.supplierName}`.toLowerCase().includes(q);
      }).slice(0, 10);
      supMenu.innerHTML = '';
      if (!matches.length) {
        supMenu.hidden = true;
        return;
      }
      for (const s of matches) {
        const btn = m07El(doc, 'button', 'ops-v65-ac-item');
        btn.type = 'button';
        btn.setAttribute('data-dnc-supplier-option', s.supplierName);
        btn.append(
          m07El(doc, 'strong', '', s.supplierName),
          ...(s.supplierCode ? [m07El(doc, 'span', '', s.supplierCode)] : [])
        );
        const pick = () => {
          formState.supplierName = s.supplierName;
          if (formState.kind === 'order') formState.supplierCode = s.supplierCode;
          supInp.value = s.supplierName;
          supMenu.hidden = true;
        };
        btn.addEventListener('mousedown', (ev) => { ev.preventDefault(); pick(); });
        btn.addEventListener('click', pick);
        supMenu.appendChild(btn);
      }
      supMenu.hidden = false;
    };

    supInp.addEventListener('focus', () => populateSupplierMenu(supInp.value));
    supInp.addEventListener('input', () => {
      formState.supplierName = supInp.value;
      populateSupplierMenu(supInp.value);
    });
    supInp.addEventListener('blur', () => {
      setTimeout(() => { supMenu.hidden = true; }, 120);
    });
    fSup.append(supInp, supMenu);

    const activeSupMeta = getSelectedSupplierMeta();
    if (formState.kind === 'order' && activeSupMeta) {
      const remLine = m07El(doc, 'div', 'ops-m07-remaining-line');
      remLine.setAttribute('data-dnc-remaining-payable', 'true');
      remLine.append(
        m07El(doc, 'span', '', `Còn phải chi (${activeSupMeta.supplierName}): `),
        m07El(doc, 'strong', 'is-green', formatVnd(activeSupMeta.remainingToPayVnd)),
        m07El(doc, 'span', 'ops-m07-muted', ` \u00b7 Đã chi trước đó: ${formatVnd(activeSupMeta.paidBeforeVnd)}`)
      );
      fSup.appendChild(remLine);
    }
    if (formState.kind === 'order' && selectedOrderObj && selectedOrderObj.insufficientCustomerReceipt) {
      const shortWarn = m07El(doc, 'div', 'ops-m07-alert is-danger');
      shortWarn.setAttribute('data-dnc-insufficient-receipt-preview', 'true');
      shortWarn.append(
        createM07IconSvg(doc, 'alert'),
        m07El(
          doc,
          'span',
          '',
          `Đơn chưa thu đủ tiền khách (Đã thu ${formatVnd(selectedOrderObj.customerPaidVnd)} \u00b7 Còn thiếu ${formatVnd(selectedOrderObj.customerShortfallVnd)}). Vẫn có thể gửi để Founder xem xét duyệt ứng chi.`
        )
      );
      fSup.appendChild(shortWarn);
    }
    form.appendChild(fSup);

    // Row 3: Số tiền đề nghị | Hạn thanh toán
    const row3 = m07El(doc, 'div', 'ops-m07-grid2');
    const fAmt = m07El(doc, 'label', 'ops-m07-field');
    fAmt.appendChild(m07El(doc, 'span', 'ops-m07-label', 'Số tiền đề nghị'));
    const amtInp = doc.createElement('input');
    amtInp.type = 'text';
    amtInp.inputMode = 'numeric';
    amtInp.className = 'ops-m07-input';
    amtInp.placeholder = 'VD: 3.200.000';
    amtInp.value = formState.amountRaw;
    amtInp.setAttribute('data-dnc-field', 'amount');
    liveFormInputs.amtInp = amtInp;
    const amtErrEl = m07El(doc, 'div', 'ops-fin-vnd-err');
    amtErrEl.hidden = true;
    bindVndMoneyInput(amtInp, { allowEmpty: true, errorEl: amtErrEl });
    amtInp.addEventListener('input', () => { formState.amountRaw = amtInp.value; });
    amtInp.addEventListener('change', () => { formState.amountRaw = amtInp.value; });
    amtInp.addEventListener('blur', () => { formState.amountRaw = amtInp.value; });
    fAmt.append(amtInp, amtErrEl);

    const fDue = m07El(doc, 'label', 'ops-m07-field');
    fDue.appendChild(m07El(doc, 'span', 'ops-m07-label', 'Hạn thanh toán'));
    const dueInp = doc.createElement('input');
    dueInp.type = 'datetime-local';
    dueInp.className = 'ops-m07-input';
    dueInp.value = formState.dueAt;
    dueInp.setAttribute('data-dnc-field', 'dueAt');
    liveFormInputs.dueInp = dueInp;
    dueInp.addEventListener('input', () => { formState.dueAt = dueInp.value; });
    dueInp.addEventListener('change', () => { formState.dueAt = dueInp.value; });
    fDue.appendChild(dueInp);
    row3.append(fAmt, fDue);
    form.appendChild(row3);

    // Row 4: Nguồn chi (4 nguồn) | Nội dung chi
    const row4 = m07El(doc, 'div', 'ops-m07-grid2');
    const fSrc = m07El(doc, 'label', 'ops-m07-field');
    fSrc.appendChild(m07El(doc, 'span', 'ops-m07-label', 'Nguồn chi'));
    const srcSel = doc.createElement('select');
    srcSel.className = 'ops-m07-select';
    srcSel.setAttribute('data-dnc-field', 'fundAccountGroup');
    liveFormInputs.srcSel = srcSel;
    for (const src of M07_FUND_SOURCES_4) {
      const o = doc.createElement('option');
      o.value = src.value;
      o.textContent = src.label;
      if (formState.fundAccountGroup === src.value) o.selected = true;
      srcSel.appendChild(o);
    }
    srcSel.addEventListener('change', () => { formState.fundAccountGroup = srcSel.value; });
    fSrc.appendChild(srcSel);

    const fContent = m07El(doc, 'label', 'ops-m07-field');
    fContent.appendChild(m07El(doc, 'span', 'ops-m07-label', 'Nội dung chi'));
    const contentInp = doc.createElement('input');
    contentInp.type = 'text';
    contentInp.className = 'ops-m07-input';
    contentInp.placeholder = 'VD: Tiền phòng, Chi phí văn phòng...';
    contentInp.value = formState.content;
    contentInp.setAttribute('data-dnc-field', 'content');
    liveFormInputs.contentInp = contentInp;
    contentInp.addEventListener('input', () => { formState.content = contentInp.value; });
    contentInp.addEventListener('change', () => { formState.content = contentInp.value; });
    fContent.appendChild(contentInp);
    row4.append(fSrc, fContent);
    form.appendChild(row4);

    // Row 5: Chứng từ (nếu có) + Đính kèm
    const fAttach = m07El(doc, 'div', 'ops-m07-field');
    fAttach.appendChild(m07El(doc, 'span', 'ops-m07-label', 'Chứng từ (nếu có)'));
    const attachBar = m07El(doc, 'div', 'ops-m07-attach-row');
    const fileInp = doc.createElement('input');
    fileInp.type = 'file';
    fileInp.multiple = true;
    fileInp.accept = 'image/*,.pdf';
    fileInp.hidden = true;
    fileInp.setAttribute('data-dnc-field', 'attachmentsInput');
    fileInp.addEventListener('change', () => {
      const files = Array.from(fileInp.files || []);
      for (const f of files) {
        formState.attachments.push({
          fileName: String(f.name || 'chung-tu'),
          mimeType: String(f.type || 'application/octet-stream'),
          size: Number(f.size) || 0
        });
      }
      render();
    });
    const attachBtn = m07El(doc, 'button', 'ops-m07-attach-btn');
    attachBtn.type = 'button';
    attachBtn.setAttribute('data-action', 'dnc-attach-file');
    attachBtn.append(createM07IconSvg(doc, 'clip'), m07El(doc, 'span', '', '+ Đính kèm'));
    attachBtn.addEventListener('click', () => fileInp.click());
    attachBar.append(fileInp, attachBtn);
    fAttach.appendChild(attachBar);

    if (formState.attachments.length > 0) {
      const chips = m07El(doc, 'div', 'ops-m07-attach-chips');
      chips.setAttribute('data-dnc-attachments-list', 'true');
      formState.attachments.forEach((att, idx) => {
        const chip = m07El(doc, 'span', 'ops-m07-attach-chip');
        chip.appendChild(m07El(doc, 'span', '', att.fileName || `Chứng từ #${idx + 1}`));
        const rm = m07El(doc, 'button', 'ops-m07-chip-rm', '\u00d7');
        rm.type = 'button';
        rm.setAttribute('aria-label', 'Xóa chứng từ');
        rm.addEventListener('click', () => {
          formState.attachments.splice(idx, 1);
          render();
        });
        chip.appendChild(rm);
        chips.appendChild(chip);
      });
      fAttach.appendChild(chips);
    }
    form.appendChild(fAttach);

    // Mint disclaimer box (exact text from IMG_03/04 & prompt)
    const mintNote = m07El(
      doc,
      'div',
      'ops-m07-mint-box',
      'Đề nghị chưa phải phiếu chi. Founder duyệt mới cấp mã PC.'
    );
    mintNote.setAttribute('data-dnc-not-voucher-note', 'true');
    form.appendChild(mintNote);

    if (formState.formError) {
      const errEl = m07El(doc, 'div', 'ops-m07-alert is-danger', formState.formError);
      errEl.setAttribute('data-dnc-form-error', 'true');
      form.appendChild(errEl);
    }

    // Bottom 2 buttons: Lưu nháp | Gửi duyệt
    const btnRow = m07El(doc, 'div', 'ops-m07-form-actions');
    const draftBtn = m07El(doc, 'button', 'ops-m07-btn ops-m07-btn-outline', formState.saving ? 'Đang lưu...' : 'Lưu nháp');
    draftBtn.type = 'button';
    draftBtn.disabled = !canCreate || formState.saving;
    draftBtn.setAttribute('data-action', 'dnc-save-draft');
    draftBtn.addEventListener('click', () => handleSaveOrSubmit('draft'));

    const submitBtn = m07El(doc, 'button', 'ops-m07-btn ops-m07-btn-primary', formState.saving ? 'Đang gửi...' : 'Gửi duyệt');
    submitBtn.type = 'button';
    submitBtn.disabled = !canCreate || formState.saving;
    submitBtn.setAttribute('data-action', 'dnc-submit-proposal');
    submitBtn.addEventListener('click', () => handleSaveOrSubmit('submit'));

    btnRow.append(draftBtn, submitBtn);
    form.appendChild(btnRow);
    card.appendChild(form);
    return card;
  }

  function renderMyProposalsCard() {
    const card = m07El(doc, 'section', 'ops-m07-card');
    card.setAttribute('data-dnc-my-proposals', 'true');
    card.appendChild(m07El(doc, 'h2', 'ops-m07-card-title', 'Đề nghị của tôi'));

    const pendingItems = proposals.filter((p) => p.status === 'pending_approval');
    const draftItems = proposals.filter((p) => p.status === 'draft');
    const returnedItems = proposals.filter((p) => p.status === 'returned');
    const pendingTotal = pendingItems.reduce((sum, p) => sum + p.amountVnd, 0);

    // Mint Summary Hero (IMG_03/04)
    const sumBox = m07El(doc, 'div', 'ops-m07-summary-mint');
    sumBox.setAttribute('data-dnc-my-summary', 'true');
    const sumLeft = m07El(doc, 'div', '');
    sumLeft.append(
      m07El(doc, 'div', 'ops-m07-summary-lbl', 'Tổng chờ duyệt'),
      m07El(doc, 'div', 'ops-m07-summary-val', formatVnd(pendingTotal))
    );
    const countPill = m07El(doc, 'span', 'ops-m07-badge is-amber', `${pendingItems.length} đề nghị`);
    countPill.setAttribute('data-dnc-pending-count', 'true');
    sumBox.append(sumLeft, countPill);
    card.appendChild(sumBox);

    // Sub-filters: Chờ duyệt | Nháp | Bị trả lại
    const subBar = m07El(doc, 'div', 'ops-m07-subfilter-row');
    [
      { id: 'pending_approval', label: `Chờ duyệt (${pendingItems.length})` },
      { id: 'draft', label: `Nháp (${draftItems.length})` },
      { id: 'returned', label: `Bị trả lại (${returnedItems.length})` }
    ].forEach((sf) => {
      const b = m07El(doc, 'button', `ops-m07-subfilter-btn${mySubFilter === sf.id ? ' is-active' : ''}`, sf.label);
      b.type = 'button';
      b.setAttribute('data-dnc-my-subfilter', sf.id);
      b.addEventListener('click', () => {
        mySubFilter = sf.id;
        render();
      });
      subBar.appendChild(b);
    });
    card.appendChild(subBar);

    const listItems = mySubFilter === 'draft'
      ? draftItems
      : (mySubFilter === 'returned' ? returnedItems : pendingItems);

    const listWrap = m07El(doc, 'div', 'ops-m07-my-list');
    listWrap.setAttribute('data-dnc-my-list', 'true');
    if (!listItems.length) {
      listWrap.appendChild(m07El(
        doc,
        'div',
        'ops-m07-empty',
        mySubFilter === 'draft'
          ? 'Chưa có đề nghị ở trạng thái Nháp.'
          : (mySubFilter === 'returned' ? 'Không có đề nghị nào bị trả lại.' : 'Chưa có đề nghị nào đang chờ duyệt.')
      ));
    } else {
      for (const item of listItems) {
        const row = m07El(doc, 'div', 'ops-m07-my-item');
        row.setAttribute('data-dnc-my-item', item.dncNo);
        const top = m07El(doc, 'div', 'ops-m07-my-item-top');
        top.append(
          m07El(doc, 'span', 'ops-m07-my-item-title', `${item.dncNo} \u00b7 ${item.supplierShortName || item.supplierName}`),
          m07El(doc, 'strong', 'ops-m07-my-item-amt', formatVnd(item.amountVnd))
        );
        row.appendChild(top);

        if (item.status === 'returned') {
          const reasonEl = m07El(
            doc,
            'div',
            'ops-m07-return-reason-inline',
            `Lý do trả lại: ${item.returnReason || 'Cần bổ sung thông tin'}`
          );
          reasonEl.setAttribute('data-dnc-item-return-reason', 'true');
          row.appendChild(reasonEl);

          if (canCreate) {
            const actRow = m07El(doc, 'div', 'ops-m07-inline-acts');
            const editBtn = m07El(doc, 'button', 'ops-m07-btn ops-m07-btn-outline ops-m07-btn-xs', 'Sửa & gửi lại');
            editBtn.type = 'button';
            editBtn.setAttribute('data-action', 'dnc-edit-proposal');
            editBtn.setAttribute('data-dnc-no', item.dncNo);
            editBtn.addEventListener('click', () => populateFormForEdit(item));
            actRow.appendChild(editBtn);
            row.appendChild(actRow);
          }
        } else if (item.status === 'draft' && canCreate) {
          const actRow = m07El(doc, 'div', 'ops-m07-inline-acts');
          const editBtn = m07El(doc, 'button', 'ops-m07-btn ops-m07-btn-outline ops-m07-btn-xs', 'Sửa nháp');
          editBtn.type = 'button';
          editBtn.setAttribute('data-action', 'dnc-edit-proposal');
          editBtn.setAttribute('data-dnc-no', item.dncNo);
          editBtn.addEventListener('click', () => populateFormForEdit(item));

          const sendBtn = m07El(doc, 'button', 'ops-m07-btn ops-m07-btn-primary ops-m07-btn-xs', 'Gửi duyệt');
          sendBtn.type = 'button';
          sendBtn.disabled = actionBusy;
          sendBtn.setAttribute('data-action', 'dnc-quick-submit');
          sendBtn.setAttribute('data-dnc-no', item.dncNo);
          sendBtn.addEventListener('click', () => handleQuickSubmitDraft(item));

          actRow.append(editBtn, sendBtn);
          row.appendChild(actRow);
        }

        listWrap.appendChild(row);
      }
    }
    card.appendChild(listWrap);
    return card;
  }

  function renderMau2ApproverView(container) {
    container.setAttribute('data-dnc-view', 'mau2-approver');
    const pendingList = sortM07Proposals(
      proposals.filter((p) => p.status === 'pending_approval'),
      sortBy
    );

    // Banner đỏ: N đề nghị cần duyệt (IMG_05/06)
    const banner = m07El(
      doc,
      'div',
      pendingList.length > 0 ? 'ops-m07-alert is-danger ops-m07-alert-strong' : 'ops-m07-mint-box',
      pendingList.length > 0 ? `${pendingList.length} đề nghị cần duyệt` : 'Hiện không có đề nghị nào chờ duyệt.'
    );
    banner.setAttribute('data-dnc-pending-banner', 'true');
    container.appendChild(banner);

    // Optional toggle for Founder who also holds BY permission to create a proposal directly
    if (canCreate && isRealFounder) {
      const toggleRow = m07El(doc, 'div', 'ops-m07-founder-create-bar');
      const toggleBtn = m07El(
        doc,
        'button',
        'ops-m07-btn ops-m07-btn-outline ops-m07-btn-xs',
        founderCreateDrawerOpen ? 'Đóng form tạo đề nghị' : '+ Tạo đề nghị chi'
      );
      toggleBtn.type = 'button';
      toggleBtn.setAttribute('data-action', 'dnc-toggle-founder-create');
      toggleBtn.addEventListener('click', () => {
        founderCreateDrawerOpen = !founderCreateDrawerOpen;
        render();
      });
      toggleRow.appendChild(toggleBtn);
      container.appendChild(toggleRow);
      if (founderCreateDrawerOpen) {
        container.appendChild(renderCreateProposalCard());
      }
    }

    if (!pendingList.length) return;

    if (!selectedDncNo || !pendingList.some((x) => x.dncNo === selectedDncNo)) {
      selectedDncNo = pendingList[0].dncNo;
      returnBoxOpen = false;
      returnReasonDraft = '';
      returnError = '';
    }
    const activeItem = pendingList.find((x) => x.dncNo === selectedDncNo) || pendingList[0];

    const split = m07El(doc, 'div', 'ops-m07-split-mau2');

    // Left Card: Danh sách chờ duyệt + 4 sort options + numbered 1, 2, 3
    const leftCard = m07El(doc, 'section', 'ops-m07-card');
    const leftHead = m07El(doc, 'div', 'ops-m07-card-head');
    leftHead.appendChild(m07El(doc, 'h2', 'ops-m07-card-title', 'Danh sách chờ duyệt'));

    const sortWrap = m07El(doc, 'label', 'ops-m07-sort-wrap');
    sortWrap.appendChild(m07El(doc, 'span', 'ops-m07-sort-lbl', 'Sắp xếp:'));
    const sortSel = doc.createElement('select');
    sortSel.className = 'ops-m07-select ops-m07-select-sm';
    sortSel.setAttribute('data-dnc-sort-select', 'true');
    for (const opt of M07_DISBURSEMENT_SORT_OPTIONS) {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if (sortBy === opt.value) o.selected = true;
      sortSel.appendChild(o);
    }
    sortSel.addEventListener('change', () => {
      sortBy = sortSel.value;
      if (client && typeof client.listDisbursementProposals === 'function') {
        loadData();
      } else {
        render();
      }
    });
    sortWrap.appendChild(sortSel);
    leftHead.appendChild(sortWrap);
    leftCard.appendChild(leftHead);

    const listEl = m07El(doc, 'div', 'ops-m07-queue-list');
    pendingList.forEach((item, idx) => {
      const isSelected = item.dncNo === activeItem.dncNo;
      const rowBtn = m07El(doc, 'button', `ops-m07-queue-row${isSelected ? ' is-selected' : ''}`);
      rowBtn.type = 'button';
      rowBtn.setAttribute('data-dnc-select-id', item.dncNo);
      rowBtn.addEventListener('click', () => {
        selectedDncNo = item.dncNo;
        returnBoxOpen = false;
        returnReasonDraft = '';
        returnError = '';
        render();
      });

      const rank = m07El(doc, 'span', 'ops-m07-rank-badge', String(idx + 1));
      rank.setAttribute('data-dnc-rank', String(idx + 1));

      const mainCol = m07El(doc, 'span', 'ops-m07-queue-main');
      mainCol.appendChild(m07El(doc, 'span', 'ops-m07-queue-title', item.supplierShortName || item.supplierName));
      const subTxt = `${item.dncNo}${item.dueAt ? ` \u00b7 ${formatM07ShortDueVi(item.dueAt)}` : ''}`;
      mainCol.appendChild(m07El(doc, 'span', 'ops-m07-queue-sub', subTxt));
      if (item.insufficientCustomerReceipt) {
        const warnTag = m07El(doc, 'span', 'ops-m07-badge is-danger ops-m07-badge-xs', 'Chưa thu đủ tiền khách');
        mainCol.appendChild(warnTag);
      }

      const rightCol = m07El(doc, 'span', 'ops-m07-queue-right');
      rightCol.append(
        m07El(doc, 'strong', 'ops-m07-queue-amt', formatVnd(item.amountVnd)),
        m07El(doc, 'span', 'ops-m07-queue-link', 'Chi tiết >')
      );

      rowBtn.append(rank, mainCol, rightCol);
      listEl.appendChild(rowBtn);
    });
    leftCard.appendChild(listEl);

    // Right Card: Inline Detail Card (IMG_05/06 + Nội dung chi + Chứng từ + cảnh báo đỏ chưa thu đủ)
    const rightCard = m07El(doc, 'section', 'ops-m07-card');
    rightCard.setAttribute('data-dnc-detail-card', activeItem.dncNo);

    const dHead = m07El(doc, 'div', 'ops-m07-card-head');
    dHead.append(
      m07El(doc, 'h3', 'ops-m07-detail-code', activeItem.dncNo),
      m07El(doc, 'span', 'ops-m07-badge is-amber', proposalStatusLabel(activeItem.status))
    );
    rightCard.appendChild(dHead);
    rightCard.appendChild(m07El(doc, 'div', 'ops-m07-detail-supplier', activeItem.supplierName));

    if (activeItem.insufficientCustomerReceipt) {
      const redWarn = m07El(doc, 'div', 'ops-m07-alert is-danger');
      redWarn.setAttribute('data-dnc-insufficient-receipt-alert', 'true');
      redWarn.append(
        createM07IconSvg(doc, 'alert'),
        m07El(
          doc,
          'span',
          '',
          `Cảnh báo: Đơn chưa thu đủ tiền khách (Đã thu ${formatVnd(activeItem.customerPaidVnd)} \u00b7 Còn thiếu ${formatVnd(activeItem.customerShortfallVnd)}). Cần duyệt ứng chi.`
        )
      );
      rightCard.appendChild(redWarn);
    }

    const kv = m07El(doc, 'dl', 'ops-m07-kv');
    const attText = activeItem.attachments.length
      ? activeItem.attachments.map((a) => a.fileName || a.name || 'Chứng từ').join(', ')
      : 'Không có';
    const kvRows = [
      ['Mã đơn', activeItem.orderCode || 'Chi nội bộ', 'orderCode'],
      ['Người đề nghị', activeItem.createdByName, 'createdByName'],
      ['Nội dung chi', activeItem.content || '—', 'content'],
      ['Chứng từ', attText, 'attachments'],
      ['Hạn chi', formatM07DateTimeVi(activeItem.dueAt), 'dueAt'],
      ['Nguồn chi', formatM07FundLabel(activeItem.fundAccountGroup), 'fundAccountGroup'],
      ['Đã chi trước đó', formatVnd(activeItem.paidBeforeVnd), 'paidBeforeVnd'],
      ['Số tiền duyệt', formatVnd(activeItem.amountVnd), 'amountVnd']
    ];
    for (const [label, val, key] of kvRows) {
      const row = m07El(doc, 'div', 'ops-m07-kv-row');
      row.setAttribute('data-dnc-detail-field', key);
      row.append(
        m07El(doc, 'dt', 'ops-m07-kv-lbl', label),
        m07El(doc, 'dd', `ops-m07-kv-val${key === 'amountVnd' ? ' is-highlight-amount' : ''}`, val)
      );
      kv.appendChild(row);
    }
    rightCard.appendChild(kv);

    rightCard.appendChild(m07El(
      doc,
      'div',
      'ops-m07-amber-note',
      'Duyệt sẽ cấp mã phiếu chi, chuyển Chờ chuyển. Chưa ghi Đã chi.'
    ));

    if (returnBoxOpen && canApprove) {
      const retBox = m07El(doc, 'div', 'ops-m07-return-box');
      retBox.setAttribute('data-dnc-return-box', 'true');
      retBox.appendChild(m07El(doc, 'label', 'ops-m07-label', 'Lý do trả lại (bắt buộc) *'));
      const retTa = doc.createElement('textarea');
      retTa.className = 'ops-m07-textarea';
      retTa.rows = 2;
      retTa.placeholder = 'Nhập rõ nội dung cần Phương Linh chỉnh sửa hoặc bổ sung...';
      retTa.value = returnReasonDraft;
      retTa.setAttribute('data-dnc-field', 'returnReason');
      retTa.addEventListener('input', () => { returnReasonDraft = retTa.value; });
      retBox.appendChild(retTa);
      if (returnError) {
        retBox.appendChild(m07El(doc, 'div', 'ops-m07-alert is-danger', returnError));
      }
      const rActs = m07El(doc, 'div', 'ops-m07-inline-acts');
      const cancelRet = m07El(doc, 'button', 'ops-m07-btn ops-m07-btn-outline ops-m07-btn-xs', 'Hủy');
      cancelRet.type = 'button';
      cancelRet.addEventListener('click', () => {
        returnBoxOpen = false;
        returnError = '';
        render();
      });
      const confirmRet = m07El(doc, 'button', 'ops-m07-btn ops-m07-btn-danger ops-m07-btn-xs', actionBusy ? 'Đang xử lý...' : 'Xác nhận trả lại');
      confirmRet.type = 'button';
      confirmRet.disabled = actionBusy;
      confirmRet.setAttribute('data-action', 'dnc-confirm-return');
      confirmRet.addEventListener('click', () => handleReturnProposal(activeItem));
      rActs.append(cancelRet, confirmRet);
      retBox.appendChild(rActs);
      rightCard.appendChild(retBox);
    }

    const actions = m07El(doc, 'div', 'ops-m07-detail-actions');
    if (canApprove) {
      const retBtn = m07El(doc, 'button', 'ops-m07-btn ops-m07-btn-outline', 'Trả lại');
      retBtn.type = 'button';
      retBtn.disabled = actionBusy;
      retBtn.setAttribute('data-action', 'dnc-open-return');
      retBtn.addEventListener('click', () => {
        returnBoxOpen = !returnBoxOpen;
        returnError = '';
        render();
      });

      const approveBtn = m07El(doc, 'button', 'ops-m07-btn ops-m07-btn-primary');
      approveBtn.type = 'button';
      approveBtn.disabled = actionBusy;
      approveBtn.setAttribute('data-action', 'dnc-approve');
      approveBtn.append(createM07IconSvg(doc, 'check'), m07El(doc, 'span', '', actionBusy ? 'Đang duyệt...' : 'Duyệt chi'));
      approveBtn.addEventListener('click', () => handleApproveProposal(activeItem));

      actions.append(retBtn, approveBtn);
    }
    if (canIssuePc && !isRealFounder) {
      const issueBtn = m07El(
        doc,
        'button',
        canApprove ? 'ops-m07-btn ops-m07-btn-mint' : 'ops-m07-btn ops-m07-btn-primary',
        actionBusy ? 'Đang lập...' : 'Lập phiếu chi'
      );
      issueBtn.type = 'button';
      issueBtn.disabled = actionBusy;
      issueBtn.setAttribute('data-action', 'dnc-issue-pc');
      issueBtn.addEventListener('click', () => handleIssuePcFromProposal(activeItem));
      actions.appendChild(issueBtn);
    }
    if (actions.childNodes.length > 0) {
      rightCard.appendChild(actions);
    }

    split.append(leftCard, rightCard);
    container.appendChild(split);
  }

  function renderMau3TransferView(container) {
    container.setAttribute('data-dnc-view', 'mau3-transfer');
    const transferList = proposals.filter((p) => p.status === 'approved_pending_transfer');
    if (!transferList.length) {
      container.appendChild(m07El(doc, 'div', 'ops-m07-card ops-m07-empty', 'Hiện chưa có phiếu chi nào ở trạng thái Chờ chuyển.'));
      return;
    }

    if (!selectedTransferPcNo || !transferList.some((x) => (x.linkedPcVoucherNo || x.dncNo) === selectedTransferPcNo)) {
      selectedTransferPcNo = transferList[0].linkedPcVoucherNo || transferList[0].dncNo;
    }

    if (transferList.length > 1) {
      const picker = m07El(doc, 'div', 'ops-m07-subfilter-row');
      picker.setAttribute('data-dnc-transfer-picker', 'true');
      for (const it of transferList) {
        const key = it.linkedPcVoucherNo || it.dncNo;
        const pb = m07El(
          doc,
          'button',
          `ops-m07-subfilter-btn${selectedTransferPcNo === key ? ' is-active' : ''}`,
          `${key} \u00b7 ${formatVnd(it.amountVnd)}`
        );
        pb.type = 'button';
        pb.setAttribute('data-dnc-pick-pc', key);
        pb.addEventListener('click', () => {
          selectedTransferPcNo = key;
          render();
        });
        picker.appendChild(pb);
      }
      container.appendChild(picker);
    }

    const active = transferList.find((x) => (x.linkedPcVoucherNo || x.dncNo) === selectedTransferPcNo) || transferList[0];
    const pcCode = active.linkedPcVoucherNo || active.dncNo;
    const copyText = formatM07TransferCopyText(pcCode, active.orderCode);

    const split = m07El(doc, 'div', 'ops-m07-split-mau3');

    // Left Card: Card PC0001 — HARD-LOCKED 0-DOM: STRICTLY 1 BUTTON ("Sao chép mã phiếu chi")!
    const pcCard = m07El(doc, 'section', 'ops-m07-card');
    pcCard.setAttribute('data-dnc-transfer-card', pcCode);

    const head = m07El(doc, 'div', 'ops-m07-card-head');
    head.append(
      m07El(doc, 'h2', 'ops-m07-detail-code', pcCode),
      m07El(doc, 'span', 'ops-m07-badge is-amber', 'Chờ chuyển')
    );
    pcCard.appendChild(head);
    pcCard.appendChild(m07El(doc, 'div', 'ops-m07-pc-sub', `Từ ${active.dncNo} \u00b7 ${active.approvedByName || 'Founder'} đã duyệt`));

    // Mint Box: Số tiền được duyệt
    const amtHero = m07El(doc, 'div', 'ops-m07-approved-mint');
    amtHero.append(
      m07El(doc, 'div', 'ops-m07-summary-lbl', 'Số tiền được duyệt'),
      m07El(doc, 'div', 'ops-m07-summary-val', formatVnd(active.amountVnd))
    );
    pcCard.appendChild(amtHero);

    const kv = m07El(doc, 'dl', 'ops-m07-kv');
    const rows = [
      ['Mã đơn', active.orderCode || 'Chi nội bộ', 'orderCode'],
      ['NCC', active.supplierShortName || active.supplierName, 'supplier'],
      ['Hạn chi', formatM07DateTimeVi(active.dueAt), 'dueAt'],
      ['Nguồn chi', formatM07FundLabel(active.fundAccountGroup), 'fundAccountGroup'],
      ['Nội dung CK', copyText, 'transferNote']
    ];
    for (const [lbl, val, k] of rows) {
      const r = m07El(doc, 'div', 'ops-m07-kv-row');
      r.append(
        m07El(doc, 'dt', 'ops-m07-kv-lbl', lbl),
        m07El(doc, 'dd', `ops-m07-kv-val${k === 'transferNote' ? ' ops-m07-code-mono' : ''}`, val)
      );
      if (k === 'transferNote') r.setAttribute('data-dnc-transfer-note', copyText);
      kv.appendChild(r);
    }
    pcCard.appendChild(kv);

    // STRICTLY 1 BUTTON ONLY (NO Export PC, NO Create PC, NO Mark Paid, NO Edit Amount/Attachments!)
    const copyBtn = m07El(doc, 'button', 'ops-m07-btn ops-m07-btn-primary ops-m07-btn-full');
    copyBtn.type = 'button';
    copyBtn.setAttribute('data-action', 'dnc-copy-pc-code');
    copyBtn.setAttribute('data-copy-text', copyText);
    copyBtn.append(
      createM07IconSvg(doc, copiedPcKey === copyText ? 'check' : 'copy'),
      m07El(doc, 'span', '', copiedPcKey === copyText ? 'Đã sao chép mã phiếu chi' : 'Sao chép mã phiếu chi')
    );
    copyBtn.addEventListener('click', async () => {
      await copyTextSafe(copyText, doc);
      copiedPcKey = copyText;
      toast(`Đã sao chép: ${copyText}`, 'success');
      render();
    });
    pcCard.appendChild(copyBtn);

    // Right Card: Theo dõi thanh toán (IMG_07/08) + tracking-only checkbox "Đã gửi UNC" (Item 6 v6.11.68)
    const trackCard = m07El(doc, 'section', 'ops-m07-card');
    trackCard.setAttribute('data-dnc-payment-tracking', 'true');
    trackCard.appendChild(m07El(doc, 'h2', 'ops-m07-card-title', 'Theo dõi thanh toán'));
    const tkv = m07El(doc, 'dl', 'ops-m07-kv');
    const trRow = m07El(doc, 'div', 'ops-m07-kv-row');
    trRow.append(
      m07El(doc, 'dt', 'ops-m07-kv-lbl', 'Đối soát sao kê'),
      m07El(doc, 'dd', 'ops-m07-kv-val', 'Chưa có sao kê khớp')
    );
    tkv.appendChild(trRow);
    trackCard.appendChild(tkv);

    const mau3UncWrap = m07El(doc, 'label', 'ops-v65-unc-card');
    mau3UncWrap.setAttribute('data-mau3-unc-checkbox-wrap', 'true');
    const mau3UncChk = doc.createElement('input');
    mau3UncChk.type = 'checkbox';
    mau3UncChk.checked = Boolean(active.uncSent === true);
    mau3UncChk.disabled = isReadOnlyPilot || active.status === 'paid';
    mau3UncChk.setAttribute('data-action', 'mau3-pc-toggle-unc');
    mau3UncChk.setAttribute('data-pc-voucher-no', pcCode);
    mau3UncChk.addEventListener('change', async () => {
      const desired = Boolean(mau3UncChk.checked);
      if (!client || typeof client.togglePcUncSent !== 'function') {
        mau3UncChk.checked = !desired;
        toast('Chưa kết nối API lưu trạng thái Đã gửi UNC.', 'warn');
        return;
      }
      mau3UncChk.disabled = true;
      try {
        const res = await client.togglePcUncSent({
          voucherNo: pcCode,
          proposalNo: active.dncNo,
          uncSent: desired
        });
        active.uncSent = Boolean(res?.uncSent ?? desired);
        toast(
          active.uncSent
            ? `Đã đánh dấu theo dõi Đã gửi UNC cho ${pcCode} (vẫn Chờ chuyển cho tới khi sao kê khớp).`
            : `Đã bỏ đánh dấu theo dõi Đã gửi UNC cho ${pcCode}.`,
          'success'
        );
        render();
      } catch (err) {
        mau3UncChk.checked = !desired;
        toast(err?.message || 'Không thể cập nhật trạng thái Đã gửi UNC.', 'error');
        render();
      }
    });
    mau3UncWrap.append(mau3UncChk, m07El(doc, 'span', 'ops-v65-unc-label', 'Đã gửi UNC (chỉ theo dõi)'));
    trackCard.appendChild(mau3UncWrap);

    trackCard.appendChild(m07El(
      doc,
      'div',
      'ops-m07-mint-box',
      'Chuyển tiền và gửi UNC theo quy trình hiện tại. Web tự ghi Đã chi khi sao kê khớp.'
    ));

    split.append(pcCard, trackCard);
    container.appendChild(split);
  }

  function renderStatusListTab(container, tabId) {
    const items = tabId === 'paid'
      ? proposals.filter((p) => p.status === 'paid')
      : proposals.filter((p) => p.status === 'waiting_reconcile' || p.status === 'partial_paid');
    container.setAttribute('data-dnc-view', tabId === 'paid' ? 'paid-list' : 'waiting-reconcile-list');

    if (!items.length) {
      container.appendChild(m07El(
        doc,
        'div',
        'ops-m07-card ops-m07-empty',
        tabId === 'paid' ? 'Chưa có khoản chi nào ở trạng thái Đã chi.' : 'Chưa có phiếu chi nào đang chờ đối soát sao kê.'
      ));
      return;
    }

    const grid = m07El(doc, 'div', 'ops-m07-cards-grid');
    for (const it of items) {
      const pcCode = it.linkedPcVoucherNo || it.dncNo;
      const card = m07El(doc, 'section', 'ops-m07-card');
      card.setAttribute('data-dnc-status-card', pcCode);
      const head = m07El(doc, 'div', 'ops-m07-card-head');
      head.append(
        m07El(doc, 'h3', 'ops-m07-detail-code', pcCode),
        m07El(doc, 'span', `ops-m07-badge ${it.status === 'paid' ? 'is-mint' : 'is-amber'}`, proposalStatusLabel(it.status))
      );
      card.appendChild(head);
      card.appendChild(m07El(doc, 'div', 'ops-m07-detail-supplier', it.supplierName));

      const kv = m07El(doc, 'dl', 'ops-m07-kv');
      const rows = [
        ['Đề nghị', `${it.dncNo} \u00b7 ${it.createdByName}`],
        ['Mã đơn', it.orderCode || 'Chi nội bộ'],
        ['Nguồn chi', formatM07FundLabel(it.fundAccountGroup)],
        ['Số tiền', formatVnd(it.status === 'paid' ? (it.actualPaidVnd || it.amountVnd) : it.amountVnd)]
      ];
      if (it.status === 'partial_paid') {
        rows.push(['Đã chi', formatVnd(it.actualPaidVnd)]);
        rows.push(['Còn phải chi', formatVnd(it.remainingToPayVnd)]);
      }
      if (it.statementDate) {
        rows.push(['Ngày sao kê', formatDateVi(it.statementDate)]);
      }
      for (const [l, v] of rows) {
        const r = m07El(doc, 'div', 'ops-m07-kv-row');
        r.append(m07El(doc, 'dt', 'ops-m07-kv-lbl', l), m07El(doc, 'dd', 'ops-m07-kv-val', v));
        kv.appendChild(r);
      }
      card.appendChild(kv);
      grid.appendChild(card);
    }
    container.appendChild(grid);
  }

  function render() {
    if (destroyed) return;
    root.innerHTML = '';

    // Header (IMG_03..IMG_08)
    const header = m07El(doc, 'div', 'ops-m07-header');
    if (typeof ctx.onBackToFinanceHub === 'function') {
      const backBtn = m07El(doc, 'button', 'ops-m07-back-link');
      backBtn.type = 'button';
      backBtn.setAttribute('data-action', 'dnc-back-finance');
      backBtn.append(createM07IconSvg(doc, 'back'), m07El(doc, 'span', '', 'Tài chính'));
      backBtn.addEventListener('click', () => ctx.onBackToFinanceHub());
      header.appendChild(backBtn);
    }

    const titleText = isReviewerRole ? 'Duyệt đề nghị chi' : 'Đề nghị chi';
    let subText = 'Kế toán thanh toán \u00b7 Đề nghị của tôi';
    if (isRealFounder) {
      subText = 'Founder \u00b7 Toàn hệ thống';
    } else if (isReviewerRole) {
      subText = 'Kế toán tổng hợp \u00b7 Duyệt & lập phiếu chi';
    } else if (activeTab === 'approved_pending_transfer') {
      subText = 'Kế toán thanh toán \u00b7 Đã được Founder duyệt';
    } else if (activeTab === 'waiting_reconcile') {
      subText = 'Kế toán thanh toán \u00b7 Chờ đối soát sao kê';
    } else if (activeTab === 'paid') {
      subText = 'Kế toán thanh toán \u00b7 Đã chi khớp sao kê';
    }

    header.append(
      m07El(doc, 'h1', 'ops-m07-page-title', titleText),
      m07El(doc, 'p', 'ops-m07-page-sub', subText)
    );
    root.appendChild(header);

    // 4 Main Tabs: Chờ duyệt | Chờ chuyển | Chờ đối soát | Đã chi
    const tabBar = m07El(doc, 'div', 'ops-m07-tabs');
    tabBar.setAttribute('role', 'tablist');
    tabBar.setAttribute('data-dnc-tabs', 'true');
    for (const t of M07_DISBURSEMENT_TABS) {
      const tb = m07El(doc, 'button', `ops-m07-tab-btn${activeTab === t.id ? ' is-active' : ''}`, t.label);
      tb.type = 'button';
      tb.setAttribute('role', 'tab');
      tb.setAttribute('aria-selected', activeTab === t.id ? 'true' : 'false');
      tb.setAttribute('data-dnc-tab', t.id);
      tb.addEventListener('click', () => {
        activeTab = t.id;
        render();
      });
      tabBar.appendChild(tb);
    }
    root.appendChild(tabBar);

    if (loadError) {
      root.appendChild(m07El(doc, 'div', 'ops-m07-alert is-danger', loadError));
    }

    if (lastSubmitBanner) {
      const okBanner = m07El(doc, 'div', 'ops-v65-success-banner');
      okBanner.setAttribute('data-dnc-submit-success-banner', 'true');
      const left = m07El(doc, 'div', 'ops-v65-success-left');
      const iconWrap = m07El(doc, 'span', 'ops-v65-success-icon');
      iconWrap.appendChild(createM07IconSvg(doc, 'check'));
      const txtWrap = m07El(doc, 'div', '');
      txtWrap.append(
        m07El(doc, 'div', '', lastSubmitBanner.title),
        m07El(doc, 'div', 'ops-m07-muted', lastSubmitBanner.sub)
      );
      left.append(iconWrap, txtWrap);
      const dismissBtn = m07El(doc, 'button', 'ops-v65-close-btn', '\u00d7');
      dismissBtn.type = 'button';
      dismissBtn.setAttribute('aria-label', 'Đóng thông báo');
      dismissBtn.addEventListener('click', () => { lastSubmitBanner = null; render(); });
      okBanner.append(left, dismissBtn);
      root.appendChild(okBanner);
    }

    const body = m07El(doc, 'div', 'ops-m07-body');
    if (loading && !proposals.length) {
      body.appendChild(m07El(doc, 'div', 'ops-m07-card ops-m07-empty', 'Đang tải danh sách đề nghị chi...'));
    } else if (activeTab === 'pending_approval') {
      if (isReviewerRole) {
        renderMau2ApproverView(body);
      } else {
        body.setAttribute('data-dnc-view', 'mau1-proposer');
        const split = m07El(doc, 'div', 'ops-m07-split-mau1');
        if (canCreate) {
          split.appendChild(renderCreateProposalCard());
        }
        split.appendChild(renderMyProposalsCard());
        body.appendChild(split);
      }
    } else if (activeTab === 'approved_pending_transfer') {
      renderMau3TransferView(body);
    } else {
      renderStatusListTab(body, activeTab);
    }
    root.appendChild(body);
  }

  render();
  await loadData();

  return () => {
    destroyed = true;
    hostEl.innerHTML = '';
  };
}

/**
 * Mount M07 Phân loại chi (Mẫu 5 — IMG_11/12, strict 0-DOM lock outside BZ / Founder).
 * Handles 409 SHEET_CATEGORY_CONFLICT dialog (Giữ bản Sheet | Ghi đè bằng bản Web).
 * @param {HTMLElement} hostEl
 * @param {object} ctx
 * @returns {Promise<Function>} cleanup function
 */
export async function mountOpsCashflowClassifySection(hostEl, ctx = {}) {
  const doc = ctx.doc || hostEl?.ownerDocument || globalThis.document;
  const actor = ctx.actor || {};
  const client = ctx.client || ctx.opsClient || null;
  const toast = typeof ctx.onToast === 'function' ? ctx.onToast : () => {};
  const params = ctx.params && typeof ctx.params === 'object' ? ctx.params : {};

  if (!hostEl) return () => {};

  // Strict 0-DOM lock outside BZ / Founder
  if (!canActorClassifyCashflowUi(actor)) {
    hostEl.innerHTML = '';
    return () => { hostEl.innerHTML = ''; };
  }

  const isReadOnlyPilot = isM07ReadOnlyPilotUi(actor);
  const validTabIds = new Set(M07_CASHFLOW_CLASSIFY_TABS.map((t) => t.id));
  const reqTab = String(params.tab || params.subTab || '').trim().toLowerCase();
  let activeTab = validTabIds.has(reqTab) ? reqTab : 'unclassified';
  let destroyed = false;
  let loading = true;
  let loadError = '';
  let items = [];
  let sheetCategories = filterOutsideCategoriesByVoucherType('PC', OUTSIDE_VOUCHER_CATEGORIES_30).map((c) => ({
    id: c.id,
    label: c.label
  }));
  let selectedItemKey = '';
  let formCategory = '';
  let formReserveFundCode = '';
  let dynamicReserveFunds = normalizeDynamicReserveFundsList([]);
  let formNote = '';
  let saving = false;
  let saveError = '';
  let saveNotice = '';
  let conflictState = null;

  hostEl.innerHTML = '';
  const root = m07El(doc, 'div', 'ops-m07-shell');
  root.setAttribute('data-ops-cashflow-classify-section', 'm07');
  hostEl.appendChild(root);

  function normalizeClassifyItem(raw = {}, idx = 0) {
    const it = raw && typeof raw === 'object' ? raw : {};
    const voucherNo = String(it.voucherNo || it.pcVoucherNo || it.code || '').trim().toUpperCase();
    const txId = String(it.txId || it.bankTxId || it.id || voucherNo || `CF_${idx}`).trim();
    const catId = String(it.category30Id || it.category30 || it.category || it.categoryId || '').trim();
    const catLabel = String(it.category30Label || it.categoryLabel || it.sheetCategoryValue || catId || '').trim();
    const sheetCatVal = String(
      it.expectedSheetCategory !== undefined
        ? it.expectedSheetCategory
        : (it.sheetCategoryValue !== undefined ? it.sheetCategoryValue : (it.sheetCategory ?? catLabel ?? catId ?? ''))
    ).trim();
    return {
      key: txId || voucherNo || `CF_${idx}`,
      txId,
      id: String(it.id || txId),
      voucherNo: voucherNo || txId,
      statusLabel: String(it.statusLabel || 'Đã chi').trim(),
      scopeLabel: normalizeInternalLabelUi(
        it.scopeLabel,
        { hasOrderCode: Boolean(it.orderCode), fallback: it.orderCode ? `Đơn ${it.orderCode}` : 'Chi nội bộ' }
      ),
      content: normalizeInternalLabelUi(
        it.content || it.description || it.reason,
        { hasOrderCode: Boolean(it.orderCode), fallback: '—' }
      ),
      fundAccountGroup: normalizeM07FundValue(it.fundAccountGroup || it.accountGroup || 'COMPANY_BANK'),
      sheetTab: String(it.sheetTab || '').trim(),
      amountVnd: Math.max(0, Math.round(Number(it.amountVnd ?? it.amount ?? it.actualPaidVnd ?? 0) || 0)),
      statementDate: String(it.statementDate || it.txDate || '').trim(),
      category: catId,
      categoryLabel: catLabel,
      reserveFundCode: String(it.reserveFundCode || it.dpCode || '').trim().toUpperCase(),
      expectedSheetCategory: sheetCatVal,
      note: String(it.note || it.classifyNote || '').trim(),
      classified: Boolean(it.isClassified === true || it.classified === true || Boolean(catId) || Boolean(catLabel))
    };
  }

  function getFilteredItems() {
    if (activeTab === 'unclassified') return items.filter((x) => !x.classified);
    if (activeTab === 'classified') return items.filter((x) => x.classified);
    return items;
  }

  function selectItem(it) {
    if (!it) {
      selectedItemKey = '';
      formCategory = '';
      formReserveFundCode = '';
      formNote = '';
      return;
    }
    selectedItemKey = it.key;
    formCategory = it.category || (sheetCategories[0]?.id || '');
    formReserveFundCode = it.reserveFundCode || '';
    formNote = it.note || '';
    saveError = '';
    saveNotice = '';
    conflictState = null;
  }

  async function loadClassifyItems() {
    if (destroyed) return;
    loading = true;
    loadError = '';
    render();
    try {
      const fn = client?.listCashflowClassify || client?.listCashflowClassifyItems;
      const [res, rfLoaded] = await Promise.all([
        typeof fn === 'function'
          ? fn.call(client, { status: 'all' })
          : Promise.resolve({ ok: true, items: [] }),
        fetchDynamicReserveFunds(client, {})
      ]);
      if (destroyed) return;
      if (Array.isArray(res?.reserveFunds) && res.reserveFunds.length > 0) {
        dynamicReserveFunds = normalizeDynamicReserveFundsList(res.reserveFunds);
      } else if (Array.isArray(rfLoaded) && rfLoaded.length > 0) {
        dynamicReserveFunds = normalizeDynamicReserveFundsList(rfLoaded);
      }

      const rawCats = Array.isArray(res?.outCategories) && res.outCategories.length > 0
        ? res.outCategories
        : (Array.isArray(res?.categories)
          ? res.categories
          : (Array.isArray(res?.sheetCategories) ? res.sheetCategories : []));
      if (rawCats.length > 0) {
        sheetCategories = rawCats.map((c) => (
          typeof c === 'string'
            ? { id: c, label: c }
            : { id: String(c.id || c.value || c.label || ''), label: String(c.label || c.name || c.id || '') }
        )).filter((c) => c.id);
      }

      const rawItems = Array.isArray(res?.items)
        ? res.items
        : (Array.isArray(res?.rows) ? res.rows : []);
      items = rawItems.map(normalizeClassifyItem);

      const visible = getFilteredItems();
      const stillExists = visible.find((x) => x.key === selectedItemKey);
      if (stillExists) {
        selectItem(stillExists);
      } else if (visible.length > 0) {
        selectItem(visible[0]);
      } else {
        selectItem(null);
      }
    } catch (err) {
      if (destroyed) return;
      loadError = err?.message || 'Chưa tải được danh sách phân loại chi.';
    } finally {
      loading = false;
      if (!destroyed) render();
    }
  }

  async function submitClassify(item, { resolution = '', overrideCategory = '', forceOverwrite = false } = {}) {
    if (isReadOnlyPilot || saving || !item) return;
    const chosenCat = String(overrideCategory || formCategory || '').trim();
    if (!chosenCat) {
      saveError = 'Vui lòng chọn mục chi trong danh mục.';
      render();
      return;
    }
    const saveFn = client?.saveCashflowClassify || client?.saveCashflowClassifyCategory;
    if (typeof saveFn !== 'function') {
      saveError = 'Chưa kết nối API lưu phân loại chi.';
      render();
      return;
    }
    const catObj = sheetCategories.find((c) => c.id === chosenCat || c.label === chosenCat);
    saving = true;
    saveError = '';
    saveNotice = '';
    render();

    try {
      const payload = {
        id: item.id,
        txId: item.txId,
        voucherNo: item.voucherNo,
        fundAccountGroup: item.fundAccountGroup,
        sheetTab: item.sheetTab,
        category: chosenCat,
        category30: chosenCat,
        categoryLabel: catObj ? catObj.label : chosenCat,
        ...(chosenCat === 'QUY_DU_PHONG' && formReserveFundCode ? { reserveFundCode: formReserveFundCode, dpCode: formReserveFundCode } : {}),
        note: String(formNote || '').trim(),
        expectedSheetCategory: item.expectedSheetCategory,
        ...(resolution ? { resolution, conflictResolution: resolution } : {}),
        ...(forceOverwrite ? { forceOverwrite: true } : {})
      };
      const res = await saveFn.call(client, payload);
      if (destroyed) return;

      if (res && (res.status === 409 || res.error === 'SHEET_CATEGORY_CONFLICT' || res.code === 'SHEET_CATEGORY_CONFLICT')) {
        conflictState = {
          item,
          sheetCategory: String(res.sheetCategory || res.currentSheetCategory || res.sheetValue || '').trim(),
          webCategory: catObj ? catObj.label : chosenCat,
          webCategoryId: chosenCat,
          message: res.message || 'Mục chi trên file Đối soát 2027 đã thay đổi so với lần tải gần nhất.'
        };
        saving = false;
        render();
        return;
      }

      conflictState = null;
      const savedCatId = String(res?.category30Id || chosenCat).trim();
      const savedCatLabel = String(res?.category30Label || (catObj ? catObj.label : chosenCat)).trim();
      item.category = savedCatId;
      item.categoryLabel = savedCatLabel;
      item.expectedSheetCategory = savedCatLabel;
      item.note = String(res?.classifyNote ?? res?.note ?? formNote ?? '').trim();
      item.classified = Boolean(savedCatId || savedCatLabel);

      if (res?.sheetWriteWarning || res?.sheetSyncState === 'pending_writeback' || res?.categorySyncStatus === 'pending_writeback') {
        saveNotice = res.sheetWriteWarning || 'Đã lưu trên Web; đang chờ đồng bộ bù ra file Đối soát 2027.';
        toast(saveNotice, 'warn');
      } else {
        saveNotice = `Đã lưu phân loại chi cho ${item.voucherNo}.`;
        toast(saveNotice, 'success');
      }
      saving = false;
      await loadClassifyItems();
    } catch (err) {
      if (destroyed) return;
      const errCode = String(err?.code || err?.payload?.error || err?.payload?.code || '').trim();
      if (err?.status === 409 || errCode === 'SHEET_CATEGORY_CONFLICT') {
        const p = err?.payload || {};
        conflictState = {
          item,
          sheetCategory: String(p.sheetCategory || p.currentSheetCategory || p.sheetValue || '').trim(),
          webCategory: catObj ? catObj.label : chosenCat,
          webCategoryId: chosenCat,
          message: err?.message || p.message || 'Mục chi trên file Đối soát 2027 đã thay đổi so với lần tải gần nhất.'
        };
        saving = false;
        render();
        return;
      }
      saveError = err?.message || 'Không thể lưu phân loại chi.';
      saving = false;
      render();
    }
  }

  function renderConflictDialog() {
    if (!conflictState) return null;
    const backdrop = m07El(doc, 'div', 'ops-m07-dialog-backdrop');
    backdrop.setAttribute('data-cf-conflict-dialog', 'true');
    const dialog = m07El(doc, 'div', 'ops-m07-dialog');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');

    const head = m07El(doc, 'div', 'ops-m07-card-head');
    head.appendChild(m07El(doc, 'h3', 'ops-m07-card-title', 'Xung đột phân loại với Sheet Đối soát 2027'));
    const closeBtn = m07El(doc, 'button', 'ops-m07-icon-close', '\u00d7');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Đóng');
    closeBtn.addEventListener('click', () => { conflictState = null; render(); });
    head.appendChild(closeBtn);
    dialog.appendChild(head);

    dialog.appendChild(m07El(doc, 'p', 'ops-m07-page-sub', conflictState.message));

    const compare = m07El(doc, 'div', 'ops-m07-conflict-grid');
    const sheetCol = m07El(doc, 'div', 'ops-m07-conflict-box');
    sheetCol.append(
      m07El(doc, 'div', 'ops-m07-summary-lbl', 'Bản hiện có trên Sheet'),
      m07El(doc, 'strong', '', conflictState.sheetCategory || '(Trống)')
    );
    const webCol = m07El(doc, 'div', 'ops-m07-conflict-box is-web');
    webCol.append(
      m07El(doc, 'div', 'ops-m07-summary-lbl', 'Bản bạn chọn trên Web'),
      m07El(doc, 'strong', '', conflictState.webCategory || '(Trống)')
    );
    compare.append(sheetCol, webCol);
    dialog.appendChild(compare);

    const acts = m07El(doc, 'div', 'ops-m07-detail-actions');
    const keepSheetBtn = m07El(doc, 'button', 'ops-m07-btn ops-m07-btn-outline', 'Giữ bản Sheet');
    keepSheetBtn.type = 'button';
    keepSheetBtn.disabled = saving;
    keepSheetBtn.setAttribute('data-action', 'cf-conflict-keep-sheet');
    keepSheetBtn.addEventListener('click', () => {
      const st = conflictState;
      submitClassify(st.item, {
        resolution: 'keep_sheet',
        overrideCategory: st.sheetCategory || st.webCategoryId,
        forceOverwrite: false
      });
    });

    const keepWebBtn = m07El(doc, 'button', 'ops-m07-btn ops-m07-btn-primary', 'Ghi đè bằng bản Web');
    keepWebBtn.type = 'button';
    keepWebBtn.disabled = saving;
    keepWebBtn.setAttribute('data-action', 'cf-conflict-keep-web');
    keepWebBtn.addEventListener('click', () => {
      const st = conflictState;
      submitClassify(st.item, {
        resolution: 'keep_web',
        overrideCategory: st.webCategoryId,
        forceOverwrite: true
      });
    });

    acts.append(keepSheetBtn, keepWebBtn);
    dialog.appendChild(acts);
    backdrop.appendChild(dialog);
    return backdrop;
  }

  function render() {
    if (destroyed) return;
    root.innerHTML = '';

    // Header (IMG_11/12)
    const header = m07El(doc, 'div', 'ops-m07-header');
    if (typeof ctx.onBackToFinanceHub === 'function') {
      const backBtn = m07El(doc, 'button', 'ops-m07-back-link');
      backBtn.type = 'button';
      backBtn.setAttribute('data-action', 'cf-back-finance');
      backBtn.append(createM07IconSvg(doc, 'back'), m07El(doc, 'span', '', 'Tài chính'));
      backBtn.addEventListener('click', () => ctx.onBackToFinanceHub());
      header.appendChild(backBtn);
    }
    header.append(
      m07El(doc, 'h1', 'ops-m07-page-title', 'Phân loại chi'),
      m07El(doc, 'p', 'ops-m07-page-sub', 'Kế toán tổng hợp \u00b7 Khoản chi nội bộ')
    );
    root.appendChild(header);

    // 3 Tabs: Chờ phân loại | Đã phân loại | Tất cả
    const tabBar = m07El(doc, 'div', 'ops-m07-tabs is-3col');
    tabBar.setAttribute('role', 'tablist');
    tabBar.setAttribute('data-cf-tabs', 'true');
    for (const t of M07_CASHFLOW_CLASSIFY_TABS) {
      const tb = m07El(doc, 'button', `ops-m07-tab-btn${activeTab === t.id ? ' is-active' : ''}`, t.label);
      tb.type = 'button';
      tb.setAttribute('role', 'tab');
      tb.setAttribute('aria-selected', activeTab === t.id ? 'true' : 'false');
      tb.setAttribute('data-cf-tab', t.id);
      tb.addEventListener('click', () => {
        activeTab = t.id;
        const visible = getFilteredItems();
        if (visible.length > 0 && !visible.some((x) => x.key === selectedItemKey)) {
          selectItem(visible[0]);
        } else if (!visible.length) {
          selectItem(null);
        }
        render();
      });
      tabBar.appendChild(tb);
    }
    root.appendChild(tabBar);

    if (loadError) {
      root.appendChild(m07El(doc, 'div', 'ops-m07-alert is-danger', loadError));
    }

    const visibleItems = getFilteredItems();
    const body = m07El(doc, 'div', 'ops-m07-body');

    if (loading && !items.length) {
      body.appendChild(m07El(doc, 'div', 'ops-m07-card ops-m07-empty', 'Đang tải danh sách khoản chi cần phân loại...'));
    } else if (!visibleItems.length) {
      body.appendChild(m07El(
        doc,
        'div',
        'ops-m07-card ops-m07-empty',
        activeTab === 'unclassified'
          ? 'Không còn khoản chi nào chờ phân loại.'
          : 'Chưa có khoản chi phù hợp trong mục này.'
      ));
    } else {
      const activeItem = visibleItems.find((x) => x.key === selectedItemKey) || visibleItems[0];
      if (activeItem && selectedItemKey !== activeItem.key) {
        selectItem(activeItem);
      }

      const split = m07El(doc, 'div', 'ops-m07-split-mau5');

      // Left column: Item selector (if > 1) + Active Card (IMG_11/12)
      const leftCol = m07El(doc, 'div', 'ops-m07-col-stack');
      if (visibleItems.length > 1) {
        const listCard = m07El(doc, 'section', 'ops-m07-card ops-m07-card-compact');
        listCard.setAttribute('data-cf-item-list', 'true');
        for (const it of visibleItems) {
          const isSel = it.key === activeItem.key;
          const rowBtn = m07El(doc, 'button', `ops-m07-queue-row${isSel ? ' is-selected' : ''}`);
          rowBtn.type = 'button';
          rowBtn.setAttribute('data-cf-select-key', it.key);
          rowBtn.addEventListener('click', () => {
            selectItem(it);
            render();
          });
          const mCol = m07El(doc, 'span', 'ops-m07-queue-main');
          mCol.append(
            m07El(doc, 'span', 'ops-m07-queue-title', `${it.voucherNo} \u00b7 ${it.content}`),
            m07El(doc, 'span', 'ops-m07-queue-sub', `${formatM07FundLabel(it.fundAccountGroup)}${it.statementDate ? ` \u00b7 ${formatDateVi(it.statementDate)}` : ''}`)
          );
          const rCol = m07El(doc, 'span', 'ops-m07-queue-right');
          rCol.appendChild(m07El(doc, 'strong', 'ops-m07-queue-amt', formatVnd(it.amountVnd)));
          rowBtn.append(mCol, rCol);
          listCard.appendChild(rowBtn);
        }
        leftCol.appendChild(listCard);
      }

      // Active Voucher Card (IMG_11/12: PC0002 + Đã chi + Chi ngoài đơn hàng + Nội dung / Nguồn chi / Số tiền thực chi / Ngày sao kê)
      const detailCard = m07El(doc, 'section', 'ops-m07-card');
      detailCard.setAttribute('data-cf-active-card', activeItem.voucherNo);
      const dHead = m07El(doc, 'div', 'ops-m07-card-head');
      dHead.append(
        m07El(doc, 'h2', 'ops-m07-detail-code', activeItem.voucherNo),
        m07El(doc, 'span', 'ops-m07-badge is-mint', activeItem.statusLabel || 'Đã chi')
      );
      detailCard.appendChild(dHead);
      detailCard.appendChild(m07El(doc, 'div', 'ops-m07-detail-supplier', activeItem.scopeLabel));

      const kv = m07El(doc, 'dl', 'ops-m07-kv');
      [
        ['Nội dung', activeItem.content, 'content'],
        ['Nguồn chi', formatM07FundLabel(activeItem.fundAccountGroup), 'fundAccountGroup'],
        ['Số tiền thực chi', formatVnd(activeItem.amountVnd), 'amountVnd'],
        ['Ngày sao kê', formatDateVi(activeItem.statementDate), 'statementDate']
      ].forEach(([lbl, val, k]) => {
        const r = m07El(doc, 'div', 'ops-m07-kv-row');
        r.append(
          m07El(doc, 'dt', 'ops-m07-kv-lbl', lbl),
          m07El(doc, 'dd', `ops-m07-kv-val${k === 'amountVnd' ? ' is-highlight-amount' : ''}`, val)
        );
        kv.appendChild(r);
      });
      detailCard.appendChild(kv);
      leftCol.appendChild(detailCard);

      // Right column: Card "Mục thu/chi" (IMG_11/12)
      const formCard = m07El(doc, 'section', 'ops-m07-card');
      formCard.setAttribute('data-cf-classify-form', 'true');
      formCard.appendChild(m07El(doc, 'h2', 'ops-m07-card-title', 'Mục thu/chi'));

      const form = m07El(doc, 'div', 'ops-m07-form');
      const fCat = m07El(doc, 'label', 'ops-m07-field');
      fCat.appendChild(m07El(doc, 'span', 'ops-m07-label', 'Chọn mục chi'));
      const catSel = doc.createElement('select');
      catSel.className = 'ops-m07-select';
      catSel.setAttribute('data-cf-field', 'category');
      const blank = doc.createElement('option');
      blank.value = '';
      blank.textContent = '-- Chọn mục chi theo danh mục Sheet --';
      catSel.appendChild(blank);
      for (const c of sheetCategories) {
        const o = doc.createElement('option');
        o.value = c.id;
        o.textContent = c.label;
        if (formCategory === c.id || formCategory === c.label) o.selected = true;
        catSel.appendChild(o);
      }
      catSel.addEventListener('change', () => {
        formCategory = catSel.value;
        if (formCategory !== 'QUY_DU_PHONG') formReserveFundCode = '';
        render();
      });
      fCat.appendChild(catSel);

      const fRf = m07El(doc, 'label', 'ops-m07-field');
      fRf.setAttribute('data-cf-reserve-fund-wrap', 'true');
      fRf.hidden = formCategory !== 'QUY_DU_PHONG';
      fRf.appendChild(m07El(doc, 'span', 'ops-m07-label', 'Chọn quỹ dự phòng (nạp động)'));
      const rfSelCf = doc.createElement('select');
      rfSelCf.className = 'ops-m07-select';
      rfSelCf.setAttribute('data-cf-field', 'reserveFundCode');
      const rfBlank = doc.createElement('option');
      rfBlank.value = '';
      rfBlank.textContent = '-- Chọn Quỹ dự phòng --';
      rfSelCf.appendChild(rfBlank);
      for (const rf of dynamicReserveFunds) {
        const o = doc.createElement('option');
        o.value = rf.code;
        o.textContent = rf.label;
        if (formReserveFundCode === rf.code) o.selected = true;
        rfSelCf.appendChild(o);
      }
      rfSelCf.addEventListener('change', () => { formReserveFundCode = rfSelCf.value; });
      fRf.appendChild(rfSelCf);

      const fNote = m07El(doc, 'label', 'ops-m07-field');
      fNote.appendChild(m07El(doc, 'span', 'ops-m07-label', 'Ghi chú (nếu cần)'));
      const noteInp = doc.createElement('input');
      noteInp.type = 'text';
      noteInp.className = 'ops-m07-input';
      noteInp.placeholder = 'VD: Thiết kế banner tháng 1';
      noteInp.value = formNote;
      noteInp.setAttribute('data-cf-field', 'note');
      noteInp.addEventListener('input', () => { formNote = noteInp.value; });
      fNote.appendChild(noteInp);

      form.append(fCat, fRf, fNote);

      if (saveError) {
        form.appendChild(m07El(doc, 'div', 'ops-m07-alert is-danger', saveError));
      }
      if (saveNotice) {
        form.appendChild(m07El(doc, 'div', 'ops-m07-mint-box', saveNotice));
      }

      const saveBtn = m07El(
        doc,
        'button',
        'ops-m07-btn ops-m07-btn-primary ops-m07-btn-full',
        saving ? 'Đang lưu phân loại...' : 'Lưu phân loại'
      );
      saveBtn.type = 'button';
      saveBtn.disabled = isReadOnlyPilot || saving;
      saveBtn.setAttribute('data-action', 'cf-save-classify');
      saveBtn.addEventListener('click', () => submitClassify(activeItem));
      form.appendChild(saveBtn);

      formCard.appendChild(form);
      split.append(leftCol, formCard);
      body.appendChild(split);
    }

    root.appendChild(body);

    const conflictDlg = renderConflictDialog();
    if (conflictDlg) {
      root.appendChild(conflictDlg);
    }
  }

  render();
  await loadClassifyItems();

  return () => {
    destroyed = true;
    hostEl.innerHTML = '';
  };
}

/* ============================================================================
 * v6.11.65 Shared Modals (D05/D06 Founder Approval Modal, E02/E03 PC Detail Modal,
 * & Hạng mục 8 Create Disbursement Modal) — z-index 10020, 0 page navigation
 * ============================================================================ */

function formatVndComma(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}${digits}đ`;
}

function formatDateTimeShortVi(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const isoDt = /^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})/.exec(s);
  if (isoDt) return `${isoDt[3]}/${isoDt[2]}/${isoDt[1]} ${isoDt[4]}:${isoDt[5]}`;
  const isoD = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (isoD) return `${isoD[3]}/${isoD[2]}/${isoD[1]}`;
  return s;
}

/**
 * Shared D05 (Desktop centered) / D06 (Mobile sheet) Founder Disbursement Approval Modal.
 * Opens directly on the current screen (0 page navigation!).
 * After approve or return, invokes `opts.onResolved` and `ctx.onRefreshNotifications`.
 */
export function openDisbursementApprovalModal(ctx = {}, proposalOrId = null, opts = {}) {
  const doc = ctx.doc || opts.doc || globalThis.document;
  const actor = ctx.actor || {};
  const client = ctx.client || ctx.opsClient || null;
  const toast = typeof ctx.onToast === 'function' ? ctx.onToast : (typeof opts.onToast === 'function' ? opts.onToast : () => {});
  const hostEl = opts.hostEl || doc.getElementById('tt-ops-root') || doc.body;
  ensureModalStyles(doc);

  const prev = doc.querySelector('[data-disbursement-approval-modal="true"]');
  if (prev && prev.parentNode) prev.parentNode.removeChild(prev);

  const isObj = proposalOrId && typeof proposalOrId === 'object';
  const initialId = isObj
    ? String(proposalOrId.proposalNo || proposalOrId.dncNo || proposalOrId.proposalId || proposalOrId.id || '').trim().toUpperCase()
    : String(proposalOrId || '').trim().toUpperCase();

  let item = isObj ? normalizeProposalRecord(proposalOrId) : null;
  let closed = false;
  let busy = false;
  let loading = Boolean(!item || (!item.amountVnd && !item.content && initialId));
  let errorMsg = '';
  let showAttachments = false;
  let returnNote = '';

  const isReadOnly = isM07ReadOnlyPilotUi(actor);
  const canApprove = canActorApproveDisbursementUi(actor) && !isReadOnly;

  const backdrop = m07El(doc, 'div', 'ops-v65-modal-backdrop');
  backdrop.setAttribute('data-disbursement-approval-modal', 'true');
  backdrop.setAttribute('data-dnc-modal-id', initialId);

  const sheet = m07El(doc, 'div', 'ops-v65-modal-sheet');
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-modal', 'true');
  sheet.setAttribute('aria-label', `Duyệt đề nghị chi ${initialId}`);
  backdrop.appendChild(sheet);
  hostEl.appendChild(backdrop);

  function close() {
    if (closed) return;
    closed = true;
    doc.removeEventListener('keydown', onKey);
    if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
    if (typeof opts.onClose === 'function') {
      try { opts.onClose(); } catch (_) {}
    }
  }
  function onKey(ev) {
    if (ev.key === 'Escape' && !busy) close();
  }
  doc.addEventListener('keydown', onKey);
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop && !busy) close();
  });

  function renderModal() {
    if (closed) return;
    sheet.innerHTML = '';
    sheet.appendChild(m07El(doc, 'div', 'ops-v65-sheet-handle'));

    if (loading && !item) {
      const top = m07El(doc, 'div', 'ops-v65-modal-top');
      top.appendChild(m07El(doc, 'h3', 'ops-v65-modal-title', `${initialId || 'Đề nghị chi'} \u00b7 Đề nghị chi`));
      const xBtn = m07El(doc, 'button', 'ops-v65-close-btn', '\u00d7');
      xBtn.type = 'button';
      xBtn.addEventListener('click', close);
      top.appendChild(xBtn);
      sheet.append(top, m07El(doc, 'div', 'ops-m07-empty', 'Đang tải chi tiết đề nghị chi...'));
      return;
    }

    if (!item) {
      const top = m07El(doc, 'div', 'ops-v65-modal-top');
      top.appendChild(m07El(doc, 'h3', 'ops-v65-modal-title', 'Không tìm thấy đề nghị chi'));
      const xBtn = m07El(doc, 'button', 'ops-v65-close-btn', '\u00d7');
      xBtn.type = 'button';
      xBtn.addEventListener('click', close);
      top.appendChild(xBtn);
      sheet.append(top, m07El(doc, 'div', 'ops-ov-note is-error', errorMsg || `Không tìm thấy đề nghị ${initialId}.`));
      return;
    }

    const dncNo = item.dncNo || initialId;
    const top = m07El(doc, 'div', 'ops-v65-modal-top');
    const titleWrap = m07El(doc, 'div', 'ops-v65-modal-title-wrap');
    titleWrap.appendChild(m07El(doc, 'h3', 'ops-v65-modal-title', `${dncNo} \u00b7 Đề nghị chi`));
    const createdMeta = [item.createdByName || 'Phương Linh', formatDateTimeShortVi(item.createdAt)].filter(Boolean).join(' \u00b7 ');
    titleWrap.appendChild(m07El(doc, 'p', 'ops-v65-modal-sub', createdMeta));
    const xBtn = m07El(doc, 'button', 'ops-v65-close-btn', '\u00d7');
    xBtn.type = 'button';
    xBtn.setAttribute('aria-label', 'Đóng');
    xBtn.addEventListener('click', close);
    top.append(titleWrap, xBtn);
    sheet.appendChild(top);

    const hero = m07El(doc, 'div', 'ops-v65-amount-hero');
    hero.append(
      m07El(doc, 'div', 'ops-v65-amount-hero-lbl', 'Số tiền đề nghị'),
      m07El(doc, 'div', 'ops-v65-amount-hero-val', formatVndComma(item.amountVnd))
    );
    sheet.appendChild(hero);

    if (item.insufficientCustomerReceipt) {
      const warn = m07El(doc, 'div', 'ops-ov-note is-error');
      warn.setAttribute('data-approval-insufficient-warn', 'true');
      warn.textContent = `Cảnh báo: Đơn ${item.orderCode} chưa thu đủ tiền khách (Đã thu ${formatVndComma(item.customerPaidVnd)} · Còn thiếu ${formatVndComma(item.customerShortfallVnd)}).`;
      sheet.appendChild(warn);
    }

    const kv = m07El(doc, 'dl', 'ops-v65-kv-list');
    const rows = [
      ['Loại chi', item.kind === 'order' ? 'Chi đơn hàng' : 'Chi nội bộ'],
      ...(item.orderCode ? [['Mã đơn', item.orderCode]] : []),
      ['Người nhận', item.supplierName || '—'],
      ['Nguồn chi', formatM07FundLabel(item.fundAccountGroup)],
      ['Hạn thanh toán', item.dueAt ? formatDateVi(item.dueAt.slice(0, 10)) : 'Chưa đặt hạn'],
      ['Nội dung chi', item.content || '—']
    ];
    for (const [l, v] of rows) {
      const r = m07El(doc, 'div', 'ops-v65-kv-row');
      r.append(m07El(doc, 'dt', 'ops-v65-kv-lbl', l), m07El(doc, 'dd', 'ops-v65-kv-val', v));
      kv.appendChild(r);
    }
    sheet.appendChild(kv);

    const attRow = m07El(doc, 'div', 'ops-v65-attach-row');
    attRow.appendChild(m07El(doc, 'span', '', 'Chứng từ đính kèm'));
    if (item.attachments && item.attachments.length > 0) {
      const viewBtn = m07El(doc, 'button', 'ops-v65-attach-link', showAttachments ? 'Ẩn chứng từ' : `Xem (${item.attachments.length}) \u203a`);
      viewBtn.type = 'button';
      viewBtn.setAttribute('data-action', 'modal-dnc-view-attachments');
      viewBtn.addEventListener('click', () => {
        showAttachments = !showAttachments;
        renderModal();
      });
      attRow.appendChild(viewBtn);
    } else {
      attRow.appendChild(m07El(doc, 'span', 'ops-v65-modal-sub', 'Không có'));
    }
    sheet.appendChild(attRow);

    if (showAttachments && item.attachments.length > 0) {
      const attList = m07El(doc, 'div', 'ops-ov-note is-info');
      attList.setAttribute('data-approval-attachments-preview', 'true');
      for (const att of item.attachments) {
        const line = m07El(doc, 'div', '');
        if (att.url) {
          const a = doc.createElement('a');
          a.href = att.url;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          a.textContent = att.fileName || att.url;
          line.appendChild(a);
        } else {
          line.textContent = att.fileName || 'Chứng từ đính kèm';
        }
        attList.appendChild(line);
      }
      sheet.appendChild(attList);
    }

    const retInp = doc.createElement('input');
    retInp.type = 'text';
    retInp.className = 'ops-v65-return-input';
    retInp.placeholder = 'Ghi chú nếu trả lại';
    retInp.value = returnNote;
    retInp.disabled = busy || !canApprove;
    retInp.setAttribute('data-approval-field', 'returnReason');
    retInp.addEventListener('input', () => { returnNote = retInp.value; });
    sheet.appendChild(retInp);

    if (errorMsg) {
      const errEl = m07El(doc, 'div', 'ops-ov-note is-error', errorMsg);
      errEl.setAttribute('data-approval-modal-error', 'true');
      sheet.appendChild(errEl);
    }

    const isPending = item.status === 'pending_approval';
    const actRow = m07El(doc, 'div', 'ops-v65-modal-actions');
    const returnBtn = m07El(doc, 'button', 'ops-v65-btn', busy ? 'Đang xử lý...' : 'Trả lại');
    returnBtn.type = 'button';
    returnBtn.disabled = busy || !canApprove || !isPending;
    returnBtn.setAttribute('data-action', 'modal-dnc-return');
    returnBtn.addEventListener('click', async () => {
      const reason = String(retInp.value || returnNote || '').trim();
      if (!reason) {
        errorMsg = 'Vui lòng nhập ghi chú lý do khi trả lại đề nghị chi.';
        renderModal();
        return;
      }
      if (!client || typeof client.returnDisbursementProposal !== 'function') {
        errorMsg = 'Chưa kết nối API Trả lại đề nghị chi.';
        renderModal();
        return;
      }
      busy = true;
      errorMsg = '';
      renderModal();
      try {
        const res = await client.returnDisbursementProposal({
          proposalNo: dncNo,
          dncNo,
          proposalId: item.id || dncNo,
          returnReason: reason
        });
        toast(`Đã trả lại đề nghị ${dncNo}.`, 'success');
        close();
        if (typeof opts.onResolved === 'function') {
          await opts.onResolved({ action: 'returned', proposalNo: dncNo, response: res });
        }
        if (typeof ctx.onRefreshNotifications === 'function') {
          ctx.onRefreshNotifications();
        }
      } catch (err) {
        busy = false;
        errorMsg = err?.message || 'Không thể trả lại đề nghị chi.';
        renderModal();
      }
    });

    const approveBtn = m07El(doc, 'button', 'ops-v65-btn is-primary', busy ? 'Đang duyệt...' : 'Duyệt chi');
    approveBtn.type = 'button';
    approveBtn.disabled = busy || !canApprove || !isPending;
    approveBtn.setAttribute('data-action', 'modal-dnc-approve');
    approveBtn.addEventListener('click', async () => {
      if (!client || typeof client.approveDisbursementProposal !== 'function') {
        errorMsg = 'Chưa kết nối API Duyệt đề nghị chi.';
        renderModal();
        return;
      }
      busy = true;
      errorMsg = '';
      renderModal();
      try {
        const res = await client.approveDisbursementProposal({
          proposalNo: dncNo,
          dncNo,
          proposalId: item.id || dncNo,
          approvalNote: String(retInp.value || returnNote || '').trim()
        });
        const pcNo = String(res?.voucherNo || res?.pcVoucherNo || res?.linkedPcVoucherNo || res?.proposal?.linkedPcVoucherNo || '').trim().toUpperCase();
        toast(`Đã duyệt ${dncNo}${pcNo ? ` \u00b7 Cấp mã ${pcNo}` : ''}. Chuyển sang Chờ chuyển.`, 'success');
        close();
        if (typeof opts.onResolved === 'function') {
          await opts.onResolved({ action: 'approved', proposalNo: dncNo, voucherNo: pcNo, response: res });
        }
        if (typeof ctx.onRefreshNotifications === 'function') {
          ctx.onRefreshNotifications();
        }
      } catch (err) {
        busy = false;
        errorMsg = err?.message || 'Không thể duyệt đề nghị chi.';
        renderModal();
      }
    });

    actRow.append(returnBtn, approveBtn);
    sheet.appendChild(actRow);
    sheet.appendChild(m07El(
      doc,
      'p',
      'ops-v65-footer-caption',
      isPending ? 'Duyệt xong: cấp mã PC, chuyển sang Chờ chuyển' : `Trạng thái hiện tại: ${proposalStatusLabel(item.status)}`
    ));
  }

  renderModal();

  if (loading && initialId && client && typeof client.listDisbursementProposals === 'function') {
    client.listDisbursementProposals({ status: 'all' }).then((res) => {
      if (closed) return;
      const list = Array.isArray(res?.proposals) ? res.proposals : (Array.isArray(res?.items) ? res.items : []);
      const found = list.find((p) => {
        const pNo = String(p?.proposalNo || p?.dncNo || p?.id || '').trim().toUpperCase();
        return pNo === initialId;
      });
      if (found) {
        item = normalizeProposalRecord(found);
      } else if (!item) {
        errorMsg = `Không tìm thấy đề nghị chi ${initialId}.`;
      }
      loading = false;
      renderModal();
    }).catch((err) => {
      if (closed) return;
      loading = false;
      errorMsg = err?.message || 'Không thể tải chi tiết đề nghị chi.';
      renderModal();
    });
  }

  return { close, backdrop, sheet };
}

/**
 * Shared E02 (Desktop centered) / E03 (Mobile sheet) Payment Voucher PC Detail Modal.
 * Includes Copy PC, Copy Transfer Content, View Order (if linked), and tracking-only
 * checkbox "Đã gửi ủy nhiệm chi" calling `togglePcUncSent` (NEVER marks Paid!).
 */
export function openPaymentVoucherDetailModal(ctx = {}, voucherOrProposalOrNo = null, opts = {}) {
  const doc = ctx.doc || opts.doc || globalThis.document;
  const actor = ctx.actor || {};
  const client = ctx.client || ctx.opsClient || null;
  const toast = typeof ctx.onToast === 'function' ? ctx.onToast : (typeof opts.onToast === 'function' ? opts.onToast : () => {});
  const hostEl = opts.hostEl || doc.getElementById('tt-ops-root') || doc.body;
  ensureModalStyles(doc);

  const prev = doc.querySelector('[data-pc-detail-modal="true"]');
  if (prev && prev.parentNode) prev.parentNode.removeChild(prev);

  const isObj = voucherOrProposalOrNo && typeof voucherOrProposalOrNo === 'object';
  const targetPcNo = isObj
    ? String(voucherOrProposalOrNo.linkedPcVoucherNo || voucherOrProposalOrNo.pcVoucherNo || voucherOrProposalOrNo.voucherNo || voucherOrProposalOrNo.voucherId || '').trim().toUpperCase()
    : (/^PC/i.test(String(voucherOrProposalOrNo || '').trim()) ? String(voucherOrProposalOrNo).trim().toUpperCase() : '');
  const targetDncNo = isObj
    ? String(voucherOrProposalOrNo.proposalNo || voucherOrProposalOrNo.dncNo || voucherOrProposalOrNo.proposalId || '').trim().toUpperCase()
    : (/^DNC/i.test(String(voucherOrProposalOrNo || '').trim()) ? String(voucherOrProposalOrNo).trim().toUpperCase() : '');

  const rawSupplierName = isObj
    ? String(voucherOrProposalOrNo.supplierName || voucherOrProposalOrNo.supplierShortName || voucherOrProposalOrNo.beneficiaryName || voucherOrProposalOrNo.recipientName || '').trim()
    : '';
  const rawContent = isObj
    ? String(voucherOrProposalOrNo.content || voucherOrProposalOrNo.reason || voucherOrProposalOrNo.description || '').trim()
    : '';
  const hasRawUncSent = isObj && typeof voucherOrProposalOrNo.uncSent === 'boolean';

  let record = isObj ? normalizeProposalRecord({
    ...voucherOrProposalOrNo,
    linkedPcVoucherNo: targetPcNo || voucherOrProposalOrNo.linkedPcVoucherNo || voucherOrProposalOrNo.voucherNo || '',
    proposalNo: targetDncNo || voucherOrProposalOrNo.proposalNo || voucherOrProposalOrNo.dncNo || ''
  }) : null;
  let closed = false;
  let loading = Boolean(
    !record
    || (
      (targetPcNo || targetDncNo)
      && (!rawSupplierName || !rawContent || !hasRawUncSent || !record.supplierName || !record.content || typeof record.uncSent !== 'boolean')
    )
  );
  let togglingUnc = false;
  let uncError = '';
  let copiedWhich = '';

  const isReadOnly = isM07ReadOnlyPilotUi(actor);

  const backdrop = m07El(doc, 'div', 'ops-v65-modal-backdrop');
  backdrop.setAttribute('data-pc-detail-modal', 'true');
  backdrop.setAttribute('data-pc-modal-code', targetPcNo || targetDncNo);

  const sheet = m07El(doc, 'div', 'ops-v65-modal-sheet');
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-modal', 'true');
  sheet.setAttribute('aria-label', `Phiếu chi ${targetPcNo || targetDncNo}`);
  backdrop.appendChild(sheet);
  hostEl.appendChild(backdrop);

  function close() {
    if (closed) return;
    closed = true;
    doc.removeEventListener('keydown', onKey);
    if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
    if (typeof opts.onClose === 'function') {
      try { opts.onClose(); } catch (_) {}
    }
  }
  function onKey(ev) {
    if (ev.key === 'Escape') close();
  }
  doc.addEventListener('keydown', onKey);
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) close();
  });

  function renderModal() {
    if (closed) return;
    sheet.innerHTML = '';
    sheet.appendChild(m07El(doc, 'div', 'ops-v65-sheet-handle'));

    if (loading && !record) {
      const top = m07El(doc, 'div', 'ops-v65-modal-top');
      top.appendChild(m07El(doc, 'h3', 'ops-v65-modal-title', `Phiếu chi ${targetPcNo || targetDncNo}`));
      const xBtn = m07El(doc, 'button', 'ops-v65-close-btn', '\u00d7');
      xBtn.type = 'button';
      xBtn.addEventListener('click', close);
      top.appendChild(xBtn);
      sheet.append(top, m07El(doc, 'div', 'ops-m07-empty', 'Đang tải thông tin phiếu chi...'));
      return;
    }

    if (!record) {
      const top = m07El(doc, 'div', 'ops-v65-modal-top');
      top.appendChild(m07El(doc, 'h3', 'ops-v65-modal-title', 'Không tìm thấy phiếu chi'));
      const xBtn = m07El(doc, 'button', 'ops-v65-close-btn', '\u00d7');
      xBtn.type = 'button';
      xBtn.addEventListener('click', close);
      top.appendChild(xBtn);
      sheet.append(top, m07El(doc, 'div', 'ops-ov-note is-error', `Không tìm thấy phiếu chi ${targetPcNo || targetDncNo}.`));
      return;
    }

    const pcNo = record.linkedPcVoucherNo || targetPcNo || record.dncNo;
    const dncNo = record.dncNo && record.dncNo !== 'DNC' ? record.dncNo : targetDncNo;
    const transferCopyText = record.transferCopyText || formatM07TransferCopyText(pcNo, record.orderCode);
    const statusBadgeClass = record.status === 'paid' ? 'is-mint' : 'is-amber';
    const statusBadgeText = proposalStatusLabel(record.status);

    const topBar = m07El(doc, 'div', 'ops-v65-modal-top');
    topBar.appendChild(m07El(doc, 'span', 'ops-v65-kicker-pill', 'Thông báo duyệt chi'));
    const xBtn = m07El(doc, 'button', 'ops-v65-close-btn', '\u00d7');
    xBtn.type = 'button';
    xBtn.setAttribute('aria-label', 'Đóng');
    xBtn.addEventListener('click', close);
    topBar.appendChild(xBtn);
    sheet.appendChild(topBar);

    const headRow = m07El(doc, 'div', 'ops-v65-modal-top');
    const titleWrap = m07El(doc, 'div', 'ops-v65-modal-title-wrap');
    const titleLine = m07El(doc, 'div', 'ops-v65-modal-title-row');
    titleLine.appendChild(m07El(doc, 'h3', 'ops-v65-modal-title', `Phiếu chi ${pcNo}`));
    const copyIconBtn = m07El(doc, 'button', 'ops-v65-copy-icon-btn');
    copyIconBtn.type = 'button';
    copyIconBtn.setAttribute('aria-label', `Sao chép mã ${pcNo}`);
    copyIconBtn.setAttribute('data-action', 'modal-pc-copy-code-icon');
    copyIconBtn.appendChild(createM07IconSvg(doc, copiedWhich === 'pc' ? 'check' : 'copy'));
    copyIconBtn.addEventListener('click', async () => {
      await copyTextSafe(pcNo, doc);
      copiedWhich = 'pc';
      toast(`Đã sao chép mã ${pcNo}`, 'success');
      renderModal();
    });
    titleLine.appendChild(copyIconBtn);
    titleWrap.appendChild(titleLine);
    const subParts = [];
    if (dncNo) subParts.push(`Đề nghị ${dncNo}`);
    subParts.push(`${record.approvedByName || 'Founder'} đã duyệt`);
    titleWrap.appendChild(m07El(doc, 'p', 'ops-v65-modal-sub', subParts.join(' \u00b7 ')));

    const stPill = m07El(doc, 'span', `ops-v65-status-pill ${statusBadgeClass}`, statusBadgeText);
    stPill.setAttribute('data-pc-modal-status', record.status);
    headRow.append(titleWrap, stPill);
    sheet.appendChild(headRow);

    const hero = m07El(doc, 'div', 'ops-v65-amount-hero');
    hero.append(
      m07El(doc, 'div', 'ops-v65-amount-hero-lbl', 'Số tiền được duyệt'),
      m07El(doc, 'div', 'ops-v65-amount-hero-val', formatVndComma(record.amountVnd))
    );
    sheet.appendChild(hero);

    const metaGrid = m07El(doc, 'div', 'ops-v65-grid2-meta');
    const cells = [
      ['Người nhận / Đích chi', record.supplierName || record.beneficiaryName || record.recipientName || '—', false],
      ['Nguồn chi', formatM07FundLabel(record.fundAccountGroup), false],
      ['Hạn thanh toán', record.dueAt ? formatDateVi(record.dueAt.slice(0, 10)) : 'Chưa đặt hạn', true],
      ['Nội dung chi', record.content || '—', false]
    ];
    for (const [lbl, val, isDue] of cells) {
      const cell = m07El(doc, 'div', 'ops-v65-meta-cell');
      cell.append(
        m07El(doc, 'span', 'ops-v65-meta-lbl', lbl),
        m07El(doc, 'strong', `ops-v65-meta-val${isDue ? ' is-due' : ''}`, val)
      );
      metaGrid.appendChild(cell);
    }
    sheet.appendChild(metaGrid);

    const transferBox = m07El(doc, 'div', 'ops-v65-transfer-box');
    const tfLeft = m07El(doc, 'div', 'ops-v65-transfer-text-wrap');
    tfLeft.append(
      m07El(doc, 'span', 'ops-v65-meta-lbl', 'Nội dung chuyển khoản'),
      m07El(doc, 'strong', 'ops-v65-transfer-code', transferCopyText)
    );
    const tfBtns = m07El(doc, 'div', 'ops-v65-transfer-btns');
    const copyTransferBtn = m07El(
      doc,
      'button',
      'ops-v65-btn is-sm',
      copiedWhich === 'transfer' ? 'Đã sao chép nội dung' : 'Sao chép nội dung chuyển khoản'
    );
    copyTransferBtn.type = 'button';
    copyTransferBtn.setAttribute('data-action', 'modal-pc-copy-transfer');
    copyTransferBtn.setAttribute('data-copy-text', transferCopyText);
    copyTransferBtn.addEventListener('click', async () => {
      await copyTextSafe(transferCopyText, doc);
      copiedWhich = 'transfer';
      toast(`Đã sao chép: ${transferCopyText}`, 'success');
      renderModal();
    });

    const copyPcBtn = m07El(
      doc,
      'button',
      'ops-v65-btn is-sm',
      copiedWhich === 'pc' ? 'Đã sao chép mã PC' : 'Sao chép mã PC'
    );
    copyPcBtn.type = 'button';
    copyPcBtn.setAttribute('data-action', 'modal-pc-copy-code');
    copyPcBtn.setAttribute('data-copy-text', pcNo);
    copyPcBtn.addEventListener('click', async () => {
      await copyTextSafe(pcNo, doc);
      copiedWhich = 'pc';
      toast(`Đã sao chép mã ${pcNo}`, 'success');
      renderModal();
    });
    tfBtns.append(copyTransferBtn, copyPcBtn);
    transferBox.append(tfLeft, tfBtns);
    sheet.appendChild(transferBox);

    if (record.orderCode) {
      const ordRow = m07El(doc, 'div', 'ops-v65-order-link-row');
      ordRow.appendChild(m07El(doc, 'span', '', `Mã đơn: ${record.orderCode}`));
      const viewOrdBtn = m07El(doc, 'button', 'ops-v65-btn is-sm', 'Xem đơn');
      viewOrdBtn.type = 'button';
      viewOrdBtn.setAttribute('data-action', 'modal-pc-view-order');
      viewOrdBtn.addEventListener('click', () => {
        close();
        if (typeof ctx.onNavigate === 'function') {
          ctx.onNavigate('order-detail', { orderCode: record.orderCode });
        }
      });
      ordRow.appendChild(viewOrdBtn);
      sheet.appendChild(ordRow);
    }

    // Tracking-only checkbox "Đã gửi ủy nhiệm chi" (NEVER marks Paid!)
    const uncWrap = m07El(doc, 'label', 'ops-v65-unc-card');
    uncWrap.setAttribute('data-pc-unc-checkbox-wrap', 'true');
    const uncChk = doc.createElement('input');
    uncChk.type = 'checkbox';
    uncChk.checked = Boolean(record.uncSent === true);
    uncChk.disabled = isReadOnly || togglingUnc || record.status === 'paid';
    uncChk.setAttribute('data-action', 'modal-pc-toggle-unc');
    uncChk.setAttribute('data-pc-voucher-no', pcNo);
    uncChk.addEventListener('change', async () => {
      const desired = Boolean(uncChk.checked);
      if (!client || typeof client.togglePcUncSent !== 'function') {
        uncChk.checked = !desired;
        uncError = 'Chưa kết nối API lưu trạng thái Đã gửi ủy nhiệm chi.';
        renderModal();
        return;
      }
      togglingUnc = true;
      uncError = '';
      renderModal();
      try {
        const res = await client.togglePcUncSent({
          voucherNo: pcNo,
          proposalNo: dncNo,
          uncSent: desired
        });
        record.uncSent = Boolean(res?.uncSent ?? desired);
        record.uncSentAt = String(res?.uncSentAt || '');
        record.uncSentBy = String(res?.uncSentBy || '');
        togglingUnc = false;
        toast(
          record.uncSent
            ? `Đã đánh dấu theo dõi Đã gửi ủy nhiệm chi cho ${pcNo} (vẫn Chờ chuyển cho tới khi sao kê khớp).`
            : `Đã bỏ đánh dấu Đã gửi ủy nhiệm chi cho ${pcNo}.`,
          'success'
        );
        renderModal();
        if (typeof opts.onUpdated === 'function') {
          await opts.onUpdated({ voucherNo: pcNo, proposalNo: dncNo, uncSent: record.uncSent, response: res });
        }
      } catch (err) {
        togglingUnc = false;
        uncError = err?.message || 'Không thể cập nhật trạng thái theo dõi UNC.';
        renderModal();
      }
    });
    uncWrap.append(uncChk, m07El(doc, 'span', 'ops-v65-unc-label', 'Đã gửi ủy nhiệm chi'));
    sheet.appendChild(uncWrap);

    if (uncError) {
      sheet.appendChild(m07El(doc, 'div', 'ops-ov-note is-error', uncError));
    }

    sheet.appendChild(m07El(
      doc,
      'p',
      'ops-v65-footer-caption',
      'Chỉ dùng để theo dõi; hệ thống chỉ ghi nhận Đã chi sau khi sao kê ngân hàng đối soát khớp'
    ));
  }

  renderModal();

  if (loading && (targetPcNo || targetDncNo) && client && typeof client.listDisbursementProposals === 'function') {
    client.listDisbursementProposals({ status: 'all' }).then((res) => {
      if (closed) return;
      const list = Array.isArray(res?.proposals) ? res.proposals : (Array.isArray(res?.items) ? res.items : []);
      const found = list.find((p) => {
        const pc = String(p?.linkedPcVoucherNo || p?.pcVoucherNo || p?.voucherNo || '').trim().toUpperCase();
        const dnc = String(p?.proposalNo || p?.dncNo || p?.id || '').trim().toUpperCase();
        return (targetPcNo && pc === targetPcNo) || (targetDncNo && dnc === targetDncNo);
      });
      if (found) {
        record = normalizeProposalRecord(found);
      }
      loading = false;
      renderModal();
    }).catch(() => {
      if (closed) return;
      loading = false;
      renderModal();
    });
  }

  return { close, backdrop, sheet };
}

/**
 * Shared Hạng mục 8 Create Disbursement Proposal Modal (`+ Đề nghị chi` from Payment Hub).
 */
export function openCreateDisbursementModal(ctx = {}, opts = {}) {
  const doc = ctx.doc || opts.doc || globalThis.document;
  const client = ctx.client || ctx.opsClient || null;
  const toast = typeof ctx.onToast === 'function' ? ctx.onToast : (typeof opts.onToast === 'function' ? opts.onToast : () => {});
  const hostEl = opts.hostEl || doc.getElementById('tt-ops-root') || doc.body;
  ensureModalStyles(doc);

  const prev = doc.querySelector('[data-create-disbursement-modal="true"]');
  if (prev && prev.parentNode) prev.parentNode.removeChild(prev);

  const draftClientRequestId = `dncmdl_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  let orderOptions = normalizeOrderOptions(opts.orderOptions || ctx.orderOptions || []);
  let supplierDirectory = Array.isArray(opts.suppliers) ? opts.suppliers : (Array.isArray(ctx.suppliers) ? ctx.suppliers : []);
  let closed = false;
  let saving = false;
  let formError = '';
  let formState = {
    kind: opts.initialKind === 'order' ? 'order' : 'outside_order',
    orderCode: String(opts.orderCode || '').trim().toUpperCase(),
    supplierCode: String(opts.supplierCode || '').trim().toUpperCase(),
    supplierName: String(opts.supplierName || '').trim(),
    amountRaw: opts.amountVnd ? formatVndNumberDots(opts.amountVnd) : '',
    dueAt: String(opts.dueAt || '').trim(),
    fundAccountGroup: normalizeM07FundValue(opts.fundAccountGroup || 'COMPANY_BANK'),
    content: String(opts.content || '').trim(),
    attachments: []
  };
  let liveRefs = {};

  const backdrop = m07El(doc, 'div', 'ops-v65-modal-backdrop');
  backdrop.setAttribute('data-create-disbursement-modal', 'true');
  const sheet = m07El(doc, 'div', 'ops-v65-modal-sheet');
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-modal', 'true');
  sheet.setAttribute('aria-label', 'Tạo đề nghị chi');
  backdrop.appendChild(sheet);
  hostEl.appendChild(backdrop);

  function close() {
    if (closed) return;
    closed = true;
    doc.removeEventListener('keydown', onKey);
    if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
    if (typeof opts.onClose === 'function') {
      try { opts.onClose(); } catch (_) {}
    }
  }
  function onKey(ev) {
    if (ev.key === 'Escape' && !saving) close();
  }
  doc.addEventListener('keydown', onKey);
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop && !saving) close();
  });

  if (!orderOptions.length && client && typeof client.listOrders === 'function') {
    client.listOrders({ limit: 80 }).then((r) => {
      if (!closed && Array.isArray(r?.orders)) orderOptions = normalizeOrderOptions(r.orders);
    }).catch(() => {});
  }
  if (!supplierDirectory.length && client && typeof client.listSuppliers === 'function') {
    client.listSuppliers({ limit: 120 }).then((r) => {
      if (!closed && Array.isArray(r?.suppliers)) supplierDirectory = r.suppliers;
    }).catch(() => {});
  }

  function renderForm() {
    if (closed) return;
    sheet.innerHTML = '';
    liveRefs = {};
    sheet.appendChild(m07El(doc, 'div', 'ops-v65-sheet-handle'));

    const top = m07El(doc, 'div', 'ops-v65-modal-top');
    const titleWrap = m07El(doc, 'div', 'ops-v65-modal-title-wrap');
    titleWrap.append(
      m07El(doc, 'h3', 'ops-v65-modal-title', 'Tạo đề nghị chi'),
      m07El(doc, 'p', 'ops-v65-modal-sub', 'Đề nghị chưa phải phiếu chi. Founder duyệt mới cấp mã PC.')
    );
    const xBtn = m07El(doc, 'button', 'ops-v65-close-btn', '\u00d7');
    xBtn.type = 'button';
    xBtn.addEventListener('click', () => { if (!saving) close(); });
    top.append(titleWrap, xBtn);
    sheet.appendChild(top);

    const form = m07El(doc, 'div', 'ops-ov-form');

    // Row 1: Loại chi (Chi nội bộ default) + Mã đơn (ONLY when Chi đơn hàng)
    const row1 = m07El(doc, 'div', formState.kind === 'order' ? 'ops-ov-grid2' : 'ops-ov-form');
    const fKind = m07El(doc, 'label', 'ops-ov-field');
    fKind.appendChild(m07El(doc, 'span', 'ops-ov-label', 'Loại chi *'));
    const kindSel = doc.createElement('select');
    kindSel.className = 'ops-ov-select';
    kindSel.setAttribute('data-dnc-field', 'kind');
    [
      { value: 'outside_order', label: 'Chi nội bộ' },
      { value: 'order', label: 'Chi đơn hàng' }
    ].forEach((opt) => {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if (formState.kind === opt.value) o.selected = true;
      kindSel.appendChild(o);
    });
    kindSel.addEventListener('change', () => {
      formState.kind = kindSel.value === 'order' ? 'order' : 'outside_order';
      if (formState.kind === 'outside_order') {
        formState.orderCode = '';
        formState.supplierCode = '';
      }
      renderForm();
    });
    fKind.appendChild(kindSel);
    row1.appendChild(fKind);

    if (formState.kind === 'order') {
      const fOrd = m07El(doc, 'div', 'ops-ov-field ops-v65-ac-wrap');
      fOrd.setAttribute('data-dnc-order-field-wrap', 'true');
      fOrd.appendChild(m07El(doc, 'span', 'ops-ov-label', 'Mã đơn *'));
      const ordInp = doc.createElement('input');
      ordInp.type = 'text';
      ordInp.className = 'ops-ov-input';
      ordInp.autocomplete = 'off';
      ordInp.placeholder = 'Gõ tìm mã đơn...';
      ordInp.value = formState.orderCode;
      ordInp.setAttribute('data-dnc-field', 'orderCode');
      ordInp.setAttribute('data-dnc-order-search', 'true');
      liveRefs.ordInp = ordInp;

      const ordMenu = m07El(doc, 'div', 'ops-v65-ac-menu');
      ordMenu.setAttribute('data-dnc-order-suggestions', 'true');
      ordMenu.hidden = true;
      const populateOrders = (qStr) => {
        const q = String(qStr || '').trim().toLowerCase();
        const matches = orderOptions.filter((o) => !q || o.orderCode.toLowerCase().includes(q)).slice(0, 10);
        ordMenu.innerHTML = '';
        if (!matches.length) { ordMenu.hidden = true; return; }
        for (const o of matches) {
          const btn = m07El(doc, 'button', 'ops-v65-ac-item');
          btn.type = 'button';
          btn.setAttribute('data-dnc-order-option', o.orderCode);
          btn.appendChild(m07El(doc, 'strong', '', o.orderCode));
          const pick = () => {
            formState.orderCode = o.orderCode;
            ordInp.value = o.orderCode;
            if (o.suppliers && o.suppliers[0]) {
              formState.supplierCode = o.suppliers[0].supplierCode;
              formState.supplierName = o.suppliers[0].supplierName;
            }
            ordMenu.hidden = true;
            renderForm();
          };
          btn.addEventListener('mousedown', (ev) => { ev.preventDefault(); pick(); });
          btn.addEventListener('click', pick);
          ordMenu.appendChild(btn);
        }
        ordMenu.hidden = false;
      };
      ordInp.addEventListener('focus', () => populateOrders(ordInp.value));
      ordInp.addEventListener('input', () => {
        formState.orderCode = String(ordInp.value || '').trim().toUpperCase();
        populateOrders(ordInp.value);
      });
      ordInp.addEventListener('blur', () => { setTimeout(() => { ordMenu.hidden = true; }, 120); });
      fOrd.append(ordInp, ordMenu);
      row1.appendChild(fOrd);
    }
    form.appendChild(row1);

    // Row 2: Nhà cung cấp / Người nhận (searchable + free-text)
    const fSup = m07El(doc, 'div', 'ops-ov-field ops-v65-ac-wrap');
    fSup.appendChild(m07El(doc, 'span', 'ops-ov-label', 'Nhà cung cấp / Người nhận *'));
    const supInp = doc.createElement('input');
    supInp.type = 'text';
    supInp.className = 'ops-ov-input';
    supInp.autocomplete = 'off';
    supInp.placeholder = 'Gõ tên NCC để gợi ý hoặc nhập tự do';
    supInp.value = formState.supplierName;
    supInp.setAttribute('data-dnc-field', 'supplierName');
    liveRefs.supInp = supInp;
    const supMenu = m07El(doc, 'div', 'ops-v65-ac-menu');
    supMenu.setAttribute('data-dnc-supplier-suggestions', 'true');
    supMenu.hidden = true;
    const populateSups = (qStr) => {
      const q = String(qStr || '').trim().toLowerCase();
      const cands = supplierDirectory
        .map((s) => ({ code: String(s?.supplierCode || s?.code || '').trim().toUpperCase(), name: String(s?.name || s?.supplierName || '').trim() }))
        .filter((s) => s.name && (!q || `${s.code} ${s.name}`.toLowerCase().includes(q)))
        .slice(0, 10);
      supMenu.innerHTML = '';
      if (!cands.length) { supMenu.hidden = true; return; }
      for (const s of cands) {
        const btn = m07El(doc, 'button', 'ops-v65-ac-item');
        btn.type = 'button';
        btn.setAttribute('data-dnc-supplier-option', s.name);
        btn.append(m07El(doc, 'strong', '', s.name), ...(s.code ? [m07El(doc, 'span', '', s.code)] : []));
        const pick = () => {
          formState.supplierName = s.name;
          if (formState.kind === 'order') formState.supplierCode = s.code;
          supInp.value = s.name;
          supMenu.hidden = true;
        };
        btn.addEventListener('mousedown', (ev) => { ev.preventDefault(); pick(); });
        btn.addEventListener('click', pick);
        supMenu.appendChild(btn);
      }
      supMenu.hidden = false;
    };
    supInp.addEventListener('focus', () => populateSups(supInp.value));
    supInp.addEventListener('input', () => {
      formState.supplierName = supInp.value;
      populateSups(supInp.value);
    });
    supInp.addEventListener('blur', () => { setTimeout(() => { supMenu.hidden = true; }, 120); });
    fSup.append(supInp, supMenu);
    form.appendChild(fSup);

    // Row 3: Số tiền | Hạn thanh toán
    const row3 = m07El(doc, 'div', 'ops-ov-grid2');
    const fAmt = m07El(doc, 'label', 'ops-ov-field');
    fAmt.appendChild(m07El(doc, 'span', 'ops-ov-label', 'Số tiền đề nghị (VND) *'));
    const amtInp = doc.createElement('input');
    amtInp.type = 'text';
    amtInp.inputMode = 'numeric';
    amtInp.className = 'ops-ov-input';
    amtInp.placeholder = 'VD: 2.000.000';
    amtInp.value = formState.amountRaw;
    amtInp.setAttribute('data-dnc-field', 'amount');
    liveRefs.amtInp = amtInp;
    const amtErrEl = m07El(doc, 'div', 'ops-fin-vnd-err');
    amtErrEl.hidden = true;
    bindVndMoneyInput(amtInp, { allowEmpty: true, errorEl: amtErrEl });
    amtInp.addEventListener('input', () => { formState.amountRaw = amtInp.value; });
    amtInp.addEventListener('change', () => { formState.amountRaw = amtInp.value; });
    fAmt.append(amtInp, amtErrEl);

    const fDue = m07El(doc, 'label', 'ops-ov-field');
    fDue.appendChild(m07El(doc, 'span', 'ops-ov-label', 'Hạn thanh toán'));
    const dueInp = doc.createElement('input');
    dueInp.type = 'datetime-local';
    dueInp.className = 'ops-ov-input';
    dueInp.value = formState.dueAt;
    dueInp.setAttribute('data-dnc-field', 'dueAt');
    liveRefs.dueInp = dueInp;
    dueInp.addEventListener('input', () => { formState.dueAt = dueInp.value; });
    dueInp.addEventListener('change', () => { formState.dueAt = dueInp.value; });
    fDue.appendChild(dueInp);
    row3.append(fAmt, fDue);
    form.appendChild(row3);

    // Row 4: Nguồn chi | Nội dung chi
    const row4 = m07El(doc, 'div', 'ops-ov-grid2');
    const fSrc = m07El(doc, 'label', 'ops-ov-field');
    fSrc.appendChild(m07El(doc, 'span', 'ops-ov-label', 'Nguồn chi'));
    const srcSel = doc.createElement('select');
    srcSel.className = 'ops-ov-select';
    srcSel.setAttribute('data-dnc-field', 'fundAccountGroup');
    liveRefs.srcSel = srcSel;
    for (const s of M07_FUND_SOURCES_4) {
      const o = doc.createElement('option');
      o.value = s.value;
      o.textContent = s.label;
      if (formState.fundAccountGroup === s.value) o.selected = true;
      srcSel.appendChild(o);
    }
    srcSel.addEventListener('change', () => { formState.fundAccountGroup = srcSel.value; });
    fSrc.appendChild(srcSel);

    const fContent = m07El(doc, 'label', 'ops-ov-field');
    fContent.appendChild(m07El(doc, 'span', 'ops-ov-label', 'Nội dung chi *'));
    const contentInp = doc.createElement('input');
    contentInp.type = 'text';
    contentInp.className = 'ops-ov-input';
    contentInp.placeholder = 'VD: Chi phí văn phòng, Tiền phòng...';
    contentInp.value = formState.content;
    contentInp.setAttribute('data-dnc-field', 'content');
    liveRefs.contentInp = contentInp;
    contentInp.addEventListener('input', () => { formState.content = contentInp.value; });
    contentInp.addEventListener('change', () => { formState.content = contentInp.value; });
    fContent.appendChild(contentInp);
    row4.append(fSrc, fContent);
    form.appendChild(row4);

    if (formError) {
      const errEl = m07El(doc, 'div', 'ops-ov-note is-error', formError);
      errEl.setAttribute('data-dnc-form-error', 'true');
      form.appendChild(errEl);
    }

    const acts = m07El(doc, 'div', 'ops-v65-modal-actions');
    const draftBtn = m07El(doc, 'button', 'ops-v65-btn', saving ? 'Đang lưu...' : 'Lưu nháp');
    draftBtn.type = 'button';
    draftBtn.disabled = saving;
    draftBtn.setAttribute('data-action', 'dnc-modal-save-draft');

    const submitBtn = m07El(doc, 'button', 'ops-v65-btn is-primary', saving ? 'Đang gửi...' : 'Gửi duyệt');
    submitBtn.type = 'button';
    submitBtn.disabled = saving;
    submitBtn.setAttribute('data-action', 'dnc-modal-submit');

    const runAction = async (mode) => {
      if (saving) return;
      if (liveRefs.amtInp) formState.amountRaw = String(liveRefs.amtInp.value || '');
      if (liveRefs.supInp) formState.supplierName = String(liveRefs.supInp.value || '');
      if (liveRefs.contentInp) formState.content = String(liveRefs.contentInp.value || '');
      if (liveRefs.dueInp) formState.dueAt = String(liveRefs.dueInp.value || '');
      if (liveRefs.srcSel) formState.fundAccountGroup = String(liveRefs.srcSel.value || 'COMPANY_BANK');
      if (liveRefs.ordInp && formState.kind === 'order') {
        formState.orderCode = String(liveRefs.ordInp.value || '').trim().toUpperCase();
      }

      const parsedAmt = parseStrictVndInput(formState.amountRaw, { allowEmpty: false });
      if (!parsedAmt.ok || !Number.isFinite(parsedAmt.value) || parsedAmt.value <= 0) {
        formError = parsedAmt.message || 'Vui lòng nhập Số tiền đề nghị dương hợp lệ.';
        renderForm();
        return;
      }
      if (formState.kind === 'order' && !formState.orderCode) {
        formError = 'Vui lòng chọn hoặc nhập Mã đơn hàng.';
        renderForm();
        return;
      }
      if (!String(formState.supplierName || '').trim()) {
        formError = 'Vui lòng nhập Nhà cung cấp / Người nhận.';
        renderForm();
        return;
      }
      if (!String(formState.content || '').trim()) {
        formError = 'Vui lòng nhập Nội dung chi.';
        renderForm();
        return;
      }

      const dueMatch = String(formState.dueAt || '').match(/^(\d{4}-\d{2}-\d{2})(?:[T\s](\d{2}:\d{2}))?/);
      const payload = {
        clientRequestId: draftClientRequestId,
        kind: formState.kind,
        disbursementKind: formState.kind,
        orderCode: formState.kind === 'order' ? formState.orderCode : '',
        supplierCode: formState.kind === 'order' ? formState.supplierCode : '',
        supplierName: String(formState.supplierName || '').trim(),
        amountVnd: parsedAmt.value,
        amount: parsedAmt.value,
        dueAt: formState.dueAt,
        ...(dueMatch ? { dueDate: dueMatch[1] } : {}),
        ...(dueMatch && dueMatch[2] ? { dueTime: dueMatch[2] } : {}),
        fundAccountGroup: normalizeM07FundValue(formState.fundAccountGroup),
        content: String(formState.content || '').trim(),
        attachments: formState.attachments
      };

      saving = true;
      formError = '';
      renderForm();
      try {
        if (mode === 'draft') {
          if (!client || typeof client.saveDisbursementProposal !== 'function') {
            throw new Error('Chưa kết nối API Lưu nháp đề nghị chi.');
          }
          const res = await client.saveDisbursementProposal({ ...payload, status: 'draft' });
          const dncNo = String(res?.proposalNo || res?.dncNo || res?.proposal?.proposalNo || '').trim().toUpperCase();
          toast(`Đã lưu nháp ${dncNo}`, 'success');
          close();
          if (typeof opts.onSubmitted === 'function') {
            await opts.onSubmitted({ mode: 'draft', proposalNo: dncNo, dncNo, proposal: res?.proposal || null, response: res });
          }
        } else {
          if (!client || typeof client.submitDisbursementProposal !== 'function') {
            throw new Error('Chưa kết nối API Gửi duyệt đề nghị chi.');
          }
          const res = await client.submitDisbursementProposal(payload);
          const dncNo = String(res?.proposalNo || res?.dncNo || res?.proposal?.proposalNo || '').trim().toUpperCase();
          toast(`Đã gửi duyệt ${dncNo}`, 'success');
          close();
          if (typeof opts.onSubmitted === 'function') {
            await opts.onSubmitted({ mode: 'submit', proposalNo: dncNo, dncNo, proposal: res?.proposal || null, response: res });
          }
        }
      } catch (err) {
        saving = false;
        formError = err?.message || 'Không thể xử lý đề nghị chi.';
        renderForm();
      }
    };

    draftBtn.addEventListener('click', () => runAction('draft'));
    submitBtn.addEventListener('click', () => runAction('submit'));
    acts.append(draftBtn, submitBtn);
    form.appendChild(acts);
    sheet.appendChild(form);
  }

  renderForm();
  return { close, backdrop, sheet, draftClientRequestId };
}
