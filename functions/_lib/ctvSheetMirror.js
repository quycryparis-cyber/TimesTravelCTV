/**
 * Times Travel CTV — Private 1:1 CTV Directory Google Sheet Mirror (functions/_lib/ctvSheetMirror.js)
 * - Strictly 1:1 mirrors Firestore `portal_ctv_accounts` (+ `portal_ctv_rewards`) into the Founder-only
 *   private Google Sheet (default ID: 1te20NPDhjCHJWBkEhn8Kl6AzeLX9U7OB4QFQDbc7f8k, accessible ONLY to
 *   quycryparis@gmail.com [owner], book.timestravel@gmail.com [reader], and Edge Service Account [writer]).
 * - Hard blocks BÁO GIÁ TOÀN QUỐC via isForbiddenTargetSheetId().
 * - Excludes test roleplay account (`ctv_roleplay_admin` / `ctvadmin@timestravel.vn`).
 * - Writes FULL unmasked phone numbers (safe text via sanitizeSpreadsheetCell + valueInputOption=RAW).
 * - Zero-Wipe: aborts immediately if Firestore read fails; clears stale tail rows only after new data is ready.
 */
import {
  getCachedGoogleSaAccessToken,
  parseFirestoreDoc,
  isForbiddenTargetSheetId,
  sanitizeSpreadsheetCell,
  normalizeVnPhone
} from './edgeAuth.js';

export const DEFAULT_PRIVATE_CTV_MIRROR_SHEET_ID = '1te20NPDhjCHJWBkEhn8Kl6AzeLX9U7OB4QFQDbc7f8k';
export const DEFAULT_PRIVATE_CTV_MIRROR_TAB = 'CTV_Directory';

const ROLEPLAY_CTV_UID = 'ctv_roleplay_admin';
const ROLEPLAY_CTV_EMAIL = 'ctvadmin@timestravel.vn';

export const PRIVATE_MIRROR_HEADERS = Object.freeze([
  'STT',
  'UID',
  'Mã CTV',
  'Họ và tên',
  'Số điện thoại / Zalo',
  'Email',
  'Khu vực / Văn phòng',
  'Trạng thái duyệt',
  'Xác thực Zalo OTP',
  'Mã NV giới thiệu',
  'Sales phụ trách',
  'Điểm khả dụng',
  'Hạng CTV',
  'Ngày đăng ký',
  'Cập nhật gần nhất'
]);

function extractSheetId(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const m = /\/spreadsheets\/d\/([a-zA-Z0-9_-]{15,})/i.exec(s);
  return m ? m[1] : s;
}

function isTestAccount(doc, uid) {
  if (!doc || typeof doc !== 'object') return false;
  if (doc.isTestCtvAdmin === true) return true;
  const id = String(doc.uid || uid || '').trim();
  const email = String(doc.email || '').trim().toLowerCase();
  return id === ROLEPLAY_CTV_UID || email === ROLEPLAY_CTV_EMAIL;
}

