/**
 * Times Travel CTV v6.8.32 — Cloudflare R2 & Drive Image Serving Gateway (functions/api/media-img.js)
 * - GET/HEAD /api/media-img?k=<objectKey> -> reads from Cloudflare R2 (TT_MEDIA_R2) with Cloudflare Edge Cache (1 year immutable, 0 R2 Class B ops on cache hit!)
 * - GET/HEAD /api/media-img?driveId=<id>  -> same-origin Edge cached proxy for Google Drive image IDs (prevents Safari/Zalo 3rd-party cookie 403 & Drive 429 bursts)
 */

const SAFE_KEY_RE = /^[a-zA-Z0-9][a-zA-Z0-9/_.-]{2,180}\.(?:webp|jpg|jpeg|png|gif)$/i;
const SAFE_DRIVE_ID_RE = /^[a-zA-Z0-9_-]{15,80}$/;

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
  const h = new Headers({
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
    'Access-Control-Allow-Origin': '*',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'X-Content-Type-Options': 'nosniff',
    ...extra
  });
  return h;
}

async function handleImageRequest(context, isHead = false) {
  const { request, env } = context || {};
  const fetcher = context?.fetcher || fetch;
  const url = new URL(request.url);
  const rawKey = String(url.searchParams.get('k') || '').trim().replace(/^\/+/, '');
  const driveId = String(url.searchParams.get('driveId') || '').trim();

  if (!rawKey && !driveId) {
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
        if (isHead) {
          return new Response(null, { status: hit.status, headers: hit.headers });
        }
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
    if (!obj) {
      return new Response(JSON.stringify({ ok: false, error: 'MEDIA_NOT_FOUND' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
      });
    }

    const contentType = obj.httpMetadata?.contentType || mimeFromKey(rawKey);
    const extra = { 'X-Media-Source': 'cloudflare-r2' };
    if (obj.httpEtag) extra.ETag = obj.httpEtag;
    if (Number.isFinite(obj.size)) extra['Content-Length'] = String(obj.size);

    const headers = buildHeaders(contentType, 'public, max-age=31536000, immutable', extra);
    if (isHead) {
      return new Response(null, { status: 200, headers });
    }

    const bytes = typeof obj.arrayBuffer === 'function' ? await obj.arrayBuffer() : obj.body;
    const resp = new Response(bytes, { status: 200, headers });
    if (edgeCache && typeof edgeCache.put === 'function') {
      const p = edgeCache.put(cacheReq, resp.clone()).catch(() => {});
      if (typeof context?.waitUntil === 'function') context.waitUntil(p);
      else await p;
    }
    return resp;
  }

  // 2. Drive Proxy mode: Same-origin Edge cached proxy for Google Drive image IDs
  if (!SAFE_DRIVE_ID_RE.test(driveId)) {
    return new Response(JSON.stringify({ ok: false, error: 'INVALID_DRIVE_ID' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  }
  const widthParam = Number(url.searchParams.get('w') || 1200);
  const w = Number.isFinite(widthParam) ? Math.min(1800, Math.max(240, Math.round(widthParam))) : 1200;
  const candidates = [
    `https://lh3.googleusercontent.com/d/${driveId}=w${w}`,
    `https://drive.google.com/thumbnail?id=${driveId}&sz=w${w}`
  ];

  for (const upstreamUrl of candidates) {
    try {
      const up = await fetcher(upstreamUrl, { method: 'GET', redirect: 'follow' });
      const ct = String(up.headers?.get?.('content-type') || '').toLowerCase();
      if (!up.ok || !ct.startsWith('image/')) continue;
      const bytes = await up.arrayBuffer();
      if (!bytes || bytes.byteLength < 64) continue;
      const headers = buildHeaders(ct.split(';')[0].trim(), 'public, max-age=86400, stale-while-revalidate=604800', {
        'X-Media-Source': 'drive-edge-proxy',
        'Content-Length': String(bytes.byteLength)
      });
      if (isHead) return new Response(null, { status: 200, headers });
      const resp = new Response(bytes, { status: 200, headers });
      if (edgeCache && typeof edgeCache.put === 'function') {
        const p = edgeCache.put(cacheReq, resp.clone()).catch(() => {});
        if (typeof context?.waitUntil === 'function') context.waitUntil(p);
        else await p;
      }
      return resp;
    } catch {}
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
