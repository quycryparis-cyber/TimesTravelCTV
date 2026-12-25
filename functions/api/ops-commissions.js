/**
 * Times Travel CTV v6.8.25 — Commission Board, 6-Pillar 2027 Engine, Atomic Lock & Controlled Unlock Edge API (functions/api/ops-commissions.js)
 * Actions:
 *   - board: staff-grouped commission board using computeCommissionForOrder (Sales own, Manager branch, Accountant/SuperAdmin all)
 *   - lock_commission_and_order: single atomic button "Chot hoa hong & khoa don" (blocks 409 ORDER_LOCKED, 409 ORDER_NET_INCOMPLETE, 409 LOYALTY_GRACE_UNRESOLVED)
 *   - unlock_order: designated Accountant/SuperAdmin unlocks order with mandatory reason (>= 5 chars), restores active index bucket & logs audit
 *   - simulate_commission_2027: Pillar 6 dry-run simulation on dummy dataset for Accountant verification before enabling live 2027 mode
 */
import { isAllowedOrigin, jsonResponse } from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  OPS_ITEM_STATUSES,
  OPS_BRANCH_LABELS,
  buildCommissionDocId,
  formatCanonicalBranchCode,
  cleanOpsDocId,
  getVnDateParts,
  sanitizeOpsText,
  isOrderExcludedFromReporting,
  computeActiveOrderMetricsForReporting,
  computeLockCommissionCombo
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
  canActorViewScopedRecord,
  resolveScopedRecordBranchCode,
  isPilotPersonaReadOnly,
  assertNotReadOnlyPersona,
  assertActorPermissionOr403
} from '../_lib/opsFirestore.js';
import {
  ACCOUNTING_SUBROLES,
  UNRESOLVED_LOYALTY_STATES,
  REVERSAL_MODES,
  computeCommissionForOrder,
  normalizeCommissionPolicyPayload,
  computeMonthlyTieredCommission,
  createLockedPeriodAdjustment
} from '../_lib/opsFinanceSchema.js';
import { assertAccountingSubroleAllowed } from '../_lib/opsPolicyGuards.js';

export const COMMISSION_CLOSURES_COLLECTION = 'ops_commission_closures';
export const COMMISSION_ADJUSTMENTS_COLLECTION = 'ops_commission_adjustments';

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
  if (actor?.isSuperAdmin || actor?.isFounderViewer || actor?.isFounder || actor?.isAccountant || actor?.canViewAllBranches) return 'company';
  if (actor?.isManager) return 'branch';
  return 'self';
}

function isCommissionLockOrApprovalAuthority(actor) {
  if (!actor || typeof actor !== 'object' || isPilotPersonaReadOnly(actor)) return false;
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true || actor.isFounder === true) return true;
  if (actor.isGeneralAccountant === true || actor.isStrictAccountant === true) return true;
  if (actor.isAccountant === true && !actor.isTaxAccountant && !actor.isPaymentAccountant) return true;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return ['super_admin', 'founder', 'accountant', 'ops_accountant', 'accountant_general'].includes(role);
}

function resolveActorOwnStaffId(actor, staffRows = []) {
  const direct = normalizeStaffId(actor?.staffCode || actor?.staffId || '');
  if (direct) return direct;
  const email = String(actor?.email || '').trim().toLowerCase();
  if (!email) return '';
  for (const row of (Array.isArray(staffRows) ? staffRows : [])) {
    const sd = row?.data || {};
    const candidates = [sd.email, sd.staffEmail, sd.workEmail, sd.loginEmail, row.id]
      .map((x) => String(x || '').trim().toLowerCase())
      .filter(Boolean);
    if (candidates.includes(email)) {
      const sid = normalizeStaffId(sd.staffId || sd.staffCode || row.id || '');
      if (sid) return sid;
    }
  }
  return '';
}

function assertSalesReadScopeOr403(actor, body, corsHeaders, { ownStaffId = '', allowAllStaffId = false } = {}) {
  const scope = resolveActorScope(actor);
  if (scope !== 'self') return null;

  const actorStaffId = normalizeStaffId(ownStaffId || actor?.staffCode || actor?.staffId || '');
  const actorEmail = String(actor?.email || '').trim().toLowerCase();
  const reqStaffId = normalizeStaffId(body?.staffId || body?.staffCode || body?.targetStaffId || '');
  const reqEmail = String(body?.salesEmail || body?.staffEmail || '').trim().toLowerCase();

  if (reqStaffId) {
    if (reqStaffId === 'ALL') {
      if (!allowAllStaffId) {
        return jsonResponse(
          {
            ok: false,
            error: 'COMMISSION_SCOPE_FORBIDDEN',
            message: 'Nhân viên kinh doanh chỉ được xem dữ liệu hoa hồng của chính mình.'
          },
          403,
          corsHeaders
        );
      }
    } else if (!actorStaffId || reqStaffId !== actorStaffId) {
      return jsonResponse(
        {
          ok: false,
          error: 'COMMISSION_SCOPE_FORBIDDEN',
          message: 'Nhân viên kinh doanh không được xem hoa hồng hoặc quy chế của đồng nghiệp khác.'
        },
        403,
        corsHeaders
      );
    }
  }

  if (reqEmail && (!actorEmail || reqEmail !== actorEmail)) {
    return jsonResponse(
      {
        ok: false,
        error: 'COMMISSION_SCOPE_FORBIDDEN',
        message: 'Nhân viên kinh doanh không được xem hoa hồng hoặc quy chế của đồng nghiệp khác.'
      },
      403,
      corsHeaders
    );
  }

  return null;
}

function toVnIsoDate(raw) {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const ts = Date.parse(s);
  if (Number.isFinite(ts)) return getVnDateParts(ts).isoDate;
  return normalizeIsoDate(s);
}

function isOrderPendingCommission(order) {
  if (!order || typeof order !== 'object') return false;
  if (order.isDeleted === true) return false;
  const st = String(order.status || '').trim().toLowerCase();
  if (st === OPS_ITEM_STATUSES.CANCELLED || st === 'deleted') return false;
  if (order.isLocked === true) return false;
  const cs = String(order.commissionStatus || 'pending').trim().toLowerCase();
  if (cs === 'approved' || cs === 'locked' || cs === 'rejected') return false;
  return true;
}

function isOrderInCommissionScope(actor, order, scope, opts = {}) {
  if (!actor || !order) return false;
  if (scope === 'company') return true;
  const normalized = { ...order, createdByEmail: order.createdByEmail || order.createdBy || '' };
  return canActorViewScopedRecord(actor, normalized, opts);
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

function normalizeItemsForCommission(rawItems = []) {
  return (Array.isArray(rawItems) ? rawItems : []).map((it) => {
    if (!it || typeof it !== 'object') return it;
    return {
      ...it,
      lineSellTotal: it.lineSellTotal ?? it.sellTotal ?? it.totalSell ?? it.sellingAmount ?? it.amount,
      rooms: it.rooms ?? it.qty ?? it.totalRooms ?? it.roomsCount ?? 1
    };
  });
}

function buildEffectiveOrderForCommission(order = {}, rawItems = null) {
  if (!order || typeof order !== 'object') return order;
  const st = String(order.status || '').trim().toLowerCase();
  if (st !== 'partially_cancelled') return order;
  const itemList = Array.isArray(rawItems) && rawItems.length > 0
    ? rawItems
    : (Array.isArray(order.items) ? order.items : []);
  const normItems = normalizeItemsForCommission(itemList);
  const activeMetrics = computeActiveOrderMetricsForReporting(order, normItems.length > 0 ? normItems : null);
  const activeItems = normItems.filter((it) => it && String(it.itemStatus || it.status || '').toLowerCase() !== 'cancelled' && String(it.itemStatus || it.status || '').toLowerCase() !== 'deleted');
  const anyActiveHasSell = activeItems.some((it) => Number(it.lineSellTotal || 0) > 0);
  const activeReceivable = (normItems.length > 0 && !anyActiveHasSell && Number(order.totalReceivable || 0) > 0)
    ? Math.max(0, Math.round(Number(order.totalReceivable) || 0))
    : Math.max(0, Math.round(Number(activeMetrics.receivable) || 0));
  const activeNet = Math.max(0, Math.round(Number(activeMetrics.net) || 0));
  const hasMissingNet = Number(order.netMissingCount || 0) > 0 || order.orderProfit === null || order.orderProfit === undefined;
  return {
    ...order,
    totalReceivable: activeReceivable,
    totalNet: activeNet,
    totalPayable: activeNet,
    orderProfit: hasMissingNet ? null : (activeReceivable - activeNet)
  };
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

  // Hard privacy lock for Sales: requesting another colleague's staffId/salesEmail => 403 COMMISSION_SCOPE_FORBIDDEN
  let ownStaffIdForBoard = resolveActorOwnStaffId(actor);
  if (scope === 'self' && !ownStaffIdForBoard && (body?.staffId || body?.staffCode || body?.targetStaffId)) {
    const tmpStaff = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, fetcher, 2, 250).catch(() => []);
    ownStaffIdForBoard = resolveActorOwnStaffId(actor, tmpStaff);
  }
  const salesScopeBlock = assertSalesReadScopeOr403(actor, body, corsHeaders, {
    ownStaffId: ownStaffIdForBoard,
    allowAllStaffId: false
  });
  if (salesScopeBlock) return salesScopeBlock;

  // Strictly clamp requested filters to RBAC scope (Fail-Closed canonical branchCode)
  const reqSalesEmail = scope === 'self'
    ? actor.email
    : String(body?.salesEmail || '').trim().toLowerCase();
  const reqBranchCode = scope === 'branch'
    ? formatCanonicalBranchCode(actor.branchCode || actor.branch || '')
    : formatCanonicalBranchCode(body?.branchCode || body?.branch || '');

  const monthFilter = String(body?.month || body?.ym || '').trim(); // YYYY-MM
  const yearFilter = String(body?.year || '').trim(); // YYYY
  const dateFrom = normalizeIsoDate(body?.dateFrom || '');
  const dateTo = normalizeIsoDate(body?.dateTo || '');
  const lockFilter = String(body?.lockState || 'all').trim().toLowerCase(); // all | locked | unlocked
  const rawStatusFilter = String(body?.status || body?.commissionStatus || body?.approvalStatus || '').trim().toLowerCase();
  const statusFilter = ['pending', 'approved', 'rejected'].includes(rawStatusFilter) ? rawStatusFilter : '';
  const includeCancelled = body?.includeCancelled === true;
  const needsStaffBranchLookup = scope === 'branch' || Boolean(reqBranchCode);

  const [orderRows, closureRows, commRows, policyRows, staffRows] = await Promise.all([
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDERS, fetcher),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.OPERATING_CLOSURES, fetcher, 2, 200).catch(() => []),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.COMMISSIONS, fetcher, 3, 400).catch(() => []),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.COMMISSION_POLICIES, fetcher, 2, 100).catch(() => []),
    needsStaffBranchLookup
      ? listCollectionBounded(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, fetcher, 2, 250).catch(() => [])
      : Promise.resolve([])
  ]);

  const staffBranchByEmail = {};
  for (const sRow of staffRows) {
    const sd = sRow?.data || {};
    const email = String(sd.email || sd.staffEmail || sRow.id || '').trim().toLowerCase();
    const bc = formatCanonicalBranchCode(sd.branchCode || sd.branch || sd.office || '');
    if (email && bc) staffBranchByEmail[email] = bc;
  }
  const scopeOpts = needsStaffBranchLookup ? { staffBranchByEmail } : {};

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

  const itemsByOrder = new Map();
  const hasAnyPartialOrder = orderRows.some((r) => String(r?.data?.status || '').trim().toLowerCase() === 'partially_cancelled');
  if (hasAnyPartialOrder) {
    const itemRows = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDER_ITEMS, fetcher, 4, 400).catch(() => []);
    for (const iRow of itemRows) {
      const idata = iRow?.data || {};
      const oc = String(idata.orderCode || '').trim().toUpperCase();
      if (!oc) continue;
      if (!itemsByOrder.has(oc)) itemsByOrder.set(oc, []);
      itemsByOrder.get(oc).push({ itemId: iRow.id, ...idata });
    }
  }

  const byStaff = new Map();
  let totalOrders = 0;
  let totalLockedOrders = 0;
  let totalLockableOrders = 0;
  let totalBlockedOrders = 0;
  let pendingCommissionCount = 0;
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
    if (!isOrderInCommissionScope(actor, order, scope, scopeOpts)) continue;

    const orderSales = String(order.salesEmail || order.createdBy || '').trim().toLowerCase();
    if (reqSalesEmail && orderSales !== reqSalesEmail) continue;
    const orderBranchCode = resolveScopedRecordBranchCode(order, scopeOpts);
    if (reqBranchCode && orderBranchCode !== reqBranchCode) continue;

    if (lockFilter === 'locked' && order.isLocked !== true) continue;
    if (lockFilter === 'unlocked' && order.isLocked === true) continue;

    const refDate = toVnIsoDate(order.bookedDate || order.createdAt || order.orderDate || order.checkIn || '');
    if (monthFilter && (!refDate || !refDate.startsWith(monthFilter))) continue;
    if (yearFilter && (!refDate || !refDate.startsWith(yearFilter))) continue;
    if (dateFrom && (!refDate || refDate < dateFrom)) continue;
    if (dateTo && (!refDate || refDate > dateTo)) continue;

    const rawCommStatus = String(order.commissionStatus || '').trim().toLowerCase();
    // Decoupled (#7.5): NEVER infer commission approval from order.isLocked!
    const orderApprovalStatus = rawCommStatus === 'rejected'
      ? 'rejected'
      : ((rawCommStatus === 'approved' || rawCommStatus === 'locked' || rawCommStatus === 'paid') ? 'approved' : 'pending');
    if (statusFilter && orderApprovalStatus !== statusFilter) continue;
    if (isOrderPendingCommission(order)) {
      pendingCommissionCount += 1;
    }

    const isExcluded = isOrderExcludedFromReporting(order);
    const effectiveOrder = isExcluded
      ? order
      : buildEffectiveOrderForCommission(order, itemsByOrder.get(orderCode) || order.items || null);
    const calc = isExcluded
      ? {
          ...computeCommissionForOrder(order, finCfg),
          baseProfit: 0,
          salesCommissionAmount: 0,
          companyRetainedAmount: 0,
          canLock: false,
          canAccountantApprove: false,
          excludedFromTotals: true
        }
      : computeCommissionForOrder(effectiveOrder, finCfg);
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

    const tr = isExcluded ? 0 : Math.max(0, Math.round(Number(effectiveOrder.totalReceivable) || 0));
    const tn = isExcluded ? 0 : Math.max(0, Math.round(Number(effectiveOrder.totalNet) || 0));
    if (!isExcluded) {
      staffRow.totalReceivable += tr;
      staffRow.totalNet += tn;
    }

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

    if (!isExcluded) {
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
      branchCode: orderBranchCode,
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
      commissionStatus: order.commissionStatus || 'pending',
      approvalStatus: orderApprovalStatus,
      lockCommissionCombo: computeLockCommissionCombo(order),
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
    ym: monthFilter,
    branchCode: reqBranchCode,
    statusFilter: statusFilter || 'all',
    pendingCommissionCount,
    totalOrders,
    summary: {
      staffCount: staffBoards.length,
      totalOrders,
      pendingCommissionCount,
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
  const scope = resolveActorScope(actor);
  const ownEmail = String(actor?.email || '').trim().toLowerCase();

  let ownStaffId = resolveActorOwnStaffId(actor);
  let staffRows = [];
  if (scope === 'self' && !ownStaffId) {
    staffRows = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, fetcher, 2, 250).catch(() => []);
    ownStaffId = resolveActorOwnStaffId(actor, staffRows);
  }

  // Hard Sales privacy lock (T23-M13): passing colleague staffId/salesEmail => 403 COMMISSION_SCOPE_FORBIDDEN
  const scopeBlock = assertSalesReadScopeOr403(actor, body, corsHeaders, {
    ownStaffId,
    allowAllStaffId: true
  });
  if (scopeBlock) return scopeBlock;

  const staffFilter = scope === 'self'
    ? (ownStaffId || '')
    : normalizeStaffId(body?.staffId || body?.staffCode || '');

  const rows = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.COMMISSION_POLICIES, fetcher, 2, 200).catch(() => []);
  const policies = [];
  for (const row of rows) {
    const d = row?.data || {};
    if ((d.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    const rec = { ...d, policyId: d.policyId || row.id };
    const recStaffId = normalizeStaffId(rec.staffId || 'ALL') || 'ALL';
    const recSalesEmail = String(rec.salesEmail || '').trim().toLowerCase();

    if (scope === 'self') {
      const isOwnPolicy = (ownStaffId && recStaffId === ownStaffId)
        || (ownEmail && recSalesEmail && recSalesEmail === ownEmail);
      const isSharedAll = recStaffId === 'ALL';
      if (!isOwnPolicy && !isSharedAll) continue;
      // Never leak colleagues' mentorship pairings inside shared ALL policy
      if (Array.isArray(rec.mentorshipConfigs)) {
        rec.mentorshipConfigs = rec.mentorshipConfigs.filter((m) => {
          const mentor = normalizeStaffId(m?.mentorStaffId || '');
          const mentee = normalizeStaffId(m?.menteeStaffId || '');
          return ownStaffId && (mentor === ownStaffId || mentee === ownStaffId);
        });
      }
    } else if (staffFilter && recStaffId !== staffFilter && recStaffId !== 'ALL') {
      continue;
    }
    policies.push(rec);
  }
  policies.sort((a, b) => String(b.effectiveFrom || '').localeCompare(String(a.effectiveFrom || '')) || (Number(b.version) || 0) - (Number(a.version) || 0));

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    scope,
    canEditPolicies: Boolean(!isPilotPersonaReadOnly(actor) && (canActorMutateVouchers(actor) || actor?.isSuperAdmin === true || actor?.isAccountant === true || actor?.isFounderViewer === true || actor?.isFounder === true)),
    policies,
    activePolicy: policies[0] || null
  }, 200, corsHeaders);
}

