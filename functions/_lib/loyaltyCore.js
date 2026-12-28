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
  Object.freeze({ key: 'SILVER', label: 'Hạng Bạc', minPoints: 0, webRatePerNight: 5, birthdayVoucherVnd: 50000, configured: true, locked: false, comingSoon: false }),
  Object.freeze({ key: 'GOLD', label: 'Hạng Vàng', minPoints: 200, webRatePerNight: 6, birthdayVoucherVnd: 100000, configured: true, locked: false, comingSoon: false }),
  Object.freeze({ key: 'DIAMOND', label: 'Hạng Kim cương', minPoints: 1000, webRatePerNight: 7, birthdayVoucherVnd: 200000, configured: true, locked: false, comingSoon: false }),
  Object.freeze({ key: 'PLATINUM', label: 'Hạng Platinum', minPoints: null, plannedWebRate: 8, webRatePerNight: null, birthdayVoucherVnd: null, configured: false, locked: true, comingSoon: true })
]);

export const LEGACY_DEFAULT_TIERS_V2026 = Object.freeze([
  Object.freeze({ key: 'SILVER', label: 'Hạng Bạc', minPoints: 0, configured: true }),
  Object.freeze({ key: 'GOLD', label: 'Hạng Vàng', minPoints: 100, configured: true }),
  Object.freeze({ key: 'DIAMOND', label: 'Hạng Kim cương', minPoints: 500, configured: true })
]);

export const TIER_ORDER_RANK = Object.freeze({
  SILVER: 1,
  GOLD: 2,
  DIAMOND: 3,
  PLATINUM: 4
});

export const TIER_WEB_USABLE_RATES_2027 = Object.freeze({
  SILVER: 5,
  GOLD: 6,
  DIAMOND: 7,
  PLATINUM: 8
});

export const BIRTHDAY_VOUCHER_RULES = Object.freeze({
  MIN_ORDER_VND: 1000000,
  VALID_DAYS: 30,
  MAX_PER_ORDER: 1,
  MAX_PER_YEAR: 1,
  ELIGIBLE_SERVICE_TYPES: Object.freeze(['hotel', 'villa', 'combo']),
  VALUE_BY_TIER_VND: Object.freeze({
    SILVER: 50000,
    GOLD: 100000,
    DIAMOND: 200000
  }),
  CTV_WEB_ONLY: true,
  NO_STACKING: true,
  NO_CASH_OR_CHANGE: true,
  EXPENSE_GROUP: 'MARKETING_EXPENSE',
  DEDUCTED_FROM_SALES_COMMISSION: false
});

