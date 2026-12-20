/**
 * Times Travel CTV v6.8 — Atomic Loyalty Ledger, Notifications, Sales Rewards & CTVAdmin Roleplay API
 * (functions/api/loyalty-ledger.js)
 *
 * Actions:
 *   - ctv_header_summary / header_summary
 *   - ctv_detail
 *   - admin_overview
 *   - approve_ctv_account / reassign_ctv_sales / update_ctv_account
 *   - reconcile_and_credit (ACID beginTransaction -> batchGet -> commit, 3x retry on 409 ABORTED)
 *   - reverse_order_loyalty / reverse_order (usablePoints >= 0 + pointDebt + instant tier downgrade + auto-offset)
 *   - save_loyalty_config / save_config
 *   - approve_sales_reward (SuperAdmin only; blocks 400 if configured !== true || amountVnd <= 0)
 *   - mark_notifications_read (O(1) High-Water Mark notificationsReadBeforeIso)
 *   - provision_roleplay_ctvadmin / mint_roleplay_token / roleplay_ctv_admin (SuperAdmin only, 0 Set-Cookie)
 */
import {
  verifyFirebaseIdTokenEdge,
  assertNotLoginLockedEdge,
  getCachedGoogleSaAccessToken,
  mintFirebaseCustomToken,
  signHmacToken,
  verifyHmacToken,
  parseFirestoreDoc,
  toFirestoreValue,
  isAllowedOrigin,
  jsonResponse
} from '../_lib/edgeAuth.js';

export const SUPER_ADMIN_EMAIL = 'book.timestravel@gmail.com';
export const DEFAULT_FOUNDER_STAFF_CODE = 'BOOKTIM';
export const FOUNDER_STAFF_CODE_ALIASES = Object.freeze(['BOOKTIM', 'BOOKTIME', 'FOUNDER']);
export const ROLEPLAY_CTV_UID = 'ctv_roleplay_admin';
export const ROLEPLAY_CTV_EMAIL = 'ctvadmin@timestravel.vn';

export function isFounderStaffCode(code) {
  return FOUNDER_STAFF_CODE_ALIASES.includes(String(code || '').trim().toUpperCase());
}

export function normalizeFounderStaffCode(code) {
  const norm = String(code || '').trim().toUpperCase();
  if (FOUNDER_STAFF_CODE_ALIASES.includes(norm)) return DEFAULT_FOUNDER_STAFF_CODE;
  return norm;
}

export const DEFAULT_LOYALTY_CONFIG = Object.freeze({
  pointsPerRoomNight: 1,
  pointValueVnd: 1000,
  tiers: Object.freeze([
    Object.freeze({ key: 'SILVER', label: 'Hạng Bạc', minPoints: 0 }),
    Object.freeze({ key: 'GOLD', label: 'Hạng Vàng', minPoints: 100 }),
    Object.freeze({ key: 'DIAMOND', label: 'Hạng Kim cương', minPoints: 500 })
  ]),
  salesMilestones: Object.freeze({
    ctv_activated: Object.freeze({ amountVnd: 0, configured: false }),
    first_completed_order: Object.freeze({ amountVnd: 0, configured: false }),
    subsequent_completed_order: Object.freeze({ amountVnd: 0, configured: false })
  })
});

function cleanDocId(raw) {
  return String(raw || '').trim().replace(/[^a-zA-Z0-9_.:-]/g, '').slice(0, 128);
}

function toFsFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (v !== undefined) fields[k] = toFirestoreValue(v);
  }
  return fields;
}

function buildUpdateMaskQuery(keys) {
  return keys.map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&');
}

function sleep(ms) {
  if (!ms || ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function normalizeLoyaltyConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const pointsPerRoomNight = Number(src.pointsPerRoomNight) > 0 ? Number(src.pointsPerRoomNight) : DEFAULT_LOYALTY_CONFIG.pointsPerRoomNight;
  const pointValueVnd = Number(src.pointValueVnd) > 0 ? Number(src.pointValueVnd) : DEFAULT_LOYALTY_CONFIG.pointValueVnd;

  let tiers = DEFAULT_LOYALTY_CONFIG.tiers.map((t) => ({ ...t }));
  if (Array.isArray(src.tiers) && src.tiers.length) {
    const cleaned = src.tiers
      .filter((t) => t && typeof t === 'object' && String(t.key || '').trim())
      .map((t) => ({
        key: String(t.key).trim().toUpperCase(),
        label: String(t.label || t.key).trim(),
        minPoints: Math.max(0, Math.floor(Number(t.minPoints) || 0))
      }))
      .sort((a, b) => a.minPoints - b.minPoints);
    if (cleaned.length) tiers = cleaned;
  }

  const rawMs = src.salesMilestones && typeof src.salesMilestones === 'object' ? src.salesMilestones : {};
  const normMilestone = (key) => {
    const m = rawMs[key] && typeof rawMs[key] === 'object' ? rawMs[key] : {};
    const amountVnd = Math.max(0, Math.floor(Number(m.amountVnd) || 0));
    const configured = Boolean(m.configured === true && amountVnd > 0);
    return { amountVnd, configured };
  };

  return {
    pointsPerRoomNight,
    pointValueVnd,
    tiers,
    salesMilestones: {
      ctv_activated: normMilestone('ctv_activated'),
      first_completed_order: normMilestone('first_completed_order'),
      subsequent_completed_order: normMilestone('subsequent_completed_order')
    }
  };
}

export function computeRoomNights(checkIn, checkOut, roomsCount = 1) {
  const parseIsoDay = (raw) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(raw || '').trim());
    if (!m) return NaN;
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  };
  const fromMs = parseIsoDay(checkIn);
  const toMs = parseIsoDay(checkOut);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs) return 0;
  const nights = Math.round((toMs - fromMs) / 86400000);
  const rooms = Math.max(1, Math.floor(Number(roomsCount) || 1));
  return nights > 0 ? nights * rooms : 0;
}

export function resolveCtvTier(tierPoints, config = DEFAULT_LOYALTY_CONFIG) {
  const cfg = normalizeLoyaltyConfig(config);
  const pts = Math.max(0, Number(tierPoints || 0));
  const sorted = [...cfg.tiers].sort((a, b) => a.minPoints - b.minPoints);
  let active = sorted[0] || { key: 'SILVER', label: 'Hạng Bạc', minPoints: 0 };
  for (const t of sorted) {
    if (pts >= t.minPoints) active = t;
  }
  const nextTier = sorted.find((t) => t.minPoints > active.minPoints) || null;
  return {
    ...active,
    nextTier,
    pointsToNextTier: nextTier ? Math.max(0, nextTier.minPoints - pts) : 0
  };
}

function isRoleplayTestRecord(doc) {
  if (!doc || typeof doc !== 'object') return false;
  if (doc.isTestCtvAdmin === true) return true;
  const uid = String(doc.uid || doc.ctvUid || '').trim();
  const email = String(doc.email || doc.ctvEmail || '').trim().toLowerCase();
  return uid === ROLEPLAY_CTV_UID || email === ROLEPLAY_CTV_EMAIL;
}

function countUnreadNotifications(notifications, readBeforeIso) {
  const list = Array.isArray(notifications) ? notifications : [];
  const hwm = String(readBeforeIso || '').trim();
  let count = 0;
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    if (item.read === true) continue;
    const ts = String(item.createdAt || '').trim();
    if (hwm && ts && ts <= hwm) continue;
    count++;
  }
  return count;
}

function buildRewardsSummary(rewardsDoc, config) {
  const cfg = normalizeLoyaltyConfig(config);
  const usablePoints = Math.max(0, Number(rewardsDoc?.usablePoints || 0));
  const tierPoints = Math.max(0, Number(rewardsDoc?.tierPoints || 0));
  const pointDebt = Math.max(0, Number(rewardsDoc?.pointDebt || 0));
  const tier = resolveCtvTier(tierPoints, cfg);
  const recentNotifications = Array.isArray(rewardsDoc?.recentNotifications) ? rewardsDoc.recentNotifications.slice(0, 15) : [];
  const notificationsReadBeforeIso = String(rewardsDoc?.notificationsReadBeforeIso || '');
  const unreadCount = countUnreadNotifications(recentNotifications, notificationsReadBeforeIso);
  return {
    usablePoints,
    tierPoints,
    pointDebt,
    usableValueVnd: usablePoints * cfg.pointValueVnd,
    pointValueVnd: cfg.pointValueVnd,
    pointsPerRoomNight: cfg.pointsPerRoomNight,
    tierKey: tier.key,
    tierLabel: tier.label,
    nextTier: tier.nextTier,
    pointsToNextTier: tier.pointsToNextTier,
    completedOrdersCount: Math.max(0, Number(rewardsDoc?.completedOrdersCount || 0)),
    totalRoomNights: Math.max(0, Number(rewardsDoc?.totalRoomNights || 0)),
    lifetimeEarnedPoints: Math.max(0, Number(rewardsDoc?.lifetimeEarnedPoints || 0)),
    lifetimeReversedPoints: Math.max(0, Number(rewardsDoc?.lifetimeReversedPoints || 0)),
    unreadCount,
    notificationsReadBeforeIso,
    isTestCtvAdmin: Boolean(rewardsDoc?.isTestCtvAdmin)
  };
}

