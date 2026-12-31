/**
 * Times Travel CTV v6.8.5 — Internal Order Comments, Edit-Request Workflow & Web Notifications API
 * Endpoint: POST /api/ops-comments
 * Actions:
 *   - list: RBAC-guarded order comments list + editRequestState + unreadCount
 *   - add: post internal comment (CMT-<orderCode>-<001>) even when order.isLocked === true (0 email, Web notification only)
 *   - update_edit_request:
 *       * state='open' (open/bounce back 'Cần sửa') -> STRICT Accountant only (403 ACCOUNTANT_ONLY_EDIT_REQUEST for Founder/Manager/Sales)
 *       * state='submitted_recheck' ('Đã sửa, nhờ kiểm lại') -> Sales/viewable staff when state==='open' -> notifies Accountant
 *       * state='resolved' ('Đã xử lý') -> STRICT Accountant only (403 ACCOUNTANT_ONLY_EDIT_REQUEST for Founder/Manager/Operator/Sales)
 *       * Syncs order.editRequestState via syncOrderAndIndexInTx so fl[4] updates immediately on Order List
 *   - list_notifications: Web notifications for actor.email (+ accountant role queue if strict accountant)
 *   - mark_notifications_read: mark read by ids[], orderCode, or all=true
 */
import {
  isAllowedOrigin,
  jsonResponse,
  verifyFirebaseIdTokenEdge
} from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  DEFAULT_NOTIFICATION_THRESHOLDS,
  PUSH_NOTIFICATION_GROUP_PAYMENT,
  buildCommentDocId,
  buildDeterministicNotificationId,
  canActorAccessCrm,
  canReceiveDepositReminder,
  cleanOpsDocId,
  formatCanonicalBranchCode,
  getVnDateParts,
  isLanAnhInternalAccountant,
  isNotificationVisibleToCtv,
  normalizeCanonicalStaffId,
  normalizeNotificationThresholds,
  sanitizeOpsText
} from '../_lib/opsSchema.js';
import {
  SUPER_ADMIN_EMAIL,
  getProjectId,
  getSaToken,
  resolveOpsActor,
  loadOpsSystemConfig,
  fsGetDoc,
  fsListCollection,
  fsDrainCollection,
  fsRunQuery,
  fsDocName,
  runFirestoreTransaction,
  canActorViewScopedRecord,
  stripActualPaidForActor,
  syncOrderAndIndexInTx,
  appendOpsAuditInTx,
  assertNotReadOnlyPersona,
  writeDeterministicNotificationInTx
} from '../_lib/opsFirestore.js';
import {
  canAccountantPersonaCommentOnPilotOrder,
  assertPilotCommentPersonaMutationAllowed
} from '../_lib/opsPolicyGuards.js';
import {
  readActorNotifStamp
} from '../_lib/opsCtvNotificationBridge.js';
import {
  handleCtvConfirmRequest,
  handleCtvReplyRequest,
  handleGetPublicTrackRequest
} from '../_lib/ctvRequestsCore.js';

const COMMENT_MUTATION_ACTIONS = new Set([
  'add',
  'update_edit_request',
  'mark_notifications_read',
  'mark_ctv_notifications_read',
  'clear_all_notifications',
  'run_threshold_sweep',
  'evaluate_thresholds'
]);

const PILOT_ACCOUNTANT_COMMENT_ACTIONS = new Set([
  'add',
  'update_edit_request'
]);

const DEPOSIT_NOTIFICATION_TYPES = new Set(['deposit_reminder', 'payment_reminder']);
const PAYMENT_NOTIFICATION_TYPES = new Set([
  'tingee_payment_received',
  'payment_received',
  'qr_auto_match',
  'qr_confirmed'
]);
const SELF_ECHO_SUPPRESSED_TYPES = new Set([
  'order_comment',
  'edit_request_open',
  'edit_request_recheck',
  'edit_request_resolved'
]);

const CSKH_BELL_DEBOUNCE_SEC = 60;
const CSKH_BELL_FALLBACK_MEM = new Map();

export function resetCskhBellFallbackDebounceForTest() {
  CSKH_BELL_FALLBACK_MEM.clear();
}

function parseCareReminderDueState(reminderAtRaw, nowMs) {
  const raw = String(reminderAtRaw || '').trim();
  if (!raw) return { isDue: false, isOverdue: false };
  const vnNow = getVnDateParts(nowMs);
  const startOfTodayVnMs = Date.UTC(vnNow.yyyy, Number(vnNow.mm) - 1, Number(vnNow.dd)) - 7 * 3600_000;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return {
      isDue: raw <= vnNow.isoDate,
      isOverdue: raw < vnNow.isoDate
    };
  }
  const remMs = Date.parse(raw);
  if (!Number.isFinite(remMs)) return { isDue: false, isOverdue: false };
  return {
    isDue: remMs <= nowMs,
    isOverdue: remMs < startOfTodayVnMs
  };
}

/**
 * Thẻ 31 M11: Lazy-materialize due/overdue CSKH reminders into internal bell notifications
 * for the exact owning Sales (`actor.email`), guarded by a 60s KV debounce (`TT_SEC_KV`)
 * -> 0 Firestore subrequests during 59/60s, at most 1 single-field query/min; 0 external emails/messages!
 */
async function lazyMaterializeCskhBellReminders(env, saToken, actor, dataEnv, config, fetcher, nowMs = Date.now()) {
  const actorEmail = String(actor?.email || '').trim().toLowerCase();
  if (!actorEmail || actor?.isPersonaReadOnly === true || actor?.isCtv === true) {
    return { skipped: true, reason: 'ACTOR_INELIGIBLE', materializedCount: 0 };
  }
  const crmAccess = canActorAccessCrm(actor, {
    dataEnv,
    crmEnabledLive: config?.crmEnabledLive === true
  });
  if (!crmAccess.allowed) {
    return { skipped: true, reason: 'NO_CRM_ACCESS', materializedCount: 0 };
  }

  const kvKey = `cskh_bell_sync:${dataEnv}:${actorEmail}`;
  const hasKv = Boolean(env?.TT_SEC_KV && typeof env.TT_SEC_KV.get === 'function' && typeof env.TT_SEC_KV.put === 'function');
  if (hasKv) {
    const cached = await env.TT_SEC_KV.get(kvKey).catch(() => null);
    if (cached) {
      return { skipped: true, reason: 'KV_DEBOUNCE_60S', materializedCount: 0 };
    }
    await env.TT_SEC_KV.put(kvKey, String(nowMs), { expirationTtl: CSKH_BELL_DEBOUNCE_SEC }).catch(() => {});
  } else {
    const lastMs = Number(CSKH_BELL_FALLBACK_MEM.get(kvKey) || 0);
    if (lastMs > 0 && (nowMs - lastMs) >= 0 && (nowMs - lastMs) < CSKH_BELL_DEBOUNCE_SEC * 1000) {
      return { skipped: true, reason: 'MEM_DEBOUNCE_60S', materializedCount: 0 };
    }
    CSKH_BELL_FALLBACK_MEM.set(kvKey, nowMs);
  }

  const careRes = await fsRunQuery(
    env,
    saToken,
    OPS_COLLECTIONS.CUSTOMER_CARE_LOGS,
    { fieldPath: 'salesEmail', op: 'EQUAL', value: actorEmail, limit: 200, fallbackToBounded: true },
    fetcher
  ).catch(() => ({ docs: [] }));

  const dueLogs = [];
  for (const row of (careRes?.docs || [])) {
    const lg = row?.data || {};
    if (!lg || typeof lg !== 'object') continue;
    const logEnv = lg.dataEnv === 'live' ? 'live' : 'pilot';
    if (logEnv !== dataEnv) continue;
    if (String(lg.salesEmail || '').trim().toLowerCase() !== actorEmail) continue;
    if (lg.hasReminder !== true) continue;
    if (String(lg.status || '').trim().toUpperCase() !== 'SCHEDULED') continue;
    if (String(lg.bellNotifiedAt || '').trim()) continue;
    const due = parseCareReminderDueState(lg.reminderAt, nowMs);
    if (!due.isDue) continue;
    dueLogs.push({
      logId: cleanOpsDocId(lg.logId || row.id || '', 64),
      data: lg,
      isOverdue: due.isOverdue
    });
    if (dueLogs.length >= 20) break;
  }

  if (dueLogs.length === 0) {
    return { skipped: false, reason: 'NONE_DUE', materializedCount: 0 };
  }

  const nowIso = new Date(nowMs).toISOString();
  const createdIds = [];
  const systemActor = { email: 'system@timestravel.vn', name: 'Hệ thống CSKH' };

  await runFirestoreTransaction(env, saToken, async (tx) => {
    for (const item of dueLogs) {
      const lg = item.data;
      const reschedRev = Math.max(0, Math.floor(Number(lg.rescheduledCount) || 0));
      const eventId = cleanOpsDocId(`${item.logId}_r${reschedRev}`, 64);
      const custId = cleanOpsDocId(lg.customerId || '', 64);
      const linkedOrd = cleanOpsDocId(lg.linkedOrderCode || '', 48).toUpperCase();
      const noteText = sanitizeOpsText(lg.note || lg.linkedServiceLabel || 'Lịch chăm sóc khách hàng đến hạn', 180);
      const title = item.isOverdue
        ? `Quá hạn CSKH${linkedOrd ? ` · ${linkedOrd}` : ''}`
        : `Đến hạn CSKH${linkedOrd ? ` · ${linkedOrd}` : ''}`;
      const written = writeDeterministicNotificationInTx(tx, {
        dataEnv,
        eventId,
        recipientKey: actorEmail,
        eventType: 'crm_cskh_reminder',
        targetEmail: actorEmail,
        targetRole: '',
        audience: 'internal',
        internalOnly: true,
        orderCode: linkedOrd,
        title,
        message: noteText,
        linkUrl: custId ? `/KLV?tab=customers&customerId=${encodeURIComponent(custId)}&subtab=cskh` : '/KLV?tab=customers',
        actor: systemActor,
        nowIso
      });
      if (written?.notificationId) {
        createdIds.push(written.notificationId);
        tx.set(
          OPS_COLLECTIONS.CUSTOMER_CARE_LOGS,
          item.logId,
          {
            bellNotifiedAt: nowIso,
            bellNotificationId: written.notificationId,
            updatedAt: nowIso
          },
          { updateMask: ['bellNotifiedAt', 'bellNotificationId', 'updatedAt'] }
        );
      }
    }
  }, { fetcher });

  return { skipped: false, reason: 'MATERIALIZED', materializedCount: createdIds.length, createdIds };
}

