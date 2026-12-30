'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { repoFileUrl: __pUrl } = require('./_portable.cjs');

function makeMockKv() {
  const store = new Map();
  return {
    store,
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async put(k, v) { store.set(k, String(v)); },
    async delete(k) { store.delete(k); }
  };
}

function makeTestRsaKeyPair(kid = 'kid-v61156-e2e') {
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

function createMockPlatform({ edgeAuth, pubJwk }) {
  const docs = new Map(); // path -> { data, version, updateTime }
  const claimsByUid = new Map();
  let txSeq = 1;

  function makeUpdateTime(ver) {
    return new Date(1_765_000_000_000 + ver * 1000).toISOString();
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

  function deleteDoc(docPath) {
    docs.delete(docPath);
  }

  function listCollection(colName) {
    const prefix = `${colName}/`;
    const out = [];
    for (const [p, rec] of docs.entries()) {
      if (p.startsWith(prefix) && !p.slice(prefix.length).includes('/')) {
        out.push({ path: p, id: p.slice(prefix.length), rec });
      }
    }
    return out;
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

    if (urlStr.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-tok-v61156', expires_in: 3600 }), { status: 200 });
    }
    if (urlStr.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (urlStr.includes('challenges.cloudflare.com/turnstile')) {
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }
    if (urlStr.includes('script.google.com/macros')) {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    if (urlStr.includes('identitytoolkit.googleapis.com/v1/')) {
      const reqBody = init.body ? JSON.parse(init.body) : {};
      if (urlStr.includes('accounts:update')) {
        claimsByUid.set(reqBody.localId, JSON.parse(reqBody.customAttributes || '{}'));
        return new Response(JSON.stringify({ localId: reqBody.localId }), { status: 200 });
      }
      return new Response(JSON.stringify({ users: [] }), { status: 200 });
    }

    if (urlStr.includes('firestore.googleapis.com/v1/')) {
      if (urlStr.includes(':beginTransaction')) {
        const txId = `tx_v61156_${txSeq++}`;
        return new Response(JSON.stringify({ transaction: txId }), { status: 200 });
      }
      if (urlStr.includes(':rollback')) {
        return new Response(JSON.stringify({}), { status: 200 });
      }
      if (urlStr.includes(':batchGet')) {
        const reqBody = init.body ? JSON.parse(init.body) : {};
        const names = Array.isArray(reqBody.documents) ? reqBody.documents : [];
        const respArr = names.map((fullName) => {
          const p = extractDocPath(fullName);
          const rec = docs.get(p);
          if (rec) return { found: toFsDocPayload(p, rec) };
          return { missing: fullName };
        });
        return new Response(JSON.stringify(respArr), { status: 200 });
      }
      if (urlStr.includes(':commit')) {
        const reqBody = init.body ? JSON.parse(init.body) : {};
        const writes = Array.isArray(reqBody.writes) ? reqBody.writes : [];
        for (const w of writes) {
          if (w.update) {
            const p = extractDocPath(w.update.name);
            const parsed = edgeAuth.parseFirestoreDoc(w.update) || {};
            const maskPaths = Array.isArray(w.updateMask?.fieldPaths) ? w.updateMask.fieldPaths : null;
            const prev = docs.get(p);
            if (maskPaths && prev) {
              const merged = { ...prev.data };
              for (const k of maskPaths) {
                if (Object.prototype.hasOwnProperty.call(parsed, k)) merged[k] = parsed[k];
              }
              setDoc(p, merged);
            } else {
              setDoc(p, parsed);
            }
          } else if (w.delete) {
            const p = extractDocPath(w.delete);
            docs.delete(p);
          }
        }
        return new Response(JSON.stringify({ writeResults: writes.map(() => ({ updateTime: new Date().toISOString() })) }), { status: 200 });
      }
      if (urlStr.includes(':runQuery')) {
        const reqBody = init.body ? JSON.parse(init.body) : {};
        const sq = reqBody.structuredQuery || {};
        const colName = sq.from?.[0]?.collectionId || '';
        const filter = sq.where?.fieldFilter || null;
        const rows = listCollection(colName);
        const matched = [];
        for (const r of rows) {
          if (filter) {
            const fieldPath = filter.field?.fieldPath;
            const val = edgeAuth.parseFirestoreDoc({ fields: { v: filter.value } })?.v;
            if (filter.op === 'EQUAL' && r.rec.data?.[fieldPath] !== val) continue;
          }
          matched.push({ document: toFsDocPayload(r.path, r.rec) });
        }
        return new Response(JSON.stringify(matched.length ? matched : [{ readTime: new Date().toISOString() }]), { status: 200 });
      }

      const docPath = extractDocPath(urlStr);
      const urlObj = new URL(urlStr);
      if (method === 'GET') {
        if (!docPath.includes('/')) {
          const items = listCollection(docPath).map((r) => toFsDocPayload(r.path, r.rec));
          return new Response(JSON.stringify({ documents: items }), { status: 200 });
        }
        const rec = docs.get(docPath);
        if (!rec) return new Response(JSON.stringify({ error: { code: 404, message: 'NOT_FOUND' } }), { status: 404 });
        return new Response(JSON.stringify(toFsDocPayload(docPath, rec)), { status: 200 });
      }
      if (method === 'PATCH') {
        const existsCond = urlObj.searchParams.get('currentDocument.exists');
        const prev = docs.get(docPath);
        if (existsCond === 'false' && prev) {
          return new Response(JSON.stringify({ error: { code: 409, status: 'ALREADY_EXISTS' } }), { status: 409 });
        }
        const reqBody = init.body ? JSON.parse(init.body) : {};
        const parsed = edgeAuth.parseFirestoreDoc({ fields: reqBody.fields || {} }) || {};
        const maskPaths = urlObj.searchParams.getAll('updateMask.fieldPaths');
        if (maskPaths.length && prev) {
          const merged = { ...prev.data };
          for (const k of maskPaths) {
            if (Object.prototype.hasOwnProperty.call(parsed, k)) merged[k] = parsed[k];
          }
          setDoc(docPath, merged);
        } else {
          setDoc(docPath, parsed);
        }
        return new Response(JSON.stringify(toFsDocPayload(docPath, docs.get(docPath))), { status: 200 });
      }
      if (method === 'POST') {
        const docId = urlObj.searchParams.get('documentId') || `auto_${Date.now()}`;
        const fullPath = `${docPath}/${docId}`;
        const reqBody = init.body ? JSON.parse(init.body) : {};
        const parsed = edgeAuth.parseFirestoreDoc({ fields: reqBody.fields || {} }) || {};
        setDoc(fullPath, parsed);
        return new Response(JSON.stringify(toFsDocPayload(fullPath, docs.get(fullPath))), { status: 200 });
      }
    }

    return new Response(JSON.stringify({ error: 'UNMOCKED_URL', url: urlStr }), { status: 404 });
  }

  return { docs, claimsByUid, setDoc, getDoc, deleteDoc, listCollection, fetcher };
}

test('v6.11.56 [E2E 1..5] Full 5-stage referral lifecycle: TTNV023 -> change to 10-char HAIANH2027 (old revoked, history intact) -> submit-ticket -> visibility -> convert_ctv_request', async () => {
  const edgeAuth = await import(__pUrl('functions', '_lib', 'edgeAuth.js'));
  const otpMod = await import(__pUrl('functions', 'api', 'ctv-otp.js'));
  const regMod = await import(__pUrl('functions', 'api', 'ctv-register.js'));
  const ticketMod = await import(__pUrl('functions', 'api', 'submit-ticket.js'));
  const guards = await import(__pUrl('functions', '_lib', 'opsPolicyGuards.js'));
  const ctvCore = await import(__pUrl('functions', '_lib', 'ctvRequestsCore.js'));

  edgeAuth.clearEdgeAuthCachesForTest();
  otpMod.clearOtpRamCacheForTest();

  const { pem, pubJwk, kid } = makeTestRsaKeyPair('kid-v61156-stage1');
  const plat = createMockPlatform({ edgeAuth, pubJwk });
  const kv = makeMockKv();

  const env = {
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v61156-sess-secret',
    OTP_HMAC_SECRET: 'v61156-otp-secret',
    DATA_ENV: 'live',
    TT_SEC_KV: kv
  };

  // Seed live config + NV023 (Đỗ Hải Anh) & NV004 (Phùng Đức Toàn)
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live' });
  plat.setDoc('ops_staff_profiles/NV023', {
    staffId: 'NV023',
    fullName: 'Đỗ Hải Anh',
    klvEmail: 'micehn@timestravel.vn',
    branchCode: 'VPHN',
    status: 'ĐANG LÀM',
    active: true
  });
  plat.setDoc('portal_admins/micehn@timestravel.vn', {
    email: 'micehn@timestravel.vn',
    staffId: 'NV023',
    name: 'Đỗ Hải Anh',
    staffRole: 'sales',
    branchCode: 'VPHN',
    active: true,
    emailVerified: true,
    referralCode: 'TTNV023',
    staffCode: 'TTNV023',
    referralCodeStatus: 'ACTIVE',
    referralCodeSource: 'ma_gioi_thieu_tab'
  });
  plat.setDoc('portal_staff_codes/TTNV023', {
    code: 'TTNV023',
    canonicalCode: 'TTNV023',
    staffId: 'NV023',
    email: 'micehn@timestravel.vn',
    name: 'Đỗ Hải Anh',
    branch: 'VPHN',
    role: 'sales',
    active: true,
    status: 'ACTIVE',
    source: 'ma_gioi_thieu_tab'
  });
  // Unverified CRM CTV doc to verify additive staffId stamping on reconcileCrmUnverifiedOnOtpEdge
  plat.setDoc('ops_customers/CUS_UNV_01', {
    customerId: 'CUS_UNV_01',
    dataEnv: 'live',
    customerType: 'CTV',
    officialName: 'CTV Cũ Chưa Xác Minh',
    phone: '0912345601',
    verified: false,
    active: true
  });

  async function doOtpAndRegister({ uid, email, phone, fullName, staffCode }) {
    const sendRes = await otpMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
        method: 'POST',
        body: JSON.stringify({ action: 'send', email, phone, fullName, staffCode, channel: 'email', turnstileToken: 'ts-ok' })
      }),
      env,
      fetcher: plat.fetcher,
      _testFixedOtp: '123456'
    });
    const sendJson = await sendRes.json();
    if (!sendRes.ok) return { sendStatus: sendRes.status, sendJson };
    const verRes = await otpMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
        method: 'POST',
        body: JSON.stringify({ action: 'verify', email, phone, otpCode: '123456', otpChallengeToken: sendJson.otpChallengeToken })
      }),
      env,
      fetcher: plat.fetcher
    });
    const verJson = await verRes.json();
    assert.equal(verRes.status, 200);
    const idToken = await mintSignedIdToken(edgeAuth, pem, kid, { uid, email });
    const regRes = await regMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ctv-register', {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ fullName, phone, staffCode, otpProofToken: verJson.otpProofToken })
      }),
      env,
      fetcher: plat.fetcher
    });
    const regJson = await regRes.json();
    return { sendStatus: sendRes.status, sendJson, verStatus: verRes.status, verJson, regStatus: regRes.status, regJson, idToken };
  }

  // ===== STAGE 1: CTV1 registers + OTP with TTNV023 (NV023 Hải Anh) =====
  const ctv1 = await doOtpAndRegister({
    uid: 'ctv_haianh_1',
    email: 'ctv1.haianh@example.com',
    phone: '0912345601',
    fullName: 'CTV Một',
    staffCode: 'TTNV023'
  });
  assert.equal(ctv1.sendStatus, 200);
  assert.equal(ctv1.regStatus, 200);
  assert.equal(ctv1.regJson.approvalStatus, 'APPROVED');
  assert.equal(ctv1.regJson.referredBySalesCode, 'TTNV023');
  assert.equal(ctv1.regJson.referredBySalesStaffId, 'NV023');
  assert.equal(ctv1.regJson.assignedSalesStaffId, 'NV023');
  assert.equal(ctv1.regJson.assignedSalesEmail, 'micehn@timestravel.vn');

  const ctv1Doc = plat.getDoc('portal_ctv_accounts/ctv_haianh_1');
  assert.equal(ctv1Doc.referredBySalesStaffId, 'NV023');
  assert.equal(ctv1Doc.assignedSalesStaffId, 'NV023');
  assert.equal(ctv1Doc.referredBySalesCode, 'TTNV023');
  assert.equal(ctv1Doc.approvalStatus, 'APPROVED');

  const ctv1Reward = plat.getDoc('portal_sales_rewards/sales_act_ctv_haianh_1');
  assert.equal(ctv1Reward.referredBySalesStaffId, 'NV023');
  assert.equal(ctv1Reward.assignedSalesStaffId, 'NV023');
  assert.equal(ctv1Reward.salesStaffId, 'NV023');

  const ctv1Crm = plat.getDoc('ops_customers/CUS_UNV_01');
  assert.equal(ctv1Crm.verified, true);
  assert.equal(ctv1Crm.referredBySalesStaffId, 'NV023');
  assert.equal(ctv1Crm.assignedSalesStaffId, 'NV023');

  // ===== STAGE 2: Founder changes NV023 code TTNV023 -> HAIANH2027 (10 chars, non-7-char!) =====
  plat.setDoc('portal_staff_codes/TTNV023', {
    code: 'TTNV023',
    canonicalCode: 'TTNV023',
    staffId: 'NV023',
    email: 'micehn@timestravel.vn',
    active: false,
    status: 'REVOKED',
    revokedReason: 'CODE_CHANGED_OR_LOCKED_IN_SHEET',
    replacedByCode: 'HAIANH2027',
    source: 'ma_gioi_thieu_tab'
  });
  plat.setDoc('portal_staff_codes/HAIANH2027', {
    code: 'HAIANH2027',
    canonicalCode: 'HAIANH2027',
    staffId: 'NV023',
    email: 'micehn@timestravel.vn',
    name: 'Đỗ Hải Anh',
    branch: 'VPHN',
    role: 'sales',
    active: true,
    status: 'ACTIVE',
    source: 'ma_gioi_thieu_tab'
  });
  plat.setDoc('portal_admins/micehn@timestravel.vn', {
    email: 'micehn@timestravel.vn',
    staffId: 'NV023',
    name: 'Đỗ Hải Anh',
    staffRole: 'sales',
    branchCode: 'VPHN',
    active: true,
    emailVerified: true,
    referralCode: 'HAIANH2027',
    staffCode: 'HAIANH2027',
    referralCodeStatus: 'ACTIVE',
    referralCodeSource: 'ma_gioi_thieu_tab'
  });

  // 2a. Old code TTNV023 MUST be blocked immediately (400 INVALID_STAFF_CODE), zero fall-through!
  const blockedOld = await doOtpAndRegister({
    uid: 'ctv_oldcode_blocked',
    email: 'ctv.old@example.com',
    phone: '0912345602',
    fullName: 'CTV Mã Cũ',
    staffCode: 'TTNV023'
  });
  assert.equal(blockedOld.sendStatus, 400);
  assert.equal(blockedOld.sendJson.error, 'INVALID_STAFF_CODE');

  // Also verify 7-char email derivation MICEHN is NOT matched for ma_gioi_thieu_tab admin!
  const legacyEmailDerive = await otpMod.lookupStaffCodeEdge('MICEHN', env, plat.fetcher);
  assert.equal(legacyEmailDerive.valid, false);
  assert.equal(legacyEmailDerive.status, 400);

  // 2b. New 10-char code HAIANH2027 works & attaches NV023 without truncating to 7 chars
  const ctv2 = await doOtpAndRegister({
    uid: 'ctv_haianh_2',
    email: 'ctv2.haianh@example.com',
    phone: '0912345603',
    fullName: 'CTV Hai',
    staffCode: 'HAIANH2027'
  });
  assert.equal(ctv2.sendStatus, 200);
  assert.equal(ctv2.regStatus, 200);
  assert.equal(ctv2.regJson.approvalStatus, 'APPROVED');
  assert.equal(ctv2.regJson.referredBySalesCode, 'HAIANH2027');
  assert.equal(ctv2.regJson.referredBySalesStaffId, 'NV023');
  assert.equal(ctv2.regJson.assignedSalesStaffId, 'NV023');

  // 2c. Old CTV1 still preserves assignedSalesStaffId='NV023' & referredBySalesCode='TTNV023' (even on idempotent retry!)
  const ctv1AfterChange = plat.getDoc('portal_ctv_accounts/ctv_haianh_1');
  assert.equal(ctv1AfterChange.assignedSalesStaffId, 'NV023');
  assert.equal(ctv1AfterChange.referredBySalesStaffId, 'NV023');
  assert.equal(ctv1AfterChange.referredBySalesCode, 'TTNV023');

  const retryCtv1Res = await regMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-register', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctv1.idToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ fullName: 'CTV Một', phone: '0912345601', staffCode: 'HAIANH2027', otpProofToken: ctv1.verJson.otpProofToken })
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(retryCtv1Res.status, 200);
  const retryCtv1Json = await retryCtv1Res.json();
  assert.equal(retryCtv1Json.referredBySalesCode, 'TTNV023', 'Existing CTV referral code must NEVER be overwritten');
  assert.equal(retryCtv1Json.referredBySalesStaffId, 'NV023');
  assert.equal(retryCtv1Json.assignedSalesStaffId, 'NV023');

  // ===== STAGE 3: CTV1 submits booking request -> auto-routed to NV023 (micehn@timestravel.vn) =====
  const reqRes = await ticketMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ctv1.idToken}`,
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '198.51.100.23'
      },
      body: JSON.stringify({
        intent: 'CONFIRM_BOOKING',
        entryPoint: 'hotel',
        channel: 'web',
        clientRequestId: 'REQ_V61156_001',
        ctvUid: 'ctv_haianh_1',
        ctvEmail: 'ctv1.haianh@example.com',
        ctvName: 'CTV Một',
        phone: '0912345601',
        hotelName: 'Silk Path Grand Sapa',
        roomName: 'Classic Garden',
        checkIn: '2027-02-10',
        checkOut: '2027-02-12',
        roomsCount: 2,
        nightsCount: 2,
        totalVnd: 5600000,
        guestName: 'Nguyễn Văn Khách'
      })
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(reqRes.status, 201);
  const reqJson = await reqRes.json();
  assert.equal(reqJson.ok, true);
  assert.equal(reqJson.assignedSalesStaffId, 'NV023');
  assert.equal(reqJson.assignedSalesEmail, 'micehn@timestravel.vn');
  assert.equal(reqJson.routedToFounder, false);

  const savedOrderReq = plat.getDoc('portal_orders/REQ_V61156_001');
  assert.equal(savedOrderReq.assignedSalesStaffId, 'NV023');
  assert.equal(savedOrderReq.assignedSalesEmail, 'micehn@timestravel.vn');

  const savedNotif = plat.getDoc(`ops_notifications/${reqJson.notificationId}`);
  assert.ok(savedNotif, 'Deterministic Sales bell notification must exist');
  assert.equal(savedNotif.assignedSalesStaffId, 'NV023');
  assert.equal(savedNotif.targetEmail, 'micehn@timestravel.vn');

  // ===== STAGE 4: Visibility guard (NV023 sees it even after code/email change; NV004 cannot see it) =====
  const actorNv023 = { email: 'micehn@timestravel.vn', staffId: 'NV023', name: 'Đỗ Hải Anh', staffRole: 'sales', branch: 'VPHN', branchCode: 'VPHN' };
  const actorNv023RenamedEmail = { email: 'haianh.new@timestravel.vn', staffId: 'NV023', name: 'Đỗ Hải Anh', staffRole: 'sales', branch: 'VPHN', branchCode: 'VPHN' };
  const actorNv004 = { email: 'sales06@timestravel.vn', staffId: 'NV004', name: 'Phùng Đức Toàn', staffRole: 'sales', branch: 'VPPT', branchCode: 'VPPT' };

  assert.equal(guards.isCtvRequestVisibleToSales(savedOrderReq, actorNv023), true);
  assert.equal(guards.isCtvRequestVisibleToSales(savedOrderReq, actorNv023RenamedEmail), true, 'Same NV023 must keep visibility even if email changes');
  assert.equal(guards.isCtvRequestVisibleToSales(savedOrderReq, actorNv004), false, 'Other Sales NV004 must NOT see NV023 request');

  // Also verify handleListCtvRequests returns the request for NV023 (even with renamed email) and hides from NV004
  const listNv023Res = await ctvCore.handleListCtvRequests(env, 'sa-tok-v61156', actorNv023RenamedEmail, {}, { activeDataEnv: 'live' }, plat.fetcher, {});
  const listNv023Json = await listNv023Res.json();
  assert.equal(listNv023Json.requests.some((r) => r.requestId === 'REQ_V61156_001' && r.assignedSalesStaffId === 'NV023'), true);

  const listNv004Res = await ctvCore.handleListCtvRequests(env, 'sa-tok-v61156', actorNv004, {}, { activeDataEnv: 'live' }, plat.fetcher, {});
  const listNv004Json = await listNv004Res.json();
  assert.equal(listNv004Json.requests.some((r) => r.requestId === 'REQ_V61156_001'), false);

  // ===== STAGE 5: NV023 claims & converts request into TIMESBK order -> salesStaffId='NV023' =====
  const claimRes = await ctvCore.handleClaimCtvRequest(
    env,
    'sa-tok-v61156',
    actorNv023,
    { requestId: 'REQ_V61156_001', claimOnly: true },
    { activeDataEnv: 'live' },
    plat.fetcher,
    {}
  );
  assert.equal(claimRes.status, 200);
  const claimedReq = plat.getDoc('portal_orders/REQ_V61156_001');
  assert.equal(claimedReq.claimedBySalesStaffId, 'NV023');

  const convRes = await ctvCore.handleConvertCtvRequest(
    env,
    'sa-tok-v61156',
    actorNv023,
    {
      requestId: 'REQ_V61156_001',
      orderDraft: {
        guestRepName: 'Nguyễn Văn Khách',
        totalReceivable: 5600000,
        branch: 'VP Hà Nội',
        branchCode: 'VPHN'
      }
    },
    { activeDataEnv: 'live' },
    plat.fetcher,
    {}
  );
  assert.equal(convRes.status, 201);
  const convJson = await convRes.json();
  assert.equal(convJson.ok, true);
  assert.ok(/^TIMESBK\d+/.test(convJson.orderCode), `Expected TIMESBK orderCode, got ${convJson.orderCode}`);
  assert.equal(convJson.order.salesStaffId, 'NV023');
  assert.equal(convJson.order.ownerStaffId, 'NV023');
  assert.equal(convJson.order.salesEmail, 'micehn@timestravel.vn');

  const savedOpsOrder = plat.getDoc(`ops_orders/${convJson.orderCode}`);
  assert.equal(savedOpsOrder.salesStaffId, 'NV023');
  assert.equal(savedOpsOrder.salesEmail, 'micehn@timestravel.vn');
});

test('v6.11.56 [Edge Cases] TRANGHN (NV021), locked/departed codes (TẠM KHÓA / DDOMICE), zero auto-approval without valid code, staff email change & departure routing, resolveCtvRequestAssignee & DEFAULT_ACTIVE_STAFF_CODES', async () => {
  const edgeAuth = await import(__pUrl('functions', '_lib', 'edgeAuth.js'));
  const otpMod = await import(__pUrl('functions', 'api', 'ctv-otp.js'));
  const regMod = await import(__pUrl('functions', 'api', 'ctv-register.js'));
  const ticketMod = await import(__pUrl('functions', 'api', 'submit-ticket.js'));
  const opsSchema = await import(__pUrl('functions', '_lib', 'opsSchema.js'));

  edgeAuth.clearEdgeAuthCachesForTest();
  otpMod.clearOtpRamCacheForTest();

  // 1. DEFAULT_ACTIVE_STAFF_CODES offline fallback verification
  assert.equal(otpMod.DEFAULT_ACTIVE_STAFF_CODES.TRANGHN.staffId, 'NV021');
  assert.equal(otpMod.DEFAULT_ACTIVE_STAFF_CODES.TRANGHN.email, 'smhn@timestravel.vn');
  assert.equal(otpMod.DEFAULT_ACTIVE_STAFF_CODES.TTNV023.staffId, 'NV023');
  assert.equal(otpMod.DEFAULT_ACTIVE_STAFF_CODES.TTNV023.email, 'micehn@timestravel.vn');
  assert.equal(otpMod.DEFAULT_ACTIVE_STAFF_CODES.SALES1T.staffId, 'NV022');
  assert.equal(otpMod.DEFAULT_ACTIVE_STAFF_CODES.SALES1T.email, 'sales1timestravelhn@gmail.com');
  assert.equal(otpMod.DEFAULT_ACTIVE_STAFF_CODES.SALES18.staffId, 'NV024');
  assert.equal(otpMod.DEFAULT_ACTIVE_STAFF_CODES.SALES18.email, 'sales18timestravelhn@gmail.com');
  assert.equal(otpMod.DEFAULT_ACTIVE_STAFF_CODES.DDOMICE, undefined);
  for (const [k, rec] of Object.entries(otpMod.DEFAULT_ACTIVE_STAFF_CODES)) {
    assert.match(rec.staffId || '', /^NV\d{3,}$/, `DEFAULT_ACTIVE_STAFF_CODES.${k} must have canonical staffId`);
    assert.notEqual(rec.staffId, 'NV027', 'Departed NV027 must not be in DEFAULT_ACTIVE_STAFF_CODES');
  }

  // Offline lookup for TRANGHN & TTNV023 returns staffId
  const offTrang = await otpMod.lookupStaffCodeEdge('TRANGHN', {});
  assert.equal(offTrang.valid, true);
  assert.equal(offTrang.code, 'TRANGHN');
  assert.equal(offTrang.staff.staffId, 'NV021');
  assert.equal(offTrang.staff.email, 'smhn@timestravel.vn');

  const offHaiAnh = await otpMod.lookupStaffCodeEdge('TTNV023', {});
  assert.equal(offHaiAnh.valid, true);
  assert.equal(offHaiAnh.code, 'TTNV023');
  assert.equal(offHaiAnh.staff.staffId, 'NV023');

  // 2. resolveCtvRequestAssignee supports object with assignedSalesStaffId & stays 100% backward compatible
  const rObj = opsSchema.resolveCtvRequestAssignee({
    assignedSalesEmail: 'smhn@timestravel.vn',
    assignedSalesName: 'Hoa Hồng Trang',
    assignedSalesStaffId: 'NV021'
  });
  assert.equal(rObj.assignedSalesEmail, 'smhn@timestravel.vn');
  assert.equal(rObj.assignedSalesStaffId, 'NV021');
  assert.equal(rObj.ownerTeam, 'sales');
  assert.equal(rObj.routedToFounder, false);

  const rRefOnly = opsSchema.resolveCtvRequestAssignee({ referredBySalesStaffId: 'nv023' });
  assert.equal(rRefOnly.assignedSalesStaffId, 'NV023');
  assert.equal(rRefOnly.ownerTeam, 'sales');

  const rStr = opsSchema.resolveCtvRequestAssignee('sales06@timestravel.vn');
  assert.equal(rStr.assignedSalesEmail, 'sales06@timestravel.vn');
  assert.equal(rStr.assignedSalesStaffId, '');
  assert.equal(rStr.ownerTeam, 'sales');

  const rNull = opsSchema.resolveCtvRequestAssignee(null);
  assert.equal(rNull.routedToFounder, true);
  assert.equal(rNull.assignedSalesStaffId, '');

  // 3. Firestore tests: TRANGHN active, locked TẠM KHÓA blocked (0 fall-through), DDOMICE blocked, empty code -> PENDING_APPROVAL
  const { pem, pubJwk, kid } = makeTestRsaKeyPair('kid-v61156-edge');
  const plat = createMockPlatform({ edgeAuth, pubJwk });
  const kv = makeMockKv();
  const env = {
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v61156-sess-secret',
    OTP_HMAC_SECRET: 'v61156-otp-secret',
    DATA_ENV: 'live',
    TT_SEC_KV: kv
  };

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live' });
  plat.setDoc('portal_staff_codes/TRANGHN', {
    code: 'TRANGHN',
    canonicalCode: 'TRANGHN',
    staffId: 'NV021',
    email: 'smhn@timestravel.vn',
    name: 'Hoa Hồng Trang',
    active: true,
    status: 'ACTIVE',
    source: 'ma_gioi_thieu_tab'
  });
  plat.setDoc('portal_staff_codes/SALES1T', {
    code: 'SALES1T',
    canonicalCode: 'SALES1T',
    staffId: 'NV022',
    email: 'sales1timestravelhn@gmail.com',
    name: 'Nguyễn Ngọc Linh',
    active: false,
    status: 'LOCKED',
    source: 'ma_gioi_thieu_tab'
  });
  plat.setDoc('portal_staff_codes/TAMKHOACODE', {
    code: 'TAMKHOACODE',
    canonicalCode: 'TAMKHOACODE',
    staffId: 'NV025',
    email: 'sales25@timestravel.vn',
    active: true,
    status: 'TẠM KHÓA',
    source: 'ma_gioi_thieu_tab'
  });

  // TRANGHN active -> resolves NV021
  const trangRes = await otpMod.lookupStaffCodeEdge('TRANGHN', env, plat.fetcher);
  assert.equal(trangRes.valid, true);
  assert.equal(trangRes.code, 'TRANGHN');
  assert.equal(trangRes.staff.staffId, 'NV021');
  assert.equal(trangRes.staff.email, 'smhn@timestravel.vn');

  // SALES1T locked in portal_staff_codes -> MUST block 400 immediately, NEVER fall through to DEFAULT_ACTIVE_STAFF_CODES!
  const lockedSales1t = await otpMod.lookupStaffCodeEdge('SALES1T', env, plat.fetcher);
  assert.equal(lockedSales1t.valid, false);
  assert.equal(lockedSales1t.status, 400);
  assert.equal(lockedSales1t.error, 'INVALID_STAFF_CODE');

  // TẠM KHÓA status -> MUST block 400 immediately
  const lockedTamKhoa = await otpMod.lookupStaffCodeEdge('TAMKHOACODE', env, plat.fetcher);
  assert.equal(lockedTamKhoa.valid, false);
  assert.equal(lockedTamKhoa.status, 400);
  assert.equal(lockedTamKhoa.error, 'INVALID_STAFF_CODE');

  // DDOMICE departed -> MUST block 400 immediately
  const ddomiceRes = await otpMod.lookupStaffCodeEdge('DDOMICE', env, plat.fetcher);
  assert.equal(ddomiceRes.valid, false);
  assert.equal(ddomiceRes.status, 400);
  assert.equal(ddomiceRes.error, 'INVALID_STAFF_CODE');

  // Empty staffCode -> 0 auto-approval (PENDING_APPROVAL, ctvApproved: false)
  const sendEmpty = await otpMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
      method: 'POST',
      body: JSON.stringify({ action: 'send', email: 'ctv.no.ref@example.com', phone: '0912345699', fullName: 'CTV Tự Do', staffCode: '', channel: 'email', turnstileToken: 'ts-ok' })
    }),
    env,
    fetcher: plat.fetcher,
    _testFixedOtp: '654321'
  });
  assert.equal(sendEmpty.status, 200);
  const sendEmptyJson = await sendEmpty.json();
  const verEmpty = await otpMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
      method: 'POST',
      body: JSON.stringify({ action: 'verify', email: 'ctv.no.ref@example.com', phone: '0912345699', otpCode: '654321', otpChallengeToken: sendEmptyJson.otpChallengeToken })
    }),
    env,
    fetcher: plat.fetcher
  });
  const verEmptyJson = await verEmpty.json();
  const tokNoRef = await mintSignedIdToken(edgeAuth, pem, kid, { uid: 'ctv_no_ref', email: 'ctv.no.ref@example.com' });
  const regNoRef = await regMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-register', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokNoRef}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ fullName: 'CTV Tự Do', phone: '0912345699', staffCode: '', otpProofToken: verEmptyJson.otpProofToken })
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(regNoRef.status, 200);
  const regNoRefJson = await regNoRef.json();
  assert.equal(regNoRefJson.approvalStatus, 'PENDING_APPROVAL');
  assert.equal(regNoRefJson.ctvApproved, false);
  assert.equal(regNoRefJson.assignedSalesStaffId, '');

  // 4. submit-ticket.js hydrates latest active email from ops_staff_profiles/{NVxxx} AND falls back to Founder if departed!
  plat.setDoc('portal_ctv_accounts/ctv_nv021', {
    uid: 'ctv_nv021',
    email: 'ctv.nv021@example.com',
    assignedSalesEmail: 'smhn.old@timestravel.vn',
    assignedSalesStaffId: 'NV021',
    referredBySalesStaffId: 'NV021'
  });
  plat.setDoc('ops_staff_profiles/NV021', {
    staffId: 'NV021',
    fullName: 'Hoa Hồng Trang',
    klvEmail: 'smhn@timestravel.vn',
    branchCode: 'VPHN',
    status: 'ĐANG LÀM',
    active: true
  });
  const tokCtv21 = await mintSignedIdToken(edgeAuth, pem, kid, { uid: 'ctv_nv021', email: 'ctv.nv021@example.com' });
  const req21Res = await ticketMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokCtv21}`, 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.21' },
      body: JSON.stringify({
        intent: 'CONFIRM_BOOKING',
        entryPoint: 'hotel',
        channel: 'web',
        clientRequestId: 'REQ_NV021_LATEST_EMAIL',
        ctvUid: 'ctv_nv021',
        ctvEmail: 'ctv.nv021@example.com',
        ctvName: 'CTV Trang',
        phone: '0912345621',
        hotelName: 'Flamingo Cát Bà',
        totalVnd: 2500000
      })
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(req21Res.status, 201);
  const req21Json = await req21Res.json();
  assert.equal(req21Json.assignedSalesStaffId, 'NV021');
  assert.equal(req21Json.assignedSalesEmail, 'smhn@timestravel.vn', 'Must hydrate latest active email from ops_staff_profiles/NV021');

  // Now NV021 departs -> submit-ticket must safely fallback to Founder!
  plat.setDoc('ops_staff_profiles/NV021', {
    staffId: 'NV021',
    fullName: 'Hoa Hồng Trang',
    klvEmail: 'smhn@timestravel.vn',
    status: 'ĐÃ NGHỈ',
    active: false,
    departed: true
  });
  const req21DepRes = await ticketMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokCtv21}`, 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.22' },
      body: JSON.stringify({
        intent: 'CONFIRM_BOOKING',
        entryPoint: 'hotel',
        channel: 'web',
        clientRequestId: 'REQ_NV021_DEPARTED',
        ctvUid: 'ctv_nv021',
        ctvEmail: 'ctv.nv021@example.com',
        ctvName: 'CTV Trang',
        phone: '0912345621',
        hotelName: 'Flamingo Cát Bà',
        totalVnd: 2500000
      })
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(req21DepRes.status, 201);
  const req21DepJson = await req21DepRes.json();
  assert.equal(req21DepJson.routedToFounder, true);
  assert.equal(req21DepJson.assignedSalesStaffId, '');
  assert.equal(req21DepJson.assignedSalesEmail, '');
});
