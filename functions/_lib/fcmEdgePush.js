/**
 * Times Travel CTV v6.11.12 — Zero-Token Cloudflare Edge FCM HTTP v1 Web Push Engine
 * (Thẻ 29 Đợt 2 — Hạng mục #1 [T29-M01] Thông báo đẩy Web Push tiền vào qua QR Tingee)
 *
 * Design invariants:
 * - Pure WebCrypto RS256 OAuth via getCachedGoogleSaAccessToken (scope: firebase.messaging)
 * - Keyed by ops_push_devices/{tokenHash} (SHA-256 hex) so shared devices auto-overwrite ownership
 * - Strict Idempotency in ops_push_deliveries/{PUSH_TINGEE__<ptNo>__<ownerUid>} (2x callback = 0 duplicate push)
 * - Fail-Closed when FCM_WEB_PUSH_VAPID_KEY is missing or FCM errors/timeouts (4000ms/device) -> NEVER breaks PT commit or Tingee HTTP 200
 * - Auto-cleans UNREGISTERED / INVALID_ARGUMENT tokens from ops_push_devices
 * - Zero customer PII (0 guest name, 0 phone) and Zero MB bank balance in push & bell payloads
 */
import { getCachedGoogleSaAccessToken, sha256HexEdge } from './edgeAuth.js';
import {
  OPS_COLLECTIONS,
  PUSH_NOTIFICATION_GROUP_PAYMENT,
  buildPushTingeeNotificationId,
  buildTingeePushCopy,
  cleanOpsDocId,
  normalizeCanonicalStaffId,
  sanitizeOpsText
} from './opsSchema.js';
import {
  fsDocName,
  fsGetDoc,
  getProjectId,
  listCollectionBounded,
  runFirestoreTransaction
} from './opsFirestore.js';

export const FCM_MESSAGING_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
export const FCM_SEND_TIMEOUT_MS = 4000;
export const TINGEE_PAYMENT_NOTIFICATION_TYPE = 'tingee_payment_received';

export function isFcmWebPushConfigured(env = {}) {
  const rawKey = typeof env?.FCM_WEB_PUSH_VAPID_KEY === 'string'
    ? env.FCM_WEB_PUSH_VAPID_KEY.trim()
    : '';
  return Boolean(
    rawKey
    && /^[A-Za-z0-9_=-]{8,256}$/.test(rawKey)
    && !/PRIVATE|BEGIN|SECRET/i.test(rawKey)
  );
}

export async function computePushDeviceDocId(token) {
  const clean = String(token || '').trim();
  if (!clean) return '';
  const hex = await sha256HexEdge(clean);
  return cleanOpsDocId(hex.slice(0, 40), 48);
}

export async function isOwnerAccountLocked(env, saToken, { dataEnv = 'pilot', uid = '', email = '' } = {}, fetcher = fetch) {
  const normEnv = dataEnv === 'live' ? 'live' : 'pilot';
  const cleanUid = String(uid || '').trim();
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanUid && !cleanEmail) return false;
  try {
    const regSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.ACCOUNT_LOCKS, `${normEnv}_registry`, fetcher);
    const reg = regSnap?.data || null;
    if (!reg || typeof reg !== 'object') return false;
    if (cleanUid && reg.byUid && reg.byUid[cleanUid]?.locked === true) return true;
    if (cleanEmail && reg.byEmail && reg.byEmail[cleanEmail]?.locked === true) return true;
  } catch (_) {
    // Non-fatal fallback; do not crash push delivery on transient lock registry miss
  }
  return false;
}

