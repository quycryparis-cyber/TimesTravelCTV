/**
 * Times Travel CTV v6.8.33 — Batch Drive-to-R2 Migrator & Apps Script Auto-Ingest Gateway (functions/api/media-migrate-r2.js)
 *
 * Supports 2 permanent automated workflows:
 *   - Flow 1 (Google Sheet -> Apps Script -> R2): action="ingest_hotel_drive" (called by GAS with X-TT-Bridge-Secret or Admin token)
 *   - Full Backfill of all existing Drive links across 330+ hotels & public catalogs:
 *       1. action="scan"             -> audits all portal_media/*, index, design, tickets, landtours for non-R2 Drive URLs
 *       2. action="migrate_batch"    -> downloads pending Drive photos in parallel (deduped by drive/<driveId>.jpg), stores in R2, rewrites Firestore docs
 *       3. action="finalize_indexes" -> rewrites all R2-mirrored Drive URLs in catalog index, design, tickets & landtours + purges Edge cache
 */
import {
  verifyFirebaseIdTokenEdge,
  assertNotLoginLockedEdge,
  getCachedGoogleSaAccessToken,
  parseFirestoreDoc,
  toFirestoreValue,
  timingSafeEqualStr,
  isAllowedOrigin,
  jsonResponse
} from '../_lib/edgeAuth.js';
import { invalidatePublicEdgeCaches } from './catalog-edge.js';
import { isCheckboxRbacSource } from '../_lib/opsSchema.js';
import { hasCheckboxPermission78 } from '../_lib/opsPolicyGuards.js';

