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
  jsonResponse,
  hmacSha256HexEdge,
  timingSafeEqualStr
} from '../_lib/edgeAuth.js';
import {
  runFirestoreTransaction as runOpsFirestoreTransaction,
  fsDocName as opsFsDocName,
  appendOpsAuditInTx
} from '../_lib/opsFirestore.js';
import {
  maturePendingLoyaltyInTx,
  adjustCtvLoyaltyDeltaInTx,
  isOrderCheckedOutVn,
  getVnTodayIso,
  buildPilotIsolatedDocId
} from '../_lib/loyaltyCore.js';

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
        minPoints: Math.max(0, Math.floor(Number(t.minPoints) || 0)),
        configured: String(t.key).trim().toUpperCase() === 'SILVER' ? true : t.configured !== false
      }))
      .sort((a, b) => a.minPoints - b.minPoints);
    if (cleaned.length) tiers = cleaned;
  }
  tiers = tiers.map((t) => ({ ...t, configured: t.key === 'SILVER' ? true : t.configured !== false }));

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
    configVersion: Math.max(0, Math.floor(Number(src.configVersion) || 0)),
    effectiveFrom: /^\d{4}-\d{2}-\d{2}/.test(String(src.effectiveFrom || '')) ? String(src.effectiveFrom).slice(0, 10) : '',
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
  // v6.8.13: tiers flagged configured:false ("Chưa cấu hình") never auto-upgrade a CTV.
  const sorted = [...cfg.tiers]
    .filter((t) => t.key === 'SILVER' || t.configured !== false)
    .sort((a, b) => a.minPoints - b.minPoints);
  let active = sorted[0] || { key: 'SILVER', label: 'Hạng Bạc', minPoints: 0 };
  for (const t of sorted) {
    if (pts >= t.minPoints) active = t;
  }
  const nextTier = sorted.find((t) => t.minPoints > active.minPoints) || null;
  const unconfiguredTiers = cfg.tiers
    .filter((t) => t.key !== 'SILVER' && t.configured === false)
    .map((t) => ({ key: t.key, label: t.label, configured: false, statusLabel: 'Chưa cấu hình' }));
  return {
    ...active,
    nextTier,
    pointsToNextTier: nextTier ? Math.max(0, nextTier.minPoints - pts) : 0,
    unconfiguredTiers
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
  const pendingPoints = Math.max(0, Number(rewardsDoc?.pendingPoints || 0));
  return {
    usablePoints,
    pendingPoints,
    tierPoints,
    pointDebt,
    usableValueVnd: usablePoints * cfg.pointValueVnd,
    pointValueVnd: cfg.pointValueVnd,
    pointsPerRoomNight: cfg.pointsPerRoomNight,
    tierKey: tier.key,
    tierLabel: tier.label,
    nextTier: tier.nextTier,
    pointsToNextTier: tier.pointsToNextTier,
    unconfiguredTiers: tier.unconfiguredTiers,
    tiers: cfg.tiers.map((t) => ({
      key: t.key,
      label: t.label,
      minPoints: t.minPoints,
      configured: t.configured !== false,
      statusLabel: t.configured === false ? 'Chưa cấu hình' : ''
    })),
    configVersion: cfg.configVersion,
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

/* ===== v6.8.13 (#5 & #9): Pending/Mature engine, RBAC 3 tiers, Loyalty Board helpers ===== */
const LOOKUP_COLLECTION = 'ops_lookup_index';
const OPS_ORDERS_COLLECTION = 'ops_orders';
const LOYALTY_PENDING_KIND = 'loyalty_pending';
const LOYALTY_ADJUSTMENT_KIND = 'loyalty_adjustment';
export const MAX_MATURE_BATCH_PER_CALL = 10;
const GAS_WEBHOOK_MAX_SKEW_SEC = 300;
const BOARD_MAX_ROWS = 200;

const FOUNDER_ADMIN_ROLES = new Set(['founder', 'super_admin', 'admin', 'owner']);
const MANAGER_ROLES = new Set(['manager', 'ops_manager', 'agm', 'director', 'team_lead']);
const ALL_BRANCH_ROLES = new Set(['agm', 'director']);

/**
 * Read-through, write-coalescing tx proxy: loyaltyCore helpers may touch the same document more than once
 * (credit then mature on portal_ctv_rewards). Without coalescing the 2nd write would clobber the 1st with stale data.
 */
function createCoalescingTx(rawTx, env) {
  const readCache = new Map();
  const pendingWrites = new Map();
  return {
    id: rawTx.id,
    async batchGet(docNames = []) {
      const missing = [];
      const seen = new Set();
      for (const dn of docNames) {
        if (!dn || readCache.has(dn) || seen.has(dn)) continue;
        seen.add(dn);
        missing.push(dn);
      }
      if (missing.length) {
        const fetched = await rawTx.batchGet(missing);
        for (const dn of missing) readCache.set(dn, fetched.get(dn) || { exists: false, data: null, updateTime: '' });
      }
      const out = new Map();
      for (const dn of docNames) {
        const snap = readCache.get(dn);
        out.set(dn, snap ? { ...snap, data: snap.data ? { ...snap.data } : null } : { exists: false, data: null, updateTime: '' });
      }
      return out;
    },
    set(collection, docId, dataObj, opts = {}) {
      const dn = opsFsDocName(env, collection, docId);
      const prev = readCache.get(dn);
      const prevData = prev?.exists && prev.data ? prev.data : {};
      const updateMask = Array.isArray(opts?.updateMask) && opts.updateMask.length ? opts.updateMask : null;
      readCache.set(dn, { exists: true, data: updateMask ? { ...prevData, ...dataObj } : { ...dataObj }, updateTime: prev?.updateTime || '' });
      const prevPending = pendingWrites.get(dn);
      if (prevPending && updateMask && prevPending.updateMask) {
        pendingWrites.set(dn, { collection, docId, dataObj: { ...prevPending.dataObj, ...dataObj }, updateMask: Array.from(new Set([...prevPending.updateMask, ...updateMask])) });
      } else if (prevPending && updateMask && !prevPending.updateMask) {
        pendingWrites.set(dn, { collection, docId, dataObj: { ...prevPending.dataObj, ...dataObj }, updateMask: null });
      } else {
        pendingWrites.set(dn, { collection, docId, dataObj: { ...dataObj }, updateMask });
      }
    },
    flush() {
      for (const op of pendingWrites.values()) {
        rawTx.set(op.collection, op.docId, op.dataObj, op.updateMask ? { updateMask: op.updateMask } : {});
      }
      pendingWrites.clear();
    }
  };
}

function foldText(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim();
}

/**
 * RBAC 3 tiers for the Loyalty board: sales (self scope) -> manager (branch scope) -> founder_admin (all).
 * Accountants may VIEW everything (read-only). Pilot persona header (SuperAdmin only) can down-scope the view.
 */
export function resolveLoyaltyRbac(actor, personaRaw = '') {
  const staffRole = String(actor?.staffRole || '').trim().toLowerCase();
  let role = 'none';
  let readOnly = false;
  if (actor?.isSuperAdmin || FOUNDER_ADMIN_ROLES.has(staffRole)) role = 'founder_admin';
  else if (MANAGER_ROLES.has(staffRole)) role = 'manager';
  else if (staffRole === 'accountant' || staffRole === 'ops_accountant') role = 'accountant';
  else if (actor?.isAdmin) role = 'sales';

  const persona = String(personaRaw || '').trim().toLowerCase();
  if (persona && actor?.isSuperAdmin) {
    if (persona === 'sales') role = 'sales';
    else if (persona === 'manager') role = 'manager';
    else if (persona === 'accountant') { role = 'accountant'; readOnly = true; }
    else if (persona === 'founder') { role = 'founder_admin'; readOnly = true; }
    else if (persona === 'ctv') role = 'none';
    else if (persona === 'operator' || persona === 'product') role = 'sales';
  }

  const adminDoc = actor?.adminDoc && typeof actor.adminDoc === 'object' ? actor.adminDoc : {};
  const branchKeys = new Set(
    [adminDoc.branch, adminDoc.branchCode, adminDoc.office]
      .map((b) => foldText(b))
      .filter(Boolean)
  );
  const allBranches = role === 'founder_admin'
    || role === 'accountant'
    || ALL_BRANCH_ROLES.has(staffRole)
    || adminDoc.canViewAllBranches === true
    || adminDoc.permissions?.ops_view_all_branches === true;
  const scope = role === 'founder_admin' || role === 'accountant' || (role === 'manager' && allBranches)
    ? 'all'
    : (role === 'manager' ? 'branch' : (role === 'sales' ? 'self' : 'none'));

  const labels = {
    founder_admin: 'Founder / Admin',
    manager: 'Quản lý chi nhánh',
    accountant: 'Kế toán (chỉ xem)',
    sales: 'Sales',
    none: 'Không có quyền'
  };
  return {
    role,
    label: labels[role] || labels.none,
    scope,
    readOnly,
    branchKeys,
    email: String(actor?.email || '').toLowerCase(),
    canView: role !== 'none',
    canPropose: !readOnly && (role === 'manager' || role === 'founder_admin'),
    canApprove: !readOnly && role === 'founder_admin',
    canReassignPreLock: !readOnly && (role === 'sales' || role === 'manager' || role === 'founder_admin'),
    canReassignPostLock: !readOnly && role === 'founder_admin',
    canSaveConfig: !readOnly && role === 'founder_admin'
  };
}

function orderSalesEmails(order) {
  return [order?.salesEmail, order?.assignedSalesEmail, order?.claimedBySalesEmail, order?.createdByEmail, order?.referredBySalesEmail]
    .map((e) => String(e || '').trim().toLowerCase())
    .filter(Boolean);
}

function isOrderInRbacScope(order, rbac) {
  if (!rbac?.canView) return false;
  if (rbac.scope === 'all') return true;
  if (rbac.scope === 'self') return orderSalesEmails(order).includes(rbac.email);
  if (rbac.scope === 'branch') {
    const keys = [order?.branchCode, order?.branch].map((b) => foldText(b)).filter(Boolean);
    if (keys.some((k) => rbac.branchKeys.has(k))) return true;
    return orderSalesEmails(order).includes(rbac.email);
  }
  return false;
}

function isAccountInRbacScope(account, rbac) {
  if (!rbac?.canView) return false;
  if (rbac.scope === 'all') return true;
  const emails = [account?.assignedSalesEmail, account?.referredBySalesEmail, account?.beneficiarySalesEmail]
    .map((e) => String(e || '').trim().toLowerCase())
    .filter(Boolean);
  if (rbac.scope === 'self') return emails.includes(rbac.email);
  if (rbac.scope === 'branch') {
    const keys = [account?.branchCode, account?.branch].map((b) => foldText(b)).filter(Boolean);
    if (keys.some((k) => rbac.branchKeys.has(k))) return true;
    return emails.includes(rbac.email);
  }
  return false;
}

function stripPilotPrefix(id) {
  const s = String(id || '');
  return s.startsWith('pilot__') ? s.slice('pilot__'.length) : s;
}

function hasVerifiedCtvUid(uid) {
  const u = cleanDocId(uid);
  return Boolean(u && !u.startsWith('ctv_code_'));
}

function pickOrderRoomNights(order) {
  return Math.max(0, Math.floor(Number(order?.totalRoomNights ?? order?.verifiedRoomNights) || 0));
}

function classifyLoyaltyOrderStatus(order, nowMs) {
  if (!hasVerifiedCtvUid(order?.ctvUid)) return 'unassigned';
  const st = String(order?.loyaltySyncState || 'NONE').toUpperCase();
  const rn = pickOrderRoomNights(order);
  const crn = Math.max(0, Math.floor(Number(order?.creditedRoomNights) || 0));
  if (st === 'ADJUSTMENT_PENDING' || st === 'REVERSAL_PENDING_REVIEW' || (st === 'CREDITED' && rn !== crn && rn > 0)) {
    return 'needs_adjustment';
  }
  if (st === 'CREDITED') return 'credited';
  if (st === 'PENDING_CREDIT') {
    const co = String(order?.checkOut || '').slice(0, 10);
    if (order?.loyaltyAwaitCheckout === true || (co && !isOrderCheckedOutVn(co, nowMs))) return 'pending_checkout';
    return 'pending_credit';
  }
  return 'none';
}

async function fsQueryEquals(fsBase, collectionId, filters, saToken, fetcher, limit = 100) {
  const fieldFilters = filters.map((f) => ({
    fieldFilter: { field: { fieldPath: f.field }, op: 'EQUAL', value: toFirestoreValue(f.value) }
  }));
  try {
    const res = await fetcher(`${fsBase}:runQuery`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${saToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId }],
          where: fieldFilters.length === 1 ? fieldFilters[0] : { compositeFilter: { op: 'AND', filters: fieldFilters } },
          limit
        }
      })
    });
    if (res && res.ok) {
      const rows = await res.json().catch(() => null);
      if (Array.isArray(rows)) {
        return rows
          .filter((r) => r && r.document)
          .map((r) => ({
            id: String(r.document.name || '').split('/').pop() || '',
            data: parseFirestoreDoc(r.document) || {},
            updateTime: r.document.updateTime || null
          }));
      }
    }
  } catch { /* fall through to bounded list scan */ }
  const all = await fsListCollection(fsBase, collectionId, saToken, fetcher, 300);
  return all
    .filter((row) => filters.every((f) => String(row.data?.[f.field] ?? '') === String(f.value)))
    .slice(0, limit);
}

