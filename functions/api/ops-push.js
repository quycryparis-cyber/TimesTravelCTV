/**
 * Times Travel CTV v6.11.12 — Web Push Device Registry & Pilot Simulation API
 * Endpoint: POST /api/ops-push
 *
 * Actions:
 *   - register_device: registers/updates ops_push_devices/{tokenHash} for authenticated Ops staff;
 *       shared-device overwrite immediately revokes previous owner on same browser/token; caps at PUSH_DEVICE_MAX_PER_UID (6).
 *   - unregister_device: removes ops_push_devices/{tokenHash} on logout / account switch.
 *   - revoke_uid_devices: admin/manager/self revokes all registered push devices of a UID/email/staffId.
 *   - device_status: returns current user's active device count + Fail-Closed webPushConfigured status (0 token exposure).
 *   - test_push_simulation: STRICTLY Pilot/mock only (403 LIVE_PUSH_SIMULATION_FORBIDDEN on Live); never fires fake push on Live.
 */
import { isAllowedOrigin, jsonResponse, verifyFirebaseIdTokenEdge } from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  PUSH_DEVICE_MAX_PER_UID,
  cleanOpsDocId,
  normalizeCanonicalStaffId,
  sanitizeOpsText
} from '../_lib/opsSchema.js';
import {
  appendOpsAuditInTx,
  assertNotReadOnlyPersona,
  fsDocName,
  fsGetDoc,
  getProjectId,
  getSaToken,
  listCollectionBounded,
  loadOpsSystemConfig,
  resolveOpsActor,
  runFirestoreTransaction
} from '../_lib/opsFirestore.js';
import {
  buildTingeePushNotificationDoc,
  computePushDeviceDocId,
  isFcmWebPushConfigured,
  revokeUidPushDevices,
  sendTingeePaymentWebPush
} from '../_lib/fcmEdgePush.js';

const ALLOWED_PLATFORMS = new Set(['ios', 'android', 'web', 'desktop', 'preview']);