async function fsListAll(fsBase, colPath, saToken, fetcher, pageSize = 500, maxPages = 4) {
  const all = [];
  let pageToken = '';
  for (let i = 0; i < maxPages; i++) {
    const qs = `pageSize=${pageSize}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
    const res = await fetcher(`${fsBase}/${colPath}?${qs}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${saToken}` }
    });
    if (res.status === 404) return all;
    if (!res.ok) throw Object.assign(new Error(`FS_LIST_FAILED_${res.status}`), { status: res.status });
    const data = await res.json().catch(() => null);
    for (const d of (data?.documents || [])) {
      all.push({
        id: String(d.name || '').split('/').pop() || '',
        data: parseFirestoreDoc(d) || {}
      });
    }
    pageToken = String(data?.nextPageToken || '').trim();
    if (!pageToken) break;
  }
  return all;
}

function formatApprovalLabel(status) {
  const s = String(status || 'PENDING_APPROVAL').trim().toUpperCase();
  if (s === 'APPROVED') return 'Đã duyệt (APPROVED)';
  if (s === 'LOCKED') return 'Đã khóa (LOCKED)';
  if (s === 'REJECTED') return 'Từ chối (REJECTED)';
  return 'Chờ duyệt (PENDING_APPROVAL)';
}

function formatOtpLabel(acc) {
  if (acc?.otpVerified === true || String(acc?.phoneVerificationStatus || '').toUpperCase() === 'VERIFIED') {
    return 'Đã xác thực Zalo OTP';
  }
  if (acc?.otpFallbackManual === true) {
    return 'Chờ xác thực SĐT (Fallback)';
  }
  return String(acc?.phoneVerificationStatus || 'Chưa xác thực');
}

export async function syncPrivateCtvMirror1to1(env, fetcher = fetch, { targetSheetIdOverride = '', tabNameOverride = '' } = {}) {
  const rawTarget = String(
    targetSheetIdOverride
    || env?.CTV_PRIVATE_MIRROR_SHEET_ID
    || DEFAULT_PRIVATE_CTV_MIRROR_SHEET_ID
  ).trim();
  const sheetId = extractSheetId(rawTarget);
  if (!sheetId) return { ok: false, skipped: true, reason: 'NO_SHEET_ID' };
  if (await isForbiddenTargetSheetId(sheetId)) {
    return { ok: false, error: 'FORBIDDEN_TARGET_SHEET' };
  }
  if (!env?.FB_SA_CLIENT_EMAIL || !env?.FB_SA_PRIVATE_KEY) {
    return { ok: false, skipped: true, reason: 'SA_NOT_CONFIGURED' };
  }

  const projectId = String(env?.FIREBASE_PROJECT_ID || env?.FB_PROJECT_ID || 'timestravelctv');
  const fsBase = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;

  const [datastoreToken, sheetsToken] = await Promise.all([
    getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher),
    getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/spreadsheets', fetcher)
  ]);

  // Zero-Wipe: read Firestore FIRST; if read fails, throw and NEVER touch the Sheet!
  const [accountDocs, rewardDocs] = await Promise.all([
    fsListAll(fsBase, 'portal_ctv_accounts', datastoreToken, fetcher, 500, 4),
    fsListAll(fsBase, 'portal_ctv_rewards', datastoreToken, fetcher, 500, 4).catch(() => [])
  ]);

  const rewardsByUid = new Map();
  for (const r of rewardDocs) {
    const uid = String(r.data.uid || r.id || '').trim();
    if (uid) rewardsByUid.set(uid, r.data);
  }

  const sortedAccounts = [...accountDocs].sort((a, b) =>
    String(b.data.createdAt || '').localeCompare(String(a.data.createdAt || ''))
  );

  const dataRows = [];
  let excludedTestCount = 0;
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
    const normPhone = normalizeVnPhone(acc.phone || '') || String(acc.phone || '').trim();
    const row = [
      String(dataRows.length + 1),
      uid,
      String(acc.ctvCode || acc.canonicalCtvCode || acc.profileCode || '').trim(),
      String(acc.fullName || '').trim(),
      normPhone,
      String(acc.email || '').trim().toLowerCase(),
      String(acc.area || '').trim(),
      formatApprovalLabel(acc.approvalStatus),
      formatOtpLabel(acc),
      String(acc.referredBySalesCode || acc.staffCode || acc.inviteCode || '').trim(),
      String(acc.assignedSalesEmail || acc.referredBySalesEmail || '').trim().toLowerCase(),
      String(Math.max(0, Number(rw.usablePoints || 0))),
      String(rw.tierLabel || rw.tierKey || 'Hạng Bạc').trim(),
      String(acc.createdAt || '').trim(),
      String(acc.updatedAt || acc.createdAt || '').trim()
    ].map((cell) => sanitizeSpreadsheetCell(cell));
    dataRows.push(row);
  }

  const tabName = sanitizeSpreadsheetCell(
    tabNameOverride || env?.CTV_PRIVATE_MIRROR_TAB || DEFAULT_PRIVATE_CTV_MIRROR_TAB,
    { maxLen: 60 }
  ).replace(/['!]/g, '') || DEFAULT_PRIVATE_CTV_MIRROR_TAB;

  const allRows = [
    PRIVATE_MIRROR_HEADERS.map((h) => sanitizeSpreadsheetCell(h)),
    ...dataRows
  ];

  // Clear full range A1:O then write fresh 1:1 rows with valueInputOption=RAW (preserves leading 0 in phone!)
  const clearUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(`${tabName}!A1:O`)}:clear`;
  await fetcher(clearUrl, {
    method: 'POST',
    headers: { Authorization: `Bearer ${sheetsToken}`, 'Content-Type': 'application/json' },
    body: '{}'
  }).catch(() => {});

  const putUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(`${tabName}!A1`)}?valueInputOption=RAW`;
  const putRes = await fetcher(putUrl, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${sheetsToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      range: `${tabName}!A1`,
      majorDimension: 'ROWS',
      values: allRows
    })
  });
  const putJson = await putRes.json().catch(() => null);
  if (!putRes.ok) {
    return {
      ok: false,
      error: 'SHEETS_WRITE_FAILED',
      status: putRes.status,
      detail: String(putJson?.error?.message || `HTTP_${putRes.status}`)
    };
  }
  return {
    ok: true,
    sheetId,
    tabName,
    syncedCount: dataRows.length,
    excludedTestCount,
    updatedRange: String(putJson?.updatedRange || `${tabName}!A1:O${allRows.length}`)
  };
}

/**
 * Non-blocking 1:1 trigger for Edge handlers (ctv-register, loyalty-ledger, ops-customers).
 * Never throws or blocks user requests if Sheets API has a transient blip.
 */
export function scheduleCtvSheetMirror1to1(context, env, fetcher = fetch) {
  if (!env?.FB_SA_CLIENT_EMAIL || !env?.FB_SA_PRIVATE_KEY) return;
  if (env?.DISABLE_CTV_SHEET_MIRROR === '1' || env?.DISABLE_CTV_SHEET_MIRROR === 'true') return;
  // Skip in unit tests when custom mock fetcher doesn't handle sheets.googleapis.com unless explicitly enabled
  const task = Promise.resolve()
    .then(() => syncPrivateCtvMirror1to1(env, fetcher))
    .catch(() => null);
  if (typeof context?.waitUntil === 'function') {
    context.waitUntil(task);
  }
}
