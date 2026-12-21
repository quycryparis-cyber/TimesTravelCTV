/**
 * Times Travel CTV v6.8.1/v6.8.2 — Shared Atomic Loyalty Ledger Core (functions/_lib/loyaltyCore.js)
 * Guarantees:
 *   - 100% backward-compatible entry IDs on cycle 1 (`ctv_ord_${canonicalKey}` / `rev_ctv_ord_${canonicalKey}_1`)
 *   - Cycle >= 2 suffixes (`_c2`, `_c3`) prevent deadlocks after reverse -> re-collect
 *   - DELTA_ADJUSTMENT (`_adj_${seq}`) adjusts points/nights without double-incrementing completedOrdersCount
 *   - Hard Pilot Firewall block (pilot env NEVER writes live loyalty ledger or rewards)
 */
import { fsDocName } from './opsFirestore.js';

export const DEFAULT_TIERS = Object.freeze([
  Object.freeze({ key: 'SILVER', label: 'Hạng Bạc', minPoints: 0 }),
  Object.freeze({ key: 'GOLD', label: 'Hạng Vàng', minPoints: 100 }),
  Object.freeze({ key: 'DIAMOND', label: 'Hạng Kim cương', minPoints: 500 })
]);

export function cleanLoyaltyDocId(raw) {
  return String(raw || '').trim().replace(/[^a-zA-Z0-9_.:-]/g, '').slice(0, 128);
}

export function buildCanonicalLoyaltyKey(sourceCtvRequestId, orderCode) {
  return cleanLoyaltyDocId(sourceCtvRequestId || orderCode);
}

export function buildPilotIsolatedDocId(docId, dataEnv = 'live') {
  const clean = cleanLoyaltyDocId(docId);
  if (!clean) return '';
  if (dataEnv === 'pilot') {
    return clean.startsWith('pilot__') ? clean : `pilot__${clean}`;
  }
  return clean;
}

export function getVnTodayIso(nowMs = Date.now()) {
  const vnMs = Number(nowMs) + 7 * 3600 * 1000;
  const d = new Date(vnMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * True strictly AFTER guest check-out date in GMT+7 (Vietnam timezone).
 * E.g. checkOut = 2026-12-20 -> eligible starting 2026-12-21 00:00 VN (or 00:30 GAS drain).
 */
export function isOrderCheckedOutVn(checkOutIso, nowMs = Date.now()) {
  const co = String(checkOutIso || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(co)) return false;
  return getVnTodayIso(nowMs) > co;
}

/**
 * v6.8.13 (#5): Pure hotel-only room-night calculator (1 phòng thực ở × 1 đêm = 1 điểm).
 * Excludes tickets, cars, meals, flights, landtour, extra beds, surcharges, cancelled, and no-show items.
 */
export function computeEligibleHotelRoomNights(items = []) {
  if (!Array.isArray(items) || !items.length) return 0;
  const parseDay = (raw) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(raw || '').trim());
    if (!m) return NaN;
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  };
  let total = 0;
  for (const it of items) {
    if (!it || typeof it !== 'object') continue;
    const svcType = String(it.serviceType || 'hotel').trim().toLowerCase();
    if (svcType !== 'hotel') continue;
    const st = String(it.itemStatus || '').trim().toLowerCase();
    if (st === 'cancelled' || st === 'no_show' || it.noShow === true || it.isCancelled === true) continue;

    let nights = Math.floor(Number(it.nights) || 0);
    if (nights <= 0) {
      const fromMs = parseDay(it.checkIn);
      const toMs = parseDay(it.checkOut);
      if (Number.isFinite(fromMs) && Number.isFinite(toMs) && toMs > fromMs) {
        nights = Math.round((toMs - fromMs) / 86400000);
      }
    }
    if (nights <= 0) continue;

    let rooms = 0;
    if (Array.isArray(it.roomLines) && it.roomLines.length > 0) {
      for (const rl of it.roomLines) {
        if (!rl || typeof rl !== 'object') continue;
        // Exclude extra bed / surcharge pseudo-lines if flagged
        if (rl.isExtraBedOnly === true || rl.isSurcharge === true) continue;
        rooms += Math.max(0, Math.floor(Number(rl.qty ?? rl.rooms ?? 1) || 0));
      }
    } else {
      rooms = Math.max(0, Math.floor(Number(it.roomsCount ?? it.rooms ?? 1) || 0));
    }
    if (rooms > 0) {
      total += rooms * nights;
    }
  }
  return total;
}

