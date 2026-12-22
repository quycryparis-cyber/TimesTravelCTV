/**
 * Times Travel CTV v6.7 — Voucher Catalog Config API (functions/api/voucher-catalog.js)
 * - RS256 Firebase ID Token verification via verifyFirebaseIdTokenEdge
 * - Real-time Firestore RBAC verification against portal_admins/{email} (manage_voucher_catalog)
 * - Strict schema validation (max 200 IDs/array, dedupe, 400 OVERLAPPING_VOUCHER_IDS on overlap)
 * - Zero-Wipe Read-Merge-Write on portal_public/design (preserves 100% sibling fields)
 * - Bumps portal_public/stamp & invalidates Cloudflare Edge caches immediately
 */
import {
  verifyFirebaseIdTokenEdge,
  assertNotLoginLockedEdge,
  getCachedGoogleSaAccessToken,
  parseFirestoreDoc,
  isAllowedOrigin,
  jsonResponse
} from '../_lib/edgeAuth.js';
import { invalidatePublicEdgeCaches } from './catalog-edge.js';

const SUPER_ADMIN_EMAIL = 'book.timestravel@gmail.com';
const VOUCHER_ID_RE = /^[a-z0-9_-]{1,80}$/i;
const MAX_IDS_PER_LIST = 200;
const ALLOWED_DELEGATED_ROLES = new Set(['admin', 'product_staff']);
const VOUCHER_COMMIT_SECTION_TITLE = 'Voucher – Commit';
const FIXED_12_COUNT = 12;

function getDefaultEdgeCache(context) {
  if (context?.edgeCache) return context.edgeCache;
  try {
    if (typeof caches !== 'undefined' && caches && caches.default) return caches.default;
  } catch {}
  return null;
}

function hasManageVoucherCatalogPerm(adminDoc) {
  if (!adminDoc || typeof adminDoc !== 'object') return false;
  return Boolean(
    adminDoc.permissions?.manage_voucher_catalog === true
    || adminDoc.perm_manage_voucher_catalog === true
    || adminDoc.manage_voucher_catalog === true
  );
}

function validateIdArray(raw, fieldName) {
  if (raw === undefined) return { ok: true, ids: [] };
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'INVALID_VOUCHER_IDS', message: `${fieldName} must be an array.` };
  }
  if (raw.length > 2000) {
    return { ok: false, error: 'TOO_MANY_VOUCHER_IDS', message: `${fieldName} exceeds maximum allowed length.` };
  }
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    if (typeof item !== 'string') {
      return { ok: false, error: 'INVALID_VOUCHER_ID', message: `${fieldName} contains a non-string ID.` };
    }
    const id = item.trim();
    if (!id || !VOUCHER_ID_RE.test(id)) {
      return { ok: false, error: 'INVALID_VOUCHER_ID', message: `Invalid ID format in ${fieldName}.` };
    }
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length > MAX_IDS_PER_LIST) {
      return { ok: false, error: 'TOO_MANY_VOUCHER_IDS', message: `${fieldName} supports at most ${MAX_IDS_PER_LIST} IDs.` };
    }
  }
  return { ok: true, ids: out };
}

export async function onRequestOptions(context) {
  const { request, env } = context || {};
  const origin = request?.headers?.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  const headers = origin
    ? {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Credentials': 'true',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        Vary: 'Origin'
      }
    : {};
  return new Response(null, { status: 204, headers });
}