function buildCorsHeaders(origin) {
  if (!origin) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-TT-Pilot-Persona, X-TT-Pilot-Test-Mode',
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

function validatePushToken(raw) {
  const token = String(raw || '').trim();
  if (!token || token.length < 20 || token.length > 4096) return '';
  if (/[\x00-\x1F\x7F\s]/.test(token)) return '';
  return token;
}

function normalizePlatform(raw) {
  const p = String(raw || 'web').trim().toLowerCase();
  return ALLOWED_PLATFORMS.has(p) ? p : 'web';
}

async function resolveAnyAuthedForUnregister(request, env, fetcher) {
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
  if (!verified || !verified.uid) {
    return { ok: false, status: 401, error: 'INVALID_TOKEN' };
  }
  const saToken = await getSaToken(env, fetcher);
  return {
    ok: true,
    saToken,
    actor: {
      uid: verified.uid,
      email: String(verified.email || '').trim().toLowerCase(),
      name: sanitizeOpsText(verified.name || verified.email || '', 80),
      staffRole: 'ctv',
      isSuperAdmin: false,
      isAdmin: false,
      isManager: false
    }
  };
}

async function handleRegisterDevice(env, saToken, actor, config, body, request, fetcher, corsHeaders, nowIso) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!actor?.uid) {
    return jsonResponse({ ok: false, error: 'MISSING_ACTOR_UID', message: 'Không xác định được UID tài khoản.' }, 400, corsHeaders);
  }
  const token = validatePushToken(body?.token || body?.fcmToken || body?.device?.token || '');
  if (!token) {
    return jsonResponse({ ok: false, error: 'INVALID_PUSH_TOKEN', message: 'FCM device token không hợp lệ.' }, 400, corsHeaders);
  }

  const tokenHash = await computePushDeviceDocId(token);
  const platform = normalizePlatform(body?.platform || body?.device?.platform);
  const deviceName = sanitizeOpsText(body?.deviceName || body?.device?.deviceName || 'Times Travel App', 80);
  const userAgent = sanitizeOpsText(body?.userAgent || request.headers.get('User-Agent') || '', 180);
  const dataEnv = config?.activeDataEnv === 'live' ? 'live' : 'pilot';

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const devName = fsDocName(env, OPS_COLLECTIONS.PUSH_DEVICES, tokenHash);
    const snapMap = await tx.batchGet([devName]);
    const existing = snapMap.get(devName)?.data || null;
    const prevUid = String(existing?.uid || '').trim();
    const reassignedFromPreviousOwner = Boolean(prevUid && prevUid !== actor.uid);

    const nextDoc = {
      tokenHash,
      token,
      uid: String(actor.uid).trim(),
      email: String(actor.email || '').trim().toLowerCase(),
      staffId: normalizeCanonicalStaffId(actor.staffId || ''),
      staffRole: sanitizeOpsText(actor.staffRole || '', 40),
      platform,
      deviceName,
      userAgent,
      active: true,
      revoked: false,
      dataEnv,
      registeredAt: existing?.uid === actor.uid && existing?.registeredAt ? existing.registeredAt : nowIso,
      lastSeenAt: nowIso,
      updatedAt: nowIso,
      ...(reassignedFromPreviousOwner ? { previousOwnerOverwrittenAt: nowIso } : {})
    };
    tx.set(OPS_COLLECTIONS.PUSH_DEVICES, tokenHash, nextDoc);

    appendOpsAuditInTx(tx, {
      actor,
      action: 'register_push_device',
      entityType: 'push_device',
      entityId: tokenHash,
      dataEnv,
      detail: {
        tokenHash,
        platform,
        reassignedFromPreviousOwner
      }
    });

    return { reassignedFromPreviousOwner, doc: nextDoc };
  }, { fetcher });

  // Enforce PUSH_DEVICE_MAX_PER_UID (6) — evict oldest devices beyond cap for this UID
  const allDevices = await listCollectionBounded(
    env,
    saToken,
    OPS_COLLECTIONS.PUSH_DEVICES,
    { pageSize: 200, maxPages: 3, maxDocs: 600 },
    fetcher
  ).catch(() => []);

  const mine = allDevices
    .filter((row) => String(row?.data?.uid || '').trim() === String(actor.uid).trim() && row?.data?.active !== false)
    .sort((a, b) => {
      if (a.id === tokenHash) return -1;
      if (b.id === tokenHash) return 1;
      const ta = String(a.data?.lastSeenAt || a.data?.updatedAt || a.data?.registeredAt || '');
      const tb = String(b.data?.lastSeenAt || b.data?.updatedAt || b.data?.registeredAt || '');
      return tb.localeCompare(ta);
    });

  let evictedCount = 0;
  if (mine.length > PUSH_DEVICE_MAX_PER_UID) {
    const overflow = mine.slice(PUSH_DEVICE_MAX_PER_UID);
    await runFirestoreTransaction(env, saToken, async (tx) => {
      for (const row of overflow) {
        tx.delete(OPS_COLLECTIONS.PUSH_DEVICES, row.id);
      }
    }, { fetcher }).catch(() => {});
    evictedCount = overflow.length;
  }

  return jsonResponse({
    ok: true,
    tokenHash,
    uid: actor.uid,
    email: actor.email,
    staffId: normalizeCanonicalStaffId(actor.staffId || ''),
    platform,
    maxDevicesPerUid: PUSH_DEVICE_MAX_PER_UID,
    activeDeviceCount: Math.min(mine.length || 1, PUSH_DEVICE_MAX_PER_UID),
    evictedCount,
    reassignedFromPreviousOwner: txOut.reassignedFromPreviousOwner,
    webPushConfigured: isFcmWebPushConfigured(env)
  }, 200, corsHeaders);
}