function enrichNormalizedPolicyPayload(rawPolicy = {}) {
  const normalized = normalizeCommissionPolicyPayload(rawPolicy);
  normalized.mentorshipConfigs = (normalized.mentorshipConfigs || []).map((m) => ({
    ...m,
    calculationEnabled: false
  }));
  const rawRetention = rawPolicy?.retentionPct ?? rawPolicy?.yearEndRetentionPct;
  const retentionPct = rawRetention !== undefined && rawRetention !== null && String(rawRetention).trim() !== '' && Number.isFinite(Number(rawRetention))
    ? Math.max(0, Math.min(100, Number(rawRetention)))
    : 0;
  const rawKpiTarget = rawPolicy?.kpiTargetVnd;
  const kpiTargetVnd = rawKpiTarget !== undefined && rawKpiTarget !== null && String(rawKpiTarget).trim() !== '' && Number.isFinite(Number(rawKpiTarget)) && Number(rawKpiTarget) > 0
    ? Math.round(Number(rawKpiTarget))
    : null;
  const rawFlatRate = rawPolicy?.flatRatePct;
  const flatRatePct = rawFlatRate !== undefined && rawFlatRate !== null && String(rawFlatRate).trim() !== '' && Number.isFinite(Number(rawFlatRate)) && Number(rawFlatRate) > 0
    ? Math.max(0, Math.min(100, Number(rawFlatRate)))
    : null;
  return {
    ...normalized,
    retentionPct,
    kpiTargetVnd,
    flatRatePct,
    staffName: sanitizeOpsText(rawPolicy?.staffName || '', 80),
    salesEmail: String(rawPolicy?.salesEmail || '').trim().toLowerCase()
  };
}

async function handleSavePolicy(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canActorMutateVouchers(actor) && !actor?.isSuperAdmin && !actor?.isAccountant && !actor?.isFounderViewer && !actor?.isFounder) {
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
  const normalized = enrichNormalizedPolicyPayload(rawPolicy);

  const nowIso = new Date().toISOString();
  const explicitId = cleanOpsDocId(normalized.policyId || '', 48);
  const staffSlug = normalizeStaffId(normalized.staffId || 'ALL') || 'ALL';
  const policyId = explicitId || cleanOpsDocId(`${targetEnv}__${staffSlug}__v${String(normalized.version).padStart(3, '0')}`, 48);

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
        retentionPct: policyDoc.retentionPct,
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

async function handleLockOrder(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canActorLockOrder(actor, config)) {
    return assertActorPermissionOr403(
      actor,
      'canLockOrder',
      corsHeaders,
      'Chỉ Kế toán được chỉ định hoặc Quản trị cấp cao mới có quyền khóa đơn.'
    );
  }
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  if (!orderCode) {
    return jsonResponse({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }
  const reason = sanitizeOpsText(body?.reason ?? body?.note ?? '', 600);
  const nowIso = new Date().toISOString();

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const orderDocName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const snapMap = await tx.batchGet([orderDocName]);
    const orderSnap = snapMap.get(orderDocName);
    if (!orderSnap?.exists || !orderSnap.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }
    const order = { ...orderSnap.data, orderCode };
    if (order.isDeleted === true || order.status === 'deleted') {
      throw Object.assign(new Error('ORDER_ALREADY_DELETED'), { status: 409, code: 'ORDER_ALREADY_DELETED' });
    }
    // Decoupled (#7.5): locking an order MUST NEVER overwrite commissionStatus!
    const preservedCommissionStatus = order.commissionStatus !== undefined ? order.commissionStatus : 'pending';
    const nextOrder = {
      ...order,
      isLocked: true,
      lockedBy: actor.email,
      lockedByName: actor.name,
      lockedAt: nowIso,
      lockNote: reason,
      commissionStatus: preservedCommissionStatus,
      updatedBy: actor.email,
      updatedAt: nowIso
    };
    const syncedOrder = await syncOrderAndIndexInTx(tx, env, nextOrder, { isNew: false });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'lock_order',
      entityType: 'order',
      entityId: orderCode,
      dataEnv: syncedOrder.dataEnv === 'live' ? 'live' : 'pilot',
      detail: { orderCode, reason, preservedCommissionStatus }
    });

    return { order: syncedOrder, lockCommissionCombo: computeLockCommissionCombo(syncedOrder) };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    order: txResult.order,
    lockCommissionCombo: txResult.lockCommissionCombo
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

    // Decoupled (#7.5): unlocking an order MUST NEVER overwrite commissionStatus or approvalStatus!
    const preservedCommissionStatus = order.commissionStatus !== undefined ? order.commissionStatus : 'pending';
    const prevCommId = cleanOpsDocId(order.commissionId || '', 96);
    let existingCommission = null;
    if (prevCommId) {
      const commDocName = fsDocName(env, OPS_COLLECTIONS.COMMISSIONS, prevCommId);
      const commMap = await tx.batchGet([commDocName]);
      const commSnap = commMap.get(commDocName);
      if (commSnap?.exists && commSnap.data) {
        existingCommission = {
          ...commSnap.data,
          commissionId: prevCommId,
          unlockedBy: actor.email,
          unlockedByName: actor.name,
          unlockedAt: nowIso,
          unlockReason: reason,
          updatedAt: nowIso
        };
        tx.set(OPS_COLLECTIONS.COMMISSIONS, prevCommId, existingCommission);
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
      commissionStatus: preservedCommissionStatus,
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
        preservedCommissionStatus,
        previousCommissionId: prevCommId,
        previousLockedBy: order.lockedBy || ''
      }
    });

    return {
      order: syncedOrder,
      commission: existingCommission,
      lockCommissionCombo: computeLockCommissionCombo(syncedOrder)
    };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    order: txResult.order,
    commission: txResult.commission,
    lockCommissionCombo: txResult.lockCommissionCombo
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

  const rawDecision = String(body?.decision || '').trim().toLowerCase();
  let decision = rawDecision;
  if (decision === 'reset' || decision === 'unapprove' || decision === 'unapproved') {
    decision = 'pending';
  } else if (decision === 'approve') {
    decision = 'approved';
  } else if (decision === 'reject') {
    decision = 'rejected';
  }
  if (decision !== 'approved' && decision !== 'rejected' && decision !== 'pending') {
    return jsonResponse(
      {
        ok: false,
        error: 'INVALID_COMMISSION_DECISION',
        message: 'Quyết định hoa hồng chỉ chấp nhận approved, rejected hoặc pending/reset.'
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
    if (isOrderExcludedFromReporting(order)) {
      throw Object.assign(
        new Error('Không thể duyệt hoặc không duyệt hoa hồng cho đơn hàng đã hủy hoặc đã xóa.'),
        { status: 409, code: 'ORDER_NOT_ELIGIBLE_FOR_COMMISSION' }
      );
    }

    // For partially_cancelled orders, load items so commission is computed strictly on active non-cancelled portion
    let orderItems = Array.isArray(order.items) ? order.items : null;
    if (String(order.status || '').toLowerCase() === 'partially_cancelled' && Array.isArray(order.itemIds) && order.itemIds.length > 0) {
      const itemDocNames = order.itemIds.map((id) => fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, cleanOpsDocId(id, 96)));
      const itemSnapMap = await tx.batchGet(itemDocNames);
      const loaded = [];
      for (const dn of itemDocNames) {
        const s = itemSnapMap.get(dn);
        if (s?.exists && s.data) loaded.push(s.data);
      }
      if (loaded.length > 0) orderItems = loaded;
    }

    const effectiveOrder = buildEffectiveOrderForCommission(order, orderItems);
    // NEVER block Accountant/Lan Anh with 409 on missing NET or loyalty grace
    const comm = computeCommissionForOrder(effectiveOrder, config.financeLiveConfig || {});
    const dataEnv = order.dataEnv === 'live' ? 'live' : 'pilot';
    const existingCommSnap = snapMap.get(commDocName);
    const existingComm = existingCommSnap?.exists && existingCommSnap.data ? existingCommSnap.data : {};

    const prevStatus = String(
      existingComm.approvalStatus
      || order.commissionStatus
      || 'pending'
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
      totalReceivable: Math.max(0, Math.round(Number(effectiveOrder.totalReceivable) || 0)),
      totalNet: Math.max(0, Math.round(Number(effectiveOrder.totalNet) || 0)),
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
            approvedAt: nowIso
          }
        : (decision === 'rejected'
          ? {
              rejectedBy: actor.email,
              rejectedByName: actor.name,
              rejectedAt: nowIso
            }
          : {
              resetBy: actor.email,
              resetByName: actor.name,
              resetAt: nowIso
            })),
      createdAt: existingComm.createdAt || nowIso,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.COMMISSIONS, commDocId, commissionDoc);

    // Decoupled (#7.5): Approving/rejecting/resetting commission MUST NEVER force order.isLocked = true or false!
    // Preserve order.isLocked, lockedBy, lockedAt, unlockedBy, unlockedAt 100% independently!
    const preservedIsLocked = order.isLocked === true;
    const nextOrder = {
      ...order,
      isLocked: preservedIsLocked,
      commissionId: commDocId,
      commissionStatus: decision,
      commissionCalcStatus: comm.calcStatus,
      commissionPayoutStatus: payoutStatus,
      salesCommissionAmount,
      companyRetainedAmount,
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
        preservedIsLocked,
        calcStatus: comm.calcStatus,
        payoutStatus,
        warnings: comm.warnings,
        reason
      }
    });

    return {
      order: syncedOrder,
      commission: commissionDoc,
      lockCommissionCombo: computeLockCommissionCombo(syncedOrder)
    };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    order: txResult.order,
    commission: txResult.commission,
    lockCommissionCombo: txResult.lockCommissionCombo
  }, 200, corsHeaders);
}

/* ==================== 6-PILLAR COMMISSION ENGINE 2027 (v6.8.25) ==================== */

export const COMMISSION_2027_EFFECTIVE_DATE = '2027-01-01';

export const COMMISSION_2027_STATUSES = Object.freeze({
  READY: 'READY',
  RULE_MISSING: 'RULE_MISSING',
  PENDING_CONFIRMATION: 'PENDING_CONFIRMATION',
  PENDING_DIRECTOR_DECISION: 'PENDING_DIRECTOR_DECISION',
  PENDING_NET: 'PENDING_NET',
  KPI_GATE_UNMET: 'KPI_GATE_UNMET'
});

export const COMMISSION_2027_STATUS_LABELS = Object.freeze({
  READY: 'Sẵn sàng chi',
  RULE_MISSING: 'Chưa có quy tắc',
  PENDING_CONFIRMATION: 'Chờ xác nhận',
  PENDING_DIRECTOR_DECISION: 'Chờ Giám đốc chốt',
  PENDING_NET: 'Chờ giá NET',
  KPI_GATE_UNMET: 'Chưa đạt KPI điều kiện'
});

export const KPI_GROUP_TYPES = Object.freeze({
  REWARD_OVER_5PCT: 'REWARD_OVER_5PCT',
  PENALTY_95_100: 'PENALTY_95_100',
  REWARD_ONLY_NO_PENALTY: 'REWARD_ONLY_NO_PENALTY',
  NO_KPI: 'NO_KPI',
  KPI_ELIGIBILITY_GATE: 'KPI_ELIGIBILITY_GATE'
});

const VALID_KPI_GROUPS = new Set(Object.values(KPI_GROUP_TYPES));
const VALID_ROLES = new Set(['sales', 'accountant', 'manager']);
const VALID_EXCEPTION_TYPES = new Set(['NONE', 'COMPANY_NET_PROFIT_1PCT']);
const VALID_EMPLOYMENT_STATUSES = new Set(['active', 'resigned_mid_year']);

function toFiniteNumberOrNull(val) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'boolean') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function toStrictBool(val) {
  if (val === true || val === 1) return true;
  if (typeof val === 'string') {
    const s = val.trim().toLowerCase();
    return s === 'true' || s === '1' || s === 'yes';
  }
  return false;
}

function normalizeStaffId(raw) {
  return String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24);
}

function normalizeIsoMonth(raw) {
  const s = String(raw || '').trim();
  const m = /^(\d{4}-\d{2})/.exec(s);
  return m ? m[1] : '';
}

function normalizeStructuredTiers(rawTiers, rowObj = {}) {
  const tiers = [];
  if (Array.isArray(rawTiers)) {
    for (const t of rawTiers) {
      if (!t || typeof t !== 'object') continue;
      const minProfitVnd = toFiniteNumberOrNull(t.minProfitVnd ?? t.min ?? t.minProfit);
      const maxProfitVnd = toFiniteNumberOrNull(t.maxProfitVnd ?? t.max ?? t.maxProfit);
      const ratePct = toFiniteNumberOrNull(t.ratePct ?? t.rate);
      if (minProfitVnd === null || ratePct === null || ratePct < 0 || ratePct > 100) continue;
      tiers.push({
        minProfitVnd: Math.max(0, Math.round(minProfitVnd)),
        maxProfitVnd: maxProfitVnd === null ? null : Math.max(0, Math.round(maxProfitVnd)),
        ratePct
      });
    }
  } else {
    // Support structured numeric columns tier1Min / tier1Max / tier1RatePct .. tier6*
    for (let i = 1; i <= 6; i++) {
      const minVal = toFiniteNumberOrNull(rowObj[`tier${i}Min`] ?? rowObj[`tier${i}MinProfitVnd`]);
      const maxVal = toFiniteNumberOrNull(rowObj[`tier${i}Max`] ?? rowObj[`tier${i}MaxProfitVnd`]);
      const rateVal = toFiniteNumberOrNull(rowObj[`tier${i}RatePct`] ?? rowObj[`tier${i}Rate`]);
      if (minVal === null || rateVal === null || rateVal < 0 || rateVal > 100) continue;
      tiers.push({
        minProfitVnd: Math.max(0, Math.round(minVal)),
        maxProfitVnd: maxVal === null ? null : Math.max(0, Math.round(maxVal)),
        ratePct: rateVal
      });
    }
  }
  tiers.sort((a, b) => a.minProfitVnd - b.minProfitVnd);
  return tiers;
}

/**
 * Pillar 1: Parse normalized Sheet #3 commission parameter tab strictly by structured numeric/enum columns.
 * NEVER reads free-text prose columns into calculation formulas.
 * Empty rule rows are preserved with ruleStatus = 'RULE_MISSING' ('Chưa có quy tắc') — NEVER defaulted to 0%.
 */
