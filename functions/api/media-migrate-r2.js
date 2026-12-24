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

const SUPER_ADMIN_EMAIL = 'book.timestravel@gmail.com';
const ALLOWED_MIME = new Set(['image/webp', 'image/jpeg', 'image/png', 'image/gif']);
const DRIVE_ID_PATTERNS = [
  /lh3\.googleusercontent\.com\/d\/([A-Za-z0-9_-]{12,})/i,
  /drive\.google\.com\/file\/d\/([A-Za-z0-9_-]{12,})/i,
  /drive\.google\.com\/(?:uc|thumbnail|open)\?[^#\s]*\bid=([A-Za-z0-9_-]{12,})/i,
  /drive\.usercontent\.google\.com\/download\?[^#\s]*\bid=([A-Za-z0-9_-]{12,})/i,
  /docs\.google\.com\/uc\?[^#\s]*\bid=([A-Za-z0-9_-]{12,})/i
];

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
  if (!adminDoc || typeof adminDoc !== 'object' || adminDoc.active !== true) return false;
  const role = String(adminDoc.staffRole || adminDoc.role || '').trim();
  if (role === 'super_admin') return true;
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

async function fsListCollection(fsBase, colPath, saToken, fetcher, maxPages = 12) {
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

  if (!env?.TT_MEDIA_R2 || typeof env.TT_MEDIA_R2.put !== 'function') {
    return jsonResponse({ ok: false, error: 'R2_BINDING_NOT_CONFIGURED' }, 503);
  }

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

  // Action 4 (Flow 1 — GAS direct ingest right after Sheet Drive folder scan)
  if (action === 'ingest_hotel_drive') {
    const rawPhotos = Array.isArray(body?.drivePhotos) ? body.drivePhotos.slice(0, 60) : [];
    const hotelId = String(body?.hotelId || '').trim();
    if (!rawPhotos.length) {
      return jsonResponse({ ok: true, hotelId, photos: [], migratedCount: 0, reusedR2Count: 0, failedIds: [] });
    }
    const uniqueIds = [...new Set(rawPhotos.map(p => String(p?.id || extractRawDriveId(p?.url || p?.thumb) || '').trim()).filter(Boolean))];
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
      const did = String(p?.id || extractRawDriveId(p?.url || p?.thumb) || '').trim();
      const r2Url = mirroredMap.get(did);
      if (r2Url) {
        return { ...p, id: did, driveId: did, url: r2Url, thumb: r2Url };
      }
      return p;
    });
    return jsonResponse({ ok: true, hotelId, photos, migratedCount, reusedR2Count, failedIds });
  }

  // Remaining actions require Firestore SA token
  if (!saToken) {
    if (!env?.FB_SA_CLIENT_EMAIL || !env?.FB_SA_PRIVATE_KEY) {
      return jsonResponse({ ok: false, error: 'EDGE_SA_NOT_CONFIGURED' }, 503);
    }
    saToken = await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
  }

  const vaultKey = String(env?.CTV_VAULT_KEY || '').trim();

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
