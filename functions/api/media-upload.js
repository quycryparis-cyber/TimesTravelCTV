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
  isAllowedOrigin,
  jsonResponse
} from '../_lib/edgeAuth.js';
import {
  assertMediaWriteAuthorized,
  fetchSafePublicImage
} from '../_lib/opsPolicyGuards.js';

const ALLOWED_MIME = new Set(['image/webp', 'image/jpeg', 'image/png', 'image/gif']);
const SAFE_DELETE_KEY_RE = /^[a-zA-Z0-9][a-zA-Z0-9/_.-]{2,180}\.(?:webp|jpg|jpeg|png|gif)$/i;
const DEFAULT_CANONICAL_MEDIA_BASE = 'https://ctv.timestravel.vn/api/media-img';

function buildCorsHeaders(origin) {
  if (!origin) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-TT-Pilot-Persona',
    Vary: 'Origin'
  };
}

export async function onRequestOptions(context) {
  const { request, env } = context || {};
  const origin = request?.headers?.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  return new Response(null, { status: 204, headers: buildCorsHeaders(origin) });
}

function getDefaultEdgeCache(context) {
  if (context?.edgeCache) return context.edgeCache;
  try {
    if (typeof caches !== 'undefined' && caches && caches.default) return caches.default;
  } catch {}
  return null;
}

function buildR2PublicUrl(pubBaseRaw, objectKey) {
  const pubBase = String(pubBaseRaw || DEFAULT_CANONICAL_MEDIA_BASE).replace(/\/$/, '');
  if (/\/api\/media-img$/i.test(pubBase)) {
    return `${pubBase}?k=${encodeURIComponent(objectKey)}`;
  }
  return `${pubBase}/${objectKey}`;
}