function typeStartsWithDisbursement(notif = {}) {
  const t = String(notif?.type || notif?.kind || '').trim().toLowerCase();
  return t.startsWith('disbursement_') || String(notif?.group || '').trim().toLowerCase() === 'disbursement';
}

export function resolveNotificationGroup(notif = {}) {
  const explicit = String(notif?.group || '').trim().toLowerCase();
  if (explicit === PUSH_NOTIFICATION_GROUP_PAYMENT || explicit === 'payment') {
    return PUSH_NOTIFICATION_GROUP_PAYMENT;
  }
  const t = String(notif?.type || notif?.kind || '').trim().toLowerCase();
  if (PAYMENT_NOTIFICATION_TYPES.has(t)) {
    return PUSH_NOTIFICATION_GROUP_PAYMENT;
  }
  return 'general';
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

function isBranchScopedManager(actor) {
  return Boolean(
    actor
    && actor.isManager
    && !actor.isSuperAdmin
    && !actor.isAccountant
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
    const rawEmail = sanitizeOpsText(rec.email || rec.loginEmail || (String(doc?.id || '').includes('@') ? doc.id : ''), 200).toLowerCase();
    const email = rawEmail && rawEmail.includes('@') ? rawEmail : '';
    const bc = formatCanonicalBranchCode(rec.branchCode || rec.branch || rec.office || '');
    if (email && bc) map[email] = bc;
  }
  return map;
}

function canActorViewOrderWithCreator(actor, order, opts = {}) {
  if (!actor || !order) return false;
  if (opts.allowDeleted !== true && (order.isDeleted === true || order.status === 'deleted')) return false;
  if (isAnyAccountantActor(actor)) return true;
  const normalized = order.createdByEmail || !order.createdBy
    ? order
    : { ...order, createdByEmail: order.createdBy };
  if (canActorViewScopedRecord(actor, normalized, opts)) return true;
  // FAIL-CLOSED: branch-scoped managers NEVER bypass branch isolation via createdBy
  if (actor.isManager) return false;
  const creator = String(order.createdBy || '').trim().toLowerCase();
  return Boolean(creator && creator === String(actor.email || '').trim().toLowerCase());
}

function canActorManageAccountingEditRequest(actor, opts = {}) {
  if (actor && actor.canResolveAccountingEditRequest === true && actor.isStrictAccountant === true) {
    return true;
  }
  if (opts && opts.activeDataEnv && opts.order) {
    return canAccountantPersonaCommentOnPilotOrder({
      actor,
      activeDataEnv: opts.activeDataEnv,
      order: opts.order
    });
  }
  return false;
}

async function allocateNextCommentIdInTx(tx, env, dataEnv, orderCode) {
  const counterId = `${dataEnv}_CMT_${orderCode}`;
  const counterName = fsDocName(env, OPS_COLLECTIONS.COUNTERS, counterId);
  const cMap = await tx.batchGet([counterName]);
  const existing = cMap.get(counterName);
  const cur = existing?.exists ? existing.data : {};
  const prevSeq = Math.max(0, Math.floor(Number(cur.currentSeq) || 0));
  let candidateStart = prevSeq + 1;

  let chosenSeq = null;
  let chosenId = '';
  for (let windowIdx = 0; windowIdx < 3 && !chosenId; windowIdx++) {
    const seqs = [];
    const ids = [];
    const names = [];
    for (let i = 0; i < 8; i++) {
      const seq = candidateStart + i;
      const cid = buildCommentDocId(orderCode, seq);
      seqs.push(seq);
      ids.push(cid);
      names.push(fsDocName(env, OPS_COLLECTIONS.ORDER_COMMENTS, cid));
    }
    const snap = await tx.batchGet(names);
    for (let i = 0; i < names.length; i++) {
      const hit = snap.get(names[i]);
      if (!hit || hit.exists !== true) {
        chosenSeq = seqs[i];
        chosenId = ids[i];
        break;
      }
    }
    candidateStart += 8;
  }

  if (!chosenId) {
    chosenSeq = prevSeq + 1;
    chosenId = buildCommentDocId(orderCode, chosenSeq);
  }

  const nowIso = new Date().toISOString();
  tx.set(OPS_COLLECTIONS.COUNTERS, counterId, {
    counterId,
    dataEnv,
    prefix: `CMT-${orderCode}-`,
    startNumber: 1,
    currentSeq: chosenSeq,
    updatedAt: nowIso
  });

  return { commentId: chosenId, seq: chosenSeq };
}

function normalizeNotificationLinkUrl(notif = {}) {
  const explicit = sanitizeOpsText(notif.linkUrl || '', 240);
  if (explicit) return explicit;
  const orderCode = cleanOpsDocId(notif.orderCode || '', 48).toUpperCase();
  const commentId = cleanOpsDocId(notif.commentId || '', 64);
  const requestId = cleanOpsDocId(notif.requestId || '', 64);
  if (orderCode) {
    const qCmt = commentId ? `&comment=${encodeURIComponent(commentId)}` : '';
    return `/KLV?order=${encodeURIComponent(orderCode)}${qCmt}`;
  }
  if (requestId) {
    return `/KLV?tab=orders&requestId=${encodeURIComponent(requestId)}`;
  }
  return '';
}

async function loadNotificationThresholds(env, saToken, fetcher) {
  const doc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher).catch(() => null);
  const raw = doc?.data?.notificationThresholds || doc?.data?.financeLiveConfig?.notificationThresholds || DEFAULT_NOTIFICATION_THRESHOLDS;
  return normalizeNotificationThresholds(raw);
}

function isAnyAccountantActor(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isStrictAccountant === true || actor.isAccountant === true) return true;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return [
    'accountant',
    'ops_accountant',
    'general_accountant',
    'tax_accountant',
    'payment_accountant',
    'ke_toan',
    'ke_toan_tong_hop',
    'ke_toan_thue',
    'ke_toan_thanh_toan',
    'finance'
  ].includes(role);
}

export function isCtvOrPilotCtvRequest(request, actor = null) {
  const personaHeader = String(request?.headers?.get?.('X-TT-Pilot-Persona') || '').trim().toLowerCase();
  if (personaHeader === 'ctv') return true;
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isCtv === true) return true;
  if (String(actor.pilotPersonaActive || '').trim().toLowerCase() === 'ctv') return true;
  const actorRole = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return actorRole === 'ctv';
}