export async function revokeUidPushDevices(
  env,
  saToken,
  { uids = [], emails = [], staffId = '', reason = 'revoked', actorEmail = '' } = {},
  fetcher = fetch
) {
  const uidSet = new Set(
    (Array.isArray(uids) ? uids : [uids])
      .map((x) => String(x || '').trim())
      .filter(Boolean)
  );
  const emailSet = new Set(
    (Array.isArray(emails) ? emails : [emails])
      .map((x) => String(x || '').trim().toLowerCase())
      .filter(Boolean)
  );
  const cleanStaffId = normalizeCanonicalStaffId(staffId || '');
  if (!uidSet.size && !emailSet.size && !cleanStaffId) {
    return { ok: true, deletedCount: 0, deletedDocIds: [], reason };
  }

  const allDocs = await listCollectionBounded(
    env,
    saToken,
    OPS_COLLECTIONS.PUSH_DEVICES,
    { pageSize: 200, maxPages: 3, maxDocs: 600 },
    fetcher
  ).catch(() => []);

  const toDelete = [];
  for (const row of allDocs) {
    const d = row?.data || {};
    const docUid = String(d.uid || '').trim();
    const docEmail = String(d.email || '').trim().toLowerCase();
    const docStaffId = normalizeCanonicalStaffId(d.staffId || '');
    const matched = (docUid && uidSet.has(docUid))
      || (docEmail && emailSet.has(docEmail))
      || (cleanStaffId && docStaffId === cleanStaffId);
    if (matched && row.id) {
      toDelete.push(row.id);
    }
  }

  if (!toDelete.length) {
    return { ok: true, deletedCount: 0, deletedDocIds: [], reason, actorEmail };
  }

  const deletedDocIds = [];
  const chunkSize = 100;
  for (let i = 0; i < toDelete.length; i += chunkSize) {
    const chunk = toDelete.slice(i, i + chunkSize);
    await runFirestoreTransaction(env, saToken, async (tx) => {
      for (const docId of chunk) {
        tx.delete(OPS_COLLECTIONS.PUSH_DEVICES, docId);
      }
    }, { fetcher });
    deletedDocIds.push(...chunk);
  }

  return {
    ok: true,
    deletedCount: deletedDocIds.length,
    deletedDocIds,
    reason,
    actorEmail
  };
}

export function buildTingeePushNotificationDoc({
  dataEnv = 'pilot',
  ptNo = '',
  orderCode = '',
  ownerUid = '',
  ownerEmail = '',
  ownerStaffId = '',
  branchCode = '',
  amountReceived = 0,
  remainingReceivable = 0,
  paidFull,
  source = 'tingee_webhook',
  txCode = '',
  actorEmail = '',
  actorName = '',
  nowIso = new Date().toISOString()
} = {}) {
  const copy = buildTingeePushCopy({
    orderCode,
    amountReceived,
    remainingReceivable,
    paidFull
  });
  const cleanUid = String(ownerUid || '').trim();
  const cleanEmail = String(ownerEmail || '').trim().toLowerCase();
  const cleanStaffId = normalizeCanonicalStaffId(ownerStaffId || '');
  const ownerKey = cleanUid || cleanStaffId || cleanEmail || 'OWNER_UNKNOWN';
  const notificationId = buildPushTingeeNotificationId(ptNo, ownerKey);
  const cleanOrder = copy.orderCode;
  const cleanPt = cleanOpsDocId(String(ptNo || '').trim().toUpperCase(), 48);
  const deepLinkHash = `/#ops/order/${encodeURIComponent(cleanOrder)}`;

  return {
    notificationId,
    dataEnv: dataEnv === 'live' ? 'live' : 'pilot',
    eventId: cleanPt || cleanOrder,
    type: TINGEE_PAYMENT_NOTIFICATION_TYPE,
    kind: TINGEE_PAYMENT_NOTIFICATION_TYPE,
    group: PUSH_NOTIFICATION_GROUP_PAYMENT,
    groupLabel: 'Thanh toán',
    audience: 'internal',
    internalOnly: true,
    orderCode: cleanOrder,
    ptNo: cleanPt,
    txCode: sanitizeOpsText(txCode || '', 80),
    source: sanitizeOpsText(source || 'tingee_webhook', 48),
    amountReceivedVnd: copy.amountReceivedVnd,
    remainingReceivableVnd: copy.remainingReceivableVnd,
    paidFull: copy.paidFull,
    title: copy.title,
    message: copy.body,
    targetUid: cleanUid,
    targetEmail: cleanEmail,
    targetStaffId: cleanStaffId,
    targetRole: '',
    branchCode: sanitizeOpsText(branchCode || '', 16),
    actorEmail: String(actorEmail || (source === 'ptc_allocation' ? '' : 'system:tingee_webhook')).trim().toLowerCase(),
    actorName: sanitizeOpsText(actorName || (source === 'ptc_allocation' ? 'Kế toán tổng hợp' : 'QR Tingee'), 80),
    isRead: false,
    readBy: [],
    linkUrl: deepLinkHash,
    klvLinkUrl: `/KLV?order=${encodeURIComponent(cleanOrder)}`,
    createdAt: nowIso
  };
}

