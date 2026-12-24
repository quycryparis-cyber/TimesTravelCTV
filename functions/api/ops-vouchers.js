/**
 * Times Travel CTV v6.8.5 — Cash Vouchers, PTC/GD/CQ Ledger, RBAC Closure & Finance Hub Summary API
 * (functions/api/ops-vouchers.js)
 * Actions:
 *   - list: list PTC / PT / PC / ADJ / CQ vouchers (strips PC/CQ/COST_ADJUST/OPEX & payment totals for Sales)
 *   - create: Strict Accountant ONLY (403 ACCOUNTANT_ONLY_MUTATION for Founder/Sales); supports PTC, PT, PC, CUSTOMER_REFUND, non-booking OPEX/Fund
 *   - approve_pending_receipt: Strict Accountant ONLY; converts PTC -> PT + GDxxxx, updates order actualReceived & confirmedAccountMask
 *   - create_fund_transfer: Strict Accountant ONLY; issues CQ0001.. internal transfer / collection remit / advance reimburse (0 revenue/expense double-count)
 *   - create_adjustment: Strict Accountant ONLY; issues ADJ with carry-forward protection on closed periods
 *   - get_pdf_data: 100% READ-ONLY; blocks 403 VOUCHER_FORBIDDEN for Sales on PC/CQ/COST_ADJUST/OPEX and strips actualPaid
 *   - close_operating_period: Strict Accountant ONLY; freezes ops_operating_closures snapshot (immutable once closed)
 *   - finance_hub_summary: aggregates counts for "VIEC CUA TOI" card in OpsFinanceHubView.js
 */
import { isAllowedOrigin, jsonResponse } from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  OPS_CONSTANTS,
  OPS_ITEM_STATUSES,
  OPS_FUND_ACCOUNT_GROUPS,
  OPS_SUPPLIER_FUND_OFFSET_GROUP,
  normalizeFundAccountGroup,
  isQrEligibleAccountGroup,
  normalizeCanonicalStaffId,
  cleanOpsDocId,
  computeOrderNetAndProfit,
  decodeOrderIndexEntry,
  deriveOrderStatusFromItems,
  formatCanonicalBranchCode,
  getVnDateParts,
  mergeActivePendingPtcNos,
  sanitizeOpsText,
  isOrderExcludedFromReporting,
  computeActiveOrderMetricsForReporting,
  computeLockCommissionCombo,
  classifyDueStatusVn,
  formatPaymentMethodVi,
  canReceiveDepositReminder
} from '../_lib/opsSchema.js';
import { SALES_POINTS_RULES } from '../_lib/loyaltyCore.js';
import {
  VOUCHER_TYPES,
  EXTENDED_VOUCHER_TYPES,
  ACCOUNT_GROUPS,
  ACCOUNT_GROUP_BITS,
  BUSINESS_CATEGORIES,
  VOUCHER_SCOPES,
  OPEX_GROUPS,
  OPEX_GROUP_LABELS,
  ACCOUNTING_IMPACTS,
  ALLOCATION_STATUSES,
  assertFinanceWriteAllowed,
  computeReconcileIdempotencyKeyAsync,
  evaluatePendingReceiptAction,
  normalizeVoucherType,
  normalizeAccountGroup,
  normalizeAccountingImpact,
  computeFundLedgerDelta,
  sanitizeReceiptPdfPayload
} from '../_lib/opsFinanceSchema.js';
import {
  resolveOpsActor,
  loadOpsSystemConfig,
  fsGetDoc,
  fsBatchGetDocs,
  fsListCollection,
  fsRunQuery,
  listCollectionBounded,
  fsDocName,
  runFirestoreTransaction,
  allocateCounterBatchInTx,
  allocatePaddedCounterInTx,
  checkAndClaimIdempotencyInTx,
  syncOrderAndIndexInTx,
  appendOpsAuditInTx,
  enforceOrderNotLocked,
  canActorMutateVouchers,
  canActorSeeActualPaid,
  canActorViewScopedRecord,
  resolveScopedRecordBranchCode,
  buildOrderActivePtcHydration,
  isPilotPersonaReadOnly,
  assertNotReadOnlyPersona
} from '../_lib/opsFirestore.js';

const VALID_IMPACTS = new Set(Object.values(ACCOUNTING_IMPACTS));
const VALID_PAYMENT_METHODS = new Set(['bank_transfer', 'cash', 'card', 'other']);
const VALID_BUSINESS_CATEGORIES = new Set(Object.values(BUSINESS_CATEGORIES));
const TRANSFER_CATEGORIES = new Set([
  BUSINESS_CATEGORIES.INTERNAL_FUND_MOVE,
  BUSINESS_CATEGORIES.PERSONAL_COLLECTION_REMIT,
  BUSINESS_CATEGORIES.PERSONAL_ADVANCE_REIMBURSE
]);
const SALES_FORBIDDEN_CATEGORIES = new Set([
  BUSINESS_CATEGORIES.ORDER_SUPPLIER_PAYMENT,
  BUSINESS_CATEGORIES.OPEX_SALARY,
  BUSINESS_CATEGORIES.OPEX_OFFICE,
  BUSINESS_CATEGORIES.OPEX_MARKETING,
  BUSINESS_CATEGORIES.OPEX_OTHER,
  BUSINESS_CATEGORIES.FUND_COMMIT_ADVANCE,
  BUSINESS_CATEGORIES.PERSONAL_COLLECTION_REMIT,
  BUSINESS_CATEGORIES.PERSONAL_ADVANCE_REIMBURSE,
  BUSINESS_CATEGORIES.INTERNAL_FUND_MOVE
]);

const VOUCHER_WRITE_ACTIONS = new Set([
  'create',
  'create_receipt',
  'approve_pending_receipt',
  'confirm_pending_receipt',
  'convert_pending_to_order',
  'void_voucher',
  'cancel_pending_receipt',
  'create_fund_transfer',
  'create_adjustment',
  'close_operating_period'
]);

async function loadFinanceKillSwitchConfig(env, saToken, config, fetcher) {
  const rawDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher).catch(() => null);
  const raw = rawDoc?.data && typeof rawDoc.data === 'object' ? rawDoc.data : {};
  const fin = config?.financeLiveConfig && typeof config.financeLiveConfig === 'object' ? config.financeLiveConfig : {};
  return {
    ...fin,
    ...raw,
    killSwitchFinanceWrite: raw.killSwitchFinanceWrite === true || fin.killSwitchFinanceWrite === true,
    killSwitchRealEmailSend: raw.killSwitchRealEmailSend === true || fin.killSwitchRealEmailSend === true
  };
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

function forbiddenFinanceMutationResponse(actor, corsHeaders, message) {
  if (isPilotPersonaReadOnly(actor)) {
    return assertNotReadOnlyPersona(actor, corsHeaders, {
      errorCode: 'ACCOUNTANT_ONLY_MUTATION',
      message: message || 'Chế độ xem thử vai trò (Persona) chỉ cho phép xem giao diện, không trao quyền lập hoặc chuyển phiếu.'
    });
  }
  return jsonResponse(
    {
      ok: false,
      error: 'ACCOUNTANT_ONLY_MUTATION',
      message
    },
    403,
    corsHeaders
  );
}

function buildTxAllocIdemKey(dataEnv, txKey, orderCode) {
  const cleanTx = cleanOpsDocId(String(txKey || '').trim().toUpperCase(), 64);
  const cleanOrd = cleanOpsDocId(String(orderCode || '').trim().toUpperCase(), 32);
  if (!cleanTx || !cleanOrd) return '';
  return cleanOpsDocId(`txalloc_${dataEnv}_${cleanTx}__${cleanOrd}`, 120);
}

function isStrictInternalOrderCode(code) {
  return /^TIMES(?:BK|TD|DVL)[A-Z0-9_-]+$/i.test(String(code || '').trim());
}

function isPaymentSensitiveVoucher(voucher) {
  if (!voucher || typeof voucher !== 'object') return false;
  const vt = normalizeVoucherType(voucher.voucherType);
  if (vt === VOUCHER_TYPES.PAYMENT || vt === EXTENDED_VOUCHER_TYPES.FUND_TRANSFER) return true;
  const impact = String(voucher.accountingImpact || '').trim().toUpperCase();
  if (impact === ACCOUNTING_IMPACTS.COST_ADJUST) return true;
  const scope = String(voucher.voucherScope || '').trim().toLowerCase();
  if (scope === VOUCHER_SCOPES.OPERATING_EXPENSE || scope === 'fund_transfer' || scope === 'fund_advance') return true;
  const cat = String(voucher.businessCategory || '').trim().toUpperCase();
  if (SALES_FORBIDDEN_CATEGORIES.has(cat)) return true;
  return false;
}

const PENDING_RECEIPT_STATUSES = new Set([
  'pending',
  'pending_verify',
  'pending_confirm',
  'unverified',
  'waiting',
  'waiting_confirm',
  'draft'
]);

const NON_EXPORTABLE_VOUCHER_STATUSES = new Set([
  ...PENDING_RECEIPT_STATUSES,
  'voided',
  'cancelled',
  'canceled',
  'deleted',
  'rejected'
]);

export function isPendingOrUnverifiedVoucher(voucher, normalizedType = '') {
  if (!voucher || typeof voucher !== 'object') return false;
  const vt = normalizedType || normalizeVoucherType(voucher.voucherType);
  const vNo = String(voucher.voucherNo || '').trim().toUpperCase();
  const st = String(voucher.status || '').trim().toLowerCase();
  if (vt === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT || vNo.startsWith('PTC')) return true;
  if (PENDING_RECEIPT_STATUSES.has(st)) return true;
  if (voucher.isVerified === false) return true;
  return false;
}

function computeVoucherExportablePdf(voucher) {
  if (!voucher || typeof voucher !== 'object') return false;
  if (voucher.exportablePdf === false || voucher.isVerified === false) return false;
  const vt = normalizeVoucherType(voucher.voucherType);
  const vNo = String(voucher.voucherNo || '').trim().toUpperCase();
  const st = String(voucher.status || 'active').trim().toLowerCase();
  if (vt === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT || vNo.startsWith('PTC')) return false;
  if (NON_EXPORTABLE_VOUCHER_STATUSES.has(st)) return false;
  return true;
}

export function evaluatePaymentDueReminder24h(orders = [], actor = null, nowMs = Date.now()) {
  if (!canReceiveDepositReminder(actor)) {
    return { eligible: false, count: 0, reminders: [] };
  }
  const list = Array.isArray(orders) ? orders : [];
  const baseMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const windowMs = 24 * 3_600_000;
  const reminders = [];
  for (const o of list) {
    if (!o || typeof o !== 'object' || o.isDeleted === true) continue;
    const st = String(o.status || '').trim().toLowerCase();
    if (st === 'cancelled' || st === 'deleted') continue;
    const tp = Math.max(0, Math.round(Number(o.totalPayable ?? o.totalNet) || 0));
    const ap = Math.max(0, Math.round(Number(o.actualPaid) || 0));
    if (tp > 0 && ap >= tp) continue;
    if (tp <= 0 && String(o.paymentStatus || '').trim().toLowerCase() === 'paid') continue;
    const deadlineRaw = String(
      o.depositDeadline
      || o.paymentDeadline
      || o.supplierPaymentDeadline
      || o.codeReturnPaymentDeadline
      || o.paymentDueDate
      || ''
    ).trim();
    if (!deadlineRaw) continue;
    let deadlineMs = Date.parse(deadlineRaw);
    if (/^\d{4}-\d{2}-\d{2}$/.test(deadlineRaw)) {
      deadlineMs = Date.parse(`${deadlineRaw}T17:00:00+07:00`);
    }
    if (!Number.isFinite(deadlineMs)) continue;
    const remMs = deadlineMs - baseMs;
    if (remMs <= 0 || remMs > windowMs) continue;
    reminders.push({
      orderCode: String(o.orderCode || '').trim().toUpperCase(),
      supplierName: sanitizeOpsText(o.primaryServiceName || o.guestRepName || 'Nhà cung cấp', 120),
      deadline: deadlineRaw,
      hoursRemaining: Math.max(1, Math.ceil(remMs / 3_600_000)),
      remainingPayable: Math.max(0, tp - ap),
      targetRole: 'payment_accountant'
    });
  }
  return { eligible: true, count: reminders.length, reminders };
}

function isOrderPendingCommission(order) {
  if (!order || typeof order !== 'object') return false;
  if (isOrderExcludedFromReporting(order)) return false;
  if (order.isLocked === true) return false;
  const cs = String(order.commissionStatus || 'pending').trim().toLowerCase();
  if (cs === 'approved' || cs === 'locked' || cs === 'rejected') return false;
  return true;
}

function toVnIsoDate(raw) {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const ts = Date.parse(s);
  if (Number.isFinite(ts)) return getVnDateParts(ts).isoDate;
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  return m ? m[1] : '';
}

async function loadStaffBranchByEmailMap(env, saToken, actor, fetcher) {
  if (!actor || !actor.isManager || actor.isSuperAdmin || actor.isAccountant || actor.isFounderViewer || actor.canViewAllBranches) {
    return null;
  }
  const rows = await listCollectionBounded(
    env,
    saToken,
    OPS_COLLECTIONS.STAFF_PROFILES,
    { maxPages: 2, pageSize: 250, maxDocs: 500 },
    fetcher
  ).catch(() => []);
  const map = {};
  for (const row of rows) {
    const d = row?.data || {};
    const email = String(d.email || d.staffEmail || row.id || '').trim().toLowerCase();
    const bc = formatCanonicalBranchCode(d.branchCode || d.branch || d.office || '');
    if (email && bc) map[email] = bc;
  }
  return map;
}

async function preflightQueryPendingPtcsForOrder(env, saToken, orderCode, dataEnv, fetcher) {
  const cleanCode = cleanOpsDocId(orderCode || '', 48).toUpperCase();
  if (!cleanCode) return [];
  const qRes = await fsRunQuery(
    env,
    saToken,
    OPS_COLLECTIONS.VOUCHERS_CASH,
    { fieldPath: 'orderCode', op: 'EQUAL', value: cleanCode, limit: 100, fallbackToBounded: true, maxFallbackDocs: 600 },
    fetcher
  ).catch(() => ({ docs: [] }));
  const out = [];
  for (const row of (qRes?.docs || [])) {
    const v = { ...(row?.data || {}), voucherNo: String(row?.data?.voucherNo || row?.id || '').trim().toUpperCase() };
    const vEnv = v.dataEnv === 'live' ? 'live' : 'pilot';
    if (vEnv !== dataEnv) continue;
    const vt = normalizeVoucherType(v.voucherType);
    if (vt !== EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT && !v.voucherNo.startsWith('PTC')) continue;
    const st = String(v.status || 'pending').trim().toLowerCase();
    if (st !== 'pending') continue;
    out.push({ ...v, voucherType: EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT });
  }
  return out;
}

function canActorViewOrder(actor, order, opts = {}) {
  if (!actor || !order) return false;
  if (actor.isSuperAdmin || actor.isAccountant || actor.isFounderViewer || actor.canViewAllBranches) return true;
  const normalized = { ...order, createdByEmail: order.createdByEmail || order.createdBy || '' };
  return canActorViewScopedRecord(actor, normalized, opts);
}

function canActorViewVoucher(actor, voucher, opts = {}) {
  if (!actor || !voucher) return false;
  if (actor.isSuperAdmin || actor.isAccountant || actor.isFounderViewer || actor.canViewAllBranches) return true;
  const normalized = { ...voucher, createdByEmail: voucher.createdByEmail || voucher.createdBy || '' };
  return canActorViewScopedRecord(actor, normalized, opts);
}

function normalizeIsoDate(raw, fallbackIso) {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(raw || '').trim());
  return m ? m[1] : String(fallbackIso || new Date().toISOString()).slice(0, 10);
}

function sanitizeCounterPrefix(raw, fallback) {
  const clean = sanitizeOpsText(raw || '', 16).toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  return clean || fallback;
}

function normalizeBusinessCategory(raw, fallback = '') {
  const u = String(raw || '').trim().toUpperCase();
  if (VALID_BUSINESS_CATEGORIES.has(u)) return u;
  return fallback;
}

const CANONICAL_FUND_ACCOUNT_GROUP_KEYS = new Set([
  ...Object.keys(OPS_FUND_ACCOUNT_GROUPS),
  OPS_SUPPLIER_FUND_OFFSET_GROUP.key
]);

