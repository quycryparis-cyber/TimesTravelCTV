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
import { scheduleCtvSheetMirror1to1 } from '../_lib/ctvSheetMirror.js';
import {
  DEFAULT_TIERS,
  LOYALTY_TIERS_2027_EFFECTIVE_FROM,
  TIER_ORDER_RANK,
  TIER_WEB_USABLE_RATES_2027,
  BIRTHDAY_VOUCHER_RULES,
  BIRTHDAY_VOUCHER_PROGRAM_DEFAULT,
  OUTSIDE_WEB_POLICY_NOTE_VI,
  resolveTierForPointsV6813,
  resolveEffectiveLoyaltyTiersByDate,
  resolveUsableRateForTier2027,
  buildLoyaltyThresholdImpactReport,
  buildCanonicalLoyaltyKey,
  buildBirthdayVoucherCode,
  buildSingleVoucherOrderLockDocId,
  buildUnclaimedLoyaltyDocId,
  evaluateBirthdayVoucherEligibility,
  maturePendingLoyaltyInTx,
  adjustCtvLoyaltyDeltaInTx,
  isOrderCheckedOutVn,
  getVnTodayIso,
  buildPilotIsolatedDocId,
  SALES_POINTS_RULES,
  CTV_POINTS_CHANNEL_RATES,
  VOUCHER_PROGRAM_DEFAULTS,
  buildSalesPointDedupKey,
  isOrderPaidEnoughAfterVoucher,
  computeSalesPayoutClosure,
  computeCtvPointsForOrder,
  resolveCtvPointRateForOrder,
  resolveOrderReversalPoints,
  evaluateLoyaltyAntiFraudQ1ToQ7,
  evaluateConfirmedOrderCancelVoucher,
  projectSalesQrTingeeMonthlyReward
} from '../_lib/loyaltyCore.js';
import { resolveStrictLoyaltyRbac } from '../_lib/personaAllowlist.js';
import {
  OPS_COLLECTIONS,
  OPS_LOYALTY_STATES,
  normalizeCanonicalStaffId,
  getVnDateParts,
  isLanAnhGeneralAccountant,
  canActorActAsFounder
} from '../_lib/opsSchema.js';
import {
  FORBIDDEN_CTV_INTERNAL_KEY_RE,
  projectCtvSafeRequestRecord
} from '../_lib/ctvRequestSanitizer.js';

function sanitizeCtvOutboundPayload(value, depth = 0) {
  if (depth > 6 || value === null || value === undefined) return value;
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value
      .filter((entry) => {
        if (!entry || typeof entry !== 'object') return true;
        if (
          entry.isInternal === true
          || entry.internal === true
          || entry.internalOnly === true
          || entry.visibility === 'internal'
          || entry.audience === 'internal'
        ) {
          return false;
        }
        const kind = String(entry.kind || entry.type || '').trim().toLowerCase();
        if (kind === 'internal_note' || kind === 'internal_comment' || kind === 'ops_audit') return false;
        return true;
      })
      .map((entry) => sanitizeCtvOutboundPayload(entry, depth + 1));
  }
  const clean = {};
  for (const [k, v] of Object.entries(value)) {
    if (FORBIDDEN_CTV_INTERNAL_KEY_RE.test(k)) continue;
    if ((k === 'requests' || k === 'supportRequests' || k === 'ctvRequests') && Array.isArray(v)) {
      clean[k] = v.map((item) => projectCtvSafeRequestRecord(item)).filter(Boolean);
      continue;
    }
    clean[k] = sanitizeCtvOutboundPayload(v, depth + 1);
  }
  return clean;
}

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
  webPointsPerRoomNight: CTV_POINTS_CHANNEL_RATES.WEB_POINTS_PER_ROOM_NIGHT,
  legacyWebPointsPerRoomNight: CTV_POINTS_CHANNEL_RATES.LEGACY_WEB_POINTS_PER_ROOM_NIGHT,
  outsideWebPointsPerRoomNight: CTV_POINTS_CHANNEL_RATES.OUTSIDE_WEB_POINTS_PER_ROOM_NIGHT,
  webPointsEffectiveFrom: CTV_POINTS_CHANNEL_RATES.DEFAULT_WEB_5PTS_EFFECTIVE_FROM,
  effectiveFrom: CTV_POINTS_CHANNEL_RATES.DEFAULT_WEB_5PTS_EFFECTIVE_FROM,
  policyVersion: 2,
  policyHistory: Object.freeze([]),
  pointValueVnd: CTV_POINTS_CHANNEL_RATES.POINT_VALUE_VND,
  tierWebRates: TIER_WEB_USABLE_RATES_2027,
  platinumEnabled: false,
  platinumMinPoints: null,
  outsideWebPolicyNoteVi: OUTSIDE_WEB_POLICY_NOTE_VI,
  tiers: DEFAULT_TIERS,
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
  const webPointsPerRoomNight = Number(src.webPointsPerRoomNight) > 0
    ? Math.round(Number(src.webPointsPerRoomNight))
    : DEFAULT_LOYALTY_CONFIG.webPointsPerRoomNight;
  const legacyWebPointsPerRoomNight = Number(src.legacyWebPointsPerRoomNight) > 0
    ? Math.round(Number(src.legacyWebPointsPerRoomNight))
    : DEFAULT_LOYALTY_CONFIG.legacyWebPointsPerRoomNight;
  const outsideWebPointsPerRoomNight = Number(src.outsideWebPointsPerRoomNight) > 0
    ? Math.round(Number(src.outsideWebPointsPerRoomNight))
    : DEFAULT_LOYALTY_CONFIG.outsideWebPointsPerRoomNight;
  const pointValueVnd = Number(src.pointValueVnd) > 0 ? Number(src.pointValueVnd) : DEFAULT_LOYALTY_CONFIG.pointValueVnd;
  const rawEff = String(src.webPointsEffectiveFrom || src.effectiveFrom || '').trim();
  const webPointsEffectiveFrom = /^\d{4}-\d{2}-\d{2}/.test(rawEff)
    ? rawEff.slice(0, 10)
    : DEFAULT_LOYALTY_CONFIG.webPointsEffectiveFrom;
  const rawTiersEff = String(src.tiersEffectiveFrom || src.webPointsEffectiveFrom || src.effectiveFrom || '').trim();
  const tiersEffectiveFrom = /^\d{4}-\d{2}-\d{2}/.test(rawTiersEff)
    ? rawTiersEff.slice(0, 10)
    : LOYALTY_TIERS_2027_EFFECTIVE_FROM;
  const tierPolicyVersion = Number(src.tierPolicyVersion) > 0
    ? Math.floor(Number(src.tierPolicyVersion))
    : 0;
  const legacyTiers = Array.isArray(src.legacyTiers) && src.legacyTiers.length
    ? src.legacyTiers.filter((entry) => entry && typeof entry === 'object')
    : null;
  const policyVersion = Number(src.policyVersion) > 0
    ? Math.floor(Number(src.policyVersion))
    : DEFAULT_LOYALTY_CONFIG.policyVersion;
  const policyHistory = Array.isArray(src.policyHistory)
    ? src.policyHistory.filter((entry) => entry && typeof entry === 'object').slice(-50)
    : [];

  const defaultTierByKey = new Map(DEFAULT_TIERS.map((t) => [t.key, t]));
  let tiers = DEFAULT_LOYALTY_CONFIG.tiers.map((t) => ({ ...t }));
  if (Array.isArray(src.tiers) && src.tiers.length) {
    const cleaned = src.tiers
      .filter((t) => t && typeof t === 'object' && String(t.key || '').trim())
      .map((t) => {
        const key = String(t.key).trim().toUpperCase();
        const def = defaultTierByKey.get(key) || {};
        if (key === 'PLATINUM') {
          const rawMin = t.minPoints === null || t.minPoints === undefined || t.minPoints === ''
            ? null
            : Math.floor(Number(t.minPoints));
          const wantsUnlocked = t.locked === false && t.comingSoon !== true && t.configured !== false && Number.isFinite(rawMin) && rawMin > 1000;
          const plannedWebRate = Math.max(1, Math.round(Number(t.plannedWebRate ?? t.webRatePerNight ?? def.plannedWebRate ?? 8) || 8));
          return {
            key: 'PLATINUM',
            label: String(t.label || def.label || 'Hạng Platinum').trim(),
            minPoints: wantsUnlocked ? rawMin : null,
            plannedWebRate,
            webRatePerNight: wantsUnlocked ? plannedWebRate : null,
            birthdayVoucherVnd: wantsUnlocked
              ? Math.max(0, Math.floor(Number(t.birthdayVoucherVnd ?? 300000) || 300000))
              : null,
            configured: wantsUnlocked,
            locked: !wantsUnlocked,
            comingSoon: !wantsUnlocked
          };
        }
        const configured = key === 'SILVER' ? true : (t.configured !== false && t.locked !== true && t.comingSoon !== true);
        return {
          key,
          label: String(t.label || def.label || key).trim(),
          minPoints: Math.max(0, Math.floor(Number(t.minPoints ?? def.minPoints ?? 0) || 0)),
          webRatePerNight: Math.max(1, Math.round(Number(t.webRatePerNight ?? def.webRatePerNight ?? TIER_WEB_USABLE_RATES_2027[key] ?? 5) || 5)),
          birthdayVoucherVnd: Math.max(0, Math.floor(Number(t.birthdayVoucherVnd ?? def.birthdayVoucherVnd ?? BIRTHDAY_VOUCHER_RULES.VALUE_BY_TIER_VND[key] ?? 50000) || 0)),
          configured,
          locked: false,
          comingSoon: false
        };
      });
    if (cleaned.length) {
      if (!cleaned.some((t) => t.key === 'PLATINUM')) {
        const defPlat = defaultTierByKey.get('PLATINUM');
        cleaned.push({ ...defPlat });
      }
      const activeList = cleaned
        .filter((t) => t.key !== 'PLATINUM' || (t.configured && !t.locked))
        .sort((a, b) => (Number(a.minPoints) || 0) - (Number(b.minPoints) || 0));
      const lockedList = cleaned.filter((t) => t.key === 'PLATINUM' && (!t.configured || t.locked));
      tiers = [...activeList, ...lockedList];
    }
  }
  const platTier = tiers.find((t) => t.key === 'PLATINUM');
  const platinumEnabled = Boolean(
    platTier
    && platTier.locked !== true
    && platTier.comingSoon !== true
    && platTier.configured === true
    && Number(platTier.minPoints) > 1000
  );
  const platinumMinPoints = platinumEnabled ? Math.floor(Number(platTier.minPoints)) : null;
  const rawTierRates = src.tierWebRates && typeof src.tierWebRates === 'object' ? src.tierWebRates : {};
  const tierWebRates = {
    SILVER: Math.max(1, Math.round(Number(rawTierRates.SILVER ?? tiers.find((t) => t.key === 'SILVER')?.webRatePerNight ?? webPointsPerRoomNight) || 5)),
    GOLD: Math.max(1, Math.round(Number(rawTierRates.GOLD ?? tiers.find((t) => t.key === 'GOLD')?.webRatePerNight ?? 6) || 6)),
    DIAMOND: Math.max(1, Math.round(Number(rawTierRates.DIAMOND ?? tiers.find((t) => t.key === 'DIAMOND')?.webRatePerNight ?? 7) || 7)),
    PLATINUM: Math.max(1, Math.round(Number(rawTierRates.PLATINUM ?? platTier?.plannedWebRate ?? 8) || 8))
  };

  const rawMs = src.salesMilestones && typeof src.salesMilestones === 'object' ? src.salesMilestones : {};
  const normMilestone = (key) => {
    const m = rawMs[key] && typeof rawMs[key] === 'object' ? rawMs[key] : {};
    const amountVnd = Math.max(0, Math.floor(Number(m.amountVnd) || 0));
    const configured = Boolean(m.configured === true && amountVnd > 0);
    return { amountVnd, configured };
  };

  return {
    pointsPerRoomNight,
    webPointsPerRoomNight,
    legacyWebPointsPerRoomNight,
    outsideWebPointsPerRoomNight,
    webPointsEffectiveFrom,
    tiersEffectiveFrom,
    effectiveFrom: webPointsEffectiveFrom,
    tierPolicyVersion,
    ...(legacyTiers ? { legacyTiers } : {}),
    policyVersion,
    policyHistory,
    pointValueVnd,
    tierWebRates,
    platinumEnabled,
    platinumMinPoints,
    outsideWebPolicyNoteVi: OUTSIDE_WEB_POLICY_NOTE_VI,
    tiers,
    configVersion: Math.max(0, Math.floor(Number(src.configVersion) || 0)),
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

export function resolveCtvTier(tierPoints, config = DEFAULT_LOYALTY_CONFIG, opts = {}) {
  const cfg = normalizeLoyaltyConfig(config);
  const pts = Math.max(0, Number(tierPoints || 0));
  const effectiveNowMs = Number.isFinite(Number(opts?.nowMs)) ? Number(opts.nowMs) : Date.now();
  const schedule = resolveEffectiveLoyaltyTiersByDate(cfg, effectiveNowMs);
  const effectiveFloor = String(opts?.recognizedMinTierKey || opts?.tierKey || '').trim().toUpperCase();
  const resolved = resolveTierForPointsV6813(pts, schedule.activeTiers, {
    recognizedMinTierKey: effectiveFloor
  });
  return {
    ...resolved,
    effectiveFrom: schedule.effectiveFrom,
    activeSchedule: schedule.activeSchedule,
    isPostEffectiveDate: schedule.isPostEffectiveDate,
    tierSchedule: schedule,
    activeTiers: schedule.activeTiers,
    upcomingSchedule: schedule.upcomingSchedule,
    transitionBannerVi: schedule.transitionBannerVi,
    unconfiguredTiers: (resolved.unconfiguredTiers || []).map((t) => ({
      key: t.key,
      label: t.label,
      configured: false,
      locked: t.locked === true,
      comingSoon: t.comingSoon === true,
      statusLabel: t.status || (t.comingSoon === true || t.locked === true ? 'Sắp ra mắt' : 'Chưa cấu hình')
    }))
  };
}

export function projectTiersForCtvResponse(tiers = []) {
  return (Array.isArray(tiers) ? tiers : DEFAULT_TIERS).map((t) => {
    const key = String(t?.key || '').trim().toUpperCase();
    const isLocked = key === 'PLATINUM' && (t.locked === true || t.comingSoon === true || t.configured === false || !(Number(t.minPoints) > 1000));
    if (isLocked) {
      return {
        key: 'PLATINUM',
        label: String(t.label || 'Hạng Platinum'),
        configured: false,
        locked: true,
        comingSoon: true,
        statusLabel: 'Sắp ra mắt'
      };
    }
    return {
      key,
      label: String(t.label || key),
      minPoints: Math.max(0, Math.floor(Number(t.minPoints) || 0)),
      webRatePerNight: Math.max(1, Math.round(Number(t.webRatePerNight ?? TIER_WEB_USABLE_RATES_2027[key] ?? 5) || 5)),
      birthdayVoucherVnd: Math.max(0, Math.floor(Number(t.birthdayVoucherVnd ?? BIRTHDAY_VOUCHER_RULES.VALUE_BY_TIER_VND[key] ?? 50000) || 0)),
      configured: t.configured !== false,
      locked: false,
      comingSoon: false,
      statusLabel: t.configured === false ? 'Chưa cấu hình' : ''
    };
  });
}

function sanitizeConfigForCtvResponse(config, nowMs = Date.now()) {
  const cfg = normalizeLoyaltyConfig(config);
  const effectiveNowMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const rawSchedule = resolveEffectiveLoyaltyTiersByDate(cfg, effectiveNowMs);
  const activeTiers = projectTiersForCtvResponse(rawSchedule.activeTiers);
  const upcomingSchedule = rawSchedule.upcomingSchedule
    ? {
        effectiveFrom: rawSchedule.upcomingSchedule.effectiveFrom,
        tiers: projectTiersForCtvResponse(rawSchedule.upcomingSchedule.tiers)
      }
    : null;
  const tierSchedule = {
    ...rawSchedule,
    activeTiers,
    upcomingSchedule
  };
  const { platinumMinPoints: _hiddenPlatMin, ...rest } = cfg;
  const safeRates = {
    SILVER: cfg.tierWebRates?.SILVER ?? 5,
    GOLD: cfg.tierWebRates?.GOLD ?? 6,
    DIAMOND: cfg.tierWebRates?.DIAMOND ?? 7
  };
  if (cfg.platinumEnabled === true && cfg.tierWebRates?.PLATINUM) {
    safeRates.PLATINUM = cfg.tierWebRates.PLATINUM;
  }
  return {
    ...rest,
    effectiveFrom: rawSchedule.effectiveFrom,
    tierWebRates: safeRates,
    tiers: activeTiers,
    activeTiers,
    tierSchedule,
    upcomingSchedule,
    transitionBannerVi: rawSchedule.transitionBannerVi,
    outsideWebPolicyNoteVi: OUTSIDE_WEB_POLICY_NOTE_VI
  };
}

function attachTierScheduleToAdminConfig(config, nowMs = Date.now()) {
  const cfg = normalizeLoyaltyConfig(config);
  const effectiveNowMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const tierSchedule = resolveEffectiveLoyaltyTiersByDate(cfg, effectiveNowMs);
  return {
    ...cfg,
    effectiveFrom: tierSchedule.effectiveFrom,
    tiers: tierSchedule.activeTiers,
    activeTiers: tierSchedule.activeTiers,
    tierSchedule,
    upcomingSchedule: tierSchedule.upcomingSchedule,
    transitionBannerVi: tierSchedule.transitionBannerVi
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

function buildRewardsSummary(rewardsDoc, config, { isAdmin = false, nowMs = Date.now() } = {}) {
  const cfg = normalizeLoyaltyConfig(config);
  const effectiveNowMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const usablePoints = Math.max(0, Number(rewardsDoc?.usablePoints || 0));
  const tierPoints = Math.max(0, Number(rewardsDoc?.tierPoints || 0));
  const pointDebt = Math.max(0, Number(rewardsDoc?.pointDebt || 0));
  const recognizedMinTierKey = String(rewardsDoc?.recognizedMinTierKey || rewardsDoc?.tierKey || '').trim().toUpperCase();
  const tier = resolveCtvTier(tierPoints, cfg, { recognizedMinTierKey, nowMs: effectiveNowMs });
  const activeTiers = isAdmin ? tier.activeTiers : projectTiersForCtvResponse(tier.activeTiers);
  const upcomingSchedule = tier.upcomingSchedule
    ? {
        effectiveFrom: tier.upcomingSchedule.effectiveFrom,
        tiers: isAdmin ? tier.upcomingSchedule.tiers : projectTiersForCtvResponse(tier.upcomingSchedule.tiers)
      }
    : null;
  const tierSchedule = {
    ...tier.tierSchedule,
    activeTiers,
    upcomingSchedule
  };
  const recentNotifications = Array.isArray(rewardsDoc?.recentNotifications) ? rewardsDoc.recentNotifications.slice(0, 15) : [];
  const notificationsReadBeforeIso = String(rewardsDoc?.notificationsReadBeforeIso || '');
  const unreadCount = countUnreadNotifications(recentNotifications, notificationsReadBeforeIso);
  const pendingPoints = Math.max(0, Number(rewardsDoc?.pendingPoints || 0));
  const usableRatePerNight = resolveUsableRateForTier2027(tier.key, cfg);
  return {
    usablePoints,
    pendingPoints,
    tierPoints,
    pointDebt,
    usableValueVnd: usablePoints * cfg.pointValueVnd,
    pointValueVnd: cfg.pointValueVnd,
    pointsPerRoomNight: cfg.pointsPerRoomNight,
    webPointsPerRoomNight: cfg.webPointsPerRoomNight,
    usableRatePerNight,
    tierRatePerNight: cfg.webPointsPerRoomNight,
    legacyWebPointsPerRoomNight: cfg.legacyWebPointsPerRoomNight,
    outsideWebPointsPerRoomNight: cfg.outsideWebPointsPerRoomNight,
    outsideWebPolicyNoteVi: OUTSIDE_WEB_POLICY_NOTE_VI,
    webPointsEffectiveFrom: cfg.webPointsEffectiveFrom,
    effectiveFrom: tierSchedule.effectiveFrom,
    policyVersion: cfg.policyVersion,
    tierKey: tier.key,
    tierLabel: tier.label,
    recognizedMinTierKey: tier.recognizedMinTierKey || tier.key,
    protectedByRecognizedFloor: Boolean(tier.protectedByRecognizedFloor),
    nextTier: tier.nextTier,
    pointsToNextTier: tier.pointsToNextTier,
    unconfiguredTiers: tier.unconfiguredTiers,
    tiers: activeTiers,
    activeTiers,
    tierSchedule,
    upcomingSchedule,
    transitionBannerVi: tierSchedule.transitionBannerVi,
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
    staffId: String(adminDoc?.staffId || '').trim().toUpperCase(),
    role: String(adminDoc?.role || '').trim(),
    staffRole,
    accountingSubrole: String(adminDoc?.accountingSubrole || '').trim(),
    permissions: adminDoc?.permissions && typeof adminDoc.permissions === 'object' ? adminDoc.permissions : {},
    branch: String(adminDoc?.branch || ''),
    branchCode: String(adminDoc?.branchCode || ''),
    canApproveCtv,
    canReconcileOrders,
    adminDoc
  };
}

/* ===== v6.8.13 (#5 & #9): Pending/Mature engine, RBAC 3 tiers, Loyalty Board helpers ===== */
const LOOKUP_COLLECTION = 'ops_lookup_index';
const OPS_ORDERS_COLLECTION = 'ops_orders';
const LOYALTY_CONFIG_OPS_PATH = 'ops_system_config/loyalty_config';
const LOYALTY_PENDING_KIND = 'loyalty_pending';
const LOYALTY_ADJUSTMENT_KIND = 'loyalty_adjustment';
export const MAX_MATURE_BATCH_PER_CALL = 10;
const GAS_WEBHOOK_MAX_SKEW_SEC = 300;
const BOARD_MAX_ROWS = 200;

function mergeLoyaltyConfigDocs(portalCfgDoc, opsSysCfgDoc) {
  const p = portalCfgDoc && typeof portalCfgDoc === 'object' ? portalCfgDoc : {};
  const o = opsSysCfgDoc && typeof opsSysCfgDoc === 'object' ? opsSysCfgDoc : {};
  return normalizeLoyaltyConfig({ ...p, ...o });
}

function normalizeOrderForRate(order = {}, fallbackBookingDate = '') {
  const o = order && typeof order === 'object' ? order : {};
  return {
    ...o,
    bookingDate: o.bookingDate || o.bookedDate || fallbackBookingDate || o.createdAt || ''
  };
}

function resolveChannelForRate(order = {}, explicitChannel = '') {
  const raw = String(explicitChannel || order?.sourceChannel || order?.bookingChannel || order?.channel || '').trim().toLowerCase();
  if (raw === 'web' || raw === 'ctv_web' || raw === 'portal_web') return 'web';
  if (raw === 'zalo' || raw === 'outside_web' || raw === 'offline' || raw === 'manual' || raw === 'sales_manual') return 'outside_web';
  return order?.sourceCtvRequestId || order?.ctvWebVerified === true ? 'web' : 'outside_web';
}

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
 * Shared strict Loyalty RBAC resolver (v6.9.3 T23-M03B + [3.1]):
 * Delegates to single-source-of-truth `resolveStrictLoyaltyRbac` in personaAllowlist.js
 * covering all 7 Personas including `accountant_tax` and `accountant_payment`, keeping Sales strictly `scope: 'self'`
 * while exposing read-only promo catalog access (`canReadPublishedPromos: true`, `canManagePromos: false`).
 */
export function resolveLoyaltyRbac(actor, personaRaw = '') {
  return resolveStrictLoyaltyRbac(actor, personaRaw);
}

function orderSalesEmails(order) {
  const primary = [order?.salesEmail, order?.assignedSalesEmail, order?.claimedBySalesEmail, order?.createdByEmail]
    .map((e) => String(e || '').trim().toLowerCase())
    .filter(Boolean);
  if (primary.length > 0) return primary;
  return [order?.referredBySalesEmail]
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
  const assigned = String(account?.assignedSalesEmail || '').trim().toLowerCase();
  const emails = assigned
    ? [assigned]
    : [account?.referredBySalesEmail, account?.beneficiarySalesEmail]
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
    const ordFirstData = firstMap.get(ordNameFirst)?.data || {};
    // v6.10.7 (T25-M07): NEVER auto-mature points for orders whose CTV loyalty is locked or revoked!
    if (
      ordFirstData.ctvLoyaltyLocked === true
      || ordFirstData.loyaltySyncState === OPS_LOYALTY_STATES.LOCKED_NO_POINTS
      || ordFirstData.loyaltySyncState === OPS_LOYALTY_STATES.REVOKED
    ) {
      return { matured: false, reason: 'ORDER_LOYALTY_LOCKED' };
    }
    // The order's current check-out date is authoritative (order edits may move it after the item was queued).
    const orderCo = String(ordFirstData.checkOut || '').slice(0, 10);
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
        const ordData = ordSnap.data || {};
        const maturedNights = Math.max(0, Math.floor(Number(snap.data.roomNights) || 0));
        const maturedRate = Math.max(
          1,
          Math.round(Number(snap.data.loyaltyPointsPerRoomNightSnapshot || snap.data.pointsPerRoomNight || ordData.loyaltyPointsPerRoomNightSnapshot) || 1)
        );
        const maturedPolicyVer = Math.max(
          1,
          Math.floor(Number(snap.data.loyaltyPolicyVersion || ordData.loyaltyPolicyVersion) || 1)
        );
        const maturedPoints = Math.max(
          0,
          Math.round(Number(res.credited?.[0]?.pointsAwarded || snap.data.pendingPoints || (maturedNights * maturedRate)))
        );
        const maturePatch = {
          loyaltySyncState: 'CREDITED',
          loyaltyAwaitCheckout: false,
          loyaltyPendingPoints: 0,
          creditedRoomNights: maturedNights,
          loyaltyPolicyVersion: maturedPolicyVer,
          loyaltyPointsPerRoomNightSnapshot: maturedRate,
          loyaltyCreditedPoints: maturedPoints,
          loyaltyLastEntryId: res.credited?.[0]?.entryId || ordData.loyaltyLastEntryId || '',
          loyaltyCreditedAt: nowIso,
          updatedAt: nowIso
        };
        tx.set(OPS_ORDERS_COLLECTION, orderCode, maturePatch, { updateMask: Object.keys(maturePatch) });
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
async function applyOrderCtvReassignInTx(tx, env, { order, newCtvUid, newAccount, actor, reason, dataEnv, tiers, pointsPerRoomNight, config = null, nowMs = Date.now(), nowIso }) {
  const orderCode = String(order.orderCode || '').trim().toUpperCase();
  const oldUid = hasVerifiedCtvUid(order.ctvUid) ? cleanDocId(order.ctvUid) : '';
  const state = String(order.loyaltySyncState || 'NONE').toUpperCase();
  if (state === 'ADJUSTMENT_PENDING' || state === 'REVERSAL_PENDING_REVIEW') {
    throw Object.assign(new Error('ORDER_LOYALTY_BUSY'), { status: 409 });
  }
  const key = cleanDocId(order.canonicalLoyaltyKey || order.sourceCtvRequestId || orderCode);
  const envTag = dataEnv === 'pilot' ? 'pilot' : 'live';
  const moved = { mode: 'ORDER_ONLY', points: 0 };
  const resolvedRateInfo = config
    ? resolveCtvPointRateForOrder({
        order: normalizeOrderForRate(order),
        config,
        sourceChannel: resolveChannelForRate(order),
        nowMs
      })
    : null;
  const effectiveRate = resolvedRateInfo?.ratePerNight || Math.max(1, Number(pointsPerRoomNight) || 1);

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
          deltaNights: -nights, pointsPerRoomNight: effectiveRate, tiers,
          reason: `Gắn lại ID CTV: ${reason}`, actorEmail: actor.email, dataEnv: envTag, allowPilotIsolated: envTag === 'pilot'
        });
        await adjustCtvLoyaltyDeltaInTx(tx, env, {
          ctvUid: newCtvUid, orderCode, sourceCtvRequestId: order.sourceCtvRequestId || '', adjSeq: seqBase,
          deltaNights: nights, pointsPerRoomNight: effectiveRate, tiers,
          reason: `Nhận điểm do gắn lại ID CTV: ${reason}`, actorEmail: actor.email, dataEnv: envTag, allowPilotIsolated: envTag === 'pilot'
        });
        moved.mode = 'CREDITED_MOVED';
        moved.points = Math.round(nights * effectiveRate);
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
  const configured = tiers.filter((t) => t.key === 'SILVER' || (t.configured !== false && t.locked !== true && t.comingSoon !== true));
  for (let i = 1; i < configured.length; i++) {
    if (configured[i].minPoints <= configured[i - 1].minPoints) return false;
  }
  return configured.every((t) => t.key === 'SILVER' || t.minPoints > 0);
}

function checkPlatinumActivationGuard(rawPatch) {
  if (!rawPatch || typeof rawPatch !== 'object') return null;
  if (rawPatch.platinumEnabled === true) {
    const platFromTiers = Array.isArray(rawPatch.tiers)
      ? rawPatch.tiers.find((t) => String(t?.key || '').trim().toUpperCase() === 'PLATINUM')
      : null;
    const minPts = Number(rawPatch.platinumMinPoints ?? platFromTiers?.minPoints);
    if (!Number.isFinite(minPts) || minPts <= 1000) {
      return {
        error: 'PLATINUM_MIN_POINTS_REQUIRED',
        message: 'Không thể kích hoạt Hạng Platinum khi chưa cấu hình ngưỡng điểm lớn hơn 1.000.'
      };
    }
  }
  if (Array.isArray(rawPatch.tiers)) {
    const plat = rawPatch.tiers.find((t) => String(t?.key || '').trim().toUpperCase() === 'PLATINUM');
    if (plat && (plat.locked === false || plat.comingSoon === false || plat.configured === true)) {
      const minPts = Number(plat.minPoints);
      if (!Number.isFinite(minPts) || minPts <= 1000) {
        return {
          error: 'PLATINUM_MIN_POINTS_REQUIRED',
          message: 'Không thể kích hoạt Hạng Platinum khi chưa cấu hình ngưỡng điểm lớn hơn 1.000.'
        };
      }
    }
  }
  return null;
}

/**
 * v6.10.7 (T26-M02): Hard-block Sales/Staff or non-Web channels (Zalo / outside_web / sales_manual)
 * from selecting vouchers, redeeming points, or issuing birthday vouchers on behalf of a CTV.
 */
function assertCtvWebOnlyVoucherCaller(actor, body = {}) {
  if (!actor || actor.isAdmin === true || String(actor.uid || '').startsWith('ctv_code_')) {
    return jsonResponse(
      {
        ok: false,
        error: 'CTV_WEB_ONLY_VOUCHER',
        message: 'Ưu đãi và đổi điểm chỉ do chính CTV đã đăng nhập tự chọn khi đặt trên Web; nhân sự không được thao tác hộ.'
      },
      403
    );
  }
  const requestedUid = cleanDocId(body?.ctvUid || body?.uid || '');
  if (requestedUid && requestedUid !== cleanDocId(actor.uid)) {
    return jsonResponse(
      {
        ok: false,
        error: 'CTV_WEB_ONLY_VOUCHER',
        message: 'Chỉ CTV sở hữu tài khoản mới được thao tác đổi điểm và chọn ưu đãi của chính mình trên Web.'
      },
      403
    );
  }
  const rawChannel = String(body?.sourceChannel || body?.channel || body?.bookingChannel || '').trim().toLowerCase();
  if (rawChannel && !['web', 'ctv_web', 'portal_web'].includes(rawChannel)) {
    return jsonResponse(
      {
        ok: false,
        error: 'CTV_WEB_ONLY_VOUCHER',
        channel: rawChannel,
        message: 'Ưu đãi và đổi điểm chỉ áp dụng khi CTV tự đặt trực tiếp trên Web; đơn Zalo / ngoài Web không áp dụng.'
      },
      403
    );
  }
  return null;
}

/* ===== Batch 3 (v6.8.30 — The 19 #2, #3, #16): Sales Points Ledger, Q1-Q7 & 2-Source Voucher Helpers ===== */
const VOUCHER_HOLD_MS = 24 * 3600 * 1000;
const MILESTONE_100_CTV_DOC_ID = 'milestone_100ctv_winner';

export function resolvePeriodKeyVn(raw, nowMs = Date.now()) {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}$/.test(s)) return s;
  return getVnDateParts(nowMs).ym;
}