async function purgeDeletedR2EdgeCaches(context, request, env, objectKey) {
  const edgeCache = getDefaultEdgeCache(context);
  if (!edgeCache || typeof edgeCache.delete !== 'function') return [];
  const canonicalUrl = buildR2PublicUrl(env?.R2_PUBLIC_BASE || DEFAULT_CANONICAL_MEDIA_BASE, objectKey);
  const targets = new Set([canonicalUrl]);
  try {
    const reqOrigin = new URL(request.url).origin;
    if (reqOrigin) {
      targets.add(`${reqOrigin}/api/media-img?k=${encodeURIComponent(objectKey)}`);
    }
  } catch {}
  const purged = [];
  for (const urlStr of targets) {
    try {
      await edgeCache.delete(new Request(urlStr, { method: 'GET' }));
      purged.push(urlStr);
    } catch {}
  }
  return purged;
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
  const origin = request?.headers?.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  const corsHeaders = buildCorsHeaders(origin);

  const authz = await assertMediaWriteAuthorized(request, env, {
    fetcher,
    verifyFn: context.verifyFn,
    loadAdminFn: context.loadAdminFn
  });
  if (!authz.ok) {
    const extraHeaders = authz.clearCookieHeader
      ? { ...corsHeaders, 'Set-Cookie': authz.clearCookieHeader }
      : corsHeaders;
    return jsonResponse(
      {
        ok: false,
        error: authz.error || 'FORBIDDEN',
        ...(authz.reason ? { reason: authz.reason } : {}),
        ...(authz.message ? { message: authz.message } : {})
      },
      authz.status || 403,
      extraHeaders
    );
  }

  const authHdr = request.headers.get('Authorization') || '';
  const idToken = authHdr.startsWith('Bearer ') ? authHdr.slice(7).trim() : '';

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400, corsHeaders);
  }

  const action = String(body?.action || '').trim().toLowerCase();
  const driver = String(env?.MEDIA_DRIVER || 'gdrive').toLowerCase();

  // Action 3: Clean delete of an uploaded R2 media key + purge Edge Cache on both canonical & request origin
  if (action === 'delete_r2') {
    const key = String(body?.key || '').trim().replace(/^\/+/, '');
    if (!SAFE_DELETE_KEY_RE.test(key) || key.includes('..') || key.includes('\\')) {
      return jsonResponse({ ok: false, error: 'INVALID_MEDIA_KEY' }, 400, corsHeaders);
    }
    if (!env?.TT_MEDIA_R2 || typeof env.TT_MEDIA_R2.delete !== 'function') {
      return jsonResponse({ ok: false, error: 'R2_BINDING_NOT_CONFIGURED' }, 503, corsHeaders);
    }
    await env.TT_MEDIA_R2.delete(key);
    const purgedUrls = await purgeDeletedR2EdgeCaches(context, request, env, key);
    return jsonResponse({ ok: true, deleted: true, key, purgedUrls }, 200, corsHeaders);
  }

  const folder = String(body?.folder || 'general').replace(/[^a-z0-9_-]/gi, '').slice(0, 48) || 'general';
  const safeName = String(body?.fileName || 'media').replace(/[^a-z0-9._-]/gi, '_').replace(/\.(?:webp|jpg|jpeg|png|gif)$/i, '').slice(0, 50) || 'media';

  // Action 2: Server-side Google Drive / HTTPS image import directly into Cloudflare R2 (SSRF-safe hop validation)
  if (action === 'import_drive_url') {
    if (!env?.TT_MEDIA_R2 || typeof env.TT_MEDIA_R2.put !== 'function') {
      return jsonResponse({ ok: false, error: 'R2_BINDING_NOT_CONFIGURED' }, 503, corsHeaders);
    }
    const sourceUrl = String(body?.sourceUrl || '').trim();
    if (!sourceUrl || !/^https?:\/\//i.test(sourceUrl)) {
      return jsonResponse({ ok: false, error: 'INVALID_SOURCE_URL', message: 'Vui lòng dán đường dẫn ảnh HTTPS hợp lệ.' }, 400, corsHeaders);
    }
    if (/drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\//i.test(sourceUrl)) {
      return jsonResponse({
        ok: false,
        error: 'DRIVE_FOLDER_NOT_SINGLE_IMAGE',
        message: 'Đây là link THƯ MỤC Google Drive. Vui lòng dán link từng file ảnh Drive hoặc đồng bộ album thư mục.'
      }, 400, corsHeaders);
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
    let lastBlockedErr = null;
    for (const candidate of candidates) {
      const safeRes = await fetchSafePublicImage(candidate, {
        fetchFn: fetcher,
        maxRedirects: 3,
        maxBytes: 4_000_000,
        allowedMimes: ALLOWED_MIME
      });
      if (safeRes.ok && safeRes.bytes && safeRes.mime) {
        fetchedBytes = safeRes.bytes;
        fetchedMime = safeRes.mime;
        break;
      }
      if (safeRes.error === 'SSRF_URL_BLOCKED' || safeRes.error === 'TOO_MANY_REDIRECTS' || safeRes.error === 'IMAGE_TOO_LARGE') {
        lastBlockedErr = safeRes;
        if (!driveId) break;
      }
    }

    if (!fetchedBytes || !fetchedMime) {
      if (lastBlockedErr) {
        return jsonResponse({
          ok: false,
          error: lastBlockedErr.error,
          ...(lastBlockedErr.reason ? { reason: lastBlockedErr.reason } : {}),
          message: lastBlockedErr.message || 'Liên kết ảnh bị chặn vì lý do bảo mật.'
        }, lastBlockedErr.status || 400, corsHeaders);
      }
      return jsonResponse({
        ok: false,
        error: 'DRIVE_IMPORT_FAILED',
        message: 'Không tải được ảnh từ link Drive/HTTPS (kiểm tra file đã bật chia sẻ "Bất kỳ ai có liên kết đều xem được").'
      }, 502, corsHeaders);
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
    }, 200, corsHeaders);
  }

  // Action 1: Standard local WebP/JPEG/PNG upload -> R2 / Dual / GDrive
  const dataUrl = String(body?.dataUrl || '');
  const m = dataUrl.match(/^data:(image\/(?:webp|jpeg|png|gif));base64,([A-Za-z0-9+/=]+)$/);
  if (!m || !ALLOWED_MIME.has(m[1])) {
    return jsonResponse({ ok: false, error: 'UNSUPPORTED_IMAGE_FORMAT' }, 400, corsHeaders);
  }
  const mime = m[1];
  const ext = extFromMime(mime);
  const rawBytes = b64uDecodeBytes(m[2].replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
  if (rawBytes.length > 1_600_000) {
    return jsonResponse({ ok: false, error: 'IMAGE_TOO_LARGE', maxBytes: 1_600_000 }, 413, corsHeaders);
  }

  const objectKey = `${folder}/${Date.now()}_${safeName}.${ext}`;

  let r2Url = '';
  let driveResult = null;

  // Branch R2 or Dual
  if ((driver === 'r2' || driver === 'dual') && env?.TT_MEDIA_R2 && typeof env.TT_MEDIA_R2.put === 'function') {
    await env.TT_MEDIA_R2.put(objectKey, rawBytes, {
      httpMetadata: { contentType: mime, cacheControl: 'public, max-age=31536000, immutable' }
    });
    r2Url = buildR2PublicUrl(env.R2_PUBLIC_BASE, objectKey);
  } else if (driver === 'r2') {
    return jsonResponse({ ok: false, error: 'R2_BINDING_NOT_CONFIGURED' }, 503, corsHeaders);
  }

  // Branch GDrive or Dual
  if (driver === 'gdrive' || driver === 'dual') {
    const gasUrl = env?.GAS_WEB_APP_URL || '';
    if (!gasUrl) {
      if (r2Url) return jsonResponse({ ok: true, driver: 'r2', url: r2Url, r2Url, key: objectKey }, 200, corsHeaders);
      return jsonResponse({ ok: false, error: 'GAS_URL_NOT_CONFIGURED' }, 503, corsHeaders);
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
        return jsonResponse({ ok: true, driver: 'r2', url: r2Url, r2Url, key: objectKey, driveMirrorWarning: true }, 200, corsHeaders);
      }
      return jsonResponse({ ok: false, error: driveResult?.error || 'GDRIVE_UPLOAD_FAILED' }, 502, corsHeaders);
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
  }, 200, corsHeaders);
}
