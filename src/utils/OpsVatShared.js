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

/* ==================== M35.09: BUYER TYPE & MST LOOKUP SHARED HELPERS ==================== */

export const VAT_BUYER_TYPES = Object.freeze({
  BUSINESS: 'business',
  INDIVIDUAL: 'individual'
});

export const VAT_BUYER_TYPE_LABELS = Object.freeze({
  business: 'Doanh nghiệp',
  individual: 'Cá nhân'
});

function foldViSimple(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

/**
 * Normalize VAT buyerType with 100% backward compatibility (missing/empty => 'business').
 */
export function normalizeVatBuyerType(raw) {
  const s = foldViSimple(raw).replace(/[\s-]+/g, '_');
  if (s === 'individual' || s === 'ca_nhan' || s === 'canhan' || s === 'personal' || s === 'person') {
    return VAT_BUYER_TYPES.INDIVIDUAL;
  }
  return VAT_BUYER_TYPES.BUSINESS;
}

export function getVatBuyerFieldLabels(rawBuyerType) {
  const buyerType = normalizeVatBuyerType(rawBuyerType);
  if (buyerType === VAT_BUYER_TYPES.INDIVIDUAL) {
    return {
      buyerType,
      buyerTypeLabel: VAT_BUYER_TYPE_LABELS.individual,
      nameLabel: 'Họ tên người mua *',
      namePlaceholder: 'Nguyễn Văn A (tên cá nhân nhận hóa đơn)',
      taxCodeLabel: 'Mã số thuế cá nhân (tùy chọn)',
      taxCodeRequired: false,
      addressLabel: 'Địa chỉ (tùy chọn)',
      addressPlaceholder: 'Địa chỉ cá nhân nhận hóa đơn'
    };
  }
  return {
    buyerType,
    buyerTypeLabel: VAT_BUYER_TYPE_LABELS.business,
    nameLabel: 'Tên đơn vị *',
    namePlaceholder: 'Tên công ty xuất hóa đơn',
    taxCodeLabel: 'Mã số thuế (MST) *',
    taxCodeRequired: true,
    addressLabel: 'Địa chỉ *',
    addressPlaceholder: 'Địa chỉ đăng ký kinh doanh'
  };
}

/**
 * Unified validation for both Business (MST required + strict GDT checksum) and Individual (MST optional; if entered must pass checksum).
 */
export function validateVatBuyerAndTaxCode({
  buyerType: rawBuyerType = VAT_BUYER_TYPES.BUSINESS,
  taxCode = '',
  buyerName = '',
  companyName = ''
} = {}) {
  const buyerType = normalizeVatBuyerType(rawBuyerType);
  const cleanName = String(companyName || buyerName || '').trim();
  const cleanTax = String(taxCode ?? '').trim().replace(/\s+/g, '');

  if (buyerType === VAT_BUYER_TYPES.INDIVIDUAL) {
    if (!cleanName) {
      return {
        ok: false,
        buyerType,
        normalizedTaxCode: '',
        buyerName: '',
        errorCode: 'INVOICE_BUYER_REQUIRED',
        message: 'Vui lòng nhập Họ tên người mua xuất hóa đơn.'
      };
    }
    if (!cleanTax) {
      return {
        ok: true,
        buyerType,
        normalizedTaxCode: '',
        buyerName: cleanName,
        errorCode: '',
        message: ''
      };
    }
    const check = validateVietnamTaxCodeStrictClient(cleanTax);
    if (!check.ok) {
      return {
        ok: false,
        buyerType,
        normalizedTaxCode: cleanTax,
        buyerName: cleanName,
        errorCode: check.errorCode,
        message: check.message
      };
    }
    return {
      ok: true,
      buyerType,
      normalizedTaxCode: check.normalized,
      buyerName: cleanName,
      errorCode: '',
      message: ''
    };
  }

  if (!cleanTax || !cleanName) {
    return {
      ok: false,
      buyerType,
      normalizedTaxCode: cleanTax,
      buyerName: cleanName,
      errorCode: 'INVOICE_COMPANY_REQUIRED',
      message: 'Vui lòng nhập đầy đủ Mã số thuế và Tên đơn vị xuất hóa đơn.'
    };
  }
  const check = validateVietnamTaxCodeStrictClient(cleanTax);
  if (!check.ok) {
    return {
      ok: false,
      buyerType,
      normalizedTaxCode: cleanTax,
      buyerName: cleanName,
      errorCode: check.errorCode,
      message: check.message
    };
  }
  return {
    ok: true,
    buyerType,
    normalizedTaxCode: check.normalized,
    buyerName: cleanName,
    errorCode: '',
    message: ''
  };
}

/**
 * Normalize MST lookup response across top-level ({ companyName, companyAddress }) and nested ({ company: { ... } }) formats.
 */
export function normalizeMstLookupResult(res = {}, fallbackTaxCode = '') {
  const companyObj = res?.company && typeof res.company === 'object'
    ? res.company
    : (res?.data && typeof res.data === 'object' ? res.data : {});
  const companyName = String(res?.companyName || companyObj.companyName || companyObj.name || '').trim();
  const companyAddress = String(res?.companyAddress || companyObj.companyAddress || companyObj.address || '').trim();
  const taxCode = String(res?.taxCode || companyObj.taxCode || fallbackTaxCode || '').trim();
  const reason = String(res?.reason || res?.error || '').trim();
  const reasonUpper = reason.toUpperCase();
  const found = res?.found !== false && Boolean(companyName);
  const verifiedGdt = found && (res?.verificationStatus === 'verified_gdt' || res?.verifiedGdt !== false);
  const fromCache = res?.fromCache === true || reasonUpper === 'CACHE_HIT';
  const fallbackUsed = !fromCache && (res?.fallbackUsed === true || reasonUpper === 'FOUND_FALLBACK');

  if (found) {
    const source = fromCache ? 'cache' : (fallbackUsed ? 'fallback' : (verifiedGdt ? 'direct' : ''));
    let defaultMsg = 'Chưa xác thực GDT: Vui lòng kiểm tra kỹ Tên đơn vị và Địa chỉ trước khi gửi.';
    if (fromCache) {
      defaultMsg = 'Đã nạp thông tin doanh nghiệp đã xác thực từ bộ nhớ đệm. Vui lòng kiểm tra lại trước khi gửi.';
    } else if (fallbackUsed) {
      defaultMsg = 'Đã tra cứu thông tin doanh nghiệp thành công qua nguồn dự phòng. Vui lòng kiểm tra lại trước khi gửi.';
    } else if (verifiedGdt) {
      defaultMsg = 'Đã xác thực GDT: Tự động điền Tên đơn vị & Địa chỉ từ MST. Vui lòng kiểm tra lại trước khi gửi.';
    }
    return {
      ok: true,
      found: true,
      taxCode,
      companyName,
      companyAddress,
      verifiedGdt,
      verificationStatus: verifiedGdt ? 'verified_gdt' : 'unverified_manual',
      fromCache,
      fallbackUsed,
      source,
      state: verifiedGdt ? 'found' : 'manual',
      reason: reason || (fromCache ? 'CACHE_HIT' : (fallbackUsed ? 'FOUND_FALLBACK' : (verifiedGdt ? 'verified_gdt' : 'unverified'))),
      message: String(res?.message || '').trim() || defaultMsg
    };
  }

  if (
    reasonUpper === 'FAKE_TAX_CODE_REJECTED'
    || reasonUpper === 'INVALID_TAX_CODE_CHECKSUM'
    || reasonUpper === 'INVALID_TAX_CODE_FORMAT'
    || reasonUpper === 'INVALID_TAX_BRANCH_CODE'
    || reasonUpper === 'EMPTY_TAX_CODE'
  ) {
    return {
      ok: false,
      found: false,
      taxCode,
      companyName: '',
      companyAddress: '',
      verifiedGdt: false,
      verificationStatus: 'failed',
      fromCache: false,
      fallbackUsed: false,
      source: '',
      state: 'failed',
      reason: reason || 'INVALID_TAX_CODE_FORMAT',
      message: String(res?.message || '').trim() || 'Mã số thuế sai định dạng hoặc sai chữ số kiểm tra theo chuẩn Tổng cục Thuế.'
    };
  }

  if (reasonUpper === 'NOT_FOUND' || reasonUpper === 'MST_NOT_FOUND' || reasonUpper === 'COMPANY_NOT_FOUND') {
    return {
      ok: true,
      found: false,
      taxCode,
      companyName: '',
      companyAddress: '',
      verifiedGdt: false,
      verificationStatus: 'unverified_manual',
      fromCache: false,
      fallbackUsed: false,
      source: '',
      state: 'not_found',
      reason: reason || 'not_found',
      message: String(res?.message || '').trim() || 'Không tìm thấy doanh nghiệp với MST này. Dữ liệu bạn đang nhập vẫn được giữ nguyên — bạn có thể nhập thủ công.'
    };
  }

  return {
    ok: true,
    found: false,
    taxCode,
    companyName: '',
    companyAddress: '',
    verifiedGdt: false,
    verificationStatus: 'unverified_manual',
    fromCache: false,
    fallbackUsed: false,
    source: '',
    state: 'busy',
    reason: reason || 'upstream_unavailable',
    message: String(res?.message || '').trim() || 'Dịch vụ tra cứu MST tạm bận hoặc quá thời gian phản hồi. Dữ liệu bạn đang nhập vẫn được giữ nguyên — bạn có thể thử lại hoặc nhập thủ công.'
  };
}

/**
 * Standardized MST lookup helper shared across OpsInvoiceView & OpsOrderDetailView (Đợt 4).
 */
export async function performVatMstLookup({ client, taxCode } = {}) {
  const cleanMst = String(taxCode ?? '').trim();
  const strictCheck = validateVietnamTaxCodeStrictClient(cleanMst);
  if (!strictCheck.ok) {
    return {
      ok: false,
      found: false,
      taxCode: strictCheck.normalized,
      companyName: '',
      companyAddress: '',
      verifiedGdt: false,
      verificationStatus: 'failed',
      fromCache: false,
      fallbackUsed: false,
      source: '',
      state: 'failed',
      reason: strictCheck.errorCode || 'INVALID_TAX_CODE_FORMAT',
      message: `${strictCheck.message} (Mã lỗi: ${strictCheck.errorCode})`
    };
  }

  const lookupFn = typeof client?.lookupTaxCode === 'function'
    ? (code) => client.lookupTaxCode(code)
    : (typeof client?._request === 'function'
      ? (code) => client._request('/api/ops-invoices', { method: 'POST', body: { action: 'lookup_tax_code', taxCode: code } })
      : null);

  if (!lookupFn) {
    return {
      ok: true,
      found: false,
      taxCode: strictCheck.normalized,
      companyName: '',
      companyAddress: '',
      verifiedGdt: false,
      verificationStatus: 'unverified_manual',
      fromCache: false,
      fallbackUsed: false,
      source: '',
      state: 'busy',
      reason: 'service_unavailable',
      message: 'Dịch vụ tra cứu MST chưa khả dụng. Thông tin bạn đang nhập vẫn được giữ nguyên — bạn có thể nhập thủ công.'
    };
  }

  try {
    const res = await lookupFn(strictCheck.normalized);
    return normalizeMstLookupResult(res || {}, strictCheck.normalized);
  } catch (err) {
    const errCode = String(err?.code || err?.payload?.error || err?.payload?.reason || '').trim();
    const errMsg = String(err?.payload?.message || err?.message || '').trim();
    return normalizeMstLookupResult(
      {
        found: false,
        reason: errCode || 'timeout',
        message: errMsg && !/^network timeout$/i.test(errMsg) ? errMsg : ''
      },
      strictCheck.normalized
    );
  }
}

/**
 * Shared segmented selector for Doanh nghiệp / Cá nhân (M35.09).
 */
export function renderVatBuyerTypeToggle({
  doc,
  value = VAT_BUYER_TYPES.BUSINESS,
  disabled = false,
  onChange = () => {}
} = {}) {
  const current = normalizeVatBuyerType(value);
  const wrap = doc.createElement('div');
  wrap.className = 'ops-vat-buyer-type-field';
  wrap.setAttribute('data-vat-buyer-type-toggle', 'true');
  wrap.setAttribute('data-buyer-type-value', current);

  const lbl = doc.createElement('span');
  lbl.className = 'ops-label';
  lbl.textContent = 'Loại hóa đơn';
  wrap.appendChild(lbl);

  const group = doc.createElement('div');
  group.className = 'ops-vat-buyer-type-group';
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-label', 'Loại hóa đơn VAT');

  const options = [
    { key: VAT_BUYER_TYPES.BUSINESS, label: VAT_BUYER_TYPE_LABELS.business },
    { key: VAT_BUYER_TYPES.INDIVIDUAL, label: VAT_BUYER_TYPE_LABELS.individual }
  ];

  for (const opt of options) {
    const isActive = current === opt.key;
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = `ops-vat-buyer-type-btn${isActive ? ' is-active' : ''}`;
    btn.textContent = opt.label;
    btn.disabled = Boolean(disabled);
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', isActive ? 'true' : 'false');
    btn.setAttribute('data-buyer-type', opt.key);
    btn.addEventListener('click', () => {
      if (disabled || opt.key === current) return;
      onChange(opt.key);
    });
    group.appendChild(btn);
  }

  wrap.appendChild(group);
  return wrap;
}

/* ==================== M35.16: READ-ONLY VAT QUICK-VIEW MODAL & FORMATTER ==================== */

export const VAT_QUICK_STATUS_LABELS_VI = Object.freeze({
  pending: 'Chờ tiếp nhận',
  requested: 'Chờ tiếp nhận',
  processing: 'Đang xử lý',
  returned: 'Trả lại bổ sung',
  verified: 'Đã xác minh',
  issued: 'Đã xuất VAT',
  rejected: 'Từ chối',
  withdrawn: 'Đã rút yêu cầu',
  unrequested: 'Chưa yêu cầu VAT'
});

function formatIsoToViDate(raw) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(raw || '').trim());
  if (!m) return String(raw || '').trim();
  return `${m[3]}/${m[2]}/${m[1]}`;
}