export function parseNormalizedCommissionSheetTab(rows = []) {
  if (!Array.isArray(rows) || rows.length === 0) return [];

  let objects = [];
  if (Array.isArray(rows[0])) {
    const headers = rows[0].map((h) => String(h || '').trim());
    for (let i = 1; i < rows.length; i++) {
      const line = Array.isArray(rows[i]) ? rows[i] : [];
      const obj = {};
      headers.forEach((h, idx) => {
        if (h) obj[h] = line[idx];
      });
      objects.push(obj);
    }
  } else {
    objects = rows.filter((r) => r && typeof r === 'object');
  }

  const parsed = [];
  for (const raw of objects) {
    const staffId = normalizeStaffId(raw.staffId || raw.maNv || raw.staffCode);
    if (!staffId) continue;

    const effectiveFrom = normalizeIsoDate(raw.effectiveFrom || '');
    const effectiveTo = normalizeIsoDate(raw.effectiveTo || '');
    const rawRole = String(raw.role || 'sales').trim().toLowerCase();
    const role = VALID_ROLES.has(rawRole) ? rawRole : 'sales';
    const rawKpiGroup = String(raw.kpiGroup || '').trim().toUpperCase();
    const kpiGroup = VALID_KPI_GROUPS.has(rawKpiGroup) ? rawKpiGroup : null;
    const rawException = String(raw.exceptionType || 'NONE').trim().toUpperCase();
    const exceptionType = VALID_EXCEPTION_TYPES.has(rawException) ? rawException : 'NONE';
    const rawEmpStatus = String(raw.employmentStatus || 'active').trim().toLowerCase();
    const employmentStatus = VALID_EMPLOYMENT_STATUSES.has(rawEmpStatus) ? rawEmpStatus : 'active';

    const tiers = normalizeStructuredTiers(raw.tiers, raw);
    const baseRatePct = toFiniteNumberOrNull(raw.baseRatePct);
    const exceptionRatePct = toFiniteNumberOrNull(raw.exceptionRatePct);
    const kpiTargetVnd = toFiniteNumberOrNull(raw.kpiTargetVnd);
    const kpiBonusPct = toFiniteNumberOrNull(raw.kpiBonusPct);
    const kpiPenaltyPct = toFiniteNumberOrNull(raw.kpiPenaltyPct);
    const kpiPenaltyBelow95Pct = toFiniteNumberOrNull(raw.kpiPenaltyBelow95Pct);
    const branchKpiTargetVnd = toFiniteNumberOrNull(raw.branchKpiTargetVnd);
    const branchManagerBonusPct = toFiniteNumberOrNull(raw.branchManagerBonusPct);
    const mentorStartDate = normalizeIsoDate(raw.mentorStartDate || '');

    const hasStructuredRate = tiers.length > 0
      || (baseRatePct !== null && baseRatePct >= 0 && baseRatePct <= 100)
      || exceptionType === 'COMPANY_NET_PROFIT_1PCT';

    const ruleStatus = hasStructuredRate
      ? COMMISSION_2027_STATUSES.READY
      : COMMISSION_2027_STATUSES.RULE_MISSING;

    // Deliberately drop all free-text columns (notes, ghiChu, description, rawFormulaText, etc.)
    parsed.push({
      staffId,
      staffName: sanitizeOpsText(raw.staffName || staffId, 80),
      role,
      branch: sanitizeOpsText(raw.branch || raw.branchCode || '', 40),
      effectiveFrom: effectiveFrom || '2026-01-01',
      effectiveTo,
      tiers,
      baseRatePct: (baseRatePct !== null && baseRatePct >= 0 && baseRatePct <= 100) ? baseRatePct : null,
      kpiGroup,
      kpiTargetVnd: kpiTargetVnd !== null ? Math.max(0, Math.round(kpiTargetVnd)) : null,
      kpiBonusPct: kpiBonusPct !== null ? Math.max(0, Math.min(50, kpiBonusPct)) : 5,
      kpiPenaltyPct: kpiPenaltyPct !== null ? Math.max(0, Math.min(100, kpiPenaltyPct)) : 5,
      kpiPenaltyBelow95Pct: kpiPenaltyBelow95Pct !== null ? Math.max(0, Math.min(100, kpiPenaltyBelow95Pct)) : 10,
      noPenaltyException: toStrictBool(raw.noPenaltyException),
      exceptionType,
      exceptionRatePct: exceptionRatePct !== null ? Math.max(0, Math.min(100, exceptionRatePct)) : 1,
      isBranchManager: toStrictBool(raw.isBranchManager) || role === 'manager',
      branchKpiTargetVnd: branchKpiTargetVnd !== null ? Math.max(0, Math.round(branchKpiTargetVnd)) : null,
      branchManagerBonusPct: branchManagerBonusPct !== null ? Math.max(0, Math.min(50, branchManagerBonusPct)) : 5,
      mentorStaffId: normalizeStaffId(raw.mentorStaffId || ''),
      mentorStartDate,
      employmentStatus,
      ruleStatus,
      ruleStatusLabel: COMMISSION_2027_STATUS_LABELS[ruleStatus]
    });
  }
  return parsed;
}

function selectRuleForStaffOnDate(rules, staffId, refDateIso) {
  const sid = normalizeStaffId(staffId);
  if (!sid) return null;
  const matching = rules.filter((r) => {
    if (r.staffId !== sid) return false;
    if (r.effectiveFrom && refDateIso && r.effectiveFrom > refDateIso) return false;
    if (r.effectiveTo && refDateIso && r.effectiveTo < refDateIso) return false;
    return true;
  });
  if (!matching.length) return null;
  matching.sort((a, b) => String(b.effectiveFrom || '').localeCompare(String(a.effectiveFrom || '')));
  return matching[0];
}

function resolveFlatTierRate(profitVnd, rule) {
  if (!rule) return { ratePct: null, tierLabel: 'Chưa có quy tắc' };
  const tiers = Array.isArray(rule.tiers) ? rule.tiers : [];
  if (tiers.length > 0) {
    const p = Math.max(0, Math.round(Number(profitVnd) || 0));
    let matched = null;
    for (const t of tiers) {
      const aboveMin = p >= t.minProfitVnd;
      const belowMax = t.maxProfitVnd === null || t.maxProfitVnd === undefined || p <= t.maxProfitVnd;
      if (aboveMin && belowMax) {
        matched = t;
      }
    }
    if (!matched && p >= tiers[tiers.length - 1].minProfitVnd && (tiers[tiers.length - 1].maxProfitVnd === null || tiers[tiers.length - 1].maxProfitVnd === undefined)) {
      matched = tiers[tiers.length - 1];
    }
    if (!matched && p < tiers[0].minProfitVnd) {
      matched = tiers[0];
    }
    if (matched) {
      return {
        ratePct: matched.ratePct,
        tierLabel: `${matched.ratePct}% (toàn phần)`
      };
    }
  }
  if (rule.baseRatePct !== null && rule.baseRatePct !== undefined) {
    return { ratePct: rule.baseRatePct, tierLabel: `${rule.baseRatePct}% (cố định)` };
  }
  return { ratePct: null, tierLabel: 'Chưa có quy tắc' };
}

function computeSalesOrderProfit(order) {
  if (!order || typeof order !== 'object') return null;
  if (Number(order.netMissingCount || 0) > 0) return null;
  const tr = toFiniteNumberOrNull(order.totalReceivable);
  const tn = toFiniteNumberOrNull(order.totalNet);
  if (tr === null || tn === null) return null;
  // Pillar 3: totalReceivable - totalNet - directOrderCosts (separate totalNet so it is NEVER subtracted twice; NEVER subtract operatingExpenses for Sales)
  const directCosts = Math.max(0, Math.round(Number(order.directOrderCosts || 0)));
  return Math.round(tr) - Math.round(tn) - directCosts;
}

function computeElapsedMonths(startIso, refMonthYm) {
  if (!startIso || !refMonthYm) return null;
  const mStart = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startIso);
  const mRef = /^(\d{4})-(\d{2})$/.exec(refMonthYm);
  if (!mStart || !mRef) return null;
  const sy = Number(mStart[1]);
  const sm = Number(mStart[2]);
  const ry = Number(mRef[1]);
  const rm = Number(mRef[2]);
  return (ry - sy) * 12 + (rm - sm);
}

function evaluateKpiAdjustment(baseCommissionVnd, eligibleProfitVnd, rule) {
  const kpiGroup = rule?.kpiGroup || KPI_GROUP_TYPES.NO_KPI;
  const target = rule?.kpiTargetVnd !== null && rule?.kpiTargetVnd !== undefined ? Number(rule.kpiTargetVnd) : 0;
  const noPenalty = rule?.noPenaltyException === true;
  let adjustedBase = Math.max(0, Math.round(Number(baseCommissionVnd) || 0));
  let kpiBonusVnd = 0;
  let kpiPenaltyVnd = 0;
  let penaltyWaivedByException = false;
  let gatePassed = true;
  let kpiEvaluation = 'NO_KPI';

  if (kpiGroup === KPI_GROUP_TYPES.NO_KPI) {
    return { adjustedBase, kpiBonusVnd, kpiPenaltyVnd, penaltyWaivedByException, gatePassed, kpiEvaluation };
  }

  if (kpiGroup === KPI_GROUP_TYPES.KPI_ELIGIBILITY_GATE) {
    if (target > 0 && eligibleProfitVnd < target) {
      gatePassed = false;
      adjustedBase = 0;
      kpiEvaluation = 'GATE_UNMET';
    } else {
      kpiEvaluation = 'GATE_PASSED';
    }
    return { adjustedBase, kpiBonusVnd, kpiPenaltyVnd, penaltyWaivedByException, gatePassed, kpiEvaluation };
  }

  if (kpiGroup === KPI_GROUP_TYPES.REWARD_OVER_5PCT || kpiGroup === KPI_GROUP_TYPES.REWARD_ONLY_NO_PENALTY) {
    if (target > 0 && eligibleProfitVnd > target) {
      const bonusPct = Number(rule.kpiBonusPct ?? 5);
      kpiBonusVnd = Math.round((adjustedBase * bonusPct) / 100);
      kpiEvaluation = 'REWARD_OVER_KPI';
    } else {
      kpiEvaluation = 'MET_OR_NO_PENALTY';
    }
    return { adjustedBase, kpiBonusVnd, kpiPenaltyVnd, penaltyWaivedByException, gatePassed, kpiEvaluation };
  }

  if (kpiGroup === KPI_GROUP_TYPES.PENALTY_95_100) {
    if (target > 0) {
      const ratio = eligibleProfitVnd / target;
      if (ratio >= 1) {
        kpiEvaluation = 'KPI_MET_100PCT';
      } else if (noPenalty) {
        // Pillar 4 invariant: noPenaltyException === true ALWAYS beats penalty
        penaltyWaivedByException = true;
        kpiPenaltyVnd = 0;
        kpiEvaluation = 'PENALTY_WAIVED_BY_EXCEPTION';
      } else if (ratio >= 0.95) {
        const pct = Number(rule.kpiPenaltyPct ?? 5);
        kpiPenaltyVnd = Math.round((adjustedBase * pct) / 100);
        kpiEvaluation = 'PENALTY_95_TO_100';
      } else {
        const pct = Number(rule.kpiPenaltyBelow95Pct ?? 10);
        kpiPenaltyVnd = Math.round((adjustedBase * pct) / 100);
        kpiEvaluation = 'PENALTY_BELOW_95';
      }
    } else {
      kpiEvaluation = 'NO_TARGET';
    }
    return { adjustedBase, kpiBonusVnd, kpiPenaltyVnd, penaltyWaivedByException, gatePassed, kpiEvaluation };
  }

  return { adjustedBase, kpiBonusVnd, kpiPenaltyVnd, penaltyWaivedByException, gatePassed, kpiEvaluation };
}

/**
 * Built-in 6-Pillar dummy dataset for Accountant dry-run verification (Pillar 6).
 */
export function buildDefaultCommission2027DryRunDataset() {
  return {
    payoutPeriod: '2027-02',
    mode: 'simulation',
    commission2027ApprovedByAccountant: false,
    confirmedCompanyNetProfitPrevMonth: 180000000,
    sheetRows: [
      {
        staffId: 'NV001',
        staffName: 'Nguyễn Minh Sales',
        role: 'sales',
        branch: 'VPĐN',
        effectiveFrom: '2027-01-01',
        tiers: [
          { minProfitVnd: 0, maxProfitVnd: 19999999, ratePct: 15 },
          { minProfitVnd: 20000000, maxProfitVnd: null, ratePct: 20 }
        ],
        kpiGroup: 'REWARD_OVER_5PCT',
        kpiTargetVnd: 25000000,
        kpiBonusPct: 5,
        employmentStatus: 'active'
      },
      {
        staffId: 'NV002',
        staffName: 'Trần Thu Mentee',
        role: 'sales',
        branch: 'VPĐN',
        effectiveFrom: '2027-01-01',
        tiers: [{ minProfitVnd: 0, maxProfitVnd: null, ratePct: 15 }],
        kpiGroup: 'PENALTY_95_100',
        kpiTargetVnd: 15000000,
        kpiPenaltyPct: 5,
        noPenaltyException: true,
        mentorStaffId: 'NV001',
        mentorStartDate: '2026-08-01',
        employmentStatus: 'active'
      },
      {
        staffId: 'NV003',
        staffName: 'Lê Hoàng Nghỉ Giữa Năm',
        role: 'sales',
        branch: 'VPĐN',
        effectiveFrom: '2027-01-01',
        baseRatePct: 15,
        kpiGroup: 'REWARD_ONLY_NO_PENALTY',
        kpiTargetVnd: 10000000,
        employmentStatus: 'resigned_mid_year'
      },
      {
        staffId: 'NV004',
        staffName: 'Phạm Chưa Có Quy Tắc',
        role: 'sales',
        branch: 'VPĐN',
        effectiveFrom: '2027-01-01',
        kpiGroup: 'NO_KPI'
      },
      {
        staffId: 'NV005',
        staffName: 'Kế Toán Lan Anh',
        role: 'accountant',
        branch: 'VPĐN',
        effectiveFrom: '2027-01-01',
        exceptionType: 'COMPANY_NET_PROFIT_1PCT',
        exceptionRatePct: 1,
        kpiGroup: 'NO_KPI'
      },
      {
        staffId: 'NV006',
        staffName: 'Quản Lý VP Đà Nẵng',
        role: 'manager',
        branch: 'VPĐN',
        effectiveFrom: '2027-01-01',
        baseRatePct: 18,
        kpiGroup: 'NO_KPI',
        isBranchManager: true,
        branchKpiTargetVnd: 40000000,
        branchManagerBonusPct: 5
      }
    ],
    orders: [
      {
        orderCode: 'TIMESBK2026-99',
        staffId: 'NV001',
        branch: 'VPĐN',
        bookingDate: '2026-12-20',
        eligibleDate: '2027-02-05',
        totalReceivable: 30000000,
        totalNet: 24000000,
        directOrderCosts: 1000000,
        operatingExpenses: 9999999,
        status: 'confirmed',
        isFullyPaid: true
      },
      {
        orderCode: 'TIMESBK2027-01',
        staffId: 'NV001',
        branch: 'VPĐN',
        bookingDate: '2027-01-10',
        eligibleDate: '2027-01-20',
        totalReceivable: 45000000,
        totalNet: 30000000,
        directOrderCosts: 0,
        status: 'confirmed',
        isFullyPaid: true
      },
      {
        orderCode: 'TIMESBK2027-02',
        staffId: 'NV001',
        branch: 'VPĐN',
        bookingDate: '2027-01-25',
        eligibleDate: '2027-02-08',
        totalReceivable: 30000000,
        totalNet: 18000000,
        directOrderCosts: 0,
        status: 'confirmed',
        isFullyPaid: true
      },
      {
        orderCode: 'TIMESBK2027-03',
        staffId: 'NV002',
        branch: 'VPĐN',
        bookingDate: '2027-02-04',
        eligibleDate: '2027-02-12',
        totalReceivable: 28000000,
        totalNet: 18000000,
        directOrderCosts: 0,
        status: 'confirmed',
        isFullyPaid: true
      },
      {
        orderCode: 'TIMESBK2027-04',
        staffId: 'NV003',
        branch: 'VPĐN',
        bookingDate: '2027-02-06',
        eligibleDate: '2027-02-15',
        totalReceivable: 22000000,
        totalNet: 14000000,
        directOrderCosts: 0,
        status: 'confirmed',
        isFullyPaid: true
      },
      {
        orderCode: 'TIMESBK2027-05',
        staffId: 'NV004',
        branch: 'VPĐN',
        bookingDate: '2027-02-07',
        eligibleDate: '2027-02-16',
        totalReceivable: 18000000,
        totalNet: 12000000,
        directOrderCosts: 0,
        status: 'confirmed',
        isFullyPaid: true
      },
      {
        orderCode: 'TIMESBK2027-CANCEL',
        staffId: 'NV003',
        branch: 'VPĐN',
        bookingDate: '2027-01-12',
        eligibleDate: '2027-01-18',
        totalReceivable: 15000000,
        totalNet: 10000000,
        directOrderCosts: 0,
        status: 'cancelled',
        wasLockedInClosedPeriod: true,
        previouslyPaidCommissionVnd: 750000
      }
    ]
  };
}

/**
 * 6-Pillar 2027 Commission Batch Engine.
 * Supports dryRunSimulation ('simulation') and guarded production ('live' requires commission2027ApprovedByAccountant === true).
 */
