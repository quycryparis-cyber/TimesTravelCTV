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
  VAT_EXCEL_2TABS_SCHEMA,
  VOUCHER_TYPES,
  canEditVatRequestBySales,
  canTransitionVatStatus,
  getVatSalesEditLockError,
  normalizeAccountGroup,
  normalizeVoucherType,
  resolveAccountingSubrole,
  sanitizeExcelCellValue,
  stripRestrictedFieldsForAccountingSubrole,
  validateInvoiceIssueControls,
  validateVietnamTaxCodeStrict
} from '../_lib/opsFinanceSchema.js';
import { assertAccountingSubroleAllowed } from '../_lib/opsPolicyGuards.js';

const DEFAULT_MST_LOOKUP_URL = 'https://api.vietqr.io/v2/business/{taxCode}';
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
  unrequested: 'TK Công ty chưa yêu cầu VAT'
});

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
  return Boolean(
    normalizeTaxCode(rec.taxCode)
    && sanitizeOpsText(rec.companyName || '', 200)
    && sanitizeOpsText(rec.companyAddress || '', 320)
    && normalizeEmail(rec.buyerEmail || rec.receiverEmail || '')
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

function sanitizeResponseForActor(payload, actor) {
  if (!payload || typeof payload !== 'object') return payload;
  const subrole = resolveAccountingSubrole(actor);
  if (subrole !== ACCOUNTING_SUBROLES.TAX && subrole !== ACCOUNTING_SUBROLES.PAYMENT) {
    return payload;
  }
  const base = stripRestrictedFieldsForAccountingSubrole(payload, actor);
  if (base.request && typeof base.request === 'object') {
    base.request = stripRestrictedFieldsForAccountingSubrole(base.request, actor);
  }
  if (base.order && typeof base.order === 'object') {
    base.order = stripRestrictedFieldsForAccountingSubrole(base.order, actor);
  }
  if (Array.isArray(base.requests)) {
    base.requests = base.requests.map((r) => stripRestrictedFieldsForAccountingSubrole(r, actor));
  }
  if (Array.isArray(base.requestedQueue)) {
    base.requestedQueue = base.requestedQueue.map((r) => stripRestrictedFieldsForAccountingSubrole(r, actor));
  }
  if (Array.isArray(base.companyBankUnrequestedQueue)) {
    base.companyBankUnrequestedQueue = base.companyBankUnrequestedQueue.map((r) => stripRestrictedFieldsForAccountingSubrole(r, actor));
  }
  if (base.summary && typeof base.summary === 'object') {
    base.summary = stripRestrictedFieldsForAccountingSubrole(base.summary, actor);
  }
  return base;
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
  // Thẻ 31 M03/M07: Payment Accountant (NV007) with BX=TRUE can ONLY view/request VAT on their OWN orders
  if (subrole === ACCOUNTING_SUBROLES.PAYMENT) {
    if (!hasVatRequestPermission(actor)) return false;
    const actorEmail = normalizeEmail(actor.email || '');
    const reqBy = normalizeEmail(rec.requestedBy || rec.createdByEmail || rec.createdBy || '');
    return Boolean(isOwnOrderForActor(actor, rec) || (actorEmail && reqBy && actorEmail === reqBy));
  }
  const normalized = {
    ...rec,
    createdByEmail: rec.createdByEmail || rec.requestedBy || rec.createdBy || ''
  };
  return canActorViewScopedRecord(actor, normalized, opts);
}

function canActorVerifyOrIssueInvoice(actor, config = null) {
  if (!actor || typeof actor !== 'object') return false;
  const subrole = resolveAccountingSubrole(actor);
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  // Hard-block Sales, Payment Accountant, Manager, Operator, Product, CTV (real & Persona)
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
  // T23-M08: Explicit Pilot Persona VAT testing flag (active ONLY on pilot env)
  if (actor.canPilotTestVatIssue === true) {
    if (config && config.activeDataEnv !== 'pilot') return false;
    return subrole === ACCOUNTING_SUBROLES.TAX || subrole === ACCOUNTING_SUBROLES.GENERAL;
  }
  if (isPilotPersonaReadOnly(actor)) return false;
  if (actor.isSuperAdmin === true) return true;
  if (isCheckboxRbacSource(actor.rbacSource)) {
    return Boolean(hasVatManagePermission(actor));
  }
  if (subrole === ACCOUNTING_SUBROLES.TAX || subrole === ACCOUNTING_SUBROLES.GENERAL) return true;
  return Boolean(actor.isAccountant && actor.canIssueVat !== false);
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

  const [invRows, orderRows, voucherRows] = await Promise.all([
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.INVOICE_REQUESTS, fetcher),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDERS, fetcher),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.VOUCHERS_CASH, fetcher)
  ]);

  const needsBranchLookup = isBranchScopedManager(actor)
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
    ordersByCode.set(code, { ...d, orderCode: code, dataEnv: recEnv });
  }

  // Index receipt vouchers by orderCode (track COMPANY_ACCOUNT inflows + bank payer names)
  const receiptInfoByOrder = new Map();
  for (const row of voucherRows) {
    const v = row?.data || {};
    const recEnv = v.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    const st = String(v.status || 'confirmed').trim().toLowerCase();
    if (st === 'voided' || st === 'pending' || st === 'cancelled' || v.isDeleted === true) continue;
    const vt = normalizeVoucherType(v.voucherType);
    if (vt !== VOUCHER_TYPES.RECEIPT || vt === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT) continue;
    const orderCode = cleanOpsDocId(v.orderCode || '', 40).toUpperCase();
    if (!orderCode) continue;
    const amt = Math.max(0, Math.round(Number(v.amount ?? v.allocatedAmount) || 0));
    const grp = normalizeAccountGroup(v.accountGroup);
    const payer = sanitizeOpsText(
      v.payerName || v.bankPayerName || v.senderName || v.remitterName || v.counterpartyName || '',
      160
    );

    if (!receiptInfoByOrder.has(orderCode)) {
      receiptInfoByOrder.set(orderCode, {
        companyBankReceivedAmount: 0,
        hasCompanyBankReceipt: false,
        payerNames: []
      });
    }
    const info = receiptInfoByOrder.get(orderCode);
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
    const companyName = sanitizeOpsText(d.companyName || '', 200);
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

    const item = {
      ...d,
      requestId: d.requestId || row.id,
      dataEnv: recEnv,
      orderCode,
      status: st,
      vatStatus: st,
      bookedDate: normalizeIsoDate(order?.bookingDate || order?.bookedDate || d.bookedDate || d.createdAt || ''),
      checkIn: normalizeIsoDate(order?.checkIn || d.checkIn || ''),
      checkOut: normalizeIsoDate(order?.checkOut || d.checkOut || ''),
      serviceSummary: sanitizeOpsText(
        d.serviceSummary || order?.orderName || order?.primaryServiceName || order?.supplierName || '',
        200
      ),
      guestRepName,
      companyName,
      totalReceivable: Math.max(0, Math.round(Number(order?.totalReceivable ?? d.totalReceivable) || 0)),
      requestedInvoiceAmount: Math.max(0, Math.round(Number(d.requestedInvoiceAmount ?? d.totalAmount ?? d.invoiceAmount ?? order?.totalReceivable ?? d.totalReceivable) || 0)),
      totalAmount: Math.max(0, Math.round(Number(d.totalAmount ?? d.requestedInvoiceAmount ?? d.invoiceAmount ?? order?.totalReceivable ?? d.totalReceivable) || 0)),
      salesName: sanitizeOpsText(d.salesName || order?.salesName || '', 80),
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

    const entry = {
      orderCode,
      dataEnv: targetEnv,
      vatStatus: 'unrequested',
      status: 'unrequested',
      bookedDate: normalizeIsoDate(order.bookingDate || order.bookedDate || order.createdAt || ''),
      checkIn: normalizeIsoDate(order.checkIn || ''),
      checkOut: normalizeIsoDate(order.checkOut || ''),
      serviceSummary: sanitizeOpsText(order.orderName || order.primaryServiceName || order.supplierName || '', 200),
      guestRepName,
      ctvName,
      salesEmail: String(order.salesEmail || '').toLowerCase(),
      salesName: sanitizeOpsText(order.salesName || '', 80),
      branch: sanitizeOpsText(order.branch || '', 40),
      branchCode: formatCanonicalBranchCode(order.branchCode || order.branch || ''),
      totalReceivable: Math.max(0, Math.round(Number(order.totalReceivable) || 0)),
      hasCompanyBankReceipt: true,
      companyBankReceivedAmount: recInfo.companyBankReceivedAmount || Math.max(0, Math.round(Number(order.actualReceived) || 0)),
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
    requestedPending: requestedQueue.filter((r) => r.status === 'pending' || r.status === 'requested' || r.status === 'processing' || r.status === 'returned' || r.status === 'verified').length,
    requestedProcessing: requestedQueue.filter((r) => r.status === 'processing').length,
    requestedReturned: requestedQueue.filter((r) => r.status === 'returned').length,
    requestedIssued: requestedQueue.filter((r) => r.status === 'issued').length,
    companyBankUnrequested: companyBankUnrequestedQueue.length,
    payerMismatchCount: [...requestedQueue, ...companyBankUnrequestedQueue].filter((r) => r.payerMismatchWarning).length,
    overdueCount: [...requestedQueue, ...companyBankUnrequestedQueue].filter((r) => r.overdue).length,
    dueSoonCount: [...requestedQueue, ...companyBankUnrequestedQueue].filter((r) => r.dueSoon).length
  };

  return {
    targetEnv,
    requestedQueue: requestedQueue.slice(0, limit),
    companyBankUnrequestedQueue: companyBankUnrequestedQueue.slice(0, limit),
    counts
  };
}

/* ==================== ACTION HANDLERS ==================== */

async function handleList(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const readBlock = assertVatReadAllowed(actor, corsHeaders);
  if (readBlock) return readBlock;
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const statusFilter = body?.status && String(body.status).toUpperCase() !== 'ALL'
    ? String(body.status).trim().toLowerCase()
    : '';
  const orderCodeFilter = body?.orderCode ? cleanOpsDocId(body.orderCode, 40).toUpperCase() : '';
  const taxCodeFilter = normalizeTaxCode(body?.taxCode || '');
  const qFold = foldVi(body?.q || '');
  const limit = Math.min(300, Math.max(1, Math.floor(Number(body?.limit) || 100)));

  const rows = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.INVOICE_REQUESTS, fetcher);
  const needsBranchLookup = isBranchScopedManager(actor)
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
    withdrawn: 0
  };
  const matched = [];

  for (const row of rows) {
    const d = row?.data || {};
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    const reqObj = {
      ...d,
      requestId: d.requestId || row.id,
      dataEnv: recEnv,
      status: String(d.status || INVOICE_STATUSES.REQUESTED).toLowerCase(),
      lockVersion: Math.max(0, Math.floor(Number(d.lockVersion) || 0)),
      canEditBySales: canEditVatRequestBySales(d),
      fieldsComplete: d.fieldsComplete !== undefined ? Boolean(d.fieldsComplete) : computeFieldsComplete(d),
      verificationStatus: d.verificationStatus || VERIFICATION_STATUSES.UNVERIFIED_MANUAL
    };
    if (reqObj.status === 'voided' && body?.includeVoided !== true) continue;
    if (!canActorViewOrderOrRequest(actor, reqObj, { staffBranchByEmail })) continue;

    if (reqObj.status in summary) {
      summary[reqObj.status] += 1;
    }

    if (statusFilter && reqObj.status !== statusFilter) continue;
    if (orderCodeFilter && String(reqObj.orderCode || '').toUpperCase() !== orderCodeFilter) continue;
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

  matched.sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));

  const pendingVatCount = summary.pending + summary.requested + summary.processing + summary.returned + summary.verified;

  const payload = sanitizeResponseForActor({
    ok: true,
    dataEnv: targetEnv,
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
  const staffBranchByEmail = isBranchScopedManager(actor) && !formatCanonicalBranchCode(d.branchCode || d.branch || '')
    ? await loadStaffBranchByEmail(env, saToken, fetcher)
    : null;
  if (!canActorViewOrderOrRequest(actor, d, { staffBranchByEmail })) {
    return jsonResponse({ ok: false, error: 'ORDER_FORBIDDEN' }, 403, corsHeaders);
  }
  const reqObj = {
    ...d,
    requestId: d.requestId || requestId,
    dataEnv: recEnv,
    status: String(d.status || INVOICE_STATUSES.REQUESTED).toLowerCase(),
    lockVersion: Math.max(0, Math.floor(Number(d.lockVersion) || 0)),
    canEditBySales: canEditVatRequestBySales(d),
    fieldsComplete: d.fieldsComplete !== undefined ? Boolean(d.fieldsComplete) : computeFieldsComplete(d),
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
  const combinedBookings = [];
  if (queueMode !== 'company_unrequested') {
    for (const r of queues.requestedQueue) {
      combinedBookings.push({
        orderCode: r.orderCode || '',
        bookedDate: r.bookedDate || '',
        checkIn: r.checkIn || '',
        checkOut: r.checkOut || '',
        serviceSummary: r.serviceSummary || '',
        guestRepName: r.guestRepName || '',
        buyerName: r.companyName || r.guestRepName || '',
        taxCode: r.taxCode || '',
        totalReceivable: Math.max(0, Math.round(Number(r.totalReceivable) || 0)),
        vatStatusLabel: VAT_STATUS_LABELS_VI[r.status] || r.status || 'Chờ xác minh',
        invoiceNumber: r.invoiceNumber || '',
        payerAlert: r.payerMismatchWarning ? (r.payerMismatchReason || 'Cảnh báo lệch người CK') : '',
        salesName: r.salesName || ''
      });
    }
  }
  if (queueMode !== 'requested') {
    for (const u of queues.companyBankUnrequestedQueue) {
      combinedBookings.push({
        orderCode: u.orderCode || '',
        bookedDate: u.bookedDate || '',
        checkIn: u.checkIn || '',
        checkOut: u.checkOut || '',
        serviceSummary: u.serviceSummary || '',
        guestRepName: u.guestRepName || '',
        buyerName: u.guestRepName || u.ctvName || '',
        taxCode: '',
        totalReceivable: Math.max(0, Math.round(Number(u.totalReceivable) || 0)),
        vatStatusLabel: VAT_STATUS_LABELS_VI.unrequested,
        invoiceNumber: '',
        payerAlert: u.payerMismatchWarning ? (u.payerMismatchReason || 'Cảnh báo lệch người CK') : '',
        salesName: u.salesName || ''
      });
    }
  }

  // Tab 1: DANH SÁCH BOOKING (exact 14 columns from VAT_EXCEL_2TABS_SCHEMA — ZERO actualReceived/NET/Profit/Commission)
  const tab1Rows = combinedBookings.map((b, idx) => ({
    stt: idx + 1,
    orderCode: sanitizeExcelCellValue(b.orderCode, 48),
    bookedDate: sanitizeExcelCellValue(b.bookedDate, 20),
    checkIn: sanitizeExcelCellValue(b.checkIn, 20),
    checkOut: sanitizeExcelCellValue(b.checkOut, 20),
    serviceSummary: sanitizeExcelCellValue(b.serviceSummary, 240),
    guestRepName: sanitizeExcelCellValue(b.guestRepName, 160),
    buyerName: sanitizeExcelCellValue(b.buyerName, 200),
    taxCode: sanitizeExcelCellValue(b.taxCode, 32),
    totalReceivable: Math.max(0, Math.round(Number(b.totalReceivable) || 0)),
    vatStatusLabel: sanitizeExcelCellValue(b.vatStatusLabel, 64),
    invoiceNumber: sanitizeExcelCellValue(b.invoiceNumber, 80),
    payerAlert: sanitizeExcelCellValue(b.payerAlert, 240),
    salesName: sanitizeExcelCellValue(b.salesName, 120)
  }));

  // Tab 2: CHI TIẾT XUẤT HÓA ĐƠN (exact 13 columns from VAT_EXCEL_2TABS_SCHEMA)
  const tab2Source = queues.requestedQueue.filter((r) => r.status !== INVOICE_STATUSES.REJECTED && r.status !== 'withdrawn');
  const tab2Rows = tab2Source.map((r, idx) => {
    const totalAmount = Math.max(0, Math.round(Number(r.requestedInvoiceAmount ?? r.totalAmount ?? r.invoiceAmount ?? r.totalReceivable) || 0));
    const vatRatePct = (r.vatRateApplied !== null && r.vatRateApplied !== undefined && Number.isFinite(Number(r.vatRateApplied)))
      ? Number(r.vatRateApplied)
      : defaultVatRatePct;
    const amountPreTax = vatRatePct > 0
      ? Math.round(totalAmount / (1 + vatRatePct / 100))
      : totalAmount;
    const vatAmount = Math.max(0, totalAmount - amountPreTax);
    const invoiceContent = sanitizeOpsText(
      r.invoiceContent || r.note || (r.serviceSummary ? `Dịch vụ lưu trú/du lịch: ${r.serviceSummary}` : 'Dịch vụ du lịch'),
      260
    );

    return {
      stt: idx + 1,
      orderCode: sanitizeExcelCellValue(r.orderCode || '', 48),
      companyName: sanitizeExcelCellValue(r.companyName || '', 220),
      taxCode: sanitizeExcelCellValue(r.taxCode || '', 32),
      companyAddress: sanitizeExcelCellValue(r.companyAddress || '', 320),
      receiverEmail: sanitizeExcelCellValue(r.buyerEmail || r.receiverEmail || '', 200),
      invoiceContent: sanitizeExcelCellValue(invoiceContent, 260),
      amountPreTax,
      vatRatePct,
      vatAmount,
      totalAmount,
      invoiceSymbol: sanitizeExcelCellValue(r.invoiceSymbol || '', 40),
      invoiceNumber: sanitizeExcelCellValue(r.invoiceNumber || '', 80)
    };
  });

  const vnDate = getVnDateParts(Date.now()).isoDate;
  const tab1 = {
    name: VAT_EXCEL_2TABS_SCHEMA.tab1.name,
    columns: VAT_EXCEL_2TABS_SCHEMA.tab1.columns.map((c) => ({ ...c })),
    rows: tab1Rows
  };
  const tab2 = {
    name: VAT_EXCEL_2TABS_SCHEMA.tab2.name,
    columns: VAT_EXCEL_2TABS_SCHEMA.tab2.columns.map((c) => ({ ...c })),
    rows: tab2Rows
  };

  return jsonResponse({
    ok: true,
    dataEnv: queues.targetEnv,
    fileName: `TimesTravel_VAT_2Tabs_${vnDate}.xlsx`,
    schema: VAT_EXCEL_2TABS_SCHEMA,
    sheets: [tab1, tab2],
    tab1,
    tab2,
    counts: {
      tab1Rows: tab1Rows.length,
      tab2Rows: tab2Rows.length
    }
  }, 200, corsHeaders);
}

async function handleInvoiceSummary(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const readBlock = assertVatReadAllowed(actor, corsHeaders);
  if (readBlock) return readBlock;
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const rows = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.INVOICE_REQUESTS, fetcher);
  const needsBranchLookup = isBranchScopedManager(actor)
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
    withdrawn: 0
  };
  for (const row of rows) {
    const d = row?.data || {};
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    const st = String(d.status || INVOICE_STATUSES.REQUESTED).toLowerCase();
    if (st === 'voided') continue;
    if (!canActorViewOrderOrRequest(actor, d, { staffBranchByEmail })) continue;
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
    const reqStaffBranchByEmail = isBranchScopedManager(actor)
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
    if (existingVat && !canActorVerifyOrIssueInvoice(actor, config)) {
      const lockErr = getVatSalesEditLockError(existingVat, expectedLockVersion);
      if (lockErr) {
        throw Object.assign(new Error(lockErr.message), {
          status: lockErr.status || 409,
          code: lockErr.code,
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

    const customerId = explicitCustomerId || cleanOpsDocId(order.customerId || '', 96);
    let customerSnap = customerId ? snapMap.get(fsDocName(env, OPS_COLLECTIONS.CUSTOMERS, customerId)) : null;
    if (customerId && !customerSnap) {
      const custDocName = fsDocName(env, OPS_COLLECTIONS.CUSTOMERS, customerId);
      const custMap = await tx.batchGet([custDocName]);
      customerSnap = custMap.get(custDocName) || null;
    }

    const customerData = customerSnap?.exists && customerSnap.data ? customerSnap.data : null;
    const savedList = Array.isArray(customerData?.savedInvoiceCompanies) ? customerData.savedInvoiceCompanies : [];

    // Resolve saved company selection if requested
    let selectedSaved = null;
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

    const rawTaxCode = normalizeTaxCode(body?.taxCode ?? selectedSaved?.taxCode ?? '');
    const companyName = sanitizeOpsText(body?.companyName ?? selectedSaved?.companyName ?? '', 200);
    const companyAddress = sanitizeOpsText(body?.companyAddress ?? selectedSaved?.companyAddress ?? '', 320);
    const rawBuyerEmail = sanitizeOpsText(body?.buyerEmail ?? selectedSaved?.buyerEmail ?? '', 200).toLowerCase();
    const note = sanitizeOpsText(body?.note || '', 600);
    const invoiceContent = sanitizeOpsText(body?.invoiceContent ?? existingVat?.invoiceContent ?? '', 260);
    const orderTotalReceivable = Math.max(0, Math.round(Number(order.totalReceivable) || 0));

    const hasExplicitRequestedAmt = body?.requestedInvoiceAmount !== undefined
      && body?.requestedInvoiceAmount !== null
      && body?.requestedInvoiceAmount !== '';
    let requestedInvoiceAmount = orderTotalReceivable;
    if (hasExplicitRequestedAmt) {
      const parsedReqAmt = Number(body.requestedInvoiceAmount);
      if (!Number.isFinite(parsedReqAmt) || !Number.isInteger(parsedReqAmt) || parsedReqAmt <= 0) {
        throw Object.assign(
          new Error('Số tiền yêu cầu xuất hóa đơn phải là số nguyên dương lớn hơn 0đ.'),
          { status: 400, code: 'INVALID_REQUESTED_INVOICE_AMOUNT' }
        );
      }
      if (order.totalReceivable !== undefined && order.totalReceivable !== null && parsedReqAmt > orderTotalReceivable) {
        throw Object.assign(
          new Error(`Số tiền yêu cầu xuất hóa đơn (${parsedReqAmt.toLocaleString('vi-VN')}đ) không được vượt quá tổng phải thu của đơn (${orderTotalReceivable.toLocaleString('vi-VN')}đ).`),
          { status: 400, code: 'REQUESTED_INVOICE_AMOUNT_EXCEEDS_ORDER_TOTAL' }
        );
      }
      requestedInvoiceAmount = parsedReqAmt;
    }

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
    const taxCode = mstCheck.normalized;

    if (rawBuyerEmail && !rawBuyerEmail.includes('@')) {
      throw Object.assign(
        new Error('Email nhan hoa don khong hop le.'),
        { status: 400, code: 'INVALID_BUYER_EMAIL' }
      );
    }
    const buyerEmail = normalizeEmail(rawBuyerEmail);

    const fieldsComplete = computeFieldsComplete({ taxCode, companyName, companyAddress, buyerEmail });
    const verificationStatus = resolveVerificationStatus({
      rawStatus: body?.verificationStatus || (selectedSaved?.verificationStatus === VERIFICATION_STATUSES.VERIFIED_GDT ? VERIFICATION_STATUSES.VERIFIED_GDT : ''),
      verifiedGdt: body?.verifiedGdt === true || selectedSaved?.verifiedGdt === true,
      companyName,
      existing: existingVat,
      taxCode
    });

    const dataEnv = order.dataEnv === 'live' ? 'live' : (config.activeDataEnv === 'live' ? 'live' : 'pilot');
    const isUpdate = Boolean(existingVat);
    const preserveIssued = existingStatus === INVOICE_STATUSES.ISSUED && canActorVerifyOrIssueInvoice(actor, config);
    const inputInvoiceFields = parseInputInvoiceFields(body, existingVat || {});
    const nextComments = body?.comment || body?.commentText
      ? appendVatComment(existingVat?.comments, body.comment || body.commentText, actor, nowIso)
      : (Array.isArray(existingVat?.comments) ? existingVat.comments : []);
    const prevHistory = Array.isArray(existingVat?.history) ? existingVat.history.slice(-29) : [];
    const nextHistory = [
      ...prevHistory,
      {
        action: isUpdate ? (existingStatus === 'withdrawn' ? 're_requested' : 'updated') : 'requested',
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
      totalAmount: preserveIssued
        ? Math.max(0, Math.round(Number(existingVat?.totalAmount ?? requestedInvoiceAmount) || 0))
        : requestedInvoiceAmount,
      taxCode,
      companyName,
      companyAddress,
      buyerEmail,
      invoiceContent,
      note,
      fieldsComplete,
      verificationStatus,
      verifiedGdt: verificationStatus === VERIFICATION_STATUSES.VERIFIED_GDT,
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

    // NEVER save unverified or TEST/placeholder company records into verified customer/company directory
    let savedCompanyAdded = false;
    if (
      customerId
      && customerData
      && verificationStatus === VERIFICATION_STATUSES.VERIFIED_GDT
      && !isTestOrPlaceholderCompanyName(companyName)
    ) {
      const existsInSaved = savedList.some((c) => normalizeTaxCode(c?.taxCode || '') === taxCode);
      if (!existsInSaved) {
        const nextSaved = [
          ...savedList,
          {
            taxCode,
            companyName,
            companyAddress,
            buyerEmail,
            verificationStatus: VERIFICATION_STATUSES.VERIFIED_GDT,
            verifiedGdt: true,
            savedAt: nowIso,
            savedBy: actor.email
          }
        ].slice(-20);
        tx.set(OPS_COLLECTIONS.CUSTOMERS, customerId, {
          ...customerData,
          savedInvoiceCompanies: nextSaved,
          updatedBy: actor.email,
          updatedAt: nowIso
        });
        savedCompanyAdded = true;
      }
    }

    const nextOrder = {
      ...order,
      needsInvoice: true,
      invoiceRequestId: requestId,
      invoiceStatus: requestDoc.status,
      vatStatus: requestDoc.status,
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
      message: `${actor.name || actor.email} gửi yêu cầu VAT (${companyName} · MST ${taxCode}).`,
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

    return { request: requestDoc, order: syncedOrder, savedCompanyAdded, isUpdate };
  }, { fetcher });

  const payload = sanitizeResponseForActor({
    ok: true,
    request: txResult.request,
    order: txResult.order,
    savedCompanyAdded: txResult.savedCompanyAdded,
    isUpdate: txResult.isUpdate
  }, actor);

  return jsonResponse(payload, txResult.isUpdate ? 200 : 201, corsHeaders);
}

const DEFAULT_ALLOWED_MST_HOSTS = ['api.vietqr.io'];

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

async function handleLookupMst(env, body, config, fetcher, corsHeaders) {
  const rawTaxCode = normalizeTaxCode(body?.taxCode ?? body?.mst ?? '');
  const mstCheck = validateVietnamTaxCodeStrict(rawTaxCode);
  if (!mstCheck.ok) {
    return jsonResponse(
      {
        ok: false,
        error: mstCheck.errorCode,
        message: mstCheck.message,
        taxCode: mstCheck.normalized,
        found: false,
        fieldsComplete: false,
        verificationStatus: VERIFICATION_STATUSES.FAILED,
        verifiedGdt: false
      },
      400,
      corsHeaders
    );
  }
  const taxCode = mstCheck.normalized;

  const templateUrl = String(
    env?.OPS_MST_LOOKUP_URL
    || config?.financeLiveConfig?.mstLookupUrl
    || DEFAULT_MST_LOOKUP_URL
  ).trim();

  const targetUrl = buildMstLookupUrl(templateUrl, taxCode, env);
  if (!targetUrl) {
    return jsonResponse({
      ok: true,
      taxCode,
      found: false,
      manualRequired: true,
      verificationStatus: VERIFICATION_STATUSES.UNVERIFIED_MANUAL,
      verifiedGdt: false,
      reason: 'LOOKUP_DISABLED'
    }, 200, corsHeaders);
  }

  const timeoutMs = Math.min(8000, Math.max(500, Number(env?.OPS_MST_TIMEOUT_MS) || 5000));
  const hasAbort = typeof AbortController === 'function';
  const controller = hasAbort ? new AbortController() : null;
  let timer = null;

  try {
    if (controller) {
      timer = setTimeout(() => {
        try { controller.abort(); } catch {}
      }, timeoutMs);
    }

    const fetchOpts = {
      method: 'GET',
      headers: { Accept: 'application/json' }
    };
    if (controller) fetchOpts.signal = controller.signal;

    const res = await fetcher(targetUrl, fetchOpts);
    if (!res || !res.ok) {
      return jsonResponse({
        ok: true,
        taxCode,
        found: false,
        manualRequired: true,
        verificationStatus: VERIFICATION_STATUSES.UNVERIFIED_MANUAL,
        verifiedGdt: false,
        reason: 'LOOKUP_UPSTREAM_ERROR'
      }, 200, corsHeaders);
    }

    const payload = await res.json().catch(() => null);
    if (!payload || typeof payload !== 'object') {
      return jsonResponse({
        ok: true,
        taxCode,
        found: false,
        manualRequired: true,
        verificationStatus: VERIFICATION_STATUSES.UNVERIFIED_MANUAL,
        verifiedGdt: false,
        reason: 'LOOKUP_INVALID_PAYLOAD'
      }, 200, corsHeaders);
    }

    const dataObj = (payload.data && typeof payload.data === 'object') ? payload.data : payload;
    const companyName = sanitizeOpsText(
      dataObj.name || dataObj.companyName || dataObj.ten || '',
      200
    );
    const companyAddress = sanitizeOpsText(
      dataObj.address || dataObj.companyAddress || dataObj.diaChi || '',
      320
    );
    const shortName = sanitizeOpsText(
      dataObj.shortName || dataObj.internationalName || '',
      160
    );

    if (!companyName) {
      return jsonResponse({
        ok: true,
        taxCode,
        found: false,
        manualRequired: true,
        verificationStatus: VERIFICATION_STATUSES.UNVERIFIED_MANUAL,
        verifiedGdt: false,
        reason: 'NOT_FOUND'
      }, 200, corsHeaders);
    }

    const verifiedGdt = !isTestOrPlaceholderCompanyName(companyName);
    return jsonResponse({
      ok: true,
      taxCode,
      found: true,
      manualRequired: false,
      verificationStatus: verifiedGdt ? VERIFICATION_STATUSES.VERIFIED_GDT : VERIFICATION_STATUSES.UNVERIFIED_MANUAL,
      verifiedGdt,
      fieldsComplete: Boolean(companyName && companyAddress),
      company: {
        taxCode: normalizeTaxCode(dataObj.id || dataObj.taxCode || taxCode) || taxCode,
        companyName,
        companyAddress,
        shortName
      }
    }, 200, corsHeaders);
  } catch {
    return jsonResponse({
      ok: true,
      taxCode,
      found: false,
      manualRequired: true,
      verificationStatus: VERIFICATION_STATUSES.UNVERIFIED_MANUAL,
      verifiedGdt: false,
      reason: 'LOOKUP_UNAVAILABLE'
    }, 200, corsHeaders);
  } finally {
    if (timer) clearTimeout(timer);
  }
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

    // Strict Vietnam MST validation on verify / issue (allow rejecting legacy invalid MST)
    const effectiveTaxCode = normalizeTaxCode(body?.taxCode ?? cur.taxCode ?? '');
    if (nextStatus !== INVOICE_STATUSES.REJECTED) {
      const mstCheck = validateVietnamTaxCodeStrict(effectiveTaxCode);
      if (!mstCheck.ok) {
        throw Object.assign(new Error(mstCheck.message), { status: 400, code: mstCheck.errorCode });
      }
    }

    let orderSnap = null;
    if (orderCode) {
      const orderDocName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
      const orderMap = await tx.batchGet([orderDocName]);
      orderSnap = orderMap.get(orderDocName) || null;
    }
    const orderData = orderSnap?.exists && orderSnap.data ? orderSnap.data : null;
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

    const nextCompanyName = body?.companyName !== undefined
      ? sanitizeOpsText(body.companyName, 200)
      : sanitizeOpsText(cur.companyName || '', 200);
    const nextVerificationStatus = body?.verificationStatus
      ? resolveVerificationStatus({
        rawStatus: body.verificationStatus,
        verifiedGdt: body.verifiedGdt === true,
        companyName: nextCompanyName,
        existing: cur,
        taxCode: effectiveTaxCode
      })
      : (cur.verificationStatus || VERIFICATION_STATUSES.UNVERIFIED_MANUAL);

    const nextReq = {
      ...cur,
      requestId,
      taxCode: effectiveTaxCode || cur.taxCode || '',
      companyName: nextCompanyName,
      status: nextStatus,
      vatStatus: nextStatus,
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
        taxCode: effectiveTaxCode || cur.taxCode || '',
        companyName: nextCompanyName
      }),
      verificationStatus: nextVerificationStatus,
      verifiedGdt: nextVerificationStatus === VERIFICATION_STATUSES.VERIFIED_GDT,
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
    if (action === 'list') {
      return await handleList(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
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
    if (action === 'request') {
      return await handleRequestInvoice(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'accept_invoice' || action === 'accept_invoice_request' || action === 'open_processing_invoice') {
      return await handleAcceptInvoiceRequest(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'return_invoice' || action === 'return_invoice_request') {
      return await handleReturnInvoiceRequest(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'lookup_mst') {
      return await handleLookupMst(env, body, config, fetcher, corsHeaders);
    }
    if (action === 'verify_or_issue') {
      return await handleVerifyOrIssue(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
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
