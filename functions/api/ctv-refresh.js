/**
 * (3) Silent Edge Session Refresh (functions/api/ctv-refresh.js)
 * - Reads HttpOnly 90-day cookie (immune to Safari ITP 7-day localStorage wipe)
 * - Checks cookie epoch against CTV_CODES_JSON.epoch so code rotation immediately revokes old sessions
 * - Mints a fresh Firebase Custom Token without requiring CTV to re-enter code
 */
import {
  SESSION_COOKIE_NAME,
  SESSION_TTL_SEC,
  DEFAULT_QUICK_CODE_EPOCH,
  CTV_LOCKED_MESSAGE_VI,
  normalizeStaffCodeInput,
  parseCookies,
  verifyHmacToken,
  signHmacToken,
  parseCtvCodesConfig,
  mintFirebaseCustomToken,
  assertNotLoginLockedEdge,
  getCachedGoogleSaAccessToken,
  parseFirestoreDoc,
  buildSessionCookieHeader,
  jsonResponse
} from '../_lib/edgeAuth.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;
  if (request.headers.get('X-Roleplay-Tab') === '1') {
    return jsonResponse({ ok: false, error: 'ROLEPLAY_REFRESH_BLOCKED' }, 403);
  }
  const cookies = parseCookies(request.headers.get('Cookie') || '');
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (!rawToken) {
    return jsonResponse({ ok: false, error: 'NO_SESSION' }, 401);
  }

  const secret = env.SESSION_HMAC_SECRET || env.FB_SA_PRIVATE_KEY;
  const session = await verifyHmacToken(rawToken, secret);
  if (!session || !session.uid || !session.group) {
    return jsonResponse({ ok: false, error: 'INVALID_SESSION' }, 401, {
      'Set-Cookie': buildSessionCookieHeader('', { clear: true })
    });
  }

  const sessStatus = String(session.approvalStatus || '').trim().toUpperCase();
  if (sessStatus === 'LOCKED') {
    return jsonResponse(
      { ok: false, error: 'ACCOUNT_LOGIN_LOCKED', message: CTV_LOCKED_MESSAGE_VI },
      403,
      { 'Set-Cookie': buildSessionCookieHeader('', { clear: true }) }
    );
  }
  if (
    session.approved === false
    || session.ctvAccess === false
    || session.ctvApproved === false
    || ['PENDING_APPROVAL', 'REJECTED'].includes(sessStatus)
  ) {
    return jsonResponse({ ok: false, error: 'ACCOUNT_PENDING_APPROVAL' }, 403, {
      'Set-Cookie': buildSessionCookieHeader('', { clear: true })
    });
  }

  const cfg = parseCtvCodesConfig(env.CTV_CODES_JSON);
  const sessIsQuick = session.isQuickCode === true
    || String(session.group || '').toLowerCase() === 'quick';
  const currentQuickCodeEpoch = Number(cfg.quickCodeEpoch || DEFAULT_QUICK_CODE_EPOCH);
  if (sessIsQuick && Number(session.quickCodeEpoch || 0) < currentQuickCodeEpoch) {
    return jsonResponse({ ok: false, error: 'QUICK_CODE_REVOKED' }, 401, {
      'Set-Cookie': buildSessionCookieHeader('', { clear: true })
    });
  }
  if (Number(session.epoch || 0) < Number(cfg.epoch || 1)) {
    return jsonResponse({ ok: false, error: 'EPOCH_REVOKED' }, 401, {
      'Set-Cookie': buildSessionCookieHeader('', { clear: true })
    });
  }

  const lockCheck = await assertNotLoginLockedEdge(
    env,
    {
      email: String(session.email || '').toLowerCase(),
      uid: session.uid,
      iatSec: Number(session.iat || 0),
      bypassCache: true,
      failClosed: true,
      checkCtvPerDoc: true
    },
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
      { ok: false, error: 'ACCOUNT_LOGIN_LOCKED', message: lockCheck.reason || CTV_LOCKED_MESSAGE_VI },
      403,
      { 'Set-Cookie': lockCheck.clearCookieHeader }
    );
  }

  // For personal CTV sessions (not group short-codes), re-verify Firestore approval status if SA + fetcher are configured
  const isPersonal = session.kind === 'personal' || (!String(session.uid).startsWith('ctv_code_') && session.group === 'personal');
  let staffCode = normalizeStaffCodeInput(session.staffCode || '');
  if (isPersonal && env.FB_SA_CLIENT_EMAIL && env.FB_SA_PRIVATE_KEY && (context.fetcher || env.FB_PROJECT_ID || env.FIREBASE_PROJECT_ID)) {
    try {
      const projectId = env.FB_PROJECT_ID || env.FIREBASE_PROJECT_ID || 'timestravelctv';
      const saToken = await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
      const fsRes = await fetcher(
        `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/portal_ctv_accounts/${encodeURIComponent(session.uid)}`,
        { headers: { Authorization: `Bearer ${saToken}` } }
      );
      if (fsRes.ok) {
        const ctvDoc = parseFirestoreDoc(await fsRes.json().catch(() => null));
        const liveStatus = String(ctvDoc?.approvalStatus || '').trim().toUpperCase();
        if (ctvDoc && (liveStatus === 'LOCKED' || ctvDoc.loginLocked === true)) {
          return jsonResponse(
            { ok: false, error: 'ACCOUNT_LOGIN_LOCKED', approvalStatus: 'LOCKED', message: CTV_LOCKED_MESSAGE_VI },
            403,
            { 'Set-Cookie': buildSessionCookieHeader('', { clear: true }) }
          );
        }
        if (ctvDoc && liveStatus && liveStatus !== 'APPROVED') {
          return jsonResponse({ ok: false, error: 'ACCOUNT_PENDING_APPROVAL', approvalStatus: liveStatus }, 403, {
            'Set-Cookie': buildSessionCookieHeader('', { clear: true })
          });
        }
        if (ctvDoc) {
          staffCode = normalizeStaffCodeInput(ctvDoc.staffCode || ctvDoc.referredBySalesCode || staffCode);
        }
      }
    } catch {
      // Transient Firestore/OAuth network hiccup -> keep valid signed 90-day session alive
    }
  }

  const customToken = await mintFirebaseCustomToken(env, session.uid, {
    role: String(session.role || 'ctv'),
    ctvAccess: true,
    ctvApproved: true,
    approvalStatus: 'APPROVED',
    group: session.group,
    epoch: Number(cfg.epoch || 1),
    ...(sessIsQuick ? { isQuickCode: true, quickCodeEpoch: currentQuickCodeEpoch } : {}),
    ...(staffCode ? { staffCode } : {}),
    ...(session.email ? { email: String(session.email).toLowerCase() } : {})
  });

  // Sliding 400-day HttpOnly cookie renewal: active users who checked "Ghi nhớ đăng nhập" stay signed in indefinitely
  // until explicit sign-out, admin lock, or epoch rotation.
  const shouldSlideCookie = session.remember !== false;
  const extraHeaders = {};
  if (shouldSlideCookie && secret) {
    try {
      const nowSec = Math.floor(Date.now() / 1000);
      const renewedPayload = {
        ...session,
        remember: true,
        ...(staffCode ? { staffCode } : {}),
        iat: nowSec,
        exp: nowSec + SESSION_TTL_SEC
      };
      const renewedToken = await signHmacToken(renewedPayload, secret);
      extraHeaders['Set-Cookie'] = buildSessionCookieHeader(renewedToken, { remember: true });
    } catch {
      // Keep existing valid cookie if re-signing fails unexpectedly
    }
  }

  return jsonResponse({
    ok: true,
    customToken,
    vaultKey: env.CTV_VAULT_KEY || '',
    group: session.group,
    epoch: Number(cfg.epoch || 1),
    ...(sessIsQuick ? { isQuickCode: true, quickCodeEpoch: currentQuickCodeEpoch } : {}),
    ...(staffCode ? { staffCode } : {}),
    ...(isPersonal ? { kind: 'personal', uid: session.uid, email: session.email || '' } : {})
  }, 200, extraHeaders);
}

export async function onRequestDelete() {
  return jsonResponse({ ok: true, signedOut: true }, 200, {
    'Set-Cookie': buildSessionCookieHeader('', { clear: true })
  });
}
