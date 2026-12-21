'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo: __pRepo, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');

const { Window } = __pHappyDom();

function makeTestRsaKeyPair(kid = 'kid-v683') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };
  return { pem, pubJwk, kid };
}

async function mintSignedIdToken(edgeAuth, pem, kid, { uid, email, role = 'ctv', isSuperAdmin = false, extra = {} }) {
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
      exp: nowSec + 3600,
      ...extra
    },
    pem,
    { kid }
  );
}

test('v6.8.3 [6.1] edgeAuth: 7-char canonical derivation (v6.8.4 The 13), hidden 8-char legacy alias, emailVerified guard & conflict flagging (no 1/2 auto-suffix)', async () => {
  const {
    deriveStaffCodeFromEmail,
    deriveLegacyStaffCode8FromEmail,
    resolveStaffCodeAssignments
  } = await import(__pUrl('functions', '_lib', 'edgeAuth.js'));

  // 7-char canonical derivation (explicit 7-char for short emails, no auto-pad for unknown <7)
  assert.equal(deriveStaffCodeFromEmail('book.timestravel@gmail.com'), 'BOOKTIM');
  assert.equal(deriveStaffCodeFromEmail('founder@timestravel.vn'), 'BOOKTIM');
  assert.equal(deriveStaffCodeFromEmail('dieuhanh.timestravel@gmail.com'), 'DIEUHAN');
  assert.equal(deriveStaffCodeFromEmail('timestravelvietnam@gmail.com'), 'TIMESTR');
  assert.equal(deriveStaffCodeFromEmail('touroperators@timestravel.vn'), 'TOUROPE');
  assert.equal(deriveStaffCodeFromEmail('sales1timestravelhn@gmail.com'), 'SALES1T');
  assert.equal(deriveStaffCodeFromEmail('ddomicehn@timestravel.vn'), 'DDOMICE');
  assert.equal(deriveStaffCodeFromEmail('op@timestravel.vn'), 'NGOCBIC');
  assert.equal(deriveStaffCodeFromEmail('ceo@timestravel.vn'), 'PHAMHUY');
  assert.equal(deriveStaffCodeFromEmail('sales08@timestravel.vn'), 'SALES08');
  assert.equal(deriveStaffCodeFromEmail('short@timestravel.vn'), '');
  assert.equal(deriveStaffCodeFromEmail('a@timestravel.vn'), '');
  assert.equal(deriveStaffCodeFromEmail(''), '');

  // 8-char legacy alias derivation
  assert.equal(deriveLegacyStaffCode8FromEmail('book.timestravel@gmail.com'), 'BOOKTIME');
  assert.equal(deriveLegacyStaffCode8FromEmail('dieuhanh.timestravel@gmail.com'), 'DIEUHANH');
  assert.equal(deriveLegacyStaffCode8FromEmail('timestravelvietnam@gmail.com'), 'TIMESTRA');
  assert.equal(deriveLegacyStaffCode8FromEmail('touroperators@timestravel.vn'), 'TOUROPER');
  assert.equal(deriveLegacyStaffCode8FromEmail('sales1timestravelhn@gmail.com'), 'SALES1TI');
  assert.equal(deriveLegacyStaffCode8FromEmail('ddomicehn@timestravel.vn'), 'DDOMICEH');

  const resolved = resolveStaffCodeAssignments([
    { name: 'Lan Anh', email: 'dieuhanh.timestravel@gmail.com', active: true, emailVerified: true },
    { name: 'Nguyen An 1', email: 'nguyenan1@timestravel.vn', active: true, emailVerified: true },
    { name: 'Nguyen An 2', email: 'nguyenan2@timestravel.vn', active: true, emailVerified: true },
    { name: 'Unverified Staff', email: 'unverified.user@timestravel.vn', active: true, emailVerified: false },
    { name: 'Departed Xuan', email: 'ddomicehn@timestravel.vn', active: false, departed: true },
    { name: 'Prefix Long', email: 'ab123456@timestravel.vn', active: true, emailVerified: true },
    { name: 'Prefix Short', email: 'ab12345@timestravel.vn', active: true, emailVerified: true },
    { name: 'No Email', email: '', active: true }
  ]);

  const byName = Object.fromEntries(resolved.map((r) => [r.name, r]));

  // Active verified -> 7-char canonical + hidden 8-char legacy alias
  assert.equal(byName['Lan Anh'].staffCode, 'DIEUHAN');
  assert.equal(byName['Lan Anh'].staffCodeConflict, false);
  assert.deepEqual(byName['Lan Anh'].legacyStaffCodes, ['DIEUHANH']);
  assert.deepEqual(byName['Lan Anh'].staffCodeAliases, ['DIEUHAN', 'DIEUHANH']);

  // Colliding 7-char derived code -> NEVER auto-assign 1/2, flag conflict for Admin
  for (const nm of ['Nguyen An 1', 'Nguyen An 2']) {
    assert.equal(byName[nm].staffCode, '', `${nm} must NOT be auto-assigned a code`);
    assert.equal(byName[nm].staffCodeConflict, true);
    assert.equal(byName[nm].conflictCode, 'NGUYENA');
    assert.deepEqual(byName[nm].legacyStaffCodes, []);
    assert.deepEqual(byName[nm].staffCodeAliases, []);
  }

  // Unverified email -> NO code issued
  assert.equal(byName['Unverified Staff'].staffCode, '');
  assert.equal(byName['Unverified Staff'].staffCodeConflict, false);
  assert.deepEqual(byName['Unverified Staff'].legacyStaffCodes, []);

  // Departed / revoked -> NO code issued
  assert.equal(byName['Departed Xuan'].staffCode, '');
  assert.equal(byName['No Email'].staffCode, '');

  // Two distinct emails sharing the same 7-char prefix AB12345 flag conflict cleanly
  assert.equal(byName['Prefix Long'].staffCodeConflict, true);
  assert.equal(byName['Prefix Short'].staffCodeConflict, true);

  // Same email duplicated does NOT self-conflict
  const dupSameEmail = resolveStaffCodeAssignments([
    { name: 'Dup A', email: 'sales10@timestravel.vn', active: true },
    { name: 'Dup B', email: 'sales10@timestravel.vn', active: true }
  ]);
  assert.equal(dupSameEmail[0].staffCode, 'SALES10');
  assert.equal(dupSameEmail[0].staffCodeConflict, false);
});