export const OUTSIDE_WEB_POLICY_NOTE_VI = 'Đặt ngoài Web: 1 điểm/đêm phòng, áp dụng cho mọi hạng.';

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
    if (svcType !== 'hotel' && svcType !== 'villa') continue;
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
 * v6.8.13 (#5) & v6.10.7 (T25-M07): Tier resolver respecting `configured: false`, `locked: true`, `comingSoon: true`,
 * and `recognizedMinTierKey` (zero retroactive downgrade when moving 100->200 / 500->1000).
 */
export function resolveTierForPointsV6813(tierPoints, tiers = DEFAULT_TIERS, opts = {}) {
  const pts = Math.max(0, Number(tierPoints) || 0);
  const rawList = Array.isArray(tiers) && tiers.length ? tiers : DEFAULT_TIERS;
  const configuredTiers = rawList
    .filter((t) => t && (
      t.key === 'SILVER'
      || (t.configured !== false && t.locked !== true && t.comingSoon !== true && t.minPoints !== null && t.minPoints !== undefined)
    ))
    .slice()
    .sort((a, b) => (Number(a.minPoints) || 0) - (Number(b.minPoints) || 0));
  const fallbackSilver = { key: 'SILVER', label: 'Hạng Bạc', minPoints: 0, webRatePerNight: 5, birthdayVoucherVnd: 50000, configured: true };
  let active = configuredTiers[0] || fallbackSilver;
  for (const t of configuredTiers) {
    if (pts >= (Number(t.minPoints) || 0)) active = t;
  }

  let protectedByRecognizedFloor = false;
  const floorKey = String(opts?.recognizedMinTierKey || '').trim().toUpperCase();
  if (floorKey && TIER_ORDER_RANK[floorKey]) {
    const floorTier = configuredTiers.find((t) => String(t.key || '').toUpperCase() === floorKey);
    if (floorTier && (TIER_ORDER_RANK[floorKey] || 0) > (TIER_ORDER_RANK[active.key] || 0)) {
      active = floorTier;
      protectedByRecognizedFloor = true;
    }
  }

  const nextConfigured = configuredTiers.find((t) => (Number(t.minPoints) || 0) > (Number(active.minPoints) || 0)) || null;
  const unconfiguredUpper = rawList.filter((t) => t && t.key !== 'SILVER' && (t.configured === false || t.locked === true || t.comingSoon === true));
  return {
    ...active,
    protectedByRecognizedFloor,
    recognizedMinTierKey: floorKey || active.key,
    nextTier: nextConfigured,
    pointsToNextTier: nextConfigured ? Math.max(0, (Number(nextConfigured.minPoints) || 0) - pts) : 0,
    unconfiguredTiers: unconfiguredUpper.map((t) => ({
      key: t.key,
      label: t.label || t.key,
      status: t.comingSoon === true || t.locked === true ? 'Sắp ra mắt' : 'Chưa cấu hình',
      locked: t.locked === true,
      comingSoon: t.comingSoon === true
    }))
  };
}

export function resolveTierForPoints(tierPoints, tiers = DEFAULT_TIERS, opts = {}) {
  return resolveTierForPointsV6813(tierPoints, tiers, opts);
}

/**
 * v6.10.7 (T25-M07): Resolve usable rate/night for a CTV tier under 2027 5/6/7 policy.
 * Platinum stays locked until an explicit threshold is configured by Founder.
 */
export function resolveUsableRateForTier2027(tierKey = 'SILVER', config = {}) {
  const key = String(tierKey || 'SILVER').trim().toUpperCase();
  const tierRates = config?.tierWebRates && typeof config.tierWebRates === 'object'
    ? config.tierWebRates
    : TIER_WEB_USABLE_RATES_2027;
  if (key === 'PLATINUM') {
    const platUnlocked = Boolean(config?.platinumEnabled === true && Number(config?.platinumMinPoints) > 1000);
    if (!platUnlocked) return Math.max(1, Number(tierRates.DIAMOND) || 7);
    return Math.max(1, Number(tierRates.PLATINUM) || 8);
  }
  if (key === 'DIAMOND') return Math.max(1, Number(tierRates.DIAMOND) || 7);
  if (key === 'GOLD') return Math.max(1, Number(tierRates.GOLD) || 6);
  return Math.max(1, Number(config?.webPointsPerRoomNight ?? tierRates.SILVER) || 5);
}

/**
 * v6.10.7 (T25-M07): Founder impact report when moving tier thresholds 100->200 & 500->1.000.
 * Computes affected CTVs and proves 0 retroactive downgrades via recognizedMinTierKey.
 */
export function buildLoyaltyThresholdImpactReport(rewardsList = [], {
  oldTiers = LEGACY_DEFAULT_TIERS_V2026,
  newTiers = DEFAULT_TIERS
} = {}) {
  const affected = [];
  let totalChecked = 0;
  let downgradedCount = 0;

  for (const rw of (Array.isArray(rewardsList) ? rewardsList : [])) {
    if (!rw || typeof rw !== 'object') continue;
    totalChecked += 1;
    const tp = Math.max(0, Number(rw.tierPoints) || 0);
    const oldTier = resolveTierForPointsV6813(tp, oldTiers);
    const rawNewTier = resolveTierForPointsV6813(tp, newTiers);
    const recognizedFloor = String(rw.recognizedMinTierKey || rw.tierKey || oldTier.key || 'SILVER').toUpperCase();
    const effectiveFloor = (TIER_ORDER_RANK[oldTier.key] || 1) >= (TIER_ORDER_RANK[recognizedFloor] || 1)
      ? oldTier.key
      : recognizedFloor;
    const protectedTier = resolveTierForPointsV6813(tp, newTiers, { recognizedMinTierKey: effectiveFloor });
    const wouldDropWithoutProtection = (TIER_ORDER_RANK[rawNewTier.key] || 1) < (TIER_ORDER_RANK[oldTier.key] || 1);
    if ((TIER_ORDER_RANK[protectedTier.key] || 1) < (TIER_ORDER_RANK[oldTier.key] || 1)) {
      downgradedCount += 1;
    }
    if (wouldDropWithoutProtection) {
      affected.push({
        ctvUid: String(rw.ctvUid || rw.uid || ''),
        ctvShortCode: String(rw.ctvShortCode || rw.ctvCode || ''),
        ctvName: String(rw.ctvName || rw.name || ''),
        tierPoints: tp,
        oldTierKey: oldTier.key,
        oldTierLabel: oldTier.label,
        newRawTierKey: rawNewTier.key,
        recognizedMinTierKey: effectiveFloor,
        preservedTierKey: protectedTier.key,
        preservedTierLabel: protectedTier.label,
        protectedByRecognizedFloor: true,
        pointsNeededForNewThreshold: Math.max(0, (Number(newTiers.find((t) => t.key === oldTier.key)?.minPoints) || 0) - tp)
      });
    }
  }

  return {
    totalChecked,
    affectedCount: affected.length,
    downgradedCount,
    zeroRetroactiveDowngrade: downgradedCount === 0,
    affected
  };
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
    const usableRate = Number(em.order.usablePointsPerRoomNight ?? pointsPerRoomNight) || 1;
    const tierRate = Number(em.order.tierPointsPerRoomNight ?? usableRate) || 1;
    const rawPts = Math.round(nights * usableRate);
    const rawTierPts = Math.round(nights * tierRate);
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
    tierPoints += rawTierPts;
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
      tierPointsDelta: rawTierPts,
      usableRatePerNight: usableRate,
      tierRatePerNight: tierRate,
      debtOffset: debtReduced,
      sourceChannel: em.order.sourceChannel || (em.order.sourceCtvRequestId ? 'web' : 'zalo'),
      ctvShortCode: em.order.ctvShortCode || '',
      actorEmail,
      createdAt: nowIso
    });
    credited.push({
      orderCode: em.order.orderCode,
      entryId: em.entryId,
      roomNights: nights,
      pointsAwarded: rawPts,
      tierPointsAwarded: rawTierPts
    });
  }

  if (credited.length > 0) {
    const prevFloor = String(rewardData.recognizedMinTierKey || rewardData.tierKey || '').trim().toUpperCase();
    const tier = resolveTierForPointsV6813(tierPoints, tiers, { recognizedMinTierKey: prevFloor });
    const nextFloor = (TIER_ORDER_RANK[tier.key] || 1) >= (TIER_ORDER_RANK[prevFloor] || 1) ? tier.key : prevFloor;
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
      recognizedMinTierKey: nextFloor,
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

  const tier = resolveTierForPointsV6813(tierPoints, tiers, {
    recognizedMinTierKey: String(rewardData.recognizedMinTierKey || rewardData.tierKey || '').trim().toUpperCase()
  });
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

  const tier = resolveTierForPointsV6813(tierPoints, tiers, {
    recognizedMinTierKey: String(rewardData.recognizedMinTierKey || rewardData.tierKey || '').trim().toUpperCase()
  });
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
  tierPointsPerRoomNight = null,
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
    tierPointsPerRoomNight: Number(tierPointsPerRoomNight ?? pointsPerRoomNight) || 1,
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
      usablePointsPerRoomNight: pendingDoc.pointsPerRoomNight || 1,
      tierPointsPerRoomNight: pendingDoc.tierPointsPerRoomNight || pendingDoc.pointsPerRoomNight || 1,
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

/* ============================================================================
 * Batch 3 (v6.8.30 — Thẻ 19 #2, #3, #16, #17) Pure Shared Engines
 * ============================================================================ */

export const SALES_POINTS_RULES = Object.freeze({
  REFERRAL_CTV_VERIFIED: 5,
  FIRST_WEB_ORDER: 20,
  NEXT_WEB_ORDER: 5,
  OUTSIDE_WEB_ORDER: 1,
  QR_AUTO_PAID: 1,
  POINT_VALUE_VND: 1000,
  PAYOUT_MULTIPLE_VND: 100000,
  PAYOUT_MULTIPLE_POINTS: 100,
  MILESTONE_100_CTV_COUNT: 100,
  MILESTONE_100_CTV_BONUS_VND: 1000000,
  ACCOUNTING_EXPENSE_GROUP: 'MARKETING_EXPENSE'
});

export const CTV_POINTS_CHANNEL_RATES = Object.freeze({
  WEB_POINTS_PER_ROOM_NIGHT: 5,
  LEGACY_WEB_POINTS_PER_ROOM_NIGHT: 2,
  OUTSIDE_WEB_POINTS_PER_ROOM_NIGHT: 1,
  POINT_VALUE_VND: 1000,
  DEFAULT_WEB_5PTS_EFFECTIVE_FROM: '2027-01-01'
});

function normalizeLoyaltyIsoDate(raw) {
  const s = String(raw || '').trim();
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  return m ? m[1] : '';
}

function isOrderWebChannel(order = {}, sourceChannel = '') {
  const explicit = String(sourceChannel || order?.sourceChannel || order?.bookingChannel || '').trim().toLowerCase();
  if (explicit === 'web' || explicit === 'ctv_web' || explicit === 'portal_web') return true;
  if (explicit === 'outside_web' || explicit === 'offline' || explicit === 'manual' || explicit === 'sales_manual') return false;
  return Boolean(order?.sourceCtvRequestId || order?.ctvWebVerified === true);
}

/**
 * T23-M02 ([2.1] & [2.2]): Pure zero-retroactivity CTV point-rate resolver.
 * - Priority 1: Always honors frozen `order.loyaltyPointsPerRoomNightSnapshot` (never recomputes).
 * - Priority 2: Outside-web channel always uses `outsideWebPointsPerRoomNight` (default 1).
 * - Priority 3: Web channel compares `order.bookingDate` (fallback `createdAt`) against `effectiveFrom`
 *   (default `2027-01-01`): orders booked BEFORE `effectiveFrom` strictly keep legacy 2 pts/night;
 *   orders booked ON/AFTER `effectiveFrom` receive 5 pts/night (configurable by Founder for future policies).
 */
export function resolveCtvPointRateForOrder({ order = {}, config = {}, sourceChannel = '', items = null, nowMs = null, previewActivePolicy = false } = {}) {
  const isWeb = isOrderWebChannel(order, sourceChannel);
  const channel = isWeb ? 'web' : 'outside_web';
  const effectiveFrom = normalizeLoyaltyIsoDate(
    config?.webPointsEffectiveFrom || config?.effectiveFrom
  ) || CTV_POINTS_CHANNEL_RATES.DEFAULT_WEB_5PTS_EFFECTIVE_FROM;

  const snapRate = Number(order?.loyaltyPointsPerRoomNightSnapshot);
  const snapTierRate = Number(order?.loyaltyTierPointsPerRoomNightSnapshot);
  const lockedTierKey = String(order?.loyaltyTierSnapshot || order?.ctvTierAtBooking || '').trim().toUpperCase();
  if (Number.isFinite(snapRate) && snapRate > 0) {
    const resolvedTierRate = Number.isFinite(snapTierRate) && snapTierRate > 0
      ? Math.round(snapTierRate)
      : (isWeb ? Math.min(Math.round(snapRate), CTV_POINTS_CHANNEL_RATES.WEB_POINTS_PER_ROOM_NIGHT) : Math.round(snapRate));
    return {
      ratePerNight: Math.round(snapRate),
      usableRatePerNight: Math.round(snapRate),
      tierRatePerNight: resolvedTierRate,
      tierKey: lockedTierKey || 'SILVER',
      policyVersion: Math.max(1, Number(order?.loyaltyPolicyVersion) || 1),
      sourceChannel: channel,
      isWeb,
      effectiveFrom,
      source: 'order_snapshot'
    };
  }

  const outsideRate = Math.max(
    1,
    Math.round(Number(config?.outsideWebPointsPerRoomNight) || CTV_POINTS_CHANNEL_RATES.OUTSIDE_WEB_POINTS_PER_ROOM_NIGHT)
  );
  if (!isWeb) {
    return {
      ratePerNight: outsideRate,
      usableRatePerNight: outsideRate,
      tierRatePerNight: outsideRate,
      tierKey: lockedTierKey || 'SILVER',
      policyVersion: Math.max(1, Number(config?.policyVersion) || 2),
      sourceChannel: 'outside_web',
      isWeb: false,
      effectiveFrom,
      source: 'outside_web_rate'
    };
  }

  let bookingDateIso = normalizeLoyaltyIsoDate(order?.bookingDate)
    || normalizeLoyaltyIsoDate(order?.createdAt);
  if (!bookingDateIso && previewActivePolicy !== true) {
    if (Number.isFinite(Number(nowMs)) && Number(nowMs) > 0) {
      bookingDateIso = getVnTodayIso(Number(nowMs));
    } else {
      const candidateItems = Array.isArray(items) ? items : (Array.isArray(order?.items) ? order.items : []);
      const checkIns = candidateItems
        .map((it) => normalizeLoyaltyIsoDate(it?.checkIn))
        .filter(Boolean)
        .sort();
      if (checkIns.length > 0) bookingDateIso = checkIns[0];
    }
  }
  const legacyWebRate = Math.max(
    1,
    Math.round(Number(config?.legacyWebPointsPerRoomNight) || CTV_POINTS_CHANNEL_RATES.LEGACY_WEB_POINTS_PER_ROOM_NIGHT)
  );
  const baseWebTierRate = Math.max(
    1,
    Math.round(Number(config?.webPointsPerRoomNight) || CTV_POINTS_CHANNEL_RATES.WEB_POINTS_PER_ROOM_NIGHT)
  );
  const activeTierKey = lockedTierKey || 'SILVER';
  const activeUsableRate = lockedTierKey
    ? resolveUsableRateForTier2027(activeTierKey, config)
    : baseWebTierRate;

  if (previewActivePolicy !== true && bookingDateIso && bookingDateIso < effectiveFrom) {
    return {
      ratePerNight: legacyWebRate,
      usableRatePerNight: legacyWebRate,
      tierRatePerNight: legacyWebRate,
      tierKey: activeTierKey,
      policyVersion: 1,
      sourceChannel: 'web',
      isWeb: true,
      effectiveFrom,
      bookingDate: bookingDateIso,
      source: 'legacy_before_effective_from'
    };
  }

  return {
    ratePerNight: activeUsableRate,
    usableRatePerNight: activeUsableRate,
    tierRatePerNight: baseWebTierRate,
    tierKey: activeTierKey,
    policyVersion: Math.max(2, Number(config?.policyVersion) || 2),
    sourceChannel: 'web',
    isWeb: true,
    effectiveFrom,
    bookingDate: bookingDateIso,
    source: 'active_web_policy'
  };
}

/**
 * T23-M02 ([2.2]): Exact reversal points on cancel/refund — NEVER multiplies legacy orders by future 5-pt rate.
 * Priority: order.loyaltyCreditedPoints -> |ledgerDoc.pointsDelta| -> creditedNights * bookingDate-anchored rate.
 */
export function resolveOrderReversalPoints({ order = {}, ledgerDoc = null, config = {}, creditedNights = 0 } = {}) {
  const directCredited = Number(order?.loyaltyCreditedPoints);
  if (Number.isFinite(directCredited) && directCredited > 0) {
    return { pointsToReverse: Math.round(directCredited), source: 'order_credited_points' };
  }
  const ledgerDelta = Math.abs(Number(ledgerDoc?.pointsDelta || ledgerDoc?.points || 0));
  if (Number.isFinite(ledgerDelta) && ledgerDelta > 0) {
    return { pointsToReverse: Math.round(ledgerDelta), source: 'ledger_doc_delta' };
  }
  const nights = Math.max(0, Number(creditedNights || order?.creditedRoomNights || 0) || 0);
  if (nights <= 0) {
    return { pointsToReverse: 0, source: 'zero_nights' };
  }
  const rateInfo = resolveCtvPointRateForOrder({ order, config });
  return {
    pointsToReverse: Math.round(nights * rateInfo.ratePerNight),
    ratePerNight: rateInfo.ratePerNight,
    source: `fallback_${rateInfo.source}`
  };
}

export const VOUCHER_PROGRAM_DEFAULTS = Object.freeze({
  WELCOME: Object.freeze({
    id: 'voucher_welcome_200k',
    sourceType: 'WELCOME',
    title: 'Voucher Chào mừng CTV mới 200.000đ',
    valueVnd: 200000,
    expiryDays: 60,
    maxRedemptions: 100,
    budgetVnd: 20000000,
    productScope: 'COMMIT_VOUCHER_ONLY',
    firstWebOrderOnly: true,
    enabled: false,
    expenseGroup: 'MARKETING_EXPENSE',
    policyVersion: 1
  }),
  POINT_REDEEM: Object.freeze({
    id: 'voucher_point_redeem',
    sourceType: 'POINT_REDEEM',
    title: 'Đổi điểm lấy Voucher Times Travel',
    tiers: Object.freeze([
      Object.freeze({ points: 50, valueVnd: 50000 }),
      Object.freeze({ points: 100, valueVnd: 100000 }),
      Object.freeze({ points: 150, valueVnd: 150000 }),
      Object.freeze({ points: 200, valueVnd: 200000 })
    ]),
    expiryDays: 180,
    productScope: 'ALL_SYSTEM',
    holdHours: 24,
    ctvWebOnly: true,
    enabled: false,
    expenseGroup: 'MARKETING_EXPENSE',
    policyVersion: 1
  })
});

export const BIRTHDAY_VOUCHER_PROGRAM_DEFAULT = Object.freeze({
  id: 'voucher_birthday_ctv',
  sourceType: 'BIRTHDAY',
  title: 'Voucher Sinh nhật CTV',
  valueByTierVnd: BIRTHDAY_VOUCHER_RULES.VALUE_BY_TIER_VND,
  minOrderVnd: BIRTHDAY_VOUCHER_RULES.MIN_ORDER_VND,
  expiryDays: BIRTHDAY_VOUCHER_RULES.VALID_DAYS,
  eligibleServiceTypes: BIRTHDAY_VOUCHER_RULES.ELIGIBLE_SERVICE_TYPES,
  maxPerOrder: 1,
  maxPerYear: 1,
  ctvWebOnly: true,
  noStacking: true,
  noCashOrChange: true,
  enabled: true,
  expenseGroup: 'MARKETING_EXPENSE',
  deductedFromSalesCommission: false,
  policyVersion: 2
});

export const DEAL_HOT_DEFAULT_TEMPLATES = Object.freeze([
  Object.freeze({
    id: 'deal_hot_weekly',
    templateKey: 'WEEKLY_DEAL_HOT',
    title: 'Deal Hot tuần này',
    subtitle: 'Ưu đãi chọn lọc mở bán trong tuần',
    enabled: false,
    scheduleType: 'weekly',
    startDayOfWeekVn: 1,
    startHourVn: 9,
    endDayOfWeekVn: 0,
    endHourVn: 23,
    timezone: 'Asia/Ho_Chi_Minh',
    products: Object.freeze([]),
    maxQuota: 0,
    budgetVnd: 0,
    bannerDesktopUrl: '',
    bannerMobileUrl: ''
  }),
  Object.freeze({
    id: 'deal_hot_weekend',
    templateKey: 'WEEKEND_DEAL',
    title: 'Deal cuối tuần',
    subtitle: 'Thứ 6 09:00 đến Chủ nhật (giờ Việt Nam)',
    enabled: false,
    scheduleType: 'weekend_fri9_sun',
    startDayOfWeekVn: 5,
    startHourVn: 9,
    endDayOfWeekVn: 0,
    endHourVn: 23,
    timezone: 'Asia/Ho_Chi_Minh',
    products: Object.freeze([]),
    maxQuota: 0,
    budgetVnd: 0,
    bannerDesktopUrl: '',
    bannerMobileUrl: ''
  }),
  Object.freeze({
    id: 'deal_hot_flash',
    templateKey: 'FLASH_DEAL',
    title: 'Flash Deal',
    subtitle: 'Mở bán khung giờ ngắn — số lượng có hạn',
    enabled: false,
    scheduleType: 'fixed_window',
    startIsoVn: '',
    endIsoVn: '',
    timezone: 'Asia/Ho_Chi_Minh',
    products: Object.freeze([]),
    maxQuota: 0,
    budgetVnd: 0,
    bannerDesktopUrl: '',
    bannerMobileUrl: ''
  })
]);

/**
 * 4 atomic anti-duplicate keys for Sales Points Ledger (#2):
 *   REFERRAL+CTV_ID | FIRST_WEB_ORDER+CTV_ID | NEXT_ORDER+ROOT_ORDER_CODE | QR_PAID+ROOT_ORDER_CODE
 */
export function buildSalesPointDedupKey(eventType, entityId) {
  const t = String(eventType || '').trim().toUpperCase();
  const id = cleanLoyaltyDocId(String(entityId || '').trim().toUpperCase());
  const allowed = new Set(['REFERRAL', 'FIRST_WEB_ORDER', 'NEXT_ORDER', 'QR_PAID']);
  if (!allowed.has(t) || !id) return '';
  return `${t}__${id}`;
}

/**
 * Net payable after voucher discount (#2): e.g. 5,000,000 - 200,000 = 4,800,000.
 * Reaching 100% of netPayable qualifies immediately for Sales points without waiting for check-out.
 */
export function isOrderPaidEnoughAfterVoucher(order = {}) {
  const gross = Math.max(0, Number(order.totalReceivable ?? order.grossTotal ?? 0) || 0);
  const voucherDiscount = Math.max(0, Number(order.voucherDiscountVnd ?? 0) || 0);
  const netPayable = Math.max(0, gross - voucherDiscount);
  const actualReceived = Math.max(0, Number(order.actualReceived ?? order.netCustomerReceived ?? 0) || 0);
  if (netPayable <= 0) return false;
  return actualReceived >= netPayable;
}

/**
 * Sales period payout in strict multiples of 100,000 VND (100 points), carrying remainder forward (#16).
 */
export function computeSalesPayoutClosure(availablePoints = 0) {
  const pts = Math.max(0, Math.floor(Number(availablePoints) || 0));
  const payoutUnits = Math.floor(pts / SALES_POINTS_RULES.PAYOUT_MULTIPLE_POINTS);
  const pointsRedeemed = payoutUnits * SALES_POINTS_RULES.PAYOUT_MULTIPLE_POINTS;
  const payoutVnd = payoutUnits * SALES_POINTS_RULES.PAYOUT_MULTIPLE_VND;
  const carriedForwardPoints = pts - pointsRedeemed;
  return {
    availablePoints: pts,
    pointsRedeemed,
    payoutVnd,
    carriedForwardPoints,
    expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
    deductedFromCommission: false
  };
}

/**
 * CTV points calculator (v6.9.3 T23-M02): Hotel/Villa room-nights only.
 * Web = 5 pts/night (from effectiveFrom 2027-01-01; legacy pre-effectiveFrom = 2 pts/night), Outside Web = 1 pt/night.
 */
export function computeCtvPointsForOrder(items = [], sourceChannel = 'web', opts = {}) {
  const roomNights = computeEligibleHotelRoomNights(items);
  const rateInfo = resolveCtvPointRateForOrder({
    order: opts?.order || {},
    config: opts?.config || {},
    sourceChannel,
    items,
    nowMs: opts?.nowMs,
    previewActivePolicy: opts?.previewActivePolicy === true
  });
  const usableRate = rateInfo.usableRatePerNight ?? rateInfo.ratePerNight;
  const tierRate = rateInfo.tierRatePerNight ?? rateInfo.ratePerNight;
  return {
    roomNights,
    ratePerNight: usableRate,
    usableRatePerNight: usableRate,
    tierRatePerNight: tierRate,
    tierKey: rateInfo.tierKey || 'SILVER',
    policyVersion: rateInfo.policyVersion,
    effectiveFrom: rateInfo.effectiveFrom,
    points: roomNights * usableRate,
    usablePoints: roomNights * usableRate,
    tierPoints: roomNights * tierRate,
    valueVnd: roomNights * usableRate * CTV_POINTS_CHANNEL_RATES.POINT_VALUE_VND,
    sourceChannel: rateInfo.sourceChannel
  };
}

/**
 * Canonical C/D/K customer/CTV code formatter (#3.2):
 * C0001..C9999 -> C10000 (CTV), D0001.. (Agency/Đại lý), K0001.. (Retail/Khách lẻ), never resets yearly.
 */
export function formatCanonicalCdkCode(customerType = 'ctv', seq = 1) {
  const t = String(customerType || 'ctv').trim().toLowerCase();
  let prefix = 'C';
  if (t === 'agency' || t === 'dai_ly' || t === 'd') prefix = 'D';
  else if (t === 'retail' || t === 'khach_le' || t === 'k') prefix = 'K';
  const n = Math.max(1, Math.floor(Number(seq) || 1));
  const digits = n >= 10000 ? String(n) : String(n).padStart(4, '0');
  return `${prefix}${digits}`;
}

export function isCanonicalCdkCode(raw) {
  return /^[CDK]\d{4,}$/.test(String(raw || '').trim().toUpperCase());
}

/**
 * 7 server-side anti-fraud rules Q1-Q7 (#3.4):
 *   Q1: Unique verified phone (duplicate phone blocked/quarantined)
 *   Q2: Valid OTP & approved CTV before any referral/order point credit
 *   Q3: Self-referral / staff own-phone blocked
 *   Q4: Split-order / duplicate root order code blocked
 *   Q5: Unpaid / underpaid (< 100% net payable after voucher) blocked
 *   Q6: Cancelled / refunded order triggers next-period reversal (blocks positive credit)
 *   Q7: Negative point balance / point debt blocks voucher redemption until offset
 */
export function evaluateLoyaltyAntiFraudQ1ToQ7(ctx = {}) {
  const violations = [];
  if (ctx.duplicatePhone === true) violations.push('Q1_DUPLICATE_PHONE');
  if (ctx.otpVerified === false || ctx.ctvApproved === false) violations.push('Q2_UNVERIFIED_OR_UNAPPROVED_CTV');
  if (ctx.isSelfReferral === true) violations.push('Q3_SELF_REFERRAL_BLOCKED');
  if (ctx.duplicateRootOrder === true) violations.push('Q4_DUPLICATE_ROOT_ORDER');
  if (ctx.paidInFull === false) violations.push('Q5_NOT_PAID_100PCT');
  if (ctx.isCancelledOrRefunded === true) violations.push('Q6_CANCELLED_ORDER_REVERSAL_ONLY');
  if (Number(ctx.pointDebt || 0) > 0 && ctx.actionType === 'redeem_voucher') violations.push('Q7_NEGATIVE_BALANCE_REDEEM_LOCKED');
  return {
    ok: violations.length === 0,
    violations
  };
}

/**
 * Voucher hold expiry (24 hours) & cancellation return policy (#16.4):
 * - Auto-releases hold after 24h ONLY if no order created & no deposit paid.
 * - Full cancel returns exact same voucher code if unexpired (NEVER refunds extra points); expired -> EXPIRED.
 */
export function evaluateVoucherCancelReturn(voucher = {}, { nowMs = Date.now(), isFullCancel = true } = {}) {
  if (!isFullCancel) {
    return { action: 'KEEP_USED_PARTIAL_CANCEL', nextStatus: voucher.status || 'USED', refundPoints: 0 };
  }
  const expMs = Date.parse(String(voucher.expiresAt || ''));
  const stillValid = Number.isFinite(expMs) && expMs > nowMs;
  if (stillValid) {
    return {
      action: 'RETURN_EXACT_VOUCHER_CODE',
      nextStatus: 'AVAILABLE',
      voucherCode: String(voucher.voucherCode || ''),
      refundPoints: 0
    };
  }
  return {
    action: 'MARK_EXPIRED_NO_POINT_REFUND',
    nextStatus: 'EXPIRED',
    voucherCode: String(voucher.voucherCode || ''),
    refundPoints: 0
  };
}

/**
 * Deal Hot UTC+7 scheduler & pre-publish validator (#17):
 * - Default OFF 100%; never displays when disabled or 0 valid/in-stock products.
 * - Pre-publish validator flags products whose rate expiry date < todayVnIso.
 */
export function evaluateDealHotScheduleVn(program = {}, nowMs = Date.now()) {
  if (!program || program.enabled !== true) {
    return { active: false, reason: 'DISABLED_DEFAULT_OFF', validProducts: [] };
  }
  const todayVn = getVnTodayIso(nowMs);
  const vnDate = new Date(Number(nowMs) + 7 * 3600 * 1000);
  const dow = vnDate.getUTCDay(); // 0=Sun, 5=Fri, 6=Sat
  const hour = vnDate.getUTCHours();

  let inWindow = true;
  if (program.scheduleType === 'weekend_fri9_sun') {
    inWindow = (dow === 5 && hour >= 9) || dow === 6 || dow === 0;
  } else if (program.scheduleType === 'fixed_window') {
    const startMs = Date.parse(String(program.startIsoVn || ''));
    const endMs = Date.parse(String(program.endIsoVn || ''));
    if (Number.isFinite(startMs) && nowMs < startMs) inWindow = false;
    if (Number.isFinite(endMs) && nowMs > endMs) inWindow = false;
  }
  if (!inWindow) {
    return { active: false, reason: 'OUTSIDE_VN_WINDOW', validProducts: [] };
  }
  const products = Array.isArray(program.products) ? program.products : [];
  const validProducts = products.filter((p) => {
    if (!p || p.disabled === true) return false;
    const stock = p.remainingQuota === undefined || p.remainingQuota === null ? 1 : Number(p.remainingQuota);
    if (stock <= 0) return false;
    const exp = String(p.rateValidTo || p.validTo || '').trim().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(exp) && exp < todayVn) return false;
    return true;
  });
  return {
    active: validProducts.length > 0,
    reason: validProducts.length > 0 ? 'ACTIVE' : 'NO_VALID_PRODUCTS',
    validProducts
  };
}

