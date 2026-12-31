/**
 * Times Travel CTV v6.8.43 — Invoice Requests, Strict Vietnam MST Lookup, 2-Queue VAT Hub,
 * 2-Tab VAT Excel Export, M15B #3 Controls & NV006 Tax Accountant Isolation (functions/api/ops-invoices.js)
 * Actions:
 *   - list: list ops_invoice_requests scoped by dataEnv & RBAC (NV006 restricted fields stripped)
 *   - request: Sales/Admin upserts 1-1 VAT-<orderCode> with strict GDT MST checksum, separated fieldsComplete vs verificationStatus, never saving unverified/TEST company profiles into customer directory
 *   - lookup_mst: strict Vietnam MST validation + configurable HTTPS allowlisted lookup adapter with safe timeout & graceful fallback
 *   - verify_or_issue: NV005 General / NV006 Tax / SuperAdmin only (NV007 Payment blocked 403) — M15B #3 duplicate invoice & total cap controls, optional input-invoice tracking, 2-way comments & bell notification
 *   - list_vat_queues: 2 distinct queues (requestedQueue + companyBankUnrequestedQueue) using existing collections (ops_invoice_requests + ops_orders + ops_vouchers_cash) with payer-vs-guest reconciliation warnings & checkout due alerts
 *   - export_vat_excel_2tabs: structured 2-tab payload matching VAT_EXCEL_2TABS_SCHEMA (exact 14 + 13 cols, ZERO actualReceived/NET/Profit/Commission in Tab 1) sanitized with sanitizeExcelCellValue
 *   - add_comment: 2-way comment thread on VAT hồ sơ with bell notification
 *   - finance_hub_summary / summary: pending VAT summary counts
 */
import { isAllowedOrigin, jsonResponse } from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  buildVatDocId,
  cleanOpsDocId,
  formatCanonicalBranchCode,
  getVnDateParts,
  isCheckboxRbacSource,
  parseIsoDateParts,
  sanitizeOpsText
} from '../_lib/opsSchema.js';
import {
  resolveOpsActor,
  loadOpsSystemConfig,
  fsGetDoc,
  fsPatchDoc,
  fsListCollection,
  fsDocName,
  runFirestoreTransaction,
  canActorViewScopedRecord,
  isOwnOrderForActor,
  syncOrderAndIndexInTx,
  appendOpsAuditInTx,
  writeDeterministicNotificationInTx,
  isPilotPersonaReadOnly,
  assertNotReadOnlyPersona
} from '../_lib/opsFirestore.js';
import {
  ACCOUNT_GROUPS,
  ACCOUNTING_SUBROLES,
  EXTENDED_VOUCHER_TYPES,
  INVOICE_STATUSES,
  INVOICE_STATUS_VI_LABELS,
  MST_CACHE_COLLECTION,
  MST_CACHE_TTL_MS,
  TAX_INPUT_INVOICE_COLLECTION,
  TAX_INPUT_INVOICE_DOC_STATUSES,
  TAX_INPUT_INVOICE_DOC_STATUS_LABELS,
  VAT_EXCEL_2TABS_SCHEMA,
  VOUCHER_TYPES,
  canEditVatRequestBySales,
  canTransitionVatStatus,
  deepStripRestrictedFieldsForTaxAccountant,
  getVatSalesEditLockError,
  normalizeAccountGroup,
  normalizeVoucherType,
  resolveAccountingSubrole,
  sanitizeExcelCellValue,
  stripRestrictedFieldsForAccountingSubrole,
  validateInvoiceIssueControls,
  validateVietnamTaxCodeStrict
} from '../_lib/opsFinanceSchema.js';
import {
  TAX_ORDER_STATUS_19_HEADERS,
  buildTaxOrderStatus1TabPayload,
  buildTaxReport4TabsPayload,
  isConfirmedReceiptForTax,
  projectTaxSafeOrderRow,
  resolveEffectiveInternalDeadline,
  resolveVatOpenQueueBucket
} from '../_lib/opsTaxReportCore.js';
import { assertAccountingSubroleAllowed } from '../_lib/opsPolicyGuards.js';

const DEFAULT_MST_LOOKUP_URL = 'https://api.vietqr.io/v2/business/{taxCode}';
const DEFAULT_MST_FALLBACK_URL = 'https://esgoo.net/api-mst/{taxCode}.htm';
const MST_STANDARD_USER_AGENT = 'Mozilla/5.0 (compatible; TimesTravelCTV-VAT/6.11.51; +https://ctv.timestravel.vn)';
const ALLOWED_VERIFY_STATUSES = new Set([
  INVOICE_STATUSES.VERIFIED,
  INVOICE_STATUSES.ISSUED,
  INVOICE_STATUSES.REJECTED
]);
const ALLOWED_VAT_ACCOUNTING_SUBROLES = [
  ACCOUNTING_SUBROLES.GENERAL,
  ACCOUNTING_SUBROLES.TAX
];
const VERIFICATION_STATUSES = Object.freeze({
  VERIFIED_GDT: 'verified_gdt',
  UNVERIFIED_MANUAL: 'unverified_manual',
  FAILED: 'failed'
});
const VAT_STATUS_LABELS_VI = Object.freeze({
  ...INVOICE_STATUS_VI_LABELS,
  pending: 'Chờ tiếp nhận',
  requested: 'Chờ tiếp nhận',
  processing: 'Đang xử lý',
  returned: 'Trả lại yêu cầu',
  verified: 'Đã xác minh',
  issued: 'Đã xuất HĐ',
  rejected: 'Từ chối',
  withdrawn: 'Đã rút yêu cầu',
  cancelled_order: 'Đơn đã hủy',
  unrequested: 'TK Công ty chưa yêu cầu VAT'
});

function isOrderStatusCancelled(rawStatus) {
  const st = String(rawStatus || '').trim().toLowerCase();
  return st === 'cancelled' || st === 'canceled';
}

function isAdosSalesActor(actor) {
  if (!actor || typeof actor !== 'object') return false;
  return normalizeEmail(actor.email || '') === 'ados@timestravel.vn';
}

function normalizePhoneDigits(raw) {
  return String(raw || '').replace(/\D+/g, '').slice(-12);
}

function buildBuyerVatProfileDedupKey(profile = {}) {
  const tax = normalizeTaxCode(profile.taxCode || profile.mst || '');
  if (tax) return `mst:${tax.toLowerCase()}`;
  const bType = normalizeBuyerType(profile.buyerType);
  const nameFold = foldVi(profile.companyName || profile.buyerName || '');
  const emailNorm = normalizeEmail(profile.email || profile.buyerEmail || '');
  return `name:${bType}:${nameFold}:${emailNorm}`;
}

function normalizeBuyerVatHistoryEntry(raw = {}, nowIso = '', savedBy = '') {
  if (!raw || typeof raw !== 'object') return null;
  const buyerType = normalizeBuyerType(raw.buyerType);
  const companyName = sanitizeOpsText(raw.companyName || raw.buyerName || raw.name || '', 200);
  const taxCode = normalizeTaxCode(raw.taxCode || raw.mst || '');
  const companyAddress = sanitizeOpsText(raw.companyAddress || raw.address || '', 320);
  const buyerEmail = normalizeEmail(raw.buyerEmail || raw.email || raw.receiverEmail || '');
  if (!companyName && !taxCode) return null;
  const verificationStatus = String(raw.verificationStatus || '').trim().toLowerCase() === VERIFICATION_STATUSES.VERIFIED_GDT || raw.verifiedGdt === true
    ? VERIFICATION_STATUSES.VERIFIED_GDT
    : VERIFICATION_STATUSES.UNVERIFIED_MANUAL;
  const updatedAt = sanitizeOpsText(raw.updatedAt || raw.savedAt || nowIso || '', 64);
  const key = buildBuyerVatProfileDedupKey({ buyerType, companyName, taxCode, buyerEmail });
  const id = sanitizeOpsText(
    raw.id || raw.companyId || cleanOpsDocId(`vatp_${taxCode || foldVi(companyName).replace(/[^a-z0-9]+/g, '_')}`, 64),
    80
  );
  return {
    id,
    buyerType,
    companyName,
    buyerName: companyName,
    taxCode,
    address: companyAddress,
    companyAddress,
    email: buyerEmail,
    buyerEmail,
    verificationStatus,
    verifiedGdt: Boolean(taxCode && verificationStatus === VERIFICATION_STATUSES.VERIFIED_GDT),
    updatedAt,
    savedAt: updatedAt,
    ...(savedBy || raw.savedBy ? { savedBy: sanitizeOpsText(raw.savedBy || savedBy, 120) } : {}),
    _dedupKey: key
  };
}

function upsertBuyerVatHistoryList(prevList = [], incoming = null, { nowIso = '', savedBy = '', maxItems = 20 } = {}) {
  const normalizedIncoming = incoming ? normalizeBuyerVatHistoryEntry(incoming, nowIso, savedBy) : null;
  const out = [];
  const seen = new Set();
  if (normalizedIncoming) {
    seen.add(normalizedIncoming._dedupKey);
    const { _dedupKey, ...clean } = normalizedIncoming;
    out.push(clean);
  }
  const orderedPrev = (Array.isArray(prevList) ? prevList : [])
    .map((item) => normalizeBuyerVatHistoryEntry(item, '', ''))
    .filter(Boolean)
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  for (const item of orderedPrev) {
    if (seen.has(item._dedupKey)) continue;
    seen.add(item._dedupKey);
    const { _dedupKey, ...clean } = item;
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out.slice(0, maxItems);
}

function buildCorsHeaders(origin) {
  if (!origin) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-TT-Pilot-Persona',
    Vary: 'Origin'
  };
}

export async function onRequestOptions(context) {
  const { request, env } = context || {};
  const origin = request?.headers?.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  return new Response(null, { status: 204, headers: buildCorsHeaders(origin) });
}

function foldVi(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

function normalizeEmail(raw) {
  const s = sanitizeOpsText(raw || '', 200).toLowerCase();
  return s && s.includes('@') ? s : '';
}

function normalizeIsoDate(raw) {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(raw || '').trim());
  return m ? m[1] : '';
}

function normalizeTaxCode(raw) {
  return String(raw || '').trim().replace(/\s+/g, '');
}

const BUYER_TYPES = Object.freeze({
  BUSINESS: 'business',
  INDIVIDUAL: 'individual'
});

export function normalizeBuyerType(raw) {
  const s = foldVi(raw || '').replace(/[\s-]+/g, '_');
  if (s === 'individual' || s === 'ca_nhan' || s === 'canhan' || s === 'personal' || s === 'person') {
    return BUYER_TYPES.INDIVIDUAL;
  }
  return BUYER_TYPES.BUSINESS;
}

function isRealInvoiceNumber(raw) {
  const s = sanitizeOpsText(raw || '', 80);
  if (!s) return false;
  if (/^[0\-\s._/]+$/.test(s)) return false;
  return true;
}

function isTestOrPlaceholderCompanyName(raw) {
  const folded = foldVi(raw);
  if (!folded) return true;
  if (/\b(?:test|testing|demo|dummy|sample|fake|placeholder|abc)\b/i.test(folded)) return true;
  if (/^cong ty\s+(?:test|demo|mau|a|b|c|123)$/i.test(folded)) return true;
  return false;
}

function computeFieldsComplete(rec = {}) {
  const buyerType = normalizeBuyerType(rec.buyerType);
  const hasName = Boolean(sanitizeOpsText(rec.companyName || rec.buyerName || '', 200));
  const hasEmail = Boolean(normalizeEmail(rec.buyerEmail || rec.receiverEmail || ''));
  if (buyerType === BUYER_TYPES.INDIVIDUAL) {
    return Boolean(hasName && hasEmail);
  }
  return Boolean(
    normalizeTaxCode(rec.taxCode)
    && hasName
    && sanitizeOpsText(rec.companyAddress || '', 320)
    && hasEmail
  );
}

function resolveVerificationStatus({ rawStatus = '', verifiedGdt = false, companyName = '', existing = null, taxCode = '' } = {}) {
  const cleaned = String(rawStatus || '').trim().toLowerCase();
  if (isTestOrPlaceholderCompanyName(companyName)) {
    return VERIFICATION_STATUSES.UNVERIFIED_MANUAL;
  }
  if (cleaned === VERIFICATION_STATUSES.VERIFIED_GDT || verifiedGdt === true) {
    return VERIFICATION_STATUSES.VERIFIED_GDT;
  }
  if (
    existing
    && existing.verificationStatus === VERIFICATION_STATUSES.VERIFIED_GDT
    && normalizeTaxCode(existing.taxCode || '') === normalizeTaxCode(taxCode)
    && sanitizeOpsText(existing.companyName || '', 200) === sanitizeOpsText(companyName, 200)
  ) {
    return VERIFICATION_STATUSES.VERIFIED_GDT;
  }
  return VERIFICATION_STATUSES.UNVERIFIED_MANUAL;
}

function isTaxRestrictedActor(actor) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true || actor.isFounder === true) return false;
  const subrole = resolveAccountingSubrole(actor);
  if (subrole === ACCOUNTING_SUBROLES.TAX) return true;
  if (subrole === ACCOUNTING_SUBROLES.GENERAL) return false;
  const hasBk = Boolean(
    actor.canManageVatInvoice === true
    || actor.permissions?.canManageVatInvoice === true
    || actor.permissions?.col_BK === true
  );
  const hasAs = Boolean(
    actor.permissions?.col_AS === true
    || actor.canExportGeneralExcel === true
    || actor.isGeneralAccountant === true
  );
  return hasBk && !hasAs;
}

function sanitizeResponseForActor(payload, actor) {
  if (!payload || typeof payload !== 'object') return payload;
  if (isTaxRestrictedActor(actor)) {
    return deepStripRestrictedFieldsForTaxAccountant(payload, null);
  }
  const subrole = resolveAccountingSubrole(actor);
  if (subrole !== ACCOUNTING_SUBROLES.TAX && subrole !== ACCOUNTING_SUBROLES.PAYMENT) {
    return payload;
  }
  return stripRestrictedFieldsForAccountingSubrole(payload, actor);
}

function isBranchScopedManager(actor) {
  return Boolean(
    actor
    && actor.isManager
    && !actor.isSuperAdmin
    && !actor.isAccountant
    && !actor.isFounderViewer
    && !actor.canViewAllBranches
    && !actor.isOperator
  );
}

function isBranchScopedVatActor(actor) {
  if (isBranchScopedManager(actor)) return true;
  if (!actor || typeof actor !== 'object') return false;
  const subrole = resolveAccountingSubrole(actor);
  if (subrole === ACCOUNTING_SUBROLES.PAYMENT && hasVatRequestPermission(actor)) {
    return String(actor.dataScope || '').trim().toLowerCase() === 'branch';
  }
  return false;
}

async function loadStaffBranchByEmail(env, saToken, fetcher) {
  const map = {};
  const [adminsRes, profilesRes] = await Promise.all([
    fsListCollection(env, saToken, 'portal_admins', { pageSize: 300 }, fetcher).catch(() => ({ docs: [] })),
    fsListCollection(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, { pageSize: 300 }, fetcher).catch(() => ({ docs: [] }))
  ]);
  for (const doc of [...(adminsRes?.docs || []), ...(profilesRes?.docs || [])]) {
    const rec = doc?.data;
    if (!rec || typeof rec !== 'object') continue;
    const email = normalizeEmail(rec.email || rec.loginEmail || (String(doc?.id || '').includes('@') ? doc.id : ''));
    const bc = formatCanonicalBranchCode(rec.branchCode || rec.branch || rec.office || '');
    if (email && bc) map[email] = bc;
  }
  return map;
}

function hasVatRequestPermission(actor) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true) return true;
  if (isAdosSalesActor(actor)) return true;
  return Boolean(
    actor.canRequestVatInvoice === true
    || actor.permissions?.canRequestVatInvoice === true
    || actor.permissions?.col_BX === true
  );
}

function hasVatManagePermission(actor) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true) return true;
  return Boolean(
    actor.canManageVatInvoice === true
    || actor.permissions?.canManageVatInvoice === true
    || actor.permissions?.col_BK === true
  );
}

function assertVatReadAllowed(actor, corsHeaders) {
  if (hasVatRequestPermission(actor) || hasVatManagePermission(actor)) {
    return null;
  }
  if (isCheckboxRbacSource(actor?.rbacSource)) {
    return jsonResponse(
      { ok: false, error: 'VAT_READ_FORBIDDEN', message: 'Tài khoản chưa được tích quyền Yêu cầu xuất VAT (BX) hoặc VAT/Hóa đơn (BK) trên Sheet PHÂN QUYỀN.' },
      403,
      corsHeaders
    );
  }
  return assertAccountingSubroleAllowed(actor, ALLOWED_VAT_ACCOUNTING_SUBROLES, corsHeaders);
}

function canActorViewOrderOrRequest(actor, rec, opts = {}) {
  if (!actor || !rec) return false;
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true) return true;
  const subrole = resolveAccountingSubrole(actor);
  if (hasVatManagePermission(actor) || subrole === ACCOUNTING_SUBROLES.TAX || subrole === ACCOUNTING_SUBROLES.GENERAL) {
    return true;
  }
  const normalized = {
    ...rec,
    createdByEmail: rec.createdByEmail || rec.requestedBy || rec.createdBy || ''
  };
  // v6.11.68 (Item 10): ADOS (ados@timestravel.vn) can view & request VAT like Sales on her own orders (cannot issue VAT)
  if (isAdosSalesActor(actor)) {
    const actorEmail = normalizeEmail(actor.email || '');
    const reqBy = normalizeEmail(rec.requestedBy || rec.createdByEmail || rec.createdBy || '');
    if (isOwnOrderForActor(actor, rec) || (actorEmail && reqBy && actorEmail === reqBy)) {
      return true;
    }
    return canActorViewScopedRecord(actor, normalized, opts);
  }
  // v6.11.58: Payment Accountant (NV007) with BX=TRUE (canRequestVatInvoice) can view/request VAT
  // within her assigned dataScope ('all' / 'branch' / 'own') independently of BK=FALSE.
  // When BX is NOT ticked -> strictly return false; NEVER enables BK / verify / issue / tax export!
  if (subrole === ACCOUNTING_SUBROLES.PAYMENT) {
    if (!hasVatRequestPermission(actor)) return false;
    const actorEmail = normalizeEmail(actor.email || '');
    const reqBy = normalizeEmail(rec.requestedBy || rec.createdByEmail || rec.createdBy || '');
    if (isOwnOrderForActor(actor, rec) || (actorEmail && reqBy && actorEmail === reqBy)) {
      return true;
    }
    const scope = String(actor.dataScope || 'own').trim().toLowerCase();
    if (scope === 'own') return false;
    if (scope === 'branch') {
      const actorBranch = formatCanonicalBranchCode(actor.branchCode || actor.branch || '');
      const ownerEmail = normalizeEmail(rec.salesEmail || rec.ownerEmail || rec.createdByEmail || rec.requestedBy || '');
      const recBranch = formatCanonicalBranchCode(
        rec.branchCode
        || rec.branch
        || (opts?.staffBranchByEmail && ownerEmail ? opts.staffBranchByEmail[ownerEmail] : '')
        || ''
      );
      return Boolean(actorBranch && recBranch && actorBranch === recBranch);
    }
    return canActorViewScopedRecord(actor, normalized, opts);
  }
  return canActorViewScopedRecord(actor, normalized, opts);
}

/**
 * M35.16: Read-only order VAT quick-view scope check.
 * Allows every internal KLV role permitted to view the order (Founder, SuperAdmin, General Accountant,
 * Tax Accountant, Payment Accountant within assigned dataScope, Operator, Branch Manager within branch,
 * and assigned Sales for own orders) WITHOUT granting any mutating VAT permission.
 */
function canActorViewOrderForVatReadOnly(actor, rec, opts = {}) {
  if (!actor || !rec) return false;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  if (actor.isCtv === true || role === 'ctv') return false;
  if (
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || actor.isFounder === true
    || role === 'founder'
  ) {
    return true;
  }
  const subrole = resolveAccountingSubrole(actor);
  if (
    hasVatManagePermission(actor)
    || subrole === ACCOUNTING_SUBROLES.TAX
    || subrole === ACCOUNTING_SUBROLES.GENERAL
    || actor.isOperator === true
    || role === 'operator'
    || role === 'ops_operator'
  ) {
    return true;
  }
  const normalized = {
    ...rec,
    createdByEmail: rec.createdByEmail || rec.requestedBy || rec.createdBy || ''
  };
  if (subrole === ACCOUNTING_SUBROLES.PAYMENT || actor.isPaymentAccountant === true) {
    const actorEmail = normalizeEmail(actor.email || '');
    const reqBy = normalizeEmail(rec.requestedBy || rec.createdByEmail || rec.createdBy || '');
    if (isOwnOrderForActor(actor, rec) || (actorEmail && reqBy && actorEmail === reqBy)) {
      return true;
    }
    const scope = String(actor.dataScope || 'all').trim().toLowerCase();
    if (scope === 'own') return false;
    if (scope === 'branch') {
      const actorBranch = formatCanonicalBranchCode(actor.branchCode || actor.branch || '');
      const ownerEmail = normalizeEmail(rec.salesEmail || rec.ownerEmail || rec.createdByEmail || rec.requestedBy || '');
      const recBranch = formatCanonicalBranchCode(
        rec.branchCode
        || rec.branch
        || (opts?.staffBranchByEmail && ownerEmail ? opts.staffBranchByEmail[ownerEmail] : '')
        || ''
      );
      return Boolean(actorBranch && recBranch && actorBranch === recBranch);
    }
    return true;
  }
  return canActorViewScopedRecord(actor, normalized, opts);
}

function isBranchScopedOrderViewer(actor) {
  if (isBranchScopedVatActor(actor)) return true;
  if (!actor || typeof actor !== 'object') return false;
  const subrole = resolveAccountingSubrole(actor);
  if (subrole === ACCOUNTING_SUBROLES.PAYMENT || actor.isPaymentAccountant === true) {
    return String(actor.dataScope || 'all').trim().toLowerCase() === 'branch';
  }
  return false;
}

function canActorVerifyOrIssueInvoice(actor, config = null) {
  if (!actor || typeof actor !== 'object') return false;
  const subrole = resolveAccountingSubrole(actor);
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  // Hard-block Sales, ADOS, Payment Accountant, Manager, Operator, Product, CTV (real & Persona)
  if (
    isAdosSalesActor(actor)
    || subrole === ACCOUNTING_SUBROLES.PAYMENT
    || role === 'sales'
    || role === 'manager'
    || role === 'ops_manager'
    || role === 'operator'
    || role === 'ops_operator'
    || role === 'product'
    || role === 'ops_product'
    || role === 'ctv'
    || actor.isSales === true
    || actor.isCtv === true
  ) {
    return false;
  }
  // T23-M08: Explicit Pilot Persona VAT testing flag (active ONLY on pilot env)
  if (actor.canPilotTestVatIssue === true) {
    if (config && config.activeDataEnv !== 'pilot') return false;
    return subrole === ACCOUNTING_SUBROLES.TAX || subrole === ACCOUNTING_SUBROLES.GENERAL;
  }
  if (isPilotPersonaReadOnly(actor)) return false;
  if (actor.isSuperAdmin === true || actor.isFounder === true || actor.isFounderViewer === true || role === 'founder') return true;
  if (isCheckboxRbacSource(actor.rbacSource)) {
    return Boolean(hasVatManagePermission(actor));
  }
  if (subrole === ACCOUNTING_SUBROLES.TAX || subrole === ACCOUNTING_SUBROLES.GENERAL) return true;
  return Boolean(actor.isAccountant && actor.canIssueVat !== false);
}

function canActorReadOrExportTax(actor, config = null) {
  if (!actor || typeof actor !== 'object') return false;
  const subrole = resolveAccountingSubrole(actor);
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  if (
    subrole === ACCOUNTING_SUBROLES.PAYMENT
    || role === 'sales'
    || role === 'manager'
    || role === 'ops_manager'
    || role === 'operator'
    || role === 'ops_operator'
    || role === 'product'
    || role === 'ops_product'
    || role === 'ctv'
    || actor.isSales === true
    || actor.isCtv === true
  ) {
    return false;
  }
  if (actor.isSuperAdmin === true || actor.isFounder === true || actor.isFounderViewer === true || role === 'founder') {
    return true;
  }
  if (canActorVerifyOrIssueInvoice(actor, config)) return true;
  if (hasVatManagePermission(actor)) return true;
  return subrole === ACCOUNTING_SUBROLES.TAX || subrole === ACCOUNTING_SUBROLES.GENERAL;
}

function assertTaxManageReadAllowed(actor, config, corsHeaders) {
  if (canActorReadOrExportTax(actor, config)) return null;
  return jsonResponse(
    {
      ok: false,
      error: 'TAX_PERMISSION_DENIED',
      message: 'Chỉ Kế toán Thuế (BK), Kế toán Tổng hợp hoặc Founder mới có quyền truy cập và xuất dữ liệu thuế.'
    },
    403,
    corsHeaders
  );
}

async function listCollectionBounded(env, saToken, collection, fetcher, maxPages = 5, pageSize = 500) {
  const all = [];
  let pageToken = '';
  for (let i = 0; i < maxPages; i++) {
    const page = await fsListCollection(env, saToken, collection, { pageSize, pageToken }, fetcher);
    const docs = Array.isArray(page?.docs) ? page.docs : [];
    all.push(...docs);
    pageToken = String(page?.nextPageToken || '').trim();
    if (!pageToken) break;
  }
  return all;
}

function normalizePartyNameTokens(raw) {
  const stopWords = new Set([
    'cong', 'ty', 'cty', 'tnhh', 'cp', 'co', 'phan', 'mtv', 'tm', 'dv', 'dl',
    'du', 'lich', 'thuong', 'mai', 'dich', 'vu', 'ong', 'ba', 'anh', 'chi',
    'mr', 'ms', 'mrs', 'ltd', 'jsc', 'company', 'limited', 'tk', 'ctk'
  ]);
  const cleaned = foldVi(raw).replace(/[^a-z0-9\s]+/g, ' ').trim();
  if (!cleaned) return [];
  return cleaned.split(/\s+/).filter((t) => t.length >= 2 && !stopWords.has(t));
}

function partyNamesLikelyMatch(nameA, nameB) {
  const aFold = foldVi(nameA).replace(/[^a-z0-9\s]+/g, ' ').replace(/\s+/g, ' ').trim();
  const bFold = foldVi(nameB).replace(/[^a-z0-9\s]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!aFold || !bFold) return false;
  if (aFold === bFold || aFold.includes(bFold) || bFold.includes(aFold)) return true;
  const tokA = normalizePartyNameTokens(nameA);
  const tokB = normalizePartyNameTokens(nameB);
  if (!tokA.length || !tokB.length) return false;
  const setB = new Set(tokB);
  let overlap = 0;
  for (const t of tokA) {
    if (setB.has(t)) overlap += 1;
  }
  const minLen = Math.min(tokA.length, tokB.length);
  return overlap >= Math.min(2, minLen) && (overlap / minLen) >= 0.6;
}

export function evaluatePayerMismatch({ payerNames = [], guestRepName = '', companyName = '', ctvName = '' } = {}) {
  const cleanPayers = Array.from(
    new Set(
      (Array.isArray(payerNames) ? payerNames : [payerNames])
        .map((p) => sanitizeOpsText(p || '', 160))
        .filter(Boolean)
    )
  );
  if (!cleanPayers.length) {
    return {
      payerNames: [],
      payerName: '',
      payerMismatchWarning: false,
      refundAndRecollectSuggested: false,
      payerMismatchReason: ''
    };
  }
  const targets = [companyName, guestRepName, ctvName]
    .map((t) => sanitizeOpsText(t || '', 200))
    .filter(Boolean);
  if (!targets.length) {
    return {
      payerNames: cleanPayers,
      payerName: cleanPayers[0],
      payerMismatchWarning: false,
      refundAndRecollectSuggested: false,
      payerMismatchReason: ''
    };
  }

  const mismatched = cleanPayers.filter((payer) => !targets.some((target) => partyNamesLikelyMatch(payer, target)));
  if (mismatched.length > 0) {
    const labelTarget = companyName || guestRepName || ctvName;
    return {
      payerNames: cleanPayers,
      payerName: mismatched[0],
      payerMismatchWarning: true,
      refundAndRecollectSuggested: true,
      payerMismatchReason: `Người chuyển khoản (${mismatched[0]}) khác tên khách/đơn vị xuất hóa đơn (${labelTarget}) — đề xuất hoàn và thu lại đúng TK.`
    };
  }
  return {
    payerNames: cleanPayers,
    payerName: cleanPayers[0],
    payerMismatchWarning: false,
    refundAndRecollectSuggested: false,
    payerMismatchReason: ''
  };
}

export function evaluateVatDueAlert({ status = '', checkOut = '', checkIn = '', serviceDate = '', nowMs = Date.now() } = {}) {
  const normSt = String(status || '').trim().toLowerCase();
  if (normSt === INVOICE_STATUSES.ISSUED) {
    return { dueAlert: 'none', dueSoon: false, overdue: false, daysFromCheckout: null, dueLabel: '' };
  }
  const refIso = normalizeIsoDate(checkOut) || normalizeIsoDate(serviceDate) || normalizeIsoDate(checkIn);
  if (!refIso) {
    return { dueAlert: 'none', dueSoon: false, overdue: false, daysFromCheckout: null, dueLabel: '' };
  }
  const refParts = parseIsoDateParts(refIso);
  const vnTodayIso = getVnDateParts(nowMs).isoDate;
  const todayParts = parseIsoDateParts(vnTodayIso);
  if (!refParts || !todayParts) {
    return { dueAlert: 'none', dueSoon: false, overdue: false, daysFromCheckout: null, dueLabel: '' };
  }
  const daysDiff = Math.round((refParts.ms - todayParts.ms) / 86400000);
  if (daysDiff < 0) {
    const pastDays = Math.abs(daysDiff);
    return {
      dueAlert: 'overdue',
      dueSoon: false,
      overdue: true,
      daysFromCheckout: daysDiff,
      dueLabel: `Quá hạn xuất HĐ (${pastDays} ngày sau check-out)`
    };
  }
  if (daysDiff <= 2) {
    return {
      dueAlert: 'due_soon',
      dueSoon: true,
      overdue: false,
      daysFromCheckout: daysDiff,
      dueLabel: daysDiff === 0 ? 'Đến hạn xuất HĐ hôm nay' : `Sắp đến hạn xuất HĐ (còn ${daysDiff} ngày)`
    };
  }
  return { dueAlert: 'none', dueSoon: false, overdue: false, daysFromCheckout: daysDiff, dueLabel: '' };
}

function parseInputInvoiceFields(body = {}, existing = {}) {
  const inputInvoiceNumber = body?.inputInvoiceNumber !== undefined
    ? sanitizeOpsText(body.inputInvoiceNumber || '', 80)
    : sanitizeOpsText(existing?.inputInvoiceNumber || '', 80);
  const inputInvoiceSymbol = body?.inputInvoiceSymbol !== undefined
    ? sanitizeOpsText(body.inputInvoiceSymbol || '', 40)
    : sanitizeOpsText(existing?.inputInvoiceSymbol || '', 40);
  const inputInvoiceSupplierName = body?.inputInvoiceSupplierName !== undefined
    ? sanitizeOpsText(body.inputInvoiceSupplierName || '', 200)
    : sanitizeOpsText(existing?.inputInvoiceSupplierName || '', 200);
  const inputInvoiceReceivedAt = body?.inputInvoiceReceivedAt !== undefined
    ? normalizeIsoDate(body.inputInvoiceReceivedAt || '')
    : normalizeIsoDate(existing?.inputInvoiceReceivedAt || '');

  let inputInvoiceAmount = existing?.inputInvoiceAmount ?? null;
  if (body?.inputInvoiceAmount !== undefined && body?.inputInvoiceAmount !== null && body?.inputInvoiceAmount !== '') {
    const parsedAmt = Math.round(Number(body.inputInvoiceAmount));
    if (Number.isFinite(parsedAmt) && parsedAmt >= 0) {
      inputInvoiceAmount = parsedAmt;
    }
  } else if (body?.inputInvoiceAmount === '' || body?.inputInvoiceAmount === null) {
    inputInvoiceAmount = null;
  }

  return {
    inputInvoiceNumber,
    inputInvoiceSymbol,
    inputInvoiceAmount,
    inputInvoiceSupplierName,
    inputInvoiceReceivedAt
  };
}

