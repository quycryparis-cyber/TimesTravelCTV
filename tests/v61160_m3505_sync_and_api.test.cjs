'use strict';

/**
 * Times Travel CTV v6.11.60 — Wave 1 Comprehensive Test Suite (M35.05 Sync, API & UI)
 * Verifies:
 *   1. handleSyncEmailNccFromSheet: range A3:I2000, alias redirect + legacyCodes + Col I facilityId lookup (0 CODE_NOT_FOUND oan),
 *      Nava (NCC-000205, Chốt theo Sales, TO+CC), TUI BLUE (NCC-000008, Chốt theo Sales, TO),
 *      Marriott (NCC-000108, Đã xác minh, TO+2CC), VOCO (KS0007, Đã xác minh, TO+3CC),
 *      clean CC filtering, and downgrade when Sheet switches to Cần rà email / Chưa có email / Chờ xác minh.
 *   2. parseIntegratedEmailRows (C=serviceType, D=area, drops Col J), handleSyncSupplierEmailsFromSheet
 *      (A4:I2000, preserves Chốt theo Sales, allows explicit Sheet downgrade), import_integrated_emails.
 *   3. serviceSuppliersSyncEngine (planServiceSuppliersTwoWaySync & computeSupplierPricingEmailAudit) +
 *      ops-sheet-bridge (supplier_emails domain): preserves Chốt theo Sales & strips disallowed CC.
 *   4. ops-email preview_booking_email: Chốt theo Sales returns verified=true, clean to/supplierCc & exact status;
 *      Cần rà email / Chỉ xin giá stays blocked.
 *   5. catalog-writeback writeSupplierEmailToNguonHangSheet + ops-suppliers action='update':
 *      preserves 'Chốt theo Sales' & 'Cần rà email' when saving and writing back E:G.
 *   6. ops-orders create_quick: resolves verifiedSupplierEmail ONLY for eligible sanitized suppliers,
 *      blocking Cần rà email / Chờ xác minh / internal emails from leaking via direct API calls.
 *   7. OpsSuppliersView UI: badge distinction ('Chốt theo Sales' st-sales_approved vs 'Đã xác minh' st-confirmed),
 *      VERIFY_FILTERS & audit grouping, and Edit modal preserving 'Chốt theo Sales' on save.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const loadEsm = (...parts) => import(repoFileUrl(...parts));

function makeRsa(kid = 'kid-v61160-m3505-sync') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa();
const SHEET_ID = '1q7UoFMxJuRDv9nFxftRk5lcj0p7djBlpHCjVtWTTK20';

async function mintJwt(edgeAuth, { uid, email, isSuperAdmin = false, role = 'super_admin' }) {
  const iat = Math.floor(Date.now() / 1000) - 5;
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      email,
      isSuperAdmin,
      role,
      iat,
      exp: iat + 3600
    },
    SHARED_RSA.pem,
    { kid: SHARED_RSA.kid }
  );
}

function makeEnv(extra = {}) {
  return {
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'tt-edge-auth@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    NGUON_HANG_SHEET_ID: SHEET_ID,
    SUPPLIER_MASTER_SHEET_ID: SHEET_ID,
    TT_BRIDGE_HMAC_SECRET: 'test-bridge-secret-v61160-m3505',
    OPS_BRIDGE_WORKBOOK_ALLOWLIST: JSON.stringify({ supplier_emails: [SHEET_ID] }),
    ...extra
  };
}

function makeMockPlatform(edgeAuth, pubJwk, { onSheetsFetch = null } = {}) {
  const docs = new Map();
  const sheetsRequests = [];
  let txSeq = 1;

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
      updateTime: '2026-12-30T10:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    const prefix = 'projects/timestravelctv/databases/(default)/documents/';

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token-m3505', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.includes('sheets.googleapis.com/v4/spreadsheets/')) {
      sheetsRequests.push({ method, url, decodedUrl: decodeURIComponent(url), body: init.body ? JSON.parse(init.body) : null });
      if (typeof onSheetsFetch === 'function') {
        const custom = await onSheetsFetch({ method, url, decodedUrl: decodeURIComponent(url), init });
        if (custom) return custom;
      }
      return new Response(JSON.stringify({ values: [] }), { status: 200 });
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
        if (w.update?.name) {
          const rel = w.update.name.startsWith(prefix) ? w.update.name.slice(prefix.length) : w.update.name;
          const parsed = edgeAuth.parseFirestoreDoc(w.update) || {};
          const prev = docs.get(rel) || {};
          const mask = w.updateMask?.fieldPaths;
          if (Array.isArray(mask) && mask.length > 0) {
            const merged = { ...prev };
            for (const f of mask) {
              if (Object.prototype.hasOwnProperty.call(parsed, f)) merged[f] = parsed[f];
            }
            docs.set(rel, merged);
          } else {
            docs.set(rel, parsed);
          }
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }

    const idx = url.indexOf(prefix);
    if (idx !== -1) {
      const rest = url.slice(idx + prefix.length).split('?')[0];
      if (rest.endsWith(':runQuery')) {
        const qBody = JSON.parse(init.body || '{}');
        const sq = qBody.structuredQuery || {};
        const colId = sq.from?.[0]?.collectionId || '';
        const ff = sq.where?.fieldFilter;
        const fieldPath = ff?.field?.fieldPath || '';
        const expectedVal = ff?.value?.stringValue ?? ff?.value?.booleanValue ?? null;
        const matched = [];
        for (const [k, v] of docs.entries()) {
          if (colId && !k.startsWith(`${colId}/`)) continue;
          if (fieldPath && expectedVal !== null && v?.[fieldPath] !== expectedVal) continue;
          matched.push({ document: toPayload(k, v), readTime: '2026-12-30T10:00:00Z' });
        }
        return new Response(JSON.stringify(matched.length ? matched : [{ readTime: '2026-12-30T10:00:00Z' }]), { status: 200 });
      }
      const parts = rest.split('/');
      if (method === 'GET' && parts.length === 1) {
        const col = parts[0];
        const documents = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(`${col}/`)) documents.push(toPayload(k, v));
        }
        return new Response(JSON.stringify({ documents }), { status: 200 });
      }
      if (method === 'GET' && parts.length === 2) {
        const key = `${parts[0]}/${decodeURIComponent(parts[1])}`;
        if (!docs.has(key)) return new Response('{}', { status: 404 });
        return new Response(JSON.stringify(toPayload(key, docs.get(key))), { status: 200 });
      }
      if (method === 'PATCH' && parts.length === 2) {
        const key = `${parts[0]}/${decodeURIComponent(parts[1])}`;
        const body = JSON.parse(init.body || '{}');
        const parsed = edgeAuth.parseFirestoreDoc(body) || {};
        docs.set(key, { ...(docs.get(key) || {}), ...parsed });
        return new Response(JSON.stringify(toPayload(key, docs.get(key))), { status: 200 });
      }
    }
    return new Response('{}', { status: 404 });
  }

  return { setDoc, getDoc, fetcher, sheetsRequests };
}

async function callJsonApi(mod, path, env, platform, jwt, bodyObj) {
  const res = await mod.onRequestPost({
    request: new Request(`https://ctv.timestravel.vn${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${jwt}`,
        'Content-Type': 'application/json',
        Origin: 'https://ctv.timestravel.vn'
      },
      body: JSON.stringify(bodyObj)
    }),
    env,
    fetcher: platform.fetcher
  });
  return { status: res.status, data: await res.json() };
}

async function withDom(fn) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/', width: 1280, height: 860 });
  try {
    return await fn(win, win.document);
  } finally {
    await win.happyDOM.close();
  }
}

/* ==================== 1. handleSyncEmailNccFromSheet (Range A3:I2000, Aliases, 4 Real Rows & Downgrade) ==================== */