/**
 * Pure formatter for M35.16 quick-view VAT summary.
 * CRITICAL INVARIANT: recipientName NEVER falls back to order.guestRepName or vatRecord.guestRepName!
 */
export function formatVatQuickViewSummary(vatRecord = null, order = null) {
  const vat = vatRecord && typeof vatRecord === 'object' ? vatRecord : {};
  const ord = order && typeof order === 'object' ? order : {};
  const orderCode = String(vat.orderCode || ord.orderCode || '').trim().toUpperCase();
  const rawStatus = String(
    vat.status
    || vat.vatStatus
    || ord.vatStatus
    || ord.invoiceStatus
    || (vat.requestId || vat.companyName || vat.buyerName || vat.taxCode ? 'requested' : 'unrequested')
  ).trim().toLowerCase();
  const status = VAT_QUICK_STATUS_LABELS_VI[rawStatus] ? rawStatus : (rawStatus || 'unrequested');
  const statusLabel = VAT_QUICK_STATUS_LABELS_VI[status] || status;
  const buyerType = normalizeVatBuyerType(vat.buyerType || ord.invoiceBuyerType);
  const buyerTypeLabel = VAT_BUYER_TYPE_LABELS[buyerType] || VAT_BUYER_TYPE_LABELS.business;

  // NEVER read guestRepName here — recipient must be the invoice buyer/company name only
  const recipientName = String(
    vat.recipientName
    || vat.companyName
    || vat.buyerName
    || ord.invoiceCompanyName
    || ''
  ).trim();
  const taxCode = String(vat.taxCode || ord.invoiceTaxCode || '').trim();
  const companyAddress = String(vat.companyAddress || '').trim();
  const buyerEmail = String(vat.buyerEmail || vat.receiverEmail || '').trim();
  const invoiceContent = String(vat.invoiceContent || '').trim();
  const note = String(vat.note || '').trim();
  const invoiceNumber = String(vat.invoiceNumber || ord.invoiceNumber || '').trim();
  const invoiceSymbol = String(vat.invoiceSymbol || ord.invoiceSymbol || '').trim();
  const issuedDate = formatIsoToViDate(vat.issuedDate || ord.invoiceIssuedDate || '');
  const vatConfirmedAt = String(vat.vatConfirmedAt || ord.vatConfirmedAt || '').trim();

  const rawAmt = vat.requestedInvoiceAmount ?? vat.requestedAmount ?? vat.totalAmount;
  const parsedAmt = parseVndDots(rawAmt);
  const requestedInvoiceAmount = parsedAmt !== null && parsedAmt > 0 ? parsedAmt : null;
  const requestedInvoiceAmountText = requestedInvoiceAmount !== null
    ? `${formatVndDots(requestedInvoiceAmount)}đ`
    : 'Chưa cập nhật';

  const badgeState = resolveOrderVatBadgeState({
    ...ord,
    vatStatus: status,
    invoiceStatus: status,
    invoiceNumber,
    vatConfirmedAt
  });

  return {
    orderCode,
    status,
    statusLabel,
    badgeState,
    buyerType,
    buyerTypeLabel,
    recipientName,
    recipientDisplayText: recipientName || 'Chưa cập nhật',
    taxCode,
    taxCodeDisplayText: taxCode || (buyerType === VAT_BUYER_TYPES.INDIVIDUAL ? 'Không có (Cá nhân)' : 'Chưa cập nhật'),
    companyAddress,
    buyerEmail,
    requestedInvoiceAmount,
    requestedInvoiceAmountText,
    invoiceContent,
    invoiceContentDisplayText: invoiceContent || 'Mặc định theo dịch vụ đơn hàng',
    note,
    invoiceNumber,
    invoiceSymbol,
    issuedDate,
    vatConfirmedAt,
    hasDetails: Boolean(recipientName || taxCode || requestedInvoiceAmount !== null || invoiceContent || invoiceNumber)
  };
}