export function validateDealHotPrePublish(program = {}, nowMs = Date.now()) {
  const todayVn = getVnTodayIso(nowMs);
  const warnings = [];
  const products = Array.isArray(program?.products) ? program.products : [];
  for (const p of products) {
    if (!p || typeof p !== 'object') continue;
    const exp = String(p.rateValidTo || p.validTo || '').trim().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(exp) && exp < todayVn) {
      warnings.push({
        code: 'EXPIRED_PRODUCT_PRICE',
        productId: String(p.hotelId || p.id || ''),
        productName: String(p.title || p.hotelName || ''),
        rateValidTo: exp,
        message: `Sản phẩm "${p.title || p.hotelName || p.id}" đã hết hạn giá (${exp}) — không tự dùng lại cho lịch lặp.`
      });
    }
  }
  return {
    ok: warnings.length === 0,
    todayVn,
    warnings
  };
}

/* ============================================================================
 * v6.10.7 (Thẻ 25 #7 + T26-M02 — Wave 0 Birthday Voucher, Unclaimed Loyalty,
 * Single-Voucher-Per-Order Lock & Zero-Debt Order Loyalty Revocation)
 * ============================================================================ */

export function buildBirthdayVoucherCode(year, ctvCode) {
  const y = Math.max(2025, Math.min(2099, Math.floor(Number(year) || new Date().getUTCFullYear())));
  const cleanCode = String(ctvCode || 'CTV').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16) || 'CTV';
  return `BDAY${y}-${cleanCode}`;
}

