'use strict';

/**
 * Times Travel CTV v6.11.8 (The 28 Dot 1 - #4 Backend & NV024 - w1-staff-nv024-api)
 * Comprehensive Test Suite for ops-staff.js + StaffDirectoryRules + NV024 Composite Key Split:
 *   TC01: [4.1] classifyStaffImportRows isolates active NV024 (Nguyễn Thị Thu Hiền) from immutable
 *         HIST:NV024:29 (Lê Thị Bích Mai), while hard-blocking unauthorized NV024 reuse or HIST overwrite
 *   TC02: [4.1] End-to-End API ops-staff.js (sync_from_staging_now & upsert): never merges/overwrites/deletes
 *         HIST:NV024:29; rejects unauthorized NV024/HIST upsert with HTTP 409 HISTORICAL_CODE_REASSIGN_FORBIDDEN
 *   TC03: [4.1]-[4.3] parseStaffSheetWithOfficeSections + buildPublicDirectoryPayload + exportCleanWorkDirectory
 *         + listPublicSalesDirectory enforce active-only filter, hide all 5 departed/paused staff, apply exact
 *         phone/email/role overrides (Phương Linh, Lệ Trinh, Hà Nhân, Hải Anh, Thu Hiền, 0 "thử việc", verified 0-prefix only)
 *   TC04: [4.1]-[4.3] End-to-End API sync_staff_branches_from_sheet publishes clean normalized portal_private/directory
 *         and preserves HIST:NV024:29 completely untouched in ops_staff_profiles
 *   TC05: Hygiene guard (Zero Unicode Emoji & Zero External CDN across all w1-staff-nv024-api owned files)
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

function makeRsa(kid = 'kid-v6118-nv024') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa();

async function mintJwt(edgeAuth, pem, kid, { uid = 'u_sa', email = 'book.timestravel@gmail.com', role = 'super_admin', isSuperAdmin = true } = {}) {
  const iat = Math.floor(Date.now() / 1000) - 5;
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

function makeMockPlatform(edgeAuth, pubJwk, { sheetTabs = [], sheetValues = [] } = {}) {
  const docs = new Map();
  const calls = [];
  let txSeq = 1;
  const prefix = 'projects/timestravelctv/databases/(default)/documents/';

  const setDoc = (rel, data) => docs.set(rel, structuredClone(data));
  const getDoc = (rel) => (docs.has(rel) ? structuredClone(docs.get(rel)) : null);

  function toPayload(rel, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `${prefix}${rel}`,
      fields,
      updateTime: '2026-12-27T06:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput || '');
    const method = String(init.method || 'GET').toUpperCase();
    calls.push({ url, method, body: init.body || '' });

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v6118-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.includes('sheets.googleapis.com/v4/spreadsheets/') && url.includes('fields=sheets')) {
      return new Response(JSON.stringify({ sheets: sheetTabs }), { status: 200 });
    }
    if (url.includes('sheets.googleapis.com/v4/spreadsheets/') && url.includes('/values/')) {
      return new Response(JSON.stringify({ values: sheetValues }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      return new Response('{}', { status: 200 });
    }
    if (url.endsWith(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const out = (body.documents || []).map((full) => {
        const rel = full.startsWith(prefix) ? full.slice(prefix.length) : full;
        if (docs.has(rel)) return { found: toPayload(rel, docs.get(rel)) };
        return { missing: full };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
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

  return { docs, calls, setDoc, getDoc, fetcher };
}

test('v6.11.8 [TC01] classifyStaffImportRows isolates active NV024 Thu Hien vs immutable HIST:NV024:29 Bich Mai and blocks unauthorized NV024 reuse', async () => {
  const staffMod = await importEsm('functions', 'api', 'ops-staff.js');

  const existing = [
    {
      staffId: 'NV024',
      stableKey: 'HIST:NV024:29',
      webStaffUid: 'uid_hist_nv024_row29',
      fullName: 'Lê Thị Bích Mai',
      branchCode: 'VPĐN',
      status: 'departed',
      readOnlyHistory: true,
      allowAutoMerge: false,
      allowReassign: false
    }
  ];

  // 1. Clean batch containing BOTH active Nguyễn Thị Thu Hiền (NV024) AND departed Lê Thị Bích Mai (NV024, even without explicit stableKey)
  const cleanRes = staffMod.classifyStaffImportRows([
    {
      rowNumber: 24,
      staffId: 'NV024',
      fullName: 'Nguyễn Thị Thu Hiền',
      email: 'thuhien.nv024@pilot.timestravel.test',
      branchCode: 'VPHN',
      role: 'sales',
      status: 'ĐANG LÀM'
    },
    {
      rowNumber: 29,
      staffId: 'NV024',
      fullName: 'Lê Thị Bích Mai',
      email: '',
      branchCode: 'VPĐN',
      role: 'sales',
      status: 'ĐÃ NGHỈ'
    }
  ], existing, { strictRequireStaffId: true });

  assert.equal(cleanRes.needs_reconcile.length, 0, 'Thu Hien active NV024 + Bich Mai departed NV024 must NOT conflict');

  const thuHienRow = cleanRes.keep_code.find((r) => r.normalized.fullName === 'Nguyễn Thị Thu Hiền');
  assert.ok(thuHienRow, 'Nguyễn Thị Thu Hiền must land cleanly in keep_code as new active NV024');
  assert.equal(thuHienRow.normalized.staffId, 'NV024');
  assert.equal(thuHienRow.normalized.stableKey, 'NV024');
  assert.equal(thuHienRow.normalized.webStaffUid, 'staff_uid_nv024_active');
  assert.equal(thuHienRow.normalized.readOnlyHistory, false);
  assert.equal(thuHienRow.normalized.isHistoricalKey, false);

  const bichMaiRow = cleanRes.keep_code.find((r) => r.normalized.fullName === 'Lê Thị Bích Mai');
  assert.ok(bichMaiRow, 'Lê Thị Bích Mai must stay cleanly keyed at HIST:NV024:29');
  assert.equal(bichMaiRow.normalized.staffId, 'HIST:NV024:29');
  assert.equal(bichMaiRow.normalized.stableKey, 'HIST:NV024:29');
  assert.equal(bichMaiRow.normalized.webStaffUid, 'uid_hist_nv024_row29');
  assert.equal(bichMaiRow.normalized.readOnlyHistory, true);
  assert.equal(bichMaiRow.normalized.allowAutoMerge, false);
  assert.equal(bichMaiRow.normalized.mappingStatus, 'LOCKED_HISTORICAL_DEPARTED');

  // 2. Unauthorized stranger trying to take NV024 OR trying to reactivate/overwrite HIST:NV024:29 -> HARD BLOCK
  const badRes = staffMod.classifyStaffImportRows([
    {
      rowNumber: 35,
      staffId: 'NV024',
      fullName: 'Trần Văn Người Lạ',
      email: 'nguoila@pilot.timestravel.test',
      branchCode: 'VPHN',
      role: 'sales',
      status: 'ĐANG LÀM'
    },
    {
      rowNumber: 36,
      staffId: 'NV024',
      stableKey: 'HIST:NV024:29',
      fullName: 'Lê Thị Bích Mai',
      email: 'bichmai.reactivate@pilot.timestravel.test',
      branchCode: 'VPĐN',
      role: 'sales',
      status: 'ĐANG LÀM'
    }
  ], existing, { strictRequireStaffId: true });

  assert.equal(badRes.keep_code.length, 0);
  assert.equal(badRes.update_profile.length, 0);
  assert.equal(badRes.needs_reconcile.length, 2);
  const byRow = new Map(badRes.errorRows.map((e) => [e.rowNumber, e]));
  assert.equal(byRow.get(35).reasonCode, 'HISTORICAL_CODE_REASSIGN_FORBIDDEN');
  assert.equal(byRow.get(36).reasonCode, 'HISTORICAL_CODE_REASSIGN_FORBIDDEN');
});

test('v6.11.8 [TC02] End-to-End API ops-staff.js: sync_from_staging_now & upsert preserve HIST:NV024:29 untouched and block unauthorized NV024/HIST mutations (409)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const staffMod = await importEsm('functions', 'api', 'ops-staff.js');

  edgeAuth.clearEdgeAuthCachesForTest();
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v6118-nv024-secret'
  };

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  // Seed locked historical record for Lê Thị Bích Mai (MUST NEVER be merged, overwritten, or deleted)
  plat.setDoc('ops_staff_profiles/HIST:NV024:29', {
    staffId: 'HIST:NV024:29',
    stableKey: 'HIST:NV024:29',
    webStaffUid: 'uid_hist_nv024_row29',
    dataEnv: 'pilot',
    fullName: 'Lê Thị Bích Mai',
    branchCode: 'VPĐN',
    role: 'sales',
    status: 'departed',
    readOnlyHistory: true,
    allowAutoMerge: false,
    allowReassign: false,
    historicalLedger2026: 'IMMUTABLE_2026_HISTORY'
  });

  plat.setDoc('ops_system_config/staff_roster_staging', {
    dataEnv: 'pilot',
    workbookId: '1juM5OYRNt3qdn-octltaa4UtN1662DtBv_aOslxO7R0',
    stagedAt: '2026-12-27T06:00:00Z',
    rows: [
      {
        rowNumber: 24,
        staffId: 'NV024',
        fullName: 'Nguyễn Thị Thu Hiền',
        title: 'Sales thử việc',
        email: 'thuhien.nv024@pilot.timestravel.test',
        branchCode: 'VPHN',
        role: 'sales',
        status: 'ĐANG LÀM'
      },
      {
        rowNumber: 29,
        staffId: 'NV024',
        stableKey: 'HIST:NV024:29',
        fullName: 'Lê Thị Bích Mai',
        email: '',
        branchCode: 'VPĐN',
        role: 'sales',
        status: 'ĐÃ NGHỈ'
      }
    ]
  });

  const adminJwt = await mintJwt(edgeAuth, pem, kid);
  const postStaff = (payload) => staffMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-staff', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),
    env,
    fetcher: plat.fetcher
  });

  // 1. sync_from_staging_now creates active NV024 for Nguyễn Thị Thu Hiền while leaving HIST:NV024:29 100% untouched
  const syncRes = await (await postStaff({ action: 'sync_from_staging_now', dataEnv: 'pilot' })).json();
  assert.equal(syncRes.ok, true);
  assert.equal(syncRes.applied, true);
  assert.deepEqual(syncRes.committed.keep_code, ['NV024']);

  const activeNv024 = plat.getDoc('ops_staff_profiles/NV024');
  assert.ok(activeNv024, 'Active ops_staff_profiles/NV024 must be created for Nguyễn Thị Thu Hiền');
  assert.equal(activeNv024.fullName, 'Nguyễn Thị Thu Hiền');
  assert.equal(activeNv024.webStaffUid, 'staff_uid_nv024_active');
  assert.equal(activeNv024.readOnlyHistory, false);
  assert.equal(activeNv024.status, 'active');

  const histNv024 = plat.getDoc('ops_staff_profiles/HIST:NV024:29');
  assert.ok(histNv024, 'Historical ops_staff_profiles/HIST:NV024:29 MUST NOT be deleted');
  assert.equal(histNv024.fullName, 'Lê Thị Bích Mai');
  assert.equal(histNv024.webStaffUid, 'uid_hist_nv024_row29');
  assert.equal(histNv024.readOnlyHistory, true);
  assert.equal(histNv024.historicalLedger2026, 'IMMUTABLE_2026_HISTORY', 'Historical record MUST NOT be overwritten or merged');

  // 2. upsert trying to overwrite HIST:NV024:29 -> HTTP 409 HISTORICAL_CODE_REASSIGN_FORBIDDEN
  const overwriteHistRes = await postStaff({
    action: 'upsert',
    dataEnv: 'pilot',
    profile: {
      staffId: 'HIST:NV024:29',
      fullName: 'Người Muốn Ghi Đè Lịch Sử',
      email: 'overwrite@pilot.timestravel.test',
      status: 'active'
    }
  });
  assert.equal(overwriteHistRes.status, 409);
  assert.equal((await overwriteHistRes.json()).error, 'HISTORICAL_CODE_REASSIGN_FORBIDDEN');

  // 3. upsert trying to reassign NV024 to an unauthorized stranger -> HTTP 409 HISTORICAL_CODE_REASSIGN_FORBIDDEN
  const reassignNv024Res = await postStaff({
    action: 'upsert',
    dataEnv: 'pilot',
    profile: {
      staffId: 'NV024',
      fullName: 'Người Lạ Cố Tái Gán NV024',
      email: 'stranger@pilot.timestravel.test',
      status: 'active'
    }
  });
  assert.equal(reassignNv024Res.status, 409);
  assert.equal((await reassignNv024Res.json()).error, 'HISTORICAL_CODE_REASSIGN_FORBIDDEN');
  assert.equal(plat.getDoc('ops_staff_profiles/NV024').fullName, 'Nguyễn Thị Thu Hiền');
});

test('v6.11.8 [TC03] parseStaffSheetWithOfficeSections, buildPublicDirectoryPayload, exportCleanWorkDirectory & listPublicSalesDirectory enforce [4.1]-[4.3]', async () => {
  const staffMod = await importEsm('functions', 'api', 'ops-staff.js');

  const sheetRows = [
    ['STT', 'HỌ VÀ TÊN', 'CHỨC VỤ', 'SĐT', 'CMT', 'EMAIL CÔNG TY', 'GMAIL', 'TRẠNG THÁI'],
    ['VP PHÚ THỌ'],
    ['1', 'Mai Khánh Linh', 'Founder & DOS', '0969024222', '001122334455', 'founder@timestravel.vn', 'founder.personal@gmail.com', 'ĐANG LÀM'],
    ['7', 'Nguyễn Thị Phương Linh', 'AGM / Kế toán thanh toán', '0988111222', '', 'ados@timestravel.vn', 'pl.old@gmail.com', 'ĐANG LÀM'],
    ['VP ĐÀ NẴNG'],
    ['12', 'Nguyễn Minh Thắng', 'Sales Executive', '705234229', '', 'sales10@timestravel.vn', '', 'ĐANG LÀM'],
    ['14', 'Nguyễn Thị Lệ Trinh', 'Sales Executive', '0912162048', '', '', 'letrinh.personal@gmail.com', 'ĐANG LÀM'],
    ['15', 'Huỳnh Thị Hà Nhân', 'Sales thử việc', '0707366570', '', '', 'hanhan.personal@gmail.com', 'ĐANG LÀM'],
    ['25', 'Lê Thị Bích Mai', 'Sales Executive', '0905123456', '', 'old.nv024@timestravel.vn', '', 'ĐÃ NGHỈ'],
    ['26', 'Chu Ngọc Quỳnh Linh', 'Sales Executive', '0905123457', '', 'old.qlinh@timestravel.vn', '', 'ĐÃ NGHỈ'],
    ['27', 'Đặng Thị Xuân', 'Sales Executive', '0905123458', '', 'old.xuan@timestravel.vn', '', 'TẠM NGHỈ'],
    ['VP HÀ NỘI'],
    ['23', 'Đỗ Hải Anh', 'Sales thử việc', '947438418', '', '', 'haianh.personal@gmail.com', 'ĐANG LÀM'],
    ['24', 'Nguyễn Thị Thu Hiền', 'Sales thử việc', '339322453', '', '', 'thuhien.personal@gmail.com', 'ĐANG LÀM'],
    ['28', 'Đỗ Ngọc Sơn', 'Sales Executive', '0905123459', '', 'old.son@timestravel.vn', '', 'ĐÃ NGHỈ'],
    ['29', 'Vũ Thị Linh', 'Sales Executive', '0905123460', '', 'old.vlinh@timestravel.vn', '', 'TẠM NGHỈ'],
    ['30', 'Trần Thị Kiểm Chứng', 'Sales thử việc', '912345678', '', '', 'unverified.gmail@gmail.com', 'ĐANG LÀM']
  ];

  const parsed = staffMod.parseStaffSheetWithOfficeSections(sheetRows);

  // Verify NV024 composite isolation in parser output
  const thuHienParsed = parsed.find((x) => x.name === 'Nguyễn Thị Thu Hiền');
  const bichMaiParsed = parsed.find((x) => x.name === 'Lê Thị Bích Mai');
  assert.ok(thuHienParsed && bichMaiParsed);
  assert.equal(thuHienParsed.staffId, 'NV024');
  assert.equal(thuHienParsed.stableKey, 'NV024');
  assert.equal(thuHienParsed.webStaffUid, 'staff_uid_nv024_active');
  assert.equal(thuHienParsed.readOnlyHistory, false);
  assert.equal(thuHienParsed.activeForPublicDirectory, true);

  assert.equal(bichMaiParsed.stableKey, 'HIST:NV024:29');
  assert.equal(bichMaiParsed.webStaffUid, 'uid_hist_nv024_row29');
  assert.equal(bichMaiParsed.readOnlyHistory, true);
  assert.equal(bichMaiParsed.activeForPublicDirectory, false);

  // Verify public directory payload built from parsed sheet entries
  const pubDir = staffMod.buildPublicDirectoryPayload(parsed, { companyName: 'TIMES TRAVEL' }, { ensureVerifiedActiveStaff: true });
  const byName = new Map(pubDir.staff.map((s) => [s.name, s]));

  // [4.1] All 5 ĐÃ NGHỈ & TẠM NGHỈ staff MUST be hidden from public directory
  for (const hiddenName of ['Lê Thị Bích Mai', 'Chu Ngọc Quỳnh Linh', 'Đặng Thị Xuân', 'Đỗ Ngọc Sơn', 'Vũ Thị Linh']) {
    assert.equal(byName.has(hiddenName), false, `Departed/paused staff "${hiddenName}" MUST be hidden from public directory`);
  }

  // [4.3] Phương Linh verified phone 0342.973.982 (0342973982)
  const phuongLinh = byName.get('Nguyễn Thị Phương Linh');
  assert.ok(phuongLinh);
  assert.equal(phuongLinh.phone, '0342.973.982');
  assert.equal(phuongLinh.phoneRaw, '0342973982');
  assert.equal(phuongLinh.zaloPhone, '0342973982');
  assert.equal(phuongLinh.email, 'ados@timestravel.vn');

  // [4.3] Lệ Trinh verified email sales12@timestravel.vn
  const leTrinh = byName.get('Nguyễn Thị Lệ Trinh');
  assert.ok(leTrinh);
  assert.equal(leTrinh.email, 'sales12@timestravel.vn');
  assert.equal(leTrinh.canEmail, true);

  // [4.3] Verified missing leading '0' phones restored ONLY for official verified 3 numbers
  const minhThang = byName.get('Nguyễn Minh Thắng');
  assert.equal(minhThang.phone, '0705.234.229');
  assert.equal(minhThang.phoneRaw, '0705234229');

  const haiAnh = byName.get('Đỗ Hải Anh');
  assert.equal(haiAnh.phone, '0947.438.418');
  assert.equal(haiAnh.phoneRaw, '0947438418');
  assert.equal(haiAnh.role, 'Sales · Hà Nội');
  assert.equal(haiAnh.email, '');
  assert.equal(haiAnh.canEmail, false);

  const thuHien = byName.get('Nguyễn Thị Thu Hiền');
  assert.equal(thuHien.staffId, 'NV024');
  assert.equal(thuHien.phone, '0339.322.453');
  assert.equal(thuHien.phoneRaw, '0339322453');
  assert.equal(thuHien.role, 'Sales · Hà Nội');
  assert.equal(thuHien.email, '');
  assert.equal(thuHien.canEmail, false);

  // [4.2] Hà Nhân visible as "Sales · Đà Nẵng", missing company email stays ''
  const haNhan = byName.get('Huỳnh Thị Hà Nhân');
  assert.ok(haNhan);
  assert.equal(haNhan.role, 'Sales · Đà Nẵng');
  assert.equal(haNhan.email, '');
  assert.equal(haNhan.canEmail, false);

  // [4.3] Unverified 9-digit number (912345678) MUST NOT get arbitrary leading '0', and personal gmail MUST NOT leak!
  const unverifiedStaff = byName.get('Trần Thị Kiểm Chứng');
  assert.ok(unverifiedStaff);
  assert.equal(unverifiedStaff.phoneRaw, '912345678', 'Must NOT prepend 0 to unverified 9-digit numbers');
  assert.equal(unverifiedStaff.email, '', 'Missing company email MUST keep email empty instead of leaking personal gmail');
  assert.equal(unverifiedStaff.role, 'Sales · Hà Nội');

  // [4.2] ZERO "thử việc" anywhere in public directory roles/titles
  for (const s of pubDir.staff) {
    assert.equal(/thử\s*việc|thu\s*viec|probation/i.test(`${s.role} ${s.roleDisplay}`), false, `Found probation text on ${s.name}: ${s.role}`);
  }

  // Verify exportCleanWorkDirectory & listPublicSalesDirectory apply the same active filter & overrides
  const hrProfiles = [
    { staffId: 'NV007', fullName: 'Nguyễn Thị Phương Linh', title: 'AGM', role: 'agm', branch: 'VP Phú Thọ', branchCode: 'VPPT', status: 'active', workEmail: 'ados@timestravel.vn', workPhone: '0988111222', workZalo: '0988111222' },
    { staffId: 'NV014', fullName: 'Nguyễn Thị Lệ Trinh', title: 'Sales Executive', role: 'sales', branch: 'VP Đà Nẵng', branchCode: 'VPĐN', status: 'active', workEmail: '', workPhone: '0912162048', workZalo: '0912162048' },
    { staffId: 'NV015', fullName: 'Huỳnh Thị Hà Nhân', title: 'Sales thử việc', role: 'sales', branch: 'VP Đà Nẵng', branchCode: 'VPĐN', status: 'active', workEmail: '', workPhone: '0707366570', workZalo: '0707366570' },
    { staffId: 'NV024', fullName: 'Nguyễn Thị Thu Hiền', title: 'Sales thử việc', role: 'sales', branch: 'VP Hà Nội', branchCode: 'VPHN', status: 'active', workEmail: '', workPhone: '339322453', workZalo: '339322453' },
    { staffId: 'HIST:NV024:29', stableKey: 'HIST:NV024:29', fullName: 'Lê Thị Bích Mai', title: 'Sales', role: 'sales', branch: 'VP Đà Nẵng', status: 'departed', readOnlyHistory: true, workEmail: 'old@timestravel.vn', workPhone: '0905123456' },
    { staffId: 'NV027', fullName: 'Đặng Thị Xuân', title: 'Sales', role: 'sales', branch: 'VP Đà Nẵng', status: 'TẠM NGHỈ', workEmail: 'xuan@timestravel.vn', workPhone: '0905123458' }
  ];

  const cleanWork = staffMod.exportCleanWorkDirectory(hrProfiles);
  assert.equal(cleanWork.totalActive, 4);
  assert.equal(cleanWork.excludedCount, 2);
  const plWork = cleanWork.entries.find((e) => e.name === 'Nguyễn Thị Phương Linh');
  assert.equal(plWork.workPhone, '0342.973.982');
  assert.equal(plWork.workZalo, '0342973982');
  const ltWork = cleanWork.entries.find((e) => e.name === 'Nguyễn Thị Lệ Trinh');
  assert.equal(ltWork.workEmail, 'sales12@timestravel.vn');
  const hienWork = cleanWork.entries.find((e) => e.name === 'Nguyễn Thị Thu Hiền');
  assert.equal(hienWork.title, 'Sales · Hà Nội');
  assert.equal(hienWork.workPhone, '0339.322.453');
  assert.equal(hienWork.workEmail, '');

  const pubSales = staffMod.listPublicSalesDirectory(hrProfiles);
  assert.deepEqual(pubSales.map((s) => s.name), ['Nguyễn Thị Lệ Trinh', 'Huỳnh Thị Hà Nhân', 'Nguyễn Thị Thu Hiền']);
  assert.equal(pubSales[0].workEmail, 'sales12@timestravel.vn');
  assert.equal(pubSales[1].title, 'Sales · Đà Nẵng');
  assert.equal(pubSales[2].title, 'Sales · Hà Nội');
  assert.equal(pubSales[2].staffId, 'NV024');
});

test('v6.11.8 [TC04] End-to-End API sync_staff_branches_from_sheet publishes clean portal_private/directory and preserves HIST:NV024:29 untouched', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const staffMod = await importEsm('functions', 'api', 'ops-staff.js');

  edgeAuth.clearEdgeAuthCachesForTest();
  const { pem, pubJwk, kid } = SHARED_RSA;

  const sheetValues = [
    ['STT', 'HỌ VÀ TÊN', 'CHỨC VỤ', 'SĐT', 'CMT', 'EMAIL CÔNG TY', 'GMAIL', 'TRẠNG THÁI'],
    ['VP PHÚ THỌ'],
    ['7', 'Nguyễn Thị Phương Linh', 'AGM / Kế toán thanh toán', '0988000111', '', 'ados@timestravel.vn', '', 'ĐANG LÀM'],
    ['VP ĐÀ NẴNG'],
    ['14', 'Nguyễn Thị Lệ Trinh', 'Sales Executive', '0912162048', '', '', 'trinh@gmail.com', 'ĐANG LÀM'],
    ['15', 'Huỳnh Thị Hà Nhân', 'Sales thử việc', '0707366570', '', '', 'nhan@gmail.com', 'ĐANG LÀM'],
    ['25', 'Lê Thị Bích Mai', 'Sales Executive', '0905123456', '', 'old.nv024@timestravel.vn', '', 'ĐÃ NGHỈ'],
    ['26', 'Chu Ngọc Quỳnh Linh', 'Sales Executive', '0905123457', '', '', '', 'ĐÃ NGHỈ'],
    ['27', 'Đặng Thị Xuân', 'Sales Executive', '0905123458', '', '', '', 'TẠM NGHỈ'],
    ['VP HÀ NỘI'],
    ['23', 'Đỗ Hải Anh', 'Sales thử việc', '947438418', '', '', 'haianh@gmail.com', 'ĐANG LÀM'],
    ['24', 'Nguyễn Thị Thu Hiền', 'Sales thử việc', '339322453', '', '', 'thuhien@gmail.com', 'ĐANG LÀM'],
    ['28', 'Đỗ Ngọc Sơn', 'Sales Executive', '0905123459', '', '', '', 'ĐÃ NGHỈ'],
    ['29', 'Vũ Thị Linh', 'Sales Executive', '0905123460', '', '', '', 'TẠM NGHỈ']
  ];

  const plat = makeMockPlatform(edgeAuth, pubJwk, {
    sheetTabs: [{ properties: { title: 'THÔNG TIN LIÊN HỆ', sheetId: 0 } }],
    sheetValues
  });
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v6118-sheet-sync-secret'
  };

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live' });
  plat.setDoc('ops_staff_profiles/HIST:NV024:29', {
    staffId: 'HIST:NV024:29',
    stableKey: 'HIST:NV024:29',
    webStaffUid: 'uid_hist_nv024_row29',
    dataEnv: 'live',
    fullName: 'Lê Thị Bích Mai',
    branch: 'VP Đà Nẵng',
    branchCode: 'VPĐN',
    status: 'departed',
    readOnlyHistory: true,
    allowAutoMerge: false
  });
  plat.setDoc('ops_staff_profiles/NV024', {
    staffId: 'NV024',
    stableKey: 'NV024',
    webStaffUid: 'staff_uid_nv024_active',
    dataEnv: 'live',
    fullName: 'Nguyễn Thị Thu Hiền',
    branch: '',
    branchCode: '',
    status: 'active',
    readOnlyHistory: false
  });
  // Stale portal_private/directory containing departed staff & old Phương Linh phone
  plat.setDoc('portal_private/directory', {
    json: JSON.stringify({
      companyName: 'CÔNG TY TNHH TIMES TRAVEL VIỆT NAM',
      hotline: '0969.024.222',
      staff: [
        { name: 'Lê Thị Bích Mai', staffId: 'NV024', phone: '0905.123.456' },
        { name: 'Nguyễn Thị Phương Linh', staffId: 'NV007', phone: '0988.000.111', facebook: 'https://fb.example/pl' }
      ]
    })
  });

  const adminJwt = await mintJwt(edgeAuth, pem, kid);
  const res = await staffMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-staff', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'sync_staff_branches_from_sheet' })
    }),
    env,
    fetcher: plat.fetcher
  });

  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.ok, true);
  assert.equal(json.publishedPrivateDirectory, true);
  assert.equal(json.activePublicStaffCount, 5);
  assert.equal(json.hiddenInactiveCount, 5);

  // Verify active NV024 branch updated to VPHN while HIST:NV024:29 was NEVER touched
  const nv024After = plat.getDoc('ops_staff_profiles/NV024');
  assert.equal(nv024After.branchCode, 'VPHN');
  assert.equal(nv024After.branch, 'VP Hà Nội');
  const histAfter = plat.getDoc('ops_staff_profiles/HIST:NV024:29');
  assert.equal(histAfter.fullName, 'Lê Thị Bích Mai');
  assert.equal(histAfter.branchCode, 'VPĐN');
  assert.equal(histAfter.readOnlyHistory, true);
  assert.equal(
    plat.calls.some((c) => c.method === 'PATCH' && c.url.includes('HIST%3ANV024%3A29')),
    false,
    'HIST:NV024:29 must NEVER be patched during sheet sync'
  );

  // Verify published portal_private/directory JSON
  const privDirDoc = plat.getDoc('portal_private/directory');
  assert.ok(privDirDoc && typeof privDirDoc.json === 'string');
  const published = JSON.parse(privDirDoc.json);
  assert.equal(published.companyName, 'CÔNG TY TNHH TIMES TRAVEL VIỆT NAM');
  assert.equal(published.staff.length, 5);

  const byName = new Map(published.staff.map((s) => [s.name, s]));
  for (const hidden of ['Lê Thị Bích Mai', 'Chu Ngọc Quỳnh Linh', 'Đặng Thị Xuân', 'Đỗ Ngọc Sơn', 'Vũ Thị Linh']) {
    assert.equal(byName.has(hidden), false, `Published portal_private/directory must exclude "${hidden}"`);
  }
  assert.equal(byName.get('Nguyễn Thị Phương Linh').phone, '0342.973.982');
  assert.equal(byName.get('Nguyễn Thị Phương Linh').phoneRaw, '0342973982');
  assert.equal(byName.get('Nguyễn Thị Phương Linh').facebook, 'https://fb.example/pl');
  assert.equal(byName.get('Nguyễn Thị Lệ Trinh').email, 'sales12@timestravel.vn');
  assert.equal(byName.get('Huỳnh Thị Hà Nhân').role, 'Sales · Đà Nẵng');
  assert.equal(byName.get('Huỳnh Thị Hà Nhân').email, '');
  assert.equal(byName.get('Đỗ Hải Anh').role, 'Sales · Hà Nội');
  assert.equal(byName.get('Đỗ Hải Anh').phoneRaw, '0947438418');
  assert.equal(byName.get('Nguyễn Thị Thu Hiền').staffId, 'NV024');
  assert.equal(byName.get('Nguyễn Thị Thu Hiền').role, 'Sales · Hà Nội');
  assert.equal(byName.get('Nguyễn Thị Thu Hiền').phoneRaw, '0339322453');
  assert.equal(byName.get('Nguyễn Thị Thu Hiền').email, '');
  assert.equal(/thử\s*việc/i.test(privDirDoc.json), false, 'Published directory JSON must contain 0 "thử việc"');

  // Verify direct action publish_public_directory also filters out HIST:NV024:29 and publishes clean portal_private/directory
  const pubActionRes = await staffMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-staff', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'publish_public_directory', dataEnv: 'live' })
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(pubActionRes.status, 200);
  const pubActionJson = await pubActionRes.json();
  assert.equal(pubActionJson.ok, true);
  assert.equal(pubActionJson.publishedPrivateDirectory, true);
  assert.equal(pubActionJson.directory.staff.some((s) => s.name === 'Lê Thị Bích Mai'), false);
  assert.equal(pubActionJson.directory.staff.some((s) => s.name === 'Nguyễn Thị Thu Hiền' && s.staffId === 'NV024'), true);
});

test('v6.11.8 [TC05] Hygiene Guard: Zero Unicode Emoji & Zero External CDN across w1-staff-nv024-api owned files', () => {
  const emojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /https?:\/\/(cdn\.|fonts\.googleapis\.com|fonts\.gstatic\.com|unpkg\.com|jsdelivr\.net|cdnjs\.cloudflare\.com)/i;

  for (const rel of [
    'functions/api/ops-staff.js',
    'tests/v6116_t27_m02_kpi_mapping_core.test.cjs',
    'tests/v6118_staff_nv024_api.test.cjs'
  ]) {
    const src = readRepo(rel);
    assert.equal(emojiRe.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(cdnRe.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});