function appendVatComment(existingComments, text, actor, nowIso) {
  const list = Array.isArray(existingComments) ? existingComments.slice(-49) : [];
  const cleanText = sanitizeOpsText(text || '', 600);
  if (!cleanText) return list;
  const subrole = resolveAccountingSubrole(actor);
  list.push({
    commentId: `vcmt_${Date.now()}_${list.length + 1}`,
    text: cleanText,
    authorEmail: String(actor?.email || '').trim().toLowerCase(),
    authorName: sanitizeOpsText(actor?.name || actor?.email || '', 80),
    authorRole: subrole || String(actor?.staffRole || actor?.role || 'staff').trim().toLowerCase(),
    createdAt: nowIso
  });
  return list;
}

function safeNotifyVatEventInTx(tx, opts) {
  try {
    writeDeterministicNotificationInTx(tx, opts);
  } catch {
    // Non-blocking bell notification write
  }
}

function indexOrderItemsByOrderCode(itemRows = [], targetEnv = 'pilot') {
  const map = new Map();
  for (const row of (Array.isArray(itemRows) ? itemRows : [])) {
    const it = row?.data || {};
    if (!it || typeof it !== 'object') continue;
    if (it.isDeleted === true || String(it.status || '').trim().toLowerCase() === 'deleted') continue;
    if (it.dataEnv) {
      const recEnv = it.dataEnv === 'live' ? 'live' : 'pilot';
      if (recEnv !== targetEnv) continue;
    }
    const code = cleanOpsDocId(it.orderCode || it.orderId || '', 40).toUpperCase();
    if (!code) continue;
    if (!map.has(code)) map.set(code, []);
    map.get(code).push({ ...it, itemId: it.itemId || row.id || '' });
  }
  return map;
}

function attachItemsToOrder(order, itemsByOrderCode) {
  const code = cleanOpsDocId(order?.orderCode || order?.id || '', 40).toUpperCase();
  const attached = (code && itemsByOrderCode?.get(code)) || [];
  const existing = Array.isArray(order?.items) ? order.items : [];
  return {
    ...order,
    items: attached.length > 0 ? attached : existing
  };
}

function isReceiptVoucherCandidate(v) {
  if (!v || typeof v !== 'object') return false;
  const dir = String(v.direction || '').trim().toUpperCase();
  if (dir === 'OUT') return false;
  const voucherNo = String(v.voucherNo || v.voucherId || '').trim().toUpperCase();
  if (/^(?:CQ|DNC|PC|PAYREQ|ADV)/i.test(voucherNo)) return false;
  const vt = normalizeVoucherType(v.voucherType);
  if (vt === VOUCHER_TYPES.PAYMENT) return false;
  return Boolean(
    vt === VOUCHER_TYPES.RECEIPT
    || /^PTC/i.test(voucherNo)
    || dir === 'IN'
    || String(v.voucherType || '').trim().toUpperCase() === 'PTC'
    || String(v.voucherType || '').trim().toUpperCase() === 'PENDING_RECEIPT'
  );
}

function extractStrictBankStatementPayerName(rec) {
  if (!rec || typeof rec !== 'object') return '';
  const verSt = String(rec.payerVerificationStatus || '').trim().toLowerCase();
  const explicitBankPayer = sanitizeOpsText(
    rec.bankPayerName || rec.bankCounterpartyName || '',
    160
  );
  if (explicitBankPayer) return explicitBankPayer;
  if (verSt === 'unverified_qr' || verSt === 'unverified_statement') return '';
  return sanitizeOpsText(
    rec.senderName || rec.payerName || rec.remitterName || rec.counterpartyName || rec.partnerName || '',
    160
  );
}

function isInactiveAllocationStatus(rawStatus) {
  const st = String(rawStatus || '').trim().toLowerCase();
  return ['void', 'voided', 'cancelled', 'canceled', 'deleted', 'reversed', 'rejected'].includes(st);
}

function isVerifiedBankTxForReceipt(bt) {
  if (!bt || typeof bt !== 'object') return false;
  if (bt.isDeleted === true || bt.isVerified === false || bt.isFundTransfer === true || bt.waitingBankStatement === true) {
    return false;
  }
  const dir = String(bt.direction || '').trim().toUpperCase();
  if (dir === 'OUT') return false;
  const st = String(bt.status || '').trim().toLowerCase();
  if (['void', 'voided', 'cancelled', 'canceled', 'deleted', 'rejected', 'pending', 'unverified', 'unallocated', 'unmatched', 'draft'].includes(st)) {
    return false;
  }
  const recSt = String(bt.reconcileStatus || bt.allocationStatus || '').trim().toLowerCase();
  if (['pending', 'unreconciled', 'unallocated', 'unmatched', 'void', 'voided', 'cancelled', 'deleted', 'rejected'].includes(recSt)) {
    return false;
  }
  return true;
}

/**
 * Combine verified ops_vouchers_cash receipts + ops_payment_allocations + ops_bank_transactions
 * into deduplicated confirmed receipt records with STRICT bank statement remitter provenance
 * (Đối soát 2027 Col H senderName / TK PL Col O payerName — NEVER guestRepName / customerName / vat.buyerName).
 */
function buildBankEnrichedReceiptRecords(voucherRows = [], allocationRows = [], bankTxRows = [], targetEnv = 'pilot') {
  const bankTxById = new Map();
  const envBankTxs = [];
  for (const row of (Array.isArray(bankTxRows) ? bankTxRows : [])) {
    const bt = row?.data && typeof row.data === 'object' ? { ...row.data, id: row.id || '' } : row;
    if (!bt || typeof bt !== 'object') continue;
    const recEnv = bt.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    const txId = String(bt.txId || bt.bankTxId || bt.id || '').trim();
    if (txId) bankTxById.set(txId, bt);
    if (bt.id && bt.id !== txId) bankTxById.set(String(bt.id).trim(), bt);
    envBankTxs.push(bt);
  }

  const expandedRecords = [];
  const seenOrderVoucher = new Set();
  const seenOrderBankTx = new Set();

  for (const row of (Array.isArray(voucherRows) ? voucherRows : [])) {
    const v = row?.data && typeof row.data === 'object' ? { ...row.data, id: row.id || '' } : row;
    if (!v || typeof v !== 'object') continue;
    const recEnv = v.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;

    const allocList = Array.isArray(v.allocations)
      ? v.allocations
      : (Array.isArray(v.orderAllocations) ? v.orderAllocations : null);
    const { allocations: _a, orderAllocations: _oa, matchedOrders: _mo, ...baseV } = v;
    const vNo = String(baseV.voucherNo || baseV.voucherId || baseV.id || '').trim().toUpperCase();
    const linkedTxId = String(baseV.bankTxId || baseV.linkedBankTxId || baseV.reconciledBankTxId || baseV.txId || '').trim();
    const linkedBt = linkedTxId ? (bankTxById.get(linkedTxId) || null) : null;
    const btPayer = linkedBt ? extractStrictBankStatementPayerName(linkedBt) : '';
    const btRef = sanitizeOpsText(linkedBt?.txRef || linkedBt?.bankRef || '', 80);

    const pieces = allocList && allocList.length > 0
      ? allocList
        .filter((a) => a && typeof a === 'object' && !isInactiveAllocationStatus(a.status))
        .map((a) => {
          const aTxId = String(a.txId || a.bankTxId || linkedTxId || '').trim();
          const aBt = aTxId ? (bankTxById.get(aTxId) || linkedBt) : linkedBt;
          const aBtPayer = aBt ? extractStrictBankStatementPayerName(aBt) : btPayer;
          const resolvedBankPayer = sanitizeOpsText(
            a.bankPayerName || a.senderName || baseV.bankPayerName || baseV.bankCounterpartyName || aBtPayer || '',
            160
          );
          const rawVerSt = String(a.payerVerificationStatus || baseV.payerVerificationStatus || '').trim().toLowerCase();
          return {
            ...baseV,
            orderCode: cleanOpsDocId(a.orderCode || '', 40).toUpperCase(),
            amount: a.amount ?? a.allocatedAmount ?? a.amountVnd ?? baseV.amount,
            bankTxId: aTxId,
            bankRef: sanitizeOpsText(a.bankRef || a.txRef || baseV.bankRef || baseV.txRef || btRef || '', 80),
            bankPayerName: resolvedBankPayer,
            payerVerificationStatus: resolvedBankPayer
              ? (rawVerSt === 'unverified_qr' || rawVerSt === 'unverified_statement' ? 'verified_bank_statement' : rawVerSt)
              : rawVerSt
          };
        })
        .filter((ev) => Boolean(ev.orderCode))
      : [{
        ...baseV,
        orderCode: cleanOpsDocId(baseV.orderCode || '', 40).toUpperCase(),
        bankTxId: linkedTxId,
        bankRef: sanitizeOpsText(baseV.bankRef || baseV.txRef || btRef || '', 80),
        bankPayerName: sanitizeOpsText(baseV.bankPayerName || baseV.bankCounterpartyName || btPayer || '', 160),
        payerVerificationStatus: (baseV.bankPayerName || baseV.bankCounterpartyName || btPayer)
          ? (
            ['unverified_qr', 'unverified_statement'].includes(String(baseV.payerVerificationStatus || '').trim().toLowerCase())
              ? 'verified_bank_statement'
              : String(baseV.payerVerificationStatus || '')
          )
          : String(baseV.payerVerificationStatus || '')
      }].filter((ev) => Boolean(ev.orderCode));

    for (const ev of pieces) {
      expandedRecords.push(ev);
      if (isConfirmedReceiptForTax(ev)) {
        if (vNo) seenOrderVoucher.add(`${ev.orderCode}::${vNo}`);
        if (ev.bankTxId) seenOrderBankTx.add(`${ev.orderCode}::${ev.bankTxId}`);
      }
    }
  }

  // Merge active IN ops_payment_allocations joined with ops_bank_transactions (e.g., allocate_bank_tx without PT doc)
  for (const row of (Array.isArray(allocationRows) ? allocationRows : [])) {
    const a = row?.data && typeof row.data === 'object' ? { ...row.data, allocationId: row.data.allocationId || row.id || '' } : row;
    if (!a || typeof a !== 'object') continue;
    const recEnv = a.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    if (a.isDeleted === true || isInactiveAllocationStatus(a.status)) continue;
    const dir = String(a.direction || 'IN').trim().toUpperCase();
    if (dir === 'OUT') continue;
    const orderCode = cleanOpsDocId(a.orderCode || '', 40).toUpperCase();
    if (!orderCode) continue;

    const aVoucherNo = String(a.voucherNo || '').trim().toUpperCase();
    const aTxId = String(a.txId || a.bankTxId || '').trim();
    if (aVoucherNo && seenOrderVoucher.has(`${orderCode}::${aVoucherNo}`)) continue;
    if (aTxId && seenOrderBankTx.has(`${orderCode}::${aTxId}`)) continue;

    const bt = aTxId ? (bankTxById.get(aTxId) || null) : null;
    if (bt && !isVerifiedBankTxForReceipt(bt)) continue;

    const amt = Math.max(0, Math.round(Number(a.amount ?? a.allocatedAmount ?? a.amountVnd) || 0));
    if (amt <= 0) continue;

    const bankPayer = sanitizeOpsText(
      a.bankPayerName
        || a.senderName
        || (bt ? extractStrictBankStatementPayerName(bt) : '')
        || a.payerName
        || '',
      160
    );
    const syntheticReceipt = {
      voucherType: VOUCHER_TYPES.RECEIPT,
      direction: 'IN',
      dataEnv: targetEnv,
      orderCode,
      amount: amt,
      status: 'active',
      isVerified: true,
      isReconciled: true,
      accountGroup: a.accountGroup || bt?.accountGroup || 'COMPANY_ACCOUNT',
      fundAccountGroup: a.fundAccountGroup || bt?.fundAccountGroup || bt?.reconcileAccountGroup || '',
      sheetTab: a.sheetTab || bt?.sheetTab || '',
      bankTxId: aTxId,
      bankRef: sanitizeOpsText(a.txRef || a.bankRef || bt?.txRef || bt?.bankRef || '', 80),
      bankPayerName: bankPayer,
      payerVerificationStatus: bankPayer ? 'verified_bank_statement' : 'unverified_statement'
    };
    expandedRecords.push(syntheticReceipt);
    if (aVoucherNo) seenOrderVoucher.add(`${orderCode}::${aVoucherNo}`);
    if (aTxId) seenOrderBankTx.add(`${orderCode}::${aTxId}`);
  }

  // Merge directly matched & verified ops_bank_transactions (with orderCode set directly, no allocation/voucher yet)
  for (const bt of envBankTxs) {
    if (!isVerifiedBankTxForReceipt(bt)) continue;
    const orderCode = cleanOpsDocId(bt.orderCode || bt.matchedOrderCode || '', 40).toUpperCase();
    if (!orderCode) continue;
    const txId = String(bt.txId || bt.bankTxId || bt.id || '').trim();
    if (txId && seenOrderBankTx.has(`${orderCode}::${txId}`)) continue;
    const linkedVNo = String(bt.voucherNo || bt.linkedVoucherNo || '').trim().toUpperCase();
    if (linkedVNo && seenOrderVoucher.has(`${orderCode}::${linkedVNo}`)) continue;

    const amt = Math.max(0, Math.round(Number(bt.amount ?? bt.creditAmount ?? bt.amountVnd) || 0));
    if (amt <= 0) continue;

    const bankPayer = extractStrictBankStatementPayerName(bt);
    expandedRecords.push({
      voucherType: VOUCHER_TYPES.RECEIPT,
      direction: 'IN',
      dataEnv: targetEnv,
      orderCode,
      amount: amt,
      status: 'active',
      isVerified: true,
      isReconciled: true,
      accountGroup: bt.accountGroup || 'COMPANY_ACCOUNT',
      fundAccountGroup: bt.fundAccountGroup || bt.reconcileAccountGroup || '',
      sheetTab: bt.sheetTab || '',
      bankTxId: txId,
      bankRef: sanitizeOpsText(bt.txRef || bt.bankRef || '', 80),
      bankPayerName: bankPayer,
      payerVerificationStatus: bankPayer ? 'verified_bank_statement' : 'unverified_statement'
    });
    if (txId) seenOrderBankTx.add(`${orderCode}::${txId}`);
  }

  return expandedRecords;
}

/* ==================== SHARED QUEUE BUILDER ==================== */

async function buildVatQueuesData(env, saToken, actor, body, config, fetcher, nowMs = Date.now()) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const qFold = foldVi(body?.q || '');
  const statusFilter = body?.status && String(body.status).toUpperCase() !== 'ALL'
    ? String(body.status).trim().toLowerCase()
    : '';
  const limit = Math.min(500, Math.max(1, Math.floor(Number(body?.limit) || 250)));

  const [invRows, orderRows, voucherRows, itemRows, allocationRows, bankTxRows] = await Promise.all([
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.INVOICE_REQUESTS, fetcher),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDERS, fetcher),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.VOUCHERS_CASH, fetcher),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDER_ITEMS, fetcher).catch(() => []),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, fetcher, 2, 500).catch(() => []),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.BANK_TRANSACTIONS, fetcher, 2, 500).catch(() => [])
  ]);

  const itemsByOrderCode = indexOrderItemsByOrderCode(itemRows, targetEnv);

  const needsBranchLookup = isBranchScopedVatActor(actor)
    && (
      invRows.some((r) => !formatCanonicalBranchCode(r?.data?.branchCode || r?.data?.branch || ''))
      || orderRows.some((r) => !formatCanonicalBranchCode(r?.data?.branchCode || r?.data?.branch || ''))
    );
  const staffBranchByEmail = needsBranchLookup
    ? await loadStaffBranchByEmail(env, saToken, fetcher)
    : null;

  const ordersByCode = new Map();
  for (const row of orderRows) {
    const d = row?.data || {};
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    const code = cleanOpsDocId(d.orderCode || row.id || '', 40).toUpperCase();
    if (!code) continue;
    if (d.isDeleted === true || d.status === 'deleted') continue;
    ordersByCode.set(code, attachItemsToOrder({ ...d, orderCode: code, dataEnv: recEnv }, itemsByOrderCode));
  }

  // Index receipt vouchers + reconciled bank allocations/transactions by orderCode
  const receiptInfoByOrder = new Map();
  const confirmedVouchersByOrder = new Map();
  const allConfirmedVouchers = [];
  const anyReceiptOrderSet = new Set();
  const enrichedReceiptRecords = buildBankEnrichedReceiptRecords(voucherRows, allocationRows, bankTxRows, targetEnv);
  for (const ev of enrichedReceiptRecords) {
    const orderCode = ev.orderCode;
    if (isReceiptVoucherCandidate(ev)) {
      anyReceiptOrderSet.add(orderCode);
    }
    if (!isConfirmedReceiptForTax(ev)) continue;
    const vt = normalizeVoucherType(ev.voucherType);
    if (vt === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT) continue;
    const amt = Math.max(0, Math.round(Number(ev.amount ?? ev.allocatedAmount ?? ev.amountVnd) || 0));
    const grp = normalizeAccountGroup(ev.accountGroup);
    const payer = extractStrictBankStatementPayerName(ev);

    if (!confirmedVouchersByOrder.has(orderCode)) confirmedVouchersByOrder.set(orderCode, []);
    confirmedVouchersByOrder.get(orderCode).push(ev);
    allConfirmedVouchers.push(ev);

    if (!receiptInfoByOrder.has(orderCode)) {
      receiptInfoByOrder.set(orderCode, {
        actualReceived: 0,
        companyBankReceivedAmount: 0,
        hasCompanyBankReceipt: false,
        payerNames: []
      });
    }
    const info = receiptInfoByOrder.get(orderCode);
    if (amt > 0) {
      info.actualReceived += amt;
    }
    if (grp === ACCOUNT_GROUPS.COMPANY && amt > 0) {
      info.companyBankReceivedAmount += amt;
      info.hasCompanyBankReceipt = true;
    }
    if (payer && !info.payerNames.includes(payer)) {
      info.payerNames.push(payer);
    }
  }

  const requestedOrderCodes = new Set();
  const requestedQueue = [];

  for (const row of invRows) {
    const d = row?.data || {};
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    const st = String(d.status || INVOICE_STATUSES.REQUESTED).trim().toLowerCase();
    if (st === 'voided' && body?.includeVoided !== true) continue;

    const orderCode = cleanOpsDocId(d.orderCode || '', 40).toUpperCase();
    const order = orderCode ? ordersByCode.get(orderCode) : null;
    const scopeCheckObj = {
      ...d,
      branchCode: d.branchCode || order?.branchCode || '',
      branch: d.branch || order?.branch || '',
      salesEmail: d.salesEmail || order?.salesEmail || ''
    };
    if (!canActorViewOrderOrRequest(actor, scopeCheckObj, { staffBranchByEmail })) continue;

    if (orderCode) requestedOrderCodes.add(orderCode);
    if (statusFilter && st !== statusFilter) continue;

    const recInfo = (orderCode && receiptInfoByOrder.get(orderCode)) || {
      companyBankReceivedAmount: 0,
      hasCompanyBankReceipt: false,
      payerNames: []
    };
    const maskHasCompany = Boolean(order && (Number(order.confirmedAccountMask) & 1) !== 0);
    const hasCompanyBankReceipt = recInfo.hasCompanyBankReceipt || maskHasCompany;
    const allPayers = [...recInfo.payerNames];
    if (d.payerName && !allPayers.includes(d.payerName)) allPayers.push(d.payerName);
    if (order?.lastPayerName && !allPayers.includes(order.lastPayerName)) allPayers.push(order.lastPayerName);

    const guestRepName = sanitizeOpsText(d.guestRepName || order?.guestRepName || '', 120);
    const buyerType = normalizeBuyerType(d.buyerType);
    const companyName = sanitizeOpsText(d.companyName || d.buyerName || '', 200);
    const ctvName = sanitizeOpsText(order?.ctvName || '', 120);
    const payerCheck = evaluatePayerMismatch({
      payerNames: allPayers,
      guestRepName,
      companyName,
      ctvName
    });
    const dueCheck = evaluateVatDueAlert({
      status: st,
      checkOut: order?.checkOut || d.checkOut || '',
      checkIn: order?.checkIn || d.checkIn || '',
      serviceDate: order?.serviceDate || d.serviceDate || '',
      nowMs
    });

    const effectiveDeadline = resolveEffectiveInternalDeadline(d, order, { vnTodayIso: getVnDateParts(nowMs).isoDate });
    const vatBucket = resolveVatOpenQueueBucket(d, order);
    const safeOrderProjection = order
      ? projectTaxSafeOrderRow(order, {
        vatRequest: d,
        confirmedReceipts: confirmedVouchersByOrder.get(orderCode) || [],
        hasAnyReceiptRecord: anyReceiptOrderSet.has(orderCode),
        vnTodayIso: getVnDateParts(nowMs).isoDate
      })
      : null;

    const isOrderCancelled = Boolean(
      isOrderStatusCancelled(order?.status)
      || d.orderCancelled === true
      || isOrderStatusCancelled(d.orderStatus)
      || st === 'cancelled_order'
    );
    const isIssued = st === INVOICE_STATUSES.ISSUED;
    const orderCancelledAfterIssue = Boolean(d.orderCancelledAfterIssue === true || (isOrderCancelled && isIssued));
    const canIssueNewVat = !isOrderCancelled && !isIssued;
    const effectiveOrderStatus = isOrderCancelled
      ? 'cancelled'
      : String(order?.status || d.orderStatus || 'confirmed').trim().toLowerCase();
    const effectiveStatus = (isOrderCancelled && !isIssued) ? 'cancelled_order' : st;
    const resolvedInvoiceNumber = sanitizeOpsText(d.invoiceNumber || order?.invoiceNumber || '', 80);
    const cancelWarning = orderCancelledAfterIssue
      ? 'Đơn đã hủy sau khi xuất HĐ'
      : (isOrderCancelled ? 'Đơn đã hủy — dừng xuất hóa đơn mới' : '');

    const item = {
      ...d,
      requestId: d.requestId || row.id,
      dataEnv: recEnv,
      orderCode,
      orderStatus: effectiveOrderStatus,
      orderStatusLabelVi: safeOrderProjection?.orderStatusLabelVi || (isOrderCancelled ? 'Đã hủy' : 'Đã xác nhận'),
      isOrderCancelled,
      orderCancelled: isOrderCancelled,
      orderCancelledAfterIssue,
      canIssueNewVat,
      cancelWarning,
      invoiceNumber: resolvedInvoiceNumber,
      buyerType,
      buyerName: companyName,
      status: effectiveStatus,
      vatStatus: effectiveStatus,
      vatBucket,
      resubmittedAfterReturn: d.resubmittedAfterReturn === true,
      diffReasonChecked: d.diffReasonChecked === true,
      requestedBySales: d.requestedBySales !== false,
      internalDeadline: effectiveDeadline.isoDate,
      dueState: effectiveDeadline.dueState,
      bookedDate: normalizeIsoDate(order?.bookingDate || order?.bookedDate || safeOrderProjection?.bookedDate || d.bookedDate || d.createdAt || ''),
      checkIn: normalizeIsoDate(order?.checkIn || safeOrderProjection?.checkIn || d.checkIn || ''),
      checkOut: normalizeIsoDate(order?.checkOut || safeOrderProjection?.checkOut || d.checkOut || ''),
      serviceSummary: sanitizeOpsText(
        d.serviceSummary || safeOrderProjection?.serviceSummary || order?.orderName || order?.primaryServiceName || order?.supplierName || '',
        240
      ),
      roomSummary: sanitizeOpsText(
        d.roomSummary || safeOrderProjection?.roomSummary || order?.roomSummary || '',
        240
      ),
      roomCountDisplay: safeOrderProjection?.roomCountDisplay ?? '',
      supplierCodeDisplay: safeOrderProjection?.supplierCodeDisplay || '',
      payerEntity: safeOrderProjection?.payerEntity || null,
      payerEntityDisplay: safeOrderProjection?.payerEntityDisplay || '',
      needsVatWarning: safeOrderProjection?.needsVatWarning === true,
      isInternational: safeOrderProjection?.isInternational === true,
      orderDisplayName: safeOrderProjection?.orderDisplayName || '',
      guestRepName,
      companyName,
      totalReceivable: Math.max(0, Math.round(Number(order?.totalReceivable ?? d.totalReceivable) || 0)),
      actualReceived: safeOrderProjection
        ? safeOrderProjection.actualReceived
        : Math.max(0, Math.round(Number(recInfo.actualReceived) || 0)),
      requestedInvoiceAmount: d.requestedBySales === false
        ? null
        : Math.max(0, Math.round(Number(d.requestedInvoiceAmount ?? d.requestedAmount ?? d.totalAmount ?? d.invoiceAmount ?? order?.totalReceivable ?? d.totalReceivable) || 0)),
      totalAmount: Math.max(0, Math.round(Number(d.totalAmount ?? d.requestedInvoiceAmount ?? d.invoiceAmount ?? order?.totalReceivable ?? d.totalReceivable) || 0)),
      salesName: sanitizeOpsText(d.salesName || order?.salesName || order?.createdByName || safeOrderProjection?.createdByName || '', 80),
      branchCode: formatCanonicalBranchCode(d.branchCode || order?.branchCode || d.branch || order?.branch || ''),
      fieldsComplete: d.fieldsComplete !== undefined ? Boolean(d.fieldsComplete) : computeFieldsComplete(d),
      verificationStatus: d.verificationStatus || VERIFICATION_STATUSES.UNVERIFIED_MANUAL,
      hasCompanyBankReceipt,
      companyBankReceivedAmount: recInfo.companyBankReceivedAmount,
      ...payerCheck,
      ...dueCheck,
      comments: Array.isArray(d.comments) ? d.comments : [],
      history: Array.isArray(d.history) ? d.history : []
    };

    if (qFold) {
      const hay = foldVi([
        item.requestId,
        item.orderCode,
        item.taxCode,
        item.companyName,
        item.buyerEmail,
        item.invoiceNumber,
        item.guestRepName,
        item.salesName,
        item.serviceSummary,
        item.payerName
      ].join(' '));
      if (!hay.includes(qFold)) continue;
    }

    requestedQueue.push(item);
  }

  requestedQueue.sort((a, b) => {
    if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
    if (a.dueSoon !== b.dueSoon) return a.dueSoon ? -1 : 1;
    return String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''));
  });

  // Queue 2: Bookings that received money into COMPANY_ACCOUNT without any VAT request yet
  const companyBankUnrequestedQueue = [];
  for (const [orderCode, order] of ordersByCode.entries()) {
    if (order.status === 'cancelled' || order.status === 'deleted' || order.isDeleted === true) continue;
    if (requestedOrderCodes.has(orderCode)) continue;
    if (!canActorViewOrderOrRequest(actor, order, { staffBranchByEmail })) continue;

    const recInfo = receiptInfoByOrder.get(orderCode) || {
      companyBankReceivedAmount: 0,
      hasCompanyBankReceipt: false,
      payerNames: []
    };
    const maskHasCompany = (Number(order.confirmedAccountMask) & 1) !== 0;
    const hasCompanyReceipt = recInfo.hasCompanyBankReceipt || maskHasCompany;
    if (!hasCompanyReceipt) continue;

    const allPayers = [...recInfo.payerNames];
    if (order.lastPayerName && !allPayers.includes(order.lastPayerName)) {
      allPayers.push(order.lastPayerName);
    }

    const guestRepName = sanitizeOpsText(order.guestRepName || '', 120);
    const ctvName = sanitizeOpsText(order.ctvName || '', 120);
    const payerCheck = evaluatePayerMismatch({
      payerNames: allPayers,
      guestRepName,
      companyName: sanitizeOpsText(order.invoiceCompanyName || '', 200),
      ctvName
    });
    const dueCheck = evaluateVatDueAlert({
      status: 'unrequested',
      checkOut: order.checkOut || '',
      checkIn: order.checkIn || '',
      serviceDate: order.serviceDate || '',
      nowMs
    });

    const safeOrderProjection = projectTaxSafeOrderRow(order, {
      vatRequest: null,
      confirmedReceipts: confirmedVouchersByOrder.get(orderCode) || [],
      hasAnyReceiptRecord: anyReceiptOrderSet.has(orderCode),
      vnTodayIso: getVnDateParts(nowMs).isoDate
    });

    const entry = {
      orderCode,
      dataEnv: targetEnv,
      vatStatus: 'unrequested',
      status: 'unrequested',
      bookedDate: normalizeIsoDate(order.bookingDate || order.bookedDate || safeOrderProjection.bookedDate || order.createdAt || ''),
      checkIn: normalizeIsoDate(order.checkIn || safeOrderProjection.checkIn || ''),
      checkOut: normalizeIsoDate(order.checkOut || safeOrderProjection.checkOut || ''),
      serviceSummary: sanitizeOpsText(safeOrderProjection.serviceSummary || order.orderName || order.primaryServiceName || order.supplierName || '', 240),
      roomSummary: sanitizeOpsText(safeOrderProjection.roomSummary || order.roomSummary || '', 240),
      roomCountDisplay: safeOrderProjection.roomCountDisplay ?? '',
      guestRepName,
      ctvName,
      salesEmail: String(order.salesEmail || '').toLowerCase(),
      salesName: sanitizeOpsText(order.salesName || order.createdByName || safeOrderProjection.createdByName || '', 80),
      branch: sanitizeOpsText(order.branch || '', 40),
      branchCode: formatCanonicalBranchCode(order.branchCode || order.branch || ''),
      totalReceivable: Math.max(0, Math.round(Number(order.totalReceivable) || 0)),
      actualReceived: safeOrderProjection.actualReceived,
      requestedInvoiceAmount: null,
      hasCompanyBankReceipt: true,
      companyBankReceivedAmount: recInfo.companyBankReceivedAmount || safeOrderProjection.actualReceived,
      ...payerCheck,
      ...dueCheck,
      updatedAt: order.updatedAt || order.createdAt || ''
    };

    if (qFold) {
      const hay = foldVi([
        entry.orderCode,
        entry.guestRepName,
        entry.ctvName,
        entry.salesName,
        entry.serviceSummary,
        entry.payerName
      ].join(' '));
      if (!hay.includes(qFold)) continue;
    }

    companyBankUnrequestedQueue.push(entry);
  }

  companyBankUnrequestedQueue.sort((a, b) => {
    if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
    if (a.dueSoon !== b.dueSoon) return a.dueSoon ? -1 : 1;
    return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
  });

  const counts = {
    requestedTotal: requestedQueue.length,
    requestedPending: requestedQueue.filter((r) => !r.isOrderCancelled && (r.status === 'pending' || r.status === 'requested' || r.status === 'processing' || r.status === 'returned' || r.status === 'verified')).length,
    requestedProcessing: requestedQueue.filter((r) => !r.isOrderCancelled && r.status === 'processing').length,
    requestedReturned: requestedQueue.filter((r) => !r.isOrderCancelled && r.status === 'returned').length,
    requestedIssued: requestedQueue.filter((r) => r.status === 'issued').length,
    requestedCancelledOrder: requestedQueue.filter((r) => r.isOrderCancelled && r.status !== 'issued').length,
    companyBankUnrequested: companyBankUnrequestedQueue.length,
    payerMismatchCount: [...requestedQueue, ...companyBankUnrequestedQueue].filter((r) => r.payerMismatchWarning).length,
    overdueCount: [...requestedQueue, ...companyBankUnrequestedQueue].filter((r) => !r.isOrderCancelled && r.overdue).length,
    dueSoonCount: [...requestedQueue, ...companyBankUnrequestedQueue].filter((r) => !r.isOrderCancelled && r.dueSoon).length
  };

  const scopedOrdersForTaxExport = [];
  for (const [, order] of ordersByCode.entries()) {
    if (!canActorViewOrderOrRequest(actor, order, { staffBranchByEmail })) continue;
    scopedOrdersForTaxExport.push(order);
  }
  const scopedInvoiceRequestsForTaxExport = [];
  for (const row of invRows) {
    const d = row?.data || {};
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    const st = String(d.status || INVOICE_STATUSES.REQUESTED).trim().toLowerCase();
    if (st === 'voided' && body?.includeVoided !== true) continue;
    const orderCode = cleanOpsDocId(d.orderCode || '', 40).toUpperCase();
    const order = orderCode ? ordersByCode.get(orderCode) : null;
    const scopeCheckObj = {
      ...d,
      branchCode: d.branchCode || order?.branchCode || '',
      branch: d.branch || order?.branch || '',
      salesEmail: d.salesEmail || order?.salesEmail || ''
    };
    if (!canActorViewOrderOrRequest(actor, scopeCheckObj, { staffBranchByEmail })) continue;
    scopedInvoiceRequestsForTaxExport.push({ requestId: d.requestId || row.id, ...d, orderCode });
  }

  return {
    targetEnv,
    requestedQueue: requestedQueue.slice(0, limit),
    companyBankUnrequestedQueue: companyBankUnrequestedQueue.slice(0, limit),
    counts,
    _taxExportContext: {
      orders: scopedOrdersForTaxExport,
      ordersByCode,
      invoiceRequests: scopedInvoiceRequestsForTaxExport,
      confirmedVouchers: allConfirmedVouchers
    }
  };
}