const SUPER_ADMIN_EMAIL = 'book.timestravel@gmail.com';
const MAX_HOTEL_DRIVE_PHOTOS = 400;
const HOTEL_ID_RE = /^[a-z0-9_-]{1,80}$/i;
const ALLOWED_MIME = new Set(['image/webp', 'image/jpeg', 'image/png', 'image/gif']);
const PRIORITY_SUBFOLDER_RE = /(?:room|phong|villa|suite|overview|tong\s*quan|exterior|pool|beach|lobby|sanh|photo|anh|hinh|accommodation|facility|amenity)/i;
const LOW_PRIORITY_SUBFOLDER_RE = /(?:mice|event|meeting|menu|brochure|factsheet|video|pdf|contract|bang\s*gia)/i;
const DRIVE_ID_PATTERNS = [
  /lh3\.googleusercontent\.com\/d\/([A-Za-z0-9_-]{12,})/i,
  /drive\.google\.com\/file\/d\/([A-Za-z0-9_-]{12,})/i,
  /drive\.google\.com\/(?:uc|thumbnail|open)\?[^#\s]*\bid=([A-Za-z0-9_-]{12,})/i,
  /drive\.usercontent\.google\.com\/download\?[^#\s]*\bid=([A-Za-z0-9_-]{12,})/i,
  /docs\.google\.com\/uc\?[^#\s]*\bid=([A-Za-z0-9_-]{12,})/i
];

/**
 * Times Travel CTV v6.10.0 — Isolated Media Lane (portal_vault/{vk}/meta/media_thumbs)
 *
 * Writes hotel thumbnail / albumCount / mediaStatus metadata into a dedicated Firestore document
 * completely decoupled from `meta/index` (owned exclusively by the Hotels Price Lane).
 * Uses Firestore CAS (currentDocument.updateTime, 3 retries) + strictly additive Zero-Wipe merge.
 */
export async function upsertMediaThumbsLaneDoc({
  fsBase,
  vaultKey,
  updatesByHotelId,
  saToken,
  fetcher = fetch,
  nowIso = new Date().toISOString()
} = {}) {
  const vk = String(vaultKey || '').trim();
  if (!vk || !fsBase || !saToken || !updatesByHotelId || typeof updatesByHotelId !== 'object') {
    return { ok: false, skipped: true, reason: 'MISSING_ARGS' };
  }
  const incomingKeys = Object.keys(updatesByHotelId).filter((k) => HOTEL_ID_RE.test(String(k || '').trim()));
  if (!incomingKeys.length) {
    return { ok: true, skipped: true, updatedCount: 0 };
  }

  const lanePath = `portal_vault/${encodeURIComponent(vk)}/meta/media_thumbs`;
  for (let casTry = 0; casTry < 3; casTry++) {
    const rawRes = await fetcher(`${fsBase}/${lanePath}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${saToken}` }
    }).catch(() => null);
    if (!rawRes) return { ok: false, error: 'NETWORK_ERROR' };
    if (rawRes.status !== 200 && rawRes.status !== 404) {
      return { ok: false, status: rawRes.status, error: `FS_READ_${rawRes.status}` };
    }

    let prevMap = {};
    let updateTime = '';
    if (rawRes.status === 200) {
      const rawJson = await rawRes.json().catch(() => null);
      updateTime = String(rawJson?.updateTime || '');
      const parsedDoc = rawJson ? parseFirestoreDoc(rawJson) : null;
      if (parsedDoc && typeof parsedDoc.thumbsJson === 'string' && parsedDoc.thumbsJson.trim()) {
        try {
          const obj = JSON.parse(parsedDoc.thumbsJson);
          if (obj && typeof obj === 'object' && !Array.isArray(obj)) prevMap = obj;
        } catch {
          prevMap = {};
        }
      }
    }

    const nextMap = { ...prevMap };
    for (const hid of incomingKeys) {
      const inc = updatesByHotelId[hid];
      if (!inc || typeof inc !== 'object') continue;
      const prev = (prevMap[hid] && typeof prevMap[hid] === 'object') ? prevMap[hid] : {};
      const merged = { ...prev };

      if (inc.manualPhotoLock !== undefined) merged.manualPhotoLock = Boolean(inc.manualPhotoLock);
      if (inc.cardThumbUrl !== undefined && String(inc.cardThumbUrl || '').trim()) {
        merged.cardThumbUrl = String(inc.cardThumbUrl).trim().slice(0, 1000);
      }
      const locked = merged.manualPhotoLock === true && inc.respectManualLock === true;
      if (!locked && inc.thumbnail && String(inc.thumbnail).trim()) {
        merged.thumbnail = String(inc.thumbnail).trim().slice(0, 1000);
      }
      if (inc.albumCount !== undefined && Number.isFinite(Number(inc.albumCount))) {
        const cnt = Math.max(0, Math.floor(Number(inc.albumCount)));
        merged.albumCount = cnt;
        merged.ac = cnt;
      }
      if (inc.hasAlbum !== undefined) merged.hasAlbum = Boolean(inc.hasAlbum);
      if (inc.ms && String(inc.ms).trim()) merged.ms = String(inc.ms).trim().slice(0, 32);
      if (inc.mh && String(inc.mh).trim()) merged.mh = String(inc.mh).trim().slice(0, 64);
      merged.updatedAt = String(inc.updatedAt || nowIso).slice(0, 40);
      nextMap[hid] = merged;
    }

    const totalKeys = Object.keys(nextMap).length;
    if (totalKeys === 0) return { ok: false, skipped: true, reason: 'ZERO_WIPE_GUARD' };

    const rev = `mt-${Date.now()}`;
    const patchFields = {
      thumbsJson: JSON.stringify(nextMap),
      revision: rev,
      count: totalKeys,
      updatedAt: nowIso
    };
    const maskQs = Object.keys(patchFields).map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&');
    const casQs = updateTime ? `&currentDocument.updateTime=${encodeURIComponent(updateTime)}` : '';
    const patchRes = await fetcher(`${fsBase}/${lanePath}?${maskQs}${casQs}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${saToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: toFsFields(patchFields) })
    }).catch(() => null);

    if (patchRes && patchRes.ok) {
      return { ok: true, revision: rev, updatedCount: incomingKeys.length, totalCount: totalKeys };
    }
    if (!patchRes || (patchRes.status !== 409 && patchRes.status !== 400 && patchRes.status !== 412)) {
      return { ok: false, status: patchRes?.status || 0, error: 'FS_PATCH_FAILED' };
    }
  }
  return { ok: false, error: 'CAS_CONFLICT_EXHAUSTED' };
}

export function extractDriveFolderId(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  if (/^[A-Za-z0-9_-]{12,120}$/.test(s)) return s;
  if (/drive\.google\.com\/file\/d\//i.test(s) || /lh3\.googleusercontent\.com\/d\//i.test(s)) {
    return '';
  }
  const folderPatterns = [
    /drive\.google\.com\/drive\/(?:u\/\d+\/)?(?:mobile\/)?folders\/([A-Za-z0-9_-]{12,})/i,
    /drive\.google\.com\/(?:folderview|open|drive)\?[^#\s]*\bid=([A-Za-z0-9_-]{12,})/i,
    /[?&]id=([A-Za-z0-9_-]{12,})/i
  ];
  for (const rx of folderPatterns) {
    const m = s.match(rx);
    if (m && m[1]) {
      if (rx === folderPatterns[2] && !/drive\.google\.com/i.test(s)) continue;
      return m[1];
    }
  }
  return '';
}

function buildFolderSummaryFromPhotos(photos) {
  const map = new Map();
  for (const p of (Array.isArray(photos) ? photos : [])) {
    if (!p || typeof p !== 'object') continue;
    const name = String(p.group || 'Tổng quan').trim().slice(0, 100) || 'Tổng quan';
    const path = String(p.folderPath || name).trim().slice(0, 200) || name;
    const key = path.toLowerCase();
    if (!map.has(key)) {
      map.set(key, { name, path, count: 0 });
    }
    map.get(key).count += 1;
  }
  return [...map.values()];
}

function sanitizePersistedDrivePhoto(p, r2Url = '') {
  if (!p || typeof p !== 'object') return null;
  const did = String(p.driveId || p.id || extractRawDriveId(p.url || p.thumb) || '').trim();
  const url = String(r2Url || p.url || p.thumb || '').trim();
  const thumb = String(r2Url || p.thumb || p.url || '').trim();
  if (!url && !did) return null;
  const out = {
    id: did || url,
    ...(did ? { driveId: did } : {}),
    name: String(p.name || '').trim().slice(0, 120),
    group: String(p.group || 'Tổng quan').trim().slice(0, 100) || 'Tổng quan',
    w: Number(p.w || 0) || 0,
    h: Number(p.h || 0) || 0,
    m: Number(p.m || 0) || 0,
    url,
    thumb: thumb || url
  };
  if (p.folderPath) {
    out.folderPath = String(p.folderPath).trim().slice(0, 200);
  }
  return out;
}

function mergeDrivePhotosChunk(existingDrivePhotos, incomingPhotos, mode = 'replace') {
  const baseList = mode === 'append' && Array.isArray(existingDrivePhotos) ? existingDrivePhotos : [];
  const merged = [];
  const idxByKey = new Map();

  const upsert = (item) => {
    const clean = sanitizePersistedDrivePhoto(item);
    if (!clean) return;
    const key = String(clean.driveId || clean.id || clean.url || '').trim();
    if (!key) return;
    if (idxByKey.has(key)) {
      const pos = idxByKey.get(key);
      const prev = merged[pos];
      merged[pos] = {
        ...prev,
        ...clean,
        folderPath: clean.folderPath || prev.folderPath,
        group: clean.group || prev.group,
        name: clean.name || prev.name,
        w: clean.w || prev.w || 0,
        h: clean.h || prev.h || 0,
        m: clean.m || prev.m || 0
      };
      return;
    }
    if (merged.length >= MAX_HOTEL_DRIVE_PHOTOS) return;
    idxByKey.set(key, merged.length);
    merged.push(clean);
  };

  for (const item of baseList) upsert(item);
  for (const item of (Array.isArray(incomingPhotos) ? incomingPhotos : [])) upsert(item);
  return merged;
}

async function getDriveApiAccessToken(env, fetcher) {
  try {
    return await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/drive.readonly', fetcher);
  } catch {
    return await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/drive', fetcher);
  }
}

function extractRawDriveId(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  if (/\/api\/media-img\?/i.test(s)) return ''; // Already on R2 / Edge URL
  for (const rx of DRIVE_ID_PATTERNS) {
    const m = s.match(rx);
    if (m && m[1]) return m[1];
  }
  return '';
}

function isR2MediaUrl(rawUrl) {
  return /\/api\/media-img\?(?:[^#\s]*&)?k=/i.test(String(rawUrl || '').trim());
}

function buildDriveR2Key(driveId) {
  return `drive/${driveId}.webp`;
}

function buildDriveR2Url(env, driveId) {
  const pubBase = String(env?.R2_PUBLIC_BASE || 'https://ctv.timestravel.vn/api/media-img').replace(/\/$/, '');
  const key = buildDriveR2Key(driveId);
  if (/\/api\/media-img$/i.test(pubBase)) {
    return `${pubBase}?k=${encodeURIComponent(key)}`;
  }
  return `${pubBase}/${key}`;
}

function hasMediaMigratePerm(adminDoc) {
  if (!adminDoc || typeof adminDoc !== 'object' || adminDoc.active !== true || adminDoc.loginLocked === true) return false;
  const role = String(adminDoc.staffRole || adminDoc.role || '').trim().toLowerCase();
  if (role === 'super_admin' || role === 'founder') return true;
  if (isCheckboxRbacSource(adminDoc.rbacSource)) {
    return hasCheckboxPermission78(adminDoc, 'design_media') || hasCheckboxPermission78(adminDoc, 'edit_hotel_sync');
  }
  return Boolean(
    adminDoc.permissions?.design_media === true
    || adminDoc.perm_design_media === true
    || adminDoc.permissions?.edit_hotel_sync === true
    || adminDoc.perm_edit_hotel_sync === true
  );
}

function toFsFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (v !== undefined) fields[k] = toFirestoreValue(v);
  }
  return fields;
}

async function fsGetDoc(fsBase, docPath, saToken, fetcher) {
  const r = await fetcher(`${fsBase}/${docPath}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${saToken}` }
  });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`FS_GET_${r.status}`);
  return parseFirestoreDoc(await r.json().catch(() => null));
}

async function fsPatchDoc(fsBase, docPath, patchObj, saToken, fetcher) {
  const keys = Object.keys(patchObj || {}).filter(k => patchObj[k] !== undefined);
  const mask = keys.map(k => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&');
  const url = `${fsBase}/${docPath}${mask ? `?${mask}` : ''}`;
  const r = await fetcher(url, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${saToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ fields: toFsFields(patchObj) })
  });
  if (!r.ok) throw new Error(`FS_PATCH_${r.status}`);
  return true;
}

async function fsListCollection(fsBase, colPath, saToken, fetcher, maxPages = 20) {
  const docs = [];
  let pageToken = '';
  for (let p = 0; p < maxPages; p++) {
    const url = `${fsBase}/${colPath}?pageSize=100` + (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '');
    const r = await fetcher(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${saToken}` }
    });
    if (r.status === 404) break;
    if (!r.ok) throw new Error(`FS_LIST_${r.status}`);
    const j = await r.json().catch(() => ({}));
    if (Array.isArray(j.documents)) {
      for (const raw of j.documents) {
        const parsed = parseFirestoreDoc(raw);
        if (parsed) {
          parsed._docId = String(raw.name || '').split('/').pop() || '';
          docs.push(parsed);
        }
      }
    }
    pageToken = j.nextPageToken || '';
    if (!pageToken) break;
  }
  return docs;
}

async function ensureDriveIdInR2(driveId, env, fetcher, r2CacheSet = null) {
  const key = buildDriveR2Key(driveId);
  const r2Url = buildDriveR2Url(env, driveId);

  if (r2CacheSet && r2CacheSet.has(driveId)) {
    return { ok: true, driveId, key, r2Url, reused: true, bytes: 0 };
  }

  if (typeof env.TT_MEDIA_R2.head === 'function') {
    const head = await env.TT_MEDIA_R2.head(key).catch(() => null);
    if (head) {
      if (r2CacheSet) r2CacheSet.add(driveId);
      return { ok: true, driveId, key, r2Url, reused: true, bytes: Number(head.size || 0) };
    }
  } else if (typeof env.TT_MEDIA_R2.get === 'function') {
    const existing = await env.TT_MEDIA_R2.get(key).catch(() => null);
    if (existing) {
      if (r2CacheSet) r2CacheSet.add(driveId);
      return { ok: true, driveId, key, r2Url, reused: true, bytes: Number(existing.size || 0) };
    }
  }

  const candidates = [
    `https://lh3.googleusercontent.com/d/${driveId}=w1400-rw`,
    `https://lh3.googleusercontent.com/d/${driveId}=w1400`,
    `https://drive.google.com/thumbnail?id=${driveId}&sz=w1400`
  ];
  let lastStatus = 0;
  for (const upstream of candidates) {
    try {
      const res = await fetcher(upstream, { method: 'GET', redirect: 'follow' });
      lastStatus = res.status;
      const ctRaw = String(res.headers?.get?.('content-type') || '').toLowerCase().split(';')[0].trim();
      const ct = ctRaw === 'image/jpg' ? 'image/jpeg' : ctRaw;
      if (!res.ok || !ALLOWED_MIME.has(ct)) continue;
      const buf = await res.arrayBuffer();
      if (!buf || buf.byteLength < 64 || buf.byteLength > 5_000_000) continue;
      const bytes = new Uint8Array(buf);
      await env.TT_MEDIA_R2.put(key, bytes, {
        httpMetadata: {
          contentType: ct,
          cacheControl: 'public, max-age=31536000, immutable'
        }
      });
      if (r2CacheSet) r2CacheSet.add(driveId);
      return { ok: true, driveId, key, r2Url, reused: false, bytes: bytes.byteLength, mime: ct };
    } catch {}
  }
  return { ok: false, driveId, status: lastStatus || 502 };
}

