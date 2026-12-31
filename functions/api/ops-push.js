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
  SANDBOX_CROSS_ENV_DEVICE_SYMBOL,
  buildCtvRequestPushCopy,
  buildTingeePushNotificationDoc,
  computePushDeviceDocId,
  dispatchReceiptNotificationAfterCommit,
  isFcmWebPushConfigured,
  resolveSalesOwnerIdentity,
  revokeUidPushDevices,
  sendSelfTestWebPush,
  sendTingeePaymentWebPush
} from '../_lib/fcmEdgePush.js';
import { dispatchCtvRequest3ChannelNotification } from '../_lib/opsCtvNotificationBridge.js';
import { classifyTingeeCreditEvent } from './tingee-webhook.js';

const ALLOWED_PLATFORMS = new Set(['ios', 'android', 'web', 'desktop', 'preview']);
const SANDBOX_TEST_CASES = Object.freeze([
  'ctv_created',
  'customer_confirmed',
  'customer_replied',
  'receipt_qr_verified',
  'receipt_bank_reconciled',
  'replaced_qr_late_payment'
]);
const SANDBOX_ORDER_CODE = 'TESTPILOT3826';
const SANDBOX_SENSITIVE_LEAK_RE = /(?:\b0\d{8,10}\b|\+84\d{8,10}\b|\bNET\b|giá\s*net|lợi\s*nhuận|số\s*dư|balance|9991995119999)/i;
const SANDBOX_CLEANUP_COLLECTIONS = Object.freeze([
  { key: 'orders', collection: OPS_COLLECTIONS.ORDERS },
  { key: 'vouchers', collection: OPS_COLLECTIONS.VOUCHERS_CASH },
  { key: 'salesPointsLedger', collection: OPS_COLLECTIONS.SALES_POINTS_LEDGER },
  { key: 'notifications', collection: OPS_COLLECTIONS.NOTIFICATIONS },
  { key: 'pushDeliveries', collection: OPS_COLLECTIONS.PUSH_DELIVERIES },
  { key: 'pilotCtvRequests', collection: OPS_COLLECTIONS.PILOT_CTV_REQUESTS }
]);

function isAllowedInternalSandboxEmail(rawEmail) {
  const clean = String(rawEmail || '').trim().toLowerCase();
  if (!clean || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/.test(clean)) return false;
  if (/@timestravel\.vn$/i.test(clean)) return true;
  if (clean === 'book.timestravel@gmail.com') return true;
  if (/^[a-z0-9._+-]+\.timestravel@gmail\.com$/i.test(clean)) return true;
  if (clean === 'quycryparis@gmail.com') return true;
  return false;
}

function assertPilotSandboxAdmin(actor, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  const staffRoleLower = String(actor?.staffRole || actor?.role || '').trim().toLowerCase();
  const isAllowed = Boolean(
    actor?.isSuperAdmin === true
    || staffRoleLower === 'admin'
    || staffRoleLower === 'super_admin'
    || staffRoleLower === 'founder'
  );
  if (!isAllowed) {
    return jsonResponse(
      {
        ok: false,
        error: 'PILOT_SANDBOX_FORBIDDEN',
        message: 'Chỉ Founder / SuperAdmin / Admin mới được sử dụng Phòng thử nghiệm TEST cô lập (Pilot Sandbox).'
      },
      403,
      corsHeaders
    );
  }
  return null;
}

function isPilotSandboxDoc(docId, data = {}) {
  if (!data || typeof data !== 'object') return false;
  // HARD LIVE GUARD: NEVER match or touch any non-pilot document (especially live!).
  if (String(data.dataEnv || '').trim().toLowerCase() !== 'pilot') return false;
  if (data.isSandboxTest === true) return true;
  const idUpper = String(docId || '').trim().toUpperCase();
  if (
    idUpper.startsWith('TESTPILOT')
    || idUpper.startsWith('PT_TEST_')
    || idUpper.startsWith('PTC_TEST_')
    || idUpper.startsWith('PUSH_SANDBOX_')
    || idUpper.startsWith('REQ_TEST_')
    || idUpper.startsWith('QR_PAID__TESTPILOT')
    || idUpper.startsWith('PUSH_TINGEE__PT_TEST_')
    || idUpper.includes('PUSH_SANDBOX_')
    || idUpper.includes('REQ_TEST_')
    || idUpper.includes('TESTPILOT')
  ) {
    return true;
  }
  const orderCodeUpper = String(data.orderCode || '').trim().toUpperCase();
  const ptNoUpper = String(data.ptNo || data.voucherNo || '').trim().toUpperCase();
  const reqIdUpper = String(data.requestId || '').trim().toUpperCase();
  const eventIdUpper = String(data.eventId || '').trim().toUpperCase();
  return Boolean(
    orderCodeUpper.startsWith('TESTPILOT')
    || ptNoUpper.startsWith('PT_TEST_')
    || ptNoUpper.startsWith('PTC_TEST_')
    || reqIdUpper.startsWith('REQ_TEST_')
    || eventIdUpper.startsWith('PUSH_SANDBOX_')
  );
}