function resolveCanonicalFundAccountGroup(rawAccountGroup, paymentMethod = '') {
  const upper = String(rawAccountGroup || '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
  if (CANONICAL_FUND_ACCOUNT_GROUP_KEYS.has(upper)) return upper;
  const pmLower = String(paymentMethod || '').trim().toLowerCase();
  if (pmLower === 'supplier_fund' || pmLower === 'supplier_fund_offset' || pmLower === 'bu_tru_quy') {
    return OPS_SUPPLIER_FUND_OFFSET_GROUP.key;
  }
  if (!upper || upper === 'COMPANY_ACCOUNT' || upper === 'COMPANY' || upper === 'TK_CONG_TY') {
    return pmLower === 'cash' ? 'OTHER_SOURCE' : 'COMPANY_BANK';
  }
  if (upper === 'PL' || upper === 'TK_PL' || upper === 'PL_ACCOUNT') return 'PL_ACCOUNT';
  if (upper === 'NTS' || upper === 'TK_NTS' || upper === 'NTS_ACCOUNT') return 'NTS_ACCOUNT';
  return normalizeFundAccountGroup(upper);
}

function resolveDefaultAccountGroup(rawAccountGroup, paymentMethod) {
  const upper = String(rawAccountGroup || '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
  if (CANONICAL_FUND_ACCOUNT_GROUP_KEYS.has(upper)) return upper;
  const norm = normalizeAccountGroup(rawAccountGroup);
  if (norm) return norm;
  if (paymentMethod === 'cash') return ACCOUNT_GROUPS.CASH;
  return ACCOUNT_GROUPS.COMPANY;
}

function matchesAccountGroupFilter(record, filterRaw) {
  const f = String(filterRaw || '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
  if (!f || f === 'ALL') return true;
  const recFund = resolveCanonicalFundAccountGroup(record?.fundAccountGroup || record?.accountGroup || '', record?.paymentMethod || '');
  const recLegacy = normalizeAccountGroup(record?.accountGroup || '');
  if (CANONICAL_FUND_ACCOUNT_GROUP_KEYS.has(f)) {
    return recFund === f;
  }
  const normLegacyFilter = normalizeAccountGroup(f);
  if (normLegacyFilter === ACCOUNT_GROUPS.COMPANY) {
    return recLegacy === ACCOUNT_GROUPS.COMPANY || recFund === 'COMPANY_BANK';
  }
  if (normLegacyFilter) return recLegacy === normLegacyFilter;
  return recFund === normalizeFundAccountGroup(f);
}

function isQrAutoReceiptVoucher(v) {
  if (!v || typeof v !== 'object') return false;
  return String(v.sourceTag || '').trim().toUpperCase() === 'QR_AUTO_RECEIPT' || v.isVerifiedDynamicQr === true;
}

function resolveNextOpenPeriodYm(closedYm) {
  const currYm = getVnDateParts().ym;
  if (currYm > closedYm) return currYm;
  const m = /^(\d{4})-(\d{2})$/.exec(String(closedYm || ''));
  if (!m) return currYm;
  let y = Number(m[1]);
  let mo = Number(m[2]) + 1;
  if (mo > 12) {
    y += 1;
    mo = 1;
  }
  return `${y}-${String(mo).padStart(2, '0')}`;
}

/**
 * Check if voucherDate belongs to an already-closed operating period.
 * NEVER mutates or overwrites the closed period snapshot; appends carry-forward adjustment to open period ledger.
 */
async function recordCarryForwardIfClosedInTx(tx, env, {
  dataEnv,
  voucherDate,
  sourceVoucherNo,
  voucherType,
  amount,
  signedAmount,
  businessCategory = '',
  orderCode = '',
  reason = '',
  actor,
  nowIso
}) {
  const ym = String(voucherDate || '').slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(ym)) return null;
  const closedId = cleanOpsDocId(`${dataEnv}_period_${ym}`, 64);
  const closedDocName = fsDocName(env, OPS_COLLECTIONS.OPERATING_CLOSURES, closedId);
  const closedMap = await tx.batchGet([closedDocName]);
  const closedSnap = closedMap.get(closedDocName);
  if (!closedSnap?.exists || closedSnap.data?.status !== 'closed') {
    return null;
  }

  const targetOpenPeriodYm = resolveNextOpenPeriodYm(ym);
  const cfDocId = cleanOpsDocId(`${dataEnv}_carry_forward_${targetOpenPeriodYm}`, 64);
  const cfDocName = fsDocName(env, OPS_COLLECTIONS.OPERATING_CLOSURES, cfDocId);
  const cfMap = await tx.batchGet([cfDocName]);
  const existingCf = cfMap.get(cfDocName)?.data || {};
  const prevList = Array.isArray(existingCf.carryForwardAdjustments) ? existingCf.carryForwardAdjustments : [];

  const adjustment = {
    adjustmentId: cleanOpsDocId(`cf_${sourceVoucherNo}_${Date.now()}`, 80),
    sourceVoucherNo,
    sourcePeriodYm: ym,
    targetOpenPeriodYm,
    voucherType,
    amount: Math.max(0, Math.round(Number(amount) || 0)),
    signedAmount: Math.round(Number(signedAmount) || 0),
    businessCategory,
    orderCode,
    reason: sanitizeOpsText(reason, 300),
    recordedAt: nowIso,
    recordedBy: actor?.email || ''
  };

  const nextList = [...prevList, adjustment];
  tx.set(OPS_COLLECTIONS.OPERATING_CLOSURES, cfDocId, {
    ...existingCf,
    closureId: cfDocId,
    dataEnv,
    closureType: 'carry_forward',
    periodKey: targetOpenPeriodYm,
    status: 'open',
    carryForwardAdjustments: nextList,
    carryForwardCount: nextList.length,
    updatedBy: actor?.email || '',
    updatedAt: nowIso
  });

  return {
    sourcePeriodYm: ym,
    targetOpenPeriodYm,
    closureId: cfDocId,
    adjustment
  };
}

/**
 * RBAC-safe Order Finance Snapshot.
 * Backdoor #1 guard: when !canActorSeeActualPaid(actor), actualPaid is completely removed and account mask is clamped to receipt bits (0..2).
 */
function toOrderFinanceSnapshot(order, actor = null) {
  if (!order) return null;
  const canSeeActual = canActorSeeActualPaid(actor);
  const excluded = isOrderExcludedFromReporting(order);
  const activeMetrics = computeActiveOrderMetricsForReporting(order);
  const tr = excluded ? 0 : Math.max(0, Math.round(Number(activeMetrics.receivable) || 0));
  const ar = Math.max(0, Math.round(Number(order.actualReceived) || 0));
  const refundPaid = Math.max(0, Math.round(Number(order.customerRefundPaid) || 0));
  const netCustomerReceived = Math.max(0, ar - refundPaid);
  const remainingReceivable = excluded ? 0 : Math.max(0, tr - netCustomerReceived);
  const cancelFeeSupplierVnd = Math.max(0, Math.round(Number(activeMetrics.cancelFeeSupplierVnd) || 0));
  const cancelFeeCustomerVnd = Math.max(0, Math.round(Number(activeMetrics.cancelFeeCustomerVnd) || 0));
  const customerRefundRequired = excluded
    ? Math.max(0, Math.round(Number(order.customerRefundRequired ?? Math.max(0, ar - cancelFeeCustomerVnd)) || 0))
    : Math.max(0, Math.round(Number(order.customerRefundRequired ?? Math.max(0, ar - tr)) || 0));
  const customerRefundRemaining = Math.max(0, customerRefundRequired - refundPaid);
  const tp = excluded ? 0 : Math.max(0, Math.round(Number(activeMetrics.payable) || 0));
  const ap = Math.max(0, Math.round(Number(order.actualPaid) || 0));
  const rawMask = Math.max(0, Math.min(63, Math.floor(Number(order.confirmedAccountMask ?? order.accountMask) || 0)));

  const snap = {
    orderCode: String(order.orderCode || ''),
    orderType: String(order.orderType || ''),
    status: String(order.status || ''),
    cancelRequestStatus: String(order.cancelRequestStatus || ''),
    refundTaskStatus: String(order.refundTaskStatus || ''),
    supplierRoomReleased: order.supplierRoomReleased === true,
    guestRepName: String(order.guestRepName || ''),
    guestPhone: String(order.guestPhone || ''),
    ctvName: String(order.ctvName || ''),
    salesName: String(order.salesName || ''),
    salesEmail: String(order.salesEmail || ''),
    branch: String(order.branch || ''),
    primaryServiceName: String(order.primaryServiceName || ''),
    checkIn: String(order.checkIn || ''),
    checkOut: String(order.checkOut || ''),
    totalReceivable: tr,
    actualReceived: ar,
    customerRefundPaid: refundPaid,
    netCustomerReceived,
    remainingReceivable,
    cancelFeeSupplierVnd,
    cancelFeeCustomerVnd,
    customerRefundRequired,
    customerRefundRemaining,
    totalPayable: tp,
    confirmedAccountMask: canSeeActual ? rawMask : (rawMask & 7),
    activePendingPtcNos: Array.isArray(order.activePendingPtcNos) ? order.activePendingPtcNos : [],
    isLocked: order.isLocked === true,
    lockCommissionCombo: computeLockCommissionCombo(order)
  };
  if (canSeeActual) {
    snap.actualPaid = ap;
  }
  return snap;
}

async function loadOrderItemsInTx(tx, env, order) {
  const ids = Array.isArray(order?.itemIds)
    ? order.itemIds.map((id) => cleanOpsDocId(id, 96)).filter(Boolean)
    : [];
  if (!ids.length) return [];
  const docNames = ids.map((id) => fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, id));
  const map = await tx.batchGet(docNames);
  const items = [];
  for (const dn of docNames) {
    const snap = map.get(dn);
    if (snap?.exists && snap.data) items.push(snap.data);
  }
  return items;
}

async function handleListVouchers(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const filterOrderCode = cleanOpsDocId(body?.orderCode || '').toUpperCase();
  const rawType = String(body?.voucherType || body?.type || body?.tab || '').trim().toUpperCase();
  const isReceiptTabQuery = rawType === 'PT' || rawType === 'RECEIPT' || rawType === 'RECEIPTS';
  const isPendingTabQuery = rawType === 'PTC' || rawType === 'PENDING_RECEIPT' || rawType === 'PENDING_RECEIPTS';
  const filterType = rawType
    ? (isReceiptTabQuery
        ? VOUCHER_TYPES.RECEIPT
        : (isPendingTabQuery ? EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT : normalizeVoucherType(rawType)))
    : '';
  const filterScope = String(body?.voucherScope || '').trim().toLowerCase();
  const filterOpexGroup = String(body?.opexGroup || '').trim().toUpperCase();
  const filterCategory = String(body?.businessCategory || '').trim().toUpperCase();
  const rawAccountGroupFilter = String(body?.fundAccountGroup || body?.accountGroup || '').trim().toUpperCase();
  const filterVoucherPreset = String(body?.voucherFilter || '').trim().toLowerCase();
  const filterStatus = String(body?.status || '').trim().toLowerCase();
  const filterMonth = String(body?.month || '').trim().slice(0, 7);
  const includeClosures = body?.includeClosures === true;
  const canSeeActual = canActorSeeActualPaid(actor);
  const staffBranchByEmail = await loadStaffBranchByEmailMap(env, saToken, actor, fetcher);
  const scopeOpts = staffBranchByEmail ? { staffBranchByEmail } : {};

  let orderObj = null;
  if (filterOrderCode) {
    const orderSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.ORDERS, filterOrderCode, fetcher).catch(() => null);
    if (orderSnap?.data) {
      orderObj = { ...orderSnap.data, orderCode: orderSnap.data.orderCode || filterOrderCode };
      if (!canActorViewOrder(actor, orderObj, scopeOpts)) {
        return jsonResponse(
          { ok: false, error: 'FORBIDDEN', message: 'Ban khong co quyen xem chung tu cua don hang nay.' },
          403,
          corsHeaders
        );
      }
    }
  }

  const [listRes, closuresRows] = await Promise.all([
    fsListCollection(
      env,
      saToken,
      OPS_COLLECTIONS.VOUCHERS_CASH,
      { pageSize: 500 },
      fetcher
    ).catch(() => ({ docs: [] })),
    includeClosures && canSeeActual
      ? listCollectionBounded(env, saToken, OPS_COLLECTIONS.OPERATING_CLOSURES, { maxPages: 2, pageSize: 200, maxDocs: 400 }, fetcher).catch(() => [])
      : Promise.resolve([])
  ]);

  const vouchers = [];
  let pendingReceiptCount = 0;
  let totalPendingReceiptAmount = 0;
  let qrAutoReceiptCount = 0;
  let totalQrAutoReceiptAmount = 0;
  let receiptCount = 0;
  let paymentCount = 0;
  let adjustmentCount = 0;
  let fundTransferCount = 0;
  let totalReceiptAmount = 0;
  let totalPaymentAmount = 0;
  let totalFundTransferAmount = 0;
  let operatingExpenseTotal = 0;
  const operatingExpensesByGroup = {
    OPEX_SALARY: 0,
    OPEX_OFFICE: 0,
    OPEX_MARKETING: 0,
    OPEX_OTHER: 0
  };

  for (const row of (listRes?.docs || [])) {
    const v = { ...(row.data || {}), voucherNo: String(row.data?.voucherNo || row.id || '') };
    const vEnv = v.dataEnv === 'live' ? 'live' : 'pilot';
    if (vEnv !== targetEnv) continue;
    const rawVt = normalizeVoucherType(v.voucherType);
    const vt = v.voucherNo.toUpperCase().startsWith('PTC')
      ? EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT
      : rawVt;
    const effectiveScope = v.voucherScope || (
      vt === EXTENDED_VOUCHER_TYPES.FUND_TRANSFER
        ? 'fund_transfer'
        : (v.orderCode
          ? VOUCHER_SCOPES.ORDER_PAYMENT
          : (vt === VOUCHER_TYPES.PAYMENT ? VOUCHER_SCOPES.ORDER_PAYMENT : 'general_receipt'))
    );
    const fundAccountGroup = resolveCanonicalFundAccountGroup(v.fundAccountGroup || v.accountGroup || '', v.paymentMethod || '');
    const pendingLike = isPendingOrUnverifiedVoucher(v, vt);
    const enriched = {
      ...v,
      voucherType: vt,
      voucherScope: effectiveScope,
      fundAccountGroup,
      paymentMethodLabel: formatPaymentMethodVi(v.paymentMethod || '', fundAccountGroup, v.bankAccount || ''),
      qrEligibleAccountGroup: isQrEligibleAccountGroup(fundAccountGroup),
      exportablePdf: computeVoucherExportablePdf({ ...v, voucherType: vt })
    };

    // Backdoor #2 guard: completely strip PC, CQ, COST_ADJUST, operating_expense for Sales
    if (!canSeeActual && isPaymentSensitiveVoucher(enriched)) continue;

    if (filterOrderCode && String(enriched.orderCode || '').toUpperCase() !== filterOrderCode) continue;
    // The 20 #14 P0.2: HARD SEPARATION of PTC & pending/pending_verify/unverified from PT (Phiếu thu) tab
    if (isReceiptTabQuery || filterType === VOUCHER_TYPES.RECEIPT) {
      if (vt !== VOUCHER_TYPES.RECEIPT || pendingLike) continue;
    } else if (isPendingTabQuery || filterType === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT) {
      const stLower = String(enriched.status || 'pending').trim().toLowerCase();
      const isPendingReceiptRow = vt === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT
        || (vt === VOUCHER_TYPES.RECEIPT && pendingLike);
      if (!isPendingReceiptRow) continue;
      if (filterStatus && stLower !== filterStatus) continue;
    } else if (filterType && vt !== filterType) {
      continue;
    }
    if (filterVoucherPreset === 'qr_auto_receipt' && !(vt === VOUCHER_TYPES.RECEIPT && !pendingLike && isQrAutoReceiptVoucher(enriched))) continue;
    if (filterVoucherPreset === 'pending_ptc' && !((vt === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT || (vt === VOUCHER_TYPES.RECEIPT && pendingLike)) && PENDING_RECEIPT_STATUSES.has(String(enriched.status || 'pending').toLowerCase()))) continue;
    if (filterScope && effectiveScope !== filterScope) continue;
    if (filterOpexGroup && String(enriched.opexGroup || '').toUpperCase() !== filterOpexGroup) continue;
    if (filterCategory && String(enriched.businessCategory || '').toUpperCase() !== filterCategory) continue;
    if (rawAccountGroupFilter && !matchesAccountGroupFilter(enriched, rawAccountGroupFilter)) continue;
    if (filterStatus && String(enriched.status || 'active').toLowerCase() !== filterStatus) continue;
    if (filterMonth) {
      const vDate = normalizeIsoDate(enriched.voucherDate || enriched.createdAt || '', '');
      if (!vDate || !vDate.startsWith(filterMonth)) continue;
    }
    if (!filterOrderCode && !canActorViewVoucher(actor, enriched, scopeOpts)) continue;

    vouchers.push(enriched);
    if (enriched.status !== 'voided') {
      const amt = Math.max(0, Math.round(Number(enriched.amount) || 0));
      if (vt === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT || (vt === VOUCHER_TYPES.RECEIPT && pendingLike)) {
        if (PENDING_RECEIPT_STATUSES.has(String(enriched.status || 'pending').toLowerCase())) {
          pendingReceiptCount += 1;
          totalPendingReceiptAmount += amt;
        }
      } else if (vt === VOUCHER_TYPES.RECEIPT) {
        receiptCount += 1;
        totalReceiptAmount += amt;
        if (isQrAutoReceiptVoucher(enriched)) {
          qrAutoReceiptCount += 1;
          totalQrAutoReceiptAmount += amt;
        }
      } else if (vt === VOUCHER_TYPES.PAYMENT && canSeeActual) {
        paymentCount += 1;
        totalPaymentAmount += amt;
        if (effectiveScope === VOUCHER_SCOPES.OPERATING_EXPENSE && !enriched.orderCode) {
          const grp = OPEX_GROUP_LABELS[enriched.opexGroup] ? enriched.opexGroup : OPEX_GROUPS.OTHER;
          operatingExpensesByGroup[grp] += amt;
          operatingExpenseTotal += amt;
        }
      } else if (vt === EXTENDED_VOUCHER_TYPES.FUND_TRANSFER && canSeeActual) {
        fundTransferCount += 1;
        totalFundTransferAmount += amt;
      } else if (vt === VOUCHER_TYPES.ADJUSTMENT) {
        adjustmentCount += 1;
      }
    }
  }

  vouchers.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  const closures = [];
  if (includeClosures && canSeeActual) {
    for (const cRow of closuresRows) {
      const cd = cRow?.data || {};
      const cEnv = cd.dataEnv === 'live' ? 'live' : 'pilot';
      if (cEnv !== targetEnv) continue;
      closures.push({ closureId: cd.closureId || cRow.id, ...cd });
    }
    closures.sort((a, b) => String(b.closedAt || b.periodKey || '').localeCompare(String(a.closedAt || a.periodKey || '')));
  }

  const summary = {
    totalCount: vouchers.length,
    pendingReceiptCount,
    totalPendingReceiptAmount,
    qrAutoReceiptCount,
    totalQrAutoReceiptAmount,
    receiptCount,
    adjustmentCount,
    totalReceiptAmount
  };
  if (canSeeActual) {
    summary.paymentCount = paymentCount;
    summary.totalPaymentAmount = totalPaymentAmount;
    summary.fundTransferCount = fundTransferCount;
    summary.totalFundTransferAmount = totalFundTransferAmount;
    summary.operatingExpenseTotal = operatingExpenseTotal;
    summary.operatingExpensesByGroup = operatingExpensesByGroup;
  }

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    canMutateVouchers: canActorMutateVouchers(actor),
    canSeeActualPaid: canSeeActual,
    vouchers,
    closures,
    order: toOrderFinanceSnapshot(orderObj, actor),
    summary
  }, 200, corsHeaders);
}