test('M35.05 Sync [1/7]: handleSyncEmailNccFromSheet reads A3:I2000, resolves NCC-000xxx aliases & Col I (0 CODE_NOT_FOUND), preserves Chốt theo Sales & handles downgrade', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const opsSuppliers = await loadEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const sheetRowsInitial = [
    ['Mã NCC', 'Tên cơ sở', 'Loại NCC', 'Khu vực', 'TO', 'CC', 'Trạng thái email', 'TTKS ID', 'ID cơ sở CTV'],
    // Nava: alias redirect NCC-000205 -> KS0205, Chốt theo Sales, TO + CC (with disallowed Times/finance/OTA & duplicate TO stripped)
    ['NCC-000205', 'Nava Hotel', 'Khách sạn', 'Đà Nẵng', 'rsvn@navahotel.vn', 'rsvn@navahotel.vn; sales@navahotel.vn; book.timestravel@gmail.com; ketoan@navahotel.vn; rsvn@agoda.com', 'Chốt theo Sales', 'TTKS-0205', '9bfedc694e50b0f50840a1ee5832a85d'],
    // TUI BLUE Nha Trang: NO alias doc, matched cleanly via Col I facilityId fallback (0 CODE_NOT_FOUND oan!), Chốt theo Sales
    ['NCC-000008', 'TUI BLUE Nha Trang', 'Khách sạn', 'Nha Trang', 'reservations@tuibluenhatrang.com', '', 'Chốt theo Sales', 'TTKS-0008', '087d560b87cde8ff11aac56c9816ef7c'],
    // Marriott Hội An: matched via legacyCodes array on KS0108, Đã xác minh, TO + 2 CC
    ['NCC-000108', 'Marriott Hội An', 'Khách sạn', 'Hội An', 'mhrs.dadha.reservations@marriott.com', 'dos.dadha@marriott.com; sales.dadha@marriott.com', 'Đã xác minh', 'TTKS-0108', 'fac_marriott_ha_108'],
    // VOCO: direct KS0007 match, Đã xác minh, TO + 3 CC
    ['KS0007', 'voco Ma Belle Danang', 'Khách sạn', 'Đà Nẵng', 'reservations@vocodanang.com', 'sales1@vocodanang.com; sales2@vocodanang.com; dos@vocodanang.com', 'Đã xác minh', 'TTKS-0338', 'fac_voco_ks0007']
  ];

  let activeSheetValues = sheetRowsInitial;
  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk, {
    onSheetsFetch: ({ decodedUrl }) => {
      if (decodedUrl.includes('fields=sheets.properties')) {
        return new Response(JSON.stringify({
          sheets: [{ properties: { sheetId: 2026122007, title: 'EMAIL NHÀ CUNG CẤP' } }]
        }), { status: 200 });
      }
      if (decodedUrl.includes('/values/')) {
        return new Response(JSON.stringify({ values: activeSheetValues }), { status: 200 });
      }
      return null;
    }
  });
  const env = makeEnv();
  platform.setDoc('portal_admins/founder@timestravel.vn', { active: true, staffRole: 'super_admin', isSuperAdmin: true, name: 'Founder' });

  // Nava: canonical KS0205 + alias redirect doc NCC-000205
  platform.setDoc('ops_suppliers/NCC-000205', {
    supplierCode: 'NCC-000205',
    isAliasRedirect: true,
    supersededByCode: 'KS0205'
  });
  platform.setDoc('ops_suppliers/KS0205', {
    supplierCode: 'KS0205',
    name: 'Nava Hotel',
    serviceType: 'hotel',
    facilityId: '9bfedc694e50b0f50840a1ee5832a85d',
    active: true
  });
  // TUI BLUE Nha Trang: ONLY canonical KS0008 (no NCC-000008 alias doc, no legacyCodes) -> must resolve via Col I facilityId!
  platform.setDoc('ops_suppliers/KS0008', {
    supplierCode: 'KS0008',
    name: 'TUI BLUE Nha Trang',
    serviceType: 'hotel',
    facilityId: '087d560b87cde8ff11aac56c9816ef7c',
    active: true
  });
  // Marriott Hội An: canonical KS0108 with legacyCodes=['NCC-000108']
  platform.setDoc('ops_suppliers/KS0108', {
    supplierCode: 'KS0108',
    legacyCodes: ['NCC-000108'],
    name: 'Marriott Hội An',
    serviceType: 'hotel',
    facilityId: 'fac_marriott_ha_108',
    active: true
  });
  // VOCO: canonical KS0007
  platform.setDoc('ops_suppliers/KS0007', {
    supplierCode: 'KS0007',
    name: 'voco Ma Belle Danang',
    serviceType: 'hotel',
    facilityId: 'fac_voco_ks0007',
    active: true
  });

  const jwt = await mintJwt(edgeAuth, { uid: 'u-founder', email: 'founder@timestravel.vn', isSuperAdmin: true });
  const res1 = await callJsonApi(opsSuppliers, '/api/ops-suppliers', env, platform, jwt, {
    action: 'sync_email_ncc_from_sheet',
    dryRun: false
  });
  assert.equal(res1.status, 200);
  assert.equal(res1.data.ok, true);
  assert.equal(res1.data.skippedMismatchCount, 0, 'Must have 0 CODE_NOT_FOUND oan');
  assert.equal(res1.data.updatedCount, 4);

  // Verify range read was A3:I2000 (NOT A3:I500)
  const readReq = platform.sheetsRequests.find((r) => r.decodedUrl.includes('/values/'));
  assert.ok(readReq, 'Must query Sheets values endpoint');
  assert.match(readReq.decodedUrl, /A3:I2000/, 'handleSyncEmailNccFromSheet must read A3:I2000');

  // Verify Nava (KS0205): Chốt theo Sales preserved, CC stripped cleanly, alias doc untouched
  const nava = platform.getDoc('ops_suppliers/KS0205');
  assert.equal(nava.bookingEmail, 'rsvn@navahotel.vn');
  assert.deepEqual(nava.bookingCcEmails, ['sales@navahotel.vn']);
  assert.equal(nava.bookingCc, 'sales@navahotel.vn');
  assert.equal(nava.emailVerified, true);
  assert.equal(nava.emailVerifiedStatus, 'Chốt theo Sales');
  assert.equal(platform.getDoc('ops_suppliers/NCC-000205').isAliasRedirect, true, 'Alias redirect doc must NOT be overwritten');

  // Verify TUI BLUE (KS0008): matched via Col I facilityId, Chốt theo Sales preserved
  const tuiBlue = platform.getDoc('ops_suppliers/KS0008');
  assert.equal(tuiBlue.bookingEmail, 'reservations@tuibluenhatrang.com');
  assert.deepEqual(tuiBlue.bookingCcEmails, []);
  assert.equal(tuiBlue.emailVerified, true);
  assert.equal(tuiBlue.emailVerifiedStatus, 'Chốt theo Sales');

  // Verify Marriott (KS0108): Đã xác minh, TO + 2 CC
  const marriott = platform.getDoc('ops_suppliers/KS0108');
  assert.equal(marriott.bookingEmail, 'mhrs.dadha.reservations@marriott.com');
  assert.deepEqual(marriott.bookingCcEmails, ['dos.dadha@marriott.com', 'sales.dadha@marriott.com']);
  assert.equal(marriott.emailVerified, true);
  assert.equal(marriott.emailVerifiedStatus, 'Đã xác minh');

  // Verify VOCO (KS0007): Đã xác minh, TO + 3 CC
  const voco = platform.getDoc('ops_suppliers/KS0007');
  assert.equal(voco.bookingEmail, 'reservations@vocodanang.com');
  assert.deepEqual(voco.bookingCcEmails, ['sales1@vocodanang.com', 'sales2@vocodanang.com', 'dos@vocodanang.com']);
  assert.equal(voco.emailVerified, true);
  assert.equal(voco.emailVerifiedStatus, 'Đã xác minh');

  // Now simulate Sheet edits downgrading Nava -> 'Cần rà email' & TUI BLUE -> 'Chưa có email' (blank TO)
  activeSheetValues = [
    sheetRowsInitial[0],
    ['NCC-000205', 'Nava Hotel', 'Khách sạn', 'Đà Nẵng', 'rsvn@navahotel.vn', 'sales@navahotel.vn', 'Cần rà email', 'TTKS-0205', '9bfedc694e50b0f50840a1ee5832a85d'],
    ['NCC-000008', 'TUI BLUE Nha Trang', 'Khách sạn', 'Nha Trang', '', '', 'Chưa có email', 'TTKS-0008', '087d560b87cde8ff11aac56c9816ef7c'],
    sheetRowsInitial[3],
    sheetRowsInitial[4]
  ];
  const res2 = await callJsonApi(opsSuppliers, '/api/ops-suppliers', env, platform, jwt, {
    action: 'sync_email_ncc_from_sheet',
    dryRun: false
  });
  assert.equal(res2.status, 200);
  assert.equal(res2.data.updatedCount, 2);

  const navaAfter = platform.getDoc('ops_suppliers/KS0205');
  assert.equal(navaAfter.emailVerified, false, 'Must downgrade Nava when Sheet switches to Cần rà email');
  assert.equal(navaAfter.emailVerifiedStatus, 'Cần rà email');
  const tuiAfter = platform.getDoc('ops_suppliers/KS0008');
  assert.equal(tuiAfter.emailVerified, false, 'Must downgrade TUI BLUE when Sheet clears email');
  assert.equal(tuiAfter.bookingEmail, '');
  assert.equal(tuiAfter.emailVerifiedStatus, 'Chưa có email');
});

