/**
 * Times Travel CTV v6.8 — Hotel Media Save & Auto-Spillover Slimming API (functions/api/hotel-media.js)
 * - RS256 Firebase ID Token + real-time Firestore RBAC (isSuperAdmin || design_media || edit_hotel_sync)
 * - Writes full hotel media payload into portal_media/{hotelId} with fresh mediaRev
 * - Slims design.hotelMedia[hotelId] in portal_public/design to < 200 B (thumbnail, coverFit, coverPosition, mediaRev)
 * - Auto-Spillover Slimming when portal_public/design > 750 KB:
 *     Phase 1: Spill up to 10 heaviest entries to portal_media/{id}
 *     Phase 2: ONLY slim entries whose portal_media write succeeded 100%; failed (500) docs remain untouched in design!
 * - CAS retry up to 3x via PATCH ?currentDocument.updateTime=...
 * - Bumps portal_public/stamp & invalidates Cloudflare Edge caches immediately
 */
import {
  getCachedGoogleSaAccessToken,
  parseFirestoreDoc,
  toFirestoreValue,
  isAllowedOrigin,
  jsonResponse
} from '../_lib/edgeAuth.js';
import { assertMediaWriteAuthorized } from '../_lib/opsPolicyGuards.js';
import { invalidatePublicEdgeCaches } from './catalog-edge.js';
import { upsertMediaThumbsLaneDoc } from './media-migrate-r2.js';

const HOTEL_ID_RE = /^[a-z0-9_-]{1,80}$/i;
export const MAX_HOTEL_MEDIA_PAYLOAD_BYTES = 262_144;
const SPILLOVER_THRESHOLD_BYTES = 750 * 1024;
const MAX_SPILLOVER_DOCS = 10;
const MAX_CAS_RETRIES = 3;
const PORTAL_MEDIA_DRIVE_SOFT_MAX_BYTES = 650 * 1024;

const DEFAULT_DRIVE_GROUPS = new Set([
  '',
  'ảnh khách sạn',
  'album khách sạn',
  'ảnh nổi bật'
]);

const enc = new TextEncoder();

function utf8ByteLength(str) {
  return enc.encode(String(str || '')).length;
}

