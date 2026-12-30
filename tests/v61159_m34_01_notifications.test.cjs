'use strict';

/**
 * Times Travel CTV v6.11.59 — M34.01 Backend Comprehensive Test Suite (Worker w1-m3401-backend)
 * Covers:
 *  TC01: CTV & Retail submit-ticket 3-channel dispatch (channel=web & ROOM_INQUIRY STILL send Email 0-Cc + Bell/Stamp + 0-PII Web Push),
 *        sourceType CTV vs RETAIL, publicTrackTokenHash only in Firestore (0 plaintext), 300s encrypted KV replay for publicTrackUrl.
 *  TC02: Smart Sales routing (?ref= referralStaffCode, ops_customers phone/email, server-side quoteShareToken anti-spoofing,
 *        UNASSIGNED -> Founder queue 0 broadcast -> assign_ctv_request notifies ONLY new Sales & respects Pilot Firewall).
 *  TC03: get_public_track_request (0 internal leak), ctv_confirm_request (updates existing doc to 'Khách đã chốt — chờ Sales xử lý',
 *        0 new doc, 0 TIMESBK, idempotent double-click, 403 wrong token/CTV), ctv_reply_request (appends publicReplies, idempotent
 *        by clientRequestId, genuine 2nd reply on SAME requestCode STILL fires 3 channels; routed on both /api/submit-ticket & /api/ops-comments).
 *  TC04: ops-comments.js check_notif_stamp (per-actor byRecipient rev, 0 Thundering Herd, CTV 403 blocked) + targetRole==='founder'
 *        matching founder@timestravel.vn, book.timestravel@gmail.com & SuperAdmin while blocking Sales/CTV.
 *  TC05: /q/<token> SSR: Standard Times Travel quote renders CTA (Gửi yêu cầu / Chốt đơn / Phản hồi + publicTrackUrl) vs
 *        isCustomBrand===true preserves 100% CTV white-label (0 Times Travel, 0 CTA).
 *  TC06: Policy hygiene (0 Unicode Emoji, 0 external CDN, 0 github.io across all 5 owned files).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));
const readText = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)/i;

const SHARED_RSA = (() => {
  const kid = 'kid-v61159-m3401';
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
})();

async function mintJwt(edgeAuth, { uid, email, name = '', role = 'ctv', isSuperAdmin = false }) {
  const now = Math.floor(Date.now() / 1000);
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      user_id: uid,
      email,
      name,
      role,
      isSuperAdmin,
      iat: now - 10,
      exp: now + 3600
    },
    SHARED_RSA.pem,
    { kid: SHARED_RSA.kid }
  );
}

function makeMockKv() {
  const store = new Map();
  return {
    store,
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async put(k, v) { store.set(k, String(v)); },
    async delete(k) { store.delete(k); }
  };
}

function decodeBase64UrlToUtf8(b64u) {
  const norm = String(b64u || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
  return Buffer.from(norm + pad, 'base64').toString('utf8');
}

function makeFullMockPlatform(edgeAuth) {
  const docs = new Map();
  let txSeq = 1;
  const gmailSent = [];
  const fcmSent = [];

  const setDoc = (rel, data) => docs.set(rel, structuredClone(data));
  const getDoc = (rel) => (docs.has(rel) ? structuredClone(docs.get(rel)) : null);
  const listCol = (colName) => {
    const out = [];
    for (const [k, v] of docs.entries()) {
      if (k.startsWith(`${colName}/`) && !k.slice(colName.length + 1).includes('/')) {
        out.push({ id: k.slice(colName.length + 1), data: structuredClone(v) });
      }
    }
    return out;
  };

  function toFsDoc(rel, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${rel}`,
      fields,
      updateTime: '2026-12-30T09:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      const bodyStr = String(init.body || '');
      if (bodyStr.includes('grant_type=refresh_token')) {
        return new Response(JSON.stringify({ access_token: 'gmail-access-tok-m3401', expires_in: 3600 }), { status: 200 });
      }
      return new Response(JSON.stringify({ access_token: 'sa-tok-m3401', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), { status: 200 });
    }
    if (url.includes('gmail.googleapis.com/gmail/v1/users/me/messages/send')) {
      const payload = JSON.parse(init.body || '{}');
      const mimeText = decodeBase64UrlToUtf8(payload.raw || '');
      gmailSent.push({ raw: payload.raw || '', mimeText });
      return new Response(JSON.stringify({ id: `gm_${gmailSent.length}`, threadId: `th_${gmailSent.length}` }), { status: 200 });
    }
    if (url.includes('fcm.googleapis.com/v1/projects/')) {
      const payload = JSON.parse(init.body || '{}');
      fcmSent.push(payload.message || {});
      return new Response(JSON.stringify({ name: `projects/timestravelctv/messages/fcm_${fcmSent.length}` }), { status: 200 });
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
        if (docs.has(rel)) return { found: toFsDoc(rel, docs.get(rel)) };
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
          const parsed = edgeAuth.parseFirestoreDoc({ fields: w.update.fields || {} }) || {};
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const cur = structuredClone(docs.get(rel));
            for (const fp of w.updateMask.fieldPaths) cur[fp] = parsed[fp];
            docs.set(rel, cur);
          } else {
            docs.set(rel, parsed);
          }
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }
    if (url.includes('/documents/')) {
      const u = new URL(url);
      const after = u.pathname.split('/documents/')[1] || '';
      const segs = after.split('/').filter(Boolean).map(decodeURIComponent);
      if (method === 'GET' && segs.length === 1) {
        const col = segs[0];
        const documents = listCol(col).map((entry) => toFsDoc(`${col}/${entry.id}`, entry.data));
        return new Response(JSON.stringify({ documents }), { status: 200 });
      }
      if (method === 'GET' && segs.length === 2) {
        const rel = `${segs[0]}/${segs[1]}`;
        if (!docs.has(rel)) return new Response('{}', { status: 404 });
        return new Response(JSON.stringify(toFsDoc(rel, docs.get(rel))), { status: 200 });
      }
      if (method === 'PATCH' && segs.length === 2) {
        const rel = `${segs[0]}/${segs[1]}`;
        const parsed = edgeAuth.parseFirestoreDoc(JSON.parse(init.body || '{}')) || {};
        const mask = u.searchParams.getAll('updateMask.fieldPaths');
        if (mask.length && docs.has(rel)) {
          const cur = structuredClone(docs.get(rel));
          for (const fp of mask) cur[fp] = parsed[fp];
          docs.set(rel, cur);
        } else {
          const prev = docs.has(rel) ? structuredClone(docs.get(rel)) : {};
          docs.set(rel, { ...prev, ...parsed });
        }
        return new Response(JSON.stringify(toFsDoc(rel, docs.get(rel))), { status: 200 });
      }
    }
    return new Response('{}', { status: 404 });
  }

  const kv = makeMockKv();
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    OPS_OAUTH_MASTER_KEY: 'm3401-test-aes-256-master-key-secret-32b',
    GOOGLE_OAUTH_CLIENT_ID: 'gmail-client-id',
    GOOGLE_OAUTH_CLIENT_SECRET: 'gmail-client-secret',
    FCM_WEB_PUSH_VAPID_KEY: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
    TT_SEC_KV: kv,
    PUBLIC_ORIGIN: 'https://ctv.timestravel.vn'
  };

  return { docs, kv, env, gmailSent, fcmSent, setDoc, getDoc, listCol, fetcher };
}

async function seedSystemMailboxAndDevices(db, gmailAdapter, { dataEnv = 'live', pilotAllowlist = '' } = {}) {
  const encTokens = await gmailAdapter.encryptSecretPayload({ refreshToken: 'rt-booking-desk' }, db.env);
  db.setDoc('ops_system_config/default', {
    activeDataEnv: dataEnv,
    killSwitchRealEmailSend: false,
    gmailSendMode: 'live',
    systemNotificationMailboxEmail: 'booking@timestravel.vn',
    pilotEmailAllowlist: pilotAllowlist
  });
  db.setDoc('ops_mail_credentials/booking@timestravel.vn', {
    companyEmail: 'booking@timestravel.vn',
    mailboxScope: 'shared_desk',
    active: true,
    verified: true,
    encryptedTokens: encTokens
  });
  db.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com',
    uid: 'uid-founder-1',
    name: 'Founder Linh',
    staffId: 'NV001',
    staffRole: 'super_admin',
    isSuperAdmin: true,
    active: true
  });
  db.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    uid: 'uid-founder-2',
    name: 'Founder Corp',
    staffId: 'NV001',
    staffRole: 'founder',
    isFounderViewer: true,
    active: true
  });
  db.setDoc('portal_admins/sales08@timestravel.vn', {
    email: 'sales08@timestravel.vn',
    uid: 'uid-sales-08',
    name: 'Ngoc Hoa',
    staffId: 'NV008',
    staffRole: 'sales',
    branchCode: 'VPDN',
    active: true
  });
  db.setDoc('ops_staff_profiles/NV008', {
    staffId: 'NV008',
    uid: 'uid-sales-08',
    email: 'sales08@timestravel.vn',
    fullName: 'Ngoc Hoa',
    referralCodeSource: 'ma_gioi_thieu_tab',
    staffCode: 'TTNV008',
    branchCode: 'VPDN',
    active: true
  });
  db.setDoc('portal_admins/sales09@timestravel.vn', {
    email: 'sales09@timestravel.vn',
    uid: 'uid-sales-09',
    name: 'Minh Thu',
    staffId: 'NV009',
    staffRole: 'sales',
    branchCode: 'VPHN',
    active: true
  });
  db.setDoc('ops_staff_profiles/NV009', {
    staffId: 'NV009',
    uid: 'uid-sales-09',
    email: 'sales09@timestravel.vn',
    fullName: 'Minh Thu',
    referralCodeSource: 'ma_gioi_thieu_tab',
    staffCode: 'TTNV009',
    branchCode: 'VPHN',
    active: true
  });
  db.setDoc('ops_push_devices/dev_sales08', {
    uid: 'uid-sales-08',
    email: 'sales08@timestravel.vn',
    staffId: 'NV008',
    token: 'fcm-token-sales-08',
    dataEnv,
    active: true
  });
  db.setDoc('ops_push_devices/dev_sales09', {
    uid: 'uid-sales-09',
    email: 'sales09@timestravel.vn',
    staffId: 'NV009',
    token: 'fcm-token-sales-09',
    dataEnv,
    active: true
  });
  db.setDoc('ops_push_devices/dev_founder', {
    uid: 'uid-founder-1',
    email: 'book.timestravel@gmail.com',
    staffId: 'NV001',
    staffRole: 'super_admin',
    isSuperAdmin: true,
    token: 'fcm-token-founder',
    dataEnv,
    active: true
  });
}

test('v6.11.59 M34.01 [TC01]: CTV ROOM_INQUIRY & Retail CONFIRM_BOOKING on channel=web send all 3 channels (Email 0-Cc + Bell/Stamp + 0-PII Push), hash-only trackToken & 300s KV replay', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const gmailAdapter = await importEsm('functions', '_lib', 'opsGmailAdapter.js');
  const bridge = await importEsm('functions', '_lib', 'opsCtvNotificationBridge.js');
  const submitMod = await importEsm('functions', 'api', 'submit-ticket.js');
  edgeAuth.clearEdgeAuthCachesForTest();
  bridge.clearNotifStampCacheForTest();
  submitMod.clearTrackReplayCacheForTest();

  const db = makeFullMockPlatform(edgeAuth);
  await seedSystemMailboxAndDevices(db, gmailAdapter, { dataEnv: 'live' });
  db.setDoc('portal_users/uid-ctv-1', {
    uid: 'uid-ctv-1',
    email: 'ctv1@example.com',
    assignedSalesEmail: 'sales08@timestravel.vn',
    assignedSalesStaffId: 'NV008',
    assignedSalesName: 'Ngoc Hoa'
  });

  const ctvJwt = await mintJwt(edgeAuth, { uid: 'uid-ctv-1', email: 'ctv1@example.com', name: 'CTV Mot', role: 'ctv' });

  // 1) CTV ROOM_INQUIRY on channel='web' MUST send Email (0 Cc), Bell + Stamp, AND 0-PII Web Push!
  const ctvRes = await submitMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ctvJwt}`,
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '198.51.100.11'
      },
      body: JSON.stringify({
        intent: 'ROOM_INQUIRY',
        channel: 'web',
        entryPoint: 'hotel',
        clientRequestId: 'req_ctv_inq_web_00001',
        hotelName: 'InterContinental Da Nang',
        roomName: 'Classic Ocean',
        guestName: 'Nguyen Van Khach',
        phone: '0912345678',
        totalVnd: 9500000,
        summary: 'Hoi phong 2 dem thang 1'
      })
    }),
    env: db.env,
    fetcher: db.fetcher,
    nowMs: 1798620000000
  });

  assert.equal(ctvRes.status, 201);
  const ctvJson = await ctvRes.json();
  assert.equal(ctvJson.ok, true);
  assert.equal(ctvJson.sourceType, 'CTV');
  assert.equal(ctvJson.sourceLabel, 'CTV');
  assert.equal(ctvJson.emailDelivery.sent, true, 'channel=web ROOM_INQUIRY must send Email via 3-channel bridge');
  assert.notEqual(ctvJson.emailDelivery.reason, 'ROOM_INQUIRY_NO_EMAIL');
  assert.notEqual(ctvJson.emailDelivery.reason, 'CHANNEL_WEB_BELL_ONLY');
  assert.equal(ctvJson.deliveryLog.email.sent, true);
  assert.equal(ctvJson.deliveryLog.bell.written, true);
  assert.equal(ctvJson.deliveryLog.webPush.sentCount, 1);
  assert.equal(ctvJson.deliveryLog.stamp.status, 'bumped');

  // Verify Email MIME has strictly ZERO Cc / Bcc headers
  assert.equal(db.gmailSent.length, 1);
  const ctvMime = db.gmailSent[0].mimeText;
  assert.match(ctvMime, /^To: sales08@timestravel\.vn\r?$/m);
  assert.doesNotMatch(ctvMime, /^Cc:/im, 'Notification email MUST have ZERO Cc header');
  assert.doesNotMatch(ctvMime, /^Bcc:/im, 'Notification email MUST have ZERO Bcc header');

  // Verify FCM Web Push has ZERO PII (no guest name, no phone, no price)
  assert.equal(db.fcmSent.length, 1);
  const pushStr = JSON.stringify(db.fcmSent[0]);
  assert.doesNotMatch(pushStr, /Nguyen Van Khach|0912345678|9500000|ctv1@example\.com/i);
  assert.equal(db.fcmSent[0].data.ttView, 'ctv_request');

  // 2) Retail guest submission on channel='web': publicTrackUrl returned, ONLY hash persisted, 300s encrypted KV replay!
  const retailCid = 'retail_cid_1234567890abcdef';
  const t0 = 1798621000000;
  const makeRetailReq = (nowMs) => submitMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.12' },
      body: JSON.stringify({
        sourceType: 'RETAIL',
        intent: 'CONFIRM_BOOKING',
        channel: 'web',
        entryPoint: 'hotel',
        clientRequestId: retailCid,
        referralStaffCode: 'TTNV008',
        name: 'Tran Thi Khach Le',
        phone: '0987654321',
        hotelName: 'Shilla Monogram',
        totalVnd: 5400000
      })
    }),
    env: db.env,
    fetcher: db.fetcher,
    nowMs
  });

  const retRes1 = await makeRetailReq(t0);
  assert.equal(retRes1.status, 201);
  const retJson1 = await retRes1.json();
  assert.equal(retJson1.sourceType, 'RETAIL');
  assert.equal(retJson1.sourceLabel, 'Khách lẻ');
  assert.equal(retJson1.assignedSalesEmail, 'sales08@timestravel.vn');
  assert.match(retJson1.publicTrackUrl, /^https:\/\/ctv\.timestravel\.vn\/\?track=[A-Z0-9_-]+&t=[A-Za-z0-9_-]{20,}$/);
  assert.equal(retJson1.trackLinkAlreadyIssued, false);
  assert.equal(retJson1.deliveryLog.email.sent, true);
  assert.equal(retJson1.deliveryLog.webPush.sentCount, 1);

  // Verify Firestore doc stores ONLY SHA-256 hash (0 plaintext token!)
  const parsedUrl = new URL(retJson1.publicTrackUrl);
  const rawToken = parsedUrl.searchParams.get('t');
  const expectedHash = await bridge.hashTrackToken(rawToken);
  const savedOrderDoc = db.getDoc(`portal_orders/${retJson1.requestId}`);
  assert.equal(savedOrderDoc.publicTrackTokenHash, expectedHash);
  assert.equal(JSON.stringify(savedOrderDoc).includes(rawToken), false, 'Plaintext publicTrackToken MUST NEVER be stored in Firestore');

  // Verify KV stores encrypted replay (NOT plaintext rawToken!)
  const kvEntries = Array.from(db.kv.store.entries()).filter(([k]) => k.startsWith('track_replay:'));
  assert.equal(kvEntries.length, 1);
  assert.equal(kvEntries[0][1].startsWith('enc.v1.'), true, 'KV replay entry must be AES-256-GCM encrypted');
  assert.equal(kvEntries[0][1].includes(rawToken), false, 'KV replay entry must not contain plaintext token');

  // Replay within 300s (e.g. +120s) recovers exact same publicTrackUrl cleanly (even after RAM clear!)
  submitMod.clearTrackReplayCacheForTest();
  const retRes2 = await makeRetailReq(t0 + 120_000);
  assert.equal(retRes2.status, 200);
  const retJson2 = await retRes2.json();
  assert.equal(retJson2.idempotentReplay, true);
  assert.equal(retJson2.publicTrackUrl, retJson1.publicTrackUrl);
  assert.equal(retJson2.trackLinkAlreadyIssued, false);

  // Replay AFTER 300s (e.g. +305s) refuses to reissue token
  const retRes3 = await makeRetailReq(t0 + 305_000);
  assert.equal(retRes3.status, 200);
  const retJson3 = await retRes3.json();
  assert.equal(retJson3.idempotentReplay, true);
  assert.equal(retJson3.publicTrackUrl, '');
  assert.equal(retJson3.trackLinkAlreadyIssued, true);
});

test('v6.11.59 M34.01 [TC02]: Smart routing (?ref=, ops_customers, /q/<token> anti-spoof, UNASSIGNED -> Founder -> assign_ctv_request notifies ONLY new Sales)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const gmailAdapter = await importEsm('functions', '_lib', 'opsGmailAdapter.js');
  const bridge = await importEsm('functions', '_lib', 'opsCtvNotificationBridge.js');
  const submitMod = await importEsm('functions', 'api', 'submit-ticket.js');
  const core = await importEsm('functions', '_lib', 'ctvRequestsCore.js');
  edgeAuth.clearEdgeAuthCachesForTest();
  bridge.clearNotifStampCacheForTest();
  submitMod.clearTrackReplayCacheForTest();

  const db = makeFullMockPlatform(edgeAuth);
  await seedSystemMailboxAndDevices(db, gmailAdapter, { dataEnv: 'live' });

  // Seed CRM ops_customers record owned by NV009 (sales09@timestravel.vn)
  db.setDoc('ops_customers/CUST_001', {
    customerId: 'CUST_001',
    dataEnv: 'live',
    phone: '0933445566',
    email: 'khachcu@gmail.com',
    ownerSalesEmail: 'sales09@timestravel.vn',
    ownerSalesStaffId: 'NV009',
    ownerSalesName: 'Minh Thu'
  });

  // Seed a public Times Travel quote owned by sales08@timestravel.vn
  db.setDoc('portal_shared_quotes/tok_tt_quote_real_0123456789', {
    shareToken: 'tok_tt_quote_real_0123456789',
    quoteCode: 'BG000888',
    status: 'active',
    dataEnv: 'live',
    ownerUid: 'uid-sales-08',
    ownerEmail: 'sales08@timestravel.vn',
    ownerName: 'Ngoc Hoa',
    expiresAt: '2027-12-30T00:00:00Z',
    snapshot: { brandMode: 'times', hotelName: 'Empyrean Nha Trang', grandTotal: 9450000 }
  });

  // A) ops_customers phone routing -> sales09@timestravel.vn
  const rCust = await submitMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.21' },
      body: JSON.stringify({
        sourceType: 'RETAIL',
        intent: 'CONFIRM_BOOKING',
        channel: 'web',
        clientRequestId: 'req_crm_route_00000001',
        name: 'Khach CRM Cu',
        phone: '0933445566',
        hotelName: 'Four Points'
      })
    }),
    env: db.env,
    fetcher: db.fetcher
  });
  assert.equal(rCust.status, 201);
  const jCust = await rCust.json();
  assert.equal(jCust.assignedSalesEmail, 'sales09@timestravel.vn');
  assert.equal(jCust.routingSource, 'ops_customers');

  // B) /q/<token> anti-spoofing: client tries to spoof assignedSalesEmail='sales09@timestravel.vn' on sales08's quote!
  const rQuote = await submitMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.22' },
      body: JSON.stringify({
        sourceType: 'RETAIL',
        intent: 'CONFIRM_BOOKING',
        channel: 'web',
        clientRequestId: 'req_quote_antispoof_0001',
        quoteShareToken: 'tok_tt_quote_real_0123456789',
        assignedSalesEmail: 'sales09@timestravel.vn',
        name: 'Khach Quote',
        phone: '0977112233',
        hotelName: 'Empyrean Nha Trang'
      })
    }),
    env: db.env,
    fetcher: db.fetcher
  });
  assert.equal(rQuote.status, 201);
  const jQuote = await rQuote.json();
  assert.equal(jQuote.assignedSalesEmail, 'sales08@timestravel.vn', 'Server quote owner MUST override spoofed client Sales');
  assert.equal(jQuote.routingSource, 'quote_share');
  assert.equal(jQuote.quoteCode, 'BG000888');

  // C) UNASSIGNED guest -> Founder queue (0 broadcast to Sales), then assign_ctv_request -> notifies ONLY newly assigned Sales09
  const emailCountBefore = db.gmailSent.length;
  const fcmCountBefore = db.fcmSent.length;

  const rUn = await submitMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.23' },
      body: JSON.stringify({
        sourceType: 'RETAIL',
        intent: 'ROOM_INQUIRY',
        channel: 'web',
        clientRequestId: 'req_unassigned_founder_01',
        name: 'Khach Moi Chua Gan',
        phone: '0901999888',
        hotelName: 'Silk Path Sapa'
      })
    }),
    env: db.env,
    fetcher: db.fetcher
  });
  assert.equal(rUn.status, 201);
  const jUn = await rUn.json();
  assert.equal(jUn.assignmentStatus, 'UNASSIGNED');
  assert.equal(jUn.routedToFounder, true);
  assert.equal(db.gmailSent.length, emailCountBefore + 1);
  assert.match(db.gmailSent[db.gmailSent.length - 1].mimeText, /^To: book\.timestravel@gmail\.com\r?$/m);
  // Push went ONLY to Founder device, NOT to Sales08 or Sales09!
  const unFcmNew = db.fcmSent.slice(fcmCountBefore);
  assert.equal(unFcmNew.length, 1);
  assert.equal(unFcmNew[0].token, 'fcm-token-founder');

  // Now Founder assigns this request to sales09@timestravel.vn via assign_ctv_request!
  const emailBeforeAssign = db.gmailSent.length;
  const fcmBeforeAssign = db.fcmSent.length;
  const assignRes = await core.dispatchCtvRequestAction('assign_ctv_request', {
    env: db.env,
    saToken: 'sa-tok-m3401',
    actor: { email: 'book.timestravel@gmail.com', name: 'Founder Linh', isSuperAdmin: true, staffRole: 'super_admin' },
    body: {
      requestId: jUn.requestId,
      assignedSalesEmail: 'sales09@timestravel.vn',
      assignedSalesName: 'Minh Thu',
      assignedSalesStaffId: 'NV009'
    },
    config: db.getDoc('ops_system_config/default'),
    fetcher: db.fetcher,
    nowMs: 1798622000000
  });
  assert.equal(assignRes.status, 200);
  const assignJson = await assignRes.json();
  assert.equal(assignJson.ok, true);
  assert.equal(assignJson.reassignmentNotified, true);
  assert.equal(assignJson.deliveryLog.email.sent, true);
  assert.equal(assignJson.deliveryLog.email.to, 'sales09@timestravel.vn');
  assert.equal(assignJson.deliveryLog.bell.written, true);
  assert.equal(assignJson.deliveryLog.webPush.sentCount, 1);

  assert.equal(db.gmailSent.length, emailBeforeAssign + 1);
  assert.match(db.gmailSent[db.gmailSent.length - 1].mimeText, /^To: sales09@timestravel\.vn\r?$/m);
  assert.doesNotMatch(db.gmailSent[db.gmailSent.length - 1].mimeText, /^Cc:/im);
  const assignFcmNew = db.fcmSent.slice(fcmBeforeAssign);
  assert.equal(assignFcmNew.length, 1);
  assert.equal(assignFcmNew[0].token, 'fcm-token-sales-09', 'Push must go ONLY to newly assigned Sales09');

  // D) Pilot Firewall on assign_ctv_request: non-allowlisted Sales08 must be skipped_pilot_firewall (0 Gmail call)
  const pilotCfg = {
    ...db.getDoc('ops_system_config/default'),
    activeDataEnv: 'pilot',
    pilotEmailAllowlist: ['allowed-pilot@timestravel.vn']
  };
  db.setDoc('ops_pilot_ctv_requests/REQ_PILOT_FW_1', {
    requestId: 'REQ_PILOT_FW_1',
    shortCode: 'GIA0099',
    requestCode: 'GIA0099',
    dataEnv: 'pilot',
    isPilotTest: true,
    hotelName: 'Pilot Hotel',
    assignedSalesEmail: '',
    status: 'Mới nhận'
  });
  const emailBeforePilotAssign = db.gmailSent.length;
  const pilotAssignRes = await core.dispatchCtvRequestAction('assign_ctv_request', {
    env: db.env,
    saToken: 'sa-tok-m3401',
    actor: { email: 'book.timestravel@gmail.com', name: 'Founder Linh', isSuperAdmin: true, staffRole: 'super_admin' },
    body: {
      requestId: 'REQ_PILOT_FW_1',
      assignedSalesEmail: 'sales08@timestravel.vn',
      assignedSalesName: 'Ngoc Hoa',
      assignedSalesStaffId: 'NV008'
    },
    config: pilotCfg,
    fetcher: db.fetcher,
    nowMs: 1798622100000
  });
  assert.equal(pilotAssignRes.status, 200);
  const pilotAssignJson = await pilotAssignRes.json();
  assert.equal(pilotAssignJson.deliveryLog.email.status, 'skipped_pilot_firewall');
  assert.equal(pilotAssignJson.deliveryLog.email.sent, false);
  assert.equal(db.gmailSent.length, emailBeforePilotAssign, 'Pilot Firewall must block external Gmail send for non-allowlisted Sales');
});

test('v6.11.59 M34.01 [TC03]: get_public_track_request, ctv_confirm_request & ctv_reply_request (existing doc only, 0 TIMESBK, idempotency, repeat reply notifies, 403 wrong token/CTV)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const gmailAdapter = await importEsm('functions', '_lib', 'opsGmailAdapter.js');
  const bridge = await importEsm('functions', '_lib', 'opsCtvNotificationBridge.js');
  const submitMod = await importEsm('functions', 'api', 'submit-ticket.js');
  const opsCommentsMod = await importEsm('functions', 'api', 'ops-comments.js');
  edgeAuth.clearEdgeAuthCachesForTest();
  bridge.clearNotifStampCacheForTest();
  submitMod.clearTrackReplayCacheForTest();

  const db = makeFullMockPlatform(edgeAuth);
  await seedSystemMailboxAndDevices(db, gmailAdapter, { dataEnv: 'live' });

  // Create initial Retail request routed to sales08@timestravel.vn
  const createRes = await submitMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.31' },
      body: JSON.stringify({
        sourceType: 'RETAIL',
        intent: 'ROOM_INQUIRY',
        channel: 'web',
        clientRequestId: 'req_track_lifecycle_0001',
        referralStaffCode: 'TTNV008',
        name: 'Le Van Khach',
        phone: '0966554433',
        hotelName: 'Bliss Hoi An',
        totalVnd: 4200000
      })
    }),
    env: db.env,
    fetcher: db.fetcher
  });
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  const trackUrl = new URL(created.publicTrackUrl);
  const reqCode = trackUrl.searchParams.get('track');
  const rawToken = trackUrl.searchParams.get('t');

  // Inject sensitive internal note on Firestore doc to prove get_public_track_request NEVER leaks it
  const storedDoc = db.getDoc(`portal_orders/${created.requestId}`);
  storedDoc.internalNotes = [{ noteId: 'int_1', body: 'SECRET_INTERNAL_NET_2900K', internalOnly: true }];
  storedDoc.totalNet = 2900000;
  storedDoc.accountingNote = 'SECRET_KE_TOAN';
  db.setDoc(`portal_orders/${created.requestId}`, storedDoc);

  // 1) Wrong token -> 403 INVALID_TRACK_TOKEN on both endpoints
  const badTrackRes = await submitMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.32' },
      body: JSON.stringify({ action: 'get_public_track_request', requestCode: reqCode, trackToken: 'wrong-token-abcdef123456' })
    }),
    env: db.env,
    fetcher: db.fetcher
  });
  assert.equal(badTrackRes.status, 403);
  assert.equal((await badTrackRes.json()).error, 'INVALID_TRACK_TOKEN');

  // 2) Valid token via /api/ops-comments -> 200 clean view (0 internal leak)
  const goodTrackRes = await opsCommentsMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-comments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.32' },
      body: JSON.stringify({ action: 'get_public_track_request', requestCode: reqCode, trackToken: rawToken })
    }),
    env: db.env,
    fetcher: db.fetcher
  });
  assert.equal(goodTrackRes.status, 200);
  const trackJson = await goodTrackRes.json();
  assert.equal(trackJson.ok, true);
  assert.equal(trackJson.request.requestCode, reqCode);
  assert.equal(trackJson.request.canConfirm, true);
  const trackSerialized = JSON.stringify(trackJson);
  assert.doesNotMatch(trackSerialized, /SECRET_INTERNAL_NET_2900K|SECRET_KE_TOAN|publicTrackTokenHash|totalNet/i);

  // 3) ctv_confirm_request -> updates EXISTING doc, 0 new portal_orders doc, 0 TIMESBK, fires 3 channels KHÁCH CHỐT ĐƠN
  const ordersCountBefore = db.listCol('portal_orders').length;
  const opsOrdersBefore = db.listCol('ops_orders').length;
  const emailBeforeConfirm = db.gmailSent.length;
  const fcmBeforeConfirm = db.fcmSent.length;

  const confirmRes1 = await submitMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.32' },
      body: JSON.stringify({
        action: 'ctv_confirm_request',
        requestCode: reqCode,
        trackToken: rawToken,
        note: 'Toi dong y gia nay, nho giu phong',
        clientRequestId: 'confirm_click_0001'
      })
    }),
    env: db.env,
    fetcher: db.fetcher
  });
  assert.equal(confirmRes1.status, 200);
  const confirmJson1 = await confirmRes1.json();
  assert.equal(confirmJson1.ok, true);
  assert.equal(confirmJson1.idempotentReplay, false);
  assert.equal(confirmJson1.status, 'Khách đã chốt — chờ Sales xử lý');
  assert.equal(confirmJson1.orderCodeCreated, false);
  assert.equal(confirmJson1.linkedOrderCode, '');
  assert.equal(db.listCol('portal_orders').length, ordersCountBefore, 'Confirm MUST NOT create a new request doc');
  assert.equal(db.listCol('ops_orders').length, opsOrdersBefore, 'Confirm MUST NOT auto-create a TIMESBK order');
  assert.equal(db.gmailSent.length, emailBeforeConfirm + 1);
  assert.match(db.gmailSent[db.gmailSent.length - 1].mimeText, /To: sales08@timestravel\.vn/);
  assert.doesNotMatch(db.gmailSent[db.gmailSent.length - 1].mimeText, /^Cc:/im);
  assert.equal(confirmJson1.deliveryLog.email.subject, `KHÁCH CHỐT ĐƠN | [${reqCode}]`);
  assert.equal(db.fcmSent.length, fcmBeforeConfirm + 1);
  assert.equal(db.fcmSent[db.fcmSent.length - 1].data.eventKind, 'confirmed');

  // Double-click confirm -> idempotentReplay=true, 0 extra email/push!
  const confirmRes2 = await opsCommentsMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-comments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.32' },
      body: JSON.stringify({
        action: 'ctv_confirm_request',
        requestCode: reqCode,
        trackToken: rawToken,
        clientRequestId: 'confirm_click_0001'
      })
    }),
    env: db.env,
    fetcher: db.fetcher
  });
  assert.equal(confirmRes2.status, 200);
  const confirmJson2 = await confirmRes2.json();
  assert.equal(confirmJson2.idempotentReplay, true);
  assert.equal(confirmJson2.notified, false);
  assert.equal(db.gmailSent.length, emailBeforeConfirm + 1);

  // 4) ctv_reply_request: reply #1 -> notifies; duplicate clientRequestId -> 0 spam; reply #2 (same requestCode!) -> notifies again!
  const emailBeforeReply = db.gmailSent.length;
  const fcmBeforeReply = db.fcmSent.length;

  const rep1Res = await submitMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.32' },
      body: JSON.stringify({
        action: 'ctv_reply_request',
        requestCode: reqCode,
        trackToken: rawToken,
        message: 'Nho doi sang giuong King giup minh',
        clientRequestId: 'reply_cid_001'
      })
    }),
    env: db.env,
    fetcher: db.fetcher
  });
  assert.equal(rep1Res.status, 200);
  const rep1Json = await rep1Res.json();
  assert.equal(rep1Json.idempotentReplay, false);
  assert.equal(rep1Json.deliveryLog.email.subject, `PHẢN HỒI MỚI | [${reqCode}]`);
  assert.equal(db.gmailSent.length, emailBeforeReply + 1);
  assert.equal(db.fcmSent.length, fcmBeforeReply + 1);

  // Duplicate reply_cid_001 -> no duplicate append & no duplicate email
  const rep1Dup = await opsCommentsMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-comments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.32' },
      body: JSON.stringify({
        action: 'ctv_reply_request',
        requestCode: reqCode,
        trackToken: rawToken,
        message: 'Nho doi sang giuong King giup minh',
        clientRequestId: 'reply_cid_001'
      })
    }),
    env: db.env,
    fetcher: db.fetcher
  });
  const rep1DupJson = await rep1Dup.json();
  assert.equal(rep1DupJson.idempotentReplay, true);
  assert.equal(rep1DupJson.notified, false);
  assert.equal(db.gmailSent.length, emailBeforeReply + 1);

  // Genuine 2nd reply on SAME requestCode -> MUST notify all 3 channels again!
  const rep2Res = await opsCommentsMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-comments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.32' },
      body: JSON.stringify({
        action: 'ctv_reply_request',
        requestCode: reqCode,
        trackToken: rawToken,
        message: 'Minh them 1 be 5 tuoi nua nhe',
        clientRequestId: 'reply_cid_002'
      })
    }),
    env: db.env,
    fetcher: db.fetcher
  });
  assert.equal(rep2Res.status, 200);
  const rep2Json = await rep2Res.json();
  assert.equal(rep2Json.idempotentReplay, false);
  assert.equal(rep2Json.notified, true);
  assert.equal(db.gmailSent.length, emailBeforeReply + 2, 'Every genuine new reply on same requestCode must trigger email');
  assert.equal(db.fcmSent.length, fcmBeforeReply + 2, 'Every genuine new reply on same requestCode must trigger Web Push');

  // 5) Unauthorized CTV B trying to reply on another request -> 403 FORBIDDEN
  const ctvBJwt = await mintJwt(edgeAuth, { uid: 'uid-ctv-b', email: 'ctvb@example.com', name: 'CTV B', role: 'ctv' });
  const ctvBRes = await submitMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctvBJwt}`, 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.33' },
      body: JSON.stringify({
        action: 'ctv_reply_request',
        requestCode: reqCode,
        message: 'CTV B hijack attempt',
        clientRequestId: 'hijack_001'
      })
    }),
    env: db.env,
    fetcher: db.fetcher
  });
  assert.equal(ctvBRes.status, 403);
  assert.equal((await ctvBRes.json()).error, 'FORBIDDEN');
});

test('v6.11.59 M34.01 [TC04]: ops-comments.js check_notif_stamp (per-recipient byRecipient isolation + CTV 403) & targetRole===founder fix', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const gmailAdapter = await importEsm('functions', '_lib', 'opsGmailAdapter.js');
  const bridge = await importEsm('functions', '_lib', 'opsCtvNotificationBridge.js');
  const opsCommentsMod = await importEsm('functions', 'api', 'ops-comments.js');
  edgeAuth.clearEdgeAuthCachesForTest();
  bridge.clearNotifStampCacheForTest();

  const db = makeFullMockPlatform(edgeAuth);
  await seedSystemMailboxAndDevices(db, gmailAdapter, { dataEnv: 'live' });

  // Bump stamp ONLY for Sales 08
  await bridge.bumpNotifStamp(db.env, 'sa-tok-m3401', {
    dataEnv: 'live',
    recipientIdentities: [{ uid: 'uid-sales-08', email: 'sales08@timestravel.vn', staffId: 'NV008' }],
    nowMs: 1798625000000,
    eventType: 'ctv_request_created'
  }, db.fetcher);

  const sales08Jwt = await mintJwt(edgeAuth, { uid: 'uid-sales-08', email: 'sales08@timestravel.vn', role: 'sales' });
  const sales09Jwt = await mintJwt(edgeAuth, { uid: 'uid-sales-09', email: 'sales09@timestravel.vn', role: 'sales' });
  const ctvJwt = await mintJwt(edgeAuth, { uid: 'uid-ctv-99', email: 'ctv99@example.com', role: 'ctv' });

  // Sales 08 sees rev > 0, unreadHint = true, stampedAt populated
  const s8Res = await opsCommentsMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-comments', {
      method: 'POST',
      headers: { Authorization: `Bearer ${sales08Jwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'check_notif_stamp', dataEnv: 'live' })
    }),
    env: db.env,
    fetcher: db.fetcher,
    nowMs: 1798625001000
  });
  assert.equal(s8Res.status, 200);
  const s8Json = await s8Res.json();
  assert.equal(s8Json.ok, true);
  assert.ok(s8Json.rev > 0);
  assert.equal(s8Json.unreadHint, true);
  assert.ok(s8Json.stampedAt.length > 0);

  // Sales 09 sees rev === 0 (ZERO Thundering Herd!)
  const s9Res = await opsCommentsMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-comments', {
      method: 'POST',
      headers: { Authorization: `Bearer ${sales09Jwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'check_notif_stamp', dataEnv: 'live' })
    }),
    env: db.env,
    fetcher: db.fetcher,
    nowMs: 1798625001500
  });
  assert.equal(s9Res.status, 200);
  const s9Json = await s9Res.json();
  assert.equal(s9Json.rev, 0, 'Sales B must NOT see Sales A stamp bump');
  assert.equal(s9Json.unreadHint, false);

  // CTV and Pilot CTV persona MUST be blocked 403 on check_notif_stamp
  const ctvStampRes = await opsCommentsMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-comments', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctvJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'check_notif_stamp' })
    }),
    env: db.env,
    fetcher: db.fetcher
  });
  assert.equal(ctvStampRes.status, 403);

  const personaCtvRes = await opsCommentsMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-comments', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${sales08Jwt}`,
        'X-TT-Pilot-Persona': 'ctv',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ action: 'check_notif_stamp' })
    }),
    env: db.env,
    fetcher: db.fetcher
  });
  assert.equal(personaCtvRes.status, 403);

  // targetRole === 'founder' MUST match founder@timestravel.vn, book.timestravel@gmail.com AND SuperAdmin, NOT Sales/CTV
  const founderNotif = {
    notificationId: 'notif_unassigned_founder_1',
    dataEnv: 'live',
    type: 'ctv_request_created',
    audience: 'internal',
    internalOnly: true,
    targetRole: 'founder',
    targetEmail: '',
    title: 'YEU CAU DON MOI | GIA0001',
    createdAt: '2026-12-30T09:00:00Z'
  };
  assert.equal(
    opsCommentsMod.isNotificationTargetedToActor(founderNotif, { email: 'founder@timestravel.vn', staffRole: 'founder', isFounderViewer: true }, 'live'),
    true
  );
  assert.equal(
    opsCommentsMod.isNotificationTargetedToActor(founderNotif, { email: 'book.timestravel@gmail.com', staffRole: 'super_admin', isSuperAdmin: true }, 'live'),
    true
  );
  assert.equal(
    opsCommentsMod.isNotificationTargetedToActor(founderNotif, { email: 'other-admin@timestravel.vn', isSuperAdmin: true }, 'live'),
    true
  );
  assert.equal(
    opsCommentsMod.isNotificationTargetedToActor(founderNotif, { email: 'sales08@timestravel.vn', staffRole: 'sales' }, 'live'),
    false
  );
  assert.equal(
    opsCommentsMod.isNotificationTargetedToActor(founderNotif, { email: 'ctv1@example.com', staffRole: 'ctv', isCtv: true }, 'live'),
    false
  );
});

test('v6.11.59 M34.01 [TC05]: /q/<token> SSR renders interactive retail CTA for standard Times Travel quote and keeps 100% white-label for isCustomBrand===true', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const qMod = await importEsm('functions', 'q', '[[token]].js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = makeFullMockPlatform(edgeAuth);
  db.setDoc('portal_shared_quotes/tok_times_standard_123456', {
    shareToken: 'tok_times_standard_123456',
    quoteCode: 'BG000501',
    status: 'active',
    dataEnv: 'live',
    ownerEmail: 'sales08@timestravel.vn',
    expiresAt: '2027-12-30T00:00:00Z',
    snapshot: {
      quoteType: 'hotel',
      brandMode: 'times',
      hotelName: 'The Empyrean Nha Trang',
      roomName: 'Deluxe City',
      fromDate: '2027-01-08',
      toDate: '2027-01-15',
      nights: 7,
      grandTotal: 9450000,
      displayGrandTotal: '9.450.000đ'
    }
  });
  db.setDoc('portal_shared_quotes/tok_ctv_whitelabel_123456', {
    shareToken: 'tok_ctv_whitelabel_123456',
    quoteCode: 'BG000502',
    status: 'active',
    dataEnv: 'live',
    ownerEmail: 'ctv-brand@example.com',
    expiresAt: '2027-12-30T00:00:00Z',
    snapshot: {
      quoteType: 'hotel',
      brandMode: 'custom',
      brandName: 'Sunny Luxury Holidays',
      brandContacts: { phone: '0909111222' },
      hotelName: 'The Empyrean Nha Trang',
      roomName: 'Deluxe City',
      fromDate: '2027-01-08',
      toDate: '2027-01-15',
      nights: 7,
      grandTotal: 9450000,
      displayGrandTotal: '9.450.000đ'
    }
  });

  // 1) Standard Times Travel quote MUST have interactive retail CTA panel + submit-ticket hook + publicTrackUrl rendering
  const stdRes = await qMod.onRequestGet({
    params: { token: ['tok_times_standard_123456'] },
    env: db.env,
    fetcher: db.fetcher
  });
  assert.equal(stdRes.status, 200);
  const stdHtml = await stdRes.text();
  assert.match(stdHtml, /data-quote-retail-cta="1"/);
  assert.match(stdHtml, /Gửi yêu cầu/);
  assert.match(stdHtml, /Chốt đơn/);
  assert.match(stdHtml, /Phản hồi/);
  assert.match(stdHtml, /\/api\/submit-ticket/);
  assert.match(stdHtml, /sourceType:\s*'RETAIL'/);
  assert.match(stdHtml, /publicTrackUrl/);
  assert.match(stdHtml, /tok_times_standard_123456/);

  // 2) Custom Brand CTV white-label quote MUST have ZERO CTA and ZERO Times Travel references!
  const wlRes = await qMod.onRequestGet({
    params: { token: ['tok_ctv_whitelabel_123456'] },
    env: db.env,
    fetcher: db.fetcher
  });
  assert.equal(wlRes.status, 200);
  const wlHtml = await wlRes.text();
  assert.match(wlHtml, /Sunny Luxury Holidays/);
  assert.doesNotMatch(wlHtml, /data-quote-retail-cta/i, 'White-label CTV quote MUST NOT inject retail CTA');
  assert.doesNotMatch(wlHtml, /\/api\/submit-ticket/i, 'White-label CTV quote MUST NOT inject submit-ticket form');
  assert.doesNotMatch(wlHtml, /times\s*travel|timestravel\.vn/i, 'White-label CTV quote MUST have ZERO Times Travel traces');
});

test('v6.11.59 M34.01 [TC06]: Policy hygiene — Zero Unicode Emoji, Zero External CDN, Zero legacy github.io across all 5 owned files', () => {
  const owned = [
    'functions/api/submit-ticket.js',
    'functions/_lib/ctvRequestsCore.js',
    'functions/api/ops-comments.js',
    'functions/q/[[token]].js',
    'tests/v61159_m34_01_notifications.test.cjs'
  ];
  for (const rel of owned) {
    const src = readText(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Disallowed Unicode emoji in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `Disallowed external CDN in ${rel}`);
    if (!rel.startsWith('tests/')) {
      assert.equal(/github\.io/i.test(src), false, `Disallowed legacy github.io domain in ${rel}`);
    }
  }
});

test('v6.11.59 M34.01 [TC07]: projectPublicTrackSafeRequest returns both authorRole & senderType (guest/customer/ctv/staff) and ctv_list_my_requests preserves Pilot confirm/replies/source fields', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const gmailAdapter = await importEsm('functions', '_lib', 'opsGmailAdapter.js');
  const core = await importEsm('functions', '_lib', 'ctvRequestsCore.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const projected = core.projectPublicTrackSafeRequest({
    requestId: 'req_proj_01',
    shortCode: 'GIA0950',
    sourceType: 'RETAIL',
    hotelName: 'Six Senses Ninh Van Bay',
    status: 'Đã báo giá',
    publicReplies: [
      { replyId: 'r1', body: 'Sales báo giá', authorRole: 'staff', senderType: 'staff', authorName: 'Sales Hoa', createdAt: '2026-12-30T08:00:00Z' },
      { replyId: 'r2', body: 'Khách lẻ hỏi thêm', authorRole: 'guest', senderType: 'customer', authorName: 'Khách A', createdAt: '2026-12-30T08:05:00Z' },
      { replyId: 'r3', body: 'CTV chốt đơn', authorRole: 'ctv', senderType: 'ctv', authorName: 'CTV B', createdAt: '2026-12-30T08:10:00Z' },
      { replyId: 'r4', body: 'Ghi chú nội bộ ẩn', internalOnly: true, authorRole: 'staff' }
    ]
  }, 'req_proj_01');

  assert.equal(projected.publicReplies.length, 3, 'Internal reply must be filtered out');
  assert.deepEqual(
    projected.publicReplies.map((r) => ({ authorRole: r.authorRole, senderType: r.senderType })),
    [
      { authorRole: 'staff', senderType: 'staff' },
      { authorRole: 'guest', senderType: 'customer' },
      { authorRole: 'ctv', senderType: 'ctv' }
    ]
  );

  // Verify handleCtvMyRequests (Pilot listMyPilotRequests) preserves publicReplies, customerConfirmed, customerConfirmedAt, sourceType, sourceLabel
  const db = makeFullMockPlatform(edgeAuth);
  await seedSystemMailboxAndDevices(db, gmailAdapter, { dataEnv: 'pilot' });
  db.setDoc('ops_pilot_ctv_requests/REQ_PILOT_RELOAD_1', {
    requestId: 'REQ_PILOT_RELOAD_1',
    shortCode: 'GIA0951',
    requestCode: 'GIA0951',
    dataEnv: 'pilot',
    isPilotTest: true,
    ctvUid: 'uid-ctv-pilot-1',
    ctvEmail: 'ctv-pilot@example.com',
    hotelName: '[TEST] Pilot Resort',
    status: 'Khách đã chốt — chờ Sales xử lý',
    sourceType: 'CTV',
    sourceLabel: 'CTV',
    customerConfirmed: true,
    customerConfirmedAt: '2026-12-30T09:12:00Z',
    publicReplies: [
      { replyId: 'pr1', body: 'Sales xác nhận còn phòng', authorRole: 'staff', senderType: 'staff', authorName: 'Sales Hoa', createdAt: '2026-12-30T09:00:00Z' },
      { replyId: 'pr2', body: 'CTV chốt đơn nhé', authorRole: 'ctv', senderType: 'ctv', authorName: 'CTV Pilot', createdAt: '2026-12-30T09:12:00Z' }
    ],
    internalNotes: [{ noteId: 'in1', body: 'SECRET_PILOT_NET', internalOnly: true }],
    createdAt: '2026-12-30T08:30:00Z'
  });

  const ctvJwt = await mintJwt(edgeAuth, { uid: 'uid-ctv-pilot-1', email: 'ctv-pilot@example.com', name: 'CTV Pilot', role: 'ctv' });
  const myReqRes = await core.handleCtvSelfReadRequests(
    new Request('https://ctv.timestravel.vn/api/ops-orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctvJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'ctv_list_my_requests' })
    }),
    db.env,
    { action: 'ctv_list_my_requests' },
    'ctv_list_my_requests',
    db.fetcher,
    {}
  );
  assert.equal(myReqRes.status, 200);
  const myReqJson = await myReqRes.json();
  assert.equal(myReqJson.ok, true);
  assert.equal(myReqJson.requests.length, 1);
  const item = myReqJson.requests[0];
  assert.equal(item.customerConfirmed, true);
  assert.equal(item.customerConfirmedAt, '2026-12-30T09:12:00Z');
  assert.equal(item.sourceType, 'CTV');
  assert.equal(item.sourceLabel, 'CTV');
  assert.equal(item.publicReplies.length, 2);
  assert.equal(JSON.stringify(item).includes('SECRET_PILOT_NET'), false, 'Internal notes must never leak');
});