test('v6.8.3 [6.1] ctv-otp, sync-claims & loyalty-ledger: 7-char canonical, hidden 8-char legacy alias, DDOMICE/DDOMICEH revoke, conflict block & emailVerified guard', async () => {
  const edgeAuth = await import(__pUrl('functions', '_lib', 'edgeAuth.js'));
  const otpMod = await import(__pUrl('functions', 'api', 'ctv-otp.js'));
  const syncMod = await import(__pUrl('functions', 'api', 'sync-claims.js'));
  const ledgerMod = await import(__pUrl('functions', 'api', 'loyalty-ledger.js'));

  edgeAuth.clearEdgeAuthCachesForTest();
  otpMod.clearOtpRamCacheForTest();

  // 1. Revoked codes block BOTH DDOMICE and DDOMICEH
  assert.equal(otpMod.REVOKED_STAFF_CODES.has('DDOMICE'), true);
  assert.equal(otpMod.REVOKED_STAFF_CODES.has('DDOMICEH'), true);
  for (const rev of ['DDOMICE', 'ddomice', 'DDOMICEH', 'ddomiceh']) {
    const r = await otpMod.lookupStaffCodeEdge(rev, {});
    assert.equal(r.valid, false);
    assert.equal(r.error, 'INVALID_STAFF_CODE');
    assert.equal(r.reason, 'STAFF_DEPARTED');
  }

  // 2. Fallback table resolves all 5 canonical 7-char codes AND all 5 hidden 8-char legacy aliases
  const pairs = [
    ['BOOKTIM', 'BOOKTIME', 'book.timestravel@gmail.com'],
    ['DIEUHAN', 'DIEUHANH', 'dieuhanh.timestravel@gmail.com'],
    ['TIMESTR', 'TIMESTRA', 'timestravelvietnam@gmail.com'],
    ['TOUROPE', 'TOUROPER', 'touroperators@timestravel.vn'],
    ['SALES1T', 'SALES1TI', 'sales1timestravelhn@gmail.com']
  ];
  for (const [code7, code8, expectedEmail] of pairs) {
    assert.equal(otpMod.LEGACY_STAFF_CODE_ALIASES[code8], code7);
    const res7 = await otpMod.lookupStaffCodeEdge(code7, {});
    assert.equal(res7.valid, true);
    assert.equal(res7.code, code7);
    assert.equal(res7.matchedCode, code7);
    assert.equal(res7.isLegacyAlias, false);
    assert.equal(res7.staff.email, expectedEmail);

    const res8 = await otpMod.lookupStaffCodeEdge(code8, {});
    assert.equal(res8.valid, true, `Legacy 8-char ${code8} must stay valid as hidden alias`);
    assert.equal(res8.code, code7, `Legacy ${code8} must resolve to canonical ${code7}`);
    assert.equal(res8.matchedCode, code8);
    assert.equal(res8.isLegacyAlias, true);
    assert.equal(res8.staff.code, code7);
    assert.equal(res8.staff.email, expectedEmail);
  }

  // 3. Firestore portal_admins lookup: conflict returns STAFF_CODE_CONFLICT; emailVerified=false blocked; 8-char & 7-char match
  const { pem, pubJwk, kid } = makeTestRsaKeyPair('kid-v683-61');
  const env = {
    FB_PROJECT_ID: 'timestravelctv',
    FB_WEB_API_KEY: 'mock-web-api-key',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v683-secret-key',
    OTP_HMAC_SECRET: 'v683-otp-secret'
  };

  const portalAdminsDocs = [
    {
      name: 'projects/timestravelctv/databases/(default)/documents/portal_admins/nguyenan1@timestravel.vn',
      fields: {
        email: { stringValue: 'nguyenan1@timestravel.vn' },
        name: { stringValue: 'Nguyen An 1' },
        staffRole: { stringValue: 'sales' },
        active: { booleanValue: true },
        emailVerified: { booleanValue: true }
      }
    },
    {
      name: 'projects/timestravelctv/databases/(default)/documents/portal_admins/nguyenan2@timestravel.vn',
      fields: {
        email: { stringValue: 'nguyenan2@timestravel.vn' },
        name: { stringValue: 'Nguyen An 2' },
        staffRole: { stringValue: 'sales' },
        active: { booleanValue: true },
        emailVerified: { booleanValue: true }
      }
    },
    {
      name: 'projects/timestravelctv/databases/(default)/documents/portal_admins/newbieunv@timestravel.vn',
      fields: {
        email: { stringValue: 'newbieunv@timestravel.vn' },
        name: { stringValue: 'Newbie Unverified' },
        staffRole: { stringValue: 'sales' },
        active: { booleanValue: true },
        emailVerified: { booleanValue: false }
      }
    },
    {
      name: 'projects/timestravelctv/databases/(default)/documents/portal_admins/dieuhanh.timestravel@gmail.com',
      fields: {
        email: { stringValue: 'dieuhanh.timestravel@gmail.com' },
        name: { stringValue: 'Nguyễn Thị Lan Anh' },
        staffRole: { stringValue: 'admin' },
        active: { booleanValue: true },
        emailVerified: { booleanValue: true }
      }
    }
  ];

  const updatedClaims = {};
  const mockFetcher = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-tok-v683' }), { status: 200 });
    }
    if (u.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (u.includes('accounts:lookup')) {
      const b = JSON.parse(init.body || '{}');
      if (b.idToken === 'tok-super') {
        return new Response(JSON.stringify({ users: [{ localId: 'u_super', email: 'book.timestravel@gmail.com', emailVerified: true }] }), { status: 200 });
      }
      if (b.idToken === 'tok-conflict') {
        return new Response(JSON.stringify({ users: [{ localId: 'u_conf1', email: 'nguyenan1@timestravel.vn', emailVerified: true }] }), { status: 200 });
      }
      if (b.idToken === 'tok-unverified') {
        return new Response(JSON.stringify({ users: [{ localId: 'u_unv', email: 'newbieunv@timestravel.vn', emailVerified: false }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ users: [] }), { status: 200 });
    }
    if (u.includes('accounts:update')) {
      const b = JSON.parse(init.body || '{}');
      updatedClaims[b.localId] = JSON.parse(b.customAttributes || '{}');
      return new Response(JSON.stringify({ localId: b.localId }), { status: 200 });
    }
    if (u.includes('/portal_admins?')) {
      return new Response(JSON.stringify({ documents: portalAdminsDocs }), { status: 200 });
    }
    if (u.includes('/portal_admins/')) {
      const email = decodeURIComponent(u.split('/portal_admins/')[1].split('?')[0]);
      const found = portalAdminsDocs.find((d) => d.name.endsWith('/' + email));
      return found ? new Response(JSON.stringify(found), { status: 200 }) : new Response('{}', { status: 404 });
    }
    if (u.includes('/portal_ctv_accounts/') || u.includes('/portal_ctv_rewards/')) {
      if (String(init.method || 'GET').toUpperCase() === 'PATCH') {
        return new Response(JSON.stringify({ fields: {} }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }
    if (u.includes('/portal_orders') || u.includes('/portal_sales_rewards')) {
      return new Response(JSON.stringify({ documents: [] }), { status: 200 });
    }
    if (u.includes('/portal_loyalty_config/')) {
      return new Response('{}', { status: 404 });
    }
    return new Response('{}', { status: 404 });
  };

  // Conflict on 8-char and 7-char in portal_admins -> STAFF_CODE_CONFLICT (400)
  for (const conflictingCode of ['NGUYENAN', 'NGUYENA']) {
    const confRes = await otpMod.lookupStaffCodeEdge(conflictingCode, env, mockFetcher);
    assert.equal(confRes.valid, false);
    assert.equal(confRes.status, 400);
    assert.equal(confRes.error, 'STAFF_CODE_CONFLICT');
    assert.equal(confRes.reason, 'DUPLICATE_STAFF_CODE');
  }

  // Unverified email in portal_admins -> blocked with EMAIL_NOT_VERIFIED
  const unvRes = await otpMod.lookupStaffCodeEdge('NEWBIEUN', env, mockFetcher);
  assert.equal(unvRes.valid, false);
  assert.equal(unvRes.error, 'INVALID_STAFF_CODE');
  assert.equal(unvRes.reason, 'EMAIL_NOT_VERIFIED');

  // Verified admin in portal_admins matches BOTH 7-char canonical and 8-char legacy alias
  const adm7 = await otpMod.lookupStaffCodeEdge('DIEUHAN', env, mockFetcher);
  assert.equal(adm7.valid, true);
  assert.equal(adm7.code, 'DIEUHAN');
  assert.equal(adm7.isLegacyAlias, false);
  const adm8 = await otpMod.lookupStaffCodeEdge('DIEUHANH', env, mockFetcher);
  assert.equal(adm8.valid, true);
  assert.equal(adm8.code, 'DIEUHAN');
  assert.equal(adm8.matchedCode, 'DIEUHANH');
  assert.equal(adm8.isLegacyAlias, true);

  // 4. sync-claims: SuperAdmin -> BOOKTIM; conflicting admin -> NO staffCode; unverified admin -> NO staffCode
  const superSync = await (await syncMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/sync-claims', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-super' }
    }),
    env,
    fetcher: mockFetcher
  })).json();
  assert.equal(superSync.claims.staffCode, 'BOOKTIM');

  const confSync = await (await syncMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/sync-claims', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-conflict' }
    }),
    env,
    fetcher: mockFetcher
  })).json();
  assert.equal(confSync.claims.staffCode, undefined, 'Conflicting staffCode must NOT be auto-assigned into claims');

  const unvSync = await (await syncMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/sync-claims', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-unverified' }
    }),
    env,
    fetcher: mockFetcher
  })).json();
  assert.equal(unvSync.claims.staffCode, undefined, 'Unverified email admin must NOT be auto-assigned staffCode');

  // 5. loyalty-ledger: uses BOOKTIM while keeping BOOKTIME & FOUNDER backward-compatible
  assert.equal(ledgerMod.DEFAULT_FOUNDER_STAFF_CODE, 'BOOKTIM');
  assert.equal(ledgerMod.isFounderStaffCode('BOOKTIME'), true);
  assert.equal(ledgerMod.isFounderStaffCode('BOOKTIM'), true);
  assert.equal(ledgerMod.isFounderStaffCode('FOUNDER'), true);
  assert.equal(ledgerMod.normalizeFounderStaffCode('BOOKTIME'), 'BOOKTIM');

  const superJwt = await mintSignedIdToken(edgeAuth, pem, kid, {
    uid: 'u_super',
    email: 'book.timestravel@gmail.com',
    role: 'super_admin',
    isSuperAdmin: true
  });
  const rpRes = await ledgerMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/loyalty-ledger', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'provision_roleplay_ctvadmin' })
    }),
    env,
    fetcher: mockFetcher
  });
  assert.equal(rpRes.status, 200);
  assert.equal(rpRes.headers.get('Set-Cookie'), null);
  const rpJson = await rpRes.json();
  assert.equal(rpJson.staffCode, 'BOOKTIM');
});