export function buildSingleVoucherOrderLockDocId(dataEnv = 'pilot', requestId = '') {
  const envTag = dataEnv === 'live' ? 'live' : 'pilot';
  const cleanReq = cleanLoyaltyDocId(String(requestId || '').trim());
  if (!cleanReq) return '';
  return cleanLoyaltyDocId(`req_vc__${envTag}__${cleanReq}`);
}

export function buildUnclaimedLoyaltyDocId(dataEnv = 'pilot', canonicalKey = '') {
  const envTag = dataEnv === 'live' ? 'live' : 'pilot';
  const cleanKey = cleanLoyaltyDocId(canonicalKey);
  if (!cleanKey) return '';
  return cleanLoyaltyDocId(`unclaimed_loyalty__${envTag}__${cleanKey}`);
}

/**
 * Pure Birthday Voucher eligibility evaluator (T25-M07 + T26-M02):
 *   - Silver 50k | Gold 100k | Diamond 200k (Platinum locked)
 *   - Valid 30 days from birthday (UTC+7), 1 voucher/order, 1 time/year
 *   - Order >= 1,000,000 VND, Hotel/Villa/Combo only, Web-only by CTV (no stacking, no cash/change)
 */
export function evaluateBirthdayVoucherEligibility({
  ctvProfile = {},
  tierKey = 'SILVER',
  orderTotalVnd = 0,
  serviceType = 'hotel',
  channel = 'web',
  existingVouchers = [],
  nowMs = Date.now()
} = {}) {
  const normChannel = String(channel || 'web').trim().toLowerCase();
  if (normChannel !== 'web' && normChannel !== 'ctv_web') {
    return { eligible: false, errorCode: 'WEB_ONLY_VOUCHER', message: 'Ưu đãi sinh nhật chỉ áp dụng khi CTV tự đặt trên Web.' };
  }
  const birthRaw = String(ctvProfile?.birthDate || ctvProfile?.dob || '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(birthRaw);
  if (!m) {
    return { eligible: false, errorCode: 'MISSING_BIRTHDATE', message: 'Chưa có ngày sinh CTV để cấp voucher sinh nhật.' };
  }
  const bMonth = Number(m[2]);
  const bDay = Number(m[3]);
  const todayIso = getVnTodayIso(nowMs);
  const currentYear = Number(todayIso.slice(0, 4));
  const birthdayStartMs = Date.UTC(currentYear, bMonth - 1, bDay);
  const birthdayEndMs = birthdayStartMs + BIRTHDAY_VOUCHER_RULES.VALID_DAYS * 86400000;
  const todayParts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(todayIso);
  const todayMs = Date.UTC(Number(todayParts[1]), Number(todayParts[2]) - 1, Number(todayParts[3]));

  if (todayMs < birthdayStartMs || todayMs > birthdayEndMs) {
    return {
      eligible: false,
      errorCode: 'OUTSIDE_BIRTHDAY_WINDOW',
      message: 'Voucher sinh nhật chỉ có hiệu lực trong vòng 30 ngày kể từ ngày sinh.'
    };
  }
  const normSvc = String(serviceType || 'hotel').trim().toLowerCase();
  if (!BIRTHDAY_VOUCHER_RULES.ELIGIBLE_SERVICE_TYPES.includes(normSvc)) {
    return {
      eligible: false,
      errorCode: 'INELIGIBLE_SERVICE_SCOPE',
      message: 'Voucher sinh nhật chỉ áp dụng cho đơn Khách sạn, Villa hoặc Combo.'
    };
  }
  const totalVnd = Math.max(0, Math.round(Number(orderTotalVnd) || 0));
  if (totalVnd > 0 && totalVnd < BIRTHDAY_VOUCHER_RULES.MIN_ORDER_VND) {
    return {
      eligible: false,
      errorCode: 'BELOW_MIN_ORDER_VND',
      minOrderVnd: BIRTHDAY_VOUCHER_RULES.MIN_ORDER_VND,
      message: 'Đơn hàng phải từ 1.000.000đ trở lên để áp dụng voucher sinh nhật.'
    };
  }
  const expectedCode = buildBirthdayVoucherCode(currentYear, ctvProfile?.ctvCode || ctvProfile?.shortCode || ctvProfile?.uid || '');
  const alreadyHasYear = (Array.isArray(existingVouchers) ? existingVouchers : []).some((v) => {
    if (!v || v.status === 'VOIDED') return false;
    const isBday = String(v.sourceType || '').toUpperCase() === 'BIRTHDAY'
      || String(v.voucherCode || '').toUpperCase().startsWith(`BDAY${currentYear}-`);
    return isBday && Number(v.birthdayYear || currentYear) === currentYear;
  });
  if (alreadyHasYear) {
    return {
      eligible: false,
      errorCode: 'BIRTHDAY_VOUCHER_ALREADY_ISSUED_THIS_YEAR',
      voucherCode: expectedCode,
      message: 'CTV đã nhận voucher sinh nhật trong năm nay (tối đa 1 lần/năm).'
    };
  }
  const normTier = String(tierKey || 'SILVER').trim().toUpperCase();
  const valueVnd = BIRTHDAY_VOUCHER_RULES.VALUE_BY_TIER_VND[normTier] || BIRTHDAY_VOUCHER_RULES.VALUE_BY_TIER_VND.SILVER;
  return {
    eligible: true,
    errorCode: '',
    voucherCode: expectedCode,
    birthdayYear: currentYear,
    tierKey: normTier,
    valueVnd,
    validFrom: new Date(birthdayStartMs).toISOString().slice(0, 10),
    expiresAt: new Date(birthdayEndMs).toISOString(),
    minOrderVnd: BIRTHDAY_VOUCHER_RULES.MIN_ORDER_VND,
    eligibleServiceTypes: BIRTHDAY_VOUCHER_RULES.ELIGIBLE_SERVICE_TYPES
  };
}

/**
 * v6.10.7 (T25-M07): Order-level CTV Loyalty Revocation from 3-dot menu (Founder / Lan Anh NV005).
 * STRICT INVARIANTS:
 *   - Writes an append-only reversal ledger entry (NEVER deletes history).
 *   - NEVER mutates financial totals / vouchers / receipts on the order.
 *   - ZERO negative balance / ZERO pointDebt: if CTV already redeemed points (usablePoints < revokePts),
 *     clamps usablePoints = 0 and queues LOYALTY_REVOKE_INSUFFICIENT_POINTS in ops_reconcile_review_queue for Founder.
 */
export async function revokeOrderLoyaltyNoDebtInTx(tx, env, {
  ctvUid,
  orderCode,
  sourceCtvRequestId = '',
  loyaltyCycle = 1,
  roomNights = 0,
  usablePointsToRevoke = 0,
  tierPointsToRevoke = null,
  tiers = DEFAULT_TIERS,
  reason = '',
  actorEmail = '',
  dataEnv = 'live',
  allowPilotIsolated = true
} = {}) {
  const envTag = dataEnv === 'pilot' ? 'pilot' : 'live';
  if (envTag === 'pilot' && allowPilotIsolated !== true) {
    throw Object.assign(new Error('PILOT_FIREWALL_BLOCKED:credit_live_loyalty'), { status: 403 });
  }
  const uid = cleanLoyaltyDocId(ctvUid);
  const key = buildCanonicalLoyaltyKey(sourceCtvRequestId, orderCode);
  const revId = buildPilotIsolatedDocId(`revoke_ctv_ord_${key}_c${Math.max(1, Number(loyaltyCycle) || 1)}`, envTag);
  const rewardDocId = buildPilotIsolatedDocId(uid, envTag);
  const rewardDocName = fsDocName(env, 'portal_ctv_rewards', rewardDocId);
  const revDocName = fsDocName(env, 'portal_loyalty_ledger', revId);

  const snapMap = await tx.batchGet([rewardDocName, revDocName]);
  if (snapMap.get(revDocName)?.exists) {
    return { alreadyRevoked: true, revId, shortfallPoints: 0 };
  }

  const rewardData = snapMap.get(rewardDocName)?.data || {};
  const prevUsable = Math.max(0, Number(rewardData.usablePoints) || 0);
  const prevTier = Math.max(0, Number(rewardData.tierPoints) || 0);
  const existingDebt = Math.max(0, Number(rewardData.pointDebt) || 0);
  const prevNights = Math.max(0, Number(rewardData.verifiedNights ?? rewardData.totalRoomNights) || 0);
  const prevOrders = Math.max(0, Number(rewardData.completedOrdersCount) || 0);
  const prevReversed = Math.max(0, Number(rewardData.lifetimeReversedPoints) || 0);

  const revokeUsable = Math.max(0, Math.round(Number(usablePointsToRevoke) || 0));
  const revokeTier = tierPointsToRevoke === null || tierPointsToRevoke === undefined
    ? revokeUsable
    : Math.max(0, Math.round(Number(tierPointsToRevoke) || 0));

  const actualDeductedUsable = Math.min(prevUsable, revokeUsable);
  const shortfallPoints = Math.max(0, revokeUsable - prevUsable);
  const nextUsable = Math.max(0, prevUsable - revokeUsable);
  const nextTier = Math.max(0, prevTier - revokeTier);
  const nextNights = Math.max(0, prevNights - Math.max(0, Math.floor(Number(roomNights) || 0)));
  const nextOrders = Math.max(0, prevOrders - 1);

  const tier = resolveTierForPointsV6813(nextTier, tiers, {
    recognizedMinTierKey: String(rewardData.recognizedMinTierKey || rewardData.tierKey || '').trim().toUpperCase()
  });
  const nowIso = new Date().toISOString();

  tx.set('portal_loyalty_ledger', revId, {
    entryId: revId,
    ctvUid: uid,
    dataEnv: envTag,
    orderCode,
    canonicalLoyaltyKey: key,
    loyaltyCycle,
    type: 'REVOKE_BY_ADMIN',
    roomNights: -Math.abs(Math.floor(Number(roomNights) || 0)),
    pointsDelta: -actualDeductedUsable,
    requestedRevokePoints: revokeUsable,
    tierPointsDelta: -revokeTier,
    shortfallPoints,
    reason: String(reason || '').slice(0, 300),
    actorEmail,
    createdAt: nowIso
  });

  // ZERO new pointDebt added — existingDebt preserved untouched!
  tx.set('portal_ctv_rewards', rewardDocId, {
    ...rewardData,
    uid: rewardData.uid || uid,
    ctvUid: uid,
    dataEnv: envTag,
    usablePoints: nextUsable,
    tierPoints: nextTier,
    pointDebt: existingDebt,
    verifiedNights: nextNights,
    totalRoomNights: nextNights,
    completedOrdersCount: nextOrders,
    lifetimeReversedPoints: prevReversed + actualDeductedUsable,
    tierKey: tier.key,
    tierLabel: tier.label,
    updatedAt: nowIso
  });

  let reviewQueueId = '';
  if (shortfallPoints > 0) {
    reviewQueueId = cleanLoyaltyDocId(`loy_rev_short_${envTag}_${key}_c${Math.max(1, Number(loyaltyCycle) || 1)}`);
    tx.set('ops_reconcile_review_queue', reviewQueueId, {
      id: reviewQueueId,
      dataEnv: envTag,
      type: 'LOYALTY_REVOKE_INSUFFICIENT_POINTS',
      status: 'OPEN',
      priority: 'HIGH',
      orderCode,
      ctvUid: uid,
      requestedRevokePoints: revokeUsable,
      actualDeductedUsable,
      shortfallPoints,
      pointDebtCreated: 0,
      reason: String(reason || '').slice(0, 300),
      actorEmail,
      targetRole: 'founder',
      createdAt: nowIso,
      updatedAt: nowIso
    });
  }

  return {
    alreadyRevoked: false,
    revId,
    usablePoints: nextUsable,
    tierPoints: nextTier,
    pointDebt: existingDebt,
    actualDeductedUsable,
    shortfallPoints,
    reviewQueueId
  };
}

/* ============================================================================
 * v6.10.9 (Thẻ 26 Đợt 1 — Wave 0 Pure Contracts: T26-M05 Date-Effective Tiers,
 * T26-M02 Atomic PENDING_REFUND_REVIEW & Sales QR Tingee Monthly Projection)
 * ============================================================================ */

export const LOYALTY_TIERS_2027_EFFECTIVE_FROM = '2027-01-01';
export const LOYALTY_2027_EFFECTIVE_NOTE_VI = 'Áp dụng từ 01/01/2027, không thay đổi hồi tố điểm 2026';

const LEGACY_TIERS_2026_ENRICHED = Object.freeze([
  Object.freeze({ key: 'SILVER', label: 'Hạng Bạc', minPoints: 0, webRatePerNight: 5, birthdayVoucherVnd: 50000, configured: true, locked: false, comingSoon: false }),
  Object.freeze({ key: 'GOLD', label: 'Hạng Vàng', minPoints: 100, webRatePerNight: 6, birthdayVoucherVnd: 100000, configured: true, locked: false, comingSoon: false }),
  Object.freeze({ key: 'DIAMOND', label: 'Hạng Kim cương', minPoints: 500, webRatePerNight: 7, birthdayVoucherVnd: 200000, configured: true, locked: false, comingSoon: false }),
  Object.freeze({ key: 'PLATINUM', label: 'Hạng Platinum', minPoints: null, plannedWebRate: 8, webRatePerNight: null, birthdayVoucherVnd: null, configured: false, locked: true, comingSoon: true })
]);

function normalizeTierEntryForSchedule(raw, fallback) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const fb = fallback && typeof fallback === 'object' ? fallback : {};
  const key = String(src.key || fb.key || 'SILVER').trim().toUpperCase();
  const isPlat = key === 'PLATINUM';
  const locked = isPlat ? (src.locked !== false) : (src.locked === true);
  const comingSoon = isPlat ? (src.comingSoon !== false) : (src.comingSoon === true);
  const configured = isPlat ? (src.configured === true && !locked) : (src.configured !== false);
  const minPoints = isPlat && !configured
    ? null
    : Math.max(0, Number(src.minPoints ?? fb.minPoints ?? 0) || 0);
  return {
    key,
    label: String(src.label || fb.label || key),
    minPoints,
    webRatePerNight: isPlat && !configured ? null : (Number(src.webRatePerNight ?? fb.webRatePerNight) || 5),
    ...(isPlat ? { plannedWebRate: Number(src.plannedWebRate ?? fb.plannedWebRate) || 8 } : {}),
    birthdayVoucherVnd: isPlat && !configured
      ? null
      : (Number(src.birthdayVoucherVnd ?? fb.birthdayVoucherVnd) || 50000),
    configured,
    locked,
    comingSoon
  };
}

