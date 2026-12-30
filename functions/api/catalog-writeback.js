/**
 * Times Travel CTV v6.8.50 — Universal Public Cache Purge & Direct Google Sheets REST API v4 2-Way Writeback
 * Endpoint: POST /api/catalog-writeback
 *
 * Root-Cause Fix (Shift-Left):
 *   1. Solves Landtour / Tickets / Inventory / Design edits appearing "lost" after reload by atomically
 *      bumping portal_public/stamp + purging Cloudflare Edge Cache + incrementing TT_SEC_KV catalog_edge_epoch:v1.
 *   2. Provides true 2-way Web -> Firestore -> Google Sheets REST API v4 writeback (using Service Account
 *      tt-edge-auth@timestravelctv.iam.gserviceaccount.com) without requiring legacy GAS web-app webhooks:
 *        - action="purge_public_cache"       -> purges public_bundle & index Edge caches immediately
 *        - action="sync_landtour_to_sheet"   -> upserts/deletes Landtour + R2 WebP cover/itinerary URLs into _WEB_LANDTOUR_SYNC
 *        - action="sync_tickets_to_sheet"    -> upserts Tickets catalog + R2 WebP media into _WEB_TICKETS_SYNC
 *        - action="sync_supplier_email_to_sheet" -> writes edited To/CC/Status directly back to NGUON HANG TIMES TRAVEL
 */
import {
  getCachedGoogleSaAccessToken,
  parseFirestoreDoc,
  readPilotPersonaHeader,
  sha256HexEdge,
  toFirestoreValue,
  isAllowedOrigin,
  jsonResponse
} from '../_lib/edgeAuth.js';
import { assertMediaWriteAuthorized, verifyStrictFirebaseBearer, SUPER_ADMIN_EMAIL } from '../_lib/opsPolicyGuards.js';
import { invalidatePublicEdgeCaches } from './catalog-edge.js';
import { buildAllotmentVisibilityDocId } from '../../src/AllotmentEngine.js';
import { dedupeLandtoursById as baseDedupeLandtoursById } from '../../src/FirestoreCatalog.js';
import {
  CANONICAL_LANDTOUR_DN_TAB_GID,
  CANONICAL_LANDTOUR_DN_7_TOURS,
  parseCanonicalLandtourDnValues,
  buildWebLandtourSyncRow,
  isLandtourDiscontinued,
  isValidLandtourItineraryImageUrl
} from '../../src/utils/LandtourPricingSchema.js';

export { parseCanonicalLandtourDnValues, buildWebLandtourSyncRow };
import {
  canonicalizeSupplierEmailStatus,
  sanitizeSupplierBookingToAndCc
} from '../_lib/opsSchema.js';

/**
 * T23-M18 (v6.9.3): Consistent Landtour deduplication at Writeback layer, backed by Wave 0
 * `FirestoreCatalog.dedupeLandtoursById`, while preserving cover/itinerary URLs & docSource.
 */
export function dedupeLandtoursById(list = []) {
  if (!Array.isArray(list)) return [];
  const winners = baseDedupeLandtoursById(list);
  const siblingsById = new Map();
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const rawId = String(raw.id || raw.tourId || '').trim().toLowerCase();
    if (!rawId) continue;
    if (!siblingsById.has(rawId)) siblingsById.set(rawId, []);
    siblingsById.get(rawId).push(raw);
  }
  return winners.map((w) => {
    const key = String(w?.id || w?.tourId || '').trim().toLowerCase();
    const sibs = key ? (siblingsById.get(key) || []) : [];
    if (sibs.length <= 1) return w;
    const merged = { ...w };
    for (const s of sibs) {
      if (!merged.coverUrl && s.coverUrl) merged.coverUrl = s.coverUrl;
      if (!merged.thumbnail && s.thumbnail) merged.thumbnail = s.thumbnail;
      if (!merged.scheduleImageUrl && s.scheduleImageUrl) merged.scheduleImageUrl = s.scheduleImageUrl;
      if (!merged.docSource && s.docSource) merged.docSource = s.docSource;
    }
    return merged;
  });
}

const ISO_DATE_STRICT_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const PLACEHOLDER_PERIOD_RE = /^cập nhật từ google sheet$/i;

function isValidIsoCalendarDate(raw) {
  const m = ISO_DATE_STRICT_RE.exec(String(raw || '').trim());
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 2000 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function formatIsoToViDate(iso) {
  const m = ISO_DATE_STRICT_RE.exec(String(iso || '').trim());
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

function isStrictFounderActor(actor) {
  if (!actor || typeof actor !== 'object') return false;
  const email = String(actor.email || '').trim().toLowerCase();
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return actor.isSuperAdmin === true || email === SUPER_ADMIN_EMAIL || role === 'super_admin' || role === 'founder';
}

const ALLOTMENT_VISIBILITY_ROLES = new Set(['super_admin', 'founder', 'admin', 'product', 'product_staff', 'ops_product']);
const ALLOTMENT_INTERNAL_NOTE_ROLES = new Set([
  'super_admin',
  'founder',
  'admin',
  'product',
  'product_staff',
  'ops_product',
  'sales',
  'ops_sales',
  'sale',
  'manager',
  'ops_manager',
  'director',
  'agm',
  'team_lead',
  'operator',
  'ops_operator',
  'ops',
  'staff',
  'accountant',
  'ops_accountant',
  'ke_toan'
]);

export function canActorManageAllotmentVisibility(actor) {
  if (!actor || typeof actor !== 'object' || actor.active === false) return false;
  if (isStrictFounderActor(actor)) return true;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return ALLOTMENT_VISIBILITY_ROLES.has(role);
}

export function canActorEditAllotmentNotes(actor) {
  if (!actor || typeof actor !== 'object' || actor.active === false) return false;
  if (canActorManageAllotmentVisibility(actor)) return true;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return ALLOTMENT_INTERNAL_NOTE_ROLES.has(role);
}

async function resolveAllotmentWriteActor(request, env, { fetcher, verifyFn, loadAdminFn, resolveScopeToken, fsBase }) {
  const auth = await verifyStrictFirebaseBearer(request, env, { verifyFn, fetcher });
  if (!auth.ok) return auth;

  const pilotPersona = readPilotPersonaHeader(request);
  if (pilotPersona) {
    return {
      ok: false,
      status: 403,
      error: 'ALLOTMENT_VISIBILITY_FORBIDDEN',
      reason: 'PILOT_PERSONA_BLOCKED',
      message: 'Vai trò xem thử hiện tại không có quyền cập nhật cấu hình Quỹ phòng sẵn.'
    };
  }

  const hasSa = Boolean(env?.FB_SA_CLIENT_EMAIL && env?.FB_SA_PRIVATE_KEY);
  const allowTestBypass = env?.TT_ALLOW_MEDIA_NO_SA_TEST === '1';
  if (!loadAdminFn && !hasSa && !allowTestBypass) {
    return {
      ok: false,
      status: 503,
      error: 'EDGE_SA_NOT_CONFIGURED',
      message: 'Dịch vụ xác thực quản trị chưa được cấu hình trên máy chủ.'
    };
  }

  const email = auth.email;
  if (auth.verified.isSuperAdmin === true || email === SUPER_ADMIN_EMAIL) {
    return {
      ok: true,
      status: 200,
      actor: {
        uid: auth.uid,
        email,
        role: 'super_admin',
        staffRole: 'super_admin',
        isSuperAdmin: true,
        active: true,
        permissions: {}
      }
    };
  }

  let adminDoc = null;
  if (loadAdminFn) {
    try {
      adminDoc = await loadAdminFn(email, env);
    } catch {
      return {
        ok: false,
        status: 503,
        error: 'UPSTREAM_READ_FAILED',
        message: 'Không thể kiểm tra quyền quản trị lúc này. Vui lòng thử lại.'
      };
    }
  } else if (hasSa) {
    let saToken = '';
    try {
      saToken = await resolveScopeToken('https://www.googleapis.com/auth/datastore');
    } catch {
      return {
        ok: false,
        status: 503,
        error: 'UPSTREAM_READ_FAILED',
        message: 'Không thể kết nối dịch vụ xác thực quyền quản trị.'
      };
    }
    const readAdmin = await readFirestoreDocRaw(fsBase, `portal_admins/${encodeURIComponent(email)}`, saToken, fetcher);
    if (!readAdmin.ok) {
      return {
        ok: false,
        status: 503,
        error: 'UPSTREAM_READ_FAILED',
        message: 'Không thể kiểm tra quyền quản trị lúc này.'
      };
    }
    adminDoc = readAdmin.doc;
  }

  if (!adminDoc || typeof adminDoc !== 'object' || adminDoc.active === false) {
    return {
      ok: true,
      status: 200,
      actor: {
        uid: auth.uid,
        email,
        role: 'ctv',
        staffRole: 'ctv',
        isSuperAdmin: false,
        active: adminDoc ? adminDoc.active !== false : true,
        permissions: {}
      }
    };
  }

  const role = String(adminDoc.staffRole || adminDoc.role || '').trim().toLowerCase() || 'ctv';
  return {
    ok: true,
    status: 200,
    actor: {
      uid: auth.uid,
      email,
      role,
      staffRole: role,
      isSuperAdmin: role === 'super_admin' || adminDoc.isSuperAdmin === true,
      active: adminDoc.active !== false,
      permissions: adminDoc.permissions && typeof adminDoc.permissions === 'object' ? adminDoc.permissions : {},
      adminDoc
    }
  };
}

function hasAnyActorPerm(actor, permKeys = []) {
  const perms = actor?.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  const doc = actor?.adminDoc && typeof actor.adminDoc === 'object' ? actor.adminDoc : {};
  return permKeys.some((k) => Boolean(perms[k] === true || doc[`perm_${k}`] === true || doc[k] === true));
}

function canActorEditLandtourValidPeriod(actor) {
  if (isStrictFounderActor(actor)) return true;
  const role = String(actor?.staffRole || actor?.role || '').trim().toLowerCase();
  if (!['admin', 'product_staff', 'product', 'ops_product'].includes(role)) return false;
  if (hasAnyActorPerm(actor, ['write_content', 'inventory_flights'])) return true;
  if (role === 'admin') {
    const perms = actor?.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
    const doc = actor?.adminDoc && typeof actor.adminDoc === 'object' ? actor.adminDoc : {};
    const hasExplicitKeys = Object.keys(perms).length > 0
      || 'perm_write_content' in doc
      || 'perm_inventory_flights' in doc
      || 'write_content' in doc
      || 'inventory_flights' in doc;
    return !hasExplicitKeys;
  }
  return false;
}

async function readFirestoreDocRaw(fsBase, docPath, saToken, fetcher) {
  const res = await fetcher(`${fsBase}/${docPath}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${saToken}` }
  });
  if (res.status === 404) return { ok: true, found: false, doc: null };
  if (!res.ok) return { ok: false, status: res.status, error: `FS_READ_${res.status}` };
  const raw = await res.json().catch(() => null);
  return { ok: true, found: true, doc: raw ? parseFirestoreDoc(raw) : null };
}

