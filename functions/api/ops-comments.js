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
  jsonResponse
} from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  buildCommentDocId,
  cleanOpsDocId,
  formatCanonicalBranchCode,
  sanitizeOpsText
} from '../_lib/opsSchema.js';
import {
  resolveOpsActor,
  loadOpsSystemConfig,
  fsGetDoc,
  fsListCollection,
  fsDrainCollection,
  fsDocName,
  runFirestoreTransaction,
  canActorViewScopedRecord,
  stripActualPaidForActor,
  syncOrderAndIndexInTx,
  appendOpsAuditInTx,
  assertNotReadOnlyPersona
} from '../_lib/opsFirestore.js';

const COMMENT_MUTATION_ACTIONS = new Set([
  'add',
  'update_edit_request',
  'mark_notifications_read'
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
  const normalized = order.createdByEmail || !order.createdBy
    ? order
    : { ...order, createdByEmail: order.createdBy };
  if (canActorViewScopedRecord(actor, normalized, opts)) return true;
  // FAIL-CLOSED: branch-scoped managers NEVER bypass branch isolation via createdBy
  if (actor.isManager) return false;
  if (opts.allowDeleted !== true && (order.isDeleted === true || order.status === 'deleted')) return false;
  const creator = String(order.createdBy || '').trim().toLowerCase();
  return Boolean(creator && creator === String(actor.email || '').trim().toLowerCase());
}

function canActorManageAccountingEditRequest(actor) {
  return Boolean(actor && actor.canResolveAccountingEditRequest === true && actor.isStrictAccountant === true);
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

function buildNotificationDoc({
  dataEnv,
  type,
  orderCode,
  commentId = '',
  title = '',
  message = '',
  targetEmail = '',
  targetRole = '',
  branchCode = '',
  actor,
  nowIso
}) {
  const rand = Math.random().toString(36).slice(2, 8);
  const notificationId = cleanOpsDocId(`ntf_${Date.now()}_${orderCode}_${rand}`, 96);
  const qOrder = encodeURIComponent(orderCode);
  const qCmt = commentId ? `&comment=${encodeURIComponent(commentId)}` : '';
  return {
    notificationId,
    dataEnv,
    type: sanitizeOpsText(type || 'order_comment', 40),
    orderCode,
    commentId,
    title: sanitizeOpsText(title, 120),
    message: sanitizeOpsText(message, 280),
    targetEmail: String(targetEmail || '').trim().toLowerCase(),
    targetRole: String(targetRole || '').trim().toLowerCase(),
    branchCode: sanitizeOpsText(branchCode || '', 16),
    actorEmail: String(actor?.email || '').trim().toLowerCase(),
    actorName: sanitizeOpsText(actor?.name || actor?.email || '', 80),
    isRead: false,
    readBy: [],
    linkUrl: `/KLV?order=${qOrder}${qCmt}`,
    createdAt: nowIso
  };
}

function isNotificationTargetedToActor(notif, actor, dataEnv) {
  if (!notif || typeof notif !== 'object') return false;
  if (notif.dataEnv && dataEnv && notif.dataEnv !== dataEnv) return false;
  const actorEmail = String(actor?.email || '').trim().toLowerCase();
  const targetEmail = String(notif.targetEmail || '').trim().toLowerCase();
  const targetRole = String(notif.targetRole || '').trim().toLowerCase();
  const notifActor = String(notif.actorEmail || '').trim().toLowerCase();

  if (targetEmail && targetEmail === actorEmail) return true;
  if (targetRole === 'accountant' && (actor?.isStrictAccountant === true || actor?.isAccountant === true)) {
    if (notifActor && notifActor === actorEmail) return false;
    return true;
  }
  return false;
}

function isNotificationReadByActor(notif, actorEmail) {
  if (!notif) return true;
  if (notif.targetEmail && String(notif.targetEmail).toLowerCase() === actorEmail && notif.isRead === true) {
    return true;
  }
  return Array.isArray(notif.readBy) && notif.readBy.includes(actorEmail);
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
    canManageEditRequest: canActorManageAccountingEditRequest(actor),
    comments,
    unreadCount
  }, 200, corsHeaders);
}

