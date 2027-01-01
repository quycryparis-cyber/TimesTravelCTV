'use strict';

/**
 * Times Travel CTV v6.9 — Backend Verification Suite (Groups 4, 5, 6):
 *   1. CHOT Customer HTML Email Templates (16-CHOT & 17-CHOT) + Unconfirmed template + Scrubber
 *   2. Bank Account Parity (qrSvgEdge.js OFFICIAL_COMPANY_PAYMENT_ACCOUNT)
 *   3. Real multipart/mixed File Attachments + Fail-Closed Validation (opsGmailAdapter.js)
 *   4. reply_supplier_thread (Reply All + Mandatory 3 CC dedup + Exact thread/In-Reply-To/References + Attachments + confirmCode)
 *   5. CODE NCC Auto-Match (exact itemId, voucher/internal filter, empty -> auto-fill + 'Gợi ý',
 *      existing -> NEVER overwrite + pending suggestion, deterministic Sales bell ops_notifications)
 *   6. Customer Email Optional Internal CC (0 forced founder when unchecked) + CHOT HTML + QR amount verification + Attachments
 *   7. 5-Min GAS Watcher (scripts/gas_booking_thread_watcher.gs)
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');

const UNICODE_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}]/u;
const EXTERNAL_URL_IMG_RE = /<img[^>]+src=["']https?:\/\//i;
const CDN_RE = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;

const SHARED_RSA = (() => {
  const kid = 'kid-v61169-backend';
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
      updateTime: '2026-12-31T06:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v69-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), { status: 200 });
    }
    if (url.includes('gmail.googleapis.com/gmail/v1/users/me/messages/send')) {
      const body = JSON.parse(init.body || '{}');
      const idx = gmailSent.length + 1;
      const threadId = body.threadId || `gthr_${idx}`;
      gmailSent.push({
        raw: body.raw || '',
        threadId,
        mimeText: Buffer.from(body.raw || '', 'base64url').toString('utf8')
      });
      return new Response(JSON.stringify({ id: `gmsg_${idx}`, threadId }), { status: 200 });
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
      return new Response(JSON.stringify({ writeResults: (body.writes || []).map(() => ({ updateTime: '2026-12-31T06:00:00Z' })) }), { status: 200 });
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
    OPS_GAS_WEBHOOK_SECRET: 'v69-gas-webhook-secret'
  };

  return { docs, gmailSent, gmailThreadsById, setDoc, getDoc, listCol, fetcher, env };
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

async function setupApiEnv() {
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
      'ketoan.khach@example.com',
      'sales1@timestravel.vn',
      'founder@timestravel.vn',
      'agm.timestravel@gmail.com',
      'dieuhanh.timestravel@gmail.com'
    ]
  });

  plat.setDoc('portal_admins/sales1@timestravel.vn', {
    active: true,
    staffRole: 'sales',
    name: 'Nguyễn Lan',
    branch: 'HQ',
    staffId: 'NV010'
  });

  const encTok = await gmailAdapter.encryptSecretPayload(
    { refreshToken: 'rt_sales1', accessToken: 'at_sales1', expiresAt: Date.now() + 3600_000 },
    plat.env
  );
  plat.setDoc('ops_mail_credentials/sales1@timestravel.vn', {
    companyEmail: 'sales1@timestravel.vn',
    ownerLoginEmail: 'sales1@timestravel.vn',
    mailboxScope: 'personal',
    status: 'connected',
    active: true,
    verified: true,
    encryptedTokens: encTok
  });

  const salesJwt = await mintJwt(edgeAuth, { uid: 'u_s1', email: 'sales1@timestravel.vn', role: 'sales' });

  const callEmail = async (payload, jwt = salesJwt, headers = {}) => {
    const res = await emailMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-email', jwt, payload, headers),
      env: plat.env,
      fetcher: plat.fetcher
    });
    return { status: res.status, body: await res.json() };
  };

  return { plat, emailMod, gmailAdapter, callEmail, salesJwt };
}

const SAMPLE_PDF_B64 = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF').toString('base64');
const SAMPLE_PNG_B64 = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89
]).toString('base64');

// ============================================================================
// TC01: CHOT HTML Templates (16-CHOT & 17-CHOT), Unconfirmed Order, Scrubber & Bank Parity
// ============================================================================
test('v6.9 [1/6] CHOT HTML Templates (16-CHOT & 17-CHOT), Bank Parity, Forbidden Scrubber, & Unconfirmed Order Guard', async () => {
  const tplMod = await importEsm('functions', '_lib', 'opsEmailTemplates.js');
  const qrEdge = await importEsm('functions', '_lib', 'qrSvgEdge.js');

  // 1) Bank Account Parity in qrSvgEdge.js
  assert.equal(qrEdge.OFFICIAL_COMPANY_PAYMENT_ACCOUNT.bankName, 'MB Bank – Chi nhánh Việt Trì');
  assert.equal(qrEdge.OFFICIAL_COMPANY_PAYMENT_ACCOUNT.accountName, 'CTY TNHH TIMES TRAVEL VIET NAM');
  assert.equal(qrEdge.OFFICIAL_COMPANY_PAYMENT_ACCOUNT.accountNo, '9991995119999');
  assert.equal(qrEdge.OFFICIAL_COMPANY_PAYMENT_ACCOUNT.accountNumber, '9991995119999');

  const sampleOrder = {
    orderCode: 'TIMESBK3826',
    guestRepName: 'Nguyễn Văn A - 0912345678',
    accountingNote: 'Lợi nhuận nội bộ 500k, UNC_9911'
  };
  const sampleItem = {
    itemId: 'item_koi_1',
    supplierName: 'KOI Resort & Residence Đà Nẵng',
    supplierCodeRef: 'HCN12345',
    checkIn: '2027-01-02',
    checkOut: '2027-01-04',
    nights: 2,
    adults: 2,
    children: 1,
    childAgesText: '8 tuổi',
    entitlements: 'Ăn sáng',
    checkInTime: '14:00',
    checkOutTime: '12:00',
    specialRequest: 'Yêu cầu phòng tầng cao đang chờ khách sạn xác nhận.\nGiá NET: 1.500.000đ\nSĐT: 0987654321',
    roomLines: [{ roomName: 'Deluxe Studio', qty: 1, bedType: 'Double', hasExtraBed: false }]
  };

  // 2) Template 1: 16-CHOT (Xác nhận đặt phòng)
  const t1 = tplMod.buildCustomerConfirmationEmail({
    order: sampleOrder,
    targetItem: sampleItem,
    includePayment: false,
    destination: 'Đà Nẵng'
  });
  assert.equal(t1.templateType, '16-CHOT');
  assert.equal(t1.hasConfirmedCode, true);
  assert.equal(t1.paymentIncluded, false);
  assert.ok(t1.bodyHtml.includes('max-width:640px'), 'Must center within max-width 640px');
  assert.ok(t1.bodyHtml.includes('@media only screen and (max-width:600px)'), 'Must include mobile responsive wrapping rules');
  assert.ok(t1.bodyHtml.includes('bgcolor="#7B1326"'), 'Approved ruby Tet email header #7B1326 (CHOT 14:23)');
  assert.ok(t1.bodyHtml.includes('cid:timestravel-tet-mai-2027'), 'Approved golden apricot inline CID');
  assert.ok(t1.bodyHtml.includes('CHÀO XUÂN ĐINH MÙI · 2027'));
  assert.ok(t1.bodyHtml.includes('TIMES TRAVEL'));
  assert.ok(t1.bodyHtml.includes('timestravel.vn'));
  assert.ok(t1.bodyHtml.includes('Xác nhận đặt phòng'));
  assert.ok(t1.bodyHtml.includes('#134E3A'));
  assert.ok(t1.bodyHtml.includes('#174A3B'));
  assert.ok(t1.bodyHtml.includes('Mã xác nhận phòng'));
  assert.ok(t1.bodyHtml.includes('HCN12345'));
  assert.ok(t1.bodyHtml.includes('✓ Đã xác nhận'));
  assert.ok(t1.bodyHtml.includes('#EEF6F2'));
  assert.ok(t1.bodyHtml.includes('02/01/2027'));
  assert.ok(t1.bodyHtml.includes('Thứ Bảy'));
  assert.ok(t1.bodyHtml.includes('2 đêm'));
  assert.ok(t1.bodyHtml.includes('⟶'));
  assert.ok(t1.bodyHtml.includes('04/01/2027'));
  assert.ok(t1.bodyHtml.includes('Thứ Hai'));
  assert.ok(t1.bodyHtml.includes('Nguyễn Văn A'));
  assert.ok(t1.bodyHtml.includes('1 phòng Deluxe Studio'));
  assert.ok(t1.bodyHtml.includes('Giường đôi (Double)'));
  assert.ok(t1.bodyHtml.includes('2 người lớn · 1 trẻ em (8 tuổi)'));
  assert.ok(t1.bodyHtml.includes('Ăn sáng'));
  assert.ok(t1.bodyHtml.includes('Giờ nhận / trả phòng'));
  assert.ok(t1.bodyHtml.includes('background:#FEF9EC'));
  assert.ok(t1.bodyHtml.includes('border-left:3px solid #D97706'));
  assert.ok(t1.bodyHtml.includes('Yêu cầu phòng tầng cao'));
  assert.ok(t1.bodyHtml.includes('Đội ngũ Times Travel'));
  assert.equal(t1.bodyHtml.includes('Đề nghị thanh toán'), false, 'Template 1 must not include payment block');
  // 0 phone / NET / UNC / accountingNote leaks
  assert.equal(t1.bodyHtml.includes('0912345678'), false, 'Guest phone MUST be stripped');
  assert.equal(t1.bodyHtml.includes('0987654321'), false, 'Special request phone MUST be stripped');
  assert.equal(t1.bodyHtml.includes('Giá NET'), false, 'NET line MUST be stripped');
  assert.equal(t1.bodyHtml.includes('UNC_9911'), false, 'UNC MUST be stripped');
  assert.equal(UNICODE_EMOJI_RE.test(t1.bodyHtml), false, 'Zero Unicode emoji');
  assert.equal(EXTERNAL_URL_IMG_RE.test(t1.bodyHtml), false, 'Zero external images');
  assert.equal(CDN_RE.test(t1.bodyHtml), false, 'Zero external CDNs');

  // 3) Template 2: 17-CHOT (Xác nhận đặt phòng & yêu cầu thanh toán)
  const t2 = tplMod.buildCustomerConfirmationEmail({
    order: sampleOrder,
    targetItem: sampleItem,
    includePayment: true,
    requestedAmount: 46000,
    includeQr: true,
    qrVerified: true,
    qrCid: 'tt-payment-qr@timestravel.vn'
  });
  assert.equal(t2.templateType, '17-CHOT');
  assert.equal(t2.paymentIncluded, true);
  assert.equal(t2.qrIncluded, true);
  assert.ok(t2.bodyHtml.includes('Đề nghị thanh toán'));
  assert.ok(t2.bodyHtml.includes('46.000 đ'));
  assert.ok(t2.bodyHtml.includes('MB Bank · Chi nhánh Việt Trì'));
  assert.ok(t2.bodyHtml.includes('9991995119999'));
  assert.ok(t2.bodyHtml.includes('CTY TNHH TIMES TRAVEL VIET NAM'));
  assert.ok(t2.bodyHtml.includes('TIMESBK3826'));
  assert.ok(t2.bodyHtml.includes('cid:tt-payment-qr@timestravel.vn'));

  // Without verified QR -> MUST NOT render cid img
  const t2NoQr = tplMod.buildCustomerConfirmationEmail({
    order: sampleOrder,
    targetItem: sampleItem,
    includePayment: true,
    requestedAmount: 46000,
    includeQr: true,
    qrVerified: false,
    qrCid: 'tt-payment-qr@timestravel.vn'
  });
  assert.equal(t2NoQr.qrIncluded, false);
  assert.equal(t2NoQr.bodyHtml.includes('cid:tt-payment-qr@timestravel.vn'), false);

  // 4) Unconfirmed order (NO supplierCodeRef) -> NEVER claims '✓ Đã xác nhận'
  const tUnconfirmed = tplMod.buildCustomerConfirmationEmail({
    order: { orderCode: 'TIMESBK3827', guestRepName: 'Trần Thị B' },
    targetItem: { ...sampleItem, supplierCodeRef: '' },
    includePayment: false
  });
  assert.equal(tUnconfirmed.hasConfirmedCode, false);
  assert.equal(tUnconfirmed.bodyHtml.includes('✓ Đã xác nhận'), false, 'Uncoded order MUST NEVER claim ✓ Đã xác nhận');
  assert.equal(tUnconfirmed.bodyHtml.includes('Xác nhận đặt phòng'), false, 'Uncoded order MUST NOT use confirmed headline');
  assert.ok(tUnconfirmed.bodyHtml.includes('Thông tin đặt phòng'));
  assert.ok(tUnconfirmed.bodyHtml.includes('Đang chờ xác nhận'));

  // 5) Scrubber standalone checks
  const dirtyText = [
    'Khách: Nguyễn Văn A (SĐT: +84 912.345.678)',
    'Hotline khách: 0901234567',
    '- Giá NET: 2.000.000đ',
    '- Lợi nhuận: 500.000đ',
    '- Hoa hồng sales: 150.000đ',
    '- UNC: đã chuyển PT0012 / PC0088 / DNC0045',
    '- Áp dụng voucher số: VC9911',
    'Chuyển khoản MB Bank STK 9991995119999 số tiền 3.900.000 đ'
  ].join('\n');
  const scrubbed = tplMod.scrubCustomerEmailForbiddenContent(dirtyText);
  assert.equal(scrubbed.includes('912.345.678'), false);
  assert.equal(scrubbed.includes('0901234567'), false);
  assert.equal(scrubbed.includes('Giá NET'), false);
  assert.equal(scrubbed.includes('Lợi nhuận'), false);
  assert.equal(scrubbed.includes('Hoa hồng'), false);
  assert.equal(scrubbed.includes('UNC'), false);
  assert.equal(scrubbed.includes('voucher'), false);
  assert.ok(scrubbed.includes('9991995119999'), 'Official 13-digit company STK must be preserved');
  assert.ok(scrubbed.includes('3.900.000 đ'), 'VND sell amount must be preserved');
});

// ============================================================================
// TC02: opsGmailAdapter.js — Real multipart/mixed Attachments + Fail-Closed Errors + Optional Founder CC
// ============================================================================
test('v6.9 [2/6] opsGmailAdapter: multipart/mixed attachments preserving multipart/alternative + multipart/related CID & fail-closed validation', async () => {
  const gmailAdapter = await importEsm('functions', '_lib', 'opsGmailAdapter.js');

  // 1) Valid multipart/mixed wrapping multipart/alternative + multipart/related inline QR CID + PDF & PNG attachments
  const built = gmailAdapter.buildRfc2822RawEmail({
    from: 'sales1@timestravel.vn',
    to: 'khach@example.com',
    cc: [],
    subject: 'Xác nhận đặt phòng HCN12345',
    bodyText: 'Xác nhận phòng',
    bodyHtml: '<p>Xác nhận phòng <img src="cid:tt-payment-qr@timestravel.vn"></p>',
    inlineImages: [{
      cid: 'tt-payment-qr@timestravel.vn',
      mimeType: 'image/png',
      bytesBase64: SAMPLE_PNG_B64,
      filename: 'vietqr.png'
    }],
    attachments: [
      { filename: 'Xac_nhan_phong.pdf', mimeType: 'application/pdf', base64: SAMPLE_PDF_B64 },
      { filename: 'so_do_phong.png', mimeType: 'image/png', base64: SAMPLE_PNG_B64 }
    ],
    enforceFounderCc: false
  });

  assert.equal(built.attachmentCount, 2);
  assert.equal(built.inlineImageCount, 1);
  assert.deepEqual(built.cc, [], 'enforceFounderCc:false MUST NOT force founder@timestravel.vn');
  assert.equal(/^Cc:/mi.test(built.mimeText), false, 'Empty CC with enforceFounderCc:false omits Cc header');
  assert.match(built.mimeText, /^Content-Type: multipart\/mixed;/m);
  assert.ok(built.mimeText.includes('multipart/alternative;'));
  assert.ok(built.mimeText.includes('multipart/related; type="text/html"'));
  assert.ok(built.mimeText.includes('Content-ID: <tt-payment-qr@timestravel.vn>'));
  assert.ok(built.mimeText.includes('Content-Disposition: attachment; filename="Xac_nhan_phong.pdf"'));
  assert.ok(built.mimeText.includes('Content-Type: application/pdf;'));
  assert.ok(built.mimeText.includes('Content-Disposition: attachment; filename="so_do_phong.png"'));

  // 2) Fail-closed rejections on invalid attachments
  assert.throws(
    () => gmailAdapter.validateEmailAttachments([{ filename: 'malware.exe', mimeType: 'application/pdf', base64: SAMPLE_PDF_B64 }]),
    (err) => err.code === 'UNSUPPORTED_ATTACHMENT_MIME' && err.status === 400
  );
  assert.throws(
    () => gmailAdapter.validateEmailAttachments([{ filename: 'xss.svg', mimeType: 'image/svg+xml', base64: SAMPLE_PNG_B64 }]),
    (err) => err.code === 'UNSUPPORTED_ATTACHMENT_MIME' && err.status === 400
  );
  assert.throws(
    () => gmailAdapter.validateEmailAttachments([{ filename: 'bad_b64.pdf', mimeType: 'application/pdf', base64: '!!!not-valid-b64!!!' }]),
    (err) => err.code === 'INVALID_ATTACHMENT_DATA' && err.status === 400
  );
  assert.throws(
    () => gmailAdapter.validateEmailAttachments([{ filename: 'noext', mimeType: 'application/pdf', base64: SAMPLE_PDF_B64 }]),
    (err) => err.code === 'INVALID_ATTACHMENT_FILENAME' && err.status === 400
  );
  // > 5MB per file rejected
  const over5MbB64 = Buffer.alloc(5 * 1024 * 1024 + 64, 0x41).toString('base64');
  assert.throws(
    () => gmailAdapter.validateEmailAttachments([{ filename: 'huge.pdf', mimeType: 'application/pdf', base64: over5MbB64 }]),
    (err) => err.code === 'ATTACHMENT_TOO_LARGE' && err.status === 400
  );
  // > 15MB total across 4 files of 4MB each rejected
  const fourMbB64 = Buffer.alloc(4 * 1024 * 1024, 0x42).toString('base64');
  assert.throws(
    () => gmailAdapter.validateEmailAttachments([
      { filename: 'f1.pdf', mimeType: 'application/pdf', base64: fourMbB64 },
      { filename: 'f2.pdf', mimeType: 'application/pdf', base64: fourMbB64 },
      { filename: 'f3.pdf', mimeType: 'application/pdf', base64: fourMbB64 },
      { filename: 'f4.pdf', mimeType: 'application/pdf', base64: fourMbB64 }
    ]),
    (err) => err.code === 'ATTACHMENTS_TOTAL_TOO_LARGE' && err.status === 400
  );
});

// ============================================================================
// TC03: send_item_email + reply_supplier_thread (Reply All + Mandatory 3 CC + Attachments + confirmCode)
// ============================================================================
test('v6.9 [3/6] ops-email: send_item_email saves salesEmail/serviceItemId/attachments & reply_supplier_thread enforces Reply All + Mandatory 3 CC + confirmCode', async () => {
  const { plat, callEmail } = await setupApiEnv();

  plat.setDoc('ops_orders/TIMESBK6901', {
    orderCode: 'TIMESBK6901',
    dataEnv: 'pilot',
    status: 'draft_unsent',
    guestRepName: 'Nguyễn Văn A',
    salesEmail: 'sales1@timestravel.vn',
    createdByEmail: 'sales1@timestravel.vn',
    branchCode: 'HQ',
    checkIn: '2027-01-02',
    checkOut: '2027-01-04',
    itemIds: ['item_6901_1']
  });
  plat.setDoc('ops_order_items/item_6901_1', {
    itemId: 'item_6901_1',
    orderCode: 'TIMESBK6901',
    serviceType: 'hotel',
    supplierCode: 'KS_KOI',
    supplierName: 'KOI Resort & Residence Đà Nẵng',
    itemStatus: 'draft_unsent',
    checkIn: '2027-01-02',
    checkOut: '2027-01-04',
    nights: 2,
    adults: 2,
    roomLines: [{ roomName: 'Deluxe Studio', qty: 1, nights: 2, bedType: 'Double' }]
  });

  // 1) Bad attachment on send_item_email -> 400 fail-closed (0 Gmail sent)
  const badSend = await callEmail({
    action: 'send_item_email',
    orderCode: 'TIMESBK6901',
    itemId: 'item_6901_1',
    to: 'booking@koiresort.vn',
    attachments: [{ filename: 'virus.exe', mimeType: 'application/octet-stream', base64: SAMPLE_PDF_B64 }]
  });
  assert.equal(badSend.status, 400);
  assert.equal(plat.gmailSent.length, 0);

  // 2) Valid send_item_email with attachment -> saves salesEmail, serviceItemId, gmailThreadId, lastRfcMessageId, references
  const sentItem = await callEmail({
    action: 'send_item_email',
    orderCode: 'TIMESBK6901',
    itemId: 'item_6901_1',
    to: 'booking@koiresort.vn',
    cc: ['rsvn@koiresort.vn'],
    attachments: [{ filename: 'booking_sheet.pdf', mimeType: 'application/pdf', base64: SAMPLE_PDF_B64 }]
  });
  assert.equal(sentItem.status, 200);
  assert.equal(sentItem.body.sent, true);
  assert.equal(sentItem.body.attachmentCount, 1);
  assert.equal(sentItem.body.serviceItemId, 'item_6901_1');
  assert.equal(sentItem.body.salesEmail, 'sales1@timestravel.vn');

  const threadDoc = plat.getDoc(`ops_email_threads/${sentItem.body.threadDocId}`);
  assert.ok(threadDoc);
  assert.equal(threadDoc.salesEmail, 'sales1@timestravel.vn');
  assert.equal(threadDoc.serviceItemId, 'item_6901_1');
  assert.equal(threadDoc.itemId, 'item_6901_1');
  assert.ok(threadDoc.gmailThreadId);
  assert.ok(threadDoc.lastRfcMessageId);
  assert.ok(threadDoc.references);

  // Verify watch index doc also stores salesEmail & serviceItemId
  const watchDocs = plat.listCol('ops_lookup_index').filter((d) => d.data.kind === 'booking_thread_watch');
  assert.equal(watchDocs.length, 1);
  assert.equal(watchDocs[0].data.salesEmail, 'sales1@timestravel.vn');
  assert.equal(watchDocs[0].data.serviceItemId, 'item_6901_1');
  assert.equal(watchDocs[0].data.gmailThreadId, threadDoc.gmailThreadId);

  // 3) reply_supplier_thread: Reply All in exact Gmail threadId + In-Reply-To + References + mandatory 3 CC dedup + attachment + confirmCode
  const replyRes = await callEmail({
    action: 'reply_supplier_thread',
    orderCode: 'TIMESBK6901',
    itemId: 'item_6901_1',
    to: 'booking@koiresort.vn',
    cc: ['rsvn@koiresort.vn', 'rsvn@koiresort.vn', 'founder@timestravel.vn'], // intentionally omits agm & dieuhanh + duplicates rsvn
    subject: 'Re: TIMES TRAVEL | TIMESBK6901 | KOI RESORT',
    body: 'Em cảm ơn khách sạn đã xác nhận mã HCN99988, nhờ ưu tiên tầng cao giúp khách ạ.',
    attachments: [{ filename: 'yeu_cau_them.png', mimeType: 'image/png', base64: SAMPLE_PNG_B64 }],
    confirmCode: 'HCN99988'
  });
  assert.equal(replyRes.status, 200);
  assert.equal(replyRes.body.sent, true);
  assert.equal(replyRes.body.gmailThreadId, threadDoc.gmailThreadId, 'Must reply in EXACT Gmail threadId');
  assert.equal(replyRes.body.senderCompanyEmail, 'sales1@timestravel.vn');
  assert.equal(replyRes.body.attachmentCount, 1);
  assert.equal(replyRes.body.codeConfirmed, true);
  assert.equal(replyRes.body.supplierCodeRef, 'HCN99988');

  // Mandatory 3 CC enforced & deduped alongside NCC CC
  assert.ok(replyRes.body.cc.includes('founder@timestravel.vn'));
  assert.ok(replyRes.body.cc.includes('agm.timestravel@gmail.com'));
  assert.ok(replyRes.body.cc.includes('dieuhanh.timestravel@gmail.com'));
  assert.ok(replyRes.body.cc.includes('rsvn@koiresort.vn'));
  assert.equal(replyRes.body.cc.length, new Set(replyRes.body.cc).size, 'CC list must be deduplicated');

  // Verify raw Gmail MIME sent for reply_supplier_thread
  const replyGmailCall = plat.gmailSent[1];
  assert.equal(replyGmailCall.threadId, threadDoc.gmailThreadId);
  assert.ok(replyGmailCall.mimeText.includes(`In-Reply-To: ${threadDoc.lastRfcMessageId}`));
  assert.ok(replyGmailCall.mimeText.includes('References:'));
  assert.ok(replyGmailCall.mimeText.includes('multipart/mixed'));
  assert.ok(replyGmailCall.mimeText.includes('filename="yeu_cau_them.png"'));

  // Verify item confirmed in Firestore
  const confirmedItem = plat.getDoc('ops_order_items/item_6901_1');
  assert.equal(confirmedItem.supplierCodeRef, 'HCN99988');
  assert.equal(confirmedItem.codeConfirmedBySales, true);
  assert.equal(confirmedItem.codeSuggestionBadge, '');

  // 4) reply_supplier_thread rejects invalid attachment fail-closed
  const badReply = await callEmail({
    action: 'reply_supplier_thread',
    orderCode: 'TIMESBK6901',
    itemId: 'item_6901_1',
    body: 'Test bad file',
    attachments: [{ filename: 'script.js', mimeType: 'text/javascript', base64: SAMPLE_PDF_B64 }]
  });
  assert.equal(badReply.status, 400);
});

// ============================================================================
// TC04: CODE Auto-Fill + 'Gợi ý' + Voucher Filter + No-Overwrite + Multi-Service + Sales Bell Alert
// ============================================================================
test('v6.9 [4/6] CODE NCC Auto-Match: voucher filtering, empty auto-fill with Gợi ý + Sales bell alert, NEVER overwrites existing CODE', async () => {
  const { plat, callEmail } = await setupApiEnv();

  // Multi-service order: item_1 (empty CODE), item_2 (already has MANUAL555), item_3 (unrelated sibling)
  plat.setDoc('ops_orders/TIMESBK6902', {
    orderCode: 'TIMESBK6902',
    dataEnv: 'pilot',
    status: 'waiting_supplier',
    guestRepName: 'Lê Minh Khôi',
    salesEmail: 'sales1@timestravel.vn',
    createdByEmail: 'sales1@timestravel.vn',
    branchCode: 'HQ',
    itemIds: ['item_6902_1', 'item_6902_2', 'item_6902_3']
  });
  plat.setDoc('ops_order_items/item_6902_1', {
    itemId: 'item_6902_1',
    orderCode: 'TIMESBK6902',
    serviceType: 'hotel',
    supplierCode: 'KS_KOI',
    supplierName: 'KOI Resort & Residence Đà Nẵng',
    itemStatus: 'waiting_supplier',
    checkIn: '2027-02-10',
    checkOut: '2027-02-12',
    nights: 2,
    supplierCodeRef: '',
    supplierVouchers: [{ code: 'VC88990' }]
  });
  plat.setDoc('ops_order_items/item_6902_2', {
    itemId: 'item_6902_2',
    orderCode: 'TIMESBK6902',
    serviceType: 'hotel',
    supplierCode: 'KS_FURAMA',
    supplierName: 'Furama Resort Đà Nẵng',
    itemStatus: 'confirmed',
    checkIn: '2027-02-12',
    checkOut: '2027-02-14',
    nights: 2,
    supplierCodeRef: 'MANUAL555',
    codeSource: 'manual'
  });
  plat.setDoc('ops_order_items/item_6902_3', {
    itemId: 'item_6902_3',
    orderCode: 'TIMESBK6902',
    serviceType: 'hotel',
    supplierCode: 'KS_OTHER',
    supplierName: 'Other Hotel',
    itemStatus: 'waiting_supplier',
    supplierCodeRef: ''
  });

  // Threads for item_1 (empty CODE) and item_2 (existing CODE)
  plat.setDoc('ops_email_threads/TIMESBK6902_item_6902_1', {
    threadDocId: 'TIMESBK6902_item_6902_1',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK6902',
    itemId: 'item_6902_1',
    serviceItemId: 'item_6902_1',
    salesEmail: 'sales1@timestravel.vn',
    supplierCode: 'KS_KOI',
    supplierName: 'KOI Resort & Residence Đà Nẵng',
    gmailThreadId: 'gthr_6902_1',
    senderCompanyEmail: 'sales1@timestravel.vn',
    actualActorLoginEmail: 'sales1@timestravel.vn'
  });
  plat.setDoc('ops_email_threads/TIMESBK6902_item_6902_2', {
    threadDocId: 'TIMESBK6902_item_6902_2',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK6902',
    itemId: 'item_6902_2',
    serviceItemId: 'item_6902_2',
    salesEmail: 'sales1@timestravel.vn',
    supplierCode: 'KS_FURAMA',
    supplierName: 'Furama Resort Đà Nẵng',
    gmailThreadId: 'gthr_6902_2',
    senderCompanyEmail: 'sales1@timestravel.vn',
    actualActorLoginEmail: 'sales1@timestravel.vn'
  });

  const b64u = (str) => Buffer.from(str, 'utf8').toString('base64url');
  // Inbound reply for item_1 contains voucher/internal decoys (PT0012, PC0088, DNC0099, VOUCHER-123, VC88990, TIMESBK6902) + real CODE HCN77889
  plat.gmailThreadsById.set('gthr_6902_1', {
    id: 'gthr_6902_1',
    messages: [{
      id: 'in_msg_1',
      threadId: 'gthr_6902_1',
      internalDate: String(Date.now()),
      snippet: 'Xác nhận mã HCN77889',
      payload: {
        mimeType: 'text/plain',
        headers: [
          { name: 'From', value: 'booking@koiresort.vn' },
          { name: 'Subject', value: 'Re: TIMES TRAVEL | TIMESBK6902 | KOI RESORT' },
          { name: 'Message-ID', value: '<ncc-reply-1@koiresort.vn>' }
        ],
        body: {
          data: b64u([
            'Dear Times Travel,',
            'Cảm ơn booking TIMESBK6902 (Check-in: 10/02/2027).',
            'Áp dụng phiếu PT0012 / PC0088 / DNC0099 / VOUCHER-123 / VC88990.',
            'Mã xác nhận: HCN77889',
            'Trân trọng.'
          ].join('\n'))
        }
      }
    }]
  });

  // Inbound reply for item_2 has a DIFFERENT CODE (FUR99001) while item_2 already has MANUAL555
  plat.gmailThreadsById.set('gthr_6902_2', {
    id: 'gthr_6902_2',
    messages: [{
      id: 'in_msg_2',
      threadId: 'gthr_6902_2',
      internalDate: String(Date.now()),
      snippet: 'Confirmation Code: FUR99001',
      payload: {
        mimeType: 'text/plain',
        headers: [
          { name: 'From', value: 'rsvn@furama.vn' },
          { name: 'Subject', value: 'Re: TIMES TRAVEL | TIMESBK6902 | FURAMA' },
          { name: 'Message-ID', value: '<ncc-reply-2@furama.vn>' }
        ],
        body: {
          data: b64u('Dear Team,\nConfirmation Number: FUR99001\nBest regards.')
        }
      }
    }]
  });

  const syncRes = await callEmail({
    action: 'sync_supplier_replies',
    orderCode: 'TIMESBK6902'
  });
  assert.equal(syncRes.status, 200);
  assert.equal(syncRes.body.scannedCount, 2);

  // Check item_1: auto-filled HCN77889 with supplierCodeSource='email_suggested', codeSuggestionBadge='Gợi ý', decoys filtered
  const item1After = plat.getDoc('ops_order_items/item_6902_1');
  assert.equal(item1After.supplierCodeRef, 'HCN77889', 'Empty CODE must auto-fill so Excel exports immediately');
  assert.equal(item1After.suggestedSupplierCode, 'HCN77889');
  assert.equal(item1After.supplierCodeSource, 'email_suggested');
  assert.equal(item1After.codeSuggestionBadge, 'Gợi ý');
  assert.equal(item1After.itemStatus, 'confirmed');

  // Check sibling item_3 untouched
  const item3After = plat.getDoc('ops_order_items/item_6902_3');
  assert.equal(item3After.supplierCodeRef, '');

  // Check item_2: existing MANUAL555 NEVER overwritten, FUR99001 stored only as pending suggestion
  const item2After = plat.getDoc('ops_order_items/item_6902_2');
  assert.equal(item2After.supplierCodeRef, 'MANUAL555', 'Existing CODE MUST NEVER be overwritten');
  assert.equal(item2After.suggestedSupplierCode, 'FUR99001');
  assert.equal(item2After.codeSuggestionPending, true);

  // Check Sales Bell Alerts in ops_notifications
  const notifs = plat.listCol('ops_notifications').map((n) => n.data);
  const bell1 = notifs.find((n) => n.kind === 'code_verification' && n.itemId === 'item_6902_1');
  assert.ok(bell1, 'Must write deterministic Sales bell notification for auto-filled CODE');
  assert.equal(bell1.orderCode, 'TIMESBK6902');
  assert.equal(bell1.suggestedCode, 'HCN77889');
  assert.equal(bell1.targetEmail, 'sales1@timestravel.vn');
  assert.ok(bell1.linkUrl.includes('TIMESBK6902'));

  const bell2 = notifs.find((n) => n.kind === 'code_verification' && n.itemId === 'item_6902_2');
  assert.ok(bell2, 'Must write deterministic Sales bell notification for pending different CODE suggestion');
  assert.equal(bell2.suggestedCode, 'FUR99001');
  assert.equal(bell2.targetEmail, 'sales1@timestravel.vn');
});

// ============================================================================
// TC05: Customer Email Optional Internal CC (0 forced founder) + CHOT HTML + QR Amount Verification + Attachments
// ============================================================================
test('v6.9 [5/6] send_customer_email: optional internal CC (0 forced founder when unchecked), CHOT HTML, QR amount mismatch rejected, real attachments', async () => {
  const { plat, callEmail } = await setupApiEnv();

  plat.setDoc('ops_orders/TIMESBK6903', {
    orderCode: 'TIMESBK6903',
    dataEnv: 'pilot',
    status: 'confirmed',
    pricingStatus: 'COMPLETE',
    totalReceivable: 3900000,
    actualReceived: 0,
    remainingReceivable: 3900000,
    guestRepName: 'Nguyễn Văn A - 0912345678',
    customerEmail: 'khach@example.com',
    salesEmail: 'sales1@timestravel.vn',
    createdByEmail: 'sales1@timestravel.vn',
    accountingNote: 'Lãi ròng 600k, UNC nội bộ',
    itemIds: ['item_6903_1']
  });
  plat.setDoc('ops_order_items/item_6903_1', {
    itemId: 'item_6903_1',
    orderCode: 'TIMESBK6903',
    serviceType: 'hotel',
    supplierName: 'KOI Resort & Residence Đà Nẵng',
    supplierCodeRef: 'HCN55511',
    itemStatus: 'confirmed',
    checkIn: '2027-01-02',
    checkOut: '2027-01-04',
    nights: 2,
    adults: 2,
    roomLines: [{ roomName: 'Deluxe Studio', qty: 1, nights: 2, bedType: 'Double' }]
  });

  // 1) QR amount mismatch with requestedAmount -> 400 QR_AMOUNT_MISMATCH (fail-closed)
  const mismatchRes = await callEmail({
    action: 'send_customer_email',
    orderCode: 'TIMESBK6903',
    to: 'khach@example.com',
    includePayment: true,
    requestedAmount: 2000000,
    includeQr: true,
    qrAmount: 3900000,
    selectedInternalCc: []
  });
  assert.equal(mismatchRes.status, 400);
  assert.equal(mismatchRes.body.error, 'QR_AMOUNT_MISMATCH');
  assert.equal(plat.gmailSent.length, 0);

  // 2) Send customer email with ALL 3 internal CCs unchecked (selectedInternalCc: [], cc: []) -> 0 forced founder@timestravel.vn!
  const noCcSend = await callEmail({
    action: 'send_customer_email',
    orderCode: 'TIMESBK6903',
    to: 'khach@example.com',
    selectedInternalCc: [],
    cc: [],
    includePayment: true,
    requestedAmount: 1500000,
    includeQr: true,
    qrAmount: 1500000,
    attachments: [{ filename: 'Xac_nhan_dat_phong.pdf', mimeType: 'application/pdf', base64: SAMPLE_PDF_B64 }]
  });
  assert.equal(noCcSend.status, 200);
  assert.equal(noCcSend.body.sent, true);
  assert.deepEqual(noCcSend.body.cc, [], 'MUST NOT force founder@timestravel.vn when user unchecked all 3 internal CCs');
  assert.equal(noCcSend.body.templateType, '17-CHOT');
  assert.equal(noCcSend.body.attachmentCount, 1);
  assert.equal(noCcSend.body.inlineImageCount, 2, '1 VietQR CID + 1 Tet apricot header CID');
  assert.equal(noCcSend.body.itemStatusMutated, false);

  // Inspect raw Gmail MIME
  const rawMime1 = plat.gmailSent[0].mimeText;
  assert.equal(/^Cc:/mi.test(rawMime1), false, 'Sent MIME must have NO Cc header when no CC selected');
  assert.equal(rawMime1.includes('founder@timestravel.vn'), false);
  assert.match(rawMime1, /^Content-Type: multipart\/mixed;/m);
  assert.ok(rawMime1.includes('multipart/alternative;'));
  assert.ok(rawMime1.includes('multipart/related; type="text/html"'));
  assert.ok(rawMime1.includes('Content-ID: <tt-payment-qr@timestravel.vn>'));
  assert.ok(rawMime1.includes('filename="Xac_nhan_dat_phong.pdf"'));
  // HTML body contains CHOT payment details & zero phone/accounting leaks
  assert.ok(noCcSend.body.bodyHtml.includes('9991995119999'));
  assert.ok(noCcSend.body.bodyHtml.includes('CTY TNHH TIMES TRAVEL VIET NAM'));
  assert.ok(noCcSend.body.bodyHtml.includes('1.500.000 đ'));
  assert.equal(noCcSend.body.bodyHtml.includes('0912345678'), false);
  assert.equal(noCcSend.body.bodyHtml.includes('Lãi ròng 600k'), false);

  // 3) Send customer email with selectedInternalCc + custom cc -> honors exact selection
  const withCcSend = await callEmail({
    action: 'send_customer_email',
    orderCode: 'TIMESBK6903',
    to: 'khach@example.com',
    selectedInternalCc: ['founder@timestravel.vn', 'agm.timestravel@gmail.com'],
    cc: ['ketoan.khach@example.com'],
    includePayment: false,
    includeQr: false
  });
  assert.equal(withCcSend.status, 200);
  assert.deepEqual(
    withCcSend.body.cc.sort(),
    ['agm.timestravel@gmail.com', 'founder@timestravel.vn', 'ketoan.khach@example.com']
  );
  assert.equal(withCcSend.body.cc.includes('dieuhanh.timestravel@gmail.com'), false, 'Unchecked internal CC must not be injected');
});

// ============================================================================
// TC06: 5-Min GAS Watcher (scripts/gas_booking_thread_watcher.gs)
// ============================================================================
test('v6.9 [6/6] gas_booking_thread_watcher.gs supports 5-min catch-up trigger interval cleanly', () => {
  const gasSrc = readRepo('scripts/gas_booking_thread_watcher.gs');
  assert.ok(gasSrc.includes('POLL_EVERY_MINUTES: 5'), 'Must configure 5-min default trigger interval');
  assert.ok(gasSrc.includes('POLL_MIN_INTERVAL_MS: 5 * 60 * 1000'), 'Must set 5-min throttle interval');
  assert.ok(gasSrc.includes('.everyMinutes(interval)'), 'installTriggers must register native 5-min trigger');
  assert.ok(gasSrc.includes('X-TT-Gas-Timestamp'));
  assert.ok(gasSrc.includes('X-TT-Gas-Signature'));
  assert.ok(gasSrc.includes('gas_poll_active_threads'));
});
