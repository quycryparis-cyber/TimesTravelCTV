/**
 * Times Travel CTV v6.8.2 — Commission Board, Atomic Lock & Controlled Unlock Edge API (functions/api/ops-commissions.js)
 * Actions:
 *   - board: staff-grouped commission board using computeCommissionForOrder (Sales own, Manager branch, Accountant/SuperAdmin all)
 *   - lock_commission_and_order: single atomic button "Chot hoa hong & khoa don" (blocks 409 ORDER_LOCKED, 409 ORDER_NET_INCOMPLETE, 409 LOYALTY_GRACE_UNRESOLVED)
 *   - unlock_order: designated Accountant/SuperAdmin unlocks order with mandatory reason (>= 5 chars), restores active index bucket & logs audit
 */
import { isAllowedOrigin, jsonResponse } from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  OPS_ITEM_STATUSES,
  buildCommissionDocId,
  formatCanonicalBranchCode,
  cleanOpsDocId,
  getVnDateParts,
  sanitizeOpsText
} from '../_lib/opsSchema.js';
import {
  resolveOpsActor,
  loadOpsSystemConfig,
  fsListCollection,
  fsDocName,
  runFirestoreTransaction,
  syncOrderAndIndexInTx,
  appendOpsAuditInTx,
  canActorMutateVouchers,
  isPilotPersonaReadOnly,
  assertNotReadOnlyPersona
} from '../_lib/opsFirestore.js';
import {
  UNRESOLVED_LOYALTY_STATES,
  REVERSAL_MODES,
  computeCommissionForOrder,
  normalizeCommissionPolicyPayload
} from '../_lib/opsFinanceSchema.js';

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

function normalizeIsoDate(raw) {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(raw || '').trim());
  return m ? m[1] : '';
}

function canActorLockOrder(actor, config) {
  if (!actor || isPilotPersonaReadOnly(actor)) return false;
  if (actor.isSuperAdmin === true) return true;
  if (actor.canLockOrder === true || actor.canApproveCommission === true) return true;
  if (actor.permissions?.ops_commissions === true) return true;
  const approvers = Array.isArray(config?.financeLiveConfig?.lockApproverEmails)
    ? config.financeLiveConfig.lockApproverEmails.map((e) => String(e || '').trim().toLowerCase()).filter(Boolean)
    : [];
  if (actor.email && approvers.includes(actor.email.toLowerCase())) return true;
  return false;
}

function canActorApproveCommission(actor, config) {
  if (!actor || isPilotPersonaReadOnly(actor)) return false;
  if (actor.isSuperAdmin === true || actor.canApproveCommission === true || actor.isAccountant === true) return true;
  return canActorLockOrder(actor, config);
}

function resolveActorScope(actor) {
  if (actor?.isSuperAdmin || actor?.isAccountant || actor?.canViewAllBranches) return 'company';
  if (actor?.isManager) return 'branch';
  return 'self';
}

function isOrderInCommissionScope(actor, order, scope) {
  if (!actor || !order) return false;
  if (scope === 'company') return true;
  const orderSales = String(order.salesEmail || '').trim().toLowerCase();
  const orderCreator = String(order.createdBy || '').trim().toLowerCase();
  const isOwn = (orderSales && orderSales === actor.email) || (!orderSales && orderCreator === actor.email);
  if (scope === 'self') return isOwn;
  if (scope === 'branch') {
    if (isOwn) return true;
    const actorBranch = foldVi(actor.branch || '');
    const orderBranch = foldVi(order.branch || '');
    if (!actorBranch || !orderBranch) return true;
    return actorBranch === orderBranch;
  }
  return false;
}

function isLoyaltyUnresolvedForLock(order) {
  const state = String(order?.loyaltySyncState || '').trim().toUpperCase();
  if (!state || state === 'NONE' || state === 'CREDITED') return false;
  if (UNRESOLVED_LOYALTY_STATES.includes(state)) return true;
  if (state === REVERSAL_MODES.KEEP_GRACE_24H) return true;
  return false;
}