export function computeCommission2027Batch(input = {}) {
  const mode = String(input.mode || (input.dryRun === true ? 'simulation' : 'simulation')).trim().toLowerCase();
  const approvedByAccountant = input.commission2027ApprovedByAccountant === true;
  const payoutPeriod = normalizeIsoMonth(input.payoutPeriod || '') || '2027-01';
  const payoutRefDate = `${payoutPeriod}-01`;

  // Pillar 6: Gate live 2027 mode behind Accountant dummy-data sign-off
  if (mode === 'live' && !approvedByAccountant) {
    return {
      ok: false,
      mode: 'live',
      dryRun: false,
      liveBlocked: true,
      blockCode: 'ACCOUNTANT_SIMULATION_APPROVAL_REQUIRED',
      message: 'Chỉ được bật chế độ tính thật 2027 khi Kế toán đã nghiệm thu bộ dữ liệu giả (commission2027ApprovedByAccountant === true).',
      payoutPeriod,
      rows: [],
      adjustments: [],
      summary: null
    };
  }

  const parsedRules = Array.isArray(input.rules)
    ? input.rules
    : parseNormalizedCommissionSheetTab(input.sheetRows || []);
  const orders = Array.isArray(input.orders) ? input.orders : [];
  const mentorshipPairs = Array.isArray(input.mentorshipPairs) ? input.mentorshipPairs : [];
  const confirmedCompanyNetProfitPrevMonth = toFiniteNumberOrNull(input.confirmedCompanyNetProfitPrevMonth);
  const prevMonthExplicitlyUnconfirmed = input.companyNetProfitPrevMonthConfirmed === false;
  const legacyRatePct = toFiniteNumberOrNull(input.legacyRatePct) ?? 15;

  // Build mentor lookup from both explicit mentorshipPairs and sheet rules
  const mentorRelations = [];
  const seenMentorKey = new Set();
  for (const r of parsedRules) {
    if (r.mentorStaffId) {
      const k = `${r.mentorStaffId}__${r.staffId}`;
      if (!seenMentorKey.has(k)) {
        seenMentorKey.add(k);
        mentorRelations.push({
          mentorStaffId: r.mentorStaffId,
          menteeStaffId: r.staffId,
          mentorStartDate: r.mentorStartDate || ''
        });
      }
    }
  }
  for (const p of mentorshipPairs) {
    if (!p || typeof p !== 'object') continue;
    const mentorStaffId = normalizeStaffId(p.mentorStaffId);
    const menteeStaffId = normalizeStaffId(p.menteeStaffId);
    if (!mentorStaffId || !menteeStaffId) continue;
    const k = `${mentorStaffId}__${menteeStaffId}`;
    if (!seenMentorKey.has(k)) {
      seenMentorKey.add(k);
      mentorRelations.push({
        mentorStaffId,
        menteeStaffId,
        mentorStartDate: normalizeIsoDate(p.mentorStartDate || p.startDate || '')
      });
    }
  }

  // Classify orders & collect Pillar 5 post-lock cancellations
  const nextPeriodAdjustments = [];
  const eligibleOrders = [];
  for (const o of orders) {
    if (!o || typeof o !== 'object') continue;
    const staffId = normalizeStaffId(o.staffId || o.salesStaffId || '');
    const bookingDate = normalizeIsoDate(o.bookingDate || o.bookedDate || o.createdAt || '');
    const bookingMonth = normalizeIsoMonth(bookingDate);
    const eligibleDate = normalizeIsoDate(o.eligibleDate || o.fullPaymentConfirmedAt || '');
    const eligibleMonth = normalizeIsoMonth(eligibleDate);
    const regime = (bookingDate && bookingDate < COMMISSION_2027_EFFECTIVE_DATE) ? 'LEGACY_2026' : 'NEW_2027';

    // Pillar 5: Cancelled after period lock -> negative adjustment line in next period (never mutate locked period)
    if (isOrderExcludedFromReporting(o) || o.cancelledAfterLock === true) {
      if (o.wasLockedInClosedPeriod === true || o.settledInLockedPeriod === true) {
        const prevPaid = Math.max(0, Math.round(Number(o.previouslyPaidCommissionVnd || 0)));
        nextPeriodAdjustments.push({
          type: 'ADJUSTMENT_NEXT_PERIOD',
          orderCode: String(o.orderCode || ''),
          staffId,
          originalBookingMonth: bookingMonth,
          adjustmentPeriod: payoutPeriod,
          deltaCommissionVnd: -prevPaid,
          lockedPeriodUntouched: true,
          reason: 'Đơn hủy sau khi khóa kỳ — điều chỉnh âm ở kỳ sau'
        });
      }
      continue;
    }

    const isFullyPaid = o.isFullyPaid === true || Boolean(eligibleDate);
    if (!isFullyPaid) continue;

    const effectiveO = buildEffectiveOrderForCommission(o, o.items || null);
    const orderProfitVnd = computeSalesOrderProfit(effectiveO);
    eligibleOrders.push({
      ...o,
      staffId,
      branch: sanitizeOpsText(o.branch || o.branchCode || '', 40),
      bookingDate,
      bookingMonth,
      eligibleDate,
      eligibleMonth,
      regime,
      orderProfitVnd
    });
  }

  // Group eligible orders by (staffId, bookingMonth, regime) for Pillar 2 retroactive recalculation
  const staffIds = new Set();
  for (const r of parsedRules) staffIds.add(r.staffId);
  for (const o of eligibleOrders) if (o.staffId) staffIds.add(o.staffId);
  for (const adj of nextPeriodAdjustments) if (adj.staffId) staffIds.add(adj.staffId);

  // Track monthly eligible profit per staff for Mentor & Branch Manager calculations
  const currentPeriodProfitByStaff = new Map();
  const branchProfitMap = new Map();
  const branchKpiSalesSet = new Map(); // branch -> Set(staffId) STRICTLY excluding managers

  for (const sid of staffIds) {
    const rule = selectRuleForStaffOnDate(parsedRules, sid, payoutRefDate);
    const branchKey = foldVi(rule?.branch || '');
    if (
      rule
      && branchKey
      && rule.role === 'sales'
      && rule.isBranchManager !== true
      && rule.kpiGroup
      && rule.kpiGroup !== KPI_GROUP_TYPES.NO_KPI
      && (rule.kpiTargetVnd === null || rule.kpiTargetVnd >= 0)
    ) {
      if (!branchKpiSalesSet.has(branchKey)) branchKpiSalesSet.set(branchKey, new Set());
      branchKpiSalesSet.get(branchKey).add(sid);
    }
  }

  for (const o of eligibleOrders) {
    if (o.orderProfitVnd === null) continue;
    // Profit credited to current payoutPeriod (or bookingMonth == payoutPeriod) for mentor/branch tracking
    if (o.eligibleMonth === payoutPeriod || o.bookingMonth === payoutPeriod) {
      currentPeriodProfitByStaff.set(o.staffId, (currentPeriodProfitByStaff.get(o.staffId) || 0) + o.orderProfitVnd);
    }
    const bKey = foldVi(o.branch || '');
    if (bKey && (o.eligibleMonth === payoutPeriod || o.bookingMonth === payoutPeriod)) {
      branchProfitMap.set(bKey, (branchProfitMap.get(bKey) || 0) + o.orderProfitVnd);
    }
  }

  // Compute Mentor bonuses per mentorStaffId (Pillar 4)
  const mentorBonusByMentor = new Map();
  const mentorWarningsByMentor = new Map();
  for (const rel of mentorRelations) {
    const menteeProfit = currentPeriodProfitByStaff.get(rel.menteeStaffId) || 0;
    if (menteeProfit < 6000000) continue;
    if (!rel.mentorStartDate) {
      if (!mentorWarningsByMentor.has(rel.mentorStaffId)) mentorWarningsByMentor.set(rel.mentorStaffId, []);
      mentorWarningsByMentor.get(rel.mentorStaffId).push(`MENTOR_START_DATE_MISSING:${rel.menteeStaffId}`);
      continue;
    }
    const elapsed = computeElapsedMonths(rel.mentorStartDate, payoutPeriod);
    if (elapsed === null || elapsed < 0) continue;
    let mentorRatePct = 0;
    if (elapsed < 12) mentorRatePct = 10;
    else if (elapsed < 24) mentorRatePct = 5;
    else mentorRatePct = 0;
    const bonus = Math.round((menteeProfit * mentorRatePct) / 100);
    if (!mentorBonusByMentor.has(rel.mentorStaffId)) {
      mentorBonusByMentor.set(rel.mentorStaffId, { total: 0, details: [] });
    }
    const entry = mentorBonusByMentor.get(rel.mentorStaffId);
    entry.total += bonus;
    entry.details.push({
      menteeStaffId: rel.menteeStaffId,
      menteeProfitVnd: menteeProfit,
      mentorStartDate: rel.mentorStartDate,
      elapsedMonths: elapsed,
      mentorRatePct,
      bonusVnd: bonus
    });
  }

  const rows = [];
  for (const sid of Array.from(staffIds).sort()) {
    const rule = selectRuleForStaffOnDate(parsedRules, sid, payoutRefDate);
    const staffOrders = eligibleOrders.filter((o) => o.staffId === sid);
    const staffAdjList = nextPeriodAdjustments.filter((a) => a.staffId === sid);
    const nextPeriodAdjVnd = staffAdjList.reduce((s, a) => s + a.deltaCommissionVnd, 0);

    // Pillar 1: Blank/missing rule => RULE_MISSING ('Chưa có quy tắc')
    if (!rule || rule.ruleStatus === COMMISSION_2027_STATUSES.RULE_MISSING) {
      const orderProfitSum = staffOrders.reduce((s, o) => s + (o.orderProfitVnd || 0), 0);
      rows.push({
        staffId: sid,
        staffName: rule?.staffName || sid,
        role: rule?.role || 'sales',
        branch: rule?.branch || (staffOrders[0]?.branch || ''),
        regime: 'NEW_2027',
        regimeLabel: '2027 mới',
        bookingMonth: staffOrders[0]?.bookingMonth || payoutPeriod,
        payoutPeriod,
        orderProfitVnd: orderProfitSum,
        kpiGroup: rule?.kpiGroup || null,
        tierRatePct: null,
        tierLabel: 'Chưa có quy tắc',
        baseCommissionVnd: null,
        kpiBonusVnd: 0,
        kpiPenaltyVnd: 0,
        mentorBonusVnd: 0,
        branchManagerBonusVnd: 0,
        grossCommissionVnd: null,
        retained5PctVnd: null,
        retroactiveAdjustmentVnd: 0,
        nextPeriodAdjustmentVnd: nextPeriodAdjVnd,
        netPayableThisPeriodVnd: null,
        statusCode: COMMISSION_2027_STATUSES.RULE_MISSING,
        statusLabel: COMMISSION_2027_STATUS_LABELS.RULE_MISSING,
        warnings: ['RULE_MISSING']
      });
      continue;
    }

    // Pillar 3: Accountant Lan Anh 1% exception (COMPANY_NET_PROFIT_1PCT)
    if (rule.exceptionType === 'COMPANY_NET_PROFIT_1PCT') {
      const hasConfirmedProfit = confirmedCompanyNetProfitPrevMonth !== null && !prevMonthExplicitlyUnconfirmed;
      if (!hasConfirmedProfit) {
        rows.push({
          staffId: sid,
          staffName: rule.staffName,
          role: rule.role,
          branch: rule.branch,
          regime: 'NEW_2027',
          regimeLabel: '2027 mới',
          bookingMonth: payoutPeriod,
          payoutPeriod,
          orderProfitVnd: null,
          kpiGroup: rule.kpiGroup || KPI_GROUP_TYPES.NO_KPI,
          tierRatePct: rule.exceptionRatePct,
          tierLabel: `${rule.exceptionRatePct}% LN công ty tháng trước`,
          baseCommissionVnd: null,
          kpiBonusVnd: 0,
          kpiPenaltyVnd: 0,
          mentorBonusVnd: 0,
          branchManagerBonusVnd: 0,
          grossCommissionVnd: null,
          retained5PctVnd: 0,
          retroactiveAdjustmentVnd: 0,
          nextPeriodAdjustmentVnd: nextPeriodAdjVnd,
          netPayableThisPeriodVnd: null,
          statusCode: COMMISSION_2027_STATUSES.PENDING_CONFIRMATION,
          statusLabel: COMMISSION_2027_STATUS_LABELS.PENDING_CONFIRMATION,
          warnings: ['COMPANY_NET_PROFIT_PREV_MONTH_UNCONFIRMED']
        });
        continue;
      }

      const gross = Math.round((Math.max(0, confirmedCompanyNetProfitPrevMonth) * rule.exceptionRatePct) / 100);
      // Pillar 5: Accountant ALWAYS has 0% retention
      const retained = rule.role === 'accountant' ? 0 : Math.round(gross * 0.05);
      rows.push({
        staffId: sid,
        staffName: rule.staffName,
        role: rule.role,
        branch: rule.branch,
        regime: 'NEW_2027',
        regimeLabel: '2027 mới',
        bookingMonth: payoutPeriod,
        payoutPeriod,
        orderProfitVnd: confirmedCompanyNetProfitPrevMonth,
        kpiGroup: rule.kpiGroup || KPI_GROUP_TYPES.NO_KPI,
        tierRatePct: rule.exceptionRatePct,
        tierLabel: `${rule.exceptionRatePct}% LN công ty tháng trước`,
        baseCommissionVnd: gross,
        kpiBonusVnd: 0,
        kpiPenaltyVnd: 0,
        mentorBonusVnd: 0,
        branchManagerBonusVnd: 0,
        grossCommissionVnd: gross,
        retained5PctVnd: retained,
        retroactiveAdjustmentVnd: 0,
        nextPeriodAdjustmentVnd: nextPeriodAdjVnd,
        netPayableThisPeriodVnd: gross - retained + nextPeriodAdjVnd,
        statusCode: COMMISSION_2027_STATUSES.READY,
        statusLabel: COMMISSION_2027_STATUS_LABELS.READY,
        warnings: []
      });
      continue;
    }

    // Separate Legacy (< 2027-01-01) vs New 2027 (>= 2027-01-01) orders for this staff
    const legacyOrders = staffOrders.filter((o) => o.regime === 'LEGACY_2026' && o.eligibleMonth === payoutPeriod);
    const new2027Orders = staffOrders.filter((o) => o.regime === 'NEW_2027');

    // Pillar 2: Legacy 2026 orders paid late in payoutPeriod -> processed under legacy rule in current period
    if (legacyOrders.length > 0) {
      const legacyProfit = legacyOrders.reduce((s, o) => s + (o.orderProfitVnd || 0), 0);
      const legacyGross = Math.round((Math.max(0, legacyProfit) * legacyRatePct) / 100);
      const legacyRetained = rule.role === 'accountant' ? 0 : Math.round(legacyGross * 0.05);
      const legacyStatus = rule.employmentStatus === 'resigned_mid_year'
        ? COMMISSION_2027_STATUSES.PENDING_DIRECTOR_DECISION
        : COMMISSION_2027_STATUSES.READY;
      rows.push({
        staffId: sid,
        staffName: rule.staffName,
        role: rule.role,
        branch: rule.branch,
        regime: 'LEGACY_2026',
        regimeLabel: '2026 cũ',
        bookingMonth: legacyOrders[0].bookingMonth,
        payoutPeriod,
        orderProfitVnd: legacyProfit,
        kpiGroup: KPI_GROUP_TYPES.NO_KPI,
        tierRatePct: legacyRatePct,
        tierLabel: `${legacyRatePct}% (quy chế 2026 cũ)`,
        baseCommissionVnd: legacyGross,
        kpiBonusVnd: 0,
        kpiPenaltyVnd: 0,
        mentorBonusVnd: 0,
        branchManagerBonusVnd: 0,
        grossCommissionVnd: legacyGross,
        retained5PctVnd: legacyRetained,
        retroactiveAdjustmentVnd: 0,
        nextPeriodAdjustmentVnd: 0,
        netPayableThisPeriodVnd: legacyGross - legacyRetained,
        lockedPeriodUntouched: true,
        statusCode: legacyStatus,
        statusLabel: COMMISSION_2027_STATUS_LABELS[legacyStatus],
        warnings: []
      });
    }

    // Pillar 2 (New 2027): Group by bookingMonth to handle same-month + late full-payment retroactive recalculation
    const byBookingMonth = new Map();
    for (const o of new2027Orders) {
      const bm = o.bookingMonth || payoutPeriod;
      if (!byBookingMonth.has(bm)) byBookingMonth.set(bm, []);
      byBookingMonth.get(bm).push(o);
    }

    // Current payoutPeriod row (if staff has current month orders, mentor bonus, branch manager bonus, or adjustments)
    const mentorInfo = mentorBonusByMentor.get(sid) || { total: 0, details: [] };
    const mentorWarnings = mentorWarningsByMentor.get(sid) || [];

    // Pillar 4: Branch Manager Bonus — requires branchProfit > branchKpiTarget AND >= 6 KPI Sales (excluding manager)
    let branchManagerBonusVnd = 0;
    let branchManagerEligible = false;
    let branchKpiSalesCount = 0;
    if (rule.isBranchManager === true) {
      const bKey = foldVi(rule.branch || '');
      const bProfit = branchProfitMap.get(bKey) || 0;
      const bTarget = Number(rule.branchKpiTargetVnd || 0);
      branchKpiSalesCount = branchKpiSalesSet.get(bKey)?.size || 0;
      if (bTarget > 0 && bProfit > bTarget && branchKpiSalesCount >= 6) {
        branchManagerEligible = true;
        branchManagerBonusVnd = Math.round(((bProfit - bTarget) * Number(rule.branchManagerBonusPct ?? 5)) / 100);
      }
    }

    // Retroactive recalculation for prior 2027 bookingMonths with orders newly eligible in payoutPeriod
    let totalRetroactiveDeltaVnd = 0;
    const retroactiveDetails = [];
    for (const [bm, bmOrders] of byBookingMonth.entries()) {
      if (bm >= payoutPeriod) continue;
      const lateOrdersInThisPayout = bmOrders.filter((o) => o.eligibleMonth === payoutPeriod);
      if (lateOrdersInThisPayout.length === 0) continue;

      const earlierOrders = bmOrders.filter((o) => o.eligibleMonth && o.eligibleMonth < payoutPeriod);
      const profitBefore = earlierOrders.reduce((s, o) => s + (o.orderProfitVnd || 0), 0);
      const profitAfter = profitBefore + lateOrdersInThisPayout.reduce((s, o) => s + (o.orderProfitVnd || 0), 0);

      const tierBefore = resolveFlatTierRate(profitBefore, rule);
      const tierAfter = resolveFlatTierRate(profitAfter, rule);

      const baseBefore = profitBefore > 0 && tierBefore.ratePct !== null
        ? Math.round((profitBefore * tierBefore.ratePct) / 100)
        : 0;
      const baseAfter = profitAfter > 0 && tierAfter.ratePct !== null
        ? Math.round((profitAfter * tierAfter.ratePct) / 100)
        : 0;

      const kpiBefore = evaluateKpiAdjustment(baseBefore, profitBefore, rule);
      const kpiAfter = evaluateKpiAdjustment(baseAfter, profitAfter, rule);

      const commBefore = Math.max(0, kpiBefore.adjustedBase + kpiBefore.kpiBonusVnd - kpiBefore.kpiPenaltyVnd);
      const commAfter = Math.max(0, kpiAfter.adjustedBase + kpiAfter.kpiBonusVnd - kpiAfter.kpiPenaltyVnd);
      const deltaVnd = commAfter - commBefore;
      totalRetroactiveDeltaVnd += deltaVnd;
      retroactiveDetails.push({
        bookingMonth: bm,
        payoutPeriod,
        profitBeforeVnd: profitBefore,
        profitAfterVnd: profitAfter,
        rateBeforePct: tierBefore.ratePct,
        rateAfterPct: tierAfter.ratePct,
        commissionBeforeVnd: commBefore,
        commissionAfterVnd: commAfter,
        retroactiveDeltaVnd: deltaVnd,
        lockedPeriodUntouched: true
      });
    }

    // Current payoutPeriod bookingMonth orders
    const currentOrders = (byBookingMonth.get(payoutPeriod) || []).filter((o) => o.eligibleMonth === payoutPeriod);
    const hasCurrentActivity = currentOrders.length > 0
      || totalRetroactiveDeltaVnd !== 0
      || nextPeriodAdjVnd !== 0
      || mentorInfo.total > 0
      || mentorWarnings.length > 0
      || branchManagerBonusVnd > 0
      || (legacyOrders.length === 0 && staffOrders.length === 0);

    if (hasCurrentActivity) {
      const currentProfit = currentOrders.reduce((s, o) => s + (o.orderProfitVnd || 0), 0);
      const tierInfo = resolveFlatTierRate(currentProfit, rule);
      const rawBase = currentProfit > 0 && tierInfo.ratePct !== null
        ? Math.round((currentProfit * tierInfo.ratePct) / 100)
        : 0;
      const kpiRes = evaluateKpiAdjustment(rawBase, currentProfit, rule);

      const grossCurrent = Math.max(
        0,
        kpiRes.adjustedBase + kpiRes.kpiBonusVnd - kpiRes.kpiPenaltyVnd + mentorInfo.total + branchManagerBonusVnd
      );
      const totalEarnedWithRetro = grossCurrent + totalRetroactiveDeltaVnd;
      // Pillar 5: 5% retention for ALL Sales (0% for Accountant)
      const retained5PctVnd = rule.role === 'accountant'
        ? 0
        : Math.round(Math.max(0, totalEarnedWithRetro) * 0.05);
      const netPayableThisPeriodVnd = totalEarnedWithRetro - retained5PctVnd + nextPeriodAdjVnd;

      let statusCode = COMMISSION_2027_STATUSES.READY;
      if (rule.employmentStatus === 'resigned_mid_year') {
        statusCode = COMMISSION_2027_STATUSES.PENDING_DIRECTOR_DECISION;
      } else if (!kpiRes.gatePassed && currentOrders.length > 0) {
        statusCode = COMMISSION_2027_STATUSES.KPI_GATE_UNMET;
      }

      rows.push({
        staffId: sid,
        staffName: rule.staffName,
        role: rule.role,
        branch: rule.branch,
        regime: 'NEW_2027',
        regimeLabel: '2027 mới',
        bookingMonth: payoutPeriod,
        payoutPeriod,
        orderProfitVnd: currentProfit,
        kpiGroup: rule.kpiGroup || KPI_GROUP_TYPES.NO_KPI,
        kpiEvaluation: kpiRes.kpiEvaluation,
        penaltyWaivedByException: kpiRes.penaltyWaivedByException,
        tierRatePct: tierInfo.ratePct,
        tierLabel: tierInfo.tierLabel,
        baseCommissionVnd: kpiRes.adjustedBase,
        kpiBonusVnd: kpiRes.kpiBonusVnd,
        kpiPenaltyVnd: kpiRes.kpiPenaltyVnd,
        mentorBonusVnd: mentorInfo.total,
        mentorDetails: mentorInfo.details,
        branchManagerBonusVnd,
        branchManagerEligible,
        branchKpiSalesCount,
        grossCommissionVnd: totalEarnedWithRetro,
        retained5PctVnd,
        yearEndRetentionPoolVnd: retained5PctVnd,
        retroactiveAdjustmentVnd: totalRetroactiveDeltaVnd,
        retroactiveDetails,
        nextPeriodAdjustmentVnd: nextPeriodAdjVnd,
        netPayableThisPeriodVnd,
        employmentStatus: rule.employmentStatus,
        lockedPeriodUntouched: true,
        statusCode,
        statusLabel: COMMISSION_2027_STATUS_LABELS[statusCode],
        warnings: [...mentorWarnings]
      });
    }
  }

  const summary = {
    staffRowsCount: rows.length,
    totalGrossCommissionVnd: rows.reduce((s, r) => s + (Number(r.grossCommissionVnd) || 0), 0),
    totalRetained5PctVnd: rows.reduce((s, r) => s + (Number(r.retained5PctVnd) || 0), 0),
    totalRetroactiveVnd: rows.reduce((s, r) => s + (Number(r.retroactiveAdjustmentVnd) || 0), 0),
    totalNextPeriodAdjustmentVnd: rows.reduce((s, r) => s + (Number(r.nextPeriodAdjustmentVnd) || 0), 0),
    totalNetPayableVnd: rows.reduce((s, r) => s + (Number(r.netPayableThisPeriodVnd) || 0), 0),
    ruleMissingCount: rows.filter((r) => r.statusCode === COMMISSION_2027_STATUSES.RULE_MISSING).length,
    pendingConfirmationCount: rows.filter((r) => r.statusCode === COMMISSION_2027_STATUSES.PENDING_CONFIRMATION).length,
    pendingDirectorDecisionCount: rows.filter((r) => r.statusCode === COMMISSION_2027_STATUSES.PENDING_DIRECTOR_DECISION).length
  };

  return {
    ok: true,
    mode: mode === 'live' ? 'live' : 'simulation',
    dryRun: mode !== 'live',
    liveBlocked: false,
    commission2027ApprovedByAccountant: approvedByAccountant,
    payoutPeriod,
    rows,
    adjustments: nextPeriodAdjustments,
    summary
  };
}