export function isNotificationTargetedToActor(notif, actor, dataEnv, opts = {}) {
  if (!notif || typeof notif !== 'object' || !actor || typeof actor !== 'object') return false;
  if (notif.dataEnv && dataEnv && notif.dataEnv !== dataEnv) return false;

  const type = String(notif.type || notif.kind || '').trim().toLowerCase();
  const actorEmail = String(actor.email || '').trim().toLowerCase();
  const actorRole = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const isPilotCtv = String(actor.pilotPersonaActive || '').trim().toLowerCase() === 'ctv';
  const targetEmail = String(notif.targetEmail || '').trim().toLowerCase();
  const targetRole = String(notif.targetRole || '').trim().toLowerCase();
  const notifActor = String(notif.actorEmail || '').trim().toLowerCase();
  const audience = String(notif.audience || '').trim().toLowerCase();
  const audienceMode = String(opts.audience || '').trim().toLowerCase();

  // 1. CTV audience / CTV actor / CTV Pilot Persona: ZERO leakage of internal ops events & ZERO broadcast without exact targetEmail!
  if (audienceMode === 'ctv' || actor.isCtv === true || actorRole === 'ctv' || isPilotCtv) {
    if (!isNotificationVisibleToCtv(notif)) return false;
    const targetCtvEmail = String(opts.ctvEmail || actorEmail || '').trim().toLowerCase();
    if (!targetEmail || !targetCtvEmail) return false;
    return targetEmail === targetCtvEmail;
  }

  // Internal ops bell never mixes CTV-only portal notifications
  if (audience === 'ctv') return false;

  // 2. HARD BLOCK: Deposit / Payment deadline reminders -> NEVER for Lan Anh, NEVER for Sales!
  if (DEPOSIT_NOTIFICATION_TYPES.has(type)) {
    if (isLanAnhInternalAccountant(actor)) return false;
    if (!canReceiveDepositReminder(actor)) return false;
    if (targetEmail && targetEmail === actorEmail) return true;
    return targetRole === 'payment_accountant' || targetRole === 'accountant_payment' || targetRole === 'accountant';
  }

  // 3. HARD BLOCK: Lan Anh (Internal Accountant) NEVER receives qr_auto_match notifications!
  if (type === 'qr_auto_match' && isLanAnhInternalAccountant(actor)) {
    return false;
  }

  // 3a. STRICT OWNER ISOLATION for internal CSKH reminders (M11: exact owning salesEmail ONLY, 0 cross-Sales leak!)
  if (type === 'crm_cskh_reminder') {
    return Boolean(targetEmail && actorEmail && targetEmail === actorEmail);
  }

  // 3b. STRICT OWNER ISOLATION for Tingee / PTC payment notifications (Sales A MUST NEVER see Sales B's payment alerts)
  if (type === 'tingee_payment_received' || (String(notif.group || '').trim().toLowerCase() === PUSH_NOTIFICATION_GROUP_PAYMENT && !targetRole)) {
    const actorUid = String(actor.uid || '').trim();
    const targetUid = String(notif.targetUid || '').trim();
    const actorStaffId = normalizeCanonicalStaffId(actor.staffId || '');
    const targetStaffId = normalizeCanonicalStaffId(notif.targetStaffId || '');
    if (targetUid && actorUid) {
      return targetUid === actorUid;
    }
    if (targetEmail && actorEmail) {
      return targetEmail === actorEmail;
    }
    if (!targetUid && !targetEmail && targetStaffId && actorStaffId) {
      return targetStaffId === actorStaffId;
    }
    return false;
  }

  // 4. FAIL-CLOSED Branch Isolation for Manager escalations (unassigned_request_escalation / targetRole='manager')
  if (type === 'unassigned_request_escalation' || targetRole === 'manager') {
    if (actor.isSuperAdmin === true) return true;
    if (actor.isManager === true) {
      if (actor.canViewAllBranches === true) return true;
      const actorBranch = formatCanonicalBranchCode(actor.branchCode || actor.branch || '');
      const notifBranch = formatCanonicalBranchCode(notif.branchCode || notif.branch || '');
      if (!actorBranch || !notifBranch || actorBranch !== notifBranch) return false;
      return true;
    }
    if (targetEmail && targetEmail === actorEmail) return true;
    return false;
  }

  // 5. Direct email / staffId target (after all hard exclusions above)
  if (targetEmail && targetEmail === actorEmail) return true;
  const actorStaffIdForDirect = normalizeCanonicalStaffId(actor.staffId || '');
  const targetStaffIdForDirect = normalizeCanonicalStaffId(notif.targetStaffId || notif.assignedSalesStaffId || '');
  if (!targetEmail && targetStaffIdForDirect && actorStaffIdForDirect && targetStaffIdForDirect === actorStaffIdForDirect) {
    return true;
  }

  // 6. Suppress self-echo only on user-authored comment/edit-request events
  if (SELF_ECHO_SUPPRESSED_TYPES.has(type) && notifActor && notifActor === actorEmail) {
    return false;
  }

  // 7. Role-based queues
  if (targetRole === 'founder') {
    const founderEmailSet = new Set([
      String(SUPER_ADMIN_EMAIL || 'book.timestravel@gmail.com').toLowerCase(),
      'founder@timestravel.vn',
      'book.timestravel@gmail.com'
    ]);
    return Boolean(
      actor.isSuperAdmin === true
      || actor.isFounderViewer === true
      || actor.isFounder === true
      || actor.canApproveDisbursement === true
      || actorRole === 'super_admin'
      || actorRole === 'founder'
      || (actorEmail && founderEmailSet.has(actorEmail))
    );
  }
  if (targetRole === 'payment_accountant' || targetRole === 'accountant_payment') {
    const subrole = String(actor.accountingSubrole || '').trim().toLowerCase();
    return Boolean(
      canReceiveDepositReminder(actor)
      || actor.isPaymentAccountant === true
      || actorRole === 'payment_accountant'
      || actorRole === 'accountant_payment'
      || actorRole === 'ops_payment_only'
      || subrole === 'accountant_payment'
      || actor.canCreateDisbursementProposal === true
      || actor.canManagePaymentUnc === true
      || actor.canExecutePayment === true
    );
  }
  if (targetRole === 'accountant') {
    return isAnyAccountantActor(actor);
  }
  if (targetRole === 'sales') {
    const isSalesActor = actorRole === 'sales'
      || (!actor.isAccountant && !actor.isManager && !actor.isSuperAdmin && !actor.isProduct);
    if (!isSalesActor) return false;
    const notifBranch = formatCanonicalBranchCode(notif.branchCode || notif.branch || '');
    const actorBranch = formatCanonicalBranchCode(actor.branchCode || actor.branch || '');
    if (notif.branchScoped === true && notifBranch && actorBranch && notifBranch !== actorBranch) {
      return false;
    }
    return true;
  }

  return false;
}

export function isNotificationReadByActor(notif, actorEmail, actorUid = '') {
  if (!notif) return true;
  const email = String(actorEmail || '').trim().toLowerCase();
  const uid = String(actorUid || '').trim();
  if (notif.targetEmail && String(notif.targetEmail).toLowerCase() === email && notif.isRead === true) {
    return true;
  }
  if (uid && notif.targetUid && String(notif.targetUid).trim() === uid && notif.isRead === true) {
    return true;
  }
  if (uid && Array.isArray(notif.readByUids) && notif.readByUids.includes(uid)) {
    return true;
  }
  return Array.isArray(notif.readBy) && notif.readBy.includes(email);
}

export function isNotificationDismissedByActor(notif, actorEmail) {
  if (!notif || typeof notif !== 'object') return true;
  const email = String(actorEmail || '').trim().toLowerCase();
  if (!email) return false;
  if (notif.targetEmail && String(notif.targetEmail).toLowerCase() === email && notif.dismissed === true) {
    return true;
  }
  if (Array.isArray(notif.dismissedByEmails) && notif.dismissedByEmails.includes(email)) {
    return true;
  }
  if (notif.dismissedAtByEmail && typeof notif.dismissedAtByEmail === 'object' && Boolean(notif.dismissedAtByEmail[email])) {
    return true;
  }
  return false;
}

async function handleListComments(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  if (!orderCode) {
    return jsonResponse({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }
  const orderDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.ORDERS, orderCode, fetcher);
  if (!orderDoc || !orderDoc.data) {
    return jsonResponse({ ok: false, error: 'ORDER_NOT_FOUND' }, 404, corsHeaders);
  }
  const order = { orderCode, ...orderDoc.data };
  const allowDeleted = Boolean(actor.isSuperAdmin || actor.isAccountant);
  if ((order.status === 'deleted' || order.isDeleted === true) && !allowDeleted) {
    return jsonResponse({ ok: false, error: 'ORDER_NOT_FOUND' }, 404, corsHeaders);
  }
  const staffBranchByEmail = isBranchScopedManager(actor)
    && !formatCanonicalBranchCode(order.branchCode || order.branch || '')
    ? await loadStaffBranchByEmail(env, saToken, fetcher)
    : null;
  if (!canActorViewOrderWithCreator(actor, order, { allowDeleted, staffBranchByEmail })) {
    return jsonResponse({ ok: false, error: 'FORBIDDEN', message: 'Bạn không có quyền xem bình luận của đơn hàng này.' }, 403, corsHeaders);
  }

  const orderEnv = order.dataEnv === 'live' ? 'live' : (config.activeDataEnv === 'live' ? 'live' : 'pilot');
  const allDocs = await fsDrainCollection(env, saToken, OPS_COLLECTIONS.ORDER_COMMENTS, { pageSize: 250, maxDocs: 1500, maxPages: 6 }, fetcher);
  const actorEmail = String(actor.email || '').toLowerCase();

  const comments = allDocs
    .map((d) => ({ commentId: d.id, ...d.data }))
    .filter((c) => String(c.orderCode || '').toUpperCase() === orderCode && (!c.dataEnv || c.dataEnv === orderEnv))
    .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || String(a.commentId || '').localeCompare(String(b.commentId || '')));

  let unreadCount = 0;
  for (const c of comments) {
    const author = String(c.authorEmail || '').toLowerCase();
    const readBy = Array.isArray(c.readBy) ? c.readBy : [];
    if (author !== actorEmail && !readBy.includes(actorEmail)) {
      unreadCount += 1;
    }
  }

  return jsonResponse({
    ok: true,
    orderCode,
    dataEnv: orderEnv,
    editRequestState: String(order.editRequestState || '').toLowerCase(),
    editRequestNote: String(order.editRequestNote || ''),
    isLocked: order.isLocked === true,
    canManageEditRequest: canActorManageAccountingEditRequest(actor, { activeDataEnv: config.activeDataEnv, order }),
    canPostPilotAccountantComment: canAccountantPersonaCommentOnPilotOrder({ actor, activeDataEnv: config.activeDataEnv, order }),
    comments,
    unreadCount
  }, 200, corsHeaders);
}

