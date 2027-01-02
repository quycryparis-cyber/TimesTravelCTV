'use strict';

/**
 * Times Travel CTV v6.11.97 — Worker worker-mail-code Verification Suite
 * Covers:
 *   - Mục 10: AI CODE 2-layer auto-sync (Web cooldown 45s + GAS waiting_reply priority),
 *             direct fsBatchGetDocs/fsRunQuery in handleSyncSupplierReplies (>200 threads safe),
 *             Vietnamese confirmation parser + blocklist/disambiguation/sender guard,
 *             3-milestone evidence (receivedAt / suggestedAt / appliedAt) in DB + OpsOrderDetailView UI.
 *   - Mục 11b: gmail.settings.basic scope, resolveSenderFromHeader (bare cleanEmail fallback, NEVER "Op Timestravel" / "op"),
 *              single unified #D6AB61 gold outer border frame wrapping Header + Body + Signature (incl. wide 2-col signature),
 *              TET_EMAIL_SIGNATURE_SLOT_MARKER in customer HTML template,
 *              handleSendCancelReplyAll RBAC canRequestCancel===false -> 403 + Tet Header + Signature + Reply-To.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { repoFileUrl, loadHappyDom } = require('./_portable.cjs');
const { Window } = loadHappyDom();

const importEsm = (...parts) => import(repoFileUrl(...parts));

const SAMPLE_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=',
  'base64'
);

const SHARED_RSA = (() => {
  const kid = 'kid-v61197-mail-code';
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

function makeGmailMessage({ id, threadId, from, subject, bodyText, internalDateMs }) {
  const rawB64 = Buffer.from(String(bodyText || ''), 'utf8').toString('base64url');
  return {
    id,
    threadId,
    internalDate: String(internalDateMs || Date.now()),
    snippet: String(bodyText || '').slice(0, 180),
    payload: {
      mimeType: 'text/plain',
      headers: [
        { name: 'From', value: from },
        { name: 'Subject', value: subject },
        { name: 'Message-ID', value: `<${id}@supplier.example>` }
      ],
      body: { data: rawB64 }
    }
  };
}

function makePlatform(edgeAuth, { sendAsByEmail = {}, enableRunQuery = true, listCollectionLimit = 200 } = {}) {
  const docs = new Map();
  const r2Store = new Map();
  const gmailSent = [];
  const gmailThreadsById = new Map();
  const calls = { listCols: [], runQueries: [], batchGets: [] };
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
      updateTime: '2027-01-02T04:00:00Z'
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
        access_token: 'mock-access-v61197',
        refresh_token: 'mock-refresh-v61197',
        expires_in: 3600
      }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), { status: 200 });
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
      const threadId = body.threadId || `gthr_97_${idx}`;
      gmailSent.push({
        raw: body.raw || '',
        threadId,
        mimeText: Buffer.from(body.raw || '', 'base64url').toString('utf8')
      });
      return new Response(JSON.stringify({ id: `gmsg_97_${idx}`, threadId }), { status: 200 });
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
      calls.runQueries.push(body);
      if (!enableRunQuery) {
        return new Response(JSON.stringify({ error: { code: 500 } }), { status: 500 });
      }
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
      return new Response(JSON.stringify(rows.length ? rows : [{ readTime: '2027-01-02T04:00:00Z' }]), { status: 200 });
    }
    if (url.endsWith(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      calls.batchGets.push(body.documents || []);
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
      return new Response(JSON.stringify({ writeResults: (body.writes || []).map(() => ({ updateTime: '2027-01-02T04:00:00Z' })) }), { status: 200 });
    }
    const prefix = 'https://firestore.googleapis.com/v1/projects/timestravelctv/databases/(default)/documents/';
    if (url.startsWith(prefix)) {
      const relWithQuery = url.slice(prefix.length);
      const [rawRelPath, queryStr = ''] = relWithQuery.split('?');
      const relPath = decodeURIComponent(rawRelPath);
      const segs = relPath.split('/').filter(Boolean);
      if (method === 'GET' && segs.length === 1) {
        const col = segs[0];
        calls.listCols.push(col);
        const params = new URLSearchParams(queryStr);
        const cap = Math.min(Number(params.get('pageSize')) || listCollectionLimit, listCollectionLimit);
        const documents = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(`${col}/`)) {
            documents.push(toPayload(k, v));
            if (documents.length >= cap) break;
          }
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

  return { docs, r2Store, gmailSent, gmailThreadsById, calls, setDoc, getDoc, fetcher, env };
}

async function setupMailEnv({
  sendAsByEmail = {},
  credDisplayName = '',
  credSendAsDisplayName = '',
  actorName = '',
  mailboxEmail = 'op@timestravel.vn',
  canRequestCancel = true,
  enableRunQuery = true,
  listCollectionLimit = 200
} = {}) {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const emailMod = await importEsm('functions', 'api', 'ops-email.js');
  const gmailAdapter = await importEsm('functions', '_lib', 'opsGmailAdapter.js');
  const plat = makePlatform(edgeAuth, { sendAsByEmail, enableRunQuery, listCollectionLimit });

  plat.setDoc('ops_system_config/default', {
    activeDataEnv: 'pilot',
    gmailSendMode: 'pilot_allowlist',
    pilotEmailAllowlist: [
      'booking@koiresort.vn',
      'rsvn@koiresort.vn',
      'khach@example.com',
      mailboxEmail,
      'founder@timestravel.vn',
      'agm.timestravel@gmail.com',
      'dieuhanh.timestravel@gmail.com'
    ]
  });

  plat.setDoc(`portal_admins/${mailboxEmail}`, {
    email: mailboxEmail,
    name: actorName,
    staffId: 'NV009',
    staffRole: 'sales',
    role: 'sales',
    branchCode: 'HQ',
    active: true,
    rbacSource: 'phan_quyen_checkbox',
    permissions: { canRequestCancel }
  });

  plat.r2Store.set('signatures/NV009/slot_1.png', SAMPLE_PNG_BYTES);
  plat.setDoc('ops_staff_profiles/NV009', {
    staffId: 'NV009',
    email: mailboxEmail,
    name: actorName,
    emailSignature: {
      enabled: true,
      html: '<table width="720" cellpadding="0" cellspacing="0" border="0"><tr><td width="160"><img src="/api/media-img?k=signatures%2FNV009%2Fslot_1.png&v=1" width="120" alt="Times Travel"></td><td width="560"><strong>Sales Times Travel</strong><br>Hotline: 1900 1234 · timestravel.vn</td></tr></table>',
      plainText: 'Sales Times Travel | Hotline: 1900 1234',
      images: [{ slot: 1, r2Key: 'signatures/NV009/slot_1.png', mimeType: 'image/png', alt: 'Times Travel', width: 120 }],
      updatedAt: '2027-01-02T00:00:00Z'
    }
  });

  const encTok = await gmailAdapter.encryptSecretPayload({
    accessToken: 'gm-access-97',
    refreshToken: 'gm-refresh-97',
    expiresAt: new Date(Date.now() + 3600_000).toISOString()
  }, plat.env);

  plat.setDoc(`ops_mail_credentials/${mailboxEmail}`, {
    companyEmail: mailboxEmail,
    displayName: credDisplayName,
    sendAsDisplayName: credSendAsDisplayName,
    ownerLoginEmail: mailboxEmail,
    mailboxScope: 'personal',
    status: 'connected',
    active: true,
    verified: true,
    encryptedTokens: encTok
  });

  const jwt = await mintJwt(edgeAuth, { uid: 'u_op_97', email: mailboxEmail, role: 'sales' });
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

  return { edgeAuth, emailMod, gmailAdapter, plat, callEmail };
}

// ============================================================================
// TC01: Mục 10 — Vietnamese Parser + Multi-code Disambiguation + Blocklist + Sender Guard
// ============================================================================
test('v6.11.97 [TC01] Mục 10 Vietnamese Parser: mã đặt phòng / xác nhận booking / 2 mã gần booking / blocklist & sender guard', async () => {
  const extractor = await importEsm('functions', '_lib', 'opsCodeExtractor.js');
  const emailMod = await importEsm('functions', 'api', 'ops-email.js');

  // 1) "Dạ em gửi mã đặt phòng: BK1376875 ạ"
  const r1 = extractor.extractSupplierCodeCandidates('Dạ em gửi mã đặt phòng: BK1376875 ạ', '', 'Re: Booking TIMESBK0227');
  assert.equal(r1.intent, 'CONFIRMATION');
  assert.equal(r1.bestCode, 'BK1376875');

  // 2) "Em xác nhận booking BK1376875"
  const r2 = extractor.extractSupplierCodeCandidates('Em xác nhận booking BK1376875', '', 'Re: Booking');
  assert.equal(r2.intent, 'CONFIRMATION');
  assert.equal(r2.bestCode, 'BK1376875');

  // 3) Additional VN labels: gửi code, code đặt phòng, xác nhận phòng, gửi xác nhận:, code:
  assert.equal(extractor.extractSupplierCodeCandidates('Dạ em gửi code BK1376875 ạ').bestCode, 'BK1376875');
  assert.equal(extractor.extractSupplierCodeCandidates('Code đặt phòng: BK1376875').bestCode, 'BK1376875');
  assert.equal(extractor.extractSupplierCodeCandidates('Em xác nhận phòng BK1376875 ạ').bestCode, 'BK1376875');
  assert.equal(extractor.extractSupplierCodeCandidates('Em gửi xác nhận: BK1376875').bestCode, 'BK1376875');
  assert.equal(extractor.extractSupplierCodeCandidates('Code: BK1376875').bestCode, 'BK1376875');
  assert.equal(extractor.extractSupplierCodeCandidates('Mã booking: BK1376875').bestCode, 'BK1376875');

  // 4) 2 codes with "gần booking BK9999999" -> MUST pick ONLY BK1376875 (in both clause orders)
  const rMultiA = extractor.extractSupplierCodeCandidates(
    'Em xác nhận booking BK1376875, xếp gần booking BK9999999 giúp khách ạ.'
  );
  assert.equal(rMultiA.bestCode, 'BK1376875', 'Must demote referenced "xếp gần booking BK9999999"');
  assert.equal(rMultiA.ambiguous, false);

  const rMultiB = extractor.extractSupplierCodeCandidates(
    'Khách yêu cầu gần booking BK9999999, dạ em gửi mã đặt phòng: BK1376875 ạ.'
  );
  assert.equal(rMultiB.bestCode, 'BK1376875', 'Clause boundary must prevent cross-clause demotion');
  assert.equal(rMultiB.ambiguous, false);

  // 5) Blocklist: TIMESBK0227, PT/PC/OTA/TET/SWIFT/STK/SĐT/attached voucher MUST be rejected
  const rBlocked = extractor.extractSupplierCodeCandidates(
    [
      'Dạ em gửi mã đặt phòng: TIMESBK0227 ạ',
      'Code: PT001234',
      'Mã booking: TET2027',
      'STK: 9991995119999',
      'Hotline: 0987654321'
    ].join('\n'),
    '',
    'Re: TIMESBK0227',
    { orderCode: 'TIMESBK0227' }
  );
  assert.equal(rBlocked.bestCode, '', 'Internal TIMESBK/PT/TET/STK/Phone MUST NEVER be extracted');

  // 6) Full analyzeSupplierInboundMessage rejects attached voucher & mismatched CI
  const attachedVoucherCheck = emailMod.analyzeSupplierInboundMessage(
    {
      from: 'booking@koiresort.vn',
      subject: 'Re: TIMESBK0227',
      bodyText: 'Dạ em gửi mã đặt phòng: VC998877 ạ'
    },
    {
      order: { orderCode: 'TIMESBK0227', guestRepName: 'Nguyễn Văn A' },
      item: {
        itemId: 'it_01',
        supplierCode: 'KS_KOI',
        checkIn: '2027-03-10',
        checkOut: '2027-03-12',
        supplierVouchers: [{ voucherCode: 'VC998877' }]
      },
      thread: { threadDocId: 'TIMESBK0227__it_01', to: 'booking@koiresort.vn' }
    }
  );
  assert.equal(attachedVoucherCheck.bestCode, '', 'Attached voucher code VC998877 must be blocked');

  // 7) Sender verification blocks unknown sender before parser runs in sync_supplier_replies
  const { plat, callEmail } = await setupMailEnv();
  plat.setDoc('ops_orders/TIMESBK9701', {
    orderCode: 'TIMESBK9701',
    dataEnv: 'pilot',
    status: 'waiting_supplier',
    guestRepName: 'Trần Văn Khách',
    salesEmail: 'op@timestravel.vn',
    createdByEmail: 'op@timestravel.vn',
    branchCode: 'HQ',
    checkIn: '2027-03-10',
    checkOut: '2027-03-12',
    itemIds: ['it_9701']
  });
  plat.setDoc('ops_order_items/it_9701', {
    itemId: 'it_9701',
    orderCode: 'TIMESBK9701',
    serviceType: 'hotel',
    supplierCode: 'KS_KOI',
    supplierName: 'KOI Resort',
    itemStatus: 'waiting_supplier',
    checkIn: '2027-03-10',
    checkOut: '2027-03-12',
    gmailThreadId: 'gthr_stranger_97',
    emailThreadDocId: 'TIMESBK9701__it_9701'
  });
  plat.setDoc('ops_email_threads/TIMESBK9701__it_9701', {
    threadDocId: 'TIMESBK9701__it_9701',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK9701',
    itemId: 'it_9701',
    gmailThreadId: 'gthr_stranger_97',
    to: 'booking@koiresort.vn',
    senderCompanyEmail: 'op@timestravel.vn',
    actualActorLoginEmail: 'op@timestravel.vn'
  });
  plat.gmailThreadsById.set('gthr_stranger_97', {
    id: 'gthr_stranger_97',
    messages: [makeGmailMessage({
      id: 'm_stranger',
      threadId: 'gthr_stranger_97',
      from: 'random-stranger@evil-other-domain.xyz',
      subject: 'Re: TIMESBK9701',
      bodyText: 'Dạ em gửi mã đặt phòng: BK1376875 ạ',
      internalDateMs: Date.parse('2027-01-02T03:00:00Z')
    })]
  });
  const syncStranger = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK9701' });
  assert.equal(syncStranger.status, 200);
  const itemAfterStranger = plat.getDoc('ops_order_items/it_9701');
  assert.equal(itemAfterStranger.supplierCodeRef || '', '', 'Unknown sender MUST be blocked from suggesting CODE');
});

// ============================================================================
// TC02: Mục 10 — listGasWatchCandidates Priority (waiting_reply before 10 post_confirm_watch)
//       + handleSyncSupplierReplies Direct Read (>200 threads safe)
//       + 3 Timestamps (receivedAt / suggestedAt / appliedAt)
// ============================================================================
test('v6.11.97 [TC02] Mục 10 GAS watch priority waiting_reply before 10 post_confirm_watch + direct sync (>200 threads) + 3 evidence timestamps', async () => {
  const { emailMod, plat, callEmail } = await setupMailEnv({ enableRunQuery: true, listCollectionLimit: 5 });

  // Seed 10 OLD post_confirm_watch docs (older lastPolledAt) + 2 NEW waiting_reply docs
  for (let i = 1; i <= 10; i++) {
    const id = `watch__pilot__OLD_${String(i).padStart(2, '0')}`;
    plat.setDoc(`ops_lookup_index/${id}`, {
      docId: id,
      kind: 'booking_thread_watch',
      dataEnv: 'pilot',
      threadDocId: `OLD_${i}__it_${i}`,
      orderCode: `TIMESBKOLD${i}`,
      itemId: `it_${i}`,
      gmailThreadId: `gthr_old_${i}`,
      watchStatus: 'post_confirm_watch',
      lastPolledAt: `2027-01-01T00:${String(i).padStart(2, '0')}:00Z`,
      watchExpiresAt: '2027-05-01T00:00:00Z'
    });
  }
  plat.setDoc('ops_lookup_index/watch__pilot__WAIT_01', {
    docId: 'watch__pilot__WAIT_01',
    kind: 'booking_thread_watch',
    dataEnv: 'pilot',
    threadDocId: 'TIMESBKW1__it_w1',
    orderCode: 'TIMESBKW1',
    itemId: 'it_w1',
    gmailThreadId: 'gthr_wait_1',
    watchStatus: 'waiting_reply',
    lastPolledAt: '2027-01-02T03:50:00Z',
    watchExpiresAt: '2027-05-01T00:00:00Z'
  });
  plat.setDoc('ops_lookup_index/watch__pilot__WAIT_02', {
    docId: 'watch__pilot__WAIT_02',
    kind: 'booking_thread_watch',
    dataEnv: 'pilot',
    threadDocId: 'TIMESBKW2__it_w2',
    orderCode: 'TIMESBKW2',
    itemId: 'it_w2',
    gmailThreadId: 'gthr_wait_2',
    watchStatus: 'waiting_reply',
    lastPolledAt: '2027-01-02T03:10:00Z',
    watchExpiresAt: '2027-05-01T00:00:00Z'
  });

  const prioritized = await emailMod.listGasWatchCandidates(plat.env, 'mock-sa', plat.fetcher, 20);
  assert.equal(prioritized.length, 12);
  assert.equal(prioritized[0].data.watchStatus, 'waiting_reply', 'Slot #0 must be waiting_reply');
  assert.equal(prioritized[0].id, 'watch__pilot__WAIT_02', 'Oldest lastPolledAt waiting_reply comes first');
  assert.equal(prioritized[1].data.watchStatus, 'waiting_reply', 'Slot #1 must be waiting_reply');
  assert.equal(prioritized[1].id, 'watch__pilot__WAIT_01');
  assert.equal(prioritized[2].data.watchStatus, 'post_confirm_watch', 'post_confirm_watch comes AFTER all waiting_reply');

  // Direct read in handleSyncSupplierReplies even when collection has > listCollectionLimit (e.g. 200+ threads)
  for (let i = 1; i <= 12; i++) {
    plat.setDoc(`ops_email_threads/FILLER_${i}__it_${i}`, {
      threadDocId: `FILLER_${i}__it_${i}`,
      dataEnv: 'pilot',
      orderCode: `TIMESBKFIL${i}`,
      itemId: `it_fil_${i}`,
      gmailThreadId: `gthr_fil_${i}`,
      to: 'booking@koiresort.vn',
      senderCompanyEmail: 'op@timestravel.vn'
    });
  }
  const replyIso = '2027-01-02T02:15:00.000Z';
  plat.setDoc('ops_orders/TIMESBK9702', {
    orderCode: 'TIMESBK9702',
    dataEnv: 'pilot',
    status: 'waiting_supplier',
    guestRepName: 'Lê Thị Minh',
    salesEmail: 'op@timestravel.vn',
    createdByEmail: 'op@timestravel.vn',
    branchCode: 'HQ',
    checkIn: '2027-03-15',
    checkOut: '2027-03-17',
    itemIds: ['it_9702']
  });
  plat.setDoc('ops_order_items/it_9702', {
    itemId: 'it_9702',
    orderCode: 'TIMESBK9702',
    serviceType: 'hotel',
    supplierCode: 'KS_KOI',
    supplierName: 'KOI Resort Đà Nẵng',
    itemStatus: 'waiting_supplier',
    checkIn: '2027-03-15',
    checkOut: '2027-03-17',
    gmailThreadId: 'gthr_direct_9702',
    emailThreadDocId: 'TIMESBK9702__it_9702'
  });
  plat.setDoc('ops_email_threads/TIMESBK9702__it_9702', {
    threadDocId: 'TIMESBK9702__it_9702',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK9702',
    itemId: 'it_9702',
    gmailThreadId: 'gthr_direct_9702',
    to: 'booking@koiresort.vn',
    senderCompanyEmail: 'op@timestravel.vn',
    actualActorLoginEmail: 'op@timestravel.vn'
  });
  plat.gmailThreadsById.set('gthr_direct_9702', {
    id: 'gthr_direct_9702',
    messages: [makeGmailMessage({
      id: 'm_koi_9702',
      threadId: 'gthr_direct_9702',
      from: 'booking@koiresort.vn',
      subject: 'Re: TIMESBK9702',
      bodyText: 'Dạ em gửi mã đặt phòng: BK1376875 ạ.',
      internalDateMs: Date.parse(replyIso)
    })]
  });

  plat.calls.listCols.length = 0;
  const syncRes = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK9702' });
  assert.equal(syncRes.status, 200);
  assert.equal(syncRes.body.scannedCount, 1, 'Direct runQuery MUST find thread beyond fsListCollection cap');
  assert.equal(plat.calls.listCols.includes('ops_email_threads'), false, 'Scoped sync MUST NOT scan ops_email_threads via fsListCollection');

  const updatedItem = plat.getDoc('ops_order_items/it_9702');
  assert.equal(updatedItem.supplierCodeRef, 'BK1376875');
  assert.equal(updatedItem.itemStatus, 'waiting_supplier', 'MUST keep itemStatus = waiting_supplier (no auto-confirm/commit)');
  assert.equal(updatedItem.commitDeduction || null, null, 'MUST NOT auto-deduct Commit');

  // Verify 3 timestamps saved in BOTH emailCodeSuggestion and supplierCodeHistory
  const sug = updatedItem.emailCodeSuggestion;
  assert.equal(sug.receivedAt, replyIso, 'emailCodeSuggestion.receivedAt must equal lastSupplierReplyAt');
  assert.ok(sug.suggestedAt && !Number.isNaN(Date.parse(sug.suggestedAt)), 'emailCodeSuggestion.suggestedAt must be valid ISO');
  assert.ok(sug.appliedAt && !Number.isNaN(Date.parse(sug.appliedAt)), 'emailCodeSuggestion.appliedAt must be valid ISO');
  assert.equal(sug.appliedBy, 'op@timestravel.vn');

  const hist = updatedItem.supplierCodeHistory;
  assert.ok(Array.isArray(hist) && hist.length >= 1);
  const lastH = hist[hist.length - 1];
  assert.equal(lastH.receivedAt, replyIso);
  assert.ok(lastH.suggestedAt);
  assert.ok(lastH.appliedAt);
  assert.equal(lastH.appliedBy, 'op@timestravel.vn');
});

// ============================================================================
// TC03: Mục 10 — OpsOrderDetailView Auto-Sync (Cooldown 45s, Read-Only Guard) + 3-Timestamp UI
// ============================================================================
test('v6.11.97 [TC03] Mục 10 OpsOrderDetailView auto-syncs waiting_supplier with 45s cooldown, renders status & 3 timestamps', async () => {
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV?order=TIMESBK9703' });
  globalThis.window = win;
  globalThis.document = win.document;
  globalThis.HTMLElement = win.HTMLElement;
  globalThis.Element = win.Element;
  globalThis.Node = win.Node;
  globalThis.Event = win.Event;
  globalThis.CustomEvent = win.CustomEvent;
  globalThis.MouseEvent = win.MouseEvent;
  globalThis.KeyboardEvent = win.KeyboardEvent;
  globalThis.localStorage = win.localStorage;
  globalThis.sessionStorage = win.sessionStorage;

  const detailMod = await importEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  detailMod.resetAutoSyncSupplierRepliesCooldown();

  let syncCalls = 0;
  let detailFetchCount = 0;
  let itemState = {
    itemId: 'it_9703',
    orderCode: 'TIMESBK9703',
    serviceType: 'hotel',
    supplierCode: 'KS_KOI',
    supplierName: 'KOI Resort Đà Nẵng',
    itemStatus: 'waiting_supplier',
    checkIn: '2027-03-15',
    checkOut: '2027-03-17',
    nights: 2,
    adults: 2,
    gmailThreadId: 'gthr_real_9703',
    emailThreadDocId: 'TIMESBK9703__it_9703',
    supplierCodeRef: '',
    roomLines: [{ roomName: 'Deluxe Ocean', qty: 1, nights: 2, bedType: 'Double' }]
  };
  const orderState = {
    orderCode: 'TIMESBK9703',
    dataEnv: 'pilot',
    status: 'waiting_supplier',
    guestRepName: 'Phạm Minh Khoa',
    salesEmail: 'op@timestravel.vn',
    createdByEmail: 'op@timestravel.vn',
    branchCode: 'HQ',
    checkIn: '2027-03-15',
    checkOut: '2027-03-17',
    totalReceivable: 4500000,
    actualReceived: 0,
    itemIds: ['it_9703']
  };

  const makeCtx = ({ isReadOnly = false } = {}) => ({
    actor: {
      email: 'op@timestravel.vn',
      name: 'Nguyễn Ngọc Bích',
      staffRole: 'sales',
      isPilotPersonaReadOnly: isReadOnly
    },
    bootstrap: { config: { activeDataEnv: 'pilot' } },
    state: { suppliersCache: [] },
    navigate: () => {},
    onToast: () => {},
    onOpenEmailPreview: () => {},
    client: {
      async getOrderDetail() {
        detailFetchCount += 1;
        return { order: structuredClone(orderState), items: [structuredClone(itemState)] };
      },
      async syncSupplierReplies({ orderCode }) {
        syncCalls += 1;
        const suggestion = {
          bestCode: 'BK1376875',
          verifiedSenderEmail: 'booking@koiresort.vn',
          evidenceSnippet: 'Dạ em gửi mã đặt phòng: BK1376875 ạ.',
          receivedAt: '2027-01-02T02:15:00.000Z',
          suggestedAt: '2027-01-02T02:16:00.000Z',
          appliedAt: '2027-01-02T02:16:00.000Z',
          appliedBy: 'op@timestravel.vn'
        };
        itemState = {
          ...itemState,
          supplierCodeRef: 'BK1376875',
          supplierCodes: ['BK1376875'],
          supplierCodeSource: 'email_suggested',
          codeSource: 'email_suggested',
          codeSuggestionBadge: 'Gợi ý',
          replyCheckStatus: 'confirmed_with_code',
          lastSupplierReplyAt: suggestion.receivedAt,
          emailCodeSuggestion: suggestion
        };
        return {
          ok: true,
          orderCode,
          updatedCount: 1,
          results: [{
            itemId: 'it_9703',
            supplierCodeRef: 'BK1376875',
            suggestedSupplierCode: 'BK1376875',
            codeSource: 'email_suggested',
            replyCheckStatus: 'confirmed_with_code',
            lastSupplierReplyAt: suggestion.receivedAt,
            emailCodeSuggestion: suggestion
          }]
        };
      },
      async listOrderComments() { return { comments: [] }; },
      async listVouchers() { return { vouchers: [] }; }
    }
  });

  // 1) Read-only persona MUST NOT trigger background sync_supplier_replies
  const hostRo = win.document.createElement('div');
  win.document.body.appendChild(hostRo);
  const cleanupRo = detailMod.renderOpsOrderDetailView(hostRo, makeCtx({ isReadOnly: true }), { orderCode: 'TIMESBK9703' });
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(syncCalls, 0, 'Read-only user MUST NOT trigger background sync_supplier_replies');
  cleanupRo();

  // 2) Authorized Sales opening waiting_supplier order triggers background sync ONCE & re-renders immediately
  const host = win.document.createElement('div');
  win.document.body.appendChild(host);
  const cleanup = detailMod.renderOpsOrderDetailView(host, makeCtx({ isReadOnly: false }), { orderCode: 'TIMESBK9703' });
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(syncCalls, 1, 'Opening waiting_supplier order with real gmailThreadId must auto-sync once');

  const html = host.innerHTML;
  assert.ok(html.includes('Có CODE gợi ý · Chờ Sales xác nhận'), 'Must display clear suggested-CODE status instead of plain Chờ NCC');
  assert.ok(html.includes('Nhận email NCC:'), 'Must display Nhận email NCC timestamp');
  assert.ok(html.includes('AI gợi ý:'), 'Must display AI gợi ý timestamp');
  assert.ok(html.includes('Cập nhật CODE:'), 'Must display Cập nhật CODE timestamp');
  assert.ok(html.includes('booking@koiresort.vn'), 'Must display verified supplier sender');
  assert.ok(html.includes('BK1376875'), 'Must display extracted CODE');
  cleanup();

  // 3) Re-opening same order within 45s cooldown (even if still missing CODE) MUST NOT spam API
  itemState.supplierCodeRef = '';
  itemState.supplierCodes = [];
  const host2 = win.document.createElement('div');
  win.document.body.appendChild(host2);
  const cleanup2 = detailMod.renderOpsOrderDetailView(host2, makeCtx({ isReadOnly: false }), { orderCode: 'TIMESBK9703' });
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(syncCalls, 1, '45s cooldown per order MUST suppress duplicate background sync calls');
  cleanup2();
  assert.ok(detailFetchCount >= 2);
});

// ============================================================================
// TC04: Mục 11b — gmail.settings.basic Scope + resolveSenderFromHeader (NO "Op Timestravel" / "op")
// ============================================================================
test('v6.11.97 [TC04] Mục 11b GMAIL_REQUIRED_SCOPES has gmail.settings.basic & resolveSenderFromHeader NEVER forces Op Timestravel or op', async () => {
  const gmailAdapter = await importEsm('functions', '_lib', 'opsGmailAdapter.js');
  const emailMod = await importEsm('functions', 'api', 'ops-email.js');

  // 1) Scope check (both exported constant & generated OAuth authorize URL)
  assert.ok(
    gmailAdapter.GMAIL_REQUIRED_SCOPES.includes('https://www.googleapis.com/auth/gmail.settings.basic'),
    'GMAIL_REQUIRED_SCOPES must include gmail.settings.basic'
  );
  const authUrl = gmailAdapter.buildGoogleOAuthAuthorizeUrl(
    { GOOGLE_OAUTH_CLIENT_ID: 'cid' },
    { state: 'st', redirectUri: 'https://ctv.timestravel.vn/api/ops-email?action=oauth_callback' }
  );
  assert.ok(decodeURIComponent(authUrl).includes('gmail.settings.basic'));

  // 2) formatRfc2822FromHeader with invalid / bare local-part "op" -> bare cleanEmail ONLY
  assert.equal(emailMod.formatRfc2822FromHeader('', 'op@timestravel.vn'), 'op@timestravel.vn');
  assert.equal(emailMod.formatRfc2822FromHeader('op', 'op@timestravel.vn'), 'op@timestravel.vn');
  assert.equal(emailMod.formatRfc2822FromHeader('op@timestravel.vn', 'op@timestravel.vn'), 'op@timestravel.vn');

  // 3) resolveSenderFromHeader when Send-As fails (403 old token without gmail.settings.basic)
  //    AND staff profile has no displayName -> falls back to "Op Timestravel <op@timestravel.vn>" with sendAsConsentHint=true!
  const envNoScope = await setupMailEnv({
    sendAsByEmail: { 'op@timestravel.vn': { status: 403 } },
    credDisplayName: 'Op Timestravel',
    credSendAsDisplayName: '',
    actorName: ''
  });
  const resFallback1 = await emailMod.resolveSenderFromHeader({
    env: envNoScope.plat.env,
    saToken: 'mock-sa',
    cred: { companyEmail: 'op@timestravel.vn', displayName: 'Op Timestravel', sendAsDisplayName: '' },
    actor: { email: 'op@timestravel.vn', name: '' },
    accessToken: 'gm-old-token-no-settings-scope',
    fetcher: envNoScope.plat.fetcher
  });
  assert.equal(resFallback1.fromHeader, 'Op Timestravel <op@timestravel.vn>', 'Must emit branded desk fallback instead of bare email when SendAs unavailable');
  assert.equal(resFallback1.displayName, 'Op Timestravel');
  assert.equal(resFallback1.sendAsConsentHint, true);

  const resFallback2 = await emailMod.resolveSenderFromHeader({
    cred: { companyEmail: 'op@timestravel.vn', displayName: 'op' },
    actor: { email: 'op@timestravel.vn', name: 'op' }
  });
  assert.equal(resFallback2.fromHeader, 'Op Timestravel <op@timestravel.vn>', 'Must NEVER emit bare "op <...>"; falls back to Op Timestravel');

  // 4) When Gmail Send-As returns real configured name -> preserve intact!
  const envRealSendAs = await setupMailEnv({
    sendAsByEmail: { 'op@timestravel.vn': 'Times Travel - Điều hành' }
  });
  const resReal = await emailMod.resolveSenderFromHeader({
    env: envRealSendAs.plat.env,
    saToken: 'mock-sa',
    cred: { companyEmail: 'op@timestravel.vn', displayName: '' },
    actor: { email: 'op@timestravel.vn', name: '' },
    accessToken: 'gm-new-token',
    fetcher: envRealSendAs.plat.fetcher
  });
  assert.equal(resReal.displayName, 'Times Travel - Điều hành');
  assert.match(resReal.fromHeader, /^=\?UTF-8\?B\?.+\?=\s+<op@timestravel\.vn>$/);
});

// ============================================================================
// TC05: Mục 11b — Single Unified #D6AB61 Outer Frame (Header + Body + Wide 2-Col Signature)
// ============================================================================
test('v6.11.97 [TC05] Mục 11b Tet Header uses ONE unified #D6AB61 outer border wrapping Header + Body + wide 2-col Signature', async () => {
  const tetMod = await importEsm('functions', '_lib', 'opsTetEmailHeader.js');
  const tplMod = await importEsm('functions', '_lib', 'opsEmailTemplates.js');

  const wideTwoColSig = '<div data-tt-sig="v1"><!-- tt-sig-v1 --><table width="720" cellpadding="0" cellspacing="0" border="0"><tr><td width="180"><img src="cid:tt-sig-1" width="140"></td><td width="540"><strong>Nguyễn Ngọc Bích</strong><br>Times Travel Vietnam · Hotline 1900 1234</td></tr></table></div>';

  // 1) Supplier plain-text Tet frame
  const wrappedPlain = tetMod.wrapPlainEmailWithTetHeaderHtml('Dear Team,\nXin đặt phòng ạ.');
  const finalPlain = tetMod.injectSignatureIntoTetFramedHtml(wrappedPlain, wideTwoColSig);
  const goldBorderMatchesPlain = finalPlain.match(/border:1px solid #D6AB61/gi) || [];
  assert.equal(goldBorderMatchesPlain.length, 1, 'Plain/Supplier Tet email MUST have EXACTLY ONE outer #D6AB61 border');
  assert.equal(/border-top:0|border-bottom:0/i.test(finalPlain), false, 'Must NOT have split border-top:0 / border-bottom:0');
  assert.ok(finalPlain.includes('data-tt-tet-frame="1"'));
  assert.ok(finalPlain.includes('border:1px solid #D6AB61;border-radius:8px;overflow:hidden'));
  assert.ok(finalPlain.includes('width:100%;display:block;height:auto;border:0'));
  assert.equal(finalPlain.includes(tetMod.TET_EMAIL_SIGNATURE_SLOT_MARKER), false, 'Signature marker must be replaced');
  assert.ok(
    finalPlain.indexOf('<!-- tt-sig-v1 -->') > 0 && finalPlain.lastIndexOf('</td></tr></table>') > finalPlain.indexOf('<!-- tt-sig-v1 -->'),
    'Wide 2-col signature MUST sit inside the single unified outer gold frame'
  );

  // 2) Customer confirmation HTML template (opsEmailTemplates.js)
  const builtCust = tplMod.buildCustomerConfirmationEmail({
    order: {
      orderCode: 'TIMESBK9705',
      guestRepName: 'Nguyễn Văn Khách',
      checkIn: '2027-03-20',
      checkOut: '2027-03-22',
      totalReceivable: 5000000
    },
    items: [{
      itemId: 'it_9705',
      serviceType: 'hotel',
      supplierName: 'KOI Resort Đà Nẵng',
      supplierCodeRef: 'BK1376875',
      checkIn: '2027-03-20',
      checkOut: '2027-03-22',
      nights: 2,
      adults: 2,
      roomLines: [{ roomName: 'Deluxe Ocean', qty: 1, nights: 2, bedType: 'Double' }]
    }]
  });
  assert.ok(builtCust.bodyHtml.includes(tetMod.TET_EMAIL_SIGNATURE_SLOT_MARKER), 'Customer template MUST embed TET_EMAIL_SIGNATURE_SLOT_MARKER');
  const upgradedCust = tetMod.applyTetGoldFrameBorderToCustomerHtml(builtCust.bodyHtml);
  const finalCust = tetMod.injectSignatureIntoTetFramedHtml(upgradedCust, wideTwoColSig);
  const goldBorderMatchesCust = finalCust.match(/border:1px solid #D6AB61/gi) || [];
  assert.equal(goldBorderMatchesCust.length, 1, 'Customer Tet email MUST have EXACTLY ONE outer #D6AB61 border');
  assert.equal(/border-top:0|border-bottom:0/i.test(finalCust), false, 'Customer Tet email must NOT have split border-top:0 / border-bottom:0');
  assert.equal(finalCust.includes(tetMod.TET_EMAIL_SIGNATURE_SLOT_MARKER), false, 'Marker must be replaced cleanly');
  const sigPos = finalCust.indexOf('<!-- tt-sig-v1 -->');
  const frameIdx = finalCust.indexOf('data-tt-tet-frame="1"');
  const bodyEndIdx = finalCust.indexOf('</body>');
  assert.ok(frameIdx > 0 && sigPos > frameIdx && bodyEndIdx > sigPos, 'Signature must sit inside unified customer Tet frame');
});

// ============================================================================
// TC06: Mục 11b — handleSendCancelReplyAll (#HUY) RBAC canRequestCancel===false (403) + Tet Header + Signature
// ============================================================================
test('v6.11.97 [TC06] Mục 11b handleSendCancelReplyAll blocks canRequestCancel===false (403) and wraps #HUY with Tet Header + Signature + Reply-To', async () => {
  // 1) Blocked when canRequestCancel === false -> 403 CANCEL_REQUEST_FORBIDDEN, 0 emails sent
  const deniedEnv = await setupMailEnv({ canRequestCancel: false });
  const deniedRes = await deniedEnv.callEmail({
    action: 'send_cancel_reply_all',
    orderCode: 'TIMESBK9706',
    itemId: 'it_9706',
    reason: 'Khách đổi kế hoạch'
  });
  assert.equal(deniedRes.status, 403);
  assert.equal(deniedRes.body.error, 'CANCEL_REQUEST_FORBIDDEN');
  assert.equal(deniedEnv.plat.gmailSent.length, 0);

  // 2) Allowed -> sends #HUY wrapped with unified Tet Header + inline image + Sales signature + Reply-To + Founder CC
  const okEnv = await setupMailEnv({
    canRequestCancel: true,
    sendAsByEmail: { 'op@timestravel.vn': { status: 403 } },
    credDisplayName: '',
    actorName: ''
  });
  okEnv.plat.setDoc('ops_orders/TIMESBK9706', {
    orderCode: 'TIMESBK9706',
    dataEnv: 'pilot',
    status: 'waiting_supplier',
    guestRepName: 'Nguyễn Minh Quân',
    salesEmail: 'op@timestravel.vn',
    createdByEmail: 'op@timestravel.vn',
    branchCode: 'HQ',
    checkIn: '2027-03-20',
    checkOut: '2027-03-22',
    itemIds: ['it_9706']
  });
  okEnv.plat.setDoc('ops_order_items/it_9706', {
    itemId: 'it_9706',
    orderCode: 'TIMESBK9706',
    serviceType: 'hotel',
    supplierCode: 'KS_KOI',
    supplierName: 'KOI Resort Đà Nẵng',
    itemStatus: 'waiting_supplier',
    gmailThreadId: 'gthr_huy_9706',
    emailThreadDocId: 'TIMESBK9706__it_9706'
  });
  okEnv.plat.setDoc('ops_email_threads/TIMESBK9706__it_9706', {
    threadDocId: 'TIMESBK9706__it_9706',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK9706',
    itemId: 'it_9706',
    gmailThreadId: 'gthr_huy_9706',
    to: 'booking@koiresort.vn',
    cc: ['founder@timestravel.vn'],
    subject: 'Đặt phòng KOI Resort - TIMESBK9706',
    lastRfcMessageId: '<orig_9706@mail.gmail.com>',
    senderCompanyEmail: 'op@timestravel.vn',
    actualActorLoginEmail: 'op@timestravel.vn'
  });

  const okRes = await okEnv.callEmail({
    action: 'send_cancel_reply_all',
    orderCode: 'TIMESBK9706',
    itemId: 'it_9706',
    reason: 'Khách báo đổi ngày đi tháng sau'
  });
  assert.equal(okRes.status, 200);
  assert.equal(okEnv.plat.gmailSent.length, 1);

  const mime = okEnv.plat.gmailSent[0].mimeText;
  assert.equal(extractHeaderValue(mime, 'From'), 'Op Timestravel <op@timestravel.vn>', '#HUY must use branded Op Timestravel fallback when SendAs unavailable');
  assert.equal(extractHeaderValue(mime, 'Reply-To'), 'op@timestravel.vn', '#HUY must set Reply-To');
  assert.ok(extractHeaderValue(mime, 'Cc').includes('founder@timestravel.vn'), '#HUY must enforce founder CC');
  assert.ok(mime.includes('Content-ID: <timestravel-tet-mai-2027>'), '#HUY must embed inline Tet header image CID');

  const htmlHuy = extractDecodedHtmlFromMime(mime);
  assert.ok(htmlHuy.includes('cid:timestravel-tet-mai-2027'));
  assert.ok(htmlHuy.includes('#HUY YÊU CẦU HỦY BOOKING'));
  assert.ok(htmlHuy.includes('<!-- tt-sig-v1 -->'), '#HUY must embed Sales signature inside Tet frame');
  const goldCount = (htmlHuy.match(/border:1px solid #D6AB61/gi) || []).length;
  assert.equal(goldCount, 1, '#HUY must have exactly ONE unified #D6AB61 outer border');
  assert.equal(/border-top:0|border-bottom:0/i.test(htmlHuy), false);
});
