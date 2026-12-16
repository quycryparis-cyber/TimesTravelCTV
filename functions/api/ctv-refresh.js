/**
 * (3) Silent Edge Session Refresh (functions/api/ctv-refresh.js)
 * - Reads HttpOnly 90-day cookie (immune to Safari ITP 7-day localStorage wipe)
 * - Checks cookie epoch against CTV_CODES_JSON.epoch so code rotation immediately revokes old sessions
 * - Mints a fresh Firebase Custom Token without requiring CTV to re-enter code
 */
import {
  SESSION_COOKIE_NAME,
  parseCookies,
  verifyHmacToken,
  parseCtvCodesConfig,
  mintFirebaseCustomToken,
  buildSessionCookieHeader,
  jsonResponse
} from '../_lib/edgeAuth.js';

export async function onRequestPost(context) {
  const { request, env } = context;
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

  const cfg = parseCtvCodesConfig(env.CTV_CODES_JSON);
  if (Number(session.epoch || 0) < Number(cfg.epoch || 1)) {
    return jsonResponse({ ok: false, error: 'EPOCH_REVOKED' }, 401, {
      'Set-Cookie': buildSessionCookieHeader('', { clear: true })
    });
  }

  const customToken = await mintFirebaseCustomToken(env, session.uid, {
    role: 'ctv',
    ctvAccess: true,
    group: session.group,
    epoch: Number(cfg.epoch || 1)
  });

  return jsonResponse({
    ok: true,
    customToken,
    vaultKey: env.CTV_VAULT_KEY || '',
    group: session.group,
    epoch: Number(cfg.epoch || 1)
  });
}

export async function onRequestDelete() {
  return jsonResponse({ ok: true, signedOut: true }, 200, {
    'Set-Cookie': buildSessionCookieHeader('', { clear: true })
  });
}