async function handleAddComment(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  if (!orderCode) {
    const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
    if (roBlock) return roBlock;
    return jsonResponse({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }
  const rawText = body?.body ?? body?.text ?? body?.content ?? body?.message ?? '';
  const text = sanitizeOpsText(rawText, 2000);
  if (!text) {
    const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
    if (roBlock) return roBlock;
    return jsonResponse({ ok: false, error: 'COMMENT_BODY_REQUIRED', message: 'Vui lòng nhập nội dung bình luận.' }, 400, corsHeaders);
  }
  const itemId = cleanOpsDocId(body?.itemId || '', 96);
  const replyToId = cleanOpsDocId(body?.replyToId || '', 64);
  const nowIso = new Date().toISOString();

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const orderName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const snapMap = await tx.batchGet([orderName]);
    const existing = snapMap.get(orderName);
    if (!existing?.exists || !existing.data) {
      const guardMissing = assertPilotCommentPersonaMutationAllowed({
        actor,
        activeDataEnv: config.activeDataEnv,
        order: null,
        corsHeaders
      });
      if (!guardMissing.allowed && guardMissing.error === 'PERSONA_PREVIEW_READ_ONLY') {
        throw Object.assign(
          new Error('Chế độ xem thử vai trò chỉ cho phép bình luận trên đơn hàng thuộc môi trường Pilot.'),
          { status: 403, code: 'PERSONA_PREVIEW_READ_ONLY', reason: 'PERSONA_PREVIEW_READ_ONLY' }
        );
      }
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }
    const order = { orderCode, ...existing.data };
    const personaCheck = assertPilotCommentPersonaMutationAllowed({
      actor,
      activeDataEnv: config.activeDataEnv,
      order,
      corsHeaders
    });
    if (!personaCheck.allowed) {
      throw Object.assign(
        new Error('Chế độ xem thử vai trò chỉ cho phép bình luận trên đơn hàng thuộc môi trường Pilot.'),
        { status: personaCheck.status || 403, code: personaCheck.error, reason: personaCheck.error }
      );
    }
    const allowDeleted = Boolean(actor.isSuperAdmin || actor.isAccountant);
    if ((order.status === 'deleted' || order.isDeleted === true) && !allowDeleted) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }
    const staffBranchByEmail = isBranchScopedManager(actor)
      && !formatCanonicalBranchCode(order.branchCode || order.branch || '')
      ? await loadStaffBranchByEmail(env, saToken, fetcher)
      : null;
    if (!canActorViewOrderWithCreator(actor, order, { allowDeleted, staffBranchByEmail })) {
      throw Object.assign(
        new Error('Bạn không có quyền trao đổi bình luận trên đơn hàng này.'),
        { status: 403, code: 'FORBIDDEN' }
      );
    }

    // NOTE: Comments are explicitly allowed even when order.isLocked === true (without unlocking the order).
    const dataEnv = order.dataEnv === 'live' ? 'live' : (config.activeDataEnv === 'live' ? 'live' : 'pilot');
    const { commentId } = await allocateNextCommentIdInTx(tx, env, dataEnv, orderCode);

    const isPilotPersonaAccountant = personaCheck.isPilotPersonaComment === true;
    const commentDoc = {
      commentId,
      orderCode,
      dataEnv,
      commentType: 'user_comment',
      body: text,
      itemId,
      replyToId,
      authorEmail: actor.email,
      authorName: isPilotPersonaAccountant ? `${actor.name || actor.email} (Kế toán Pilot)` : actor.name,
      authorRole: actor.staffRole,
      ...(isPilotPersonaAccountant ? { pilotPersona: 'accountant', emailSuppressed: true } : {}),
      readBy: [actor.email],
      createdAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.ORDER_COMMENTS, commentId, commentDoc);

    // Web-only deterministic notifications (0 emails, strictly internalOnly=true -> 0 CTV leakage)
    // T22-M01G: Resolve full sales recipient list [salesEmail, createdByEmail, staffEmailFrom(salesStaffId)] <-> role_accountant
    const notificationsCreated = [];
    const salesRecipients = new Set();
    const addSalesEmail = (val) => {
      const em = String(val || '').trim().toLowerCase();
      if (em && em.includes('@')) salesRecipients.add(em);
    };
    addSalesEmail(order.salesEmail);
    if (order.createdByEmail) addSalesEmail(order.createdByEmail);
    if (order.createdBy && String(order.createdBy).includes('@')) addSalesEmail(order.createdBy);
    const salesStaffId = cleanOpsDocId(order.salesStaffId || '', 24).toUpperCase();
    if (salesStaffId) {
      const spName = fsDocName(env, OPS_COLLECTIONS.STAFF_PROFILES, salesStaffId);
      const spMap = await tx.batchGet([spName]).catch(() => new Map());
      const spData = spMap.get(spName)?.data || null;
      if (spData) {
        addSalesEmail(spData.email);
        addSalesEmail(spData.workEmail);
      }
    }

    const actorEmailLower = String(actor.email || '').trim().toLowerCase();
    const authorIsAccountant = isAnyAccountantActor(actor) || isPilotPersonaAccountant;
    const commentLink = `/KLV?order=${encodeURIComponent(orderCode)}&comment=${encodeURIComponent(commentId)}`;
    for (const recEmail of salesRecipients) {
      if (isPilotPersonaAccountant || recEmail !== actorEmailLower) {
        const nSales = writeDeterministicNotificationInTx(tx, {
          dataEnv,
          eventId: commentId,
          recipientKey: recEmail,
          eventType: 'order_comment',
          targetEmail: recEmail,
          targetRole: 'sales',
          audience: 'internal',
          internalOnly: true,
          orderCode,
          commentId,
          title: `Bình luận mới · ${orderCode}`,
          message: `${commentDoc.authorName || actor.email}: ${text.slice(0, 140)}`,
          linkUrl: commentLink,
          branchCode: order.branchCode || '',
          actor,
          nowIso
        });
        if (nSales?.notificationId) notificationsCreated.push(nSales.notificationId);
      }
    }
    if (!authorIsAccountant) {
      const nAcc = writeDeterministicNotificationInTx(tx, {
        dataEnv,
        eventId: commentId,
        recipientKey: 'role_accountant',
        eventType: 'order_comment',
        targetRole: 'accountant',
        audience: 'internal',
        internalOnly: true,
        orderCode,
        commentId,
        title: `Bình luận mới · ${orderCode}`,
        message: `${actor.name || actor.email}: ${text.slice(0, 140)}`,
        linkUrl: commentLink,
        branchCode: order.branchCode || '',
        actor,
        nowIso
      });
      if (nAcc?.notificationId) notificationsCreated.push(nAcc.notificationId);
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'add_order_comment',
      entityType: 'order_comment',
      entityId: commentId,
      dataEnv,
      detail: {
        orderCode,
        commentId,
        itemId,
        isLocked: order.isLocked === true,
        pilotPersonaComment: isPilotPersonaAccountant,
        emailSent: false
      }
    });

    return {
      comment: commentDoc,
      orderCode,
      editRequestState: String(order.editRequestState || '').toLowerCase(),
      isLocked: order.isLocked === true,
      emailSent: false,
      pilotPersonaComment: isPilotPersonaAccountant,
      notificationsCreated
    };
  }, { fetcher });

  return jsonResponse({ ok: true, ...txOut }, 201, corsHeaders);
}