async function runPool(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;
  const runOne = async () => {
    while (nextIdx < items.length) {
      const i = nextIdx++;
      results[i] = await worker(items[i], i);
    }
  };
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => runOne());
  await Promise.all(workers);
  return results;
}

function collectDriveIdsFromMediaDoc(doc) {
  const ids = new Set();
  let alreadyR2 = 0;
  const check = (u) => {
    if (!u) return;
    if (isR2MediaUrl(u)) { alreadyR2++; return; }
    const did = extractRawDriveId(u);
    if (did) ids.add(did);
  };
  if (Array.isArray(doc?.drivePhotos)) {
    for (const p of doc.drivePhotos) {
      check(typeof p === 'string' ? p : (p?.url || p?.thumb));
    }
  }
  if (Array.isArray(doc?.customUploads)) {
    for (const p of doc.customUploads) {
      check(typeof p === 'string' ? p : (p?.url || p?.thumb));
    }
  }
  if (Array.isArray(doc?.orderedUrls)) {
    for (const u of doc.orderedUrls) check(u);
  }
  if (doc?.cardThumbUrl) check(doc.cardThumbUrl);
  return { pendingIds: [...ids], alreadyR2 };
}

function rewriteUrlIfMirrored(rawUrl, mirroredMap) {
  const did = extractRawDriveId(rawUrl);
  if (did && mirroredMap.has(did)) return mirroredMap.get(did);
  return rawUrl;
}

function rewritePhotoArray(arr, mirroredMap) {
  if (!Array.isArray(arr)) return { next: arr, changed: false };
  let changed = false;
  const next = arr.map((item) => {
    if (typeof item === 'string') {
      const nu = rewriteUrlIfMirrored(item, mirroredMap);
      if (nu !== item) changed = true;
      return nu;
    }
    if (!item || typeof item !== 'object') return item;
    const oldUrl = String(item.url || '');
    const oldThumb = String(item.thumb || '');
    const did = extractRawDriveId(oldUrl) || extractRawDriveId(oldThumb) || (mirroredMap.has(String(item.id || '')) ? String(item.id) : '');
    if (did && mirroredMap.has(did)) {
      const r2Url = mirroredMap.get(did);
      if (oldUrl !== r2Url || oldThumb !== r2Url) {
        changed = true;
        return {
          ...item,
          id: item.id || did,
          driveId: item.driveId || did,
          url: r2Url,
          thumb: r2Url
        };
      }
    }
    return item;
  });
  return { next, changed };
}

function collectDriveIdsFromAnyObject(val, outSet, depth = 0) {
  if (depth > 8 || val === null || val === undefined) return;
  if (typeof val === 'string') {
    const did = extractRawDriveId(val);
    if (did) outSet.add(did);
    return;
  }
  if (Array.isArray(val)) {
    for (const x of val) collectDriveIdsFromAnyObject(x, outSet, depth + 1);
    return;
  }
  if (typeof val === 'object') {
    for (const v of Object.values(val)) collectDriveIdsFromAnyObject(v, outSet, depth + 1);
  }
}

function rewriteDriveUrlsInAnyObject(val, mirroredMap, depth = 0) {
  if (depth > 8 || val === null || val === undefined) return { val, changed: false };
  if (typeof val === 'string') {
    const nu = rewriteUrlIfMirrored(val, mirroredMap);
    return { val: nu, changed: nu !== val };
  }
  if (Array.isArray(val)) {
    let anyChanged = false;
    const next = val.map((x) => {
      const r = rewriteDriveUrlsInAnyObject(x, mirroredMap, depth + 1);
      if (r.changed) anyChanged = true;
      return r.val;
    });
    return { val: anyChanged ? next : val, changed: anyChanged };
  }
  if (typeof val === 'object') {
    let anyChanged = false;
    const next = {};
    for (const [k, v] of Object.entries(val)) {
      const r = rewriteDriveUrlsInAnyObject(v, mirroredMap, depth + 1);
      if (r.changed) anyChanged = true;
      next[k] = r.val;
    }
    return { val: anyChanged ? next : val, changed: anyChanged };
  }
  return { val, changed: false };
}

export async function onRequestOptions(context) {
  const { request, env } = context || {};
  const origin = request?.headers?.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': origin || String(env?.PUBLIC_ORIGIN || 'https://ctv.timestravel.vn'),
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-TT-Bridge-Secret',
      'Access-Control-Allow-Credentials': 'true'
    }
  });
}