/**
 * T26-M05 & Thẻ 31 M05 Wave 0 Single Source of Truth for Loyalty Tier Thresholds by VN Date (UTC+7):
 * - Always exposes `displayTiers2027` (Silver 0 / Gold 200 / Diamond 1.000, 5/6/7 pts/night, birthday 50k/100k/200k,
 *   outside_web 1 pt/night, Platinum locked) + `effectiveNote: 'Áp dụng từ 01/01/2027, không thay đổi hồi tố điểm 2026'`
 *   so UI M05 renders the 2027 benefit table directly without altering 2026 non-retroactive calculation rules.
 */
export function resolveEffectiveLoyaltyTiersByDate(config = {}, nowMs = Date.now()) {
  const cfg = config && typeof config === 'object' ? config : {};
  const rawEff = String(cfg.tiersEffectiveFrom || cfg.webPointsEffectiveFrom || cfg.effectiveFrom || '').trim().slice(0, 10);
  const effectiveFrom = /^\d{4}-\d{2}-\d{2}$/.test(rawEff) ? rawEff : LOYALTY_TIERS_2027_EFFECTIVE_FROM;
  const todayVnIso = getVnTodayIso(nowMs);
  const isPostEffectiveDate = todayVnIso >= effectiveFrom;

  const hasExplicitV2Tiers = Number(cfg.tierPolicyVersion) >= 2
    && Array.isArray(cfg.tiers)
    && cfg.tiers.length > 0;

  const policy2027Tiers = hasExplicitV2Tiers
    ? cfg.tiers.map((t) => {
      const k = String(t?.key || '').trim().toUpperCase();
      const fb = DEFAULT_TIERS.find((d) => d.key === k) || DEFAULT_TIERS[0];
      return normalizeTierEntryForSchedule(t, fb);
    })
    : DEFAULT_TIERS.map((d) => ({ ...d }));

  const legacy2026Tiers = Array.isArray(cfg.legacyTiers) && cfg.legacyTiers.length
    ? cfg.legacyTiers.map((t) => {
      const k = String(t?.key || '').trim().toUpperCase();
      const fb = LEGACY_TIERS_2026_ENRICHED.find((d) => d.key === k) || LEGACY_TIERS_2026_ENRICHED[0];
      return normalizeTierEntryForSchedule(t, fb);
    })
    : LEGACY_TIERS_2026_ENRICHED.map((d) => ({ ...d }));

  if (isPostEffectiveDate) {
    return {
      effectiveFrom,
      todayVnIso,
      isPostEffectiveDate: true,
      activeSchedule: 'POLICY_2027',
      activeTiers: policy2027Tiers,
      displayTiers2027: policy2027Tiers,
      outsideWebFlag: 'outside_web',
      outsideWebPointsPerNight: 1,
      outsideWebNoteVi: OUTSIDE_WEB_POLICY_NOTE_VI,
      effectiveNote: LOYALTY_2027_EFFECTIVE_NOTE_VI,
      upcomingSchedule: null,
      transitionBannerVi: ''
    };
  }

  const effDisplay = `${effectiveFrom.slice(8, 10)}/${effectiveFrom.slice(5, 7)}/${effectiveFrom.slice(0, 4)}`;
  const legGold = legacy2026Tiers.find((t) => t.key === 'GOLD')?.minPoints ?? 100;
  const legDiamond = legacy2026Tiers.find((t) => t.key === 'DIAMOND')?.minPoints ?? 500;
  const newGold = policy2027Tiers.find((t) => t.key === 'GOLD')?.minPoints ?? 200;
  const newDiamond = policy2027Tiers.find((t) => t.key === 'DIAMOND')?.minPoints ?? 1000;

  return {
    effectiveFrom,
    todayVnIso,
    isPostEffectiveDate: false,
    activeSchedule: 'LEGACY_2026',
    activeTiers: legacy2026Tiers,
    displayTiers2027: policy2027Tiers,
    outsideWebFlag: 'outside_web',
    outsideWebPointsPerNight: 1,
    outsideWebNoteVi: OUTSIDE_WEB_POLICY_NOTE_VI,
    effectiveNote: LOYALTY_2027_EFFECTIVE_NOTE_VI,
    upcomingSchedule: {
      effectiveFrom,
      tiers: policy2027Tiers
    },
    transitionBannerVi: `Ngưỡng hiện hành trước ${effDisplay}: Hạng Vàng ${legGold.toLocaleString('vi-VN')} điểm · Hạng Kim cương ${legDiamond.toLocaleString('vi-VN')} điểm. Từ ${effDisplay} áp dụng ngưỡng mới: Hạng Vàng ${newGold.toLocaleString('vi-VN')} điểm · Hạng Kim cương ${newDiamond.toLocaleString('vi-VN')} điểm (không hạ hạng đã công nhận).`
  };
}

