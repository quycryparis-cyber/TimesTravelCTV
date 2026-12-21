'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const { Window } = loadHappyDom();

function makeRsa(kid = 'kid-v6821-staff') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

async function mintJwt(edgeAuth, pem, kid, { uid, email, role = 'sales', isSuperAdmin = false, iat = Math.floor(Date.now() / 1000) - 5 }) {
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      email,
      role,
      isSuperAdmin,
      iat,
      exp: iat + 3600
    },
    pem,
    { kid }
  );
}

function makeMockPlatform(edgeAuth, pubJwk) {
  const docs = new Map();
  const calls = [];
  let txSeq = 1;
  let failGetPaths = new Set();

  const setDoc = (pathStr, data) => docs.set(pathStr, structuredClone(data));
  const getDoc = (pathStr) => (docs.has(pathStr) ? structuredClone(docs.get(pathStr)) : null);

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2026-12-21T10:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    calls.push({ url, method, body: init.body || '' });

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v6821-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      return new Response('{}', { status: 200 });
    }
    if (url.endsWith(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const prefix = 'projects/timestravelctv/databases/(default)/documents/';
      const out = (body.documents || []).map((full) => {
        const rel = full.startsWith(prefix) ? full.slice(prefix.length) : full;
        if (docs.has(rel)) return { found: toPayload(rel, docs.get(rel)) };
        return { missing: full };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      const prefix = 'projects/timestravelctv/databases/(default)/documents/';
      for (const w of (body.writes || [])) {
        if (w.delete) {
          const rel = w.delete.startsWith(prefix) ? w.delete.slice(prefix.length) : w.delete;
          docs.delete(rel);
        } else if (w.update?.name) {
          const rel = w.update.name.startsWith(prefix) ? w.update.name.slice(prefix.length) : w.update.name;
          const parsed = edgeAuth.parseFirestoreDoc(w.update) || {};
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const cur = docs.get(rel);
            for (const fp of w.updateMask.fieldPaths) cur[fp] = parsed[fp];
            docs.set(rel, cur);
          } else {
            docs.set(rel, parsed);
          }
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }

    const marker = '/databases/(default)/documents/';
    const idx = url.indexOf(marker);
    if (idx >= 0) {
      const relWithQ = url.slice(idx + marker.length);
      const [rawRel, qs] = relWithQ.split('?');
      const rel = decodeURIComponent(rawRel);
      if (method === 'GET' && failGetPaths.has(rel)) {
        return new Response(JSON.stringify({ error: { message: 'SIMULATED_STAGING_FAILURE' } }), { status: 500 });
      }
      if (method === 'GET' && !rel.includes('/')) {
        const list = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(rel + '/') && !k.slice(rel.length + 1).includes('/')) {
            list.push(toPayload(k, v));
          }
        }
        return new Response(JSON.stringify({ documents: list }), { status: 200 });
      }
      if (method === 'GET') {
        if (!docs.has(rel)) return new Response('{}', { status: 404 });
        return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
      }
      if (method === 'PATCH') {
        const parsed = edgeAuth.parseFirestoreDoc(JSON.parse(init.body || '{}')) || {};
        const params = new URLSearchParams(qs || '');
        const mask = params.getAll('updateMask.fieldPaths');
        if (mask.length && docs.has(rel)) {
          const cur = docs.get(rel);
          for (const fp of mask) cur[fp] = parsed[fp];
          docs.set(rel, cur);
        } else {
          docs.set(rel, parsed);
        }
        return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
      }
    }
    return new Response('{}', { status: 404 });
  }

  return { docs, calls, failGetPaths, setDoc, getDoc, fetcher };
}

