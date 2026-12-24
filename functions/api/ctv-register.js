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
  runFirestoreTransaction
} from '../_lib/opsFirestore.js';
import {
  formatCanonicalCdkCode,
  isCanonicalCdkCode,
  evaluateLoyaltyAntiFraudQ1ToQ7
} from '../_lib/loyaltyCore.js';
import {
  OPS_COLLECTIONS
} from '../_lib/opsSchema.js';
import {
  computeOtpTargetHash,
  lookupStaffCodeEdge,
  resolveOtpDataEnv
} from './ctv-otp.js';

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
    { email, uid, iatSec: verified.iat, bypassCache: true },
    fetcher
  );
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

  // Never overwrite existing referredBy* fields of an existing CTV!
  const existingRefCode = String(existingAccount?.referredByStaffCode || existingAccount?.referredBySalesCode || '').trim();
  const existingRefEmail = String(existingAccount?.referredByEmail || existingAccount?.referredBySalesEmail || '').trim().toLowerCase();
  const existingRefName = String(existingAccount?.referredBySalesName || '').trim();
  const existingAssignedEmail = String(existingAccount?.assignedSalesEmail || '').trim().toLowerCase();
  const existingAssignedName = String(existingAccount?.assignedSalesName || '').trim();
  const existingAssignedCode = String(existingAccount?.assignedSalesCode || '').trim();

  const resolvedRefCode = existingRefCode || (hasValidStaff ? staffLookup.code : '');
  const resolvedRefEmail = existingRefEmail || (matchedStaff?.email ? String(matchedStaff.email).toLowerCase() : '');
  const resolvedRefName = existingRefName || (matchedStaff?.name || '');
  const resolvedAssignedCode = existingAssignedCode || resolvedRefCode;
  const resolvedAssignedEmail = existingAssignedEmail || resolvedRefEmail;
  const resolvedAssignedName = existingAssignedName || resolvedRefName;

  // 4b. Q3 Anti-Fraud Guard: Block self-referral when CTV email or phone matches referring staff's email/phone
  if (hasValidStaff && resolvedRefEmail) {
    let staffAdminDoc = null;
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
    assignedSalesCode: resolvedAssignedCode,
    assignedSalesEmail: resolvedAssignedEmail,
    assignedSalesName: resolvedAssignedName,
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
        assignedSalesEmail: resolvedAssignedEmail,
        assignedSalesName: resolvedAssignedName,
        salesEmail: resolvedRefEmail,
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
      assignedSalesEmail: resolvedAssignedEmail,
      assignedSalesName: resolvedAssignedName,
      rewardsInitialized,
      salesActivationRewardId,
      idempotentRetry: isIdempotentRetry,
      claims,
      account: accountDoc,
      ...(willApprove && env.CTV_VAULT_KEY ? { vaultKey: env.CTV_VAULT_KEY } : {})
    },
    200,
    extraHeaders
  );
}