async function handleAddComment(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  if (!orderCode) {
    return jsonResponse({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }
  const rawText = body?.body ?? body?.text ?? body?.content ?? body?.message ?? '';
  const text = sanitizeOpsText(rawText, 2000);
  if (!text) {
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
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }
    const order = { orderCode, ...existing.data };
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

    const commentDoc = {
      commentId,
      orderCode,
      dataEnv,
      commentType: 'user_comment',
      body: text,
      itemId,
      replyToId,
      authorEmail: actor.email,
      authorName: actor.name,
      authorRole: actor.staffRole,
      readBy: [actor.email],
      createdAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.ORDER_COMMENTS, commentId, commentDoc);

    // Web-only notifications (0 emails)
    const notificationsCreated = [];
    const salesEmail = String(order.salesEmail || '').trim().toLowerCase();
    if (salesEmail && salesEmail !== actor.email) {
      const nSales = buildNotificationDoc({
        dataEnv,
        type: 'order_comment',
        orderCode,
        commentId,
        title: `Bình luận mới · ${orderCode}`,
        message: `${actor.name || actor.email}: ${text.slice(0, 140)}`,
        targetEmail: salesEmail,
        branchCode: order.branchCode || '',
        actor,
        nowIso
      });
      tx.set(OPS_COLLECTIONS.NOTIFICATIONS, nSales.notificationId, nSales);
      notificationsCreated.push(nSales.notificationId);
    }
    if (!actor.isStrictAccountant) {
      const nAcc = buildNotificationDoc({
        dataEnv,
        type: 'order_comment',
        orderCode,
        commentId,
        title: `Bình luận mới · ${orderCode}`,
        message: `${actor.name || actor.email}: ${text.slice(0, 140)}`,
        targetRole: 'accountant',
        branchCode: order.branchCode || '',
        actor,
        nowIso
      });
      tx.set(OPS_COLLECTIONS.NOTIFICATIONS, nAcc.notificationId, nAcc);
      notificationsCreated.push(nAcc.notificationId);
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'add_order_comment',
      entityType: 'order_comment',
      entityId: commentId,
      dataEnv,
      detail: { orderCode, commentId, itemId, isLocked: order.isLocked === true }
    });

    return {
      comment: commentDoc,
      orderCode,
      editRequestState: String(order.editRequestState || '').toLowerCase(),
      isLocked: order.isLocked === true,
      notificationsCreated
    };
  }, { fetcher });

  return jsonResponse({ ok: true, ...txOut }, 201, corsHeaders);
}