async function fsGetDoc(fsBase, docPath, saToken, fetcher) {
  const res = await fetcher(`${fsBase}/${docPath}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${saToken}` }
  });
  if (res.status === 404) return null;
  if (!res.ok) throw Object.assign(new Error(`FS_GET_FAILED_${res.status}`), { status: res.status });
  const raw = await res.json().catch(() => null);
  return raw ? { data: parseFirestoreDoc(raw), updateTime: raw.updateTime || null, raw } : null;
}

async function fsListCollection(fsBase, colPath, saToken, fetcher, pageSize = 200) {
  const res = await fetcher(`${fsBase}/${colPath}?pageSize=${pageSize}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${saToken}` }
  });
  if (res.status === 404) return [];
  if (!res.ok) return [];
  const data = await res.json().catch(() => null);
  return (data?.documents || []).map((d) => ({
    id: String(d.name || '').split('/').pop() || '',
    data: parseFirestoreDoc(d) || {},
    updateTime: d.updateTime || null
  }));
}

async function fsPatchDoc(fsBase, docPath, obj, saToken, fetcher, { merge = true, currentExists = undefined } = {}) {
  const qs = [];
  if (merge) {
    for (const k of Object.keys(obj)) {
      if (obj[k] !== undefined) qs.push(`updateMask.fieldPaths=${encodeURIComponent(k)}`);
    }
  }
  if (currentExists === false) qs.push('currentDocument.exists=false');
  if (currentExists === true) qs.push('currentDocument.exists=true');
  const suffix = qs.length ? `?${qs.join('&')}` : '';
  return fetcher(`${fsBase}/${docPath}${suffix}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${saToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ fields: toFsFields(obj) })
  });
}

/**
 * Firestore REST v1 Atomic Transaction runner:
 * beginTransaction (readWrite) -> batchGet(tx) -> commit(tx) with up to 3 retries on 409 ABORTED.
 */
async function runFirestoreTransaction({ projectId, saToken, fetcher, maxRetries = 3, retryDelayMs = null }, txFn) {
  const dbName = `projects/${projectId}/databases/(default)`;
  const docBase = `https://firestore.googleapis.com/v1/${dbName}/documents`;

  const rollbackSafe = async (transaction) => {
    if (!transaction) return;
    try {
      await fetcher(`${docBase}:rollback`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${saToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ transaction })
      });
    } catch {}
  };

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const beginRes = await fetcher(`${docBase}:beginTransaction`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${saToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ options: { readWrite: {} } })
    });
    if (!beginRes.ok) {
      throw Object.assign(new Error(`TX_BEGIN_FAILED_${beginRes.status}`), { status: 503 });
    }
    const beginData = await beginRes.json().catch(() => null);
    const transaction = String(beginData?.transaction || '');
    if (!transaction) {
      throw Object.assign(new Error('TX_MISSING_TOKEN'), { status: 503 });
    }

    const batchGet = async (docPaths) => {
      const fullNames = docPaths.map((p) => `${dbName}/documents/${p}`);
      const bgRes = await fetcher(`${docBase}:batchGet`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${saToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ documents: fullNames, transaction })
      });
      if (!bgRes.ok) {
        throw Object.assign(new Error(`TX_BATCHGET_FAILED_${bgRes.status}`), { status: bgRes.status });
      }
      const rawText = await bgRes.text();
      let items = [];
      try {
        const parsed = JSON.parse(rawText);
        items = Array.isArray(parsed) ? parsed : [parsed];
      } catch {
        items = rawText
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
          .map((l) => {
            try { return JSON.parse(l); } catch { return null; }
          })
          .filter(Boolean);
      }
      const map = new Map();
      const prefix = `${dbName}/documents/`;
      for (const item of items) {
        if (item?.found?.name) {
          const rel = item.found.name.startsWith(prefix) ? item.found.name.slice(prefix.length) : item.found.name;
          map.set(rel, {
            exists: true,
            data: parseFirestoreDoc(item.found) || {},
            updateTime: item.found.updateTime || null
          });
        } else if (item?.missing) {
          const rel = item.missing.startsWith(prefix) ? item.missing.slice(prefix.length) : item.missing;
          map.set(rel, { exists: false, data: null, updateTime: null });
        }
      }
      for (const p of docPaths) {
        if (!map.has(p)) map.set(p, { exists: false, data: null, updateTime: null });
      }
      return map;
    };

    const outcome = await txFn({ transaction, batchGet, dbName });
    if (outcome?.abort) {
      await rollbackSafe(transaction);
      return outcome;
    }

    const commitRes = await fetcher(`${docBase}:commit`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${saToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ transaction, writes: outcome.writes || [] })
    });

    if (commitRes.ok) {
      return { committed: true, attempt, result: outcome.result };
    }

    const errText = await commitRes.text().catch(() => '');
    const isContention = commitRes.status === 409
      || /ABORTED|ALREADY_EXISTS|FAILED_PRECONDITION|CONTENTION/i.test(errText);

    if (isContention && attempt < maxRetries) {
      const waitMs = typeof retryDelayMs === 'number'
        ? retryDelayMs
        : (60 + Math.floor(Math.random() * 120));
      await sleep(waitMs);
      continue;
    }

    throw Object.assign(
      new Error(isContention ? 'TX_CONFLICT_RETRY_EXHAUSTED' : `TX_COMMIT_FAILED_${commitRes.status}`),
      { status: isContention ? 409 : 502, detail: errText }
    );
  }
  throw Object.assign(new Error('TX_CONFLICT_RETRY_EXHAUSTED'), { status: 409 });
}

function makeUpdateWrite(dbName, docPath, dataObj, { updateMask = null, currentDocument = null } = {}) {
  const write = {
    update: {
      name: `${dbName}/documents/${docPath}`,
      fields: toFsFields(dataObj)
    }
  };
  if (Array.isArray(updateMask) && updateMask.length) {
    write.updateMask = { fieldPaths: updateMask };
  }
  if (currentDocument && typeof currentDocument === 'object') {
    write.currentDocument = currentDocument;
  }
  return write;
}

async function resolveActor(verified, fsBase, saToken, fetcher) {
  const uid = String(verified.uid || '').trim();
  const email = String(verified.email || '').trim().toLowerCase();
  const isSuperAdmin = verified.isSuperAdmin === true || email === SUPER_ADMIN_EMAIL;
  if (isSuperAdmin) {
    return {
      uid,
      email,
      isSuperAdmin: true,
      isAdmin: true,
      staffRole: 'super_admin',
      canApproveCtv: true,
      canReconcileOrders: true,
      adminDoc: null
    };
  }
  if (!email) {
    return {
      uid,
      email: '',
      isSuperAdmin: false,
      isAdmin: false,
      staffRole: 'ctv',
      canApproveCtv: false,
      canReconcileOrders: false,
      adminDoc: null
    };
  }
  let adminDoc = null;
  try {
    const snap = await fsGetDoc(fsBase, `portal_admins/${encodeURIComponent(email)}`, saToken, fetcher);
    if (snap?.data && snap.data.active === true) {
      adminDoc = snap.data;
    }
  } catch {}
  const staffRole = adminDoc ? String(adminDoc.staffRole || adminDoc.role || 'admin').trim() : 'ctv';
  const isAdmin = Boolean(adminDoc);
  const canApproveCtv = Boolean(
    adminDoc && (
      staffRole === 'super_admin'
      || adminDoc.permissions?.approve_ctv === true
      || adminDoc.perm_approve_ctv === true
    )
  );
  // Strict per debate_r3_A: only SuperAdmin or explicit adminDoc.canReconcileOrders === true (e.g. Accountant)
  const canReconcileOrders = Boolean(
    adminDoc && (
      staffRole === 'super_admin'
      || adminDoc.canReconcileOrders === true
      || adminDoc.permissions?.canReconcileOrders === true
      || adminDoc.perm_reconcile_orders === true
    )
  );
  return {
    uid,
    email,
    isSuperAdmin: false,
    isAdmin,
    staffRole,
    canApproveCtv,
    canReconcileOrders,
    adminDoc
  };
}

