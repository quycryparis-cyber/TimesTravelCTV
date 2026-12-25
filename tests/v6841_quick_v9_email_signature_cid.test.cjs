'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const SHARED_RSA = (() => {
  const kid = 'kid-v6841-qsig';
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
})();

async function mintJwt(edgeAuth, { uid, email, role = 'sales', isSuperAdmin = false }) {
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
    SHARED_RSA.pem,
    { kid: SHARED_RSA.kid }
  );
}

function makePlatform(edgeAuth) {
  const docs = new Map();
  const r2Store = new Map();
  const kvStore = new Map();
  const gmailSentRaw = [];
  let txSeq = 1;

  const setDoc = (p, d) => docs.set(p, structuredClone(d));
  const getDoc = (p) => (docs.has(p) ? structuredClone(docs.get(p)) : null);

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2026-12-24T15:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v6841-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), { status: 200 });
    }
    if (url.includes('gmail.googleapis.com/gmail/v1/users/me/messages/send')) {
      const body = JSON.parse(init.body || '{}');
      gmailSentRaw.push(body.raw || '');
      return new Response(JSON.stringify({ id: `gmsg_${gmailSentRaw.length}`, threadId: `gthr_${gmailSentRaw.length}` }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) return new Response('{}', { status: 200 });
    if (url.endsWith(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const prefix = 'projects/timestravelctv/databases/(default)/documents/';
      const out = (body.documents || []).map((full) => {
        const rel = full.startsWith(prefix) ? full.slice(prefix.length) : full;
        if (docs.has(rel)) return { found: toPayload(rel, docs.get(rel)) };
        return { missing: full };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      const prefix = 'projects/timestravelctv/databases/(default)/documents/';
      for (const w of (body.writes || [])) {
        if (w.update?.name) {
          const rel = w.update.name.startsWith(prefix) ? w.update.name.slice(prefix.length) : w.update.name;
          const parsed = edgeAuth.parseFirestoreDoc(w.update);
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const merged = { ...docs.get(rel) };
            for (const fp of w.updateMask.fieldPaths) merged[fp] = parsed[fp];
            docs.set(rel, merged);
          } else {
            docs.set(rel, parsed);
          }
        } else if (w.delete) {
          const rel = w.delete.startsWith(prefix) ? w.delete.slice(prefix.length) : w.delete;
          docs.delete(rel);
        }
      }
      return new Response(JSON.stringify({ writeResults: (body.writes || []).map(() => ({ updateTime: '2026-12-24T15:00:00Z' })) }), { status: 200 });
    }
    const prefix = 'https://firestore.googleapis.com/v1/projects/timestravelctv/databases/(default)/documents/';
    if (url.startsWith(prefix)) {
      const relWithQuery = url.slice(prefix.length);
      const [rawRelPath, queryStr = ''] = relWithQuery.split('?');
      const relPath = decodeURIComponent(rawRelPath);
      const segs = relPath.split('/').filter(Boolean);
      if (method === 'GET' && segs.length === 1) {
        const col = segs[0];
        const documents = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(`${col}/`)) documents.push(toPayload(k, v));
        }
        return new Response(JSON.stringify({ documents }), { status: 200 });
      }
      if (method === 'GET' && segs.length === 2) {
        if (docs.has(relPath)) return new Response(JSON.stringify(toPayload(relPath, docs.get(relPath))), { status: 200 });
        return new Response(JSON.stringify({ error: { code: 404, status: 'NOT_FOUND' } }), { status: 404 });
      }
      if (method === 'PATCH' && segs.length === 2) {
        const body = JSON.parse(init.body || '{}');
        const parsed = edgeAuth.parseFirestoreDoc(body);
        const params = new URLSearchParams(queryStr);
        const mask = params.getAll('updateMask.fieldPaths');
        if (mask.length && docs.has(relPath)) {
          const merged = { ...docs.get(relPath) };
          for (const fp of mask) merged[fp] = parsed[fp];
          docs.set(relPath, merged);
        } else {
          docs.set(relPath, parsed);
        }
        return new Response(JSON.stringify(toPayload(relPath, docs.get(relPath))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ ok: false, error: 'UNMOCKED_URL', url }), { status: 404 });
  }

  const r2Bucket = {
    async put(key, bytes, meta) {
      r2Store.set(key, { bytes: new Uint8Array(bytes), meta });
    },
    async get(key) {
      const rec = r2Store.get(key);
      if (!rec) return null;
      return {
        body: rec.bytes,
        async arrayBuffer() { return rec.bytes.buffer.slice(rec.bytes.byteOffset, rec.bytes.byteOffset + rec.bytes.byteLength); }
      };
    }
  };

  const kv = {
    async get(key) { return kvStore.has(key) ? kvStore.get(key) : null; },
    async put(key, val) { kvStore.set(key, String(val)); }
  };

  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'tt-edge-auth@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    OPS_OAUTH_MASTER_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    GOOGLE_OAUTH_CLIENT_ID: 'gid',
    GOOGLE_OAUTH_CLIENT_SECRET: 'gsec',
    TT_MEDIA_R2: r2Bucket,
    OPS_RATE_KV: kv
  };

  return { docs, r2Store, kvStore, gmailSentRaw, setDoc, getDoc, fetcher, env };
}