function canonicalMediaDedupeKey(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  if (/^gdrive:[A-Za-z0-9_-]{12,}$/i.test(s)) return `gdrive:${s.slice(7)}`;
  const patterns = [
    /\/api\/media-img\?[^#\s]*\bk=drive(?:%2F|\/)([A-Za-z0-9_-]{12,})\.(?:jpg|jpeg|webp|png)/i,
    /\/api\/media-img\?[^#\s]*\bdriveId=([A-Za-z0-9_-]{12,})/i,
    /lh3\.googleusercontent\.com\/d\/([A-Za-z0-9_-]{12,})/i,
    /drive\.google\.com\/file\/d\/([A-Za-z0-9_-]{12,})/i,
    /drive\.google\.com\/(?:uc|thumbnail|open)\?[^#\s]*\bid=([A-Za-z0-9_-]{12,})/i,
    /drive\.usercontent\.google\.com\/download\?[^#\s]*\bid=([A-Za-z0-9_-]{12,})/i,
    /docs\.google\.com\/uc\?[^#\s]*\bid=([A-Za-z0-9_-]{12,})/i
  ];
  for (const rx of patterns) {
    const m = s.match(rx);
    if (m && m[1]) return `gdrive:${m[1]}`;
  }
  try {
    const u = new URL(s);
    const path = u.pathname.replace(/\/+$/, '') || '/';
    return `${u.protocol.toLowerCase()}//${u.host.toLowerCase()}${path}${u.search}`;
  } catch {
    return s.replace(/#.*$/, '').trim();
  }
}

function pruneRedundantDrivePhotos(existingDrivePhotos, orderedUrls) {
  if (!Array.isArray(existingDrivePhotos) || !existingDrivePhotos.length) return [];
  const urlByKey = new Map();
  for (const u of (Array.isArray(orderedUrls) ? orderedUrls : [])) {
    const k = canonicalMediaDedupeKey(u);
    if (k && !urlByKey.has(k)) urlByKey.set(k, u);
  }
  const kept = [];
  const seenKeys = new Set();
  for (const item of existingDrivePhotos) {
    if (!item || typeof item !== 'object') continue;
    const rawUrl = String(item.url || item.thumb || '').trim();
    if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) continue;
    const k = canonicalMediaDedupeKey(rawUrl);
    if (!k || !urlByKey.has(k) || seenKeys.has(k)) continue;
    const group = String(item.group || '').trim().slice(0, 100);
    const folderPath = String(item.folderPath || '').trim().slice(0, 200);
    // Drop entries carrying no folder grouping metadata (100% redundant with orderedUrls)
    if (!folderPath && DEFAULT_DRIVE_GROUPS.has(group.toLowerCase())) continue;
    seenKeys.add(k);
    const compact = { url: urlByKey.get(k) };
    const id = String(item.id || '').trim().slice(0, 120);
    const name = String(item.name || '').trim().slice(0, 120);
    if (id) compact.id = id;
    if (name) compact.name = name;
    if (group) compact.group = group;
    if (folderPath) compact.folderPath = folderPath;
    kept.push(compact);
    if (kept.length >= 400) break;
  }
  return kept;
}

function getDefaultEdgeCache(context) {
  if (context?.edgeCache) return context.edgeCache;
  try {
    if (typeof caches !== 'undefined' && caches && caches.default) return caches.default;
  } catch {}
  return null;
}

function containsDataUri(val, depth = 0) {
  if (depth > 8 || val === null || val === undefined) return false;
  if (typeof val === 'string') {
    return /^data:/i.test(val.trim());
  }
  if (Array.isArray(val)) {
    for (const item of val) {
      if (containsDataUri(item, depth + 1)) return true;
    }
    return false;
  }
  if (typeof val === 'object') {
    for (const [k, v] of Object.entries(val)) {
      if (/^data:/i.test(String(k || '').trim())) return true;
      if (containsDataUri(v, depth + 1)) return true;
    }
  }
  return false;
}

function sanitizeUrlList(raw, maxLen = 400) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    const url = typeof item === 'string'
      ? item.trim()
      : (item && typeof item === 'object' ? String(item.url || item.thumb || '').trim() : '');
    if (!url || url.length > 1000) continue;
    if (!/^https?:\/\//i.test(url)) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    out.push(url);
    if (out.length >= maxLen) break;
  }
  return out;
}

function sanitizeStringList(raw, maxLen = 400) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const s = item.trim().slice(0, 200);
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
    if (out.length >= maxLen) break;
  }
  return out;
}

function sanitizePhotoMeta(raw, maxLen = 400) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (count >= maxLen) break;
    const key = String(k || '').trim().slice(0, 300);
    if (!key || !v || typeof v !== 'object' || Array.isArray(v)) continue;
    const clean = {};
    if (v.caption !== undefined) clean.caption = String(v.caption || '').trim().slice(0, 180);
    if (v.roomName !== undefined) clean.roomName = String(v.roomName || '').trim().slice(0, 120);
    if (v.roomLabel !== undefined) clean.roomLabel = String(v.roomLabel || '').trim().slice(0, 120);
    if (v.roomLabelVerified !== undefined) clean.roomLabelVerified = Boolean(v.roomLabelVerified);
    if (v.tag !== undefined) clean.tag = String(v.tag || '').trim().slice(0, 60);
    if (v.folderName !== undefined) clean.folderName = String(v.folderName || '').trim().slice(0, 100);
    if (v.folderPath !== undefined) clean.folderPath = String(v.folderPath || '').trim().slice(0, 200);
    if (v.hidden !== undefined) clean.hidden = Boolean(v.hidden);
    if (v.hasPeople !== undefined) clean.hasPeople = Boolean(v.hasPeople);
    if (v.subjectType !== undefined) clean.subjectType = String(v.subjectType || '').trim().slice(0, 40);
    if (v.fit !== undefined) clean.fit = String(v.fit || '').trim().slice(0, 20);
    if (v.position !== undefined) clean.position = String(v.position || '').trim().slice(0, 40);
    out[key] = clean;
    count++;
  }
  return out;
}

function toFsFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (v !== undefined) fields[k] = toFirestoreValue(v);
  }
  return fields;
}

function buildSlimHotelMediaEntry({
  thumbnail = '',
  coverFit = '',
  coverPosition = '',
  mediaRev = '',
  cardThumbUrl = '',
  manualPhotoLock = false
} = {}) {
  const slim = {};
  const thumb = String(thumbnail || '').trim();
  const fit = String(coverFit || '').trim().slice(0, 20);
  const pos = String(coverPosition || '').trim().slice(0, 40);
  const rev = String(mediaRev || '').trim().slice(0, 40);
  const cThumb = String(cardThumbUrl || '').trim();
  // Keep slim entry strictly compact (< 460 B): omit data URLs or excessively long thumbnails from design index
  if (thumb && !/^data:/i.test(thumb) && thumb.length <= 280) {
    slim.thumbnail = thumb;
  }
  if (fit) slim.coverFit = fit;
  if (pos) slim.coverPosition = pos;
  if (rev) slim.mediaRev = rev;
  if (manualPhotoLock === true && utf8ByteLength(JSON.stringify({ ...slim, manualPhotoLock: true })) < 460) {
    slim.manualPhotoLock = true;
  }
  if (cThumb && /^https?:\/\//i.test(cThumb) && cThumb.length <= 280) {
    if (utf8ByteLength(JSON.stringify({ ...slim, cardThumbUrl: cThumb })) < 460) {
      slim.cardThumbUrl = cThumb;
    }
  }
  return slim;
}

function isHeavyHotelMediaEntry(entry) {
  if (!entry || typeof entry !== 'object') return false;
  if (Array.isArray(entry.orderedUrls) && entry.orderedUrls.length > 0) return true;
  if (Array.isArray(entry.drivePhotos) && entry.drivePhotos.length > 0) return true;
  if (Array.isArray(entry.customUploads) && entry.customUploads.length > 0) return true;
  if (Array.isArray(entry.pinnedOrder) && entry.pinnedOrder.length > 0) return true;
  if (entry.photoMeta && typeof entry.photoMeta === 'object' && Object.keys(entry.photoMeta).length > 0) return true;
  return utf8ByteLength(JSON.stringify(entry)) > 220;
}