/**
 * v6.8.13 (#5): Tier resolver respecting `configured: false` on Gold/Diamond.
 * Unconfigured tiers stay 'Chưa cấu hình' and never auto-upgrade CTV beyond configured tiers.
 */
export function resolveTierForPointsV6813(tierPoints, tiers = DEFAULT_TIERS) {
  const pts = Math.max(0, Number(tierPoints) || 0);
  const rawList = Array.isArray(tiers) && tiers.length ? tiers : DEFAULT_TIERS;
  const configuredTiers = rawList
    .filter((t) => t && (t.key === 'SILVER' || t.configured !== false))
    .slice()
    .sort((a, b) => (Number(a.minPoints) || 0) - (Number(b.minPoints) || 0));
  const fallbackSilver = { key: 'SILVER', label: 'Hạng Bạc', minPoints: 0, configured: true };
  let active = configuredTiers[0] || fallbackSilver;
  for (const t of configuredTiers) {
    if (pts >= (Number(t.minPoints) || 0)) active = t;
  }
  const nextConfigured = configuredTiers.find((t) => (Number(t.minPoints) || 0) > (Number(active.minPoints) || 0)) || null;
  const unconfiguredUpper = rawList.filter((t) => t && t.key !== 'SILVER' && t.configured === false);
  return {
    ...active,
    nextTier: nextConfigured,
    pointsToNextTier: nextConfigured ? Math.max(0, (Number(nextConfigured.minPoints) || 0) - pts) : 0,
    unconfiguredTiers: unconfiguredUpper.map((t) => ({ key: t.key, label: t.label || t.key, status: 'Chưa cấu hình' }))
  };
}

export function resolveTierForPoints(tierPoints, tiers = DEFAULT_TIERS) {
  const pts = Math.max(0, Number(tierPoints) || 0);
  const sorted = (Array.isArray(tiers) && tiers.length ? tiers : DEFAULT_TIERS)
    .slice()
    .sort((a, b) => (Number(a.minPoints) || 0) - (Number(b.minPoints) || 0));
  let active = sorted[0] || DEFAULT_TIERS[0];
  for (const t of sorted) {
    if (pts >= (Number(t.minPoints) || 0)) active = t;
  }
  return active;
}

export function buildCreditEntryId(canonicalKey, cycle = 1) {
  const k = cleanLoyaltyDocId(canonicalKey);
  const c = Math.max(1, Math.floor(Number(cycle) || 1));
  return c === 1 ? `ctv_ord_${k}` : `ctv_ord_${k}_c${c}`;
}

export function buildReversalEntryId(canonicalKey, cycle = 1) {
  const k = cleanLoyaltyDocId(canonicalKey);
  const c = Math.max(1, Math.floor(Number(cycle) || 1));
  return c === 1 ? `rev_ctv_ord_${k}_1` : `rev_ctv_ord_${k}_c${c}`;
}

export function buildDeltaEntryId(canonicalKey, adjSeq = 1, isReversal = false) {
  const k = cleanLoyaltyDocId(canonicalKey);
  const s = Math.max(1, Math.floor(Number(adjSeq) || 1));
  return isReversal ? `rev_ctv_ord_${k}_adj_${s}` : `ctv_ord_${k}_adj_${s}`;
}

/**
 * Credit one or more orders belonging to the SAME CTV inside a single Firestore transaction.
 * Strict idempotency: skips any order whose cycle entry already exists.
 */