function buildSandboxPrivacyCheck(pushCopy = {}) {
  const combined = `${String(pushCopy?.title || '')}\n${String(pushCopy?.body || '')}`;
  return {
    ok: !SANDBOX_SENSITIVE_LEAK_RE.test(combined),
    zeroPhone: !/(?:\b0\d{8,10}\b|\+84\d{8,10}\b)/.test(combined),
    zeroNetPrice: !/(?:\bNET\b|giá\s*net)/i.test(combined),
    zeroProfit: !/lợi\s*nhuận/i.test(combined),
    zeroBankBalance: !/(?:số\s*dư|balance|9991995119999)/i.test(combined)
  };
}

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

async function scanSandboxDocCounts(env, saToken, fetcher) {
  const counts = {
    total: 0,
    orders: 0,
    vouchers: 0,
    salesPointsLedger: 0,
    notifications: 0,
    pushDeliveries: 0,
    pilotCtvRequests: 0
  };
  await Promise.all(
    SANDBOX_CLEANUP_COLLECTIONS.map(async ({ key, collection }) => {
      const rows = await listCollectionBounded(
        env,
        saToken,
        collection,
        { pageSize: 200, maxPages: 3, maxDocs: 600 },
        fetcher
      ).catch(() => []);
      let matched = 0;
      for (const row of rows) {
        if (isPilotSandboxDoc(row?.id, row?.data)) matched += 1;
      }
      counts[key] = matched;
      counts.total += matched;
    })
  );
  return counts;
}

async function handlePilotSandboxStatus(env, saToken, actor, config, fetcher, corsHeaders) {
  const guard = assertPilotSandboxAdmin(actor, corsHeaders);
  if (guard) return guard;

  const [deviceRows, staffRows, adminRows, sandboxDocCounts] = await Promise.all([
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.PUSH_DEVICES, { pageSize: 200, maxPages: 3, maxDocs: 600 }, fetcher).catch(() => []),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, { pageSize: 200, maxPages: 2, maxDocs: 400 }, fetcher).catch(() => []),
    listCollectionBounded(env, saToken, 'portal_admins', { pageSize: 200, maxPages: 2, maxDocs: 400 }, fetcher).catch(() => []),
    scanSandboxDocCounts(env, saToken, fetcher)
  ]);

  const byKey = new Map();
  const upsertPerson = (entry = {}) => {
    const email = String(entry.email || '').trim().toLowerCase();
    const uid = String(entry.uid || '').trim();
    const staffId = normalizeCanonicalStaffId(entry.staffId || '');
    const key = email || (uid ? `uid:${uid}` : (staffId ? `staff:${staffId}` : ''));
    if (!key) return null;
    const cur = byKey.get(key) || {
      uid: '',
      email: '',
      staffId: '',
      name: '',
      staffRole: '',
      deviceCount: 0,
      platforms: [],
      deviceEnvs: [],
      isCurrentActor: false
    };
    if (uid && !cur.uid) cur.uid = uid;
    if (email && !cur.email) cur.email = email;
    if (staffId && !cur.staffId) cur.staffId = staffId;
    const cleanName = sanitizeOpsText(entry.name || '', 80);
    if (cleanName && (!cur.name || cur.name === cur.email)) cur.name = cleanName;
    const cleanRole = sanitizeOpsText(entry.staffRole || '', 40);
    if (cleanRole && !cur.staffRole) cur.staffRole = cleanRole;
    if (entry.isCurrentActor === true) cur.isCurrentActor = true;
    byKey.set(key, cur);
    return cur;
  };

  // Always include current actor (Founder / Admin)
  upsertPerson({
    uid: actor.uid,
    email: actor.email,
    staffId: actor.staffId || '',
    name: actor.name || actor.email || 'Founder',
    staffRole: actor.staffRole || (actor.isSuperAdmin ? 'super_admin' : 'admin'),
    isCurrentActor: true
  });

  for (const row of adminRows) {
    const d = row?.data || {};
    if (d.active === false) continue;
    const email = String(d.email || row.id || '').trim().toLowerCase();
    if (!isAllowedInternalSandboxEmail(email)) continue;
    upsertPerson({
      uid: d.uid || '',
      email,
      staffId: d.staffId || '',
      name: d.name || d.fullName || email,
      staffRole: d.staffRole || d.role || 'admin'
    });
  }

  for (const row of staffRows) {
    const d = row?.data || {};
    if (d.status === 'inactive' || d.active === false || d.isDeleted === true) continue;
    const email = String(d.email || (Array.isArray(d.linkedEmails) ? d.linkedEmails[0] : '') || '').trim().toLowerCase();
    if (email && !isAllowedInternalSandboxEmail(email)) continue;
    const uid = String(d.uid || (Array.isArray(d.linkedUids) ? d.linkedUids[0] : '') || '').trim();
    upsertPerson({
      uid,
      email,
      staffId: d.staffId || row.id || '',
      name: d.fullName || d.name || email || row.id,
      staffRole: d.staffRole || d.role || 'sales'
    });
  }

  for (const row of deviceRows) {
    const d = row?.data || {};
    if (!d.token || d.active === false || d.revoked === true) continue;
    const email = String(d.email || '').trim().toLowerCase();
    if (email && !isAllowedInternalSandboxEmail(email)) continue;
    const person = upsertPerson({
      uid: d.uid || '',
      email,
      staffId: d.staffId || '',
      name: d.email || d.uid || '',
      staffRole: d.staffRole || ''
    });
    if (!person) continue;
    person.deviceCount += 1;
    const plat = normalizePlatform(d.platform || 'web');
    if (!person.platforms.includes(plat)) person.platforms.push(plat);
    const devEnv = d.dataEnv === 'live' ? 'live' : (d.dataEnv === 'pilot' ? 'pilot' : 'any');
    if (!person.deviceEnvs.includes(devEnv)) person.deviceEnvs.push(devEnv);
  }

  const staffDevices = Array.from(byKey.values())
    .filter((p) => !p.email || isAllowedInternalSandboxEmail(p.email))
    .map((p) => ({
      uid: p.uid,
      email: p.email,
      staffId: p.staffId,
      name: p.name || p.email || p.staffId || p.uid,
      staffRole: p.staffRole || '',
      deviceCount: p.deviceCount,
      platforms: p.platforms,
      deviceEnvs: p.deviceEnvs,
      isCurrentActor: p.isCurrentActor
    }))
    .sort((a, b) => {
      if ((b.deviceCount > 0 ? 1 : 0) !== (a.deviceCount > 0 ? 1 : 0)) {
        return (b.deviceCount > 0 ? 1 : 0) - (a.deviceCount > 0 ? 1 : 0);
      }
      if (b.deviceCount !== a.deviceCount) return b.deviceCount - a.deviceCount;
      if (a.isCurrentActor !== b.isCurrentActor) return a.isCurrentActor ? -1 : 1;
      return String(a.name || a.email).localeCompare(String(b.name || b.email), 'vi');
    });

  return jsonResponse({
    ok: true,
    webPushConfigured: isFcmWebPushConfigured(env),
    activeDataEnv: config?.activeDataEnv === 'live' ? 'live' : 'pilot',
    sandboxDataEnv: 'pilot',
    supportedTestCases: SANDBOX_TEST_CASES,
    staffDevices,
    sandboxDocCounts
  }, 200, corsHeaders);
}