async function handleUpdateEditRequest(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  if (!orderCode) {
    return jsonResponse({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }
  const nextState = String(body?.state || '').trim().toLowerCase();
  if (!['open', 'submitted_recheck', 'resolved'].includes(nextState)) {
    return jsonResponse(
      { ok: false, error: 'INVALID_EDIT_REQUEST_STATE', message: 'Trạng thái hợp lệ: open, submitted_recheck, resolved.' },
      400,
      corsHeaders
    );
  }

  // Strict RBAC Gate: ONLY isStrictAccountant (canResolveAccountingEditRequest === true) can open or resolve 'Cần sửa'
  if ((nextState === 'open' || nextState === 'resolved') && !canActorManageAccountingEditRequest(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'ACCOUNTANT_ONLY_EDIT_REQUEST',
        message: 'Chỉ Kế toán mới có quyền mở, trả lại hoặc bấm Đã xử lý cho yêu cầu Cần sửa nghiệp vụ kế toán.'
      },
      403,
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
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }
    const order = { orderCode, ...existing.data };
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
    const notificationsCreated = [];
    if (nextState === 'open' && salesEmail && salesEmail !== actor.email) {
      const nSales = buildNotificationDoc({
        dataEnv,
        type: 'edit_request_open',
        orderCode,
        commentId,
        title: `Cần sửa · ${orderCode}`,
        message: statusText,
        targetEmail: salesEmail,
        branchCode: order.branchCode || '',
        actor,
        nowIso
      });
      tx.set(OPS_COLLECTIONS.NOTIFICATIONS, nSales.notificationId, nSales);
      notificationsCreated.push(nSales.notificationId);
    } else if (nextState === 'submitted_recheck') {
      const nAcc = buildNotificationDoc({
        dataEnv,
        type: 'edit_request_recheck',
        orderCode,
        commentId,
        title: `Chờ kiểm lại · ${orderCode}`,
        message: statusText,
        targetRole: 'accountant',
        branchCode: order.branchCode || '',
        actor,
        nowIso
      });
      tx.set(OPS_COLLECTIONS.NOTIFICATIONS, nAcc.notificationId, nAcc);
      notificationsCreated.push(nAcc.notificationId);
    } else if (nextState === 'resolved' && salesEmail && salesEmail !== actor.email) {
      const nSales = buildNotificationDoc({
        dataEnv,
        type: 'edit_request_resolved',
        orderCode,
        commentId,
        title: `Đã xử lý · ${orderCode}`,
        message: statusText,
        targetEmail: salesEmail,
        branchCode: order.branchCode || '',
        actor,
        nowIso
      });
      tx.set(OPS_COLLECTIONS.NOTIFICATIONS, nSales.notificationId, nSales);
      notificationsCreated.push(nSales.notificationId);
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

async function handleListNotifications(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const dataEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const actorEmail = String(actor.email || '').trim().toLowerCase();
  const limit = Math.min(100, Math.max(1, Math.floor(Number(body?.limit) || 40)));
  const unreadOnly = body?.unreadOnly === true;

  const docs = await fsDrainCollection(env, saToken, OPS_COLLECTIONS.NOTIFICATIONS, { pageSize: 250, maxDocs: 1000, maxPages: 4 }, fetcher);
  const matched = [];
  let unreadCount = 0;

  for (const d of docs) {
    const n = { notificationId: d.id, ...d.data };
    if (!isNotificationTargetedToActor(n, actor, dataEnv)) continue;
    const read = isNotificationReadByActor(n, actorEmail);
    if (!read) unreadCount += 1;
    matched.push({ ...n, isRead: read });
  }

  matched.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  const items = (unreadOnly ? matched.filter((x) => !x.isRead) : matched).slice(0, limit);

  return jsonResponse({
    ok: true,
    dataEnv,
    notifications: items,
    unreadCount,
    total: matched.length
  }, 200, corsHeaders);
}

async function handleMarkNotificationsRead(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  const dataEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const actorEmail = String(actor.email || '').trim().toLowerCase();
  const idsArg = body?.ids;
  const idsObj = idsArg && typeof idsArg === 'object' && !Array.isArray(idsArg) ? idsArg : null;
  const markAll = body?.all === true || idsArg === 'all' || idsObj?.all === true;
  const targetOrderCode = cleanOpsDocId(body?.orderCode || idsObj?.orderCode || '', 40).toUpperCase();
  const rawIdList = Array.isArray(idsArg) ? idsArg : (Array.isArray(idsObj?.ids) ? idsObj.ids : []);
  const idSet = new Set(
    rawIdList.map((x) => cleanOpsDocId(x, 96)).filter(Boolean)
  );

  if (!markAll && !targetOrderCode && idSet.size === 0) {
    return jsonResponse({ ok: true, markedCount: 0 }, 200, corsHeaders);
  }

  const docs = await fsDrainCollection(env, saToken, OPS_COLLECTIONS.NOTIFICATIONS, { pageSize: 250, maxDocs: 1000, maxPages: 4 }, fetcher);
  const toUpdate = [];
  for (const d of docs) {
    const n = { notificationId: d.id, ...d.data };
    if (!isNotificationTargetedToActor(n, actor, dataEnv)) continue;
    if (isNotificationReadByActor(n, actorEmail)) continue;
    if (markAll || (targetOrderCode && String(n.orderCode || '').toUpperCase() === targetOrderCode) || idSet.has(n.notificationId)) {
      toUpdate.push(n);
    }
  }

  if (toUpdate.length > 0) {
    const chunk = toUpdate.slice(0, 60);
    const nowIso = new Date().toISOString();
    await runFirestoreTransaction(env, saToken, async (tx) => {
      for (const n of chunk) {
        const readBy = Array.isArray(n.readBy) ? Array.from(new Set([...n.readBy, actorEmail])) : [actorEmail];
        const isPersonal = Boolean(n.targetEmail && String(n.targetEmail).toLowerCase() === actorEmail);
        tx.set(OPS_COLLECTIONS.NOTIFICATIONS, n.notificationId, {
          ...n,
          readBy,
          isRead: isPersonal ? true : Boolean(n.isRead),
          readAt: nowIso
        });
      }
    }, { fetcher });
  }

  return jsonResponse({
    ok: true,
    dataEnv,
    markedCount: Math.min(toUpdate.length, 60)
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
    const errHeaders = { ...corsHeaders };
    if (auth.clearCookieHeader) errHeaders['Set-Cookie'] = auth.clearCookieHeader;
    return jsonResponse({ ok: false, error: auth.error, message: auth.message || auth.error }, auth.status, errHeaders);
  }

  const action = String(body?.action || '').trim().toLowerCase();
  if (COMMENT_MUTATION_ACTIONS.has(action)) {
    const roBlock = assertNotReadOnlyPersona(auth.actor, corsHeaders);
    if (roBlock) return roBlock;
  }
  try {
    const config = await loadOpsSystemConfig(env, auth.saToken, fetcher);
    if (action === 'list') {
      return await handleListComments(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'add') {
      return await handleAddComment(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'update_edit_request') {
      return await handleUpdateEditRequest(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'list_notifications') {
      return await handleListNotifications(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'mark_notifications_read') {
      return await handleMarkNotificationsRead(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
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