export async function creditCtvLoyaltyBatchForSingleCtvInTx(tx, env, {
  ctvUid,
  orders = [],
  pointsPerRoomNight = 1,
  tiers = DEFAULT_TIERS,
  actorEmail = '',
  dataEnv = 'live',
  allowPilotIsolated = false
} = {}) {
  if (dataEnv === 'pilot' && allowPilotIsolated !== true) {
    throw Object.assign(new Error('PILOT_FIREWALL_BLOCKED:credit_live_loyalty'), { status: 403 });
  }
  const uid = cleanLoyaltyDocId(ctvUid);
  if (!uid || !orders.length) return { credited: [], skipped: [] };

  const rewardDocId = buildPilotIsolatedDocId(uid, dataEnv);
  const rewardDocName = fsDocName(env, 'portal_ctv_rewards', rewardDocId);
  const entryMeta = orders.map((o) => {
    const key = buildCanonicalLoyaltyKey(o.sourceCtvRequestId, o.orderCode);
    const cycle = Math.max(1, Math.floor(Number(o.loyaltyCycle) || 1));
    const baseEntryId = buildCreditEntryId(key, cycle);
    const entryId = buildPilotIsolatedDocId(baseEntryId, dataEnv);
    return { order: o, key, cycle, entryId, docName: fsDocName(env, 'portal_loyalty_ledger', entryId) };
  });

  const snapMap = await tx.batchGet([rewardDocName, ...entryMeta.map((e) => e.docName)]);
  const rewardData = snapMap.get(rewardDocName)?.data || {};

  let usablePoints = Math.max(0, Number(rewardData.usablePoints) || 0);
  let tierPoints = Math.max(0, Number(rewardData.tierPoints) || 0);
  let pointDebt = Math.max(0, Number(rewardData.pointDebt) || 0);
  let verifiedNights = Math.max(0, Number(rewardData.verifiedNights ?? rewardData.totalRoomNights) || 0);
  let completedOrdersCount = Math.max(0, Number(rewardData.completedOrdersCount) || 0);
  let lifetimeEarnedPoints = Math.max(0, Number(rewardData.lifetimeEarnedPoints) || 0);
  const lifetimeReversedPoints = Math.max(0, Number(rewardData.lifetimeReversedPoints) || 0);

  const nowIso = new Date().toISOString();
  const credited = [];
  const skipped = [];

  for (const em of entryMeta) {
    if (snapMap.get(em.docName)?.exists) {
      skipped.push(em.order.orderCode);
      continue;
    }
    const nights = Math.max(0, Math.floor(Number(em.order.roomNights) || 0));
    const rawPts = Math.round(nights * (Number(pointsPerRoomNight) || 1));
    if (rawPts <= 0) {
      skipped.push(em.order.orderCode);
      continue;
    }
    // Auto-offset existing pointDebt first
    let netUsableAdd = rawPts;
    let debtReduced = 0;
    if (pointDebt > 0) {
      debtReduced = Math.min(pointDebt, netUsableAdd);
      pointDebt -= debtReduced;
      netUsableAdd -= debtReduced;
    }
    usablePoints += netUsableAdd;
    tierPoints += rawPts;
    lifetimeEarnedPoints += rawPts;
    verifiedNights += nights;
    completedOrdersCount += 1;

    tx.set('portal_loyalty_ledger', em.entryId, {
      entryId: em.entryId,
      ctvUid: uid,
      dataEnv: dataEnv === 'pilot' ? 'pilot' : 'live',
      orderCode: em.order.orderCode,
      canonicalLoyaltyKey: em.key,
      loyaltyCycle: em.cycle,
      type: 'CREDIT',
      roomNights: nights,
      pointsDelta: rawPts,
      debtOffset: debtReduced,
      sourceChannel: em.order.sourceChannel || (em.order.sourceCtvRequestId ? 'web' : 'zalo'),
      ctvShortCode: em.order.ctvShortCode || '',
      actorEmail,
      createdAt: nowIso
    });
    credited.push({ orderCode: em.order.orderCode, entryId: em.entryId, roomNights: nights, pointsAwarded: rawPts });
  }

  if (credited.length > 0) {
    const tier = resolveTierForPointsV6813(tierPoints, tiers);
    const pendingPoints = Math.max(0, Number(rewardData.pendingPoints) || 0);
    tx.set('portal_ctv_rewards', rewardDocId, {
      ...rewardData,
      uid: rewardData.uid || uid,
      ctvUid: uid,
      dataEnv: dataEnv === 'pilot' ? 'pilot' : 'live',
      usablePoints,
      pendingPoints,
      tierPoints,
      pointDebt,
      verifiedNights,
      totalRoomNights: verifiedNights,
      completedOrdersCount,
      lifetimeEarnedPoints,
      lifetimeReversedPoints,
      tierKey: tier.key,
      tierLabel: tier.label,
      updatedAt: nowIso
    });
  }

  return { credited, skipped, usablePoints, tierPoints, pointDebt };
}