/* ==================== ACTION HANDLERS ==================== */

async function handleList(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const orderCodeFilter = body?.orderCode ? cleanOpsDocId(body.orderCode, 40).toUpperCase() : '';
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const statusFilter = body?.status && String(body.status).toUpperCase() !== 'ALL'
    ? String(body.status).trim().toLowerCase()
    : '';
  const taxCodeFilter = normalizeTaxCode(body?.taxCode || '');
  const qFold = foldVi(body?.q || '');
  const limit = Math.min(300, Math.max(1, Math.floor(Number(body?.limit) || 100)));

  // M35.16: Single-order read-only lookup allows any role permitted to view that order (scoped for Sales/Branch),
  // while bulk list (no orderCode) preserves strict BX/BK read gating (v6.11.58 contract).
  let orderScopeDoc = null;
  let staffBranchByEmail = null;
  if (orderCodeFilter) {
    const orderSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.ORDERS, orderCodeFilter, fetcher).catch(() => null);
    if (orderSnap?.data) {
      const ordEnv = orderSnap.data.dataEnv === 'live' ? 'live' : 'pilot';
      if (ordEnv === targetEnv && orderSnap.data.isDeleted !== true && orderSnap.data.status !== 'deleted') {
        orderScopeDoc = { ...orderSnap.data, orderCode: orderCodeFilter, dataEnv: ordEnv };
      }
    }
    if (orderScopeDoc) {
      if (isBranchScopedOrderViewer(actor) && !formatCanonicalBranchCode(orderScopeDoc.branchCode || orderScopeDoc.branch || '')) {
        staffBranchByEmail = await loadStaffBranchByEmail(env, saToken, fetcher);
      }
      if (!canActorViewOrderForVatReadOnly(actor, orderScopeDoc, { staffBranchByEmail })) {
        return jsonResponse({ ok: false, error: 'ORDER_FORBIDDEN', message: 'Bạn không có quyền xem thông tin VAT của đơn hàng này.' }, 403, corsHeaders);
      }
    }
  } else {
    const readBlock = assertVatReadAllowed(actor, corsHeaders);
    if (readBlock) return readBlock;
  }

  const [rows, orderRows] = await Promise.all([
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.INVOICE_REQUESTS, fetcher),
    orderCodeFilter
      ? Promise.resolve([])
      : listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDERS, fetcher).catch(() => [])
  ]);
  const ordersByCode = new Map();
  if (orderScopeDoc) {
    ordersByCode.set(orderCodeFilter, orderScopeDoc);
  }
  for (const orow of orderRows) {
    const od = orow?.data || {};
    const oEnv = od.dataEnv === 'live' ? 'live' : 'pilot';
    if (oEnv !== targetEnv) continue;
    const oCode = cleanOpsDocId(od.orderCode || orow.id || '', 40).toUpperCase();
    if (oCode) ordersByCode.set(oCode, { ...od, orderCode: oCode });
  }
  const needsBranchLookup = !staffBranchByEmail
    && (orderCodeFilter ? isBranchScopedOrderViewer(actor) : isBranchScopedVatActor(actor))
    && rows.some((r) => !formatCanonicalBranchCode(r?.data?.branchCode || r?.data?.branch || ''));
  if (needsBranchLookup) {
    staffBranchByEmail = await loadStaffBranchByEmail(env, saToken, fetcher);
  }
  const summary = {
    pending: 0,
    requested: 0,
    processing: 0,
    returned: 0,
    verified: 0,
    issued: 0,
    rejected: 0,
    withdrawn: 0,
    cancelled_order: 0
  };
  const matched = [];
  let forbiddenOrderMatch = false;

  for (const row of rows) {
    const d = row?.data || {};
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    const buyerType = normalizeBuyerType(d.buyerType);
    const resolvedCompanyName = sanitizeOpsText(d.companyName || d.buyerName || '', 200);
    const rowOrderCode = cleanOpsDocId(d.orderCode || '', 40).toUpperCase();
    const linkedOrder = rowOrderCode ? (ordersByCode.get(rowOrderCode) || null) : null;
    const rawSt = String(d.status || INVOICE_STATUSES.REQUESTED).toLowerCase();
    const isOrderCancelled = Boolean(
      isOrderStatusCancelled(linkedOrder?.status)
      || d.orderCancelled === true
      || isOrderStatusCancelled(d.orderStatus)
      || rawSt === 'cancelled_order'
    );
    const isIssued = rawSt === INVOICE_STATUSES.ISSUED;
    const effStatus = (isOrderCancelled && !isIssued) ? 'cancelled_order' : rawSt;
    const orderCancelledAfterIssue = Boolean(d.orderCancelledAfterIssue === true || (isOrderCancelled && isIssued));
    const resolvedInvoiceNumber = sanitizeOpsText(d.invoiceNumber || linkedOrder?.invoiceNumber || '', 80);
    const reqObj = {
      ...d,
      requestId: d.requestId || row.id,
      dataEnv: recEnv,
      orderCode: rowOrderCode,
      orderStatus: isOrderCancelled ? 'cancelled' : String(linkedOrder?.status || d.orderStatus || 'confirmed').trim().toLowerCase(),
      isOrderCancelled,
      orderCancelled: isOrderCancelled,
      orderCancelledAfterIssue,
      canIssueNewVat: !isOrderCancelled && !isIssued,
      cancelWarning: orderCancelledAfterIssue
        ? 'Đơn đã hủy sau khi xuất HĐ'
        : (isOrderCancelled ? 'Đơn đã hủy — dừng xuất hóa đơn mới' : ''),
      invoiceNumber: resolvedInvoiceNumber,
      buyerType,
      buyerName: resolvedCompanyName,
      companyName: resolvedCompanyName,
      status: effStatus,
      vatStatus: effStatus,
      vatBucket: resolveVatOpenQueueBucket({ ...d, status: effStatus, orderCancelled: isOrderCancelled }, linkedOrder),
      resubmittedAfterReturn: d.resubmittedAfterReturn === true,
      diffReasonChecked: d.diffReasonChecked === true,
      requestedBySales: d.requestedBySales !== false,
      internalDeadline: resolveEffectiveInternalDeadline(d, linkedOrder).isoDate,
      dueState: resolveEffectiveInternalDeadline(d, linkedOrder).dueState,
      lockVersion: Math.max(0, Math.floor(Number(d.lockVersion) || 0)),
      canEditBySales: isOrderCancelled ? false : canEditVatRequestBySales(d),
      fieldsComplete: d.fieldsComplete !== undefined ? Boolean(d.fieldsComplete) : computeFieldsComplete({ ...d, buyerType, companyName: resolvedCompanyName }),
      verificationStatus: d.verificationStatus || VERIFICATION_STATUSES.UNVERIFIED_MANUAL
    };
    if (reqObj.status === 'voided' && body?.includeVoided !== true) continue;

    if (orderCodeFilter) {
      if (String(reqObj.orderCode || '').toUpperCase() !== orderCodeFilter) continue;
      const scopeRec = orderScopeDoc
        ? {
          ...reqObj,
          salesEmail: orderScopeDoc.salesEmail || reqObj.salesEmail || '',
          ownerEmail: orderScopeDoc.ownerEmail || reqObj.ownerEmail || '',
          createdByEmail: orderScopeDoc.createdByEmail || reqObj.createdByEmail || reqObj.requestedBy || '',
          branchCode: orderScopeDoc.branchCode || reqObj.branchCode || '',
          branch: orderScopeDoc.branch || reqObj.branch || ''
        }
        : reqObj;
      if (!canActorViewOrderForVatReadOnly(actor, scopeRec, { staffBranchByEmail })) {
        forbiddenOrderMatch = true;
        continue;
      }
    } else if (!canActorViewOrderOrRequest(actor, reqObj, { staffBranchByEmail })) {
      continue;
    }

    if (reqObj.status in summary) {
      summary[reqObj.status] += 1;
    }

    if (statusFilter && reqObj.status !== statusFilter) continue;
    if (taxCodeFilter && normalizeTaxCode(reqObj.taxCode) !== taxCodeFilter) continue;
    if (qFold) {
      const hay = foldVi([
        reqObj.requestId,
        reqObj.orderCode,
        reqObj.taxCode,
        reqObj.companyName,
        reqObj.buyerEmail,
        reqObj.invoiceNumber,
        reqObj.guestRepName,
        reqObj.salesName
      ].join(' '));
      if (!hay.includes(qFold)) continue;
    }
    matched.push(reqObj);
  }

  if (orderCodeFilter && forbiddenOrderMatch && matched.length === 0) {
    return jsonResponse({ ok: false, error: 'ORDER_FORBIDDEN', message: 'Bạn không có quyền xem thông tin VAT của đơn hàng này.' }, 403, corsHeaders);
  }

  matched.sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));

  const pendingVatCount = summary.pending + summary.requested + summary.processing + summary.returned + summary.verified;

  const payload = sanitizeResponseForActor({
    ok: true,
    dataEnv: targetEnv,
    readOnly: Boolean(orderCodeFilter && !hasVatRequestPermission(actor) && !hasVatManagePermission(actor)),
    accountingSubrole: resolveAccountingSubrole(actor),
    canVerifyOrIssue: canActorVerifyOrIssueInvoice(actor, config),
    requests: matched.slice(0, limit),
    total: matched.length,
    pendingVatCount,
    summary: {
      ...summary,
      pendingVatCount
    }
  }, actor);

  return jsonResponse(payload, 200, corsHeaders);
}

async function handleGetOrderVatSummary(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  if (!orderCode) {
    return jsonResponse(
      { ok: false, error: 'ORDER_CODE_REQUIRED', message: 'Vui lòng cung cấp mã đơn hàng để xem thông tin VAT.' },
      400,
      corsHeaders
    );
  }
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const requestId = buildVatDocId(orderCode);

  // Pure read-only fetches (ZERO writes, ZERO status lock!)
  const [orderSnap, vatSnap] = await Promise.all([
    fsGetDoc(env, saToken, OPS_COLLECTIONS.ORDERS, orderCode, fetcher).catch(() => null),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.INVOICE_REQUESTS, requestId, fetcher).catch(() => null)
  ]);

  const rawOrder = orderSnap?.data && typeof orderSnap.data === 'object' ? orderSnap.data : null;
  const orderEnv = rawOrder ? (rawOrder.dataEnv === 'live' ? 'live' : 'pilot') : '';
  const order = rawOrder && orderEnv === targetEnv && rawOrder.isDeleted !== true && rawOrder.status !== 'deleted'
    ? { ...rawOrder, orderCode, dataEnv: orderEnv }
    : null;

  const rawVat = vatSnap?.data && typeof vatSnap.data === 'object' ? vatSnap.data : null;
  const vatEnv = rawVat ? (rawVat.dataEnv === 'live' ? 'live' : 'pilot') : '';
  const vatDoc = rawVat && vatEnv === targetEnv && String(rawVat.status || '').toLowerCase() !== 'voided'
    ? rawVat
    : null;

  if (!order && !vatDoc) {
    return jsonResponse(
      {
        ok: true,
        found: false,
        readOnly: true,
        orderCode,
        summary: null,
        request: null,
        canVerifyOrIssue: canActorVerifyOrIssueInvoice(actor, config)
      },
      200,
      corsHeaders
    );
  }

  const scopeRec = {
    ...(vatDoc || {}),
    ...(order || {}),
    orderCode,
    salesEmail: order?.salesEmail || vatDoc?.salesEmail || '',
    ownerEmail: order?.ownerEmail || vatDoc?.ownerEmail || '',
    createdByEmail: order?.createdByEmail || vatDoc?.createdByEmail || vatDoc?.requestedBy || '',
    branchCode: order?.branchCode || vatDoc?.branchCode || '',
    branch: order?.branch || vatDoc?.branch || ''
  };
  const staffBranchByEmail = isBranchScopedOrderViewer(actor)
    && !formatCanonicalBranchCode(scopeRec.branchCode || scopeRec.branch || '')
    ? await loadStaffBranchByEmail(env, saToken, fetcher)
    : null;

  if (!canActorViewOrderForVatReadOnly(actor, scopeRec, { staffBranchByEmail })) {
    return jsonResponse(
      { ok: false, error: 'ORDER_FORBIDDEN', message: 'Bạn không có quyền xem thông tin VAT của đơn hàng này.' },
      403,
      corsHeaders
    );
  }

  const buyerType = normalizeBuyerType(vatDoc?.buyerType || order?.invoiceBuyerType);
  // M35.16 STRICT: Recipient name comes ONLY from VAT invoice record (NEVER guestRepName!)
  const recipientName = sanitizeOpsText(
    vatDoc?.companyName || vatDoc?.buyerName || order?.invoiceCompanyName || '',
    200
  );
  const effectiveStatus = String(
    vatDoc?.status
    || vatDoc?.vatStatus
    || order?.vatStatus
    || order?.invoiceStatus
    || (vatDoc ? INVOICE_STATUSES.REQUESTED : 'unrequested')
  ).trim().toLowerCase();
  const requestedAmtRaw = vatDoc?.requestedInvoiceAmount ?? vatDoc?.requestedAmount ?? vatDoc?.totalAmount;
  const requestedInvoiceAmount = (requestedAmtRaw !== null && requestedAmtRaw !== undefined && requestedAmtRaw !== '' && Number.isFinite(Number(requestedAmtRaw)))
    ? Math.max(0, Math.round(Number(requestedAmtRaw)))
    : null;
  const totalReceivable = Math.max(0, Math.round(Number(order?.totalReceivable ?? vatDoc?.totalReceivable) || 0));

  const isOrderCancelled = Boolean(
    isOrderStatusCancelled(order?.status)
    || vatDoc?.orderCancelled === true
    || isOrderStatusCancelled(vatDoc?.orderStatus)
    || effectiveStatus === 'cancelled_order'
  );
  const orderCancelledAfterIssue = Boolean(vatDoc?.orderCancelledAfterIssue === true || (isOrderCancelled && effectiveStatus === INVOICE_STATUSES.ISSUED));
  const summary = {
    orderCode,
    requestId: vatDoc?.requestId || requestId,
    hasRequest: Boolean(vatDoc),
    status: (isOrderCancelled && effectiveStatus !== INVOICE_STATUSES.ISSUED) ? 'cancelled_order' : effectiveStatus,
    vatStatus: (isOrderCancelled && effectiveStatus !== INVOICE_STATUSES.ISSUED) ? 'cancelled_order' : effectiveStatus,
    orderStatus: isOrderCancelled ? 'cancelled' : String(order?.status || vatDoc?.orderStatus || 'confirmed').trim().toLowerCase(),
    isOrderCancelled,
    orderCancelledAfterIssue,
    canIssueNewVat: !isOrderCancelled && effectiveStatus !== INVOICE_STATUSES.ISSUED,
    statusLabelVi: (isOrderCancelled && effectiveStatus !== INVOICE_STATUSES.ISSUED)
      ? 'Đơn đã hủy'
      : (VAT_STATUS_LABELS_VI[effectiveStatus] || 'Chưa yêu cầu VAT'),
    buyerType,
    buyerTypeLabelVi: buyerType === BUYER_TYPES.INDIVIDUAL ? 'Cá nhân' : 'Doanh nghiệp',
    recipientName,
    companyName: recipientName,
    buyerName: recipientName,
    taxCode: normalizeTaxCode(vatDoc?.taxCode || order?.invoiceTaxCode || ''),
    companyAddress: sanitizeOpsText(vatDoc?.companyAddress || '', 320),
    buyerEmail: normalizeEmail(vatDoc?.buyerEmail || vatDoc?.receiverEmail || ''),
    requestedInvoiceAmount,
    totalReceivable,
    invoiceContent: sanitizeOpsText(vatDoc?.invoiceContent || '', 260),
    note: sanitizeOpsText(vatDoc?.note || '', 600),
    invoiceNumber: sanitizeOpsText(vatDoc?.invoiceNumber || order?.invoiceNumber || '', 80),
    invoiceSymbol: sanitizeOpsText(vatDoc?.invoiceSymbol || order?.invoiceSymbol || '', 40),
    issuedDate: normalizeIsoDate(vatDoc?.issuedDate || order?.invoiceIssuedDate || ''),
    vatConfirmedAt: vatDoc?.vatConfirmedAt || order?.vatConfirmedAt || ''
  };

  const normalizedRequest = vatDoc
    ? {
      ...vatDoc,
      requestId: vatDoc.requestId || requestId,
      dataEnv: vatEnv,
      orderCode,
      orderStatus: summary.orderStatus,
      isOrderCancelled,
      orderCancelledAfterIssue,
      canIssueNewVat: summary.canIssueNewVat,
      invoiceNumber: summary.invoiceNumber,
      buyerType,
      buyerName: recipientName,
      companyName: recipientName,
      status: summary.status,
      vatStatus: summary.vatStatus,
      lockVersion: Math.max(0, Math.floor(Number(vatDoc.lockVersion) || 0)),
      canEditBySales: canEditVatRequestBySales(vatDoc),
      fieldsComplete: vatDoc.fieldsComplete !== undefined
        ? Boolean(vatDoc.fieldsComplete)
        : computeFieldsComplete({ ...vatDoc, buyerType, companyName: recipientName }),
      verificationStatus: vatDoc.verificationStatus || VERIFICATION_STATUSES.UNVERIFIED_MANUAL
    }
    : null;

  const payload = sanitizeResponseForActor({
    ok: true,
    found: Boolean(vatDoc),
    readOnly: true,
    dataEnv: targetEnv,
    orderCode,
    summary,
    request: normalizedRequest,
    canVerifyOrIssue: canActorVerifyOrIssueInvoice(actor, config)
  }, actor);
  return jsonResponse(payload, 200, corsHeaders);
}

async function handleGetInvoice(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const readBlock = assertVatReadAllowed(actor, corsHeaders);
  if (readBlock) return readBlock;

  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  const requestId = cleanOpsDocId(body?.requestId || body?.reqId || (orderCode ? buildVatDocId(orderCode) : ''), 96);
  if (!requestId) {
    return jsonResponse({ ok: false, error: 'INVOICE_REQUEST_ID_REQUIRED' }, 400, corsHeaders);
  }

  const snap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.INVOICE_REQUESTS, requestId, fetcher).catch(() => null);
  if (!snap?.data) {
    return jsonResponse({ ok: true, found: false, request: null, canVerifyOrIssue: canActorVerifyOrIssueInvoice(actor, config) }, 200, corsHeaders);
  }
  const d = snap.data;
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
  if (recEnv !== targetEnv) {
    return jsonResponse({ ok: true, found: false, request: null, canVerifyOrIssue: canActorVerifyOrIssueInvoice(actor, config) }, 200, corsHeaders);
  }
  const staffBranchByEmail = isBranchScopedVatActor(actor) && !formatCanonicalBranchCode(d.branchCode || d.branch || '')
    ? await loadStaffBranchByEmail(env, saToken, fetcher)
    : null;
  if (!canActorViewOrderOrRequest(actor, d, { staffBranchByEmail })) {
    return jsonResponse({ ok: false, error: 'ORDER_FORBIDDEN' }, 403, corsHeaders);
  }
  const buyerType = normalizeBuyerType(d.buyerType);
  const resolvedCompanyName = sanitizeOpsText(d.companyName || d.buyerName || '', 200);
  const ordCodeForGet = cleanOpsDocId(d.orderCode || orderCode || '', 40).toUpperCase();
  const linkedOrderSnap = ordCodeForGet
    ? await fsGetDoc(env, saToken, OPS_COLLECTIONS.ORDERS, ordCodeForGet, fetcher).catch(() => null)
    : null;
  const linkedOrd = linkedOrderSnap?.data || null;
  const rawStGet = String(d.status || INVOICE_STATUSES.REQUESTED).toLowerCase();
  const isOrdCancelledGet = Boolean(
    isOrderStatusCancelled(linkedOrd?.status)
    || d.orderCancelled === true
    || isOrderStatusCancelled(d.orderStatus)
    || rawStGet === 'cancelled_order'
  );
  const effStGet = (isOrdCancelledGet && rawStGet !== INVOICE_STATUSES.ISSUED) ? 'cancelled_order' : rawStGet;
  const reqObj = {
    ...d,
    requestId: d.requestId || requestId,
    dataEnv: recEnv,
    orderStatus: isOrdCancelledGet ? 'cancelled' : String(linkedOrd?.status || d.orderStatus || 'confirmed').trim().toLowerCase(),
    isOrderCancelled: isOrdCancelledGet,
    orderCancelled: isOrdCancelledGet,
    orderCancelledAfterIssue: Boolean(d.orderCancelledAfterIssue === true || (isOrdCancelledGet && rawStGet === INVOICE_STATUSES.ISSUED)),
    canIssueNewVat: !isOrdCancelledGet && rawStGet !== INVOICE_STATUSES.ISSUED,
    invoiceNumber: sanitizeOpsText(d.invoiceNumber || linkedOrd?.invoiceNumber || '', 80),
    buyerType,
    buyerName: resolvedCompanyName,
    companyName: resolvedCompanyName,
    status: effStGet,
    lockVersion: Math.max(0, Math.floor(Number(d.lockVersion) || 0)),
    canEditBySales: canEditVatRequestBySales(d),
    fieldsComplete: d.fieldsComplete !== undefined ? Boolean(d.fieldsComplete) : computeFieldsComplete({ ...d, buyerType, companyName: resolvedCompanyName }),
    verificationStatus: d.verificationStatus || VERIFICATION_STATUSES.UNVERIFIED_MANUAL
  };
  const payload = sanitizeResponseForActor({
    ok: true,
    found: true,
    request: reqObj,
    canEditBySales: reqObj.canEditBySales,
    canVerifyOrIssue: canActorVerifyOrIssueInvoice(actor, config)
  }, actor);
  return jsonResponse(payload, 200, corsHeaders);
}

async function handleGetInvoiceByOrder(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  if (!orderCode) {
    return jsonResponse({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }
  return handleGetInvoice(env, saToken, actor, { ...body, orderCode, requestId: buildVatDocId(orderCode) }, config, fetcher, corsHeaders);
}

async function handleListVatQueues(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const readBlock = assertVatReadAllowed(actor, corsHeaders);
  if (readBlock) return readBlock;

  const queues = await buildVatQueuesData(env, saToken, actor, body, config, fetcher);
  const payload = sanitizeResponseForActor({
    ok: true,
    dataEnv: queues.targetEnv,
    accountingSubrole: resolveAccountingSubrole(actor),
    canVerifyOrIssue: canActorVerifyOrIssueInvoice(actor, config),
    requestedQueue: queues.requestedQueue,
    companyBankUnrequestedQueue: queues.companyBankUnrequestedQueue,
    counts: queues.counts
  }, actor);

  return jsonResponse(payload, 200, corsHeaders);
}

async function handleExportVatExcel2Tabs(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const subroleBlock = assertAccountingSubroleAllowed(actor, ALLOWED_VAT_ACCOUNTING_SUBROLES, corsHeaders);
  if (subroleBlock) return subroleBlock;

  const queues = await buildVatQueuesData(env, saToken, actor, body, config, fetcher);
  const rawDefaultVat = Number(config?.financeLiveConfig?.vatRate);
  const defaultVatRatePct = Number.isFinite(rawDefaultVat) && rawDefaultVat > 0
    ? (rawDefaultVat <= 1 ? Math.round(rawDefaultVat * 10000) / 100 : rawDefaultVat)
    : 8;

  const queueMode = String(body?.queue || 'all').trim().toLowerCase();
  const vnTodayIso = getVnDateParts(Date.now()).isoDate;
  const periodLabel = sanitizeOpsText(body?.periodLabel || body?.ym || '', 80);
  const taxCtx = queues._taxExportContext || {
    orders: [],
    ordersByCode: new Map(),
    invoiceRequests: [],
    confirmedVouchers: []
  };

  // Ensure any VAT request whose order doc is absent still projects cleanly onto Tab 1
  const ordersForProjection = [...(taxCtx.orders || [])];
  const presentOrderCodes = new Set(
    ordersForProjection.map((o) => cleanOpsDocId(o.orderCode || o.id || '', 40).toUpperCase()).filter(Boolean)
  );
  for (const r of queues.requestedQueue) {
    const oc = cleanOpsDocId(r.orderCode || '', 40).toUpperCase();
    if (!oc || presentOrderCodes.has(oc)) continue;
    presentOrderCodes.add(oc);
    ordersForProjection.push({
      orderCode: oc,
      status: r.isOrderCancelled ? 'cancelled' : (r.orderStatus || 'confirmed'),
      salesName: r.salesName || '',
      createdByName: r.salesName || '',
      bookedDate: r.bookedDate || '',
      checkIn: r.checkIn || '',
      checkOut: r.checkOut || '',
      serviceSummary: r.serviceSummary || '',
      roomSummary: r.roomSummary || '',
      totalRooms: Number(r.roomCountDisplay) > 0 ? Math.floor(Number(r.roomCountDisplay)) : undefined,
      guestRepName: r.guestRepName || '',
      totalReceivable: Math.max(0, Math.round(Number(r.totalReceivable) || 0)),
      invoiceNumber: r.invoiceNumber || ''
    });
  }

  const taxPayload = buildTaxOrderStatus1TabPayload({
    orders: ordersForProjection,
    invoiceRequests: taxCtx.invoiceRequests || [],
    confirmedVouchers: taxCtx.confirmedVouchers || [],
    filters: {
      ...(body?.filters && typeof body.filters === 'object' ? body.filters : {}),
      ...(body?.ym ? { ym: body.ym } : {}),
      ...(body?.q ? { q: body.q } : {}),
      includeTestData: body?.includeTestData === true || queues.targetEnv === 'pilot'
    },
    periodLabel,
    onlyVatRequested: false,
    vnTodayIso
  });

  const requestedCodeSet = new Set(queues.requestedQueue.map((r) => cleanOpsDocId(r.orderCode || '', 40).toUpperCase()));
  const unreqCodeSet = new Set(queues.companyBankUnrequestedQueue.map((u) => cleanOpsDocId(u.orderCode || '', 40).toUpperCase()));
  const filteredProjectedRows = (taxPayload.rows || []).filter((row) => {
    const oc = cleanOpsDocId(row.orderCode || '', 40).toUpperCase();
    if (queueMode === 'requested') return requestedCodeSet.has(oc);
    if (queueMode === 'company_unrequested') return unreqCodeSet.has(oc);
    return true;
  });

  // Tab 1: Exact 19-Column A:S `Tình trạng đơn` matching 02-Excel-Tinh-trang-don-19-cot-CHOT.png
  // (NO Chi nhánh, NO Ngày đặt; Col M = verified bank remitter ONLY; ZERO NET/Profit/Commission/ActualPaid)
  const tab1Columns = [
    { key: 'orderCode', header: 'Mã đơn', type: 'string', width: 16 },
    { key: 'supplierCodeDisplay', header: 'CODE NCC', type: 'string', width: 14 },
    { key: 'createdByName', header: 'Nhân viên phụ trách', type: 'string', width: 18 },
    { key: 'checkIn', header: 'Check-in', type: 'date', width: 13 },
    { key: 'checkOut', header: 'Check-out', type: 'date', width: 13 },
    { key: 'serviceSummary', header: 'Dịch vụ / NCC', type: 'string', width: 24 },
    { key: 'roomSummary', header: 'Hạng phòng', type: 'string', width: 20 },
    { key: 'roomCountDisplay', header: 'Số phòng', type: 'number', width: 10 },
    { key: 'totalReceivable', header: 'Tổng thu khách', type: 'number', width: 16 },
    { key: 'actualReceived', header: 'Đã thu', type: 'number', width: 16 },
    { key: 'paymentSourcesLabel', header: 'Nguồn thu', type: 'string', width: 14 },
    { key: 'customerOrCompanyName', header: 'Tên khách / đơn vị', type: 'string', width: 22 },
    { key: 'payerEntityDisplay', header: 'Tên người / đơn vị chuyển tiền', type: 'string', width: 26 },
    { key: 'vatStatusLabel', header: 'Trạng thái VAT', type: 'string', width: 18 },
    { key: 'requestedInvoiceAmount', header: 'Tiền yêu cầu VAT', type: 'number', width: 16 },
    { key: 'invoiceNumber', header: 'Số hóa đơn', type: 'string', width: 15 },
    { key: 'effectiveNote', header: 'Ghi chú', type: 'string', width: 22 },
    { key: 'orderDisplayName', header: 'Tên đơn hàng', type: 'string', width: 24 },
    { key: 'orderStatusLabelVi', header: 'Trạng thái đơn', type: 'string', width: 16 }
  ];

  const tab1Rows = filteredProjectedRows.map((row) => ({
    orderCode: sanitizeExcelCellValue(row.orderCode || '', 48),
    supplierCodeDisplay: sanitizeExcelCellValue(row.supplierCodeDisplay || 'Chờ CODE', 160),
    createdByName: sanitizeExcelCellValue(row.createdByName || '', 120),
    salesName: sanitizeExcelCellValue(row.createdByName || '', 120),
    checkIn: sanitizeExcelCellValue(row.checkIn || '', 20),
    checkOut: sanitizeExcelCellValue(row.checkOut || '', 20),
    serviceSummary: sanitizeExcelCellValue(row.serviceSummary || '', 240),
    serviceSummaryMultiline: sanitizeExcelCellValue(row.serviceSummaryMultiline || row.serviceSummary || '', 320),
    roomSummary: sanitizeExcelCellValue(row.roomSummary || '', 200),
    roomSummaryMultiline: sanitizeExcelCellValue(row.roomSummaryMultiline || row.roomSummary || '', 320),
    roomCountDisplay: (row.roomCountDisplay !== '' && row.roomCountDisplay !== null && row.roomCountDisplay !== undefined && Number(row.roomCountDisplay) > 0)
      ? Math.floor(Number(row.roomCountDisplay))
      : '',
    totalReceivable: Math.max(0, Math.round(Number(row.totalReceivable) || 0)),
    actualReceived: Math.max(0, Math.round(Number(row.actualReceived) || 0)),
    paymentSources: Array.isArray(row.paymentSources) ? row.paymentSources : [],
    paymentSourcesLabel: sanitizeExcelCellValue(row.paymentSourcesLabel || '', 120),
    customerOrCompanyName: sanitizeExcelCellValue(row.customerOrCompanyName || '', 200),
    payerNames: Array.isArray(row.payerNames) ? row.payerNames : [],
    payerNamesLabel: sanitizeExcelCellValue(row.payerNamesLabel || '', 240),
    payerEntity: row.payerEntity || null,
    payerEntityDisplay: sanitizeExcelCellValue(row.payerEntityDisplay || '', 320),
    needsVatWarning: row.needsVatWarning === true,
    vatBucket: row.vatBucket || null,
    vatStatus: row.vatStatus || 'none',
    vatStatusLabel: sanitizeExcelCellValue(row.vatStatusLabel || 'Chưa yêu cầu', 80),
    requestedInvoiceAmount: (row.requestedInvoiceAmount !== null && row.requestedInvoiceAmount !== undefined && Number.isFinite(Number(row.requestedInvoiceAmount)))
      ? Math.max(0, Math.round(Number(row.requestedInvoiceAmount)))
      : null,
    invoiceNumber: sanitizeExcelCellValue(row.invoiceNumber || '', 80),
    invoiceNumberDisplay: sanitizeExcelCellValue(row.invoiceNumberDisplay || '', 80),
    missingInvoiceNumber: row.missingInvoiceNumber === true,
    effectiveNote: sanitizeExcelCellValue(row.effectiveNote || '', 320),
    isInternational: row.isInternational === true,
    orderDisplayName: sanitizeExcelCellValue(row.orderDisplayName || '', 240),
    orderStatus: row.orderStatus || 'confirmed',
    orderStatusLabelVi: sanitizeExcelCellValue(row.orderStatusLabelVi || 'Đã xác nhận', 40),
    isOrderCancelled: row.isOrderCancelled === true,
    orderCancelledAfterIssue: row.orderCancelledAfterIssue === true
  }));

  // Tab 2: CHI TIẾT XUẤT HÓA ĐƠN — ONLY active VAT requests (requestedBySales !== false, not rejected/withdrawn, EXCLUDING unissued cancelled orders!)
  const tab2Source = queues.requestedQueue.filter((r) => (
    r.requestedBySales !== false
    && r.status !== INVOICE_STATUSES.REJECTED
    && r.status !== 'withdrawn'
    && r.status !== 'cancelled'
    && r.status !== 'cancelled_order'
    && r.status !== 'voided'
    && !(r.isOrderCancelled === true && r.status !== INVOICE_STATUSES.ISSUED)
  ));
  const tab2Rows = tab2Source.map((r, idx) => {
    const totalAmount = Math.max(0, Math.round(Number(r.requestedInvoiceAmount ?? r.totalAmount ?? r.invoiceAmount ?? r.totalReceivable) || 0));
    const vatRatePct = (r.vatRateApplied !== null && r.vatRateApplied !== undefined && Number.isFinite(Number(r.vatRateApplied)))
      ? Number(r.vatRateApplied)
      : defaultVatRatePct;
    const amountPreTax = vatRatePct > 0
      ? Math.round(totalAmount / (1 + vatRatePct / 100))
      : totalAmount;
    const vatAmount = Math.max(0, totalAmount - amountPreTax);
    const baseContent = sanitizeOpsText(
      r.invoiceContent || r.note || (r.serviceSummary ? `Dịch vụ lưu trú/du lịch: ${r.serviceSummary}` : 'Dịch vụ du lịch'),
      260
    );
    const invoiceContent = r.orderCancelledAfterIssue
      ? (baseContent.includes('Đơn đã hủy sau khi xuất HĐ') ? baseContent : `${baseContent} (Đơn đã hủy sau khi xuất HĐ)`)
      : baseContent;
    const cleanInvNo = sanitizeExcelCellValue(r.invoiceNumber || '', 80);
    const isIssuedBlank = r.status === INVOICE_STATUSES.ISSUED && !cleanInvNo;

    return {
      stt: idx + 1,
      orderCode: sanitizeExcelCellValue(r.orderCode || '', 48),
      companyName: sanitizeExcelCellValue(r.companyName || r.buyerName || '', 220),
      taxCode: sanitizeExcelCellValue(r.taxCode || '', 32),
      companyAddress: sanitizeExcelCellValue(r.companyAddress || '', 320),
      receiverEmail: sanitizeExcelCellValue(r.buyerEmail || r.receiverEmail || '', 200),
      invoiceContent: sanitizeExcelCellValue(invoiceContent, 260),
      amountPreTax,
      vatRatePct,
      vatAmount,
      totalAmount,
      invoiceSymbol: sanitizeExcelCellValue(r.invoiceSymbol || '', 40),
      invoiceNumber: cleanInvNo,
      status: r.status || '',
      missingInvoiceNumber: isIssuedBlank
    };
  });

  const vnDate = getVnDateParts(Date.now()).isoDate;
  const tab1 = {
    name: 'Tình trạng đơn',
    headers: TAX_ORDER_STATUS_19_HEADERS,
    columns: tab1Columns,
    rows: tab1Rows
  };
  const tab2 = {
    name: VAT_EXCEL_2TABS_SCHEMA.tab2.name,
    columns: VAT_EXCEL_2TABS_SCHEMA.tab2.columns.map((c) => ({ ...c })),
    rows: tab2Rows
  };

  const payload = deepStripRestrictedFieldsForTaxAccountant({
    ok: true,
    dataEnv: queues.targetEnv,
    periodLabel,
    fileName: `TimesTravel_VAT_2Tabs_${vnDate}.xlsx`,
    schema: {
      tab1: { name: 'Tình trạng đơn', columns: tab1Columns },
      tab2: VAT_EXCEL_2TABS_SCHEMA.tab2
    },
    orderStatusRows: tab1Rows,
    detailRows: tab2Rows,
    sheets: [tab1, tab2],
    tab1,
    tab2,
    counts: {
      tab1Rows: tab1Rows.length,
      tab2Rows: tab2Rows.length
    }
  }, null);

  return jsonResponse(payload, 200, corsHeaders);
}

async function handleInvoiceSummary(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const readBlock = assertVatReadAllowed(actor, corsHeaders);
  if (readBlock) return readBlock;
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const [rows, orderRows] = await Promise.all([
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.INVOICE_REQUESTS, fetcher),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDERS, fetcher).catch(() => [])
  ]);
  const cancelledOrderSet = new Set();
  for (const orow of orderRows) {
    const od = orow?.data || {};
    const oEnv = od.dataEnv === 'live' ? 'live' : 'pilot';
    if (oEnv !== targetEnv) continue;
    const oCode = cleanOpsDocId(od.orderCode || orow.id || '', 40).toUpperCase();
    if (oCode && isOrderStatusCancelled(od.status)) cancelledOrderSet.add(oCode);
  }
  const needsBranchLookup = isBranchScopedVatActor(actor)
    && rows.some((r) => !formatCanonicalBranchCode(r?.data?.branchCode || r?.data?.branch || ''));
  const staffBranchByEmail = needsBranchLookup
    ? await loadStaffBranchByEmail(env, saToken, fetcher)
    : null;
  const summary = {
    pending: 0,
    requested: 0,
    processing: 0,
    returned: 0,
    verified: 0,
    issued: 0,
    rejected: 0,
    withdrawn: 0,
    cancelled_order: 0
  };
  for (const row of rows) {
    const d = row?.data || {};
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    const rawSt = String(d.status || INVOICE_STATUSES.REQUESTED).toLowerCase();
    if (rawSt === 'voided') continue;
    if (!canActorViewOrderOrRequest(actor, d, { staffBranchByEmail })) continue;
    const oCode = cleanOpsDocId(d.orderCode || '', 40).toUpperCase();
    const isCancelledOrd = Boolean(
      (oCode && cancelledOrderSet.has(oCode))
      || d.orderCancelled === true
      || isOrderStatusCancelled(d.orderStatus)
      || rawSt === 'cancelled_order'
    );
    const st = (isCancelledOrd && rawSt !== INVOICE_STATUSES.ISSUED) ? 'cancelled_order' : rawSt;
    if (st in summary) summary[st] += 1;
  }
  const pendingVatCount = summary.pending + summary.requested + summary.processing + summary.returned + summary.verified;
  const payload = sanitizeResponseForActor({
    ok: true,
    dataEnv: targetEnv,
    canVerifyOrIssue: canActorVerifyOrIssueInvoice(actor, config),
    pendingVatCount,
    summary: {
      ...summary,
      pendingVatCount
    }
  }, actor);
  return jsonResponse(payload, 200, corsHeaders);
}

