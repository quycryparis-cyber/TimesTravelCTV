/**
 * Times Travel CTV v6.8.1 — Shared Schema, Validators, Email Builders & Index Encoders for Khu lam viec (ops_*)
 * Pure zero-dependency ES module shared across Cloudflare Edge Functions & Node tests.
 */

import {
  MAX_RAW_SIGNATURE_HTML_CHARS,
  MAX_CLEAN_SIGNATURE_HTML_CHARS,
  sanitizeEmailSignatureHtmlWithMeta,
  sanitizeEmailSignatureHtml,
  buildTwoColSignatureTemplate
} from '../../src/utils/EmailSignatureSanitizer.js';
import {
  ATTENDANCE_OFFICES,
  ATTENDANCE_OFFICE_LABELS,
  ATTENDANCE_OFFICE_CODE_MAP,
  ATTENDANCE_VIEW_SCOPES,
  ATTENDANCE_CODES,
  ATTENDANCE_OVERTIME_VALUES,
  COMPANY_EVENT_TYPES,
  ATTENDANCE_ERROR_CODES,
  normalizeAttendanceViewScope,
  normalizeAttendanceOfficeCode,
  normalizeAttendanceMarkOfficeCode,
  normalizeCostCenterOfficeCode,
  canAccessAttendanceModuleStrict,
  canEditDutyScheduleStrict,
  canMarkOfficeAttendanceStrict,
  canReconcileAttendanceStrict,
  canCloseAttendanceStrict,
  canAdjustAnnualLeaveStrict,
  canViewCompanyPayrollStrict,
  canManagePayrollRulesStrict,
  canDraftPayrollStrict,
  canClosePayrollStrict,
  canViewPersonalPayslipStrict,
  canViewOwnPayslipStrict,
  resolveAttendanceTabsForActor
} from './opsAttendanceCore.js';

export {
  MAX_RAW_SIGNATURE_HTML_CHARS,
  MAX_CLEAN_SIGNATURE_HTML_CHARS,
  sanitizeEmailSignatureHtmlWithMeta,
  sanitizeEmailSignatureHtml,
  buildTwoColSignatureTemplate,
  ATTENDANCE_OFFICES,
  ATTENDANCE_OFFICE_LABELS,
  ATTENDANCE_OFFICE_CODE_MAP,
  ATTENDANCE_VIEW_SCOPES,
  ATTENDANCE_CODES,
  ATTENDANCE_OVERTIME_VALUES,
  COMPANY_EVENT_TYPES,
  ATTENDANCE_ERROR_CODES,
  normalizeAttendanceViewScope,
  normalizeAttendanceOfficeCode,
  normalizeAttendanceMarkOfficeCode,
  normalizeCostCenterOfficeCode,
  canAccessAttendanceModuleStrict,
  canEditDutyScheduleStrict,
  canMarkOfficeAttendanceStrict,
  canReconcileAttendanceStrict,
  canCloseAttendanceStrict,
  canAdjustAnnualLeaveStrict,
  canViewCompanyPayrollStrict,
  canManagePayrollRulesStrict,
  canDraftPayrollStrict,
  canClosePayrollStrict,
  canViewPersonalPayslipStrict,
  canViewOwnPayslipStrict,
  resolveAttendanceTabsForActor
};

export const OPS_CONSTANTS = Object.freeze({
  MAX_ORDERS_PER_SHARD_PART: 1000,
  ACTIVE_BUCKETS_COUNT: 4,
  MAX_RECONCILE_ORDERS_PER_CALL: 10,
  MAX_INLINE_CTV_LOYALTY_GROUPS: 4,
  MAX_EMAIL_SYNC_THREADS: 8,
  MAX_GAS_POLL_THREADS: 4,
  MAX_UNC_BYTES: 4 * 1024 * 1024,
  UNC_REMINDER_HOURS: Object.freeze([24, 2]),
  GRACE_PERIOD_SEC: 24 * 3600
});

export const OPS_COLLECTIONS = Object.freeze({
  COUNTERS: 'ops_counters',
  SUPPLIERS: 'ops_suppliers',
  FACILITIES: 'ops_facilities',
  CUSTOMERS: 'ops_customers',
  CUSTOMER_SALES_LINKS: 'ops_customer_sales_links',
  CUSTOMER_CARE_LOGS: 'ops_customer_care_logs',
  ORDERS: 'ops_orders',
  ORDER_ITEMS: 'ops_order_items',
  EMAIL_THREADS: 'ops_email_threads',
  OUTBOUND_OUTBOX: 'ops_outbound_outbox',
  AUDIT_LOGS: 'ops_audit_logs',
  BANK_TRANSACTIONS: 'ops_bank_transactions',
  PAYMENT_ALLOCATIONS: 'ops_payment_allocations',
  VOUCHERS_CASH: 'ops_vouchers_cash',
  DISBURSEMENT_PROPOSALS: 'ops_disbursement_proposals',
  INVOICE_REQUESTS: 'ops_invoice_requests',
  COMMISSIONS: 'ops_commissions',
  ORDER_INDEX: 'ops_order_index',
  SYSTEM_CONFIG: 'ops_system_config',
  MAIL_CREDENTIALS: 'ops_mail_credentials',
  IDEMPOTENCY: 'ops_idempotency',
  SUPPLIER_COMMITS: 'ops_supplier_commits',
  KPI_TARGETS: 'ops_kpi_targets',
  OPERATING_CLOSURES: 'ops_operating_closures',
  STAFF_PROFILES: 'ops_staff_profiles',
  STAFF_IDENTITY_MAPPING: 'ops_staff_identity_mapping',
  ACCOUNT_LOCKS: 'ops_account_locks',
  DELETE_REQUESTS: 'ops_delete_requests',
  SENDER_RECIPIENT_HISTORY: 'ops_sender_recipient_history',
  ORDER_COMMENTS: 'ops_order_comments',
  NOTIFICATIONS: 'ops_notifications',
  FUND_LEDGERS: 'ops_fund_ledgers',
  RECONCILE_REVIEW_QUEUE: 'ops_reconcile_review_queue',
  COMMISSION_POLICIES: 'ops_commission_policies',
  COMMISSION_POLICIES_PRIVATE: 'ops_commission_policies_private',
  COMMISSION_CLOSURES: 'ops_commission_closures',
  COMMISSION_ADJUSTMENTS: 'ops_commission_adjustments',
  KPI_SHEET_SYNC_LOGS: 'ops_kpi_sheet_sync_logs',
  PILOT_SHEET_MIRRORS: 'ops_pilot_sheet_mirrors',
  LOOKUP_INDEX: 'ops_lookup_index',
  SALES_POINTS_LEDGER: 'ops_sales_points_ledger',
  SALES_POINTS_SUMMARY: 'ops_sales_points_summary',
  SALES_POINTS_PAYOUTS: 'ops_sales_points_payouts',
  VOUCHER_CAMPAIGNS: 'ops_voucher_campaigns',
  CTV_VOUCHERS: 'ctv_vouchers',
  VOUCHER_HOLDS: 'voucher_holds',
  DEAL_PROGRAMS: 'ops_deal_programs',
  ALLOTMENT_SPLITS: 'ops_allotment_splits',
  ALLOTMENT_NIGHTS: 'ops_allotment_nights',
  ALLOTMENT_EVENTS: 'ops_allotment_events',
  QR_WEBHOOK_EVENTS: 'ops_qr_webhook_events',
  TEST_CLEANUP_BACKUPS: 'ops_test_cleanup_backups',
  OPS_PILOT_CTV_REQUESTS: 'ops_pilot_ctv_requests',
  PILOT_CTV_REQUESTS: 'ops_pilot_ctv_requests',
  PUSH_DEVICES: 'ops_push_devices',
  PUSH_DELIVERIES: 'ops_push_deliveries',
  AGKK_LEDGER: 'ops_agkk_fund_ledger',
  // v6.11.92 (Thẻ 37 — Wave 0): 8 new collections for Duty Schedule, Attendance, Leave & Payroll/Insurance
  DUTY_SCHEDULES: 'ops_duty_schedules',
  ATTENDANCE_MONTHS: 'ops_attendance_months',
  ATTENDANCE_REQUESTS: 'ops_attendance_requests',
  ATTENDANCE_CLOSURES: 'ops_attendance_closures',
  LEAVE_LEDGERS: 'ops_leave_ledgers',
  PAYROLL_RULES: 'ops_payroll_rules',
  PAYROLL_RUNS: 'ops_payroll_runs',
  PAYROLL_OBLIGATIONS: 'ops_payroll_obligations',
  OPS_DUTY_SCHEDULES: 'ops_duty_schedules',
  OPS_ATTENDANCE_MONTHS: 'ops_attendance_months',
  OPS_ATTENDANCE_REQUESTS: 'ops_attendance_requests',
  OPS_ATTENDANCE_CLOSURES: 'ops_attendance_closures',
  OPS_LEAVE_LEDGERS: 'ops_leave_ledgers',
  OPS_PAYROLL_RULES: 'ops_payroll_rules',
  OPS_PAYROLL_RUNS: 'ops_payroll_runs',
  OPS_PAYROLL_OBLIGATIONS: 'ops_payroll_obligations'
});

// v6.11.93 (Thẻ 37 — 5/5 EXT hoàn tất): 3 independent Live Safety Gates on ops_system_config/default
// - attendanceEnabledLive: default true on Live (3-second rollback via ops_system_config/default = false)
// - payrollEnabledLive: default true on Live (EXT1 CH:CL 90 cols + EXT4 GAS + EXT5 Rules live)
// - booking2026SheetWritebackLive: default true on Live (EXT2 41 cols AN:AO + Protected Range + EXT4 GAS live)
export const OPS_LIVE_SAFETY_GATE_DEFAULTS = Object.freeze({
  attendanceEnabledLive: true,
  payrollEnabledLive: true,
  booking2026SheetWritebackLive: true
});

export const DEFAULT_LIVE_SAFETY_GATES = OPS_LIVE_SAFETY_GATE_DEFAULTS;

export function resolveLiveSafetyGates(configDoc = {}, activeDataEnv = 'pilot') {
  const d = configDoc && typeof configDoc === 'object' ? configDoc : {};
  const env = String(activeDataEnv || d.activeDataEnv || 'pilot').trim().toLowerCase() === 'live' ? 'live' : 'pilot';
  const attendanceEnabledLive = d.attendanceEnabledLive !== false;
  const payrollEnabledLive = d.payrollEnabledLive !== false;
  const booking2026SheetWritebackLive = d.booking2026SheetWritebackLive !== false;
  return {
    attendanceEnabledLive,
    attendanceEnabledEffective: env === 'pilot' || attendanceEnabledLive,
    payrollEnabledLive,
    payrollEnabledEffective: env === 'pilot' || payrollEnabledLive,
    booking2026SheetWritebackLive,
    booking2026SheetWritebackEffective: env === 'pilot' || booking2026SheetWritebackLive
  };
}

export const FORBIDDEN_PRICE_SHEET_SHA256 = '7d4eb14915a5a1eb9c1d5cb932ca838c5b98a93ab17d8f73ac3c3cf560c7921a';

export function buildCommentDocId(orderCode, seq) {
  const code = cleanOpsDocId(String(orderCode || '').trim().toUpperCase(), 48);
  const n = Math.max(1, Math.floor(Number(seq) || 1));
  return `CMT-${code}-${String(n).padStart(3, '0')}`;
}

export function buildSenderHistoryDocId(dataEnv, salesEmail, supplierCode) {
  const env = dataEnv === 'live' ? 'live' : 'pilot';
  const emailKey = cleanOpsDocId(String(salesEmail || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_'), 64);
  const supKey = cleanOpsDocId(String(supplierCode || '').trim().toUpperCase(), 24);
  return `${env}__${emailKey}__${supKey}`;
}

export function formatPendingReceiptCode(seq) {
  const n = Math.max(1, Math.floor(Number(seq) || 1));
  return `PTC${String(n).padStart(4, '0')}`;
}

export function formatCanonicalTxCode(seq) {
  const n = Math.max(1, Math.floor(Number(seq) || 1));
  return `GD${String(n).padStart(4, '0')}`;
}

export function formatFundTransferCode(seq) {
  const n = Math.max(1, Math.floor(Number(seq) || 1));
  return `CQ${String(n).padStart(4, '0')}`;
}

export const SUPPLIER_TYPE_PREFIXES = Object.freeze({
  hotel: 'KS',
  car: 'XE',
  ticket: 'VE',
  flight: 'MB',
  landtour: 'LT',
  restaurant: 'KHAC',
  other: 'KHAC'
});

export function prefixForSupplierType(serviceType) {
  const key = String(serviceType || 'hotel').trim().toLowerCase();
  return SUPPLIER_TYPE_PREFIXES[key] || SUPPLIER_TYPE_PREFIXES.other;
}

export function formatSupplierCodeByType(serviceType, seq) {
  const prefix = prefixForSupplierType(serviceType);
  const num = Math.max(1, Math.floor(Number(seq) || 1));
  return `${prefix}${String(num).padStart(4, '0')}`;
}

export function isValidSupplierCodeV684(raw) {
  return /^(?:KS|XE|VE|MB|LT|KHAC)\d{4,8}$/.test(String(raw || '').trim().toUpperCase());
}

export function isValidSupplierCodeT30(raw) {
  return /^(?:KS\d{4,8}|VE\d{3,8}|VMB\d{2,8}|XE\d{2,8}|NH\d{2,8}|TOUR\d{3,8}|DT\d{2,8}|TT\d{2,8})$/.test(
    String(raw || '').trim().toUpperCase()
  );
}

export function isLegacyOrCanonicalSupplierCode(raw) {
  const s = String(raw || '').trim().toUpperCase();
  if (!s) return false;
  if (isValidSupplierCodeT30(s)) return true;
  if (isValidSupplierCodeV684(s)) return true;
  return /^NCC[-_]?[A-Z0-9]{2,12}$/.test(s);
}

export const STAFF_ID_CANONICAL_RE = /^NV\d{3,}$/;

export function normalizeCanonicalStaffId(raw) {
  const s = String(raw || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!s || s.includes('@')) return '';
  return STAFF_ID_CANONICAL_RE.test(s) ? s : '';
}

export function isCanonicalStaffId(raw) {
  return Boolean(normalizeCanonicalStaffId(raw));
}

export const SUPPLIER_FUND_GROUP_KEYS = Object.freeze(['commit', 'voucher', 'top_account', 'quy_om']);
export const SUPPLIER_PUBLIC_COMMIT_VOUCHER_GROUPS = Object.freeze(['commit', 'voucher', 'top_account']);
export const OPS_NIGHT_DATE_BASIS = Object.freeze(['check_in', 'check_out', 'booking_date']);
export const OPS_NIGHT_PERIOD_MODES = Object.freeze(['all_year', 'month', 'quarter']);

export function normalizeFundGroupTokenV6820(raw) {
  const s = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .trim()
    .toLowerCase()
    .replace(/[\s/-]+/g, '_');
  if (!s) return '';
  if (s === 'commit') return 'commit';
  if (s === 'voucher') return 'voucher';
  if (s === 'top_account' || s === 'topaccount' || s === 'top_acc' || s === 'topacc') return 'top_account';
  if (s === 'quy_om' || s === 'quyom' || s === 'allotment' || s === 'lock') return 'quy_om';
  if (s === 'commit_voucher' || s === 'commitvoucher') return 'commit_voucher';
  return '';
}

export function normalizeSupplierFundGroupsV6820(raw = {}, opts = {}) {
  const explicit = new Set();
  let sawLegacyCombined = false;
  const list = Array.isArray(raw)
    ? raw
    : (Array.isArray(raw?.fundGroups) ? raw.fundGroups : []);

  for (const item of list) {
    const tok = normalizeFundGroupTokenV6820(item);
    if (tok === 'commit_voucher') sawLegacyCombined = true;
    else if (SUPPLIER_FUND_GROUP_KEYS.includes(tok)) explicit.add(tok);
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    if (raw.hasCommit === true || raw.fundCommit === true) explicit.add('commit');
    if (raw.hasVoucher === true || raw.fundVoucher === true) explicit.add('voucher');
    if (raw.hasTopAccount === true || raw.fundTopAccount === true) explicit.add('top_account');
    if (raw.hasQuyOm === true || raw.fundQuyOm === true) explicit.add('quy_om');
    if (raw.hasCommitVoucher === true && !explicit.has('commit') && !explicit.has('voucher') && !explicit.has('top_account')) {
      sawLegacyCombined = true;
    }
    if (raw.legacyCommitVoucherPending === true) sawLegacyCombined = true;
  }
  if (opts.legacyCommitVoucher === true) sawLegacyCombined = true;

  const ordered = SUPPLIER_FUND_GROUP_KEYS.filter((k) => explicit.has(k));
  const hasExplicitPublicGroup = SUPPLIER_PUBLIC_COMMIT_VOUCHER_GROUPS.some((k) => explicit.has(k));
  // 5.3 A (modified by client): NEVER fake-assign Commit/Voucher/Top Account for ambiguous legacy entries;
  // keep legacyCommitVoucherPending=true so old catalog items are not reset until reviewed!
  const legacyCommitVoucherPending = Boolean(
    opts.preserveLegacyPending !== false && sawLegacyCombined && !hasExplicitPublicGroup
  );
  return {
    fundGroups: ordered,
    hasCommit: explicit.has('commit'),
    hasVoucher: explicit.has('voucher'),
    hasTopAccount: explicit.has('top_account'),
    hasQuyOm: explicit.has('quy_om'),
    hasCommitVoucher: hasExplicitPublicGroup || legacyCommitVoucherPending,
    legacyCommitVoucherPending
  };
}

export function matchesSupplierFundGroupFilter(supplier = {}, selectedFilters = []) {
  const filters = (Array.isArray(selectedFilters) ? selectedFilters : [selectedFilters])
    .map((f) => normalizeFundGroupTokenV6820(f))
    .filter(Boolean);
  if (!filters.length) return true;
  const norm = normalizeSupplierFundGroupsV6820(supplier);
  return filters.some((f) => {
    if (f === 'commit_voucher') {
      return norm.hasCommit || norm.hasVoucher || norm.hasTopAccount || norm.legacyCommitVoucherPending;
    }
    return norm.fundGroups.includes(f);
  });
}

export const OPS_CANONICAL_BRANCH_CODES = Object.freeze(['HQ', 'VPHN', 'VPĐN', 'VPPT', 'VPHCM', 'ONLINE']);

export const OPS_BRANCH_LABELS = Object.freeze({
  HQ: 'Trụ sở',
  VPHN: 'VP Hà Nội',
  'VPĐN': 'VP Đà Nẵng',
  VPPT: 'VP Phú Thọ',
  VPHCM: 'VP Hồ Chí Minh',
  ONLINE: 'Online'
});

export const OPS_CANONICAL_BRANCHES = Object.freeze([
  Object.freeze({ code: 'HQ', label: 'Trụ sở' }),
  Object.freeze({ code: 'VPHN', label: 'VP Hà Nội' }),
  Object.freeze({ code: 'VPĐN', label: 'VP Đà Nẵng' }),
  Object.freeze({ code: 'VPPT', label: 'VP Phú Thọ' }),
  Object.freeze({ code: 'VPHCM', label: 'VP Hồ Chí Minh' }),
  Object.freeze({ code: 'ONLINE', label: 'Online' })
]);

export function formatCanonicalBranchCode(rawBranch) {
  const raw = sanitizeOpsText(rawBranch || '', 60);
  if (!raw) return '';
  const folded = raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toUpperCase().replace(/[^A-Z0-9]/g, '');
  // Strictly keep ONLINE separate from HQ (Trụ sở)
  if (folded === 'ONLINE' || folded === 'ONL' || folded === 'VPONLINE') return 'ONLINE';
  if (folded === 'HQ' || folded === 'HO' || folded === 'HEADOFFICE' || folded === 'TRUSO' || folded.includes('TRUSO')) return 'HQ';
  if (folded === 'VPDN' || folded === 'DN' || folded.includes('DANANG')) return 'VPĐN';
  if (folded === 'VPPT' || folded === 'PT' || folded.includes('PHUTHO') || folded.includes('VIETTRI')) return 'VPPT';
  if (folded === 'VPHN' || folded === 'HN' || folded.includes('HANOI')) return 'VPHN';
  if (folded === 'VPHCM' || folded === 'HCM' || folded === 'TPHCM' || folded.includes('HOCHIMINH') || folded.includes('SAIGON')) return 'VPHCM';
  return raw.toUpperCase();
}

/**
 * Recognizes a Sheet section-header row whose label begins with "VP..." / "Văn phòng..." / "Chi nhánh..." / "Trụ sở..."
 * (e.g. "VP PHÚ THỌ", "VP ĐÀ NẴNG", "VP HÀ NỘI", "VP HỒ CHÍ MINH") so every staff row beneath inherits that office.
 * Returns null for normal staff rows (e.g. containing emails or numeric STT + staff name).
 */
export function detectOfficeSectionHeader(rowOrObj) {
  let candidates = [];
  if (Array.isArray(rowOrObj)) {
    const nonEmpty = rowOrObj
      .map((c) => sanitizeOpsText(c ?? '', 80))
      .filter(Boolean);
    if (nonEmpty.length === 0 || nonEmpty.length > 3) return null;
    if (nonEmpty.some((c) => c.includes('@') || /^\d{9,12}$/.test(c.replace(/\D/g, '')))) return null;
    if (nonEmpty.length >= 2 && /^\d+$/.test(nonEmpty[0])) return null;
    candidates = nonEmpty;
  } else if (rowOrObj && typeof rowOrObj === 'object') {
    const emailFields = [rowOrObj.email, rowOrObj.workEmail, rowOrObj.loginEmail, rowOrObj.companyEmail];
    if (emailFields.some((e) => String(e || '').includes('@'))) return null;
    const rawText = sanitizeOpsText(
      rowOrObj.sectionHeader || rowOrObj.fullName || rowOrObj.name || rowOrObj.staffId || rowOrObj.branch || rowOrObj.office || '',
      80
    );
    if (!rawText) return null;
    candidates = [rawText];
  } else if (typeof rowOrObj === 'string') {
    const clean = sanitizeOpsText(rowOrObj, 80);
    if (!clean || clean.includes('@')) return null;
    candidates = [clean];
  }

  for (const text of candidates) {
    const folded = text
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[đĐ]/g, 'd')
      .toUpperCase()
      .replace(/\s+/g, ' ')
      .trim();
    if (/^(VP|VAN\s*PHONG|CHI\s*NHANH|TRU\s*SO|LAM\s*ONLINE|ONLINE)(\b|\s|:|-|$)/.test(folded)) {
      const code = formatCanonicalBranchCode(folded.includes('ONLINE') ? 'ONLINE' : text);
      if (code) {
        return {
          branchCode: code,
          branchLabel: OPS_BRANCH_LABELS[code] || text,
          rawHeader: text
        };
      }
    }
  }
  return null;
}

export function formatBranchDisplayLabel(rawBranch) {
  const code = formatCanonicalBranchCode(rawBranch);
  if (!code) return '';
  return OPS_BRANCH_LABELS[code] || code;
}

export function getVnDateParts(nowMs = Date.now()) {
  const vnDate = new Date(Number(nowMs || Date.now()) + 7 * 3600_000);
  const yyyy = vnDate.getUTCFullYear();
  const mm = String(vnDate.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(vnDate.getUTCDate()).padStart(2, '0');
  return {
    yyyy,
    yy: String(yyyy).slice(-2),
    mm,
    dd,
    ym: `${yyyy}-${mm}`,
    isoDate: `${yyyy}-${mm}-${dd}`
  };
}

export function formatBookingOrderCode(seq, yy) {
  const n = Math.max(1, Math.floor(Number(seq) || 1));
  const yearSuffix = String(yy || getVnDateParts().yy).slice(-2).padStart(2, '0');
  return `TIMESBK${String(n).padStart(2, '0')}${yearSuffix}`;
}

export function buildVatDocId(orderCode) {
  return `VAT-${cleanOpsDocId(String(orderCode || '').trim().toUpperCase(), 64)}`;
}

export function buildCommissionDocId(orderCode) {
  return `HH-${cleanOpsDocId(String(orderCode || '').trim().toUpperCase(), 64)}`;
}

export function buildDeleteRequestDocId(orderCode) {
  return `DEL-${cleanOpsDocId(String(orderCode || '').trim().toUpperCase(), 64)}`;
}

export function formatStaffInternalId(seq) {
  const n = Math.max(1, Math.floor(Number(seq) || 1));
  return `NV${String(n).padStart(3, '0')}`;
}

export function formatCtvDisplayCode(seq) {
  const n = Math.max(1, Math.floor(Number(seq) || 1));
  return `CTV${String(n).padStart(4, '0')}`;
}

export function formatCustomerDisplayCode(seq) {
  const n = Math.max(1, Math.floor(Number(seq) || 1));
  return `KH${String(n).padStart(4, '0')}`;
}

export const DEFAULT_ROOM_BED_TYPE = 'Double';

export function normalizeCustomerTypeV6812(raw) {
  const s = String(raw || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').trim().toUpperCase();
  if (s === 'CTV' || s === 'CONG TAC VIEN') return 'CTV';
  if (s === 'AGENCY' || s === 'DAI LY' || s === 'DAI_LY' || s === 'AGENT' || s === 'D') return 'AGENCY';
  return 'RETAIL';
}

export function formatShortProfileCode(profileType, seq) {
  const n = Math.max(1, Math.floor(Number(seq) || 1));
  const t = normalizeCustomerTypeV6812(profileType);
  const pfx = t === 'CTV' ? 'C' : (t === 'AGENCY' ? 'D' : 'K');
  return `${pfx}${String(n).padStart(4, '0')}`;
}

export function normalizeCatalogMatchName(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\b\d(?:[.,]\d)?\s*(?:\*|sao|star|stars)\b/gi, ' ')
    .replace(/\d\s*\*/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildLookupIndexDocId(prefix, key) {
  const cleanPfx = cleanOpsDocId(String(prefix || 'idx').toLowerCase(), 24);
  const cleanKey = cleanOpsDocId(String(key || '').trim().toUpperCase(), 80);
  return `${cleanPfx}__${cleanKey}`;
}

export function buildCodeReturnTemplate({
  orderCode = '',
  guestRepName = '',
  hotelName = '',
  roomName = '',
  checkIn = '',
  checkOut = '',
  supplierCodeRef = '',
  paymentDeadline = ''
} = {}) {
  const lines = ['XÁC NHẬN MÃ ĐẶT PHÒNG (CODE)'];
  if (orderCode) lines.push(`Mã đơn nội bộ: ${sanitizeOpsText(orderCode, 40)}`);
  if (guestRepName) lines.push(`Tên khách đại diện: ${sanitizeOpsText(guestRepName, 120)}`);
  if (hotelName) lines.push(`Cơ sở lưu trú: ${sanitizeOpsText(hotelName, 160)}`);
  if (roomName) lines.push(`Hạng phòng: ${sanitizeOpsText(roomName, 160)}`);
  if (checkIn || checkOut) {
    lines.push(`Thời gian lưu trú: ${sanitizeOpsText(checkIn, 24)} – ${sanitizeOpsText(checkOut, 24)}`);
  }
  lines.push(`Mã xác nhận (CODE): ${sanitizeOpsText(supplierCodeRef || 'Đang cập nhật', 64)}`);
  if (paymentDeadline) {
    lines.push(`Hạn thanh toán: ${sanitizeOpsText(paymentDeadline, 80)}`);
  }
  lines.push('Vui lòng đối chiếu lại thông tin đặt phòng và phản hồi nếu cần điều chỉnh.');
  return lines.join('\n');
}

export const OPS_ORDER_TYPES = Object.freeze({
  BOOKING: 'BOOKING',
  RETAIL_SERVICE: 'RETAIL_SERVICE',
  TOUR_GROUP: 'TOUR_GROUP'
});

export const OPS_ORDER_PREFIXES = Object.freeze({
  BOOKING: 'TIMESBK',
  RETAIL_SERVICE: 'TIMESDVL',
  TOUR_GROUP: 'TIMESTD'
});

export const OPS_SERVICE_TYPES = Object.freeze([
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
  'gala_dinner',
  'group_commission',
  'surcharge',
  'other'
]);

/**
 * v6.11.9 (T28-M06 V10): Canonical 16 service types grouped into Main (8), Group (6), Supplement (2).
 */
export const OPS_SERVICE_TYPE_CATALOG_V10 = Object.freeze([
  // DỊCH VỤ CHÍNH (8)
  Object.freeze({ id: 'hotel', group: 'main', groupLabel: 'DỊCH VỤ CHÍNH', label: 'Khách sạn', requiresCatalogSupplier: true, isOrderCostOnly: false }),
  Object.freeze({ id: 'voucher', group: 'main', groupLabel: 'DỊCH VỤ CHÍNH', label: 'Voucher', requiresCatalogSupplier: true, isOrderCostOnly: false }),
  Object.freeze({ id: 'car', group: 'main', groupLabel: 'DỊCH VỤ CHÍNH', label: 'Hãng xe', requiresCatalogSupplier: true, isOrderCostOnly: false }),
  Object.freeze({ id: 'ticket', group: 'main', groupLabel: 'DỊCH VỤ CHÍNH', label: 'Vé tham quan', requiresCatalogSupplier: true, isOrderCostOnly: false }),
  Object.freeze({ id: 'restaurant', group: 'main', groupLabel: 'DỊCH VỤ CHÍNH', label: 'Nhà hàng', requiresCatalogSupplier: true, isOrderCostOnly: false }),
  Object.freeze({ id: 'flight', group: 'main', groupLabel: 'DỊCH VỤ CHÍNH', label: 'Vé máy bay', requiresCatalogSupplier: true, isOrderCostOnly: false }),
  Object.freeze({ id: 'ticket_series', group: 'main', groupLabel: 'DỊCH VỤ CHÍNH', label: 'Series vé', requiresCatalogSupplier: true, isOrderCostOnly: false }),
  Object.freeze({ id: 'landtour', group: 'main', groupLabel: 'DỊCH VỤ CHÍNH', label: 'Landtour', requiresCatalogSupplier: true, isOrderCostOnly: false }),
  // DỊCH VỤ ĐOÀN (6)
  Object.freeze({ id: 'tour_guide', group: 'group', groupLabel: 'DỊCH VỤ ĐOÀN', label: 'Hướng dẫn viên', requiresCatalogSupplier: true, isOrderCostOnly: false }),
  Object.freeze({ id: 'water', group: 'group', groupLabel: 'DỊCH VỤ ĐOÀN', label: 'Nước', requiresCatalogSupplier: true, isOrderCostOnly: false }),
  Object.freeze({ id: 'mc', group: 'group', groupLabel: 'DỊCH VỤ ĐOÀN', label: 'MC', requiresCatalogSupplier: true, isOrderCostOnly: false }),
  Object.freeze({ id: 'team_building', group: 'group', groupLabel: 'DỊCH VỤ ĐOÀN', label: 'Team Building', requiresCatalogSupplier: true, isOrderCostOnly: false }),
  Object.freeze({ id: 'gala_dinner', group: 'group', groupLabel: 'DỊCH VỤ ĐOÀN', label: 'Gala Dinner', requiresCatalogSupplier: true, isOrderCostOnly: false }),
  Object.freeze({ id: 'group_commission', group: 'group', groupLabel: 'DỊCH VỤ ĐOÀN', label: 'Hoa hồng cho đoàn', requiresCatalogSupplier: false, isOrderCostOnly: true }),
  // BỔ SUNG (2)
  Object.freeze({ id: 'surcharge', group: 'supplement', groupLabel: 'BỔ SUNG', label: 'Phụ thu', requiresCatalogSupplier: false, isOrderCostOnly: false }),
  Object.freeze({ id: 'other', group: 'supplement', groupLabel: 'BỔ SUNG', label: 'Dịch vụ khác', requiresCatalogSupplier: false, isOrderCostOnly: false })
]);

export const OPS_SUPPLIER_REQUIRED_SERVICE_TYPES = Object.freeze(
  OPS_SERVICE_TYPE_CATALOG_V10.filter((item) => item.requiresCatalogSupplier).map((item) => item.id)
);

export function isCatalogSupplierRequiredForServiceType(serviceType) {
  const key = String(serviceType || '').trim().toLowerCase();
  return OPS_SUPPLIER_REQUIRED_SERVICE_TYPES.includes(key);
}

export function isGroupCommissionServiceType(serviceType) {
  return String(serviceType || '').trim().toLowerCase() === 'group_commission';
}

export const OPS_ITEM_STATUSES = Object.freeze({
  DRAFT_UNSENT: 'draft_unsent',
  WAITING_SUPPLIER: 'waiting_supplier',
  CONFIRMED: 'confirmed',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
  SEND_ERROR: 'send_error'
});

export const OPS_LOYALTY_STATES = Object.freeze({
  NONE: 'NONE',
  PENDING_CREDIT: 'PENDING_CREDIT',
  CREDITED: 'CREDITED',
  REVERSAL_PENDING_REVIEW: 'REVERSAL_PENDING_REVIEW',
  ADJUSTMENT_PENDING: 'ADJUSTMENT_PENDING',
  LOCKED_NO_POINTS: 'LOCKED_NO_POINTS',
  REVOKED: 'REVOKED'
});

export const OPS_LOYALTY_SHORT_CODES = Object.freeze({
  NONE: 'N',
  PENDING_CREDIT: 'PC',
  CREDITED: 'CR',
  REVERSAL_PENDING_REVIEW: 'GR',
  ADJUSTMENT_PENDING: 'AP',
  LOCKED_NO_POINTS: 'LK',
  REVOKED: 'RV'
});

export const OPS_FOUNDER_CC = 'founder@timestravel.vn';
export const OPS_DEFAULT_CC = Object.freeze([
  'founder@timestravel.vn',
  'agm.timestravel@gmail.com',
  'dieuhanh.timestravel@gmail.com'
]);

export const OPS_SURCHARGE_PRESETS = Object.freeze([
  'Trẻ em',
  'Người lớn thứ 3',
  'Giường phụ',
  'Nhận phòng sớm',
  'Trả phòng muộn',
  'Bữa ăn / Gala',
  'Lễ / Tết',
  'Set up phòng',
  'Khác'
]);

export const OPS_SURCHARGE_PRESETS_V10 = OPS_SURCHARGE_PRESETS;

export const OPS_SURCHARGE_CATALOG = Object.freeze([
  { id: 'sc_child', category: 'Trẻ em', label: 'Trẻ em', defaultUnit: 'đêm', keywords: 'tre em child kid be' },
  { id: 'sc_third_adult', category: 'Người lớn thứ 3', label: 'Người lớn thứ 3', defaultUnit: 'đêm', keywords: 'nguoi lon thu 3 extra adult' },
  { id: 'sc_extra_bed', category: 'Giường phụ', label: 'Giường phụ', defaultUnit: 'đêm', keywords: 'giuong phu extra bed ke giuong' },
  { id: 'sc_early_in', category: 'Nhận phòng sớm', label: 'Nhận phòng sớm', defaultUnit: 'đêm', keywords: 'nhan phong som early check in' },
  { id: 'sc_late_out', category: 'Trả phòng muộn', label: 'Trả phòng muộn', defaultUnit: 'đêm', keywords: 'tra phong muon late check out' },
  { id: 'sc_meal_gala', category: 'Bữa ăn / Gala', label: 'Bữa ăn / Gala', defaultUnit: 'đêm', keywords: 'bua an an sang trua toi buffet gala dinner' },
  { id: 'sc_holiday', category: 'Lễ / Tết', label: 'Lễ / Tết', defaultUnit: 'đêm', keywords: 'le tet cuoi tuan weekend peak cao diem' },
  { id: 'sc_setup', category: 'Set up phòng', label: 'Set up phòng', defaultUnit: 'đêm', keywords: 'set up phong decor trang tri honeymoon' },
  { id: 'sc_other', category: 'Khác', label: 'Khác', defaultUnit: 'đêm', keywords: 'khac other tuy chon' }
]);

export function sanitizeOpsText(raw, maxLen = 500) {
  const s = String(raw ?? '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '').trim();
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

export function cleanOpsDocId(raw, maxLen = 128) {
  return String(raw || '').trim().replace(/[^a-zA-Z0-9_.:-]/g, '').slice(0, maxLen);
}

export function normalizeOrderType(rawType, items = []) {
  const upper = String(rawType || '').trim().toUpperCase();
  if (upper === 'BOOKING' || upper === 'TIMESBK') return OPS_ORDER_TYPES.BOOKING;
  if (upper === 'TOUR_GROUP' || upper === 'TOUR' || upper === 'TIMESTD') return OPS_ORDER_TYPES.TOUR_GROUP;
  if (upper === 'RETAIL_SERVICE' || upper === 'DVL' || upper === 'TIMESDVL') {
    const hasHotel = Array.isArray(items) && items.some((it) => String(it?.serviceType || '').toLowerCase() === 'hotel');
    return hasHotel ? OPS_ORDER_TYPES.BOOKING : OPS_ORDER_TYPES.RETAIL_SERVICE;
  }
  const hasHotel = Array.isArray(items) && items.some((it) => String(it?.serviceType || '').toLowerCase() === 'hotel');
  return hasHotel ? OPS_ORDER_TYPES.BOOKING : OPS_ORDER_TYPES.RETAIL_SERVICE;
}

export function prefixForOrderType(orderType) {
  return OPS_ORDER_PREFIXES[normalizeOrderType(orderType)] || OPS_ORDER_PREFIXES.BOOKING;
}

export function isValidInternalOrderCode(raw) {
  return /^(TIMESBK|TIMESDVL|TIMESTD)\d{3,10}$/i.test(String(raw || '').trim());
}

export function formatVndOps(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}đ`;
}

export function parseIsoDateParts(raw) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(raw || '').trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const ms = Date.UTC(year, month - 1, day);
  return { year, month, day, ms, iso: `${m[1]}-${m[2]}-${m[3]}` };
}

export function diffIsoNights(checkIn, checkOut) {
  const a = parseIsoDateParts(checkIn);
  const b = parseIsoDateParts(checkOut);
  if (!a || !b || b.ms <= a.ms) return 0;
  return Math.round((b.ms - a.ms) / 86400000);
}

export function formatShortViDate(iso, includeYear = false) {
  const p = parseIsoDateParts(iso);
  if (!p) return sanitizeOpsText(iso, 24);
  const dd = String(p.day).padStart(2, '0');
  const mm = String(p.month).padStart(2, '0');
  return includeYear ? `${dd}/${mm}/${p.year}` : `${dd}/${mm}`;
}

export function formatDateRangeLabel(checkIn, checkOut) {
  const a = parseIsoDateParts(checkIn);
  const b = parseIsoDateParts(checkOut);
  if (!a && !b) return '';
  if (a && !b) return formatShortViDate(a.iso, true);
  if (!a && b) return formatShortViDate(b.iso, true);
  const sameYear = a.year === b.year;
  return `${formatShortViDate(a.iso, !sameYear)}–${formatShortViDate(b.iso, true)}`;
}

/**
 * Split room-nights across each stayed calendar month YYYY-MM.
 * Example: 2026-12-30 -> 2027-01-03 with 2 rooms => { '2026-12': 4, '2027-01': 4 }
 */
export function splitRoomNightsByMonth(checkIn, checkOut, roomsCount = 1) {
  const a = parseIsoDateParts(checkIn);
  const b = parseIsoDateParts(checkOut);
  const out = {};
  if (!a || !b || b.ms <= a.ms) return out;
  const rooms = Math.max(0, Math.floor(Number(roomsCount) || 0));
  if (rooms <= 0) return out;
  const maxDays = 366;
  let cursor = a.ms;
  let steps = 0;
  while (cursor < b.ms && steps < maxDays) {
    const dt = new Date(cursor);
    const ym = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
    out[ym] = (out[ym] || 0) + rooms;
    cursor += 86400000;
    steps += 1;
  }
  return out;
}

export function mergeMonthMaps(maps = []) {
  const out = {};
  for (const m of maps) {
    if (!m || typeof m !== 'object') continue;
    for (const [k, v] of Object.entries(m)) {
      const n = Number(v) || 0;
      if (n > 0) out[k] = (out[k] || 0) + n;
    }
  }
  return out;
}

export function normalizeNetStatus(rawNet, explicitStatus = '') {
  const exp = String(explicitStatus || '').trim().toLowerCase();
  if (exp === 'missing') return { unitNet: null, netStatus: 'missing' };
  if (rawNet === null || rawNet === undefined || rawNet === '') {
    return { unitNet: null, netStatus: 'missing' };
  }
  const n = Number(rawNet);
  if (!Number.isFinite(n) || n < 0) return { unitNet: null, netStatus: 'missing' };
  if (n === 0) return { unitNet: 0, netStatus: 'zero' };
  return { unitNet: Math.round(n), netStatus: 'set' };
}

export const BED_TYPES = Object.freeze({
  UNSPECIFIED: '',
  TWIN: 'twin',
  DOUBLE: 'double'
});

export function normalizeBedType(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'twin' || s === '2 giuong' || s === '2 giường') return BED_TYPES.TWIN;
  if (s === 'double' || s === 'dbl' || s === '1 giuong' || s === '1 giường' || s === 'king' || s === 'queen') return BED_TYPES.DOUBLE;
  return BED_TYPES.UNSPECIFIED;
}

export function formatBedTypeLabel(raw) {
  const b = normalizeBedType(raw);
  if (b === BED_TYPES.TWIN) return 'Twin';
  if (b === BED_TYPES.DOUBLE) return 'Double';
  return '';
}

/**
 * Normalize single compact child-ages input (e.g. "0, 4" -> "0,4").
 * Empty input ALWAYS stays "" (NEVER becomes "0"); keeps infants separate.
 */
export function normalizeChildAgesText(raw) {
  const str = String(raw ?? '').trim();
  if (!str) return '';
  const parts = str
    .split(/[,;/\s]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const out = [];
  for (const p of parts) {
    const clean = p.replace(/[^\d]/g, '');
    if (!clean) continue;
    const n = Number(clean);
    if (!Number.isFinite(n) || n < 0 || n > 17) continue;
    out.push(String(Math.floor(n)));
    if (out.length >= 12) break;
  }
  return out.join(',');
}

/**
 * Format child ages for customer/supplier email preview:
 * "0,4" -> "Dưới 1 tuổi, 4 tuổi" (0 => "Dưới 1 tuổi", empty => "").
 */
export function formatChildAgesForEmail(raw) {
  const norm = normalizeChildAgesText(raw);
  if (!norm) return '';
  return norm
    .split(',')
    .map((tok) => {
      const n = Number(tok);
      if (n === 0) return 'Dưới 1 tuổi';
      return `${n} tuổi`;
    })
    .join(', ');
}

export const COMMIT_2027_SHEET_ID = '10lXnOzDVFjl7C1ixXWYgkcK3vvDWp4Yd8izudN1olXQ';

export function normalizeCommit2027Unit(raw) {
  const s = String(raw || '').trim();
  const f = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
  if (!f) return '';
  if (f.includes('dem') || f.includes('night') || f.includes('phong') || f.includes('room')) return 'Đêm';
  if (f.includes('voucher') || f.includes('vc')) return 'Voucher';
  if (f.includes('vnd') || f.includes('trieu') || f.includes('ty') || f === 'd' || f.includes('tien')) return 'VND';
  return sanitizeOpsText(s, 24);
}

export function normalizeCommit2027Category(rawCat, rawCommitAmount, rawNote = '', rawStatus = '') {
  const combo = `${rawCat || ''} ${rawNote || ''} ${rawStatus || ''}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();
  if (combo.includes('top acc') || combo.includes('top_acc') || combo.includes('topacc') || combo.includes('top account')) {
    return 'top_acc';
  }
  if (combo.includes('voucher')) return 'voucher';
  if ((rawCommitAmount === null || rawCommitAmount === undefined || rawCommitAmount === '') && combo.includes('top')) {
    return 'top_acc';
  }
  return 'commit';
}

export function parseNullableCommitNumber(raw) {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s || s === '-' || s === '—' || s === '–' || s.toLowerCase() === 'n/a') return null;
  const cleaned = s.replace(/[^\d.-]/g, '');
  if (!cleaned || cleaned === '-' || cleaned === '.') return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? Math.round(n) : null;
}

export function buildCommit2027ViewModel({
  snapshot = null,
  mappingsByProductCode = {},
  suppliersByCode = {},
  suppliersByFacilityId = {},
  liveConfirmedItems = [],
  actor = {}
} = {}) {
  const canViewPerformanceAndMilestones = Boolean(
    actor?.isSuperAdmin || actor?.isManager || actor?.isProduct || actor?.isAccountant || actor?.isFounderViewer
  );
  const hasSnapshot = Boolean(
    snapshot
    && typeof snapshot === 'object'
    && (
      (Array.isArray(snapshot.summaryRows) && snapshot.summaryRows.length > 0)
      || Boolean(snapshot.syncedAt || snapshot.lastSyncedAt)
    )
  );
  if (!hasSnapshot) {
    return {
      syncStatus: 'not_synced',
      syncedAt: '',
      sourceSheetId: COMMIT_2027_SHEET_ID,
      canViewPerformanceAndMilestones,
      mappedItems: [],
      unmappedItems: [],
      unmappedCount: 0,
      monthlyRows: [],
      milestones: [],
      unitTotals: { 'Đêm': null, Voucher: null, VND: null }
    };
  }

  // Only confirmed-CODE (non-empty supplierCodeRef) non-cancelled live items count toward live deduction
  const liveNightsBySupplier = new Map();
  for (const it of (Array.isArray(liveConfirmedItems) ? liveConfirmedItems : [])) {
    if (!it || it.itemStatus === OPS_ITEM_STATUSES.CANCELLED || it.isDeleted === true) continue;
    const codeRef = String(it.supplierCodeRef || '').trim();
    if (!codeRef) continue; // Unconfirmed CODE NEVER deducts Commit
    const supCode = cleanOpsDocId(it.supplierCode || '', 40).toUpperCase();
    if (!supCode) continue;
    const nights = Math.max(0, Number(it.totalRoomNights) || 0);
    if (nights > 0) {
      liveNightsBySupplier.set(supCode, (liveNightsBySupplier.get(supCode) || 0) + nights);
    }
  }

  const monthlyBySp = new Map();
  for (const m of (Array.isArray(snapshot.monthlyRows) ? snapshot.monthlyRows : [])) {
    const sp = String(m?.productCode || '').trim().toUpperCase();
    if (sp) monthlyBySp.set(sp, m);
  }

  const mappedItems = [];
  const unmappedItems = [];

  for (const row of (Array.isArray(snapshot.summaryRows) ? snapshot.summaryRows : [])) {
    const productCode = String(row?.productCode || '').trim().toUpperCase();
    if (!productCode) continue;
    const unit = normalizeCommit2027Unit(row?.unit || '') || 'Đêm';
    const commitAmount = parseNullableCommitNumber(row?.commitAmount);
    const soldBase = parseNullableCommitNumber(row?.soldAmount);
    const remainingBase = parseNullableCommitNumber(row?.remainingAmount);
    const category = normalizeCommit2027Category(row?.category || row?.fundCategory || '', commitAmount, row?.note, row?.contractStatus);
    const isTopAcc = category === 'top_acc';

    // Strict explicit mapping lookup: Mã SP -> { supplierCode, facilityId } ONLY (NEVER by name or Tourkit code!)
    const explicitMap = mappingsByProductCode[productCode] || null;
    let matchedSupplier = null;
    if (explicitMap) {
      const mCode = cleanOpsDocId(explicitMap.supplierCode || '', 40).toUpperCase();
      const mFacId = cleanOpsDocId(explicitMap.facilityId || '', 96);
      if (mCode && suppliersByCode[mCode]) matchedSupplier = suppliersByCode[mCode];
      else if (mFacId && suppliersByFacilityId[mFacId]) matchedSupplier = suppliersByFacilityId[mFacId];
    }

    const monthlyRec = monthlyBySp.get(productCode) || null;
    const liveConfirmedNights = matchedSupplier ? (liveNightsBySupplier.get(matchedSupplier.supplierCode) || 0) : 0;
    const pctNum = (!isTopAcc && commitAmount && commitAmount > 0 && soldBase !== null)
      ? Math.round((soldBase / commitAmount) * 1000) / 10
      : null;

    const item = {
      productCode,
      sourceHotelName: sanitizeOpsText(row?.hotelName || row?.supplierName || productCode, 140),
      category,
      categoryLabel: isTopAcc ? 'Top ACC' : (category === 'voucher' ? 'Voucher' : 'Commit'),
      unit,
      commitAmount: isTopAcc ? null : commitAmount,
      soldAmount: soldBase,
      remainingAmount: isTopAcc ? null : (remainingBase !== null ? remainingBase : (commitAmount !== null && soldBase !== null ? Math.max(0, commitAmount - soldBase) : null)),
      percentAchieved: canViewPerformanceAndMilestones ? pctNum : null,
      contractStatus: sanitizeOpsText(row?.contractStatus || '', 80),
      sourceLabel: sanitizeOpsText(row?.sourceLabel || '', 80),
      note: sanitizeOpsText(row?.note || '', 300),
      monthsByStayDate: monthlyRec?.monthsByStayDate || null,
      liveConfirmedCodeNights: unit === 'Đêm' ? liveConfirmedNights : 0,
      supplierCode: matchedSupplier?.supplierCode || '',
      facilityId: matchedSupplier?.facilityId || '',
      supplierName: matchedSupplier?.name || '',
      isMapped: Boolean(matchedSupplier)
    };

    if (matchedSupplier) mappedItems.push(item);
    else unmappedItems.push(item);
  }

  const milestones = canViewPerformanceAndMilestones && Array.isArray(snapshot.milestones)
    ? snapshot.milestones.slice()
    : [];

  return {
    syncStatus: 'synced',
    syncedAt: String(snapshot.syncedAt || snapshot.lastSyncedAt || ''),
    sourceSheetId: String(snapshot.sourceSheetId || COMMIT_2027_SHEET_ID),
    canViewPerformanceAndMilestones,
    mappedItems,
    unmappedItems,
    unmappedCount: unmappedItems.length,
    monthlyRows: Array.isArray(snapshot.monthlyRows) ? snapshot.monthlyRows : [],
    milestones
  };
}

export function computeItemFinancials(item = {}) {
  const serviceType = String(item.serviceType || 'hotel').toLowerCase();
  const roomLinesIn = Array.isArray(item.roomLines) ? item.roomLines : [];
  const surchargesIn = Array.isArray(item.surcharges) ? item.surcharges : [];
  const defaultNights = Math.max(1, Number(item.nights) || diffIsoNights(item.checkIn, item.checkOut) || 1);

  let itemNetTotal = 0;
  let missingLines = [];
  let totalRooms = 0;
  let totalRoomNights = 0;
  const monthMaps = [];

  const roomLines = roomLinesIn.map((line, idx) => {
    const label = sanitizeOpsText(line?.roomName || line?.label || `Dòng ${idx + 1}`, 120);
    const qty = Math.max(0, Number(line?.qty ?? line?.rooms ?? 1) || 0);
    const nights = serviceType === 'hotel'
      ? Math.max(1, Number(line?.nights) || diffIsoNights(line?.checkIn || item.checkIn, line?.checkOut || item.checkOut) || defaultNights)
      : Math.max(1, Number(line?.nights ?? line?.days ?? 1) || 1);
    const bedType = normalizeBedType(line?.bedType || line?.bedPreference || '');
    const hasExtraBed = line?.hasExtraBed === true || Number(line?.extraBedQty || 0) > 0;
    const extraBedQty = hasExtraBed ? Math.max(1, Math.min(20, Math.floor(Number(line?.extraBedQty) || 1))) : 0;
    const manualRoomReason = sanitizeOpsText(line?.manualRoomReason || '', 200);
    const isManualRoom = Boolean(line?.isManualRoom === true || manualRoomReason);
    const { unitNet, netStatus } = normalizeNetStatus(line?.unitNet, line?.netStatus);
    const lineTotal = netStatus === 'missing' ? null : Math.round(unitNet * qty * nights);
    if (netStatus === 'missing') {
      missingLines.push(`${sanitizeOpsText(item.supplierName || item.title || 'Dịch vụ', 60)} · ${label}`);
    } else {
      itemNetTotal += lineTotal;
    }
    if (serviceType === 'hotel' && qty > 0) {
      totalRooms += qty;
      const lineCi = line?.checkIn || item.checkIn;
      let lineCo = line?.checkOut || item.checkOut;
      const explicitLineNights = Math.round(Number(line?.nights));
      if (Number.isFinite(explicitLineNights) && explicitLineNights >= 1 && lineCi) {
        const ciParts = parseIsoDateParts(lineCi);
        if (ciParts && diffIsoNights(lineCi, lineCo) !== explicitLineNights) {
          const coDate = new Date(ciParts.ms + explicitLineNights * 86400000);
          lineCo = `${coDate.getUTCFullYear()}-${String(coDate.getUTCMonth() + 1).padStart(2, '0')}-${String(coDate.getUTCDate()).padStart(2, '0')}`;
        }
      }
      const mm = splitRoomNightsByMonth(lineCi, lineCo, qty);
      if (Object.keys(mm).length) {
        monthMaps.push(mm);
        totalRoomNights += Object.values(mm).reduce((s, v) => s + v, 0);
      } else {
        totalRoomNights += qty * nights;
      }
    }
    return {
      ...line,
      label,
      roomName: label,
      qty,
      nights,
      bedType,
      hasExtraBed,
      extraBedQty,
      isManualRoom,
      manualRoomReason,
      unitNet,
      netStatus,
      lineTotal
    };
  });

  const surcharges = surchargesIn.map((sc, idx) => {
    const label = sanitizeOpsText(sc?.label || sc?.type || `Phụ thu ${idx + 1}`, 120);
    const qty = Math.max(0, Number(sc?.qty ?? 1) || 0);
    const nights = Math.max(1, Number(sc?.nights ?? sc?.days ?? 1) || 1);
    const unitLabel = sanitizeOpsText(sc?.unitLabel || 'đêm', 24);
    const { unitNet, netStatus } = normalizeNetStatus(sc?.unitNet, sc?.netStatus);
    const lineTotal = netStatus === 'missing' ? null : Math.round(unitNet * qty * nights);
    const rawUnitSell = sc?.unitSell ?? sc?.sellPrice ?? sc?.unitPrice;
    const hasSell = rawUnitSell !== undefined && rawUnitSell !== null && rawUnitSell !== '' && Number.isFinite(Number(rawUnitSell));
    const unitSell = hasSell ? Math.max(0, Math.round(Number(rawUnitSell))) : 0;
    const sellTotal = Math.round(unitSell * qty * nights);
    if (netStatus === 'missing') {
      missingLines.push(`${sanitizeOpsText(item.supplierName || item.title || 'Dịch vụ', 60)} · ${label}`);
    } else {
      itemNetTotal += lineTotal;
    }
    return {
      ...sc,
      label,
      qty,
      nights,
      unitLabel,
      unitSell,
      sellTotal,
      unitNet,
      netStatus,
      lineTotal
    };
  });

  // For non-hotel items without roomLines, check item-level unitNet/netTotal
  if (roomLines.length === 0 && surcharges.length === 0) {
    const { unitNet, netStatus } = normalizeNetStatus(item.netAmount ?? item.unitNet, item.netStatus);
    if (netStatus === 'missing') {
      missingLines.push(`${sanitizeOpsText(item.supplierName || item.title || 'Dịch vụ', 60)} · Chi phí NET`);
    } else {
      itemNetTotal += unitNet;
    }
  }

  const isGroupCommission = isGroupCommissionServiceType(serviceType);
  const groupCommissionCostVnd = isGroupCommission ? itemNetTotal : 0;

  return {
    roomLines,
    surcharges,
    itemNetTotal,
    isGroupCommission,
    groupCommissionCostVnd,
    netMissingCount: missingLines.length,
    missingLines,
    totalRooms,
    totalRoomNights,
    roomNightByMonth: mergeMonthMaps(monthMaps)
  };
}

/**
 * Pure order-level calculation: Total Receivable - Total NET = Order Profit.
 * Strictly distinguishes missing NET (`orderProfit: null`, `hasCompleteNet: false`) from genuine 0 VND NET.
 * v6.11.9 ([6.3]): `group_commission` (Hoa hồng cho đoàn) is included in totalNet / totalPayable
 * (reduces orderProfit once), NEVER added to totalReceivable, NEVER deducted twice from Sales commission.
 */
export function computeOrderNetAndProfit(order = {}, items = []) {
  const totalReceivable = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
  let totalNet = 0;
  let groupCommissionCostVnd = 0;
  let netMissingCount = 0;
  const missingLines = [];
  let totalRooms = 0;
  let totalRoomNights = 0;
  const monthMaps = [];

  const computedItems = (Array.isArray(items) ? items : []).map((it) => {
    const fin = computeItemFinancials(it);
    const isCancelled = it && it.itemStatus === OPS_ITEM_STATUSES.CANCELLED;
    if (isCancelled) {
      const cancelFee = Math.max(0, Math.round(Number(it.supplierCancelFeeVnd) || 0));
      totalNet += cancelFee;
    } else {
      totalNet += fin.itemNetTotal;
      if (fin.isGroupCommission) {
        groupCommissionCostVnd += fin.groupCommissionCostVnd;
      }
      netMissingCount += fin.netMissingCount;
      missingLines.push(...fin.missingLines);
      totalRooms += fin.totalRooms;
      totalRoomNights += fin.totalRoomNights;
      if (Object.keys(fin.roomNightByMonth).length) monthMaps.push(fin.roomNightByMonth);
    }
    return {
      ...it,
      ...fin,
      ...(fin.isGroupCommission ? { sellingAmount: 0 } : {})
    };
  });

  const activeItems = computedItems.filter((it) => it && it.itemStatus !== OPS_ITEM_STATUSES.CANCELLED);
  if (!computedItems.length) {
    netMissingCount = 1;
    missingLines.push('Chưa có dịch vụ nào trong đơn');
  }

  const hasCompleteNet = netMissingCount === 0 && (activeItems.length > 0 || (computedItems.length > 0 && activeItems.length === 0));
  const orderProfit = hasCompleteNet ? (totalReceivable - totalNet) : null;
  const actualReceived = Math.max(0, Math.round(Number(order.actualReceived) || 0));
  const customerRefundPaid = Math.max(0, Math.round(Number(order.customerRefundPaid) || 0));
  const netCustomerReceived = Math.max(0, actualReceived - customerRefundPaid);
  const remainingReceivable = Math.max(0, totalReceivable - netCustomerReceived);
  const customerRefundRequired = Math.max(0, actualReceived - totalReceivable);
  const customerRefundRemaining = Math.max(0, netCustomerReceived - totalReceivable);
  const actualPaid = Math.max(0, Math.round(Number(order.actualPaid) || 0));
  const totalPayable = totalNet;

  return {
    totalReceivable,
    actualReceived,
    customerRefundPaid,
    netCustomerReceived,
    remainingReceivable,
    customerRefundRequired,
    customerRefundRemaining,
    totalNet,
    totalPayable,
    groupCommissionCostVnd,
    actualPaid,
    netMissingCount,
    missingLines,
    hasCompleteNet,
    orderProfit,
    totalRooms,
    totalRoomNights,
    roomNightByMonth: mergeMonthMaps(monthMaps),
    computedItems
  };
}

export function deriveOrderStatusFromItems(order = {}, items = []) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return OPS_ITEM_STATUSES.DRAFT_UNSENT;
  if (list.every((it) => it.itemStatus === OPS_ITEM_STATUSES.CANCELLED)) {
    return OPS_ITEM_STATUSES.CANCELLED;
  }
  const active = list.filter((it) => it.itemStatus !== OPS_ITEM_STATUSES.CANCELLED);
  const totalRec = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
  const actualRec = Math.max(0, Math.round(Number(order.actualReceived) || 0));
  const customerRefundPaid = Math.max(0, Math.round(Number(order.customerRefundPaid) || 0));
  const netRec = Math.max(0, actualRec - customerRefundPaid);
  const refundRemaining = Math.max(0, netRec - totalRec);
  const allConfirmed = active.length > 0 && active.every((it) =>
    it.itemStatus === OPS_ITEM_STATUSES.CONFIRMED || it.itemStatus === OPS_ITEM_STATUSES.COMPLETED
  );
  if (allConfirmed && totalRec > 0 && netRec >= totalRec && refundRemaining === 0) {
    return OPS_ITEM_STATUSES.COMPLETED;
  }
  if (active.some((it) => it.itemStatus === OPS_ITEM_STATUSES.SEND_ERROR)) {
    return OPS_ITEM_STATUSES.SEND_ERROR;
  }
  if (allConfirmed) return OPS_ITEM_STATUSES.CONFIRMED;
  if (active.some((it) => it.itemStatus === OPS_ITEM_STATUSES.WAITING_SUPPLIER || it.itemStatus === OPS_ITEM_STATUSES.CONFIRMED)) {
    return OPS_ITEM_STATUSES.WAITING_SUPPLIER;
  }
  return OPS_ITEM_STATUSES.DRAFT_UNSENT;
}

export function enforceMandatoryCc(ccList = []) {
  const out = [];
  const seen = new Set();
  const pushEmail = (e) => {
    const clean = String(e || '').trim().toLowerCase();
    if (!clean || !clean.includes('@') || seen.has(clean)) return;
    seen.add(clean);
    out.push(clean);
  };
  pushEmail(OPS_FOUNDER_CC);
  for (const d of OPS_DEFAULT_CC) pushEmail(d);
  for (const c of (Array.isArray(ccList) ? ccList : String(ccList || '').split(/[,;]/))) {
    pushEmail(c);
  }
  return out;
}

export const DEFAULT_HOTEL_BOOKING_NOTE_TEXT = 'Nhờ khách sạn hỗ trợ chọn phòng sạch sẽ, view đẹp, tầng cao và xếp gần nhau. Khách sạn hỗ trợ check-in sớm khi có phòng trống.';
export const DEFAULT_HOTEL_BOOKING_NOTE_LINE = `- Note: ${DEFAULT_HOTEL_BOOKING_NOTE_TEXT}`;

/**
 * Build booking email subject & body strictly per chị Linh's 19/12/2026 final spec + Image 02.
 * - Uses internal order code instead of "TIMES TRAVEL", separated by "|", NO "QUỸ ÔM"
 * - Always uses guestRepName (never auto-replaced by CTV or payer name)
 * - Never includes NET costs or internal notes
 */
export function buildBookingEmailPayload({ order = {}, item = {}, urgent = false, customNote = '', ccList = [] } = {}) {
  const orderCode = sanitizeOpsText(order.orderCode || 'CHƯA CẤP MÃ', 32).toUpperCase();
  const guestRepName = sanitizeOpsText(order.guestRepName || 'KHÁCH ĐẠI DIỆN', 120);
  const serviceType = String(item.serviceType || 'hotel').toLowerCase();
  const supplierName = sanitizeOpsText(item.supplierName || item.title || 'KHÁCH SẠN', 120);
  const dateRange = formatDateRangeLabel(item.checkIn, item.checkOut);
  const urgentPrefix = urgent ? '[GẤP] ' : '';

  let subject = '';
  if (serviceType === 'flight') {
    const flightDate = formatShortViDate(item.checkIn || item.flightDate || '', true);
    subject = `${urgentPrefix}VÉ MÁY BAY | ${orderCode} | ${guestRepName.toUpperCase()} | ${flightDate}`.trim();
  } else if (normalizeOrderType(order.orderType) === OPS_ORDER_TYPES.TOUR_GROUP && serviceType === 'landtour') {
    const groupName = sanitizeOpsText(order.tourGroupName || guestRepName, 80).toUpperCase();
    const routeLabel = sanitizeOpsText(item.routeLabel || supplierName, 80).toUpperCase();
    subject = `${urgentPrefix}TOUR ĐOÀN ${groupName} | ${orderCode} | ${routeLabel} | ${dateRange}`.trim();
  } else {
    subject = `${urgentPrefix}${supplierName.toUpperCase()} | ${orderCode} | ${guestRepName.toUpperCase()} | ${dateRange}`.trim();
  }

  const roomsArr = Array.isArray(item.roomLines) && item.roomLines.length
    ? item.roomLines
    : [{ roomName: item.roomSummary || 'Theo yêu cầu', qty: item.roomsCount || 1, nights: item.nights || diffIsoNights(item.checkIn, item.checkOut) || 1 }];
  const formatRoomLineEmail = (r) => {
    const rName = sanitizeOpsText(r.roomName || r.label || 'Hạng phòng', 120);
    const rQty = Math.max(1, Number(r.qty) || 1);
    const details = [`${rQty} phòng`];
    const bedLbl = formatBedTypeLabel(r.bedType || r.bedPreference || '');
    if (bedLbl) details.push(`giường ${bedLbl}`);
    const ebQty = (r.hasExtraBed === true || Number(r.extraBedQty || 0) > 0)
      ? Math.max(1, Math.floor(Number(r.extraBedQty) || 1))
      : 0;
    if (ebQty > 0) details.push(`+${ebQty} giường phụ`);
    return `${rName} (${details.join(' · ')})`;
  };
  const roomDesc = roomsArr.map(formatRoomLineEmail).join('; ');
  const totalRooms = roomsArr.reduce((s, r) => s + Math.max(1, Number(r.qty) || 1), 0);
  const nights = Math.max(1, Number(item.nights) || diffIsoNights(item.checkIn, item.checkOut) || 1);
  const adults = Math.max(0, Number(item.adults) || 0);
  const children = Math.max(0, Number(item.children) || 0);
  const infants = Math.max(0, Number(item.infants) || 0);
  const totalPax = adults + children + infants;
  const paxText = totalPax > 0
    ? `${totalPax} (${[adults ? `${adults} NL` : '', children ? `${children} TE` : '', infants ? `${infants} EB` : ''].filter(Boolean).join(', ')})`
    : sanitizeOpsText(item.paxSummary || 'Theo danh sách', 60);
  const childAgesFormatted = children > 0 ? formatChildAgesForEmail(item.childAgesText ?? item.childAges ?? '') : '';

  const noteText = sanitizeOpsText(customNote || item.supplierNote || '', 800);
  const lines = [
    'Dear Team,',
    '',
    'Times Travel gửi booking như sau:',
    `- Mã nội bộ: ${orderCode}`,
    `- Tên khách sạn / dịch vụ: ${supplierName}`,
    `- Tên khách: ${guestRepName}`,
    `- Hạng phòng / dịch vụ: ${roomDesc}`,
    `- Số lượng phòng: ${totalRooms} · Số đêm: ${nights} · Số lượng khách: ${paxText}`
  ];
  if (childAgesFormatted) {
    lines.push(`- Tuổi trẻ em: ${childAgesFormatted}`);
  }
  lines.push(`- Ngày check in: ${formatShortViDate(item.checkIn, true)} · Ngày check out: ${formatShortViDate(item.checkOut, true)}`);
  if (serviceType === 'hotel' && !noteText.includes(DEFAULT_HOTEL_BOOKING_NOTE_TEXT)) {
    lines.push(DEFAULT_HOTEL_BOOKING_NOTE_LINE);
  }
  const voucherEmailLine = buildSupplierVoucherEmailLine(item.supplierVouchers || item.attachedSupplierVouchers || []);
  if (voucherEmailLine) {
    lines.push(`- ${voucherEmailLine}`);
  }
  if (noteText) {
    lines.push('', '#Note', noteText);
  }
  lines.push('', 'Nhờ khách sạn kiểm tra và xác nhận sớm!', 'Trân trọng.');

  const toEmail = sanitizeOpsText(item.bookingEmailOverride || item.verifiedSupplierEmail || '', 200).toLowerCase();
  const cc = enforceMandatoryCc(ccList);
  const templateApproved = serviceType === 'hotel';

  return {
    to: toEmail,
    cc,
    subject,
    bodyText: lines.join('\n'),
    templateApproved,
    orderCode,
    guestRepName
  };
}

/**
 * 3-tier supplier confirmation CODE extractor (never overwrites manual supplierCodeRef).
 * v6.8.13 (#2): Strips quoted reply blocks & email signatures before regex matching
 * so internal TIMESBK / quoted text never leaks into CODE suggestions.
 */
export function extractSupplierCodeSuggestion(emailText = '', { orderCode = '', existingManualCode = '' } = {}) {
  const rawText = String(emailText || '');
  if (!rawText.trim()) {
    return {
      candidates: [],
      bestCode: '',
      confidence: 'none',
      confirmationClarity: 'none',
      conflictWithManual: false,
      multipleFound: false
    };
  }

  // Tier 0: strip quoted replies & standard signature blocks
  const textWithoutQuotes = rawText
    .replace(/\r\n/g, '\n')
    .split(/\n(?:--\s*$|On .+wrote:\s*$|Vào .+đã viết:\s*$|From:\s+.+$\nSent:\s+.+$)/im)[0]
    .split('\n')
    .filter((line) => !/^\s*>/.test(line))
    .join('\n');

  // Tier 1: strip internal codes, Vietnamese phones, money amounts, dates
  const cleaned = textWithoutQuotes
    .replace(/\bTIMES(?:BK|DVL|STD)\d{3,10}\b/gi, ' ')
    .replace(/\bNCC-\d{3,8}\b/gi, ' ')
    .replace(/\b(?:KS|XE|VE|MB|LT|KHAC)\d{4,8}\b/gi, ' ')
    .replace(/(?:\+84|0)[35789]\d{8}\b/g, ' ')
    .replace(/\b\d{1,3}(?:[.,]\d{3})+(?:\s*(?:đ|vnd|vnđ))?\b/gi, ' ')
    .replace(/\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b/g, ' ')
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ');

  const upperOrder = String(orderCode || '').trim().toUpperCase();
  const found = [];
  const seen = new Set();

  // Tier 2: contextual patterns
  const patterns = [
    /(?:confirmation(?:\s*(?:no|number|code|#))?|booking\s*(?:ref|reference|id|code|no|#)|mã\s*xác\s*nhận|code\s*(?:xác\s*nhận|booking|ks|ncc)?|pnr)\s*[:#\-]?\s*([A-Z0-9][A-Z0-9\-/]{2,20})/gi
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(cleaned)) !== null) {
      const cand = String(m[1] || '').trim().replace(/[.,;:!?)]+$/, '').toUpperCase();
      if (cand.length < 3 || cand.length > 22) continue;
      if (cand === upperOrder || /^TIMES(?:BK|DVL|STD)/i.test(cand)) continue;
      if (/^(VND|USD|EUR|PDF|JPG|PNG|EMAIL|TEAM|HOTEL|BOOKING|CONFIRM|NOTE|HUY|UNC|CODE)$/i.test(cand)) continue;
      if (!/[0-9]/.test(cand) && cand.length < 5) continue;
      if (!seen.has(cand)) {
        seen.add(cand);
        found.push(cand);
      }
    }
  }

  const hasAmbiguousCue = /\b(?:chưa\s*xác\s*nhận|hết\s*phòng|không\s*còn\s*phòng|từ\s*chối|fully\s*booked|waitlist|pending|kiểm\s*tra\s*lại)\b/i.test(textWithoutQuotes);
  const manual = String(existingManualCode || '').trim().toUpperCase();
  const bestCode = found.length === 1 && !hasAmbiguousCue ? found[0] : (found.length === 1 ? found[0] : '');
  const conflictWithManual = Boolean(manual && found.length > 0 && !found.includes(manual));
  const confirmationClarity = found.length === 1 && !hasAmbiguousCue
    ? 'clear'
    : (found.length > 0 || hasAmbiguousCue ? 'ambiguous' : 'none');

  return {
    candidates: found,
    bestCode,
    confidence: found.length === 1 && !hasAmbiguousCue ? 'high' : (found.length > 0 ? 'ambiguous' : 'none'),
    confirmationClarity,
    multipleFound: found.length > 1,
    conflictWithManual
  };
}

/**
 * Deterministic 32-bit FNV-1a hash for active bucket sharding (0..3).
 */
export function hashOrderCode(orderCode) {
  const s = String(orderCode || '').toUpperCase();
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % OPS_CONSTANTS.ACTIVE_BUCKETS_COUNT;
}

/**
 * Compact flat JSON stringValue encoding for ops_order_index (<= 335 bytes per order, strictly < 350B cap).
 */
const STATUS_SHORT_MAP = Object.freeze({
  draft_unsent: 'D',
  waiting_supplier: 'W',
  confirmed: 'C',
  completed: 'M',
  cancelled: 'X',
  send_error: 'E',
  deleted: 'L'
});
const STATUS_SHORT_REV = Object.freeze({
  D: 'draft_unsent',
  W: 'waiting_supplier',
  C: 'confirmed',
  M: 'completed',
  X: 'cancelled',
  E: 'send_error',
  L: 'deleted'
});
const COMM_SHORT_MAP = Object.freeze({ pending: 'P', approved: 'A', rejected: 'R', missing_data: 'M' });
const COMM_SHORT_REV = Object.freeze({ P: 'pending', A: 'approved', R: 'rejected', M: 'missing_data' });
const INV_SHORT_MAP = Object.freeze({
  pending: 'Q',
  requested: 'Q',
  processing: 'P',
  returned: 'R',
  verified: 'V',
  issued: 'I',
  rejected: 'J',
  withdrawn: 'W'
});
const INV_SHORT_REV = Object.freeze({
  Q: 'requested',
  P: 'processing',
  R: 'returned',
  V: 'verified',
  I: 'issued',
  J: 'rejected',
  W: 'withdrawn'
});
const CUSTOMER_SOURCE_SHORT_MAP = Object.freeze({
  company: 'c',
  personal: 'p',
  online_web: 'w',
  tiktok: 't',
  fanpage: 'f',
  zalo_oa: 'z'
});
const CUSTOMER_SOURCE_SHORT_REV = Object.freeze({
  c: 'company',
  p: 'personal',
  w: 'online_web',
  t: 'tiktok',
  f: 'fanpage',
  z: 'zalo_oa'
});
const CUSTOMER_TYPE_SHORT_MAP = Object.freeze({
  CTV: 'C',
  AGENCY: 'A',
  RETAIL: 'R'
});
const CUSTOMER_TYPE_SHORT_REV = Object.freeze({
  C: 'CTV',
  A: 'AGENCY',
  R: 'RETAIL'
});
const COMMENT_EDIT_SHORT_MAP = Object.freeze({ open: 'O', submitted_recheck: 'S', resolved: 'R' });
const COMMENT_EDIT_SHORT_REV = Object.freeze({ O: 'open', S: 'submitted_recheck', R: 'resolved' });
const INDEX_UTF8_ENC = new TextEncoder();

function expandCompactIso(raw) {
  const s = String(raw || '');
  if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  if (/^\d{6}$/.test(s)) return `20${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4, 6)}`;
  return s;
}

function isoToDayNum(isoStr) {
  const clean = expandCompactIso(String(isoStr || '').slice(0, 10));
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400_000);
}

function dayNumToIso(dayNum) {
  if (!Number.isFinite(dayNum)) return '';
  const d = new Date(dayNum * 86400_000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function encodeHotelCheckInDeltas(baseIso, dates = [], maxCount = 5) {
  const baseDay = isoToDayNum(baseIso);
  if (baseDay === null) return '';
  const uniq = new Set();
  const tokens = [];
  for (const raw of (Array.isArray(dates) ? dates : [])) {
    const dn = isoToDayNum(raw);
    if (dn === null || dn === baseDay) continue;
    const diff = dn - baseDay;
    if (Math.abs(diff) > 3650) continue;
    const tok = diff < 0 ? `-${Math.abs(diff).toString(36)}` : diff.toString(36);
    if (!uniq.has(tok)) {
      uniq.add(tok);
      tokens.push(tok);
    }
    if (tokens.length >= maxCount) break;
  }
  const joined = tokens.join(',');
  return joined.length <= 16 ? joined : tokens.slice(0, 3).join(',').slice(0, 16);
}

export function decodeHotelCheckInDeltas(baseIso, deltaStr) {
  const baseDay = isoToDayNum(baseIso);
  const out = [];
  if (baseDay !== null) out.push(dayNumToIso(baseDay));
  const raw = String(deltaStr || '').trim();
  if (!raw || baseDay === null) return out;
  for (const tok of raw.split(',')) {
    const t = tok.trim();
    if (!t) continue;
    if (/^\d{6}$/.test(t) || /^\d{8}$/.test(t)) {
      const exp = expandCompactIso(t);
      if (exp && !out.includes(exp)) out.push(exp);
      continue;
    }
    const neg = t.startsWith('-');
    const parsed = parseInt(neg ? t.slice(1) : t, 36);
    if (!Number.isFinite(parsed)) continue;
    const iso = dayNumToIso(baseDay + (neg ? -parsed : parsed));
    if (iso && !out.includes(iso)) out.push(iso);
  }
  return out;
}

export function computeNextPaymentDueDate(order = {}) {
  if (!order || typeof order !== 'object') return '';
  const st = String(order.status || '').trim().toLowerCase();
  if (order.isDeleted === true || st === 'cancelled' || st === 'deleted') return '';
  const totalPayable = Math.max(0, Math.round(Number(order.totalPayable) || 0));
  const actualPaid = Math.max(0, Math.round(Number(order.actualPaid) || 0));
  const creditOffset = Math.max(
    0,
    Math.round(Number(order.supplierCreditOffsetApprovedVnd ?? order.supplierCreditOffsetVnd) || 0)
  );
  const coveredPaid = actualPaid + creditOffset;
  if (totalPayable > 0 && coveredPaid >= totalPayable) return '';

  const schedules = Array.isArray(order.paymentSchedules) ? order.paymentSchedules : [];
  if (schedules.length > 0) {
    const activeRows = schedules
      .filter((s) => s && typeof s === 'object')
      .map((s) => ({
        dueDate: String(s.dueDate || s.date || '').trim().slice(0, 10),
        amountVnd: Math.max(0, Math.round(Number(s.amountVnd ?? s.amount) || 0)),
        status: String(s.status || '').trim().toLowerCase()
      }))
      .filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s.dueDate) && s.status !== 'cancelled' && s.status !== 'voided')
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

    let paidPool = String(order.paymentScheduleBasis || '').trim().toLowerCase() === 'remaining_payable'
      ? 0
      : coveredPaid;
    for (const s of activeRows) {
      if (s.status === 'paid' || s.status === 'completed') {
        if (s.amountVnd > 0) paidPool = Math.max(0, paidPool - s.amountVnd);
        continue;
      }
      if (s.amountVnd > 0) {
        if (paidPool >= s.amountVnd) {
          paidPool -= s.amountVnd;
          continue;
        }
        return s.dueDate;
      }
      return s.dueDate;
    }
    return '';
  }

  const fallbackIso = String(order.nextPaymentDueDate || order.paymentDueDate || '').trim().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(fallbackIso)) {
    return fallbackIso;
  }
  return '';
}

export function encodeOrderIndexEntry(order = {}) {
  const ls = OPS_LOYALTY_SHORT_CODES[order.loyaltySyncState] || 'N';
  const canonBranch = formatCanonicalBranchCode(order.branchCode || order.branch || '');
  const rawSt = order.isDeleted === true ? 'deleted' : String(order.status || OPS_ITEM_STATUSES.DRAFT_UNSENT);
  const ciCompact = String(order.checkIn || '').slice(0, 10).replace(/-/g, '');
  const entry = {
    c: String(order.orderCode || ''),
    t: String(order.orderType || OPS_ORDER_TYPES.BOOKING).slice(0, 1),
    st: STATUS_SHORT_MAP[rawSt] || rawSt,
    g: sanitizeOpsText(order.guestRepName || '', 30),
    s: String(order.salesEmail || '').toLowerCase().slice(0, 32),
    sn: sanitizeOpsText(order.salesName || '', 36),
    br: sanitizeOpsText(canonBranch || order.branch || '', 12),
    svc: sanitizeOpsText(order.primaryServiceName || '', 32),
    ic: Math.max(0, Number(order.itemCount) || 0),
    ci: ciCompact,
    co: String(order.checkOut || '').slice(0, 10).replace(/-/g, ''),
    rm: Math.max(0, Number(order.totalRooms) || 0),
    tr: Math.max(0, Math.round(Number(order.totalReceivable) || 0)),
    u: Math.floor((Date.parse(order.updatedAt || '') || Date.now()) / 1000)
  };
  // Sparse optional fields (only emitted when non-empty/non-zero so worst-case stays <= 335B UTF-8)
  const ar = Math.max(0, Math.round(Number(order.actualReceived) || 0));
  if (ar > 0) entry.ar = ar;
  const tp = Math.max(0, Math.round(Number(order.totalPayable) || 0));
  if (tp > 0) entry.tp = tp;
  const ap = Math.max(0, Math.round(Number(order.actualPaid) || 0));
  if (ap > 0) entry.ap = ap;
  const ph = sanitizeOpsText(order.guestPhone || '', 14);
  if (ph) entry.ph = ph;
  const ctv = sanitizeOpsText(order.ctvName || '', 20);
  if (ctv) entry.ctv = ctv;
  const cd = sanitizeOpsText(order.primarySupplierCodeRef || '', 16);
  if (cd) entry.cd = cd;
  const sc = sanitizeOpsText(order.primarySupplierCode || order.supplierCode || '', 16).toUpperCase();
  if (sc) entry.sc = sc;
  if (ls !== 'N') entry.ls = ls;
  const at = sanitizeOpsText(order.allotmentTag || '', 14);
  if (at) entry.at = at;
  const sid = sanitizeOpsText(order.salesStaffId || '', 10);
  if (sid) entry.sid = sid;

  // v6.8.5: GMT+7 booked date (YYYYMMDD), active/cancelled hotel check-in deltas (Base36), 6-bit account-group mask
  let bdRaw = String(order.bookedDate || '').slice(0, 10).replace(/-/g, '');
  if (!/^\d{8}$/.test(bdRaw) && (order.bookedAt || order.createdAt)) {
    const parsedMs = Date.parse(order.bookedAt || order.createdAt);
    if (Number.isFinite(parsedMs)) bdRaw = getVnDateParts(parsedMs).isoDate.replace(/-/g, '');
  }
  if (/^\d{8}$/.test(bdRaw)) entry.bd = bdRaw;

  const hdStr = typeof order.hotelCheckInDeltas === 'string' && order.hotelCheckInDeltas
    ? order.hotelCheckInDeltas.slice(0, 16)
    : (Array.isArray(order.activeHotelCheckIns) && order.activeHotelCheckIns.length > 0
      ? encodeHotelCheckInDeltas(ciCompact, order.activeHotelCheckIns, 5)
      : '');
  if (hdStr) entry.hd = hdStr;

  const xdStr = typeof order.cancelledHotelCheckInDeltas === 'string' && order.cancelledHotelCheckInDeltas
    ? order.cancelledHotelCheckInDeltas.slice(0, 16)
    : (Array.isArray(order.cancelledHotelCheckIns) && order.cancelledHotelCheckIns.length > 0
      ? (ciCompact
        ? encodeHotelCheckInDeltas(ciCompact, order.cancelledHotelCheckIns, 4)
        : order.cancelledHotelCheckIns.slice(0, 2).map((d) => String(d || '').replace(/-/g, '').slice(-6)).filter(Boolean).join(','))
      : '');
  if (xdStr) entry.xd = xdStr;

  const coCompact = entry.co || '';
  const hoStr = typeof order.hotelCheckOutDeltas === 'string' && order.hotelCheckOutDeltas
    ? order.hotelCheckOutDeltas.slice(0, 16)
    : (Array.isArray(order.activeHotelCheckOuts) && order.activeHotelCheckOuts.length > 0 && coCompact
      ? encodeHotelCheckInDeltas(coCompact, order.activeHotelCheckOuts, 5)
      : '');
  if (hoStr && hoStr !== '0') entry.ho = hoStr;

  const amMask = Math.max(0, Math.min(63, Math.floor(Number(order.confirmedAccountMask ?? order.accountMask) || 0)));
  if (amMask > 0) entry.am = amMask;

  const lkChar = order.isLocked === true ? '1' : '0';
  const csChar = COMM_SHORT_MAP[String(order.commissionStatus || '').toLowerCase()] || 'P';
  const ivChar = INV_SHORT_MAP[String(order.invoiceStatus || '').toLowerCase()] || '_';
  const drChar = order.deleteRequested === true ? '1' : '0';
  const cmChar = COMMENT_EDIT_SHORT_MAP[String(order.editRequestState || '').toLowerCase()] || '_';
  const rfChar = Number(order.customerRefundRemaining || 0) > 0 ? '1' : '0';
  const packedFlags = `${lkChar}${csChar}${ivChar}${drChar}${cmChar}${rfChar}`;
  if (packedFlags !== '0P_0_0') entry.fl = packedFlags;
  const nm = Math.max(0, Number(order.netMissingCount) || 0);
  if (nm > 0) entry.nm = nm;
  if (order.codeReturnedToCustomer === true) entry.cr = 1;
  if (order.unreturnedCodeItemsCount !== undefined && order.unreturnedCodeItemsCount !== null) {
    const uc = Math.max(0, Math.floor(Number(order.unreturnedCodeItemsCount) || 0));
    if (uc > 0) entry.uc = uc;
  }
  const qrTot = Math.max(0, Math.round(Number(order.dynamicQrReceivedTotal) || 0));
  if (qrTot > 0) entry.qr = qrTot;
  if (order.qrPointAwarded === true || order.paidViaQr === true) entry.qp = 1;
  if (order.hasAccountingNote === true || Boolean(String(order.accountingNote || '').trim())) entry.an = 1;

  // T29-M06: Protected compressed nextPaymentDueDate ("YYYYMMDD", ~14B) — NEVER deleted by 335B trim stages
  const pdIso = computeNextPaymentDueDate(order);
  const pdCompact = pdIso ? pdIso.replace(/-/g, '') : '';
  if (/^\d{8}$/.test(pdCompact)) entry.pd = pdCompact;

  // M35.15 / M35.17: Sparse 1-char order customerSource (NEVER emits for legacy empty orders)
  const ordSrcKey = getStrictOrderCustomerSourceKey(order.customerSource || '');
  if (ordSrcKey && CUSTOMER_SOURCE_SHORT_MAP[ordSrcKey]) {
    entry.sr = CUSTOMER_SOURCE_SHORT_MAP[ordSrcKey];
  }

  // v6.11.77 (M23): Protected 1-char customerType ('C'=CTV, 'A'=AGENCY, 'R'=RETAIL) — NEVER stripped!
  const rawCustType = String(order.customerType || '').trim();
  if (rawCustType) {
    const normCt = normalizeCustomerTypeV6812(rawCustType);
    if (CUSTOMER_TYPE_SHORT_MAP[normCt]) {
      entry.ct = CUSTOMER_TYPE_SHORT_MAP[normCt];
    }
  }

  // Hard UTF-8 <= 335B cap guard (v6.11.77 M23 + v6.11.98 #9):
  // - NEVER strips `ct`, `pd`, `sr`; protects `sc` (primarySupplierCode) & `cd` (primarySupplierCodeRef)
  //   so Commit 2027 / NCC production never loses supplier attribution on long Vietnamese bookings!
  // - Preserves `svc` >= 20-28 chars & `ctv` >= 14-20 chars when possible.
  // - Drops secondary fields (`at`, `ph`, `ls`, `sn`, `ho`) BEFORE ever trimming/dropping `cd` or `sc`.
  let serialized = JSON.stringify(entry);
  if (INDEX_UTF8_ENC.encode(serialized).length > 335) {
    if (entry.at) delete entry.at;
    entry.g = sanitizeOpsText(entry.g || '', 20);
    entry.svc = sanitizeOpsText(entry.svc || '', 28);
    if (entry.ctv) entry.ctv = sanitizeOpsText(entry.ctv, 18);
    serialized = JSON.stringify(entry);
  }
  if (INDEX_UTF8_ENC.encode(serialized).length > 335) {
    if (entry.ph) delete entry.ph;
    if (entry.ls) delete entry.ls;
    entry.g = sanitizeOpsText(entry.g || '', 16);
    entry.svc = sanitizeOpsText(entry.svc || '', 26);
    if (entry.ctv) entry.ctv = sanitizeOpsText(entry.ctv, 16);
    serialized = JSON.stringify(entry);
  }
  if (INDEX_UTF8_ENC.encode(serialized).length > 335) {
    // Drop `sn` (36B, RAM-hydrated from staff directory) and `ho` BEFORE ever touching `cd` or `sc`!
    if (entry.sn) delete entry.sn;
    if (entry.ho) delete entry.ho;
    entry.g = sanitizeOpsText(entry.g || '', 12);
    entry.svc = sanitizeOpsText(entry.svc || '', 22);
    if (entry.ctv) entry.ctv = sanitizeOpsText(entry.ctv, 14);
    serialized = JSON.stringify(entry);
  }
  if (INDEX_UTF8_ENC.encode(serialized).length > 335) {
    entry.g = sanitizeOpsText(entry.g || '', 8);
    entry.svc = sanitizeOpsText(entry.svc || '', 20);
    if (entry.ctv) entry.ctv = sanitizeOpsText(entry.ctv, 12);
    serialized = JSON.stringify(entry);
  }
  if (INDEX_UTF8_ENC.encode(serialized).length > 335) {
    // Extreme multi-byte fallback: keep `ct`, `pd`, `sr`, `sc`, `cd` protected; drop `ctv` before `svc`
    if (entry.ctv) delete entry.ctv;
    entry.g = sanitizeOpsText(entry.g || '', 6);
    entry.svc = sanitizeOpsText(entry.svc || '', 18);
    serialized = JSON.stringify(entry);
  }
  if (INDEX_UTF8_ENC.encode(serialized).length > 335) {
    entry.svc = sanitizeOpsText(entry.svc || '', 12);
    entry.g = sanitizeOpsText(entry.g || '', 3);
    serialized = JSON.stringify(entry);
  }
  if (INDEX_UTF8_ENC.encode(serialized).length > 335) {
    // Absolute last-resort cap guard: trim `cd` / `svc` / `g` before ever dropping `cd`, and keep `sc` last!
    if (entry.cd) delete entry.cd;
    serialized = JSON.stringify(entry);
  }
  if (INDEX_UTF8_ENC.encode(serialized).length > 335) {
    entry.svc = sanitizeOpsText(entry.svc || '', 8);
    entry.g = sanitizeOpsText(entry.g || '', 1);
    serialized = JSON.stringify(entry);
  }
  if (INDEX_UTF8_ENC.encode(serialized).length > 335) {
    if (entry.sc) delete entry.sc;
    serialized = JSON.stringify(entry);
  }
  return serialized;
}

export function decodeOrderIndexEntry(raw) {
  if (!raw) return null;
  let e;
  try {
    e = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    return null;
  }
  if (!e || typeof e !== 'object' || !e.c) return null;
  const typeMap = { B: OPS_ORDER_TYPES.BOOKING, R: OPS_ORDER_TYPES.RETAIL_SERVICE, T: OPS_ORDER_TYPES.TOUR_GROUP };
  const lsRev = { N: 'NONE', PC: 'PENDING_CREDIT', CR: 'CREDITED', GR: 'REVERSAL_PENDING_REVIEW', AP: 'ADJUSTMENT_PENDING' };
  const tr = Number(e.tr) || 0;
  const ar = Number(e.ar) || 0;
  const status = STATUS_SHORT_REV[e.st] || e.st || OPS_ITEM_STATUSES.DRAFT_UNSENT;
  const fl = typeof e.fl === 'string' && e.fl.length >= 4 ? e.fl : '';
  const isLocked = fl ? fl[0] === '1' : e.lk === 1;
  const csKey = fl ? fl[1] : e.cs;
  const ivKey = fl ? (fl[2] === '_' ? '' : fl[2]) : e.iv;
  const deleteRequested = fl ? fl[3] === '1' : e.dr === 1;
  const cmKey = fl.length >= 5 && fl[4] !== '_' ? fl[4] : '';
  const hasPendingRefund = fl.length >= 6 ? fl[5] === '1' : false;
  const checkInIso = expandCompactIso(e.ci || '');
  const checkOutIso = expandCompactIso(e.co || '');
  const activeHotelCheckIns = e.hd
    ? decodeHotelCheckInDeltas(checkInIso, e.hd)
    : (checkInIso ? [checkInIso] : []);
  const activeHotelCheckOuts = e.ho && checkOutIso
    ? decodeHotelCheckInDeltas(checkOutIso, e.ho)
    : (checkOutIso ? [checkOutIso] : []);
  const cancelledHotelCheckIns = e.xd
    ? decodeHotelCheckInDeltas(checkInIso, e.xd).filter((d, idx) => !(checkInIso && idx === 0 && !String(e.xd).split(',').includes('0')))
    : [];
  const customerSource = CUSTOMER_SOURCE_SHORT_REV[e.sr] || '';
  const customerSourceLabel = customerSource ? (CRM_CUSTOMER_SOURCE_LABELS[customerSource] || '') : '';
  const customerType = CUSTOMER_TYPE_SHORT_REV[e.ct] || '';
  return {
    orderCode: e.c,
    orderType: typeMap[e.t] || OPS_ORDER_TYPES.BOOKING,
    status,
    isDeleted: status === 'deleted',
    guestRepName: e.g || '',
    guestPhone: e.ph || '',
    ctvName: e.ctv || '',
    customerType,
    customerSource,
    customerSourceLabel,
    salesEmail: e.s || '',
    salesName: e.sn || '',
    salesStaffId: e.sid || '',
    branch: e.br || '',
    branchCode: e.bc || formatCanonicalBranchCode(e.br || ''),
    primaryServiceName: e.svc || '',
    itemCount: Number(e.ic) || 0,
    bookedDate: expandCompactIso(e.bd || ''),
    checkIn: checkInIso,
    checkOut: checkOutIso,
    activeHotelCheckIns,
    activeHotelCheckOuts,
    cancelledHotelCheckIns,
    confirmedAccountMask: Math.max(0, Math.min(63, Number(e.am) || 0)),
    editRequestState: COMMENT_EDIT_SHORT_REV[cmKey] || '',
    hasPendingRefund,
    indexSchemaV685: fl.length >= 6 || Boolean(e.bd || e.hd || e.xd || e.am),
    totalRooms: Number(e.rm) || 0,
    primarySupplierCodeRef: e.cd || '',
    primarySupplierCode: e.sc ? String(e.sc).toUpperCase() : '',
    totalReceivable: tr,
    actualReceived: ar,
    remainingReceivable: Math.max(0, tr - ar),
    dynamicQrReceivedTotal: Math.max(0, Math.round(Number(e.qr) || 0)),
    normalBankReceivedTotal: Math.max(0, ar - Math.max(0, Math.round(Number(e.qr) || 0))),
    hasQrPayment: Math.max(0, Math.round(Number(e.qr) || 0)) > 0,
    hasNormalTransferPayment: Math.max(0, ar - Math.max(0, Math.round(Number(e.qr) || 0))) > 0,
    paymentMethodTag: (() => {
      const qAmt = Math.max(0, Math.round(Number(e.qr) || 0));
      const nAmt = Math.max(0, ar - qAmt);
      if (qAmt > 0 && nAmt > 0) return 'mixed_qr_and_transfer';
      if (qAmt > 0) return 'qr_tingee';
      if (ar > 0) return 'bank_transfer';
      return 'unpaid';
    })(),
    paymentMethodLabel: (() => {
      const qAmt = Math.max(0, Math.round(Number(e.qr) || 0));
      const nAmt = Math.max(0, ar - qAmt);
      if (qAmt > 0 && nAmt > 0) return 'QR + CK thường';
      if (qAmt > 0) return 'QR Tingee';
      if (ar > 0) return 'Chuyển khoản thường';
      return '';
    })(),
    qrPointAwarded: e.qp === 1,
    totalPayable: Number(e.tp) || 0,
    actualPaid: Number(e.ap) || 0,
    nextPaymentDueDate: expandCompactIso(e.pd || ''),
    isLocked,
    commissionStatus: COMM_SHORT_REV[csKey] || (isLocked ? 'approved' : 'pending'),
    invoiceStatus: INV_SHORT_REV[ivKey] || '',
    deleteRequested,
    netMissingCount: Number(e.nm) || 0,
    codeReturnedToCustomer: e.cr === 1,
    ...(e.uc !== undefined ? { unreturnedCodeItemsCount: Math.max(0, Number(e.uc) || 0) } : {}),
    loyaltySyncState: lsRev[e.ls] || 'NONE',
    hasAccountingNote: e.an === 1,
    allotmentTag: e.at || '',
    updatedAtEpoch: Number(e.u) || 0
  };
}

/**
 * v6.9.5 (T23-M10 & M11.09) + v6.11.98 (#9): Extract canonical supplierCode strictly from explicit codes
 * (accepts short/canonical codes like KS153/KS0153/XE001 AND hyphenated/underscored NCC codes like NCC-000153;
 * NEVER fuzzy-guesses by hotel name).
 */
const PRIMARY_SUPPLIER_CODE_RE = /^(?:[A-Z]{2,6}\d{2,}|NCC[-_]?\d{3,8})$/;

export function resolveOrderPrimarySupplierCode(order = {}, items = []) {
  const direct = sanitizeOpsText(order?.primarySupplierCode || order?.supplierCode || '', 24).toUpperCase();
  if (direct && PRIMARY_SUPPLIER_CODE_RE.test(direct)) return direct;
  if (Array.isArray(items)) {
    for (const it of items) {
      const code = sanitizeOpsText(it?.supplierCode || '', 24).toUpperCase();
      if (code && PRIMARY_SUPPLIER_CODE_RE.test(code)) return code;
    }
  }
  return direct;
}

/**
 * v6.9.5 (T23-M11.09): Standardized email labels — "Email đặt phòng" for Hotel/Resort/Villa vs "Email đặt dịch vụ" for other services.
 */
export function getSupplierEmailFieldLabels(serviceType = '') {
  const norm = String(serviceType || '').trim().toLowerCase();
  const isHotel = !norm || /hotel|resort|villa|khach|khách|luu_tru|lưu trú|phong|phòng|stay|ks/.test(norm);
  return {
    isHotel,
    toLabel: isHotel ? 'Email đặt phòng (To)' : 'Email đặt dịch vụ (To)',
    ccLabel: isHotel ? 'Email đặt phòng (CC)' : 'Email đặt dịch vụ (CC)',
    shortLabel: isHotel ? 'Email đặt phòng' : 'Email đặt dịch vụ'
  };
}

/**
 * Evaluate UNC missing reminder state (24h and 2h before uncDueAt).
 * Only triggers when order has code, is not cancelled, lacks UNC files, and due date is still in future/imminent.
 */
export function computeUncReminders(order = {}, items = [], nowMs = Date.now()) {
  if (!order.orderCode || order.status === OPS_ITEM_STATUSES.CANCELLED) return [];
  const alerts = [];
  for (const it of (Array.isArray(items) ? items : [])) {
    if (!it || it.itemStatus === OPS_ITEM_STATUSES.CANCELLED) continue;
    const hasUnc = Array.isArray(it.uncFiles) && it.uncFiles.length > 0;
    if (hasUnc || !it.uncDueAt) continue;
    const dueMs = Date.parse(it.uncDueAt);
    if (!Number.isFinite(dueMs)) continue;
    const hoursLeft = (dueMs - nowMs) / 3600000;
    if (hoursLeft <= 0) continue; // Only remind while still before deadline
    if (hoursLeft <= 2) {
      alerts.push({
        orderCode: order.orderCode,
        itemId: it.itemId || '',
        supplierName: it.supplierName || '',
        tier: '2h_urgent',
        hoursLeft: Math.round(hoursLeft * 10) / 10,
        notifySales: true,
        notifyManager: true
      });
    } else if (hoursLeft <= 24) {
      alerts.push({
        orderCode: order.orderCode,
        itemId: it.itemId || '',
        supplierName: it.supplierName || '',
        tier: '24h_warning',
        hoursLeft: Math.round(hoursLeft * 10) / 10,
        notifySales: true,
        notifyManager: false
      });
    }
  }
  return alerts;
}

/**
 * v6.8.13 (#2 & #13): Permanent Commit deduction idempotency key (NEVER hashes confirmationSource).
 * Anchor = itemId (for attached order item) OR threadDocId (for pending-attach booking).
 */
export function buildCommitDeductIdempotencyKey(dataEnv, anchorId, fundId) {
  const envTag = dataEnv === 'live' ? 'live' : 'pilot';
  const anchor = cleanOpsDocId(String(anchorId || '').trim(), 64);
  const fund = cleanOpsDocId(String(fundId || 'DEFAULT').trim().toUpperCase(), 48);
  return cleanOpsDocId(`commit_deduct__${envTag}__${anchor}__${fund}`, 128);
}

/**
 * v6.8.13 (#2): O(1) lookup index doc ID for active booking thread watching (GAS M1-Bounded).
 */
export function buildGasWatchIndexDocId(dataEnv, threadDocId) {
  const envTag = dataEnv === 'live' ? 'live' : 'pilot';
  const tid = cleanOpsDocId(String(threadDocId || '').trim(), 96);
  return cleanOpsDocId(`watch__${envTag}__${tid}`, 128);
}

/**
 * v6.8.13 (#5): O(1) lookup index doc ID for pending check-out loyalty items.
 */
export function buildPendingLoyaltyIndexDocId(dataEnv, canonicalKey) {
  const envTag = dataEnv === 'live' ? 'live' : 'pilot';
  const key = cleanOpsDocId(String(canonicalKey || '').trim(), 96);
  return cleanOpsDocId(`loyalty_pending__${envTag}__${key}`, 128);
}

/**
 * v6.8.26 (#18, #19, #21 — Contract L3):
 * - Short 3-digit supplier codes (KS001..KS999 -> KS1000, no hyphen, no year, never reset)
 * - 1-way Web Live -> 2 Nguồn hàng tabs (3 trailing columns only; never touches Col U or Pilot)
 * - 6 canonical Supplier Price Sheet statuses + NCC CHƯA CÓ GIÁ tab (gid=2026122206)
 * - Cross-period actual stay night splitter (checkIn <= night < checkOut)
 */
export const SHORT_SUPPLIER_TYPE_PREFIXES = Object.freeze({
  hotel: 'KS',
  car: 'XE',
  vehicle: 'XE',
  ticket: 'VE',
  flight: 'MB',
  landtour: 'LT',
  tour: 'LT',
  other: 'KHAC'
});

export const SHORT_SUPPLIER_CODE_RE = /^(?:KS\d{3,}|VE\d{3,}|VMB\d{2,}|XE\d{2,}|NH\d{2,}|TOUR\d{3,}|DT\d{2,}|TT\d{2,}|MB\d{3,}|LT\d{3,}|KHAC\d{3,})$/;

export function prefixForShortSupplierType(serviceType) {
  const key = String(serviceType || 'other').trim().toLowerCase();
  return SHORT_SUPPLIER_TYPE_PREFIXES[key] || SHORT_SUPPLIER_TYPE_PREFIXES.other;
}

export function formatShortSupplierCodeV6826(serviceType, seq) {
  const prefix = prefixForShortSupplierType(serviceType);
  const num = Math.max(1, Math.floor(Number(seq) || 1));
  return `${prefix}${String(num).padStart(3, '0')}`;
}

export function normalizeShortSupplierCode(raw) {
  const clean = String(raw || '').trim().toUpperCase().replace(/[\s-]+/g, '');
  return SHORT_SUPPLIER_CODE_RE.test(clean) ? clean : '';
}

export const NGUON_HANG_LIVE_SYNC_SPEC = Object.freeze({
  tabs: Object.freeze(['KS TOÀN QUỐC', 'COMMIT - VOUCHER - TOP ACCOUNT']),
  trailingColumns: Object.freeze(['Mã NCC Web Live', 'Nhóm Quỹ Web Live', 'Trạng thái Bảng giá']),
  protectedColumns: Object.freeze(['MÃ NỘI BỘ', 'Email đặt dịch vụ', 'CC', 'Link', 'Phụ trách', 'Ghi chú']),
  pilotBlocked: true,
  zeroWipeMinRows: 1,
  unpricedTab: Object.freeze({ title: 'NCC CHƯA CÓ GIÁ', gid: 2026122206 })
});

export const SUPPLIER_PRICE_SHEET_STATUSES = Object.freeze({
  HAS_PRICE_SHEET: 'HAS_PRICE_SHEET',
  NOT_PRICED_YET: 'NOT_PRICED_YET',
  PRICED_UNLINKED: 'PRICED_UNLINKED',
  PRICE_EXPIRED: 'PRICE_EXPIRED',
  PRICE_SOURCE_UNKNOWN: 'PRICE_SOURCE_UNKNOWN',
  NO_PRICE_NEEDED: 'NO_PRICE_NEEDED'
});

export const SUPPLIER_PRICE_SHEET_LABELS = Object.freeze({
  HAS_PRICE_SHEET: 'Có bảng giá',
  NOT_PRICED_YET: 'Chưa làm giá',
  PRICED_UNLINKED: 'Đã có giá nhưng chưa ghép mã',
  PRICE_EXPIRED: 'Giá đã hết hạn',
  PRICE_SOURCE_UNKNOWN: 'Chưa xác định nguồn giá',
  NO_PRICE_NEEDED: 'Không cần bảng giá'
});

export function evaluateProgramDateEligibilityT30(program = {}, opts = {}) {
  const p = program && typeof program === 'object' ? program : {};
  const bookingDateIso = String(opts.bookingDateIso || getVnDateParts().isoDate).slice(0, 10);
  const stayFromIso = String(opts.stayFromIso || '').slice(0, 10);
  const stayToIso = String(opts.stayToIso || stayFromIso || '').slice(0, 10);
  const isConfirmedBooking = opts.isConfirmedBooking === true;

  if (isConfirmedBooking) {
    return {
      eligible: true,
      lockedConfirmedBooking: true,
      reason: 'CONFIRMED_BOOKING_PRICE_LOCKED'
    };
  }

  const bookFrom = String(p.bookFrom || p.bookingFrom || '').trim().slice(0, 10);
  const bookTo = String(p.bookTo || p.bookingTo || '').trim().slice(0, 10);
  const stayFrom = String(p.stayFrom || p.validFrom || p.fromDate || '').trim().slice(0, 10);
  const stayTo = String(p.stayTo || p.validTo || p.toDate || p.expiresAt || '').trim().slice(0, 10);
  const ebMinRaw = Number(p.earlyBirdMinDays ?? p.minAdvanceDays ?? p.earlyBirdDays ?? 0);
  const earlyBirdMinDays = Number.isFinite(ebMinRaw) && ebMinRaw > 0 ? Math.floor(ebMinRaw) : 0;

  if (/^\d{4}-\d{2}-\d{2}$/.test(bookFrom) && bookingDateIso < bookFrom) {
    return { eligible: false, reason: 'BOOKING_BEFORE_WINDOW', bookFrom, bookTo };
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(bookTo) && bookingDateIso > bookTo) {
    return { eligible: false, reason: 'BOOKING_WINDOW_EXPIRED', bookFrom, bookTo };
  }

  if (stayFromIso && /^\d{4}-\d{2}-\d{2}$/.test(stayFromIso)) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(stayFrom) && stayFromIso < stayFrom) {
      return { eligible: false, reason: 'STAY_BEFORE_WINDOW', stayFrom, stayTo };
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(stayTo) && stayToIso > stayTo) {
      return { eligible: false, reason: 'STAY_AFTER_WINDOW', stayFrom, stayTo };
    }
    if (earlyBirdMinDays > 0) {
      const leadDays = diffIsoNights(bookingDateIso, stayFromIso);
      if (!Number.isFinite(leadDays) || leadDays < earlyBirdMinDays) {
        return {
          eligible: false,
          reason: 'EARLY_BIRD_MIN_DAYS_NOT_MET',
          earlyBirdMinDays,
          actualLeadDays: Number.isFinite(leadDays) ? leadDays : 0
        };
      }
    }
  } else {
    // General catalog sellability check (when no specific stay dates provided):
    // Program is sellable if stay window has not ended AND booking window has not ended
    // AND if earlyBirdMinDays > 0, at least one stay date in [stayFrom..stayTo] is >= bookingDate + earlyBirdMinDays.
    if (/^\d{4}-\d{2}-\d{2}$/.test(stayTo) && stayTo < bookingDateIso) {
      return { eligible: false, reason: 'STAY_WINDOW_EXPIRED', stayFrom, stayTo };
    }
    if (earlyBirdMinDays > 0 && /^\d{4}-\d{2}-\d{2}$/.test(stayTo)) {
      const maxLead = diffIsoNights(bookingDateIso, stayTo);
      if (!Number.isFinite(maxLead) || maxLead < earlyBirdMinDays) {
        return {
          eligible: false,
          reason: 'EARLY_BIRD_WINDOW_EXPIRED',
          earlyBirdMinDays,
          maxPossibleLeadDays: Number.isFinite(maxLead) ? maxLead : 0
        };
      }
    }
  }

  return { eligible: true, reason: 'OK' };
}

export function evaluateSupplierPriceSheetStatus(supplier = {}, catalogEntry = null, nowIso = '', options = null) {
  const sup = supplier && typeof supplier === 'object' ? supplier : {};
  const opts = options && typeof options === 'object' ? options : {};
  const today = String(nowIso || getVnDateParts().isoDate).slice(0, 10);
  if (sup.noPriceNeeded === true || sup.priceSheetStatus === SUPPLIER_PRICE_SHEET_STATUSES.NO_PRICE_NEEDED) {
    return {
      status: SUPPLIER_PRICE_SHEET_STATUSES.NO_PRICE_NEEDED,
      label: SUPPLIER_PRICE_SHEET_LABELS.NO_PRICE_NEEDED,
      needsCheck: false,
      link: ''
    };
  }
  const hasSupplierCode = Boolean(String(sup.shortSupplierCode || sup.supplierCode || '').trim());
  const linkedFacilityId = String(sup.facilityId || sup.catalogHotelId || sup.hotelId || '').trim();
  const cat = catalogEntry && typeof catalogEntry === 'object' ? catalogEntry : null;

  if (!cat) {
    if (opts.catalogAvailable === false || sup.priceSourceUnmatched === true) {
      return {
        status: SUPPLIER_PRICE_SHEET_STATUSES.PRICE_SOURCE_UNKNOWN,
        label: `${SUPPLIER_PRICE_SHEET_LABELS.PRICE_SOURCE_UNKNOWN} (Chờ đối chiếu)`,
        needsCheck: true,
        link: String(sup.priceSheetUrl || '')
      };
    }
    if (!linkedFacilityId && sup.hasUnlinkedPriceSheet === true) {
      return {
        status: SUPPLIER_PRICE_SHEET_STATUSES.PRICED_UNLINKED,
        label: SUPPLIER_PRICE_SHEET_LABELS.PRICED_UNLINKED,
        needsCheck: true,
        link: String(sup.priceSheetUrl || '')
      };
    }
    if (opts.requireCatalogLink === true && !linkedFacilityId) {
      return {
        status: SUPPLIER_PRICE_SHEET_STATUSES.PRICE_SOURCE_UNKNOWN,
        label: `${SUPPLIER_PRICE_SHEET_LABELS.PRICE_SOURCE_UNKNOWN} (Chưa ghép nguồn)`,
        needsCheck: true,
        link: String(sup.priceSheetUrl || '')
      };
    }
    return {
      status: SUPPLIER_PRICE_SHEET_STATUSES.NOT_PRICED_YET,
      label: SUPPLIER_PRICE_SHEET_LABELS.NOT_PRICED_YET,
      needsCheck: false,
      link: ''
    };
  }

  if (!hasSupplierCode || !linkedFacilityId) {
    return {
      status: SUPPLIER_PRICE_SHEET_STATUSES.PRICED_UNLINKED,
      label: SUPPLIER_PRICE_SHEET_LABELS.PRICED_UNLINKED,
      needsCheck: true,
      link: String(cat.sheetUrl || sup.priceSheetUrl || '')
    };
  }

  // Only mark PRICE_EXPIRED when evidence proves ALL periods/programs are expired and ZERO active/future sellable periods exist
  const periods = Array.isArray(cat.periods)
    ? cat.periods
    : (Array.isArray(cat.programs)
      ? cat.programs
      : (Array.isArray(cat.effectiveRateWindows) ? cat.effectiveRateWindows : []));
  if (!periods.length) {
    if (cat.noPricePrograms === true) {
      return {
        status: SUPPLIER_PRICE_SHEET_STATUSES.NOT_PRICED_YET,
        label: SUPPLIER_PRICE_SHEET_LABELS.NOT_PRICED_YET,
        needsCheck: false,
        link: String(cat.sheetUrl || sup.priceSheetUrl || '')
      };
    }
    return {
      status: SUPPLIER_PRICE_SHEET_STATUSES.PRICE_SOURCE_UNKNOWN,
      label: `${SUPPLIER_PRICE_SHEET_LABELS.PRICE_SOURCE_UNKNOWN} (Cần kiểm)`,
      needsCheck: true,
      link: String(cat.sheetUrl || sup.priceSheetUrl || '')
    };
  }

  let validEvaluated = 0;
  let hasActiveOrFuture = false;
  let hasUnreadableDate = false;
  for (const p of periods) {
    const endRaw = String(p?.stayTo || p?.validTo || p?.toDate || p?.expiresAt || '').trim().slice(0, 10);
    const bookToRaw = String(p?.bookTo || p?.bookingTo || '').trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(endRaw) && !/^\d{4}-\d{2}-\d{2}$/.test(bookToRaw)) {
      hasUnreadableDate = true;
      continue;
    }
    validEvaluated += 1;
    const check = evaluateProgramDateEligibilityT30(p, { bookingDateIso: today });
    if (check.eligible) {
      hasActiveOrFuture = true;
    }
  }

  if (hasActiveOrFuture) {
    return {
      status: SUPPLIER_PRICE_SHEET_STATUSES.HAS_PRICE_SHEET,
      label: SUPPLIER_PRICE_SHEET_LABELS.HAS_PRICE_SHEET,
      needsCheck: false,
      link: String(cat.sheetUrl || sup.priceSheetUrl || '')
    };
  }
  if (validEvaluated > 0 && !hasUnreadableDate) {
    return {
      status: SUPPLIER_PRICE_SHEET_STATUSES.PRICE_EXPIRED,
      label: SUPPLIER_PRICE_SHEET_LABELS.PRICE_EXPIRED,
      needsCheck: true,
      link: String(cat.sheetUrl || sup.priceSheetUrl || '')
    };
  }
  return {
    status: SUPPLIER_PRICE_SHEET_STATUSES.PRICE_SOURCE_UNKNOWN,
    label: `${SUPPLIER_PRICE_SHEET_LABELS.PRICE_SOURCE_UNKNOWN} (Cần kiểm)`,
    needsCheck: true,
    link: String(cat.sheetUrl || sup.priceSheetUrl || '')
  };
}

export function buildSupplierCodeMappingPreview(suppliers = []) {
  const list = Array.isArray(suppliers) ? suppliers : [];
  const nextSeqByPrefix = new Map();
  const seenFacility = new Map();
  const rows = [];

  for (const s of list) {
    const existingShort = normalizeShortSupplierCode(s?.shortSupplierCode || s?.supplierCode);
    if (existingShort) {
      const m = /^([A-Z]+)(\d+)$/.exec(existingShort);
      if (m) {
        const cur = nextSeqByPrefix.get(m[1]) || 0;
        nextSeqByPrefix.set(m[1], Math.max(cur, Number(m[2])));
      }
    }
  }

  for (const s of list) {
    if (!s || typeof s !== 'object') continue;
    const facId = String(s.facilityId || s.hotelId || '').trim();
    const legacyCode = String(s.legacySupplierCode || s.supplierCode || '').trim().toUpperCase();
    const existingShort = normalizeShortSupplierCode(s.shortSupplierCode || s.supplierCode);
    const prefix = prefixForShortSupplierType(s.serviceType || 'hotel');
    let proposedShortCode = existingShort;
    let status = existingShort ? 'ALREADY_MAPPED' : 'READY_TO_ASSIGN';
    if (!proposedShortCode) {
      const next = (nextSeqByPrefix.get(prefix) || 0) + 1;
      nextSeqByPrefix.set(prefix, next);
      proposedShortCode = formatShortSupplierCodeV6826(s.serviceType || 'hotel', next);
    }
    if (!facId) {
      status = 'MISSING_FACILITY';
    } else if (seenFacility.has(facId)) {
      status = 'DUPLICATE_FACILITY';
    } else {
      seenFacility.set(facId, proposedShortCode);
    }
    rows.push({
      supplierId: String(s.id || s.supplierCode || ''),
      supplierName: sanitizeOpsText(s.name || s.supplierName || '', 120),
      facilityId: facId,
      legacyCode,
      proposedShortCode,
      legacyCodes: Array.isArray(s.legacyCodes) ? s.legacyCodes : (legacyCode && legacyCode !== proposedShortCode ? [legacyCode] : []),
      status
    });
  }
  return {
    total: rows.length,
    duplicateCount: rows.filter((r) => r.status === 'DUPLICATE_FACILITY').length,
    missingFacilityCount: rows.filter((r) => r.status === 'MISSING_FACILITY').length,
    columnATouched: false,
    rows
  };
}

export function splitSupplierOrderNightsByPeriod(items = [], periodStartIso = '', periodEndIso = '') {
  const start = parseIsoDateParts(periodStartIso);
  const end = parseIsoDateParts(periodEndIso);
  if (!start || !end || end.ms < start.ms) {
    return { totalNightsInPeriod: 0, orderIds: [], perItem: [] };
  }
  const orderSet = new Set();
  const perItem = [];
  let totalNightsInPeriod = 0;
  for (const it of (Array.isArray(items) ? items : [])) {
    if (!it || it.isDeleted === true || it.status === 'cancelled' || it.itemStatus === 'cancelled') continue;
    const ci = parseIsoDateParts(it.checkIn);
    const co = parseIsoDateParts(it.checkOut);
    if (!ci || !co || co.ms <= ci.ms) continue;
    const rooms = Math.max(1, Math.floor(Number(it.rooms ?? it.qty ?? 1) || 1));
    let nightsIn = 0;
    let cursor = ci.ms;
    let guard = 0;
    while (cursor < co.ms && guard < 366) {
      if (cursor >= start.ms && cursor <= end.ms) nightsIn += 1;
      cursor += 86400000;
      guard += 1;
    }
    if (nightsIn > 0) {
      const roomNights = nightsIn * rooms;
      totalNightsInPeriod += roomNights;
      if (it.orderCode) orderSet.add(String(it.orderCode));
      perItem.push({ orderCode: String(it.orderCode || ''), nightsInPeriod: nightsIn, roomNightsInPeriod: roomNights });
    }
  }
  return { totalNightsInPeriod, orderIds: Array.from(orderSet), perItem };
}

export function extractActiveHotelCheckOuts(order = {}, items = []) {
  const list = Array.isArray(items) && items.length > 0 ? items : (Array.isArray(order.items) ? order.items : []);
  const dates = new Set();
  for (const it of list) {
    if (!it || typeof it !== 'object') continue;
    const st = String(it.itemStatus || it.status || '').trim().toLowerCase();
    if (st === 'cancelled' || st === 'deleted') continue;
    const svc = String(it.serviceType || 'hotel').trim().toLowerCase();
    if (svc && svc !== 'hotel' && svc !== 'room' && svc !== 'resort' && svc !== 'villa' && svc !== 'combo') continue;
    const co = String(it.checkOut || '').trim().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(co)) dates.add(co);
  }
  if (!dates.size && String(order.status || '').toLowerCase() !== 'cancelled') {
    const rawArr = Array.isArray(order.activeHotelCheckOuts) ? order.activeHotelCheckOuts : [];
    for (const d of rawArr) {
      const co = String(d || '').trim().slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(co)) dates.add(co);
    }
    const topCo = String(order.checkOut || '').trim().slice(0, 10);
    if (!dates.size && /^\d{4}-\d{2}-\d{2}$/.test(topCo)) dates.add(topCo);
  }
  return Array.from(dates).sort();
}

export function extractCancelledHotelCheckOuts(order = {}, items = []) {
  const list = Array.isArray(items) && items.length > 0 ? items : (Array.isArray(order.items) ? order.items : []);
  const dates = new Set();
  for (const it of list) {
    if (!it || typeof it !== 'object') continue;
    const st = String(it.itemStatus || it.status || '').trim().toLowerCase();
    if (st !== 'cancelled') continue;
    const co = String(it.checkOut || '').trim().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(co)) dates.add(co);
  }
  if (!dates.size && String(order.status || '').toLowerCase() === 'cancelled') {
    const topCo = String(order.checkOut || '').trim().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(topCo)) dates.add(topCo);
  }
  return Array.from(dates).sort();
}

export function mergeActivePendingPtcNos(existing = [], { add = '', remove = '' } = {}) {
  const set = new Set(
    (Array.isArray(existing) ? existing : [])
      .map((x) => String(x || '').trim().toUpperCase())
      .filter((x) => /^PTC\d{3,}$/i.test(x))
  );
  const addClean = String(add || '').trim().toUpperCase();
  if (/^PTC\d{3,}$/i.test(addClean)) set.add(addClean);
  const remClean = String(remove || '').trim().toUpperCase();
  if (remClean) set.delete(remClean);
  return Array.from(set).sort().slice(0, 40);
}

/* ============================================================================
 * Batch 2 (v6.8.29 — Thẻ 19 #6/#8/#10, #7, #9, #13) Shared Contracts
 * ============================================================================ */

export const PHAN_QUYEN_TAB_GID = '2026122219';
export const PHAN_QUYEN_TAB_NAME = 'PHÂN QUYỀN';
export const PHAN_QUYEN_EXPLAIN_TAB_GID = '2026122729';
export const PHAN_QUYEN_EXPLAIN_TAB_NAME = 'GIẢI THÍCH PHÂN QUYỀN';
export const PHAN_QUYEN_RANGE = 'A:BN';
export const PHAN_QUYEN_COL_COUNT = 66;
export const PHAN_QUYEN_LIVE_SYNC_DEFAULT_LOCKED = true;
export const STAFF_IDENTITY_FAST_MAP_DOC_ID = 'staff_identity_fast_map';
export const FILE_CHUAN_CONTACT_TAB_GID = '2026072701';
export const FILE_CHUAN_CONTACT_TAB_NAME = 'THÔNG TIN LIÊN HỆ';

// T29-M06: Strict 3-item KTTT (NV007) Order 3-dot Menu (send_unc removed completely)
export const KTTT_ORDER_MENU_ACTIONS = Object.freeze([
  'schedule_payment',
  'propose_credit_offset',
  'view_documents'
]);

export const KTTT_ORDER_MENU_ITEMS = Object.freeze([
  Object.freeze({ id: 'schedule_payment', label: 'Đặt lịch thanh toán' }),
  Object.freeze({ id: 'propose_credit_offset', label: 'Đề xuất cấn trừ' }),
  Object.freeze({ id: 'view_documents', label: 'Xem chứng từ' })
]);

// T29-M02: Top Sales 3 distinct metrics (Founder & CEO Dashboard)
export const TOP_SALES_SORT_MODES = Object.freeze([
  'actual_profit',
  'expected_profit',
  'revenue'
]);

export const TOP_SALES_SORT_LABELS = Object.freeze({
  actual_profit: 'Lãi đơn thực tế',
  expected_profit: 'Lãi đơn dự kiến',
  revenue: 'Doanh thu'
});

export function normalizeTopSalesSortMode(raw) {
  const norm = String(raw || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (norm === 'expected_profit' || norm === 'expectedprofit' || norm === 'lai_du_kien') {
    return 'expected_profit';
  }
  if (norm === 'revenue' || norm === 'doanh_thu' || norm === 'doanhthu') {
    return 'revenue';
  }
  if (norm === 'actual_profit' || norm === 'realized_profit' || norm === 'realizedprofit' || norm === 'profit' || norm === 'lai_thuc_te') {
    return 'actual_profit';
  }
  return 'actual_profit';
}

export const PHAN_QUYEN_GROUP_COLS = Object.freeze([
  { col: 'F', key: 'grp_ops_access', label: 'Truy cập KLV' },
  { col: 'G', key: 'grp_send_supplier_email', label: 'Gửi email NCC (@timestravel.vn)', requireCompanyDomain: true },
  { col: 'H', key: 'grp_sales_orders', label: 'Đơn hàng Sales' },
  { col: 'I', key: 'grp_manager_branch', label: 'Quản lý chi nhánh' },
  { col: 'J', key: 'grp_accounting_collect', label: 'Kế toán Thu / Đối soát' },
  { col: 'K', key: 'grp_accounting_pay', label: 'Kế toán Chi / Thanh toán' },
  { col: 'L', key: 'grp_commission_approve', label: 'Duyệt hoa hồng' },
  { col: 'M', key: 'grp_cancel_approve', label: 'Duyệt hủy booking' },
  { col: 'N', key: 'grp_product_suppliers', label: 'Sản phẩm / NCC' },
  { col: 'O', key: 'grp_operator', label: 'Điều hành' },
  { col: 'P', key: 'grp_it_ai_gmail', label: 'IT / AI / Gmail' },
  { col: 'Q', key: 'grp_admin_rbac', label: 'Quản trị / Phân quyền' }
]);

export const PHAN_QUYEN_DETAIL_FLAGS = Object.freeze([
  { col: 'AL', key: 'canCreateOrder', groupCol: 'H' },
  { col: 'AM', key: 'canEditOwnOrder', groupCol: 'H' },
  { col: 'AN', key: 'canRequestCancel', groupCol: 'H' },
  { col: 'AO', key: 'canSendSupplierEmail', groupCol: 'G', requireCompanyDomain: true },
  { col: 'AP', key: 'canViewBranchOrders', groupCol: 'I' },
  { col: 'AQ', key: 'canViewAllBranches', groupCol: 'Q' },
  { col: 'AR', key: 'canCollectReconcile', groupCol: 'J' },
  { col: 'AS', key: 'canDisbursePayment', groupCol: 'K' },
  { col: 'AT', key: 'canApproveCancel', groupCol: 'M' },
  { col: 'AU', key: 'canLockOrder', groupCol: 'J' },
  { col: 'AV', key: 'canApproveCommission', groupCol: 'L' },
  { col: 'AW', key: 'canManageSuppliers', groupCol: 'N' },
  { col: 'AX', key: 'canEditCatalogSync', groupCol: 'N' },
  { col: 'AY', key: 'canManageRequests', groupCol: 'O' },
  { col: 'AZ', key: 'canUseAiGmail', groupCol: 'P' },
  { col: 'BA', key: 'canViewStaff', groupCol: 'Q' },
  { col: 'BB', key: 'canManageRbac', groupCol: 'Q' },
  { col: 'BC', key: 'canAdminSoftDelete', groupCol: 'Q' },
  { col: 'BD', key: 'canViewFinanceReports', groupCol: 'J' }
]);

// T29-M07: 4 additional columns at tail of 66-column PHÂN QUYỀN (A:BN)
export const PHAN_QUYEN_EXTRA_FLAGS_BK_BN = Object.freeze([
  Object.freeze({ col: 'BK', key: 'canManageVatInvoice', label: 'VAT / Hóa đơn', groupCol: 'N' }),
  Object.freeze({ col: 'BL', key: 'canManagePaymentUnc', label: 'Thanh toán / UNC', groupCol: 'O' }),
  Object.freeze({ col: 'BM', key: 'canManageSupplierVouchers', label: 'Quản lý Voucher NCC', groupCol: 'L' }),
  Object.freeze({ col: 'BN', key: 'canManageSupplierCreditOffset', label: 'Cấn trừ NCC', groupCol: 'O' })
]);

// v6.11.34 / v6.11.46 (Thẻ 31 & Thẻ 32 — M07): 78-column PHÂN QUYỀN (A:BZ) including BX (#76), BY (#77), BZ (#78).
// v6.11.92 (Thẻ 37 — KT37.03A): Extended dynamically to 85-column (A:CG) and forward-compatible 90-column (A:CL).
// Keeps PHAN_QUYEN_75_*, PHAN_QUYEN_76_*, PHAN_QUYEN_78_* and canonical rbacSource='phan_quyen_75col_a_bw' 100% immutable!
export const PHAN_QUYEN_75_RANGE = 'A:BZ';
export const PHAN_QUYEN_75_COL_COUNT = 78;
export const PHAN_QUYEN_76_RANGE = 'A:BX';
export const PHAN_QUYEN_76_COL_COUNT = 76;
export const PHAN_QUYEN_78_RANGE = 'A:BZ';
export const PHAN_QUYEN_78_COL_COUNT = 78;
export const PHAN_QUYEN_85_RANGE = 'A:CG';
export const PHAN_QUYEN_85_COL_COUNT = 85;
export const PHAN_QUYEN_90_RANGE = 'A:CL';
export const PHAN_QUYEN_90_COL_COUNT = 90;
export const PHAN_QUYEN_91_RANGE = 'A:CM';
export const PHAN_QUYEN_91_COL_COUNT = 91;
export const PHAN_QUYEN_CANONICAL_RBAC_SOURCE = 'phan_quyen_75col_a_bw';
export const PHAN_QUYEN_SCHEMA_VERSION_85 = 'phan_quyen_85col_a_cg';
export const PHAN_QUYEN_SCHEMA_VERSION_90 = 'phan_quyen_90col_a_cl';
export const PHAN_QUYEN_SCHEMA_VERSION_91 = 'phan_quyen_91col_a_cm';
export const PHAN_QUYEN_SCHEMA_VERSION_85_90 = 'phan_quyen_85_90col_v1';
export const PHAN_QUYEN_CHECKBOX_RBAC_SOURCES = Object.freeze([
  'phan_quyen_75col_a_bw',
  'phan_quyen_76col_a_bx',
  'phan_quyen_78col_a_bz',
  'phan_quyen_85col_a_cg',
  'phan_quyen_90col_a_cl',
  'phan_quyen_91col_a_cm',
  'phan_quyen_85_90col_v1'
]);

export const PHAN_QUYEN_ATTENDANCE_COLS_CA_CG = Object.freeze([
  Object.freeze({ index: 78, col: 'CA', key: 'attendanceViewScope', label: 'Phạm vi xem công', kind: 'dropdown', independent: true }),
  Object.freeze({ index: 79, col: 'CB', key: 'canMarkAttendance', label: 'Chấm công', kind: 'boolean', independent: true }),
  Object.freeze({ index: 80, col: 'CC', key: 'attendanceMarkOffice', label: 'VP được chấm', kind: 'dropdown', independent: true }),
  Object.freeze({ index: 81, col: 'CD', key: 'canReconcileAttendance', label: 'Đối soát công', kind: 'boolean', independent: true }),
  Object.freeze({ index: 82, col: 'CE', key: 'canCloseCompanyAttendance', label: 'Chốt công toàn công ty', kind: 'boolean', independent: true }),
  Object.freeze({ index: 83, col: 'CF', key: 'canAdjustAnnualLeave', label: 'Điều chỉnh phép năm', kind: 'boolean', independent: true }),
  Object.freeze({ index: 84, col: 'CG', key: 'attendanceOffice', label: 'VP tính công', kind: 'dropdown', independent: true })
]);

export const PHAN_QUYEN_PAYROLL_COLS_CH_CL = Object.freeze([
  Object.freeze({ index: 85, col: 'CH', key: 'canViewCompanyPayroll', label: 'Xem lương/BH toàn công ty', kind: 'boolean', independent: true }),
  Object.freeze({ index: 86, col: 'CI', key: 'canManagePayrollRules', label: 'Thiết lập quy tắc lương/BH', kind: 'boolean', independent: true }),
  Object.freeze({ index: 87, col: 'CJ', key: 'canDraftPayroll', label: 'Lập bảng lương dự kiến', kind: 'boolean', independent: true }),
  Object.freeze({ index: 88, col: 'CK', key: 'canClosePayroll', label: 'Chốt bảng lương', kind: 'boolean', independent: true }),
  Object.freeze({ index: 89, col: 'CL', key: 'canViewPersonalPayslip', aliasKey: 'canViewOwnPayslip', label: 'Xem phiếu lương cá nhân', kind: 'boolean', independent: true })
]);

export const PHAN_QUYEN_CANCEL_REFUND_COL_CM = Object.freeze({
  col: 'CM',
  index: 90,
  key: 'canCancelRefundOrder',
  label: 'Hủy / Hoàn hủy đơn',
  header: 'Hủy / Hoàn hủy đơn',
  type: 'checkbox',
  kind: 'boolean',
  layer: 'cancel_refund_rbac',
  independent: true
});

// Whitelist of EXACTLY 17 fields allowed to mirror from NV007 (ados@) to agm.timestravel@gmail.com
// in 1 atomic 3-doc transaction — NEVER copies staffRole / dataScope / orderScope / col_BL!
export const NV007_ATTENDANCE_PAYROLL_MIRROR_FIELDS = Object.freeze([
  'staffId',
  'stableKey',
  'attendanceViewScope',
  'canMarkAttendance',
  'attendanceMarkOffice',
  'canReconcileAttendance',
  'canCloseCompanyAttendance',
  'canAdjustAnnualLeave',
  'attendanceOffice',
  'canViewDutySchedule',
  'canManageDutySchedule',
  'payrollRbacSource',
  'canViewCompanyPayroll',
  'canManagePayrollRules',
  'canDraftPayroll',
  'canClosePayroll',
  'canViewPersonalPayslip'
]);

export function isCheckboxRbacSource(src) {
  const s = String(src || '').trim().toLowerCase();
  if (!s) return false;
  if (PHAN_QUYEN_CHECKBOX_RBAC_SOURCES.includes(s)) return true;
  if (s === 'phan_quyen_66col_a_bn' || s.includes('legacy')) return false;
  return s.startsWith('phan_quyen_');
}
export const IT_TECHNICAL_ACTOR_EMAILS = Object.freeze(['quycryparis@gmail.com']);

export const PHAN_QUYEN_EXTRA_FLAGS_BO_BW = Object.freeze([
  Object.freeze({ col: 'BO', key: 'canUsePersonalCrm', label: 'CRM cá nhân (xem/sửa)' }),
  Object.freeze({ col: 'BP', key: 'canReadCompanyCrm', label: 'CRM toàn công ty (chỉ xem)' }),
  Object.freeze({ col: 'BQ', key: 'canManageSupplierFundDeposit', label: 'Quản lý quỹ tiền NCC & cọc Commit' }),
  Object.freeze({ col: 'BR', key: 'canCreateEditSupplier', label: 'Tạo / sửa NCC' }),
  Object.freeze({ col: 'BS', key: 'canManageDutySchedule', label: 'Quản lý lịch trực' }),
  Object.freeze({ col: 'BT', key: 'canApproveDisbursement', label: 'Duyệt chi' }),
  Object.freeze({ col: 'BU', key: 'canManageCtvPromotions', label: 'Quản trị ưu đãi CTV' }),
  Object.freeze({ col: 'BV', key: 'canLockUnlockCtvPoints', label: 'Khóa / mở điểm CTV' }),
  Object.freeze({ col: 'BW', key: 'canManageMasterCrm', label: 'CRM toàn công ty (quản lý hồ sơ gốc)' }),
  Object.freeze({ col: 'BX', key: 'canRequestVatInvoice', label: 'Yêu cầu xuất VAT' }),
  Object.freeze({ col: 'BY', key: 'canCreateDisbursementProposal', label: 'Tạo đề nghị chi' }),
  Object.freeze({ col: 'BZ', key: 'canClassifyCashflow', label: 'Phân loại thu/chi' })
]);

export const PHAN_QUYEN_75_GROUP_COLS = Object.freeze([
  Object.freeze({ col: 'F', key: 'grp_login', label: 'ĐĂNG NHẬP' }),
  Object.freeze({ col: 'G', key: 'grp_booking', label: 'Tạo / sửa booking' }),
  Object.freeze({ col: 'H', key: 'grp_supplier_email', label: 'Gửi email NCC', requireCompanyDomain: true }),
  Object.freeze({ col: 'I', key: 'grp_reports', label: 'Báo cáo' }),
  Object.freeze({ col: 'J', key: 'grp_content_tour', label: 'Nội dung / Tour' }),
  Object.freeze({ col: 'K', key: 'grp_price_promo', label: 'Giá / Ưu đãi' }),
  Object.freeze({ col: 'L', key: 'grp_fund_commit', label: 'Quỹ / Commit' }),
  Object.freeze({ col: 'M', key: 'grp_ctv_cskh', label: 'CTV / CSKH' }),
  Object.freeze({ col: 'N', key: 'grp_collect_reconcile', label: 'Thu & Đối soát' }),
  Object.freeze({ col: 'O', key: 'grp_disburse', label: 'Chi' }),
  Object.freeze({ col: 'P', key: 'grp_lock_unlock', label: 'Khóa / Mở đơn' }),
  Object.freeze({ col: 'Q', key: 'grp_approve_commission', label: 'Duyệt hoa hồng' }),
  Object.freeze({ col: 'R', key: 'grp_ai_gmail', label: 'AI / Gmail' }),
  Object.freeze({ col: 'S', key: 'chotQuyen', label: 'CHỐT QUYỀN' })
]);

// Exact 1:1 parent-child mapping from live 75-column PHÂN QUYỀN (A:BW) & GIẢI THÍCH PHÂN QUYỀN
export const PHAN_QUYEN_75_CHILD_FLAGS = Object.freeze([
  Object.freeze({ col: 'AL', key: 'canCreateEditOrder', label: 'Tạo / sửa đơn', groupCol: 'G' }),
  Object.freeze({ col: 'AM', key: 'canSendSupplierEmail', label: 'Gửi NCC', groupCol: 'H', requireCompanyDomain: true }),
  Object.freeze({ col: 'AN', key: 'canCreateReceiptVoucher', label: 'Lập phiếu thu', groupCol: 'N' }),
  Object.freeze({ col: 'AO', key: 'canCreatePaymentVoucher', label: 'Lập phiếu chi', groupCol: 'O' }),
  Object.freeze({ col: 'AP', key: 'canReconcileBank', label: 'Đối soát', groupCol: 'N' }),
  Object.freeze({ col: 'AQ', key: 'canLockUnlockOrder', label: 'Khóa / mở đơn', groupCol: 'P' }),
  Object.freeze({ col: 'AR', key: 'canApproveCommission', label: 'Duyệt hoa hồng', groupCol: 'Q' }),
  Object.freeze({ col: 'AS', key: 'canExportReports', label: 'Xuất báo cáo', groupCol: 'I' }),
  Object.freeze({ col: 'AT', key: 'canEditVisualMedia', label: 'Giao diện / ảnh', groupCol: 'J' }),
  Object.freeze({ col: 'AU', key: 'canManagePromoStopSales', label: 'Khuyến mãi / Stop Sales', groupCol: 'K' }),
  Object.freeze({ col: 'AV', key: 'canManageRoomFundLandtour', label: 'Quỹ phòng / Landtour', groupCol: 'L' }),
  Object.freeze({ col: 'AW', key: 'canWriteEditTour', label: 'Viết / sửa tour', groupCol: 'J' }),
  Object.freeze({ col: 'AX', key: 'canEditPriceMapping', label: 'Sửa giá / ánh xạ', groupCol: 'K' }),
  Object.freeze({ col: 'AY', key: 'canApproveCtvAssignSales', label: 'Duyệt CTV / phân Sales', groupCol: 'M' }),
  Object.freeze({ col: 'AZ', key: 'canUseBusinessAiGmail', label: 'AI & Gmail', groupCol: 'R', neverGrantsSecrets: true }),
  Object.freeze({ col: 'BA', key: 'canReceiveCtvRequestsCskh', label: 'Nhận đơn / CSKH', groupCol: 'M' }),
  // v6.11.92 (KT37.03A): BB (Lịch trực) decoupled from groupCol:'M' so NV002/NV007/NV011 (M=FALSE, BB=TRUE) can view Duty Schedule
  Object.freeze({ col: 'BB', key: 'canViewDutySchedule', label: 'Lịch trực', groupCol: null, independent: true }),
  Object.freeze({ col: 'BC', key: 'canViewCtvVoucherReport', label: 'CTV / Voucher / Báo cáo', groupCol: 'M' }),
  Object.freeze({ col: 'BD', key: 'canManageCommitCatalog', label: 'Danh mục Commit / Voucher', groupCol: 'L' })
]);

export const PHAN_QUYEN_75_SPECIAL_FLAGS = Object.freeze([
  Object.freeze({ col: 'BK', key: 'canManageVatInvoice', label: 'VAT / Hóa đơn', independent: true }),
  Object.freeze({ col: 'BL', key: 'canManagePaymentUnc', label: 'Thanh toán / UNC', independent: true }),
  Object.freeze({ col: 'BM', key: 'canManageSupplierVouchers', label: 'Quản lý Voucher NCC', independent: true }),
  Object.freeze({ col: 'BN', key: 'canManageSupplierCreditOffset', label: 'Cấn trừ NCC', independent: true }),
  ...PHAN_QUYEN_EXTRA_FLAGS_BO_BW.map((d) => Object.freeze({ ...d, independent: true }))
]);

export const PHAN_QUYEN_ALL_DETAIL_FLAGS = Object.freeze([
  ...PHAN_QUYEN_DETAIL_FLAGS,
  ...PHAN_QUYEN_EXTRA_FLAGS_BK_BN
]);

// T29-M04 & T29-M07: Canonical 66-column header-driven schema A:BN for tab PHÂN QUYỀN (gid=2026122219)
export const PHAN_QUYEN_66_COLUMNS = Object.freeze([
  Object.freeze({ index: 0, col: 'A', key: 'department', header: 'PHÒNG BAN', layer: 'profile' }),
  Object.freeze({ index: 1, col: 'B', key: 'staffLabelOrId', header: 'NHÂN VIÊN / MÃ NV', layer: 'profile' }),
  Object.freeze({ index: 2, col: 'C', key: 'title', header: 'CHỨC VỤ', layer: 'profile' }),
  Object.freeze({ index: 3, col: 'D', key: 'loginEmail', header: 'EMAIL ĐĂNG NHẬP', layer: 'identity' }),
  Object.freeze({ index: 4, col: 'E', key: 'status', header: 'TRẠNG THÁI', layer: 'profile' }),
  Object.freeze({ index: 5, col: 'F', key: 'grp_login', header: 'ĐĂNG NHẬP', layer: 'group' }),
  Object.freeze({ index: 6, col: 'G', key: 'grp_booking', header: 'Tạo / sửa booking', layer: 'group' }),
  Object.freeze({ index: 7, col: 'H', key: 'grp_supplier_email', header: 'Gửi email NCC', layer: 'group', requireCompanyDomain: true }),
  Object.freeze({ index: 8, col: 'I', key: 'grp_reports', header: 'Báo cáo', layer: 'group' }),
  Object.freeze({ index: 9, col: 'J', key: 'grp_content_tour', header: 'Nội dung / Tour', layer: 'group' }),
  Object.freeze({ index: 10, col: 'K', key: 'grp_price_promo', header: 'Giá / Ưu đãi', layer: 'group' }),
  Object.freeze({ index: 11, col: 'L', key: 'grp_fund_commit', header: 'Quỹ / Commit', layer: 'group' }),
  Object.freeze({ index: 12, col: 'M', key: 'grp_ctv_cskh', header: 'CTV / CSKH', layer: 'group' }),
  Object.freeze({ index: 13, col: 'N', key: 'grp_collect_reconcile', header: 'Thu & Đối soát', layer: 'group' }),
  Object.freeze({ index: 14, col: 'O', key: 'grp_disburse', header: 'Chi', layer: 'group' }),
  Object.freeze({ index: 15, col: 'P', key: 'grp_lock_unlock', header: 'Khóa / Mở đơn', layer: 'group' }),
  Object.freeze({ index: 16, col: 'Q', key: 'grp_approve_commission', header: 'Duyệt hoa hồng', layer: 'group' }),
  Object.freeze({ index: 17, col: 'R', key: 'grp_ai_gmail', header: 'AI / Gmail', layer: 'group' }),
  Object.freeze({ index: 18, col: 'S', key: 'chotQuyen', header: 'CHỐT QUYỀN', layer: 'gate' }),
  Object.freeze({ index: 19, col: 'T', key: 'staffId', header: 'MÃ NV', layer: 'identity' }),
  Object.freeze({ index: 20, col: 'U', key: 'fullName', header: 'HỌ TÊN', layer: 'profile' }),
  Object.freeze({ index: 21, col: 'V', key: 'branch', header: 'VĂN PHÒNG', layer: 'profile' }),
  Object.freeze({ index: 22, col: 'W', key: 'klvEmail', header: 'EMAIL KLV', layer: 'identity' }),
  Object.freeze({ index: 23, col: 'X', key: 'ctvEmail', header: 'EMAIL CTV', layer: 'identity' }),
  Object.freeze({ index: 24, col: 'Y', key: 'layoutRole', header: 'VAI TRÒ KLV', layer: 'layout' }),
  Object.freeze({ index: 25, col: 'Z', key: 'orderScope', header: 'PHẠM VI ĐƠN', layer: 'scope' }),
  Object.freeze({ index: 26, col: 'AA', key: 'ctvRole', header: 'VAI TRÒ CTV', layer: 'layout' }),
  Object.freeze({ index: 27, col: 'AB', key: 'referralCode', header: 'MÃ GIỚI THIỆU', layer: 'profile' }),
  Object.freeze({ index: 28, col: 'AC', key: 'companyEmail', header: 'EMAIL CÔNG TY', layer: 'contact' }),
  Object.freeze({ index: 29, col: 'AD', key: 'supportEmail', header: 'EMAIL HỖ TRỢ', layer: 'contact' }),
  Object.freeze({ index: 30, col: 'AE', key: 'workPhone', header: 'SĐT CÔNG VIỆC', layer: 'contact' }),
  Object.freeze({ index: 31, col: 'AF', key: 'workZalo', header: 'ZALO CÔNG VIỆC', layer: 'contact' }),
  Object.freeze({ index: 32, col: 'AG', key: 'startDate', header: 'NGÀY VÀO', layer: 'meta' }),
  Object.freeze({ index: 33, col: 'AH', key: 'leaveDate', header: 'NGÀY NGHỈ', layer: 'meta' }),
  Object.freeze({ index: 34, col: 'AI', key: 'note', header: 'GHI CHÚ', layer: 'meta' }),
  Object.freeze({ index: 35, col: 'AJ', key: 'sourceNote', header: 'NGUỒN', layer: 'meta' }),
  Object.freeze({ index: 36, col: 'AK', key: 'stableKey', header: 'KHÓA ỔN ĐỊNH', layer: 'identity' }),
  ...PHAN_QUYEN_DETAIL_FLAGS.map((d, i) => Object.freeze({ index: 37 + i, col: d.col, key: d.key, header: d.col, layer: 'detail' })),
  Object.freeze({ index: 56, col: 'BE', key: 'pendingRoleVerification', header: 'CHỜ DUYỆT VAI TRÒ', layer: 'gate' }),
  Object.freeze({ index: 57, col: 'BF', key: 'metaBF', header: 'BF', layer: 'meta' }),
  Object.freeze({ index: 58, col: 'BG', key: 'metaBG', header: 'BG', layer: 'meta' }),
  Object.freeze({ index: 59, col: 'BH', key: 'metaBH', header: 'BH', layer: 'meta' }),
  Object.freeze({ index: 60, col: 'BI', key: 'metaBI', header: 'BI', layer: 'meta' }),
  Object.freeze({ index: 61, col: 'BJ', key: 'metaBJ', header: 'BJ', layer: 'meta' }),
  ...PHAN_QUYEN_EXTRA_FLAGS_BK_BN.map((d, i) => Object.freeze({ index: 62 + i, col: d.col, key: d.key, header: d.label, layer: 'detail' }))
]);

export const PHAN_QUYEN_75_COLUMNS = Object.freeze([
  ...PHAN_QUYEN_66_COLUMNS.slice(0, 36),
  Object.freeze({ index: 36, col: 'AK', key: 'stableKey', header: 'KHÓA HỒ SƠ', layer: 'identity' }),
  ...PHAN_QUYEN_75_CHILD_FLAGS.map((d, i) => Object.freeze({ index: 37 + i, col: d.col, key: d.key, header: d.label, layer: 'detail', groupCol: d.groupCol })),
  Object.freeze({ index: 56, col: 'BE', key: 'legacyRoleBE', header: 'VAI TRÒ CŨ', layer: 'legacy_readonly' }),
  Object.freeze({ index: 57, col: 'BF', key: 'legacyBookingBF', header: 'TẠO BOOKING CŨ', layer: 'legacy_readonly' }),
  Object.freeze({ index: 58, col: 'BG', key: 'legacyTourkitBG', header: 'TOURKIT CŨ', layer: 'legacy_readonly' }),
  Object.freeze({ index: 59, col: 'BH', key: 'legacyUncGuestBH', header: 'UNC KHÁCH CŨ', layer: 'legacy_readonly' }),
  Object.freeze({ index: 60, col: 'BI', key: 'legacyUncSupplierBI', header: 'UNC NCC CŨ', layer: 'legacy_readonly' }),
  Object.freeze({ index: 61, col: 'BJ', key: 'legacyEmailV6BJ', header: 'EMAIL V6 CŨ', layer: 'legacy_readonly' }),
  ...PHAN_QUYEN_75_SPECIAL_FLAGS.map((d, i) => Object.freeze({ index: 62 + i, col: d.col, key: d.key, header: d.label, layer: 'independent_special' }))
]);

export const PHAN_QUYEN_85_COLUMNS = Object.freeze([
  ...PHAN_QUYEN_75_COLUMNS,
  ...PHAN_QUYEN_ATTENDANCE_COLS_CA_CG.map((d) => Object.freeze({
    index: d.index,
    col: d.col,
    key: d.key,
    header: d.label,
    layer: 'attendance_rbac',
    kind: d.kind
  }))
]);

export const PHAN_QUYEN_90_COLUMNS = Object.freeze([
  ...PHAN_QUYEN_85_COLUMNS,
  ...PHAN_QUYEN_PAYROLL_COLS_CH_CL.map((d) => Object.freeze({
    index: d.index,
    col: d.col,
    key: d.key,
    header: d.label,
    layer: 'payroll_rbac',
    kind: d.kind
  }))
]);

export const PHAN_QUYEN_91_COLUMNS = Object.freeze([
  ...PHAN_QUYEN_90_COLUMNS,
  Object.freeze({
    col: 'CM',
    index: 90,
    key: 'canCancelRefundOrder',
    label: 'Hủy / Hoàn hủy đơn',
    header: 'Hủy / Hoàn hủy đơn',
    type: 'checkbox',
    kind: 'boolean',
    layer: 'cancel_refund_rbac'
  })
]);

function foldPhanQuyenHeaderToken(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function normalizePhanQuyenDataScope(rawScope = '') {
  const f = foldPhanQuyenHeaderToken(rawScope);
  if (!f) return '';
  if (f === 'all' || f === 'all branches' || f.includes('tat ca') || f.includes('toan cong ty') || f.includes('toan bo')) {
    return 'all';
  }
  if (f === 'branch' || f === 'branch only' || f.includes('van phong') || f.includes('chi nhanh')) {
    return 'branch';
  }
  if (f === 'own' || f === 'self' || f === 'own only' || f.includes('ca nhan') || f.includes('don cua minh') || f.includes('phu trach')) {
    return 'own';
  }
  if (f === 'none' || f.includes('khong')) {
    return 'none';
  }
  return f;
}

export function resolvePhanQuyen66HeaderMap(headerRow = []) {
  const row = Array.isArray(headerRow) ? headerRow : [];
  const byKey = {};
  const byCol = {};
  const headerByCol = {};
  const aliasToKey = new Map([
    ['phong ban', 'department'],
    ['nhan vien ma nv', 'staffLabelOrId'],
    ['chuc vu', 'title'],
    ['email dang nhap', 'loginEmail'],
    ['trang thai', 'status'],
    ['dang nhap', 'grp_login'],
    ['tao sua booking', 'grp_booking'],
    ['gui email ncc', 'grp_supplier_email'],
    ['bao cao', 'grp_reports'],
    ['noi dung tour', 'grp_content_tour'],
    ['gia uu dai', 'grp_price_promo'],
    ['quy commit', 'grp_fund_commit'],
    ['ctv cskh', 'grp_ctv_cskh'],
    ['thu doi soat', 'grp_collect_reconcile'],
    ['thu va doi soat', 'grp_collect_reconcile'],
    ['chi', 'grp_disburse'],
    ['khoa mo don', 'grp_lock_unlock'],
    ['duyet hoa hong', 'grp_approve_commission'],
    ['ai gmail', 'grp_ai_gmail'],
    ['chot quyen', 'chotQuyen'],
    ['ma nv', 'staffId'],
    ['ho ten', 'fullName'],
    ['ho va ten', 'fullName'],
    ['van phong', 'branch'],
    ['email klv', 'klvEmail'],
    ['email ctv', 'ctvEmail'],
    ['vai tro klv', 'layoutRole'],
    ['pham vi don', 'orderScope'],
    ['vai tro ctv', 'ctvRole'],
    ['ma gioi thieu', 'referralCode'],
    ['email cong ty', 'companyEmail'],
    ['email ho tro', 'supportEmail'],
    ['khoa on dinh', 'stableKey'],
    ['khoa ho so', 'stableKey'],
    ['cho duyet vai tro', 'pendingRoleVerification'],
    ['vat hoa don', 'canManageVatInvoice'],
    ['hoa don vat', 'canManageVatInvoice'],
    ['thanh toan unc', 'canManagePaymentUnc'],
    ['quan ly voucher ncc', 'canManageSupplierVouchers'],
    ['voucher ncc', 'canManageSupplierVouchers'],
    ['can tru ncc', 'canManageSupplierCreditOffset'],
    ['crm ca nhan xem sua', 'canUsePersonalCrm'],
    ['crm toan cong ty chi xem', 'canReadCompanyCrm'],
    ['quan ly quy tien ncc coc commit', 'canManageSupplierFundDeposit'],
    ['tao sua ncc', 'canCreateEditSupplier'],
    ['quan ly lich truc', 'canManageDutySchedule'],
    ['duyet chi', 'canApproveDisbursement'],
    ['quan tri uu dai ctv', 'canManageCtvPromotions'],
    ['khoa mo diem ctv', 'canLockUnlockCtvPoints'],
    ['crm toan cong ty quan ly ho so goc', 'canManageMasterCrm'],
    ['yeu cau xuat vat', 'canRequestVatInvoice'],
    ['tao de nghi chi', 'canCreateDisbursementProposal'],
    ['phan loai thu chi', 'canClassifyCashflow']
  ]);
  for (const def of PHAN_QUYEN_ALL_DETAIL_FLAGS) {
    aliasToKey.set(def.col.toLowerCase(), def.key);
    aliasToKey.set(foldPhanQuyenHeaderToken(def.key), def.key);
  }
  for (let i = 0; i < row.length; i++) {
    const rawCell = String(row[i] ?? '').trim();
    if (!rawCell) continue;
    const folded = foldPhanQuyenHeaderToken(rawCell);
    const colDef = PHAN_QUYEN_75_COLUMNS[i] || PHAN_QUYEN_66_COLUMNS[i];
    if (colDef) {
      byCol[colDef.col] = i;
      headerByCol[colDef.col] = rawCell;
    }
    const matchedKey = aliasToKey.get(folded);
    if (matchedKey && byKey[matchedKey] === undefined) {
      byKey[matchedKey] = i;
    }
  }
  return { byKey, byCol, headerByCol, columnCount: row.length };
}

/**
 * Pure dynamic header-driven resolver for the 75-column PHÂN QUYỀN (A:BW) sheet (v6.11.13).
 * Never hard-codes fixed column indices when matching headers are present; falls back gracefully
 * to canonical index only when a header cell is blank.
 */
export function resolvePhanQuyen75HeaderMap(headerRow = []) {
  const row = Array.isArray(headerRow) ? headerRow : [];
  const byKey = {};
  const byCol = {};
  const headerByCol = {};
  const headerToMeta = new Map([
    ['phong ban', { key: 'department', col: 'A' }],
    ['nhan vien ma nv', { key: 'staffLabelOrId', col: 'B' }],
    ['chuc vu', { key: 'title', col: 'C' }],
    ['email dang nhap', { key: 'loginEmail', col: 'D' }],
    ['trang thai', { key: 'status', col: 'E' }],
    ['dang nhap', { key: 'grp_login', col: 'F' }],
    ['tao sua booking', { key: 'grp_booking', col: 'G' }],
    ['gui email ncc', { key: 'grp_supplier_email', col: 'H' }],
    ['bao cao', { key: 'grp_reports', col: 'I' }],
    ['noi dung tour', { key: 'grp_content_tour', col: 'J' }],
    ['gia uu dai', { key: 'grp_price_promo', col: 'K' }],
    ['quy commit', { key: 'grp_fund_commit', col: 'L' }],
    ['ctv cskh', { key: 'grp_ctv_cskh', col: 'M' }],
    ['thu doi soat', { key: 'grp_collect_reconcile', col: 'N' }],
    ['thu va doi soat', { key: 'grp_collect_reconcile', col: 'N' }],
    ['chi', { key: 'grp_disburse', col: 'O' }],
    ['khoa mo don', { key: 'grp_lock_unlock', col: 'P' }],
    ['duyet hoa hong', { key: 'grp_approve_commission', col: 'Q' }],
    ['ai gmail', { key: 'grp_ai_gmail', col: 'R' }],
    ['chot quyen', { key: 'chotQuyen', col: 'S' }],
    ['ma nv', { key: 'staffId', col: 'T' }],
    ['ho ten', { key: 'fullName', col: 'U' }],
    ['ho va ten', { key: 'fullName', col: 'U' }],
    ['van phong', { key: 'branch', col: 'V' }],
    ['email klv', { key: 'klvEmail', col: 'W' }],
    ['email ctv', { key: 'ctvEmail', col: 'X' }],
    ['vai tro klv', { key: 'layoutRole', col: 'Y' }],
    ['pham vi don', { key: 'orderScope', col: 'Z' }],
    ['vai tro ctv', { key: 'ctvRole', col: 'AA' }],
    ['ma gioi thieu', { key: 'referralCode', col: 'AB' }],
    ['email cong ty', { key: 'companyEmail', col: 'AC' }],
    ['email ho tro', { key: 'supportEmail', col: 'AD' }],
    ['link file sales', { key: 'salesFileLink', col: 'AE' }],
    ['moc ban giao', { key: 'handoverDate', col: 'AF' }],
    ['ghi chu', { key: 'note', col: 'AG' }],
    ['can cu tinh trang', { key: 'basisStatus', col: 'AH' }],
    ['loi can doi soat', { key: 'reconcileErrors', col: 'AI' }],
    ['dong bo web luc', { key: 'syncedWebAt', col: 'AJ' }],
    ['khoa ho so', { key: 'stableKey', col: 'AK' }],
    ['khoa on dinh', { key: 'stableKey', col: 'AK' }],
    ['tao sua don', { key: 'canCreateEditOrder', col: 'AL' }],
    ['gui ncc', { key: 'canSendSupplierEmail', col: 'AM' }],
    ['lap phieu thu', { key: 'canCreateReceiptVoucher', col: 'AN' }],
    ['lap phieu chi', { key: 'canCreatePaymentVoucher', col: 'AO' }],
    ['doi soat', { key: 'canReconcileBank', col: 'AP' }],
    ['xuat bao cao', { key: 'canExportReports', col: 'AS' }],
    ['giao dien anh', { key: 'canEditVisualMedia', col: 'AT' }],
    ['khuyen mai stop sales', { key: 'canManagePromoStopSales', col: 'AU' }],
    ['quy phong landtour', { key: 'canManageRoomFundLandtour', col: 'AV' }],
    ['viet sua tour', { key: 'canWriteEditTour', col: 'AW' }],
    ['sua gia anh xa', { key: 'canEditPriceMapping', col: 'AX' }],
    ['duyet ctv phan sales', { key: 'canApproveCtvAssignSales', col: 'AY' }],
    ['nhan don cskh', { key: 'canReceiveCtvRequestsCskh', col: 'BA' }],
    ['lich truc', { key: 'canViewDutySchedule', col: 'BB' }],
    ['ctv voucher bao cao', { key: 'canViewCtvVoucherReport', col: 'BC' }],
    ['danh muc commit voucher', { key: 'canManageCommitCatalog', col: 'BD' }],
    ['vat hoa don', { key: 'canManageVatInvoice', col: 'BK' }],
    ['thanh toan unc', { key: 'canManagePaymentUnc', col: 'BL' }],
    ['quan ly voucher ncc', { key: 'canManageSupplierVouchers', col: 'BM' }],
    ['can tru ncc', { key: 'canManageSupplierCreditOffset', col: 'BN' }],
    ['crm ca nhan xem sua', { key: 'canUsePersonalCrm', col: 'BO' }],
    ['crm toan cong ty chi xem', { key: 'canReadCompanyCrm', col: 'BP' }],
    ['quan ly quy tien ncc coc commit', { key: 'canManageSupplierFundDeposit', col: 'BQ' }],
    ['tao sua ncc', { key: 'canCreateEditSupplier', col: 'BR' }],
    ['quan ly lich truc', { key: 'canManageDutySchedule', col: 'BS' }],
    ['duyet chi', { key: 'canApproveDisbursement', col: 'BT' }],
    ['quan tri uu dai ctv', { key: 'canManageCtvPromotions', col: 'BU' }],
    ['khoa mo diem ctv', { key: 'canLockUnlockCtvPoints', col: 'BV' }],
    ['crm toan cong ty quan ly ho so goc', { key: 'canManageMasterCrm', col: 'BW' }],
    ['yeu cau xuat vat', { key: 'canRequestVatInvoice', col: 'BX' }],
    ['tao de nghi chi', { key: 'canCreateDisbursementProposal', col: 'BY' }],
    ['phan loai thu chi', { key: 'canClassifyCashflow', col: 'BZ' }],
    // v6.11.92 (KT37.03A): 7 attendance columns CA..CG
    ['pham vi xem cong', { key: 'attendanceViewScope', col: 'CA' }],
    ['cham cong', { key: 'canMarkAttendance', col: 'CB' }],
    ['vp duoc cham', { key: 'attendanceMarkOffice', col: 'CC' }],
    ['van phong duoc cham', { key: 'attendanceMarkOffice', col: 'CC' }],
    ['doi soat cong', { key: 'canReconcileAttendance', col: 'CD' }],
    ['chot cong toan cong ty', { key: 'canCloseCompanyAttendance', col: 'CE' }],
    ['chot cong', { key: 'canCloseCompanyAttendance', col: 'CE' }],
    ['dieu chinh phep nam', { key: 'canAdjustAnnualLeave', col: 'CF' }],
    ['dieu chinh phep', { key: 'canAdjustAnnualLeave', col: 'CF' }],
    ['vp tinh cong', { key: 'attendanceOffice', col: 'CG' }],
    ['van phong tinh cong', { key: 'attendanceOffice', col: 'CG' }],
    // v6.11.92 (KT37.03B): 5 payroll/insurance columns CH..CL (forward-compatible dynamic headers)
    ['xem luong bh toan cong ty', { key: 'canViewCompanyPayroll', col: 'CH' }],
    ['xem luong toan cong ty', { key: 'canViewCompanyPayroll', col: 'CH' }],
    ['xem bang luong toan cong ty', { key: 'canViewCompanyPayroll', col: 'CH' }],
    ['thiet lap quy tac luong bh', { key: 'canManagePayrollRules', col: 'CI' }],
    ['quy tac luong bh', { key: 'canManagePayrollRules', col: 'CI' }],
    ['quan ly quy tac luong', { key: 'canManagePayrollRules', col: 'CI' }],
    ['lap va dieu chinh ban luong du kien', { key: 'canDraftPayroll', col: 'CJ' }],
    ['lap bang luong du kien', { key: 'canDraftPayroll', col: 'CJ' }],
    ['du thao bang luong', { key: 'canDraftPayroll', col: 'CJ' }],
    ['chot bang luong', { key: 'canClosePayroll', col: 'CK' }],
    ['chot luong', { key: 'canClosePayroll', col: 'CK' }],
    ['xem phieu luong ca nhan', { key: 'canViewPersonalPayslip', col: 'CL' }],
    ['phieu luong ca nhan', { key: 'canViewPersonalPayslip', col: 'CL' }],
    // v6.11.95: Column CM (index 90) — Cancel / Uncancel Order permission
    ['huy hoan huy don', { key: 'canCancelRefundOrder', col: 'CM' }],
    ['huy hoan huy', { key: 'canCancelRefundOrder', col: 'CM' }],
    ['huy va hoan huy don', { key: 'canCancelRefundOrder', col: 'CM' }],
    ['duyet huy hoan huy', { key: 'canCancelRefundOrder', col: 'CM' }],
    ['duyet huy hoan huy don', { key: 'canCancelRefundOrder', col: 'CM' }],
    ['hoan huy don', { key: 'canCancelRefundOrder', col: 'CM' }],
    ['cancel refund order', { key: 'canCancelRefundOrder', col: 'CM' }]
  ]);

  const dynamicPrefixMatchers = [
    ['xem luong bh toan cong ty', { key: 'canViewCompanyPayroll', col: 'CH' }],
    ['xem luong toan cong ty', { key: 'canViewCompanyPayroll', col: 'CH' }],
    ['thiet lap quy tac luong', { key: 'canManagePayrollRules', col: 'CI' }],
    ['lap va dieu chinh ban luong', { key: 'canDraftPayroll', col: 'CJ' }],
    ['lap bang luong du kien', { key: 'canDraftPayroll', col: 'CJ' }],
    ['chot bang luong', { key: 'canClosePayroll', col: 'CK' }],
    ['xem phieu luong ca nhan', { key: 'canViewPersonalPayslip', col: 'CL' }],
    ['huy hoan huy', { key: 'canCancelRefundOrder', col: 'CM' }],
    ['duyet huy hoan huy', { key: 'canCancelRefundOrder', col: 'CM' }]
  ];

  // Disambiguate duplicated headers between Group (P/Q/R) and Child (AQ/AR/AZ):
  // First occurrence in left section (< 30) maps to group, second occurrence (>= 30) maps to detail child.
  for (let i = 0; i < row.length; i += 1) {
    const rawCell = String(row[i] ?? '').trim();
    if (!rawCell) continue;
    const folded = foldPhanQuyenHeaderToken(rawCell);
    if (folded === 'khoa mo don') {
      const meta = i < 30 ? { key: 'grp_lock_unlock', col: 'P' } : { key: 'canLockUnlockOrder', col: 'AQ' };
      byKey[meta.key] = i;
      byCol[meta.col] = i;
      headerByCol[meta.col] = rawCell;
      continue;
    }
    if (folded === 'duyet hoa hong') {
      const meta = i < 30 ? { key: 'grp_approve_commission', col: 'Q' } : { key: 'canApproveCommission', col: 'AR' };
      byKey[meta.key] = i;
      byCol[meta.col] = i;
      headerByCol[meta.col] = rawCell;
      continue;
    }
    if (folded === 'ai gmail' || folded === 'ai va gmail') {
      const meta = i < 30 ? { key: 'grp_ai_gmail', col: 'R' } : { key: 'canUseBusinessAiGmail', col: 'AZ' };
      byKey[meta.key] = i;
      byCol[meta.col] = i;
      headerByCol[meta.col] = rawCell;
      continue;
    }
    let matched = headerToMeta.get(folded);
    if (!matched) {
      for (const [pfx, meta] of dynamicPrefixMatchers) {
        if (folded.startsWith(pfx)) {
          matched = meta;
          break;
        }
      }
    }
    if (matched) {
      if (byKey[matched.key] === undefined) byKey[matched.key] = i;
      if (byCol[matched.col] === undefined) byCol[matched.col] = i;
      headerByCol[matched.col] = rawCell;
    } else if (PHAN_QUYEN_91_COLUMNS[i]) {
      const c = PHAN_QUYEN_91_COLUMNS[i];
      if (byCol[c.col] === undefined) byCol[c.col] = i;
      if (i >= 78 && byKey[c.key] === undefined) byKey[c.key] = i;
      headerByCol[c.col] = rawCell;
    }
  }

  const caCgDetectedCount = PHAN_QUYEN_ATTENDANCE_COLS_CA_CG.filter((c) => Boolean(headerByCol[c.col])).length;
  const chClDetectedCount = PHAN_QUYEN_PAYROLL_COLS_CH_CL.filter((c) => Boolean(headerByCol[c.col])).length;
  const hasLiveCaCgHeaders = caCgDetectedCount >= 4;
  const hasLiveChClHeaders = chClDetectedCount >= 3;
  const hasLiveCmHeader = Boolean(headerByCol.CM || byKey.canCancelRefundOrder !== undefined || byCol.CM !== undefined);

  return {
    byKey,
    byCol,
    headerByCol,
    columnCount: row.length,
    actualColCount: row.length,
    hasLiveCaCgHeaders,
    hasLiveChClHeaders,
    hasLiveCmHeader
  };
}

/**
 * Fallback matrix (chốt 12:54) used ONLY when live Sheet PHÂN QUYỀN does not yet contain CH:CL headers.
 * - CH (canViewCompanyPayroll): Founder (NV001) & Lan Anh (NV005)
 * - CI / CJ / CK (rules / draft / close payroll): ONLY Lan Anh (NV005)
 * - CL (canViewPersonalPayslip): ALL active baseEligible staff (23 NV)
 * When `hasLiveChClHeaders === true`, this fallback is NEVER applied!
 */
export function resolvePayrollFallbackPermissions(row = {}) {
  const src = row && typeof row === 'object' ? row : {};
  const staffId = normalizeCanonicalStaffId(src.staffId || src.T || '') || String(src.staffId || src.T || '').trim().toUpperCase();
  const klvEmail = String(src.klvEmail || src.W || src.email || '').trim().toLowerCase();
  const stableKey = sanitizeOpsText(src.stableKey || src.AK || staffId, 80);

  let baseEligible;
  if (src.baseEligible !== undefined) {
    baseEligible = Boolean(src.baseEligible);
  } else {
    const foldedStatus = foldPhanQuyenHeaderToken(src.status || src.E || '');
    const isPaused = foldedStatus.includes('tam nghi') || foldedStatus === 'paused';
    const isFrozenHist = /^HIST:/i.test(stableKey);
    const isDeparted = isFrozenHist || foldedStatus.includes('da nghi') || foldedStatus === 'departed';
    const isWorking = !isPaused && !isDeparted && (foldedStatus.includes('dang lam') || foldedStatus === 'active');
    const hasValidKlvEmail = Boolean(klvEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(klvEmail));
    const groups = (src.groups && typeof src.groups === 'object') ? src.groups : {};
    const isLoginF = parseSheetBoolStrict(groups.F ?? src.F);
    const isApprovedS = parseSheetBoolStrict(groups.S ?? src.S ?? src.chotQuyen);
    baseEligible = Boolean(isWorking && hasValidKlvEmail && isLoginF && isApprovedS && !isFrozenHist);
  }

  if (!baseEligible) {
    return {
      payrollRbacSource: 'fallback_1254',
      canViewCompanyPayroll: false,
      canManagePayrollRules: false,
      canDraftPayroll: false,
      canClosePayroll: false,
      canViewPersonalPayslip: false,
      canViewOwnPayslip: false
    };
  }

  const isFounder = staffId === 'NV001'
    || klvEmail === 'founder@timestravel.vn'
    || klvEmail === FOUNDER_SUPER_ADMIN_EMAIL;
  const isLanAnh = staffId === LAN_ANH_STAFF_ID
    || klvEmail === LAN_ANH_INTERNAL_ACCOUNTANT_EMAIL;

  return {
    payrollRbacSource: 'fallback_1254',
    canViewCompanyPayroll: Boolean(isFounder || isLanAnh),
    canManagePayrollRules: Boolean(isLanAnh),
    canDraftPayroll: Boolean(isLanAnh),
    canClosePayroll: Boolean(isLanAnh),
    canViewPersonalPayslip: true,
    canViewOwnPayslip: true
  };
}

/**
 * Founder-approved IT technical capability boundary (27/12/2026):
 * Separate technical inspection/TEST/preview/dry-run role with mandatory audit log;
 * NEVER hard-codes unrestricted Live operational money transactions or Live RBAC sync without Founder approval.
 */
export function resolveItTechnicalCapability(actor = {}) {
  const email = String(actor?.email || '').trim().toLowerCase();
  const isItTechnical = Boolean(
    IT_TECHNICAL_ACTOR_EMAILS.includes(email)
    || String(actor?.staffRole || actor?.role || '').trim().toLowerCase() === 'it'
  );
  return {
    isItTechnical,
    requiresAuditLog: isItTechnical,
    canInspectAllModulesOnTest: isItTechnical,
    canRunParserPreviewDryRun: isItTechnical,
    canAutoRunLiveMoney: false,
    canAutoSyncLiveRbacWithoutFounderApproval: false
  };
}

/**
 * 1:1 Checkbox-driven 75-column (A:BW) RBAC evaluator (v6.11.13 — Founder Final Sign-Off 27/12/2026):
 * - Eliminates all 11 legacy hardcoded roles: EVERY button/API right is evaluated 1:1 from Sheet checkboxes.
 * - Parent group OFF blocks children; Parent group ON NEVER auto-enables children.
 * - Independent special columns BK..BW (13 columns) are evaluated strictly 1:1 from their own checkboxes.
 * - Business AI/Gmail (R + AZ) NEVER grants connection/secret admin or Live RBAC sync.
 * - TẠM NGHỈ (AK = NVxxx): revokes login, hides from Directory, keeps staffId & history, reopenable under same NV code.
 * - ĐÃ NGHỈ (AK = HIST:...): permanently frozen, non-reusable staffId.
 * - Empty KLV email (W): blocked from login regardless of F/S checkboxes (e.g. NV023 until official email filled).
 */
export function resolveEffectivePhanQuyen75Permissions(row = {}, opts = {}) {
  const src = row && typeof row === 'object' ? row : {};
  const options = opts && typeof opts === 'object' ? opts : {};
  const klvEmail = String(src.klvEmail || src.W || '').trim().toLowerCase();
  const ctvEmail = String(src.ctvEmail || src.X || '').trim().toLowerCase();
  const staffId = normalizeCanonicalStaffId(src.staffId || src.T || '') || String(src.staffId || src.T || '').trim().toUpperCase();
  const stableKey = sanitizeOpsText(src.stableKey || src.AK || staffId, 80);
  const rawStatus = String(src.status || src.E || '').trim();
  const foldedStatus = foldPhanQuyenHeaderToken(rawStatus);
  const isPaused = foldedStatus.includes('tam nghi') || foldedStatus === 'paused';
  const isFrozenHist = /^HIST:/i.test(stableKey);
  const isDeparted = isFrozenHist || foldedStatus.includes('da nghi') || foldedStatus === 'departed';
  const isWorking = !isPaused && !isDeparted && (foldedStatus.includes('dang lam') || foldedStatus === 'active');
  const hasValidKlvEmail = Boolean(klvEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(klvEmail));

  const groups = (src.groups && typeof src.groups === 'object') ? src.groups : {};
  const details = (src.detailFlags && typeof src.detailFlags === 'object') ? src.detailFlags : {};
  const specials = (src.specialFlags && typeof src.specialFlags === 'object') ? src.specialFlags : {};
  const attendanceMap = (src.attendanceFlags && typeof src.attendanceFlags === 'object') ? src.attendanceFlags : {};
  const payrollMap = (src.payrollFlags && typeof src.payrollFlags === 'object') ? src.payrollFlags : {};
  const cancelRefundMap = (src.cancelRefundFlags && typeof src.cancelRefundFlags === 'object') ? src.cancelRefundFlags : {};

  const isLoginF = parseSheetBoolStrict(groups.F ?? src.F);
  const isApprovedS = parseSheetBoolStrict(groups.S ?? src.S ?? src.chotQuyen);
  const baseEligible = Boolean(isWorking && hasValidKlvEmail && isLoginF && isApprovedS && !isFrozenHist);

  const layoutRole = sanitizeOpsText(src.layoutRole || src.Y || '', 60);
  const orderScopeRaw = sanitizeOpsText(src.orderScope || src.Z || '', 80);
  const dataScope = normalizePhanQuyenDataScope(orderScopeRaw);
  const isPendingVerification = foldPhanQuyenHeaderToken(layoutRole).includes('cho xac nhan')
    || foldPhanQuyenHeaderToken(orderScopeRaw).includes('cho xac nhan')
    || !hasValidKlvEmail;

  const effectiveGroups = {};
  for (const g of PHAN_QUYEN_75_GROUP_COLS) {
    const rawVal = groups[g.col] ?? src[g.col];
    effectiveGroups[g.col] = Boolean(baseEligible && parseSheetBoolStrict(rawVal));
  }

  const effective = {
    canLoginKlv: baseEligible,
    canManageConnectionSecrets: false,
    canSyncLiveRbac: false
  };
  const groupChildConflicts = [];

  for (const def of PHAN_QUYEN_75_CHILD_FLAGS) {
    const isIndependent = def.independent === true || !def.groupCol;
    const parentOn = isIndependent ? true : parseSheetBoolStrict(groups[def.groupCol] ?? src[def.groupCol]);
    const childOn = parseSheetBoolStrict(details[def.col] ?? details[def.key] ?? src[def.col] ?? src[def.key]);
    if (!isIndependent && !parentOn && childOn) {
      groupChildConflicts.push(`${def.groupCol}=FALSE_BLOCKS_${def.col}`);
    }
    const domainOk = def.requireCompanyDomain ? isTimesCompanyDomainEmail(klvEmail) : true;
    effective[def.key] = Boolean(baseEligible && parentOn && childOn && domainOk);
    effective[`col_${def.col}`] = effective[def.key];
  }

  // Personal view-only report (e.g. NV015 Hà Nhân: I=TRUE, AS=FALSE -> can view personal report without export)
  effective.canViewPersonalReports = Boolean(baseEligible && effectiveGroups.I);

  const effectiveSpecials = {};
  for (const def of PHAN_QUYEN_75_SPECIAL_FLAGS) {
    const cellOn = parseSheetBoolStrict(
      specials[def.col] ?? specials[def.key] ?? details[def.col] ?? details[def.key] ?? src[def.col] ?? src[def.key]
    );
    const val = Boolean(baseEligible && cellOn);
    effectiveSpecials[def.col] = val;
    effective[def.key] = val;
    effective[`col_${def.col}`] = val;
  }

  // v6.11.92 (KT37.03A): 7 Attendance columns CA..CG (independent of group M; gated by baseEligible)
  const readAttendRaw = (col, key) => (
    attendanceMap[col] ?? attendanceMap[key] ?? specials[col] ?? specials[key] ?? details[col] ?? details[key] ?? src[col] ?? src[key]
  );
  const detectedCaCg = PHAN_QUYEN_ATTENDANCE_COLS_CA_CG.some((d) => readAttendRaw(d.col, d.key) !== undefined);
  const hasLiveCaCgHeaders = options.hasLiveCaCgHeaders !== undefined ? Boolean(options.hasLiveCaCgHeaders) : detectedCaCg;

  const attendanceViewScope = baseEligible ? normalizeAttendanceViewScope(readAttendRaw('CA', 'attendanceViewScope')) : 'none';
  const canMarkAttendance = Boolean(baseEligible && parseSheetBoolStrict(readAttendRaw('CB', 'canMarkAttendance')));
  const attendanceMarkOffice = (baseEligible && canMarkAttendance)
    ? normalizeAttendanceMarkOfficeCode(readAttendRaw('CC', 'attendanceMarkOffice'))
    : '';
  const canReconcileAttendance = Boolean(baseEligible && parseSheetBoolStrict(readAttendRaw('CD', 'canReconcileAttendance')));
  const canCloseCompanyAttendance = Boolean(baseEligible && parseSheetBoolStrict(readAttendRaw('CE', 'canCloseCompanyAttendance')));
  const canAdjustAnnualLeave = Boolean(baseEligible && parseSheetBoolStrict(readAttendRaw('CF', 'canAdjustAnnualLeave')));
  const attendanceOffice = baseEligible ? normalizeAttendanceOfficeCode(readAttendRaw('CG', 'attendanceOffice')) : 'NONE';

  effective.attendanceViewScope = attendanceViewScope;
  effective.col_CA = attendanceViewScope;
  effective.canMarkAttendance = canMarkAttendance;
  effective.col_CB = canMarkAttendance;
  effective.attendanceMarkOffice = attendanceMarkOffice;
  effective.col_CC = attendanceMarkOffice;
  effective.canReconcileAttendance = canReconcileAttendance;
  effective.col_CD = canReconcileAttendance;
  effective.canCloseCompanyAttendance = canCloseCompanyAttendance;
  effective.col_CE = canCloseCompanyAttendance;
  effective.canAdjustAnnualLeave = canAdjustAnnualLeave;
  effective.col_CF = canAdjustAnnualLeave;
  effective.attendanceOffice = attendanceOffice;
  effective.col_CG = attendanceOffice;

  // v6.11.92 (KT37.03B): 5 Payroll/Insurance columns CH..CL (dynamic headers + safe fallback_1254 ONLY when CH:CL headers absent)
  const readPayrollRaw = (col, key, aliasKey = '') => (
    payrollMap[col]
    ?? payrollMap[key]
    ?? (aliasKey ? payrollMap[aliasKey] : undefined)
    ?? specials[col]
    ?? specials[key]
    ?? (aliasKey ? specials[aliasKey] : undefined)
    ?? details[col]
    ?? details[key]
    ?? src[col]
    ?? src[key]
    ?? (aliasKey ? src[aliasKey] : undefined)
  );
  const detectedChCl = PHAN_QUYEN_PAYROLL_COLS_CH_CL.some((d) => readPayrollRaw(d.col, d.key, d.aliasKey) !== undefined);
  const hasLiveChClHeaders = options.hasLiveChClHeaders !== undefined ? Boolean(options.hasLiveChClHeaders) : detectedChCl;

  let payrollRbacSource = 'fallback_1254';
  let canViewCompanyPayroll = false;
  let canManagePayrollRules = false;
  let canDraftPayroll = false;
  let canClosePayroll = false;
  let canViewPersonalPayslip = false;

  if (hasLiveChClHeaders) {
    payrollRbacSource = 'sheet_ch_cl';
    canViewCompanyPayroll = Boolean(baseEligible && parseSheetBoolStrict(readPayrollRaw('CH', 'canViewCompanyPayroll')));
    canManagePayrollRules = Boolean(baseEligible && parseSheetBoolStrict(readPayrollRaw('CI', 'canManagePayrollRules')));
    canDraftPayroll = Boolean(baseEligible && parseSheetBoolStrict(readPayrollRaw('CJ', 'canDraftPayroll')));
    canClosePayroll = Boolean(baseEligible && parseSheetBoolStrict(readPayrollRaw('CK', 'canClosePayroll')));
    canViewPersonalPayslip = Boolean(baseEligible && parseSheetBoolStrict(readPayrollRaw('CL', 'canViewPersonalPayslip', 'canViewOwnPayslip')));
  } else {
    const fb = resolvePayrollFallbackPermissions({ ...src, staffId, klvEmail, stableKey, baseEligible });
    payrollRbacSource = fb.payrollRbacSource;
    canViewCompanyPayroll = fb.canViewCompanyPayroll;
    canManagePayrollRules = fb.canManagePayrollRules;
    canDraftPayroll = fb.canDraftPayroll;
    canClosePayroll = fb.canClosePayroll;
    canViewPersonalPayslip = fb.canViewPersonalPayslip;
  }

  effective.payrollRbacSource = payrollRbacSource;
  effective.canViewCompanyPayroll = canViewCompanyPayroll;
  effective.col_CH = canViewCompanyPayroll;
  effective.canManagePayrollRules = canManagePayrollRules;
  effective.col_CI = canManagePayrollRules;
  effective.canDraftPayroll = canDraftPayroll;
  effective.col_CJ = canDraftPayroll;
  effective.canClosePayroll = canClosePayroll;
  effective.col_CK = canClosePayroll;
  effective.canViewPersonalPayslip = canViewPersonalPayslip;
  effective.canViewOwnPayslip = canViewPersonalPayslip;
  effective.col_CL = canViewPersonalPayslip;

  // v6.11.95: Column CM (index 90) — Cancel / Uncancel Order permission (strictly independent of AQ canLockUnlockOrder)
  const rawCmVal = cancelRefundMap.CM
    ?? cancelRefundMap.canCancelRefundOrder
    ?? specials.CM
    ?? specials.canCancelRefundOrder
    ?? details.CM
    ?? details.canCancelRefundOrder
    ?? src.CM
    ?? src.col_CM
    ?? src.canCancelRefundOrder;
  const detectedCm = rawCmVal !== undefined;
  const hasLiveCmHeader = options.hasLiveCmHeader !== undefined ? Boolean(options.hasLiveCmHeader) : detectedCm;
  const canCancelRefundOrder = hasLiveCmHeader
    ? Boolean(baseEligible && parseSheetBoolStrict(rawCmVal))
    : undefined;
  if (hasLiveCmHeader) {
    effective.canCancelRefundOrder = canCancelRefundOrder;
    effective.col_CM = canCancelRefundOrder;
    effective.canApproveCancel = canCancelRefundOrder;
  }

  // Founder-locked safety invariants:
  // - AI/Gmail (R + AZ) NEVER grants connection secrets or Live RBAC sync
  // - BW (Master CRM management) requires BP + BW (or explicit BW with active session)
  effective.canManageConnectionSecrets = false;
  effective.canSyncLiveRbac = false;
  effective.canManageMasterCrm = Boolean(effective.canManageMasterCrm && effective.canReadCompanyCrm);

  const rbacSchemaVersion = hasLiveCmHeader
    ? PHAN_QUYEN_SCHEMA_VERSION_91
    : (hasLiveChClHeaders
      ? PHAN_QUYEN_SCHEMA_VERSION_90
      : (hasLiveCaCgHeaders ? PHAN_QUYEN_SCHEMA_VERSION_85 : 'phan_quyen_78col_a_bz'));
  const rbacColumnCount = hasLiveCmHeader
    ? PHAN_QUYEN_91_COL_COUNT
    : (hasLiveChClHeaders
      ? PHAN_QUYEN_90_COL_COUNT
      : (hasLiveCaCgHeaders ? PHAN_QUYEN_85_COL_COUNT : PHAN_QUYEN_78_COL_COUNT));

  return {
    schemaVersion: PHAN_QUYEN_CANONICAL_RBAC_SOURCE,
    rbacSource: PHAN_QUYEN_CANONICAL_RBAC_SOURCE,
    rbacSchemaVersion,
    rbacColumnCount,
    hasLiveCaCgHeaders,
    hasLiveChClHeaders,
    hasLiveCmHeader,
    ...(hasLiveCmHeader ? { canCancelRefundOrder, col_CM: canCancelRefundOrder } : {}),
    staffId,
    stableKey,
    klvEmail,
    ctvEmail,
    status: rawStatus,
    employmentStatus: isDeparted ? 'departed' : (isPaused ? 'paused' : (isWorking ? 'active' : 'unknown')),
    isWorking,
    isPaused,
    isDeparted,
    isFrozenHist,
    canReopenSameStaffId: Boolean(isPaused && !isFrozenHist && /^NV\d{3,}$/.test(stableKey)),
    hiddenFromDirectory: !isWorking,
    hasValidKlvEmail,
    isLoginF,
    isApprovedS,
    loginAllowed: baseEligible,
    isPendingVerification,
    layoutRole,
    orderScopeRaw,
    dataScope: dataScope || (baseEligible ? 'own' : 'none'),
    attendanceViewScope,
    canMarkAttendance,
    attendanceMarkOffice,
    canReconcileAttendance,
    canCloseCompanyAttendance,
    canAdjustAnnualLeave,
    attendanceOffice,
    payrollRbacSource,
    canViewCompanyPayroll,
    canManagePayrollRules,
    canDraftPayroll,
    canClosePayroll,
    canViewPersonalPayslip,
    canViewOwnPayslip: canViewPersonalPayslip,
    effectiveGroups,
    effectiveSpecials,
    effective,
    groupChildConflicts
  };
}

export const PHAN_QUYEN_WORK_DIRECTORY_FIELDS = Object.freeze([
  'name',
  'title',
  'branch',
  'workEmail',
  'workPhone',
  'workZalo'
]);

function parseSheetBoolStrict(val) {
  if (val === true) return true;
  if (val === false || val === null || val === undefined) return false;
  const s = String(val).trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'yes' || s === 'x' || s === 'co' || s === 'có';
}

function isExplicitSheetFalse(val) {
  if (val === false) return true;
  if (val === null || val === undefined || val === '') return false;
  const s = String(val).trim().toLowerCase();
  return s === 'false' || s === '0' || s === 'no' || s === 'khong' || s === 'không';
}

export function isTimesCompanyDomainEmail(email) {
  return /@timestravel\.vn$/i.test(String(email || '').trim());
}

/**
 * Evaluates effective permissions from a 66-column PHÂN QUYỀN (A:BN) or legacy 62-column (A:BJ) row.
 * Separates 3 layers explicitly:
 *   1. Layout layer (`layoutRole` from Column Y: VAI TRÒ KLV)
 *   2. Data scope layer (`dataScope` from Column Z: PHẠM VI ĐƠN)
 *   3. Granular action/API flags (`AL..BD` + `BK..BN`)
 * STRICT RULE (T29-M07): Ticking a group column NEVER auto-enables child detail flags;
 * explicit FALSE always wins; preserves AK stable key (e.g. HIST:NV024:29).
 */
export function resolveEffectivePhanQuyenPermissions(row = {}) {
  const src = row && typeof row === 'object' ? row : {};
  const email = String(src.email || src.loginEmail || src.klvEmail || src.workEmail || '').trim().toLowerCase();
  const staffId = normalizeCanonicalStaffId(src.staffId || src.maNv || '') || String(src.staffId || src.maNv || '').trim().toUpperCase();
  const stableKey = sanitizeOpsText(src.stableKey || src.colAK || src.AK || staffId || email, 80);
  const rawStatus = String(src.status || src.trangThai || src.E || '').trim().toLowerCase();
  const isWorking = rawStatus === ''
    ? (src.active !== false && src.departed !== true)
    : (rawStatus.includes('dang lam') || rawStatus.includes('đang làm') || rawStatus === 'active');
  const isApprovedR = src.approvedR !== undefined
    ? parseSheetBoolStrict(src.approvedR)
    : (src.approvedS !== undefined
      ? parseSheetBoolStrict(src.approvedS)
      : (src.chotQuyen !== undefined
        ? parseSheetBoolStrict(src.chotQuyen)
        : (src.R !== undefined ? parseSheetBoolStrict(src.R) : false)));
  const isPendingRole = Boolean(src.pendingRoleVerification === true || (!isApprovedR && isWorking));
  const groups = (src.groups && typeof src.groups === 'object') ? src.groups : {};
  const hasDetailFlagsObj = Boolean(src.detailFlags && typeof src.detailFlags === 'object');
  const details = hasDetailFlagsObj ? src.detailFlags : {};

  // Layer 1 (Y): UI Layout role — strictly controls layout, NEVER auto-grants action flags
  const layoutRoleRaw = sanitizeOpsText(src.layoutRole || src.vaiTroKlv || src.klvRole || src.colY || src.col_Y || src.Y || '', 60);
  const layoutRole = layoutRoleRaw.toLowerCase();

  // Layer 2 (Z): Order/data visibility scope — decoupled from layout & action flags
  const rawOrderScope = sanitizeOpsText(src.dataScope || src.orderScope || src.phamViDon || src.colZ || src.col_Z || src.Z || '', 60);
  const dataScope = normalizePhanQuyenDataScope(rawOrderScope);

  const hasAnyExplicitDetailCol = hasDetailFlagsObj
    || PHAN_QUYEN_ALL_DETAIL_FLAGS.some((d) => src[d.col] !== undefined || src[d.key] !== undefined || src[`col_${d.col}`] !== undefined);
  const is66ColSchema = Boolean(
    src.schemaVersion === 'phan_quyen_66col_a_bn'
    || src.strictExplicitFlags === true
    || layoutRoleRaw
    || rawOrderScope
    || PHAN_QUYEN_EXTRA_FLAGS_BK_BN.some((d) => details[d.col] !== undefined || details[d.key] !== undefined || src[d.col] !== undefined || src[d.key] !== undefined)
  );

  const effective = {};
  const explicitFalseKeys = [];
  for (const def of PHAN_QUYEN_DETAIL_FLAGS) {
    const rawGroup = groups[def.groupCol] ?? src[def.groupCol] ?? src[`col_${def.groupCol}`];
    const rawDetail = details[def.col] ?? details[def.key] ?? src[def.col] ?? src[def.key] ?? src[`col_${def.col}`];
    const detailExplicitFalse = isExplicitSheetFalse(rawDetail);
    if (detailExplicitFalse) explicitFalseKeys.push(def.key);
    const groupProvided = rawGroup !== undefined && rawGroup !== '';
    const groupOn = groupProvided ? parseSheetBoolStrict(rawGroup) : is66ColSchema;
    // T29-M07: NEVER auto-enable child detail flags when ticking a group column.
    let detailOn = parseSheetBoolStrict(rawDetail);
    // Layer 2 (Z) drives data-scope visibility flags when explicitly specified (without overriding explicit FALSE)
    if (!detailExplicitFalse && rawDetail === undefined) {
      if (def.key === 'canViewAllBranches' && dataScope === 'all') {
        detailOn = true;
      } else if (def.key === 'canViewBranchOrders' && dataScope === 'branch') {
        detailOn = true;
      } else if (
        def.col === 'AQ'
        && !is66ColSchema
        && !hasAnyExplicitDetailCol
        && !rawOrderScope
        && parseSheetBoolStrict(groups.Q ?? src.Q ?? src.col_Q)
      ) {
        // Legacy v6.8.29 compatibility for minimal group-only preview_phan_quyen_diff fixtures (data scope only; NEVER expands action flags)
        detailOn = true;
      }
    }
    const domainOk = def.requireCompanyDomain ? isTimesCompanyDomainEmail(email) : true;
    const scopeAuthorized = (def.key === 'canViewAllBranches' && dataScope === 'all')
      || (def.key === 'canViewBranchOrders' && dataScope === 'branch');
    effective[def.key] = Boolean(
      isWorking
      && isApprovedR
      && (groupOn || scopeAuthorized)
      && detailOn
      && !detailExplicitFalse
      && domainOk
    );
  }

  // Evaluate 4 tail columns BK..BN strictly from explicit flags (NEVER auto-enabled from groups)
  const extraFlags = {};
  for (const def of PHAN_QUYEN_EXTRA_FLAGS_BK_BN) {
    const rawDetail = details[def.col] ?? details[def.key] ?? src[def.col] ?? src[def.key] ?? src[`col_${def.col}`] ?? src[`col${def.col}`];
    const detailExplicitFalse = isExplicitSheetFalse(rawDetail);
    if (detailExplicitFalse) explicitFalseKeys.push(def.key);
    const detailOn = parseSheetBoolStrict(rawDetail);
    const val = Boolean(isWorking && isApprovedR && detailOn && !detailExplicitFalse);
    extraFlags[def.key] = val;
    effective[def.key] = val;
  }

  // Hard rule (#6): NV002 keeps AI/Gmail = FALSE if AZ is explicitly FALSE
  if (isExplicitSheetFalse(details.AZ ?? details.canUseAiGmail ?? src.AZ ?? src.canUseAiGmail)) {
    effective.canUseAiGmail = false;
  }

  return {
    staffId,
    stableKey,
    email,
    isWorking,
    isApprovedR,
    isPendingRole,
    layoutRole,
    dataScope: dataScope || (effective.canViewAllBranches ? 'all' : (effective.canViewBranchOrders ? 'branch' : (isWorking && isApprovedR ? 'own' : 'none'))),
    layers: {
      layoutRole,
      dataScope: dataScope || (effective.canViewAllBranches ? 'all' : (effective.canViewBranchOrders ? 'branch' : 'own')),
      extraFlags
    },
    extraFlags,
    effective,
    explicitFalseKeys
  };
}

export function buildCleanWorkDirectoryEntry(staff = {}) {
  const s = staff && typeof staff === 'object' ? staff : {};
  const rawStatus = String(s.status || s.trangThai || '').trim().toLowerCase();
  const isWorking = rawStatus
    ? (rawStatus.includes('dang lam') || rawStatus.includes('đang làm') || rawStatus === 'active')
    : (s.active !== false && s.departed !== true);
  if (!isWorking) return null;
  return {
    name: sanitizeOpsText(s.name || s.fullName || s.hoTen || '', 100),
    title: sanitizeOpsText(s.title || s.position || s.chucVu || '', 100),
    branch: sanitizeOpsText(s.branch || s.office || s.branchCode || '', 60),
    workEmail: sanitizeOpsText(s.workEmail || s.companyEmail || '', 160).toLowerCase(),
    workPhone: sanitizeOpsText(s.workPhone || s.companyPhone || '', 40),
    workZalo: sanitizeOpsText(s.workZalo || s.companyZalo || s.workPhone || '', 60)
  };
}

export function isOrderExcludedFromReporting(order = {}) {
  if (!order || typeof order !== 'object') return true;
  if (order.isDeleted === true) return true;
  const st = String(order.status || '').trim().toLowerCase();
  return st === 'cancelled' || st === 'deleted';
}

export function computeActiveOrderMetricsForReporting(order = {}, items = null) {
  if (!order || typeof order !== 'object') {
    return {
      excluded: true,
      receivable: 0,
      payable: 0,
      revenue: 0,
      net: 0,
      profit: 0,
      nights: 0,
      actualReceived: 0,
      actualPaid: 0,
      cancelFeeSupplierVnd: 0,
      cancelFeeCustomerVnd: 0,
      customerRefundRequired: 0
    };
  }
  const st = String(order.status || '').trim().toLowerCase();
  const actualReceived = Number(order.actualReceived ?? order.netCustomerReceived ?? 0) || 0;
  const actualPaid = Number(order.actualPaid ?? 0) || 0;
  const cancelFeeSupplierVnd = Number(order.cancelFeeSupplierVnd ?? order.supplierCancelFeeVnd ?? 0) || 0;
  const cancelFeeCustomerVnd = Number(order.cancelFeeCustomerVnd ?? order.customerCancelFeeVnd ?? 0) || 0;
  const customerRefundRequired = Number(order.customerRefundRequired ?? order.customerRefundRemaining ?? 0) || 0;

  if (isOrderExcludedFromReporting(order)) {
    return {
      excluded: true,
      receivable: 0,
      payable: 0,
      revenue: 0,
      net: 0,
      profit: 0,
      nights: 0,
      actualReceived,
      actualPaid,
      cancelFeeSupplierVnd,
      cancelFeeCustomerVnd,
      customerRefundRequired
    };
  }

  const list = Array.isArray(items) && items.length > 0
    ? items
    : (Array.isArray(order.items) ? order.items : []);
  if (st === 'partially_cancelled' && list.length > 0) {
    let receivable = 0;
    let net = 0;
    let nights = 0;
    for (const it of list) {
      if (!it || typeof it !== 'object') continue;
      const itSt = String(it.itemStatus || it.status || '').trim().toLowerCase();
      if (itSt === 'cancelled' || itSt === 'deleted') continue;
      receivable += Number(it.lineSellTotal ?? it.sellTotal ?? it.totalSell ?? it.amount ?? 0) || 0;
      net += Number(it.itemNetTotal ?? it.lineNetTotal ?? it.netTotal ?? 0) || 0;
      const n = Number(it.nights || 0) || 0;
      const r = Math.max(1, Number(it.rooms ?? it.qty ?? 1) || 1);
      if (n > 0) nights += n * r;
    }
    return {
      excluded: false,
      receivable,
      payable: net,
      revenue: receivable,
      net,
      profit: receivable - net,
      nights,
      actualReceived,
      actualPaid,
      cancelFeeSupplierVnd,
      cancelFeeCustomerVnd,
      customerRefundRequired
    };
  }

  const receivable = Number(order.totalReceivable ?? order.totalSell ?? order.revenue ?? 0) || 0;
  const net = Number(order.totalNet ?? order.totalPayable ?? 0) || 0;
  const payable = Number(order.totalPayable ?? net) || 0;
  const profit = Number(order.profit ?? (receivable - net)) || 0;
  const nights = Number(order.totalRoomNights ?? order.roomNights ?? order.nights ?? 0) || 0;
  return {
    excluded: false,
    receivable,
    payable,
    revenue: receivable,
    net,
    profit,
    nights,
    actualReceived,
    actualPaid,
    cancelFeeSupplierVnd,
    cancelFeeCustomerVnd,
    customerRefundRequired
  };
}

export function computeLockCommissionCombo(order = {}) {
  const isLocked = order?.isLocked === true;
  const rawComm = String(order?.commissionStatus || 'pending').trim().toLowerCase();
  const commissionApproved = rawComm === 'approved' || rawComm === 'paid';
  const comboCode = `${isLocked ? 'LOCKED' : 'UNLOCKED'}__${commissionApproved ? 'COMM_APPROVED' : 'COMM_UNAPPROVED'}`;
  return {
    isLocked,
    commissionStatus: rawComm || 'pending',
    commissionApproved,
    comboCode
  };
}

export const DEFAULT_NOTIFICATION_THRESHOLDS = Object.freeze({
  unassignedRequestMinutes: 30,
  voucherExpiryDays: 3,
  depositReminderHours: 24
});

export function normalizeNotificationThresholds(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const clamp = (v, min, max, fallback) => {
    const n = Math.floor(Number(v));
    return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
  };
  return {
    unassignedRequestMinutes: clamp(src.unassignedRequestMinutes, 5, 1440, DEFAULT_NOTIFICATION_THRESHOLDS.unassignedRequestMinutes),
    voucherExpiryDays: clamp(src.voucherExpiryDays, 1, 60, DEFAULT_NOTIFICATION_THRESHOLDS.voucherExpiryDays),
    depositReminderHours: clamp(src.depositReminderHours, 1, 168, DEFAULT_NOTIFICATION_THRESHOLDS.depositReminderHours)
  };
}

export function buildDeterministicNotificationId(eventId, recipientKey, eventType) {
  const e = cleanOpsDocId(String(eventId || 'evt'), 48);
  const r = cleanOpsDocId(String(recipientKey || 'rcp').toLowerCase().replace(/[^a-z0-9]+/g, '_'), 48);
  const t = cleanOpsDocId(String(eventType || 'generic').toLowerCase(), 32);
  return cleanOpsDocId(`notif_${e}_${r}_${t}`, 120);
}

export const LAN_ANH_INTERNAL_ACCOUNTANT_EMAIL = 'dieuhanh.timestravel@gmail.com';
export const LAN_ANH_STAFF_ID = 'NV005';
export const CEO_STAFF_ID = 'NV002';
export const CEO_EMAIL = 'ceo@timestravel.vn';
export const TAX_ACCOUNTANT_STAFF_ID = 'NV006';
export const PAYMENT_ACCOUNTANT_STAFF_ID = 'NV007';
export const FOUNDER_SUPER_ADMIN_EMAIL = 'book.timestravel@gmail.com';
export const CTV_LOCKED_MESSAGE_VI = 'Tài khoản thành viên của bạn đang tạm khóa. Vui lòng liên hệ Times Travel để được hỗ trợ.';

export function buildCtvAccountLockDocId(dataEnv = 'pilot', uid = '') {
  const envTag = dataEnv === 'live' ? 'live' : 'pilot';
  const cleanUid = cleanOpsDocId(String(uid || '').trim(), 96);
  if (!cleanUid) return '';
  return `ctv_${envTag}__${cleanUid}`;
}

/**
 * v6.10.8 (T25-M01 + T26-M01 — Wave 0 Strict 5-Role CRM Access Guard):
 * - Founder / SuperAdmin: scope='all', canExportReport=true, canLockCtv=true
 * - Sales & Branch Manager: scope='self' ONLY (ZERO branch-wide sharing!)
 * - 3 Accountant subroles (NV005, NV006, NV007), Product, IT, CTV, Departed/Inactive staff -> 403 CRM_FORBIDDEN
 * - On Live: blocked (403 CRM_LIVE_DISABLED_AWAITING_FOUNDER_SIGNOFF) unless crmEnabledLive === true!
 */
export function canActorAccessCrm(actor, { dataEnv = 'pilot', crmEnabledLive = false, action = '' } = {}) {
  if (!actor || typeof actor !== 'object') {
    return { allowed: false, scope: 'none', status: 401, error: 'AUTH_REQUIRED', canExportReport: false, canLockCtv: false };
  }
  const envTag = String(dataEnv || 'pilot').trim().toLowerCase();
  if (envTag === 'live' && crmEnabledLive !== true) {
    return {
      allowed: false,
      scope: 'none',
      status: 403,
      error: 'CRM_LIVE_DISABLED_AWAITING_FOUNDER_SIGNOFF',
      message: 'Phân hệ Khách hàng (CRM) đang tạm khóa trên Live để chờ Founder duyệt bằng chứng bảo mật 5 vai trên Pilot.',
      canExportReport: false,
      canLockCtv: false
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
      scope: 'none',
      status: 403,
      error: 'CRM_STAFF_INACTIVE_FORBIDDEN',
      message: 'Tài khoản nhân sự đã khóa hoặc nghỉ việc — thu hồi quyền truy cập CRM ngay lập tức.',
      canExportReport: false,
      canLockCtv: false
    };
  }

  const perms = (actor.permissions && typeof actor.permissions === 'object') ? actor.permissions : {};
  const explicitBW = actor.canManageMasterCrm === true || perms.canManageMasterCrm === true || perms.col_BW === true;
  const explicitBP = actor.canReadCompanyCrm === true || perms.canReadCompanyCrm === true || perms.col_BP === true;
  const explicitBO = actor.canUsePersonalCrm === true || perms.canUsePersonalCrm === true || perms.col_BO === true;
  const hasExplicit75CrmFlags = (
    actor.canUsePersonalCrm !== undefined
    || actor.canReadCompanyCrm !== undefined
    || actor.canManageMasterCrm !== undefined
    || perms.col_BO !== undefined
    || perms.col_BP !== undefined
    || perms.col_BW !== undefined
  );

  // Real Founder / SuperAdmin OR explicit BW+BP Master CRM Manager (75-column A:BW)
  if (canActorActAsFounder(actor) || (explicitBW && explicitBP)) {
    return {
      allowed: true,
      scope: 'all',
      status: 200,
      error: '',
      readOnly: false,
      crmPermissionTier: 'BW_MASTER',
      canManageMasterCrm: true,
      canExportReport: true,
      canLockCtv: true,
      canManageMergeQueue: true
    };
  }
  // Pilot Persona preview for Founder (read-only on Pilot only)
  if (envTag === 'pilot' && String(actor.pilotPersonaActive || '').toLowerCase() === 'founder') {
    return {
      allowed: true,
      scope: 'all',
      status: 200,
      error: '',
      readOnly: true,
      crmPermissionTier: 'FOUNDER_PREVIEW',
      canManageMasterCrm: false,
      canExportReport: true,
      canLockCtv: false,
      canManageMergeQueue: false
    };
  }

  // 75-column A:BW explicit BP (KTTH Company-Wide CRM Read-Only — ZERO edit/delete/merge/bulk-export!)
  if (explicitBP && !explicitBW) {
    return {
      allowed: true,
      scope: 'all',
      status: 200,
      error: '',
      readOnly: true,
      crmPermissionTier: 'BP_READ_ONLY',
      canManageMasterCrm: false,
      canExportReport: false,
      canLockCtv: false,
      canManageMergeQueue: false
    };
  }

  // 75-column A:BW explicit BO (Personal CRM Read/Write ONLY for own ops_customer_sales_links)
  if (explicitBO) {
    return {
      allowed: true,
      scope: 'self',
      status: 200,
      error: '',
      readOnly: actor.isPersonaReadOnly === true,
      crmPermissionTier: 'BO_PERSONAL',
      canManageMasterCrm: false,
      canExportReport: false,
      canLockCtv: false,
      canManageMergeQueue: false
    };
  }

  // v6.11.65 (Item #14): Any active staff with canCreateEditOrder === true (even if BO is OFF
  // or holding secondary isProduct/media flags) may search/create their OWN customers when creating orders.
  // Strictly NEVER opens crm_list or company-wide CRM!
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const actionNorm = String(action || '').trim().toLowerCase();
  const isOrderQuickCustomerAction = actionNorm === 'search' || actionNorm === 'create';
  const hasOrderCreateEditPerm = Boolean(
    actor.canCreateEditOrder === true
    || (actor.canCreateEditOrder !== false && perms.canCreateEditOrder === true)
  );
  const isNonStaffExternal = Boolean(
    actor.isCtv === true
    || ['ctv', 'guest', 'quick_code', 'access_code'].includes(role)
    || String(actor.pilotPersonaActive || '').trim().toLowerCase() === 'ctv'
  );
  if (isOrderQuickCustomerAction && hasOrderCreateEditPerm && !isNonStaffExternal) {
    return {
      allowed: true,
      scope: 'self',
      status: 200,
      error: '',
      readOnly: actor.isPersonaReadOnly === true,
      crmPermissionTier: 'ORDER_CUSTOMER_SELF_ONLY',
      canManageMasterCrm: false,
      canExportReport: false,
      canLockCtv: false,
      canManageMergeQueue: false,
      canListCrm: false,
      orderCustomerSelfOnly: true
    };
  }

  // If explicit 75-col CRM flags are present and ALL of BO/BP/BW are FALSE -> strict deny (e.g. CEO, KTTT, Tax, Hà Nhân)
  if (hasExplicit75CrmFlags && !explicitBO && !explicitBP && !explicitBW) {
    return {
      allowed: false,
      scope: 'none',
      status: 403,
      error: 'CRM_FORBIDDEN',
      message: 'Tài khoản không được cấp quyền CRM (BO / BP / BW đều đang tắt).',
      canManageMasterCrm: false,
      canExportReport: false,
      canLockCtv: false
    };
  }

  // Hard block 3 Accountant subroles (NV005, NV006, NV007), Product, IT, CTV
  const staffId = String(actor.staffId || '').trim().toUpperCase();
  const subrole = String(actor.accountingSubrole || '').trim().toLowerCase();
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  const isAccountantRole = Boolean(
    actor.isAccountant === true
    || actor.isStrictAccountant === true
    || actor.isGeneralAccountant === true
    || actor.isTaxAccountant === true
    || actor.isPaymentAccountant === true
    || staffId === LAN_ANH_STAFF_ID
    || staffId === TAX_ACCOUNTANT_STAFF_ID
    || staffId === PAYMENT_ACCOUNTANT_STAFF_ID
    || ['accountant_general', 'accountant_tax', 'accountant_payment'].includes(subrole)
    || ['accountant', 'ops_accountant', 'accountant_general', 'accountant_tax', 'accountant_payment', 'ops_vat_only', 'ops_payment_only', 'ke_toan'].includes(role)
    || ['accountant', 'accountant_tax', 'accountant_payment'].includes(persona)
  );
  const isBlockedNonSalesRole = Boolean(
    isAccountantRole
    || actor.isProduct === true
    || actor.isCtv === true
    || ['product', 'product_staff', 'ops_product', 'it', 'ctv', 'guest', 'quick_code', 'access_code'].includes(role)
    || ['product', 'ctv'].includes(persona)
  );
  if (isBlockedNonSalesRole) {
    return {
      allowed: false,
      scope: 'none',
      status: 403,
      error: 'CRM_FORBIDDEN',
      message: 'Vai trò hiện tại không có quyền truy cập phân hệ Khách hàng (CRM).',
      canExportReport: false,
      canLockCtv: false
    };
  }

  // Sales & Branch Manager -> strictly scope='self' ONLY (0 branch-wide sharing per T25-M01 & T26-M01!)
  if (['sales', 'ops_sales', 'sale', 'manager', 'ops_manager', 'agm', 'team_lead', 'operator', 'ops_operator'].includes(role) || actor.isManager === true || actor.isSales === true) {
    return {
      allowed: true,
      scope: 'self',
      status: 200,
      error: '',
      readOnly: actor.isPersonaReadOnly === true,
      canExportReport: false,
      canLockCtv: false,
      canManageMergeQueue: false
    };
  }

  return {
    allowed: false,
    scope: 'none',
    status: 403,
    error: 'CRM_FORBIDDEN',
    message: 'Tài khoản không có quyền truy cập phân hệ Khách hàng (CRM).',
    canExportReport: false,
    canLockCtv: false
  };
}

export function isLanAnhInternalAccountant(actorOrEmail) {
  const email = typeof actorOrEmail === 'string'
    ? actorOrEmail.trim().toLowerCase()
    : String(actorOrEmail?.email || '').trim().toLowerCase();
  if (email === LAN_ANH_INTERNAL_ACCOUNTANT_EMAIL) return true;
  if (actorOrEmail && typeof actorOrEmail === 'object') {
    if (actorOrEmail.isInternalAccountantNoDeposit === true) return true;
    const roleText = String(actorOrEmail.title || actorOrEmail.accountantSubtype || '').toLowerCase();
    if (roleText.includes('noi bo') || roleText.includes('nội bộ')) return true;
  }
  return false;
}

/**
 * v6.10.7 (T25-M04 & T25-M07 — Wave 0 Unified Strict RBAC):
 * Identifies ONLY Lan Anh General Accountant (NV005) — NEVER matches Founder/SuperAdmin,
 * NV006 Tax, NV007 Payment, Sales, Manager, Pilot Persona, or broad perms.ops_finance.
 * - On live: strictly requires staffId === 'NV005' OR permissions.explicitLanAnhVoucherCreator === true.
 * - On pilot: also matches PILOT_ONLY_ACCOUNTANT_EMAIL (dieuhanh.timestravel@gmail.com).
 */
export function isLanAnhGeneralAccountant(actor, opts = {}) {
  if (!actor || typeof actor !== 'object') return false;
  const dataEnv = String(opts?.dataEnv || actor.dataEnv || 'pilot').trim().toLowerCase();
  const isPilotInteractiveAccountant = Boolean(
    dataEnv === 'pilot'
    && actor.isPilotInteractiveTest === true
    && actor.isPersonaReadOnly === false
    && (actor.pilotPersonaActive === 'accountant' || actor.pilotPersonaActive === 'accountant_general')
  );
  if (isPilotInteractiveAccountant) return true;
  if (actor.pilotPersonaActive || actor.isPersonaPreview === true || actor.isPersonaReadOnly === true) return false;
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true || actor.isCeo === true) return false;
  if (actor.isTaxAccountant === true || actor.isPaymentAccountant === true) return false;
  const subrole = String(actor.accountingSubrole || '').trim().toLowerCase();
  if (subrole === 'accountant_tax' || subrole === 'accountant_payment') return false;
  const staffId = String(actor.staffId || '').trim().toUpperCase();
  if (staffId === TAX_ACCOUNTANT_STAFF_ID || staffId === PAYMENT_ACCOUNTANT_STAFF_ID) return false;
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  if (perms.revokeGeneralAccountant === true || perms.ops_vat_only === true || perms.col_BK === true || perms.ops_payment_only === true || perms.col_BL === true) {
    return false;
  }
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  // T29-M02: Verified NV005 Lan Anh (active & not revoked) keeps General Accountant authority even if legacy portal_admins stored 'agm'
  if (staffId === LAN_ANH_STAFF_ID || perms.explicitLanAnhVoucherCreator === true) {
    if (['super_admin', 'founder', 'ceo', 'sales', 'product', 'operator', 'ctv', 'accountant_tax', 'accountant_payment', 'ops_vat_only', 'ops_payment_only'].includes(role)) {
      return false;
    }
    return true;
  }
  if (['super_admin', 'founder', 'ceo', 'manager', 'ops_manager', 'agm', 'director', 'team_lead', 'sales', 'product', 'operator', 'ctv', 'accountant_tax', 'accountant_payment', 'ops_vat_only', 'ops_payment_only'].includes(role)) {
    return false;
  }
  const email = String(actor.email || '').trim().toLowerCase();
  if (dataEnv !== 'live' && email === LAN_ANH_INTERNAL_ACCOUNTANT_EMAIL) {
    return true;
  }
  return false;
}

/**
 * v6.10.7: Strict real Founder / SuperAdmin check (excludes Pilot Persona preview & accountants).
 */
export function canActorActAsFounder(actor) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isPilotInteractiveTest === true && actor.isPersonaReadOnly === false && actor.pilotPersonaActive === 'founder') {
    return true;
  }
  if (actor.pilotPersonaActive || actor.isPersonaPreview === true || actor.isPersonaReadOnly === true) return false;
  if (actor.isCeo === true) return false;
  if (actor.isTaxAccountant === true || actor.isPaymentAccountant === true || actor.isGeneralAccountant === true) return false;
  const email = String(actor.email || '').trim().toLowerCase();
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return Boolean(
    actor.isSuperAdmin === true
    || email === FOUNDER_SUPER_ADMIN_EMAIL
    || role === 'super_admin'
    || role === 'founder'
    || actor.isFounderViewer === true
  );
}

/**
 * v6.10.7 (T25-M04) & v6.11.13 (75-col A:BW):
 * General Accountant (NV005) can create outside-order PT / PC vouchers;
 * Founder can also step in when explicitly granted AO (`canCreatePaymentVoucher` / `col_AO`) per 27/12 sign-off.
 */
export function canActorCreateOutsideVoucher(actor, opts = {}) {
  if (isLanAnhGeneralAccountant(actor, opts)) return true;
  if (canActorActAsFounder(actor)) {
    const perms = actor?.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
    if (actor?.canCreatePaymentVoucher === true || perms.canCreatePaymentVoucher === true || perms.col_AO === true) {
      return true;
    }
  }
  return false;
}

/**
 * v6.10.7 (T25-M04) & v6.11.13 (75-col A:BW):
 * Founder approves outside-order PC vouchers; KTTH also approves when explicitly granted BT (`canApproveDisbursement` / `col_BT`).
 */
export function canActorApproveOutsidePaymentVoucher(actor) {
  if (canActorActAsFounder(actor)) return true;
  if (!actor || typeof actor !== 'object') return false;
  if (actor.pilotPersonaActive || actor.isPersonaPreview === true || actor.isPersonaReadOnly === true) return false;
  if (actor.isPaymentAccountant === true || actor.isTaxAccountant === true || actor.isCeo === true) return false;
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  return Boolean(actor.canApproveDisbursement === true || perms.canApproveDisbursement === true || perms.col_BT === true);
}

/**
 * v6.10.7 (T25-M04): ONLY Phuong Linh Payment Accountant (NV007) can execute payment & upload UNC
 * for Founder-approved outside-order PC vouchers (marks transferred_waiting_statement, NEVER paid).
 */
export function canActorDisburseApprovedPc(actor) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isPilotInteractiveTest === true && actor.isPersonaReadOnly === false && actor.pilotPersonaActive === 'accountant_payment') {
    return true;
  }
  if (actor.pilotPersonaActive || actor.isPersonaPreview === true || actor.isPersonaReadOnly === true) return false;
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true || actor.isCeo === true) return false;
  if (actor.isTaxAccountant === true || actor.isGeneralAccountant === true) return false;
  const staffId = String(actor.staffId || '').trim().toUpperCase();
  if (staffId === LAN_ANH_STAFF_ID || staffId === TAX_ACCOUNTANT_STAFF_ID) return false;
  const subrole = String(actor.accountingSubrole || '').trim().toLowerCase();
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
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
 * v6.10.7 (T25-M07): ONLY Founder or Lan Anh (NV005, when not explicitly revoked by Founder)
 * can Lock / Unlock / Revoke CTV order loyalty points from Order Detail 3-dot menu.
 */
export function canActorLockCtvOrderLoyalty(actor, opts = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.pilotPersonaActive || actor.isPersonaPreview === true || actor.isPersonaReadOnly === true) return false;
  if (canActorActAsFounder(actor)) return true;
  if (!isLanAnhGeneralAccountant(actor, opts)) return false;
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  if (actor.canLockCtvOrderLoyalty === false || perms.canLockCtvOrderLoyalty === false) return false;
  if (opts?.requireExplicitFlag === true) {
    return actor.canLockCtvOrderLoyalty === true || perms.canLockCtvOrderLoyalty === true;
  }
  return true;
}

export function canReceiveDepositReminder(actor) {
  if (!actor || typeof actor !== 'object') return false;
  // HARD BLOCK (#13): Lan Anh (internal accountant) & Sales NEVER receive deposit/payment deadline reminders
  if (isLanAnhInternalAccountant(actor)) return false;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  if (role === 'sales' || role === 'ctv') return false;
  if (actor.canDisbursePayment === true) return true;
  if (actor.permissions && actor.permissions.canDisbursePayment === true) return true;
  if (actor.permissions && actor.permissions.canDisbursePayment === false) return false;
  return Boolean(actor.isStrictAccountant === true && !isLanAnhInternalAccountant(actor));
}

export function isNotificationVisibleToCtv(notif) {
  if (!notif || typeof notif !== 'object') return false;
  if (notif.internalOnly === true || notif.audience === 'internal') return false;
  const t = String(notif.type || notif.kind || '').trim().toLowerCase();
  const forbiddenCtvTypes = new Set([
    'order_comment',
    'edit_request_open',
    'edit_request_recheck',
    'edit_request_resolved',
    'deposit_reminder',
    'payment_reminder',
    'qr_auto_match',
    'unassigned_request_escalation',
    'cancel_requested_internal'
  ]);
  if (forbiddenCtvTypes.has(t)) return false;
  return notif.audience === 'ctv' || t.startsWith('ctv_');
}

export const BOOKING_REQUEST_ENTRY_POINTS = Object.freeze([
  'hotel',
  'combo',
  'allotment',
  'commit_voucher',
  'landtour',
  'ticket',
  'flight',
  'ctv_corner'
]);

export const BOOKING_REQUEST_CHANNELS = Object.freeze(['web', 'email', 'zalo']);

export function normalizeUnicodeNfc(str) {
  return String(str ?? '').normalize('NFC');
}

export function buildBookingRequestIdempotencyId({ entryPoint = 'hotel', quoteCode = '', senderKey = '', itemKey = '', hourBucket = '' } = {}) {
  const bucket = hourBucket || new Date().toISOString().slice(0, 13);
  const raw = [
    String(entryPoint || 'hotel').trim().toLowerCase(),
    String(quoteCode || '').trim().toUpperCase(),
    String(senderKey || 'anon').trim().toLowerCase(),
    String(itemKey || '').trim().toLowerCase().slice(0, 80),
    bucket
  ].join('|');
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `REQ-${(h >>> 0).toString(16).toUpperCase().padStart(8, '0')}`;
}

/* ============================================================================
 * Batch 4 (v6.8.31 — Thẻ 19 #5 Quỹ Ôm, #1 MB VietQR & Go-Live Cleanup) Contracts
 * ============================================================================ */

export const OPS_FUND_ACCOUNT_GROUPS = Object.freeze({
  COMPANY_BANK: Object.freeze({ key: 'COMPANY_BANK', label: 'TK Công ty', qrCtvAllowed: true }),
  PL_ACCOUNT: Object.freeze({ key: 'PL_ACCOUNT', label: 'TK PL', qrCtvAllowed: false }),
  NTS_ACCOUNT: Object.freeze({ key: 'NTS_ACCOUNT', label: 'TK NTS', qrCtvAllowed: false }),
  OTHER_SOURCE: Object.freeze({ key: 'OTHER_SOURCE', label: 'Nguồn khác', qrCtvAllowed: false })
});

export const OPS_SUPPLIER_FUND_OFFSET_GROUP = Object.freeze({
  key: 'SUPPLIER_FUND_OFFSET',
  label: 'Bù trừ Quỹ/Công nợ NCC',
  qrCtvAllowed: false,
  isCashFlow: false
});

export function normalizeFundAccountGroup(raw) {
  const s = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .trim()
    .toUpperCase()
    .replace(/[\s/-]+/g, '_')
    .replace(/[^A-Z0-9_]/g, '');
  if (!s || s === 'COMPANY_BANK' || s === 'TK_CONG_TY' || s === 'CONGTY' || s === 'COMPANY') return 'COMPANY_BANK';
  if (s === 'PL_ACCOUNT' || s === 'TK_PL' || s === 'PL') return 'PL_ACCOUNT';
  if (s === 'NTS_ACCOUNT' || s === 'TK_NTS' || s === 'NTS') return 'NTS_ACCOUNT';
  if (
    s === 'SUPPLIER_FUND_OFFSET'
    || s === 'BU_TRU_QUY'
    || s === 'BU_TRU_QUY_NCC'
    || s === 'BU_TRU_CONG_NO_NCC'
    || s === 'OFFSET_NCC'
    || s === 'SUPPLIER_OFFSET'
    || s === 'QUY_NCC_OFFSET'
  ) {
    return 'SUPPLIER_FUND_OFFSET';
  }
  return 'OTHER_SOURCE';
}

export function formatPaymentMethodVi(paymentMethod, fundAccountGroup = '', bankAccount = '') {
  const pm = String(paymentMethod || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  const rawGroup = String(fundAccountGroup || '').trim();
  const group = rawGroup ? normalizeFundAccountGroup(rawGroup) : '';

  if (
    group === 'SUPPLIER_FUND_OFFSET'
    || pm === 'supplier_fund_offset'
    || pm === 'supplier_fund'
    || pm === 'bu_tru_quy'
    || pm === 'offset_ncc'
  ) {
    return 'Bù trừ Quỹ/Công nợ NCC';
  }
  if (pm === 'voucher_ncc' || pm === 'supplier_voucher') {
    return 'Voucher NCC';
  }
  if (pm === 'cash' || pm === 'tien_mat') {
    return 'Tiền mặt';
  }
  if (pm === 'card' || pm === 'the' || pm === 'credit_card') {
    return 'Thẻ';
  }
  if (!pm || pm === 'bank_transfer' || pm === 'transfer' || pm === 'chuyen_khoan' || pm === 'vietqr' || pm === 'qr') {
    const groupLabel = group && OPS_FUND_ACCOUNT_GROUPS[group]
      ? OPS_FUND_ACCOUNT_GROUPS[group].label
      : (rawGroup ? sanitizeOpsText(rawGroup, 60) : '');
    const bankLabel = sanitizeOpsText(bankAccount || '', 80);
    if (groupLabel) {
      return `Chuyển khoản / ${groupLabel}`;
    }
    if (bankLabel) {
      return `Chuyển khoản (${bankLabel})`;
    }
    return 'Chuyển khoản ngân hàng';
  }
  return sanitizeOpsText(paymentMethod, 80);
}

/* ============================================================================
 * Thẻ 20 Batch 1 (v6.8.33) — Shared Schema & Policy Pure Helpers
 * ============================================================================ */

export const CTV_REQUEST_CATEGORIES = Object.freeze({
  BOOKING_REQUEST: 'booking_request',
  ROOM_INQUIRY: 'room_inquiry',
  SUPPORT_FEEDBACK: 'support_feedback'
});

export function normalizeCtvRequestCategory(raw, fallback = CTV_REQUEST_CATEGORIES.BOOKING_REQUEST) {
  const s = String(raw || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (s === 'support_feedback' || s === 'support' || s === 'feedback' || s === 'support_intake') {
    return CTV_REQUEST_CATEGORIES.SUPPORT_FEEDBACK;
  }
  if (s === 'room_inquiry' || s === 'check_room' || s === 'inquiry') {
    return CTV_REQUEST_CATEGORIES.ROOM_INQUIRY;
  }
  if (s === 'booking_request' || s === 'confirm_booking' || s === 'booking') {
    return CTV_REQUEST_CATEGORIES.BOOKING_REQUEST;
  }
  return fallback;
}

export function normalizeBackfillReferenceDate(raw) {
  const p = parseIsoDateParts(raw);
  return p ? p.iso : '';
}

export function stampImmutableBookingDate(nowMs = Date.now()) {
  const ms = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const vn = getVnDateParts(ms);
  const vnDt = new Date(ms + 7 * 3600_000);
  const hh = String(vnDt.getUTCHours()).padStart(2, '0');
  const mi = String(vnDt.getUTCMinutes()).padStart(2, '0');
  const ss = String(vnDt.getUTCSeconds()).padStart(2, '0');
  return {
    bookedAt: new Date(ms).toISOString(),
    bookedDate: vn.isoDate,
    bookingDate: vn.isoDate,
    bookedDateTimeVn: `${vn.dd}/${vn.mm}/${vn.yyyy} ${hh}:${mi}`,
    bookedIsoVn: `${vn.isoDate}T${hh}:${mi}:${ss}+07:00`,
    ym: vn.ym,
    yy: vn.yy
  };
}

export function computeOrderCodeReturnState(items = [], { nowIso = '', actorEmail = '', prevOrder = null } = {}) {
  const list = Array.isArray(items) ? items : [];
  let codedItemsCount = 0;
  let unreturnedCodeItemsCount = 0;
  for (const it of list) {
    if (!it || typeof it !== 'object') continue;
    const st = String(it.itemStatus || it.status || '').trim().toLowerCase();
    if (st === 'cancelled' || st === 'deleted' || it.isDeleted === true) continue;
    const codeRef = String(it.supplierCodeRef || '').trim();
    if (!codeRef) continue;
    codedItemsCount += 1;
    const returned = it.codeReturnedToCtv === true || it.codeReturnedToCustomer === true;
    if (!returned) unreturnedCodeItemsCount += 1;
  }
  const codeReturnedToCustomer = codedItemsCount > 0 && unreturnedCodeItemsCount === 0;
  return {
    codedItemsCount,
    unreturnedCodeItemsCount,
    codeReturnedToCustomer,
    codeReturnedAt: codeReturnedToCustomer
      ? String(nowIso || prevOrder?.codeReturnedAt || '')
      : (codedItemsCount === 0 ? '' : String(prevOrder?.codeReturnedAt || '')),
    codeReturnedBy: codeReturnedToCustomer
      ? String(actorEmail || prevOrder?.codeReturnedBy || '').trim().toLowerCase()
      : (codedItemsCount === 0 ? '' : String(prevOrder?.codeReturnedBy || '').trim().toLowerCase())
  };
}

export function isOrderHasCodeUnreturned(order, items = null) {
  if (!order || typeof order !== 'object') return false;
  if (order.isDeleted === true) return false;
  const st = String(order.status || '').trim().toLowerCase();
  if (st === 'cancelled' || st === 'deleted') return false;

  const itemList = Array.isArray(items) && items.length > 0
    ? items
    : (Array.isArray(order.items) && order.items.length > 0 ? order.items : null);
  if (itemList) {
    const state = computeOrderCodeReturnState(itemList);
    return state.unreturnedCodeItemsCount > 0;
  }

  if (order.unreturnedCodeItemsCount !== undefined && order.unreturnedCodeItemsCount !== null) {
    const cnt = Number(order.unreturnedCodeItemsCount);
    if (Number.isFinite(cnt)) return cnt > 0;
  }

  const hasCode = Boolean(String(order.primarySupplierCodeRef || order.supplierCodeRef || '').trim());
  if (!hasCode) return false;
  const returned = order.codeReturnedToCustomer === true || order.codeReturnedToCtv === true;
  return !returned;
}

export function formatPublicStaffTitle(rawTitle, staffRole = '') {
  const original = sanitizeOpsText(rawTitle || '', 120).normalize('NFC');
  const role = String(staffRole || '').trim().toLowerCase();
  const isSalesRole = role === 'sales' || role === 'ops_sales' || role === 'sale';
  const roleFallbackMap = {
    accountant: 'Kế toán',
    ops_accountant: 'Kế toán',
    ke_toan: 'Kế toán',
    product: 'Sản phẩm',
    product_staff: 'Sản phẩm',
    ops_product: 'Sản phẩm',
    operator: 'Điều hành',
    ops_operator: 'Điều hành',
    marketing: 'Marketing',
    hr: 'Nhân sự',
    admin: 'Hành chính',
    it: 'IT'
  };
  if (!original) return isSalesRole ? 'Sales' : '';

  const folded = original
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();
  const isProbation = /\b(?:thu\s*viec|probation(?:ary)?|thuc\s*tap(?:\s*sinh)?|intern(?:ship)?)\b/.test(folded);
  if (!isProbation) {
    return original;
  }

  const mentionsSales = /\b(?:sales?|nvkd|kinh\s*doanh|tu\s*van)\b/.test(folded);
  const mentionsOtherDept = /\b(?:ke\s*toan|accountant|accounting|tai\s*chinh|san\s*pham|nguon\s*hang|product|dieu\s*hanh|operator|operation|marketing|mkt|truyen\s*thong|content|thiet\s*ke|design|media|hanh\s*chinh|nhan\s*su|tuyen\s*dung|hr|it|ky\s*thuat|cong\s*nghe|cskh|cham\s*soc\s*khach\s*hang|phap\s*che)\b/.test(folded);
  const isManagerTitle = /\b(?:truong|manager|lead|leader|giam\s*doc|pho\s*phong|director|head|agm|ceo|founder)\b/.test(folded);

  // Sales probation (non-manager) or generic probation without another clear department -> 'Sales'
  if (!mentionsOtherDept && !isManagerTitle && (mentionsSales || isSalesRole || !roleFallbackMap[role])) {
    return 'Sales';
  }

  // Strip all probation / internship words cleanly so ZERO "thử việc" / "thực tập" / "intern" leaks externally
  let cleaned = original
    .replace(/\(\s*(?:nhân\s*viên\s*|nhan\s*vien\s*)?(?:thử\s*việc|thu\s*viec|probation(?:ary)?|thực\s*tập(?:\s*sinh)?|thuc\s*tap(?:\s*sinh)?|intern(?:ship)?)\s*\)/gi, ' ')
    .replace(/(?:^|[\s\-–—\/,|·:()]+)(?:thử\s*việc|thu\s*viec|probation(?:ary)?|thực\s*tập\s*sinh|thực\s*tập|thuc\s*tap\s*sinh|thuc\s*tap|intern(?:ship)?)(?=$|[\s\-–—\/,|·:()]+)/gi, ' ')
    .replace(/\(\s*\)/g, ' ')
    .replace(/^[\s\-–—\/,|·:]+|[\s\-–—\/,|·:]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (!cleaned || /^(?:nhân\s*viên|nhan\s*vien|staff|nv)$/i.test(cleaned)) {
    return roleFallbackMap[role] || 'Sales';
  }
  return cleaned;
}

export function classifyDueStatusVn(dueDateIso, nowMs = Date.now()) {
  const ms = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const todayVn = getVnDateParts(ms).isoDate;
  const todayParts = parseIsoDateParts(todayVn);
  const raw = String(dueDateIso || '').trim();
  if (!raw || !todayParts) {
    return { status: 'none', label: 'Chưa đặt hạn', daysRemaining: null, dueDateVn: '', todayVn };
  }

  let dueDateVn = '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    dueDateVn = raw;
  } else {
    const parsedMs = Date.parse(raw);
    if (Number.isFinite(parsedMs)) {
      dueDateVn = getVnDateParts(parsedMs).isoDate;
    } else {
      const p = parseIsoDateParts(raw);
      if (p) dueDateVn = p.iso;
    }
  }
  const dueParts = parseIsoDateParts(dueDateVn);
  if (!dueParts) {
    return { status: 'none', label: 'Chưa đặt hạn', daysRemaining: null, dueDateVn: '', todayVn };
  }

  const daysRemaining = Math.round((dueParts.ms - todayParts.ms) / 86400000);
  if (daysRemaining < 0) {
    return { status: 'overdue', label: 'Quá hạn', daysRemaining, dueDateVn, todayVn };
  }
  if (daysRemaining <= 3) {
    return { status: 'due_soon', label: 'Sắp đến hạn', daysRemaining, dueDateVn, todayVn };
  }
  return { status: 'upcoming', label: 'Chưa đến hạn', daysRemaining, dueDateVn, todayVn };
}

export const computeDebtDueStatusVn = classifyDueStatusVn;

export const SUPPORT_ROUTING_SLA_MINUTES = Object.freeze({
  check_room: 30,
  better_price: 30,
  check_policy: 30,
  other_support: 30,
  add_price: 240,
  feedback_web: 1440,
  report_bug: 1440
});

export function resolveSupportSlaAndOwner(typeId, ctvAssignedSales = null, nowMs = Date.now()) {
  const rawType = String(typeId || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  const aliasMap = {
    room_inquiry: 'check_room',
    hoi_phong: 'check_room',
    check_room: 'check_room',
    better_price: 'better_price',
    check_policy: 'check_policy',
    other_support: 'other_support',
    support: 'other_support',
    ho_tro: 'other_support',
    booking_support: 'other_support',
    add_price: 'add_price',
    add_hotel_price: 'add_price',
    add_hotel: 'add_price',
    missing_hotel: 'add_price',
    them_gia_ks: 'add_price',
    feedback_web: 'feedback_web',
    web_feedback: 'feedback_web',
    feedback: 'feedback_web',
    gop_y: 'feedback_web',
    report_bug: 'report_bug',
    bug_report: 'report_bug',
    bao_loi: 'report_bug'
  };
  const canonicalTypeId = aliasMap[rawType] || 'other_support';
  const assignedEmail = typeof ctvAssignedSales === 'string'
    ? ctvAssignedSales.trim().toLowerCase()
    : String(ctvAssignedSales?.email || ctvAssignedSales?.salesEmail || '').trim().toLowerCase();
  const baseMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const slaMinutes = SUPPORT_ROUTING_SLA_MINUTES[canonicalTypeId] || 30;
  const slaDueAt = new Date(baseMs + slaMinutes * 60_000).toISOString();
  const shortPrefix = resolveCtvRequestShortPrefix(canonicalTypeId);

  // Thẻ 31 M04.3 [4.4]: Strictly route to CTV's assigned support staff if present, else Founder.
  // NEVER auto-route HT to IT/web_admin or BS (add_price) to Product!
  const category = canonicalTypeId === 'check_room' || canonicalTypeId === 'better_price'
    ? CTV_REQUEST_CATEGORIES.ROOM_INQUIRY
    : CTV_REQUEST_CATEGORIES.SUPPORT_FEEDBACK;
  const assignee = resolveCtvRequestAssignee(ctvAssignedSales);
  return {
    typeId: canonicalTypeId,
    category,
    shortPrefix,
    ownerTeam: assignee.ownerTeam,
    assignedOwnerEmail: assignee.assignedOwnerEmail,
    assignedSalesStaffId: assignee.assignedSalesStaffId || '',
    targetRole: assignee.targetRole,
    recipientKey: assignee.recipientKey,
    ownerLabel: assignee.ownerLabel,
    slaMinutes,
    slaDueAt
  };
}

export function isQrEligibleAccountGroup(groupKey) {
  return normalizeFundAccountGroup(groupKey) === 'COMPANY_BANK';
}

export function buildQrBankEventLockKey(bankAccount, bankRef) {
  const acc = cleanOpsDocId(String(bankAccount || '').trim().replace(/[^a-zA-Z0-9]/g, ''), 40);
  const ref = cleanOpsDocId(String(bankRef || '').trim().replace(/[^a-zA-Z0-9._-]/g, ''), 64);
  if (!acc || !ref) return '';
  return cleanOpsDocId(`qr_${acc}__${ref}`, 120);
}

export const QUY_OM_TRIGGER_KEYWORDS = Object.freeze(['QUỸ ÔM', 'QUỸ LOCK', 'LOCK QUỸ', 'ÔM QUỸ']);

function foldQuyOmText(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();
}

export function detectQuyOmKeywords(text) {
  const folded = foldQuyOmText(text);
  const patterns = [
    { keyword: 'QUỸ ÔM', needle: 'quy om' },
    { keyword: 'QUỸ LOCK', needle: 'quy lock' },
    { keyword: 'LOCK QUỸ', needle: 'lock quy' },
    { keyword: 'ÔM QUỸ', needle: 'om quy' }
  ];
  const matched = patterns.filter((p) => folded.includes(p.needle)).map((p) => p.keyword);
  return {
    matched: matched.length > 0,
    keywords: matched
  };
}

export function extractParentSplitCode(text) {
  const s = String(text || '');
  const m = /t[aáàảãạăắằẳẵặâấầẩẫậ]ch\s*t[uúùủũụưứừửữự]\s*code\s*[:：\-]?\s*\[?([A-Za-z0-9._/-]{2,40})\]?/i.exec(s);
  return m ? String(m[1]).trim().toUpperCase() : '';
}

export function buildAllotmentNightKey({ supplierCode = '', batchId = '', parentCode = '', roomKey = '', isoDate = '' } = {}) {
  const sup = cleanOpsDocId(String(supplierCode || '').trim().toUpperCase(), 32);
  const batch = cleanOpsDocId(String(batchId || '').trim().toUpperCase(), 32);
  const parent = cleanOpsDocId(String(parentCode || '').trim().toUpperCase(), 32);
  const room = cleanOpsDocId(foldQuyOmText(roomKey).replace(/[^a-z0-9]+/g, '_'), 40);
  const dt = String(isoDate || '').trim().slice(0, 10);
  if (!sup || !batch || !parent || !room || !/^\d{4}-\d{2}-\d{2}$/.test(dt)) return '';
  return cleanOpsDocId(`${sup}__${batch}__${parent}__${room}__${dt}`, 160);
}

export function buildAllotmentEventDedupKey({ supplierCode = '', eventType = '', code = '', isoDate = '', fingerprint = '' } = {}) {
  const sup = cleanOpsDocId(String(supplierCode || 'SUP').trim().toUpperCase(), 24);
  const evt = cleanOpsDocId(String(eventType || 'EVT').trim().toUpperCase(), 32);
  const cd = cleanOpsDocId(String(code || 'NOCODE').trim().toUpperCase(), 32);
  const dt = cleanOpsDocId(String(isoDate || 'NODATE').trim().slice(0, 10), 16);
  const fp = cleanOpsDocId(String(fingerprint || '').trim(), 40);
  return cleanOpsDocId(`qoe_${sup}_${evt}_${cd}_${dt}_${fp}`, 140);
}

/**
 * v6.8.37 (Thẻ 20 Batch 3 — Wave 0 Core Contracts):
 * - #3: Safe 2-Way 4-Tab Sync spec for NGUỒN HÀNG TIMES TRAVEL + active hidden price-row filter (excluding rowGroups & filter views)
 * - #9: CTV profile state classifier (INTERNAL_STAFF_PROFILE / LEGACY_PRE_OTP_HISTORY / OTP states) + YC000001 / TT-XXXXXX unified request code helpers
 */
export const SUPPLIER_MASTER_LIVE_SHEET_ID = '1q7UoFMxJuRDv9nFxftRk5lcj0p7djBlpHCjVtWTTK20';

export const NGUON_HANG_4TABS_SYNC_SPEC = Object.freeze({
  spreadsheetId: SUPPLIER_MASTER_LIVE_SHEET_ID,
  spreadsheetName: 'NGUỒN HÀNG TIMES TRAVEL',
  matchKey: 'facilityId',
  preserveNoDashCodes: true,
  exampleCode: 'KS001',
  neverBulkRenumber: true,
  appendTrailingOnly: true,
  tabs: Object.freeze([
    Object.freeze({
      key: 'ks_toan_quoc',
      title: 'KS TOÀN QUỐC',
      gid: '1901000001',
      direction: 'outbound_trailing'
    }),
    Object.freeze({
      key: 'commit_voucher_top_account',
      title: 'COMMIT - VOUCHER - TOP ACCOUNT',
      gid: '1901000002',
      direction: 'outbound_trailing'
    }),
    Object.freeze({
      key: 'email_ncc',
      title: 'EMAIL NHÀ CUNG CẤP',
      gid: '2026122007',
      direction: 'bidirectional_safe',
      inboundColumns: Object.freeze({ To: 'E', CC: 'F', Status: 'G' })
    }),
    Object.freeze({
      key: 'ncc_chua_co_gia',
      title: 'NCC CHƯA CÓ GIÁ',
      gid: '2026122206',
      direction: 'outbound_trailing'
    })
  ]),
  tabsByKey: Object.freeze({
    ks_toan_quoc: Object.freeze({ title: 'KS TOÀN QUỐC', gid: '1901000001' }),
    commit_voucher_top_account: Object.freeze({ title: 'COMMIT - VOUCHER - TOP ACCOUNT', gid: '1901000002' }),
    email_ncc: Object.freeze({ title: 'EMAIL NHÀ CUNG CẤP', gid: '2026122007' }),
    ncc_chua_co_gia: Object.freeze({ title: 'NCC CHƯA CÓ GIÁ', gid: '2026122206' })
  }),
  protectedColumns: Object.freeze({
    To: 'E',
    CC: 'F',
    Status: 'G',
    headers: Object.freeze([
      'To',
      'CC',
      'Status',
      'Trạng thái',
      'Email đặt dịch vụ',
      'MÃ NỘI BỘ',
      'Link',
      'Phụ trách',
      'Ghi chú'
    ]),
    preserveLinks: true,
    preserveFormulas: true,
    preserveManualNotes: true
  }),
  trailingSyncColumns: Object.freeze([
    'Mã NCC Web',
    'Nhóm quỹ Web',
    'Trạng thái ẩn File Chuẩn'
  ])
});

/**
 * Distinguish actively user-hidden price rows from collapsed Google Sheets rowGroups (`+` note groups)
 * and personal filter views (`hiddenByFilter`).
 * Returns 1-based row numbers: { activeHiddenRows, groupedCollapsedRows, filterHiddenRows }.
 */
export function filterActiveHiddenRowsExcludingGroups(rowMetadata = [], rowGroups = []) {
  const metaList = Array.isArray(rowMetadata) ? rowMetadata : [];
  const groups = Array.isArray(rowGroups) ? rowGroups : [];

  const groupedZeroBased = new Set();
  for (const grp of groups) {
    if (!grp || typeof grp !== 'object') continue;
    const range = grp.range && typeof grp.range === 'object' ? grp.range : grp;
    const dim = String(range.dimension || grp.dimension || 'ROWS').trim().toUpperCase();
    if (dim && dim !== 'ROWS') continue;
    const depthRaw = grp.depth !== undefined ? Number(grp.depth) : undefined;
    if (depthRaw !== undefined && (!Number.isFinite(depthRaw) || depthRaw <= 0)) continue;
    const startIdx = Number(range.startIndex);
    const endIdx = Number(range.endIndex);
    if (!Number.isFinite(startIdx) || !Number.isFinite(endIdx) || endIdx <= startIdx) continue;
    const safeStart = Math.max(0, Math.floor(startIdx));
    const safeEnd = Math.floor(endIdx);
    for (let r = safeStart; r < safeEnd; r += 1) {
      groupedZeroBased.add(r);
    }
  }

  const activeHiddenSet = new Set();
  const groupedRowSet = new Set();
  const filterHiddenSet = new Set();

  for (const r of groupedZeroBased) {
    groupedRowSet.add(r + 1);
  }

  for (let r = 0; r < metaList.length; r += 1) {
    const meta = metaList[r];
    if (!meta || typeof meta !== 'object') continue;
    const rowNum = r + 1;
    const metaDepth = Number(meta.depth ?? meta.rowGroupDepth ?? 0);
    const isInRowGroup = groupedZeroBased.has(r) || (Number.isFinite(metaDepth) && metaDepth > 0);
    if (isInRowGroup) {
      groupedRowSet.add(rowNum);
    }
    if (meta.hiddenByFilter === true) {
      filterHiddenSet.add(rowNum);
    }
    if (meta.hiddenByUser === true && meta.hiddenByFilter !== true && !isInRowGroup) {
      activeHiddenSet.add(rowNum);
    }
  }

  const sortAsc = (a, b) => a - b;
  return {
    activeHiddenRows: Array.from(activeHiddenSet).sort(sortAsc),
    groupedCollapsedRows: Array.from(groupedRowSet).sort(sortAsc),
    filterHiddenRows: Array.from(filterHiddenSet).sort(sortAsc)
  };
}

export const CTV_PROFILE_CLASSIFICATIONS = Object.freeze({
  INTERNAL_STAFF_PROFILE: 'INTERNAL_STAFF_PROFILE',
  LEGACY_PRE_OTP_HISTORY: 'LEGACY_PRE_OTP_HISTORY',
  PENDING_OTP: 'PENDING_OTP',
  PENDING_APPROVAL_WITH_OTP: 'PENDING_APPROVAL_WITH_OTP',
  AUTO_APPROVED_REFERRAL: 'AUTO_APPROVED_REFERRAL',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED'
});

function hasStaffEmailMatch(staffEmailsSet, email) {
  if (!email || !staffEmailsSet) return false;
  if (staffEmailsSet instanceof Set) {
    if (staffEmailsSet.has(email)) return true;
    for (const item of staffEmailsSet) {
      if (String(item || '').trim().toLowerCase() === email) return true;
    }
    return false;
  }
  if (Array.isArray(staffEmailsSet)) {
    return staffEmailsSet.some((item) => String(item || '').trim().toLowerCase() === email);
  }
  return false;
}

export function classifyCtvAccountProfileState(account = {}, staffEmailsSet = null) {
  const acc = account && typeof account === 'object' ? account : {};
  const email = String(acc.email || acc.ctvEmail || '').trim().toLowerCase();
  const rawStatus = String(acc.approvalStatus || '').trim().toUpperCase();
  const otpValid = acc.otpVerified === true;
  const hasOtpChallenge = Boolean(String(acc.otpChallengeId || '').trim());
  const isInternalStaff = Boolean(
    acc.isInternalStaff === true
    || acc.isStaff === true
    || hasStaffEmailMatch(staffEmailsSet, email)
  );

  if (isInternalStaff) {
    return {
      classification: CTV_PROFILE_CLASSIFICATIONS.INTERNAL_STAFF_PROFILE,
      label: 'Hồ sơ nhân sự nội bộ',
      tone: 'info',
      showApproveRejectButtons: false,
      needsAction: false,
      otpValid,
      isLegacyPreOtp: false,
      isInternalStaff: true
    };
  }

  const isLegacyPreOtp = Boolean(
    !otpValid
    && !hasOtpChallenge
    && (acc.legacyPreOtp === true || rawStatus === 'APPROVED' || acc.migratedFromLegacy === true)
  );

  if (rawStatus === 'REJECTED') {
    return {
      classification: CTV_PROFILE_CLASSIFICATIONS.REJECTED,
      label: 'Đã từ chối',
      tone: 'danger',
      showApproveRejectButtons: false,
      needsAction: false,
      otpValid,
      isLegacyPreOtp,
      isInternalStaff: false
    };
  }

  if (isLegacyPreOtp) {
    const legacyApproved = rawStatus === 'APPROVED' || acc.ctvApproved === true;
    return {
      classification: CTV_PROFILE_CLASSIFICATIONS.LEGACY_PRE_OTP_HISTORY,
      label: legacyApproved ? 'Hồ sơ lịch sử trước OTP (Đã duyệt)' : 'Hồ sơ lịch sử trước OTP',
      tone: 'neutral',
      showApproveRejectButtons: false,
      needsAction: false,
      otpValid: false,
      isLegacyPreOtp: true,
      isInternalStaff: false
    };
  }

  if (rawStatus === 'APPROVED') {
    const refCode = String(acc.referralCode || acc.inviteCode || acc.refCode || '').trim();
    const approvalMode = String(acc.approvalMode || acc.approvalSource || '').trim().toLowerCase();
    const isAutoApprovedReferral = Boolean(
      acc.autoApprovedByReferral === true
      || acc.autoApproved === true
      || approvalMode === 'auto_referral'
      || approvalMode === 'referral_auto'
      || (otpValid && refCode.length > 0 && !acc.approvedBy && !acc.approvedByEmail)
    );
    if (isAutoApprovedReferral) {
      return {
        classification: CTV_PROFILE_CLASSIFICATIONS.AUTO_APPROVED_REFERRAL,
        label: 'Tự động duyệt (Mã giới thiệu + OTP)',
        tone: 'success',
        showApproveRejectButtons: false,
        needsAction: false,
        otpValid,
        isLegacyPreOtp: false,
        isInternalStaff: false
      };
    }
    return {
      classification: CTV_PROFILE_CLASSIFICATIONS.APPROVED,
      label: 'Đã duyệt',
      tone: 'success',
      showApproveRejectButtons: false,
      needsAction: false,
      otpValid,
      isLegacyPreOtp: false,
      isInternalStaff: false
    };
  }

  if (otpValid && (rawStatus === 'PENDING_APPROVAL' || !rawStatus)) {
    return {
      classification: CTV_PROFILE_CLASSIFICATIONS.PENDING_APPROVAL_WITH_OTP,
      label: 'Chờ duyệt (Đã xác thực OTP)',
      tone: 'warning',
      showApproveRejectButtons: true,
      needsAction: true,
      otpValid: true,
      isLegacyPreOtp: false,
      isInternalStaff: false
    };
  }

  return {
    classification: CTV_PROFILE_CLASSIFICATIONS.PENDING_OTP,
    label: 'Chờ xác thực OTP Zalo',
    tone: 'muted',
    showApproveRejectButtons: false,
    needsAction: false,
    otpValid: false,
    isLegacyPreOtp: false,
    isInternalStaff: false
  };
}

export function formatCtvBookingRequestCode(seq) {
  const n = Math.max(1, Math.floor(Number(seq) || 1));
  return `YC${String(n).padStart(6, '0')}`;
}

export function isYcRequestCode(s) {
  return /^YC\d{6,}$/.test(String(s || '').trim().toUpperCase());
}

export function isTtSupportCode(s) {
  return /^TT-[A-Z0-9]{4,20}$/.test(String(s || '').trim().toUpperCase());
}

export function parseUnifiedRequestCode(raw) {
  const original = String(raw ?? '').trim();
  if (!original) {
    return {
      raw: '',
      normalized: '',
      kind: 'empty',
      prefix: '',
      seq: null,
      isYc: false,
      isTt: false,
      isLegacy: false,
      searchTokens: []
    };
  }
  const upper = original.toUpperCase();
  const compact = upper.replace(/\s+/g, '');

  const ycMatch = /^YC[-_]?(\d+)$/.exec(compact);
  if (ycMatch) {
    const seqNum = Number(ycMatch[1]);
    if (Number.isFinite(seqNum) && seqNum >= 1) {
      const canonical = formatCtvBookingRequestCode(seqNum);
      return {
        raw: original,
        normalized: canonical,
        kind: 'yc_request',
        prefix: 'YC',
        seq: seqNum,
        isYc: true,
        isTt: false,
        isLegacy: false,
        searchTokens: [...new Set([canonical, `YC${ycMatch[1]}`, compact, upper])]
      };
    }
  }

  const ttMatch = /^TT[-_]?([A-Z0-9]{4,20})$/.exec(compact);
  if (ttMatch) {
    const suffix = ttMatch[1];
    const canonical = `TT-${suffix}`;
    return {
      raw: original,
      normalized: canonical,
      kind: 'tt_support',
      prefix: 'TT',
      seq: /^\d+$/.test(suffix) ? Number(suffix) : null,
      isYc: false,
      isTt: true,
      isLegacy: false,
      searchTokens: [...new Set([canonical, `TT${suffix}`, compact, upper])]
    };
  }

  const normalized = cleanOpsDocId(upper, 96) || upper;
  return {
    raw: original,
    normalized,
    kind: 'legacy',
    prefix: '',
    seq: null,
    isYc: false,
    isTt: false,
    isLegacy: true,
    searchTokens: [...new Set([normalized, upper, original].filter(Boolean))]
  };
}

/**
 * v6.8.38 (Thẻ 20 Batch 4 — Wave 0 Core Contracts):
 * - #2: Supplier Fund (AG/KK unverified profiles, shared sheet tabs), Supplier Voucher Warehouse (leading-zero safe, atomic 24h hold, anti-auto-release for ISSUED/USED), 3 Payment Disbursement Methods
 * - #5: Smart Dashboard 3-Role (Founder / Sales / Accountant), multi-period defaults & KPI status formatter
 * - #20: Shared Commit Pool (VIA_COMPANY_BANK vs DIRECT_TO_SUPPLIER cashflow impact, Plan B clean sheet preserving AJ:AM) & 5 Reconcile Special Scenarios
 * NOTE: Strictly reuses existing Firestore collections in OPS_COLLECTIONS (zero new collections).
 */
export const SUPPLIER_FUND_RECORD_KINDS = Object.freeze({
  ACCOUNT: 'SUPPLIER_FUND_ACCOUNT',
  MOVEMENT: 'SUPPLIER_FUND_MOVEMENT',
  ALLOCATION: 'SUPPLIER_FUND_ALLOCATION',
  COMMIT_CONTRACT: 'COMMIT_POOL_CONTRACT',
  COMMIT_CONTRIBUTION: 'COMMIT_POOL_CONTRIBUTION',
  VOUCHER_ITEM: 'SUPPLIER_VOUCHER_ITEM'
});

export const SUPPLIER_FUND_UNVERIFIED_PROFILES = Object.freeze({
  AG: Object.freeze({
    code: 'AG',
    supplierName: 'Thế Giới Vé Rẻ',
    sheetTab: 'ĐỐI SOÁT AG',
    bankAccountVerificationStatus: 'PENDING_ACCOUNTANT_VERIFY',
    bankAccountNumber: '',
    bankName: '',
    autoTopupAllowed: false
  }),
  KK: Object.freeze({
    code: 'KK',
    supplierName: 'KKday Việt Nam',
    sheetTab: 'ĐỐI SOÁT KK',
    bankAccountVerificationStatus: 'PENDING_ACCOUNTANT_VERIFY',
    bankAccountNumber: '',
    bankName: '',
    autoTopupAllowed: false
  })
});

export const SUPPLIER_FUND_SHARED_SHEET_TABS = Object.freeze({
  VOUCHER_WAREHOUSE: 'KHO VOUCHER NCC',
  FUND_ALLOCATION: 'PHÂN BỔ QUỸ NCC',
  RECONCILE_AG: 'ĐỐI SOÁT AG',
  RECONCILE_KK: 'ĐỐI SOÁT KK'
});

export const SUPPLIER_VOUCHER_STATUSES = Object.freeze({
  AVAILABLE: 'AVAILABLE',
  HELD_24H: 'HELD_24H',
  ISSUED: 'ISSUED',
  USED: 'USED',
  EXPIRED: 'EXPIRED',
  CANCELLED: 'CANCELLED'
});

/**
 * v6.11.9 ([6.2]): Strictly additive status when an order with attached supplier vouchers is cancelled.
 * Kept outside frozen SUPPLIER_VOUCHER_STATUSES to preserve backward-compatibility with legacy contract tests.
 */
export const SUPPLIER_VOUCHER_CANCELLED_REVIEW_STATUS = 'CANCELLED_PENDING_REFUND_REVIEW';
export const SUPPLIER_VOUCHER_CANCELLED_REVIEW_LABEL = 'Đơn đã hủy – Chờ kiểm tra hoàn kho';

export const SUPPLIER_VOUCHER_STATUS_LABELS = Object.freeze({
  AVAILABLE: 'Khả dụng',
  HELD_24H: 'Đang giữ 24h',
  ISSUED: 'Đã cấp cho đơn',
  USED: 'Đã sử dụng',
  EXPIRED: 'Hết hạn',
  CANCELLED: 'Đã hủy',
  CANCELLED_PENDING_REFUND_REVIEW: SUPPLIER_VOUCHER_CANCELLED_REVIEW_LABEL
});

/**
 * Builds the standardized supplier-email-only voucher line (`Áp dụng voucher số: ...`).
 * Preserves leading zeros verbatim; NEVER injected into customer emails.
 */
export function buildSupplierVoucherEmailLine(vouchers = []) {
  const arr = Array.isArray(vouchers) ? vouchers : [];
  const seen = new Set();
  const codes = [];
  for (const entry of arr) {
    const raw = (entry && typeof entry === 'object')
      ? (entry.voucherCode ?? entry.code ?? '')
      : entry;
    const clean = normalizeSupplierVoucherCode(raw);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    codes.push(clean);
  }
  if (!codes.length) return '';
  return `Áp dụng voucher số: ${codes.join(', ')}`;
}

export const SUPPLIER_VOUCHER_HOLD_TTL_MS = 24 * 60 * 60 * 1000;
export const SUPPLIER_VOUCHER_HOLD_WARN_MS = 4 * 60 * 60 * 1000;

export function normalizeSupplierVoucherCode(rawCode) {
  if (rawCode === null || rawCode === undefined) return '';
  return String(rawCode)
    .replace(/[\x00-\x1F\x7F]/g, '')
    .trim();
}

export function buildSupplierVoucherKey(supplierId, rawCode) {
  const cleanSup = cleanOpsDocId(String(supplierId || '').trim().toUpperCase(), 48);
  const normCode = normalizeSupplierVoucherCode(rawCode).replace(/[^a-zA-Z0-9_.:-]/g, '_');
  if (!cleanSup || !normCode) return '';
  return `SVCH__${cleanSup}__${normCode}`;
}

export function formatSupplierVoucherDisplay(rawCode, supplierName = '') {
  const code = normalizeSupplierVoucherCode(rawCode);
  if (!code) return '';
  const name = sanitizeOpsText(supplierName || '', 160);
  return name ? `${code} (${name})` : code;
}

export function isSupplierVoucherHoldExpired(voucher, nowMs = Date.now()) {
  if (!voucher || typeof voucher !== 'object') return false;
  const status = String(voucher.status || '').trim().toUpperCase();
  if (status !== SUPPLIER_VOUCHER_STATUSES.HELD_24H) return false;
  let expiresMs = Number(voucher.holdExpiresAtMs);
  if ((!Number.isFinite(expiresMs) || expiresMs <= 0) && voucher.holdExpiresAtMs === undefined && voucher.holdExpiresAt) {
    const parsed = Date.parse(String(voucher.holdExpiresAt));
    if (Number.isFinite(parsed)) expiresMs = parsed;
  }
  if (!Number.isFinite(expiresMs) || expiresMs <= 0) return false;
  const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  return now >= expiresMs;
}

export function canAutoReleaseSupplierVoucher(voucher, nowMs = Date.now()) {
  if (!isSupplierVoucherHoldExpired(voucher, nowMs)) return false;
  const issuedCode = String(voucher.issuedToOrderCode || '').trim();
  const sentAt = voucher.sentToSupplierAt;
  const hasSent = Boolean(typeof sentAt === 'string' ? sentAt.trim() : sentAt);
  return !issuedCode && !hasSent;
}

export const PAYMENT_DISBURSEMENT_METHODS = Object.freeze({
  DIRECT_4_SOURCES: 'DIRECT_4_SOURCES',
  SUPPLIER_FUND: 'SUPPLIER_FUND',
  SUPPLIER_VOUCHER: 'SUPPLIER_VOUCHER'
});

export function normalizeDisbursementMethod(raw) {
  const s = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .trim()
    .toUpperCase()
    .replace(/[\s/-]+/g, '_');
  if (
    s === PAYMENT_DISBURSEMENT_METHODS.SUPPLIER_FUND
    || s === 'QUY_NCC'
    || s === 'QUY_NHA_CUNG_CAP'
    || s === 'FUND'
    || s === 'SUPPLIER_FUND_OFFSET'
  ) {
    return PAYMENT_DISBURSEMENT_METHODS.SUPPLIER_FUND;
  }
  if (
    s === PAYMENT_DISBURSEMENT_METHODS.SUPPLIER_VOUCHER
    || s === 'VOUCHER_NCC'
    || s === 'KHO_VOUCHER_NCC'
    || s === 'VOUCHER'
  ) {
    return PAYMENT_DISBURSEMENT_METHODS.SUPPLIER_VOUCHER;
  }
  return PAYMENT_DISBURSEMENT_METHODS.DIRECT_4_SOURCES;
}

export const COMMIT_POOL_CONTRIBUTION_MODES = Object.freeze({
  VIA_COMPANY_BANK: 'VIA_COMPANY_BANK',
  DIRECT_TO_SUPPLIER: 'DIRECT_TO_SUPPLIER'
});

export const COMMIT_POOL_SETTLEMENT_OUTCOMES = Object.freeze({
  ACTIVE: 'ACTIVE',
  PARTIAL_REFUND: 'PARTIAL_REFUND',
  OFFSET_BOOKING: 'OFFSET_BOOKING',
  NON_REFUNDABLE_FORFEITED: 'NON_REFUNDABLE_FORFEITED',
  CLOSED: 'CLOSED'
});

export const COMMIT_POOL_SHEET_PLAN_B = Object.freeze({
  mode: 'PLAN_B_CLEAN_SHEET',
  reserveFundColumnsPreserved: 'AJ:AM',
  receiptColumn: 'N',
  paymentColumn: 'Y',
  categories: Object.freeze({
    PARTNER_DEPOSIT_IN: 'Nhận cọc đối tác Commit',
    PARTNER_DEPOSIT_REFUND: 'Hoàn cọc đối tác Commit',
    SUPPLIER_COMMIT_DEPOSIT: 'Cọc - trả trước NCC'
  })
});

export function computeCommitPoolCashflowImpact(mode, amountVnd) {
  const normMode = String(mode || '').trim().toUpperCase();
  const parsedAmount = Number(amountVnd);
  const amount = Number.isFinite(parsedAmount) ? parsedAmount : 0;
  if (normMode === COMMIT_POOL_CONTRIBUTION_MODES.DIRECT_TO_SUPPLIER) {
    return {
      companyCashflowVnd: 0,
      supplierLedgerVnd: amount,
      createsCompanyBankStatement: false
    };
  }
  return {
    companyCashflowVnd: amount,
    supplierLedgerVnd: amount,
    createsCompanyBankStatement: true
  };
}

export const RECONCILE_SPECIAL_SCENARIOS = Object.freeze({
  BANK_INTEREST: 'BANK_INTEREST',
  SUPPLIER_REFUND: 'SUPPLIER_REFUND',
  OVERPAYMENT_MISDIRECTED_REFUND: 'OVERPAYMENT_MISDIRECTED_REFUND',
  CASH_INTERNAL_TRANSFER: 'CASH_INTERNAL_TRANSFER',
  NON_ORDER_SERVICE_FEE: 'NON_ORDER_SERVICE_FEE'
});

const RECONCILE_SPECIAL_SCENARIO_META = Object.freeze({
  [RECONCILE_SPECIAL_SCENARIOS.BANK_INTEREST]: Object.freeze({
    code: RECONCILE_SPECIAL_SCENARIOS.BANK_INTEREST,
    scenario: RECONCILE_SPECIAL_SCENARIOS.BANK_INTEREST,
    label: 'Lãi ngân hàng',
    accountingBucket: 'FINANCIAL_INCOME',
    accountingBucketLabel: 'Thu nhập tài chính'
  }),
  [RECONCILE_SPECIAL_SCENARIOS.SUPPLIER_REFUND]: Object.freeze({
    code: RECONCILE_SPECIAL_SCENARIOS.SUPPLIER_REFUND,
    scenario: RECONCILE_SPECIAL_SCENARIOS.SUPPLIER_REFUND,
    label: 'Hoàn tiền NCC',
    accountingBucket: 'SUPPLIER_REFUND_INFLOW',
    accountingBucketLabel: 'Hoàn tiền Nhà cung cấp'
  }),
  [RECONCILE_SPECIAL_SCENARIOS.OVERPAYMENT_MISDIRECTED_REFUND]: Object.freeze({
    code: RECONCILE_SPECIAL_SCENARIOS.OVERPAYMENT_MISDIRECTED_REFUND,
    scenario: RECONCILE_SPECIAL_SCENARIOS.OVERPAYMENT_MISDIRECTED_REFUND,
    label: 'Hoàn chuyển nhầm / thừa',
    accountingBucket: 'PENDING_SETTLEMENT',
    accountingBucketLabel: 'Tiền chờ xử lý'
  }),
  [RECONCILE_SPECIAL_SCENARIOS.CASH_INTERNAL_TRANSFER]: Object.freeze({
    code: RECONCILE_SPECIAL_SCENARIOS.CASH_INTERNAL_TRANSFER,
    scenario: RECONCILE_SPECIAL_SCENARIOS.CASH_INTERNAL_TRANSFER,
    label: 'Tiền mặt / rút nộp nội bộ',
    accountingBucket: 'INTERNAL_TRANSFER_NEUTRAL',
    accountingBucketLabel: 'Chuyển tiền / Rút nộp nội bộ'
  }),
  [RECONCILE_SPECIAL_SCENARIOS.NON_ORDER_SERVICE_FEE]: Object.freeze({
    code: RECONCILE_SPECIAL_SCENARIOS.NON_ORDER_SERVICE_FEE,
    scenario: RECONCILE_SPECIAL_SCENARIOS.NON_ORDER_SERVICE_FEE,
    label: 'Thu phí dịch vụ ngoài đơn',
    accountingBucket: 'NON_ORDER_SERVICE_INCOME',
    accountingBucketLabel: 'Thu phí dịch vụ ngoài đơn'
  })
});

export function classifyReconcileSpecialScenario(rawCategoryOrCode) {
  const raw = String(rawCategoryOrCode || '').trim();
  if (!raw) return null;
  const upperKey = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toUpperCase()
    .replace(/[\s/-]+/g, '_');

  if (RECONCILE_SPECIAL_SCENARIO_META[upperKey]) {
    return { ...RECONCILE_SPECIAL_SCENARIO_META[upperKey] };
  }

  const folded = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

  // Check OVERPAYMENT_MISDIRECTED_REFUND before SUPPLIER_REFUND so misdirected/overpayment refunds
  // are strictly separated into PENDING_SETTLEMENT ("Tiền chờ xử lý").
  if (
    folded.includes('chuyen nham')
    || folded.includes('chuyen thua')
    || folded.includes('hoan nham')
    || folded.includes('hoan thua')
    || folded.includes('tien cho xu ly')
    || folded.includes('pending_settlement')
    || folded.includes('pending settlement')
    || folded.includes('overpayment')
    || folded.includes('misdirected')
  ) {
    return { ...RECONCILE_SPECIAL_SCENARIO_META[RECONCILE_SPECIAL_SCENARIOS.OVERPAYMENT_MISDIRECTED_REFUND] };
  }
  if (
    folded.includes('lai ngan hang')
    || folded === 'lai nh'
    || folded.includes('lai nh')
    || folded.includes('bank_interest')
    || folded.includes('bank interest')
  ) {
    return { ...RECONCILE_SPECIAL_SCENARIO_META[RECONCILE_SPECIAL_SCENARIOS.BANK_INTEREST] };
  }
  if (
    folded.includes('hoan tien ncc')
    || folded.includes('ncc hoan tien')
    || folded.includes('hoan coc ncc')
    || folded.includes('hoan ncc')
    || folded.includes('supplier_refund')
    || folded.includes('supplier refund')
  ) {
    return { ...RECONCILE_SPECIAL_SCENARIO_META[RECONCILE_SPECIAL_SCENARIOS.SUPPLIER_REFUND] };
  }
  if (
    folded.includes('tien mat')
    || folded.includes('rut nop')
    || folded.includes('chuyen tien noi bo')
    || folded.includes('chuyen khoan noi bo')
    || folded.includes('internal_transfer')
    || folded.includes('internal transfer')
    || folded.includes('noi bo')
  ) {
    return { ...RECONCILE_SPECIAL_SCENARIO_META[RECONCILE_SPECIAL_SCENARIOS.CASH_INTERNAL_TRANSFER] };
  }
  if (
    folded.includes('phi dich vu ngoai don')
    || folded.includes('thu phi dich vu')
    || folded.includes('ngoai don')
    || folded.includes('non_order_service_fee')
    || folded.includes('service_fee')
    || folded === 'thu khac'
  ) {
    return { ...RECONCILE_SPECIAL_SCENARIO_META[RECONCILE_SPECIAL_SCENARIOS.NON_ORDER_SERVICE_FEE] };
  }
  return null;
}

export const DASHBOARD_SMART_ROLES = Object.freeze({
  FOUNDER: 'founder',
  SALES: 'sales',
  ACCOUNTANT: 'accountant'
});

export const DASHBOARD_MULTI_PERIOD_DEFAULTS = Object.freeze({
  granularity: 'month',
  count: 3,
  maxCount: Object.freeze({
    day: 31,
    month: 12,
    year: 5
  })
});

export function resolveSmartDashboardRole(actor = {}) {
  if (!actor) return DASHBOARD_SMART_ROLES.SALES;
  if (typeof actor === 'string') {
    const raw = actor.trim().toLowerCase();
    if (['founder', 'super_admin', 'superadmin', 'director', 'ceo', 'agm'].includes(raw)) {
      return DASHBOARD_SMART_ROLES.FOUNDER;
    }
    if (['accountant', 'ops_accountant', 'ke_toan', 'ketoan', 'finance'].includes(raw)) {
      return DASHBOARD_SMART_ROLES.ACCOUNTANT;
    }
    return DASHBOARD_SMART_ROLES.SALES;
  }
  const roleStr = String(actor.smartDashboardRole || actor.staffRole || actor.role || actor.opsRole || '').trim().toLowerCase();
  if (
    actor.isStrictAccountant === true
    || ['accountant', 'ops_accountant', 'ke_toan', 'ketoan', 'finance'].includes(roleStr)
  ) {
    return DASHBOARD_SMART_ROLES.ACCOUNTANT;
  }
  if (
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || actor.isFounder === true
    || ['founder', 'super_admin', 'superadmin', 'director', 'ceo', 'agm'].includes(roleStr)
  ) {
    return DASHBOARD_SMART_ROLES.FOUNDER;
  }
  if (actor.isAccountant === true) {
    return DASHBOARD_SMART_ROLES.ACCOUNTANT;
  }
  return DASHBOARD_SMART_ROLES.SALES;
}

export function formatKpiStatusLabel(kpiTargetVnd, achievedVnd = 0) {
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
  return {
    hasKpi: true,
    percent,
    label: `${percent}%`
  };
}

/* ============================================================================
 * v6.8.41 (Đợt 1 — Wave 0 Core Contracts):
 * - Quick Order optional sell price: ORDER_PRICING_STATUSES, hasValidSellPrice, computeOrderPricingStatus (NEVER coerces null -> 0)
 * - Sales Email Signature HTML Sanitizer (XSS / SVG / data: / url() / on* blocker)
 * - Real Image Magic Bytes Validator (PNG / JPEG / WebP / GIF only, blocks SVG / HTML polyglot)
 * ============================================================================ */

export const ORDER_PRICING_STATUSES = Object.freeze({
  PENDING_PRICE: 'PENDING_PRICE',
  PARTIAL_PRICE: 'PARTIAL_PRICE',
  COMPLETE: 'COMPLETE'
});

/**
 * Checks whether an order has a genuine positive sell price.
 * Strictly preserves null / undefined / '' as missing (NEVER coerces null -> 0).
 */
export function hasValidSellPrice(order) {
  if (!order || typeof order !== 'object') return false;
  const raw = order.totalReceivable !== undefined
    ? order.totalReceivable
    : (order.totalSell !== undefined ? order.totalSell : order.sellPrice);
  if (raw === null || raw === undefined) return false;
  if (typeof raw === 'string' && raw.trim() === '') return false;
  const num = Number(raw);
  return Number.isFinite(num) && num > 0;
}

/**
 * Compute canonical pricing status for Quick / Detailed orders without coercing null to 0:
 *   - PENDING_PRICE: sell price is null/undefined/missing (or <= 0) and no priced active items
 *   - PARTIAL_PRICE: sell price exists but NET cost is missing (or only partial item pricing exists)
 *   - COMPLETE: valid sell price and complete NET pricing
 */
export function computeOrderPricingStatus(order, items = null) {
  if (!order || typeof order !== 'object') {
    return ORDER_PRICING_STATUSES.PENDING_PRICE;
  }
  const itemList = Array.isArray(items) && items.length > 0
    ? items
    : (Array.isArray(order.items) ? order.items : []);
  const activeItems = itemList.filter((it) => {
    if (!it || typeof it !== 'object' || it.isDeleted === true) return false;
    const st = String(it.itemStatus || it.status || '').trim().toLowerCase();
    return st !== 'cancelled' && st !== 'deleted';
  });

  const hasSell = hasValidSellPrice(order);
  if (!hasSell) {
    const anyItemPriced = activeItems.some((it) => {
      const rawItemSell = it.lineSellTotal ?? it.sellTotal ?? it.totalSell ?? it.sellPrice;
      if (rawItemSell === null || rawItemSell === undefined || String(rawItemSell).trim() === '') return false;
      const n = Number(rawItemSell);
      return Number.isFinite(n) && n > 0;
    });
    return anyItemPriced ? ORDER_PRICING_STATUSES.PARTIAL_PRICE : ORDER_PRICING_STATUSES.PENDING_PRICE;
  }

  let hasMissingNet = false;
  if (order.netMissingCount !== undefined && order.netMissingCount !== null) {
    hasMissingNet = Number(order.netMissingCount) > 0;
  } else if (order.hasCompleteNet === false) {
    hasMissingNet = true;
  } else if (activeItems.length > 0) {
    hasMissingNet = activeItems.some((it) => {
      if (Number(it.netMissingCount) > 0) return true;
      if (String(it.netStatus || '').trim().toLowerCase() === 'missing') return true;
      const roomLines = Array.isArray(it.roomLines) ? it.roomLines : [];
      if (roomLines.length > 0) {
        return roomLines.some((rl) => rl && (rl.netStatus === 'missing' || rl.unitNet === null || rl.unitNet === undefined || rl.unitNet === ''));
      }
      const rawNet = it.itemNetTotal ?? it.netAmount ?? it.unitNet;
      return rawNet === null || rawNet === undefined || String(rawNet).trim() === '';
    });
  } else if (order.totalNet === null || order.totalNet === undefined || String(order.totalNet).trim() === '') {
    hasMissingNet = true;
  }

  const anyItemPendingSell = activeItems.some((it) => String(it.pricingStatus || '').trim().toUpperCase() === ORDER_PRICING_STATUSES.PENDING_PRICE);
  if (hasMissingNet || anyItemPendingSell) {
    return ORDER_PRICING_STATUSES.PARTIAL_PRICE;
  }
  return ORDER_PRICING_STATUSES.COMPLETE;
}

/**
 * Validate real binary image magic bytes (PNG / JPEG / WebP / GIF only).
 * Hard-blocks SVG, HTML, XML, and SVG/HTML polyglot payloads disguised as image/*.
 */
export function validateImageMagicBytes(input, opts = {}) {
  let bytes = null;
  if (input instanceof Uint8Array) {
    bytes = input;
  } else if (input instanceof ArrayBuffer) {
    bytes = new Uint8Array(input);
  } else if (ArrayBuffer.isView(input)) {
    bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  if (!bytes || bytes.byteLength < 12) {
    return { ok: false, mime: '', ext: '', error: 'EMPTY_OR_TOO_SMALL' };
  }
  const maxBytes = Math.floor(Number(opts?.maxBytes) || 0);
  if (maxBytes > 0 && bytes.byteLength > maxBytes) {
    return { ok: false, mime: '', ext: '', error: 'IMAGE_TOO_LARGE', maxBytes };
  }
  const declaredMime = String(opts?.declaredMime || '').trim().toLowerCase();
  if (declaredMime.includes('svg') || declaredMime.includes('html') || declaredMime.includes('xml')) {
    return { ok: false, mime: '', ext: '', error: 'SVG_OR_HTML_FORBIDDEN' };
  }

  // Decode head & tail chunks as ASCII/Latin-1 to reject SVG/HTML and polyglot payloads
  const sliceToAsciiLower = (start, end) => {
    let s = '';
    const stop = Math.min(bytes.byteLength, end);
    for (let i = Math.max(0, start); i < stop; i += 1) {
      s += String.fromCharCode(bytes[i]);
    }
    return s.toLowerCase();
  };
  const headText = sliceToAsciiLower(0, 512);
  const tailText = bytes.byteLength > 512 ? sliceToAsciiLower(bytes.byteLength - 512, bytes.byteLength) : '';
  const combinedInspect = `${headText}\n${tailText}`;
  const trimmedHead = headText.replace(/^\u00ef\u00bb\u00bf/, '').trimStart();

  if (
    trimmedHead.startsWith('<svg')
    || trimmedHead.startsWith('<?xml')
    || trimmedHead.startsWith('<!doctype')
    || trimmedHead.startsWith('<html')
    || trimmedHead.startsWith('<script')
    || /<(?:svg|script|iframe|html)\b|<!doctype\s+html|<\/(?:svg|script)>/i.test(combinedInspect)
  ) {
    return { ok: false, mime: '', ext: '', error: 'SVG_OR_HTML_POLYGLOT_FORBIDDEN' };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89
    && bytes[1] === 0x50
    && bytes[2] === 0x4E
    && bytes[3] === 0x47
    && bytes[4] === 0x0D
    && bytes[5] === 0x0A
    && bytes[6] === 0x1A
    && bytes[7] === 0x0A
  ) {
    return { ok: true, mime: 'image/png', ext: 'png', byteLength: bytes.byteLength };
  }

  // JPEG: FF D8 FF [marker >= 0xC0]
  if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF && bytes[3] >= 0xC0) {
    return { ok: true, mime: 'image/jpeg', ext: 'jpg', byteLength: bytes.byteLength };
  }

  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return { ok: true, mime: 'image/webp', ext: 'webp', byteLength: bytes.byteLength };
  }

  // GIF: GIF87a / GIF89a
  if (
    bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38
    && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61
  ) {
    return { ok: true, mime: 'image/gif', ext: 'gif', byteLength: bytes.byteLength };
  }

  return { ok: false, mime: '', ext: '', error: 'INVALID_IMAGE_SIGNATURE' };
}

/**
 * v6.8.42 (Đợt 2/4 Thẻ 21 — Wave 0 Core Contracts):
 * - T21-M08: Canonical 14-column Sales Export schema (Excel & Google Sheets) + hard-dropped 13 forbidden columns
 * - T21-M10: Multi-CODE normalizer per service (preserves NCC exact alphanumeric CODEs, deduplicates)
 * - T21-M11: Cancel request visual state resolver (amber pending_approval -> red cancelled only on Accountant approval)
 * - T21-M16F: Standardized CTV request template ("Dear team Times Travel ... Trân trọng.") + server-verified footer
 */
export const SALES_EXPORT_14_COLUMNS = Object.freeze([
  Object.freeze({ key: 'orderCode', header: 'Mã nội bộ', align: 'left', width: 16 }),
  Object.freeze({ key: 'supplierSummary', header: 'Khách sạn/NCC', align: 'left', width: 26 }),
  Object.freeze({ key: 'supplierCodeRef', header: 'CODE', align: 'left', width: 15 }),
  Object.freeze({ key: 'guestRepName', header: 'Tên KH', align: 'left', width: 20 }),
  Object.freeze({ key: 'checkIn', header: 'Check-in', align: 'center', width: 12 }),
  Object.freeze({ key: 'checkOut', header: 'Check-out', align: 'center', width: 12 }),
  Object.freeze({ key: 'totalReceivableVnd', header: 'Tổng thu', align: 'right', width: 14 }),
  Object.freeze({ key: 'totalPayableVnd', header: 'Tổng chi', align: 'right', width: 14 }),
  Object.freeze({ key: 'profitVnd', header: 'Lợi nhuận', align: 'right', width: 14 }),
  Object.freeze({ key: 'estimatedCommissionDisplay', header: 'Hoa hồng dự kiến', align: 'right', width: 16 }),
  Object.freeze({ key: 'remainingReceivableVnd', header: 'Còn nợ', align: 'right', width: 14 }),
  Object.freeze({ key: 'buyerDisplayName', header: 'CTV/Đại lý/Khách lẻ', align: 'left', width: 22 }),
  Object.freeze({ key: 'customerSource', header: 'Nguồn khách', align: 'left', width: 15 }),
  Object.freeze({ key: 'bookingDate', header: 'Ngày đặt', align: 'center', width: 13 })
]);

export const SALES_EXPORT_FORBIDDEN_COLUMNS = Object.freeze([
  'SĐT',
  'Email',
  'Nhóm khách',
  'Nhóm/Thị trường',
  'Ghi chú',
  'Người tạo',
  'Nhân viên Điều hành',
  'Thực thu',
  'Thực chi',
  'Còn phải chi',
  'Số lượng',
  'Đêm phòng',
  'Hạng phòng'
]);

export function normalizeSupplierCodesList(raw) {
  const parts = Array.isArray(raw)
    ? raw
    : String(raw ?? '').split(/[\n,;]+/);
  const out = [];
  const seen = new Set();
  for (const part of parts) {
    const clean = sanitizeOpsText(String(part || ''), 64)
      .replace(/^code\s*[:#-]\s*/i, '')
      .trim()
      .toUpperCase();
    if (!clean || clean.length < 2) continue;
    // Reject internal order codes mistaken as supplier CODE
    if (/^TIMES(?:BK|DVL|TD)\d{3,}$/i.test(clean)) continue;
    if (seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 20) break;
  }
  return out;
}

export function formatSupplierCodesDisplay(raw) {
  return normalizeSupplierCodesList(raw).join(', ');
}

export function resolveOrderCancelDisplayState(order = {}) {
  const status = String(order?.status || '').trim().toLowerCase();
  const cancelReq = String(order?.cancelRequestStatus || '').trim().toLowerCase();
  const items = Array.isArray(order?.items) ? order.items : [];
  const activeItems = items.filter((it) => it && String(it.itemStatus || '').toLowerCase() !== 'cancelled');
  const cancelledItems = items.filter((it) => it && String(it.itemStatus || '').toLowerCase() === 'cancelled');

  if (status === 'cancelled' || (items.length > 0 && activeItems.length === 0 && cancelledItems.length > 0)) {
    return {
      tone: 'red',
      rowClass: 'is-cancel-approved',
      badgeLabel: 'Đã hủy',
      isApprovedCancelled: true,
      isPendingCancel: false,
      isPartialCancelled: false
    };
  }
  if (cancelReq === 'pending_approval' || cancelReq === 'pending') {
    return {
      tone: 'amber',
      rowClass: 'is-cancel-pending',
      badgeLabel: 'Chờ duyệt hủy',
      isApprovedCancelled: false,
      isPendingCancel: true,
      isPartialCancelled: false
    };
  }
  if (cancelledItems.length > 0 && activeItems.length > 0) {
    return {
      tone: 'amber',
      rowClass: 'is-cancel-partial',
      badgeLabel: 'Hủy một phần',
      isApprovedCancelled: false,
      isPendingCancel: false,
      isPartialCancelled: true
    };
  }
  return {
    tone: 'none',
    rowClass: '',
    badgeLabel: '',
    isApprovedCancelled: false,
    isPendingCancel: false,
    isPartialCancelled: false
  };
}

export function buildCtvRequestStandardText({
  bodyText = '',
  requestId = '',
  ctvName = '',
  ctvCode = '',
  ctvPhone = '',
  salesLabel = '',
  guestName = '',
  quoteCode = ''
} = {}) {
  const cleanBody = String(bodyText || '')
    .replace(/\r\n/g, '\n')
    .replace(/^Dear team Times Travel\s*\n+Mình cần request như sau:\s*\n*/i, '')
    .replace(/\n*Trân trọng\.?\s*$/i, '')
    .trim();

  const headerAndBody = [
    'Dear team Times Travel',
    '',
    'Mình cần request như sau:',
    '',
    cleanBody || '[Nội dung yêu cầu]',
    '',
    'Trân trọng.'
  ].join('\n');

  const metaLines = [];
  if (requestId) metaLines.push(`- Mã yêu cầu: ${sanitizeOpsText(requestId, 48)}`);
  if (quoteCode) metaLines.push(`- Mã báo giá: ${sanitizeOpsText(quoteCode, 48)}`);
  if (ctvName || ctvCode) {
    const label = [sanitizeOpsText(ctvName, 120), ctvCode ? `(${sanitizeOpsText(ctvCode, 32)})` : ''].filter(Boolean).join(' ');
    metaLines.push(`- CTV/Đại lý: ${label}`);
  }
  if (ctvPhone) metaLines.push(`- SĐT liên hệ: ${sanitizeOpsText(ctvPhone, 32)}`);
  if (salesLabel) metaLines.push(`- Sales tiếp nhận: ${sanitizeOpsText(salesLabel, 120)}`);
  if (guestName) metaLines.push(`- Tên khách: ${sanitizeOpsText(guestName, 120)}`);

  if (metaLines.length === 0) return headerAndBody;
  return `${headerAndBody}\n\n---\n${metaLines.join('\n')}`;
}

/* ============================================================================
 * v6.11.12 (Thẻ 29 Đợt 2 — Wave 0 Frozen Shared Contracts):
 * - #1 Web Push QR Tingee: device caps, notification ID & zero-PII copy builder
 * - #3 Commit 2027 V3 & 1 Mã NCC: tab gids, stay year, contractFundId normalizer/validator
 * - #5 Quỹ & Đối soát AG/KK: tab metadata, opening balance label, write & protected columns
 * ============================================================================ */

export const PUSH_DEVICE_MAX_PER_UID = 6;
export const PUSH_NOTIFICATION_GROUP_PAYMENT = 'payment';

export function buildPushTingeeNotificationId(ptNo, ownerUid) {
  const cleanPt = cleanOpsDocId(String(ptNo || '').trim().toUpperCase(), 48) || 'PT_UNKNOWN';
  const cleanUid = cleanOpsDocId(String(ownerUid || '').trim(), 64) || 'UID_UNKNOWN';
  return `PUSH_TINGEE__${cleanPt}__${cleanUid}`;
}

/**
 * Compact Web Push copy for Tingee QR / PTC payment allocation.
 * Strictly zero customer PII (no guest name, no phone) and zero MB bank balance.
 */
export function buildTingeePushCopy({
  orderCode = '',
  amountReceived = 0,
  remainingReceivable = 0,
  paidFull
} = {}) {
  const cleanOrderCode = sanitizeOpsText(String(orderCode || '').trim().toUpperCase(), 32) || 'ĐƠN HÀNG';
  const receivedVnd = Math.max(0, Math.round(Number(amountReceived) || 0));
  const remainingVnd = Math.max(0, Math.round(Number(remainingReceivable) || 0));
  const isPaidFull = typeof paidFull === 'boolean'
    ? paidFull
    : (remainingVnd === 0 && receivedVnd > 0);
  const title = isPaidFull ? 'Đã thanh toán đủ' : 'Đã nhận tiền';
  const amountLine = `${cleanOrderCode}: +${formatVndOps(receivedVnd)}`;
  const remainingLine = `Còn phải thu: ${formatVndOps(remainingVnd)}`;
  const body = `${amountLine}\n${remainingLine}`;
  return {
    title,
    body,
    amountLine,
    remainingLine,
    lines: [amountLine, remainingLine],
    orderCode: cleanOrderCode,
    amountReceivedVnd: receivedVnd,
    remainingReceivableVnd: remainingVnd,
    paidFull: isPaidFull,
    group: PUSH_NOTIFICATION_GROUP_PAYMENT
  };
}

/* ============================================================================
 * v6.11.60 — Sales 5-Event Push Copy Helpers (chốt 17:34 — max 2 lines, 0 SĐT/NET/lợi nhuận)
 * ============================================================================ */

const PUSH_PHONE_SCRUB_RE = /(^|[^\dA-Za-z])(?:\+?84|0)\s*[\d.\-\s]{8,12}/g;
const PUSH_SENSITIVE_FINANCE_RE = /\b(?:gi[aá]\s*)?net\b(?:\s*[:=]?\s*[\d.,]+\s*(?:k|tr|tri[ệe]u|trieu|đ|d|vn[đd])?)?|l[ợoơ]i\s*nhu[ậaâ]n(?:\s*[:=]?\s*[\d.,]+\s*(?:k|tr|tri[ệe]u|trieu|đ|d|vn[đd])?)?|s[ốo]\s*d[ưuu](?:\s*t[àa]i\s*kho[ảa]n)?(?:\s*[:=]?\s*[\d.,]+\s*(?:k|tr|tri[ệe]u|trieu|đ|d|vn[đd])?)?/gi;
const PUSH_PHONE_LABEL_ORPHAN_RE = /\b(?:s[đd]t|hotline|zalo|li[êe]n\s*h[ệe]|lh)\s*[:=-]?\s*(?=$|[·|,;)\]])/gi;
const PUSH_EMAIL_TOKEN_RE = /[^\s@]+@[^\s@]+\.[^\s@]{2,}/;
const PUSH_GENERIC_ACTOR_NAMES = new Set([
  'ctv',
  'cong tac vien',
  'khach',
  'khach le',
  'khach hang',
  'direct',
  'customer',
  'guest',
  'user',
  'client',
  'member',
  'anonymous',
  'unknown',
  'khong ro',
  'chua ro',
  'khong ten',
  'anh/chi',
  'anh chi',
  'n/a',
  'na',
  'null',
  'undefined',
  '-',
  '--'
]);

function foldSalesPushVi(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeSalesPushFragment(raw, maxLen = 80) {
  const base = sanitizeOpsText(raw ?? '', Math.max(maxLen * 2, 160))
    .replace(/[\r\n]+/g, ' ');
  if (!base) return '';
  let s = base
    .replace(PUSH_PHONE_SCRUB_RE, '$1 ')
    .replace(PUSH_SENSITIVE_FINANCE_RE, ' ')
    .replace(PUSH_PHONE_LABEL_ORPHAN_RE, ' ')
    .replace(/\(\s*[-,:;·/]*\s*\)/g, ' ')
    .replace(/\[\s*[-,:;·/]*\s*\]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .replace(/^[\s·|,;:–—-]+|[\s·|,;:–—-]+$/g, '')
    .trim();
  if (!s) return '';
  if (s.length > maxLen) s = s.slice(0, maxLen).trim();
  return s;
}

function sanitizeSalesPushActorName(rawName, { stripCtvPrefix = false } = {}) {
  const raw = sanitizeOpsText(rawName ?? '', 120).replace(/[\r\n]+/g, ' ').trim();
  if (!raw || raw.includes('@') || PUSH_EMAIL_TOKEN_RE.test(raw)) return '';
  let s = sanitizeSalesPushFragment(raw, 60);
  if (!s) return '';
  if (stripCtvPrefix) {
    s = s.replace(/^ctv[\s:–—-]+/i, '').trim();
  }
  if (!s) return '';
  if (!/[a-zA-Z\u00C0-\u024F\u1E00-\u1EFF]/.test(s)) return '';
  if (PUSH_GENERIC_ACTOR_NAMES.has(foldSalesPushVi(s))) return '';
  return s.slice(0, 48).trim();
}

function formatSalesPushRoomCount(roomCount) {
  if (roomCount === null || roomCount === undefined || roomCount === '') return '';
  if (typeof roomCount === 'number') {
    const n = Math.floor(roomCount);
    return Number.isFinite(n) && n > 0 ? `${n} phòng` : '';
  }
  const clean = sanitizeSalesPushFragment(roomCount, 32);
  if (!clean) return '';
  if (/^\d+$/.test(clean)) {
    const n = Number(clean);
    return n > 0 ? `${n} phòng` : '';
  }
  return clean;
}

/**
 * Compact 2-line Push copy for Sales payment receipts (chốt 17:34):
 * - receiptSource = 'qr' -> "Đã thu tiền QR" / "<ORDER> · <AMOUNT>"
 * - receiptSource = 'bank_transfer' -> "Đã thu tiền chuyển khoản" / "<ORDER> · <AMOUNT> · Đã đối soát"
 * Strictly zero phone numbers, NET cost, or profit figures.
 */
export function buildSalesReceiptPushCopy({
  orderCode = '',
  amountReceived = 0,
  receiptSource = 'qr'
} = {}) {
  const sourceToken = foldSalesPushVi(receiptSource).replace(/[\s-]+/g, '_');
  const isBankTransfer = sourceToken === 'bank_transfer'
    || sourceToken === 'receipt_bank_transfer'
    || sourceToken === 'bank'
    || sourceToken === 'chuyen_khoan'
    || sourceToken === 'ck'
    || sourceToken === 'manual_reconcile'
    || sourceToken === 'reconciled';
  const cleanCode = sanitizeSalesPushFragment(String(orderCode || '').toUpperCase(), 32) || 'ĐƠN HÀNG';
  const receivedVnd = Math.max(0, Math.round(Number(amountReceived) || 0));
  const amountText = formatVndOps(receivedVnd);
  const title = isBankTransfer ? 'Đã thu tiền chuyển khoản' : 'Đã thu tiền QR';
  const body = isBankTransfer
    ? `${cleanCode} · ${amountText} · Đã đối soát`
    : `${cleanCode} · ${amountText}`;
  return {
    eventKind: isBankTransfer ? 'receipt_bank_transfer' : 'receipt_qr',
    receiptSource: isBankTransfer ? 'bank_transfer' : 'qr',
    title,
    body,
    lines: [title, body],
    orderCode: cleanCode,
    amountReceivedVnd: receivedVnd,
    group: PUSH_NOTIFICATION_GROUP_PAYMENT
  };
}

/**
 * Compact 2-line Push copy for Sales CTV/Customer events (chốt 17:34):
 * - eventKind: 'created' | 'confirmed' | 'replied' (also delegates 'receipt_qr' | 'receipt_bank_transfer')
 * Strictly max 2 lines (title = line 1, body = line 2), zero SĐT, NET, lợi nhuận.
 */
export function buildSalesCtvEventPushCopy({
  eventKind = 'created',
  actorName = '',
  guestName = '',
  sourceType = '',
  hotelName = '',
  dateRange = '',
  checkIn = '',
  checkOut = '',
  roomCount = '',
  orderCode = '',
  requestCode = '',
  amountReceived = 0,
  receiptSource = ''
} = {}) {
  const kindToken = foldSalesPushVi(eventKind).replace(/[\s-]+/g, '_');
  if (kindToken === 'receipt_qr' || kindToken === 'receipt_bank_transfer') {
    return buildSalesReceiptPushCopy({
      orderCode: orderCode || requestCode,
      amountReceived,
      receiptSource: receiptSource || (kindToken === 'receipt_bank_transfer' ? 'bank_transfer' : 'qr')
    });
  }

  const srcToken = foldSalesPushVi(sourceType).replace(/[\s-]+/g, '_');
  const isDirect = srcToken === 'direct' || srcToken === 'customer' || srcToken === 'khach_le' || srcToken === 'guest';
  const cleanHotel = sanitizeSalesPushFragment(hotelName, 72);
  const resolvedDateRange = dateRange
    ? sanitizeSalesPushFragment(dateRange, 40)
    : ((checkIn || checkOut) ? sanitizeSalesPushFragment(formatDateRangeLabel(checkIn, checkOut), 40) : '');
  const cleanRoomCount = formatSalesPushRoomCount(roomCount);
  const cleanOrderCode = sanitizeSalesPushFragment(String(orderCode || '').toUpperCase(), 32);
  const cleanRequestCode = sanitizeSalesPushFragment(String(requestCode || '').toUpperCase(), 32);
  const cleanOrderOrReq = cleanOrderCode || cleanRequestCode;

  let normalizedKind = 'created';
  let cleanActor = '';
  let title = '';
  let body = '';

  if (kindToken === 'confirmed' || kindToken === 'chot_don' || kindToken === 'customer_confirmed') {
    normalizedKind = 'confirmed';
    cleanActor = sanitizeSalesPushActorName(actorName || guestName);
    title = 'Khách đã chốt đơn';
    const primaryParts = [cleanActor, cleanHotel, resolvedDateRange].filter(Boolean);
    const fallbackParts = [cleanOrderOrReq, cleanHotel].filter(Boolean);
    const chosen = primaryParts.length ? primaryParts : fallbackParts;
    body = chosen.length ? chosen.join(' · ') : 'Bấm để xem chi tiết';
  } else if (kindToken === 'replied' || kindToken === 'reply' || kindToken === 'phan_hoi') {
    normalizedKind = 'replied';
    cleanActor = sanitizeSalesPushActorName(actorName);
    title = 'Có phản hồi mới';
    const parts = [cleanActor, cleanOrderOrReq, cleanHotel].filter(Boolean);
    body = parts.length ? parts.join(' · ') : 'Bấm để xem chi tiết';
  } else {
    normalizedKind = 'created';
    cleanActor = sanitizeSalesPushActorName(actorName, { stripCtvPrefix: !isDirect });
    if (cleanActor) {
      title = isDirect ? `Yêu cầu mới từ ${cleanActor}` : `Yêu cầu mới từ CTV ${cleanActor}`;
    } else {
      title = isDirect ? 'Yêu cầu mới – Khách lẻ gửi yêu cầu' : 'Yêu cầu mới – CTV gửi yêu cầu';
    }
    const parts = [cleanHotel, resolvedDateRange, cleanRoomCount].filter(Boolean);
    body = parts.length ? parts.join(' · ') : 'Bấm để xem chi tiết';
  }

  title = sanitizeSalesPushFragment(title, 96) || 'Thông báo mới';
  body = sanitizeSalesPushFragment(body, 140) || 'Bấm để xem chi tiết';

  return {
    eventKind: normalizedKind,
    title,
    body,
    lines: [title, body],
    actorName: cleanActor,
    sourceType: isDirect ? 'direct' : 'ctv',
    orderCode: cleanOrderCode,
    requestCode: cleanRequestCode
  };
}

export const COMMIT_2027_SHEET_TABS = Object.freeze({
  summary: 202701,
  monthly: 202702,
  milestones: 202706
});

export const COMMIT_2027_STAY_YEAR = 2027;

export const COMMIT_2027_V3 = Object.freeze({
  sheetId: COMMIT_2027_SHEET_ID,
  stayYear: COMMIT_2027_STAY_YEAR,
  tabs: COMMIT_2027_SHEET_TABS,
  readRange: 'A1:P250',
  accessLevel: 'READ_ONLY',
  sources: Object.freeze(['web', 'sheet'])
});

const COMMIT_2027_BARE_SUPPLIER_CODE_RE = /^(?:KS|XE|VE|MB|LT|KHAC)\d{2,8}$|^NCC[-_]?\d{2,8}$/;
const COMMIT_2027_INVALID_CONTRACT_IDS = new Set(['', '-', '--', 'NA', 'N-A', 'NONE', 'NULL', 'UNDEFINED']);

function foldCommit2027ContractFundIdRaw(raw) {
  return sanitizeOpsText(raw ?? '', 96)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toUpperCase()
    .replace(/[\s/\\]+/g, '-')
    .replace(/[^A-Z0-9_-]/g, '')
    .replace(/-{2,}/g, '-')
    .replace(/_{2,}/g, '_')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 64);
}

/**
 * Normalize stable Commit 2027 contract/fund ID from the rightmost Sheet column.
 * Strictly separated from canonical Web Supplier Codes (returns '' if blank or if it matches a Web supplier code).
 */
export function normalizeCommit2027ContractFundId(raw, { supplierCode = '' } = {}) {
  const folded = foldCommit2027ContractFundIdRaw(raw);
  if (!folded || COMMIT_2027_INVALID_CONTRACT_IDS.has(folded)) return '';
  if (isValidSupplierCodeV684(folded) || COMMIT_2027_BARE_SUPPLIER_CODE_RE.test(folded)) return '';
  const cleanSup = cleanOpsDocId(String(supplierCode || '').trim().toUpperCase(), 40);
  if (cleanSup && folded === cleanSup) return '';
  return folded;
}

export function validateCommit2027ContractFundId(raw, { supplierCode = '' } = {}) {
  const rawTrim = sanitizeOpsText(raw ?? '', 96);
  if (!rawTrim || rawTrim === '-' || rawTrim === '—' || rawTrim === '–' || /^n\/?a$/i.test(rawTrim)) {
    return {
      ok: false,
      contractFundId: '',
      code: 'MISSING_CONTRACT_ID',
      warning: 'Thiếu ID hợp đồng/quỹ ở cột cuối Sheet Commit 2027.'
    };
  }
  const candidate = foldCommit2027ContractFundIdRaw(rawTrim);
  const cleanSup = cleanOpsDocId(String(supplierCode || '').trim().toUpperCase(), 40);
  if (
    isValidSupplierCodeV684(candidate)
    || COMMIT_2027_BARE_SUPPLIER_CODE_RE.test(candidate)
    || (cleanSup && candidate === cleanSup)
  ) {
    return {
      ok: false,
      contractFundId: '',
      code: 'CONTRACT_ID_CONFLICTS_SUPPLIER_CODE',
      warning: 'ID hợp đồng/quỹ phải tách biệt hoàn toàn Mã NCC Web.'
    };
  }
  if (!candidate || COMMIT_2027_INVALID_CONTRACT_IDS.has(candidate)) {
    return {
      ok: false,
      contractFundId: '',
      code: 'MISSING_CONTRACT_ID',
      warning: 'ID hợp đồng/quỹ không hợp lệ.'
    };
  }
  return {
    ok: true,
    contractFundId: candidate,
    code: 'OK',
    warning: ''
  };
}

export const AGKK_SHEET_TABS = Object.freeze({
  AG: Object.freeze({
    gid: 2026122303,
    name: 'ĐỐI SOÁT AG',
    legalName: 'CÔNG TY TNHH THẾ GIỚI VÉ RẺ'
  }),
  KK: Object.freeze({
    gid: 2026122304,
    name: 'ĐỐI SOÁT KK',
    legalName: 'CÔNG TY TNHH KKDAY VIỆT NAM'
  })
});

export const AG_KK_SHEET_GIDS = Object.freeze({
  AG: AGKK_SHEET_TABS.AG.gid,
  KK: AGKK_SHEET_TABS.KK.gid
});

export const AGKK_OPENING_BALANCE_LABEL = 'Số dư đầu kỳ';
export const AGKK_SYSTEM_WRITE_RANGES = Object.freeze(['H', 'I', 'J', 'L', 'M']);
export const AGKK_PROTECTED_COLS = Object.freeze(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'K']);
export const AGKK_MIN_DATA_ROW = 7;
export const AGKK_BANK_UNVERIFIED_MARKER = 'CHƯA XÁC MINH';

/* ==================== v6.11.18 (Thẻ 30 Phần 1 — T30-M04 & T30-M06 Contracts) ==================== */

export const PILOT_SUPPLIER_CODE_RE = /^KS9\d{3}$/i;

export function isPilotSupplierRecord(supplier = {}) {
  if (!supplier || typeof supplier !== 'object') return false;
  if (supplier.isPilot === true || supplier.pilotOnly === true || supplier.isTest === true || supplier.isTestRecord === true) return true;
  const codes = [
    supplier.supplierCode,
    supplier.shortSupplierCode,
    supplier.id
  ].map((c) => String(c || '').trim().toUpperCase()).filter(Boolean);
  if (codes.some((c) => PILOT_SUPPLIER_CODE_RE.test(c) || /^(?:PILOT|TEST)[-_]?\d*/i.test(c))) return true;
  const nameFold = String(supplier.name || supplier.supplierName || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  if (nameFold.includes('pilot') && /^ks9\d{3}/i.test(codes[0] || '')) return true;
  const srcStr = String(supplier.source || '').trim().toLowerCase();
  const hasRealCatalogSync = srcStr === 'pilot_catalog_sync'
    && Boolean(String(supplier.facilityId || supplier.catalogHotelId || '').trim());
  if (hasRealCatalogSync) return false;
  const envStr = String(supplier.dataEnv || '').trim().toLowerCase();
  if (envStr === 'pilot' && supplier.allowInLiveDirectory !== true) return true;
  return false;
}

export const SUPPLIER_PREFIX_RULES_T30 = Object.freeze({
  hotel: Object.freeze({ prefix: 'KS', minDigits: 4, label: 'Khách sạn / Resort / Villa', example: 'KS0001' }),
  ticket: Object.freeze({ prefix: 'VE', minDigits: 3, label: 'Vé tham quan', example: 'VE001' }),
  ticket_series: Object.freeze({ prefix: 'VE', minDigits: 3, label: 'Series vé', example: 'VE001' }),
  flight: Object.freeze({ prefix: 'VMB', minDigits: 2, label: 'Vé máy bay', example: 'VMB01' }),
  car: Object.freeze({ prefix: 'XE', minDigits: 2, label: 'Hãng xe', example: 'XE01' }),
  restaurant: Object.freeze({ prefix: 'NH', minDigits: 2, label: 'Nhà hàng', example: 'NH01' }),
  landtour: Object.freeze({ prefix: 'TOUR', minDigits: 3, label: 'Tour / Landtour', example: 'TOUR001' }),
  tour: Object.freeze({ prefix: 'TOUR', minDigits: 3, label: 'Tour / Landtour', example: 'TOUR001' }),
  cruise: Object.freeze({ prefix: 'DT', minDigits: 2, label: 'Du thuyền', example: 'DT01' }),
  payment_partner: Object.freeze({ prefix: 'TT', minDigits: 2, label: 'Đối tác thanh toán', example: 'TT01' })
});

export function resolveSupplierPrefixRuleT30(serviceType = '') {
  const key = String(serviceType || '').trim().toLowerCase();
  return SUPPLIER_PREFIX_RULES_T30[key] || null;
}

export function formatSupplierCodeT30(serviceTypeOrPrefix = 'hotel', seq = 1) {
  const n = Math.max(1, Math.floor(Number(seq) || 1));
  const byType = resolveSupplierPrefixRuleT30(serviceTypeOrPrefix);
  if (byType) {
    return `${byType.prefix}${String(n).padStart(byType.minDigits, '0')}`;
  }
  const up = String(serviceTypeOrPrefix || '').trim().toUpperCase();
  const byPrefix = Object.values(SUPPLIER_PREFIX_RULES_T30).find((r) => r.prefix === up);
  if (byPrefix) {
    return `${byPrefix.prefix}${String(n).padStart(byPrefix.minDigits, '0')}`;
  }
  return `NCC-${String(n).padStart(6, '0')}`;
}

export const NGUON_HANG_11BLOCKS_SYNC_SPEC_T30 = Object.freeze({
  version: '2026-12-27T23:44+07:00',
  blocks: Object.freeze([
    Object.freeze({
      key: 'email_ncc',
      fileLabel: 'NGUỒN HÀNG',
      spreadsheetId: '1q7UoFMxJuRDv9nFxftRk5lcj0p7djBlpHCjVtWTTK20',
      tabName: 'EMAIL NHÀ CUNG CẤP',
      gid: '2026122007',
      headerRow: 3,
      dataStartRow: 4,
      codeCol: 'A',
      idCol: 'I',
      ttksCol: 'H',
      emailToCol: 'E',
      emailCcCol: 'F',
      emailStatusCol: 'G',
      referenceEmailCol: 'J',
      direction: 'bidirectional_safe',
      protectedCols: Object.freeze(['B', 'C', 'D', 'E', 'F', 'G', 'H', 'J', 'K', 'L'])
    }),
    Object.freeze({
      key: 'ks_toan_quoc',
      fileLabel: 'NGUỒN HÀNG',
      spreadsheetId: '1q7UoFMxJuRDv9nFxftRk5lcj0p7djBlpHCjVtWTTK20',
      tabName: 'KS TOÀN QUỐC',
      gid: '1901000001',
      headerRow: 5,
      dataStartRow: 6,
      codeCol: 'S',
      ttksCol: 'R',
      productLinkCol: 'P',
      legacyTourkitCol: 'M',
      internalCodeCol: 'Q',
      direction: 'web_to_sheet_code_only',
      protectedCols: Object.freeze(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R'])
    }),
    Object.freeze({
      key: 'commit_voucher_top_account',
      fileLabel: 'NGUỒN HÀNG',
      spreadsheetId: '1q7UoFMxJuRDv9nFxftRk5lcj0p7djBlpHCjVtWTTK20',
      tabName: 'COMMIT - VOUCHER - TOP ACCOUNT',
      gid: '1901000002',
      headerRow: 5,
      dataStartRow: 6,
      codeCol: 'V',
      internalCodeCol: 'U',
      legacyTourkitCol: 'J',
      productLinkCol: 'G',
      direction: 'web_to_sheet_code_only',
      protectedCols: Object.freeze(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U'])
    }),
    Object.freeze({
      key: 'khach_san_khac',
      fileLabel: 'NGUỒN HÀNG',
      spreadsheetId: '1q7UoFMxJuRDv9nFxftRk5lcj0p7djBlpHCjVtWTTK20',
      tabName: 'KHÁCH SẠN KHÁC',
      gid: '1677000002',
      headerRow: 5,
      dataStartRow: 6,
      codeCol: 'C',
      internalCodeCol: 'B',
      direction: 'web_to_sheet_code_only',
      protectedCols: Object.freeze(['A', 'B', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S'])
    }),
    Object.freeze({
      key: 'ncc_dich_vu',
      fileLabel: 'NGUỒN HÀNG',
      spreadsheetId: '1q7UoFMxJuRDv9nFxftRk5lcj0p7djBlpHCjVtWTTK20',
      tabName: 'NCC DỊCH VỤ',
      gid: '2026122731',
      headerRow: 3,
      dataStartRow: 4,
      codeCol: 'A',
      idCol: 'I',
      direction: 'web_to_sheet_code_id',
      protectedCols: Object.freeze(['B', 'C', 'D', 'E', 'F', 'G', 'H'])
    }),
    Object.freeze({
      key: 'ncc_chua_co_gia',
      fileLabel: 'NGUỒN HÀNG',
      spreadsheetId: '1q7UoFMxJuRDv9nFxftRk5lcj0p7djBlpHCjVtWTTK20',
      tabName: 'NCC CHƯA CÓ GIÁ',
      gid: '2026122206',
      headerRow: 4,
      dataStartRow: 5,
      codeCol: 'A',
      idCol: 'K',
      direction: 'web_to_sheet_unpriced',
      protectedCols: Object.freeze(['G', 'J'])
    }),
    Object.freeze({
      key: 'commit_2027_tong_hop',
      fileLabel: 'THEO DÕI COMMIT 2027',
      spreadsheetId: '10lXnOzDVFjl7C1ixXWYgkcK3vvDWp4Yd8izudN1olXQ',
      tabName: 'Tổng hợp',
      gid: '202701',
      headerRow: 4,
      dataStartRow: 5,
      codeCol: 'C',
      direction: 'read_only'
    }),
    Object.freeze({
      key: 'commit_2027_theo_thang',
      fileLabel: 'THEO DÕI COMMIT 2027',
      spreadsheetId: '10lXnOzDVFjl7C1ixXWYgkcK3vvDWp4Yd8izudN1olXQ',
      tabName: 'Theo tháng',
      gid: '202702',
      headerRow: 4,
      dataStartRow: 5,
      codeCol: 'Q',
      direction: 'read_only'
    }),
    Object.freeze({
      key: 'commit_2027_opening',
      fileLabel: 'THEO DÕI COMMIT 2027',
      spreadsheetId: '10lXnOzDVFjl7C1ixXWYgkcK3vvDWp4Yd8izudN1olXQ',
      tabName: '_WEB_OPENING_2027',
      gid: '2027010100',
      headerRow: 1,
      dataStartRow: 2,
      codeCol: 'H',
      contractIdCol: 'I',
      direction: 'snapshot_only'
    }),
    Object.freeze({
      key: 'quy_om_01_allotment',
      fileLabel: 'QUỸ ÔM',
      spreadsheetId: '11_6FUnjX3ovhRORyzfJ3FSYXh35FUxY6D0MLLjVl3CA',
      tabName: '01 ALLOTMENT',
      gid: '26727001',
      headerRow: 3,
      dataStartRow: 4,
      codeCol: 'D',
      tabGidCol: 'E',
      direction: 'read_only'
    }),
    Object.freeze({
      key: 'so_du_can_tru_2027',
      fileLabel: 'SỐ DƯ CẤN TRỪ NCC 2027',
      spreadsheetId: '16EhguxB7H6duNHSt9_50t_wZXAKShW4Y7T5LCSupEtI',
      tabName: 'Số dư đầu kỳ',
      gid: '128990870',
      headerRow: 5,
      dataStartRow: 6,
      codeCol: 'A',
      direction: 'read_only'
    })
  ])
});

const STRICT_SUPPLIER_EMAIL_RE_T30 = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const SUPPLIER_EMAIL_BLOCKED_STATUS_RE = /(?:can ra|cho xac minh|chua xac minh|chua co|chi xin gia|xin gia|tu choi|khong dung)/;

const SUPPLIER_TIMES_INTERNAL_GMAIL_RE = /^(?:agm|dieuhanh|founder|ketoan|sales\d*|admin|ops|info|book)\.timestravel@gmail\.com$/i;

const SUPPLIER_FINANCE_LOCAL_PART_RE = /^(?:ke\.?toan|ketoan|kt|accounting|accountant|accounts?|finance|fin|tai\.?chinh|taichinh|billing|invoice|ar|ap|cong\.?no|congno|payment|payments|treasury|cashier|chief\.?accountant|thu\.?ngan)(?:[._+-].*)?$/i;

export const DISALLOWED_SUPPLIER_BOOKING_DOMAINS = Object.freeze([
  'phuongngotravel.com',
  'mytour.vn',
  'ivivu.com',
  'chudu24.com',
  'bestprice.vn',
  'gotadi.com',
  'tripi.vn',
  'vntrip.vn',
  'vietravel.com',
  'saigontourist.net',
  'vietnambooking.com',
  'agoda.com',
  'booking.com',
  'expedia.com',
  'klook.com',
  'trip.com',
  'traveloka.com'
]);

function foldSupplierEmailVi(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function splitRawSupplierEmailTokens(raw) {
  if (Array.isArray(raw)) {
    return raw.flatMap((v) => String(v ?? '').split(/[;,\r\n]+/));
  }
  return String(raw ?? '').split(/[;,\r\n]+/);
}

/**
 * Single source of truth (M35.05): returns true ONLY when status is
 * 'Đã xác minh', 'Verified', or 'Chốt theo Sales'.
 * Hard-blocks any status containing blocked keywords (cần rà, chờ/chưa xác minh, chưa có, chỉ xin giá, từ chối, không dùng).
 */
export function isAutoFillEligibleSupplierEmailStatus(rawStatus) {
  const folded = foldSupplierEmailVi(rawStatus);
  if (!folded) return false;
  if (SUPPLIER_EMAIL_BLOCKED_STATUS_RE.test(folded)) return false;
  return folded === 'da xac minh' || folded === 'verified' || folded === 'chot theo sales';
}

/**
 * Canonicalize supplier email status while STRICTLY preserving 'Chốt theo Sales'.
 */
export function canonicalizeSupplierEmailStatus(rawStatus, validTo) {
  const trimmed = String(rawStatus ?? '').trim();
  const folded = foldSupplierEmailVi(trimmed);
  const hasValidTo = typeof validTo === 'string' ? Boolean(validTo.trim()) : Boolean(validTo);

  if (!hasValidTo) {
    if (folded.includes('can ra')) return 'Cần rà email';
    return 'Chưa có email';
  }
  if (folded === 'da xac minh' || folded === 'verified') return 'Đã xác minh';
  if (folded === 'chot theo sales') return 'Chốt theo Sales';
  if (folded.includes('can ra')) return 'Cần rà email';
  if (folded.includes('chua co')) return 'Chưa có email';
  if (folded.includes('chi xin gia') || folded.includes('xin gia')) return 'Chỉ xin giá';
  return trimmed || 'Chờ xác minh';
}

/**
 * Returns true (blocked) if email is malformed, internal Times Travel,
 * finance/accounting mailbox, or wrong-source OTA/travel agency domain.
 */
export function isDisallowedSupplierBookingEmail(email) {
  const clean = String(email ?? '').trim().toLowerCase();
  if (!clean || !STRICT_SUPPLIER_EMAIL_RE_T30.test(clean)) return true;
  const atIdx = clean.lastIndexOf('@');
  const localPart = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  if (!localPart || !domain || domain.includes('..') || domain.startsWith('.') || domain.endsWith('.')) {
    return true;
  }
  // Times Travel internal addresses
  if (domain === 'timestravel.vn' || domain.endsWith('.timestravel.vn')) return true;
  if (SUPPLIER_TIMES_INTERNAL_GMAIL_RE.test(clean)) return true;
  // Finance / accounting mailboxes
  if (SUPPLIER_FINANCE_LOCAL_PART_RE.test(localPart)) return true;
  // Disallowed OTA / agency domains (exact or subdomain)
  if (DISALLOWED_SUPPLIER_BOOKING_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`))) {
    return true;
  }
  return false;
}

/**
 * Sanitize raw supplier TO & CC fields:
 * - Picks the first valid, non-disallowed TO email (lowercase)
 * - Splits CC by ; , \r \n, drops invalid/disallowed/duplicate/TO-matching addresses
 * - Returns { to, ccList, ccText, droppedTo, droppedCc }
 */
export function sanitizeSupplierBookingToAndCc(rawTo, rawCc) {
  const toTokens = splitRawSupplierEmailTokens(rawTo);
  let to = '';
  const droppedTo = [];
  const droppedToSeen = new Set();

  for (const token of toTokens) {
    const clean = String(token || '').trim().toLowerCase();
    if (!clean) continue;
    if (isDisallowedSupplierBookingEmail(clean)) {
      if (!droppedToSeen.has(clean)) {
        droppedToSeen.add(clean);
        droppedTo.push(clean);
      }
      continue;
    }
    if (!to) {
      to = clean;
    } else if (clean !== to && !droppedToSeen.has(clean)) {
      droppedToSeen.add(clean);
      droppedTo.push(clean);
    }
  }

  const ccTokens = splitRawSupplierEmailTokens(rawCc);
  const ccSeen = new Set();
  const ccList = [];
  const droppedCc = [];
  const droppedCcSeen = new Set();

  for (const token of ccTokens) {
    const clean = String(token || '').trim().toLowerCase();
    if (!clean) continue;
    if (isDisallowedSupplierBookingEmail(clean)) {
      if (!droppedCcSeen.has(clean)) {
        droppedCcSeen.add(clean);
        droppedCc.push(clean);
      }
      continue;
    }
    if (to && clean === to) continue;
    if (ccSeen.has(clean)) continue;
    ccSeen.add(clean);
    ccList.push(clean);
  }

  return {
    to,
    ccList,
    ccText: ccList.join('; '),
    droppedTo,
    droppedCc
  };
}

export function normalizeSupplierCcSemicolonT30(rawCc, primaryTo = '') {
  const toNorm = String(primaryTo || '').trim().toLowerCase();
  const parts = splitRawSupplierEmailTokens(rawCc);
  const seen = new Set();
  const valid = [];
  for (const part of parts) {
    const clean = String(part || '').trim().toLowerCase();
    if (!clean || isDisallowedSupplierBookingEmail(clean)) continue;
    if (toNorm && clean === toNorm) continue;
    if (seen.has(clean)) continue;
    seen.add(clean);
    valid.push(clean);
  }
  return valid.join('; ');
}

export function classifySupplierEmailGroupT30(supplier = {}) {
  const sup = supplier && typeof supplier === 'object' ? supplier : {};
  const sanitized = sanitizeSupplierBookingToAndCc(
    sup.bookingEmail || '',
    sup.bookingCcEmails ?? sup.bookingCcText ?? ''
  );
  if (!sanitized.to) return 'missing_to';
  const rawStatus = String(sup.emailVerifiedStatus || sup.emailStatus || '').trim();
  const statusFold = foldSupplierEmailVi(rawStatus);
  if (SUPPLIER_EMAIL_BLOCKED_STATUS_RE.test(statusFold)) return 'needs_review';
  const isVerified = isAutoFillEligibleSupplierEmailStatus(rawStatus)
    || (sup.emailVerified === true && !SUPPLIER_EMAIL_BLOCKED_STATUS_RE.test(statusFold));
  return isVerified ? 'verified' : 'needs_review';
}

/* ============================================================================
 * Thẻ 31 (v6.11.34) — Wave 0 Shared Core Contracts (M01..M12)
 * ============================================================================ */

export const PHAN_QUYEN_76_COLUMNS = PHAN_QUYEN_75_COLUMNS;

export function resolveEffectivePhanQuyen76Permissions(row = {}) {
  const res = resolveEffectivePhanQuyen75Permissions(row);
  return {
    ...res,
    schemaVersion: 'phan_quyen_76col_a_bx'
  };
}

// 1. 100% Vietnamese Order Status Labels (M09 / M01)
export const ORDER_STATUS_VI_LABELS = Object.freeze({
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

export function formatOrderStatusVi(status) {
  const raw = String(status ?? '').trim();
  if (!raw) return ORDER_STATUS_VI_LABELS.draft_unsent;
  const key = raw.toLowerCase().replace(/[\s-]+/g, '_');
  if (Object.prototype.hasOwnProperty.call(ORDER_STATUS_VI_LABELS, key)) {
    return ORDER_STATUS_VI_LABELS[key];
  }
  return sanitizeOpsText(raw, 60);
}

// 2. Canonical 7 CRM Customer Sources (T31 M08, labels standardized in T35 M35.15/M35.17 — strips 'outside_web' from CRM)
export const CRM_CUSTOMER_SOURCES_T31 = Object.freeze([
  Object.freeze({ key: 'all', label: 'Tất cả' }),
  Object.freeze({ key: 'company', label: 'Nguồn công ty' }),
  Object.freeze({ key: 'personal', label: 'Nguồn cá nhân' }),
  Object.freeze({ key: 'online_web', label: 'Nguồn online (từ Web)' }),
  Object.freeze({ key: 'tiktok', label: 'Nguồn TikTok' }),
  Object.freeze({ key: 'fanpage', label: 'Nguồn Fanpage' }),
  Object.freeze({ key: 'zalo_oa', label: 'Nguồn Zalo OA' })
]);

// Canonical 6 Customer Sources (NO 'all') for Order Create/Edit & Customer Create modals (T35 M35.15/M35.17)
export const CRM_CUSTOMER_SOURCES_6_T35 = Object.freeze([
  Object.freeze({ key: 'company', label: 'Nguồn công ty' }),
  Object.freeze({ key: 'personal', label: 'Nguồn cá nhân' }),
  Object.freeze({ key: 'online_web', label: 'Nguồn online (từ Web)' }),
  Object.freeze({ key: 'tiktok', label: 'Nguồn TikTok' }),
  Object.freeze({ key: 'fanpage', label: 'Nguồn Fanpage' }),
  Object.freeze({ key: 'zalo_oa', label: 'Nguồn Zalo OA' })
]);

export const VALID_ORDER_CUSTOMER_SOURCE_KEYS = Object.freeze(
  CRM_CUSTOMER_SOURCES_6_T35.map((s) => s.key)
);

export const CRM_CUSTOMER_SOURCE_LABELS = Object.freeze({
  all: 'Tất cả',
  company: 'Nguồn công ty',
  personal: 'Nguồn cá nhân',
  online_web: 'Nguồn online (từ Web)',
  tiktok: 'Nguồn TikTok',
  fanpage: 'Nguồn Fanpage',
  zalo_oa: 'Nguồn Zalo OA'
});

function foldCrmSourceToken(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function getCrmCustomerSourceKey(raw, defaultKey = 'personal') {
  const f = foldCrmSourceToken(raw);
  if (!f) return defaultKey;
  if (f === 'all' || f === 'tat ca') return 'all';
  if (f === 'company' || f === 'cong ty' || f === 'nguon cong ty' || f === 'cty' || f === 'hotline') {
    return 'company';
  }
  if (
    f === 'online web'
    || f === 'online'
    || f === 'web'
    || f === 'ctv web'
    || f === 'website'
    || f === 'nguon online'
    || f === 'nguon online tu web'
    || f === 'tu web'
  ) {
    return 'online_web';
  }
  if (f === 'tiktok' || f === 'tik tok' || f === 'nguon tiktok' || f === 'nguon tik tok') {
    return 'tiktok';
  }
  if (f === 'fanpage' || f === 'fan page' || f === 'facebook' || f === 'fb' || f === 'nguon fanpage') {
    return 'fanpage';
  }
  if (f === 'zalo oa' || f === 'zalooa' || f === 'oa' || f === 'nguon zalo oa') {
    return 'zalo_oa';
  }
  if (
    f === 'personal'
    || f === 'ca nhan'
    || f === 'nguon ca nhan'
    || f === 'outside web'
    || f === 'ngoai web'
    || f === 'zalo'
    || f === 'sales'
    || f === 'direct'
  ) {
    return 'personal';
  }
  return defaultKey;
}

export function normalizeCrmCustomerSource(raw, { returnKey = false, defaultKey = 'personal' } = {}) {
  const key = getCrmCustomerSourceKey(raw, defaultKey);
  if (returnKey) return key;
  return CRM_CUSTOMER_SOURCE_LABELS[key] || CRM_CUSTOMER_SOURCE_LABELS.personal;
}

/**
 * M35.15 / M35.17: Strict Order Customer Source key resolver.
 * NEVER auto-assigns 'personal' to empty/null/undefined/legacy 'outside_web'/'all' values!
 * Returns one of the 6 canonical keys or ''.
 */
export function getStrictOrderCustomerSourceKey(raw) {
  const f = foldCrmSourceToken(raw);
  if (!f || f === 'all' || f === 'tat ca' || f === 'outside web' || f === 'ngoai web') return '';
  const key = getCrmCustomerSourceKey(raw, '');
  if (!key || key === 'all') return '';
  return VALID_ORDER_CUSTOMER_SOURCE_KEYS.includes(key) ? key : '';
}

/**
 * M35.15 / M35.17: Preserves '' for legacy orders without customerSource.
 * Pass { returnKey: true } to get canonical key (or ''), default returns Vietnamese label (or '').
 */
export function normalizeOrderCustomerSourcePreserveEmpty(raw, { returnKey = false } = {}) {
  const key = getStrictOrderCustomerSourceKey(raw);
  if (returnKey) return key;
  return key ? (CRM_CUSTOMER_SOURCE_LABELS[key] || '') : '';
}

// 3. M01 & M09 Single Source of Truth: Complete NET + CRM Order Contribution + Aggregator
function isSingleItemMissingNet(it) {
  if (!it || typeof it !== 'object') return false;
  const st = String(it.itemStatus || it.status || '').trim().toLowerCase();
  if (st === 'cancelled' || st === 'deleted' || it.isDeleted === true) return false;
  if (Number(it.netMissingCount || 0) > 0) return true;
  if (String(it.netStatus || '').trim().toLowerCase() === 'missing') return true;
  const roomLines = Array.isArray(it.roomLines) ? it.roomLines : [];
  const surcharges = Array.isArray(it.surcharges) ? it.surcharges : [];
  if (roomLines.length > 0 || surcharges.length > 0) {
    for (const rl of roomLines) {
      if (!rl || typeof rl !== 'object') continue;
      const ns = String(rl.netStatus || '').trim().toLowerCase();
      if (ns === 'missing') return true;
      if (rl.unitNet === null || rl.unitNet === undefined || rl.unitNet === '') return true;
      if (!Number.isFinite(Number(rl.unitNet))) return true;
    }
    for (const sc of surcharges) {
      if (!sc || typeof sc !== 'object') continue;
      const ns = String(sc.netStatus || '').trim().toLowerCase();
      if (ns === 'missing') return true;
      if (sc.unitNet === null || sc.unitNet === undefined || sc.unitNet === '') return true;
      if (!Number.isFinite(Number(sc.unitNet))) return true;
    }
    return false;
  }
  const rawNet = it.netAmount !== undefined ? it.netAmount : it.unitNet;
  if (rawNet === null || rawNet === undefined || rawNet === '') return true;
  return !Number.isFinite(Number(rawNet));
}

export function computeOrderHasCompleteNet(order = {}, items = null) {
  if (!order || typeof order !== 'object') return false;
  const itemList = Array.isArray(items) && items.length > 0
    ? items
    : (Array.isArray(order.items) && order.items.length > 0 ? order.items : null);
  if (itemList) {
    const activeItems = itemList.filter((it) => {
      if (!it || typeof it !== 'object') return false;
      const st = String(it.itemStatus || it.status || '').trim().toLowerCase();
      return st !== 'cancelled' && st !== 'deleted' && it.isDeleted !== true;
    });
    if (activeItems.length === 0) {
      return itemList.length > 0;
    }
    for (const it of activeItems) {
      if (isSingleItemMissingNet(it)) return false;
    }
    return true;
  }
  if (order.hasCompleteNet === false) return false;
  if (Number(order.netMissingCount || 0) > 0) return false;
  if (order.orderProfit === null || order.orderProfit === undefined) return false;
  if (order.totalNet === null || order.totalNet === undefined) return false;
  return Number.isFinite(Number(order.orderProfit)) && Number.isFinite(Number(order.totalNet));
}

export function computeCrmOrderContribution(order = {}, items = null) {
  const o = order && typeof order === 'object' ? order : {};
  const orderCode = String(o.orderCode || o.id || '').trim().toUpperCase();
  const rawSt = String(o.status || '').trim().toLowerCase();
  const statusVi = formatOrderStatusVi(rawSt);

  const zeroResult = (excludedReason = '') => ({
    orderCode,
    status: rawSt,
    statusVi,
    counted: false,
    excludedReason,
    ordersCount: 0,
    totalRevenueVnd: 0,
    effectiveReceivableVnd: 0,
    actualReceivedVnd: 0,
    customerRefundPaidVnd: 0,
    netCollectedVnd: 0,
    remainingDebtVnd: 0,
    pendingRefundVnd: 0,
    cancelFeeVnd: 0,
    hasCompleteNet: true,
    pendingNetCount: 0,
    orderProfitVnd: 0,
    completeNetProfitVnd: 0,
    netBalanceVnd: 0
  });

  if (o.isDeleted === true || rawSt === 'deleted') {
    return zeroResult('deleted');
  }
  if (rawSt === 'draft_unsent' || rawSt === 'draft') {
    return zeroResult('draft_unsent');
  }

  const actualReceivedVnd = Math.max(0, Math.round(Number(o.actualReceived) || 0));
  const customerRefundPaidVnd = Math.max(0, Math.round(Number(o.customerRefundPaid) || 0));
  const netCollectedVnd = Math.max(0, actualReceivedVnd - customerRefundPaidVnd);

  if (rawSt === 'cancelled' || rawSt === 'canceled') {
    const cancelFeeVnd = Math.max(
      0,
      Math.round(Number(o.cancelFeeCustomerVnd ?? o.customerCancelFeeVnd ?? o.cancelFeeVnd ?? 0) || 0)
    );
    if (cancelFeeVnd === 0 && actualReceivedVnd === 0 && customerRefundPaidVnd === 0) {
      return zeroResult('cancelled_no_penalty');
    }
    const effectiveReceivableVnd = cancelFeeVnd;
    const remainingDebtVnd = Math.max(0, effectiveReceivableVnd - netCollectedVnd);
    const pendingRefundVnd = Math.max(0, netCollectedVnd - effectiveReceivableVnd);
    const counted = cancelFeeVnd > 0;
    const supplierCancelFeeVnd = Math.max(0, Math.round(Number(o.supplierCancelFeeVnd ?? o.totalNet ?? 0) || 0));
    const hasCompleteNet = counted ? computeOrderHasCompleteNet(o, items) : true;
    const orderProfitVnd = counted
      ? (hasCompleteNet
        ? (o.orderProfit !== null && o.orderProfit !== undefined && Number.isFinite(Number(o.orderProfit))
          ? Math.round(Number(o.orderProfit))
          : (cancelFeeVnd - supplierCancelFeeVnd))
        : null)
      : 0;
    const completeNetProfitVnd = counted && hasCompleteNet && orderProfitVnd !== null ? orderProfitVnd : 0;
    const pendingNetCount = counted && !hasCompleteNet ? 1 : 0;
    return {
      orderCode,
      status: rawSt,
      statusVi,
      counted,
      excludedReason: counted ? '' : 'cancelled_pending_refund_only',
      ordersCount: counted ? 1 : 0,
      totalRevenueVnd: cancelFeeVnd,
      effectiveReceivableVnd,
      actualReceivedVnd,
      customerRefundPaidVnd,
      netCollectedVnd,
      remainingDebtVnd,
      pendingRefundVnd,
      cancelFeeVnd,
      hasCompleteNet,
      pendingNetCount,
      orderProfitVnd,
      completeNetProfitVnd,
      netBalanceVnd: remainingDebtVnd - pendingRefundVnd
    };
  }

  const totalReceivableVnd = Math.max(0, Math.round(Number(o.totalReceivable) || 0));
  const remainingDebtVnd = Math.max(0, totalReceivableVnd - netCollectedVnd);
  const pendingRefundVnd = Math.max(0, netCollectedVnd - totalReceivableVnd);
  const hasCompleteNet = computeOrderHasCompleteNet(o, items);
  const pendingNetCount = hasCompleteNet ? 0 : 1;
  const orderProfitVnd = hasCompleteNet
    ? (o.orderProfit !== null && o.orderProfit !== undefined && Number.isFinite(Number(o.orderProfit))
      ? Math.round(Number(o.orderProfit))
      : (totalReceivableVnd - Math.max(0, Math.round(Number(o.totalNet) || 0))))
    : null;
  const completeNetProfitVnd = hasCompleteNet && orderProfitVnd !== null ? orderProfitVnd : 0;

  return {
    orderCode,
    status: rawSt || OPS_ITEM_STATUSES.CONFIRMED,
    statusVi,
    counted: true,
    excludedReason: '',
    ordersCount: 1,
    totalRevenueVnd: totalReceivableVnd,
    effectiveReceivableVnd: totalReceivableVnd,
    actualReceivedVnd,
    customerRefundPaidVnd,
    netCollectedVnd,
    remainingDebtVnd,
    pendingRefundVnd,
    cancelFeeVnd: 0,
    hasCompleteNet,
    pendingNetCount,
    orderProfitVnd,
    completeNetProfitVnd,
    netBalanceVnd: remainingDebtVnd - pendingRefundVnd
  };
}

export function aggregateCrmOrdersMetrics(orders = []) {
  let ordersCount = 0;
  let totalRevenueVnd = 0;
  let actualReceivedVnd = 0;
  let customerRefundPaidVnd = 0;
  let netCollectedVnd = 0;
  let remainingDebtVnd = 0;
  let pendingRefundVnd = 0;
  let completeNetProfitVnd = 0;
  let completeNetOrdersCount = 0;
  let pendingNetCount = 0;
  let excludedDraftCount = 0;
  let excludedCancelledNoPenaltyCount = 0;
  let lastOrderAt = '';
  let lastOrderCode = '';
  const contributions = [];

  for (const o of (Array.isArray(orders) ? orders : [])) {
    if (!o || typeof o !== 'object') continue;
    const c = computeCrmOrderContribution(o);
    contributions.push(c);
    if (c.excludedReason === 'draft_unsent') excludedDraftCount += 1;
    if (c.excludedReason === 'cancelled_no_penalty') excludedCancelledNoPenaltyCount += 1;
    ordersCount += c.ordersCount;
    totalRevenueVnd += c.totalRevenueVnd;
    actualReceivedVnd += c.actualReceivedVnd;
    customerRefundPaidVnd += c.customerRefundPaidVnd;
    netCollectedVnd += c.netCollectedVnd;
    remainingDebtVnd += c.remainingDebtVnd;
    pendingRefundVnd += c.pendingRefundVnd;
    completeNetProfitVnd += c.completeNetProfitVnd;
    if (c.counted && c.hasCompleteNet) completeNetOrdersCount += 1;
    pendingNetCount += c.pendingNetCount;
    if (c.counted) {
      const ts = String(o.bookedAt || o.createdAt || o.updatedAt || '');
      if (ts && (!lastOrderAt || ts > lastOrderAt)) {
        lastOrderAt = ts;
        lastOrderCode = c.orderCode;
      }
    }
  }

  const allPendingNet = ordersCount > 0 && completeNetOrdersCount === 0 && pendingNetCount > 0;
  let displayProfitLabel = formatVndOps(completeNetProfitVnd);
  if (allPendingNet) {
    displayProfitLabel = `Chờ NET (${pendingNetCount} đơn)`;
  } else if (pendingNetCount > 0) {
    displayProfitLabel = `${formatVndOps(completeNetProfitVnd)} (+ ${pendingNetCount} đơn Chờ NET)`;
  }

  return {
    ordersCount,
    validOrdersCount: ordersCount,
    totalRevenueVnd,
    actualReceivedVnd,
    customerRefundPaidVnd,
    netCollectedVnd,
    remainingDebtVnd,
    pendingRefundVnd,
    netBalanceVnd: remainingDebtVnd - pendingRefundVnd,
    totalProfitVnd: completeNetProfitVnd,
    completeNetProfitVnd,
    completeNetOrdersCount,
    pendingNetCount,
    pendingNetOrdersCount: pendingNetCount,
    allPendingNet,
    displayProfitLabel,
    excludedDraftCount,
    excludedCancelledNoPenaltyCount,
    lastOrderAt,
    lastOrderCode,
    contributions
  };
}

export const computeCrmOrderFinancialMetrics = computeCrmOrderContribution;
export const aggregateCrmCustomerStats = aggregateCrmOrdersMetrics;

// 4. M12 5-Column Excel Debt Ledger Helper (official bookingDate, crmCashEvents, 0đ drift)
function resolveIsoDateForLedger(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const ms = Date.parse(s);
  if (Number.isFinite(ms)) return getVnDateParts(ms).isoDate;
  const parsed = parseIsoDateParts(s);
  return parsed ? parsed.iso : '';
}

function resolvePeriodBoundsForLedger({ year, month, periodKey = '', fromDate = '', toDate = '' } = {}) {
  const cleanFrom = resolveIsoDateForLedger(fromDate);
  const cleanTo = resolveIsoDateForLedger(toDate);
  if (cleanFrom && cleanTo) {
    return {
      periodKey: cleanFrom.slice(0, 7) === cleanTo.slice(0, 7) ? cleanFrom.slice(0, 7) : `${cleanFrom}..${cleanTo}`,
      periodStart: cleanFrom,
      periodEnd: cleanTo
    };
  }
  const pkMatch = /^(\d{4})-(\d{2})$/.exec(String(periodKey || '').trim());
  const y = Number(pkMatch ? pkMatch[1] : year) || getVnDateParts().yyyy;
  const mRaw = pkMatch ? Number(pkMatch[2]) : (month === undefined || month === null || month === '' || String(month).toLowerCase() === 'all' ? 0 : Number(month));
  if (mRaw >= 1 && mRaw <= 12) {
    const mm = String(mRaw).padStart(2, '0');
    const lastDay = new Date(Date.UTC(y, mRaw, 0)).getUTCDate();
    return {
      periodKey: `${y}-${mm}`,
      periodStart: `${y}-${mm}-01`,
      periodEnd: `${y}-${mm}-${String(lastDay).padStart(2, '0')}`
    };
  }
  return {
    periodKey: String(y),
    periodStart: `${y}-01-01`,
    periodEnd: `${y}-12-31`
  };
}

export function computeCrm5ColDebtLedgerRow(orders = [], opts = {}) {
  const { periodKey, periodStart, periodEnd } = resolvePeriodBoundsForLedger(opts);
  let openingBalanceVnd = 0;
  let incurredVnd = 0;
  let receivedReconciledVnd = 0;
  let refundPaidVnd = 0;
  let cancelReductionVnd = 0;
  let hasUnreconciledData = false;
  const unreconciledOrderCodes = [];

  for (const o of (Array.isArray(orders) ? orders : [])) {
    if (!o || typeof o !== 'object') continue;
    const rawSt = String(o.status || '').trim().toLowerCase();
    if (o.isDeleted === true || rawSt === 'deleted' || rawSt === 'draft_unsent' || rawSt === 'draft') {
      continue;
    }
    const orderCode = String(o.orderCode || o.id || '').trim().toUpperCase();
    const orderDate = resolveIsoDateForLedger(o.bookedDate || o.bookingDate || o.bookedAt || o.createdAt || '');
    if (!orderDate) continue;

    const actualReceived = Math.max(0, Math.round(Number(o.actualReceived) || 0));
    const customerRefundPaid = Math.max(0, Math.round(Number(o.customerRefundPaid) || 0));
    const isCancelled = rawSt === 'cancelled' || rawSt === 'canceled';
    const cancelFee = isCancelled
      ? Math.max(0, Math.round(Number(o.cancelFeeCustomerVnd ?? o.customerCancelFeeVnd ?? o.cancelFeeVnd ?? 0) || 0))
      : 0;
    const currentReceivable = isCancelled
      ? cancelFee
      : Math.max(0, Math.round(Number(o.totalReceivable) || 0));
    const cashEvents = Array.isArray(o.crmCashEvents) ? o.crmCashEvents : [];

    // Exclude cancelled orders with 0 penalty and 0 cash movement altogether
    if (isCancelled && cancelFee === 0 && actualReceived === 0 && customerRefundPaid === 0 && cashEvents.length === 0) {
      continue;
    }

    const originalReceivable = o.originalReceivableVnd !== undefined && o.originalReceivableVnd !== null
      ? Math.max(0, Math.round(Number(o.originalReceivableVnd) || 0))
      : Math.max(currentReceivable, Math.round(Number(o.totalReceivable) || 0));
    const cancelReduction = Math.max(0, originalReceivable - currentReceivable);
    const cancelAdjustedDate = cancelReduction > 0
      ? (resolveIsoDateForLedger(o.cancelAdjustedDate || o.cancelledAt || o.updatedAt || '') || orderDate)
      : '';

    // 1. Booking incurred (by official bookingDate/createdAt, NEVER check-in date)
    if (orderDate < periodStart) {
      openingBalanceVnd += originalReceivable;
    } else if (orderDate >= periodStart && orderDate <= periodEnd) {
      incurredVnd += originalReceivable;
    }

    // 2. Cancellation / downward receivable adjustment
    if (cancelReduction > 0 && cancelAdjustedDate) {
      if (cancelAdjustedDate < periodStart) {
        openingBalanceVnd -= cancelReduction;
      } else if (cancelAdjustedDate >= periodStart && cancelAdjustedDate <= periodEnd) {
        cancelReductionVnd += cancelReduction;
      }
    }

    // 3. Reconciled customer receipts & actual customer refunds
    let sumReceiptsAll = 0;
    let sumRefundsAll = 0;
    for (const ev of cashEvents) {
      if (!ev || typeof ev !== 'object') continue;
      const evType = String(ev.type || '').trim().toUpperCase();
      const evDate = resolveIsoDateForLedger(ev.date || '');
      const amt = Math.max(0, Math.round(Number(ev.amountVnd ?? ev.amount) || 0));
      if (!evDate || amt <= 0) continue;
      if (evType === 'RECEIPT') {
        sumReceiptsAll += amt;
        if (evDate < periodStart) {
          openingBalanceVnd -= amt;
        } else if (evDate >= periodStart && evDate <= periodEnd) {
          receivedReconciledVnd += amt;
        }
      } else if (evType === 'REFUND') {
        sumRefundsAll += amt;
        if (evDate < periodStart) {
          openingBalanceVnd += amt;
        } else if (evDate >= periodStart && evDate <= periodEnd) {
          refundPaidVnd += amt;
        }
      }
    }

    if ((actualReceived > 0 && sumReceiptsAll !== actualReceived) || (customerRefundPaid > 0 && sumRefundsAll !== customerRefundPaid)) {
      hasUnreconciledData = true;
      if (orderCode && !unreconciledOrderCodes.includes(orderCode)) {
        unreconciledOrderCodes.push(orderCode);
      }
    }
  }

  const adjustmentRefundVnd = refundPaidVnd - cancelReductionVnd;
  const endingBalanceVnd = openingBalanceVnd + incurredVnd - receivedReconciledVnd + refundPaidVnd - cancelReductionVnd;

  return {
    periodKey,
    periodStart,
    periodEnd,
    openingBalanceVnd,
    incurredVnd,
    receivedReconciledVnd,
    refundPaidVnd,
    cancelReductionVnd,
    adjustmentRefundVnd,
    endingBalanceVnd,
    endingStatusLabel: endingBalanceVnd < 0 ? 'Chờ hoàn' : (endingBalanceVnd > 0 ? 'Còn phải thu' : 'Đã tất toán'),
    pendingRefundAtEndVnd: endingBalanceVnd < 0 ? Math.abs(endingBalanceVnd) : 0,
    receivableAtEndVnd: endingBalanceVnd > 0 ? endingBalanceVnd : 0,
    hasUnreconciledData,
    unreconciledOrderCodes,
    reconciliationWarning: hasUnreconciledData ? 'Kỳ số liệu chưa đối soát đầy đủ' : ''
  };
}

export const buildCrm5ColDebtLedger = computeCrm5ColDebtLedgerRow;

// 5. M04.1 Short Codes (GIA / HT / BS) & Reply Template Sanitizer
export const CTV_REQUEST_SHORT_PREFIXES = Object.freeze({
  GIA: 'GIA',
  HT: 'HT',
  BS: 'BS'
});

export function resolveCtvRequestShortPrefix(typeOrRec) {
  const isObj = typeOrRec && typeof typeOrRec === 'object';
  const rawTokens = isObj
    ? [typeOrRec.typeId, typeOrRec.requestType, typeOrRec.type, typeOrRec.category, typeOrRec.requestCategory, typeOrRec.requestKind, typeOrRec.topic]
    : [typeOrRec];
  const joined = rawTokens
    .map((x) => String(x || '').trim().toLowerCase().replace(/[\s-]+/g, '_'))
    .filter(Boolean);

  for (const tok of joined) {
    if (
      tok === 'add_price'
      || tok === 'add_hotel_price'
      || tok === 'add_hotel'
      || tok === 'missing_hotel'
      || tok === 'them_gia_ks'
      || tok === 'catalog_request'
      || tok === 'bo_sung_bang_gia'
      || tok === 'bs'
    ) {
      return CTV_REQUEST_SHORT_PREFIXES.BS;
    }
  }
  for (const tok of joined) {
    if (
      tok === 'better_price'
      || tok === 'price_inquiry'
      || tok === 'booking'
      || tok === 'booking_request'
      || tok === 'booking_inquiry'
      || tok === 'quote_booking'
      || tok === 'room_inquiry'
      || tok === 'check_room'
      || tok === 'confirm_booking'
      || tok === 'hoi_gia'
      || tok === 'hoi_phong'
      || tok === 'gia'
    ) {
      return CTV_REQUEST_SHORT_PREFIXES.GIA;
    }
  }
  for (const tok of joined) {
    if (
      tok === 'urgent_support'
      || tok === 'urgent'
      || tok === 'support'
      || tok === 'feedback'
      || tok === 'feedback_support'
      || tok === 'feedback_web'
      || tok === 'web_feedback'
      || tok === 'report_bug'
      || tok === 'bug_report'
      || tok === 'bao_loi'
      || tok === 'other_support'
      || tok === 'support_feedback'
      || tok === 'support_intake'
      || tok === 'check_policy'
      || tok === 'gop_y'
      || tok === 'ho_tro'
      || tok === 'thong_tin_gap'
      || tok === 'ht'
    ) {
      return CTV_REQUEST_SHORT_PREFIXES.HT;
    }
  }
  if (isObj && String(typeOrRec.sourceCollection || '') === 'portal_support_requests') {
    return CTV_REQUEST_SHORT_PREFIXES.HT;
  }
  return CTV_REQUEST_SHORT_PREFIXES.GIA;
}

export function formatCtvRequestShortCode(prefix, seq) {
  const rawPfx = String(prefix || '').trim().toUpperCase();
  const pfx = (rawPfx === 'GIA' || rawPfx === 'HT' || rawPfx === 'BS')
    ? rawPfx
    : resolveCtvRequestShortPrefix(prefix);
  const n = Math.max(1, Math.floor(Number(seq) || 1));
  return `${pfx}${String(n).padStart(4, '0')}`;
}

export const DEFAULT_CTV_REPLY_TEMPLATES = Object.freeze({
  available: 'Chào anh/chị, {hotelName} hiện CÒN PHÒNG {roomName} giai đoạn {dates} ({guests}). Anh/chị xác nhận giúp em để em giữ phòng và tạo booking nhé ạ.',
  sold_out: 'Chào anh/chị, rất tiếc {hotelName} hiện HẾT PHÒNG {roomName} giai đoạn {dates}. Em xin phép đề xuất hạng phòng hoặc khách sạn tương đương để anh/chị tham khảo ạ.',
  changed: 'Chào anh/chị, yêu cầu {hotelName} ({roomName}, {dates}) có điều chỉnh về giá/tình trạng phòng. Anh/chị xem lại giúp em để xác nhận trước khi chốt đơn nhé ạ.'
});

export function sanitizeCtvReplyTemplate(template, vars = {}) {
  const src = String(template ?? '');
  const v = vars && typeof vars === 'object' ? vars : {};

  const aliasLookup = {
    hotelname: v.hotelName ?? v.hotel ?? v.khachSan ?? v.khach_san,
    hotel: v.hotelName ?? v.hotel ?? v.khachSan ?? v.khach_san,
    khach_san: v.hotelName ?? v.hotel ?? v.khachSan ?? v.khach_san,
    roomname: v.roomName ?? v.room ?? v.hangPhong ?? v.hang_phong,
    room: v.roomName ?? v.room ?? v.hangPhong ?? v.hang_phong,
    hang_phong: v.roomName ?? v.room ?? v.hangPhong ?? v.hang_phong,
    guests: v.guests ?? v.pax ?? v.soKhach ?? v.so_khach,
    pax: v.guests ?? v.pax ?? v.soKhach ?? v.so_khach,
    so_khach: v.guests ?? v.pax ?? v.soKhach ?? v.so_khach,
    dates: v.dates ?? v.dateRange ?? v.ngayO ?? v.ngay_o,
    ngay_o: v.dates ?? v.dateRange ?? v.ngayO ?? v.ngay_o,
    price: v.price ?? v.gia,
    gia: v.price ?? v.gia,
    note: v.note ?? v.ghiChu ?? v.ghi_chu,
    ghi_chu: v.note ?? v.ghiChu ?? v.ghi_chu,
    ctvname: v.ctvName ?? v.tenCtv ?? v.ten_ctv,
    ten_ctv: v.ctvName ?? v.tenCtv ?? v.ten_ctv
  };

  let out = src.replace(/\{([a-zA-Z0-9_.-]+)\}/g, (match, key) => {
    const direct = Object.prototype.hasOwnProperty.call(v, key) ? v[key] : undefined;
    const lowered = String(key || '').toLowerCase();
    const resolved = direct !== undefined ? direct : aliasLookup[lowered];
    if (resolved === undefined || resolved === null || String(resolved).trim() === '') {
      return match;
    }
    return String(resolved).trim();
  });

  // Deduplicate Vietnamese room/hotel phrase collisions (e.g. "hạng hạng phòng" -> "hạng phòng")
  out = out
    .replace(/\bhạng\s+hạng\s+phòng\b/gi, (m) => (m[0] === 'H' ? 'Hạng phòng' : 'hạng phòng'))
    .replace(/\b(hạng\s+phòng)\s+\1\b/gi, '$1')
    .replace(/\bphòng\s+phòng\b/gi, (m) => (m[0] === 'P' ? 'Phòng' : 'phòng'))
    .replace(/\bkhách\s+sạn\s+khách\s+sạn\b/gi, (m) => (m[0] === 'K' ? 'Khách sạn' : 'khách sạn'))
    .replace(/[ \t]{2,}/g, ' ')
    .trim();

  const unresolvedTokens = [];
  const tokenRe = /\{([a-zA-Z0-9_.-]+)\}/g;
  let m;
  while ((m = tokenRe.exec(out)) !== null) {
    if (!unresolvedTokens.includes(m[0])) {
      unresolvedTokens.push(m[0]);
    }
  }

  return {
    ok: unresolvedTokens.length === 0,
    text: out,
    unresolvedTokens,
    error: unresolvedTokens.length > 0 ? 'UNRESOLVED_TEMPLATE_PLACEHOLDERS' : ''
  };
}

// 6. Accounting Note Normalizer & M04.3 [4.4] CTV Request Assignee Routing (0 auto-route IT/Product)
export function normalizeAccountingNote(raw, maxLen = 1500) {
  return sanitizeOpsText(raw ?? '', maxLen);
}

export function resolveCtvRequestAssignee(ctvAssignedSales = null, { founderEmail = FOUNDER_SUPER_ADMIN_EMAIL } = {}) {
  const assignedEmail = typeof ctvAssignedSales === 'string'
    ? ctvAssignedSales.trim().toLowerCase()
    : String(
      ctvAssignedSales?.assignedSalesEmail
      || ctvAssignedSales?.supportSalesEmail
      || ctvAssignedSales?.salesEmail
      || ctvAssignedSales?.email
      || ''
    ).trim().toLowerCase();
  const assignedName = typeof ctvAssignedSales === 'object' && ctvAssignedSales
    ? sanitizeOpsText(ctvAssignedSales.assignedSalesName || ctvAssignedSales.salesName || ctvAssignedSales.name || '', 80)
    : '';
  const assignedSalesStaffId = typeof ctvAssignedSales === 'object' && ctvAssignedSales
    ? normalizeCanonicalStaffId(
      ctvAssignedSales.assignedSalesStaffId
      || ctvAssignedSales.referredBySalesStaffId
      || ctvAssignedSales.salesStaffId
      || ctvAssignedSales.staffId
      || ''
    )
    : '';
  const cleanFounder = String(founderEmail || FOUNDER_SUPER_ADMIN_EMAIL).trim().toLowerCase();

  if (assignedEmail || assignedSalesStaffId) {
    const resolvedEmail = assignedEmail || '';
    const recipientKey = resolvedEmail || assignedSalesStaffId;
    return {
      assignedOwnerEmail: resolvedEmail,
      assignedSalesEmail: resolvedEmail,
      assignedSalesName: assignedName || resolvedEmail || assignedSalesStaffId,
      assignedSalesStaffId,
      ownerTeam: 'sales',
      targetRole: 'sales',
      recipientKey,
      ownerLabel: 'Người hỗ trợ CTV',
      routedToFounder: false
    };
  }
  return {
    assignedOwnerEmail: cleanFounder,
    assignedSalesEmail: cleanFounder,
    assignedSalesName: 'Founder',
    assignedSalesStaffId: '',
    ownerTeam: 'founder',
    targetRole: 'founder',
    recipientKey: cleanFounder,
    ownerLabel: 'Founder (Quản trị viên)',
    routedToFounder: true
  };
}

// 7. Frozen Inline Order Detail Editor Contract for M01 & M04.2 (Wave 1 Parallel Workers)
export const OPS_INLINE_EDITOR_CONTRACT = Object.freeze({
  version: 't31.v1',
  modulePath: './OpsOrderDetailInlineEditor.js',
  exportName: 'mountOpsOrderDetailInlineEditor',
  modes: Object.freeze(['edit_existing', 'create_from_ctv_request']),
  disabledActionsBeforeSave: Object.freeze(['email_supplier', 'email_customer', 'qr', 'vat']),
  requiredProps: Object.freeze(['mode', 'order', 'actor', 'client', 'onSaved', 'onCancel']),
  optionalProps: Object.freeze(['ctvRequest', 'isMobile', 'onToast', 'onActionNavigate']),
  returnMethods: Object.freeze(['destroy', 'getDirtyState', 'setOrder']),
  conflictErrorCodes: Object.freeze(['ORDER_LOCKED', 'VAT_LOCKED_PROCESSING', 'VAT_STALE_VERSION'])
});

/* ============================================================================
 * v6.11.46 (Thẻ 32 — Prompt 1/3 Wave 0 Contracts: M05, M07, M08)
 *   - 78-col PHÂN QUYỀN alias (PHAN_QUYEN_78_COLUMNS)
 *   - Disbursement Proposals (DNC0001 / PC0001, statuses, kinds, copy helper)
 *   - Exact 4-tab coordinate map for ĐỐI SOÁT 2027 (RECONCILE_2027_4TAB_COLS)
 *   - Explicit test-data flag predicate (isRecordTestData)
 * ============================================================================ */

export const PHAN_QUYEN_78_COLUMNS = PHAN_QUYEN_75_COLUMNS;

export const DISBURSEMENT_PROPOSAL_STATUSES = Object.freeze({
  DRAFT: 'draft',
  PENDING_APPROVAL: 'pending_approval',
  RETURNED: 'returned',
  APPROVED_PENDING_TRANSFER: 'approved_pending_transfer',
  PARTIAL_PAID: 'partial_paid',
  PAID: 'paid',
  CANCELLED: 'cancelled'
});

export const DISBURSEMENT_PROPOSAL_STATUS_VALUES = Object.freeze(
  Object.values(DISBURSEMENT_PROPOSAL_STATUSES)
);

export const DISBURSEMENT_PROPOSAL_STATUS_LABELS = Object.freeze({
  draft: 'Nháp',
  pending_approval: 'Chờ duyệt',
  returned: 'Bị trả lại',
  approved_pending_transfer: 'Chờ chuyển',
  partial_paid: 'Chi một phần',
  paid: 'Đã chi',
  cancelled: 'Đã hủy'
});

export const DISBURSEMENT_KINDS = Object.freeze({
  ORDER: 'order',
  OUTSIDE_ORDER: 'outside_order'
});

export const DISBURSEMENT_PROPOSAL_PREFIX = 'DNC';
export const DISBURSEMENT_PC_PREFIX = 'PC';

export const DISBURSEMENT_CODE_COUNTER_SPECS = Object.freeze({
  DNC: Object.freeze({
    prefix: 'DNC',
    defaultStart: 1,
    padWidth: 4,
    resetYearly: false
  }),
  PC: Object.freeze({
    prefix: 'PC',
    defaultStart: 1,
    padWidth: 4,
    resetYearly: false
  })
});

export function formatDisbursementProposalCode(seq) {
  const n = Math.max(1, Math.floor(Number(seq) || 1));
  return `${DISBURSEMENT_PROPOSAL_PREFIX}${String(n).padStart(4, '0')}`;
}

export function formatCanonicalPaymentVoucherCode(seq, prefix = DISBURSEMENT_PC_PREFIX) {
  const cleanPfx = String(prefix || DISBURSEMENT_PC_PREFIX)
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8) || DISBURSEMENT_PC_PREFIX;
  const n = Math.max(1, Math.floor(Number(seq) || 1));
  return `${cleanPfx}${String(n).padStart(4, '0')}`;
}

export function formatDisbursementTransferCopyText(pcVoucherNo, orderCode = '') {
  const pc = String(pcVoucherNo || '').trim().toUpperCase();
  const ord = String(orderCode || '').trim().toUpperCase();
  if (!pc) return '';
  return ord ? `${pc} ${ord}` : pc;
}

const RECONCILE_2027_TAB_COMPANY_BANK = Object.freeze({
  fundAccountGroup: 'COMPANY_BANK',
  sheetTab: 'TK công ty',
  gid: 1503,
  layout: 'STANDARD',
  txDateCol: 'C',
  debitCol: 'E',
  creditCol: 'F',
  partnerCol: 'H',
  contentCol: 'I',
  txCodeCol: 'J',
  confirmedOrderCol: 'L',
  suggestedOrderCol: 'M',
  categoryCol: 'N',
  noteCol: 'O',
  voucherCodeCol: 'U',
  voucherStatusCol: 'V',
  rowIdCol: 'AC',
  booking2026Col: 'AN',
  booking2026AmountCol: 'AO',
  protectedBankCols: Object.freeze([])
});

const RECONCILE_2027_TAB_PL_ACCOUNT = Object.freeze({
  fundAccountGroup: 'PL_ACCOUNT',
  sheetTab: 'TK PL',
  gid: 1504,
  layout: 'PL',
  txDateCol: 'D',
  txCodeCol: 'F',
  debitCol: 'I',
  creditCol: 'J',
  contentCol: 'K',
  partnerCol: 'O',
  confirmedOrderCol: 'W',
  suggestedOrderCol: 'X',
  categoryCol: 'Y',
  noteCol: 'Z',
  voucherCodeCol: 'AC',
  voucherStatusCol: 'AD',
  booking2026Col: 'AN',
  booking2026AmountCol: 'AO',
  protectedBankCols: Object.freeze(['U', 'V', 'W', 'X'])
});

const RECONCILE_2027_TAB_NTS_ACCOUNT = Object.freeze({
  fundAccountGroup: 'NTS_ACCOUNT',
  sheetTab: 'TK NTS',
  gid: 2026122301,
  layout: 'STANDARD',
  txDateCol: 'C',
  debitCol: 'E',
  creditCol: 'F',
  partnerCol: 'H',
  contentCol: 'I',
  txCodeCol: 'J',
  confirmedOrderCol: 'L',
  suggestedOrderCol: 'M',
  categoryCol: 'N',
  noteCol: 'O',
  voucherCodeCol: 'U',
  voucherStatusCol: 'V',
  rowIdCol: 'AC',
  booking2026Col: 'AN',
  booking2026AmountCol: 'AO',
  protectedBankCols: Object.freeze([])
});

const RECONCILE_2027_TAB_OTHER_SOURCE = Object.freeze({
  fundAccountGroup: 'OTHER_SOURCE',
  sheetTab: 'Nguồn khác',
  gid: 2026122302,
  layout: 'STANDARD',
  txDateCol: 'C',
  debitCol: 'E',
  creditCol: 'F',
  partnerCol: 'H',
  contentCol: 'I',
  txCodeCol: 'J',
  confirmedOrderCol: 'L',
  suggestedOrderCol: 'M',
  categoryCol: 'N',
  noteCol: 'O',
  voucherCodeCol: 'U',
  voucherStatusCol: 'V',
  rowIdCol: 'AC',
  booking2026Col: 'AN',
  booking2026AmountCol: 'AO',
  protectedBankCols: Object.freeze([])
});

export const RECONCILE_2027_4TAB_COLS = Object.freeze({
  COMPANY_BANK: RECONCILE_2027_TAB_COMPANY_BANK,
  PL_ACCOUNT: RECONCILE_2027_TAB_PL_ACCOUNT,
  NTS_ACCOUNT: RECONCILE_2027_TAB_NTS_ACCOUNT,
  OTHER_SOURCE: RECONCILE_2027_TAB_OTHER_SOURCE
});

export const RECONCILE_2027_4TAB_COLS_BY_NAME = Object.freeze({
  'TK công ty': RECONCILE_2027_TAB_COMPANY_BANK,
  'TK PL': RECONCILE_2027_TAB_PL_ACCOUNT,
  'TK NTS': RECONCILE_2027_TAB_NTS_ACCOUNT,
  'Nguồn khác': RECONCILE_2027_TAB_OTHER_SOURCE
});

export const RECONCILE_2027_4TAB_COLS_BY_GID = Object.freeze({
  1503: RECONCILE_2027_TAB_COMPANY_BANK,
  1504: RECONCILE_2027_TAB_PL_ACCOUNT,
  2026122301: RECONCILE_2027_TAB_NTS_ACCOUNT,
  2026122302: RECONCILE_2027_TAB_OTHER_SOURCE
});

export function resolveReconcile2027TabCols(tabOrGroupOrGid) {
  if (tabOrGroupOrGid === null || tabOrGroupOrGid === undefined) return null;
  if (typeof tabOrGroupOrGid === 'number' && RECONCILE_2027_4TAB_COLS_BY_GID[tabOrGroupOrGid]) {
    return RECONCILE_2027_4TAB_COLS_BY_GID[tabOrGroupOrGid];
  }
  const raw = String(tabOrGroupOrGid).trim();
  if (!raw) return null;
  if (/^\d+$/.test(raw) && RECONCILE_2027_4TAB_COLS_BY_GID[Number(raw)]) {
    return RECONCILE_2027_4TAB_COLS_BY_GID[Number(raw)];
  }
  if (RECONCILE_2027_4TAB_COLS_BY_NAME[raw]) {
    return RECONCILE_2027_4TAB_COLS_BY_NAME[raw];
  }
  const folded = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toUpperCase()
    .replace(/[\s/-]+/g, '_')
    .replace(/[^A-Z0-9_]/g, '');
  if (RECONCILE_2027_4TAB_COLS[folded]) return RECONCILE_2027_4TAB_COLS[folded];
  if (folded === 'TK_CONG_TY' || folded === 'CONG_TY' || folded === 'COMPANY_ACCOUNT' || folded === 'COMPANY') {
    return RECONCILE_2027_TAB_COMPANY_BANK;
  }
  if (folded === 'TK_PL' || folded === 'PL') return RECONCILE_2027_TAB_PL_ACCOUNT;
  if (folded === 'TK_NTS' || folded === 'NTS') return RECONCILE_2027_TAB_NTS_ACCOUNT;
  if (folded === 'NGUON_KHAC' || folded === 'OTHER') return RECONCILE_2027_TAB_OTHER_SOURCE;
  return null;
}

export function isProtectedReconcile2027BankCol(tabOrGroupOrGid, colLetter) {
  const spec = resolveReconcile2027TabCols(tabOrGroupOrGid);
  const col = String(colLetter || '').trim().toUpperCase().replace(/[^A-Z]/g, '');
  if (!spec || !col) return false;
  return Array.isArray(spec.protectedBankCols) && spec.protectedBankCols.includes(col);
}

/**
 * Explicit test-data flag predicate (Thẻ 32 M05):
 * ONLY matches explicitly flagged test/acceptance records (NEVER infers by date < 2027-01-01!).
 */
export function isRecordTestData(rec) {
  return Boolean(rec && typeof rec === 'object' && (rec.isTestData === true || rec.isAcceptanceTest === true));
}

/* ============================================================================
 * v6.11.77 (Thẻ 36 — Wave 0 Shared Contracts: M10, M18, M19, M23)
 *   - validateMandatoryCustomerSource (strict 6-source guard, rejects blank/empty)
 *   - canActorSaveKpiTargets (Founder + NV005 Lan Anh KTTH; commission policy remains Founder-only)
 *   - supplierCodeHistory & codeConflictAlert additive Zero-Wipe helpers
 * ============================================================================ */

/**
 * M18: Strictly validates `customerSource` against the 6 allowed canonical sources:
 *   company, personal, online_web, tiktok, fanpage, zalo_oa.
 * Rejects empty/blank with CUSTOMER_SOURCE_REQUIRED and unrecognized/legacy `'all'`/`'outside_web'`
 * with INVALID_CUSTOMER_SOURCE.
 */
export function validateMandatoryCustomerSource(source) {
  const raw = String(source ?? '').trim();
  if (!raw) {
    return {
      ok: false,
      key: '',
      label: '',
      status: 400,
      error: 'CUSTOMER_SOURCE_REQUIRED',
      errorCode: 'CUSTOMER_SOURCE_REQUIRED',
      message: 'Vui lòng chọn Nguồn khách (bắt buộc chọn 1 trong 6 nguồn chuẩn).'
    };
  }
  const key = getStrictOrderCustomerSourceKey(raw);
  if (!key || !VALID_ORDER_CUSTOMER_SOURCE_KEYS.includes(key)) {
    return {
      ok: false,
      key: '',
      label: '',
      status: 400,
      error: 'INVALID_CUSTOMER_SOURCE',
      errorCode: 'INVALID_CUSTOMER_SOURCE',
      message: 'Nguồn khách không hợp lệ. Vui lòng chọn 1 trong 6 nguồn chuẩn.'
    };
  }
  return {
    ok: true,
    key,
    label: CRM_CUSTOMER_SOURCE_LABELS[key] || '',
    status: 200,
    error: '',
    errorCode: '',
    message: ''
  };
}

/**
 * M10 (Chốt A): Allows BOTH Founder AND NV005 (Lan Anh / General Accountant KTTH)
 * to edit, copy, and save monthly KPI targets while keeping commission policy config Founder-only.
 */
export function canActorSaveKpiTargets(actor, opts = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.active === false || actor.departed === true) return false;
  if (canActorActAsFounder(actor)) return true;
  if (isLanAnhGeneralAccountant(actor, opts)) return true;

  // Also allow explicit active General Accountant (accountant_general) when not in read-only persona preview
  const isBlockedPersona = Boolean(
    (actor.pilotPersonaActive && !(actor.isPilotInteractiveTest === true && actor.isPersonaReadOnly === false && (actor.pilotPersonaActive === 'accountant' || actor.pilotPersonaActive === 'accountant_general')))
    || actor.isPersonaPreview === true
    || actor.isPersonaReadOnly === true
  );
  if (isBlockedPersona) return false;
  if (actor.isTaxAccountant === true || actor.isPaymentAccountant === true || actor.isCeo === true || actor.isCtv === true) {
    return false;
  }
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  if (perms.revokeGeneralAccountant === true || perms.ops_vat_only === true || perms.col_BK === true || perms.ops_payment_only === true || perms.col_BL === true) {
    return false;
  }
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const subrole = String(actor.accountingSubrole || '').trim().toLowerCase();
  const staffId = String(actor.staffId || actor.staffCode || '').trim().toUpperCase();
  if (staffId === TAX_ACCOUNTANT_STAFF_ID || staffId === PAYMENT_ACCOUNTANT_STAFF_ID) return false;
  if (['sales', 'manager', 'branch_manager', 'team_lead', 'product', 'operator', 'tour_operator', 'ceo', 'it', 'tech', 'ctv', 'accountant_tax', 'accountant_payment'].includes(role)) {
    return false;
  }
  return Boolean(
    staffId === LAN_ANH_STAFF_ID
    || actor.isGeneralAccountant === true
    || role === 'accountant_general'
    || subrole === 'accountant_general'
  );
}

/**
 * M10 (Chốt A): Commission policy / formula configuration remains strictly Founder-only.
 */
export function canActorEditCommissionPolicies(actor) {
  return canActorActAsFounder(actor);
}

/**
 * M19 (Additive Zero-Wipe): Normalize a single supplier CODE history entry while preserving
 * exact text casing, hyphens/slashes, and leading zeros (e.g. '001234', 'Party 1234567', 'AB-00123').
 */
export function normalizeSupplierCodeHistoryEntry(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const code = sanitizeOpsText(src.code ?? src.supplierCodeRef ?? '', 64);
  const previousCode = sanitizeOpsText(src.previousCode ?? '', 64);
  const source = sanitizeOpsText(src.source || 'manual', 32).toLowerCase() || 'manual';
  const sourceLabel = sanitizeOpsText(
    src.sourceLabel || (source === 'ai_email' ? 'AI đọc email NCC' : (source === 'ocr_relay' ? 'AI OCR tệp đính kèm' : 'Nhập tay')),
    80
  );
  return {
    code,
    previousCode,
    source,
    sourceLabel,
    confidence: sanitizeOpsText(src.confidence || '', 24),
    emailMessageId: sanitizeOpsText(src.emailMessageId || '', 120),
    emailThreadId: sanitizeOpsText(src.emailThreadId || '', 120),
    evidenceSnippet: sanitizeOpsText(src.evidenceSnippet || '', 240),
    actorEmail: sanitizeOpsText(src.actorEmail || '', 120).toLowerCase(),
    recordedAt: sanitizeOpsText(src.recordedAt || new Date().toISOString(), 40)
  };
}

/**
 * M19 (Additive Zero-Wipe): Append a new CODE history record without mutating or wiping existing entries.
 */
export function appendSupplierCodeHistory(existingHistory = [], newEntry = {}, { maxEntries = 50 } = {}) {
  const base = Array.isArray(existingHistory)
    ? existingHistory.filter((x) => x && typeof x === 'object').map((x) => normalizeSupplierCodeHistoryEntry(x))
    : [];
  const next = normalizeSupplierCodeHistoryEntry(newEntry);
  if (!next.code) return base;
  const dup = base.some((h) => h.code === next.code && next.emailMessageId && h.emailMessageId === next.emailMessageId);
  if (dup) return base;
  const combined = [...base, next];
  const cap = Math.max(5, Math.min(200, Math.floor(Number(maxEntries) || 50)));
  return combined.length > cap ? combined.slice(combined.length - cap) : combined;
}

/**
 * M19 (Additive Zero-Wipe): Normalize a `codeConflictAlert` object (returns null when cleared/inactive).
 */
export function normalizeCodeConflictAlert(raw = null) {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.active === false && !raw.resolvedAt) return null;
  const existingCode = sanitizeOpsText(raw.existingCode ?? '', 64);
  const incomingCode = sanitizeOpsText(raw.incomingCode ?? raw.suggestedCode ?? '', 64);
  if (!existingCode || !incomingCode || existingCode === incomingCode) return null;
  return {
    active: raw.active !== false && !raw.resolvedAt,
    existingCode,
    incomingCode,
    source: sanitizeOpsText(raw.source || 'ai_email', 32).toLowerCase(),
    emailMessageId: sanitizeOpsText(raw.emailMessageId || '', 120),
    emailThreadId: sanitizeOpsText(raw.emailThreadId || '', 120),
    evidenceSnippet: sanitizeOpsText(raw.evidenceSnippet || '', 240),
    detectedAt: sanitizeOpsText(raw.detectedAt || new Date().toISOString(), 40),
    resolvedAt: sanitizeOpsText(raw.resolvedAt || '', 40),
    resolvedBy: sanitizeOpsText(raw.resolvedBy || '', 120).toLowerCase(),
    resolution: sanitizeOpsText(raw.resolution || '', 40)
  };
}

/**
 * M19 (Đề 17): Build a non-destructive conflict alert when an incoming CODE differs from existing CODE.
 * NEVER overwrites existingCode; keeps existingCode active and flags conflict for human review.
 */
export function buildCodeConflictAlert({
  existingCode = '',
  incomingCode = '',
  emailMessageId = '',
  emailThreadId = '',
  evidenceSnippet = '',
  source = 'ai_email',
  detectedAt = new Date().toISOString()
} = {}) {
  const cur = sanitizeOpsText(existingCode, 64);
  const inc = sanitizeOpsText(incomingCode, 64);
  if (!cur || !inc || cur === inc) return null;
  return normalizeCodeConflictAlert({
    active: true,
    existingCode: cur,
    incomingCode: inc,
    source,
    emailMessageId,
    emailThreadId,
    evidenceSnippet,
    detectedAt
  });
}

/**
 * M19 (Additive Zero-Wipe): Project normalized supplierCodeHistory & codeConflictAlert fields onto an item.
 */
export function normalizeOrderItemSupplierCodeState(item = {}) {
  const it = item && typeof item === 'object' ? item : {};
  const supplierCodeHistory = Array.isArray(it.supplierCodeHistory)
    ? it.supplierCodeHistory.filter((x) => x && typeof x === 'object').map((x) => normalizeSupplierCodeHistoryEntry(x))
    : [];
  const codeConflictAlert = normalizeCodeConflictAlert(it.codeConflictAlert || null);
  return {
    supplierCodeRef: sanitizeOpsText(it.supplierCodeRef || '', 64),
    supplierCodeHistory,
    codeConflictAlert
  };
}
