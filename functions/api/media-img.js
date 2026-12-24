/**
 * Times Travel CTV v6.8.33 — Cloudflare R2 & Auto-Mirror Drive Image Serving Gateway (functions/api/media-img.js)
 * - GET/HEAD /api/media-img?k=<objectKey> -> serves from Cloudflare R2 (TT_MEDIA_R2) with Cloudflare Edge Cache (1y immutable).
 *   If key matches drive/<driveId>.(jpg|webp|png) and is not yet in R2, automatically fetches from Google Drive ONCE,
 *   persists permanently into R2 (via waitUntil), and serves HTTP 200 (zero broken images!).
 * - GET/HEAD /api/media-img?driveId=<id>  -> checks R2 drive/<id>.jpg first; on miss, fetches from Drive & auto-persists to R2.
 */

const SAFE_KEY_RE = /^[a-zA-Z0-9][a-zA-Z0-9/_.-]{2,180}\.(?:webp|jpg|jpeg|png|gif)$/i;
const SAFE_DRIVE_ID_RE = /^[a-zA-Z0-9_-]{15,80}$/;
const DRIVE_KEY_RE = /^drive\/([a-zA-Z0-9_-]{15,80})\.(?:jpg|jpeg|webp|png)$/i;

function getEdgeCache(context) {
  if (context?.edgeCache) return context.edgeCache;
  try {
    if (typeof caches !== 'undefined' && caches && caches.default) return caches.default;
  } catch {}
  return null;
}

function mimeFromKey(key) {
  const lower = String(key || '').toLowerCase();
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.gif')) return 'image/gif';
  return 'image/jpeg';
}

function buildHeaders(contentType, cacheControl, extra = {}) {
  return new Headers({
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
    'Access-Control-Allow-Origin': '*',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'X-Content-Type-Options': 'nosniff',
    ...extra
  });
}

async function fetchDriveImageBytes(driveId, width, fetcher) {
  const w = Number.isFinite(width) ? Math.min(1800, Math.max(240, Math.round(width))) : 1400;
  const candidates = [
    `https://lh3.googleusercontent.com/d/${driveId}=w${w}-rw`,
    `https://lh3.googleusercontent.com/d/${driveId}=w${w}`,
    `https://drive.google.com/thumbnail?id=${driveId}&sz=w${w}`
  ];
  for (const upstreamUrl of candidates) {
    try {
      const up = await fetcher(upstreamUrl, { method: 'GET', redirect: 'follow' });
      const ct = String(up.headers?.get?.('content-type') || '').toLowerCase().split(';')[0].trim();
      if (!up.ok || !ct.startsWith('image/')) continue;
      const bytes = await up.arrayBuffer();
      if (!bytes || bytes.byteLength < 64) continue;
      return { bytes, contentType: ct === 'image/jpg' ? 'image/jpeg' : ct };
    } catch {}
  }
  return null;
}

async function serveR2Object(obj, fallbackKey, cacheReq, edgeCache, context, isHead) {
  const contentType = obj.httpMetadata?.contentType || mimeFromKey(fallbackKey);
  const extra = { 'X-Media-Source': 'cloudflare-r2' };
  if (obj.httpEtag) extra.ETag = obj.httpEtag;
  if (Number.isFinite(obj.size)) extra['Content-Length'] = String(obj.size);

  const headers = buildHeaders(contentType, 'public, max-age=31536000, immutable', extra);
  if (isHead) return new Response(null, { status: 200, headers });

  const bytes = typeof obj.arrayBuffer === 'function' ? await obj.arrayBuffer() : obj.body;
  const resp = new Response(bytes, { status: 200, headers });
  if (edgeCache && typeof edgeCache.put === 'function') {
    const p = edgeCache.put(cacheReq, resp.clone()).catch(() => {});
    if (typeof context?.waitUntil === 'function') context.waitUntil(p);
    else await p;
  }
  return resp;
}