function generateCommissionId(orderCode) {
  const ts = Date.now().toString(36).toUpperCase();
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return cleanOpsDocId(`COMM_${orderCode}_${ts}_${rand}`, 96);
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

/* ==================== ACTION HANDLERS ==================== */

async function handleBoard(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const scope = resolveActorScope(actor);
  const finCfg = config.financeLiveConfig || {};

  // Strictly clamp requested filters to RBAC scope
  const reqSalesEmail = scope === 'self'
    ? actor.email
    : String(body?.salesEmail || '').trim().toLowerCase();
  const reqBranchFold = scope === 'branch'
    ? foldVi(actor.branch || '')
    : foldVi(body?.branch || '');

  const monthFilter = String(body?.month || '').trim(); // YYYY-MM
  const yearFilter = String(body?.year || '').trim(); // YYYY
  const dateFrom = normalizeIsoDate(body?.dateFrom || '');
  const dateTo = normalizeIsoDate(body?.dateTo || '');
  const lockFilter = String(body?.lockState || 'all').trim().toLowerCase(); // all | locked | unlocked
  const includeCancelled = body?.includeCancelled === true;

  const [orderRows, closureRows, commRows, policyRows] = await Promise.all([
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDERS, fetcher),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.OPERATING_CLOSURES, fetcher, 2, 200).catch(() => []),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.COMMISSIONS, fetcher, 3, 400).catch(() => []),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.COMMISSION_POLICIES, fetcher, 2, 100).catch(() => [])
  ]);

  const closedPeriodsByYm = new Map();
  const carryForwardByOrder = new Map();
  for (const cRow of closureRows) {
    const cd = cRow?.data || {};
    if ((cd.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    if (cd.status === 'closed' && cd.closureType !== 'day' && /^\d{4}-\d{2}$/.test(String(cd.periodKey || ''))) {
      closedPeriodsByYm.set(String(cd.periodKey), cd);
    }
    if (Array.isArray(cd.carryForwardAdjustments)) {
      for (const adj of cd.carryForwardAdjustments) {
        const oc = String(adj?.orderCode || '').trim().toUpperCase();
        if (!oc) continue;
        if (!carryForwardByOrder.has(oc)) carryForwardByOrder.set(oc, []);
        carryForwardByOrder.get(oc).push(adj);
      }
    }
  }

  const commByOrder = new Map();
  for (const row of commRows) {
    const cd = row?.data || {};
    if ((cd.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    const oc = String(cd.orderCode || '').trim().toUpperCase();
    if (!oc) continue;
    const prev = commByOrder.get(oc);
    if (!prev || String(cd.updatedAt || '') > String(prev.updatedAt || '')) {
      commByOrder.set(oc, cd);
    }
  }

  const envPolicies = [];
  for (const row of policyRows) {
    const pd = row?.data || {};
    if ((pd.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    envPolicies.push({ ...pd, policyId: pd.policyId || row.id });
  }
  envPolicies.sort((a, b) => String(b.effectiveFrom || '').localeCompare(String(a.effectiveFrom || '')) || (Number(b.version) || 0) - (Number(a.version) || 0));
  const activePolicy = envPolicies[0] || null;

  const byStaff = new Map();
  let totalOrders = 0;
  let totalLockedOrders = 0;
  let totalLockableOrders = 0;
  let totalBlockedOrders = 0;
  let totalBaseProfit = 0;
  let totalSalesCommission = 0;
  let totalCompanyRetained = 0;
  let varianceReviewCount = 0;

  for (const row of orderRows) {
    const d = row?.data || {};
    const orderCode = String(d.orderCode || row.id || '').trim().toUpperCase();
    if (!orderCode) continue;
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    if (d.status === 'deleted' || d.isDeleted === true) continue;
    if (!includeCancelled && d.status === OPS_ITEM_STATUSES.CANCELLED) continue;

    const order = { ...d, orderCode, dataEnv: recEnv };
    if (!isOrderInCommissionScope(actor, order, scope)) continue;

    const orderSales = String(order.salesEmail || order.createdBy || '').trim().toLowerCase();
    if (reqSalesEmail && orderSales !== reqSalesEmail) continue;
    if (reqBranchFold && foldVi(order.branch || '') && foldVi(order.branch || '') !== reqBranchFold) continue;

    if (lockFilter === 'locked' && order.isLocked !== true) continue;
    if (lockFilter === 'unlocked' && order.isLocked === true) continue;

    const refDate = normalizeIsoDate(order.checkIn || order.createdAt || '');
    if (monthFilter && refDate && !refDate.startsWith(monthFilter)) continue;
    if (yearFilter && refDate && !refDate.startsWith(yearFilter)) continue;
    if (dateFrom && refDate && refDate < dateFrom) continue;
    if (dateTo && refDate && refDate > dateTo) continue;

    const calc = computeCommissionForOrder(order, finCfg);
    const staffKey = orderSales || 'unassigned';
    if (!byStaff.has(staffKey)) {
      byStaff.set(staffKey, {
        salesEmail: orderSales,
        salesName: sanitizeOpsText(order.salesName || orderSales || 'Chua phan cong', 80),
        branch: sanitizeOpsText(order.branch || '', 40),
        orderCount: 0,
        lockedCount: 0,
        lockableCount: 0,
        blockedCount: 0,
        totalReceivable: 0,
        totalNet: 0,
        totalBaseProfit: 0,
        totalSalesCommission: 0,
        totalCompanyRetained: 0,
        orders: []
      });
    }

    const staffRow = byStaff.get(staffKey);
    staffRow.orderCount += 1;
    totalOrders += 1;

    const tr = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
    const tn = Math.max(0, Math.round(Number(order.totalNet) || 0));
    staffRow.totalReceivable += tr;
    staffRow.totalNet += tn;

    if (order.isLocked === true) {
      staffRow.lockedCount += 1;
      totalLockedOrders += 1;
    } else if (calc.canLock) {
      staffRow.lockableCount += 1;
      totalLockableOrders += 1;
    } else {
      staffRow.blockedCount += 1;
      totalBlockedOrders += 1;
    }

    if (calc.baseProfit !== null) {
      staffRow.totalBaseProfit += calc.baseProfit;
      totalBaseProfit += calc.baseProfit;
    }
    if (calc.salesCommissionAmount !== null) {
      staffRow.totalSalesCommission += calc.salesCommissionAmount;
      totalSalesCommission += calc.salesCommissionAmount;
    }
    if (calc.companyRetainedAmount !== null) {
      staffRow.totalCompanyRetained += calc.companyRetainedAmount;
      totalCompanyRetained += calc.companyRetainedAmount;
    }

    const bookedIso = normalizeIsoDate(order.bookedDate || '') || getVnDateParts(Date.parse(order.bookedAt || order.createdAt || '') || Date.now()).isoDate;
    const orderYm = bookedIso ? bookedIso.slice(0, 7) : '';
    const closedSnap = orderYm ? closedPeriodsByYm.get(orderYm) : null;
    const cfList = carryForwardByOrder.get(orderCode) || [];
    const commDoc = commByOrder.get(orderCode) || null;
    const lockedBaseProfit = (commDoc && commDoc.baseProfit !== null && commDoc.baseProfit !== undefined)
      ? Math.round(Number(commDoc.baseProfit))
      : null;
    const profitVarianceVnd = (lockedBaseProfit !== null && calc.baseProfit !== null)
      ? (calc.baseProfit - lockedBaseProfit)
      : 0;
    const modifiedAfterClosure = Boolean(
      closedSnap && (
        order.modifiedAfterPeriodClose === true
        || (order.updatedAt && closedSnap.closedAt && String(order.updatedAt) > String(closedSnap.closedAt))
        || (order.unlockedAt && closedSnap.closedAt && String(order.unlockedAt) > String(closedSnap.closedAt))
      )
    );
    const hasCarryForwardAdjustment = cfList.length > 0;
    const needsCommissionVarianceReview = Boolean(modifiedAfterClosure || hasCarryForwardAdjustment || profitVarianceVnd !== 0);
    if (needsCommissionVarianceReview) {
      varianceReviewCount += 1;
    }

    staffRow.orders.push({
      ...calc,
      status: order.status || '',
      guestRepName: order.guestRepName || '',
      primaryServiceName: order.primaryServiceName || '',
      branchCode: formatCanonicalBranchCode(order.branchCode || order.branch || ''),
      checkIn: order.checkIn || '',
      checkOut: order.checkOut || '',
      totalReceivable: tr,
      totalNet: tn,
      netMissingCount: Number(order.netMissingCount || 0),
      loyaltySyncState: order.loyaltySyncState || 'NONE',
      isLocked: order.isLocked === true,
      lockedBy: order.lockedBy || '',
      lockedAt: order.lockedAt || '',
      commissionId: order.commissionId || buildCommissionDocId(orderCode),
      commissionStatus: order.commissionStatus || (order.isLocked === true ? 'approved' : 'pending'),
      approvalStatus: order.commissionStatus === 'rejected'
        ? 'rejected'
        : (order.commissionStatus === 'approved' || order.isLocked === true ? 'approved' : 'pending'),
      payoutStatus: order.commissionPayoutStatus || 'unpaid',
      postClosureModified: modifiedAfterClosure,
      hasCarryForwardAdjustment,
      carryForwardAdjustmentsCount: cfList.length,
      lockedBaseProfit,
      profitVarianceVnd,
      needsCommissionVarianceReview,
      commissionVarianceWarning: needsCommissionVarianceReview
        ? 'Đơn có chỉnh sửa hoặc biến động sau chốt kỳ — cần rà soát chênh lệch hoa hồng.'
        : '',
      unlockHistory: Array.isArray(order.unlockHistory) ? order.unlockHistory : []
    });
  }

  const staffBoards = Array.from(byStaff.values()).map((s) => {
    s.orders.sort((a, b) => String(b.checkIn || b.orderCode).localeCompare(String(a.checkIn || a.orderCode)));
    return s;
  }).sort((a, b) => b.totalBaseProfit - a.totalBaseProfit || a.salesEmail.localeCompare(b.salesEmail));

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    scope,
    canLockOrder: canActorLockOrder(actor, config),
    canApproveCommission: canActorApproveCommission(actor, config),
    commissionRuleConfigured: finCfg.commissionRuleConfigured === true,
    salesCommissionRatePct: Number.isFinite(Number(finCfg.salesCommissionRatePct))
      ? Number(finCfg.salesCommissionRatePct)
      : null,
    staffBoards,
    activePolicy,
    totalOrders,
    summary: {
      staffCount: staffBoards.length,
      totalOrders,
      totalLockedOrders,
      totalLockableOrders,
      totalBlockedOrders,
      varianceReviewCount,
      totalBaseProfit,
      totalSalesCommission: finCfg.commissionRuleConfigured === true ? totalSalesCommission : null,
      totalCompanyRetained: finCfg.commissionRuleConfigured === true ? totalCompanyRetained : null
    }
  }, 200, corsHeaders);
}

async function handleListPolicies(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const staffFilter = sanitizeOpsText(body?.staffId || '', 16).toUpperCase();

  const rows = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.COMMISSION_POLICIES, fetcher, 2, 200).catch(() => []);
  const policies = [];
  for (const row of rows) {
    const d = row?.data || {};
    if ((d.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    const rec = { ...d, policyId: d.policyId || row.id };
    if (staffFilter && String(rec.staffId || 'ALL').toUpperCase() !== staffFilter && String(rec.staffId || 'ALL').toUpperCase() !== 'ALL') {
      continue;
    }
    policies.push(rec);
  }
  policies.sort((a, b) => String(b.effectiveFrom || '').localeCompare(String(a.effectiveFrom || '')) || (Number(b.version) || 0) - (Number(a.version) || 0));

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    canEditPolicies: Boolean(!isPilotPersonaReadOnly(actor) && (canActorMutateVouchers(actor) || actor?.isSuperAdmin === true || actor?.isAccountant === true)),
    policies,
    activePolicy: policies[0] || null
  }, 200, corsHeaders);
}

async function handleSavePolicy(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canActorMutateVouchers(actor) && !actor?.isSuperAdmin && !actor?.isAccountant) {
    return jsonResponse(
      {
        ok: false,
        error: 'COMMISSION_POLICY_FORBIDDEN',
        message: 'Chi Ke toan hoac Quan tri cap cao moi co quyen luu cau hinh chinh sach hoa hong / KPI / Nguoi huong dan.'
      },
      403,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const rawPolicy = (body?.policy && typeof body.policy === 'object') ? body.policy : (body || {});
  const normalized = normalizeCommissionPolicyPayload(rawPolicy);
  // Enforce config-only mentorship (NEVER hardcode auto-calculation for the 4 pending rules)
  normalized.mentorshipConfigs = (normalized.mentorshipConfigs || []).map((m) => ({
    ...m,
    calculationEnabled: false
  }));

  const nowIso = new Date().toISOString();
  const explicitId = cleanOpsDocId(normalized.policyId || '', 48);
  const policyId = explicitId || cleanOpsDocId(`${targetEnv}__v${String(normalized.version).padStart(3, '0')}`, 48);

  const saved = await runFirestoreTransaction(env, saToken, async (tx) => {
    const docName = fsDocName(env, OPS_COLLECTIONS.COMMISSION_POLICIES, policyId);
    const snapMap = await tx.batchGet([docName]);
    const existing = snapMap.get(docName)?.data || null;

    const policyDoc = {
      ...normalized,
      policyId,
      dataEnv: targetEnv,
      createdBy: existing?.createdBy || actor.email,
      createdAt: existing?.createdAt || nowIso,
      updatedBy: actor.email,
      updatedByName: actor.name,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.COMMISSION_POLICIES, policyId, policyDoc);

    appendOpsAuditInTx(tx, {
      actor,
      action: 'save_commission_policy',
      entityType: 'commission_policy',
      entityId: policyId,
      dataEnv: targetEnv,
      detail: {
        version: policyDoc.version,
        effectiveFrom: policyDoc.effectiveFrom,
        staffId: policyDoc.staffId,
        kpiBonusPct: policyDoc.kpiBonusPct,
        kpiPenaltyEnabled: policyDoc.kpiPenaltyEnabled,
        tiersCount: policyDoc.profitTiers.length,
        mentorshipCount: policyDoc.mentorshipConfigs.length
      }
    });

    return policyDoc;
  }, { fetcher });

  return jsonResponse({
    ok: true,
    policyId,
    policy: saved
  }, 200, corsHeaders);
}

async function handleLockCommissionAndOrder(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canActorLockOrder(actor, config)) {
    return jsonResponse(
      {
        ok: false,
        error: 'LOCK_PERMISSION_DENIED',
        message: 'Tai khoan khong nam trong danh sach duoc phep chot hoa hong & khoa don.'
      },
      403,
      corsHeaders
    );
  }

  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  if (!orderCode) {
    return jsonResponse({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }

  const note = sanitizeOpsText(body?.note || '', 500);
  const nowIso = new Date().toISOString();

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const orderDocName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const snapMap = await tx.batchGet([orderDocName]);
    const orderSnap = snapMap.get(orderDocName);
    if (!orderSnap?.exists || !orderSnap.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }

    const order = { ...orderSnap.data, orderCode };

    if (order.isLocked === true) {
      throw Object.assign(
        new Error('Don hang da duoc chot hoa hong va khoa so truoc do.'),
        { status: 409, code: 'ORDER_LOCKED' }
      );
    }

    if (Number(order.netMissingCount || 0) > 0 || order.orderProfit === null || order.orderProfit === undefined) {
      throw Object.assign(
        new Error('Don hang chua nhap du gia NET cho tat ca dich vu, khong the chot hoa hong va khoa don.'),
        { status: 409, code: 'ORDER_NET_INCOMPLETE' }
      );
    }

    if (isLoyaltyUnresolvedForLock(order)) {
      throw Object.assign(
        new Error('Don hang dang co trang thai diem Loyalty chua chot hoac dang trong thoi gian an han 24h, khong the khoa don.'),
        { status: 409, code: 'LOYALTY_GRACE_UNRESOLVED' }
      );
    }

    const comm = computeCommissionForOrder(order, config.financeLiveConfig || {});
    const dataEnv = order.dataEnv === 'live' ? 'live' : 'pilot';
    const commId = generateCommissionId(orderCode);

    const commissionDoc = {
      commissionId: commId,
      dataEnv,
      orderCode,
      salesEmail: String(order.salesEmail || '').toLowerCase(),
      salesName: sanitizeOpsText(order.salesName || '', 80),
      branch: sanitizeOpsText(order.branch || '', 40),
      orderStatusAtLock: order.status || '',
      totalReceivable: Math.max(0, Math.round(Number(order.totalReceivable) || 0)),
      totalNet: Math.max(0, Math.round(Number(order.totalNet) || 0)),
      baseProfit: comm.baseProfit,
      ruleConfigured: comm.ruleConfigured,
      salesRatePct: comm.salesRatePct,
      salesCommissionAmount: comm.salesCommissionAmount,
      companyRetainedAmount: comm.companyRetainedAmount,
      status: 'locked',
      note,
      lockedBy: actor.email,
      lockedByName: actor.name,
      lockedAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.COMMISSIONS, commId, commissionDoc);

    const nextOrder = {
      ...order,
      isLocked: true,
      lockedBy: actor.email,
      lockedByName: actor.name,
      lockedAt: nowIso,
      commissionId: commId,
      commissionStatus: 'locked',
      salesCommissionAmount: comm.salesCommissionAmount,
      companyRetainedAmount: comm.companyRetainedAmount,
      updatedBy: actor.email,
      updatedAt: nowIso
    };

    const syncedOrder = await syncOrderAndIndexInTx(tx, env, nextOrder);

    appendOpsAuditInTx(tx, {
      actor,
      action: 'lock_commission_and_order',
      entityType: 'commission',
      entityId: commId,
      dataEnv,
      detail: {
        orderCode,
        orderStatus: syncedOrder.status || '',
        baseProfit: comm.baseProfit,
        salesCommissionAmount: comm.salesCommissionAmount,
        companyRetainedAmount: comm.companyRetainedAmount,
        note
      }
    });

    return { order: syncedOrder, commission: commissionDoc };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    order: txResult.order,
    commission: txResult.commission
  }, 200, corsHeaders);
}

async function handleUnlockOrder(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canActorLockOrder(actor, config)) {
    return jsonResponse(
      {
        ok: false,
        error: 'LOCK_PERMISSION_DENIED',
        message: 'Chi Ke toan duoc chi dinh hoac SuperAdmin moi co quyen mo khoa don.'
      },
      403,
      corsHeaders
    );
  }

  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  if (!orderCode) {
    return jsonResponse({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }

  const reason = sanitizeOpsText(body?.reason || '', 600);
  const exemptReason = Boolean(actor?.canApproveCommission === true || actor?.isAccountant === true || actor?.isSuperAdmin === true);
  if (!exemptReason && reason.length < 5) {
    return jsonResponse(
      {
        ok: false,
        error: 'UNLOCK_REASON_REQUIRED',
        message: 'Bat buoc nhap ly do mo khoa don (toi thieu 5 ky tu).'
      },
      400,
      corsHeaders
    );
  }

  const nowIso = new Date().toISOString();

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const orderDocName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const snapMap = await tx.batchGet([orderDocName]);
    const orderSnap = snapMap.get(orderDocName);
    if (!orderSnap?.exists || !orderSnap.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }

    const order = { ...orderSnap.data, orderCode };
    if (order.isLocked !== true) {
      throw Object.assign(
        new Error('Don hang hien khong o trang thai khoa.'),
        { status: 409, code: 'ORDER_NOT_LOCKED' }
      );
    }

    const prevCommId = cleanOpsDocId(order.commissionId || '', 96);
    let updatedCommission = null;
    if (prevCommId) {
      const commDocName = fsDocName(env, OPS_COLLECTIONS.COMMISSIONS, prevCommId);
      const commMap = await tx.batchGet([commDocName]);
      const commSnap = commMap.get(commDocName);
      if (commSnap?.exists && commSnap.data) {
        updatedCommission = {
          ...commSnap.data,
          commissionId: prevCommId,
          status: 'unlocked',
          unlockedBy: actor.email,
          unlockedByName: actor.name,
          unlockedAt: nowIso,
          unlockReason: reason,
          updatedAt: nowIso
        };
        tx.set(OPS_COLLECTIONS.COMMISSIONS, prevCommId, updatedCommission);
      }
    }

    const unlockHistory = Array.isArray(order.unlockHistory) ? [...order.unlockHistory] : [];
    unlockHistory.push({
      unlockedBy: actor.email,
      unlockedByName: actor.name,
      unlockedAt: nowIso,
      reason,
      previousCommissionId: prevCommId,
      previousLockedBy: order.lockedBy || '',
      previousLockedAt: order.lockedAt || ''
    });

    const nextOrder = {
      ...order,
      isLocked: false,
      unlockedBy: actor.email,
      unlockedByName: actor.name,
      unlockedAt: nowIso,
      lastUnlockReason: reason,
      commissionStatus: 'unlocked',
      unlockHistory,
      updatedBy: actor.email,
      updatedAt: nowIso
    };

    const syncedOrder = await syncOrderAndIndexInTx(tx, env, nextOrder);

    appendOpsAuditInTx(tx, {
      actor,
      action: 'unlock_order',
      entityType: 'order',
      entityId: orderCode,
      dataEnv: syncedOrder.dataEnv === 'live' ? 'live' : 'pilot',
      detail: {
        orderCode,
        reason,
        previousCommissionId: prevCommId,
        previousLockedBy: order.lockedBy || ''
      }
    });

    return { order: syncedOrder, commission: updatedCommission };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    order: txResult.order,
    commission: txResult.commission
  }, 200, corsHeaders);
}

async function handleSetCommissionDecision(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canActorApproveCommission(actor, config)) {
    return jsonResponse(
      {
        ok: false,
        error: 'COMMISSION_APPROVAL_FORBIDDEN',
        message: 'Chỉ Kế toán có quyền duyệt hoa hồng hoặc Quản trị cấp cao mới được thao tác.'
      },
      403,
      corsHeaders
    );
  }

  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  if (!orderCode) {
    return jsonResponse({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }

  const decision = String(body?.decision || '').trim().toLowerCase();
  if (decision !== 'approved' && decision !== 'rejected') {
    return jsonResponse(
      {
        ok: false,
        error: 'INVALID_COMMISSION_DECISION',
        message: 'Quyết định hoa hồng chỉ chấp nhận approved hoặc rejected.'
      },
      400,
      corsHeaders
    );
  }

  // Optional reason — NEVER mandatory for Lan Anh / Accountant
  const reason = sanitizeOpsText(body?.reason ?? body?.note ?? '', 600);
  const nowIso = new Date().toISOString();

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const orderDocName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const commDocId = buildCommissionDocId(orderCode);
    const commDocName = fsDocName(env, OPS_COLLECTIONS.COMMISSIONS, commDocId);

    const snapMap = await tx.batchGet([orderDocName, commDocName]);
    const orderSnap = snapMap.get(orderDocName);
    if (!orderSnap?.exists || !orderSnap.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }

    const order = { ...orderSnap.data, orderCode };
    if (order.status === OPS_ITEM_STATUSES.CANCELLED || order.status === 'deleted' || order.isDeleted === true) {
      throw Object.assign(
        new Error('Không thể duyệt hoặc không duyệt hoa hồng cho đơn hàng đã hủy hoặc đã xóa.'),
        { status: 409, code: 'ORDER_NOT_ELIGIBLE_FOR_COMMISSION' }
      );
    }

    // NEVER block Accountant/Lan Anh with 409 on missing NET or loyalty grace
    const comm = computeCommissionForOrder(order, config.financeLiveConfig || {});
    const dataEnv = order.dataEnv === 'live' ? 'live' : 'pilot';
    const existingCommSnap = snapMap.get(commDocName);
    const existingComm = existingCommSnap?.exists && existingCommSnap.data ? existingCommSnap.data : {};

    const prevStatus = String(
      existingComm.approvalStatus
      || order.commissionStatus
      || (order.isLocked === true ? 'approved' : 'pending')
    ).toLowerCase();
    // Separate payout lifecycle: NEVER reverse an already-paid payoutStatus
    const payoutStatus = String(existingComm.payoutStatus || order.commissionPayoutStatus || 'unpaid').toLowerCase();

    const prevHistory = Array.isArray(existingComm.decisionHistory) ? existingComm.decisionHistory : [];
    const decisionHistory = [
      ...prevHistory,
      {
        decision,
        prevStatus,
        nextStatus: decision,
        reason,
        actorEmail: actor.email,
        actorName: actor.name,
        timestamp: nowIso
      }
    ];

    const isReady = comm.calcStatus === 'ready';
    const salesCommissionAmount = isReady ? comm.salesCommissionAmount : null;
    const companyRetainedAmount = isReady ? comm.companyRetainedAmount : null;

    const commissionDoc = {
      ...existingComm,
      commissionId: commDocId,
      dataEnv,
      orderCode,
      salesEmail: String(order.salesEmail || '').toLowerCase(),
      salesName: sanitizeOpsText(order.salesName || '', 80),
      branch: sanitizeOpsText(order.branch || '', 40),
      branchCode: formatCanonicalBranchCode(order.branchCode || order.branch || ''),
      orderStatusAtDecision: order.status || '',
      totalReceivable: Math.max(0, Math.round(Number(order.totalReceivable) || 0)),
      totalNet: Math.max(0, Math.round(Number(order.totalNet) || 0)),
      baseProfit: comm.baseProfit,
      ruleConfigured: comm.ruleConfigured,
      salesRatePct: comm.salesRatePct,
      calcStatus: comm.calcStatus,
      warnings: Array.isArray(comm.warnings) ? comm.warnings : [],
      salesCommissionAmount,
      companyRetainedAmount,
      approvalStatus: decision,
      status: decision,
      payoutStatus,
      note: reason,
      decisionHistory,
      ...(decision === 'approved'
        ? {
            approvedBy: actor.email,
            approvedByName: actor.name,
            approvedAt: nowIso,
            lockedBy: actor.email,
            lockedByName: actor.name,
            lockedAt: nowIso
          }
        : {
            rejectedBy: actor.email,
            rejectedByName: actor.name,
            rejectedAt: nowIso,
            unlockedBy: actor.email,
            unlockedByName: actor.name,
            unlockedAt: nowIso
          }),
      createdAt: existingComm.createdAt || nowIso,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.COMMISSIONS, commDocId, commissionDoc);

    // Update lock & commission metadata ONLY — NEVER mutate booking status, debt, or payment fields
    const unlockHistory = Array.isArray(order.unlockHistory) ? [...order.unlockHistory] : [];
    if (decision === 'rejected' && order.isLocked === true) {
      unlockHistory.push({
        unlockedBy: actor.email,
        unlockedByName: actor.name,
        unlockedAt: nowIso,
        reason: reason || 'Không duyệt hoa hồng (mở khóa bởi Kế toán)',
        previousCommissionId: commDocId,
        previousLockedBy: order.lockedBy || '',
        previousLockedAt: order.lockedAt || ''
      });
    }

    const nextOrder = {
      ...order,
      isLocked: decision === 'approved',
      commissionId: commDocId,
      commissionStatus: decision,
      commissionCalcStatus: comm.calcStatus,
      commissionPayoutStatus: payoutStatus,
      salesCommissionAmount,
      companyRetainedAmount,
      ...(decision === 'approved'
        ? {
            lockedBy: actor.email,
            lockedByName: actor.name,
            lockedAt: nowIso
          }
        : {
            unlockedBy: actor.email,
            unlockedByName: actor.name,
            unlockedAt: nowIso,
            lastUnlockReason: reason,
            unlockHistory
          }),
      updatedBy: actor.email,
      updatedAt: nowIso
    };

    const syncedOrder = await syncOrderAndIndexInTx(tx, env, nextOrder, { isNew: false });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'set_commission_decision',
      entityType: 'commission',
      entityId: commDocId,
      dataEnv,
      detail: {
        orderCode,
        prevStatus,
        nextStatus: decision,
        calcStatus: comm.calcStatus,
        payoutStatus,
        warnings: comm.warnings,
        reason
      }
    });

    return { order: syncedOrder, commission: commissionDoc };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    order: txResult.order,
    commission: txResult.commission
  }, 200, corsHeaders);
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
    if (action === 'board') {
      return await handleBoard(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'lock_commission_and_order') {
      return await handleLockCommissionAndOrder(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'unlock_order') {
      return await handleUnlockOrder(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'set_commission_decision') {
      return await handleSetCommissionDecision(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'list_policies') {
      return await handleListPolicies(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'save_policy') {
      return await handleSavePolicy(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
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
