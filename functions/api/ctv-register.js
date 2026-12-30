/**
 * Times Travel CTV v6.8 — Personal CTV Registration Gateway (functions/api/ctv-register.js)
 * - Verifies caller Firebase ID Token (RS256) + OTP proof token (otpProofToken or fallbackToken)
 * - 3 strict branches:
 *   (a) Valid active staffCode -> APPROVED immediately, binds referredBySales* & assignedSales*,
 *       initializes portal_ctv_rewards/{uid} (0 pts, SILVER), creates portal_sales_rewards/sales_act_{uid}
 *       (amountVnd: 0, configured: false, status: 'PENDING_CONFIG'), syncs Custom Claims, sets 90-day tt_ctv_sess cookie
 *   (b) Empty staffCode -> PENDING_APPROVAL, clears any stale tt_ctv_sess cookie with Max-Age=0
 *   (c) Invalid or departed staffCode (e.g. DDOMICE) -> HTTP 400 INVALID_STAFF_CODE
 * - Idempotent retry for "Half-Registered Orphan CTV": NEVER overwrites existing referredBy* or points!
 */
import {
  SESSION_TTL_SEC,
  normalizeVnPhone,
  isValidVnPhone,
  verifyFirebaseIdTokenEdge,
  assertNotLoginLockedEdge,
  verifyHmacToken,
  timingSafeEqualStr,
  getCachedGoogleSaAccessToken,
  parseFirestoreDoc,
  toFirestoreValue,
  parseCtvCodesConfig,
  signHmacToken,
  buildSessionCookieHeader,
  isAllowedOrigin,
  jsonResponse
} from '../_lib/edgeAuth.js';
import {
  fsDocName,
  fsGetDoc,
  fsBatchGetDocs,
  fsRunQuery,
  runFirestoreTransaction
} from '../_lib/opsFirestore.js';
import {
  formatCanonicalCdkCode,
  isCanonicalCdkCode,
  evaluateLoyaltyAntiFraudQ1ToQ7,
  resolveTierForPointsV6813,
  DEFAULT_TIERS,
  TIER_ORDER_RANK
} from '../_lib/loyaltyCore.js';
import {
  OPS_COLLECTIONS,
  cleanOpsDocId,
  normalizeCanonicalStaffId,
  normalizeCustomerTypeV6812
} from '../_lib/opsSchema.js';
import {
  computeOtpTargetHash,
  lookupStaffCodeEdge,
  resolveOtpDataEnv
} from './ctv-otp.js';
import { scheduleCtvSheetMirror1to1 } from '../_lib/ctvSheetMirror.js';

function getOtpSecret(env) {
  return String(env?.OTP_HMAC_SECRET || env?.SESSION_HMAC_SECRET || env?.FB_SA_PRIVATE_KEY || '');
}

async function allocateCanonicalCtvCodeInTx(tx, env, dataEnv = 'global') {
  const counterId = `${dataEnv}_PROFILE_C`;
  const docName = fsDocName(env, OPS_COLLECTIONS.COUNTERS, counterId);
  const snap = await tx.batchGet([docName]);
  const cur = snap.get(docName)?.exists ? snap.get(docName).data : {};
  const startNum = Math.max(1, Number(cur.startNumber) || 1);
  const prevSeq = Number(cur.currentSeq);
  const nextSeq = Number.isFinite(prevSeq) && prevSeq >= startNum ? prevSeq + 1 : startNum;
  const nowIso = new Date().toISOString();
  tx.set(OPS_COLLECTIONS.COUNTERS, counterId, {
    counterId,
    dataEnv,
    prefix: 'PROFILE_C',
    startNumber: startNum,
    currentSeq: nextSeq,
    isLockedByAccountant: Boolean(cur.isLockedByAccountant),
    updatedAt: nowIso
  });
  return formatCanonicalCdkCode('ctv', nextSeq);
}

