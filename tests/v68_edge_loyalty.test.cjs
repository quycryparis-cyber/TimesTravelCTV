'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { repoFileUrl: __pUrl } = require('./_portable.cjs');

function makeMockKv() {
  const store = new Map();
  let puts = 0;
  let gets = 0;
  let deletes = 0;
  return {
    store,
    get counts() { return { gets, puts, deletes, keys: store.size }; },
    async get(k) { gets++; return store.has(k) ? store.get(k) : null; },
    async put(k, v) { puts++; store.set(k, String(v)); },
    async delete(k) { deletes++; store.delete(k); }
  };
}

function makeTestRsaKeyPair(kid = 'test-kid-v68') {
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

/**
 * Full in-memory Firestore REST v1 transactional + CAS simulator for real ACID testing.
 * Supports: GET doc, GET collection list, PATCH doc (with updateMask, currentDocument.exists, currentDocument.updateTime),
 * POST :beginTransaction, POST :batchGet, POST :commit (enforces optimistic concurrency + exists=false -> 409 ABORTED),
 * POST :rollback, Google OAuth2 token, Google JWKS, IdentityToolkit accounts, Google Sheets v4 PUT.
 */
function createMockGooglePlatform({ edgeAuth, pubJwk }) {
  const docs = new Map(); // path -> { data: plainObj, version: number, updateTime: string }
  const idpUsers = new Map(); // uid -> { localId, email, displayName, customAttributes }
  const sheetPuts = [];
  const patchLog = [];
  let txSeq = 1;
  let conflictCount = 0;
  const activeTx = new Map(); // txId -> { readVersions: Map<path, number> }
  const hooks = {
    beforeClaimsUpdate: null,
    beforeDocPatch: null,
    beforeDesignPatch: null
  };

  function makeUpdateTime(ver) {
    return new Date(1_760_000_000_000 + ver * 1000).toISOString();
  }

  function setDoc(docPath, dataObj) {
    const prev = docs.get(docPath);
    const ver = (prev ? prev.version : 0) + 1;
    docs.set(docPath, {
      data: structuredClone(dataObj),
      version: ver,
      updateTime: makeUpdateTime(ver)
    });
  }

  function getDoc(docPath) {
    const rec = docs.get(docPath);
    return rec ? structuredClone(rec.data) : null;
  }

  function toFsDocPayload(docPath, rec) {
    const fields = {};
    for (const [k, v] of Object.entries(rec.data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${docPath}`,
      fields,
      updateTime: rec.updateTime
    };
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

    // 1. OAuth2 SA token
    if (urlStr.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token-v68', expires_in: 3600 }), { status: 200 });
    }

    // 2. Google JWKS
    if (urlStr.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }

    // 3. Turnstile
    if (urlStr.includes('challenges.cloudflare.com/turnstile')) {
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }

    // 4. GAS OTP relay
    if (urlStr.includes('script.google.com/macros')) {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }

    // 5. Google Sheets v4 PUT
    if (urlStr.includes('sheets.googleapis.com/v4/spreadsheets/')) {
      const parsedBody = init.body ? JSON.parse(init.body) : {};
      sheetPuts.push({ url: urlStr, method, body: parsedBody });
      return new Response(JSON.stringify({ updatedRange: parsedBody.range || 'CTV_Directory!A1:P10' }), { status: 200 });
    }

    // 6. IdentityToolkit endpoints
    if (urlStr.includes('identitytoolkit.googleapis.com/v1/')) {
      const reqBody = init.body ? JSON.parse(init.body) : {};
      if (urlStr.includes('accounts:lookup')) {
        if (reqBody.idToken) {
          const parts = String(reqBody.idToken).split('.');
          const payload = parts.length === 3 ? edgeAuth.b64uDecodeJson(parts[1]) : null;
          if (!payload?.sub) return new Response('{}', { status: 400 });
          return new Response(JSON.stringify({
            users: [{ localId: payload.sub, email: payload.email || '' }]
          }), { status: 200 });
        }
        const ids = Array.isArray(reqBody.localId) ? reqBody.localId : [];
        const found = ids.map((id) => idpUsers.get(id)).filter(Boolean);
        return new Response(JSON.stringify({ users: found }), { status: 200 });
      }
      if (urlStr.includes('accounts:update')) {
        if (hooks.beforeClaimsUpdate) {
          const override = await hooks.beforeClaimsUpdate(reqBody);
          if (override) return override;
        }
        const existing = idpUsers.get(reqBody.localId) || { localId: reqBody.localId };
        const updated = {
          ...existing,
          ...(reqBody.email ? { email: reqBody.email } : {}),
          ...(reqBody.displayName ? { displayName: reqBody.displayName } : {}),
          ...(reqBody.customAttributes ? { customAttributes: reqBody.customAttributes } : {})
        };
        idpUsers.set(reqBody.localId, updated);
        return new Response(JSON.stringify(updated), { status: 200 });
      }
      if (urlStr.endsWith('/accounts') && method === 'POST') {
        const rec = {
          localId: reqBody.localId,
          email: reqBody.email,
          displayName: reqBody.displayName || '',
          customAttributes: '{}'
        };
        idpUsers.set(reqBody.localId, rec);
        return new Response(JSON.stringify(rec), { status: 200 });
      }
    }

    // 7. Firestore REST v1 transactions
    if (urlStr.endsWith('/documents:beginTransaction') && method === 'POST') {
      const txId = `tx_${txSeq++}`;
      activeTx.set(txId, { readVersions: new Map() });
      return new Response(JSON.stringify({ transaction: txId }), { status: 200 });
    }

    if (urlStr.endsWith('/documents:rollback') && method === 'POST') {
      const reqBody = JSON.parse(init.body || '{}');
      activeTx.delete(reqBody.transaction);
      return new Response('{}', { status: 200 });
    }

    if (urlStr.endsWith('/documents:batchGet') && method === 'POST') {
      const reqBody = JSON.parse(init.body || '{}');
      const tx = activeTx.get(reqBody.transaction);
      const prefix = 'projects/timestravelctv/databases/(default)/documents/';
      // Simulate real network RTT so concurrent Promise.all requests truly interleave read/commit windows!
      await new Promise((r) => setTimeout(r, 2));
      const out = [];
      for (const fullName of (reqBody.documents || [])) {
        const rel = fullName.startsWith(prefix) ? fullName.slice(prefix.length) : fullName;
        const rec = docs.get(rel);
        if (tx) tx.readVersions.set(rel, rec ? rec.version : 0);
        if (rec) {
          out.push({ found: toFsDocPayload(rel, rec) });
        } else {
          out.push({ missing: fullName });
        }
      }
      return new Response(JSON.stringify(out), { status: 200 });
    }

    if (urlStr.endsWith('/documents:commit') && method === 'POST') {
      const reqBody = JSON.parse(init.body || '{}');
      const tx = activeTx.get(reqBody.transaction);
      const prefix = 'projects/timestravelctv/databases/(default)/documents/';
      const writes = Array.isArray(reqBody.writes) ? reqBody.writes : [];

      // Yield microtask to let concurrent transactions interleave realistically!
      await Promise.resolve();

      // Validate read-set versions (true serializable snapshot isolation)
      if (tx) {
        for (const [pathRead, verAtRead] of tx.readVersions.entries()) {
          const curVer = docs.has(pathRead) ? docs.get(pathRead).version : 0;
          if (curVer !== verAtRead) {
            conflictCount++;
            activeTx.delete(reqBody.transaction);
            return new Response(JSON.stringify({ error: { code: 409, status: 'ABORTED', message: `Contention on ${pathRead}` } }), { status: 409 });
          }
        }
      }

      // Validate currentDocument preconditions on every write
      for (const w of writes) {
        if (!w?.update?.name) continue;
        const rel = w.update.name.startsWith(prefix) ? w.update.name.slice(prefix.length) : w.update.name;
        const rec = docs.get(rel);
        const cd = w.currentDocument;
        if (cd?.exists === false && rec) {
          conflictCount++;
          activeTx.delete(reqBody.transaction);
          return new Response(JSON.stringify({ error: { code: 409, status: 'ALREADY_EXISTS', message: `${rel} already exists` } }), { status: 409 });
        }
        if (cd?.exists === true && !rec) {
          conflictCount++;
          activeTx.delete(reqBody.transaction);
          return new Response(JSON.stringify({ error: { code: 409, status: 'FAILED_PRECONDITION', message: `${rel} missing` } }), { status: 409 });
        }
        if (cd?.updateTime && (!rec || rec.updateTime !== cd.updateTime)) {
          conflictCount++;
          activeTx.delete(reqBody.transaction);
          return new Response(JSON.stringify({ error: { code: 409, status: 'ABORTED', message: `${rel} updateTime mismatch` } }), { status: 409 });
        }
      }

      // Apply all writes atomically
      for (const w of writes) {
        if (!w?.update?.name) continue;
        const rel = w.update.name.startsWith(prefix) ? w.update.name.slice(prefix.length) : w.update.name;
        const parsed = edgeAuth.parseFirestoreDoc({ fields: w.update.fields || {} }) || {};
        const prev = docs.get(rel);
        let nextData;
        if (w.updateMask?.fieldPaths?.length && prev) {
          nextData = { ...prev.data };
          for (const fp of w.updateMask.fieldPaths) {
            if (Object.prototype.hasOwnProperty.call(parsed, fp)) nextData[fp] = parsed[fp];
          }
        } else {
          nextData = parsed;
        }
        setDoc(rel, nextData);
      }
      activeTx.delete(reqBody.transaction);
      return new Response(JSON.stringify({ writeResults: writes.map(() => ({})) }), { status: 200 });
    }

    // 8. Firestore REST v1 standard GET / PATCH
    if (urlStr.includes('firestore.googleapis.com/v1/projects/')) {
      const rel = extractDocPath(urlStr);
      const u = new URL(urlStr);

      if (method === 'GET') {
        const segs = rel.split('/').filter(Boolean);
        // Collection list (odd number of segments like portal_admins)
        if (segs.length % 2 === 1) {
          const prefix = `${rel}/`;
          const matched = [];
          for (const [k, rec] of docs.entries()) {
            if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) {
              matched.push(toFsDocPayload(k, rec));
            }
          }
          return new Response(JSON.stringify({ documents: matched }), { status: 200 });
        }
        const rec = docs.get(rel);
        if (!rec) return new Response('{}', { status: 404 });
        return new Response(JSON.stringify(toFsDocPayload(rel, rec)), { status: 200 });
      }

      if (method === 'PATCH') {
        const rawBody = JSON.parse(init.body || '{}');
        patchLog.push({ rel, url: urlStr });
        if (hooks.beforeDocPatch) {
          const override = await hooks.beforeDocPatch(rel, urlStr, rawBody);
          if (override) return override;
        }
        if (rel === 'portal_public/design' && hooks.beforeDesignPatch) {
          const override = await hooks.beforeDesignPatch(rel, urlStr, rawBody);
          if (override) return override;
        }
        const prev = docs.get(rel);
        const cdExists = u.searchParams.get('currentDocument.exists');
        const cdUpdateTime = u.searchParams.get('currentDocument.updateTime');
        if (cdExists === 'false' && prev) {
          return new Response(JSON.stringify({ error: { code: 409, status: 'ALREADY_EXISTS' } }), { status: 409 });
        }
        if (cdUpdateTime && (!prev || prev.updateTime !== cdUpdateTime)) {
          return new Response(JSON.stringify({ error: { code: 409, status: 'FAILED_PRECONDITION' } }), { status: 409 });
        }
        const parsed = edgeAuth.parseFirestoreDoc({ fields: rawBody.fields || {} }) || {};
        const maskPaths = u.searchParams.getAll('updateMask.fieldPaths');
        let nextData;
        if (maskPaths.length && prev) {
          nextData = { ...prev.data };
          for (const fp of maskPaths) {
            if (Object.prototype.hasOwnProperty.call(parsed, fp)) nextData[fp] = parsed[fp];
          }
        } else {
          nextData = parsed;
        }
        setDoc(rel, nextData);
        return new Response(JSON.stringify(toFsDocPayload(rel, docs.get(rel))), { status: 200 });
      }
    }

    return new Response('{}', { status: 404 });
  }

  return {
    docs,
    idpUsers,
    sheetPuts,
    patchLog,
    hooks,
    get conflictCount() { return conflictCount; },
    setDoc,
    getDoc,
    fetcher
  };
}

test('INV-1: Multi-Staff (>=6) x Multi-CTV (>=6) auth matrix, times160120 instant unlock, MAIHAIDANG hard-block, Orphan CTV 503 retry & immutable referredBy*', async () => {
  const edgeAuth = await import(__pUrl('functions', '_lib', 'edgeAuth.js'));
  const loginMod = await import(__pUrl('functions', 'api', 'ctv-login.js'));
  const otpMod = await import(__pUrl('functions', 'api', 'ctv-otp.js'));
  const regMod = await import(__pUrl('functions', 'api', 'ctv-register.js'));
  const syncMod = await import(__pUrl('functions', 'api', 'sync-claims.js'));
  const refreshMod = await import(__pUrl('functions', 'api', 'ctv-refresh.js'));
  const ledgerMod = await import(__pUrl('functions', 'api', 'loyalty-ledger.js'));

  edgeAuth.clearEdgeAuthCachesForTest();
  otpMod.clearOtpRamCacheForTest();

  const { pem, pubJwk, kid } = makeTestRsaKeyPair('kid-inv1');
  const platform = createMockGooglePlatform({ edgeAuth, pubJwk });
  const kv = makeMockKv();
  const env = {
    TT_SEC_KV: kv,
    FB_PROJECT_ID: 'timestravelctv',
    FB_WEB_API_KEY: 'mock-web-api-key',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'inv1-session-secret-key-2026',
    OTP_HMAC_SECRET: 'inv1-otp-secret-key-2026',
    TURNSTILE_SECRET_KEY: 'ts-secret',
    CTV_VAULT_KEY: 'vault_v68_inv1',
    GAS_WEB_APP_URL: 'https://script.google.com/macros/s/AKfycbInv1/exec',
    CTV_CODES_JSON: JSON.stringify({
      epoch: 3,
      codes: {
        MAIHAIDANG: { group: 'legacy', status: 'active' },
        TT2026: { group: 'general', status: 'active' }
      }
    })
  };

  // Seed >= 6 staff records in Firestore (OP, CEO, SALES08, BOOKTIM, departed DDOMICE, no-email Ngô Thị Minh)
  platform.setDoc('portal_staff_codes/OP', { code: 'OP', email: 'op@timestravel.vn', name: 'Nguyễn Thị Ngọc Bích', role: 'OP', active: true });
  platform.setDoc('portal_staff_codes/CEO', { code: 'CEO', email: 'ceo@timestravel.vn', name: 'Phạm Quang Huy', role: 'CEO', active: true });
  platform.setDoc('portal_staff_codes/SALES08', { code: 'SALES08', email: 'sales08@timestravel.vn', name: 'Nguyễn Thị Hồng Hoa (Ngọc Hoa)', role: 'sales', active: true });
  platform.setDoc('portal_staff_codes/BOOKTIM', { code: 'BOOKTIM', email: 'book.timestravel@gmail.com', name: 'Mai Khánh Linh', role: 'super_admin', active: true });
  platform.setDoc('portal_staff_codes/DDOMICE', { code: 'DDOMICE', email: 'ddomicehn@timestravel.vn', name: 'Đặng Thị Xuân', role: 'sales', active: false, departed: true });
  platform.setDoc('portal_admins/sales10@timestravel.vn', { email: 'sales10@timestravel.vn', name: 'Nguyễn Minh Thắng', staffRole: 'sales', active: true });
  // Ngô Thị Minh has no email/staffCode -> verifying deriveStaffCodeFromEmail('') === ''
  assert.equal(edgeAuth.deriveStaffCodeFromEmail(''), '');
  assert.equal(edgeAuth.deriveStaffCodeFromEmail('book.timestravel@gmail.com'), 'BOOKTIM');
  assert.equal(edgeAuth.deriveLegacyStaffCode8FromEmail('book.timestravel@gmail.com'), 'BOOKTIME');

  // CTV 1: current quick access code in mixed cases unlocks immediately (uid: ctv_code_quick, group: quick, isQuickCode: true)
  const activeQuick = edgeAuth.DEFAULT_QUICK_ACCESS_CODE;
  for (const variant of [activeQuick, activeQuick.toLowerCase(), 'TiMeStRaVeL2027']) {
    const res = await loginMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ctv-login', {
        method: 'POST',
        headers: { 'CF-Connecting-IP': '198.51.100.10', 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: variant, turnstileToken: 'ts-valid-token-1234' })
      }),
      env,
      fetcher: platform.fetcher
    });
    assert.equal(res.status, 200, `${variant} must unlock immediately`);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.group, 'quick');
    assert.equal(data.uid, 'ctv_code_quick');
    assert.equal(data.isQuickCode, true);
    assert.ok(res.headers.get('Set-Cookie')?.includes('tt_ctv_sess='));
  }

  // CTV 2: MAIHAIDANG is always rejected (401 -> 429 on 5th strike) even when active in CTV_CODES_JSON
  for (let i = 1; i <= 5; i++) {
    const res = await loginMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ctv-login', {
        method: 'POST',
        headers: { 'CF-Connecting-IP': '198.51.100.99', 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: 'MAIHAIDANG', turnstileToken: 'ts-valid-token-1234' })
      }),
      env,
      fetcher: platform.fetcher
    });
    assert.equal(res.status, i < 5 ? 401 : 429);
  }

  // Helper to complete OTP send + verify
  async function getOtpProof({ email, phone, fullName, staffCode }) {
    const sendRes = await otpMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
        method: 'POST',
        body: JSON.stringify({ action: 'send', email, phone, fullName, staffCode, channel: 'email', turnstileToken: 'ts-valid-token-1234' })
      }),
      env,
      fetcher: platform.fetcher,
      _testFixedOtp: '246810'
    });
    const sendJson = await sendRes.json();
    if (!sendRes.ok) return { sendStatus: sendRes.status, sendJson };
    const verRes = await otpMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
        method: 'POST',
        body: JSON.stringify({ action: 'verify', email, phone, otpCode: '246810', otpChallengeToken: sendJson.otpChallengeToken })
      }),
      env,
      fetcher: platform.fetcher
    });
    const verJson = await verRes.json();
    return { sendStatus: sendRes.status, sendJson, verStatus: verRes.status, verJson };
  }

  // CTV 3: Mixed-case valid staffCode 'sAles08' + legacy short 'op' -> 'NGOCBIC' + 'CEO' -> 'PHAMHUY' + 'BOOKTIME' -> 'BOOKTIM'
  const validStaffCases = [
    { uid: 'ctv_u_sales08', email: 'ctv.sales08@example.com', phone: '0911000001', code: 'sAles08', expectedCode: 'SALES08', expectedSales: 'sales08@timestravel.vn' },
    { uid: 'ctv_u_op', email: 'ctv.op@example.com', phone: '0911000002', code: 'op', expectedCode: 'NGOCBIC', expectedSales: 'op@timestravel.vn' },
    { uid: 'ctv_u_ceo', email: 'ctv.ceo@example.com', phone: '0911000003', code: 'CEO', expectedCode: 'PHAMHUY', expectedSales: 'ceo@timestravel.vn' },
    { uid: 'ctv_u_booktim', email: 'ctv.booktim@example.com', phone: '0911000004', code: 'BOOKTIME', expectedCode: 'BOOKTIM', expectedSales: 'book.timestravel@gmail.com' }
  ];

  for (const tc of validStaffCases) {
    const otp = await getOtpProof({ email: tc.email, phone: tc.phone, fullName: `CTV ${tc.expectedCode}`, staffCode: tc.code });
    assert.equal(otp.sendStatus, 200);
    assert.equal(otp.verStatus, 200);
    const idToken = await mintSignedIdToken(edgeAuth, pem, kid, { uid: tc.uid, email: tc.email });
    const regRes = await regMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ctv-register', {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: `CTV ${tc.expectedCode}`,
          phone: tc.phone,
          staffCode: tc.code,
          otpProofToken: otp.verJson.otpProofToken
        })
      }),
      env,
      fetcher: platform.fetcher
    });
    assert.equal(regRes.status, 200);
    const regJson = await regRes.json();
    assert.equal(regJson.approvalStatus, 'APPROVED');
    assert.equal(regJson.ctvApproved, true);
    assert.equal(regJson.referredBySalesCode, tc.expectedCode);
    assert.equal(regJson.referredBySalesEmail, tc.expectedSales);
    assert.equal(regJson.assignedSalesEmail, tc.expectedSales);
    assert.ok(regRes.headers.get('Set-Cookie')?.includes('tt_ctv_sess='));
    assert.ok(regRes.headers.get('Set-Cookie')?.includes('Max-Age=7776000'));

    // Verify portal_ctv_rewards initialized at 0 pts, SILVER
    const rw = platform.getDoc(`portal_ctv_rewards/${tc.uid}`);
    assert.equal(rw.usablePoints, 0);
    assert.equal(rw.tierKey, 'SILVER');

    // Verify portal_sales_rewards/sales_act_{uid} created with PENDING_CONFIG & amountVnd: 0
    const actSr = platform.getDoc(`portal_sales_rewards/sales_act_${tc.uid}`);
    assert.equal(actSr.amountVnd, 0);
    assert.equal(actSr.configured, false);
    assert.equal(actSr.status, 'PENDING_CONFIG');
    assert.equal(actSr.referredBySalesEmail, tc.expectedSales);
  }

  // CTV 4: Empty staffCode -> NO_STAFF_CODE -> PENDING_APPROVAL + clears old cookie (Max-Age=0)
  const emptyOtp = await getOtpProof({ email: 'ctv.empty@example.com', phone: '0911000005', fullName: 'CTV Empty', staffCode: '' });
  assert.equal(emptyOtp.sendStatus, 200);
  assert.equal(emptyOtp.sendJson.staffCodeKind, 'NO_STAFF_CODE');
  const emptyTok = await mintSignedIdToken(edgeAuth, pem, kid, { uid: 'ctv_u_empty', email: 'ctv.empty@example.com' });
  const emptyRegRes = await regMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-register', {
      method: 'POST',
      headers: { Authorization: `Bearer ${emptyTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ fullName: 'CTV Empty', phone: '0911000005', staffCode: '', otpProofToken: emptyOtp.verJson.otpProofToken })
    }),
    env,
    fetcher: platform.fetcher
  });
  assert.equal(emptyRegRes.status, 200);
  const emptyRegJson = await emptyRegRes.json();
  assert.equal(emptyRegJson.approvalStatus, 'PENDING_APPROVAL');
  assert.equal(emptyRegJson.ctvApproved, false);
  assert.ok(emptyRegRes.headers.get('Set-Cookie')?.includes('Max-Age=0'), 'PENDING_APPROVAL must clear stale tt_ctv_sess cookie');

  // CTV 5: Invalid staffCode & departed DDOMICE/DDOMICEH -> 400 INVALID_STAFF_CODE on BOTH ctv-otp and ctv-register
  for (const badCode of ['DDOMICE', 'ddomice', 'DDOMICEH', 'ddomiceh', 'INVALID99', 'X']) {
    const otpBad = await getOtpProof({ email: 'ctv.bad@example.com', phone: '0911000006', fullName: 'CTV Bad', staffCode: badCode });
    assert.equal(otpBad.sendStatus, 400, `ctv-otp must reject ${badCode} with 400`);
    assert.equal(otpBad.sendJson.error, 'INVALID_STAFF_CODE');
  }
  const badRegRes = await regMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-register', {
      method: 'POST',
      headers: { Authorization: `Bearer ${emptyTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ fullName: 'CTV Bad', phone: '0911000005', staffCode: 'DDOMICE', otpProofToken: emptyOtp.verJson.otpProofToken })
    }),
    env,
    fetcher: platform.fetcher
  });
  assert.equal(badRegRes.status, 400);
  assert.equal((await badRegRes.json()).error, 'INVALID_STAFF_CODE');

  // CTV 6: Orphan CTV 503 retry -> attempt 1 fails on claims update (503) after writing account;
  // attempt 2 retries with DIFFERENT staffCode 'OP' -> MUST preserve original referredBySalesCode 'SALES08'!
  const orphanOtp = await getOtpProof({ email: 'ctv.orphan@example.com', phone: '0911000007', fullName: 'CTV Orphan', staffCode: 'SALES08' });
  const orphanTok = await mintSignedIdToken(edgeAuth, pem, kid, { uid: 'ctv_u_orphan', email: 'ctv.orphan@example.com' });
  let failClaimsOnce = true;
  platform.hooks.beforeClaimsUpdate = async () => {
    if (failClaimsOnce) {
      failClaimsOnce = false;
      return new Response('{}', { status: 503 });
    }
    return null;
  };
  const orphanRes1 = await regMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-register', {
      method: 'POST',
      headers: { Authorization: `Bearer ${orphanTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ fullName: 'CTV Orphan', phone: '0911000007', staffCode: 'SALES08', otpProofToken: orphanOtp.verJson.otpProofToken })
    }),
    env,
    fetcher: platform.fetcher
  });
  assert.equal(orphanRes1.status, 503);

  const orphanRes2 = await regMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-register', {
      method: 'POST',
      headers: { Authorization: `Bearer ${orphanTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ fullName: 'CTV Orphan', phone: '0911000007', staffCode: 'OP', otpProofToken: orphanOtp.verJson.otpProofToken })
    }),
    env,
    fetcher: platform.fetcher
  });
  assert.equal(orphanRes2.status, 200);
  const orphanJson2 = await orphanRes2.json();
  assert.equal(orphanJson2.idempotentRetry, true);
  assert.equal(orphanJson2.referredBySalesCode, 'SALES08', 'Idempotent retry MUST NEVER overwrite original referredBySalesCode');
  assert.equal(orphanJson2.referredBySalesEmail, 'sales08@timestravel.vn');

  // Verify sync-claims & ctv-refresh include staffCode and roleplay tab emits 0 Set-Cookie
  const syncRes = await syncMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/sync-claims', {
      method: 'POST',
      headers: { Authorization: `Bearer ${orphanTok}` }
    }),
    env,
    fetcher: platform.fetcher
  });
  assert.equal(syncRes.status, 200);
  const syncJson = await syncRes.json();
  assert.equal(syncJson.claims.staffCode, 'SALES08');
  const setCookieHdr = syncRes.headers.get('Set-Cookie');
  assert.ok(setCookieHdr?.includes('tt_ctv_sess='));

  const refreshRes = await refreshMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-refresh', {
      method: 'POST',
      headers: { Cookie: setCookieHdr.split(';')[0] }
    }),
    env,
    fetcher: platform.fetcher
  });
  assert.equal(refreshRes.status, 200);
  const refreshJson = await refreshRes.json();
  assert.equal(refreshJson.staffCode, 'SALES08');

  // Reassign CTV assignedSalesEmail while keeping referredBySalesEmail immutable
  const superTok = await mintSignedIdToken(edgeAuth, pem, kid, { uid: 'super_1', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });
  const reassRes = await ledgerMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/loyalty-ledger', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'reassign_ctv_sales',
        uid: 'ctv_u_orphan',
        assignedSalesEmail: 'sales10@timestravel.vn',
        assignedSalesName: 'Nguyễn Minh Thắng',
        assignedSalesCode: 'SALES10'
      })
    }),
    env,
    fetcher: platform.fetcher
  });
  assert.equal(reassRes.status, 200);
  const updatedOrphan = platform.getDoc('portal_ctv_accounts/ctv_u_orphan');
  assert.equal(updatedOrphan.assignedSalesEmail, 'sales10@timestravel.vn');
  assert.equal(updatedOrphan.referredBySalesEmail, 'sales08@timestravel.vn', 'reassign MUST preserve referredBySalesEmail');
});

test('INV-2: ACID loyalty ledger (1 pt/room-night, >=15 orders, Promise.all 10x concurrent stress, REVERSAL + pointDebt + offset, RBAC & Sales milestones)', async () => {
  const edgeAuth = await import(__pUrl('functions', '_lib', 'edgeAuth.js'));
  const ledgerMod = await import(__pUrl('functions', 'api', 'loyalty-ledger.js'));
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = makeTestRsaKeyPair('kid-inv2');
  const platform = createMockGooglePlatform({ edgeAuth, pubJwk });
  const env = {
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'inv2-secret-key'
  };

  const superTok = await mintSignedIdToken(edgeAuth, pem, kid, { uid: 'super_1', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });
  const salesTok = await mintSignedIdToken(edgeAuth, pem, kid, { uid: 'sales_1', email: 'sales08@timestravel.vn', role: 'sales' });
  const acctTok = await mintSignedIdToken(edgeAuth, pem, kid, { uid: 'acct_1', email: 'dieuhanh.timestravel@gmail.com', role: 'admin' });
  const ctvTok = await mintSignedIdToken(edgeAuth, pem, kid, { uid: 'ctv_stress', email: 'ctv.stress@example.com', role: 'ctv' });

  platform.setDoc('portal_admins/sales08@timestravel.vn', { email: 'sales08@timestravel.vn', staffRole: 'sales', active: true });
  platform.setDoc('portal_admins/dieuhanh.timestravel@gmail.com', { email: 'dieuhanh.timestravel@gmail.com', staffRole: 'accountant', active: true, canReconcileOrders: true });

  // CTV referred by sales08, reassigned to sales10
  platform.setDoc('portal_ctv_accounts/ctv_stress', {
    uid: 'ctv_stress',
    email: 'ctv.stress@example.com',
    fullName: 'CTV Stress Test',
    approvalStatus: 'APPROVED',
    referredBySalesCode: 'SALES08',
    referredBySalesEmail: 'sales08@timestravel.vn',
    referredBySalesName: 'Nguyễn Thị Hồng Hoa',
    assignedSalesEmail: 'sales10@timestravel.vn',
    assignedSalesName: 'Nguyễn Minh Thắng'
  });

  // 1. Seed 15 diverse orders totaling 98 room-nights (to put CTV right at 98 pts before 10x concurrent stress!)
  const roomNightMatrix = [
    [1, 1], [2, 3], [4, 5], [2, 2], [3, 3], // 1 + 6 + 20 + 4 + 9 = 40
    [1, 5], [2, 4], [3, 2], [2, 3], [1, 4], // 5 + 8 + 6 + 6 + 4 = 29 (69)
    [2, 3], [3, 2], [1, 5], [2, 4], [2, 2]  // 6 + 6 + 5 + 8 + 4 = 29 (98!)
  ];
  assert.equal(roomNightMatrix.length, 15);
  assert.equal(roomNightMatrix.reduce((s, [r, n]) => s + r * n, 0), 98);

  const callLedger = (token, payload) => ledgerMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/loyalty-ledger', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),
    env,
    fetcher: platform.fetcher,
    _txRetryDelayMs: 5
  });

  for (let i = 0; i < roomNightMatrix.length; i++) {
    const [roomsCount, nightsCount] = roomNightMatrix[i];
    const orderId = `ord_seed_${i + 1}`;
    platform.setDoc(`portal_orders/${orderId}`, {
      orderId,
      orderCode: `TT-S${String(i + 1).padStart(2, '0')}`,
      ctvUid: 'ctv_stress',
      ctvEmail: 'ctv.stress@example.com',
      assignedSalesEmail: 'sales10@timestravel.vn',
      assignedSalesName: 'Nguyễn Minh Thắng',
      referredBySalesEmail: 'sales08@timestravel.vn',
      roomsCount,
      nightsCount,
      revenueVnd: roomsCount * nightsCount * 2_000_000,
      status: 'Mới nhận',
      paymentReconciled: false
    });
    const res = await callLedger(acctTok, { action: 'reconcile_and_credit', orderId });
    assert.equal(res.status, 200);
    const j = await res.json();
    assert.equal(j.earnedPoints, roomsCount * nightsCount);
  }

  // Verify CTV sits at exactly 98 points (SILVER) and 3-milestone separation (sales_first -> sales08, sales_ord -> sales10)
  const rw98 = platform.getDoc('portal_ctv_rewards/ctv_stress');
  assert.equal(rw98.usablePoints, 98);
  assert.equal(rw98.tierPoints, 98);
  assert.equal(rw98.tierKey, 'SILVER');
  assert.equal(platform.getDoc('portal_sales_rewards/sales_first_ctv_stress').beneficiarySalesEmail, 'sales08@timestravel.vn');
  assert.equal(platform.getDoc('portal_sales_rewards/sales_ord_ord_seed_1').beneficiarySalesEmail, 'sales10@timestravel.vn');
  assert.equal(platform.getDoc('portal_sales_rewards/sales_ord_ord_seed_1').status, 'PENDING_CONFIG');

  // 2. RBAC checks: Sales cannot reconcile (403); Accountant cannot self-reconcile own order (403); unconfigured reward cannot be approved (400)
  platform.setDoc('portal_orders/ord_self', {
    orderId: 'ord_self',
    ctvUid: 'ctv_stress',
    assignedSalesEmail: 'dieuhanh.timestravel@gmail.com',
    roomsCount: 1,
    nightsCount: 2,
    status: 'Mới nhận',
    paymentReconciled: false
  });
  assert.equal((await callLedger(salesTok, { action: 'reconcile_and_credit', orderId: 'ord_self' })).status, 403);
  const selfRes = await callLedger(acctTok, { action: 'reconcile_and_credit', orderId: 'ord_self' });
  assert.equal(selfRes.status, 403);
  assert.equal((await selfRes.json()).error, 'SELF_RECONCILE_FORBIDDEN');

  const unconfApproveRes = await callLedger(superTok, { action: 'approve_sales_reward', rewardId: 'sales_ord_ord_seed_1' });
  assert.equal(unconfApproveRes.status, 400);
  assert.equal((await unconfApproveRes.json()).error, 'SALES_REWARD_NOT_CONFIGURED');

  // Configure loyalty milestones then verify subsequent reward can be approved
  const cfgRes = await callLedger(superTok, {
    action: 'save_loyalty_config',
    config: {
      pointsPerRoomNight: 1,
      pointValueVnd: 1000,
      tiers: [
        { key: 'SILVER', label: 'Hạng Bạc', minPoints: 0 },
        { key: 'GOLD', label: 'Hạng Vàng', minPoints: 100 },
        { key: 'DIAMOND', label: 'Hạng Kim cương', minPoints: 500 }
      ],
      salesMilestones: {
        ctv_activated: { amountVnd: 50000, configured: true },
        first_completed_order: { amountVnd: 100000, configured: true },
        subsequent_completed_order: { amountVnd: 30000, configured: true }
      }
    }
  });
  assert.equal(cfgRes.status, 200);

  // 3. Promise.all 10x CONCURRENT STRESS: 5x ord_A (3 nights) + 5x ord_B (2 nights) from 98 pts -> MUST land at EXACTLY 103 pts, GOLD, 2 ledger docs!
  platform.setDoc('portal_orders/ord_A', {
    orderId: 'ord_A', orderCode: 'TT-CONC-A', ctvUid: 'ctv_stress', ctvEmail: 'ctv.stress@example.com',
    assignedSalesEmail: 'sales10@timestravel.vn', roomsCount: 1, nightsCount: 3, status: 'Mới nhận', paymentReconciled: false
  });
  platform.setDoc('portal_orders/ord_B', {
    orderId: 'ord_B', orderCode: 'TT-CONC-B', ctvUid: 'ctv_stress', ctvEmail: 'ctv.stress@example.com',
    assignedSalesEmail: 'sales10@timestravel.vn', roomsCount: 1, nightsCount: 2, status: 'Mới nhận', paymentReconciled: false
  });

  const concurrentCalls = [
    ...Array.from({ length: 5 }, () => callLedger(superTok, { action: 'reconcile_and_credit', orderId: 'ord_A' })),
    ...Array.from({ length: 5 }, () => callLedger(superTok, { action: 'reconcile_and_credit', orderId: 'ord_B' }))
  ];
  const concResults = await Promise.all(concurrentCalls);
  for (const r of concResults) {
    assert.equal(r.status, 200, 'Every concurrent request must cleanly commit or return idempotent 200');
  }
  assert.ok(platform.conflictCount > 0, 'Real 409 ABORTED contention must have occurred and been retried cleanly');

  const rw103 = platform.getDoc('portal_ctv_rewards/ctv_stress');
  assert.equal(rw103.usablePoints, 103, '98 + 3 + 2 must equal EXACTLY 103 with 0 double credit');
  assert.equal(rw103.tierPoints, 103);
  assert.equal(rw103.tierKey, 'GOLD', '103 points must upgrade tier to GOLD');
  assert.ok(platform.getDoc('portal_loyalty_ledger/ctv_ord_ord_A'));
  assert.ok(platform.getDoc('portal_loyalty_ledger/ctv_ord_ord_B'));
  // Both notifications + tier upgrade notification preserved (0 lost notifications!)
  const notifIds = rw103.recentNotifications.map((n) => n.id);
  assert.ok(notifIds.includes('ntf_credit_ord_A'));
  assert.ok(notifIds.includes('ntf_credit_ord_B'));
  assert.ok(notifIds.some((id) => id.startsWith('ntf_tier_GOLD_')));

  // Now approve configured sales_ord_ord_A reward -> 200 APPROVED!
  const apprConfigured = await callLedger(superTok, { action: 'approve_sales_reward', rewardId: 'sales_ord_ord_A' });
  assert.equal(apprConfigured.status, 200);
  assert.equal((await apprConfigured.json()).reward.status, 'APPROVED');

  // 4. O(1) mark_notifications_read({ all: true }) -> exactly 1 PATCH write updating notificationsReadBeforeIso
  const patchCountBefore = platform.patchLog.length;
  const markRes = await callLedger(ctvTok, { action: 'mark_notifications_read', all: true });
  assert.equal(markRes.status, 200);
  assert.equal(platform.patchLog.length - patchCountBefore, 1, 'mark_notifications_read(all:true) must use exactly 1 O(1) write');
  const hdrAfterMark = await (await callLedger(ctvTok, { action: 'ctv_header_summary' })).json();
  assert.equal(hdrAfterMark.unreadCount, 0);

  // 5. REVERSAL exceeding usablePoints -> usablePoints >= 0 + pointDebt > 0 + instant tier downgrade + auto-offset on next order!
  // Simulate CTV spent 100 usable points (leaving usablePoints = 3, tierPoints = 103 GOLD), then reverse ord_seed_3 (20 pts)!
  const curRw = platform.getDoc('portal_ctv_rewards/ctv_stress');
  platform.setDoc('portal_ctv_rewards/ctv_stress', { ...curRw, usablePoints: 3 });

  const revRes = await callLedger(superTok, { action: 'reverse_order_loyalty', orderId: 'ord_seed_3', reason: 'Khách hủy phòng' });
  assert.equal(revRes.status, 200);
  const revJson = await revRes.json();
  assert.equal(revJson.reversedPoints, 20);
  assert.equal(revJson.shortfall, 17);
  assert.equal(revJson.summary.usablePoints, 0, 'usablePoints must NEVER go negative');
  assert.equal(revJson.summary.pointDebt, 17, 'shortfall 17 must become pointDebt');
  assert.equal(revJson.summary.tierPoints, 83);
  assert.equal(revJson.summary.tierKey, 'SILVER', 'Instant tier downgrade from GOLD (103) to SILVER (83)');

  // Duplicate reversal blocked (409 ALREADY_REVERSED)
  const dupRev = await callLedger(superTok, { action: 'reverse_order_loyalty', orderId: 'ord_seed_3' });
  assert.equal(dupRev.status, 409);
  assert.equal((await dupRev.json()).error, 'ALREADY_REVERSED');

  // Next order (25 room-nights) auto-offsets 17 pointDebt -> usablePoints = 8, pointDebt = 0, tierPoints = 108 (GOLD)!
  platform.setDoc('portal_orders/ord_offset_1', {
    orderId: 'ord_offset_1', orderCode: 'TT-OFF-1', ctvUid: 'ctv_stress', ctvEmail: 'ctv.stress@example.com',
    assignedSalesEmail: 'sales10@timestravel.vn', roomsCount: 5, nightsCount: 5, status: 'Mới nhận', paymentReconciled: false
  });
  const offRes = await callLedger(superTok, { action: 'reconcile_and_credit', orderId: 'ord_offset_1' });
  assert.equal(offRes.status, 200);
  const offJson = await offRes.json();
  assert.equal(offJson.earnedPoints, 25);
  assert.equal(offJson.debtOffset, 17);
  assert.equal(offJson.usableDelta, 8);
  assert.equal(offJson.summary.usablePoints, 8);
  assert.equal(offJson.summary.pointDebt, 0);
  assert.equal(offJson.summary.tierPoints, 108);
  assert.equal(offJson.summary.tierKey, 'GOLD');
});

test('INV-3 & INV-4: CTVAdmin Roleplay isolation (0 Set-Cookie, excluded from real revenue & export) + ctv-export blocks FORBIDDEN_PRICE_SHEET_ID & OWASP Formula Injection (RAW)', async () => {
  const edgeAuth = await import(__pUrl('functions', '_lib', 'edgeAuth.js'));
  const ledgerMod = await import(__pUrl('functions', 'api', 'loyalty-ledger.js'));
  const syncMod = await import(__pUrl('functions', 'api', 'sync-claims.js'));
  const exportMod = await import(__pUrl('functions', 'api', 'ctv-export.js'));
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = makeTestRsaKeyPair('kid-inv34');
  const platform = createMockGooglePlatform({ edgeAuth, pubJwk });
  const env = {
    FB_PROJECT_ID: 'timestravelctv',
    FB_WEB_API_KEY: 'mock-web-api-key',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'inv34-secret-key',
    CTV_VAULT_KEY: 'vault_v68_34'
  };

  const superTok = await mintSignedIdToken(edgeAuth, pem, kid, { uid: 'super_1', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });
  const salesTok = await mintSignedIdToken(edgeAuth, pem, kid, { uid: 'sales_1', email: 'sales08@timestravel.vn', role: 'sales' });

  // 1. Non-SuperAdmin blocked from provisioning CTVAdmin & exporting CTV sheet
  const deniedRp = await ledgerMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/loyalty-ledger', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'provision_roleplay_ctvadmin' })
    }),
    env,
    fetcher: platform.fetcher
  });
  assert.equal(deniedRp.status, 403);

  const deniedExp = await exportMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-export', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    }),
    env,
    fetcher: platform.fetcher
  });
  assert.equal(deniedExp.status, 403);

  // 2. SuperAdmin provisions CTVAdmin -> real IdentityToolkit upsert + 0 Set-Cookie headers!
  const rpRes = await ledgerMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/loyalty-ledger', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'roleplay_ctv_admin' })
    }),
    env,
    fetcher: platform.fetcher
  });
  assert.equal(rpRes.status, 200);
  assert.equal(rpRes.headers.get('Set-Cookie'), null, 'Roleplay provisioning MUST emit 0 Set-Cookie headers');
  const rpJson = await rpRes.json();
  assert.equal(rpJson.uid, 'ctv_roleplay_admin');
  assert.equal(rpJson.email, 'ctvadmin@timestravel.vn');
  assert.equal(rpJson.isTestCtvAdmin, true);
  assert.equal(rpJson.staffCode, 'BOOKTIM');
  assert.ok(rpJson.customToken && rpJson.rpNonce);
  assert.ok(platform.idpUsers.has('ctv_roleplay_admin'), 'IdentityToolkit real user must be upserted');

  // sync-claims from Roleplay Tab (X-Roleplay-Tab: 1 or body.roleplay: true) MUST emit 0 Set-Cookie headers!
  const rpIdTok = await mintSignedIdToken(edgeAuth, pem, kid, { uid: 'ctv_roleplay_admin', email: 'ctvadmin@timestravel.vn', role: 'ctv' });
  const rpSyncRes = await syncMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/sync-claims', {
      method: 'POST',
      headers: { Authorization: `Bearer ${rpIdTok}`, 'X-Roleplay-Tab': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ roleplay: true })
    }),
    env,
    fetcher: platform.fetcher
  });
  assert.equal(rpSyncRes.status, 200);
  assert.equal(rpSyncRes.headers.get('Set-Cookie'), null, 'sync-claims in roleplay tab MUST emit 0 Set-Cookie headers');

  // 3. Seed 1 real CTV (with OWASP formula injection payloads in name/area!) + 1 real order + 1 CTVAdmin test order
  platform.setDoc('portal_ctv_accounts/ctv_real_1', {
    uid: 'ctv_real_1',
    email: 'realctv@example.com',
    fullName: '=HYPERLINK("http://evil.test","Click")',
    phone: '0969.024.222',
    area: '+1+cmd|\'/C calc\'!A0',
    approvalStatus: 'APPROVED',
    referredBySalesCode: '-2+3',
    referredBySalesEmail: '@SUM(A1:A9)',
    assignedSalesEmail: 'sales08@timestravel.vn',
    createdAt: '2026-12-01T00:00:00.000Z'
  });
  platform.setDoc('portal_orders/ord_real_1', {
    orderId: 'ord_real_1', ctvUid: 'ctv_real_1', ctvEmail: 'realctv@example.com',
    roomsCount: 2, nightsCount: 3, revenueVnd: 12_000_000, status: 'Mới nhận', paymentReconciled: false
  });
  platform.setDoc('portal_orders/ord_rp_1', {
    orderId: 'ord_rp_1', ctvUid: 'ctv_roleplay_admin', ctvEmail: 'ctvadmin@timestravel.vn',
    isTestCtvAdmin: true, roomsCount: 3, nightsCount: 4, revenueVnd: 99_000_000, status: 'Mới nhận', paymentReconciled: false
  });

  // Credit both orders (and repeat ord_rp_1 to verify 1-time idempotent credit)
  await ledgerMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/loyalty-ledger', {
      method: 'POST', headers: { Authorization: `Bearer ${superTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'reconcile_and_credit', orderId: 'ord_real_1' })
    }),
    env, fetcher: platform.fetcher, _txRetryDelayMs: 1
  });
  for (let i = 0; i < 2; i++) {
    await ledgerMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/loyalty-ledger', {
        method: 'POST', headers: { Authorization: `Bearer ${superTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reconcile_and_credit', orderId: 'ord_rp_1' })
      }),
      env, fetcher: platform.fetcher, _txRetryDelayMs: 1
    });
  }
  assert.equal(platform.getDoc('portal_ctv_rewards/ctv_roleplay_admin').usablePoints, 12, 'CTVAdmin order must credit 3x4=12 pts exactly once');

  // Verify admin_overview EXCLUDES CTVAdmin by default, and includes when includeRoleplayTest: true
  const ovDefault = await (await ledgerMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/loyalty-ledger', {
      method: 'POST', headers: { Authorization: `Bearer ${superTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'admin_overview' })
    }),
    env, fetcher: platform.fetcher
  })).json();
  assert.equal(ovDefault.totals.totalRevenueVnd, 12_000_000, 'Real revenue MUST exclude CTVAdmin 99M test order');
  assert.equal(ovDefault.totals.totalUsablePoints, 6);
  assert.ok(ovDefault.excludedRoleplayCount >= 3);

  const ovWithTest = await (await ledgerMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/loyalty-ledger', {
      method: 'POST', headers: { Authorization: `Bearer ${superTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'admin_overview', includeRoleplayTest: true })
    }),
    env, fetcher: platform.fetcher
  })).json();
  assert.equal(ovWithTest.totals.totalRevenueVnd, 111_000_000);
  assert.equal(ovWithTest.totals.totalUsablePoints, 18);

  // 4. INV-4: POST /api/ctv-export MUST block BÁO GIÁ TOÀN QUỐC by raw ID, full URL, AND SHA-256 hash (403 FORBIDDEN_TARGET_SHEET, 0 Sheets calls)
  const forbiddenHash = await edgeAuth.sha256HexEdge(edgeAuth.FORBIDDEN_PRICE_SHEET_ID);
  for (const badTarget of [
    edgeAuth.FORBIDDEN_PRICE_SHEET_ID,
    `https://docs.google.com/spreadsheets/d/${edgeAuth.FORBIDDEN_PRICE_SHEET_ID}/edit#gid=0`,
    forbiddenHash
  ]) {
    const blockedRes = await exportMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ctv-export', {
        method: 'POST',
        headers: { Authorization: `Bearer ${superTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetSheetId: badTarget })
      }),
      env,
      fetcher: platform.fetcher
    });
    assert.equal(blockedRes.status, 403);
    assert.equal((await blockedRes.json()).error, 'FORBIDDEN_TARGET_SHEET');
  }
  assert.equal(platform.sheetPuts.length, 0, 'Forbidden target sheet must make 0 Google Sheets API calls');

  // 5. Safe internal sheet export: excludes CTVAdmin, sanitizes = + - @ formula injection, masks phone, uses valueInputOption=RAW, returns CSV
  const okExpRes = await exportMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-export', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetSheetId: '1InternalSuperAdminCtvSheet2026Safe' })
    }),
    env,
    fetcher: platform.fetcher
  });
  assert.equal(okExpRes.status, 200);
  const okExpJson = await okExpRes.json();
  assert.equal(okExpJson.exported, 1, 'CTVAdmin must be filtered out of export');
  assert.equal(okExpJson.excludedTestCount, 1);
  assert.equal(okExpJson.sheetSynced, true);
  assert.equal(okExpJson.valueInputOption, 'RAW');
  assert.equal(platform.sheetPuts.length, 1);
  assert.ok(platform.sheetPuts[0].url.includes('valueInputOption=RAW'), 'Sheets v4 call MUST use valueInputOption=RAW');
  const exportedRow = platform.sheetPuts[0].body.values[1];
  assert.equal(exportedRow[1].startsWith("'="), true, 'Formula = must be prefixed with single quote');
  assert.equal(exportedRow[3], '096***4222', 'Phone must be masked');
  assert.equal(exportedRow[4].startsWith("'+"), true, 'Formula + must be prefixed with single quote');
  assert.equal(exportedRow[6].startsWith("'-"), true, 'Formula - must be prefixed with single quote');
  assert.equal(exportedRow[7].startsWith("'@"), true, 'Formula @ must be prefixed with single quote');
  assert.ok(okExpJson.csv.includes('096***4222'));
  assert.equal(okExpJson.csv.includes('ctvadmin@timestravel.vn'), false);

  // Also works without CTV_INTERNAL_SHEET_ID configured (returns CSV immediately for SuperAdmin download)
  const csvOnlyRes = await exportMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-export', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    }),
    env,
    fetcher: platform.fetcher
  });
  assert.equal(csvOnlyRes.status, 200);
  const csvOnlyJson = await csvOnlyRes.json();
  assert.equal(csvOnlyJson.sheetConfigured, false);
  assert.equal(csvOnlyJson.sheetSynced, false);
  assert.ok(csvOnlyJson.csv.length > 50);
});

test('INV-5: POST /api/hotel-media Auto-Spillover Slimming (920 KB design, 3/10 500 failures preserved 100%), CAS retry, mediaRev & catalog-edge 6-field whitelist + bypassRead', async () => {
  const edgeAuth = await import(__pUrl('functions', '_lib', 'edgeAuth.js'));
  const mediaMod = await import(__pUrl('functions', 'api', 'hotel-media.js'));
  const edgeMod = await import(__pUrl('functions', 'api', 'catalog-edge.js'));
  const { resolveOrderedHotelPhotos } = await import(__pUrl('src', 'utils', 'HotelPhotoStandards.js'));

  edgeAuth.clearEdgeAuthCachesForTest();
  edgeMod.clearCatalogEdgeCacheForTest();

  const { pem, pubJwk, kid } = makeTestRsaKeyPair('kid-inv5');
  const platform = createMockGooglePlatform({ edgeAuth, pubJwk });
  const env = {
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'inv5-secret-key',
    CTV_VAULT_KEY: 'vault_v68_5'
  };

  const editorTok = await mintSignedIdToken(edgeAuth, pem, kid, { uid: 'ed_1', email: 'editor@timestravel.vn', role: 'product_staff' });
  const deniedTok = await mintSignedIdToken(edgeAuth, pem, kid, { uid: 'ctv_x', email: 'plainctv@example.com', role: 'ctv' });
  platform.setDoc('portal_admins/editor@timestravel.vn', {
    email: 'editor@timestravel.vn',
    staffRole: 'product_staff',
    active: true,
    permissions: { design_media: true }
  });

  // Unauthorized user -> 403
  const unauthRes = await mediaMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/hotel-media', {
      method: 'POST',
      headers: { Authorization: `Bearer ${deniedTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ hotelId: 'lady-hill-sapa', orderedUrls: ['https://cdn.example.com/1.jpg'] })
    }),
    env,
    fetcher: platform.fetcher
  });
  assert.equal(unauthRes.status, 403);

  // Build a ~920 KB portal_public/design containing 12 heavy hotels in design.hotelMedia
  const heavyHotelMedia = {};
  const fillerText = 'x'.repeat(900);
  for (let i = 1; i <= 12; i++) {
    const hid = `heavy-hotel-${String(i).padStart(2, '0')}`;
    const urls = Array.from({ length: 10 }, (_, j) => `https://img.example.com/${hid}/photo-${j + 1}.jpg`);
    const meta = {};
    for (let j = 0; j < 10; j++) {
      // Make first 10 slightly heavier so top 10 are deterministic (heavy-hotel-01..10)
      const weightPad = i <= 10 ? fillerText.repeat(10) : fillerText.repeat(2);
      meta[urls[j]] = { caption: `Room ${j} ${weightPad}`, tag: 'room' };
    }
    heavyHotelMedia[hid] = {
      thumbnail: urls[0],
      coverFit: 'cover',
      coverPosition: '50% 40%',
      orderedUrls: urls,
      photoMeta: meta
    };
  }
  const initialDesign = {
    designRev: 7,
    heroEnabled: true,
    homeBanners: [{ id: 'b1', title: 'Keep Intact' }],
    hotelMedia: heavyHotelMedia
  };
  const initialSizeBytes = Buffer.byteLength(JSON.stringify(initialDesign), 'utf8');
  assert.ok(initialSizeBytes > 850 * 1024, `Fixture design should be ~920 KB, got ${Math.round(initialSizeBytes / 1024)} KB`);
  platform.setDoc('portal_public/design', { updatedAt: '2026-12-01T00:00:00.000Z', json: JSON.stringify(initialDesign) });
  platform.setDoc('portal_vault/vault_v68_5/hotels/lady-hill-sapa', {
    revision: 'rev-1',
    productJson: JSON.stringify({ id: 'lady-hill-sapa', name: 'LADY HILL SAPA 5*', photos: ['https://img.example.com/base-1.jpg'] })
  });

  // Inject 500 failure on 3 of the 10 heaviest spillover hotels (02, 05, 08) AND 1 CAS conflict on 1st design PATCH!
  const failingSpillIds = new Set(['heavy-hotel-02', 'heavy-hotel-05', 'heavy-hotel-08']);
  let designCasFailedOnce = false;
  let seenCasUpdateTime = false;
  platform.hooks.beforeDocPatch = async (rel) => {
    if (rel.startsWith('portal_media/')) {
      const hid = rel.slice('portal_media/'.length);
      if (failingSpillIds.has(hid)) {
        return new Response(JSON.stringify({ error: 'SIMULATED_500' }), { status: 500 });
      }
    }
    return null;
  };
  platform.hooks.beforeDesignPatch = async (_rel, urlStr) => {
    if (urlStr.includes('currentDocument.updateTime=')) seenCasUpdateTime = true;
    if (!designCasFailedOnce) {
      designCasFailedOnce = true;
      return new Response(JSON.stringify({ error: { code: 409, status: 'FAILED_PRECONDITION' } }), { status: 409 });
    }
    return null;
  };

  const targetOrderedUrls = [
    'https://img.example.com/lady-hill/hero-new.jpg',
    'https://img.example.com/lady-hill/pool.jpg',
    'https://img.example.com/lady-hill/room.jpg'
  ];
  const saveRes = await mediaMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/hotel-media', {
      method: 'POST',
      headers: { Authorization: `Bearer ${editorTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        hotelId: 'lady-hill-sapa',
        orderedUrls: targetOrderedUrls,
        photoMeta: { [targetOrderedUrls[0]]: { caption: 'Toàn cảnh Lady Hill', tag: 'exterior' } },
        coverFit: 'cover',
        coverPosition: '50% 30%',
        pinnedOrder: ['p1', 'p2']
      })
    }),
    env,
    fetcher: platform.fetcher,
    nowMs: 1_765_000_000_000
  });
  assert.equal(saveRes.status, 200);
  const saveJson = await saveRes.json();
  assert.equal(saveJson.ok, true);
  assert.equal(saveJson.casAttempts, 2, 'CAS retry must succeed on attempt 2 after 1st 409');
  assert.equal(seenCasUpdateTime, true, 'PATCH portal_public/design MUST pass ?currentDocument.updateTime=');
  assert.ok(saveJson.mediaRev);

  // Verify Auto-Spillover Slimming 2-phase safety: 7 slimmed, 3 failed (500) preserved 100% intact!
  assert.equal(saveJson.spillover.triggered, true);
  assert.equal(saveJson.spillover.attempted, 10);
  assert.equal(saveJson.spillover.slimmedIds.length, 7);
  assert.deepEqual([...saveJson.spillover.failedIds].sort(), ['heavy-hotel-02', 'heavy-hotel-05', 'heavy-hotel-08']);

  const savedDesign = JSON.parse(platform.getDoc('portal_public/design').json);
  assert.deepEqual(savedDesign.homeBanners, [{ id: 'b1', title: 'Keep Intact' }], 'Zero-Wipe sibling field preserved');

  // Target hotel slimmed < 200 B in design, full doc in portal_media
  const targetSlim = savedDesign.hotelMedia['lady-hill-sapa'];
  assert.ok(Buffer.byteLength(JSON.stringify(targetSlim), 'utf8') < 200, 'Target slim entry must be < 200 B');
  assert.equal(targetSlim.mediaRev, saveJson.mediaRev);
  assert.equal(targetSlim.orderedUrls, undefined);

  // 7 succeeded spillover hotels slimmed in design AND persisted in portal_media
  for (const sid of saveJson.spillover.slimmedIds) {
    assert.ok(platform.getDoc(`portal_media/${sid}`)?.orderedUrls?.length === 10);
    assert.equal(savedDesign.hotelMedia[sid].orderedUrls, undefined, `${sid} should be slimmed after portal_media success`);
  }
  // 3 failed (500) spillover hotels remain 100% untouched in design!
  for (const fid of failingSpillIds) {
    assert.equal(savedDesign.hotelMedia[fid].orderedUrls.length, 10, `Failed doc ${fid} MUST keep 100% orderedUrls in design`);
    assert.equal(Object.keys(savedDesign.hotelMedia[fid].photoMeta).length, 10, `Failed doc ${fid} MUST keep 100% photoMeta in design`);
  }

  // Verify catalog-edge reads all 6 new portal_media fields + supports bypassRead (fresh=1 for staff)
  const edgeRes1 = await edgeMod.onRequestGet({
    request: new Request(`https://ctv.timestravel.vn/api/catalog-edge?type=hotel_full&id=lady-hill-sapa&mh=${encodeURIComponent(saveJson.mediaRev)}`, {
      headers: { Authorization: `Bearer ${editorTok}` }
    }),
    env,
    fetcher: platform.fetcher
  });
  assert.equal(edgeRes1.status, 200);
  assert.equal(edgeRes1.headers.get('X-TT-Edge-Cache'), 'MISS');
  const edgeJson1 = await edgeRes1.json();
  assert.deepEqual(edgeJson1.media.orderedUrls, targetOrderedUrls);
  assert.equal(edgeJson1.media.coverFit, 'cover');
  assert.equal(edgeJson1.media.coverPosition, '50% 30%');
  assert.equal(edgeJson1.media.mediaRev, saveJson.mediaRev);
  assert.deepEqual(edgeJson1.media.pinnedOrder, ['p1', 'p2']);
  assert.equal(edgeJson1.media.photoMeta[targetOrderedUrls[0]].caption, 'Toàn cảnh Lady Hill');

  // 2nd read without fresh=1 hits RAM cache; read WITH fresh=1 for staff bypasses cache (BYPASS)!
  const edgeResHit = await edgeMod.onRequestGet({
    request: new Request(`https://ctv.timestravel.vn/api/catalog-edge?type=hotel_full&id=lady-hill-sapa&mh=${encodeURIComponent(saveJson.mediaRev)}`, {
      headers: { Authorization: `Bearer ${editorTok}` }
    }),
    env,
    fetcher: platform.fetcher
  });
  assert.equal(edgeResHit.headers.get('X-TT-Edge-Cache'), 'HIT-MEM');

  const edgeResBypass = await edgeMod.onRequestGet({
    request: new Request(`https://ctv.timestravel.vn/api/catalog-edge?type=hotel_full&id=lady-hill-sapa&mh=${encodeURIComponent(saveJson.mediaRev)}&fresh=1`, {
      headers: { Authorization: `Bearer ${editorTok}` }
    }),
    env,
    fetcher: platform.fetcher
  });
  assert.equal(edgeResBypass.status, 200);
  assert.equal(edgeResBypass.headers.get('X-TT-Edge-Cache'), 'BYPASS');

  // Verify HotelPhotoStandards 4-tier resolution consumes catalog-edge media cleanly
  const resolvedPhotos = resolveOrderedHotelPhotos({
    product: edgeJson1.product,
    mediaDoc: edgeJson1.media,
    hotelMediaEntry: targetSlim
  });
  assert.deepEqual(resolvedPhotos.slice(0, 3).map((p) => p.url), targetOrderedUrls);
});