async function handleSimulateCommission2027(actor, body, config, corsHeaders) {
  const finCfg = config?.financeLiveConfig || {};
  const defaults = buildDefaultCommission2027DryRunDataset();
  const payload = {
    payoutPeriod: body?.payoutPeriod || defaults.payoutPeriod,
    mode: body?.mode === 'live' ? 'live' : 'simulation',
    commission2027ApprovedByAccountant: body?.commission2027ApprovedByAccountant !== undefined
      ? body.commission2027ApprovedByAccountant === true
      : finCfg.commission2027ApprovedByAccountant === true,
    confirmedCompanyNetProfitPrevMonth: body?.confirmedCompanyNetProfitPrevMonth !== undefined
      ? body.confirmedCompanyNetProfitPrevMonth
      : defaults.confirmedCompanyNetProfitPrevMonth,
    sheetRows: Array.isArray(body?.sheetRows) && body.sheetRows.length ? body.sheetRows : defaults.sheetRows,
    orders: Array.isArray(body?.orders) && body.orders.length ? body.orders : defaults.orders,
    mentorshipPairs: Array.isArray(body?.mentorshipPairs) ? body.mentorshipPairs : []
  };

  const result = computeCommission2027Batch(payload);
  return jsonResponse({
    ...result,
    simulatedBy: actor?.email || '',
    simulatedAt: new Date().toISOString()
  }, result.liveBlocked ? 409 : 200, corsHeaders);
}

/* ==================== v6.9.5 MONTHLY TIERED COMMISSION BOARD & IMMUTABLE CLOSURE ([13.1]) ==================== */

function hasUsablePolicyFormula(policy) {
  if (!policy || typeof policy !== 'object') return false;
  const rawTiers = Array.isArray(policy.profitTiers)
    ? policy.profitTiers
    : (Array.isArray(policy.tiers) ? policy.tiers : []);
  const validTiers = rawTiers.filter((t) => t && Number.isFinite(Number(t.ratePct)) && Number(t.ratePct) >= 0);
  if (validTiers.length > 0) return true;
  if (Number.isFinite(Number(policy.flatRatePct)) && Number(policy.flatRatePct) > 0) return true;
  return false;
}

function buildStaffLookupFromProfiles(staffRows = []) {
  const byStaffId = new Map();
  const byEmail = new Map();
  for (const row of (Array.isArray(staffRows) ? staffRows : [])) {
    const sd = row?.data || {};
    const sid = normalizeStaffId(sd.staffId || sd.staffCode || row.id || '');
    const email = String(sd.email || sd.staffEmail || sd.workEmail || sd.loginEmail || '').trim().toLowerCase();
    const branchCode = formatCanonicalBranchCode(sd.branchCode || sd.branch || sd.office || '');
    const branchLabel = OPS_BRANCH_LABELS[branchCode] || sanitizeOpsText(sd.branch || sd.office || branchCode || '', 40);
    const rec = {
      staffId: sid,
      salesEmail: email,
      staffName: sanitizeOpsText(sd.fullName || sd.name || sd.displayName || sid || email, 80),
      branchCode,
      branchLabel,
      role: String(sd.staffRole || sd.role || 'sales').trim().toLowerCase(),
      kpiTargetVnd: toFiniteNumberOrNull(sd.kpiTargetVnd)
    };
    if (sid) byStaffId.set(sid, rec);
    if (email) byEmail.set(email, rec);
  }
  return { byStaffId, byEmail };
}