async function handleRequestInvoice(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (isCheckboxRbacSource(actor.rbacSource)) {
    if (!hasVatRequestPermission(actor) && !hasVatManagePermission(actor)) {
      return jsonResponse(
        { ok: false, error: 'VAT_REQUEST_FORBIDDEN', message: 'Tài khoản chưa được tích quyền Yêu cầu xuất VAT (BX) trên Sheet PHÂN QUYỀN.' },
        403,
        corsHeaders
      );
    }
  } else if (!hasVatRequestPermission(actor)) {
    const subroleBlock = assertAccountingSubroleAllowed(actor, ALLOWED_VAT_ACCOUNTING_SUBROLES, corsHeaders);
    if (subroleBlock) return subroleBlock;
  }

  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  if (!orderCode) {
    return jsonResponse(
      { ok: false, error: 'ORDER_CODE_REQUIRED', message: 'Vui long cung cap ma don hang.' },
      400,
      corsHeaders
    );
  }

  const nowIso = new Date().toISOString();
  const explicitCustomerId = cleanOpsDocId(body?.customerId || '', 96);

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const requestId = buildVatDocId(orderCode);
    const orderDocName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const vatDocName = fsDocName(env, OPS_COLLECTIONS.INVOICE_REQUESTS, requestId);
    const initialReads = [orderDocName, vatDocName];
    if (explicitCustomerId) {
      initialReads.push(fsDocName(env, OPS_COLLECTIONS.CUSTOMERS, explicitCustomerId));
    }
    const snapMap = await tx.batchGet(initialReads);
    const orderSnap = snapMap.get(orderDocName);
    if (!orderSnap?.exists || !orderSnap.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }

    const order = { ...orderSnap.data, orderCode };
    const reqStaffBranchByEmail = isBranchScopedVatActor(actor)
      && !formatCanonicalBranchCode(order.branchCode || order.branch || '')
      ? await loadStaffBranchByEmail(env, saToken, fetcher)
      : null;
    if (!canActorViewOrderOrRequest(actor, order, { staffBranchByEmail: reqStaffBranchByEmail })) {
      throw Object.assign(new Error('ORDER_FORBIDDEN'), { status: 403, code: 'ORDER_FORBIDDEN' });
    }
    // VAT request is independent of commission lock (order.isLocked); block ONLY cancelled or deleted orders
    if (order.isDeleted === true || order.status === 'deleted' || order.status === 'cancelled') {
      throw Object.assign(
        new Error('Không thể yêu cầu hóa đơn VAT cho đơn hàng đã hủy hoặc đã xóa.'),
        { status: 409, code: 'ORDER_NOT_ELIGIBLE_FOR_INVOICE' }
      );
    }

    const existingVatSnap = snapMap.get(vatDocName);
    const existingVat = existingVatSnap?.exists && existingVatSnap.data ? existingVatSnap.data : null;
    const existingStatus = String(existingVat?.status || '').toLowerCase();
    const expectedLockVersion = body?.expectedLockVersion !== undefined
      ? body.expectedLockVersion
      : (body?.lockVersion !== undefined ? body.lockVersion : null);
    const isReRequestableStatus = existingStatus === INVOICE_STATUSES.WITHDRAWN
      || existingStatus === INVOICE_STATUSES.REJECTED
      || existingStatus === 'voided';
    if (existingVat && !canActorVerifyOrIssueInvoice(actor, config) && !isReRequestableStatus) {
      const lockErr = getVatSalesEditLockError(existingVat, expectedLockVersion);
      if (lockErr) {
        const effCode = existingStatus === INVOICE_STATUSES.ISSUED ? 'INVOICE_ALREADY_ISSUED' : lockErr.code;
        throw Object.assign(new Error(lockErr.message), {
          status: lockErr.status || 409,
          code: effCode,
          reason: lockErr.reason || lockErr.code,
          extra: {
            currentStatus: existingStatus,
            currentLockVersion: Math.max(0, Math.floor(Number(existingVat.lockVersion) || 0))
          }
        });
      }
    } else if (existingVat && expectedLockVersion !== null && expectedLockVersion !== '') {
      const curVer = Math.max(0, Math.floor(Number(existingVat.lockVersion) || 0));
      const expVer = Math.max(0, Math.floor(Number(expectedLockVersion) || 0));
      if (curVer !== expVer) {
        throw Object.assign(new Error('Yêu cầu VAT đã được cập nhật bởi người khác. Vui lòng tải lại.'), {
          status: 409,
          code: 'VAT_STALE_VERSION',
          extra: { currentStatus: existingStatus, currentLockVersion: curVer }
        });
      }
    }

    const phoneDigits = normalizePhoneDigits(order.guestPhone || order.customerPhone || '');
    const customerId = explicitCustomerId
      || cleanOpsDocId(order.customerId || order.agencyId || '', 96)
      || (phoneDigits.length >= 8 ? cleanOpsDocId(`cust_phone_${phoneDigits}`, 64) : '');
    let customerSnap = customerId ? snapMap.get(fsDocName(env, OPS_COLLECTIONS.CUSTOMERS, customerId)) : null;
    if (customerId && !customerSnap) {
      const custDocName = fsDocName(env, OPS_COLLECTIONS.CUSTOMERS, customerId);
      const custMap = await tx.batchGet([custDocName]);
      customerSnap = custMap.get(custDocName) || null;
    }

    const customerData = customerSnap?.exists && customerSnap.data ? customerSnap.data : null;
    const savedList = Array.isArray(customerData?.savedInvoiceCompanies) ? customerData.savedInvoiceCompanies : [];

    const prevBuyerType = existingVat ? normalizeBuyerType(existingVat.buyerType) : null;
    const buyerType = normalizeBuyerType(body?.buyerType ?? body?.invoiceType ?? existingVat?.buyerType);
    const isIndividualBuyer = buyerType === BUYER_TYPES.INDIVIDUAL;
    const switchedBusinessToIndividual = Boolean(existingVat && prevBuyerType === BUYER_TYPES.BUSINESS && isIndividualBuyer);

    // Resolve saved company selection ONLY for Business buyers (NEVER inherit saved company for Individual!)
    let selectedSaved = null;
    if (!isIndividualBuyer) {
      if (body?.savedCompanyIndex !== undefined && body.savedCompanyIndex !== null && body.savedCompanyIndex !== '') {
        const idx = Number(body.savedCompanyIndex);
        if (Number.isInteger(idx) && idx >= 0 && idx < savedList.length) {
          selectedSaved = savedList[idx];
        }
      }
      if (!selectedSaved && (body?.savedCompanyId || body?.savedCompanyTaxCode)) {
        const targetId = String(body.savedCompanyId || '').trim();
        const targetTax = normalizeTaxCode(body.savedCompanyTaxCode || '');
        selectedSaved = savedList.find((c) => (
          (targetId && String(c?.id || c?.companyId || '').trim() === targetId)
          || (targetTax && normalizeTaxCode(c?.taxCode || '') === targetTax)
        )) || null;
      }
    }

    const explicitIndividualName = (body?.buyerName !== undefined && String(body.buyerName).trim() !== '')
      ? body.buyerName
      : (body?.companyName !== undefined ? body.companyName : '');
    const rawTaxCode = isIndividualBuyer
      ? normalizeTaxCode(body?.taxCode ?? '')
      : normalizeTaxCode(body?.taxCode ?? selectedSaved?.taxCode ?? '');
    const companyName = isIndividualBuyer
      ? sanitizeOpsText(explicitIndividualName, 200)
      : sanitizeOpsText(body?.companyName ?? body?.buyerName ?? selectedSaved?.companyName ?? '', 200);
    const companyAddress = isIndividualBuyer
      ? sanitizeOpsText(body?.companyAddress ?? '', 320)
      : sanitizeOpsText(body?.companyAddress ?? selectedSaved?.companyAddress ?? '', 320);
    const rawBuyerEmail = isIndividualBuyer
      ? sanitizeOpsText(body?.buyerEmail ?? '', 200).toLowerCase()
      : sanitizeOpsText(body?.buyerEmail ?? selectedSaved?.buyerEmail ?? '', 200).toLowerCase();
    const note = sanitizeOpsText(body?.note || '', 600);
    const invoiceContent = sanitizeOpsText(body?.invoiceContent ?? existingVat?.invoiceContent ?? '', 260);
    const orderTotalReceivable = Math.max(0, Math.round(Number(order.currentOrderTotalReceivable ?? order.totalReceivable) || 0));
    const reqActionNorm = String(body?.action || 'request').trim().toLowerCase();
    const isStrictSubmitAction = reqActionNorm === 'submit_request' || reqActionNorm === 'update_request';
    const rawRequestedAmtInput = body?.requestedInvoiceAmount !== undefined
      ? body.requestedInvoiceAmount
      : body?.requestedAmount;

    const hasExplicitRequestedAmt = rawRequestedAmtInput !== undefined
      && rawRequestedAmtInput !== null
      && rawRequestedAmtInput !== '';
    let requestedInvoiceAmount = orderTotalReceivable;
    if (hasExplicitRequestedAmt) {
      const parsedReqAmt = Number(rawRequestedAmtInput);
      if (!Number.isFinite(parsedReqAmt) || !Number.isInteger(parsedReqAmt) || parsedReqAmt <= 0) {
        throw Object.assign(
          new Error('Số tiền yêu cầu xuất hóa đơn phải là số nguyên dương lớn hơn 0đ.'),
          { status: 400, code: 'INVALID_REQUESTED_INVOICE_AMOUNT' }
        );
      }
      if (order.totalReceivable !== undefined && order.totalReceivable !== null && parsedReqAmt > orderTotalReceivable) {
        throw Object.assign(
          new Error(`Số tiền yêu cầu xuất hóa đơn (${parsedReqAmt.toLocaleString('vi-VN')}đ) không được vượt quá tổng phải thu hiện tại của đơn (${orderTotalReceivable.toLocaleString('vi-VN')}đ).`),
          {
            status: isStrictSubmitAction ? 409 : 400,
            code: isStrictSubmitAction ? 'INVOICE_AMOUNT_EXCEEDS_ORDER_TOTAL' : 'REQUESTED_INVOICE_AMOUNT_EXCEEDS_ORDER_TOTAL',
            reason: isStrictSubmitAction ? 'REQUESTED_INVOICE_AMOUNT_EXCEEDS_ORDER_TOTAL' : 'INVOICE_AMOUNT_EXCEEDS_ORDER_TOTAL',
            extra: {
              currentOrderTotalReceivable: orderTotalReceivable,
              requestedInvoiceAmount: parsedReqAmt
            }
          }
        );
      }
      requestedInvoiceAmount = parsedReqAmt;
    }

    let taxCode = '';
    if (buyerType === BUYER_TYPES.INDIVIDUAL) {
      if (!companyName) {
        throw Object.assign(
          new Error('Vui lòng nhập Tên người mua xuất hóa đơn cá nhân.'),
          { status: 400, code: 'INVOICE_COMPANY_REQUIRED' }
        );
      }
      if (rawTaxCode) {
        const mstCheck = validateVietnamTaxCodeStrict(rawTaxCode);
        if (!mstCheck.ok) {
          throw Object.assign(
            new Error(mstCheck.message),
            { status: 400, code: mstCheck.errorCode }
          );
        }
        taxCode = mstCheck.normalized;
      }
    } else {
      if (!rawTaxCode || !companyName) {
        throw Object.assign(
          new Error('Vui long nhap Ma so thue va Ten cong ty xuat hoa don.'),
          { status: 400, code: 'INVOICE_COMPANY_REQUIRED' }
        );
      }
      const mstCheck = validateVietnamTaxCodeStrict(rawTaxCode);
      if (!mstCheck.ok) {
        throw Object.assign(
          new Error(mstCheck.message),
          { status: 400, code: mstCheck.errorCode }
        );
      }
      taxCode = mstCheck.normalized;
    }

    if (rawBuyerEmail && !rawBuyerEmail.includes('@')) {
      throw Object.assign(
        new Error('Email nhan hoa don khong hop le.'),
        { status: 400, code: 'INVALID_BUYER_EMAIL' }
      );
    }
    const buyerEmail = normalizeEmail(rawBuyerEmail);

    const fieldsComplete = computeFieldsComplete({ buyerType, taxCode, companyName, companyAddress, buyerEmail });
    const verificationStatus = !taxCode
      ? VERIFICATION_STATUSES.UNVERIFIED_MANUAL
      : resolveVerificationStatus({
        rawStatus: body?.verificationStatus || (!isIndividualBuyer && selectedSaved?.verificationStatus === VERIFICATION_STATUSES.VERIFIED_GDT ? VERIFICATION_STATUSES.VERIFIED_GDT : ''),
        verifiedGdt: body?.verifiedGdt === true || (!isIndividualBuyer && selectedSaved?.verifiedGdt === true),
        companyName,
        existing: switchedBusinessToIndividual ? null : existingVat,
        taxCode
      });

    const dataEnv = order.dataEnv === 'live' ? 'live' : (config.activeDataEnv === 'live' ? 'live' : 'pilot');
    const isUpdate = Boolean(existingVat);
    const isResubmittedAfterReturn = existingStatus === INVOICE_STATUSES.RETURNED;
    const preserveIssued = existingStatus === INVOICE_STATUSES.ISSUED && canActorVerifyOrIssueInvoice(actor, config);
    const nextResubmittedAfterReturn = preserveIssued
      ? false
      : (isResubmittedAfterReturn
        ? true
        : (existingStatus === INVOICE_STATUSES.REQUESTED || existingStatus === INVOICE_STATUSES.PENDING
          ? existingVat?.resubmittedAfterReturn === true
          : false));
    const inputInvoiceFields = parseInputInvoiceFields(body, existingVat || {});
    const nextComments = body?.comment || body?.commentText
      ? appendVatComment(existingVat?.comments, body.comment || body.commentText, actor, nowIso)
      : (Array.isArray(existingVat?.comments) ? existingVat.comments : []);
    const prevHistory = Array.isArray(existingVat?.history) ? existingVat.history.slice(-29) : [];
    const nextHistory = [
      ...prevHistory,
      {
        action: isResubmittedAfterReturn
          ? 'resubmitted_after_return'
          : (isUpdate ? (existingStatus === 'withdrawn' ? 're_requested' : 'updated') : 'requested'),
        previousStatus: existingStatus || '',
        requestedInvoiceAmount,
        invoiceContent,
        note,
        byEmail: actor.email,
        byName: actor.name || actor.email,
        at: nowIso
      }
    ];

    const requestDoc = {
      ...(existingVat || {}),
      requestId,
      dataEnv,
      orderCode,
      customerId: customerId || existingVat?.customerId || '',
      salesEmail: String(order.salesEmail || actor.email || '').toLowerCase(),
      salesName: sanitizeOpsText(order.salesName || actor.name || '', 80),
      branch: sanitizeOpsText(order.branch || actor.branch || '', 40),
      branchCode: formatCanonicalBranchCode(order.branchCode || order.branch || actor.branchCode || actor.branch || ''),
      guestRepName: sanitizeOpsText(order.guestRepName || '', 120),
      totalReceivable: orderTotalReceivable,
      requestedInvoiceAmount,
      requestedAmount: requestedInvoiceAmount,
      requestedBySales: true,
      resubmittedAfterReturn: nextResubmittedAfterReturn,
      ...(isResubmittedAfterReturn ? {
        resubmittedAt: nowIso,
        resubmittedBy: actor.email,
        resubmittedByName: actor.name || actor.email
      } : {}),
      totalAmount: preserveIssued
        ? Math.max(0, Math.round(Number(existingVat?.totalAmount ?? requestedInvoiceAmount) || 0))
        : requestedInvoiceAmount,
      buyerType,
      buyerName: companyName,
      taxCode,
      companyName,
      companyAddress,
      buyerEmail,
      invoiceContent,
      note,
      fieldsComplete,
      verificationStatus: taxCode ? verificationStatus : VERIFICATION_STATUSES.UNVERIFIED_MANUAL,
      verifiedGdt: Boolean(taxCode && verificationStatus === VERIFICATION_STATUSES.VERIFIED_GDT),
      status: preserveIssued ? INVOICE_STATUSES.ISSUED : INVOICE_STATUSES.REQUESTED,
      vatStatus: preserveIssued ? INVOICE_STATUSES.ISSUED : INVOICE_STATUSES.REQUESTED,
      lockVersion: Math.max(0, Math.floor(Number(existingVat?.lockVersion) || 0)) + 1,
      canEditBySales: !preserveIssued,
      invoiceNumber: preserveIssued ? String(existingVat?.invoiceNumber || '') : '',
      invoiceSymbol: preserveIssued ? String(existingVat?.invoiceSymbol || '') : sanitizeOpsText(body?.invoiceSymbol ?? existingVat?.invoiceSymbol ?? '', 40),
      issuedDate: preserveIssued ? String(existingVat?.issuedDate || '') : '',
      vatRateApplied: preserveIssued ? (existingVat?.vatRateApplied ?? null) : null,
      ...inputInvoiceFields,
      comments: nextComments,
      history: nextHistory,
      requestedBy: existingVat?.requestedBy || actor.email,
      requestedByName: existingVat?.requestedByName || actor.name,
      requestedAt: existingVat?.requestedAt || nowIso,
      createdAt: existingVat?.createdAt || nowIso,
      updatedBy: actor.email,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.INVOICE_REQUESTS, requestId, requestDoc);

    // v6.11.68 (Item 10): Persist/upsert buyer VAT profile on EVERY successful VAT request (not only verified_gdt!),
    // deduped by taxCode or normalized name+email, most recent first, max 20. Skip only fake/test placeholder names.
    let savedCompanyAdded = false;
    let buyerVatHistorySaved = false;
    if (
      customerId
      && companyName
      && !isTestOrPlaceholderCompanyName(companyName)
    ) {
      const wasVerifiedAlreadySaved = Boolean(
        taxCode && savedList.some((c) => normalizeTaxCode(c?.taxCode || '') === taxCode && (c?.verifiedGdt === true || c?.verificationStatus === VERIFICATION_STATUSES.VERIFIED_GDT))
      );
      const nextSaved = upsertBuyerVatHistoryList(
        savedList,
        {
          buyerType,
          companyName,
          taxCode,
          companyAddress,
          buyerEmail,
          verificationStatus: taxCode ? verificationStatus : VERIFICATION_STATUSES.UNVERIFIED_MANUAL,
          verifiedGdt: Boolean(taxCode && verificationStatus === VERIFICATION_STATUSES.VERIFIED_GDT)
        },
        { nowIso, savedBy: actor.email, maxItems: 20 }
      );
      tx.set(OPS_COLLECTIONS.CUSTOMERS, customerId, {
        ...(customerData || {
          customerId,
          dataEnv,
          name: sanitizeOpsText(order.guestRepName || companyName, 160),
          phone: sanitizeOpsText(order.guestPhone || order.customerPhone || '', 32),
          createdAt: nowIso
        }),
        savedInvoiceCompanies: nextSaved,
        updatedBy: actor.email,
        updatedAt: nowIso
      });
      buyerVatHistorySaved = true;
      if (
        buyerType === BUYER_TYPES.BUSINESS
        && taxCode
        && verificationStatus === VERIFICATION_STATUSES.VERIFIED_GDT
        && !wasVerifiedAlreadySaved
      ) {
        savedCompanyAdded = true;
      }
    }

    const nextOrder = {
      ...order,
      needsInvoice: true,
      invoiceRequestId: requestId,
      invoiceStatus: requestDoc.status,
      vatStatus: requestDoc.status,
      invoiceBuyerType: buyerType,
      invoiceTaxCode: taxCode,
      invoiceCompanyName: companyName,
      updatedBy: actor.email,
      updatedAt: nowIso
    };
    const syncedOrder = await syncOrderAndIndexInTx(tx, env, nextOrder);

    safeNotifyVatEventInTx(tx, {
      dataEnv,
      eventId: `${requestId}_req_${nowIso.slice(0, 16)}`,
      recipientKey: 'accountant_tax',
      eventType: 'vat_requested',
      targetRole: 'accountant_tax',
      orderCode,
      requestId,
      title: `Yêu cầu hóa đơn VAT · ${orderCode}`,
      message: taxCode
        ? `${actor.name || actor.email} gửi yêu cầu VAT (${companyName} · MST ${taxCode}).`
        : `${actor.name || actor.email} gửi yêu cầu VAT Cá nhân (${companyName}).`,
      branchCode: requestDoc.branchCode,
      actor,
      nowIso
    });

    appendOpsAuditInTx(tx, {
      actor,
      action: isUpdate ? 'update_invoice_request' : 'request_invoice',
      entityType: 'invoice_request',
      entityId: requestId,
      dataEnv,
      detail: {
        orderCode,
        customerId,
        taxCode,
        companyName,
        fieldsComplete,
        verificationStatus,
        isUpdate,
        savedCompanyAdded
      }
    });

    return { request: requestDoc, order: syncedOrder, savedCompanyAdded, buyerVatHistorySaved, isUpdate };
  }, { fetcher });

  const payload = sanitizeResponseForActor({
    ok: true,
    request: txResult.request,
    order: txResult.order,
    savedCompanyAdded: txResult.savedCompanyAdded,
    buyerVatHistorySaved: txResult.buyerVatHistorySaved,
    isUpdate: txResult.isUpdate
  }, actor);

  return jsonResponse(payload, txResult.isUpdate ? 200 : 201, corsHeaders);
}

/**
 * v6.11.68 (Item 10): Buyer VAT Profile History lookup by customerId / agencyId / phone / orderCode.
 * Accessible to Sales, ADOS, Manager, Operator, and KT (does NOT require crmEnabledLive).
 * Strictly returns buyer legal profile fields ONLY — NEVER returns amount or invoiceContent/description!
 */
async function handleGetBuyerVatHistory(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const role = String(actor?.staffRole || actor?.role || '').trim().toLowerCase();
  if (!actor || actor.isCtv === true || role === 'ctv') {
    return jsonResponse({ ok: false, error: 'BUYER_VAT_HISTORY_FORBIDDEN' }, 403, corsHeaders);
  }
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  let customerId = cleanOpsDocId(body?.customerId || '', 96);
  let agencyId = cleanOpsDocId(body?.agencyId || '', 96);
  let phoneDigits = normalizePhoneDigits(body?.phone || body?.guestPhone || '');

  if (orderCode) {
    const orderSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.ORDERS, orderCode, fetcher).catch(() => null);
    if (orderSnap?.data) {
      const ord = { ...orderSnap.data, orderCode };
      const staffBranchByEmail = isBranchScopedOrderViewer(actor) && !formatCanonicalBranchCode(ord.branchCode || ord.branch || '')
        ? await loadStaffBranchByEmail(env, saToken, fetcher)
        : null;
      if (!canActorViewOrderForVatReadOnly(actor, ord, { staffBranchByEmail })) {
        return jsonResponse({ ok: false, error: 'ORDER_FORBIDDEN' }, 403, corsHeaders);
      }
      if (!customerId && ord.customerId) customerId = cleanOpsDocId(ord.customerId, 96);
      if (!agencyId && ord.agencyId) agencyId = cleanOpsDocId(ord.agencyId, 96);
      if (!phoneDigits && (ord.guestPhone || ord.customerPhone)) {
        phoneDigits = normalizePhoneDigits(ord.guestPhone || ord.customerPhone || '');
      }
    }
  }

  const candidateCustomerIds = Array.from(new Set([
    customerId,
    agencyId,
    phoneDigits.length >= 8 ? cleanOpsDocId(`cust_phone_${phoneDigits}`, 64) : ''
  ].filter(Boolean)));

  const collected = [];
  if (candidateCustomerIds.length > 0) {
    const snaps = await Promise.all(
      candidateCustomerIds.map((cid) => fsGetDoc(env, saToken, OPS_COLLECTIONS.CUSTOMERS, cid, fetcher).catch(() => null))
    );
    for (const snap of snaps) {
      if (snap?.data && Array.isArray(snap.data.savedInvoiceCompanies)) {
        collected.push(...snap.data.savedInvoiceCompanies);
      }
    }
  }

  if (phoneDigits.length >= 8 || candidateCustomerIds.length > 0) {
    const [custRows, invRows] = await Promise.all([
      phoneDigits.length >= 8
        ? listCollectionBounded(env, saToken, OPS_COLLECTIONS.CUSTOMERS, fetcher, 2, 300).catch(() => [])
        : Promise.resolve([]),
      listCollectionBounded(env, saToken, OPS_COLLECTIONS.INVOICE_REQUESTS, fetcher, 2, 300).catch(() => [])
    ]);

    for (const crow of custRows) {
      const cd = crow?.data || {};
      const cPhone = normalizePhoneDigits(cd.phone || cd.guestPhone || cd.mobile || '');
      if (cPhone && cPhone === phoneDigits && Array.isArray(cd.savedInvoiceCompanies)) {
        collected.push(...cd.savedInvoiceCompanies);
        if (!customerId) customerId = cleanOpsDocId(cd.customerId || crow.id || '', 96);
      }
    }

    for (const irow of invRows) {
      const d = irow?.data || {};
      const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
      if (recEnv !== targetEnv) continue;
      const st = String(d.status || '').trim().toLowerCase();
      if (st === 'voided' || st === 'rejected') continue;
      const dCustId = cleanOpsDocId(d.customerId || d.agencyId || '', 96);
      const dPhone = normalizePhoneDigits(d.guestPhone || d.customerPhone || '');
      const matchesCustomer = Boolean(
        (dCustId && candidateCustomerIds.includes(dCustId))
        || (phoneDigits.length >= 8 && dPhone && dPhone === phoneDigits)
      );
      if (!matchesCustomer) continue;
      if (isTestOrPlaceholderCompanyName(d.companyName || d.buyerName || '')) continue;
      collected.push({
        buyerType: d.buyerType,
        companyName: d.companyName || d.buyerName || '',
        taxCode: d.taxCode || '',
        companyAddress: d.companyAddress || '',
        buyerEmail: d.buyerEmail || d.receiverEmail || '',
        verificationStatus: d.verificationStatus,
        verifiedGdt: d.verifiedGdt,
        updatedAt: d.updatedAt || d.createdAt || ''
      });
    }
  }

  const profiles = upsertBuyerVatHistoryList(collected, null, { maxItems: 20 });
  const payload = sanitizeResponseForActor({
    ok: true,
    dataEnv: targetEnv,
    customerId: customerId || agencyId || '',
    profiles,
    savedInvoiceCompanies: profiles,
    total: profiles.length
  }, actor);
  return jsonResponse(payload, 200, corsHeaders);
}