export function getNextPeriodKey(ym, nowMs = Date.now()) {
  const base = resolvePeriodKeyVn(ym, nowMs);
  const [yStr, mStr] = base.split('-');
  let y = Number(yStr);
  let m = Number(mStr) + 1;
  if (m > 12) {
    m = 1;
    y += 1;
  }
  return `${y}-${String(m).padStart(2, '0')}`;
}

export function formatVoucherCodeV6830(seq = 1) {
  const n = Math.max(1, Math.floor(Number(seq) || 1));
  return `VC${String(n).padStart(6, '0')}`;
}

export function normalizeVoucherCampaignDoc(sourceType, rawDoc = null) {
  const upper = String(sourceType || '').trim().toUpperCase() === 'POINT_REDEEM' ? 'POINT_REDEEM' : 'WELCOME';
  const def = upper === 'POINT_REDEEM' ? VOUCHER_PROGRAM_DEFAULTS.POINT_REDEEM : VOUCHER_PROGRAM_DEFAULTS.WELCOME;
  const src = rawDoc && typeof rawDoc === 'object' ? rawDoc : {};
  const tiers = upper === 'POINT_REDEEM'
    ? (Array.isArray(src.tiers) && src.tiers.length
        ? src.tiers
            .filter((t) => t && Number(t.points) > 0 && Number(t.valueVnd) > 0)
            .map((t) => ({ points: Math.floor(Number(t.points)), valueVnd: Math.floor(Number(t.valueVnd)) }))
            .sort((a, b) => a.points - b.points)
        : def.tiers.map((t) => ({ ...t })))
    : undefined;
  return {
    id: def.id,
    sourceType: upper,
    title: String(src.title || def.title).trim().slice(0, 160),
    ...(upper === 'WELCOME'
      ? {
          valueVnd: Math.max(0, Math.floor(Number(src.valueVnd ?? def.valueVnd) || def.valueVnd)),
          firstWebOrderOnly: src.firstWebOrderOnly !== false
        }
      : {
          tiers,
          holdHours: Math.max(1, Math.floor(Number(src.holdHours ?? def.holdHours) || 24))
        }),
    expiryDays: Math.max(1, Math.floor(Number(src.expiryDays ?? def.expiryDays) || def.expiryDays)),
    maxRedemptions: Math.max(0, Math.floor(Number(src.maxRedemptions ?? def.maxRedemptions ?? 0) || 0)),
    budgetVnd: Math.max(0, Math.floor(Number(src.budgetVnd ?? def.budgetVnd ?? 0) || 0)),
    redeemedCount: Math.max(0, Math.floor(Number(src.redeemedCount) || 0)),
    spentVnd: Math.max(0, Math.floor(Number(src.spentVnd) || 0)),
    productScope: String(src.productScope || def.productScope).trim().toUpperCase(),
    enabled: src.enabled === true,
    expenseGroup: 'MARKETING_EXPENSE',
    deductedFromCommission: false,
    retroactiveAllowed: false,
    policyVersion: Math.max(1, Math.floor(Number(src.policyVersion ?? def.policyVersion) || 1)),
    bannerDesktopUrl: String(src.bannerDesktopUrl || '').trim().slice(0, 500),
    bannerMobileUrl: String(src.bannerMobileUrl || '').trim().slice(0, 500),
    conditionsText: String(src.conditionsText || '').trim().slice(0, 1000),
    updatedBy: String(src.updatedBy || ''),
    updatedAt: String(src.updatedAt || '')
  };
}

export function isProductScopeEligibleForVoucher(voucherScope, ctx = {}) {
  const scope = String(voucherScope || 'ALL_SYSTEM').trim().toUpperCase();
  if (scope === 'ALL_SYSTEM') return true;
  if (scope === 'HOTEL_VILLA_COMBO') {
    const svc = String(ctx.serviceType || 'hotel').trim().toLowerCase();
    return BIRTHDAY_VOUCHER_RULES.ELIGIBLE_SERVICE_TYPES.includes(svc);
  }
  if (scope === 'COMMIT_VOUCHER_ONLY') {
    if (ctx.hasCommitVoucher === true || ctx.hasCommit === true || ctx.hasVoucher === true || ctx.hasTopAccount === true) {
      return true;
    }
    if (String(ctx.productScope || '').trim().toUpperCase() === 'COMMIT_VOUCHER_ONLY') return true;
    const grp = String(ctx.productGroup || ctx.fundGroup || '').trim().toLowerCase().replace(/[\s/-]+/g, '_');
    if (['commit', 'voucher', 'top_account', 'commit_voucher'].includes(grp)) return true;
    if (Array.isArray(ctx.fundGroups)) {
      return ctx.fundGroups.some((g) => ['commit', 'voucher', 'top_account', 'commit_voucher'].includes(String(g || '').trim().toLowerCase().replace(/[\s/-]+/g, '_')));
    }
    return false;
  }
  return false;
}

function normalizeRootOrderCode(rawOrderCode, rawRootOrderCode = '') {
  const explicitRoot = cleanDocId(String(rawRootOrderCode || '').trim().toUpperCase());
  if (explicitRoot) return explicitRoot;
  const raw = cleanDocId(String(rawOrderCode || '').trim().toUpperCase());
  return raw;
}

function buildEmptySalesPointsSummary(staffId, salesEmail = '', salesName = '', nowIso = '') {
  return {
    staffId,
    salesEmail: String(salesEmail || '').trim().toLowerCase(),
    salesName: String(salesName || '').trim(),
    availablePoints: 0,
    pendingReversalDebt: 0,
    lifetimeEarnedPoints: 0,
    lifetimeReversedPoints: 0,
    lifetimeRedeemedPoints: 0,
    lifetimePayoutVnd: 0,
    verifiedCtvCount: 0,
    referralPoints: 0,
    firstWebOrderPoints: 0,
    nextWebOrderPoints: 0,
    outsideWebOrderPoints: 0,
    qrPaidPoints: 0,
    lastClosedPeriodKey: '',
    expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
    deductedFromCommission: false,
    createdAt: nowIso,
    updatedAt: nowIso
  };
}

function buildSalesQrTingeeSummaryForStaff(summaryDoc = {}, ledgerEntries = [], periodKey = '', staffId = '') {
  const sum = summaryDoc && typeof summaryDoc === 'object' ? summaryDoc : {};
  const normStaff = normalizeCanonicalStaffId(staffId || sum.staffId || '') || String(staffId || sum.staffId || '').trim().toUpperCase();
  const normPeriod = String(periodKey || sum.periodKey || '').trim().slice(0, 7);
  const qrEntries = (Array.isArray(ledgerEntries) ? ledgerEntries : []).filter((row) => {
    if (!row || typeof row !== 'object') return false;
    const et = String(row.eventType || '').trim().toUpperCase();
    const origEt = String(row.originalEventType || '').trim().toUpperCase();
    const dk = String(row.dedupKey || row.entryId || row.id || '').trim().toUpperCase();
    return et === 'QR_PAID' || origEt === 'QR_PAID' || dk.startsWith('QR_PAID__') || dk.includes('QR_PAID');
  });

  const qrPaidTotalInSummary = Math.max(0, Math.floor(Number(sum.qrPaidPoints) || 0));
  const qrRedeemedInSummary = Math.max(0, Math.floor(Number(sum.qrRedeemedPoints) || 0));
  const derivedQrAvailable = Math.max(0, qrPaidTotalInSummary - qrRedeemedInSummary);
  const hasExplicitCarryIn = sum.qrPointsCarryIn !== undefined && sum.qrPointsCarryIn !== null;

  let qrLedgerNetPrior = 0;
  let qrLedgerNetCurrent = 0;
  for (const row of qrEntries) {
    const rp = String(row.periodKey || row.createdAt || '').trim().slice(0, 7);
    const delta = Math.round(Number(row.pointsDelta ?? row.points ?? 0) || 0);
    if (normPeriod && rp && rp < normPeriod) {
      qrLedgerNetPrior += delta;
    } else if (!normPeriod || !rp || rp === normPeriod) {
      qrLedgerNetCurrent += delta;
    }
  }

  const qrSummaryInput = {
    ...sum,
    staffId: normStaff,
    periodKey: normPeriod,
    availablePoints: derivedQrAvailable,
    ...(hasExplicitCarryIn
      ? { qrPointsCarryIn: Math.max(0, Math.floor(Number(sum.qrPointsCarryIn) || 0)) }
      : (qrEntries.length > 0
          ? {
              qrPointsCarryIn: Math.max(
                0,
                qrLedgerNetPrior > 0
                  ? (qrLedgerNetPrior - qrRedeemedInSummary)
                  : Math.max(0, derivedQrAvailable - Math.max(0, qrLedgerNetCurrent))
              )
            }
          : {}))
  };

  return projectSalesQrTingeeMonthlyReward({
    summaryDoc: qrSummaryInput,
    ledgerDocs: qrEntries,
    periodKey: normPeriod,
    staffId: normStaff
  });
}

