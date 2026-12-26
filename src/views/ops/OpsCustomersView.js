/**
 * Times Travel CTV v6.10.8 (Đợt 3 — #1 T25-M01 + T26-M01)
 * LAZY-ONLY CRM Customers View (src/views/ops/OpsCustomersView.js)
 * - NEVER statically imported by CTV portal bundles (0 KB CTV isolation).
 * - Pastel pink 1-row control bar (#FFF5F7 / cream-pink #FFEAF0 pills with moss-green text #0B3D2E)
 *   with EXACTLY 4 filters: Loại khách | Nguồn khách | Lợi nhuận | Kích hoạt.
 * - Search + Display page size 10 / 50 / Tất cả (default Mobile 10, Desktop 50; >= 5 compact cards on iPhone 375px).
 * - 4-tab customer detail profile (IMG_06..IMG_11):
 *     1. Lịch sử đơn (scoped per Sales / Founder)
 *     2. Công nợ (scoped per Sales / Founder)
 *     3. Thông tin (C/D/K code, officialName, Sales-private aliasName, multi-phone with Đã xác thực / Chưa xác thực,
 *        Ngày sinh, ZERO Giới tính field, CTV/Agency status block + Khóa / Mở khóa tài khoản CTV strictly Founder ONLY)
 *     4. CSKH (Lịch chăm sóc + Lịch sử chăm sóc + nút + CSKH opening form where Ngày/Giờ appear ONLY when Đặt lịch nhắc toggle is ON
 *        + Gợi ý chăm sóc nội bộ from real data with explicit internal-only notice)
 * - Xuất báo cáo button strictly Founder ONLY (lazy-imports ./OpsCustomerReportExport.js).
 * - Zero Unicode Emoji, Zero external CDN, safe DOM creation only.
 */

const CRM_STYLE_ID = 'tt-ops-crm-view-style-v6108';
const SUPER_ADMIN_EMAIL = 'book.timestravel@gmail.com';
export const CRM_INTERNAL_SUGGESTION_NOTICE_VI = 'Chỉ gợi ý nội bộ cho Sales, hệ thống không tự động gửi tin nhắn cho khách.';
export const CRM_LIVE_DISABLED_MSG_VI = 'Phân hệ Khách hàng (CRM) đang tạm tắt trên Live chờ Founder phê duyệt bảo mật Pilot';

const CRM_VIEW_CSS = `
.ops-crm-root {
  max-width: 1220px;
  margin: 0 auto;
  padding: 10px 12px 72px;
  color: #1F2937;
  font-family: inherit;
  box-sizing: border-box;
}
.ops-crm-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}
.ops-crm-head-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.ops-crm-title {
  margin: 0;
  font-size: 18px;
  font-weight: 800;
  color: #0B3D2E;
  letter-spacing: -0.01em;
}
.ops-crm-scope-pill {
  display: inline-flex;
  align-items: center;
  padding: 3px 9px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 700;
  background: #FFF5F7;
  border: 1px solid #F4C7D5;
  color: #0B3D2E;
  white-space: nowrap;
}
.ops-crm-head-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.ops-crm-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 34px;
  padding: 0 12px;
  border-radius: 10px;
  border: 1px solid #F2BFCF;
  background: #FFEAF0;
  color: #0B3D2E;
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
}
.ops-crm-btn:hover { background: #FFDCE6; }
.ops-crm-btn:disabled { opacity: 0.55; cursor: not-allowed; }
.ops-crm-btn-primary {
  background: #0B3D2E;
  border-color: #0B3D2E;
  color: #FFFFFF;
}
.ops-crm-btn-primary:hover { background: #0E4D3A; }
.ops-crm-btn-danger {
  background: #FEE2E2;
  border-color: #FCA5A5;
  color: #991B1B;
}
.ops-crm-btn-danger:hover { background: #FECACA; }
.ops-crm-btn-sm {
  height: 30px;
  padding: 0 10px;
  font-size: 12px;
}

.ops-crm-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
  flex-wrap: wrap;
}
.ops-crm-search-wrap {
  flex: 1 1 200px;
  min-width: 160px;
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
.ops-crm-pagesize-wrap {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  color: #4B5563;
  white-space: nowrap;
}
.ops-crm-pagesize-select {
  width: auto;
  height: 34px;
  padding: 0 8px;
  border-radius: 10px;
  border: 1px solid #F2BFCF;
  background: #FFF5F7;
  color: #0B3D2E;
  font-weight: 700;
  font-size: 12px;
}

/* Pastel pink compact 1-row 4-filter bar (IMG_08..IMG_11) */
.ops-crm-filter-bar {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 6px;
  padding: 7px 8px;
  margin-bottom: 10px;
  background: #FFF5F7;
  border: 1px solid #F6CDD9;
  border-radius: 12px;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
}
.ops-crm-filter-item {
  flex: 1 0 118px;
  min-width: 112px;
}
.ops-crm-filter-select {
  width: 100%;
  height: 32px;
  padding: 0 8px;
  border-radius: 9px;
  border: 1px solid #F2BFCF;
  background: #FFEAF0;
  color: #0B3D2E;
  font-family: inherit;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}

.ops-crm-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.ops-crm-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 10px;
  background: #FFFFFF;
  border: 1px solid #E5E7EB;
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
.ops-crm-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
}
.ops-crm-card-ident {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 1;
}
.ops-crm-code-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border-radius: 6px;
  background: #FFEAF0;
  color: #0B3D2E;
  font-size: 11.5px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}
.ops-crm-card-name {
  font-size: 13.5px;
  font-weight: 700;
  color: #111827;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ops-crm-card-badges {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}
.ops-crm-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 700;
  white-space: nowrap;
}
.ops-crm-pill-type { background: #EEF2FF; color: #3730A3; }
.ops-crm-pill-active { background: #ECFDF5; color: #065F46; }
.ops-crm-pill-pending { background: #FEF3C7; color: #92400E; }
.ops-crm-pill-locked { background: #FEE2E2; color: #991B1B; }
.ops-crm-pill-unverified { background: #F3F4F6; color: #4B5563; }

.ops-crm-card-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  color: #4B5563;
  font-variant-numeric: tabular-nums;
}
.ops-crm-card-metrics {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  white-space: nowrap;
}
.ops-crm-debt-text { color: #B91C1C; font-weight: 700; }
.ops-crm-profit-text { color: #0B3D2E; font-weight: 700; }

.ops-crm-pagination {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 10px;
  font-size: 12px;
  color: #4B5563;
}

.ops-crm-detail {
  background: #FFFFFF;
  border: 1px solid #E5E7EB;
  border-radius: 14px;
  padding: 12px;
}
.ops-crm-detail-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 10px;
  border-bottom: 1px solid #F3F4F6;
  margin-bottom: 10px;
  flex-wrap: wrap;
}
.ops-crm-tabs {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 12px;
  padding: 4px;
  background: #FFF5F7;
  border: 1px solid #F6CDD9;
  border-radius: 11px;
  overflow-x: auto;
}
.ops-crm-tab-btn {
  flex: 1 0 auto;
  height: 32px;
  padding: 0 12px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: #0B3D2E;
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
}
.ops-crm-tab-btn.is-active {
  background: #0B3D2E;
  color: #FFFFFF;
}

.ops-crm-kpi-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin-bottom: 12px;
}
.ops-crm-kpi-box {
  padding: 10px;
  border-radius: 10px;
  border: 1px solid #E5E7EB;
  background: #F9FAFB;
}
.ops-crm-kpi-lbl { font-size: 11.5px; color: #6B7280; margin-bottom: 3px; }
.ops-crm-kpi-val { font-size: 15px; font-weight: 800; color: #111827; font-variant-numeric: tabular-nums; }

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
.ops-crm-field-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
@media (max-width: 640px) {
  .ops-crm-field-grid { grid-template-columns: 1fr; }
  .ops-crm-kpi-grid { grid-template-columns: 1fr; }
  .ops-crm-root { padding: 8px 8px 72px; }
  .ops-crm-card { padding: 7px 9px; }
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
}
.ops-crm-notice-internal {
  padding: 8px 10px;
  border-radius: 9px;
  background: #FFFBEB;
  border: 1px solid #FDE68A;
  color: #92400E;
  font-size: 12px;
  font-weight: 600;
  margin-bottom: 8px;
}
.ops-crm-care-item {
  padding: 8px 10px;
  border: 1px solid #F1F5F9;
  border-radius: 9px;
  margin-bottom: 6px;
  background: #FAFAFA;
  font-size: 12.5px;
}
.ops-crm-care-form {
  padding: 10px;
  border: 1px solid #F4C7D5;
  border-radius: 10px;
  background: #FFF5F7;
  margin-bottom: 10px;
}
.ops-crm-toggle-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 8px 0;
  font-size: 13px;
  font-weight: 700;
  color: #0B3D2E;
  cursor: pointer;
}
.ops-crm-lock-confirm {
  margin-top: 8px;
  padding: 10px;
  border-radius: 10px;
  border: 1px solid #FCA5A5;
  background: #FEF2F2;
}
.ops-crm-empty {
  padding: 18px 12px;
  text-align: center;
  color: #6B7280;
  font-size: 13px;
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
  width: min(460px, 100%);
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
`;