async function resolveSandboxTargetIdentity(env, saToken, actor, body, fetcher) {
  let targetUid = String(body?.targetUid || '').trim();
  let targetEmail = String(body?.targetEmail || '').trim().toLowerCase();
  let targetStaffId = normalizeCanonicalStaffId(body?.targetStaffId || '');
  let targetName = sanitizeOpsText(body?.targetName || '', 80);

  if (!targetUid && !targetEmail && !targetStaffId) {
    targetUid = String(actor.uid || '').trim();
    targetEmail = String(actor.email || '').trim().toLowerCase();
    targetStaffId = normalizeCanonicalStaffId(actor.staffId || '');
    targetName = sanitizeOpsText(actor.name || actor.email || 'Founder', 80);
  }

  // Resolve missing UID/staffId via ops_staff_profiles or ops_push_devices
  if (!targetUid && (targetEmail || targetStaffId)) {
    const resolved = await resolveSalesOwnerIdentity(
      env,
      saToken,
      { ownerEmail: targetEmail, ownerStaffId: targetStaffId, ownerName: targetName },
      fetcher
    ).catch(() => null);
    if (resolved) {
      if (resolved.ownerUid) targetUid = resolved.ownerUid;
      if (resolved.ownerEmail && !targetEmail) targetEmail = resolved.ownerEmail;
      if (resolved.ownerStaffId && !targetStaffId) targetStaffId = resolved.ownerStaffId;
      if (resolved.ownerName && !targetName) targetName = resolved.ownerName;
    }
  }
  if (!targetUid && targetEmail) {
    const devices = await listCollectionBounded(
      env,
      saToken,
      OPS_COLLECTIONS.PUSH_DEVICES,
      { pageSize: 200, maxPages: 2, maxDocs: 400 },
      fetcher
    ).catch(() => []);
    for (const row of devices) {
      const d = row?.data || {};
      if (d.active === false || d.revoked === true) continue;
      if (String(d.email || '').trim().toLowerCase() === targetEmail && d.uid) {
        targetUid = String(d.uid).trim();
        if (!targetStaffId && d.staffId) targetStaffId = normalizeCanonicalStaffId(d.staffId);
        break;
      }
    }
  }

  if (!targetUid && targetEmail && targetEmail === String(actor.email || '').trim().toLowerCase()) {
    targetUid = String(actor.uid || '').trim();
  }
  if (!targetName) {
    targetName = targetEmail || targetStaffId || targetUid || 'Sales';
  }

  return {
    uid: targetUid,
    email: targetEmail,
    staffId: targetStaffId,
    name: targetName
  };
}