test('v6.8.3 [6.1] FirestoreCatalog: 7-char canonical staffCode, Mai Khanh Linh BOOKTIM+BOOKTIME+FOUNDER, DDOMICE/DDOMICEH revoke, conflict & emailVerified=false', async () => {
  const {
    DEFAULT_COMPANY_DIRECTORY,
    derivePortalStaffCode,
    derivePortalLegacyStaffCode7,
    getPortalStaffDirectoryV68
  } = await import(__pUrl('src', 'FirestoreCatalog.js'));

  assert.equal(derivePortalStaffCode('book.timestravel@gmail.com'), 'BOOKTIM');
  assert.equal(derivePortalLegacyStaffCode7('book.timestravel@gmail.com'), 'BOOKTIM');

  const dir = getPortalStaffDirectoryV68(DEFAULT_COMPANY_DIRECTORY.staff, { includeDeparted: true });
  const linh = dir.find((s) => /Mai Khánh Linh/i.test(s.name));
  assert.equal(linh.staffCode, 'BOOKTIM');
  assert.deepEqual(linh.staffCodeAliases, ['BOOKTIM', 'BOOKTIME', 'FOUNDER']);
  assert.ok(linh.legacyStaffCodes.includes('BOOKTIME'));

  const lanAnh = dir.find((s) => /Nguyễn Thị Lan Anh/i.test(s.name));
  assert.equal(lanAnh.staffCode, 'DIEUHAN');
  assert.deepEqual(lanAnh.legacyStaffCodes, ['DIEUHANH']);
  assert.deepEqual(lanAnh.staffCodeAliases, ['DIEUHAN', 'DIEUHANH']);

  const thom = dir.find((s) => /Đỗ Thị Bích Thơm/i.test(s.name));
  assert.equal(thom.staffCode, 'TIMESTR');
  assert.deepEqual(thom.legacyStaffCodes, ['TIMESTRA']);

  const quynh = dir.find((s) => /Lê Ngọc Trúc Quỳnh/i.test(s.name));
  assert.equal(quynh.staffCode, 'TOUROPE');
  assert.deepEqual(quynh.legacyStaffCodes, ['TOUROPER']);

  const ngocLinh = dir.find((s) => /Nguyễn Ngọc Linh/i.test(s.name));
  assert.equal(ngocLinh.staffCode, 'SALES1T');
  assert.deepEqual(ngocLinh.legacyStaffCodes, ['SALES1TI']);

  const xuan = dir.find((s) => /Đặng Thị Xuân/i.test(s.name));
  assert.equal(xuan.departed, true);
  assert.equal(xuan.staffCode, '');
  assert.equal(xuan.revokedStaffCode, 'DDOMICEH');
  assert.deepEqual(xuan.revokedStaffCodes, ['DDOMICEH', 'DDOMICE']);

  // Conflict + emailVerified=false inside getPortalStaffDirectoryV68
  const customDir = getPortalStaffDirectoryV68([
    ...DEFAULT_COMPANY_DIRECTORY.staff,
    { name: 'Trần Văn A', role: 'Sales Executive', email: 'tranvana1@timestravel.vn', active: true, emailVerified: true },
    { name: 'Trần Văn B', role: 'Sales Executive', email: 'tranvana2@timestravel.vn', active: true, emailVerified: true },
    { name: 'Lê Chưa Xác Minh', role: 'Sales Executive', email: 'lechuaxm@timestravel.vn', active: true, emailVerified: false }
  ]);
  const tvA = customDir.find((s) => s.name === 'Trần Văn A');
  const tvB = customDir.find((s) => s.name === 'Trần Văn B');
  const unv = customDir.find((s) => s.name === 'Lê Chưa Xác Minh');
  assert.equal(tvA.staffCode, '');
  assert.equal(tvA.staffCodeConflict, true);
  assert.equal(tvA.conflictCode, 'TRANVAN');
  assert.equal(tvB.staffCode, '');
  assert.equal(tvB.staffCodeConflict, true);
  assert.equal(tvB.conflictCode, 'TRANVAN');
  assert.equal(unv.staffCode, '');
  assert.equal(unv.staffCodeConflict, false);
});

