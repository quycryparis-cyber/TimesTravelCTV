'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));

function makeMockKv() {
  const store = new Map();
  return {
    store,
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async put(k, v) { store.set(k, String(v)); },
    async delete(k) { store.delete(k); }
  };
}

function makeRsa(kid = 'kid-v6830-w3b') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

async function mintJwt(edgeAuth, pem, kid, { uid, email, role = 'ctv', isSuperAdmin = false }) {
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

function makeMockPlatform(edgeAuth, pubJwk) {
  const docs = new Map();
  const idpUpdates = new Map();
  let txSeq = 1;
  let commitCount = 0;
  let patchCount = 0;

  const setDoc = (rel, data) => docs.set(rel, structuredClone(data));
  const getDoc = (rel) => (docs.has(rel) ? structuredClone(docs.get(rel)) : null);

  function toPayload(rel, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${rel}`,
      fields,
      updateTime: '2026-12-23T04:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-tok-v6830', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.includes('identitytoolkit.googleapis.com/v1/') && url.includes('accounts:update')) {
      const b = JSON.parse(init.body || '{}');
      idpUpdates.set(b.localId, JSON.parse(b.customAttributes || '{}'));
      return new Response(JSON.stringify({ localId: b.localId }), { status: 200 });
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
      commitCount += 1;
      const body = JSON.parse(init.body || '{}');
      const seenPathsInCommit = new Set();
      for (const w of (body.writes || [])) {
        const target = w.delete || w.update?.name || '';
        const rel = target.startsWith(prefix) ? target.slice(prefix.length) : target;
        if (seenPathsInCommit.has(rel)) {
          return new Response(
            JSON.stringify({ error: { code: 400, message: `Multiple writes to same document ${rel}` } }),
            { status: 400 }
          );
        }
        seenPathsInCommit.add(rel);
      }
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
      const relWithQ = url.slice(idx + marker.length);
      const [rawRel, qs] = relWithQ.split('?');
      const rel = decodeURIComponent(rawRel);
      const params = new URLSearchParams(qs || '');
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
        if (params.get('currentDocument.exists') === 'false' && docs.has(rel)) {
          return new Response(JSON.stringify({ error: { code: 409, status: 'ALREADY_EXISTS' } }), { status: 409 });
        }
        patchCount += 1;
        const parsed = edgeAuth.parseFirestoreDoc(JSON.parse(init.body || '{}')) || {};
        const mask = params.getAll('updateMask.fieldPaths');
        if (mask.length && docs.has(rel)) {
          const cur = { ...docs.get(rel) };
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

  return {
    docs,
    idpUpdates,
    setDoc,
    getDoc,
    getStats: () => ({ commitCount, patchCount }),
    fetcher
  };
}

test('v6.8.30 [TC01] #3.1 B Fail-Closed Zalo OA/ZNS Production Guard: pilot_sim HARD-BANNED on Live (503, 0 OTP leak), ZNS adapter on Live, Pilot sim on Pilot/localhost', async () => {
  const otpMod = await importEsm('functions', 'api', 'ctv-otp.js');
  otpMod.clearOtpRamCacheForTest();

  const kv = makeMockKv();
  const baseSecret = 'v6830-otp-secret-key';

  // 1. isZaloPilotSimEnabled MUST return false on Live env vars OR production host — EVEN with ZALO_OTP_PILOT_MODE='1' and channel='zalo_pilot_sim'
  const prodReq = new Request('https://ctv.timestravel.vn/api/ctv-otp', { method: 'POST' });
  const localReq = new Request('http://localhost:8788/api/ctv-otp', { method: 'POST' });
  assert.equal(otpMod.isZaloPilotSimEnabled(prodReq, { APP_ENV: 'live', ZALO_OTP_PILOT_MODE: '1' }, 'zalo_pilot_sim'), false);
  assert.equal(otpMod.isZaloPilotSimEnabled(localReq, { DATA_ENV: 'live', ZALO_OTP_PILOT_MODE: '1' }, 'zalo_pilot_sim'), false);
  assert.equal(otpMod.isZaloPilotSimEnabled(localReq, { ENVIRONMENT: 'live' }, 'zalo_pilot_sim'), false);
  assert.equal(otpMod.isZaloPilotSimEnabled(prodReq, { OTP_HMAC_SECRET: baseSecret }, 'zalo_pilot_sim'), false);

  // 2. GET capabilities on Live reports zaloPilotSim: false & pilotSimBannedOnLive: true
  const capLiveRes = await otpMod.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp?action=capabilities'),
    env: { APP_ENV: 'live', OTP_HMAC_SECRET: baseSecret }
  });
  assert.equal(capLiveRes.status, 200);
  const capLive = await capLiveRes.json();
  assert.equal(capLive.zalo, false);
  assert.equal(capLive.zaloPilotSim, false);
  assert.equal(capLive.pilotSimBannedOnLive, true);

  // 3. POST send with channel='zalo' OR channel='zalo_pilot_sim' on Live without ZNS credentials -> 503 ZALO_ZNS_NOT_CONFIGURED_ON_LIVE, ZERO OTP leaked
  for (const ch of ['zalo', 'zalo_pilot_sim']) {
    for (const liveEnv of [
      { TT_SEC_KV: kv, OTP_HMAC_SECRET: baseSecret, APP_ENV: 'live', ZALO_OTP_PILOT_MODE: '1' },
      { TT_SEC_KV: kv, OTP_HMAC_SECRET: baseSecret, DATA_ENV: 'live' },
      { TT_SEC_KV: kv, OTP_HMAC_SECRET: baseSecret, ENVIRONMENT: 'live' },
      { TT_SEC_KV: kv, OTP_HMAC_SECRET: baseSecret } // production host ctv.timestravel.vn without pilot flag
    ]) {
      const res = await otpMod.onRequestPost({
        request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
          method: 'POST',
          body: JSON.stringify({
            action: 'send',
            email: 'live.ctv@example.com',
            phone: '0912345678',
            fullName: 'CTV Live',
            channel: ch
          })
        }),
        env: liveEnv,
        nowMs: 1_770_000_000_000
      });
      assert.equal(res.status, 503, `Expected 503 for channel=${ch} on Live`);
      const json = await res.json();
      assert.equal(json.ok, false);
      assert.equal(json.error, 'ZALO_ZNS_NOT_CONFIGURED_ON_LIVE');
      assert.equal(json.pilotSimBannedOnLive, true);
      assert.equal(json.pilotOtp, undefined, 'MUST NEVER leak pilotOtp on Live');
      assert.equal(json.otpChallengeToken, undefined, 'MUST NEVER mint OTP challenge when ZNS missing on Live');
    }
  }

  // 4. Live WITH Production ZNS credentials calls Zalo OpenAPI ZNS adapter (EVEN if client sends channel='zalo_pilot_sim'), 0 pilotOtp leak
  const znsCalls = [];
  const znsFetcher = async (url, init = {}) => {
    znsCalls.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body || '{}') });
    return new Response(JSON.stringify({ error: 0, message: 'Success' }), { status: 200 });
  };
  const liveZnsRes = await otpMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
      method: 'POST',
      body: JSON.stringify({
        action: 'send',
        email: 'zns.ctv@example.com',
        phone: '0988776655',
        fullName: 'Nguyen ZNS',
        staffCode: 'SALES08',
        channel: 'zalo_pilot_sim'
      })
    }),
    env: {
      TT_SEC_KV: kv,
      OTP_HMAC_SECRET: baseSecret,
      APP_ENV: 'live',
      ZALO_ZNS_ACCESS_TOKEN: 'prod_zns_token_123',
      ZALO_OTP_TEMPLATE_ID: 'tpl_prod_otp_99'
    },
    fetcher: znsFetcher,
    nowMs: 1_770_000_000_000
  });
  assert.equal(liveZnsRes.status, 200);
  const liveZnsJson = await liveZnsRes.json();
  assert.equal(liveZnsJson.ok, true);
  assert.equal(liveZnsJson.channel, 'zalo');
  assert.equal(liveZnsJson.deliveryMode, 'ZALO_ZNS');
  assert.equal(liveZnsJson.pilotOtp, undefined, 'Production ZNS must NEVER expose pilotOtp');
  assert.equal(znsCalls.length, 1);
  assert.equal(znsCalls[0].url, 'https://business.openapi.zalo.me/message/template');
  assert.equal(znsCalls[0].headers.access_token, 'prod_zns_token_123');
  assert.equal(znsCalls[0].body.phone, '84988776655');
  assert.equal(znsCalls[0].body.template_id, 'tpl_prod_otp_99');
  assert.match(String(znsCalls[0].body.template_data.otp), /^\d{6}$/);

  // 5. Pilot / localhost environment still allows Pilot simulation cleanly
  const pilotRes = await otpMod.onRequestPost({
    request: new Request('http://localhost:8788/api/ctv-otp', {
      method: 'POST',
      body: JSON.stringify({
        action: 'send',
        email: 'pilot.local@example.com',
        phone: '0911223344',
        fullName: 'Pilot User',
        channel: 'zalo_pilot_sim'
      })
    }),
    env: {
      TT_SEC_KV: kv,
      OTP_HMAC_SECRET: baseSecret,
      APP_ENV: 'pilot'
    },
    nowMs: 1_770_000_010_000
  });
  assert.equal(pilotRes.status, 200);
  const pilotJson = await pilotRes.json();
  assert.equal(pilotJson.deliveryMode, 'PILOT_SIMULATED');
  assert.match(String(pilotJson.pilotOtp || ''), /^\d{6}$/);

  const pilotVerify = await otpMod.onRequestPost({
    request: new Request('http://localhost:8788/api/ctv-otp', {
      method: 'POST',
      body: JSON.stringify({
        action: 'verify',
        email: 'pilot.local@example.com',
        phone: '0911223344',
        otpCode: pilotJson.pilotOtp,
        otpChallengeToken: pilotJson.otpChallengeToken
      })
    }),
    env: { TT_SEC_KV: kv, OTP_HMAC_SECRET: baseSecret, APP_ENV: 'pilot' },
    nowMs: 1_770_000_020_000
  });
  assert.equal(pilotVerify.status, 200);
  assert.equal((await pilotVerify.json()).verified, true);
});

test('v6.8.30 [TC02] #3.1/#3.4 ctv-register: valid 7-char referral + OTP -> auto-approved C0001 + Q2; no referral -> PENDING_ADMIN_APPROVAL; Q1 duplicate phone -> 409 DUPLICATE_PHONE_BLOCKED; Q3 self-referral blocked', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const otpMod = await importEsm('functions', 'api', 'ctv-otp.js');
  const regMod = await importEsm('functions', 'api', 'ctv-register.js');
  edgeAuth.clearEdgeAuthCachesForTest();
  otpMod.clearOtpRamCacheForTest();

  const { pem, pubJwk, kid } = makeRsa('kid-v6830-reg');
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const kv = makeMockKv();
  const env = {
    TT_SEC_KV: kv,
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v6830-sess-secret',
    OTP_HMAC_SECRET: 'v6830-otp-secret',
    APP_ENV: 'pilot'
  };

  // Seed referring staff with phone so Q3 self-referral by phone can be verified
  plat.setDoc('portal_admins/sales08@timestravel.vn', {
    email: 'sales08@timestravel.vn',
    name: 'Nguyễn Thị Hồng Hoa (Ngọc Hoa)',
    staffRole: 'sales',
    staffCode: 'SALES08',
    phone: '0908888888',
    active: true,
    emailVerified: true
  });

  async function mintOtpProof({ email, phone, staffCode = '' }) {
    const sendRes = await otpMod.onRequestPost({
      request: new Request('http://localhost:8788/api/ctv-otp', {
        method: 'POST',
        body: JSON.stringify({
          action: 'send',
          email,
          phone,
          fullName: 'Test CTV',
          staffCode,
          channel: 'zalo_pilot_sim'
        })
      }),
      env,
      fetcher: plat.fetcher
    });
    const sj = await sendRes.json();
    const verRes = await otpMod.onRequestPost({
      request: new Request('http://localhost:8788/api/ctv-otp', {
        method: 'POST',
        body: JSON.stringify({
          action: 'verify',
          email,
          phone,
          otpCode: sj.pilotOtp,
          otpChallengeToken: sj.otpChallengeToken
        })
      }),
      env,
      fetcher: plat.fetcher
    });
    const vj = await verRes.json();
    return vj.otpProofToken;
  }

  // 1. Valid 7-char staff referral (SALES08) + verified OTP -> auto-approved + canonical C0001 + referralEligibleForSalesPoint: true
  const proof1 = await mintOtpProof({ email: 'ctv.first@example.com', phone: '0912000001', staffCode: 'SALES08' });
  const jwt1 = await mintJwt(edgeAuth, pem, kid, { uid: 'uid_ctv_1', email: 'ctv.first@example.com' });
  const r1 = await regMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-register', {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt1}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'CTV Mot',
        phone: '0912000001',
        staffCode: 'SALES08',
        otpProofToken: proof1
      })
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(r1.status, 200);
  const j1 = await r1.json();
  assert.equal(j1.ok, true);
  assert.equal(j1.approvalStatus, 'APPROVED');
  assert.equal(j1.adminQueueStatus, 'APPROVED');
  assert.equal(j1.ctvApproved, true);
  assert.equal(j1.ctvCode, 'C0001');
  assert.equal(j1.profileCode, 'C0001');
  assert.equal(j1.referredByStaffCode, 'SALES08');
  assert.equal(j1.referredByEmail, 'sales08@timestravel.vn');
  assert.equal(j1.referralEligibleForSalesPoint, true);
  assert.ok(r1.headers.get('Set-Cookie')?.includes('tt_ctv_sess='));

  const idx1 = plat.getDoc('ops_lookup_index/phone__0912000001');
  assert.equal(idx1.ctvUid, 'uid_ctv_1');
  assert.equal(idx1.ctvCode, 'C0001');
  assert.equal(idx1.normalizedPhone, '0912000001');

  // 2. Duplicate phone (Q1): Another CTV trying to register with same phone (+84912000001) -> 409 DUPLICATE_PHONE_BLOCKED + Quarantine flag + NO referral reward
  const proofDup = await mintOtpProof({ email: 'ctv.dup@example.com', phone: '+84 912 000 001', staffCode: 'SALES08' });
  const jwtDup = await mintJwt(edgeAuth, pem, kid, { uid: 'uid_ctv_dup', email: 'ctv.dup@example.com' });
  const rDup = await regMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-register', {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwtDup}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'CTV Trung So',
        phone: '+84 912 000 001',
        staffCode: 'SALES08',
        otpProofToken: proofDup
      })
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rDup.status, 409);
  const jDup = await rDup.json();
  assert.equal(jDup.ok, false);
  assert.equal(jDup.error, 'DUPLICATE_PHONE_BLOCKED');
  assert.equal(jDup.quarantineStatus, 'DUPLICATE_PHONE_REVIEW');
  assert.equal(jDup.referralEligibleForSalesPoint, false);
  assert.equal(plat.getDoc('portal_sales_rewards/sales_act_uid_ctv_dup'), null, 'Duplicate phone MUST NEVER create sales referral reward');
  assert.equal(plat.getDoc('ops_lookup_index/phone__0912000001').quarantineStatus, 'DUPLICATE_PHONE_REVIEW');

  // 3. No referral code -> PENDING_ADMIN_APPROVAL routed to Admin queue (referralEligibleForSalesPoint: false, clears cookie)
  const proofNoRef = await mintOtpProof({ email: 'ctv.noref@example.com', phone: '0912000002', staffCode: '' });
  const jwtNoRef = await mintJwt(edgeAuth, pem, kid, { uid: 'uid_ctv_noref', email: 'ctv.noref@example.com' });
  const rNoRef = await regMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-register', {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwtNoRef}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'CTV Khong Ma',
        phone: '0912000002',
        staffCode: '',
        otpProofToken: proofNoRef
      })
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rNoRef.status, 200);
  const jNoRef = await rNoRef.json();
  assert.equal(jNoRef.ok, true);
  assert.equal(jNoRef.ctvApproved, false);
  assert.equal(jNoRef.approvalStatus, 'PENDING_APPROVAL');
  assert.equal(jNoRef.adminQueueStatus, 'PENDING_ADMIN_APPROVAL');
  assert.equal(jNoRef.routingQueue, 'ADMIN_APPROVAL_QUEUE');
  assert.equal(jNoRef.referralEligibleForSalesPoint, false);
  assert.equal(jNoRef.ctvCode, 'C0002');
  assert.ok(rNoRef.headers.get('Set-Cookie')?.includes('Max-Age=0'));

  // 4. Q3 Self-referral blocked: (a) matching staff email AND (b) matching staff own phone
  const proofSelfMail = await mintOtpProof({ email: 'sales08@timestravel.vn', phone: '0912000003', staffCode: 'SALES08' });
  const jwtSelfMail = await mintJwt(edgeAuth, pem, kid, { uid: 'uid_self_email', email: 'sales08@timestravel.vn' });
  const rSelfMail = await regMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-register', {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwtSelfMail}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Self Email',
        phone: '0912000003',
        staffCode: 'SALES08',
        otpProofToken: proofSelfMail
      })
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rSelfMail.status, 403);
  const jSelfMail = await rSelfMail.json();
  assert.equal(jSelfMail.error, 'Q3_SELF_REFERRAL_BLOCKED');
  assert.equal(jSelfMail.referralEligibleForSalesPoint, false);

  const proofSelfPhone = await mintOtpProof({ email: 'other.alias@gmail.com', phone: '0908888888', staffCode: 'SALES08' });
  const jwtSelfPhone = await mintJwt(edgeAuth, pem, kid, { uid: 'uid_self_phone', email: 'other.alias@gmail.com' });
  const rSelfPhone = await regMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-register', {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwtSelfPhone}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Self Phone',
        phone: '0908888888',
        staffCode: 'SALES08',
        otpProofToken: proofSelfPhone
      })
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rSelfPhone.status, 403);
  const jSelfPhone = await rSelfPhone.json();
  assert.equal(jSelfPhone.error, 'Q3_SELF_REFERRAL_BLOCKED');
  assert.equal(jSelfPhone.referralEligibleForSalesPoint, false);
});

test('v6.8.30 [TC03] #3.2 Canonical C0001..C9999 -> C10000, D0001, K0001 formatting (no yearly reset) & ops-customers create', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const loyaltyCore = await importEsm('functions', '_lib', 'loyaltyCore.js');
  const custMod = await importEsm('functions', 'api', 'ops-customers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  // Direct canonical formatter checks (4 digits up to 9999, 5 digits from 10000, never resets yearly)
  assert.equal(loyaltyCore.formatCanonicalCdkCode('ctv', 1), 'C0001');
  assert.equal(loyaltyCore.formatCanonicalCdkCode('ctv', 9999), 'C9999');
  assert.equal(loyaltyCore.formatCanonicalCdkCode('ctv', 10000), 'C10000');
  assert.equal(loyaltyCore.formatCanonicalCdkCode('agency', 1), 'D0001');
  assert.equal(loyaltyCore.formatCanonicalCdkCode('agency', 10000), 'D10000');
  assert.equal(loyaltyCore.formatCanonicalCdkCode('retail', 1), 'K0001');
  assert.equal(loyaltyCore.formatCanonicalCdkCode('retail', 10000), 'K10000');
  assert.equal(loyaltyCore.isCanonicalCdkCode('C0001'), true);
  assert.equal(loyaltyCore.isCanonicalCdkCode('C10000'), true);
  assert.equal(loyaltyCore.isCanonicalCdkCode('KH0001'), false);
  assert.equal(loyaltyCore.isCanonicalCdkCode('CTV0001'), false);

  const { pem, pubJwk, kid } = makeRsa('kid-v6830-cdk-create');
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = {
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem
  };
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' });
  plat.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com',
    name: 'Mai Khánh Linh',
    staffRole: 'super_admin',
    active: true
  });
  // Seed C counter at 9999 to verify C9999 -> C10000 rollover!
  plat.setDoc('ops_counters/pilot_PROFILE_C', {
    counterId: 'pilot_PROFILE_C',
    dataEnv: 'pilot',
    prefix: 'PROFILE_C',
    startNumber: 1,
    currentSeq: 9999
  });

  const saJwt = await mintJwt(edgeAuth, pem, kid, {
    uid: 'u_sa',
    email: 'book.timestravel@gmail.com',
    role: 'super_admin',
    isSuperAdmin: true
  });

  const callCust = (body) => custMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-customers', {
      method: 'POST',
      headers: { Authorization: `Bearer ${saJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }),
    env,
    fetcher: plat.fetcher
  });

  // C10000 rollover + legacy code preservation + canonical phone lookup index
  const c10kRes = await (await callCust({
    action: 'create',
    customer: {
      customerType: 'CTV',
      defaultGuestRepName: 'CTV Rollover 10K',
      phone: '0933100000',
      legacyCode: 'CTV9999_OLD'
    }
  })).json();
  assert.equal(c10kRes.ok, true);
  assert.equal(c10kRes.customer.profileCode, 'C10000');
  assert.equal(c10kRes.customer.customerCode, 'C10000');
  assert.deepEqual(c10kRes.customer.legacyCustomerCodes, ['CTV9999_OLD']);
  assert.equal(plat.getDoc('ops_lookup_index/phone__0933100000').profileCode, 'C10000');

  const d1Res = await (await callCust({
    action: 'create',
    customer: { customerType: 'AGENCY', defaultGuestRepName: 'Đại Lý 01', phone: '0933200001' }
  })).json();
  assert.equal(d1Res.customer.profileCode, 'D0001');

  const k1Res = await (await callCust({
    action: 'create',
    customer: { customerType: 'RETAIL', defaultGuestRepName: 'Khách Lẻ 01', phone: '0933300001' }
  })).json();
  assert.equal(k1Res.customer.profileCode, 'K0001');
});

