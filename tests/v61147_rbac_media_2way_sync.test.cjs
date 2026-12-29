'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const crypto = require('node:crypto');

function importEsm(...parts) {
  return import(pathToFileURL(path.resolve(__dirname, '..', ...parts)).href);
}

function makeRsa(kid = 'kid-rbac-47') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pubJwk = publicKey.export({ format: 'jwk' });
  pubJwk.kid = kid;
  pubJwk.alg = 'RS256';
  pubJwk.use = 'sig';
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  return { kid, pubJwk, pem };
}

async function mintJwt(edgeAuth, pem, kid, claims = {}) {
  const now = Math.floor(Date.now() / 1000);
  const header = edgeAuth.b64uEncodeJson({ alg: 'RS256', typ: 'JWT', kid });
  const payload = edgeAuth.b64uEncodeJson({
    iss: 'https://securetoken.google.com/timestravelctv',
    aud: 'timestravelctv',
    sub: claims.uid || 'uid-test',
    user_id: claims.uid || 'uid-test',
    email: claims.email || 'sales18timestravelhn@gmail.com',
    email_verified: true,
    iat: now - 10,
    exp: now + 3600,
    ...claims
  });
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${header}.${payload}`), pem);
  return `${header}.${payload}.${sig.toString('base64url')}`;
}

test('v6.11.47 [1/5]: buildPortalAdminRecordFromPhanQuyen75Row maps 11 CTV perms 1:1 (AT..BD) and wipes stale AU/AZ for NV024 Thu Hien', async () => {
  const opsStaff = await importEsm('functions', 'api', 'ops-staff.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');

  const perm75 = opsSchema.resolveEffectivePhanQuyen75Permissions({
    staffId: 'NV024',
    stableKey: 'NV024',
    status: 'ĐANG LÀM',
    klvEmail: 'sales18timestravelhn@gmail.com',
    layoutRole: 'Sales',
    orderScope: 'Cá nhân / được giao',
    groups: { F: true, G: true, H: true, I: true, J: true, K: false, L: false, M: true, R: false, S: true },
    detailFlags: {
      AL: true, AM: true, AS: true,
      AT: true, // Giao diện / ảnh = TRUE
      AU: false, // Khuyến mãi / Stop Sales = FALSE
      AV: false,
      AW: false, // Viết / sửa tour = FALSE (MUST NOT be auto-granted by J=TRUE!)
      AX: false, // Sửa giá / ánh xạ = FALSE (MUST NOT be auto-granted!)
      AY: false,
      AZ: false, // AI & Gmail = FALSE
      BA: true, // Nhận đơn / CSKH = TRUE
      BB: false,
      BC: false,
      BD: false
    },
    specialFlags: { BO: true, BX: true }
  });

  // Simulate stale legacy portal_admins record that had AU (deals_stopsales) & AZ (ai_email_connect) stuck TRUE!
  const staleAdminDoc = {
    email: 'sales18timestravelhn@gmail.com',
    staffRole: 'sales',
    perm_design_media: true,
    perm_deals_stopsales: true,
    perm_ai_email_connect: true,
    perm_manage_requests: false
  };

  const built = opsStaff.buildPortalAdminRecordFromPhanQuyen75Row({
    staffId: 'NV024',
    stableKey: 'NV024',
    fullName: 'Nguyễn Thị Thu Hiền',
    title: 'Sales',
    department: 'Phòng sản phẩm',
    branch: 'VP Hà Nội',
    branchLabel: 'VP Hà Nội',
    branchCode: 'VPHN',
    status: 'ĐANG LÀM',
    employmentStatus: 'active',
    isWorking: true,
    isPaused: false,
    isDeparted: false,
    klvEmail: 'sales18timestravelhn@gmail.com',
    layoutRole: 'Sales',
    dataScope: 'own',
    loginAllowed: true,
    effectiveGroups: perm75.effectiveGroups,
    effectivePermissions: perm75.effective
  }, staleAdminDoc);

  // J=TRUE && AT=TRUE -> design_media MUST be true
  assert.equal(built.permissions.design_media, true);
  assert.equal(built.perm_design_media, true);
  // Stale AU & AZ MUST be overwritten to FALSE!
  assert.equal(built.permissions.deals_stopsales, false);
  assert.equal(built.perm_deals_stopsales, false);
  assert.equal(built.permissions.ai_email_connect, false);
  assert.equal(built.perm_ai_email_connect, false);
  // AW (write_content) & AX (edit_hotel_sync) MUST NOT be auto-granted by J+AT!
  assert.equal(built.permissions.write_content, false);
  assert.equal(built.perm_write_content, false);
  assert.equal(built.permissions.edit_hotel_sync, false);
  assert.equal(built.perm_edit_hotel_sync, false);
  // BA (manage_requests) MUST become true
  assert.equal(built.permissions.manage_requests, true);
  assert.equal(built.perm_manage_requests, true);
  // Parent group J=FALSE must turn OFF AT even if AT cell were true
  const permJOff = opsSchema.resolveEffectivePhanQuyen75Permissions({
    staffId: 'NV024',
    status: 'ĐANG LÀM',
    klvEmail: 'sales18timestravelhn@gmail.com',
    groups: { F: true, J: false, S: true },
    detailFlags: { AT: true, AW: true },
    specialFlags: {}
  });
  const builtJOff = opsStaff.buildPortalAdminRecordFromPhanQuyen75Row({
    staffId: 'NV024',
    klvEmail: 'sales18timestravelhn@gmail.com',
    isWorking: true,
    loginAllowed: true,
    effectiveGroups: permJOff.effectiveGroups,
    effectivePermissions: permJOff.effective
  }, staleAdminDoc);
  assert.equal(builtJOff.permissions.design_media, false);
  assert.equal(builtJOff.perm_design_media, false);
  assert.equal(builtJOff.permissions.write_content, false);
});

test('v6.11.47 [2/5]: assertMediaWriteAuthorized allows NV024 (Sales) & NV009/NV011 (OP) with J+AT=TRUE for design_media, blocks AW/AX and J/AT=FALSE', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const guards = await importEsm('functions', '_lib', 'opsPolicyGuards.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const rsa = makeRsa('kid-nv024-47');
  const envWithSa = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: rsa.pem
  };

  const adminDb = {
    // NV024 Thu Hien: Sales + J=TRUE, AT=TRUE, AW=FALSE, AX=FALSE
    'sales18timestravelhn@gmail.com': {
      active: true,
      loginLocked: false,
      staffId: 'NV024',
      staffRole: 'sales',
      rbacSource: 'phan_quyen_75col_a_bw',
      permissions: {
        grp_J: true,
        grp_K: false,
        canEditVisualMedia: true,
        col_AT: true,
        design_media: true,
        canWriteEditTour: false,
        col_AW: false,
        write_content: false,
        canEditPriceMapping: false,
        col_AX: false,
        edit_hotel_sync: false
      }
    },
    // NV011 Truc Quynh: Operator + J=TRUE, AT=TRUE
    'touroperators@timestravel.vn': {
      active: true,
      loginLocked: false,
      staffId: 'NV011',
      staffRole: 'operator',
      rbacSource: 'phan_quyen_75col_a_bw',
      permissions: {
        grp_J: true,
        canEditVisualMedia: true,
        col_AT: true,
        design_media: true
      }
    },
    // Normal Sales NV003 without J/AT -> MUST be 403
    'smpt@timestravel.vn': {
      active: true,
      loginLocked: false,
      staffId: 'NV003',
      staffRole: 'manager',
      rbacSource: 'phan_quyen_75col_a_bw',
      permissions: {
        grp_J: false,
        canEditVisualMedia: false,
        col_AT: false,
        design_media: false
      }
    }
  };

  const fetcher = async (url) => {
    const s = String(url);
    if (s.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [rsa.pubJwk] }), { status: 200 });
    }
    if (s.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-tok-47' }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };
  const loadAdminFn = async (email) => adminDb[email] || null;

  // NV024 Thu Hien -> 200 on design_media (hotel-media & media-upload)
  const tokNv024 = await mintJwt(edgeAuth, rsa.pem, rsa.kid, { email: 'sales18timestravelhn@gmail.com' });
  const rMedia = await guards.assertMediaWriteAuthorized(
    new Request('https://ctv.timestravel.vn/api/hotel-media', { headers: { Authorization: `Bearer ${tokNv024}` } }),
    envWithSa,
    { fetcher, loadAdminFn, requiredPermissions: ['design_media', 'edit_hotel_sync'] }
  );
  assert.equal(rMedia.ok, true, 'NV024 Thu Hien with J=TRUE & AT=TRUE must be authorized to edit/save media');

  // NV024 Thu Hien -> 403 on AW (write_content) and AX (edit_hotel_sync)
  const rTour = await guards.assertMediaWriteAuthorized(
    new Request('https://ctv.timestravel.vn/api/catalog-writeback', { headers: { Authorization: `Bearer ${tokNv024}` } }),
    envWithSa,
    { fetcher, loadAdminFn, requiredPermissions: ['write_content'] }
  );
  assert.equal(rTour.ok, false);
  assert.equal(rTour.status, 403);

  const rPrice = await guards.assertMediaWriteAuthorized(
    new Request('https://ctv.timestravel.vn/api/catalog-writeback', { headers: { Authorization: `Bearer ${tokNv024}` } }),
    envWithSa,
    { fetcher, loadAdminFn, requiredPermissions: ['edit_hotel_sync'] }
  );
  assert.equal(rPrice.ok, false);
  assert.equal(rPrice.status, 403);

  // NV011 Truc Quynh (operator) -> 200 on design_media
  const tokNv011 = await mintJwt(edgeAuth, rsa.pem, rsa.kid, { email: 'touroperators@timestravel.vn' });
  const rOp = await guards.assertMediaWriteAuthorized(
    new Request('https://ctv.timestravel.vn/api/media-upload', { headers: { Authorization: `Bearer ${tokNv011}` } }),
    envWithSa,
    { fetcher, loadAdminFn, requiredPermissions: ['design_media'] }
  );
  assert.equal(rOp.ok, true, 'NV011 Truc Quynh with J=TRUE & AT=TRUE must be authorized');

  // NV003 without J/AT -> 403
  const tokNv003 = await mintJwt(edgeAuth, rsa.pem, rsa.kid, { email: 'smpt@timestravel.vn' });
  const rDenied = await guards.assertMediaWriteAuthorized(
    new Request('https://ctv.timestravel.vn/api/hotel-media', { headers: { Authorization: `Bearer ${tokNv003}` } }),
    envWithSa,
    { fetcher, loadAdminFn, requiredPermissions: ['design_media', 'edit_hotel_sync'] }
  );
  assert.equal(rDenied.ok, false);
  assert.equal(rDenied.status, 403);
});

test('v6.11.47 [3/5]: Frontend normalizeAdminPermissions, canEditBannerMedia & canEditLandtourCover honor J+AT=TRUE for Sales & ignore stale AU/AZ', async () => {
  const fsCat = await importEsm('src', 'FirestoreCatalog.js');
  const visual = await importEsm('src', 'views', 'VisualEditor.js');
  const ltView = await importEsm('src', 'views', 'LandtourGridView.js');

  const rawDoc = {
    rbacSource: 'phan_quyen_75col_a_bw',
    staffRole: 'sales',
    perm_design_media: false, // stale false!
    perm_deals_stopsales: true, // stale true!
    perm_ai_email_connect: true, // stale true!
    permissions: {
      grp_J: true,
      grp_K: false,
      grp_M: true,
      grp_R: false,
      canEditVisualMedia: true,
      col_AT: true,
      canManagePromoStopSales: false,
      col_AU: false,
      canUseBusinessAiGmail: false,
      col_AZ: false,
      canReceiveCtvRequestsCskh: true,
      col_BA: true
    }
  };
  const norm = fsCat.normalizeAdminPermissions(rawDoc);
  assert.equal(norm.design_media, true);
  assert.equal(norm.deals_stopsales, false);
  assert.equal(norm.ai_email_connect, false);
  assert.equal(norm.manage_requests, true);
  assert.equal(norm.write_content, false);
  assert.equal(norm.edit_hotel_sync, false);

  // VisualEditor banner media & Landtour cover allow NV024 Sales with design_media=true, block Pilot Persona & design_media=false
  assert.equal(visual.canEditBannerMedia({
    staffRole: 'sales',
    user: { staffRole: 'sales', permissions: { design_media: true } }
  }), true);
  assert.equal(visual.canEditBannerMedia({
    staffRole: 'sales',
    pilotPersona: 'ctv',
    user: { staffRole: 'sales', permissions: { design_media: true } }
  }), false);
  assert.equal(visual.canEditBannerMedia({
    staffRole: 'sales',
    user: { staffRole: 'sales', permissions: { design_media: false } }
  }), false);

  assert.equal(ltView.canEditLandtourCover({
    staffRole: 'sales',
    user: { staffRole: 'sales', permissions: { design_media: true } }
  }), true);
  assert.equal(ltView.canEditLandtourCover({
    staffRole: 'sales',
    user: { staffRole: 'sales', permissions: { design_media: false, write_content: false } }
  }), false);
});

test('v6.11.47 [4/5]: writePhanQuyenRowBackToSheet writes direct Sheets API v4 (skipping formula col AL) and queues cleanly on 403', async () => {
  const opsStaff = await importEsm('functions', 'api', 'ops-staff.js');
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  edgeAuth.clearEdgeAuthCachesForTest();
  const rsa = makeRsa('kid-wb-47');
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: rsa.pem
  };

  // Build minimal mock Sheet rows where Row 20 is NV024
  const sheetRows = Array.from({ length: 22 }, () => new Array(40).fill(''));
  sheetRows[2][1] = 'NHÂN VIÊN / MÃ NV';
  sheetRows[19][1] = 'Nguyễn Thị Thu Hiền\nNV024 · HÀ NỘI';
  sheetRows[19][19] = 'NV024';
  sheetRows[19][22] = 'sales18timestravelhn@gmail.com';
  sheetRows[19][36] = 'NV024';

  // Case A: Direct Sheets API 200 OK
  let capturedBatchBody = null;
  const okFetcher = async (url, init = {}) => {
    const s = String(url);
    if (s.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sheets-tok' }), { status: 200 });
    }
    if (s.includes('/values:batchUpdate')) {
      capturedBatchBody = JSON.parse(init.body);
      return new Response(JSON.stringify({ totalUpdatedCells: capturedBatchBody.data.length }), { status: 200 });
    }
    if (s.includes('sheets.googleapis.com/v4/spreadsheets/')) {
      return new Response(JSON.stringify({ values: sheetRows }), { status: 200 });
    }
    return new Response('{}', { status: 200 });
  };

  const resOk = await opsStaff.writePhanQuyenRowBackToSheet(env, 'fs-sa-tok', {
    staffId: 'NV024',
    klvEmail: 'sales18timestravelhn@gmail.com',
    cellPatches: { J: true, AT: true, AU: false, AZ: false, AL: true } // AL is formula -> MUST be skipped!
  }, okFetcher);

  assert.equal(resOk.ok, true);
  assert.equal(resOk.mode, 'direct_sheets_api');
  assert.equal(resOk.rowNumber, 20);
  assert.equal(capturedBatchBody.valueInputOption, 'USER_ENTERED');
  const ranges = capturedBatchBody.data.map((d) => d.range);
  assert.ok(ranges.includes("'PHÂN QUYỀN'!J20"));
  assert.ok(ranges.includes("'PHÂN QUYỀN'!AT20"));
  assert.ok(ranges.includes("'PHÂN QUYỀN'!AU20"));
  assert.ok(ranges.includes("'PHÂN QUYỀN'!AZ20"));
  assert.ok(!ranges.some((r) => r.includes('!AL20')), 'Formula col AL must NEVER be overwritten');

  // Case B: Protected range returns 403 -> automatically queues in Firestore ops_system_config/phan_quyen_web_writeback_queue
  let queuedDocBody = null;
  const fallbackFetcher = async (url, init = {}) => {
    const s = String(url);
    if (s.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sheets-tok' }), { status: 200 });
    }
    if (s.includes('/values:batchUpdate')) {
      return new Response(JSON.stringify({ error: { code: 403, message: 'Protected range' } }), { status: 403 });
    }
    if (s.includes('sheets.googleapis.com/v4/spreadsheets/')) {
      return new Response(JSON.stringify({ values: sheetRows }), { status: 200 });
    }
    if (s.includes('phan_quyen_web_writeback_queue') && init.method === 'PATCH') {
      queuedDocBody = JSON.parse(init.body);
      return new Response(JSON.stringify({ fields: queuedDocBody.fields }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };

  const resQ = await opsStaff.writePhanQuyenRowBackToSheet(env, 'fs-sa-tok', {
    staffId: 'NV024',
    klvEmail: 'sales18timestravelhn@gmail.com',
    cellPatches: { J: true, AT: true, AU: false }
  }, fallbackFetcher);

  assert.equal(resQ.ok, true);
  assert.equal(resQ.mode, 'queued_for_gas_writeback');
  assert.ok(queuedDocBody && queuedDocBody.fields?.itemsJson?.stringValue.includes('"NV024"'));
});

test('v6.11.47 [5/5]: catalog-writeback save_visual_design & patch_design_section allow NV024 (J+AT=TRUE) and block AT=FALSE', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const writeback = await importEsm('functions', 'api', 'catalog-writeback.js');
  edgeAuth.clearEdgeAuthCachesForTest();
  const rsa = makeRsa('kid-vis-47');
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: rsa.pem
  };

  let savedDesignJson = null;
  const fetcher = async (url, init = {}) => {
    const s = String(url);
    if (s.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [rsa.pubJwk] }), { status: 200 });
    }
    if (s.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-tok-vis' }), { status: 200 });
    }
    if (s.includes('/portal_public/design') && init.method === 'PATCH') {
      savedDesignJson = JSON.parse(init.body).fields.json.stringValue;
      return new Response(JSON.stringify({ fields: {} }), { status: 200 });
    }
    if (s.includes('/portal_public/design')) {
      return new Response(JSON.stringify({
        fields: { json: { stringValue: JSON.stringify({ designRev: 5, heroEnabled: true }) } }
      }), { status: 200 });
    }
    if (s.includes('/portal_public/stamp')) {
      return new Response(JSON.stringify({ fields: {} }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };

  const nv024Token = await mintJwt(edgeAuth, rsa.pem, rsa.kid, { email: 'sales18timestravelhn@gmail.com' });
  const loadAdminNv024 = async () => ({
    active: true,
    loginLocked: false,
    staffRole: 'sales',
    rbacSource: 'phan_quyen_75col_a_bw',
    permissions: { grp_J: true, canEditVisualMedia: true, col_AT: true, design_media: true }
  });
  const resOk = await writeback.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/catalog-writeback', {
      method: 'POST',
      headers: { Authorization: `Bearer ${nv024Token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'patch_design_section', sectionKey: 'heroAutoplayMs', partialValue: 6000 })
    }),
    env,
    fetcher,
    loadAdminFn: loadAdminNv024
  });
  assert.equal(resOk.status, 200);
  const bodyOk = await resOk.json();
  assert.equal(bodyOk.ok, true);
  assert.equal(bodyOk.design.heroAutoplayMs, 6000);
  assert.ok(savedDesignJson && savedDesignJson.includes('"heroAutoplayMs":6000'));

  // Without AT=TRUE -> 403
  const loadAdminNoAt = async () => ({
    active: true,
    loginLocked: false,
    staffRole: 'sales',
    rbacSource: 'phan_quyen_75col_a_bw',
    permissions: { grp_J: true, canEditVisualMedia: false, col_AT: false, design_media: false }
  });
  const resDenied = await writeback.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/catalog-writeback', {
      method: 'POST',
      headers: { Authorization: `Bearer ${nv024Token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'patch_design_section', sectionKey: 'heroAutoplayMs', partialValue: 7000 })
    }),
    env,
    fetcher,
    loadAdminFn: loadAdminNoAt
  });
  assert.equal(resDenied.status, 403);
});