export async function onRequestGet(context) {
  const { env } = context || {};
  const fetcher = context?.fetcher || fetch;
  const defaultCatalog = { includedIds: [], excludedIds: [] };

  if (!env?.FB_SA_CLIENT_EMAIL || !env?.FB_SA_PRIVATE_KEY) {
    return jsonResponse({
      ok: true,
      sectionTitle: VOUCHER_COMMIT_SECTION_TITLE,
      fixed12Count: FIXED_12_COUNT,
      voucherCatalog: defaultCatalog,
      designRev: 1
    }, 200);
  }

  const projectId = String(env?.FIREBASE_PROJECT_ID || env?.FB_PROJECT_ID || 'timestravelctv');
  const fsBase = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;
  let saToken;
  try {
    saToken = await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
  } catch {
    return jsonResponse({ ok: false, error: 'UPSTREAM_READ_FAILED' }, 503);
  }

  let designRes;
  try {
    designRes = await fetcher(`${fsBase}/portal_public/design`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${saToken}` }
    });
  } catch {
    return jsonResponse({ ok: false, error: 'UPSTREAM_READ_FAILED' }, 503);
  }

  if (designRes.status === 404) {
    return jsonResponse({
      ok: true,
      sectionTitle: VOUCHER_COMMIT_SECTION_TITLE,
      fixed12Count: FIXED_12_COUNT,
      voucherCatalog: defaultCatalog,
      designRev: 1
    }, 200);
  }
  if (!designRes.ok) {
    return jsonResponse(
      { ok: false, error: 'UPSTREAM_READ_FAILED', upstreamStatus: designRes.status },
      503
    );
  }

  const rawDoc = await designRes.json().catch(() => null);
  const parsedDoc = parseFirestoreDoc(rawDoc);
  if (!parsedDoc || typeof parsedDoc.json !== 'string' || !parsedDoc.json.trim()) {
    return jsonResponse({ ok: false, error: 'CORRUPT_DESIGN_JSON' }, 500);
  }
  let baseDesign;
  try {
    baseDesign = JSON.parse(parsedDoc.json);
  } catch {
    return jsonResponse({ ok: false, error: 'CORRUPT_DESIGN_JSON' }, 500);
  }
  if (!baseDesign || typeof baseDesign !== 'object' || Array.isArray(baseDesign)) {
    return jsonResponse({ ok: false, error: 'CORRUPT_DESIGN_JSON' }, 500);
  }

  const vc = baseDesign.voucherCatalog && typeof baseDesign.voucherCatalog === 'object'
    ? {
        includedIds: Array.isArray(baseDesign.voucherCatalog.includedIds) ? baseDesign.voucherCatalog.includedIds : [],
        excludedIds: Array.isArray(baseDesign.voucherCatalog.excludedIds) ? baseDesign.voucherCatalog.excludedIds : [],
        ...(baseDesign.voucherCatalog.updatedAt ? { updatedAt: baseDesign.voucherCatalog.updatedAt } : {}),
        ...(baseDesign.voucherCatalog.updatedBy ? { updatedBy: baseDesign.voucherCatalog.updatedBy } : {})
      }
    : defaultCatalog;

  return jsonResponse({
    ok: true,
    sectionTitle: VOUCHER_COMMIT_SECTION_TITLE,
    fixed12Count: FIXED_12_COUNT,
    voucherCatalog: vc,
    designRev: Number(baseDesign.designRev || 1)
  }, 200);
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;
  const edgeCache = getDefaultEdgeCache(context);

  // 1. Verify Firebase ID Token (RS256)
  const authHdr = request.headers.get('Authorization') || '';
  const idToken = authHdr.startsWith('Bearer ') ? authHdr.slice(7).trim() : '';
  if (!idToken) {
    return jsonResponse({ ok: false, error: 'AUTH_REQUIRED' }, 401);
  }

  const projectId = String(env?.FIREBASE_PROJECT_ID || env?.FB_PROJECT_ID || 'timestravelctv');
  const verified = await verifyFirebaseIdTokenEdge(idToken, projectId, fetcher);
  if (!verified || !verified.email) {
    return jsonResponse({ ok: false, error: 'AUTH_REQUIRED' }, 401);
  }
  const emailLower = String(verified.email).trim().toLowerCase();
  const lockCheck = await assertNotLoginLockedEdge(
    env,
    { email: emailLower, uid: verified.uid, iatSec: verified.iat, bypassCache: true },
    fetcher
  );
  if (lockCheck.locked) {
    return jsonResponse(
      { ok: false, error: 'ACCOUNT_LOGIN_LOCKED', message: lockCheck.reason },
      403,
      { 'Set-Cookie': lockCheck.clearCookieHeader }
    );
  }

  // 2. Ensure Service Account is configured
  if (!env?.FB_SA_CLIENT_EMAIL || !env?.FB_SA_PRIVATE_KEY) {
    return jsonResponse({ ok: false, error: 'EDGE_SA_NOT_CONFIGURED' }, 503);
  }

  const fsBase = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;
  let saToken;
  try {
    saToken = await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
  } catch {
    return jsonResponse({ ok: false, error: 'UPSTREAM_READ_FAILED' }, 503);
  }

  // 3. Real-time Firestore RBAC check against portal_admins/{email}
  if (emailLower !== SUPER_ADMIN_EMAIL) {
    let adminRes;
    try {
      adminRes = await fetcher(`${fsBase}/portal_admins/${encodeURIComponent(emailLower)}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${saToken}` }
      });
    } catch {
      return jsonResponse({ ok: false, error: 'UPSTREAM_READ_FAILED' }, 503);
    }

    if (adminRes.status === 404) {
      return jsonResponse({ ok: false, error: 'FORBIDDEN_VOUCHER_CATALOG' }, 403);
    }
    if (!adminRes.ok) {
      return jsonResponse({ ok: false, error: 'UPSTREAM_READ_FAILED', upstreamStatus: adminRes.status }, 503);
    }

    const adminDoc = parseFirestoreDoc(await adminRes.json().catch(() => null));
    const staffRole = String(adminDoc?.staffRole || adminDoc?.role || '').trim();
    const isAuthorized = Boolean(
      adminDoc
      && adminDoc.active === true
      && (
        staffRole === 'super_admin'
        || (ALLOWED_DELEGATED_ROLES.has(staffRole) && hasManageVoucherCatalogPerm(adminDoc))
      )
    );
    if (!isAuthorized) {
      return jsonResponse({ ok: false, error: 'FORBIDDEN_VOUCHER_CATALOG' }, 403);
    }
  }

  // 4. Parse & validate JSON body
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400);
  }

  const incCheck = validateIdArray(body.includedIds, 'includedIds');
  if (!incCheck.ok) {
    return jsonResponse({ ok: false, error: incCheck.error, message: incCheck.message }, 400);
  }
  const excCheck = validateIdArray(body.excludedIds, 'excludedIds');
  if (!excCheck.ok) {
    return jsonResponse({ ok: false, error: excCheck.error, message: excCheck.message }, 400);
  }

  const includedIds = incCheck.ids;
  const excludedIds = excCheck.ids;
  const incSet = new Set(includedIds);
  const overlappingIds = excludedIds.filter((id) => incSet.has(id));
  if (overlappingIds.length > 0) {
    return jsonResponse({ ok: false, error: 'OVERLAPPING_VOUCHER_IDS', overlappingIds }, 400);
  }

  // 5. Zero-Wipe Read-Merge-Write on portal_public/design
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
    return jsonResponse(
      { ok: false, error: 'UPSTREAM_READ_FAILED', upstreamStatus: designRes.status },
      503
    );
  }

  let baseDesign;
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

  const nowIso = new Date().toISOString();
  const prevRev = Number(baseDesign.designRev || 0);
  const nextDesignRev = Number.isFinite(prevRev) && prevRev >= 1 ? Math.floor(prevRev) + 1 : 2;
  const voucherCatalog = {
    includedIds,
    excludedIds,
    updatedAt: nowIso,
    updatedBy: emailLower
  };
  const nextDesign = {
    ...baseDesign,
    voucherCatalog,
    designRev: nextDesignRev,
    updatedAt: nowIso
  };

  // 6. PATCH portal_public/design (preserve 100% sibling fields)
  let patchDesignRes;
  try {
    patchDesignRes = await fetcher(`${fsBase}/portal_public/design`, {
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
  if (!patchDesignRes.ok) {
    return jsonResponse(
      { ok: false, error: 'UPSTREAM_WRITE_FAILED', upstreamStatus: patchDesignRes.status },
      502
    );
  }

  // 7. Bump portal_public/stamp
  const publicHash = `voucherCatalog-${Date.now()}`;
  let patchStampRes;
  try {
    patchStampRes = await fetcher(`${fsBase}/portal_public/stamp`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${saToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        fields: {
          publicHash: { stringValue: publicHash },
          scope: { stringValue: 'voucherCatalog' },
          updatedAt: { stringValue: nowIso }
        }
      })
    });
  } catch {
    return jsonResponse({ ok: false, error: 'STAMP_WRITE_FAILED' }, 502);
  }
  if (!patchStampRes.ok) {
    return jsonResponse(
      { ok: false, error: 'STAMP_WRITE_FAILED', upstreamStatus: patchStampRes.status },
      502
    );
  }

  // 8. Invalidate Cloudflare Edge & in-isolate caches
  const vaultKey = String(env?.CTV_VAULT_KEY || '').trim();
  await invalidatePublicEdgeCaches({ edgeCache, vaultKey });

  return jsonResponse({
    ok: true,
    sectionTitle: VOUCHER_COMMIT_SECTION_TITLE,
    fixed12Count: FIXED_12_COUNT,
    voucherCatalog: nextDesign.voucherCatalog,
    designRev: nextDesign.designRev,
    publicHash
  }, 200);
}