async function upsertPortalMediaDoc(fsBase, hotelId, patchFields, saToken, fetcher, { clearDrivePhotos = false } = {}) {
  const docUrl = `${fsBase}/portal_media/${encodeURIComponent(hotelId)}`;
  let existing = {};
  const getRes = await fetcher(docUrl, {
    method: 'GET',
    headers: { Authorization: `Bearer ${saToken}` }
  });
  if (getRes.ok) {
    existing = parseFirestoreDoc(await getRes.json().catch(() => null)) || {};
  } else if (getRes.status !== 404) {
    return { ok: false, status: getRes.status, error: `MEDIA_READ_${getRes.status}` };
  }

  const merged = {
    ...existing,
    ...patchFields,
    hotelId
  };
  if (clearDrivePhotos) {
    delete merged.drivePhotos;
  } else if (Array.isArray(patchFields.orderedUrls) && Array.isArray(merged.drivePhotos)) {
    const pruned = pruneRedundantDrivePhotos(merged.drivePhotos, patchFields.orderedUrls);
    if (pruned.length > 0) {
      merged.drivePhotos = pruned;
      if (utf8ByteLength(JSON.stringify(merged)) > PORTAL_MEDIA_DRIVE_SOFT_MAX_BYTES) {
        delete merged.drivePhotos;
      }
    } else {
      delete merged.drivePhotos;
    }
  }

  const patchRes = await fetcher(docUrl, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${saToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ fields: toFsFields(merged) })
  });
  if (!patchRes.ok) {
    return { ok: false, status: patchRes.status, error: `MEDIA_WRITE_${patchRes.status}` };
  }
  return { ok: true, doc: merged };
}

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

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;
  const edgeCache = getDefaultEdgeCache(context);
  const origin = request?.headers?.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  const corsHeaders = buildCorsHeaders(origin);

  // 1 & 2. Strict RS256 Firebase Bearer + X-TT-Pilot-Persona + Real-time Firestore RBAC (blocks CTV & Sales)
  const authz = await assertMediaWriteAuthorized(request, env, {
    fetcher,
    verifyFn: context.verifyFn,
    loadAdminFn: context.loadAdminFn
  });
  if (!authz.ok) {
    const errCode = authz.error === 'FORBIDDEN' ? 'FORBIDDEN_HOTEL_MEDIA' : (authz.error || 'FORBIDDEN_HOTEL_MEDIA');
    const extraHeaders = authz.clearCookieHeader
      ? { ...corsHeaders, 'Set-Cookie': authz.clearCookieHeader }
      : corsHeaders;
    return jsonResponse(
      {
        ok: false,
        error: errCode,
        ...(authz.reason ? { reason: authz.reason } : {}),
        ...(authz.upstreamStatus ? { upstreamStatus: authz.upstreamStatus } : {}),
        ...(authz.message ? { message: authz.message } : {})
      },
      authz.status || 403,
      extraHeaders
    );
  }

  // 3. Enforce real UTF-8 byte ceiling (anti-chunked bypass) & parse request body before upstream I/O
  const headerCl = Number(request?.headers?.get?.('Content-Length') || 0);
  if (Number.isFinite(headerCl) && headerCl > MAX_HOTEL_MEDIA_PAYLOAD_BYTES) {
    return jsonResponse(
      { ok: false, error: 'PAYLOAD_TOO_LARGE', maxBytes: MAX_HOTEL_MEDIA_PAYLOAD_BYTES },
      413,
      corsHeaders
    );
  }

  let rawText = '';
  try {
    rawText = await request.text();
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400, corsHeaders);
  }
  if (utf8ByteLength(rawText) > MAX_HOTEL_MEDIA_PAYLOAD_BYTES) {
    return jsonResponse(
      { ok: false, error: 'PAYLOAD_TOO_LARGE', maxBytes: MAX_HOTEL_MEDIA_PAYLOAD_BYTES },
      413,
      corsHeaders
    );
  }

  let body;
  try {
    body = JSON.parse(rawText);
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400, corsHeaders);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400, corsHeaders);
  }

  const hotelId = String(body.hotelId || '').trim();
  if (!hotelId || !HOTEL_ID_RE.test(hotelId)) {
    return jsonResponse({ ok: false, error: 'INVALID_HOTEL_ID' }, 400, corsHeaders);
  }

  // Strictly forbid storing data: Base64 URIs in Firestore
  if (containsDataUri(body)) {
    return jsonResponse({ ok: false, error: 'BASE64_FORBIDDEN' }, 400, corsHeaders);
  }

  const emailLower = String(authz.actor?.email || '').trim().toLowerCase();
  const projectId = String(env?.FIREBASE_PROJECT_ID || env?.FB_PROJECT_ID || 'timestravelctv');
  const fsBase = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;
  let saToken;
  try {
    saToken = await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
  } catch {
    return jsonResponse({ ok: false, error: 'UPSTREAM_READ_FAILED' }, 503, corsHeaders);
  }

  let cardThumbUrl;
  if (body.cardThumbUrl !== undefined) {
    const rawCardThumb = String(body.cardThumbUrl || '').trim();
    if (rawCardThumb) {
      if (!/^https?:\/\//i.test(rawCardThumb) || rawCardThumb.length > 1000) {
        return jsonResponse({ ok: false, error: 'INVALID_CARD_THUMB_URL' }, 400, corsHeaders);
      }
    }
    cardThumbUrl = rawCardThumb;
  }

  const clearDrivePhotos = body.clearDrivePhotos === true
    || body.drivePhotos === null
    || (Array.isArray(body.drivePhotos) && body.drivePhotos.length === 0);

  const nowMs = Number(context.nowMs || Date.now());
  const nowIso = new Date(nowMs).toISOString();
  const mediaRev = String(body.mediaRev || `mrev-${nowMs}`);

  const orderedUrls = body.orderedUrls !== undefined ? sanitizeUrlList(body.orderedUrls, 400) : undefined;
  const pinnedOrder = body.pinnedOrder !== undefined ? sanitizeStringList(body.pinnedOrder, 400) : undefined;
  const hiddenIds = body.hiddenIds !== undefined ? sanitizeStringList(body.hiddenIds, 400) : undefined;
  const customUploads = body.customUploads !== undefined ? sanitizeUrlList(body.customUploads, 120) : undefined;
  const photoMeta = body.photoMeta !== undefined ? sanitizePhotoMeta(body.photoMeta, 400) : undefined;
  const coverFit = body.coverFit !== undefined
    ? (['cover', 'contain'].includes(String(body.coverFit).trim().toLowerCase()) ? String(body.coverFit).trim().toLowerCase() : '')
    : undefined;
  const coverPosition = body.coverPosition !== undefined ? String(body.coverPosition || '').trim().slice(0, 40) : undefined;
  const coverId = body.coverId !== undefined ? String(body.coverId || '').trim().slice(0, 120) : undefined;

  const hasOrderOrCoverUpdate = (
    orderedUrls !== undefined
    || pinnedOrder !== undefined
    || hiddenIds !== undefined
    || customUploads !== undefined
    || photoMeta !== undefined
    || coverFit !== undefined
    || coverPosition !== undefined
    || coverId !== undefined
  );

  // 4. Write full media document to portal_media/{hotelId}
  //    Updating ONLY cardThumbUrl preserves existing orderedUrls / coverId / photoOrderUpdatedAt untouched.
  const mediaPatch = {
    hotelId,
    mediaRev,
    updatedBy: emailLower,
    updatedAt: nowIso
  };
  if (hasOrderOrCoverUpdate) mediaPatch.photoOrderUpdatedAt = nowIso;
  if (orderedUrls !== undefined) mediaPatch.orderedUrls = orderedUrls;
  if (pinnedOrder !== undefined) mediaPatch.pinnedOrder = pinnedOrder;
  if (hiddenIds !== undefined) mediaPatch.hiddenIds = hiddenIds;
  if (customUploads !== undefined) mediaPatch.customUploads = customUploads;
  if (photoMeta !== undefined) mediaPatch.photoMeta = photoMeta;
  if (coverFit !== undefined) mediaPatch.coverFit = coverFit;
  if (coverPosition !== undefined) mediaPatch.coverPosition = coverPosition;
  if (coverId !== undefined) mediaPatch.coverId = coverId;
  if (cardThumbUrl !== undefined) {
    mediaPatch.cardThumbUrl = cardThumbUrl;
    mediaPatch.cardThumbUpdatedAt = nowIso;
  }
  if (body.manualPhotoLock === false) {
    mediaPatch.manualPhotoLock = false;
  } else if (
    body.manualPhotoLock === true
    || orderedUrls !== undefined
    || pinnedOrder !== undefined
    || coverId !== undefined
    || cardThumbUrl !== undefined
  ) {
    mediaPatch.manualPhotoLock = true;
  }

  let mediaSave;
  try {
    mediaSave = await upsertPortalMediaDoc(fsBase, hotelId, mediaPatch, saToken, fetcher, { clearDrivePhotos });
  } catch {
    return jsonResponse({ ok: false, error: 'MEDIA_WRITE_FAILED' }, 502);
  }
  if (!mediaSave.ok) {
    return jsonResponse({ ok: false, error: 'MEDIA_WRITE_FAILED', upstreamStatus: mediaSave.status }, 502);
  }

  // 5. Update portal_public/design with Auto-Spillover Slimming + CAS (?currentDocument.updateTime=...) retry 3x
  const spilloverThreshold = Math.max(1024, Number(context._spilloverThresholdBytes || SPILLOVER_THRESHOLD_BYTES));
  const casMaxRetries = Math.max(1, Number(context._casMaxRetries || MAX_CAS_RETRIES));

  let finalSlimEntry = null;
  let finalDesignRev = 0;
  let casAttempt = 0;
  let spilloverReport = { triggered: false, attempted: 0, slimmedIds: [], failedIds: [] };
  let designCommitted = false;

  for (let attempt = 0; attempt < casMaxRetries; attempt++) {
    casAttempt = attempt + 1;
    let designRes;
    try {
      designRes = await fetcher(`${fsBase}/portal_public/design`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${saToken}` }
      });
    } catch {
      return jsonResponse({ ok: false, error: 'UPSTREAM_READ_FAILED' }, 503);
    }
    if (designRes.status !== 200 && designRes.status !== 404) {
      return jsonResponse({ ok: false, error: 'UPSTREAM_READ_FAILED', upstreamStatus: designRes.status }, 503);
    }

    let baseDesign;
    let updateTime = '';
    if (designRes.status === 404) {
      baseDesign = {
        heroEnabled: true,
        heroEffect: 'slide',
        heroAutoplayMs: 5000,
        heroSlides: [],
        homeBanners: [],
        hotelMedia: {},
        aiMailConfig: { enabled: false, provider: 'manual' }
      };
    } else {
      const rawDoc = await designRes.json().catch(() => null);
      updateTime = String(rawDoc?.updateTime || '');
      const parsedDoc = parseFirestoreDoc(rawDoc);
      if (!parsedDoc || typeof parsedDoc.json !== 'string' || !parsedDoc.json.trim()) {
        return jsonResponse({ ok: false, error: 'CORRUPT_DESIGN_JSON' }, 500);
      }
      try {
        baseDesign = JSON.parse(parsedDoc.json);
      } catch {
        return jsonResponse({ ok: false, error: 'CORRUPT_DESIGN_JSON' }, 500);
      }
      if (!baseDesign || typeof baseDesign !== 'object' || Array.isArray(baseDesign)) {
        return jsonResponse({ ok: false, error: 'CORRUPT_DESIGN_JSON' }, 500);
      }
    }

    const prevMap = (baseDesign.hotelMedia && typeof baseDesign.hotelMedia === 'object' && !Array.isArray(baseDesign.hotelMedia))
      ? baseDesign.hotelMedia
      : {};
    const prevTarget = (prevMap[hotelId] && typeof prevMap[hotelId] === 'object') ? prevMap[hotelId] : {};

    const resolvedThumb = String(
      body.thumbnail
      || (Array.isArray(orderedUrls) && orderedUrls[0])
      || prevTarget.thumbnail
      || (Array.isArray(prevTarget.orderedUrls) && prevTarget.orderedUrls[0])
      || ''
    ).trim();

    const resolvedCardThumb = cardThumbUrl !== undefined
      ? cardThumbUrl
      : String(mediaSave.doc?.cardThumbUrl || prevTarget.cardThumbUrl || '').trim();
    const resolvedManualLock = body.manualPhotoLock === false
      ? false
      : Boolean(mediaSave.doc?.manualPhotoLock === true || prevTarget.manualPhotoLock === true);

    const slimEntry = buildSlimHotelMediaEntry({
      thumbnail: resolvedThumb,
      coverFit: coverFit !== undefined ? coverFit : (prevTarget.coverFit || ''),
      coverPosition: coverPosition !== undefined ? coverPosition : (prevTarget.coverPosition || ''),
      mediaRev,
      cardThumbUrl: resolvedCardThumb,
      manualPhotoLock: resolvedManualLock
    });

    const nextHotelMedia = { ...prevMap, [hotelId]: slimEntry };
    const nextDesignRev = Math.max(1, Number(baseDesign.designRev || 0)) + 1;
    let nextDesign = {
      ...baseDesign,
      hotelMedia: nextHotelMedia,
      designRev: nextDesignRev,
      updatedAt: nowIso
    };

    // Auto-Spillover Slimming (2-Phase Safe) when design > 750 KB
    const designSizeBefore = utf8ByteLength(JSON.stringify(nextDesign));
    if (designSizeBefore > spilloverThreshold) {
      const candidates = Object.entries(nextHotelMedia)
        .filter(([cid, entry]) => cid !== hotelId && HOTEL_ID_RE.test(cid) && isHeavyHotelMediaEntry(entry))
        .map(([cid, entry]) => ({ cid, entry, size: utf8ByteLength(JSON.stringify(entry)) }))
        .sort((a, b) => b.size - a.size)
        .slice(0, MAX_SPILLOVER_DOCS);

      const slimmedIds = [];
      const failedIds = [];

      // Phase 1: Spill each heavy candidate to portal_media/{cid}
      const phase1Results = await Promise.all(candidates.map(async ({ cid, entry }) => {
        const spillRev = String(entry.mediaRev || `spill-${nowMs}`);
        const spillPatch = {
          hotelId: cid,
          mediaRev: spillRev,
          spilledFromDesignAt: nowIso,
          updatedAt: nowIso
        };
        if (Array.isArray(entry.orderedUrls)) spillPatch.orderedUrls = sanitizeUrlList(entry.orderedUrls, 400);
        if (Array.isArray(entry.pinnedOrder)) spillPatch.pinnedOrder = sanitizeStringList(entry.pinnedOrder, 400);
        if (Array.isArray(entry.hiddenIds)) spillPatch.hiddenIds = sanitizeStringList(entry.hiddenIds, 400);
        if (Array.isArray(entry.customUploads)) spillPatch.customUploads = sanitizeUrlList(entry.customUploads, 120);
        if (entry.photoMeta && typeof entry.photoMeta === 'object') spillPatch.photoMeta = sanitizePhotoMeta(entry.photoMeta, 400);
        if (entry.coverFit) spillPatch.coverFit = String(entry.coverFit).trim().slice(0, 20);
        if (entry.coverPosition) spillPatch.coverPosition = String(entry.coverPosition).trim().slice(0, 40);
        if (entry.coverId) spillPatch.coverId = String(entry.coverId).trim().slice(0, 120);
        if (entry.cardThumbUrl && /^https?:\/\//i.test(String(entry.cardThumbUrl).trim())) {
          spillPatch.cardThumbUrl = String(entry.cardThumbUrl).trim().slice(0, 1000);
        }
        if (entry.cardThumbUpdatedAt) {
          spillPatch.cardThumbUpdatedAt = String(entry.cardThumbUpdatedAt).trim().slice(0, 40);
        }
        if (entry.manualPhotoLock === true) spillPatch.manualPhotoLock = true;

        try {
          const res = await upsertPortalMediaDoc(fsBase, cid, spillPatch, saToken, fetcher);
          return { cid, entry, spillRev, ok: Boolean(res.ok) };
        } catch {
          return { cid, entry, spillRev, ok: false };
        }
      }));

      // Phase 2: ONLY slim candidates whose portal_media write succeeded 100%; failed docs stay 100% intact!
      for (const r of phase1Results) {
        if (r.ok) {
          const thumb = String(
            r.entry.thumbnail
            || (Array.isArray(r.entry.orderedUrls) && r.entry.orderedUrls[0])
            || ''
          ).trim();
          nextHotelMedia[r.cid] = buildSlimHotelMediaEntry({
            thumbnail: thumb,
            coverFit: r.entry.coverFit || '',
            coverPosition: r.entry.coverPosition || '',
            mediaRev: r.spillRev,
            cardThumbUrl: r.entry.cardThumbUrl || '',
            manualPhotoLock: r.entry.manualPhotoLock === true
          });
          slimmedIds.push(r.cid);
        } else {
          // Preserve 100% untouched in design.hotelMedia[r.cid]
          failedIds.push(r.cid);
        }
      }

      nextDesign = { ...nextDesign, hotelMedia: nextHotelMedia };
      spilloverReport = {
        triggered: true,
        attempted: candidates.length,
        slimmedIds,
        failedIds,
        designBytesBefore: designSizeBefore,
        designBytesAfter: utf8ByteLength(JSON.stringify(nextDesign))
      };
    }

    const casQuery = updateTime
      ? `?currentDocument.updateTime=${encodeURIComponent(updateTime)}`
      : '';
    let patchDesignRes;
    try {
      patchDesignRes = await fetcher(`${fsBase}/portal_public/design${casQuery}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${saToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          fields: {
            updatedAt: { stringValue: nowIso },
            json: { stringValue: JSON.stringify(nextDesign) }
          }
        })
      });
    } catch {
      return jsonResponse({ ok: false, error: 'UPSTREAM_WRITE_FAILED' }, 502);
    }

    if (patchDesignRes.ok) {
      finalSlimEntry = slimEntry;
      finalDesignRev = nextDesignRev;
      designCommitted = true;
      break;
    }

    const errBody = await patchDesignRes.text().catch(() => '');
    const isCasConflict = patchDesignRes.status === 409
      || patchDesignRes.status === 412
      || (patchDesignRes.status === 400 && /FAILED_PRECONDITION|updateTime/i.test(errBody));

    if (isCasConflict && attempt + 1 < casMaxRetries) {
      continue;
    }
    return jsonResponse(
      {
        ok: false,
        error: isCasConflict ? 'DESIGN_CAS_CONFLICT' : 'UPSTREAM_WRITE_FAILED',
        upstreamStatus: patchDesignRes.status,
        casAttempts: casAttempt
      },
      isCasConflict ? 409 : 502
    );
  }

  if (!designCommitted) {
    return jsonResponse({ ok: false, error: 'DESIGN_CAS_CONFLICT', casAttempts: casAttempt }, 409);
  }

  // 6. Bump portal_public/stamp & invalidate Cloudflare Edge caches
  const publicHash = `hotelMedia-${nowMs}`;
  try {
    const stampRes = await fetcher(`${fsBase}/portal_public/stamp`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${saToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        fields: {
          publicHash: { stringValue: publicHash },
          scope: { stringValue: 'hotelMedia' },
          updatedAt: { stringValue: nowIso }
        }
      })
    });
    if (!stampRes.ok) {
      return jsonResponse({ ok: false, error: 'STAMP_WRITE_FAILED', upstreamStatus: stampRes.status }, 502);
    }
  } catch {
    return jsonResponse({ ok: false, error: 'STAMP_WRITE_FAILED' }, 502);
  }

  const vaultKey = String(env?.CTV_VAULT_KEY || '').trim();
  // v6.10.0 Lane 1 (Isolated Media Lane): Mirror manual Web cover/thumb update into portal_vault/{vk}/meta/media_thumbs
  if (vaultKey && finalSlimEntry) {
    await upsertMediaThumbsLaneDoc({
      fsBase,
      vaultKey,
      saToken,
      fetcher,
      nowIso,
      updatesByHotelId: {
        [hotelId]: {
          ...(finalSlimEntry.thumbnail ? { thumbnail: finalSlimEntry.thumbnail } : {}),
          ...(finalSlimEntry.cardThumbUrl ? { cardThumbUrl: finalSlimEntry.cardThumbUrl } : {}),
          manualPhotoLock: finalSlimEntry.manualPhotoLock === true,
          respectManualLock: false,
          mh: mediaRev,
          hasAlbum: true,
          updatedAt: nowIso
        }
      }
    }).catch(() => {});
  }
  await invalidatePublicEdgeCaches({ edgeCache, vaultKey, hotelId });

  return jsonResponse({
    ok: true,
    hotelId,
    mediaRev,
    cardThumbUrl: mediaSave.doc?.cardThumbUrl || '',
    cardThumbUpdatedAt: mediaSave.doc?.cardThumbUpdatedAt || '',
    manualPhotoLock: mediaSave.doc?.manualPhotoLock === true,
    entry: finalSlimEntry,
    designRev: finalDesignRev,
    publicHash,
    casAttempts: casAttempt,
    spillover: spilloverReport
  }, 200);
}
