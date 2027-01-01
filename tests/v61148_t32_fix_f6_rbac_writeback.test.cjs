'use strict';

/**
 * Times Travel CTV v6.11.48 (The 32 — F6 RBAC 2-Way Writeback Hardening)
 * Verifies all 4 security & correctness layers for Web -> Google Sheet PHAN QUYEN writeback:
 *   TC01: Hard-block protected cols BK, BL, R & strict allowlist PHAN_QUYEN_WRITABLE_CHECKBOX_COLS
 *         BEFORE Layer 1 (Sheets API) AND Layer 2 (GAS queue & GAS drain)
 *   TC02: 100% formula cell protection (valueRenderOption=FORMULA in Worker, getFormula() in GAS)
 *   TC03: Anti-privilege-escalation sibling guard (J/K/L/M) + Col R never touched + Col S never forced true
 *   TC04: Row matching in Worker & GAS: rescues Row 3 (NV023), skips Row 4 header, skips HIST:* (HIST:NV024:29),
 *         hard-stops before Row 35+ technical reference table, and detects columns dynamically
 *   TC05: GAS vm.Script syntax validation + Zero-Emoji & Zero-Secret hygiene guard
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

function makeRsaPair(kid = 'kid-v61148-f6') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };
  return { pem, pubJwk, kid };
}
const RSA = makeRsaPair();

async function mintJwt(edgeAuth, { uid = 'u-founder', email = 'founder@timestravel.vn', role = 'founder', isSuperAdmin = true } = {}) {
  const nowSec = Math.floor(Date.now() / 1000);
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      user_id: uid,
      email,
      email_verified: true,
      role,
      isSuperAdmin,
      iat: nowSec - 10,
      exp: nowSec + 3600
    },
    RSA.pem,
    { kid: RSA.kid }
  );
}

function colLetterToIndex0(col) {
  let n = 0;
  for (let i = 0; i < col.length; i += 1) {
    n = (n * 26) + (col.charCodeAt(i) - 64);
  }
  return n - 1;
}

function buildStandardHeaderRow() {
  const row = new Array(78).fill('');
  row[0] = 'PHÒNG BAN';
  row[1] = 'NHÂN VIÊN / MÃ NV';
  row[2] = 'CHỨC VỤ';
  row[3] = 'EMAIL ĐĂNG NHẬP';
  row[4] = 'TRẠNG THÁI';
  row[5] = 'ĐĂNG NHẬP';
  row[9] = 'Nội dung / Tour';
  row[10] = 'Giá / Ưu đãi';
  row[11] = 'Quỹ / Commit';
  row[12] = 'CTV / CSKH';
  row[17] = 'AI / Gmail';
  row[18] = 'CHỐT QUYỀN';
  row[19] = 'MÃ NV';
  row[20] = 'HỌ TÊN';
  row[21] = 'VĂN PHÒNG';
  row[22] = 'EMAIL KLV';
  row[36] = 'KHÓA HỒ SƠ';
  return row;
}

function buildRealisticSheetRows() {
  const rows = Array.from({ length: 40 }, () => new Array(78).fill(''));
  rows[0][0] = 'BẢNG PHÂN QUYỀN HỆ THỐNG TIMES TRAVEL';
  rows[1][35] = 'Live OK 29/12/2026';

  // Row 3 (index 2): Rescued staff above Row 4 header (NV023 Do Hai Anh)
  rows[2][1] = 'Đỗ Hải Anh\nNV023 · HÀ NỘI';
  rows[2][4] = 'ĐANG LÀM';
  rows[2][19] = 'NV023';
  rows[2][20] = 'Đỗ Hải Anh';
  rows[2][36] = 'NV023';

  // Row 4 (index 3): Header row
  rows[3] = buildStandardHeaderRow();

  // Row 10 (index 9): Departed historical record HIST:NV024:29 (MUST NEVER match NV024!)
  rows[9][1] = 'HIST:NV024:29 · Lê Thị Bích Mai';
  rows[9][4] = 'ĐÃ NGHỈ';
  rows[9][19] = 'NV024';
  rows[9][20] = 'Lê Thị Bích Mai';
  rows[9][36] = 'HIST:NV024:29';

  // Row 12 (index 11): Departed historical record ONLY (NV099 has no active row)
  rows[11][1] = 'HIST:NV099:12 · Nhân sự cũ';
  rows[11][4] = 'ĐÃ NGHỈ';
  rows[11][19] = 'HIST:NV099:12';
  rows[11][36] = 'HIST:NV099:12';

  // Row 20 (index 19): Active NV024 Nguyen Thi Thu Hien
  rows[19][1] = 'Nguyễn Thị Thu Hiền\nNV024 · HÀ NỘI';
  rows[19][4] = 'ĐANG LÀM';
  rows[19][19] = 'NV024';
  rows[19][20] = 'Nguyễn Thị Thu Hiền';
  rows[19][22] = 'sales18timestravelhn@gmail.com';
  rows[19][36] = 'NV024';

  // Row 35 (index 34): Technical reference table stop header
  rows[34][0] = 'BẢNG QUY ƯỚC PHÂN QUYỀN KỸ THUẬT';
  rows[34][1] = 'MÔ TẢ CỘT';

  // Row 36 (index 35): Example row inside technical table (MUST NEVER be scanned!)
  rows[35][1] = 'Ví dụ NV088';
  rows[35][19] = 'NV088';
  rows[35][36] = 'NV088';

  return rows;
}

function createMockFirestoreAndSheets(edgeAuth, sheetRows, { batchUpdateStatus = 200 } = {}) {
  const docs = new Map();
  const docPrefix = 'projects/timestravelctv/databases/(default)/documents/';
  const sheetsReadUrls = [];
  const batchUpdates = [];

  function setDoc(rel, dataObj) {
    docs.set(rel, { data: structuredClone(dataObj), updateTime: new Date().toISOString() });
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
      return new Response(JSON.stringify({ access_token: 'mock-sa-tok-v61148', expires_in: 3600 }), { status: 200 });
    }
    if (urlStr.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [RSA.pubJwk] }), { status: 200 });
    }
    if (urlStr.includes('/values:batchUpdate')) {
      const parsedBody = JSON.parse(init.body || '{}');
      batchUpdates.push(parsedBody);
      if (batchUpdateStatus !== 200) {
        return new Response(JSON.stringify({ error: { code: batchUpdateStatus, message: 'Protected range' } }), { status: batchUpdateStatus });
      }
      return new Response(JSON.stringify({ totalUpdatedCells: (parsedBody.data || []).length }), { status: 200 });
    }
    if (urlStr.includes('sheets.googleapis.com/v4/spreadsheets/')) {
      sheetsReadUrls.push(urlStr);
      return new Response(JSON.stringify({ values: sheetRows }), { status: 200 });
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
        return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: 'UNMOCKED_URL', url: urlStr }), { status: 404 });
  }

  return { setDoc, getDoc, fetcher, sheetsReadUrls, batchUpdates };
}

function runGasWritebackSandbox({ grid, pendingItems, formulaMap = {} }) {
  const gsSrc = readRepo('scripts/gas_phan_quyen_75_autosync.gs');
  const writes = [];
  const fetchLogs = [];

  const pqSheet = {
    getName: () => 'PHÂN QUYỀN',
    getLastRow: () => grid.length,
    getLastColumn: () => 78,
    getMaxColumns: () => 78,
    getProtections: () => [],
    getRange: (r, c, nr = 1, nc = 1) => ({
      getValues: () => grid.slice(r - 1, r - 1 + nr).map((row) => row.slice(c - 1, c - 1 + nc)),
      getFormula: () => formulaMap[`${r}:${c}`] || '',
      getValue: () => (grid[r - 1] ? grid[r - 1][c - 1] : ''),
      setValue: (val) => {
        writes.push({ row: r, col: c, val });
      }
    })
  };

  const sandbox = {
    Date,
    Math,
    Number,
    String,
    JSON,
    Error,
    Object,
    Array,
    RegExp,
    Boolean,
    Logger: { log: () => {} },
    SpreadsheetApp: {
      ProtectionType: { SHEET: 'SHEET', RANGE: 'RANGE' },
      flush: () => {}
    },
    UrlFetchApp: {
      fetch: (url, opts) => {
        const payload = JSON.parse(opts.payload || '{}');
        fetchLogs.push(payload);
        if (payload.action === 'pull_pending_sheet_writeback') {
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify({ ok: true, items: pendingItems })
          };
        }
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({ ok: true })
        };
      }
    }
  };

  vm.createContext(sandbox);
  vm.runInContext(gsSrc, sandbox);
  const res = sandbox.pq75DrainPendingWebWritebacks_(pqSheet, 'https://ctv.timestravel.vn/api/ops-staff', 'secret-f6');
  return { res, writes, fetchLogs, sandbox, pqSheet };
}

test('v6.11.48 F6 [TC01]: Hard-blocks BK/BL/R and enforces PHAN_QUYEN_WRITABLE_CHECKBOX_COLS BEFORE Layer 1 & Layer 2 GAS', async () => {
  const opsStaff = await importEsm('functions', 'api', 'ops-staff.js');
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  // Verify exact allowlist contract (F..Q, S, AM..BD, BM..BZ — excludes A..E, R, T..AL, BE..BL)
  assert.ok(opsStaff.PHAN_QUYEN_WRITABLE_CHECKBOX_COLS instanceof Set);
  assert.equal(opsStaff.PHAN_QUYEN_WRITABLE_CHECKBOX_COLS.size, 45);
  for (const forbidden of ['A', 'B', 'C', 'D', 'E', 'R', 'T', 'U', 'V', 'W', 'AK', 'AL', 'BE', 'BF', 'BG', 'BH', 'BI', 'BJ', 'BK', 'BL', 'CA']) {
    assert.equal(opsStaff.PHAN_QUYEN_WRITABLE_CHECKBOX_COLS.has(forbidden), false, `Col ${forbidden} MUST NOT be in allowlist`);
  }
  for (const allowed of ['F', 'G', 'J', 'K', 'L', 'M', 'Q', 'S', 'AM', 'AT', 'AU', 'AW', 'AZ', 'BD', 'BM', 'BN', 'BY', 'BZ']) {
    assert.equal(opsStaff.PHAN_QUYEN_WRITABLE_CHECKBOX_COLS.has(allowed), true, `Col ${allowed} MUST be in allowlist`);
  }

  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: RSA.pem,
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn'
  };

  // Case A: Patches containing ONLY BK/BL/R/disallowed -> short-circuits with 0 Sheets API calls & 0 GAS queue writes!
  const sheetRows = buildRealisticSheetRows();
  const mockOnlyProtected = createMockFirestoreAndSheets(edgeAuth, sheetRows);
  const resOnlyProt = await opsStaff.writePhanQuyenRowBackToSheet(env, 'sa-tok', {
    staffId: 'NV024',
    klvEmail: 'sales18timestravelhn@gmail.com',
    cellPatches: { BK: true, BL: true, R: true, A: true, E: true, AL: true, BE: true }
  }, mockOnlyProtected.fetcher);

  assert.equal(resOnlyProt.ok, true);
  assert.equal(resOnlyProt.skipped, true);
  assert.equal(resOnlyProt.reason, 'NO_WRITABLE_CELL_PATCHES');
  assert.deepEqual(resOnlyProt.protectedColsSkipped.sort(), ['BK', 'BL', 'R']);
  assert.equal(mockOnlyProtected.sheetsReadUrls.length, 0, 'Must NOT call Sheets API when only protected/disallowed cols present');
  assert.equal(mockOnlyProtected.batchUpdates.length, 0, 'Must NOT call values:batchUpdate for BK/BL/R');
  assert.equal(mockOnlyProtected.getDoc('ops_system_config/phan_quyen_web_writeback_queue'), null, 'Must NOT enqueue BK/BL/R to GAS');

  // Case B: Mixed valid + protected cols on Layer 1 (200 OK) -> NEVER attempts BK/BL/R
  const mockDirect = createMockFirestoreAndSheets(edgeAuth, sheetRows, { batchUpdateStatus: 200 });
  const resDirect = await opsStaff.writePhanQuyenRowBackToSheet(env, 'sa-tok', {
    staffId: 'NV024',
    klvEmail: 'sales18timestravelhn@gmail.com',
    cellPatches: { BK: true, BL: true, R: true, T: true, BE: true, AT: true, BY: true }
  }, mockDirect.fetcher);

  assert.equal(resDirect.ok, true);
  assert.equal(resDirect.mode, 'direct_sheets_api');
  assert.equal(mockDirect.batchUpdates.length, 1, 'Single clean batchUpdate call without ever attempting BK/BL');
  const writtenRanges = mockDirect.batchUpdates[0].data.map((d) => d.range);
  assert.deepEqual(writtenRanges.sort(), ["'PHÂN QUYỀN'!AT20", "'PHÂN QUYỀN'!BY20"]);
  assert.deepEqual(resDirect.protectedColsSkipped.sort(), ['BK', 'BL', 'R']);

  // Case C: Mixed valid + protected cols on Layer 2 fallback (403) -> GAS queue has 0 BK/BL/R/T/BE
  const mockFallback = createMockFirestoreAndSheets(edgeAuth, sheetRows, { batchUpdateStatus: 403 });
  const resFallback = await opsStaff.writePhanQuyenRowBackToSheet(env, 'sa-tok', {
    staffId: 'NV024',
    klvEmail: 'sales18timestravelhn@gmail.com',
    cellPatches: { BK: true, BL: true, R: true, AL: true, AT: true, BM: true }
  }, mockFallback.fetcher);

  assert.equal(resFallback.ok, true);
  assert.equal(resFallback.mode, 'queued_for_gas_writeback');
  const queueDoc = mockFallback.getDoc('ops_system_config/phan_quyen_web_writeback_queue');
  const queuedItems = JSON.parse(queueDoc.itemsJson);
  assert.equal(queuedItems.length, 1);
  assert.deepEqual(Object.keys(queuedItems[0].cellPatches).sort(), ['AT', 'BM']);
  assert.equal('BK' in queuedItems[0].cellPatches, false);
  assert.equal('BL' in queuedItems[0].cellPatches, false);
  assert.equal('R' in queuedItems[0].cellPatches, false);

  // Case D: handleSaveFounderStaffRbac strips BK/BL/R before writeback while still persisting Firestore flags
  const mockFounder = createMockFirestoreAndSheets(edgeAuth, sheetRows, { batchUpdateStatus: 200 });
  mockFounder.setDoc('ops_system_config/runtime', { activeDataEnv: 'live', phanQuyenLiveSyncApproved: true });
  mockFounder.setDoc('ops_system_config/default', { activeDataEnv: 'live', phanQuyenLiveSyncApproved: true });
  mockFounder.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn', staffId: 'NV001', staffRole: 'founder', active: true,
    permissions: { ops_access: true, ops_staff_view: true }
  });
  mockFounder.setDoc('ops_staff_profiles/NV024', {
    staffId: 'NV024', stableKey: 'NV024', fullName: 'Nguyễn Thị Thu Hiền', klvEmail: 'sales18timestravelhn@gmail.com', active: true
  });
  mockFounder.setDoc('portal_public/directory', { json: JSON.stringify({ staff: [] }) });

  const founderTok = await mintJwt(edgeAuth, { uid: 'u-f', email: 'founder@timestravel.vn', role: 'founder', isSuperAdmin: true });
  const saveReq = new Request('https://ctv.timestravel.vn/api/ops-staff', {
    method: 'POST',
    headers: { Origin: 'https://ctv.timestravel.vn', 'Content-Type': 'application/json', Authorization: `Bearer ${founderTok}` },
    body: JSON.stringify({
      action: 'save_founder_staff_rbac',
      staffId: 'NV024',
      fullName: 'Nguyễn Thị Thu Hiền',
      klvEmail: 'sales18timestravelhn@gmail.com',
      status: 'ĐANG LÀM',
      groups: { F: true, S: true, J: true, R: true },
      detailFlags: { AT: true, AL: true },
      specialFlags: { BK: true, BL: true, BM: true }
    })
  });
  const saveRes = await opsStaff.onRequestPost({ request: saveReq, env, fetcher: mockFounder.fetcher });
  assert.equal(saveRes.status, 200);
  const saveJson = await saveRes.json();
  assert.equal(saveJson.ok, true);
  assert.equal(saveJson.effectivePermissions.canManageVatInvoice, true, 'Firestore BK flag preserved');
  assert.equal(saveJson.effectivePermissions.canManagePaymentUnc, true, 'Firestore BL flag preserved');
  assert.deepEqual(saveJson.sheetWriteback.protectedColsSkipped.sort(), ['BK', 'BL', 'R']);
  const founderWritten = mockFounder.batchUpdates[0].data.map((d) => d.range);
  assert.ok(!founderWritten.some((r) => /!(BK|BL|R|AL)\d+$/.test(r)), 'BK/BL/R/AL must NEVER be in Founder Sheet writeback');
  assert.ok(founderWritten.includes("'PHÂN QUYỀN'!BM20"));

  // Case E: GAS pq75DrainPendingWebWritebacks_ hard-blocks BK (63), BL (64), R (18), A (1), AL (38), BE (57)
  const gasRun = runGasWritebackSandbox({
    grid: sheetRows,
    pendingItems: [{
      id: 'wb-gas-1',
      staffId: 'NV024',
      klvEmail: 'sales18timestravelhn@gmail.com',
      cellPatches: { BK: true, BL: true, R: true, A: true, AL: true, BE: true, AT: true, BY: true }
    }]
  });
  assert.equal(gasRun.res.applied, 2);
  assert.equal(gasRun.res.skippedProtected, 3);
  assert.equal(gasRun.res.skippedDisallowed, 3);
  assert.deepEqual(
    gasRun.writes.map((w) => `${w.row}:${w.col}`).sort(),
    [`20:${colLetterToIndex0('AT') + 1}`, `20:${colLetterToIndex0('BY') + 1}`].sort()
  );
  assert.equal(gasRun.sandbox.pq75CanWriteCell_(gasRun.pqSheet, 20, 18), false, 'GAS must unconditionally block Col R (18)');
  assert.equal(gasRun.sandbox.pq75CanWriteCell_(gasRun.pqSheet, 20, 63), false, 'GAS must unconditionally block Col BK (63)');
  assert.equal(gasRun.sandbox.pq75CanWriteCell_(gasRun.pqSheet, 20, 64), false, 'GAS must unconditionally block Col BL (64)');
});

test('v6.11.48 F6 [TC02]: Protects 100% of formula cells (valueRenderOption=FORMULA in Worker, getFormula() in GAS)', async () => {
  const opsStaff = await importEsm('functions', 'api', 'ops-staff.js');
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: RSA.pem
  };

  const sheetRows = buildRealisticSheetRows();
  // Put live Google Sheets formulas into AT20 and BY20, leave AU20 as plain boolean FALSE
  sheetRows[19][colLetterToIndex0('AT')] = '=IF(J20,TRUE,FALSE)';
  sheetRows[19][colLetterToIndex0('BY')] = '=AND(F20,S20)';
  sheetRows[19][colLetterToIndex0('AU')] = false;

  const mock = createMockFirestoreAndSheets(edgeAuth, sheetRows, { batchUpdateStatus: 200 });
  const res = await opsStaff.writePhanQuyenRowBackToSheet(env, 'sa-tok', {
    staffId: 'NV024',
    klvEmail: 'sales18timestravelhn@gmail.com',
    cellPatches: { AT: true, AU: true, BY: true }
  }, mock.fetcher);

  assert.equal(res.ok, true);
  assert.equal(res.mode, 'direct_sheets_api');
  assert.ok(mock.sheetsReadUrls[0].includes('valueRenderOption=FORMULA'), 'Worker MUST read Sheet with valueRenderOption=FORMULA');
  assert.deepEqual(res.skippedFormulaCols.sort(), ['AT', 'BY']);
  assert.equal(mock.batchUpdates.length, 1);
  assert.deepEqual(mock.batchUpdates[0].data.map((d) => d.range), ["'PHÂN QUYỀN'!AU20"]);

  // Case B: If ALL patched cells are formulas -> skip batchUpdate and do NOT enqueue GAS
  const mockAllFormulas = createMockFirestoreAndSheets(edgeAuth, sheetRows, { batchUpdateStatus: 200 });
  const resAllF = await opsStaff.writePhanQuyenRowBackToSheet(env, 'sa-tok', {
    staffId: 'NV024',
    cellPatches: { AT: true, BY: false }
  }, mockAllFormulas.fetcher);
  assert.equal(resAllF.ok, true);
  assert.equal(resAllF.skipped, true);
  assert.equal(resAllF.reason, 'ALL_TARGET_CELLS_SKIPPED_FORMULA');
  assert.equal(mockAllFormulas.batchUpdates.length, 0);
  assert.equal(mockAllFormulas.getDoc('ops_system_config/phan_quyen_web_writeback_queue'), null);

  // Case C: GAS getFormula() skips formula cells on AT20 & BY20, writes only AU20
  const atCol1 = colLetterToIndex0('AT') + 1;
  const byCol1 = colLetterToIndex0('BY') + 1;
  const auCol1 = colLetterToIndex0('AU') + 1;
  const gasRun = runGasWritebackSandbox({
    grid: sheetRows,
    pendingItems: [{
      id: 'wb-formula-1',
      staffId: 'NV024',
      cellPatches: { AT: true, AU: true, BY: true }
    }],
    formulaMap: {
      [`20:${atCol1}`]: '=IF(J20,TRUE,FALSE)',
      [`20:${byCol1}`]: '=AND(F20,S20)'
    }
  });
  assert.equal(gasRun.res.applied, 1);
  assert.equal(gasRun.res.skippedFormulas, 2);
  assert.deepEqual(gasRun.writes, [{ row: 20, col: auCol1, val: true }]);
});

test('v6.11.48 F6 [TC03]: Anti-privilege-escalation sibling guard (J/K/L/M) + Col R untouched + Col S not forced true', async () => {
  const opsStaff = await importEsm('functions', 'api', 'ops-staff.js');
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  // 1. CTV_11_PERM_TO_PHAN_QUYEN_MAP must NOT map ai_email_connect (AZ) to groupCol 'R'
  const aiEntry = opsStaff.CTV_11_PERM_TO_PHAN_QUYEN_MAP.find((m) => m.ctvKey === 'ai_email_connect');
  assert.ok(aiEntry);
  assert.equal(aiEntry.col, 'AZ');
  assert.notEqual(aiEntry.groupCol, 'R');
  assert.equal(aiEntry.groupCol, null);

  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: RSA.pem,
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn'
  };

  // Scenario A: Sheet has J=FALSE, AT=FALSE, AW=TRUE (latent sibling!), S=FALSE, R=FALSE.
  // Founder enables ONLY design_media (AT) & ai_email_connect (AZ) via save_portal_admin_11_perms.
  const sheetRows = buildRealisticSheetRows();
  sheetRows[19][colLetterToIndex0('J')] = false;
  sheetRows[19][colLetterToIndex0('AT')] = false;
  sheetRows[19][colLetterToIndex0('AW')] = true; // Latent TRUE sibling under J=FALSE!
  sheetRows[19][colLetterToIndex0('S')] = false;
  sheetRows[19][colLetterToIndex0('R')] = false;

  const mock = createMockFirestoreAndSheets(edgeAuth, sheetRows, { batchUpdateStatus: 200 });
  mock.setDoc('ops_system_config/runtime', { activeDataEnv: 'live', phanQuyenLiveSyncApproved: true });
  mock.setDoc('ops_system_config/default', { activeDataEnv: 'live', phanQuyenLiveSyncApproved: true });
  mock.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn', staffId: 'NV001', staffRole: 'founder', active: true,
    permissions: { ops_access: true, ops_staff_view: true }
  });
  mock.setDoc('ops_staff_profiles/NV024', {
    staffId: 'NV024', stableKey: 'NV024', fullName: 'Nguyễn Thị Thu Hiền',
    klvEmail: 'sales18timestravelhn@gmail.com', active: true, chotQuyen: false
  });
  mock.setDoc('portal_admins/sales18timestravelhn@gmail.com', {
    email: 'sales18timestravelhn@gmail.com',
    staffId: 'NV024',
    stableKey: 'NV024',
    active: true,
    chotQuyen: false,
    permissions: {
      grp_F: true, grp_J: false, grp_R: false, grp_S: false,
      canEditVisualMedia: false, col_AT: false,
      canWriteEditTour: false, col_AW: false,
      canUseBusinessAiGmail: false, col_AZ: false
    }
  });

  const founderTok = await mintJwt(edgeAuth, { uid: 'u-f', email: 'founder@timestravel.vn', role: 'founder', isSuperAdmin: true });
  const req = new Request('https://ctv.timestravel.vn/api/ops-staff', {
    method: 'POST',
    headers: { Origin: 'https://ctv.timestravel.vn', 'Content-Type': 'application/json', Authorization: `Bearer ${founderTok}` },
    body: JSON.stringify({
      action: 'save_portal_admin_11_perms',
      email: 'sales18timestravelhn@gmail.com',
      staffId: 'NV024',
      permissions: {
        design_media: true,
        ai_email_connect: true
      }
    })
  });
  const res = await opsStaff.onRequestPost({ request: req, env, fetcher: mock.fetcher });
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.ok, true);

  // Verify values:batchUpdate explicitly writes J=true, AT=true, AW=false (blocking latent sibling!), AZ=true — NO R, NO S!
  assert.equal(mock.batchUpdates.length, 1);
  const patchMap = {};
  for (const d of mock.batchUpdates[0].data) {
    const m = /!([A-Z]+)\d+$/.exec(d.range);
    if (m) patchMap[m[1]] = d.values[0][0];
  }
  assert.equal(patchMap.J, true, 'Parent group J turned ON for AT');
  assert.equal(patchMap.AT, true, 'Requested AT turned ON');
  assert.equal(patchMap.AW, false, 'Latent sibling AW MUST be explicitly set to FALSE in same batch');
  assert.equal(patchMap.AZ, true, 'Requested AZ turned ON');
  assert.equal('R' in patchMap, false, 'Col R MUST NEVER be touched by ai_email_connect (AZ)');
  assert.equal('S' in patchMap, false, 'Col S MUST NOT be forced true by save_portal_admin_11_perms');

  // Verify Firestore admin doc kept grp_S = false and grp_R = false and did NOT grant write_content (AW)
  const savedAdm = mock.getDoc('portal_admins/sales18timestravelhn@gmail.com');
  assert.equal(savedAdm.permissions.grp_S, false, 'Must preserve existing S=false');
  assert.equal(savedAdm.permissions.grp_R, false, 'Must preserve existing R=false');
  assert.equal(savedAdm.permissions.write_content, false, 'Sibling AW must NOT be granted');

  // Scenario B: Direct writePhanQuyenRowBackToSheet turning ON J + AT (without AW in input) when Sheet has J=FALSE & AW=TRUE
  const mockDirectSibling = createMockFirestoreAndSheets(edgeAuth, sheetRows, { batchUpdateStatus: 200 });
  const resDirectSib = await opsStaff.writePhanQuyenRowBackToSheet(env, 'sa-tok', {
    staffId: 'NV024',
    cellPatches: { J: true, AT: true }
  }, mockDirectSibling.fetcher);
  assert.equal(resDirectSib.ok, true);
  assert.deepEqual(resDirectSib.siblingGuardResetCols, ['AW']);
  const directMap = {};
  for (const d of mockDirectSibling.batchUpdates[0].data) {
    const m = /!([A-Z]+)\d+$/.exec(d.range);
    if (m) directMap[m[1]] = d.values[0][0];
  }
  assert.equal(directMap.J, true);
  assert.equal(directMap.AT, true);
  assert.equal(directMap.AW, false, 'Direct writeback must auto-reset latent TRUE sibling AW when J flips FALSE -> TRUE');

  // Scenario C: Group M sibling protection (AY turned ON while M=FALSE & BA/BC=TRUE on Sheet; BB is independent per KT37.03A)
  const sheetRowsM = buildRealisticSheetRows();
  sheetRowsM[19][colLetterToIndex0('M')] = false;
  sheetRowsM[19][colLetterToIndex0('AY')] = false;
  sheetRowsM[19][colLetterToIndex0('BA')] = true;
  sheetRowsM[19][colLetterToIndex0('BB')] = true;
  sheetRowsM[19][colLetterToIndex0('BC')] = true;
  const mockM = createMockFirestoreAndSheets(edgeAuth, sheetRowsM, { batchUpdateStatus: 200 });
  const resM = await opsStaff.writePhanQuyenRowBackToSheet(env, 'sa-tok', {
    staffId: 'NV024',
    cellPatches: { M: true, AY: true }
  }, mockM.fetcher);
  assert.equal(resM.ok, true);
  assert.deepEqual(resM.siblingGuardResetCols.sort(), ['BA', 'BC'], 'BB (Lich truc) is independent of M per KT37.03A and must NOT be reset');
});

test('v6.11.48 F6 [TC04]: Row matching finds Row 3 NV023, skips Row 4 header & HIST:NV024:29, stops before Row 35+ (Worker & GAS)', async () => {
  const opsStaff = await importEsm('functions', 'api', 'ops-staff.js');
  const sheetRows = buildRealisticSheetRows();

  // 1. Worker findPhanQuyenTargetRow: rescues Row 3 NV023
  const mNv023 = opsStaff.findPhanQuyenTargetRow(sheetRows, { staffId: 'NV023' });
  assert.equal(mNv023.rowNumber, 3, 'Must find NV023 sitting on Row 3 above Row 4 header');

  // 2. Worker findPhanQuyenTargetRow: skips Row 10 HIST:NV024:29 and finds active Row 20 NV024
  const mNv024 = opsStaff.findPhanQuyenTargetRow(sheetRows, { staffId: 'NV024' });
  assert.equal(mNv024.rowNumber, 20, 'Must skip Row 10 HIST:NV024:29 and match active Row 20 NV024');

  // 3. Worker findPhanQuyenTargetRow: historical-only NV099 MUST NOT match HIST:NV099:12
  const mNv099 = opsStaff.findPhanQuyenTargetRow(sheetRows, { staffId: 'NV099' });
  assert.equal(mNv099.rowNumber, 0, 'Must NEVER match departed HIST:NV099:12');

  // 4. Worker findPhanQuyenTargetRow: stops before Row 35 technical table -> Row 36 NV088 MUST NOT match
  const mNv088 = opsStaff.findPhanQuyenTargetRow(sheetRows, { staffId: 'NV088' });
  assert.equal(mNv088.rowNumber, 0, 'Must stop before Row 35 technical table and never match Row 36 NV088');
  assert.equal(mNv088.stoppedAtRow, 35);

  // 5. Dynamic column discovery: swap MÃ NV (col 21) & EMAIL KLV (col 24) in Row 4 header
  const shiftedRows = Array.from({ length: 15 }, () => new Array(78).fill(''));
  shiftedRows[3] = buildStandardHeaderRow();
  shiftedRows[3][19] = 'VĂN PHÒNG';
  shiftedRows[3][21] = 'MÃ NV';
  shiftedRows[3][22] = 'HỌ TÊN';
  shiftedRows[3][24] = 'EMAIL KLV';
  shiftedRows[6][21] = 'NV031';
  shiftedRows[6][24] = 'shifted31@timestravel.vn';
  shiftedRows[6][36] = 'NV031';
  assert.equal(opsStaff.findPhanQuyenTargetRow(shiftedRows, { staffId: 'NV031' }).rowNumber, 7);
  assert.equal(opsStaff.findPhanQuyenTargetRow(shiftedRows, { klvEmail: 'shifted31@timestravel.vn' }).rowNumber, 7);

  // 6. GAS pq75DrainPendingWebWritebacks_ verifies identical Row 3 / HIST:* / Row 35+ rules
  const atCol1 = colLetterToIndex0('AT') + 1;
  const gasRun = runGasWritebackSandbox({
    grid: sheetRows,
    pendingItems: [
      { id: 'wb-nv023', staffId: 'NV023', cellPatches: { AT: true } },
      { id: 'wb-nv024', staffId: 'NV024', cellPatches: { AT: true } },
      { id: 'wb-nv099', staffId: 'NV099', cellPatches: { AT: true } }, // HIST only -> MUST NOT write
      { id: 'wb-nv088', staffId: 'NV088', cellPatches: { AT: true } }  // Below Row 35 -> MUST NOT write
    ]
  });
  assert.equal(gasRun.res.applied, 2, 'GAS must write ONLY NV023 (Row 3) and active NV024 (Row 20)');
  assert.deepEqual(
    gasRun.writes,
    [
      { row: 3, col: atCol1, val: true },
      { row: 20, col: atCol1, val: true }
    ]
  );
});

test('v6.11.48 F6 [TC05]: GAS vm.Script syntax validation + Zero-Emoji & Zero-Secret hygiene guard', () => {
  const gsSrc = readRepo('scripts/gas_phan_quyen_75_autosync.gs');
  assert.doesNotThrow(() => new vm.Script(gsSrc), 'GAS script must compile cleanly in vm.Script');

  const emojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const secretRe = /(?:AIza[0-9A-Za-z\-_]{35}|-----BEGIN (?:RSA )?PRIVATE KEY-----|ghp_[0-9A-Za-z]{36})/;
  const ownedFiles = [
    'functions/api/ops-staff.js',
    'scripts/gas_phan_quyen_75_autosync.gs',
    'tests/v61148_t32_fix_f6_rbac_writeback.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const src = readRepo(rel);
    assert.equal(emojiRe.test(src), false, `Zero-Emoji violation in ${rel}`);
    if (rel !== 'tests/v61148_t32_fix_f6_rbac_writeback.test.cjs') {
      assert.equal(secretRe.test(src), false, `Zero-Secret violation in ${rel}`);
    }
  }
});