function ensureCrmStyles(doc) {
  if (!doc || !doc.head || typeof doc.getElementById !== 'function') return;
  if (doc.getElementById(CRM_STYLE_ID)) return;
  const st = doc.createElement('style');
  st.id = CRM_STYLE_ID;
  st.textContent = CRM_VIEW_CSS;
  doc.head.appendChild(st);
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
    return mIso[4] ? `${mIso[3]}/${mIso[2]}/${mIso[1]} ${mIso[4]}:${mIso[5]}` : `${mIso[3]}/${mIso[2]}/${mIso[1]}`;
  }
  return s;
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
  if (s === 'ACTIVATED') return { label: 'Đã kích hoạt', cls: 'ops-crm-pill-active', group: 'activated' };
  if (s === 'PENDING_ACTIVATION') return { label: 'Chờ kích hoạt', cls: 'ops-crm-pill-pending', group: 'not_activated' };
  if (s === 'LOCKED') return { label: 'Đã khóa', cls: 'ops-crm-pill-locked', group: 'locked' };
  return { label: 'Chưa đăng ký', cls: 'ops-crm-pill-unverified', group: 'not_activated' };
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
      readOnly: true
    };
  }
  if (!actor || typeof actor !== 'object') {
    return { allowed: false, liveDisabled: false, scope: 'none', canExportReport: false, canLockCtv: false, readOnly: true };
  }
  const statusLower = String(actor.status || actor.trangThai || '').trim().toLowerCase();
  if (
    actor.active === false
    || actor.departed === true
    || actor.isDeleted === true
    || actor.loginLocked === true
    || ['inactive', 'departed', 'resigned', 'locked', 'deleted', 'disabled', 'nghi viec', 'nghỉ việc'].includes(statusLower)
  ) {
    return { allowed: false, liveDisabled: false, scope: 'none', canExportReport: false, canLockCtv: false, readOnly: true };
  }

  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const staffId = String(actor.staffId || '').trim().toUpperCase();
  const subrole = String(actor.accountingSubrole || '').trim().toLowerCase();
  const email = String(actor.email || '').trim().toLowerCase();

  if (persona) {
    if (['accountant', 'accountant_tax', 'accountant_payment', 'product', 'it', 'ctv'].includes(persona)) {
      return { allowed: false, liveDisabled: false, scope: 'none', canExportReport: false, canLockCtv: false, readOnly: true };
    }
    if (persona === 'founder') {
      return { allowed: true, liveDisabled: false, scope: 'all', canExportReport: true, canLockCtv: false, readOnly: true };
    }
    if (persona === 'sales' || persona === 'manager') {
      return {
        allowed: true,
        liveDisabled: false,
        scope: 'self',
        canExportReport: false,
        canLockCtv: false,
        readOnly: actor.isPersonaReadOnly === true || actor.isPilotPersonaReadOnly === true
      };
    }
  }

  const isBlocked = Boolean(
    actor.isAccountant === true
    || actor.isStrictAccountant === true
    || actor.isGeneralAccountant === true
    || actor.isTaxAccountant === true
    || actor.isPaymentAccountant === true
    || ['accountant_general', 'accountant_tax', 'accountant_payment'].includes(subrole)
    || ['NV005', 'NV006', 'NV007'].includes(staffId)
    || actor.isProduct === true
    || actor.isCtv === true
    || ['accountant', 'ops_accountant', 'accountant_general', 'accountant_tax', 'accountant_payment', 'ops_vat_only', 'ops_payment_only', 'ke_toan', 'product', 'product_staff', 'ops_product', 'it', 'admin_it', 'ctv', 'guest'].includes(role)
  );
  if (isBlocked && actor.isSuperAdmin !== true && email !== SUPER_ADMIN_EMAIL && role !== 'founder' && actor.isFounderViewer !== true) {
    return { allowed: false, liveDisabled: false, scope: 'none', canExportReport: false, canLockCtv: false, readOnly: true };
  }
  if (role === 'it' || role === 'admin_it') {
    return { allowed: false, liveDisabled: false, scope: 'none', canExportReport: false, canLockCtv: false, readOnly: true };
  }
  if (actor.isSuperAdmin === true || email === SUPER_ADMIN_EMAIL || role === 'super_admin' || role === 'founder' || actor.isFounderViewer === true) {
    return { allowed: true, liveDisabled: false, scope: 'all', canExportReport: true, canLockCtv: true, readOnly: false };
  }
  if (actor.isSales === true || actor.isManager === true || ['sales', 'ops_sales', 'sale', 'manager', 'ops_manager', 'agm', 'team_lead', 'operator', 'ops_operator'].includes(role)) {
    return { allowed: true, liveDisabled: false, scope: 'self', canExportReport: false, canLockCtv: false, readOnly: false };
  }
  return { allowed: false, liveDisabled: false, scope: 'none', canExportReport: false, canLockCtv: false, readOnly: true };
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
  const profileCode = String(raw.profileCode || raw.customerCode || '').trim().toUpperCase();
  const officialName = String(raw.officialName || raw.defaultGuestRepName || raw.ctvName || raw.name || '').trim();
  const aliasName = String(raw.aliasName || '').trim();
  return {
    customerId: String(raw.customerId || raw.id || ''),
    profileCode,
    customerCode: String(raw.customerCode || profileCode),
    legacyCustomerCodes: Array.isArray(raw.legacyCustomerCodes) ? raw.legacyCustomerCodes : [],
    customerType: normalizeCustomerType(raw.customerType),
    officialName,
    aliasName,
    displayName: aliasName || officialName || profileCode || 'Khách hàng',
    phone: primaryPhone,
    phones,
    birthDate: String(raw.birthDate || raw.dob || '').trim(),
    sourceLabel: String(raw.sourceLabel || raw.sourceChannel || raw.source || '').trim(),
    activationStatus: normalizeActivationStatus(raw.activationStatus),
    ctvUid: String(raw.ctvUid || '').trim(),
    ordersCount: Math.max(0, Math.round(Number(raw.ordersCount ?? raw.totalOrders ?? 0) || 0)),
    totalRevenueVnd: Math.round(Number(raw.totalRevenueVnd ?? raw.totalReceivableVnd ?? 0) || 0),
    totalProfitVnd: Math.round(Number(raw.totalProfitVnd ?? raw.profitVnd ?? 0) || 0),
    remainingDebtVnd: Math.max(0, Math.round(Number(raw.remainingDebtVnd ?? raw.remainingReceivable ?? 0) || 0)),
    lastOrderAt: String(raw.lastOrderAt || '').trim(),
    companyName: String(raw.companyName || '').trim(),
    notes: String(raw.notes || '').trim(),
    verified: raw.verified === true || phones.some((p) => p.verified === true)
  };
}