function makeReq(url, jwt, bodyObj, extraHeaders = {}) {
  return new Request(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${jwt}`,
      'Content-Type': 'application/json',
      ...extraHeaders
    },
    body: JSON.stringify(bodyObj)
  });
}

const VALID_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89
]);
const VALID_PNG_B64 = Buffer.from(VALID_PNG_BYTES).toString('base64');

async function setupApiEnv() {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');
  const emailMod = await importEsm('functions', 'api', 'ops-email.js');
  const gmailAdapter = await importEsm('functions', '_lib', 'opsGmailAdapter.js');
  const plat = makePlatform(edgeAuth);
  plat.setDoc('ops_system_config/default', {
    activeDataEnv: 'pilot',
    gmailSendMode: 'pilot_allowlist',
    pilotEmailAllowlist: [
      'booking@hotel.vn',
      'khach@example.com',
      'sales1@timestravel.vn',
      'founder@timestravel.vn',
      'agm.timestravel@gmail.com',
      'dieuhanh.timestravel@gmail.com'
    ]
  });
  plat.setDoc('portal_admins/sales1@timestravel.vn', {
    active: true,
    staffRole: 'sales',
    name: 'Nguyen Lan',
    branch: 'HQ',
    staffId: 'NV010'
  });
  plat.setDoc('ops_staff_profiles/NV010', {
    staffId: 'NV010',
    email: 'sales1@timestravel.vn',
    name: 'Nguyen Lan',
    active: true
  });
  plat.setDoc('portal_admins/ctv1@gmail.com', {
    active: true,
    staffRole: 'ctv',
    isCtv: true,
    name: 'CTV Mot',
    staffId: 'CTV001'
  });

  const encTok = await gmailAdapter.encryptSecretPayload({ refreshToken: 'rt_1', accessToken: 'at_1', expiresAt: Date.now() + 3600_000 }, plat.env);
  plat.setDoc('ops_mail_credentials/sales1@timestravel.vn', {
    companyEmail: 'sales1@timestravel.vn',
    ownerLoginEmail: 'sales1@timestravel.vn',
    mailboxScope: 'personal',
    status: 'connected',
    active: true,
    encryptedTokens: encTok
  });

  const salesJwt = await mintJwt(edgeAuth, { uid: 'u_s1', email: 'sales1@timestravel.vn', role: 'sales' });
  const ctvJwt = await mintJwt(edgeAuth, { uid: 'u_ctv1', email: 'ctv1@gmail.com', role: 'ctv' });

  const callOrders = async (payload, jwt = salesJwt) => {
    const res = await ordersMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-orders', jwt, payload),
      env: plat.env,
      fetcher: plat.fetcher
    });
    return { status: res.status, body: await res.json() };
  };

  const callEmail = async (payload, jwt = salesJwt, headers = {}) => {
    const res = await emailMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-email', jwt, payload, headers),
      env: plat.env,
      fetcher: plat.fetcher
    });
    return { status: res.status, body: await res.json() };
  };

  return { plat, callOrders, callEmail, salesJwt, ctvJwt };
}

test('v6.8.41 [1/6] T22-M04 ops-orders: save room_inquiry without guestRepName & without sell price (totalReceivable: null, PENDING_PRICE), draftOrderCode + quickSessionIdemKey anti-dup, lookup_order_or_quote & 409 ORDER_QUOTE_CONFLICT', async () => {
  const { plat, callOrders } = await setupApiEnv();

  // 1. Save quick order WITHOUT guest name AND WITHOUT sell price -> null + PENDING_PRICE (NEVER 0d, NEVER fake guest name)
  const r1 = await callOrders({
    action: 'create_quick',
    quickSessionIdemKey: 'qsk_session_1',
    guestRepName: '',
    totalReceivable: null,
    items: [{
      serviceType: 'hotel',
      supplierName: 'Garrya Mu Cang Chai',
      checkIn: '2026-12-27',
      checkOut: '2026-12-29',
      adults: 5,
      children: 0,
      infants: 0,
      roomLines: [
        { roomName: 'Deluxe (HD 2026)', qty: 1, bedType: 'Double', hasExtraBed: true, extraBedQty: 1 },
        { roomName: 'Deluxe (HD 2026)', qty: 1, bedType: 'Twin', hasExtraBed: false, extraBedQty: 0 }
      ]
    }]
  });
  assert.equal(r1.status, 201);
  assert.equal(r1.body.order.guestRepName, '');
  assert.equal(r1.body.order.bookingIntent, 'room_inquiry');
  assert.equal(r1.body.order.totalReceivable, null, 'Must preserve null, NEVER coerce to 0');
  assert.equal(r1.body.order.pricingStatus, 'PENDING_PRICE');
  assert.equal(r1.body.order.orderProfit, null);
  assert.equal(r1.body.order.totalRooms, 2);

  // 2. Re-submit with same quickSessionIdemKey -> returns SAME orderCode (0 duplicate)
  const rDup = await callOrders({
    action: 'create_quick',
    quickSessionIdemKey: 'qsk_session_1',
    guestRepName: '',
    totalReceivable: null,
    items: [{ serviceType: 'hotel', supplierName: 'Garrya Mu Cang Chai', checkIn: '2026-12-27', checkOut: '2026-12-29', roomLines: [{ roomName: 'Deluxe', qty: 2 }] }]
  });
  assert.equal(rDup.status, 200);
  assert.equal(rDup.body.orderCode, r1.body.orderCode);

  // 3. Edit same session draft via draftOrderCode -> updates IN PLACE without minting a second orderCode
  const rUpd = await callOrders({
    action: 'create_quick',
    draftOrderCode: r1.body.orderCode,
    guestRepName: 'Nguyen Minh Anh',
    totalReceivable: 6830000,
    sourceQuoteCode: 'BG004101',
    items: [{ serviceType: 'hotel', supplierName: 'Garrya Mu Cang Chai', checkIn: '2026-12-27', checkOut: '2026-12-29', roomLines: [{ roomName: 'Deluxe', qty: 2, unitNet: 2500000 }] }]
  });
  assert.equal(rUpd.status, 200);
  assert.equal(rUpd.body.orderCode, r1.body.orderCode);
  assert.equal(rUpd.body.order.guestRepName, 'Nguyen Minh Anh');
  assert.equal(rUpd.body.order.totalReceivable, 6830000);
  assert.equal(rUpd.body.order.pricingStatus, 'COMPLETE');

  const allOrders = [...plat.docs.keys()].filter((k) => k.startsWith('ops_orders/'));
  assert.equal(allOrders.length, 1, 'Only ONE order doc must exist');

  // 4. lookup_order_or_quote: converted quote opens existing order; conflicting orderCode + quoteCode returns 409 ORDER_QUOTE_CONFLICT
  const lkQuote = await callOrders({ action: 'lookup_order_or_quote', quoteCode: 'BG004101' });
  assert.equal(lkQuote.status, 200);
  assert.equal(lkQuote.body.alreadyOrdered, true);
  assert.equal(lkQuote.body.existingOrderCode, r1.body.orderCode);

  const lkConflict = await callOrders({
    action: 'lookup_order_or_quote',
    orderCode: 'TIMESBK999926',
    quoteCode: 'BG004101'
  });
  assert.equal(lkConflict.status, 409);
  assert.equal(lkConflict.body.error, 'ORDER_QUOTE_CONFLICT');
});

test('v6.8.41 [2/6] ops-email Tab Gửi NCC: fixes line 970 enforceMandatoryCc (all 3 internal CCs kept), splits room_inquiry (guest optional) vs confirm_booking (400 MISSING_REQUIRED_BOOKING_INFO)', async () => {
  const { plat, callOrders, callEmail } = await setupApiEnv();

  // Create order with NO guest name (inquiry mode)
  const ord = await callOrders({
    action: 'create_quick',
    guestRepName: '',
    totalReceivable: null,
    items: [{
      serviceType: 'hotel',
      supplierName: 'Garrya Mu Cang Chai',
      checkIn: '2026-12-27',
      checkOut: '2026-12-29',
      adults: 2,
      roomLines: [{ roomName: 'Deluxe', qty: 1 }]
    }]
  });
  const orderCode = ord.body.orderCode;
  const itemId = ord.body.items[0].itemId;

  // 1. confirm_booking WITHOUT guestRepName -> HARD BLOCK 400 MISSING_REQUIRED_BOOKING_INFO
  const blocked = await callEmail({
    action: 'send_item_email',
    orderCode,
    itemId,
    to: 'booking@hotel.vn',
    emailPurpose: 'confirm_booking'
  });
  assert.equal(blocked.status, 400);
  assert.equal(blocked.body.error, 'MISSING_REQUIRED_BOOKING_INFO');
  assert.ok(blocked.body.missingFields.includes('guestRepName'));

  // 2. room_inquiry WITHOUT guestRepName + custom body.cc -> SUCCEEDS, enforces ALL 3 internal CCs, 0 fake guest name!
  const sent = await callEmail({
    action: 'send_item_email',
    orderCode,
    itemId,
    to: 'booking@hotel.vn',
    cc: [], // Client tries to omit internal CCs -> server MUST enforce all 3!
    emailPurpose: 'room_inquiry'
  });
  assert.equal(sent.status, 200);
  assert.equal(sent.body.sent, true);
  assert.ok(sent.body.cc.includes('founder@timestravel.vn'));
  assert.ok(sent.body.cc.includes('agm.timestravel@gmail.com'), 'Must enforce agm CC (fixes line 970 bug)');
  assert.ok(sent.body.cc.includes('dieuhanh.timestravel@gmail.com'), 'Must enforce dieuhanh CC (fixes line 970 bug)');

  const rawMime = Buffer.from(plat.gmailSentRaw[0], 'base64url').toString('utf8');
  assert.equal(rawMime.includes('KHÁCH ĐẠI DIỆN'), false, 'room_inquiry must NOT fabricate fake guest name');
  assert.equal(rawMime.includes('tt-payment-qr'), false, 'Supplier email must NEVER attach customer QR');
});

test('v6.8.41 [3/6] ops-email Tab Gửi khách: server-authoritative PNG VietQR (~6.8KB from MB 9991995119999) CID, Founder-only CC, 0 waiting_supplier mutation, blocks PENDING_PRICE & CTV', async () => {
  const { plat, callOrders, callEmail, ctvJwt } = await setupApiEnv();

  // Order 1: PENDING_PRICE -> QR blocked
  const pendingOrd = await callOrders({
    action: 'create_quick',
    guestRepName: 'Khach Cho Gia',
    totalReceivable: null,
    items: [{ serviceType: 'hotel', supplierName: 'KS A', checkIn: '2026-12-27', checkOut: '2026-12-29', roomLines: [{ roomName: 'Std', qty: 1 }] }]
  });
  const qrBlocked = await callEmail({
    action: 'send_customer_email',
    orderCode: pendingOrd.body.orderCode,
    to: 'khach@example.com',
    includeQr: true,
    qrAmount: 1000000
  });
  assert.equal(qrBlocked.status, 400);
  assert.equal(qrBlocked.body.error, 'ORDER_PENDING_PRICE');

  // Order 2: Valid sell price 5.000.000
  const pricedOrd = await callOrders({
    action: 'create_quick',
    guestRepName: 'Nguyen Minh Anh',
    totalReceivable: 5000000,
    items: [{ serviceType: 'hotel', supplierName: 'Garrya', checkIn: '2026-12-27', checkOut: '2026-12-29', roomLines: [{ roomName: 'Deluxe', qty: 1 }] }]
  });
  const code = pricedOrd.body.orderCode;
  const itemId = pricedOrd.body.items[0].itemId;

  // CTV blocked 403
  const ctvRes = await callEmail({
    action: 'send_customer_email',
    orderCode: code,
    to: 'khach@example.com',
    includeQr: true,
    qrAmount: 2000000
  }, ctvJwt);
  assert.equal(ctvRes.status, 403);

  // Over-remaining blocked 400
  const overRes = await callEmail({
    action: 'send_customer_email',
    orderCode: code,
    to: 'khach@example.com',
    includeQr: true,
    qrAmount: 5500000
  });
  assert.equal(overRes.status, 400);
  assert.equal(overRes.body.error, 'AMOUNT_EXCEEDS_REMAINING');

  // Valid customer email with QR + spoofed client STK (server MUST ignore spoofed STK and use MB 9991995119999!)
  const okSend = await callEmail({
    action: 'send_customer_email',
    orderCode: code,
    to: 'khach@example.com',
    includeQr: true,
    qrAmount: 3000000,
    accountNumber: '0000999988887777', // spoofed -> ignored
    qrBase64: 'SPOOFED_FAKE_QR'
  });
  assert.equal(okSend.status, 200);
  assert.equal(okSend.body.sent, true);
  assert.equal(okSend.body.qrAccountNumber, '9991995119999');
  assert.ok(okSend.body.qrPngByteLength >= 2000 && okSend.body.qrPngByteLength <= 20000, 'Server-generated 1-bit PNG QR bytes');
  assert.equal(okSend.body.itemStatusMutated, false);
  // Only Founder CC (NO agm / dieuhanh)
  assert.deepEqual(okSend.body.cc, ['founder@timestravel.vn']);

  // Verify itemStatus was NOT mutated to waiting_supplier
  const storedItem = plat.getDoc(`ops_order_items/${itemId}`);
  assert.equal(storedItem.itemStatus, 'draft_unsent');

  // Verify 2-level RFC 2387 MIME contains CID PNG QR
  const rawMime = Buffer.from(plat.gmailSentRaw[0], 'base64url').toString('utf8');
  assert.match(rawMime, /multipart\/alternative/);
  assert.match(rawMime, /multipart\/related; type="text\/html"/);
  assert.ok(rawMime.includes('Content-ID: <tt-payment-qr@timestravel.vn>'));
  assert.equal(rawMime.includes('0000999988887777'), false);
});

test('v6.8.41 [4/6] Sales Email Signature API: R2 Magic Bytes (blocks SVG/IDOR/300KB/rate-limit 15/h), saves on ops_staff_profiles (0 new collections), embeds once with CID & Reply-To', async () => {
  const { plat, callEmail, ctvJwt } = await setupApiEnv();

  // 1. Block SVG disguised as image/png
  const svgB64 = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64');
  const badSvg = await callEmail({
    action: 'upload_signature_image',
    staffId: 'NV010',
    slot: 1,
    mimeType: 'image/png',
    dataBase64: svgB64
  });
  assert.equal(badSvg.status, 400);
  assert.equal(badSvg.body.error, 'INVALID_IMAGE_SIGNATURE');

  // 2. Block > 300 KB
  const bigB64 = Buffer.alloc(310 * 1024, 0x41).toString('base64');
  const tooBig = await callEmail({
    action: 'upload_signature_image',
    staffId: 'NV010',
    slot: 1,
    mimeType: 'image/png',
    dataBase64: bigB64
  });
  assert.equal(tooBig.status, 400);
  assert.equal(tooBig.body.error, 'SIGNATURE_IMAGE_TOO_LARGE');

  // 3. Block IDOR (NV010 trying to upload to NV099) & block CTV
  const idor = await callEmail({
    action: 'upload_signature_image',
    staffId: 'NV099',
    slot: 1,
    mimeType: 'image/png',
    dataBase64: VALID_PNG_B64
  });
  assert.equal(idor.status, 403);
  const ctvUp = await callEmail({
    action: 'upload_signature_image',
    staffId: 'CTV001',
    slot: 1,
    mimeType: 'image/png',
    dataBase64: VALID_PNG_B64
  }, ctvJwt);
  assert.equal(ctvUp.status, 403);

  // 4. Valid upload to slot 1 -> R2 key signatures/NV010/slot_1.png + media-img.js ?k= returns HTTP 200 image/png
  const okUp = await callEmail({
    action: 'upload_signature_image',
    staffId: 'NV010',
    slot: 1,
    mimeType: 'image/png',
    dataBase64: VALID_PNG_B64
  });
  assert.equal(okUp.status, 200);
  assert.equal(okUp.body.r2Key, 'signatures/NV010/slot_1.png');
  assert.match(okUp.body.previewUrl, /^\/api\/media-img\?k=signatures%2FNV010%2Fslot_1\.png&v=\d+/);
  assert.ok(plat.r2Store.has('signatures/NV010/slot_1.png'));

  // Direct media-img.js onRequestGet verification (prevents HTTP 400 ?key= mismatch!)
  const { onRequestGet: mediaImgGet } = await importEsm('functions', 'api', 'media-img.js');
  const imgResp = await mediaImgGet({
    request: new Request(`https://ctv.timestravel.vn${okUp.body.previewUrl}`),
    env: { TT_MEDIA_R2: plat.env.TT_MEDIA_R2 }
  });
  assert.equal(imgResp.status, 200);
  assert.equal(imgResp.headers.get('content-type'), 'image/png');

  // 5. Save HTML signature (XSS stripped) onto ops_staff_profiles/NV010 (0 new collections!)
  const saveRes = await callEmail({
    action: 'save_email_signature',
    staffId: 'NV010',
    enabled: true,
    html: `<p onclick="evil()"><strong>Nguyen Lan</strong></p><script>alert(1)</script><img src="${okUp.body.previewUrl}">`,
    images: [{ slot: 1, r2Key: 'signatures/NV010/slot_1.png', mimeType: 'image/png', alt: 'Logo Times' }]
  });
  assert.equal(saveRes.status, 200);
  assert.match(saveRes.body.signature.images[0].previewUrl, /^\/api\/media-img\?k=signatures%2FNV010%2Fslot_1\.png&v=/);
  const staffDoc = plat.getDoc('ops_staff_profiles/NV010');
  assert.ok(staffDoc.emailSignature);
  assert.equal(/<script|onclick/i.test(staffDoc.emailSignature.html), false);

  // 6. Send test signature email -> embeds signature EXACTLY ONCE (<!-- tt-sig-v1 -->), Reply-To, R2 logo -> CID
  const testSend = await callEmail({
    action: 'send_test_signature_email',
    staffId: 'NV010',
    to: 'sales1@timestravel.vn'
  });
  assert.equal(testSend.status, 200);
  assert.equal(testSend.body.signatureApplied, true);
  assert.equal(testSend.body.inlineImageCount, 1);
  assert.equal(testSend.body.replyTo, 'sales1@timestravel.vn');

  const rawMime = Buffer.from(plat.gmailSentRaw[0], 'base64url').toString('utf8');
  assert.match(rawMime, /^Reply-To: sales1@timestravel\.vn$/m);
  assert.ok(rawMime.includes('Content-ID: <tt-sig-1@timestravel.vn>'));

  // 7. KV rate-limit: 15/hour/staff -> 16th upload in same hour returns 429 SIGNATURE_UPLOAD_RATE_LIMITED
  // Note: 3 previous attempts (svg, big, okUp) counted against NV010; finish filling up to 15 and assert 16th is 429
  let hit429 = false;
  for (let i = 0; i < 16; i += 1) {
    const r = await callEmail({
      action: 'upload_signature_image',
      staffId: 'NV010',
      slot: 2,
      mimeType: 'image/png',
      dataBase64: VALID_PNG_B64
    });
    if (r.status === 429) {
      assert.equal(r.body.error, 'SIGNATURE_UPLOAD_RATE_LIMITED');
      hit429 = true;
      break;
    }
  }
  assert.equal(hit429, true, 'Must hit 429 SIGNATURE_UPLOAD_RATE_LIMITED after 15 uploads/hour');
});