const DEFAULT_ALLOWED_MST_HOSTS = ['api.vietqr.io', 'esgoo.net'];

function getAllowedMstHosts(env) {
  const hosts = new Set(DEFAULT_ALLOWED_MST_HOSTS);
  const extra = String(env?.OPS_MST_ALLOWED_HOSTS || '').trim();
  if (extra) {
    for (const part of extra.split(',')) {
      const h = part.trim().toLowerCase();
      if (h && /^[a-z0-9.-]+$/.test(h) && !/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
        hosts.add(h);
      }
    }
  }
  return hosts;
}

export function buildMstLookupUrl(templateUrl, taxCode, env = null) {
  const raw = String(templateUrl || '').trim();
  if (!raw) return '';
  if (raw.toLowerCase() === 'disabled' || raw.toLowerCase() === 'off') return '';
  const encoded = encodeURIComponent(taxCode);
  const candidate = raw.includes('{taxCode}')
    ? raw.replace(/\{taxCode\}/g, encoded)
    : (raw.includes('{mst}') ? raw.replace(/\{mst\}/g, encoded) : `${raw.replace(/\/+$/, '')}/${encoded}`);
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:') return '';
    if (parsed.username || parsed.password) return '';
    if (parsed.port && parsed.port !== '443') return '';
    const host = parsed.hostname.toLowerCase();
    // Block IP literals & non-allowlisted hosts to prevent SSRF
    if (/^\[.*\]$/.test(host) || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host === 'localhost') return '';
    const allowedHosts = getAllowedMstHosts(env);
    if (!allowedHosts.has(host)) return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

function resolveMstProviderTag(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host.includes('vietqr.io')) return 'vietqr';
    if (host.includes('esgoo.net')) return 'esgoo';
    return host;
  } catch {
    return 'unknown';
  }
}

function parseMstProviderPayload(payload, taxCode) {
  if (!payload || typeof payload !== 'object') {
    return { status: 'invalid_payload', company: null, rateLimited: false };
  }
  const desc = String(payload.desc || payload.error_text || payload.message || '').trim();
  const rawCode = String(payload.code ?? '').trim();
  if (rawCode === '429' || /too many|rate.?limit|qu[aá]\s*t[aả]i|b[aậ]n/i.test(desc)) {
    return { status: 'rate_limited', company: null, rateLimited: true };
  }
  if (payload.error !== undefined && Number(payload.error) !== 0 && (!payload.data || typeof payload.data !== 'object')) {
    if (/timeout|busy|server|limit/i.test(desc)) {
      return { status: 'upstream_error', company: null, rateLimited: false };
    }
    return { status: 'not_found', company: null, rateLimited: false };
  }
  const dataObj = (payload.data && typeof payload.data === 'object') ? payload.data : payload;
  const companyName = sanitizeOpsText(
    dataObj.name || dataObj.companyName || dataObj.ten || dataObj.TenChinhThuc || dataObj.title || '',
    200
  );
  const companyAddress = sanitizeOpsText(
    dataObj.address || dataObj.companyAddress || dataObj.diaChi || dataObj.DiaChiTruSo || dataObj.dc || '',
    320
  );
  const shortName = sanitizeOpsText(
    dataObj.shortName || dataObj.internationalName || dataObj.tenQuocTe || dataObj.TenGiaoDich || '',
    160
  );
  if (!companyName) {
    return { status: 'not_found', company: null, rateLimited: false };
  }
  return {
    status: 'found',
    rateLimited: false,
    company: {
      taxCode: normalizeTaxCode(dataObj.id || dataObj.taxCode || dataObj.mst || dataObj.MaSoThue || taxCode) || taxCode,
      companyName,
      companyAddress,
      shortName
    }
  };
}

async function fetchSingleMstProvider({ url, taxCode, timeoutMs, fetcher }) {
  const provider = resolveMstProviderTag(url);
  const hasAbort = typeof AbortController === 'function';
  const controller = hasAbort ? new AbortController() : null;
  let timer = null;
  let timedOut = false;

  try {
    if (controller) {
      timer = setTimeout(() => {
        timedOut = true;
        try { controller.abort(); } catch {}
      }, timeoutMs);
    }

    const fetchOpts = {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': MST_STANDARD_USER_AGENT
      }
    };
    if (controller) fetchOpts.signal = controller.signal;

    const res = await fetcher(url, fetchOpts);
    const upstreamStatus = Number(res?.status) || 0;
    if (!res) {
      return { outcome: 'unavailable', reason: 'LOOKUP_UNAVAILABLE', upstreamStatus: null, provider, company: null };
    }
    if (upstreamStatus === 429) {
      return { outcome: 'retryable_error', reason: 'LOOKUP_RATE_LIMITED', upstreamStatus: 429, provider, company: null };
    }
    if (upstreamStatus === 404) {
      return { outcome: 'not_found', reason: 'NOT_FOUND', upstreamStatus: 404, provider, company: null };
    }
    if (!res.ok) {
      return {
        outcome: 'retryable_error',
        reason: upstreamStatus >= 500 ? 'LOOKUP_UPSTREAM_ERROR' : 'LOOKUP_UPSTREAM_ERROR',
        upstreamStatus,
        provider,
        company: null
      };
    }

    const payload = await res.json().catch(() => null);
    const parsed = parseMstProviderPayload(payload, taxCode);
    if (parsed.status === 'found' && parsed.company) {
      return { outcome: 'found', reason: 'FOUND', upstreamStatus, provider, company: parsed.company };
    }
    if (parsed.status === 'rate_limited') {
      return { outcome: 'retryable_error', reason: 'LOOKUP_RATE_LIMITED', upstreamStatus: 429, provider, company: null };
    }
    if (parsed.status === 'invalid_payload') {
      return { outcome: 'retryable_error', reason: 'LOOKUP_INVALID_PAYLOAD', upstreamStatus, provider, company: null };
    }
    if (parsed.status === 'upstream_error') {
      return { outcome: 'retryable_error', reason: 'LOOKUP_UPSTREAM_ERROR', upstreamStatus, provider, company: null };
    }
    return { outcome: 'not_found', reason: 'NOT_FOUND', upstreamStatus, provider, company: null };
  } catch (err) {
    const isAbort = timedOut || String(err?.name || '').toLowerCase() === 'aborterror';
    return {
      outcome: 'retryable_error',
      reason: isAbort ? 'LOOKUP_TIMEOUT' : 'LOOKUP_UNAVAILABLE',
      upstreamStatus: isAbort ? 408 : null,
      provider,
      company: null
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function getMstFailureMessageVi(reason, upstreamStatus) {
  if (reason === 'LOOKUP_DISABLED') {
    return 'Tính năng tra cứu MST tự động đang tắt. Dữ liệu đã nhập được giữ nguyên, Anh/Chị vui lòng nhập thủ công.';
  }
  if (reason === 'NOT_FOUND') {
    return 'Không tìm thấy doanh nghiệp với Mã số thuế này. Dữ liệu đã nhập vẫn được giữ nguyên, Anh/Chị có thể kiểm tra lại MST hoặc tự nhập thông tin.';
  }
  if (reason === 'LOOKUP_RATE_LIMITED') {
    return 'Nguồn tra cứu MST đang quá tải tạm thời (429). Dữ liệu đã nhập vẫn được giữ nguyên, Anh/Chị có thể thử lại sau vài giây hoặc nhập thủ công.';
  }
  if (reason === 'LOOKUP_TIMEOUT') {
    return 'Nguồn tra cứu MST phản hồi quá thời gian chờ. Dữ liệu đã nhập vẫn được giữ nguyên, Anh/Chị có thể thử lại hoặc nhập thủ công.';
  }
  if (reason === 'LOOKUP_INVALID_PAYLOAD') {
    return 'Dữ liệu trả về từ nguồn tra cứu MST không đúng định dạng. Dữ liệu đã nhập vẫn được giữ nguyên, Anh/Chị vui lòng nhập thủ công.';
  }
  if (reason === 'LOOKUP_UPSTREAM_ERROR') {
    const codeLabel = upstreamStatus ? ` (HTTP ${upstreamStatus})` : '';
    return `Nguồn tra cứu MST đang tạm gián đoạn${codeLabel}. Dữ liệu đã nhập vẫn được giữ nguyên, Anh/Chị có thể nhập thủ công.`;
  }
  return 'Không thể kết nối nguồn tra cứu MST. Dữ liệu đã nhập vẫn được giữ nguyên, Anh/Chị có thể nhập thủ công.';
}

async function handleLookupMst(env, saToken, body, config, fetcher, corsHeaders) {
  const rawTaxCode = normalizeTaxCode(body?.taxCode ?? body?.mst ?? '');
  const mstCheck = validateVietnamTaxCodeStrict(rawTaxCode);
  if (!mstCheck.ok) {
    return jsonResponse(
      {
        ok: false,
        error: mstCheck.errorCode,
        reason: mstCheck.errorCode,
        message: mstCheck.message,
        taxCode: mstCheck.normalized,
        companyName: '',
        companyAddress: '',
        found: false,
        fieldsComplete: false,
        verificationStatus: VERIFICATION_STATUSES.FAILED,
        verifiedGdt: false,
        upstreamStatus: null,
        provider: 'validator',
        providerUsed: 'validator'
      },
      400,
      corsHeaders
    );
  }
  const taxCode = mstCheck.normalized;
  const nowMs = Date.now();
  const cacheDocId = cleanOpsDocId(taxCode, 32);

  // 1. Check Firestore MST cache (TTL 30 days — ONLY verified_gdt entries)
  if (saToken && body?.bypassCache !== true && cacheDocId) {
    const cachedSnap = await fsGetDoc(env, saToken, MST_CACHE_COLLECTION, cacheDocId, fetcher).catch(() => null);
    const cached = cachedSnap?.data && typeof cachedSnap.data === 'object' ? cachedSnap.data : null;
    if (
      cached
      && cached.found === true
      && cached.verifiedGdt === true
      && cached.verificationStatus === VERIFICATION_STATUSES.VERIFIED_GDT
      && cached.company
      && typeof cached.company === 'object'
      && cached.company.companyName
      && !isTestOrPlaceholderCompanyName(cached.company.companyName)
    ) {
      const cachedAtMs = Number(cached.cachedAtMs) || Date.parse(cached.cachedAt || '') || 0;
      const expiresAtMs = Number(cached.expiresAtMs) || (cachedAtMs > 0 ? cachedAtMs + MST_CACHE_TTL_MS : 0);
      if (expiresAtMs > nowMs) {
        const cachedProvider = sanitizeOpsText(cached.providerUsed || cached.provider || 'cache', 40) || 'cache';
        const cachedCompany = {
          taxCode: normalizeTaxCode(cached.company.taxCode || taxCode) || taxCode,
          companyName: sanitizeOpsText(cached.company.companyName || '', 200),
          companyAddress: sanitizeOpsText(cached.company.companyAddress || '', 320),
          shortName: sanitizeOpsText(cached.company.shortName || '', 160)
        };
        return jsonResponse({
          ok: true,
          taxCode,
          found: true,
          companyName: cachedCompany.companyName,
          companyAddress: cachedCompany.companyAddress,
          fromCache: true,
          manualRequired: false,
          verificationStatus: VERIFICATION_STATUSES.VERIFIED_GDT,
          verifiedGdt: true,
          fieldsComplete: Boolean(cachedCompany.companyName && cachedCompany.companyAddress),
          company: cachedCompany,
          reason: 'CACHE_HIT',
          message: 'Đã nạp thông tin doanh nghiệp đã xác thực từ bộ nhớ đệm.',
          upstreamStatus: 200,
          provider: cachedProvider,
          providerUsed: cachedProvider
        }, 200, corsHeaders);
      }
    }
  }

  const templateUrl = String(
    env?.OPS_MST_LOOKUP_URL
    || config?.financeLiveConfig?.mstLookupUrl
    || DEFAULT_MST_LOOKUP_URL
  ).trim();
  const fallbackTemplateUrl = String(
    env?.OPS_MST_FALLBACK_URL
    || config?.financeLiveConfig?.mstFallbackUrl
    || DEFAULT_MST_FALLBACK_URL
  ).trim();

  const primaryUrl = buildMstLookupUrl(templateUrl, taxCode, env);
  if (!primaryUrl) {
    return jsonResponse({
      ok: true,
      taxCode,
      found: false,
      companyName: '',
      companyAddress: '',
      manualRequired: true,
      verificationStatus: VERIFICATION_STATUSES.UNVERIFIED_MANUAL,
      verifiedGdt: false,
      reason: 'LOOKUP_DISABLED',
      message: getMstFailureMessageVi('LOOKUP_DISABLED', null),
      upstreamStatus: null,
      provider: 'none',
      providerUsed: 'none'
    }, 200, corsHeaders);
  }

  const timeoutMs = Math.min(8000, Math.max(500, Number(env?.OPS_MST_TIMEOUT_MS) || 3000));
  const fallbackUrl = buildMstLookupUrl(fallbackTemplateUrl, taxCode, env);

  // 2. Call primary provider (api.vietqr.io) with 1 retry on busy/429/5xx/timeout/network error
  let primaryResult = await fetchSingleMstProvider({ url: primaryUrl, taxCode, timeoutMs, fetcher });
  let retried = false;
  if (primaryResult.outcome === 'retryable_error' || primaryResult.outcome === 'unavailable') {
    retried = true;
    primaryResult = await fetchSingleMstProvider({ url: primaryUrl, taxCode, timeoutMs, fetcher });
  }

  let finalResult = primaryResult;
  let fallbackUsed = false;

  // 3. Call secondary fallback provider (esgoo.net) if primary failed or returned not_found
  if (primaryResult.outcome !== 'found' && fallbackUrl && fallbackUrl !== primaryUrl) {
    const fbResult = await fetchSingleMstProvider({ url: fallbackUrl, taxCode, timeoutMs, fetcher });
    if (fbResult.outcome === 'found') {
      finalResult = fbResult;
      fallbackUsed = true;
    } else if (primaryResult.outcome === 'not_found') {
      // Preserve primary NOT_FOUND instead of masking with fallback 404/error
      finalResult = primaryResult;
    }
  }

  if (finalResult.outcome === 'found' && finalResult.company) {
    const { company } = finalResult;
    const verifiedGdt = !isTestOrPlaceholderCompanyName(company.companyName);
    const verificationStatus = verifiedGdt
      ? VERIFICATION_STATUSES.VERIFIED_GDT
      : VERIFICATION_STATUSES.UNVERIFIED_MANUAL;
    const providerTag = finalResult.provider || 'vietqr';

    // Cache ONLY verified_gdt results for 30 days
    if (saToken && verifiedGdt && cacheDocId) {
      const nowIso = new Date(nowMs).toISOString();
      await fsPatchDoc(
        env,
        saToken,
        MST_CACHE_COLLECTION,
        cacheDocId,
        {
          taxCode,
          found: true,
          verifiedGdt: true,
          verificationStatus: VERIFICATION_STATUSES.VERIFIED_GDT,
          company,
          provider: providerTag,
          providerUsed: providerTag,
          cachedAt: nowIso,
          cachedAtMs: nowMs,
          expiresAtMs: nowMs + MST_CACHE_TTL_MS
        },
        null,
        fetcher
      ).catch(() => null);
    }

    return jsonResponse({
      ok: true,
      taxCode,
      found: true,
      companyName: company.companyName || '',
      companyAddress: company.companyAddress || '',
      fromCache: false,
      retried,
      fallbackUsed,
      manualRequired: false,
      verificationStatus,
      verifiedGdt,
      fieldsComplete: Boolean(company.companyName && company.companyAddress),
      company,
      reason: fallbackUsed ? 'FOUND_FALLBACK' : 'FOUND',
      message: fallbackUsed
        ? 'Đã tra cứu thông tin doanh nghiệp thành công qua nguồn dự phòng.'
        : 'Đã tra cứu và xác thực thông tin doanh nghiệp thành công.',
      upstreamStatus: finalResult.upstreamStatus || 200,
      provider: providerTag,
      providerUsed: providerTag
    }, 200, corsHeaders);
  }

  const failReason = finalResult.reason || 'LOOKUP_UNAVAILABLE';
  const failStatus = finalResult.upstreamStatus ?? null;
  const failProvider = finalResult.provider || resolveMstProviderTag(primaryUrl);
  return jsonResponse({
    ok: true,
    taxCode,
    found: false,
    companyName: '',
    companyAddress: '',
    fromCache: false,
    retried,
    fallbackUsed: Boolean(fallbackUrl && fallbackUrl !== primaryUrl),
    manualRequired: true,
    verificationStatus: VERIFICATION_STATUSES.UNVERIFIED_MANUAL,
    verifiedGdt: false,
    reason: failReason,
    message: getMstFailureMessageVi(failReason, failStatus),
    upstreamStatus: failStatus,
    provider: failProvider,
    providerUsed: failProvider
  }, 200, corsHeaders);
}

async function handleVerifyOrIssue(env, saToken, actor, body, config, fetcher, corsHeaders) {
  // Chốt chặn (a): chỉ miễn trừ read-only Persona khi có cờ tường minh canPilotTestVatIssue === true trên môi trường pilot
  const allowPilotVatPersonaTest = Boolean(
    actor?.canPilotTestVatIssue === true
    && config?.activeDataEnv === 'pilot'
  );
  if (!allowPilotVatPersonaTest) {
    const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
    if (roBlock) return roBlock;
  }
  const subroleBlock = assertAccountingSubroleAllowed(actor, ALLOWED_VAT_ACCOUNTING_SUBROLES, corsHeaders);
  if (subroleBlock) return subroleBlock;
  if (!canActorVerifyOrIssueInvoice(actor, config)) {
    return jsonResponse(
      {
        ok: false,
        error: 'INVOICE_PERMISSION_DENIED',
        message: 'Chỉ Kế toán Tổng hợp, Kế toán Thuế hoặc SuperAdmin mới có quyền xác minh / phát hành / từ chối hóa đơn.'
      },
      403,
      corsHeaders
    );
  }

  const orderCodeFallback = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  const requestId = cleanOpsDocId(body?.requestId || body?.reqId || (orderCodeFallback ? buildVatDocId(orderCodeFallback) : ''), 96);
  if (!requestId) {
    return jsonResponse({ ok: false, error: 'INVOICE_REQUEST_ID_REQUIRED' }, 400, corsHeaders);
  }

  const nextStatus = String(body?.status || body?.nextStatus || '').trim().toLowerCase();
  if (!ALLOWED_VERIFY_STATUSES.has(nextStatus)) {
    if (actor?.isPersonaPreview === true && isPilotPersonaReadOnly(actor)) {
      return assertNotReadOnlyPersona(actor, corsHeaders);
    }
    return jsonResponse(
      {
        ok: false,
        error: 'INVALID_INVOICE_STATUS',
        message: 'Trang thai hoa don chi chap nhan: verified, issued, rejected.'
      },
      400,
      corsHeaders
    );
  }

  const invoiceNumber = sanitizeOpsText(body?.invoiceNumber || '', 80);
  const invoiceSymbol = sanitizeOpsText(body?.invoiceSymbol || '', 40);
  const rawIssuedDate = String(body?.issuedDate || '').trim();
  const note = sanitizeOpsText(body?.note ?? body?.reason ?? '', 600);
  const commentText = sanitizeOpsText(body?.comment ?? body?.commentText ?? '', 600);

  if (nextStatus === INVOICE_STATUSES.ISSUED && !isRealInvoiceNumber(invoiceNumber)) {
    return jsonResponse(
      {
        ok: false,
        error: 'INVOICE_NUMBER_REQUIRED',
        message: 'Bat buoc nhap so hoa don that (khong bo trong hoac nhap toan so 0) khi phat hanh.'
      },
      400,
      corsHeaders
    );
  }

  const nowIso = new Date().toISOString();
  const issuedDate = nextStatus === INVOICE_STATUSES.ISSUED
    ? (normalizeIsoDate(rawIssuedDate) || nowIso.slice(0, 10))
    : '';

  let vatRateApplied = null;
  if (body?.vatRateApplied !== undefined && body.vatRateApplied !== null && body.vatRateApplied !== '') {
    const parsedVat = Number(body.vatRateApplied);
    if (!Number.isFinite(parsedVat) || parsedVat < 0 || parsedVat > 100) {
      return jsonResponse({ ok: false, error: 'INVALID_VAT_RATE' }, 400, corsHeaders);
    }
    vatRateApplied = parsedVat;
  } else if (nextStatus === INVOICE_STATUSES.ISSUED && Number.isFinite(Number(config?.financeLiveConfig?.vatRate))) {
    const rawVatRate = Number(config.financeLiveConfig.vatRate);
    vatRateApplied = (rawVatRate > 0 && rawVatRate <= 1) ? Math.round(rawVatRate * 10000) / 100 : rawVatRate;
  }

  // Pre-load existing invoices for M15B #3 duplicate invoice number + order total cap verification
  const existingInvRows = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.INVOICE_REQUESTS, fetcher);

  const updated = await runFirestoreTransaction(env, saToken, async (tx) => {
    const reqDocName = fsDocName(env, OPS_COLLECTIONS.INVOICE_REQUESTS, requestId);
    const snapMap = await tx.batchGet([reqDocName]);
    const reqSnap = snapMap.get(reqDocName);
    if (!reqSnap?.exists || !reqSnap.data) {
      if (actor?.isPersonaPreview === true && isPilotPersonaReadOnly(actor)) {
        throw Object.assign(
          new Error('Chế độ xem thử vai trò (Persona) chỉ cho phép xem giao diện, không trao quyền ghi/sửa/lập phiếu.'),
          { status: 403, code: 'PERSONA_PREVIEW_READ_ONLY', reason: 'PERSONA_PREVIEW_READ_ONLY' }
        );
      }
      throw Object.assign(new Error('INVOICE_REQUEST_NOT_FOUND'), { status: 404, code: 'INVOICE_REQUEST_NOT_FOUND' });
    }

    const cur = reqSnap.data;
    const expectedLockVersion = body?.expectedLockVersion !== undefined
      ? body.expectedLockVersion
      : (body?.lockVersion !== undefined ? body.lockVersion : null);
    const curLockVersion = Math.max(0, Math.floor(Number(cur.lockVersion) || 0));
    if (expectedLockVersion !== null && expectedLockVersion !== '') {
      const expVer = Math.max(0, Math.floor(Number(expectedLockVersion) || 0));
      if (curLockVersion !== expVer) {
        throw Object.assign(new Error('Yêu cầu VAT đã được cập nhật bởi người khác. Vui lòng tải lại.'), {
          status: 409,
          code: 'VAT_STALE_VERSION',
          extra: { currentStatus: String(cur.status || '').toLowerCase(), currentLockVersion: curLockVersion }
        });
      }
    }
    // Chốt chặn (b) trong transaction sau khi đọc cur: tuyệt đối cấm Persona chạm hồ sơ Live
    if (
      actor?.isPersonaPreview === true
      && (config?.activeDataEnv !== 'pilot' || String(cur.dataEnv || '').trim().toLowerCase() !== 'pilot')
    ) {
      throw Object.assign(
        new Error('Chế độ xem thử Pilot (Persona) không được phép xác minh/phát hành/từ chối hồ sơ VAT thuộc môi trường Live.'),
        { status: 403, code: 'PILOT_PERSONA_LIVE_DOC_FORBIDDEN' }
      );
    }
    if (String(cur.status || '').trim().toLowerCase() === 'withdrawn') {
      throw Object.assign(
        new Error('Yêu cầu hóa đơn VAT này đã được rút lại, không thể xác minh hoặc phát hành.'),
        { status: 409, code: 'INVOICE_REQUEST_WITHDRAWN' }
      );
    }
    const dataEnv = cur.dataEnv === 'live' ? 'live' : (config.activeDataEnv === 'live' ? 'live' : 'pilot');
    const orderCode = cleanOpsDocId(cur.orderCode || '', 40).toUpperCase();

    // Strict Vietnam MST validation on verify / issue (individual allows empty MST; validate if provided)
    // Item 10a: When switching business -> individual (or individual without explicit payload), NEVER inherit old company taxCode/name/address!
    const prevBuyerType = normalizeBuyerType(cur.buyerType);
    const effectiveBuyerType = normalizeBuyerType(body?.buyerType ?? cur.buyerType);
    const isIndividualBuyer = effectiveBuyerType === BUYER_TYPES.INDIVIDUAL;
    const switchedBusinessToIndividual = prevBuyerType === BUYER_TYPES.BUSINESS && isIndividualBuyer;
    const effectiveTaxCode = switchedBusinessToIndividual
      ? normalizeTaxCode(body?.taxCode ?? '')
      : (isIndividualBuyer && body?.taxCode !== undefined
        ? normalizeTaxCode(body.taxCode)
        : normalizeTaxCode(body?.taxCode ?? cur.taxCode ?? ''));
    if (nextStatus !== INVOICE_STATUSES.REJECTED) {
      if (effectiveBuyerType === BUYER_TYPES.BUSINESS || effectiveTaxCode) {
        const mstCheck = validateVietnamTaxCodeStrict(effectiveTaxCode);
        if (!mstCheck.ok) {
          throw Object.assign(new Error(mstCheck.message), { status: 400, code: mstCheck.errorCode });
        }
      }
    }

    let orderSnap = null;
    if (orderCode) {
      const orderDocName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
      const orderMap = await tx.batchGet([orderDocName]);
      orderSnap = orderMap.get(orderDocName) || null;
    }
    const orderData = orderSnap?.exists && orderSnap.data ? orderSnap.data : null;
    const curStatusLower = String(cur.status || '').trim().toLowerCase();
    const isLinkedOrderCancelled = Boolean(
      isOrderStatusCancelled(orderData?.status)
      || cur.orderCancelled === true
      || isOrderStatusCancelled(cur.orderStatus)
      || curStatusLower === 'cancelled_order'
    );
    if (isLinkedOrderCancelled && curStatusLower !== INVOICE_STATUSES.ISSUED) {
      throw Object.assign(
        new Error('Đơn hàng đã hủy — dừng xuất hóa đơn VAT mới.'),
        { status: 400, code: 'ORDER_CANCELLED_VAT_STOPPED' }
      );
    }
    const orderTotalReceivable = Math.max(0, Math.round(Number(orderData?.totalReceivable ?? cur.totalReceivable) || 0));

    const explicitAmountRaw = body?.totalAmount ?? body?.invoiceAmount;
    const effectiveTotalAmount = (explicitAmountRaw !== undefined && explicitAmountRaw !== null && explicitAmountRaw !== '')
      ? Math.max(0, Math.round(Number(explicitAmountRaw) || 0))
      : Math.max(0, Math.round(Number(cur.requestedInvoiceAmount ?? cur.totalAmount ?? cur.invoiceAmount ?? orderTotalReceivable) || 0));

    const effectiveSymbol = invoiceSymbol || sanitizeOpsText(cur.invoiceSymbol || '', 40);

    // M15B #3 Controls: block duplicate invoiceNumber+invoiceSymbol globally in dataEnv,
    // and block total invoiced amount > order totalReceivable
    if (nextStatus === INVOICE_STATUSES.ISSUED || invoiceNumber || explicitAmountRaw !== undefined) {
      const envInvoices = existingInvRows
        .map((r) => ({ ...(r?.data || {}), id: r?.data?.requestId || r?.id || '' }))
        .filter((inv) => (inv.dataEnv === 'live' ? 'live' : 'pilot') === dataEnv);

      const incomingInvoice = {
        id: requestId,
        invoiceNumber: invoiceNumber || cur.invoiceNumber || '',
        invoiceSymbol: effectiveSymbol,
        totalAmount: effectiveTotalAmount
      };

      if (incomingInvoice.invoiceNumber) {
        const dupCheck = validateInvoiceIssueControls({
          existingInvoices: envInvoices,
          orderTotalReceivable: 0,
          incomingInvoice
        });
        if (!dupCheck.ok) {
          throw Object.assign(new Error(dupCheck.message), { status: 409, code: dupCheck.errorCode });
        }
      }

      if (orderTotalReceivable > 0 && (nextStatus === INVOICE_STATUSES.ISSUED || explicitAmountRaw !== undefined)) {
        const sameOrderInvoices = envInvoices.filter((inv) => (
          cleanOpsDocId(inv.orderCode || '', 40).toUpperCase() === orderCode
        ));
        const capCheck = validateInvoiceIssueControls({
          existingInvoices: sameOrderInvoices,
          orderTotalReceivable,
          incomingInvoice
        });
        if (!capCheck.ok) {
          throw Object.assign(new Error(capCheck.message), { status: 409, code: capCheck.errorCode });
        }
      }
    }

    const inputInvoiceFields = parseInputInvoiceFields(body, cur);
    const nextComments = commentText
      ? appendVatComment(cur.comments, commentText, actor, nowIso)
      : (Array.isArray(cur.comments) ? cur.comments : []);

    const explicitVerifyName = (body?.buyerName !== undefined && String(body.buyerName).trim() !== '')
      ? body.buyerName
      : (body?.companyName !== undefined ? body.companyName : (body?.buyerName !== undefined ? body.buyerName : undefined));
    const nextCompanyName = explicitVerifyName !== undefined
      ? sanitizeOpsText(explicitVerifyName, 200)
      : (switchedBusinessToIndividual ? '' : sanitizeOpsText(cur.companyName || cur.buyerName || '', 200));
    const nextCompanyAddress = body?.companyAddress !== undefined
      ? sanitizeOpsText(body.companyAddress, 320)
      : (switchedBusinessToIndividual ? '' : sanitizeOpsText(cur.companyAddress || '', 320));
    const nextVerificationStatus = !effectiveTaxCode
      ? VERIFICATION_STATUSES.UNVERIFIED_MANUAL
      : (body?.verificationStatus
        ? resolveVerificationStatus({
          rawStatus: body.verificationStatus,
          verifiedGdt: body.verifiedGdt === true,
          companyName: nextCompanyName,
          existing: switchedBusinessToIndividual ? null : cur,
          taxCode: effectiveTaxCode
        })
        : (switchedBusinessToIndividual
          ? VERIFICATION_STATUSES.UNVERIFIED_MANUAL
          : (cur.verificationStatus || VERIFICATION_STATUSES.UNVERIFIED_MANUAL)));

    const nextReq = {
      ...cur,
      requestId,
      buyerType: effectiveBuyerType,
      buyerName: nextCompanyName,
      taxCode: effectiveTaxCode,
      companyName: nextCompanyName,
      companyAddress: nextCompanyAddress,
      status: nextStatus,
      vatStatus: nextStatus,
      resubmittedAfterReturn: false,
      lockVersion: curLockVersion + 1,
      canEditBySales: canEditVatRequestBySales({ status: nextStatus }),
      invoiceSymbol: effectiveSymbol,
      totalAmount: effectiveTotalAmount,
      invoiceContent: body?.invoiceContent !== undefined
        ? sanitizeOpsText(body.invoiceContent, 260)
        : sanitizeOpsText(cur.invoiceContent || '', 260),
      note: note || cur.note || '',
      fieldsComplete: computeFieldsComplete({
        ...cur,
        buyerType: effectiveBuyerType,
        taxCode: effectiveTaxCode,
        companyName: nextCompanyName,
        companyAddress: nextCompanyAddress
      }),
      verificationStatus: nextVerificationStatus,
      verifiedGdt: Boolean(effectiveTaxCode && nextVerificationStatus === VERIFICATION_STATUSES.VERIFIED_GDT),
      ...inputInvoiceFields,
      comments: nextComments,
      updatedBy: actor.email,
      updatedByName: actor.name,
      updatedAt: nowIso,
      ...(actor?.isPersonaPreview === true ? { pilotPersonaSimulatedBy: actor.email } : {})
    };

    if (nextStatus === INVOICE_STATUSES.VERIFIED) {
      nextReq.verifiedBy = actor.email;
      nextReq.verifiedByName = actor.name;
      nextReq.verifiedAt = nowIso;
    } else if (nextStatus === INVOICE_STATUSES.ISSUED) {
      nextReq.invoiceNumber = invoiceNumber;
      nextReq.issuedDate = issuedDate;
      nextReq.vatRateApplied = vatRateApplied;
      nextReq.issuedBy = actor.email;
      nextReq.issuedByName = actor.name;
      nextReq.issuedAt = nowIso;
    } else if (nextStatus === INVOICE_STATUSES.REJECTED) {
      nextReq.rejectedBy = actor.email;
      nextReq.rejectedByName = actor.name;
      nextReq.rejectedAt = nowIso;
    }

    tx.set(OPS_COLLECTIONS.INVOICE_REQUESTS, requestId, nextReq);

    if (orderCode && orderData) {
      const nextOrder = {
        ...orderData,
        orderCode,
        invoiceRequestId: requestId,
        invoiceStatus: nextStatus,
        vatStatus: nextStatus,
        invoiceBuyerType: effectiveBuyerType,
        invoiceTaxCode: nextReq.taxCode,
        invoiceCompanyName: nextReq.companyName,
        invoiceNumber: nextStatus === INVOICE_STATUSES.ISSUED ? invoiceNumber : (orderData.invoiceNumber || ''),
        invoiceSymbol: nextStatus === INVOICE_STATUSES.ISSUED ? effectiveSymbol : (orderData.invoiceSymbol || ''),
        invoiceIssuedDate: nextStatus === INVOICE_STATUSES.ISSUED ? issuedDate : (orderData.invoiceIssuedDate || ''),
        updatedAt: nowIso
      };
      await syncOrderAndIndexInTx(tx, env, nextOrder, { isNew: false });
    }

    const notifyTargetEmail = normalizeEmail(cur.salesEmail || cur.requestedBy || orderData?.salesEmail || '');
    if (notifyTargetEmail) {
      const statusMsgMap = {
        verified: `Kế toán đã xác minh thông tin VAT cho đơn ${orderCode}.`,
        issued: `Kế toán đã phát hành hóa đơn VAT số ${invoiceNumber} cho đơn ${orderCode}.`,
        rejected: `Yêu cầu hóa đơn VAT đơn ${orderCode} bị từ chối${note ? `: ${note}` : '.'}`
      };
      safeNotifyVatEventInTx(tx, {
        dataEnv,
        eventId: `${requestId}_${nextStatus}_${nowIso.slice(0, 16)}`,
        recipientKey: notifyTargetEmail,
        eventType: `vat_${nextStatus}`,
        targetEmail: notifyTargetEmail,
        orderCode,
        requestId,
        title: `Cập nhật hóa đơn VAT · ${orderCode}`,
        message: statusMsgMap[nextStatus] || `Trạng thái VAT đơn ${orderCode}: ${nextStatus}`,
        branchCode: nextReq.branchCode || orderData?.branchCode || '',
        actor,
        nowIso
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: `invoice_${nextStatus}`,
      entityType: 'invoice_request',
      entityId: requestId,
      dataEnv,
      detail: {
        orderCode,
        previousStatus: cur.status || '',
        status: nextStatus,
        invoiceSymbol: nextReq.invoiceSymbol || '',
        invoiceNumber: nextReq.invoiceNumber || '',
        totalAmount: nextReq.totalAmount,
        issuedDate: nextReq.issuedDate || '',
        vatRateApplied: nextReq.vatRateApplied,
        inputInvoiceNumber: nextReq.inputInvoiceNumber || '',
        note: nextReq.note || '',
        ...(actor?.isPersonaPreview === true ? { pilotPersonaSimulatedBy: actor.email } : {})
      }
    });

    return nextReq;
  }, { fetcher });

  const payload = sanitizeResponseForActor({ ok: true, request: updated }, actor);
  return jsonResponse(payload, 200, corsHeaders);
}

async function handleAcceptInvoiceRequest(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canActorVerifyOrIssueInvoice(actor, config)) {
    return jsonResponse(
      {
        ok: false,
        error: 'INVOICE_PERMISSION_DENIED',
        message: 'Chỉ Kế toán Thuế (BK), Kế toán Tổng hợp hoặc Founder mới có quyền tiếp nhận xử lý hóa đơn VAT.'
      },
      403,
      corsHeaders
    );
  }
  const orderCodeFallback = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  const requestId = cleanOpsDocId(body?.requestId || body?.reqId || (orderCodeFallback ? buildVatDocId(orderCodeFallback) : ''), 96);
  if (!requestId) {
    return jsonResponse({ ok: false, error: 'INVOICE_REQUEST_ID_REQUIRED' }, 400, corsHeaders);
  }
  const expectedLockVersion = body?.expectedLockVersion !== undefined
    ? body.expectedLockVersion
    : (body?.lockVersion !== undefined ? body.lockVersion : null);
  const note = sanitizeOpsText(body?.note ?? body?.reason ?? '', 600);
  const nowIso = new Date().toISOString();

  const updated = await runFirestoreTransaction(env, saToken, async (tx) => {
    const reqDocName = fsDocName(env, OPS_COLLECTIONS.INVOICE_REQUESTS, requestId);
    const snapMap = await tx.batchGet([reqDocName]);
    const reqSnap = snapMap.get(reqDocName);
    if (!reqSnap?.exists || !reqSnap.data) {
      throw Object.assign(new Error('INVOICE_REQUEST_NOT_FOUND'), { status: 404, code: 'INVOICE_REQUEST_NOT_FOUND' });
    }
    const cur = reqSnap.data;
    const curStatus = String(cur.status || INVOICE_STATUSES.REQUESTED).trim().toLowerCase();
    const curLockVersion = Math.max(0, Math.floor(Number(cur.lockVersion) || 0));
    if (expectedLockVersion !== null && expectedLockVersion !== '') {
      const expVer = Math.max(0, Math.floor(Number(expectedLockVersion) || 0));
      if (curLockVersion !== expVer) {
        throw Object.assign(new Error('Yêu cầu VAT đã thay đổi phiên bản. Vui lòng tải lại.'), {
          status: 409,
          code: 'VAT_STALE_VERSION',
          extra: { currentStatus: curStatus, currentLockVersion: curLockVersion }
        });
      }
    }
    if (curStatus === INVOICE_STATUSES.ISSUED) {
      throw Object.assign(new Error('Hóa đơn VAT đã phát hành, không thể chuyển về Đang xử lý.'), {
        status: 409,
        code: 'INVOICE_ALREADY_ISSUED',
        extra: { currentStatus: curStatus, currentLockVersion: curLockVersion }
      });
    }
    if (curStatus === INVOICE_STATUSES.PROCESSING) {
      return { alreadyProcessing: true, request: { ...cur, requestId, lockVersion: curLockVersion, canEditBySales: false } };
    }
    if (!canTransitionVatStatus(curStatus, INVOICE_STATUSES.PROCESSING)) {
      throw Object.assign(new Error(`Không thể chuyển trạng thái VAT từ ${curStatus} sang processing.`), {
        status: 409,
        code: 'INVALID_VAT_TRANSITION',
        extra: { currentStatus: curStatus, currentLockVersion: curLockVersion }
      });
    }

    const dataEnv = cur.dataEnv === 'live' ? 'live' : (config.activeDataEnv === 'live' ? 'live' : 'pilot');
    const orderCode = cleanOpsDocId(cur.orderCode || orderCodeFallback || '', 40).toUpperCase();
    let orderData = null;
    if (orderCode) {
      const orderDocName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
      const oMap = await tx.batchGet([orderDocName]);
      if (oMap.get(orderDocName)?.exists) orderData = { ...oMap.get(orderDocName).data, orderCode };
    }
    const prevHistory = Array.isArray(cur.history) ? cur.history.slice(-29) : [];
    const nextReq = {
      ...cur,
      requestId,
      status: INVOICE_STATUSES.PROCESSING,
      vatStatus: INVOICE_STATUSES.PROCESSING,
      resubmittedAfterReturn: false,
      lockVersion: curLockVersion + 1,
      canEditBySales: false,
      processingBy: actor.email,
      processingByName: actor.name || actor.email,
      processingAt: nowIso,
      history: [
        ...prevHistory,
        {
          action: 'accepted_processing',
          previousStatus: curStatus,
          note,
          byEmail: actor.email,
          byName: actor.name || actor.email,
          at: nowIso
        }
      ],
      updatedBy: actor.email,
      updatedByName: actor.name || actor.email,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.INVOICE_REQUESTS, requestId, nextReq);

    if (orderCode && orderData) {
      await syncOrderAndIndexInTx(tx, env, {
        ...orderData,
        orderCode,
        invoiceRequestId: requestId,
        invoiceStatus: INVOICE_STATUSES.PROCESSING,
        vatStatus: INVOICE_STATUSES.PROCESSING,
        updatedAt: nowIso
      }, { isNew: false });
    }

    const notifyTargetEmail = normalizeEmail(cur.salesEmail || cur.requestedBy || orderData?.salesEmail || '');
    if (notifyTargetEmail) {
      safeNotifyVatEventInTx(tx, {
        dataEnv,
        eventId: `${requestId}_processing_${curLockVersion + 1}`,
        recipientKey: notifyTargetEmail,
        eventType: 'vat_processing',
        targetEmail: notifyTargetEmail,
        orderCode,
        requestId,
        title: `Kế toán thuế đã tiếp nhận VAT · ${orderCode}`,
        message: `${actor.name || actor.email} đang xử lý yêu cầu VAT đơn ${orderCode}. Form yêu cầu đã được khóa chỉnh sửa.`,
        branchCode: nextReq.branchCode || orderData?.branchCode || '',
        actor,
        nowIso
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'invoice_accept_processing',
      entityType: 'invoice_request',
      entityId: requestId,
      dataEnv,
      detail: { orderCode, previousStatus: curStatus, lockVersion: nextReq.lockVersion, note }
    });

    return { alreadyProcessing: false, request: nextReq };
  }, { fetcher });

  const payload = sanitizeResponseForActor({
    ok: true,
    alreadyProcessing: updated.alreadyProcessing,
    request: updated.request
  }, actor);
  return jsonResponse(payload, 200, corsHeaders);
}

async function handleReturnInvoiceRequest(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canActorVerifyOrIssueInvoice(actor, config)) {
    return jsonResponse(
      {
        ok: false,
        error: 'INVOICE_PERMISSION_DENIED',
        message: 'Chỉ Kế toán Thuế (BK), Kế toán Tổng hợp hoặc Founder mới có quyền trả lại yêu cầu hóa đơn VAT.'
      },
      403,
      corsHeaders
    );
  }
  const orderCodeFallback = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  const requestId = cleanOpsDocId(body?.requestId || body?.reqId || (orderCodeFallback ? buildVatDocId(orderCodeFallback) : ''), 96);
  if (!requestId) {
    return jsonResponse({ ok: false, error: 'INVOICE_REQUEST_ID_REQUIRED' }, 400, corsHeaders);
  }
  const expectedLockVersion = body?.expectedLockVersion !== undefined
    ? body.expectedLockVersion
    : (body?.lockVersion !== undefined ? body.lockVersion : null);
  const returnReason = sanitizeOpsText(body?.reason ?? body?.note ?? body?.returnReason ?? '', 600);
  const nowIso = new Date().toISOString();

  const updated = await runFirestoreTransaction(env, saToken, async (tx) => {
    const reqDocName = fsDocName(env, OPS_COLLECTIONS.INVOICE_REQUESTS, requestId);
    const snapMap = await tx.batchGet([reqDocName]);
    const reqSnap = snapMap.get(reqDocName);
    if (!reqSnap?.exists || !reqSnap.data) {
      throw Object.assign(new Error('INVOICE_REQUEST_NOT_FOUND'), { status: 404, code: 'INVOICE_REQUEST_NOT_FOUND' });
    }
    const cur = reqSnap.data;
    const curStatus = String(cur.status || INVOICE_STATUSES.REQUESTED).trim().toLowerCase();
    const curLockVersion = Math.max(0, Math.floor(Number(cur.lockVersion) || 0));
    if (expectedLockVersion !== null && expectedLockVersion !== '') {
      const expVer = Math.max(0, Math.floor(Number(expectedLockVersion) || 0));
      if (curLockVersion !== expVer) {
        throw Object.assign(new Error('Yêu cầu VAT đã thay đổi phiên bản. Vui lòng tải lại.'), {
          status: 409,
          code: 'VAT_STALE_VERSION',
          extra: { currentStatus: curStatus, currentLockVersion: curLockVersion }
        });
      }
    }
    if (curStatus === INVOICE_STATUSES.ISSUED) {
      throw Object.assign(new Error('Hóa đơn VAT đã phát hành, không thể trả lại yêu cầu.'), {
        status: 409,
        code: 'INVOICE_ALREADY_ISSUED',
        extra: { currentStatus: curStatus, currentLockVersion: curLockVersion }
      });
    }
    if (!canTransitionVatStatus(curStatus, INVOICE_STATUSES.RETURNED)) {
      throw Object.assign(new Error(`Không thể chuyển trạng thái VAT từ ${curStatus} sang returned.`), {
        status: 409,
        code: 'INVALID_VAT_TRANSITION',
        extra: { currentStatus: curStatus, currentLockVersion: curLockVersion }
      });
    }

    const dataEnv = cur.dataEnv === 'live' ? 'live' : (config.activeDataEnv === 'live' ? 'live' : 'pilot');
    const orderCode = cleanOpsDocId(cur.orderCode || orderCodeFallback || '', 40).toUpperCase();
    let orderData = null;
    if (orderCode) {
      const orderDocName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
      const oMap = await tx.batchGet([orderDocName]);
      if (oMap.get(orderDocName)?.exists) orderData = { ...oMap.get(orderDocName).data, orderCode };
    }
    const prevHistory = Array.isArray(cur.history) ? cur.history.slice(-29) : [];
    const nextComments = returnReason
      ? appendVatComment(cur.comments, `Trả lại yêu cầu VAT: ${returnReason}`, actor, nowIso)
      : (Array.isArray(cur.comments) ? cur.comments : []);
    const nextReq = {
      ...cur,
      requestId,
      status: INVOICE_STATUSES.RETURNED,
      vatStatus: INVOICE_STATUSES.RETURNED,
      resubmittedAfterReturn: false,
      lockVersion: curLockVersion + 1,
      canEditBySales: true,
      returnedBy: actor.email,
      returnedByName: actor.name || actor.email,
      returnedAt: nowIso,
      returnReason,
      comments: nextComments,
      history: [
        ...prevHistory,
        {
          action: 'returned',
          previousStatus: curStatus,
          reason: returnReason,
          byEmail: actor.email,
          byName: actor.name || actor.email,
          at: nowIso
        }
      ],
      updatedBy: actor.email,
      updatedByName: actor.name || actor.email,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.INVOICE_REQUESTS, requestId, nextReq);

    if (orderCode && orderData) {
      await syncOrderAndIndexInTx(tx, env, {
        ...orderData,
        orderCode,
        invoiceRequestId: requestId,
        invoiceStatus: INVOICE_STATUSES.RETURNED,
        vatStatus: INVOICE_STATUSES.RETURNED,
        updatedAt: nowIso
      }, { isNew: false });
    }

    const notifyTargetEmail = normalizeEmail(cur.salesEmail || cur.requestedBy || orderData?.salesEmail || '');
    if (notifyTargetEmail) {
      safeNotifyVatEventInTx(tx, {
        dataEnv,
        eventId: `${requestId}_returned_${curLockVersion + 1}`,
        recipientKey: notifyTargetEmail,
        eventType: 'vat_returned',
        targetEmail: notifyTargetEmail,
        orderCode,
        requestId,
        title: `Kế toán thuế trả lại yêu cầu VAT · ${orderCode}`,
        message: `${actor.name || actor.email} đã mở lại form yêu cầu VAT đơn ${orderCode}${returnReason ? `: ${returnReason}` : '.'}`,
        branchCode: nextReq.branchCode || orderData?.branchCode || '',
        actor,
        nowIso
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'invoice_returned',
      entityType: 'invoice_request',
      entityId: requestId,
      dataEnv,
      detail: { orderCode, previousStatus: curStatus, lockVersion: nextReq.lockVersion, reason: returnReason }
    });

    return nextReq;
  }, { fetcher });

  const payload = sanitizeResponseForActor({ ok: true, request: updated }, actor);
  return jsonResponse(payload, 200, corsHeaders);
}

async function handleWithdrawInvoiceRequest(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  const readBlock = assertVatReadAllowed(actor, corsHeaders);
  if (readBlock) return readBlock;

  const orderCodeFallback = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  const requestId = cleanOpsDocId(body?.requestId || body?.reqId || (orderCodeFallback ? buildVatDocId(orderCodeFallback) : ''), 96);
  if (!requestId) {
    return jsonResponse({ ok: false, error: 'INVOICE_REQUEST_ID_REQUIRED', message: 'Vui lòng cung cấp mã hồ sơ hoặc mã đơn hàng cần rút yêu cầu VAT.' }, 400, corsHeaders);
  }

  const withdrawReason = sanitizeOpsText(body?.reason ?? body?.note ?? '', 600);
  const nowIso = new Date().toISOString();

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const reqDocName = fsDocName(env, OPS_COLLECTIONS.INVOICE_REQUESTS, requestId);
    const snapMap = await tx.batchGet([reqDocName]);
    const reqSnap = snapMap.get(reqDocName);
    if (!reqSnap?.exists || !reqSnap.data) {
      throw Object.assign(new Error('INVOICE_REQUEST_NOT_FOUND'), { status: 404, code: 'INVOICE_REQUEST_NOT_FOUND' });
    }

    const cur = reqSnap.data;
    const expectedLockVersion = body?.expectedLockVersion !== undefined
      ? body.expectedLockVersion
      : (body?.lockVersion !== undefined ? body.lockVersion : null);
    const curLockVersion = Math.max(0, Math.floor(Number(cur.lockVersion) || 0));
    if (expectedLockVersion !== null && expectedLockVersion !== '') {
      const expVer = Math.max(0, Math.floor(Number(expectedLockVersion) || 0));
      if (curLockVersion !== expVer) {
        throw Object.assign(new Error('Yêu cầu VAT đã được cập nhật bởi người khác. Vui lòng tải lại.'), {
          status: 409,
          code: 'VAT_STALE_VERSION',
          extra: { currentStatus: String(cur.status || '').toLowerCase(), currentLockVersion: curLockVersion }
        });
      }
    }
    const orderCode = cleanOpsDocId(cur.orderCode || orderCodeFallback || '', 40).toUpperCase();
    let orderData = null;
    if (orderCode) {
      const orderDocName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
      const orderMap = await tx.batchGet([orderDocName]);
      const orderSnap = orderMap.get(orderDocName);
      if (orderSnap?.exists && orderSnap.data) {
        orderData = { ...orderSnap.data, orderCode };
      }
    }

    const scopeObj = {
      ...cur,
      salesEmail: cur.salesEmail || orderData?.salesEmail || '',
      branchCode: cur.branchCode || orderData?.branchCode || '',
      branch: cur.branch || orderData?.branch || ''
    };
    const staffBranchByEmail = isBranchScopedManager(actor)
      && !formatCanonicalBranchCode(scopeObj.branchCode || scopeObj.branch || '')
      ? await loadStaffBranchByEmail(env, saToken, fetcher)
      : null;
    if (!canActorViewOrderOrRequest(actor, scopeObj, { staffBranchByEmail })) {
      throw Object.assign(new Error('ORDER_FORBIDDEN'), { status: 403, code: 'ORDER_FORBIDDEN' });
    }

    const curStatus = String(cur.status || '').trim().toLowerCase();
    if (!canActorVerifyOrIssueInvoice(actor, config)) {
      const lockErr = getVatSalesEditLockError(cur, expectedLockVersion);
      if (lockErr) {
        throw Object.assign(new Error(lockErr.message), {
          status: lockErr.status || 409,
          code: curStatus === INVOICE_STATUSES.ISSUED ? 'INVOICE_ALREADY_ISSUED' : lockErr.code,
          reason: lockErr.reason || lockErr.code,
          extra: {
            currentStatus: curStatus,
            currentLockVersion: Math.max(0, Math.floor(Number(cur.lockVersion) || 0))
          }
        });
      }
    }
    if (curStatus === INVOICE_STATUSES.ISSUED) {
      throw Object.assign(
        new Error('Hóa đơn VAT đã được Kế toán phát hành, không thể rút yêu cầu.'),
        { status: 409, code: 'INVOICE_ALREADY_ISSUED' }
      );
    }
    if (curStatus === 'withdrawn') {
      throw Object.assign(
        new Error('Yêu cầu hóa đơn VAT này đã được rút lại trước đó.'),
        { status: 409, code: 'INVOICE_ALREADY_WITHDRAWN' }
      );
    }

    const dataEnv = cur.dataEnv === 'live' ? 'live' : (config.activeDataEnv === 'live' ? 'live' : 'pilot');
    const prevHistory = Array.isArray(cur.history) ? cur.history.slice(-29) : [];
    const historyEntry = {
      action: 'withdrawn',
      previousStatus: curStatus || INVOICE_STATUSES.REQUESTED,
      reason: withdrawReason,
      byEmail: actor.email,
      byName: actor.name || actor.email,
      at: nowIso,
      snapshot: {
        taxCode: cur.taxCode || '',
        companyName: cur.companyName || '',
        requestedInvoiceAmount: Math.max(0, Math.round(Number(cur.requestedInvoiceAmount ?? cur.totalAmount ?? cur.totalReceivable) || 0)),
        invoiceContent: cur.invoiceContent || '',
        note: cur.note || ''
      }
    };

    const nextReq = {
      ...cur,
      requestId,
      status: 'withdrawn',
      vatStatus: 'withdrawn',
      lockVersion: Math.max(0, Math.floor(Number(cur.lockVersion) || 0)) + 1,
      canEditBySales: true,
      withdrawnAt: nowIso,
      withdrawnBy: actor.email,
      withdrawnByName: actor.name || actor.email,
      withdrawReason,
      history: [...prevHistory, historyEntry],
      updatedBy: actor.email,
      updatedByName: actor.name || actor.email,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.INVOICE_REQUESTS, requestId, nextReq);

    let syncedOrder = null;
    if (orderCode && orderData) {
      const nextOrder = {
        ...orderData,
        orderCode,
        needsInvoice: false,
        invoiceRequestId: requestId,
        invoiceStatus: 'withdrawn',
        vatStatus: 'withdrawn',
        updatedBy: actor.email,
        updatedAt: nowIso
      };
      syncedOrder = await syncOrderAndIndexInTx(tx, env, nextOrder, { isNew: false });
    }

    safeNotifyVatEventInTx(tx, {
      dataEnv,
      eventId: `${requestId}_withdrawn_${nowIso.slice(0, 16)}`,
      recipientKey: 'accountant_tax',
      eventType: 'vat_withdrawn',
      targetRole: 'accountant_tax',
      orderCode,
      requestId,
      title: `Rút yêu cầu hóa đơn VAT · ${orderCode}`,
      message: `${actor.name || actor.email} đã rút yêu cầu VAT đơn ${orderCode}${withdrawReason ? `: ${withdrawReason}` : '.'}`,
      branchCode: nextReq.branchCode || orderData?.branchCode || '',
      actor,
      nowIso
    });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'invoice_withdrawn',
      entityType: 'invoice_request',
      entityId: requestId,
      dataEnv,
      detail: {
        orderCode,
        previousStatus: curStatus,
        reason: withdrawReason
      }
    });

    return { request: nextReq, order: syncedOrder };
  }, { fetcher });

  const payload = sanitizeResponseForActor({
    ok: true,
    request: txResult.request,
    order: txResult.order
  }, actor);
  return jsonResponse(payload, 200, corsHeaders);
}

