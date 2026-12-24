'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));

function makeRsa(kid = 'kid-v6833-wave0') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

async function mintJwt(edgeAuth, pem, kid, {
  uid = 'u-wave0',
  email = 'book.timestravel@gmail.com',
  role = 'super_admin',
  isSuperAdmin = false,
  expOffsetSec = 3600
} = {}) {
  const now = Math.floor(Date.now() / 1000);
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      user_id: uid,
      email,
      role,
      isSuperAdmin,
      iat: now - 10,
      exp: now + expOffsetSec
    },
    pem,
    { kid }
  );
}

test('v6.8.33 Wave 0 [1/8]: verifyStrictFirebaseBearer blocks Bearer x & forged JWT (401), passes real RS256 & enforces account lock (403)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const guards = await importEsm('functions', '_lib', 'opsPolicyGuards.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const rsa = makeRsa('kid-strict-1');
  const rogue = makeRsa('kid-strict-1');
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: rsa.pem
  };

  let lockMap = {};
  const fetcher = async (url) => {
    const s = String(url);
    if (s.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [rsa.pubJwk] }), { status: 200 });
    }
    if (s.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-tok-1' }), { status: 200 });
    }
    if (s.includes('/ops_account_locks/')) {
      return new Response(JSON.stringify({
        fields: { byEmail: edgeAuth.toFirestoreValue(lockMap), byUid: edgeAuth.toFirestoreValue({}) }
      }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };

  // Missing header -> 401
  const rNoHdr = await guards.verifyStrictFirebaseBearer(new Request('https://ctv.timestravel.vn/api/submit-ticket'), env, { fetcher });
  assert.equal(rNoHdr.ok, false);
  assert.equal(rNoHdr.status, 401);

  // Forged short token "Bearer x" -> 401
  const rShort = await guards.verifyStrictFirebaseBearer(
    new Request('https://ctv.timestravel.vn/api/submit-ticket', { headers: { Authorization: 'Bearer x' } }),
    env,
    { fetcher }
  );
  assert.equal(rShort.ok, false);
  assert.equal(rShort.status, 401);

  // Forged 3-part JWT signed by rogue key -> 401
  const rogueTok = await mintJwt(edgeAuth, rogue.pem, rogue.kid, { email: 'book.timestravel@gmail.com' });
  const rForged = await guards.verifyStrictFirebaseBearer(
    new Request('https://ctv.timestravel.vn/api/submit-ticket', { headers: { Authorization: `Bearer ${rogueTok}` } }),
    env,
    { fetcher }
  );
  assert.equal(rForged.ok, false);
  assert.equal(rForged.status, 401);

  // Valid RS256 token -> 200
  const goodTok = await mintJwt(edgeAuth, rsa.pem, rsa.kid, { uid: 'uid-ctv-1', email: 'ctv1@gmail.com', role: 'ctv' });
  const rGood = await guards.verifyStrictFirebaseBearer(
    new Request('https://ctv.timestravel.vn/api/submit-ticket', { headers: { Authorization: `Bearer ${goodTok}` } }),
    env,
    { fetcher }
  );
  assert.equal(rGood.ok, true);
  assert.equal(rGood.uid, 'uid-ctv-1');
  assert.equal(rGood.email, 'ctv1@gmail.com');

  // Account locked -> 403 ACCOUNT_LOGIN_LOCKED
  lockMap = { 'ctv1@gmail.com': { locked: true, reason: 'Khóa test' } };
  const rLocked = await guards.verifyStrictFirebaseBearer(
    new Request('https://ctv.timestravel.vn/api/submit-ticket', { headers: { Authorization: `Bearer ${goodTok}` } }),
    env,
    { fetcher }
  );
  assert.equal(rLocked.ok, false);
  assert.equal(rLocked.status, 403);
  assert.equal(rLocked.error, 'ACCOUNT_LOGIN_LOCKED');
});

