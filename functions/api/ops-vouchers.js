/**
 * Times Travel CTV v6.8.2 — Cash Vouchers & Adjustment Ledger API (functions/api/ops-vouchers.js)
 * Actions:
 *   - list: list PT / PC / ADJ vouchers filtered by orderCode, voucherType, dataEnv (with order-level RBAC)
 *   - create: issue PT or PC voucher atomically via nextOpsCounterInTx (does NOT mutate actualReceived/actualPaid unless explicit accountant flag)
 *   - create_adjustment: issue ADJ voucher with accountingImpact (CASH_ONLY | REVENUE_ADJUST | COST_ADJUST) & signedAmount
 *   - get_pdf_data: 100% READ-ONLY voucher + order snapshot for PDF rendering (ZERO Firestore writes)
 */
import { isAllowedOrigin, jsonResponse } from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  cleanOpsDocId,
  getVnDateParts,
  sanitizeOpsText
} from '../_lib/opsSchema.js';
import {
  VOUCHER_TYPES,
  VOUCHER_SCOPES,
  OPEX_GROUPS,
  OPEX_GROUP_LABELS,
  ACCOUNTING_IMPACTS,
  normalizeVoucherType,
  normalizeAccountingImpact
} from '../_lib/opsFinanceSchema.js';
import {
  resolveOpsActor,
  loadOpsSystemConfig,
  fsGetDoc,
  fsListCollection,
  listCollectionBounded,
  fsDocName,
  runFirestoreTransaction,
  nextOpsCounterInTx,
  syncOrderAndIndexInTx,
  appendOpsAuditInTx,
  enforceOrderNotLocked
} from '../_lib/opsFirestore.js';

const VALID_IMPACTS = new Set(Object.values(ACCOUNTING_IMPACTS));
const VALID_PAYMENT_METHODS = new Set(['bank_transfer', 'cash', 'card', 'other']);

function buildCorsHeaders(origin) {
  if (!origin) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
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

function canManageVouchers(actor) {
  return Boolean(actor?.isSuperAdmin || actor?.isAccountant || actor?.isManager);
}

function canActorViewOrder(actor, order) {
  if (!actor || !order) return false;
  if (actor.isSuperAdmin || actor.isAccountant || actor.canViewAllBranches) return true;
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
  if (actor.isSuperAdmin || actor.isAccountant || actor.canViewAllBranches) return true;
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

function toOrderFinanceSnapshot(order) {
  if (!order) return null;
  const tr = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
  const ar = Math.max(0, Math.round(Number(order.actualReceived) || 0));
  const tp = Math.max(0, Math.round(Number(order.totalPayable ?? order.totalNet) || 0));
  const ap = Math.max(0, Math.round(Number(order.actualPaid) || 0));
  return {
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
    remainingReceivable: Math.max(0, tr - ar),
    totalPayable: tp,
    actualPaid: ap,
    isLocked: order.isLocked === true
  };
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
  const includeClosures = body?.includeClosures === true;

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
    includeClosures
      ? listCollectionBounded(env, saToken, OPS_COLLECTIONS.OPERATING_CLOSURES, { maxPages: 2, pageSize: 200, maxDocs: 400 }, fetcher).catch(() => [])
      : Promise.resolve([])
  ]);

  const vouchers = [];
  let receiptCount = 0;
  let paymentCount = 0;
  let adjustmentCount = 0;
  let totalReceiptAmount = 0;
  let totalPaymentAmount = 0;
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
    if (filterOrderCode && String(v.orderCode || '').toUpperCase() !== filterOrderCode) continue;
    if (filterType && normalizeVoucherType(v.voucherType) !== filterType) continue;
    const effectiveScope = v.voucherScope || (v.orderCode ? VOUCHER_SCOPES.ORDER_PAYMENT : (normalizeVoucherType(v.voucherType) === VOUCHER_TYPES.PAYMENT ? VOUCHER_SCOPES.ORDER_PAYMENT : 'general_receipt'));
    if (filterScope && effectiveScope !== filterScope) continue;
    if (filterOpexGroup && String(v.opexGroup || '').toUpperCase() !== filterOpexGroup) continue;
    if (!filterOrderCode && !canActorViewVoucher(actor, v)) continue;

    vouchers.push({ ...v, voucherScope: effectiveScope });
    if (v.status !== 'voided') {
      const vt = normalizeVoucherType(v.voucherType);
      const amt = Math.max(0, Math.round(Number(v.amount) || 0));
      if (vt === VOUCHER_TYPES.RECEIPT) {
        receiptCount += 1;
        totalReceiptAmount += amt;
      } else if (vt === VOUCHER_TYPES.PAYMENT) {
        paymentCount += 1;
        totalPaymentAmount += amt;
        if (effectiveScope === VOUCHER_SCOPES.OPERATING_EXPENSE && !v.orderCode) {
          const grp = OPEX_GROUP_LABELS[v.opexGroup] ? v.opexGroup : OPEX_GROUPS.OTHER;
          operatingExpensesByGroup[grp] += amt;
          operatingExpenseTotal += amt;
        }
      } else if (vt === VOUCHER_TYPES.ADJUSTMENT) {
        adjustmentCount += 1;
      }
    }
  }

  vouchers.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  const closures = [];
  if (includeClosures) {
    for (const cRow of closuresRows) {
      const cd = cRow?.data || {};
      const cEnv = cd.dataEnv === 'live' ? 'live' : 'pilot';
      if (cEnv !== targetEnv) continue;
      closures.push({ closureId: cd.closureId || cRow.id, ...cd });
    }
    closures.sort((a, b) => String(b.closedAt || b.periodKey || '').localeCompare(String(a.closedAt || a.periodKey || '')));
  }

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    vouchers,
    closures,
    order: toOrderFinanceSnapshot(orderObj),
    summary: {
      totalCount: vouchers.length,
      receiptCount,
      paymentCount,
      adjustmentCount,
      totalReceiptAmount,
      totalPaymentAmount,
      operatingExpenseTotal,
      operatingExpensesByGroup
    }
  }, 200, corsHeaders);
}

