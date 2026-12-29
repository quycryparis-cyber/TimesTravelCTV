/**
 * Times Travel CTV v6.11.51 (Thẻ 33 — Wave 0 Core)
 * Pure 0-DOM VAT & Tax Accountant Shared Utilities for Frontend Views.
 * Single source of truth for:
 *   - Strict Vietnam MST validation & valid-checksum placeholder
 *   - VND dot formatting & parsing
 *   - Order VAT badge state (supports 1-click confirmed without requiring invoiceNumber)
 *   - Open VAT queue bucket classifier (mirrors opsTaxReportCore.js)
 *   - Dynamic Tax Accountant actor detection (0 hardcoded staff IDs)
 *   - Frozen CSS class contract shared across OpsTaxQueueView & OpsRoleDashboardV696View
 */

export const VALID_MST_PLACEHOLDER = 'VD: 0100109106 hoặc 0100109106-001';

const FAKE_MST_SEQUENCES = new Set([
  '0123456789',
  '1234567890',
  '9876543210',
  '0987654321'
]);

const GDT_MST_WEIGHTS = Object.freeze([31, 29, 23, 19, 17, 13, 7, 5, 3]);

export function validateVietnamTaxCodeStrictClient(rawMst) {
  const normalized = String(rawMst ?? '').trim().replace(/\s+/g, '');
  if (!normalized) {
    return {
      ok: false,
      normalized: '',
      base10: '',
      branch3: '',
      errorCode: 'EMPTY_TAX_CODE',
      message: 'Vui lòng nhập Mã số thuế.'
    };
  }
  const m = /^(\d{10})(?:-(\d{3}))?$/.exec(normalized);
  if (!m) {
    return {
      ok: false,
      normalized,
      base10: '',
      branch3: '',
      errorCode: 'INVALID_TAX_CODE_FORMAT',
      message: `Mã số thuế phải gồm 10 chữ số hoặc 10 số + gạch ngang + 3 số chi nhánh (${VALID_MST_PLACEHOLDER}).`
    };
  }
  const base10 = m[1];
  const branch3 = m[2] || '';
  if (/^(\d)\1{9}$/.test(base10) || FAKE_MST_SEQUENCES.has(base10)) {
    return {
      ok: false,
      normalized,
      base10,
      branch3,
      errorCode: 'FAKE_TAX_CODE_REJECTED',
      message: 'Mã số thuế không hợp lệ (mã giả hoặc trùng ký tự bị chặn).'
    };
  }
  if (branch3 && branch3 === '000') {
    return {
      ok: false,
      normalized,
      base10,
      branch3,
      errorCode: 'INVALID_TAX_BRANCH_CODE',
      message: 'Mã chi nhánh MST (-000) không hợp lệ.'
    };
  }
  let sum = 0;
  for (let i = 0; i < 9; i += 1) {
    sum += Number(base10[i]) * GDT_MST_WEIGHTS[i];
  }
  const expectedDigit = 10 - (sum % 11);
  const actualDigit = Number(base10[9]);
  if (expectedDigit < 0 || expectedDigit > 9 || actualDigit !== expectedDigit) {
    return {
      ok: false,
      normalized,
      base10,
      branch3,
      errorCode: 'INVALID_TAX_CODE_CHECKSUM',
      message: 'Mã số thuế sai chữ số kiểm tra theo chuẩn Tổng cục Thuế Việt Nam.'
    };
  }
  return {
    ok: true,
    normalized: branch3 ? `${base10}-${branch3}` : base10,
    base10,
    branch3,
    errorCode: '',
    message: ''
  };
}

export function formatVndDots(value) {
  if (value === null || value === undefined || value === '') return '';
  let num;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '';
    num = Math.round(value);
  } else {
    num = parseVndDots(value);
    if (num === null) return '';
  }
  const sign = num < 0 ? '-' : '';
  const digits = String(Math.abs(num));
  return sign + digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

export function parseVndDots(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? Math.round(raw) : null;
  }
  const cleaned = String(raw)
    .trim()
    .replace(/(?:vnđ|vnd|đ)$/i, '')
    .replace(/[\s.,_]/g, '');
  if (!cleaned || !/^-?\d+$/.test(cleaned)) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? Math.round(num) : null;
}

export const OPS_TAX_CSS_CLASSES = Object.freeze({
  dashWrap: 'ops-tax-dash',
  dashHeader: 'ops-tax-dash-head',
  dashReportBtn: 'ops-tax-report-btn',
  dashKpiGrid: 'ops-tax-kpi-4',
  dashKpiCard: 'ops-tax-kpi-card',
  dashPriorityTable: 'ops-tax-priority-card',
  dashReconcileCard: 'ops-tax-reconcile-card',
  subtabsBar: 'ops-tax-subtabs',
  queueCounters: 'ops-tax-queue-4',
  detailGrid2Col: 'ops-tax-detail-2col',
  confirmIssuedBtn: 'ops-tax-confirm-issued-btn',
  diffCheckBox: 'ops-tax-diff-box',
  badgeBase: 'ops-vat-badge',
  badgeRequested: 'ops-vat-badge--requested',
  badgeIssued: 'ops-vat-badge--issued'
});

const REQUESTED_BADGE_STATUSES = new Set(['requested', 'pending', 'processing', 'returned', 'verified']);
const INACTIVE_BADGE_STATUSES = new Set(['rejected', 'withdrawn', 'voided', 'cancelled', 'canceled']);