test('v6.8.30 [TC04] #3.2/#3.3 migrate_cdk_codes: dryRun + apply idempotency + ops_lookup_index/phone__* + DUPLICATE_PHONE_REVIEW Quarantine preserving legacy codes & links', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const custMod = await importEsm('functions', 'api', 'ops-customers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = makeRsa('kid-v6830-migrate');
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = {
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem
  };
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' });
  plat.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com',
    name: 'Mai Khánh Linh',
    staffRole: 'super_admin',
    active: true
  });
  plat.setDoc('portal_admins/sales08@timestravel.vn', {
    email: 'sales08@timestravel.vn',
    name: 'Ngọc Hoa',
    staffRole: 'sales',
    active: true
  });

  // Seed legacy & already-canonical profiles + duplicate phone pairs
  plat.setDoc('ops_customers/CUS_CTV_LEGACY', {
    customerId: 'CUS_CTV_LEGACY',
    customerCode: 'KH0001',
    customerType: 'CTV',
    defaultGuestRepName: 'CTV Cu',
    ctvUid: 'uid_linked_ctv',
    phone: '0901111111',
    email: 'ctv.cu@test.vn',
    notes: 'Keep link intact',
    dataEnv: 'pilot',
    active: true,
    createdAt: '2026-01-01T00:00:00Z'
  });
  plat.setDoc('ops_customers/CUS_AGY_LEGACY', {
    customerId: 'CUS_AGY_LEGACY',
    customerCode: 'DL0009',
    customerType: 'AGENCY',
    defaultGuestRepName: 'Dai Ly Cu',
    phone: '0902222222',
    dataEnv: 'pilot',
    active: true,
    createdAt: '2026-01-02T00:00:00Z'
  });
  plat.setDoc('ops_customers/CUS_DUP_A', {
    customerId: 'CUS_DUP_A',
    customerCode: '',
    customerType: 'RETAIL',
    defaultGuestRepName: 'Khach Trung A',
    phone: '0903333333',
    email: 'dup.a@test.vn',
    dataEnv: 'pilot',
    active: true,
    createdAt: '2026-01-03T00:00:00Z'
  });
  plat.setDoc('ops_customers/CUS_DUP_B', {
    customerId: 'CUS_DUP_B',
    customerCode: 'KH0055',
    customerType: 'RETAIL',
    defaultGuestRepName: 'Khach Trung B',
    phone: '+84 903 333 333',
    email: 'dup.b@test.vn',
    dataEnv: 'pilot',
    active: true,
    createdAt: '2026-01-04T00:00:00Z'
  });
  plat.setDoc('ops_customers/CUS_ALREADY_CANON', {
    customerId: 'CUS_ALREADY_CANON',
    profileCode: 'C0042',
    customerCode: 'C0042',
    customerType: 'CTV',
    defaultGuestRepName: 'CTV Da Chuan',
    phone: '0904444444',
    dataEnv: 'pilot',
    active: true,
    createdAt: '2026-01-05T00:00:00Z'
  });
  plat.setDoc('portal_ctv_accounts/uid_ctv_legacy_7', {
    uid: 'uid_ctv_legacy_7',
    ctvCode: 'CTV0007',
    fullName: 'CTV Portal Cu',
    phone: '0905555555',
    email: 'portal.cu@test.vn',
    referredBySalesCode: 'SALES08',
    approvalStatus: 'APPROVED',
    active: true,
    createdAt: '2026-01-06T00:00:00Z'
  });
  plat.setDoc('portal_ctv_accounts/uid_ctv_dup_phone', {
    uid: 'uid_ctv_dup_phone',
    ctvCode: 'CTV0008',
    fullName: 'CTV Trung SDT',
    phone: '0906666666',
    email: 'ctv.dup6@test.vn',
    referredBySalesCode: 'SALES08',
    approvalStatus: 'APPROVED',
    active: true,
    createdAt: '2026-01-07T00:00:00Z'
  });
  plat.setDoc('ops_customers/CUS_DUP_WITH_CTV', {
    customerId: 'CUS_DUP_WITH_CTV',
    customerCode: 'KH0088',
    customerType: 'CTV',
    ctvUid: '',
    defaultGuestRepName: 'Ho So Trung SDT CTV',
    phone: '0906666666',
    dataEnv: 'pilot',
    active: true,
    createdAt: '2026-01-08T00:00:00Z'
  });

  const saJwt = await mintJwt(edgeAuth, pem, kid, {
    uid: 'u_sa',
    email: 'book.timestravel@gmail.com',
    role: 'super_admin',
    isSuperAdmin: true
  });
  const salesJwt = await mintJwt(edgeAuth, pem, kid, {
    uid: 'u_sales',
    email: 'sales08@timestravel.vn',
    role: 'sales'
  });

  const callCust = (jwt, body) => custMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-customers', {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }),
    env,
    fetcher: plat.fetcher
  });

  // 0. Non-admin sales is forbidden from running migration
  const forbRes = await callCust(salesJwt, { action: 'migrate_cdk_codes', dryRun: true });
  assert.equal(forbRes.status, 403);

  // 1. Dry-run makes 0 writes and previews canonical codes (starting after C0042!) + duplicate phones
  const dryRes = await (await callCust(saJwt, { action: 'migrate_cdk_codes', dryRun: true, dataEnv: 'pilot' })).json();
  assert.equal(dryRes.ok, true);
  assert.equal(dryRes.dryRun, true);
  assert.equal(dryRes.applied, false);
  assert.equal(dryRes.migratedCustomers, 5);
  assert.equal(dryRes.migratedCtvs, 2);
  assert.equal(dryRes.skippedAlreadyCanonical, 1);
  assert.deepEqual(dryRes.duplicatePhones.sort(), ['0903333333', '0906666666']);
  assert.equal(dryRes.quarantinedCount, 4);
  assert.equal(plat.getStats().commitCount, 0, 'dryRun MUST perform 0 Firestore commits');

  // 2. Apply run #1: migrates legacy codes, writes phone indexes, quarantines duplicate phones without blind merge
  const apply1 = await (await callCust(saJwt, { action: 'migrate_cdk_codes', apply: true, dataEnv: 'pilot' })).json();
  assert.equal(apply1.ok, true);
  assert.equal(apply1.dryRun, false);
  assert.equal(apply1.applied, true);
  assert.equal(apply1.idempotentNoOp, false);
  assert.equal(apply1.migratedCustomers, 5);
  assert.equal(apply1.migratedCtvs, 2);
  assert.equal(apply1.newlyQuarantinedCount, 4);
  assert.equal(apply1.phoneIndexesWritten, 6);

  // Already-canonical C0042 MUST NEVER be overwritten
  assert.equal(plat.getDoc('ops_customers/CUS_ALREADY_CANON').profileCode, 'C0042');

  // Legacy customer CTV gets C0043 (continuing after C0042!), preserves KH0001 in legacyCustomerCodes & keeps ctvUid/notes links
  const migCtvCust = plat.getDoc('ops_customers/CUS_CTV_LEGACY');
  assert.equal(migCtvCust.profileCode, 'C0043');
  assert.equal(migCtvCust.customerCode, 'C0043');
  assert.deepEqual(migCtvCust.legacyCustomerCodes, ['KH0001']);
  assert.equal(migCtvCust.ctvUid, 'uid_linked_ctv');
  assert.equal(migCtvCust.notes, 'Keep link intact');

  // Legacy agency gets D0001 & preserves DL0009
  const migAgy = plat.getDoc('ops_customers/CUS_AGY_LEGACY');
  assert.equal(migAgy.profileCode, 'D0001');
  assert.deepEqual(migAgy.legacyCustomerCodes, ['DL0009']);

  // Duplicate phone pair (CUS_DUP_A & CUS_DUP_B): BOTH preserved (not merged!), BOTH quarantined, legacy KH0055 preserved
  const dupA = plat.getDoc('ops_customers/CUS_DUP_A');
  const dupB = plat.getDoc('ops_customers/CUS_DUP_B');
  assert.equal(dupA.profileCode, 'K0001');
  assert.equal(dupB.profileCode, 'K0002');
  assert.equal(dupA.quarantineStatus, 'DUPLICATE_PHONE_REVIEW');
  assert.equal(dupA.quarantineReason, 'DUPLICATE_PHONE');
  assert.equal(dupB.quarantineStatus, 'DUPLICATE_PHONE_REVIEW');
  assert.equal(dupB.quarantineReason, 'DUPLICATE_PHONE');
  assert.deepEqual(dupB.legacyCustomerCodes, ['KH0055']);
  assert.equal(dupA.email, 'dup.a@test.vn');
  assert.equal(dupB.email, 'dup.b@test.vn');

  // Cross-collection duplicate phone pair (uid_ctv_dup_phone & CUS_DUP_WITH_CTV): BOTH quarantined, links & legacy codes intact
  const dupCtvAcc = plat.getDoc('portal_ctv_accounts/uid_ctv_dup_phone');
  const dupCtvCust = plat.getDoc('ops_customers/CUS_DUP_WITH_CTV');
  assert.match(dupCtvAcc.ctvCode, /^C\d{4,}$/);
  assert.deepEqual(dupCtvAcc.legacyCustomerCodes, ['CTV0008']);
  assert.equal(dupCtvAcc.referredBySalesCode, 'SALES08');
  assert.equal(dupCtvAcc.quarantineStatus, 'DUPLICATE_PHONE_REVIEW');
  assert.equal(dupCtvCust.quarantineStatus, 'DUPLICATE_PHONE_REVIEW');
  assert.deepEqual(dupCtvCust.legacyCustomerCodes, ['KH0088']);

  // Lookup indexes ops_lookup_index/phone__{normalizedPhone} written for unique & duplicate phones
  const idxUnique = plat.getDoc('ops_lookup_index/phone__0901111111');
  assert.equal(idxUnique.profileCode, 'C0043');
  assert.equal(idxUnique.quarantineStatus, '');
  const idxDup = plat.getDoc('ops_lookup_index/phone__0903333333');
  assert.equal(idxDup.quarantineStatus, 'DUPLICATE_PHONE_REVIEW');
  assert.equal(idxDup.quarantineReason, 'DUPLICATE_PHONE');
  assert.equal(idxDup.duplicateCount, 2);

  // Snapshot counters after Apply #1
  const cSeqAfter1 = plat.getDoc('ops_counters/pilot_PROFILE_C').currentSeq;
  const dSeqAfter1 = plat.getDoc('ops_counters/pilot_PROFILE_D').currentSeq;
  const kSeqAfter1 = plat.getDoc('ops_counters/pilot_PROFILE_K').currentSeq;
  const commitsAfter1 = plat.getStats().commitCount;

  // 3. Apply run #2 (Idempotency check): 0 new allocations, 0 overwritten codes, 0 commits!
  const apply2 = await (await callCust(saJwt, { action: 'migrate_cdk_codes', apply: true, dataEnv: 'pilot' })).json();
  assert.equal(apply2.ok, true);
  assert.equal(apply2.idempotentNoOp, true);
  assert.equal(apply2.migratedCustomers, 0);
  assert.equal(apply2.migratedCtvs, 0);
  assert.equal(apply2.newlyQuarantinedCount, 0);
  assert.equal(apply2.phoneIndexesWritten, 0);
  assert.equal(plat.getDoc('ops_counters/pilot_PROFILE_C').currentSeq, cSeqAfter1);
  assert.equal(plat.getDoc('ops_counters/pilot_PROFILE_D').currentSeq, dSeqAfter1);
  assert.equal(plat.getDoc('ops_counters/pilot_PROFILE_K').currentSeq, kSeqAfter1);
  assert.equal(plat.getStats().commitCount, commitsAfter1, 'Re-running migrate_cdk_codes MUST be a 0-commit no-op');
});

test('v6.8.30 [TC05] Hygiene: Zero Unicode Emoji across all Batch 3 w3b owned files', () => {
  const emojiRx = /\p{Extended_Pictographic}/u;
  const files = [
    'functions/api/ctv-otp.js',
    'functions/api/ctv-register.js',
    'functions/api/ops-customers.js',
    'tests/v6830_zalo_otp_cdk_migration.test.cjs'
  ];
  for (const rel of files) {
    const content = fs.readFileSync(resolveRepo(rel), 'utf8');
    assert.equal(emojiRx.test(content), false, `Zero-Emoji violation in ${rel}`);
  }
});