async function handleCreateVoucher(env, saToken, actor, config, body, fetcher, corsHeaders) {
  if (!canManageVouchers(actor)) {
    return jsonResponse(
      { ok: false, error: 'VOUCHER_FORBIDDEN', message: 'Chi Ke toan, Quan ly hoac SuperAdmin moi co quyen lap phieu thu/chi.' },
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

  let voucherScope = VOUCHER_SCOPES.ORDER_PAYMENT;
  let opexGroup = '';
  if (voucherType === VOUCHER_TYPES.PAYMENT) {
    if (rawScope === VOUCHER_SCOPES.OPERATING_EXPENSE) {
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
      if (rawOpexGroup && !OPEX_GROUP_LABELS[rawOpexGroup]) {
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
      opexGroup = OPEX_GROUP_LABELS[rawOpexGroup] ? rawOpexGroup : OPEX_GROUPS.OTHER;
    } else if (rawScope && rawScope !== VOUCHER_SCOPES.ORDER_PAYMENT) {
      return jsonResponse(
        {
          ok: false,
          error: 'INVALID_VOUCHER_SCOPE',
          message: 'voucherScope phai la order_payment hoac operating_expense.'
        },
        400,
        corsHeaders
      );
    } else {
      voucherScope = VOUCHER_SCOPES.ORDER_PAYMENT;
    }
  } else {
    voucherScope = orderCode ? VOUCHER_SCOPES.ORDER_PAYMENT : 'general_receipt';
  }

  const rawMethod = String(raw.paymentMethod || 'bank_transfer').trim().toLowerCase();
  const paymentMethod = VALID_PAYMENT_METHODS.has(rawMethod) ? rawMethod : 'bank_transfer';
  const nowIso = new Date().toISOString();
  const voucherDate = normalizeIsoDate(raw.voucherDate, nowIso);
  const partyName = sanitizeOpsText(
    raw.partyName || (voucherType === VOUCHER_TYPES.RECEIPT ? raw.payerName : raw.receiverName) || '',
    160
  );
  const reason = sanitizeOpsText(raw.reason || raw.description || '', 500);
  const bankAccount = sanitizeOpsText(raw.bankAccount || '', 160);
  const expenseCategory = sanitizeOpsText(raw.expenseCategory || (opexGroup ? OPEX_GROUP_LABELS[opexGroup] : ''), 120);
  const note = sanitizeOpsText(raw.note || '', 500);

  // Explicit opt-in accounting flag ONLY (default false): creating PT/PC does NOT auto-increment actualReceived/actualPaid
  const requestedApplyCash = raw.applyToOrderCash === true || body?.applyToOrderCash === true;
  if (requestedApplyCash && !actor.isAccountant && !actor.isSuperAdmin) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN_CASH_APPLY', message: 'Chi Ke toan hoac SuperAdmin moi duoc cap nhat Thuc thu/Thuc chi tu phieu.' },
      403,
      corsHeaders
    );
  }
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

    const cfgPrefix = voucherType === VOUCHER_TYPES.RECEIPT
      ? sanitizeCounterPrefix(config.financeLiveConfig?.voucherPrefixPt, 'PT')
      : sanitizeCounterPrefix(config.financeLiveConfig?.voucherPrefixPc, 'PC');

    const voucherNo = await nextOpsCounterInTx(tx, env, dataEnv, cfgPrefix, { defaultStart: 1000 });

    const finalPartyName = partyName || (order ? sanitizeOpsText(order.guestRepName || order.ctvName || '', 160) : '');
    const voucherDoc = {
      voucherNo,
      voucherType,
      voucherScope,
      opexGroup,
      accountingImpact: ACCOUNTING_IMPACTS.CASH_ONLY,
      dataEnv,
      orderCode: order ? order.orderCode : '',
      orderGuestRepName: order ? String(order.guestRepName || '') : '',
      salesEmail: order ? String(order.salesEmail || '') : '',
      branch: order ? String(order.branch || '') : String(actor.branch || ''),
      amount,
      signedAmount: voucherType === VOUCHER_TYPES.RECEIPT ? amount : -amount,
      partyName: finalPartyName,
      payerName: voucherType === VOUCHER_TYPES.RECEIPT ? finalPartyName : '',
      receiverName: voucherType === VOUCHER_TYPES.PAYMENT ? finalPartyName : '',
      reason: reason || (voucherScope === VOUCHER_SCOPES.OPERATING_EXPENSE
        ? `Chi phí vận hành (${OPEX_GROUP_LABELS[opexGroup] || 'Khác'})`
        : (voucherType === VOUCHER_TYPES.RECEIPT
          ? `Thu tiền đơn ${orderCode || voucherNo}`
          : `Chi tiền đơn ${orderCode || voucherNo}`)),
      paymentMethod,
      bankAccount,
      expenseCategory,
      voucherDate,
      note,
      status: 'active',
      appliedToOrderCash: applyToOrderCash,
      createdBy: actor.email,
      createdByName: actor.name,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, voucherNo, voucherDoc);

    let updatedOrder = order;
    if (applyToOrderCash && order) {
      const nextOrder = { ...order };
      if (voucherType === VOUCHER_TYPES.RECEIPT) {
        nextOrder.actualReceived = Math.max(0, Math.round(Number(order.actualReceived) || 0)) + amount;
        const tr = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
        nextOrder.remainingReceivable = Math.max(0, tr - nextOrder.actualReceived);
      } else {
        nextOrder.actualPaid = Math.max(0, Math.round(Number(order.actualPaid) || 0)) + amount;
      }
      updatedOrder = await syncOrderAndIndexInTx(tx, env, nextOrder);
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'voucher_create',
      entityType: 'voucher',
      entityId: voucherNo,
      dataEnv,
      detail: {
        voucherType,
        voucherScope,
        opexGroup,
        orderCode: voucherDoc.orderCode,
        amount,
        appliedToOrderCash: applyToOrderCash
      }
    });

    return { voucherNo, voucher: voucherDoc, order: updatedOrder };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    voucherNo: txResult.voucherNo,
    voucher: txResult.voucher,
    order: toOrderFinanceSnapshot(txResult.order)
  }, 200, corsHeaders);
}