/**
 * Thẻ 31 M05: Direct 2027 Loyalty Benefit Table resolver for CTV UI display.
 * Always returns the 2027 benefit table (0/200/1.000, 5/6/7 pts/night, birthday 50k/100k/200k,
 * outside_web 1 pt/night, Platinum locked) with explicit effectiveNote while preserving 2026 calculation tiers.
 */
export function resolveLoyaltyBenefitTable2027(config = {}, nowMs = Date.now()) {
  const schedule = resolveEffectiveLoyaltyTiersByDate(config, nowMs);
  return {
    effectiveFrom: schedule.effectiveFrom,
    effectiveNote: LOYALTY_2027_EFFECTIVE_NOTE_VI,
    outsideWebFlag: 'outside_web',
    outsideWebPointsPerNight: 1,
    outsideWebNoteVi: OUTSIDE_WEB_POLICY_NOTE_VI,
    activeSchedule: schedule.activeSchedule,
    isPostEffectiveDate: schedule.isPostEffectiveDate,
    tiers: schedule.displayTiers2027,
    activeCalculationTiers: schedule.activeTiers
  };
}

/**
 * T26-M02 Wave 0 Pure Evaluator for Voucher State on Confirmed Order Cancellation:
 * - Confirmed order full cancel OR partial cancel breaching minOrderVnd / eligible service scope
 *   -> PENDING_REFUND_REVIEW (manual review by Founder / NV005 with mandatory reason + audit, NEVER auto-cash refund).
 * - Confirmed order partial cancel still meeting minOrderVnd + eligible service scope -> KEEP USED.
 * - Unconfirmed draft / web request (orderConfirmed === false) -> auto-release back to AVAILABLE (or EXPIRED).
 */