export async function onRequestOptions(context) {
  const { request, env } = context || {};
  const origin = request?.headers?.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  const headers = origin
    ? {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Credentials': 'true',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Roleplay-Tab',
        Vary: 'Origin'
      }
    : {};
  return new Response(null, { status: 204, headers });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400);
  }

  const rawAction = String(body.action || '').trim().toLowerCase();
  if (!rawAction) {
    return jsonResponse({ ok: false, error: 'MISSING_ACTION' }, 400);
  }

  // 0. Public one-time Roleplay Nonce Exchange (Tab 2 CTVAdmin isolation — NO Bearer token, 0 Set-Cookie)
  if (rawAction === 'exchange_roleplay_nonce') {
    const rpNonce = String(body.rpNonce || '').trim();
    const rpSecret = String(env?.SESSION_HMAC_SECRET || env?.FB_SA_PRIVATE_KEY || '');
    if (!rpNonce || !rpSecret) {
      return jsonResponse({ ok: false, error: 'INVALID_ROLEPLAY_NONCE' }, 401);
    }
    const nowSec = Math.floor(Number(context.nowMs || Date.now()) / 1000);
    const verifiedNonce = await verifyHmacToken(rpNonce, rpSecret, nowSec);
    if (
      !verifiedNonce
      || verifiedNonce.typ !== 'roleplay_nonce'
      || verifiedNonce.uid !== ROLEPLAY_CTV_UID
      || verifiedNonce.isTestCtvAdmin !== true
    ) {
      return jsonResponse({ ok: false, error: 'INVALID_ROLEPLAY_NONCE' }, 401);
    }
    if (!env?.FB_SA_CLIENT_EMAIL || !env?.FB_SA_PRIVATE_KEY) {
      return jsonResponse({ ok: false, error: 'EDGE_SA_NOT_CONFIGURED' }, 503);
    }
    const roleplayClaims = {
      role: 'ctv',
      ctvAccess: true,
      ctvApproved: true,
      approvalStatus: 'APPROVED',
      isTestCtvAdmin: true,
      staffCode: DEFAULT_FOUNDER_STAFF_CODE,
      email: ROLEPLAY_CTV_EMAIL
    };
    const customToken = await mintFirebaseCustomToken(env, ROLEPLAY_CTV_UID, roleplayClaims);
    return jsonResponse({
      ok: true,
      uid: ROLEPLAY_CTV_UID,
      email: ROLEPLAY_CTV_EMAIL,
      isTestCtvAdmin: true,
      customToken,
      ...(env?.CTV_VAULT_KEY ? { vaultKey: String(env.CTV_VAULT_KEY) } : {})
    }, 200);
  }

  // 1. Verify RS256 Bearer Firebase ID Token
  const authHdr = request.headers.get('Authorization') || '';
  const idToken = authHdr.startsWith('Bearer ') ? authHdr.slice(7).trim() : '';
  if (!idToken) {
    return jsonResponse({ ok: false, error: 'AUTH_REQUIRED' }, 401);
  }

  const projectId = String(env?.FIREBASE_PROJECT_ID || env?.FB_PROJECT_ID || 'timestravelctv');
  const verified = await verifyFirebaseIdTokenEdge(idToken, projectId, fetcher);
  if (!verified || !verified.uid) {
    return jsonResponse({ ok: false, error: 'AUTH_REQUIRED' }, 401);
  }

  const lockCheck = await assertNotLoginLockedEdge(
    env,
    { email: verified.email, uid: verified.uid, iatSec: verified.iat, bypassCache: true },
    fetcher
  );
  if (lockCheck.locked) {
    return jsonResponse(
      { ok: false, error: 'ACCOUNT_LOGIN_LOCKED', message: lockCheck.reason },
      403,
      { 'Set-Cookie': lockCheck.clearCookieHeader }
    );
  }

  if (!env?.FB_SA_CLIENT_EMAIL || !env?.FB_SA_PRIVATE_KEY) {
    return jsonResponse({ ok: false, error: 'EDGE_SA_NOT_CONFIGURED' }, 503);
  }

  const fsBase = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;
  const nowMs = Number(context.nowMs || Date.now());
  const nowIso = new Date(nowMs).toISOString();

  let saToken;
  try {
    saToken = await getCachedGoogleSaAccessToken(
      env,
      'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/identitytoolkit',
      fetcher
    );
  } catch {
    return jsonResponse({ ok: false, error: 'UPSTREAM_AUTH_FAILED' }, 503);
  }

  const actor = await resolveActor(verified, fsBase, saToken, fetcher);

  const readConfig = async () => {
    try {
      const snap = await fsGetDoc(fsBase, 'portal_loyalty_config/default', saToken, fetcher);
      return normalizeLoyaltyConfig(snap?.data);
    } catch {
      return normalizeLoyaltyConfig(DEFAULT_LOYALTY_CONFIG);
    }
  };

  /* ===== 1. ctv_header_summary / header_summary (O(1) single-doc read) ===== */
  if (rawAction === 'ctv_header_summary' || rawAction === 'header_summary') {
    const targetUid = String(actor.uid || '');
    if (targetUid.startsWith('ctv_code_')) {
      const cfg = normalizeLoyaltyConfig(DEFAULT_LOYALTY_CONFIG);
      const summary = buildRewardsSummary(null, cfg);
      return jsonResponse({ ok: true, uid: targetUid, isQuickCode: true, summary, recentNotifications: [], unreadCount: 0, config: cfg });
    }
    const [rwSnap, config] = await Promise.all([
      fsGetDoc(fsBase, `portal_ctv_rewards/${encodeURIComponent(targetUid)}`, saToken, fetcher).catch(() => null),
      readConfig()
    ]);
    const rewardsDoc = rwSnap?.data || null;
    const summary = buildRewardsSummary(rewardsDoc, config);
    const recentNotifications = Array.isArray(rewardsDoc?.recentNotifications) ? rewardsDoc.recentNotifications.slice(0, 15) : [];
    return jsonResponse({
      ok: true,
      uid: targetUid,
      summary,
      recentNotifications,
      unreadCount: summary.unreadCount,
      config
    });
  }

  /* ===== 2. ctv_detail ===== */
  if (rawAction === 'ctv_detail') {
    const targetUid = actor.isAdmin && body.uid ? cleanDocId(body.uid) : actor.uid;
    const [rwSnap, accSnap, config] = await Promise.all([
      fsGetDoc(fsBase, `portal_ctv_rewards/${encodeURIComponent(targetUid)}`, saToken, fetcher).catch(() => null),
      fsGetDoc(fsBase, `portal_ctv_accounts/${encodeURIComponent(targetUid)}`, saToken, fetcher).catch(() => null),
      readConfig()
    ]);
    const rewardsDoc = rwSnap?.data || null;
    const summary = buildRewardsSummary(rewardsDoc, config);
    const recentLedger = Array.isArray(rewardsDoc?.recentLedger) ? rewardsDoc.recentLedger.slice(0, 20) : [];
    const recentNotifications = Array.isArray(rewardsDoc?.recentNotifications) ? rewardsDoc.recentNotifications.slice(0, 15) : [];
    return jsonResponse({
      ok: true,
      uid: targetUid,
      summary,
      account: accSnap?.data || null,
      recentLedger,
      recentNotifications,
      unreadCount: summary.unreadCount,
      config
    });
  }

  /* ===== 3. mark_notifications_read (O(1) High-Water Mark) ===== */
  if (rawAction === 'mark_notifications_read') {
    const targetUid = actor.uid;
    if (targetUid.startsWith('ctv_code_')) {
      return jsonResponse({ ok: true, notificationsReadBeforeIso: nowIso, unreadCount: 0 });
    }
    const markAll = body.all !== false && !body.notificationId;
    if (markAll) {
      const res = await fsPatchDoc(
        fsBase,
        `portal_ctv_rewards/${encodeURIComponent(targetUid)}`,
        {
          uid: targetUid,
          notificationsReadBeforeIso: nowIso,
          updatedAt: nowIso
        },
        saToken,
        fetcher,
        { merge: true }
      );
      if (!res.ok) return jsonResponse({ ok: false, error: 'NOTIFICATIONS_UPDATE_FAILED' }, 502);
      return jsonResponse({ ok: true, notificationsReadBeforeIso: nowIso, unreadCount: 0, writesCount: 1 });
    }

    // Mark single notification read
    const rwSnap = await fsGetDoc(fsBase, `portal_ctv_rewards/${encodeURIComponent(targetUid)}`, saToken, fetcher).catch(() => null);
    const curList = Array.isArray(rwSnap?.data?.recentNotifications) ? rwSnap.data.recentNotifications : [];
    const ntfId = String(body.notificationId || '').trim();
    const nextList = curList.map((n) => (n && n.id === ntfId ? { ...n, read: true } : n));
    const res = await fsPatchDoc(
      fsBase,
      `portal_ctv_rewards/${encodeURIComponent(targetUid)}`,
      { recentNotifications: nextList, updatedAt: nowIso },
      saToken,
      fetcher,
      { merge: true }
    );
    if (!res.ok) return jsonResponse({ ok: false, error: 'NOTIFICATIONS_UPDATE_FAILED' }, 502);
    const unreadCount = countUnreadNotifications(nextList, rwSnap?.data?.notificationsReadBeforeIso || '');
    return jsonResponse({ ok: true, unreadCount });
  }

  /* ===== 4. admin_overview ===== */
  if (rawAction === 'admin_overview') {
    if (!actor.isAdmin) {
      return jsonResponse({ ok: false, error: 'ADMIN_REQUIRED' }, 403);
    }
    const includeRoleplayTest = body.includeRoleplayTest === true;
    const [config, rawAccounts, rawRewards, rawOrders, rawSalesRewards] = await Promise.all([
      readConfig(),
      fsListCollection(fsBase, 'portal_ctv_accounts', saToken, fetcher, 300),
      fsListCollection(fsBase, 'portal_ctv_rewards', saToken, fetcher, 300),
      fsListCollection(fsBase, 'portal_orders', saToken, fetcher, 300),
      fsListCollection(fsBase, 'portal_sales_rewards', saToken, fetcher, 300)
    ]);

    const isSalesScoped = !actor.isSuperAdmin && actor.staffRole === 'sales';
    const matchesSalesScope = (doc) => {
      if (!isSalesScoped) return true;
      const e = actor.email;
      return String(doc.assignedSalesEmail || '').toLowerCase() === e
        || String(doc.referredBySalesEmail || '').toLowerCase() === e
        || String(doc.beneficiarySalesEmail || '').toLowerCase() === e;
    };

    let excludedRoleplayCount = 0;
    const filterList = (items) => {
      const out = [];
      for (const item of items) {
        const doc = { id: item.id, ...item.data };
        if (!includeRoleplayTest && isRoleplayTestRecord(doc)) {
          excludedRoleplayCount++;
          continue;
        }
        if (!matchesSalesScope(doc)) continue;
        out.push(doc);
      }
      return out;
    };

    const accounts = filterList(rawAccounts);
    const rewards = filterList(rawRewards);
    const orders = filterList(rawOrders);
    const salesRewards = filterList(rawSalesRewards);

    let totalRevenueVnd = 0;
    let completedOrders = 0;
    let totalRoomNights = 0;
    for (const o of orders) {
      const isCompleted = String(o.status || '') === 'Hoàn tất' && o.paymentReconciled === true && o.loyaltyReversed !== true;
      if (isCompleted) {
        completedOrders++;
        totalRevenueVnd += Math.max(0, Number(o.revenueVnd || o.totalAmountVnd || 0));
        totalRoomNights += Math.max(0, Number(o.verifiedRoomNights || 0));
      }
    }

    let totalUsablePoints = 0;
    let totalPointDebt = 0;
    for (const r of rewards) {
      totalUsablePoints += Math.max(0, Number(r.usablePoints || 0));
      totalPointDebt += Math.max(0, Number(r.pointDebt || 0));
    }

    let pendingSalesRewardsCount = 0;
    let approvedSalesRewardsVnd = 0;
    for (const sr of salesRewards) {
      const st = String(sr.status || '').toUpperCase();
      if (st === 'PENDING_CONFIG' || st === 'PENDING_APPROVAL') pendingSalesRewardsCount++;
      if (st === 'APPROVED' || st === 'PAID') approvedSalesRewardsVnd += Math.max(0, Number(sr.amountVnd || 0));
    }

    return jsonResponse({
      ok: true,
      config,
      includeRoleplayTest,
      excludedRoleplayCount,
      totals: {
        totalCtvs: accounts.length,
        approvedCtvs: accounts.filter((a) => String(a.approvalStatus || '').toUpperCase() === 'APPROVED').length,
        pendingCtvs: accounts.filter((a) => String(a.approvalStatus || '').toUpperCase() === 'PENDING_APPROVAL').length,
        totalOrders: orders.length,
        completedOrders,
        totalRevenueVnd,
        totalRoomNights,
        totalUsablePoints,
        totalPointDebt,
        pendingSalesRewardsCount,
        approvedSalesRewardsVnd
      },
      accounts,
      rewards,
      orders,
      salesRewards
    });
  }

  /* ===== 5. approve_ctv_account / reassign_ctv_sales / update_ctv_account ===== */
  if (rawAction === 'approve_ctv_account' || rawAction === 'reassign_ctv_sales' || rawAction === 'update_ctv_account') {
    if (!actor.isSuperAdmin && !actor.canApproveCtv && !(rawAction === 'reassign_ctv_sales' && actor.isAdmin)) {
      return jsonResponse({ ok: false, error: 'FORBIDDEN_APPROVE_CTV' }, 403);
    }
    const targetUid = cleanDocId(body.uid || body.ctvUid);
    if (!targetUid) return jsonResponse({ ok: false, error: 'MISSING_UID' }, 400);

    const accSnap = await fsGetDoc(fsBase, `portal_ctv_accounts/${encodeURIComponent(targetUid)}`, saToken, fetcher).catch(() => null);
    if (!accSnap?.data) {
      return jsonResponse({ ok: false, error: 'CTV_ACCOUNT_NOT_FOUND' }, 404);
    }
    const existing = accSnap.data;
    const patchIn = (body.patch && typeof body.patch === 'object') ? body.patch : body;

    // Immutable referredBy* protection: NEVER overwrite existing non-empty referredBySales*!
    const preservedRefCode = String(existing.referredBySalesCode || '');
    const preservedRefEmail = String(existing.referredBySalesEmail || '').toLowerCase();
    const preservedRefName = String(existing.referredBySalesName || '');

    let updateObj = { updatedAt: nowIso };
    if (rawAction === 'reassign_ctv_sales') {
      const nextAssignedEmail = String(patchIn.assignedSalesEmail || '').trim().toLowerCase();
      const nextAssignedName = String(patchIn.assignedSalesName || '').trim();
      const nextAssignedCode = String(patchIn.assignedSalesCode || '').trim().toUpperCase();
      updateObj = {
        assignedSalesEmail: nextAssignedEmail,
        assignedSalesName: nextAssignedName,
        assignedSalesCode: nextAssignedCode,
        reassignedBy: actor.email,
        reassignedAt: nowIso,
        updatedAt: nowIso
      };
    } else if (rawAction === 'approve_ctv_account') {
      const nextAssignedEmail = String(patchIn.assignedSalesEmail || existing.assignedSalesEmail || preservedRefEmail || '').trim().toLowerCase();
      const nextAssignedName = String(patchIn.assignedSalesName || existing.assignedSalesName || preservedRefName || '').trim();
      updateObj = {
        approvalStatus: 'APPROVED',
        ctvApproved: true,
        assignedSalesEmail: nextAssignedEmail,
        assignedSalesName: nextAssignedName,
        approvedBy: actor.email,
        approvedAt: existing.approvedAt || nowIso,
        updatedAt: nowIso
      };
    } else {
      // update_ctv_account (merge-safe)
      const allowedKeys = ['approvalStatus', 'ctvApproved', 'assignedSalesEmail', 'assignedSalesName', 'assignedSalesCode', 'area', 'note', 'rejectedReason'];
      for (const k of allowedKeys) {
        if (patchIn[k] !== undefined) updateObj[k] = patchIn[k];
      }
      if (String(updateObj.approvalStatus || '').toUpperCase() === 'APPROVED') {
        updateObj.approvalStatus = 'APPROVED';
        updateObj.ctvApproved = true;
        updateObj.approvedBy = actor.email;
        updateObj.approvedAt = existing.approvedAt || nowIso;
      } else if (['PENDING_APPROVAL', 'REJECTED'].includes(String(updateObj.approvalStatus || '').toUpperCase())) {
        updateObj.approvalStatus = String(updateObj.approvalStatus).toUpperCase();
        updateObj.ctvApproved = false;
      }
    }

    const patchRes = await fsPatchDoc(
      fsBase,
      `portal_ctv_accounts/${encodeURIComponent(targetUid)}`,
      updateObj,
      saToken,
      fetcher,
      { merge: true }
    );
    if (!patchRes.ok) {
      return jsonResponse({ ok: false, error: 'CTV_ACCOUNT_UPDATE_FAILED' }, 502);
    }

    const mergedAccount = {
      ...existing,
      ...updateObj,
      referredBySalesCode: preservedRefCode,
      referredBySalesEmail: preservedRefEmail,
      referredBySalesName: preservedRefName
    };

    if (String(mergedAccount.approvalStatus || '').toUpperCase() === 'APPROVED') {
      // Initialize portal_ctv_rewards/{uid} if missing
      const rwSnap = await fsGetDoc(fsBase, `portal_ctv_rewards/${encodeURIComponent(targetUid)}`, saToken, fetcher).catch(() => null);
      if (!rwSnap) {
        await fsPatchDoc(
          fsBase,
          `portal_ctv_rewards/${encodeURIComponent(targetUid)}`,
          {
            uid: targetUid,
            email: String(mergedAccount.email || '').toLowerCase(),
            fullName: String(mergedAccount.fullName || ''),
            usablePoints: 0,
            tierPoints: 0,
            pointDebt: 0,
            lifetimeEarnedPoints: 0,
            lifetimeReversedPoints: 0,
            completedOrdersCount: 0,
            totalRoomNights: 0,
            tierKey: 'SILVER',
            tierLabel: 'Hạng Bạc',
            recentLedger: [],
            recentNotifications: [
              {
                id: `ntf_approved_${nowMs}`,
                type: 'ACCOUNT_APPROVED',
                title: 'Tài khoản CTV đã được duyệt',
                message: 'Tài khoản CTV của bạn đã được kích hoạt. Chúc bạn chốt nhiều đơn thành công!',
                createdAt: nowIso,
                read: false
              }
            ],
            notificationsReadBeforeIso: '',
            isTestCtvAdmin: isRoleplayTestRecord(mergedAccount),
            createdAt: nowIso,
            updatedAt: nowIso
          },
          saToken,
          fetcher,
          { merge: false, currentExists: false }
        ).catch(() => null);
      }

      // Create sales_act_{uid} idempotently if there is a referring/assigned sales
      const beneficiaryEmail = preservedRefEmail || String(mergedAccount.assignedSalesEmail || '').toLowerCase();
      if (beneficiaryEmail) {
        const cfg = await readConfig();
        const actCfg = cfg.salesMilestones.ctv_activated;
        const actId = `sales_act_${targetUid}`;
        await fsPatchDoc(
          fsBase,
          `portal_sales_rewards/${encodeURIComponent(actId)}`,
          {
            rewardId: actId,
            milestone: 'ctv_activated',
            ctvUid: targetUid,
            ctvEmail: String(mergedAccount.email || '').toLowerCase(),
            ctvName: String(mergedAccount.fullName || ''),
            referredBySalesCode: preservedRefCode,
            referredBySalesEmail: preservedRefEmail,
            referredBySalesName: preservedRefName,
            assignedSalesEmail: String(mergedAccount.assignedSalesEmail || '').toLowerCase(),
            assignedSalesName: String(mergedAccount.assignedSalesName || ''),
            salesEmail: beneficiaryEmail,
            beneficiarySalesEmail: beneficiaryEmail,
            beneficiarySalesName: preservedRefName || String(mergedAccount.assignedSalesName || ''),
            amountVnd: actCfg.amountVnd,
            configured: actCfg.configured,
            status: actCfg.configured ? 'PENDING_APPROVAL' : 'PENDING_CONFIG',
            isTestCtvAdmin: isRoleplayTestRecord(mergedAccount),
            createdAt: nowIso,
            updatedAt: nowIso
          },
          saToken,
          fetcher,
          { merge: false, currentExists: false }
        ).catch(() => null);
      }

      // Best-effort Custom Claims update
      try {
        await fetcher(
          `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/accounts:update`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${saToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              localId: targetUid,
              customAttributes: JSON.stringify({
                role: 'ctv',
                ctvAccess: true,
                ctvApproved: true,
                approvalStatus: 'APPROVED',
                ...(mergedAccount.staffCode ? { staffCode: mergedAccount.staffCode } : {})
              })
            })
          }
        );
      } catch {}
    }

    return jsonResponse({ ok: true, uid: targetUid, account: mergedAccount });
  }

  /* ===== 6. reconcile_and_credit (ACID beginTransaction -> batchGet -> commit) ===== */
  if (rawAction === 'reconcile_and_credit') {
    if (!actor.isSuperAdmin && !actor.canReconcileOrders) {
      return jsonResponse(
        { ok: false, error: 'FORBIDDEN_RECONCILE', message: 'Chỉ SuperAdmin hoặc Kế toán được phân quyền mới được đối soát cộng điểm.' },
        403
      );
    }

    const orderId = cleanDocId(body.orderId);
    if (!orderId) return jsonResponse({ ok: false, error: 'MISSING_ORDER_ID' }, 400);

    try {
      const txOut = await runFirestoreTransaction(
        {
          projectId,
          saToken,
          fetcher,
          maxRetries: Number(context._txMaxRetries ?? 3),
          retryDelayMs: context._txRetryDelayMs ?? null
        },
        async ({ batchGet, dbName }) => {
          const orderPath = `portal_orders/${orderId}`;
          const ledgerId = `ctv_ord_${orderId}`;
          const ledgerPath = `portal_loyalty_ledger/${ledgerId}`;
          const configPath = 'portal_loyalty_config/default';

          const snap1 = await batchGet([orderPath, ledgerPath, configPath]);
          const orderSnap = snap1.get(orderPath);
          const ledgerSnap = snap1.get(ledgerPath);
          const configSnap = snap1.get(configPath);

          if (!orderSnap?.exists || !orderSnap.data) {
            return { abort: true, response: jsonResponse({ ok: false, error: 'ORDER_NOT_FOUND' }, 404) };
          }
          const order = orderSnap.data;

          // Anti-double-credit guard (v6.8.2): orders linked to Khu lam viec MUST reconcile via /api/ops-reconcile
          const linkedOpsOrderCode = String(order.linkedOpsOrderCode || '').trim();
          if (linkedOpsOrderCode) {
            return {
              abort: true,
              response: jsonResponse(
                {
                  ok: false,
                  error: 'MANAGED_BY_OPS_RECONCILE',
                  linkedOpsOrderCode,
                  message: `Đơn ${orderId} đã liên kết đơn nội bộ ${linkedOpsOrderCode}. Vui lòng đối soát qua /api/ops-reconcile để tránh cộng đúp điểm.`
                },
                409
              )
            };
          }

          // Self-reconcile guard for non-SuperAdmin
          if (!actor.isSuperAdmin) {
            const ordAssigned = String(order.assignedSalesEmail || '').trim().toLowerCase();
            const ordReferred = String(order.referredBySalesEmail || '').trim().toLowerCase();
            if (actor.email && (actor.email === ordAssigned || actor.email === ordReferred)) {
              return {
                abort: true,
                response: jsonResponse(
                  { ok: false, error: 'SELF_RECONCILE_FORBIDDEN', message: 'Sales không được tự đối soát đơn của chính mình.' },
                  403
                )
              };
            }
          }

          // Idempotent short-circuit if already credited
          if (ledgerSnap?.exists && ledgerSnap.data) {
            return {
              abort: true,
              response: jsonResponse({
                ok: true,
                idempotent: true,
                alreadyCredited: true,
                orderId,
                ledgerId,
                ledger: ledgerSnap.data
              })
            };
          }

          const ctvUid = cleanDocId(order.ctvUid || body.ctvUid);
          if (!ctvUid || ctvUid.startsWith('ctv_code_')) {
            return {
              abort: true,
              response: jsonResponse(
                { ok: false, error: 'CTV_UID_REQUIRED', message: 'Đơn hàng phải gắn với tài khoản CTV cá nhân để cộng điểm.' },
                400
              )
            };
          }

          const accPath = `portal_ctv_accounts/${ctvUid}`;
          const rewardsPath = `portal_ctv_rewards/${ctvUid}`;
          const salesFirstId = `sales_first_${ctvUid}`;
          const salesFirstPath = `portal_sales_rewards/${salesFirstId}`;
          const salesOrdId = `sales_ord_${orderId}`;
          const salesOrdPath = `portal_sales_rewards/${salesOrdId}`;

          const snap2 = await batchGet([accPath, rewardsPath, salesFirstPath, salesOrdPath]);
          const accSnap = snap2.get(accPath);
          const rewardsSnap = snap2.get(rewardsPath);
          const salesFirstSnap = snap2.get(salesFirstPath);
          const salesOrdSnap = snap2.get(salesOrdPath);

          const ctvDoc = accSnap?.data || {};
          if (!actor.isSuperAdmin) {
            const ctvAssigned = String(ctvDoc.assignedSalesEmail || '').trim().toLowerCase();
            const ctvReferred = String(ctvDoc.referredBySalesEmail || '').trim().toLowerCase();
            if (actor.email && (actor.email === ctvAssigned || actor.email === ctvReferred)) {
              return {
                abort: true,
                response: jsonResponse(
                  { ok: false, error: 'SELF_RECONCILE_FORBIDDEN', message: 'Sales không được tự đối soát đơn của CTV mình phụ trách.' },
                  403
                )
              };
            }
          }

          // Compute verifiedRoomNights = rooms x nights
          let verifiedRoomNights = Math.floor(Number(body.verifiedRoomNights || 0));
          if (verifiedRoomNights <= 0 && (body.roomsCount || body.nightsCount)) {
            const r = Math.max(1, Math.floor(Number(body.roomsCount || order.roomsCount || 1)));
            const n = Math.max(0, Math.floor(Number(body.nightsCount || order.nightsCount || 0)));
            verifiedRoomNights = r * n;
          }
          if (verifiedRoomNights <= 0) {
            verifiedRoomNights = computeRoomNights(
              body.checkIn || order.checkIn,
              body.checkOut || order.checkOut,
              body.roomsCount || order.roomsCount || 1
            );
          }
          if (verifiedRoomNights <= 0) {
            verifiedRoomNights = Math.floor(Number(order.quotedRoomNights || order.verifiedRoomNights || 0));
          }
          if (verifiedRoomNights <= 0 && Number(order.roomsCount) > 0 && Number(order.nightsCount) > 0) {
            verifiedRoomNights = Math.floor(Number(order.roomsCount)) * Math.floor(Number(order.nightsCount));
          }
          if (verifiedRoomNights <= 0) {
            return {
              abort: true,
              response: jsonResponse(
                { ok: false, error: 'INVALID_ROOM_NIGHTS', message: 'Số đêm phòng đối soát phải lớn hơn 0.' },
                400
              )
            };
          }

          const config = normalizeLoyaltyConfig(configSnap?.data);
          const earnedPoints = verifiedRoomNights * config.pointsPerRoomNight;

          const rewards = rewardsSnap?.exists && rewardsSnap.data ? rewardsSnap.data : {};
          const curUsable = Math.max(0, Number(rewards.usablePoints || 0));
          const curTierPts = Math.max(0, Number(rewards.tierPoints || 0));
          const curDebt = Math.max(0, Number(rewards.pointDebt || 0));
          const curCompleted = Math.max(0, Number(rewards.completedOrdersCount || 0));
          const curRoomNights = Math.max(0, Number(rewards.totalRoomNights || 0));

          const debtOffset = Math.min(earnedPoints, curDebt);
          const usableDelta = earnedPoints - debtOffset;
          const nextPointDebt = curDebt - debtOffset;
          const nextUsablePoints = curUsable + usableDelta;
          const nextTierPoints = curTierPts + earnedPoints;

          const prevTier = resolveCtvTier(curTierPts, config);
          const nextTier = resolveCtvTier(nextTierPoints, config);
          const tierUpgraded = nextTier.key !== prevTier.key && nextTier.minPoints > prevTier.minPoints;

          const ctvEmail = String(order.ctvEmail || ctvDoc.email || '').trim().toLowerCase();
          const ctvName = String(order.ctvName || ctvDoc.fullName || ctvEmail || ctvUid).trim();
          const orderCode = String(order.orderCode || orderId);
          const isTestCtvAdmin = isRoleplayTestRecord(order) || isRoleplayTestRecord(ctvDoc) || isRoleplayTestRecord(rewards);

          const ledgerDoc = {
            ledgerId,
            type: 'CREDIT',
            orderId,
            orderCode,
            ctvUid,
            ctvEmail,
            verifiedRoomNights,
            pointsPerRoomNight: config.pointsPerRoomNight,
            earnedPoints,
            debtOffset,
            usableDelta,
            tierDelta: earnedPoints,
            usablePointsAfter: nextUsablePoints,
            tierPointsAfter: nextTierPoints,
            pointDebtAfter: nextPointDebt,
            tierKeyAfter: nextTier.key,
            tierLabelAfter: nextTier.label,
            reconciledBy: actor.email,
            note: String(body.note || '').trim().slice(0, 300),
            isTestCtvAdmin,
            createdAt: nowIso
          };

          const prevRecentLedger = Array.isArray(rewards.recentLedger) ? rewards.recentLedger : [];
          const nextRecentLedger = [
            {
              ledgerId,
              type: 'CREDIT',
              orderId,
              orderCode,
              verifiedRoomNights,
              earnedPoints,
              debtOffset,
              usableDelta,
              tierDelta: earnedPoints,
              pointDebtAfter: nextPointDebt,
              createdAt: nowIso
            },
            ...prevRecentLedger
          ].slice(0, 20);

          const prevNotifs = Array.isArray(rewards.recentNotifications) ? rewards.recentNotifications : [];
          const newNotifs = [
            {
              id: `ntf_credit_${orderId}`,
              type: 'POINTS_CREDITED',
              title: `+${earnedPoints} điểm thưởng đơn ${orderCode}`,
              message: debtOffset > 0
                ? `Đơn ${orderCode} (${verifiedRoomNights} đêm phòng) tích ${earnedPoints} điểm, tự động bù trừ ${debtOffset} điểm nợ (khả dụng +${usableDelta}).`
                : `Đơn ${orderCode} (${verifiedRoomNights} đêm phòng) đã đối soát thành công và cộng ${earnedPoints} điểm.`,
              orderId,
              createdAt: nowIso,
              read: false
            }
          ];
          if (tierUpgraded) {
            newNotifs.unshift({
              id: `ntf_tier_${nextTier.key}_${orderId}`,
              type: 'TIER_UPGRADED',
              title: `Chúc mừng thăng hạng ${nextTier.label}`,
              message: `Bạn đã đạt ${nextTierPoints} điểm xét hạng và lên ${nextTier.label}.`,
              orderId,
              createdAt: nowIso,
              read: false
            });
          }
          const nextRecentNotifs = [...newNotifs, ...prevNotifs].slice(0, 15);

          const nextRewardsDoc = {
            uid: ctvUid,
            email: ctvEmail,
            fullName: ctvName,
            usablePoints: nextUsablePoints,
            tierPoints: nextTierPoints,
            pointDebt: nextPointDebt,
            lifetimeEarnedPoints: Math.max(0, Number(rewards.lifetimeEarnedPoints || 0)) + earnedPoints,
            lifetimeReversedPoints: Math.max(0, Number(rewards.lifetimeReversedPoints || 0)),
            completedOrdersCount: curCompleted + 1,
            totalRoomNights: curRoomNights + verifiedRoomNights,
            tierKey: nextTier.key,
            tierLabel: nextTier.label,
            recentLedger: nextRecentLedger,
            recentNotifications: nextRecentNotifs,
            notificationsReadBeforeIso: String(rewards.notificationsReadBeforeIso || ''),
            isTestCtvAdmin,
            createdAt: String(rewards.createdAt || nowIso),
            updatedAt: nowIso
          };

          const orderPatch = {
            status: 'Hoàn tất',
            paymentReconciled: true,
            loyaltyCredited: true,
            reconciledBy: actor.email,
            reconciledAt: nowIso,
            verifiedRoomNights,
            loyaltyPointsCredited: earnedPoints,
            loyaltyLedgerId: ledgerId,
            loyaltyReversed: false,
            isTestCtvAdmin,
            updatedAt: nowIso
          };
          if (body.revenueVnd !== undefined && Number.isFinite(Number(body.revenueVnd))) {
            orderPatch.revenueVnd = Math.max(0, Number(body.revenueVnd));
          }

          const writes = [
            // 1. Atomic idempotency guard: portal_loyalty_ledger/ctv_ord_{orderId} MUST NOT exist
            makeUpdateWrite(dbName, ledgerPath, ledgerDoc, { currentDocument: { exists: false } }),
            // 2. Atomic rewards balance update (exists: false when missing, updateTime CAS when existing)
            makeUpdateWrite(
              dbName,
              rewardsPath,
              nextRewardsDoc,
              {
                currentDocument: rewardsSnap?.exists
                  ? (rewardsSnap.updateTime ? { updateTime: rewardsSnap.updateTime } : { exists: true })
                  : { exists: false }
              }
            ),
            // 3. Mark order completed & reconciled
            makeUpdateWrite(dbName, orderPath, orderPatch, { updateMask: Object.keys(orderPatch) })
          ];

          // 4. Sales milestone rewards (separate referredBySalesEmail vs assignedSalesEmail)
          const referredEmail = String(ctvDoc.referredBySalesEmail || order.referredBySalesEmail || '').trim().toLowerCase();
          const referredName = String(ctvDoc.referredBySalesName || order.referredBySalesName || '').trim();
          const referredCode = String(ctvDoc.referredBySalesCode || order.referredBySalesCode || '').trim();
          const assignedEmail = String(order.assignedSalesEmail || ctvDoc.assignedSalesEmail || '').trim().toLowerCase();
          const assignedName = String(order.assignedSalesName || ctvDoc.assignedSalesName || '').trim();
          const salesRewardsCreated = [];

          // 4a. First completed order milestone -> beneficiary is referredBySalesEmail (fallback assignedSalesEmail)
          const firstBeneficiaryEmail = referredEmail || assignedEmail;
          if (!salesFirstSnap?.exists && curCompleted === 0 && firstBeneficiaryEmail) {
            const firstCfg = config.salesMilestones.first_completed_order;
            const firstRewardDoc = {
              rewardId: salesFirstId,
              milestone: 'first_completed_order',
              ctvUid,
              ctvEmail,
              ctvName,
              orderId,
              orderCode,
              referredBySalesCode: referredCode,
              referredBySalesEmail: referredEmail,
              referredBySalesName: referredName,
              assignedSalesEmail: assignedEmail,
              assignedSalesName: assignedName,
              salesEmail: firstBeneficiaryEmail,
              beneficiarySalesEmail: firstBeneficiaryEmail,
              beneficiarySalesName: referredEmail ? referredName : assignedName,
              amountVnd: firstCfg.amountVnd,
              configured: firstCfg.configured,
              status: firstCfg.configured ? 'PENDING_APPROVAL' : 'PENDING_CONFIG',
              isTestCtvAdmin,
              createdAt: nowIso,
              updatedAt: nowIso
            };
            writes.push(makeUpdateWrite(dbName, salesFirstPath, firstRewardDoc, { currentDocument: { exists: false } }));
            salesRewardsCreated.push(salesFirstId);
          }

          // 4b. Subsequent/order closing milestone -> beneficiary is assignedSalesEmail (fallback referredBySalesEmail)
          const ordBeneficiaryEmail = assignedEmail || referredEmail;
          if (!salesOrdSnap?.exists && ordBeneficiaryEmail) {
            const ordCfg = config.salesMilestones.subsequent_completed_order;
            const ordRewardDoc = {
              rewardId: salesOrdId,
              milestone: 'subsequent_completed_order',
              ctvUid,
              ctvEmail,
              ctvName,
              orderId,
              orderCode,
              verifiedRoomNights,
              referredBySalesCode: referredCode,
              referredBySalesEmail: referredEmail,
              referredBySalesName: referredName,
              assignedSalesEmail: assignedEmail,
              assignedSalesName: assignedName,
              salesEmail: ordBeneficiaryEmail,
              beneficiarySalesEmail: ordBeneficiaryEmail,
              beneficiarySalesName: assignedEmail ? assignedName : referredName,
              amountVnd: ordCfg.amountVnd,
              configured: ordCfg.configured,
              status: ordCfg.configured ? 'PENDING_APPROVAL' : 'PENDING_CONFIG',
              isTestCtvAdmin,
              createdAt: nowIso,
              updatedAt: nowIso
            };
            writes.push(makeUpdateWrite(dbName, salesOrdPath, ordRewardDoc, { currentDocument: { exists: false } }));
            salesRewardsCreated.push(salesOrdId);
          }

          return {
            writes,
            result: {
              ok: true,
              idempotent: false,
              orderId,
              ctvUid,
              verifiedRoomNights,
              earnedPoints,
              debtOffset,
              usableDelta,
              tierUpgraded,
              ledgerId,
              salesRewardsCreated,
              summary: buildRewardsSummary(nextRewardsDoc, config)
            }
          };
        }
      );

      if (txOut.abort && txOut.response) return txOut.response;
      return jsonResponse(txOut.result, 200);
    } catch (err) {
      return jsonResponse(
        { ok: false, error: err?.message || 'RECONCILE_TX_FAILED' },
        err?.status || 502
      );
    }
  }

  /* ===== 7. reverse_order_loyalty / reverse_order ===== */
  if (rawAction === 'reverse_order_loyalty' || rawAction === 'reverse_order') {
    if (!actor.isSuperAdmin && !actor.canReconcileOrders) {
      return jsonResponse({ ok: false, error: 'FORBIDDEN_REVERSAL' }, 403);
    }
    const orderId = cleanDocId(body.orderId);
    if (!orderId) return jsonResponse({ ok: false, error: 'MISSING_ORDER_ID' }, 400);
    const reason = String(body.reason || 'Hủy đơn sau đối soát').trim().slice(0, 300);

    try {
      const txOut = await runFirestoreTransaction(
        {
          projectId,
          saToken,
          fetcher,
          maxRetries: Number(context._txMaxRetries ?? 3),
          retryDelayMs: context._txRetryDelayMs ?? null
        },
        async ({ batchGet, dbName }) => {
          const orderPath = `portal_orders/${orderId}`;
          const creditLedgerId = `ctv_ord_${orderId}`;
          const creditPath = `portal_loyalty_ledger/${creditLedgerId}`;
          const revLedgerId = `rev_ctv_ord_${orderId}_1`;
          const revPath = `portal_loyalty_ledger/${revLedgerId}`;
          const configPath = 'portal_loyalty_config/default';

          const snap1 = await batchGet([orderPath, creditPath, revPath, configPath]);
          const orderSnap = snap1.get(orderPath);
          const creditSnap = snap1.get(creditPath);
          const revSnap = snap1.get(revPath);
          const configSnap = snap1.get(configPath);

          if (!creditSnap?.exists || !creditSnap.data) {
            return { abort: true, response: jsonResponse({ ok: false, error: 'CREDIT_LEDGER_NOT_FOUND' }, 404) };
          }
          if (revSnap?.exists) {
            return {
              abort: true,
              response: jsonResponse(
                { ok: false, error: 'ALREADY_REVERSED', ledgerId: revLedgerId, message: 'Đơn này đã được đảo điểm trước đó.' },
                409
              )
            };
          }

          const creditDoc = creditSnap.data;
          const order = orderSnap?.data || {};
          if (!actor.isSuperAdmin) {
            const ordAssigned = String(order.assignedSalesEmail || '').trim().toLowerCase();
            const ordReferred = String(order.referredBySalesEmail || '').trim().toLowerCase();
            if (actor.email && (actor.email === ordAssigned || actor.email === ordReferred)) {
              return { abort: true, response: jsonResponse({ ok: false, error: 'SELF_RECONCILE_FORBIDDEN' }, 403) };
            }
          }

          const ctvUid = cleanDocId(creditDoc.ctvUid || order.ctvUid);
          const rewardsPath = `portal_ctv_rewards/${ctvUid}`;
          const salesOrdId = `sales_ord_${orderId}`;
          const salesOrdPath = `portal_sales_rewards/${salesOrdId}`;

          const snap2 = await batchGet([rewardsPath, salesOrdPath]);
          const rewardsSnap = snap2.get(rewardsPath);
          const salesOrdSnap = snap2.get(salesOrdPath);

          const config = normalizeLoyaltyConfig(configSnap?.data);
          const rewards = rewardsSnap?.exists && rewardsSnap.data ? rewardsSnap.data : {};

          const reversedPoints = Math.max(0, Number(creditDoc.earnedPoints || 0));
          const curUsable = Math.max(0, Number(rewards.usablePoints || 0));
          const curTierPts = Math.max(0, Number(rewards.tierPoints || 0));
          const curDebt = Math.max(0, Number(rewards.pointDebt || 0));

          // Non-negative usablePoints + pointDebt + instant tier downgrade!
          const shortfall = Math.max(0, reversedPoints - curUsable);
          const nextUsablePoints = Math.max(0, curUsable - reversedPoints);
          const nextPointDebt = curDebt + shortfall;
          const nextTierPoints = Math.max(0, curTierPts - reversedPoints);
          const prevTier = resolveCtvTier(curTierPts, config);
          const nextTier = resolveCtvTier(nextTierPoints, config);
          const tierDowngraded = nextTier.key !== prevTier.key && nextTier.minPoints < prevTier.minPoints;

          const isTestCtvAdmin = isRoleplayTestRecord(creditDoc) || isRoleplayTestRecord(rewards);
          const orderCode = String(creditDoc.orderCode || order.orderCode || orderId);

          const revLedgerDoc = {
            ledgerId: revLedgerId,
            type: 'REVERSAL',
            refLedgerId: creditLedgerId,
            orderId,
            orderCode,
            ctvUid,
            ctvEmail: String(creditDoc.ctvEmail || rewards.email || '').toLowerCase(),
            reversedPoints,
            shortfall,
            usablePointsAfter: nextUsablePoints,
            tierPointsAfter: nextTierPoints,
            pointDebtAfter: nextPointDebt,
            tierKeyAfter: nextTier.key,
            tierLabelAfter: nextTier.label,
            reason,
            reversedBy: actor.email,
            isTestCtvAdmin,
            createdAt: nowIso
          };

          const prevRecentLedger = Array.isArray(rewards.recentLedger) ? rewards.recentLedger : [];
          const nextRecentLedger = [
            {
              ledgerId: revLedgerId,
              type: 'REVERSAL',
              orderId,
              orderCode,
              reversedPoints,
              shortfall,
              usableDelta: -Math.max(0, reversedPoints - shortfall),
              tierDelta: -reversedPoints,
              pointDebtAfter: nextPointDebt,
              createdAt: nowIso
            },
            ...prevRecentLedger
          ].slice(0, 20);

          const prevNotifs = Array.isArray(rewards.recentNotifications) ? rewards.recentNotifications : [];
          const newNotifs = [
            {
              id: `ntf_rev_${orderId}`,
              type: 'POINTS_REVERSED',
              title: `Hoàn trả ${reversedPoints} điểm đơn ${orderCode}`,
              message: shortfall > 0
                ? `Đơn ${orderCode} đã đảo ${reversedPoints} điểm (${reason}). Số điểm nợ ${shortfall} sẽ tự động khấu trừ ở đơn tiếp theo.`
                : `Đơn ${orderCode} đã đảo ${reversedPoints} điểm (${reason}).`,
              orderId,
              createdAt: nowIso,
              read: false
            }
          ];
          const nextRecentNotifs = [...newNotifs, ...prevNotifs].slice(0, 15);

          const nextRewardsDoc = {
            ...rewards,
            uid: ctvUid,
            usablePoints: nextUsablePoints,
            tierPoints: nextTierPoints,
            pointDebt: nextPointDebt,
            lifetimeReversedPoints: Math.max(0, Number(rewards.lifetimeReversedPoints || 0)) + reversedPoints,
            tierKey: nextTier.key,
            tierLabel: nextTier.label,
            recentLedger: nextRecentLedger,
            recentNotifications: nextRecentNotifs,
            isTestCtvAdmin,
            updatedAt: nowIso
          };

          const writes = [
            makeUpdateWrite(dbName, revPath, revLedgerDoc, { currentDocument: { exists: false } }),
            makeUpdateWrite(
              dbName,
              rewardsPath,
              nextRewardsDoc,
              {
                currentDocument: rewardsSnap?.exists
                  ? (rewardsSnap.updateTime ? { updateTime: rewardsSnap.updateTime } : { exists: true })
                  : { exists: false }
              }
            )
          ];

          if (orderSnap?.exists) {
            const ordPatch = {
              status: 'Đã hủy',
              loyaltyReversed: true,
              loyaltyReversalLedgerId: revLedgerId,
              loyaltyReversalReason: reason,
              updatedAt: nowIso
            };
            writes.push(makeUpdateWrite(dbName, orderPath, ordPatch, { updateMask: Object.keys(ordPatch) }));
          }

          if (salesOrdSnap?.exists && String(salesOrdSnap.data?.status || '').toUpperCase() !== 'PAID') {
            const srPatch = {
              status: 'REVERSED',
              reversedBy: actor.email,
              reversedAt: nowIso,
              updatedAt: nowIso
            };
            writes.push(makeUpdateWrite(dbName, salesOrdPath, srPatch, { updateMask: Object.keys(srPatch) }));
          }

          return {
            writes,
            result: {
              ok: true,
              orderId,
              ctvUid,
              reversedPoints,
              shortfall,
              tierDowngraded,
              ledgerId: revLedgerId,
              summary: buildRewardsSummary(nextRewardsDoc, config)
            }
          };
        }
      );

      if (txOut.abort && txOut.response) return txOut.response;
      return jsonResponse(txOut.result, 200);
    } catch (err) {
      return jsonResponse(
        { ok: false, error: err?.message || 'REVERSAL_TX_FAILED' },
        err?.status || 502
      );
    }
  }

  /* ===== 8. save_loyalty_config / save_config ===== */
  if (rawAction === 'save_loyalty_config' || rawAction === 'save_config') {
    if (!actor.isSuperAdmin) {
      return jsonResponse({ ok: false, error: 'SUPER_ADMIN_REQUIRED' }, 403);
    }
    const normalized = normalizeLoyaltyConfig(body.config || body);
    const payload = {
      ...normalized,
      updatedBy: actor.email,
      updatedAt: nowIso
    };
    const res = await fsPatchDoc(fsBase, 'portal_loyalty_config/default', payload, saToken, fetcher, { merge: false });
    if (!res.ok) return jsonResponse({ ok: false, error: 'CONFIG_WRITE_FAILED' }, 502);
    return jsonResponse({ ok: true, config: normalized });
  }

  /* ===== 9. approve_sales_reward ===== */
  if (rawAction === 'approve_sales_reward') {
    if (!actor.isSuperAdmin) {
      return jsonResponse({ ok: false, error: 'SUPER_ADMIN_REQUIRED' }, 403);
    }
    const rewardId = cleanDocId(body.rewardId);
    if (!rewardId) return jsonResponse({ ok: false, error: 'MISSING_REWARD_ID' }, 400);

    const srSnap = await fsGetDoc(fsBase, `portal_sales_rewards/${encodeURIComponent(rewardId)}`, saToken, fetcher).catch(() => null);
    if (!srSnap?.data) {
      return jsonResponse({ ok: false, error: 'REWARD_NOT_FOUND' }, 404);
    }
    const reward = srSnap.data;
    if (String(reward.status || '').toUpperCase() === 'REVERSED') {
      return jsonResponse({ ok: false, error: 'REWARD_REVERSED' }, 400);
    }

    const effectiveConfigured = reward.configured === true;
    const effectiveAmountVnd = Number(reward.amountVnd || 0);
    if (!effectiveConfigured || !Number.isFinite(effectiveAmountVnd) || effectiveAmountVnd <= 0) {
      return jsonResponse(
        {
          ok: false,
          error: 'SALES_REWARD_NOT_CONFIGURED',
          message: 'Mốc thưởng Sales chưa được SuperAdmin cấu hình mức chi (> 0đ). Không thể duyệt chi.'
        },
        400
      );
    }

    if (String(reward.status || '').toUpperCase() === 'APPROVED') {
      return jsonResponse({ ok: true, idempotent: true, rewardId, reward });
    }

    const patch = {
      status: 'APPROVED',
      approvedBy: actor.email,
      approvedAt: nowIso,
      note: String(body.note || reward.note || '').trim().slice(0, 300),
      updatedAt: nowIso
    };
    const res = await fsPatchDoc(fsBase, `portal_sales_rewards/${encodeURIComponent(rewardId)}`, patch, saToken, fetcher, { merge: true });
    if (!res.ok) return jsonResponse({ ok: false, error: 'REWARD_APPROVE_FAILED' }, 502);
    return jsonResponse({ ok: true, idempotent: false, rewardId, reward: { ...reward, ...patch } });
  }

  /* ===== 10. provision_roleplay_ctvadmin / mint_roleplay_token / roleplay_ctv_admin ===== */
  if (
    rawAction === 'provision_roleplay_ctvadmin'
    || rawAction === 'mint_roleplay_token'
    || rawAction === 'roleplay_ctv_admin'
  ) {
    if (!actor.isSuperAdmin) {
      return jsonResponse({ ok: false, error: 'SUPER_ADMIN_REQUIRED' }, 403);
    }

    const roleplayClaims = {
      role: 'ctv',
      ctvAccess: true,
      ctvApproved: true,
      approvalStatus: 'APPROVED',
      isTestCtvAdmin: true,
      staffCode: DEFAULT_FOUNDER_STAFF_CODE,
      email: ROLEPLAY_CTV_EMAIL
    };

    // Upsert real IdentityToolkit user for localId: 'ctv_roleplay_admin'
    const idpBase = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(projectId)}`;
    const lookupRes = await fetcher(`${idpBase}/accounts:lookup`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${saToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ localId: [ROLEPLAY_CTV_UID] })
    }).catch(() => null);
    const lookupJson = lookupRes && lookupRes.ok ? await lookupRes.json().catch(() => null) : null;
    const userExists = Boolean(lookupJson?.users?.some((u) => u && u.localId === ROLEPLAY_CTV_UID));

    if (!userExists) {
      await fetcher(`${idpBase}/accounts`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${saToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          localId: ROLEPLAY_CTV_UID,
          email: ROLEPLAY_CTV_EMAIL,
          emailVerified: true,
          displayName: 'CTVAdmin (Chế độ Kiểm thử)'
        })
      }).catch(() => null);
    }

    await fetcher(`${idpBase}/accounts:update`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${saToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        localId: ROLEPLAY_CTV_UID,
        email: ROLEPLAY_CTV_EMAIL,
        displayName: 'CTVAdmin (Chế độ Kiểm thử)',
        customAttributes: JSON.stringify(roleplayClaims)
      })
    }).catch(() => null);

    // Ensure portal_ctv_accounts/ctv_roleplay_admin exists with isTestCtvAdmin: true
    await fsPatchDoc(
      fsBase,
      `portal_ctv_accounts/${encodeURIComponent(ROLEPLAY_CTV_UID)}`,
      {
        uid: ROLEPLAY_CTV_UID,
        email: ROLEPLAY_CTV_EMAIL,
        fullName: 'CTVAdmin (Chế độ Kiểm thử)',
        phone: '0969024222',
        staffCode: DEFAULT_FOUNDER_STAFF_CODE,
        approvalStatus: 'APPROVED',
        ctvApproved: true,
        referredBySalesCode: DEFAULT_FOUNDER_STAFF_CODE,
        referredBySalesEmail: SUPER_ADMIN_EMAIL,
        referredBySalesName: 'Mai Khánh Linh',
        assignedSalesCode: DEFAULT_FOUNDER_STAFF_CODE,
        assignedSalesEmail: SUPER_ADMIN_EMAIL,
        assignedSalesName: 'Mai Khánh Linh',
        isTestCtvAdmin: true,
        updatedAt: nowIso
      },
      saToken,
      fetcher,
      { merge: true }
    );

    // Ensure portal_ctv_rewards/ctv_roleplay_admin exists without wiping test points
    const rwSnap = await fsGetDoc(fsBase, `portal_ctv_rewards/${encodeURIComponent(ROLEPLAY_CTV_UID)}`, saToken, fetcher).catch(() => null);
    if (!rwSnap) {
      await fsPatchDoc(
        fsBase,
        `portal_ctv_rewards/${encodeURIComponent(ROLEPLAY_CTV_UID)}`,
        {
          uid: ROLEPLAY_CTV_UID,
          email: ROLEPLAY_CTV_EMAIL,
          fullName: 'CTVAdmin (Chế độ Kiểm thử)',
          usablePoints: 0,
          tierPoints: 0,
          pointDebt: 0,
          lifetimeEarnedPoints: 0,
          lifetimeReversedPoints: 0,
          completedOrdersCount: 0,
          totalRoomNights: 0,
          tierKey: 'SILVER',
          tierLabel: 'Hạng Bạc',
          recentLedger: [],
          recentNotifications: [],
          notificationsReadBeforeIso: '',
          isTestCtvAdmin: true,
          createdAt: nowIso,
          updatedAt: nowIso
        },
        saToken,
        fetcher,
        { merge: false, currentExists: false }
      ).catch(() => null);
    }

    const customToken = await mintFirebaseCustomToken(env, ROLEPLAY_CTV_UID, roleplayClaims);
    const rpSecret = String(env.SESSION_HMAC_SECRET || env.FB_SA_PRIVATE_KEY);
    const nowSec = Math.floor(nowMs / 1000);
    const rpNonce = await signHmacToken(
      {
        typ: 'roleplay_nonce',
        uid: ROLEPLAY_CTV_UID,
        email: ROLEPLAY_CTV_EMAIL,
        isTestCtvAdmin: true,
        iat: nowSec,
        exp: nowSec + 180
      },
      rpSecret
    );

    // STRICT INV-3: ZERO Set-Cookie headers!
    return jsonResponse(
      {
        ok: true,
        uid: ROLEPLAY_CTV_UID,
        email: ROLEPLAY_CTV_EMAIL,
        isTestCtvAdmin: true,
        staffCode: DEFAULT_FOUNDER_STAFF_CODE,
        customToken,
        rpNonce,
        ...(env.CTV_VAULT_KEY ? { vaultKey: env.CTV_VAULT_KEY } : {})
      },
      200
    );
  }

  return jsonResponse({ ok: false, error: 'UNKNOWN_ACTION', action: rawAction }, 400);
}