function buildInternalCareSuggestions(profile, debtsSummary, serverSuggestions = null) {
  if (Array.isArray(serverSuggestions) && serverSuggestions.length > 0) {
    return serverSuggestions.map((s) => ({
      code: String(s.code || s.type || 'HINT'),
      title: String(s.title || s.label || 'Gợi ý chăm sóc'),
      detail: String(s.detail || s.message || s.reason || s.text || '')
    }));
  }
  const hints = [];
  const today = new Date();
  const bdayStr = String(profile?.birthDate || '').trim();
  const mBday = /^(\d{4})-(\d{2})-(\d{2})$/.exec(bdayStr);
  if (mBday) {
    const bMonth = Number(mBday[2]) - 1;
    const bDay = Number(mBday[3]);
    const nextBday = new Date(today.getFullYear(), bMonth, bDay);
    if (nextBday.getTime() < today.getTime() - 86400000) {
      nextBday.setFullYear(today.getFullYear() + 1);
    }
    const diffDays = Math.ceil((nextBday.getTime() - today.getTime()) / 86400000);
    if (diffDays >= 0 && diffDays <= 14) {
      hints.push({
        code: 'UPCOMING_BIRTHDAY',
        title: `Sắp đến sinh nhật (${mBday[3]}/${mBday[2]})`,
        detail: `Còn ${diffDays} ngày tới sinh nhật khách — Sales chủ động hỏi thăm chúc mừng.`
      });
    }
  }
  const remDebt = Math.max(0, Math.round(Number(debtsSummary?.remainingDebtVnd ?? profile?.remainingDebtVnd ?? 0) || 0));
  if (remDebt > 0) {
    hints.push({
      code: 'OUTSTANDING_DEBT',
      title: `Còn công nợ ${formatVnd(remDebt)}`,
      detail: 'Kiểm tra lịch thanh toán và nhắc khách đối chiếu công nợ đúng hạn.'
    });
  }
  if (profile?.lastOrderAt) {
    const lastMs = Date.parse(profile.lastOrderAt);
    if (Number.isFinite(lastMs)) {
      const idleDays = Math.floor((Date.now() - lastMs) / 86400000);
      if (idleDays >= 45) {
        hints.push({
          code: 'INACTIVE_CUSTOMER',
          title: `Đã ${idleDays} ngày chưa phát sinh đơn mới`,
          detail: 'Sales có thể chủ động hỏi thăm nhu cầu đi chơi / báo giá quỹ phòng mới.'
        });
      }
    }
  }
  return hints;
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
  const sysConfig = ctx.bootstrap?.config || null;
  const access = resolveCrmUiPermissions(actor, sysConfig);
  const toast = typeof ctx.onToast === 'function' ? ctx.onToast : () => {};

  hostEl.innerHTML = '';

  // Defensive Live-lock & RBAC check inside view too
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

  const state = {
    search: String(params?.q || '').trim(),
    customerType: 'all',
    sourceFilter: 'all',
    profitFilter: 'all',
    activationFilter: 'all',
    pageSize: defaultPageSize,
    page: 1,
    loadingList: false,
    customers: [],
    totalFromServer: 0,
    availableSources: ['Website', 'Zalo', 'Facebook', 'Giới thiệu', 'Khách cũ'],
    selectedCustomerId: String(params?.customerId || '').trim(),
    activeDetailTab: 'orders',
    loadingDetail: false,
    detail: null,
    careFormOpen: false,
    careReminderOn: false,
    lockConfirmOpen: false,
    addModalOpen: false,
    exportingReport: false
  };

  const root = doc.createElement('section');
  root.className = 'ops-crm-root';
  root.setAttribute('data-ops-crm-view', 'v6108');
  root.setAttribute('data-crm-scope', access.scope);
  hostEl.appendChild(root);

  function getFilteredCustomers() {
    const q = state.search.trim().toLowerCase();
    return state.customers.filter((c) => {
      if (state.customerType !== 'all' && c.customerType !== state.customerType) return false;
      if (state.sourceFilter !== 'all') {
        const src = (c.sourceLabel || 'Khác').toLowerCase();
        if (src !== state.sourceFilter.toLowerCase()) return false;
      }
      if (state.profitFilter === 'positive' && !(c.totalProfitVnd > 0)) return false;
      if (state.profitFilter === 'high_10m' && !(c.totalProfitVnd >= 10_000_000)) return false;
      if (state.profitFilter === 'high_50m' && !(c.totalProfitVnd >= 50_000_000)) return false;
      if (state.profitFilter === 'zero' && c.totalProfitVnd !== 0) return false;

      const actInfo = getActivationBadgeInfo(c.activationStatus);
      if (state.activationFilter === 'activated' && actInfo.group !== 'activated') return false;
      if (state.activationFilter === 'not_activated' && actInfo.group !== 'not_activated') return false;
      if (state.activationFilter === 'locked' && actInfo.group !== 'locked') return false;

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
      const srcSet = new Set(state.availableSources);
      for (const c of state.customers) {
        if (c.sourceLabel) srcSet.add(c.sourceLabel);
      }
      state.availableSources = Array.from(srcSet);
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
    state.careFormOpen = false;
    state.careReminderOn = false;
    state.lockConfirmOpen = false;
    state.loadingDetail = true;
    render();
    try {
      let res = null;
      if (typeof client.getCrmCustomerDetail === 'function') {
        res = await client.getCrmCustomerDetail(customerId);
      }
      if (destroyed) return;
      const baseFromList = state.customers.find((x) => x.customerId === customerId) || {};
      const profileRaw = res?.profile || res?.customer || baseFromList;
      const profile = normalizeCustomerRow({ ...baseFromList, ...profileRaw });
      const orders = Array.isArray(res?.orders) ? res.orders : [];
      const debtsArr = Array.isArray(res?.debts) ? res.debts : null;
      const debtsObj = (res?.debtSummary && typeof res.debtSummary === 'object')
        ? res.debtSummary
        : ((!debtsArr && res?.debts && typeof res.debts === 'object') ? res.debts : {});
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
        : (Array.isArray(res?.careSuggestions) ? res.careSuggestions : null);
      state.detail = {
        profile,
        orders,
        debts: {
          totalReceivableVnd: Math.round(Number(debtsObj.totalReceivableVnd ?? profile.totalRevenueVnd ?? 0) || 0),
          totalReceivedVnd: Math.round(Number(debtsObj.totalReceivedVnd ?? debtsObj.actualReceivedVnd ?? Math.max(0, profile.totalRevenueVnd - profile.remainingDebtVnd)) || 0),
          remainingDebtVnd: Math.max(0, Math.round(Number(debtsObj.remainingDebtVnd ?? profile.remainingDebtVnd ?? 0) || 0)),
          items: debtsArr
            || (Array.isArray(debtsObj.items)
              ? debtsObj.items
              : orders.filter((o) => Number(o?.remainingDebtVnd ?? o?.remainingReceivable ?? 0) > 0))
        },
        careLogs,
        careSchedules,
        careSuggestions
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

  async function handleExportMonthlyReport() {
    if (!access.canExportReport || state.exportingReport) return;
    state.exportingReport = true;
    render();
    try {
      const period = new Date().toISOString().slice(0, 7);
      const reportPayload = typeof client.getCrmFounderMonthlyReport === 'function'
        ? await client.getCrmFounderMonthlyReport({ periodType: 'month', periodValue: period, period })
        : { periodType: 'month', periodValue: period, period, performanceRows: state.customers, debtRows: state.customers };
      if (destroyed) return;
      const exportMod = await import('./OpsCustomerReportExport.js');
      const result = exportMod.exportFounderCrmMonthlyXlsx(reportPayload, {
        filename: `TimesTravel_CRM_BaoCao_${period}.xlsx`
      });
      toast(`Đã xuất báo cáo tháng CRM (${result.filename}) — 2 tab Hiệu quả & Công nợ, 0 PII.`, 'success');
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

    const left = doc.createElement('div');
    left.className = 'ops-crm-head-left';
    const title = doc.createElement('h1');
    title.className = 'ops-crm-title';
    title.textContent = 'Khách hàng';
    const scopePill = doc.createElement('span');
    scopePill.className = 'ops-crm-scope-pill';
    scopePill.setAttribute('data-crm-scope-badge', access.scope);
    scopePill.textContent = access.scope === 'all' ? 'Toàn hệ thống (Founder)' : 'Khách của tôi';
    left.append(title, scopePill);

    const actions = doc.createElement('div');
    actions.className = 'ops-crm-head-actions';

    if (!access.readOnly) {
      const addBtn = doc.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'ops-crm-btn ops-crm-btn-primary';
      addBtn.setAttribute('data-action', 'crm-add-customer');
      addBtn.textContent = '+ Thêm khách hàng';
      addBtn.addEventListener('click', () => {
        state.addModalOpen = true;
        render();
      });
      actions.appendChild(addBtn);
    }

    // Export Report button: STRICTLY Founder ONLY (0 DOM nodes for Sales / Manager / others)
    if (access.canExportReport === true) {
      const expBtn = doc.createElement('button');
      expBtn.type = 'button';
      expBtn.className = 'ops-crm-btn';
      expBtn.setAttribute('data-action', 'crm-export-report');
      expBtn.disabled = state.exportingReport;
      expBtn.textContent = state.exportingReport ? 'Đang xuất...' : 'Xuất báo cáo';
      expBtn.addEventListener('click', () => handleExportMonthlyReport());
      actions.appendChild(expBtn);
    }

    head.append(left, actions);
    return head;
  }

  function renderToolbarAndFilters() {
    const frag = doc.createDocumentFragment();

    // Row 1: Search + Page Size (10 / 50 / Tất cả)
    const toolbar = doc.createElement('div');
    toolbar.className = 'ops-crm-toolbar';

    const searchWrap = doc.createElement('div');
    searchWrap.className = 'ops-crm-search-wrap';
    const searchInput = doc.createElement('input');
    searchInput.type = 'search';
    searchInput.className = 'ops-crm-input';
    searchInput.setAttribute('data-crm-search', '1');
    searchInput.setAttribute('aria-label', 'Tìm kiếm khách hàng');
    searchInput.placeholder = 'Tìm mã C/D/K, tên khách, SĐT...';
    searchInput.value = state.search;
    searchInput.addEventListener('input', (ev) => {
      state.search = String(ev.target.value || '');
      state.page = 1;
      renderListOnly();
    });
    searchWrap.appendChild(searchInput);

    const pageSizeWrap = doc.createElement('label');
    pageSizeWrap.className = 'ops-crm-pagesize-wrap';
    const psLbl = doc.createElement('span');
    psLbl.textContent = 'Hiển thị:';
    const psSelect = doc.createElement('select');
    psSelect.className = 'ops-crm-pagesize-select';
    psSelect.setAttribute('data-crm-page-size', '1');
    psSelect.setAttribute('aria-label', 'Số khách hiển thị');
    for (const [val, txt] of [['10', '10'], ['50', '50'], ['all', 'Tất cả']]) {
      const opt = doc.createElement('option');
      opt.value = val;
      opt.textContent = txt;
      if (state.pageSize === val) opt.selected = true;
      psSelect.appendChild(opt);
    }
    psSelect.addEventListener('change', (ev) => {
      state.pageSize = String(ev.target.value || defaultPageSize);
      state.page = 1;
      if (state.totalFromServer > state.customers.length && typeof client.listCrmCustomers === 'function') {
        loadList();
      } else {
        render();
      }
    });
    pageSizeWrap.append(psLbl, psSelect);
    toolbar.append(searchWrap, pageSizeWrap);
    frag.appendChild(toolbar);

    // Row 2: Pastel pink compact 1-row bar with EXACTLY 4 filters (IMG_08..IMG_11)
    const filterBar = doc.createElement('div');
    filterBar.className = 'ops-crm-filter-bar';
    filterBar.setAttribute('data-crm-filter-bar', '1');
    filterBar.setAttribute('role', 'region');
    filterBar.setAttribute('aria-label', 'Bộ lọc khách hàng');

    const makeFilterSelect = (filterKey, ariaLabel, options, currentVal, onChange) => {
      const wrap = doc.createElement('div');
      wrap.className = 'ops-crm-filter-item';
      const sel = doc.createElement('select');
      sel.className = 'ops-crm-filter-select';
      sel.setAttribute('data-crm-filter', filterKey);
      sel.setAttribute('aria-label', ariaLabel);
      for (const optDef of options) {
        const opt = doc.createElement('option');
        opt.value = optDef.value;
        opt.textContent = optDef.label;
        if (currentVal === optDef.value) opt.selected = true;
        sel.appendChild(opt);
      }
      sel.addEventListener('change', (ev) => {
        onChange(String(ev.target.value || 'all'));
        state.page = 1;
        renderListOnly();
      });
      wrap.appendChild(sel);
      return wrap;
    };

    filterBar.append(
      makeFilterSelect(
        'customerType',
        'Loại khách',
        [
          { value: 'all', label: 'Loại khách: Tất cả' },
          { value: 'CTV', label: 'CTV' },
          { value: 'AGENCY', label: 'Đại lý' },
          { value: 'RETAIL', label: 'Khách lẻ' }
        ],
        state.customerType,
        (v) => { state.customerType = v; }
      ),
      makeFilterSelect(
        'sourceFilter',
        'Nguồn khách',
        [
          { value: 'all', label: 'Nguồn khách: Tất cả' },
          ...state.availableSources.map((s) => ({ value: s, label: s })),
          { value: 'Khác', label: 'Khác' }
        ],
        state.sourceFilter,
        (v) => { state.sourceFilter = v; }
      ),
      makeFilterSelect(
        'profitFilter',
        'Lợi nhuận',
        [
          { value: 'all', label: 'Lợi nhuận: Tất cả' },
          { value: 'positive', label: 'Có lợi nhuận (> 0)' },
          { value: 'high_10m', label: 'Từ 10 triệu trở lên' },
          { value: 'high_50m', label: 'Từ 50 triệu trở lên' },
          { value: 'zero', label: 'Chưa phát sinh (0đ)' }
        ],
        state.profitFilter,
        (v) => { state.profitFilter = v; }
      ),
      makeFilterSelect(
        'activationFilter',
        'Kích hoạt',
        [
          { value: 'all', label: 'Kích hoạt: Tất cả' },
          { value: 'activated', label: 'Đã kích hoạt' },
          { value: 'not_activated', label: 'Chưa kích hoạt' },
          { value: 'locked', label: 'Đã khóa' }
        ],
        state.activationFilter,
        (v) => { state.activationFilter = v; }
      )
    );

    frag.appendChild(filterBar);
    return frag;
  }

  let listContainerEl = null;

  function renderCustomerListInto(container) {
    container.innerHTML = '';
    if (state.loadingList) {
      const loading = doc.createElement('div');
      loading.className = 'ops-crm-empty';
      loading.textContent = 'Đang tải danh sách khách hàng...';
      container.appendChild(loading);
      return;
    }

    const filtered = getFilteredCustomers();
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

      const top = doc.createElement('div');
      top.className = 'ops-crm-card-top';

      const ident = doc.createElement('div');
      ident.className = 'ops-crm-card-ident';
      const codeBadge = doc.createElement('span');
      codeBadge.className = 'ops-crm-code-badge';
      codeBadge.textContent = c.profileCode || '---';
      const nameEl = doc.createElement('span');
      nameEl.className = 'ops-crm-card-name';
      nameEl.textContent = c.displayName;
      ident.append(codeBadge, nameEl);

      const badges = doc.createElement('div');
      badges.className = 'ops-crm-card-badges';
      const typePill = doc.createElement('span');
      typePill.className = 'ops-crm-pill ops-crm-pill-type';
      typePill.textContent = getCustomerTypeLabel(c.customerType);
      const actMeta = getActivationBadgeInfo(c.activationStatus);
      const actPill = doc.createElement('span');
      actPill.className = `ops-crm-pill ${actMeta.cls}`;
      actPill.textContent = actMeta.label;
      badges.append(typePill, actPill);
      top.append(ident, badges);

      const meta = doc.createElement('div');
      meta.className = 'ops-crm-card-meta';
      const phoneSpan = doc.createElement('span');
      phoneSpan.textContent = [c.phone || 'Chưa có SĐT', c.sourceLabel].filter(Boolean).join(' · ');

      const metrics = doc.createElement('span');
      metrics.className = 'ops-crm-card-metrics';
      const ordSpan = doc.createElement('span');
      ordSpan.textContent = `${c.ordersCount} đơn`;
      const profSpan = doc.createElement('span');
      profSpan.className = 'ops-crm-profit-text';
      profSpan.textContent = `LN ${formatVnd(c.totalProfitVnd)}`;
      metrics.append(ordSpan, profSpan);
      if (c.remainingDebtVnd > 0) {
        const debtSpan = doc.createElement('span');
        debtSpan.className = 'ops-crm-debt-text';
        debtSpan.textContent = `Nợ ${formatVnd(c.remainingDebtVnd)}`;
        metrics.appendChild(debtSpan);
      }
      meta.append(phoneSpan, metrics);

      card.append(top, meta);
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

    // Pagination footer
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

  function renderDetailOrdersTab(detail) {
    const wrap = doc.createElement('div');
    wrap.setAttribute('data-crm-panel', 'orders');

    const scopeNote = doc.createElement('div');
    scopeNote.className = 'ops-crm-notice-internal';
    scopeNote.textContent = access.scope === 'all'
      ? 'Đang hiển thị toàn bộ lịch sử đơn của khách hàng trên hệ thống (Founder).'
      : 'Chỉ hiển thị các đơn hàng do bạn phụ trách với khách hàng này.';
    wrap.appendChild(scopeNote);

    if (!detail.orders.length) {
      const empty = doc.createElement('div');
      empty.className = 'ops-crm-empty';
      empty.textContent = 'Chưa có đơn hàng nào trong phạm vi của bạn.';
      wrap.appendChild(empty);
      return wrap;
    }

    for (const ord of detail.orders) {
      const row = doc.createElement('div');
      row.className = 'ops-crm-care-item';
      row.setAttribute('data-crm-order-item', String(ord.orderCode || ''));

      const top = doc.createElement('div');
      top.className = 'ops-crm-card-top';
      const code = doc.createElement('strong');
      code.textContent = String(ord.orderCode || 'Đơn hàng');
      const status = doc.createElement('span');
      status.className = 'ops-crm-pill ops-crm-pill-type';
      status.textContent = String(ord.statusLabel || ord.status || 'Đang xử lý');
      top.append(code, status);

      const desc = doc.createElement('div');
      desc.textContent = [
        String(ord.serviceName || ord.hotelName || '').trim(),
        ord.checkIn ? `Check-in: ${formatDateVi(ord.checkIn)}` : ''
      ].filter(Boolean).join(' · ');

      const money = doc.createElement('div');
      money.className = 'ops-crm-card-meta';
      money.textContent = `Tổng thu: ${formatVnd(ord.totalReceivableVnd ?? ord.totalReceivable ?? ord.totalRevenueVnd ?? 0)} · LN: ${formatVnd(ord.orderProfitVnd ?? ord.orderProfit ?? ord.profitVnd ?? 0)}`;

      row.append(top, desc, money);
      if (ord.orderCode && typeof ctx.onOpenOrderDetail === 'function') {
        row.style.cursor = 'pointer';
        row.addEventListener('click', () => ctx.onOpenOrderDetail(ord.orderCode));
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
      { key: 'totalReceivable', label: 'Tổng phải thu', value: formatVnd(detail.debts.totalReceivableVnd) },
      { key: 'totalReceived', label: 'Đã thu', value: formatVnd(detail.debts.totalReceivedVnd) },
      { key: 'remainingDebt', label: 'Còn phải thu', value: formatVnd(detail.debts.remainingDebtVnd) }
    ];
    for (const k of kpis) {
      const box = doc.createElement('div');
      box.className = 'ops-crm-kpi-box';
      box.setAttribute('data-crm-debt-kpi', k.key);
      const lbl = doc.createElement('div');
      lbl.className = 'ops-crm-kpi-lbl';
      lbl.textContent = k.label;
      const val = doc.createElement('div');
      val.className = 'ops-crm-kpi-val';
      val.textContent = k.value;
      box.append(lbl, val);
      kpiGrid.appendChild(box);
    }
    wrap.appendChild(kpiGrid);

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
      row.className = 'ops-crm-care-item';
      const title = doc.createElement('strong');
      title.textContent = String(item.orderCode || 'Khoản công nợ');
      const info = doc.createElement('div');
      const rem = Number(item.remainingDebtVnd ?? item.remainingReceivable ?? 0) || 0;
      info.textContent = `Tổng: ${formatVnd(item.totalReceivableVnd ?? item.totalReceivable ?? 0)} · Đã thu: ${formatVnd(item.actualReceivedVnd ?? item.actualReceived ?? 0)} · Còn lại: ${formatVnd(rem)}`;
      row.append(title, info);
      wrap.appendChild(row);
    }
    return wrap;
  }

  function renderDetailProfileTab(detail) {
    const p = detail.profile;
    const wrap = doc.createElement('div');
    wrap.setAttribute('data-crm-panel', 'profile');

    // Section 1: Core identity + Sales private alias + BirthDate (STRICTLY ZERO Giới tính field!)
    const sec1 = doc.createElement('div');
    sec1.className = 'ops-crm-section';
    const sec1Title = doc.createElement('h3');
    sec1Title.className = 'ops-crm-section-title';
    sec1Title.textContent = 'Thông tin định danh & Liên hệ';
    sec1.appendChild(sec1Title);

    const grid = doc.createElement('div');
    grid.className = 'ops-crm-field-grid';

    // Mã C/D/K
    const fCode = doc.createElement('div');
    const lCode = doc.createElement('span');
    lCode.className = 'ops-crm-field-lbl';
    lCode.textContent = 'Mã khách hàng (C/D/K)';
    const vCode = doc.createElement('div');
    vCode.setAttribute('data-crm-profile-code', p.profileCode);
    vCode.style.fontWeight = '800';
    vCode.textContent = p.profileCode || '---';
    fCode.append(lCode, vCode);

    // Tên chính thức
    const fOff = doc.createElement('div');
    const lOff = doc.createElement('span');
    lOff.className = 'ops-crm-field-lbl';
    lOff.textContent = 'Tên chính thức';
    const vOff = doc.createElement('div');
    vOff.setAttribute('data-crm-official-name', '1');
    vOff.textContent = p.officialName || '---';
    fOff.append(lOff, vOff);

    // Tên liên hệ riêng của Sales (aliasName)
    const fAlias = doc.createElement('div');
    const lAlias = doc.createElement('label');
    lAlias.className = 'ops-crm-field-lbl';
    lAlias.textContent = 'Tên liên hệ riêng của Sales';
    const aliasRow = doc.createElement('div');
    aliasRow.className = 'ops-crm-inline-row';
    const aliasInp = doc.createElement('input');
    aliasInp.type = 'text';
    aliasInp.className = 'ops-crm-input';
    aliasInp.setAttribute('data-crm-alias-input', '1');
    aliasInp.placeholder = 'Tên gợi nhớ riêng của bạn (không đổi tên gốc CTV)';
    aliasInp.value = p.aliasName || '';
    aliasInp.disabled = access.readOnly;
    aliasRow.appendChild(aliasInp);
    if (!access.readOnly) {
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
          toast('Đã lưu tên liên hệ riêng của bạn.', 'success');
          render();
        } catch (err) {
          toast(err?.message || 'Không thể lưu tên liên hệ.', 'error');
        }
      });
      aliasRow.appendChild(saveAliasBtn);
    }
    fAlias.append(lAlias, aliasRow);

    // Ngày sinh (NO Giới tính field!)
    const fBirth = doc.createElement('div');
    const lBirth = doc.createElement('label');
    lBirth.className = 'ops-crm-field-lbl';
    lBirth.textContent = 'Ngày sinh';
    const birthRow = doc.createElement('div');
    birthRow.className = 'ops-crm-inline-row';
    const birthInp = doc.createElement('input');
    birthInp.type = 'date';
    birthInp.className = 'ops-crm-input';
    birthInp.setAttribute('data-crm-birthdate-input', '1');
    birthInp.value = /^\d{4}-\d{2}-\d{2}$/.test(p.birthDate) ? p.birthDate : '';
    birthInp.disabled = access.readOnly;
    birthRow.appendChild(birthInp);
    if (!access.readOnly) {
      const saveBirthBtn = doc.createElement('button');
      saveBirthBtn.type = 'button';
      saveBirthBtn.className = 'ops-crm-btn ops-crm-btn-sm';
      saveBirthBtn.setAttribute('data-action', 'crm-save-birthdate');
      saveBirthBtn.textContent = 'Lưu';
      saveBirthBtn.addEventListener('click', async () => {
        const nextDob = birthInp.value.trim();
        try {
          if (typeof client.updateCrmCustomerProfile === 'function') {
            await client.updateCrmCustomerProfile(p.customerId, { birthDate: nextDob });
          }
          p.birthDate = nextDob;
          toast('Đã cập nhật Ngày sinh khách hàng.', 'success');
          render();
        } catch (err) {
          toast(err?.message || 'Không thể cập nhật Ngày sinh.', 'error');
        }
      });
      birthRow.appendChild(saveBirthBtn);
    }
    fBirth.append(lBirth, birthRow);

    grid.append(fCode, fOff, fAlias, fBirth);
    sec1.appendChild(grid);
    wrap.appendChild(sec1);

    // Section 2: Multi-phone list with Đã xác thực / Chưa xác thực badges
    const secPhones = doc.createElement('div');
    secPhones.className = 'ops-crm-section';
    const secPhonesTitle = doc.createElement('h3');
    secPhonesTitle.className = 'ops-crm-section-title';
    secPhonesTitle.textContent = `Danh sách số điện thoại (${p.phones.length})`;
    secPhones.appendChild(secPhonesTitle);

    if (!p.phones.length) {
      const noPh = doc.createElement('div');
      noPh.className = 'ops-crm-empty';
      noPh.textContent = 'Chưa có số điện thoại.';
      secPhones.appendChild(noPh);
    } else {
      for (const ph of p.phones) {
        const phRow = doc.createElement('div');
        phRow.className = 'ops-crm-phone-row';
        phRow.setAttribute('data-crm-phone-item', ph.digits || ph.raw);
        const num = doc.createElement('strong');
        num.textContent = ph.raw;
        const badge = doc.createElement('span');
        badge.className = `ops-crm-pill ${ph.verified ? 'ops-crm-pill-active' : 'ops-crm-pill-unverified'}`;
        badge.setAttribute('data-phone-verified', ph.verified ? 'true' : 'false');
        badge.textContent = ph.verified ? 'Đã xác thực' : 'Chưa xác thực';
        phRow.append(num, badge);
        secPhones.appendChild(phRow);
      }
    }

    if (!access.readOnly) {
      const addPhRow = doc.createElement('div');
      addPhRow.className = 'ops-crm-inline-row';
      addPhRow.style.marginTop = '8px';
      const addPhInp = doc.createElement('input');
      addPhInp.type = 'tel';
      addPhInp.className = 'ops-crm-input';
      addPhInp.setAttribute('data-crm-add-phone-input', '1');
      addPhInp.placeholder = 'Thêm số điện thoại phụ...';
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
      secPhones.appendChild(addPhRow);
    }
    wrap.appendChild(secPhones);

    // Section 3: CTV / Agency Account Status & Founder-ONLY Lock / Unlock button
    const secAcc = doc.createElement('div');
    secAcc.className = 'ops-crm-section';
    secAcc.setAttribute('data-crm-ctv-account-block', '1');
    const secAccTitle = doc.createElement('h3');
    secAccTitle.className = 'ops-crm-section-title';
    secAccTitle.textContent = 'Trạng thái tài khoản CTV / Đại lý';
    secAcc.appendChild(secAccTitle);

    const actInfo = getActivationBadgeInfo(p.activationStatus);
    const accRow = doc.createElement('div');
    accRow.className = 'ops-crm-card-top';
    const statusWrap = doc.createElement('div');
    const stPill = doc.createElement('span');
    stPill.className = `ops-crm-pill ${actInfo.cls}`;
    stPill.setAttribute('data-crm-activation-status', p.activationStatus);
    stPill.textContent = actInfo.label;
    statusWrap.appendChild(stPill);
    if (p.ctvUid) {
      const uidSpan = doc.createElement('span');
      uidSpan.style.marginLeft = '8px';
      uidSpan.style.fontSize = '12px';
      uidSpan.style.color = '#6B7280';
      uidSpan.textContent = `ID tài khoản: ${p.ctvUid}`;
      statusWrap.appendChild(uidSpan);
    }
    accRow.appendChild(statusWrap);

    // Lock / Unlock CTV Account button: STRICTLY Founder ONLY (access.canLockCtv === true)
    const isLocked = normalizeActivationStatus(p.activationStatus) === 'LOCKED';
    if (access.canLockCtv === true && (p.ctvUid || p.customerType === 'CTV' || p.customerType === 'AGENCY')) {
      const lockBtn = doc.createElement('button');
      lockBtn.type = 'button';
      lockBtn.className = isLocked ? 'ops-crm-btn ops-crm-btn-sm' : 'ops-crm-btn ops-crm-btn-danger ops-crm-btn-sm';
      lockBtn.setAttribute('data-action', 'crm-toggle-ctv-lock');
      lockBtn.textContent = isLocked ? 'Mở khóa tài khoản CTV' : 'Khóa tài khoản CTV';
      lockBtn.addEventListener('click', () => {
        state.lockConfirmOpen = !state.lockConfirmOpen;
        render();
      });
      accRow.appendChild(lockBtn);
    }
    secAcc.appendChild(accRow);

    if (access.canLockCtv === true && state.lockConfirmOpen) {
      const confirmBox = doc.createElement('div');
      confirmBox.className = 'ops-crm-lock-confirm';
      confirmBox.setAttribute('data-crm-lock-confirm', '1');
      const warn = doc.createElement('p');
      warn.style.margin = '0 0 8px';
      warn.style.fontSize = '12.5px';
      warn.style.color = '#991B1B';
      warn.textContent = isLocked
        ? 'Xác nhận mở khóa để tài khoản CTV có thể đăng nhập lại vào Cổng CTV.'
        : 'Cảnh báo: Khóa tài khoản CTV sẽ thu hồi phiên đăng nhập tức thì trên mọi thiết bị (đá phiên tức thì) và chặn đăng nhập lại.';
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
    return wrap;
  }

  function renderDetailCareTab(detail) {
    const p = detail.profile;
    const wrap = doc.createElement('div');
    wrap.setAttribute('data-crm-panel', 'care');

    // Top action bar: + CSKH button
    const topAct = doc.createElement('div');
    topAct.className = 'ops-crm-card-top';
    topAct.style.marginBottom = '10px';
    const topLbl = doc.createElement('strong');
    topLbl.style.color = '#0B3D2E';
    topLbl.textContent = 'Chăm sóc khách hàng (CSKH)';
    topAct.appendChild(topLbl);
    if (!access.readOnly) {
      const openCareBtn = doc.createElement('button');
      openCareBtn.type = 'button';
      openCareBtn.className = 'ops-crm-btn ops-crm-btn-primary ops-crm-btn-sm';
      openCareBtn.setAttribute('data-action', 'crm-open-care-form');
      openCareBtn.textContent = state.careFormOpen ? 'Đóng form CSKH' : '+ CSKH';
      openCareBtn.addEventListener('click', () => {
        state.careFormOpen = !state.careFormOpen;
        if (!state.careFormOpen) state.careReminderOn = false;
        render();
      });
      topAct.appendChild(openCareBtn);
    }
    wrap.appendChild(topAct);

    // Form + CSKH (Date/Time shown ONLY when Đặt lịch nhắc toggle is ON)
    if (state.careFormOpen && !access.readOnly) {
      const form = doc.createElement('form');
      form.className = 'ops-crm-care-form';
      form.setAttribute('data-crm-care-form', '1');

      const typeLbl = doc.createElement('label');
      typeLbl.className = 'ops-crm-field-lbl';
      typeLbl.textContent = 'Hình thức chăm sóc';
      const typeSel = doc.createElement('select');
      typeSel.className = 'ops-crm-select';
      typeSel.setAttribute('data-crm-care-type', '1');
      const careTypeOptions = [
        { value: 'call', label: 'Gọi điện' },
        { value: 'zalo', label: 'Nhắn Zalo' },
        { value: 'email', label: 'Gửi email' },
        { value: 'meeting', label: 'Gặp trực tiếp' },
        { value: 'birthday', label: 'Chúc sinh nhật' },
        { value: 'debt_follow_up', label: 'Nhắc công nợ' },
        { value: 'other', label: 'Khác' }
      ];
      for (const optDef of careTypeOptions) {
        const o = doc.createElement('option');
        o.value = optDef.value;
        o.textContent = optDef.label;
        typeSel.appendChild(o);
      }

      const noteLbl = doc.createElement('label');
      noteLbl.className = 'ops-crm-field-lbl';
      noteLbl.style.marginTop = '8px';
      noteLbl.textContent = 'Nội dung chăm sóc';
      const noteTa = doc.createElement('textarea');
      noteTa.className = 'ops-crm-textarea';
      noteTa.rows = 3;
      noteTa.setAttribute('data-crm-care-note', '1');
      noteTa.placeholder = 'Ghi nhận nội dung trao đổi hoặc lịch chăm sóc tiếp theo...';

      const toggleLbl = doc.createElement('label');
      toggleLbl.className = 'ops-crm-toggle-row';
      const toggleChk = doc.createElement('input');
      toggleChk.type = 'checkbox';
      toggleChk.setAttribute('data-crm-care-reminder-toggle', '1');
      toggleChk.checked = state.careReminderOn;
      const toggleSpan = doc.createElement('span');
      toggleSpan.textContent = 'Đặt lịch nhắc';
      toggleLbl.append(toggleChk, toggleSpan);

      // Date & Time block: hidden when toggle is OFF, visible ONLY when toggle is ON
      const reminderBox = doc.createElement('div');
      reminderBox.className = 'ops-crm-field-grid';
      reminderBox.setAttribute('data-crm-care-reminder-fields', '1');
      reminderBox.hidden = !state.careReminderOn;

      const dWrap = doc.createElement('div');
      const dLbl = doc.createElement('label');
      dLbl.className = 'ops-crm-field-lbl';
      dLbl.textContent = 'Ngày nhắc';
      const dInp = doc.createElement('input');
      dInp.type = 'date';
      dInp.className = 'ops-crm-input';
      dInp.setAttribute('data-crm-care-reminder-date', '1');
      dWrap.append(dLbl, dInp);

      const tWrap = doc.createElement('div');
      const tLbl = doc.createElement('label');
      tLbl.className = 'ops-crm-field-lbl';
      tLbl.textContent = 'Giờ nhắc';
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
      actRow.className = 'ops-crm-inline-row';
      actRow.style.marginTop = '10px';
      const submitBtn = doc.createElement('button');
      submitBtn.type = 'submit';
      submitBtn.className = 'ops-crm-btn ops-crm-btn-primary ops-crm-btn-sm';
      submitBtn.setAttribute('data-action', 'crm-submit-care');
      submitBtn.textContent = 'Lưu CSKH';
      const cancelBtn = doc.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'ops-crm-btn ops-crm-btn-sm';
      cancelBtn.textContent = 'Hủy';
      cancelBtn.addEventListener('click', () => {
        state.careFormOpen = false;
        state.careReminderOn = false;
        render();
      });
      actRow.append(submitBtn, cancelBtn);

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
        const payload = {
          careType: typeSel.value,
          note,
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

      form.append(typeLbl, typeSel, noteLbl, noteTa, toggleLbl, reminderBox, actRow);
      wrap.appendChild(form);
    }

    // Block 1: Lịch chăm sóc
    const secSched = doc.createElement('div');
    secSched.className = 'ops-crm-section';
    secSched.setAttribute('data-crm-care-schedules', '1');
    const secSchedTitle = doc.createElement('h3');
    secSchedTitle.className = 'ops-crm-section-title';
    secSchedTitle.textContent = `Lịch chăm sóc (${detail.careSchedules.length})`;
    secSched.appendChild(secSchedTitle);
    if (!detail.careSchedules.length) {
      const emp = doc.createElement('div');
      emp.className = 'ops-crm-empty';
      emp.textContent = 'Chưa có lịch hẹn chăm sóc nào.';
      secSched.appendChild(emp);
    } else {
      for (const sc of detail.careSchedules) {
        const item = doc.createElement('div');
        item.className = 'ops-crm-care-item';
        const head = doc.createElement('strong');
        head.textContent = `${sc.careType || 'Nhắc lịch'} · ${formatDateVi(sc.reminderAt)}`;
        const body = doc.createElement('div');
        body.textContent = String(sc.note || '');
        item.append(head, body);
        secSched.appendChild(item);
      }
    }
    wrap.appendChild(secSched);

    // Block 2: Lịch sử chăm sóc
    const secHist = doc.createElement('div');
    secHist.className = 'ops-crm-section';
    secHist.setAttribute('data-crm-care-history', '1');
    const secHistTitle = doc.createElement('h3');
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
        const item = doc.createElement('div');
        item.className = 'ops-crm-care-item';
        const head = doc.createElement('div');
        head.className = 'ops-crm-card-top';
        const typeEl = doc.createElement('strong');
        typeEl.textContent = String(lg.careType || 'CSKH');
        const dtEl = doc.createElement('span');
        dtEl.style.fontSize = '11.5px';
        dtEl.style.color = '#6B7280';
        dtEl.textContent = [lg.salesName, formatDateVi(lg.createdAt)].filter(Boolean).join(' · ');
        head.append(typeEl, dtEl);
        const body = doc.createElement('div');
        body.textContent = String(lg.note || '');
        item.append(head, body);
        secHist.appendChild(item);
      }
    }
    wrap.appendChild(secHist);

    // Block 3: Gợi ý chăm sóc nội bộ (real data only, explicit no-auto-messaging disclaimer)
    const secSug = doc.createElement('div');
    secSug.className = 'ops-crm-section';
    secSug.setAttribute('data-crm-care-suggestions', '1');
    const secSugTitle = doc.createElement('h3');
    secSugTitle.className = 'ops-crm-section-title';
    secSugTitle.textContent = 'Gợi ý chăm sóc nội bộ';
    secSug.appendChild(secSugTitle);

    const notice = doc.createElement('div');
    notice.className = 'ops-crm-notice-internal';
    notice.setAttribute('data-crm-internal-only-notice', '1');
    notice.textContent = CRM_INTERNAL_SUGGESTION_NOTICE_VI;
    secSug.appendChild(notice);

    const suggestions = buildInternalCareSuggestions(p, detail.debts, detail.careSuggestions);
    if (!suggestions.length) {
      const emp = doc.createElement('div');
      emp.className = 'ops-crm-empty';
      emp.textContent = 'Hiện chưa có gợi ý chăm sóc cần lưu ý từ dữ liệu hồ sơ.';
      secSug.appendChild(emp);
    } else {
      for (const sug of suggestions) {
        const item = doc.createElement('div');
        item.className = 'ops-crm-care-item';
        item.setAttribute('data-crm-suggestion-code', sug.code);
        const t = doc.createElement('strong');
        t.textContent = sug.title;
        const d = doc.createElement('div');
        d.textContent = sug.detail;
        item.append(t, d);
        secSug.appendChild(item);
      }
    }
    wrap.appendChild(secSug);

    return wrap;
  }

  function renderDetailView() {
    const panel = doc.createElement('div');
    panel.className = 'ops-crm-detail';
    panel.setAttribute('data-crm-detail-panel', '1');

    const head = doc.createElement('div');
    head.className = 'ops-crm-detail-head';

    const backBtn = doc.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'ops-crm-btn ops-crm-btn-sm';
    backBtn.setAttribute('data-action', 'crm-back-list');
    backBtn.textContent = 'Quay lại danh sách';
    backBtn.addEventListener('click', () => {
      state.selectedCustomerId = '';
      state.detail = null;
      state.careFormOpen = false;
      state.careReminderOn = false;
      state.lockConfirmOpen = false;
      render();
    });

    const p = state.detail?.profile;
    const titleWrap = doc.createElement('div');
    titleWrap.className = 'ops-crm-card-ident';
    const codeBadge = doc.createElement('span');
    codeBadge.className = 'ops-crm-code-badge';
    codeBadge.textContent = p?.profileCode || '---';
    const nameEl = doc.createElement('strong');
    nameEl.style.fontSize = '15px';
    nameEl.textContent = p?.displayName || 'Đang tải hồ sơ...';
    titleWrap.append(codeBadge, nameEl);

    head.append(backBtn, titleWrap);
    panel.appendChild(head);

    if (state.loadingDetail || !state.detail) {
      const loading = doc.createElement('div');
      loading.className = 'ops-crm-empty';
      loading.textContent = 'Đang tải chi tiết khách hàng...';
      panel.appendChild(loading);
      return panel;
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
    feedback.className = 'ops-crm-notice-internal';
    feedback.hidden = true;

    const addField = (labelText, inputEl) => {
      const wrap = doc.createElement('div');
      wrap.style.marginBottom = '9px';
      const lbl = doc.createElement('label');
      lbl.className = 'ops-crm-field-lbl';
      lbl.textContent = labelText;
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

    const sourceInp = doc.createElement('input');
    sourceInp.type = 'text';
    sourceInp.className = 'ops-crm-input';
    sourceInp.setAttribute('data-crm-new-source', '1');
    sourceInp.placeholder = 'Nguồn khách (Website, Zalo, Giới thiệu...)';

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
      if (!nameVal) {
        feedback.hidden = false;
        feedback.textContent = 'Vui lòng nhập tên khách hàng.';
        return;
      }
      submitBtn.disabled = true;
      try {
        const res = typeof client.createCrmCustomer === 'function'
          ? await client.createCrmCustomer({
            customerType: typeSel.value,
            defaultGuestRepName: nameVal,
            aliasName: nameVal,
            phone: phoneVal,
            sourceLabel: sourceInp.value.trim(),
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
      addField('Loại khách', typeSel),
      addField('Tên khách hàng / Tên liên hệ', nameInp),
      addField('Số điện thoại', phoneInp),
      addField('Nguồn khách', sourceInp),
      addField('Ngày sinh', birthInp),
      submitBtn
    );

    modal.append(head, form);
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
      root.appendChild(renderToolbarAndFilters());
      listContainerEl = doc.createElement('div');
      listContainerEl.setAttribute('data-crm-list-host', '1');
      root.appendChild(listContainerEl);
      renderCustomerListInto(listContainerEl);
    }

    if (state.addModalOpen) {
      root.appendChild(renderAddCustomerModal());
    }
  }

  render();
  await loadList();
  if (!destroyed && state.selectedCustomerId) {
    await openCustomerDetail(state.selectedCustomerId);
  }

  return function destroy() {
    destroyed = true;
  };
}