async function handleImageRequest(context, isHead = false) {
  const { request, env } = context || {};
  const fetcher = context?.fetcher || fetch;
  const url = new URL(request.url);
  const rawKey = String(url.searchParams.get('k') || '').trim().replace(/^\/+/, '');
  const driveIdParam = String(url.searchParams.get('driveId') || '').trim();

  if (!rawKey && !driveIdParam) {
    return new Response(JSON.stringify({ ok: false, error: 'MISSING_KEY_OR_DRIVE_ID' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  }

  const edgeCache = getEdgeCache(context);
  const cacheReq = new Request(url.toString(), { method: 'GET' });
  if (edgeCache && typeof edgeCache.match === 'function') {
    try {
      const hit = await edgeCache.match(cacheReq);
      if (hit) {
        if (isHead) return new Response(null, { status: hit.status, headers: hit.headers });
        return hit;
      }
    } catch {}
  }

  // 1. Primary mode: Serve directly from Cloudflare R2 bucket TT_MEDIA_R2
  if (rawKey) {
    if (!SAFE_KEY_RE.test(rawKey) || rawKey.includes('..') || rawKey.includes('\\')) {
      return new Response(JSON.stringify({ ok: false, error: 'INVALID_MEDIA_KEY' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
      });
    }
    if (!env?.TT_MEDIA_R2 || typeof env.TT_MEDIA_R2.get !== 'function') {
      return new Response(JSON.stringify({ ok: false, error: 'R2_BINDING_NOT_CONFIGURED' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
      });
    }

    const obj = await env.TT_MEDIA_R2.get(rawKey);
    if (obj) {
      return serveR2Object(obj, rawKey, cacheReq, edgeCache, context, isHead);
    }

    // Zero-miss auto-mirror fallback for deterministic drive/<driveId>.jpg keys
    const dm = DRIVE_KEY_RE.exec(rawKey);
    if (dm) {
      const fetched = await fetchDriveImageBytes(dm[1], 1400, fetcher);
      if (fetched) {
        if (typeof env.TT_MEDIA_R2.put === 'function') {
          const putPromise = env.TT_MEDIA_R2.put(rawKey, fetched.bytes.slice(0), {
            httpMetadata: { contentType: fetched.contentType, cacheControl: 'public, max-age=31536000, immutable' }
          }).catch(() => {});
          if (typeof context?.waitUntil === 'function') context.waitUntil(putPromise);
          else await putPromise;
        }
        const headers = buildHeaders(fetched.contentType, 'public, max-age=31536000, immutable', {
          'X-Media-Source': 'drive-auto-mirrored-r2',
          'Content-Length': String(fetched.bytes.byteLength)
        });
        if (isHead) return new Response(null, { status: 200, headers });
        const resp = new Response(fetched.bytes, { status: 200, headers });
        if (edgeCache && typeof edgeCache.put === 'function') {
          const p = edgeCache.put(cacheReq, resp.clone()).catch(() => {});
          if (typeof context?.waitUntil === 'function') context.waitUntil(p);
          else await p;
        }
        return resp;
      }
    }

    return new Response(JSON.stringify({ ok: false, error: 'MEDIA_NOT_FOUND' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
    });
  }

  // 2. Drive Proxy mode: Check R2 first; on miss, fetch from Drive & auto-persist to R2
  if (!SAFE_DRIVE_ID_RE.test(driveIdParam)) {
    return new Response(JSON.stringify({ ok: false, error: 'INVALID_DRIVE_ID' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  }
  const r2DriveKey = `drive/${driveIdParam}.webp`;
  if (env?.TT_MEDIA_R2 && typeof env.TT_MEDIA_R2.get === 'function') {
    const cachedObj = (await env.TT_MEDIA_R2.get(r2DriveKey).catch(() => null))
      || (await env.TT_MEDIA_R2.get(`drive/${driveIdParam}.jpg`).catch(() => null));
    if (cachedObj) {
      return serveR2Object(cachedObj, r2DriveKey, cacheReq, edgeCache, context, isHead);
    }
  }

  const widthParam = Number(url.searchParams.get('w') || 1400);
  const fetched = await fetchDriveImageBytes(driveIdParam, widthParam, fetcher);
  if (fetched) {
    if (env?.TT_MEDIA_R2 && typeof env.TT_MEDIA_R2.put === 'function') {
      const putPromise = env.TT_MEDIA_R2.put(r2DriveKey, fetched.bytes.slice(0), {
        httpMetadata: { contentType: fetched.contentType, cacheControl: 'public, max-age=31536000, immutable' }
      }).catch(() => {});
      if (typeof context?.waitUntil === 'function') context.waitUntil(putPromise);
      else await putPromise;
    }
    const headers = buildHeaders(fetched.contentType, 'public, max-age=86400, stale-while-revalidate=604800', {
      'X-Media-Source': env?.TT_MEDIA_R2 ? 'drive-auto-mirrored-r2' : 'drive-edge-proxy',
      'Content-Length': String(fetched.bytes.byteLength)
    });
    if (isHead) return new Response(null, { status: 200, headers });
    const resp = new Response(fetched.bytes, { status: 200, headers });
    if (edgeCache && typeof edgeCache.put === 'function') {
      const p = edgeCache.put(cacheReq, resp.clone()).catch(() => {});
      if (typeof context?.waitUntil === 'function') context.waitUntil(p);
      else await p;
    }
    return resp;
  }

  return new Response(JSON.stringify({ ok: false, error: 'DRIVE_IMAGE_UNAVAILABLE' }), {
    status: 502,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

export async function onRequestGet(context) {
  return handleImageRequest(context, false);
}

export async function onRequestHead(context) {
  return handleImageRequest(context, true);
}