/**
 * Reverse credited points for an order (clamps usablePoints >= 0 and records excess in pointDebt).
 */
export async function reverseCtvLoyaltyInTx(tx, env, {
  ctvUid,
  orderCode,
  sourceCtvRequestId = '',
  loyaltyCycle = 1,
  roomNights = 0,
  pointsToReverse = 0,
  tiers = DEFAULT_TIERS,
  reason = '',
  actorEmail = '',
  dataEnv = 'live',
  allowPilotIsolated = false
} = {}) {
  if (dataEnv === 'pilot' && allowPilotIsolated !== true) {
    throw Object.assign(new Error('PILOT_FIREWALL_BLOCKED:credit_live_loyalty'), { status: 403 });
  }
  const uid = cleanLoyaltyDocId(ctvUid);
  const key = buildCanonicalLoyaltyKey(sourceCtvRequestId, orderCode);
  const revId = buildPilotIsolatedDocId(buildReversalEntryId(key, loyaltyCycle), dataEnv);
  const rewardDocId = buildPilotIsolatedDocId(uid, dataEnv);
  const rewardDocName = fsDocName(env, 'portal_ctv_rewards', rewardDocId);
  const revDocName = fsDocName(env, 'portal_loyalty_ledger', revId);

  const snapMap = await tx.batchGet([rewardDocName, revDocName]);
  if (snapMap.get(revDocName)?.exists) {
    return { alreadyReversed: true, revId };
  }

  const rewardData = snapMap.get(rewardDocName)?.data || {};
  let usablePoints = Math.max(0, Number(rewardData.usablePoints) || 0);
  let tierPoints = Math.max(0, Number(rewardData.tierPoints) || 0);
  let pointDebt = Math.max(0, Number(rewardData.pointDebt) || 0);
  let verifiedNights = Math.max(0, Number(rewardData.verifiedNights ?? rewardData.totalRoomNights) || 0);
  let completedOrdersCount = Math.max(0, Number(rewardData.completedOrdersCount) || 0);
  const lifetimeEarnedPoints = Math.max(0, Number(rewardData.lifetimeEarnedPoints) || 0);
  let lifetimeReversedPoints = Math.max(0, Number(rewardData.lifetimeReversedPoints) || 0);

  const pts = Math.max(0, Math.round(Number(pointsToReverse) || 0));
  if (usablePoints >= pts) {
    usablePoints -= pts;
  } else {
    pointDebt += (pts - usablePoints);
    usablePoints = 0;
  }
  tierPoints = Math.max(0, tierPoints - pts);
  lifetimeReversedPoints += pts;
  verifiedNights = Math.max(0, verifiedNights - Math.max(0, Math.floor(Number(roomNights) || 0)));
  completedOrdersCount = Math.max(0, completedOrdersCount - 1);

  const tier = resolveTierForPointsV6813(tierPoints, tiers);
  const nowIso = new Date().toISOString();

  tx.set('portal_loyalty_ledger', revId, {
    entryId: revId,
    ctvUid: uid,
    dataEnv: dataEnv === 'pilot' ? 'pilot' : 'live',
    orderCode,
    canonicalLoyaltyKey: key,
    loyaltyCycle,
    type: 'REVERSAL',
    roomNights: -Math.abs(Math.floor(Number(roomNights) || 0)),
    pointsDelta: -pts,
    reason: String(reason || '').slice(0, 300),
    actorEmail,
    createdAt: nowIso
  });

  tx.set('portal_ctv_rewards', rewardDocId, {
    ...rewardData,
    uid: rewardData.uid || uid,
    ctvUid: uid,
    dataEnv: dataEnv === 'pilot' ? 'pilot' : 'live',
    usablePoints,
    tierPoints,
    pointDebt,
    verifiedNights,
    totalRoomNights: verifiedNights,
    completedOrdersCount,
    lifetimeEarnedPoints,
    lifetimeReversedPoints,
    tierKey: tier.key,
    tierLabel: tier.label,
    updatedAt: nowIso
  });

  return { alreadyReversed: false, revId, nextCycle: Math.max(1, Number(loyaltyCycle) || 1) + 1, usablePoints, tierPoints, pointDebt };
}