async function handleUpdateEditRequest(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  if (!orderCode) {
    const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
    if (roBlock) return roBlock;
    return jsonResponse({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }
  const nextState = String(body?.state || '').trim().toLowerCase();
  if (!['open', 'submitted_recheck', 'resolved'].includes(nextState)) {
    const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
    if (roBlock) return roBlock;
    return jsonResponse(
      { ok: false, error: 'INVALID_EDIT_REQUEST_STATE', message: 'Trạng thái hợp lệ: open, submitted_recheck, resolved.' },
      400,
      corsHeaders
    );
  }

  const note = sanitizeOpsText(body?.note ?? body?.reason ?? body?.body ?? '', 1200);
  const nowIso = new Date().toISOString();

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const orderName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const snapMap = await tx.batchGet([orderName]);
    const existing = snapMap.get(orderName);
    if (!existing?.exists || !existing.data) {
      const guardMissing = assertPilotCommentPersonaMutationAllowed({
        actor,
        activeDataEnv: config.activeDataEnv,
        order: null,
        corsHeaders
      });
      if (!guardMissing.allowed && guardMissing.error === 'PERSONA_PREVIEW_READ_ONLY') {
        throw Object.assign(
          new Error('Chế độ xem thử vai trò chỉ cho phép thao tác trao đổi trên đơn hàng Pilot.'),
          { status: 403, code: 'PERSONA_PREVIEW_READ_ONLY', reason: 'PERSONA_PREVIEW_READ_ONLY' }
        );
      }
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }
    const order = { orderCode, ...existing.data };
    const personaCheck = assertPilotCommentPersonaMutationAllowed({
      actor,
      activeDataEnv: config.activeDataEnv,
      order,
      corsHeaders
    });
    if (!personaCheck.allowed) {
      throw Object.assign(
        new Error('Chế độ xem thử vai trò chỉ cho phép thao tác trao đổi trên đơn hàng Pilot.'),
        { status: personaCheck.status || 403, code: personaCheck.error, reason: personaCheck.error }
      );
    }

    // Strict RBAC Gate: ONLY isStrictAccountant OR verified Pilot Accountant Persona on Pilot order can open/resolve 'Cần sửa'
    if (
      (nextState === 'open' || nextState === 'resolved')
      && !canActorManageAccountingEditRequest(actor, { activeDataEnv: config.activeDataEnv, order })
    ) {
      throw Object.assign(
        new Error('Chỉ Kế toán mới có quyền mở, trả lại hoặc bấm Đã xử lý cho yêu cầu Cần sửa nghiệp vụ kế toán.'),
        { status: 403, code: 'ACCOUNTANT_ONLY_EDIT_REQUEST' }
      );
    }
    const allowDeleted = Boolean(actor.isSuperAdmin || actor.isAccountant);
    if ((order.status === 'deleted' || order.isDeleted === true) && !allowDeleted) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }
    const staffBranchByEmail = isBranchScopedManager(actor)
      && !formatCanonicalBranchCode(order.branchCode || order.branch || '')
      ? await loadStaffBranchByEmail(env, saToken, fetcher)
      : null;
    if (!canActorViewOrderWithCreator(actor, order, { allowDeleted, staffBranchByEmail })) {
      throw Object.assign(
        new Error('Bạn không có quyền thao tác trên đơn hàng này.'),
        { status: 403, code: 'FORBIDDEN' }
      );
    }

    const prevState = String(order.editRequestState || '').toLowerCase();
    if (nextState === 'submitted_recheck' && prevState !== 'open') {
      throw Object.assign(
        new Error('Đơn hàng hiện không ở trạng thái Cần sửa để gửi kiểm lại.'),
        { status: 409, code: 'EDIT_REQUEST_NOT_OPEN' }
      );
    }

    const dataEnv = order.dataEnv === 'live' ? 'live' : (config.activeDataEnv === 'live' ? 'live' : 'pilot');
    const { commentId } = await allocateNextCommentIdInTx(tx, env, dataEnv, orderCode);

    const nextOrder = {
      ...order,
      editRequestState: nextState,
      editRequestNote: note || order.editRequestNote || '',
      editRequestUpdatedAt: nowIso,
      editRequestUpdatedBy: actor.email,
      editRequestUpdatedByName: actor.name,
      ...(nextState === 'open' ? { editRequestOpenedBy: actor.email, editRequestOpenedAt: nowIso } : {}),
      ...(nextState === 'submitted_recheck' ? { editRequestSubmittedBy: actor.email, editRequestSubmittedAt: nowIso } : {}),
      ...(nextState === 'resolved' ? { editRequestResolvedBy: actor.email, editRequestResolvedAt: nowIso } : {})
    };

    const finalOrder = await syncOrderAndIndexInTx(tx, env, nextOrder, { isNew: false });

    let statusText = '';
    if (nextState === 'open') {
      statusText = prevState === 'submitted_recheck'
        ? `Kế toán ${actor.name || actor.email} trả lại trạng thái Cần sửa${note ? `: ${note}` : ''}`
        : `Kế toán ${actor.name || actor.email} gắn yêu cầu Cần sửa${note ? `: ${note}` : ''}`;
    } else if (nextState === 'submitted_recheck') {
      statusText = `${actor.name || actor.email} đã báo "Đã sửa, nhờ kiểm lại"${note ? `: ${note}` : ''}`;
    } else {
      statusText = `Kế toán ${actor.name || actor.email} xác nhận "Đã xử lý"${note ? `: ${note}` : ''}`;
    }

    const commentDoc = {
      commentId,
      orderCode,
      dataEnv,
      commentType: 'edit_request_status',
      editRequestState: nextState,
      body: statusText,
      note,
      authorEmail: actor.email,
      authorName: actor.name,
      authorRole: actor.staffRole,
      readBy: [actor.email],
      createdAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.ORDER_COMMENTS, commentId, commentDoc);

    const salesEmail = String(order.salesEmail || '').trim().toLowerCase();
    const editLink = `/KLV?order=${encodeURIComponent(orderCode)}&comment=${encodeURIComponent(commentId)}`;
    const notificationsCreated = [];
    if (nextState === 'open' && salesEmail && salesEmail !== actor.email) {
      const nSales = writeDeterministicNotificationInTx(tx, {
        dataEnv,
        eventId: commentId,
        recipientKey: salesEmail,
        eventType: 'edit_request_open',
        targetEmail: salesEmail,
        targetRole: 'sales',
        audience: 'internal',
        internalOnly: true,
        orderCode,
        commentId,
        title: `Cần sửa · ${orderCode}`,
        message: statusText,
        linkUrl: editLink,
        branchCode: order.branchCode || '',
        actor,
        nowIso
      });
      if (nSales?.notificationId) notificationsCreated.push(nSales.notificationId);
    } else if (nextState === 'submitted_recheck') {
      const nAcc = writeDeterministicNotificationInTx(tx, {
        dataEnv,
        eventId: commentId,
        recipientKey: 'role_accountant',
        eventType: 'edit_request_recheck',
        targetRole: 'accountant',
        audience: 'internal',
        internalOnly: true,
        orderCode,
        commentId,
        title: `Chờ kiểm lại · ${orderCode}`,
        message: statusText,
        linkUrl: editLink,
        branchCode: order.branchCode || '',
        actor,
        nowIso
      });
      if (nAcc?.notificationId) notificationsCreated.push(nAcc.notificationId);
    } else if (nextState === 'resolved' && salesEmail && salesEmail !== actor.email) {
      const nSales = writeDeterministicNotificationInTx(tx, {
        dataEnv,
        eventId: commentId,
        recipientKey: salesEmail,
        eventType: 'edit_request_resolved',
        targetEmail: salesEmail,
        targetRole: 'sales',
        audience: 'internal',
        internalOnly: true,
        orderCode,
        commentId,
        title: `Đã xử lý · ${orderCode}`,
        message: statusText,
        linkUrl: editLink,
        branchCode: order.branchCode || '',
        actor,
        nowIso
      });
      if (nSales?.notificationId) notificationsCreated.push(nSales.notificationId);
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'update_edit_request_state',
      entityType: 'order',
      entityId: orderCode,
      dataEnv,
      detail: { orderCode, prevState, nextState, commentId, note }
    });

    return {
      orderCode,
      prevState,
      editRequestState: nextState,
      order: stripActualPaidForActor(finalOrder, actor),
      comment: commentDoc,
      notificationsCreated
    };
  }, { fetcher });

  return jsonResponse({ ok: true, ...txOut }, 200, corsHeaders);
}

async function handleListNotifications(env, saToken, actor, body, config, fetcher, corsHeaders, opts = {}) {
  const dataEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const audienceMode = opts.forceCtvAudience === true || String(body?.audience || '').trim().toLowerCase() === 'ctv' || actor?.isCtv === true
    ? 'ctv'
    : 'internal';
  const actorEmail = String(actor.email || '').trim().toLowerCase();
  const ctvEmail = audienceMode === 'ctv'
    ? String((actor?.isSuperAdmin && body?.ctvEmail) ? body.ctvEmail : actorEmail).trim().toLowerCase()
    : '';
  const limit = Math.min(100, Math.max(1, Math.floor(Number(body?.limit) || 40)));
  const unreadOnly = body?.unreadOnly === true;
  const rawGroup = String(body?.group || 'all').trim().toLowerCase();
  const filterGroup = (rawGroup === PUSH_NOTIFICATION_GROUP_PAYMENT || rawGroup === 'general') ? rawGroup : 'all';
  const nowMs = Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now();

  let cskhBellSync = { skipped: true, reason: 'NOT_INTERNAL', materializedCount: 0 };
  if (audienceMode === 'internal') {
    cskhBellSync = await lazyMaterializeCskhBellReminders(env, saToken, actor, dataEnv, config, fetcher, nowMs)
      .catch(() => ({ skipped: true, reason: 'SYNC_ERROR', materializedCount: 0 }));
  }

  const docs = await fsDrainCollection(env, saToken, OPS_COLLECTIONS.NOTIFICATIONS, { pageSize: 250, maxDocs: 1000, maxPages: 4 }, fetcher);
  const matched = [];
  let unreadCount = 0;
  const unreadByGroup = { all: 0, payment: 0, general: 0 };
  const totalByGroup = { all: 0, payment: 0, general: 0 };

  const effectiveActorEmail = ctvEmail || actorEmail;
  const effectiveActorUid = String(actor.uid || '').trim();
  for (const d of docs) {
    const n = { notificationId: d.id, ...d.data };
    if (!isNotificationTargetedToActor(n, actor, dataEnv, { audience: audienceMode, ctvEmail })) continue;
    if (isNotificationDismissedByActor(n, effectiveActorEmail)) continue;
    const read = isNotificationReadByActor(n, effectiveActorEmail, effectiveActorUid);
    const group = resolveNotificationGroup(n);
    totalByGroup.all += 1;
    totalByGroup[group] = (totalByGroup[group] || 0) + 1;
    if (!read) {
      unreadCount += 1;
      unreadByGroup.all += 1;
      unreadByGroup[group] = (unreadByGroup[group] || 0) + 1;
    }
    const isDisbursementNotif = typeStartsWithDisbursement(n);
    matched.push({
      ...n,
      ...(n.proposalNo || n.proposalId ? {
        proposalId: String(n.proposalId || n.proposalNo || ''),
        proposalNo: String(n.proposalNo || n.proposalId || '')
      } : {}),
      ...(n.voucherNo || n.voucherId ? {
        voucherId: String(n.voucherId || n.voucherNo || ''),
        voucherNo: String(n.voucherNo || n.voucherId || '')
      } : {}),
      group,
      groupLabel: isDisbursementNotif ? 'Duyệt chi' : (group === PUSH_NOTIFICATION_GROUP_PAYMENT ? 'Thanh toán' : 'Chung'),
      linkUrl: normalizeNotificationLinkUrl(n),
      isRead: read
    });
  }

  matched.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  const groupFiltered = filterGroup === 'all' ? matched : matched.filter((x) => x.group === filterGroup);
  const items = (unreadOnly ? groupFiltered.filter((x) => !x.isRead) : groupFiltered).slice(0, limit);

  return jsonResponse({
    ok: true,
    dataEnv,
    audience: audienceMode,
    group: filterGroup,
    notifications: items,
    unreadCount,
    unreadByGroup,
    totalByGroup,
    total: groupFiltered.length,
    cskhBellSync
  }, 200, corsHeaders);
}

