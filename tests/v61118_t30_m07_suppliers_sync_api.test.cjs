'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));
const readText = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com)/i;

const MASTER_SHEET_ID = '1q7UoFMxJuRDv9nFxftRk5lcj0p7djBlpHCjVtWTTK20';
const CREDIT_OPENING_SHEET_ID = '16EhguxB7H6duNHSt9_50t_wZXAKShW4Y7T5LCSupEtI';
const COMMIT_2027_SHEET_ID = '10lXnOzDVFjl7C1ixXWYgkcK3vvDWp4Yd8izudN1olXQ';
const TINGEE_SHEET_ID = '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc';

function makeRsa(kid = 'kid-v61118-m07') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa('kid-v61118-m07-shared');

async function mintJwt(edgeAuth, { uid, email, role = 'staff', isSuperAdmin = false, isStaff = true }) {
  const now = Math.floor(Date.now() / 1000);
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      email,
      role,
      isSuperAdmin,
      isStaff,
      ctvApproved: true,
      approvalStatus: 'APPROVED',
      iat: now - 5,
      exp: now + 3600
    },
    SHARED_RSA.pem,
    { kid: SHARED_RSA.kid }
  );
}

function makeMockPlatform(edgeAuth, pubJwk, { onSheetsFetch = null } = {}) {
  const docs = new Map();
  const sheetsRequests = [];
  const sheetsBatchUpdates = [];
  let txSeq = 1;

  const setDoc = (pathStr, data) => docs.set(pathStr, structuredClone(data));
  const getDoc = (pathStr) => (docs.has(pathStr) ? structuredClone(docs.get(pathStr)) : null);
  const listCollection = (col) => {
    const out = [];
    const pref = `${col}/`;
    for (const [k, v] of docs.entries()) {
      if (k.startsWith(pref) && !k.slice(pref.length).includes('/')) {
        out.push({ id: k.slice(pref.length), data: structuredClone(v) });
      }
    }
    return out;
  };

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2026-12-28T03:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v61118-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.includes('sheets.googleapis.com/v4/spreadsheets/')) {
      sheetsRequests.push({ url, method, body: init.body || '' });
      if (url.includes('/values:batchUpdate')) {
        const payload = JSON.parse(init.body || '{}');
        sheetsBatchUpdates.push({ url, payload });
      }
      if (typeof onSheetsFetch === 'function') {
        const custom = await onSheetsFetch(url, init);
        if (custom) return custom;
      }
      if (url.includes('/values:batchUpdate')) {
        return new Response(JSON.stringify({ totalUpdatedCells: 10 }), { status: 200 });
      }
      return new Response(JSON.stringify({ values: [], valueRanges: [] }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      return new Response('{}', { status: 200 });
    }

    const prefix = 'projects/timestravelctv/databases/(default)/documents/';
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
            const cur = { ...docs.get(rel) };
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
      const [rawRel] = url.slice(idx + marker.length).split('?');
      const rel = decodeURIComponent(rawRel);
      if (method === 'GET' && !rel.includes('/')) {
        const list = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(`${rel}/`) && !k.slice(rel.length + 1).includes('/')) {
            list.push(toPayload(k, v));
          }
        }
        return new Response(JSON.stringify({ documents: list }), { status: 200 });
      }
      if (method === 'GET') {
        if (!docs.has(rel)) return new Response('{}', { status: 404 });
        return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: `UNHANDLED_${url}` }), { status: 500 });
  }

  return { docs, setDoc, getDoc, listCollection, fetcher, sheetsRequests, sheetsBatchUpdates };
}

function makeEnv() {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa-ops@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    SUPPLIER_MASTER_SHEET_ID: MASTER_SHEET_ID
  };
}

function seedStandardStaff(platform) {
  platform.setDoc('ops_system_config/default', { activeDataEnv: 'live', supplierMasterSheetId: MASTER_SHEET_ID });
  platform.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    staffId: 'NV001',
    name: 'Founder',
    staffRole: 'founder',
    isSuperAdmin: true,
    active: true,
    permissions: { ops_access: true, ops_suppliers: true, ops_finance: true, BR: true }
  });
  platform.setDoc('portal_admins/sp@timestravel.vn', {
    email: 'sp@timestravel.vn',
    staffId: 'NV003',
    name: 'Phong San Pham',
    staffRole: 'product',
    isProduct: true,
    active: true,
    permissions: { ops_access: true, ops_suppliers: true, BR: true }
  });
  platform.setDoc('portal_admins/lananh@timestravel.vn', {
    email: 'lananh@timestravel.vn',
    staffId: 'NV005',
    name: 'Lan Anh KTTH',
    staffRole: 'accountant_general',
    accountingSubrole: 'accountant_general',
    isAccountant: true,
    active: true,
    permissions: { ops_access: true, ops_finance: true }
  });
  platform.setDoc('portal_admins/kttt@timestravel.vn', {
    email: 'kttt@timestravel.vn',
    staffId: 'NV007',
    name: 'KT Thanh Toan',
    staffRole: 'accountant_payment',
    accountingSubrole: 'accountant_payment',
    isAccountant: true,
    active: true,
    permissions: { ops_access: true, col_BL: true }
  });
  platform.setDoc('portal_admins/ktt@timestravel.vn', {
    email: 'ktt@timestravel.vn',
    staffId: 'NV006',
    name: 'KT Thue',
    staffRole: 'accountant_tax',
    accountingSubrole: 'accountant_tax',
    isAccountant: true,
    active: true,
    permissions: { ops_access: true, col_BK: true }
  });
  platform.setDoc('portal_admins/sales@timestravel.vn', {
    email: 'sales@timestravel.vn',
    staffId: 'NV010',
    name: 'Sales Staff',
    staffRole: 'sales',
    active: true,
    permissions: { ops_access: true }
  });
}