async function handleCreateVoucher(env, saToken, actor, config, body, fetcher, corsHeaders) {
  if (!canActorMutateVouchers(actor)) {
    return forbiddenFinanceMutationResponse(
      actor,
      corsHeaders,
      'Chi Ke toan nghiep vu moi co quyen lap phieu thu/chi (Founder chi xem).'
    );
  }

  const raw = (body?.voucher && typeof body.voucher === 'object') ? body.voucher : (body || {});
  const rawTypeStr = String(raw.voucherType || raw.type || '').trim().toUpperCase();
  const voucherType = normalizeVoucherType(rawTypeStr);
  if (voucherType === VOUCHER_TYPES.ADJUSTMENT) {
    return jsonResponse(
      { ok: false, error: 'INVALID_VOUCHER_TYPE', message: 'Phieu dieu chinh (ADJ) phai lap qua action create_adjustment.' },
      400,
      corsHeaders
    );
  }
  if (voucherType === EXTENDED_VOUCHER_TYPES.FUND_TRANSFER) {
    return jsonResponse(
      { ok: false, error: 'INVALID_VOUCHER_TYPE', message: 'Phieu chuyen quy (CQ) phai lap qua action create_fund_transfer.' },
      400,
      corsHeaders
    );
  }

  const amount = Math.round(Number(raw.amount) || 0);
  if (!Number.isFinite(amount) || amount <= 0) {
    return jsonResponse(
      { ok: false, error: 'INVALID_AMOUNT', message: 'So tien lap phieu phai lon hon 0.' },
      400,
      corsHeaders
    );
  }

  const orderCode = cleanOpsDocId(raw.orderCode || body?.orderCode || '').toUpperCase();
  const rawScope = String(raw.voucherScope || body?.voucherScope || '').trim().toLowerCase();
  const rawOpexGroup = String(raw.opexGroup || body?.opexGroup || '').trim().toUpperCase();
  const rawCategory = String(raw.businessCategory || body?.businessCategory || '').trim().toUpperCase();
  const rawMethod = String(raw.paymentMethod || 'bank_transfer').trim().toLowerCase();
  const paymentMethod = VALID_PAYMENT_METHODS.has(rawMethod) ? rawMethod : 'bank_transfer';
  const accountGroup = resolveDefaultAccountGroup(raw.fundAccountGroup || raw.accountGroup || body?.fundAccountGroup || body?.accountGroup || '', paymentMethod);
  const fundAccountGroup = resolveCanonicalFundAccountGroup(raw.fundAccountGroup || raw.accountGroup || body?.fundAccountGroup || body?.accountGroup || accountGroup, paymentMethod);
  const fundLabel = sanitizeOpsText(raw.fundLabel || raw.statusColumnLabel || body?.fundLabel || '', 120);
  const supplierCode = cleanOpsDocId(raw.supplierCode || body?.supplierCode || '', 24).toUpperCase();
  const bankTxId = cleanOpsDocId(raw.bankTxId || raw.linkedTxId || body?.bankTxId || body?.linkedTxId || '', 96);

  const isPendingReceipt = voucherType === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT;
  const isOpexCategory = Boolean(OPEX_GROUP_LABELS[rawCategory]);
  const isCustomerRefund = voucherType === VOUCHER_TYPES.PAYMENT && rawCategory === BUSINESS_CATEGORIES.CUSTOMER_REFUND;

  let voucherScope = VOUCHER_SCOPES.ORDER_PAYMENT;
  let opexGroup = '';
  let businessCategory = '';

  if (voucherType === VOUCHER_TYPES.PAYMENT) {
    if (rawScope === VOUCHER_SCOPES.OPERATING_EXPENSE || (isOpexCategory && !orderCode)) {
      if (orderCode) {
        return jsonResponse(
          {
            ok: false,
            error: 'OPEX_MUST_NOT_LINK_ORDER',
            message: 'Phieu chi phi van hanh (operating_expense) khong duoc gan ma don hang de tranh cong trung chi phi NCC.'
          },
          400,
          corsHeaders
        );
      }
      const chosenOpex = rawOpexGroup || (isOpexCategory ? rawCategory : OPEX_GROUPS.OTHER);
      if (chosenOpex && !OPEX_GROUP_LABELS[chosenOpex]) {
        return jsonResponse(
          {
            ok: false,
            error: 'INVALID_OPEX_GROUP',
            message: 'Nhom chi phi van hanh phai la OPEX_SALARY, OPEX_OFFICE, OPEX_MARKETING hoac OPEX_OTHER.'
          },
          400,
          corsHeaders
        );
      }
      voucherScope = VOUCHER_SCOPES.OPERATING_EXPENSE;
      opexGroup = OPEX_GROUP_LABELS[chosenOpex] ? chosenOpex : OPEX_GROUPS.OTHER;
      businessCategory = opexGroup;
    } else if (rawCategory === BUSINESS_CATEGORIES.FUND_COMMIT_ADVANCE && !orderCode) {
      voucherScope = 'fund_advance';
      businessCategory = BUSINESS_CATEGORIES.FUND_COMMIT_ADVANCE;
    } else if (rawScope && rawScope !== VOUCHER_SCOPES.ORDER_PAYMENT && rawScope !== 'fund_advance') {
      return jsonResponse(
        {
          ok: false,
          error: 'INVALID_VOUCHER_SCOPE',
          message: 'voucherScope phai la order_payment, operating_expense hoac fund_advance.'
        },
        400,
        corsHeaders
      );
    } else {
      voucherScope = rawScope || VOUCHER_SCOPES.ORDER_PAYMENT;
      businessCategory = normalizeBusinessCategory(
        rawCategory,
        isCustomerRefund ? BUSINESS_CATEGORIES.CUSTOMER_REFUND : BUSINESS_CATEGORIES.ORDER_SUPPLIER_PAYMENT
      );
    }
  } else {
    voucherScope = orderCode ? VOUCHER_SCOPES.ORDER_PAYMENT : 'general_receipt';
    businessCategory = normalizeBusinessCategory(
      rawCategory,
      orderCode ? BUSINESS_CATEGORIES.ORDER_RECEIPT : BUSINESS_CATEGORIES.OTHER_INCOME
    );
  }

  const nowIso = new Date().toISOString();
  const voucherDate = normalizeIsoDate(raw.voucherDate, nowIso);
  const partyName = sanitizeOpsText(
    raw.partyName || (voucherType === VOUCHER_TYPES.PAYMENT ? raw.receiverName : raw.payerName) || raw.counterpartyName || '',
    160
  );
  const reason = sanitizeOpsText(raw.reason || raw.description || '', 500);
  const bankAccount = sanitizeOpsText(raw.bankAccount || '', 160);
  const expenseCategory = sanitizeOpsText(raw.expenseCategory || (opexGroup ? OPEX_GROUP_LABELS[opexGroup] : ''), 120);
  const note = sanitizeOpsText(raw.note || '', 500);
  const clientRequestId = sanitizeOpsText(
    raw.clientRequestId || body?.clientRequestId || raw.idempotencyKey || body?.idempotencyKey || '',
    120
  );
  const confirmOverpayment = raw.confirmOverpayment === true || body?.confirmOverpayment === true;
  const confirmIndependentInstallment = raw.confirmIndependentInstallment === true || body?.confirmIndependentInstallment === true;
  const independentInstallmentReason = sanitizeOpsText(
    raw.independentInstallmentReason || body?.independentInstallmentReason || raw.reason || body?.reason || '',
    400
  );

  // PTC NEVER mutates order cash; PT/PC linked to an order (order_payment) and CUSTOMER_REFUND apply to order cash by default unless explicitly opted out
  const explicitOptOut = raw.applyToOrderCash === false || body?.applyToOrderCash === false;
  const requestedApplyCash = !isPendingReceipt && !explicitOptOut && (
    raw.applyToOrderCash === true
    || body?.applyToOrderCash === true
    || Boolean(orderCode && voucherScope === VOUCHER_SCOPES.ORDER_PAYMENT)
    || isCustomerRefund
  );
  const applyToOrderCash = Boolean(requestedApplyCash && orderCode && voucherScope !== VOUCHER_SCOPES.OPERATING_EXPENSE);

  // Lazy Pre-flight Hydration (Pilot Bug B): collect any legacy pending PTCs for this order (even without bankTxId or activePendingPtcNos)
  const preflightEnvGuess = raw.dataEnv === 'live' ? 'live' : (raw.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const preflightPtcs = (!isPendingReceipt && voucherType === VOUCHER_TYPES.RECEIPT && orderCode)
    ? await preflightQueryPendingPtcsForOrder(env, saToken, orderCode, preflightEnvGuess, fetcher)
    : [];

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    let order = null;
    if (orderCode) {
      const ordDocName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
      const ordMap = await tx.batchGet([ordDocName]);
      const ordSnap = ordMap.get(ordDocName);
      if (!ordSnap?.exists || !ordSnap.data) {
        throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
      }
      order = { ...ordSnap.data, orderCode: ordSnap.data.orderCode || orderCode };
    }

    const dataEnv = order
      ? (order.dataEnv === 'live' ? 'live' : 'pilot')
      : (raw.dataEnv === 'live' ? 'live' : (raw.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv));

    // Layer 1 Idempotency BEFORE checking locks/overpayment or incrementing counter
    const idemKeyId = clientRequestId ? `vreq_${dataEnv}_${cleanOpsDocId(clientRequestId, 90)}` : '';
    const idem = idemKeyId
      ? await checkAndClaimIdempotencyInTx(tx, env, idemKeyId, () => ({
          action: 'create_voucher',
          dataEnv,
          actorEmail: actor.email,
          clientRequestId
        }))
      : null;
    if (idem?.alreadyExists) {
      let snapPayload = null;
      try {
        snapPayload = JSON.parse(idem.record?.responseSnapshotJson || 'null');
      } catch {}
      return {
        idempotentReplay: true,
        voucherNo: snapPayload?.voucherNo || '',
        voucher: snapPayload?.voucher || null,
        orderSnapshot: snapPayload?.order || null,
        order,
        fundLedgerEntry: snapPayload?.fundLedgerEntry || null,
        carryForward: snapPayload?.carryForwardAdjustment || null
      };
    }

    if (order) {
      enforceOrderNotLocked(order);
    }

    // Hybrid Lock + Lazy Pre-flight Hydration (Pilot Bug B): prevent duplicate PT when matching pending PTC exists
    let hydratedActivePendingPtcNos = null;
    let coexistingPendingPtcNos = [];
    if (!isPendingReceipt && voucherType === VOUCHER_TYPES.RECEIPT && order) {
      const preHydration = buildOrderActivePtcHydration(order, preflightPtcs);
      let authoritativePtcDocs = preHydration.activeRecords;
      if (preHydration.activePendingPtcNos.length > 0) {
        const ptcDocNames = preHydration.activePendingPtcNos.map((no) => fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, no));
        const ptcSnapMap = await tx.batchGet(ptcDocNames);
        const freshDocs = [];
        for (const no of preHydration.activePendingPtcNos) {
          const snap = ptcSnapMap.get(fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, no));
          if (snap?.exists && snap.data) {
            const rawSt = String(snap.data.status || 'pending').trim().toLowerCase();
            const normSt = rawSt === 'approved' ? 'converted' : rawSt;
            freshDocs.push({ ...snap.data, voucherNo: snap.data.voucherNo || no, status: normSt });
          } else {
            freshDocs.push({ voucherNo: no, voucherType: EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT, status: 'deleted' });
          }
        }
        const postHydration = buildOrderActivePtcHydration(order, freshDocs);
        hydratedActivePendingPtcNos = postHydration.activePendingPtcNos;
        authoritativePtcDocs = postHydration.activeRecords;
      } else {
        hydratedActivePendingPtcNos = [];
      }

      const matchingPendingPtcs = authoritativePtcDocs.filter((p) => {
        const pEnv = p.dataEnv === 'live' ? 'live' : 'pilot';
        if (pEnv !== dataEnv) return false;
        const st = String(p.status || 'pending').trim().toLowerCase();
        if (st !== 'pending') return false;
        const pendingAmt = p.remainingAmount !== undefined && p.remainingAmount !== null
          ? Math.max(0, Math.round(Number(p.remainingAmount) || 0))
          : Math.max(0, Math.round(Number(p.amount) || 0));
        return pendingAmt === amount;
      });

      if (matchingPendingPtcs.length > 0) {
        coexistingPendingPtcNos = matchingPendingPtcs
          .map((p) => String(p.voucherNo || '').trim().toUpperCase())
          .filter(Boolean);
        const allowIndependent = confirmIndependentInstallment === true && independentInstallmentReason.length >= 3;
        if (!allowIndependent) {
          throw Object.assign(
            new Error(
              confirmIndependentInstallment === true
                ? `Cần nhập lý do rõ ràng (>= 3 ký tự) khi xác nhận thu độc lập đợt 2 trùng số tiền với PTC (${coexistingPendingPtcNos.join(', ')}).`
                : `Đơn ${order.orderCode} đang có Phiếu thu chờ (${coexistingPendingPtcNos.join(', ')}) cùng số tiền ${amount}đ. Vui lòng chuyển đổi từ PTC thay vì lập PT mới để tránh cấp đúp, hoặc xác nhận thu độc lập đợt 2 kèm lý do.`
            ),
            {
              status: 409,
              code: 'PENDING_PTC_DUPLICATE_GUARD',
              payload: {
                orderCode: order.orderCode,
                requestedAmount: amount,
                pendingPtcNos: coexistingPendingPtcNos,
                allActivePendingPtcNos: hydratedActivePendingPtcNos,
                pendingPtcs: matchingPendingPtcs.map((p) => ({
                  voucherNo: String(p.voucherNo || '').trim().toUpperCase(),
                  amount: Math.max(0, Math.round(Number(p.amount) || 0)),
                  remainingAmount: p.remainingAmount !== undefined && p.remainingAmount !== null
                    ? Math.max(0, Math.round(Number(p.remainingAmount) || 0))
                    : Math.max(0, Math.round(Number(p.amount) || 0)),
                  voucherDate: String(p.voucherDate || p.txDate || ''),
                  bankTxId: String(p.bankTxId || p.linkedBankTxId || ''),
                  status: String(p.status || 'pending'),
                  exportablePdf: false
                })),
                requiresIndependentConfirmation: true
              }
            }
          );
        }
      }
    }

    // Tier-2 Overpayment guard when Accountant manually creates PT exceeding remainingReceivable
    if (!isPendingReceipt && voucherType === VOUCHER_TYPES.RECEIPT && applyToOrderCash && order) {
      const trBefore = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
      const arBefore = Math.max(0, Math.round(Number(order.actualReceived) || 0));
      const refPaidBefore = Math.max(0, Math.round(Number(order.customerRefundPaid) || 0));
      const netBefore = Math.max(0, arBefore - refPaidBefore);
      const remainingBefore = Math.max(0, trBefore - netBefore);
      if (amount > remainingBefore && !confirmOverpayment) {
        throw Object.assign(
          new Error(`Số tiền thu (${amount}) vượt quá Còn phải thu (${remainingBefore}). Cần xác nhận thu thừa trước khi lập phiếu.`),
          {
            status: 409,
            code: 'OVERPAYMENT_CONFIRMATION_REQUIRED',
            payload: {
              orderCode: order.orderCode,
              remainingReceivable: remainingBefore,
              requestedAmount: amount,
              excessAmount: amount - remainingBefore
            }
          }
        );
      }
    }

    let linkedBankTx = null;
    if (bankTxId) {
      const btName = fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, bankTxId);
      const btMap = await tx.batchGet([btName]);
      const btSnap = btMap.get(btName);
      if (btSnap?.exists && btSnap.data) {
        if (btSnap.data.linkedVoucherNo && btSnap.data.status !== 'unallocated') {
          throw Object.assign(
            new Error(`Giao dich ${bankTxId} da duoc lien ket voi phieu ${btSnap.data.linkedVoucherNo}.`),
            { status: 409, code: 'BANK_TX_ALREADY_LINKED' }
          );
        }
        linkedBankTx = btSnap.data;
      }
    }

    let voucherNo = '';
    if (isPendingReceipt) {
      voucherNo = await allocatePaddedCounterInTx(tx, env, dataEnv, 'PTC', { minDigits: 4, defaultStart: 1 });
    } else {
      const cfgPrefix = voucherType === VOUCHER_TYPES.RECEIPT
        ? sanitizeCounterPrefix(config.financeLiveConfig?.voucherPrefixPt, 'PT')
        : sanitizeCounterPrefix(config.financeLiveConfig?.voucherPrefixPc, 'PC');
      const [allocatedNo] = await allocateCounterBatchInTx(tx, env, dataEnv, cfgPrefix, 1, { defaultStart: 1001 });
      voucherNo = allocatedNo;
    }

    const signedAmount = voucherType === VOUCHER_TYPES.PAYMENT ? -amount : amount;
    const carryForward = isPendingReceipt
      ? null
      : await recordCarryForwardIfClosedInTx(tx, env, {
          dataEnv,
          voucherDate,
          sourceVoucherNo: voucherNo,
          voucherType,
          amount,
          signedAmount,
          businessCategory,
          orderCode: order ? order.orderCode : '',
          reason,
          actor,
          nowIso
        });

    let receiptSnapshotFields = {};
    if (!isPendingReceipt && voucherType === VOUCHER_TYPES.RECEIPT && order) {
      const orderTotalRec = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
      const actualReceivedBefore = Math.max(0, Math.round(Number(order.actualReceived) || 0));
      const refundPaidBefore = Math.max(0, Math.round(Number(order.customerRefundPaid) || 0));
      const actualReceivedAfter = applyToOrderCash ? (actualReceivedBefore + amount) : actualReceivedBefore;
      const netRecAfter = Math.max(0, actualReceivedAfter - refundPaidBefore);
      const remainingReceivableAfter = Math.max(0, orderTotalRec - netRecAfter);
      receiptSnapshotFields = {
        orderTotalReceivableAtIssue: orderTotalRec,
        actualReceivedBefore,
        actualReceivedAfter,
        remainingReceivableAfter
      };
    }

    const finalPartyName = partyName || (order ? sanitizeOpsText(order.guestRepName || order.ctvName || '', 160) : '');
    const voucherDoc = {
      voucherNo,
      voucherType,
      voucherScope,
      opexGroup,
      businessCategory,
      accountGroup,
      fundAccountGroup,
      accountingImpact: ACCOUNTING_IMPACTS.CASH_ONLY,
      dataEnv,
      orderCode: order ? order.orderCode : '',
      orderGuestRepName: order ? String(order.guestRepName || '') : '',
      salesEmail: order ? String(order.salesEmail || '') : '',
      branch: order ? String(order.branch || '') : String(actor.branch || ''),
      supplierCode,
      fundLabel,
      bankTxId,
      ...(isPendingReceipt ? { linkedBankTxId: bankTxId || '', allocatedAmount: 0, remainingAmount: amount, approvedVoucherNos: [] } : {}),
      ...receiptSnapshotFields,
      amount,
      signedAmount,
      partyName: finalPartyName,
      payerName: voucherType === VOUCHER_TYPES.PAYMENT ? '' : finalPartyName,
      receiverName: voucherType === VOUCHER_TYPES.PAYMENT ? finalPartyName : '',
      reason: reason || (voucherScope === VOUCHER_SCOPES.OPERATING_EXPENSE
        ? `Chi phi van hanh (${OPEX_GROUP_LABELS[opexGroup] || 'Khac'})`
        : (isPendingReceipt
          ? `Phieu thu cho xac nhan don ${orderCode || voucherNo}`
          : (voucherType === VOUCHER_TYPES.RECEIPT
            ? `Thu tien don ${orderCode || voucherNo}`
            : (isCustomerRefund ? `Hoan tien khach don ${orderCode || voucherNo}` : `Chi tien don ${orderCode || voucherNo}`)))),
      paymentMethod,
      bankAccount,
      expenseCategory,
      voucherDate,
      note,
      status: isPendingReceipt ? 'pending' : 'active',
      exportablePdf: !isPendingReceipt,
      appliedToOrderCash: applyToOrderCash,
      ...(coexistingPendingPtcNos.length > 0 && confirmIndependentInstallment ? {
        independentInstallmentConfirmed: true,
        independentInstallmentReason,
        coexistingPendingPtcNos
      } : {}),
      isCarryForwardAdjustment: Boolean(carryForward),
      carryForwardFromPeriod: carryForward?.sourcePeriodYm || '',
      carryForwardToPeriod: carryForward?.targetOpenPeriodYm || '',
      createdBy: actor.email,
      createdByName: actor.name,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, voucherNo, voucherDoc);

    if (linkedBankTx && bankTxId) {
      tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, bankTxId, {
        ...linkedBankTx,
        linkedVoucherNo: voucherNo,
        ...(isPendingReceipt ? { linkedPtcVoucherNo: voucherNo } : {}),
        businessCategory: linkedBankTx.businessCategory || businessCategory,
        fundLabel: linkedBankTx.fundLabel || fundLabel,
        supplierCode: linkedBankTx.supplierCode || supplierCode,
        updatedAt: nowIso
      });
    }

    let fundLedgerEntry = null;
    if (!isPendingReceipt && fundLabel) {
      const delta = computeFundLedgerDelta({
        direction: voucherType === VOUCHER_TYPES.RECEIPT ? 'IN' : 'OUT',
        amount,
        statusColumnLabel: fundLabel
      });
      if (delta.fundKey) {
        const entryId = cleanOpsDocId(`FND_${voucherNo}`, 80);
        fundLedgerEntry = {
          ledgerEntryId: entryId,
          dataEnv,
          fundKey: delta.fundKey,
          fundLabel: delta.fundLabel,
          supplierCode,
          direction: delta.direction,
          amount: delta.amount,
          signedDelta: delta.signedDelta,
          sourceType: 'voucher',
          voucherNo,
          bankTxId,
          orderCode: order ? order.orderCode : '',
          entryDate: voucherDate,
          note: voucherDoc.reason,
          createdBy: actor.email,
          createdAt: nowIso,
          updatedAt: nowIso
        };
        tx.set(OPS_COLLECTIONS.FUND_LEDGERS, entryId, fundLedgerEntry);
      }
    }

    let updatedOrder = order;
    if (isPendingReceipt && order) {
      const nextOrder = {
        ...order,
        activePendingPtcNos: mergeActivePendingPtcNos(order.activePendingPtcNos, { add: voucherNo })
      };
      updatedOrder = await syncOrderAndIndexInTx(tx, env, nextOrder);
    } else if (applyToOrderCash && order) {
      const nextOrder = { ...order };
      if (Array.isArray(hydratedActivePendingPtcNos)) {
        nextOrder.activePendingPtcNos = hydratedActivePendingPtcNos;
      }
      const groupBit = ACCOUNT_GROUP_BITS[accountGroup] || 0;
      const prevMask = Math.max(0, Math.min(63, Math.floor(Number(order.confirmedAccountMask ?? order.accountMask) || 0)));

      if (isCustomerRefund) {
        // Customer refund increases customerRefundPaid ONLY; NEVER reduces actualReceived or increases supplier actualPaid
        nextOrder.customerRefundPaid = Math.max(0, Math.round(Number(order.customerRefundPaid) || 0)) + amount;
        const items = await loadOrderItemsInTx(tx, env, nextOrder);
        if (items.length > 0) {
          const fin = computeOrderNetAndProfit(nextOrder, items);
          nextOrder.netCustomerReceived = fin.netCustomerReceived;
          nextOrder.remainingReceivable = fin.remainingReceivable;
          nextOrder.customerRefundRequired = fin.customerRefundRequired;
          nextOrder.customerRefundRemaining = fin.customerRefundRemaining;
          nextOrder.status = deriveOrderStatusFromItems(nextOrder, items);
        } else {
          const tr = Math.max(0, Math.round(Number(nextOrder.totalReceivable) || 0));
          const ar = Math.max(0, Math.round(Number(nextOrder.actualReceived) || 0));
          const netRec = Math.max(0, ar - nextOrder.customerRefundPaid);
          nextOrder.netCustomerReceived = netRec;
          nextOrder.remainingReceivable = Math.max(0, tr - netRec);
          nextOrder.customerRefundRequired = Math.max(0, ar - tr);
          nextOrder.customerRefundRemaining = Math.max(0, netRec - tr);
        }
      } else if (voucherType === VOUCHER_TYPES.RECEIPT) {
        const nextReceived = Math.max(0, Math.round(Number(order.actualReceived) || 0)) + amount;
        const refundPaid = Math.max(0, Math.round(Number(order.customerRefundPaid) || 0));
        const tr = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
        const netRec = Math.max(0, nextReceived - refundPaid);
        nextOrder.actualReceived = nextReceived;
        nextOrder.netCustomerReceived = netRec;
        nextOrder.remainingReceivable = Math.max(0, tr - netRec);
        nextOrder.customerRefundRequired = Math.max(0, nextReceived - tr);
        nextOrder.customerRefundRemaining = Math.max(0, netRec - tr);
        nextOrder.confirmedAccountMask = prevMask | groupBit;
        const items = await loadOrderItemsInTx(tx, env, nextOrder);
        if (items.length > 0) {
          const fin = computeOrderNetAndProfit(nextOrder, items);
          nextOrder.netCustomerReceived = fin.netCustomerReceived;
          nextOrder.remainingReceivable = fin.remainingReceivable;
          nextOrder.customerRefundRequired = fin.customerRefundRequired;
          nextOrder.customerRefundRemaining = fin.customerRefundRemaining;
          nextOrder.status = deriveOrderStatusFromItems(nextOrder, items);
        } else if (nextOrder.status !== OPS_ITEM_STATUSES.CANCELLED && tr > 0 && netRec >= tr && nextOrder.customerRefundRemaining === 0) {
          nextOrder.status = OPS_ITEM_STATUSES.COMPLETED;
        }
      } else {
        nextOrder.actualPaid = Math.max(0, Math.round(Number(order.actualPaid) || 0)) + amount;
        nextOrder.confirmedAccountMask = prevMask | (groupBit << 3);
      }
      updatedOrder = await syncOrderAndIndexInTx(tx, env, nextOrder);
    }

    const orderSnap = toOrderFinanceSnapshot(updatedOrder, actor);
    if (idem && !idem.alreadyExists) {
      idem.commitClaim({
        voucherNo,
        voucher: voucherDoc,
        order: orderSnap,
        fundLedgerEntry,
        carryForwardAdjustment: carryForward
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: isPendingReceipt ? 'voucher_create_ptc' : 'voucher_create',
      entityType: 'voucher',
      entityId: voucherNo,
      dataEnv,
      detail: {
        voucherType,
        voucherScope,
        businessCategory,
        accountGroup,
        opexGroup,
        fundLabel,
        bankTxId,
        orderCode: voucherDoc.orderCode,
        amount,
        appliedToOrderCash: applyToOrderCash,
        ...(coexistingPendingPtcNos.length > 0 && confirmIndependentInstallment ? {
          confirmIndependentInstallment: true,
          independentInstallmentReason,
          coexistingPendingPtcNos
        } : {}),
        carryForwardToPeriod: carryForward?.targetOpenPeriodYm || ''
      }
    });

    return { idempotentReplay: false, voucherNo, voucher: voucherDoc, order: updatedOrder, orderSnapshot: orderSnap, fundLedgerEntry, carryForward };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    idempotentReplay: Boolean(txResult.idempotentReplay),
    voucherNo: txResult.voucherNo,
    voucher: txResult.voucher,
    order: txResult.orderSnapshot !== undefined ? txResult.orderSnapshot : toOrderFinanceSnapshot(txResult.order, actor),
    fundLedgerEntry: txResult.fundLedgerEntry,
    carryForwardAdjustment: txResult.carryForward
  }, 200, corsHeaders);
}