async function patchFirestoreDocFields(fsBase, docPath, obj, saToken, fetcher) {
  const fields = {};
  const maskParams = [];
  for (const [k, v] of Object.entries(obj || {})) {
    if (v === undefined) continue;
    fields[k] = toFirestoreValue(v);
    maskParams.push(`updateMask.fieldPaths=${encodeURIComponent(k)}`);
  }
  const qs = maskParams.length ? `?${maskParams.join('&')}` : '';
  const res = await fetcher(`${fsBase}/${docPath}${qs}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${saToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields })
  });
  if (!res.ok) return { ok: false, status: res.status, error: `FS_PATCH_${res.status}` };
  return { ok: true, status: res.status };
}

async function updateLandtourValidPeriodInSheet({
  sheetId,
  rowId,
  tour,
  validPeriod,
  nowIso,
  actorEmail,
  sheetsToken,
  fetcher
}) {
  const ensure = await ensureSheetTabExists(sheetId, LANDTOUR_SYNC_TAB, LANDTOUR_SYNC_HEADERS, sheetsToken, fetcher);
  if (!ensure.ok) return ensure;

  const escTab = LANDTOUR_SYNC_TAB.replace(/'/g, "''");
  const colARange = `'${escTab}'!A1:A2000`;
  const getRes = await fetcher(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(colARange)}`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${sheetsToken}` }
    }
  );
  if (!getRes.ok) {
    return { ok: false, status: getRes.status, error: getRes.status === 403 ? 'SHEET_PERMISSION_403' : `SHEETS_READ_${getRes.status}` };
  }
  const getJson = await getRes.json().catch(() => ({}));
  const rows = Array.isArray(getJson?.values) ? getJson.values : [];

  let targetRowNum = -1;
  const rowIdLower = rowId.toLowerCase();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i]?.[0] || '').trim().toLowerCase() === rowIdLower) {
      targetRowNum = i + 1;
      break;
    }
  }

  // Targeted partial update: ONLY Col F (Hiệu lực) + Col P:Q (Cập nhật lúc, Người sửa) — NEVER touches prices or other rows
  if (targetRowNum >= 2) {
    const rangeValid = `'${escTab}'!F${targetRowNum}`;
    const rangeAudit = `'${escTab}'!P${targetRowNum}:Q${targetRowNum}`;
    const batchRes = await fetcher(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchUpdate`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${sheetsToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          valueInputOption: 'USER_ENTERED',
          data: [
            { range: rangeValid, values: [[cleanCellText(validPeriod, 120)]] },
            { range: rangeAudit, values: [[nowIso, actorEmail]] }
          ]
        })
      }
    );
    if (!batchRes.ok) {
      return { ok: false, status: batchRes.status, error: batchRes.status === 403 ? 'SHEET_PERMISSION_403' : `SHEETS_WRITE_${batchRes.status}` };
    }
    return {
      ok: true,
      sheetId,
      tabName: LANDTOUR_SYNC_TAB,
      rowNumber: targetRowNum,
      partialUpdate: true,
      updatedRanges: [rangeValid, rangeAudit]
    };
  }

  // Row does not yet exist in _WEB_LANDTOUR_SYNC -> append clean single row without touching any existing rows
  const rowValues = [
    rowId,
    cleanCellText(tour?.kind === 'package' ? 'Tour trọn gói' : 'Landtour', 40),
    cleanCellText(tour?.title || tour?.name || '', 250),
    cleanCellText(tour?.destination || '', 120),
    cleanCellText(tour?.departure || '', 200),
    cleanCellText(validPeriod, 120),
    cleanCellText(tour?.coverUrl || tour?.thumbnail || '', 500),
    cleanCellText(tour?.scheduleImageUrl || '', 500),
    formatPricesSummary(tour?.prices),
    cleanCellText(tour?.shortDesc || '', 600),
    cleanCellText(tour?.includes || '', 1200),
    cleanCellText(tour?.childPolicy || '', 1000),
    cleanCellText(tour?.surcharges || '', 1000),
    cleanCellText(tour?.notes || '', 1000),
    tour?.active === false ? 'INACTIVE' : 'ACTIVE',
    nowIso,
    actorEmail
  ];
  return upsertRowByFirstColumnId({
    sheetId,
    tabName: LANDTOUR_SYNC_TAB,
    headers: LANDTOUR_SYNC_HEADERS,
    rowId,
    rowValues,
    sheetsToken,
    fetcher
  });
}

const PRICE_MASTER_SHEET_ID = '1pTQ6C0h9Mu8ArtsCKVUXrcj1RSpCAEAiS4uOLeoHUHY';
const NGUON_HANG_SHEET_ID = '1q7UoFMxJuRDv9nFxftRk5lcj0p7djBlpHCjVtWTTK20';
const LANDTOUR_SYNC_TAB = '_WEB_LANDTOUR_SYNC';
const TICKETS_SYNC_TAB = '_WEB_TICKETS_SYNC';
const DEALS_SYNC_TAB = '_WEB_DEALS_SYNC';
const HOTEL_MEDIA_SYNC_TAB = '_WEB_HOTEL_MEDIA_SYNC';
const SUPPLIER_EMAIL_TAB = 'EMAIL NHÀ CUNG CẤP';

const LANDTOUR_SYNC_HEADERS = Object.freeze([
  'ID',
  'Loại',
  'Tiêu đề',
  'Điểm đến',
  'Khởi hành',
  'Hiệu lực',
  'Ảnh bìa (R2/WebP)',
  'Ảnh lịch trình (R2/WebP)',
  'Bảng giá tóm tắt',
  'Mô tả ngắn',
  'Bao gồm',
  'Chính sách trẻ em',
  'Phụ thu',
  'Ghi chú',
  'Trạng thái',
  'Cập nhật lúc',
  'Người sửa'
]);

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

function cleanCellText(val, maxLen = 1500) {
  return String(val ?? '').replace(/\r\n/g, '\n').trim().slice(0, maxLen);
}

function formatPricesSummary(prices) {
  if (!Array.isArray(prices) || !prices.length) return '';
  return prices
    .map((r) => {
      if (!r || typeof r !== 'object') return '';
      const lbl = String(r.label || 'Tiêu chuẩn').trim();
      const ag = Number(r.agencyPrice || 0);
      const rt = Number(r.retailPrice || 0);
      const unit = String(r.unit || 'khách').trim();
      return `${lbl}: ĐL ${ag.toLocaleString('en-US')} / Lẻ ${rt.toLocaleString('en-US')} (${unit})`;
    })
    .filter(Boolean)
    .join('\n')
    .slice(0, 1500);
}

async function purgeAllPublicCaches(context, env, saToken, scope, fetcher) {
  const nowIso = new Date().toISOString();
  const publicHash = `${String(scope || 'catalog').replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || 'catalog'}-${Date.now()}`;
  const projectId = String(env?.FIREBASE_PROJECT_ID || env?.FB_PROJECT_ID || 'timestravelctv');
  const fsBase = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;
  const vaultKey = String(env?.CTV_VAULT_KEY || '').trim();

  if (saToken) {
    const patchUrl = `${fsBase}/portal_public/stamp?updateMask.fieldPaths=publicHash&updateMask.fieldPaths=updatedAt&updateMask.fieldPaths=scope`;
    await fetcher(patchUrl, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${saToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fields: {
          publicHash: toFirestoreValue(publicHash),
          updatedAt: toFirestoreValue(nowIso),
          scope: toFirestoreValue(String(scope || 'catalog'))
        }
      })
    }).catch(() => {});
  }

  const edgeCache = getDefaultEdgeCache(context);
  await invalidatePublicEdgeCaches({ edgeCache, vaultKey, allIndex: true }).catch(() => {});
  if (env?.TT_SEC_KV && typeof env.TT_SEC_KV.put === 'function') {
    await env.TT_SEC_KV.put('catalog_edge_epoch:v1', String(Date.now())).catch(() => {});
  }
  return { publicHash, updatedAt: nowIso };
}