test('v6.8.21 [#1.1] Canonical Staff ID (/^NV\\d{3,}$/), strictRequireStaffId=true vs legacy compat, email handover lock & PII/Col-F strip', async () => {
  const staffMod = await importEsm('functions', 'api', 'ops-staff.js');

  const existing = [
    {
      staffId: 'NV001',
      fullName: 'Mai Khánh Linh',
      email: 'founder@timestravel.vn',
      linkedEmails: ['founder@timestravel.vn'],
      branchCode: 'VPĐN',
      role: 'founder',
      status: 'active'
    },
    {
      staffId: 'NV004',
      fullName: 'Phùng Đức Toàn',
      email: 'sales06@timestravel.vn',
      linkedEmails: ['sales06@timestravel.vn'],
      branchCode: 'VPPT',
      role: 'sales',
      status: 'active'
    }
  ];

  const rows = [
    // Valid update (lowercase nv004 normalized to NV004, PII + Col F injected must be stripped!)
    {
      rowNumber: 4,
      staffId: '  nv004  ',
      fullName: 'Phùng Đức Toàn (Updated)',
      email: 'sales06@timestravel.vn',
      branchCode: 'VPPT',
      role: 'sales',
      status: 'ĐANG LÀM',
      cccd: '001099123456',
      idNumber: '001099123456',
      dob: '1995-05-01',
      salary: '15000000',
      bankAccount: '1900123456789',
      personalPhone: '0909999888',
      commissionRuleColF: '15% lợi nhuận gộp',
      commissionRuleText: 'Hưởng 15% theo bậc'
    },
    // Valid new NV1000 (>= 4 digits)
    {
      rowNumber: 5,
      staffId: 'NV1000',
      fullName: 'Nguyễn Văn Nghìn',
      email: 'nv1000@pilot.timestravel.test',
      branchCode: 'VPHN',
      role: 'sales',
      status: 'active'
    },
    // Missing staffId -> MUST go to needs_reconcile (MISSING_STAFF_ID), NEVER issue_new when strictRequireStaffId=true
    {
      rowNumber: 6,
      staffId: '',
      fullName: 'Nhân sự thiếu mã',
      email: 'thieuma@pilot.timestravel.test',
      branchCode: 'VPĐN',
      role: 'sales',
      status: 'active'
    },
    // Short invalid format NV12
    {
      rowNumber: 7,
      staffId: 'NV12',
      fullName: 'Sai mã ngắn',
      email: 'nv12@pilot.timestravel.test',
      branchCode: 'VPĐN',
      role: 'sales',
      status: 'active'
    },
    // Email used as Staff ID -> MUST fail INVALID_STAFF_ID_FORMAT
    {
      rowNumber: 8,
      staffId: 'sales08@timestravel.vn',
      fullName: 'Lấy email làm mã',
      email: 'sales08@timestravel.vn',
      branchCode: 'VPĐN',
      role: 'sales',
      status: 'active'
    },
    // Duplicate Staff ID NV024 x 2 -> BOTH locked in needs_reconcile
    {
      rowNumber: 9,
      staffId: 'NV024',
      fullName: 'Trùng mã A',
      email: 'dup.a@pilot.timestravel.test',
      branchCode: 'VPĐN',
      role: 'sales',
      status: 'active'
    },
    {
      rowNumber: 10,
      staffId: 'NV024',
      fullName: 'Trùng mã B',
      email: 'dup.b@pilot.timestravel.test',
      branchCode: 'VPĐN',
      role: 'sales',
      status: 'active'
    },
    // Email handover from NV004 -> NV009 -> MUST lock in needs_reconcile (preserve separate order/KPI history!)
    {
      rowNumber: 11,
      staffId: 'NV009',
      fullName: 'Nhân sự nhận bàn giao email',
      email: 'sales06@timestravel.vn',
      branchCode: 'VPPT',
      role: 'sales',
      status: 'active'
    },
    // Space inside staffId ("NV 005") -> MUST fail INVALID_STAFF_ID_FORMAT
    {
      rowNumber: 12,
      staffId: 'NV 005',
      fullName: 'Mã có khoảng trắng',
      email: 'nv005space@pilot.timestravel.test',
      branchCode: 'VPĐN',
      role: 'sales',
      status: 'active'
    }
  ];

  const strictRes = staffMod.classifyStaffImportRows(rows, existing, { strictRequireStaffId: true });
  assert.equal(strictRes.issue_new.length, 0, 'strictRequireStaffId=true must NEVER leak rows into issue_new');
  assert.equal(strictRes.update_profile.length, 1);
  assert.equal(strictRes.update_profile[0].normalized.staffId, 'NV004');
  assert.equal(strictRes.keep_code.length, 1);
  assert.equal(strictRes.keep_code[0].normalized.staffId, 'NV1000');
  assert.equal(strictRes.needs_reconcile.length, 7);
  assert.equal(strictRes.errorRows.length, 7);

  // Verify PII & Column F completely stripped from normalized output
  const nv004Norm = strictRes.update_profile[0].normalized;
  for (const forbidden of ['cccd', 'idNumber', 'dob', 'salary', 'bankAccount', 'personalPhone', 'commissionRuleColF', 'commissionRuleText']) {
    assert.equal(Object.prototype.hasOwnProperty.call(nv004Norm, forbidden), false, `Normalized staff row must strip ${forbidden}`);
  }

  // Verify exact rowNumber, staffId, reasonCode, reasonText on errorRows
  const byRowNum = new Map(strictRes.errorRows.map((e) => [e.rowNumber, e]));
  assert.equal(byRowNum.get(6).reasonCode, 'MISSING_STAFF_ID');
  assert.ok(byRowNum.get(6).reasonText.includes('Thiếu mã nhân viên'));
  assert.equal(byRowNum.get(7).reasonCode, 'INVALID_STAFF_ID_FORMAT');
  assert.equal(byRowNum.get(8).reasonCode, 'INVALID_STAFF_ID_FORMAT');
  assert.equal(byRowNum.get(9).reasonCode, 'DUPLICATE_STAFF_ID');
  assert.equal(byRowNum.get(10).reasonCode, 'DUPLICATE_STAFF_ID');
  assert.equal(byRowNum.get(11).reasonCode, 'EMAIL_COLLIDES_WITH_OTHER_STAFF');
  assert.equal(byRowNum.get(12).reasonCode, 'INVALID_STAFF_ID_FORMAT');

  // Backward compatibility: without strictRequireStaffId, clean row without staffId still goes to issue_new
  const legacyRes = staffMod.classifyStaffImportRows([
    { staffId: '', fullName: 'Legacy New Staff', email: 'legacy.new@pilot.timestravel.test', branch: 'VPĐN', role: 'sales', status: 'active' }
  ], existing);
  assert.equal(legacyRes.issue_new.length, 1, 'Legacy mode without strictRequireStaffId must preserve issue_new compatibility');
  assert.equal(legacyRes.needs_reconcile.length, 0);
});