async function handleMarkNotificationsRead(env, saToken, actor, body, config, fetcher, corsHeaders, opts = {}) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  const dataEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const audienceMode = opts.forceCtvAudience === true || String(body?.audience || '').trim().toLowerCase() === 'ctv' || actor?.isCtv === true
    ? 'ctv'
    : 'internal';
  const actorEmail = String(actor.email || '').trim().toLowerCase();
  const ctvEmail = audienceMode === 'ctv' ? actorEmail : '';
  const idsArg = body?.ids;
  const idsObj = idsArg && typeof idsArg === 'object' && !Array.isArray(idsArg) ? idsArg : null;
  const markAll = body?.all === true || idsArg === 'all' || idsObj?.all === true;
  const targetOrderCode = cleanOpsDocId(body?.orderCode || idsObj?.orderCode || '', 40).toUpperCase();
  const targetRequestId = cleanOpsDocId(body?.requestId || idsObj?.requestId || '', 64);
  const targetGroupRaw = String(body?.group || idsObj?.group || '').trim().toLowerCase();
  const targetGroup = (targetGroupRaw === PUSH_NOTIFICATION_GROUP_PAYMENT || targetGroupRaw === 'general') ? targetGroupRaw : '';
  const rawIdList = Array.isArray(idsArg) ? idsArg : (Array.isArray(idsObj?.ids) ? idsObj.ids : []);
  const idSet = new Set(
    rawIdList.map((x) => cleanOpsDocId(x, 120)).filter(Boolean)
  );

  if (!markAll && !targetOrderCode && !targetRequestId && !targetGroup && idSet.size === 0) {
    return jsonResponse({ ok: true, dataEnv, audience: audienceMode, markedCount: 0 }, 200, corsHeaders);
  }

  const docs = await fsDrainCollection(env, saToken, OPS_COLLECTIONS.NOTIFICATIONS, { pageSize: 250, maxDocs: 1000, maxPages: 4 }, fetcher);
  const toUpdate = [];
  let totalUnreadBefore = 0;
  const actorUid = String(actor.uid || '').trim();
  for (const d of docs) {
    const n = { notificationId: d.id, ...d.data };
    if (!isNotificationTargetedToActor(n, actor, dataEnv, { audience: audienceMode, ctvEmail })) continue;
    if (isNotificationDismissedByActor(n, actorEmail)) continue;
    if (isNotificationReadByActor(n, actorEmail, actorUid)) continue;
    totalUnreadBefore += 1;
    if (
      markAll
      || (targetGroup && resolveNotificationGroup(n) === targetGroup)
      || (targetOrderCode && String(n.orderCode || '').toUpperCase() === targetOrderCode)
      || (targetRequestId && String(n.requestId || '') === targetRequestId)
      || idSet.has(n.notificationId)
    ) {
      toUpdate.push(n);
    }
  }

  const markedCount = Math.min(toUpdate.length, 60);
  if (markedCount > 0) {
    const chunk = toUpdate.slice(0, 60);
    const nowIso = new Date().toISOString();
    await runFirestoreTransaction(env, saToken, async (tx) => {
      for (const n of chunk) {
        const readBy = Array.isArray(n.readBy) ? Array.from(new Set([...n.readBy, actorEmail])) : [actorEmail];
        const readByUids = actorUid
          ? (Array.isArray(n.readByUids) ? Array.from(new Set([...n.readByUids, actorUid])) : [actorUid])
          : (Array.isArray(n.readByUids) ? n.readByUids : []);
        const isPersonal = Boolean(
          (n.targetEmail && String(n.targetEmail).toLowerCase() === actorEmail)
          || (actorUid && n.targetUid && String(n.targetUid).trim() === actorUid)
        );
        tx.set(OPS_COLLECTIONS.NOTIFICATIONS, n.notificationId, {
          ...n,
          readBy,
          ...(readByUids.length ? { readByUids } : {}),
          isRead: isPersonal ? true : Boolean(n.isRead),
          readAt: nowIso
        });
      }
    }, { fetcher });
  }

  return jsonResponse({
    ok: true,
    dataEnv,
    audience: audienceMode,
    markedCount,
    unreadCount: Math.max(0, totalUnreadBefore - markedCount)
  }, 200, corsHeaders);
}

async function handleClearAllNotifications(env, saToken, actor, body, config, fetcher, corsHeaders, opts = {}) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  const actorEmail = String(actor?.email || '').trim().toLowerCase();
  if (!actorEmail) {
    return jsonResponse({ ok: false, error: 'AUTH_REQUIRED', message: 'Không xác định được tài khoản người dùng.' }, 401, corsHeaders);
  }
  const dataEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const audienceMode = opts.forceCtvAudience === true
    || String(body?.audience || '').trim().toLowerCase() === 'ctv'
    || actor?.isCtv === true
    ? 'ctv'
    : 'internal';
  const ctvEmail = audienceMode === 'ctv' ? actorEmail : '';
  const nowMs = Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now();
  const clearedAt = new Date(nowMs).toISOString();

  const docs = await fsDrainCollection(env, saToken, OPS_COLLECTIONS.NOTIFICATIONS, { pageSize: 250, maxDocs: 1000, maxPages: 4 }, fetcher);
  const toDismiss = [];
  for (const d of docs) {
    const n = { notificationId: d.id, ...d.data };
    if (!isNotificationTargetedToActor(n, actor, dataEnv, { audience: audienceMode, ctvEmail })) continue;
    if (isNotificationDismissedByActor(n, actorEmail)) continue;
    const createdAt = String(n.createdAt || '');
    if (createdAt && createdAt > clearedAt) continue;
    toDismiss.push(n);
  }

  const chunkSize = 150;
  let clearedCount = 0;
  for (let i = 0; i < toDismiss.length; i += chunkSize) {
    const chunk = toDismiss.slice(i, i + chunkSize);
    await runFirestoreTransaction(env, saToken, async (tx) => {
      for (const n of chunk) {
        const readBy = Array.isArray(n.readBy) ? Array.from(new Set([...n.readBy, actorEmail])) : [actorEmail];
        const dismissedByEmails = Array.isArray(n.dismissedByEmails)
          ? Array.from(new Set([...n.dismissedByEmails, actorEmail]))
          : [actorEmail];
        const prevDismissedMap = n.dismissedAtByEmail && typeof n.dismissedAtByEmail === 'object'
          ? n.dismissedAtByEmail
          : {};
        const dismissedAtByEmail = { ...prevDismissedMap, [actorEmail]: clearedAt };
        const isPersonal = Boolean(n.targetEmail && String(n.targetEmail).toLowerCase() === actorEmail);
        tx.set(OPS_COLLECTIONS.NOTIFICATIONS, n.notificationId, {
          ...n,
          readBy,
          dismissedByEmails,
          dismissedAtByEmail,
          ...(isPersonal ? { isRead: true, dismissed: true, dismissedAt: clearedAt } : {})
        });
      }
      if (i === 0) {
        appendOpsAuditInTx(tx, {
          actor,
          action: 'clear_all_notifications',
          entityType: 'notifications',
          entityId: cleanOpsDocId(`clear_${actorEmail}_${clearedAt.slice(0, 19)}`, 96),
          dataEnv,
          detail: {
            actorEmail,
            audience: audienceMode,
            clearedCount: toDismiss.length,
            clearedAt
          }
        });
      }
    }, { fetcher });
    clearedCount += chunk.length;
  }

  return jsonResponse({
    ok: true,
    dataEnv,
    audience: audienceMode,
    clearedCount,
    clearedAt,
    unreadCount: 0
  }, 200, corsHeaders);
}