async function callSuppliersApi(opsSuppliers, env, platform, jwt, body, nowMs = Date.parse('2026-12-28T03:00:00Z')) {
  const req = new Request('https://ctv.timestravel.vn/api/ops-suppliers', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${jwt}`,
      'Content-Type': 'application/json',
      Origin: 'https://ctv.timestravel.vn'
    },
    body: JSON.stringify(body)
  });
  const res = await opsSuppliers.onRequestPost({
    request: req,
    env,
    fetcher: platform.fetcher,
    nowMs
  });
  const data = await res.json();
  return { status: res.status, data };
}

/* ============================================================================
 * TEST 1: 7 NCC Vé 2 chiều (NCC DỊCH VỤ + EMAIL NHÀ CUNG CẤP), Pilot exclusion,
 *         no empty-ID match, idempotent requestId, Sales 403, dry-run 335 match
 * ============================================================================ */
test('T30-M07 API [1/5]: 7 NCC Ve 2-way sync (gid+headers), no empty-ID match, idempotent requestId, exclude 5 Pilot from 335 real, Sales 403', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const syncEngine = await importEsm('functions', '_lib', 'serviceSuppliersSyncEngine.js');
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');

  assert.equal(syncEngine.CANONICAL_7_TICKET_SUPPLIERS.length, 7);
  assert.deepEqual(
    syncEngine.CANONICAL_7_TICKET_SUPPLIERS.map((x) => x.name),
    ['AG29', 'VMB Easy', 'VMB nguồn khác', 'KKDAY', 'Ký ức Hội An', 'Núi Thần Tài', 'Vé Tổng Hợp']
  );

  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  seedStandardStaff(platform);

  // Seed 335 real hotel suppliers + 5 Pilot profiles (total 340 raw active)
  const emailRows = [
    ['NGUỒN HÀNG TIMES TRAVEL — EMAIL NHÀ CUNG CẤP'],
    ['Cập nhật tự động'],
    ['Mã NCC', 'Tên cơ sở', 'Loại dịch vụ', 'Khu vực', 'To', 'CC', 'Trạng thái', 'TTKS ID', 'ID NCC', 'Tham khảo J', 'Tham khảo K', 'Tham khảo L']
  ];

  for (let i = 1; i <= 335; i += 1) {
    const code = `KS${String(i).padStart(4, '0')}`;
    const fid = `fac_hotel_${String(i).padStart(4, '0')}`;
    const isUpdatedTarget = i === 1;
    platform.setDoc(`ops_suppliers/${code}`, {
      supplierCode: code,
      facilityId: fid,
      name: `Khách sạn Mẫu ${i}`,
      serviceType: 'hotel',
      bookingEmail: isUpdatedTarget ? 'old1@hotel.vn' : `booking${i}@hotel.vn`,
      bookingCcEmails: [],
      emailVerified: !isUpdatedTarget,
      emailVerifiedStatus: isUpdatedTarget ? 'Chờ xác minh' : 'Đã xác minh',
      active: true
    });
    emailRows.push([
      code,
      `Khách sạn Mẫu ${i}`,
      'Khách sạn',
      'Đà Nẵng',
      isUpdatedTarget ? 'verified1@hotel.vn' : `booking${i}@hotel.vn`,
      isUpdatedTarget ? 'ops1@hotel.vn' : '',
      i === 2 ? 'Chưa xác minh' : 'Đã xác minh',
      '',
      fid,
      'IGNORED_COL_J',
      'IGNORED_COL_K',
      'IGNORED_COL_L'
    ]);
  }
  // 2 unmatched rows awaiting code: 33/4 & Hoiana Residences (must NOT create from EMAIL tab!)
  emailRows.push(['', '33/4', 'Khách sạn', 'Đà Nẵng', '334@hotel.vn', '', 'Đã xác minh', '', '']);
  emailRows.push(['', 'Hoiana Residences', 'Khách sạn', 'Quảng Nam', 'res@hoiana.com', '', 'Đã xác minh', '', '']);
  // 7 ticket rows in EMAIL tab (rows 341..347 here) with blank A & I
  const nccDichVuRows = [
    ['DANH MỤC NCC DỊCH VỤ'],
    ['Đồng bộ 2 chiều'],
    ['Mã Web', 'Nhà cung cấp', 'Loại dịch vụ', 'Nhóm sản phẩm/phạm vi', 'Quỹ/công nợ', 'Link đối soát', 'Trạng thái đồng bộ', 'Ghi chú nghiệp vụ', 'ID NCC'],
    ['', 'AG29', 'Vé máy bay', 'Vé máy bay', 'Quỹ ĐỐI SOÁT AG', 'https://sheet/ag', 'Chờ cấp mã', 'Top-up AG', ''],
    ['', 'VMB Easy', 'Vé máy bay', 'Vé máy bay', 'Công nợ riêng', '', 'Chờ cấp mã', '', ''],
    ['', 'VMB nguồn khác', 'Vé máy bay', 'Vé máy bay', 'Công nợ riêng', '', 'Chờ cấp mã', '', ''],
    ['', 'KKDAY', 'Vé tham quan', 'Vé tham quan', 'Quỹ ĐỐI SOÁT KK', 'https://sheet/kk', 'Chờ cấp mã', 'Top-up KK', ''],
    ['', 'Ký ức Hội An', 'Vé tham quan', 'Vé tham quan', 'Công nợ riêng', '', 'Chờ cấp mã', '', ''],
    ['', 'Núi Thần Tài', 'Vé tham quan', 'Vé tham quan', 'Công nợ riêng', '', 'Chờ cấp mã', '', ''],
    ['', 'Vé Tổng Hợp', 'Vé tham quan', 'Vé tham quan', 'Công nợ riêng', '', 'Chờ cấp mã', '', '']
  ];
  for (const s7 of syncEngine.CANONICAL_7_TICKET_SUPPLIERS) {
    emailRows.push(['', s7.name, s7.serviceTypeVi, 'Toàn quốc', '', '', 'Chưa có email', '', '']);
  }

  // Seed 5 Pilot profiles (must be excluded from real 335 count)
  for (let p = 1; p <= 5; p += 1) {
    const pCode = `PILOT00${p}`;
    platform.setDoc(`ops_suppliers/${pCode}`, {
      supplierCode: pCode,
      facilityId: `pilot_fac_${p}`,
      name: `[PILOT] Test Hotel ${p}`,
      serviceType: 'hotel',
      isPilot: true,
      dataEnv: 'pilot',
      active: true
    });
  }

  const founderJwt = await mintJwt(edgeAuth, { uid: 'u1', email: 'founder@timestravel.vn', isSuperAdmin: true });
  const salesJwt = await mintJwt(edgeAuth, { uid: 'u10', email: 'sales@timestravel.vn', role: 'sales' });

  // 1a. Sales MUST receive 403 on preview, sync, create, and update
  const salesPreview = await callSuppliersApi(opsSuppliers, env, platform, salesJwt, {
    action: 'preview_service_suppliers_sync',
    nccDichVuValues: nccDichVuRows,
    emailNccValues: emailRows
  });
  assert.equal(salesPreview.status, 403);
  assert.equal(salesPreview.data.error, 'SERVICE_SUPPLIERS_SYNC_FORBIDDEN');

  const salesCreate = await callSuppliersApi(opsSuppliers, env, platform, salesJwt, {
    action: 'create',
    supplier: { name: 'Unauthorized Hotel', serviceType: 'hotel' }
  });
  assert.equal(salesCreate.status, 403);

  const salesUpdate = await callSuppliersApi(opsSuppliers, env, platform, salesJwt, {
    action: 'update',
    supplierCode: 'KS0001',
    patch: { name: 'Hacked Name' }
  });
  assert.equal(salesUpdate.status, 403);

  // 1b. Preview (dryRun) accurately reports 335 real suppliers (5 Pilot excluded), 335 matched in EMAIL tab (NOT 0!),
  // 1 verified email update (KS0001), 1 skipped unverified (KS0002), 7 PENDING_MANUAL_VERIFY, and lists 33/4 & Hoiana Residences
  const preview = await callSuppliersApi(opsSuppliers, env, platform, founderJwt, {
    action: 'preview_service_suppliers_sync',
    nccDichVuValues: nccDichVuRows,
    emailNccValues: emailRows
  });
  assert.equal(preview.status, 200);
  assert.equal(preview.data.dryRun, true);
  assert.equal(preview.data.catalogStats.pilotExcludedCount, 5);
  assert.equal(preview.data.catalogStats.realWebSupplierCount, 335);
  assert.equal(preview.data.catalogStats.emailMatchedCount, 335, 'Dry-run must match all 335 real A+I rows (never 0!)');
  assert.equal(preview.data.tabs.emailNcc.toUpdateCount, 1);
  assert.equal(preview.data.tabs.emailNcc.skippedUnverifiedCount, 1);
  assert.equal(preview.data.tabs.nccDichVu.pendingManualVerifyCount, 7);
  assert.equal(preview.data.servicePendingManualVerify.every((x) => x.status === 'PENDING_MANUAL_VERIFY'), true);
  assert.equal(preview.data.excludeFromKsToanQuoc, true);

  const unmatchedNames = preview.data.unmatchedList.map((u) => u.supplierName);
  assert.ok(unmatchedNames.includes('33/4'), 'Must report 33/4 as unmatched awaiting code');
  assert.ok(unmatchedNames.includes('Hoiana Residences'), 'Must report Hoiana Residences as unmatched awaiting code');

  // 1c. Live sync WITHOUT founderApproved=true MUST fail 403
  const noApproval = await callSuppliersApi(opsSuppliers, env, platform, founderJwt, {
    action: 'sync_service_suppliers_two_way',
    dryRun: false,
    founderApproved: false,
    nccDichVuValues: nccDichVuRows,
    emailNccValues: emailRows
  });
  assert.equal(noApproval.status, 403);
  assert.equal(noApproval.data.error, 'FOUNDER_APPROVAL_REQUIRED');

  // 1d. Live sync WITH dryRun=false && founderApproved=true allocates immutable A/I for 7 ticket suppliers,
  // updates KS0001 verified email ONLY (NOT KS0002 unverified, NOT creating 33/4 or Hoiana from EMAIL tab!),
  // and writes back ONLY to NCC DỊCH VỤ (A/G/I) and EMAIL NHÀ CUNG CẤP (A/I), NEVER KS TOÀN QUỐC or J/K/L
  const liveRun1 = await callSuppliersApi(opsSuppliers, env, platform, founderJwt, {
    action: 'sync_service_suppliers_two_way',
    dryRun: false,
    founderApproved: true,
    requestId: 'req_batch_7_ticket_001',
    nccDichVuValues: nccDichVuRows,
    emailNccValues: emailRows
  });
  assert.equal(liveRun1.status, 200);
  assert.equal(liveRun1.data.dryRun, false);
  assert.equal(liveRun1.data.approvedCount, 7);
  assert.equal(liveRun1.data.emailUpdatedCount, 1);
  assert.equal(liveRun1.data.idempotentReplay, false);

  // Verify KS0001 updated, KS0002 unchanged, no auto-created 33/4 or Hoiana
  assert.equal(platform.getDoc('ops_suppliers/KS0001').bookingEmail, 'verified1@hotel.vn');
  assert.deepEqual(platform.getDoc('ops_suppliers/KS0001').bookingCcEmails, ['ops1@hotel.vn']);
  assert.equal(platform.getDoc('ops_suppliers/KS0001').emailVerified, true);
  assert.equal(platform.getDoc('ops_suppliers/KS0002').bookingEmail, 'booking2@hotel.vn');
  const allSavedSuppliers = platform.listCollection('ops_suppliers');
  assert.equal(allSavedSuppliers.length, 340 + 7, 'Must create ONLY the 7 approved service suppliers (0 from EMAIL tab!)');

  // Verify Sheet writeback never touches KS TOÀN QUỐC or J/K/L
  assert.equal(platform.sheetsBatchUpdates.length, 1);
  const wbRanges = platform.sheetsBatchUpdates[0].payload.data.map((d) => d.range);
  assert.ok(wbRanges.some((r) => r.includes('NCC DỊCH VỤ') && /!A4$/.test(r)));
  assert.ok(wbRanges.some((r) => r.includes('NCC DỊCH VỤ') && /!I4$/.test(r)));
  assert.ok(wbRanges.some((r) => r.includes('EMAIL NHÀ CUNG CẤP') && /!A\d+$/.test(r)));
  assert.equal(wbRanges.some((r) => r.includes('KS TOÀN QUỐC')), false);
  assert.equal(wbRanges.some((r) => /![JKL]\d+$/.test(r)), false);

  // 1e. Idempotent replay with same requestId -> 0 duplicate suppliers created
  const liveRun2 = await callSuppliersApi(opsSuppliers, env, platform, founderJwt, {
    action: 'sync_service_suppliers_two_way',
    dryRun: false,
    founderApproved: true,
    requestId: 'req_batch_7_ticket_001',
    nccDichVuValues: nccDichVuRows,
    emailNccValues: emailRows
  });
  assert.equal(liveRun2.status, 200);
  assert.equal(liveRun2.data.idempotentReplay, true);
  assert.equal(platform.listCollection('ops_suppliers').length, 347);

  // Even with a DIFFERENT batch requestId, per-item deterministic requestId prevents duplicate allocation!
  const liveRun3 = await callSuppliersApi(opsSuppliers, env, platform, founderJwt, {
    action: 'sync_service_suppliers_two_way',
    dryRun: false,
    founderApproved: true,
    requestId: 'req_batch_7_ticket_002_retry',
    skipSheetWriteback: true,
    nccDichVuValues: nccDichVuRows,
    emailNccValues: emailRows
  });
  assert.equal(liveRun3.status, 200);
  assert.equal(liveRun3.data.reusedExistingRequestCount, 7);
  assert.equal(platform.listCollection('ops_suppliers').length, 347, 'Per-row requestId prevents any duplicate supplier creation');
});

/* ============================================================================
 * TEST 2: 3 Fund Groups (commit/voucher/top_account) -> portal_public/supplier_memberships
 *         + portal_public/stamp (0 NET/fund/email leak) & list(forOrderCreate) excludes Tingee
 * ============================================================================ */
test('T30-M07 API [2/5]: Toggling commit/voucher/top_account syncs portal_public/supplier_memberships + stamp with 0 sensitive leak; list(forOrderCreate) excludes Tingee', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const syncEngine = await importEsm('functions', '_lib', 'serviceSuppliersSyncEngine.js');
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');

  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  seedStandardStaff(platform);

  // Seed hotel supplier with sensitive fields + hidden flag + Tingee + AG29
  platform.setDoc('ops_suppliers/KS0100', {
    supplierCode: 'KS0100',
    facilityId: 'fac_ks0100',
    catalogHotelId: 'fac_ks0100',
    name: 'Resort Biển Xanh',
    serviceType: 'hotel',
    bookingEmail: 'secret-booking@resort.vn',
    bookingCcEmails: ['internal@timestravel.vn'],
    bankInfo: 'MB 999988887777',
    phone: '0901234567',
    defaultNetVnd: 1_850_000,
    fundBalanceVnd: 150_000_000,
    notes: 'Private NET deal 1.85tr',
    catalogHidden: true,
    fundGroups: [],
    active: true
  });
  platform.setDoc('ops_suppliers/TINGEE', {
    supplierCode: 'TINGEE',
    name: 'Tingee',
    category: 'payment_service_only',
    isPaymentServiceOnly: true,
    serviceType: 'other',
    active: true
  });
  platform.setDoc('ops_suppliers/AG29', {
    supplierCode: 'AG29',
    name: 'Thế Giới Vé Rẻ (AG29)',
    serviceType: 'flight',
    active: true
  });

  const spJwt = await mintJwt(edgeAuth, { uid: 'u3', email: 'sp@timestravel.vn' });

  // Check multiple groups: commit + voucher + top_account
  const checkRes = await callSuppliersApi(opsSuppliers, env, platform, spJwt, {
    action: 'update',
    supplierCode: 'KS0100',
    patch: {
      fundGroups: ['commit', 'voucher', 'top_account'],
      fundGroupsExplicit: true
    }
  });
  assert.equal(checkRes.status, 200);
  assert.deepEqual(checkRes.data.supplier.fundGroups, ['commit', 'voucher', 'top_account']);
  assert.equal(checkRes.data.supplier.catalogHidden, true, 'Checking fund groups must NEVER auto-publish hidden CTV item');
  assert.equal(checkRes.data.publicMembershipSync.synced, true);

  const pubDoc1 = platform.getDoc('portal_public/supplier_memberships');
  assert.ok(pubDoc1, 'portal_public/supplier_memberships must be created/updated');
  assert.deepEqual(pubDoc1.groups.commit, ['KS0100']);
  assert.deepEqual(pubDoc1.groups.voucher, ['KS0100']);
  assert.deepEqual(pubDoc1.groups.top_account, ['KS0100']);
  assert.equal(pubDoc1.bySupplierCode.KS0100.publicEligible, false, 'Hidden supplier stays publicEligible=false');
  assert.deepEqual(syncEngine.findLeakedSensitiveKeysInPublicDoc(pubDoc1), [], 'Zero NET/fund/email/bank/phone leak allowed');
  assert.equal(JSON.stringify(pubDoc1).includes('secret-booking@resort.vn'), false);
  assert.equal(JSON.stringify(pubDoc1).includes('1850000'), false);
  assert.equal(JSON.stringify(pubDoc1).includes('150000000'), false);

  const stampDoc1 = platform.getDoc('portal_public/stamp');
  assert.ok(stampDoc1?.supplierMembershipsUpdatedAt, 'portal_public/stamp must be bumped for cache invalidation');

  // Uncheck ONLY voucher via boolean flag patch -> leaves voucher, stays in commit + top_account, supplier NOT deleted
  const uncheckRes = await callSuppliersApi(opsSuppliers, env, platform, spJwt, {
    action: 'update',
    supplierCode: 'KS0100',
    patch: { hasVoucher: false }
  });
  assert.equal(uncheckRes.status, 200);
  assert.deepEqual(uncheckRes.data.supplier.fundGroups, ['commit', 'top_account']);
  assert.equal(uncheckRes.data.supplier.active, true);
  assert.equal(platform.getDoc('ops_suppliers/KS0100').fundBalanceVnd, 150_000_000, 'Must NEVER modify/wipe fund balances');

  const pubDoc2 = platform.getDoc('portal_public/supplier_memberships');
  assert.deepEqual(pubDoc2.groups.commit, ['KS0100']);
  assert.deepEqual(pubDoc2.groups.voucher, []);
  assert.deepEqual(pubDoc2.groups.top_account, ['KS0100']);

  // list with forOrderCreate=true MUST exclude Tingee, while normal list keeps Tingee
  const orderDropdown = await callSuppliersApi(opsSuppliers, env, platform, spJwt, {
    action: 'list',
    forOrderCreate: true
  });
  assert.equal(orderDropdown.status, 200);
  assert.equal(orderDropdown.data.excludedPaymentServiceOnlyCount, 1);
  assert.deepEqual(orderDropdown.data.suppliers.map((s) => s.supplierCode), ['AG29', 'KS0100']);

  const normalList = await callSuppliersApi(opsSuppliers, env, platform, spJwt, {
    action: 'list'
  });
  assert.equal(normalList.status, 200);
  assert.ok(normalList.data.suppliers.some((s) => s.supplierCode === 'TINGEE'));
});

/* ============================================================================
 * TEST 3: M06 Pricing & Booking Email Audit (get_pricing_email_audit)
 * ============================================================================ */
test('T30-M07 API [3/5]: M06 get_pricing_email_audit separates missing/expired/pending_tech_mapping, protects old-header+valid-rows, excludes non-KS, splits E/F/G emails & 333 vs 335', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');

  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  seedStandardStaff(platform);

  // 1. Active hotel with OLD expired header (2025-12-31) BUT valid inner priceRows (2027-06-30) -> MUST be active_price!
  platform.setDoc('ops_suppliers/KS0001', {
    supplierCode: 'KS0001',
    facilityId: 'fac_001',
    name: 'Hotel Old Header Valid Rows',
    serviceType: 'hotel',
    bookingEmail: 'res1@hotel.vn',
    bookingCcEmails: ['sales1@timestravel.vn'],
    emailVerified: true,
    emailVerifiedStatus: 'Đã xác minh',
    active: true
  });
  // 2. Active hotel with 1 expired program + 1 valid program -> MUST be active_price!
  platform.setDoc('ops_suppliers/KS0002', {
    supplierCode: 'KS0002',
    facilityId: 'fac_002',
    name: 'Hotel Two Programs',
    serviceType: 'hotel',
    bookingEmail: 'res2@hotel.vn',
    emailVerified: false,
    emailVerifiedStatus: 'Chờ xác minh',
    active: true
  });
  // 3. Truly expired hotel (all programs & rows expired) -> expired_price
  platform.setDoc('ops_suppliers/KS0003', {
    supplierCode: 'KS0003',
    facilityId: 'fac_003',
    name: 'Hotel All Expired',
    serviceType: 'hotel',
    bookingEmail: 'res3@hotel.vn',
    emailVerified: false,
    emailVerifiedStatus: 'Chưa xác minh',
    active: true
  });
  // 4. Missing price hotel (linked facilityId, no catalog entry) -> missing_price
  //    AND has ONLY CC + internal Sales email in To -> MUST count as missingTo!
  platform.setDoc('ops_suppliers/KS0004', {
    supplierCode: 'KS0004',
    facilityId: 'fac_004',
    name: 'Hotel Missing Price & Internal Sales Email',
    serviceType: 'hotel',
    bookingEmail: 'sales01@timestravel.vn',
    bookingCcEmails: ['cc-only@hotel.vn'],
    emailVerified: true,
    emailVerifiedStatus: 'Đã xác minh',
    active: true
  });
  // 5. Pending technical mapping (missing facilityId) -> pending_tech_mapping, missing To (only CC exists)
  platform.setDoc('ops_suppliers/KS0005', {
    supplierCode: 'KS0005',
    facilityId: '',
    name: 'Hotel Unmapped Tech',
    serviceType: 'hotel',
    bookingEmail: '',
    bookingCcEmails: ['info@hotel5.vn'],
    emailVerified: false,
    active: true
  });
  // 6. Non-hotel / No-price-needed suppliers -> MUST be excluded from KS pricing buckets!
  platform.setDoc('ops_suppliers/AG29', { supplierCode: 'AG29', name: 'AG29', serviceType: 'flight', bookingEmail: 'ag@vmb.vn', emailVerifiedStatus: 'Đã xác minh', active: true });
  platform.setDoc('ops_suppliers/MB0002', { supplierCode: 'MB0002', name: 'VMB Easy', serviceType: 'flight', bookingEmail: 'easy@vmb.vn', emailVerifiedStatus: 'Chưa xác minh', active: true });
  platform.setDoc('ops_suppliers/TINGEE', { supplierCode: 'TINGEE', name: 'Tingee', category: 'payment_service_only', isPaymentServiceOnly: true, bookingEmail: 'support@tingee.vn', emailVerifiedStatus: 'Đã xác minh', active: true });
  platform.setDoc('ops_suppliers/XE0001', { supplierCode: 'XE0001', name: 'Hãng xe Miền Trung', serviceType: 'car', bookingEmail: 'xe@car.vn', emailVerifiedStatus: 'Chưa xác minh', active: true });
  platform.setDoc('ops_suppliers/KHAC0001', { supplierCode: 'KHAC0001', name: 'Nhà hàng Hải Sản', serviceType: 'restaurant', bookingEmail: '', active: true });
  // 7. Pilot profile -> excluded from EVERYTHING
  platform.setDoc('ops_suppliers/PILOT01', { supplierCode: 'PILOT01', name: '[PILOT] KS Demo', serviceType: 'hotel', isPilot: true, active: true });

  const founderJwt = await mintJwt(edgeAuth, { uid: 'u1', email: 'founder@timestravel.vn', isSuperAdmin: true });
  const res = await callSuppliersApi(opsSuppliers, env, platform, founderJwt, {
    action: 'get_pricing_email_audit',
    nowIso: '2026-12-28T03:00:00Z',
    ctvCatalogCount: 333,
    pendingNewServiceSuppliersCount: 7,
    catalogByFacilityId: {
      fac_001: {
        programs: [
          {
            title: 'Bang gia 2025 (header cu)',
            validTo: '2025-12-31',
            priceRows: [
              { roomName: 'Deluxe Ocean', validTo: '2027-06-30', price: 2_100_000 }
            ]
          }
        ]
      },
      fac_002: {
        programs: [
          { title: 'Old 2025', validTo: '2025-12-31' },
          { title: 'Live 2027', validTo: '2027-12-31' }
        ]
      },
      fac_003: {
        programs: [
          { title: 'Expired 2025', validTo: '2025-12-31' }
        ]
      }
    }
  });

  assert.equal(res.status, 200);
  const a = res.data;
  assert.equal(a.pilotExcludedCount, 1);
  assert.equal(a.pricing.activePriceCount, 2, 'KS0001 (old header + valid rows) & KS0002 (2nd valid program) must both be active_price');
  assert.equal(a.pricing.expiredPriceCount, 1, 'Only KS0003 is truly expired');
  assert.equal(a.pricing.missingPriceCount, 1, 'KS0004 is missing_price');
  assert.equal(a.pricing.pendingTechMappingCount, 1, 'KS0005 is pending_tech_mapping');
  assert.equal(a.pricing.excludedFromHotelPricingCount, 5, 'AG29, VMB Easy, Tingee, Car, Restaurant excluded from KS pricing');

  // Email partition (10 real suppliers total):
  // verifiedTo: KS0001, AG29, TINGEE = 3
  // unverifiedTo: KS0002, KS0003, MB0002, XE0001 = 4
  // missingTo: KS0004 (internal @timestravel.vn in To!), KS0005 (only CC), KHAC0001 (blank) = 3
  assert.equal(a.email.totalEvaluatedCount, 10);
  assert.equal(a.email.verifiedToCount, 3);
  assert.equal(a.email.unverifiedToCount, 4);
  assert.equal(a.email.missingToCount, 3);
  assert.equal(a.email.internalEmailInToWarningCount, 1);
  assert.equal(a.email.verifiedToCount + a.email.unverifiedToCount + a.email.missingToCount, a.email.totalEvaluatedCount);

  // Scope explanation 333 vs 335
  assert.equal(a.scopeExplanation.ctvCatalogScope, 333);
  assert.equal(a.scopeExplanation.realSupplierScope, 10);
  assert.equal(a.scopeExplanation.realSupplierReferenceBaseline, 335);
  assert.equal(a.scopeExplanation.pendingNewServiceSuppliersCount, 7);
  assert.equal(a.scopeExplanation.doNotSumScopes, true);
  assert.equal(a.scopeExplanation.combinedSumForbidden, true);
});

/* ============================================================================
 * TEST 4: Tingee Top-up API, Credit Offset Opening Fail-Closed 403, &
 *         Commit 2027 Opening Snapshot / Delta (3x idempotent + CHỜ CHỐT lock)
 * ============================================================================ */
test('T30-M07 API [4/5]: Tingee Top-up ledger/reconcile/upsert, Credit Opening Fail-Closed 403, and Commit 2027 Opening 3x idempotent + CHO_CHOT lock', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');

  let creditOpeningReturn403 = true;
  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk, {
    onSheetsFetch: async (url) => {
      if (url.includes(CREDIT_OPENING_SHEET_ID) && creditOpeningReturn403) {
        return new Response(JSON.stringify({ error: { code: 403, message: 'The caller does not have permission' } }), { status: 403 });
      }
      if (url.includes(TINGEE_SHEET_ID) && url.includes('values/')) {
        return new Response(JSON.stringify({
          values: [
            ['2027-01-10', 'Top-up gói QR', 'TG-PKG-01', 1_000_000, 1_000_000, 'TK Công ty', 'SKN-01', 'PC001', 500, 100, 400, '2027-12-31', 'Đã đối soát', 'HD-01', ''],
            ['2027-01-12', 'Top-up gói QR', 'TG-PKG-02', 500_000, 500_000, 'TK Công ty', 'SKN-02', 'PC002', 250, 50, 200, '2026-01-01', 'Đã đối soát', 'HD-02', 'Hết hạn']
          ]
        }), { status: 200 });
      }
      if (url.includes(COMMIT_2027_SHEET_ID) && url.includes('_WEB_OPENING_2027')) {
        return new Response(JSON.stringify({
          values: [
            ['Mã HĐ/Quỹ', 'Mã NCC', 'Tên NCC', 'Nhóm', 'ĐVT', 'Mục tiêu 2027', 'Số dư đầu kỳ', 'Trạng thái', 'Ngày chốt', 'Ghi chú'],
            ['HD-CM-001', 'KS0001', 'Vinpearl Đà Nẵng', 'Commit', 'Đêm', 500, 120, 'Đã chốt', '2027-01-01', 'Opening chính thức'],
            ['HD-CM-002', 'KS0002', 'Furama Resort', 'Commit', 'Đêm', 300, 'CHỜ CHỐT', 'CHỜ CHỐT', '2027-01-01', 'Đang đối soát NCC']
          ]
        }), { status: 200 });
      }
      return null;
    }
  });
  const env = makeEnv();
  seedStandardStaff(platform);

  // Existing credit record to verify Fail-Closed 403 NEVER wipes existing data
  platform.setDoc('ops_fund_ledgers/live__CT000001', {
    creditId: 'live__CT000001',
    creditCode: 'CT000001',
    recordKind: 'supplier_credit',
    dataEnv: 'live',
    supplierCode: 'KS0001',
    openingVnd: 5_000_000,
    remainingVnd: 5_000_000
  });

  const founderJwt = await mintJwt(edgeAuth, { uid: 'u1', email: 'founder@timestravel.vn', isSuperAdmin: true });
  const ktthJwt = await mintJwt(edgeAuth, { uid: 'u5', email: 'lananh@timestravel.vn' });
  const ktttJwt = await mintJwt(edgeAuth, { uid: 'u7', email: 'kttt@timestravel.vn' });
  const salesJwt = await mintJwt(edgeAuth, { uid: 'u10', email: 'sales@timestravel.vn', role: 'sales' });

  // 4a. Tingee Top-up RBAC & Upsert / Ledger / Reconcile
  const salesTingee = await callSuppliersApi(opsSuppliers, env, platform, salesJwt, { action: 'get_tingee_topup_ledger' });
  assert.equal(salesTingee.status, 403);

  const ktttReconcile = await callSuppliersApi(opsSuppliers, env, platform, ktttJwt, { action: 'reconcile_tingee_topup_sheet' });
  assert.equal(ktttReconcile.status, 403, 'KTTT is read-only on Tingee Top-up');

  const upsert1 = await callSuppliersApi(opsSuppliers, env, platform, ktthJwt, {
    action: 'upsert_tingee_topup_entry',
    clientRequestId: 'tg_req_001',
    entry: {
      voucherDate: '2027-01-10',
      entryType: 'Mua gói lượt QR',
      packageCode: 'TG-PKG-01',
      invoiceAmountVnd: 1_000_000,
      actualPaidVnd: 1_000_000,
      fundingSource: 'TK Công ty',
      bankStatementRowId: 'SKN-01',
      pcVoucherNo: 'PC001',
      quotaGranted: 500,
      quotaUsed: 100,
      expiryDate: '2027-12-31',
      reconcileStatus: 'Đã đối soát'
    }
  });
  assert.equal(upsert1.status, 201);
  assert.equal(upsert1.data.sheetUpdate.shortRange, 'Q7:AE7');
  assert.equal(upsert1.data.sheetUpdate.touchesQrBlockAO, false);

  // Duplicate (S, W) with a NEW clientRequestId MUST return 409
  const dupUpsert = await callSuppliersApi(opsSuppliers, env, platform, ktthJwt, {
    action: 'upsert_tingee_topup_entry',
    clientRequestId: 'tg_req_002_dup',
    entry: { packageCode: 'TG-PKG-01', bankStatementRowId: 'SKN-01', actualPaidVnd: 1_000_000 }
  });
  assert.equal(dupUpsert.status, 409);
  assert.equal(dupUpsert.data.error, 'DUPLICATE_TINGEE_TOPUP_SW');

  const ledger = await callSuppliersApi(opsSuppliers, env, platform, ktttJwt, {
    action: 'get_tingee_topup_ledger',
    todayICT: '2027-03-01'
  });
  assert.equal(ledger.status, 200);
  assert.equal(ledger.data.access.canManage, false);
  assert.equal(ledger.data.summary.reconciledSpendVnd, 1_000_000);
  assert.equal(ledger.data.summary.reconciledPaidVnd, 1_000_000);
  assert.equal(ledger.data.summary.remainingValidQuota, 400);
  assert.equal(ledger.data.blockIsolation.mixed, false);

  const reconcile = await callSuppliersApi(opsSuppliers, env, platform, ktthJwt, {
    action: 'reconcile_tingee_topup_sheet',
    todayICT: '2027-03-01',
    bankDebitRows: [
      { direction: 'OUT', bankStatementRowId: 'SKN-01', description: 'Thanh toan TG-PKG-01', debitAmountVnd: 1_000_000 },
      { direction: 'OUT', bankStatementRowId: 'SKN-02', description: 'Thanh toan TG-PKG-02', debitAmountVnd: 500_000 }
    ]
  });
  assert.equal(reconcile.status, 200);
  assert.equal(reconcile.data.matchedCount, 2);
  assert.equal(reconcile.data.touchesQrBlockAO, false);
  assert.equal(reconcile.data.nextEmptyTopupRow, 9);
  assert.equal(reconcile.data.summary.remainingValidQuota, 400, 'Expired package TG-PKG-02 must contribute 0 remaining valid quota');

  // 4b. preview_supplier_credits_opening_sheet Fail-Closed on HTTP 403 (0 crash, 0 wipe)
  const credit403 = await callSuppliersApi(opsSuppliers, env, platform, ktthJwt, {
    action: 'preview_supplier_credits_opening_sheet'
  });
  assert.equal(credit403.status, 403);
  assert.equal(credit403.data.ok, false);
  assert.equal(credit403.data.failClosed, true);
  assert.equal(credit403.data.code, 'SHEET_PERMISSION_REQUIRED');
  assert.equal(credit403.data.preserveExistingData, true);
  assert.equal(credit403.data.overwriteExistingWithEmpty, false);
  assert.ok(platform.getDoc('ops_fund_ledgers/live__CT000001'), 'Existing credit doc must NOT be wiped on 403');

  // 4c. Commit 2027 Opening Snapshot: RBAC, Preview, 3x Idempotent Import, CHỜ CHỐT lock, 3x Idempotent Delta
  const salesOpening = await callSuppliersApi(opsSuppliers, env, platform, salesJwt, {
    action: 'preview_commit_2027_opening_snapshot'
  });
  assert.equal(salesOpening.status, 403);

  const previewOpening = await callSuppliersApi(opsSuppliers, env, platform, founderJwt, {
    action: 'preview_commit_2027_opening_snapshot'
  });
  assert.equal(previewOpening.status, 200);
  assert.equal(previewOpening.data.readOnlySheet, true);
  assert.equal(previewOpening.data.writesToSheet, false);
  assert.equal(previewOpening.data.summary.confirmedCount, 1);
  assert.equal(previewOpening.data.summary.choChotLockedCount, 1);
  const choChotRow = previewOpening.data.rows.find((r) => r.contractFundId === 'HD-CM-002');
  assert.equal(choChotRow.openingStatus, 'CHO_CHOT');
  assert.equal(choChotRow.openingValue, null, 'CHO_CHOT must NEVER be coerced to 0');

  // Run import 3 times -> strictly idempotent
  const imp1 = await callSuppliersApi(opsSuppliers, env, platform, ktthJwt, { action: 'import_commit_2027_opening_snapshot' });
  const imp2 = await callSuppliersApi(opsSuppliers, env, platform, ktthJwt, { action: 'import_commit_2027_opening_snapshot' });
  const imp3 = await callSuppliersApi(opsSuppliers, env, platform, ktthJwt, { action: 'import_commit_2027_opening_snapshot' });

  assert.equal(imp1.status, 200);
  assert.equal(imp1.data.createdCount, 2);
  assert.equal(imp1.data.idempotentReplay, false);

  assert.equal(imp2.status, 200);
  assert.equal(imp2.data.createdCount, 0);
  assert.equal(imp2.data.unchangedCount, 2);
  assert.equal(imp2.data.idempotentReplay, true);

  assert.equal(imp3.status, 200);
  assert.equal(imp3.data.createdCount, 0);
  assert.equal(imp3.data.unchangedCount, 2);
  assert.equal(imp3.data.idempotentReplay, true);
  assert.equal(platform.listCollection('ops_commit_opening_2027').length, 2, '3x import must produce exactly 2 docs (0 duplicates)');

  // Delta on CHỜ CHỐT MUST be rejected 409 OPENING_CHO_CHOT_LOCKED (never treated as 0 + delta)
  const deltaBlocked = await callSuppliersApi(opsSuppliers, env, platform, ktthJwt, {
    action: 'adjust_commit_2027_opening_delta',
    contractFundId: 'HD-CM-002',
    deltaValue: 10,
    reason: 'Thử cộng delta vào dòng CHỜ CHỐT',
    clientRequestId: 'opd_blocked_01'
  });
  assert.equal(deltaBlocked.status, 409);
  assert.equal(deltaBlocked.data.error, 'OPENING_CHO_CHOT_LOCKED');

  // Run valid delta 3 times with same clientRequestId -> applied ONCE (120 + 15 = 135)
  const d1 = await callSuppliersApi(opsSuppliers, env, platform, ktthJwt, {
    action: 'adjust_commit_2027_opening_delta',
    contractFundId: 'HD-CM-001',
    deltaValue: 15,
    reason: 'Đối chiếu bổ sung 15 đêm đầu kỳ theo xác nhận NCC',
    clientRequestId: 'opd_valid_001'
  });
  const d2 = await callSuppliersApi(opsSuppliers, env, platform, ktthJwt, {
    action: 'adjust_commit_2027_opening_delta',
    contractFundId: 'HD-CM-001',
    deltaValue: 15,
    reason: 'Đối chiếu bổ sung 15 đêm đầu kỳ theo xác nhận NCC',
    clientRequestId: 'opd_valid_001'
  });
  const d3 = await callSuppliersApi(opsSuppliers, env, platform, ktthJwt, {
    action: 'adjust_commit_2027_opening_delta',
    contractFundId: 'HD-CM-001',
    deltaValue: 15,
    reason: 'Đối chiếu bổ sung 15 đêm đầu kỳ theo xác nhận NCC',
    clientRequestId: 'opd_valid_001'
  });

  assert.equal(d1.status, 201);
  assert.equal(d1.data.idempotentReplay, false);
  assert.equal(d1.data.opening.effectiveOpeningValue, 135);

  assert.equal(d2.status, 200);
  assert.equal(d2.data.idempotentReplay, true);
  assert.equal(d2.data.opening.effectiveOpeningValue, 135);

  assert.equal(d3.status, 200);
  assert.equal(d3.data.idempotentReplay, true);
  assert.equal(d3.data.opening.effectiveOpeningValue, 135);
  assert.equal(platform.listCollection('ops_commit_opening_deltas').length, 1, '3x delta replay must create exactly 1 delta doc');
});

/* ============================================================================
 * TEST 5: v6.11.20 Hotfix Regression — KS0001..KS0007 pilot_catalog_sync NOT excluded (5 Pilot only)
 *         & get_pricing_email_audit({}) loads supplier_price_audit_v1 (0 contradiction with handleList)
 * ============================================================================ */
test('T30-M07 API [5/6]: v6.11.20 preserves KS0001..KS0007 (pilot_catalog_sync) & keeps get_pricing_email_audit 1:1 with supplier_price_audit_v1', async () => {
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const syncEngine = await importEsm('functions', '_lib', 'serviceSuppliersSyncEngine.js');
  const supView = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  const founderJwt = await mintJwt(edgeAuth, { uid: 'uid-founder-v61120', email: 'founder@timestravel.vn', isSuperAdmin: true });
  platform.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    name: 'Founder',
    staffRole: 'super_admin',
    active: true
  });

  // 1) Seed 7 real KS0001..KS0007 created by pilot_catalog_sync (dataEnv='pilot', source='pilot_catalog_sync', real facilityId)
  //    5 missing email (KS0001..KS0005) + 2 verified email (KS0006..KS0007)
  for (let i = 1; i <= 7; i += 1) {
    const code = `KS000${i}`;
    const fid = `real_cat_fac_ks000${i}_hex`;
    const rec = {
      supplierCode: code,
      facilityId: fid,
      catalogHotelId: fid,
      name: `Real Catalog Hotel ${i}`,
      serviceType: 'hotel',
      bookingEmail: i >= 6 ? `res${i}@realhotel.vn` : '',
      emailVerified: i >= 6,
      emailVerifiedStatus: i >= 6 ? 'Đã xác minh' : 'Chưa có email',
      dataEnv: 'pilot',
      source: 'pilot_catalog_sync',
      active: true
    };
    assert.equal(opsSchema.isPilotSupplierRecord(rec), false, `${code} must NOT be excluded by opsSchema.isPilotSupplierRecord`);
    assert.equal(syncEngine.isPilotSupplierRecord(rec), false, `${code} must NOT be excluded by serviceSuppliersSyncEngine.isPilotSupplierRecord`);
    assert.equal(supView.isPilotSupplierClient(rec), false, `${code} must NOT be excluded by isPilotSupplierClient`);
    platform.setDoc(`ops_suppliers/${code}`, rec);
  }

  // 2) Seed 10 real NCC-000xxx (3 missing email + 7 verified) and 5 actual Pilot records (KS9001..KS9005)
  const auditEntries = {};
  for (let i = 1; i <= 10; i += 1) {
    const code = `NCC-${String(i).padStart(6, '0')}`;
    const fid = `real_fac_ncc_${i}`;
    platform.setDoc(`ops_suppliers/${code}`, {
      supplierCode: code,
      facilityId: fid,
      catalogHotelId: fid,
      name: `Real NCC ${i}`,
      serviceType: 'hotel',
      bookingEmail: i <= 3 ? '' : `rsvn${i}@hotel.vn`,
      emailVerified: i > 3,
      emailVerifiedStatus: i > 3 ? 'Đã xác minh' : 'Chưa có email',
      active: true
    });
    // Mark 2 expired, 2 unknown/pending (absent from audit), 6 active in real supplier_price_audit_v1 schema
    if (i <= 2) {
      auditEntries[fid] = { g: `gid_${i}`, pr: [{ sf: '2025-01-01', st: '2026-01-01' }] };
    } else if (i > 4) {
      auditEntries[fid] = { g: `gid_${i}`, pr: [{ sf: '2026-01-01', st: '2027-12-31' }] };
    }
  }
  for (let i = 1; i <= 7; i += 1) {
    auditEntries[`real_cat_fac_ks000${i}_hex`] = { g: `gid_ks_${i}`, pr: [{ sf: '2026-01-01', st: '2027-12-31' }] };
  }
  for (let p = 1; p <= 5; p += 1) {
    const pCode = `KS900${p}`;
    const pRec = {
      supplierCode: pCode,
      facilityId: `pilot_fac_${p}`,
      name: `Pilot Dummy ${p}`,
      serviceType: 'hotel',
      dataEnv: 'pilot',
      source: 'pilot_seed',
      active: true
    };
    assert.equal(opsSchema.isPilotSupplierRecord(pRec), true);
    assert.equal(syncEngine.isPilotSupplierRecord(pRec), true);
    assert.equal(supView.isPilotSupplierClient(pRec), true);
    platform.setDoc(`ops_suppliers/${pCode}`, pRec);
  }
  platform.setDoc('ops_system_config/supplier_price_audit_v1', {
    updatedAt: '2026-12-28T00:00:00Z',
    entriesJson: JSON.stringify(auditEntries)
  });

  // 3) Verify handleList counts: 17 real (7 KS0001..KS0007 + 10 NCC), 5 Pilot excluded, 8 missing email (5+3), 9 verified (2+7)
  const listRes = await callSuppliersApi(opsSuppliers, env, platform, founderJwt, {
    action: 'list',
    nowIso: '2026-12-28T04:00:00Z'
  });
  assert.equal(listRes.status, 200);
  assert.equal(listRes.data.totalFacilities, 17);
  assert.equal(listRes.data.pilotExcludedCount, 5);
  assert.equal(listRes.data.missingBookingEmailCount, 8);
  assert.equal(listRes.data.verifiedEmailCount, 9);

  // 4) Verify handleGetPricingEmailAudit with empty {} body matches handleList 1:1 (NO jump to 17 missing_price / 0 expired!)
  const auditRes = await callSuppliersApi(opsSuppliers, env, platform, founderJwt, {
    action: 'get_pricing_email_audit',
    nowIso: '2026-12-28T04:00:00Z'
  });
  assert.equal(auditRes.status, 200);
  assert.equal(auditRes.data.pilotExcludedCount, 5);
  assert.equal(auditRes.data.email.totalEvaluatedCount, 17);
  assert.equal(auditRes.data.email.missingToCount, 8);
  assert.equal(auditRes.data.email.verifiedToCount, 9);
  assert.equal(auditRes.data.pricing.activePriceCount, 13, 'Must preserve 13 active hotels from supplier_price_audit_v1');
  assert.equal(auditRes.data.pricing.expiredPriceCount, 2, 'Must preserve 2 expired hotels (NEVER 0!)');
  assert.equal(auditRes.data.pricing.pendingTechMappingCount, 2, 'Must preserve 2 pending tech mapping hotels');
  assert.equal(auditRes.data.pricing.missingPriceCount, 0, 'Must NOT jump to 17 missing_price!');
});

/* ============================================================================
 * TEST 6: Hygiene — 0 Emoji & 0 external CDN across owned files
 * ============================================================================ */
test('T30-M07 API [6/6]: Hygiene — 0 Emoji & 0 external CDN across owned files', () => {
  const files = [
    'functions/_lib/serviceSuppliersSyncEngine.js',
    'functions/api/ops-suppliers.js',
    'tests/v61118_t30_m07_suppliers_sync_api.test.cjs'
  ];
  for (const rel of files) {
    const src = readText(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Found disallowed emoji in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `Found disallowed external CDN in ${rel}`);
  }
});

/* ============================================================================
 * TEST 7: v6.11.23 Regression — Stale ambiguous_queue pruned so Commit/Top ACC shows,
 *         Sheraton Giá & NET auto-loads productJson (netVnd=null), Voucher batch fields
 * ============================================================================ */
test('T30-M07 API [7/7]: v6.11.23 prunes stale ambiguous queue for Commit/TopACC, auto-loads Sheraton productJson in NET V4 & preserves voucher batch fields', async () => {
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  const founderJwt = await mintJwt(edgeAuth, { uid: 'uid-founder-v61123', email: 'founder@timestravel.vn', isSuperAdmin: true });
  platform.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    name: 'Founder',
    staffRole: 'super_admin',
    active: true
  });

  // 1) Seed Sheraton Grand Da Nang (NCC-000019) with Commit + Top Account ticked + stale ambiguous queue entry
  const shFacId = '104912872dcfbe90e38077e83796adce';
  platform.setDoc('ops_suppliers/NCC-000019', {
    supplierCode: 'NCC-000019',
    facilityId: shFacId,
    catalogHotelId: shFacId,
    name: 'SHERATON GRAND ĐÀ NẴNG',
    serviceType: 'hotel',
    region: 'Đà Nẵng',
    bookingEmail: 'danang.reservations@sheraton.com',
    emailVerified: true,
    emailVerifiedStatus: 'Đã xác minh',
    fundGroups: ['commit', 'top_account'],
    hasCommit: true,
    hasTopAccount: true,
    active: true
  });
  platform.setDoc('ops_system_config/ambiguous_sync_queue', {
    entries: [
      { entryId: 'stale_1', supplierCode: 'NCC-000019', facilityId: shFacId, name: 'SHERATON GRAND', status: 'pending' },
      { entryId: 'real_amb_1', supplierCode: '', facilityId: '', name: 'Unlinked Hotel', status: 'pending' }
    ]
  });
  platform.setDoc(`portal_public/hotels/${shFacId}`, {
    id: shFacId,
    productJson: JSON.stringify({
      id: shFacId,
      hotelName: 'SHERATON GRAND ĐÀ NẴNG',
      programs: [
        {
          title: 'HĐ 2027',
          stayFrom: '2027-01-01',
          stayTo: '2027-12-31',
          prices: [
            {
              title: 'Bảng giá 2027',
              columns: [{ label: 'Thấp điểm (01/01/2027-31/05/2027)' }],
              rows: [
                {
                  room: 'Deluxe Bay View',
                  beds: '1 King/Twin',
                  occupancy: '2 NL',
                  rates: [
                    { colLabel: 'Thấp điểm (01/01/2027-31/05/2027)', amount: 4200000 }
                  ]
                },
                {
                  room: 'Gala Dinner 31/12',
                  rates: [{ colLabel: 'Bắt buộc', amount: 2500000 }]
                }
              ]
            }
          ]
        }
      ]
    })
  });

  // Verify handleList prunes stale ambiguous entry & preserves Commit + Top Account
  const listRes = await callSuppliersApi(opsSuppliers, env, platform, founderJwt, { action: 'list' });
  assert.equal(listRes.status, 200);
  assert.equal(listRes.data.ambiguousSyncQueue.length, 1, 'Stale linked NCC-000019 must be pruned from ambiguousSyncQueue');
  const sh = listRes.data.suppliers.find((s) => s.supplierCode === 'NCC-000019');
  assert.ok(sh);
  assert.equal(sh.isPendingAmbiguous, false);
  assert.equal(sh.hasCommit, true);
  assert.equal(sh.hasTopAccount, true);

  // Verify net_v4_list auto-loads Sheraton real CTV rows (netVnd=null, Gala filtered out)
  const netRes = await callSuppliersApi(opsSuppliers, env, platform, founderJwt, {
    action: 'net_v4_list',
    supplierCode: 'NCC-000019'
  });
  assert.equal(netRes.status, 200);
  assert.equal(netRes.data.lines.length, 1, 'Sheraton must auto-load Deluxe Bay View (excluding Gala Dinner)');
  assert.equal(netRes.data.lines[0].ctvPriceVnd, 4200000);
  assert.equal(netRes.data.lines[0].netVnd, null, 'NEVER auto-copy CTV price to NET');

  // Verify import_supplier_vouchers saves batchCode, purchasedQty, receivedQty & expiryDate
  const vRes = await callSuppliersApi(opsSuppliers, env, platform, founderJwt, {
    action: 'import_supplier_vouchers',
    supplierCode: 'NCC-000019',
    supplierName: 'SHERATON GRAND ĐÀ NẴNG',
    batchCode: 'LO-2027-SH01',
    purchasedQty: 10,
    receivedQty: 2,
    expiryDate: '2027-12-31',
    purchasePriceVnd: 3500000,
    codes: ['001234', '001235']
  });
  assert.equal(vRes.status, 200);
  const vDocs = platform.listCollection('ops_supplier_commits').filter((d) => d.data?.voucherCode === '001234');
  assert.equal(vDocs.length, 1, 'Leading zero voucher code 001234 must be preserved');
  const vDoc = vDocs[0].data;
  assert.equal(vDoc.batchCode, 'LO-2027-SH01');
  assert.equal(vDoc.purchasedQty, 10);
  assert.equal(vDoc.receivedQty, 2);
  assert.equal(vDoc.expiryDate, '2027-12-31');
});

/* ============================================================================
 * TEST 8: v6.11.25 — 2-Way Sync COMMIT - VOUCHER - TOP ACCOUNT (Cols V/W/X):
 *   - One-shot Sheet -> Web reads ONLY W=TRUE rows, matches Col V, 0 new codes,
 *     0 deleted contracts, preserves catalogHidden=true price tabs
 *   - Web -> Sheet writeback updates ONLY W{row}:X{row} on tick/untick
 * ============================================================================ */
test('T30-M07 API [8/8]: v6.11.25 2-way COMMIT-VOUCHER-TOP ACCOUNT sync (Cols V/W/X), hidden price tab protection & Web->Sheet W/X writeback', async () => {
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  // Pure parser & formatter assertions
  assert.deepEqual(opsSuppliers.parseCommitTabColX('COMMIT + VOUCHER').fundGroups, ['commit', 'voucher']);
  assert.deepEqual(opsSuppliers.parseCommitTabColX('TOP ACCOUNT').fundGroups, ['top_account']);
  assert.equal(opsSuppliers.parseCommitTabColX('CHỜ XÁC NHẬN NHÓM').legacyCommitVoucherPending, true);
  assert.equal(opsSuppliers.formatCommitTabColX({ hasCommit: true, hasTopAccount: true }), 'COMMIT + TOP ACCOUNT');
  assert.equal(opsSuppliers.formatCommitTabColX({ legacyCommitVoucherPending: true }), 'CHỜ XÁC NHẬN NHÓM');
  assert.equal(opsSuppliers.formatCommitTabColX({}), '');

  const makeRow = (code, wVal, xVal, name = 'Hotel') => {
    const r = new Array(24).fill('');
    r[2] = name;
    r[21] = code;
    r[22] = wVal;
    r[23] = xVal;
    return r;
  };
  const headerRow = new Array(24).fill('');
  headerRow[2] = 'TÊN KHÁCH SẠN / RESORT';
  headerRow[21] = 'MÃ NCC WEB';
  headerRow[22] = 'HIỆN TRÊN CTV';
  headerRow[23] = 'NHÓM HIỂN THỊ CTV';

  const sheetValues = [
    headerRow,
    makeRow('NCC-000054', 'TRUE', 'VOUCHER', 'DOLPHIN'),
    makeRow('NCC-000087', 'TRUE', 'TOP ACCOUNT', 'INTERCON'),
    makeRow('NCC-000258', 'TRUE', 'COMMIT + VOUCHER', 'SEA OCTOPUS'),
    makeRow('NCC-000320', 'TRUE', 'CHỜ XÁC NHẬN NHÓM', 'SILK PATH'),
    makeRow('NCC-000192', 'TRUE', 'COMMIT', 'HIDDEN PRICE HOTEL'),
    makeRow('NCC-000999', 'TRUE', 'COMMIT', 'NON EXISTENT CODE'),
    makeRow('NCC-000139', 'FALSE', 'COMMIT', 'UNCHECKED W ROW')
  ];

  const sheetsUpdates = [];
  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk, {
    onSheetsFetch: (url, init) => {
      if (url.includes('fields=sheets.properties')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ sheets: [{ properties: { sheetId: 1901000002, title: 'COMMIT - VOUCHER - TOP ACCOUNT' } }] })
        };
      }
      if (url.includes('/values/')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            values: [
              ['MÃ NCC WEB', 'HIỆN TRÊN CTV', 'NHÓM HIỂN THỊ CTV'],
              ['NCC-000054', 'TRUE', 'VOUCHER'],
              ['NCC-000087', 'TRUE', 'TOP ACCOUNT']
            ]
          })
        };
      }
      if (url.includes(':batchUpdate')) {
        const parsedBody = JSON.parse(String(init?.body || '{}'));
        sheetsUpdates.push(parsedBody);
        return { ok: true, status: 200, json: async () => ({ totalUpdatedCells: 2 }) };
      }
      return null;
    }
  });
  const env = makeEnv();
  const founderJwt = await mintJwt(edgeAuth, { uid: 'uid-founder-v61125', email: 'founder@timestravel.vn', isSuperAdmin: true });
  platform.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    name: 'Founder',
    staffRole: 'super_admin',
    active: true
  });

  // Seed existing suppliers & an old contract (must NOT be deleted)
  platform.setDoc('ops_suppliers/NCC-000054', { supplierCode: 'NCC-000054', facilityId: 'fac_54', name: 'DOLPHIN', serviceType: 'hotel', active: true });
  platform.setDoc('ops_suppliers/NCC-000087', { supplierCode: 'NCC-000087', facilityId: 'fac_87', name: 'INTERCON', serviceType: 'hotel', active: true });
  platform.setDoc('ops_suppliers/NCC-000258', { supplierCode: 'NCC-000258', facilityId: 'fac_258', name: 'SEA OCTOPUS', serviceType: 'hotel', active: true });
  platform.setDoc('ops_suppliers/NCC-000320', { supplierCode: 'NCC-000320', facilityId: 'fac_320', name: 'SILK PATH', serviceType: 'hotel', active: true });
  platform.setDoc('ops_suppliers/NCC-000192', { supplierCode: 'NCC-000192', facilityId: 'fac_192_hidden', name: 'HIDDEN PRICE HOTEL', serviceType: 'hotel', catalogHidden: true, active: true });
  platform.setDoc('ops_suppliers/NCC-000139', { supplierCode: 'NCC-000139', facilityId: 'fac_139', name: 'UNCHECKED W ROW', serviceType: 'hotel', hasCommit: true, fundGroups: ['commit'], active: true });
  platform.setDoc('ops_supplier_commits/EXISTING_CONTRACT_2027', { contractFundId: 'EXISTING_CONTRACT_2027', supplierCode: 'NCC-000139', commitTarget: 500 });
  platform.setDoc('portal_public/design', {
    voucherCatalog: { includedIds: [], excludedIds: ['fac_192_hidden'] },
    fundBadgesByHotelId: {}
  });

  // 1) Run one-shot sync from Sheet -> Web
  const syncRes = await callSuppliersApi(opsSuppliers, env, platform, founderJwt, {
    action: 'sync_commit_voucher_top_acc_sheet',
    dryRun: false,
    sheetValues
  });
  assert.equal(syncRes.status, 200);
  assert.equal(syncRes.data.updatedCount, 5);
  assert.equal(syncRes.data.clearedCount, 1, 'W=FALSE row clears public Commit flag');
  assert.equal(syncRes.data.unmatchedCount, 1, 'NCC-000999 is unmatched and NEVER auto-created');
  assert.equal(syncRes.data.createdNewSuppliers, 0);
  assert.equal(syncRes.data.deletedContracts, 0);
  assert.equal(platform.getDoc('ops_suppliers/NCC-000999'), null, 'Must NEVER create new supplier code');
  assert.ok(platform.getDoc('ops_supplier_commits/EXISTING_CONTRACT_2027'), 'Must NEVER delete existing contracts');

  // Verify exact group flags
  assert.equal(platform.getDoc('ops_suppliers/NCC-000054').hasVoucher, true);
  assert.equal(platform.getDoc('ops_suppliers/NCC-000087').hasTopAccount, true);
  assert.deepEqual(platform.getDoc('ops_suppliers/NCC-000258').fundGroups, ['commit', 'voucher']);
  assert.equal(platform.getDoc('ops_suppliers/NCC-000320').legacyCommitVoucherPending, true);
  assert.equal(platform.getDoc('ops_suppliers/NCC-000139').hasCommit, false);

  // Verify hidden price tab protection!
  const rawDesignDoc = platform.getDoc('portal_public/design');
  const designAfter = rawDesignDoc?.json ? JSON.parse(rawDesignDoc.json) : rawDesignDoc;
  assert.equal(designAfter.voucherCatalog.includedIds.includes('fac_192_hidden'), false, 'Hidden price tab MUST stay hidden');
  assert.equal(designAfter.voucherCatalog.excludedIds.includes('fac_192_hidden'), true, 'Hidden price tab MUST remain in excludedIds');
  assert.equal(designAfter.voucherCatalog.includedIds.includes('fac_54'), true);

  // 2) Verify Web -> Sheet W/X writeback on tick & untick
  const updOn = await callSuppliersApi(opsSuppliers, env, platform, founderJwt, {
    action: 'update',
    supplierCode: 'NCC-000054',
    patch: { hasCommit: true, hasVoucher: true, hasTopAccount: false, fundGroupsExplicit: true }
  });
  assert.equal(updOn.status, 200);
  assert.equal(updOn.data.commitSheetWriteback.ok, true);
  assert.equal(updOn.data.commitSheetWriteback.rowNumber, 6);
  assert.equal(updOn.data.commitSheetWriteback.wValue, true);
  assert.equal(updOn.data.commitSheetWriteback.xValue, 'COMMIT + VOUCHER');
  assert.equal(sheetsUpdates[0].data[0].range, "'COMMIT - VOUCHER - TOP ACCOUNT'!W6:X6");

  const updOff = await callSuppliersApi(opsSuppliers, env, platform, founderJwt, {
    action: 'update',
    supplierCode: 'NCC-000087',
    patch: { hasCommit: false, hasVoucher: false, hasTopAccount: false, fundGroupsExplicit: true }
  });
  assert.equal(updOff.status, 200);
  assert.equal(updOff.data.commitSheetWriteback.ok, true);
  assert.equal(updOff.data.commitSheetWriteback.rowNumber, 7);
  assert.equal(updOff.data.commitSheetWriteback.wValue, false);
  assert.equal(updOff.data.commitSheetWriteback.xValue, '');
  assert.equal(sheetsUpdates[1].data[0].range, "'COMMIT - VOUCHER - TOP ACCOUNT'!W7:X7");
});

/* ============================================================================
 * TEST 9: v6.11.28 — 8-Prefix Auto-Code Standard (KS0001/VE001/VMB01/XE01/NH01/TOUR001/DT01/TT01)
 *         + Exact 7 Service Suppliers Allocation (VMB01..03, VE001..04) & 2-Tab Sheet Writeback
 * ============================================================================ */
test('T30-M07 API [9/9]: v6.11.28 allocates VMB01..03 & VE001..04 for 7 service suppliers, links AG/KK Top-up & auto-generates all 8 prefixes with 2-tab Sheet sync', async () => {
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  // Verify isLegacyOrCanonicalSupplierCode recognizes all 8 T30 prefixes
  for (const sampleCode of ['KS0001', 'VE001', 'VMB01', 'XE01', 'NH01', 'TOUR001', 'DT01', 'TT01', 'NCC-000001']) {
    assert.equal(opsSchema.isLegacyOrCanonicalSupplierCode(sampleCode), true, `Must recognize canonical code ${sampleCode}`);
  }

  const batchWrites = [];
  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk, {
    onSheetsFetch: (url, init) => {
      if (url.includes('fields=sheets.properties')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            sheets: [
              { properties: { sheetId: 2026122731, title: 'NCC DỊCH VỤ' } },
              { properties: { sheetId: 2026122007, title: 'EMAIL NHÀ CUNG CẤP' } }
            ]
          })
        };
      }
      if (url.includes('values:batchGet')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            valueRanges: [
              { values: [['Mã NCC', 'Tên', 'Loại', 'KV', 'To', 'CC', 'TT', 'TTKS', 'ID']] },
              { values: [['Mã NCC', 'Tên', 'Loại', 'PV', 'Quỹ', 'Link', 'TT', 'GC', 'ID']] }
            ]
          })
        };
      }
      if (url.includes(':batchUpdate')) {
        batchWrites.push(JSON.parse(String(init?.body || '{}')));
        return { ok: true, status: 200, json: async () => ({ totalUpdatedCells: 10 }) };
      }
      return null;
    }
  });
  const env = makeEnv();
  seedStandardStaff(platform);
  const founderJwt = await mintJwt(edgeAuth, { uid: 'uid-founder-v61128', email: 'founder@timestravel.vn', isSuperAdmin: true });

  const nccRows = [
    ['NHÀ CUNG CẤP DỊCH VỤ | TIMES TRAVEL'],
    ['Note'],
    ['Mã NCC', 'Nhà cung cấp', 'Loại dịch vụ', 'Nhóm sản phẩm / phạm vi', 'Quỹ / công nợ', 'Link đối soát', 'Trạng thái đồng bộ', 'Ghi chú nghiệp vụ', 'ID NCC (kỹ thuật)'],
    ['', 'AG29', 'Vé máy bay', 'Vé máy bay / PNR', 'Quỹ AG', 'ĐỐI SOÁT AG', 'Chờ Web cấp mã/ID', '', ''],
    ['', 'VMB Easy', 'Vé máy bay', 'Vé máy bay / PNR', 'Công nợ riêng', '', 'Chờ Web cấp mã/ID', '', ''],
    ['', 'VMB nguồn khác', 'Vé máy bay', 'Vé máy bay / PNR', 'Công nợ riêng', '', 'Chờ Web cấp mã/ID', '', ''],
    ['', 'KKDAY', 'Vé tham quan', 'Vé KKDAY', 'Quỹ KK', 'ĐỐI SOÁT KK', 'Chờ Web cấp mã/ID', '', ''],
    ['', 'Ký ức Hội An', 'Vé tham quan', 'Vé Ký ức Hội An', 'Công nợ riêng', '', 'Chờ Web cấp mã/ID', '', ''],
    ['', 'Núi Thần Tài', 'Vé tham quan', 'Vé Núi Thần Tài', 'Công nợ riêng', '', 'Chờ Web cấp mã/ID', '', ''],
    ['', 'Vé Tổng Hợp', 'Vé tham quan', 'Các vé khác', 'Công nợ riêng', '', 'Chờ Web cấp mã/ID', '', '']
  ];
  const emailRows = [
    ['EMAIL'],
    ['Note'],
    ['Mã NCC', 'Nhà cung cấp', 'Loại', 'Khu vực', 'Email booking (To)', 'Email CC', 'Trạng thái email', 'TTKS ID', 'ID cơ sở (kỹ thuật)'],
    ['', 'AG29', 'Vé máy bay', '', '', '', 'Chưa có email', '', ''],
    ['', 'VMB Easy', 'Vé máy bay', '', '', '', 'Chưa có email', '', ''],
    ['', 'VMB nguồn khác', 'Vé máy bay', '', '', '', 'Chưa có email', '', ''],
    ['', 'KKDAY', 'Vé tham quan', '', '', '', 'Chưa có email', '', ''],
    ['', 'Ký ức Hội An', 'Vé tham quan', '', '', '', 'Chưa có email', '', ''],
    ['', 'Núi Thần Tài', 'Vé tham quan', '', '', '', 'Chưa có email', '', ''],
    ['', 'Vé Tổng Hợp', 'Vé tham quan', '', '', '', 'Chưa có email', '', '']
  ];

  // 1) Approve all 7 service suppliers -> MUST issue VMB01..VMB03 and VE001..VE004 & write BOTH tabs!
  const syncRes = await callSuppliersApi(opsSuppliers, env, platform, founderJwt, {
    action: 'sync_service_suppliers_two_way',
    dryRun: false,
    founderApproved: true,
    nccDichVuValues: nccRows,
    emailNccValues: emailRows
  });
  assert.equal(syncRes.status, 200);
  assert.equal(syncRes.data.approvedCount, 7);
  const codeByName = Object.fromEntries(syncRes.data.approvedItems.map((it) => [it.supplierName, it.supplierCode]));
  assert.deepEqual(codeByName, {
    AG29: 'VMB01',
    'VMB Easy': 'VMB02',
    'VMB nguồn khác': 'VMB03',
    KKDAY: 'VE001',
    'Ký ức Hội An': 'VE002',
    'Núi Thần Tài': 'VE003',
    'Vé Tổng Hợp': 'VE004'
  });
  assert.equal(platform.getDoc('ops_suppliers/VMB01').hasTopupFund, true);
  assert.equal(platform.getDoc('ops_suppliers/VMB01').reconcileSheetGid, 2026122303);
  assert.equal(platform.getDoc('ops_suppliers/VE001').hasTopupFund, true);
  assert.equal(platform.getDoc('ops_suppliers/VE001').reconcileSheetGid, 2026122304);
  assert.equal(platform.getDoc('ops_suppliers/VMB02').hasTopupFund, false);
  assert.equal(platform.getDoc('ops_suppliers/VE002').hasTopupFund, false);
  assert.ok(batchWrites[0].data.some((d) => d.range === "'NCC DỊCH VỤ'!A4" && d.values[0][0] === 'VMB01'));
  assert.ok(batchWrites[0].data.some((d) => d.range === "'EMAIL NHÀ CUNG CẤP'!A4" && d.values[0][0] === 'VMB01'));
  assert.ok(batchWrites[0].data.some((d) => d.range === "'NCC DỊCH VỤ'!G4" && d.values[0][0] === 'Đã đồng bộ Web'));

  // 2) Creating a new supplier on Web auto-generates next sequential 8-prefix code & writes back to Sheet!
  const expectedWebCreates = [
    ['flight', 'Bamboo Airway Test', 'VMB04'],
    ['ticket', 'Sun World Ba Na Test', 'VE005'],
    ['car', 'Xe Limousine Test', 'XE01'],
    ['restaurant', 'Nhà hàng Hải Sản Test', 'NH01'],
    ['landtour', 'Landtour Phú Quốc Test', 'TOUR001'],
    ['cruise', 'Du thuyền Ambassador Test', 'DT01'],
    ['payment_partner', 'Tingee Test Partner', 'TT01']
  ];
  for (const [svc, name, expectedCode] of expectedWebCreates) {
    const cr = await callSuppliersApi(opsSuppliers, env, platform, founderJwt, {
      action: 'create',
      name,
      serviceType: svc,
      region: 'Đà Nẵng'
    });
    assert.equal(cr.status, 201, `Create ${svc} must succeed`);
    assert.equal(cr.data.supplier.supplierCode, expectedCode, `${svc} must auto-generate ${expectedCode}`);
    assert.equal(cr.data.masterSheetWriteback.ok, true, `${svc} must auto-sync back to Sheet`);
    assert.equal(cr.data.masterSheetWriteback.syncedEmailTab, true);
    assert.equal(cr.data.masterSheetWriteback.syncedNccDichVuTab, true);
  }
});

/* ============================================================================
 * TEST 10: v6.11.35 — KS TOÀN QUỐC Col S sync (by P gid / R TTKS / Hoiana KS0008),
 *          EMAIL NCC E/F/G sync (by A+I), and strict NOT_PRICED_YET-only NCC CHƯA CÓ GIÁ
 * ============================================================================ */
test('T30-M07 API [10/10]: v6.11.35 syncs blank Col S + Hoiana KS0008, reads Email E/F/G by A+I & keeps expired/error out of NCC CHUA CO GIA', async () => {
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  // 1) Strict separation in buildUnpricedSuppliersSheetPayload
  const unp = opsSuppliers.buildUnpricedSuppliersSheetPayload({
    dataEnv: 'live',
    suppliers: [
      { supplierCode: 'KS0001', facilityId: 'f1', name: 'KS Active', serviceType: 'hotel', priceSheetStatus: 'HAS_PRICE_SHEET', active: true },
      { supplierCode: 'KS0002', facilityId: 'f2', name: 'KS Expired', serviceType: 'hotel', priceSheetStatus: 'PRICE_EXPIRED', active: true },
      { supplierCode: 'KS0003', facilityId: 'f3', name: 'KS Conn Error', serviceType: 'hotel', priceSheetStatus: 'PRICE_SOURCE_UNKNOWN', active: true },
      { supplierCode: 'KS0004', facilityId: 'f4', name: 'KS Truly Unpriced', serviceType: 'hotel', priceSheetStatus: 'NOT_PRICED_YET', active: true }
    ]
  });
  assert.equal(unp.ok, true);
  assert.equal(unp.rows.length, 1, 'ONLY truly NOT_PRICED_YET hotel may enter NCC CHUA CO GIA');
  assert.equal(unp.rows[0].supplierCode, 'KS0004');
  assert.equal(unp.expiredExcludedCount, 1);
  assert.equal(unp.technicalErrorExcludedCount, 1);

  // 2) sync_ks_toan_quoc_col_s + sync_email_ncc_from_sheet
  const batchWrites = [];
  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk, {
    onSheetsFetch: (url, init) => {
      if (url.includes(':batchUpdate')) {
        batchWrites.push(JSON.parse(String(init?.body || '{}')));
        return { ok: true, status: 200, json: async () => ({ totalUpdatedCells: 5 }) };
      }
      return null;
    }
  });
  const env = makeEnv();
  seedStandardStaff(platform);
  const founderJwt = await mintJwt(edgeAuth, { uid: 'uid-founder-v61135', email: 'founder@timestravel.vn', isSuperAdmin: true });

  platform.setDoc('ops_suppliers/NCC-000100', { supplierCode: 'NCC-000100', facilityId: 'fac_gid_hit', name: 'MƯỜNG THANH SAPA 4*', serviceType: 'hotel', region: 'Sapa', active: true });
  platform.setDoc('ops_suppliers/KS0008', { supplierCode: 'KS0008', facilityId: 'fac_hoiana_res', name: 'HOIANA RESIDENCES 5*', serviceType: 'hotel', region: 'Hội An', catalogHidden: true, active: true });
  platform.setDoc('ops_system_config/supplier_price_audit_v1', {
    entriesJson: JSON.stringify({ fac_gid_hit: { g: '1072827200', pr: [{ sf: '2026-01-01', st: '2027-12-31' }] } })
  });

  const makeKsRow = (name, area, pLink, ttks, colS = '') => {
    const r = new Array(19).fill('');
    r[1] = area;
    r[3] = name;
    r[15] = pLink;
    r[17] = ttks;
    r[18] = colS;
    return r;
  };
  const ksRes = await callSuppliersApi(opsSuppliers, env, platform, founderJwt, {
    action: 'sync_ks_toan_quoc_col_s',
    dryRun: false,
    ksToanQuocValues: [
      new Array(19).fill('HDR'),
      makeKsRow('MƯỜNG THANH SAPA', 'SAPA', 'https://docs.google.com/spreadsheets/d/x/edit#gid=1072827200', 'TTKS-0014', ''),
      makeKsRow('HOIANA RESIDENCES 5*', 'HỘI AN', 'https://docs.google.com/spreadsheets/d/x/edit#gid=762729041', 'TTKS-0139', '')
    ],
    emailNccValues: [
      new Array(9).fill('HDR'),
      ['NCC-000100', 'MƯỜNG THANH SAPA 4*', 'Khách sạn', 'Sapa', '', '', 'Chưa có email', 'TTKS-0014', 'fac_gid_hit']
    ]
  });
  assert.equal(ksRes.status, 200);
  assert.equal(ksRes.data.matchedCount, 2);
  assert.equal(ksRes.data.emailAppendedCount, 1, 'Hoiana Residences KS0008 must be appended to EMAIL NCC');
  assert.ok(batchWrites[0].data.some((d) => d.range === "'KS TOÀN QUỐC'!S6" && d.values[0][0] === 'NCC-000100'));
  assert.ok(batchWrites[0].data.some((d) => d.range === "'KS TOÀN QUỐC'!S7" && d.values[0][0] === 'KS0008'));
  assert.ok(batchWrites[0].data.some((d) => d.range === "'EMAIL NHÀ CUNG CẤP'!A5:I5" && d.values[0][0] === 'KS0008' && d.values[0][8] === 'fac_hoiana_res'));

  // 3) Sync Email E/F/G from EMAIL NHÀ CUNG CẤP strictly by A + I
  const emRes = await callSuppliersApi(opsSuppliers, env, platform, founderJwt, {
    action: 'sync_email_ncc_from_sheet',
    dryRun: false,
    emailNccValues: [
      new Array(9).fill('HDR'),
      ['NCC-000100', 'MƯỜNG THANH SAPA 4*', 'Khách sạn', 'Sapa', 'rsvn@mtsapa.vn', 'sales@mtsapa.vn', 'Đã xác minh', 'TTKS-0014', 'fac_gid_hit'],
      ['KS0008', 'HOIANA RESIDENCES 5*', 'Khách sạn', 'Hội An', 'res@hoiana.com', '', 'Cần rà email', 'TTKS-0139', 'fac_hoiana_res']
    ]
  });
  assert.equal(emRes.status, 200);
  assert.equal(emRes.data.updatedCount, 2);
  assert.equal(platform.getDoc('ops_suppliers/NCC-000100').emailVerified, true);
  assert.equal(platform.getDoc('ops_suppliers/NCC-000100').bookingEmail, 'rsvn@mtsapa.vn');
  assert.equal(platform.getDoc('ops_suppliers/KS0008').emailVerified, false, 'Cần rà email must NOT be marked verified');
  assert.equal(platform.getDoc('ops_suppliers/KS0008').bookingEmail, 'res@hoiana.com');
});