/* ==================== 2. parseIntegratedEmailRows (C/D fix) & handleSyncSupplierEmailsFromSheet ==================== */

test('M35.05 Sync [2/7]: parseIntegratedEmailRows maps C=serviceType & D=area, sync_supplier_emails_from_sheet reads A4:I2000, keeps Chốt theo Sales & allows downgrade', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const opsSuppliers = await loadEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const parsed = opsSuppliers.parseIntegratedEmailRows({
    rowOffset: 3,
    rows: [
      ['NCC-000205', 'Nava Hotel', 'Khách sạn', 'Đà Nẵng', 'rsvn@navahotel.vn', 'sales@navahotel.vn', 'Chốt theo Sales', 'TTKS-0205', '9bfedc694e50b0f50840a1ee5832a85d', 'COL_J_REF_SECRET']
    ]
  });
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].serviceType, 'Khách sạn', 'Col C (r[2]) MUST map to serviceType');
  assert.equal(parsed[0].area, 'Đà Nẵng', 'Col D (r[3]) MUST map to area');
  assert.equal(parsed[0].emailVerifiedStatus, 'Chốt theo Sales');
  assert.equal(JSON.stringify(parsed[0]).includes('COL_J_REF_SECRET'), false);

  // Test handleSyncSupplierEmailsFromSheet with A4:I2000 + Chốt theo Sales + explicit downgrade over manual verified
  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk, {
    onSheetsFetch: ({ decodedUrl }) => {
      if (decodedUrl.includes('A4:I2000')) {
        return new Response(JSON.stringify({
          values: [
            ['KS0205', 'Nava Hotel', 'Khách sạn', 'Đà Nẵng', 'rsvn@navahotel.vn', 'sales@navahotel.vn; sales@timestravel.vn', 'Chốt theo Sales', 'TTKS-0205', '9bfedc694e50b0f50840a1ee5832a85d'],
            ['KS0099', 'Downgrade Hotel', 'Khách sạn', 'Huế', 'old@downgrade.vn', '', 'Cần rà email', 'TTKS-0099', 'fac_downgrade_99']
          ]
        }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }
  });
  const env = makeEnv();
  platform.setDoc('portal_admins/founder@timestravel.vn', { active: true, staffRole: 'super_admin', isSuperAdmin: true, name: 'Founder' });
  platform.setDoc('ops_suppliers/KS0205', {
    supplierCode: 'KS0205',
    name: 'Nava Hotel',
    serviceType: 'hotel',
    facilityId: '9bfedc694e50b0f50840a1ee5832a85d',
    bookingEmail: '',
    emailVerified: false
  });
  // Previously manually verified, now Sheet explicitly marks 'Cần rà email' -> MUST downgrade instead of sticking!
  platform.setDoc('ops_suppliers/KS0099', {
    supplierCode: 'KS0099',
    name: 'Downgrade Hotel',
    serviceType: 'hotel',
    facilityId: 'fac_downgrade_99',
    bookingEmail: 'old@downgrade.vn',
    emailVerified: true,
    emailVerifiedManual: true,
    emailImportSource: 'manual',
    emailVerifiedStatus: 'Đã xác minh'
  });

  const jwt = await mintJwt(edgeAuth, { uid: 'u-founder', email: 'founder@timestravel.vn', isSuperAdmin: true });
  const syncRes = await callJsonApi(opsSuppliers, '/api/ops-suppliers', env, platform, jwt, {
    action: 'sync_supplier_emails_from_sheet',
    dryRun: false
  });
  assert.equal(syncRes.status, 200);
  assert.equal(syncRes.data.sourceRange, "'EMAIL NHÀ CUNG CẤP'!A4:I2000");
  assert.equal(syncRes.data.matchedCount, 2);

  const savedNava = platform.getDoc('ops_suppliers/KS0205');
  assert.equal(savedNava.emailVerified, true);
  assert.equal(savedNava.emailVerifiedStatus, 'Chốt theo Sales');
  assert.deepEqual(savedNava.bookingCcEmails, ['sales@navahotel.vn']);

  const savedDown = platform.getDoc('ops_suppliers/KS0099');
  assert.equal(savedDown.emailVerified, false, 'Explicit Sheet Cần rà email MUST downgrade stale verified status');
  assert.equal(savedDown.emailVerifiedStatus, 'Cần rà email');
});

