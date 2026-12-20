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
  cleanOpsDocId,
  computeOrderNetAndProfit,
  decodeOrderIndexEntry,
  deriveOrderStatusFromItems,
  getVnDateParts,
  sanitizeOpsText
} from '../_lib/opsSchema.js';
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
  normalizeVoucherType,
  normalizeAccountGroup,
  normalizeAccountingImpact,
  computeFundLedgerDelta
} from '../_lib/opsFinanceSchema.js';
import {
  resolveOpsActor,
  loadOpsSystemConfig,
  fsGetDoc,
  fsBatchGetDocs,
  fsListCollection,
  listCollectionBounded,
  fsDocName,
  runFirestoreTransaction,
  nextOpsCounterInTx,
  allocatePaddedCounterInTx,
  syncOrderAndIndexInTx,
  appendOpsAuditInTx,
  enforceOrderNotLocked,
  canActorMutateVouchers,
  canActorSeeActualPaid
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

function canActorViewOrder(actor, order) {
  if (!actor || !order) return false;
  if (actor.isSuperAdmin || actor.isAccountant || actor.isFounderViewer || actor.canViewAllBranches) return true;
  const orderSales = String(order.salesEmail || '').trim().toLowerCase();
  const orderCreator = String(order.createdBy || order.createdByEmail || '').trim().toLowerCase();
  if (orderSales && orderSales === actor.email) return true;
  if (orderCreator && orderCreator === actor.email) return true;
  if (actor.isManager || actor.isOperator) {
    const actorBranch = foldVi(actor.branch || '');
    const orderBranch = foldVi(order.branch || '');
    if (!actorBranch || !orderBranch || actorBranch === orderBranch) return true;
  }
  return false;
}

function canActorViewVoucher(actor, voucher) {
  if (!actor || !voucher) return false;
  if (actor.isSuperAdmin || actor.isAccountant || actor.isFounderViewer || actor.canViewAllBranches) return true;
  const vSales = String(voucher.salesEmail || '').trim().toLowerCase();
  const vCreator = String(voucher.createdBy || '').trim().toLowerCase();
  if (vSales && vSales === actor.email) return true;
  if (vCreator && vCreator === actor.email) return true;
  if (actor.isManager || actor.isOperator) {
    const actorBranch = foldVi(actor.branch || '');
    const vBranch = foldVi(voucher.branch || '');
    if (!actorBranch || !vBranch || actorBranch === vBranch) return true;
  }
  return false;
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

function resolveDefaultAccountGroup(rawAccountGroup, paymentMethod) {
  const norm = normalizeAccountGroup(rawAccountGroup);
  if (norm) return norm;
  if (paymentMethod === 'cash') return ACCOUNT_GROUPS.CASH;
  return ACCOUNT_GROUPS.COMPANY;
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
  const tr = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
  const ar = Math.max(0, Math.round(Number(order.actualReceived) || 0));
  const refundPaid = Math.max(0, Math.round(Number(order.customerRefundPaid) || 0));
  const netCustomerReceived = Math.max(0, ar - refundPaid);
  const remainingReceivable = Math.max(0, tr - netCustomerReceived);
  const customerRefundRequired = Math.max(0, ar - tr);
  const customerRefundRemaining = Math.max(0, netCustomerReceived - tr);
  const tp = Math.max(0, Math.round(Number(order.totalPayable ?? order.totalNet) || 0));
  const ap = Math.max(0, Math.round(Number(order.actualPaid) || 0));
  const rawMask = Math.max(0, Math.min(63, Math.floor(Number(order.confirmedAccountMask ?? order.accountMask) || 0)));

  const snap = {
    orderCode: String(order.orderCode || ''),
    orderType: String(order.orderType || ''),
    status: String(order.status || ''),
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
    customerRefundRequired,
    customerRefundRemaining,
    totalPayable: tp,
    confirmedAccountMask: canSeeActual ? rawMask : (rawMask & 7),
    isLocked: order.isLocked === true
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
  const rawType = String(body?.voucherType || body?.type || '').trim().toUpperCase();
  const filterType = rawType ? normalizeVoucherType(rawType) : '';
  const filterScope = String(body?.voucherScope || '').trim().toLowerCase();
  const filterOpexGroup = String(body?.opexGroup || '').trim().toUpperCase();
  const filterCategory = String(body?.businessCategory || '').trim().toUpperCase();
  const filterAccountGroup = normalizeAccountGroup(body?.accountGroup || '');
  const filterStatus = String(body?.status || '').trim().toLowerCase();
  const filterMonth = String(body?.month || '').trim().slice(0, 7);
  const includeClosures = body?.includeClosures === true;
  const canSeeActual = canActorSeeActualPaid(actor);

  let orderObj = null;
  if (filterOrderCode) {
    const orderSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.ORDERS, filterOrderCode, fetcher).catch(() => null);
    if (orderSnap?.data) {
      orderObj = { ...orderSnap.data, orderCode: orderSnap.data.orderCode || filterOrderCode };
      if (!canActorViewOrder(actor, orderObj)) {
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
    const vt = normalizeVoucherType(v.voucherType);
    const effectiveScope = v.voucherScope || (
      vt === EXTENDED_VOUCHER_TYPES.FUND_TRANSFER
        ? 'fund_transfer'
        : (v.orderCode
          ? VOUCHER_SCOPES.ORDER_PAYMENT
          : (vt === VOUCHER_TYPES.PAYMENT ? VOUCHER_SCOPES.ORDER_PAYMENT : 'general_receipt'))
    );
    const enriched = { ...v, voucherType: vt, voucherScope: effectiveScope };

    // Backdoor #2 guard: completely strip PC, CQ, COST_ADJUST, operating_expense for Sales
    if (!canSeeActual && isPaymentSensitiveVoucher(enriched)) continue;

    if (filterOrderCode && String(enriched.orderCode || '').toUpperCase() !== filterOrderCode) continue;
    if (filterType && vt !== filterType) continue;
    if (filterScope && effectiveScope !== filterScope) continue;
    if (filterOpexGroup && String(enriched.opexGroup || '').toUpperCase() !== filterOpexGroup) continue;
    if (filterCategory && String(enriched.businessCategory || '').toUpperCase() !== filterCategory) continue;
    if (filterAccountGroup && normalizeAccountGroup(enriched.accountGroup) !== filterAccountGroup) continue;
    if (filterStatus && String(enriched.status || 'active').toLowerCase() !== filterStatus) continue;
    if (filterMonth) {
      const vDate = normalizeIsoDate(enriched.voucherDate || enriched.createdAt || '', '');
      if (!vDate || !vDate.startsWith(filterMonth)) continue;
    }
    if (!filterOrderCode && !canActorViewVoucher(actor, enriched)) continue;

    vouchers.push(enriched);
    if (enriched.status !== 'voided') {
      const amt = Math.max(0, Math.round(Number(enriched.amount) || 0));
      if (vt === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT) {
        if (enriched.status === 'pending') {
          pendingReceiptCount += 1;
          totalPendingReceiptAmount += amt;
        }
      } else if (vt === VOUCHER_TYPES.RECEIPT) {
        receiptCount += 1;
        totalReceiptAmount += amt;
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
    return jsonResponse(
      {
        ok: false,
        error: 'ACCOUNTANT_ONLY_MUTATION',
        message: 'Chi Ke toan nghiep vu moi co quyen lap phieu thu/chi (Founder chi xem).'
      },
      403,
      corsHeaders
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
  const accountGroup = resolveDefaultAccountGroup(raw.accountGroup || body?.accountGroup || '', paymentMethod);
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
    raw.partyName || (voucherType === VOUCHER_TYPES.PAYMENT ? raw.receiverName : raw.payerName) || '',
    160
  );
  const reason = sanitizeOpsText(raw.reason || raw.description || '', 500);
  const bankAccount = sanitizeOpsText(raw.bankAccount || '', 160);
  const expenseCategory = sanitizeOpsText(raw.expenseCategory || (opexGroup ? OPEX_GROUP_LABELS[opexGroup] : ''), 120);
  const note = sanitizeOpsText(raw.note || '', 500);

  // PTC NEVER mutates order cash; CUSTOMER_REFUND applies to order.customerRefundPaid by default unless explicitly opted out
  const requestedApplyCash = !isPendingReceipt && (
    raw.applyToOrderCash === true
    || body?.applyToOrderCash === true
    || (isCustomerRefund && raw.applyToOrderCash !== false && body?.applyToOrderCash !== false)
  );
  const applyToOrderCash = Boolean(requestedApplyCash && orderCode && voucherScope !== VOUCHER_SCOPES.OPERATING_EXPENSE);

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
      enforceOrderNotLocked(order);
    }

    const dataEnv = order
      ? (order.dataEnv === 'live' ? 'live' : 'pilot')
      : (raw.dataEnv === 'live' ? 'live' : (raw.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv));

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
      voucherNo = await nextOpsCounterInTx(tx, env, dataEnv, cfgPrefix, { defaultStart: 1000 });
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

    const finalPartyName = partyName || (order ? sanitizeOpsText(order.guestRepName || order.ctvName || '', 160) : '');
    const voucherDoc = {
      voucherNo,
      voucherType,
      voucherScope,
      opexGroup,
      businessCategory,
      accountGroup,
      accountingImpact: ACCOUNTING_IMPACTS.CASH_ONLY,
      dataEnv,
      orderCode: order ? order.orderCode : '',
      orderGuestRepName: order ? String(order.guestRepName || '') : '',
      salesEmail: order ? String(order.salesEmail || '') : '',
      branch: order ? String(order.branch || '') : String(actor.branch || ''),
      supplierCode,
      fundLabel,
      bankTxId,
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
      appliedToOrderCash: applyToOrderCash,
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
    if (applyToOrderCash && order) {
      const nextOrder = { ...order };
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
      } else {
        nextOrder.actualPaid = Math.max(0, Math.round(Number(order.actualPaid) || 0)) + amount;
        nextOrder.confirmedAccountMask = prevMask | (groupBit << 3);
      }
      updatedOrder = await syncOrderAndIndexInTx(tx, env, nextOrder);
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
        carryForwardToPeriod: carryForward?.targetOpenPeriodYm || ''
      }
    });

    return { voucherNo, voucher: voucherDoc, order: updatedOrder, fundLedgerEntry, carryForward };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    voucherNo: txResult.voucherNo,
    voucher: txResult.voucher,
    order: toOrderFinanceSnapshot(txResult.order, actor),
    fundLedgerEntry: txResult.fundLedgerEntry,
    carryForwardAdjustment: txResult.carryForward
  }, 200, corsHeaders);
}

async function handleApprovePendingReceipt(env, saToken, actor, config, body, fetcher, corsHeaders) {
  if (!canActorMutateVouchers(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'ACCOUNTANT_ONLY_MUTATION',
        message: 'Chi Ke toan nghiep vu moi co quyen duyet Phieu thu cho (PTC).'
      },
      403,
      corsHeaders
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
    if (String(ptc.status || '').toLowerCase() !== 'pending') {
      throw Object.assign(new Error('PTC_ALREADY_PROCESSED'), { status: 409, code: 'PTC_ALREADY_PROCESSED' });
    }

    const dataEnv = ptc.dataEnv === 'live' ? 'live' : 'pilot';
    const orderCode = cleanOpsDocId(ptc.orderCode || '', 48).toUpperCase();
    let order = null;
    if (orderCode) {
      const ordDocName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
      const ordMap = await tx.batchGet([ordDocName]);
      const ordSnap = ordMap.get(ordDocName);
      if (!ordSnap?.exists || !ordSnap.data) {
        throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
      }
      order = { ...ordSnap.data, orderCode: ordSnap.data.orderCode || orderCode };
      enforceOrderNotLocked(order);
    }

    const amount = Math.max(0, Math.round(Number(ptc.amount) || 0));
    const accountGroup = resolveDefaultAccountGroup(
      body?.accountGroup || ptc.accountGroup || '',
      ptc.paymentMethod || 'bank_transfer'
    );
    const bankAccount = overrideBankAccount || String(ptc.bankAccount || '');
    const cfgPrefixPt = sanitizeCounterPrefix(config.financeLiveConfig?.voucherPrefixPt, 'PT');
    const ptVoucherNo = await nextOpsCounterInTx(tx, env, dataEnv, cfgPrefixPt, { defaultStart: 1000 });
    const gdTxId = await allocatePaddedCounterInTx(tx, env, dataEnv, 'GD', { minDigits: 4, defaultStart: 1 });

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

    const updatedPtc = {
      ...ptc,
      status: 'approved',
      approvedVoucherNo: ptVoucherNo,
      linkedBankTxId: gdTxId,
      approvedBy: actor.email,
      approvedByName: actor.name,
      approvedAt: nowIso,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, ptcVoucherNo, updatedPtc);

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
      bankTxId: gdTxId,
      amount,
      signedAmount: amount,
      partyName: String(ptc.partyName || ''),
      payerName: String(ptc.payerName || ptc.partyName || ''),
      receiverName: '',
      reason: String(ptc.reason || `Thu tien don ${orderCode || ptVoucherNo}`),
      paymentMethod: ptc.paymentMethod || 'bank_transfer',
      bankAccount,
      voucherDate: txDate,
      note: note || String(ptc.note || ''),
      status: 'active',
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

    const bankTxDoc = {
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

      const items = await loadOrderItemsInTx(tx, env, nextOrder);
      if (items.length > 0) {
        nextOrder.status = deriveOrderStatusFromItems(nextOrder, items);
      } else if (nextOrder.status !== OPS_ITEM_STATUSES.CANCELLED && tr > 0 && netRec >= tr && nextOrder.customerRefundRemaining === 0) {
        nextOrder.status = OPS_ITEM_STATUSES.COMPLETED;
      }
      updatedOrder = await syncOrderAndIndexInTx(tx, env, nextOrder);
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
        carryForwardToPeriod: carryForward?.targetOpenPeriodYm || ''
      }
    });

    return { pendingVoucher: updatedPtc, receiptVoucher: receiptDoc, bankTransaction: bankTxDoc, order: updatedOrder, carryForward };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    pendingVoucher: txResult.pendingVoucher,
    receiptVoucher: txResult.receiptVoucher,
    bankTransaction: txResult.bankTransaction,
    order: toOrderFinanceSnapshot(txResult.order, actor),
    carryForwardAdjustment: txResult.carryForward
  }, 200, corsHeaders);
}