export async function onRequestPost(context) {
  const { request, env } = context || {};
  const fetcher = context?.fetcher || fetch;

  // Auth: either Bridge Secret (for GAS automated Flow 1) OR verified Firebase Admin ID token
  const bridgeSecretHeader = String(request.headers.get('X-TT-Bridge-Secret') || '').trim();
  const expectedBridgeSecret = String(env?.TT_BRIDGE_HMAC_SECRET || '').trim();
  let isBridgeAuthed = Boolean(bridgeSecretHeader && expectedBridgeSecret && timingSafeEqualStr(bridgeSecretHeader, expectedBridgeSecret));

  const projectId = String(env?.FIREBASE_PROJECT_ID || 'timestravelctv').trim();
  const fsBase = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;
  let saToken = null;
  let actorEmail = isBridgeAuthed ? 'gas-bridge@system' : '';

  if (!isBridgeAuthed) {
    const authHdr = request.headers.get('Authorization') || '';
    const idToken = authHdr.startsWith('Bearer ') ? authHdr.slice(7).trim() : '';
    if (!idToken) return jsonResponse({ ok: false, error: 'AUTH_REQUIRED' }, 401);

    const verified = await verifyFirebaseIdTokenEdge(idToken, projectId, fetcher).catch(() => null);
    if (!verified || !verified.email) {
      return jsonResponse({ ok: false, error: 'INVALID_AUTH_TOKEN' }, 401);
    }
    actorEmail = String(verified.email).trim().toLowerCase();

    if (env?.FB_SA_CLIENT_EMAIL && env?.FB_SA_PRIVATE_KEY) {
      const lockCheck = await assertNotLoginLockedEdge(
        env,
        { email: actorEmail, uid: verified.uid, iatSec: verified.iat, bypassCache: true },
        fetcher
      );
      if (lockCheck.locked) {
        return jsonResponse({ ok: false, error: 'ACCOUNT_LOGIN_LOCKED' }, 403, { 'Set-Cookie': lockCheck.clearCookieHeader });
      }
      saToken = await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
      if (verified.isSuperAdmin !== true && actorEmail !== SUPER_ADMIN_EMAIL) {
        const adminDoc = await fsGetDoc(fsBase, `portal_admins/${encodeURIComponent(actorEmail)}`, saToken, fetcher).catch(() => null);
        if (!hasMediaMigratePerm(adminDoc)) {
          return jsonResponse({ ok: false, error: 'FORBIDDEN_MEDIA_MIGRATE' }, 403);
        }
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
  const requiresR2 = action === 'ingest_hotel_drive' || action === 'migrate_batch' || action === 'finalize_indexes';
  if (requiresR2 && (!env?.TT_MEDIA_R2 || typeof env.TT_MEDIA_R2.put !== 'function')) {
    return jsonResponse({ ok: false, error: 'R2_BINDING_NOT_CONFIGURED' }, 503);
  }

  // Action 4 (Flow 1 — GAS / Admin chunked ingest into R2 + optional Zero-Wipe Firestore persistence)
  if (action === 'ingest_hotel_drive') {
    const rawPhotos = Array.isArray(body?.drivePhotos) ? body.drivePhotos.slice(0, 60) : [];
    const hotelId = String(body?.hotelId || '').trim();
    const persistToFirestore = body?.persistToFirestore === true;

    if (persistToFirestore && (!hotelId || !HOTEL_ID_RE.test(hotelId))) {
      return jsonResponse({ ok: false, error: 'INVALID_HOTEL_ID' }, 400);
    }
    if (!rawPhotos.length) {
      return jsonResponse({
        ok: true,
        hotelId,
        photos: [],
        migratedCount: 0,
        reusedR2Count: 0,
        failedIds: [],
        ...(persistToFirestore ? { persisted: false } : {})
      });
    }

    const uniqueIds = [
      ...new Set(
        rawPhotos
          .map(p => String(p?.driveId || p?.id || extractRawDriveId(p?.url || p?.thumb) || '').trim())
          .filter(Boolean)
      )
    ];
    const r2CacheSet = new Set();
    const results = await runPool(uniqueIds, 6, (did) => ensureDriveIdInR2(did, env, fetcher, r2CacheSet));
    const mirroredMap = new Map();
    const failedIds = [];
    let migratedCount = 0;
    let reusedR2Count = 0;
    for (const r of results) {
      if (r.ok) {
        mirroredMap.set(r.driveId, r.r2Url);
        if (r.reused) reusedR2Count++;
        else migratedCount++;
      } else {
        failedIds.push({ driveId: r.driveId, status: r.status });
      }
    }

    const photos = rawPhotos.map((p) => {
      const did = String(p?.driveId || p?.id || extractRawDriveId(p?.url || p?.thumb) || '').trim();
      const r2Url = mirroredMap.get(did);
      if (r2Url) {
        return {
          ...p,
          id: did,
          driveId: did,
          url: r2Url,
          thumb: r2Url
        };
      }
      return p;
    });

    if (!persistToFirestore) {
      return jsonResponse({ ok: true, hotelId, photos, migratedCount, reusedR2Count, failedIds });
    }

    if (!saToken) {
      if (!env?.FB_SA_CLIENT_EMAIL || !env?.FB_SA_PRIVATE_KEY) {
        return jsonResponse({ ok: false, error: 'EDGE_SA_NOT_CONFIGURED' }, 503);
      }
      saToken = await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
    }

    const mode = String(body?.mode || 'replace').trim().toLowerCase() === 'append' ? 'append' : 'replace';
    const isFinalChunk = body?.isFinalChunk === true || !(Number(body?.totalChunks || 0) > 1);
    const nowIso = new Date().toISOString();
    const mediaRev = `mrev-${Date.now()}`;
    const vaultKey = String(env?.CTV_VAULT_KEY || '').trim();

    const existingMedia = await fsGetDoc(fsBase, `portal_media/${encodeURIComponent(hotelId)}`, saToken, fetcher).catch(() => null);
    const mirroredIncoming = photos.filter((p) => {
      const u = String(p?.url || '');
      return isR2MediaUrl(u) || /^https?:\/\//i.test(u);
    });
    const mergedDrivePhotos = mergeDrivePhotosChunk(existingMedia?.drivePhotos || [], mirroredIncoming, mode);
    const folderSummary = buildFolderSummaryFromPhotos(mergedDrivePhotos);

    const incomingTracked = Array.isArray(body?.trackedFolderIds)
      ? body.trackedFolderIds.map(x => String(x || '').trim()).filter(Boolean)
      : [];
    const existingTracked = Array.isArray(existingMedia?.trackedFolderIds)
      ? existingMedia.trackedFolderIds.map(x => String(x || '').trim()).filter(Boolean)
      : [];
    const trackedFolderIds = mode === 'append'
      ? [...new Set([...existingTracked, ...incomingTracked])].slice(0, 250)
      : (incomingTracked.length ? [...new Set(incomingTracked)].slice(0, 250) : existingTracked);

    const effectiveSourceUrl = String(body?.sourceUrl || body?.driveUrl || existingMedia?.sourceUrl || '').trim();
    const effectiveStatus = mergedDrivePhotos.length > 0
      ? 'READY'
      : String(existingMedia?.mediaStatus || 'DRIVE_EMPTY');

    // Strictly Zero-Wipe: ONLY patch Drive-sync fields; NEVER touch customUploads, hiddenIds,
    // pinnedOrder, orderedUrls, coverId, cardThumbUrl, manualPhotoLock, or photoMeta!
    const mediaPatch = {
      hotelId,
      drivePhotos: mergedDrivePhotos,
      folderSummary,
      trackedFolderIds,
      sourceType: 'DRIVE',
      mediaStatus: effectiveStatus,
      r2MigratedAt: nowIso,
      mediaRev,
      updatedAt: nowIso,
      lastScanAt: Math.floor(Date.now() / 1000)
    };
    if (effectiveSourceUrl) mediaPatch.sourceUrl = effectiveSourceUrl;

    await fsPatchDoc(fsBase, `portal_media/${encodeURIComponent(hotelId)}`, mediaPatch, saToken, fetcher);

    let indexUpdated = false;
    let mediaThumbsUpdated = false;
    let publicHash = '';
    if (isFinalChunk) {
      const hiddenSet = new Set(Array.isArray(existingMedia?.hiddenIds) ? existingMedia.hiddenIds.map(String) : []);
      const visibleDrive = mergedDrivePhotos.filter((p) => {
        const pid = String(p?.id || '');
        const did = String(p?.driveId || '');
        return !hiddenSet.has(pid) && (!did || !hiddenSet.has(did));
      });
      const customCount = Array.isArray(existingMedia?.customUploads) ? existingMedia.customUploads.length : 0;
      const totalVisible = visibleDrive.length + customCount;
      const hasManualCoverOverride = Boolean(
        existingMedia?.manualPhotoLock === true
        || String(existingMedia?.coverId || '').trim()
        || String(existingMedia?.cardThumbUrl || '').trim()
        || (Array.isArray(existingMedia?.orderedUrls) && existingMedia.orderedUrls.length > 0)
      );
      const firstCustom = Array.isArray(existingMedia?.customUploads) && existingMedia.customUploads[0];
      const firstCustomUrl = typeof firstCustom === 'string'
        ? firstCustom
        : String(firstCustom?.thumb || firstCustom?.url || '');
      const autoThumb = !hasManualCoverOverride
        ? (firstCustomUrl || String(visibleDrive[0]?.thumb || visibleDrive[0]?.url || ''))
        : '';

      if (vaultKey) {
        // v6.10.0 Lane 1 (Isolated Media Lane): Write authoritatively to portal_vault/{vk}/meta/media_thumbs first
        // so bulk photo/R2 migrations NEVER contend with concurrent hotel price updates on meta/index!
        const laneRes = await upsertMediaThumbsLaneDoc({
          fsBase,
          vaultKey,
          saToken,
          fetcher,
          nowIso,
          updatesByHotelId: {
            [hotelId]: {
              albumCount: totalVisible,
              hasAlbum: totalVisible > 0 || Boolean(effectiveSourceUrl),
              ms: effectiveStatus,
              mh: mediaRev,
              ...(autoThumb ? { thumbnail: autoThumb } : {}),
              ...(String(existingMedia?.cardThumbUrl || '').trim() ? { cardThumbUrl: String(existingMedia.cardThumbUrl).trim() } : {}),
              manualPhotoLock: hasManualCoverOverride,
              respectManualLock: true,
              updatedAt: nowIso
            }
          }
        }).catch(() => ({ ok: false }));
        mediaThumbsUpdated = Boolean(laneRes && laneRes.ok);

        // Non-blocking backward-compatible mirror into meta/index (single-shot CAS: if Hotels Price Lane is writing,
        // skip cleanly without retrying because meta/media_thumbs ALREADY persisted the authoritative media update!)
        const indexPath = `portal_vault/${encodeURIComponent(vaultKey)}/meta/index`;
        for (let casTry = 0; casTry < 2; casTry++) {
          const rawIdxRes = await fetcher(`${fsBase}/${indexPath}`, {
            method: 'GET',
            headers: { Authorization: `Bearer ${saToken}` }
          }).catch(() => null);
          if (!rawIdxRes || !rawIdxRes.ok) break;
          const rawIdxJson = await rawIdxRes.json().catch(() => null);
          const updateTime = String(rawIdxJson?.updateTime || '');
          const indexDoc = rawIdxJson ? parseFirestoreDoc(rawIdxJson) : null;
          if (!indexDoc || typeof indexDoc.itemsJson !== 'string') break;
          let items = [];
          try { items = JSON.parse(indexDoc.itemsJson || '[]'); } catch { items = []; }
          if (!Array.isArray(items) || items.length === 0) break;
          const target = items.find((it) => it && String(it.id || '') === hotelId);
          if (!target) break;

          target.albumCount = totalVisible;
          target.ac = totalVisible;
          target.hasAlbum = totalVisible > 0 || Boolean(effectiveSourceUrl);
          target.ms = effectiveStatus;
          if (!hasManualCoverOverride && autoThumb) {
            target.thumbnail = autoThumb;
          }

          const rev = `r2-${Date.now()}`;
          const patchFields = {
            itemsJson: JSON.stringify(items),
            revision: rev,
            indexHash: rev,
            updatedAt: nowIso
          };
          const maskQs = Object.keys(patchFields).map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&');
          const casQs = updateTime ? `&currentDocument.updateTime=${encodeURIComponent(updateTime)}` : '';
          const casPatch = await fetcher(`${fsBase}/${indexPath}?${maskQs}${casQs}`, {
            method: 'PATCH',
            headers: { Authorization: `Bearer ${saToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ fields: toFsFields(patchFields) })
          }).catch(() => null);
          if (casPatch && casPatch.ok) {
            indexUpdated = true;
            break;
          }
          if (!casPatch || (casPatch.status !== 409 && casPatch.status !== 400 && casPatch.status !== 412)) {
            break;
          }
        }
      }

      publicHash = `r2-${Date.now()}`;
      await fsPatchDoc(fsBase, 'portal_public/stamp', {
        publicHash,
        updatedAt: nowIso,
        scope: 'r2_drive_sync'
      }, saToken, fetcher).catch(() => {});

      let edgeCache = context?.edgeCache || null;
      try { if (!edgeCache && typeof caches !== 'undefined') edgeCache = caches.default; } catch {}
      await invalidatePublicEdgeCaches({ edgeCache, vaultKey, hotelId, allIndex: true }).catch(() => {});
      if (env?.TT_SEC_KV && typeof env.TT_SEC_KV.put === 'function') {
        await env.TT_SEC_KV.put('catalog_edge_epoch:v1', String(Date.now())).catch(() => {});
      }
    }

    return jsonResponse({
      ok: true,
      hotelId,
      photos,
      migratedCount,
      reusedR2Count,
      failedIds,
      persisted: true,
      mode,
      isFinalChunk,
      totalPersistedPhotos: mergedDrivePhotos.length,
      folderSummary,
      trackedFolderIds,
      mediaStatus: effectiveStatus,
      mediaRev,
      mediaThumbsUpdated,
      indexUpdated,
      ...(publicHash ? { publicHash } : {})
    });
  }

  // Remaining actions require Firestore / Google SA token
  if (!saToken) {
    if (!env?.FB_SA_CLIENT_EMAIL || !env?.FB_SA_PRIVATE_KEY) {
      return jsonResponse({ ok: false, error: 'EDGE_SA_NOT_CONFIGURED' }, 503);
    }
    saToken = await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
  }

  const vaultKey = String(env?.CTV_VAULT_KEY || '').trim();

  // Action 5: Recursive Google Drive Folder Crawler (all subfolders + full nextPageToken pagination + shortcuts)
  if (action === 'crawl_drive_folder') {
    const hotelId = String(body?.hotelId || '').trim();
    const maxDepth = Math.min(10, Math.max(1, Number(body?.maxDepth || 6)));
    const maxFolders = Math.min(250, Math.max(1, Number(body?.maxFolders || 120)));
    const maxPhotos = Math.min(MAX_HOTEL_DRIVE_PHOTOS, Math.max(1, Number(body?.maxPhotos || MAX_HOTEL_DRIVE_PHOTOS)));

    let effectiveDriveUrl = String(body?.driveUrl || body?.sourceUrl || '').trim();
    if (!effectiveDriveUrl && hotelId) {
      const mediaDoc = await fsGetDoc(fsBase, `portal_media/${encodeURIComponent(hotelId)}`, saToken, fetcher).catch(() => null);
      effectiveDriveUrl = String(mediaDoc?.sourceUrl || mediaDoc?.albumUrl || '').trim();
      if (!effectiveDriveUrl && vaultKey) {
        const hotelDoc = await fsGetDoc(
          fsBase,
          `portal_vault/${encodeURIComponent(vaultKey)}/hotels/${encodeURIComponent(hotelId)}`,
          saToken,
          fetcher
        ).catch(() => null);
        if (hotelDoc) {
          let product = null;
          if (typeof hotelDoc.productJson === 'string') {
            try { product = JSON.parse(hotelDoc.productJson); } catch { product = null; }
          }
          effectiveDriveUrl = String(
            hotelDoc.albumUrl
            || product?.albumUrl
            || product?.meta?.albumUrl
            || ''
          ).trim();
        }
      }
    }

    const rootFolderId = extractDriveFolderId(effectiveDriveUrl);
    if (!rootFolderId) {
      return jsonResponse({
        ok: false,
        error: 'INVALID_DRIVE_FOLDER_URL',
        hotelId,
        sourceUrl: effectiveDriveUrl
      }, 400);
    }

    let driveToken;
    try {
      driveToken = await getDriveApiAccessToken(env, fetcher);
    } catch {
      return jsonResponse({
        ok: false,
        error: 'DRIVE_TOKEN_FAILED',
        hotelId,
        serviceAccountEmail: String(env?.FB_SA_CLIENT_EMAIL || '')
      }, 503);
    }

    const driveFetchJson = async (url) => {
      const r = await fetcher(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${driveToken}` }
      });
      const text = await r.text().catch(() => '');
      let data = {};
      try { data = text ? JSON.parse(text) : {}; } catch { data = {}; }
      return { status: r.status, ok: r.ok, data };
    };

    const saEmail = String(env?.FB_SA_CLIENT_EMAIL || '');
    const rootMetaUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(rootFolderId)}`
      + '?supportsAllDrives=true&fields=id,name,mimeType,trashed,shortcutDetails';
    const rootRes = await driveFetchJson(rootMetaUrl);

    if (rootRes.status === 401 || rootRes.status === 403) {
      return jsonResponse({
        ok: true,
        hotelId,
        rootFolderId,
        sourceUrl: effectiveDriveUrl,
        mediaStatus: 'DRIVE_PRIVATE_403',
        error: 'DRIVE_PRIVATE_403',
        httpStatus: rootRes.status,
        serviceAccountEmail: saEmail,
        hint: saEmail
          ? `Thư mục Google Drive chưa mở quyền đọc cho Service Account (${saEmail}). Vui lòng chia sẻ quyền Người xem.`
          : 'Thư mục Google Drive đang ở chế độ riêng tư (403).',
        totalFolders: 0,
        totalPhotos: 0,
        nonImageCount: 0,
        trackedFolderIds: [rootFolderId],
        folderSummary: [],
        discoveredPhotos: []
      });
    }

    if (rootRes.status === 404 || !rootRes.ok || rootRes.data?.trashed) {
      return jsonResponse({
        ok: true,
        hotelId,
        rootFolderId,
        sourceUrl: effectiveDriveUrl,
        mediaStatus: 'DRIVE_DEAD_404',
        error: 'DRIVE_DEAD_404',
        httpStatus: rootRes.status || 404,
        serviceAccountEmail: saEmail,
        totalFolders: 0,
        totalPhotos: 0,
        nonImageCount: 0,
        trackedFolderIds: [rootFolderId],
        folderSummary: [],
        discoveredPhotos: []
      });
    }

    const effectiveRootId = (
      rootRes.data?.mimeType === 'application/vnd.google-apps.shortcut'
      && rootRes.data?.shortcutDetails?.targetId
    ) ? String(rootRes.data.shortcutDetails.targetId) : rootFolderId;

    const visited = new Set([effectiveRootId]);
    const trackedFolderIds = [effectiveRootId];
    const folderMeta = new Map([[effectiveRootId, { name: 'Tổng quan', path: 'Tổng quan' }]]);
    let currentLayer = [effectiveRootId];
    const discoveredPhotos = [];
    const seenPhotoIds = new Set();
    let nonImageCount = 0;

    const buildListUrl = (folderId, pageToken) => {
      const q = `'${String(folderId).replace(/'/g, '')}' in parents and trashed = false`;
      let u = 'https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&includeItemsFromAllDrives=true&pageSize=100'
        + `&fields=${encodeURIComponent('nextPageToken,files(id,name,mimeType,modifiedTime,shortcutDetails,imageMediaMetadata)')}`
        + `&q=${encodeURIComponent(q)}`;
      if (pageToken) u += `&pageToken=${encodeURIComponent(pageToken)}`;
      return u;
    };

    const listAllFilesInFolder = async (folderId) => {
      const allFiles = [];
      let pageToken = '';
      let pageGuard = 0;
      while (pageGuard < 25) {
        pageGuard++;
        const lr = await driveFetchJson(buildListUrl(folderId, pageToken));
        if (!lr.ok) break;
        if (Array.isArray(lr.data?.files)) {
          for (const f of lr.data.files) allFiles.push(f);
        }
        pageToken = String(lr.data?.nextPageToken || '').trim();
        if (!pageToken) break;
      }
      return allFiles;
    };

    for (let depth = 0; depth < maxDepth && currentLayer.length > 0 && discoveredPhotos.length < maxPhotos; depth++) {
      const layerFiles = await runPool(currentLayer, 4, (fid) => listAllFilesInFolder(fid));
      const nextLayerCandidates = [];

      for (let idx = 0; idx < currentLayer.length; idx++) {
        if (discoveredPhotos.length >= maxPhotos) break;
        const fid = currentLayer[idx];
        const parentInfo = folderMeta.get(fid) || { name: 'Tổng quan', path: 'Tổng quan' };
        const files = Array.isArray(layerFiles[idx]) ? layerFiles[idx] : [];

        for (const f of files) {
          if (!f || !f.id) continue;
          const mime = String(f.mimeType || '');
          if (mime === 'application/vnd.google-apps.folder') {
            if (!visited.has(f.id) && visited.size < maxFolders) {
              visited.add(f.id);
              trackedFolderIds.push(f.id);
              const fname = String(f.name || 'Album').trim().slice(0, 100) || 'Album';
              const fpath = (fid === effectiveRootId ? fname : `${parentInfo.path} / ${fname}`).slice(0, 200);
              folderMeta.set(f.id, { name: fname, path: fpath });
              nextLayerCandidates.push({ id: f.id, name: fname, path: fpath });
            }
          } else if (mime === 'application/vnd.google-apps.shortcut' && f.shortcutDetails?.targetId) {
            const tid = String(f.shortcutDetails.targetId);
            const tm = String(f.shortcutDetails.targetMimeType || '');
            if (tm === 'application/vnd.google-apps.folder') {
              if (!visited.has(tid) && visited.size < maxFolders) {
                visited.add(tid);
                trackedFolderIds.push(tid);
                const fname = String(f.name || 'Album').trim().slice(0, 100) || 'Album';
                const fpath = (fid === effectiveRootId ? fname : `${parentInfo.path} / ${fname}`).slice(0, 200);
                folderMeta.set(tid, { name: fname, path: fpath });
                nextLayerCandidates.push({ id: tid, name: fname, path: fpath });
              }
            } else if (tm.startsWith('image/')) {
              if (!seenPhotoIds.has(tid) && discoveredPhotos.length < maxPhotos) {
                seenPhotoIds.add(tid);
                discoveredPhotos.push({
                  id: tid,
                  driveId: tid,
                  name: String(f.name || '').replace(/\.[^.]+$/, '').trim().slice(0, 120),
                  group: parentInfo.name,
                  folderPath: parentInfo.path,
                  w: Number(f.imageMediaMetadata?.width) || 0,
                  h: Number(f.imageMediaMetadata?.height) || 0,
                  m: f.modifiedTime ? Math.floor(Date.parse(f.modifiedTime) / 1000) : 0,
                  url: `https://lh3.googleusercontent.com/d/${tid}=w1400`,
                  thumb: `https://lh3.googleusercontent.com/d/${tid}=w480`
                });
              }
            } else {
              nonImageCount++;
            }
          } else if (mime.startsWith('image/')) {
            if (!seenPhotoIds.has(f.id) && discoveredPhotos.length < maxPhotos) {
              seenPhotoIds.add(f.id);
              discoveredPhotos.push({
                id: f.id,
                driveId: f.id,
                name: String(f.name || '').replace(/\.[^.]+$/, '').trim().slice(0, 120),
                group: parentInfo.name,
                folderPath: parentInfo.path,
                w: Number(f.imageMediaMetadata?.width) || 0,
                h: Number(f.imageMediaMetadata?.height) || 0,
                m: f.modifiedTime ? Math.floor(Date.parse(f.modifiedTime) / 1000) : 0,
                url: `https://lh3.googleusercontent.com/d/${f.id}=w1400`,
                thumb: `https://lh3.googleusercontent.com/d/${f.id}=w480`
              });
            }
          } else {
            nonImageCount++;
          }
        }
      }

      nextLayerCandidates.sort((a, b) => {
        const sa = (PRIORITY_SUBFOLDER_RE.test(a.name) ? -2 : 0) + (LOW_PRIORITY_SUBFOLDER_RE.test(a.name) ? 2 : 0);
        const sb = (PRIORITY_SUBFOLDER_RE.test(b.name) ? -2 : 0) + (LOW_PRIORITY_SUBFOLDER_RE.test(b.name) ? 2 : 0);
        if (sa !== sb) return sa - sb;
        return a.name.localeCompare(b.name);
      });
      currentLayer = nextLayerCandidates.map(x => x.id);
    }

    const folderSummary = buildFolderSummaryFromPhotos(discoveredPhotos);
    const mediaStatus = discoveredPhotos.length > 0
      ? 'READY'
      : (nonImageCount > 0 ? 'DRIVE_NON_IMAGE' : 'DRIVE_EMPTY');

    return jsonResponse({
      ok: true,
      hotelId,
      rootFolderId: effectiveRootId,
      sourceUrl: effectiveDriveUrl,
      mediaStatus,
      totalFolders: trackedFolderIds.length,
      totalPhotos: discoveredPhotos.length,
      nonImageCount,
      trackedFolderIds,
      folderSummary,
      discoveredPhotos
    });
  }

  // Action 6: Audit all 332+ hotels media state across portal_media + meta/index
  if (action === 'audit_all_hotels_media') {
    const [mediaDocs, indexDoc] = await Promise.all([
      fsListCollection(fsBase, 'portal_media', saToken, fetcher, 20),
      vaultKey
        ? fsGetDoc(fsBase, `portal_vault/${encodeURIComponent(vaultKey)}/meta/index`, saToken, fetcher).catch(() => null)
        : Promise.resolve(null)
    ]);

    const indexItems = indexDoc && typeof indexDoc.itemsJson === 'string'
      ? (() => { try { return JSON.parse(indexDoc.itemsJson || '[]') || []; } catch { return []; } })()
      : [];

    const mediaById = new Map();
    for (const d of mediaDocs) {
      const hid = String(d.hotelId || d._docId || '').trim();
      if (hid) mediaById.set(hid, d);
    }

    const indexById = new Map();
    for (const it of (Array.isArray(indexItems) ? indexItems : [])) {
      const hid = String(it?.id || '').trim();
      if (hid) indexById.set(hid, it);
    }

    const allHotelIds = [...new Set([...indexById.keys(), ...mediaById.keys()])];
    const hotels = [];
    let withDriveLinkCount = 0;
    let likelyTruncatedCount = 0;
    let nonR2PendingCount = 0;
    let nonR2PendingPhotos = 0;

    for (const hid of allHotelIds) {
      const it = indexById.get(hid) || null;
      const md = mediaById.get(hid) || null;
      const hotelName = String(it?.hotelName || md?.tabName || hid).trim();
      const sourceUrl = String(md?.sourceUrl || it?.albumUrl || it?.sourceUrl || '').trim();
      const hasDriveLink = Boolean(extractDriveFolderId(sourceUrl));
      const drivePhotos = Array.isArray(md?.drivePhotos) ? md.drivePhotos : [];
      const driveCount = drivePhotos.length;

      let r2Count = 0;
      for (const p of drivePhotos) {
        const u = typeof p === 'string' ? p : String(p?.url || p?.thumb || '');
        if (isR2MediaUrl(u)) r2Count++;
      }

      const pendingNonR2 = md ? collectDriveIdsFromMediaDoc(md).pendingIds.length : 0;
      const folderCount = Array.isArray(md?.folderSummary) && md.folderSummary.length
        ? md.folderSummary.length
        : (Array.isArray(md?.trackedFolderIds) && md.trackedFolderIds.length
            ? md.trackedFolderIds.length
            : new Set(drivePhotos.map(p => (p && typeof p === 'object' ? (p.folderPath || p.group) : '')).filter(Boolean)).size);

      const mediaStatus = String(
        md?.mediaStatus
        || it?.ms
        || (driveCount > 0 ? 'READY' : (hasDriveLink ? 'DRIVE_EMPTY' : 'NO_LINK'))
      );

      const likelyTruncated = hasDriveLink && ((driveCount >= 25 && driveCount <= 40) || driveCount < 5);
      const needsDeepSync = hasDriveLink && (likelyTruncated || pendingNonR2 > 0 || folderCount <= 1);

      if (hasDriveLink) withDriveLinkCount++;
      if (likelyTruncated) likelyTruncatedCount++;
      if (pendingNonR2 > 0) {
        nonR2PendingCount++;
        nonR2PendingPhotos += pendingNonR2;
      }

      hotels.push({
        hotelId: hid,
        hotelName,
        sourceUrl,
        hasDriveLink,
        driveCount,
        r2Count,
        pendingNonR2,
        folderCount,
        mediaStatus,
        likelyTruncated,
        needsDeepSync
      });
    }

    return jsonResponse({
      ok: true,
      totalHotels: hotels.length,
      withDriveLinkCount,
      likelyTruncatedCount,
      nonR2PendingCount,
      nonR2PendingPhotos,
      hotels
    });
  }

  // Action 1: Scan all portal_media + index + public docs for Drive URLs not yet on R2
  if (action === 'scan') {
    const [mediaDocs, indexDoc, designDoc, ticketsDoc, landtoursDoc] = await Promise.all([
      fsListCollection(fsBase, 'portal_media', saToken, fetcher),
      vaultKey ? fsGetDoc(fsBase, `portal_vault/${encodeURIComponent(vaultKey)}/meta/index`, saToken, fetcher).catch(() => null) : Promise.resolve(null),
      fsGetDoc(fsBase, 'portal_public/design', saToken, fetcher).catch(() => null),
      fsGetDoc(fsBase, 'portal_public/tickets_index', saToken, fetcher).catch(() => null),
      fsGetDoc(fsBase, 'portal_public/landtours_index', saToken, fetcher).catch(() => null)
    ]);

    const hotelsNeedingMigration = [];
    const seenHotelIds = new Set();
    let totalDrivePending = 0;
    let totalAlreadyR2 = 0;

    for (const d of mediaDocs) {
      const hid = String(d.hotelId || d._docId || '').trim();
      if (!hid) continue;
      seenHotelIds.add(hid);
      const { pendingIds, alreadyR2 } = collectDriveIdsFromMediaDoc(d);
      totalAlreadyR2 += alreadyR2;
      if (pendingIds.length > 0) {
        totalDrivePending += pendingIds.length;
        hotelsNeedingMigration.push({
          hotelId: hid,
          tabName: String(d.tabName || hid),
          drivePending: pendingIds.length,
          alreadyR2
        });
      }
    }

    // Also include hotels in index that have a Drive thumbnail not covered by portal_media
    const indexItems = indexDoc && typeof indexDoc.itemsJson === 'string'
      ? (JSON.parse(indexDoc.itemsJson || '[]') || [])
      : [];
    let indexDriveThumbPending = 0;
    for (const it of indexItems) {
      const did = extractRawDriveId(it?.thumbnail);
      if (did) {
        indexDriveThumbPending++;
        if (it.id && !seenHotelIds.has(it.id)) {
          hotelsNeedingMigration.push({
            hotelId: it.id,
            tabName: String(it.hotelName || it.id),
            drivePending: 1,
            alreadyR2: 0
          });
        }
      }
    }

    const pubDriveSet = new Set();
    for (const rawDoc of [designDoc, ticketsDoc, landtoursDoc]) {
      if (rawDoc && typeof rawDoc.json === 'string') {
        try { collectDriveIdsFromAnyObject(JSON.parse(rawDoc.json), pubDriveSet); } catch {}
      }
    }

    return jsonResponse({
      ok: true,
      totalMediaDocs: mediaDocs.length,
      totalHotelsInIndex: indexItems.length,
      hotelsPendingCount: hotelsNeedingMigration.length,
      totalDriveUrlsPending: totalDrivePending,
      totalAlreadyOnR2: totalAlreadyR2,
      indexDriveThumbPending,
      publicCatalogDrivePending: pubDriveSet.size,
      hotelsPending: hotelsNeedingMigration
    });
  }

  // Action 2: Migrate a batch of hotelIds (portal_media + legacy portal_vault/hotels) to R2
  if (action === 'migrate_batch') {
    const hotelIds = Array.isArray(body?.hotelIds) ? body.hotelIds.map(x => String(x || '').trim()).filter(Boolean).slice(0, 12) : [];
    const maxPhotos = Math.min(60, Math.max(5, Number(body?.maxPhotos || 35)));
    if (!hotelIds.length) {
      return jsonResponse({ ok: true, processedHotels: 0, migratedPhotos: 0, reusedR2Photos: 0, failedPhotos: [], details: [] });
    }

    const r2CacheSet = new Set();
    let totalMigrated = 0;
    let totalReused = 0;
    let totalBytes = 0;
    let photosBudgetLeft = maxPhotos;
    const failedPhotos = [];
    const details = [];
    const nowIso = new Date().toISOString();

    for (const hotelId of hotelIds) {
      if (photosBudgetLeft <= 0) {
        details.push({ hotelId, deferred: true });
        continue;
      }
      const [mediaDoc, hotelDoc] = await Promise.all([
        fsGetDoc(fsBase, `portal_media/${encodeURIComponent(hotelId)}`, saToken, fetcher).catch(() => null),
        vaultKey ? fsGetDoc(fsBase, `portal_vault/${encodeURIComponent(vaultKey)}/hotels/${encodeURIComponent(hotelId)}`, saToken, fetcher).catch(() => null) : Promise.resolve(null)
      ]);

      const product = hotelDoc && typeof hotelDoc.productJson === 'string'
        ? (() => { try { return JSON.parse(hotelDoc.productJson); } catch { return null; } })()
        : null;

      const idSet = new Set();
      if (mediaDoc) {
        for (const did of collectDriveIdsFromMediaDoc(mediaDoc).pendingIds) idSet.add(did);
      }
      if (product) {
        const ptid = extractRawDriveId(product.thumbnail);
        if (ptid) idSet.add(ptid);
        if (Array.isArray(product.albumPhotos)) {
          for (const p of product.albumPhotos) {
            const did = extractRawDriveId(typeof p === 'string' ? p : (p?.url || p?.thumb));
            if (did) idSet.add(did);
          }
        }
      }

      const allDriveIds = [...idSet];
      if (!allDriveIds.length) {
        details.push({ hotelId, migrated: 0, reused: 0, remaining: 0 });
        continue;
      }

      const batchIds = allDriveIds.slice(0, photosBudgetLeft);
      photosBudgetLeft -= batchIds.length;

      const results = await runPool(batchIds, 6, (did) => ensureDriveIdInR2(did, env, fetcher, r2CacheSet));
      const mirroredMap = new Map();
      let hMigrated = 0;
      let hReused = 0;
      for (const r of results) {
        if (r.ok) {
          mirroredMap.set(r.driveId, r.r2Url);
          totalBytes += Number(r.bytes || 0);
          if (r.reused) { hReused++; totalReused++; }
          else { hMigrated++; totalMigrated++; }
        } else {
          failedPhotos.push({ hotelId, driveId: r.driveId, status: r.status });
        }
      }

      if (mirroredMap.size > 0) {
        if (mediaDoc) {
          const patch = {};
          const dp = rewritePhotoArray(mediaDoc.drivePhotos, mirroredMap);
          if (dp.changed) patch.drivePhotos = dp.next;
          const cu = rewritePhotoArray(mediaDoc.customUploads, mirroredMap);
          if (cu.changed) patch.customUploads = cu.next;
          if (Array.isArray(mediaDoc.orderedUrls)) {
            const nextOrd = mediaDoc.orderedUrls.map(u => rewriteUrlIfMirrored(u, mirroredMap));
            if (JSON.stringify(nextOrd) !== JSON.stringify(mediaDoc.orderedUrls)) patch.orderedUrls = nextOrd;
          }
          if (mediaDoc.cardThumbUrl) {
            const nextCt = rewriteUrlIfMirrored(mediaDoc.cardThumbUrl, mirroredMap);
            if (nextCt !== mediaDoc.cardThumbUrl) patch.cardThumbUrl = nextCt;
          }
          if (Object.keys(patch).length > 0) {
            patch.r2MigratedAt = nowIso;
            patch.mediaRev = `mrev-${Date.now()}`;
            await fsPatchDoc(fsBase, `portal_media/${encodeURIComponent(hotelId)}`, patch, saToken, fetcher);
          }
        }

        if (product && vaultKey) {
          let prodChanged = false;
          const nextThumb = rewriteUrlIfMirrored(product.thumbnail, mirroredMap);
          if (nextThumb !== product.thumbnail) { product.thumbnail = nextThumb; prodChanged = true; }
          if (Array.isArray(product.albumPhotos)) {
            const ap = rewritePhotoArray(product.albumPhotos, mirroredMap);
            if (ap.changed) { product.albumPhotos = ap.next; prodChanged = true; }
          }
          if (prodChanged) {
            await fsPatchDoc(
              fsBase,
              `portal_vault/${encodeURIComponent(vaultKey)}/hotels/${encodeURIComponent(hotelId)}`,
              { productJson: JSON.stringify(product), updatedAt: nowIso },
              saToken,
              fetcher
            );
          }
        }
      }

      details.push({
        hotelId,
        migrated: hMigrated,
        reused: hReused,
        failed: batchIds.length - mirroredMap.size,
        remaining: Math.max(0, allDriveIds.length - batchIds.length)
      });
    }

    return jsonResponse({
      ok: true,
      actor: actorEmail,
      processedHotels: details.filter(d => !d.deferred).length,
      migratedPhotos: totalMigrated,
      reusedR2Photos: totalReused,
      bytesUploaded: totalBytes,
      failedPhotos,
      details
    });
  }

  // Action 3: Finalize catalog index, design, tickets, landtours & purge Cloudflare Edge caches
  if (action === 'finalize_indexes') {
    const maxPhotos = Math.min(50, Math.max(10, Number(body?.maxPhotos || 40)));
    const [indexDoc, designDoc, ticketsDoc, landtoursDoc] = await Promise.all([
      vaultKey ? fsGetDoc(fsBase, `portal_vault/${encodeURIComponent(vaultKey)}/meta/index`, saToken, fetcher).catch(() => null) : Promise.resolve(null),
      fsGetDoc(fsBase, 'portal_public/design', saToken, fetcher).catch(() => null),
      fsGetDoc(fsBase, 'portal_public/tickets_index', saToken, fetcher).catch(() => null),
      fsGetDoc(fsBase, 'portal_public/landtours_index', saToken, fetcher).catch(() => null)
    ]);

    const parsedIndex = indexDoc && typeof indexDoc.itemsJson === 'string' ? JSON.parse(indexDoc.itemsJson || '[]') : null;
    const parsedDesign = designDoc && typeof designDoc.json === 'string' ? JSON.parse(designDoc.json || '{}') : null;
    const parsedTickets = ticketsDoc && typeof ticketsDoc.json === 'string' ? JSON.parse(ticketsDoc.json || '[]') : null;
    const parsedLandtours = landtoursDoc && typeof landtoursDoc.json === 'string' ? JSON.parse(landtoursDoc.json || '[]') : null;

    const allDriveIds = new Set();
    if (parsedIndex) collectDriveIdsFromAnyObject(parsedIndex, allDriveIds);
    if (parsedDesign) collectDriveIdsFromAnyObject(parsedDesign, allDriveIds);
    if (parsedTickets) collectDriveIdsFromAnyObject(parsedTickets, allDriveIds);
    if (parsedLandtours) collectDriveIdsFromAnyObject(parsedLandtours, allDriveIds);

    const idList = [...allDriveIds];
    const batch = idList.slice(0, maxPhotos);
    const r2CacheSet = new Set();
    const results = await runPool(batch, 6, (did) => ensureDriveIdInR2(did, env, fetcher, r2CacheSet));
    const mirroredMap = new Map();
    let migrated = 0;
    let reused = 0;
    const failed = [];
    for (const r of results) {
      if (r.ok) {
        mirroredMap.set(r.driveId, r.r2Url);
        if (r.reused) reused++;
        else migrated++;
      } else {
        failed.push({ driveId: r.driveId, status: r.status });
      }
    }

    const nowIso = new Date().toISOString();
    const updatedDocs = [];

    if (mirroredMap.size > 0) {
      if (parsedIndex && vaultKey) {
        const r = rewriteDriveUrlsInAnyObject(parsedIndex, mirroredMap);
        if (r.changed) {
          const thumbUpdates = {};
          for (const it of (Array.isArray(r.val) ? r.val : [])) {
            const hid = String(it?.id || '').trim();
            if (!hid || !HOTEL_ID_RE.test(hid)) continue;
            if (it.thumbnail && isR2MediaUrl(it.thumbnail)) {
              thumbUpdates[hid] = {
                thumbnail: it.thumbnail,
                ...(Number.isFinite(Number(it.albumCount ?? it.ac)) ? { albumCount: Number(it.albumCount ?? it.ac) } : {}),
                hasAlbum: Boolean(it.hasAlbum),
                ...(it.ms ? { ms: String(it.ms) } : {}),
                respectManualLock: true,
                updatedAt: nowIso
              };
            }
          }
          if (Object.keys(thumbUpdates).length) {
            const laneRes = await upsertMediaThumbsLaneDoc({
              fsBase,
              vaultKey,
              updatesByHotelId: thumbUpdates,
              saToken,
              fetcher,
              nowIso
            }).catch(() => ({ ok: false }));
            if (laneRes && laneRes.ok) updatedDocs.push('meta/media_thumbs');
          }
          const rev = `r2-${Date.now()}`;
          await fsPatchDoc(fsBase, `portal_vault/${encodeURIComponent(vaultKey)}/meta/index`, {
            itemsJson: JSON.stringify(r.val),
            revision: rev,
            indexHash: rev,
            updatedAt: nowIso
          }, saToken, fetcher);
          updatedDocs.push('meta/index');
        }
      }
      if (parsedDesign) {
        const r = rewriteDriveUrlsInAnyObject(parsedDesign, mirroredMap);
        if (r.changed) {
          r.val.designRev = Math.max(1, Number(r.val.designRev || 0)) + 1;
          r.val.updatedAt = nowIso;
          await fsPatchDoc(fsBase, 'portal_public/design', {
            json: JSON.stringify(r.val),
            updatedAt: nowIso
          }, saToken, fetcher);
          updatedDocs.push('portal_public/design');
        }
      }
      if (parsedTickets) {
        const r = rewriteDriveUrlsInAnyObject(parsedTickets, mirroredMap);
        if (r.changed) {
          await fsPatchDoc(fsBase, 'portal_public/tickets_index', {
            json: JSON.stringify(r.val),
            updatedAt: nowIso
          }, saToken, fetcher);
          updatedDocs.push('portal_public/tickets_index');
        }
      }
      if (parsedLandtours) {
        const r = rewriteDriveUrlsInAnyObject(parsedLandtours, mirroredMap);
        if (r.changed) {
          await fsPatchDoc(fsBase, 'portal_public/landtours_index', {
            json: JSON.stringify(r.val),
            updatedAt: nowIso
          }, saToken, fetcher);
          updatedDocs.push('portal_public/landtours_index');
        }
      }
    }

    // Always bump public stamp & invalidate Edge caches when finalizing
    const publicHash = `r2-${Date.now()}`;
    await fsPatchDoc(fsBase, 'portal_public/stamp', {
      publicHash,
      updatedAt: nowIso,
      scope: 'r2_migration'
    }, saToken, fetcher).catch(() => {});

    let edgeCache = context?.edgeCache || null;
    try { if (!edgeCache && typeof caches !== 'undefined') edgeCache = caches.default; } catch {}
    await invalidatePublicEdgeCaches({ edgeCache, vaultKey, allIndex: true }).catch(() => {});
    if (env?.TT_SEC_KV && typeof env.TT_SEC_KV.put === 'function') {
      await env.TT_SEC_KV.put('catalog_edge_epoch:v1', String(Date.now())).catch(() => {});
    }

    return jsonResponse({
      ok: true,
      migrated,
      reused,
      failed,
      remaining: Math.max(0, idList.length - batch.length),
      hasMore: idList.length > batch.length,
      updatedDocs,
      publicHash
    });
  }

  return jsonResponse({ ok: false, error: 'INVALID_ACTION' }, 400);
}
