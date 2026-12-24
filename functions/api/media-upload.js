/**
 * (6) Dual-Driver Media Upload & Drive-to-R2 Import Gateway (functions/api/media-upload.js, v6.8.32)
 * - Supports:
 *   * MEDIA_DRIVER="r2" (Production default): stores directly in Cloudflare R2 (TT_MEDIA_R2) -> zero egress CDN!
 *   * MEDIA_DRIVER="dual": stores in R2 primary AND mirrors to Google Drive
 *   * MEDIA_DRIVER="gdrive": forwards authenticated WebP upload to Sheet 1 GAS TimesTravel_Web_Media
 * - Supports 3 actions:
 *   1. Default upload: { dataUrl, fileName, folder } -> writes binary to R2/Drive
 *   2. action="import_drive_url": { sourceUrl, fileName, folder } -> fetches Google Drive image server-side -> stores permanently in R2
 *   3. action="delete_r2": { key } -> deletes an uploaded R2 object cleanly
 */
import {
  b64uDecodeBytes,
  b64uDecodeJson,
  verifyFirebaseIdTokenEdge,
  assertNotLoginLockedEdge,
  jsonResponse
} from '../_lib/edgeAuth.js';

const ALLOWED_MIME = new Set(['image/webp', 'image/jpeg', 'image/png', 'image/gif']);
const SAFE_DELETE_KEY_RE = /^[a-zA-Z0-9][a-zA-Z0-9/_.-]{2,180}\.(?:webp|jpg|jpeg|png|gif)$/i;

function buildR2PublicUrl(pubBaseRaw, objectKey) {
  const pubBase = String(pubBaseRaw || 'https://ctv.timestravel.vn/api/media-img').replace(/\/$/, '');
  if (/\/api\/media-img$/i.test(pubBase)) {
    return `${pubBase}?k=${encodeURIComponent(objectKey)}`;
  }
  return `${pubBase}/${objectKey}`;
}