async function handleUnregisterDevice(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  const rawToken = validatePushToken(body?.token || body?.fcmToken || '');
  const rawHash = cleanOpsDocId(body?.tokenHash || '', 48);
  const tokenHash = rawToken ? await computePushDeviceDocId(rawToken) : rawHash;
  if (!tokenHash) {
    return jsonResponse({ ok: true, unregistered: false, reason: 'NO_TOKEN_PROVIDED' }, 200, corsHeaders);
  }

  const existingSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.PUSH_DEVICES, tokenHash, fetcher).catch(() => null);
  if (!existingSnap?.data) {
    return jsonResponse({ ok: true, unregistered: false, tokenHash, reason: 'NOT_FOUND' }, 200, corsHeaders);
  }

  const d = existingSnap.data;
  const isOwner = Boolean(
    (actor.uid && String(d.uid || '').trim() === String(actor.uid).trim())
    || (actor.email && String(d.email || '').trim().toLowerCase() === String(actor.email).trim().toLowerCase())
    || actor.isSuperAdmin
    || actor.isAdmin
  );
  if (!isOwner) {
    return jsonResponse({ ok: false, error: 'FORBIDDEN_DEVICE_UNREGISTER' }, 403, corsHeaders);
  }

  const dataEnv = config?.activeDataEnv === 'live' ? 'live' : 'pilot';
  await runFirestoreTransaction(env, saToken, async (tx) => {
    tx.delete(OPS_COLLECTIONS.PUSH_DEVICES, tokenHash);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'unregister_push_device',
      entityType: 'push_device',
      entityId: tokenHash,
      dataEnv,
      detail: { tokenHash }
    });
  }, { fetcher });

  return jsonResponse({ ok: true, unregistered: true, tokenHash }, 200, corsHeaders);
}

async function handleRevokeUidDevices(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;

  const targetUids = Array.isArray(body?.uids)
    ? body.uids
    : (body?.uid || body?.targetUid ? [body.uid || body.targetUid] : []);
  const targetEmails = Array.isArray(body?.emails)
    ? body.emails
    : (body?.email || body?.targetEmail ? [body.email || body.targetEmail] : []);
  const targetStaffId = normalizeCanonicalStaffId(body?.staffId || body?.targetStaffId || '');

  const isSelfOnly = Boolean(
    targetUids.length <= 1
    && targetEmails.length <= 1
    && !targetStaffId
    && (!targetUids.length || String(targetUids[0]).trim() === String(actor.uid || '').trim())
    && (!targetEmails.length || String(targetEmails[0]).trim().toLowerCase() === String(actor.email || '').trim().toLowerCase())
  );

  if (!isSelfOnly && !actor.isSuperAdmin && !actor.isAdmin && !actor.isManager) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN_REVOKE_DEVICES', message: 'Chỉ Quản trị viên hoặc chính chủ mới được thu hồi thiết bị.' },
      403,
      corsHeaders
    );
  }

  const effectiveUids = targetUids.length || targetEmails.length || targetStaffId ? targetUids : [actor.uid];
  const revoked = await revokeUidPushDevices(
    env,
    saToken,
    {
      uids: effectiveUids,
      emails: targetEmails,
      staffId: targetStaffId,
      reason: sanitizeOpsText(body?.reason || 'manual_revoke', 120),
      actorEmail: actor.email
    },
    fetcher
  );

  return jsonResponse({
    ok: true,
    dataEnv: config?.activeDataEnv === 'live' ? 'live' : 'pilot',
    ...revoked
  }, 200, corsHeaders);
}

async function handleDeviceStatus(env, saToken, actor, fetcher, corsHeaders) {
  const allDevices = await listCollectionBounded(
    env,
    saToken,
    OPS_COLLECTIONS.PUSH_DEVICES,
    { pageSize: 200, maxPages: 3, maxDocs: 600 },
    fetcher
  ).catch(() => []);
  const mine = allDevices.filter(
    (row) => String(row?.data?.uid || '').trim() === String(actor.uid || '').trim() && row?.data?.active !== false
  );
  return jsonResponse({
    ok: true,
    uid: actor.uid,
    webPushConfigured: isFcmWebPushConfigured(env),
    maxDevicesPerUid: PUSH_DEVICE_MAX_PER_UID,
    activeDeviceCount: mine.length,
    devices: mine.map((row) => ({
      tokenHash: row.id,
      platform: String(row.data?.platform || 'web'),
      deviceName: String(row.data?.deviceName || ''),
      registeredAt: String(row.data?.registeredAt || ''),
      lastSeenAt: String(row.data?.lastSeenAt || '')
    }))
  }, 200, corsHeaders);
}

