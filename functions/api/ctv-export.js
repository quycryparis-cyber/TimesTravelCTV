/**
 * Times Travel CTV v6.8 — SuperAdmin 1-Way Internal CTV Sheet & Safe CSV Export (functions/api/ctv-export.js)
 * - SuperAdmin ONLY (RS256 Firebase ID Token + book.timestravel@gmail.com / isSuperAdmin)
 * - Hard blocks BÁO GIÁ TOÀN QUỐC via isForbiddenTargetSheetId() (direct ID, URL & SHA-256) -> HTTP 403 FORBIDDEN_TARGET_SHEET
 * - Filters out all CTVAdmin roleplay test accounts (isTestCtvAdmin: true)
 * - Passes 100% of cells through OWASP sanitizeSpreadsheetCell() & masks phones via maskPhoneForSheet()
 * - Writes 1-way to Google Sheets API v4 using valueInputOption=RAW when targetSheetId/CTV_INTERNAL_SHEET_ID is configured
 * - Always returns safe CSV string for immediate SuperAdmin download even when Sheets ID is not configured
 */
import {
  verifyFirebaseIdTokenEdge,
  assertNotLoginLockedEdge,
  getCachedGoogleSaAccessToken,
  parseFirestoreDoc,
  isForbiddenTargetSheetId,
  sanitizeSpreadsheetCell,
  maskPhoneForSheet,
  isAllowedOrigin,
  jsonResponse
} from '../_lib/edgeAuth.js';
import { syncPrivateCtvMirror1to1 } from '../_lib/ctvSheetMirror.js';

const SUPER_ADMIN_EMAIL = 'book.timestravel@gmail.com';
const MIRROR_OWNER_EMAILS = new Set(['book.timestravel@gmail.com', 'quycryparis@gmail.com']);
const ROLEPLAY_CTV_UID = 'ctv_roleplay_admin';
const ROLEPLAY_CTV_EMAIL = 'ctvadmin@timestravel.vn';

const EXPORT_HEADERS = Object.freeze([
  'UID',
  'Họ tên CTV',
  'Email',
  'SĐT (Che một phần)',
  'Khu vực',
  'Trạng thái',
  'Mã NV giới thiệu',
  'Sales giới thiệu',
  'Sales phụ trách',
  'Điểm khả dụng',
  'Điểm xét hạng',
  'Nợ điểm',
  'Hạng',
  'Đơn hoàn tất',
  'Tổng đêm phòng',
  'Ngày tạo'
]);

function extractSheetId(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const m = /\/spreadsheets\/d\/([a-zA-Z0-9_-]{15,})/i.exec(s);
  return m ? m[1] : s;
}