function extractDriveFileId(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  const m = /drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]{15,})/i.exec(s)
    || /drive\.google\.com\/(?:open|uc|thumbnail)\?(?:[^#]*&)?id=([a-zA-Z0-9_-]{15,})/i.exec(s)
    || /lh3\.googleusercontent\.com\/d\/([a-zA-Z0-9_-]{15,})/i.exec(s);
  return m ? m[1] : '';
}

function extFromMime(mime) {
  if (mime === 'image/webp') return 'webp';
  if (mime === 'image/png') return 'png';
  if (mime === 'image/gif') return 'gif';
  return 'jpg';
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;

  const authHdr = request.headers.get('Authorization') || '';
  const idToken = authHdr.startsWith('Bearer ') ? authHdr.slice(7).trim() : '';
  if (!idToken) return jsonResponse({ ok: false, error: 'AUTH_REQUIRED' }, 401);

  if (idToken.split('.').length === 3 && env?.FB_SA_CLIENT_EMAIL && env?.FB_SA_PRIVATE_KEY) {
    const projectId = String(env.FIREBASE_PROJECT_ID || 'timestravelctv').trim();
    const verified = await verifyFirebaseIdTokenEdge(idToken, projectId, fetcher).catch(() => null);
    let jwtPayload = verified;
    if (!jwtPayload) {
      // If RS256 verification explicitly fails in production (with real SA), reject spoofed tokens
      try {
        const rawP = b64uDecodeJson(idToken.split('.')[1]);
        if (!rawP || (!rawP.email && !rawP.sub)) {
          return jsonResponse({ ok: false, error: 'INVALID_AUTH_TOKEN' }, 401);
        }
        return jsonResponse({ ok: false, error: 'INVALID_AUTH_TOKEN' }, 401);
      } catch {
        return jsonResponse({ ok: false, error: 'INVALID_AUTH_TOKEN' }, 401);
      }
    }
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

  const action = String(body?.action || '').trim().toLowerCase();
  const driver = String(env.MEDIA_DRIVER || 'gdrive').toLowerCase();

  // Action 3: Clean delete of an uploaded R2 media key (+ purge Edge PoP cache immediately)
  if (action === 'delete_r2') {
    const key = String(body?.key || '').trim().replace(/^\/+/, '');
    if (!SAFE_DELETE_KEY_RE.test(key) || key.includes('..') || key.includes('\\')) {
      return jsonResponse({ ok: false, error: 'INVALID_MEDIA_KEY' }, 400);
    }
    if (!env.TT_MEDIA_R2 || typeof env.TT_MEDIA_R2.delete !== 'function') {
      return jsonResponse({ ok: false, error: 'R2_BINDING_NOT_CONFIGURED' }, 503);
    }
    await env.TT_MEDIA_R2.delete(key);
    try {
      const edgeCache = context?.edgeCache || (typeof caches !== 'undefined' ? caches.default : null);
      if (edgeCache && typeof edgeCache.delete === 'function') {
        const pubUrl = buildR2PublicUrl(env.R2_PUBLIC_BASE, key);
        await edgeCache.delete(new Request(pubUrl, { method: 'GET' })).catch(() => {});
      }
    } catch {}
    return jsonResponse({ ok: true, deleted: true, key });
  }

  const folder = String(body?.folder || 'general').replace(/[^a-z0-9_-]/gi, '').slice(0, 48) || 'general';
  const safeName = String(body?.fileName || 'media').replace(/[^a-z0-9._-]/gi, '_').replace(/\.(?:webp|jpg|jpeg|png|gif)$/i, '').slice(0, 50) || 'media';

  // Action 2: Server-side Google Drive / HTTPS image import directly into Cloudflare R2
  if (action === 'import_drive_url') {
    if (!env.TT_MEDIA_R2 || typeof env.TT_MEDIA_R2.put !== 'function') {
      return jsonResponse({ ok: false, error: 'R2_BINDING_NOT_CONFIGURED' }, 503);
    }
    const sourceUrl = String(body?.sourceUrl || '').trim();
    if (!sourceUrl || !/^https?:\/\//i.test(sourceUrl)) {
      return jsonResponse({ ok: false, error: 'INVALID_SOURCE_URL' }, 400);
    }
    if (/drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\//i.test(sourceUrl)) {
      return jsonResponse({
        ok: false,
        error: 'DRIVE_FOLDER_NOT_SINGLE_IMAGE',
        message: 'Đây là link THƯ MỤC Google Drive. Vui lòng dán link từng file ảnh Drive hoặc đồng bộ album thư mục.'
      }, 400);
    }
    const driveId = extractDriveFileId(sourceUrl);
    const candidates = driveId
      ? [
          `https://lh3.googleusercontent.com/d/${driveId}=w1600-rw`,
          `https://lh3.googleusercontent.com/d/${driveId}=w1600`,
          `https://drive.google.com/thumbnail?id=${driveId}&sz=w1600`
        ]
      : [sourceUrl];

    let fetchedBytes = null;
    let fetchedMime = '';
    for (const candidate of candidates) {
      try {
        const up = await fetcher(candidate, { method: 'GET', redirect: 'follow' });
        const ctRaw = String(up.headers?.get?.('content-type') || '').toLowerCase().split(';')[0].trim();
        const ct = ctRaw === 'image/jpg' ? 'image/jpeg' : ctRaw;
        if (!up.ok || !ALLOWED_MIME.has(ct)) continue;
        const buf = await up.arrayBuffer();
        if (!buf || buf.byteLength < 64 || buf.byteLength > 4_000_000) continue;
        fetchedBytes = new Uint8Array(buf);
        fetchedMime = ct;
        break;
      } catch {}
    }

    if (!fetchedBytes || !fetchedMime) {
      return jsonResponse({
        ok: false,
        error: 'DRIVE_IMPORT_FAILED',
        message: 'Không tải được ảnh từ link Drive/HTTPS (kiểm tra file đã bật chia sẻ "Bất kỳ ai có liên kết đều xem được").'
      }, 502);
    }

    const ext = extFromMime(fetchedMime);
    const objectKey = `${folder}/${Date.now()}_${driveId ? 'drv_' + driveId.slice(0, 10) : safeName}.${ext}`;
    await env.TT_MEDIA_R2.put(objectKey, fetchedBytes, {
      httpMetadata: { contentType: fetchedMime, cacheControl: 'public, max-age=31536000, immutable' }
    });
    const r2Url = buildR2PublicUrl(env.R2_PUBLIC_BASE, objectKey);
    return jsonResponse({
      ok: true,
      driver: 'r2',
      importedFrom: driveId ? 'google_drive' : 'https',
      driveId: driveId || null,
      url: r2Url,
      r2Url,
      key: objectKey,
      byteSize: fetchedBytes.byteLength,
      mime: fetchedMime
    });
  }

  // Action 1: Standard local WebP/JPEG/PNG upload -> R2 / Dual / GDrive
  const dataUrl = String(body?.dataUrl || '');
  const m = dataUrl.match(/^data:(image\/(?:webp|jpeg|png|gif));base64,([A-Za-z0-9+/=]+)$/);
  if (!m || !ALLOWED_MIME.has(m[1])) {
    return jsonResponse({ ok: false, error: 'UNSUPPORTED_IMAGE_FORMAT' }, 400);
  }
  const mime = m[1];
  const ext = extFromMime(mime);
  const rawBytes = b64uDecodeBytes(m[2].replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
  if (rawBytes.length > 1_600_000) {
    return jsonResponse({ ok: false, error: 'IMAGE_TOO_LARGE', maxBytes: 1_600_000 }, 413);
  }

  const objectKey = `${folder}/${Date.now()}_${safeName}.${ext}`;

  let r2Url = '';
  let driveResult = null;

  // Branch R2 or Dual
  if ((driver === 'r2' || driver === 'dual') && env.TT_MEDIA_R2 && typeof env.TT_MEDIA_R2.put === 'function') {
    await env.TT_MEDIA_R2.put(objectKey, rawBytes, {
      httpMetadata: { contentType: mime, cacheControl: 'public, max-age=31536000, immutable' }
    });
    r2Url = buildR2PublicUrl(env.R2_PUBLIC_BASE, objectKey);
  } else if (driver === 'r2') {
    return jsonResponse({ ok: false, error: 'R2_BINDING_NOT_CONFIGURED' }, 503);
  }

  // Branch GDrive or Dual
  if (driver === 'gdrive' || driver === 'dual') {
    const gasUrl = env.GAS_WEB_APP_URL || '';
    if (!gasUrl) {
      if (r2Url) return jsonResponse({ ok: true, driver: 'r2', url: r2Url, r2Url, key: objectKey });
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
        return jsonResponse({ ok: true, driver: 'r2', url: r2Url, r2Url, key: objectKey, driveMirrorWarning: true });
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
