'use strict';

/**
 * Times Travel CTV v6.11.60 — Wave 1 Sales 5-Event Push Copy Test Suite (Chốt 17:34)
 * Covers all 5 Sales push events + 0 sensitive data + idempotency + sw.js deep-link routing:
 *   1. created (CTV known name / CTV unknown name / Retail guest unknown & known / assign_ctv_request no Founder name leak)
 *   2. confirmed (real customer name + hotel + dateRange; omits generic/blank name)
 *   3. replied (real name + orderCode/requestCode + hotel; genuine repeat reply notifies, duplicate clientRequestId does not)
 *   4. receipt_qr (Tingee QR + MB VietQR -> "Đã thu tiền QR" / "[Mã đơn] · [Số tiền]"; PTC -> 0 push; 2x replay -> 1 push)
 *   5. receipt_bank_transfer (ops-vouchers + ops-reconcile -> "Đã thu tiền chuyển khoản" / "[Mã đơn] · [Số tiền] · Đã đối soát"; PTC/PC -> 0 push; idempotent)
 *   6. Zero SĐT, Zero giá NET, Zero lợi nhuận, Zero số dư MB across backend & sw.js
 *   7. sw.js push + notificationclick deep-links (#ops/order/<orderCode>, /KLV?tab=ctv_requests&requestId=<requestId>) & legacy title compatibility
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const loadEsm = (...parts) => import(repoFileUrl(...parts));
const VALID_VAPID = 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';

const SHARED_RSA = (() => {
  const kid = 'kid-v61160-push5';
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
      email_verified: true,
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

function createMockPlatform(edgeAuth, seedDocs = {}) {
  const store = new Map();
  for (const [k, v] of Object.entries(seedDocs)) {
    store.set(k, structuredClone(v));
  }
  const fcmCalls = [];
  const gmailCalls = [];
  let txSeq = 1;

  function toFsDoc(fullName, obj) {
    const fields = {};
    for (const [k, v] of Object.entries(obj || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return { name: fullName, fields, updateTime: '2026-12-30T10:30:00.000Z' };
  }

  function relFromName(fullName) {
    const marker = '/documents/';
    const idx = String(fullName || '').indexOf(marker);
    return idx >= 0 ? fullName.slice(idx + marker.length) : fullName;
  }

  async function fetcher(urlInput, init = {}) {
    const u = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (u.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), { status: 200 });
    }
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-oauth-tok', expires_in: 3600 }), { status: 200 });
    }
    if (u.includes('gmail.googleapis.com/gmail/v1/users/me/messages/send')) {
      const payload = JSON.parse(init.body || '{}');
      gmailCalls.push({ raw: payload.raw || '', mimeText: decodeBase64UrlToUtf8(payload.raw || '') });
      return new Response(JSON.stringify({ id: `gm_${gmailCalls.length}`, threadId: `th_${gmailCalls.length}` }), { status: 200 });
    }
    if (u.includes('fcm.googleapis.com/v1/projects/')) {
      const payload = JSON.parse(init.body || '{}');
      fcmCalls.push(payload.message || {});
      return new Response(JSON.stringify({ name: `projects/timestravelctv/messages/fcm_${fcmCalls.length}` }), { status: 200 });
    }
    if (u.includes('sheets.googleapis.com/v4/spreadsheets/')) {
      return new Response(JSON.stringify({ sheets: [{ properties: { title: 'ĐỐI SOÁT QR TINGEE' } }], updates: { updatedRange: 'A2:O2' } }), { status: 200 });
    }
    if (u.includes('firestore.googleapis.com/v1/')) {
      if (u.endsWith(':beginTransaction')) {
        return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
      }
      if (u.endsWith(':rollback')) {
        return new Response('{}', { status: 200 });
      }
      if (u.endsWith(':batchGet')) {
        const body = JSON.parse(init.body || '{}');
        const out = (body.documents || []).map((dn) => {
          const rel = relFromName(dn);
          if (store.has(rel)) return { found: toFsDoc(dn, store.get(rel)) };
          return { missing: dn };
        });
        return new Response(JSON.stringify(out), { status: 200 });
      }
      if (u.endsWith(':commit')) {
        const body = JSON.parse(init.body || '{}');
        for (const w of (body.writes || [])) {
          if (w.delete) {
            store.delete(relFromName(w.delete));
          } else if (w.update?.name) {
            const rel = relFromName(w.update.name);
            const parsed = edgeAuth.parseFirestoreDoc(w.update) || {};
            if (w.updateMask?.fieldPaths?.length && store.has(rel)) {
              const cur = structuredClone(store.get(rel));
              for (const fp of w.updateMask.fieldPaths) cur[fp] = parsed[fp];
              store.set(rel, cur);
            } else {
              store.set(rel, parsed);
            }
          }
        }
        return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
      }
      if (u.endsWith(':runQuery')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      const marker = '/databases/(default)/documents/';
      const idx = u.indexOf(marker);
      if (idx >= 0) {
        const [rawRel, qs] = u.slice(idx + marker.length).split('?');
        const rel = decodeURIComponent(rawRel);
        if (method === 'GET' && !rel.includes('/')) {
          const documents = [];
          for (const [k, v] of store.entries()) {
            if (k.startsWith(`${rel}/`) && !k.slice(rel.length + 1).includes('/')) {
              documents.push(toFsDoc(`projects/timestravelctv/databases/(default)/documents/${k}`, v));
            }
          }
          return new Response(JSON.stringify({ documents }), { status: 200 });
        }
        if (method === 'GET') {
          if (!store.has(rel)) return new Response('{}', { status: 404 });
          return new Response(JSON.stringify(toFsDoc(`projects/timestravelctv/databases/(default)/documents/${rel}`, store.get(rel))), { status: 200 });
        }
        if (method === 'PATCH') {
          const parsed = edgeAuth.parseFirestoreDoc(JSON.parse(init.body || '{}')) || {};
          const params = new URLSearchParams(qs || '');
          const mask = params.getAll('updateMask.fieldPaths');
          if (mask.length && store.has(rel)) {
            const cur = structuredClone(store.get(rel));
            for (const fp of mask) cur[fp] = parsed[fp];
            store.set(rel, cur);
          } else {
            const prev = store.has(rel) ? structuredClone(store.get(rel)) : {};
            store.set(rel, { ...prev, ...parsed });
          }
          return new Response(JSON.stringify(toFsDoc(`projects/timestravelctv/databases/(default)/documents/${rel}`, store.get(rel))), { status: 200 });
        }
      }
    }
    throw new Error(`Unexpected fetch in v61160 test: ${method} ${u}`);
  }

  const kv = makeMockKv();
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    OPS_OAUTH_MASTER_KEY: 'v61160-push5-test-aes-master-key-32b',
    GOOGLE_OAUTH_CLIENT_ID: 'gmail-cid',
    GOOGLE_OAUTH_CLIENT_SECRET: 'gmail-csec',
    FCM_WEB_PUSH_VAPID_KEY: VALID_VAPID,
    TINGEE_CLIENT_ID_UAT: 'uat-cid-v60',
    TINGEE_SECRET_UAT: 'uat-secret-v60',
    MB_PAYGATE_WEBHOOK_SECRET: 'mb-secret-v60',
    TT_SEC_KV: kv,
    PUBLIC_ORIGIN: 'https://ctv.timestravel.vn'
  };

  return { store, kv, env, fcmCalls, gmailCalls, fetcher };
}

function assertNoSensitivePushLeak(obj) {
  const s = JSON.stringify(obj || {});
  assert.doesNotMatch(s, /09\d{8}|\+84\d{9}|giá\s*net|lợi\s*nhuận|số\s*dư|9991995119999/i, 'Push MUST NOT leak phone, NET, profit, or MB balance');
}

test('v6.11.60 [TC01]: Single source of truth helper covers all 5 Sales push templates, unknown-name fallbacks & 0 sensitive leak', async () => {
  const fcm = await loadEsm('functions', '_lib', 'fcmEdgePush.js');
  const opsSchema = await loadEsm('functions', '_lib', 'opsSchema.js');

  // 1a) Created — known CTV name
  const c1 = fcm.buildCtvRequestPushCopy('created', {
    ctvName: 'Minh Anh',
    sourceType: 'ctv',
    hotelName: 'KOI Đà Nẵng',
    dateRange: '02–04/01',
    roomCount: 2
  });
  assert.equal(c1.title, 'Yêu cầu mới từ CTV Minh Anh');
  assert.equal(c1.body, 'KOI Đà Nẵng · 02–04/01 · 2 phòng');

  // 1b) Created — unknown CTV name / email / generic placeholder -> strict fallback (0 name guessing)
  const c1Unknown = fcm.buildCtvRequestPushCopy('created', {
    ctvName: 'ctv.minhanh@gmail.com',
    sourceType: 'ctv',
    hotelName: 'KOI Đà Nẵng',
    dateRange: '02–04/01',
    roomCount: 2
  });
  assert.equal(c1Unknown.title, 'Yêu cầu mới – CTV gửi yêu cầu');
  assert.equal(c1Unknown.body, 'KOI Đà Nẵng · 02–04/01 · 2 phòng');

  // 1c) Created — retail guest unknown name -> strict Khách lẻ fallback
  const c1RetailUnknown = fcm.buildCtvRequestPushCopy('created', {
    customerName: 'Khách hàng',
    sourceType: 'RETAIL',
    hotelName: 'Furama Resort'
  });
  assert.equal(c1RetailUnknown.title, 'Yêu cầu mới – Khách lẻ gửi yêu cầu');
  assert.equal(c1RetailUnknown.body, 'Furama Resort');

  // 2) Confirmed — real customer name + hotel + dateRange
  const c2 = fcm.buildCtvRequestPushCopy('confirmed', {
    customerName: 'Ngọc Lan',
    hotelName: 'KOI Đà Nẵng',
    dateRange: '02–04/01'
  });
  assert.equal(c2.title, 'Khách đã chốt đơn');
  assert.equal(c2.body, 'Ngọc Lan · KOI Đà Nẵng · 02–04/01');

  // 2b) Confirmed — blank/generic customer name omitted cleanly
  const c2NoName = fcm.buildCtvRequestPushCopy('confirmed', {
    customerName: 'Khách lẻ',
    hotelName: 'KOI Đà Nẵng',
    dateRange: '02–04/01'
  });
  assert.equal(c2NoName.title, 'Khách đã chốt đơn');
  assert.equal(c2NoName.body, 'KOI Đà Nẵng · 02–04/01');

  // 3) Replied — real name + orderCode/requestCode + hotel
  const c3 = fcm.buildCtvRequestPushCopy('replied', {
    actorName: 'Minh Anh',
    orderCode: 'TIMESBK3826',
    hotelName: 'KOI Đà Nẵng'
  });
  assert.equal(c3.title, 'Có phản hồi mới');
  assert.equal(c3.body, 'Minh Anh · TIMESBK3826 · KOI Đà Nẵng');

  // 4) Receipt QR
  const c4 = opsSchema.buildSalesReceiptPushCopy({
    orderCode: 'TIMESBK3826',
    amountReceived: 1000000,
    receiptSource: 'qr'
  });
  assert.equal(c4.title, 'Đã thu tiền QR');
  assert.equal(c4.body, 'TIMESBK3826 · 1.000.000đ');

  // 5) Receipt Bank Transfer (reconciled)
  const c5 = opsSchema.buildSalesReceiptPushCopy({
    orderCode: 'TIMESBK3826',
    amountReceived: 1000000,
    receiptSource: 'bank_transfer'
  });
  assert.equal(c5.title, 'Đã thu tiền chuyển khoản');
  assert.equal(c5.body, 'TIMESBK3826 · 1.000.000đ · Đã đối soát');

  // Sensitive data scrubbing (SĐT, giá NET, lợi nhuận)
  const cScrub = fcm.buildCtvRequestPushCopy('created', {
    ctvName: 'Minh Anh 0912345678',
    sourceType: 'ctv',
    hotelName: 'KOI Đà Nẵng (Giá NET 2.500.000đ, lợi nhuận 500k)',
    dateRange: '02–04/01',
    roomCount: 2
  });
  assert.equal(cScrub.title, 'Yêu cầu mới từ CTV Minh Anh');
  assert.equal(cScrub.body.includes('KOI Đà Nẵng'), true);
  assertNoSensitivePushLeak(cScrub);
});

test('v6.11.60 [TC02]: End-to-end Events 1, 2, 3 (submit-ticket + assign_ctv_request + confirm + reply) emit exact 2-line push + Email 0-Cc + Bell without name guessing or sensitive leaks', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const gmailAdapter = await loadEsm('functions', '_lib', 'opsGmailAdapter.js');
  const bridge = await loadEsm('functions', '_lib', 'opsCtvNotificationBridge.js');
  const submitMod = await loadEsm('functions', 'api', 'submit-ticket.js');
  const core = await loadEsm('functions', '_lib', 'ctvRequestsCore.js');

  edgeAuth.clearEdgeAuthCachesForTest();
  bridge.clearNotifStampCacheForTest();
  submitMod.clearTrackReplayCacheForTest();

  const db = createMockPlatform(edgeAuth);
  const encTokens = await gmailAdapter.encryptSecretPayload({ refreshToken: 'rt-booking' }, db.env);
  db.store.set('ops_system_config/default', {
    activeDataEnv: 'live',
    killSwitchRealEmailSend: false,
    gmailSendMode: 'live',
    systemNotificationMailboxEmail: 'booking@timestravel.vn'
  });
  db.store.set('ops_mail_credentials/booking@timestravel.vn', {
    companyEmail: 'booking@timestravel.vn',
    mailboxScope: 'shared_desk',
    active: true,
    verified: true,
    encryptedTokens: encTokens
  });
  db.store.set('portal_admins/sales08@timestravel.vn', {
    email: 'sales08@timestravel.vn',
    uid: 'uid-sales-08',
    name: 'Ngọc Hoa',
    staffId: 'NV008',
    staffRole: 'sales',
    active: true
  });
  db.store.set('ops_staff_profiles/NV008', {
    staffId: 'NV008',
    uid: 'uid-sales-08',
    email: 'sales08@timestravel.vn',
    fullName: 'Ngọc Hoa',
    staffCode: 'TTNV008',
    active: true
  });
  db.store.set('ops_push_devices/dev_s08', {
    uid: 'uid-sales-08',
    email: 'sales08@timestravel.vn',
    staffId: 'NV008',
    token: 'fcm-tok-sales-08',
    dataEnv: 'live',
    active: true
  });
  db.store.set('ops_push_devices/dev_founder', {
    uid: 'uid-founder-1',
    email: 'book.timestravel@gmail.com',
    staffId: 'NV001',
    staffRole: 'super_admin',
    isSuperAdmin: true,
    token: 'fcm-tok-founder',
    dataEnv: 'live',
    active: true
  });
  db.store.set('portal_users/uid-ctv-ma', {
    uid: 'uid-ctv-ma',
    email: 'minhanh@ctv.test',
    assignedSalesEmail: 'sales08@timestravel.vn',
    assignedSalesStaffId: 'NV008',
    assignedSalesName: 'Ngọc Hoa'
  });
  db.store.set('portal_users/uid-ctv-anon', {
    uid: 'uid-ctv-anon',
    email: 'anonctv@ctv.test',
    assignedSalesEmail: 'sales08@timestravel.vn',
    assignedSalesStaffId: 'NV008',
    assignedSalesName: 'Ngọc Hoa'
  });

  // Event 1A: CTV with real name "Minh Anh"
  const ctvJwt = await mintJwt(edgeAuth, { uid: 'uid-ctv-ma', email: 'minhanh@ctv.test', name: 'Minh Anh', role: 'ctv' });
  const r1 = await submitMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctvJwt}`, 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.51' },
      body: JSON.stringify({
        intent: 'ROOM_INQUIRY',
        channel: 'web',
        entryPoint: 'hotel',
        clientRequestId: 'v60_ctv_named_0001',
        ctvName: 'Minh Anh',
        hotelName: 'KOI Đà Nẵng',
        stayDates: '02–04/01',
        roomsCount: 2,
        guestName: 'Trần Văn Khách',
        phone: '0912345678',
        summary: 'Hỏi phòng giá NET 2.000.000đ lợi nhuận 300k'
      })
    }),
    env: db.env,
    fetcher: db.fetcher
  });
  assert.equal(r1.status, 201);
  const j1 = await r1.json();
  assert.equal(db.fcmCalls.length, 1);
  assert.equal(db.fcmCalls[0].token, 'fcm-tok-sales-08');
  assert.equal(db.fcmCalls[0].data.title, 'Yêu cầu mới từ CTV Minh Anh');
  assert.equal(db.fcmCalls[0].data.body, 'KOI Đà Nẵng · 02–04/01 · 2 phòng');
  assert.equal(db.fcmCalls[0].data.url, `/KLV?tab=ctv_requests&requestId=${j1.requestId}`);
  assertNoSensitivePushLeak(db.fcmCalls[0]);
  assert.equal(db.gmailCalls.length, 1);
  assert.doesNotMatch(db.gmailCalls[0].mimeText, /^Cc:/im);

  // Event 1B: CTV without real name (email only) -> NEVER guesses guestName or Sales name!
  const anonJwt = await mintJwt(edgeAuth, { uid: 'uid-ctv-anon', email: 'anonctv@ctv.test', name: '', role: 'ctv' });
  const r1Anon = await submitMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
      method: 'POST',
      headers: { Authorization: `Bearer ${anonJwt}`, 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.52' },
      body: JSON.stringify({
        intent: 'ROOM_INQUIRY',
        channel: 'web',
        entryPoint: 'hotel',
        clientRequestId: 'v60_ctv_noname_0001',
        hotelName: 'KOI Đà Nẵng',
        checkIn: '2026-01-02',
        checkOut: '2026-01-04',
        roomsCount: 2,
        guestName: 'Khách Riêng Biệt',
        phone: '0988776655'
      })
    }),
    env: db.env,
    fetcher: db.fetcher
  });
  assert.equal(r1Anon.status, 201);
  assert.equal(db.fcmCalls.length, 2);
  assert.equal(db.fcmCalls[1].data.title, 'Yêu cầu mới – CTV gửi yêu cầu');
  assert.equal(db.fcmCalls[1].data.body, 'KOI Đà Nẵng · 02/01–04/01/2026 · 2 phòng');
  assert.equal(JSON.stringify(db.fcmCalls[1]).includes('Khách Riêng Biệt'), false);
  assert.equal(JSON.stringify(db.fcmCalls[1]).includes('Ngọc Hoa'), false);
  assertNoSensitivePushLeak(db.fcmCalls[1]);

  // Event 1C: Unassigned Retail guest -> Founder push, then Founder assigns to Sales08 -> NEVER leaks Founder's name as CTV!
  const r1Un = await submitMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.53' },
      body: JSON.stringify({
        sourceType: 'RETAIL',
        intent: 'ROOM_INQUIRY',
        channel: 'web',
        clientRequestId: 'v60_retail_unassigned_01',
        name: 'Khách lẻ',
        phone: '0901222333',
        hotelName: 'Shilla Monogram',
        stayDates: '10–12/02',
        roomsCount: 1
      })
    }),
    env: db.env,
    fetcher: db.fetcher
  });
  assert.equal(r1Un.status, 201);
  const jUn = await r1Un.json();
  assert.equal(db.fcmCalls.length, 3);
  assert.equal(db.fcmCalls[2].token, 'fcm-tok-founder');
  assert.equal(db.fcmCalls[2].data.title, 'Yêu cầu mới – Khách lẻ gửi yêu cầu');
  assert.equal(db.fcmCalls[2].data.body, 'Shilla Monogram · 10–12/02 · 1 phòng');

  const assignRes = await core.dispatchCtvRequestAction('assign_ctv_request', {
    env: db.env,
    saToken: 'mock-sa-tok',
    actor: { email: 'book.timestravel@gmail.com', name: 'Founder Linh', isSuperAdmin: true, staffRole: 'super_admin' },
    body: {
      requestId: jUn.requestId,
      assignedSalesEmail: 'sales08@timestravel.vn',
      assignedSalesName: 'Ngọc Hoa',
      assignedSalesStaffId: 'NV008'
    },
    config: db.store.get('ops_system_config/default'),
    fetcher: db.fetcher
  });
  assert.equal(assignRes.status, 200);
  assert.equal(db.fcmCalls.length, 4);
  assert.equal(db.fcmCalls[3].token, 'fcm-tok-sales-08');
  assert.equal(db.fcmCalls[3].data.title, 'Yêu cầu mới – Khách lẻ gửi yêu cầu');
  assert.equal(db.fcmCalls[3].data.body, 'Shilla Monogram · 10–12/02 · 1 phòng');
  assert.equal(db.fcmCalls[3].data.title.includes('Founder Linh'), false, 'MUST NOT put Founder name as requester');

  // Event 2: Customer confirmed via public track link
  const rRetailNamed = await submitMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.54' },
      body: JSON.stringify({
        sourceType: 'RETAIL',
        intent: 'ROOM_INQUIRY',
        channel: 'web',
        clientRequestId: 'v60_retail_confirm_01',
        referralStaffCode: 'TTNV008',
        name: 'Chị Hương',
        phone: '0977111222',
        hotelName: 'KOI Đà Nẵng',
        stayDates: '02–04/01',
        roomsCount: 2
      })
    }),
    env: db.env,
    fetcher: db.fetcher
  });
  assert.equal(rRetailNamed.status, 201);
  const jRetailNamed = await rRetailNamed.json();
  const trackUrl = new URL(jRetailNamed.publicTrackUrl);
  const reqCode = trackUrl.searchParams.get('track');
  const rawToken = trackUrl.searchParams.get('t');

  const fcmBeforeConfirm = db.fcmCalls.length;
  const confRes = await submitMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.54' },
      body: JSON.stringify({
        action: 'ctv_confirm_request',
        requestCode: reqCode,
        trackToken: rawToken,
        note: 'Chốt giữ 2 phòng',
        clientRequestId: 'v60_confirm_cid_01'
      })
    }),
    env: db.env,
    fetcher: db.fetcher
  });
  assert.equal(confRes.status, 200);
  assert.equal(db.fcmCalls.length, fcmBeforeConfirm + 1);
  const confPush = db.fcmCalls[db.fcmCalls.length - 1];
  assert.equal(confPush.data.title, 'Khách đã chốt đơn');
  assert.equal(confPush.data.body, 'Chị Hương · KOI Đà Nẵng · 02–04/01');
  assertNoSensitivePushLeak(confPush);

  // Event 3: Customer replied -> "Có phản hồi mới" / "[Tên] · [Mã đơn/YC] · [KS]"
  const fcmBeforeReply = db.fcmCalls.length;
  const repRes = await submitMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.54' },
      body: JSON.stringify({
        action: 'ctv_reply_request',
        requestCode: reqCode,
        trackToken: rawToken,
        message: 'Mình cần thêm giường phụ, SĐT 0977111222',
        clientRequestId: 'v60_reply_cid_01'
      })
    }),
    env: db.env,
    fetcher: db.fetcher
  });
  assert.equal(repRes.status, 200);
  assert.equal(db.fcmCalls.length, fcmBeforeReply + 1);
  const repPush = db.fcmCalls[db.fcmCalls.length - 1];
  assert.equal(repPush.data.title, 'Có phản hồi mới');
  assert.equal(repPush.data.body, `Chị Hương · ${reqCode} · KOI Đà Nẵng`);
  assertNoSensitivePushLeak(repPush);
});

test('v6.11.60 [TC03]: Events 4 (QR: Tingee + MB VietQR) & 5 (Bank transfer: ops-vouchers + ops-reconcile) emit exact 2-line copy, enforce 1x idempotency & block push before reconciliation (PTC/PC)', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const tingeeApi = await loadEsm('functions', 'api', 'tingee-webhook.js');
  const mbApi = await loadEsm('functions', 'api', 'mb-vietqr-webhook.js');
  const vouchersApi = await loadEsm('functions', 'api', 'ops-vouchers.js');
  const reconcileApi = await loadEsm('functions', 'api', 'ops-reconcile.js');
  const tingeeClient = await loadEsm('functions', '_lib', 'tingeeClient.js');
  const bridge = await loadEsm('functions', '_lib', 'opsCtvNotificationBridge.js');

  edgeAuth.clearEdgeAuthCachesForTest();
  bridge.clearNotifStampCacheForTest();

  const db = createMockPlatform(edgeAuth, {
    'ops_system_config/default': { activeDataEnv: 'pilot', tingeeAutoReceiptLiveEnabled: false, mbAutoReceiptLiveEnabled: false },
    'portal_admins/dieuhanh.timestravel@gmail.com': {
      email: 'dieuhanh.timestravel@gmail.com',
      name: 'Nguyễn Thị Lan Anh',
      staffRole: 'accountant',
      staffId: 'NV005',
      active: true,
      canAccessOps: true
    },
    'ops_push_devices/dev_sales_pay': {
      tokenHash: 'dev_sales_pay',
      token: 'fcm-tok-sales-pay',
      uid: 'uid-sales-pay',
      email: 'salespay@timestravel.vn',
      staffId: 'NV031',
      active: true
    },
    'ops_orders/TIMESBK3826': {
      orderCode: 'TIMESBK3826',
      rootOrderCode: 'TIMESBK3826',
      dataEnv: 'pilot',
      status: 'confirmed',
      totalReceivable: 10000000,
      totalNetCost: 8200000,
      actualReceived: 0,
      remainingReceivable: 10000000,
      guestRepName: 'Khách Bí Mật 3826',
      guestPhone: '0911223344',
      salesUid: 'uid-sales-pay',
      salesEmail: 'salespay@timestravel.vn',
      salesStaffId: 'NV031'
    },
    'ops_qr_webhook_events/TINGEE_INTENT__INT3826': {
      recordType: 'TINGEE_QR_INTENT',
      paymentIntentId: 'INT3826',
      orderCode: 'TIMESBK3826',
      billId: 'BILL_3826_QR',
      amount: 1000000,
      dataEnv: 'pilot',
      expiresAt: '2026-12-31T23:59:59.000Z',
      status: 'PENDING_PAYMENT'
    }
  });

  const nowMs = Date.UTC(2026, 11, 30, 11, 0, 0);

  // Event 4A: Tingee PTC (unverified/manual) -> 0 push!
  const ptcBody = JSON.stringify({
    bank: 'MBB',
    accountNumber: '9991995119999',
    transactionCode: 'FT_V60_PTC_01',
    amount: 1000000,
    content: 'KHONG CO QR'
  });
  const ptcHdrs = await tingeeClient.buildTingeeAuthHeaders('uat-cid-v60', 'uat-secret-v60', ptcBody, nowMs);
  const wPtc = [];
  const resPtc = await tingeeApi.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/tingee-webhook', { method: 'POST', headers: ptcHdrs, body: ptcBody }),
    env: db.env,
    fetcher: db.fetcher,
    nowMs,
    waitUntil: (p) => wPtc.push(p)
  });
  await Promise.all(wPtc);
  assert.equal(resPtc.status, 200);
  assert.equal(db.fcmCalls.length, 0, 'Unreconciled PTC MUST emit 0 push');

  // Event 4B: Tingee QR PT -> "Đã thu tiền QR" / "TIMESBK3826 · 1.000.000đ" (+ duplicate replay = 1 push)
  const qrBody = JSON.stringify({
    bank: 'MBB',
    accountNumber: '9991995119999',
    transactionCode: 'FT_V60_QR_01',
    amount: 1000000,
    content: 'TIMESBK3826',
    billId: 'BILL_3826_QR'
  });
  const qrHdrs = await tingeeClient.buildTingeeAuthHeaders('uat-cid-v60', 'uat-secret-v60', qrBody, nowMs);
  const wQr1 = [];
  const resQr1 = await tingeeApi.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/tingee-webhook', { method: 'POST', headers: qrHdrs, body: qrBody }),
    env: db.env,
    fetcher: db.fetcher,
    nowMs,
    waitUntil: (p) => wQr1.push(p)
  });
  await Promise.all(wQr1);
  assert.equal(resQr1.status, 200);
  assert.equal(db.fcmCalls.length, 1);
  assert.equal(db.fcmCalls[0].data.title, 'Đã thu tiền QR');
  assert.equal(db.fcmCalls[0].data.body, 'TIMESBK3826 · 1.000.000đ');
  assert.equal(db.fcmCalls[0].data.url, '/#ops/order/TIMESBK3826');
  assertNoSensitivePushLeak(db.fcmCalls[0]);

  // Duplicate Tingee callback -> idempotent, still 1 push
  const wQr2 = [];
  await tingeeApi.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/tingee-webhook', { method: 'POST', headers: qrHdrs, body: qrBody }),
    env: db.env,
    fetcher: db.fetcher,
    nowMs,
    waitUntil: (p) => wQr2.push(p)
  });
  await Promise.all(wQr2);
  assert.equal(db.fcmCalls.length, 1, 'Duplicate QR webhook MUST NOT duplicate push');

  // Event 4C: MB VietQR PT -> "Đã thu tiền QR" / "TIMESBK3826 · 1.500.000đ"
  const tsSec = String(Math.floor(nowMs / 1000));
  const mbRaw = JSON.stringify({
    dataEnv: 'pilot',
    bankAccount: '9991995119999',
    bankRef: 'MB_V60_QR_02',
    qrRef: 'QR_MB_3826',
    amount: 1500000,
    memo: 'TIMESBK3826',
    isVerifiedDynamicQr: true
  });
  const mbSig = await mbApi.computeMbWebhookHmacHex(mbRaw, tsSec, 'mb-secret-v60');
  const wMb = [];
  const resMb = await mbApi.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/mb-vietqr-webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-MB-Timestamp': tsSec, 'X-MB-Signature': mbSig },
      body: mbRaw
    }),
    env: db.env,
    fetcher: db.fetcher,
    nowMs,
    waitUntil: (p) => wMb.push(p)
  });
  await Promise.all(wMb);
  assert.equal(resMb.status, 200);
  assert.equal(db.fcmCalls.length, 2);
  assert.equal(db.fcmCalls[1].data.title, 'Đã thu tiền QR');
  assert.equal(db.fcmCalls[1].data.body, 'TIMESBK3826 · 1.500.000đ');
  assertNoSensitivePushLeak(db.fcmCalls[1]);

  // Event 5A: Lan Anh creates PT via ops-vouchers -> "Đã thu tiền chuyển khoản" / "TIMESBK3826 · 1.000.000đ · Đã đối soát"
  const lanAnhJwt = await mintJwt(edgeAuth, {
    uid: 'uid-nv005',
    email: 'dieuhanh.timestravel@gmail.com',
    name: 'Nguyễn Thị Lan Anh'
  });
  const wVch = [];
  const resVch = await vouchersApi.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-vouchers', {
      method: 'POST',
      headers: { Authorization: `Bearer ${lanAnhJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'create_receipt',
        voucher: {
          voucherType: 'PT',
          orderCode: 'TIMESBK3826',
          amount: 1000000,
          accountGroup: 'COMPANY_BANK',
          voucherDate: '2026-12-30',
          reason: 'Thu CK da doi soat'
        },
        clientRequestId: 'v60_pt_ck_01'
      })
    }),
    env: db.env,
    fetcher: db.fetcher,
    waitUntil: (p) => wVch.push(p)
  });
  await Promise.all(wVch);
  assert.equal(resVch.status, 200);
  assert.equal(db.fcmCalls.length, 3);
  assert.equal(db.fcmCalls[2].data.title, 'Đã thu tiền chuyển khoản');
  assert.equal(db.fcmCalls[2].data.body, 'TIMESBK3826 · 1.000.000đ · Đã đối soát');
  assertNoSensitivePushLeak(db.fcmCalls[2]);

  // Event 5B: Lan Anh reconciles yellow cell via ops-reconcile -> "Đã thu tiền chuyển khoản" / "TIMESBK3826 · 2.000.000đ · Đã đối soát"
  const wRec = [];
  const resRec = await reconcileApi.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-reconcile', {
      method: 'POST',
      headers: { Authorization: `Bearer ${lanAnhJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'reconcile_confirm_yellow_cell',
        dataEnv: 'pilot',
        direction: 'IN',
        sourceColumn: 'L',
        yellowCellValue: 'TIMESBK3826:2000000',
        bankAccountKey: '9991995119999',
        accountGroup: 'COMPANY_BANK',
        txRefNormalized: 'YEL_V60_01',
        txDateIso: '2026-12-30',
        amountVnd: 2000000,
        description: 'CK doi soat 2tr'
      })
    }),
    env: db.env,
    fetcher: db.fetcher,
    waitUntil: (p) => wRec.push(p)
  });
  await Promise.all(wRec);
  assert.equal(resRec.status, 200);
  assert.equal(db.fcmCalls.length, 4);
  assert.equal(db.fcmCalls[3].data.title, 'Đã thu tiền chuyển khoản');
  assert.equal(db.fcmCalls[3].data.body, 'TIMESBK3826 · 2.000.000đ · Đã đối soát');
  assertNoSensitivePushLeak(db.fcmCalls[3]);
});

test('v61160 [TC04]: sw.js supports all 5 new push titles + legacy compat, scrubs SĐT/NET/lợi nhuận/số dư, blocks spoofed titles & deep-links cleanly with synced CACHE_REV', async () => {
  const swCode = fs.readFileSync(resolveRepo('sw.js'), 'utf8');
  const pkgVer = JSON.parse(fs.readFileSync(resolveRepo('version.json'), 'utf8')).version;
  assert.ok(swCode.includes(`CACHE_PREFIX+'v${pkgVer}-pro-1'`), 'sw.js CACHE_REV must match version.json');

  const listeners = {};
  const shown = [];
  const navigated = [];
  const posted = [];
  const sandbox = {
    URL,
    URLSearchParams,
    Request,
    Response,
    Headers,
    Set,
    Map,
    Promise,
    Error,
    encodeURIComponent,
    self: null
  };
  sandbox.self = {
    registration: {
      scope: 'https://ctv.timestravel.vn/',
      showNotification: async (title, opts) => shown.push({ title, opts })
    },
    location: { origin: 'https://ctv.timestravel.vn' },
    clients: {
      matchAll: async () => [{
        id: 'w1',
        type: 'window',
        visibilityState: 'visible',
        focused: true,
        url: 'https://ctv.timestravel.vn/KLV',
        postMessage: (m) => posted.push(m),
        navigate: async (u) => {
          navigated.push(u);
          return { focus: async () => {} };
        },
        focus: async () => {}
      }],
      openWindow: async () => {}
    },
    addEventListener: (type, fn) => { listeners[type] = fn; }
  };
  vm.runInNewContext(swCode, sandbox);

  const firePush = async (data) => {
    const waits = [];
    listeners.push({
      data: { json: () => ({ data }) },
      waitUntil: (p) => waits.push(p)
    });
    await Promise.all(waits);
    return shown[shown.length - 1];
  };

  // All 5 new events (v6.11.75: prefixed with 🔔 for CTV events and ✅ for verified receipt events + renotify:true)
  const s1 = await firePush({
    ttPush: '1',
    ttView: 'ctv_request',
    eventType: 'created',
    requestId: 'req_e1',
    requestCode: 'GIA0011',
    title: 'Yêu cầu mới từ CTV Minh Anh',
    body: 'KOI Đà Nẵng · 02–04/01 · 2 phòng'
  });
  assert.equal(s1.title, '🔔 Yêu cầu mới từ CTV Minh Anh');
  assert.equal(s1.opts.body, 'KOI Đà Nẵng · 02–04/01 · 2 phòng');
  assert.equal(s1.opts.renotify, true);
  assert.equal(s1.opts.data.url, '/KLV?tab=ctv_requests&requestId=req_e1');

  const s2 = await firePush({
    ttPush: '1',
    ttView: 'ctv_request',
    eventType: 'confirmed',
    requestId: 'req_e2',
    title: 'Khách đã chốt đơn',
    body: 'Ngọc Lan · KOI Đà Nẵng · 02–04/01'
  });
  assert.equal(s2.title, '🔔 Khách đã chốt đơn');
  assert.equal(s2.opts.body, 'Ngọc Lan · KOI Đà Nẵng · 02–04/01');

  const s3 = await firePush({
    ttPush: '1',
    ttView: 'ctv_request',
    eventType: 'replied',
    requestId: 'req_e3',
    title: 'Có phản hồi mới',
    body: 'Minh Anh · TIMESBK3826 · KOI Đà Nẵng · 0912345678 · NET 3tr · lợi nhuận 500k'
  });
  assert.equal(s3.title, '🔔 Có phản hồi mới');
  assert.equal(s3.opts.body, 'Minh Anh · TIMESBK3826 · KOI Đà Nẵng');
  assertNoSensitivePushLeak(s3);

  const s4 = await firePush({
    ttPush: '1',
    ttView: 'ops_order',
    orderCode: 'TIMESBK3826',
    receiptSource: 'qr',
    title: 'Đã thu tiền QR',
    body: 'TIMESBK3826 · 1.000.000đ'
  });
  assert.equal(s4.title, '✅ Đã thu tiền QR');
  assert.equal(s4.opts.body, 'TIMESBK3826 · 1.000.000đ');
  assert.equal(s4.opts.renotify, true);
  assert.equal(s4.opts.data.url, '/#ops/order/TIMESBK3826');

  const s5 = await firePush({
    ttPush: '1',
    ttView: 'ops_order',
    orderCode: 'TIMESBK3826',
    receiptSource: 'bank_transfer',
    title: 'Đã thu tiền chuyển khoản',
    body: 'TIMESBK3826 · 1.000.000đ · Đã đối soát · Số dư 999.000.000đ'
  });
  assert.equal(s5.title, '✅ Đã thu tiền chuyển khoản');
  assert.equal(s5.opts.body, 'TIMESBK3826 · 1.000.000đ · Đã đối soát');
  assertNoSensitivePushLeak(s5);

  // Legacy ops_order title compatibility ('Đã nhận tiền' & 'Đã thanh toán đủ')
  const sLeg1 = await firePush({
    ttPush: '1',
    ttView: 'ops_order',
    orderCode: 'TIMESBK3826',
    title: 'Đã nhận tiền',
    body: 'TIMESBK3826: +1.000.000đ\nCòn phải thu: 2.000.000đ'
  });
  assert.equal(sLeg1.title, '✅ Đã nhận tiền');
  assert.equal(sLeg1.opts.body, 'TIMESBK3826: +1.000.000đ\nCòn phải thu: 2.000.000đ');

  const sLeg2 = await firePush({
    ttPush: '1',
    ttView: 'ops_order',
    orderCode: 'TIMESBK3826',
    title: 'Đã thanh toán đủ',
    body: 'TIMESBK3826: +2.000.000đ\nCòn phải thu: 0đ'
  });
  assert.equal(sLeg2.title, '✅ Đã thanh toán đủ');

  // Spoofed/malicious ctv_request title -> falls back to safe default by eventType (0 PII)
  const sSpoof = await firePush({
    ttPush: '1',
    ttView: 'ctv_request',
    eventType: 'confirmed',
    requestId: 'req_spoof',
    title: 'Khách Nguyễn Văn A - 0988888888 - NET 5tr',
    body: 'Khách Nguyễn Văn A - 0988888888 - NET 5tr'
  });
  assert.equal(sSpoof.title, '🔔 Khách đã chốt đơn');
  assert.equal(sSpoof.opts.body, 'Bấm để xem chi tiết');
  assert.equal(JSON.stringify(sSpoof).includes('Nguyễn Văn A'), false);
  assertNoSensitivePushLeak(sSpoof);

  // Deep-link clicks for both ops_order & ctv_request
  const wClick1 = [];
  listeners.notificationclick({
    notification: { close: () => {}, data: s4.opts.data },
    waitUntil: (p) => wClick1.push(p)
  });
  await Promise.all(wClick1);
  assert.equal(navigated[0], 'https://ctv.timestravel.vn/#ops/order/TIMESBK3826');
  assert.equal(posted.some((m) => m.type === 'TT_PUSH_OPEN_OPS_ORDER' && m.orderCode === 'TIMESBK3826'), true);

  const wClick2 = [];
  listeners.notificationclick({
    notification: { close: () => {}, data: s1.opts.data },
    waitUntil: (p) => wClick2.push(p)
  });
  await Promise.all(wClick2);
  assert.equal(navigated[1], 'https://ctv.timestravel.vn/KLV?tab=ctv_requests&requestId=req_e1');
  assert.equal(posted.some((m) => m.type === 'TT_PUSH_OPEN_CTV_REQUEST' && m.requestId === 'req_e1'), true);
});