/**
 * Adjust room-night delta on an already-credited order without double-incrementing completedOrdersCount.
 */
export async function adjustCtvLoyaltyDeltaInTx(tx, env, {
  ctvUid,
  orderCode,
  sourceCtvRequestId = '',
  adjSeq = 1,
  deltaNights = 0,
  pointsPerRoomNight = 1,
  tiers = DEFAULT_TIERS,
  reason = '',
  actorEmail = '',
  dataEnv = 'live',
  allowPilotIsolated = false
} = {}) {
  if (dataEnv === 'pilot' && allowPilotIsolated !== true) {
    throw Object.assign(new Error('PILOT_FIREWALL_BLOCKED:credit_live_loyalty'), { status: 403 });
  }
  const delta = Math.trunc(Number(deltaNights) || 0);
  if (delta === 0) return { adjusted: false };

  const uid = cleanLoyaltyDocId(ctvUid);
  const key = buildCanonicalLoyaltyKey(sourceCtvRequestId, orderCode);
  const isRev = delta < 0;
  const entryId = buildPilotIsolatedDocId(buildDeltaEntryId(key, adjSeq, isRev), dataEnv);
  const rewardDocId = buildPilotIsolatedDocId(uid, dataEnv);
  const rewardDocName = fsDocName(env, 'portal_ctv_rewards', rewardDocId);
  const entryDocName = fsDocName(env, 'portal_loyalty_ledger', entryId);

  const snapMap = await tx.batchGet([rewardDocName, entryDocName]);
  if (snapMap.get(entryDocName)?.exists) return { adjusted: false, alreadyApplied: true, entryId };

  const rewardData = snapMap.get(rewardDocName)?.data || {};
  let usablePoints = Math.max(0, Number(rewardData.usablePoints) || 0);
  let tierPoints = Math.max(0, Number(rewardData.tierPoints) || 0);
  let pointDebt = Math.max(0, Number(rewardData.pointDebt) || 0);
  let verifiedNights = Math.max(0, Number(rewardData.verifiedNights ?? rewardData.totalRoomNights) || 0);
  const completedOrdersCount = Math.max(0, Number(rewardData.completedOrdersCount) || 0);
  let lifetimeEarnedPoints = Math.max(0, Number(rewardData.lifetimeEarnedPoints) || 0);
  let lifetimeReversedPoints = Math.max(0, Number(rewardData.lifetimeReversedPoints) || 0);

  const absPts = Math.round(Math.abs(delta) * (Number(pointsPerRoomNight) || 1));
  if (delta > 0) {
    let netAdd = absPts;
    if (pointDebt > 0) {
      const off = Math.min(pointDebt, netAdd);
      pointDebt -= off;
      netAdd -= off;
    }
    usablePoints += netAdd;
    tierPoints += absPts;
    lifetimeEarnedPoints += absPts;
    verifiedNights += delta;
  } else {
    if (usablePoints >= absPts) {
      usablePoints -= absPts;
    } else {
      pointDebt += (absPts - usablePoints);
      usablePoints = 0;
    }
    tierPoints = Math.max(0, tierPoints - absPts);
    lifetimeReversedPoints += absPts;
    verifiedNights = Math.max(0, verifiedNights - Math.abs(delta));
  }

  const tier = resolveTierForPointsV6813(tierPoints, tiers);
  const nowIso = new Date().toISOString();

  tx.set('portal_loyalty_ledger', entryId, {
    entryId,
    ctvUid: uid,
    dataEnv: dataEnv === 'pilot' ? 'pilot' : 'live',
    orderCode,
    canonicalLoyaltyKey: key,
    adjSeq,
    type: isRev ? 'REVERSAL_ADJUSTMENT' : 'CREDIT_ADJUSTMENT',
    roomNights: delta,
    pointsDelta: isRev ? -absPts : absPts,
    reason: String(reason || '').slice(0, 300),
    actorEmail,
    createdAt: nowIso
  });

  tx.set('portal_ctv_rewards', rewardDocId, {
    ...rewardData,
    uid: rewardData.uid || uid,
    ctvUid: uid,
    dataEnv: dataEnv === 'pilot' ? 'pilot' : 'live',
    usablePoints,
    tierPoints,
    pointDebt,
    verifiedNights,
    totalRoomNights: verifiedNights,
    completedOrdersCount,
    lifetimeEarnedPoints,
    lifetimeReversedPoints,
    tierKey: tier.key,
    tierLabel: tier.label,
    updatedAt: nowIso
  });

  return { adjusted: true, entryId, deltaNights: delta, usablePoints, tierPoints, pointDebt };
}