/**
 * Promote ONE queued pending-loyalty item (checked-out) into usablePoints in a single ACID tx (idempotent).
 */
async function matureOnePendingItem({ env, saToken, fetcher, item, tiers, actorEmail, nowMs }) {
  const nowIso = new Date(nowMs).toISOString();
  return runOpsFirestoreTransaction(env, saToken, async (rawTx) => {
    const tx = createCoalescingTx(rawTx, env);
    const idxName = opsFsDocName(env, LOOKUP_COLLECTION, item.id);
    const ordNameFirst = opsFsDocName(env, OPS_ORDERS_COLLECTION, String(item.data?.orderCode || '').trim().toUpperCase() || '_none_');
    const firstMap = await tx.batchGet([idxName, ordNameFirst]);
    const snap = firstMap.get(idxName);
    if (!snap?.exists || snap.data?.status !== 'PENDING_CHECKOUT') {
      return { matured: false, reason: 'NOT_PENDING' };
    }
    // The order's current check-out date is authoritative (order edits may move it after the item was queued).
    const orderCo = String(firstMap.get(ordNameFirst)?.data?.checkOut || '').slice(0, 10);
    const effectiveCo = /^\d{4}-\d{2}-\d{2}$/.test(orderCo) ? orderCo : String(snap.data.checkOut || '').slice(0, 10);
    if (effectiveCo !== String(snap.data.checkOut || '').slice(0, 10)) {
      if (!isOrderCheckedOutVn(effectiveCo, nowMs)) {
        tx.set(LOOKUP_COLLECTION, item.id, { ...snap.data, checkOut: effectiveCo, updatedAt: nowIso });
        tx.flush();
        return { matured: false, reason: 'CHECKOUT_RESCHEDULED' };
      }
    }
    const res = await maturePendingLoyaltyInTx(tx, env, {
      pendingDoc: { ...snap.data, checkOut: effectiveCo, indexId: item.id },
      tiers,
      actorEmail,
      nowMs,
      allowPilotIsolated: true
    });
    if (res.reason) return res;
    const orderCode = String(snap.data.orderCode || '').trim().toUpperCase();
    if (orderCode) {
      const ordName = opsFsDocName(env, OPS_ORDERS_COLLECTION, orderCode);
      const ordSnap = (await tx.batchGet([ordName])).get(ordName);
      if (ordSnap?.exists) {
        tx.set(OPS_ORDERS_COLLECTION, orderCode, {
          loyaltySyncState: 'CREDITED',
          loyaltyAwaitCheckout: false,
          loyaltyPendingPoints: 0,
          creditedRoomNights: Math.max(0, Math.floor(Number(snap.data.roomNights) || 0)),
          loyaltyCreditedAt: nowIso,
          updatedAt: nowIso
        }, { updateMask: ['loyaltySyncState', 'loyaltyAwaitCheckout', 'loyaltyPendingPoints', 'creditedRoomNights', 'loyaltyCreditedAt', 'updatedAt'] });
      }
    }
    tx.flush();
    return { ...res, matured: true };
  }, { fetcher });
}

/**
 * Mature a bounded list of pending items (<= MAX_MATURE_BATCH_PER_CALL) sequentially. Never throws.
 */