function escapeCsvCell(val) {
  const str = String(val ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildSafeCsv(rows) {
  const lines = rows.map((row) => row.map(escapeCsvCell).join(','));
  return '\uFEFF' + lines.join('\r\n');
}

function isTestAccount(doc, uid) {
  if (!doc || typeof doc !== 'object') return false;
  if (doc.isTestCtvAdmin === true) return true;
  const id = String(doc.uid || uid || '').trim();
  const email = String(doc.email || '').trim().toLowerCase();
  return id === ROLEPLAY_CTV_UID || email === ROLEPLAY_CTV_EMAIL;
}

async function fsListCollection(fsBase, colPath, saToken, fetcher, pageSize = 500) {
  const res = await fetcher(`${fsBase}/${colPath}?pageSize=${pageSize}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${saToken}` }
  });
  if (res.status === 404) return [];
  if (!res.ok) throw Object.assign(new Error(`FS_LIST_FAILED_${res.status}`), { status: res.status });
  const data = await res.json().catch(() => null);
  return (data?.documents || []).map((d) => ({
    id: String(d.name || '').split('/').pop() || '',
    data: parseFirestoreDoc(d) || {}
  }));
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
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        Vary: 'Origin'
      }
    : {};
  return new Response(null, { status: 204, headers });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;

  // 1. Verify RS256 Firebase ID Token & enforce SuperAdmin ONLY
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
  if (verified.isSuperAdmin !== true && !MIRROR_OWNER_EMAILS.has(emailLower)) {
    return jsonResponse(
      { ok: false, error: 'SUPER_ADMIN_REQUIRED', message: 'Chỉ SuperAdmin mới có quyền xuất danh sách CTV.' },
      403
    );
  }

  let body = {};
  try {
    const text = await request.text();
    if (text && text.trim()) body = JSON.parse(text);
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400);
  }

  if (String(body?.action || '').trim().toLowerCase() === 'sync_private_mirror') {
    try {
      const mirrorRes = await syncPrivateCtvMirror1to1(env, fetcher, {
        targetSheetIdOverride: String(body?.targetSheetId || '').trim(),
        tabNameOverride: String(body?.sheetTabName || '').trim()
      });
      return jsonResponse(mirrorRes, mirrorRes.ok ? 200 : (mirrorRes.error === 'FORBIDDEN_TARGET_SHEET' ? 403 : 502));
    } catch (err) {
      return jsonResponse({ ok: false, error: 'MIRROR_SYNC_FAILED', detail: String(err?.message || '') }, 502);
    }
  }

  // 2. Hard guard against writing to BÁO GIÁ TOÀN QUỐC (raw ID, URL, or SHA-256)
  const rawBodyTarget = String(body?.targetSheetId || '').trim();
  const rawEnvTarget = String(env?.CTV_INTERNAL_SHEET_ID || '').trim();
  const rawTarget = rawBodyTarget || rawEnvTarget;

  if (rawBodyTarget && await isForbiddenTargetSheetId(rawBodyTarget)) {
    return jsonResponse(
      {
        ok: false,
        error: 'FORBIDDEN_TARGET_SHEET',
        message: 'Chặn tuyệt đối ghi dữ liệu vào Google Sheet BÁO GIÁ TOÀN QUỐC.'
      },
      403
    );
  }
  if (rawTarget && await isForbiddenTargetSheetId(rawTarget)) {
    return jsonResponse(
      {
        ok: false,
        error: 'FORBIDDEN_TARGET_SHEET',
        message: 'Chặn tuyệt đối ghi dữ liệu vào Google Sheet BÁO GIÁ TOÀN QUỐC.'
      },
      403
    );
  }

  if (!env?.FB_SA_CLIENT_EMAIL || !env?.FB_SA_PRIVATE_KEY) {
    return jsonResponse({ ok: false, error: 'EDGE_SA_NOT_CONFIGURED' }, 503);
  }

  const fsBase = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;
  let datastoreToken;
  try {
    datastoreToken = await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
  } catch {
    return jsonResponse({ ok: false, error: 'UPSTREAM_AUTH_FAILED' }, 503);
  }

  // 3. Load CTV accounts & rewards from Firestore
  let accountDocs;
  let rewardDocs;
  try {
    [accountDocs, rewardDocs] = await Promise.all([
      fsListCollection(fsBase, 'portal_ctv_accounts', datastoreToken, fetcher, 500),
      fsListCollection(fsBase, 'portal_ctv_rewards', datastoreToken, fetcher, 500)
    ]);
  } catch (err) {
    return jsonResponse({ ok: false, error: 'UPSTREAM_READ_FAILED', detail: err?.message || '' }, 503);
  }

  const rewardsByUid = new Map();
  for (const r of rewardDocs) {
    const uid = String(r.data.uid || r.id || '').trim();
    if (uid) rewardsByUid.set(uid, r.data);
  }

  // 4. Filter out isTestCtvAdmin and sanitize 100% of cells against OWASP Formula Injection
  let excludedTestCount = 0;
  const dataRows = [];
  const sortedAccounts = [...accountDocs].sort((a, b) =>
    String(b.data.createdAt || '').localeCompare(String(a.data.createdAt || ''))
  );

  for (const item of sortedAccounts) {
    const acc = item.data || {};
    const uid = String(acc.uid || item.id || '').trim();
    if (!uid) continue;
    if (isTestAccount(acc, uid)) {
      excludedTestCount++;
      continue;
    }
    const rw = rewardsByUid.get(uid) || {};
    if (rw.isTestCtvAdmin === true) {
      excludedTestCount++;
      continue;
    }

    const row = [
      uid,
      acc.fullName || '',
      acc.email || '',
      maskPhoneForSheet(acc.phone || ''),
      acc.area || '',
      acc.approvalStatus || 'PENDING_APPROVAL',
      acc.referredBySalesCode || acc.staffCode || '',
      acc.referredBySalesEmail || '',
      acc.assignedSalesEmail || '',
      String(Math.max(0, Number(rw.usablePoints || 0))),
      String(Math.max(0, Number(rw.tierPoints || 0))),
      String(Math.max(0, Number(rw.pointDebt || 0))),
      rw.tierLabel || rw.tierKey || 'Hạng Bạc',
      String(Math.max(0, Number(rw.completedOrdersCount || 0))),
      String(Math.max(0, Number(rw.totalRoomNights || 0))),
      acc.createdAt || ''
    ].map((cell) => sanitizeSpreadsheetCell(cell));

    dataRows.push(row);
  }

  const headerRow = EXPORT_HEADERS.map((h) => sanitizeSpreadsheetCell(h));
  const allRows = [headerRow, ...dataRows];
  const csv = buildSafeCsv(allRows);
  const nowDate = new Date(Number(context.nowMs || Date.now())).toISOString().slice(0, 10);
  const fileName = `Danh_sach_CTV_TimesTravel_${nowDate}.csv`;

  // 5. Optional 1-way sync to SuperAdmin internal Google Sheet using valueInputOption=RAW
  const targetSheetId = extractSheetId(rawTarget);
  const sheetTabName = sanitizeSpreadsheetCell(body?.sheetTabName || env?.CTV_INTERNAL_SHEET_TAB || 'CTV_Directory', { maxLen: 60 }).replace(/['!]/g, '') || 'CTV_Directory';
  const sheetRange = `${sheetTabName}!A1`;

  let sheetSynced = false;
  let sheetUpdatedRange = '';
  let sheetError = '';

  if (targetSheetId) {
    try {
      const sheetsToken = await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/spreadsheets', fetcher);
      const sheetsUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(targetSheetId)}/values/${encodeURIComponent(sheetRange)}?valueInputOption=RAW`;
      const putRes = await fetcher(sheetsUrl, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${sheetsToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          range: sheetRange,
          majorDimension: 'ROWS',
          values: allRows
        })
      });
      const putData = await putRes.json().catch(() => null);
      if (!putRes.ok) {
        sheetError = String(putData?.error?.message || `SHEETS_HTTP_${putRes.status}`);
        return jsonResponse(
          {
            ok: false,
            error: 'SHEETS_WRITE_FAILED',
            sheetError,
            upstreamStatus: putRes.status,
            exported: dataRows.length,
            excludedTestCount,
            valueInputOption: 'RAW',
            csv,
            fileName
          },
          502
        );
      }
      sheetSynced = true;
      sheetUpdatedRange = String(putData?.updatedRange || sheetRange);
    } catch (err) {
      return jsonResponse(
        {
          ok: false,
          error: 'SHEETS_WRITE_FAILED',
          sheetError: err?.message || 'NETWORK_ERROR',
          exported: dataRows.length,
          excludedTestCount,
          valueInputOption: 'RAW',
          csv,
          fileName
        },
        502
      );
    }
  }

  return jsonResponse({
    ok: true,
    exported: dataRows.length,
    exportedCount: dataRows.length,
    excludedTestCount,
    sheetConfigured: Boolean(targetSheetId),
    sheetSynced,
    sheetUpdatedRange,
    valueInputOption: 'RAW',
    fileName,
    csv,
    rows: allRows
  }, 200);
}