test('v6.8.33 Wave 0 [2/8]: assertMediaWriteAuthorized enforces RS256, Pilot Persona 403, missing SA 503, and strict RBAC (blocks CTV & Sales)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const guards = await importEsm('functions', '_lib', 'opsPolicyGuards.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const rsa = makeRsa('kid-media-1');
  const envWithSa = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: rsa.pem
  };

  const adminDb = {
    'admin.ok@timestravel.vn': { active: true, role: 'admin', staffRole: 'admin' },
    'admin.off@timestravel.vn': { active: false, role: 'admin', staffRole: 'admin' },
    'sales.user@timestravel.vn': { active: true, role: 'sales', staffRole: 'sales', permissions: { design_media: true, edit_hotel_sync: true } },
    'prod.noperm@timestravel.vn': { active: true, role: 'product_staff', staffRole: 'product_staff', permissions: { design_media: false, edit_hotel_sync: false } },
    'prod.design@timestravel.vn': { active: true, role: 'product_staff', staffRole: 'product_staff', permissions: { design_media: true } },
    'prod.sync@timestravel.vn': { active: true, role: 'product_staff', staffRole: 'product_staff', permissions: { edit_hotel_sync: true } }
  };

  const fetcher = async (url) => {
    const s = String(url);
    if (s.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [rsa.pubJwk] }), { status: 200 });
    }
    if (s.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-media-tok' }), { status: 200 });
    }
    if (s.includes('/ops_account_locks/')) {
      return new Response('{}', { status: 404 });
    }
    return new Response('{}', { status: 404 });
  };
  const loadAdminFn = async (email) => adminDb[email] || null;

  // Missing SA without loadAdminFn or test flag -> 503
  const superTok = await mintJwt(edgeAuth, rsa.pem, rsa.kid, { email: 'book.timestravel@gmail.com', isSuperAdmin: true });
  const rNoSa = await guards.assertMediaWriteAuthorized(
    new Request('https://ctv.timestravel.vn/api/media-upload', { headers: { Authorization: `Bearer ${superTok}` } }),
    { FIREBASE_PROJECT_ID: 'timestravelctv' },
    { fetcher }
  );
  assert.equal(rNoSa.ok, false);
  assert.equal(rNoSa.status, 503);
  assert.equal(rNoSa.error, 'EDGE_SA_NOT_CONFIGURED');

  // SuperAdmin + X-TT-Pilot-Persona: ctv or sales -> 403 FORBIDDEN
  for (const persona of ['ctv', 'sales']) {
    const rPersona = await guards.assertMediaWriteAuthorized(
      new Request('https://ctv.timestravel.vn/api/media-upload', {
        headers: { Authorization: `Bearer ${superTok}`, 'X-TT-Pilot-Persona': persona }
      }),
      envWithSa,
      { fetcher, loadAdminFn }
    );
    assert.equal(rPersona.ok, false);
    assert.equal(rPersona.status, 403);
    assert.equal(rPersona.error, 'FORBIDDEN');
  }

  // SuperAdmin without persona -> 200
  const rSuper = await guards.assertMediaWriteAuthorized(
    new Request('https://ctv.timestravel.vn/api/media-upload', { headers: { Authorization: `Bearer ${superTok}` } }),
    envWithSa,
    { fetcher, loadAdminFn }
  );
  assert.equal(rSuper.ok, true);
  assert.equal(rSuper.actor.isSuperAdmin, true);

  // Allowed roles -> 200
  for (const email of ['admin.ok@timestravel.vn', 'prod.design@timestravel.vn', 'prod.sync@timestravel.vn']) {
    const tok = await mintJwt(edgeAuth, rsa.pem, rsa.kid, { email });
    const res = await guards.assertMediaWriteAuthorized(
      new Request('https://ctv.timestravel.vn/api/media-upload', { headers: { Authorization: `Bearer ${tok}` } }),
      envWithSa,
      { fetcher, loadAdminFn }
    );
    assert.equal(res.ok, true, `Expected ${email} to be authorized`);
  }

  // Blocked roles (CTV, Sales even with stale perms, inactive admin, product_staff without perm) -> 403
  for (const email of ['ctv@gmail.com', 'sales.user@timestravel.vn', 'admin.off@timestravel.vn', 'prod.noperm@timestravel.vn']) {
    const tok = await mintJwt(edgeAuth, rsa.pem, rsa.kid, { email });
    const res = await guards.assertMediaWriteAuthorized(
      new Request('https://ctv.timestravel.vn/api/media-upload', { headers: { Authorization: `Bearer ${tok}` } }),
      envWithSa,
      { fetcher, loadAdminFn }
    );
    assert.equal(res.ok, false, `Expected ${email} to be blocked`);
    assert.equal(res.status, 403, `Expected 403 for ${email}`);
  }
});