test('Cross-Wave Verifier Contract [5/5]: exchange_roleplay_nonce (0 Set-Cookie), loyaltyCredited, salesEmail, exportedCount & recentLedger usableDelta/tierDelta', async () => {
  const edgeAuth = await import(__pUrl('functions', '_lib', 'edgeAuth.js'));
  const loyaltyMod = await import(__pUrl('functions', 'api', 'loyalty-ledger.js'));
  const exportMod = await import(__pUrl('functions', 'api', 'ctv-export.js'));
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = makeTestRsaKeyPair();
  const platform = createMockGooglePlatform({ edgeAuth, pubJwk });
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v68-cross-wave-hmac-secret',
    CTV_VAULT_KEY: 'vault-key-roleplay-123'
  };

  const superTok = await mintSignedIdToken(edgeAuth, pem, kid, { uid: 'uid_super', email: 'book.timestravel@gmail.com', isSuperAdmin: true });

  // 1. Provision CTVAdmin -> exchange rpNonce WITHOUT Bearer token -> returns customToken + vaultKey, 0 Set-Cookie
  const provRes = await loyaltyMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/loyalty-ledger', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'provision_roleplay_ctvadmin' })
    }),
    env,
    fetcher: platform.fetcher
  });
  assert.equal(provRes.status, 200);
  const provJson = await provRes.json();
  assert.ok(provJson.rpNonce, 'provision_roleplay_ctvadmin must return rpNonce');

  const exRes = await loyaltyMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/loyalty-ledger', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'exchange_roleplay_nonce', rpNonce: provJson.rpNonce })
    }),
    env,
    fetcher: platform.fetcher
  });
  assert.equal(exRes.status, 200);
  assert.equal(exRes.headers.get('Set-Cookie'), null, 'exchange_roleplay_nonce MUST NOT emit Set-Cookie');
  const exJson = await exRes.json();
  assert.equal(exJson.ok, true);
  assert.equal(exJson.uid, 'ctv_roleplay_admin');
  assert.ok(exJson.customToken && exJson.customToken.split('.').length === 3);
  assert.equal(exJson.vaultKey, 'vault-key-roleplay-123');

  // Tampered nonce rejected 401
  const badEx = await loyaltyMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/loyalty-ledger', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'exchange_roleplay_nonce', rpNonce: provJson.rpNonce + 'x' })
    }),
    env,
    fetcher: platform.fetcher
  });
  assert.equal(badEx.status, 401);

  // 2. Reconcile + Reverse on CTVAdmin -> verify loyaltyCredited, salesEmail, recentLedger usableDelta & tierDelta
  platform.setDoc('portal_orders/ord_cw_1', {
    orderId: 'ord_cw_1',
    orderCode: 'CW-001',
    ctvUid: 'ctv_roleplay_admin',
    ctvEmail: 'ctvadmin@timestravel.vn',
    ctvName: 'CTVAdmin',
    hotelName: 'Lady Hill Sapa 5*',
    roomsCount: 2,
    nightsCount: 3,
    quotedRoomNights: 6,
    assignedSalesEmail: 'sales08@timestravel.vn',
    assignedSalesName: 'Sales 08',
    referredBySalesEmail: 'sales08@timestravel.vn',
    referredBySalesName: 'Sales 08',
    status: 'Mới nhận',
    paymentReconciled: false,
    isTestCtvAdmin: true
  });

  const credRes = await loyaltyMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/loyalty-ledger', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'reconcile_and_credit', orderId: 'ord_cw_1', verifiedRoomNights: 6 })
    }),
    env,
    fetcher: platform.fetcher
  });
  assert.equal(credRes.status, 200);
  const ordAfter = platform.getDoc('portal_orders/ord_cw_1');
  assert.equal(ordAfter.loyaltyCredited, true, 'orderPatch MUST set loyaltyCredited: true');
  const rwAfterCredit = platform.getDoc('portal_ctv_rewards/ctv_roleplay_admin');
  assert.equal(rwAfterCredit.recentLedger[0].usableDelta, 6);
  assert.equal(rwAfterCredit.recentLedger[0].tierDelta, 6);
  const salesRw = platform.getDoc('portal_sales_rewards/sales_ord_ord_cw_1');
  assert.equal(salesRw.salesEmail, 'sales08@timestravel.vn');
  assert.equal(salesRw.beneficiarySalesEmail, 'sales08@timestravel.vn');

  const revRes = await loyaltyMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/loyalty-ledger', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'reverse_order_loyalty', orderId: 'ord_cw_1', reason: 'Test reversal' })
    }),
    env,
    fetcher: platform.fetcher
  });
  assert.equal(revRes.status, 200);
  const rwAfterRev = platform.getDoc('portal_ctv_rewards/ctv_roleplay_admin');
  assert.equal(rwAfterRev.recentLedger[0].type, 'REVERSAL');
  assert.equal(rwAfterRev.recentLedger[0].usableDelta, -6);
  assert.equal(rwAfterRev.recentLedger[0].tierDelta, -6);

  // 3. admin_overview respects includeRoleplayTest flag
  const ovHidden = await (await loyaltyMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/loyalty-ledger', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'admin_overview', includeRoleplayTest: false })
    }),
    env,
    fetcher: platform.fetcher
  })).json();
  assert.equal(ovHidden.orders.some((o) => o.orderId === 'ord_cw_1'), false);

  const ovShown = await (await loyaltyMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/loyalty-ledger', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'admin_overview', includeRoleplayTest: true })
    }),
    env,
    fetcher: platform.fetcher
  })).json();
  assert.equal(ovShown.orders.some((o) => o.orderId === 'ord_cw_1' && o.loyaltyCredited === true), true);

  // 4. ctv-export returns both exported and exportedCount
  platform.setDoc('portal_ctv_accounts/ctv_real_cw', {
    uid: 'ctv_real_cw',
    email: 'real.ctv@example.com',
    fullName: 'Real CTV',
    phone: '0912345678',
    approvalStatus: 'APPROVED',
    isTestCtvAdmin: false
  });
  const expJson = await (await exportMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-export', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ format: 'csv' })
    }),
    env,
    fetcher: platform.fetcher
  })).json();
  assert.equal(expJson.ok, true);
  assert.equal(expJson.exported, 1);
  assert.equal(expJson.exportedCount, 1);
});