function isInvalidFcmTokenError(httpStatus, errJson = null, errText = '') {
  const errObj = errJson?.error || {};
  const statusStr = String(errObj.status || '').toUpperCase();
  if (statusStr === 'UNREGISTERED' || statusStr === 'INVALID_ARGUMENT' || statusStr === 'NOT_FOUND') {
    return true;
  }
  const details = Array.isArray(errObj.details) ? errObj.details : [];
  for (const det of details) {
    const code = String(det?.errorCode || det?.reason || '').toUpperCase();
    if (code === 'UNREGISTERED' || code === 'INVALID_ARGUMENT' || code === 'SENDER_ID_MISMATCH') {
      return true;
    }
  }
  const rawCombined = `${String(errObj.message || '')} ${String(errText || '')}`.toUpperCase();
  if (rawCombined.includes('UNREGISTERED') || rawCombined.includes('NOT A VALID FCM REGISTRATION TOKEN')) {
    return true;
  }
  return httpStatus === 404;
}

async function sendSingleFcmMessage({
  projectId,
  fcmAccessToken,
  deviceToken,
  fcmData,
  deepLinkUrl,
  timeoutMs = FCM_SEND_TIMEOUT_MS,
  fetcher = fetch
}) {
  const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`;
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  let timer = null;
  if (ctrl) {
    timer = setTimeout(() => {
      try { ctrl.abort(); } catch (_) {}
    }, timeoutMs);
  }
  try {
    const res = await fetcher(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${fcmAccessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        message: {
          token: deviceToken,
          data: fcmData,
          webpush: {
            headers: {
              Urgency: 'high',
              TTL: '300'
            },
            fcm_options: {
              link: deepLinkUrl
            }
          }
        }
      }),
      ...(ctrl ? { signal: ctrl.signal } : {})
    });
    if (res.ok) {
      const okJson = await res.json().catch(() => ({}));
      return { ok: true, status: res.status, messageName: String(okJson?.name || ''), invalidToken: false };
    }
    const errText = await res.text().catch(() => '');
    let errJson = null;
    try { errJson = JSON.parse(errText); } catch (_) {}
    const invalidToken = isInvalidFcmTokenError(res.status, errJson, errText);
    return {
      ok: false,
      status: res.status,
      invalidToken,
      error: String(errJson?.error?.status || `FCM_HTTP_${res.status}`),
      message: String(errJson?.error?.message || errText).slice(0, 200)
    };
  } catch (err) {
    const isAbort = err?.name === 'AbortError' || String(err?.message || '').toLowerCase().includes('abort');
    return {
      ok: false,
      status: 0,
      invalidToken: false,
      timeout: isAbort,
      error: isAbort ? 'FCM_SEND_TIMEOUT' : 'FCM_SEND_NETWORK_ERROR',
      message: String(err?.message || 'FCM_SEND_ERROR').slice(0, 200)
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Send FCM HTTP v1 Web Push for a committed Tingee / PTC payment receipt.
 * Guaranteed Fail-Closed: catches all errors internally and NEVER throws.
 */
export async function sendTingeePaymentWebPush(
  env,
  saToken,
  {
    dataEnv = 'pilot',
    ptNo = '',
    orderCode = '',
    ownerUid = '',
    ownerEmail = '',
    ownerStaffId = '',
    amountReceived = 0,
    remainingReceivable = 0,
    paidFull,
    source = 'tingee_webhook'
  } = {},
  {
    fetcher = fetch,
    nowIso = new Date().toISOString(),
    timeoutMs = FCM_SEND_TIMEOUT_MS,
    forceAllowUnconfigured = false
  } = {}
) {
  const normEnv = dataEnv === 'live' ? 'live' : 'pilot';
  const cleanUid = String(ownerUid || '').trim();
  const cleanEmail = String(ownerEmail || '').trim().toLowerCase();
  const cleanStaffId = normalizeCanonicalStaffId(ownerStaffId || '');
  const ownerKey = cleanUid || cleanStaffId || cleanEmail || 'OWNER_UNKNOWN';
  const copy = buildTingeePushCopy({
    orderCode,
    amountReceived,
    remainingReceivable,
    paidFull
  });
  const deliveryId = buildPushTingeeNotificationId(ptNo, ownerKey);

  try {
    // 1. Fail-Closed when VAPID key is not configured (0 external FCM fetches, 0 error crash)
    if (!forceAllowUnconfigured && !isFcmWebPushConfigured(env)) {
      console.warn('[fcmEdgePush] PUSH_NOT_CONFIGURED', { deliveryId, orderCode: copy.orderCode, dataEnv: normEnv });
      return {
        ok: false,
        skipped: true,
        reason: 'PUSH_NOT_CONFIGURED',
        deliveryId,
        sentCount: 0,
        failedCount: 0,
        cleanedInvalidCount: 0,
        copy
      };
    }

    if (!cleanUid && !cleanEmail && !cleanStaffId) {
      return {
        ok: true,
        skipped: true,
        reason: 'MISSING_OWNER_IDENTITY',
        deliveryId,
        sentCount: 0,
        failedCount: 0,
        cleanedInvalidCount: 0,
        copy
      };
    }

    // 2. Atomic Idempotency Claim in ops_push_deliveries/{PUSH_TINGEE__<ptNo>__<ownerUid>}
    const claim = await runFirestoreTransaction(env, saToken, async (tx) => {
      const delName = fsDocName(env, OPS_COLLECTIONS.PUSH_DELIVERIES, deliveryId);
      const snapMap = await tx.batchGet([delName]);
      const existing = snapMap.get(delName);
      if (existing?.exists && existing.data) {
        return { alreadyExists: true, record: existing.data };
      }
      tx.set(OPS_COLLECTIONS.PUSH_DELIVERIES, deliveryId, {
        deliveryId,
        dataEnv: normEnv,
        ptNo: cleanOpsDocId(String(ptNo || '').trim().toUpperCase(), 48),
        orderCode: copy.orderCode,
        ownerUid: cleanUid,
        ownerEmail: cleanEmail,
        ownerStaffId: cleanStaffId,
        source: sanitizeOpsText(source || 'tingee_webhook', 48),
        title: copy.title,
        status: 'in_progress',
        sentCount: 0,
        failedCount: 0,
        cleanedInvalidCount: 0,
        createdAt: nowIso,
        updatedAt: nowIso
      });
      return { alreadyExists: false, record: null };
    }, { fetcher });

    if (claim.alreadyExists) {
      return {
        ok: true,
        idempotent: true,
        skipped: true,
        reason: 'ALREADY_DELIVERED',
        deliveryId,
        sentCount: 0,
        failedCount: 0,
        cleanedInvalidCount: 0,
        copy
      };
    }

    // 3. Respect account login lock (locked staff must NEVER receive push)
    const locked = await isOwnerAccountLocked(env, saToken, { dataEnv: normEnv, uid: cleanUid, email: cleanEmail }, fetcher);
    if (locked) {
      await runFirestoreTransaction(env, saToken, async (tx) => {
        tx.set(OPS_COLLECTIONS.PUSH_DELIVERIES, deliveryId, {
          status: 'skipped_locked',
          updatedAt: nowIso
        }, { updateMask: ['status', 'updatedAt'] });
      }, { fetcher }).catch(() => {});
      return {
        ok: true,
        skipped: true,
        reason: 'ACCOUNT_LOCKED',
        deliveryId,
        sentCount: 0,
        failedCount: 0,
        cleanedInvalidCount: 0,
        copy
      };
    }

    // 4. Load active push devices owned strictly by this Sales owner
    const allDeviceDocs = await listCollectionBounded(
      env,
      saToken,
      OPS_COLLECTIONS.PUSH_DEVICES,
      { pageSize: 200, maxPages: 3, maxDocs: 600 },
      fetcher
    );
    const ownerDevices = [];
    for (const row of allDeviceDocs) {
      const d = row?.data || {};
      if (!d.token || d.active === false || d.revoked === true) continue;
      const devUid = String(d.uid || '').trim();
      const devEmail = String(d.email || '').trim().toLowerCase();
      const devStaffId = normalizeCanonicalStaffId(d.staffId || '');

      let isOwnerMatch = false;
      if (cleanUid) {
        // Strict UID match when ownerUid is known (shared device overwrite guarantees 0 cross-sales leak!)
        isOwnerMatch = devUid === cleanUid;
      } else if (cleanEmail) {
        isOwnerMatch = devEmail === cleanEmail;
      } else if (cleanStaffId) {
        isOwnerMatch = devStaffId === cleanStaffId;
      }
      if (!isOwnerMatch) continue;
      ownerDevices.push({ docId: row.id, ...d });
    }

    if (!ownerDevices.length) {
      await runFirestoreTransaction(env, saToken, async (tx) => {
        tx.set(OPS_COLLECTIONS.PUSH_DELIVERIES, deliveryId, {
          status: 'no_devices',
          deviceCount: 0,
          updatedAt: nowIso
        }, { updateMask: ['status', 'deviceCount', 'updatedAt'] });
      }, { fetcher }).catch(() => {});
      return {
        ok: true,
        skipped: true,
        reason: 'NO_REGISTERED_DEVICES',
        deliveryId,
        deviceCount: 0,
        sentCount: 0,
        failedCount: 0,
        cleanedInvalidCount: 0,
        copy
      };
    }

    // 5. Acquire FCM OAuth token via Cloudflare Edge WebCrypto (0-Token)
    const fcmAccessToken = await getCachedGoogleSaAccessToken(env, FCM_MESSAGING_SCOPE, fetcher);
    const projectId = getProjectId(env);
    const noticeId = await sha256HexEdge(deliveryId);
    const deepLinkUrl = `/#ops/order/${encodeURIComponent(copy.orderCode)}`;
    const fcmData = {
      ttPush: '1',
      ttView: 'ops_order',
      noticeId,
      deliveryId,
      orderCode: copy.orderCode,
      ptNo: cleanOpsDocId(String(ptNo || '').trim().toUpperCase(), 48),
      title: copy.title,
      body: copy.body,
      amountReceivedVnd: String(copy.amountReceivedVnd),
      remainingReceivableVnd: String(copy.remainingReceivableVnd),
      paidFull: copy.paidFull ? '1' : '0',
      group: PUSH_NOTIFICATION_GROUP_PAYMENT,
      url: deepLinkUrl
    };

    // 6. Fan-out FCM HTTP v1 to all active owner devices with 4000ms per-device timeout
    const results = await Promise.all(
      ownerDevices.map(async (dev) => {
        const res = await sendSingleFcmMessage({
          projectId,
          fcmAccessToken,
          deviceToken: dev.token,
          fcmData,
          deepLinkUrl,
          timeoutMs,
          fetcher
        });
        return { dev, res };
      })
    );

    let sentCount = 0;
    let failedCount = 0;
    const invalidDocIds = [];
    const errors = [];
    for (const { dev, res } of results) {
      if (res.ok) {
        sentCount += 1;
      } else {
        failedCount += 1;
        errors.push({ docId: dev.docId, error: res.error, status: res.status });
        if (res.invalidToken && dev.docId) {
          invalidDocIds.push(dev.docId);
        }
      }
    }

    // 7. Auto-clean UNREGISTERED / INVALID_ARGUMENT tokens
    if (invalidDocIds.length > 0) {
      await runFirestoreTransaction(env, saToken, async (tx) => {
        for (const docId of invalidDocIds) {
          tx.delete(OPS_COLLECTIONS.PUSH_DEVICES, docId);
        }
      }, { fetcher }).catch(() => {});
    }

    // 8. Finalize delivery ledger
    const finalStatus = sentCount > 0 ? 'sent' : 'failed';
    await runFirestoreTransaction(env, saToken, async (tx) => {
      tx.set(OPS_COLLECTIONS.PUSH_DELIVERIES, deliveryId, {
        status: finalStatus,
        deviceCount: ownerDevices.length,
        sentCount,
        failedCount,
        cleanedInvalidCount: invalidDocIds.length,
        updatedAt: nowIso
      }, { updateMask: ['status', 'deviceCount', 'sentCount', 'failedCount', 'cleanedInvalidCount', 'updatedAt'] });
    }, { fetcher }).catch(() => {});

    if (failedCount > 0 && sentCount === 0) {
      console.warn('[fcmEdgePush] PUSH_SEND_ERROR', { deliveryId, orderCode: copy.orderCode, failedCount, cleanedInvalidCount: invalidDocIds.length });
    }

    return {
      ok: sentCount > 0 || invalidDocIds.length > 0,
      deliveryId,
      deviceCount: ownerDevices.length,
      sentCount,
      failedCount,
      cleanedInvalidCount: invalidDocIds.length,
      cleanedDocIds: invalidDocIds,
      errors,
      copy
    };
  } catch (err) {
    console.warn('[fcmEdgePush] PUSH_SEND_ERROR', { deliveryId, orderCode: copy.orderCode, error: err?.message || 'UNKNOWN' });
    return {
      ok: false,
      error: 'PUSH_SEND_ERROR',
      message: String(err?.message || 'PUSH_SEND_ERROR').slice(0, 200),
      deliveryId,
      sentCount: 0,
      failedCount: 0,
      cleanedInvalidCount: 0,
      copy
    };
  }
}