/* ==================== 3. serviceSuppliersSyncEngine & ops-sheet-bridge ==================== */

test('M35.05 Sync [3/7]: serviceSuppliersSyncEngine & ops-sheet-bridge accept & preserve "Chốt theo Sales" and filter disallowed CC', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const engine = await loadEsm('functions', '_lib', 'serviceSuppliersSyncEngine.js');
  const bridge = await loadEsm('functions', 'api', 'ops-sheet-bridge.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  // A) planServiceSuppliersTwoWaySync
  const plan = engine.planServiceSuppliersTwoWaySync({
    webSuppliers: [
      { supplierCode: 'KS0205', supplierId: '9bfedc694e50b0f50840a1ee5832a85d', facilityId: '9bfedc694e50b0f50840a1ee5832a85d', name: 'Nava Hotel', serviceType: 'hotel', active: true }
    ],
    nccDichVuValues: [],
    emailNccValues: [
      ['Mã NCC', 'Tên cơ sở', 'Loại NCC', 'Khu vực', 'TO', 'CC', 'Trạng thái email', 'TTKS ID', 'ID cơ sở CTV'],
      ['KS0205', 'Nava Hotel', 'Khách sạn', 'Đà Nẵng', 'rsvn@navahotel.vn', 'sales@navahotel.vn; finance@navahotel.vn; sales@timestravel.vn; rsvn@navahotel.vn', 'Chốt theo Sales', 'TTKS-0205', '9bfedc694e50b0f50840a1ee5832a85d']
    ]
  });
  assert.equal(plan.emailUpdatesToWeb.length, 1);
  assert.equal(plan.emailUpdatesToWeb[0].emailVerifiedStatus, 'Chốt theo Sales');
  assert.deepEqual(plan.emailUpdatesToWeb[0].bookingCcEmails, ['sales@navahotel.vn']);

  // B) computeSupplierPricingEmailAudit
  const audit = engine.computeSupplierPricingEmailAudit({
    suppliers: [
      { supplierCode: 'KS0205', facilityId: 'fac_1', name: 'Nava', serviceType: 'hotel', bookingEmail: 'rsvn@navahotel.vn', bookingCcEmails: ['sales@navahotel.vn', 'ketoan@navahotel.vn'], emailVerified: true, emailVerifiedStatus: 'Chốt theo Sales', active: true },
      { supplierCode: 'KS0206', facilityId: 'fac_2', name: 'Review Hotel', serviceType: 'hotel', bookingEmail: 'info@review.vn', emailVerified: true, emailVerifiedStatus: 'Cần rà email', active: true }
    ]
  });
  assert.equal(audit.email.verifiedToCount, 1);
  assert.equal(audit.email.verifiedTo[0].emailVerifiedStatus, 'Chốt theo Sales');
  assert.equal(audit.email.verifiedTo[0].ccCount, 1, 'ketoan@navahotel.vn must be stripped from CC count');
  assert.equal(audit.email.unverifiedToCount, 1);
  assert.equal(audit.email.unverifiedTo[0].emailVerifiedStatus, 'Cần rà email');

  // C) ops-sheet-bridge supplier_emails domain
  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  platform.setDoc('ops_system_config/default', { activeDataEnv: 'live', supplierMasterSheetId: SHEET_ID });
  platform.setDoc('ops_suppliers/KS0205', {
    supplierCode: 'KS0205',
    name: 'Nava Hotel',
    facilityId: '9bfedc694e50b0f50840a1ee5832a85d',
    serviceType: 'hotel'
  });

  const payload = {
    rowOffset: 3,
    rows: [
      ['KS0205', 'Nava Hotel', 'Khách sạn', 'Đà Nẵng', 'rsvn@navahotel.vn', 'sales@navahotel.vn; sales@phuongngotravel.com', 'Chốt theo Sales', 'TTKS-0205', '9bfedc694e50b0f50840a1ee5832a85d']
    ]
  };
  const rawBody = JSON.stringify(payload);
  const ts = String(Math.floor(Date.now() / 1000));
  const nonce = `nonce_m3505_${Date.now()}`;
  const bodySha256 = await edgeAuth.sha256HexEdge(rawBody);
  const canonical = bridge.buildBridgeCanonicalString({
    timestamp: ts,
    nonce,
    domain: 'supplier_emails',
    workbookId: SHEET_ID,
    bodySha256
  });
  const sig = await edgeAuth.hmacSha256HexEdge(canonical, env.TT_BRIDGE_HMAC_SECRET);
  const req = new Request('https://ctv.timestravel.vn/api/ops-sheet-bridge', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-TT-Timestamp': ts,
      'X-TT-Nonce': nonce,
      'X-TT-Domain': 'supplier_emails',
      'X-TT-Workbook-Id': SHEET_ID,
      'X-TT-Signature': sig
    },
    body: rawBody
  });
  const brRes = await bridge.onRequestPost({ request: req, env, fetcher: platform.fetcher });
  assert.equal(brRes.status, 200);
  const brJson = await brRes.json();
  assert.equal(brJson.ok, true);
  assert.equal(brJson.verifiedCount, 1);

  const saved = platform.getDoc('ops_suppliers/KS0205');
  assert.equal(saved.emailVerified, true);
  assert.equal(saved.emailVerifiedStatus, 'Chốt theo Sales');
  assert.deepEqual(saved.bookingCcEmails, ['sales@navahotel.vn']);
  assert.equal(saved.bookingCc, 'sales@navahotel.vn');
});