function extractKpiTargetsForMonth(kpiRows = [], targetEnv, ym) {
  const mapByStaffId = new Map();
  for (const row of (Array.isArray(kpiRows) ? kpiRows : [])) {
    const kd = row?.data || {};
    if (kd.dataEnv && (kd.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    const docYm = normalizeIsoMonth(kd.ym || kd.period || kd.month || '');
    const idMatches = String(row.id || '').includes(ym);
    if (docYm && docYm !== ym) continue;
    if (!docYm && !idMatches) continue;
    if (Array.isArray(kd.targets)) {
      for (const t of kd.targets) {
        const sid = normalizeStaffId(t?.staffId || t?.staffCode || '');
        const val = toFiniteNumberOrNull(t?.kpiTargetVnd ?? t?.targetProfitVnd ?? t?.targetProfit);
        if (sid && val !== null && val > 0) mapByStaffId.set(sid, Math.round(val));
      }
    } else if (kd.targets && typeof kd.targets === 'object') {
      for (const [k, v] of Object.entries(kd.targets)) {
        const sid = normalizeStaffId(k);
        const val = typeof v === 'object' && v !== null
          ? toFiniteNumberOrNull(v.kpiTargetVnd ?? v.targetProfitVnd ?? v.amount)
          : toFiniteNumberOrNull(v);
        if (sid && val !== null && val > 0) mapByStaffId.set(sid, Math.round(val));
      }
    }
  }
  return mapByStaffId;
}

function resolveEffectivePolicyForStaff(envPolicies = [], ym, staffId, salesEmail) {
  const cutoffEnd = `${ym}-31`;
  const cutoffStart = `${ym}-01`;
  const effective = envPolicies.filter((p) => {
    if (!p || typeof p !== 'object') return false;
    const from = normalizeIsoDate(p.effectiveFrom || '');
    const to = normalizeIsoDate(p.effectiveTo || '');
    if (from && from > cutoffEnd) return false;
    if (to && to < cutoffStart) return false;
    return true;
  });

  const sid = normalizeStaffId(staffId || '');
  const email = String(salesEmail || '').trim().toLowerCase();

  const personal = effective.find((p) => {
    const pSid = normalizeStaffId(p.staffId || '');
    const pEmail = String(p.salesEmail || '').trim().toLowerCase();
    return (sid && pSid && pSid === sid) || (email && pEmail && pEmail === email);
  });
  if (personal && hasUsablePolicyFormula(personal)) {
    return {
      policy: personal,
      policyScope: 'personal',
      policySourceLabel: 'Quy chế riêng'
    };
  }

  const shared = effective.find((p) => normalizeStaffId(p.staffId || 'ALL') === 'ALL' && hasUsablePolicyFormula(p));
  if (shared) {
    return {
      policy: shared,
      policyScope: 'shared',
      policySourceLabel: 'Quy chế chung'
    };
  }

  return {
    policy: null,
    policyScope: 'none',
    policySourceLabel: 'Chưa khai báo'
  };
}

function buildClosureDocId(targetEnv, periodKey) {
  return cleanOpsDocId(`${targetEnv}__${periodKey}`, 64);
}

function buildAdjustmentDocId(targetEnv, adjustmentId) {
  return cleanOpsDocId(`${targetEnv}__${adjustmentId}`, 120);
}

async function computeMonthlyCommissionDataset({
  env,
  saToken,
  actor,
  targetEnv,
  ym,
  scope,
  ownStaffId,
  fetcher,
  alreadyCreditedOverrideByStaff = null
}) {
  const [orderRows, policyRows, staffRows, kpiRows, commRows, closureRows, adjustmentRows] = await Promise.all([
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDERS, fetcher),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.COMMISSION_POLICIES, fetcher, 2, 200).catch(() => []),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, fetcher, 2, 250).catch(() => []),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.KPI_TARGETS, fetcher, 2, 100).catch(() => []),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.COMMISSIONS, fetcher, 3, 400).catch(() => []),
    listCollectionBounded(env, saToken, COMMISSION_CLOSURES_COLLECTION, fetcher, 2, 100).catch(() => []),
    listCollectionBounded(env, saToken, COMMISSION_ADJUSTMENTS_COLLECTION, fetcher, 2, 200).catch(() => [])
  ]);

  const resolvedOwnStaffId = ownStaffId || resolveActorOwnStaffId(actor, staffRows);
  const ownEmail = String(actor?.email || '').trim().toLowerCase();
  const actorBranchCode = formatCanonicalBranchCode(actor?.branchCode || actor?.branch || '');

  const { byStaffId, byEmail } = buildStaffLookupFromProfiles(staffRows);
  const staffBranchByEmail = {};
  for (const [email, rec] of byEmail.entries()) {
    if (rec.branchCode) staffBranchByEmail[email] = rec.branchCode;
  }
  const scopeOpts = { staffBranchByEmail };

  const kpiTargetsByStaff = extractKpiTargetsForMonth(kpiRows, targetEnv, ym);

  const envPolicies = [];
  for (const row of policyRows) {
    const pd = row?.data || {};
    if ((pd.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    envPolicies.push({ ...pd, policyId: pd.policyId || row.id });
  }
  envPolicies.sort((a, b) => String(b.effectiveFrom || '').localeCompare(String(a.effectiveFrom || '')) || (Number(b.version) || 0) - (Number(a.version) || 0));

  // Locate locked period closure snapshot if exists
  let periodClosure = null;
  for (const cRow of closureRows) {
    const cd = cRow?.data || {};
    if ((cd.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    if (String(cd.periodKey || '') === ym) {
      periodClosure = { ...cd, closureId: cd.closureId || cRow.id };
      break;
    }
  }
  const isPeriodLocked = Boolean(periodClosure && periodClosure.periodStatus === 'LOCKED');

  // Load items only if partially_cancelled orders exist
  const itemsByOrder = new Map();
  const hasAnyPartial = orderRows.some((r) => String(r?.data?.status || '').trim().toLowerCase() === 'partially_cancelled');
  if (hasAnyPartial) {
    const itemRows = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDER_ITEMS, fetcher, 4, 400).catch(() => []);
    for (const iRow of itemRows) {
      const idata = iRow?.data || {};
      const oc = String(idata.orderCode || '').trim().toUpperCase();
      if (!oc) continue;
      if (!itemsByOrder.has(oc)) itemsByOrder.set(oc, []);
      itemsByOrder.get(oc).push({ itemId: iRow.id, ...idata });
    }
  }

  // Track already credited / paid commissions per staff in this month from ops_commissions
  const creditedFromCommDocs = new Map();
  const paidFromCommDocs = new Map();
  for (const row of commRows) {
    const cd = row?.data || {};
    if ((cd.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    const cYm = normalizeIsoMonth(cd.periodKey || cd.ym || cd.lockedAt || cd.approvedAt || cd.createdAt || '');
    if (cYm && cYm !== ym) continue;
    const cEmail = String(cd.salesEmail || '').trim().toLowerCase();
    const cSid = normalizeStaffId(cd.staffId || byEmail.get(cEmail)?.staffId || '');
    const key = cSid || cEmail;
    if (!key) continue;
    const creditedAmt = Math.max(0, Math.round(Number(cd.alreadyCreditedCommission ?? cd.creditedCommission ?? 0) || 0));
    const payoutStatus = String(cd.payoutStatus || '').trim().toLowerCase();
    const paidAmt = payoutStatus === 'paid'
      ? Math.max(0, Math.round(Number(cd.paidCommissionAmount ?? cd.salesCommissionAmount ?? 0) || 0))
      : 0;
    if (creditedAmt > 0) creditedFromCommDocs.set(key, (creditedFromCommDocs.get(key) || 0) + creditedAmt);
    else if (paidAmt > 0) creditedFromCommDocs.set(key, (creditedFromCommDocs.get(key) || 0) + paidAmt);
    if (paidAmt > 0) paidFromCommDocs.set(key, (paidFromCommDocs.get(key) || 0) + paidAmt);
  }

  // Group active orders in period ym by staff
  const staffBuckets = new Map();
  const ensureStaffBucket = (staffId, salesEmail, fallbackName = '', fallbackBranch = '') => {
    const sid = normalizeStaffId(staffId || '');
    const email = String(salesEmail || '').trim().toLowerCase();
    const prof = (sid && byStaffId.get(sid)) || (email && byEmail.get(email)) || null;
    const finalSid = sid || prof?.staffId || '';
    const finalEmail = email || prof?.salesEmail || '';
    const key = finalSid || finalEmail || 'UNASSIGNED';
    if (!staffBuckets.has(key)) {
      const bc = prof?.branchCode || formatCanonicalBranchCode(fallbackBranch || '');
      staffBuckets.set(key, {
        staffKey: key,
        staffId: finalSid || key,
        salesEmail: finalEmail,
        staffName: sanitizeOpsText(prof?.staffName || fallbackName || finalEmail || finalSid || 'Chưa phân công', 80),
        branchCode: bc,
        branchLabel: OPS_BRANCH_LABELS[bc] || sanitizeOpsText(prof?.branchLabel || fallbackBranch || bc || '', 40),
        kpiTargetVnd: kpiTargetsByStaff.get(finalSid) || prof?.kpiTargetVnd || null,
        orders: [],
        alreadyCreditedFromOrders: 0,
        paidFromOrders: 0
      });
    }
    return staffBuckets.get(key);
  };

  for (const row of orderRows) {
    const d = row?.data || {};
    const orderCode = String(d.orderCode || row.id || '').trim().toUpperCase();
    if (!orderCode) continue;
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    if (isOrderExcludedFromReporting(d)) continue;

    const order = { ...d, orderCode, dataEnv: recEnv };
    const refDate = toVnIsoDate(order.bookedDate || order.bookingDate || order.createdAt || order.orderDate || order.checkIn || '');
    if (ym && (!refDate || !refDate.startsWith(ym))) continue;

    const orderSalesEmail = String(order.salesEmail || order.createdBy || '').trim().toLowerCase();
    const orderStaffId = normalizeStaffId(order.staffId || order.salesStaffId || byEmail.get(orderSalesEmail)?.staffId || '');

    // Enforce RBAC scope strictly
    if (scope === 'self') {
      const matchSelf = (resolvedOwnStaffId && orderStaffId && orderStaffId === resolvedOwnStaffId)
        || (ownEmail && orderSalesEmail && orderSalesEmail === ownEmail);
      if (!matchSelf) continue;
    } else if (!isOrderInCommissionScope(actor, order, scope, scopeOpts)) {
      continue;
    }

    const effectiveOrder = buildEffectiveOrderForCommission(order, itemsByOrder.get(orderCode) || order.items || null);
    const hasMissingNet = order.missingNet === true
      || order.hasNet === false
      || Number(order.netMissingCount || 0) > 0
      || (effectiveOrder.orderProfit === null || effectiveOrder.orderProfit === undefined)
      || (effectiveOrder.totalPayable === null && effectiveOrder.totalNet === null);

    const totalReceivable = Math.max(0, Math.round(Number(effectiveOrder.totalReceivable) || 0));
    const totalPayableRaw = effectiveOrder.totalPayable ?? effectiveOrder.totalNet;
    const totalPayable = hasMissingNet || totalPayableRaw === null || totalPayableRaw === undefined
      ? null
      : Math.max(0, Math.round(Number(totalPayableRaw) || 0));
    const baseProfit = hasMissingNet
      ? null
      : (Number.isFinite(Number(effectiveOrder.orderProfit))
        ? Math.max(0, Math.round(Number(effectiveOrder.orderProfit)))
        : Math.max(0, totalReceivable - (totalPayable || 0)));

    const hasExplicitReceived = order.actualReceived !== undefined && order.actualReceived !== null;
    const actualReceived = hasExplicitReceived ? Math.max(0, Math.round(Number(order.actualReceived) || 0)) : totalReceivable;
    const rawCommStatus = String(order.commissionStatus || 'pending').trim().toLowerCase();
    const approvalStatus = rawCommStatus === 'rejected'
      ? 'rejected'
      : ((rawCommStatus === 'approved' || rawCommStatus === 'locked' || rawCommStatus === 'paid') ? 'approved' : 'pending');
    const payoutStatus = String(order.commissionPayoutStatus || 'unpaid').trim().toLowerCase();

    const isFullyCollected = order.isFullyPaid === true
      || (order.isFullyPaid !== false && (!hasExplicitReceived || totalReceivable <= 0 || actualReceived >= totalReceivable))
      || approvalStatus === 'approved'
      || payoutStatus === 'paid';

    const bucket = ensureStaffBucket(
      orderStaffId,
      orderSalesEmail,
      order.salesName || '',
      resolveScopedRecordBranchCode(order, scopeOpts) || order.branch || ''
    );

    const orderCredited = Math.max(0, Math.round(Number(order.alreadyCreditedCommission ?? order.previousPaidCommission ?? 0) || 0));
    if (orderCredited > 0) bucket.alreadyCreditedFromOrders += orderCredited;
    if (payoutStatus === 'paid' && Number(order.salesCommissionAmount) > 0) {
      bucket.paidFromOrders += Math.round(Number(order.salesCommissionAmount));
    }

    const eligibilityStatus = hasMissingNet
      ? 'missing_net'
      : (isFullyCollected ? 'eligible' : 'pending_collection');

    bucket.orders.push({
      orderCode,
      guestRepName: sanitizeOpsText(order.guestRepName || '', 80),
      primaryServiceName: sanitizeOpsText(order.primaryServiceName || '', 120),
      bookedDate: refDate,
      checkIn: String(order.checkIn || '').slice(0, 10),
      checkOut: String(order.checkOut || '').slice(0, 10),
      status: String(order.status || 'confirmed'),
      totalReceivable,
      actualReceived,
      totalPayable,
      baseProfit,
      missingNet: hasMissingNet,
      netMissingCount: hasMissingNet ? Math.max(1, Number(order.netMissingCount || 1)) : 0,
      isFullyCollected,
      eligibilityStatus,
      isLocked: order.isLocked === true,
      approvalStatus,
      payoutStatus,
      lockCommissionCombo: computeLockCommissionCombo(order),
      customerSource: sanitizeOpsText(order.customerSource || 'all', 32)
    });
  }

  // Ensure Sales self-view ALWAYS has their own row even if 0 orders this month
  if (scope === 'self' && staffBuckets.size === 0) {
    ensureStaffBucket(resolvedOwnStaffId, ownEmail, actor?.name || ownEmail, actorBranchCode);
  }

  // Ensure any staff present in a LOCKED closure snapshot still appears (even if all orders were later cancelled!)
  const lockedSnapshotsByKey = new Map();
  if (isPeriodLocked && Array.isArray(periodClosure?.staffSnapshots)) {
    for (const snap of periodClosure.staffSnapshots) {
      if (!snap || typeof snap !== 'object') continue;
      const sSid = normalizeStaffId(snap.staffId || '');
      const sEmail = String(snap.salesEmail || '').trim().toLowerCase();
      if (scope === 'self') {
        const matchSelf = (resolvedOwnStaffId && sSid === resolvedOwnStaffId)
          || (ownEmail && sEmail && sEmail === ownEmail);
        if (!matchSelf) continue;
      } else if (scope === 'branch') {
        const snapBc = formatCanonicalBranchCode(snap.branchCode || snap.branchLabel || '');
        if (!actorBranchCode || snapBc !== actorBranchCode) continue;
      }
      const key = sSid || sEmail;
      if (key) {
        lockedSnapshotsByKey.set(key, snap);
        ensureStaffBucket(sSid, sEmail, snap.staffName || '', snap.branchCode || '');
      }
    }
  }

  // Build rows (1 row per staff) using computeMonthlyTieredCommission
  const rows = [];
  const detectedVariances = [];

  for (const bucket of staffBuckets.values()) {
    const policyInfo = resolveEffectivePolicyForStaff(envPolicies, ym, bucket.staffId, bucket.salesEmail);
    const policy = policyInfo.policy;
    const effectiveKpiTarget = bucket.kpiTargetVnd || policy?.kpiTargetVnd || null;

    const collectedAndMissing = bucket.orders.filter((o) => o.eligibilityStatus === 'eligible' || o.eligibilityStatus === 'missing_net');
    const allNonMissing = bucket.orders.filter((o) => !o.missingNet);
    const missingNetOrdersCount = bucket.orders.filter((o) => o.missingNet).length;

    const priorCredited = Math.max(
      0,
      Math.round(
        Number(
          alreadyCreditedOverrideByStaff?.[bucket.staffId]
          ?? alreadyCreditedOverrideByStaff?.[bucket.salesEmail]
          ?? (bucket.alreadyCreditedFromOrders || creditedFromCommDocs.get(bucket.staffId) || creditedFromCommDocs.get(bucket.salesEmail) || 0)
        ) || 0
      )
    );

    // Pass 1: base tiered calculation to obtain eligible profit & base commission
    const rawEligibleCalc = computeMonthlyTieredCommission({
      eligibleOrders: collectedAndMissing,
      policy,
      alreadyCreditedCommission: priorCredited
    });

    const eligibleProfitVnd = rawEligibleCalc.totalEligibleProfitVnd;
    const kpiPct = effectiveKpiTarget && effectiveKpiTarget > 0
      ? Math.round((eligibleProfitVnd / effectiveKpiTarget) * 100)
      : null;

    let bonusVnd = 0;
    let penaltyVnd = 0;
    if (rawEligibleCalc.ok && rawEligibleCalc.fullTierCommission !== null && kpiPct !== null && policy) {
      if (kpiPct > 100 && Number(policy.kpiBonusPct) > 0) {
        bonusVnd = Math.round((rawEligibleCalc.fullTierCommission * Number(policy.kpiBonusPct)) / 100);
      } else if (kpiPct < 100 && policy.kpiPenaltyEnabled === true && Number(policy.kpiPenaltyPct) > 0) {
        penaltyVnd = Math.round((rawEligibleCalc.fullTierCommission * Number(policy.kpiPenaltyPct)) / 100);
      }
    }
    const retentionPct = policy && Number.isFinite(Number(policy.retentionPct)) ? Number(policy.retentionPct) : 0;

    // Pass 2: final eligible monthly tiered calculation via Wave 0 engine
    const eligibleCalc = computeMonthlyTieredCommission({
      eligibleOrders: collectedAndMissing,
      policy,
      alreadyCreditedCommission: priorCredited,
      kpiPct,
      bonusVnd,
      penaltyVnd,
      retentionPct
    });

    // Projected calculation (includes pending-collection orders)
    const projectedCalc = computeMonthlyTieredCommission({
      eligibleOrders: allNonMissing,
      policy,
      alreadyCreditedCommission: priorCredited,
      kpiPct,
      bonusVnd,
      penaltyVnd,
      retentionPct
    });

    const liveFullTierCommission = eligibleCalc.fullTierCommission;
    const liveEligibleCommission = eligibleCalc.ok && liveFullTierCommission !== null
      ? Math.max(0, liveFullTierCommission + eligibleCalc.bonusVnd - eligibleCalc.penaltyVnd)
      : null;
    const liveProjectedCommission = projectedCalc.ok && projectedCalc.fullTierCommission !== null
      ? Math.max(0, projectedCalc.fullTierCommission + projectedCalc.bonusVnd - projectedCalc.penaltyVnd)
      : liveEligibleCommission;

    // Enrich per-order breakdown with estimated commission & Vietnamese labels
    const enrichedOrders = bucket.orders.map((o) => {
      let eligibilityLabel = 'Đủ tiền · chờ chốt';
      if (o.missingNet) eligibilityLabel = 'Thiếu NET';
      else if (o.eligibilityStatus === 'pending_collection') eligibilityLabel = 'Chưa đủ thu';
      else if (isPeriodLocked) eligibilityLabel = 'Đã chốt kỳ';
      else if (o.payoutStatus === 'paid') eligibilityLabel = 'Đã chi';

      const estComm = (!o.missingNet && eligibleCalc.appliedRatePct !== null && o.baseProfit !== null)
        ? Math.round((o.baseProfit * eligibleCalc.appliedRatePct) / 100)
        : ((!o.missingNet && projectedCalc.appliedRatePct !== null && o.baseProfit !== null)
          ? Math.round((o.baseProfit * projectedCalc.appliedRatePct) / 100)
          : null);

      return {
        ...o,
        eligibilityLabel,
        appliedRatePct: eligibleCalc.appliedRatePct ?? projectedCalc.appliedRatePct ?? null,
        estimatedCommissionVnd: estComm
      };
    }).sort((a, b) => String(b.bookedDate || b.orderCode).localeCompare(String(a.bookedDate || a.orderCode)));

    const paidCommissionVnd = Math.max(
      0,
      bucket.paidFromOrders || paidFromCommDocs.get(bucket.staffId) || paidFromCommDocs.get(bucket.salesEmail) || 0
    );

    const lockedSnap = lockedSnapshotsByKey.get(bucket.staffId) || lockedSnapshotsByKey.get(bucket.salesEmail) || null;
    if (isPeriodLocked && lockedSnap) {
      const lockedFullComm = Number(lockedSnap.fullTierCommission ?? lockedSnap.lockedCommission ?? 0);
      const recomputedForDiff = liveFullTierCommission === null ? 0 : liveFullTierCommission;
      let varianceDraft = null;
      if (recomputedForDiff !== lockedFullComm) {
        varianceDraft = createLockedPeriodAdjustment({
          periodKey: ym,
          staffId: bucket.staffId,
          orderCode: enrichedOrders[0]?.orderCode || 'PERIOD_DELTA',
          lockedSnapshot: { ...lockedSnap, periodKey: ym, staffId: bucket.staffId, lockedCommission: lockedFullComm },
          recomputedCommission: recomputedForDiff,
          reason: `Chênh lệch phát sinh sau khi kỳ ${ym} đã chốt (khóa: ${lockedFullComm.toLocaleString('vi-VN')}đ, tính lại: ${recomputedForDiff.toLocaleString('vi-VN')}đ).`,
          actorEmail: actor?.email || ''
        });
        detectedVariances.push(varianceDraft);
      }

      rows.push({
        staffId: bucket.staffId,
        staffName: lockedSnap.staffName || bucket.staffName,
        salesEmail: bucket.salesEmail,
        branchCode: lockedSnap.branchCode || bucket.branchCode,
        branchLabel: lockedSnap.branchLabel || bucket.branchLabel,
        policyId: lockedSnap.policyId || policy?.policyId || '',
        policyScope: lockedSnap.policyScope || policyInfo.policyScope,
        policySourceLabel: lockedSnap.policySourceLabel || policyInfo.policySourceLabel,
        eligibleProfitVnd: lockedSnap.eligibleProfitVnd ?? 0,
        kpiTargetVnd: lockedSnap.kpiTargetVnd ?? effectiveKpiTarget,
        kpiPct: lockedSnap.kpiPct ?? kpiPct,
        appliedRatePct: lockedSnap.appliedRatePct ?? null,
        appliedTierLabel: lockedSnap.appliedTierLabel || '',
        projectedCommission: lockedSnap.projectedCommission ?? lockedFullComm,
        eligibleCommission: lockedSnap.eligibleCommission ?? lockedFullComm,
        fullTierCommission: lockedFullComm,
        alreadyCreditedCommission: lockedSnap.alreadyCreditedCommission ?? priorCredited,
        catchUpDelta: lockedSnap.catchUpDelta ?? 0,
        bonusVnd: lockedSnap.bonusVnd ?? 0,
        penaltyVnd: lockedSnap.penaltyVnd ?? 0,
        bonusPenaltyNetVnd: (lockedSnap.bonusVnd ?? 0) - (lockedSnap.penaltyVnd ?? 0),
        retentionPct: lockedSnap.retentionPct ?? retentionPct,
        retentionAmount: lockedSnap.retentionAmount ?? 0,
        netPayout: lockedSnap.netPayout ?? 0,
        lockedCommission: lockedFullComm,
        paidCommission: paidCommissionVnd,
        missingNetCount: lockedSnap.missingNetCount ?? missingNetOrdersCount,
        ordersCount: enrichedOrders.length,
        orders: enrichedOrders,
        statusCode: 'LOCKED',
        statusLabel: 'Đã chốt',
        isPeriodLocked: true,
        lockedPeriodUntouched: true,
        hasPostLockVariance: Boolean(varianceDraft),
        variancePreview: varianceDraft
      });
      continue;
    }

    let statusCode = 'READY_TO_LOCK';
    let statusLabel = 'Chờ chốt';
    if (eligibleCalc.status === 'INSUFFICIENT_DATA') {
      statusCode = 'INSUFFICIENT_DATA';
      statusLabel = 'Chưa đủ dữ liệu';
    } else if (eligibleCalc.status === 'MISSING_NET' || eligibleCalc.status === 'PARTIAL_MISSING_NET') {
      statusCode = 'MISSING_NET';
      statusLabel = 'Thiếu NET';
    }

    rows.push({
      staffId: bucket.staffId,
      staffName: bucket.staffName,
      salesEmail: bucket.salesEmail,
      branchCode: bucket.branchCode,
      branchLabel: bucket.branchLabel,
      policyId: policy?.policyId || '',
      policyScope: policyInfo.policyScope,
      policySourceLabel: policyInfo.policySourceLabel,
      eligibleProfitVnd: eligibleCalc.status === 'MISSING_NET' ? null : eligibleProfitVnd,
      kpiTargetVnd: effectiveKpiTarget,
      kpiPct,
      appliedRatePct: eligibleCalc.appliedRatePct,
      appliedTierLabel: eligibleCalc.appliedTier?.label || (eligibleCalc.appliedRatePct !== null ? `${eligibleCalc.appliedRatePct}%` : 'Chưa khai báo'),
      projectedCommission: liveProjectedCommission,
      eligibleCommission: liveEligibleCommission,
      fullTierCommission: eligibleCalc.fullTierCommission,
      alreadyCreditedCommission: eligibleCalc.alreadyCreditedCommission,
      catchUpDelta: eligibleCalc.catchUpDelta,
      bonusVnd: eligibleCalc.bonusVnd,
      penaltyVnd: eligibleCalc.penaltyVnd,
      bonusPenaltyNetVnd: eligibleCalc.ok ? (eligibleCalc.bonusVnd - eligibleCalc.penaltyVnd) : null,
      retentionPct: eligibleCalc.retentionPct,
      retentionAmount: eligibleCalc.retentionAmount,
      netPayout: eligibleCalc.netPayout,
      lockedCommission: 0,
      paidCommission: paidCommissionVnd,
      missingNetCount: missingNetOrdersCount,
      ordersCount: enrichedOrders.length,
      orders: enrichedOrders,
      statusCode,
      statusLabel,
      isPeriodLocked: false,
      lockedPeriodUntouched: true,
      hasPostLockVariance: false,
      variancePreview: null
    });
  }

  rows.sort((a, b) => (Number(b.eligibleProfitVnd) || -1) - (Number(a.eligibleProfitVnd) || -1) || a.staffName.localeCompare(b.staffName, 'vi'));

  // Filter adjustments by env & RBAC scope
  const adjustments = [];
  for (const aRow of adjustmentRows) {
    const ad = aRow?.data || {};
    if ((ad.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    const adjSid = normalizeStaffId(ad.staffId || '');
    const adjEmail = String(ad.salesEmail || '').trim().toLowerCase();
    if (scope === 'self') {
      const matchSelf = (resolvedOwnStaffId && adjSid === resolvedOwnStaffId)
        || (ownEmail && adjEmail && adjEmail === ownEmail);
      if (!matchSelf) continue;
    } else if (scope === 'branch') {
      const prof = (adjSid && byStaffId.get(adjSid)) || (adjEmail && byEmail.get(adjEmail));
      const adjBc = formatCanonicalBranchCode(ad.branchCode || prof?.branchCode || '');
      if (!actorBranchCode || adjBc !== actorBranchCode) continue;
    }
    if (ym && ad.periodKey && String(ad.periodKey) !== ym) continue;
    adjustments.push({ ...ad, adjustmentDocId: aRow.id });
  }
  adjustments.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  // Build staffDirectory for Screen 2 ("Cách tính hoa hồng") — STRICTLY scoped (Sales NEVER sees colleagues!)
  const staffDirectoryMap = new Map();
  const addDirEntry = (sid, email, name, branchCode, branchLabel) => {
    const cleanSid = normalizeStaffId(sid || '');
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (scope === 'self') {
      const matchSelf = (resolvedOwnStaffId && cleanSid === resolvedOwnStaffId)
        || (ownEmail && cleanEmail && cleanEmail === ownEmail);
      if (!matchSelf) return;
    } else if (scope === 'branch') {
      const bc = formatCanonicalBranchCode(branchCode || '');
      if (!actorBranchCode || bc !== actorBranchCode) return;
    }
    const key = cleanSid || cleanEmail;
    if (!key || key === 'ALL' || key === 'UNASSIGNED') return;
    if (!staffDirectoryMap.has(key)) {
      const pInfo = resolveEffectivePolicyForStaff(envPolicies, ym, cleanSid, cleanEmail);
      staffDirectoryMap.set(key, {
        staffId: cleanSid || key,
        salesEmail: cleanEmail,
        staffName: sanitizeOpsText(name || cleanSid || cleanEmail, 80),
        branchCode: formatCanonicalBranchCode(branchCode || ''),
        branchLabel: branchLabel || OPS_BRANCH_LABELS[formatCanonicalBranchCode(branchCode || '')] || '',
        policyScope: pInfo.policyScope,
        policySourceLabel: pInfo.policyScope === 'personal' ? 'Quy chế riêng' : (pInfo.policyScope === 'shared' ? 'Quy chế chung' : 'Chưa khai báo'),
        hasPersonalPolicy: pInfo.policyScope === 'personal'
      });
    }
  };
  for (const r of rows) addDirEntry(r.staffId, r.salesEmail, r.staffName, r.branchCode, r.branchLabel);
  if (scope !== 'self') {
    for (const prof of byStaffId.values()) {
      addDirEntry(prof.staffId, prof.salesEmail, prof.staffName, prof.branchCode, prof.branchLabel);
    }
  }
  const staffDirectory = Array.from(staffDirectoryMap.values()).sort((a, b) => a.staffName.localeCompare(b.staffName, 'vi'));

  // Aggregate 4 KPI totals + footer totals
  let projectedCommission = 0;
  let eligibleCommission = 0;
  let yearEndRetention = 0;
  let estimatedPayout = 0;
  let lockedCommission = 0;
  let paidCommission = 0;
  let totalEligibleProfitVnd = 0;
  let totalBaseCommissionVnd = 0;
  let totalBonusVnd = 0;
  let totalPenaltyVnd = 0;
  let missingNetOrdersCount = 0;
  let insufficientDataStaffCount = 0;

  for (const r of rows) {
    if (r.eligibleProfitVnd !== null && Number.isFinite(Number(r.eligibleProfitVnd))) {
      totalEligibleProfitVnd += Number(r.eligibleProfitVnd);
    }
    if (r.projectedCommission !== null && Number.isFinite(Number(r.projectedCommission))) {
      projectedCommission += Number(r.projectedCommission);
    }
    if (r.eligibleCommission !== null && Number.isFinite(Number(r.eligibleCommission))) {
      eligibleCommission += Number(r.eligibleCommission);
    }
    if (r.fullTierCommission !== null && Number.isFinite(Number(r.fullTierCommission))) {
      totalBaseCommissionVnd += Number(r.fullTierCommission);
    }
    if (Number.isFinite(Number(r.bonusVnd))) totalBonusVnd += Number(r.bonusVnd);
    if (Number.isFinite(Number(r.penaltyVnd))) totalPenaltyVnd += Number(r.penaltyVnd);
    if (r.retentionAmount !== null && Number.isFinite(Number(r.retentionAmount))) {
      yearEndRetention += Number(r.retentionAmount);
    }
    if (r.netPayout !== null && Number.isFinite(Number(r.netPayout))) {
      estimatedPayout += Number(r.netPayout);
    }
    lockedCommission += Number(r.lockedCommission) || 0;
    paidCommission += Number(r.paidCommission) || 0;
    missingNetOrdersCount += Number(r.missingNetCount) || 0;
    if (r.statusCode === 'INSUFFICIENT_DATA') insufficientDataStaffCount += 1;
  }

  const pendingAdjustments = adjustments.filter((a) => a.status === 'PENDING_APPROVAL');

  return {
    ym,
    periodClosure,
    periodStatus: isPeriodLocked ? 'LOCKED' : 'OPEN',
    rows,
    staffDirectory,
    adjustments,
    pendingAdjustments,
    detectedVariances,
    summary: {
      projectedCommission,
      eligibleCommission,
      yearEndRetention,
      estimatedPayout,
      lockedCommission,
      paidCommission,
      totalEligibleProfitVnd,
      totalBaseCommissionVnd,
      totalBonusVnd,
      totalPenaltyVnd,
      totalBonusPenaltyNetVnd: totalBonusVnd - totalPenaltyVnd,
      missingNetOrdersCount,
      insufficientDataStaffCount,
      pendingAdjustmentsCount: pendingAdjustments.length,
      staffCount: rows.length
    }
  };
}

async function handleMonthlyBoard(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const scope = resolveActorScope(actor);

  let ownStaffId = resolveActorOwnStaffId(actor);
  if (scope === 'self' && !ownStaffId) {
    const staffRows = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, fetcher, 2, 250).catch(() => []);
    ownStaffId = resolveActorOwnStaffId(actor, staffRows);
  }

  // Hard Sales privacy lock (T23-M13): passing colleague staffId/salesEmail => 403 COMMISSION_SCOPE_FORBIDDEN
  const scopeBlock = assertSalesReadScopeOr403(actor, body, corsHeaders, {
    ownStaffId,
    allowAllStaffId: false
  });
  if (scopeBlock) return scopeBlock;

  const ym = normalizeIsoMonth(body?.ym || body?.month || body?.periodKey || '') || getVnDateParts().ym;

  const dataset = await computeMonthlyCommissionDataset({
    env,
    saToken,
    actor,
    targetEnv,
    ym,
    scope,
    ownStaffId,
    fetcher
  });

  // Apply UI-level search/branch/status filters on rows (only after RBAC clamping)
  const reqBranch = scope === 'company' ? formatCanonicalBranchCode(body?.branchCode || body?.branch || '') : '';
  const reqStatus = String(body?.statusFilter || body?.status || 'all').trim().toUpperCase();
  const reqQuery = foldVi(body?.q || body?.query || '');

  let filteredRows = dataset.rows;
  if (reqBranch) {
    filteredRows = filteredRows.filter((r) => formatCanonicalBranchCode(r.branchCode || r.branchLabel) === reqBranch);
  }
  if (reqStatus && reqStatus !== 'ALL') {
    filteredRows = filteredRows.filter((r) => r.statusCode === reqStatus);
  }
  if (reqQuery) {
    filteredRows = filteredRows.filter((r) => foldVi(`${r.staffName} ${r.staffId} ${r.salesEmail} ${r.branchLabel}`).includes(reqQuery));
  }

  const missingCount = dataset.summary.missingNetOrdersCount;
  const warningBanner = missingCount > 0
    ? `${missingCount} đơn thiếu NET: chưa tính tiền. Duyệt đơn ≠ chốt hoa hồng ≠ đã chi. Không tự phát sinh phiếu chi.`
    : 'Duyệt đơn ≠ chốt hoa hồng ≠ đã chi. Không tự phát sinh phiếu chi.';

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    scope,
    ym,
    periodKey: ym,
    periodStatus: dataset.periodStatus,
    periodClosure: dataset.periodClosure,
    effectiveFrom: COMMISSION_2027_EFFECTIVE_DATE,
    canLockPeriod: isCommissionLockOrApprovalAuthority(actor),
    canReviewAdjustments: isCommissionLockOrApprovalAuthority(actor),
    canEditPolicies: Boolean(!isPilotPersonaReadOnly(actor) && (canActorMutateVouchers(actor) || actor?.isSuperAdmin === true || actor?.isAccountant === true || actor?.isFounderViewer === true || actor?.isFounder === true)),
    projectedCommission: dataset.summary.projectedCommission,
    eligibleCommission: dataset.summary.eligibleCommission,
    yearEndRetention: dataset.summary.yearEndRetention,
    estimatedPayout: dataset.summary.estimatedPayout,
    summary: dataset.summary,
    rows: filteredRows,
    staffDirectory: dataset.staffDirectory,
    adjustments: dataset.adjustments,
    pendingAdjustments: dataset.pendingAdjustments,
    detectedVariances: dataset.detectedVariances,
    warningBanner
  }, 200, corsHeaders);
}

async function handlePreviewPolicy(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const scope = resolveActorScope(actor);
  let ownStaffId = resolveActorOwnStaffId(actor);
  if (scope === 'self' && !ownStaffId) {
    const staffRows = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, fetcher, 2, 250).catch(() => []);
    ownStaffId = resolveActorOwnStaffId(actor, staffRows);
  }

  const rawPolicy = (body?.policy && typeof body.policy === 'object') ? body.policy : (body || {});
  const scopeCheckBody = {
    staffId: body?.staffId || body?.staffCode || body?.targetStaffId || rawPolicy?.staffId || rawPolicy?.staffCode || '',
    salesEmail: body?.salesEmail || body?.staffEmail || rawPolicy?.salesEmail || rawPolicy?.staffEmail || ''
  };
  const scopeBlock = assertSalesReadScopeOr403(actor, scopeCheckBody, corsHeaders, {
    ownStaffId,
    allowAllStaffId: true
  });
  if (scopeBlock) return scopeBlock;

  const normalized = enrichNormalizedPolicyPayload(rawPolicy);
  const sampleOrdersInput = Array.isArray(body?.sampleOrders) && body.sampleOrders.length > 0
    ? body.sampleOrders
    : [{
        orderCode: 'PREVIEW_SAMPLE',
        totalReceivable: Math.max(0, Math.round(Number(body?.sampleProfitVnd ?? 40000000) || 0)),
        totalPayable: 0,
        baseProfit: Math.max(0, Math.round(Number(body?.sampleProfitVnd ?? 40000000) || 0))
      }];

  const preview = computeMonthlyTieredCommission({
    eligibleOrders: sampleOrdersInput,
    policy: hasUsablePolicyFormula(normalized) ? normalized : null,
    alreadyCreditedCommission: Number(body?.alreadyCreditedCommission ?? body?.previousPaidCommission ?? 0) || 0,
    kpiPct: (body?.kpiPct !== undefined && body?.kpiPct !== null && body?.kpiPct !== '') ? Number(body.kpiPct) : null,
    bonusVnd: Number(body?.bonusVnd || 0) || 0,
    penaltyVnd: Number(body?.penaltyVnd || 0) || 0,
    retentionPct: (body?.retentionPct !== undefined && body?.retentionPct !== null && body?.retentionPct !== '')
      ? Number(body.retentionPct)
      : normalized.retentionPct
  });

  // Dry-run ONLY — ZERO Firestore writes!
  return jsonResponse({
    ok: true,
    dryRun: true,
    persisted: false,
    staffId: normalized.staffId,
    policy: normalized,
    preview
  }, 200, corsHeaders);
}

async function handleLockPeriod(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!isCommissionLockOrApprovalAuthority(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'COMMISSION_LOCK_FORBIDDEN',
        message: 'Chỉ Kế toán tổng hợp, Founder hoặc Quản trị cấp cao mới được chốt kỳ hoa hồng.'
      },
      403,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const periodKey = normalizeIsoMonth(body?.periodKey || body?.ym || body?.month || '') || getVnDateParts().ym;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodKey)) {
    return jsonResponse({ ok: false, error: 'INVALID_PERIOD_KEY', message: 'Kỳ chốt phải có định dạng YYYY-MM.' }, 400, corsHeaders);
  }

  const note = sanitizeOpsText(body?.note || '', 500);
  const nowIso = new Date().toISOString();
  const closureDocId = buildClosureDocId(targetEnv, periodKey);

  // Pre-compute live monthly snapshot across company scope (before transaction)
  const dataset = await computeMonthlyCommissionDataset({
    env,
    saToken,
    actor,
    targetEnv,
    ym: periodKey,
    scope: 'company',
    ownStaffId: '',
    fetcher
  });

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const closureDocName = fsDocName(env, COMMISSION_CLOSURES_COLLECTION, closureDocId);
    const snapMap = await tx.batchGet([closureDocName]);
    const existingSnap = snapMap.get(closureDocName);

    // [13.1] HARD IMMUTABILITY: NEVER overwrite or retroactively edit an already locked period!
    if (existingSnap?.exists && existingSnap.data?.periodStatus === 'LOCKED') {
      throw Object.assign(
        new Error(`Kỳ hoa hồng ${periodKey} đã chốt và khóa bất biến, tuyệt đối không được ghi đè hồi tố.`),
        { status: 409, code: 'PERIOD_ALREADY_LOCKED' }
      );
    }

    const staffSnapshots = dataset.rows.map((r) => ({
      staffId: r.staffId,
      staffName: r.staffName,
      salesEmail: r.salesEmail,
      branchCode: r.branchCode,
      branchLabel: r.branchLabel,
      policyId: r.policyId,
      policyScope: r.policyScope,
      policySourceLabel: r.policySourceLabel,
      eligibleProfitVnd: r.eligibleProfitVnd,
      kpiTargetVnd: r.kpiTargetVnd,
      kpiPct: r.kpiPct,
      appliedRatePct: r.appliedRatePct,
      appliedTierLabel: r.appliedTierLabel,
      projectedCommission: r.projectedCommission,
      eligibleCommission: r.eligibleCommission,
      fullTierCommission: r.fullTierCommission,
      lockedCommission: r.fullTierCommission ?? 0,
      alreadyCreditedCommission: r.alreadyCreditedCommission,
      catchUpDelta: r.catchUpDelta,
      bonusVnd: r.bonusVnd,
      penaltyVnd: r.penaltyVnd,
      retentionPct: r.retentionPct,
      retentionAmount: r.retentionAmount,
      netPayout: r.netPayout,
      missingNetCount: r.missingNetCount,
      ordersCount: r.ordersCount,
      orderCodes: (r.orders || []).map((o) => o.orderCode)
    }));

    const closureDoc = {
      closureId: closureDocId,
      periodKey,
      dataEnv: targetEnv,
      periodStatus: 'LOCKED',
      effectiveFrom: COMMISSION_2027_EFFECTIVE_DATE,
      immutable: true,
      autoCreatedPaymentVouchers: false,
      paymentVouchersCreated: 0,
      stepSeparation: {
        orderApproved: true,
        commissionLocked: true,
        payoutDisbursed: false
      },
      note,
      summary: dataset.summary,
      staffSnapshots,
      lockedBy: actor.email,
      lockedByName: actor.name,
      lockedAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    // Write ONLY to ops_commission_closures + audit log; NEVER create PC payment vouchers!
    tx.set(COMMISSION_CLOSURES_COLLECTION, closureDocId, closureDoc);

    appendOpsAuditInTx(tx, {
      actor,
      action: 'lock_commission_period',
      entityType: 'commission_closure',
      entityId: closureDocId,
      dataEnv: targetEnv,
      detail: {
        periodKey,
        staffCount: staffSnapshots.length,
        eligibleCommission: dataset.summary.eligibleCommission,
        yearEndRetention: dataset.summary.yearEndRetention,
        estimatedPayout: dataset.summary.estimatedPayout,
        autoCreatedPaymentVouchers: false,
        note
      }
    });

    return closureDoc;
  }, { fetcher });

  return jsonResponse({
    ok: true,
    periodKey,
    periodStatus: 'LOCKED',
    autoCreatedPaymentVouchers: false,
    paymentVouchersCreated: 0,
    closure: txResult
  }, 200, corsHeaders);
}