async function handleAddComment(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  const readBlock = assertVatReadAllowed(actor, corsHeaders);
  if (readBlock) return readBlock;

  const orderCodeFallback = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  const requestId = cleanOpsDocId(body?.requestId || body?.reqId || (orderCodeFallback ? buildVatDocId(orderCodeFallback) : ''), 96);
  const text = sanitizeOpsText(body?.text ?? body?.comment ?? body?.commentText ?? '', 600);
  if (!requestId) {
    return jsonResponse({ ok: false, error: 'INVOICE_REQUEST_ID_REQUIRED' }, 400, corsHeaders);
  }
  if (!text) {
    return jsonResponse({ ok: false, error: 'COMMENT_TEXT_REQUIRED', message: 'Vui long nhap noi dung trao doi VAT.' }, 400, corsHeaders);
  }

  const nowIso = new Date().toISOString();
  const updated = await runFirestoreTransaction(env, saToken, async (tx) => {
    const reqDocName = fsDocName(env, OPS_COLLECTIONS.INVOICE_REQUESTS, requestId);
    const snapMap = await tx.batchGet([reqDocName]);
    const reqSnap = snapMap.get(reqDocName);
    if (!reqSnap?.exists || !reqSnap.data) {
      throw Object.assign(new Error('INVOICE_REQUEST_NOT_FOUND'), { status: 404, code: 'INVOICE_REQUEST_NOT_FOUND' });
    }
    const cur = reqSnap.data;
    const expectedLockVersion = body?.expectedLockVersion !== undefined
      ? body.expectedLockVersion
      : (body?.lockVersion !== undefined ? body.lockVersion : null);
    const curLockVersion = Math.max(0, Math.floor(Number(cur.lockVersion) || 0));
    if (expectedLockVersion !== null && expectedLockVersion !== '') {
      const expVer = Math.max(0, Math.floor(Number(expectedLockVersion) || 0));
      if (curLockVersion !== expVer) {
        throw Object.assign(new Error('Yêu cầu VAT đã được cập nhật bởi người khác. Vui lòng tải lại.'), {
          status: 409,
          code: 'VAT_STALE_VERSION',
          extra: { currentStatus: String(cur.status || '').toLowerCase(), currentLockVersion: curLockVersion }
        });
      }
    }
    if (!canActorViewOrderOrRequest(actor, cur)) {
      throw Object.assign(new Error('ORDER_FORBIDDEN'), { status: 403, code: 'ORDER_FORBIDDEN' });
    }
    const nextComments = appendVatComment(cur.comments, text, actor, nowIso);
    const nextReq = {
      ...cur,
      requestId,
      comments: nextComments,
      updatedBy: actor.email,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.INVOICE_REQUESTS, requestId, nextReq);

    const dataEnv = cur.dataEnv === 'live' ? 'live' : (config.activeDataEnv === 'live' ? 'live' : 'pilot');
    const orderCode = cleanOpsDocId(cur.orderCode || '', 40).toUpperCase();
    const isAcct = canActorVerifyOrIssueInvoice(actor, config);
    const targetEmail = isAcct ? normalizeEmail(cur.salesEmail || cur.requestedBy || '') : '';
    safeNotifyVatEventInTx(tx, {
      dataEnv,
      eventId: `${requestId}_cmt_${nextComments.length}`,
      recipientKey: targetEmail || 'accountant_tax',
      eventType: 'vat_comment',
      targetEmail,
      targetRole: targetEmail ? '' : 'accountant_tax',
      orderCode,
      requestId,
      title: `Trao đổi hóa đơn VAT · ${orderCode}`,
      message: `${actor.name || actor.email}: ${text}`,
      branchCode: cur.branchCode || '',
      actor,
      nowIso
    });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'invoice_comment',
      entityType: 'invoice_request',
      entityId: requestId,
      dataEnv,
      detail: { orderCode, commentCount: nextComments.length }
    });

    return nextReq;
  }, { fetcher });

  const payload = sanitizeResponseForActor({
    ok: true,
    request: updated,
    comments: updated.comments
  }, actor);
  return jsonResponse(payload, 200, corsHeaders);
}

/* ==================== M05: 1-CLICK CONFIRM VAT ISSUED, DEADLINE, DIFF CHECK, REMIND SALES, INPUT/OUTPUT INVOICES & 3 TAX EXCEL EXPORTS ==================== */

function normalizeOptionalVatRateDecimal(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > 100) return NaN;
  if (n > 1) return Number((n / 100).toFixed(4));
  return Number(n.toFixed(4));
}

function normalizeOptionalMoneyInt(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return NaN;
  return Math.round(n);
}

function sanitizeExportRowCells(row) {
  if (!row || typeof row !== 'object') return row;
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    if (typeof v === 'string') {
      out[k] = sanitizeExcelCellValue(v, 400);
    } else if (Array.isArray(v)) {
      out[k] = v.map((it) => (typeof it === 'string' ? sanitizeExcelCellValue(it, 200) : it));
    } else {
      out[k] = v;
    }
  }
  return out;
}

function extractTaxFiltersFromBody(body = {}) {
  const nested = body?.filters && typeof body.filters === 'object' ? body.filters : {};
  const merged = { ...nested };
  const keys = [
    'branchCode', 'branch', 'createdBy', 'serviceType', 'hasVatRequest',
    'vatStatus', 'vatBucket', 'paymentSource', 'bookedFrom', 'bookedTo',
    'checkInFrom', 'checkInTo', 'checkOutFrom', 'checkOutTo',
    'ym', 'minAmount', 'maxAmount', 'amountMode', 'q', 'includeTestData'
  ];
  for (const k of keys) {
    if (merged[k] === undefined && body[k] !== undefined && body[k] !== '') {
      merged[k] = body[k];
    }
  }
  if (!merged.branchCode && merged.branch) merged.branchCode = merged.branch;
  return merged;
}

function resolveTaxExportPeriodLabel(body = {}, filters = {}) {
  const explicit = sanitizeOpsText(body?.periodLabel || '', 80);
  if (explicit) return explicit;
  const ym = String(filters?.ym || '').trim();
  if (/^\d{4}-\d{2}$/.test(ym)) {
    return `Tháng ${ym.slice(5, 7)}/${ym.slice(0, 4)}`;
  }
  return 'Tất cả kỳ';
}