test('v6.8.33 Wave 0 [3/8]: fetchSafePublicImage blocks SSRF (private/loopback/metadata/redirect) & allows Google Drive -> googleusercontent redirect', async () => {
  const guards = await importEsm('functions', '_lib', 'opsPolicyGuards.js');

  const blockedUrls = [
    'http://example.com/a.jpg',
    'https://127.0.0.1/secret.png',
    'https://localhost/a.jpg',
    'https://[::1]/a.jpg',
    'https://10.0.0.5/a.jpg',
    'https://172.16.0.1/a.jpg',
    'https://172.31.255.254/a.jpg',
    'https://192.168.1.10/a.jpg',
    'https://169.254.169.254/latest/meta-data/',
    'https://0.0.0.0/a.jpg',
    'https://2130706433/a.jpg',
    'https://user:pass@images.example.com/a.jpg',
    'https://images.example.com:8443/a.jpg'
  ];

  let fetchCalls = 0;
  const neverCalledFetch = async () => {
    fetchCalls += 1;
    return new Response('should-not-run', { status: 200 });
  };

  for (const u of blockedUrls) {
    const res = await guards.fetchSafePublicImage(u, { fetchFn: neverCalledFetch });
    assert.equal(res.ok, false, `URL must be blocked: ${u}`);
    assert.equal(res.status, 400);
    assert.equal(res.error, 'SSRF_URL_BLOCKED');
  }
  assert.equal(fetchCalls, 0, 'Blocked URLs must never invoke fetchFn');

  // Redirect-based SSRF to cloud metadata must be blocked BEFORE second hop
  const ssrfRedirectFetch = async (url) => {
    if (url.startsWith('https://drive.google.com/')) {
      return new Response(null, { status: 302, headers: { Location: 'https://169.254.169.254/latest/meta-data/' } });
    }
    throw new Error('Must NOT follow unsafe redirect target');
  };
  const rRedirSsrf = await guards.fetchSafePublicImage('https://drive.google.com/uc?id=123456789012345', { fetchFn: ssrfRedirectFetch });
  assert.equal(rRedirSsrf.ok, false);
  assert.equal(rRedirSsrf.status, 400);
  assert.equal(rRedirSsrf.error, 'SSRF_URL_BLOCKED');

  // Legitimate Google Drive redirect chain -> *.googleusercontent.com succeeds
  const fakeJpg = new Uint8Array(128).fill(9);
  const driveOkFetch = async (url, init) => {
    assert.equal(init.redirect, 'manual');
    if (url.startsWith('https://drive.google.com/')) {
      return new Response(null, {
        status: 302,
        headers: { Location: 'https://lh3.googleusercontent.com/d/1AbCdEfGhIjKlMnOp=w1600' }
      });
    }
    if (url.startsWith('https://lh3.googleusercontent.com/')) {
      return new Response(fakeJpg, { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
    }
    return new Response('Not Found', { status: 404 });
  };
  const rOk = await guards.fetchSafePublicImage('https://drive.google.com/uc?id=1AbCdEfGhIjKlMnOp', { fetchFn: driveOkFetch });
  assert.equal(rOk.ok, true);
  assert.equal(rOk.mime, 'image/jpeg');
  assert.equal(rOk.byteLength, 128);
  assert.equal(rOk.redirectCount, 1);
  assert.equal(rOk.finalUrl, 'https://lh3.googleusercontent.com/d/1AbCdEfGhIjKlMnOp=w1600');

  // Exceeding maxRedirects -> 400 TOO_MANY_REDIRECTS
  let hopIdx = 0;
  const loopFetch = async () => {
    hopIdx += 1;
    return new Response(null, { status: 302, headers: { Location: `https://lh3.googleusercontent.com/hop-${hopIdx}` } });
  };
  const rTooMany = await guards.fetchSafePublicImage('https://drive.google.com/uc?id=loop', { fetchFn: loopFetch, maxRedirects: 3 });
  assert.equal(rTooMany.ok, false);
  assert.equal(rTooMany.error, 'TOO_MANY_REDIRECTS');

  // Exceeding maxBytes -> 413 IMAGE_TOO_LARGE
  const bigFetch = async () => new Response(new Uint8Array(4096).fill(1), { status: 200, headers: { 'Content-Type': 'image/png' } });
  const rBig = await guards.fetchSafePublicImage('https://lh3.googleusercontent.com/big.png', { fetchFn: bigFetch, maxBytes: 2048 });
  assert.equal(rBig.ok, false);
  assert.equal(rBig.status, 413);
  assert.equal(rBig.error, 'IMAGE_TOO_LARGE');
});

test('v6.8.33 Wave 0 [4/8]: isCtvRequestVisibleToSales & canAccountantPersonaCommentOnPilotOrder enforce strict isolation', async () => {
  const guards = await importEsm('functions', '_lib', 'opsPolicyGuards.js');

  const salesA = { email: 'salesa@timestravel.vn', staffRole: 'sales' };
  const salesB = { email: 'salesb@timestravel.vn', staffRole: 'sales' };
  const managerDn = { email: 'mgr.dn@timestravel.vn', isManager: true, branchCode: 'VPĐN' };
  const superAdmin = { email: 'book.timestravel@gmail.com', isSuperAdmin: true };

  const reqUnassigned = { requestId: 'r1', assignedSalesEmail: '', branchCode: '' };
  const reqSalesA = { requestId: 'r2', assignedSalesEmail: 'salesa@timestravel.vn', branchCode: 'VPĐN' };
  const reqClaimedByB = { requestId: 'r3', assignedSalesEmail: 'salesa@timestravel.vn', claimedBySalesEmail: 'salesb@timestravel.vn', branchCode: 'VPHN' };

  assert.equal(guards.isCtvRequestVisibleToSales(reqUnassigned, salesA), false, 'Normal Sales MUST NOT see unassigned requests');
  assert.equal(guards.isCtvRequestVisibleToSales(reqUnassigned, managerDn), true, 'Manager sees unassigned requests');
  assert.equal(guards.isCtvRequestVisibleToSales(reqSalesA, salesA), true);
  assert.equal(guards.isCtvRequestVisibleToSales(reqSalesA, salesB), false);
  assert.equal(guards.isCtvRequestVisibleToSales(reqClaimedByB, salesA), false, 'Claimed by another Sales must be hidden (#17.3)');
  assert.equal(guards.isCtvRequestVisibleToSales(reqClaimedByB, salesB), true);
  assert.equal(guards.isCtvRequestVisibleToSales(reqClaimedByB, managerDn), false, 'Manager VPĐN must not see VPHN request');
  assert.equal(guards.isCtvRequestVisibleToSales(reqClaimedByB, superAdmin), true);

  // 4-condition AND guard for Accountant Pilot Persona comments
  const accPersona = { isPersonaPreview: true, isPersonaReadOnly: true, pilotPersonaActive: 'accountant' };
  const fndPersona = { isPersonaPreview: true, isPersonaReadOnly: true, pilotPersonaActive: 'founder' };
  assert.equal(
    guards.canAccountantPersonaCommentOnPilotOrder({ actor: accPersona, activeDataEnv: 'pilot', order: { dataEnv: 'pilot' } }),
    true
  );
  assert.equal(
    guards.canAccountantPersonaCommentOnPilotOrder({ actor: { ...accPersona, isPersonaPreview: false }, activeDataEnv: 'pilot', order: { dataEnv: 'pilot' } }),
    false
  );
  assert.equal(
    guards.canAccountantPersonaCommentOnPilotOrder({ actor: fndPersona, activeDataEnv: 'pilot', order: { dataEnv: 'pilot' } }),
    false
  );
  assert.equal(
    guards.canAccountantPersonaCommentOnPilotOrder({ actor: accPersona, activeDataEnv: 'live', order: { dataEnv: 'pilot' } }),
    false
  );
  assert.equal(
    guards.canAccountantPersonaCommentOnPilotOrder({ actor: accPersona, activeDataEnv: 'pilot', order: { dataEnv: 'live' } }),
    false
  );
  assert.equal(
    guards.canAccountantPersonaCommentOnPilotOrder({ actor: accPersona, activeDataEnv: 'pilot', order: {} }),
    false
  );

  const allowedCheck = guards.assertPilotCommentPersonaMutationAllowed({
    actor: accPersona,
    activeDataEnv: 'pilot',
    order: { dataEnv: 'pilot' }
  });
  assert.equal(allowedCheck.allowed, true);
  assert.equal(allowedCheck.suppressEmail, true);

  const blockedCheck = guards.assertPilotCommentPersonaMutationAllowed({
    actor: accPersona,
    activeDataEnv: 'pilot',
    order: { dataEnv: 'live' }
  });
  assert.equal(blockedCheck.allowed, false);
  assert.equal(blockedCheck.status, 403);
  assert.equal(blockedCheck.error, 'PERSONA_PREVIEW_READ_ONLY');
});

test('v6.8.33 Wave 0 [5/8]: isOrderHasCodeUnreturned, formatPublicStaffTitle, classifyDueStatusVn & resolveSupportSlaAndOwner', async () => {
  const guards = await importEsm('functions', '_lib', 'opsPolicyGuards.js');

  // Unreturned CODE single source of truth
  assert.equal(guards.isOrderHasCodeUnreturned({ status: 'confirmed', primarySupplierCodeRef: 'CONF123' }), true);
  assert.equal(guards.isOrderHasCodeUnreturned({ status: 'confirmed', primarySupplierCodeRef: 'CONF123', codeReturnedToCustomer: true }), false);
  assert.equal(guards.isOrderHasCodeUnreturned({ status: 'cancelled', primarySupplierCodeRef: 'CONF123' }), false);
  assert.equal(
    guards.isOrderHasCodeUnreturned({
      status: 'confirmed',
      items: [
        { itemStatus: 'confirmed', supplierCodeRef: 'CODE1', codeReturnedToCtv: true },
        { itemStatus: 'confirmed', supplierCodeRef: 'CODE2', codeReturnedToCtv: false }
      ]
    }),
    true
  );
  assert.equal(
    guards.isOrderHasCodeUnreturned({
      status: 'confirmed',
      items: [
        { itemStatus: 'confirmed', supplierCodeRef: 'CODE1', codeReturnedToCtv: true },
        { itemStatus: 'cancelled', supplierCodeRef: 'CODE2', codeReturnedToCtv: false }
      ]
    }),
    false
  );

  // Public staff title normalization (#12)
  assert.equal(guards.formatPublicStaffTitle('Sales thử việc', 'sales'), 'Sales');
  assert.equal(guards.formatPublicStaffTitle('NVKD thử việc', 'sales'), 'Sales');
  assert.equal(guards.formatPublicStaffTitle('Thử việc - Sales', 'sales'), 'Sales');
  assert.equal(guards.formatPublicStaffTitle('Sales (Thử việc)', ''), 'Sales');
  assert.equal(guards.formatPublicStaffTitle('Nhân viên kinh doanh thử việc', 'sales'), 'Sales');
  // v6.8.41 (T22-M01E [4.1]): Non-Sales probation strips "thử việc", showing actual department
  assert.equal(guards.formatPublicStaffTitle('Kế toán thử việc', 'accountant'), 'Kế toán');
  assert.equal(guards.formatPublicStaffTitle('Trưởng phòng Sales', 'manager'), 'Trưởng phòng Sales');

  // VN UTC+7 due status classification (#14): 2026-12-24T17:30:00Z = 2026-12-25 00:30 VN
  const vnMidnightPlus30 = Date.parse('2026-12-24T17:30:00Z');
  const dOver = guards.classifyDueStatusVn('2026-12-24', vnMidnightPlus30);
  assert.equal(dOver.status, 'overdue');
  assert.equal(dOver.label, 'Quá hạn');
  assert.equal(dOver.daysRemaining, -1);

  const dToday = guards.classifyDueStatusVn('2026-12-25', vnMidnightPlus30);
  assert.equal(dToday.status, 'due_soon');
  assert.equal(dToday.label, 'Sắp đến hạn');
  assert.equal(dToday.daysRemaining, 0);

  const dThree = guards.classifyDueStatusVn('2026-12-28', vnMidnightPlus30);
  assert.equal(dThree.status, 'due_soon');
  assert.equal(dThree.label, 'Sắp đến hạn');
  assert.equal(dThree.daysRemaining, 3);

  const dFour = guards.classifyDueStatusVn('2026-12-29', vnMidnightPlus30);
  assert.equal(dFour.status, 'upcoming');
  assert.equal(dFour.label, 'Chưa đến hạn');
  assert.equal(dFour.daysRemaining, 4);

  // Support SLA & single owner routing (#16)
  const baseMs = Date.parse('2026-12-25T03:00:00Z');
  const rRoom = guards.resolveSupportSlaAndOwner('check_room', 'sales1@timestravel.vn', baseMs);
  assert.equal(rRoom.slaMinutes, 30);
  assert.equal(rRoom.slaDueAt, '2026-12-25T03:30:00.000Z');
  assert.equal(rRoom.ownerTeam, 'sales');
  assert.equal(rRoom.assignedOwnerEmail, 'sales1@timestravel.vn');
  assert.equal(rRoom.recipientKey, 'sales1@timestravel.vn');

  const rRoomUnassigned = guards.resolveSupportSlaAndOwner('check_room', '', baseMs);
  assert.equal(rRoomUnassigned.ownerTeam, 'manager_queue');
  assert.equal(rRoomUnassigned.recipientKey, 'role_ops_manager');

  const rAddPrice = guards.resolveSupportSlaAndOwner('add_price', 'sales1@timestravel.vn', baseMs);
  assert.equal(rAddPrice.slaMinutes, 240);
  assert.equal(rAddPrice.slaDueAt, '2026-12-25T07:00:00.000Z');
  assert.equal(rAddPrice.ownerTeam, 'product');
  assert.equal(rAddPrice.recipientKey, 'role_ops_product');

  const rBug = guards.resolveSupportSlaAndOwner('report_bug', 'sales1@timestravel.vn', baseMs);
  assert.equal(rBug.slaMinutes, 1440);
  assert.equal(rBug.slaDueAt, '2026-12-26T03:00:00.000Z');
  assert.equal(rBug.ownerTeam, 'web_admin');
  assert.equal(rBug.recipientKey, 'role_super_admin');

  // Immutable VN booking date across year boundary (#15)
  const beforeNy = guards.stampImmutableBookingDate(Date.parse('2026-12-31T16:59:50Z'));
  const afterNy = guards.stampImmutableBookingDate(Date.parse('2026-12-31T17:00:10Z'));
  assert.equal(beforeNy.bookingDate, '2026-12-31');
  assert.equal(afterNy.bookingDate, '2027-01-01');
});

test('v6.8.33 Wave 0 [6/8]: opsSchema & opsFirestore separate SUPPLIER_FUND_OFFSET, expose OPS_PILOT_CTV_REQUESTS & preserve <=335B index', async () => {
  const schema = await importEsm('functions', '_lib', 'opsSchema.js');
  const opsFs = await importEsm('functions', '_lib', 'opsFirestore.js');

  assert.equal(schema.OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS, 'ops_pilot_ctv_requests');
  assert.equal(opsFs.OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS, 'ops_pilot_ctv_requests');

  // SUPPLIER_FUND_OFFSET MUST NOT fall into OTHER_SOURCE
  assert.equal(schema.normalizeFundAccountGroup('SUPPLIER_FUND_OFFSET'), 'SUPPLIER_FUND_OFFSET');
  assert.equal(schema.normalizeFundAccountGroup('Bù trừ Quỹ NCC'), 'SUPPLIER_FUND_OFFSET');
  assert.equal(schema.normalizeFundAccountGroup('OFFSET_NCC'), 'SUPPLIER_FUND_OFFSET');
  assert.equal(schema.normalizeFundAccountGroup('COMPANY_BANK'), 'COMPANY_BANK');
  assert.equal(schema.normalizeFundAccountGroup('TK PL'), 'PL_ACCOUNT');
  assert.equal(schema.normalizeFundAccountGroup('TK NTS'), 'NTS_ACCOUNT');
  assert.equal(schema.normalizeFundAccountGroup('Tien mat ngoai'), 'OTHER_SOURCE');

  // Vietnamese payment method formatting (0 raw 'bank_transfer')
  assert.equal(schema.formatPaymentMethodVi('bank_transfer', 'COMPANY_BANK'), 'Chuyển khoản / TK Công ty');
  assert.equal(schema.formatPaymentMethodVi('bank_transfer', 'PL_ACCOUNT'), 'Chuyển khoản / TK PL');
  assert.equal(schema.formatPaymentMethodVi('bank_transfer', 'NTS_ACCOUNT'), 'Chuyển khoản / TK NTS');
  assert.equal(schema.formatPaymentMethodVi('bank_transfer', 'SUPPLIER_FUND_OFFSET'), 'Bù trừ Quỹ/Công nợ NCC');
  assert.equal(schema.formatPaymentMethodVi('cash'), 'Tiền mặt');
  assert.equal(schema.formatPaymentMethodVi('bank_transfer').includes('bank_transfer'), false);

  // Backfill date & request category helpers
  assert.equal(schema.normalizeBackfillReferenceDate('2026-12-20'), '2026-12-20');
  assert.equal(schema.normalizeBackfillReferenceDate('invalid'), '');
  assert.equal(schema.normalizeCtvRequestCategory('support_feedback'), 'support_feedback');
  assert.equal(schema.normalizeCtvRequestCategory('room_inquiry'), 'room_inquiry');
  assert.equal(schema.normalizeCtvRequestCategory('booking_request'), 'booking_request');

  // Index encode/decode preserves unreturnedCodeItemsCount & codeReturnedToCustomer within 335B
  const enc = schema.encodeOrderIndexEntry({
    orderCode: 'TIMESBK8826',
    status: 'confirmed',
    guestRepName: 'Nguyễn Văn Kiểm Thử',
    primarySupplierCodeRef: 'CONF888',
    unreturnedCodeItemsCount: 2,
    codeReturnedToCustomer: false,
    totalReceivable: 9500000
  });
  assert.ok(Buffer.byteLength(enc, 'utf8') <= 335);
  const dec = schema.decodeOrderIndexEntry(enc);
  assert.equal(dec.unreturnedCodeItemsCount, 2);
  assert.equal(dec.codeReturnedToCustomer, false);
  assert.equal(schema.isOrderHasCodeUnreturned(dec), true);
});

test('v6.8.33 Wave 0 [7/8]: voucher-catalog.js & ops-config.js block Pilot Persona writes (403) and allow X-TT-Pilot-Persona in CORS', async () => {
  const vcMod = await importEsm('functions', 'api', 'voucher-catalog.js');
  const cfgMod = await importEsm('functions', 'api', 'ops-config.js');
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  // CORS preflight includes X-TT-Pilot-Persona
  const optRes = await vcMod.onRequestOptions({
    request: new Request('https://ctv.timestravel.vn/api/voucher-catalog', {
      method: 'OPTIONS',
      headers: { Origin: 'https://ctv.timestravel.vn' }
    }),
    env: {}
  });
  assert.equal(optRes.status, 204);
  assert.match(optRes.headers.get('Access-Control-Allow-Headers') || '', /X-TT-Pilot-Persona/);

  const rsa = makeRsa('kid-cfg-1');
  const superTok = await mintJwt(edgeAuth, rsa.pem, rsa.kid, { email: 'book.timestravel@gmail.com', isSuperAdmin: true });
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: rsa.pem
  };

  // voucher-catalog POST with X-TT-Pilot-Persona: ctv or sales -> 403
  for (const persona of ['ctv', 'sales']) {
    const rVc = await vcMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/voucher-catalog', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${superTok}`,
          'Content-Type': 'application/json',
          'X-TT-Pilot-Persona': persona
        },
        body: JSON.stringify({ includedIds: ['h1'], excludedIds: [] })
      }),
      env
    });
    assert.equal(rVc.status, 403);
    assert.equal((await rVc.json()).error, 'FORBIDDEN_VOUCHER_CATALOG');
  }

  // ops-config POST write actions with X-TT-Pilot-Persona (ctv, sales, manager, accountant) -> 403
  const cfgFetcher = async (url) => {
    const s = String(url);
    if (s.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [rsa.pubJwk] }), { status: 200 });
    }
    if (s.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-cfg-tok' }), { status: 200 });
    }
    if (s.includes('/ops_system_config/default')) {
      return new Response(JSON.stringify({
        fields: { activeDataEnv: { stringValue: 'pilot' } }
      }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };

  for (const persona of ['ctv', 'sales', 'manager', 'accountant']) {
    const rCfg = await cfgMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ops-config', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${superTok}`,
          'Content-Type': 'application/json',
          'X-TT-Pilot-Persona': persona
        },
        body: JSON.stringify({ action: 'rebuild_order_index' })
      }),
      env,
      fetcher: cfgFetcher
    });
    assert.equal(rCfg.status, 403, `Expected 403 for ops-config write under persona=${persona}`);
  }
});