/* ==================== 4. ops-email preview_booking_email ==================== */

test('M35.05 API [4/7]: ops-email preview_booking_email auto-fills Chốt theo Sales with clean CC & exact status, blocks Cần rà email', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const opsEmail = await loadEsm('functions', 'api', 'ops-email.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  platform.setDoc('ops_system_config/default', { activeDataEnv: 'live', gmailSendMode: 'preview_only' });
  platform.setDoc('portal_admins/sales1@timestravel.vn', { active: true, staffRole: 'sales', name: 'Sales 1', email: 'sales1@timestravel.vn' });

  platform.setDoc('ops_suppliers/KS0205', {
    supplierCode: 'KS0205',
    name: 'Nava Hotel',
    bookingEmail: 'rsvn@navahotel.vn',
    bookingCcEmails: ['sales@navahotel.vn', 'rsvn@navahotel.vn', 'sales12@timestravel.vn', 'ketoan@navahotel.vn', 'rsvn@agoda.com'],
    emailVerified: false,
    emailVerifiedStatus: 'Chốt theo Sales'
  });
  platform.setDoc('ops_suppliers/KS0208', {
    supplierCode: 'KS0208',
    name: 'Needs Review Hotel',
    bookingEmail: 'info@reviewhotel.vn',
    bookingCcEmails: ['sales@reviewhotel.vn'],
    emailVerified: true,
    emailVerifiedStatus: 'Cần rà email'
  });

  platform.setDoc('ops_orders/TIMESBK9001', {
    orderCode: 'TIMESBK9001',
    dataEnv: 'live',
    createdByEmail: 'sales1@timestravel.vn',
    guestRepName: 'Nguyễn Văn A',
    itemIds: ['it1', 'it2']
  });
  platform.setDoc('ops_order_items/it1', {
    orderCode: 'TIMESBK9001',
    itemId: 'it1',
    serviceType: 'hotel',
    supplierCode: 'KS0205',
    supplierName: 'Nava Hotel',
    checkIn: '2026-12-31',
    checkOut: '2027-01-02',
    nights: 2,
    roomsCount: 1,
    adults: 2,
    roomLines: [{ roomName: 'Deluxe', qty: 1 }]
  });
  platform.setDoc('ops_order_items/it2', {
    orderCode: 'TIMESBK9001',
    itemId: 'it2',
    serviceType: 'hotel',
    supplierCode: 'KS0208',
    supplierName: 'Needs Review Hotel',
    checkIn: '2026-12-31',
    checkOut: '2027-01-02',
    nights: 2,
    roomsCount: 1,
    adults: 2,
    roomLines: [{ roomName: 'Superior', qty: 1 }]
  });

  const jwt = await mintJwt(edgeAuth, { uid: 'u-sales1', email: 'sales1@timestravel.vn', isSuperAdmin: false, role: 'sales' });

  const prevSalesApproved = await callJsonApi(opsEmail, '/api/ops-email', env, platform, jwt, {
    action: 'preview_booking_email',
    orderCode: 'TIMESBK9001',
    itemId: 'it1'
  });
  assert.equal(prevSalesApproved.status, 200);
  assert.equal(prevSalesApproved.data.supplierEmailVerified, true);
  assert.equal(prevSalesApproved.data.emailVerifiedStatus, 'Chốt theo Sales');
  assert.equal(prevSalesApproved.data.to, 'rsvn@navahotel.vn');
  assert.deepEqual(prevSalesApproved.data.supplierCc, ['sales@navahotel.vn']);
  assert.equal(prevSalesApproved.data.verifiedRecipient.status, 'Chốt theo Sales');

  const prevBlocked = await callJsonApi(opsEmail, '/api/ops-email', env, platform, jwt, {
    action: 'preview_booking_email',
    orderCode: 'TIMESBK9001',
    itemId: 'it2'
  });
  assert.equal(prevBlocked.status, 200);
  assert.equal(prevBlocked.data.supplierEmailVerified, false);
  assert.equal(prevBlocked.data.emailVerifiedStatus, 'Cần rà email');
  assert.equal(prevBlocked.data.to, '');
  assert.deepEqual(prevBlocked.data.supplierCc, []);
});