async function handleConfirmVatIssued(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const allowPilotVatPersonaTest = Boolean(
    actor?.canPilotTestVatIssue === true
    && config?.activeDataEnv === 'pilot'
  );
  if (!allowPilotVatPersonaTest) {
    const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
    if (roBlock) return roBlock;
  }
  const subroleBlock = assertAccountingSubroleAllowed(actor, ALLOWED_VAT_ACCOUNTING_SUBROLES, corsHeaders);
  if (subroleBlock) return subroleBlock;
  if (!canActorVerifyOrIssueInvoice(actor, config)) {
    return jsonResponse(
      {
        ok: false,
        error: 'INVOICE_PERMISSION_DENIED',
        message: 'Chỉ Kế toán Thuế (BK), Kế toán Tổng hợp hoặc Founder mới có quyền xác nhận đã xuất hóa đơn VAT.'
      },
      403,
      corsHeaders
    );
  }

  let orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  const rawReqId = cleanOpsDocId(body?.requestId || body?.reqId || '', 96);
  if (!orderCode && rawReqId.startsWith('VAT-')) {
    orderCode = cleanOpsDocId(rawReqId.slice(4), 40).toUpperCase();
  }
  const requestId = rawReqId || (orderCode ? buildVatDocId(orderCode) : '');
  if (!requestId) {
    return jsonResponse(
      { ok: false, error: 'ORDER_CODE_OR_REQUEST_ID_REQUIRED', message: 'Vui lòng cung cấp mã đơn hàng hoặc mã yêu cầu VAT.' },
      400,
      corsHeaders
    );
  }

  const expectedLockVersion = body?.expectedLockVersion !== undefined
    ? body.expectedLockVersion
    : (body?.lockVersion !== undefined ? body.lockVersion : null);
  const optionalNote = body?.note !== undefined ? sanitizeOpsText(body.note, 600) : null;
  const nowIso = new Date().toISOString();

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const reqDocName = fsDocName(env, OPS_COLLECTIONS.INVOICE_REQUESTS, requestId);
    const readDocs = [reqDocName];
    if (orderCode) {
      readDocs.push(fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode));
    }
    const snapMap = await tx.batchGet(readDocs);
    const reqSnap = snapMap.get(reqDocName);
    const existingVat = reqSnap?.exists && reqSnap.data ? reqSnap.data : null;

    const resolvedOrderCode = orderCode || cleanOpsDocId(existingVat?.orderCode || '', 40).toUpperCase();
    let orderSnap = resolvedOrderCode ? snapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, resolvedOrderCode)) : null;
    if (resolvedOrderCode && !orderSnap) {
      const oMap = await tx.batchGet([fsDocName(env, OPS_COLLECTIONS.ORDERS, resolvedOrderCode)]);
      orderSnap = oMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, resolvedOrderCode)) || null;
    }
    const orderData = orderSnap?.exists && orderSnap.data ? { ...orderSnap.data, orderCode: resolvedOrderCode } : null;

    if (!existingVat && !orderData) {
      throw Object.assign(
        new Error('Không tìm thấy đơn hàng hoặc hồ sơ VAT để xác nhận đã xuất.'),
        { status: 404, code: 'ORDER_OR_INVOICE_NOT_FOUND' }
      );
    }

    const dataEnv = (existingVat?.dataEnv || orderData?.dataEnv) === 'live'
      ? 'live'
      : (config.activeDataEnv === 'live' ? 'live' : 'pilot');
    if (actor?.isPersonaPreview === true && (config?.activeDataEnv !== 'pilot' || dataEnv !== 'pilot')) {
      throw Object.assign(
        new Error('Chế độ xem thử Pilot (Persona) không được phép xác nhận xuất VAT trên hồ sơ Live.'),
        { status: 403, code: 'PILOT_PERSONA_LIVE_DOC_FORBIDDEN' }
      );
    }

    const curStatus = String(existingVat?.status || '').trim().toLowerCase();
    const curLockVersion = Math.max(0, Math.floor(Number(existingVat?.lockVersion) || 0));

    // Idempotent guard: already confirmed/issued -> allow quick inline invoiceNumber update if provided,
    // otherwise return 200 without duplicating notification or history
    if (existingVat && curStatus === INVOICE_STATUSES.ISSUED) {
      const incomingInvNo = body?.invoiceNumber !== undefined ? sanitizeOpsText(body.invoiceNumber, 80) : '';
      const incomingInvSym = body?.invoiceSymbol !== undefined ? sanitizeOpsText(body.invoiceSymbol, 40) : '';
      const incomingIssuedDate = body?.issuedDate !== undefined ? normalizeIsoDate(body.issuedDate) : '';
      const shouldPatchInvoiceNo = Boolean(
        (incomingInvNo && incomingInvNo !== String(existingVat.invoiceNumber || ''))
        || (incomingInvSym && incomingInvSym !== String(existingVat.invoiceSymbol || ''))
        || (incomingIssuedDate && incomingIssuedDate !== String(existingVat.issuedDate || ''))
      );
      const nextIssuedReq = shouldPatchInvoiceNo
        ? {
          ...existingVat,
          requestId,
          ...(incomingInvNo ? { invoiceNumber: incomingInvNo } : {}),
          ...(incomingInvSym ? { invoiceSymbol: incomingInvSym } : {}),
          ...(incomingIssuedDate ? { issuedDate: incomingIssuedDate } : {}),
          lockVersion: curLockVersion + 1,
          canEditBySales: false,
          updatedBy: actor.email,
          updatedByName: actor.name || actor.email,
          updatedAt: nowIso
        }
        : {
          ...existingVat,
          requestId,
          invoiceNumber: sanitizeOpsText(existingVat.invoiceNumber || orderData?.invoiceNumber || '', 80),
          lockVersion: curLockVersion,
          canEditBySales: false
        };
      if (shouldPatchInvoiceNo) {
        tx.set(OPS_COLLECTIONS.INVOICE_REQUESTS, requestId, nextIssuedReq);
      }
      let syncedOrder = orderData;
      if (resolvedOrderCode && orderData && (orderData.invoiceStatus !== INVOICE_STATUSES.ISSUED || shouldPatchInvoiceNo)) {
        syncedOrder = await syncOrderAndIndexInTx(tx, env, {
          ...orderData,
          orderCode: resolvedOrderCode,
          invoiceRequestId: requestId,
          invoiceStatus: INVOICE_STATUSES.ISSUED,
          vatStatus: INVOICE_STATUSES.ISSUED,
          vatConfirmedAt: existingVat.vatConfirmedAt || existingVat.issuedAt || nowIso,
          vatConfirmedBy: existingVat.vatConfirmedBy || existingVat.issuedBy || actor.email,
          vatConfirmedByName: existingVat.vatConfirmedByName || existingVat.issuedByName || actor.name || actor.email,
          ...(nextIssuedReq.invoiceNumber ? { invoiceNumber: nextIssuedReq.invoiceNumber } : {}),
          ...(nextIssuedReq.invoiceSymbol ? { invoiceSymbol: nextIssuedReq.invoiceSymbol } : {}),
          ...(nextIssuedReq.issuedDate ? { invoiceIssuedDate: nextIssuedReq.issuedDate } : {}),
          updatedAt: nowIso
        }, { isNew: false });
      }
      return {
        alreadyConfirmed: true,
        invoiceNumberUpdated: shouldPatchInvoiceNo,
        notificationSent: false,
        request: nextIssuedReq,
        order: syncedOrder
      };
    }

    const isCancelledForConfirm = Boolean(
      (orderData && isOrderStatusCancelled(orderData.status))
      || existingVat?.orderCancelled === true
      || isOrderStatusCancelled(existingVat?.orderStatus)
      || curStatus === 'cancelled_order'
    );
    if (isCancelledForConfirm) {
      throw Object.assign(
        new Error('Đơn hàng đã hủy — dừng xuất hóa đơn VAT mới.'),
        { status: 400, code: 'ORDER_CANCELLED_VAT_STOPPED' }
      );
    }
    if (orderData && (orderData.isDeleted === true || orderData.status === 'deleted')) {
      throw Object.assign(
        new Error('Không thể xác nhận xuất VAT cho đơn hàng đã xóa.'),
        { status: 409, code: 'ORDER_NOT_ELIGIBLE_FOR_INVOICE' }
      );
    }

    if (existingVat && expectedLockVersion !== null && expectedLockVersion !== '') {
      const expVer = Math.max(0, Math.floor(Number(expectedLockVersion) || 0));
      if (curLockVersion !== expVer) {
        throw Object.assign(new Error('Yêu cầu VAT đã được cập nhật bởi người khác. Vui lòng tải lại.'), {
          status: 409,
          code: 'VAT_STALE_VERSION',
          extra: { currentStatus: curStatus, currentLockVersion: curLockVersion }
        });
      }
    }

    const hadSalesRequest = Boolean(
      existingVat
      && existingVat.requestedBySales !== false
      && curStatus !== 'withdrawn'
      && curStatus !== 'rejected'
      && curStatus !== 'voided'
    );
    const requestedBySales = hadSalesRequest;
    const orderTotalReceivable = Math.max(0, Math.round(Number(orderData?.totalReceivable ?? existingVat?.totalReceivable) || 0));
    const effectiveInvoiceNumber = body?.invoiceNumber !== undefined
      ? sanitizeOpsText(body.invoiceNumber, 80)
      : sanitizeOpsText(existingVat?.invoiceNumber || '', 80);
    const effectiveInvoiceSymbol = body?.invoiceSymbol !== undefined
      ? sanitizeOpsText(body.invoiceSymbol, 40)
      : sanitizeOpsText(existingVat?.invoiceSymbol || '', 40);
    const effectiveIssuedDate = body?.issuedDate !== undefined
      ? normalizeIsoDate(body.issuedDate)
      : normalizeIsoDate(existingVat?.issuedDate || '');
    const prevHistory = Array.isArray(existingVat?.history) ? existingVat.history.slice(-29) : [];

    const nextReq = {
      ...(existingVat || {}),
      requestId,
      dataEnv,
      orderCode: resolvedOrderCode,
      customerId: existingVat?.customerId || orderData?.customerId || '',
      salesEmail: String(existingVat?.salesEmail || orderData?.salesEmail || '').toLowerCase(),
      salesName: sanitizeOpsText(existingVat?.salesName || orderData?.salesName || '', 80),
      branch: sanitizeOpsText(existingVat?.branch || orderData?.branch || '', 40),
      branchCode: formatCanonicalBranchCode(existingVat?.branchCode || orderData?.branchCode || existingVat?.branch || orderData?.branch || ''),
      guestRepName: sanitizeOpsText(existingVat?.guestRepName || orderData?.guestRepName || '', 120),
      companyName: sanitizeOpsText(
        existingVat?.companyName || orderData?.invoiceCompanyName || (requestedBySales ? '' : (orderData?.guestRepName || '')),
        200
      ),
      taxCode: normalizeTaxCode(existingVat?.taxCode || orderData?.invoiceTaxCode || ''),
      totalReceivable: orderTotalReceivable,
      requestedBySales,
      requestedInvoiceAmount: requestedBySales
        ? Math.max(0, Math.round(Number(existingVat?.requestedInvoiceAmount ?? existingVat?.totalAmount ?? orderTotalReceivable) || 0))
        : null,
      requestedAmount: requestedBySales
        ? Math.max(0, Math.round(Number(existingVat?.requestedAmount ?? existingVat?.requestedInvoiceAmount ?? existingVat?.totalAmount ?? orderTotalReceivable) || 0))
        : null,
      totalAmount: requestedBySales
        ? Math.max(0, Math.round(Number(existingVat?.totalAmount ?? existingVat?.requestedInvoiceAmount ?? orderTotalReceivable) || 0))
        : orderTotalReceivable,
      // 1-click confirmation: NEVER require or fabricate invoiceNumber / vatRate / amountBeforeVat
      invoiceNumber: effectiveInvoiceNumber,
      invoiceSymbol: effectiveInvoiceSymbol,
      issuedDate: effectiveIssuedDate,
      amountBeforeVat: existingVat?.amountBeforeVat ?? null,
      vatRate: existingVat?.vatRate ?? null,
      vatRateApplied: existingVat?.vatRateApplied ?? null,
      status: INVOICE_STATUSES.ISSUED,
      vatStatus: INVOICE_STATUSES.ISSUED,
      resubmittedAfterReturn: false,
      vatConfirmedMode: 'one_click',
      vatConfirmedAt: nowIso,
      vatConfirmedBy: actor.email,
      vatConfirmedByName: actor.name || actor.email,
      issuedAt: existingVat?.issuedAt || nowIso,
      issuedBy: existingVat?.issuedBy || actor.email,
      issuedByName: existingVat?.issuedByName || actor.name || actor.email,
      lockVersion: curLockVersion + 1,
      canEditBySales: false,
      note: optionalNote !== null ? optionalNote : sanitizeOpsText(existingVat?.note || '', 600),
      comments: Array.isArray(existingVat?.comments) ? existingVat.comments : [],
      history: [
        ...prevHistory,
        {
          action: 'confirm_vat_issued',
          previousStatus: curStatus || (requestedBySales ? 'requested' : 'unrequested'),
          requestedBySales,
          byEmail: actor.email,
          byName: actor.name || actor.email,
          at: nowIso
        }
      ],
      createdAt: existingVat?.createdAt || nowIso,
      updatedBy: actor.email,
      updatedByName: actor.name || actor.email,
      updatedAt: nowIso,
      ...(actor?.isPersonaPreview === true ? { pilotPersonaSimulatedBy: actor.email } : {})
    };

    tx.set(OPS_COLLECTIONS.INVOICE_REQUESTS, requestId, nextReq);

    let syncedOrder = orderData;
    if (resolvedOrderCode && orderData) {
      syncedOrder = await syncOrderAndIndexInTx(tx, env, {
        ...orderData,
        orderCode: resolvedOrderCode,
        invoiceRequestId: requestId,
        invoiceStatus: INVOICE_STATUSES.ISSUED,
        vatStatus: INVOICE_STATUSES.ISSUED,
        vatConfirmedAt: nowIso,
        vatConfirmedBy: actor.email,
        vatConfirmedByName: actor.name || actor.email,
        ...(effectiveInvoiceNumber ? { invoiceNumber: effectiveInvoiceNumber } : {}),
        ...(effectiveInvoiceSymbol ? { invoiceSymbol: effectiveInvoiceSymbol } : {}),
        ...(effectiveIssuedDate ? { invoiceIssuedDate: effectiveIssuedDate } : {}),
        updatedAt: nowIso
      }, { isNew: false });
    }

    // Deterministic single bell notification to assigned Sales (idempotent eventId — NEVER duplicates!)
    const notifyTargetEmail = normalizeEmail(nextReq.salesEmail || existingVat?.requestedBy || orderData?.salesEmail || '');
    if (notifyTargetEmail) {
      safeNotifyVatEventInTx(tx, {
        dataEnv,
        eventId: `${requestId}_vat_confirmed_issued`,
        recipientKey: notifyTargetEmail,
        eventType: 'vat_issued',
        targetEmail: notifyTargetEmail,
        orderCode: resolvedOrderCode,
        requestId,
        title: `Đã xuất hóa đơn VAT · ${resolvedOrderCode}`,
        message: `${actor.name || actor.email} đã xác nhận xuất hóa đơn VAT cho đơn ${resolvedOrderCode}.`,
        branchCode: nextReq.branchCode || orderData?.branchCode || '',
        actor,
        nowIso
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'confirm_vat_issued',
      entityType: 'invoice_request',
      entityId: requestId,
      dataEnv,
      detail: {
        orderCode: resolvedOrderCode,
        previousStatus: curStatus || '',
        requestedBySales,
        vatConfirmedAt: nowIso,
        invoiceNumber: effectiveInvoiceNumber
      }
    });

    return {
      alreadyConfirmed: false,
      notificationSent: Boolean(notifyTargetEmail),
      request: nextReq,
      order: syncedOrder
    };
  }, { fetcher });

  const payload = sanitizeResponseForActor({
    ok: true,
    alreadyConfirmed: txResult.alreadyConfirmed,
    notificationSent: txResult.notificationSent,
    request: txResult.request,
    order: txResult.order
  }, actor);
  return jsonResponse(payload, 200, corsHeaders);
}

async function handleUpdateInternalDeadline(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canActorVerifyOrIssueInvoice(actor, config)) {
    return jsonResponse(
      {
        ok: false,
        error: 'INVOICE_PERMISSION_DENIED',
        message: 'Chỉ Kế toán Thuế (BK), Kế toán Tổng hợp hoặc Founder mới có quyền cập nhật hạn xử lý nội bộ.'
      },
      403,
      corsHeaders
    );
  }
  const orderCodeFallback = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  const requestId = cleanOpsDocId(body?.requestId || body?.reqId || (orderCodeFallback ? buildVatDocId(orderCodeFallback) : ''), 96);
  if (!requestId) {
    return jsonResponse({ ok: false, error: 'INVOICE_REQUEST_ID_REQUIRED' }, 400, corsHeaders);
  }

  const rawDeadline = String(body?.internalDeadline ?? body?.dueDate ?? '').trim();
  const cleanDeadline = rawDeadline ? normalizeIsoDate(rawDeadline) : '';
  if (rawDeadline && !cleanDeadline) {
    return jsonResponse(
      { ok: false, error: 'INVALID_INTERNAL_DEADLINE', message: 'Hạn xử lý nội bộ phải theo định dạng YYYY-MM-DD.' },
      400,
      corsHeaders
    );
  }

  const expectedLockVersion = body?.expectedLockVersion !== undefined
    ? body.expectedLockVersion
    : (body?.lockVersion !== undefined ? body.lockVersion : null);
  const nowIso = new Date().toISOString();

  const updated = await runFirestoreTransaction(env, saToken, async (tx) => {
    const reqDocName = fsDocName(env, OPS_COLLECTIONS.INVOICE_REQUESTS, requestId);
    const snapMap = await tx.batchGet([reqDocName]);
    const reqSnap = snapMap.get(reqDocName);
    if (!reqSnap?.exists || !reqSnap.data) {
      throw Object.assign(new Error('INVOICE_REQUEST_NOT_FOUND'), { status: 404, code: 'INVOICE_REQUEST_NOT_FOUND' });
    }
    const cur = reqSnap.data;
    const curLockVersion = Math.max(0, Math.floor(Number(cur.lockVersion) || 0));
    if (expectedLockVersion !== null && expectedLockVersion !== '') {
      const expVer = Math.max(0, Math.floor(Number(expectedLockVersion) || 0));
      if (curLockVersion !== expVer) {
        throw Object.assign(new Error('Yêu cầu VAT đã thay đổi phiên bản. Vui lòng tải lại.'), {
          status: 409,
          code: 'VAT_STALE_VERSION',
          extra: { currentStatus: String(cur.status || '').toLowerCase(), currentLockVersion: curLockVersion }
        });
      }
    }
    const dataEnv = cur.dataEnv === 'live' ? 'live' : (config.activeDataEnv === 'live' ? 'live' : 'pilot');
    const orderCode = cleanOpsDocId(cur.orderCode || orderCodeFallback || '', 40).toUpperCase();
    let orderData = null;
    if (orderCode) {
      const oDocName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
      const oMap = await tx.batchGet([oDocName]);
      if (oMap.get(oDocName)?.exists) orderData = oMap.get(oDocName).data;
    }

    const prevHistory = Array.isArray(cur.history) ? cur.history.slice(-29) : [];
    const nextReq = {
      ...cur,
      requestId,
      internalDeadline: cleanDeadline,
      dueDate: cleanDeadline,
      internalDeadlineUpdatedBy: actor.email,
      internalDeadlineUpdatedAt: nowIso,
      lockVersion: curLockVersion + 1,
      history: [
        ...prevHistory,
        {
          action: 'update_internal_deadline',
          internalDeadline: cleanDeadline,
          byEmail: actor.email,
          byName: actor.name || actor.email,
          at: nowIso
        }
      ],
      updatedBy: actor.email,
      updatedByName: actor.name || actor.email,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.INVOICE_REQUESTS, requestId, nextReq);

    appendOpsAuditInTx(tx, {
      actor,
      action: 'invoice_update_internal_deadline',
      entityType: 'invoice_request',
      entityId: requestId,
      dataEnv,
      detail: { orderCode, internalDeadline: cleanDeadline }
    });

    return {
      request: nextReq,
      effectiveDeadline: resolveEffectiveInternalDeadline(nextReq, orderData)
    };
  }, { fetcher });

  const payload = sanitizeResponseForActor({
    ok: true,
    request: updated.request,
    effectiveDeadline: updated.effectiveDeadline
  }, actor);
  return jsonResponse(payload, 200, corsHeaders);
}

async function handleCheckDiffReason(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canActorVerifyOrIssueInvoice(actor, config)) {
    return jsonResponse(
      {
        ok: false,
        error: 'INVOICE_PERMISSION_DENIED',
        message: 'Chỉ Kế toán Thuế (BK), Kế toán Tổng hợp hoặc Founder mới có quyền đánh dấu kiểm tra lý do chênh lệch.'
      },
      403,
      corsHeaders
    );
  }
  const orderCodeFallback = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  const requestId = cleanOpsDocId(body?.requestId || body?.reqId || (orderCodeFallback ? buildVatDocId(orderCodeFallback) : ''), 96);
  if (!requestId) {
    return jsonResponse({ ok: false, error: 'INVOICE_REQUEST_ID_REQUIRED' }, 400, corsHeaders);
  }

  const checked = body?.checked !== false;
  const note = sanitizeOpsText(body?.note ?? body?.comment ?? '', 600);
  const expectedLockVersion = body?.expectedLockVersion !== undefined
    ? body.expectedLockVersion
    : (body?.lockVersion !== undefined ? body.lockVersion : null);
  const nowIso = new Date().toISOString();

  const updated = await runFirestoreTransaction(env, saToken, async (tx) => {
    const reqDocName = fsDocName(env, OPS_COLLECTIONS.INVOICE_REQUESTS, requestId);
    const snapMap = await tx.batchGet([reqDocName]);
    const reqSnap = snapMap.get(reqDocName);
    if (!reqSnap?.exists || !reqSnap.data) {
      throw Object.assign(new Error('INVOICE_REQUEST_NOT_FOUND'), { status: 404, code: 'INVOICE_REQUEST_NOT_FOUND' });
    }
    const cur = reqSnap.data;
    const curLockVersion = Math.max(0, Math.floor(Number(cur.lockVersion) || 0));
    if (expectedLockVersion !== null && expectedLockVersion !== '') {
      const expVer = Math.max(0, Math.floor(Number(expectedLockVersion) || 0));
      if (curLockVersion !== expVer) {
        throw Object.assign(new Error('Yêu cầu VAT đã thay đổi phiên bản. Vui lòng tải lại.'), {
          status: 409,
          code: 'VAT_STALE_VERSION',
          extra: { currentStatus: String(cur.status || '').toLowerCase(), currentLockVersion: curLockVersion }
        });
      }
    }

    const dataEnv = cur.dataEnv === 'live' ? 'live' : (config.activeDataEnv === 'live' ? 'live' : 'pilot');
    const orderCode = cleanOpsDocId(cur.orderCode || orderCodeFallback || '', 40).toUpperCase();
    const commentLine = note
      ? `[Kiểm tra chênh lệch] ${note}`
      : (checked
        ? '[Kiểm tra chênh lệch] Kế toán thuế đã kiểm tra lý do chênh lệch số tiền hóa đơn.'
        : '[Kiểm tra chênh lệch] Đã mở lại trạng thái cần kiểm tra lý do chênh lệch.');
    const nextComments = appendVatComment(cur.comments, commentLine, actor, nowIso);
    const prevHistory = Array.isArray(cur.history) ? cur.history.slice(-29) : [];

    const nextReq = {
      ...cur,
      requestId,
      diffReasonChecked: checked,
      diffReasonCheckedAt: checked ? nowIso : '',
      diffReasonCheckedBy: checked ? actor.email : '',
      diffReasonCheckedByName: checked ? (actor.name || actor.email) : '',
      diffReasonNote: note || cur.diffReasonNote || '',
      comments: nextComments,
      lockVersion: curLockVersion + 1,
      history: [
        ...prevHistory,
        {
          action: 'check_diff_reason',
          checked,
          note,
          byEmail: actor.email,
          byName: actor.name || actor.email,
          at: nowIso
        }
      ],
      updatedBy: actor.email,
      updatedByName: actor.name || actor.email,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.INVOICE_REQUESTS, requestId, nextReq);

    const notifyTargetEmail = normalizeEmail(cur.salesEmail || cur.requestedBy || '');
    if (notifyTargetEmail && note) {
      safeNotifyVatEventInTx(tx, {
        dataEnv,
        eventId: `${requestId}_diff_check_${curLockVersion + 1}`,
        recipientKey: notifyTargetEmail,
        eventType: 'vat_diff_check',
        targetEmail: notifyTargetEmail,
        orderCode,
        requestId,
        title: `Trao đổi chênh lệch VAT · ${orderCode}`,
        message: `${actor.name || actor.email}: ${note}`,
        branchCode: cur.branchCode || '',
        actor,
        nowIso
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'invoice_check_diff_reason',
      entityType: 'invoice_request',
      entityId: requestId,
      dataEnv,
      detail: { orderCode, checked, note }
    });

    return nextReq;
  }, { fetcher });

  const payload = sanitizeResponseForActor({
    ok: true,
    request: updated,
    comments: updated.comments
  }, actor);
  return jsonResponse(payload, 200, corsHeaders);
}

async function handleRemindSales(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canActorVerifyOrIssueInvoice(actor, config)) {
    return jsonResponse(
      {
        ok: false,
        error: 'INVOICE_PERMISSION_DENIED',
        message: 'Chỉ Kế toán Thuế (BK), Kế toán Tổng hợp hoặc Founder mới có quyền nhắc Sales qua chuông web.'
      },
      403,
      corsHeaders
    );
  }
  let orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  const rawReqId = cleanOpsDocId(body?.requestId || body?.reqId || '', 96);
  if (!orderCode && rawReqId.startsWith('VAT-')) {
    orderCode = cleanOpsDocId(rawReqId.slice(4), 40).toUpperCase();
  }
  const requestId = rawReqId || (orderCode ? buildVatDocId(orderCode) : '');
  if (!requestId) {
    return jsonResponse({ ok: false, error: 'ORDER_CODE_OR_REQUEST_ID_REQUIRED' }, 400, corsHeaders);
  }
  const customMsg = sanitizeOpsText(body?.message ?? body?.note ?? '', 500);
  const nowIso = new Date().toISOString();

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const readDocs = [fsDocName(env, OPS_COLLECTIONS.INVOICE_REQUESTS, requestId)];
    if (orderCode) readDocs.push(fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode));
    const snapMap = await tx.batchGet(readDocs);
    const reqSnap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.INVOICE_REQUESTS, requestId));
    const existingVat = reqSnap?.exists && reqSnap.data ? reqSnap.data : null;
    const resolvedOrderCode = orderCode || cleanOpsDocId(existingVat?.orderCode || '', 40).toUpperCase();
    let orderSnap = resolvedOrderCode ? snapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, resolvedOrderCode)) : null;
    if (resolvedOrderCode && !orderSnap) {
      const oMap = await tx.batchGet([fsDocName(env, OPS_COLLECTIONS.ORDERS, resolvedOrderCode)]);
      orderSnap = oMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, resolvedOrderCode)) || null;
    }
    const orderData = orderSnap?.exists && orderSnap.data ? orderSnap.data : null;

    if (!existingVat && !orderData) {
      throw Object.assign(new Error('ORDER_OR_INVOICE_NOT_FOUND'), { status: 404, code: 'ORDER_OR_INVOICE_NOT_FOUND' });
    }
    const targetEmail = normalizeEmail(existingVat?.salesEmail || existingVat?.requestedBy || orderData?.salesEmail || '');
    if (!targetEmail) {
      throw Object.assign(
        new Error('Không xác định được email Sales phụ trách đơn hàng để gửi thông báo chuông.'),
        { status: 400, code: 'SALES_RECIPIENT_NOT_FOUND' }
      );
    }

    const dataEnv = (existingVat?.dataEnv || orderData?.dataEnv) === 'live'
      ? 'live'
      : (config.activeDataEnv === 'live' ? 'live' : 'pilot');
    const remindText = customMsg
      || `${actor.name || actor.email} nhắc kiểm tra và bổ sung thông tin xuất hóa đơn VAT cho đơn ${resolvedOrderCode}.`;
    const nextRemindCount = (Number(existingVat?.remindCount) || 0) + 1;

    // Web bell notification ONLY — ZERO outbound email writes!
    safeNotifyVatEventInTx(tx, {
      dataEnv,
      eventId: `${requestId}_remind_${nextRemindCount}_${nowIso.slice(0, 16)}`,
      recipientKey: targetEmail,
      eventType: 'vat_remind_sales',
      targetEmail,
      orderCode: resolvedOrderCode,
      requestId,
      title: `Nhắc bổ sung thông tin VAT · ${resolvedOrderCode}`,
      message: remindText,
      branchCode: existingVat?.branchCode || orderData?.branchCode || '',
      actor,
      nowIso
    });

    let nextReq = null;
    if (existingVat) {
      const prevHistory = Array.isArray(existingVat.history) ? existingVat.history.slice(-29) : [];
      nextReq = {
        ...existingVat,
        requestId,
        lastRemindedAt: nowIso,
        lastRemindedBy: actor.email,
        lastRemindedByName: actor.name || actor.email,
        remindCount: nextRemindCount,
        comments: appendVatComment(existingVat.comments, `[Nhắc Sales] ${remindText}`, actor, nowIso),
        history: [
          ...prevHistory,
          {
            action: 'remind_sales',
            targetEmail,
            message: remindText,
            byEmail: actor.email,
            byName: actor.name || actor.email,
            at: nowIso
          }
        ],
        updatedBy: actor.email,
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.INVOICE_REQUESTS, requestId, nextReq);
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'invoice_remind_sales',
      entityType: 'invoice_request',
      entityId: requestId,
      dataEnv,
      detail: { orderCode: resolvedOrderCode, targetEmail, channel: 'web_bell_only' }
    });

    return { targetEmail, orderCode: resolvedOrderCode, request: nextReq };
  }, { fetcher });

  const payload = sanitizeResponseForActor({
    ok: true,
    channel: 'web_bell_only',
    emailSent: false,
    notifiedEmail: txResult.targetEmail,
    orderCode: txResult.orderCode,
    requestId,
    request: txResult.request
  }, actor);
  return jsonResponse(payload, 200, corsHeaders);
}

/* ---------- CRUD: TAX INPUT INVOICES (ops_tax_input_invoices) ---------- */