/**
 * v6.8.13 (#5): Queue pending loyalty points for a 100%-paid order whose check-out date has NOT passed yet.
 * Stored in ops_lookup_index/loyalty_pending__{env}__{canonicalKey} and tracked in portal_ctv_rewards.pendingPoints.
 */
export async function queuePendingLoyaltyInTx(tx, env, {
  ctvUid,
  ctvShortCode = '',
  orderCode,
  sourceCtvRequestId = '',
  checkOut = '',
  roomNights = 0,
  pointsPerRoomNight = 1,
  loyaltyCycle = 1,
  sourceChannel = 'web',
  salesEmail = '',
  branch = '',
  actorEmail = '',
  dataEnv = 'live',
  allowPilotIsolated = false
} = {}) {
  if (dataEnv === 'pilot' && allowPilotIsolated !== true) {
    throw Object.assign(new Error('PILOT_FIREWALL_BLOCKED:credit_live_loyalty'), { status: 403 });
  }
  const uid = cleanLoyaltyDocId(ctvUid);
  const nights = Math.max(0, Math.floor(Number(roomNights) || 0));
  const pts = Math.round(nights * (Number(pointsPerRoomNight) || 1));
  if (!uid || !orderCode || pts <= 0) return { queued: false, pendingPoints: 0 };

  const envTag = dataEnv === 'pilot' ? 'pilot' : 'live';
  const key = buildCanonicalLoyaltyKey(sourceCtvRequestId, orderCode);
  const pendingIndexId = cleanLoyaltyDocId(`loyalty_pending__${envTag}__${key}`);
  const rewardDocId = buildPilotIsolatedDocId(uid, envTag);
  const pendingDocName = fsDocName(env, 'ops_lookup_index', pendingIndexId);
  const rewardDocName = fsDocName(env, 'portal_ctv_rewards', rewardDocId);
  const creditEntryId = buildPilotIsolatedDocId(buildCreditEntryId(key, loyaltyCycle), envTag);
  const creditDocName = fsDocName(env, 'portal_loyalty_ledger', creditEntryId);

  const snapMap = await tx.batchGet([pendingDocName, rewardDocName, creditDocName]);
  if (snapMap.get(creditDocName)?.exists) {
    return { queued: false, alreadyCredited: true, pendingIndexId };
  }
  const existingPending = snapMap.get(pendingDocName)?.data || null;
  const prevPts = existingPending && existingPending.status === 'PENDING_CHECKOUT'
    ? Math.max(0, Number(existingPending.pendingPoints) || 0)
    : 0;
  const rewardData = snapMap.get(rewardDocName)?.data || {};
  const nextRewardPending = Math.max(0, (Number(rewardData.pendingPoints) || 0) - prevPts + pts);
  const nowIso = new Date().toISOString();

  tx.set('ops_lookup_index', pendingIndexId, {
    indexId: pendingIndexId,
    kind: 'loyalty_pending',
    dataEnv: envTag,
    status: 'PENDING_CHECKOUT',
    ctvUid: uid,
    ctvShortCode: String(ctvShortCode || ''),
    orderCode,
    sourceCtvRequestId: String(sourceCtvRequestId || ''),
    canonicalLoyaltyKey: key,
    loyaltyCycle: Math.max(1, Math.floor(Number(loyaltyCycle) || 1)),
    checkOut: String(checkOut || '').slice(0, 10),
    roomNights: nights,
    pendingPoints: pts,
    pointsPerRoomNight: Number(pointsPerRoomNight) || 1,
    sourceChannel: sourceChannel === 'zalo' ? 'zalo' : 'web',
    salesEmail: String(salesEmail || '').toLowerCase(),
    branch: String(branch || ''),
    actorEmail,
    createdAt: existingPending?.createdAt || nowIso,
    updatedAt: nowIso
  });

  tx.set('portal_ctv_rewards', rewardDocId, {
    ...rewardData,
    uid: rewardData.uid || uid,
    ctvUid: uid,
    dataEnv: envTag,
    usablePoints: Math.max(0, Number(rewardData.usablePoints) || 0),
    pendingPoints: nextRewardPending,
    tierPoints: Math.max(0, Number(rewardData.tierPoints) || 0),
    pointDebt: Math.max(0, Number(rewardData.pointDebt) || 0),
    tierKey: rewardData.tierKey || 'SILVER',
    tierLabel: rewardData.tierLabel || 'Hạng Bạc',
    updatedAt: nowIso
  });

  return { queued: true, pendingIndexId, pendingPoints: pts, totalPendingPoints: nextRewardPending };
}