export function evaluateConfirmedOrderCancelVoucher(voucher = {}, {
  orderConfirmed = true,
  isEffectivelyFullCancel = true,
  activeReceivableAfterCancel = 0,
  remainingEligibleServiceTypes = [],
  nowMs = Date.now()
} = {}) {
  const vc = voucher && typeof voucher === 'object' ? voucher : {};
  const curStatus = String(vc.status || 'USED').trim().toUpperCase();

  if (orderConfirmed === false) {
    const expMs = Date.parse(String(vc.expiresAt || ''));
    const stillValid = !vc.expiresAt || (Number.isFinite(expMs) && expMs > nowMs);
    return {
      nextStatus: stillValid ? 'AVAILABLE' : 'EXPIRED',
      cancelScope: 'UNCONFIRMED_RELEASE',
      requiresManualReview: false,
      refundPoints: 0,
      refundCashVnd: 0,
      auditAction: stillValid ? 'VOUCHER_HOLD_RELEASED' : 'VOUCHER_HOLD_EXPIRED'
    };
  }

  if (isEffectivelyFullCancel === true) {
    return {
      nextStatus: 'PENDING_REFUND_REVIEW',
      cancelScope: 'FULL_CANCEL',
      requiresManualReview: true,
      refundPoints: 0,
      refundCashVnd: 0,
      auditAction: 'VOUCHER_PENDING_REFUND_REVIEW'
    };
  }

  const minOrderVnd = Math.max(0, Number(vc.minOrderVnd ?? (String(vc.sourceType || '').toUpperCase() === 'BIRTHDAY' ? BIRTHDAY_VOUCHER_RULES.MIN_ORDER_VND : 0)) || 0);
  const remainingVnd = Math.max(0, Math.round(Number(activeReceivableAfterCancel) || 0));
  if (minOrderVnd > 0 && remainingVnd < minOrderVnd) {
    return {
      nextStatus: 'PENDING_REFUND_REVIEW',
      cancelScope: 'PARTIAL_CANCEL_BREACH_MIN_ORDER',
      requiresManualReview: true,
      refundPoints: 0,
      refundCashVnd: 0,
      auditAction: 'VOUCHER_PENDING_REFUND_REVIEW'
    };
  }

  const requiredTypes = Array.isArray(vc.eligibleServiceTypes) && vc.eligibleServiceTypes.length
    ? vc.eligibleServiceTypes.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean)
    : (String(vc.sourceType || '').toUpperCase() === 'BIRTHDAY' ? Array.from(BIRTHDAY_VOUCHER_RULES.ELIGIBLE_SERVICE_TYPES) : []);
  if (requiredTypes.length > 0 && Array.isArray(remainingEligibleServiceTypes)) {
    const remNorm = remainingEligibleServiceTypes.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean);
    const hasEligible = remNorm.some((t) => requiredTypes.includes(t));
    if (!hasEligible) {
      return {
        nextStatus: 'PENDING_REFUND_REVIEW',
        cancelScope: 'PARTIAL_CANCEL_INELIGIBLE_SERVICE',
        requiresManualReview: true,
        refundPoints: 0,
        refundCashVnd: 0,
        auditAction: 'VOUCHER_PENDING_REFUND_REVIEW'
      };
    }
  }

  return {
    nextStatus: curStatus === 'PENDING_REFUND_REVIEW' ? 'PENDING_REFUND_REVIEW' : 'USED',
    cancelScope: 'PARTIAL_CANCEL_STILL_ELIGIBLE',
    requiresManualReview: false,
    refundPoints: 0,
    refundCashVnd: 0,
    auditAction: 'VOUCHER_KEEP_USED_PARTIAL_CANCEL'
  };
}

/**
 * T26-M02 Wave 0 Atomic Firestore Transaction Helper:
 * Moves an order's consumed CTV voucher to PENDING_REFUND_REVIEW inside the same Firestore transaction
 * as order cancellation (handleConfirmCancel), handling double-cancel & quick orders cleanly (100% idempotent).
 */