async function handleApprovePendingReceipt(env, saToken, actor, config, body, fetcher, corsHeaders) {
  if (!canActorMutateVouchers(actor)) {
    return forbiddenFinanceMutationResponse(
      actor,
      corsHeaders,
      'Chi Ke toan nghiep vu moi co quyen duyet Phieu thu cho (PTC).'
    );
  }

  const ptcVoucherNo = cleanOpsDocId(body?.voucherNo || body?.ptcVoucherNo || '', 64);
  if (!ptcVoucherNo) {
    return jsonResponse({ ok: false, error: 'MISSING_VOUCHER_NO', message: 'Thieu ma phieu thu cho (PTC).' }, 400, corsHeaders);
  }

  const nowIso = new Date().toISOString();
  const txDate = normalizeIsoDate(body?.txDate || body?.voucherDate, nowIso);
  const bankTxRef = sanitizeOpsText(body?.bankTxRef || body?.txRef || '', 120);
  const overrideBankAccount = sanitizeOpsText(body?.bankAccount || '', 160);
  const note = sanitizeOpsText(body?.note || '', 500);
  const overrideOrderCode = cleanOpsDocId(body?.orderCode || '', 48).toUpperCase();
  const clientRequestId = sanitizeOpsText(body?.clientRequestId || body?.idempotencyKey || '', 120);
  const confirmOverpayment = body?.confirmOverpayment === true;

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const ptcDocName = fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, ptcVoucherNo);
    const ptcMap = await tx.batchGet([ptcDocName]);
    const ptcSnap = ptcMap.get(ptcDocName);
    if (!ptcSnap?.exists || !ptcSnap.data) {
      throw Object.assign(new Error('VOUCHER_NOT_FOUND'), { status: 404, code: 'VOUCHER_NOT_FOUND' });
    }

    const ptc = { ...ptcSnap.data, voucherNo: ptcSnap.data.voucherNo || ptcVoucherNo };
    if (normalizeVoucherType(ptc.voucherType) !== EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT) {
      throw Object.assign(new Error('NOT_PENDING_RECEIPT'), { status: 409, code: 'NOT_PENDING_RECEIPT' });
    }
    const dataEnv = ptc.dataEnv === 'live' ? 'live' : 'pilot';

    const idemKeyId = clientRequestId ? `vreq_${dataEnv}_${cleanOpsDocId(clientRequestId, 90)}` : '';
    const idem = idemKeyId
      ? await checkAndClaimIdempotencyInTx(tx, env, idemKeyId, () => ({
          action: 'approve_pending_receipt',
          dataEnv,
          ptcVoucherNo,
          actorEmail: actor.email,
          clientRequestId
        }))
      : null;
    if (idem?.alreadyExists) {
      let snap = null;
      try { snap = JSON.parse(idem.record?.responseSnapshotJson || 'null'); } catch {}
      return {
        idempotentReplay: true,
        reopenedExisting: Boolean(snap?.receiptVoucher?.voucherNo),
        holdPending: false,
        action: snap?.receiptVoucher?.voucherNo ? 'REOPEN_EXISTING' : 'ISSUE_RECEIPT',
        reconcileIdemKey: snap?.reconcileIdemKey || ptc.reconcileIdemKey || '',
        evaluation: snap?.evaluation || null,
        pendingVoucher: snap?.pendingVoucher || ptc,
        receiptVoucher: snap?.receiptVoucher || null,
        bankTransaction: snap?.bankTransaction || null,
        orderSnapshot: snap?.order || null,
        order: null,
        carryForward: snap?.carryForwardAdjustment || null
      };
    }

    const ptcTotal = Math.max(0, Math.round(Number(ptc.amount) || 0));
    const ptcAllocatedBefore = Math.max(0, Math.round(Number(ptc.allocatedAmount) || 0));
    const amount = ptc.remainingAmount !== undefined && ptc.remainingAmount !== null
      ? Math.max(0, Math.round(Number(ptc.remainingAmount) || 0))
      : Math.max(0, ptcTotal - ptcAllocatedBefore);
    const bankAccount = overrideBankAccount || String(ptc.bankAccount || '');
    const effectiveTxRef = bankTxRef || String(ptc.bankTxRef || ptc.txRef || ptc.linkedBankTxId || ptcVoucherNo);
    const reconcileIdemKey = sanitizeOpsText(body?.reconcileIdemKey || ptc.reconcileIdemKey || '', 64)
      || await computeReconcileIdempotencyKeyAsync({
        bankAccountKey: bankAccount,
        txRefNormalized: effectiveTxRef,
        txDateIso: txDate || ptc.txDate || ptc.voucherDate || '',
        amountVnd: amount || ptcTotal
      });

    // Contract L1: Reopen existing non-voided receipt voucher if PTC already approved or reconcileIdemKey matched
    const prevApprovedNo = cleanOpsDocId(
      ptc.approvedVoucherNo || (Array.isArray(ptc.approvedVoucherNos) ? ptc.approvedVoucherNos[0] : ''),
      64
    );
    const recIdemDocId = `rec_pt_${dataEnv}_${cleanOpsDocId(reconcileIdemKey, 64)}`;
    const recIdem = await checkAndClaimIdempotencyInTx(tx, env, recIdemDocId, () => ({
      action: 'reconcile_ptc_receipt',
      dataEnv,
      ptcVoucherNo,
      reconcileIdemKey,
      actorEmail: actor.email
    }));

    let existingVoucher = null;
    if (prevApprovedNo) {
      const prevMap = await tx.batchGet([fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, prevApprovedNo)]);
      const prevSnap = prevMap.get(fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, prevApprovedNo));
      if (prevSnap?.exists && prevSnap.data) {
        existingVoucher = { ...prevSnap.data, id: prevApprovedNo, voucherNo: prevSnap.data.voucherNo || prevApprovedNo };
      }
    } else if (recIdem?.alreadyExists) {
      let recSnap = null;
      try { recSnap = JSON.parse(recIdem.record?.responseSnapshotJson || 'null'); } catch {}
      const matchedNo = cleanOpsDocId(recSnap?.voucherNo || recSnap?.receiptVoucher?.voucherNo || '', 64);
      if (matchedNo) {
        const prevMap = await tx.batchGet([fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, matchedNo)]);
        const prevSnap = prevMap.get(fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, matchedNo));
        if (prevSnap?.exists && prevSnap.data) {
          existingVoucher = { ...prevSnap.data, id: matchedNo, voucherNo: prevSnap.data.voucherNo || matchedNo };
        } else if (recSnap?.receiptVoucher) {
          existingVoucher = { ...recSnap.receiptVoucher, id: matchedNo, voucherNo: matchedNo };
        }
      }
    }

    if (existingVoucher) {
      const reopenEval = evaluatePendingReceiptAction({
        order: null,
        amountVnd: amount || ptcTotal,
        existingVoucher
      });
      if (reopenEval.action === 'REOPEN_EXISTING') {
        return {
          idempotentReplay: true,
          reopenedExisting: true,
          holdPending: false,
          action: 'REOPEN_EXISTING',
          reconcileIdemKey,
          evaluation: reopenEval,
          pendingVoucher: ptc,
          receiptVoucher: existingVoucher,
          bankTransaction: null,
          orderSnapshot: null,
          order: null,
          carryForward: null
        };
      }
    }

    if (String(ptc.status || '').toLowerCase() !== 'pending') {
      throw Object.assign(new Error('PTC_ALREADY_PROCESSED'), { status: 409, code: 'PTC_ALREADY_PROCESSED' });
    }

    const orderCode = overrideOrderCode || cleanOpsDocId(ptc.orderCode || '', 48).toUpperCase();
    const existingGdId = cleanOpsDocId(ptc.linkedBankTxId || ptc.bankTxId || '', 96);
    const extraReads = [];
    if (orderCode) extraReads.push(fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode));
    if (existingGdId) extraReads.push(fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, existingGdId));
    const extraMap = extraReads.length ? await tx.batchGet(extraReads) : new Map();

    let order = null;
    if (orderCode) {
      const ordSnap = extraMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode));
      if (!ordSnap?.exists || !ordSnap.data) {
        throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
      }
      order = { ...ordSnap.data, orderCode: ordSnap.data.orderCode || orderCode };
      enforceOrderNotLocked(order);
    }

    // Contract L1: Evaluate pending receipt action (missing order or overpaid -> holdPending, no duplicate PT)
    const l1Eval = evaluatePendingReceiptAction({
      order,
      amountVnd: amount,
      existingVoucher: null
    });
    if (l1Eval.action === 'HOLD_PENDING' && !confirmOverpayment) {
      return {
        idempotentReplay: false,
        reopenedExisting: false,
        holdPending: true,
        action: 'HOLD_PENDING',
        reconcileIdemKey,
        evaluation: l1Eval,
        pendingVoucher: ptc,
        receiptVoucher: null,
        bankTransaction: null,
        orderSnapshot: order ? toOrderFinanceSnapshot(order, actor) : null,
        order,
        carryForward: null
      };
    }

    const accountGroup = resolveDefaultAccountGroup(
      body?.accountGroup || ptc.accountGroup || '',
      ptc.paymentMethod || 'bank_transfer'
    );
    const cfgPrefixPt = sanitizeCounterPrefix(config.financeLiveConfig?.voucherPrefixPt, 'PT');
    const [ptVoucherNo] = await allocateCounterBatchInTx(tx, env, dataEnv, cfgPrefixPt, 1, { defaultStart: 1001 });

    // Reuse existing linked GDxxxx if present (0 duplicate GD!)
    let gdTxId = existingGdId;
    const existingGdSnap = existingGdId ? extraMap.get(fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, existingGdId)) : null;
    const existingGd = existingGdSnap?.exists && existingGdSnap.data ? existingGdSnap.data : null;
    if (!gdTxId) {
      gdTxId = await allocatePaddedCounterInTx(tx, env, dataEnv, 'GD', { minDigits: 4, defaultStart: 1 });
    }

    const carryForward = await recordCarryForwardIfClosedInTx(tx, env, {
      dataEnv,
      voucherDate: txDate,
      sourceVoucherNo: ptVoucherNo,
      voucherType: VOUCHER_TYPES.RECEIPT,
      amount,
      signedAmount: amount,
      businessCategory: ptc.businessCategory || BUSINESS_CATEGORIES.ORDER_RECEIPT,
      orderCode,
      reason: ptc.reason || `Duyet ${ptcVoucherNo}`,
      actor,
      nowIso
    });

    const prevApprovedNos = Array.isArray(ptc.approvedVoucherNos)
      ? ptc.approvedVoucherNos
      : (ptc.approvedVoucherNo ? [ptc.approvedVoucherNo] : []);
    const nextApprovedNos = [...prevApprovedNos, ptVoucherNo];

    const updatedPtc = {
      ...ptc,
      status: 'approved',
      exportablePdf: false,
      allocatedAmount: ptcTotal,
      remainingAmount: 0,
      approvedVoucherNo: ptVoucherNo,
      approvedVoucherNos: nextApprovedNos,
      reconcileIdemKey,
      linkedBankTxId: gdTxId,
      bankTxId: gdTxId,
      approvedBy: actor.email,
      approvedByName: actor.name,
      approvedAt: nowIso,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, ptcVoucherNo, updatedPtc);

    let receiptSnapshotFields = {};
    if (order) {
      const tr = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
      const actualReceivedBefore = Math.max(0, Math.round(Number(order.actualReceived) || 0));
      const refundPaid = Math.max(0, Math.round(Number(order.customerRefundPaid) || 0));
      const actualReceivedAfter = actualReceivedBefore + amount;
      const netRecAfter = Math.max(0, actualReceivedAfter - refundPaid);
      receiptSnapshotFields = {
        orderTotalReceivableAtIssue: tr,
        actualReceivedBefore,
        actualReceivedAfter,
        remainingReceivableAfter: Math.max(0, tr - netRecAfter)
      };
    }

    const receiptDoc = {
      voucherNo: ptVoucherNo,
      voucherType: VOUCHER_TYPES.RECEIPT,
      voucherScope: order ? VOUCHER_SCOPES.ORDER_PAYMENT : 'general_receipt',
      businessCategory: ptc.businessCategory || BUSINESS_CATEGORIES.ORDER_RECEIPT,
      accountGroup,
      accountingImpact: ACCOUNTING_IMPACTS.CASH_ONLY,
      dataEnv,
      orderCode,
      orderGuestRepName: order ? String(order.guestRepName || '') : String(ptc.orderGuestRepName || ''),
      salesEmail: order ? String(order.salesEmail || '') : String(ptc.salesEmail || ''),
      branch: order ? String(order.branch || '') : String(ptc.branch || actor.branch || ''),
      fundLabel: String(ptc.fundLabel || ''),
      supplierCode: String(ptc.supplierCode || ''),
      sourcePtcVoucherNo: ptcVoucherNo,
      reconcileIdemKey,
      bankTxId: gdTxId,
      linkedBankTxId: gdTxId,
      ...receiptSnapshotFields,
      amount,
      signedAmount: amount,
      partyName: String(ptc.partyName || (order ? order.guestRepName || order.ctvName || '' : '')),
      payerName: String(ptc.payerName || ptc.partyName || (order ? order.guestRepName || order.ctvName || '' : '')),
      receiverName: '',
      reason: String(ptc.reason || `Thu tien don ${orderCode || ptVoucherNo}`),
      paymentMethod: ptc.paymentMethod || 'bank_transfer',
      bankAccount,
      voucherDate: txDate,
      txDate,
      note: note || String(ptc.note || ''),
      status: 'active',
      exportablePdf: true,
      appliedToOrderCash: Boolean(order),
      isCarryForwardAdjustment: Boolean(carryForward),
      carryForwardFromPeriod: carryForward?.sourcePeriodYm || '',
      carryForwardToPeriod: carryForward?.targetOpenPeriodYm || '',
      createdBy: actor.email,
      createdByName: actor.name,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, ptVoucherNo, receiptDoc);

    const prevGdLinkedNos = Array.isArray(existingGd?.linkedVoucherNos) ? existingGd.linkedVoucherNos : [];
    const nextGdLinkedNos = Array.from(new Set([...prevGdLinkedNos, ptVoucherNo]));
    const gdTotalAmt = existingGd ? Math.max(0, Math.round(Number(existingGd.amount) || amount)) : amount;
    const nextGdAllocated = order
      ? Math.min(gdTotalAmt, Math.max(0, Math.round(Number(existingGd?.allocatedAmount) || 0)) + amount)
      : Math.max(0, Math.round(Number(existingGd?.allocatedAmount) || 0));
    const nextGdRemaining = Math.max(0, gdTotalAmt - nextGdAllocated);

    const bankTxDoc = existingGd
      ? {
          ...existingGd,
          txId: gdTxId,
          canonicalTxCode: existingGd.canonicalTxCode || gdTxId,
          allocatedAmount: nextGdAllocated,
          remainingAmount: nextGdRemaining,
          status: nextGdRemaining === 0 ? 'allocated' : (nextGdAllocated > 0 ? 'partial' : 'unallocated'),
          linkedVoucherNo: ptVoucherNo,
          linkedVoucherNos: nextGdLinkedNos,
          sourcePtcVoucherNo: existingGd.sourcePtcVoucherNo || ptcVoucherNo,
          orderCode: orderCode || existingGd.orderCode || '',
          updatedAt: nowIso
        }
      : {
          txId: gdTxId,
          canonicalTxCode: gdTxId,
          dataEnv,
          direction: 'IN',
          amount,
          allocatedAmount: order ? amount : 0,
          remainingAmount: order ? 0 : amount,
          status: order ? 'allocated' : 'unallocated',
          accountGroup,
          bankAccount,
          txRef: bankTxRef,
          txDate,
          description: receiptDoc.reason,
          sourceType: 'ptc_approval',
          sourceVoucherNo: ptVoucherNo,
          sourcePtcVoucherNo: ptcVoucherNo,
          linkedVoucherNo: ptVoucherNo,
          linkedVoucherNos: [ptVoucherNo],
          orderCode,
          importedBy: actor.email,
          createdAt: nowIso,
          updatedAt: nowIso
        };
    tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, gdTxId, bankTxDoc);

    if (ptc.fundLabel) {
      const delta = computeFundLedgerDelta({ direction: 'IN', amount, statusColumnLabel: ptc.fundLabel });
      if (delta.fundKey) {
        const entryId = cleanOpsDocId(`FND_${ptVoucherNo}`, 80);
        tx.set(OPS_COLLECTIONS.FUND_LEDGERS, entryId, {
          ledgerEntryId: entryId,
          dataEnv,
          fundKey: delta.fundKey,
          fundLabel: delta.fundLabel,
          supplierCode: String(ptc.supplierCode || ''),
          direction: delta.direction,
          amount: delta.amount,
          signedDelta: delta.signedDelta,
          sourceType: 'ptc_approval',
          voucherNo: ptVoucherNo,
          bankTxId: gdTxId,
          orderCode,
          entryDate: txDate,
          note: receiptDoc.reason,
          createdBy: actor.email,
          createdAt: nowIso,
          updatedAt: nowIso
        });
      }
    }

    let updatedOrder = order;
    if (order) {
      const nextOrder = { ...order };
      const groupBit = ACCOUNT_GROUP_BITS[accountGroup] || 0;
      const prevMask = Math.max(0, Math.min(63, Math.floor(Number(order.confirmedAccountMask ?? order.accountMask) || 0)));
      const nextReceived = Math.max(0, Math.round(Number(order.actualReceived) || 0)) + amount;
      const refundPaid = Math.max(0, Math.round(Number(order.customerRefundPaid) || 0));
      const tr = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
      const netRec = Math.max(0, nextReceived - refundPaid);
      nextOrder.actualReceived = nextReceived;
      nextOrder.netCustomerReceived = netRec;
      nextOrder.remainingReceivable = Math.max(0, tr - netRec);
      nextOrder.customerRefundRequired = Math.max(0, nextReceived - tr);
      nextOrder.customerRefundRemaining = Math.max(0, netRec - tr);
      nextOrder.confirmedAccountMask = prevMask | groupBit;
      nextOrder.activePendingPtcNos = mergeActivePendingPtcNos(order.activePendingPtcNos, { remove: ptcVoucherNo });

      const items = await loadOrderItemsInTx(tx, env, nextOrder);
      if (items.length > 0) {
        nextOrder.status = deriveOrderStatusFromItems(nextOrder, items);
      } else if (nextOrder.status !== OPS_ITEM_STATUSES.CANCELLED && tr > 0 && netRec >= tr && nextOrder.customerRefundRemaining === 0) {
        nextOrder.status = OPS_ITEM_STATUSES.COMPLETED;
      }
      updatedOrder = await syncOrderAndIndexInTx(tx, env, nextOrder);
    }

    const orderSnap = toOrderFinanceSnapshot(updatedOrder, actor);
    if (recIdem && !recIdem.alreadyExists) {
      recIdem.commitClaim({
        voucherNo: ptVoucherNo,
        reconcileIdemKey,
        receiptVoucher: receiptDoc,
        pendingVoucher: updatedPtc
      });
    }
    if (idem && !idem.alreadyExists) {
      idem.commitClaim({
        reconcileIdemKey,
        evaluation: l1Eval,
        pendingVoucher: updatedPtc,
        receiptVoucher: receiptDoc,
        bankTransaction: bankTxDoc,
        order: orderSnap,
        carryForwardAdjustment: carryForward
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'approve_pending_receipt',
      entityType: 'voucher',
      entityId: ptcVoucherNo,
      dataEnv,
      detail: {
        ptcVoucherNo,
        ptVoucherNo,
        gdTxId,
        orderCode,
        amount,
        accountGroup,
        reconcileIdemKey,
        carryForwardToPeriod: carryForward?.targetOpenPeriodYm || ''
      }
    });

    return {
      idempotentReplay: false,
      reopenedExisting: false,
      holdPending: false,
      action: l1Eval.action,
      reconcileIdemKey,
      evaluation: l1Eval,
      pendingVoucher: updatedPtc,
      receiptVoucher: receiptDoc,
      bankTransaction: bankTxDoc,
      order: updatedOrder,
      orderSnapshot: orderSnap,
      carryForward
    };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    idempotentReplay: Boolean(txResult.idempotentReplay),
    reopenedExisting: Boolean(txResult.reopenedExisting),
    holdPending: Boolean(txResult.holdPending),
    action: txResult.action || 'ISSUE_RECEIPT',
    voucherNo: txResult.receiptVoucher?.voucherNo || '',
    reconcileIdemKey: txResult.reconcileIdemKey || '',
    evaluation: txResult.evaluation || null,
    message: txResult.evaluation?.message || '',
    pendingVoucher: txResult.pendingVoucher,
    receiptVoucher: txResult.receiptVoucher,
    bankTransaction: txResult.bankTransaction,
    order: txResult.orderSnapshot !== undefined ? txResult.orderSnapshot : toOrderFinanceSnapshot(txResult.order, actor),
    carryForwardAdjustment: txResult.carryForward
  }, 200, corsHeaders);
}