/**
 * v6.8.13 (#5): Promote a matured pending loyalty item (after check-out & 100% paid) into usablePoints + ledger.
 */
export async function maturePendingLoyaltyInTx(tx, env, {
  pendingDoc,
  tiers = DEFAULT_TIERS,
  actorEmail = 'system:loyalty_mature',
  nowMs = Date.now(),
  allowPilotIsolated = true
} = {}) {
  if (!pendingDoc || pendingDoc.status !== 'PENDING_CHECKOUT') {
    return { matured: false, reason: 'NOT_PENDING' };
  }
  const dataEnv = pendingDoc.dataEnv === 'pilot' ? 'pilot' : 'live';
  if (dataEnv === 'pilot' && allowPilotIsolated !== true) {
    throw Object.assign(new Error('PILOT_FIREWALL_BLOCKED:credit_live_loyalty'), { status: 403 });
  }
  if (!isOrderCheckedOutVn(pendingDoc.checkOut, nowMs)) {
    return { matured: false, reason: 'BEFORE_CHECKOUT' };
  }
  const uid = cleanLoyaltyDocId(pendingDoc.ctvUid);
  const pendingIndexId = cleanLoyaltyDocId(pendingDoc.indexId || `loyalty_pending__${dataEnv}__${pendingDoc.canonicalLoyaltyKey}`);
  const rewardDocId = buildPilotIsolatedDocId(uid, dataEnv);
  const creditRes = await creditCtvLoyaltyBatchForSingleCtvInTx(tx, env, {
    ctvUid: uid,
    orders: [{
      orderCode: pendingDoc.orderCode,
      sourceCtvRequestId: pendingDoc.sourceCtvRequestId || '',
      loyaltyCycle: pendingDoc.loyaltyCycle || 1,
      roomNights: pendingDoc.roomNights || 0,
      sourceChannel: pendingDoc.sourceChannel || 'web',
      ctvShortCode: pendingDoc.ctvShortCode || ''
    }],
    pointsPerRoomNight: pendingDoc.pointsPerRoomNight || 1,
    tiers,
    actorEmail,
    dataEnv,
    allowPilotIsolated
  });

  const nowIso = new Date().toISOString();
  const snapMap = await tx.batchGet([fsDocName(env, 'portal_ctv_rewards', rewardDocId)]);
  const rewardData = snapMap.get(fsDocName(env, 'portal_ctv_rewards', rewardDocId))?.data || {};
  const deductPending = Math.max(0, Number(pendingDoc.pendingPoints) || 0);
  const nextPending = Math.max(0, (Number(rewardData.pendingPoints) || 0) - deductPending);

  tx.set('portal_ctv_rewards', rewardDocId, {
    ...rewardData,
    uid: rewardData.uid || uid,
    ctvUid: uid,
    dataEnv,
    pendingPoints: nextPending,
    updatedAt: nowIso
  });

  tx.set('ops_lookup_index', pendingIndexId, {
    ...pendingDoc,
    status: 'MATURED_CREDITED',
    maturedAt: nowIso,
    updatedAt: nowIso
  });

  return {
    matured: creditRes.credited.length > 0,
    credited: creditRes.credited,
    skipped: creditRes.skipped,
    pendingIndexId,
    nextPending
  };
}