export async function transitionOrderVoucherToPendingRefundInTx(tx, env, {
  orderDoc = {},
  isEffectivelyFullCancel = true,
  activeReceivableAfterCancel = 0,
  remainingEligibleServiceTypes = [],
  actor = {},
  reason = '',
  dataEnv = '',
  nowMs = Date.now(),
  nowIso = ''
} = {}) {
  const ord = orderDoc && typeof orderDoc === 'object' ? orderDoc : {};
  const rawCode = String(
    ord.ctvVoucherCode
    || ord.appliedVoucherCode
    || ord.voucherCode
    || ord.appliedOffer?.voucherCode
    || ord.loyaltyVoucherCode
    || ''
  ).trim().toUpperCase();
  if (!rawCode) {
    return { hasVoucher: false, transitioned: false, voucherCode: '', nextStatus: '' };
  }

  const envTag = (dataEnv || ord.dataEnv) === 'pilot' ? 'pilot' : 'live';
  const orderCode = String(ord.orderCode || ord.id || '').trim();
  const isolatedDocId = buildPilotIsolatedDocId(rawCode, envTag);
  const candidateIds = isolatedDocId !== rawCode ? [isolatedDocId, rawCode] : [rawCode];
  const candidateNames = candidateIds.map((id) => fsDocName(env, 'ctv_vouchers', id));
  const snapMap = await tx.batchGet(candidateNames);

  let vcDocId = '';
  let vcSnap = null;
  for (let i = 0; i < candidateIds.length; i += 1) {
    const snap = snapMap.get(candidateNames[i]);
    if (!snap || !snap.exists || !snap.data) continue;
    const docId = candidateIds[i];
    const docEnv = snap.data.dataEnv
      ? (snap.data.dataEnv === 'pilot' ? 'pilot' : 'live')
      : (docId.startsWith('pilot__') ? 'pilot' : 'live');
    if (docEnv !== envTag) continue;
    vcDocId = docId;
    vcSnap = snap;
    break;
  }
  if (!vcSnap || !vcSnap.exists || !vcSnap.data) {
    return { hasVoucher: true, transitioned: false, notFound: true, voucherCode: rawCode, nextStatus: '' };
  }

  const vcData = vcSnap.data;
  const curStatus = String(vcData.status || '').trim().toUpperCase();
  const tsIso = nowIso || new Date(nowMs).toISOString();

  // Strictly idempotent if already moved to PENDING_REFUND_REVIEW (or already reviewed) for this order
  if (
    curStatus === 'PENDING_REFUND_REVIEW'
    && String(vcData.pendingRefundOrderCode || vcData.usedOrderCode || '').trim() === orderCode
  ) {
    return {
      hasVoucher: true,
      transitioned: false,
      alreadyPendingReview: true,
      voucherCode: rawCode,
      nextStatus: 'PENDING_REFUND_REVIEW'
    };
  }
  if (curStatus === 'REFUNDED' || curStatus === 'REVOKED' || curStatus === 'VOIDED') {
    return {
      hasVoucher: true,
      transitioned: false,
      alreadyResolved: true,
      voucherCode: rawCode,
      nextStatus: curStatus
    };
  }

  const evalRes = evaluateConfirmedOrderCancelVoucher(vcData, {
    orderConfirmed: true,
    isEffectivelyFullCancel,
    activeReceivableAfterCancel,
    remainingEligibleServiceTypes,
    nowMs
  });

  if (evalRes.nextStatus !== 'PENDING_REFUND_REVIEW') {
    return {
      hasVoucher: true,
      transitioned: false,
      voucherCode: rawCode,
      nextStatus: evalRes.nextStatus,
      cancelScope: evalRes.cancelScope
    };
  }

  const actorEmail = String(actor?.email || '').trim().toLowerCase();
  const cleanReason = String(reason || '').trim().slice(0, 300);

  const nextVoucherDoc = {
    ...vcData,
    status: 'PENDING_REFUND_REVIEW',
    previousStatusBeforeRefundReview: curStatus || 'USED',
    pendingRefundReviewAt: tsIso,
    pendingRefundOrderCode: orderCode,
    pendingRefundCancelScope: evalRes.cancelScope,
    pendingRefundReason: cleanReason || 'Hủy đơn hàng đã xác nhận',
    pendingRefundRequestedBy: actorEmail,
    refundCashVnd: 0,
    updatedAt: tsIso
  };
  if (typeof tx.update === 'function' && vcSnap.updateTime) {
    tx.set('ctv_vouchers', vcDocId, nextVoucherDoc, { currentUpdateTime: vcSnap.updateTime });
  } else {
    tx.set('ctv_vouchers', vcDocId, nextVoucherDoc);
  }

  const auditId = cleanLoyaltyDocId(`vcref_${envTag}_${orderCode || 'ord'}_${rawCode}`);
  tx.set('ops_audit_logs', auditId, {
    id: auditId,
    dataEnv: envTag,
    action: 'VOUCHER_PENDING_REFUND_REVIEW',
    targetType: 'ctv_voucher',
    targetId: vcDocId,
    voucherCode: rawCode,
    orderCode,
    ctvUid: String(vcData.ctvUid || ord.ctvUid || ''),
    cancelScope: evalRes.cancelScope,
    reason: cleanReason || 'Hủy đơn hàng đã xác nhận',
    actorEmail,
    refundCashVnd: 0,
    createdAt: tsIso
  });

  return {
    hasVoucher: true,
    transitioned: true,
    voucherCode: rawCode,
    voucherDocId: vcDocId,
    nextStatus: 'PENDING_REFUND_REVIEW',
    cancelScope: evalRes.cancelScope,
    auditId
  };
}

/**
 * T26-M02 Wave 0 Pure Projection for Sales QR Tingee Monthly Reward:
 * 1 point per eligible Tingee QR paid order (max 1/order), 100 pts = 100,000 VND, remainder carried forward.
 * Strictly isolated from CTV voucher/loyalty wallet and NEVER subject to 5% year-end retention.
 */
export function projectSalesQrTingeeMonthlyReward({
  summaryDoc = {},
  ledgerDocs = [],
  periodKey = '',
  staffId = ''
} = {}) {
  const sum = summaryDoc && typeof summaryDoc === 'object' ? summaryDoc : {};
  const rows = Array.isArray(ledgerDocs) ? ledgerDocs : [];
  const normPeriod = String(periodKey || sum.periodKey || '').trim().slice(0, 7);
  const normStaff = String(staffId || sum.staffId || sum.staffCode || '').trim().toUpperCase();

  let qrOrdersCount = 0;
  let qrPointsEarnedThisPeriod = 0;
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const rowPeriod = String(row.periodKey || row.createdAt || '').trim().slice(0, 7);
    if (normPeriod && rowPeriod && rowPeriod !== normPeriod) continue;
    const delta = Math.round(Number(row.pointsDelta ?? row.points ?? 0) || 0);
    if (delta > 0) {
      qrOrdersCount += 1;
      qrPointsEarnedThisPeriod += delta;
    } else if (delta < 0 && String(row.type || '').toUpperCase().includes('REVERSAL')) {
      qrPointsEarnedThisPeriod += delta;
    }
  }
  qrPointsEarnedThisPeriod = Math.max(0, qrPointsEarnedThisPeriod);

  const hasExplicitCarryIn = sum.qrPointsCarryIn !== undefined && sum.qrPointsCarryIn !== null;
  const qrPointsCarryIn = hasExplicitCarryIn
    ? Math.max(0, Math.floor(Number(sum.qrPointsCarryIn) || 0))
    : Math.max(0, Math.floor(Number(sum.availablePoints ?? sum.pointsBalance ?? 0) || 0) - qrPointsEarnedThisPeriod);

  const qrPointsTotalAvailable = rows.length > 0 || hasExplicitCarryIn
    ? Math.max(0, qrPointsCarryIn + qrPointsEarnedThisPeriod)
    : Math.max(0, Math.floor(Number(sum.availablePoints ?? sum.pointsBalance ?? 0) || 0));

  const closure = computeSalesPayoutClosure(qrPointsTotalAvailable);
  return {
    staffId: normStaff,
    periodKey: normPeriod,
    qrOrdersCount: qrOrdersCount || Math.max(0, Math.floor(Number(sum.qrOrdersCount) || 0)),
    qrPointsEarnedThisPeriod,
    qrPointsCarryIn,
    qrPointsTotalAvailable: closure.availablePoints,
    qrPointsRedeemed: closure.pointsRedeemed,
    qrPayoutVnd: closure.payoutVnd,
    qrPointsCarryOut: closure.carriedForwardPoints,
    expenseGroup: 'MARKETING_EXPENSE',
    deductedFromCommission: false,
    subjectToRetention5Pct: false
  };
}
