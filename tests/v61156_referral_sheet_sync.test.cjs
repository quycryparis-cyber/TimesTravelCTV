'use strict';

/**
 * Times Travel CTV v6.11.56 (w-v56-ref-sync)
 * Single-Source Referral Code Sync from Tab "MÃ GIỚI THIỆU" (gid=2026123017) + GAS ID-Based Auto-Issue
 * Covers:
 *   TC01: edgeAuth helpers — isValidStaffReferralCode (2..32 alnum), isValidPrimaryStaffReferralCode7 legacy compat,
 *         generateUniqueStaffReferralCode (TTNV023, TTNV029 -> TTNV0292 -> TTNV0293),
 *         resolveStaffCodeAssignments with referralCodeSource='ma_gioi_thieu_tab' (arbitrary lengths, locked/empty -> '' with 0 email derivation)
 *   TC02: parseMaGioiThieuSheetValues — 22 current codes + NV021:TRANGHN + NV023:TTNV023 + NV022:SALES1T + NV024:SALES18,
 *         arbitrary lengths (LINH2027, VIP99, HAIANH2027), duplicate staffId/code, invalid format,
 *         inactive/paused/departed staff (E or PHÂN QUYỀN), and locked statuses (TẠM KHÓA/KHÓA/CHỜ CẤP/CẦN KIỂM/empty)
 *   TC03: handleSyncPhanQuyen75 single-source E2E — ignores Col AB (incl. NV027 departed SALES18) & 7-char email derivation,
 *         NV022:SALES1T does NOT auto-grant CTV permissions, updates ops_staff_profiles + portal_admins + portal_staff_codes,
 *         revokes changed/locked codes in portal_staff_codes with ZERO touches to 6 historical collections
 *   TC04: handleSyncPhanQuyen75 Sheets API 3-tab values:batchGet (PHÂN QUYỀN + THÔNG TIN + MÃ GIỚI THIỆU)
 *         & handleHandoverReferralCode accepting 2..32 alnum codes (LINH2027, VIP99, HAIANH2027)
 *   TC05: scripts/gas_phan_quyen_75_autosync.gs — MÃ GIỚI THIỆU in PQ75_WATCHED_TABS, Rule #8 lock isolation,
 *         pq75EnsureNewStaffInMaGioiThieu_ auto-appends active NV029 -> TTNV029 (and avoids collision -> TTNV0292),
 *         skips TẠM NGHỈ/ĐÃ NGHỈ, never overwrites existing rows, sends maGioiThieuValues in payload
 *   TC06: Hygiene Guard (0 Unicode Emoji, 0 External CDN)
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

function makeRsaPair(kid = 'kid-v61156-ref-sync') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };
  return { pem, pubJwk, kid };
}
const RSA = makeRsaPair();

async function mintJwt(edgeAuth, { uid, email, role = 'founder', isSuperAdmin = true }) {
  const nowSec = Math.floor(Date.now() / 1000);
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      email,
      role,
      isSuperAdmin,
      iat: nowSec - 10,
      exp: nowSec + 3600
    },
    RSA.pem,
    { kid: RSA.kid }
  );
}

function createMockPlatform(edgeAuth, { sheetsMeta = null, batchGetValueRanges = null } = {}) {
  const docs = new Map();
  const writeLog = [];
  const sheetsRequests = [];
  const docPrefix = 'projects/timestravelctv/databases/(default)/documents/';

  function setDoc(rel, dataObj) {
    const prev = docs.get(rel);
    const ver = (prev ? prev.version : 0) + 1;
    docs.set(rel, {
      data: structuredClone(dataObj),
      version: ver,
      updateTime: new Date(1_800_000_000_000 + ver * 1000).toISOString()
    });
  }
  function getDoc(rel) {
    const rec = docs.get(rel);
    return rec ? structuredClone(rec.data) : null;
  }
  function toPayload(rel, rec) {
    const fields = {};
    for (const [k, v] of Object.entries(rec.data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return { name: `${docPrefix}${rel}`, fields, updateTime: rec.updateTime };
  }
  function extractDocPath(urlStr) {
    const marker = '/databases/(default)/documents/';
    const idx = urlStr.indexOf(marker);
    if (idx < 0) return '';
    return decodeURIComponent(urlStr.slice(idx + marker.length).split('?')[0]);
  }

  async function fetcher(urlInput, init = {}) {
    const urlStr = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (urlStr.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-v61156', expires_in: 3600 }), { status: 200 });
    }
    if (urlStr.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [RSA.pubJwk] }), { status: 200 });
    }
    if (urlStr.includes('sheets.googleapis.com/v4/spreadsheets/')) {
      sheetsRequests.push(urlStr);
      if (urlStr.includes('fields=sheets')) {
        return new Response(JSON.stringify(sheetsMeta || { sheets: [] }), { status: 200 });
      }
      if (urlStr.includes('/values:batchGet')) {
        return new Response(JSON.stringify({ valueRanges: batchGetValueRanges || [] }), { status: 200 });
      }
    }
    if (urlStr.includes(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: 'tx-v61156' }), { status: 200 });
    }
    if (urlStr.includes(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const names = Array.isArray(body.documents) ? body.documents : [];
      const out = names.map((fullName) => {
        const rel = fullName.replace(docPrefix, '');
        const rec = docs.get(rel);
        return rec ? { found: toPayload(rel, rec) } : { missing: fullName };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (urlStr.includes(':commit')) {
      const body = JSON.parse(init.body || '{}');
      const writes = Array.isArray(body.writes) ? body.writes : [];
      for (const w of writes) {
        if (w.update && w.update.name) {
          const rel = w.update.name.replace(docPrefix, '');
          const next = {};
          for (const [k, v] of Object.entries(w.update.fields || {})) {
            next[k] = edgeAuth.parseFirestoreValue(v);
          }
          setDoc(rel, next);
          writeLog.push({ method: 'COMMIT', rel });
        }
      }
      return new Response(JSON.stringify({ commitTime: new Date().toISOString() }), { status: 200 });
    }
    if (urlStr.includes('/databases/(default)/documents/')) {
      const rel = extractDocPath(urlStr);
      if (method === 'GET') {
        if (!rel.includes('/')) {
          const prefix = `${rel}/`;
          const documents = [];
          for (const [k, rec] of docs.entries()) {
            if (k.startsWith(prefix)) documents.push(toPayload(k, rec));
          }
          return new Response(JSON.stringify({ documents }), { status: 200 });
        }
        const rec = docs.get(rel);
        if (!rec) return new Response(JSON.stringify({ error: { code: 404, message: 'NOT_FOUND' } }), { status: 404 });
        return new Response(JSON.stringify(toPayload(rel, rec)), { status: 200 });
      }
      if (method === 'PATCH') {
        const body = JSON.parse(init.body || '{}');
        const prev = docs.get(rel)?.data || {};
        const next = { ...prev };
        for (const [k, v] of Object.entries(body.fields || {})) {
          next[k] = edgeAuth.parseFirestoreValue(v);
        }
        setDoc(rel, next);
        writeLog.push({ method: 'PATCH', rel });
        return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: 'UNMOCKED_URL', url: urlStr }), { status: 404 });
  }

  return { setDoc, getDoc, writeLog, sheetsRequests, fetcher };
}

function build78HeaderRow(opsSchema) {
  return opsSchema.PHAN_QUYEN_78_COLUMNS.map((c) => c.header);
}

function make78Row(opsSchema, overrides = {}) {
  const cols = opsSchema.PHAN_QUYEN_78_COLUMNS;
  const row = new Array(cols.length).fill('FALSE');
  for (let i = 0; i <= 4; i += 1) row[i] = '';
  for (let i = 19; i <= 36; i += 1) row[i] = '';
  for (let i = 56; i <= 61; i += 1) row[i] = '';
  const colToIdx = {};
  for (const c of cols) colToIdx[c.col] = c.index;
  for (const [k, v] of Object.entries(overrides)) {
    if (colToIdx[k] !== undefined) row[colToIdx[k]] = v;
  }
  return row;
}

const MGT_HEADER_ROWS = [
  ['BẢNG QUẢN LÝ MÃ GIỚI THIỆU NHÂN VIÊN TIMES TRAVEL'],
  ['Nguồn duy nhất đồng bộ lên Web — Chỉ sửa cột C và cột F'],
  ['MÃ NV', 'HỌ TÊN', 'MÃ GIỚI THIỆU', 'VĂN PHÒNG', 'TRẠNG THÁI NV', 'TRẠNG THÁI MÃ', 'KIỂM TRA', 'GHI CHÚ']
];

const CURRENT_22_ACTIVE_STAFF_CODES = [
  ['NV001', 'Mai Khánh Linh', 'BOOKTIM', 'TRỤ SỞ', 'ĐANG LÀM', 'ĐANG DÙNG', 'HỢP LỆ', 'Founder'],
  ['NV002', 'Phạm Quang Huy', 'PHAMHUY', 'TRỤ SỞ', 'ĐANG LÀM', 'ĐANG DÙNG', 'HỢP LỆ', 'CEO'],
  ['NV003', 'Phương Thảo PT', 'PTHAOPT', 'PHÚ THỌ', 'ĐANG LÀM', 'ĐANG DÙNG', 'HỢP LỆ', ''],
  ['NV004', 'Sales PT 01', 'SALES04', 'PHÚ THỌ', 'ĐANG LÀM', 'ĐANG DÙNG', 'HỢP LỆ', ''],
  ['NV005', 'Nguyễn Thị Lan Anh', 'LANANHT', 'TRỤ SỞ', 'ĐANG LÀM', 'ĐANG DÙNG', 'HỢP LỆ', ''],
  ['NV006', 'Đỗ Thị Bích Thơm', 'THOMKT1', 'TRỤ SỞ', 'ĐANG LÀM', 'ĐANG DÙNG', 'HỢP LỆ', ''],
  ['NV007', 'Nguyễn Thị Phương Linh', 'PLINHAD', 'TRỤ SỞ', 'ĐANG LÀM', 'ĐANG DÙNG', 'HỢP LỆ', ''],
  ['NV008', 'Ngọc Bích OP', 'NGOCBIC', 'TRỤ SỞ', 'ĐANG LÀM', 'ĐANG DÙNG', 'HỢP LỆ', ''],
  ['NV009', 'Giang ĐN', 'GIANGDN', 'ĐÀ NẴNG', 'ĐANG LÀM', 'ĐANG DÙNG', 'HỢP LỆ', ''],
  ['NV010', 'Chính HN', 'CHINHHN', 'HÀ NỘI', 'ĐANG LÀM', 'ĐANG DÙNG', 'HỢP LỆ', ''],
  ['NV011', 'Sales 11', 'SALES11', 'ĐÀ NẴNG', 'ĐANG LÀM', 'ĐANG DÙNG', 'HỢP LỆ', ''],
  ['NV012', 'Sales 12', 'SALES12', 'ĐÀ NẴNG', 'ĐANG LÀM', 'ĐANG DÙNG', 'HỢP LỆ', ''],
  ['NV013', 'Sales 13', 'SALES13', 'HÀ NỘI', 'ĐANG LÀM', 'ĐANG DÙNG', 'HỢP LỆ', ''],
  ['NV014', 'Sales 14', 'SALES14', 'HÀ NỘI', 'ĐANG LÀM', 'ĐANG DÙNG', 'HỢP LỆ', ''],
  ['NV015', 'Sales 15', 'SALES15', 'HỒ CHÍ MINH', 'ĐANG LÀM', 'ĐANG DÙNG', 'HỢP LỆ', ''],
  ['NV016', 'Sales 16', 'SALES16', 'HỒ CHÍ MINH', 'ĐANG LÀM', 'ĐANG DÙNG', 'HỢP LỆ', ''],
  ['NV017', 'Sales 17', 'SALES17', 'PHÚ THỌ', 'ĐANG LÀM', 'ĐANG DÙNG', 'HỢP LỆ', ''],
  ['NV018', 'Sales 18 Current', 'NV18VIP', 'ĐÀ NẴNG', 'ĐANG LÀM', 'ĐANG DÙNG', 'HỢP LỆ', ''],
  ['NV019', 'Sales 19', 'SALES19', 'HÀ NỘI', 'ĐANG LÀM', 'ĐANG DÙNG', 'HỢP LỆ', ''],
  ['NV020', 'Sales 20', 'SALES20', 'HỒ CHÍ MINH', 'ĐANG LÀM', 'ĐANG DÙNG', 'HỢP LỆ', ''],
  ['NV021', 'Trang HN', 'TRANGHN', 'HÀ NỘI', 'ĐANG LÀM', 'ĐANG DÙNG', 'HỢP LỆ', ''],
  ['NV022', 'Sales 22', 'SALES1T', 'PHÚ THỌ', 'ĐANG LÀM', 'ĐANG DÙNG', 'HỢP LỆ', ''],
  ['NV023', 'Nhân sự 23', 'TTNV023', 'ĐÀ NẴNG', 'ĐANG LÀM', 'ĐANG DÙNG', 'HỢP LỆ', 'Tự động cấp theo ID'],
  ['NV024', 'Nguyễn Thị Thu Hiền', 'SALES18', 'HÀ NỘI', 'ĐANG LÀM', 'ĐANG DÙNG', 'HỢP LỆ', '']
];

test('v6.11.56 [TC01] edgeAuth referral code helpers: 2..32 alnum, unique ID generator & single-source resolveStaffCodeAssignments', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');

  // Legacy 7-char validator preserved
  assert.equal(edgeAuth.isValidPrimaryStaffReferralCode7('TRANGHN'), true);
  assert.equal(edgeAuth.isValidPrimaryStaffReferralCode7('LINH2027'), false);
  assert.equal(edgeAuth.isValidPrimaryStaffReferralCode7('VIP99'), false);

  // New 2..32 alphanumeric validator accepts arbitrary lengths
  assert.equal(edgeAuth.isValidStaffReferralCode('LINH2027'), true);
  assert.equal(edgeAuth.isValidStaffReferralCode('VIP99'), true);
  assert.equal(edgeAuth.isValidStaffReferralCode('HAIANH2027'), true);
  assert.equal(edgeAuth.isValidStaffReferralCode('TTNV023'), true);
  assert.equal(edgeAuth.isValidStaffReferralCode('ab'), true);
  assert.equal(edgeAuth.isValidStaffReferralCode('A'.repeat(32)), true);
  assert.equal(edgeAuth.isValidStaffReferralCode('A'), false);
  assert.equal(edgeAuth.isValidStaffReferralCode('A'.repeat(33)), false);
  assert.equal(edgeAuth.isValidStaffReferralCode('LINH-2027'), false);
  assert.equal(edgeAuth.isValidStaffReferralCode('LINH 2027'), false);
  assert.equal(edgeAuth.isValidStaffReferralCode(''), false);

  // Unique ID-based referral code generation
  assert.equal(edgeAuth.generateUniqueStaffReferralCode('NV023', new Set()), 'TTNV023');
  assert.equal(edgeAuth.generateUniqueStaffReferralCode('NV029', new Set()), 'TTNV029');
  assert.equal(edgeAuth.generateUniqueStaffReferralCode('nv029', new Set(['ttnv029'])), 'TTNV0292');
  assert.equal(edgeAuth.generateUniqueStaffReferralCode('NV029', new Set(['TTNV029', 'TTNV0292'])), 'TTNV0293');
  assert.equal(edgeAuth.generateUniqueStaffReferralCode('', new Set()), '');

  // resolveStaffCodeAssignments with referralCodeSource === 'ma_gioi_thieu_tab'
  const resolved = edgeAuth.resolveStaffCodeAssignments([
    {
      staffId: 'NV001',
      email: 'founder@timestravel.vn',
      referralCodeSource: 'ma_gioi_thieu_tab',
      staffCode: 'LINH2027',
      referralCodeStatus: 'ACTIVE',
      active: true
    },
    {
      staffId: 'NV015',
      email: 'sales15@timestravel.vn',
      referralCodeSource: 'ma_gioi_thieu_tab',
      referralCode: 'VIP99',
      referralCodeStatus: 'ĐANG DÙNG',
      active: true
    },
    {
      staffId: 'NV016',
      email: 'haianh@timestravel.vn',
      referralCodeSource: 'ma_gioi_thieu_tab',
      staffCode: 'HAIANH2027',
      active: true
    },
    {
      // Empty code on MÃ GIỚI THIỆU -> MUST return '' (NEVER derive 7-char SALES17 from email!)
      staffId: 'NV017',
      email: 'sales17000@timestravel.vn',
      referralCodeSource: 'ma_gioi_thieu_tab',
      staffCode: '',
      referralCodeStatus: 'CHỜ CẤP',
      active: true
    },
    {
      // Locked code on MÃ GIỚI THIỆU -> MUST return '' (NEVER derive from email!)
      staffId: 'NV018',
      email: 'sales18000@timestravel.vn',
      referralCodeSource: 'ma_gioi_thieu_tab',
      staffCode: 'SALES18',
      referralCodeStatus: 'LOCKED_BY_STATUS',
      active: true
    }
  ]);

  assert.equal(resolved[0].staffCode, 'LINH2027');
  assert.deepEqual(resolved[0].staffCodeAliases, ['LINH2027']);
  assert.equal(resolved[1].staffCode, 'VIP99');
  assert.equal(resolved[2].staffCode, 'HAIANH2027');
  assert.equal(resolved[3].staffCode, '', 'Empty MGT code must NOT fallback to 7-char email derivation');
  assert.equal(resolved[3].needsExplicitCode7, false);
  assert.equal(resolved[4].staffCode, '', 'Locked MGT code must NOT fallback to 7-char email derivation');
});

test('v6.11.56 [TC02] parseMaGioiThieuSheetValues: 22+ current codes, arbitrary lengths, duplicates, invalid format & inactive/locked blocks', async () => {
  const opsStaff = await importEsm('functions', 'api', 'ops-staff.js');

  assert.equal(opsStaff.MA_GIOI_THIEU_TAB_GID, '2026123017');
  assert.equal(opsStaff.MA_GIOI_THIEU_TAB_NAME, 'MÃ GIỚI THIỆU');

  // 2a. Clean active sheet (22 base + NV021/NV022/NV023/NV024 = 24 active rows)
  const parsedCurrent = opsStaff.parseMaGioiThieuSheetValues([...MGT_HEADER_ROWS, ...CURRENT_22_ACTIVE_STAFF_CODES]);
  assert.equal(parsedCurrent.headerRowNumber, 3);
  assert.equal(parsedCurrent.activeCount, 24);
  assert.equal(parsedCurrent.activeByStaffId.get('NV021')?.activeCode, 'TRANGHN');
  assert.equal(parsedCurrent.activeByStaffId.get('NV022')?.activeCode, 'SALES1T');
  assert.equal(parsedCurrent.activeByStaffId.get('NV023')?.activeCode, 'TTNV023');
  assert.equal(parsedCurrent.activeByStaffId.get('NV024')?.activeCode, 'SALES18');
  assert.deepEqual(parsedCurrent.duplicateCodes, []);
  assert.deepEqual(parsedCurrent.duplicateStaffIds, []);

  // 2b. Validation matrix: arbitrary lengths + duplicates + invalid format + inactive staff (E & PQ) + locked statuses
  const validationRows = [
    ...MGT_HEADER_ROWS,
    ['NV001', 'Mai Khánh Linh', 'linh2027', 'TRỤ SỞ', 'ĐANG LÀM', 'ĐANG DÙNG', '', ''],
    ['NV002', 'Phạm Quang Huy', 'VIP99', 'TRỤ SỞ', 'ĐANG LÀM', 'BẬT', '', ''],
    ['NV003', 'Hải Anh', 'HAIANH2027', 'PHÚ THỌ', 'ĐANG LÀM', 'HOẠT ĐỘNG', '', ''],
    ['NV004', 'Sales Active', 'TT04', 'PHÚ THỌ', 'ĐANG LÀM', 'ACTIVE', '', ''],
    // Duplicate staffId (NV010 appears twice -> BOTH blocked)
    ['NV010', 'Chính HN', 'CHINHHN1', 'HÀ NỘI', 'ĐANG LÀM', 'ĐANG DÙNG', '', ''],
    ['NV010', 'Chính HN Dup', 'CHINHHN2', 'HÀ NỘI', 'ĐANG LÀM', 'ĐANG DÙNG', '', ''],
    // Duplicate referralCode (DUPCODE shared by NV011 & NV012 -> BOTH blocked)
    ['NV011', 'Sales 11', 'DUPCODE', 'ĐÀ NẴNG', 'ĐANG LÀM', 'ĐANG DÙNG', '', ''],
    ['NV012', 'Sales 12', 'dupcode', 'ĐÀ NẴNG', 'ĐANG LÀM', 'ĐANG DÙNG', '', ''],
    // Invalid format
    ['NV013', 'Sales 13', 'BAD-CODE!', 'HÀ NỘI', 'ĐANG LÀM', 'ĐANG DÙNG', '', ''],
    ['NV014', 'Sales 14', 'X', 'HÀ NỘI', 'ĐANG LÀM', 'ĐANG DÙNG', '', ''],
    // Inactive staff via Col E
    ['NV015', 'Sales 15', 'SALES15', 'HCM', 'TẠM NGHỈ', 'ĐANG DÙNG', '', ''],
    ['NV016', 'Sales 16', 'SALES16', 'HCM', 'ĐÃ NGHỈ', 'ĐANG DÙNG', '', ''],
    // Inactive staff via PHÂN QUYỀN cross-check (Col E stale "ĐANG LÀM", PQ says TẠM NGHỈ / ĐÃ NGHỈ)
    ['NV017', 'Sales 17', 'SALES17', 'PT', 'ĐANG LÀM', 'ĐANG DÙNG', '', ''],
    ['NV027', 'Cựu NV 27', 'OLDNV27', 'HN', 'ĐANG LÀM', 'ĐANG DÙNG', '', ''],
    // Locked by Col F status tokens (TẠM KHÓA, KHÓA, CHỜ CẤP, CẦN KIỂM, empty)
    ['NV018', 'Sales 18', 'LOCK18', 'ĐN', 'ĐANG LÀM', 'TẠM KHÓA', '', ''],
    ['NV019', 'Sales 19', 'LOCK19', 'HN', 'ĐANG LÀM', 'KHÓA', '', ''],
    ['NV020', 'Sales 20', '', 'HCM', 'ĐANG LÀM', 'CHỜ CẤP', '', ''],
    ['NV025', 'Sales 25', 'CHK25', 'HCM', 'ĐANG LÀM', 'CẦN KIỂM', '', ''],
    ['NV026', 'Sales 26', 'EMPTY26', 'HCM', 'ĐANG LÀM', '', '', '']
  ];

  const pqRowsMock = [
    { staffId: 'NV017', status: 'TẠM NGHỈ', isPaused: true, isWorking: false },
    { staffId: 'NV027', status: 'ĐÃ NGHỈ', isDeparted: true, isWorking: false }
  ];

  const res = opsStaff.parseMaGioiThieuSheetValues(validationRows, pqRowsMock);
  assert.equal(res.activeCount, 4);
  assert.equal(res.activeByStaffId.get('NV001')?.activeCode, 'LINH2027');
  assert.equal(res.activeByStaffId.get('NV002')?.activeCode, 'VIP99');
  assert.equal(res.activeByStaffId.get('NV003')?.activeCode, 'HAIANH2027');
  assert.equal(res.activeByStaffId.get('NV004')?.activeCode, 'TT04');

  // Duplicate staffId blocked on BOTH rows
  const nv010Rows = res.rows.filter((r) => r.staffId === 'NV010');
  assert.equal(nv010Rows.length, 2);
  assert.equal(nv010Rows.every((r) => !r.isActive && r.activeCode === '' && r.reasons.includes('DUPLICATE_STAFF_ID')), true);
  assert.deepEqual(res.duplicateStaffIds, ['NV010']);

  // Duplicate referral code blocked on BOTH rows
  const dupCodeRows = res.rows.filter((r) => r.staffId === 'NV011' || r.staffId === 'NV012');
  assert.equal(dupCodeRows.every((r) => !r.isActive && r.activeCode === '' && r.reasons.includes('DUPLICATE_REFERRAL_CODE')), true);
  assert.deepEqual(res.duplicateCodes, ['DUPCODE']);

  // Invalid format
  assert.equal(res.byStaffId.get('NV013')?.reasons.includes('INVALID_CODE_FORMAT'), true);
  assert.equal(res.byStaffId.get('NV013')?.activeCode, '');
  assert.equal(res.byStaffId.get('NV014')?.reasons.includes('INVALID_CODE_FORMAT'), true);
  assert.equal(res.byStaffId.get('NV014')?.activeCode, '');

  // Inactive staff (both Col E and PHÂN QUYỀN cross-check)
  for (const sid of ['NV015', 'NV016', 'NV017', 'NV027']) {
    const rec = res.byStaffId.get(sid);
    assert.equal(rec.isActive, false, `${sid} must be blocked`);
    assert.equal(rec.activeCode, '', `${sid} activeCode must be empty`);
    assert.equal(rec.reasons.includes('LOCKED_INACTIVE_STAFF'), true, `${sid} must have LOCKED_INACTIVE_STAFF`);
  }

  // Locked by Col F status
  for (const sid of ['NV018', 'NV019', 'NV020', 'NV025', 'NV026']) {
    const rec = res.byStaffId.get(sid);
    assert.equal(rec.isActive, false, `${sid} must be locked by Col F`);
    assert.equal(rec.activeCode, '', `${sid} activeCode must be empty`);
    assert.equal(rec.reasons.includes('LOCKED_BY_STATUS'), true, `${sid} must have LOCKED_BY_STATUS`);
  }
  assert.equal(res.inactiveLockedCount, 9);
});

test('v6.11.56 [TC03] handleSyncPhanQuyen75 single-source E2E: ignores Col AB, NV022 no auto-CTV perm, revokes old codes & 0 touches to historical collections', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const opsStaff = await importEsm('functions', 'api', 'ops-staff.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const platform = createMockPlatform(edgeAuth);
  const env = {
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: RSA.pem,
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn'
  };

  platform.setDoc('ops_system_config/runtime', { activeDataEnv: 'pilot', phanQuyenLiveSyncApproved: false });
  platform.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', phanQuyenLiveSyncApproved: false });
  platform.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    staffId: 'NV001',
    staffRole: 'founder',
    active: true,
    permissions: { ops_access: true, ops_staff_view: true }
  });
  platform.setDoc('portal_private/directory', { json: JSON.stringify({ companyName: 'TIMES TRAVEL', staff: [] }) });

  // Pre-seed old active codes in portal_staff_codes (to verify revocation when changed/locked/departed)
  platform.setDoc('portal_staff_codes/BOOKTIM', {
    code: 'BOOKTIM', canonicalCode: 'BOOKTIM', staffId: 'NV001', email: 'founder@timestravel.vn',
    active: true, status: 'ACTIVE', source: 'ma_gioi_thieu_tab'
  });
  platform.setDoc('portal_staff_codes/OLDNV23', {
    code: 'OLDNV23', canonicalCode: 'OLDNV23', staffId: 'NV023', email: 'nv023@timestravel.vn',
    active: true, status: 'ACTIVE', source: 'ma_gioi_thieu_tab'
  });
  platform.setDoc('portal_staff_codes/OLDNV27', {
    code: 'OLDNV27', canonicalCode: 'OLDNV27', staffId: 'NV027', email: 'old27@timestravel.vn',
    active: true, status: 'ACTIVE', source: 'ma_gioi_thieu_tab'
  });

  // Pre-seed ALL 6 protected historical collections — MUST NEVER BE TOUCHED!
  const historicalFixtures = {
    'portal_ctv_accounts/ctv_hist_01': { uid: 'ctv_hist_01', refCode: 'SALES18', refStaffId: 'NV027', status: 'approved' },
    'ops_customers/cust_hist_01': { id: 'cust_hist_01', assignedStaffId: 'NV027', refCode: 'BOOKTIM' },
    'requests/req_hist_01': { id: 'req_hist_01', staffCode: 'OLDNV23', staffId: 'NV023' },
    'ops_orders/ord_hist_01': { id: 'ord_hist_01', salesStaffId: 'NV027', refCode: 'SALES18', total: 12000000 },
    'portal_ctv_rewards/rew_ctv_01': { id: 'rew_ctv_01', ctvUid: 'ctv_hist_01', amount: 500000 },
    'portal_sales_rewards/rew_sales_01': { id: 'rew_sales_01', staffId: 'NV027', amount: 300000 }
  };
  for (const [k, v] of Object.entries(historicalFixtures)) {
    platform.setDoc(k, v);
  }

  const headerRow = build78HeaderRow(opsSchema);
  const pqSheetValues = [
    [], [], [], headerRow,
    // NV001: Col AB has legacy 'BOOKTIM', MÃ GIỚI THIỆU changes it to 'LINH2027' -> LINH2027 wins, BOOKTIM revoked!
    make78Row(opsSchema, {
      A: 'Quản trị', B: 'Mai Khánh Linh', C: 'Founder&Dos', E: 'ĐANG LÀM',
      T: 'NV001', U: 'Mai Khánh Linh', V: 'TRỤ SỞ', W: 'founder@timestravel.vn',
      Y: 'Quản trị tối cao', Z: 'Toàn công ty', AB: 'BOOKTIM', AK: 'NV001',
      F: 'TRUE', S: 'TRUE'
    }),
    // NV021: TRANGHN
    make78Row(opsSchema, {
      A: 'Kinh doanh', B: 'Trang HN', C: 'Sales Manager', E: 'ĐANG LÀM',
      T: 'NV021', U: 'Trang HN', V: 'HÀ NỘI', W: 'smhn@timestravel.vn',
      Y: 'Quản lý Sales', Z: 'Văn phòng', AB: 'IGNORED', AK: 'NV021',
      F: 'TRUE', S: 'TRUE'
    }),
    // NV022: SALES1T — Col M (CTV group) & AY (approve_ctv) are FALSE -> MUST NOT auto-grant CTV permissions!
    make78Row(opsSchema, {
      A: 'Kinh doanh', B: 'Sales 22', C: 'Sales', E: 'ĐANG LÀM',
      T: 'NV022', U: 'Sales 22', V: 'PHÚ THỌ', W: 'sales22@timestravel.vn',
      Y: 'Sales', Z: 'Cá nhân', AB: 'WRONG22', AK: 'NV022',
      F: 'TRUE', M: 'FALSE', AY: 'FALSE', BA: 'FALSE', S: 'TRUE'
    }),
    // NV023: TTNV023 (replaces OLDNV23)
    make78Row(opsSchema, {
      A: 'Kinh doanh', B: 'Nhân sự 23', C: 'Sales', E: 'ĐANG LÀM',
      T: 'NV023', U: 'Nhân sự 23', V: 'ĐÀ NẴNG', W: 'nv023@timestravel.vn',
      Y: 'Sales', Z: 'Cá nhân', AB: 'LEGACY2', AK: 'NV023',
      F: 'TRUE', S: 'TRUE'
    }),
    // NV024: SALES18 (active Thu Hiền) — ignores departed NV027's Col AB='SALES18' without mutating history
    make78Row(opsSchema, {
      A: 'Kinh doanh', B: 'Nguyễn Thị Thu Hiền', C: 'Sales', E: 'ĐANG LÀM',
      T: 'NV024', U: 'Nguyễn Thị Thu Hiền', V: 'HÀ NỘI', W: 'sales18@timestravel.vn',
      Y: 'Sales', Z: 'Cá nhân', AB: 'WRONG24', AK: 'NV024',
      F: 'TRUE', S: 'TRUE'
    }),
    // NV027: ĐÃ NGHỈ — Col AB still has old 'SALES18' -> 100% ignored, code revoked, 0 history touched
    make78Row(opsSchema, {
      A: 'Kinh doanh', B: 'Cựu NV 27', C: 'Sales', E: 'ĐÃ NGHỈ',
      T: 'NV027', U: 'Cựu NV 27', V: 'HÀ NỘI', W: 'old27@timestravel.vn',
      Y: 'Sales', Z: 'Cá nhân', AB: 'SALES18', AK: 'HIST:NV027:27',
      F: 'FALSE', S: 'FALSE'
    })
  ];

  const mgtValues = [
    ...MGT_HEADER_ROWS,
    ['NV001', 'Mai Khánh Linh', 'LINH2027', 'TRỤ SỞ', 'ĐANG LÀM', 'ĐANG DÙNG', 'HỢP LỆ', 'Đổi từ BOOKTIM'],
    ['NV021', 'Trang HN', 'TRANGHN', 'HÀ NỘI', 'ĐANG LÀM', 'ĐANG DÙNG', 'HỢP LỆ', ''],
    ['NV022', 'Sales 22', 'SALES1T', 'PHÚ THỌ', 'ĐANG LÀM', 'ĐANG DÙNG', 'HỢP LỆ', ''],
    ['NV023', 'Nhân sự 23', 'TTNV023', 'ĐÀ NẴNG', 'ĐANG LÀM', 'ĐANG DÙNG', 'HỢP LỆ', 'Tự động cấp theo ID'],
    ['NV024', 'Nguyễn Thị Thu Hiền', 'SALES18', 'HÀ NỘI', 'ĐANG LÀM', 'ĐANG DÙNG', 'HỢP LỆ', ''],
    ['NV027', 'Cựu NV 27', 'OLDNV27', 'HÀ NỘI', 'ĐÃ NGHỈ', 'TẠM KHÓA', 'KHÓA DO NV NGHỈ', '']
  ];

  const token = await mintJwt(edgeAuth, { uid: 'uid-founder', email: 'founder@timestravel.vn' });
  const req = new Request('https://ctv.timestravel.vn/api/ops-staff', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://ctv.timestravel.vn',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({
      action: 'sync_phan_quyen_75',
      targetEnv: 'pilot',
      sheetValues: pqSheetValues,
      maGioiThieuValues: mgtValues
    })
  });

  const resp = await opsStaff.onRequestPost({ request: req, env, fetcher: platform.fetcher });
  assert.equal(resp.status, 200);
  const data = await resp.json();
  assert.equal(data.ok, true);

  // Verify referralSync summary stats
  assert.ok(data.referralSync, 'Response must include referralSync summary');
  assert.equal(data.referralSync.source, 'ma_gioi_thieu_tab');
  assert.equal(data.referralSync.activeCount, 5);
  assert.equal(data.referralSync.revokedCount, 3); // BOOKTIM, OLDNV23, OLDNV27
  assert.deepEqual(data.referralSync.duplicateCodes, []);
  assert.deepEqual(data.referralSync.duplicateStaffIds, []);
  assert.equal(data.referralSync.inactiveLockedCount, 1);

  // Verify ops_staff_profiles & portal_admins got EXACT MÃ GIỚI THIỆU values (ignoring Col AB)
  assert.equal(platform.getDoc('ops_staff_profiles/NV001')?.referralCode, 'LINH2027');
  assert.equal(platform.getDoc('ops_staff_profiles/NV001')?.referralCodeSource, 'ma_gioi_thieu_tab');
  assert.equal(platform.getDoc('portal_admins/founder@timestravel.vn')?.staffCode, 'LINH2027');
  assert.deepEqual(platform.getDoc('portal_admins/founder@timestravel.vn')?.staffCodeAliases, ['LINH2027']);

  assert.equal(platform.getDoc('ops_staff_profiles/NV021')?.referralCode, 'TRANGHN');
  assert.equal(platform.getDoc('ops_staff_profiles/NV023')?.referralCode, 'TTNV023');
  assert.equal(platform.getDoc('ops_staff_profiles/NV024')?.referralCode, 'SALES18');
  assert.equal(platform.getDoc('ops_staff_profiles/NV027')?.referralCode, '', 'Departed NV027 must have empty active referralCode');

  // NV022: SALES1T active code, MUST NOT auto-grant CTV permissions!
  const nv022Admin = platform.getDoc('portal_admins/sales22@timestravel.vn');
  assert.equal(nv022Admin?.staffCode, 'SALES1T');
  assert.equal(nv022Admin?.referralCode, 'SALES1T');
  assert.equal(nv022Admin?.referralCodeSource, 'ma_gioi_thieu_tab');
  assert.equal(nv022Admin?.permissions?.approve_ctv, false, 'NV022 must NOT auto-receive approve_ctv');
  assert.equal(nv022Admin?.permissions?.canApproveCtvAssignSales, false, 'NV022 must NOT auto-receive canApproveCtvAssignSales');
  assert.equal(nv022Admin?.perm_approve_ctv, false);

  // Verify portal_staff_codes active upserts
  const linhCode = platform.getDoc('portal_staff_codes/LINH2027');
  assert.equal(linhCode?.active, true);
  assert.equal(linhCode?.status, 'ACTIVE');
  assert.equal(linhCode?.staffId, 'NV001');
  assert.equal(linhCode?.canonicalCode, 'LINH2027');
  assert.equal(linhCode?.source, 'ma_gioi_thieu_tab');

  const nv24Code = platform.getDoc('portal_staff_codes/SALES18');
  assert.equal(nv24Code?.active, true);
  assert.equal(nv24Code?.staffId, 'NV024');
  assert.equal(nv24Code?.email, 'sales18@timestravel.vn');

  // Verify old codes were revoked cleanly in portal_staff_codes
  const revokedBooktim = platform.getDoc('portal_staff_codes/BOOKTIM');
  assert.equal(revokedBooktim?.active, false);
  assert.equal(revokedBooktim?.status, 'REVOKED');
  assert.equal(revokedBooktim?.revokedReason, 'CODE_CHANGED_OR_LOCKED_IN_SHEET');
  assert.equal(revokedBooktim?.replacedByCode, 'LINH2027');

  const revokedOld23 = platform.getDoc('portal_staff_codes/OLDNV23');
  assert.equal(revokedOld23?.active, false);
  assert.equal(revokedOld23?.status, 'REVOKED');
  assert.equal(revokedOld23?.replacedByCode, 'TTNV023');

  const revokedOld27 = platform.getDoc('portal_staff_codes/OLDNV27');
  assert.equal(revokedOld27?.active, false);
  assert.equal(revokedOld27?.status, 'REVOKED');
  assert.equal(revokedOld27?.replacedByCode, '');

  // Verify ZERO writes & 100% untouched historical collections
  const protectedPrefixes = [
    'portal_ctv_accounts/',
    'ops_customers/',
    'requests/',
    'ops_orders/',
    'portal_ctv_rewards/',
    'portal_sales_rewards/'
  ];
  const badWrites = platform.writeLog.filter((w) => protectedPrefixes.some((p) => w.rel.startsWith(p)));
  assert.deepEqual(badWrites, [], 'MUST NEVER write to any historical CTV/customer/order/reward collection');
  for (const [k, expected] of Object.entries(historicalFixtures)) {
    assert.deepEqual(platform.getDoc(k), expected, `Historical doc ${k} must stay 100% untouched`);
  }
});

test('v6.11.56 [TC04] Sheets API 3-tab values:batchGet (PHÂN QUYỀN + THÔNG TIN + MÃ GIỚI THIỆU) & handover accepts 2..32 alnum codes', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const opsStaff = await importEsm('functions', 'api', 'ops-staff.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const headerRow = build78HeaderRow(opsSchema);
  const pqRow = make78Row(opsSchema, {
    A: 'Quản trị', B: 'Mai Khánh Linh', C: 'Founder&Dos', E: 'ĐANG LÀM',
    T: 'NV001', U: 'Mai Khánh Linh', V: 'TRỤ SỞ', W: 'founder@timestravel.vn',
    Y: 'Quản trị tối cao', Z: 'Toàn công ty', AK: 'NV001', F: 'TRUE', S: 'TRUE'
  });

  const platform = createMockPlatform(edgeAuth, {
    sheetsMeta: {
      sheets: [
        { properties: { title: 'THÔNG TIN', sheetId: 0 } },
        { properties: { title: 'PHÂN QUYỀN', sheetId: 1852391504 } },
        { properties: { title: 'MÃ GIỚI THIỆU', sheetId: 2026123017 } }
      ]
    },
    batchGetValueRanges: [
      { values: [[], [], [], headerRow, pqRow] },
      { values: [['STT', 'HỌ VÀ TÊN', 'CHỨC VỤ', 'SĐT'], ['1', 'Mai Khánh Linh', 'Founder', '0901234567']] },
      { values: [...MGT_HEADER_ROWS, ['NV001', 'Mai Khánh Linh', 'HAIANH2027', 'TRỤ SỞ', 'ĐANG LÀM', 'ĐANG DÙNG', 'HỢP LỆ', '']] }
    ]
  });

  const env = {
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: RSA.pem,
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn'
  };
  platform.setDoc('ops_system_config/runtime', { activeDataEnv: 'pilot' });
  platform.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  platform.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn', staffId: 'NV001', staffRole: 'founder', active: true,
    permissions: { ops_access: true, ops_staff_view: true }
  });
  platform.setDoc('ops_staff_profiles/NV001', { staffId: 'NV001', fullName: 'Mai Khánh Linh', referralCode: 'HAIANH2027' });
  platform.setDoc('ops_staff_profiles/NV002', { staffId: 'NV002', fullName: 'Phạm Quang Huy', referralCode: '' });

  const token = await mintJwt(edgeAuth, { uid: 'uid-founder', email: 'founder@timestravel.vn' });

  // 4a. Sheets API batchGet reads all 3 tabs
  const syncReq = new Request('https://ctv.timestravel.vn/api/ops-staff', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://ctv.timestravel.vn', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ action: 'sync_phan_quyen_75', targetEnv: 'pilot' })
  });
  const syncRes = await opsStaff.onRequestPost({ request: syncReq, env, fetcher: platform.fetcher });
  assert.equal(syncRes.status, 200);
  const syncJson = await syncRes.json();
  assert.equal(syncJson.ok, true);
  assert.equal(syncJson.referralSync?.activeCount, 1);
  assert.equal(platform.getDoc('portal_staff_codes/HAIANH2027')?.staffId, 'NV001');
  const batchUrl = platform.sheetsRequests.find((u) => u.includes('/values:batchGet')) || '';
  assert.match(decodeURIComponent(batchUrl), /MÃ GIỚI THIỆU.*A1:H250/, 'values:batchGet must include MÃ GIỚI THIỆU tab');

  // 4b. handleHandoverReferralCode accepts arbitrary 2..32 alnum code (VIP99, LINH2027) and rejects invalid format
  const handoverReq = new Request('https://ctv.timestravel.vn/api/ops-staff', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://ctv.timestravel.vn', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      action: 'handover_referral_code',
      dataEnv: 'pilot',
      fromStaffId: 'NV001',
      toStaffId: 'NV002',
      referralCode: 'VIP99'
    })
  });
  const hoRes = await opsStaff.onRequestPost({ request: handoverReq, env, fetcher: platform.fetcher });
  assert.equal(hoRes.status, 200);
  const hoJson = await hoRes.json();
  assert.equal(hoJson.ok, true);
  assert.equal(hoJson.referralCode, 'VIP99');
  assert.equal(platform.getDoc('ops_staff_profiles/NV002')?.referralCode, 'VIP99');

  const badHoReq = new Request('https://ctv.timestravel.vn/api/ops-staff', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://ctv.timestravel.vn', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      action: 'handover_referral_code',
      dataEnv: 'pilot',
      fromStaffId: 'NV001',
      toStaffId: 'NV002',
      referralCode: 'BAD CODE!'
    })
  });
  const badHoRes = await opsStaff.onRequestPost({ request: badHoReq, env, fetcher: platform.fetcher });
  assert.equal(badHoRes.status, 400);
});

test('v6.11.56 [TC05] GAS scripts/gas_phan_quyen_75_autosync.gs: watched MÃ GIỚI THIỆU, Rule #8 lock isolation, auto-issue NV029->TTNV029 & collision avoidance', () => {
  const gsSrc = readRepo('scripts/gas_phan_quyen_75_autosync.gs');

  // Syntax & Rule #8 checks
  assert.doesNotThrow(() => new vm.Script(gsSrc), 'GAS file must have valid JS syntax');
  assert.match(gsSrc, /'MÃ GIỚI THIỆU'\s*:\s*true/, 'PQ75_WATCHED_TABS must include MÃ GIỚI THIỆU');
  assert.equal(/getScriptLock\s*\(/.test(gsSrc), false, 'Rule #8: MUST NEVER call LockService.getScriptLock()');
  assert.match(gsSrc, /tryLock\s*\(\s*25000\s*\)/, 'Rule #8: Must use tryLock(25000)');
  assert.match(gsSrc, /15\s*\*\s*1000/, 'Rule #8: Must keep 15s debounce');
  assert.match(gsSrc, /60\s*\*\s*1000/, 'Rule #8: Must keep 60s retry');
  assert.match(gsSrc, /function\s+pq75EnsureNewStaffInMaGioiThieu_\s*\(/, 'Must define pq75EnsureNewStaffInMaGioiThieu_');

  // Build VM sandbox with PHÂN QUYỀN + MÃ GIỚI THIỆU sheets
  const pqHeader = new Array(78).fill('');
  pqHeader[1] = 'NHÂN VIÊN / MÃ NV';
  pqHeader[4] = 'TRẠNG THÁI';
  pqHeader[19] = 'MÃ NV';
  pqHeader[35] = 'ĐỒNG BỘ WEB LÚC';
  pqHeader[36] = 'KHÓA ỔN ĐỊNH';

  const makePqRow = (sid, name, status, stableKey = sid) => {
    const r = new Array(78).fill('');
    r[1] = name;
    r[4] = status;
    r[19] = sid;
    r[36] = stableKey;
    return r;
  };

  const pqGrid = [
    [], [], [], pqHeader,
    makePqRow('NV001', 'Mai Khánh Linh', 'ĐANG LÀM'),
    makePqRow('NV029', 'Nhân Sự Mới 29', 'ĐANG LÀM'),
    makePqRow('NV030', 'Nhân Sự Mới 30', 'ĐANG LÀM'),
    makePqRow('NV031', 'Nhân Sự Tạm Nghỉ', 'TẠM NGHỈ'),
    makePqRow('NV032', 'Nhân Sự Đã Nghỉ', 'ĐÃ NGHỈ', 'HIST:NV032:32')
  ];

  // MÃ GIỚI THIỆU already has NV001 (existing row 4) AND NV028 occupying code TTNV030 (to test collision -> TTNV0302!)
  const mgtGrid = [
    ['BẢNG MÃ GIỚI THIỆU', '', '', '', '', '', '', ''],
    ['', '', '', '', '', '', '', ''],
    ['MÃ NV', 'HỌ TÊN', 'MÃ GIỚI THIỆU', 'VĂN PHÒNG', 'TRẠNG THÁI NV', 'TRẠNG THÁI MÃ', 'KIỂM TRA', 'GHI CHÚ'],
    ['NV001', 'Mai Khánh Linh', 'LINH2027', 'TRỤ SỞ', 'ĐANG LÀM', 'ĐANG DÙNG', 'HỢP LỆ', 'Founder'],
    ['NV028', 'Đã Có Mã Trùng', 'TTNV030', 'TRỤ SỞ', 'ĐANG LÀM', 'ĐANG DÙNG', 'HỢP LỆ', 'Giả lập trùng']
  ];
  const row4Formulas = [
    '',
    '=IF(A4="","",INDEX(\'PHÂN QUYỀN\'!$U$4:$U$200,MATCH(A4,\'PHÂN QUYỀN\'!$T$4:$T$200,0)))',
    '',
    '=IF(A4="","",INDEX(\'PHÂN QUYỀN\'!$V$4:$V$200,MATCH(A4,\'PHÂN QUYỀN\'!$T$4:$T$200,0)))',
    '=IF(A4="","",INDEX(\'PHÂN QUYỀN\'!$E$4:$E$200,MATCH(A4,\'PHÂN QUYỀN\'!$T$4:$T$200,0)))',
    '',
    '=IF(A4="","",IF(COUNTIF($C$4:$C$250,C4)>1,"TRÙNG","HỢP LỆ"))',
    ''
  ];

  const mgtWrites = [];
  const fetchCalls = [];
  const pqSheet = {
    getName: () => 'PHÂN QUYỀN',
    getLastRow: () => pqGrid.length,
    getLastColumn: () => 78,
    getMaxColumns: () => 78,
    getProtections: () => [],
    getRange: (r, c, nr = 1, nc = 1) => ({
      getValues: () => {
        const out = [];
        for (let i = 0; i < nr; i += 1) {
          const src = pqGrid[r - 1 + i] || new Array(78).fill('');
          out.push(src.slice(c - 1, c - 1 + nc));
        }
        return out;
      },
      setValue: () => {},
      setValues: () => {}
    })
  };
  const mgtSheet = {
    getName: () => 'MÃ GIỚI THIỆU',
    getLastRow: () => mgtGrid.length,
    getLastColumn: () => 8,
    getMaxColumns: () => 8,
    getProtections: () => [],
    getRange: (r, c, nr = 1, nc = 1) => ({
      getValues: () => {
        const out = [];
        for (let i = 0; i < nr; i += 1) {
          const src = mgtGrid[r - 1 + i] || new Array(8).fill('');
          out.push(src.slice(c - 1, c - 1 + nc));
        }
        return out;
      },
      getFormulas: () => (r === 4 ? [row4Formulas.slice(c - 1, c - 1 + nc)] : [new Array(nc).fill('')]),
      setValues: (vals) => {
        mgtWrites.push({ row: r, col: c, vals });
        for (let i = 0; i < vals.length; i += 1) {
          mgtGrid[r - 1 + i] = vals[i].slice();
        }
      }
    })
  };

  const propsStore = { TT_BRIDGE_HMAC_SECRET: 'test-secret-v56' };
  const sandbox = {
    Date, Math, Number, String, JSON, Error, Object, Array, RegExp, Boolean,
    Logger: { log: () => {} },
    Utilities: { formatDate: () => '30/12/2026 09:00' },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (Object.prototype.hasOwnProperty.call(propsStore, k) ? propsStore[k] : null),
        setProperty: (k, v) => { propsStore[k] = String(v); },
        deleteProperty: (k) => { delete propsStore[k]; }
      })
    },
    SpreadsheetApp: {
      ProtectionType: { SHEET: 'SHEET', RANGE: 'RANGE' },
      getActiveSpreadsheet: () => ({
        getId: () => '1juM5OYRNt3qdn-octltaa4UtN1662DtBv_aOslxO7R0',
        getSheetByName: (name) => {
          if (name === 'PHÂN QUYỀN') return pqSheet;
          if (name === 'MÃ GIỚI THIỆU') return mgtSheet;
          return null;
        }
      }),
      flush: () => {}
    },
    UrlFetchApp: {
      fetch: (url, opts) => {
        const payload = JSON.parse(opts.payload || '{}');
        fetchCalls.push({ url, payload });
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({ ok: true, syncedAdmins: 3 })
        };
      }
    }
  };

  vm.createContext(sandbox);
  vm.runInContext(gsSrc, sandbox);

  // Fast pre-filter accepts edits on MÃ GIỚI THIỆU col C (3) & col F (6)
  const mkMgtEdit = (col) => ({ range: { getSheet: () => ({ getName: () => 'MÃ GIỚI THIỆU' }), getColumn: () => col, getNumColumns: () => 1 } });
  assert.equal(sandbox.pq75FastPreFilter_(mkMgtEdit(3)), true, 'Edit on MÃ GIỚI THIỆU Col C must trigger sync');
  assert.equal(sandbox.pq75FastPreFilter_(mkMgtEdit(6)), true, 'Edit on MÃ GIỚI THIỆU Col F must trigger sync');

  // Execute syncPhanQuyen75ToLiveWebNow
  sandbox.syncPhanQuyen75ToLiveWebNow();

  // Existing rows 4 & 5 (NV001 & NV028) MUST NOT be overwritten
  assert.equal(mgtGrid[3][0], 'NV001');
  assert.equal(mgtGrid[3][2], 'LINH2027');
  assert.equal(mgtGrid[4][0], 'NV028');
  assert.equal(mgtGrid[4][2], 'TTNV030');

  // New active staff NV029 & NV030 appended at rows 6 & 7; inactive NV031 & NV032 skipped!
  assert.equal(mgtWrites.length, 2, 'Only active missing staff NV029 & NV030 should be appended');
  assert.equal(mgtGrid[5][0], 'NV029');
  assert.equal(mgtGrid[5][2], 'TTNV029');
  assert.equal(mgtGrid[5][5], 'ĐANG DÙNG');
  assert.equal(mgtGrid[5][7], 'Tự động cấp theo ID');
  assert.match(mgtGrid[5][1], /MATCH\(A6,'PHÂN QUYỀN'!\$T\$4:\$T\$200,0\)/, 'Row 4 formula must adapt relative A4->A6 while keeping $T$4:$T$200');
  assert.match(mgtGrid[5][6], /COUNTIF\(\$C\$4:\$C\$250,C6\)/, 'Check formula must adapt C4->C6 while keeping $C$4:$C$250');

  assert.equal(mgtGrid[6][0], 'NV030');
  assert.equal(mgtGrid[6][2], 'TTNV0302', 'Must avoid collision with existing TTNV030 by appending suffix 2');
  assert.equal(mgtGrid.some((r) => r && (r[0] === 'NV031' || r[0] === 'NV032')), false, 'MUST NOT issue codes for TẠM NGHỈ or ĐÃ NGHỈ');

  // Verify payload sent to live web includes maGioiThieuValues
  const syncCall = fetchCalls.find((c) => c.payload && c.payload.action === 'sync_phan_quyen_75');
  assert.ok(syncCall, 'Must POST sync_phan_quyen_75');
  assert.equal(syncCall.url, 'https://ctv.timestravel.vn/api/ops-staff');
  assert.ok(Array.isArray(syncCall.payload.maGioiThieuValues), 'Payload must include maGioiThieuValues');
  assert.equal(syncCall.payload.maGioiThieuValues.some((r) => r[0] === 'NV029' && r[2] === 'TTNV029'), true);
});

test('v6.11.56 [TC06] Hygiene Guard: 0 Unicode Emoji & 0 External CDN in all owned files', () => {
  const emojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /https?:\/\/(?:cdn\.|fonts\.googleapis\.com|fonts\.gstatic\.com|unpkg\.com|jsdelivr\.net|cdnjs\.cloudflare\.com)/i;

  const ownedFiles = [
    'functions/_lib/edgeAuth.js',
    'functions/api/ops-staff.js',
    'scripts/gas_phan_quyen_75_autosync.gs',
    'tests/v61156_referral_sheet_sync.test.cjs'
  ];

  for (const rel of ownedFiles) {
    const src = readRepo(rel);
    assert.equal(emojiRe.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(cdnRe.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});