async function handleRunThresholdSweep(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!actor.isSuperAdmin && !actor.isAccountant && !actor.isManager) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Chi Quan tri, Quan ly hoac Ke toan moi duoc chay quet nguong thong bao.' },
      403,
      corsHeaders
    );
  }

  const dataEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const thresholds = await loadNotificationThresholds(env, saToken, fetcher);
  const parsedNow = body?.nowIso ? Date.parse(body.nowIso) : NaN;
  const nowMs = Number.isFinite(parsedNow) ? parsedNow : Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const [portalOrdersRes, voucherGrantsRes, opsOrdersRes] = await Promise.all([
    fsListCollection(env, saToken, 'portal_orders', { pageSize: 250 }, fetcher).catch(() => ({ docs: [] })),
    fsListCollection(env, saToken, 'voucher_grants', { pageSize: 250 }, fetcher).catch(() => ({ docs: [] })),
    fsListCollection(env, saToken, OPS_COLLECTIONS.ORDERS, { pageSize: 250 }, fetcher).catch(() => ({ docs: [] }))
  ]);

  const requestRows = [
    ...(portalOrdersRes?.docs || []).map((d) => ({ requestId: d.id, ...d.data })),
    ...(Array.isArray(body?.requests) ? body.requests : [])
  ];
  const voucherRows = [
    ...(voucherGrantsRes?.docs || []).map((d) => ({ voucherId: d.id, ...d.data })),
    ...(Array.isArray(body?.vouchers) ? body.vouchers : [])
  ];
  const orderRows = [
    ...(opsOrdersRes?.docs || []).map((d) => ({ orderCode: d.id, ...d.data })),
    ...(Array.isArray(body?.orders) ? body.orders : [])
  ];

  const candidatesById = new Map();
  const systemActor = { email: 'system@timestravel.vn', name: 'Hệ thống Times Travel' };

  // 1. Manager escalation: CTV request unclaimed >= unassignedRequestMinutes (default 30m), branch-scoped (Fail-Closed)
  const unassignedMs = thresholds.unassignedRequestMinutes * 60_000;
  const closedReqStatuses = new Set(['cancelled', 'deleted', 'completed', 'huy', 'hủy', 'hoan tat', 'hoàn tất', 'da kiem phong', 'đã kiểm phòng']);
  for (const r of requestRows) {
    if (!r || typeof r !== 'object' || r.isDeleted === true || r.convertedOrderCode) continue;
    if (r.dataEnv && r.dataEnv !== dataEnv) continue;
    const st = String(r.status || '').trim().toLowerCase();
    if (closedReqStatuses.has(st)) continue;
    const hasOwner = Boolean(
      String(r.assignedSalesEmail || '').trim()
      || String(r.claimedBy || '').trim()
      || String(r.claimedByEmail || '').trim()
      || (String(r.assignedSalesUid || '').trim() && String(r.assignmentStatus || '').toUpperCase() !== 'UNASSIGNED_QUEUE')
    );
    if (hasOwner) continue;
    const createdMs = Date.parse(r.createdAt || '');
    if (!Number.isFinite(createdMs) || (nowMs - createdMs) < unassignedMs) continue;
    const reqId = cleanOpsDocId(r.requestId || r.id || r.requestCode || '', 64);
    if (!reqId) continue;
    const branchCode = formatCanonicalBranchCode(r.branchCode || r.branch || '');
    const channel = sanitizeOpsText(r.channel || 'web', 24).toLowerCase();
    const recipientKey = branchCode ? `manager_${branchCode}` : 'manager_unscoped';
    const notifId = buildDeterministicNotificationId(reqId, recipientKey, 'unassigned_request_escalation');
    if (!candidatesById.has(notifId)) {
      const elapsedMin = Math.max(thresholds.unassignedRequestMinutes, Math.floor((nowMs - createdMs) / 60_000));
      candidatesById.set(notifId, {
        category: 'unassignedEscalations',
        notificationId: notifId,
        payload: {
          dataEnv,
          eventId: reqId,
          recipientKey,
          eventType: 'unassigned_request_escalation',
          targetRole: 'manager',
          audience: 'internal',
          internalOnly: true,
          requestId: reqId,
          channel,
          branchCode,
          title: `Yêu cầu CTV quá ${thresholds.unassignedRequestMinutes} phút chưa nhận`,
          message: `${sanitizeOpsText(r.hotelName || r.requestCode || reqId, 100)} (${channel.toUpperCase()}) chờ tiếp nhận ${elapsedMin} phút.`,
          linkUrl: `/KLV?tab=orders&requestId=${encodeURIComponent(reqId)}`,
          actor: systemActor,
          nowIso
        }
      });
    }
  }

  // 2. CTV voucher expiry reminder: expiring within voucherExpiryDays (default 3d)
  const voucherWindowMs = thresholds.voucherExpiryDays * 86_400_000;
  const inactiveVoucherStates = new Set(['used', 'redeemed', 'expired', 'revoked', 'cancelled', 'deleted']);
  for (const v of voucherRows) {
    if (!v || typeof v !== 'object') continue;
    if (v.dataEnv && v.dataEnv !== dataEnv) continue;
    const st = String(v.state || v.status || 'active').trim().toLowerCase();
    if (inactiveVoucherStates.has(st)) continue;
    const expMs = Date.parse(v.expiresAt || v.validUntil || '');
    if (!Number.isFinite(expMs)) continue;
    const remMs = expMs - nowMs;
    if (remMs <= 0 || remMs > voucherWindowMs) continue;
    const voucherId = cleanOpsDocId(v.voucherId || v.id || v.code || '', 64);
    const ctvEmail = String(v.ctvEmail || v.ownerEmail || v.email || '').trim().toLowerCase();
    if (!voucherId || !ctvEmail) continue;
    const notifId = buildDeterministicNotificationId(voucherId, ctvEmail, 'ctv_voucher_expiring');
    if (!candidatesById.has(notifId)) {
      const remDays = Math.max(1, Math.ceil(remMs / 86_400_000));
      candidatesById.set(notifId, {
        category: 'voucherExpiryAlerts',
        notificationId: notifId,
        payload: {
          dataEnv,
          eventId: voucherId,
          recipientKey: ctvEmail,
          eventType: 'ctv_voucher_expiring',
          targetEmail: ctvEmail,
          targetRole: 'ctv',
          audience: 'ctv',
          internalOnly: false,
          title: `Voucher sắp hết hạn (còn ${remDays} ngày)`,
          message: `Mã ưu đãi ${sanitizeOpsText(v.code || v.title || voucherId, 80)} sẽ hết hạn trong ${remDays} ngày tới.`,
          linkUrl: `/?tab=ctv-vouchers&voucherId=${encodeURIComponent(voucherId)}`,
          actor: systemActor,
          nowIso
        }
      });
    }
  }

  // 3. Payment Accountant deposit/payment deadline reminder: within depositReminderHours (default 24h)
  //    Strictly routed to targetRole='payment_accountant' (HARD-BLOCKED for Sales & Lan Anh!)
  const depositWindowMs = thresholds.depositReminderHours * 3_600_000;
  for (const o of orderRows) {
    if (!o || typeof o !== 'object' || o.isDeleted === true) continue;
    const orderEnv = o.dataEnv === 'live' ? 'live' : 'pilot';
    if (orderEnv !== dataEnv) continue;
    const st = String(o.status || '').trim().toLowerCase();
    if (st === 'cancelled' || st === 'deleted' || st === 'completed') continue;
    const payStatus = String(o.paymentStatus || '').trim().toLowerCase();
    if (payStatus === 'paid' || o.isDepositPaid === true) continue;
    const totalPayable = Number(o.totalPayable ?? o.totalNet ?? 0);
    const actualPaid = Number(o.actualPaid ?? 0);
    if (Number.isFinite(totalPayable) && totalPayable > 0 && Number.isFinite(actualPaid) && actualPaid >= totalPayable) {
      continue;
    }
    const deadlineRaw = o.depositDeadline || o.paymentDeadline || o.codeReturnPaymentDeadline || o.supplierPaymentDeadline || '';
    const deadlineMs = Date.parse(deadlineRaw);
    if (!Number.isFinite(deadlineMs)) continue;
    const remMs = deadlineMs - nowMs;
    if (remMs <= 0 || remMs > depositWindowMs) continue;
    const orderCode = cleanOpsDocId(o.orderCode || '', 48).toUpperCase();
    if (!orderCode) continue;
    const eventType = o.depositDeadline ? 'deposit_reminder' : 'payment_reminder';
    const recipientKey = 'role_payment_accountant';
    const notifId = buildDeterministicNotificationId(orderCode, recipientKey, eventType);
    if (!candidatesById.has(notifId)) {
      const remHours = Math.max(1, Math.ceil(remMs / 3_600_000));
      candidatesById.set(notifId, {
        category: 'depositReminders',
        notificationId: notifId,
        payload: {
          dataEnv,
          eventId: orderCode,
          recipientKey,
          eventType,
          targetRole: 'payment_accountant',
          audience: 'internal',
          internalOnly: true,
          orderCode,
          branchCode: formatCanonicalBranchCode(o.branchCode || o.branch || ''),
          title: `Nhắc hạn cọc / thanh toán · ${orderCode}`,
          message: `Đơn ${orderCode} (${sanitizeOpsText(o.primaryServiceName || o.guestRepName || 'NCC', 80)}) đến hạn thanh toán trong ${remHours} giờ.`,
          linkUrl: `/KLV?order=${encodeURIComponent(orderCode)}`,
          actor: systemActor,
          nowIso
        }
      });
    }
  }

  const candidates = Array.from(candidatesById.values()).slice(0, 120);
  const createdIds = [];
  let skippedExisting = 0;
  const summary = {
    unassignedEscalations: 0,
    voucherExpiryAlerts: 0,
    depositReminders: 0
  };

  if (candidates.length > 0) {
    await runFirestoreTransaction(env, saToken, async (tx) => {
      const docNames = candidates.map((c) => fsDocName(env, OPS_COLLECTIONS.NOTIFICATIONS, c.notificationId));
      const snapMap = await tx.batchGet(docNames);
      for (const c of candidates) {
        const docName = fsDocName(env, OPS_COLLECTIONS.NOTIFICATIONS, c.notificationId);
        if (snapMap.get(docName)?.exists === true) {
          skippedExisting += 1;
          continue;
        }
        const written = writeDeterministicNotificationInTx(tx, c.payload);
        if (written?.notificationId) {
          createdIds.push(written.notificationId);
          summary[c.category] = (summary[c.category] || 0) + 1;
        }
      }
      if (createdIds.length > 0) {
        appendOpsAuditInTx(tx, {
          actor,
          action: 'run_threshold_sweep',
          entityType: 'notifications',
          entityId: `sweep_${nowIso.slice(0, 16)}`,
          dataEnv,
          detail: { thresholds, createdCount: createdIds.length, skippedExisting, summary }
        });
      }
    }, { fetcher });
  }

  return jsonResponse({
    ok: true,
    dataEnv,
    thresholds,
    evaluatedAt: nowIso,
    createdCount: createdIds.length,
    skippedExisting,
    createdIds,
    summary
  }, 200, corsHeaders);
}