function collectLegacyCodes(existingList = [], candidateCode = '') {
  const out = [];
  const seen = new Set();
  for (const item of (Array.isArray(existingList) ? existingList : [])) {
    const clean = String(item || '').trim().toUpperCase();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  const cand = String(candidateCode || '').trim().toUpperCase();
  if (cand && !isCanonicalCdkCode(cand) && !seen.has(cand)) {
    seen.add(cand);
    out.push(cand);
  }
  return out;
}

function findOtherActiveCtvUidInPhoneIndex(phoneIdxDoc, currentUid) {
  if (!phoneIdxDoc || typeof phoneIdxDoc !== 'object') return '';
  if (phoneIdxDoc.active === false) return '';
  const st = String(phoneIdxDoc.status || 'ACTIVE').trim().toUpperCase();
  if (st === 'INACTIVE' || st === 'DELETED' || st === 'REJECTED') return '';
  const directUid = String(phoneIdxDoc.ctvUid || phoneIdxDoc.activeCtvUid || phoneIdxDoc.ownerUid || '').trim();
  if (directUid && directUid !== currentUid) return directUid;
  if (Array.isArray(phoneIdxDoc.profiles)) {
    for (const p of phoneIdxDoc.profiles) {
      if (!p || typeof p !== 'object' || p.active === false) continue;
      const pUid = String(p.ctvUid || p.uid || '').trim();
      if (pUid && pUid !== currentUid) return pUid;
    }
  }
  return '';
}

function buildUpdateMaskQuery(keys) {
  return keys.map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&');
}

function extractPhoneDigitsSimple(raw) {
  return normalizeVnPhone(raw || '').replace(/\D/g, '');
}

/**
 * v6.10.8 (T26-M01 & ST-01): Reconcile unverified CRM customer profiles on verified OTP registration.
 * - Exactly 1 unverified C/D profile -> link ctvUid, set verified=true, activationStatus=ACTIVATED,
 *   and atomically release unclaimed_loyalty__{dataEnv}__* exactly once (idempotent).
 * - >= 2 unverified C/D profiles (ST-01) -> immediately create official CUS_VERIFIED_{uid} so CTV logs in right away,
 *   preserve all unclaimed loyalty docs as PENDING_FOUNDER_MERGE_CLAIM, and queue high-priority
 *   CRM_MULTI_UNVERIFIED_CLAIM_CONFLICT ticket in ops_reconcile_review_queue for Founder (Zero-Leak to CTV).
 */
async function reconcileCrmUnverifiedOnOtpEdge({
  env,
  saToken,
  uid,
  email,
  fullName,
  normalizedPhone,
  resolvedCtvCode,
  legacyCustomerCodes,
  referredBySalesStaffId = '',
  assignedSalesStaffId = '',
  willApprove,
  crmDataEnv,
  nowIso,
  fetcher
}) {
  const phoneDigits = extractPhoneDigitsSimple(normalizedPhone);
  if (phoneDigits.length < 8) return { mode: 'NONE', customerId: '' };

  const v2IdxId = `phone_v2__${crmDataEnv}__${phoneDigits}`;
  const [v2Doc, custQuery] = await Promise.all([
    fsGetDoc(env, saToken, OPS_COLLECTIONS.LOOKUP_INDEX, v2IdxId, fetcher).catch(() => null),
    fsRunQuery(
      env,
      saToken,
      OPS_COLLECTIONS.CUSTOMERS,
      { fieldPath: 'phone', op: 'EQUAL', value: normalizedPhone, limit: 50, fallbackToBounded: false },
      fetcher
    ).catch(() => ({ docs: [] }))
  ]);

  const candIds = new Set();
  const v2Data = v2Doc?.data || null;
  if (v2Data && (!v2Data.dataEnv || v2Data.dataEnv === crmDataEnv)) {
    if (Array.isArray(v2Data.customerIds)) {
      for (const cid of v2Data.customerIds) if (cid) candIds.add(String(cid));
    }
    if (Array.isArray(v2Data.profiles)) {
      for (const p of v2Data.profiles) {
        if (p?.customerId) candIds.add(String(p.customerId));
      }
    }
  }
  const directDocsMap = new Map();
  for (const row of (custQuery?.docs || [])) {
    if (row?.id && row?.data) {
      candIds.add(row.id);
      directDocsMap.set(row.id, row.data);
    }
  }

  const verifiedSelfId = cleanOpsDocId(`CUS_VERIFIED_${uid}`, 64);
  candIds.delete(verifiedSelfId);

  if (candIds.size === 0) return { mode: 'NONE', customerId: '' };

  const missingToFetch = Array.from(candIds).filter((cid) => !directDocsMap.has(cid));
  if (missingToFetch.length > 0) {
    const names = missingToFetch.map((cid) => fsDocName(env, OPS_COLLECTIONS.CUSTOMERS, cid));
    const snap = await fsBatchGetDocs(env, saToken, names, null, fetcher).catch(() => new Map());
    for (const cid of missingToFetch) {
      const hit = snap.get(fsDocName(env, OPS_COLLECTIONS.CUSTOMERS, cid));
      if (hit?.exists && hit.data) directDocsMap.set(cid, hit.data);
    }
  }

  const unverifiedCandidates = [];
  for (const cid of candIds) {
    const d = directDocsMap.get(cid);
    if (!d || d.active === false) continue;
    const recEnv = d.dataEnv === 'live' ? 'live' : (d.dataEnv === 'pilot' ? 'pilot' : crmDataEnv);
    if (recEnv !== crmDataEnv) continue;
    if (d.verified === true || String(d.ctvUid || '').trim()) continue;
    const cType = normalizeCustomerTypeV6812(d.customerType);
    if (cType !== 'CTV' && cType !== 'AGENCY') continue;

    const phonesMatch = extractPhoneDigitsSimple(d.phone) === phoneDigits
      || (Array.isArray(d.phones) && d.phones.some((p) => extractPhoneDigitsSimple(typeof p === 'string' ? p : (p?.raw || p?.digits || '')) === phoneDigits));
    if (!phonesMatch) continue;
    unverifiedCandidates.push({ customerId: d.customerId || cid, data: d });
  }

  if (unverifiedCandidates.length === 0) {
    return { mode: 'NONE', customerId: '' };
  }

  // Locate matching unclaimed_loyalty__{crmDataEnv}__* docs (single-field query, 0 composite index)
  const unclaimedQ = await fsRunQuery(
    env,
    saToken,
    OPS_COLLECTIONS.LOOKUP_INDEX,
    { fieldPath: 'kind', op: 'EQUAL', value: 'unclaimed_loyalty', limit: 200, fallbackToBounded: false },
    fetcher
  ).catch(() => ({ docs: [] }));

  const candIdSet = new Set(unverifiedCandidates.map((c) => c.customerId));
  const candCodeSet = new Set(
    unverifiedCandidates
      .flatMap((c) => [c.data.profileCode, c.data.customerCode])
      .map((x) => String(x || '').trim().toUpperCase())
      .filter(Boolean)
  );
  const matchedUnclaimed = [];
  for (const row of (unclaimedQ?.docs || [])) {
    const u = row?.data || {};
    if (!row?.id || !String(row.id).startsWith(`unclaimed_loyalty__${crmDataEnv}__`)) continue;
    if ((u.dataEnv === 'live' ? 'live' : 'pilot') !== crmDataEnv) continue;
    const st = String(u.status || '').trim().toUpperCase();
    if (st !== 'PENDING_CTV_ACTIVATION' && st !== 'PENDING_FOUNDER_MERGE_CLAIM') continue;
    const phoneHit = extractPhoneDigitsSimple(u.ctvPhone || '') === phoneDigits;
    const codeHit = Boolean(u.ctvCode && candCodeSet.has(String(u.ctvCode).trim().toUpperCase()));
    const custHit = Boolean(u.customerId && candIdSet.has(String(u.customerId)));
    if (phoneHit || codeHit || custHit) {
      matchedUnclaimed.push({ id: row.id, data: u });
    }
  }

  // CASE A: Exactly 1 unverified C/D profile -> direct verified link + atomic 1-time unclaimed loyalty release
  if (unverifiedCandidates.length === 1) {
    const target = unverifiedCandidates[0];
    const targetCid = target.customerId;
    const targetActivation = willApprove ? 'ACTIVATED' : 'PENDING_ACTIVATION';

    const txRes = await runFirestoreTransaction(env, saToken, async (tx) => {
      const custName = fsDocName(env, OPS_COLLECTIONS.CUSTOMERS, targetCid);
      const v2Name = fsDocName(env, OPS_COLLECTIONS.LOOKUP_INDEX, v2IdxId);
      const rewardDocId = crmDataEnv === 'pilot' ? `pilot__${uid}` : uid;
      const rwName = fsDocName(env, 'portal_ctv_rewards', rewardDocId);
      const unclReads = matchedUnclaimed.map((u) => {
        const ledgerId = cleanOpsDocId(crmDataEnv === 'pilot' ? `pilot__claim_${u.id}` : `claim_${u.id}`, 128);
        return {
          uId: u.id,
          uName: fsDocName(env, OPS_COLLECTIONS.LOOKUP_INDEX, u.id),
          ledgerId,
          ledgerName: fsDocName(env, 'portal_loyalty_ledger', ledgerId)
        };
      });
      const snap = await tx.batchGet([
        custName,
        v2Name,
        rwName,
        ...unclReads.map((x) => x.uName),
        ...unclReads.map((x) => x.ledgerName)
      ]);

      const curCust = snap.get(custName)?.data || target.data;
      const curPhones = Array.isArray(curCust.phones) && curCust.phones.length
        ? curCust.phones.map((p) => {
            const pDig = extractPhoneDigitsSimple(typeof p === 'string' ? p : (p?.raw || p?.digits || ''));
            if (pDig === phoneDigits) {
              return {
                ...(typeof p === 'object' ? p : {}),
                digits: phoneDigits,
                raw: normalizedPhone,
                verified: true,
                verifiedAt: nowIso
              };
            }
            return p;
          })
        : [{ digits: phoneDigits, raw: normalizedPhone, verified: true, addedAt: nowIso }];

      const custRefStaffId = normalizeCanonicalStaffId(curCust.referredBySalesStaffId || '') || normalizeCanonicalStaffId(referredBySalesStaffId || '');
      const custAssignedStaffId = normalizeCanonicalStaffId(curCust.assignedSalesStaffId || '') || normalizeCanonicalStaffId(assignedSalesStaffId || '') || custRefStaffId;
      const updatedCust = {
        ...curCust,
        customerId: targetCid,
        ctvUid: uid,
        ctvName: fullName,
        officialName: fullName,
        defaultGuestRepName: fullName,
        email: curCust.email || email,
        phone: normalizedPhone,
        phones: curPhones,
        ...(custRefStaffId ? { referredBySalesStaffId: custRefStaffId } : {}),
        ...(custAssignedStaffId ? { assignedSalesStaffId: custAssignedStaffId } : {}),
        verified: true,
        activationStatus: targetActivation,
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.CUSTOMERS, targetCid, updatedCust);

      const curV2 = snap.get(v2Name)?.data || {};
      const prevV2Profiles = Array.isArray(curV2.profiles) ? curV2.profiles : [];
      const nextV2Profiles = [
        ...prevV2Profiles.filter((p) => p && p.customerId !== targetCid),
        {
          customerId: targetCid,
          profileCode: updatedCust.profileCode || resolvedCtvCode || '',
          customerType: normalizeCustomerTypeV6812(updatedCust.customerType),
          ctvUid: uid,
          verified: true,
          activationStatus: targetActivation,
          updatedAt: nowIso
        }
      ];
      tx.set(OPS_COLLECTIONS.LOOKUP_INDEX, v2IdxId, {
        ...curV2,
        indexId: v2IdxId,
        kind: 'phone_v2',
        dataEnv: crmDataEnv,
        digits: phoneDigits,
        phone: normalizedPhone,
        verifiedCustomerId: targetCid,
        verifiedCtvUid: uid,
        customerIds: Array.from(new Set(nextV2Profiles.map((p) => p.customerId))),
        profiles: nextV2Profiles,
        updatedAt: nowIso
      });

      const curRw = snap.get(rwName)?.data || {
        uid,
        ctvUid: uid,
        email,
        fullName,
        usablePoints: 0,
        tierPoints: 0,
        pointDebt: 0,
        verifiedNights: 0,
        totalRoomNights: 0,
        completedOrdersCount: 0,
        lifetimeEarnedPoints: 0,
        lifetimeReversedPoints: 0,
        tierKey: 'SILVER',
        tierLabel: 'Hạng Bạc',
        createdAt: nowIso
      };
      let usablePoints = Math.max(0, Number(curRw.usablePoints) || 0);
      let tierPoints = Math.max(0, Number(curRw.tierPoints) || 0);
      let verifiedNights = Math.max(0, Number(curRw.verifiedNights ?? curRw.totalRoomNights) || 0);
      let completedOrdersCount = Math.max(0, Number(curRw.completedOrdersCount) || 0);
      let lifetimeEarnedPoints = Math.max(0, Number(curRw.lifetimeEarnedPoints) || 0);
      let claimedCount = 0;
      let claimedUsable = 0;

      for (const item of unclReads) {
        const uSnap = snap.get(item.uName);
        if (!uSnap?.exists || !uSnap.data) continue;
        if (String(uSnap.data.status || '').toUpperCase() !== 'PENDING_CTV_ACTIVATION') continue;
        if (snap.get(item.ledgerName)?.exists) continue; // Idempotent 1-time credit

        const uData = uSnap.data;
        const addUsable = Math.max(0, Math.round(Number(uData.usablePoints) || 0));
        const addTier = Math.max(0, Math.round(Number(uData.tierPoints ?? addUsable) || 0));
        const addNights = Math.max(0, Math.floor(Number(uData.verifiedRoomNights) || 0));

        usablePoints += addUsable;
        tierPoints += addTier;
        lifetimeEarnedPoints += addUsable;
        verifiedNights += addNights;
        completedOrdersCount += 1;
        claimedCount += 1;
        claimedUsable += addUsable;

        tx.set('portal_loyalty_ledger', item.ledgerId, {
          entryId: item.ledgerId,
          ctvUid: uid,
          dataEnv: crmDataEnv,
          orderCode: uData.orderCode || '',
          canonicalLoyaltyKey: uData.canonicalLoyaltyKey || '',
          type: 'UNCLAIMED_OTP_RELEASE',
          roomNights: addNights,
          pointsDelta: addUsable,
          tierPointsDelta: addTier,
          sourceUnclaimedDocId: item.uId,
          createdAt: nowIso
        });
        tx.set(OPS_COLLECTIONS.LOOKUP_INDEX, item.uId, {
          ...uData,
          status: 'CLAIMED',
          claimedByUid: uid,
          claimedCustomerId: targetCid,
          claimedLedgerEntryId: item.ledgerId,
          claimedAt: nowIso,
          updatedAt: nowIso
        });
      }

      if (claimedCount > 0) {
        const prevFloor = String(curRw.recognizedMinTierKey || curRw.tierKey || '').toUpperCase();
        const tier = resolveTierForPointsV6813(tierPoints, DEFAULT_TIERS, { recognizedMinTierKey: prevFloor });
        const nextFloor = (TIER_ORDER_RANK[tier.key] || 1) >= (TIER_ORDER_RANK[prevFloor] || 1) ? tier.key : prevFloor;
        tx.set('portal_ctv_rewards', rewardDocId, {
          ...curRw,
          uid,
          ctvUid: uid,
          dataEnv: crmDataEnv,
          email: curRw.email || email,
          fullName: curRw.fullName || fullName,
          usablePoints,
          tierPoints,
          verifiedNights,
          totalRoomNights: verifiedNights,
          completedOrdersCount,
          lifetimeEarnedPoints,
          tierKey: tier.key,
          tierLabel: tier.label,
          recognizedMinTierKey: nextFloor,
          updatedAt: nowIso
        });
      }

      return { claimedCount, claimedUsable };
    }, { fetcher });

    return {
      mode: 'SINGLE_UNVERIFIED_CLAIMED',
      customerId: targetCid,
      claimedLoyaltyCount: txRes.claimedCount,
      claimedUsablePoints: txRes.claimedUsable
    };
  }

  // CASE B (ST-01): >= 2 unverified C/D profiles ->
  // Create official CUS_VERIFIED_{uid} immediately for CTV login,
  // preserve all unclaimed points with status='PENDING_FOUNDER_MERGE_CLAIM',
  // and queue CRM_MULTI_UNVERIFIED_CLAIM_CONFLICT ticket for Founder (Zero-Leak to CTV!).
  const ticketId = cleanOpsDocId(`crm_st01_${crmDataEnv}_${phoneDigits}_${uid}`, 96);
  const targetActivation = willApprove ? 'ACTIVATED' : 'PENDING_ACTIVATION';
  const unverifiedIds = unverifiedCandidates.map((c) => c.customerId);

  await runFirestoreTransaction(env, saToken, async (tx) => {
    const verCustName = fsDocName(env, OPS_COLLECTIONS.CUSTOMERS, verifiedSelfId);
    const v2Name = fsDocName(env, OPS_COLLECTIONS.LOOKUP_INDEX, v2IdxId);
    const unclNames = matchedUnclaimed.map((u) => fsDocName(env, OPS_COLLECTIONS.LOOKUP_INDEX, u.id));
    const snap = await tx.batchGet([verCustName, v2Name, ...unclNames]);
    const prevVer = snap.get(verCustName)?.data || null;

    const verRefStaffId = normalizeCanonicalStaffId(prevVer?.referredBySalesStaffId || '') || normalizeCanonicalStaffId(referredBySalesStaffId || '');
    const verAssignedStaffId = normalizeCanonicalStaffId(prevVer?.assignedSalesStaffId || '') || normalizeCanonicalStaffId(assignedSalesStaffId || '') || verRefStaffId;
    const officialVerifiedDoc = {
      ...(prevVer || {}),
      customerId: verifiedSelfId,
      profileCode: resolvedCtvCode || prevVer?.profileCode || '',
      customerCode: resolvedCtvCode || prevVer?.customerCode || '',
      legacyCustomerCodes: Array.isArray(legacyCustomerCodes) ? legacyCustomerCodes : [],
      dataEnv: crmDataEnv,
      customerType: 'CTV',
      officialName: fullName,
      defaultGuestRepName: fullName,
      ctvUid: uid,
      ctvName: fullName,
      phone: normalizedPhone,
      phones: [{ digits: phoneDigits, raw: normalizedPhone, verified: true, addedBySalesEmail: 'system:otp', addedAt: nowIso }],
      email,
      ...(verRefStaffId ? { referredBySalesStaffId: verRefStaffId } : {}),
      ...(verAssignedStaffId ? { assignedSalesStaffId: verAssignedStaffId } : {}),
      verified: true,
      activationStatus: targetActivation,
      active: true,
      createdBy: prevVer?.createdBy || 'system:ctv_register',
      createdAt: prevVer?.createdAt || nowIso,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.CUSTOMERS, verifiedSelfId, officialVerifiedDoc);

    const curV2 = snap.get(v2Name)?.data || {};
    const prevV2Profiles = Array.isArray(curV2.profiles) ? curV2.profiles : [];
    const nextV2Profiles = [
      ...prevV2Profiles.filter((p) => p && p.customerId !== verifiedSelfId),
      {
        customerId: verifiedSelfId,
        profileCode: officialVerifiedDoc.profileCode,
        customerType: 'CTV',
        ctvUid: uid,
        verified: true,
        activationStatus: targetActivation,
        updatedAt: nowIso
      }
    ];
    tx.set(OPS_COLLECTIONS.LOOKUP_INDEX, v2IdxId, {
      ...curV2,
      indexId: v2IdxId,
      kind: 'phone_v2',
      dataEnv: crmDataEnv,
      digits: phoneDigits,
      phone: normalizedPhone,
      verifiedCustomerId: verifiedSelfId,
      verifiedCtvUid: uid,
      customerIds: Array.from(new Set([...nextV2Profiles.map((p) => p.customerId), ...unverifiedIds])),
      profiles: nextV2Profiles,
      updatedAt: nowIso
    });

    const preservedUnclaimedIds = [];
    for (const u of matchedUnclaimed) {
      const uSnap = snap.get(fsDocName(env, OPS_COLLECTIONS.LOOKUP_INDEX, u.id));
      if (!uSnap?.exists || !uSnap.data) continue;
      if (String(uSnap.data.status || '').toUpperCase() === 'CLAIMED') continue;
      preservedUnclaimedIds.push(u.id);
      tx.set(OPS_COLLECTIONS.LOOKUP_INDEX, u.id, {
        ...uSnap.data,
        status: 'PENDING_FOUNDER_MERGE_CLAIM',
        conflictCtvUid: uid,
        conflictVerifiedCustomerId: verifiedSelfId,
        conflictTicketId: ticketId,
        updatedAt: nowIso
      });
    }

    tx.set(OPS_COLLECTIONS.RECONCILE_REVIEW_QUEUE, ticketId, {
      id: ticketId,
      dataEnv: crmDataEnv,
      type: 'CRM_MULTI_UNVERIFIED_CLAIM_CONFLICT',
      status: 'OPEN',
      priority: 'HIGH',
      targetRole: 'founder',
      phoneDigits,
      phone: normalizedPhone,
      verifiedCustomerId: verifiedSelfId,
      ctvUid: uid,
      ctvCode: resolvedCtvCode || '',
      unverifiedCustomerIds: unverifiedIds,
      pendingUnclaimedDocIds: preservedUnclaimedIds,
      createdAt: nowIso,
      updatedAt: nowIso
    });
  }, { fetcher });

  return {
    mode: 'MULTI_UNVERIFIED_ST01_QUEUED',
    customerId: verifiedSelfId
  };
}

function toFsDocBody(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) fields[k] = toFirestoreValue(v);
  }
  return { fields };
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
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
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

  // 1. Verify Firebase ID Token (RS256)
  const authHdr = request.headers.get('Authorization') || '';
  const idToken = authHdr.startsWith('Bearer ') ? authHdr.slice(7).trim() : '';
  if (!idToken) {
    return jsonResponse({ ok: false, error: 'AUTH_REQUIRED' }, 401);
  }

  const projectId = String(env?.FB_PROJECT_ID || env?.FIREBASE_PROJECT_ID || 'timestravelctv');
  const verified = await verifyFirebaseIdTokenEdge(idToken, projectId, fetcher);
  if (!verified || !verified.uid || !verified.email) {
    return jsonResponse({ ok: false, error: 'INVALID_ID_TOKEN' }, 401);
  }

  const uid = String(verified.uid).trim();
  const email = String(verified.email).trim().toLowerCase();
  if (body.email && String(body.email).trim().toLowerCase() !== email) {
    return jsonResponse({ ok: false, error: 'EMAIL_MISMATCH', message: 'Email đăng ký không khớp tài khoản đăng nhập.' }, 403);
  }

  const lockCheck = await assertNotLoginLockedEdge(
    env,
    { email, uid, iatSec: verified.iat, bypassCache: true, failClosed: true },
    fetcher
  );
  if (lockCheck.unavailable) {
    return jsonResponse(
      { ok: false, error: 'AUTH_LOCK_CHECK_UNAVAILABLE', message: lockCheck.reason },
      503
    );
  }
  if (lockCheck.locked) {
    return jsonResponse(
      { ok: false, error: 'ACCOUNT_LOGIN_LOCKED', message: lockCheck.reason },
      403,
      { 'Set-Cookie': lockCheck.clearCookieHeader }
    );
  }

  // 2. Verify OTP proof token or fallback token
  const otpSecret = getOtpSecret(env);
  if (!otpSecret) {
    return jsonResponse({ ok: false, error: 'OTP_SECRET_NOT_CONFIGURED' }, 503);
  }
  const nowMs = Number(context.nowMs || Date.now());
  const nowSec = Math.floor(nowMs / 1000);
  const nowIso = new Date(nowMs).toISOString();

  const rawProofToken = String(body.otpProofToken || body.fallbackToken || '').trim();
  const proof = rawProofToken ? await verifyHmacToken(rawProofToken, otpSecret, nowSec) : null;
  const isOtpProof = Boolean(proof && proof.typ === 'otp_proof' && proof.verified === true);
  const isFallbackProof = Boolean(proof && proof.typ === 'otp_fallback' && proof.manualVerify === true);
  if (!isOtpProof && !isFallbackProof) {
    return jsonResponse(
      { ok: false, error: 'OTP_PROOF_REQUIRED', message: 'Phiên xác thực OTP không hợp lệ hoặc đã hết hạn.' },
      401
    );
  }

  const phone = normalizeVnPhone(body.phone || proof.phone || '');
  if (!isValidVnPhone(phone)) {
    return jsonResponse({ ok: false, error: 'INVALID_PHONE', message: 'Số điện thoại Việt Nam không hợp lệ.' }, 400);
  }

  const expectedTargetHash = await computeOtpTargetHash(email, phone);
  if (!timingSafeEqualStr(String(proof.targetHash || ''), expectedTargetHash)) {
    return jsonResponse(
      { ok: false, error: 'OTP_TARGET_MISMATCH', message: 'Email hoặc SĐT không khớp với mã OTP đã xác thực.' },
      401
    );
  }

  const rawProofChannel = String(proof.channel || 'zalo').trim().toLowerCase();
  const rawProofDelivery = String(proof.deliveryMode || '').trim().toUpperCase();
  const otpVerificationOrigin = String(
    proof.otpVerificationOrigin
    || (rawProofChannel === 'zalo_pilot_sim' || rawProofDelivery === 'PILOT_SIMULATED'
      ? 'zalo_pilot_sim'
      : (rawProofChannel === 'zalo' ? 'zalo_zns_live' : 'email_otp'))
  ).trim();

  // Fail-Closed on Live (#9.3): NEVER allow a Pilot-simulated OTP proof to register/approve on Live!
  const regDataEnv = resolveOtpDataEnv(request, env);
  if (regDataEnv === 'live' && otpVerificationOrigin === 'zalo_pilot_sim') {
    return jsonResponse(
      {
        ok: false,
        error: 'ZALO_ZNS_NOT_CONFIGURED_ON_LIVE',
        pilotSimBannedOnLive: true,
        message: 'Chưa cấu hình token Zalo ZNS trên Live — không thể gửi OTP thật'
      },
      503
    );
  }

  const fullName = String(body.fullName || '').trim() || email.split('@')[0];
  const area = String(body.area || '').trim().slice(0, 120);

  // 3. Validate optional staffCode (Branch c: non-empty invalid/departed -> 400 INVALID_STAFF_CODE)
  const hasExplicitStaffCode = Object.prototype.hasOwnProperty.call(body, 'staffCode');
  const rawStaffCode = hasExplicitStaffCode
    ? body.staffCode
    : (Object.prototype.hasOwnProperty.call(body, 'inviteCode') ? body.inviteCode : (proof.staffCode || ''));

  const staffLookup = await lookupStaffCodeEdge(rawStaffCode, env, fetcher);
  if (!staffLookup.valid) {
    return jsonResponse(
      {
        ok: false,
        error: staffLookup.error || 'INVALID_STAFF_CODE',
        reason: staffLookup.reason || 'INVALID_STAFF_CODE',
        message: staffLookup.message || 'Mã nhân viên không hợp lệ.'
      },
      400
    );
  }

  if (!env?.FB_SA_CLIENT_EMAIL || !env?.FB_SA_PRIVATE_KEY) {
    return jsonResponse({ ok: false, error: 'EDGE_SA_NOT_CONFIGURED' }, 503);
  }

  const fsBase = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;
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

  // 4. Read existing portal_ctv_accounts/{uid}, phone lookup index (Q1) & referring staff profile (Q3)
  let existingAccount = null;
  try {
    const getAccRes = await fetcher(`${fsBase}/portal_ctv_accounts/${encodeURIComponent(uid)}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${saToken}` }
    });
    if (getAccRes.ok) {
      existingAccount = parseFirestoreDoc(await getAccRes.json().catch(() => null));
    } else if (getAccRes.status !== 404) {
      return jsonResponse({ ok: false, error: 'UPSTREAM_READ_FAILED', upstreamStatus: getAccRes.status }, 503);
    }
  } catch {
    return jsonResponse({ ok: false, error: 'UPSTREAM_READ_FAILED' }, 503);
  }

  const isIdempotentRetry = Boolean(existingAccount);
  const existingApproved = String(existingAccount?.approvalStatus || '').trim().toUpperCase() === 'APPROVED';
  const matchedStaff = staffLookup.staff || null;
  const hasValidStaff = Boolean(staffLookup.code && (staffLookup.kind === 'STAFF_CODE' || staffLookup.kind === 'PERSONAL_INVITE'));

  // Never overwrite existing referredBy* / assignedSales* fields (including fixed NVxxx staffId) of an existing CTV!
  const existingRefCode = String(existingAccount?.referredByStaffCode || existingAccount?.referredBySalesCode || '').trim();
  const existingRefEmail = String(existingAccount?.referredByEmail || existingAccount?.referredBySalesEmail || '').trim().toLowerCase();
  const existingRefName = String(existingAccount?.referredBySalesName || '').trim();
  const existingRefStaffId = normalizeCanonicalStaffId(
    existingAccount?.referredBySalesStaffId || existingAccount?.referredByStaffId || ''
  );
  const existingAssignedEmail = String(existingAccount?.assignedSalesEmail || '').trim().toLowerCase();
  const existingAssignedName = String(existingAccount?.assignedSalesName || '').trim();
  const existingAssignedCode = String(existingAccount?.assignedSalesCode || '').trim();
  const existingAssignedStaffId = normalizeCanonicalStaffId(
    existingAccount?.assignedSalesStaffId || existingAccount?.salesStaffId || ''
  );

  const resolvedRefCode = existingRefCode || (hasValidStaff ? staffLookup.code : '');
  const resolvedRefEmail = existingRefEmail || (matchedStaff?.email ? String(matchedStaff.email).toLowerCase() : '');
  const resolvedRefName = existingRefName || (matchedStaff?.name || '');
  let resolvedRefStaffId = existingRefStaffId || normalizeCanonicalStaffId(
    matchedStaff?.staffId || staffLookup.assignedSalesStaffId || ''
  );
  const resolvedAssignedCode = existingAssignedCode || resolvedRefCode;
  const resolvedAssignedEmail = existingAssignedEmail || resolvedRefEmail;
  const resolvedAssignedName = existingAssignedName || resolvedRefName;

  // 4b. Q3 Anti-Fraud Guard + hydrate staffId from portal_admins/{resolvedRefEmail} when matchedStaff lacks staffId
  let staffAdminDoc = null;
  if ((hasValidStaff || !resolvedRefStaffId) && resolvedRefEmail) {
    try {
      const stRes = await fetcher(`${fsBase}/portal_admins/${encodeURIComponent(resolvedRefEmail)}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${saToken}` }
      });
      if (stRes.ok) {
        staffAdminDoc = parseFirestoreDoc(await stRes.json().catch(() => null));
      }
    } catch {
      staffAdminDoc = null;
    }
    if (!resolvedRefStaffId && staffAdminDoc) {
      resolvedRefStaffId = normalizeCanonicalStaffId(staffAdminDoc.staffId || '');
    }
    if (hasValidStaff) {
      const staffPhoneCandidates = [
        matchedStaff?.phone,
        staffAdminDoc?.phone,
        staffAdminDoc?.phoneNumber,
        staffAdminDoc?.mobile,
        staffAdminDoc?.zaloPhone
      ]
        .map((p) => normalizeVnPhone(p || ''))
        .filter((p) => isValidVnPhone(p));
      const isSelfRefEmail = Boolean(email && resolvedRefEmail && email === resolvedRefEmail);
      const isSelfRefPhone = Boolean(phone && staffPhoneCandidates.includes(phone));
      if (isSelfRefEmail || isSelfRefPhone) {
        const q3Eval = evaluateLoyaltyAntiFraudQ1ToQ7({ isSelfReferral: true });
        return jsonResponse(
          {
            ok: false,
            error: 'Q3_SELF_REFERRAL_BLOCKED',
            violations: q3Eval.violations,
            referralEligibleForSalesPoint: false,
            message: 'Không thể tự giới thiệu bằng email hoặc số điện thoại của chính nhân viên.'
          },
          403
        );
      }
    }
  }
  const resolvedAssignedStaffId = existingAssignedStaffId || resolvedRefStaffId;

  // 4c. Q1 Anti-Fraud Guard: Unique verified phone via ops_lookup_index/phone__{normalizedPhone}
  const normalizedPhone = normalizeVnPhone(existingAccount?.phone || phone);
  const phoneLookupId = `phone__${normalizedPhone}`;
  let existingPhoneIdx = null;
  try {
    const phRes = await fetcher(
      `${fsBase}/${OPS_COLLECTIONS.LOOKUP_INDEX}/${encodeURIComponent(phoneLookupId)}`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${saToken}` }
      }
    );
    if (phRes.ok) {
      existingPhoneIdx = parseFirestoreDoc(await phRes.json().catch(() => null));
    }
  } catch {
    existingPhoneIdx = null;
  }

  // Also catch Q3 if the phone index itself belongs to the referring staff
  if (hasValidStaff && resolvedRefEmail && existingPhoneIdx) {
    const idxStaffEmail = String(existingPhoneIdx.staffEmail || '').trim().toLowerCase();
    if (idxStaffEmail && idxStaffEmail === resolvedRefEmail) {
      const q3Eval = evaluateLoyaltyAntiFraudQ1ToQ7({ isSelfReferral: true });
      return jsonResponse(
        {
          ok: false,
          error: 'Q3_SELF_REFERRAL_BLOCKED',
          violations: q3Eval.violations,
          referralEligibleForSalesPoint: false,
          message: 'Không thể tự giới thiệu bằng số điện thoại của chính nhân viên.'
        },
        403
      );
    }
  }

  const otherActiveCtvUid = findOtherActiveCtvUidInPhoneIndex(existingPhoneIdx, uid);
  if (otherActiveCtvUid) {
    const q1Eval = evaluateLoyaltyAntiFraudQ1ToQ7({ duplicatePhone: true });
    const prevAttempts = Array.isArray(existingPhoneIdx?.duplicateAttemptUids)
      ? existingPhoneIdx.duplicateAttemptUids.map((x) => String(x || '').trim()).filter(Boolean)
      : [];
    const nextAttempts = prevAttempts.includes(uid) ? prevAttempts : [...prevAttempts, uid].slice(0, 20);
    const quarantinePatch = {
      quarantineStatus: 'DUPLICATE_PHONE_REVIEW',
      quarantineReason: 'DUPLICATE_PHONE',
      duplicateAttemptUids: nextAttempts,
      updatedAt: nowIso
    };
    const qMask = buildUpdateMaskQuery(Object.keys(quarantinePatch));
    await fetcher(
      `${fsBase}/${OPS_COLLECTIONS.LOOKUP_INDEX}/${encodeURIComponent(phoneLookupId)}?${qMask}`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${saToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(toFsDocBody(quarantinePatch))
      }
    ).catch(() => null);

    return jsonResponse(
      {
        ok: false,
        error: 'DUPLICATE_PHONE_BLOCKED',
        quarantineStatus: 'DUPLICATE_PHONE_REVIEW',
        quarantineReason: 'DUPLICATE_PHONE',
        violations: q1Eval.violations,
        existingCtvUid: otherActiveCtvUid,
        referralEligibleForSalesPoint: false,
        message: 'Số điện thoại này đã được đăng ký cho một tài khoản CTV khác. Hồ sơ đã được đánh dấu kiểm tra trùng lặp và không cộng điểm giới thiệu.'
      },
      409
    );
  }

  const isPhoneVerified = Boolean(
    existingAccount?.otpVerified === true
    || String(existingAccount?.phoneVerificationStatus || '').trim().toUpperCase() === 'VERIFIED'
    || isOtpProof
  );
  const phoneVerificationStatus = isPhoneVerified ? 'VERIFIED' : 'PENDING_PHONE_VERIFY';
  const willApprove = existingApproved || (hasValidStaff && isPhoneVerified);
  const approvalStatus = willApprove ? 'APPROVED' : 'PENDING_APPROVAL';
  const adminQueueStatus = willApprove ? 'APPROVED' : 'PENDING_ADMIN_APPROVAL';
  const routingQueue = willApprove ? 'DIRECT_APPROVED' : 'ADMIN_APPROVAL_QUEUE';
  const ctvApproved = willApprove;
  const effectiveStaffCode = String(existingAccount?.staffCode || resolvedRefCode || '');

  // Detect & strictly preserve any legacy pre-OTP profile history (NEVER overwrite or delete!)
  const hasLegacyPreOtpHistory = Boolean(
    existingAccount
    && (
      existingAccount.legacyPreOtp === true
      || existingAccount.migratedFromLegacy === true
      || String(existingAccount.profileType || '').toUpperCase() === 'LEGACY_PRE_OTP_HISTORY'
      || (existingApproved && existingAccount.otpVerified !== true && !existingAccount.otpChallengeId)
    )
  );
  const autoApprovedByReferral = Boolean(
    existingAccount?.autoApprovedByReferral === true
    || existingAccount?.autoApprovedByStaffCode === true
    || (hasValidStaff && isPhoneVerified)
  );
  const resolvedProfileType = hasLegacyPreOtpHistory && existingAccount?.otpVerified !== true && !isOtpProof
    ? 'LEGACY_PRE_OTP_HISTORY'
    : (autoApprovedByReferral && willApprove
      ? 'AUTO_APPROVED_REFERRAL'
      : (!willApprove && isPhoneVerified
        ? 'PENDING_APPROVAL_WITH_OTP'
        : (isPhoneVerified ? 'OTP_REGISTERED' : String(existingAccount?.profileType || 'PENDING_OTP'))));
  const resolvedOtpOrigin = String(
    existingAccount?.otpVerificationOrigin
    || (isOtpProof ? otpVerificationOrigin : (hasLegacyPreOtpHistory ? 'legacy_pre_otp' : otpVerificationOrigin))
  );

  // Q2 Anti-Fraud Guard: referralEligibleForSalesPoint is ONLY true after verified OTP + approval + valid staff referral
  const q2Eval = evaluateLoyaltyAntiFraudQ1ToQ7({
    duplicatePhone: false,
    otpVerified: isPhoneVerified,
    ctvApproved,
    isSelfReferral: false
  });
  const referralEligibleForSalesPoint = Boolean(
    hasValidStaff && resolvedRefCode && resolvedRefEmail && isPhoneVerified && willApprove && q2Eval.ok
  );

  // Allocate canonical atomic C0001..C9999 -> C10000 code while preserving any legacy CTV code in legacyCustomerCodes[]
  const existingCodeRaw = String(existingAccount?.profileCode || existingAccount?.ctvCode || '').trim().toUpperCase();
  const legacyCustomerCodes = collectLegacyCodes(existingAccount?.legacyCustomerCodes, existingCodeRaw);
  let resolvedCtvCode = isCanonicalCdkCode(existingCodeRaw) ? existingCodeRaw : '';
  if (!resolvedCtvCode) {
    try {
      resolvedCtvCode = await runFirestoreTransaction(
        env,
        saToken,
        async (tx) => allocateCanonicalCtvCodeInTx(tx, env, 'global'),
        { fetcher }
      );
    } catch {
      resolvedCtvCode = '';
    }
  }

  const accountDoc = {
    uid,
    ...(resolvedCtvCode ? { ctvCode: resolvedCtvCode, profileCode: resolvedCtvCode, customerCode: resolvedCtvCode } : {}),
    legacyCustomerCodes,
    email,
    fullName: existingAccount?.fullName || fullName,
    phone: existingAccount?.phone || phone,
    area: existingAccount?.area || area,
    staffCode: effectiveStaffCode,
    salesCode: effectiveStaffCode,
    inviteCode: effectiveStaffCode,
    referralCode: effectiveStaffCode,
    approvalStatus,
    adminQueueStatus,
    routingQueue,
    ctvApproved,
    phoneVerificationStatus,
    profileType: resolvedProfileType,
    otpVerificationOrigin: resolvedOtpOrigin,
    autoApprovedByReferral,
    autoApprovedByStaffCode: existingAccount?.autoApprovedByStaffCode === true || (hasValidStaff && isPhoneVerified),
    ...(hasLegacyPreOtpHistory ? {
      legacyPreOtp: existingAccount?.legacyPreOtp === true,
      migratedFromLegacy: existingAccount?.migratedFromLegacy === true,
      legacyHistoryPreserved: true,
      ...(existingAccount?.legacyHistory !== undefined ? { legacyHistory: existingAccount.legacyHistory } : {}),
      ...(existingAccount?.legacyApprovedAt ? { legacyApprovedAt: existingAccount.legacyApprovedAt } : {}),
      ...(existingAccount?.legacySource ? { legacySource: existingAccount.legacySource } : {})
    } : {}),
    referredByStaffCode: resolvedRefCode,
    referredByEmail: resolvedRefEmail,
    referredBySalesCode: resolvedRefCode,
    referredBySalesEmail: resolvedRefEmail,
    referredBySalesName: resolvedRefName,
    referredBySalesStaffId: resolvedRefStaffId,
    assignedSalesCode: resolvedAssignedCode,
    assignedSalesEmail: resolvedAssignedEmail,
    assignedSalesName: resolvedAssignedName,
    assignedSalesStaffId: resolvedAssignedStaffId,
    referralEligibleForSalesPoint,
    otpVerified: isPhoneVerified,
    otpChannel: String(existingAccount?.otpChannel || proof.channel || 'zalo'),
    otpFallbackManual: Boolean(isFallbackProof && !isOtpProof),
    approvedBy: willApprove ? String(existingAccount?.approvedBy || 'AUTO_STAFF_CODE') : '',
    approvedAt: willApprove ? String(existingAccount?.approvedAt || nowIso) : '',
    isTestCtvAdmin: existingAccount?.isTestCtvAdmin === true,
    createdAt: String(existingAccount?.createdAt || nowIso),
    updatedAt: nowIso
  };

  // 5. Write portal_ctv_accounts/{uid} with updateMask (Zero-Wipe)
  const accMask = buildUpdateMaskQuery(Object.keys(accountDoc));
  let accWriteRes;
  try {
    accWriteRes = await fetcher(`${fsBase}/portal_ctv_accounts/${encodeURIComponent(uid)}?${accMask}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${saToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(toFsDocBody(accountDoc))
    });
  } catch {
    return jsonResponse({ ok: false, error: 'ACCOUNT_WRITE_FAILED' }, 503);
  }
  if (!accWriteRes.ok) {
    return jsonResponse({ ok: false, error: 'ACCOUNT_WRITE_FAILED', upstreamStatus: accWriteRes.status }, 503);
  }

  // 5b. Write unique phone lookup index ops_lookup_index/phone__{normalizedPhone}
  const phoneIndexDoc = {
    indexId: phoneLookupId,
    kind: 'phone',
    normalizedPhone,
    phone: normalizedPhone,
    ctvUid: uid,
    ctvCode: resolvedCtvCode,
    profileCode: resolvedCtvCode,
    customerCode: resolvedCtvCode,
    email,
    fullName: accountDoc.fullName,
    approvalStatus,
    adminQueueStatus,
    active: true,
    quarantineStatus: String(existingPhoneIdx?.quarantineStatus || ''),
    quarantineReason: String(existingPhoneIdx?.quarantineReason || ''),
    createdAt: String(existingPhoneIdx?.createdAt || nowIso),
    updatedAt: nowIso
  };
  const phMask = buildUpdateMaskQuery(Object.keys(phoneIndexDoc));
  await fetcher(
    `${fsBase}/${OPS_COLLECTIONS.LOOKUP_INDEX}/${encodeURIComponent(phoneLookupId)}?${phMask}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${saToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(toFsDocBody(phoneIndexDoc))
    }
  ).catch(() => null);

  let rewardsInitialized = false;
  let salesActivationRewardId = '';

  // 6. Branch (a): APPROVED -> initialize portal_ctv_rewards/{uid} + portal_sales_rewards/sales_act_{uid}
  if (willApprove) {
    // 6a. Initialize portal_ctv_rewards/{uid} ONLY if missing (never wipe existing points on retry!)
    const rewardCheckRes = await fetcher(`${fsBase}/portal_ctv_rewards/${encodeURIComponent(uid)}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${saToken}` }
    }).catch(() => null);

    if (rewardCheckRes && rewardCheckRes.status === 404) {
      const initialRewards = {
        uid,
        email,
        fullName: accountDoc.fullName,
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
            id: `ntf_welcome_${nowMs}`,
            type: 'ACCOUNT_APPROVED',
            title: 'Chào mừng gia nhập Times Travel CTV',
            message: resolvedRefName
              ? `Tài khoản của bạn đã được kích hoạt tự động qua mã ${resolvedRefCode} (${resolvedRefName}).`
              : 'Tài khoản CTV của bạn đã được kích hoạt.',
            createdAt: nowIso,
            read: false
          }
        ],
        notificationsReadBeforeIso: '',
        isTestCtvAdmin: false,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      const rwRes = await fetcher(
        `${fsBase}/portal_ctv_rewards/${encodeURIComponent(uid)}?currentDocument.exists=false`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${saToken}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(toFsDocBody(initialRewards))
        }
      ).catch(() => null);
      if (rwRes && (rwRes.ok || rwRes.status === 409)) {
        rewardsInitialized = true;
      } else {
        return jsonResponse({ ok: false, error: 'REWARDS_INIT_FAILED' }, 503);
      }
    } else if (rewardCheckRes && rewardCheckRes.ok) {
      rewardsInitialized = true;
    } else {
      return jsonResponse({ ok: false, error: 'REWARDS_CHECK_FAILED' }, 503);
    }

    // 6b. Create portal_sales_rewards/sales_act_{uid} idempotently (default amountVnd: 0, configured: false, status: 'PENDING_CONFIG')
    if (resolvedRefEmail && referralEligibleForSalesPoint) {
      const actRewardId = `sales_act_${uid}`;
      const actRewardDoc = {
        rewardId: actRewardId,
        milestone: 'ctv_activated',
        ctvUid: uid,
        ctvEmail: email,
        ctvName: accountDoc.fullName,
        referredBySalesCode: resolvedRefCode,
        referredBySalesEmail: resolvedRefEmail,
        referredBySalesName: resolvedRefName,
        referredBySalesStaffId: resolvedRefStaffId,
        assignedSalesEmail: resolvedAssignedEmail,
        assignedSalesName: resolvedAssignedName,
        assignedSalesStaffId: resolvedAssignedStaffId,
        salesEmail: resolvedRefEmail,
        salesStaffId: resolvedRefStaffId,
        beneficiarySalesEmail: resolvedRefEmail,
        beneficiarySalesName: resolvedRefName,
        amountVnd: 0,
        configured: false,
        status: 'PENDING_CONFIG',
        isTestCtvAdmin: false,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      const srRes = await fetcher(
        `${fsBase}/portal_sales_rewards/${encodeURIComponent(actRewardId)}?currentDocument.exists=false`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${saToken}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(toFsDocBody(actRewardDoc))
        }
      ).catch(() => null);
      if (srRes && (srRes.ok || srRes.status === 409)) {
        salesActivationRewardId = actRewardId;
      } else {
        return jsonResponse({ ok: false, error: 'SALES_REWARD_INIT_FAILED' }, 503);
      }
    }
  }

  // 6c. v6.10.8 (T26-M01 + ST-01): Reconcile unverified CRM profiles on verified OTP (Zero-Leak to CTV)
  let crmClaimResult = { mode: 'NONE', customerId: '' };
  if (isPhoneVerified) {
    let crmDataEnv = regDataEnv;
    try {
      const cfgRes = await fetcher(`${fsBase}/${OPS_COLLECTIONS.SYSTEM_CONFIG}/default`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${saToken}` }
      });
      if (cfgRes.ok) {
        const cfgDoc = parseFirestoreDoc(await cfgRes.json().catch(() => null)) || {};
        if (cfgDoc.activeDataEnv === 'pilot' || cfgDoc.activeDataEnv === 'live') {
          crmDataEnv = cfgDoc.activeDataEnv;
        }
      }
    } catch {
      // keep regDataEnv fallback
    }
    try {
      crmClaimResult = await reconcileCrmUnverifiedOnOtpEdge({
        env,
        saToken,
        uid,
        email,
        fullName: accountDoc.fullName,
        normalizedPhone,
        resolvedCtvCode,
        legacyCustomerCodes,
        referredBySalesStaffId: resolvedRefStaffId,
        assignedSalesStaffId: resolvedAssignedStaffId,
        willApprove,
        crmDataEnv,
        nowIso,
        fetcher
      });
    } catch {
      // Non-fatal so CTV login is never blocked by optional CRM index lookup on legacy mocks
      crmClaimResult = { mode: 'NONE', customerId: '' };
    }
  }

  // 7. Update Firebase Auth Custom Claims
  const claims = {
    role: 'ctv',
    ctvAccess: ctvApproved,
    ctvApproved,
    approvalStatus,
    phoneVerificationStatus,
    isSuperAdmin: false,
    isAdmin: false,
    isStaff: false,
    ...(effectiveStaffCode ? { staffCode: effectiveStaffCode, salesCode: effectiveStaffCode } : {})
  };
  let claimsRes;
  try {
    claimsRes = await fetcher(
      `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/accounts:update`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${saToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          localId: uid,
          customAttributes: JSON.stringify(claims)
        })
      }
    );
  } catch {
    return jsonResponse({ ok: false, error: 'CLAIMS_UPDATE_FAILED' }, 503);
  }
  if (!claimsRes.ok) {
    return jsonResponse({ ok: false, error: 'CLAIMS_UPDATE_FAILED', upstreamStatus: claimsRes.status }, 503);
  }

  // 8. Manage tt_ctv_sess cookie: APPROVED -> 90-day HttpOnly cookie; PENDING_APPROVAL -> clear old cookie (Max-Age=0)
  const extraHeaders = {};
  const sessSecret = env.SESSION_HMAC_SECRET || env.FB_SA_PRIVATE_KEY;
  if (willApprove) {
    if (sessSecret) {
      const cfg = parseCtvCodesConfig(env.CTV_CODES_JSON);
      const cookieToken = await signHmacToken(
        {
          uid,
          email,
          role: 'ctv',
          group: 'personal',
          kind: 'personal',
          approved: true,
          ctvAccess: true,
          ctvApproved: true,
          approvalStatus: 'APPROVED',
          ...(effectiveStaffCode ? { staffCode: effectiveStaffCode } : {}),
          epoch: Number(cfg.epoch || 1),
          iat: nowSec,
          exp: nowSec + SESSION_TTL_SEC
        },
        sessSecret
      );
      extraHeaders['Set-Cookie'] = buildSessionCookieHeader(cookieToken);
    }
  } else {
    extraHeaders['Set-Cookie'] = buildSessionCookieHeader('', { clear: true });
  }

  if (typeof context?.waitUntil === 'function') {
    scheduleCtvSheetMirror1to1(context, env, fetcher);
  }

  return jsonResponse(
    {
      ok: true,
      uid,
      ...(resolvedCtvCode ? { ctvCode: resolvedCtvCode, profileCode: resolvedCtvCode, customerCode: resolvedCtvCode } : {}),
      legacyCustomerCodes,
      email,
      approvalStatus,
      adminQueueStatus,
      routingQueue,
      ctvApproved,
      phoneVerificationStatus,
      profileType: resolvedProfileType,
      otpVerificationOrigin: resolvedOtpOrigin,
      autoApprovedByReferral,
      legacyHistoryPreserved: hasLegacyPreOtpHistory,
      referralEligibleForSalesPoint,
      staffCode: effectiveStaffCode,
      salesCode: effectiveStaffCode,
      referredByStaffCode: resolvedRefCode,
      referredByEmail: resolvedRefEmail,
      referredBySalesCode: resolvedRefCode,
      referredBySalesEmail: resolvedRefEmail,
      referredBySalesName: resolvedRefName,
      referredBySalesStaffId: resolvedRefStaffId,
      assignedSalesEmail: resolvedAssignedEmail,
      assignedSalesName: resolvedAssignedName,
      assignedSalesStaffId: resolvedAssignedStaffId,
      rewardsInitialized,
      salesActivationRewardId,
      ...(crmClaimResult.customerId ? { customerId: crmClaimResult.customerId } : {}),
      idempotentRetry: isIdempotentRetry,
      claims,
      account: accountDoc,
      ...(willApprove && env.CTV_VAULT_KEY ? { vaultKey: env.CTV_VAULT_KEY } : {})
    },
    200,
    extraHeaders
  );
}