async function handleCreateFundTransfer(env, saToken, actor, config, body, fetcher, corsHeaders) {
  if (!canActorMutateVouchers(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'ACCOUNTANT_ONLY_MUTATION',
        message: 'Chi Ke toan nghiep vu moi co quyen lap phieu chuyen quy / tat toan thu ho - ung ho (CQ).'
      },
      403,
      corsHeaders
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
    return jsonResponse(
      {
        ok: false,
        error: 'ACCOUNTANT_ONLY_MUTATION',
        message: 'Chi Ke toan nghiep vu moi co quyen lap phieu dieu chinh (Founder chi xem).'
      },
      403,
      corsHeaders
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
      enforceOrderNotLocked(order);
    }

    const dataEnv = order
      ? (order.dataEnv === 'live' ? 'live' : 'pilot')
      : (raw.dataEnv === 'live' ? 'live' : (raw.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv));

    const voucherNo = await nextOpsCounterInTx(tx, env, dataEnv, 'ADJ', { defaultStart: 1000 });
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

    return { voucherNo, voucher: voucherDoc, carryForward };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    voucherNo: txResult.voucherNo,
    voucher: txResult.voucher,
    carryForwardAdjustment: txResult.carryForward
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

  let orderObj = null;
  if (voucher.orderCode) {
    const orderCode = cleanOpsDocId(voucher.orderCode).toUpperCase();
    const orderSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.ORDERS, orderCode, fetcher).catch(() => null);
    if (orderSnap?.data) {
      orderObj = { ...orderSnap.data, orderCode: orderSnap.data.orderCode || orderCode };
      if (!canActorViewOrder(actor, orderObj)) {
        return jsonResponse(
          { ok: false, error: 'FORBIDDEN', message: 'Ban khong co quyen xuat phieu cua don hang nay.' },
          403,
          corsHeaders
        );
      }
    } else if (!canActorViewVoucher(actor, voucher)) {
      return jsonResponse({ ok: false, error: 'FORBIDDEN' }, 403, corsHeaders);
    }
  } else if (!canActorViewVoucher(actor, voucher)) {
    return jsonResponse({ ok: false, error: 'FORBIDDEN' }, 403, corsHeaders);
  }

  return jsonResponse({
    ok: true,
    readOnly: true,
    voucher,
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
    return jsonResponse(
      {
        ok: false,
        error: 'ACCOUNTANT_ONLY_MUTATION',
        message: 'Chi Ke toan nghiep vu moi duoc chot so ky van hanh (Founder chi xem).'
      },
      403,
      corsHeaders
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
    commentsList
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
    fsListCollection(env, saToken, OPS_COLLECTIONS.ORDER_COMMENTS, { pageSize: 400 }, fetcher).catch(() => ({ docs: [] }))
  ]);

  let pendingPtcCount = 0;
  for (const row of (voucherList?.docs || [])) {
    const v = row?.data || {};
    if ((v.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    if (normalizeVoucherType(v.voucherType) !== EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT) continue;
    if (String(v.status || '').toLowerCase() !== 'pending') continue;
    if (!canActorViewVoucher(actor, v)) continue;
    pendingPtcCount += 1;
  }

  let unallocatedGdCount = 0;
  if (canSeeActual) {
    for (const row of (bankTxList?.docs || [])) {
      const t = row?.data || {};
      if ((t.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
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
    if (!canActorViewOrder(actor, inv)) continue;
    pendingVatCount += 1;
  }

  let pendingCommissionCount = 0;
  let pendingRefundOrdersCount = 0;
  const recheckOrderCodes = new Set();
  const openEditOrderCodes = new Set();

  for (const bName of activeBucketNames) {
    const entries = activeIndexMap.get(bName)?.data?.entries;
    if (!entries || typeof entries !== 'object') continue;
    for (const rawVal of Object.values(entries)) {
      const dec = decodeOrderIndexEntry(rawVal);
      if (!dec || dec.isDeleted) continue;
      if (!canActorViewOrder(actor, dec)) continue;
      if (dec.status !== OPS_ITEM_STATUSES.CANCELLED && dec.isLocked !== true && dec.commissionStatus !== 'approved') {
        pendingCommissionCount += 1;
      }
      if (dec.hasPendingRefund === true) {
        pendingRefundOrdersCount += 1;
      }
      if (dec.editRequestState === 'submitted_recheck') {
        recheckOrderCodes.add(dec.orderCode);
      } else if (dec.editRequestState === 'open') {
        openEditOrderCodes.add(dec.orderCode);
      }
    }
  }

  // Use strictly the RBAC-filtered active order index state (`editRequestState`) so resolved orders are never resurrected from historical comments.
  void commentsList;

  const recheckCommentsCount = recheckOrderCodes.size;
  const openEditRequestsCount = openEditOrderCodes.size;
  const totalMyTasks = pendingPtcCount
    + unallocatedGdCount
    + reconcileReviewCount
    + pendingVatCount
    + pendingCommissionCount
    + recheckCommentsCount
    + pendingRefundOrdersCount;

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    canMutateVouchers: canActorMutateVouchers(actor),
    canSeeActualPaid: canSeeActual,
    isFounderViewer: Boolean(actor.isFounderViewer),
    isStrictAccountant: Boolean(actor.isStrictAccountant),
    summary: {
      pendingPtcCount,
      unallocatedGdCount,
      reconcileReviewCount,
      pendingVatCount,
      pendingCommissionCount,
      recheckCommentsCount,
      openEditRequestsCount,
      pendingRefundOrdersCount,
      totalMyTasks
    },
    pendingPtcCount,
    unallocatedGdCount,
    reconcileReviewCount,
    pendingVatCount,
    pendingCommissionCount,
    recheckCommentsCount,
    openEditRequestsCount,
    pendingRefundOrdersCount,
    totalMyTasks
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
    if (action === 'list') {
      return await handleListVouchers(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'create') {
      return await handleCreateVoucher(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'approve_pending_receipt') {
      return await handleApprovePendingReceipt(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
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
    return jsonResponse({ ok: false, error: 'UNKNOWN_ACTION', action }, 400, corsHeaders);
  } catch (err) {
    const status = Number(err?.status) || 500;
    return jsonResponse(
      { ok: false, error: err?.code || err?.message || 'INTERNAL_ERROR', message: err?.message || 'INTERNAL_ERROR' },
      status >= 400 && status < 600 ? status : 500,
      corsHeaders
    );
  }
}
