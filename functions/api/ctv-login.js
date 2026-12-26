/**
 * (2) Short Memorable CTV Access Code Login (functions/api/ctv-login.js)
 * - Supports memorable group codes (e.g. TT2026, LINH26, HOA26) in encrypted CTV_CODES_JSON
 * - Protected by Cloudflare Turnstile + KV IP Rate-Limit (5 failed attempts -> 30 min HTTP 429 lock)
 * - Mints Firebase Custom Token + sets 90-day HttpOnly Secure cookie (Safari ITP safe)
 */
import {
  SESSION_TTL_SEC,
  DEFAULT_QUICK_CODE_EPOCH,
  parseCtvCodesConfig,
  matchShortAccessCode,
  verifyTurnstile,
  checkRateLimit,
  recordRateLimitHit,
  resetRateLimit,
  getClientIp,
  sha256HexEdge,
  mintFirebaseCustomToken,
  signHmacToken,
  buildSessionCookieHeader,
  jsonResponse
} from '../_lib/edgeAuth.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400);
  }

  const ip = getClientIp(request);
  const ipHash = (await sha256HexEdge(ip)).slice(0, 24);
  const rlKey = `rl:ctv_login:${ipHash}`;

  // 1. Check KV rate-limit BEFORE verifying code (5 strikes = 30 min hard lock)
  const rl = await checkRateLimit(env.TT_SEC_KV, rlKey, { maxAttempts: 5, windowSec: 1800 });
  if (!rl.allowed) {
    return jsonResponse(
      { ok: false, error: 'RATE_LIMITED', message: 'Bạn đã nhập sai quá 5 lần. Vui lòng thử lại sau 30 phút.', retryAfterSec: rl.retryAfterSec },
      429,
      { 'Retry-After': String(rl.retryAfterSec) }
    );
  }

  // 2. Verify Cloudflare Turnstile bot shield
  const ts = await verifyTurnstile(body?.turnstileToken, ip, env.TURNSTILE_SECRET_KEY, fetcher);
  if (!ts.ok) {
    return jsonResponse({ ok: false, error: 'TURNSTILE_FAILED', reason: ts.reason || 'BOT_CHECK_FAILED' }, 403);
  }

  // 3. Timing-safe short access code verification (quick code & revoked codes enforced in edgeAuth)
  const cfg = parseCtvCodesConfig(env.CTV_CODES_JSON);
  const matched = matchShortAccessCode(body?.code, cfg);
  if (!matched) {
    const strikes = await recordRateLimitHit(env.TT_SEC_KV, rlKey, { windowSec: 1800 });
    const remaining = Math.max(0, 5 - strikes);
    return jsonResponse(
      {
        ok: false,
        error: 'INVALID_CODE',
        remaining,
        message: remaining > 0 ? `Mã truy cập chưa đúng (còn ${remaining} lần thử).` : 'Đã tạm khóa 30 phút do nhập sai nhiều lần.'
      },
      remaining === 0 ? 429 : 401
    );
  }

  // 4. Success -> only clear KV strikes when prior failures existed (avoids 1,000 KV delete/day cap on clean logins!)
  if (rl.count > 0) await resetRateLimit(env.TT_SEC_KV, rlKey);
  const nowSec = Math.floor(Date.now() / 1000);
  const uid = `ctv_code_${matched.group}`;
  const isQuickCode = matched.isQuickCode === true;
  const quickCodeEpoch = isQuickCode
    ? Number(matched.quickCodeEpoch || DEFAULT_QUICK_CODE_EPOCH)
    : 0;
  let sid = '';
  if (isQuickCode) {
    const sidBytes = new Uint8Array(16);
    if (globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') {
      globalThis.crypto.getRandomValues(sidBytes);
    } else {
      for (let i = 0; i < sidBytes.length; i++) sidBytes[i] = Math.floor(Math.random() * 256);
    }
    sid = Array.from(sidBytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  const customToken = await mintFirebaseCustomToken(env, uid, {
    role: 'ctv',
    ctvAccess: true,
    ctvApproved: true,
    approvalStatus: 'APPROVED',
    group: matched.group,
    epoch: matched.epoch,
    ...(isQuickCode ? { isQuickCode: true, quickCodeEpoch, sid } : {})
  });

  const remember = body?.remember !== false;
  const cookiePayload = {
    uid,
    group: matched.group,
    approved: true,
    ctvAccess: true,
    ctvApproved: true,
    approvalStatus: 'APPROVED',
    epoch: matched.epoch,
    remember,
    ...(isQuickCode ? { isQuickCode: true, quickCodeEpoch, sid } : {}),
    iat: nowSec,
    exp: nowSec + SESSION_TTL_SEC
  };
  const cookieToken = await signHmacToken(cookiePayload, env.SESSION_HMAC_SECRET || env.FB_SA_PRIVATE_KEY);
  const vaultKey = env.CTV_VAULT_KEY || '';

  return jsonResponse(
    {
      ok: true,
      customToken,
      vaultKey,
      group: matched.group,
      epoch: matched.epoch,
      expiresAt: (nowSec + SESSION_TTL_SEC) * 1000,
      ...(isQuickCode ? { uid, isQuickCode: true, quickCodeEpoch } : {})
    },
    200,
    { 'Set-Cookie': buildSessionCookieHeader(cookieToken, { remember }) }
  );
}