test('v6.8.33 Wave 0 [8/8]: OpsClient forwards X-TT-Pilot-Persona + Wave 0 methods; DateRangePicker strips required & keeps getRange() synced', async () => {
  const { OpsClient, setPilotPersona } = await importEsm('src', 'utils', 'OpsClient.js');
  const { mountDateRangePicker } = await importEsm('src', 'utils', 'DateRangePicker.js');

  const prevStorage = globalThis.sessionStorage;
  const memStore = new Map();
  globalThis.sessionStorage = {
    getItem: (k) => (memStore.has(k) ? memStore.get(k) : null),
    setItem: (k, v) => memStore.set(k, String(v)),
    removeItem: (k) => memStore.delete(k)
  };

  try {
    setPilotPersona('accountant');
    const calls = [];
    const client = new OpsClient({
      getToken: async () => 'tok-123',
      transport: async (url, init) => {
        calls.push({ url, headers: init.headers, body: init.body ? JSON.parse(init.body) : null });
        return new Response(JSON.stringify({ ok: true, hotels: [], data: {} }), { status: 200 });
      }
    });

    await client.createPilotSampleRequest({ guestRepName: 'Khách Pilot' });
    await client.listMyPilotRequests();
    await client.submitSupportIntake({ typeId: 'add_price', content: 'Thêm KS X' });
    await client.respondSupportTicket('TT-123456', { replyText: 'Đã tiếp nhận' });
    await client.markCodeReturned('TIMESBK0126', 'it-1', { channel: 'zalo' });
    await client.listOrders({ todoFilter: 'has_code_unreturned' });
    await client.listCtvRequests({ category: 'support_feedback' });
    await client.fetchCatalogIndex();
    await client.fetchHotelCatalogFull('h-01');

    assert.equal(calls.length, 9);
    for (const c of calls) {
      assert.equal(c.headers['X-TT-Pilot-Persona'], 'accountant', `Missing X-TT-Pilot-Persona on ${c.url}`);
    }
    assert.equal(calls[0].url, '/api/submit-ticket');
    assert.equal(calls[0].body.isPilotTest, true);
    assert.equal(calls[1].body.action, 'list_my_pilot_requests');
    assert.equal(calls[2].body.action, 'submit_support_intake');
    assert.equal(calls[3].body.action, 'reply_support_ticket');
    assert.equal(calls[3].body.requestId, 'TT-123456');
    assert.equal(calls[4].body.action, 'mark_code_returned');
    assert.equal(calls[4].body.orderCode, 'TIMESBK0126');
    assert.equal(calls[5].body.todoFilter, 'has_code_unreturned');
    assert.equal(calls[6].body.category, 'support_feedback');
  } finally {
    setPilotPersona('');
    globalThis.sessionStorage = prevStorage;
  }

  // DateRangePicker: strips required from sr-only proxies & heals/syncs getRange()
  const { Window } = loadHappyDom();
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  try {
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);
    const picker = mountDateRangePicker(host, {
      doc: win.document,
      fromDate: '2026-12-24',
      toDate: '2026-12-26',
      fromInputAttrs: { id: 'ci', required: true },
      toInputAttrs: { id: 'co', required: true }
    });

    assert.equal(picker.fromInput.hasAttribute('required'), false, 'sr-only proxy #ci must NEVER keep required');
    assert.equal(picker.toInput.hasAttribute('required'), false, 'sr-only proxy #co must NEVER keep required');
    assert.deepEqual(picker.getRange(), { fromDate: '2026-12-24', toDate: '2026-12-26', nights: 2 });

    // Simulate browser form.reset() wiping proxy input value while visible bar still shows valid dates
    picker.fromInput.value = '';
    const healed = picker.getRange();
    assert.deepEqual(healed, { fromDate: '2026-12-24', toDate: '2026-12-26', nights: 2 });
    assert.equal(picker.fromInput.value, '2026-12-24', 'getRange() must re-sync cleared proxy #ci');

    // Simulate picker starting empty then proxy #ci populated programmatically without change event
    const host2 = win.document.createElement('div');
    win.document.body.appendChild(host2);
    const picker2 = mountDateRangePicker(host2, { doc: win.document });
    picker2.fromInput.value = '2027-02-19';
    picker2.toInput.value = '2027-02-22';
    assert.deepEqual(picker2.getRange(), { fromDate: '2027-02-19', toDate: '2027-02-22', nights: 3 });

    picker.destroy();
    picker2.destroy();
  } finally {
    win.close();
  }
});