/* ==================== 5. catalog-writeback & ops-suppliers action='update' ==================== */

test('M35.05 Writeback [5/7]: catalog-writeback & ops-suppliers update preserve "Chốt theo Sales" without coercing to "Đã xác minh"', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const writeback = await loadEsm('functions', 'api', 'catalog-writeback.js');
  const opsSuppliers = await loadEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  let putValues = null;
  let putRange = '';
  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk, {
    onSheetsFetch: ({ method, decodedUrl, init }) => {
      if (method === 'GET' && decodedUrl.includes('/values/')) {
        return new Response(JSON.stringify({
          values: [
            ['EMAIL NHÀ CUNG CẤP'],
            ['note'],
            ['Mã NCC', 'Tên cơ sở', 'Loại NCC', 'Khu vực', 'TO', 'CC', 'Trạng thái email', 'TTKS ID', 'ID cơ sở CTV'],
            ['KS0205', 'Nava Hotel', 'Khách sạn', 'Đà Nẵng', 'old@navahotel.vn', '', 'Chờ xác minh', 'TTKS-0205', '9bfedc694e50b0f50840a1ee5832a85d']
          ]
        }), { status: 200 });
      }
      if (method === 'PUT' && decodedUrl.includes('/values/')) {
        putRange = decodedUrl;
        putValues = JSON.parse(init.body || '{}').values;
        return new Response(JSON.stringify({ updatedRange: "'EMAIL NHÀ CUNG CẤP'!E4:G4" }), { status: 200 });
      }
      return null;
    }
  });
  const env = makeEnv();

  // Direct writeSupplierEmailToNguonHangSheet test
  const wbRes = await writeback.writeSupplierEmailToNguonHangSheet({
    env,
    supplierCode: 'KS0205',
    facilityId: '9bfedc694e50b0f50840a1ee5832a85d',
    bookingEmail: 'rsvn@navahotel.vn',
    bookingEmailCc: ['sales@navahotel.vn', 'ketoan@navahotel.vn'],
    emailVerified: true,
    emailVerifiedStatus: 'Chốt theo Sales',
    fetcher: platform.fetcher
  });
  assert.equal(wbRes.ok, true);
  assert.equal(wbRes.matched, true);
  assert.match(putRange, /E4:G4/);
  assert.deepEqual(putValues, [['rsvn@navahotel.vn', 'sales@navahotel.vn', 'Chốt theo Sales']]);

  // Now via ops-suppliers action='update'
  putValues = null;
  platform.setDoc('portal_admins/founder@timestravel.vn', { active: true, staffRole: 'super_admin', isSuperAdmin: true, name: 'Founder' });
  platform.setDoc('ops_suppliers/KS0205', {
    supplierCode: 'KS0205',
    name: 'Nava Hotel',
    serviceType: 'hotel',
    region: 'Đà Nẵng',
    facilityId: '9bfedc694e50b0f50840a1ee5832a85d',
    bookingEmail: 'old@navahotel.vn',
    bookingCcEmails: [],
    emailVerified: false,
    emailVerifiedStatus: 'Chờ xác minh',
    active: true
  });
  const jwt = await mintJwt(edgeAuth, { uid: 'u-founder', email: 'founder@timestravel.vn', isSuperAdmin: true });

  const updRes = await callJsonApi(opsSuppliers, '/api/ops-suppliers', env, platform, jwt, {
    action: 'update',
    supplierCode: 'KS0205',
    patch: {
      bookingEmail: 'rsvn@navahotel.vn',
      bookingCcEmails: ['sales@navahotel.vn'],
      emailVerified: true,
      emailVerifiedStatus: 'Chốt theo Sales'
    }
  });
  assert.equal(updRes.status, 200);
  assert.equal(updRes.data.supplier.emailVerified, true);
  assert.equal(updRes.data.supplier.emailVerifiedStatus, 'Chốt theo Sales');
  assert.deepEqual(putValues, [['rsvn@navahotel.vn', 'sales@navahotel.vn', 'Chốt theo Sales']], 'action=update must forward Chốt theo Sales to Sheet writeback');
});

