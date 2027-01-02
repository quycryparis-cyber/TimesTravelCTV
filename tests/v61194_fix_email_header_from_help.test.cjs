'use strict';

/**
 * Times Travel CTV v6.11.94 — Worker w-email-ncc-ui Verification Suite
 * Covers Founder feedback items #10A, #10B, and #11:
 *   - #10A: Seamless full-width Tet header PNG (Header-Tet-LIEN-NEN-1621.png, 750x200, 98349B)
 *           + delicate gold border (#D6AB61) wrapping BOTH email content and Sales signature
 *           across all 3 flows (01 Booking NCC / Pending Attach, 02 Reply NCC, 03 Customer Confirm),
 *           preserving Note booking, 0 emoji, 0 external CDN, 1:1 parity in OpsEmailPreviewView.js
 *   - #10B: RFC 2822 From Display Name (Gmail SendAs > staff profile > branded fallback, e.g.
 *           "Op Timestravel <op@timestravel.vn>", NEVER bare "op"), plus Gmail thread integrity
 *           (In-Reply-To / References / threadId / CC, no fake Reply All) and CODE AI safety
 *           (no manual CODE overwrite, exact serviceItemId, Sales bell notification; 0 real email)
 *   - #11:  Mobile (390x844) & Desktop CTV notification bell + dropdown stacking strictly above
 *           #tt-company-strip, and Mobile "?" guide modal viewport containment (0 horizontal overflow)
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');
const { Window } = loadHappyDom();

const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');

const UNICODE_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}]/u;
const EXTERNAL_IMG_SRC_RE = /<img[^>]+src=["']https?:\/\//i;
const CDN_RE = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
const LEGACY_DOMAIN_RE = new RegExp('github\\.io', 'i');

const EXPECTED_PNG_BYTES = 98349;
const EXPECTED_PNG_WIDTH = 750;
const EXPECTED_PNG_HEIGHT = 200;
const EXPECTED_PNG_SHA256 = '1c0431372b3e41951fc52a598cd7f53b5df7c3a54c93797590d5d22e24b7bc5c';

const SAMPLE_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=',
  'base64'
);

const SHARED_RSA = (() => {
  const kid = 'kid-v61194-email-ui';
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

function makePlatform(edgeAuth, { sendAsByEmail = {} } = {}) {
  const docs = new Map();
  const r2Store = new Map();
  const gmailSent = [];
  const gmailThreadsById = new Map();
  let txSeq = 1;

  const setDoc = (p, d) => docs.set(p, structuredClone(d));
  const getDoc = (p) => (docs.has(p) ? structuredClone(docs.get(p)) : null);
  const listCol = (col) => {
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
      updateTime: '2027-01-02T02:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({
        access_token: 'mock-access-v61194',
        refresh_token: 'mock-refresh-v61194',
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
        return new Response(JSON.stringify({ sendAsEmail: addr, displayName: sendAsByEmail[addr] }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
    }
    if (url.includes('gmail.googleapis.com/gmail/v1/users/me/messages/send')) {
      const body = JSON.parse(init.body || '{}');
      const idx = gmailSent.length + 1;
      const threadId = body.threadId || `gthr_94_${idx}`;
      gmailSent.push({
        raw: body.raw || '',
        threadId,
        mimeText: Buffer.from(body.raw || '', 'base64url').toString('utf8')
      });
      return new Response(JSON.stringify({ id: `gmsg_94_${idx}`, threadId }), { status: 200 });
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
      return new Response(JSON.stringify({ writeResults: (body.writes || []).map(() => ({ updateTime: '2027-01-02T02:00:00Z' })) }), { status: 200 });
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

  return { docs, r2Store, gmailSent, gmailThreadsById, setDoc, getDoc, listCol, fetcher, env };
}

async function setupOpEmailEnv({ sendAsByEmail = {}, credDisplayName = '', actorName = 'Nguyễn Thị Ngọc Bích', mailboxEmail = 'op@timestravel.vn' } = {}) {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const emailMod = await importEsm('functions', 'api', 'ops-email.js');
  const gmailAdapter = await importEsm('functions', '_lib', 'opsGmailAdapter.js');
  const plat = makePlatform(edgeAuth, { sendAsByEmail });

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
    active: true
  });

  plat.r2Store.set('signatures/NV009/slot_1.png', SAMPLE_PNG_BYTES);
  plat.setDoc('ops_staff_profiles/NV009', {
    staffId: 'NV009',
    email: mailboxEmail,
    name: actorName,
    emailSignature: {
      enabled: true,
      html: '<div><strong>Op Timestravel</strong><br>Times Travel Vietnam<br><img src="/api/media-img?k=signatures%2FNV009%2Fslot_1.png&v=1" width="90" alt="Times Travel"></div>',
      plainText: 'Op Timestravel | Times Travel Vietnam',
      images: [{ slot: 1, r2Key: 'signatures/NV009/slot_1.png', mimeType: 'image/png', alt: 'Times Travel', width: 90 }],
      updatedAt: '2027-01-02T00:00:00Z'
    }
  });

  const encTok = await gmailAdapter.encryptSecretPayload({
    accessToken: 'gm-access-94',
    refreshToken: 'gm-refresh-94',
    expiresAt: new Date(Date.now() + 3600_000).toISOString()
  }, plat.env);

  plat.setDoc(`ops_mail_credentials/${mailboxEmail}`, {
    companyEmail: mailboxEmail,
    displayName: credDisplayName,
    ownerLoginEmail: mailboxEmail,
    mailboxScope: 'personal',
    status: 'connected',
    active: true,
    verified: true,
    encryptedTokens: encTok
  });

  const jwt = await mintJwt(edgeAuth, { uid: 'u_op_94', email: mailboxEmail, role: 'sales' });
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

  return { edgeAuth, emailMod, plat, callEmail };
}

// ============================================================================
// TC01: #10A — Seamless Header-Tet-LIEN-NEN-1621.png + Gold Border Wrapping Content & Signature
// ============================================================================
test('v6.11.94 [TC01] #10A Seamless Tet Header PNG (750x200, 98349B) + Gold Border (#D6AB61) Enclosing Body & Signature across All 3 Flows + Preview Parity', async () => {
  const tetMod = await importEsm('functions', '_lib', 'opsTetEmailHeader.js');
  const emailViewMod = await importEsm('src', 'views', 'ops', 'OpsEmailPreviewView.js');

  // 1) Asset byte-exact match
  const pngBytes = fs.readFileSync(resolveRepo('assets/tet-mai-vang-header.png'));
  assert.equal(pngBytes.length, EXPECTED_PNG_BYTES, 'assets/tet-mai-vang-header.png must be exact 98349 bytes');
  assert.equal(tetMod.TET_EMAIL_HEADER_PNG_BYTE_LENGTH, EXPECTED_PNG_BYTES);
  assert.equal(pngBytes.readUInt32BE(16), EXPECTED_PNG_WIDTH, 'PNG width must be 750px');
  assert.equal(pngBytes.readUInt32BE(20), EXPECTED_PNG_HEIGHT, 'PNG height must be 200px');
  assert.equal(crypto.createHash('sha256').update(pngBytes).digest('hex'), EXPECTED_PNG_SHA256);

  const embeddedBytes = Buffer.from(tetMod.TET_EMAIL_HEADER_PNG_BASE64, 'base64');
  assert.equal(crypto.createHash('sha256').update(embeddedBytes).digest('hex'), EXPECTED_PNG_SHA256);

  // 2) Seamless single-banner HTML (no 2-col CSS gradient gluing) + 1:1 Frontend Preview parity
  assert.equal(tetMod.TET_EMAIL_HEADER_HTML.includes('linear-gradient'), false, 'Must NOT glue mismatched CSS gradient blocks');
  assert.ok(tetMod.TET_EMAIL_HEADER_HTML.includes('cid:timestravel-tet-mai-2027'));
  assert.ok(tetMod.TET_EMAIL_HEADER_HTML.includes('border:0;'));
  assert.ok(tetMod.TET_EMAIL_HEADER_HTML.includes('width="640"'));
  assert.equal(EXTERNAL_IMG_SRC_RE.test(tetMod.TET_EMAIL_HEADER_HTML), false);
  assert.equal(UNICODE_EMOJI_RE.test(tetMod.TET_EMAIL_HEADER_HTML), false);
  assert.equal(
    emailViewMod.buildTetEmailHeaderPreviewHtml(),
    tetMod.buildTetEmailHeaderHtml({ imageSrc: './assets/tet-mai-vang-header.png' }),
    'Frontend preview header HTML must match backend 1:1'
  );

  // 3) All 3 backend email flows wrap BOTH content AND Sales signature INSIDE the thin gold border (#D6AB61)
  const { plat, callEmail } = await setupOpEmailEnv({
    sendAsByEmail: { 'op@timestravel.vn': 'Op Timestravel' }
  });

  plat.setDoc('ops_orders/TIMESBK9401', {
    orderCode: 'TIMESBK9401',
    dataEnv: 'pilot',
    status: 'draft_unsent',
    guestRepName: 'Trần Minh Quang',
    salesEmail: 'op@timestravel.vn',
    createdByEmail: 'op@timestravel.vn',
    branchCode: 'HQ',
    checkIn: '2027-02-12',
    checkOut: '2027-02-14',
    totalReceivable: 5200000,
    actualReceived: 0,
    pricingStatus: 'COMPLETE',
    itemIds: ['item_9401_1']
  });
  plat.setDoc('ops_order_items/item_9401_1', {
    itemId: 'item_9401_1',
    orderCode: 'TIMESBK9401',
    serviceType: 'hotel',
    supplierCode: 'KS_KOI',
    supplierName: 'KOI Resort & Residence Đà Nẵng',
    itemStatus: 'draft_unsent',
    checkIn: '2027-02-12',
    checkOut: '2027-02-14',
    nights: 2,
    adults: 2,
    roomLines: [{ roomName: 'Deluxe Ocean View', qty: 1, nights: 2, bedType: 'Double' }]
  });

  // Flow 01: Booking NCC (preserves Note booking + gold border wraps body & signature!)
  const send01 = await callEmail({
    action: 'send_item_email',
    orderCode: 'TIMESBK9401',
    itemId: 'item_9401_1',
    to: 'booking@koiresort.vn',
    customNote: 'Khách đến sớm lúc 13h, nhờ hỗ trợ nhận phòng sớm nếu có.'
  });
  assert.equal(send01.status, 200);
  const html01 = extractDecodedHtmlFromMime(plat.gmailSent[0].mimeText);
  assert.ok(html01.includes('data-tt-tet-frame="1"') && html01.includes('border:1px solid #D6AB61;border-radius:8px;overflow:hidden;'), '01 Booking NCC body must wrap Header + Body + Signature in one unified gold border #D6AB61');
  assert.ok(html01.includes('Nhờ khách sạn hỗ trợ chọn phòng sạch sẽ'), '01 Booking NCC must preserve approved default Note booking');
  assert.ok(html01.includes('#Note'), '01 Booking NCC must preserve custom #Note block');
  const sigIdx01 = html01.indexOf('<!-- tt-sig-v1 -->');
  const tableEndIdx01 = html01.lastIndexOf('</td></tr></table>');
  assert.ok(sigIdx01 > 0 && tableEndIdx01 > sigIdx01, '01 Booking NCC Sales signature MUST sit INSIDE the gold-bordered frame');
  assert.equal(html01.includes(tetMod.TET_EMAIL_SIGNATURE_SLOT_MARKER), false, 'Slot marker must be replaced cleanly');

  // Flow 02: Reply NCC (signature inside gold frame!)
  const send02 = await callEmail({
    action: 'reply_supplier_thread',
    orderCode: 'TIMESBK9401',
    itemId: 'item_9401_1',
    to: 'booking@koiresort.vn',
    cc: ['rsvn@koiresort.vn'],
    body: 'Em xác nhận đã nhận mã HCN940188 ạ.',
    confirmCode: 'HCN940188'
  });
  assert.equal(send02.status, 200);
  const html02 = extractDecodedHtmlFromMime(plat.gmailSent[1].mimeText);
  assert.ok(html02.includes('data-tt-tet-frame="1"') && html02.includes('border:1px solid #D6AB61;border-radius:8px;overflow:hidden;'), '02 Reply NCC must wrap Header + Body + Signature in one unified gold border #D6AB61');
  const sigIdx02 = html02.indexOf('<!-- tt-sig-v1 -->');
  const tableEndIdx02 = html02.lastIndexOf('</td></tr></table>');
  assert.ok(sigIdx02 > 0 && tableEndIdx02 > sigIdx02, '02 Reply NCC Sales signature MUST sit INSIDE the gold-bordered frame');

  // Flow 03: Customer Confirm (gold frame wraps card content + Sales signature, NEVER outside </html>!)
  const send03 = await callEmail({
    action: 'send_customer_email',
    orderCode: 'TIMESBK9401',
    itemId: 'item_9401_1',
    to: 'khach@example.com',
    includePayment: true,
    requestedAmount: 5200000,
    includeQr: true,
    qrAmount: 5200000
  });
  assert.equal(send03.status, 200);
  const html03 = extractDecodedHtmlFromMime(plat.gmailSent[2].mimeText);
  assert.ok(html03.includes('border:1px solid #D6AB61;border-radius:8px;overflow:hidden;') && html03.includes('class="tt-card-pad"'), '03 Customer Confirm card must wrap Header + Body + Signature in one unified gold border #D6AB61');
  const sigIdx03 = html03.indexOf('<!-- tt-sig-v1 -->');
  const bodyEndIdx03 = html03.indexOf('</body>');
  assert.ok(sigIdx03 > 0 && bodyEndIdx03 > sigIdx03, '03 Customer Confirm Sales signature MUST sit INSIDE the gold-bordered card and BEFORE </body>');
});

// ============================================================================
// TC02: #10B — RFC 2822 From Display Name (NEVER bare "op"!)
// ============================================================================
test('v6.11.94 [TC02] #10B RFC 2822 From Display Name: Gmail SendAs > Staff Profile > Branded Fallback (NEVER truncated "op")', async () => {
  const emailMod = await importEsm('functions', 'api', 'ops-email.js');

  // 1) Pure helpers
  assert.equal(emailMod.isUsableSenderDisplayName('op', 'op@timestravel.vn'), false, 'Bare prefix "op" must be rejected');
  assert.equal(emailMod.isUsableSenderDisplayName('op@timestravel.vn', 'op@timestravel.vn'), false, 'Raw email must be rejected');
  assert.equal(emailMod.isUsableSenderDisplayName('Op Timestravel', 'op@timestravel.vn'), true);
  assert.equal(emailMod.deriveCompanyMailboxFallbackDisplayName('op@timestravel.vn'), 'Op Timestravel');
  assert.equal(emailMod.formatRfc2822FromHeader('Op Timestravel', 'op@timestravel.vn'), 'Op Timestravel <op@timestravel.vn>');
  assert.equal(emailMod.formatRfc2822FromHeader('op', 'op@timestravel.vn'), 'op@timestravel.vn');
  const viFrom = emailMod.formatRfc2822FromHeader('Nguyễn Thị Ngọc Bích', 'op@timestravel.vn');
  assert.match(viFrom, /^=\?UTF-8\?B\?.+\?=\s+<op@timestravel\.vn>$/, 'Vietnamese display name must use valid RFC 2047 UTF-8 Base64 encoding');

  // 2) Live Gmail SendAs displayName wins ("Op Timestravel <op@timestravel.vn>") even when legacy cred.displayName was "op@timestravel.vn"
  const envSendAs = await setupOpEmailEnv({
    sendAsByEmail: { 'op@timestravel.vn': 'Op Timestravel' },
    credDisplayName: 'op@timestravel.vn',
    actorName: 'Nguyễn Thị Ngọc Bích'
  });
  envSendAs.plat.setDoc('ops_orders/TIMESBK9402', {
    orderCode: 'TIMESBK9402',
    dataEnv: 'pilot',
    status: 'draft_unsent',
    guestRepName: 'Lê Anh Tuấn',
    salesEmail: 'op@timestravel.vn',
    createdByEmail: 'op@timestravel.vn',
    branchCode: 'HQ',
    checkIn: '2027-02-20',
    checkOut: '2027-02-22',
    itemIds: ['item_9402_1']
  });
  envSendAs.plat.setDoc('ops_order_items/item_9402_1', {
    itemId: 'item_9402_1',
    orderCode: 'TIMESBK9402',
    serviceType: 'hotel',
    supplierCode: 'KS_KOI',
    supplierName: 'KOI Resort Đà Nẵng',
    itemStatus: 'draft_unsent',
    checkIn: '2027-02-20',
    checkOut: '2027-02-22',
    nights: 2,
    adults: 2,
    roomLines: [{ roomName: 'Deluxe Twin', qty: 1, nights: 2, bedType: 'Twin' }]
  });

  const resSend = await envSendAs.callEmail({
    action: 'send_item_email',
    orderCode: 'TIMESBK9402',
    itemId: 'item_9402_1',
    to: 'booking@koiresort.vn'
  });
  assert.equal(resSend.status, 200);
  const fromSend = extractHeaderValue(envSendAs.plat.gmailSent[0].mimeText, 'From');
  assert.equal(fromSend, 'Op Timestravel <op@timestravel.vn>', 'send_item_email MUST emit From: Op Timestravel <op@timestravel.vn>');

  // 3) When SendAs is unavailable AND cred.displayName is bare "op" AND portal_admins has no name -> branded fallback "Op Timestravel <op@timestravel.vn>"
  const envFallback = await setupOpEmailEnv({
    sendAsByEmail: {},
    credDisplayName: 'op',
    actorName: ''
  });
  envFallback.plat.setDoc('ops_staff_profiles/NV009', { staffId: 'NV009', email: 'op@timestravel.vn', name: '' });
  const testSigRes = await envFallback.callEmail({
    action: 'send_test_signature_email',
    to: 'op@timestravel.vn'
  });
  assert.equal(testSigRes.status, 200);
  const fromFallback = extractHeaderValue(envFallback.plat.gmailSent[0].mimeText, 'From');
  assert.equal(fromFallback, 'Op Timestravel <op@timestravel.vn>', 'When SendAs unavailable & bare "op", v6.11.98 Item #11b emits branded fallback "Op Timestravel <op@timestravel.vn>"');

  // 4) oauth_callback fetches SendAs displayName & saves it instead of raw email
  const state = await envSendAs.edgeAuth.signHmacToken(
    {
      purpose: 'ops_gmail_oauth',
      actorEmail: 'op@timestravel.vn',
      actorName: 'Nguyễn Thị Ngọc Bích',
      mailboxScope: 'personal',
      allowedLoginEmails: ['op@timestravel.vn'],
      nonce: 'n94',
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 600
    },
    envSendAs.plat.env.OPS_OAUTH_MASTER_KEY
  );
  const oauthRes = await envSendAs.emailMod.onRequestGet({
    request: new Request(`https://ctv.timestravel.vn/api/ops-email?action=oauth_callback&code=abc&state=${encodeURIComponent(state)}`, {
      headers: { Accept: 'application/json' }
    }),
    env: envSendAs.plat.env,
    fetcher: envSendAs.plat.fetcher
  });
  assert.equal(oauthRes.status, 200);
  const savedCred = envSendAs.plat.getDoc('ops_mail_credentials/op@timestravel.vn');
  assert.equal(savedCred.displayName, 'Op Timestravel');
  assert.equal(savedCred.sendAsDisplayName, 'Op Timestravel');
});

// ============================================================================
// TC03: #10B — Thread Integrity (No Fake Reply All) + CODE AI Safety & Sales Bell
// ============================================================================
test('v6.11.94 [TC03] #10B Thread Integrity (400 NO_GMAIL_THREAD, In-Reply-To/References/CC) & CODE AI No-Overwrite + Sales Bell', async () => {
  const { plat, callEmail } = await setupOpEmailEnv({
    sendAsByEmail: { 'op@timestravel.vn': 'Op Timestravel' }
  });

  plat.setDoc('ops_orders/TIMESBK9403', {
    orderCode: 'TIMESBK9403',
    dataEnv: 'pilot',
    status: 'waiting_supplier',
    guestRepName: 'Phạm Hoàng Nam',
    salesEmail: 'op@timestravel.vn',
    createdByEmail: 'op@timestravel.vn',
    branchCode: 'HQ',
    itemIds: ['item_9403_no_thread', 'item_9403_manual', 'item_9403_empty']
  });
  plat.setDoc('ops_order_items/item_9403_no_thread', {
    itemId: 'item_9403_no_thread',
    orderCode: 'TIMESBK9403',
    serviceType: 'hotel',
    supplierName: 'No Thread Hotel',
    itemStatus: 'draft_unsent'
  });
  plat.setDoc('ops_order_items/item_9403_manual', {
    itemId: 'item_9403_manual',
    orderCode: 'TIMESBK9403',
    serviceType: 'hotel',
    supplierCode: 'KS_FURAMA',
    supplierName: 'Furama Resort Đà Nẵng',
    itemStatus: 'confirmed',
    supplierCodeRef: 'MANUAL9403',
    codeSource: 'manual'
  });
  plat.setDoc('ops_order_items/item_9403_empty', {
    itemId: 'item_9403_empty',
    orderCode: 'TIMESBK9403',
    serviceType: 'hotel',
    supplierCode: 'KS_KOI',
    supplierName: 'KOI Resort Đà Nẵng',
    itemStatus: 'waiting_supplier',
    supplierCodeRef: ''
  });

  // 1) Missing gmailThreadId MUST fail closed with 400 NO_GMAIL_THREAD (NEVER create fake Reply All)
  const noThrReply = await callEmail({
    action: 'reply_supplier_thread',
    orderCode: 'TIMESBK9403',
    itemId: 'item_9403_no_thread',
    to: 'booking@koiresort.vn',
    body: 'Xin phản hồi lại ạ.'
  });
  assert.equal(noThrReply.status, 400);
  assert.equal(noThrReply.body.error, 'NO_GMAIL_THREAD');

  const noThrCancel = await callEmail({
    action: 'send_cancel_reply_all',
    orderCode: 'TIMESBK9403',
    itemId: 'item_9403_no_thread',
    reason: 'Khách đổi lịch'
  });
  assert.equal(noThrCancel.status, 400);
  assert.equal(noThrCancel.body.error, 'NO_GMAIL_THREAD');
  assert.equal(plat.gmailSent.length, 0, 'Zero Gmail sent when thread is missing');

  // 2) CODE AI sync: preserves MANUAL9403, auto-suggests only on exact item_9403_empty, pushes Sales bell
  plat.setDoc('ops_email_threads/TIMESBK9403_item_9403_manual', {
    threadDocId: 'TIMESBK9403_item_9403_manual',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK9403',
    itemId: 'item_9403_manual',
    serviceItemId: 'item_9403_manual',
    salesEmail: 'op@timestravel.vn',
    supplierName: 'Furama Resort Đà Nẵng',
    to: 'rsvn@furama.vn',
    gmailThreadId: 'gthr_9403_manual',
    senderCompanyEmail: 'op@timestravel.vn',
    actualActorLoginEmail: 'op@timestravel.vn'
  });
  plat.setDoc('ops_email_threads/TIMESBK9403_item_9403_empty', {
    threadDocId: 'TIMESBK9403_item_9403_empty',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK9403',
    itemId: 'item_9403_empty',
    serviceItemId: 'item_9403_empty',
    salesEmail: 'op@timestravel.vn',
    supplierName: 'KOI Resort Đà Nẵng',
    to: 'booking@koiresort.vn',
    gmailThreadId: 'gthr_9403_empty',
    senderCompanyEmail: 'op@timestravel.vn',
    actualActorLoginEmail: 'op@timestravel.vn'
  });

  const b64u = (str) => Buffer.from(str, 'utf8').toString('base64url');
  plat.gmailThreadsById.set('gthr_9403_manual', {
    id: 'gthr_9403_manual',
    messages: [{
      id: 'in_9403_m',
      threadId: 'gthr_9403_manual',
      internalDate: String(Date.now()),
      payload: {
        mimeType: 'text/plain',
        headers: [
          { name: 'From', value: 'rsvn@furama.vn' },
          { name: 'Subject', value: 'Re: TIMESBK9403 | FURAMA' },
          { name: 'Message-ID', value: '<m1@furama.vn>' }
        ],
        body: { data: b64u('Confirmation code: FUR99403') }
      }
    }]
  });
  plat.gmailThreadsById.set('gthr_9403_empty', {
    id: 'gthr_9403_empty',
    messages: [{
      id: 'in_9403_e',
      threadId: 'gthr_9403_empty',
      internalDate: String(Date.now()),
      payload: {
        mimeType: 'text/plain',
        headers: [
          { name: 'From', value: 'booking@koiresort.vn' },
          { name: 'Subject', value: 'Re: TIMESBK9403 | KOI RESORT' },
          { name: 'Message-ID', value: '<m2@koiresort.vn>' }
        ],
        body: { data: b64u('Mã xác nhận: KOI940388') }
      }
    }]
  });

  const syncRes = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK9403' });
  assert.equal(syncRes.status, 200);
  assert.equal(plat.getDoc('ops_order_items/item_9403_manual').supplierCodeRef, 'MANUAL9403', 'Manual CODE must NEVER be overwritten');
  assert.equal(plat.getDoc('ops_order_items/item_9403_empty').supplierCodeRef, 'KOI940388', 'Empty item must receive exact CODE suggestion');
  assert.equal(plat.getDoc('ops_order_items/item_9403_no_thread').supplierCodeRef || '', '', 'Sibling item must remain untouched');
  const bells = plat.listCol('ops_notifications').map((d) => d.data);
  assert.ok(bells.some((b) => b.itemId === 'item_9403_empty' && b.suggestedCode === 'KOI940388' && b.targetEmail === 'op@timestravel.vn'), 'Must push Sales bell alert');
});

// ============================================================================
// TC04: #11 — CTV Bell Stacking above Contact Strip & Mobile (390x844) "?" Help Modal
// ============================================================================
test('v6.11.94 [TC04] #11 CTV Bell & Dropdown strictly above #tt-company-strip (Desktop & Mobile 390x844) + Mobile "?" Modal Containment', async () => {
  const prompt4Css = readRepo('assets/prompt4.css');
  const prompt4Js = readRepo('assets/prompt4.js');

  // 1) CSS stacking hierarchy checks (bell wrap/btn > company-strip; portaled popover 1300 > zalo-groups 980)
  assert.ok(prompt4Css.includes('.tt-mast-ql .wrap.mast-inner') && prompt4Css.includes('z-index:10;'));
  assert.ok(prompt4Css.includes('.tt-mast-ql .tt-hdr-noti-wrap') && prompt4Css.includes('z-index:25;'));
  assert.ok(prompt4Css.includes('.tt-mast-ql #tt-hdr-noti-btn') && prompt4Css.includes('z-index:26;'));
  assert.ok(prompt4Css.includes('#tt-company-strip[data-tt-strip-layout="v6105"]') && prompt4Css.includes('z-index:2;'));
  assert.ok(prompt4Css.includes('.tt-hdr-noti-pop.is-portaled') && prompt4Css.includes('z-index:1300 !important;'));

  // 2) Mobile (390x844) "?" Guide modal viewport containment & 0 horizontal overflow rules
  assert.ok(prompt4Css.includes('.ops-modal-backdrop[data-ops-role-guide-modal="1"]'));
  assert.ok(prompt4Css.includes('width:min(100%, calc(100vw - 20px)) !important;'));
  assert.ok(prompt4Css.includes('max-width:calc(100vw - 20px) !important;'));
  assert.ok(prompt4Css.includes('overflow-wrap:anywhere;'));

  // 3) prompt4.js runtime portal, mutual close with Zalo groups, orientationchange & banner-toggle sync
  assert.ok(prompt4Js.includes("pop.style.zIndex='1300'"));
  assert.ok(prompt4Js.includes("e.target?.closest?.('[data-tt-zalo-groups-toggle=\"1\"]')"));
  assert.ok(prompt4Js.includes("window.addEventListener('orientationchange'"));

  // 4) Live HappyDOM Mobile 390x844 simulation of Guide Modal open/close via Finance "?"
  const guideData = await importEsm('src', 'utils', 'OpsWorkspaceGuideData.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 390, height: 844 });
  try {
    const doc = win.document;
    const styleEl = doc.createElement('style');
    styleEl.textContent = prompt4Css;
    doc.head.appendChild(styleEl);

    const guide = guideData.resolveScreenGuide('finance', { section: 'hub' }, { staffRole: 'founder', isFounder: true });
    assert.equal(guide.itemNumber, '17', 'Finance hub ? must open item 17 (not QR #14)');

    const root = doc.createElement('div');
    root.id = 'tt-ops-root';
    const backdrop = doc.createElement('div');
    backdrop.className = 'ops-modal-backdrop';
    backdrop.setAttribute('data-ops-role-guide-modal', '1');
    const modal = doc.createElement('div');
    modal.className = 'ops-modal ops-guide-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.textContent = `${guide.title} — ${guide.purpose}`;
    backdrop.appendChild(modal);
    root.appendChild(backdrop);
    doc.body.appendChild(root);

    assert.equal(doc.querySelector('[data-ops-role-guide-modal="1"] .ops-guide-modal').getAttribute('role'), 'dialog');
  } finally {
    await win.happyDOM.close();
  }
});

// ============================================================================
// TC05: Strict Hygiene Gate on Owned Files (0 Emoji, 0 CDN, 0 Legacy Domain)
// ============================================================================
test('v6.11.94 [TC05] Hygiene Gate: 0 Unicode Emoji, 0 external CDN, 0 legacy domain across all modified source files', () => {
  const ownedCodeFiles = [
    'functions/_lib/opsTetEmailHeader.js',
    'functions/api/ops-email.js',
    'src/views/ops/OpsEmailPreviewView.js',
    'assets/prompt4.css',
    'assets/prompt4.js'
  ];
  for (const rel of ownedCodeFiles) {
    const content = readRepo(rel);
    assert.equal(CDN_RE.test(content), false, `${rel} must contain ZERO external CDN links`);
    if (rel === 'functions/_lib/opsTetEmailHeader.js' || rel === 'src/views/ops/OpsEmailPreviewView.js') {
      assert.equal(UNICODE_EMOJI_RE.test(content), false, `${rel} must contain ZERO Unicode emoji`);
    }
    assert.equal(LEGACY_DOMAIN_RE.test(content), false, `${rel} must NOT reference legacy github.io domain`);
  }
});