async function matureBoundedPendingItems({ env, saToken, fetcher, items, tiers, actorEmail, nowMs, limit = MAX_MATURE_BATCH_PER_CALL }) {
  const cap = Math.max(1, Math.min(MAX_MATURE_BATCH_PER_CALL, Math.floor(Number(limit) || MAX_MATURE_BATCH_PER_CALL)));
  const due = items
    .filter((it) => it?.data?.status === 'PENDING_CHECKOUT' && isOrderCheckedOutVn(it.data.checkOut, nowMs))
    .sort((a, b) => String(a.data.checkOut || '').localeCompare(String(b.data.checkOut || '')));
  const batch = due.slice(0, cap);
  const maturedOrders = [];
  const errors = [];
  for (const item of batch) {
    try {
      const out = await matureOnePendingItem({ env, saToken, fetcher, item, tiers, actorEmail, nowMs });
      if (out?.matured) {
        maturedOrders.push({
          orderCode: String(item.data.orderCode || ''),
          ctvUid: String(item.data.ctvUid || ''),
          dataEnv: item.data.dataEnv === 'pilot' ? 'pilot' : 'live',
          pendingPoints: Math.max(0, Number(item.data.pendingPoints) || 0)
        });
      }
    } catch (err) {
      errors.push({ indexId: item.id, error: err?.message || 'MATURE_FAILED' });
    }
  }
  return {
    scanned: items.length,
    due: due.length,
    matured: maturedOrders.length,
    maturedOrders,
    remaining: Math.max(0, due.length - batch.length),
    errors
  };
}

/**
 * Best-effort lazy mature for one CTV: only called when rewards.pendingPoints > 0. Returns true when state changed.
 */
async function lazyMatureForCtv({ env, fsBase, saToken, fetcher, uid, tiers, nowMs }) {
  try {
    const items = await fsQueryEquals(fsBase, LOOKUP_COLLECTION, [{ field: 'ctvUid', value: uid }], saToken, fetcher, 50);
    const pend = items.filter((it) => it.data?.kind === LOYALTY_PENDING_KIND && it.data?.dataEnv !== 'pilot');
    if (!pend.length) return { changed: false, pendingItems: [] };
    const out = await matureBoundedPendingItems({
      env, saToken, fetcher, items: pend, tiers, actorEmail: 'system:lazy_mature', nowMs, limit: 5
    });
    return { changed: out.matured > 0, pendingItems: pend, result: out };
  } catch {
    return { changed: false, pendingItems: [] };
  }
}

function summarizePendingItems(items, nowMs) {
  return (items || [])
    .filter((it) => it?.data?.kind === LOYALTY_PENDING_KIND)
    .map((it) => ({
      orderCode: String(it.data.orderCode || ''),
      checkOut: String(it.data.checkOut || '').slice(0, 10),
      roomNights: Math.max(0, Number(it.data.roomNights) || 0),
      pendingPoints: Math.max(0, Number(it.data.pendingPoints) || 0),
      sourceChannel: it.data.sourceChannel === 'zalo' ? 'zalo' : 'web',
      status: String(it.data.status || ''),
      due: isOrderCheckedOutVn(it.data.checkOut, nowMs),
      createdAt: String(it.data.createdAt || '')
    }))
    .sort((a, b) => String(b.checkOut).localeCompare(String(a.checkOut)))
    .slice(0, 30);
}