async function handleCreateAdjustment(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!isCommissionLockOrApprovalAuthority(actor) && !actor?.isManager) {
    return jsonResponse(
      {
        ok: false,
        error: 'COMMISSION_ADJUSTMENT_FORBIDDEN',
        message: 'Chỉ Kế toán tổng hợp, Quản lý hoặc Founder mới được ghi nhận chênh lệch kỳ đã chốt.'
      },
      403,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const periodKey = normalizeIsoMonth(body?.periodKey || body?.ym || body?.month || '');
  if (!periodKey) {
    return jsonResponse({ ok: false, error: 'PERIOD_KEY_REQUIRED' }, 400, corsHeaders);
  }
  const reqStaffId = normalizeStaffId(body?.staffId || body?.staffCode || '');
  const reqEmail = String(body?.salesEmail || '').trim().toLowerCase();
  if (!reqStaffId && !reqEmail) {
    return jsonResponse({ ok: false, error: 'STAFF_ID_REQUIRED' }, 400, corsHeaders);
  }

  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  const reason = sanitizeOpsText(body?.reason || 'Phát sinh hủy/hoàn/thu muộn làm lệch hoa hồng trên kỳ đã chốt.', 300);
  const nowIso = new Date().toISOString();
  const closureDocId = buildClosureDocId(targetEnv, periodKey);

  // If caller did not pass explicit recomputedCommission, recompute live from current Firestore orders
  let explicitRecomputed = toFiniteNumberOrNull(body?.recomputedCommission);
  let liveDataset = null;
  if (explicitRecomputed === null) {
    liveDataset = await computeMonthlyCommissionDataset({
      env,
      saToken,
      actor,
      targetEnv,
      ym: periodKey,
      scope: 'company',
      ownStaffId: '',
      fetcher
    });
  }

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const closureDocName = fsDocName(env, COMMISSION_CLOSURES_COLLECTION, closureDocId);
    const snapMap = await tx.batchGet([closureDocName]);
    const closureSnap = snapMap.get(closureDocName);
    if (!closureSnap?.exists || closureSnap.data?.periodStatus !== 'LOCKED') {
      throw Object.assign(
        new Error(`Kỳ ${periodKey} chưa chốt khóa — không cần tạo bút toán điều chỉnh kỳ đã khóa.`),
        { status: 409, code: 'PERIOD_NOT_LOCKED' }
      );
    }

    // STRICTLY READ-ONLY on closureSnap! NEVER mutate locked snapshot!
    const closureData = closureSnap.data;
    const staffSnapshots = Array.isArray(closureData.staffSnapshots) ? closureData.staffSnapshots : [];
    const matchedSnap = staffSnapshots.find((s) => (
      (reqStaffId && normalizeStaffId(s.staffId || '') === reqStaffId)
      || (reqEmail && String(s.salesEmail || '').trim().toLowerCase() === reqEmail)
    )) || {
      periodKey,
      staffId: reqStaffId || reqEmail,
      salesEmail: reqEmail,
      lockedCommission: Math.round(Number(body?.lockedCommission || 0) || 0)
    };

    const resolvedStaffId = normalizeStaffId(matchedSnap.staffId || reqStaffId || '');
    const resolvedEmail = String(matchedSnap.salesEmail || reqEmail || '').trim().toLowerCase();

    if (explicitRecomputed === null && liveDataset) {
      const liveRow = liveDataset.rows.find((r) => (
        (resolvedStaffId && r.staffId === resolvedStaffId)
        || (resolvedEmail && r.salesEmail === resolvedEmail)
      ));
      explicitRecomputed = liveRow?.variancePreview?.recomputedCommission
        ?? liveRow?.fullTierCommission
        ?? matchedSnap.lockedCommission
        ?? 0;
    }

    const adjPayload = createLockedPeriodAdjustment({
      periodKey,
      staffId: resolvedStaffId || reqStaffId,
      orderCode,
      lockedSnapshot: matchedSnap,
      recomputedCommission: explicitRecomputed ?? 0,
      reason,
      actorEmail: actor.email,
      nowIso
    });

    const adjDocId = buildAdjustmentDocId(targetEnv, adjPayload.adjustmentId);
    const adjDoc = {
      ...adjPayload,
      adjustmentDocId: adjDocId,
      dataEnv: targetEnv,
      staffName: sanitizeOpsText(matchedSnap.staffName || body?.staffName || resolvedStaffId, 80),
      salesEmail: resolvedEmail,
      branchCode: formatCanonicalBranchCode(matchedSnap.branchCode || body?.branchCode || ''),
      status: 'PENDING_APPROVAL',
      autoDeducted: false,
      autoPaid: false,
      lockedPeriodUntouched: true,
      updatedAt: nowIso
    };

    tx.set(COMMISSION_ADJUSTMENTS_COLLECTION, adjDocId, adjDoc);

    appendOpsAuditInTx(tx, {
      actor,
      action: 'create_commission_adjustment',
      entityType: 'commission_adjustment',
      entityId: adjDocId,
      dataEnv: targetEnv,
      detail: {
        periodKey,
        staffId: adjDoc.staffId,
        orderCode: adjDoc.orderCode,
        lockedCommission: adjDoc.lockedCommission,
        recomputedCommission: adjDoc.recomputedCommission,
        deltaVnd: adjDoc.deltaVnd,
        status: adjDoc.status,
        autoDeducted: false,
        autoPaid: false,
        lockedPeriodUntouched: true
      }
    });

    return adjDoc;
  }, { fetcher });

  return jsonResponse({
    ok: true,
    adjustment: txResult
  }, 200, corsHeaders);
}

