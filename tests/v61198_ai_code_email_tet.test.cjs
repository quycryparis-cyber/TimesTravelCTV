'use strict';

/**
 * Times Travel CTV v6.11.98 — Verification Suite (Items #9, #10, #11b, #12)
 * Covers:
 *   - Item #9:  reconcileOrderHeaderFromItems copies primarySupplierCode;
 *               appendAutoDiffCommentInTx writes changeSource: 'manual' (human edits) / 'ai_accepted' (AI accept)
 *   - Item #10: gmailListMessages + gmailGetMessage bounded fallback catches subject-change & CC replies;
 *               strict cross-thread proof (verified sender + (exact orderCode OR supplier+guest+stayDates) + exact service);
 *               exact single match sets 'AI gợi ý', persists gmailWebUrl/sourceThreadId/sourceMessageId/aiActorName/aiSuggestedAt,
 *               appends deduped internal AI comment (deduped on repeat poll);
 *               wrong sender, ambiguous multi-order email, multi-service mismatch -> HOLD_PENDING (no wrong CODE);
 *               manual CODE never overwritten (records codeConflictAlert).
 *   - Item #11b: Op Timestravel <op@timestravel.vn> From fallback + sendAsConsentHint + real SendAs priority;
 *                opsCtvNotificationBridge formats From header with display name (0 Cc/Bcc);
 *                Tet gold border centered responsive frame clamps wide 2-col signatures + handleSendTestSignatureEmail wrapped!
 *   - Item #12: fcmEdgePush.js emits /KLV?order=... (never /#ops/order/...).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { repoFileUrl } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));

const SAMPLE_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=',
  'base64'
);

const SHARED_RSA = (() => {
  const kid = 'kid-v61198-orders-email';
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

function extractDecodedHtmlFromMime(mimeText) {
  const re = /Content-Type:\s*text\/html;\s*charset="UTF-8"\r\nContent-Transfer-Encoding:\s*base64\r\n\r\n([\s\S]*?)\r\n--/i;
  const m = re.exec(String(mimeText || ''));
  if (!m) return '';
  return Buffer.from(m[1].replace(/\s+/g, ''), 'base64').toString('utf8');
}

function extractHeaderValue(mimeText, headerName) {
  const re = new RegExp(`^${headerName}:\\s*(.+)$`, 'mi');
  const m = re.exec(String(mimeText || ''));
  return m ? m[1].trim() : '';
}

function makeGmailMessage({ id, threadId, from, to = 'op@timestravel.vn', cc = '', subject, bodyText, internalDateMs }) {
  const rawB64 = Buffer.from(String(bodyText || ''), 'utf8').toString('base64url');
  const headers = [
    { name: 'From', value: from },
    { name: 'To', value: to },
    { name: 'Subject', value: subject },
    { name: 'Message-ID', value: `<${id}@supplier.example>` }
  ];
  if (cc) headers.push({ name: 'Cc', value: cc });
  return {
    id,
    threadId,
    internalDate: String(internalDateMs || Date.now()),
    snippet: String(bodyText || '').slice(0, 180),
    payload: {
      mimeType: 'text/plain',
      headers,
      body: { data: rawB64 }
    }
  };
}

function makePlatform(edgeAuth, { sendAsByEmail = {} } = {}) {
  const docs = new Map();
  const r2Store = new Map();
  const gmailSent = [];
  const gmailThreadsById = new Map();
  const gmailMessagesById = new Map();
  const gmailListQueries = [];
  const fcmCalls = [];
  let txSeq = 1;

  const setDoc = (p, d) => docs.set(p, structuredClone(d));
  const getDoc = (p) => (docs.has(p) ? structuredClone(docs.get(p)) : null);
  const listDocsByCol = (col) => {
    const out = [];
    for (const [k, v] of docs.entries()) {
      if (k.startsWith(`${col}/`)) out.push({ id: k.slice(col.length + 1), data: structuredClone(v) });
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
      updateTime: '2027-01-02T05:00:00Z'
    };
  }

  function matchFieldFilter(docData, filter) {
    if (!filter?.fieldFilter) return true;
    const { field, op, value } = filter.fieldFilter;
    const fp = field?.fieldPath;
    if (!fp) return true;
    const actual = docData?.[fp];
    if (op === 'EQUAL') {
      const expected = edgeAuth.parseFirestoreDoc({ fields: { v: value } }).v;
      return actual === expected;
    }
    if (op === 'IN') {
      const expectedArr = (value?.arrayValue?.values || []).map((v) => edgeAuth.parseFirestoreDoc({ fields: { v } }).v);
      return expectedArr.includes(actual);
    }
    return true;
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({
        access_token: 'mock-access-v61198',
        refresh_token: 'mock-refresh-v61198',
        expires_in: 3600
      }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), { status: 200 });
    }
    if (url.includes('fcm.googleapis.com/v1/projects/')) {
      const body = JSON.parse(init.body || '{}');
      fcmCalls.push(body);
      return new Response(JSON.stringify({ name: `projects/timestravelctv/messages/fcm_${fcmCalls.length}` }), { status: 200 });
    }
    if (url.includes('gmail.googleapis.com/gmail/v1/users/me/profile')) {
      return new Response(JSON.stringify({ emailAddress: 'op@timestravel.vn' }), { status: 200 });
    }
    const sendAsMatch = /gmail\.googleapis\.com\/gmail\/v1\/users\/me\/settings\/sendAs\/([^?]+)/.exec(url);
    if (sendAsMatch) {
      const addr = decodeURIComponent(sendAsMatch[1]).toLowerCase();
      if (Object.prototype.hasOwnProperty.call(sendAsByEmail, addr)) {
        const val = sendAsByEmail[addr];
        if (val && typeof val === 'object' && val.status) {
          return new Response(JSON.stringify({ error: { code: val.status } }), { status: val.status });
        }
        return new Response(JSON.stringify({ sendAsEmail: addr, displayName: val }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: { code: 403 } }), { status: 403 });
    }
    if (url.includes('gmail.googleapis.com/gmail/v1/users/me/messages/send')) {
      const body = JSON.parse(init.body || '{}');
      const idx = gmailSent.length + 1;
      const threadId = body.threadId || `gthr_98_${idx}`;
      gmailSent.push({
        raw: body.raw || '',
        threadId,
        mimeText: Buffer.from(body.raw || '', 'base64url').toString('utf8')
      });
      return new Response(JSON.stringify({ id: `gmsg_98_${idx}`, threadId }), { status: 200 });
    }
    const listMsgsMatch = /gmail\.googleapis\.com\/gmail\/v1\/users\/me\/messages\?(.+)$/.exec(url);
    if (listMsgsMatch && method === 'GET') {
      const params = new URLSearchParams(listMsgsMatch[1]);
      const q = params.get('q') || '';
      const maxResults = Number(params.get('maxResults')) || 15;
      gmailListQueries.push({ q, maxResults });
      const stubs = [...gmailMessagesById.values()]
        .slice(0, maxResults)
        .map((m) => ({ id: m.id, threadId: m.threadId }));
      return new Response(JSON.stringify({ messages: stubs, resultSizeEstimate: stubs.length }), { status: 200 });
    }
    const getMsgMatch = /gmail\.googleapis\.com\/gmail\/v1\/users\/me\/messages\/([^?/]+)(?:\?|$)/.exec(url);
    if (getMsgMatch && method === 'GET') {
      const mid = decodeURIComponent(getMsgMatch[1]);
      if (gmailMessagesById.has(mid)) {
        return new Response(JSON.stringify(gmailMessagesById.get(mid)), { status: 200 });
      }
      return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
    }
    const threadMatch = /gmail\.googleapis\.com\/gmail\/v1\/users\/me\/threads\/([^?]+)/.exec(url);
    if (threadMatch) {
      const tid = decodeURIComponent(threadMatch[1]);
      if (gmailThreadsById.has(tid)) {
        return new Response(JSON.stringify(gmailThreadsById.get(tid)), { status: 200 });
      }
      return new Response(JSON.stringify({ id: tid, messages: [] }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) return new Response('{}', { status: 200 });
    if (url.endsWith(':runQuery')) {
      const body = JSON.parse(init.body || '{}');
      const sq = body.structuredQuery || {};
      const col = sq.from?.[0]?.collectionId || '';
      const limit = Number(sq.limit) || 100;
      const rows = [];
      for (const [k, v] of docs.entries()) {
        if (!k.startsWith(`${col}/`)) continue;
        if (matchFieldFilter(v, sq.where)) {
          rows.push({ document: toPayload(k, v) });
          if (rows.length >= limit) break;
        }
      }
      return new Response(JSON.stringify(rows.length ? rows : [{ readTime: '2027-01-02T05:00:00Z' }]), { status: 200 });
    }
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
      return new Response(JSON.stringify({ writeResults: (body.writes || []).map(() => ({ updateTime: '2027-01-02T05:00:00Z' })) }), { status: 200 });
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

  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'tt-edge-auth@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    OPS_OAUTH_MASTER_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    GOOGLE_OAUTH_CLIENT_ID: 'gid',
    GOOGLE_OAUTH_CLIENT_SECRET: 'gsec',
    FCM_WEB_PUSH_VAPID_KEY: 'BTestVapidPublicKeyForV61198VerificationSuite0123456789ABCDEF',
    TT_MEDIA_R2: {
      async get(key) {
        if (!r2Store.has(key)) return null;
        const buf = r2Store.get(key);
        return {
          async arrayBuffer() {
            return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
          }
        };
      }
    }
  };

  return {
    docs,
    r2Store,
    gmailSent,
    gmailThreadsById,
    gmailMessagesById,
    gmailListQueries,
    fcmCalls,
    setDoc,
    getDoc,
    listDocsByCol,
    fetcher,
    env
  };
}

async function setupEnv({
  sendAsByEmail = {},
  mailboxEmail = 'op@timestravel.vn',
  actorName = '',
  credDisplayName = '',
  credSendAsDisplayName = '',
  oauthScope = 'https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly'
} = {}) {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const emailMod = await importEsm('functions', 'api', 'ops-email.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');
  const gmailAdapter = await importEsm('functions', '_lib', 'opsGmailAdapter.js');
  const plat = makePlatform(edgeAuth, { sendAsByEmail });

  plat.setDoc('ops_system_config/default', {
    activeDataEnv: 'pilot',
    gmailSendMode: 'pilot_allowlist',
    pilotEmailAllowlist: [
      'booking@koiresort.vn',
      'sales@koiresort.vn',
      'rsvn@furamavietnam.com',
      'founder@timestravel.vn',
      mailboxEmail
    ]
  });

  plat.setDoc(`portal_admins/${mailboxEmail}`, {
    email: mailboxEmail,
    name: actorName,
    staffId: 'NV098',
    staffRole: 'sales',
    role: 'sales',
    branchCode: 'HQ',
    active: true
  });

  plat.r2Store.set('signatures/NV098/slot_1.png', SAMPLE_PNG_BYTES);
  plat.setDoc('ops_staff_profiles/NV098', {
    staffId: 'NV098',
    email: mailboxEmail,
    name: actorName,
    emailSignature: {
      enabled: true,
      html: '<table width="760" cellpadding="0" cellspacing="0" border="0"><tr><td width="180"><img src="/api/media-img?k=signatures%2FNV098%2Fslot_1.png&v=1" width="130" alt="Times Travel"></td><td width="580"><strong>Bộ phận Điều hành Times Travel</strong><br>Hotline: 1900 1234 · timestravel.vn</td></tr></table>',
      plainText: 'Bộ phận Điều hành Times Travel | Hotline: 1900 1234',
      images: [{ slot: 1, r2Key: 'signatures/NV098/slot_1.png', mimeType: 'image/png', alt: 'Times Travel', width: 130 }],
      updatedAt: '2027-01-02T00:00:00Z'
    }
  });

  const encTok = await gmailAdapter.encryptSecretPayload({
    accessToken: 'gm-access-98',
    refreshToken: 'gm-refresh-98',
    scope: oauthScope,
    expiresAt: new Date(Date.now() + 3600_000).toISOString()
  }, plat.env);

  plat.setDoc(`ops_mail_credentials/${mailboxEmail}`, {
    companyEmail: mailboxEmail,
    displayName: credDisplayName,
    sendAsDisplayName: credSendAsDisplayName,
    oauthScope,
    ownerLoginEmail: mailboxEmail,
    mailboxScope: 'personal',
    status: 'connected',
    active: true,
    verified: true,
    encryptedTokens: encTok
  });

  const jwt = await mintJwt(edgeAuth, { uid: 'u_op_98', email: mailboxEmail, role: 'sales' });
  const callEmail = async (payload) => {
    const res = await emailMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ops-email', {
        method: 'POST',
        headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }),
      env: plat.env,
      fetcher: plat.fetcher
    });
    return { status: res.status, body: JSON.parse(await res.text()) };
  };
  const callOrders = async (payload) => {
    const res = await ordersMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ops-orders', {
        method: 'POST',
        headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }),
      env: plat.env,
      fetcher: plat.fetcher
    });
    return { status: res.status, body: JSON.parse(await res.text()) };
  };

  return { edgeAuth, emailMod, ordersMod, gmailAdapter, plat, callEmail, callOrders };
}

// ============================================================================
// TC01: Item #9 — reconcileOrderHeaderFromItems copies primarySupplierCode
//       & manual CODE save writes changeSource: 'manual' (and ai_accepted for AI accept)
// ============================================================================
test('v6.11.98 [TC01] Item #9: reconcileOrderHeaderFromItems copies primarySupplierCode & manual CODE save sets changeSource=manual', async () => {
  const { ordersMod, plat, callOrders } = await setupEnv({ actorName: 'Nguyễn Ngọc Bích' });

  // 1) reconcileOrderHeaderFromItems copies primarySupplierCode from rebuilt items
  const reconciled = ordersMod.reconcileOrderHeaderFromItems(
    {
      orderCode: 'TIMESBK0227',
      dataEnv: 'pilot',
      status: 'waiting_supplier',
      primarySupplierCode: '',
      primarySupplierCodeRef: '',
      totalReceivable: 5000000
    },
    [{
      itemId: 'it_227',
      orderCode: 'TIMESBK0227',
      serviceType: 'hotel',
      supplierCode: 'KS_KOI',
      supplierName: 'KOI Resort & Spa Hội An',
      supplierCodeRef: 'BK1376875',
      supplierCodes: ['BK1376875'],
      itemStatus: 'confirmed',
      checkIn: '2027-03-10',
      checkOut: '2027-03-12',
      nights: 2,
      roomLines: [{ roomName: 'Deluxe Garden', qty: 1, nights: 2, netPrice: 2000000, sellingPrice: 2500000 }]
    }]
  );
  assert.equal(reconciled.primarySupplierCode, 'KS_KOI', 'reconcileOrderHeaderFromItems MUST copy primarySupplierCode');
  assert.equal(reconciled.primarySupplierCodeRef, 'BK1376875');

  // 2) Human manual CODE save via quick_save_supplier_code -> comment has changeSource: 'manual'
  plat.setDoc('ops_orders/TIMESBK9801', {
    orderCode: 'TIMESBK9801',
    dataEnv: 'pilot',
    status: 'waiting_supplier',
    guestRepName: 'Trần Văn Nam',
    salesEmail: 'op@timestravel.vn',
    createdByEmail: 'op@timestravel.vn',
    branchCode: 'HQ',
    checkIn: '2027-03-10',
    checkOut: '2027-03-12',
    totalReceivable: 4000000,
    itemIds: ['it_9801']
  });
  plat.setDoc('ops_order_items/it_9801', {
    itemId: 'it_9801',
    orderCode: 'TIMESBK9801',
    serviceType: 'hotel',
    supplierCode: 'KS_KOI',
    supplierName: 'KOI Resort',
    itemStatus: 'waiting_supplier',
    checkIn: '2027-03-10',
    checkOut: '2027-03-12',
    supplierCodeRef: '',
    supplierCodes: []
  });

  const saveRes = await callOrders({
    action: 'quick_save_supplier_code',
    orderCode: 'TIMESBK9801',
    itemId: 'it_9801',
    supplierCodeRef: 'MANUAL-8899',
    source: 'manual'
  });
  assert.equal(saveRes.status, 200);
  assert.ok(saveRes.body.autoDiffComment, 'Manual CODE save must produce autoDiffComment');
  assert.equal(saveRes.body.autoDiffComment.changeSource, 'manual', 'Human manual CODE save MUST set changeSource=manual');

  const storedComments = plat.listDocsByCol('ops_order_comments');
  assert.equal(storedComments.length, 1);
  assert.equal(storedComments[0].data.changeSource, 'manual');

  // 3) Accepting AI suggestion via set_supplier_code -> comment has changeSource: 'ai_accepted'
  plat.setDoc('ops_order_items/it_9801', {
    ...plat.getDoc('ops_order_items/it_9801'),
    supplierCodeRef: '',
    supplierCodes: [],
    supplierCodeSource: '',
    suggestedSupplierCode: 'AI-7766',
    emailCodeSuggestion: { bestCode: 'AI-7766' }
  });
  const acceptRes = await callOrders({
    action: 'set_supplier_code',
    orderCode: 'TIMESBK9801',
    itemId: 'it_9801',
    mode: 'accept_suggestion'
  });
  assert.equal(acceptRes.status, 200);
  assert.equal(acceptRes.body.autoDiffComment.changeSource, 'ai_accepted', 'AI accept MUST set changeSource=ai_accepted');
});

// ============================================================================
// TC02: Item #10 — Cross-thread subject-change reply & CC reply via gmailListMessages fallback
//       + AI gợi ý + gmailWebUrl + sourceThreadId + aiActorName + deduped internal comment
// ============================================================================
test('v6.11.98 [TC02] Item #10: Subject-change & CC replies caught by gmailListMessages fallback, sets AI gợi ý + metadata + deduped comment', async () => {
  const { plat, callEmail } = await setupEnv();

  // Case A: Subject-change reply (original thread gthr_0227_orig has NO inbound; NCC replied on new thread gthr_0227_newsubj with orderCode)
  plat.setDoc('ops_suppliers/KS_KOI', {
    supplierCode: 'KS_KOI',
    name: 'KOI Resort Hội An',
    bookingEmail: 'booking@koiresort.vn',
    bookingCcEmails: ['sales@koiresort.vn']
  });
  plat.setDoc('ops_orders/TIMESBK0227', {
    orderCode: 'TIMESBK0227',
    dataEnv: 'pilot',
    status: 'waiting_supplier',
    guestRepName: 'Nguyễn Minh Anh',
    salesEmail: 'op@timestravel.vn',
    createdByEmail: 'op@timestravel.vn',
    branchCode: 'HQ',
    checkIn: '2027-03-10',
    checkOut: '2027-03-12',
    itemIds: ['it_0227']
  });
  plat.setDoc('ops_order_items/it_0227', {
    itemId: 'it_0227',
    orderCode: 'TIMESBK0227',
    serviceType: 'hotel',
    supplierCode: 'KS_KOI',
    supplierName: 'KOI Resort Hội An',
    itemStatus: 'waiting_supplier',
    checkIn: '2027-03-10',
    checkOut: '2027-03-12',
    gmailThreadId: 'gthr_0227_orig',
    emailThreadDocId: 'TIMESBK0227__it_0227'
  });
  plat.setDoc('ops_email_threads/TIMESBK0227__it_0227', {
    threadDocId: 'TIMESBK0227__it_0227',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK0227',
    itemId: 'it_0227',
    gmailThreadId: 'gthr_0227_orig',
    to: 'booking@koiresort.vn',
    senderCompanyEmail: 'op@timestravel.vn',
    actualActorLoginEmail: 'op@timestravel.vn'
  });

  // Original thread only contains our outbound email (0 inbound replies)
  plat.gmailThreadsById.set('gthr_0227_orig', {
    id: 'gthr_0227_orig',
    messages: [makeGmailMessage({
      id: 'm_out_0227',
      threadId: 'gthr_0227_orig',
      from: 'op@timestravel.vn',
      to: 'booking@koiresort.vn',
      subject: 'Đặt phòng KOI Resort - TIMESBK0227',
      bodyText: 'Xin đặt phòng cho khách Nguyễn Minh Anh',
      internalDateMs: Date.parse('2027-01-02T01:00:00Z')
    })]
  });

  // NCC changed subject -> Gmail created a separate thread gthr_0227_newsubj!
  plat.gmailMessagesById.set('m_subj_0227', makeGmailMessage({
    id: 'm_subj_0227',
    threadId: 'gthr_0227_newsubj',
    from: 'booking@koiresort.vn',
    to: 'op@timestravel.vn',
    subject: '[CONFIRMED] KOI Resort - TIMESBK0227',
    bodyText: 'Dạ em xác nhận booking TIMESBK0227. Mã đặt phòng: BK0227999 ạ.',
    internalDateMs: Date.parse('2027-01-02T02:30:00Z')
  }));

  const sync1 = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK0227' });
  assert.equal(sync1.status, 200);
  assert.ok(plat.gmailListQueries.length >= 1, 'Must invoke bounded gmailListMessages fallback');
  assert.ok(plat.gmailListQueries[0].q.includes('newer_than:14d'), 'Search query MUST be bounded by newer_than:14d');
  assert.ok(plat.gmailListQueries[0].q.includes('TIMESBK0227'), 'Search query MUST include orderCode');

  const itemAfter = plat.getDoc('ops_order_items/it_0227');
  assert.equal(itemAfter.supplierCodeRef, 'BK0227999');
  assert.equal(itemAfter.codeSuggestionBadge, 'AI gợi ý');
  assert.equal(itemAfter.aiActorName, 'AI hệ thống');
  assert.ok(itemAfter.aiSuggestedAt && !Number.isNaN(Date.parse(itemAfter.aiSuggestedAt)));
  assert.equal(itemAfter.sourceThreadId, 'gthr_0227_newsubj');
  assert.equal(itemAfter.sourceMessageId, 'm_subj_0227');
  assert.equal(itemAfter.gmailWebUrl, 'https://mail.google.com/mail/u/0/#all/gthr_0227_newsubj');
  assert.equal(itemAfter.emailCodeSuggestion.codeSuggestionBadge, 'AI gợi ý');
  assert.equal(itemAfter.emailCodeSuggestion.aiActorName, 'AI hệ thống');
  assert.equal(itemAfter.emailCodeSuggestion.sourceThreadId, 'gthr_0227_newsubj');
  assert.equal(itemAfter.emailCodeSuggestion.sourceMessageId, 'm_subj_0227');
  assert.equal(itemAfter.emailCodeSuggestion.gmailWebUrl, 'https://mail.google.com/mail/u/0/#all/gthr_0227_newsubj');

  // Verify internal AI comment created
  const comments1 = plat.listDocsByCol('ops_order_comments');
  assert.equal(comments1.length, 1, 'Must create exactly 1 internal AI comment');
  const cmt = comments1[0].data;
  assert.equal(cmt.commentType, 'ai_code_suggestion');
  assert.equal(cmt.changeSource, 'ai_suggested');
  assert.equal(cmt.authorName, 'AI hệ thống');
  assert.equal(cmt.gmailWebUrl, 'https://mail.google.com/mail/u/0/#all/gthr_0227_newsubj');
  assert.equal(cmt.suggestedCode, 'BK0227999');
  assert.ok(cmt.body.includes('BK0227999'));
  assert.ok(cmt.createdAt);

  // Re-polling MUST NOT duplicate comment (deduped by processedMessageIds + deterministic comment docId)
  const sync2 = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK0227' });
  assert.equal(sync2.status, 200);
  assert.equal(plat.listDocsByCol('ops_order_comments').length, 1, 'Re-polling MUST NEVER create duplicate AI comments');

  // Case B: CC reply (NCC CC'd op@timestravel.vn on a new thread, matching by supplier + guestName + stayDates WITHOUT orderCode)
  plat.gmailMessagesById.clear();
  plat.setDoc('ops_orders/TIMESBK0228', {
    orderCode: 'TIMESBK0228',
    dataEnv: 'pilot',
    status: 'waiting_supplier',
    guestRepName: 'Lê Hoàng Phúc',
    salesEmail: 'op@timestravel.vn',
    createdByEmail: 'op@timestravel.vn',
    branchCode: 'HQ',
    checkIn: '2027-04-05',
    checkOut: '2027-04-07',
    itemIds: ['it_0228']
  });
  plat.setDoc('ops_order_items/it_0228', {
    itemId: 'it_0228',
    orderCode: 'TIMESBK0228',
    serviceType: 'hotel',
    supplierCode: 'KS_KOI',
    supplierName: 'KOI Resort Hội An',
    itemStatus: 'waiting_supplier',
    checkIn: '2027-04-05',
    checkOut: '2027-04-07',
    gmailThreadId: 'gthr_0228_orig',
    emailThreadDocId: 'TIMESBK0228__it_0228'
  });
  plat.setDoc('ops_email_threads/TIMESBK0228__it_0228', {
    threadDocId: 'TIMESBK0228__it_0228',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK0228',
    itemId: 'it_0228',
    gmailThreadId: 'gthr_0228_orig',
    to: 'booking@koiresort.vn',
    cc: ['sales@koiresort.vn'],
    senderCompanyEmail: 'op@timestravel.vn',
    actualActorLoginEmail: 'op@timestravel.vn'
  });
  plat.gmailThreadsById.set('gthr_0228_orig', { id: 'gthr_0228_orig', messages: [] });
  plat.gmailMessagesById.set('m_cc_0228', makeGmailMessage({
    id: 'm_cc_0228',
    threadId: 'gthr_0228_cc_thread',
    from: 'sales@koiresort.vn',
    to: 'reservations@koiresort.vn',
    cc: 'op@timestravel.vn',
    subject: 'Xác nhận phòng khách Lê Hoàng Phúc',
    bodyText: 'Chào anh/chị, xác nhận đặt phòng cho khách Lê Hoàng Phúc check-in 05/04/2027 - check-out 07/04/2027. Mã đặt phòng: KOI-CC-4455 ạ.',
    internalDateMs: Date.parse('2027-01-02T03:00:00Z')
  }));

  const syncCc = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK0228' });
  assert.equal(syncCc.status, 200);
  const itemCc = plat.getDoc('ops_order_items/it_0228');
  assert.equal(itemCc.supplierCodeRef, 'KOI-CC-4455', 'CC reply matching supplier + guestName + stayDates MUST extract CODE');
  assert.equal(itemCc.sourceThreadId, 'gthr_0228_cc_thread');
  assert.equal(itemCc.codeSuggestionBadge, 'AI gợi ý');
  assert.equal(itemCc.aiActorName, 'AI hệ thống');
});

// ============================================================================
// TC03: Item #10 — Fail-closed guards: wrong sender, ambiguous multi-order, multi-service mismatch -> HOLD_PENDING
//       AND manual CODE never overwritten (records codeConflictAlert)
// ============================================================================
test('v6.11.98 [TC03] Item #10: Wrong sender, ambiguous multi-order, multi-service mismatch -> HOLD_PENDING; manual CODE preserved with codeConflictAlert', async () => {
  const { emailMod, plat, callEmail } = await setupEnv();

  // 1) Wrong/untrusted sender in cross-thread fallback -> ignored/rejected (NO CODE)
  plat.setDoc('ops_orders/TIMESBK9810', {
    orderCode: 'TIMESBK9810',
    dataEnv: 'pilot',
    status: 'waiting_supplier',
    guestRepName: 'Phạm Quốc Bảo',
    salesEmail: 'op@timestravel.vn',
    createdByEmail: 'op@timestravel.vn',
    checkIn: '2027-05-01',
    checkOut: '2027-05-03',
    itemIds: ['it_9810']
  });
  plat.setDoc('ops_order_items/it_9810', {
    itemId: 'it_9810',
    orderCode: 'TIMESBK9810',
    serviceType: 'hotel',
    supplierCode: 'KS_KOI',
    supplierName: 'KOI Resort',
    itemStatus: 'waiting_supplier',
    checkIn: '2027-05-01',
    checkOut: '2027-05-03',
    gmailThreadId: 'gthr_9810_orig',
    emailThreadDocId: 'TIMESBK9810__it_9810'
  });
  plat.setDoc('ops_email_threads/TIMESBK9810__it_9810', {
    threadDocId: 'TIMESBK9810__it_9810',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK9810',
    itemId: 'it_9810',
    gmailThreadId: 'gthr_9810_orig',
    to: 'booking@koiresort.vn',
    senderCompanyEmail: 'op@timestravel.vn',
    actualActorLoginEmail: 'op@timestravel.vn'
  });
  plat.gmailThreadsById.set('gthr_9810_orig', { id: 'gthr_9810_orig', messages: [] });
  plat.gmailMessagesById.set('m_wrong_sender', makeGmailMessage({
    id: 'm_wrong_sender',
    threadId: 'gthr_9810_evil',
    from: 'spoof@unknown-domain.xyz',
    subject: 'Re: TIMESBK9810',
    bodyText: 'Mã đặt phòng: EVIL9999 cho đơn TIMESBK9810',
    internalDateMs: Date.parse('2027-01-02T03:10:00Z')
  }));

  const resWrong = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK9810' });
  assert.equal(resWrong.status, 200);
  assert.equal(plat.getDoc('ops_order_items/it_9810').supplierCodeRef || '', '', 'Wrong sender MUST NOT set CODE');

  // 2) Ambiguous multi-order email (mentions 2 TIMESBK codes) -> HOLD_PENDING (AMBIGUOUS_CROSS_THREAD_MATCH)
  plat.gmailMessagesById.clear();
  plat.gmailMessagesById.set('m_multi_order', makeGmailMessage({
    id: 'm_multi_order',
    threadId: 'gthr_9810_ambig',
    from: 'booking@koiresort.vn',
    subject: 'Xác nhận 2 booking TIMESBK9810 và TIMESBK9811',
    bodyText: 'Em gửi mã đặt phòng: BK555555 cho TIMESBK9810 và TIMESBK9811.',
    internalDateMs: Date.parse('2027-01-02T03:20:00Z')
  }));
  const resAmbigMulti = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK9810' });
  assert.equal(resAmbigMulti.status, 200);
  assert.equal(resAmbigMulti.body.results[0].recommendedAction, 'HOLD_PENDING');
  assert.equal(resAmbigMulti.body.results[0].mismatchReason, 'AMBIGUOUS_CROSS_THREAD_MATCH');
  assert.equal(plat.getDoc('ops_order_items/it_9810').supplierCodeRef || '', '', 'Ambiguous multi-order MUST NOT auto-assign CODE');

  // 3) Ambiguous 2 active orders with same supplier + guest + stayDates (unit check on verifySupplierInboundSenderAndThread)
  const ambigTwoActiveCheck = emailMod.verifySupplierInboundSenderAndThread(
    {
      gmailThreadId: 'gthr_other_99',
      from: 'booking@koiresort.vn',
      subject: 'Xác nhận phòng Phạm Quốc Bảo',
      bodyText: 'Khách Phạm Quốc Bảo nhận phòng 01/05/2027 - 03/05/2027. Mã đặt phòng: BK777111.'
    },
    {
      thread: { gmailThreadId: 'gthr_9810_orig', orderCode: 'TIMESBK9810', to: 'booking@koiresort.vn' },
      item: { itemId: 'it_9810', orderCode: 'TIMESBK9810', supplierCode: 'KS_KOI', checkIn: '2027-05-01', checkOut: '2027-05-03' },
      order: { orderCode: 'TIMESBK9810', guestRepName: 'Phạm Quốc Bảo' },
      allowCrossThreadMatch: true,
      activeOrderItems: [
        {
          item: { itemId: 'it_9810_b', orderCode: 'TIMESBK9811', supplierCode: 'KS_KOI', itemStatus: 'waiting_supplier', checkIn: '2027-05-01', checkOut: '2027-05-03' },
          order: { orderCode: 'TIMESBK9811', status: 'waiting_supplier', guestRepName: 'Phạm Quốc Bảo' },
          thread: { orderCode: 'TIMESBK9811', to: 'booking@koiresort.vn' }
        }
      ]
    }
  );
  assert.equal(ambigTwoActiveCheck.verified, false);
  assert.equal(ambigTwoActiveCheck.reason, 'AMBIGUOUS_CROSS_THREAD_MATCH');

  // 4) Multi-service mismatch on same order (2 items on same order, email confirms sibling room 'Suite Villa' instead of target 'Deluxe Garden')
  plat.gmailMessagesById.clear();
  plat.setDoc('ops_orders/TIMESBK9812', {
    orderCode: 'TIMESBK9812',
    dataEnv: 'pilot',
    status: 'waiting_supplier',
    guestRepName: 'Đỗ Thanh Hà',
    salesEmail: 'op@timestravel.vn',
    createdByEmail: 'op@timestravel.vn',
    checkIn: '2027-06-01',
    checkOut: '2027-06-03',
    itemIds: ['it_9812_a', 'it_9812_b']
  });
  plat.setDoc('ops_order_items/it_9812_a', {
    itemId: 'it_9812_a',
    orderCode: 'TIMESBK9812',
    serviceType: 'hotel',
    supplierCode: 'KS_KOI',
    supplierName: 'KOI Resort',
    roomName: 'Deluxe Garden',
    itemStatus: 'waiting_supplier',
    checkIn: '2027-06-01',
    checkOut: '2027-06-03',
    gmailThreadId: 'gthr_9812_a',
    emailThreadDocId: 'TIMESBK9812__it_9812_a'
  });
  plat.setDoc('ops_order_items/it_9812_b', {
    itemId: 'it_9812_b',
    orderCode: 'TIMESBK9812',
    serviceType: 'hotel',
    supplierCode: 'KS_KOI',
    supplierName: 'KOI Resort',
    roomName: 'Ocean Pool Villa',
    itemStatus: 'waiting_supplier',
    checkIn: '2027-06-01',
    checkOut: '2027-06-03',
    gmailThreadId: 'gthr_9812_b',
    emailThreadDocId: 'TIMESBK9812__it_9812_b'
  });
  plat.setDoc('ops_email_threads/TIMESBK9812__it_9812_a', {
    threadDocId: 'TIMESBK9812__it_9812_a',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK9812',
    itemId: 'it_9812_a',
    gmailThreadId: 'gthr_9812_a',
    to: 'booking@koiresort.vn',
    senderCompanyEmail: 'op@timestravel.vn',
    actualActorLoginEmail: 'op@timestravel.vn'
  });
  plat.gmailThreadsById.set('gthr_9812_a', { id: 'gthr_9812_a', messages: [] });
  plat.gmailMessagesById.set('m_wrong_svc', makeGmailMessage({
    id: 'm_wrong_svc',
    threadId: 'gthr_9812_new',
    from: 'booking@koiresort.vn',
    subject: 'Confirmed Ocean Pool Villa - TIMESBK9812',
    bodyText: 'Xác nhận hạng phòng Ocean Pool Villa cho đơn TIMESBK9812. Mã đặt phòng: VILLA8888.',
    internalDateMs: Date.parse('2027-01-02T03:30:00Z')
  }));

  const resWrongSvc = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK9812', itemId: 'it_9812_a' });
  assert.equal(resWrongSvc.status, 200);
  assert.equal(resWrongSvc.body.results[0].recommendedAction, 'HOLD_PENDING');
  assert.equal(resWrongSvc.body.results[0].mismatchReason, 'CROSS_THREAD_SERVICE_MISMATCH');
  assert.equal(plat.getDoc('ops_order_items/it_9812_a').supplierCodeRef || '', '', 'Multi-service mismatch MUST NOT write CODE onto wrong item');

  // 5) Manual CODE NEVER overwritten (even via cross-thread fallback) -> records codeConflictAlert!
  plat.gmailMessagesById.clear();
  plat.setDoc('ops_orders/TIMESBK9815', {
    orderCode: 'TIMESBK9815',
    dataEnv: 'pilot',
    status: 'confirmed',
    guestRepName: 'Vũ Quang Huy',
    salesEmail: 'op@timestravel.vn',
    createdByEmail: 'op@timestravel.vn',
    checkIn: '2027-07-01',
    checkOut: '2027-07-03',
    itemIds: ['it_9815']
  });
  plat.setDoc('ops_order_items/it_9815', {
    itemId: 'it_9815',
    orderCode: 'TIMESBK9815',
    serviceType: 'hotel',
    supplierCode: 'KS_KOI',
    supplierName: 'KOI Resort',
    itemStatus: 'confirmed',
    supplierCodeRef: 'MANUAL-1111',
    supplierCodes: ['MANUAL-1111'],
    supplierCodeSource: 'manual',
    codeSource: 'manual',
    checkIn: '2027-07-01',
    checkOut: '2027-07-03',
    gmailThreadId: 'gthr_9815_orig',
    emailThreadDocId: 'TIMESBK9815__it_9815'
  });
  plat.setDoc('ops_email_threads/TIMESBK9815__it_9815', {
    threadDocId: 'TIMESBK9815__it_9815',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK9815',
    itemId: 'it_9815',
    gmailThreadId: 'gthr_9815_orig',
    to: 'booking@koiresort.vn',
    senderCompanyEmail: 'op@timestravel.vn',
    actualActorLoginEmail: 'op@timestravel.vn'
  });
  plat.gmailThreadsById.set('gthr_9815_orig', { id: 'gthr_9815_orig', messages: [] });
  plat.gmailMessagesById.set('m_conflict_9815', makeGmailMessage({
    id: 'm_conflict_9815',
    threadId: 'gthr_9815_newsubj',
    from: 'booking@koiresort.vn',
    subject: 'Updated code - TIMESBK9815',
    bodyText: 'Đơn TIMESBK9815 em gửi lại mã đặt phòng: BK222222 ạ.',
    internalDateMs: Date.parse('2027-01-02T04:00:00Z')
  }));

  const resConflict = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK9815' });
  assert.equal(resConflict.status, 200);
  const itemConflict = plat.getDoc('ops_order_items/it_9815');
  assert.equal(itemConflict.supplierCodeRef, 'MANUAL-1111', 'Manual CODE MUST NEVER be overwritten');
  assert.equal(itemConflict.codeConflictAlert?.active, true, 'Must record codeConflictAlert');
  assert.equal(itemConflict.codeConflictAlert?.existingCode, 'MANUAL-1111');
  assert.equal(itemConflict.codeConflictAlert?.incomingCode, 'BK222222');
});

// ============================================================================
// TC04: Item #11b — Op Timestravel From fallback + sendAsConsentHint + real SendAs priority
//       + opsCtvNotificationBridge From display name
// ============================================================================
test('v6.11.98 [TC04] Item #11b: Op Timestravel From fallback + sendAsConsentHint + real SendAs priority + CTV Bridge From header', async () => {
  const bridge = await importEsm('functions', '_lib', 'opsCtvNotificationBridge.js');

  // 1) SendAs returns 403 & no staff displayName -> Op Timestravel <op@timestravel.vn> + sendAsConsentHint: true
  const envFallback = await setupEnv({
    sendAsByEmail: { 'op@timestravel.vn': { status: 403 } },
    oauthScope: 'https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly'
  });
  const resFallback = await envFallback.emailMod.resolveSenderFromHeader({
    env: envFallback.plat.env,
    saToken: 'mock-sa',
    cred: {
      companyEmail: 'op@timestravel.vn',
      displayName: '',
      sendAsDisplayName: '',
      oauthScope: 'https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly'
    },
    actor: { email: 'op@timestravel.vn', name: '' },
    accessToken: 'gm-old-token',
    fetcher: envFallback.plat.fetcher
  });
  assert.equal(resFallback.fromHeader, 'Op Timestravel <op@timestravel.vn>');
  assert.equal(resFallback.displayName, 'Op Timestravel');
  assert.equal(resFallback.sendAsConsentHint, true, 'Must attach non-blocking sendAsConsentHint when gmail.settings.basic is missing');

  // 2) Once re-consented with gmail.settings.basic & real SendAs displayName -> real SendAs wins + sendAsConsentHint: false
  const envReconsented = await setupEnv({
    sendAsByEmail: { 'op@timestravel.vn': 'Times Travel - Phòng Điều Hành' }
  });
  const resReal = await envReconsented.emailMod.resolveSenderFromHeader({
    env: envReconsented.plat.env,
    saToken: 'mock-sa',
    cred: {
      companyEmail: 'op@timestravel.vn',
      displayName: 'Op Timestravel',
      oauthScope: 'https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.settings.basic'
    },
    actor: { email: 'op@timestravel.vn', name: '' },
    accessToken: 'gm-new-token',
    fetcher: envReconsented.plat.fetcher
  });
  assert.equal(resReal.displayName, 'Times Travel - Phòng Điều Hành', 'Real SendAs displayName MUST take top priority');
  assert.match(resReal.fromHeader, /^=\?UTF-8\?B\?.+\?=\s+<op@timestravel\.vn>$/);
  assert.equal(resReal.sendAsConsentHint, false);

  // 3) opsCtvNotificationBridge formats From header with display name (never bare email)
  assert.equal(
    bridge.formatNotificationFromHeader({ companyEmail: 'booking@timestravel.vn' }),
    'Booking Timestravel <booking@timestravel.vn>'
  );
  assert.equal(
    bridge.formatNotificationFromHeader({ companyEmail: 'op@timestravel.vn', sendAsDisplayName: 'Op Desk Pro' }),
    'Op Desk Pro <op@timestravel.vn>'
  );
  assert.equal(
    bridge.formatNotificationFromHeader({ companyEmail: 'op@timestravel.vn', displayName: 'Điều Hành' }),
    `${(await importEsm('functions', '_lib', 'opsGmailAdapter.js')).encodeMimeUtf8Word('Điều Hành').replace(/\r\n\s+/g, ' ')} <op@timestravel.vn>`
  );

  // End-to-end dispatchCtvRequest3ChannelNotification MIME From check (and 0 Cc/Bcc)
  bridge.clearNotifStampCacheForTest();
  const ctvEnv = await setupEnv({
    mailboxEmail: 'booking@timestravel.vn',
    credDisplayName: '',
    credSendAsDisplayName: ''
  });
  ctvEnv.plat.setDoc('ops_system_config/default', {
    activeDataEnv: 'pilot',
    gmailSendMode: 'pilot_allowlist',
    pilotEmailAllowlist: ['sales1@timestravel.vn']
  });
  const dispatchRes = await bridge.dispatchCtvRequest3ChannelNotification(
    ctvEnv.plat.env,
    'mock-sa',
    {
      dataEnv: 'pilot',
      eventId: 'evt_98_ctv_1',
      eventKind: 'created',
      requestId: 'REQ9801',
      shortCode: 'REQ9801',
      recipientEmail: 'sales1@timestravel.vn',
      serviceTitle: 'KOI Resort',
      summaryText: 'Test CTV notification From display name',
      skipPushSend: true,
      skipBellWrite: true
    },
    { fetcher: ctvEnv.plat.fetcher }
  );
  assert.equal(dispatchRes.deliveryLog.email.sent, true);
  assert.equal(ctvEnv.plat.gmailSent.length, 1);
  const ctvMime = ctvEnv.plat.gmailSent[0].mimeText;
  assert.equal(extractHeaderValue(ctvMime, 'From'), 'Booking Timestravel <booking@timestravel.vn>');
  assert.equal(extractHeaderValue(ctvMime, 'Cc'), '', 'CTV notification MUST keep 0 Cc');
  assert.equal(extractHeaderValue(ctvMime, 'Bcc'), '', 'CTV notification MUST keep 0 Bcc');
});

// ============================================================================
// TC05: Item #11b — Tet Gold Border centered responsive wrapper + wide 2-col sig clamp
//       + handleSendTestSignatureEmail renders Tet Header + gold border + CID image!
// ============================================================================
test('v6.11.98 [TC05] Item #11b: Tet gold frame clamps wide 2-col signature & handleSendTestSignatureEmail wraps Tet Header + CID', async () => {
  const tetMod = await importEsm('functions', '_lib', 'opsTetEmailHeader.js');

  const wideSig = '<div data-tt-sig="v1"><!-- tt-sig-v1 --><table width="760" cellpadding="0" cellspacing="0" border="0"><tr><td width="180"><img src="cid:tt-sig-1" width="140"></td><td width="580"><strong>Bộ phận Điều hành</strong></td></tr></table></div>';
  const wrapped = tetMod.wrapPlainEmailWithTetHeaderHtml('Kính gửi Anh/Chị,\nNội dung đặt phòng.');
  const finalHtml = tetMod.injectSignatureIntoTetFramedHtml(wrapped, wideSig);

  assert.ok(finalHtml.includes('data-tt-tet-outer="1"'), 'Must wrap outer table in centered responsive wrapper');
  assert.ok(finalHtml.includes('max-width:640px;margin:0 auto'), 'Outer wrapper must be centered max-width:640px');
  assert.ok(finalHtml.includes('table-layout:fixed'), 'Outer gold-bordered table must clamp width via table-layout:fixed');
  assert.ok(finalHtml.includes('data-tt-tet-sig-clamp="1"'), 'Must clamp wide 2-col signature inside overflow-x:auto wrapper');
  assert.equal((finalHtml.match(/border:1px solid #D6AB61/gi) || []).length, 1, 'Must have EXACTLY ONE unified #D6AB61 gold border');
  assert.equal(/border-top:0|border-bottom:0/i.test(finalHtml), false);

  // End-to-end handleSendTestSignatureEmail (real Gmail send path)
  const { plat, callEmail } = await setupEnv({
    sendAsByEmail: { 'op@timestravel.vn': { status: 403 } }
  });
  const testMailRes = await callEmail({
    action: 'send_test_signature_email',
    to: 'founder@timestravel.vn',
    subject: 'Kiểm thử giao diện Tết + Chữ ký'
  });
  assert.equal(testMailRes.status, 200);
  assert.equal(testMailRes.body.sent, true);
  assert.equal(testMailRes.body.sendAsConsentHint, true);
  assert.equal(plat.gmailSent.length, 1);

  const mime = plat.gmailSent[0].mimeText;
  assert.equal(extractHeaderValue(mime, 'From'), 'Op Timestravel <op@timestravel.vn>');
  assert.ok(mime.includes('Content-ID: <timestravel-tet-mai-2027>'), 'Test signature email MUST attach Tet header inline CID');
  const decodedHtml = extractDecodedHtmlFromMime(mime);
  assert.ok(decodedHtml.includes('cid:timestravel-tet-mai-2027'), 'Test signature email HTML MUST render Tet header CID');
  assert.ok(decodedHtml.includes('data-tt-tet-frame="1"'));
  assert.ok(decodedHtml.includes('data-tt-tet-outer="1"'));
  assert.ok(decodedHtml.includes('<!-- tt-sig-v1 -->'), 'Sales signature MUST be embedded inside Tet frame');
  assert.ok(decodedHtml.includes('max-width:100%;overflow-x:auto'), 'Wide 2-col signature MUST be clamped inside frame');
  assert.equal((decodedHtml.match(/border:1px solid #D6AB61/gi) || []).length, 1, 'Test signature email MUST have ONE unified #D6AB61 gold border');
});

// ============================================================================
// TC06: Item #12 — fcmEdgePush.js emits /KLV?order=... (NEVER legacy /#ops/order/...)
// ============================================================================
test('v6.11.98 [TC06] Item #12: fcmEdgePush.js emits /KLV?order=... in both notification doc and FCM Web Push payload', async () => {
  const fcmMod = await importEsm('functions', '_lib', 'fcmEdgePush.js');
  const { plat } = await setupEnv();

  // 1) buildTingeePushNotificationDoc
  const notifDoc = fcmMod.buildTingeePushNotificationDoc({
    dataEnv: 'pilot',
    ptNo: 'PT98001',
    orderCode: 'TIMESBK0227',
    ownerUid: 'u_op_98',
    ownerEmail: 'op@timestravel.vn',
    ownerStaffId: 'NV098',
    amountReceived: 2500000,
    remainingReceivable: 0
  });
  assert.equal(notifDoc.linkUrl, '/KLV?order=TIMESBK0227', 'linkUrl MUST use /KLV?order=...');
  assert.equal(notifDoc.klvLinkUrl, '/KLV?order=TIMESBK0227');
  assert.equal(notifDoc.linkUrl.includes('#ops/order'), false);

  // 2) sendTingeePaymentWebPush FCM HTTP v1 payload
  plat.setDoc('ops_push_devices/dev_98_1', {
    uid: 'u_op_98',
    email: 'op@timestravel.vn',
    staffId: 'NV098',
    dataEnv: 'pilot',
    token: 'fcm-device-token-98',
    active: true,
    revoked: false
  });
  const pushRes = await fcmMod.sendTingeePaymentWebPush(
    plat.env,
    'mock-sa',
    {
      dataEnv: 'pilot',
      ptNo: 'PT98002',
      orderCode: 'TIMESBK0227',
      ownerUid: 'u_op_98',
      ownerEmail: 'op@timestravel.vn',
      ownerStaffId: 'NV098',
      amountReceived: 2500000,
      remainingReceivable: 0
    },
    { fetcher: plat.fetcher }
  );
  assert.equal(pushRes.ok, true);
  assert.equal(pushRes.sentCount, 1);
  assert.equal(plat.fcmCalls.length, 1);
  assert.equal(plat.fcmCalls[0].message.data.url, '/KLV?order=TIMESBK0227', 'FCM data.url MUST emit /KLV?order=...');
  assert.equal(plat.fcmCalls[0].message.webpush.fcm_options.link, '/KLV?order=TIMESBK0227', 'FCM webpush link MUST emit /KLV?order=...');
});