test('v6.8.41 [5/6] UI DOM: OpsQuickOrderView v9 (3 tabs, inline pax, + Thêm dòng giường summary, save without guest/price), OpsEmailPreviewView 2 tabs & OpsEmailSignatureView', async () => {
  const quickMod = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
  const emailMod = await importEsm('src', 'views', 'ops', 'OpsEmailPreviewView.js');
  const sigMod = await importEsm('src', 'views', 'ops', 'OpsEmailSignatureView.js');

  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.window = win;
  globalThis.document = win.document;
  const doc = win.document;

  try {
    // A. OpsQuickOrderView v9
    const qHost = doc.createElement('div');
    doc.body.appendChild(qHost);
    const createdPayloads = [];
    const qDispose = quickMod.renderOpsQuickOrderView(qHost, {
      doc,
      window: win,
      actor: { email: 'sales1@timestravel.vn', staffId: 'NV010', staffRole: 'sales' },
      client: {
        listSuppliers: async () => ({ suppliers: [] }),
        createQuickOrder: async (p) => {
          createdPayloads.push(p);
          return { ok: true, orderCode: 'TIMESBK040126', order: { orderCode: 'TIMESBK040126', totalReceivable: p.totalReceivable, pricingStatus: 'PENDING_PRICE' }, items: [{ itemId: 'TIMESBK040126_i1' }] };
        }
      },
      onToast: () => {},
      onOpenEmailPreview: () => {}
    }, {
      supplierName: 'Garrya Mu Cang Chai',
      checkIn: '2026-12-27',
      checkOut: '2026-12-29',
      roomLines: [{ roomName: 'Deluxe', qty: 1, bedType: 'Double', hasExtraBed: true, extraBedQty: 1 }]
    });
    await sleep(40);

    // T22-M03: NO backfill input & bookingDate hidden on Quick Order
    assert.equal(qHost.querySelector('[data-field="backfillReferenceDate"]'), null);
    assert.equal(qHost.querySelector('[data-booking-date-box="true"]').hidden, true);
    // 3 tabs & side-by-side codes pair & inline 3 pax inputs
    assert.equal(qHost.querySelectorAll('[data-order-type]').length, 3);
    assert.ok(qHost.querySelector('[data-quick-codes-pair="true"]'));
    assert.ok(qHost.querySelector('[data-pax-inline="true"]'));
    assert.equal(qHost.querySelector('[data-child-ages-box="true"]').hidden, true);

    // T23-M07 [7.1]: At qty=1, "+ Thêm loại giường" is disabled & clicking does NOT add a 2nd room
    const addBedBtn = qHost.querySelector('[data-quick-action="add-bed-row"]');
    assert.equal(addBedBtn.disabled, true);
    addBedBtn.click();
    await sleep(20);
    assert.equal(qHost.querySelector('[data-room-bed-summary="true"]').textContent, '1 phòng · 1 giường phụ');

    // Save WITHOUT guest name & WITHOUT price -> succeeds with guestRepName: '', totalReceivable: null, bookingIntent: 'room_inquiry'
    qHost.querySelector('[data-action="save-only"]').click();
    await sleep(50);
    assert.equal(createdPayloads.length, 1);
    assert.equal(createdPayloads[0].guestRepName, '');
    assert.equal(createdPayloads[0].bookingIntent, 'room_inquiry');
    assert.equal(createdPayloads[0].totalReceivable, null);
    assert.equal(createdPayloads[0].pricingStatus, 'PENDING_PRICE');
    assert.ok(createdPayloads[0].quickSessionIdemKey);
    qDispose();

    // B. OpsEmailPreviewView 2 tabs (Gửi NCC | Gửi khách)
    const eHost = doc.createElement('div');
    doc.body.appendChild(eHost);
    const sentCust = [];
    const eDispose = emailMod.renderOpsEmailPreviewView(eHost, {
      doc,
      window: win,
      actor: { email: 'sales1@timestravel.vn', staffId: 'NV010', staffRole: 'sales' },
      bootstrap: { config: { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' } },
      client: {
        previewBookingEmail: async () => ({ ok: true, to: 'ks@hotel.vn', cc: [], subject: 'KS | TIMESBK1', bodyText: 'Dear Team,', emailPurpose: 'room_inquiry', guestRepName: '' }),
        previewCustomerEmail: async () => ({ ok: true, to: 'khach@example.com', subject: 'TIMES TRAVEL | TIMESBK1', bodyText: 'Kinh gui Quy khach' }),
        sendCustomerEmail: async (p) => { sentCust.push(p); return { ok: true, sent: true }; },
        getOrderDetail: async () => ({ order: { orderCode: 'TIMESBK1', totalReceivable: 5000000, remainingReceivable: 5000000, pricingStatus: 'COMPLETE' }, items: [{ itemId: 'i1' }] })
      },
      onToast: () => {},
      onOpenOrderDetail: () => {}
    }, { orderCode: 'TIMESBK1', itemId: 'i1', fromQuickOrder: true, totalReceivable: 5000000, remainingReceivable: 5000000 });
    await sleep(60);

    assert.ok(eHost.querySelector('[data-email-tab="supplier"]'));
    assert.ok(eHost.querySelector('[data-email-tab="customer"]'));
    assert.ok(eHost.querySelector('[data-email-purpose="room_inquiry"].is-active'));

    // Switch to Gửi khách tab, edit QR amount & send customer email
    eHost.querySelector('[data-email-tab="customer"]').click();
    await sleep(40);
    assert.equal(eHost.querySelector('[data-email-panel="customer"]').hidden, false);
    const qrAmtInp = eHost.querySelector('[data-customer-field="qrAmount"]');
    qrAmtInp.value = '2000000';
    eHost.querySelector('[data-customer-action="update-qr"]').click();
    eHost.querySelector('[data-customer-field="to"]').value = 'khach@example.com';
    eHost.querySelector('[data-customer-action="send-customer"]').click();
    await sleep(40);
    assert.equal(sentCust.length, 1);
    assert.equal(sentCust[0].includeQr, true);
    assert.equal(sentCust[0].qrAmount, 2000000);
    eDispose();

    // C. OpsEmailSignatureView
    const sHost = doc.createElement('div');
    doc.body.appendChild(sHost);
    const savedSigs = [];
    const sDispose = sigMod.mountOpsEmailSignatureView(sHost, {
      doc,
      window: win,
      actor: { email: 'sales1@timestravel.vn', name: 'Nguyen Lan', staffId: 'NV010', staffRole: 'sales' },
      client: {
        getEmailSignature: async () => ({ ok: true, staffId: 'NV010', signature: { enabled: true, html: '<strong>Nguyen Lan</strong>', images: [] } }),
        saveEmailSignature: async (p) => { savedSigs.push(p); return { ok: true, signature: p }; },
        sendTestSignatureEmail: async () => ({ ok: true, simulated: true, inlineImageCount: 0 })
      },
      onToast: () => {}
    });
    await sleep(40);
    assert.ok(sHost.querySelector('[data-sig-toolbar="true"]'));
    assert.equal(sHost.querySelectorAll('[data-sig-slot]').length, 2);
    sHost.querySelector('[data-sig-preview-mode="mobile"]').click();
    assert.ok(sHost.querySelector('[data-sig-preview="true"]').classList.contains('is-mobile'));
    sHost.querySelector('[data-sig-action="save"]').click();
    await sleep(40);
    assert.equal(savedSigs.length, 1);
    sDispose();
  } finally {
    win.close();
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

test('v6.8.41 [6/6] Hygiene: Zero Emoji, Zero External CDN across all w-quick-sig owned files', () => {
  const emojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  const owned = [
    'src/views/ops/OpsQuickOrderView.js',
    'src/views/ops/OpsDetailedOrderView.js',
    'src/views/ops/OpsEmailPreviewView.js',
    'src/views/ops/OpsEmailSignatureView.js',
    'assets/ops-quick-v9.css',
    'functions/api/ops-orders.js',
    'functions/api/ops-email.js'
  ];
  for (const rel of owned) {
    const src = read(rel);
    assert.equal(emojiRe.test(src), false, `${rel} must have 0 Emoji`);
    assert.equal(cdnRe.test(src), false, `${rel} must have 0 external CDN`);
  }
});