async function handleCheckNotifStamp(env, saToken, actor, body, config, fetcher, corsHeaders, opts = {}) {
  const dataEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const nowMs = Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now();
  const stamp = await readActorNotifStamp(
    env,
    saToken,
    {
      dataEnv,
      actor,
      nowMs,
      bypassCache: body?.bypassCache === true
    },
    fetcher
  );
  const actorRev = Math.max(0, Number(stamp?.actorRev || 0) || 0);
  const stampedAt = String(stamp?.updatedAt || '');
  return jsonResponse({
    ok: true,
    dataEnv: stamp?.dataEnv || dataEnv,
    rev: actorRev,
    actorRev,
    globalRev: Math.max(0, Number(stamp?.rev || 0) || 0),
    broadcastRev: Math.max(0, Number(stamp?.broadcastRev || 0) || 0),
    unreadHint: actorRev > 0,
    stampedAt,
    updatedAt: stampedAt,
    fromCache: Boolean(stamp?.fromCache)
  }, 200, corsHeaders);
}

async function resolveCtvOrOpsActor(request, env, fetcher) {
  const opsAuth = await resolveOpsActor(request, env, fetcher);
  if (opsAuth.ok) return opsAuth;
  if (opsAuth.error !== 'OPS_FORBIDDEN' && opsAuth.error !== 'OPS_ACCESS_DENIED') {
    return opsAuth;
  }
  const authHdr = request.headers.get('Authorization') || '';
  if (!authHdr.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'AUTH_REQUIRED' };
  }
  const token = authHdr.slice(7).trim();
  const verified = await verifyFirebaseIdTokenEdge(token, getProjectId(env), fetcher);
  if (!verified || !verified.email) {
    return { ok: false, status: 401, error: 'INVALID_TOKEN' };
  }
  const saToken = await getSaToken(env, fetcher);
  return {
    ok: true,
    saToken,
    actor: {
      uid: verified.uid,
      email: verified.email.toLowerCase(),
      name: sanitizeOpsText(verified.name || verified.email.split('@')[0], 80),
      staffRole: 'ctv',
      role: 'ctv',
      isCtv: true,
      isSuperAdmin: false,
      isAccountant: false,
      isStrictAccountant: false,
      isManager: false
    }
  };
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

  const action = String(body?.action || '').trim().toLowerCase();

  // M34.01: Dual-Auth public tracking / confirm / 2-way reply routes (also supported on /api/submit-ticket)
  if (action === 'get_public_track_request' || action === 'ctv_confirm_request' || action === 'ctv_reply_request') {
    const waitUntil = typeof context?.waitUntil === 'function' ? context.waitUntil.bind(context) : null;
    try {
      if (action === 'get_public_track_request') {
        return await handleGetPublicTrackRequest(request, env, body, fetcher, corsHeaders, { nowMs: context.nowMs });
      }
      if (action === 'ctv_confirm_request') {
        return await handleCtvConfirmRequest(request, env, body, fetcher, corsHeaders, { nowMs: context.nowMs, waitUntil });
      }
      return await handleCtvReplyRequest(request, env, body, fetcher, corsHeaders, { nowMs: context.nowMs, waitUntil });
    } catch (err) {
      const status = Number(err?.status) || 500;
      return jsonResponse(
        {
          ok: false,
          error: err?.code || err?.message || 'INTERNAL_ERROR',
          message: err?.message || 'INTERNAL_ERROR'
        },
        status >= 400 && status < 600 ? status : 500,
        corsHeaders
      );
    }
  }

  const isCtvSafeAction = (
    action === 'list_ctv_notifications'
    || action === 'mark_ctv_notifications_read'
    || action === 'clear_all_notifications'
    || ((action === 'list_notifications' || action === 'mark_notifications_read') && String(body?.audience || '').trim().toLowerCase() === 'ctv')
  );
  // T21-M16A (P0): Hard-block 403 for ANY internal ops-comments action when X-TT-Pilot-Persona: ctv header is present
  if (!isCtvSafeAction && isCtvOrPilotCtvRequest(request, null)) {
    return jsonResponse(
      {
        ok: false,
        error: 'CTV_INTERNAL_BELL_FORBIDDEN',
        message: 'Chế độ hoặc tài khoản CTV không được truy cập chuông thông báo và bình luận nội bộ.'
      },
      403,
      corsHeaders
    );
  }
  const auth = isCtvSafeAction
    ? await resolveCtvOrOpsActor(request, env, fetcher)
    : await resolveOpsActor(request, env, fetcher);
  if (!auth.ok) {
    const errHeaders = { ...corsHeaders };
    if (auth.clearCookieHeader) errHeaders['Set-Cookie'] = auth.clearCookieHeader;
    return jsonResponse({ ok: false, error: auth.error, message: auth.message || auth.error }, auth.status, errHeaders);
  }
  if (!isCtvSafeAction && isCtvOrPilotCtvRequest(request, auth.actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'CTV_INTERNAL_BELL_FORBIDDEN',
        message: 'Tài khoản CTV không được truy cập chuông thông báo và bình luận nội bộ.'
      },
      403,
      corsHeaders
    );
  }

  if (COMMENT_MUTATION_ACTIONS.has(action)) {
    const mayAllowPilotAccountant = PILOT_ACCOUNTANT_COMMENT_ACTIONS.has(action)
      && auth.actor?.pilotPersonaActive === 'accountant';
    if (!mayAllowPilotAccountant) {
      const roBlock = assertNotReadOnlyPersona(auth.actor, corsHeaders);
      if (roBlock) return roBlock;
    }
  }
  try {
    const config = await loadOpsSystemConfig(env, auth.saToken, fetcher);
    if (
      PILOT_ACCOUNTANT_COMMENT_ACTIONS.has(action)
      && auth.actor?.pilotPersonaActive === 'accountant'
      && config.activeDataEnv !== 'pilot'
    ) {
      const roBlock = assertNotReadOnlyPersona(auth.actor, corsHeaders);
      if (roBlock) return roBlock;
    }
    if (action === 'list') {
      return await handleListComments(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'add') {
      return await handleAddComment(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'update_edit_request') {
      return await handleUpdateEditRequest(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'check_notif_stamp') {
      return await handleCheckNotifStamp(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, { nowMs: context.nowMs });
    }
    if (action === 'list_notifications') {
      return await handleListNotifications(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, { nowMs: context.nowMs });
    }
    if (action === 'list_ctv_notifications') {
      return await handleListNotifications(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, { forceCtvAudience: true, nowMs: context.nowMs });
    }
    if (action === 'mark_notifications_read') {
      return await handleMarkNotificationsRead(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'mark_ctv_notifications_read') {
      return await handleMarkNotificationsRead(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, { forceCtvAudience: true });
    }
    if (action === 'clear_all_notifications') {
      return await handleClearAllNotifications(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, { nowMs: context.nowMs });
    }
    if (action === 'run_threshold_sweep' || action === 'evaluate_thresholds') {
      return await handleRunThresholdSweep(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    return jsonResponse({ ok: false, error: 'UNKNOWN_ACTION', action }, 400, corsHeaders);
  } catch (err) {
    const status = Number(err?.status) || 500;
    return jsonResponse(
      {
        ok: false,
        error: err?.code || err?.message || 'INTERNAL_ERROR',
        ...(err?.reason ? { reason: err.reason } : {}),
        message: err?.message || 'INTERNAL_ERROR'
      },
      status >= 400 && status < 600 ? status : 500,
      corsHeaders
    );
  }
}