async function handleCreateAdjustmentVoucher(env, saToken, actor, config, body, fetcher, corsHeaders) {
  if (!canManageVouchers(actor)) {
    return jsonResponse(
      { ok: false, error: 'VOUCHER_FORBIDDEN', message: 'Chi Ke toan, Quan ly hoac SuperAdmin moi co quyen lap phieu dieu chinh.' },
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
        reason
      }
    });

    return { voucherNo, voucher: voucherDoc };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    voucherNo: txResult.voucherNo,
    voucher: txResult.voucher
  }, 200, corsHeaders);
}

/**
 * 100% READ-ONLY PDF payload fetcher: ZERO Firestore writes, ZERO mutation to actualReceived/actualPaid.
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
    order: toOrderFinanceSnapshot(orderObj),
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
  if (!actor.isAccountant && !actor.isSuperAdmin) {
    return jsonResponse(
      { ok: false, error: 'CLOSURE_FORBIDDEN', message: 'Chi Ke toan hoac SuperAdmin moi duoc chot so chi phi van hanh.' },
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
    if (v.status === 'voided') continue;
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
    if (action === 'create_adjustment') {
      return await handleCreateAdjustmentVoucher(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'get_pdf_data') {
      return await handleGetPdfData(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'close_operating_period') {
      return await handleCloseOperatingPeriod(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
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
