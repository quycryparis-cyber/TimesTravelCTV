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
  Object.freeze({ id: 'THANH_TOAN_LOI_NHUAN_DOI_TAC', label: 'Thanh toán lợi nhuận đối tác', directions: Object.freeze(['OUT']) })
]);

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
  voucherDate = getVnTodayIso(),
  selectedAccountGroup = 'COMPANY_BANK',
  prefill = {}
} = {}) {
  const vt = String(voucherType || 'PT').trim().toUpperCase() === 'PC' ? 'PC' : 'PT';
  const groups = Array.isArray(accountGroups) && accountGroups.length ? accountGroups : OUTSIDE_VOUCHER_ACCOUNT_GROUPS;
  const filteredCats = filterOutsideCategoriesByVoucherType(vt, categories);
  const partyLabel = vt === 'PC' ? 'Người nhận / Đối tượng *' : 'Người nộp / Đối tượng *';
  const isOffset = selectedAccountGroup === 'SUPPLIER_FUND_OFFSET';

  const groupOptsHtml = groups.map((g) => (
    `<option value="${escapeHtml(g.value)}"${g.value === selectedAccountGroup ? ' selected' : ''}>${escapeHtml(g.label)}</option>`
  )).join('');

  const catOptsHtml = [
    `<option value="">-- Chọn Mục Thu/Chi 2027 (${vt === 'PC' ? 'Chi' : 'Thu'}) --</option>`,
    ...filteredCats.map((c) => (
      `<option value="${escapeHtml(c.id)}"${prefill.category30 === c.id ? ' selected' : ''}>${escapeHtml(c.label)}</option>`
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
  const partyInp = formEl.querySelector('[data-field="partyName"]');
  const partyLblEl = formEl.querySelector('[data-party-label="true"]');
  const dateInp = formEl.querySelector('[data-field="voucherDate"]');
  const reasonInp = formEl.querySelector('[data-field="reason"]');
  const offsetNoteEl = formEl.querySelector('[data-offset-source-note="true"]');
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

  function syncOffsetNote() {
    if (!offsetNoteEl) return;
    offsetNoteEl.hidden = accSel.value !== 'SUPPLIER_FUND_OFFSET';
  }

  typeSel.addEventListener('change', syncTypeUi);
  accSel.addEventListener('change', syncOffsetNote);
  cancelBtn.addEventListener('click', closeModal);
  syncOffsetNote();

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
    const partyName = String(partyInp.value || '').trim();
    const voucherDate = String(dateInp.value || '').trim() || getVnTodayIso();
    const reason = String(reasonInp.value || '').trim();

    if (!category30) {
      errBox.textContent = 'Vui lòng chọn Mục thu/chi trong 30 danh mục 2027.';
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
