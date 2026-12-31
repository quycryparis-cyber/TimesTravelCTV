/**
 * (4) Admin, Staff & CTV Approval Custom Claims Sync (functions/api/sync-claims.js)
 * - Verifies caller's Firebase ID Token via IdentityToolkit accounts:lookup
 * - Reads portal_admins/{email} (or portal_ctv_accounts/{uid} for CTVs) from Firestore via Service Account
 * - Enforces v6.6 Server Lock for PENDING_APPROVAL / REJECTED CTVs + Legacy Grace Rule for pre-v6.6 CTVs
 * - Mints 90-day HttpOnly tt_ctv_sess cookie for approved personal CTVs (iOS Safari ITP safe)
 */
import {
  ADMIN_PERMISSION_KEYS,
  SESSION_TTL_SEC,
  deriveStaffCodeFromEmail,
  isValidPrimaryStaffReferralCode7,
  resolveStaffCodeAssignments,
  normalizeStaffCodeInput,
  assertNotLoginLockedEdge,
  b64uDecodeJson,
  getGoogleSaAccessToken,
  parseFirestoreDoc,
  parseCtvCodesConfig,
  signHmacToken,
  buildSessionCookieHeader,
  jsonResponse
} from '../_lib/edgeAuth.js';
import { isCheckboxRbacSource } from '../_lib/opsSchema.js';
import { hasCheckboxPermission78 } from '../_lib/opsPolicyGuards.js';