async function ensureSheetTabExists(sheetId, tabName, headers, sheetsToken, fetcher) {
  const metaUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}?fields=sheets.properties.title`;
  const metaRes = await fetcher(metaUrl, {
    method: 'GET',
    headers: { Authorization: `Bearer ${sheetsToken}` }
  });
  if (metaRes.status === 403 || metaRes.status === 404) {
    return { ok: false, status: metaRes.status, error: metaRes.status === 403 ? 'SHEET_PERMISSION_403' : 'SHEET_NOT_FOUND_404' };
  }
  if (!metaRes.ok) {
    return { ok: false, status: metaRes.status, error: `SHEETS_META_${metaRes.status}` };
  }
  const metaJson = await metaRes.json().catch(() => ({}));
  const titles = (Array.isArray(metaJson?.sheets) ? metaJson.sheets : [])
    .map((s) => String(s?.properties?.title || ''));
  if (!titles.includes(tabName)) {
    const addRes = await fetcher(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}:batchUpdate`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${sheetsToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requests: [{ addSheet: { properties: { title: tabName } } }]
        })
      }
    );
    if (!addRes.ok) {
      return { ok: false, status: addRes.status, error: addRes.status === 403 ? 'SHEET_PERMISSION_403' : `SHEETS_ADDTAB_${addRes.status}` };
    }
    const hdrRange = `'${tabName.replace(/'/g, "''")}'!A1`;
    await fetcher(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(hdrRange)}?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        headers: { Authorization: `Bearer ${sheetsToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ values: [headers] })
      }
    );
  }
  return { ok: true };
}

async function upsertRowByFirstColumnId({ sheetId, tabName, headers, rowId, rowValues, sheetsToken, fetcher }) {
  const ensure = await ensureSheetTabExists(sheetId, tabName, headers, sheetsToken, fetcher);
  if (!ensure.ok) return ensure;

  const escTab = tabName.replace(/'/g, "''");
  const colARange = `'${escTab}'!A1:A2000`;
  const getRes = await fetcher(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(colARange)}`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${sheetsToken}` }
    }
  );
  if (!getRes.ok) {
    return { ok: false, status: getRes.status, error: getRes.status === 403 ? 'SHEET_PERMISSION_403' : `SHEETS_READ_${getRes.status}` };
  }
  const getJson = await getRes.json().catch(() => ({}));
  const rows = Array.isArray(getJson?.values) ? getJson.values : [];

  let targetRowNum = -1;
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i]?.[0] || '').trim() === rowId) {
      targetRowNum = i + 1;
      break;
    }
  }

  if (rows.length === 0) {
    const initRange = `'${escTab}'!A1`;
    await fetcher(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(initRange)}?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        headers: { Authorization: `Bearer ${sheetsToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ values: [headers] })
      }
    );
    targetRowNum = 2;
  } else if (targetRowNum < 0) {
    targetRowNum = rows.length + 1;
  }

  const writeRange = `'${escTab}'!A${targetRowNum}`;
  const putRes = await fetcher(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(writeRange)}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      headers: { Authorization: `Bearer ${sheetsToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ values: [rowValues] })
    }
  );
  if (!putRes.ok) {
    return { ok: false, status: putRes.status, error: putRes.status === 403 ? 'SHEET_PERMISSION_403' : `SHEETS_WRITE_${putRes.status}` };
  }
  return { ok: true, sheetId, tabName, rowNumber: targetRowNum };
}

async function replaceSheetTableRows({ sheetId, tabName, headers, rows, sheetsToken, fetcher }) {
  const ensure = await ensureSheetTabExists(sheetId, tabName, headers, sheetsToken, fetcher);
  if (!ensure.ok) return ensure;

  const escTab = tabName.replace(/'/g, "''");
  const clearRange = `'${escTab}'!A1:Z2000`;
  await fetcher(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(clearRange)}:clear`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${sheetsToken}`, 'Content-Type': 'application/json' },
      body: '{}'
    }
  ).catch(() => {});

  const allValues = [headers, ...(Array.isArray(rows) ? rows : [])];
  const writeRange = `'${escTab}'!A1`;
  const putRes = await fetcher(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(writeRange)}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      headers: { Authorization: `Bearer ${sheetsToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ values: allValues })
    }
  );
  if (!putRes.ok) {
    return { ok: false, status: putRes.status, error: putRes.status === 403 ? 'SHEET_PERMISSION_403' : `SHEETS_WRITE_${putRes.status}` };
  }
  return { ok: true, sheetId, tabName, rowCount: allValues.length - 1 };
}

/**
 * Reusable direct Google Sheets REST API v4 writeback for Supplier booking email (To/CC/Status)
 * back to NGUON HANG TIMES TRAVEL -> tab "EMAIL NHÀ CUNG CẤP" (Columns E:G; Col D is Khu vực).
 */