function sanitizeReason(raw, max = 300) {
  return String(raw ?? '').replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function resolveLoyaltyDataEnv(raw) {
  return String(raw || '').trim().toLowerCase() === 'pilot' ? 'pilot' : 'live';
}

function appendLoyaltyAuditInTx(tx, { actor, action, entityId, dataEnv, detail }) {
  appendOpsAuditInTx(tx, {
    actor: { email: actor.email, name: actor.email, staffRole: actor.staffRole },
    action,
    entityType: 'loyalty',
    entityId: String(entityId || '').slice(0, 64),
    dataEnv,
    detail
  });
}

/**
 * Move an order's loyalty (queued pending OR already credited) from its current CTV to a new CTV inside one tx.
 * Throws 409 ORDER_LOYALTY_BUSY when the order is in grace/adjustment states (must be resolved in /api/ops-reconcile first).
 */
async function applyOrderCtvReassignInTx(tx, env, { order, newCtvUid, newAccount, actor, reason, dataEnv, tiers, pointsPerRoomNight, nowIso }) {
  const orderCode = String(order.orderCode || '').trim().toUpperCase();
  const oldUid = hasVerifiedCtvUid(order.ctvUid) ? cleanDocId(order.ctvUid) : '';
  const state = String(order.loyaltySyncState || 'NONE').toUpperCase();
  if (state === 'ADJUSTMENT_PENDING' || state === 'REVERSAL_PENDING_REVIEW') {
    throw Object.assign(new Error('ORDER_LOYALTY_BUSY'), { status: 409 });
  }
  const key = cleanDocId(order.canonicalLoyaltyKey || order.sourceCtvRequestId || orderCode);
  const envTag = dataEnv === 'pilot' ? 'pilot' : 'live';
  const moved = { mode: 'ORDER_ONLY', points: 0 };

  if (oldUid && oldUid !== newCtvUid) {
    if (state === 'PENDING_CREDIT' && order.loyaltyAwaitCheckout === true) {
      const pendId = cleanDocId(`loyalty_pending__${envTag}__${key}`);
      const pendName = opsFsDocName(env, LOOKUP_COLLECTION, pendId);
      const oldRewardId = buildPilotIsolatedDocId(oldUid, envTag);
      const newRewardId = buildPilotIsolatedDocId(newCtvUid, envTag);
      const oldRewName = opsFsDocName(env, 'portal_ctv_rewards', oldRewardId);
      const newRewName = opsFsDocName(env, 'portal_ctv_rewards', newRewardId);
      const snap = await tx.batchGet([pendName, oldRewName, newRewName]);
      const pend = snap.get(pendName);
      if (pend?.exists && pend.data?.status === 'PENDING_CHECKOUT') {
        const pts = Math.max(0, Number(pend.data.pendingPoints) || 0);
        const oldRew = snap.get(oldRewName)?.data || {};
        const newRew = snap.get(newRewName)?.data || {};
        tx.set('portal_ctv_rewards', oldRewardId, { ...oldRew, pendingPoints: Math.max(0, (Number(oldRew.pendingPoints) || 0) - pts), updatedAt: nowIso });
        tx.set('portal_ctv_rewards', newRewardId, {
          usablePoints: 0, tierPoints: 0, pointDebt: 0, tierKey: 'SILVER', tierLabel: 'Hạng Bạc',
          ...newRew,
          uid: newRew.uid || newCtvUid,
          ctvUid: newCtvUid,
          dataEnv: envTag,
          pendingPoints: Math.max(0, (Number(newRew.pendingPoints) || 0) + pts),
          updatedAt: nowIso
        });
        tx.set(LOOKUP_COLLECTION, pendId, {
          ...pend.data,
          ctvUid: newCtvUid,
          ctvShortCode: String(newAccount?.ctvShortCode || newAccount?.shortCode || ''),
          reassignedFrom: oldUid,
          reassignedBy: actor.email,
          updatedAt: nowIso
        });
        moved.mode = 'PENDING_MOVED';
        moved.points = pts;
      }
    } else if (state === 'CREDITED') {
      const nights = Math.max(0, Math.floor(Number(order.creditedRoomNights) || pickOrderRoomNights(order)));
      if (nights > 0) {
        const seqBase = Number(String(Date.now()).slice(-9));
        await adjustCtvLoyaltyDeltaInTx(tx, env, {
          ctvUid: oldUid, orderCode, sourceCtvRequestId: order.sourceCtvRequestId || '', adjSeq: seqBase,
          deltaNights: -nights, pointsPerRoomNight, tiers,
          reason: `Gắn lại ID CTV: ${reason}`, actorEmail: actor.email, dataEnv: envTag, allowPilotIsolated: envTag === 'pilot'
        });
        await adjustCtvLoyaltyDeltaInTx(tx, env, {
          ctvUid: newCtvUid, orderCode, sourceCtvRequestId: order.sourceCtvRequestId || '', adjSeq: seqBase,
          deltaNights: nights, pointsPerRoomNight, tiers,
          reason: `Nhận điểm do gắn lại ID CTV: ${reason}`, actorEmail: actor.email, dataEnv: envTag, allowPilotIsolated: envTag === 'pilot'
        });
        moved.mode = 'CREDITED_MOVED';
        moved.points = Math.round(nights * pointsPerRoomNight);
      }
    }
  }

  const patch = {
    ctvUid: newCtvUid,
    ctvShortCode: String(newAccount?.ctvShortCode || newAccount?.shortCode || ''),
    ctvName: String(newAccount?.fullName || ''),
    ctvAssignedBy: actor.email,
    ctvAssignedAt: nowIso,
    ctvReassignCount: Math.max(0, Math.floor(Number(order.ctvReassignCount) || 0)) + 1,
    ctvReassignReason: reason,
    updatedAt: nowIso
  };
  tx.set(OPS_ORDERS_COLLECTION, orderCode, patch, { updateMask: Object.keys(patch) });
  return { moved, previousCtvUid: oldUid };
}

function validateTiersForSave(tiers) {
  const configured = tiers.filter((t) => t.key === 'SILVER' || t.configured !== false);
  for (let i = 1; i < configured.length; i++) {
    if (configured[i].minPoints <= configured[i - 1].minPoints) return false;
  }
  return configured.every((t) => t.key === 'SILVER' || t.minPoints > 0);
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
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Roleplay-Tab, X-TT-Pilot-Persona, X-TT-Gas-Timestamp, X-TT-Gas-Signature',
        Vary: 'Origin'
      }
    : {};
  return new Response(null, { status: 204, headers });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;

  let rawBodyText = '';
  let body;
  try {
    rawBodyText = await request.text();
    body = JSON.parse(rawBodyText);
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

  // 0b. v6.8.13 (#5): GAS 00:30 VN drain webhook — HMAC (OPS_GAS_WEBHOOK_SECRET) is verified BEFORE any Bearer Firebase check.
  if (rawAction === 'gas_drain_matured_loyalty') {
    const gasSecret = String(env?.OPS_GAS_WEBHOOK_SECRET || '').trim();
    if (!gasSecret) {
      return jsonResponse({ ok: false, error: 'GAS_WEBHOOK_NOT_CONFIGURED' }, 503);
    }
    const tsRaw = String(request.headers.get('X-TT-Gas-Timestamp') || body.gasTimestamp || '').trim();
    const sigRaw = String(request.headers.get('X-TT-Gas-Signature') || body.gasSignature || '').trim().toLowerCase();
    const tsNum = Number(tsRaw);
    if (!tsRaw || !sigRaw || !Number.isFinite(tsNum) || tsNum <= 0) {
      return jsonResponse({ ok: false, error: 'INVALID_GAS_SIGNATURE' }, 401);
    }
    const tsSec = tsNum > 1e12 ? Math.floor(tsNum / 1000) : Math.floor(tsNum);
    const gasNowSec = Math.floor(Number(context.nowMs || Date.now()) / 1000);
    if (Math.abs(gasNowSec - tsSec) > GAS_WEBHOOK_MAX_SKEW_SEC) {
      return jsonResponse({ ok: false, error: 'STALE_GAS_TIMESTAMP' }, 401);
    }
    const expectedRawSig = String(await hmacSha256HexEdge(`${tsRaw}.${rawBodyText}`, gasSecret)).toLowerCase();
    const expectedActionSig = String(await hmacSha256HexEdge(`gas_drain_matured_loyalty|${tsRaw}`, gasSecret)).toLowerCase();
    if (!timingSafeEqualStr(sigRaw, expectedRawSig) && !timingSafeEqualStr(sigRaw, expectedActionSig)) {
      return jsonResponse({ ok: false, error: 'INVALID_GAS_SIGNATURE' }, 401);
    }
    if (!env?.FB_SA_CLIENT_EMAIL || !env?.FB_SA_PRIVATE_KEY) {
      return jsonResponse({ ok: false, error: 'EDGE_SA_NOT_CONFIGURED' }, 503);
    }
    const gasProjectId = String(env?.FIREBASE_PROJECT_ID || env?.FB_PROJECT_ID || 'timestravelctv');
    const gasFsBase = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(gasProjectId)}/databases/(default)/documents`;
    let gasSaToken;
    try {
      gasSaToken = await getCachedGoogleSaAccessToken(
        env,
        'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/identitytoolkit',
        fetcher
      );
    } catch {
      return jsonResponse({ ok: false, error: 'UPSTREAM_AUTH_FAILED' }, 503);
    }
    const gasNowMs = Number(context.nowMs || Date.now());
    let gasConfig = normalizeLoyaltyConfig(DEFAULT_LOYALTY_CONFIG);
    try {
      const cfgSnap = await fsGetDoc(gasFsBase, 'portal_loyalty_config/default', gasSaToken, fetcher);
      gasConfig = normalizeLoyaltyConfig(cfgSnap?.data);
    } catch { /* default config */ }
    const gasEnvRaw = String(body.dataEnv || 'live').trim().toLowerCase();
    const pendingAll = await fsQueryEquals(
      gasFsBase,
      LOOKUP_COLLECTION,
      [{ field: 'kind', value: LOYALTY_PENDING_KIND }, { field: 'status', value: 'PENDING_CHECKOUT' }],
      gasSaToken,
      fetcher,
      300
    ).catch(() => []);
    const gasItems = pendingAll.filter((it) => gasEnvRaw === 'all' || (it.data?.dataEnv === 'pilot' ? 'pilot' : 'live') === (gasEnvRaw === 'pilot' ? 'pilot' : 'live'));
    const gasOut = await matureBoundedPendingItems({
      env,
      saToken: gasSaToken,
      fetcher,
      items: gasItems,
      tiers: gasConfig.tiers,
      actorEmail: 'system:gas_drain_matured_loyalty',
      nowMs: gasNowMs,
      limit: body.limit
    });
    return jsonResponse({
      ok: true,
      source: 'gas_drain_matured_loyalty',
      vnToday: getVnTodayIso(gasNowMs),
      ...gasOut,
      needsDrain: gasOut.remaining > 0
    });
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
    let rewardsDoc = rwSnap?.data || null;
    // v6.8.13 (#5): Lazy-Mature 0 dong — only when this CTV has pending points (0 extra subrequests otherwise).
    if (rewardsDoc && Number(rewardsDoc.pendingPoints) > 0) {
      const lazy = await lazyMatureForCtv({ env, fsBase, saToken, fetcher, uid: targetUid, tiers: config.tiers, nowMs });
      if (lazy.changed) {
        const fresh = await fsGetDoc(fsBase, `portal_ctv_rewards/${encodeURIComponent(targetUid)}`, saToken, fetcher).catch(() => null);
        if (fresh?.data) rewardsDoc = fresh.data;
      }
    }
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
    let rewardsDoc = rwSnap?.data || null;
    let pendingItems = [];
    if (rewardsDoc && Number(rewardsDoc.pendingPoints) > 0) {
      const lazy = await lazyMatureForCtv({ env, fsBase, saToken, fetcher, uid: targetUid, tiers: config.tiers, nowMs });
      const maturedCodes = new Set((lazy.result?.maturedOrders || []).map((m) => m.orderCode));
      pendingItems = summarizePendingItems(
        (lazy.pendingItems || []).filter((it) => !maturedCodes.has(String(it.data?.orderCode || ''))),
        nowMs
      ).filter((it) => it.status === 'PENDING_CHECKOUT');
      if (lazy.changed) {
        const fresh = await fsGetDoc(fsBase, `portal_ctv_rewards/${encodeURIComponent(targetUid)}`, saToken, fetcher).catch(() => null);
        if (fresh?.data) rewardsDoc = fresh.data;
      }
    }
    const summary = buildRewardsSummary(rewardsDoc, config);
    const recentLedger = Array.isArray(rewardsDoc?.recentLedger) ? rewardsDoc.recentLedger.slice(0, 20) : [];
    const recentNotifications = Array.isArray(rewardsDoc?.recentNotifications) ? rewardsDoc.recentNotifications.slice(0, 15) : [];
    // Per-order history of this CTV only (Live ledger entries; no NET price / wallet data is ever exposed).
    let orderHistory = [];
    if (!String(targetUid).startsWith('ctv_code_')) {
      const ledgerRows = await fsQueryEquals(fsBase, 'portal_loyalty_ledger', [{ field: 'ctvUid', value: targetUid }], saToken, fetcher, 40).catch(() => []);
      orderHistory = ledgerRows
        .filter((r) => r.data?.dataEnv !== 'pilot')
        .map((r) => {
          const d = r.data || {};
          const isRev = /REVERSAL/i.test(String(d.type || ''));
          const pts = d.pointsDelta !== undefined
            ? Number(d.pointsDelta)
            : (isRev ? -Math.abs(Number(d.reversedPoints || 0)) : Number(d.earnedPoints || 0));
          return {
            entryId: String(d.entryId || d.ledgerId || r.id),
            orderCode: String(d.orderCode || ''),
            type: String(d.type || 'CREDIT'),
            roomNights: Number(d.roomNights ?? d.verifiedRoomNights ?? 0) || 0,
            pointsDelta: Number.isFinite(pts) ? pts : 0,
            sourceChannel: d.sourceChannel === 'zalo' ? 'zalo' : (d.sourceChannel === 'web' ? 'web' : ''),
            note: String(d.reason || d.note || ''),
            createdAt: String(d.createdAt || '')
          };
        })
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
        .slice(0, 30);
    }
    return jsonResponse({
      ok: true,
      uid: targetUid,
      summary,
      account: accSnap?.data || null,
      pendingItems,
      orderHistory,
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
    const cfgRbac = resolveLoyaltyRbac(actor, request.headers.get('X-TT-Pilot-Persona') || '');
    if (cfgRbac.role !== 'founder_admin') {
      return jsonResponse({ ok: false, error: 'FOUNDER_ADMIN_ONLY', message: 'Chỉ Founder/Admin được lưu cấu hình hạng.' }, 403);
    }
    if (cfgRbac.readOnly) {
      return jsonResponse({ ok: false, error: 'PERSONA_PREVIEW_READ_ONLY' }, 403);
    }
    const normalized = normalizeLoyaltyConfig(body.config || body);
    if (!validateTiersForSave(normalized.tiers)) {
      return jsonResponse({ ok: false, error: 'INVALID_TIER_THRESHOLDS', message: 'Ngưỡng điểm các hạng đã cấu hình phải tăng dần và lớn hơn 0.' }, 400);
    }
    const prevCfg = await readConfig();
    const nextVersion = Math.max(0, Number(prevCfg.configVersion) || 0) + 1;
    const rawEffective = String((body.config && body.config.effectiveFrom) || body.effectiveFrom || '').trim();
    const effectiveFrom = /^\d{4}-\d{2}-\d{2}$/.test(rawEffective) ? rawEffective : getVnTodayIso(nowMs);
    const versioned = { ...normalized, configVersion: nextVersion, effectiveFrom };
    const payload = {
      ...versioned,
      updatedBy: actor.email,
      updatedAt: nowIso
    };
    const res = await fsPatchDoc(fsBase, 'portal_loyalty_config/default', payload, saToken, fetcher, { merge: false });
    if (!res.ok) return jsonResponse({ ok: false, error: 'CONFIG_WRITE_FAILED' }, 502);
    // Immutable version archive: past orders keep the config version they were closed under (non-retroactive).
    await fsPatchDoc(fsBase, `portal_loyalty_config/v${nextVersion}`, payload, saToken, fetcher, { merge: false }).catch(() => null);
    return jsonResponse({ ok: true, config: versioned, configVersion: nextVersion, effectiveFrom });
  }

  /* ===== 8b. v6.8.13 (#5/#9): drain_matured_loyalty (Manager/Admin manual "Chot diem den han") ===== */
  const personaHdr = request.headers.get('X-TT-Pilot-Persona') || '';
  const rbac = resolveLoyaltyRbac(actor, personaHdr);
  const denyReadOnlyPersona = () => jsonResponse(
    { ok: false, error: 'PERSONA_PREVIEW_READ_ONLY', message: 'Chế độ xem thử vai trò chỉ cho phép xem, không trao quyền ghi.' },
    403
  );

  if (rawAction === 'drain_matured_loyalty') {
    if (!rbac.canView) return jsonResponse({ ok: false, error: 'FORBIDDEN' }, 403);
    if (rbac.readOnly) return denyReadOnlyPersona();
    const dataEnv = resolveLoyaltyDataEnv(body.dataEnv);
    const config = await readConfig();
    const pendingAll = await fsQueryEquals(
      fsBase,
      LOOKUP_COLLECTION,
      [{ field: 'kind', value: LOYALTY_PENDING_KIND }, { field: 'status', value: 'PENDING_CHECKOUT' }],
      saToken,
      fetcher,
      300
    ).catch(() => []);
    const envItems = pendingAll.filter((it) => (it.data?.dataEnv === 'pilot' ? 'pilot' : 'live') === dataEnv);
    const out = await matureBoundedPendingItems({
      env, saToken, fetcher, items: envItems, tiers: config.tiers, actorEmail: actor.email, nowMs, limit: body.limit
    });
    return jsonResponse({ ok: true, dataEnv, ...out, needsDrain: out.remaining > 0 });
  }

  /* ===== 8c. v6.8.13 (#9): ops_loyalty_board (RBAC 3 tiers: Sales self / Manager branch / Founder-Admin all) ===== */
  if (rawAction === 'ops_loyalty_board') {
    if (!rbac.canView) {
      return jsonResponse({ ok: false, error: 'FORBIDDEN', message: 'Tài khoản không có quyền xem Điểm & Hạng CTV.' }, 403);
    }
    const dataEnv = resolveLoyaltyDataEnv(body.dataEnv);
    const config = await readConfig();

    // Lazy-Mature (best-effort, 0 dong, never fails the read)
    let lookupDocs = await fsListCollection(fsBase, LOOKUP_COLLECTION, saToken, fetcher, 300).catch(() => []);
    let lazy = { matured: 0, remaining: 0, errors: [] };
    if (!rbac.readOnly) {
      try {
        const duePending = lookupDocs.filter((it) => it.data?.kind === LOYALTY_PENDING_KIND
          && it.data?.status === 'PENDING_CHECKOUT'
          && (it.data?.dataEnv === 'pilot' ? 'pilot' : 'live') === dataEnv);
        if (duePending.length) {
          lazy = await matureBoundedPendingItems({
            env, saToken, fetcher, items: duePending, tiers: config.tiers, actorEmail: 'system:lazy_mature', nowMs, limit: 5
          });
          if (lazy.matured > 0) {
            const maturedCodes = new Set(lazy.maturedOrders.map((m) => m.orderCode));
            lookupDocs = lookupDocs.map((it) => (
              it.data?.kind === LOYALTY_PENDING_KIND && maturedCodes.has(String(it.data.orderCode || ''))
                ? { ...it, data: { ...it.data, status: 'MATURED_CREDITED' } }
                : it
            ));
          }
        }
      } catch { /* best-effort */ }
    }

    const [accList, rewList, ordList] = await Promise.all([
      fsListCollection(fsBase, 'portal_ctv_accounts', saToken, fetcher, 300),
      fsListCollection(fsBase, 'portal_ctv_rewards', saToken, fetcher, 300),
      fsListCollection(fsBase, OPS_ORDERS_COLLECTION, saToken, fetcher, 300)
    ]);

    const qFold = foldText(body.q);
    const periodF = /^\d{4}-\d{2}$/.test(String(body.period || '').trim()) ? String(body.period).trim() : '';
    const tierKeyF = String(body.tierKey || '').trim().toUpperCase();
    const salesEmailF = String(body.salesEmail || '').trim().toLowerCase();
    const channelF = ['web', 'zalo'].includes(String(body.sourceChannel || '').trim().toLowerCase())
      ? String(body.sourceChannel).trim().toLowerCase()
      : '';
    const statusF = String(body.status || '').trim().toLowerCase();
    const unassignedOnly = body.unassignedOnly === true;
    const needsAdjustmentOnly = body.needsAdjustmentOnly === true;
    const includeRoleplayTest = body.includeRoleplayTest === true;
    const hasOrderLevelFilter = Boolean(periodF || channelF || statusF || salesEmailF || unassignedOnly);

    const accByUid = new Map();
    for (const a of accList) accByUid.set(cleanDocId(a.data?.uid || a.id), a.data || {});
    const pendingByOrder = new Map();
    for (const it of lookupDocs) {
      if (it.data?.kind === LOYALTY_PENDING_KIND && (it.data?.dataEnv === 'pilot' ? 'pilot' : 'live') === dataEnv) {
        pendingByOrder.set(String(it.data.orderCode || ''), it.data);
      }
    }

    const STATUS_LABELS = {
      unassigned: 'Chưa xác định CTV',
      pending_checkout: 'Điểm chờ (chưa check-out)',
      pending_credit: 'Chờ chốt điểm',
      credited: 'Đã cộng điểm',
      needs_adjustment: 'Cần điều chỉnh',
      none: 'Chưa đủ điều kiện'
    };

    // Order rows (RBAC scoped)
    const scopedOrders = [];
    for (const row of ordList) {
      const o = row.data || {};
      if ((o.dataEnv === 'live' ? 'live' : 'pilot') !== dataEnv) continue;
      if (!includeRoleplayTest && isRoleplayTestRecord(o)) continue;
      if (!isOrderInRbacScope(o, rbac)) continue;
      const orderCode = String(o.orderCode || row.id || '');
      const status = classifyLoyaltyOrderStatus(o, nowMs);
      const checkOut = String(o.checkOut || '').slice(0, 10);
      const period = (checkOut || String(o.bookedDate || '')).slice(0, 7);
      const channel = o.sourceChannel === 'zalo' || o.sourceChannel === 'web'
        ? o.sourceChannel
        : (o.sourceCtvRequestId ? 'web' : 'zalo');
      const uid = hasVerifiedCtvUid(o.ctvUid) ? cleanDocId(o.ctvUid) : '';
      const acc = uid ? (accByUid.get(uid) || {}) : {};
      const pend = pendingByOrder.get(orderCode);
      const locked = o.isLocked === true;
      scopedOrders.push({
        orderCode,
        ctvUid: uid,
        ctvShortCode: String(o.ctvShortCode || acc.ctvShortCode || acc.shortCode || ''),
        ctvName: String(o.ctvName || acc.fullName || ''),
        ctvPhone: String(acc.phone || ''),
        sourceChannel: channel,
        salesEmail: String(o.salesEmail || o.assignedSalesEmail || '').toLowerCase(),
        branch: String(o.branchCode || o.branch || ''),
        checkOut,
        period,
        roomNights: pickOrderRoomNights(o),
        creditedRoomNights: Math.max(0, Math.floor(Number(o.creditedRoomNights) || 0)),
        pendingPoints: pend && pend.status === 'PENDING_CHECKOUT' ? Math.max(0, Number(pend.pendingPoints) || 0) : 0,
        loyaltySyncState: String(o.loyaltySyncState || 'NONE'),
        status,
        statusLabel: STATUS_LABELS[status] || STATUS_LABELS.none,
        isLocked: locked,
        canReassign: locked ? rbac.canReassignPostLock : rbac.canReassignPreLock
      });
    }

    const orderMatches = (r) => {
      if (periodF && r.period !== periodF) return false;
      if (channelF && r.sourceChannel !== channelF) return false;
      if (statusF && r.status !== statusF) return false;
      if (salesEmailF && r.salesEmail !== salesEmailF) return false;
      if (unassignedOnly && r.status !== 'unassigned') return false;
      if (needsAdjustmentOnly && r.status !== 'needs_adjustment') return false;
      if (qFold) {
        const hay = foldText(`${r.orderCode} ${r.ctvUid} ${r.ctvShortCode} ${r.ctvName} ${r.ctvPhone}`);
        if (!hay.includes(qFold)) return false;
      }
      return true;
    };
    const filteredOrders = scopedOrders.filter(orderMatches).sort((a, b) => String(b.checkOut).localeCompare(String(a.checkOut)));

    const ordersByCtv = new Map();
    for (const r of scopedOrders) {
      if (!r.ctvUid) continue;
      if (!ordersByCtv.has(r.ctvUid)) ordersByCtv.set(r.ctvUid, []);
      ordersByCtv.get(r.ctvUid).push(r);
    }
    const filteredCtvUidSet = new Set(filteredOrders.filter((r) => r.ctvUid).map((r) => r.ctvUid));

    // CTV rows
    const rewardByUid = new Map();
    for (const rw of rewList) {
      const d = rw.data || {};
      const isPilotDoc = d.dataEnv === 'pilot' || String(rw.id).startsWith('pilot__');
      if ((isPilotDoc ? 'pilot' : 'live') !== dataEnv) continue;
      rewardByUid.set(cleanDocId(stripPilotPrefix(d.ctvUid || d.uid || rw.id)), d);
    }
    const uidUniverse = new Set(rewardByUid.keys());
    if (dataEnv === 'live') for (const uid of accByUid.keys()) uidUniverse.add(uid);
    for (const uid of ordersByCtv.keys()) uidUniverse.add(uid);

    const ctvRows = [];
    for (const uid of uidUniverse) {
      if (!uid) continue;
      const acc = accByUid.get(uid) || {};
      const rw = rewardByUid.get(uid) || {};
      if (!includeRoleplayTest && (isRoleplayTestRecord({ ...acc, uid }) || isRoleplayTestRecord(rw))) continue;
      const myOrders = ordersByCtv.get(uid) || [];
      if (!(rbac.scope === 'all' || myOrders.length > 0 || isAccountInRbacScope(acc, rbac))) continue;
      if (hasOrderLevelFilter && !filteredCtvUidSet.has(uid)) continue;
      const tierPoints = Math.max(0, Number(rw.tierPoints || 0));
      const tier = resolveCtvTier(tierPoints, config);
      const needsAdj = myOrders.some((r) => r.status === 'needs_adjustment') || Number(rw.pointDebt || 0) > 0;
      const row = {
        ctvUid: uid,
        ctvShortCode: String(acc.ctvShortCode || acc.shortCode || myOrders.find((r) => r.ctvShortCode)?.ctvShortCode || ''),
        fullName: String(acc.fullName || rw.fullName || ''),
        phone: String(acc.phone || ''),
        assignedSalesEmail: String(acc.assignedSalesEmail || '').toLowerCase(),
        assignedSalesName: String(acc.assignedSalesName || ''),
        branch: String(acc.branchCode || acc.branch || ''),
        tierKey: tier.key,
        tierLabel: tier.label,
        nextTierLabel: tier.nextTier ? tier.nextTier.label : '',
        pointsToNextTier: tier.pointsToNextTier,
        unconfiguredTiers: tier.unconfiguredTiers,
        usablePoints: Math.max(0, Number(rw.usablePoints || 0)),
        pendingPoints: Math.max(0, Number(rw.pendingPoints || 0)),
        tierPoints,
        pointDebt: Math.max(0, Number(rw.pointDebt || 0)),
        ordersCount: myOrders.length,
        webOrders: myOrders.filter((r) => r.sourceChannel === 'web').length,
        zaloOrders: myOrders.filter((r) => r.sourceChannel === 'zalo').length,
        needsAdjustment: needsAdj
      };
      if (tierKeyF && row.tierKey !== tierKeyF) continue;
      if (needsAdjustmentOnly && !needsAdj) continue;
      if (qFold) {
        const hay = foldText(`${row.ctvUid} ${row.ctvShortCode} ${row.fullName} ${row.phone}`);
        if (!hay.includes(qFold) && !filteredOrders.some((r) => r.ctvUid === uid)) continue;
      }
      ctvRows.push(row);
    }
    ctvRows.sort((a, b) => (b.tierPoints - a.tierPoints) || a.ctvUid.localeCompare(b.ctvUid));
    const finalCtvRows = unassignedOnly ? [] : ctvRows;

    const visibleCtvUids = new Set(finalCtvRows.map((r) => r.ctvUid));
    const proposals = lookupDocs
      .filter((it) => it.data?.kind === LOYALTY_ADJUSTMENT_KIND && (it.data?.dataEnv === 'pilot' ? 'pilot' : 'live') === dataEnv)
      .filter((it) => rbac.scope === 'all' || visibleCtvUids.has(String(it.data.ctvUid || '')) || String(it.data.proposedBy || '').toLowerCase() === rbac.email)
      .map((it) => ({
        proposalId: String(it.data.proposalId || it.id),
        type: String(it.data.type || 'POINTS'),
        status: String(it.data.status || 'PROPOSED'),
        ctvUid: String(it.data.ctvUid || ''),
        newCtvUid: String(it.data.newCtvUid || ''),
        orderCode: String(it.data.orderCode || ''),
        deltaNights: Number(it.data.deltaNights) || 0,
        deltaPoints: Number(it.data.deltaPoints) || 0,
        reason: String(it.data.reason || ''),
        proposedBy: String(it.data.proposedBy || ''),
        proposedAt: String(it.data.proposedAt || ''),
        decidedBy: String(it.data.decidedBy || ''),
        decidedAt: String(it.data.decidedAt || ''),
        decisionNote: String(it.data.decisionNote || '')
      }))
      .sort((a, b) => String(b.proposedAt).localeCompare(String(a.proposedAt)))
      .slice(0, 60);

    const totals = {
      ctvCount: finalCtvRows.length,
      usablePoints: finalCtvRows.reduce((s, r) => s + r.usablePoints, 0),
      pendingPoints: finalCtvRows.reduce((s, r) => s + r.pendingPoints, 0),
      tierPoints: finalCtvRows.reduce((s, r) => s + r.tierPoints, 0),
      orderCount: filteredOrders.length,
      unassignedOrders: scopedOrders.filter((r) => r.status === 'unassigned').length,
      needsAdjustmentOrders: scopedOrders.filter((r) => r.status === 'needs_adjustment').length,
      pendingProposals: proposals.filter((p) => p.status === 'PROPOSED').length
    };

    return jsonResponse({
      ok: true,
      dataEnv,
      actorRole: rbac.role,
      actorRoleLabel: rbac.label,
      scope: rbac.scope,
      permissions: {
        canPropose: rbac.canPropose,
        canApprove: rbac.canApprove,
        canReassignPreLock: rbac.canReassignPreLock,
        canReassignPostLock: rbac.canReassignPostLock,
        canSaveConfig: rbac.canSaveConfig,
        readOnlyPersona: rbac.readOnly
      },
      config,
      filters: {
        q: String(body.q || ''), period: periodF, tierKey: tierKeyF, salesEmail: salesEmailF,
        sourceChannel: channelF, status: statusF, unassignedOnly, needsAdjustmentOnly
      },
      totals,
      ctvs: finalCtvRows.slice(0, BOARD_MAX_ROWS),
      orders: filteredOrders.slice(0, BOARD_MAX_ROWS),
      proposals,
      truncated: { ctvs: finalCtvRows.length > BOARD_MAX_ROWS, orders: filteredOrders.length > BOARD_MAX_ROWS },
      lazyMature: { matured: lazy.matured || 0, remaining: lazy.remaining || 0 }
    });
  }

  /* ===== 8d. v6.8.13 (#9): propose_loyalty_adjustment (Manager + Founder/Admin; Sales 403 FORBIDDEN) ===== */
  if (rawAction === 'propose_loyalty_adjustment') {
    if (!rbac.canPropose) {
      if (rbac.readOnly) return denyReadOnlyPersona();
      return jsonResponse({ ok: false, error: 'FORBIDDEN', message: 'Chỉ Quản lý chi nhánh và Founder/Admin được đề xuất điều chỉnh.' }, 403);
    }
    const dataEnv = resolveLoyaltyDataEnv(body.dataEnv);
    const type = String(body.type || '').trim().toLowerCase() === 'reassign_ctv' ? 'REASSIGN_CTV' : 'POINTS';
    const reason = sanitizeReason(body.reason ?? body.reasonText);
    if (reason.length < 5) {
      return jsonResponse({ ok: false, error: 'REASON_REQUIRED', message: 'Vui lòng nhập lý do điều chỉnh (tối thiểu 5 ký tự).' }, 400);
    }
    const ctvUid = cleanDocId(body.ctvUid);
    const orderCode = cleanDocId(body.orderCode).toUpperCase();
    const newCtvUid = cleanDocId(body.newCtvUid);
    const config = await readConfig();
    let deltaNights = 0;
    let deltaPoints = 0;
    if (type === 'POINTS') {
      if (!ctvUid || !hasVerifiedCtvUid(ctvUid)) return jsonResponse({ ok: false, error: 'MISSING_CTV_UID' }, 400);
      if (body.deltaNights !== undefined && body.deltaNights !== null && body.deltaNights !== '') {
        deltaNights = Math.trunc(Number(body.deltaNights));
      } else {
        const dp = Number(body.deltaPoints);
        if (!Number.isFinite(dp) || dp % config.pointsPerRoomNight !== 0) {
          return jsonResponse({ ok: false, error: 'INVALID_DELTA', message: 'Số điểm điều chỉnh phải là bội số của điểm/đêm phòng.' }, 400);
        }
        deltaNights = Math.trunc(dp / config.pointsPerRoomNight);
      }
      if (!Number.isFinite(deltaNights) || deltaNights === 0 || Math.abs(deltaNights) > 10000) {
        return jsonResponse({ ok: false, error: 'INVALID_DELTA', message: 'Số đêm/điểm điều chỉnh phải khác 0 và không vượt 10.000.' }, 400);
      }
      deltaPoints = deltaNights * config.pointsPerRoomNight;
    } else if (!orderCode || !newCtvUid || !hasVerifiedCtvUid(newCtvUid)) {
      return jsonResponse({ ok: false, error: 'MISSING_ORDER_OR_NEW_CTV', message: 'Cần mã đơn và ID CTV mới để đề xuất gắn lại.' }, 400);
    }

    // Branch-scope enforcement for Managers (Founder/Admin = all)
    if (rbac.scope !== 'all') {
      let inScope = false;
      if (orderCode) {
        const ordSnap = await fsGetDoc(fsBase, `${OPS_ORDERS_COLLECTION}/${encodeURIComponent(orderCode)}`, saToken, fetcher).catch(() => null);
        inScope = Boolean(ordSnap?.data && isOrderInRbacScope(ordSnap.data, rbac));
      } else if (ctvUid) {
        const accSnap = await fsGetDoc(fsBase, `portal_ctv_accounts/${encodeURIComponent(ctvUid)}`, saToken, fetcher).catch(() => null);
        inScope = Boolean(accSnap?.data && isAccountInRbacScope(accSnap.data, rbac));
      }
      if (!inScope) {
        return jsonResponse({ ok: false, error: 'OUT_OF_SCOPE', message: 'Đối tượng nằm ngoài phạm vi chi nhánh bạn quản lý.' }, 403);
      }
    }

    const rand = Math.random().toString(36).slice(2, 8);
    const proposalId = cleanDocId(body.proposalId || `adj_${nowMs}_${rand}`).slice(0, 64);
    const indexId = cleanDocId(`loyalty_adj__${dataEnv}__${proposalId}`);
    const doc = {
      indexId,
      proposalId,
      kind: LOYALTY_ADJUSTMENT_KIND,
      dataEnv,
      status: 'PROPOSED',
      type,
      ctvUid,
      newCtvUid,
      orderCode,
      deltaNights,
      deltaPoints,
      pointsPerRoomNight: config.pointsPerRoomNight,
      adjSeq: Number(String(nowMs).slice(-9)),
      reason,
      proposedBy: actor.email,
      proposedByRole: rbac.role,
      proposedAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    const res = await fsPatchDoc(fsBase, `${LOOKUP_COLLECTION}/${encodeURIComponent(indexId)}`, doc, saToken, fetcher, { merge: false, currentExists: false });
    if (res.status === 409) return jsonResponse({ ok: true, idempotent: true, proposalId, status: 'PROPOSED' });
    if (!res.ok) return jsonResponse({ ok: false, error: 'PROPOSAL_WRITE_FAILED' }, 502);
    return jsonResponse({ ok: true, proposalId, status: 'PROPOSED', proposal: doc });
  }

  /* ===== 8e. v6.8.13 (#9): approve_loyalty_adjustment (Founder/Admin ONLY; immutable ledger entry) ===== */
  if (rawAction === 'approve_loyalty_adjustment') {
    if (rbac.role !== 'founder_admin') {
      return jsonResponse({ ok: false, error: 'FOUNDER_ADMIN_ONLY', message: 'Chỉ Founder/Admin được duyệt điều chỉnh cuối cùng.' }, 403);
    }
    if (rbac.readOnly) return denyReadOnlyPersona();
    const proposalId = cleanDocId(body.proposalId);
    if (!proposalId) return jsonResponse({ ok: false, error: 'MISSING_PROPOSAL_ID' }, 400);
    const dataEnv = resolveLoyaltyDataEnv(body.dataEnv);
    const decision = String(body.decision || 'approve').trim().toLowerCase() === 'reject' ? 'reject' : 'approve';
    const decisionNote = sanitizeReason(body.note ?? body.decisionNote);
    const indexId = cleanDocId(`loyalty_adj__${dataEnv}__${proposalId}`);
    const config = await readConfig();

    try {
      const out = await runOpsFirestoreTransaction(env, saToken, async (rawTx) => {
        const tx = createCoalescingTx(rawTx, env);
        const idxName = opsFsDocName(env, LOOKUP_COLLECTION, indexId);
        const snap = (await tx.batchGet([idxName])).get(idxName);
        if (!snap?.exists || snap.data?.kind !== LOYALTY_ADJUSTMENT_KIND) {
          throw Object.assign(new Error('PROPOSAL_NOT_FOUND'), { status: 404 });
        }
        const p = snap.data;
        const wanted = decision === 'reject' ? 'REJECTED' : 'APPROVED';
        if (p.status !== 'PROPOSED') {
          if (p.status === wanted) return { idempotent: true, status: p.status, entryId: p.ledgerEntryId || '' };
          throw Object.assign(new Error('ALREADY_DECIDED'), { status: 409 });
        }
        if (decision === 'reject') {
          tx.set(LOOKUP_COLLECTION, indexId, {
            ...p, status: 'REJECTED', decidedBy: actor.email, decidedAt: nowIso, decisionNote, updatedAt: nowIso
          });
          tx.flush();
          return { idempotent: false, status: 'REJECTED', entryId: '' };
        }
        const envTag = p.dataEnv === 'pilot' ? 'pilot' : 'live';
        let entryId = '';
        if (p.type === 'REASSIGN_CTV') {
          const ordName = opsFsDocName(env, OPS_ORDERS_COLLECTION, p.orderCode);
          const accName = opsFsDocName(env, 'portal_ctv_accounts', p.newCtvUid);
          const m = await tx.batchGet([ordName, accName]);
          const ordSnap = m.get(ordName);
          if (!ordSnap?.exists) throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404 });
          if (!m.get(accName)?.exists) throw Object.assign(new Error('CTV_NOT_FOUND'), { status: 404 });
          await applyOrderCtvReassignInTx(tx, env, {
            order: { ...ordSnap.data, orderCode: p.orderCode },
            newCtvUid: p.newCtvUid,
            newAccount: m.get(accName).data,
            actor,
            reason: p.reason,
            dataEnv: envTag,
            tiers: config.tiers,
            pointsPerRoomNight: config.pointsPerRoomNight,
            nowIso
          });
        } else {
          const orderCode = p.orderCode || `MANUAL_${proposalId}`;
          const adj = await adjustCtvLoyaltyDeltaInTx(tx, env, {
            ctvUid: p.ctvUid,
            orderCode,
            adjSeq: Number(p.adjSeq) || Number(String(nowMs).slice(-9)),
            deltaNights: Number(p.deltaNights) || 0,
            pointsPerRoomNight: Number(p.pointsPerRoomNight) || config.pointsPerRoomNight,
            tiers: config.tiers,
            reason: `Điều chỉnh được duyệt: ${p.reason}`,
            actorEmail: actor.email,
            dataEnv: envTag,
            allowPilotIsolated: envTag === 'pilot'
          });
          entryId = adj?.entryId || '';
        }
        tx.set(LOOKUP_COLLECTION, indexId, {
          ...p,
          status: 'APPROVED',
          ledgerEntryId: entryId,
          decidedBy: actor.email,
          decidedAt: nowIso,
          decisionNote,
          updatedAt: nowIso
        });
        appendLoyaltyAuditInTx(tx, {
          actor, action: 'loyalty_adjustment_approved', entityId: proposalId, dataEnv: envTag,
          detail: { type: p.type, ctvUid: p.ctvUid, orderCode: p.orderCode, deltaNights: p.deltaNights, entryId }
        });
        tx.flush();
        return { idempotent: false, status: 'APPROVED', entryId };
      }, { fetcher });
      return jsonResponse({ ok: true, proposalId, ...out });
    } catch (err) {
      return jsonResponse({ ok: false, error: err?.message || 'APPROVE_FAILED' }, err?.status || 502);
    }
  }

  /* ===== 8f. v6.8.13 (#9): reassign_order_ctv_id (Sales only BEFORE lock; after lock Founder/Admin only) ===== */
  if (rawAction === 'reassign_order_ctv_id') {
    if (!rbac.canView || rbac.role === 'accountant') {
      return jsonResponse({ ok: false, error: 'FORBIDDEN' }, 403);
    }
    const orderCode = cleanDocId(body.orderCode).toUpperCase();
    if (!orderCode) return jsonResponse({ ok: false, error: 'MISSING_ORDER_CODE' }, 400);
    let newCtvUid = cleanDocId(body.newCtvUid || body.ctvUid);
    const newCtvCode = String(body.newCtvCode || body.ctvShortCode || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (!newCtvUid && newCtvCode) {
      const hit = await fsQueryEquals(fsBase, 'portal_ctv_accounts', [{ field: 'ctvShortCode', value: newCtvCode }], saToken, fetcher, 2).catch(() => []);
      newCtvUid = cleanDocId(hit[0]?.data?.uid || hit[0]?.id || '');
    }
    if (!newCtvUid || !hasVerifiedCtvUid(newCtvUid)) {
      return jsonResponse({ ok: false, error: 'MISSING_NEW_CTV', message: 'Vui lòng nhập ID CTV hợp lệ.' }, 400);
    }
    const reason = sanitizeReason(body.reason ?? body.reasonText);
    const config = await readConfig();
    try {
      const out = await runOpsFirestoreTransaction(env, saToken, async (rawTx) => {
        const tx = createCoalescingTx(rawTx, env);
        const ordName = opsFsDocName(env, OPS_ORDERS_COLLECTION, orderCode);
        const accName = opsFsDocName(env, 'portal_ctv_accounts', newCtvUid);
        const m = await tx.batchGet([ordName, accName]);
        const ordSnap = m.get(ordName);
        if (!ordSnap?.exists || !ordSnap.data) throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404 });
        const order = { ...ordSnap.data, orderCode };
        const locked = order.isLocked === true;
        if (locked && !rbac.canReassignPostLock) {
          throw Object.assign(new Error('POST_LOCK_ADMIN_ONLY'), { status: 403 });
        }
        if (rbac.readOnly) throw Object.assign(new Error('PERSONA_PREVIEW_READ_ONLY'), { status: 403 });
        if (!isOrderInRbacScope(order, rbac)) throw Object.assign(new Error('OUT_OF_SCOPE'), { status: 403 });
        const accSnap = m.get(accName);
        if (!accSnap?.exists || !accSnap.data) throw Object.assign(new Error('CTV_NOT_FOUND'), { status: 404 });
        const currentUid = hasVerifiedCtvUid(order.ctvUid) ? cleanDocId(order.ctvUid) : '';
        if (currentUid === newCtvUid) return { idempotent: true, orderCode, ctvUid: newCtvUid };
        if ((locked || currentUid) && reason.length < 5) {
          throw Object.assign(new Error('REASON_REQUIRED'), { status: 400 });
        }
        const envTag = order.dataEnv === 'live' ? 'live' : 'pilot';
        const res = await applyOrderCtvReassignInTx(tx, env, {
          order,
          newCtvUid,
          newAccount: accSnap.data,
          actor,
          reason: reason || 'Gắn ID CTV cho đơn chưa xác định',
          dataEnv: envTag,
          tiers: config.tiers,
          pointsPerRoomNight: config.pointsPerRoomNight,
          nowIso
        });
        appendLoyaltyAuditInTx(tx, {
          actor, action: 'loyalty_order_ctv_reassigned', entityId: orderCode, dataEnv: envTag,
          detail: { from: res.previousCtvUid, to: newCtvUid, locked, moved: res.moved, reason }
        });
        tx.flush();
        return { idempotent: false, orderCode, ctvUid: newCtvUid, previousCtvUid: res.previousCtvUid, moved: res.moved, wasLocked: locked };
      }, { fetcher });
      return jsonResponse({ ok: true, ...out });
    } catch (err) {
      if (err?.message === 'PERSONA_PREVIEW_READ_ONLY') return denyReadOnlyPersona();
      return jsonResponse({ ok: false, error: err?.message || 'REASSIGN_FAILED' }, err?.status || 502);
    }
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