async function handleListTaxInputInvoices(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const permBlock = assertTaxManageReadAllowed(actor, config, corsHeaders);
  if (permBlock) return permBlock;

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const orderCodeFilter = body?.orderCode ? cleanOpsDocId(body.orderCode, 40).toUpperCase() : '';
  const branchFilter = body?.branchCode || body?.branch ? formatCanonicalBranchCode(body.branchCode || body.branch) : '';
  const docStatusFilter = body?.docStatus && String(body.docStatus).toUpperCase() !== 'ALL'
    ? String(body.docStatus).trim().toLowerCase()
    : '';
  const ymFilter = /^\d{4}-\d{2}$/.test(String(body?.ym || '').trim()) ? String(body.ym).trim() : '';
  const qFold = foldVi(body?.q || '');
  const limit = Math.min(500, Math.max(1, Math.floor(Number(body?.limit) || 300)));

  const rows = await listCollectionBounded(env, saToken, TAX_INPUT_INVOICE_COLLECTION, fetcher, 2, 500);
  const items = [];
  let receivedCount = 0;
  let missingCount = 0;
  let totalBeforeVat = 0;
  let totalVatAmount = 0;
  let totalAmount = 0;

  for (const row of rows) {
    const d = row?.data || {};
    if (d.isDeleted === true || String(d.status || '').toLowerCase() === 'deleted') continue;
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;

    const orderCode = cleanOpsDocId(d.orderCode || '', 40).toUpperCase();
    const branchCode = formatCanonicalBranchCode(d.branchCode || d.branch || '');
    const rawDocSt = String(d.docStatus || '').trim().toLowerCase();
    const docStatus = (rawDocSt === TAX_INPUT_INVOICE_DOC_STATUSES.RECEIVED || (!rawDocSt && Boolean(String(d.invoiceNumber || '').trim())))
      ? TAX_INPUT_INVOICE_DOC_STATUSES.RECEIVED
      : TAX_INPUT_INVOICE_DOC_STATUSES.MISSING;
    const invoiceDate = normalizeIsoDate(d.invoiceDate || '');

    if (orderCodeFilter && orderCode !== orderCodeFilter) continue;
    if (branchFilter && branchCode !== branchFilter) continue;
    if (docStatusFilter && docStatus !== docStatusFilter) continue;
    if (ymFilter && invoiceDate && !invoiceDate.startsWith(ymFilter)) continue;
    if (ymFilter && !invoiceDate && d.createdAt && !String(d.createdAt).startsWith(ymFilter)) continue;

    const amountBeforeVat = d.amountBeforeVat !== null && d.amountBeforeVat !== undefined && d.amountBeforeVat !== ''
      ? Math.max(0, Math.round(Number(d.amountBeforeVat) || 0))
      : null;
    const vatRate = normalizeOptionalVatRateDecimal(d.vatRate);
    const validVatRate = Number.isFinite(vatRate) ? vatRate : null;
    const vatAmount = (amountBeforeVat !== null && validVatRate !== null)
      ? Math.round(amountBeforeVat * validVatRate)
      : null;
    const rowTotal = (amountBeforeVat !== null && vatAmount !== null)
      ? (amountBeforeVat + vatAmount)
      : null;

    const item = {
      inputInvoiceId: d.inputInvoiceId || row.id,
      dataEnv: recEnv,
      orderCode,
      branchCode,
      branchName: sanitizeOpsText(d.branchName || branchCode || '', 60),
      supplierName: sanitizeOpsText(d.supplierName || '', 200),
      supplierTaxCode: normalizeTaxCode(d.supplierTaxCode || ''),
      invoiceNumber: sanitizeOpsText(d.invoiceNumber || '', 64),
      invoiceSymbol: sanitizeOpsText(d.invoiceSymbol || '', 40),
      invoiceDate,
      description: sanitizeOpsText(d.description || '', 240),
      amountBeforeVat,
      vatRate: validVatRate,
      vatAmount,
      totalAmount: rowTotal,
      docStatus,
      docStatusLabel: TAX_INPUT_INVOICE_DOC_STATUS_LABELS[docStatus],
      note: sanitizeOpsText(d.note || '', 400),
      createdBy: d.createdBy || '',
      createdAt: d.createdAt || '',
      updatedBy: d.updatedBy || '',
      updatedAt: d.updatedAt || ''
    };

    if (qFold) {
      const hay = foldVi([
        item.inputInvoiceId,
        item.orderCode,
        item.supplierName,
        item.supplierTaxCode,
        item.invoiceNumber,
        item.description,
        item.note
      ].join(' '));
      if (!hay.includes(qFold)) continue;
    }

    if (docStatus === TAX_INPUT_INVOICE_DOC_STATUSES.RECEIVED) receivedCount += 1;
    else missingCount += 1;
    if (amountBeforeVat !== null) totalBeforeVat += amountBeforeVat;
    if (vatAmount !== null) totalVatAmount += vatAmount;
    if (rowTotal !== null) totalAmount += rowTotal;

    items.push(item);
  }

  items.sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));

  const payload = deepStripRestrictedFieldsForTaxAccountant({
    ok: true,
    dataEnv: targetEnv,
    items: items.slice(0, limit),
    total: items.length,
    summary: {
      totalCount: items.length,
      receivedCount,
      missingCount,
      totalBeforeVat,
      totalVatAmount,
      totalAmount
    }
  }, null);
  return jsonResponse(payload, 200, corsHeaders);
}

async function handleUpsertTaxInputInvoice(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canActorVerifyOrIssueInvoice(actor, config)) {
    return jsonResponse(
      {
        ok: false,
        error: 'TAX_PERMISSION_DENIED',
        message: 'Chỉ Kế toán Thuế (BK), Kế toán Tổng hợp hoặc Founder mới có quyền lưu hóa đơn đầu vào.'
      },
      403,
      corsHeaders
    );
  }

  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  const supplierName = sanitizeOpsText(body?.supplierName ?? body?.vendorName ?? '', 200);
  if (!supplierName && !orderCode) {
    return jsonResponse(
      { ok: false, error: 'INPUT_INVOICE_SUPPLIER_OR_ORDER_REQUIRED', message: 'Vui lòng nhập Tên nhà cung cấp hoặc Mã đơn hàng.' },
      400,
      corsHeaders
    );
  }

  const amountBeforeVat = normalizeOptionalMoneyInt(body?.amountBeforeVat ?? body?.preTaxAmount);
  if (Number.isNaN(amountBeforeVat)) {
    return jsonResponse(
      { ok: false, error: 'INVALID_AMOUNT_BEFORE_VAT', message: 'Tiền trước thuế đầu vào không hợp lệ.' },
      400,
      corsHeaders
    );
  }
  const vatRate = normalizeOptionalVatRateDecimal(body?.vatRate);
  if (Number.isNaN(vatRate)) {
    return jsonResponse(
      { ok: false, error: 'INVALID_VAT_RATE', message: 'Thuế suất VAT đầu vào phải từ 0% đến 100%.' },
      400,
      corsHeaders
    );
  }

  const rawInvoiceDate = String(body?.invoiceDate || '').trim();
  const invoiceDate = rawInvoiceDate ? normalizeIsoDate(rawInvoiceDate) : '';
  if (rawInvoiceDate && !invoiceDate) {
    return jsonResponse(
      { ok: false, error: 'INVALID_INVOICE_DATE', message: 'Ngày hóa đơn đầu vào phải theo định dạng YYYY-MM-DD.' },
      400,
      corsHeaders
    );
  }

  const supplierTaxCode = normalizeTaxCode(body?.supplierTaxCode ?? body?.taxCode ?? '');
  const invoiceNumber = sanitizeOpsText(body?.invoiceNumber || '', 64);
  const invoiceSymbol = sanitizeOpsText(body?.invoiceSymbol || '', 40);
  const description = sanitizeOpsText(body?.description ?? body?.content ?? '', 240);
  const note = sanitizeOpsText(body?.note || '', 400);
  const rawDocStatus = String(body?.docStatus || '').trim().toLowerCase();
  const docStatus = (
    rawDocStatus === TAX_INPUT_INVOICE_DOC_STATUSES.RECEIVED
    || rawDocStatus === TAX_INPUT_INVOICE_DOC_STATUSES.MISSING
  )
    ? rawDocStatus
    : (invoiceNumber ? TAX_INPUT_INVOICE_DOC_STATUSES.RECEIVED : TAX_INPUT_INVOICE_DOC_STATUSES.MISSING);

  const vatAmount = (amountBeforeVat !== null && vatRate !== null) ? Math.round(amountBeforeVat * vatRate) : null;
  const totalAmount = (amountBeforeVat !== null && vatAmount !== null) ? (amountBeforeVat + vatAmount) : null;
  const nowIso = new Date().toISOString();
  const requestedId = cleanOpsDocId(body?.inputInvoiceId || body?.id || '', 96);
  const inputInvoiceId = requestedId || cleanOpsDocId(`TIN-${orderCode || 'GEN'}-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`, 96);
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const docName = fsDocName(env, TAX_INPUT_INVOICE_COLLECTION, inputInvoiceId);
    const readDocs = [docName];
    if (orderCode) readDocs.push(fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode));
    const snapMap = await tx.batchGet(readDocs);
    const existingSnap = snapMap.get(docName);
    const existing = existingSnap?.exists && existingSnap.data ? existingSnap.data : null;
    const orderSnap = orderCode ? snapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode)) : null;
    const orderData = orderSnap?.exists && orderSnap.data ? orderSnap.data : null;

    const dataEnv = existing?.dataEnv === 'live'
      ? 'live'
      : (orderData?.dataEnv === 'live' ? 'live' : targetEnv);
    const branchCode = formatCanonicalBranchCode(
      body?.branchCode || body?.branch || existing?.branchCode || orderData?.branchCode || orderData?.branch || ''
    );
    const branchName = sanitizeOpsText(body?.branchName || existing?.branchName || branchCode || '', 60);

    // STRICT: NEVER auto-populate amountBeforeVat from order.totalNet / order.actualPaid
    const nextDoc = {
      inputInvoiceId,
      dataEnv,
      orderCode,
      branchCode,
      branchName,
      supplierName: supplierName || sanitizeOpsText(existing?.supplierName || '', 200),
      supplierTaxCode,
      invoiceNumber,
      invoiceSymbol,
      invoiceDate,
      description,
      amountBeforeVat,
      vatRate,
      vatAmount,
      totalAmount,
      docStatus,
      docStatusLabel: TAX_INPUT_INVOICE_DOC_STATUS_LABELS[docStatus],
      note,
      createdBy: existing?.createdBy || actor.email,
      createdByName: existing?.createdByName || actor.name || actor.email,
      createdAt: existing?.createdAt || nowIso,
      updatedBy: actor.email,
      updatedByName: actor.name || actor.email,
      updatedAt: nowIso
    };
    tx.set(TAX_INPUT_INVOICE_COLLECTION, inputInvoiceId, nextDoc);

    appendOpsAuditInTx(tx, {
      actor,
      action: existing ? 'update_tax_input_invoice' : 'create_tax_input_invoice',
      entityType: 'tax_input_invoice',
      entityId: inputInvoiceId,
      dataEnv,
      detail: {
        orderCode,
        supplierName: nextDoc.supplierName,
        invoiceNumber,
        docStatus,
        amountBeforeVat,
        vatRate
      }
    });

    return { isNew: !existing, item: nextDoc };
  }, { fetcher });

  const payload = deepStripRestrictedFieldsForTaxAccountant({
    ok: true,
    isNew: txResult.isNew,
    item: txResult.item
  }, null);
  return jsonResponse(payload, txResult.isNew ? 201 : 200, corsHeaders);
}

async function handleDeleteTaxInputInvoice(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canActorVerifyOrIssueInvoice(actor, config)) {
    return jsonResponse(
      {
        ok: false,
        error: 'TAX_PERMISSION_DENIED',
        message: 'Chỉ Kế toán Thuế (BK), Kế toán Tổng hợp hoặc Founder mới có quyền xóa hóa đơn đầu vào.'
      },
      403,
      corsHeaders
    );
  }
  const inputInvoiceId = cleanOpsDocId(body?.inputInvoiceId || body?.id || '', 96);
  if (!inputInvoiceId) {
    return jsonResponse({ ok: false, error: 'INPUT_INVOICE_ID_REQUIRED' }, 400, corsHeaders);
  }

  await runFirestoreTransaction(env, saToken, async (tx) => {
    const docName = fsDocName(env, TAX_INPUT_INVOICE_COLLECTION, inputInvoiceId);
    const snapMap = await tx.batchGet([docName]);
    const snap = snapMap.get(docName);
    if (!snap?.exists || !snap.data) {
      throw Object.assign(new Error('INPUT_INVOICE_NOT_FOUND'), { status: 404, code: 'INPUT_INVOICE_NOT_FOUND' });
    }
    const existing = snap.data;
    const dataEnv = existing.dataEnv === 'live' ? 'live' : (config.activeDataEnv === 'live' ? 'live' : 'pilot');
    tx.delete(TAX_INPUT_INVOICE_COLLECTION, inputInvoiceId);

    appendOpsAuditInTx(tx, {
      actor,
      action: 'delete_tax_input_invoice',
      entityType: 'tax_input_invoice',
      entityId: inputInvoiceId,
      dataEnv,
      detail: {
        orderCode: existing.orderCode || '',
        supplierName: existing.supplierName || '',
        invoiceNumber: existing.invoiceNumber || ''
      }
    });
  }, { fetcher });

  return jsonResponse({ ok: true, deleted: true, inputInvoiceId }, 200, corsHeaders);
}

/* ---------- TAX OUTPUT INVOICES (list_tax_output_invoices / upsert_tax_output_invoice) ---------- */

async function handleListTaxOutputInvoices(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const permBlock = assertTaxManageReadAllowed(actor, config, corsHeaders);
  if (permBlock) return permBlock;

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const filters = extractTaxFiltersFromBody(body);
  const [invRows, orderRows] = await Promise.all([
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.INVOICE_REQUESTS, fetcher, 2, 500),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDERS, fetcher, 2, 500)
  ]);

  const orders = orderRows
    .map((r) => ({ ...(r?.data || {}), orderCode: cleanOpsDocId(r?.data?.orderCode || r?.id || '', 40).toUpperCase() }))
    .filter((o) => (o.dataEnv === 'live' ? 'live' : 'pilot') === targetEnv);
  const invoiceRequests = invRows
    .map((r) => ({ ...(r?.data || {}), requestId: r?.data?.requestId || r?.id || '' }))
    .filter((r) => (r.dataEnv === 'live' ? 'live' : 'pilot') === targetEnv);

  const report = buildTaxReport4TabsPayload({
    orders,
    invoiceRequests,
    inputInvoices: [],
    confirmedVouchers: [],
    filters,
    periodLabel: resolveTaxExportPeriodLabel(body, filters)
  });

  const items = report.tabs.outputInvoiceRows;
  const payload = deepStripRestrictedFieldsForTaxAccountant({
    ok: true,
    dataEnv: targetEnv,
    items,
    total: items.length,
    summary: {
      totalCount: items.length,
      retailCount: items.filter((it) => it.requestedBySales === false).length,
      withInvoiceNumberCount: items.filter((it) => Boolean(it.invoiceNumber)).length,
      totalBeforeVat: report.tabs.summaryMeta.outputBeforeVatTotal,
      totalVatAmount: report.tabs.summaryMeta.outputVatTotal,
      totalAmount: items.reduce((s, it) => s + (Number.isFinite(it.totalAmount) ? it.totalAmount : 0), 0)
    }
  }, null);
  return jsonResponse(payload, 200, corsHeaders);
}

async function handleUpsertTaxOutputInvoice(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canActorVerifyOrIssueInvoice(actor, config)) {
    return jsonResponse(
      {
        ok: false,
        error: 'TAX_PERMISSION_DENIED',
        message: 'Chỉ Kế toán Thuế (BK), Kế toán Tổng hợp hoặc Founder mới có quyền cập nhật hóa đơn đầu ra.'
      },
      403,
      corsHeaders
    );
  }

  let orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  const rawReqId = cleanOpsDocId(body?.requestId || body?.reqId || '', 96);
  if (!orderCode && rawReqId.startsWith('VAT-')) {
    orderCode = cleanOpsDocId(rawReqId.slice(4), 40).toUpperCase();
  }
  const requestId = rawReqId || (orderCode ? buildVatDocId(orderCode) : '');
  if (!requestId) {
    return jsonResponse({ ok: false, error: 'ORDER_CODE_OR_REQUEST_ID_REQUIRED' }, 400, corsHeaders);
  }

  const amountBeforeVat = normalizeOptionalMoneyInt(body?.amountBeforeVat ?? body?.preTaxAmount);
  if (Number.isNaN(amountBeforeVat)) {
    return jsonResponse({ ok: false, error: 'INVALID_AMOUNT_BEFORE_VAT' }, 400, corsHeaders);
  }
  const vatRate = normalizeOptionalVatRateDecimal(body?.vatRate);
  if (Number.isNaN(vatRate)) {
    return jsonResponse({ ok: false, error: 'INVALID_VAT_RATE' }, 400, corsHeaders);
  }
  const rawIssuedDate = String(body?.issuedDate ?? body?.invoiceDate ?? '').trim();
  const issuedDate = rawIssuedDate ? normalizeIsoDate(rawIssuedDate) : '';
  if (rawIssuedDate && !issuedDate) {
    return jsonResponse({ ok: false, error: 'INVALID_ISSUED_DATE' }, 400, corsHeaders);
  }

  const invoiceNumber = body?.invoiceNumber !== undefined ? sanitizeOpsText(body.invoiceNumber, 80) : null;
  const invoiceSymbol = body?.invoiceSymbol !== undefined ? sanitizeOpsText(body.invoiceSymbol, 40) : null;
  const nowIso = new Date().toISOString();

  const existingInvRows = invoiceNumber
    ? await listCollectionBounded(env, saToken, OPS_COLLECTIONS.INVOICE_REQUESTS, fetcher, 2, 500)
    : [];

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const reqDocName = fsDocName(env, OPS_COLLECTIONS.INVOICE_REQUESTS, requestId);
    const readDocs = [reqDocName];
    if (orderCode) readDocs.push(fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode));
    const snapMap = await tx.batchGet(readDocs);
    const reqSnap = snapMap.get(reqDocName);
    const cur = reqSnap?.exists && reqSnap.data ? reqSnap.data : null;

    const resolvedOrderCode = orderCode || cleanOpsDocId(cur?.orderCode || '', 40).toUpperCase();
    let orderSnap = resolvedOrderCode ? snapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, resolvedOrderCode)) : null;
    if (resolvedOrderCode && !orderSnap) {
      const oMap = await tx.batchGet([fsDocName(env, OPS_COLLECTIONS.ORDERS, resolvedOrderCode)]);
      orderSnap = oMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, resolvedOrderCode)) || null;
    }
    const orderData = orderSnap?.exists && orderSnap.data ? { ...orderSnap.data, orderCode: resolvedOrderCode } : null;
    if (!cur && !orderData) {
      throw Object.assign(new Error('ORDER_OR_INVOICE_NOT_FOUND'), { status: 404, code: 'ORDER_OR_INVOICE_NOT_FOUND' });
    }

    const dataEnv = (cur?.dataEnv || orderData?.dataEnv) === 'live'
      ? 'live'
      : (config.activeDataEnv === 'live' ? 'live' : 'pilot');
    const effInvoiceNumber = invoiceNumber !== null ? invoiceNumber : sanitizeOpsText(cur?.invoiceNumber || '', 80);
    const effInvoiceSymbol = invoiceSymbol !== null ? invoiceSymbol : sanitizeOpsText(cur?.invoiceSymbol || '', 40);

    if (effInvoiceNumber && existingInvRows.length > 0) {
      const envInvoices = existingInvRows
        .map((r) => ({ ...(r?.data || {}), id: r?.data?.requestId || r?.id || '' }))
        .filter((inv) => (inv.dataEnv === 'live' ? 'live' : 'pilot') === dataEnv);
      const dupCheck = validateInvoiceIssueControls({
        existingInvoices: envInvoices,
        orderTotalReceivable: 0,
        incomingInvoice: { id: requestId, invoiceNumber: effInvoiceNumber, invoiceSymbol: effInvoiceSymbol, totalAmount: 0 }
      });
      if (!dupCheck.ok) {
        throw Object.assign(new Error(dupCheck.message), { status: 409, code: dupCheck.errorCode });
      }
    }

    const nextBeforeVat = body?.amountBeforeVat !== undefined || body?.preTaxAmount !== undefined
      ? amountBeforeVat
      : (cur?.amountBeforeVat ?? null);
    const nextVatRate = body?.vatRate !== undefined ? vatRate : (cur?.vatRate ?? null);
    const nextVatAmount = (nextBeforeVat !== null && nextVatRate !== null)
      ? Math.round(nextBeforeVat * nextVatRate)
      : null;
    const explicitTotal = normalizeOptionalMoneyInt(body?.totalAmount ?? body?.confirmedAmount);
    if (Number.isNaN(explicitTotal)) {
      throw Object.assign(new Error('INVALID_TOTAL_AMOUNT'), { status: 400, code: 'INVALID_TOTAL_AMOUNT' });
    }
    const orderTotalReceivable = Math.max(0, Math.round(Number(orderData?.totalReceivable ?? cur?.totalReceivable) || 0));
    const nextTotalAmount = (nextBeforeVat !== null && nextVatAmount !== null)
      ? (nextBeforeVat + nextVatAmount)
      : (explicitTotal !== null ? explicitTotal : (cur?.totalAmount ?? orderTotalReceivable));

    if (orderTotalReceivable > 0 && nextTotalAmount !== null && nextTotalAmount > orderTotalReceivable) {
      throw Object.assign(
        new Error(`Tổng tiền hóa đơn đầu ra (${nextTotalAmount.toLocaleString('vi-VN')}đ) vượt quá tổng phải thu đơn (${orderTotalReceivable.toLocaleString('vi-VN')}đ).`),
        { status: 409, code: 'INVOICE_AMOUNT_EXCEEDS_ORDER_TOTAL' }
      );
    }

    const nextReq = {
      ...(cur || {}),
      requestId,
      dataEnv,
      orderCode: resolvedOrderCode,
      salesEmail: String(cur?.salesEmail || orderData?.salesEmail || '').toLowerCase(),
      salesName: sanitizeOpsText(cur?.salesName || orderData?.salesName || '', 80),
      branchCode: formatCanonicalBranchCode(body?.branchCode || cur?.branchCode || orderData?.branchCode || orderData?.branch || ''),
      companyName: body?.buyerName !== undefined || body?.companyName !== undefined
        ? sanitizeOpsText(body.companyName ?? body.buyerName, 200)
        : sanitizeOpsText(cur?.companyName || orderData?.guestRepName || '', 200),
      taxCode: body?.taxCode !== undefined ? normalizeTaxCode(body.taxCode) : normalizeTaxCode(cur?.taxCode || ''),
      invoiceContent: body?.description !== undefined || body?.invoiceContent !== undefined
        ? sanitizeOpsText(body.invoiceContent ?? body.description, 260)
        : sanitizeOpsText(cur?.invoiceContent || '', 260),
      invoiceNumber: effInvoiceNumber,
      invoiceSymbol: effInvoiceSymbol,
      issuedDate: rawIssuedDate ? issuedDate : normalizeIsoDate(cur?.issuedDate || ''),
      amountBeforeVat: nextBeforeVat,
      vatRate: nextVatRate,
      vatAmount: nextVatAmount,
      totalAmount: nextTotalAmount,
      totalReceivable: orderTotalReceivable,
      requestedBySales: cur ? (cur.requestedBySales !== false) : false,
      status: INVOICE_STATUSES.ISSUED,
      vatStatus: INVOICE_STATUSES.ISSUED,
      resubmittedAfterReturn: false,
      vatConfirmedAt: cur?.vatConfirmedAt || cur?.issuedAt || nowIso,
      vatConfirmedBy: cur?.vatConfirmedBy || cur?.issuedBy || actor.email,
      vatConfirmedByName: cur?.vatConfirmedByName || cur?.issuedByName || actor.name || actor.email,
      note: body?.note !== undefined ? sanitizeOpsText(body.note, 600) : sanitizeOpsText(cur?.note || '', 600),
      lockVersion: Math.max(0, Math.floor(Number(cur?.lockVersion) || 0)) + 1,
      canEditBySales: false,
      createdAt: cur?.createdAt || nowIso,
      updatedBy: actor.email,
      updatedByName: actor.name || actor.email,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.INVOICE_REQUESTS, requestId, nextReq);

    if (resolvedOrderCode && orderData) {
      await syncOrderAndIndexInTx(tx, env, {
        ...orderData,
        orderCode: resolvedOrderCode,
        invoiceRequestId: requestId,
        invoiceStatus: INVOICE_STATUSES.ISSUED,
        vatStatus: INVOICE_STATUSES.ISSUED,
        vatConfirmedAt: nextReq.vatConfirmedAt,
        vatConfirmedBy: nextReq.vatConfirmedBy,
        vatConfirmedByName: nextReq.vatConfirmedByName,
        ...(effInvoiceNumber ? { invoiceNumber: effInvoiceNumber } : {}),
        ...(effInvoiceSymbol ? { invoiceSymbol: effInvoiceSymbol } : {}),
        ...(nextReq.issuedDate ? { invoiceIssuedDate: nextReq.issuedDate } : {}),
        updatedAt: nowIso
      }, { isNew: false });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'upsert_tax_output_invoice',
      entityType: 'invoice_request',
      entityId: requestId,
      dataEnv,
      detail: {
        orderCode: resolvedOrderCode,
        invoiceNumber: effInvoiceNumber,
        amountBeforeVat: nextBeforeVat,
        vatRate: nextVatRate,
        totalAmount: nextTotalAmount
      }
    });

    return { isNew: !cur, item: nextReq };
  }, { fetcher });

  const payload = deepStripRestrictedFieldsForTaxAccountant({
    ok: true,
    isNew: txResult.isNew,
    item: txResult.item,
    request: txResult.item
  }, null);
  return jsonResponse(payload, txResult.isNew ? 201 : 200, corsHeaders);
}

/* ---------- 3 TAX EXCEL EXPORT ENDPOINTS (GATED col_BK, WORKS WHEN col_AS === false, <= 20 SUBREQUESTS) ---------- */

async function loadTaxExportCollections(env, saToken, targetEnv, { includeInputInvoices = false } = {}, fetcher) {
  const calls = [
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDERS, fetcher, 2, 500),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.INVOICE_REQUESTS, fetcher, 2, 500),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.VOUCHERS_CASH, fetcher, 2, 500),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDER_ITEMS, fetcher, 2, 500).catch(() => []),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, fetcher, 2, 500).catch(() => []),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.BANK_TRANSACTIONS, fetcher, 2, 500).catch(() => [])
  ];
  if (includeInputInvoices) {
    calls.push(listCollectionBounded(env, saToken, TAX_INPUT_INVOICE_COLLECTION, fetcher, 2, 500));
  }
  const results = await Promise.all(calls);
  const [orderRows, invRows, voucherRows, itemRows = [], allocationRows = [], bankTxRows = [], inputRows = []] = results;

  const itemsByOrderCode = indexOrderItemsByOrderCode(itemRows, targetEnv);

  const orders = orderRows
    .map((r) => {
      const code = cleanOpsDocId(r?.data?.orderCode || r?.id || '', 40).toUpperCase();
      return attachItemsToOrder({ ...(r?.data || {}), orderCode: code }, itemsByOrderCode);
    })
    .filter((o) => (o.dataEnv === 'live' ? 'live' : 'pilot') === targetEnv);
  const invoiceRequests = invRows
    .map((r) => ({ ...(r?.data || {}), requestId: r?.data?.requestId || r?.id || '' }))
    .filter((r) => (r.dataEnv === 'live' ? 'live' : 'pilot') === targetEnv);
  const confirmedVouchers = buildBankEnrichedReceiptRecords(voucherRows, allocationRows, bankTxRows, targetEnv);
  const inputInvoices = inputRows
    .map((r) => ({ ...(r?.data || {}), inputInvoiceId: r?.data?.inputInvoiceId || r?.id || '' }))
    .filter((i) => (i.dataEnv === 'live' ? 'live' : 'pilot') === targetEnv);

  return { orders, invoiceRequests, confirmedVouchers, inputInvoices };
}

async function handleExportTaxOrderStatus1Tab(env, saToken, actor, body, config, fetcher, corsHeaders, onlyVatRequested = false) {
  const permBlock = assertTaxManageReadAllowed(actor, config, corsHeaders);
  if (permBlock) return permBlock;

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const filters = extractTaxFiltersFromBody(body);
  const periodLabel = resolveTaxExportPeriodLabel(body, filters);
  const nowMs = Number.isFinite(Number(body?.nowMs)) ? Number(body.nowMs) : Date.now();
  const vnTodayIso = getVnDateParts(nowMs).isoDate;

  const { orders, invoiceRequests, confirmedVouchers } = await loadTaxExportCollections(
    env,
    saToken,
    targetEnv,
    { includeInputInvoices: false },
    fetcher
  );

  const built = buildTaxOrderStatus1TabPayload({
    orders,
    invoiceRequests,
    confirmedVouchers,
    filters,
    periodLabel,
    onlyVatRequested,
    vnTodayIso
  });

  const payload = deepStripRestrictedFieldsForTaxAccountant({
    ...built,
    dataEnv: targetEnv,
    onlyVatRequested,
    rows: (built.rows || []).map(sanitizeExportRowCells)
  }, null);
  return jsonResponse(payload, 200, corsHeaders);
}

async function handleExportTaxReport4Tabs(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const permBlock = assertTaxManageReadAllowed(actor, config, corsHeaders);
  if (permBlock) return permBlock;

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const filters = extractTaxFiltersFromBody(body);
  const periodLabel = resolveTaxExportPeriodLabel(body, filters);
  const nowMs = Number.isFinite(Number(body?.nowMs)) ? Number(body.nowMs) : Date.now();
  const vnTodayIso = getVnDateParts(nowMs).isoDate;

  const { orders, invoiceRequests, confirmedVouchers, inputInvoices } = await loadTaxExportCollections(
    env,
    saToken,
    targetEnv,
    { includeInputInvoices: true },
    fetcher
  );

  const built = buildTaxReport4TabsPayload({
    orders,
    invoiceRequests,
    inputInvoices,
    confirmedVouchers,
    filters,
    periodLabel,
    vnTodayIso
  });

  const payload = deepStripRestrictedFieldsForTaxAccountant({
    ...built,
    dataEnv: targetEnv,
    tabs: {
      orderStatusRows: (built.tabs?.orderStatusRows || []).map(sanitizeExportRowCells),
      summaryMeta: built.tabs?.summaryMeta || {},
      inputInvoiceRows: (built.tabs?.inputInvoiceRows || []).map(sanitizeExportRowCells),
      outputInvoiceRows: (built.tabs?.outputInvoiceRows || []).map(sanitizeExportRowCells)
    }
  }, null);
  return jsonResponse(payload, 200, corsHeaders);
}

/* ==================== ENTRYPOINT ==================== */

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;
  const origin = request.headers.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  const corsHeaders = buildCorsHeaders(origin);

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400, corsHeaders);
  }

  const auth = await resolveOpsActor(request, env, fetcher);
  if (!auth.ok) {
    return jsonResponse({ ok: false, error: auth.error }, auth.status, corsHeaders);
  }

  const action = String(body?.action || '').trim().toLowerCase();
  try {
    const config = await loadOpsSystemConfig(env, auth.saToken, fetcher);
    if (action === 'list' || action === 'list_invoice_requests') {
      return await handleList(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'get_order_vat_summary') {
      return await handleGetOrderVatSummary(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'get_buyer_vat_history') {
      return await handleGetBuyerVatHistory(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'get' || action === 'get_invoice' || action === 'detail') {
      return await handleGetInvoice(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'get_by_order' || action === 'get_invoice_by_order') {
      return await handleGetInvoiceByOrder(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'list_vat_queues') {
      return await handleListVatQueues(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'export_vat_excel_2tabs') {
      return await handleExportVatExcel2Tabs(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'export_tax_order_status_1tab') {
      return await handleExportTaxOrderStatus1Tab(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, false);
    }
    if (action === 'export_vat_requests_1tab') {
      return await handleExportTaxOrderStatus1Tab(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, true);
    }
    if (action === 'export_tax_report_4tabs') {
      return await handleExportTaxReport4Tabs(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'request' || action === 'request_invoice' || action === 'submit_request' || action === 'update_request') {
      return await handleRequestInvoice(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'accept_invoice' || action === 'accept_invoice_request' || action === 'accept_request' || action === 'open_processing_invoice') {
      return await handleAcceptInvoiceRequest(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'return_invoice' || action === 'return_invoice_request' || action === 'return_request') {
      return await handleReturnInvoiceRequest(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'confirm_vat_issued') {
      return await handleConfirmVatIssued(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'update_internal_deadline') {
      return await handleUpdateInternalDeadline(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'check_diff_reason') {
      return await handleCheckDiffReason(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'remind_sales') {
      return await handleRemindSales(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'list_tax_input_invoices') {
      return await handleListTaxInputInvoices(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'upsert_tax_input_invoice') {
      return await handleUpsertTaxInputInvoice(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'delete_tax_input_invoice') {
      return await handleDeleteTaxInputInvoice(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'list_tax_output_invoices') {
      return await handleListTaxOutputInvoices(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'upsert_tax_output_invoice') {
      return await handleUpsertTaxOutputInvoice(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'lookup_mst' || action === 'lookup_tax_code') {
      return await handleLookupMst(env, auth.saToken, body, config, fetcher, corsHeaders);
    }
    if (action === 'verify_or_issue' || action === 'issue') {
      const issueBody = action === 'issue' && !body?.status && !body?.nextStatus
        ? { ...body, status: INVOICE_STATUSES.ISSUED }
        : body;
      return await handleVerifyOrIssue(env, auth.saToken, auth.actor, issueBody, config, fetcher, corsHeaders);
    }
    if (action === 'withdraw_request') {
      return await handleWithdrawInvoiceRequest(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'add_comment') {
      return await handleAddComment(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'finance_hub_summary' || action === 'summary') {
      return await handleInvoiceSummary(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    return jsonResponse({ ok: false, error: 'UNKNOWN_ACTION', action }, 400, corsHeaders);
  } catch (err) {
    const status = Number(err?.status) || 500;
    const extra = err?.extra && typeof err.extra === 'object' ? err.extra : {};
    return jsonResponse(
      {
        ok: false,
        error: err?.code || err?.message || 'INTERNAL_ERROR',
        message: err?.message || 'INTERNAL_ERROR',
        ...(err?.reason ? { reason: err.reason } : {}),
        ...extra
      },
      status >= 400 && status < 600 ? status : 500,
      corsHeaders
    );
  }
}