/**
 * M35.16: Read-only in-place Quick-View VAT Modal.
 * Clicking VAT badge opens this modal on the same screen, displays formatted VAT info,
 * closes via '×' / backdrop / Escape, NEVER navigates away, NEVER locks or mutates VAT status.
 */
export function renderVatQuickViewModal({
  doc: docArg,
  rootEl: rootElArg,
  order = null,
  vatRecord = null,
  client = null,
  onClose = null
} = {}) {
  const doc = docArg || globalThis.document;
  const rootEl = rootElArg || doc.getElementById('tt-ops-root') || doc.body;
  const orderCode = String(vatRecord?.orderCode || order?.orderCode || '').trim().toUpperCase();

  let closed = false;
  const backdrop = doc.createElement('div');
  backdrop.className = 'ops-vat-qv-backdrop';
  backdrop.setAttribute('data-vat-quick-view-backdrop', 'true');

  const modal = doc.createElement('div');
  modal.className = 'ops-vat-qv-modal';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-label', `Thông tin xuất hóa đơn VAT ${orderCode}`);
  modal.setAttribute('data-vat-quick-view-modal', 'true');
  if (orderCode) modal.setAttribute('data-order-code', orderCode);

  function close() {
    if (closed) return;
    closed = true;
    doc.removeEventListener('keydown', onKeyDown);
    if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
    if (typeof onClose === 'function') onClose();
  }

  function onKeyDown(ev) {
    if (ev.key === 'Escape') close();
  }
  doc.addEventListener('keydown', onKeyDown);
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) close();
  });

  function renderBody({ record = null, loading = false, errorMsg = '' } = {}) {
    modal.innerHTML = '';

    const head = doc.createElement('div');
    head.className = 'ops-vat-qv-head';

    const titleEl = doc.createElement('h3');
    titleEl.className = 'ops-vat-qv-title';
    titleEl.textContent = orderCode ? `Thông tin xuất hóa đơn VAT · ${orderCode}` : 'Thông tin xuất hóa đơn VAT';

    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ops-vat-qv-close';
    closeBtn.textContent = '\u00d7';
    closeBtn.setAttribute('aria-label', 'Đóng');
    closeBtn.setAttribute('data-action', 'close-vat-quick-view');
    closeBtn.addEventListener('click', close);

    head.append(titleEl, closeBtn);
    modal.appendChild(head);

    if (loading) {
      const loadEl = doc.createElement('div');
      loadEl.className = 'ops-vat-qv-empty';
      loadEl.textContent = 'Đang tải thông tin xuất hóa đơn VAT...';
      modal.appendChild(loadEl);
      return;
    }

    if (errorMsg) {
      const errEl = doc.createElement('div');
      errEl.className = 'ops-vat-qv-note ops-vat-qv-note--err';
      errEl.textContent = errorMsg;
      modal.appendChild(errEl);
    }

    const summary = formatVatQuickViewSummary(record, order);

    const badgesRow = doc.createElement('div');
    badgesRow.className = 'ops-vat-qv-badges';

    const stPill = doc.createElement('span');
    stPill.className = `ops-vat-qv-pill ops-vat-qv-pill--${summary.status === 'issued' ? 'issued' : 'active'}`;
    stPill.setAttribute('data-vat-qv-status', summary.status);
    stPill.textContent = summary.statusLabel;

    const typePill = doc.createElement('span');
    typePill.className = 'ops-vat-qv-pill ops-vat-qv-pill--type';
    typePill.setAttribute('data-vat-qv-buyer-type', summary.buyerType);
    typePill.textContent = summary.buyerTypeLabel;

    badgesRow.append(stPill, typePill);
    modal.appendChild(badgesRow);

    const grid = doc.createElement('dl');
    grid.className = 'ops-vat-qv-grid';

    const addRow = (label, value, { key = '', isAmount = false } = {}) => {
      const row = doc.createElement('div');
      row.className = 'ops-vat-qv-row';
      const dt = doc.createElement('dt');
      dt.className = 'ops-vat-qv-label';
      dt.textContent = label;
      const dd = doc.createElement('dd');
      dd.className = isAmount ? 'ops-vat-qv-val ops-vat-qv-val--amount' : 'ops-vat-qv-val';
      if (key) dd.setAttribute('data-vat-qv-field', key);
      dd.textContent = value;
      row.append(dt, dd);
      grid.appendChild(row);
    };

    addRow('Số tiền yêu cầu xuất VAT', summary.requestedInvoiceAmountText, { key: 'requestedInvoiceAmount', isAmount: true });
    addRow(
      summary.buyerType === VAT_BUYER_TYPES.INDIVIDUAL ? 'Cá nhân nhận hóa đơn' : 'Đơn vị nhận hóa đơn',
      summary.recipientDisplayText,
      { key: 'recipientName' }
    );
    if (summary.taxCode || summary.buyerType === VAT_BUYER_TYPES.BUSINESS) {
      addRow('Mã số thuế (MST)', summary.taxCodeDisplayText, { key: 'taxCode' });
    }
    if (summary.companyAddress) {
      addRow('Địa chỉ', summary.companyAddress, { key: 'companyAddress' });
    }
    if (summary.buyerEmail) {
      addRow('Email nhận hóa đơn', summary.buyerEmail, { key: 'buyerEmail' });
    }
    addRow('Nội dung xuất hóa đơn', summary.invoiceContentDisplayText, { key: 'invoiceContent' });
    if (summary.invoiceNumber || summary.issuedDate) {
      const invMeta = [
        summary.invoiceSymbol ? `KH: ${summary.invoiceSymbol}` : '',
        summary.invoiceNumber ? `Số: ${summary.invoiceNumber}` : '',
        summary.issuedDate ? `Ngày: ${summary.issuedDate}` : ''
      ].filter(Boolean).join(' · ');
      addRow('Hóa đơn đã phát hành', invMeta, { key: 'invoiceIssuedMeta' });
    }
    if (summary.note) {
      addRow('Ghi chú VAT', summary.note, { key: 'note' });
    }

    modal.appendChild(grid);

    const foot = doc.createElement('div');
    foot.className = 'ops-vat-qv-foot';
    const roHint = doc.createElement('span');
    roHint.className = 'ops-vat-qv-ro-hint';
    roHint.textContent = 'Chế độ chỉ xem · Không làm thay đổi trạng thái hồ sơ VAT';
    foot.appendChild(roHint);
    modal.appendChild(foot);
  }

  backdrop.appendChild(modal);
  rootEl.appendChild(backdrop);

  const shouldFetch = Boolean(
    orderCode
    && !vatRecord
    && client
    && (
      typeof client.getOrderVatSummary === 'function'
      || typeof client.listInvoiceRequests === 'function'
      || typeof client._request === 'function'
    )
  );

  if (shouldFetch) {
    renderBody({ record: null, loading: true });
    (async () => {
      try {
        let fetched = null;
        if (typeof client.getOrderVatSummary === 'function') {
          const res = await client.getOrderVatSummary(orderCode);
          fetched = res?.summary || res?.request || null;
        } else if (typeof client._request === 'function') {
          const res = await client._request('/api/ops-invoices', {
            method: 'POST',
            body: { action: 'get_order_vat_summary', orderCode }
          });
          fetched = res?.summary || res?.request || null;
        } else if (typeof client.listInvoiceRequests === 'function') {
          const res = await client.listInvoiceRequests({ orderCode });
          const list = Array.isArray(res?.requests) ? res.requests : (Array.isArray(res?.items) ? res.items : []);
          fetched = list.find((r) => String(r?.orderCode || '').toUpperCase() === orderCode) || list[0] || null;
        }
        if (closed) return;
        renderBody({ record: fetched, loading: false });
      } catch (err) {
        if (closed) return;
        renderBody({
          record: null,
          loading: false,
          errorMsg: err?.message || 'Không thể tải chi tiết hóa đơn VAT.'
        });
      }
    })();
  } else {
    renderBody({ record: vatRecord, loading: false });
  }

  return { close, element: backdrop, modal };
}