async function handleTestPushSimulation(env, saToken, actor, config, body, fetcher, corsHeaders, nowIso) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;

  const activeEnv = config?.activeDataEnv === 'live' ? 'live' : 'pilot';
  if (activeEnv !== 'pilot' || body?.dataEnv === 'live') {
    return jsonResponse(
      {
        ok: false,
        error: 'LIVE_PUSH_SIMULATION_FORBIDDEN',
        message: 'Chỉ cho phép mô phỏng thông báo đẩy trên môi trường Pilot (TUYỆT ĐỐI không bắn push giả trên Live).'
      },
      403,
      corsHeaders
    );
  }

  const orderCode = cleanOpsDocId(body?.orderCode || 'TIMESBK000999', 48).toUpperCase();
  const ptNo = cleanOpsDocId(body?.ptNo || `PT_SIM_${Date.now()}`, 48).toUpperCase();
  const amountReceived = Math.max(1000, Math.round(Number(body?.amountReceived ?? body?.amount ?? 5000000) || 5000000));
  const remainingReceivable = Math.max(0, Math.round(Number(body?.remainingReceivable ?? 3000000) || 0));
  const targetUid = String((actor.isSuperAdmin && body?.targetUid) ? body.targetUid : actor.uid).trim();
  const targetEmail = String((actor.isSuperAdmin && body?.targetEmail) ? body.targetEmail : actor.email).trim().toLowerCase();
  const targetStaffId = normalizeCanonicalStaffId((actor.isSuperAdmin && body?.targetStaffId) ? body.targetStaffId : (actor.staffId || ''));

  const notifDoc = buildTingeePushNotificationDoc({
    dataEnv: 'pilot',
    ptNo,
    orderCode,
    ownerUid: targetUid,
    ownerEmail: targetEmail,
    ownerStaffId: targetStaffId,
    branchCode: actor.branchCode || '',
    amountReceived,
    remainingReceivable,
    source: 'pilot_push_simulation',
    actorEmail: actor.email,
    actorName: actor.name || actor.email,
    nowIso
  });

  await runFirestoreTransaction(env, saToken, async (tx) => {
    tx.set(OPS_COLLECTIONS.NOTIFICATIONS, notifDoc.notificationId, notifDoc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'test_push_simulation',
      entityType: 'push_delivery',
      entityId: notifDoc.notificationId,
      dataEnv: 'pilot',
      detail: {
        orderCode,
        ptNo,
        amountReceived,
        remainingReceivable,
        targetUid
      }
    });
  }, { fetcher });

  const pushResult = await sendTingeePaymentWebPush(
    env,
    saToken,
    {
      dataEnv: 'pilot',
      ptNo,
      orderCode,
      ownerUid: targetUid,
      ownerEmail: targetEmail,
      ownerStaffId: targetStaffId,
      amountReceived,
      remainingReceivable,
      source: 'pilot_push_simulation'
    },
    { fetcher, nowIso }
  );

  return jsonResponse({
    ok: true,
    simulated: true,
    dataEnv: 'pilot',
    notificationId: notifDoc.notificationId,
    notification: notifDoc,
    pushResult
  }, 200, corsHeaders);
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;
  const nowIso = new Date(Number(context.nowMs || Date.now())).toISOString();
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
  const auth = action === 'unregister_device'
    ? await resolveAnyAuthedForUnregister(request, env, fetcher)
    : await resolveOpsActor(request, env, fetcher);

  if (!auth.ok) {
    const errHeaders = auth.clearCookieHeader
      ? { ...corsHeaders, 'Set-Cookie': auth.clearCookieHeader }
      : corsHeaders;
    return jsonResponse({ ok: false, error: auth.error, message: auth.message || auth.error }, auth.status, errHeaders);
  }

  try {
    const config = await loadOpsSystemConfig(env, auth.saToken, fetcher);
    if (action === 'register_device') {
      return await handleRegisterDevice(env, auth.saToken, auth.actor, config, body, request, fetcher, corsHeaders, nowIso);
    }
    if (action === 'unregister_device') {
      return await handleUnregisterDevice(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'revoke_uid_devices') {
      return await handleRevokeUidDevices(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'device_status') {
      return await handleDeviceStatus(env, auth.saToken, auth.actor, fetcher, corsHeaders);
    }
    if (action === 'test_push_simulation') {
      return await handleTestPushSimulation(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders, nowIso);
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