/* ==================== 6. ops-orders API: No unverified/internal email leak ==================== */

test('M35.05 API [6/7]: ops-orders create_quick only resolves verifiedSupplierEmail for eligible sanitized suppliers (blocks Cần rà email & internal)', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const opsOrders = await loadEsm('functions', 'api', 'ops-orders.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  platform.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' });
  platform.setDoc('portal_admins/sales1@timestravel.vn', { active: true, staffRole: 'sales', name: 'Sales 1', email: 'sales1@timestravel.vn' });

  platform.setDoc('ops_suppliers/KS0205', {
    supplierCode: 'KS0205',
    name: 'Nava Hotel',
    serviceType: 'hotel',
    bookingEmail: 'rsvn@navahotel.vn',
    emailVerified: false,
    emailVerifiedStatus: 'Chốt theo Sales',
    active: true
  });
  platform.setDoc('ops_suppliers/KS0208', {
    supplierCode: 'KS0208',
    name: 'Unverified Review Hotel',
    serviceType: 'hotel',
    bookingEmail: 'leak@reviewhotel.vn',
    emailVerified: true,
    emailVerifiedStatus: 'Cần rà email',
    active: true
  });
  platform.setDoc('ops_suppliers/KS0209', {
    supplierCode: 'KS0209',
    name: 'Internal Leak Hotel',
    serviceType: 'hotel',
    bookingEmail: 'sales12@timestravel.vn',
    emailVerified: true,
    emailVerifiedStatus: 'Đã xác minh',
    active: true
  });

  const jwt = await mintJwt(edgeAuth, { uid: 'u-sales1', email: 'sales1@timestravel.vn', isSuperAdmin: false, role: 'sales' });

  const createRes = await callJsonApi(opsOrders, '/api/ops-orders', env, platform, jwt, {
    action: 'create_quick',
    orderType: 'hotel',
    guestRepName: 'Khách Test M3505',
    guestPhone: '0901234567',
    items: [
      {
        serviceType: 'hotel',
        supplierCode: 'KS0205',
        checkIn: '2026-12-31',
        checkOut: '2027-01-01',
        roomLines: [{ roomName: 'Deluxe', qty: 1, sellUnitPrice: 1500000 }]
      },
      {
        serviceType: 'hotel',
        supplierCode: 'KS0208',
        checkIn: '2026-12-31',
        checkOut: '2027-01-01',
        roomLines: [{ roomName: 'Superior', qty: 1, sellUnitPrice: 1200000 }]
      },
      {
        serviceType: 'hotel',
        supplierCode: 'KS0209',
        checkIn: '2026-12-31',
        checkOut: '2027-01-01',
        roomLines: [{ roomName: 'Standard', qty: 1, sellUnitPrice: 1000000 }]
      }
    ]
  });
  assert.equal(createRes.status, 201);
  assert.equal(createRes.data.ok, true);
  const items = createRes.data.items || [];
  assert.equal(items.length, 3);
  assert.equal(items[0].verifiedSupplierEmail, 'rsvn@navahotel.vn', 'Chốt theo Sales supplier MUST resolve verifiedSupplierEmail');
  assert.equal(items[1].verifiedSupplierEmail, '', 'Cần rà email MUST NOT leak bookingEmail into verifiedSupplierEmail');
  assert.equal(items[2].verifiedSupplierEmail, '', 'Internal @timestravel.vn MUST NOT leak into verifiedSupplierEmail');
});

/* ==================== 7. OpsSuppliersView UI: Badge, Audit & Edit Modal Preservation ==================== */