/**
 * v6.8.6 (#7, #28): "Chuyen sang don hang" from Pending Receipt (PTC) tab.
 * - Strict Accountant ONLY (403 ACCOUNTANT_ONLY_MUTATION + reason PERSONA_PREVIEW_READ_ONLY for Persona).
 * - Strict TIMESBK order existence lookup (0 auto-create, 0 fuzzy name match).
 * - Supports 100% full OR partial allocation while keeping 1 original PTC (tracks allocatedAmount / remainingAmount).
 * - Reuses ptc.linkedBankTxId (0 new GDxxxx created when linkedBankTxId exists).
 * - 2-Layer Idempotency: vreq_* inside TX before counter allocation + txalloc_* (txKey + orderCode).
 * - 2-Tier Overpayment Guard: returns 409 OVERPAYMENT_CONFIRMATION_REQUIRED unless confirmOverpayment === true.
 */
async function handleConvertPendingToOrder(env, saToken, actor, config, body, fetcher, corsHeaders) {
  if (!canActorMutateVouchers(actor)) {
    return forbiddenFinanceMutationResponse(
      actor,
      corsHeaders,
      'Chi Ke toan nghiep vu moi co quyen chuyen Phieu thu cho sang don hang.'
    );
  }

  const ptcVoucherNo = cleanOpsDocId(body?.ptcVoucherNo || body?.voucherNo || '', 64);
  if (!ptcVoucherNo) {
    return jsonResponse({ ok: false, error: 'MISSING_VOUCHER_NO', message: 'Thieu ma Phieu thu cho (PTC).' }, 400, corsHeaders);
  }

  const rawAllocations = Array.isArray(body?.allocations) && body.allocations.length
    ? body.allocations
    : (body?.orderCode ? [{ orderCode: body.orderCode, amount: body?.amount, reason: body?.reason }] : []);

  if (!rawAllocations.length) {
    return jsonResponse(
      { ok: false, error: 'ALLOCATIONS_REQUIRED', message: 'Can chon it nhat 1 ma don hang (TIMESBK...) de chuyen phieu.' },
      400,
      corsHeaders
    );
  }
  if (rawAllocations.length > OPS_CONSTANTS.MAX_RECONCILE_ORDERS_PER_CALL) {
    return jsonResponse(
      {
        ok: false,
        error: 'BATCH_LIMIT_EXCEEDED',
        maxOrdersPerCall: OPS_CONSTANTS.MAX_RECONCILE_ORDERS_PER_CALL,
        received: rawAllocations.length
      },
      400,
      corsHeaders
    );
  }

  const parsedLines = [];
  const seenOrderCodes = new Set();
  for (const item of rawAllocations) {
    const orderCode = cleanOpsDocId(item?.orderCode || '', 48).toUpperCase();
    if (!orderCode || !isStrictInternalOrderCode(orderCode)) {
      return jsonResponse(
        {
          ok: false,
          error: 'INVALID_ORDER_CODE',
          orderCode,
          message: 'Ma don hang phai la ma noi bo hop le (TIMESBK / TIMESTD / TIMESDVL...).'
        },
        400,
        corsHeaders
      );
    }
    if (seenOrderCodes.has(orderCode)) {
      return jsonResponse(
        {
          ok: false,
          error: 'DUPLICATE_ORDER_IN_ALLOCATIONS',
          orderCode,
          message: `Ma don hang ${orderCode} bi lap trong danh sach phan bo.`
        },
        400,
        corsHeaders
      );
    }
    seenOrderCodes.add(orderCode);
    const hasExplicitAmount = item?.amount !== undefined && item?.amount !== null && String(item.amount).trim() !== '';
    const amount = hasExplicitAmount ? Math.round(Number(item.amount) || 0) : null;
    if (hasExplicitAmount && (!Number.isSafeInteger(amount) || amount <= 0)) {
      return jsonResponse(
        { ok: false, error: 'INVALID_AMOUNT', orderCode, message: 'So tien phan bo cho moi don phai la so nguyen > 0.' },
        400,
        corsHeaders
      );
    }
    if (!hasExplicitAmount && rawAllocations.length > 1) {
      return jsonResponse(
        { ok: false, error: 'INVALID_AMOUNT', orderCode, message: 'Khi chia nhieu don, bat buoc nhap so tien cho tung don.' },
        400,
        corsHeaders
      );
    }
    parsedLines.push({
      orderCode,
      amount,
      reason: sanitizeOpsText(item?.reason || '', 300)
    });
  }

  const nowIso = new Date().toISOString();
  const txDate = normalizeIsoDate(body?.txDate || body?.voucherDate, nowIso);
  const note = sanitizeOpsText(body?.note || '', 500);
  const confirmOverpayment = body?.confirmOverpayment === true;
  const clientRequestId = sanitizeOpsText(body?.clientRequestId || body?.idempotencyKey || '', 120);

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const ptcDocName = fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, ptcVoucherNo);
    const orderDocNames = parsedLines.map((l) => fsDocName(env, OPS_COLLECTIONS.ORDERS, l.orderCode));
    const initialMap = await tx.batchGet([ptcDocName, ...orderDocNames]);

    const ptcSnap = initialMap.get(ptcDocName);
    if (!ptcSnap?.exists || !ptcSnap.data) {
      throw Object.assign(new Error('VOUCHER_NOT_FOUND'), { status: 404, code: 'VOUCHER_NOT_FOUND' });
    }
    const ptc = { ...ptcSnap.data, voucherNo: ptcSnap.data.voucherNo || ptcVoucherNo };
    if (normalizeVoucherType(ptc.voucherType) !== EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT) {
      throw Object.assign(new Error('NOT_PENDING_RECEIPT'), { status: 409, code: 'NOT_PENDING_RECEIPT' });
    }

    const dataEnv = ptc.dataEnv === 'live' ? 'live' : 'pilot';

    // Layer 1 Idempotency (vreq_*) checked BEFORE ptc.status or counter increments
    const idemKeyId = clientRequestId ? `vreq_${dataEnv}_${cleanOpsDocId(clientRequestId, 90)}` : '';
    const idem = idemKeyId
      ? await checkAndClaimIdempotencyInTx(tx, env, idemKeyId, () => ({
          action: 'convert_pending_to_order',
          dataEnv,
          ptcVoucherNo,
          actorEmail: actor.email,
          clientRequestId
        }))
      : null;
    if (idem?.alreadyExists) {
      let snap = null;
      try { snap = JSON.parse(idem.record?.responseSnapshotJson || 'null'); } catch {}
      return {
        idempotentReplay: true,
        ptc: snap?.ptc || snap?.pendingVoucher || ptc,
        createdVouchers: Array.isArray(snap?.createdVouchers) ? snap.createdVouchers : [],
        bankTransaction: snap?.bankTransaction || null,
        orders: Array.isArray(snap?.orders) ? snap.orders : [],
        carryForwards: Array.isArray(snap?.carryForwards) ? snap.carryForwards : []
      };
    }

    if (String(ptc.status || '').toLowerCase() !== 'pending') {
      throw Object.assign(new Error('PTC_ALREADY_PROCESSED'), { status: 409, code: 'PTC_ALREADY_PROCESSED' });
    }

    const ptcTotal = Math.max(0, Math.round(Number(ptc.amount) || 0));
    const ptcAllocatedBefore = Math.max(0, Math.round(Number(ptc.allocatedAmount) || 0));
    const ptcRemainingBefore = ptc.remainingAmount !== undefined && ptc.remainingAmount !== null
      ? Math.max(0, Math.round(Number(ptc.remainingAmount) || 0))
      : Math.max(0, ptcTotal - ptcAllocatedBefore);

    if (ptcRemainingBefore <= 0) {
      throw Object.assign(new Error('PTC_NO_REMAINING_AMOUNT'), { status: 409, code: 'PTC_NO_REMAINING_AMOUNT' });
    }

    const normalizedAllocations = parsedLines.map((l) => ({
      orderCode: l.orderCode,
      amount: l.amount === null ? ptcRemainingBefore : l.amount,
      reason: l.reason
    }));
    const batchTotal = normalizedAllocations.reduce((s, a) => s + a.amount, 0);
    if (batchTotal <= 0) {
      throw Object.assign(new Error('INVALID_AMOUNT'), { status: 400, code: 'INVALID_AMOUNT' });
    }
    if (batchTotal > ptcRemainingBefore) {
      throw Object.assign(
        new Error(`Tong phan bo (${batchTotal}) vuot qua so du con lai cua phieu cho (${ptcRemainingBefore}).`),
        {
          status: 409,
          code: 'ALLOCATION_EXCEEDS_PTC_REMAINING',
          payload: { ptcRemaining: ptcRemainingBefore, requestedTotal: batchTotal }
        }
      );
    }

    // Strict order lookup + 2-tier overpayment check
    const loadedEntries = [];
    for (const alloc of normalizedAllocations) {
      const ordSnap = initialMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, alloc.orderCode));
      if (!ordSnap?.exists || !ordSnap.data) {
        throw Object.assign(
          new Error(`Khong tim thay don hang ${alloc.orderCode} trong he thong (khong tu tao don moi).`),
          { status: 404, code: 'ORDER_NOT_FOUND', payload: { orderCode: alloc.orderCode } }
        );
      }
      const order = { ...ordSnap.data, orderCode: ordSnap.data.orderCode || alloc.orderCode };
      const ordEnv = order.dataEnv === 'live' ? 'live' : 'pilot';
      if (ordEnv !== dataEnv) {
        throw Object.assign(new Error('DATA_ENV_MISMATCH'), { status: 409, code: 'DATA_ENV_MISMATCH' });
      }
      if (order.isDeleted === true || order.status === 'deleted' || order.status === OPS_ITEM_STATUSES.CANCELLED) {
        throw Object.assign(
          new Error(`Don hang ${order.orderCode} da huy hoac da xoa, khong the gan phieu thu.`),
          { status: 409, code: 'ORDER_NOT_ELIGIBLE', payload: { orderCode: order.orderCode } }
        );
      }
      enforceOrderNotLocked(order);

      const tr = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
      const ar = Math.max(0, Math.round(Number(order.actualReceived) || 0));
      const refPaid = Math.max(0, Math.round(Number(order.customerRefundPaid) || 0));
      const netRec = Math.max(0, ar - refPaid);
      const orderRemaining = Math.max(0, tr - netRec);
      if (alloc.amount > orderRemaining && !confirmOverpayment) {
        throw Object.assign(
          new Error(`So tien gan (${alloc.amount}) vuot Con phai thu (${orderRemaining}) cua don ${order.orderCode}. Can xac nhan thu thua.`),
          {
            status: 409,
            code: 'OVERPAYMENT_CONFIRMATION_REQUIRED',
            payload: {
              orderCode: order.orderCode,
              remainingReceivable: orderRemaining,
              requestedAmount: alloc.amount,
              excessAmount: alloc.amount - orderRemaining
            }
          }
        );
      }
      loadedEntries.push({ alloc, order });
    }

    // Layer 2 Idempotency (txalloc_*) + Reuse existing linkedBankTxId (0 new GDxxxx!)
    const existingGdId = cleanOpsDocId(ptc.linkedBankTxId || ptc.bankTxId || '', 96);
    const txKey = String(ptc.bankTxKey || ptc.tier1RefKey || existingGdId || '').trim();
    const secondReads = [];
    const txAllocKeyByOrder = new Map();
    if (existingGdId) {
      secondReads.push(fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, existingGdId));
    }
    if (txKey) {
      for (const { alloc } of loadedEntries) {
        const k = buildTxAllocIdemKey(dataEnv, txKey, alloc.orderCode);
        if (k) {
          txAllocKeyByOrder.set(alloc.orderCode, k);
          secondReads.push(fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, k));
        }
      }
    }
    const secondMap = secondReads.length ? await tx.batchGet(secondReads) : new Map();

    for (const [ordCode, txAllocKey] of txAllocKeyByOrder.entries()) {
      const snap = secondMap.get(fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, txAllocKey));
      if (snap?.exists) {
        throw Object.assign(
          new Error(`Giao dich nay da duoc phan bo vao don ${ordCode} truoc do (chong lap phieu trung).`),
          { status: 409, code: 'DUPLICATE_TX_ORDER_ALLOCATION', payload: { orderCode: ordCode, txAllocKey } }
        );
      }
    }

    const existingGdSnap = existingGdId ? secondMap.get(fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, existingGdId)) : null;
    const existingGd = existingGdSnap?.exists && existingGdSnap.data ? existingGdSnap.data : null;
    const gdTxId = existingGdId || await allocatePaddedCounterInTx(tx, env, dataEnv, 'GD', { minDigits: 4, defaultStart: 1 });

    // Batch-allocate N PT numbers in ONE counter read-write starting at 1001
    const cfgPrefixPt = sanitizeCounterPrefix(config.financeLiveConfig?.voucherPrefixPt, 'PT');
    const ptNos = await allocateCounterBatchInTx(tx, env, dataEnv, cfgPrefixPt, loadedEntries.length, { defaultStart: 1001 });

    const accountGroup = resolveDefaultAccountGroup(
      body?.accountGroup || ptc.accountGroup || '',
      ptc.paymentMethod || 'bank_transfer'
    );
    const groupBit = ACCOUNT_GROUP_BITS[accountGroup] || 0;
    const bankAccount = sanitizeOpsText(body?.bankAccount || ptc.bankAccount || '', 160);
    const createdVouchers = [];
    const updatedOrderSnapshots = [];
    const carryForwards = [];
    const stamp = Date.now();
    const willExhaustPtc = Math.max(0, ptcTotal - (ptcAllocatedBefore + batchTotal)) === 0;

    for (let i = 0; i < loadedEntries.length; i++) {
      const { alloc, order } = loadedEntries[i];
      const ptNo = ptNos[i];
      const tr = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
      const actualReceivedBefore = Math.max(0, Math.round(Number(order.actualReceived) || 0));
      const refundPaid = Math.max(0, Math.round(Number(order.customerRefundPaid) || 0));
      const actualReceivedAfter = actualReceivedBefore + alloc.amount;
      const netRecAfter = Math.max(0, actualReceivedAfter - refundPaid);
      const remainingReceivableAfter = Math.max(0, tr - netRecAfter);
      const customerRefundRequired = Math.max(0, actualReceivedAfter - tr);
      const customerRefundRemaining = Math.max(0, netRecAfter - tr);

      const carryForward = await recordCarryForwardIfClosedInTx(tx, env, {
        dataEnv,
        voucherDate: txDate,
        sourceVoucherNo: ptNo,
        voucherType: VOUCHER_TYPES.RECEIPT,
        amount: alloc.amount,
        signedAmount: alloc.amount,
        businessCategory: ptc.businessCategory || BUSINESS_CATEGORIES.ORDER_RECEIPT,
        orderCode: order.orderCode,
        reason: alloc.reason || `Thanh toan cho don hang ${order.orderCode}`,
        actor,
        nowIso
      });
      if (carryForward) carryForwards.push(carryForward);

      const payerName = sanitizeOpsText(
        ptc.payerName || ptc.partyName || order.guestRepName || order.ctvName || '',
        160
      );
      const receiptDoc = {
        voucherNo: ptNo,
        voucherType: VOUCHER_TYPES.RECEIPT,
        voucherScope: VOUCHER_SCOPES.ORDER_PAYMENT,
        businessCategory: ptc.businessCategory || BUSINESS_CATEGORIES.ORDER_RECEIPT,
        accountGroup,
        accountingImpact: ACCOUNTING_IMPACTS.CASH_ONLY,
        dataEnv,
        orderCode: order.orderCode,
        orderGuestRepName: String(order.guestRepName || ''),
        salesEmail: String(order.salesEmail || ''),
        branch: String(order.branch || ptc.branch || actor.branch || ''),
        fundLabel: String(ptc.fundLabel || ''),
        supplierCode: String(ptc.supplierCode || ''),
        sourcePtcVoucherNo: ptcVoucherNo,
        bankTxId: gdTxId,
        linkedBankTxId: gdTxId,
        bankTxKey: txKey,
        orderTotalReceivableAtIssue: tr,
        actualReceivedBefore,
        actualReceivedAfter,
        remainingReceivableAfter,
        amount: alloc.amount,
        signedAmount: alloc.amount,
        partyName: payerName,
        payerName,
        receiverName: '',
        reason: alloc.reason || `Thanh toán cho đơn hàng ${order.orderCode}`,
        paymentMethod: ptc.paymentMethod || 'bank_transfer',
        bankAccount,
        voucherDate: txDate,
        txDate,
        note: note || String(ptc.note || ''),
        status: 'active',
        exportablePdf: true,
        appliedToOrderCash: true,
        overpaymentConfirmed: Boolean(confirmOverpayment && customerRefundRemaining > 0),
        isCarryForwardAdjustment: Boolean(carryForward),
        carryForwardFromPeriod: carryForward?.sourcePeriodYm || '',
        carryForwardToPeriod: carryForward?.targetOpenPeriodYm || '',
        createdBy: actor.email,
        createdByName: actor.name,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, ptNo, receiptDoc);
      createdVouchers.push(receiptDoc);

      const allocId = cleanOpsDocId(`alloc_${gdTxId}_${order.orderCode}_${stamp}_${i}`, 120);
      tx.set(OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, allocId, {
        allocationId: allocId,
        txId: gdTxId,
        voucherNo: ptNo,
        sourcePtcVoucherNo: ptcVoucherNo,
        orderCode: order.orderCode,
        dataEnv,
        direction: 'IN',
        amount: alloc.amount,
        status: ALLOCATION_STATUSES.ACTIVE,
        accountGroup,
        bankAccount,
        txDate,
        note: note || `Chuyen tu ${ptcVoucherNo}`,
        allocatedBy: actor.email,
        allocatedAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso
      });

      const txAllocKey = txAllocKeyByOrder.get(order.orderCode);
      if (txAllocKey) {
        tx.set(OPS_COLLECTIONS.IDEMPOTENCY, txAllocKey, {
          idempotencyKey: txAllocKey,
          action: 'tx_order_allocation',
          dataEnv,
          txKey,
          txId: gdTxId,
          orderCode: order.orderCode,
          voucherNo: ptNo,
          sourcePtcVoucherNo: ptcVoucherNo,
          amount: alloc.amount,
          createdBy: actor.email,
          createdAt: nowIso
        });
      }

      const nextOrder = { ...order };
      const prevMask = Math.max(0, Math.min(63, Math.floor(Number(order.confirmedAccountMask ?? order.accountMask) || 0)));
      nextOrder.actualReceived = actualReceivedAfter;
      nextOrder.netCustomerReceived = netRecAfter;
      nextOrder.remainingReceivable = remainingReceivableAfter;
      nextOrder.customerRefundRequired = customerRefundRequired;
      nextOrder.customerRefundRemaining = customerRefundRemaining;
      nextOrder.confirmedAccountMask = prevMask | groupBit;
      if (willExhaustPtc) {
        nextOrder.activePendingPtcNos = mergeActivePendingPtcNos(order.activePendingPtcNos, { remove: ptcVoucherNo });
      }

      const items = await loadOrderItemsInTx(tx, env, nextOrder);
      if (items.length > 0) {
        const fin = computeOrderNetAndProfit(nextOrder, items);
        nextOrder.netCustomerReceived = fin.netCustomerReceived;
        nextOrder.remainingReceivable = fin.remainingReceivable;
        nextOrder.customerRefundRequired = fin.customerRefundRequired;
        nextOrder.customerRefundRemaining = fin.customerRefundRemaining;
        nextOrder.status = deriveOrderStatusFromItems(nextOrder, items);
      } else if (nextOrder.status !== OPS_ITEM_STATUSES.CANCELLED && tr > 0 && netRecAfter >= tr && customerRefundRemaining === 0) {
        nextOrder.status = OPS_ITEM_STATUSES.COMPLETED;
      }

      const syncedOrder = await syncOrderAndIndexInTx(tx, env, nextOrder);
      updatedOrderSnapshots.push(toOrderFinanceSnapshot(syncedOrder, actor));
    }

    // Update existing GDxxxx (or create 1 if PTC was manual with no linkedBankTxId)
    const gdTotalAmt = existingGd ? Math.max(0, Math.round(Number(existingGd.amount) || ptcTotal)) : ptcTotal;
    const prevGdAllocated = existingGd ? Math.max(0, Math.round(Number(existingGd.allocatedAmount) || 0)) : 0;
    const nextGdAllocated = Math.min(gdTotalAmt, prevGdAllocated + batchTotal);
    const nextGdRemaining = Math.max(0, gdTotalAmt - nextGdAllocated);
    const prevGdLinkedNos = Array.isArray(existingGd?.linkedVoucherNos) ? existingGd.linkedVoucherNos : [];
    const nextGdLinkedNos = Array.from(new Set([...prevGdLinkedNos, ...ptNos]));
    const prevGdOrders = Array.isArray(existingGd?.allocatedOrderCodes) ? existingGd.allocatedOrderCodes : [];
    const nextGdOrders = Array.from(new Set([...prevGdOrders, ...loadedEntries.map((e) => e.order.orderCode)]));

    const bankTxDoc = existingGd
      ? {
          ...existingGd,
          txId: gdTxId,
          canonicalTxCode: existingGd.canonicalTxCode || gdTxId,
          allocatedAmount: nextGdAllocated,
          remainingAmount: nextGdRemaining,
          status: nextGdRemaining === 0 ? 'allocated' : 'partial',
          linkedVoucherNo: ptNos[ptNos.length - 1] || existingGd.linkedVoucherNo || '',
          linkedVoucherNos: nextGdLinkedNos,
          allocatedOrderCodes: nextGdOrders,
          orderCode: existingGd.orderCode || loadedEntries[0].order.orderCode,
          updatedAt: nowIso
        }
      : {
          txId: gdTxId,
          canonicalTxCode: gdTxId,
          dataEnv,
          direction: 'IN',
          amount: ptcTotal,
          allocatedAmount: nextGdAllocated,
          remainingAmount: nextGdRemaining,
          status: nextGdRemaining === 0 ? 'allocated' : 'partial',
          accountGroup,
          bankAccount,
          txRef: sanitizeOpsText(body?.bankTxRef || ptc.bankTxRef || '', 120),
          txDate,
          description: String(ptc.reason || `Chuyen tu ${ptcVoucherNo}`),
          sourceType: 'ptc_conversion',
          sourcePtcVoucherNo: ptcVoucherNo,
          linkedPtcVoucherNo: ptcVoucherNo,
          linkedVoucherNo: ptNos[ptNos.length - 1] || '',
          linkedVoucherNos: nextGdLinkedNos,
          allocatedOrderCodes: nextGdOrders,
          orderCode: loadedEntries[0].order.orderCode,
          importedBy: actor.email,
          createdAt: nowIso,
          updatedAt: nowIso
        };
    tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, gdTxId, bankTxDoc);

    // Keep 1 original PTC tracking allocatedAmount / remainingAmount (no child PTCs!)
    const nextPtcAllocated = ptcAllocatedBefore + batchTotal;
    const nextPtcRemaining = Math.max(0, ptcTotal - nextPtcAllocated);
    const nextPtcStatus = nextPtcRemaining === 0 ? 'approved' : 'pending';
    const prevApprovedNos = Array.isArray(ptc.approvedVoucherNos)
      ? ptc.approvedVoucherNos
      : (ptc.approvedVoucherNo ? [ptc.approvedVoucherNo] : []);
    const nextApprovedNos = [...prevApprovedNos, ...ptNos];

    const updatedPtc = {
      ...ptc,
      status: nextPtcStatus,
      exportablePdf: false,
      allocatedAmount: nextPtcAllocated,
      remainingAmount: nextPtcRemaining,
      approvedVoucherNo: nextApprovedNos[nextApprovedNos.length - 1] || '',
      approvedVoucherNos: nextApprovedNos,
      linkedBankTxId: gdTxId,
      bankTxId: gdTxId,
      ...(nextPtcStatus === 'approved'
        ? { approvedBy: actor.email, approvedByName: actor.name, approvedAt: nowIso }
        : {}),
      updatedBy: actor.email,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, ptcVoucherNo, updatedPtc);

    if (idem && !idem.alreadyExists) {
      idem.commitClaim({
        ptc: updatedPtc,
        pendingVoucher: updatedPtc,
        createdVouchers,
        bankTransaction: bankTxDoc,
        orders: updatedOrderSnapshots,
        carryForwards
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'convert_pending_to_order',
      entityType: 'voucher',
      entityId: ptcVoucherNo,
      dataEnv,
      detail: {
        ptcVoucherNo,
        gdTxId,
        reusedExistingGd: Boolean(existingGd),
        createdPtNos: ptNos,
        allocations: normalizedAllocations.map((a) => ({ orderCode: a.orderCode, amount: a.amount })),
        batchTotal,
        nextPtcRemaining,
        nextPtcStatus,
        confirmOverpayment
      }
    });

    return {
      idempotentReplay: false,
      ptc: updatedPtc,
      createdVouchers,
      bankTransaction: bankTxDoc,
      orders: updatedOrderSnapshots,
      carryForwards
    };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    idempotentReplay: Boolean(txResult.idempotentReplay),
    ptc: txResult.ptc,
    pendingVoucher: txResult.ptc,
    createdVouchers: txResult.createdVouchers,
    receiptVouchers: txResult.createdVouchers,
    receiptVoucher: txResult.createdVouchers[0] || null,
    bankTransaction: txResult.bankTransaction,
    orders: txResult.orders,
    order: txResult.orders[0] || null,
    carryForwardAdjustments: txResult.carryForwards
  }, 200, corsHeaders);
}