function canActorReviewVoucherRefund(actor, rbac, dataEnv = 'live') {
  if (!actor || !rbac || rbac.personaActive) return false;
  if (actor.isSuperAdmin === true || canActorActAsFounder(actor) || rbac.role === 'founder_admin') {
    return true;
  }
  return isLanAnhGeneralAccountant(actor, { dataEnv });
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
      const [portalCfgSnap, opsCfgSnap] = await Promise.all([
        fsGetDoc(gasFsBase, 'portal_loyalty_config/default', gasSaToken, fetcher).catch(() => null),
        fsGetDoc(gasFsBase, LOYALTY_CONFIG_OPS_PATH, gasSaToken, fetcher).catch(() => null)
      ]);
      gasConfig = mergeLoyaltyConfigDocs(portalCfgSnap?.data, opsCfgSnap?.data);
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
      tiers: resolveEffectiveLoyaltyTiersByDate(gasConfig, gasNowMs).activeTiers,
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
  const personaHeader = String(request.headers.get('X-TT-Pilot-Persona') || '').trim();
  const rbac = resolveLoyaltyRbac(actor, personaHeader);
  const isPersonaReadOnly = Boolean(rbac.readOnly && rbac.personaActive);
  const denyReadOnlyPersona = () => jsonResponse(
    { ok: false, error: 'PERSONA_PREVIEW_READ_ONLY', message: 'Chế độ xem thử vai trò chỉ cho phép xem, không trao quyền ghi.' },
    403
  );

  const readConfig = async () => {
    try {
      const [portalSnap, opsSnap] = await Promise.all([
        fsGetDoc(fsBase, 'portal_loyalty_config/default', saToken, fetcher).catch(() => null),
        fsGetDoc(fsBase, LOYALTY_CONFIG_OPS_PATH, saToken, fetcher).catch(() => null)
      ]);
      return mergeLoyaltyConfigDocs(portalSnap?.data, opsSnap?.data);
    } catch {
      return normalizeLoyaltyConfig(DEFAULT_LOYALTY_CONFIG);
    }
  };

  /* ===== 1. ctv_header_summary / header_summary (O(1) single-doc read) ===== */
  if (rawAction === 'ctv_header_summary' || rawAction === 'header_summary') {
    const targetUid = String(actor.uid || '');
    if (targetUid.startsWith('ctv_code_')) {
      const cfg = normalizeLoyaltyConfig(DEFAULT_LOYALTY_CONFIG);
      const safeCfg = sanitizeConfigForCtvResponse(cfg, nowMs);
      const summary = buildRewardsSummary(null, cfg, { isAdmin: false, nowMs });
      return jsonResponse({
        ok: true,
        uid: targetUid,
        isQuickCode: true,
        summary,
        recentNotifications: [],
        unreadCount: 0,
        config: safeCfg,
        tierSchedule: summary.tierSchedule,
        activeTiers: summary.activeTiers,
        upcomingSchedule: summary.upcomingSchedule,
        transitionBannerVi: summary.transitionBannerVi,
        effectiveFrom: summary.effectiveFrom
      });
    }
    const [rwSnap, config] = await Promise.all([
      fsGetDoc(fsBase, `portal_ctv_rewards/${encodeURIComponent(targetUid)}`, saToken, fetcher).catch(() => null),
      readConfig()
    ]);
    let rewardsDoc = rwSnap?.data || null;
    // v6.8.13 (#5): Lazy-Mature 0 dong — only when this CTV has pending points (0 extra subrequests otherwise).
    if (rewardsDoc && Number(rewardsDoc.pendingPoints) > 0) {
      const lazy = await lazyMatureForCtv({
        env,
        fsBase,
        saToken,
        fetcher,
        uid: targetUid,
        tiers: resolveEffectiveLoyaltyTiersByDate(config, nowMs).activeTiers,
        nowMs
      });
      if (lazy.changed) {
        const fresh = await fsGetDoc(fsBase, `portal_ctv_rewards/${encodeURIComponent(targetUid)}`, saToken, fetcher).catch(() => null);
        if (fresh?.data) rewardsDoc = fresh.data;
      }
    }
    const summary = sanitizeCtvOutboundPayload(buildRewardsSummary(rewardsDoc, config, { isAdmin: false, nowMs }));
    const recentNotifications = sanitizeCtvOutboundPayload(
      Array.isArray(rewardsDoc?.recentNotifications) ? rewardsDoc.recentNotifications.slice(0, 15) : []
    );
    return jsonResponse({
      ok: true,
      uid: targetUid,
      summary,
      recentNotifications,
      unreadCount: summary.unreadCount,
      config: sanitizeConfigForCtvResponse(config, nowMs),
      tierSchedule: summary.tierSchedule,
      activeTiers: summary.activeTiers,
      upcomingSchedule: summary.upcomingSchedule,
      transitionBannerVi: summary.transitionBannerVi,
      effectiveFrom: summary.effectiveFrom
    });
  }

  /* ===== 2. ctv_detail ===== */
  if (rawAction === 'ctv_detail') {
    const requestingOther = Boolean(actor.isAdmin && body.uid && cleanDocId(body.uid) !== actor.uid);
    if (requestingOther && !rbac.canView) {
      return jsonResponse({ ok: false, error: 'FORBIDDEN' }, 403);
    }
    const targetUid = actor.isAdmin && body.uid ? cleanDocId(body.uid) : actor.uid;
    const [rwSnap, accSnap, config] = await Promise.all([
      fsGetDoc(fsBase, `portal_ctv_rewards/${encodeURIComponent(targetUid)}`, saToken, fetcher).catch(() => null),
      fsGetDoc(fsBase, `portal_ctv_accounts/${encodeURIComponent(targetUid)}`, saToken, fetcher).catch(() => null),
      readConfig()
    ]);
    if (requestingOther && (rbac.scope === 'self' || rbac.scope === 'branch')) {
      if (!accSnap?.data || !isAccountInRbacScope(accSnap.data, rbac)) {
        return jsonResponse({ ok: false, error: 'OUT_OF_SCOPE' }, 403);
      }
    }
    let rewardsDoc = rwSnap?.data || null;
    let pendingItems = [];
    if (rewardsDoc && Number(rewardsDoc.pendingPoints) > 0) {
      const lazy = await lazyMatureForCtv({
        env,
        fsBase,
        saToken,
        fetcher,
        uid: targetUid,
        tiers: resolveEffectiveLoyaltyTiersByDate(config, nowMs).activeTiers,
        nowMs
      });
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
    const summary = sanitizeCtvOutboundPayload(buildRewardsSummary(rewardsDoc, config, { isAdmin: Boolean(actor.isAdmin && requestingOther), nowMs }));
    const recentLedger = sanitizeCtvOutboundPayload(
      Array.isArray(rewardsDoc?.recentLedger) ? rewardsDoc.recentLedger.slice(0, 20) : []
    );
    const recentNotifications = sanitizeCtvOutboundPayload(
      Array.isArray(rewardsDoc?.recentNotifications) ? rewardsDoc.recentNotifications.slice(0, 15) : []
    );
    const safeAccount = accSnap?.data ? sanitizeCtvOutboundPayload(accSnap.data) : null;
    const safePendingItems = sanitizeCtvOutboundPayload(pendingItems);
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
      account: safeAccount,
      pendingItems: safePendingItems,
      orderHistory: sanitizeCtvOutboundPayload(orderHistory),
      recentLedger,
      recentNotifications,
      unreadCount: summary.unreadCount,
      config: actor.isAdmin ? attachTierScheduleToAdminConfig(config, nowMs) : sanitizeConfigForCtvResponse(config, nowMs),
      tierSchedule: summary.tierSchedule,
      activeTiers: summary.activeTiers,
      upcomingSchedule: summary.upcomingSchedule,
      transitionBannerVi: summary.transitionBannerVi,
      effectiveFrom: summary.effectiveFrom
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
    if (!actor.isAdmin || !rbac.canView) {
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

    const isSalesScoped = rbac.scope === 'self';
    const isBranchScoped = rbac.scope === 'branch';

    let excludedRoleplayCount = 0;
    const accounts = [];
    for (const item of rawAccounts) {
      const doc = { id: item.id, ...item.data };
      if (!includeRoleplayTest && isRoleplayTestRecord(doc)) {
        excludedRoleplayCount++;
        continue;
      }
      if ((isSalesScoped || isBranchScoped) && !isAccountInRbacScope(doc, rbac)) continue;
      accounts.push(doc);
    }

    const allowedCtvUids = new Set(
      accounts.map((a) => cleanDocId(a.uid || a.id)).filter(Boolean)
    );

    const rewards = [];
    for (const item of rawRewards) {
      const doc = { id: item.id, ...item.data };
      if (!includeRoleplayTest && isRoleplayTestRecord(doc)) {
        excludedRoleplayCount++;
        continue;
      }
      if (isSalesScoped || isBranchScoped) {
        const rwUid = cleanDocId(stripPilotPrefix(doc.uid || doc.ctvUid || doc.id));
        if (!allowedCtvUids.has(rwUid)) continue;
      }
      rewards.push(doc);
    }

    const orders = [];
    for (const item of rawOrders) {
      const doc = { id: item.id, ...item.data };
      if (!includeRoleplayTest && isRoleplayTestRecord(doc)) {
        excludedRoleplayCount++;
        continue;
      }
      if ((isSalesScoped || isBranchScoped) && !isOrderInRbacScope(doc, rbac)) continue;
      orders.push(doc);
    }

    const salesRewards = [];
    for (const item of rawSalesRewards) {
      const doc = { id: item.id, ...item.data };
      if (!includeRoleplayTest && isRoleplayTestRecord(doc)) {
        excludedRoleplayCount++;
        continue;
      }
      if (isSalesScoped) {
        const beneficiary = String(doc.beneficiarySalesEmail || doc.salesEmail || doc.assignedSalesEmail || doc.referredBySalesEmail || '').trim().toLowerCase();
        if (beneficiary !== rbac.email) continue;
      } else if (isBranchScoped && !isAccountInRbacScope(doc, rbac)) {
        continue;
      }
      salesRewards.push(doc);
    }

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

    const adminConfig = attachTierScheduleToAdminConfig(config, nowMs);
    return jsonResponse({
      ok: true,
      actorRole: rbac.role,
      actorRoleLabel: rbac.label,
      scope: rbac.scope,
      readOnly: rbac.readOnly,
      permissions: {
        canView: rbac.canView,
        canViewAdminBoards: rbac.canViewAdminBoards,
        canReadPublishedPromos: rbac.canReadPublishedPromos,
        canManagePromos: rbac.canManagePromos,
        canPropose: rbac.canPropose,
        canApprove: rbac.canApprove,
        canMaturePending: rbac.canMaturePending,
        canSaveConfig: rbac.canSaveConfig
      },
      config: adminConfig,
      tierSchedule: adminConfig.tierSchedule,
      activeTiers: adminConfig.activeTiers,
      upcomingSchedule: adminConfig.upcomingSchedule,
      transitionBannerVi: adminConfig.transitionBannerVi,
      effectiveFrom: adminConfig.effectiveFrom,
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
    if (isPersonaReadOnly) return denyReadOnlyPersona();
    if (rbac.role === 'accountant_restricted' || rbac.role === 'none' || rbac.role === 'sales') {
      return jsonResponse({ ok: false, error: 'FORBIDDEN_APPROVE_CTV' }, 403);
    }
    if (rawAction === 'approve_ctv_account' || rawAction === 'update_ctv_account') {
      if (!rbac.canApprove && !actor.canApproveCtv) {
        return jsonResponse({ ok: false, error: 'FORBIDDEN_APPROVE_CTV' }, 403);
      }
    } else if (!actor.isSuperAdmin && !actor.canApproveCtv && !rbac.canPropose) {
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

    if (typeof context?.waitUntil === 'function') {
      scheduleCtvSheetMirror1to1(context, env, fetcher);
    }

    return jsonResponse({ ok: true, uid: targetUid, account: mergedAccount });
  }

  /* ===== 6. reconcile_and_credit (ACID beginTransaction -> batchGet -> commit) ===== */
  if (rawAction === 'reconcile_and_credit') {
    if (isPersonaReadOnly) return denyReadOnlyPersona();
    if (
      rbac.role === 'sales'
      || rbac.role === 'accountant_restricted'
      || (!actor.isSuperAdmin && !actor.canReconcileOrders)
    ) {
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

          const snap1 = await batchGet([orderPath, ledgerPath, configPath, LOYALTY_CONFIG_OPS_PATH]);
          const orderSnap = snap1.get(orderPath);
          const ledgerSnap = snap1.get(ledgerPath);
          const configSnap = snap1.get(configPath);
          const opsConfigSnap = snap1.get(LOYALTY_CONFIG_OPS_PATH);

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

          // v6.10.7 (T25-M07): Block crediting points on orders explicitly locked or revoked by Founder/NV005
          if (
            order.ctvLoyaltyLocked === true
            || order.loyaltySyncState === OPS_LOYALTY_STATES.LOCKED_NO_POINTS
            || order.loyaltySyncState === OPS_LOYALTY_STATES.REVOKED
          ) {
            return {
              abort: true,
              response: jsonResponse(
                {
                  ok: false,
                  error: 'ORDER_LOYALTY_LOCKED',
                  message: 'Đơn hàng đã bị khóa tích điểm CTV nên không thể cộng điểm.'
                },
                409
              )
            };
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

          const config = mergeLoyaltyConfigDocs(configSnap?.data, opsConfigSnap?.data);
          const ctvUid = cleanDocId(order.ctvUid || body.ctvUid);
          if (!ctvUid || ctvUid.startsWith('ctv_code_')) {
            // v6.10.7 (T25-M07): If order belongs to an unactivated CTV/Agency (has code or phone),
            // park pending verification points in ops_lookup_index/unclaimed_loyalty__{dataEnv}__{canonicalKey}.
            const custType = String(body.customerType || order.customerType || '').trim().toUpperCase();
            const ctvCodeRef = cleanDocId(
              body.ctvProfileCode || body.ctvCode || body.ctvShortCode || order.ctvProfileCode || order.ctvShortCode || order.ctvCode || ''
            ).toUpperCase();
            const ctvPhoneRef = String(body.ctvPhone || order.ctvPhone || order.guestPhone || '').trim();
            const ctvEmailRef = String(body.ctvEmail || order.ctvEmail || '').trim().toLowerCase();
            const isUnclaimedCtvOrAgency = Boolean(
              (custType === 'CTV' || custType === 'AGENCY' || custType === 'DAI_LY' || order.ctvUnidentified === true || body.ctvUnidentified === true)
              && (ctvCodeRef || ctvPhoneRef || ctvEmailRef)
            );
            if (!isUnclaimedCtvOrAgency) {
              return {
                abort: true,
                response: jsonResponse(
                  { ok: false, error: 'CTV_UID_REQUIRED', message: 'Đơn hàng phải gắn với tài khoản CTV cá nhân để cộng điểm.' },
                  400
                )
              };
            }

            const dataEnv = resolveLoyaltyDataEnv(body.dataEnv || order.dataEnv || 'live');
            const canonicalKey = buildCanonicalLoyaltyKey(order.sourceCtvRequestId || '', order.orderCode || orderId);
            const unclaimedDocId = buildUnclaimedLoyaltyDocId(dataEnv, canonicalKey);
            const unclaimedPath = `${LOOKUP_COLLECTION}/${unclaimedDocId}`;
            const unclaimedSnap = (await batchGet([unclaimedPath])).get(unclaimedPath);
            if (unclaimedSnap?.exists && unclaimedSnap.data) {
              return {
                abort: true,
                response: jsonResponse({
                  ok: true,
                  idempotent: true,
                  unclaimed: true,
                  status: unclaimedSnap.data.status || 'PENDING_CTV_ACTIVATION',
                  unclaimedDocId,
                  canonicalLoyaltyKey: canonicalKey,
                  record: unclaimedSnap.data
                })
              };
            }

            const channelItemsUncl = Array.isArray(body.items) ? body.items : (Array.isArray(order.items) ? order.items : null);
            const explicitChUncl = body.sourceChannel || order.sourceChannel || '';
            const orderForRateUncl = {
              ...normalizeOrderForRate(order, body.bookingDate || body.bookedDate || ''),
              loyaltyTierSnapshot: String(order.loyaltyTierSnapshot || body.loyaltyTierSnapshot || 'SILVER').trim().toUpperCase()
            };
            const chUncl = explicitChUncl
              ? resolveChannelForRate(orderForRateUncl, explicitChUncl)
              : (channelItemsUncl ? 'web' : resolveChannelForRate(orderForRateUncl));
            const rateUncl = resolveCtvPointRateForOrder({
              order: orderForRateUncl,
              config,
              sourceChannel: chUncl,
              items: channelItemsUncl,
              nowMs
            });
            let nightsUncl = 0;
            if (channelItemsUncl) {
              nightsUncl = computeCtvPointsForOrder(channelItemsUncl, chUncl, { order: orderForRateUncl, config, nowMs }).roomNights;
            } else {
              nightsUncl = Math.floor(Number(body.verifiedRoomNights || order.verifiedRoomNights || order.totalRoomNights || 0));
              if (nightsUncl <= 0) {
                nightsUncl = computeRoomNights(body.checkIn || order.checkIn, body.checkOut || order.checkOut, body.roomsCount || order.roomsCount || 1);
              }
              if (nightsUncl <= 0 && Number(body.roomsCount || order.roomsCount) > 0 && Number(body.nightsCount || order.nightsCount) > 0) {
                nightsUncl = Math.floor(Number(body.roomsCount || order.roomsCount)) * Math.floor(Number(body.nightsCount || order.nightsCount));
              }
            }
            if (nightsUncl <= 0) {
              return {
                abort: true,
                response: jsonResponse(
                  { ok: false, error: 'INVALID_ROOM_NIGHTS', message: 'Số đêm phòng đối soát phải lớn hơn 0.' },
                  400
                )
              };
            }
            const usablePtsUncl = nightsUncl * rateUncl.usableRatePerNight;
            const tierPtsUncl = nightsUncl * rateUncl.tierRatePerNight;
            const unclaimedRecord = {
              indexId: unclaimedDocId,
              kind: 'unclaimed_loyalty',
              status: 'PENDING_CTV_ACTIVATION',
              dataEnv,
              canonicalLoyaltyKey: canonicalKey,
              orderId,
              orderCode: String(order.orderCode || orderId),
              customerType: custType || 'CTV',
              ctvCode: ctvCodeRef,
              ctvPhone: ctvPhoneRef,
              ctvEmail: ctvEmailRef,
              ctvName: String(body.ctvName || order.ctvName || '').trim(),
              sourceChannel: rateUncl.sourceChannel,
              verifiedRoomNights: nightsUncl,
              usableRatePerNight: rateUncl.usableRatePerNight,
              tierRatePerNight: rateUncl.tierRatePerNight,
              usablePoints: usablePtsUncl,
              tierPoints: tierPtsUncl,
              loyaltyPolicyVersion: rateUncl.policyVersion,
              loyaltyTierSnapshot: orderForRateUncl.loyaltyTierSnapshot,
              reconciledBy: actor.email,
              createdAt: nowIso,
              updatedAt: nowIso
            };
            const ordPatchUncl = {
              loyaltySyncState: 'PENDING_CTV_ACTIVATION',
              unclaimedLoyaltyDocId: unclaimedDocId,
              verifiedRoomNights: nightsUncl,
              loyaltyPolicyVersion: rateUncl.policyVersion,
              loyaltyPointsPerRoomNightSnapshot: rateUncl.usableRatePerNight,
              loyaltyTierPointsPerRoomNightSnapshot: rateUncl.tierRatePerNight,
              updatedAt: nowIso
            };
            return {
              writes: [
                makeUpdateWrite(dbName, unclaimedPath, unclaimedRecord, { currentDocument: { exists: false } }),
                makeUpdateWrite(dbName, orderPath, ordPatchUncl, { updateMask: Object.keys(ordPatchUncl) })
              ],
              result: {
                ok: true,
                idempotent: false,
                unclaimed: true,
                status: 'PENDING_CTV_ACTIVATION',
                unclaimedDocId,
                canonicalLoyaltyKey: canonicalKey,
                verifiedRoomNights: nightsUncl,
                usableRatePerNight: rateUncl.usableRatePerNight,
                tierRatePerNight: rateUncl.tierRatePerNight,
                usablePoints: usablePtsUncl,
                tierPoints: tierPtsUncl,
                sourceChannel: rateUncl.sourceChannel,
                record: unclaimedRecord
              }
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

          // Batch 3 (#3.4): Server-side Q1-Q7 Anti-Fraud Guard
          const hasPaidAmounts = order.totalReceivable !== undefined
            || order.grossTotal !== undefined
            || body.totalReceivable !== undefined
            || body.grossTotal !== undefined;
          const afCheck = evaluateLoyaltyAntiFraudQ1ToQ7({
            duplicatePhone: Boolean(body.duplicatePhone || ctvDoc.duplicatePhone || ctvDoc.quarantineStatus === 'DUPLICATE_PHONE_REVIEW'),
            otpVerified: body.otpVerified !== undefined ? body.otpVerified : (ctvDoc.otpVerified !== false),
            ctvApproved: body.ctvApproved !== undefined
              ? body.ctvApproved
              : (ctvDoc.approvalStatus ? String(ctvDoc.approvalStatus).toUpperCase() === 'APPROVED' : true),
            isSelfReferral: Boolean(body.isSelfReferral || order.isSelfReferral || ctvDoc.isSelfReferral),
            duplicateRootOrder: Boolean(body.duplicateRootOrder),
            paidInFull: body.paidInFull !== undefined
              ? body.paidInFull
              : (hasPaidAmounts ? isOrderPaidEnoughAfterVoucher({ ...order, ...body }) : true),
            isCancelledOrRefunded: Boolean(
              body.isCancelledOrRefunded
              || order.loyaltyReversed === true
              || ['Đã hủy', 'cancelled', 'refunded'].includes(String(order.status || ''))
            )
          });
          if (!afCheck.ok) {
            return {
              abort: true,
              response: jsonResponse(
                {
                  ok: false,
                  error: afCheck.violations[0],
                  violations: afCheck.violations,
                  message: 'Đơn hàng không đạt kiểm tra chống gian lận Q1-Q7.'
                },
                400
              )
            };
          }

          const rewards = rewardsSnap?.exists && rewardsSnap.data ? rewardsSnap.data : {};
          const curUsable = Math.max(0, Number(rewards.usablePoints || 0));
          const curTierPts = Math.max(0, Number(rewards.tierPoints || 0));
          const curDebt = Math.max(0, Number(rewards.pointDebt || 0));
          const curCompleted = Math.max(0, Number(rewards.completedOrdersCount || 0));
          const curRoomNights = Math.max(0, Number(rewards.totalRoomNights || 0));
          const prevRecognizedFloor = String(rewards.recognizedMinTierKey || rewards.tierKey || '').trim().toUpperCase();
          const prevTier = resolveCtvTier(curTierPts, config, { recognizedMinTierKey: prevRecognizedFloor, nowMs });

          const channelItems = Array.isArray(body.items) ? body.items : (Array.isArray(order.items) ? order.items : null);
          const explicitChannelRaw = body.sourceChannel || order.sourceChannel || '';
          const useChannelAware = Boolean(
            channelItems
            || explicitChannelRaw
            || order.sourceCtvRequestId
            || order.loyaltyPointsPerRoomNightSnapshot
            || body.useChannelRates === true
            || order.useChannelRates === true
          );
          const frozenTierSnapshot = String(
            order.loyaltyTierSnapshot || order.ctvTierAtBooking || body.loyaltyTierSnapshot || prevTier.key || 'SILVER'
          ).trim().toUpperCase();
          const orderForRate = {
            ...normalizeOrderForRate(order, body.bookingDate || body.bookedDate || ''),
            loyaltyTierSnapshot: frozenTierSnapshot
          };
          const resolvedChannelForRate = explicitChannelRaw
            ? resolveChannelForRate(orderForRate, explicitChannelRaw)
            : (channelItems ? 'web' : resolveChannelForRate(orderForRate));
          const rateInfo = resolveCtvPointRateForOrder({
            order: orderForRate,
            config,
            sourceChannel: resolvedChannelForRate,
            items: channelItems,
            nowMs
          });

          let verifiedRoomNights = 0;
          let effectiveRate = config.pointsPerRoomNight;
          let effectiveTierRate = config.pointsPerRoomNight;
          let effectiveSourceChannel = 'legacy';
          let effectivePolicyVersion = rateInfo.policyVersion;

          if (channelItems) {
            const ctvCalc = computeCtvPointsForOrder(channelItems, resolvedChannelForRate, {
              order: orderForRate,
              config,
              nowMs
            });
            verifiedRoomNights = ctvCalc.roomNights;
            effectiveRate = Number(body.pointsPerRoomNight) > 0 ? Number(body.pointsPerRoomNight) : (ctvCalc.usableRatePerNight ?? ctvCalc.ratePerNight);
            effectiveTierRate = Number(body.pointsPerRoomNight) > 0 ? Number(body.pointsPerRoomNight) : (ctvCalc.tierRatePerNight ?? effectiveRate);
            effectivePolicyVersion = ctvCalc.policyVersion;
            effectiveSourceChannel = ctvCalc.sourceChannel;
          } else {
            // Compute verifiedRoomNights = rooms x nights
            verifiedRoomNights = Math.floor(Number(body.verifiedRoomNights || 0));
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
            if (useChannelAware) {
              effectiveSourceChannel = rateInfo.sourceChannel;
              effectiveRate = Number(body.pointsPerRoomNight) > 0
                ? Number(body.pointsPerRoomNight)
                : (rateInfo.usableRatePerNight ?? rateInfo.ratePerNight);
              effectiveTierRate = Number(body.pointsPerRoomNight) > 0
                ? Number(body.pointsPerRoomNight)
                : (rateInfo.tierRatePerNight ?? effectiveRate);
            }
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

          const earnedPoints = verifiedRoomNights * effectiveRate;
          const earnedTierPoints = verifiedRoomNights * effectiveTierRate;

          const debtOffset = Math.min(earnedPoints, curDebt);
          const usableDelta = earnedPoints - debtOffset;
          const nextPointDebt = curDebt - debtOffset;
          const nextUsablePoints = curUsable + usableDelta;
          const nextTierPoints = curTierPts + earnedTierPoints;

          const nextTier = resolveCtvTier(nextTierPoints, config, { recognizedMinTierKey: prevRecognizedFloor || prevTier.key, nowMs });
          const nextRecognizedFloor = (TIER_ORDER_RANK[nextTier.key] || 1) >= (TIER_ORDER_RANK[prevRecognizedFloor || prevTier.key] || 1)
            ? nextTier.key
            : (prevRecognizedFloor || prevTier.key);
          const tierUpgraded = nextTier.key !== prevTier.key && (TIER_ORDER_RANK[nextTier.key] || 1) > (TIER_ORDER_RANK[prevTier.key] || 1);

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
            pointsPerRoomNight: effectiveRate,
            usableRatePerNight: effectiveRate,
            tierRatePerNight: effectiveTierRate,
            loyaltyTierSnapshot: frozenTierSnapshot,
            loyaltyPolicyVersion: effectivePolicyVersion,
            loyaltyPointsPerRoomNightSnapshot: effectiveRate,
            loyaltyTierPointsPerRoomNightSnapshot: effectiveTierRate,
            loyaltyCreditedPoints: earnedPoints,
            loyaltyCreditedTierPoints: earnedTierPoints,
            pointsDelta: earnedPoints,
            tierPointsDelta: earnedTierPoints,
            sourceChannel: effectiveSourceChannel,
            earnedPoints,
            earnedTierPoints,
            earnedValueVnd: earnedPoints * CTV_POINTS_CHANNEL_RATES.POINT_VALUE_VND,
            debtOffset,
            usableDelta,
            tierDelta: earnedTierPoints,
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
              ratePerNight: effectiveRate,
              usableRatePerNight: effectiveRate,
              tierRatePerNight: effectiveTierRate,
              sourceChannel: effectiveSourceChannel,
              earnedPoints,
              earnedTierPoints,
              earnedValueVnd: earnedPoints * CTV_POINTS_CHANNEL_RATES.POINT_VALUE_VND,
              debtOffset,
              usableDelta,
              tierDelta: earnedTierPoints,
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
            recognizedMinTierKey: nextRecognizedFloor,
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
            loyaltyTierSnapshot: frozenTierSnapshot,
            loyaltyPolicyVersion: effectivePolicyVersion,
            loyaltyPointsPerRoomNightSnapshot: effectiveRate,
            loyaltyTierPointsPerRoomNightSnapshot: effectiveTierRate,
            loyaltyCreditedPoints: earnedPoints,
            loyaltyCreditedTierPoints: earnedTierPoints,
            loyaltyPointsCredited: earnedPoints,
            loyaltyLedgerId: ledgerId,
            loyaltyLastEntryId: ledgerId,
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
              ratePerNight: effectiveRate,
              usableRatePerNight: effectiveRate,
              tierRatePerNight: effectiveTierRate,
              loyaltyTierSnapshot: frozenTierSnapshot,
              policyVersion: effectivePolicyVersion,
              loyaltyPolicyVersion: effectivePolicyVersion,
              loyaltyPointsPerRoomNightSnapshot: effectiveRate,
              loyaltyTierPointsPerRoomNightSnapshot: effectiveTierRate,
              loyaltyCreditedPoints: earnedPoints,
              loyaltyCreditedTierPoints: earnedTierPoints,
              sourceChannel: effectiveSourceChannel,
              earnedPoints,
              earnedTierPoints,
              earnedValueVnd: earnedPoints * CTV_POINTS_CHANNEL_RATES.POINT_VALUE_VND,
              debtOffset,
              usableDelta,
              tierDelta: earnedTierPoints,
              tierUpgraded,
              ledgerId,
              salesRewardsCreated,
              summary: buildRewardsSummary(nextRewardsDoc, config, { isAdmin: true, nowMs })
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
    if (isPersonaReadOnly) return denyReadOnlyPersona();
    if (
      rbac.role === 'sales'
      || rbac.role === 'accountant_restricted'
      || (!actor.isSuperAdmin && !actor.canReconcileOrders)
    ) {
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

          const snap1 = await batchGet([orderPath, creditPath, revPath, configPath, LOYALTY_CONFIG_OPS_PATH]);
          const orderSnap = snap1.get(orderPath);
          const creditSnap = snap1.get(creditPath);
          const revSnap = snap1.get(revPath);
          const configSnap = snap1.get(configPath);
          const opsConfigSnap = snap1.get(LOYALTY_CONFIG_OPS_PATH);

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

          const config = mergeLoyaltyConfigDocs(configSnap?.data, opsConfigSnap?.data);
          const rewards = rewardsSnap?.exists && rewardsSnap.data ? rewardsSnap.data : {};

          const revInfo = resolveOrderReversalPoints({
            order: normalizeOrderForRate(order),
            ledgerDoc: { ...creditDoc, pointsDelta: creditDoc.pointsDelta ?? creditDoc.earnedPoints },
            config,
            creditedNights: Math.max(0, Number(creditDoc.verifiedRoomNights || order.verifiedRoomNights || 0))
          });
          const reversedPoints = Math.max(0, Number(revInfo.pointsToReverse || 0));
          const curUsable = Math.max(0, Number(rewards.usablePoints || 0));
          const curTierPts = Math.max(0, Number(rewards.tierPoints || 0));
          const curDebt = Math.max(0, Number(rewards.pointDebt || 0));

          // Non-negative usablePoints + pointDebt + instant tier downgrade!
          const shortfall = Math.max(0, reversedPoints - curUsable);
          const nextUsablePoints = Math.max(0, curUsable - reversedPoints);
          const nextPointDebt = curDebt + shortfall;
          const nextTierPoints = Math.max(0, curTierPts - reversedPoints);
          const prevFloorKey = String(rewards.recognizedMinTierKey || rewards.tierKey || '').trim().toUpperCase();
          const prevTier = resolveCtvTier(curTierPts, config, { recognizedMinTierKey: prevFloorKey, nowMs });
          const activeScheduleAtRev = resolveEffectiveLoyaltyTiersByDate(config, nowMs);
          const legacyScheduleAtRev = resolveEffectiveLoyaltyTiersByDate(config, Date.UTC(2026, 11, 31, 16, 0, 0));
          const nextNaturalTier = resolveTierForPointsV6813(nextTierPoints, activeScheduleAtRev.activeTiers);
          const legacyNextTier = resolveTierForPointsV6813(nextTierPoints, legacyScheduleAtRev.activeTiers);
          const preservedFloor = (TIER_ORDER_RANK[legacyNextTier.key] || 1) >= (TIER_ORDER_RANK[prevFloorKey] || 1)
            ? prevFloorKey
            : legacyNextTier.key;
          const nextTier = resolveCtvTier(nextTierPoints, config, {
            nowMs,
            recognizedMinTierKey: preservedFloor && (TIER_ORDER_RANK[preservedFloor] || 1) > (TIER_ORDER_RANK[nextNaturalTier.key] || 1)
              ? preservedFloor
              : ''
          });
          const tierDowngraded = nextTier.key !== prevTier.key && (TIER_ORDER_RANK[nextTier.key] || 1) < (TIER_ORDER_RANK[prevTier.key] || 1);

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
            recognizedMinTierKey: nextTier.key,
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
              summary: buildRewardsSummary(nextRewardsDoc, config, { nowMs })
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
    if (rbac.readOnly) {
      return denyReadOnlyPersona();
    }
    if (rbac.role !== 'founder_admin' || !rbac.canSaveConfig) {
      return jsonResponse({ ok: false, error: 'FOUNDER_ADMIN_ONLY', message: 'Chỉ Founder/Admin được lưu cấu hình hạng.' }, 403);
    }
    const prevCfg = await readConfig();
    const rawPatch = (body.config && typeof body.config === 'object') ? body.config : body;
    const platGuard = checkPlatinumActivationGuard(rawPatch);
    if (platGuard) {
      return jsonResponse({ ok: false, error: platGuard.error, message: platGuard.message }, 400);
    }
    const rawEffective = String(
      rawPatch.webPointsEffectiveFrom
      || rawPatch.effectiveFrom
      || body.webPointsEffectiveFrom
      || body.effectiveFrom
      || prevCfg.webPointsEffectiveFrom
      || DEFAULT_LOYALTY_CONFIG.webPointsEffectiveFrom
    ).trim();
    const effectiveFrom = /^\d{4}-\d{2}-\d{2}/.test(rawEffective)
      ? rawEffective.slice(0, 10)
      : DEFAULT_LOYALTY_CONFIG.webPointsEffectiveFrom;
    const normalized = normalizeLoyaltyConfig({
      ...prevCfg,
      ...rawPatch,
      webPointsEffectiveFrom: effectiveFrom,
      tiersEffectiveFrom: rawPatch.tiersEffectiveFrom || effectiveFrom,
      effectiveFrom
    });
    if (!validateTiersForSave(normalized.tiers)) {
      return jsonResponse({ ok: false, error: 'INVALID_TIER_THRESHOLDS', message: 'Ngưỡng điểm các hạng đã cấu hình phải tăng dần và lớn hơn 0.' }, 400);
    }
    const savedGoldMin = Number(normalized.tiers.find((t) => t.key === 'GOLD')?.minPoints) || 0;
    const explicitV2Tiers = rawPatch.tierPolicyVersion !== undefined
      ? Math.max(0, Math.floor(Number(rawPatch.tierPolicyVersion) || 0))
      : (Array.isArray(rawPatch.tiers) && (savedGoldMin >= 200 || normalized.platinumEnabled === true)
          ? Math.max(2, Number(prevCfg.tierPolicyVersion) || 2)
          : (Number(prevCfg.tierPolicyVersion) || 0));
    const nextVersion = Math.max(0, Number(prevCfg.configVersion) || 0) + 1;
    const prevPolicyVer = Math.max(2, Number(prevCfg.policyVersion) || 2);
    const policyFieldsChanged = normalized.webPointsPerRoomNight !== prevCfg.webPointsPerRoomNight
      || normalized.legacyWebPointsPerRoomNight !== prevCfg.legacyWebPointsPerRoomNight
      || normalized.outsideWebPointsPerRoomNight !== prevCfg.outsideWebPointsPerRoomNight
      || normalized.webPointsEffectiveFrom !== prevCfg.webPointsEffectiveFrom;
    const nextPolicyVersion = policyFieldsChanged ? prevPolicyVer + 1 : prevPolicyVer;
    const nextPolicyHistory = [
      ...(Array.isArray(prevCfg.policyHistory) ? prevCfg.policyHistory : []),
      {
        policyVersion: nextPolicyVersion,
        configVersion: nextVersion,
        webPointsPerRoomNight: normalized.webPointsPerRoomNight,
        legacyWebPointsPerRoomNight: normalized.legacyWebPointsPerRoomNight,
        outsideWebPointsPerRoomNight: normalized.outsideWebPointsPerRoomNight,
        webPointsEffectiveFrom: effectiveFrom,
        effectiveFrom,
        updatedBy: actor.email,
        updatedAt: nowIso
      }
    ].slice(-50);
    const versioned = {
      ...normalized,
      tierPolicyVersion: explicitV2Tiers,
      configVersion: nextVersion,
      policyVersion: nextPolicyVersion,
      webPointsEffectiveFrom: effectiveFrom,
      tiersEffectiveFrom: normalized.tiersEffectiveFrom || effectiveFrom,
      effectiveFrom,
      policyHistory: nextPolicyHistory
    };
    const payload = {
      ...versioned,
      updatedBy: actor.email,
      updatedAt: nowIso
    };
    const [portalRes, opsSysRes] = await Promise.all([
      fsPatchDoc(fsBase, 'portal_loyalty_config/default', payload, saToken, fetcher, { merge: false }),
      fsPatchDoc(fsBase, LOYALTY_CONFIG_OPS_PATH, payload, saToken, fetcher, { merge: false })
    ]);
    if (!portalRes.ok || !opsSysRes.ok) return jsonResponse({ ok: false, error: 'CONFIG_WRITE_FAILED' }, 502);
    // Immutable version archive: past orders keep the config version they were closed under (non-retroactive).
    await fsPatchDoc(fsBase, `portal_loyalty_config/v${nextVersion}`, payload, saToken, fetcher, { merge: false }).catch(() => null);
    const scheduledCfg = attachTierScheduleToAdminConfig(versioned, nowMs);
    return jsonResponse({
      ok: true,
      config: scheduledCfg,
      tierSchedule: scheduledCfg.tierSchedule,
      activeTiers: scheduledCfg.activeTiers,
      upcomingSchedule: scheduledCfg.upcomingSchedule,
      transitionBannerVi: scheduledCfg.transitionBannerVi,
      configVersion: nextVersion,
      policyVersion: nextPolicyVersion,
      webPointsEffectiveFrom: effectiveFrom,
      effectiveFrom
    });
  }

  /* ===== 8a. v6.10.7 (T25-M07): threshold_impact_report (Founder & General Accountant Lan Anh ONLY) ===== */
  if (rawAction === 'threshold_impact_report') {
    const subrole = String(actor.accountingSubrole || '').trim().toLowerCase();
    const isRestrictedAcct = subrole === 'tax' || subrole === 'payment' || actor.staffId === 'NV006' || actor.staffId === 'NV007';
    const isGeneralAcct = !rbac.personaActive
      && !isRestrictedAcct
      && (isLanAnhGeneralAccountant(actor) || rbac.role === 'accountant');
    const canViewImpact = !rbac.personaActive && (
      actor.isSuperAdmin === true
      || canActorActAsFounder(actor)
      || rbac.role === 'founder_admin'
      || isGeneralAcct
    );
    if (!canViewImpact) {
      return jsonResponse(
        {
          ok: false,
          error: 'THRESHOLD_IMPACT_REPORT_FORBIDDEN',
          message: 'Chỉ Founder hoặc Kế toán tổng hợp mới được xem báo cáo ảnh hưởng chuyển ngưỡng hạng.'
        },
        403
      );
    }
    const includeRoleplayTest = body.includeRoleplayTest === true;
    const filterEnv = String(body.dataEnv || 'live').trim().toLowerCase();
    const [config, rawRewards, rawAccounts] = await Promise.all([
      readConfig(),
      fsListCollection(fsBase, 'portal_ctv_rewards', saToken, fetcher, 500),
      fsListCollection(fsBase, 'portal_ctv_accounts', saToken, fetcher, 500)
    ]);
    const accMap = new Map();
    for (const a of rawAccounts) {
      const uid = cleanDocId(a.data?.uid || a.id);
      if (uid) accMap.set(uid, a.data || {});
    }
    const rewardsList = [];
    for (const r of rawRewards) {
      const d = r.data || {};
      const rowEnv = (d.dataEnv === 'pilot' || String(r.id || '').startsWith('pilot__')) ? 'pilot' : 'live';
      if (filterEnv !== 'all' && rowEnv !== (filterEnv === 'pilot' ? 'pilot' : 'live')) continue;
      if (!includeRoleplayTest && isRoleplayTestRecord({ ...d, uid: d.uid || r.id })) continue;
      const uid = cleanDocId(stripPilotPrefix(d.ctvUid || d.uid || r.id));
      const acc = accMap.get(uid) || {};
      rewardsList.push({
        ...d,
        ctvUid: uid,
        ctvShortCode: String(d.ctvShortCode || acc.ctvShortCode || acc.shortCode || ''),
        ctvName: String(d.ctvName || d.fullName || acc.fullName || '')
      });
    }
    const legacySchedule = resolveEffectiveLoyaltyTiersByDate(config, Date.UTC(2026, 11, 31, 16, 0, 0));
    const policy2027Schedule = resolveEffectiveLoyaltyTiersByDate(config, Date.UTC(2027, 0, 1, 0, 0, 0));
    const currentSchedule = resolveEffectiveLoyaltyTiersByDate(config, nowMs);
    const report = buildLoyaltyThresholdImpactReport(rewardsList, {
      oldTiers: legacySchedule.activeTiers,
      newTiers: policy2027Schedule.activeTiers
    });
    return jsonResponse({
      ok: true,
      dataEnv: filterEnv,
      ...report,
      report,
      oldTiers: legacySchedule.activeTiers,
      newTiers: policy2027Schedule.activeTiers,
      tierSchedule: currentSchedule,
      activeTiers: currentSchedule.activeTiers,
      upcomingSchedule: currentSchedule.upcomingSchedule,
      transitionBannerVi: currentSchedule.transitionBannerVi,
      effectiveFrom: currentSchedule.effectiveFrom
    });
  }

  /* ===== 8b. v6.8.13 (#5/#9): drain_matured_loyalty / mature_pending (Founder/Admin ONLY; Sales 403) ===== */
  if (rawAction === 'drain_matured_loyalty' || rawAction === 'mature_pending') {
    if (isPersonaReadOnly) return denyReadOnlyPersona();
    if (!rbac.canMaturePending) {
      return jsonResponse({ ok: false, error: 'FORBIDDEN_MATURE_PENDING', message: 'Chỉ Founder/Admin được chốt điểm đến hạn.' }, 403);
    }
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
      env,
      saToken,
      fetcher,
      items: envItems,
      tiers: resolveEffectiveLoyaltyTiersByDate(config, nowMs).activeTiers,
      actorEmail: actor.email,
      nowMs,
      limit: body.limit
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

    // Lazy-Mature (best-effort, 0 dong, never fails the read; only authorized mature roles)
    let lookupDocs = await fsListCollection(fsBase, LOOKUP_COLLECTION, saToken, fetcher, 300).catch(() => []);
    let lazy = { matured: 0, remaining: 0, errors: [] };
    if (rbac.canMaturePending) {
      try {
        const duePending = lookupDocs.filter((it) => it.data?.kind === LOYALTY_PENDING_KIND
          && it.data?.status === 'PENDING_CHECKOUT'
          && (it.data?.dataEnv === 'pilot' ? 'pilot' : 'live') === dataEnv);
        if (duePending.length) {
          lazy = await matureBoundedPendingItems({
            env,
            saToken,
            fetcher,
            items: duePending,
            tiers: resolveEffectiveLoyaltyTiersByDate(config, nowMs).activeTiers,
            actorEmail: 'system:lazy_mature',
            nowMs,
            limit: 5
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

    const [accList, rewList, ordList, vcList] = await Promise.all([
      fsListCollection(fsBase, 'portal_ctv_accounts', saToken, fetcher, 300),
      fsListCollection(fsBase, 'portal_ctv_rewards', saToken, fetcher, 300),
      fsListCollection(fsBase, OPS_ORDERS_COLLECTION, saToken, fetcher, 300),
      fsListCollection(fsBase, OPS_COLLECTIONS.CTV_VOUCHERS, saToken, fetcher, 300).catch(() => [])
    ]);

    const qFold = foldText(body.q);
    const periodF = /^\d{4}-\d{2}$/.test(String(body.period || '').trim()) ? String(body.period).trim() : '';
    const tierKeyF = String(body.tierKey || '').trim().toUpperCase();
    const salesEmailF = rbac.scope === 'self' ? '' : String(body.salesEmail || '').trim().toLowerCase();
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

    const vcStatusByCode = new Map();
    for (const vRow of (Array.isArray(vcList) ? vcList : [])) {
      const vd = vRow?.data || {};
      const vEnv = vd.dataEnv
        ? (vd.dataEnv === 'pilot' ? 'pilot' : 'live')
        : (String(vRow?.id || '').startsWith('pilot__') ? 'pilot' : 'live');
      if (vEnv !== dataEnv) continue;
      const vCode = String(vd.voucherCode || stripPilotPrefix(vRow?.id || '') || '').trim().toUpperCase();
      if (vCode && vd.status) vcStatusByCode.set(vCode, String(vd.status).trim().toUpperCase());
    }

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
      const ctvVoucherCode = String(
        o.voucherRefundReviewCode
        || o.ctvVoucherCode
        || o.appliedVoucherCode
        || o.voucherCode
        || o.appliedOffer?.voucherCode
        || ''
      ).trim().toUpperCase();
      const liveVcStatus = ctvVoucherCode ? (vcStatusByCode.get(ctvVoucherCode) || '') : '';
      const voucherRefundReviewStatus = (liveVcStatus && liveVcStatus !== 'PENDING_REFUND_REVIEW')
        ? (String(o.voucherRefundReviewStatus || '').trim().toUpperCase() === 'PENDING_REFUND_REVIEW'
          ? (liveVcStatus === 'REVOKED' ? 'REVOKED' : 'REFUNDED')
          : String(o.voucherRefundReviewStatus || '').trim().toUpperCase())
        : String(o.voucherRefundReviewStatus || '').trim().toUpperCase();
      const ctvVoucherStatus = liveVcStatus || String(
        o.ctvVoucherStatus
        || voucherRefundReviewStatus
        || o.voucherStatus
        || o.appliedVoucherStatus
        || o.appliedOffer?.status
        || ''
      ).trim().toUpperCase();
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
        ctvVoucherCode,
        ctvVoucherStatus,
        voucherRefundReviewStatus,
        voucherRefundReviewCode: String(o.voucherRefundReviewCode || ctvVoucherCode || ''),
        pendingRefundReason: String(o.pendingRefundReason || o.cancelReason || o.cancelRequestReason || ''),
        ctvVoucherValueVnd: Math.max(0, Math.round(Number(o.ctvVoucherValueVnd ?? o.appliedVoucherValueVnd ?? o.appliedOffer?.valueVnd ?? 0) || 0)),
        status,
        statusLabel: STATUS_LABELS[status] || STATUS_LABELS.none,
        isLocked: locked,
        canReassign: locked ? rbac.canReassignPostLock : rbac.canReassignPreLock
      });
    }

    const orderMatches = (r) => {
      if (periodF && r.period !== periodF) return false;
      if (channelF && r.sourceChannel !== channelF) return false;
      if (statusF) {
        if (statusF === 'pending_refund_review') {
          if (r.ctvVoucherStatus !== 'PENDING_REFUND_REVIEW' && r.voucherRefundReviewStatus !== 'PENDING_REFUND_REVIEW') return false;
        } else if (r.status !== statusF) {
          return false;
        }
      }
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
      const tier = resolveCtvTier(tierPoints, config, { recognizedMinTierKey: rw.recognizedMinTierKey || rw.tierKey || '', nowMs });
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

    const scopedOrderCodeSet = new Set(scopedOrders.map((r) => r.orderCode));
    const pendingRefundVouchers = (Array.isArray(vcList) ? vcList : [])
      .map((row) => ({ id: row.id, d: row.data || {} }))
      .filter(({ id, d }) => {
        const docEnv = d.dataEnv
          ? (d.dataEnv === 'pilot' ? 'pilot' : 'live')
          : (String(id).startsWith('pilot__') ? 'pilot' : 'live');
        if (docEnv !== dataEnv) return false;
        if (String(d.status || '').trim().toUpperCase() !== 'PENDING_REFUND_REVIEW') return false;
        const vUid = cleanDocId(d.ctvUid || '');
        const vOrd = String(d.pendingRefundOrderCode || d.usedOrderCode || '').trim().toUpperCase();
        if (rbac.scope === 'all') return true;
        return (vUid && visibleCtvUids.has(vUid)) || (vOrd && scopedOrderCodeSet.has(vOrd));
      })
      .map(({ id, d }) => {
        const vUid = cleanDocId(d.ctvUid || '');
        const acc = vUid ? (accByUid.get(vUid) || {}) : {};
        const vCode = String(d.voucherCode || stripPilotPrefix(id) || '').trim().toUpperCase();
        return {
          voucherId: String(id),
          voucherCode: vCode,
          orderCode: String(d.pendingRefundOrderCode || d.usedOrderCode || '').trim().toUpperCase(),
          ctvUid: vUid,
          ctvShortCode: String(d.ctvShortCode || acc.ctvShortCode || acc.shortCode || ''),
          ctvName: String(d.ctvName || acc.fullName || ''),
          valueVnd: Math.max(0, Math.round(Number(d.valueVnd ?? d.discountVnd ?? 0) || 0)),
          redeemedPoints: Math.max(0, Math.round(Number(d.pointsCost ?? d.redeemedPoints ?? 0) || 0)),
          status: 'PENDING_REFUND_REVIEW',
          pendingRefundReason: String(d.pendingRefundReason || ''),
          pendingRefundCancelScope: String(d.pendingRefundCancelScope || ''),
          pendingRefundReviewAt: String(d.pendingRefundReviewAt || d.updatedAt || '')
        };
      })
      .sort((a, b) => String(b.pendingRefundReviewAt).localeCompare(String(a.pendingRefundReviewAt)));

    const totals = {
      ctvCount: finalCtvRows.length,
      usablePoints: finalCtvRows.reduce((s, r) => s + r.usablePoints, 0),
      pendingPoints: finalCtvRows.reduce((s, r) => s + r.pendingPoints, 0),
      tierPoints: finalCtvRows.reduce((s, r) => s + r.tierPoints, 0),
      orderCount: filteredOrders.length,
      unassignedOrders: scopedOrders.filter((r) => r.status === 'unassigned').length,
      needsAdjustmentOrders: scopedOrders.filter((r) => r.status === 'needs_adjustment').length,
      pendingProposals: proposals.filter((p) => p.status === 'PROPOSED').length,
      pendingRefundVouchersCount: pendingRefundVouchers.length
    };

    const boardConfig = attachTierScheduleToAdminConfig(config, nowMs);
    return jsonResponse({
      ok: true,
      dataEnv,
      actorRole: rbac.role,
      actorRoleLabel: rbac.label,
      scope: rbac.scope,
      permissions: {
        canView: rbac.canView,
        canViewAdminBoards: rbac.canViewAdminBoards,
        canReadPublishedPromos: rbac.canReadPublishedPromos,
        canManagePromos: rbac.canManagePromos,
        canPropose: rbac.canPropose,
        canApprove: rbac.canApprove,
        canReviewVoucherRefund: canActorReviewVoucherRefund(actor, rbac, dataEnv),
        canMaturePending: rbac.canMaturePending,
        canReassignPreLock: rbac.canReassignPreLock,
        canReassignPostLock: rbac.canReassignPostLock,
        canSaveConfig: rbac.canSaveConfig,
        readOnlyPersona: rbac.readOnly
      },
      config: boardConfig,
      tierSchedule: boardConfig.tierSchedule,
      activeTiers: boardConfig.activeTiers,
      upcomingSchedule: boardConfig.upcomingSchedule,
      transitionBannerVi: boardConfig.transitionBannerVi,
      effectiveFrom: boardConfig.effectiveFrom,
      filters: {
        q: String(body.q || ''), period: periodF, tierKey: tierKeyF, salesEmail: salesEmailF,
        sourceChannel: channelF, status: statusF, unassignedOnly, needsAdjustmentOnly
      },
      totals,
      ctvs: finalCtvRows.slice(0, BOARD_MAX_ROWS),
      orders: filteredOrders.slice(0, BOARD_MAX_ROWS),
      pendingRefundVouchers,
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
    let targetOrderDoc = null;
    if (orderCode) {
      const ordSnapForRate = await fsGetDoc(fsBase, `${OPS_ORDERS_COLLECTION}/${encodeURIComponent(orderCode)}`, saToken, fetcher).catch(() => null);
      if (ordSnapForRate?.data) targetOrderDoc = ordSnapForRate.data;
    }
    const proposalRateInfo = resolveCtvPointRateForOrder({
      order: normalizeOrderForRate(targetOrderDoc || {}, body.bookingDate || body.bookedDate || ''),
      config,
      sourceChannel: resolveChannelForRate(targetOrderDoc || {}, body.sourceChannel || ''),
      nowMs
    });
    const proposalPointsRate = Number(body.pointsPerRoomNight) > 0
      ? Math.round(Number(body.pointsPerRoomNight))
      : (targetOrderDoc || body.sourceChannel ? proposalRateInfo.ratePerNight : config.pointsPerRoomNight);
    let deltaNights = 0;
    let deltaPoints = 0;
    if (type === 'POINTS') {
      if (!ctvUid || !hasVerifiedCtvUid(ctvUid)) return jsonResponse({ ok: false, error: 'MISSING_CTV_UID' }, 400);
      if (body.deltaNights !== undefined && body.deltaNights !== null && body.deltaNights !== '') {
        deltaNights = Math.trunc(Number(body.deltaNights));
      } else {
        const dp = Number(body.deltaPoints);
        if (!Number.isFinite(dp) || dp % proposalPointsRate !== 0) {
          return jsonResponse({ ok: false, error: 'INVALID_DELTA', message: 'Số điểm điều chỉnh phải là bội số của điểm/đêm phòng.' }, 400);
        }
        deltaNights = Math.trunc(dp / proposalPointsRate);
      }
      if (!Number.isFinite(deltaNights) || deltaNights === 0 || Math.abs(deltaNights) > 10000) {
        return jsonResponse({ ok: false, error: 'INVALID_DELTA', message: 'Số đêm/điểm điều chỉnh phải khác 0 và không vượt 10.000.' }, 400);
      }
      deltaPoints = deltaNights * proposalPointsRate;
    } else if (!orderCode || !newCtvUid || !hasVerifiedCtvUid(newCtvUid)) {
      return jsonResponse({ ok: false, error: 'MISSING_ORDER_OR_NEW_CTV', message: 'Cần mã đơn và ID CTV mới để đề xuất gắn lại.' }, 400);
    }

    // Branch-scope enforcement for Managers (Founder/Admin = all)
    if (rbac.scope !== 'all') {
      let inScope = false;
      if (orderCode) {
        inScope = Boolean(targetOrderDoc && isOrderInRbacScope(targetOrderDoc, rbac));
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
      pointsPerRoomNight: proposalPointsRate,
      loyaltyPolicyVersion: proposalRateInfo.policyVersion,
      loyaltyPointsPerRoomNightSnapshot: proposalPointsRate,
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
            tiers: resolveEffectiveLoyaltyTiersByDate(config, nowMs).activeTiers,
            pointsPerRoomNight: config.pointsPerRoomNight,
            config,
            nowMs,
            nowIso
          });
        } else {
          const orderCode = p.orderCode || `MANUAL_${proposalId}`;
          let adjOrderDoc = null;
          if (p.orderCode && !String(p.orderCode).startsWith('MANUAL_')) {
            const ordNameAdj = opsFsDocName(env, OPS_ORDERS_COLLECTION, p.orderCode);
            adjOrderDoc = (await tx.batchGet([ordNameAdj])).get(ordNameAdj)?.data || null;
          }
          const adjRateInfo = resolveCtvPointRateForOrder({
            order: normalizeOrderForRate(adjOrderDoc || {}),
            config,
            sourceChannel: resolveChannelForRate(adjOrderDoc || {}),
            nowMs
          });
          const effectiveAdjRate = Number(p.loyaltyPointsPerRoomNightSnapshot || p.pointsPerRoomNight) > 0
            ? Math.round(Number(p.loyaltyPointsPerRoomNightSnapshot || p.pointsPerRoomNight))
            : (adjOrderDoc ? adjRateInfo.ratePerNight : config.pointsPerRoomNight);
          const adj = await adjustCtvLoyaltyDeltaInTx(tx, env, {
            ctvUid: p.ctvUid,
            orderCode,
            adjSeq: Number(p.adjSeq) || Number(String(nowMs).slice(-9)),
            deltaNights: Number(p.deltaNights) || 0,
            pointsPerRoomNight: effectiveAdjRate,
            tiers: resolveEffectiveLoyaltyTiersByDate(config, nowMs).activeTiers,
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
          tiers: resolveEffectiveLoyaltyTiersByDate(config, nowMs).activeTiers,
          pointsPerRoomNight: config.pointsPerRoomNight,
          config,
          nowMs,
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
    if (isPersonaReadOnly) return denyReadOnlyPersona();
    if (rbac.role !== 'founder_admin' || !rbac.canApprove) {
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
    if (rbac.personaActive || rbac.role !== 'founder_admin' || rbac.readOnly) {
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

  /* ============================================================================
   * Batch 3 (v6.8.30 — The 19 #2): Isolated Sales Points Ledger (4-Key Engine)
   * Keyed strictly by staffId (NV...), 100% isolated from CTV points & Commission
   * ============================================================================ */

  /* ===== 11. credit_sales_points ===== */
  if (rawAction === 'credit_sales_points') {
    if (isPersonaReadOnly) return denyReadOnlyPersona();
    const canCreditSales = rbac.role === 'founder_admin'
      || (rbac.role === 'accountant' && !rbac.personaActive);
    if (!canCreditSales) {
      return jsonResponse({ ok: false, error: 'FORBIDDEN' }, 403);
    }

    const staffId = normalizeCanonicalStaffId(body.staffId);
    if (!staffId) {
      return jsonResponse(
        { ok: false, error: 'INVALID_STAFF_ID', message: 'Mã nhân sự Sales phải theo chuẩn NV... (ví dụ NV001).' },
        400
      );
    }

    const rawEvent = String(body.eventType || '').trim().toUpperCase();
    if (!['REFERRAL', 'FIRST_WEB_ORDER', 'NEXT_ORDER', 'QR_PAID', 'ORDER'].includes(rawEvent)) {
      return jsonResponse({ ok: false, error: 'INVALID_SALES_POINT_EVENT' }, 400);
    }

    const ctvId = cleanDocId(String(body.ctvId || body.ctvUid || body.order?.ctvId || body.order?.ctvUid || '').trim().toUpperCase());
    const rootOrderCode = normalizeRootOrderCode(
      body.orderCode || body.order?.orderCode,
      body.rootOrderCode || body.order?.rootOrderCode
    );
    const periodKey = resolvePeriodKeyVn(body.periodKey, nowMs);
    const salesEmail = String(body.salesEmail || '').trim().toLowerCase();
    const salesName = String(body.salesName || '').trim();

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
          const summaryPath = `${OPS_COLLECTIONS.SALES_POINTS_SUMMARY}/${staffId}`;
          const payoutPath = `${OPS_COLLECTIONS.SALES_POINTS_PAYOUTS}/${staffId}__${periodKey}`;
          const milestonePath = `${OPS_COLLECTIONS.SALES_POINTS_PAYOUTS}/${MILESTONE_100_CTV_DOC_ID}`;
          const firstWebKey = ctvId ? buildSalesPointDedupKey('FIRST_WEB_ORDER', ctvId) : '';
          const firstWebPath = firstWebKey ? `${OPS_COLLECTIONS.SALES_POINTS_LEDGER}/${firstWebKey}` : '';
          const orderPath = rootOrderCode ? `${OPS_COLLECTIONS.ORDERS}/${rootOrderCode}` : '';

          const initialPaths = [summaryPath, payoutPath, milestonePath];
          if (firstWebPath) initialPaths.push(firstWebPath);
          if (orderPath) initialPaths.push(orderPath);

          const snap1 = await batchGet(initialPaths);
          const summarySnap = snap1.get(summaryPath);
          const payoutSnap = snap1.get(payoutPath);
          const milestoneSnap = snap1.get(milestonePath);
          const firstWebSnap = firstWebPath ? snap1.get(firstWebPath) : null;
          const orderSnap = orderPath ? snap1.get(orderPath) : null;

          if (payoutSnap?.exists && payoutSnap.data?.locked === true) {
            return {
              abort: true,
              response: jsonResponse(
                { ok: false, error: 'PERIOD_LOCKED', periodKey, message: `Kỳ ${periodKey} đã khóa sổ chi trả.` },
                409
              )
            };
          }

          const orderData = {
            ...(orderSnap?.data || {}),
            ...(body.order && typeof body.order === 'object' ? body.order : {}),
            ...(body.totalReceivable !== undefined ? { totalReceivable: body.totalReceivable } : {}),
            ...(body.grossTotal !== undefined ? { grossTotal: body.grossTotal } : {}),
            ...(body.voucherDiscountVnd !== undefined ? { voucherDiscountVnd: body.voucherDiscountVnd } : {}),
            ...(body.actualReceived !== undefined ? { actualReceived: body.actualReceived } : {}),
            ...(body.netCustomerReceived !== undefined ? { netCustomerReceived: body.netCustomerReceived } : {}),
            ...(body.sourceChannel !== undefined ? { sourceChannel: body.sourceChannel } : {}),
            ...(body.paidViaQr !== undefined ? { paidViaQr: body.paidViaQr } : {}),
            ...(body.status !== undefined ? { status: body.status } : {})
          };

          const channelNorm = String(orderData.sourceChannel || '').trim().toLowerCase();
          const isWebChannel = channelNorm === 'web';

          let eventType = rawEvent;
          if (eventType === 'ORDER') {
            eventType = isWebChannel && ctvId && !firstWebSnap?.exists ? 'FIRST_WEB_ORDER' : 'NEXT_ORDER';
          }

          const entityId = (eventType === 'REFERRAL' || eventType === 'FIRST_WEB_ORDER') ? ctvId : rootOrderCode;
          const dedupKey = buildSalesPointDedupKey(eventType, entityId);
          if (!dedupKey) {
            return {
              abort: true,
              response: jsonResponse(
                { ok: false, error: 'MISSING_DEDUP_ENTITY', eventType, message: 'Thiếu mã CTV hoặc mã đơn gốc để định danh chống cộng trùng.' },
                400
              )
            };
          }

          const ledgerPath = `${OPS_COLLECTIONS.SALES_POINTS_LEDGER}/${dedupKey}`;
          const snap2 = await batchGet([ledgerPath]);
          const existingEntrySnap = snap2.get(ledgerPath);
          if (existingEntrySnap?.exists && existingEntrySnap.data) {
            return {
              abort: true,
              response: jsonResponse({
                ok: true,
                idempotent: true,
                duplicateBlocked: true,
                dedupKey,
                entry: existingEntrySnap.data
              })
            };
          }

          let pointsAwarded = 0;
          if (eventType === 'REFERRAL') {
            const selfRef = Boolean(
              body.isSelfReferral
              || (body.salesPhone && body.ctvPhone && String(body.salesPhone).trim() === String(body.ctvPhone).trim())
              || (salesEmail && body.ctvEmail && salesEmail === String(body.ctvEmail).trim().toLowerCase())
            );
            const af = evaluateLoyaltyAntiFraudQ1ToQ7({
              duplicatePhone: Boolean(body.duplicatePhone),
              otpVerified: body.otpVerified !== false,
              ctvApproved: body.ctvApproved !== false,
              isSelfReferral: selfRef,
              paidInFull: true,
              isCancelledOrRefunded: false
            });
            if (!af.ok) {
              return {
                abort: true,
                response: jsonResponse({ ok: false, error: af.violations[0], violations: af.violations }, 400)
              };
            }
            pointsAwarded = SALES_POINTS_RULES.REFERRAL_CTV_VERIFIED;
          } else {
            if ((eventType === 'FIRST_WEB_ORDER' || eventType === 'NEXT_ORDER') && !ctvId) {
              return {
                abort: true,
                response: jsonResponse(
                  { ok: false, error: 'CTV_ID_REQUIRED', message: 'Đơn hàng phải gắn ID CTV hợp lệ để tính điểm thưởng Sales.' },
                  400
                )
              };
            }
            if (eventType === 'FIRST_WEB_ORDER' && !isWebChannel) {
              return {
                abort: true,
                response: jsonResponse(
                  { ok: false, error: 'WEB_CHANNEL_REQUIRED', message: 'Thưởng +20 điểm chỉ áp dụng cho đơn đầu tiên đặt qua Web của CTV.' },
                  400
                )
              };
            }
            if (eventType === 'QR_PAID' && (body.paidViaQr === false || orderData.paidViaQr === false)) {
              return {
                abort: true,
                response: jsonResponse(
                  { ok: false, error: 'QR_PAYMENT_REQUIRED', message: 'Thưởng +1 điểm QR chỉ áp dụng khi thanh toán qua QR tự động.' },
                  400
                )
              };
            }

            const sameRootAsFirstWeb = eventType === 'NEXT_ORDER'
              && firstWebSnap?.exists
              && rootOrderCode
              && String(firstWebSnap.data?.rootOrderCode || '').toUpperCase() === rootOrderCode;
            const paidEnough = isOrderPaidEnoughAfterVoucher(orderData);
            const isCancelled = Boolean(
              body.isCancelledOrRefunded
              || ['Đã hủy', 'cancelled', 'refunded'].includes(String(orderData.status || ''))
            );

            const af = evaluateLoyaltyAntiFraudQ1ToQ7({
              duplicatePhone: Boolean(body.duplicatePhone),
              otpVerified: body.otpVerified !== false,
              ctvApproved: body.ctvApproved !== false,
              isSelfReferral: Boolean(body.isSelfReferral),
              duplicateRootOrder: Boolean(body.duplicateRootOrder || sameRootAsFirstWeb),
              paidInFull: paidEnough,
              isCancelledOrRefunded: isCancelled
            });
            if (!af.ok) {
              const status = af.violations.includes('Q4_DUPLICATE_ROOT_ORDER') ? 409 : 400;
              return {
                abort: true,
                response: jsonResponse({ ok: false, error: af.violations[0], violations: af.violations }, status)
              };
            }

            if (eventType === 'FIRST_WEB_ORDER') {
              pointsAwarded = SALES_POINTS_RULES.FIRST_WEB_ORDER;
            } else if (eventType === 'NEXT_ORDER') {
              pointsAwarded = isWebChannel
                ? SALES_POINTS_RULES.NEXT_WEB_ORDER
                : SALES_POINTS_RULES.OUTSIDE_WEB_ORDER;
            } else {
              pointsAwarded = SALES_POINTS_RULES.QR_AUTO_PAID;
            }
          }

          const prevSum = summarySnap?.exists && summarySnap.data
            ? summarySnap.data
            : buildEmptySalesPointsSummary(staffId, salesEmail, salesName, nowIso);

          const curAvailable = Math.max(0, Number(prevSum.availablePoints) || 0);
          const curDebt = Math.max(0, Number(prevSum.pendingReversalDebt) || 0);
          const debtOffset = Math.min(pointsAwarded, curDebt);
          const netAdded = pointsAwarded - debtOffset;
          const nextDebt = curDebt - debtOffset;
          const nextAvailable = curAvailable + netAdded;
          const nextVerifiedCtvCount = Math.max(0, Number(prevSum.verifiedCtvCount) || 0) + (eventType === 'REFERRAL' ? 1 : 0);

          const entryDoc = {
            entryId: dedupKey,
            dedupKey,
            type: 'CREDIT',
            eventType,
            staffId,
            salesEmail: salesEmail || String(prevSum.salesEmail || ''),
            salesName: salesName || String(prevSum.salesName || ''),
            ctvId,
            rootOrderCode,
            sourceChannel: eventType === 'REFERRAL' ? 'referral' : (isWebChannel ? 'web' : 'outside_web'),
            periodKey,
            pointsDelta: pointsAwarded,
            debtOffset,
            netAvailableDelta: netAdded,
            amountVndEquivalent: pointsAwarded * SALES_POINTS_RULES.POINT_VALUE_VND,
            paidAfterVoucherQualified: eventType !== 'REFERRAL',
            expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
            deductedFromCommission: false,
            actorEmail: actor.email,
            note: sanitizeReason(body.note),
            createdAt: nowIso
          };

          const nextSum = {
            ...prevSum,
            staffId,
            salesEmail: salesEmail || String(prevSum.salesEmail || ''),
            salesName: salesName || String(prevSum.salesName || ''),
            availablePoints: nextAvailable,
            pendingReversalDebt: nextDebt,
            lifetimeEarnedPoints: Math.max(0, Number(prevSum.lifetimeEarnedPoints) || 0) + pointsAwarded,
            verifiedCtvCount: nextVerifiedCtvCount,
            referralPoints: Math.max(0, Number(prevSum.referralPoints) || 0) + (eventType === 'REFERRAL' ? pointsAwarded : 0),
            firstWebOrderPoints: Math.max(0, Number(prevSum.firstWebOrderPoints) || 0) + (eventType === 'FIRST_WEB_ORDER' ? pointsAwarded : 0),
            nextWebOrderPoints: Math.max(0, Number(prevSum.nextWebOrderPoints) || 0) + (eventType === 'NEXT_ORDER' && isWebChannel ? pointsAwarded : 0),
            outsideWebOrderPoints: Math.max(0, Number(prevSum.outsideWebOrderPoints) || 0) + (eventType === 'NEXT_ORDER' && !isWebChannel ? pointsAwarded : 0),
            qrPaidPoints: Math.max(0, Number(prevSum.qrPaidPoints) || 0) + (eventType === 'QR_PAID' ? pointsAwarded : 0),
            expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
            deductedFromCommission: false,
            updatedAt: nowIso
          };

          const writes = [
            makeUpdateWrite(dbName, ledgerPath, entryDoc, { currentDocument: { exists: false } }),
            makeUpdateWrite(
              dbName,
              summaryPath,
              nextSum,
              {
                currentDocument: summarySnap?.exists
                  ? (summarySnap.updateTime ? { updateTime: summarySnap.updateTime } : { exists: true })
                  : { exists: false }
              }
            )
          ];

          // 100-CTV Milestone (1,000,000 VND): first Sales to reach 100 verified CTVs by server timestamp;
          // requires Manager/Founder approval via approve_100ctv_milestone before disbursement!
          let milestoneTriggered = null;
          if (
            eventType === 'REFERRAL'
            && nextVerifiedCtvCount >= SALES_POINTS_RULES.MILESTONE_100_CTV_COUNT
            && !milestoneSnap?.exists
          ) {
            const msDoc = {
              milestoneId: MILESTONE_100_CTV_DOC_ID,
              staffId,
              salesEmail: nextSum.salesEmail,
              salesName: nextSum.salesName,
              verifiedCtvCount: nextVerifiedCtvCount,
              bonusVnd: SALES_POINTS_RULES.MILESTONE_100_CTV_BONUS_VND,
              reachedAt: nowIso,
              reachedAtMs: nowMs,
              status: 'PENDING_MANAGER_APPROVAL',
              readyForAccountantDisbursement: false,
              expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
              deductedFromCommission: false,
              createdAt: nowIso,
              updatedAt: nowIso
            };
            writes.push(makeUpdateWrite(dbName, milestonePath, msDoc, { currentDocument: { exists: false } }));
            milestoneTriggered = msDoc;
          }

          return {
            writes,
            result: {
              ok: true,
              idempotent: false,
              dedupKey,
              eventType,
              staffId,
              pointsAwarded,
              debtOffset,
              netAdded,
              periodKey,
              expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
              deductedFromCommission: false,
              entry: entryDoc,
              summary: nextSum,
              payoutPreview: computeSalesPayoutClosure(nextAvailable),
              milestoneTriggered
            }
          };
        }
      );
      if (txOut.abort && txOut.response) return txOut.response;
      return jsonResponse(txOut.result, 200);
    } catch (err) {
      return jsonResponse({ ok: false, error: err?.message || 'SALES_POINT_CREDIT_FAILED' }, err?.status || 502);
    }
  }

  /* ===== 12. reverse_sales_points (Next-Period Reversal — NEVER mutates closed/locked period) ===== */
  if (rawAction === 'reverse_sales_points') {
    if (isPersonaReadOnly) return denyReadOnlyPersona();
    const canReverseSales = rbac.role === 'founder_admin'
      || rbac.role === 'manager'
      || (rbac.role === 'accountant' && !rbac.personaActive);
    if (!canReverseSales) {
      return jsonResponse({ ok: false, error: 'FORBIDDEN_SALES_REVERSAL' }, 403);
    }

    const explicitOrig = cleanDocId(body.originalEntryId || body.dedupKey);
    const derivedOrig = buildSalesPointDedupKey(
      body.eventType,
      body.entityId || body.ctvId || body.rootOrderCode || body.orderCode
    );
    const originalEntryId = explicitOrig || derivedOrig;
    if (!originalEntryId) {
      return jsonResponse({ ok: false, error: 'MISSING_ORIGINAL_ENTRY_ID' }, 400);
    }
    const reason = sanitizeReason(body.reason || 'Hoàn/hủy đơn phát sinh bút toán đảo kỳ sau');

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
          const origPath = `${OPS_COLLECTIONS.SALES_POINTS_LEDGER}/${originalEntryId}`;
          const revId = cleanDocId(`REV__${originalEntryId}`);
          const revPath = `${OPS_COLLECTIONS.SALES_POINTS_LEDGER}/${revId}`;

          const snap1 = await batchGet([origPath, revPath]);
          const origSnap = snap1.get(origPath);
          const revSnap = snap1.get(revPath);

          if (!origSnap?.exists || !origSnap.data) {
            return { abort: true, response: jsonResponse({ ok: false, error: 'SALES_LEDGER_ENTRY_NOT_FOUND' }, 404) };
          }
          if (revSnap?.exists) {
            return {
              abort: true,
              response: jsonResponse(
                { ok: false, error: 'ALREADY_REVERSED', reversalEntryId: revId, reversal: revSnap.data },
                409
              )
            };
          }

          const origDoc = origSnap.data;
          const staffId = normalizeCanonicalStaffId(origDoc.staffId || body.staffId);
          if (!staffId) {
            return { abort: true, response: jsonResponse({ ok: false, error: 'INVALID_STAFF_ID' }, 400) };
          }

          const origPeriod = resolvePeriodKeyVn(origDoc.periodKey, nowMs);
          let nextPeriod = resolvePeriodKeyVn(body.reversalPeriodKey || getNextPeriodKey(origPeriod, nowMs), nowMs);
          if (nextPeriod <= origPeriod) {
            nextPeriod = getNextPeriodKey(origPeriod, nowMs);
          }

          const summaryPath = `${OPS_COLLECTIONS.SALES_POINTS_SUMMARY}/${staffId}`;
          const nextPayoutPath = `${OPS_COLLECTIONS.SALES_POINTS_PAYOUTS}/${staffId}__${nextPeriod}`;
          const snap2 = await batchGet([summaryPath, nextPayoutPath]);
          const summarySnap = snap2.get(summaryPath);
          const nextPayoutSnap = snap2.get(nextPayoutPath);

          if (nextPayoutSnap?.exists && nextPayoutSnap.data?.locked === true) {
            nextPeriod = getNextPeriodKey(nextPeriod, nowMs);
          }

          const absPoints = Math.abs(Math.floor(Number(origDoc.pointsDelta) || 0));
          const prevSum = summarySnap?.exists && summarySnap.data
            ? summarySnap.data
            : buildEmptySalesPointsSummary(staffId, origDoc.salesEmail, origDoc.salesName, nowIso);
          const curAvailable = Math.max(0, Number(prevSum.availablePoints) || 0);
          const curDebt = Math.max(0, Number(prevSum.pendingReversalDebt) || 0);
          const shortfall = Math.max(0, absPoints - curAvailable);
          const nextAvailable = Math.max(0, curAvailable - absPoints);
          const nextDebt = curDebt + shortfall;

          const revDoc = {
            entryId: revId,
            type: 'REVERSAL',
            refEntryId: originalEntryId,
            eventType: String(origDoc.eventType || ''),
            staffId,
            salesEmail: String(origDoc.salesEmail || prevSum.salesEmail || ''),
            salesName: String(origDoc.salesName || prevSum.salesName || ''),
            ctvId: String(origDoc.ctvId || ''),
            rootOrderCode: String(origDoc.rootOrderCode || ''),
            originalPeriodKey: origPeriod,
            periodKey: nextPeriod,
            pointsDelta: -absPoints,
            shortfallDebtAdded: shortfall,
            amountVndDelta: -(absPoints * SALES_POINTS_RULES.POINT_VALUE_VND),
            reason,
            expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
            deductedFromCommission: false,
            actorEmail: actor.email,
            createdAt: nowIso
          };

          const nextSum = {
            ...prevSum,
            availablePoints: nextAvailable,
            pendingReversalDebt: nextDebt,
            lifetimeReversedPoints: Math.max(0, Number(prevSum.lifetimeReversedPoints) || 0) + absPoints,
            verifiedCtvCount: origDoc.eventType === 'REFERRAL'
              ? Math.max(0, (Number(prevSum.verifiedCtvCount) || 0) - 1)
              : Math.max(0, Number(prevSum.verifiedCtvCount) || 0),
            expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
            deductedFromCommission: false,
            updatedAt: nowIso
          };

          // Original ledger doc and any closed period payout doc are NEVER touched!
          const writes = [
            makeUpdateWrite(dbName, revPath, revDoc, { currentDocument: { exists: false } }),
            makeUpdateWrite(
              dbName,
              summaryPath,
              nextSum,
              {
                currentDocument: summarySnap?.exists
                  ? (summarySnap.updateTime ? { updateTime: summarySnap.updateTime } : { exists: true })
                  : { exists: false }
              }
            )
          ];

          return {
            writes,
            result: {
              ok: true,
              reversalEntryId: revId,
              originalEntryId,
              staffId,
              originalPeriodKey: origPeriod,
              periodKey: nextPeriod,
              pointsReversed: absPoints,
              shortfallDebtAdded: shortfall,
              expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
              deductedFromCommission: false,
              reversal: revDoc,
              summary: nextSum
            }
          };
        }
      );
      if (txOut.abort && txOut.response) return txOut.response;
      return jsonResponse(txOut.result, 200);
    } catch (err) {
      return jsonResponse({ ok: false, error: err?.message || 'SALES_REVERSAL_FAILED' }, err?.status || 502);
    }
  }

  /* ===== 13. sales_points_dashboard ===== */
  if (rawAction === 'sales_points_dashboard') {
    if (!rbac.canView) {
      return jsonResponse({ ok: false, error: 'FORBIDDEN' }, 403);
    }
    const ownStaffId = normalizeCanonicalStaffId(actor.adminDoc?.staffId || actor.adminDoc?.internalId || '');
    const requestedStaffId = normalizeCanonicalStaffId(body.staffId);
    let targetStaffId = requestedStaffId || ownStaffId;

    if (rbac.role === 'sales') {
      if (ownStaffId && requestedStaffId && requestedStaffId !== ownStaffId) {
        return jsonResponse({ ok: false, error: 'OUT_OF_SCOPE' }, 403);
      }
      targetStaffId = ownStaffId || requestedStaffId;
    }

    const [allSummaries, allLedger, allPayouts, msSnap] = await Promise.all([
      fsListCollection(fsBase, OPS_COLLECTIONS.SALES_POINTS_SUMMARY, saToken, fetcher, 200),
      fsListCollection(fsBase, OPS_COLLECTIONS.SALES_POINTS_LEDGER, saToken, fetcher, 400),
      fsListCollection(fsBase, OPS_COLLECTIONS.SALES_POINTS_PAYOUTS, saToken, fetcher, 200),
      fsGetDoc(fsBase, `${OPS_COLLECTIONS.SALES_POINTS_PAYOUTS}/${MILESTONE_100_CTV_DOC_ID}`, saToken, fetcher).catch(() => null)
    ]);

    if (!targetStaffId && actor.email) {
      const hit = allSummaries.find((s) => String(s.data?.salesEmail || '').toLowerCase() === actor.email);
      if (hit) targetStaffId = normalizeCanonicalStaffId(hit.data?.staffId || hit.id);
    }
    if (!targetStaffId) {
      return jsonResponse({ ok: false, error: 'INVALID_STAFF_ID' }, 400);
    }

    const sumRow = allSummaries.find((s) => s.id === targetStaffId);
    const summary = sumRow?.data || buildEmptySalesPointsSummary(targetStaffId, actor.email, '', nowIso);
    const entries = allLedger
      .filter((r) => String(r.data?.staffId || '').toUpperCase() === targetStaffId)
      .map((r) => ({ id: r.id, ...r.data }))
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    const payouts = allPayouts
      .filter((p) => p.id !== MILESTONE_100_CTV_DOC_ID && String(p.data?.staffId || '').toUpperCase() === targetStaffId)
      .map((p) => ({ id: p.id, ...p.data }))
      .sort((a, b) => String(b.periodKey || '').localeCompare(String(a.periodKey || '')));

    const verifiedCtvCount = Math.max(0, Number(summary.verifiedCtvCount) || 0);
    const milestoneDoc = msSnap?.data || null;
    const periodKey = resolvePeriodKeyVn(body.periodKey, nowMs);
    const salesQrTingeeSummary = buildSalesQrTingeeSummaryForStaff(summary, entries, periodKey, targetStaffId);

    return jsonResponse({
      ok: true,
      staffId: targetStaffId,
      periodKey,
      summary,
      payoutPreview: computeSalesPayoutClosure(summary.availablePoints),
      salesQrTingeeSummary,
      milestone100Ctv: {
        targetCount: SALES_POINTS_RULES.MILESTONE_100_CTV_COUNT,
        currentCount: verifiedCtvCount,
        remainingCount: Math.max(0, SALES_POINTS_RULES.MILESTONE_100_CTV_COUNT - verifiedCtvCount),
        bonusVnd: SALES_POINTS_RULES.MILESTONE_100_CTV_BONUS_VND,
        winner: milestoneDoc,
        isWinner: Boolean(milestoneDoc && milestoneDoc.staffId === targetStaffId),
        expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
        deductedFromCommission: false
      },
      recentEntries: entries.slice(0, 100),
      payouts,
      rules: SALES_POINTS_RULES,
      expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
      deductedFromCommission: false
    });
  }

  /* ===== 14. accountant_sales_points_board ===== */
  if (rawAction === 'accountant_sales_points_board') {
    const canViewBoard = rbac.role === 'founder_admin'
      || rbac.role === 'manager'
      || rbac.role === 'accountant';
    if (!canViewBoard) {
      return jsonResponse({ ok: false, error: 'FORBIDDEN' }, 403);
    }

    const periodKey = resolvePeriodKeyVn(body.periodKey, nowMs);
    const [allSummaries, allLedger, allPayouts, msSnap] = await Promise.all([
      fsListCollection(fsBase, OPS_COLLECTIONS.SALES_POINTS_SUMMARY, saToken, fetcher, 300),
      fsListCollection(fsBase, OPS_COLLECTIONS.SALES_POINTS_LEDGER, saToken, fetcher, 400),
      fsListCollection(fsBase, OPS_COLLECTIONS.SALES_POINTS_PAYOUTS, saToken, fetcher, 300),
      fsGetDoc(fsBase, `${OPS_COLLECTIONS.SALES_POINTS_PAYOUTS}/${MILESTONE_100_CTV_DOC_ID}`, saToken, fetcher).catch(() => null)
    ]);

    const ledgerByStaff = new Map();
    for (const entry of allLedger) {
      const sid = normalizeCanonicalStaffId(entry.data?.staffId || '') || String(entry.data?.staffId || '').trim().toUpperCase();
      if (!sid) continue;
      if (!ledgerByStaff.has(sid)) ledgerByStaff.set(sid, []);
      ledgerByStaff.get(sid).push({ id: entry.id, ...entry.data });
    }

    const payoutByKey = new Map();
    const payoutHistory = [];
    for (const p of allPayouts) {
      if (p.id === MILESTONE_100_CTV_DOC_ID) continue;
      payoutByKey.set(p.id, p.data);
      payoutHistory.push({ id: p.id, ...p.data });
    }

    const rows = allSummaries
      .map((s) => {
        const d = s.data || {};
        const staffId = normalizeCanonicalStaffId(d.staffId || s.id) || s.id;
        const preview = computeSalesPayoutClosure(d.availablePoints);
        const salesQrTingeeSummary = buildSalesQrTingeeSummaryForStaff(d, ledgerByStaff.get(staffId) || [], periodKey, staffId);
        const periodDoc = payoutByKey.get(`${staffId}__${periodKey}`) || null;
        const isLocked = Boolean(periodDoc?.locked === true);
        const pendingRev = Math.max(0, Number(d.pendingReversalDebt) || 0);
        return {
          staffId,
          salesEmail: String(d.salesEmail || ''),
          salesName: String(d.salesName || ''),
          staffName: String(d.salesName || d.staffName || ''),
          availablePoints: Math.max(0, Number(d.availablePoints) || 0),
          pendingReversalDebt: pendingRev,
          nextPeriodReversalPoints: pendingRev,
          verifiedCtvCount: Math.max(0, Number(d.verifiedCtvCount) || 0),
          lifetimeEarnedPoints: Math.max(0, Number(d.lifetimeEarnedPoints) || 0),
          lifetimeReversedPoints: Math.max(0, Number(d.lifetimeReversedPoints) || 0),
          lifetimePayoutVnd: Math.max(0, Number(d.lifetimePayoutVnd) || 0),
          payoutPreview: preview,
          salesQrTingeeSummary,
          periodLocked: isLocked,
          periodClosed: isLocked,
          payoutStatus: isLocked ? 'CLOSED' : 'OPEN',
          periodPayout: periodDoc,
          expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
          deductedFromCommission: false
        };
      })
      .sort((a, b) => (b.availablePoints - a.availablePoints) || a.staffId.localeCompare(b.staffId));

    const totals = {
      staffCount: rows.length,
      totalAvailablePoints: rows.reduce((acc, r) => acc + r.availablePoints, 0),
      totalEligiblePayoutVnd: rows.reduce((acc, r) => acc + r.payoutPreview.payoutVnd, 0),
      totalCarriedForwardPoints: rows.reduce((acc, r) => acc + r.payoutPreview.carriedForwardPoints, 0),
      totalHistoricalPayoutVnd: payoutHistory.reduce((acc, p) => acc + Math.max(0, Number(p.payoutVnd) || 0), 0),
      totalQrPointsAvailable: rows.reduce((acc, r) => acc + (r.salesQrTingeeSummary?.qrPointsTotalAvailable || 0), 0),
      totalQrPayoutVnd: rows.reduce((acc, r) => acc + (r.salesQrTingeeSummary?.qrPayoutVnd || 0), 0),
      totalQrCarryOutPoints: rows.reduce((acc, r) => acc + (r.salesQrTingeeSummary?.qrPointsCarryOut || 0), 0),
      expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
      deductedFromCommission: false
    };

    const msData = msSnap?.data || null;
    return jsonResponse({
      ok: true,
      periodKey,
      rows,
      salesRows: rows,
      milestone100Ctv: msData,
      milestoneCandidates: msData ? [msData] : [],
      payouts: payoutHistory.sort((a, b) => String(b.closedAt || '').localeCompare(String(a.closedAt || ''))),
      totals,
      rules: SALES_POINTS_RULES
    });
  }

  /* ===== 15. close_sales_points_payout (Accountant 100k multiple closure + carry-over + lock) ===== */
  if (rawAction === 'close_sales_points_payout') {
    if (isPersonaReadOnly) return denyReadOnlyPersona();
    const canClosePayout = rbac.role === 'founder_admin'
      || (rbac.role === 'accountant' && !rbac.personaActive);
    if (!canClosePayout) {
      return jsonResponse({ ok: false, error: 'ACCOUNTANT_OR_ADMIN_REQUIRED' }, 403);
    }

    const staffId = normalizeCanonicalStaffId(body.staffId);
    if (!staffId) return jsonResponse({ ok: false, error: 'INVALID_STAFF_ID' }, 400);
    const periodKey = resolvePeriodKeyVn(body.periodKey, nowMs);
    const nextPeriodKey = getNextPeriodKey(periodKey, nowMs);
    const note = sanitizeReason(body.note);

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
          const summaryPath = `${OPS_COLLECTIONS.SALES_POINTS_SUMMARY}/${staffId}`;
          const payoutId = `${staffId}__${periodKey}`;
          const payoutPath = `${OPS_COLLECTIONS.SALES_POINTS_PAYOUTS}/${payoutId}`;
          const payoutLedgerId = `PAYOUT__${staffId}__${periodKey}`;
          const payoutLedgerPath = `${OPS_COLLECTIONS.SALES_POINTS_LEDGER}/${payoutLedgerId}`;

          const snap = await batchGet([summaryPath, payoutPath]);
          const summarySnap = snap.get(summaryPath);
          const payoutSnap = snap.get(payoutPath);

          if (payoutSnap?.exists && payoutSnap.data?.locked === true) {
            return {
              abort: true,
              response: jsonResponse(
                { ok: false, error: 'PERIOD_ALREADY_CLOSED', payoutId, payout: payoutSnap.data },
                409
              )
            };
          }

          const prevSum = summarySnap?.exists && summarySnap.data
            ? summarySnap.data
            : buildEmptySalesPointsSummary(staffId, '', '', nowIso);
          const closure = computeSalesPayoutClosure(prevSum.availablePoints);

          const payoutDoc = {
            payoutId,
            staffId,
            salesEmail: String(prevSum.salesEmail || ''),
            salesName: String(prevSum.salesName || ''),
            periodKey,
            nextPeriodKey,
            openingPoints: closure.availablePoints,
            pointsRedeemed: closure.pointsRedeemed,
            payoutVnd: closure.payoutVnd,
            carriedForwardPoints: closure.carriedForwardPoints,
            locked: true,
            status: closure.payoutVnd > 0 ? 'CLOSED_READY_FOR_DISBURSEMENT' : 'CLOSED_CARRIED_FORWARD',
            expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
            deductedFromCommission: false,
            closedBy: actor.email,
            closedAt: nowIso,
            note
          };

          const nextSum = {
            ...prevSum,
            availablePoints: closure.carriedForwardPoints,
            lifetimeRedeemedPoints: Math.max(0, Number(prevSum.lifetimeRedeemedPoints) || 0) + closure.pointsRedeemed,
            lifetimePayoutVnd: Math.max(0, Number(prevSum.lifetimePayoutVnd) || 0) + closure.payoutVnd,
            lastClosedPeriodKey: periodKey,
            expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
            deductedFromCommission: false,
            updatedAt: nowIso
          };

          const writes = [
            makeUpdateWrite(dbName, payoutPath, payoutDoc, { currentDocument: { exists: false } }),
            makeUpdateWrite(
              dbName,
              summaryPath,
              nextSum,
              {
                currentDocument: summarySnap?.exists
                  ? (summarySnap.updateTime ? { updateTime: summarySnap.updateTime } : { exists: true })
                  : { exists: false }
              }
            )
          ];

          if (closure.pointsRedeemed > 0) {
            writes.push(
              makeUpdateWrite(
                dbName,
                payoutLedgerPath,
                {
                  entryId: payoutLedgerId,
                  type: 'PAYOUT_CLOSURE',
                  staffId,
                  periodKey,
                  pointsDelta: -closure.pointsRedeemed,
                  payoutVnd: closure.payoutVnd,
                  carriedForwardPoints: closure.carriedForwardPoints,
                  expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
                  deductedFromCommission: false,
                  actorEmail: actor.email,
                  createdAt: nowIso
                },
                { currentDocument: { exists: false } }
              )
            );
          }

          return {
            writes,
            result: {
              ok: true,
              payoutId,
              staffId,
              periodKey,
              nextPeriodKey,
              ...closure,
              locked: true,
              payout: payoutDoc,
              summary: nextSum
            }
          };
        }
      );
      if (txOut.abort && txOut.response) return txOut.response;
      return jsonResponse(txOut.result, 200);
    } catch (err) {
      return jsonResponse({ ok: false, error: err?.message || 'PAYOUT_CLOSURE_FAILED' }, err?.status || 502);
    }
  }

  /* ===== 16. approve_100ctv_milestone (Manager/Founder approval gate before disbursement) ===== */
  if (rawAction === 'approve_100ctv_milestone') {
    const canApproveMilestone = !rbac.readOnly && (rbac.role === 'founder_admin' || rbac.role === 'manager');
    if (!canApproveMilestone) {
      return jsonResponse(
        { ok: false, error: 'MANAGER_OR_FOUNDER_REQUIRED', message: 'Chỉ Quản lý hoặc Founder được duyệt thưởng nóng mốc 100 CTV.' },
        403
      );
    }

    const decision = String(body.decision || 'approve').trim().toLowerCase() === 'reject' ? 'reject' : 'approve';
    const expectedStaffId = body.staffId ? normalizeCanonicalStaffId(body.staffId) : '';
    const note = sanitizeReason(body.note);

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
          const msPath = `${OPS_COLLECTIONS.SALES_POINTS_PAYOUTS}/${MILESTONE_100_CTV_DOC_ID}`;
          const snap = await batchGet([msPath]);
          const msSnap = snap.get(msPath);
          if (!msSnap?.exists || !msSnap.data) {
            return { abort: true, response: jsonResponse({ ok: false, error: 'MILESTONE_NOT_REACHED' }, 404) };
          }
          const cur = msSnap.data;
          if (expectedStaffId && cur.staffId !== expectedStaffId) {
            return {
              abort: true,
              response: jsonResponse(
                { ok: false, error: 'MILESTONE_WINNER_MISMATCH', winnerStaffId: cur.staffId },
                409
              )
            };
          }
          const wantedStatus = decision === 'reject' ? 'REJECTED' : 'APPROVED';
          if (cur.status === wantedStatus) {
            return { abort: true, response: jsonResponse({ ok: true, idempotent: true, milestone: cur }) };
          }
          const updated = {
            ...cur,
            status: wantedStatus,
            readyForAccountantDisbursement: wantedStatus === 'APPROVED',
            approvedBy: actor.email,
            approvedByRole: rbac.role,
            approvedAt: nowIso,
            decisionNote: note,
            expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
            deductedFromCommission: false,
            updatedAt: nowIso
          };
          return {
            writes: [
              makeUpdateWrite(
                dbName,
                msPath,
                updated,
                { currentDocument: msSnap.updateTime ? { updateTime: msSnap.updateTime } : { exists: true } }
              )
            ],
            result: { ok: true, idempotent: false, milestone: updated }
          };
        }
      );
      if (txOut.abort && txOut.response) return txOut.response;
      return jsonResponse(txOut.result, 200);
    } catch (err) {
      return jsonResponse({ ok: false, error: err?.message || 'MILESTONE_APPROVE_FAILED' }, err?.status || 502);
    }
  }

  /* ===== 16B. disburse_100ctv_milestone (Accountant disbursement AFTER Manager/Founder approval) ===== */
  if (rawAction === 'disburse_100ctv_milestone') {
    if (isPersonaReadOnly) return denyReadOnlyPersona();
    const canDisburse = rbac.role === 'founder_admin'
      || (rbac.role === 'accountant' && !rbac.personaActive);
    if (!canDisburse) {
      return jsonResponse(
        { ok: false, error: 'ACCOUNTANT_OR_ADMIN_REQUIRED', message: 'Chỉ Kế toán hoặc Founder được xác nhận chi thưởng mốc 100 CTV.' },
        403
      );
    }
    const expectedStaffId = body.staffId ? normalizeCanonicalStaffId(body.staffId) : '';
    const note = sanitizeReason(body.note);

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
          const msPath = `${OPS_COLLECTIONS.SALES_POINTS_PAYOUTS}/${MILESTONE_100_CTV_DOC_ID}`;
          const snap = await batchGet([msPath]);
          const msSnap = snap.get(msPath);
          if (!msSnap?.exists || !msSnap.data) {
            return { abort: true, response: jsonResponse({ ok: false, error: 'MILESTONE_NOT_REACHED' }, 404) };
          }
          const cur = msSnap.data;
          if (expectedStaffId && cur.staffId !== expectedStaffId) {
            return { abort: true, response: jsonResponse({ ok: false, error: 'MILESTONE_WINNER_MISMATCH', winnerStaffId: cur.staffId }, 409) };
          }
          if (cur.status === 'DISBURSED') {
            return { abort: true, response: jsonResponse({ ok: true, idempotent: true, milestone: cur }) };
          }
          if (cur.status !== 'APPROVED' && cur.status !== 'APPROVED_BY_MANAGER') {
            return {
              abort: true,
              response: jsonResponse(
                { ok: false, error: 'MANAGER_APPROVAL_REQUIRED_BEFORE_DISBURSE', status: cur.status },
                409
              )
            };
          }
          const updated = {
            ...cur,
            status: 'DISBURSED',
            disbursedBy: actor.email,
            disbursedAt: nowIso,
            disbursementNote: note,
            bonusVnd: SALES_POINTS_RULES.MILESTONE_100_CTV_BONUS_VND,
            expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
            deductedFromCommission: false,
            updatedAt: nowIso
          };
          return {
            writes: [
              makeUpdateWrite(
                dbName,
                msPath,
                updated,
                { currentDocument: msSnap.updateTime ? { updateTime: msSnap.updateTime } : { exists: true } }
              )
            ],
            result: { ok: true, idempotent: false, milestone: updated }
          };
        }
      );
      if (txOut.abort && txOut.response) return txOut.response;
      return jsonResponse(txOut.result, 200);
    } catch (err) {
      return jsonResponse({ ok: false, error: err?.message || 'MILESTONE_DISBURSE_FAILED' }, err?.status || 502);
    }
  }

  /* ============================================================================
   * Batch 3 (v6.8.30 — The 19 #16): 2-Source Voucher Engine, 24h Hold & Campaigns
   * ============================================================================ */

  /* ===== 17. get_voucher_campaigns (Default OFF 100%; Sales & all staff READ-ONLY per [3.1]) ===== */
  if (rawAction === 'get_voucher_campaigns') {
    const [welcomeSnap, redeemSnap] = await Promise.all([
      fsGetDoc(fsBase, `${OPS_COLLECTIONS.VOUCHER_CAMPAIGNS}/${VOUCHER_PROGRAM_DEFAULTS.WELCOME.id}`, saToken, fetcher).catch(() => null),
      fsGetDoc(fsBase, `${OPS_COLLECTIONS.VOUCHER_CAMPAIGNS}/${VOUCHER_PROGRAM_DEFAULTS.POINT_REDEEM.id}`, saToken, fetcher).catch(() => null)
    ]);
    const welcome = normalizeVoucherCampaignDoc('WELCOME', welcomeSnap?.data);
    const pointRedeem = normalizeVoucherCampaignDoc('POINT_REDEEM', redeemSnap?.data);
    const canManagePromos = rbac.canManagePromos === true;
    return jsonResponse({
      ok: true,
      readOnly: !canManagePromos,
      permissions: {
        canReadPublishedPromos: actor.isAdmin ? rbac.canReadPublishedPromos : true,
        canManagePromos
      },
      campaigns: {
        WELCOME: welcome,
        POINT_REDEEM: pointRedeem,
        BIRTHDAY: BIRTHDAY_VOUCHER_PROGRAM_DEFAULT
      },
      list: [welcome, pointRedeem, BIRTHDAY_VOUCHER_PROGRAM_DEFAULT]
    });
  }

  /* ===== 18. save_voucher_campaign (Founder/Admin only; bumps policyVersion; 0 retroactive mutation) ===== */
  if (rawAction === 'save_voucher_campaign') {
    if (!rbac.canManagePromos || rbac.role !== 'founder_admin' || rbac.readOnly) {
      return jsonResponse({ ok: false, error: 'FOUNDER_ADMIN_ONLY' }, 403);
    }
    const rawSrc = String(body.sourceType || body.campaign?.sourceType || '').trim().toUpperCase();
    const rawId = String(body.campaignId || body.campaign?.id || '').trim();
    const sourceType = rawSrc === 'POINT_REDEEM' || rawId === VOUCHER_PROGRAM_DEFAULTS.POINT_REDEEM.id
      ? 'POINT_REDEEM'
      : 'WELCOME';
    const def = sourceType === 'POINT_REDEEM' ? VOUCHER_PROGRAM_DEFAULTS.POINT_REDEEM : VOUCHER_PROGRAM_DEFAULTS.WELCOME;
    const docPath = `${OPS_COLLECTIONS.VOUCHER_CAMPAIGNS}/${def.id}`;
    const prevSnap = await fsGetDoc(fsBase, docPath, saToken, fetcher).catch(() => null);
    const prevNorm = normalizeVoucherCampaignDoc(sourceType, prevSnap?.data);
    const patchIn = (body.campaign && typeof body.campaign === 'object') ? body.campaign : body;

    const merged = normalizeVoucherCampaignDoc(sourceType, {
      ...prevNorm,
      ...patchIn,
      redeemedCount: prevNorm.redeemedCount,
      spentVnd: prevNorm.spentVnd,
      policyVersion: prevNorm.policyVersion + 1,
      updatedBy: actor.email,
      updatedAt: nowIso
    });

    const saveRes = await fsPatchDoc(fsBase, docPath, merged, saToken, fetcher, { merge: false });
    if (!saveRes.ok) {
      return jsonResponse({ ok: false, error: 'CAMPAIGN_SAVE_FAILED' }, 502);
    }
    return jsonResponse({
      ok: true,
      sourceType,
      campaign: merged,
      retroactiveAlteredCount: 0
    });
  }

  /* ===== 19. issue_welcome_voucher (200k / 60d / COMMIT_VOUCHER_ONLY / Default OFF / 100 max / 20M budget) ===== */
  if (rawAction === 'issue_welcome_voucher') {
    const webOnlyBlock = assertCtvWebOnlyVoucherCaller(actor, body);
    if (webOnlyBlock) return webOnlyBlock;
    const targetCtvUid = cleanDocId(actor.uid);
    if (!targetCtvUid || targetCtvUid.startsWith('ctv_code_')) {
      return jsonResponse({ ok: false, error: 'CTV_UID_REQUIRED' }, 400);
    }
    const idempotencyKey = cleanDocId(body.idempotencyKey || '');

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
          const campPath = `${OPS_COLLECTIONS.VOUCHER_CAMPAIGNS}/${VOUCHER_PROGRAM_DEFAULTS.WELCOME.id}`;
          const accPath = `portal_ctv_accounts/${targetCtvUid}`;
          const lockPath = `${OPS_COLLECTIONS.IDEMPOTENCY}/welcome_vc__${targetCtvUid}`;
          const counterPath = `${OPS_COLLECTIONS.COUNTERS}/ctv_voucher_seq`;

          const snap = await batchGet([campPath, accPath, lockPath, counterPath]);
          const campSnap = snap.get(campPath);
          const accSnap = snap.get(accPath);
          const lockSnap = snap.get(lockPath);
          const counterSnap = snap.get(counterPath);

          // Layer 8: Replay / 1-per-CTV idempotency
          if (lockSnap?.exists && lockSnap.data) {
            if (idempotencyKey && lockSnap.data.idempotencyKey === idempotencyKey) {
              return {
                abort: true,
                response: jsonResponse({
                  ok: true,
                  idempotent: true,
                  voucherCode: lockSnap.data.voucherCode,
                  voucher: lockSnap.data.voucherSnapshot || null
                })
              };
            }
            return {
              abort: true,
              response: jsonResponse(
                { ok: false, error: 'WELCOME_VOUCHER_ALREADY_ISSUED', voucherCode: lockSnap.data.voucherCode },
                409
              )
            };
          }

          // Layer 6: Campaign disabled by default
          const campaign = normalizeVoucherCampaignDoc('WELCOME', campSnap?.data);
          if (campaign.enabled !== true) {
            return {
              abort: true,
              response: jsonResponse(
                { ok: false, error: 'VOUCHER_CAMPAIGN_DISABLED', sourceType: 'WELCOME' },
                403
              )
            };
          }

          // Q1-Q3 anti-fraud
          const accData = accSnap?.data || {};
          const af = evaluateLoyaltyAntiFraudQ1ToQ7({
            duplicatePhone: Boolean(body.duplicatePhone || accData.duplicatePhone || accData.quarantineStatus === 'DUPLICATE_PHONE_REVIEW'),
            otpVerified: body.otpVerified !== undefined ? body.otpVerified : (accData.otpVerified !== false),
            ctvApproved: body.ctvApproved !== undefined
              ? body.ctvApproved
              : (accData.approvalStatus ? String(accData.approvalStatus).toUpperCase() === 'APPROVED' : true),
            isSelfReferral: Boolean(body.isSelfReferral || accData.isSelfReferral)
          });
          if (!af.ok) {
            return {
              abort: true,
              response: jsonResponse({ ok: false, error: af.violations[0], violations: af.violations }, 400)
            };
          }

          // Layer 5: Budget / quota check
          if (
            (campaign.maxRedemptions > 0 && campaign.redeemedCount + 1 > campaign.maxRedemptions)
            || (campaign.budgetVnd > 0 && campaign.spentVnd + campaign.valueVnd > campaign.budgetVnd)
          ) {
            return {
              abort: true,
              response: jsonResponse(
                { ok: false, error: 'VOUCHER_BUDGET_OR_QUOTA_EXCEEDED', sourceType: 'WELCOME' },
                409
              )
            };
          }

          const nextSeq = Math.max(0, Math.floor(Number(counterSnap?.data?.seq) || 0)) + 1;
          const voucherCode = formatVoucherCodeV6830(nextSeq);
          const expiresAt = new Date(nowMs + campaign.expiryDays * 86400 * 1000).toISOString();
          const ctvId = cleanDocId(String(body.ctvId || accData.ctvShortCode || accData.shortCode || targetCtvUid).toUpperCase());

          const voucherDoc = {
            voucherCode,
            ctvUid: targetCtvUid,
            ctvId,
            sourceType: 'WELCOME',
            campaignId: campaign.id,
            policyVersion: campaign.policyVersion,
            valueVnd: campaign.valueVnd,
            expiryDays: campaign.expiryDays,
            productScope: campaign.productScope,
            firstWebOrderOnly: campaign.firstWebOrderOnly !== false,
            status: 'AVAILABLE',
            expenseGroup: 'MARKETING_EXPENSE',
            deductedFromCommission: false,
            issuedAt: nowIso,
            expiresAt,
            issuedBy: actor.email,
            updatedAt: nowIso
          };

          const updatedCamp = {
            ...campaign,
            redeemedCount: campaign.redeemedCount + 1,
            spentVnd: campaign.spentVnd + campaign.valueVnd,
            updatedAt: nowIso
          };

          const writes = [
            makeUpdateWrite(
              dbName,
              counterPath,
              { seq: nextSeq, updatedAt: nowIso },
              {
                currentDocument: counterSnap?.exists
                  ? (counterSnap.updateTime ? { updateTime: counterSnap.updateTime } : { exists: true })
                  : { exists: false }
              }
            ),
            makeUpdateWrite(dbName, `${OPS_COLLECTIONS.CTV_VOUCHERS}/${voucherCode}`, voucherDoc, { currentDocument: { exists: false } }),
            makeUpdateWrite(
              dbName,
              campPath,
              updatedCamp,
              {
                currentDocument: campSnap?.exists
                  ? (campSnap.updateTime ? { updateTime: campSnap.updateTime } : { exists: true })
                  : { exists: false }
              }
            ),
            makeUpdateWrite(
              dbName,
              lockPath,
              {
                voucherCode,
                ctvUid: targetCtvUid,
                idempotencyKey: idempotencyKey || voucherCode,
                voucherSnapshot: voucherDoc,
                createdAt: nowIso
              },
              { currentDocument: { exists: false } }
            )
          ];

          return {
            writes,
            result: { ok: true, idempotent: false, voucherCode, voucher: voucherDoc }
          };
        }
      );
      if (txOut.abort && txOut.response) return txOut.response;
      return jsonResponse(txOut.result, 200);
    } catch (err) {
      return jsonResponse({ ok: false, error: err?.message || 'ISSUE_WELCOME_VOUCHER_FAILED' }, err?.status || 502);
    }
  }

  /* ===== 20. redeem_points_for_voucher / redeem_points_to_voucher (50/100/150/200 pts -> 50k/100k/150k/200k, 180d, ALL_SYSTEM, Q7 lock, CTV Web-only) ===== */
  if (rawAction === 'redeem_points_for_voucher' || rawAction === 'redeem_points_to_voucher') {
    const webOnlyBlock = assertCtvWebOnlyVoucherCaller(actor, body);
    if (webOnlyBlock) return webOnlyBlock;
    const targetCtvUid = cleanDocId(actor.uid);
    if (!targetCtvUid || targetCtvUid.startsWith('ctv_code_')) {
      return jsonResponse({ ok: false, error: 'CTV_UID_REQUIRED' }, 400);
    }
    const requestedPoints = Math.floor(Number(body.points || body.pointsCost || 0));
    const idempotencyKey = cleanDocId(body.idempotencyKey || '');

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
          const campPath = `${OPS_COLLECTIONS.VOUCHER_CAMPAIGNS}/${VOUCHER_PROGRAM_DEFAULTS.POINT_REDEEM.id}`;
          const rewardsPath = `portal_ctv_rewards/${targetCtvUid}`;
          const accPath = `portal_ctv_accounts/${targetCtvUid}`;
          const counterPath = `${OPS_COLLECTIONS.COUNTERS}/ctv_voucher_seq`;
          const idemPath = idempotencyKey ? `${OPS_COLLECTIONS.IDEMPOTENCY}/redeem_vc__${targetCtvUid}__${idempotencyKey}` : '';

          const paths = [campPath, rewardsPath, accPath, counterPath];
          if (idemPath) paths.push(idemPath);
          const snap = await batchGet(paths);

          const campSnap = snap.get(campPath);
          const rewardsSnap = snap.get(rewardsPath);
          const accSnap = snap.get(accPath);
          const counterSnap = snap.get(counterPath);
          const idemSnap = idemPath ? snap.get(idemPath) : null;

          // Layer 8: Replay idempotency
          if (idemSnap?.exists && idemSnap.data) {
            return {
              abort: true,
              response: jsonResponse({
                ok: true,
                idempotent: true,
                voucherCode: idemSnap.data.voucherCode,
                voucher: idemSnap.data.voucherSnapshot || null
              })
            };
          }

          // Layer 6: Campaign disabled by default
          const campaign = normalizeVoucherCampaignDoc('POINT_REDEEM', campSnap?.data);
          if (campaign.enabled !== true) {
            return {
              abort: true,
              response: jsonResponse(
                { ok: false, error: 'VOUCHER_CAMPAIGN_DISABLED', sourceType: 'POINT_REDEEM' },
                403
              )
            };
          }

          const rewards = rewardsSnap?.exists && rewardsSnap.data ? rewardsSnap.data : {};
          const accData = accSnap?.data || {};
          const pointDebt = Math.max(0, Number(rewards.pointDebt) || 0);
          const usablePoints = Math.max(0, Number(rewards.usablePoints) || 0);

          // Layer 7: Q7 negative balance / pointDebt blocks redeem!
          const af = evaluateLoyaltyAntiFraudQ1ToQ7({
            duplicatePhone: Boolean(body.duplicatePhone || accData.duplicatePhone || accData.quarantineStatus === 'DUPLICATE_PHONE_REVIEW'),
            otpVerified: body.otpVerified !== undefined ? body.otpVerified : (accData.otpVerified !== false),
            ctvApproved: body.ctvApproved !== undefined
              ? body.ctvApproved
              : (accData.approvalStatus ? String(accData.approvalStatus).toUpperCase() === 'APPROVED' : true),
            pointDebt,
            actionType: 'redeem_voucher'
          });
          if (!af.ok) {
            const status = af.violations.includes('Q7_NEGATIVE_BALANCE_REDEEM_LOCKED') ? 403 : 400;
            return {
              abort: true,
              response: jsonResponse({ ok: false, error: af.violations[0], violations: af.violations }, status)
            };
          }

          const tier = (campaign.tiers || []).find((t) => Number(t.points) === requestedPoints);
          if (!tier) {
            return {
              abort: true,
              response: jsonResponse(
                { ok: false, error: 'INVALID_REDEEM_TIER', allowedTiers: campaign.tiers },
                400
              )
            };
          }

          if (usablePoints < tier.points) {
            return {
              abort: true,
              response: jsonResponse(
                { ok: false, error: 'INSUFFICIENT_POINTS', usablePoints, requiredPoints: tier.points },
                400
              )
            };
          }

          // Layer 5: Separate budget/quota guard
          if (
            (campaign.maxRedemptions > 0 && campaign.redeemedCount + 1 > campaign.maxRedemptions)
            || (campaign.budgetVnd > 0 && campaign.spentVnd + tier.valueVnd > campaign.budgetVnd)
          ) {
            return {
              abort: true,
              response: jsonResponse(
                { ok: false, error: 'VOUCHER_BUDGET_OR_QUOTA_EXCEEDED', sourceType: 'POINT_REDEEM' },
                409
              )
            };
          }

          const nextSeq = Math.max(0, Math.floor(Number(counterSnap?.data?.seq) || 0)) + 1;
          const voucherCode = formatVoucherCodeV6830(nextSeq);
          const expiresAt = new Date(nowMs + campaign.expiryDays * 86400 * 1000).toISOString();
          const ctvId = cleanDocId(String(body.ctvId || accData.ctvShortCode || accData.shortCode || targetCtvUid).toUpperCase());
          const nextUsablePoints = usablePoints - tier.points;

          const voucherDoc = {
            voucherCode,
            ctvUid: targetCtvUid,
            ctvId,
            sourceType: 'POINT_REDEEM',
            campaignId: campaign.id,
            policyVersion: campaign.policyVersion,
            pointsCost: tier.points,
            valueVnd: tier.valueVnd,
            expiryDays: campaign.expiryDays,
            productScope: campaign.productScope,
            firstWebOrderOnly: false,
            status: 'AVAILABLE',
            expenseGroup: 'MARKETING_EXPENSE',
            deductedFromCommission: false,
            issuedAt: nowIso,
            expiresAt,
            issuedBy: actor.email,
            updatedAt: nowIso
          };

          const updatedCamp = {
            ...campaign,
            redeemedCount: campaign.redeemedCount + 1,
            spentVnd: campaign.spentVnd + tier.valueVnd,
            updatedAt: nowIso
          };

          const nextRewardsDoc = {
            ...rewards,
            uid: targetCtvUid,
            usablePoints: nextUsablePoints,
            updatedAt: nowIso
          };

          const redeemLedgerId = `redeem_${voucherCode}`;
          const writes = [
            makeUpdateWrite(
              dbName,
              counterPath,
              { seq: nextSeq, updatedAt: nowIso },
              {
                currentDocument: counterSnap?.exists
                  ? (counterSnap.updateTime ? { updateTime: counterSnap.updateTime } : { exists: true })
                  : { exists: false }
              }
            ),
            makeUpdateWrite(dbName, `${OPS_COLLECTIONS.CTV_VOUCHERS}/${voucherCode}`, voucherDoc, { currentDocument: { exists: false } }),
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
            makeUpdateWrite(
              dbName,
              `portal_loyalty_ledger/${redeemLedgerId}`,
              {
                ledgerId: redeemLedgerId,
                type: 'REDEEM_VOUCHER',
                ctvUid: targetCtvUid,
                voucherCode,
                pointsDelta: -tier.points,
                valueVnd: tier.valueVnd,
                usablePointsAfter: nextUsablePoints,
                expenseGroup: 'MARKETING_EXPENSE',
                deductedFromCommission: false,
                actorEmail: actor.email,
                createdAt: nowIso
              },
              { currentDocument: { exists: false } }
            ),
            makeUpdateWrite(
              dbName,
              campPath,
              updatedCamp,
              {
                currentDocument: campSnap?.exists
                  ? (campSnap.updateTime ? { updateTime: campSnap.updateTime } : { exists: true })
                  : { exists: false }
              }
            )
          ];

          if (idemPath) {
            writes.push(
              makeUpdateWrite(
                dbName,
                idemPath,
                { voucherCode, ctvUid: targetCtvUid, idempotencyKey, voucherSnapshot: voucherDoc, createdAt: nowIso },
                { currentDocument: { exists: false } }
              )
            );
          }

          return {
            writes,
            result: {
              ok: true,
              idempotent: false,
              voucherCode,
              voucher: voucherDoc,
              usablePointsAfter: nextUsablePoints
            }
          };
        }
      );
      if (txOut.abort && txOut.response) return txOut.response;
      return jsonResponse(txOut.result, 200);
    } catch (err) {
      return jsonResponse({ ok: false, error: err?.message || 'REDEEM_VOUCHER_FAILED' }, err?.status || 502);
    }
  }

  /* ===== 20B. v6.10.7 (T25-M07 + T26-M02): issue_birthday_voucher (BDAY<YYYY>-<MaCTV>, 50k/100k/200k, 30d, 1/yr, CTV Web-only) ===== */
  if (rawAction === 'issue_birthday_voucher') {
    const webOnlyBlock = assertCtvWebOnlyVoucherCaller(actor, body);
    if (webOnlyBlock) return webOnlyBlock;
    const targetCtvUid = cleanDocId(actor.uid);
    if (!targetCtvUid || targetCtvUid.startsWith('ctv_code_')) {
      return jsonResponse({ ok: false, error: 'CTV_UID_REQUIRED' }, 400);
    }
    const idempotencyKey = cleanDocId(body.idempotencyKey || '');
    const todayIsoVn = getVnTodayIso(nowMs);
    const currentYear = Number(todayIsoVn.slice(0, 4));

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
          const accPath = `portal_ctv_accounts/${targetCtvUid}`;
          const rewardsPath = `portal_ctv_rewards/${targetCtvUid}`;
          const configPath = 'portal_loyalty_config/default';
          const yearLockPath = `${OPS_COLLECTIONS.IDEMPOTENCY}/bday_vc__${targetCtvUid}__${currentYear}`;

          const snap1 = await batchGet([accPath, rewardsPath, configPath, LOYALTY_CONFIG_OPS_PATH, yearLockPath]);
          const accData = snap1.get(accPath)?.data || {};
          const rewardsData = snap1.get(rewardsPath)?.data || {};
          const config = mergeLoyaltyConfigDocs(snap1.get(configPath)?.data, snap1.get(LOYALTY_CONFIG_OPS_PATH)?.data);
          const yearLockSnap = snap1.get(yearLockPath);

          if (yearLockSnap?.exists && yearLockSnap.data) {
            if (idempotencyKey && yearLockSnap.data.idempotencyKey === idempotencyKey) {
              return {
                abort: true,
                response: jsonResponse({
                  ok: true,
                  idempotent: true,
                  voucherCode: yearLockSnap.data.voucherCode,
                  voucher: yearLockSnap.data.voucherSnapshot || null
                })
              };
            }
            return {
              abort: true,
              response: jsonResponse(
                {
                  ok: false,
                  error: 'BIRTHDAY_VOUCHER_ALREADY_ISSUED_THIS_YEAR',
                  voucherCode: yearLockSnap.data.voucherCode,
                  message: 'CTV đã nhận voucher sinh nhật trong năm nay (tối đa 1 lần/năm).'
                },
                409
              )
            };
          }

          const ctvCode = cleanDocId(String(accData.ctvShortCode || accData.shortCode || body.ctvCode || targetCtvUid).toUpperCase());
          const expectedCode = buildBirthdayVoucherCode(currentYear, ctvCode);
          const vcPath = `${OPS_COLLECTIONS.CTV_VOUCHERS}/${expectedCode}`;
          const vcSnap = (await batchGet([vcPath])).get(vcPath);

          const tier = resolveCtvTier(Number(rewardsData.tierPoints) || 0, config, {
            recognizedMinTierKey: rewardsData.recognizedMinTierKey || rewardsData.tierKey || '',
            nowMs
          });
          const effectiveTierKey = tier.key === 'PLATINUM' ? 'DIAMOND' : tier.key;

          const existingVouchers = [];
          if (vcSnap?.exists && vcSnap.data) {
            existingVouchers.push(vcSnap.data);
          }

          const evalRes = evaluateBirthdayVoucherEligibility({
            ctvProfile: {
              uid: targetCtvUid,
              ctvCode,
              birthDate: accData.birthDate || accData.dob || ''
            },
            tierKey: effectiveTierKey,
            orderTotalVnd: body.orderTotalVnd !== undefined ? Number(body.orderTotalVnd) : 0,
            serviceType: body.serviceType || 'hotel',
            channel: body.sourceChannel || body.channel || 'web',
            existingVouchers,
            nowMs
          });

          if (!evalRes.eligible) {
            const errStatus = evalRes.errorCode === 'WEB_ONLY_VOUCHER'
              ? 403
              : (evalRes.errorCode === 'BIRTHDAY_VOUCHER_ALREADY_ISSUED_THIS_YEAR' ? 409 : 400);
            return {
              abort: true,
              response: jsonResponse(
                {
                  ok: false,
                  error: evalRes.errorCode === 'WEB_ONLY_VOUCHER' ? 'CTV_WEB_ONLY_VOUCHER' : evalRes.errorCode,
                  message: evalRes.message,
                  ...(evalRes.minOrderVnd ? { minOrderVnd: evalRes.minOrderVnd } : {}),
                  ...(evalRes.voucherCode ? { voucherCode: evalRes.voucherCode } : {})
                },
                errStatus
              )
            };
          }

          const voucherCode = evalRes.voucherCode;
          const voucherDoc = {
            voucherCode,
            ctvUid: targetCtvUid,
            ctvId: ctvCode,
            sourceType: 'BIRTHDAY',
            campaignId: BIRTHDAY_VOUCHER_PROGRAM_DEFAULT.id,
            policyVersion: BIRTHDAY_VOUCHER_PROGRAM_DEFAULT.policyVersion,
            birthdayYear: evalRes.birthdayYear,
            tierKey: evalRes.tierKey,
            valueVnd: evalRes.valueVnd,
            minOrderVnd: BIRTHDAY_VOUCHER_RULES.MIN_ORDER_VND,
            expiryDays: BIRTHDAY_VOUCHER_RULES.VALID_DAYS,
            validFrom: evalRes.validFrom,
            expiresAt: evalRes.expiresAt,
            eligibleServiceTypes: [...BIRTHDAY_VOUCHER_RULES.ELIGIBLE_SERVICE_TYPES],
            productScope: 'HOTEL_VILLA_COMBO',
            firstWebOrderOnly: false,
            maxPerOrder: BIRTHDAY_VOUCHER_RULES.MAX_PER_ORDER,
            maxPerYear: BIRTHDAY_VOUCHER_RULES.MAX_PER_YEAR,
            ctvWebOnly: true,
            noStacking: true,
            noCashOrChange: true,
            status: 'AVAILABLE',
            expenseGroup: BIRTHDAY_VOUCHER_RULES.EXPENSE_GROUP,
            deductedFromCommission: false,
            deductedFromSalesCommission: BIRTHDAY_VOUCHER_RULES.DEDUCTED_FROM_SALES_COMMISSION,
            issuedAt: nowIso,
            issuedBy: actor.email,
            updatedAt: nowIso
          };

          const writes = [
            makeUpdateWrite(dbName, vcPath, voucherDoc, { currentDocument: { exists: false } }),
            makeUpdateWrite(
              dbName,
              yearLockPath,
              {
                voucherCode,
                ctvUid: targetCtvUid,
                birthdayYear: evalRes.birthdayYear,
                idempotencyKey: idempotencyKey || voucherCode,
                voucherSnapshot: voucherDoc,
                createdAt: nowIso
              },
              { currentDocument: { exists: false } }
            )
          ];

          return {
            writes,
            result: {
              ok: true,
              idempotent: false,
              voucherCode,
              voucher: voucherDoc
            }
          };
        }
      );
      if (txOut.abort && txOut.response) return txOut.response;
      return jsonResponse(txOut.result, 200);
    } catch (err) {
      return jsonResponse({ ok: false, error: err?.message || 'ISSUE_BIRTHDAY_VOUCHER_FAILED' }, err?.status || 502);
    }
  }

  /* ===== 21. hold_voucher (24h Hold + ST-03 Anti-Double-Spend + CTV Web-only + 1-Voucher/Order Lock) ===== */
  if (rawAction === 'hold_voucher') {
    const webOnlyBlock = assertCtvWebOnlyVoucherCaller(actor, body);
    if (webOnlyBlock) return webOnlyBlock;
    const voucherCode = cleanDocId(String(body.voucherCode || '').trim().toUpperCase());
    if (!voucherCode) return jsonResponse({ ok: false, error: 'MISSING_VOUCHER_CODE' }, 400);
    const callerCtvUid = cleanDocId(actor.uid);
    const callerCtvId = cleanDocId(String(body.ctvId || '').trim().toUpperCase());
    const requestId = cleanDocId(body.requestId || body.bookingRequestId || '');
    const orderCodeInput = cleanDocId(String(body.orderCode || '').trim().toUpperCase());
    const lockRequestKey = requestId || orderCodeInput;
    const dataEnv = resolveLoyaltyDataEnv(body.dataEnv || 'live');
    const reqVcDocId = lockRequestKey ? buildSingleVoucherOrderLockDocId(dataEnv, lockRequestKey) : '';
    const idempotencyKey = cleanDocId(body.idempotencyKey || '');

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
          const vcPath = `${OPS_COLLECTIONS.CTV_VOUCHERS}/${voucherCode}`;
          const holdPath = `${OPS_COLLECTIONS.VOUCHER_HOLDS}/${voucherCode}`;
          const reqVcPath = reqVcDocId ? `${LOOKUP_COLLECTION}/${reqVcDocId}` : '';
          const readPaths = [vcPath, holdPath];
          if (reqVcPath) readPaths.push(reqVcPath);
          const snap = await batchGet(readPaths);
          const vcSnap = snap.get(vcPath);
          const holdSnap = snap.get(holdPath);
          const reqVcSnap = reqVcPath ? snap.get(reqVcPath) : null;

          if (!vcSnap?.exists || !vcSnap.data) {
            return { abort: true, response: jsonResponse({ ok: false, error: 'VOUCHER_NOT_FOUND' }, 404) };
          }
          const vc = vcSnap.data;

          // Layer 1: Wrong CTV owner
          const ownerMatch = (callerCtvUid && vc.ctvUid === callerCtvUid)
            || (callerCtvId && String(vc.ctvId || '').toUpperCase() === callerCtvId);
          if (!ownerMatch) {
            return {
              abort: true,
              response: jsonResponse({ ok: false, error: 'VOUCHER_WRONG_CTV_OWNER' }, 403)
            };
          }

          // Layer 8: Replay idempotency on same hold
          if (
            vc.status === 'HELD'
            && holdSnap?.exists
            && idempotencyKey
            && holdSnap.data?.idempotencyKey === idempotencyKey
          ) {
            return {
              abort: true,
              response: jsonResponse({ ok: true, idempotent: true, voucherCode, hold: holdSnap.data, voucher: vc })
            };
          }

          // Layer 3: Expired
          const expMs = Date.parse(String(vc.expiresAt || ''));
          if (vc.status === 'EXPIRED' || !Number.isFinite(expMs) || expMs <= nowMs) {
            return {
              abort: true,
              response: jsonResponse({ ok: false, error: 'VOUCHER_EXPIRED' }, 400)
            };
          }

          // Layer 4: Already used or actively held
          if (vc.status === 'USED') {
            return {
              abort: true,
              response: jsonResponse({ ok: false, error: 'VOUCHER_ALREADY_USED' }, 409)
            };
          }
          if (vc.status === 'HELD') {
            const hData = holdSnap?.data || {};
            const holdExpMs = Date.parse(String(hData.holdExpiresAt || vc.holdExpiresAt || ''));
            const canAutoRelease = Number.isFinite(holdExpMs)
              && holdExpMs <= nowMs
              && hData.orderCreated !== true
              && hData.depositPaid !== true;
            if (!canAutoRelease) {
              return {
                abort: true,
                response: jsonResponse({ ok: false, error: 'VOUCHER_ALREADY_HELD' }, 409)
              };
            }
          }

          // ST-03: Atomic 1-voucher-per-order lock (ops_lookup_index/req_vc__{dataEnv}__{requestId})
          if (reqVcSnap?.exists && reqVcSnap.data) {
            const lockData = reqVcSnap.data;
            const lockedCode = String(lockData.voucherCode || '').trim().toUpperCase();
            const lockStatus = String(lockData.status || '').trim().toUpperCase();
            const lockExpMs = Date.parse(String(lockData.holdExpiresAt || ''));
            const lockStillActive = (lockStatus === 'CONSUMED')
              || (lockStatus === 'HELD' && (!Number.isFinite(lockExpMs) || lockExpMs > nowMs));
            if (lockStillActive && lockedCode && lockedCode !== voucherCode) {
              return {
                abort: true,
                response: jsonResponse(
                  {
                    ok: false,
                    error: 'SINGLE_VOUCHER_PER_ORDER_ONLY',
                    existingVoucherCode: lockedCode,
                    requestId: lockRequestKey,
                    message: 'Mỗi đơn hàng chỉ được áp dụng tối đa 1 voucher (không cộng dồn).'
                  },
                  409
                )
              };
            }
          }

          // Layer 2: Product scope, Birthday rules & Welcome first-Web-order check
          if (!isProductScopeEligibleForVoucher(vc.productScope, body)) {
            return {
              abort: true,
              response: jsonResponse(
                {
                  ok: false,
                  error: vc.sourceType === 'BIRTHDAY' ? 'INELIGIBLE_SERVICE_SCOPE' : 'VOUCHER_PRODUCT_SCOPE_MISMATCH',
                  requiredScope: vc.productScope
                },
                400
              )
            };
          }
          if (vc.sourceType === 'BIRTHDAY') {
            const minVnd = Math.max(0, Number(vc.minOrderVnd ?? BIRTHDAY_VOUCHER_RULES.MIN_ORDER_VND) || BIRTHDAY_VOUCHER_RULES.MIN_ORDER_VND);
            const totalVnd = body.orderTotalVnd !== undefined ? Math.max(0, Math.round(Number(body.orderTotalVnd) || 0)) : 0;
            if (totalVnd > 0 && totalVnd < minVnd) {
              return {
                abort: true,
                response: jsonResponse(
                  {
                    ok: false,
                    error: 'BELOW_MIN_ORDER_VND',
                    minOrderVnd: minVnd,
                    message: 'Đơn hàng phải từ 1.000.000đ trở lên để áp dụng voucher sinh nhật.'
                  },
                  400
                )
              };
            }
          }
          if (vc.sourceType === 'WELCOME' && vc.firstWebOrderOnly !== false) {
            const ch = String(body.sourceChannel || 'web').trim().toLowerCase();
            if (ch !== 'web' || body.isFirstWebOrder === false) {
              return {
                abort: true,
                response: jsonResponse({ ok: false, error: 'WELCOME_VOUCHER_FIRST_WEB_ORDER_ONLY' }, 400)
              };
            }
          }

          // ST-03: Server HARDCODES orderCreated: false, depositPaid: false — client body flags are NEVER trusted!
          const holdExpiresAt = new Date(nowMs + VOUCHER_HOLD_MS).toISOString();
          const holdDoc = {
            holdId: voucherCode,
            voucherCode,
            ctvUid: vc.ctvUid,
            ctvId: vc.ctvId || '',
            requestId: lockRequestKey,
            orderCode: orderCodeInput,
            holdDataEnv: dataEnv,
            holdLockDocId: reqVcDocId,
            holdHours: 24,
            heldAt: nowIso,
            holdExpiresAt,
            orderCreated: false,
            depositPaid: false,
            status: 'HELD',
            idempotencyKey: idempotencyKey || `${voucherCode}_${nowMs}`,
            updatedAt: nowIso
          };

          const nextVc = {
            ...vc,
            status: 'HELD',
            heldAt: nowIso,
            holdExpiresAt,
            holdRequestId: lockRequestKey,
            holdDataEnv: dataEnv,
            holdLockDocId: reqVcDocId,
            updatedAt: nowIso
          };

          const writes = [
            makeUpdateWrite(
              dbName,
              vcPath,
              nextVc,
              { currentDocument: vcSnap.updateTime ? { updateTime: vcSnap.updateTime } : { exists: true } }
            ),
            makeUpdateWrite(dbName, holdPath, holdDoc)
          ];

          if (reqVcPath) {
            writes.push(
              makeUpdateWrite(
                dbName,
                reqVcPath,
                {
                  indexId: reqVcDocId,
                  kind: 'single_voucher_order_lock',
                  dataEnv,
                  requestId: lockRequestKey,
                  voucherCode,
                  ctvUid: vc.ctvUid,
                  status: 'HELD',
                  heldAt: nowIso,
                  holdExpiresAt,
                  updatedAt: nowIso
                },
                {
                  currentDocument: reqVcSnap?.exists
                    ? (reqVcSnap.updateTime ? { updateTime: reqVcSnap.updateTime } : { exists: true })
                    : { exists: false }
                }
              )
            );
          }

          return {
            writes,
            result: { ok: true, idempotent: false, voucherCode, hold: holdDoc, voucher: nextVc }
          };
        }
      );
      if (txOut.abort && txOut.response) return txOut.response;
      return jsonResponse(txOut.result, 200);
    } catch (err) {
      return jsonResponse({ ok: false, error: err?.message || 'HOLD_VOUCHER_FAILED' }, err?.status || 502);
    }
  }

  /* ===== 22. release_expired_voucher_holds (Auto-release >24h ONLY if !orderCreated && !depositPaid) ===== */
  if (rawAction === 'release_expired_voucher_holds') {
    if (isPersonaReadOnly) return denyReadOnlyPersona();
    const canReleaseHolds = rbac.role === 'founder_admin'
      || (rbac.role === 'accountant' && !rbac.personaActive);
    if (!canReleaseHolds) {
      return jsonResponse({ ok: false, error: 'FORBIDDEN' }, 403);
    }
    const targetCode = cleanDocId(String(body.voucherCode || '').trim().toUpperCase());
    let holdsList = [];
    if (targetCode) {
      const oneHold = await fsGetDoc(fsBase, `${OPS_COLLECTIONS.VOUCHER_HOLDS}/${targetCode}`, saToken, fetcher).catch(() => null);
      if (oneHold?.data) holdsList = [{ id: targetCode, data: oneHold.data }];
    } else {
      holdsList = await fsListCollection(fsBase, OPS_COLLECTIONS.VOUCHER_HOLDS, saToken, fetcher, 300);
    }

    const releasedCodes = [];
    const skippedOrderLifecycleCodes = [];
    const activeUnexpiredCodes = [];

    for (const row of holdsList) {
      const h = row.data || {};
      if (h.status !== 'HELD') continue;
      const vcCode = cleanDocId(h.voucherCode || row.id);
      const holdExpMs = Date.parse(String(h.holdExpiresAt || ''));
      if (!Number.isFinite(holdExpMs) || holdExpMs > nowMs) {
        activeUnexpiredCodes.push(vcCode);
        continue;
      }
      // Once order created OR deposit paid, hold MUST NOT auto-release; follows order lifecycle!
      if (h.orderCreated === true || h.depositPaid === true) {
        skippedOrderLifecycleCodes.push(vcCode);
        continue;
      }
      try {
        const txRes = await runFirestoreTransaction(
          { projectId, saToken, fetcher, maxRetries: 2, retryDelayMs: context._txRetryDelayMs ?? 5 },
          async ({ batchGet, dbName }) => {
            const hPath = `${OPS_COLLECTIONS.VOUCHER_HOLDS}/${vcCode}`;
            const vcPath = `${OPS_COLLECTIONS.CTV_VOUCHERS}/${vcCode}`;
            const preLockId = cleanDocId(
              h.holdLockDocId || (h.requestId ? buildSingleVoucherOrderLockDocId(h.holdDataEnv || 'live', h.requestId) : '')
            );
            const preLockPath = preLockId ? `${LOOKUP_COLLECTION}/${preLockId}` : '';
            const paths = [hPath, vcPath];
            if (preLockPath) paths.push(preLockPath);
            const m = await batchGet(paths);
            const hSnap = m.get(hPath);
            const vcSnap = m.get(vcPath);
            const lockSnap = preLockPath ? m.get(preLockPath) : null;
            if (!hSnap?.exists || hSnap.data?.status !== 'HELD') return { abort: true, released: false };
            if (hSnap.data.orderCreated === true || hSnap.data.depositPaid === true) {
              return { abort: true, skippedLifecycle: true };
            }
            const curVc = vcSnap?.data || {};
            const vcExpMs = Date.parse(String(curVc.expiresAt || ''));
            const nextStatus = Number.isFinite(vcExpMs) && vcExpMs > nowMs ? 'AVAILABLE' : 'EXPIRED';
            const writes = [
              makeUpdateWrite(
                dbName,
                hPath,
                { ...hSnap.data, status: 'RELEASED_EXPIRED', releasedAt: nowIso, updatedAt: nowIso },
                { currentDocument: hSnap.updateTime ? { updateTime: hSnap.updateTime } : { exists: true } }
              )
            ];
            if (vcSnap?.exists) {
              writes.push(
                makeUpdateWrite(
                  dbName,
                  vcPath,
                  { ...curVc, status: nextStatus, holdExpiresAt: '', holdRequestId: '', holdLockDocId: '', updatedAt: nowIso },
                  { currentDocument: vcSnap.updateTime ? { updateTime: vcSnap.updateTime } : { exists: true } }
                )
              );
            }
            if (preLockPath && lockSnap?.exists && String(lockSnap.data?.voucherCode || '').toUpperCase() === vcCode) {
              writes.push(
                makeUpdateWrite(
                  dbName,
                  preLockPath,
                  { ...lockSnap.data, status: 'RELEASED_EXPIRED', voucherCode: '', releasedAt: nowIso, updatedAt: nowIso },
                  { currentDocument: lockSnap.updateTime ? { updateTime: lockSnap.updateTime } : { exists: true } }
                )
              );
            }
            return { writes, result: { released: true, nextStatus } };
          }
        );
        if (txRes.committed && txRes.result?.released) releasedCodes.push(vcCode);
        else if (txRes.skippedLifecycle) skippedOrderLifecycleCodes.push(vcCode);
      } catch { /* best-effort per hold */ }
    }

    return jsonResponse({
      ok: true,
      scanned: holdsList.length,
      releasedCount: releasedCodes.length,
      releasedCodes,
      skippedOrderLifecycleCount: skippedOrderLifecycleCodes.length,
      skippedOrderLifecycleCodes,
      activeUnexpiredCount: activeUnexpiredCodes.length
    });
  }

  /* ===== 23. consume_voucher (Bind voucher to order + ST-03 strict holdRequestId/24h/updateTime guard) ===== */
  if (rawAction === 'consume_voucher') {
    const voucherCode = cleanDocId(String(body.voucherCode || '').trim().toUpperCase());
    const orderCode = cleanDocId(String(body.orderCode || '').trim().toUpperCase());
    if (!voucherCode || !orderCode) {
      return jsonResponse({ ok: false, error: 'MISSING_VOUCHER_OR_ORDER_CODE' }, 400);
    }
    const callerCtvUid = cleanDocId(actor.isAdmin && (body.ctvUid || body.uid) ? (body.ctvUid || body.uid) : actor.uid);
    const callerCtvId = cleanDocId(String(body.ctvId || '').trim().toUpperCase());
    const expectedRequestId = cleanDocId(body.requestId || body.bookingRequestId || body.holdRequestId || '');
    const idempotencyKey = cleanDocId(body.idempotencyKey || '');
    const dataEnv = resolveLoyaltyDataEnv(body.dataEnv || 'live');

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
          const vcPath = `${OPS_COLLECTIONS.CTV_VOUCHERS}/${voucherCode}`;
          const holdPath = `${OPS_COLLECTIONS.VOUCHER_HOLDS}/${voucherCode}`;
          const preReqKey = expectedRequestId || orderCode;
          const preReqVcId = preReqKey ? buildSingleVoucherOrderLockDocId(dataEnv, preReqKey) : '';
          const preReqVcPath = preReqVcId ? `${LOOKUP_COLLECTION}/${preReqVcId}` : '';
          const snapPaths = [vcPath, holdPath];
          if (preReqVcPath) snapPaths.push(preReqVcPath);
          const snap = await batchGet(snapPaths);
          const vcSnap = snap.get(vcPath);
          const holdSnap = snap.get(holdPath);
          let reqVcPath = preReqVcPath;
          let reqVcSnap = preReqVcPath ? snap.get(preReqVcPath) : null;

          if (!vcSnap?.exists || !vcSnap.data) {
            return { abort: true, response: jsonResponse({ ok: false, error: 'VOUCHER_NOT_FOUND' }, 404) };
          }
          const vc = vcSnap.data;

          // Layer 1: Wrong CTV owner
          const ownerMatch = (callerCtvUid && vc.ctvUid === callerCtvUid)
            || (callerCtvId && String(vc.ctvId || '').toUpperCase() === callerCtvId);
          if (!ownerMatch) {
            return { abort: true, response: jsonResponse({ ok: false, error: 'VOUCHER_WRONG_CTV_OWNER' }, 403) };
          }

          // Layer 8: Replay idempotency on same order
          if (
            vc.status === 'USED'
            && (vc.usedOrderCode === orderCode || (idempotencyKey && vc.consumeIdempotencyKey === idempotencyKey))
          ) {
            return {
              abort: true,
              response: jsonResponse({
                ok: true,
                idempotent: true,
                voucherCode,
                orderCode: vc.usedOrderCode,
                discountVnd: vc.valueVnd,
                voucher: vc
              })
            };
          }

          // Layer 4: Already used on another order
          if (vc.status === 'USED') {
            return { abort: true, response: jsonResponse({ ok: false, error: 'VOUCHER_ALREADY_USED' }, 409) };
          }

          // Layer 3: Expired
          const expMs = Date.parse(String(vc.expiresAt || ''));
          if (vc.status === 'EXPIRED' || !Number.isFinite(expMs) || expMs <= nowMs) {
            return { abort: true, response: jsonResponse({ ok: false, error: 'VOUCHER_EXPIRED' }, 400) };
          }

          // ST-03: Strict hold validation — verify holdRequestId match, 24h expiry, and hold status
          const hData = holdSnap?.data || {};
          const vcHoldReqId = cleanDocId(vc.holdRequestId || hData.requestId || '');
          if (vc.status === 'HELD' || (holdSnap?.exists && hData.status === 'HELD')) {
            if (holdSnap?.exists && hData.status && hData.status !== 'HELD') {
              return {
                abort: true,
                response: jsonResponse(
                  {
                    ok: false,
                    error: 'VOUCHER_HOLD_EXPIRED_OR_REASSIGNED',
                    message: 'Giữ chỗ voucher đã hết hạn hoặc bị chuyển sang đơn khác.'
                  },
                  409
                )
              };
            }
            if (vcHoldReqId) {
              const reqMatches = expectedRequestId
                ? (vcHoldReqId === expectedRequestId)
                : (vcHoldReqId === orderCode || (hData.orderCode && String(hData.orderCode).toUpperCase() === orderCode));
              if (!reqMatches) {
                return {
                  abort: true,
                  response: jsonResponse(
                    {
                      ok: false,
                      error: 'VOUCHER_HOLD_EXPIRED_OR_REASSIGNED',
                      expectedRequestId: expectedRequestId || orderCode,
                      holdRequestId: vcHoldReqId,
                      message: 'Voucher đang được giữ chỗ cho yêu cầu/đơn hàng khác.'
                    },
                    409
                  )
                };
              }
            }
            const holdExpMs = Date.parse(String(hData.holdExpiresAt || vc.holdExpiresAt || ''));
            const holdExpired = Number.isFinite(holdExpMs) && holdExpMs <= nowMs;
            if (holdExpired && hData.orderCreated !== true && hData.depositPaid !== true) {
              return {
                abort: true,
                response: jsonResponse(
                  {
                    ok: false,
                    error: 'VOUCHER_HOLD_EXPIRED_OR_REASSIGNED',
                    holdExpiresAt: hData.holdExpiresAt || vc.holdExpiresAt || '',
                    message: 'Thời hạn giữ chỗ voucher 24 giờ đã hết; vui lòng chọn lại voucher.'
                  },
                  409
                )
              };
            }
          }

          // Check single-voucher-per-order lock for target order/request
          const actualLockId = cleanDocId(vc.holdLockDocId || hData.holdLockDocId || preReqVcId);
          if (actualLockId && `${LOOKUP_COLLECTION}/${actualLockId}` !== reqVcPath) {
            reqVcPath = `${LOOKUP_COLLECTION}/${actualLockId}`;
            reqVcSnap = (await batchGet([reqVcPath])).get(reqVcPath);
          }
          if (reqVcSnap?.exists && reqVcSnap.data) {
            const lk = reqVcSnap.data;
            const lkCode = String(lk.voucherCode || '').trim().toUpperCase();
            const lkStatus = String(lk.status || '').trim().toUpperCase();
            const lkExpMs = Date.parse(String(lk.holdExpiresAt || ''));
            const lkActive = lkStatus === 'CONSUMED' || (lkStatus === 'HELD' && (!Number.isFinite(lkExpMs) || lkExpMs > nowMs));
            if (lkActive && lkCode && lkCode !== voucherCode) {
              return {
                abort: true,
                response: jsonResponse(
                  { ok: false, error: 'SINGLE_VOUCHER_PER_ORDER_ONLY', existingVoucherCode: lkCode },
                  409
                )
              };
            }
          }

          // Layer 2: Product scope, Birthday rules & Welcome first-Web-order check
          if (!isProductScopeEligibleForVoucher(vc.productScope, body)) {
            return {
              abort: true,
              response: jsonResponse(
                {
                  ok: false,
                  error: vc.sourceType === 'BIRTHDAY' ? 'INELIGIBLE_SERVICE_SCOPE' : 'VOUCHER_PRODUCT_SCOPE_MISMATCH',
                  requiredScope: vc.productScope
                },
                400
              )
            };
          }
          if (vc.sourceType === 'BIRTHDAY') {
            const minVnd = Math.max(0, Number(vc.minOrderVnd ?? BIRTHDAY_VOUCHER_RULES.MIN_ORDER_VND) || BIRTHDAY_VOUCHER_RULES.MIN_ORDER_VND);
            const totalVnd = body.orderTotalVnd !== undefined ? Math.max(0, Math.round(Number(body.orderTotalVnd) || 0)) : 0;
            if (totalVnd > 0 && totalVnd < minVnd) {
              return {
                abort: true,
                response: jsonResponse(
                  { ok: false, error: 'BELOW_MIN_ORDER_VND', minOrderVnd: minVnd },
                  400
                )
              };
            }
          }
          if (vc.sourceType === 'WELCOME' && vc.firstWebOrderOnly !== false) {
            const ch = String(body.sourceChannel || 'web').trim().toLowerCase();
            if (ch !== 'web' || body.isFirstWebOrder === false) {
              return {
                abort: true,
                response: jsonResponse({ ok: false, error: 'WELCOME_VOUCHER_FIRST_WEB_ORDER_ONLY' }, 400)
              };
            }
          }

          const nextVc = {
            ...vc,
            status: 'USED',
            usedAt: nowIso,
            usedOrderCode: orderCode,
            consumeIdempotencyKey: idempotencyKey || orderCode,
            expenseGroup: 'MARKETING_EXPENSE',
            deductedFromCommission: false,
            updatedAt: nowIso
          };

          const writes = [
            makeUpdateWrite(
              dbName,
              vcPath,
              nextVc,
              { currentDocument: vcSnap.updateTime ? { updateTime: vcSnap.updateTime } : { exists: true } }
            )
          ];

          if (holdSnap?.exists && holdSnap.data) {
            writes.push(
              makeUpdateWrite(
                dbName,
                holdPath,
                {
                  ...holdSnap.data,
                  status: 'CONSUMED',
                  orderCreated: true,
                  orderCode,
                  depositPaid: Boolean(body.depositPaid || holdSnap.data.depositPaid),
                  consumedAt: nowIso,
                  updatedAt: nowIso
                },
                { currentDocument: holdSnap.updateTime ? { updateTime: holdSnap.updateTime } : { exists: true } }
              )
            );
          }

          if (reqVcPath && actualLockId) {
            writes.push(
              makeUpdateWrite(
                dbName,
                reqVcPath,
                {
                  ...(reqVcSnap?.data || {}),
                  indexId: actualLockId,
                  kind: 'single_voucher_order_lock',
                  dataEnv: reqVcSnap?.data?.dataEnv || vc.holdDataEnv || dataEnv,
                  requestId: reqVcSnap?.data?.requestId || expectedRequestId || orderCode,
                  orderCode,
                  voucherCode,
                  ctvUid: vc.ctvUid,
                  status: 'CONSUMED',
                  consumedAt: nowIso,
                  updatedAt: nowIso
                },
                {
                  currentDocument: reqVcSnap?.exists
                    ? (reqVcSnap.updateTime ? { updateTime: reqVcSnap.updateTime } : { exists: true })
                    : { exists: false }
                }
              )
            );
          }

          return {
            writes,
            result: {
              ok: true,
              idempotent: false,
              voucherCode,
              orderCode,
              discountVnd: vc.valueVnd,
              sourceType: vc.sourceType,
              policyVersion: vc.policyVersion,
              expenseGroup: 'MARKETING_EXPENSE',
              deductedFromCommission: false,
              voucher: nextVc
            }
          };
        }
      );
      if (txOut.abort && txOut.response) return txOut.response;
      return jsonResponse(txOut.result, 200);
    } catch (err) {
      return jsonResponse({ ok: false, error: err?.message || 'CONSUME_VOUCHER_FAILED' }, err?.status || 502);
    }
  }

  /* ===== 24. return_voucher_on_cancel (T26-M02: confirmed order -> PENDING_REFUND_REVIEW; unconfirmed -> auto-release) ===== */
  if (rawAction === 'return_voucher_on_cancel') {
    if (isPersonaReadOnly) return denyReadOnlyPersona();
    const canReturnVoucher = rbac.role === 'founder_admin'
      || (rbac.role === 'accountant' && !rbac.personaActive);
    if (!canReturnVoucher) {
      return jsonResponse({ ok: false, error: 'FORBIDDEN' }, 403);
    }
    const voucherCode = cleanDocId(String(body.voucherCode || '').trim().toUpperCase());
    if (!voucherCode) return jsonResponse({ ok: false, error: 'MISSING_VOUCHER_CODE' }, 400);
    const isFullCancel = body.isFullCancel !== false;
    const orderConfirmed = body.orderConfirmed !== false;
    const orderCode = cleanDocId(String(body.orderCode || '').trim().toUpperCase());
    const dataEnv = resolveLoyaltyDataEnv(body.dataEnv || 'live');
    const reason = sanitizeReason(body.reason || (orderConfirmed ? 'Hủy đơn hàng đã xác nhận' : 'Giải phóng giữ chỗ yêu cầu chưa thành đơn'));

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
          const isolatedVcId = buildPilotIsolatedDocId(voucherCode, dataEnv);
          const vcCandidates = isolatedVcId !== voucherCode
            ? [`${OPS_COLLECTIONS.CTV_VOUCHERS}/${voucherCode}`, `${OPS_COLLECTIONS.CTV_VOUCHERS}/${isolatedVcId}`]
            : [`${OPS_COLLECTIONS.CTV_VOUCHERS}/${voucherCode}`];
          const holdPath = `${OPS_COLLECTIONS.VOUCHER_HOLDS}/${voucherCode}`;
          const snap = await batchGet([...vcCandidates, holdPath]);
          let vcPath = '';
          let vcSnap = null;
          for (const candPath of vcCandidates) {
            const candSnap = snap.get(candPath);
            if (!candSnap?.exists || !candSnap.data) continue;
            const candId = candPath.split('/').pop() || '';
            const docEnv = candSnap.data.dataEnv
              ? (candSnap.data.dataEnv === 'pilot' ? 'pilot' : 'live')
              : (candId.startsWith('pilot__') ? 'pilot' : 'live');
            if (docEnv !== dataEnv) continue;
            vcPath = candPath;
            vcSnap = candSnap;
            break;
          }
          const holdSnap = snap.get(holdPath);
          if (!vcSnap?.exists || !vcSnap.data) {
            return { abort: true, response: jsonResponse({ ok: false, error: 'VOUCHER_NOT_FOUND' }, 404) };
          }
          const vc = vcSnap.data;
          const curStatus = String(vc.status || '').trim().toUpperCase();
          const effectiveOrderCode = orderCode || String(vc.pendingRefundOrderCode || vc.usedOrderCode || '');

          if (orderConfirmed) {
            // Strictly idempotent when already PENDING_REFUND_REVIEW for this order (or already resolved)
            if (
              curStatus === 'PENDING_REFUND_REVIEW'
              && (!effectiveOrderCode || String(vc.pendingRefundOrderCode || vc.usedOrderCode || '').trim().toUpperCase() === effectiveOrderCode.toUpperCase())
            ) {
              return {
                abort: true,
                response: jsonResponse({
                  ok: true,
                  idempotent: true,
                  alreadyPendingReview: true,
                  voucherCode,
                  orderCode: effectiveOrderCode,
                  orderConfirmed: true,
                  isFullCancel,
                  action: 'VOUCHER_PENDING_REFUND_REVIEW',
                  nextStatus: 'PENDING_REFUND_REVIEW',
                  requiresManualReview: true,
                  refundPoints: 0,
                  refundCashVnd: 0,
                  voucher: vc
                })
              };
            }
            if (curStatus === 'REFUNDED' || curStatus === 'REVOKED' || curStatus === 'VOIDED') {
              return {
                abort: true,
                response: jsonResponse({
                  ok: true,
                  idempotent: true,
                  alreadyResolved: true,
                  voucherCode,
                  orderCode: effectiveOrderCode,
                  orderConfirmed: true,
                  isFullCancel,
                  action: 'VOUCHER_ALREADY_RESOLVED',
                  nextStatus: curStatus,
                  requiresManualReview: false,
                  refundPoints: 0,
                  refundCashVnd: 0,
                  voucher: vc
                })
              };
            }
          }

          const evalRes = evaluateConfirmedOrderCancelVoucher(vc, {
            orderConfirmed,
            isEffectivelyFullCancel: isFullCancel,
            activeReceivableAfterCancel: body.activeReceivableAfterCancel !== undefined ? Number(body.activeReceivableAfterCancel) : 0,
            remainingEligibleServiceTypes: Array.isArray(body.remainingEligibleServiceTypes) ? body.remainingEligibleServiceTypes : undefined,
            nowMs
          });

          const actionName = orderConfirmed
            ? evalRes.auditAction
            : (evalRes.nextStatus === 'AVAILABLE' ? 'RETURN_EXACT_VOUCHER_CODE' : 'MARK_EXPIRED_NO_POINT_REFUND');

          const nextVc = {
            ...vc,
            status: evalRes.nextStatus,
            ...(evalRes.nextStatus === 'AVAILABLE'
              ? { usedOrderCode: '', usedAt: '', holdExpiresAt: '', holdRequestId: '', holdLockDocId: '' }
              : {}),
            ...(evalRes.nextStatus === 'PENDING_REFUND_REVIEW'
              ? {
                  previousStatusBeforeRefundReview: curStatus || 'USED',
                  pendingRefundReviewAt: nowIso,
                  pendingRefundOrderCode: effectiveOrderCode,
                  pendingRefundCancelScope: evalRes.cancelScope,
                  pendingRefundReason: reason,
                  pendingRefundRequestedBy: actor.email
                }
              : {}),
            lastCancelAction: actionName,
            lastCancelOrderCode: effectiveOrderCode,
            lastCancelReason: reason,
            refundCashVnd: 0,
            refundPoints: 0,
            updatedAt: nowIso
          };

          const writes = [
            makeUpdateWrite(
              dbName,
              vcPath,
              nextVc,
              { currentDocument: vcSnap.updateTime ? { updateTime: vcSnap.updateTime } : { exists: true } }
            )
          ];

          if (holdSnap?.exists && holdSnap.data) {
            const nextHoldStatus = evalRes.nextStatus === 'PENDING_REFUND_REVIEW'
              ? 'PENDING_REFUND_REVIEW'
              : (evalRes.nextStatus === 'AVAILABLE'
                  ? 'RELEASED_ORDER_CANCELLED'
                  : (evalRes.nextStatus === 'EXPIRED' ? 'EXPIRED' : 'CONSUMED'));
            writes.push(
              makeUpdateWrite(
                dbName,
                holdPath,
                { ...holdSnap.data, status: nextHoldStatus, updatedAt: nowIso },
                { currentDocument: holdSnap.updateTime ? { updateTime: holdSnap.updateTime } : { exists: true } }
              )
            );
          }

          if (!orderConfirmed && evalRes.nextStatus === 'AVAILABLE') {
            const lockDocId = cleanDocId(
              vc.holdLockDocId
              || holdSnap?.data?.holdLockDocId
              || (vc.holdRequestId ? buildSingleVoucherOrderLockDocId(vc.holdDataEnv || dataEnv, vc.holdRequestId) : '')
            );
            if (lockDocId) {
              const lockPath = `${LOOKUP_COLLECTION}/${lockDocId}`;
              const lockSnap = (await batchGet([lockPath])).get(lockPath);
              if (lockSnap?.exists && String(lockSnap.data?.voucherCode || '').toUpperCase() === voucherCode) {
                writes.push(
                  makeUpdateWrite(
                    dbName,
                    lockPath,
                    { ...lockSnap.data, status: 'RELEASED_ORDER_CANCELLED', voucherCode: '', releasedAt: nowIso, updatedAt: nowIso },
                    { currentDocument: lockSnap.updateTime ? { updateTime: lockSnap.updateTime } : { exists: true } }
                  )
                );
              }
            }
          }

          let auditId = '';
          if (evalRes.nextStatus === 'PENDING_REFUND_REVIEW') {
            auditId = cleanDocId(`vcref_${dataEnv}_${effectiveOrderCode || 'ord'}_${voucherCode}`);
            writes.push(
              makeUpdateWrite(dbName, `ops_audit_logs/${auditId}`, {
                id: auditId,
                dataEnv,
                action: 'VOUCHER_PENDING_REFUND_REVIEW',
                targetType: 'ctv_voucher',
                targetId: voucherCode,
                voucherCode,
                orderCode: effectiveOrderCode,
                ctvUid: String(vc.ctvUid || ''),
                cancelScope: evalRes.cancelScope,
                reason,
                actorEmail: actor.email,
                refundCashVnd: 0,
                refundPoints: 0,
                createdAt: nowIso
              })
            );
          }

          return {
            writes,
            result: {
              ok: true,
              idempotent: false,
              voucherCode,
              orderCode: effectiveOrderCode,
              orderConfirmed,
              isFullCancel,
              action: actionName,
              cancelScope: evalRes.cancelScope,
              requiresManualReview: evalRes.requiresManualReview,
              nextStatus: evalRes.nextStatus,
              refundPoints: 0,
              refundCashVnd: 0,
              ...(auditId ? { auditId } : {}),
              voucher: nextVc
            }
          };
        }
      );
      if (txOut.abort && txOut.response) return txOut.response;
      return jsonResponse(txOut.result, 200);
    } catch (err) {
      return jsonResponse({ ok: false, error: err?.message || 'RETURN_VOUCHER_FAILED' }, err?.status || 502);
    }
  }

  /* ===== 24b. review_voucher_refund (T26-M02: Founder / NV005 Lan Anh ONLY, mandatory reason >= 5, audit log, 0 cash) ===== */
  if (rawAction === 'review_voucher_refund') {
    if (isPersonaReadOnly) return denyReadOnlyPersona();
    const dataEnv = resolveLoyaltyDataEnv(body.dataEnv || 'live');
    if (!canActorReviewVoucherRefund(actor, rbac, dataEnv)) {
      return jsonResponse(
        {
          ok: false,
          error: 'REVIEW_VOUCHER_REFUND_FORBIDDEN',
          message: 'Chỉ Founder hoặc Kế toán tổng hợp (Lan Anh NV005) được duyệt hoàn hoặc thu hồi voucher.'
        },
        403
      );
    }
    const voucherCode = cleanDocId(String(body.voucherCode || '').trim().toUpperCase());
    if (!voucherCode) {
      return jsonResponse({ ok: false, error: 'MISSING_VOUCHER_CODE' }, 400);
    }
    const decision = String(body.decision || '').trim().toUpperCase();
    if (decision !== 'APPROVE_RETURN_VOUCHER' && decision !== 'REVOKE_VOUCHER') {
      return jsonResponse(
        {
          ok: false,
          error: 'INVALID_DECISION',
          message: 'Quyết định phải là APPROVE_RETURN_VOUCHER hoặc REVOKE_VOUCHER.'
        },
        400
      );
    }
    const reason = sanitizeReason(body.reason);
    if (reason.length < 5) {
      return jsonResponse(
        {
          ok: false,
          error: 'REASON_REQUIRED',
          message: 'Bắt buộc nhập lý do xử lý tối thiểu 5 ký tự.'
        },
        400
      );
    }
    const idempotencyKey = cleanDocId(body.idempotencyKey || '');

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
          const isolatedVcId = buildPilotIsolatedDocId(voucherCode, dataEnv);
          const vcCandidates = isolatedVcId !== voucherCode
            ? [`${OPS_COLLECTIONS.CTV_VOUCHERS}/${voucherCode}`, `${OPS_COLLECTIONS.CTV_VOUCHERS}/${isolatedVcId}`]
            : [`${OPS_COLLECTIONS.CTV_VOUCHERS}/${voucherCode}`];
          const holdPath = `${OPS_COLLECTIONS.VOUCHER_HOLDS}/${voucherCode}`;
          const snap = await batchGet([...vcCandidates, holdPath]);
          let vcPath = '';
          let vcSnap = null;
          for (const candPath of vcCandidates) {
            const candSnap = snap.get(candPath);
            if (!candSnap?.exists || !candSnap.data) continue;
            const candId = candPath.split('/').pop() || '';
            const docEnv = candSnap.data.dataEnv
              ? (candSnap.data.dataEnv === 'pilot' ? 'pilot' : 'live')
              : (candId.startsWith('pilot__') ? 'pilot' : 'live');
            if (docEnv !== dataEnv) continue;
            vcPath = candPath;
            vcSnap = candSnap;
            break;
          }
          const holdSnap = snap.get(holdPath);
          if (!vcSnap?.exists || !vcSnap.data) {
            return { abort: true, response: jsonResponse({ ok: false, error: 'VOUCHER_NOT_FOUND' }, 404) };
          }
          const vc = vcSnap.data;
          const curStatus = String(vc.status || '').trim().toUpperCase();
          const linkedOrderCode = cleanDocId(String(body.orderCode || vc.pendingRefundOrderCode || vc.usedOrderCode || '').trim().toUpperCase());

          if (
            curStatus !== 'PENDING_REFUND_REVIEW'
            && idempotencyKey
            && vc.refundReviewIdempotencyKey === idempotencyKey
            && String(vc.refundReviewDecision || '').toUpperCase() === decision
          ) {
            return {
              abort: true,
              response: jsonResponse({
                ok: true,
                idempotent: true,
                voucherCode,
                orderCode: linkedOrderCode,
                decision,
                previousStatus: 'PENDING_REFUND_REVIEW',
                nextStatus: curStatus,
                reason: vc.refundReviewReason || reason,
                refundCashVnd: 0,
                refundPoints: 0,
                auditId: vc.refundReviewAuditId || '',
                reviewedBy: vc.refundReviewedBy || actor.email,
                reviewedAt: vc.refundReviewedAt || nowIso,
                voucher: vc
              })
            };
          }

          if (curStatus !== 'PENDING_REFUND_REVIEW') {
            return {
              abort: true,
              response: jsonResponse(
                {
                  ok: false,
                  error: 'VOUCHER_NOT_PENDING_REFUND_REVIEW',
                  currentStatus: curStatus,
                  message: 'Chỉ xử lý được voucher đang ở trạng thái Chờ duyệt hoàn/thu hồi (PENDING_REFUND_REVIEW).'
                },
                409
              )
            };
          }

          let nextStatus = 'REVOKED';
          if (decision === 'APPROVE_RETURN_VOUCHER') {
            const expMs = Date.parse(String(vc.expiresAt || ''));
            const stillValid = !vc.expiresAt || (Number.isFinite(expMs) && expMs > nowMs);
            nextStatus = stillValid ? 'AVAILABLE' : 'EXPIRED';
          }

          const actorStaffId = String(actor.staffId || (actor.isSuperAdmin ? DEFAULT_FOUNDER_STAFF_CODE : '')).trim().toUpperCase();
          const auditId = cleanDocId(`vcrev_${dataEnv}_${voucherCode}_${nowMs}`);

          const nextVc = {
            ...vc,
            status: nextStatus,
            ...(nextStatus === 'AVAILABLE'
              ? { usedOrderCode: '', usedAt: '', holdExpiresAt: '', holdRequestId: '', holdLockDocId: '' }
              : {}),
            refundReviewDecision: decision,
            refundReviewReason: reason,
            refundReviewedBy: actor.email,
            refundReviewedByStaffId: actorStaffId,
            refundReviewedAt: nowIso,
            refundReviewAuditId: auditId,
            refundReviewIdempotencyKey: idempotencyKey || auditId,
            refundCashVnd: 0,
            refundPoints: 0,
            updatedAt: nowIso
          };

          const writes = [
            makeUpdateWrite(
              dbName,
              vcPath,
              nextVc,
              { currentDocument: vcSnap.updateTime ? { updateTime: vcSnap.updateTime } : { exists: true } }
            ),
            makeUpdateWrite(dbName, `ops_audit_logs/${auditId}`, {
              id: auditId,
              dataEnv,
              action: `VOUCHER_REFUND_REVIEW_${decision}`,
              eventType: 'review_voucher_refund',
              targetType: 'ctv_voucher',
              targetId: voucherCode,
              voucherCode,
              orderCode: linkedOrderCode,
              ctvUid: String(vc.ctvUid || ''),
              decision,
              previousStatus: 'PENDING_REFUND_REVIEW',
              nextStatus,
              reason,
              refundCashVnd: 0,
              refundPoints: 0,
              actorEmail: actor.email,
              actorStaffId,
              createdAt: nowIso
            })
          ];

          if (linkedOrderCode) {
            const ordPath = `${OPS_ORDERS_COLLECTION}/${linkedOrderCode}`;
            const ordSnap = (await batchGet([ordPath])).get(ordPath);
            if (ordSnap?.exists && ordSnap.data) {
              const ordEnv = ordSnap.data.dataEnv === 'live' ? 'live' : 'pilot';
              if (ordEnv === dataEnv) {
                const resolvedReviewStatus = decision === 'APPROVE_RETURN_VOUCHER' ? 'REFUNDED' : 'REVOKED';
                writes.push(
                  makeUpdateWrite(
                    dbName,
                    ordPath,
                    {
                      ...ordSnap.data,
                      ctvVoucherStatus: nextStatus,
                      voucherRefundReviewStatus: resolvedReviewStatus,
                      voucherRefundReviewDecision: decision,
                      voucherRefundReviewedBy: actor.email,
                      voucherRefundReviewedAt: nowIso,
                      voucherRefundReviewReason: reason,
                      updatedAt: nowIso
                    },
                    { currentDocument: ordSnap.updateTime ? { updateTime: ordSnap.updateTime } : { exists: true } }
                  )
                );
              }
            }
          }

          if (holdSnap?.exists && holdSnap.data) {
            const nextHoldStatus = decision === 'APPROVE_RETURN_VOUCHER'
              ? (nextStatus === 'AVAILABLE' ? 'RELEASED_REFUND_APPROVED' : 'EXPIRED')
              : 'REVOKED';
            writes.push(
              makeUpdateWrite(
                dbName,
                holdPath,
                { ...holdSnap.data, status: nextHoldStatus, updatedAt: nowIso },
                { currentDocument: holdSnap.updateTime ? { updateTime: holdSnap.updateTime } : { exists: true } }
              )
            );
          }

          const lockDocId = cleanDocId(
            vc.holdLockDocId
            || holdSnap?.data?.holdLockDocId
            || (vc.holdRequestId ? buildSingleVoucherOrderLockDocId(vc.holdDataEnv || dataEnv, vc.holdRequestId) : '')
          );
          if (lockDocId) {
            const lockPath = `${LOOKUP_COLLECTION}/${lockDocId}`;
            const lockSnap = (await batchGet([lockPath])).get(lockPath);
            if (lockSnap?.exists && String(lockSnap.data?.voucherCode || '').toUpperCase() === voucherCode) {
              const lockStatus = decision === 'APPROVE_RETURN_VOUCHER' ? 'RELEASED_REFUND_APPROVED' : 'REVOKED';
              writes.push(
                makeUpdateWrite(
                  dbName,
                  lockPath,
                  {
                    ...lockSnap.data,
                    status: lockStatus,
                    ...(decision === 'APPROVE_RETURN_VOUCHER' ? { voucherCode: '' } : {}),
                    releasedAt: nowIso,
                    updatedAt: nowIso
                  },
                  { currentDocument: lockSnap.updateTime ? { updateTime: lockSnap.updateTime } : { exists: true } }
                )
              );
            }
          }

          return {
            writes,
            result: {
              ok: true,
              idempotent: false,
              voucherCode,
              orderCode: linkedOrderCode,
              decision,
              previousStatus: 'PENDING_REFUND_REVIEW',
              nextStatus,
              reason,
              refundCashVnd: 0,
              refundPoints: 0,
              auditId,
              reviewedBy: actor.email,
              reviewedByStaffId: actorStaffId,
              reviewedAt: nowIso,
              voucher: nextVc
            }
          };
        }
      );
      if (txOut.abort && txOut.response) return txOut.response;
      return jsonResponse(txOut.result, 200);
    } catch (err) {
      return jsonResponse({ ok: false, error: err?.message || 'REVIEW_VOUCHER_REFUND_FAILED' }, err?.status || 502);
    }
  }

  /* ===== 25. list_ctv_vouchers ===== */
  if (rawAction === 'list_ctv_vouchers') {
    if (actor.isAdmin && !rbac.canView) {
      return jsonResponse({ ok: false, error: 'FORBIDDEN' }, 403);
    }
    const targetCtvUid = actor.isAdmin && body.ctvUid !== undefined
      ? cleanDocId(body.ctvUid)
      : (actor.isAdmin && body.all === true ? '' : actor.uid);
    let allowedVoucherCtvUids = null;
    if (actor.isAdmin && (rbac.scope === 'self' || rbac.scope === 'branch')) {
      const rawAccs = await fsListCollection(fsBase, 'portal_ctv_accounts', saToken, fetcher, 300);
      allowedVoucherCtvUids = new Set(
        rawAccs
          .filter((a) => isAccountInRbacScope({ id: a.id, ...a.data }, rbac))
          .map((a) => cleanDocId(a.data?.uid || a.id))
          .filter(Boolean)
      );
      if (targetCtvUid && !allowedVoucherCtvUids.has(targetCtvUid)) {
        return jsonResponse({ ok: false, error: 'OUT_OF_SCOPE' }, 403);
      }
    }
    const allVcs = await fsListCollection(fsBase, OPS_COLLECTIONS.CTV_VOUCHERS, saToken, fetcher, 300);
    const scopedVcs = allVcs.filter((r) => {
      const uid = cleanDocId(r.data?.ctvUid || '');
      if (allowedVoucherCtvUids && !allowedVoucherCtvUids.has(uid)) return false;
      return !targetCtvUid || uid === targetCtvUid;
    });

    // ST-03: Lazy-release expired >24h HELD vouchers (!orderCreated && !depositPaid) back to AVAILABLE & clear req_vc lock
    const lazyReleasedCodes = [];
    let lazyCount = 0;
    for (const r of scopedVcs) {
      if (lazyCount >= 5) break;
      const d = r.data || {};
      if (d.status !== 'HELD') continue;
      const holdExpMs = Date.parse(String(d.holdExpiresAt || ''));
      if (!Number.isFinite(holdExpMs) || holdExpMs > nowMs) continue;
      const vcCode = cleanDocId(d.voucherCode || r.id);
      lazyCount += 1;
      try {
        const relOut = await runFirestoreTransaction(
          { projectId, saToken, fetcher, maxRetries: 2, retryDelayMs: context._txRetryDelayMs ?? 5 },
          async ({ batchGet, dbName }) => {
            const hPath = `${OPS_COLLECTIONS.VOUCHER_HOLDS}/${vcCode}`;
            const vcPath = `${OPS_COLLECTIONS.CTV_VOUCHERS}/${vcCode}`;
            const lockDocId = cleanDocId(
              d.holdLockDocId || (d.holdRequestId ? buildSingleVoucherOrderLockDocId(d.holdDataEnv || 'live', d.holdRequestId) : '')
            );
            const lockPath = lockDocId ? `${LOOKUP_COLLECTION}/${lockDocId}` : '';
            const paths = [hPath, vcPath];
            if (lockPath) paths.push(lockPath);
            const m = await batchGet(paths);
            const hSnap = m.get(hPath);
            const vcSnap = m.get(vcPath);
            const lockSnap = lockPath ? m.get(lockPath) : null;
            const curVc = vcSnap?.data || d;
            if (curVc.status !== 'HELD') return { abort: true, released: false };
            const hData = hSnap?.data || {};
            if (hData.orderCreated === true || hData.depositPaid === true) {
              return { abort: true, released: false };
            }
            const curHoldExpMs = Date.parse(String(hData.holdExpiresAt || curVc.holdExpiresAt || ''));
            if (!Number.isFinite(curHoldExpMs) || curHoldExpMs > nowMs) {
              return { abort: true, released: false };
            }
            const vcExpMs = Date.parse(String(curVc.expiresAt || ''));
            const nextStatus = Number.isFinite(vcExpMs) && vcExpMs > nowMs ? 'AVAILABLE' : 'EXPIRED';
            const nextVc = {
              ...curVc,
              status: nextStatus,
              holdExpiresAt: '',
              holdRequestId: '',
              holdLockDocId: '',
              updatedAt: nowIso
            };
            const writes = [
              makeUpdateWrite(
                dbName,
                vcPath,
                nextVc,
                { currentDocument: vcSnap?.updateTime ? { updateTime: vcSnap.updateTime } : { exists: true } }
              )
            ];
            if (hSnap?.exists && hSnap.data) {
              writes.push(
                makeUpdateWrite(
                  dbName,
                  hPath,
                  { ...hSnap.data, status: 'RELEASED_EXPIRED', releasedAt: nowIso, updatedAt: nowIso },
                  { currentDocument: hSnap.updateTime ? { updateTime: hSnap.updateTime } : { exists: true } }
                )
              );
            }
            if (lockPath && lockSnap?.exists && String(lockSnap.data?.voucherCode || '').toUpperCase() === vcCode) {
              writes.push(
                makeUpdateWrite(
                  dbName,
                  lockPath,
                  { ...lockSnap.data, status: 'RELEASED_EXPIRED', voucherCode: '', releasedAt: nowIso, updatedAt: nowIso },
                  { currentDocument: lockSnap.updateTime ? { updateTime: lockSnap.updateTime } : { exists: true } }
                )
              );
            }
            return { writes, result: { released: true, nextStatus, nextVc } };
          }
        );
        if (relOut?.committed && relOut.result?.released) {
          r.data = relOut.result.nextVc;
          lazyReleasedCodes.push(vcCode);
        }
      } catch { /* best-effort lazy release */ }
    }

    const vouchers = scopedVcs
      .map((r) => {
        const d = r.data || {};
        const expMs = Date.parse(String(d.expiresAt || ''));
        const effectiveStatus = (d.status === 'AVAILABLE' && Number.isFinite(expMs) && expMs <= nowMs)
          ? 'EXPIRED'
          : String(d.status || 'AVAILABLE');
        const rawVoucher = { id: r.id, ...d, effectiveStatus };
        return actor.isAdmin ? rawVoucher : sanitizeCtvOutboundPayload(rawVoucher);
      })
      .sort((a, b) => String(b.issuedAt || '').localeCompare(String(a.issuedAt || '')));

    const counts = {
      available: vouchers.filter((v) => v.effectiveStatus === 'AVAILABLE').length,
      held: vouchers.filter((v) => v.effectiveStatus === 'HELD').length,
      used: vouchers.filter((v) => v.effectiveStatus === 'USED').length,
      pendingRefundReview: vouchers.filter((v) => v.effectiveStatus === 'PENDING_REFUND_REVIEW').length,
      revoked: vouchers.filter((v) => v.effectiveStatus === 'REVOKED').length,
      expired: vouchers.filter((v) => v.effectiveStatus === 'EXPIRED').length
    };

    return jsonResponse({ ok: true, ctvUid: targetCtvUid, vouchers, counts, lazyReleasedCodes });
  }

  return jsonResponse({ ok: false, error: 'UNKNOWN_ACTION', action: rawAction }, 400);
}