async function handleListAdjustments(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const scope = resolveActorScope(actor);
  const ownEmail = String(actor?.email || '').trim().toLowerCase();

  let ownStaffId = resolveActorOwnStaffId(actor);
  let staffRows = [];
  if ((scope === 'self' && !ownStaffId) || scope === 'branch') {
    staffRows = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, fetcher, 2, 250).catch(() => []);
    if (scope === 'self' && !ownStaffId) ownStaffId = resolveActorOwnStaffId(actor, staffRows);
  }

  // Hard Sales privacy lock (T23-M13)
  const scopeBlock = assertSalesReadScopeOr403(actor, body, corsHeaders, {
    ownStaffId,
    allowAllStaffId: false
  });
  if (scopeBlock) return scopeBlock;

  const { byStaffId, byEmail } = buildStaffLookupFromProfiles(staffRows);
  const actorBranchCode = formatCanonicalBranchCode(actor?.branchCode || actor?.branch || '');
  const periodFilter = normalizeIsoMonth(body?.periodKey || body?.ym || body?.month || '');
  const staffFilter = scope === 'self' ? '' : normalizeStaffId(body?.staffId || body?.staffCode || '');
  const statusFilter = String(body?.status || '').trim().toUpperCase();

  const rows = await listCollectionBounded(env, saToken, COMMISSION_ADJUSTMENTS_COLLECTION, fetcher, 2, 300).catch(() => []);
  const adjustments = [];
  for (const row of rows) {
    const ad = row?.data || {};
    if ((ad.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    const adjSid = normalizeStaffId(ad.staffId || '');
    const adjEmail = String(ad.salesEmail || '').trim().toLowerCase();

    if (scope === 'self') {
      const matchSelf = (ownStaffId && adjSid === ownStaffId)
        || (ownEmail && adjEmail && adjEmail === ownEmail);
      if (!matchSelf) continue;
    } else if (scope === 'branch') {
      const prof = (adjSid && byStaffId.get(adjSid)) || (adjEmail && byEmail.get(adjEmail));
      const adjBc = formatCanonicalBranchCode(ad.branchCode || prof?.branchCode || '');
      if (!actorBranchCode || adjBc !== actorBranchCode) continue;
    }

    if (periodFilter && String(ad.periodKey || '') !== periodFilter) continue;
    if (staffFilter && adjSid !== staffFilter) continue;
    if (statusFilter && statusFilter !== 'ALL' && String(ad.status || '').toUpperCase() !== statusFilter) continue;

    adjustments.push({ ...ad, adjustmentDocId: ad.adjustmentDocId || row.id });
  }
  adjustments.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    scope,
    canReviewAdjustments: isCommissionLockOrApprovalAuthority(actor),
    adjustments,
    pendingCount: adjustments.filter((a) => a.status === 'PENDING_APPROVAL').length
  }, 200, corsHeaders);
}

async function handleReviewAdjustment(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!isCommissionLockOrApprovalAuthority(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'COMMISSION_ADJUSTMENT_REVIEW_FORBIDDEN',
        message: 'Chỉ Kế toán tổng hợp hoặc Founder mới được duyệt / từ chối điều chỉnh kỳ hoa hồng đã chốt.'
      },
      403,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const rawAdjId = cleanOpsDocId(body?.adjustmentDocId || body?.adjustmentId || '', 120);
  if (!rawAdjId) {
    return jsonResponse({ ok: false, error: 'ADJUSTMENT_ID_REQUIRED' }, 400, corsHeaders);
  }

  const rawDecision = String(body?.decision || '').trim().toLowerCase();
  const nextStatus = (rawDecision === 'approve' || rawDecision === 'approved')
    ? 'APPROVED'
    : ((rawDecision === 'reject' || rawDecision === 'rejected') ? 'REJECTED' : '');
  if (!nextStatus) {
    return jsonResponse(
      { ok: false, error: 'INVALID_ADJUSTMENT_DECISION', message: 'Quyết định chỉ chấp nhận approve hoặc reject.' },
      400,
      corsHeaders
    );
  }

  const reviewNote = sanitizeOpsText(body?.note || body?.reason || '', 400);
  const nowIso = new Date().toISOString();

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const directName = fsDocName(env, COMMISSION_ADJUSTMENTS_COLLECTION, rawAdjId);
    const prefixedId = buildAdjustmentDocId(targetEnv, rawAdjId);
    const prefixedName = fsDocName(env, COMMISSION_ADJUSTMENTS_COLLECTION, prefixedId);
    const names = directName === prefixedName ? [directName] : [directName, prefixedName];

    const snapMap = await tx.batchGet(names);
    let docId = '';
    let existing = null;
    if (snapMap.get(directName)?.exists) {
      docId = rawAdjId;
      existing = snapMap.get(directName).data;
    } else if (snapMap.get(prefixedName)?.exists) {
      docId = prefixedId;
      existing = snapMap.get(prefixedName).data;
    }

    if (!existing) {
      throw Object.assign(new Error('ADJUSTMENT_NOT_FOUND'), { status: 404, code: 'ADJUSTMENT_NOT_FOUND' });
    }
    if (String(existing.status || '').toUpperCase() !== 'PENDING_APPROVAL') {
      throw Object.assign(
        new Error('Bản ghi điều chỉnh đã được xử lý trước đó.'),
        { status: 409, code: 'ADJUSTMENT_ALREADY_REVIEWED' }
      );
    }

    const updated = {
      ...existing,
      adjustmentDocId: docId,
      status: nextStatus,
      statusLabel: nextStatus === 'APPROVED'
        ? 'Đã duyệt điều chỉnh (kỳ chi tiếp theo)'
        : 'Đã từ chối điều chỉnh',
      autoDeducted: false,
      autoPaid: false,
      lockedPeriodUntouched: true,
      reviewedBy: actor.email,
      reviewedByName: actor.name,
      reviewedAt: nowIso,
      reviewNote,
      updatedAt: nowIso
    };

    // NEVER mutates ops_commission_closures or ops_vouchers_cash!
    tx.set(COMMISSION_ADJUSTMENTS_COLLECTION, docId, updated);

    appendOpsAuditInTx(tx, {
      actor,
      action: 'review_commission_adjustment',
      entityType: 'commission_adjustment',
      entityId: docId,
      dataEnv: targetEnv,
      detail: {
        periodKey: updated.periodKey,
        staffId: updated.staffId,
        orderCode: updated.orderCode,
        deltaVnd: updated.deltaVnd,
        decision: nextStatus,
        reviewNote,
        autoDeducted: false,
        autoPaid: false,
        lockedPeriodUntouched: true
      }
    });

    return updated;
  }, { fetcher });

  return jsonResponse({
    ok: true,
    adjustment: txResult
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

  // v6.8.43 (3-Role Accounting Isolation): NV006 (Tax) & NV007 (Payment) HARD-BLOCKED on all commission & KPI endpoints
  const subroleDeny = assertAccountingSubroleAllowed(auth.actor, [ACCOUNTING_SUBROLES.GENERAL], corsHeaders);
  if (subroleDeny) return subroleDeny;

  const action = String(body?.action || '').trim().toLowerCase();
  if (action === 'save_kpi_targets' || action === 'update_kpi_targets') {
    const roBlock = assertNotReadOnlyPersona(auth.actor, corsHeaders);
    if (roBlock) return roBlock;
    if (!auth.actor.isSuperAdmin && !auth.actor.isFounderViewer && !auth.actor.isFounder && !auth.actor.isManager && !auth.actor.isAdmin) {
      return jsonResponse(
        { ok: false, error: 'KPI_FORBIDDEN', message: 'Chi Founder, Quan ly hoac SuperAdmin moi duoc giao chi tieu KPI (Ke toan va Sales khong duoc sua KPI).' },
        403,
        corsHeaders
      );
    }
    return jsonResponse({ ok: false, error: 'USE_OPS_REPORTS_KPI_ENDPOINT' }, 400, corsHeaders);
  }
  try {
    const config = await loadOpsSystemConfig(env, auth.saToken, fetcher);
    if (action === 'board') {
      return await handleBoard(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'lock_commission_and_order') {
      return await handleLockCommissionAndOrder(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'lock_order') {
      return await handleLockOrder(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'unlock_order') {
      return await handleUnlockOrder(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'set_commission_decision' || action === 'approve' || action === 'reject' || action === 'reset') {
      const effectiveBody = action === 'set_commission_decision'
        ? body
        : { ...body, decision: action === 'approve' ? 'approved' : (action === 'reject' ? 'rejected' : 'pending') };
      return await handleSetCommissionDecision(env, auth.saToken, auth.actor, effectiveBody, config, fetcher, corsHeaders);
    }
    if (action === 'list_policies') {
      return await handleListPolicies(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'save_policy') {
      return await handleSavePolicy(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'monthly_board') {
      return await handleMonthlyBoard(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'preview_policy') {
      return await handlePreviewPolicy(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'lock_period') {
      return await handleLockPeriod(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'create_adjustment' || action === 'propose_adjustment' || action === 'record_adjustment') {
      return await handleCreateAdjustment(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'list_adjustments') {
      return await handleListAdjustments(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'review_adjustment') {
      return await handleReviewAdjustment(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'simulate_commission_2027') {
      return await handleSimulateCommission2027(auth.actor, body, config, corsHeaders);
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