async function handlePilotSandboxRunCase(env, saToken, actor, config, body, fetcher, corsHeaders, nowIso, nowMs) {
  const guard = assertPilotSandboxAdmin(actor, corsHeaders);
  if (guard) return guard;

  const testCase = String(body?.testCase || '').trim().toLowerCase();
  if (!SANDBOX_TEST_CASES.includes(testCase)) {
    return jsonResponse(
      {
        ok: false,
        error: 'INVALID_SANDBOX_TEST_CASE',
        message: `Ca kiểm thử không hợp lệ: ${testCase || '(trống)'}.`,
        supportedTestCases: SANDBOX_TEST_CASES
      },
      400,
      corsHeaders
    );
  }

  // Hard external email block: NEVER send or target external customer/supplier emails!
  const rawInputEmail = String(body?.targetEmail || '').trim().toLowerCase();
  if (rawInputEmail && !isAllowedInternalSandboxEmail(rawInputEmail)) {
    return jsonResponse(
      {
        ok: false,
        error: 'SANDBOX_EXTERNAL_EMAIL_FORBIDDEN',
        message: 'Phòng thử nghiệm Pilot Sandbox CHỈ cho phép email nội bộ Times Travel (tuyệt đối chặn email khách thật / NCC thật).'
      },
      403,
      corsHeaders
    );
  }

  const target = await resolveSandboxTargetIdentity(env, saToken, actor, body, fetcher);
  const sendTestEmail = body?.sendTestEmail !== false;
  if (target.email && !isAllowedInternalSandboxEmail(target.email)) {
    return jsonResponse(
      {
        ok: false,
        error: 'SANDBOX_EXTERNAL_EMAIL_FORBIDDEN',
        message: 'Phòng thử nghiệm Pilot Sandbox CHỈ cho phép email nội bộ Times Travel (tuyệt đối chặn email khách thật / NCC thật).'
      },
      403,
      corsHeaders
    );
  }

  const unnamedFallback = body?.unnamedFallback === true;
  const amountVnd = Math.max(10000, Math.round(Number(body?.amount) || 5000000));
  const tsSuffix = `${nowMs}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const sandboxEnv = Object.assign({}, env, { [SANDBOX_CROSS_ENV_DEVICE_SYMBOL]: true });
  const emailConfig = sendTestEmail && target.email
    ? {
        ...(config || {}),
        activeDataEnv: 'pilot',
        pilotEmailAllowlist: [target.email],
        gmailSendMode: 'live'
      }
    : {
        ...(config || {}),
        activeDataEnv: 'pilot',
        pilotEmailAllowlist: [],
        gmailSendMode: 'preview_only'
      };

  // --- Cases 1, 2, 3: CTV / Customer 3-Channel Events (isolated in dataEnv: 'pilot') ---
  if (testCase === 'ctv_created' || testCase === 'customer_confirmed' || testCase === 'customer_replied') {
    const isCreated = testCase === 'ctv_created';
    const isConfirmed = testCase === 'customer_confirmed';
    const eventKind = isCreated ? 'created' : (isConfirmed ? 'confirmed' : 'replied');
    const shortCode = isCreated ? 'TESTYC01' : (isConfirmed ? 'TESTYC02' : 'TESTYC03');
    const requestId = cleanOpsDocId(`REQ_TEST_${eventKind.toUpperCase()}_${tsSuffix}`, 100);
    const eventId = cleanOpsDocId(`PUSH_SANDBOX_${eventKind.toUpperCase()}_${tsSuffix}`, 64);
    const defaultActorName = isConfirmed ? 'Nguyễn Minh Anh' : 'Minh Anh';
    const resolvedActorName = unnamedFallback ? '' : defaultActorName;
    const sourceType = isCreated ? 'ctv' : 'guest';
    const hotelName = 'KOI Đà Nẵng';
    const dateRange = '02–04/01';
    const roomCount = 2;
    const linkedOrderCode = testCase === 'customer_replied' ? SANDBOX_ORDER_CODE : '';

    const pushCopy = buildCtvRequestPushCopy(eventKind, {
      actorName: resolvedActorName,
      ctvName: isCreated || testCase === 'customer_replied' ? resolvedActorName : '',
      customerName: isConfirmed ? resolvedActorName : '',
      guestName: isConfirmed ? resolvedActorName : '',
      sourceType,
      hotelName,
      dateRange: testCase === 'customer_replied' ? '' : dateRange,
      roomCount: isCreated ? roomCount : '',
      orderCode: linkedOrderCode,
      requestCode: shortCode
    });

    const summaryText = isCreated
      ? `[TEST PILOT] Yêu cầu mới ${roomCount} phòng ${hotelName} (${dateRange}) — 0 giao dịch thật`
      : (isConfirmed
        ? `[TEST PILOT] Khách xác nhận chốt đơn ${hotelName} (${dateRange}) — 0 giao dịch thật`
        : `[TEST PILOT] Phản hồi mới trên đơn ${SANDBOX_ORDER_CODE} · ${hotelName} — 0 giao dịch thật`);

    const dispatchRes = await dispatchCtvRequest3ChannelNotification(
      sandboxEnv,
      saToken,
      {
        dataEnv: 'pilot',
        config: emailConfig,
        eventKind,
        eventId,
        requestId,
        shortCode,
        actorName: resolvedActorName,
        ctvName: isCreated || testCase === 'customer_replied' ? resolvedActorName : '',
        customerName: isConfirmed ? resolvedActorName : '',
        guestName: isConfirmed ? resolvedActorName : '',
        sourceType,
        hotelName,
        serviceTitle: hotelName,
        dateRange: testCase === 'customer_replied' ? '' : dateRange,
        roomCount: isCreated ? roomCount : '',
        orderCode: linkedOrderCode,
        linkedOrderCode,
        summaryText,
        recipient: {
          uid: target.uid,
          email: target.email,
          staffId: target.staffId,
          name: target.name
        },
        nowIso
      },
      { fetcher }
    );

    const deliveryLog = dispatchRes?.deliveryLog || {};
    return jsonResponse({
      ok: true,
      testCase,
      dataEnv: 'pilot',
      isSandboxTest: true,
      target,
      requestId,
      shortCode,
      ...(linkedOrderCode ? { orderCode: linkedOrderCode } : {}),
      pushCopy,
      emailResult: deliveryLog.email || { status: 'skipped', sent: false },
      bellResult: deliveryLog.bell || { status: 'skipped', written: false },
      webPushResult: deliveryLog.webPush || { status: 'skipped', sentCount: 0 },
      stampResult: deliveryLog.stamp || { status: 'skipped', rev: 0 },
      privacyCheck: buildSandboxPrivacyCheck(pushCopy)
    }, 200, corsHeaders);
  }

  // --- Case 4: Verified QR Receipt in Pilot (+1 idempotent QR point + Push 'Đã thu tiền QR') ---
  if (testCase === 'receipt_qr_verified') {
    const ptNo = cleanOpsDocId(`PT_TEST_QR_${tsSuffix}`, 48).toUpperCase();
    const qrDedupKey = `QR_PAID__${SANDBOX_ORDER_CODE}`;

    const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
      const ordDocName = fsDocName(env, OPS_COLLECTIONS.ORDERS, SANDBOX_ORDER_CODE);
      const qrDocName = fsDocName(env, OPS_COLLECTIONS.SALES_POINTS_LEDGER, qrDedupKey);
      const snaps = await tx.batchGet([ordDocName, qrDocName]);
      const existingOrder = snaps.get(ordDocName)?.data || null;
      if (existingOrder && String(existingOrder.dataEnv || '').toLowerCase() === 'live') {
        throw Object.assign(new Error('SANDBOX_LIVE_COLLISION_BLOCKED'), { status: 409, code: 'SANDBOX_LIVE_COLLISION_BLOCKED' });
      }
      const existingQrSnap = snaps.get(qrDocName);
      const existingQr = existingQrSnap?.exists ? existingQrSnap.data : null;
      if (existingQr && String(existingQr.dataEnv || '').toLowerCase() === 'live') {
        throw Object.assign(new Error('SANDBOX_LIVE_COLLISION_BLOCKED'), { status: 409, code: 'SANDBOX_LIVE_COLLISION_BLOCKED' });
      }

      tx.set(OPS_COLLECTIONS.ORDERS, SANDBOX_ORDER_CODE, {
        orderCode: SANDBOX_ORDER_CODE,
        rootOrderCode: SANDBOX_ORDER_CODE,
        dataEnv: 'pilot',
        isSandboxTest: true,
        isTestData: true,
        status: 'confirmed',
        hotelName: 'KOI Đà Nẵng',
        salesUid: target.uid,
        salesEmail: target.email,
        salesStaffId: target.staffId,
        salesName: target.name,
        totalReceivable: amountVnd,
        actualReceived: amountVnd,
        remainingReceivable: 0,
        dynamicQrReceivedTotal: amountVnd,
        createdAt: existingOrder?.createdAt || nowIso,
        updatedAt: nowIso
      });

      tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, ptNo, {
        voucherNo: ptNo,
        voucherType: 'PT',
        dataEnv: 'pilot',
        isSandboxTest: true,
        isTestData: true,
        orderCode: SANDBOX_ORDER_CODE,
        rootOrderCode: SANDBOX_ORDER_CODE,
        amount: amountVnd,
        signedAmount: amountVnd,
        paymentChannel: 'qr_tingee',
        paymentChannelLabel: 'QR Tingee',
        isVerifiedDynamicQr: true,
        sourceTag: 'PILOT_SANDBOX_QR_VERIFIED',
        salesUid: target.uid,
        salesEmail: target.email,
        salesStaffId: target.staffId,
        salesName: target.name,
        status: 'active',
        exportablePdf: false,
        appliedToOrderCash: true,
        createdBy: actor.email,
        createdAt: nowIso,
        updatedAt: nowIso
      });

      let qrPointDelta = 0;
      let qrPointIdempotent = true;
      if (!existingQrSnap?.exists) {
        tx.set(OPS_COLLECTIONS.SALES_POINTS_LEDGER, qrDedupKey, {
          entryId: qrDedupKey,
          dedupKey: qrDedupKey,
          dataEnv: 'pilot',
          isSandboxTest: true,
          isTestData: true,
          type: 'CREDIT',
          eventType: 'QR_PAID',
          orderCode: SANDBOX_ORDER_CODE,
          rootOrderCode: SANDBOX_ORDER_CODE,
          voucherNo: ptNo,
          staffId: target.staffId || 'NV_TEST',
          salesEmail: target.email,
          salesName: target.name,
          pointsDelta: 1,
          paidViaQr: true,
          allReceiptsViaDynamicQr: true,
          deductedFromCommission: false,
          note: `[TEST PILOT] +1 điểm QR cô lập cho ${SANDBOX_ORDER_CODE} (tối đa 1 điểm/đơn gốc)`,
          createdAt: nowIso
        });
        qrPointDelta = 1;
        qrPointIdempotent = false;
      }

      return { qrPointDelta, qrPointIdempotent };
    }, { fetcher });

    const receiptRes = await dispatchReceiptNotificationAfterCommit(
      sandboxEnv,
      saToken,
      {
        dataEnv: 'pilot',
        isSandboxTest: true,
        ptNo,
        orderCode: SANDBOX_ORDER_CODE,
        ownerUid: target.uid,
        ownerEmail: target.email,
        ownerStaffId: target.staffId,
        ownerName: target.name,
        amountReceived: amountVnd,
        remainingReceivable: 0,
        paidFull: true,
        receiptSource: 'qr',
        source: 'pilot_sandbox_qr',
        writeBellDoc: true,
        allowCrossEnvDevices: true,
        actorEmail: actor.email,
        actorName: 'Pilot Sandbox QR'
      },
      { fetcher, nowIso, allowCrossEnvDevices: true }
    );

    const pushCopy = receiptRes?.webPush?.copy || {
      title: 'Đã thu tiền QR',
      body: `${SANDBOX_ORDER_CODE} · ${amountVnd.toLocaleString('vi-VN')}đ`
    };
    return jsonResponse({
      ok: true,
      testCase,
      dataEnv: 'pilot',
      isSandboxTest: true,
      target,
      orderCode: SANDBOX_ORDER_CODE,
      voucherNo: ptNo,
      voucherType: 'PT',
      receiptSource: 'qr',
      amountVnd,
      qrPointDelta: txOut.qrPointDelta,
      qrPointTotalForRootOrder: 1,
      qrPointIdempotent: txOut.qrPointIdempotent,
      qrDedupKey,
      pushCopy,
      emailResult: { status: 'not_applicable', sent: false },
      bellResult: receiptRes?.bell || { skipped: true },
      webPushResult: receiptRes?.webPush || { skipped: true, sentCount: 0 },
      stampResult: receiptRes?.stamp || { skipped: true },
      privacyCheck: buildSandboxPrivacyCheck(pushCopy)
    }, 200, corsHeaders);
  }

  // --- Case 5: Reconciled Bank Transfer Receipt in Pilot (0 QR point + Push 'Đã thu tiền chuyển khoản') ---
  if (testCase === 'receipt_bank_reconciled') {
    const ptNo = cleanOpsDocId(`PT_TEST_CK_${tsSuffix}`, 48).toUpperCase();

    await runFirestoreTransaction(env, saToken, async (tx) => {
      const ordDocName = fsDocName(env, OPS_COLLECTIONS.ORDERS, SANDBOX_ORDER_CODE);
      const snaps = await tx.batchGet([ordDocName]);
      const existingOrder = snaps.get(ordDocName)?.data || null;
      if (existingOrder && String(existingOrder.dataEnv || '').toLowerCase() === 'live') {
        throw Object.assign(new Error('SANDBOX_LIVE_COLLISION_BLOCKED'), { status: 409, code: 'SANDBOX_LIVE_COLLISION_BLOCKED' });
      }

      tx.set(OPS_COLLECTIONS.ORDERS, SANDBOX_ORDER_CODE, {
        orderCode: SANDBOX_ORDER_CODE,
        rootOrderCode: SANDBOX_ORDER_CODE,
        dataEnv: 'pilot',
        isSandboxTest: true,
        isTestData: true,
        status: 'confirmed',
        hotelName: 'KOI Đà Nẵng',
        salesUid: target.uid,
        salesEmail: target.email,
        salesStaffId: target.staffId,
        salesName: target.name,
        totalReceivable: amountVnd,
        actualReceived: amountVnd,
        remainingReceivable: 0,
        hasManualNonQrReceipt: true,
        createdAt: existingOrder?.createdAt || nowIso,
        updatedAt: nowIso
      });

      tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, ptNo, {
        voucherNo: ptNo,
        voucherType: 'PT',
        dataEnv: 'pilot',
        isSandboxTest: true,
        isTestData: true,
        orderCode: SANDBOX_ORDER_CODE,
        rootOrderCode: SANDBOX_ORDER_CODE,
        amount: amountVnd,
        signedAmount: amountVnd,
        paymentChannel: 'bank_transfer_normal',
        paymentChannelLabel: 'Chuyển khoản thường',
        isVerifiedDynamicQr: false,
        sourceTag: 'PILOT_SANDBOX_BANK_RECONCILED',
        salesUid: target.uid,
        salesEmail: target.email,
        salesStaffId: target.staffId,
        salesName: target.name,
        status: 'active',
        exportablePdf: false,
        appliedToOrderCash: true,
        createdBy: actor.email,
        createdAt: nowIso,
        updatedAt: nowIso
      });
    }, { fetcher });

    const receiptRes = await dispatchReceiptNotificationAfterCommit(
      sandboxEnv,
      saToken,
      {
        dataEnv: 'pilot',
        isSandboxTest: true,
        ptNo,
        orderCode: SANDBOX_ORDER_CODE,
        ownerUid: target.uid,
        ownerEmail: target.email,
        ownerStaffId: target.staffId,
        ownerName: target.name,
        amountReceived: amountVnd,
        remainingReceivable: 0,
        paidFull: true,
        receiptSource: 'bank_transfer',
        source: 'pilot_sandbox_bank_reconciled',
        writeBellDoc: true,
        allowCrossEnvDevices: true,
        actorEmail: actor.email,
        actorName: 'Pilot Sandbox CK'
      },
      { fetcher, nowIso, allowCrossEnvDevices: true }
    );

    const pushCopy = receiptRes?.webPush?.copy || {
      title: 'Đã thu tiền chuyển khoản',
      body: `${SANDBOX_ORDER_CODE} · ${amountVnd.toLocaleString('vi-VN')}đ · Đã đối soát`
    };
    return jsonResponse({
      ok: true,
      testCase,
      dataEnv: 'pilot',
      isSandboxTest: true,
      target,
      orderCode: SANDBOX_ORDER_CODE,
      voucherNo: ptNo,
      voucherType: 'PT',
      receiptSource: 'bank_transfer',
      amountVnd,
      qrPointDelta: 0,
      pushCopy,
      emailResult: { status: 'not_applicable', sent: false },
      bellResult: receiptRes?.bell || { skipped: true },
      webPushResult: receiptRes?.webPush || { skipped: true, sentCount: 0 },
      stampResult: receiptRes?.stamp || { skipped: true },
      privacyCheck: buildSandboxPrivacyCheck(pushCopy)
    }, 200, corsHeaders);
  }

  // --- Case 6: Replaced QR Late Payment -> PTC (0 auto-PT, 0 Push, 0 QR points, preserves legacyBillId) ---
  const ptcNo = cleanOpsDocId(`PTC_TEST_REPLACED_${tsSuffix}`, 48).toUpperCase();
  const legacyBillId = cleanOpsDocId(`BILL_OLD_${SANDBOX_ORDER_CODE}_${tsSuffix}`, 64).toUpperCase();
  const routing = classifyTingeeCreditEvent({
    isCompanyAccount: true,
    fundAccountGroup: 'COMPANY_BANK',
    order: {
      orderCode: SANDBOX_ORDER_CODE,
      rootOrderCode: SANDBOX_ORDER_CODE,
      dataEnv: 'pilot',
      status: 'confirmed',
      totalReceivable: amountVnd,
      actualReceived: 0,
      remainingReceivable: amountVnd,
      isLocked: false,
      isDeleted: false
    },
    orderCode: SANDBOX_ORDER_CODE,
    intent: {
      recordType: 'TINGEE_QR_INTENT',
      billId: legacyBillId,
      status: 'REPLACED',
      amount: amountVnd,
      expiresAt: new Date(nowMs + 3600 * 1000).toISOString()
    },
    amount: amountVnd,
    isDynamicQrMatch: true,
    dataEnv: 'pilot',
    nowMs
  });

  await runFirestoreTransaction(env, saToken, async (tx) => {
    tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, ptcNo, {
      voucherNo: ptcNo,
      voucherType: 'PTC',
      dataEnv: 'pilot',
      isSandboxTest: true,
      isTestData: true,
      orderCode: SANDBOX_ORDER_CODE,
      suggestedOrderCodes: [SANDBOX_ORDER_CODE],
      legacyBillId,
      tingeeBillId: legacyBillId,
      qrRef: legacyBillId,
      amount: amountVnd,
      allocatedAmount: 0,
      remainingAmount: amountVnd,
      signedAmount: amountVnd,
      routingReasonCode: routing.reasonCode,
      pendingReason: routing.pendingReason,
      sourceTag: 'PILOT_SANDBOX_REPLACED_QR_TO_PTC',
      salesUid: target.uid,
      salesEmail: target.email,
      salesStaffId: target.staffId,
      salesName: target.name,
      status: 'pending',
      exportablePdf: false,
      appliedToOrderCash: false,
      reason: `[TEST PILOT] Thanh toán muộn qua mã QR cũ đã bị thay thế (${legacyBillId}) — đẩy về PTC chờ Kế toán đối soát`,
      createdBy: actor.email,
      createdAt: nowIso,
      updatedAt: nowIso
    });
  }, { fetcher });

  const replacedCopy = {
    title: 'Không bắn Push (Đẩy về PTC chờ đối soát)',
    body: `${ptcNo} · ${legacyBillId} · ${amountVnd.toLocaleString('vi-VN')}đ`
  };
  return jsonResponse({
    ok: true,
    testCase,
    dataEnv: 'pilot',
    isSandboxTest: true,
    target,
    orderCode: SANDBOX_ORDER_CODE,
    voucherNo: ptcNo,
    voucherType: 'PTC',
    legacyBillId,
    amountVnd,
    route: routing.route,
    reasonCode: routing.reasonCode,
    pendingReason: routing.pendingReason,
    autoIssuePt: routing.autoIssuePt,
    pushSentCount: 0,
    qrPointDelta: 0,
    pushCopy: replacedCopy,
    emailResult: { status: 'not_applicable', sent: false },
    bellResult: { skipped: true, reason: 'PTC_PENDING_MANUAL_RECONCILE', written: false },
    webPushResult: { skipped: true, reason: 'PTC_PENDING_MANUAL_RECONCILE', sentCount: 0 },
    privacyCheck: buildSandboxPrivacyCheck(replacedCopy)
  }, 200, corsHeaders);
}

async function handlePilotSandboxCleanup(env, saToken, actor, fetcher, corsHeaders) {
  const guard = assertPilotSandboxAdmin(actor, corsHeaders);
  if (guard) return guard;

  const deletedByCollection = {
    orders: 0,
    vouchers: 0,
    salesPointsLedger: 0,
    notifications: 0,
    pushDeliveries: 0,
    pilotCtvRequests: 0
  };
  let totalDeleted = 0;

  for (const { key, collection } of SANDBOX_CLEANUP_COLLECTIONS) {
    const rows = await listCollectionBounded(
      env,
      saToken,
      collection,
      { pageSize: 200, maxPages: 3, maxDocs: 600 },
      fetcher
    ).catch(() => []);

    const docIdsToDelete = [];
    for (const row of rows) {
      if (row?.id && isPilotSandboxDoc(row.id, row.data)) {
        docIdsToDelete.push(row.id);
      }
    }

    const chunkSize = 100;
    for (let i = 0; i < docIdsToDelete.length; i += chunkSize) {
      const chunk = docIdsToDelete.slice(i, i + chunkSize);
      await runFirestoreTransaction(env, saToken, async (tx) => {
        for (const docId of chunk) {
          tx.delete(collection, docId);
        }
      }, { fetcher });
    }

    deletedByCollection[key] = docIdsToDelete.length;
    totalDeleted += docIdsToDelete.length;
  }

  return jsonResponse({
    ok: true,
    dataEnv: 'pilot',
    totalDeleted,
    deletedByCollection
  }, 200, corsHeaders);
}

async function handleSelfTestPush(env, saToken, actor, config, body, fetcher, corsHeaders, nowMs) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  const dataEnv = config?.activeDataEnv === 'live' ? 'live' : 'pilot';
  const deviceToken = validatePushToken(body?.token || body?.fcmToken || '');
  const result = await sendSelfTestWebPush(
    env,
    saToken,
    {
      uid: actor.uid,
      email: actor.email,
      deviceToken,
      dataEnv
    },
    { fetcher, nowMs }
  );
  return jsonResponse({ dataEnv, ...result }, result.ok ? 200 : 200, corsHeaders);
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;
  const nowMs = Number(context.nowMs || Date.now());
  const nowIso = new Date(nowMs).toISOString();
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
    if (action === 'self_test_push') {
      return await handleSelfTestPush(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders, nowMs);
    }
    if (action === 'test_push_simulation') {
      return await handleTestPushSimulation(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders, nowIso);
    }
    if (action === 'pilot_sandbox_status') {
      return await handlePilotSandboxStatus(env, auth.saToken, auth.actor, config, fetcher, corsHeaders);
    }
    if (action === 'pilot_sandbox_run_case') {
      return await handlePilotSandboxRunCase(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders, nowIso, nowMs);
    }
    if (action === 'pilot_sandbox_cleanup') {
      return await handlePilotSandboxCleanup(env, auth.saToken, auth.actor, fetcher, corsHeaders);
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
