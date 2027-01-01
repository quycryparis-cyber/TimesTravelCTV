'use strict';

/**
 * Times Travel CTV v6.11.89 (The 36 Lan 2 — Worker worker-email-tet):
 * Festive Tet Header (Chao Xuan Dinh Mui 2027) Verification Suite for EXACTLY 3 Email Flows:
 *   01. Gui booking NCC (send_item_email)
 *   02. Phan hoi NCC (reply_supplier_thread)
 *   03. Gui khach / Xac nhan dat phong (buildCustomerConfirmationEmail & send_customer_email)
 *
 * Verifies:
 *   - Byte-exact asset assets/tet-mai-vang-header.png (360x200 RGBA, 94781 bytes, CHOT 14:23) === opsTetEmailHeader.js base64
 *   - Exact HTML template matching Header-Tet-2027-Mau-CHI-DUYET.png (ruby gradient #82162A->#7B1326->#650112, 180x100, solid #7B1326/gold fallback, 0 external remote IT assets)
 *   - opsGmailAdapter.js inline CID support (bytesBase64 / contentBase64 / dataBase64 + CID dedup + multipart/mixed)
 *   - Real MIME multipart/alternative -> multipart/related CID timestravel-tet-mai-2027 across all 3 flows
 *   - 100% preservation of booking lines, vouchers, #Note, CODE, MB 9991995119999, VietQR CID, attachments,
 *     Sales signature CID, Gmail threadId / In-Reply-To / References, and scrubCustomerEmailForbiddenContent
 *   - Non-target system emails (send_test_signature_email) remain untouched (NO Tet header)
 *   - Frontend OpsEmailPreviewView.js renders Tet header with ./assets/tet-mai-vang-header.png on all 3 preview screens
 *   - Strict Hygiene Gate: 0 Unicode emoji, 0 external CDN, 0 /functions/_lib/ browser import
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');
const { Window } = loadHappyDom();

const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');

const UNICODE_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}]/u;
const EXTERNAL_IMG_SRC_RE = /<img[^>]+src=["']https?:\/\//i;
const CDN_RE = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;

const EXPECTED_TET_PNG_BYTE_LENGTH = 94781;
const EXPECTED_TET_PNG_WIDTH = 360;
const EXPECTED_TET_PNG_HEIGHT = 200;
const EXPECTED_TET_PNG_SHA256 = '25cbf274d76c3da7fd87dab1470ffc0d6fdd4d29095a5717abf2e6369c637fb5';

const EXPECTED_TET_HEADER_HTML = '<table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" bgcolor="#7B1326" style="width:100%;max-width:640px;border-collapse:separate;border-spacing:0;background-color:#7B1326;background-image:linear-gradient(90deg,#82162A 0%,#7B1326 52%,#650112 100%);border:1px solid #D6AB61;border-top:3px solid #D6AB61;border-radius:8px 8px 0 0;font-family:Arial,Helvetica,sans-serif;"><tr><td valign="middle" style="padding:14px 8px 14px 20px;color:#FFF8E9;"><b style="font-size:21px;line-height:1.1;letter-spacing:.3px;white-space:nowrap;color:#FFF8E9;">TIMES TRAVEL</b><br><span style="font-size:10.5px;line-height:1.65;color:#F6D992;font-weight:bold;letter-spacing:.5px;">CHÀO XUÂN ĐINH MÙI · 2027</span><br><a href="https://timestravel.vn" style="font-size:11px;color:#FFF3D7;text-decoration:none;">timestravel.vn</a></td><td width="180" align="right" valign="bottom" style="width:180px;max-width:46%;padding:0;line-height:0;font-size:0;"><img src="cid:timestravel-tet-mai-2027" width="180" height="100" alt="" style="display:block;width:180px;max-width:100%;height:auto;border:0;border-radius:0 7px 0 0;"/></td></tr></table>';

const SAMPLE_PDF_B64 = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'utf8').toString('base64');
const SAMPLE_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=',
  'base64'
);
const SAMPLE_PNG_B64 = SAMPLE_PNG_BYTES.toString('base64');

const SHARED_RSA = (() => {
  const kid = 'kid-v61189-tet-email';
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

function extractInlineCidPartBase64(mimeText, cid) {
  const esc = cid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`Content-ID:\\s*<${esc}>[\\s\\S]*?Content-Transfer-Encoding:\\s*base64\\r\\n\\r\\n([\\s\\S]*?)\\r\\n--`, 'i');
  const m = re.exec(String(mimeText || ''));
  if (!m) return '';
  return m[1].replace(/\s+/g, '');
}

function makePlatform(edgeAuth) {
  const docs = new Map();
  const r2Store = new Map();
  const gmailSent = [];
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
      updateTime: '2027-01-01T02:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v61189-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), { status: 200 });
    }
    if (url.includes('gmail.googleapis.com/gmail/v1/users/me/messages/send')) {
      const body = JSON.parse(init.body || '{}');
      const idx = gmailSent.length + 1;
      const threadId = body.threadId || `gthr_tet_${idx}`;
      gmailSent.push({
        raw: body.raw || '',
        threadId,
        mimeText: Buffer.from(body.raw || '', 'base64url').toString('utf8')
      });
      return new Response(JSON.stringify({ id: `gmsg_tet_${idx}`, threadId }), { status: 200 });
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
      return new Response(JSON.stringify({ writeResults: (body.writes || []).map(() => ({ updateTime: '2027-01-01T02:00:00Z' })) }), { status: 200 });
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

  return { docs, r2Store, gmailSent, setDoc, getDoc, fetcher, env };
}

function makeReq(url, jwt, bodyObj) {
  return new Request(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${jwt}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(bodyObj)
  });
}

async function setupApiEnv({ withSalesSignature = true } = {}) {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const emailMod = await importEsm('functions', 'api', 'ops-email.js');
  const gmailAdapter = await importEsm('functions', '_lib', 'opsGmailAdapter.js');
  const plat = makePlatform(edgeAuth);

  plat.setDoc('ops_system_config/default', {
    activeDataEnv: 'pilot',
    gmailSendMode: 'pilot_allowlist',
    pilotEmailAllowlist: [
      'booking@koiresort.vn',
      'rsvn@koiresort.vn',
      'khach@example.com',
      'sales1@timestravel.vn',
      'founder@timestravel.vn',
      'agm.timestravel@gmail.com',
      'dieuhanh.timestravel@gmail.com'
    ]
  });

  plat.setDoc('portal_admins/sales1@timestravel.vn', {
    email: 'sales1@timestravel.vn',
    name: 'Nguyễn Minh Anh',
    staffId: 'NV001',
    staffRole: 'sales',
    role: 'sales',
    branchCode: 'HQ',
    active: true
  });

  if (withSalesSignature) {
    plat.r2Store.set('signatures/NV001/slot_1.png', SAMPLE_PNG_BYTES);
    plat.setDoc('ops_staff_profiles/NV001', {
      staffId: 'NV001',
      email: 'sales1@timestravel.vn',
      emailSignature: {
        enabled: true,
        html: '<table cellpadding="0" cellspacing="0"><tr><td><strong>Nguyễn Minh Anh</strong><br>Sales Executive · Times Travel<br><img src="/api/media-img?k=signatures%2FNV001%2Fslot_1.png&v=1" width="90" alt="Times Travel"></td></tr></table>',
        plainText: 'Nguyễn Minh Anh | Sales Executive · Times Travel',
        images: [{ slot: 1, r2Key: 'signatures/NV001/slot_1.png', mimeType: 'image/png', alt: 'Times Travel', width: 90 }],
        updatedAt: '2027-01-01T00:00:00Z'
      }
    });
  }

  const encTok = await gmailAdapter.encryptSecretPayload({
    accessToken: 'gm-access-tet',
    refreshToken: 'gm-refresh-tet',
    expiresAt: new Date(Date.now() + 3600_000).toISOString()
  }, plat.env);

  plat.setDoc('ops_mail_credentials/sales1@timestravel.vn', {
    companyEmail: 'sales1@timestravel.vn',
    ownerLoginEmail: 'sales1@timestravel.vn',
    mailboxType: 'personal',
    status: 'connected',
    encryptedTokens: encTok
  });

  const jwt = await mintJwt(edgeAuth, { uid: 'u_tet_sales', email: 'sales1@timestravel.vn', role: 'sales' });
  const callEmail = async (payload) => {
    const res = await emailMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-email', jwt, payload),
      env: plat.env,
      fetcher: plat.fetcher
    });
    const text = await res.text();
    return { status: res.status, body: JSON.parse(text) };
  };

  return { plat, callEmail, gmailAdapter };
}

function withDom(width, height, fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
    const prevWin = globalThis.window;
    const prevDoc = globalThis.document;
    const prevHTMLElement = globalThis.HTMLElement;
    const prevNode = globalThis.Node;
    const prevCustomEvent = globalThis.CustomEvent;
    globalThis.window = win;
    globalThis.document = win.document;
    globalThis.HTMLElement = win.HTMLElement;
    globalThis.Node = win.Node;
    globalThis.CustomEvent = win.CustomEvent;
    try {
      await fn(win, win.document);
    } finally {
      globalThis.window = prevWin;
      globalThis.document = prevDoc;
      globalThis.HTMLElement = prevHTMLElement;
      globalThis.Node = prevNode;
      globalThis.CustomEvent = prevCustomEvent;
      await win.happyDOM.close();
    }
  };
}

// ============================================================================
// TC01: Asset + Edge Module Integrity & opsGmailAdapter Inline CID Support
// ============================================================================
test('v6.11.89 [TC01] Asset tet-mai-vang-header.png (360x200, 94781B, CHOT 14:23) === opsTetEmailHeader.js & opsGmailAdapter CID support', async () => {
  const tetMod = await importEsm('functions', '_lib', 'opsTetEmailHeader.js');
  const gmailAdapter = await importEsm('functions', '_lib', 'opsGmailAdapter.js');

  const pngPath = resolveRepo('assets/tet-mai-vang-header.png');
  assert.equal(fs.existsSync(pngPath), true, 'assets/tet-mai-vang-header.png must exist');
  const pngBytes = fs.readFileSync(pngPath);
  assert.equal(pngBytes.length, EXPECTED_TET_PNG_BYTE_LENGTH, 'PNG asset must be exact 94781 bytes');
  assert.equal(tetMod.TET_EMAIL_HEADER_PNG_BYTE_LENGTH, EXPECTED_TET_PNG_BYTE_LENGTH, 'TET_EMAIL_HEADER_PNG_BYTE_LENGTH must equal 94781');
  assert.deepEqual(Array.from(pngBytes.subarray(0, 8)), [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A], 'Valid PNG magic bytes');
  const width = pngBytes.readUInt32BE(16);
  const height = pngBytes.readUInt32BE(20);
  const colorType = pngBytes[25];
  assert.equal(width, EXPECTED_TET_PNG_WIDTH, 'PNG width must be 360px');
  assert.equal(height, EXPECTED_TET_PNG_HEIGHT, 'PNG height must be 200px');
  assert.equal(colorType, 6, 'PNG colorType must be 6 (RGBA)');

  const embeddedBytes = Buffer.from(tetMod.TET_EMAIL_HEADER_PNG_BASE64, 'base64');
  assert.equal(embeddedBytes.length, pngBytes.length, 'Embedded base64 must match exact byte length');
  const shaFile = crypto.createHash('sha256').update(pngBytes).digest('hex');
  const shaEmbedded = crypto.createHash('sha256').update(embeddedBytes).digest('hex');
  assert.equal(shaFile, EXPECTED_TET_PNG_SHA256, 'assets/tet-mai-vang-header.png SHA-256 must match Mai-vang-tet-CHOT-1423.png 100%');
  assert.equal(shaEmbedded, shaFile, 'Embedded base64 SHA-256 must match assets/tet-mai-vang-header.png 100%');

  // Exact HTML template match
  assert.equal(tetMod.TET_EMAIL_HEADER_CID, 'timestravel-tet-mai-2027');
  assert.equal(tetMod.TET_EMAIL_HEADER_FILENAME, 'Mai-vang-tet.png');
  assert.equal(tetMod.TET_EMAIL_HEADER_HTML, EXPECTED_TET_HEADER_HTML, 'HTML must match approved ruby-blended Header-Tet-2027-Mau-CHI-DUYET.png layout');
  assert.equal(tetMod.buildTetEmailHeaderHtml(), EXPECTED_TET_HEADER_HTML);
  assert.equal(EXTERNAL_IMG_SRC_RE.test(tetMod.TET_EMAIL_HEADER_HTML), false, 'Zero external remote IT image assets');
  assert.ok(tetMod.TET_EMAIL_HEADER_HTML.includes('bgcolor="#7B1326"'), 'Solid ruby fallback for blocked images');
  assert.ok(tetMod.TET_EMAIL_HEADER_HTML.includes('linear-gradient(90deg,#82162A 0%,#7B1326 52%,#650112 100%)'), 'Seamless ruby gradient #82162A -> #650112');
  assert.ok(tetMod.TET_EMAIL_HEADER_HTML.includes('width="180" height="100"'), 'Exact 2x Retina 180x100 ratio for 360x200 image');
  assert.ok(tetMod.TET_EMAIL_HEADER_HTML.includes('max-width:46%;padding:0'), 'Flush right edge & Mobile 360px no-wrap guard');
  assert.ok(tetMod.TET_EMAIL_HEADER_HTML.includes('border-top:3px solid #D6AB61'), 'Gold top border fallback');

  // opsGmailAdapter accepts contentBase64 / dataBase64 / bytesBase64 and deduplicates duplicate CID
  const inlineImg = tetMod.getTetEmailHeaderInlineImage();
  const built = gmailAdapter.buildRfc2822RawEmail({
    from: 'sales1@timestravel.vn',
    to: 'booking@koiresort.vn',
    subject: 'Test Tet CID',
    bodyText: 'Dear Team,',
    bodyHtml: tetMod.wrapPlainEmailWithTetHeaderHtml('Dear Team,'),
    inlineImages: [
      { cid: inlineImg.cid, mimeType: 'image/png', contentBase64: inlineImg.contentBase64, filename: inlineImg.filename },
      { cid: inlineImg.cid, mimeType: 'image/png', dataBase64: inlineImg.contentBase64, filename: inlineImg.filename }
    ]
  });
  assert.equal(built.inlineImageCount, 1, 'Duplicate CID must be deduplicated cleanly to 1');
  assert.ok(built.mimeText.includes('multipart/alternative;'));
  assert.ok(built.mimeText.includes('multipart/related; type="text/html"'));
  assert.ok(built.mimeText.includes('Content-ID: <timestravel-tet-mai-2027>'));
  assert.ok(built.mimeText.includes('filename="Mai-vang-tet.png"'));
  assert.equal(extractInlineCidPartBase64(built.mimeText, 'timestravel-tet-mai-2027'), tetMod.TET_EMAIL_HEADER_PNG_BASE64);
});

// ============================================================================
// TC02: All 3 Backend Email Flows (01 Booking NCC, 02 Reply NCC, 03 Customer Confirm) + Non-Target Guard
// ============================================================================
test('v6.11.89 [TC02] Backend E2E: exact Tet header + inline CID on 01 Booking NCC, 02 Reply NCC, 03 Customer Confirm; 0 impact on system email', async () => {
  const tetMod = await importEsm('functions', '_lib', 'opsTetEmailHeader.js');
  const { plat, callEmail } = await setupApiEnv({ withSalesSignature: true });

  plat.setDoc('ops_orders/TIMESBK8901', {
    orderCode: 'TIMESBK8901',
    dataEnv: 'pilot',
    status: 'draft_unsent',
    guestRepName: 'Nguyễn Văn A - 0912345678',
    guestPhone: '0912345678',
    salesEmail: 'sales1@timestravel.vn',
    createdByEmail: 'sales1@timestravel.vn',
    branchCode: 'HQ',
    checkIn: '2027-02-05',
    checkOut: '2027-02-07',
    totalReceivable: 4600000,
    actualReceived: 0,
    pricingStatus: 'COMPLETE',
    accountingNote: 'Lãi ròng 650k, UNC_8901 nội bộ',
    itemIds: ['item_8901_1']
  });
  plat.setDoc('ops_order_items/item_8901_1', {
    itemId: 'item_8901_1',
    orderCode: 'TIMESBK8901',
    serviceType: 'hotel',
    supplierCode: 'KS_KOI',
    supplierName: 'KOI Resort & Residence Đà Nẵng',
    hotelAddress: '11 Trường Sa, Ngũ Hành Sơn, Đà Nẵng',
    hotelPublicPhone: '0236 3556 999',
    hotelRegion: 'Đà Nẵng',
    checkInTime: '15:00',
    checkOutTime: '12:00',
    itemStatus: 'draft_unsent',
    checkIn: '2027-02-05',
    checkOut: '2027-02-07',
    nights: 2,
    adults: 2,
    children: 1,
    childAgesText: '6 tuổi',
    entitlements: 'Ăn sáng buffet',
    specialRequest: 'Ưu tiên phòng tầng cao view biển.\nGiá NET: 3.950.000đ\nSĐT khách: 0987654321',
    supplierVouchers: [{ voucherCode: 'VC-KOI-2027' }],
    roomLines: [{ roomName: 'Deluxe Ocean View', qty: 1, nights: 2, bedType: 'Double' }]
  });

  // --- 01: Gửi booking NCC (with Sales signature + PDF attachment + voucher + #Note) ---
  const send01 = await callEmail({
    action: 'send_item_email',
    orderCode: 'TIMESBK8901',
    itemId: 'item_8901_1',
    to: 'booking@koiresort.vn',
    cc: ['rsvn@koiresort.vn'],
    customNote: 'Khách check-in khoảng 15h30, nhờ hỗ trợ ghép phòng gần nhau.',
    attachments: [{ filename: 'booking_sheet.pdf', mimeType: 'application/pdf', base64: SAMPLE_PDF_B64 }]
  });
  assert.equal(send01.status, 200);
  assert.equal(send01.body.sent, true);
  assert.equal(send01.body.attachmentCount, 1);

  const mime01 = plat.gmailSent[0].mimeText;
  const html01 = extractDecodedHtmlFromMime(mime01);
  assert.ok(html01.includes(EXPECTED_TET_HEADER_HTML), '01 Booking NCC HTML must embed exact Tet header');
  assert.ok(html01.includes('TIMESBK8901'), '01 Booking NCC must preserve internal orderCode');
  assert.ok(html01.includes('KOI Resort &amp; Residence Đà Nẵng'), '01 Booking NCC must preserve supplier name');
  assert.ok(html01.includes('Deluxe Ocean View'), '01 Booking NCC must preserve room line');
  assert.ok(html01.includes('VC-KOI-2027'), '01 Booking NCC must preserve supplier voucher line');
  assert.ok(html01.includes('<!-- tt-sig-v1 -->'), '01 Booking NCC must preserve Sales signature');
  assert.ok(mime01.includes('Content-ID: <timestravel-tet-mai-2027>'), '01 Booking NCC MIME must include Tet header CID');
  assert.ok(mime01.includes('Content-ID: <tt-sig-1@timestravel.vn>'), '01 Booking NCC MIME must preserve Sales signature logo CID');
  assert.ok(mime01.includes('filename="booking_sheet.pdf"'), '01 Booking NCC MIME must preserve PDF attachment');
  assert.ok(mime01.includes('founder@timestravel.vn'), '01 Booking NCC must preserve mandatory Founder CC');

  // --- 02: Phản hồi NCC (exact Gmail threadId + In-Reply-To + References + attachment + confirmCode + signature) ---
  const threadDoc = plat.getDoc(`ops_email_threads/${send01.body.threadDocId}`);
  assert.ok(threadDoc && threadDoc.gmailThreadId);
  const send02 = await callEmail({
    action: 'reply_supplier_thread',
    orderCode: 'TIMESBK8901',
    itemId: 'item_8901_1',
    to: 'booking@koiresort.vn',
    cc: ['rsvn@koiresort.vn'],
    subject: 'Re: TIMES TRAVEL | TIMESBK8901 | KOI RESORT',
    body: 'Dear Team,\n\nEm đã nhận được mã xác nhận HCN202788. Nhờ khách sạn note giúp khách nhận phòng lúc 15h30 và bố trí phòng tầng cao nhé ạ.\n\nCảm ơn Team nhiều!',
    attachments: [{ filename: 'passport_khach.png', mimeType: 'image/png', base64: SAMPLE_PNG_B64 }],
    confirmCode: 'HCN202788'
  });
  assert.equal(send02.status, 200);
  assert.equal(send02.body.sent, true);
  assert.equal(send02.body.gmailThreadId, threadDoc.gmailThreadId, '02 Reply NCC must stay in EXACT existing Gmail thread');
  assert.equal(send02.body.supplierCodeRef, 'HCN202788');

  const call02 = plat.gmailSent[1];
  const html02 = extractDecodedHtmlFromMime(call02.mimeText);
  assert.equal(call02.threadId, threadDoc.gmailThreadId);
  assert.ok(call02.mimeText.includes(`In-Reply-To: ${threadDoc.lastRfcMessageId}`), '02 Reply NCC must preserve In-Reply-To');
  assert.ok(call02.mimeText.includes('References:'), '02 Reply NCC must preserve References');
  assert.ok(call02.mimeText.includes('Content-ID: <timestravel-tet-mai-2027>'), '02 Reply NCC MIME must include Tet header CID');
  assert.ok(call02.mimeText.includes('Content-ID: <tt-sig-1@timestravel.vn>'), '02 Reply NCC MIME must preserve Sales signature logo CID');
  assert.ok(call02.mimeText.includes('filename="passport_khach.png"'), '02 Reply NCC MIME must preserve attachment');
  assert.ok(html02.includes(EXPECTED_TET_HEADER_HTML), '02 Reply NCC HTML must embed exact Tet header');
  assert.ok(html02.includes('HCN202788'), '02 Reply NCC HTML must preserve reply text verbatim');
  assert.ok(html02.includes('<!-- tt-sig-v1 -->'), '02 Reply NCC HTML must preserve Sales signature');

  // --- 03: Gửi khách / Xác nhận đặt phòng (17-CHOT with CODE + MB 9991995119999 + VietQR CID + PDF + signature + optional CC unchecked) ---
  const send03 = await callEmail({
    action: 'send_customer_email',
    orderCode: 'TIMESBK8901',
    itemId: 'item_8901_1',
    to: 'khach@example.com',
    selectedInternalCc: [],
    cc: [],
    includePayment: true,
    requestedAmount: 4600000,
    includeQr: true,
    qrAmount: 4600000,
    attachments: [{ filename: 'Xac_nhan_KOI.pdf', mimeType: 'application/pdf', base64: SAMPLE_PDF_B64 }]
  });
  assert.equal(send03.status, 200);
  assert.equal(send03.body.sent, true);
  assert.equal(send03.body.templateType, '17-CHOT');
  assert.deepEqual(send03.body.cc, [], '03 Customer Confirm must preserve optional CC behavior');
  assert.equal(send03.body.itemStatusMutated, false, '03 Customer Confirm must NEVER mutate itemStatus');
  assert.equal(send03.body.inlineImageCount, 3, '03 Customer Confirm with QR + Sales sig logo must have 3 inline CIDs (Tet + QR + Sig)');

  const mime03 = plat.gmailSent[2].mimeText;
  const html03 = extractDecodedHtmlFromMime(mime03);
  assert.ok(html03.includes(EXPECTED_TET_HEADER_HTML), '03 Customer Confirm HTML must embed exact Tet header');
  assert.ok(html03.includes('Xác nhận đặt phòng'));
  assert.ok(html03.includes('HCN202788'), '03 Customer Confirm must preserve CODE');
  assert.ok(html03.includes('9991995119999'), '03 Customer Confirm must preserve official MB account');
  assert.ok(html03.includes('CTY TNHH TIMES TRAVEL VIET NAM'));
  assert.ok(html03.includes('4.600.000 đ'));
  assert.ok(html03.includes('cid:tt-payment-qr@timestravel.vn'), '03 Customer Confirm must preserve VietQR CID');
  assert.ok(html03.includes('0236 3556 999'), '03 Customer Confirm must preserve verified public hotel phone');
  assert.ok(html03.includes('<!-- tt-sig-v1 -->'), '03 Customer Confirm must preserve Sales signature');
  assert.equal(html03.includes('0912345678'), false, 'Guest phone MUST remain scrubbed');
  assert.equal(html03.includes('0987654321'), false, 'Special request phone MUST remain scrubbed');
  assert.equal(html03.includes('Giá NET'), false, 'NET line MUST remain scrubbed');
  assert.equal(html03.includes('UNC_8901'), false, 'Accounting note MUST remain scrubbed');
  assert.ok(mime03.includes('Content-ID: <timestravel-tet-mai-2027>'));
  assert.ok(mime03.includes('Content-ID: <tt-payment-qr@timestravel.vn>'));
  assert.ok(mime03.includes('Content-ID: <tt-sig-1@timestravel.vn>'));
  assert.ok(mime03.includes('filename="Xac_nhan_KOI.pdf"'));

  // --- Non-target system email (send_test_signature_email) MUST NOT get Tet header ---
  const sysRes = await callEmail({
    action: 'send_test_signature_email',
    to: 'sales1@timestravel.vn'
  });
  assert.equal(sysRes.status, 200);
  const sysMime = plat.gmailSent[3].mimeText;
  const sysHtml = extractDecodedHtmlFromMime(sysMime);
  assert.equal(sysMime.includes('timestravel-tet-mai-2027'), false, 'System test email must NOT attach Tet header CID');
  assert.equal(sysHtml.includes('CHÀO XUÂN ĐINH MÙI'), false, 'System test email must NOT include Tet header');

  // --- Booking email WITHOUT Sales signature MUST STILL send HTML Tet header + CID ---
  const noSigEnv = await setupApiEnv({ withSalesSignature: false });
  noSigEnv.plat.setDoc('ops_orders/TIMESBK8902', {
    orderCode: 'TIMESBK8902',
    dataEnv: 'pilot',
    status: 'draft_unsent',
    guestRepName: 'Trần Thị B',
    salesEmail: 'sales1@timestravel.vn',
    createdByEmail: 'sales1@timestravel.vn',
    branchCode: 'HQ',
    checkIn: '2027-02-10',
    checkOut: '2027-02-12',
    itemIds: ['item_8902_1']
  });
  noSigEnv.plat.setDoc('ops_order_items/item_8902_1', {
    itemId: 'item_8902_1',
    orderCode: 'TIMESBK8902',
    serviceType: 'hotel',
    supplierCode: 'KS_KOI',
    supplierName: 'KOI Resort Đà Nẵng',
    itemStatus: 'draft_unsent',
    checkIn: '2027-02-10',
    checkOut: '2027-02-12',
    nights: 2,
    adults: 2,
    roomLines: [{ roomName: 'Deluxe Studio', qty: 1, nights: 2, bedType: 'Double' }]
  });
  const noSigSend = await noSigEnv.callEmail({
    action: 'send_item_email',
    orderCode: 'TIMESBK8902',
    itemId: 'item_8902_1',
    to: 'booking@koiresort.vn'
  });
  assert.equal(noSigSend.status, 200);
  const noSigMime = noSigEnv.plat.gmailSent[0].mimeText;
  const noSigHtml = extractDecodedHtmlFromMime(noSigMime);
  assert.ok(noSigMime.includes('Content-ID: <timestravel-tet-mai-2027>'), 'Booking email without Sales sig must still attach Tet CID');
  assert.ok(noSigHtml.includes(EXPECTED_TET_HEADER_HTML), 'Booking email without Sales sig must still render Tet header HTML');
  assert.equal((noSigHtml.match(/<!-- tt-sig-v1 -->/g) || []).length, 1, 'Untouched Sales account must auto-attach personal fallback signature exactly once');
  assert.ok(noSigHtml.includes('Nguyễn Minh Anh'), 'Fallback signature must use actor real name');
  assert.ok(noSigHtml.includes('sales1@timestravel.vn'), 'Fallback signature must use actor real email');

  // --- 01b: send_pending_attach_email also carries Tet header + CID ---
  const pendingSend = await callEmail({
    action: 'send_pending_attach_email',
    supplierCode: 'KS_KOI',
    supplierName: 'KOI Resort Đà Nẵng',
    serviceType: 'hotel',
    checkIn: '2027-02-15',
    checkOut: '2027-02-17',
    nights: 2,
    adults: 2,
    to: 'booking@koiresort.vn',
    roomLines: [{ roomName: 'Superior Twin', qty: 1, nights: 2, bedType: 'Twin' }]
  });
  assert.equal(pendingSend.status, 200);
  const pendingMime = plat.gmailSent[plat.gmailSent.length - 1].mimeText;
  const pendingHtml = extractDecodedHtmlFromMime(pendingMime);
  assert.ok(pendingMime.includes('Content-ID: <timestravel-tet-mai-2027>'), 'Pending-attach booking email must include Tet header CID');
  assert.ok(pendingHtml.includes(EXPECTED_TET_HEADER_HTML), 'Pending-attach booking email must render exact Tet header');

  // --- Optional: Write 3 real standalone HTML preview files when TT_TET_PREVIEW_DIR is set ---
  const previewDir = process.env.TT_TET_PREVIEW_DIR;
  if (previewDir) {
    fs.mkdirSync(previewDir, { recursive: true });
    const tetDataUri = `data:image/png;base64,${tetMod.TET_EMAIL_HEADER_PNG_BASE64}`;
    const sigDataUri = `data:image/png;base64,${SAMPLE_PNG_B64}`;
    const qrB64 = extractInlineCidPartBase64(mime03, 'tt-payment-qr@timestravel.vn');
    const qrDataUri = qrB64 ? `data:image/png;base64,${qrB64}` : '';

    const toStandalone = (title, rawHtml) => {
      const resolved = rawHtml
        .split('cid:timestravel-tet-mai-2027').join(tetDataUri)
        .split('cid:tt-sig-1@timestravel.vn').join(sigDataUri)
        .split('cid:tt-payment-qr@timestravel.vn').join(qrDataUri);
      if (/^\s*<!DOCTYPE html>/i.test(resolved)) return resolved;
      return `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>${title}</title></head><body style="margin:0;padding:20px 12px;background:#F3F4F6;font-family:Arial,Helvetica,sans-serif;"><div style="max-width:640px;margin:0 auto;">${resolved}</div></body></html>`;
    };

    fs.writeFileSync(path.join(previewDir, '01_preview_booking_ncc_tet.html'), toStandalone('01 Gửi booking NCC — Tết 2027', html01), 'utf8');
    fs.writeFileSync(path.join(previewDir, '02_preview_reply_ncc_tet.html'), toStandalone('02 Phản hồi NCC — Tết 2027', html02), 'utf8');
    fs.writeFileSync(path.join(previewDir, '03_preview_customer_confirm_tet.html'), toStandalone('03 Gửi khách / Xác nhận đặt phòng — Tết 2027', html03), 'utf8');
  }
});

// ============================================================================
// TC03: Frontend OpsEmailPreviewView.js — All 3 Preview Screens Render Ruby-Red + Mai Vang Header
// ============================================================================
test('v6.11.89 [TC03] Frontend OpsEmailPreviewView: all 3 preview screens render exact ruby-red Tet header with ./assets/tet-mai-vang-header.png', withDom(1280, 820, async (win, doc) => {
  const emailViewMod = await importEsm('src', 'views', 'ops', 'OpsEmailPreviewView.js');

  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  doc.body.appendChild(root);

  const sampleOrder = {
    orderCode: 'TIMESBK8901',
    dataEnv: 'pilot',
    guestRepName: 'Nguyễn Văn A',
    customerEmail: 'khach@example.com',
    primaryServiceName: 'KOI Resort & Residence Đà Nẵng',
    totalReceivable: 4600000,
    actualReceived: 0,
    remainingReceivable: 4600000,
    pricingStatus: 'COMPLETE'
  };
  const sampleItem = {
    itemId: 'item_8901_1',
    orderCode: 'TIMESBK8901',
    serviceType: 'hotel',
    supplierCode: 'KS_KOI',
    supplierName: 'KOI Resort & Residence Đà Nẵng',
    supplierCodeRef: 'HCN202788',
    hotelAddress: '11 Trường Sa, Ngũ Hành Sơn, Đà Nẵng',
    hotelPublicPhone: '0236 3556 999',
    checkIn: '2027-02-05',
    checkOut: '2027-02-07',
    nights: 2,
    adults: 2,
    itemStatus: 'waiting_supplier',
    gmailThreadId: 'gthr_tet_ui_1',
    roomLines: [{ roomName: 'Deluxe Ocean View', qty: 1, nights: 2, bedType: 'Double' }]
  };

  // 1) 01 Gửi booking NCC (and Customer Tab) in renderOpsEmailPreviewView
  const pageHost = doc.createElement('div');
  root.appendChild(pageHost);
  const ctrlPage = emailViewMod.renderOpsEmailPreviewView(pageHost, {
    doc,
    window: win,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    bootstrap: { config: { activeDataEnv: 'pilot', gmailSendMode: 'pilot_allowlist' } },
    onOpenOrderDetail: () => {},
    navigate: () => {},
    onToast: () => {},
    client: {
      previewBookingEmail: async () => ({
        ok: true,
        orderCode: 'TIMESBK8901',
        itemId: 'item_8901_1',
        supplierCode: 'KS_KOI',
        to: 'booking@koiresort.vn',
        cc: ['founder@timestravel.vn', 'agm.timestravel@gmail.com', 'dieuhanh.timestravel@gmail.com'],
        supplierEmailVerified: true,
        subject: 'TIMES TRAVEL | TIMESBK8901 | KOI RESORT',
        bodyText: 'Dear Team,\n\nTimes Travel gửi booking như sau:\n- Mã nội bộ: TIMESBK8901',
        item: sampleItem,
        order: sampleOrder,
        senderMailboxes: [{ companyEmail: 'sales1@timestravel.vn', isDefault: true }],
        gmailSendMode: 'pilot_allowlist'
      }),
      getOrderDetail: async () => ({ ok: true, order: sampleOrder, items: [sampleItem] }),
      previewCustomerEmail: async () => ({ ok: true, orderCode: 'TIMESBK8901', to: 'khach@example.com' })
    }
  }, { orderCode: 'TIMESBK8901', itemId: 'item_8901_1', items: [sampleItem] });

  await new Promise((r) => setTimeout(r, 40));

  const tetMod = await importEsm('functions', '_lib', 'opsTetEmailHeader.js');
  assert.equal(
    emailViewMod.buildTetEmailHeaderPreviewHtml(),
    tetMod.buildTetEmailHeaderHtml({ imageSrc: './assets/tet-mai-vang-header.png' }),
    'Frontend buildTetEmailHeaderPreviewHtml must match backend buildTetEmailHeaderHtml 1:1'
  );

  const bookingBanner = pageHost.querySelector('[data-tet-email-header-preview="booking-ncc"]');
  assert.ok(bookingBanner, '01 Booking NCC preview must render Tet header banner');
  assert.ok(bookingBanner.innerHTML.includes('#7B1326'));
  assert.ok(bookingBanner.innerHTML.includes('#650112'));
  assert.ok(bookingBanner.innerHTML.includes('width="180"'));
  assert.ok(bookingBanner.innerHTML.includes('height="100"'));
  assert.ok(bookingBanner.innerHTML.includes('CHÀO XUÂN ĐINH MÙI · 2027'));
  assert.ok(bookingBanner.innerHTML.includes('./assets/tet-mai-vang-header.png'));

  const custTabBanner = pageHost.querySelector('[data-tet-email-header-preview="customer-tab"]');
  assert.ok(custTabBanner, 'Customer tab must render Tet header banner');
  assert.ok(custTabBanner.innerHTML.includes('#7B1326'));
  assert.ok(custTabBanner.innerHTML.includes('./assets/tet-mai-vang-header.png'));

  if (ctrlPage && typeof ctrlPage.destroy === 'function') ctrlPage.destroy();

  // 2) 02 Phản hồi NCC (openSupplierReplyModal)
  const replyCtrl = emailViewMod.openSupplierReplyModal({
    doc,
    window: win,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    client: {
      getEmailThread: async () => ({
        ok: true,
        gmailThreadId: 'gthr_tet_ui_1',
        to: 'booking@koiresort.vn',
        cc: ['rsvn@koiresort.vn'],
        subject: 'TIMES TRAVEL | TIMESBK8901 | KOI RESORT',
        messages: [{ from: 'booking@koiresort.vn', subject: 'Re: TIMESBK8901', bodyText: 'Confirmed HCN202788', date: '2027-01-01T01:00:00Z' }]
      })
    }
  }, { order: sampleOrder, item: sampleItem, items: [sampleItem] });

  await new Promise((r) => setTimeout(r, 30));
  const replyModal = doc.querySelector('[data-ops-modal="supplier-reply"]');
  assert.ok(replyModal);
  const replyBanner = replyModal.querySelector('[data-tet-email-header-preview="reply-ncc"]');
  assert.ok(replyBanner, '02 Reply NCC modal must render Tet header banner');
  assert.ok(replyBanner.innerHTML.includes('#7B1326'));
  assert.ok(replyBanner.innerHTML.includes('#650112'));
  assert.ok(replyBanner.innerHTML.includes('CHÀO XUÂN ĐINH MÙI · 2027'));
  assert.ok(replyBanner.innerHTML.includes('./assets/tet-mai-vang-header.png'));
  replyCtrl.close();

  // 3) 03 Gửi khách / Xác nhận đặt phòng (openCustomerEmailModal)
  const custCtrl = emailViewMod.openCustomerEmailModal({
    doc,
    window: win,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    client: {}
  }, { order: sampleOrder, item: sampleItem, items: [sampleItem], defaultMode: 'confirm_payment' });

  await new Promise((r) => setTimeout(r, 30));
  const custModal = doc.querySelector('[data-ops-modal="customer-email"]');
  assert.ok(custModal);
  const custHtml = custModal.querySelector('[data-cust-html-preview="true"]').innerHTML;
  assert.ok(custHtml.includes('#7B1326'), '03 Customer modal preview must have ruby-red Tet header');
  assert.ok(custHtml.includes('#650112'), '03 Customer modal preview must blend to ruby #650112');
  assert.ok(custHtml.includes('CHÀO XUÂN ĐINH MÙI · 2027'), '03 Customer modal preview must show Tet greeting');
  assert.ok(custHtml.includes('./assets/tet-mai-vang-header.png'), '03 Customer modal preview must use local ./assets/tet-mai-vang-header.png');
  assert.ok(custHtml.includes('HCN202788'), '03 Customer modal preview must keep CODE intact');
  assert.ok(custHtml.includes('9991995119999'), '03 Customer modal preview must keep official MB account intact');
  assert.ok(custHtml.includes('Xác nhận đặt phòng'));
  custCtrl.close();
  root.remove();
}));

// ============================================================================
// TC05: Item #2 — Signature Default ON (Founder, Untouched Sales, Legacy, Explicit Opt-Out, Admin View & UI Checkbox)
// ============================================================================
test('v6.11.91 [TC05] Signature default ON for Founder, untouched Sales, legacy row; explicit opt-out respected; no double-signature', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const emailMod = await importEsm('functions', 'api', 'ops-email.js');
  const gmailAdapter = await importEsm('functions', '_lib', 'opsGmailAdapter.js');
  const sigViewMod = await importEsm('src', 'views', 'ops', 'OpsEmailSignatureView.js');

  const plat = makePlatform(edgeAuth);
  plat.setDoc('ops_system_config/default', {
    activeDataEnv: 'pilot',
    gmailSendMode: 'pilot_allowlist',
    pilotEmailAllowlist: [
      'booking@koiresort.vn',
      'khach@example.com',
      'founder@timestravel.vn',
      'sales2@timestravel.vn',
      'sales3@timestravel.vn',
      'agm.timestravel@gmail.com',
      'dieuhanh.timestravel@gmail.com'
    ]
  });

  // (a) Founder with saved signature + R2 logo
  plat.r2Store.set('signatures/NV_FOUNDER/slot_1.png', SAMPLE_PNG_BYTES);
  plat.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    name: 'Lê Mỹ Linh',
    publicTitle: 'Founder & CEO',
    staffId: 'NV_FOUNDER',
    staffRole: 'super_admin',
    role: 'super_admin',
    isSuperAdmin: true,
    active: true
  });
  plat.setDoc('ops_staff_profiles/NV_FOUNDER', {
    staffId: 'NV_FOUNDER',
    email: 'founder@timestravel.vn',
    name: 'Lê Mỹ Linh',
    emailSignature: {
      enabled: true,
      html: '<table><tr><td><strong>Lê Mỹ Linh</strong><br><img src="/api/media-img?k=signatures%2FNV_FOUNDER%2Fslot_1.png&v=1" width="90" alt="Logo"></td></tr></table>',
      plainText: 'Lê Mỹ Linh | Founder & CEO',
      images: [{ slot: 1, r2Key: 'signatures/NV_FOUNDER/slot_1.png', mimeType: 'image/png', alt: 'Logo', width: 90 }],
      updatedAt: '2027-01-01T00:00:00Z'
    }
  });

  // (b) Untouched Sales account (NO ops_staff_profiles doc -> rawSig = null)
  plat.setDoc('portal_admins/sales2@timestravel.vn', {
    email: 'sales2@timestravel.vn',
    name: 'Trần Thu Hà',
    staffId: 'NV_SALES2',
    staffRole: 'sales',
    role: 'sales',
    branchCode: 'HQ',
    active: true
  });

  // (c) Legacy Sales account where old bug saved enabled:false with empty html & no explicitlyDisabled
  plat.setDoc('portal_admins/sales3@timestravel.vn', {
    email: 'sales3@timestravel.vn',
    name: 'Phạm Gia Huy',
    staffId: 'NV_SALES3',
    staffRole: 'sales',
    role: 'sales',
    branchCode: 'HQ',
    active: true
  });
  plat.setDoc('ops_staff_profiles/NV_SALES3', {
    staffId: 'NV_SALES3',
    email: 'sales3@timestravel.vn',
    name: 'Phạm Gia Huy',
    emailSignature: {
      enabled: false,
      html: '',
      plainText: '',
      images: [],
      updatedAt: '2026-12-20T00:00:00Z'
    }
  });

  const encFounder = await gmailAdapter.encryptSecretPayload({ accessToken: 'tok_f', refreshToken: 'rf_f', expiresAt: new Date(Date.now() + 3600_000).toISOString() }, plat.env);
  const encS2 = await gmailAdapter.encryptSecretPayload({ accessToken: 'tok_s2', refreshToken: 'rf_s2', expiresAt: new Date(Date.now() + 3600_000).toISOString() }, plat.env);
  plat.setDoc('ops_mail_credentials/founder@timestravel.vn', { companyEmail: 'founder@timestravel.vn', ownerLoginEmail: 'founder@timestravel.vn', mailboxType: 'personal', status: 'connected', encryptedTokens: encFounder });
  plat.setDoc('ops_mail_credentials/sales2@timestravel.vn', { companyEmail: 'sales2@timestravel.vn', ownerLoginEmail: 'sales2@timestravel.vn', mailboxType: 'personal', status: 'connected', encryptedTokens: encS2 });

  plat.setDoc('ops_orders/TIMESBK9101', {
    orderCode: 'TIMESBK9101',
    dataEnv: 'pilot',
    status: 'draft_unsent',
    guestRepName: 'Đỗ Văn Minh',
    customerEmail: 'khach@example.com',
    salesEmail: 'sales2@timestravel.vn',
    createdByEmail: 'sales2@timestravel.vn',
    branchCode: 'HQ',
    checkIn: '2027-02-20',
    checkOut: '2027-02-22',
    totalReceivable: 3200000,
    actualReceived: 0,
    pricingStatus: 'COMPLETE',
    itemIds: ['item_9101_1']
  });
  plat.setDoc('ops_order_items/item_9101_1', {
    itemId: 'item_9101_1',
    orderCode: 'TIMESBK9101',
    serviceType: 'hotel',
    supplierCode: 'KS_KOI',
    supplierName: 'KOI Resort Đà Nẵng',
    itemStatus: 'draft_unsent',
    checkIn: '2027-02-20',
    checkOut: '2027-02-22',
    nights: 2,
    adults: 2,
    roomLines: [{ roomName: 'Deluxe Garden', qty: 1, nights: 2, bedType: 'Double' }]
  });

  const jwtFounder = await mintJwt(edgeAuth, { uid: 'u_founder', email: 'founder@timestravel.vn', role: 'super_admin', isSuperAdmin: true });
  const jwtS2 = await mintJwt(edgeAuth, { uid: 'u_s2', email: 'sales2@timestravel.vn', role: 'sales' });
  const jwtS3 = await mintJwt(edgeAuth, { uid: 'u_s3', email: 'sales3@timestravel.vn', role: 'sales' });
  const callEmail = async (jwt, payload) => {
    const res = await emailMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-email', jwt, payload),
      env: plat.env,
      fetcher: plat.fetcher
    });
    return { status: res.status, body: JSON.parse(await res.text()) };
  };

  // (a) Founder preview & send preserve saved signature + logo CID once
  const fPrev = await callEmail(jwtFounder, { action: 'preview_booking_email', orderCode: 'TIMESBK9101', itemId: 'item_9101_1' });
  assert.equal(fPrev.status, 200);
  assert.equal(fPrev.body.tetHeaderIncluded, true);
  assert.equal(fPrev.body.hasSalesSignature, true);
  assert.ok(fPrev.body.salesSignatureHtml.includes('Lê Mỹ Linh'));
  assert.equal(fPrev.body.salesSignatureImages.length, 1);

  const fSend = await callEmail(jwtFounder, { action: 'send_item_email', orderCode: 'TIMESBK9101', itemId: 'item_9101_1', to: 'booking@koiresort.vn' });
  assert.equal(fSend.status, 200);
  const fMime = plat.gmailSent[0].mimeText;
  const fHtml = extractDecodedHtmlFromMime(fMime);
  assert.equal((fHtml.match(/<!-- tt-sig-v1 -->/g) || []).length, 1, 'Founder signature must appear exactly once');
  assert.ok(fMime.includes('Content-ID: <tt-sig-1@timestravel.vn>'));

  // (b) Untouched Sales (rawSig = null) -> enabled: true + clean personal fallback (no fake title/phone)
  const s2Get = await callEmail(jwtS2, { action: 'get_email_signature' });
  assert.equal(s2Get.status, 200);
  assert.equal(s2Get.body.signature.enabled, true);
  assert.equal(s2Get.body.signature.explicitlyDisabled, false);
  assert.equal(s2Get.body.signature.isDefaultFallback, true);
  assert.ok(s2Get.body.signature.html.includes('Trần Thu Hà'));
  assert.ok(s2Get.body.signature.html.includes('sales2@timestravel.vn'));
  assert.equal(s2Get.body.signature.html.includes('Sales Executive'), false, 'Fallback must NOT invent fake job title');

  // Admin inspecting untouched Sales2 must NOT leak Admin's own name/email into Sales2 fallback
  const adminInspectS2 = await callEmail(jwtFounder, { action: 'get_email_signature', staffId: 'NV_SALES2' });
  assert.equal(adminInspectS2.status, 200);
  assert.equal(adminInspectS2.body.signature.enabled, true);
  assert.equal(adminInspectS2.body.signature.html.includes('founder@timestravel.vn'), false);
  assert.equal(adminInspectS2.body.signature.html.includes('Lê Mỹ Linh'), false);

  const s2PrevBooking = await callEmail(jwtS2, { action: 'preview_booking_email', orderCode: 'TIMESBK9101', itemId: 'item_9101_1' });
  assert.equal(s2PrevBooking.body.tetHeaderIncluded, true);
  assert.equal(s2PrevBooking.body.hasSalesSignature, true);
  assert.ok(s2PrevBooking.body.salesSignatureHtml.includes('Trần Thu Hà'));
  assert.deepEqual(s2PrevBooking.body.salesSignatureImages, []);

  const s2PrevCust = await callEmail(jwtS2, { action: 'preview_customer_email', orderCode: 'TIMESBK9101', itemId: 'item_9101_1' });
  assert.equal(s2PrevCust.body.tetHeaderIncluded, true);
  assert.equal(s2PrevCust.body.hasSalesSignature, true);
  assert.ok(s2PrevCust.body.salesSignatureHtml.includes('Trần Thu Hà'));

  const s2Send = await callEmail(jwtS2, { action: 'send_item_email', orderCode: 'TIMESBK9101', itemId: 'item_9101_1', to: 'booking@koiresort.vn' });
  assert.equal(s2Send.status, 200);
  const s2Html = extractDecodedHtmlFromMime(plat.gmailSent[1].mimeText);
  assert.equal((s2Html.match(/<!-- tt-sig-v1 -->/g) || []).length, 1, 'Untouched Sales fallback signature must appear exactly once');
  assert.ok(s2Html.includes('Trần Thu Hà'));

  // (c) Legacy row (enabled:false, html:'', explicitlyDisabled:undefined) defaults ON
  const s3Get = await callEmail(jwtS3, { action: 'get_email_signature' });
  assert.equal(s3Get.status, 200);
  assert.equal(s3Get.body.signature.enabled, true);
  assert.equal(s3Get.body.signature.explicitlyDisabled, false);
  assert.ok(s3Get.body.signature.html.includes('Phạm Gia Huy'));

  // (d) Explicit opt-out (enabled:false saved via API) persists explicitlyDisabled:true and is respected everywhere
  const s2OptOut = await callEmail(jwtS2, {
    action: 'save_email_signature',
    enabled: false,
    html: '<strong>Trần Thu Hà Draft</strong>',
    images: []
  });
  assert.equal(s2OptOut.status, 200);
  assert.equal(s2OptOut.body.signature.enabled, false);
  assert.equal(s2OptOut.body.signature.explicitlyDisabled, true);

  const s2GetAfterOff = await callEmail(jwtS2, { action: 'get_email_signature' });
  assert.equal(s2GetAfterOff.body.signature.enabled, false);
  assert.equal(s2GetAfterOff.body.signature.explicitlyDisabled, true);
  assert.ok(s2GetAfterOff.body.signature.html.includes('Trần Thu Hà Draft'), 'Saved draft HTML remains intact in editor');

  const s2PrevAfterOff = await callEmail(jwtS2, { action: 'preview_booking_email', orderCode: 'TIMESBK9101', itemId: 'item_9101_1' });
  assert.equal(s2PrevAfterOff.body.hasSalesSignature, false);
  assert.equal(s2PrevAfterOff.body.salesSignatureHtml, '');

  const s2CustAfterOff = await callEmail(jwtS2, { action: 'preview_customer_email', orderCode: 'TIMESBK9101', itemId: 'item_9101_1' });
  assert.equal(s2CustAfterOff.body.hasSalesSignature, false);
  assert.equal(s2CustAfterOff.body.salesSignatureHtml, '');

  const s2SendAfterOff = await callEmail(jwtS2, { action: 'send_item_email', orderCode: 'TIMESBK9101', itemId: 'item_9101_1', to: 'booking@koiresort.vn' });
  assert.equal(s2SendAfterOff.status, 200);
  const s2HtmlAfterOff = extractDecodedHtmlFromMime(plat.gmailSent[2].mimeText);
  assert.equal(s2HtmlAfterOff.includes('<!-- tt-sig-v1 -->'), false, 'Explicit opt-out must NOT attach signature');

  // (e) DOM check on OpsEmailSignatureView checkbox state across missing / legacy / explicit opt-out
  const runDomCheck = withDom(1280, 800, async (win, doc) => {
    const checkCase = async (label, mockRes, expectedChecked) => {
      const host = doc.createElement('div');
      doc.body.appendChild(host);
      const unmount = sigViewMod.mountOpsEmailSignatureView(host, {
        doc,
        window: win,
        actor: { email: 'sales2@timestravel.vn', name: 'Trần Thu Hà', staffId: 'NV_SALES2', staffRole: 'sales' },
        client: { getEmailSignature: async () => mockRes },
        onToast: () => {}
      });
      await new Promise((r) => setTimeout(r, 25));
      const chk = host.querySelector('[data-sig-field="enabled"]');
      assert.equal(chk.checked, expectedChecked, `Checkbox state mismatch for ${label}`);
      unmount();
      host.remove();
    };
    await checkCase('missing signature record', { ok: true, staffId: 'NV_SALES2', signature: null }, true);
    await checkCase('legacy disabled empty row', { ok: true, staffId: 'NV_SALES2', signature: { enabled: false, html: '' } }, true);
    await checkCase('explicit opt-out', { ok: true, staffId: 'NV_SALES2', signature: { enabled: false, explicitlyDisabled: true, html: '<b>Draft</b>' } }, false);
  });
  await runDomCheck();
});

// ============================================================================
// TC06: Item #7 — Default Hotel Booking Note Placement, Isolation & Dedup
// ============================================================================
test('v6.11.91 [TC06] Default hotel booking Note: exact line & position, hotel-only, zero leak to customer/reply/non-hotel, customNote dedup', async () => {
  const schema = await importEsm('functions', '_lib', 'opsSchema.js');
  const templates = await importEsm('functions', '_lib', 'opsEmailTemplates.js');
  const emailViewMod = await importEsm('src', 'views', 'ops', 'OpsEmailPreviewView.js');
  const EXPECTED_NOTE = '- Note: Nhờ khách sạn hỗ trợ chọn phòng sạch sẽ, view đẹp, tầng cao và xếp gần nhau. Khách sạn hỗ trợ check-in sớm khi có phòng trống.';
  const NOTE_TEXT = 'Nhờ khách sạn hỗ trợ chọn phòng sạch sẽ, view đẹp, tầng cao và xếp gần nhau. Khách sạn hỗ trợ check-in sớm khi có phòng trống.';

  // 1) Hotel draft: exact line right after check-in/check-out and strictly before closing sentence
  const hotelDraft = schema.buildBookingEmailPayload({
    order: { orderCode: 'TIMESBK7001', guestRepName: 'Nguyễn An' },
    item: {
      serviceType: 'hotel',
      supplierName: 'KOI Resort',
      checkIn: '2027-02-05',
      checkOut: '2027-02-07',
      nights: 2,
      adults: 2,
      roomLines: [{ roomName: 'Deluxe', qty: 1, nights: 2 }]
    }
  });
  const hLines = hotelDraft.bodyText.split('\n');
  const ciIdx = hLines.findIndex((l) => l.startsWith('- Ngày check in:'));
  const noteIdx = hLines.indexOf(EXPECTED_NOTE);
  const closeIdx = hLines.indexOf('Nhờ khách sạn kiểm tra và xác nhận sớm!');
  assert.ok(ciIdx >= 0, 'Must have check-in/out line');
  assert.equal(noteIdx, ciIdx + 1, 'Default hotel Note must sit immediately after check-in/out line');
  assert.ok(noteIdx < closeIdx, 'Default hotel Note must sit strictly before closing line');

  // 2) Non-hotel drafts must NOT include hotel Note
  for (const svc of ['tour', 'landtour', 'ticket', 'flight', 'car']) {
    const nonHotel = schema.buildBookingEmailPayload({
      order: { orderCode: 'TIMESBK7002', guestRepName: 'Nguyễn An' },
      item: { serviceType: svc, supplierName: 'Dịch vụ X', checkIn: '2027-02-05', checkOut: '2027-02-07', adults: 2 }
    });
    assert.equal(nonHotel.bodyText.includes(NOTE_TEXT), false, `serviceType=${svc} must NOT include hotel Note`);
  }

  // 3) Customer email & reply-to-supplier must NOT include hotel Note
  const custEmail = templates.buildCustomerConfirmationEmail({
    order: { orderCode: 'TIMESBK7001', guestRepName: 'Nguyễn An', totalReceivable: 3000000, pricingStatus: 'COMPLETE' },
    items: [{ itemId: 'i1', serviceType: 'hotel', supplierName: 'KOI Resort', supplierCodeRef: 'HCN123', checkIn: '2027-02-05', checkOut: '2027-02-07', nights: 2, adults: 2 }]
  });
  assert.equal(custEmail.bodyHtml.includes(NOTE_TEXT), false, 'Customer HTML email must NOT include hotel Note');
  assert.equal(custEmail.bodyText.includes(NOTE_TEXT), false, 'Customer plain text email must NOT include hotel Note');

  const { plat, callEmail } = await setupApiEnv({ withSalesSignature: true });
  plat.setDoc('ops_orders/TIMESBK7003', {
    orderCode: 'TIMESBK7003',
    dataEnv: 'pilot',
    status: 'draft_unsent',
    guestRepName: 'Lê Bình',
    salesEmail: 'sales1@timestravel.vn',
    createdByEmail: 'sales1@timestravel.vn',
    branchCode: 'HQ',
    checkIn: '2027-02-05',
    checkOut: '2027-02-07',
    itemIds: ['item_7003_1']
  });
  plat.setDoc('ops_order_items/item_7003_1', {
    itemId: 'item_7003_1',
    orderCode: 'TIMESBK7003',
    serviceType: 'hotel',
    supplierCode: 'KS_KOI',
    supplierName: 'KOI Resort',
    itemStatus: 'draft_unsent',
    checkIn: '2027-02-05',
    checkOut: '2027-02-07',
    nights: 2,
    adults: 2,
    roomLines: [{ roomName: 'Deluxe', qty: 1, nights: 2 }]
  });
  const sentBook = await callEmail({ action: 'send_item_email', orderCode: 'TIMESBK7003', itemId: 'item_7003_1', to: 'booking@koiresort.vn' });
  assert.equal(sentBook.status, 200);
  const sentReply = await callEmail({
    action: 'reply_supplier_thread',
    orderCode: 'TIMESBK7003',
    itemId: 'item_7003_1',
    to: 'booking@koiresort.vn',
    subject: 'Re: KOI Resort',
    body: 'Dear Team, nhờ khách sạn cập nhật giúp mã xác nhận nhé ạ.'
  });
  assert.equal(sentReply.status, 200);
  const replyHtml = extractDecodedHtmlFromMime(plat.gmailSent[1].mimeText);
  assert.equal(replyHtml.includes(NOTE_TEXT), false, 'Reply-to-supplier email must NOT get default hotel Note');

  // 4) Custom note + default hotel note both survive with no duplicate; duplicate input deduped
  const withCustom = schema.buildBookingEmailPayload({
    order: { orderCode: 'TIMESBK7001', guestRepName: 'Nguyễn An' },
    item: { serviceType: 'hotel', supplierName: 'KOI Resort', checkIn: '2027-02-05', checkOut: '2027-02-07', nights: 2, adults: 2 },
    customNote: 'Khách đến khoảng 16h00.'
  });
  assert.equal(withCustom.bodyText.split(NOTE_TEXT).length - 1, 1, 'Default hotel Note must appear once with customNote');
  assert.ok(withCustom.bodyText.includes('#Note\nKhách đến khoảng 16h00.'));

  const withDupCustom = schema.buildBookingEmailPayload({
    order: { orderCode: 'TIMESBK7001', guestRepName: 'Nguyễn An' },
    item: { serviceType: 'hotel', supplierName: 'KOI Resort', checkIn: '2027-02-05', checkOut: '2027-02-07', nights: 2, adults: 2 },
    customNote: NOTE_TEXT
  });
  assert.equal(withDupCustom.bodyText.split(NOTE_TEXT).length - 1, 1, 'Must NOT duplicate when customNote already contains default hotel Note');

  // 5) OpsEmailPreviewView fallback builder (empty bodyText) emits hotel Note for hotel and omits for tour;
  //    also verify customer tab does NOT show stale preview.salesSignatureHtml when cRes.hasSalesSignature === false
  await withDom(1280, 820, async (win, doc) => {
    const mkPreviewHost = async (serviceType, cResSig) => {
      const host = doc.createElement('div');
      doc.body.appendChild(host);
      const ctrl = emailViewMod.renderOpsEmailPreviewView(host, {
        doc,
        window: win,
        actor: { email: 'sales2@timestravel.vn', staffRole: 'sales', isSales: true },
        bootstrap: { config: { activeDataEnv: 'pilot', gmailSendMode: 'pilot_allowlist' } },
        onOpenOrderDetail: () => {},
        navigate: () => {},
        onToast: () => {},
        client: {
          previewBookingEmail: async () => ({
            ok: true,
            orderCode: 'TIMESBK7004',
            itemId: 'i1',
            to: 'booking@koiresort.vn',
            cc: [],
            subject: 'TEST',
            bodyText: '',
            hasSalesSignature: true,
            salesSignatureHtml: '<strong>StaleSig</strong>',
            item: { itemId: 'i1', serviceType, supplierName: 'KOI Resort', checkIn: '2027-02-05', checkOut: '2027-02-07', nights: 2, adults: 2 },
            order: { orderCode: 'TIMESBK7004', guestRepName: 'Khách Test', pricingStatus: 'COMPLETE', totalReceivable: 1000000 }
          }),
          getOrderDetail: async () => ({ ok: true, order: { orderCode: 'TIMESBK7004', guestRepName: 'Khách Test', pricingStatus: 'COMPLETE', totalReceivable: 1000000 }, items: [{ itemId: 'i1', serviceType }] }),
          previewCustomerEmail: async () => ({ ok: true, orderCode: 'TIMESBK7004', ...cResSig })
        }
      }, { orderCode: 'TIMESBK7004', itemId: 'i1' });
      await new Promise((r) => setTimeout(r, 40));
      const editorVal = host.querySelector('[data-email-field="bodyText"]')?.value || '';
      const custTabBtn = host.querySelector('[data-email-tab="customer"]');
      if (custTabBtn) {
        custTabBtn.click();
        await new Promise((r) => setTimeout(r, 40));
      }
      const custSigHtml = host.querySelector('[data-customer-sig-notice="true"]')?.innerHTML || '';
      if (ctrl && typeof ctrl.destroy === 'function') ctrl.destroy();
      host.remove();
      return { editorVal, custSigHtml };
    };

    const hotelFallback = await mkPreviewHost('hotel', { hasSalesSignature: false, salesSignatureHtml: '', salesSignatureImages: [] });
    assert.ok(hotelFallback.editorVal.includes('- Ngày check in: 05/02/2027 · Ngày check out: 07/02/2027'));
    assert.ok(hotelFallback.editorVal.includes(EXPECTED_NOTE));
    assert.ok(hotelFallback.editorVal.indexOf(EXPECTED_NOTE) < hotelFallback.editorVal.indexOf('Nhờ khách sạn kiểm tra và xác nhận sớm!'));
    assert.equal(hotelFallback.custSigHtml.includes('StaleSig'), false, 'Customer tab must NOT keep stale signature when cRes.hasSalesSignature === false');

    const tourFallback = await mkPreviewHost('tour', { hasSalesSignature: true, salesSignatureHtml: '<strong>FreshSig</strong>' });
    assert.equal(tourFallback.editorVal.includes(NOTE_TEXT), false, 'Fallback draft for tour must NOT include hotel Note');
    assert.ok(tourFallback.custSigHtml.includes('FreshSig'));
  })();
});

// ============================================================================
// TC04: Strict Hygiene Gate across all owned files
// ============================================================================
test('v6.11.89 [TC04] Strict Hygiene Gate: ZERO Unicode Emoji, ZERO External CDN, ZERO /functions/_lib/ browser import', () => {
  const ownedJsFiles = [
    'functions/_lib/opsTetEmailHeader.js',
    'functions/_lib/opsEmailTemplates.js',
    'functions/_lib/opsGmailAdapter.js',
    'functions/_lib/opsSchema.js',
    'functions/api/ops-email.js',
    'src/views/ops/OpsEmailPreviewView.js',
    'src/views/ops/OpsEmailSignatureView.js',
    'tests/v61189_t36_lan2_email_tet_header.test.cjs'
  ];
  for (const rel of ownedJsFiles) {
    const src = readRepo(rel);
    assert.equal(UNICODE_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }
  const browserSrc = readRepo('src/views/ops/OpsEmailPreviewView.js');
  assert.equal(/functions\/_lib\//i.test(browserSrc), false, 'Browser view must NEVER import from functions/_lib/');
});