export async function writeSupplierEmailToNguonHangSheet({
  env,
  supplierCode = '',
  facilityId = '',
  bookingEmail = '',
  bookingEmailCc = [],
  emailVerified = false,
  emailVerifiedStatus = '',
  fetcher = fetch
} = {}) {
  const cleanCode = cleanCellText(supplierCode, 48).toUpperCase();
  const cleanFac = cleanCellText(facilityId, 96);
  const sanitized = sanitizeSupplierBookingToAndCc(bookingEmail, bookingEmailCc);
  const cleanTo = sanitized.to || cleanCellText(bookingEmail, 200).toLowerCase();
  const cleanCc = sanitized.ccText;
  const rawStatus = cleanCellText(emailVerifiedStatus, 80);
  const verifiedLabel = rawStatus
    ? canonicalizeSupplierEmailStatus(rawStatus, cleanTo)
    : (emailVerified ? 'Đã xác minh' : (cleanTo ? 'Chờ xác minh' : 'Chưa có email'));
  if (!cleanCode && !cleanFac) {
    return { ok: false, skipped: true, reason: 'MISSING_SUPPLIER_KEY' };
  }
  if (!env?.FB_SA_CLIENT_EMAIL || !env?.FB_SA_PRIVATE_KEY) {
    return { ok: false, skipped: true, reason: 'SHEETS_SA_NOT_CONFIGURED' };
  }
  let sheetsToken = '';
  try {
    sheetsToken = await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/spreadsheets', fetcher);
  } catch {
    return { ok: false, skipped: true, reason: 'SHEETS_SA_TOKEN_ERROR' };
  }

  const sheetId = String(env?.NGUON_HANG_SHEET_ID || NGUON_HANG_SHEET_ID).trim();
  const escTab = SUPPLIER_EMAIL_TAB.replace(/'/g, "''");
  const readRes = await fetcher(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(`'${escTab}'!A1:I2000`)}`,
    { method: 'GET', headers: { Authorization: `Bearer ${sheetsToken}` } }
  );
  if (!readRes.ok) {
    return { ok: false, status: readRes.status, error: readRes.status === 403 ? 'SHEET_PERMISSION_403' : `SHEETS_READ_${readRes.status}` };
  }
  const readJson = await readRes.json().catch(() => ({}));
  const rows = Array.isArray(readJson?.values) ? readJson.values : [];
  let matchRowNum = -1;
  for (let i = 3; i < rows.length; i++) {
    const colA = String(rows[i]?.[0] || '').trim().toUpperCase();
    const colI = String(rows[i]?.[8] || '').trim();
    if ((cleanCode && colA === cleanCode) || (cleanFac && colI === cleanFac)) {
      matchRowNum = i + 1;
      break;
    }
  }
  if (matchRowNum < 0) {
    return { ok: true, matched: false, reason: 'SUPPLIER_ROW_NOT_FOUND_IN_SHEET' };
  }

  const range = `'${escTab}'!E${matchRowNum}:G${matchRowNum}`;
  const putRes = await fetcher(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      headers: { Authorization: `Bearer ${sheetsToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ values: [[cleanTo, cleanCc, verifiedLabel]] })
    }
  );
  if (!putRes.ok) {
    return { ok: false, status: putRes.status, error: putRes.status === 403 ? 'SHEET_PERMISSION_403' : `SHEETS_WRITE_${putRes.status}` };
  }
  return { ok: true, matched: true, sheetId, tabName: SUPPLIER_EMAIL_TAB, rowNumber: matchRowNum, writtenRange: range };
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;
  const origin = request.headers.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  const corsHeaders = buildCorsHeaders(origin);

  const authHdr = request.headers.get('Authorization') || '';
  if (!authHdr.startsWith('Bearer ')) {
    return jsonResponse(
      { ok: false, error: 'AUTH_REQUIRED', message: 'Vui lòng đăng nhập để tiếp tục.' },
      401,
      corsHeaders
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400, corsHeaders);
  }

  const action = String(body?.action || '').trim().toLowerCase();
  const saEmailHint = String(env?.FB_SA_CLIENT_EMAIL || '').trim();
  const projectId = String(env?.FIREBASE_PROJECT_ID || env?.FB_PROJECT_ID || 'timestravelctv');
  const fsBase = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;

  const resolveScopeToken = async (scope) => {
    if (typeof context.saTokenProvider === 'function') {
      return String((await context.saTokenProvider(scope)) || '');
    }
    if (scope === 'https://www.googleapis.com/auth/datastore' && context.saToken) {
      return String(context.saToken);
    }
    if (scope === 'https://www.googleapis.com/auth/spreadsheets' && context.sheetsToken) {
      return String(context.sheetsToken);
    }
    return getCachedGoogleSaAccessToken(env, scope, fetcher);
  };

  // Action A & B (The 28 #7): Dedicated Edge RBAC for Allotment visibility/occasion (Founder/Admin/Product ONLY)
  // and internal staff notes (Sales + Internal Staff ONLY, strictly forbidding ctvVisible/occasionLabel edits)
  if (action === 'update_allotment_visibility' || action === 'update_allotment_notes') {
    const actorRes = await resolveAllotmentWriteActor(request, env, {
      fetcher,
      verifyFn: context.verifyFn,
      loadAdminFn: context.loadAdminFn,
      resolveScopeToken,
      fsBase
    });
    if (!actorRes.ok) {
      const extraHeaders = actorRes.clearCookieHeader
        ? { ...corsHeaders, 'Set-Cookie': actorRes.clearCookieHeader }
        : corsHeaders;
      return jsonResponse(
        { ok: false, error: actorRes.error || 'FORBIDDEN', message: actorRes.message },
        actorRes.status || 403,
        extraHeaders
      );
    }

    const actor = actorRes.actor;
    const actorEmail = String(actor?.email || '').trim().toLowerCase();

    if (action === 'update_allotment_visibility') {
      if (!canActorManageAllotmentVisibility(actor)) {
        return jsonResponse({
          ok: false,
          error: 'ALLOTMENT_VISIBILITY_FORBIDDEN',
          message: 'Chỉ Founder, Quản trị viên hoặc Phòng Sản phẩm mới được bật/tắt Hiển thị CTV và đặt Dịp áp dụng cho Quỹ phòng sẵn.'
        }, 403, corsHeaders);
      }

      const fundId = cleanCellText(body?.fundId || '', 120);
      const hotelId = cleanCellText(body?.hotelId || '', 120);
      if (!fundId) {
        return jsonResponse({ ok: false, error: 'MISSING_FUND_ID', message: 'Thiếu mã quỹ phòng (fundId).' }, 400, corsHeaders);
      }
      const compositeKey = buildAllotmentVisibilityDocId(hotelId, fundId);
      if (!compositeKey) {
        return jsonResponse({ ok: false, error: 'INVALID_FUND_KEY', message: 'Khóa quỹ phòng không hợp lệ.' }, 400, corsHeaders);
      }

      const hasCtvVisible = typeof body?.ctvVisible === 'boolean';
      const hasOccasionLabel = typeof body?.occasionLabel === 'string';
      const hasCtvNote = typeof body?.ctvNote === 'string';
      if (!hasCtvVisible && !hasOccasionLabel && !hasCtvNote) {
        return jsonResponse({ ok: false, error: 'MISSING_ALLOTMENT_PATCH', message: 'Thiếu dữ liệu cập nhật quỹ phòng.' }, 400, corsHeaders);
      }

      let saToken = '';
      try {
        saToken = await resolveScopeToken('https://www.googleapis.com/auth/datastore');
      } catch {
        saToken = '';
      }
      if (!saToken) {
        return jsonResponse({ ok: false, error: 'FIRESTORE_SA_NOT_CONFIGURED' }, 503, corsHeaders);
      }

      const nowIso = new Date().toISOString();
      const hotelName = cleanCellText(body?.hotelName || '', 200);
      const fundName = cleanCellText(body?.fundName || hotelName || fundId, 200);
      const patchObj = {
        compositeKey,
        hotelId,
        fundId,
        ...(hotelName ? { hotelName } : {}),
        ...(fundName ? { fundName } : {}),
        ...(hasCtvVisible ? { ctvVisible: body.ctvVisible } : {}),
        ...(hasOccasionLabel ? { occasionLabel: cleanCellText(body.occasionLabel, 120) } : {}),
        ...(hasCtvNote ? { ctvNote: cleanCellText(body.ctvNote, 500) } : {}),
        updatedBy: actorEmail,
        updatedAt: nowIso
      };

      const writeVis = await patchFirestoreDocFields(
        fsBase,
        `portal_allotment_visibility/${encodeURIComponent(compositeKey)}`,
        patchObj,
        saToken,
        fetcher
      );
      if (!writeVis.ok) {
        return jsonResponse({ ok: false, error: writeVis.error || 'FIRESTORE_WRITE_FAILED' }, 502, corsHeaders);
      }

      // Sync optional CTV safe snapshot without ever deleting/affecting other hotels or funds
      if (hasCtvVisible && body.ctvVisible === true && body?.ctvSafeDoc && typeof body.ctvSafeDoc === 'object') {
        await patchFirestoreDocFields(
          fsBase,
          `portal_allotment_ctv/${encodeURIComponent(compositeKey)}`,
          {
            compositeKey,
            hotelId,
            fundId,
            fundName,
            ctvVisible: true,
            ...(hasOccasionLabel ? { occasionLabel: cleanCellText(body.occasionLabel, 120) } : {}),
            updatedAt: nowIso,
            json: JSON.stringify(body.ctvSafeDoc)
          },
          saToken,
          fetcher
        ).catch(() => {});
      }

      const purged = await purgeAllPublicCaches(context, env, saToken, 'allotment', fetcher);
      return jsonResponse({
        ok: true,
        action,
        docId: compositeKey,
        compositeKey,
        hotelId,
        fundId,
        ...(hasCtvVisible ? { ctvVisible: body.ctvVisible } : {}),
        ...(hasOccasionLabel ? { occasionLabel: cleanCellText(body.occasionLabel, 120) } : {}),
        ...(hasCtvNote ? { ctvNote: cleanCellText(body.ctvNote, 500) } : {}),
        updatedBy: actorEmail,
        updatedAt: nowIso,
        cachePurged: true,
        ...purged
      }, 200, corsHeaders);
    }

    // action === 'update_allotment_notes'
    if (!canActorEditAllotmentNotes(actor)) {
      return jsonResponse({
        ok: false,
        error: 'FORBIDDEN',
        message: 'Chỉ nhân sự nội bộ mới được lưu ghi chú Quỹ phòng sẵn.'
      }, 403, corsHeaders);
    }

    if (
      body?.ctvVisible !== undefined
      || body?.occasionLabel !== undefined
      || body?.occasion !== undefined
      || body?.occasionType !== undefined
    ) {
      return jsonResponse({
        ok: false,
        error: 'ALLOTMENT_VISIBILITY_FORBIDDEN',
        message: 'Không được phép thay đổi Hiển thị CTV hoặc Dịp áp dụng qua thao tác lưu ghi chú.'
      }, 403, corsHeaders);
    }

    const fundId = cleanCellText(body?.fundId || '', 120);
    const hotelId = cleanCellText(body?.hotelId || '', 120);
    if (!fundId) {
      return jsonResponse({ ok: false, error: 'MISSING_FUND_ID', message: 'Thiếu mã quỹ phòng (fundId).' }, 400, corsHeaders);
    }
    const compositeKey = buildAllotmentVisibilityDocId(hotelId, fundId);
    const hasInternalNote = typeof body?.internalNote === 'string';
    const hasCtvNote = typeof body?.ctvNote === 'string';
    if (!hasInternalNote && !hasCtvNote) {
      return jsonResponse({ ok: false, error: 'MISSING_ALLOTMENT_NOTES', message: 'Thiếu nội dung ghi chú cần lưu.' }, 400, corsHeaders);
    }

    let saToken = '';
    try {
      saToken = await resolveScopeToken('https://www.googleapis.com/auth/datastore');
    } catch {
      saToken = '';
    }
    if (!saToken) {
      return jsonResponse({ ok: false, error: 'FIRESTORE_SA_NOT_CONFIGURED' }, 503, corsHeaders);
    }

    const nowIso = new Date().toISOString();
    const cleanCtvNote = hasCtvNote ? cleanCellText(body.ctvNote, 500) : undefined;
    const cleanInternalNote = hasInternalNote ? cleanCellText(body.internalNote, 1000) : undefined;

    // Strictly separate ctvNote (visibility doc, NEVER touches ctvVisible/occasionLabel) vs internalNote (staff-only doc)
    if (cleanCtvNote !== undefined) {
      const writeCtvNote = await patchFirestoreDocFields(
        fsBase,
        `portal_allotment_visibility/${encodeURIComponent(compositeKey)}`,
        {
          compositeKey,
          hotelId,
          fundId,
          ctvNote: cleanCtvNote,
          notesUpdatedBy: actorEmail,
          notesUpdatedAt: nowIso
        },
        saToken,
        fetcher
      );
      if (!writeCtvNote.ok) {
        return jsonResponse({ ok: false, error: writeCtvNote.error || 'FIRESTORE_WRITE_FAILED' }, 502, corsHeaders);
      }
    }

    if (cleanInternalNote !== undefined) {
      const writeIntNote = await patchFirestoreDocFields(
        fsBase,
        `portal_allotment_staff/${encodeURIComponent(compositeKey)}`,
        {
          compositeKey,
          hotelId,
          fundId,
          internalNote: cleanInternalNote,
          notesUpdatedBy: actorEmail,
          notesUpdatedAt: nowIso
        },
        saToken,
        fetcher
      );
      if (!writeIntNote.ok) {
        return jsonResponse({ ok: false, error: writeIntNote.error || 'FIRESTORE_WRITE_FAILED' }, 502, corsHeaders);
      }
    }

    const purged = await purgeAllPublicCaches(context, env, saToken, 'allotment', fetcher);
    return jsonResponse({
      ok: true,
      action,
      docId: compositeKey,
      compositeKey,
      hotelId,
      fundId,
      ...(cleanCtvNote !== undefined ? { ctvNote: cleanCtvNote } : {}),
      ...(cleanInternalNote !== undefined ? { internalNote: cleanInternalNote } : {}),
      updatedBy: actorEmail,
      updatedAt: nowIso,
      cachePurged: true,
      ...purged
    }, 200, corsHeaders);
  }

  const authz = await assertMediaWriteAuthorized(request, env, {
    fetcher,
    verifyFn: context.verifyFn,
    loadAdminFn: context.loadAdminFn,
    requiredPermissions: ['design_media', 'edit_hotel_sync', 'write_content', 'inventory_flights']
  });
  if (!authz.ok) {
    const extraHeaders = authz.clearCookieHeader
      ? { ...corsHeaders, 'Set-Cookie': authz.clearCookieHeader }
      : corsHeaders;
    return jsonResponse(
      { ok: false, error: authz.error || 'FORBIDDEN', message: authz.message },
      authz.status || 403,
      extraHeaders
    );
  }

  const actorEmail = String(authz.actor?.email || '').trim().toLowerCase();

  let saToken = '';
  try {
    saToken = await resolveScopeToken('https://www.googleapis.com/auth/datastore');
  } catch {
    saToken = '';
  }

  // Action 0A (T23-M12 + [12.1]): Update Landtour validPeriod + 2-way writeback to _WEB_LANDTOUR_SYNC with pending_retry guard
  if (action === 'update_landtour_valid_period') {
    if (!canActorEditLandtourValidPeriod(authz.actor)) {
      return jsonResponse({
        ok: false,
        error: 'FORBIDDEN',
        message: 'Chỉ Founder hoặc Phòng Sản phẩm / Quản trị có quyền write_content hoặc inventory_flights mới được sửa Hiệu lực áp dụng.'
      }, 403, corsHeaders);
    }

    const tourId = cleanCellText(body?.tourId || body?.id || '', 120);
    if (!tourId) {
      return jsonResponse({ ok: false, error: 'MISSING_TOUR_ID', message: 'Thiếu mã tour Landtour.' }, 400, corsHeaders);
    }

    const rawFrom = String(body?.validFrom || '').trim().slice(0, 10);
    const rawTo = String(body?.validTo || '').trim().slice(0, 10);
    const rawPeriod = cleanCellText(body?.validPeriod || '', 120);

    if (rawFrom && !isValidIsoCalendarDate(rawFrom)) {
      return jsonResponse({ ok: false, error: 'INVALID_VALID_FROM', message: 'Ngày bắt đầu không hợp lệ.' }, 400, corsHeaders);
    }
    if (rawTo && !isValidIsoCalendarDate(rawTo)) {
      return jsonResponse({ ok: false, error: 'INVALID_VALID_TO', message: 'Ngày kết thúc không hợp lệ.' }, 400, corsHeaders);
    }
    if (rawFrom && rawTo && rawFrom > rawTo) {
      return jsonResponse({ ok: false, error: 'INVALID_VALID_PERIOD_RANGE', message: 'Ngày bắt đầu không được lớn hơn ngày kết thúc.' }, 400, corsHeaders);
    }

    let validPeriod = rawPeriod && !PLACEHOLDER_PERIOD_RE.test(rawPeriod) ? rawPeriod : '';
    if (!validPeriod && rawFrom && rawTo) {
      validPeriod = `${formatIsoToViDate(rawFrom)} – ${formatIsoToViDate(rawTo)}`;
    } else if (!validPeriod && rawTo) {
      validPeriod = `Đến ${formatIsoToViDate(rawTo)}`;
    } else if (!validPeriod && rawFrom) {
      validPeriod = `Từ ${formatIsoToViDate(rawFrom)}`;
    }
    if (!validPeriod) {
      return jsonResponse({ ok: false, error: 'MISSING_VALID_PERIOD', message: 'Vui lòng nhập khoảng ngày hiệu lực áp dụng.' }, 400, corsHeaders);
    }
    if (!saToken) {
      return jsonResponse({ ok: false, error: 'FIRESTORE_SA_NOT_CONFIGURED' }, 503, corsHeaders);
    }

    const readRes = await readFirestoreDocRaw(fsBase, 'portal_public/landtours_index', saToken, fetcher);
    if (!readRes.ok) {
      return jsonResponse({ ok: false, error: readRes.error || 'FIRESTORE_READ_FAILED' }, 502, corsHeaders);
    }
    if (!readRes.found || typeof readRes.doc?.json !== 'string') {
      return jsonResponse({ ok: false, error: 'LANDTOURS_INDEX_NOT_FOUND' }, 404, corsHeaders);
    }

    let rawList;
    try {
      rawList = JSON.parse(readRes.doc.json);
    } catch {
      return jsonResponse({ ok: false, error: 'LANDTOURS_INDEX_CORRUPT' }, 500, corsHeaders);
    }
    if (!Array.isArray(rawList)) {
      return jsonResponse({ ok: false, error: 'LANDTOURS_INDEX_CORRUPT' }, 500, corsHeaders);
    }

    const dedupedList = dedupeLandtoursById(rawList);
    const targetIdx = dedupedList.findIndex((t) => String(t?.id || t?.tourId || '').trim().toLowerCase() === tourId.toLowerCase());
    if (targetIdx < 0) {
      return jsonResponse({ ok: false, error: 'LANDTOUR_NOT_FOUND', tourId }, 404, corsHeaders);
    }

    const nowIso = new Date().toISOString();
    const targetTour = dedupedList[targetIdx];
    const sheetId = String(env?.PRICE_MASTER_SHEET_ID || PRICE_MASTER_SHEET_ID).trim();

    let sheetWriteback;
    try {
      const sheetsToken = await resolveScopeToken('https://www.googleapis.com/auth/spreadsheets');
      if (!sheetsToken) {
        sheetWriteback = { ok: false, error: 'SHEETS_SA_NOT_CONFIGURED' };
      } else {
        sheetWriteback = await updateLandtourValidPeriodInSheet({
          sheetId,
          rowId: String(targetTour.id || tourId),
          tour: targetTour,
          validPeriod,
          nowIso,
          actorEmail,
          sheetsToken,
          fetcher
        });
      }
    } catch (err) {
      sheetWriteback = { ok: false, error: err?.message || 'SHEETS_WRITE_ERROR' };
    }

    const sheetSyncStatus = sheetWriteback?.ok === true ? 'synced' : 'pending_retry';
    const extractedDates = [...String(validPeriod || '').matchAll(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/g)]
      .map((m) => `${m[3]}-${String(m[2]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`)
      .filter((iso) => isValidIsoCalendarDate(iso));
    const derivedFrom = rawFrom || (extractedDates.length >= 2 ? extractedDates[0] : '');
    const derivedTo = rawTo || (extractedDates.length >= 1 ? extractedDates[extractedDates.length - 1] : '');

    const updatedTour = {
      ...targetTour,
      validPeriod,
      validFrom: derivedFrom || (rawPeriod ? '' : (targetTour.validFrom || '')),
      validTo: derivedTo || (rawPeriod ? '' : (targetTour.validTo || '')),
      validPeriodUpdatedBy: actorEmail,
      validPeriodUpdatedAt: nowIso,
      sheetSyncStatus,
      updatedAt: nowIso
    };
    const nextList = dedupedList.map((item, idx) => (idx === targetIdx ? updatedTour : item));

    const writeRes = await patchFirestoreDocFields(
      fsBase,
      'portal_public/landtours_index',
      { updatedAt: nowIso, json: JSON.stringify(nextList) },
      saToken,
      fetcher
    );
    if (!writeRes.ok) {
      return jsonResponse({ ok: false, error: writeRes.error || 'FIRESTORE_WRITE_FAILED' }, 502, corsHeaders);
    }

    const purged = await purgeAllPublicCaches(context, env, saToken, 'landtours', fetcher);
    return jsonResponse({
      ok: true,
      action,
      tourId: String(updatedTour.id || tourId),
      validPeriod: updatedTour.validPeriod,
      validFrom: updatedTour.validFrom,
      validTo: updatedTour.validTo,
      validPeriodUpdatedBy: updatedTour.validPeriodUpdatedBy,
      validPeriodUpdatedAt: updatedTour.validPeriodUpdatedAt,
      sheetSyncStatus,
      cachePurged: true,
      ...purged,
      sheetWriteback
    }, 200, corsHeaders);
  }

  // Action 0B (T23-M18 + [18.1]): Founder-only safe Landtour deduplication with mandatory pre-write backup in ops_test_cleanup_backups
  if (action === 'dedupe_landtours_safe') {
    if (!isStrictFounderActor(authz.actor)) {
      return jsonResponse({
        ok: false,
        error: 'SUPER_ADMIN_REQUIRED',
        message: 'Chỉ Founder / SuperAdmin mới có quyền khử trùng dữ liệu Landtour an toàn.'
      }, 403, corsHeaders);
    }
    if (!saToken) {
      return jsonResponse({ ok: false, error: 'FIRESTORE_SA_NOT_CONFIGURED' }, 503, corsHeaders);
    }

    const readRes = await readFirestoreDocRaw(fsBase, 'portal_public/landtours_index', saToken, fetcher);
    if (!readRes.ok) {
      return jsonResponse({ ok: false, error: readRes.error || 'FIRESTORE_READ_FAILED' }, 502, corsHeaders);
    }
    if (!readRes.found || typeof readRes.doc?.json !== 'string') {
      return jsonResponse({ ok: false, error: 'LANDTOURS_INDEX_NOT_FOUND' }, 404, corsHeaders);
    }

    let rawList;
    try {
      rawList = JSON.parse(readRes.doc.json);
    } catch {
      return jsonResponse({ ok: false, error: 'LANDTOURS_INDEX_CORRUPT' }, 500, corsHeaders);
    }
    if (!Array.isArray(rawList) || !rawList.length) {
      return jsonResponse({ ok: false, error: 'LANDTOURS_INDEX_EMPTY' }, 409, corsHeaders);
    }

    const idCounts = new Map();
    for (const item of rawList) {
      const idKey = String(item?.id || item?.tourId || '').trim().toLowerCase();
      if (idKey) idCounts.set(idKey, (idCounts.get(idKey) || 0) + 1);
    }
    const duplicateIds = Array.from(idCounts.entries())
      .filter(([, cnt]) => cnt > 1)
      .map(([idKey]) => idKey);

    const dedupedList = dedupeLandtoursById(rawList);
    const dedupedIds = new Set(dedupedList.map((x) => String(x?.id || x?.tourId || '').trim().toLowerCase()).filter(Boolean));
    for (const idKey of idCounts.keys()) {
      if (!dedupedIds.has(idKey)) {
        return jsonResponse({
          ok: false,
          error: 'DEDUPE_SAFETY_INVARIANT_FAILED',
          missingId: idKey
        }, 500, corsHeaders);
      }
    }

    const beforeCount = rawList.length;
    const afterCount = dedupedList.length;
    const removedCount = beforeCount - afterCount;

    if (body?.dryRun === true) {
      return jsonResponse({
        ok: true,
        action,
        dryRun: true,
        beforeCount,
        afterCount,
        removedCount,
        duplicateIds,
        keptItems: dedupedList.map((x) => ({ id: String(x?.id || ''), title: String(x?.title || '') }))
      }, 200, corsHeaders);
    }

    const nowIso = new Date().toISOString();
    const snapshotJson = JSON.stringify(rawList);
    const backupSha256 = await sha256HexEdge(snapshotJson);
    const backupId = `landtour_dedupe_${Date.now()}_${backupSha256.slice(0, 8)}`;

    // Mandatory Step 1: Persist full pre-dedupe snapshot to ops_test_cleanup_backups (fail-closed)
    const backupRes = await patchFirestoreDocFields(
      fsBase,
      `ops_test_cleanup_backups/${encodeURIComponent(backupId)}`,
      {
        backupId,
        kind: 'landtours_dedupe_backup',
        sourceDoc: 'portal_public/landtours_index',
        backupSha256,
        beforeCount,
        afterCount,
        removedCount,
        duplicateIds,
        createdAt: nowIso,
        actorEmail,
        snapshotJson
      },
      saToken,
      fetcher
    );
    if (!backupRes.ok) {
      return jsonResponse({
        ok: false,
        error: 'BACKUP_SNAPSHOT_FAILED',
        status: backupRes.status,
        message: 'Không thể lưu snapshot backup vào ops_test_cleanup_backups — đã dừng ghi đè để bảo vệ dữ liệu.'
      }, 502, corsHeaders);
    }

    // Step 2: Save deduplicated clean list back to portal_public/landtours_index
    const writeRes = await patchFirestoreDocFields(
      fsBase,
      'portal_public/landtours_index',
      { updatedAt: nowIso, json: JSON.stringify(dedupedList) },
      saToken,
      fetcher
    );
    if (!writeRes.ok) {
      return jsonResponse({
        ok: false,
        error: writeRes.error || 'FIRESTORE_WRITE_FAILED',
        backupId,
        backupSha256
      }, 502, corsHeaders);
    }

    const purged = await purgeAllPublicCaches(context, env, saToken, 'landtours', fetcher);
    return jsonResponse({
      ok: true,
      action,
      backupCollection: 'ops_test_cleanup_backups',
      backupId,
      backupSha256,
      beforeCount,
      afterCount,
      removedCount,
      duplicateIds,
      keptItems: dedupedList.map((x) => ({ id: String(x?.id || ''), title: String(x?.title || '') })),
      cachePurged: true,
      ...purged
    }, 200, corsHeaders);
  }

  // Action 0C (M35.04 — Edge-First Canonical 2027 Da Nang Landtour Sync):
  // Reads directly from tab 'LAND TOUR ĐÀ NẴNG' (gid=878309545, A1:D150) via Service Account,
  // preserves 7/7 canonical records (marking Rừng Dừa lt-59259559f13a INACTIVE/discontinued without losing ID/history),
  // preserves 100% existing Col G/H image URLs from _WEB_LANDTOUR_SYNC (NEVER reads prices from _LANDTOUR_TOUR_DB),
  // and atomically updates BOTH Firestore portal_public/landtours_index AND _WEB_LANDTOUR_SYNC (gid=1927516478).
  if (action === 'sync_landtour_dn_canonical_2027' || action === 'sync_landtour_from_sheet_2027') {
    if (!canActorEditLandtourValidPeriod(authz.actor)) {
      return jsonResponse({
        ok: false,
        error: 'FORBIDDEN',
        message: 'Chỉ Founder hoặc Phòng Sản phẩm / Quản trị có quyền đồng bộ Landtour từ Sheet.'
      }, 403, corsHeaders);
    }

    const dryRun = body?.dryRun === true;
    if (!dryRun && !saToken) {
      return jsonResponse({ ok: false, error: 'FIRESTORE_SA_NOT_CONFIGURED' }, 503, corsHeaders);
    }

    let sheetsToken = '';
    try {
      sheetsToken = await resolveScopeToken('https://www.googleapis.com/auth/spreadsheets');
    } catch {
      sheetsToken = '';
    }
    if (!sheetsToken) {
      return jsonResponse({
        ok: false,
        error: 'SHEETS_SA_NOT_CONFIGURED',
        serviceAccountEmail: saEmailHint
      }, 503, corsHeaders);
    }

    const sheetId = String(env?.PRICE_MASTER_SHEET_ID || PRICE_MASTER_SHEET_ID).trim();
    const targetGid = String(body?.sourceGid || CANONICAL_LANDTOUR_DN_TAB_GID).trim();

    // 1. Discover exact tab title for gid=878309545 (handles both 'LAND TOUR ĐÀ NẴNG' & 'LANDTOUR ĐÀ NẴNG – CHUẨN MỚI')
    const metaRes = await fetcher(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}?fields=sheets.properties(sheetId,title,hidden)`,
      { method: 'GET', headers: { Authorization: `Bearer ${sheetsToken}` } }
    );
    if (!metaRes.ok) {
      return jsonResponse({
        ok: false,
        error: metaRes.status === 403 ? 'SHEET_PERMISSION_403' : `SHEETS_META_${metaRes.status}`,
        status: metaRes.status
      }, metaRes.status === 403 ? 502 : 502, corsHeaders);
    }
    const metaJson = await metaRes.json().catch(() => ({}));
    const sheetEntries = Array.isArray(metaJson?.sheets) ? metaJson.sheets : [];
    const canonicalTabEntry = sheetEntries.find((s) => String(s?.properties?.sheetId ?? '') === targetGid)
      || sheetEntries.find((s) => !s?.properties?.hidden && /^LAND\s*TOUR\s+ĐÀ\s+NẴNG/i.test(String(s?.properties?.title || '').trim()));
    if (!canonicalTabEntry?.properties?.title) {
      return jsonResponse({
        ok: false,
        error: 'CANONICAL_LANDTOUR_TAB_NOT_FOUND',
        targetGid
      }, 404, corsHeaders);
    }
    const sourceTabTitle = String(canonicalTabEntry.properties.title);
    const escSourceTab = sourceTabTitle.replace(/'/g, "''");
    const escSyncTab = LANDTOUR_SYNC_TAB.replace(/'/g, "''");
    const hasSyncTab = sheetEntries.some((s) => String(s?.properties?.title || '') === LANDTOUR_SYNC_TAB);

    // 2. Read canonical source tab A1:D150, existing _WEB_LANDTOUR_SYNC A1:Q200 (for G/H image preservation), and Firestore index
    const [srcValRes, syncValRes, fsIndexRes] = await Promise.all([
      fetcher(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(`'${escSourceTab}'!A1:D150`)}`,
        { method: 'GET', headers: { Authorization: `Bearer ${sheetsToken}` } }
      ),
      hasSyncTab
        ? fetcher(
            `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(`'${escSyncTab}'!A1:Q200`)}`,
            { method: 'GET', headers: { Authorization: `Bearer ${sheetsToken}` } }
          ).catch(() => null)
        : Promise.resolve(null),
      saToken
        ? readFirestoreDocRaw(fsBase, 'portal_public/landtours_index', saToken, fetcher).catch(() => ({ ok: false, found: false, doc: null }))
        : Promise.resolve({ ok: false, found: false, doc: null })
    ]);

    if (!srcValRes.ok) {
      return jsonResponse({
        ok: false,
        error: srcValRes.status === 403 ? 'SHEET_PERMISSION_403' : `SHEETS_READ_${srcValRes.status}`
      }, 502, corsHeaders);
    }
    const srcJson = await srcValRes.json().catch(() => ({}));
    const sourceValues = Array.isArray(srcJson?.values) ? srcJson.values : [];

    const syncRowsRaw = (syncValRes && syncValRes.ok)
      ? ((await syncValRes.json().catch(() => ({})))?.values || [])
      : [];
    const syncRowById = new Map();
    const syncTabById = new Map();
    for (let i = 1; i < syncRowsRaw.length; i++) {
      const r = Array.isArray(syncRowsRaw[i]) ? syncRowsRaw[i] : [];
      const rid = String(r[0] || '').trim().toLowerCase();
      if (!rid) continue;
      syncRowById.set(rid, r);
      syncTabById.set(rid, {
        coverUrl: String(r[6] || '').trim(),
        scheduleImageUrl: String(r[7] || '').trim(),
        shortDesc: String(r[9] || '').trim()
      });
    }

    let prevFsList = [];
    if (fsIndexRes?.found && typeof fsIndexRes.doc?.json === 'string') {
      try {
        const parsed = JSON.parse(fsIndexRes.doc.json);
        if (Array.isArray(parsed)) prevFsList = dedupeLandtoursById(parsed);
      } catch {
        prevFsList = [];
      }
    }
    const existingById = new Map();
    for (const p of prevFsList) {
      if (!p || typeof p !== 'object') continue;
      const pid = String(p.id || p.tourId || '').trim().toLowerCase();
      if (pid) existingById.set(pid, p);
    }

    const nowIso = new Date().toISOString();
    const parsedCanonical = parseCanonicalLandtourDnValues(sourceValues, {
      sourceTab: sourceTabTitle,
      sourceGid: String(canonicalTabEntry.properties.sheetId ?? targetGid),
      existingById,
      syncTabById,
      nowIso
    });

    // 3. Zero-Wipe Canonical 7-Tour Guard (ZERO_WIPE_LANDTOURS_CANONICAL_LT_7)
    const expectedIds = CANONICAL_LANDTOUR_DN_7_TOURS.map((t) => t.id);
    const parsedById = new Map(parsedCanonical.map((t) => [String(t.id || '').toLowerCase(), t]));
    const guardErrors = [];
    if (parsedCanonical.length < 7) guardErrors.push(`ZERO_WIPE_LANDTOURS_CANONICAL_LT_7:${parsedCanonical.length}`);
    const missingIds = expectedIds.filter((id) => !parsedById.has(id));
    if (missingIds.length) guardErrors.push(`MISSING_CANONICAL_IDS:${missingIds.join(',')}`);
    for (const id of expectedIds) {
      const it = parsedById.get(id);
      if (!it) continue;
      if (!String(it.includes || '').trim()) guardErrors.push(`EMPTY_INCLUDES:${id}`);
      if (!Array.isArray(it.prices) || it.prices.length === 0) guardErrors.push(`EMPTY_PRICES:${id}`);
      const img = String(it.scheduleImageUrl || '').trim();
      const allowedPendingNhs = id === 'lt-edd626bd7a73' && it.itineraryImageStatus === 'PENDING_UPDATE' && !img;
      if (!allowedPendingNhs && !isValidLandtourItineraryImageUrl(img)) {
        guardErrors.push(`MISSING_OR_INVALID_IMAGE:${id}`);
      }
    }
    if (guardErrors.length) {
      return jsonResponse({
        ok: false,
        error: 'ZERO_WIPE_LANDTOURS_CANONICAL_LT_7',
        guardErrors,
        parsedCount: parsedCanonical.length
      }, 422, corsHeaders);
    }

    // Preserve any non-DN Landtour records already in Firestore index
    const canonicalIdSet = new Set(expectedIds);
    const nonDnPrev = prevFsList.filter((p) => {
      const pid = String(p?.id || '').trim().toLowerCase();
      if (!pid || canonicalIdSet.has(pid)) return false;
      if (pid === 'lt-52edc5d47395') return false;
      return true;
    });
    const finalList = dedupeLandtoursById([...parsedCanonical, ...nonDnPrev]);

    const syncTableRows = finalList.map((tour) => {
      const tid = String(tour?.id || '').trim().toLowerCase();
      return buildWebLandtourSyncRow(tour, {
        existingSyncRow: syncRowById.get(tid) || null,
        nowIso,
        actorEmail: actorEmail || 'edge-sync@timestravel.vn'
      });
    });

    const activeCount = parsedCanonical.filter((t) => !isLandtourDiscontinued(t)).length;
    const discontinuedIds = parsedCanonical.filter((t) => isLandtourDiscontinued(t)).map((t) => t.id);

    if (dryRun) {
      return jsonResponse({
        ok: true,
        action,
        dryRun: true,
        sourceTab: sourceTabTitle,
        sourceGid: String(canonicalTabEntry.properties.sheetId ?? targetGid),
        totalTours: finalList.length,
        canonicalCount: parsedCanonical.length,
        activeCount,
        inactiveCount: discontinuedIds.length,
        discontinuedIds,
        syncTableRowCount: syncTableRows.length,
        tours: parsedCanonical,
        syncTableRows
      }, 200, corsHeaders);
    }

    // 4. Write Firestore portal_public/landtours_index
    const fsWrite = await patchFirestoreDocFields(
      fsBase,
      'portal_public/landtours_index',
      { updatedAt: nowIso, json: JSON.stringify(finalList) },
      saToken,
      fetcher
    );
    if (!fsWrite.ok) {
      return jsonResponse({ ok: false, error: fsWrite.error || 'FIRESTORE_WRITE_FAILED' }, 502, corsHeaders);
    }

    // 5. Write _WEB_LANDTOUR_SYNC (gid=1927516478) preserving G/H images
    const sheetWriteback = await replaceSheetTableRows({
      sheetId,
      tabName: LANDTOUR_SYNC_TAB,
      headers: LANDTOUR_SYNC_HEADERS,
      rows: syncTableRows,
      sheetsToken,
      fetcher
    });

    // 6. Purge Edge caches
    const purged = await purgeAllPublicCaches(context, env, saToken, 'landtours', fetcher);
    return jsonResponse({
      ok: true,
      action,
      sourceTab: sourceTabTitle,
      sourceGid: String(canonicalTabEntry.properties.sheetId ?? targetGid),
      totalTours: finalList.length,
      canonicalCount: parsedCanonical.length,
      activeCount,
      inactiveCount: discontinuedIds.length,
      discontinuedIds,
      syncRowsWritten: sheetWriteback.ok ? syncTableRows.length : 0,
      sheetWriteback,
      cachePurged: true,
      ...purged
    }, 200, corsHeaders);
  }

  // Enforce legacy writeback permission check on all other actions (prevent broadening via inventory_flights)
  const actorRole = String(authz.actor?.staffRole || authz.actor?.role || '').trim().toLowerCase();
  if (!isStrictFounderActor(authz.actor) && actorRole !== 'admin' && !hasAnyActorPerm(authz.actor, ['design_media', 'edit_hotel_sync', 'write_content'])) {
    return jsonResponse({
      ok: false,
      error: 'FORBIDDEN',
      message: 'Tài khoản không có quyền thực hiện thao tác đồng bộ danh mục này.'
    }, 403, corsHeaders);
  }

  // Action 1: Instant Public Cache Purge (Firestore stamp + Cloudflare Edge Cache + KV epoch)
  if (action === 'purge_public_cache') {
    const scope = String(body?.scope || 'catalog').trim();
    const purged = await purgeAllPublicCaches(context, env, saToken, scope, fetcher);
    return jsonResponse({ ok: true, action, ...purged }, 200, corsHeaders);
  }

  // Action 2: 2-Way Landtour & R2 WebP Photo Writeback -> Google Sheets REST API v4
  if (action === 'sync_landtour_to_sheet') {
    const tour = body?.tour && typeof body.tour === 'object' ? body.tour : null;
    const operation = String(body?.operation || 'upsert').trim().toLowerCase();
    const rowId = cleanCellText(tour?.id || tour?.tourKey || '', 120);
    if (!rowId) {
      return jsonResponse({ ok: false, error: 'MISSING_TOUR_ID' }, 400, corsHeaders);
    }

    const purged = await purgeAllPublicCaches(context, env, saToken, 'landtours', fetcher);
    const sheetId = String(env?.PRICE_MASTER_SHEET_ID || PRICE_MASTER_SHEET_ID).trim();

    let sheetsToken = '';
    try {
      sheetsToken = await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/spreadsheets', fetcher);
    } catch {
      return jsonResponse({
        ok: true,
        action,
        cachePurged: true,
        ...purged,
        sheetWriteback: {
          ok: false,
          error: 'SHEETS_SA_NOT_CONFIGURED',
          serviceAccountEmail: saEmailHint
        }
      }, 200, corsHeaders);
    }

    const nowIso = new Date().toISOString();
    const rowValues = [
      rowId,
      cleanCellText(tour.kind === 'package' ? 'Tour trọn gói' : 'Landtour', 40),
      cleanCellText(tour.title || tour.name || '', 250),
      cleanCellText(tour.destination || '', 120),
      cleanCellText(tour.departure || '', 200),
      cleanCellText(tour.validPeriod || '', 120),
      cleanCellText(tour.coverUrl || tour.thumbnail || '', 500),
      cleanCellText(tour.scheduleImageUrl || '', 500),
      formatPricesSummary(tour.prices),
      cleanCellText(tour.shortDesc || '', 600),
      cleanCellText(tour.includes || '', 1200),
      cleanCellText(tour.childPolicy || '', 1000),
      cleanCellText(tour.surcharges || '', 1000),
      cleanCellText(tour.notes || '', 1000),
      operation === 'delete' ? 'DELETED_ON_WEB' : (tour.active === false ? 'INACTIVE' : 'ACTIVE'),
      nowIso,
      actorEmail
    ];

    const wb = await upsertRowByFirstColumnId({
      sheetId,
      tabName: LANDTOUR_SYNC_TAB,
      headers: LANDTOUR_SYNC_HEADERS,
      rowId,
      rowValues,
      sheetsToken,
      fetcher
    });

    return jsonResponse({
      ok: true,
      action,
      cachePurged: true,
      ...purged,
      sheetWriteback: wb.ok
        ? wb
        : {
            ...wb,
            serviceAccountEmail: saEmailHint,
            hint: wb.error === 'SHEET_PERMISSION_403' && saEmailHint
              ? `Đã lưu vĩnh viễn trên Web/Firebase & xóa cache Edge. Để ghi ngược về Sheet Bảng giá, hãy chia sẻ quyền Người chỉnh sửa cho ${saEmailHint}.`
              : 'Đã lưu vĩnh viễn trên Web/Firebase & xóa cache Edge; ghi ngược Sheet tạm gián đoạn.'
          }
    }, 200, corsHeaders);
  }

  // Action 3: 2-Way Tickets Catalog Writeback -> _WEB_TICKETS_SYNC
  if (action === 'sync_tickets_to_sheet') {
    const ticket = body?.ticket && typeof body.ticket === 'object' ? body.ticket : null;
    const rowId = cleanCellText(ticket?.id || ticket?.code || '', 120);
    const purged = await purgeAllPublicCaches(context, env, saToken, 'tickets', fetcher);
    if (!rowId) {
      return jsonResponse({ ok: true, action, cachePurged: true, ...purged }, 200, corsHeaders);
    }
    let sheetsToken = '';
    try {
      sheetsToken = await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/spreadsheets', fetcher);
    } catch {
      return jsonResponse({ ok: true, action, cachePurged: true, ...purged, sheetWriteback: { ok: false, error: 'SHEETS_SA_NOT_CONFIGURED' } }, 200, corsHeaders);
    }
    const sheetId = String(env?.PRICE_MASTER_SHEET_ID || PRICE_MASTER_SHEET_ID).trim();
    const wb = await upsertRowByFirstColumnId({
      sheetId,
      tabName: TICKETS_SYNC_TAB,
      headers: ['ID', 'Tên dịch vụ vé', 'Khu vực', 'Ảnh bìa (R2/WebP)', 'Giá công bố', 'Giá đại lý', 'Trạng thái', 'Cập nhật lúc', 'Người sửa'],
      rowId,
      rowValues: [
        rowId,
        cleanCellText(ticket.title || ticket.name || '', 250),
        cleanCellText(ticket.destination || ticket.area || '', 120),
        cleanCellText(ticket.coverUrl || ticket.thumbnail || '', 500),
        String(Number(ticket.retailPrice || 0)),
        String(Number(ticket.agencyPrice || 0)),
        ticket.active === false ? 'INACTIVE' : 'ACTIVE',
        new Date().toISOString(),
        actorEmail
      ],
      sheetsToken,
      fetcher
    });
    return jsonResponse({ ok: true, action, cachePurged: true, ...purged, sheetWriteback: wb }, 200, corsHeaders);
  }

  // Action 3b: Batch Landtours Writeback (DesignStudio bulk save) -> _WEB_LANDTOUR_SYNC
  if (action === 'sync_landtours_batch_to_sheet') {
    const list = dedupeLandtoursById(Array.isArray(body?.landtours) ? body.landtours.slice(0, 500) : []);
    const purged = await purgeAllPublicCaches(context, env, saToken, 'landtours', fetcher);
    let sheetsToken = '';
    try {
      sheetsToken = await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/spreadsheets', fetcher);
    } catch {
      return jsonResponse({ ok: true, action, cachePurged: true, ...purged, sheetWriteback: { ok: false, error: 'SHEETS_SA_NOT_CONFIGURED' } }, 200, corsHeaders);
    }
    const nowIso = new Date().toISOString();
    const rows = list.map((tour) => [
      cleanCellText(tour?.id || tour?.tourKey || '', 120),
      cleanCellText(tour?.kind === 'package' ? 'Tour trọn gói' : 'Landtour', 40),
      cleanCellText(tour?.title || tour?.name || '', 250),
      cleanCellText(tour?.destination || '', 120),
      cleanCellText(tour?.departure || '', 200),
      cleanCellText(tour?.validPeriod || '', 120),
      cleanCellText(tour?.coverUrl || tour?.thumbnail || '', 500),
      cleanCellText(tour?.scheduleImageUrl || '', 500),
      formatPricesSummary(tour?.prices),
      cleanCellText(tour?.shortDesc || '', 600),
      cleanCellText(tour?.includes || '', 1200),
      cleanCellText(tour?.childPolicy || '', 1000),
      cleanCellText(tour?.surcharges || '', 1000),
      cleanCellText(tour?.notes || '', 1000),
      tour?.active === false ? 'INACTIVE' : 'ACTIVE',
      cleanCellText(tour?.updatedAt || nowIso, 40),
      actorEmail
    ]);
    const sheetId = String(env?.PRICE_MASTER_SHEET_ID || PRICE_MASTER_SHEET_ID).trim();
    const wb = await replaceSheetTableRows({ sheetId, tabName: LANDTOUR_SYNC_TAB, headers: LANDTOUR_SYNC_HEADERS, rows, sheetsToken, fetcher });
    return jsonResponse({ ok: true, action, cachePurged: true, ...purged, sheetWriteback: wb }, 200, corsHeaders);
  }

  // Action 3c: Batch Tickets Writeback (DesignStudio saveTickets) -> _WEB_TICKETS_SYNC
  if (action === 'sync_tickets_batch_to_sheet') {
    const list = Array.isArray(body?.tickets) ? body.tickets.slice(0, 1000) : [];
    const purged = await purgeAllPublicCaches(context, env, saToken, 'tickets', fetcher);
    let sheetsToken = '';
    try {
      sheetsToken = await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/spreadsheets', fetcher);
    } catch {
      return jsonResponse({ ok: true, action, cachePurged: true, ...purged, sheetWriteback: { ok: false, error: 'SHEETS_SA_NOT_CONFIGURED' } }, 200, corsHeaders);
    }
    const nowIso = new Date().toISOString();
    const rows = list.map((t, i) => [
      cleanCellText(t?.id || t?.code || `tk_${i + 1}`, 120),
      cleanCellText(t?.title || t?.name || '', 250),
      cleanCellText(t?.destination || t?.area || t?.region || '', 120),
      cleanCellText(t?.coverUrl || t?.thumbnail || t?.image || '', 500),
      String(Number(t?.retailPrice || t?.publicPrice || 0)),
      String(Number(t?.agencyPrice || t?.ctvPrice || 0)),
      t?.active === false ? 'INACTIVE' : 'ACTIVE',
      cleanCellText(t?.updatedAt || nowIso, 40),
      actorEmail
    ]);
    const sheetId = String(env?.PRICE_MASTER_SHEET_ID || PRICE_MASTER_SHEET_ID).trim();
    const wb = await replaceSheetTableRows({
      sheetId,
      tabName: TICKETS_SYNC_TAB,
      headers: ['ID', 'Tên dịch vụ vé', 'Khu vực', 'Ảnh bìa (R2/WebP)', 'Giá công bố', 'Giá đại lý', 'Trạng thái', 'Cập nhật lúc', 'Người sửa'],
      rows,
      sheetsToken,
      fetcher
    });
    return jsonResponse({ ok: true, action, cachePurged: true, ...purged, sheetWriteback: wb }, 200, corsHeaders);
  }

  // Action 3d: Batch Deals / StopSales Writeback -> _WEB_DEALS_SYNC
  if (action === 'sync_deals_to_sheet') {
    const list = Array.isArray(body?.deals) ? body.deals.slice(0, 1000) : [];
    const purged = await purgeAllPublicCaches(context, env, saToken, 'deals', fetcher);
    let sheetsToken = '';
    try {
      sheetsToken = await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/spreadsheets', fetcher);
    } catch {
      return jsonResponse({ ok: true, action, cachePurged: true, ...purged, sheetWriteback: { ok: false, error: 'SHEETS_SA_NOT_CONFIGURED' } }, 200, corsHeaders);
    }
    const nowIso = new Date().toISOString();
    const rows = list.map((d, i) => [
      cleanCellText(d?.id || `deal_${i + 1}`, 120),
      cleanCellText(d?.type || d?.kind || 'deal', 40),
      cleanCellText(d?.hotelName || d?.title || '', 250),
      cleanCellText(d?.area || d?.destination || '', 120),
      cleanCellText(d?.validFrom || d?.fromDate || '', 40),
      cleanCellText(d?.validTo || d?.toDate || '', 40),
      cleanCellText(d?.summary || d?.note || d?.description || '', 800),
      cleanCellText(d?.imageUrl || d?.coverUrl || '', 500),
      d?.active === false ? 'INACTIVE' : 'ACTIVE',
      cleanCellText(d?.updatedAt || nowIso, 40),
      actorEmail
    ]);
    const sheetId = String(env?.PRICE_MASTER_SHEET_ID || PRICE_MASTER_SHEET_ID).trim();
    const wb = await replaceSheetTableRows({
      sheetId,
      tabName: DEALS_SYNC_TAB,
      headers: ['ID', 'Loại', 'Khách sạn / Tiêu đề', 'Khu vực', 'Từ ngày', 'Đến ngày', 'Nội dung / Điều kiện', 'Ảnh (R2/WebP)', 'Trạng thái', 'Cập nhật lúc', 'Người sửa'],
      rows,
      sheetsToken,
      fetcher
    });
    return jsonResponse({ ok: true, action, cachePurged: true, ...purged, sheetWriteback: wb }, 200, corsHeaders);
  }

  // Action 3e: Hotel Media (Cover + R2 Album URL) Writeback -> _WEB_HOTEL_MEDIA_SYNC
  if (action === 'sync_hotel_media_to_sheet') {
    const hotelId = cleanCellText(body?.hotelId || '', 80);
    if (!hotelId) return jsonResponse({ ok: false, error: 'MISSING_HOTEL_ID' }, 400, corsHeaders);
    const purged = await purgeAllPublicCaches(context, env, saToken, 'design', fetcher);
    let sheetsToken = '';
    try {
      sheetsToken = await resolveScopeToken('https://www.googleapis.com/auth/spreadsheets');
    } catch {
      return jsonResponse({ ok: true, action, cachePurged: true, ...purged, sheetWriteback: { ok: false, error: 'SHEETS_SA_NOT_CONFIGURED' } }, 200, corsHeaders);
    }
    if (!sheetsToken) {
      return jsonResponse({ ok: true, action, cachePurged: true, ...purged, sheetWriteback: { ok: false, error: 'SHEETS_SA_NOT_CONFIGURED' } }, 200, corsHeaders);
    }
    const orderedUrls = Array.isArray(body?.orderedUrls) ? body.orderedUrls : [];
    const customUploads = Array.isArray(body?.customUploads) ? body.customUploads : [];
    const hasPhotoCount = body?.photoCount !== undefined && body?.photoCount !== null && body?.photoCount !== '' && Number.isFinite(Number(body.photoCount));
    const hasOrderedCount = body?.orderedCount !== undefined && body?.orderedCount !== null && body?.orderedCount !== '' && Number.isFinite(Number(body.orderedCount));
    const resolvedPhotoCount = hasPhotoCount
      ? Math.max(0, Math.round(Number(body.photoCount)))
      : (hasOrderedCount
        ? Math.max(0, Math.round(Number(body.orderedCount)))
        : orderedUrls.length);
    const hasCustomCount = body?.customUploadCount !== undefined && body?.customUploadCount !== null && body?.customUploadCount !== '' && Number.isFinite(Number(body.customUploadCount));
    const resolvedCustomUploadCount = hasCustomCount
      ? Math.max(0, Math.round(Number(body.customUploadCount)))
      : customUploads.length;
    const sheetId = String(env?.PRICE_MASTER_SHEET_ID || PRICE_MASTER_SHEET_ID).trim();
    const wb = await upsertRowByFirstColumnId({
      sheetId,
      tabName: HOTEL_MEDIA_SYNC_TAB,
      headers: ['Hotel ID', 'Tên khách sạn', 'Ảnh bìa thẻ (R2/WebP)', 'Ảnh đại diện đầu (R2/WebP)', 'Số ảnh sắp xếp', 'Số ảnh tải lên R2', 'Khóa ảnh thủ công', 'Cập nhật lúc', 'Người sửa'],
      rowId: hotelId,
      rowValues: [
        hotelId,
        cleanCellText(body?.hotelName || '', 200),
        cleanCellText(body?.cardThumbUrl || '', 500),
        cleanCellText(body?.thumbnail || orderedUrls[0] || '', 500),
        String(resolvedPhotoCount),
        String(resolvedCustomUploadCount),
        body?.manualPhotoLock === false ? 'NO' : 'YES',
        new Date().toISOString(),
        actorEmail
      ],
      sheetsToken,
      fetcher
    });
    return jsonResponse({ ok: true, action, cachePurged: true, photoCount: resolvedPhotoCount, ...purged, sheetWriteback: wb }, 200, corsHeaders);
  }

  // Action 3f (v6.11.47): Server-side Visual Design / Banner Save (strict J=TRUE && AT=TRUE design_media gate)
  // Allows staff with J+AT=TRUE (e.g. NV024 Thu Hien) to save banners/hero/visual blocks reliably via Edge SA
  // without ever granting AW (write_content) or AX (edit_hotel_sync) or failing client Firestore rules.
  if (action === 'save_visual_design' || action === 'patch_design_section') {
    const mediaAuthz = await assertMediaWriteAuthorized(request, env, {
      fetcher,
      verifyFn: context.verifyFn,
      loadAdminFn: context.loadAdminFn,
      requiredPermissions: ['design_media']
    });
    if (!mediaAuthz.ok) {
      const extraHeaders = mediaAuthz.clearCookieHeader
        ? { ...corsHeaders, 'Set-Cookie': mediaAuthz.clearCookieHeader }
        : corsHeaders;
      return jsonResponse(
        { ok: false, error: mediaAuthz.error || 'FORBIDDEN', message: mediaAuthz.message || 'Cần quyền Thiết kế giao diện & Ảnh/Video (J + AT).' },
        mediaAuthz.status || 403,
        extraHeaders
      );
    }
    if (!saToken) {
      return jsonResponse({ ok: false, error: 'EDGE_SA_NOT_CONFIGURED' }, 503, corsHeaders);
    }
    const projectId = String(env?.FIREBASE_PROJECT_ID || env?.FB_PROJECT_ID || 'timestravelctv');
    const fsBase = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;
    const curRes = await fetcher(`${fsBase}/portal_public/design`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${saToken}` }
    });
    if (!curRes.ok && curRes.status !== 404) {
      return jsonResponse({ ok: false, error: 'DESIGN_READ_FAILED', upstreamStatus: curRes.status }, 503, corsHeaders);
    }
    const rawDoc = curRes.status === 404 ? null : parseFirestoreDoc(await curRes.json().catch(() => null));
    let baseDesign = {};
    if (rawDoc && typeof rawDoc.json === 'string' && rawDoc.json.trim()) {
      try {
        baseDesign = JSON.parse(rawDoc.json);
      } catch {
        return jsonResponse({ ok: false, error: 'CORRUPT_DESIGN_JSON' }, 500, corsHeaders);
      }
    }
    const nowIso = new Date().toISOString();
    let nextDesign = null;
    if (action === 'save_visual_design') {
      if (!body?.design || typeof body.design !== 'object' || Array.isArray(body.design)) {
        return jsonResponse({ ok: false, error: 'INVALID_DESIGN_PAYLOAD' }, 400, corsHeaders);
      }
      nextDesign = {
        ...baseDesign,
        ...body.design,
        designRev: Math.max(1, Number(body.design.designRev || baseDesign.designRev || 0)),
        updatedAt: nowIso,
        updatedBy: actorEmail
      };
    } else {
      const patchObj = (body?.patch && typeof body.patch === 'object' && !Array.isArray(body.patch))
        ? body.patch
        : (body?.sectionKey ? { [String(body.sectionKey)]: body.partialValue } : null);
      if (!patchObj || !Object.keys(patchObj).length) {
        return jsonResponse({ ok: false, error: 'INVALID_DESIGN_PATCH' }, 400, corsHeaders);
      }
      nextDesign = {
        ...baseDesign,
        ...patchObj,
        designRev: Math.max(1, Number(baseDesign.designRev || 0)) + 1,
        updatedAt: nowIso,
        updatedBy: actorEmail
      };
    }
    const patchUrl = `${fsBase}/portal_public/design?updateMask.fieldPaths=updatedAt&updateMask.fieldPaths=json`;
    const writeRes = await fetcher(patchUrl, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${saToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fields: {
          updatedAt: toFirestoreValue(nowIso),
          json: toFirestoreValue(JSON.stringify(nextDesign))
        }
      })
    });
    if (!writeRes.ok) {
      return jsonResponse({ ok: false, error: 'DESIGN_WRITE_FAILED', upstreamStatus: writeRes.status }, 502, corsHeaders);
    }
    const purged = await purgeAllPublicCaches(context, env, saToken, 'design', fetcher);
    return jsonResponse({
      ok: true,
      action,
      design: nextDesign,
      designRev: nextDesign.designRev,
      updatedAt: nowIso,
      cachePurged: true,
      ...purged
    }, 200, corsHeaders);
  }

  // Action 4: 2-Way Supplier Email (To + CC + Verified) Writeback -> NGUON HANG TIMES TRAVEL
  if (action === 'sync_supplier_email_to_sheet') {
    const wb = await writeSupplierEmailToNguonHangSheet({
      env,
      supplierCode: body?.supplierCode,
      facilityId: body?.facilityId,
      bookingEmail: body?.bookingEmail,
      bookingEmailCc: body?.bookingEmailCc,
      emailVerified: body?.emailVerified === true,
      emailVerifiedStatus: body?.emailVerifiedStatus || body?.emailStatus || '',
      fetcher
    });
    if (!wb.ok && !wb.skipped) {
      return jsonResponse({ ok: false, ...wb, serviceAccountEmail: saEmailHint }, wb.status === 403 ? 502 : (wb.status || 502), corsHeaders);
    }
    return jsonResponse({ ok: true, action, ...wb }, 200, corsHeaders);
  }

  return jsonResponse({ ok: false, error: 'UNKNOWN_ACTION', action }, 400, corsHeaders);
}
