/**
 * (6) Dual-Driver Media Upload Gateway (functions/api/media-upload.js)
 * - Supports Decision A2 & W2-A3 seamlessly:
 *   * MEDIA_DRIVER="gdrive" (0-Card default): forwards authenticated WebP upload to Sheet 1 GAS TimesTravel_Web_Media
 *   * MEDIA_DRIVER="r2": stores directly in TT_MEDIA_R2 bucket with CDN URL https://media.timestravel.vn/...
 *   * MEDIA_DRIVER="dual": uploads to R2 primary CDN AND mirrors to Google Drive for Dual Storage!
 */
import { b64uDecodeBytes, b64uDecodeJson, assertNotLoginLockedEdge, jsonResponse } from '../_lib/edgeAuth.js';

const ALLOWED_MIME = new Set(['image/webp', 'image/jpeg', 'image/png', 'image/gif']);

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;

  const authHdr = request.headers.get('Authorization') || '';
  const idToken = authHdr.startsWith('Bearer ') ? authHdr.slice(7).trim() : '';
  if (!idToken) return jsonResponse({ ok: false, error: 'AUTH_REQUIRED' }, 401);

  if (idToken.split('.').length === 3 && env?.FB_SA_CLIENT_EMAIL && env?.FB_SA_PRIVATE_KEY) {
    let jwtPayload = null;
    try { jwtPayload = b64uDecodeJson(idToken.split('.')[1]); } catch {}
    if (jwtPayload && (jwtPayload.email || jwtPayload.sub)) {
      const lockCheck = await assertNotLoginLockedEdge(
        env,
        { email: jwtPayload.email, uid: jwtPayload.sub, iatSec: jwtPayload.iat, bypassCache: true },
        fetcher
      );
      if (lockCheck.locked) {
        return jsonResponse(
          { ok: false, error: 'ACCOUNT_LOGIN_LOCKED', message: lockCheck.reason },
          403,
          { 'Set-Cookie': lockCheck.clearCookieHeader }
        );
      }
    }
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400);
  }

  const dataUrl = String(body?.dataUrl || '');
  const m = dataUrl.match(/^data:(image\/(?:webp|jpeg|png|gif));base64,([A-Za-z0-9+/=]+)$/);
  if (!m || !ALLOWED_MIME.has(m[1])) {
    return jsonResponse({ ok: false, error: 'UNSUPPORTED_IMAGE_FORMAT' }, 400);
  }
  const mime = m[1];
  const ext = mime === 'image/webp' ? 'webp' : (mime === 'image/png' ? 'png' : (mime === 'image/gif' ? 'gif' : 'jpg'));
  const rawBytes = b64uDecodeBytes(m[2].replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
  if (rawBytes.length > 1_600_000) {
    return jsonResponse({ ok: false, error: 'IMAGE_TOO_LARGE', maxBytes: 1_600_000 }, 413);
  }

  const driver = String(env.MEDIA_DRIVER || 'gdrive').toLowerCase();
  const folder = String(body?.folder || 'general').replace(/[^a-z0-9_-]/gi, '').slice(0, 48) || 'general';
  const safeName = String(body?.fileName || 'media').replace(/[^a-z0-9._-]/gi, '_').slice(0, 60);
  const objectKey = `${folder}/${Date.now()}_${safeName}.${ext}`;

  let r2Url = '';
  let driveResult = null;

  // Branch R2 or Dual
  if ((driver === 'r2' || driver === 'dual') && env.TT_MEDIA_R2 && typeof env.TT_MEDIA_R2.put === 'function') {
    await env.TT_MEDIA_R2.put(objectKey, rawBytes, {
      httpMetadata: { contentType: mime, cacheControl: 'public, max-age=31536000, immutable' }
    });
    const pubBase = String(env.R2_PUBLIC_BASE || 'https://media.timestravel.vn').replace(/\/$/, '');
    r2Url = `${pubBase}/${objectKey}`;
  } else if (driver === 'r2') {
    return jsonResponse({ ok: false, error: 'R2_BINDING_NOT_CONFIGURED' }, 503);
  }

  // Branch GDrive or Dual
  if (driver === 'gdrive' || driver === 'dual') {
    const gasUrl = env.GAS_WEB_APP_URL || '';
    if (!gasUrl) {
      if (r2Url) return jsonResponse({ ok: true, driver: 'r2', url: r2Url, key: objectKey });
      return jsonResponse({ ok: false, error: 'GAS_URL_NOT_CONFIGURED' }, 503);
    }
    const gasRes = await fetcher(gasUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify({
        action: 'uploadWebMedia',
        idToken,
        fileName: `${safeName}.${ext}`,
        dataUrl,
        folder,
        webhookSecret: env.GDRIVE_MEDIA_WEBHOOK_SECRET || ''
      })
    });
    driveResult = await gasRes.json().catch(() => null);
    if (!gasRes.ok || !driveResult?.ok) {
      if (r2Url) {
        return jsonResponse({ ok: true, driver: 'r2', url: r2Url, key: objectKey, driveMirrorWarning: true });
      }
      return jsonResponse({ ok: false, error: driveResult?.error || 'GDRIVE_UPLOAD_FAILED' }, 502);
    }
  }

  const finalUrl = r2Url || driveResult?.url || driveResult?.result?.url || '';
  return jsonResponse({
    ok: true,
    driver,
    url: finalUrl,
    r2Url: r2Url || null,
    driveUrl: driveResult?.url || driveResult?.result?.url || null,
    key: objectKey
  });
}