async function handleCreateFundTransfer(env, saToken, actor, config, body, fetcher, corsHeaders) {
  if (!canActorMutateVouchers(actor)) {
    return forbiddenFinanceMutationResponse(
      actor,
      corsHeaders,
      'Chi Ke toan nghiep vu moi co quyen lap phieu chuyen quy / tat toan thu ho - ung ho (CQ).'
    );
  }

  const raw = (body?.transfer && typeof body.transfer === 'object')
    ? body.transfer
    : ((body?.voucher && typeof body.voucher === 'object') ? body.voucher : (body || {}));
  const amount = Math.round(Number(raw.amount) || 0);
  if (!Number.isFinite(amount) || amount <= 0) {
    return jsonResponse({ ok: false, error: 'INVALID_AMOUNT', message: 'So tien chuyen quy phai lon hon 0.' }, 400, corsHeaders);
  }

  const fromAccountGroup = normalizeAccountGroup(raw.fromAccountGroup || '');
  const toAccountGroup = normalizeAccountGroup(raw.toAccountGroup || '');
  if (!fromAccountGroup || !toAccountGroup) {
    return jsonResponse(
      { ok: false, error: 'ACCOUNT_GROUPS_REQUIRED', message: 'Bat buoc chon Nguon tien (fromAccountGroup) va Dich tien (toAccountGroup).' },
      400,
      corsHeaders
    );
  }

  const rawCat = String(raw.businessCategory || '').trim().toUpperCase();
  const businessCategory = TRANSFER_CATEGORIES.has(rawCat) ? rawCat : BUSINESS_CATEGORIES.INTERNAL_FUND_MOVE;
  const refVoucherNo = cleanOpsDocId(raw.refVoucherNo || '', 64);
  const bankTxId = cleanOpsDocId(raw.bankTxId || raw.linkedTxId || body?.bankTxId || body?.linkedTxId || '', 96);
  const fromBankAccount = sanitizeOpsText(raw.fromBankAccount || '', 160);
  const toBankAccount = sanitizeOpsText(raw.toBankAccount || '', 160);
  const partyName = sanitizeOpsText(raw.partyName || '', 160);
  const reason = sanitizeOpsText(raw.reason || raw.description || 'Chuyen quy noi bo / tat toan thu ho - ung ho', 500);
  const note = sanitizeOpsText(raw.note || '', 500);
  const nowIso = new Date().toISOString();
  const voucherDate = normalizeIsoDate(raw.voucherDate, nowIso);
  const dataEnv = raw.dataEnv === 'live' ? 'live' : (raw.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    let refVoucher = null;
    if (refVoucherNo) {
      const refName = fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, refVoucherNo);
      const refMap = await tx.batchGet([refName]);
      const refSnap = refMap.get(refName);
      if (refSnap?.exists && refSnap.data) {
        refVoucher = refSnap.data;
      }
    }

    const voucherNo = await allocatePaddedCounterInTx(tx, env, dataEnv, 'CQ', { minDigits: 4, defaultStart: 1 });
    const cqDoc = {
      voucherNo,
      voucherType: EXTENDED_VOUCHER_TYPES.FUND_TRANSFER,
      voucherScope: 'fund_transfer',
      businessCategory,
      accountingImpact: ACCOUNTING_IMPACTS.CASH_ONLY,
      excludeFromRevenueAndExpense: true,
      dataEnv,
      orderCode: '',
      fromAccountGroup,
      toAccountGroup,
      accountGroup: fromAccountGroup,
      fromBankAccount,
      toBankAccount,
      refVoucherNo,
      bankTxId,
      amount,
      signedAmount: 0,
      partyName,
      reason,
      voucherDate,
      note,
      branch: String(actor.branch || ''),
      status: 'active',
      appliedToOrderCash: false,
      createdBy: actor.email,
      createdByName: actor.name,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, voucherNo, cqDoc);

    if (refVoucher && refVoucherNo) {
      tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, refVoucherNo, {
        ...refVoucher,
        settledByTransferNo: voucherNo,
        settlementStatus: 'settled',
        settledAt: nowIso,
        updatedAt: nowIso
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'voucher_create_fund_transfer',
      entityType: 'voucher',
      entityId: voucherNo,
      dataEnv,
      detail: {
        voucherNo,
        businessCategory,
        fromAccountGroup,
        toAccountGroup,
        refVoucherNo,
        bankTxId,
        amount
      }
    });

    return { voucherNo, voucher: cqDoc };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    voucherNo: txResult.voucherNo,
    voucher: txResult.voucher
  }, 200, corsHeaders);
}

async function handleCreateAdjustmentVoucher(env, saToken, actor, config, body, fetcher, corsHeaders) {
  if (!canActorMutateVouchers(actor)) {
    return forbiddenFinanceMutationResponse(
      actor,
      corsHeaders,
      'Chi Ke toan nghiep vu moi co quyen lap phieu dieu chinh (Founder chi xem).'
    );
  }

  const raw = (body?.adjustment && typeof body.adjustment === 'object') ? body.adjustment : (body || {});
  const rawImpact = String(raw.accountingImpact || '').trim().toUpperCase();
  if (rawImpact && !VALID_IMPACTS.has(rawImpact)) {
    return jsonResponse(
      { ok: false, error: 'INVALID_ACCOUNTING_IMPACT', message: 'accountingImpact phai la CASH_ONLY, REVENUE_ADJUST hoac COST_ADJUST.' },
      400,
      corsHeaders
    );
  }
  const accountingImpact = normalizeAccountingImpact(VOUCHER_TYPES.ADJUSTMENT, rawImpact || ACCOUNTING_IMPACTS.CASH_ONLY);

  const signedAmount = Math.round(Number(raw.signedAmount ?? raw.amount) || 0);
  if (!Number.isFinite(signedAmount) || signedAmount === 0) {
    return jsonResponse(
      { ok: false, error: 'INVALID_AMOUNT', message: 'signedAmount cua phieu dieu chinh phai khac 0.' },
      400,
      corsHeaders
    );
  }

  const reason = sanitizeOpsText(raw.reason || raw.description || '', 500);
  if (reason.length < 3) {
    return jsonResponse(
      { ok: false, error: 'REASON_REQUIRED', message: 'Bat buoc nhap ly do dieu chinh (toi thieu 3 ky tu).' },
      400,
      corsHeaders
    );
  }

  const orderCode = cleanOpsDocId(raw.orderCode || body?.orderCode || '').toUpperCase();
  const refVoucherNo = cleanOpsDocId(raw.refVoucherNo || '');
  const nowIso = new Date().toISOString();
  const voucherDate = normalizeIsoDate(raw.voucherDate, nowIso);
  const partyName = sanitizeOpsText(raw.partyName || '', 160);
  const note = sanitizeOpsText(raw.note || '', 500);
  const clientRequestId = sanitizeOpsText(
    raw.clientRequestId || body?.clientRequestId || raw.idempotencyKey || body?.idempotencyKey || '',
    120
  );

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    let order = null;
    if (orderCode) {
      const ordDocName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
      const ordMap = await tx.batchGet([ordDocName]);
      const ordSnap = ordMap.get(ordDocName);
      if (!ordSnap?.exists || !ordSnap.data) {
        throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
      }
      order = { ...ordSnap.data, orderCode: ordSnap.data.orderCode || orderCode };
    }

    const dataEnv = order
      ? (order.dataEnv === 'live' ? 'live' : 'pilot')
      : (raw.dataEnv === 'live' ? 'live' : (raw.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv));

    const idemKeyId = clientRequestId ? `vreq_${dataEnv}_${cleanOpsDocId(clientRequestId, 90)}` : '';
    const idem = idemKeyId
      ? await checkAndClaimIdempotencyInTx(tx, env, idemKeyId, () => ({
          action: 'create_adjustment',
          dataEnv,
          actorEmail: actor.email,
          clientRequestId
        }))
      : null;
    if (idem?.alreadyExists) {
      let snap = null;
      try { snap = JSON.parse(idem.record?.responseSnapshotJson || 'null'); } catch {}
      return {
        idempotentReplay: true,
        voucherNo: snap?.voucherNo || '',
        voucher: snap?.voucher || null,
        carryForward: snap?.carryForwardAdjustment || null
      };
    }

    if (order) {
      enforceOrderNotLocked(order);
    }

    const [voucherNo] = await allocateCounterBatchInTx(tx, env, dataEnv, 'ADJ', 1, { defaultStart: 1001 });
    const carryForward = await recordCarryForwardIfClosedInTx(tx, env, {
      dataEnv,
      voucherDate,
      sourceVoucherNo: voucherNo,
      voucherType: VOUCHER_TYPES.ADJUSTMENT,
      amount: Math.abs(signedAmount),
      signedAmount,
      businessCategory: accountingImpact,
      orderCode: order ? order.orderCode : '',
      reason,
      actor,
      nowIso
    });

    const voucherDoc = {
      voucherNo,
      voucherType: VOUCHER_TYPES.ADJUSTMENT,
      accountingImpact,
      dataEnv,
      orderCode: order ? order.orderCode : '',
      orderGuestRepName: order ? String(order.guestRepName || '') : '',
      salesEmail: order ? String(order.salesEmail || '') : '',
      branch: order ? String(order.branch || '') : String(actor.branch || ''),
      amount: Math.abs(signedAmount),
      signedAmount,
      refVoucherNo,
      partyName: partyName || (order ? sanitizeOpsText(order.guestRepName || '', 160) : ''),
      reason,
      voucherDate,
      note,
      status: 'active',
      appliedToOrderCash: false,
      isCarryForwardAdjustment: Boolean(carryForward),
      carryForwardFromPeriod: carryForward?.sourcePeriodYm || '',
      carryForwardToPeriod: carryForward?.targetOpenPeriodYm || '',
      createdBy: actor.email,
      createdByName: actor.name,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, voucherNo, voucherDoc);

    appendOpsAuditInTx(tx, {
      actor,
      action: 'voucher_create_adjustment',
      entityType: 'voucher',
      entityId: voucherNo,
      dataEnv,
      detail: {
        accountingImpact,
        signedAmount,
        orderCode: voucherDoc.orderCode,
        refVoucherNo,
        reason,
        carryForwardToPeriod: carryForward?.targetOpenPeriodYm || ''
      }
    });

    if (idem && !idem.alreadyExists) {
      idem.commitClaim({
        voucherNo,
        voucher: voucherDoc,
        carryForwardAdjustment: carryForward
      });
    }

    return { idempotentReplay: false, voucherNo, voucher: voucherDoc, carryForward };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    idempotentReplay: Boolean(txResult.idempotentReplay),
    voucherNo: txResult.voucherNo,
    voucher: txResult.voucher,
    carryForwardAdjustment: txResult.carryForward
  }, 200, corsHeaders);
}