test('v6.8.3 [5.1] pilot5.js streamlined Email-only OTP flow (no Zalo/capabilities, auto-send on submit, reset on field edit, resend cooldown, fallback)', async () => {
  const minimalHtml = `<!doctype html><html lang="vi"><body>
    <div id="tt-loading" hidden><span id="tt-loading-text"></span></div>
    <div id="tt-auth-gate">
      <div role="tablist">
        <button id="gate-tab-signin" data-gate-tab="signin" aria-selected="true"></button>
        <button id="gate-tab-signup" data-gate-tab="signup" aria-selected="false"></button>
        <button id="gate-tab-code" data-gate-tab="code" aria-selected="false"></button>
        <button id="gate-tab-admin" data-gate-tab="admin" aria-selected="false"></button>
      </div>
      <p id="tt-gate-status"></p>
      <form id="tt-gate-signin"></form>
      <form id="tt-gate-signup" hidden>
        <input name="fullName" id="gate-signup-name">
        <input name="phone" id="gate-signup-phone">
        <input name="email" id="gate-signup-email">
        <input name="password" id="gate-signup-password" type="password">
        <input name="area" id="gate-signup-area">
        <input name="staffCode" id="gate-signup-staff-code">
        <input type="checkbox" id="gate-signup-remember" checked>
        <div id="gate-signup-otp-box" class="tt-admin-card" hidden>
          <p id="gate-otp-status" class="p4note" role="status"></p>
          <div id="gate-otp-verify-row" class="p4controls">
            <input name="otpCode" id="gate-signup-otp" type="text" inputmode="numeric" maxlength="6" autocomplete="one-time-code" placeholder="Nhập mã xác minh 6 số từ email">
            <button type="button" class="action soft" id="gate-verify-otp-btn">Xác nhận mã</button>
            <button type="button" class="action soft" id="gate-resend-otp-btn" hidden>Gửi lại mã</button>
          </div>
        </div>
        <button type="submit" id="gate-signup-submit-btn">Đăng ký tài khoản CTV</button>
      </form>
      <form id="tt-gate-code" hidden></form>
      <form id="tt-gate-admin" hidden></form>
      <div id="tt-gate-pending-box" hidden>
        <h3 id="gate-pending-heading"></h3>
        <p id="gate-pending-msg"></p>
        <p id="gate-pending-meta"></p>
        <button id="gate-pending-recheck-btn" type="button"></button>
        <button id="gate-pending-logout-btn" type="button"></button>
      </div>
    </div>
    <button id="p5-account-open" type="button"></button>
    <button id="mast-logout-btn" type="button"></button>
    <dialog id="p5-account">
      <form id="p5-auth-form"></form>
      <form id="p5-enroll"></form>
      <button id="p5-signout" type="button"></button>
      <button id="p5-list" type="button"></button>
      <button id="p5-push" type="button"></button>
    </dialog>
    <form id="p5-send-form"></form>
    <button id="p5-account-invite" type="button"></button>
    <dialog id="p4-request"></dialog>
  </body></html>`;

  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  win.document.write(minimalHtml);
  const globalKeys = ['window', 'document', 'location', 'history', 'HTMLElement', 'Node', 'Event', 'CustomEvent', 'localStorage', 'sessionStorage'];
  const prevDescriptors = {};
  for (const k of globalKeys) {
    prevDescriptors[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    Object.defineProperty(globalThis, k, {
      value: k === 'window' ? win : win[k],
      configurable: true,
      writable: true
    });
  }

  try {
    const pilotMod = await import(__pUrl('assets', 'pilot5.js'));

    let currentFbUser = null;
    const otpCalls = [];
    const registerCalls = [];
    let forceFallbackMode = false;

    const mockClient = {
      isDemo: false,
      remember: true,
      config: { workflow: false, sparkAuthOnly: true, vapidKey: '' },
      auth: { get currentUser() { return currentFbUser; } },
      async boot() {},
      async refreshEdgeSession() { return null; },
      async syncAdminClaimsEdge() { return { ok: true, ctvApproved: true, approvalStatus: 'APPROVED' }; },
      async signUp(email) {
        currentFbUser = {
          uid: 'uid_v683_ctv',
          email,
          emailVerified: false,
          async getIdToken() { return 'tok_v683_ctv'; },
          async reload() {}
        };
        return currentFbUser;
      },
      async signIn(email) {
        currentFbUser = {
          uid: 'uid_v683_ctv',
          email,
          emailVerified: true,
          async getIdToken() { return 'tok_v683_ctv'; },
          async reload() {}
        };
        return currentFbUser;
      },
      async logout() { currentFbUser = null; },
      async rpc() { return { ok: true, role: 'ctv', profile: { fullName: 'CTV v683', role: 'ctv' } }; }
    };

    const mockFsClient = {
      async getAdminRecord() { return null; },
      async getCtvAccount() { return null; },
      async registerCtvAccountEdge(payload) {
        registerCalls.push(payload);
        return {
          ok: true,
          approvalStatus: payload.staffCode ? 'APPROVED' : 'PENDING_APPROVAL',
          ctvApproved: Boolean(payload.staffCode),
          account: {
            uid: 'uid_v683_ctv',
            email: payload.email,
            fullName: payload.fullName,
            phone: payload.phone,
            staffCode: payload.staffCode,
            approvalStatus: payload.staffCode ? 'APPROVED' : 'PENDING_APPROVAL'
          }
        };
      }
    };

    const mockFetcher = async (url, init = {}) => {
      const u = String(url);
      if (u.includes('/api/ctv-otp')) {
        const body = init.body ? JSON.parse(init.body) : null;
        otpCalls.push({ url: u, method: init.method || 'GET', body });
        if (body?.action === 'send') {
          if (forceFallbackMode) {
            return new Response(JSON.stringify({
              ok: true,
              deliveryStatus: 'FALLBACK_MANUAL_VERIFY',
              fallbackToken: 'fb_tok_v683',
              channel: 'zalo',
              phoneVerificationStatus: 'PENDING_PHONE_VERIFY',
              message: 'Hệ thống Zalo OTP tạm bận. Hồ sơ sẽ lưu ở trạng thái Chờ xác thực số điện thoại.'
            }), { status: 200 });
          }
          return new Response(JSON.stringify({
            ok: true,
            deliveryStatus: 'SENT',
            channel: 'zalo',
            cooldownSec: 60,
            ttlSec: 900,
            otpChallengeToken: 'chal_v683_' + otpCalls.length,
            message: 'Đã gửi mã OTP qua Zalo.'
          }), { status: 200 });
        }
        if (body?.action === 'verify') {
          if (body.otpCode === '123456') {
            return new Response(JSON.stringify({ ok: true, verified: true, otpProofToken: 'proof_v683' }), { status: 200 });
          }
          return new Response(JSON.stringify({ ok: false, verified: false, message: 'Mã OTP sai.' }), { status: 401 });
        }
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    await pilotMod.initP5({ client: mockClient, fsClient: mockFsClient, fetcher: mockFetcher, isEdge: true });

    // Switch to signup tab -> MUST make 0 calls to ?action=capabilities
    document.getElementById('gate-tab-signup').click();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(otpCalls.some((c) => c.url.includes('capabilities')), false, 'Must NEVER call /api/ctv-otp?action=capabilities');

    const form = document.getElementById('tt-gate-signup');
    const otpBox = document.getElementById('gate-signup-otp-box');
    const verifyRow = document.getElementById('gate-otp-verify-row');
    const resendBtn = document.getElementById('gate-resend-otp-btn');
    const otpInput = document.getElementById('gate-signup-otp');

    assert.equal(otpBox.hidden, true, '#gate-signup-otp-box must start hidden');

    // Fill signup form & submit (1st click -> auto-sends Email OTP, unhides OTP box & starts 60s cooldown)
    form.elements.namedItem('fullName').value = 'Nguyễn Văn CTV';
    form.elements.namedItem('phone').value = '0912345678';
    form.elements.namedItem('email').value = 'ctv.one@gmail.com';
    form.elements.namedItem('password').value = 'StrongPass123';
    form.elements.namedItem('staffCode').value = 'BOOKTIME';

    await form.onsubmit({ preventDefault() {}, currentTarget: form });
    assert.equal(otpCalls.length, 1);
    assert.equal(otpCalls[0].body.action, 'send');
    assert.equal(otpCalls[0].body.channel, 'zalo');
    assert.equal(otpBox.hidden, false, '#gate-signup-otp-box must unhide after SENT');
    assert.equal(verifyRow.hidden, false, '#gate-otp-verify-row must be visible after SENT');
    assert.equal(resendBtn.hidden, false, '#gate-resend-otp-btn must unhide after SENT');
    assert.equal(resendBtn.disabled, true, '#gate-resend-otp-btn must enter 60s cooldown');
    assert.match(resendBtn.textContent, /Gửi lại mã \(\d+s\)/);
    assert.match(document.getElementById('gate-otp-status').textContent, /Zalo|0912345678/);
    assert.equal(registerCalls.length, 0, 'Must pause for OTP input before creating account');

    // Editing phone/email after OTP sent -> resets OTP state & hides #gate-signup-otp-box immediately
    form.elements.namedItem('email').value = 'ctv.two@gmail.com';
    form.elements.namedItem('email').dispatchEvent(new win.Event('input', { bubbles: true }));
    assert.equal(otpBox.hidden, true, 'Changing email must hide #gate-signup-otp-box');
    assert.equal(resendBtn.hidden, true, 'Changing email must hide #gate-resend-otp-btn');

    // Submit again for new email -> sends fresh OTP, then fill 6 digits & submit -> auto-verifies & completes registration!
    await form.onsubmit({ preventDefault() {}, currentTarget: form });
    assert.equal(otpCalls.length, 2);
    assert.equal(otpCalls[1].body.email, 'ctv.two@gmail.com');
    assert.equal(otpCalls[1].body.channel, 'zalo');
    assert.equal(otpBox.hidden, false);

    otpInput.value = '123456';
    await form.onsubmit({ preventDefault() {}, currentTarget: form });
    assert.equal(otpCalls.length, 3);
    assert.equal(otpCalls[2].body.action, 'verify');
    assert.equal(otpCalls[2].body.otpCode, '123456');
    assert.equal(registerCalls.length, 1);
    assert.equal(registerCalls[0].email, 'ctv.two@gmail.com');
    assert.equal(registerCalls[0].otpVerified, true);
    assert.equal(registerCalls[0].otpChannel, 'zalo');
    assert.equal(otpBox.hidden, true, 'Successful signup must reset and hide #gate-signup-otp-box');

    // Test FALLBACK_MANUAL_VERIFY path -> proceeds straight to account registration
    await document.getElementById('mast-logout-btn').onclick();
    forceFallbackMode = true;
    form.elements.namedItem('fullName').value = 'CTV Fallback';
    form.elements.namedItem('phone').value = '0987654321';
    form.elements.namedItem('email').value = 'ctv.fb@gmail.com';
    form.elements.namedItem('password').value = 'StrongPass123';
    form.elements.namedItem('staffCode').value = '';
    await form.onsubmit({ preventDefault() {}, currentTarget: form });
    assert.equal(registerCalls.length, 2, 'FALLBACK_MANUAL_VERIFY must proceed directly to registration');
    assert.equal(registerCalls[1].otpFallbackManual, true);
    assert.equal(registerCalls[1].otpChannel, 'zalo');
  } finally {
    for (const k of globalKeys) {
      if (prevDescriptors[k]) {
        Object.defineProperty(globalThis, k, prevDescriptors[k]);
      } else {
        delete globalThis[k];
      }
    }
    await win.happyDOM.close();
  }
});

test('v6.8.3 Guard: Zero Emoji Unicode, Zero External CDN & Zero forbidden static imports across w1-auth-staff owned files', () => {
  const emojiRx = /\p{Extended_Pictographic}/u;
  const cdnRx = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  const files = [
    'functions/_lib/edgeAuth.js',
    'functions/api/ctv-otp.js',
    'functions/api/loyalty-ledger.js',
    'functions/api/sync-claims.js',
    'src/FirestoreCatalog.js',
    'assets/pilot5.js',
    'tests/v683_auth_staff_otp.test.cjs'
  ];
  for (const rel of files) {
    const content = fs.readFileSync(__pRepo(rel), 'utf8');
    assert.equal(emojiRx.test(content), false, `Zero-Emoji violation in ${rel}`);
    if (!rel.startsWith('tests/')) {
      assert.equal(cdnRx.test(content), false, `External CDN violation in ${rel}`);
    }
  }
  const pilot5Src = fs.readFileSync(__pRepo('assets/pilot5.js'), 'utf8');
  assert.doesNotMatch(pilot5Src, /^\s*import\s+[^;]*from\s+['"][^'"]*(?:VisualEditor\.js|LoyaltyAdminPanel\.js|views\/ve\/|views\/ops\/|OpsClient\.js|OpsXlsxBuilder\.js)['"]/m);
  assert.doesNotMatch(pilot5Src, /detectOtpCapabilities|gate-otp-zalo-opt|gate-otp-ch-zalo/);
});
