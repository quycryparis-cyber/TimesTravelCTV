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
  sanitizeOpsText
} from '../_lib/opsSchema.js';
import {
  VOUCHER_TYPES,
  ACCOUNTING_IMPACTS,
  normalizeVoucherType,
  normalizeAccountingImpact
} from '../_lib/opsFinanceSchema.js';
import {
  resolveOpsActor,
  loadOpsSystemConfig,
  fsGetDoc,
  fsListCollection,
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

  const listRes = await fsListCollection(
    env,
    saToken,
    OPS_COLLECTIONS.VOUCHERS_CASH,
    { pageSize: 500 },
    fetcher
  ).catch(() => ({ docs: [] }));

  const vouchers = [];
  let receiptCount = 0;
  let paymentCount = 0;
  let adjustmentCount = 0;
  let totalReceiptAmount = 0;
  let totalPaymentAmount = 0;

  for (const row of (listRes?.docs || [])) {
    const v = { ...(row.data || {}), voucherNo: String(row.data?.voucherNo || row.id || '') };
    const vEnv = v.dataEnv === 'live' ? 'live' : 'pilot';
    if (vEnv !== targetEnv) continue;
    if (filterOrderCode && String(v.orderCode || '').toUpperCase() !== filterOrderCode) continue;
    if (filterType && normalizeVoucherType(v.voucherType) !== filterType) continue;
    if (!filterOrderCode && !canActorViewVoucher(actor, v)) continue;

    vouchers.push(v);
    if (v.status !== 'voided') {
      const vt = normalizeVoucherType(v.voucherType);
      const amt = Math.max(0, Math.round(Number(v.amount) || 0));
      if (vt === VOUCHER_TYPES.RECEIPT) {
        receiptCount += 1;
        totalReceiptAmount += amt;
      } else if (vt === VOUCHER_TYPES.PAYMENT) {
        paymentCount += 1;
        totalPaymentAmount += amt;
      } else if (vt === VOUCHER_TYPES.ADJUSTMENT) {
        adjustmentCount += 1;
      }
    }
  }

  vouchers.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    vouchers,
    order: toOrderFinanceSnapshot(orderObj),
    summary: {
      totalCount: vouchers.length,
      receiptCount,
      paymentCount,
      adjustmentCount,
      totalReceiptAmount,
      totalPaymentAmount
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
  const expenseCategory = sanitizeOpsText(raw.expenseCategory || '', 120);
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
  const applyToOrderCash = Boolean(requestedApplyCash && orderCode);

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
      reason: reason || (voucherType === VOUCHER_TYPES.RECEIPT
        ? `Thu tien don ${orderCode || voucherNo}`
        : `Chi tien don ${orderCode || voucherNo}`),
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