async function handleVoidVoucher(env, saToken, actor, config, body, fetcher, corsHeaders) {
  if (!canActorMutateVouchers(actor)) {
    return forbiddenFinanceMutationResponse(
      actor,
      corsHeaders,
      'Chi Ke toan nghiep vu moi co quyen huy phieu thu cho (PTC) hoac chung tu.'
    );
  }

  const voucherNo = cleanOpsDocId(body?.voucherNo || body?.ptcVoucherNo || '', 64);
  if (!voucherNo) {
    return jsonResponse({ ok: false, error: 'MISSING_VOUCHER_NO', message: 'Thieu ma phieu can huy.' }, 400, corsHeaders);
  }
  const voidReason = sanitizeOpsText(body?.reason || body?.note || '', 400);
  const nowIso = new Date().toISOString();

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const vDocName = fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, voucherNo);
    const vMap = await tx.batchGet([vDocName]);
    const vSnap = vMap.get(vDocName);
    if (!vSnap?.exists || !vSnap.data) {
      throw Object.assign(new Error('VOUCHER_NOT_FOUND'), { status: 404, code: 'VOUCHER_NOT_FOUND' });
    }
    const existing = { ...vSnap.data, voucherNo: vSnap.data.voucherNo || voucherNo };
    const vt = normalizeVoucherType(existing.voucherType);
    const dataEnv = existing.dataEnv === 'live' ? 'live' : 'pilot';

    if (String(existing.status || '').toLowerCase() === 'voided') {
      return { alreadyVoided: true, voucher: { ...existing, exportablePdf: false }, orders: [] };
    }

    const candidateOrderCodes = new Set();
    const primaryOrderCode = cleanOpsDocId(existing.orderCode || '', 48).toUpperCase();
    if (primaryOrderCode) candidateOrderCodes.add(primaryOrderCode);
    if (Array.isArray(existing.suggestedOrderCodes)) {
      for (const c of existing.suggestedOrderCodes) {
        const clean = cleanOpsDocId(c || '', 48).toUpperCase();
        if (clean) candidateOrderCodes.add(clean);
      }
    }

    const orderCodes = Array.from(candidateOrderCodes);
    const updatedOrders = [];
    if (vt === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT && orderCodes.length > 0) {
      const ordSnapMap = await tx.batchGet(orderCodes.map((c) => fsDocName(env, OPS_COLLECTIONS.ORDERS, c)));
      for (const c of orderCodes) {
        const oSnap = ordSnapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, c));
        if (!oSnap?.exists || !oSnap.data) continue;
        const ord = { ...oSnap.data, orderCode: oSnap.data.orderCode || c };
        const nextPtcNos = mergeActivePendingPtcNos(ord.activePendingPtcNos, { remove: voucherNo });
        const synced = await syncOrderAndIndexInTx(tx, env, { ...ord, activePendingPtcNos: nextPtcNos });
        updatedOrders.push(toOrderFinanceSnapshot(synced, actor));
      }
    }

    const voidedVoucher = {
      ...existing,
      status: 'voided',
      exportablePdf: false,
      voidReason,
      voidedBy: actor.email,
      voidedByName: actor.name,
      voidedAt: nowIso,
      updatedBy: actor.email,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, voucherNo, voidedVoucher);

    appendOpsAuditInTx(tx, {
      actor,
      action: vt === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT ? 'cancel_pending_receipt' : 'voucher_void',
      entityType: 'voucher',
      entityId: voucherNo,
      dataEnv,
      detail: {
        voucherNo,
        voucherType: vt,
        orderCodes,
        voidReason
      }
    });

    return { alreadyVoided: false, voucher: voidedVoucher, orders: updatedOrders };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    alreadyVoided: Boolean(txResult.alreadyVoided),
    voucherNo,
    voucher: txResult.voucher,
    orders: txResult.orders,
    order: txResult.orders[0] || null
  }, 200, corsHeaders);
}

/**
 * 100% READ-ONLY PDF payload fetcher: ZERO Firestore writes, ZERO mutation to actualReceived/actualPaid.
 * Backdoor #3 guard: hard 403 VOUCHER_FORBIDDEN for Sales requesting PC/CQ/COST_ADJUST/operating_expense PDF;
 * strips actualPaid from order snapshot for Sales.
 */
async function handleGetPdfData(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const voucherNo = cleanOpsDocId(body?.voucherNo || body?.id || '');
  if (!voucherNo) {
    return jsonResponse(
      { ok: false, error: 'MISSING_VOUCHER_NO', message: 'Thieu so phieu (voucherNo).' },
      400,
      corsHeaders
    );
  }

  const voucherSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.VOUCHERS_CASH, voucherNo, fetcher);
  if (!voucherSnap?.data) {
    return jsonResponse(
      { ok: false, error: 'VOUCHER_NOT_FOUND', message: `Khong tim thay phieu ${voucherNo}.` },
      404,
      corsHeaders
    );
  }

  const voucher = { ...voucherSnap.data, voucherNo: voucherSnap.data.voucherNo || voucherNo };
  const vt = normalizeVoucherType(voucher.voucherType);
  if (!canActorSeeActualPaid(actor) && isPaymentSensitiveVoucher(voucher)) {
    return jsonResponse(
      {
        ok: false,
        error: 'VOUCHER_FORBIDDEN',
        message: 'Vai tro Sales khong co quyen xem hoac in phieu chi (PC), chuyen quy (CQ) hoac dieu chinh gia von.'
      },
      403,
      corsHeaders
    );
  }

  const staffBranchByEmail = await loadStaffBranchByEmailMap(env, saToken, actor, fetcher);
  const scopeOpts = staffBranchByEmail ? { staffBranchByEmail } : {};

  let orderObj = null;
  if (voucher.orderCode) {
    const orderCode = cleanOpsDocId(voucher.orderCode).toUpperCase();
    const orderSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.ORDERS, orderCode, fetcher).catch(() => null);
    if (orderSnap?.data) {
      orderObj = { ...orderSnap.data, orderCode: orderSnap.data.orderCode || orderCode };
      if (!canActorViewOrder(actor, orderObj, scopeOpts)) {
        return jsonResponse(
          { ok: false, error: 'FORBIDDEN', message: 'Ban khong co quyen xuat phieu cua don hang nay.' },
          403,
          corsHeaders
        );
      }
    } else if (!canActorViewVoucher(actor, voucher, scopeOpts)) {
      return jsonResponse({ ok: false, error: 'FORBIDDEN' }, 403, corsHeaders);
    }
  } else if (!canActorViewVoucher(actor, voucher, scopeOpts)) {
    return jsonResponse({ ok: false, error: 'FORBIDDEN' }, 403, corsHeaders);
  }

  if (!computeVoucherExportablePdf({ ...voucher, voucherType: vt })) {
    return jsonResponse(
      {
        ok: false,
        error: 'VOUCHER_NOT_EXPORTABLE',
        exportablePdf: false,
        voucherNo: voucher.voucherNo,
        voucherType: vt,
        status: String(voucher.status || ''),
        message: 'Phiếu thu chờ (PTC), phiếu chưa xác nhận hoặc phiếu đã hủy không được phép xuất PDF.'
      },
      409,
      corsHeaders
    );
  }

  const fundAccountGroup = resolveCanonicalFundAccountGroup(
    voucher.fundAccountGroup || voucher.accountGroup || '',
    voucher.paymentMethod || ''
  );
  const paymentMethodDisplay = formatPaymentMethodVi(
    voucher.paymentMethod || '',
    fundAccountGroup,
    voucher.bankAccount || ''
  );

  if (vt === VOUCHER_TYPES.RECEIPT) {
    const rawReceiptPdf = sanitizeReceiptPdfPayload(voucher, orderObj, {
      companyName: 'CÔNG TY TNHH DU LỊCH TIMES TRAVEL',
      address: 'Hà Nội · Đà Nẵng · Phú Thọ',
      hotline: '0348.191.188',
      website: 'https://ctv.timestravel.vn'
    });
    const receiptPdf = {
      ...rawReceiptPdf,
      paymentMethod: paymentMethodDisplay,
      paymentMethodLabel: paymentMethodDisplay,
      fundAccountGroup
    };
    const safeVoucher = {
      voucherNo: receiptPdf.voucherNo,
      voucherType: receiptPdf.voucherType,
      voucherDate: receiptPdf.receiptDate,
      receiptDate: receiptPdf.receiptDate,
      dataEnv: voucher.dataEnv === 'live' ? 'live' : 'pilot',
      orderCode: receiptPdf.orderCode,
      partyName: receiptPdf.payerName,
      payerName: receiptPdf.payerName,
      paymentMethod: paymentMethodDisplay,
      paymentMethodLabel: paymentMethodDisplay,
      fundAccountGroup,
      amount: receiptPdf.amount,
      amountInWords: receiptPdf.amountInWords,
      reason: receiptPdf.reason,
      remainingReceivableAfter: receiptPdf.remainingReceivableAfter,
      remainingLabel: receiptPdf.remainingLabel,
      orderTotalReceivable: receiptPdf.orderTotalReceivable,
      isSnapshotRemaining: receiptPdf.isSnapshotRemaining,
      createdByName: receiptPdf.issuedByName,
      issuedByName: receiptPdf.issuedByName,
      vatDisclaimer: receiptPdf.vatDisclaimer,
      status: String(voucher.status || 'active'),
      exportablePdf: true
    };
    const safeOrder = orderObj
      ? {
          orderCode: String(orderObj.orderCode || ''),
          guestRepName: String(orderObj.guestRepName || ''),
          guestPhone: String(orderObj.guestPhone || ''),
          primaryServiceName: String(orderObj.primaryServiceName || ''),
          checkIn: String(orderObj.checkIn || ''),
          checkOut: String(orderObj.checkOut || ''),
          totalReceivable: receiptPdf.orderTotalReceivable,
          remainingReceivable: receiptPdf.remainingReceivableAfter
        }
      : null;
    return jsonResponse({
      ok: true,
      readOnly: true,
      exportablePdf: true,
      voucher: safeVoucher,
      receiptPdf,
      remainingReceivableAfter: receiptPdf.remainingReceivableAfter,
      order: safeOrder,
      companyProfile: {
        name: 'CONG TY TNHH DU LICH TIMES TRAVEL',
        displayName: receiptPdf.brand.companyName,
        shortName: 'Times Travel',
        address: receiptPdf.brand.address,
        hotline: receiptPdf.brand.hotline,
        website: receiptPdf.brand.website,
        disclaimer: receiptPdf.vatDisclaimer,
        vatDisclaimer: receiptPdf.vatDisclaimer
      },
      financeLiveConfig: {
        voucherPrefixPt: config.financeLiveConfig?.voucherPrefixPt || 'PT',
        voucherPrefixPc: config.financeLiveConfig?.voucherPrefixPc || 'PC'
      }
    }, 200, corsHeaders);
  }

  return jsonResponse({
    ok: true,
    readOnly: true,
    exportablePdf: true,
    voucher: {
      ...voucher,
      paymentMethod: paymentMethodDisplay,
      paymentMethodLabel: paymentMethodDisplay,
      fundAccountGroup,
      exportablePdf: true
    },
    order: toOrderFinanceSnapshot(orderObj, actor),
    companyProfile: {
      name: 'CONG TY TNHH DU LICH TIMES TRAVEL',
      displayName: 'Công ty TNHH Du lịch Times Travel',
      shortName: 'Times Travel',
      disclaimer: 'Xuất phiếu không thực hiện thu/chi tiền.'
    },
    financeLiveConfig: {
      voucherPrefixPt: config.financeLiveConfig?.voucherPrefixPt || 'PT',
      voucherPrefixPc: config.financeLiveConfig?.voucherPrefixPc || 'PC'
    }
  }, 200, corsHeaders);
}

function resolveClosureDateRange(closureType, periodKey, bodyFrom, bodyTo) {
  const fromDirect = /^(\d{4}-\d{2}-\d{2})/.exec(String(bodyFrom || '').trim());
  const toDirect = /^(\d{4}-\d{2}-\d{2})/.exec(String(bodyTo || '').trim());
  if (fromDirect && toDirect) {
    return fromDirect[1] <= toDirect[1]
      ? { fromDate: fromDirect[1], toDate: toDirect[1] }
      : { fromDate: toDirect[1], toDate: fromDirect[1] };
  }
  const dayM = /^(\d{4}-\d{2}-\d{2})$/.exec(periodKey);
  if (dayM) return { fromDate: dayM[1], toDate: dayM[1] };
  const ymM = /^(\d{4})-(\d{2})$/.exec(periodKey);
  if (ymM) {
    const y = Number(ymM[1]);
    const m = Number(ymM[2]);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return {
      fromDate: `${ymM[1]}-${ymM[2]}-01`,
      toDate: `${ymM[1]}-${ymM[2]}-${String(lastDay).padStart(2, '0')}`
    };
  }
  const vn = getVnDateParts();
  return closureType === 'day'
    ? { fromDate: vn.isoDate, toDate: vn.isoDate }
    : { fromDate: `${vn.ym}-01`, toDate: vn.isoDate };
}

