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
  toFirestoreValue,
  isAllowedOrigin,
  jsonResponse
} from '../_lib/edgeAuth.js';
import { assertMediaWriteAuthorized } from '../_lib/opsPolicyGuards.js';
import { invalidatePublicEdgeCaches } from './catalog-edge.js';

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
 * back to NGUON HANG TIMES TRAVEL -> tab "EMAIL NHÀ CUNG CẤP" (Columns D:F).
 */
export async function writeSupplierEmailToNguonHangSheet({
  env,
  supplierCode = '',
  facilityId = '',
  bookingEmail = '',
  bookingEmailCc = [],
  emailVerified = false,
  fetcher = fetch
} = {}) {
  const cleanCode = cleanCellText(supplierCode, 48).toUpperCase();
  const cleanFac = cleanCellText(facilityId, 96);
  const cleanTo = cleanCellText(bookingEmail, 200).toLowerCase();
  const cleanCc = Array.isArray(bookingEmailCc)
    ? bookingEmailCc.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean).join('; ')
    : cleanCellText(bookingEmailCc, 500);
  const verifiedLabel = emailVerified ? 'Đã xác minh' : (cleanTo ? 'Chờ xác minh' : 'Chưa có email');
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

  const range = `'${escTab}'!D${matchRowNum}:F${matchRowNum}`;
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

  const authz = await assertMediaWriteAuthorized(request, env, {
    fetcher,
    verifyFn: context.verifyFn,
    loadAdminFn: context.loadAdminFn,
    requiredPermissions: ['design_media', 'edit_hotel_sync', 'write_content']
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

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400, corsHeaders);
  }

  const action = String(body?.action || '').trim().toLowerCase();
  const actorEmail = String(authz.actor?.email || '').trim().toLowerCase();
  const saEmailHint = String(env?.FB_SA_CLIENT_EMAIL || '').trim();

  let saToken = '';
  try {
    saToken = await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
  } catch {
    saToken = '';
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
    const list = Array.isArray(body?.landtours) ? body.landtours.slice(0, 500) : [];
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
      sheetsToken = await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/spreadsheets', fetcher);
    } catch {
      return jsonResponse({ ok: true, action, cachePurged: true, ...purged, sheetWriteback: { ok: false, error: 'SHEETS_SA_NOT_CONFIGURED' } }, 200, corsHeaders);
    }
    const orderedUrls = Array.isArray(body?.orderedUrls) ? body.orderedUrls : [];
    const customUploads = Array.isArray(body?.customUploads) ? body.customUploads : [];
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
        String(orderedUrls.length),
        String(customUploads.length),
        body?.manualPhotoLock === false ? 'NO' : 'YES',
        new Date().toISOString(),
        actorEmail
      ],
      sheetsToken,
      fetcher
    });
    return jsonResponse({ ok: true, action, cachePurged: true, ...purged, sheetWriteback: wb }, 200, corsHeaders);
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
      fetcher
    });
    if (!wb.ok && !wb.skipped) {
      return jsonResponse({ ok: false, ...wb, serviceAccountEmail: saEmailHint }, wb.status === 403 ? 502 : (wb.status || 502), corsHeaders);
    }
    return jsonResponse({ ok: true, action, ...wb }, 200, corsHeaders);
  }

  return jsonResponse({ ok: false, error: 'UNKNOWN_ACTION', action }, 400, corsHeaders);
}