test('v6.8.21 [#1.2] API sync_from_staging_now: 1-way sync, Zero-Wipe (read fail/empty/all-invalid/shrink), 413 >1000 rows, RBAC & PII/Col-F firewall', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const staffMod = await importEsm('functions', 'api', 'ops-staff.js');

  const { pem, pubJwk, kid } = makeRsa('kid-v6821-api');
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v6821-secret'
  };
  edgeAuth.clearEdgeAuthCachesForTest();

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' });
  plat.setDoc('portal_admins/viewer.sales@timestravel.vn', {
    email: 'viewer.sales@timestravel.vn',
    name: 'Sales Viewer',
    staffRole: 'sales',
    active: true,
    permissions: { ops_staff_view: true }
  });
  // Existing good profiles on Pilot
  plat.setDoc('ops_staff_profiles/NV001', {
    staffId: 'NV001',
    dataEnv: 'pilot',
    fullName: 'Mai Khánh Linh',
    email: 'founder@timestravel.vn',
    linkedEmails: ['founder@timestravel.vn'],
    branchCode: 'VPĐN',
    role: 'founder',
    status: 'active',
    cccd: 'LEGACY_CCCD_MUST_STRIP',
    commissionRuleColF: 'LEGACY_COL_F_MUST_STRIP'
  });
  plat.setDoc('ops_staff_profiles/NV002', {
    staffId: 'NV002',
    dataEnv: 'pilot',
    fullName: 'Nhân sự cũ ngoài Sheet',
    email: 'nv002.keep@pilot.timestravel.test',
    linkedEmails: ['nv002.keep@pilot.timestravel.test'],
    branchCode: 'VPPT',
    role: 'sales',
    status: 'active',
    loginLocked: false
  });

  const adminJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_sa', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });
  const viewerJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_view', email: 'viewer.sales@timestravel.vn', role: 'sales' });

  const postStaff = (jwt, payload, extraHeaders = {}) => staffMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-staff', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${jwt}`,
        'Content-Type': 'application/json',
        ...extraHeaders
      },
      body: JSON.stringify(payload)
    }),
    env,
    fetcher: plat.fetcher
  });

  // 1. Read-only persona & viewer-only blocked 403 on sync_from_staging_now
  const roRes = await postStaff(adminJwt, { action: 'sync_from_staging_now' }, { 'X-TT-Pilot-Persona': 'founder' });
  assert.equal(roRes.status, 403);
  assert.equal((await roRes.json()).error, 'STAFF_SYNC_FORBIDDEN');

  const viewerSyncRes = await postStaff(viewerJwt, { action: 'sync_from_staging_now' });
  assert.equal(viewerSyncRes.status, 403);
  assert.equal((await viewerSyncRes.json()).error, 'STAFF_SYNC_FORBIDDEN');

  // 2. list response strips legacy PII & Col F even for SuperAdmin
  const listInit = await (await postStaff(adminJwt, { action: 'list' })).json();
  assert.equal(listInit.ok, true);
  assert.equal(listInit.canViewStaffSensitive, false);
  assert.equal(listInit.canSyncStaff, true);
  const nv001Out = listInit.items.find((x) => x.staffId === 'NV001');
  assert.equal(nv001Out.cccd, undefined, 'API list must ALWAYS strip PII even for SuperAdmin');
  assert.equal(nv001Out.commissionRuleColF, undefined, 'API list must ALWAYS strip Col F');

  // 3. Zero-Wipe: Staging read failure (500) -> preserves existing profiles untouched
  plat.failGetPaths.add('ops_system_config/staff_roster_staging');
  const failReadRes = await (await postStaff(adminJwt, { action: 'sync_from_staging_now' })).json();
  assert.equal(failReadRes.ok, true);
  assert.equal(failReadRes.applied, false);
  assert.equal(failReadRes.zeroWipeTriggered, true);
  assert.equal(failReadRes.zeroWipeReason, 'STAGING_READ_FAILED');
  assert.equal(failReadRes.preservedExistingCount, 2);
  assert.ok(plat.getDoc('ops_staff_profiles/NV001') && plat.getDoc('ops_staff_profiles/NV002'));
  plat.failGetPaths.clear();

  // 4. Zero-Wipe: Empty staging rows -> preserves existing profiles untouched
  plat.setDoc('ops_system_config/staff_roster_staging', {
    dataEnv: 'pilot',
    workbookId: '1juM5OYRNt3qdn-octltaa4UtN1662DtBv_aOslxO7R0',
    rows: [],
    stagedAt: '2026-12-21T10:00:00Z'
  });
  const emptyRes = await (await postStaff(adminJwt, { action: 'sync_from_staging_now' })).json();
  assert.equal(emptyRes.ok, true);
  assert.equal(emptyRes.applied, false);
  assert.equal(emptyRes.zeroWipeTriggered, true);
  assert.equal(emptyRes.zeroWipeReason, 'STAGING_EMPTY_ZERO_WIPE');
  assert.equal(plat.getDoc('ops_staff_profiles/NV002').fullName, 'Nhân sự cũ ngoài Sheet');

  // 5. Fail-closed 413 when staging rows > 1000
  const hugeRows = Array.from({ length: 1001 }, (_, i) => ({
    staffId: `NV${String(i + 1).padStart(3, '0')}`,
    fullName: `Staff ${i + 1}`,
    email: `s${i + 1}@pilot.timestravel.test`,
    branchCode: 'VPĐN',
    role: 'sales',
    status: 'active'
  }));
  plat.setDoc('ops_system_config/staff_roster_staging', {
    dataEnv: 'pilot',
    workbookId: '1juM5OYRNt3qdn-octltaa4UtN1662DtBv_aOslxO7R0',
    rows: hugeRows,
    stagedAt: '2026-12-21T10:05:00Z'
  });
  const hugeRes = await postStaff(adminJwt, { action: 'sync_from_staging_now' });
  assert.equal(hugeRes.status, 413);
  assert.equal((await hugeRes.json()).error, 'STAGING_ROW_LIMIT_EXCEEDED');

  // 6. Valid staging batch with mixed valid + Needs Reconcile + PII/Col F injection
  plat.setDoc('ops_system_config/staff_roster_staging', {
    dataEnv: 'pilot',
    workbookId: '1juM5OYRNt3qdn-octltaa4UtN1662DtBv_aOslxO7R0',
    stagedAt: '2026-12-21T10:15:00Z',
    rows: [
      {
        rowNumber: 4,
        staffId: 'NV001',
        fullName: 'Mai Khánh Linh (Founder)',
        email: 'founder@timestravel.vn',
        branchCode: 'VPĐN',
        role: 'founder',
        status: 'ĐANG LÀM',
        cccd: '048099999999',
        dob: '1990-01-01',
        salary: '99999999',
        bankAccount: '000111222',
        personalPhone: '0911222333',
        commissionRuleColF: 'Không được lưu cột F',
        commissionRuleText: 'Cột F bị khóa'
      },
      {
        rowNumber: 5,
        staffId: 'NV003',
        fullName: 'Lê Thị Minh',
        email: 'minh.nv003@pilot.timestravel.test',
        branchCode: 'VPHN',
        role: 'sales',
        status: 'ĐANG LÀM',
        commissionRuleColF: '10% doanh thu'
      },
      {
        rowNumber: 6,
        staffId: '',
        fullName: 'Thiếu Mã',
        email: 'missing.id@pilot.timestravel.test',
        branchCode: 'VPĐN',
        role: 'sales',
        status: 'ĐANG LÀM'
      },
      {
        rowNumber: 7,
        staffId: 'NV09',
        fullName: 'Sai Cấu Trúc',
        email: 'bad.fmt@pilot.timestravel.test',
        branchCode: 'VPĐN',
        role: 'sales',
        status: 'ĐANG LÀM'
      },
      {
        rowNumber: 8,
        staffId: 'NV050',
        fullName: 'Nhận bàn giao email Founder',
        email: 'founder@timestravel.vn',
        branchCode: 'VPĐN',
        role: 'sales',
        status: 'ĐANG LÀM'
      }
    ]
  });

  const callsBeforeSync = plat.calls.length;
  const syncOk = await (await postStaff(adminJwt, { action: 'sync_from_staging_now' })).json();
  assert.equal(syncOk.ok, true);
  assert.equal(syncOk.applied, true);
  assert.equal(syncOk.zeroWipeTriggered, false);
  assert.equal(syncOk.writeBackToSheet, false);
  assert.deepEqual(syncOk.committed.keep_code, ['NV003']);
  assert.deepEqual(syncOk.committed.update_profile, ['NV001']);
  assert.deepEqual(syncOk.committed.issue_new, []);
  assert.equal(syncOk.skippedNeedsReconcileCount, 3);
  assert.equal(syncOk.errorRows.length, 3);

  // Verify Zero-Wipe: NV002 (absent from staging) is NOT deleted and NOT auto-locked!
  const nv002After = plat.getDoc('ops_staff_profiles/NV002');
  assert.ok(nv002After, 'Missing staff in staging must NEVER be deleted');
  assert.equal(nv002After.loginLocked, false, 'Sync must NEVER auto-lock missing staff');

  // Verify NV001 updated cleanly & ZERO PII / Col F stored in Firestore
  const nv001Stored = plat.getDoc('ops_staff_profiles/NV001');
  assert.equal(nv001Stored.fullName, 'Mai Khánh Linh (Founder)');
  for (const forbidden of ['cccd', 'dob', 'salary', 'bankAccount', 'personalPhone', 'commissionRuleColF', 'commissionRuleText']) {
    assert.equal(nv001Stored[forbidden], undefined, `Stored NV001 must NOT contain ${forbidden}`);
  }
  const nv003Stored = plat.getDoc('ops_staff_profiles/NV003');
  assert.equal(nv003Stored.staffId, 'NV003');
  assert.equal(nv003Stored.commissionRuleColF, undefined);
  assert.equal(plat.getDoc('ops_staff_profiles/NV050'), null, 'Handover email collision NV050 must NOT be created');

  // Verify ZERO outbound Google Sheets write-back calls
  const syncCalls = plat.calls.slice(callsBeforeSync);
  assert.equal(
    syncCalls.some((c) => c.url.includes('sheets.googleapis.com')),
    false,
    'Staff sync must NEVER write back to Google Sheets'
  );

  // 7. Zero-Wipe: All-invalid staging batch preserves existing good profiles & keeps lastGoodSyncAt
  const prevGoodAt = syncOk.syncStatus.lastGoodSyncAt;
  plat.setDoc('ops_system_config/staff_roster_staging', {
    dataEnv: 'pilot',
    workbookId: '1juM5OYRNt3qdn-octltaa4UtN1662DtBv_aOslxO7R0',
    stagedAt: '2026-12-21T11:00:00Z',
    rows: [
      { rowNumber: 4, staffId: '', fullName: 'Lỗi 1', email: 'e1@pilot.timestravel.test', status: 'active' },
      { rowNumber: 5, staffId: 'NV9', fullName: 'Lỗi 2', email: 'e2@pilot.timestravel.test', status: 'active' }
    ]
  });
  const allBad = await (await postStaff(adminJwt, { action: 'sync_from_staging_now' })).json();
  assert.equal(allBad.ok, true);
  assert.equal(allBad.applied, false);
  assert.equal(allBad.zeroWipeTriggered, true);
  assert.equal(allBad.zeroWipeReason, 'STAGING_ALL_INVALID_ZERO_WIPE');
  assert.equal(allBad.syncStatus.lastGoodSyncAt, prevGoodAt);
  assert.equal(allBad.errorRows.length, 2);
  assert.ok(plat.getDoc('ops_staff_profiles/NV003'), 'Existing NV003 must remain intact after all-invalid batch');

  // 8. Zero-Wipe: Abnormal >50% shrink guard (4 existing profiles vs 1 valid incoming)
  plat.setDoc('ops_staff_profiles/NV004', { staffId: 'NV004', dataEnv: 'pilot', fullName: 'NV 4', email: 'nv4@pilot.timestravel.test', status: 'active' });
  plat.setDoc('ops_system_config/staff_roster_staging', {
    dataEnv: 'pilot',
    workbookId: '1juM5OYRNt3qdn-octltaa4UtN1662DtBv_aOslxO7R0',
    stagedAt: '2026-12-21T11:10:00Z',
    rows: [
      { rowNumber: 4, staffId: 'NV001', fullName: 'Mai Khánh Linh', email: 'founder@timestravel.vn', branchCode: 'VPĐN', role: 'founder', status: 'active' }
    ]
  });
  const shrinkRes = await (await postStaff(adminJwt, { action: 'sync_from_staging_now' })).json();
  assert.equal(shrinkRes.ok, true);
  assert.equal(shrinkRes.applied, false);
  assert.equal(shrinkRes.zeroWipeTriggered, true);
  assert.equal(shrinkRes.zeroWipeReason, 'ABNORMAL_SHRINK_ZERO_WIPE');
  assert.ok(plat.getDoc('ops_staff_profiles/NV004'));
});

