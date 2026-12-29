'use strict';

/**
 * Times Travel CTV v6.11.46 (The 32 Batch 1 — w1-rbac-staff-78: #5 M05, #7 M07)
 * Comprehensive Test Suite for 78-Column PHÂN QUYỀN (A:BZ), Cross-Tab Status Conflict Detection,
 * Historical 2026 Staff Identity Mapping & Apps Script 78-Column Auto-Sync:
 *   TC01: 78-col A:BZ dynamic header parser (normal + swapped BY/BZ + Col T lock + Col R untouched)
 *   TC02: Exact 6-role RBAC matrix (NV001, NV002, NV005, NV006, NV007, Sales) E2E sync -> portal_admins -> resolveOpsActor -> opsPolicyGuards
 *   TC03: Cross-tab status conflict detection (crossTabStatusConflict / reconcileErrors, 0% hardcode) -> ops_staff_profiles -> M03 Gate 2
 *   TC04: staffIdentityMapping.js 2026 historical code mapping (NV019->NV018, NV021->NV022) strictly by code/email (NO name match), ACTIVE_VERIFIED & M03 conflict guard
 *   TC05: scripts/gas_phan_quyen_75_autosync.gs sandbox execution (Math.max(78, lastCol), Isolated-Lock, SHEET + RANGE protections, flush in try/catch, Col R untouched)
 *   TC06: Hygiene Guard (0 Unicode Emoji, 0 External CDN, 0 raw rbacSource === 'phan_quyen_75col_a_bw', 0 imports in staffIdentityMapping.js)
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

function makeRsaPair(kid = 'kid-v61146-rbac78') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };
  return { pem, pubJwk, kid };
}
const RSA = makeRsaPair();

async function mintJwt(edgeAuth, { uid, email, role = 'sales', isSuperAdmin = false }) {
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

function createMockPlatform(edgeAuth) {
  const docs = new Map();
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
      return new Response(JSON.stringify({ access_token: 'mock-sa-v61146', expires_in: 3600 }), { status: 200 });
    }
    if (urlStr.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [RSA.pubJwk] }), { status: 200 });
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

  return { setDoc, getDoc, fetcher };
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

test('v6.11.46 [TC01] 78-col A:BZ dynamic header parser: BY/BZ mapping, swapped headers, Col T lock & Col R (AI/Gmail) untouched', async () => {
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const opsStaff = await importEsm('functions', 'api', 'ops-staff.js');

  assert.equal(opsStaff.PHAN_QUYEN_RANGE_A_BZ, 'A:BZ');
  assert.equal(opsStaff.PHAN_QUYEN_78_MAX_COLS, 78);
  assert.equal(opsStaff.PHAN_QUYEN_78_RANGE, 'A:BZ');
  assert.equal(opsStaff.PHAN_QUYEN_78_COL_COUNT, 78);
  assert.equal(opsStaff.PHAN_QUYEN_78_COLUMNS.length, 78);
  assert.equal(opsSchema.PHAN_QUYEN_78_COLUMNS[17].col, 'R');
  assert.equal(opsSchema.PHAN_QUYEN_78_COLUMNS[17].key, 'grp_ai_gmail');
  assert.equal(opsSchema.PHAN_QUYEN_78_COLUMNS[19].col, 'T');
  assert.equal(opsSchema.PHAN_QUYEN_78_COLUMNS[19].key, 'staffId');
  assert.equal(opsSchema.PHAN_QUYEN_78_COLUMNS[76].col, 'BY');
  assert.equal(opsSchema.PHAN_QUYEN_78_COLUMNS[76].key, 'canCreateDisbursementProposal');
  assert.equal(opsSchema.PHAN_QUYEN_78_COLUMNS[77].col, 'BZ');
  assert.equal(opsSchema.PHAN_QUYEN_78_COLUMNS[77].key, 'canClassifyCashflow');

  const headerRow = build78HeaderRow(opsSchema);

  // Col T identity lock: even if Col B display text mentions another code, Col T (NV007) wins!
  // Col R (AI/Gmail) stays strictly grp_ai_gmail and is never mutated.
  const rowNv007 = make78Row(opsSchema, {
    A: 'Kế toán / Tài chính',
    B: 'Phương Linh (old label NV099)',
    C: 'AGM / Kế toán thanh toán',
    E: 'ĐANG LÀM',
    F: 'TRUE',
    R: 'FALSE',
    S: 'TRUE',
    T: 'NV007',
    U: 'Nguyễn Thị Phương Linh',
    V: 'TRỤ SỞ',
    W: 'ados@timestravel.vn',
    Y: 'Kế toán thanh toán',
    Z: 'Toàn công ty',
    AK: 'NV007',
    BL: 'TRUE',
    BY: 'TRUE',
    BZ: 'FALSE'
  });

  const parsed = opsStaff.parsePhanQuyen75SheetValues([[], [], [], headerRow, rowNv007]);
  assert.equal(parsed.range, 'A:BZ');
  assert.equal(parsed.expectedColCount, 78);
  assert.equal(parsed.schemaVersion, 'phan_quyen_78col_a_bz');
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].staffId, 'NV007', 'Must lock identity strictly by Col T (MÃ NV)');
  assert.equal(parsed.rows[0].effectiveGroups.R, false, 'Col R (AI/Gmail) stays untouched');
  assert.equal(parsed.rows[0].effectivePermissions.canUseBusinessAiGmail, false);
  assert.equal(parsed.rows[0].effectivePermissions.canCreateDisbursementProposal, true);
  assert.equal(parsed.rows[0].effectivePermissions.col_BY, true);
  assert.equal(parsed.rows[0].effectivePermissions.canClassifyCashflow, false);
  assert.equal(parsed.rows[0].effectivePermissions.col_BZ, false);

  // Swapped BY & BZ headers (dynamic header parsing MUST follow header text, not fixed index!)
  const swappedHeaders = [...headerRow];
  swappedHeaders[76] = 'Phân loại thu/chi';
  swappedHeaders[77] = 'Tạo đề nghị chi';
  const rowSwapped = make78Row(opsSchema, {
    A: 'Kế toán / Tài chính',
    B: 'Lan Anh',
    C: 'Kế toán tổng hợp',
    E: 'ĐANG LÀM',
    F: 'TRUE',
    N: 'TRUE',
    O: 'TRUE',
    R: 'TRUE',
    S: 'TRUE',
    T: 'NV005',
    U: 'Nguyễn Thị Lan Anh',
    V: 'TRỤ SỞ',
    W: 'dieuhanh.timestravel@gmail.com',
    Y: 'Kế toán tổng hợp',
    Z: 'Toàn công ty',
    AK: 'NV005',
    AO: 'TRUE',
    AP: 'TRUE',
    AZ: 'TRUE',
    BT: 'TRUE'
  });
  // At swapped index 76 ('Phân loại thu/chi') put TRUE, at index 77 ('Tạo đề nghị chi') put FALSE
  rowSwapped[76] = 'TRUE';
  rowSwapped[77] = 'FALSE';

  const parsedSwapped = opsStaff.parsePhanQuyen78SheetValues([[], [], [], swappedHeaders, rowSwapped]);
  assert.equal(parsedSwapped.range, 'A:BZ');
  assert.equal(parsedSwapped.expectedColCount, 78);
  assert.equal(parsedSwapped.rows[0].staffId, 'NV005');
  assert.equal(parsedSwapped.rows[0].effectiveGroups.R, true, 'Col R (AI/Gmail) preserved when TRUE');
  assert.equal(parsedSwapped.rows[0].effectivePermissions.canClassifyCashflow, true, 'Swapped BZ header -> true');
  assert.equal(parsedSwapped.rows[0].effectivePermissions.canCreateDisbursementProposal, false, 'Swapped BY header -> false');
});

test('v6.11.46 [TC02] 6-role 78-col matrix E2E: NV001, NV002, NV005, NV006, NV007, Sales (zero blanket grant + untick flip)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const opsStaff = await importEsm('functions', 'api', 'ops-staff.js');
  const opsFirestore = await importEsm('functions', '_lib', 'opsFirestore.js');
  const guards = await importEsm('functions', '_lib', 'opsPolicyGuards.js');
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

  const headerRow = build78HeaderRow(opsSchema);
  const rows6Roles = [
    // NV001 Founder: BY/BZ/BT = TRUE
    make78Row(opsSchema, {
      A: 'Quản trị', B: 'Mai Khánh Linh', C: 'Founder&Dos', E: 'ĐANG LÀM',
      T: 'NV001', U: 'Mai Khánh Linh', V: 'TRỤ SỞ', W: 'founder@timestravel.vn',
      Y: 'Quản trị tối cao', Z: 'Toàn công ty', AK: 'NV001',
      F: 'TRUE', G: 'TRUE', H: 'TRUE', N: 'TRUE', O: 'TRUE', R: 'TRUE', S: 'TRUE',
      AL: 'TRUE', AM: 'TRUE', AN: 'TRUE', AO: 'TRUE', AP: 'TRUE', AZ: 'TRUE',
      BL: 'TRUE', BT: 'TRUE', BY: 'TRUE', BZ: 'TRUE'
    }),
    // NV002 CEO: ALL BY/BZ/BT/AO/AP/BL = FALSE
    make78Row(opsSchema, {
      A: 'Ban điều hành', B: 'Phạm Quang Huy', C: 'CEO', E: 'ĐANG LÀM',
      T: 'NV002', U: 'Phạm Quang Huy', V: 'TRỤ SỞ', W: 'ceo@timestravel.vn',
      Y: 'CEO', Z: 'Toàn công ty', AK: 'NV002',
      F: 'TRUE', G: 'TRUE', H: 'TRUE', R: 'TRUE', S: 'TRUE',
      AL: 'TRUE', AM: 'TRUE', AZ: 'TRUE',
      AO: 'FALSE', AP: 'FALSE', BL: 'FALSE', BT: 'FALSE', BY: 'FALSE', BZ: 'FALSE'
    }),
    // NV005 Lan Anh KTTH: AO/AP/BT/BZ = TRUE, BY = FALSE
    make78Row(opsSchema, {
      A: 'Kế toán / Tài chính', B: 'Nguyễn Thị Lan Anh', C: 'Kế toán tổng hợp', E: 'ĐANG LÀM',
      T: 'NV005', U: 'Nguyễn Thị Lan Anh', V: 'TRỤ SỞ', W: 'dieuhanh.timestravel@gmail.com',
      Y: 'Kế toán tổng hợp', Z: 'Toàn công ty', AK: 'NV005',
      F: 'TRUE', N: 'TRUE', O: 'TRUE', S: 'TRUE',
      AN: 'TRUE', AO: 'TRUE', AP: 'TRUE', BT: 'TRUE', BZ: 'TRUE', BY: 'FALSE'
    }),
    // NV006 Bích Thơm KT Thuế: BK = TRUE, ALL BY/BZ/BT/AO/AP/BL = FALSE
    make78Row(opsSchema, {
      A: 'Kế toán / Tài chính', B: 'Đỗ Thị Bích Thơm', C: 'Kế toán thuế', E: 'ĐANG LÀM',
      T: 'NV006', U: 'Đỗ Thị Bích Thơm', V: 'TRỤ SỞ', W: 'timestravelvietnam@gmail.com',
      Y: 'Kế toán thuế', Z: 'Toàn công ty', AK: 'NV006',
      F: 'TRUE', S: 'TRUE', BK: 'TRUE',
      AO: 'FALSE', AP: 'FALSE', BL: 'FALSE', BT: 'FALSE', BY: 'FALSE', BZ: 'FALSE'
    }),
    // NV007 Phương Linh KTTT: BY/BL = TRUE, AO/AP/BT/BZ = FALSE
    make78Row(opsSchema, {
      A: 'Kế toán / Tài chính', B: 'Nguyễn Thị Phương Linh', C: 'AGM / Kế toán thanh toán', E: 'ĐANG LÀM',
      T: 'NV007', U: 'Nguyễn Thị Phương Linh', V: 'TRỤ SỞ', W: 'ados@timestravel.vn',
      Y: 'Kế toán thanh toán', Z: 'Toàn công ty', AK: 'NV007',
      F: 'TRUE', S: 'TRUE', BL: 'TRUE', BY: 'TRUE',
      AO: 'FALSE', AP: 'FALSE', BT: 'FALSE', BZ: 'FALSE'
    }),
    // NV016 Sales: ALL BY/BZ/BT/AO/AP/BL = FALSE
    make78Row(opsSchema, {
      A: 'Phòng Sales', B: 'Mock Sales 16', C: 'Sales', E: 'ĐANG LÀM',
      T: 'NV016', U: 'Mock Sales 16', V: 'ĐÀ NẴNG', W: 'sales16@timestravel.vn',
      Y: 'Sales', Z: 'Cá nhân / được giao', AK: 'NV016',
      F: 'TRUE', G: 'TRUE', H: 'TRUE', S: 'TRUE',
      AL: 'TRUE', AM: 'TRUE', BO: 'TRUE',
      AO: 'FALSE', AP: 'FALSE', BL: 'FALSE', BT: 'FALSE', BY: 'FALSE', BZ: 'FALSE'
    })
  ];

  const tokFounder = await mintJwt(edgeAuth, { uid: 'u_nv001', email: 'founder@timestravel.vn', role: 'founder', isSuperAdmin: true });
  const callStaff = async (body) => {
    const req = new Request('https://ctv.timestravel.vn/api/ops-staff', {
      method: 'POST',
      headers: { Origin: 'https://ctv.timestravel.vn', 'Content-Type': 'application/json', Authorization: `Bearer ${tokFounder}` },
      body: JSON.stringify(body)
    });
    const res = await opsStaff.onRequestPost({ request: req, env, fetcher: platform.fetcher });
    return { status: res.status, json: await res.json() };
  };

  const syncRes = await callStaff({
    action: 'sync_phan_quyen_78',
    sheetValues: [[], [], [], headerRow, ...rows6Roles]
  });
  assert.equal(syncRes.status, 200);
  assert.equal(syncRes.json.ok, true);
  assert.equal(syncRes.json.range, 'A:BZ');
  assert.equal(syncRes.json.columnCount, 78);
  assert.equal(syncRes.json.schemaVersion, 'phan_quyen_78col_a_bz');
  assert.equal(syncRes.json.syncedAdmins, 6);

  // Verify portal_admins docs written by sync_phan_quyen_78 carry exact 78-col flags (0 blanket grant!)
  const adm001 = platform.getDoc('portal_admins/founder@timestravel.vn');
  const adm005 = platform.getDoc('portal_admins/dieuhanh.timestravel@gmail.com');
  const adm006 = platform.getDoc('portal_admins/timestravelvietnam@gmail.com');
  const adm007 = platform.getDoc('portal_admins/ados@timestravel.vn');
  assert.equal(adm001.rbacSchemaVersion, 'phan_quyen_78col_a_bz');
  assert.equal(adm001.rbacColumnCount, 78);
  assert.equal(adm001.permissions.col_BY, true);
  assert.equal(adm001.permissions.col_BZ, true);
  assert.equal(adm001.permissions.col_BT, true);

  assert.equal(adm005.permissions.col_AO, true);
  assert.equal(adm005.permissions.col_AP, true);
  assert.equal(adm005.permissions.col_BT, true);
  assert.equal(adm005.permissions.col_BZ, true);
  assert.equal(adm005.permissions.col_BY, false);

  assert.equal(adm007.permissions.col_BY, true);
  assert.equal(adm007.permissions.col_BL, true);
  assert.equal(adm007.permissions.col_AO, false);
  assert.equal(adm007.permissions.col_AP, false);
  assert.equal(adm007.permissions.col_BT, false);
  assert.equal(adm007.permissions.col_BZ, false);

  assert.equal(adm006.permissions.col_BK, true);
  assert.equal(adm006.permissions.col_BY, false);
  assert.equal(adm006.permissions.col_BZ, false);
  assert.equal(adm006.permissions.col_BT, false);
  assert.equal(adm006.permissions.col_AO, false);
  assert.equal(adm006.permissions.col_AP, false);
  assert.equal(adm006.permissions.col_BL, false);

  // Switch activeDataEnv to live to test full 78-col checkbox RBAC hydration in resolveOpsActor (incl. NV005 non-pilot path)
  platform.setDoc('ops_system_config/runtime', { activeDataEnv: 'live', phanQuyenLiveSyncApproved: true });
  platform.setDoc('ops_system_config/default', { activeDataEnv: 'live', phanQuyenLiveSyncApproved: true });
  edgeAuth.clearEdgeAuthCachesForTest();

  const resolveActor = async (uid, email, isSuperAdmin = false) => {
    const tok = await mintJwt(edgeAuth, { uid, email, isSuperAdmin });
    const req = new Request('https://ctv.timestravel.vn/api/ops-vouchers', {
      method: 'POST',
      headers: { Origin: 'https://ctv.timestravel.vn', Authorization: `Bearer ${tok}` }
    });
    return opsFirestore.resolveOpsActor(req, env, platform.fetcher);
  };

  // NV001 Founder: BY=TRUE, BZ=TRUE, BT=TRUE
  const a001 = await resolveActor('u_nv001', 'founder@timestravel.vn', true);
  assert.equal(a001.ok, true);
  assert.equal(a001.actor.canCreateDisbursementProposal, true);
  assert.equal(a001.actor.canClassifyCashflow, true);
  assert.equal(a001.actor.canApproveDisbursement, true);
  assert.equal(guards.canCreateDisbursementProposalActor(a001.actor), true);
  assert.equal(guards.canClassifyCashflowActor(a001.actor), true);
  assert.equal(guards.canApproveDisbursementActor(a001.actor), true);

  // NV005 Lan Anh: AO/AP/BT/BZ = TRUE, BY = FALSE
  const a005 = await resolveActor('u_nv005', 'dieuhanh.timestravel@gmail.com');
  assert.equal(a005.ok, true);
  assert.equal(a005.actor.canCreatePaymentVoucher, true, 'NV005 AO=TRUE');
  assert.equal(a005.actor.canCollectReconcile, true, 'NV005 AP=TRUE');
  assert.equal(a005.actor.canApproveDisbursement, true, 'NV005 BT=TRUE');
  assert.equal(a005.actor.canClassifyCashflow, true, 'NV005 BZ=TRUE');
  assert.equal(a005.actor.canCreateDisbursementProposal, false, 'NV005 BY MUST be FALSE');
  assert.equal(guards.canCreateDisbursementProposalActor(a005.actor), false);
  assert.equal(guards.canClassifyCashflowActor(a005.actor), true);
  assert.equal(guards.canIssuePaymentVoucherActor(a005.actor), true);
  assert.equal(guards.canApproveDisbursementActor(a005.actor), true);

  // NV007 Phương Linh: BY/BL = TRUE, AO/AP/BT/BZ = FALSE
  const a007 = await resolveActor('u_nv007', 'ados@timestravel.vn');
  assert.equal(a007.ok, true);
  assert.equal(a007.actor.canCreateDisbursementProposal, true, 'NV007 BY=TRUE');
  assert.equal(a007.actor.canManagePaymentUnc, true, 'NV007 BL=TRUE');
  assert.equal(a007.actor.canCreatePaymentVoucher, false, 'NV007 AO=FALSE');
  assert.equal(a007.actor.canCollectReconcile, false, 'NV007 AP=FALSE');
  assert.equal(a007.actor.canApproveDisbursement, false, 'NV007 BT=FALSE');
  assert.equal(a007.actor.canClassifyCashflow, false, 'NV007 BZ=FALSE');
  assert.equal(guards.canCreateDisbursementProposalActor(a007.actor), true);
  assert.equal(guards.canClassifyCashflowActor(a007.actor), false);
  assert.equal(guards.canApproveDisbursementActor(a007.actor), false);
  assert.equal(guards.canIssuePaymentVoucherActor(a007.actor), false);

  // NV006 Tax: BK=TRUE, BY/BZ/BT/AO/AP/BL = FALSE
  const a006 = await resolveActor('u_nv006', 'timestravelvietnam@gmail.com');
  assert.equal(a006.ok, true);
  assert.equal(a006.actor.canManageVatInvoice, true);
  assert.equal(a006.actor.canCreateDisbursementProposal, false);
  assert.equal(a006.actor.canClassifyCashflow, false);
  assert.equal(a006.actor.canApproveDisbursement, false);
  assert.equal(a006.actor.canCreatePaymentVoucher, false);
  assert.equal(a006.actor.canCollectReconcile, false);
  assert.equal(a006.actor.canManagePaymentUnc, false);
  assert.equal(guards.canCreateDisbursementProposalActor(a006.actor), false);
  assert.equal(guards.canClassifyCashflowActor(a006.actor), false);

  // NV002 CEO & NV016 Sales: ALL BY/BZ/BT/AO/AP/BL = FALSE
  const a002 = await resolveActor('u_nv002', 'ceo@timestravel.vn');
  const a016 = await resolveActor('u_nv016', 'sales16@timestravel.vn');
  for (const act of [a002.actor, a016.actor]) {
    assert.equal(act.canCreateDisbursementProposal, false);
    assert.equal(act.canClassifyCashflow, false);
    assert.equal(act.canApproveDisbursement, false);
    assert.equal(act.canCreatePaymentVoucher, false);
    assert.equal(act.canCollectReconcile, false);
    assert.equal(act.canManagePaymentUnc, false);
  }

  // Verify unticking BY on NV007 & BZ on NV005 flips immediately to FALSE (zero sticky grant!)
  const untickedRows = rows6Roles.map((r) => [...r]);
  untickedRows[2][77] = 'FALSE'; // NV005 BZ -> FALSE
  untickedRows[4][76] = 'FALSE'; // NV007 BY -> FALSE
  const sync2 = await callStaff({
    action: 'sync_phan_quyen_78',
    founderExplainTabApproved: true,
    sheetValues: [[], [], [], headerRow, ...untickedRows]
  });
  assert.equal(sync2.status, 200);
  const a005After = await resolveActor('u_nv005', 'dieuhanh.timestravel@gmail.com');
  const a007After = await resolveActor('u_nv007', 'ados@timestravel.vn');
  assert.equal(a005After.actor.canClassifyCashflow, false, 'Unticking BZ on NV005 must immediately revoke');
  assert.equal(a007After.actor.canCreateDisbursementProposal, false, 'Unticking BY on NV007 must immediately revoke');
});

test('v6.11.46 [TC03] Cross-tab status conflict detection (0% hardcode) persists to ops_staff_profiles and blocks M03 Gate 2 cleanly', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const opsStaff = await importEsm('functions', 'api', 'ops-staff.js');
  const sim = await importEsm('functions', '_lib', 'staffIdentityMapping.js');
  const kpiSync = await importEsm('functions', '_lib', 'kpiSheetSync.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  // 0% hardcode verification on conflict detection functions
  const detectBody = sim.detectCrossTabStatusConflictsForStaff.toString();
  const evalM03Body = sim.evaluateStaffIdentityForM03Kpi.toString();
  for (const forbidden of ['NV021', 'NV028', 'NV019', 'NV018', 'NV022']) {
    assert.equal(detectBody.includes(forbidden), false, `detectCrossTabStatusConflictsForStaff must NEVER hardcode ${forbidden}`);
    assert.equal(evalM03Body.includes(forbidden), false, `evaluateStaffIdentityForM03Kpi must NEVER hardcode ${forbidden}`);
  }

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
    email: 'founder@timestravel.vn', staffId: 'NV001', staffRole: 'founder', active: true, permissions: { ops_access: true, ops_staff_view: true }
  });
  platform.setDoc('portal_private/directory', { json: JSON.stringify({ companyName: 'TIMES TRAVEL', staff: [] }) });

  const headerRow = build78HeaderRow(opsSchema);
  const pqRows = [
    // Clean active staff NV016
    make78Row(opsSchema, {
      A: 'Phòng Sales', B: 'Mock Sales 16', C: 'Sales', E: 'ĐANG LÀM',
      T: 'NV016', U: 'Mock Sales 16', V: 'ĐÀ NẴNG', W: 'sales16@timestravel.vn',
      Y: 'Sales', Z: 'Cá nhân / được giao', AK: 'NV016',
      F: 'TRUE', G: 'TRUE', S: 'TRUE', AL: 'TRUE', BY: 'FALSE', BZ: 'FALSE'
    }),
    // Synthetic conflict #1 (NV081): PHÂN QUYỀN=ĐANG LÀM vs NHÂN SỰ=ĐÃ NGHỈ & Cách tính hoa hồng=PENDING_APPROVAL
    make78Row(opsSchema, {
      A: 'Phòng Sales', B: 'Mock Conflict 81', C: 'Sales', E: 'ĐANG LÀM',
      T: 'NV081', U: 'Mock Conflict 81', V: 'ĐÀ NẴNG', W: 'sales81@timestravel.vn',
      Y: 'Sales', Z: 'Cá nhân / được giao', AK: 'NV081',
      F: 'TRUE', G: 'TRUE', S: 'TRUE', AL: 'TRUE', BY: 'FALSE', BZ: 'FALSE'
    }),
    // Synthetic conflict #2 (NV082): PHÂN QUYỀN=TẠM NGHỈ vs NHÂN SỰ=ĐANG LÀM
    make78Row(opsSchema, {
      A: 'Phòng Sales', B: 'Mock Conflict 82', C: 'Sales', E: 'TẠM NGHỈ',
      T: 'NV082', U: 'Mock Conflict 82', V: 'ĐÀ NẴNG', W: 'sales82@timestravel.vn',
      Y: 'Sales', Z: 'Cá nhân / được giao', AK: 'NV082',
      F: 'FALSE', S: 'FALSE', BY: 'FALSE', BZ: 'FALSE'
    }),
    // Synthetic conflict #3 (NV083): Col AI on PHÂN QUYỀN carries explicit cross-tab mismatch warning
    make78Row(opsSchema, {
      A: 'Phòng Sales', B: 'Mock Conflict 83', C: 'Sales', E: 'ĐANG LÀM',
      T: 'NV083', U: 'Mock Conflict 83', V: 'ĐÀ NẴNG', W: 'sales83@timestravel.vn',
      Y: 'Sales', Z: 'Cá nhân / được giao', AI: 'Lệch trạng thái với tab Cách tính hoa hồng', AK: 'NV083',
      F: 'TRUE', G: 'TRUE', S: 'TRUE', AL: 'TRUE', BY: 'FALSE', BZ: 'FALSE'
    })
  ];

  // Tab NHÂN SỰ / THÔNG TIN with explicit TRẠNG THÁI column
  const thongTinWithStatus = [
    ['MÃ NV', 'HỌ VÀ TÊN', 'CHỨC VỤ', 'SĐT', 'CMT', 'EMAIL CÔNG TY', 'GMAIL', 'TRẠNG THÁI'],
    ['VP ĐÀ NẴNG'],
    ['NV016', 'Mock Sales 16', 'Sales', '0905000016', '', 'sales16@timestravel.vn', '', 'ĐANG LÀM'],
    ['NV081', 'Mock Conflict 81', 'Sales', '0905000081', '', 'sales81@timestravel.vn', '', 'ĐÃ NGHỈ'],
    ['NV082', 'Mock Conflict 82', 'Sales', '0905000082', '', 'sales82@timestravel.vn', '', 'ĐANG LÀM'],
    ['NV083', 'Mock Conflict 83', 'Sales', '0905000083', '', 'sales83@timestravel.vn', '', 'ĐANG LÀM']
  ];

  // Verify THÔNG TIN WITHOUT status column produces 0 false-positive conflicts for clean/paused staff
  const thongTinNoStatus = [
    ['MÃ NV', 'HỌ VÀ TÊN', 'CHỨC VỤ', 'SĐT', 'CMT', 'EMAIL CÔNG TY'],
    ['VP ĐÀ NẴNG'],
    ['NV016', 'Mock Sales 16', 'Sales', '0905000016', '', 'sales16@timestravel.vn'],
    ['NV082', 'Mock Conflict 82', 'Sales', '0905000082', '', 'sales82@timestravel.vn']
  ];
  const parsedNoStatusTt = opsStaff.parseStaffSheetWithOfficeSections(thongTinNoStatus);
  assert.equal(parsedNoStatusTt.every((r) => r.hasExplicitStatus === false), true);
  const noFalsePositive = opsStaff.parsePhanQuyen78SheetValues([[], [], [], headerRow, pqRows[0], pqRows[2]], {
    hrRows: parsedNoStatusTt
  });
  assert.equal(noFalsePositive.crossTabStatusConflictCount, 0, 'THÔNG TIN without TRẠNG THÁI column must produce 0 false conflicts');

  const tokFounder = await mintJwt(edgeAuth, { uid: 'u_nv001', email: 'founder@timestravel.vn', role: 'founder', isSuperAdmin: true });
  const syncRes = await opsStaff.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-staff', {
      method: 'POST',
      headers: { Origin: 'https://ctv.timestravel.vn', 'Content-Type': 'application/json', Authorization: `Bearer ${tokFounder}` },
      body: JSON.stringify({
        action: 'sync_phan_quyen_78',
        sheetValues: [[], [], [], headerRow, ...pqRows],
        thongTinValues: thongTinWithStatus,
        commissionPolicies: [
          { staffId: 'NV016', role: 'sales', branchCode: 'VPĐN', effectiveFrom: '2027-01-01', kpiGroup: 'PENALTY_95', ruleStatus: 'READY' },
          { staffId: 'NV081', role: 'sales', branchCode: 'VPĐN', effectiveFrom: '2027-01-01', kpiGroup: 'PENALTY_95', exceptionCode: 'PENDING_APPROVAL' },
          { staffId: 'NV083', role: 'sales', branchCode: 'VPĐN', effectiveFrom: '2027-01-01', kpiGroup: 'PENALTY_95', ruleStatus: 'READY' }
        ],
        periodYm: '2027-01'
      })
    }),
    env,
    fetcher: platform.fetcher
  });
  assert.equal(syncRes.status, 200);
  const syncJson = await syncRes.json();
  assert.equal(syncJson.ok, true);
  assert.equal(syncJson.crossTabStatusConflictCount, 3, 'Must detect NV081, NV082, NV083 conflicts dynamically');

  // Verify ops_staff_profiles persisted clean crossTabStatusConflict & reconcileErrors
  const p16 = platform.getDoc('ops_staff_profiles/NV016');
  const p81 = platform.getDoc('ops_staff_profiles/NV081');
  const p82 = platform.getDoc('ops_staff_profiles/NV082');
  const p83 = platform.getDoc('ops_staff_profiles/NV083');
  assert.equal(p16.crossTabStatusConflict, false);
  assert.equal(p16.reconcileErrors, '');
  assert.equal(p81.crossTabStatusConflict, true);
  assert.ok(p81.reconcileErrors.includes('Lech trang thai cheo tab'));
  assert.equal(p82.crossTabStatusConflict, true);
  assert.ok(p82.reconcileErrors.includes('Lech trang thai cheo tab'));
  assert.equal(p83.crossTabStatusConflict, true);
  assert.ok(p83.reconcileErrors.includes('Cách tính hoa hồng'));

  // End-to-end integration with M03 resolveEligibleKpiStaffForPeriod Gate 2
  const eligible = kpiSync.resolveEligibleKpiStaffForPeriod({
    periodYm: '2027-01',
    branchCode: 'VPĐN',
    staffProfiles: [p16, p81, p82, p83],
    commissionPolicies: [
      { staffId: 'NV016', role: 'sales', branchCode: 'VPĐN', effectiveFrom: '2027-01-01', kpiGroup: 'PENALTY_95', ruleStatus: 'READY' },
      { staffId: 'NV081', role: 'sales', branchCode: 'VPĐN', effectiveFrom: '2027-01-01', kpiGroup: 'PENALTY_95', exceptionCode: 'PENDING_APPROVAL' },
      { staffId: 'NV083', role: 'sales', branchCode: 'VPĐN', effectiveFrom: '2027-01-01', kpiGroup: 'PENALTY_95', ruleStatus: 'READY' }
    ]
  });
  assert.deepEqual(eligible.salesKpiRows.map((r) => r.staffId), ['NV016']);
  assert.deepEqual(eligible.excludedConflictStaff.map((r) => r.staffId), ['NV081', 'NV082', 'NV083']);
});

test('v6.11.46 [TC04] staffIdentityMapping.js: 2026 historical code remap (NV019->NV018, NV021->NV022) strictly by code/email (NO name match) + M03 Gate 2 evaluator', async () => {
  const sim = await importEsm('functions', '_lib', 'staffIdentityMapping.js');

  const batch = sim.validateStaffIdentityMappingBatch([
    { staffId: 'NV018', staffName: 'Mock Current 18', branchCode: 'VPĐN', email: 'nv018@pilot.timestravel.test', emailVerified: true },
    { staffId: 'NV019', staffName: 'Mock Current 19', branchCode: 'VPHN', email: 'nv019@pilot.timestravel.test', emailVerified: true },
    { staffId: 'NV022', staffName: 'Mock Current 22', branchCode: 'VPPT', email: 'nv022@pilot.timestravel.test', emailVerified: true },
    { staffId: 'NV021', staffName: 'Mock Conflict 21', branchCode: 'VPĐN', email: 'nv021@pilot.timestravel.test', emailVerified: true, crossTabStatusConflict: true, reconcileErrors: ['Lệch trạng thái chéo tab'] },
    // 2026 historical renumbered aliases (allowDistinctCurrentStaffId=true so active NV019/NV021 aren't falsely blocked)
    {
      legacy2026StaffId: 'NV019',
      referenceCurrentStaffId: 'NV018',
      recordType: 'historical_cashflow_alias',
      allowDistinctCurrentStaffId: true,
      staffName: '2026 Historical Alias NV019 -> NV018'
    },
    {
      legacy2026StaffId: 'NV021',
      referenceCurrentStaffId: 'NV022',
      recordType: 'historical_cashflow_alias',
      allowDistinctCurrentStaffId: true,
      staffName: '2026 Historical Alias NV021 -> NV022'
    }
  ]);

  assert.equal(batch.summary.activeVerifiedCount, 3, 'NV018, NV019, NV022 must be ACTIVE_VERIFIED');
  assert.equal(batch.summary.conflictCrossTabStatusCount, 1, 'NV021 with crossTabStatusConflict=true must be blocked as CONFLICT_CROSS_TAB_STATUS');
  assert.equal(batch.summary.lockedHistoricalCashflowAliasCount, 2);

  const mappings = batch.records;

  // 1. Resolve 2026 historical NV019 -> canonical NV018 (strictly via code, ledger untouched, no auto-merge)
  const r2026_19 = sim.resolveHistorical2026StaffMapping({ legacy2026StaffId: 'NV019' }, mappings, { sourceYear: 2026 });
  assert.equal(r2026_19.ok, true);
  assert.equal(r2026_19.isActiveVerified, true);
  assert.equal(r2026_19.historicalCode, 'NV019');
  assert.equal(r2026_19.canonicalStaffId, 'NV018');
  assert.equal(r2026_19.email, 'nv018@pilot.timestravel.test');
  assert.equal(r2026_19.isHistoricalRemapped, true);
  assert.equal(r2026_19.preserve2026LedgerUntouched, true);
  assert.equal(r2026_19.allowAutoMerge, false);

  // 2. Resolve 2026 historical NV021 -> canonical NV022 with verified email confirmation
  const r2026_21 = sim.resolveHistorical2026StaffMapping(
    { legacy2026StaffId: 'NV021', email: 'nv022@pilot.timestravel.test' },
    mappings,
    { sourceYear: 2026 }
  );
  assert.equal(r2026_21.ok, true);
  assert.equal(r2026_21.canonicalStaffId, 'NV022');
  assert.equal(r2026_21.matchedBy, 'historical_code+email');

  // 3. Ambiguous bare NV019 without sourceYear=2026 & without email -> LEGACY_2026_CODE_COLLISION (fail-closed!)
  const ambiguous = sim.resolveHistorical2026StaffMapping({ staffId: 'NV019' }, mappings);
  assert.equal(ambiguous.ok, false);
  assert.equal(ambiguous.conflict, true);
  assert.equal(ambiguous.reasonCode, sim.MAPPING_CONFLICT_CODES.LEGACY_2026_CODE_COLLISION);

  // 4. Disambiguated by verified email -> resolves exact active NV019 cleanly!
  const disambigEmail = sim.resolveHistorical2026StaffMapping({ email: 'nv019@pilot.timestravel.test' }, mappings);
  assert.equal(disambigEmail.ok, true);
  assert.equal(disambigEmail.canonicalStaffId, 'NV019');
  assert.equal(disambigEmail.matchedBy, 'email');

  // 5. Email disagrees with 2026 alias target -> LEGACY_2026_CODE_COLLISION
  const mismatch = sim.resolveHistorical2026StaffMapping(
    { legacy2026StaffId: 'NV019', email: 'nv019@pilot.timestravel.test' },
    mappings,
    { sourceYear: 2026 }
  );
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.reasonCode, sim.MAPPING_CONFLICT_CODES.LEGACY_2026_CODE_COLLISION);

  // 6. Name-only matching MUST ALWAYS BE REJECTED (NAME_ONLY_MATCH_FORBIDDEN)
  const nameOnly1 = sim.resolveHistorical2026StaffMapping({ fullName: 'Mock Current 18' }, mappings);
  assert.equal(nameOnly1.ok, false);
  assert.equal(nameOnly1.reasonCode, sim.MAPPING_CONFLICT_CODES.NAME_ONLY_MATCH_FORBIDDEN);
  const nameOnly2 = sim.resolveVerifiedStaffIdentity({ fullName: 'Mock Current 18' }, mappings);
  assert.equal(nameOnly2.ok, false);
  assert.equal(nameOnly2.reasonCode, sim.MAPPING_CONFLICT_CODES.NAME_ONLY_MATCH_FORBIDDEN);

  // 7. evaluateStaffIdentityForM03Kpi: clean NV018 passes Gate 2; conflicted NV021 fails Gate 2
  const m03Clean = sim.evaluateStaffIdentityForM03Kpi(
    { staffId: 'NV018', email: 'nv018@pilot.timestravel.test', status: 'ĐANG LÀM' },
    mappings
  );
  assert.equal(m03Clean.isActiveVerified, true);
  assert.equal(m03Clean.crossTabStatusConflict, false);
  assert.equal(m03Clean.eligibleForKpiGate2, true);

  const m03Conflict = sim.evaluateStaffIdentityForM03Kpi(
    { staffId: 'NV021', email: 'nv021@pilot.timestravel.test', status: 'ĐANG LÀM' },
    mappings
  );
  assert.equal(m03Conflict.isActiveVerified, false);
  assert.equal(m03Conflict.crossTabStatusConflict, true);
  assert.equal(m03Conflict.eligibleForKpiGate2, false);
});

test('v6.11.46 [TC05] GAS scripts/gas_phan_quyen_75_autosync.gs: dynamic 78-col A:BZ read, Isolated-Lock, SHEET+RANGE protections, flush in try/catch & Col R untouched', () => {
  const gsSrc = readRepo('scripts/gas_phan_quyen_75_autosync.gs');

  // Static invariant checks (Laws DB01/DB11 & Rule #8)
  assert.match(gsSrc, /Math\.max\(78,\s*pqSheet\.getLastColumn\(\)\)/, 'Must dynamically read Math.max(78, lastCol)');
  assert.equal(/getScriptLock\s*\(/.test(gsSrc), false, 'Isolated-Lock: MUST NEVER call LockService.getScriptLock()');
  assert.match(gsSrc, /LockService\.getDocumentLock\s*\(/, 'Must use DocumentLock');
  assert.match(gsSrc, /ProtectionType\.SHEET/, 'Must check ProtectionType.SHEET');
  assert.match(gsSrc, /ProtectionType\.RANGE/, 'Must check ProtectionType.RANGE');
  assert.match(gsSrc, /canEdit\s*\(/, 'Must call canEdit() on protections');
  assert.match(gsSrc, /SpreadsheetApp\.flush\s*\(/, 'Must call SpreadsheetApp.flush() inside try/catch');

  // Execute GAS script inside vm sandbox with mocked GAS globals
  const runGasScenario = ({ sheetProtected = false, rangeProtectedRow = -1, lastCol = 76, maxCols = 80 } = {}) => {
    const propsStore = {
      TT_BRIDGE_HMAC_SECRET: 'test-gas-secret',
      PQ75_SYNC_DIRTY_AT: JSON.stringify({ queuedAt: Date.now(), reason: 'onEdit' })
    };
    const cacheStore = new Map();
    const fetchCalls = [];
    const writeCalls = [];
    let scriptLockCalled = false;
    let docLockAcquired = 0;
    let docLockReleased = 0;
    let flushCalls = 0;
    let lastRangeReadCols = 0;

    const headerRow = new Array(80).fill('');
    headerRow[1] = 'NHÂN VIÊN / MÃ NV';
    headerRow[4] = 'TRẠNG THÁI';
    headerRow[17] = 'AI / Gmail';
    headerRow[19] = 'MÃ NV';
    headerRow[35] = 'ĐỒNG BỘ WEB LÚC';
    headerRow[76] = 'Tạo đề nghị chi';
    headerRow[77] = 'Phân loại thu/chi';
    const dataRow = new Array(80).fill('');
    dataRow[1] = 'Phương Linh';
    dataRow[4] = 'ĐANG LÀM';
    dataRow[19] = 'NV007';
    dataRow[76] = 'TRUE';
    dataRow[77] = 'FALSE';
    const fullGrid = [[], [], [], headerRow, dataRow];

    const pqSheet = {
      getName: () => 'PHÂN QUYỀN',
      getLastColumn: () => lastCol,
      getMaxColumns: () => maxCols,
      getLastRow: () => 40,
      getRange: (r, c, nr = 1, nc = 1) => ({
        getValues: () => {
          lastRangeReadCols = nc;
          return fullGrid.map((row) => row.slice(c - 1, c - 1 + nc));
        },
        setValue: (val) => {
          writeCalls.push({ kind: 'setValue', row: r, col: c, val });
        },
        setValues: (vals) => {
          writeCalls.push({ kind: 'setValues', row: r, col: c, numRows: nr, numCols: nc, vals });
        }
      }),
      getProtections: (type) => {
        if (type === 'SHEET' && sheetProtected) {
          return [{ canEdit: () => false, getUnprotectedRanges: () => [] }];
        }
        if (type === 'RANGE' && rangeProtectedRow > 0) {
          return [{
            canEdit: () => false,
            getRange: () => ({
              getRow: () => rangeProtectedRow,
              getLastRow: () => rangeProtectedRow,
              getColumn: () => 36,
              getLastColumn: () => 36
            })
          }];
        }
        return [];
      }
    };

    const sandbox = {
      Date,
      Math,
      Number,
      String,
      JSON,
      Error,
      Logger: { log: () => {} },
      Utilities: { formatDate: () => '29/12/2026 12:00' },
      PropertiesService: {
        getScriptProperties: () => ({
          getProperty: (k) => (Object.prototype.hasOwnProperty.call(propsStore, k) ? propsStore[k] : null),
          setProperty: (k, v) => { propsStore[k] = String(v); },
          deleteProperty: (k) => { delete propsStore[k]; }
        })
      },
      CacheService: {
        getDocumentCache: () => ({
          get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
          put: (k, v) => { cacheStore.set(k, v); },
          remove: (k) => { cacheStore.delete(k); }
        })
      },
      LockService: {
        getScriptLock: () => { scriptLockCalled = true; throw new Error('FORBIDDEN_SCRIPT_LOCK'); },
        getDocumentLock: () => ({
          tryLock: () => { docLockAcquired += 1; return true; },
          releaseLock: () => { docLockReleased += 1; }
        })
      },
      ScriptApp: {
        EventType: { CLOCK: 'CLOCK' },
        getProjectTriggers: () => [],
        deleteTrigger: () => {},
        newTrigger: () => ({
          timeBased: () => ({ after: () => ({ create: () => {} }), everyHours: () => ({ create: () => {} }) }),
          forSpreadsheet: () => ({ onEdit: () => ({ create: () => {} }), onChange: () => ({ create: () => {} }) })
        })
      },
      SpreadsheetApp: {
        ProtectionType: { SHEET: 'SHEET', RANGE: 'RANGE' },
        getActiveSpreadsheet: () => ({
          getId: () => '1juM5OYRNt3qdn-octltaa4UtN1662DtBv_aOslxO7R0',
          getSheetByName: (name) => (name === 'PHÂN QUYỀN' ? pqSheet : null)
        }),
        flush: () => { flushCalls += 1; }
      },
      UrlFetchApp: {
        fetch: (url, opts) => {
          fetchCalls.push({ url, payload: JSON.parse(opts.payload) });
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify({ ok: true, syncedAdmins: 6, directoryCount: 18 })
          };
        }
      }
    };

    vm.createContext(sandbox);
    vm.runInContext(gsSrc, sandbox);
    sandbox.runPhanQuyen75QueuedSync();

    return {
      sandbox,
      pqSheet,
      scriptLockCalled,
      docLockAcquired,
      docLockReleased,
      flushCalls,
      lastRangeReadCols,
      fetchCalls,
      writeCalls,
      leaseCleared: !cacheStore.has('PQ75_SYNC_LEASE_V78')
    };
  };

  // Scenario 1: Normal 78-col read (even if getLastColumn() returns 76, Math.max(78, 76) reads full 78 cols!)
  const s1 = runGasScenario({ lastCol: 76, maxCols: 80 });
  assert.equal(s1.scriptLockCalled, false);
  assert.equal(s1.docLockAcquired, 1);
  assert.equal(s1.docLockReleased, 1);
  assert.equal(s1.leaseCleared, true);
  assert.equal(s1.lastRangeReadCols, 78, 'Must read full 78 cols A:BZ');
  const syncCall = s1.fetchCalls.find((c) => c.payload && c.payload.action === 'sync_phan_quyen_75');
  assert.ok(syncCall, 'Must call sync_phan_quyen_75');
  assert.equal(syncCall.payload.range, 'A:BZ');
  assert.equal(syncCall.payload.columnCount, 78);
  assert.equal(syncCall.payload.sheetValues[4][76], 'TRUE', 'Col BY must be transmitted');
  assert.equal(syncCall.payload.sheetValues[4][77], 'FALSE', 'Col BZ must be transmitted');
  assert.equal(s1.flushCalls, 1, 'Must call SpreadsheetApp.flush()');
  assert.equal(s1.writeCalls.every((w) => w.col === 36 && w.col !== 18), true, 'Must ONLY write Col AJ (36), NEVER Col R (18)');

  // Verify pq75CanWriteCell_ hard-blocks Col R (18) even with zero protections
  assert.equal(s1.sandbox.pq75CanWriteCell_(s1.pqSheet, 5, 18), false, 'Col R (18) MUST ALWAYS be read-only');

  // Verify fast pre-filter accepts BY (77) & BZ (78) edits and ignores AJ (36) self-write
  const mkEdit = (col) => ({ range: { getSheet: () => ({ getName: () => 'PHÂN QUYỀN' }), getColumn: () => col, getNumColumns: () => 1 } });
  assert.equal(s1.sandbox.pq75FastPreFilter_(mkEdit(77)), true, 'Edit on Col BY (77) must trigger sync');
  assert.equal(s1.sandbox.pq75FastPreFilter_(mkEdit(78)), true, 'Edit on Col BZ (78) must trigger sync');
  assert.equal(s1.sandbox.pq75FastPreFilter_(mkEdit(36)), false, 'Self-write on Col AJ (36) must be ignored');

  // Scenario 2: ProtectionType.SHEET blocks AJ write gracefully
  const s2 = runGasScenario({ sheetProtected: true });
  assert.equal(s2.writeCalls.length, 0, 'Protected SHEET must skip AJ writes without crashing');

  // Scenario 3: ProtectionType.RANGE on row 5 blocks rowStamps setValues while still allowing AJ2 header write
  const s3 = runGasScenario({ rangeProtectedRow: 5 });
  assert.equal(s3.writeCalls.some((w) => w.kind === 'setValue' && w.row === 2), true);
  assert.equal(s3.writeCalls.some((w) => w.kind === 'setValues'), false, 'ProtectionType.RANGE on row 5 must skip setValues');
});

test('v6.11.46 [TC06] Hygiene Guard: 0 Unicode Emoji, 0 External CDN, 0 raw rbacSource === phan_quyen_75col_a_bw, 0 deps in staffIdentityMapping.js', () => {
  const emojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /https?:\/\/(?:cdn\.|fonts\.googleapis\.com|fonts\.gstatic\.com|unpkg\.com|jsdelivr\.net|cdnjs\.cloudflare\.com)/i;
  const rawRbacEqRe = /===?\s*['"]phan_quyen_75col_a_bw['"]/;

  const ownedFiles = [
    'functions/api/ops-staff.js',
    'functions/_lib/staffIdentityMapping.js',
    'scripts/gas_phan_quyen_75_autosync.gs',
    'tests/v61146_t32_rbac78.test.cjs'
  ];

  for (const rel of ownedFiles) {
    const src = readRepo(rel);
    assert.equal(emojiRe.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(cdnRe.test(src), false, `Zero-CDN violation in ${rel}`);
    if (rel !== 'tests/v61146_t32_rbac78.test.cjs') {
      assert.equal(rawRbacEqRe.test(src), false, `Must use isCheckboxRbacSource() instead of raw === 'phan_quyen_75col_a_bw' in ${rel}`);
    }
  }

  const simSrc = readRepo('functions/_lib/staffIdentityMapping.js');
  assert.equal(/^\s*import\s+/m.test(simSrc), false, 'staffIdentityMapping.js must have 0 imports');
  assert.equal(/\brequire\s*\(/.test(simSrc), false, 'staffIdentityMapping.js must have 0 require calls');
});