const SUPER_ADMINS = new Set(['book.timestravel@gmail.com', 'founder@timestravel.vn', 'quycryparis@gmail.com']);
const REVOKED_STAFF_CODES_LOCAL = new Set(['DDOMICE', 'DDOMICEH']);
const ROLEPLAY_CTV_UID = 'ctv_roleplay_admin';
const ROLEPLAY_CTV_EMAIL = 'ctvadmin@timestravel.vn';

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;
  const authHdr = request.headers.get('Authorization') || '';
  const idToken = authHdr.startsWith('Bearer ') ? authHdr.slice(7).trim() : '';
  if (!idToken) return jsonResponse({ ok: false, error: 'AUTH_REQUIRED' }, 401);

  let body = {};
  try {
    const rawBody = await request.text();
    if (rawBody && rawBody.trim()) body = JSON.parse(rawBody);
  } catch {
    body = {};
  }
  const isRoleplayTab = request.headers.get('X-Roleplay-Tab') === '1' || body?.roleplay === true;

  const projectId = env.FB_PROJECT_ID || env.FIREBASE_PROJECT_ID || 'timestravelctv';
  const apiKey = env.FB_WEB_API_KEY || '';
  if (!apiKey) return jsonResponse({ ok: false, error: 'MISSING_FB_API_KEY' }, 500);

  // 1. Verify caller ID Token securely against Google IdentityToolkit
  const lookupRes = await fetcher(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken })
  });
  const lookupData = await lookupRes.json().catch(() => null);
  const user = lookupData?.users?.[0];
  if (!lookupRes.ok || !user?.localId || !user?.email) {
    return jsonResponse({ ok: false, error: 'INVALID_ID_TOKEN' }, 401);
  }
  const email = String(user.email).trim().toLowerCase();
  const isSuper = SUPER_ADMINS.has(email);

  let tokenIat = 0;
  try {
    const parts = idToken.split('.');
    if (parts.length === 3) {
      const parsed = b64uDecodeJson(parts[1]);
      tokenIat = Number(parsed?.iat || 0);
    }
  } catch {}

  const lockCheck = await assertNotLoginLockedEdge(
    env,
    { email, uid: user.localId, iatSec: tokenIat, bypassCache: true },
    fetcher
  );
  if (lockCheck.locked) {
    return jsonResponse(
      { ok: false, error: 'ACCOUNT_LOGIN_LOCKED', message: lockCheck.reason },
      403,
      { 'Set-Cookie': lockCheck.clearCookieHeader }
    );
  }

  // 2. Fetch Service Account token for Firestore + IdentityToolkit Admin
  const saToken = await getGoogleSaAccessToken(
    env,
    'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/identitytoolkit',
    fetcher
  );

  // 3. Read portal_admins/{email}
  let adminRec = null;
  if (!isSuper) {
    const fsRes = await fetcher(
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/portal_admins/${encodeURIComponent(email)}`,
      { headers: { Authorization: `Bearer ${saToken}` } }
    );
    if (fsRes.ok) {
      adminRec = parseFirestoreDoc(await fsRes.json().catch(() => null));
    }
  }

  const activeAdmin = isSuper || Boolean(adminRec && adminRec.active !== false);
  const staffRole = isSuper ? 'super_admin' : (activeAdmin ? String(adminRec?.staffRole || adminRec?.role || 'admin') : 'ctv');

  // 3b. For non-admin CTV users, read portal_ctv_accounts/{user.localId} to enforce approvalStatus + Legacy Grace Rule
  let ctvApproved = true;
  let approvalStatus = 'APPROVED';
  let ctvDoc = null;
  if (!isSuper && !activeAdmin) {
    const ctvRes = await fetcher(
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/portal_ctv_accounts/${encodeURIComponent(user.localId)}`,
      { headers: { Authorization: `Bearer ${saToken}` } }
    );
    if (ctvRes.ok) {
      ctvDoc = parseFirestoreDoc(await ctvRes.json().catch(() => null));
      if (ctvDoc) {
        const rawStatus = String(ctvDoc.approvalStatus || '').trim().toUpperCase();
        // Legacy Grace Rule: if doc has no approvalStatus, treat as APPROVED; otherwise require 'APPROVED'
        if (rawStatus && rawStatus !== 'APPROVED') {
          ctvApproved = false;
          approvalStatus = rawStatus;
        }
      }
    }
  }

  const isTestCtvAdmin = Boolean(
    ctvDoc?.isTestCtvAdmin === true
    || user.localId === ROLEPLAY_CTV_UID
    || email === ROLEPLAY_CTV_EMAIL
  );
  const isStaffEmailVerified = user.emailVerified !== false && adminRec?.emailVerified !== false;
  let rawResolvedStaffCode = '';
  if (isSuper) {
    rawResolvedStaffCode = deriveStaffCodeFromEmail(email);
  } else if (activeAdmin) {
    if (isStaffEmailVerified && adminRec?.departed !== true && adminRec?.staffCodeConflict !== true) {
      let conflictBlocked = false;
      const validExplicit7 = isValidPrimaryStaffReferralCode7(adminRec?.staffCode)
        ? normalizeStaffCodeInput(adminRec.staffCode)
        : '';
      if (!validExplicit7) {
        try {
          const allAdmRes = await fetcher(
            `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/portal_admins?pageSize=120`,
            { headers: { Authorization: `Bearer ${saToken}` } }
          );
          if (allAdmRes.ok) {
            const allAdmData = await allAdmRes.json().catch(() => null);
            const allDocs = Array.isArray(allAdmData?.documents) ? allAdmData.documents : [];
            const records = allDocs
              .map((rawDoc) => {
                const parsed = parseFirestoreDoc(rawDoc);
                if (!parsed) return null;
                const docEmail = String(parsed.email || String(rawDoc.name || '').split('/').pop() || '').trim().toLowerCase();
                return { ...parsed, email: docEmail };
              })
              .filter(Boolean);
            const resolved = resolveStaffCodeAssignments(records);
            const selfRec = resolved.find((r) => r.email === email);
            if (selfRec) {
              conflictBlocked = Boolean(selfRec.staffCodeConflict);
              rawResolvedStaffCode = conflictBlocked ? '' : String(selfRec.staffCode || '');
            }
          }
        } catch {
          // Fall back to direct derivation below if collection list is unavailable
        }
      }
      if (!conflictBlocked && !rawResolvedStaffCode) {
        rawResolvedStaffCode = validExplicit7 || deriveStaffCodeFromEmail(email);
      }
    }
  } else {
    rawResolvedStaffCode = ctvDoc?.staffCode || ctvDoc?.referredBySalesCode || '';
  }
  const normalizedStaffCode = normalizeStaffCodeInput(rawResolvedStaffCode);
  const resolvedStaffCode = REVOKED_STAFF_CODES_LOCAL.has(normalizedStaffCode) ? '' : normalizedStaffCode;

  const claims = {
    role: staffRole,
    ctvAccess: ctvApproved,
    ctvApproved,
    approvalStatus,
    isSuperAdmin: isSuper,
    isAdmin: activeAdmin,
    isStaff: activeAdmin || staffRole === 'sales' || staffRole === 'product_staff',
    ...(resolvedStaffCode ? { staffCode: resolvedStaffCode } : {}),
    ...(isTestCtvAdmin ? { isTestCtvAdmin: true } : {})
  };

  const useCheckbox1to1 = isCheckboxRbacSource(adminRec?.rbacSource);
  for (const key of ADMIN_PERMISSION_KEYS) {
    const granted = isSuper || Boolean(
      activeAdmin && (
        useCheckbox1to1
          ? hasCheckboxPermission78(adminRec, key)
          : (adminRec?.permissions?.[key] === true || adminRec?.[`perm_${key}`] === true)
      )
    );
    claims[`perm_${key}`] = granted;
  }

  // 4. Write Custom Claims onto Firebase Auth user record
  const updRes = await fetcher(
    `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/accounts:update`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${saToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        localId: user.localId,
        customAttributes: JSON.stringify(claims)
      })
    }
  );
  if (!updRes.ok) {
    return jsonResponse({ ok: false, error: 'CLAIMS_UPDATE_FAILED' }, 502);
  }

  // 5. Manage 90-day tt_ctv_sess HttpOnly cookie for approved personal accounts
  // Roleplay Tab (CTVAdmin) MUST emit 0 Set-Cookie headers so Tab 1 SuperAdmin cookie is never touched!
  const extraHeaders = {};
  const secret = env.SESSION_HMAC_SECRET || env.FB_SA_PRIVATE_KEY;
  if (!ctvApproved) {
    if (!isRoleplayTab && !isTestCtvAdmin) {
      extraHeaders['Set-Cookie'] = buildSessionCookieHeader('', { clear: true });
    }
    return jsonResponse(
      { ok: true, updated: true, email, role: 'ctv', approvalStatus, ctvApproved: false, claims },
      200,
      extraHeaders
    );
  }

  if (secret && !isRoleplayTab && !isTestCtvAdmin) {
    const cfg = parseCtvCodesConfig(env.CTV_CODES_JSON);
    const nowSec = Math.floor(Date.now() / 1000);
    const remember = body?.remember !== false;
    const cookieToken = await signHmacToken(
      {
        uid: user.localId,
        email,
        role: staffRole,
        group: activeAdmin ? staffRole : 'personal',
        kind: 'personal',
        approved: true,
        ctvAccess: true,
        ctvApproved: true,
        approvalStatus: 'APPROVED',
        remember,
        ...(resolvedStaffCode ? { staffCode: resolvedStaffCode } : {}),
        epoch: Number(cfg.epoch || 1),
        iat: nowSec,
        exp: nowSec + SESSION_TTL_SEC
      },
      secret
    );
    extraHeaders['Set-Cookie'] = buildSessionCookieHeader(cookieToken, { remember });
  }

  return jsonResponse(
    {
      ok: true,
      updated: true,
      email,
      role: staffRole,
      approvalStatus,
      ctvApproved: true,
      ...(resolvedStaffCode ? { staffCode: resolvedStaffCode } : {}),
      ...(env.CTV_VAULT_KEY ? { vaultKey: env.CTV_VAULT_KEY } : {}),
      claims
    },
    200,
    extraHeaders
  );
}