/* ==================== M35.08: SHARED PAYMENT SCHEDULE VALIDATION & DATE HELPERS ==================== */

export function formatDateDdMmYyyy(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  const vn = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (vn) return `${vn[1].padStart(2, '0')}/${vn[2].padStart(2, '0')}/${vn[3]}`;
  return s;
}

export function parseDateDdMmYyyyToIso(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (iso) {
    const y = Number(iso[1]);
    const mo = Number(iso[2]);
    const d = Number(iso[3]);
    const dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === mo && dt.getUTCDate() === d) {
      return `${iso[1]}-${iso[2]}-${iso[3]}`;
    }
    return '';
  }
  const vn = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (vn) {
    const d = Number(vn[1]);
    const mo = Number(vn[2]);
    const y = Number(vn[3]);
    const dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === mo && dt.getUTCDate() === d) {
      return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  return '';
}

/**
 * Pure M35.08 payment schedule sum & limit evaluator (shared by OpsOrderDetailView & OpsDetailedOrderView in Đợt 4).
 */
export function validatePaymentScheduleAgainstRemaining({
  schedules = [],
  remainingPayable = 0
} = {}) {
  const safeRemaining = Math.max(0, Math.round(Number(remainingPayable) || 0));
  const list = Array.isArray(schedules) ? schedules : [];
  let scheduledTotal = 0;
  let invalidRowCount = 0;

  for (const row of list) {
    if (!row || typeof row !== 'object') continue;
    const rawAmt = row.amount ?? row.scheduledAmount ?? row.value;
    const parsed = parseVndDots(rawAmt);
    if (parsed === null || parsed < 0) {
      invalidRowCount += 1;
      continue;
    }
    scheduledTotal += parsed;
  }

  const unscheduledRemaining = safeRemaining - scheduledTotal;
  const overAmount = Math.max(0, scheduledTotal - safeRemaining);
  const isOverLimit = scheduledTotal > safeRemaining;
  const canSave = !isOverLimit && invalidRowCount === 0;
  const warningMessage = isOverLimit
    ? `Tổng lịch dự kiến (${formatVndDots(scheduledTotal)}đ) vượt còn phải chi (${formatVndDots(safeRemaining)}đ) là ${formatVndDots(overAmount)}đ. Vui lòng giảm số tiền các đợt trước khi lưu.`
    : '';

  return {
    remainingPayable: safeRemaining,
    scheduledTotal,
    unscheduledRemaining,
    overAmount,
    isOverLimit,
    invalidRowCount,
    canSave,
    warningMessage
  };
}