async function handleCloseOperatingPeriod(env, saToken, actor, config, body, fetcher, corsHeaders) {
  if (!canActorMutateVouchers(actor)) {
    return forbiddenFinanceMutationResponse(
      actor,
      corsHeaders,
      'Chi Ke toan nghiep vu moi duoc chot so ky van hanh (Founder chi xem).'
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const rawType = String(body?.closureType || 'period').trim().toLowerCase();
  const closureType = rawType === 'day' || rawType === 'daily' ? 'day' : 'period';
  const vn = getVnDateParts();
  const rawKey = sanitizeOpsText(body?.periodKey || (closureType === 'day' ? vn.isoDate : vn.ym), 32);
  const periodKey = rawKey || (closureType === 'day' ? vn.isoDate : vn.ym);
  const { fromDate, toDate } = resolveClosureDateRange(closureType, periodKey, body?.fromDate, body?.toDate);
  const note = sanitizeOpsText(body?.note || '', 500);

  const voucherRows = await listCollectionBounded(
    env,
    saToken,
    OPS_COLLECTIONS.VOUCHERS_CASH,
    { maxPages: 4, pageSize: 300, maxDocs: 1200 },
    fetcher
  ).catch(() => []);

  const byGroup = {
    OPEX_SALARY: 0,
    OPEX_OFFICE: 0,
    OPEX_MARKETING: 0,
    OPEX_OTHER: 0
  };
  let totalOpex = 0;
  let voucherCount = 0;

  for (const row of voucherRows) {
    const v = row?.data || {};
    if (v.status === 'voided' || v.status === 'pending') continue;
    const vEnv = v.dataEnv === 'live' ? 'live' : 'pilot';
    if (vEnv !== targetEnv) continue;
    if (normalizeVoucherType(v.voucherType) !== VOUCHER_TYPES.PAYMENT) continue;
    if (v.voucherScope !== VOUCHER_SCOPES.OPERATING_EXPENSE || v.orderCode) continue;
    const vDate = normalizeIsoDate(v.voucherDate || v.createdAt || '', '');
    if (!vDate || vDate < fromDate || vDate > toDate) continue;
    const amt = Math.max(0, Math.round(Number(v.amount) || 0));
    const grp = OPEX_GROUP_LABELS[v.opexGroup] ? v.opexGroup : OPEX_GROUPS.OTHER;
    byGroup[grp] += amt;
    totalOpex += amt;
    voucherCount += 1;
  }

  const nowIso = new Date().toISOString();
  const closureId = cleanOpsDocId(`${targetEnv}_${closureType}_${periodKey}`, 64);

  const closure = await runFirestoreTransaction(env, saToken, async (tx) => {
    const cName = fsDocName(env, OPS_COLLECTIONS.OPERATING_CLOSURES, closureId);
    const snapMap = await tx.batchGet([cName]);
    const existing = snapMap.get(cName)?.data || null;
    if (existing && existing.status === 'closed') {
      throw Object.assign(
        new Error(`Ky ${periodKey} da duoc dong bang chot so, khong duoc ghi de snapshot ky cu.`),
        { status: 409, code: 'PERIOD_ALREADY_CLOSED' }
      );
    }

    const doc = {
      closureId,
      dataEnv: targetEnv,
      closureType,
      periodKey,
      fromDate,
      toDate,
      totalOpex,
      voucherCount,
      byGroup,
      frozenSnapshot: true,
      carryForwardAdjustments: Array.isArray(existing?.carryForwardAdjustments) ? existing.carryForwardAdjustments : [],
      status: 'closed',
      note,
      closedBy: actor.email,
      closedByName: actor.name,
      closedAt: nowIso,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.OPERATING_CLOSURES, closureId, doc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'close_operating_period',
      entityType: 'operating_closure',
      entityId: closureId,
      dataEnv: targetEnv,
      detail: { closureType, periodKey, fromDate, toDate, totalOpex, voucherCount, byGroup }
    });
    return doc;
  }, { fetcher });

  return jsonResponse({ ok: true, closure }, 200, corsHeaders);
}

/**
 * Aggregates live counts for the "VIEC CUA TOI" card in OpsFinanceHubView.js (Mau 1).
 */
async function handleFinanceHubSummary(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const canSeeActual = canActorSeeActualPaid(actor);
  const rawYm = String(body?.ym || body?.month || '').trim();
  const targetYm = /^\d{4}-\d{2}$/.test(rawYm) ? rawYm : getVnDateParts().ym;
  const isBranchScopedManager = Boolean(
    actor?.isManager && !actor?.isSuperAdmin && !actor?.isAccountant && !actor?.isFounderViewer && !actor?.canViewAllBranches
  );
  const requestedBranchCode = isBranchScopedManager
    ? formatCanonicalBranchCode(actor.branchCode || actor.branch || '')
    : formatCanonicalBranchCode(body?.branchCode || body?.branch || '');
  const staffBranchByEmail = await loadStaffBranchByEmailMap(env, saToken, actor, fetcher);
  const scopeOpts = staffBranchByEmail ? { staffBranchByEmail } : {};

  const activeBucketNames = [];
  for (let i = 0; i < OPS_CONSTANTS.ACTIVE_BUCKETS_COUNT; i++) {
    activeBucketNames.push(fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, `${targetEnv}_active_${i}`));
  }

  const [
    voucherList,
    bankTxList,
    reviewQueueList,
    invoiceList,
    activeIndexMap,
    orderDocsList
  ] = await Promise.all([
    fsListCollection(env, saToken, OPS_COLLECTIONS.VOUCHERS_CASH, { pageSize: 500 }, fetcher).catch(() => ({ docs: [] })),
    canSeeActual
      ? fsListCollection(env, saToken, OPS_COLLECTIONS.BANK_TRANSACTIONS, { pageSize: 400 }, fetcher).catch(() => ({ docs: [] }))
      : Promise.resolve({ docs: [] }),
    canSeeActual
      ? fsListCollection(env, saToken, OPS_COLLECTIONS.RECONCILE_REVIEW_QUEUE, { pageSize: 300 }, fetcher).catch(() => ({ docs: [] }))
      : Promise.resolve({ docs: [] }),
    fsListCollection(env, saToken, OPS_COLLECTIONS.INVOICE_REQUESTS, { pageSize: 400 }, fetcher).catch(() => ({ docs: [] })),
    fsBatchGetDocs(env, saToken, activeBucketNames, null, fetcher).catch(() => new Map()),
    fsListCollection(env, saToken, OPS_COLLECTIONS.ORDERS, { pageSize: 400 }, fetcher).catch(() => ({ docs: [] }))
  ]);

  let pendingPtcCount = 0;
  let qrAutoReceiptCount = 0;
  const pendingPtcNos = new Set();
  const linkedGdIdsOfPendingPtc = new Set();
  for (const row of (voucherList?.docs || [])) {
    const v = row?.data || {};
    const vNo = String(v.voucherNo || row.id || '').trim();
    if ((v.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    const vt = normalizeVoucherType(v.voucherType);
    if (vt === VOUCHER_TYPES.RECEIPT && String(v.status || 'active').toLowerCase() !== 'voided' && isQrAutoReceiptVoucher(v)) {
      if (canActorViewVoucher(actor, v, scopeOpts)) qrAutoReceiptCount += 1;
    }
    if (vt !== EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT) continue;
    if (String(v.status || '').toLowerCase() !== 'pending') continue;
    if (!canActorViewVoucher(actor, v, scopeOpts)) continue;
    pendingPtcCount += 1;
    if (vNo) pendingPtcNos.add(vNo);
    const linkedGd = String(v.linkedBankTxId || v.bankTxId || '').trim();
    if (linkedGd) linkedGdIdsOfPendingPtc.add(linkedGd);
  }

  let unallocatedGdCount = 0;
  if (canSeeActual) {
    for (const row of (bankTxList?.docs || [])) {
      const t = row?.data || {};
      const txId = String(t.txId || row.id || '').trim();
      if ((t.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
      // Anti-triple-count: exclude GDxxxx already tracked by a pending PTC
      if (txId && linkedGdIdsOfPendingPtc.has(txId)) continue;
      if (t.linkedPtcVoucherNo && pendingPtcNos.has(String(t.linkedPtcVoucherNo).trim())) continue;
      const amt = Math.max(0, Math.round(Number(t.amount) || 0));
      const alloc = Math.max(0, Math.round(Number(t.allocatedAmount) || 0));
      if (amt - alloc > 0) unallocatedGdCount += 1;
    }
  }

  let reconcileReviewCount = 0;
  if (canSeeActual) {
    for (const row of (reviewQueueList?.docs || [])) {
      const q = row?.data || {};
      if ((q.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
      if (String(q.status || 'pending').toLowerCase() === 'pending') reconcileReviewCount += 1;
    }
  }

  let pendingVatCount = 0;
  for (const row of (invoiceList?.docs || [])) {
    const inv = row?.data || {};
    if ((inv.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    const st = String(inv.status || '').toLowerCase();
    if (st !== 'requested' && st !== 'verified') continue;
    if (!canActorViewOrder(actor, inv, scopeOpts)) continue;
    pendingVatCount += 1;
  }

  let pendingCommissionCount = 0;
  const pendingRefundOrderCodes = new Set();
  const recheckOrderCodes = new Set();
  const openEditOrderCodes = new Set();

  for (const bName of activeBucketNames) {
    const entries = activeIndexMap.get(bName)?.data?.entries;
    if (!entries || typeof entries !== 'object') continue;
    for (const rawVal of Object.values(entries)) {
      const dec = decodeOrderIndexEntry(rawVal);
      if (!dec || dec.isDeleted) continue;
      if (!canActorViewOrder(actor, dec, scopeOpts)) continue;
      if (requestedBranchCode && resolveScopedRecordBranchCode(dec, scopeOpts) !== requestedBranchCode) continue;
      const decDateIso = toVnIsoDate(dec.bookedDate || dec.createdAt || dec.checkIn || '');
      const matchesCommissionYm = body?.allMonths === true || (decDateIso && decDateIso.startsWith(targetYm));
      if (!isOrderExcludedFromReporting(dec) && matchesCommissionYm && isOrderPendingCommission(dec)) {
        pendingCommissionCount += 1;
      }
      if (dec.hasPendingRefund === true) {
        pendingRefundOrderCodes.add(dec.orderCode);
      }
      if (dec.editRequestState === 'submitted_recheck') {
        recheckOrderCodes.add(dec.orderCode);
      } else if (dec.editRequestState === 'open') {
        openEditOrderCodes.add(dec.orderCode);
      }
    }
  }

  // Track cancelled & partially_cancelled financial/refund totals separately without leaking into active KPIs
  let cancelledCount = 0;
  let partiallyCancelledCount = 0;
  let pendingCancelApprovalCount = 0;
  let cancelledActualReceived = 0;
  let cancelledActualPaid = 0;
  let cancelledFeeSupplierVnd = 0;
  let cancelledFeeCustomerVnd = 0;
  let cancelledRefundRequiredVnd = 0;
  let overdueDebtCount = 0;
  let dueSoonDebtCount = 0;
  let upcomingDebtCount = 0;
  const visibleActiveOrdersForDue = [];
  const hubNowMs = Number.isFinite(Number(body?.nowMs)) ? Number(body.nowMs) : Date.now();

  for (const row of (orderDocsList?.docs || [])) {
    const o = row?.data || {};
    const orderCode = String(o.orderCode || row.id || '').trim().toUpperCase();
    if (!orderCode) continue;
    if ((o.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    if (o.isDeleted === true || String(o.status || '').toLowerCase() === 'deleted') continue;
    const ord = { ...o, orderCode };
    if (!canActorViewOrder(actor, ord, scopeOpts)) continue;
    if (requestedBranchCode && resolveScopedRecordBranchCode(ord, scopeOpts) !== requestedBranchCode) continue;

    if (String(ord.cancelRequestStatus || '').toLowerCase() === 'pending_approval') {
      pendingCancelApprovalCount += 1;
    }
    const st = String(ord.status || '').trim().toLowerCase();
    if (st !== OPS_ITEM_STATUSES.CANCELLED) {
      const tp = Math.max(0, Math.round(Number(ord.totalPayable ?? ord.totalNet) || 0));
      const ap = canSeeActual ? Math.max(0, Math.round(Number(ord.actualPaid) || 0)) : 0;
      const tr = Math.max(0, Math.round(Number(ord.totalReceivable) || 0));
      const ar = Math.max(0, Math.round(Number(ord.actualReceived) || 0));
      const hasDebt = (canSeeActual && tp - ap > 0) || (tr - ar > 0);
      if (hasDebt) {
        visibleActiveOrdersForDue.push(ord);
        const dueDate = String(ord.paymentDueDate || ord.paymentDeadline || ord.supplierPaymentDeadline || ord.checkIn || '').slice(0, 10);
        const dueCls = classifyDueStatusVn(dueDate, hubNowMs);
        if (dueCls.status === 'overdue') overdueDebtCount += 1;
        else if (dueCls.status === 'due_soon') dueSoonDebtCount += 1;
        else if (dueCls.status === 'upcoming') upcomingDebtCount += 1;
      }
    }
    if (st === OPS_ITEM_STATUSES.CANCELLED || st === 'partially_cancelled') {
      const m = computeActiveOrderMetricsForReporting(ord);
      if (st === OPS_ITEM_STATUSES.CANCELLED) cancelledCount += 1;
      else partiallyCancelledCount += 1;
      cancelledActualReceived += Math.max(0, Math.round(Number(m.actualReceived) || 0));
      if (canSeeActual) {
        cancelledActualPaid += Math.max(0, Math.round(Number(m.actualPaid) || 0));
      }
      cancelledFeeSupplierVnd += Math.max(0, Math.round(Number(m.cancelFeeSupplierVnd) || 0));
      cancelledFeeCustomerVnd += Math.max(0, Math.round(Number(m.cancelFeeCustomerVnd) || 0));
      cancelledRefundRequiredVnd += Math.max(0, Math.round(Number(m.customerRefundRequired) || 0));
      if (ord.refundTaskStatus === 'pending_disbursement' || Number(ord.customerRefundRemaining || 0) > 0) {
        pendingRefundOrderCodes.add(orderCode);
      }
    }
  }

  const pendingRefundOrdersCount = pendingRefundOrderCodes.size;
  const cancelledOrdersSummary = {
    cancelledCount,
    partiallyCancelledCount,
    pendingCancelApprovalCount,
    totalActualReceived: cancelledActualReceived,
    ...(canSeeActual ? { totalActualPaid: cancelledActualPaid } : {}),
    totalCancelFeeSupplierVnd: cancelledFeeSupplierVnd,
    totalCancelFeeCustomerVnd: cancelledFeeCustomerVnd,
    totalCustomerRefundRequired: cancelledRefundRequiredVnd
  };

  const recheckCommentsCount = recheckOrderCodes.size;
  const openEditRequestsCount = openEditOrderCodes.size;
  const totalMyTasks = pendingPtcCount
    + unallocatedGdCount
    + reconcileReviewCount
    + pendingVatCount
    + pendingCommissionCount
    + recheckCommentsCount
    + pendingRefundOrdersCount;

  const commissionFilterParams = {
    subTab: 'commissions',
    tab: 'pending',
    commissionTab: 'pending',
    status: 'pending',
    ym: targetYm,
    month: targetYm,
    branchCode: requestedBranchCode,
    branch: requestedBranchCode
  };

  const sysRawSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher).catch(() => null);
  const sysRaw = sysRawSnap?.data && typeof sysRawSnap.data === 'object' ? sysRawSnap.data : {};
  const mbAutoReceiptLiveEnabled = sysRaw.mbAutoReceiptLiveEnabled === true
    || config?.financeLiveConfig?.mbAutoReceiptLiveEnabled === true;

  const paymentDueReminder24h = evaluatePaymentDueReminder24h(visibleActiveOrdersForDue, actor, hubNowMs);

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    ym: targetYm,
    branchCode: requestedBranchCode,
    commissionFilterParams,
    canMutateVouchers: canActorMutateVouchers(actor),
    canSeeActualPaid: canSeeActual,
    isFounderViewer: Boolean(actor.isFounderViewer),
    isStrictAccountant: Boolean(actor.isStrictAccountant),
    canReceivePaymentDueReminder: paymentDueReminder24h.eligible,
    mbAutoReceiptLiveEnabled,
    accountGroups: OPS_FUND_ACCOUNT_GROUPS,
    supplierFundOffsetGroup: OPS_SUPPLIER_FUND_OFFSET_GROUP,
    summary: {
      pendingPtcCount,
      qrAutoReceiptCount,
      unallocatedGdCount,
      reconcileReviewCount,
      pendingVatCount,
      pendingCommissionCount,
      recheckCommentsCount,
      openEditRequestsCount,
      pendingRefundOrdersCount,
      pendingCancelApprovalCount,
      overdueDebtCount,
      dueSoonDebtCount,
      upcomingDebtCount,
      paymentDueReminder24hCount: paymentDueReminder24h.count,
      canReceivePaymentDueReminder: paymentDueReminder24h.eligible,
      totalMyTasks,
      mbAutoReceiptLiveEnabled
    },
    paymentDueReminders24h: paymentDueReminder24h.reminders,
    cancelledOrdersSummary,
    pendingPtcCount,
    qrAutoReceiptCount,
    unallocatedGdCount,
    reconcileReviewCount,
    pendingVatCount,
    pendingCommissionCount,
    recheckCommentsCount,
    openEditRequestsCount,
    pendingRefundOrdersCount,
    overdueDebtCount,
    dueSoonDebtCount,
    upcomingDebtCount,
    paymentDueReminder24hCount: paymentDueReminder24h.count,
    totalMyTasks
  }, 200, corsHeaders);
}

/**
 * Dedicated per-Sales QR Points summary (`Điểm QR nhân sự`) for OpsFinanceHubView & OpsReconcileView.
 */
async function handleQrStaffPointsSummary(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const filterMonth = String(body?.month || body?.periodKey || '').trim().slice(0, 7);
  const filterStaffId = normalizeCanonicalStaffId(body?.staffId || '');
  const canViewAll = Boolean(
    actor?.isSuperAdmin || actor?.isAccountant || actor?.isFounderViewer || actor?.isManager || actor?.canViewAllBranches
  );
  const actorStaffId = normalizeCanonicalStaffId(actor?.staffId || '');
  const actorEmail = String(actor?.email || '').trim().toLowerCase();

  const [ledgerRes, voucherRes, sysRawSnap] = await Promise.all([
    fsListCollection(env, saToken, OPS_COLLECTIONS.SALES_POINTS_LEDGER, { pageSize: 500 }, fetcher).catch(() => ({ docs: [] })),
    fsListCollection(env, saToken, OPS_COLLECTIONS.VOUCHERS_CASH, { pageSize: 500 }, fetcher).catch(() => ({ docs: [] })),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher).catch(() => null)
  ]);

  const sysRaw = sysRawSnap?.data && typeof sysRawSnap.data === 'object' ? sysRawSnap.data : {};
  const mbAutoReceiptLiveEnabled = sysRaw.mbAutoReceiptLiveEnabled === true
    || config?.financeLiveConfig?.mbAutoReceiptLiveEnabled === true;

  const amountByOrder = new Map();
  for (const row of (voucherRes?.docs || [])) {
    const v = row?.data || {};
    if ((v.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    if (String(v.status || 'active').toLowerCase() === 'voided') continue;
    if (normalizeVoucherType(v.voucherType) !== VOUCHER_TYPES.RECEIPT) continue;
    if (!isQrAutoReceiptVoucher(v)) continue;
    const oc = String(v.orderCode || '').trim().toUpperCase();
    if (!oc) continue;
    amountByOrder.set(oc, (amountByOrder.get(oc) || 0) + Math.max(0, Math.round(Number(v.amount) || 0)));
  }

  const byStaff = new Map();
  for (const row of (ledgerRes?.docs || [])) {
    const entry = row?.data || {};
    if (String(entry.eventType || '').trim().toUpperCase() !== 'QR_PAID') continue;
    if (entry.dataEnv && (entry.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    if (filterMonth) {
      const pk = String(entry.periodKey || entry.createdAt || '').slice(0, 7);
      if (pk && pk !== filterMonth) continue;
    }
    const staffId = normalizeCanonicalStaffId(entry.staffId || '') || String(entry.staffId || '').trim().toUpperCase();
    if (!staffId) continue;
    if (filterStaffId && staffId !== filterStaffId) continue;
    const entryEmail = String(entry.salesEmail || '').trim().toLowerCase();
    if (!canViewAll && staffId !== actorStaffId && (!actorEmail || entryEmail !== actorEmail)) continue;

    if (!byStaff.has(staffId)) {
      byStaff.set(staffId, {
        staffId,
        salesName: sanitizeOpsText(entry.salesName || staffId, 120),
        salesEmail: entryEmail,
        qrPointsTotal: 0,
        qrPointsValueVnd: 0,
        qrAutoReceiptAmountVnd: 0,
        expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
        deductedFromCommission: false,
        orderPointsMap: new Map(),
        orders: []
      });
    }
    const rec = byStaff.get(staffId);
    const delta = Math.round(Number(entry.pointsDelta) || 0);
    rec.qrPointsTotal += delta;
    const oc = String(entry.rootOrderCode || entry.orderCode || '').trim().toUpperCase();
    if (oc) {
      rec.orderPointsMap.set(oc, (rec.orderPointsMap.get(oc) || 0) + delta);
      rec.orders.push({
        orderCode: String(entry.orderCode || oc),
        rootOrderCode: oc,
        voucherNo: String(entry.voucherNo || ''),
        pointsDelta: delta,
        type: String(entry.type || 'CREDIT'),
        amountVnd: amountByOrder.get(oc) || 0,
        createdAt: String(entry.createdAt || '')
      });
    }
  }

  const rows = [];
  let totalPoints = 0;
  let totalOrders = 0;
  let totalValueVnd = 0;

  for (const rec of byStaff.values()) {
    const netPoints = Math.max(0, rec.qrPointsTotal);
    let activeOrderCount = 0;
    let totalQrAmt = 0;
    for (const [oc, pts] of rec.orderPointsMap.entries()) {
      if (pts > 0) {
        activeOrderCount += 1;
        totalQrAmt += amountByOrder.get(oc) || 0;
      }
    }
    const valVnd = netPoints * SALES_POINTS_RULES.POINT_VALUE_VND;
    totalPoints += netPoints;
    totalOrders += activeOrderCount;
    totalValueVnd += valVnd;
    rows.push({
      staffId: rec.staffId,
      salesName: rec.salesName,
      salesEmail: rec.salesEmail,
      qrAutoPaidOrdersCount: activeOrderCount,
      qrPointsTotal: netPoints,
      qrPointsValueVnd: valVnd,
      qrAutoReceiptAmountVnd: totalQrAmt,
      expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
      expenseGroupLabel: 'Chi phí Marketing',
      deductedFromCommission: false,
      orders: rec.orders
    });
  }

  rows.sort((a, b) => b.qrPointsTotal - a.qrPointsTotal || a.staffId.localeCompare(b.staffId));

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    month: filterMonth,
    mbAutoReceiptLiveEnabled,
    manualTransferEarnsQrPoints: false,
    expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
    expenseGroupLabel: 'Chi phí Marketing',
    deductedFromCommission: false,
    accountGroups: OPS_FUND_ACCOUNT_GROUPS,
    rows,
    totals: {
      staffCount: rows.length,
      qrAutoPaidOrdersCount: totalOrders,
      qrPointsTotal: totalPoints,
      qrPointsValueVnd: totalValueVnd
    }
  }, 200, corsHeaders);
}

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

    // Founder Emergency Kill-Switch (423) for all finance write actions (reads & drafts still allowed).
    // Strict RBAC (403 ACCOUNTANT_ONLY_MUTATION) is enforced first so Founder/Sales never bypass RBAC.
    if (VOUCHER_WRITE_ACTIONS.has(action) && body?.saveAsDraft !== true) {
      if (!canActorMutateVouchers(auth.actor)) {
        return forbiddenFinanceMutationResponse(auth.actor, corsHeaders);
      }
      const ksCfg = await loadFinanceKillSwitchConfig(env, auth.saToken, config, fetcher);
      const ksCheck = assertFinanceWriteAllowed(ksCfg);
      if (!ksCheck.ok) {
        return jsonResponse(
          {
            ok: false,
            error: ksCheck.error,
            message: ksCheck.message,
            killSwitch: 'killSwitchFinanceWrite'
          },
          ksCheck.status || 423,
          corsHeaders
        );
      }
    }

    if (action === 'list') {
      return await handleListVouchers(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'create' || action === 'create_receipt') {
      const effectiveBody = action === 'create_receipt'
        ? { ...body, voucher: { ...(body?.voucher || body || {}), voucherType: VOUCHER_TYPES.RECEIPT } }
        : body;
      return await handleCreateVoucher(env, auth.saToken, auth.actor, config, effectiveBody, fetcher, corsHeaders);
    }
    if (action === 'approve_pending_receipt' || action === 'confirm_pending_receipt') {
      return await handleApprovePendingReceipt(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'convert_pending_to_order') {
      return await handleConvertPendingToOrder(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'void_voucher' || action === 'cancel_pending_receipt') {
      return await handleVoidVoucher(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'create_fund_transfer') {
      return await handleCreateFundTransfer(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'create_adjustment') {
      return await handleCreateAdjustmentVoucher(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'get_pdf_data') {
      return await handleGetPdfData(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'close_operating_period') {
      return await handleCloseOperatingPeriod(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'finance_hub_summary') {
      return await handleFinanceHubSummary(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'qr_staff_points_summary') {
      return await handleQrStaffPointsSummary(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    return jsonResponse({ ok: false, error: 'UNKNOWN_ACTION', action }, 400, corsHeaders);
  } catch (err) {
    const status = Number(err?.status) || 500;
    const extra = (err?.payload && typeof err.payload === 'object') ? err.payload : {};
    return jsonResponse(
      { ok: false, error: err?.code || err?.message || 'INTERNAL_ERROR', message: err?.message || 'INTERNAL_ERROR', ...extra },
      status >= 400 && status < 600 ? status : 500,
      corsHeaders
    );
  }
}