test('v6.8.21 [#1.3] OpsStaffView UI: Mã NV primary ID, Sync Status Bar + Cần đối soát errors, Đồng bộ ngay RBAC, ZERO PII & ZERO Col F', async () => {
  const viewMod = await importEsm('src', 'views', 'ops', 'OpsStaffView.js');

  const sampleListResp = {
    ok: true,
    dataEnv: 'pilot',
    canViewStaffSensitive: false,
    canSyncStaff: true,
    items: [
      {
        staffId: 'NV001',
        fullName: 'Mai Khánh Linh',
        role: 'founder',
        branchCode: 'VPĐN',
        referralCode: 'BOOKTIM',
        email: 'founder@timestravel.vn',
        linkedEmails: ['founder@timestravel.vn'],
        status: 'active',
        loginLocked: false
      },
      {
        staffId: 'NV1000',
        fullName: 'Trần Văn Mười',
        role: 'sales',
        branchCode: 'VPHN',
        referralCode: 'TRANVAN',
        email: 'nv1000@pilot.timestravel.test',
        linkedEmails: ['nv1000@pilot.timestravel.test'],
        status: 'active',
        isPilotDummy: true,
        loginLocked: false
      }
    ],
    syncStatus: {
      status: 'synced',
      lastSyncAt: '2026-12-21T03:30:00.000Z',
      lastGoodSyncAt: '2026-12-21T03:30:00.000Z',
      validCount: 2,
      needsReconcileCount: 2,
      zeroWipeTriggered: false,
      errorRows: [
        {
          rowNumber: 6,
          staffId: '',
          fullName: 'Thiếu mã NV',
          email: 'missing@pilot.timestravel.test',
          reasonCode: 'MISSING_STAFF_ID',
          reasonText: 'Thiếu mã nhân viên (bắt buộc cấu trúc NV + tối thiểu 3 chữ số, ví dụ NV001)'
        },
        {
          rowNumber: 8,
          staffId: 'NV050',
          fullName: 'Bàn giao email',
          email: 'founder@timestravel.vn',
          reasonCode: 'EMAIL_COLLIDES_WITH_OTHER_STAFF',
          reasonText: 'Email trùng hoặc bàn giao từ mã NV khác — khóa ghép tự động, giữ tách lịch sử đơn/KPI'
        }
      ]
    }
  };

  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const doc = win.document;
  try {
    // 1. Authorized SuperAdmin view
    const hostAdmin = doc.createElement('div');
    doc.body.appendChild(hostAdmin);
    let syncClickedCount = 0;
    const unmountAdmin = await viewMod.mountOpsStaffView(hostAdmin, {
      doc,
      rootEl: hostAdmin,
      actor: { email: 'book.timestravel@gmail.com', isSuperAdmin: true, canViewStaff: true, canViewStaffSensitive: true },
      bootstrap: { config: { activeDataEnv: 'pilot' } },
      client: {
        listStaffProfiles: async () => sampleListResp,
        _request: async (path, opts) => {
          if (path === '/api/ops-staff' && opts?.body?.action === 'sync_from_staging_now') {
            syncClickedCount += 1;
            return {
              ok: true,
              applied: true,
              zeroWipeTriggered: false,
              counts: { valid: 2, needs_reconcile: 2 },
              skippedNeedsReconcileCount: 2,
              syncStatus: sampleListResp.syncStatus
            };
          }
          return { ok: true };
        }
      },
      onToast: () => {}
    });

    const txt = hostAdmin.textContent || '';
    assert.ok(txt.includes('NV001') && txt.includes('NV1000'), 'Must prominently show canonical Mã NV');
    assert.ok(hostAdmin.querySelector('[data-ops-staff-sync-bar]'), 'Must render Sync Status Bar');
    assert.ok(txt.includes('21/12/2026 10:30'), 'Must format last updated time in GMT+7');
    assert.ok(txt.includes('Hợp lệ: 2') && txt.includes('Cần đối soát: 2'));
    assert.ok(hostAdmin.querySelector('[data-ops-staff-sync-errors]'), 'Must display detailed Cần đối soát error rows table');
    assert.ok(txt.includes('MISSING_STAFF_ID') && txt.includes('EMAIL_COLLIDES_WITH_OTHER_STAFF'));
    assert.ok(txt.includes('Quy tắc hoa hồng cột F đang được Kế toán quản lý trên Sheet, chưa mở hiển thị trên web ở đợt này'));

    // Click "Đồng bộ ngay"
    const syncBtn = hostAdmin.querySelector('[data-ops-staff-sync-now="true"]');
    assert.ok(syncBtn && !syncBtn.disabled, 'Authorized user must see enabled "Đồng bộ ngay" button');
    syncBtn.click();
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(syncClickedCount, 1, 'Clicking "Đồng bộ ngay" must invoke sync_from_staging_now');

    // Open Profile Modal and confirm ZERO PII inputs & ZERO Col F fields even for SuperAdmin
    const detailBtn = Array.from(hostAdmin.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Chi tiết');
    assert.ok(detailBtn);
    detailBtn.click();
    const modalText = hostAdmin.querySelector('.ops-modal')?.textContent || '';
    assert.equal(modalText.includes('Số CCCD'), false, 'Profile modal must NEVER render CCCD input');
    assert.equal(modalText.includes('Số tài khoản ngân hàng'), false, 'Profile modal must NEVER render bank account input');
    assert.equal(modalText.includes('SĐT cá nhân'), false, 'Profile modal must NEVER render personal phone input');
    assert.ok(modalText.includes('Quy tắc hoa hồng cột F đang được Kế toán quản lý trên Sheet'));

    unmountAdmin();

    // 2. Read-only persona view -> "Đồng bộ ngay" MUST be hidden/locked
    const hostRo = doc.createElement('div');
    doc.body.appendChild(hostRo);
    const unmountRo = await viewMod.mountOpsStaffView(hostRo, {
      doc,
      rootEl: hostRo,
      actor: { email: 'book.timestravel@gmail.com', canViewStaff: true, isPersonaReadOnly: true },
      bootstrap: { config: { activeDataEnv: 'pilot' } },
      client: {
        listStaffProfiles: async () => ({ ...sampleListResp, canSyncStaff: false })
      },
      onToast: () => {}
    });

    assert.equal(hostRo.querySelector('[data-ops-staff-sync-now="true"]'), null, 'Read-only user must NOT see Đồng bộ ngay button');
    assert.ok(hostRo.querySelector('[data-ops-staff-sync-readonly="true"]'), 'Read-only user must see read-only lock badge');
    assert.equal(hostRo.querySelector('[data-ops-staff-add="true"]'), null, 'Read-only user must NOT see Add Staff button');
    unmountRo();
  } finally {
    await win.happyDOM.close();
  }
});

test('v6.8.21 [#1.4] Hygiene Guard: Zero Emoji Unicode & Zero External CDN across w1-staff-core owned files', () => {
  const strictEmojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  for (const rel of [
    'functions/api/ops-staff.js',
    'src/views/ops/OpsStaffView.js',
    'tests/v6821_staff_sync.test.cjs'
  ]) {
    const content = read(rel);
    assert.equal(strictEmojiRe.test(content), false, `Zero-Emoji violation in ${rel}`);
    if (!rel.startsWith('tests/')) {
      assert.equal(cdnRe.test(content), false, `Zero-CDN violation in ${rel}`);
    }
  }
});