test('M35.05 UI [7/7]: OpsSuppliersView preserves "Chốt theo Sales" badge (st-sales_approved), audit counts, and Edit modal payload', async () => {
  const view = await loadEsm('src', 'views', 'ops', 'OpsSuppliersView.js');

  const nava = {
    supplierCode: 'KS0205',
    shortSupplierCode: 'KS205',
    name: 'Nava Hotel',
    serviceType: 'hotel',
    region: 'Đà Nẵng',
    bookingEmail: 'rsvn@navahotel.vn',
    bookingCcEmails: ['sales@navahotel.vn'],
    emailVerified: false,
    emailVerifiedStatus: 'Chốt theo Sales',
    active: true
  };
  const marriott = {
    supplierCode: 'KS0108',
    shortSupplierCode: 'KS108',
    name: 'Marriott Hội An',
    serviceType: 'hotel',
    region: 'Hội An',
    bookingEmail: 'mhrs.dadha.reservations@marriott.com',
    bookingCcEmails: ['dos.dadha@marriott.com'],
    emailVerified: true,
    emailVerifiedStatus: 'Đã xác minh',
    active: true
  };
  const reviewSup = {
    supplierCode: 'KS0208',
    shortSupplierCode: 'KS208',
    name: 'Needs Review Hotel',
    serviceType: 'hotel',
    region: 'Đà Nẵng',
    bookingEmail: 'info@reviewhotel.vn',
    bookingCcEmails: [],
    emailVerified: true,
    emailVerifiedStatus: 'Cần rà email',
    active: true
  };

  // Pure helper assertions
  assert.equal(view.classifyClientSupplierEmailGroup(nava), 'verified');
  assert.equal(view.classifyClientSupplierEmailGroup(marriott), 'verified');
  assert.equal(view.classifyClientSupplierEmailGroup(reviewSup), 'needs_review');

  const verNava = view.getVerificationStatus(nava);
  assert.equal(verNava.key, 'sales_approved');
  assert.equal(verNava.label, 'Chốt theo Sales');
  assert.equal(verNava.cls, 'st-sales_approved');
  assert.equal(verNava.autoFillEligible, true);

  const verMarriott = view.getVerificationStatus(marriott);
  assert.equal(verMarriott.key, 'verified');
  assert.equal(verMarriott.label, 'Đã xác minh');
  assert.equal(verMarriott.cls, 'st-confirmed');

  const verReview = view.getVerificationStatus(reviewSup);
  assert.equal(verReview.key, 'unverified');
  assert.equal(verReview.label, 'Cần rà email');
  assert.equal(verReview.autoFillEligible, false);

  const audit = view.buildLocalPricingEmailAuditFallback([nava, marriott, reviewSup]);
  assert.equal(audit.email.verifiedToCount, 2);
  assert.equal(audit.email.verifiedTo.find((x) => x.supplierCode === 'KS0205')?.emailVerifiedStatus, 'Chốt theo Sales');
  assert.equal(audit.email.unverifiedToCount, 1);

  // DOM render + Edit modal round-trip preserving 'Chốt theo Sales'
  let savedUpdatePayload = null;
  await withDom(async (_win, doc) => {
    const root = doc.createElement('div');
    doc.body.appendChild(root);

    const mockClient = {
      listSuppliers: async () => ({
        ok: true,
        suppliers: [nava, marriott, reviewSup],
        stats: { totalFacilities: 3, codedCount: 3, missingBookingEmailCount: 0 }
      }),
      updateSupplier: async (code, payload) => {
        savedUpdatePayload = { code, payload };
        return { ok: true, supplier: { ...nava, ...payload } };
      },
      getSupplierCommitBoard: async () => ({ ok: true, contract: {} })
    };

    const inst = view.renderOpsSuppliersView(root, {
      client: mockClient,
      actor: { email: 'founder@timestravel.vn', staffRole: 'super_admin', isSuperAdmin: true },
      toast: () => {}
    });
    await new Promise((r) => setTimeout(r, 40));

    // Distinct badge rendered for Chốt theo Sales
    const salesBadge = root.querySelector('.tt-ol-badge.st-sales_approved');
    assert.ok(salesBadge, 'Must render distinct .st-sales_approved badge for Chốt theo Sales');
    assert.equal(salesBadge.textContent.trim(), 'Chốt theo Sales');

    // Open Edit modal for Nava (KS0205)
    const editBtn = root.querySelector('[data-supplier-code="KS0205"] [data-sup-action="edit"]');
    assert.ok(editBtn, 'Must find Edit button for KS0205');
    editBtn.click();
    await new Promise((r) => setTimeout(r, 20));

    const statusSel = doc.querySelector('[data-sup-field="emailVerifiedStatus"]');
    assert.ok(statusSel, 'Edit modal must render emailVerifiedStatus select');
    assert.equal(statusSel.value, 'Chốt theo Sales', 'Edit modal must pre-select Chốt theo Sales');

    const saveBtn = Array.from(doc.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Lưu cập nhật');
    assert.ok(saveBtn, 'Edit modal must have Lưu cập nhật button');
    saveBtn.click();
    await new Promise((r) => setTimeout(r, 30));

    assert.ok(savedUpdatePayload, 'Clicking save must invoke client.updateSupplier');
    assert.equal(savedUpdatePayload.code, 'KS0205');
    assert.equal(savedUpdatePayload.payload.emailVerified, true);
    assert.equal(savedUpdatePayload.payload.emailVerifiedStatus, 'Chốt theo Sales', 'Saving Edit modal MUST preserve Chốt theo Sales');

    if (inst && typeof inst.destroy === 'function') inst.destroy();
  });
});
