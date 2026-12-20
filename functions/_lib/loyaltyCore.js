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
  dataEnv = 'live'
} = {}) {
  if (dataEnv === 'pilot') {
    throw Object.assign(new Error('PILOT_FIREWALL_BLOCKED:credit_live_loyalty'), { status: 403 });
  }
  const uid = cleanLoyaltyDocId(ctvUid);
  if (!uid || !orders.length) return { credited: [], skipped: [] };

  const rewardDocName = fsDocName(env, 'portal_ctv_rewards', uid);
  const entryMeta = orders.map((o) => {
    const key = buildCanonicalLoyaltyKey(o.sourceCtvRequestId, o.orderCode);
    const cycle = Math.max(1, Math.floor(Number(o.loyaltyCycle) || 1));
    const entryId = buildCreditEntryId(key, cycle);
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
      orderCode: em.order.orderCode,
      canonicalLoyaltyKey: em.key,
      loyaltyCycle: em.cycle,
      type: 'CREDIT',
      roomNights: nights,
      pointsDelta: rawPts,
      debtOffset: debtReduced,
      actorEmail,
      createdAt: nowIso
    });
    credited.push({ orderCode: em.order.orderCode, entryId: em.entryId, roomNights: nights, pointsAwarded: rawPts });
  }

  if (credited.length > 0) {
    const tier = resolveTierForPoints(tierPoints, tiers);
    tx.set('portal_ctv_rewards', uid, {
      ...rewardData,
      uid: rewardData.uid || uid,
      ctvUid: uid,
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
  dataEnv = 'live'
} = {}) {
  if (dataEnv === 'pilot') {
    throw Object.assign(new Error('PILOT_FIREWALL_BLOCKED:credit_live_loyalty'), { status: 403 });
  }
  const uid = cleanLoyaltyDocId(ctvUid);
  const key = buildCanonicalLoyaltyKey(sourceCtvRequestId, orderCode);
  const revId = buildReversalEntryId(key, loyaltyCycle);
  const rewardDocName = fsDocName(env, 'portal_ctv_rewards', uid);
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

  const tier = resolveTierForPoints(tierPoints, tiers);
  const nowIso = new Date().toISOString();

  tx.set('portal_loyalty_ledger', revId, {
    entryId: revId,
    ctvUid: uid,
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

  tx.set('portal_ctv_rewards', uid, {
    ...rewardData,
    uid: rewardData.uid || uid,
    ctvUid: uid,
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
  dataEnv = 'live'
} = {}) {
  if (dataEnv === 'pilot') {
    throw Object.assign(new Error('PILOT_FIREWALL_BLOCKED:credit_live_loyalty'), { status: 403 });
  }
  const delta = Math.trunc(Number(deltaNights) || 0);
  if (delta === 0) return { adjusted: false };

  const uid = cleanLoyaltyDocId(ctvUid);
  const key = buildCanonicalLoyaltyKey(sourceCtvRequestId, orderCode);
  const isRev = delta < 0;
  const entryId = buildDeltaEntryId(key, adjSeq, isRev);
  const rewardDocName = fsDocName(env, 'portal_ctv_rewards', uid);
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

  const tier = resolveTierForPoints(tierPoints, tiers);
  const nowIso = new Date().toISOString();

  tx.set('portal_loyalty_ledger', entryId, {
    entryId,
    ctvUid: uid,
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

  tx.set('portal_ctv_rewards', uid, {
    ...rewardData,
    uid: rewardData.uid || uid,
    ctvUid: uid,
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