/**
 * Single source of truth for Order VAT badge state (OpsOrderListView, OpsInvoiceView, OpsTaxQueueView).
 * NEVER requires hasRealInvNo: 1-click confirmed issued orders turn red immediately.
 */
export function resolveOrderVatBadgeState(order = {}) {
  const ord = order && typeof order === 'object' ? order : {};
  const vatSt = String(ord.vatStatus || ord.invoiceStatus || ord.invoiceRequestStatus || '').trim().toLowerCase();

  if (
    vatSt === 'issued'
    || (Boolean(ord.vatConfirmedAt) && !INACTIVE_BADGE_STATUSES.has(vatSt))
  ) {
    const invNo = String(ord.invoiceNumber || '').trim();
    return {
      visible: true,
      variant: 'issued',
      className: `${OPS_TAX_CSS_CLASSES.badgeBase} ${OPS_TAX_CSS_CLASSES.badgeIssued}`,
      label: 'VAT',
      bg: '#FEF2F2',
      color: '#DC2626',
      border: '#FECACA',
      title: invNo ? `Đã xuất VAT (${invNo})` : 'Đã xác nhận xuất VAT'
    };
  }

  const hasRequestSignal = REQUESTED_BADGE_STATUSES.has(vatSt)
    || (!INACTIVE_BADGE_STATUSES.has(vatSt) && (ord.needsInvoice === true || ord.hasVatRequest === true || Boolean(ord.invoiceRequestId)));

  if (hasRequestSignal) {
    return {
      visible: true,
      variant: 'requested',
      className: `${OPS_TAX_CSS_CLASSES.badgeBase} ${OPS_TAX_CSS_CLASSES.badgeRequested}`,
      label: 'VAT',
      bg: '#17483E',
      color: '#FFFFFF',
      border: '#133C31',
      title: 'Đã gửi yêu cầu xuất VAT (chưa xuất)'
    };
  }

  return {
    visible: false,
    variant: '',
    className: '',
    label: '',
    bg: '',
    color: '',
    border: '',
    title: ''
  };
}

const VAT_BUCKET_LABELS_UI = Object.freeze({
  unaccepted: 'Chờ tiếp nhận',
  sales_updated: 'Sales đã bổ sung',
  processing: 'Đang xử lý',
  waiting_sales: 'Chờ Sales',
  issued: 'Đã xuất',
  unrequested: 'Chưa yêu cầu'
});

/**
 * Browser mirror of opsTaxReportCore.resolveVatOpenQueueBucket.
 */
export function resolveVatOpenQueueBucket(req, order = null) {
  const hasReq = Boolean(req && typeof req === 'object');
  const reqStatus = hasReq ? String(req.status || req.vatStatus || '').trim().toLowerCase() : '';
  const ordStatus = order && typeof order === 'object'
    ? String(order.vatStatus || order.invoiceStatus || '').trim().toLowerCase()
    : '';
  const st = reqStatus || ordStatus;

  if (
    st === 'issued'
    || (hasReq && Boolean(req.vatConfirmedAt) && !INACTIVE_BADGE_STATUSES.has(st))
    || (!hasReq && Boolean(order?.vatConfirmedAt) && !INACTIVE_BADGE_STATUSES.has(st))
  ) {
    return { bucket: 'issued', labelVi: VAT_BUCKET_LABELS_UI.issued, isOpen: false };
  }
  if (!st || INACTIVE_BADGE_STATUSES.has(st)) {
    return { bucket: 'unrequested', labelVi: VAT_BUCKET_LABELS_UI.unrequested, isOpen: false };
  }
  if (st === 'returned') {
    return { bucket: 'waiting_sales', labelVi: VAT_BUCKET_LABELS_UI.waiting_sales, isOpen: true };
  }
  if (st === 'processing' || st === 'verified') {
    return { bucket: 'processing', labelVi: VAT_BUCKET_LABELS_UI.processing, isOpen: true };
  }
  if (st === 'requested' || st === 'pending') {
    if (hasReq && req.resubmittedAfterReturn === true) {
      return { bucket: 'sales_updated', labelVi: VAT_BUCKET_LABELS_UI.sales_updated, isOpen: true };
    }
    return { bucket: 'unaccepted', labelVi: VAT_BUCKET_LABELS_UI.unaccepted, isOpen: true };
  }
  return { bucket: 'unrequested', labelVi: VAT_BUCKET_LABELS_UI.unrequested, isOpen: false };
}

/**
 * Dynamic Tax Accountant detection for UI routing & view guards.
 * ZERO hardcoded staff IDs — strictly checks subrole or dynamic checkbox permissions (col_BK && !col_AS).
 */
export function isTaxAccountantActorUi(actor) {
  if (!actor || typeof actor !== 'object') return false;
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona === 'accountant_tax') return true;
  if (persona && persona !== 'accountant_tax') return false;

  const isSuperOrFounder = actor.isSuperAdmin === true || actor.isFounderViewer === true;
  const subrole = String(actor.accountingSubrole || '').trim().toLowerCase();
  if (subrole === 'accountant_tax') return true;
  if (subrole && subrole !== 'accountant_tax') return false;
  if (isSuperOrFounder) return false;

  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  if (role === 'accountant_tax' || role === 'ops_vat_only' || role === 'vat_accountant') return true;

  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  const hasColBk = perms.col_BK === true || actor.col_BK === true || perms.ops_vat_only === true || perms.vat_only === true || actor.isTaxAccountant === true;
  const hasColAs = perms.col_AS === true || actor.col_AS === true || perms.ops_finance === true || actor.isGeneralAccountant === true;
  return Boolean(hasColBk && !hasColAs);
}
