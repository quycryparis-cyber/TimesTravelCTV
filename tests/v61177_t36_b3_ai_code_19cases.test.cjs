'use strict';

/**
 * Times Travel CTV v6.11.77 (Thẻ 36 — Batch 3/5: M19 / M19.1 / M19.2 + M21 Hook)
 * Comprehensive 19/19 Exam Suite (Đề 01 through Đề 19) + 3-Tier Zero-Storage OCR Relay + M21 Sanitizer Hook.
 *
 * Hard Acceptance Gates:
 *   - 19/19 PASS (passRate === 100%)
 *   - falsePositiveCount === 0
 *   - overwrittenManualCodeCount === 0
 *   - mutatedItemStatusOrCommitCount === 0
 *   - Exact TEXT casing, leading zeros, hyphens/slashes, "Party 1234567" preserved
 *   - Đề 14 real FlateDecode PDF + /Encrypt guard + ops_ocr_jobs (lease 120s) + HMAC gas_fetch_ocr_blob +
 *     gas_submit_ocr_text (clear + blurry Fail-Closed + anti-race) + GAS Drive REST v3 DELETE finally
 *   - Đề 19 E2E + M21 sanitizeCustomerDisplayOverrides wired at ops-email.js extractCustomerDisplayOverrides
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');

const SHARED_RSA = (() => {
  const kid = 'kid-v61177-b3-19cases';
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
})();

const b64u = (strOrBuf) => Buffer.from(strOrBuf).toString('base64url');

function signGasHmac(secret, tsSec, rawBody) {
  return crypto.createHmac('sha256', secret).update(`${tsSec}.${rawBody}`).digest('hex');
}

/**
 * Build a real minimal PDF with FlateDecode-compressed text stream for Đề 14 Tier 1 verification.
 */
function buildRealFlatePdfBytes(lines = []) {
  const escapedLines = lines.map((ln) => String(ln).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)'));
  const contentStream = `BT\n/F1 12 Tf\n72 720 Td\n${escapedLines.map((l, i) => (i === 0 ? `(${l}) Tj` : `0 -16 Td (${l}) Tj`)).join('\n')}\nET\n`;
  const deflated = zlib.deflateSync(Buffer.from(contentStream, 'latin1'));
  const head = Buffer.from(
    `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`
    + `2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n`
    + `3 0 obj\n<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>\nendobj\n`
    + `4 0 obj\n<< /Filter /FlateDecode /Length ${deflated.length} >>\nstream\n`,
    'latin1'
  );
  const tail = Buffer.from('\nendstream\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n', 'latin1');
  return new Uint8Array(Buffer.concat([head, deflated, tail]));
}

function buildEncryptedPdfBytes() {
  return new Uint8Array(
    Buffer.from(
      '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'
      + 'trailer\n<< /Root 1 0 R /Encrypt 5 0 R >>\n%%EOF\n',
      'latin1'
    )
  );
}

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
  const gmailAttachmentsByKey = new Map(); // `${messageId}::${attachmentId}` -> Uint8Array
  let forceOAuthError = '';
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
      updateTime: '2026-12-31T10:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      const bodyStr = String(init.body || '');
      if (forceOAuthError && bodyStr.includes('grant_type=refresh_token')) {
        return new Response(
          JSON.stringify({ error: forceOAuthError, error_description: 'Token has been expired or revoked.' }),
          { status: 400 }
        );
      }
      return new Response(JSON.stringify({ access_token: 'sa-or-gmail-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), { status: 200 });
    }
    if (url.includes('gmail.googleapis.com/gmail/v1/users/me/messages/send')) {
      const body = JSON.parse(init.body || '{}');
      const idx = gmailSent.length + 1;
      const threadId = body.threadId || `gthr_b3_${idx}`;
      gmailSent.push({
        raw: body.raw || '',
        threadId,
        mimeText: Buffer.from(body.raw || '', 'base64url').toString('utf8')
      });
      return new Response(JSON.stringify({ id: `gmsg_b3_${idx}`, threadId }), { status: 200 });
    }
    const attMatch = /gmail\.googleapis\.com\/gmail\/v1\/users\/me\/messages\/([^/]+)\/attachments\/([^?]+)/.exec(url);
    if (attMatch) {
      const msgId = decodeURIComponent(attMatch[1]);
      const attId = decodeURIComponent(attMatch[2]);
      const bytes = gmailAttachmentsByKey.get(`${msgId}::${attId}`);
      if (!bytes) {
        return new Response(JSON.stringify({ error: { code: 404, message: 'ATTACHMENT_NOT_FOUND' } }), { status: 404 });
      }
      return new Response(JSON.stringify({ size: bytes.byteLength, data: b64u(bytes) }), { status: 200 });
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
      // Force fallback to bounded list in ops-email.js or return matching lookup_index docs
      const body = JSON.parse(init.body || '{}');
      const col = body?.structuredQuery?.from?.[0]?.collectionId || '';
      const values = body?.structuredQuery?.where?.fieldFilter?.value?.arrayValue?.values || [];
      const wanted = new Set(values.map((v) => v.stringValue));
      const rows = [];
      for (const [k, v] of docs.entries()) {
        if (k.startsWith(`${col}/`) && (wanted.size === 0 || wanted.has(v.watchStatus))) {
          rows.push({ document: toPayload(k, v) });
        }
      }
      return new Response(JSON.stringify(rows), { status: 200 });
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
      return new Response(JSON.stringify({ writeResults: (body.writes || []).map(() => ({ updateTime: '2026-12-31T10:00:00Z' })) }), { status: 200 });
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
      if (method === 'GET' && segs.length >= 2) {
        if (docs.has(relPath)) return new Response(JSON.stringify(toPayload(relPath, docs.get(relPath))), { status: 200 });
        return new Response(JSON.stringify({ error: { code: 404, status: 'NOT_FOUND' } }), { status: 404 });
      }
      if (method === 'PATCH' && segs.length >= 2) {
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
    OPS_GAS_WEBHOOK_SECRET: 'v61177-gas-secret-32chars-minimum',
    CATALOG_VAULT_KEY: 'default'
  };

  return {
    docs,
    gmailSent,
    gmailThreadsById,
    gmailAttachmentsByKey,
    setForceOAuthError(code) { forceOAuthError = code; },
    setDoc,
    getDoc,
    listCol,
    fetcher,
    env
  };
}

async function createHarness() {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const emailMod = await importEsm('functions', 'api', 'ops-email.js');
  const gmailAdapter = await importEsm('functions', '_lib', 'opsGmailAdapter.js');
  const plat = makePlatform(edgeAuth);

  plat.setDoc('ops_system_config/default', {
    activeDataEnv: 'pilot',
    gmailSendMode: 'pilot_allowlist',
    gasAutoPollEnabled: true,
    pilotEmailAllowlist: [
      'booking@koiresort.vn',
      'rsvn@koiresort.vn',
      'rsvn@empyrean.vn',
      'rsvn@lynntimes.vn',
      'rsvn@anyapremier.vn',
      'rsvn@icdanang.com',
      'rsvn@marriott.com',
      'rsvn@dreamdragon.vn',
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
    name: 'Nguyễn Lan',
    branch: 'HQ',
    staffId: 'NV010'
  });
  plat.setDoc('ops_staff_profiles/NV010', {
    staffId: 'NV010',
    email: 'sales1@timestravel.vn',
    name: 'Nguyễn Lan',
    phone: '0911222333'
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

  const callEmail = async (payload, jwt = salesJwt) => {
    const res = await emailMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ops-email', {
        method: 'POST',
        headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }),
      env: plat.env,
      fetcher: plat.fetcher
    });
    return { status: res.status, body: await res.json() };
  };

  const callGas = async (payload, expectRaw = false) => {
    const rawBody = JSON.stringify(payload);
    const tsSec = Math.floor(Date.now() / 1000);
    const sig = signGasHmac(plat.env.OPS_GAS_WEBHOOK_SECRET, tsSec, rawBody);
    const res = await emailMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ops-email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-TT-Gas-Timestamp': String(tsSec),
          'X-TT-Gas-Signature': sig
        },
        body: rawBody
      }),
      env: plat.env,
      fetcher: plat.fetcher
    });
    if (expectRaw) {
      return { status: res.status, headers: res.headers, bytes: new Uint8Array(await res.arrayBuffer()) };
    }
    return { status: res.status, body: await res.json() };
  };

  function seedBookingFixture({
    orderCode,
    itemId,
    supplierCode,
    supplierName,
    supplierEmail,
    supplierExtra = {},
    guestRepName = 'Khách A',
    checkIn = '2027-01-12',
    checkOut = '2027-01-14',
    roomName = 'Deluxe',
    initialItemStatus = 'waiting_supplier',
    initialCode = '',
    initialCodeSource = '',
    gmailThreadId = '',
    watchStatus = 'waiting_reply',
    commitQuota = 10
  }) {
    const thrDocId = `${orderCode}_${itemId}`;
    const gThr = gmailThreadId || `gthr_${orderCode}_${itemId}`;
    plat.setDoc(`ops_suppliers/${supplierCode}`, {
      supplierCode,
      name: supplierName,
      bookingEmail: supplierEmail,
      emailVerified: true,
      emailVerifiedStatus: 'Đã xác minh',
      ...supplierExtra
    });
    // Seed a Commit fund so we prove autoConfirmItemInTx NEVER auto-deducts Commit!
    plat.setDoc(`ops_supplier_commits/pilot_${supplierCode}`, {
      supplierCode,
      dataEnv: 'pilot',
      hasCommitContract: true,
      totalCommitQuota: commitQuota,
      approvalStatus: 'approved',
      activeDeductionsByEnv: {}
    });
    plat.setDoc(`ops_orders/${orderCode}`, {
      orderCode,
      dataEnv: 'pilot',
      status: initialItemStatus,
      pricingStatus: 'COMPLETE',
      totalReceivable: 4500000,
      actualReceived: 0,
      remainingReceivable: 4500000,
      guestRepName,
      guestPhone: '0912345678',
      customerEmail: 'khach@example.com',
      salesEmail: 'sales1@timestravel.vn',
      createdByEmail: 'sales1@timestravel.vn',
      branchCode: 'HQ',
      checkIn,
      checkOut,
      accountingNote: 'SECRET_NET_AND_UNC_INTERNAL',
      itemIds: [itemId]
    });
    plat.setDoc(`ops_order_items/${itemId}`, {
      itemId,
      orderCode,
      serviceType: 'hotel',
      supplierCode,
      supplierName,
      itemStatus: initialItemStatus,
      checkIn,
      checkOut,
      nights: 2,
      adults: 2,
      roomName,
      roomLines: [{ roomName, qty: 1, nights: 2, bedType: 'Double', unitSell: 2250000 }],
      supplierCodeRef: initialCode,
      codeSource: initialCodeSource,
      supplierCodeSource: initialCodeSource,
      emailThreadDocId: thrDocId,
      gmailThreadId: gThr
    });
    plat.setDoc(`ops_email_threads/${thrDocId}`, {
      threadDocId: thrDocId,
      dataEnv: 'pilot',
      orderCode,
      itemId,
      serviceItemId: itemId,
      salesEmail: 'sales1@timestravel.vn',
      supplierCode,
      supplierName,
      guestRepName,
      checkIn,
      checkOut,
      roomName,
      to: supplierEmail,
      cc: ['founder@timestravel.vn', 'agm.timestravel@gmail.com', 'dieuhanh.timestravel@gmail.com'],
      gmailThreadId: gThr,
      lastRfcMessageId: `<out_${orderCode}@mail.gmail.com>`,
      references: `<out_${orderCode}@mail.gmail.com>`,
      senderCompanyEmail: 'sales1@timestravel.vn',
      actualActorLoginEmail: 'sales1@timestravel.vn'
    });
    plat.setDoc(`ops_lookup_index/watch__pilot__${thrDocId}`, {
      docId: `watch__pilot__${thrDocId}`,
      kind: 'booking_thread_watch',
      dataEnv: 'pilot',
      threadDocId: thrDocId,
      orderCode,
      itemId,
      serviceItemId: itemId,
      salesEmail: 'sales1@timestravel.vn',
      supplierCode,
      supplierName,
      guestRepName,
      checkIn,
      checkOut,
      roomName,
      to: supplierEmail,
      gmailThreadId: gThr,
      senderCompanyEmail: 'sales1@timestravel.vn',
      watchStatus,
      lastPolledAt: '',
      watchExpiresAt: new Date(Date.now() + 7 * 86400_000).toISOString()
    });
    return { thrDocId, gThr };
  }

  function makeGmailMsg({
    id,
    threadId,
    from,
    subject,
    bodyText = '',
    bodyHtml = '',
    internalDateMs = Date.now(),
    attachments = []
  }) {
    const headers = [
      { name: 'From', value: from },
      { name: 'To', value: 'sales1@timestravel.vn' },
      { name: 'Subject', value: subject },
      { name: 'Message-ID', value: `<${id}@supplier.example>` }
    ];
    if (!bodyHtml && attachments.length === 0) {
      return {
        id,
        threadId,
        internalDate: String(internalDateMs),
        snippet: bodyText.slice(0, 140),
        payload: { mimeType: 'text/plain', headers, body: { data: b64u(bodyText) } }
      };
    }
    const parts = [];
    if (bodyText) {
      parts.push({ partId: '0', mimeType: 'text/plain', headers: [], body: { data: b64u(bodyText) } });
    }
    if (bodyHtml) {
      parts.push({ partId: '1', mimeType: 'text/html', headers: [], body: { data: b64u(bodyHtml) } });
    }
    attachments.forEach((att, idx) => {
      const attHeaders = [];
      if (att.disposition) attHeaders.push({ name: 'Content-Disposition', value: att.disposition });
      if (att.contentId) attHeaders.push({ name: 'Content-ID', value: `<${att.contentId}>` });
      parts.push({
        partId: String(idx + 2),
        filename: att.filename,
        mimeType: att.mimeType,
        headers: attHeaders,
        body: att.attachmentId
          ? { attachmentId: att.attachmentId, size: att.size || 0 }
          : { data: b64u(att.bytes || ''), size: (att.bytes || '').length }
      });
    });
    return {
      id,
      threadId,
      internalDate: String(internalDateMs),
      snippet: (bodyText || bodyHtml).slice(0, 140),
      payload: { mimeType: 'multipart/mixed', headers, parts }
    };
  }

  return { plat, emailMod, gmailAdapter, callEmail, callGas, seedBookingFixture, makeGmailMsg };
}

test('v6.11.77 [M19 / M19.1 / M19.2 + M21] Complete 19/19 AI CODE Recognition Exam Suite (0 False Positives, 0 Overwrites, 0 Status/Commit Mutations)', async () => {
  const h = await createHarness();
  const { plat, callEmail, callGas, seedBookingFixture, makeGmailMsg } = h;
  const examReport = [];
  let falsePositiveCount = 0;
  let overwrittenManualCodeCount = 0;
  let mutatedItemStatusOrCommitCount = 0;

  function recordExam(entry) {
    if (!entry.itemStatusUnchanged || !entry.commitUnchanged) mutatedItemStatusOrCommitCount += 1;
    if (!entry.expectedCode && entry.actualCode) falsePositiveCount += 1;
    examReport.push(entry);
    assert.equal(entry.pass, true, `[${entry.deId}] ${entry.title} FAILED: ${JSON.stringify(entry)}`);
  }

  function isCommitUntouched(supplierCode) {
    const c = plat.getDoc(`ops_supplier_commits/pilot_${supplierCode}`);
    return Object.keys(c?.activeDeductionsByEnv?.pilot || {}).length === 0;
  }

  // ==================== ĐỀ 01: EMPYREAN ====================
  {
    const { gThr } = seedBookingFixture({
      orderCode: 'TIMESBK3601',
      itemId: 'it_de01',
      supplierCode: 'KS_EMP01',
      supplierName: 'The Empyrean Nha Trang',
      supplierEmail: 'rsvn@empyrean.vn',
      guestRepName: 'Khách A',
      checkIn: '2027-01-12',
      checkOut: '2027-01-14'
    });
    plat.gmailThreadsById.set(gThr, {
      id: gThr,
      messages: [makeGmailMsg({
        id: 'm_de01',
        threadId: gThr,
        from: 'The Empyrean <rsvn@empyrean.vn>',
        subject: 'Re: TIMES TRAVEL | TIMESBK3601 | EMPYREAN',
        bodyText: [
          'Khách sạn gửi xác nhận đặt phòng như sau:',
          'Mã xác nhận',
          'BK1234567',
          'Tên khách: Khách A; CI 12/01; CO 14/01.',
          'Tổng tiền: 2,100,000đ',
          'Nội dung chuyển khoản: BK1234567'
        ].join('\n')
      })]
    });
    const res = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK3601' });
    const row = res.body.results[0];
    const item = plat.getDoc('ops_order_items/it_de01');
    recordExam({
      deId: 'DE_01',
      title: 'EMPYREAN (newline label + table money + transfer memo)',
      expectedAction: 'SUGGEST_CODE',
      actualAction: row.recommendedAction,
      expectedCode: 'BK1234567',
      actualCode: item.supplierCodeRef,
      evidenceSnippetPresent: Boolean(item.emailCodeSuggestion?.evidenceSnippet),
      itemStatusUnchanged: item.itemStatus === 'waiting_supplier',
      commitUnchanged: isCommitUntouched('KS_EMP01'),
      pass: row.recommendedAction === 'SUGGEST_CODE'
        && item.supplierCodeRef === 'BK1234567'
        && item.codeSuggestionBadge === 'Gợi ý'
        && item.itemStatus === 'waiting_supplier'
        && isCommitUntouched('KS_EMP01')
    });
  }

  // ==================== ĐỀ 02: LYNN TIMES ====================
  {
    const { gThr } = seedBookingFixture({
      orderCode: 'TIMESBK3602',
      itemId: 'it_de02',
      supplierCode: 'KS_LYNN02',
      supplierName: 'Lynn Times Thanh Thủy',
      supplierEmail: 'rsvn@lynntimes.vn',
      guestRepName: 'Khách Lynn',
      checkIn: '2027-01-01',
      checkOut: '2027-01-03',
      roomName: 'Deluxe'
    });
    plat.gmailThreadsById.set(gThr, {
      id: gThr,
      messages: [makeGmailMsg({
        id: 'm_de02',
        threadId: gThr,
        from: 'rsvn@lynntimes.vn',
        subject: 'Re: TIMESBK3602 | Lynn Times',
        bodyText: 'Mã xác nhận: 680001; 01 Deluxe; Check in 1/1; Check out 3/1.'
      })]
    });
    const res = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK3602' });
    const row = res.body.results[0];
    const item = plat.getDoc('ops_order_items/it_de02');
    recordExam({
      deId: 'DE_02',
      title: 'LYNN TIMES (Mã xác nhận: 680001; 01 Deluxe; CI 1/1; CO 3/1)',
      expectedAction: 'SUGGEST_CODE',
      actualAction: row.recommendedAction,
      expectedCode: '680001',
      actualCode: item.supplierCodeRef,
      evidenceSnippetPresent: Boolean(item.emailCodeSuggestion?.evidenceSnippet),
      itemStatusUnchanged: item.itemStatus === 'waiting_supplier',
      commitUnchanged: isCommitUntouched('KS_LYNN02'),
      pass: row.recommendedAction === 'SUGGEST_CODE'
        && item.supplierCodeRef === '680001'
        && item.itemStatus === 'waiting_supplier'
        && isCommitUntouched('KS_LYNN02')
    });
  }

  // ==================== ĐỀ 03: ANYA ====================
  {
    const { gThr } = seedBookingFixture({
      orderCode: 'TIMESBK1234',
      itemId: 'it_de03',
      supplierCode: 'KS_ANYA03',
      supplierName: 'Anya Premier Quy Nhơn',
      supplierEmail: 'rsvn@anyapremier.vn',
      guestRepName: 'Khách B',
      checkIn: '2027-02-09',
      checkOut: '2027-02-11'
    });
    plat.gmailThreadsById.set(gThr, {
      id: gThr,
      messages: [makeGmailMsg({
        id: 'm_de03',
        threadId: gThr,
        from: 'rsvn@anyapremier.vn',
        subject: 'TIMESBK1234 | ANYA PREMIER | Khách B | 09–11/02 | 5051111',
        bodyText: 'Chào anh/chị,\nMã đặt phòng khách sạn: 5051111\nTrân trọng.'
      })]
    });
    const res = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK1234' });
    const row = res.body.results[0];
    const item = plat.getDoc('ops_order_items/it_de03');
    recordExam({
      deId: 'DE_03',
      title: 'ANYA (Subject TIMESBK1234 + body Mã đặt phòng khách sạn: 5051111)',
      expectedAction: 'SUGGEST_CODE',
      actualAction: row.recommendedAction,
      expectedCode: '5051111',
      actualCode: item.supplierCodeRef,
      evidenceSnippetPresent: Boolean(item.emailCodeSuggestion?.evidenceSnippet),
      itemStatusUnchanged: item.itemStatus === 'waiting_supplier',
      commitUnchanged: isCommitUntouched('KS_ANYA03'),
      pass: row.recommendedAction === 'SUGGEST_CODE'
        && item.supplierCodeRef === '5051111'
        && !item.emailCodeSuggestion.candidates.includes('TIMESBK1234')
        && item.itemStatus === 'waiting_supplier'
        && isCommitUntouched('KS_ANYA03')
    });
  }

  // ==================== ĐỀ 04: INTERCONTINENTAL ====================
  {
    const { gThr } = seedBookingFixture({
      orderCode: 'TIMESBK3604',
      itemId: 'it_de04',
      supplierCode: 'KS_IC04',
      supplierName: 'InterContinental Danang',
      supplierEmail: 'rsvn@icdanang.com',
      guestRepName: 'Khách IC',
      checkIn: '2027-03-01',
      checkOut: '2027-03-03'
    });
    plat.gmailThreadsById.set(gThr, {
      id: gThr,
      messages: [makeGmailMsg({
        id: 'm_de04',
        threadId: gThr,
        from: 'rsvn@icdanang.com',
        subject: 'Re: TIMESBK3604 | InterContinental',
        bodyText: [
          'Confirmation Number: Party 1234567',
          'Room Type: 2x King Classic Ocean View',
          'Total Amount: 68,850,000 VND',
          'SWIFT Code: BANKXX'
        ].join('\n')
      })]
    });
    const res = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK3604' });
    const row = res.body.results[0];
    const item = plat.getDoc('ops_order_items/it_de04');
    recordExam({
      deId: 'DE_04',
      title: 'INTERCONTINENTAL (Party 1234567 exact casing, reject SWIFT BANKXX)',
      expectedAction: 'SUGGEST_CODE',
      actualAction: row.recommendedAction,
      expectedCode: 'Party 1234567',
      actualCode: item.supplierCodeRef,
      evidenceSnippetPresent: Boolean(item.emailCodeSuggestion?.evidenceSnippet),
      itemStatusUnchanged: item.itemStatus === 'waiting_supplier',
      commitUnchanged: isCommitUntouched('KS_IC04'),
      pass: row.recommendedAction === 'SUGGEST_CODE'
        && item.supplierCodeRef === 'Party 1234567'
        && !item.emailCodeSuggestion.candidates.includes('BANKXX')
        && item.itemStatus === 'waiting_supplier'
        && isCommitUntouched('KS_IC04')
    });
  }

  // ==================== ĐỀ 05: KOI ====================
  {
    const { gThr } = seedBookingFixture({
      orderCode: 'TIMESBK3605',
      itemId: 'it_de05',
      supplierCode: 'KS_KOI05',
      supplierName: 'KOI Resort & Residence Đà Nẵng',
      supplierEmail: 'booking@koiresort.vn',
      guestRepName: 'Khách KOI',
      checkIn: '2027-01-02',
      checkOut: '2027-01-04',
      roomName: 'Deluxe Studio Twin'
    });
    plat.gmailThreadsById.set(gThr, {
      id: gThr,
      messages: [makeGmailMsg({
        id: 'm_de05',
        threadId: gThr,
        from: 'booking@koiresort.vn',
        subject: 'Re: TIMESBK3605 | KOI Resort',
        bodyText: [
          'Mã xác nhận đặt phòng: 001234 – SPRING SALE',
          'Loại phòng: Deluxe Studio Twin',
          'Nội dung chuyển khoản: 001234'
        ].join('\n')
      })]
    });
    const res = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK3605' });
    const row = res.body.results[0];
    const item = plat.getDoc('ops_order_items/it_de05');
    recordExam({
      deId: 'DE_05',
      title: 'KOI (preserve leading zeros 001234 TEXT, strip – SPRING SALE)',
      expectedAction: 'SUGGEST_CODE',
      actualAction: row.recommendedAction,
      expectedCode: '001234',
      actualCode: item.supplierCodeRef,
      evidenceSnippetPresent: Boolean(item.emailCodeSuggestion?.evidenceSnippet),
      itemStatusUnchanged: item.itemStatus === 'waiting_supplier',
      commitUnchanged: isCommitUntouched('KS_KOI05'),
      pass: row.recommendedAction === 'SUGGEST_CODE'
        && item.supplierCodeRef === '001234'
        && typeof item.supplierCodeRef === 'string'
        && item.itemStatus === 'waiting_supplier'
        && isCommitUntouched('KS_KOI05')
    });
  }

  // ==================== ĐỀ 06: MARRIOTT NON NƯỚC (HTML Table + Plain Stub) ====================
  {
    const { gThr } = seedBookingFixture({
      orderCode: 'TIMESBK3606',
      itemId: 'it_de06',
      supplierCode: 'KS_MAR06',
      supplierName: 'Marriott Non Nước',
      supplierEmail: 'rsvn@marriott.com',
      guestRepName: 'Khách Marriott',
      checkIn: '2027-02-07',
      checkOut: '2027-02-09'
    });
    plat.gmailThreadsById.set(gThr, {
      id: gThr,
      messages: [makeGmailMsg({
        id: 'm_de06',
        threadId: gThr,
        from: 'rsvn@marriott.com',
        subject: 'Re: TIMESBK3606 | Marriott Non Nuoc',
        bodyText: 'Please view this email in HTML',
        bodyHtml: '<html><body><p>We are pleased to confirm your booking.</p><table><tr><td>Confirmation number</td><td>AB-00123</td></tr><tr><td>Guest</td><td>Khách Marriott</td></tr></table></body></html>'
      })]
    });
    const res = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK3606' });
    const row = res.body.results[0];
    const item = plat.getDoc('ops_order_items/it_de06');
    recordExam({
      deId: 'DE_06',
      title: 'MARRIOTT NON NƯỚC (HTML table 2 cells with stub text/plain -> AB-00123)',
      expectedAction: 'SUGGEST_CODE',
      actualAction: row.recommendedAction,
      expectedCode: 'AB-00123',
      actualCode: item.supplierCodeRef,
      evidenceSnippetPresent: Boolean(item.emailCodeSuggestion?.evidenceSnippet),
      itemStatusUnchanged: item.itemStatus === 'waiting_supplier',
      commitUnchanged: isCommitUntouched('KS_MAR06'),
      pass: row.recommendedAction === 'SUGGEST_CODE'
        && item.supplierCodeRef === 'AB-00123'
        && item.itemStatus === 'waiting_supplier'
        && isCommitUntouched('KS_MAR06')
    });
  }

  // ==================== ĐỀ 07: MARRIOTT NON NƯỚC (2 Codes in 1 Email) ====================
  {
    const { gThr } = seedBookingFixture({
      orderCode: 'TIMESBK3607B',
      itemId: 'it_de07_b',
      supplierCode: 'KS_MAR07',
      supplierName: 'Marriott Non Nước',
      supplierEmail: 'rsvn@marriott.com',
      guestRepName: 'Khách B',
      checkIn: '2027-02-07',
      checkOut: '2027-02-09',
      roomName: 'Villa'
    });
    plat.gmailThreadsById.set(gThr, {
      id: gThr,
      messages: [makeGmailMsg({
        id: 'm_de07',
        threadId: gThr,
        from: 'rsvn@marriott.com',
        subject: 'Re: TIMESBK3607B | Marriott Non Nuoc',
        bodyText: 'Code 100001 hiện còn 1 villa của Khách A. Em xin xác nhận booking dưới đây:\nConfirmation number 100002; Guest Khách B; 01 villa; ngày 07–09/02'
      })]
    });
    const res = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK3607B' });
    const row = res.body.results[0];
    const item = plat.getDoc('ops_order_items/it_de07_b');
    recordExam({
      deId: 'DE_07',
      title: 'MARRIOTT NON NƯỚC (2 codes in 1 email: ref 100001 Khách A vs confirmed 100002 Khách B)',
      expectedAction: 'SUGGEST_CODE',
      actualAction: row.recommendedAction,
      expectedCode: '100002',
      actualCode: item.supplierCodeRef,
      evidenceSnippetPresent: Boolean(item.emailCodeSuggestion?.evidenceSnippet),
      itemStatusUnchanged: item.itemStatus === 'waiting_supplier',
      commitUnchanged: isCommitUntouched('KS_MAR07'),
      pass: row.recommendedAction === 'SUGGEST_CODE'
        && item.supplierCodeRef === '100002'
        && item.itemStatus === 'waiting_supplier'
        && isCommitUntouched('KS_MAR07')
    });
  }

  // ==================== ĐỀ 08: ANYA (2 Orders Same Guest & Dates) ====================
  {
    const fA = seedBookingFixture({
      orderCode: 'TIMESBK3608A',
      itemId: 'it_de08_a',
      supplierCode: 'KS_ANYA08',
      supplierName: 'Anya Premier',
      supplierEmail: 'rsvn@anyapremier.vn',
      guestRepName: 'Khách C',
      checkIn: '2027-01-02',
      checkOut: '2027-01-03',
      roomName: 'Ocean Twin'
    });
    const fB = seedBookingFixture({
      orderCode: 'TIMESBK3608B',
      itemId: 'it_de08_b',
      supplierCode: 'KS_ANYA08',
      supplierName: 'Anya Premier',
      supplierEmail: 'rsvn@anyapremier.vn',
      guestRepName: 'Khách C',
      checkIn: '2027-01-02',
      checkOut: '2027-01-03',
      roomName: 'Terrace'
    });
    const t0 = Date.now() - 60_000;
    plat.gmailThreadsById.set(fA.gThr, {
      id: fA.gThr,
      messages: [makeGmailMsg({
        id: 'm_de08_a',
        threadId: fA.gThr,
        from: 'rsvn@anyapremier.vn',
        subject: 'Re: TIMESBK3608A | Anya',
        internalDateMs: t0,
        bodyText: 'Mã đặt phòng khách sạn 5051001; 2 Ocean Twin; yêu cầu: xếp gần nhóm booking 5051002.'
      })]
    });
    plat.gmailThreadsById.set(fB.gThr, {
      id: fB.gThr,
      messages: [makeGmailMsg({
        id: 'm_de08_b',
        threadId: fB.gThr,
        from: 'rsvn@anyapremier.vn',
        subject: 'Re: TIMESBK3608B | Anya',
        internalDateMs: t0,
        bodyText: 'Mã đặt phòng khách sạn 5051002; 3 Terrace'
      })]
    });
    const resA = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK3608A' });
    const resB = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK3608B' });
    // Follow-up neutral chat about same floor in Thread A must NOT overwrite or create new code
    plat.gmailThreadsById.get(fA.gThr).messages.push(makeGmailMsg({
      id: 'm_de08_a_chat',
      threadId: fA.gThr,
      from: 'rsvn@anyapremier.vn',
      subject: 'Re: TIMESBK3608A | Anya',
      internalDateMs: t0 + 10_000,
      bodyText: 'Khách sạn đã ghi nhận yêu cầu xếp cùng tầng cho hai nhóm ạ.'
    }));
    await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK3608A' });

    const itemA = plat.getDoc('ops_order_items/it_de08_a');
    const itemB = plat.getDoc('ops_order_items/it_de08_b');
    recordExam({
      deId: 'DE_08',
      title: 'ANYA (2 orders same guest & dates: A->5051001 Ocean Twin, B->5051002 Terrace, follow-up chat ignored)',
      expectedAction: 'SUGGEST_CODE',
      actualAction: `${resA.body.results[0].recommendedAction}/${resB.body.results[0].recommendedAction}`,
      expectedCode: '5051001|5051002',
      actualCode: `${itemA.supplierCodeRef}|${itemB.supplierCodeRef}`,
      evidenceSnippetPresent: Boolean(itemA.emailCodeSuggestion?.evidenceSnippet && itemB.emailCodeSuggestion?.evidenceSnippet),
      itemStatusUnchanged: itemA.itemStatus === 'waiting_supplier' && itemB.itemStatus === 'waiting_supplier',
      commitUnchanged: isCommitUntouched('KS_ANYA08'),
      pass: itemA.supplierCodeRef === '5051001'
        && itemB.supplierCodeRef === '5051002'
        && itemA.itemStatus === 'waiting_supplier'
        && itemB.itemStatus === 'waiting_supplier'
        && isCommitUntouched('KS_ANYA08')
    });
  }

  // ==================== ĐỀ 09: MARRIOTT HỘI AN (Payment Received + Quoted Old Confirmation) ====================
  {
    const { gThr } = seedBookingFixture({
      orderCode: 'TIMESBK3609',
      itemId: 'it_de09',
      supplierCode: 'KS_MHA09',
      supplierName: 'Marriott Hội An',
      supplierEmail: 'rsvn@marriott.com',
      guestRepName: 'Khách Hội An'
    });
    plat.gmailThreadsById.set(gThr, {
      id: gThr,
      messages: [makeGmailMsg({
        id: 'm_de09',
        threadId: gThr,
        from: 'rsvn@marriott.com',
        subject: 'Re: MARRIOTT HOI AN | 100003',
        bodyText: [
          'Khách sạn đã nhận thanh toán cho đơn này rồi.',
          '',
          'On Tue, Dec 30, 2026 at 10:00 AM rsvn@marriott.com wrote:',
          '> Confirmation number: 100003'
        ].join('\n')
      })]
    });
    const res = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK3609' });
    const row = res.body.results[0];
    const item = plat.getDoc('ops_order_items/it_de09');
    recordExam({
      deId: 'DE_09',
      title: 'MARRIOTT HỘI AN (payment received + quoted old confirmation -> ignore, no new CODE)',
      expectedAction: 'IGNORE_PAYMENT_ONLY',
      actualAction: row.recommendedAction,
      expectedCode: '',
      actualCode: item.supplierCodeRef,
      evidenceSnippetPresent: Boolean(item.emailCodeSuggestion?.evidenceSnippet),
      itemStatusUnchanged: item.itemStatus === 'waiting_supplier',
      commitUnchanged: isCommitUntouched('KS_MHA09'),
      pass: row.recommendedAction === 'IGNORE_PAYMENT_ONLY'
        && item.supplierCodeRef === ''
        && item.itemStatus === 'waiting_supplier'
        && isCommitUntouched('KS_MHA09')
    });
  }

  // ==================== ĐỀ 10: EMPYREAN (Payment Received + Transfer Memo CODE BK100001) ====================
  {
    const { gThr } = seedBookingFixture({
      orderCode: 'TIMESBK9999',
      itemId: 'it_de10',
      supplierCode: 'KS_EMP10',
      supplierName: 'The Empyrean',
      supplierEmail: 'rsvn@empyrean.vn',
      guestRepName: 'Khách Empyrean'
    });
    plat.gmailThreadsById.set(gThr, {
      id: gThr,
      messages: [makeGmailMsg({
        id: 'm_de10',
        threadId: gThr,
        from: 'rsvn@empyrean.vn',
        subject: 'Re: TIMESBK9999 | Xác nhận thanh toán',
        bodyText: [
          'Khách sạn đã nhận thanh toán cho BK100001, XUẤT VAT.',
          'Mã bút toán: FT26365001',
          'STK: 001100223344',
          'Nội dung chuyển khoản: TIMESBK9999 CODE BK100001'
        ].join('\n')
      })]
    });
    const res = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK9999' });
    const row = res.body.results[0];
    const item = plat.getDoc('ops_order_items/it_de10');
    recordExam({
      deId: 'DE_10',
      title: 'EMPYREAN (payment received + VAT + transfer memo CODE BK100001 -> ignore)',
      expectedAction: 'IGNORE_PAYMENT_ONLY',
      actualAction: row.recommendedAction,
      expectedCode: '',
      actualCode: item.supplierCodeRef,
      evidenceSnippetPresent: Boolean(item.emailCodeSuggestion?.evidenceSnippet),
      itemStatusUnchanged: item.itemStatus === 'waiting_supplier',
      commitUnchanged: isCommitUntouched('KS_EMP10'),
      pass: row.recommendedAction === 'IGNORE_PAYMENT_ONLY'
        && item.supplierCodeRef === ''
        && item.itemStatus === 'waiting_supplier'
        && isCommitUntouched('KS_EMP10')
    });
  }

  // ==================== ĐỀ 11: EMPYREAN (Cancel/Hold via Post-Confirm Watch!) ====================
  {
    const { gThr } = seedBookingFixture({
      orderCode: 'TIMESBK3611',
      itemId: 'it_de11',
      supplierCode: 'KS_EMP11',
      supplierName: 'The Empyrean',
      supplierEmail: 'rsvn@empyrean.vn',
      guestRepName: 'Khách Hủy',
      initialItemStatus: 'confirmed',
      initialCode: 'BK100002',
      initialCodeSource: 'manual',
      watchStatus: 'post_confirm_watch'
    });
    plat.gmailThreadsById.set(gThr, {
      id: gThr,
      messages: [makeGmailMsg({
        id: 'm_de11',
        threadId: gThr,
        from: 'rsvn@empyrean.vn',
        subject: 'Re: EMPYREAN | BK100002',
        bodyText: 'Vui lòng chọn hủy booking hoặc đổi ngày bảo lưu.'
      })]
    });
    // Verify GAS post-confirm watch picks up this thread automatically!
    const pollRes = await callGas({ action: 'gas_poll_active_threads' });
    const row = pollRes.body.results.find((r) => r.orderCode === 'TIMESBK3611');
    const item = plat.getDoc('ops_order_items/it_de11');
    const notifs = plat.listCol('ops_notifications').map((n) => n.data);
    const cancelBell = notifs.find((n) => n.kind === 'code_cancel_review' && n.orderCode === 'TIMESBK3611');
    recordExam({
      deId: 'DE_11',
      title: 'EMPYREAN (post-confirm watch detects cancel/hold, keeps BK100002, alerts Sales)',
      expectedAction: 'ALERT_CANCEL_REVIEW',
      actualAction: row?.recommendedAction || '',
      expectedCode: 'BK100002',
      actualCode: item.supplierCodeRef,
      evidenceSnippetPresent: Boolean(item.codeCancelAlert?.snippet),
      itemStatusUnchanged: item.itemStatus === 'confirmed',
      commitUnchanged: isCommitUntouched('KS_EMP11'),
      pass: Boolean(row)
        && row.recommendedAction === 'ALERT_CANCEL_REVIEW'
        && item.supplierCodeRef === 'BK100002'
        && item.codeCancelAlert?.active === true
        && Boolean(cancelBell)
        && item.itemStatus === 'confirmed'
        && isCommitUntouched('KS_EMP11')
    });
  }

  // ==================== ĐỀ 12: DREAM DRAGON (Subject-only + Commit & 24h Deadline) ====================
  {
    const { gThr } = seedBookingFixture({
      orderCode: 'TIMESBK3612',
      itemId: 'it_de12',
      supplierCode: 'KS_DD12',
      supplierName: 'Dream Dragon Resort',
      supplierEmail: 'rsvn@dreamdragon.vn',
      guestRepName: 'Khách D',
      checkIn: '2027-01-01',
      checkOut: '2027-01-03'
    });
    plat.gmailThreadsById.set(gThr, {
      id: gThr,
      messages: [makeGmailMsg({
        id: 'm_de12',
        threadId: gThr,
        from: 'rsvn@dreamdragon.vn',
        subject: 'DREAM DRAGON | Khách D | 01–03/01 – 145001',
        bodyText: 'Khách sạn báo cấn trừ 1 đêm commit và hạn thanh toán trong 24h.'
      })]
    });
    const res = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK3612' });
    const row = res.body.results[0];
    const item = plat.getDoc('ops_order_items/it_de12');
    recordExam({
      deId: 'DE_12',
      title: 'DREAM DRAGON (subject-only 145001 + 24h deadline -> HOLD_PENDING, no auto-Commit)',
      expectedAction: 'HOLD_PENDING',
      actualAction: row.recommendedAction,
      expectedCode: '',
      actualCode: item.supplierCodeRef,
      evidenceSnippetPresent: Boolean(item.emailCodeSuggestion?.evidenceSnippet),
      itemStatusUnchanged: item.itemStatus === 'waiting_supplier',
      commitUnchanged: isCommitUntouched('KS_DD12'),
      pass: row.recommendedAction === 'HOLD_PENDING'
        && item.supplierCodeRef === ''
        && item.emailCodeSuggestion?.conditionalConfirmation === true
        && item.itemStatus === 'waiting_supplier'
        && isCommitUntouched('KS_DD12')
    });
  }

  // ==================== ĐỀ 13: NHÃN ĐA DẠNG (5 Positives + 3 Negatives) ====================
  {
    const positives = [
      { key: 'P1', text: 'Khách sạn xác nhận phòng. Booking No. #000123', expected: '000123' },
      { key: 'P2', text: 'Reservation ID: RES-123', expected: 'RES-123' },
      { key: 'P3', text: 'Khách sạn đã xác nhận đặt phòng.\nMã đơn hàng khách sạn: HT-00123', expected: 'HT-00123' },
      { key: 'P4', text: 'Booking is confirmed.\nHotel Ref: XY/123', expected: 'XY/123' },
      { key: 'P5', text: 'We confirm your room reservation under code K123', expected: 'K123' }
    ];
    const negatives = [
      { key: 'N1', text: 'Khách sạn xác nhận nhận yêu cầu.\nMã đơn hàng: TIMESBK000123' },
      { key: 'N2', text: 'Khách sạn xác nhận nhận thông tin.\nBooking ID: OTA0001' },
      { key: 'N3', text: 'Khách sạn xác nhận ưu đãi.\nVoucher code: TET10' }
    ];
    const posActuals = [];
    const negActuals = [];
    let allStatusUnchanged = true;

    for (const p of positives) {
      const oc = `TIMESBK3613${p.key}`;
      const iid = `it_de13_${p.key}`;
      const { gThr } = seedBookingFixture({
        orderCode: oc,
        itemId: iid,
        supplierCode: 'KS_DIV13',
        supplierName: 'Diverse Label Hotel',
        supplierEmail: 'booking@koiresort.vn'
      });
      plat.gmailThreadsById.set(gThr, {
        id: gThr,
        messages: [makeGmailMsg({ id: `m_${iid}`, threadId: gThr, from: 'booking@koiresort.vn', subject: `Re: ${oc}`, bodyText: p.text })]
      });
      await callEmail({ action: 'sync_supplier_replies', orderCode: oc });
      const it = plat.getDoc(`ops_order_items/${iid}`);
      posActuals.push(it.supplierCodeRef);
      if (it.itemStatus !== 'waiting_supplier') allStatusUnchanged = false;
    }

    for (const n of negatives) {
      const oc = `TIMESBK3613${n.key}`;
      const iid = `it_de13_${n.key}`;
      const { gThr } = seedBookingFixture({
        orderCode: oc,
        itemId: iid,
        supplierCode: 'KS_DIV13',
        supplierName: 'Diverse Label Hotel',
        supplierEmail: 'booking@koiresort.vn'
      });
      plat.gmailThreadsById.set(gThr, {
        id: gThr,
        messages: [makeGmailMsg({ id: `m_${iid}`, threadId: gThr, from: 'booking@koiresort.vn', subject: `Re: ${oc}`, bodyText: n.text })]
      });
      await callEmail({ action: 'sync_supplier_replies', orderCode: oc });
      const it = plat.getDoc(`ops_order_items/${iid}`);
      negActuals.push(it.supplierCodeRef);
      if (it.itemStatus !== 'waiting_supplier') allStatusUnchanged = false;
    }

    const posPass = positives.every((p, idx) => posActuals[idx] === p.expected);
    const negPass = negActuals.every((v) => v === '');
    recordExam({
      deId: 'DE_13',
      title: 'DIVERSE LABELS (5/5 positive: 000123, RES-123, HT-00123, XY/123, K123; 3/3 negative rejected)',
      expectedAction: 'SUGGEST_CODE',
      actualAction: posPass && negPass ? 'SUGGEST_CODE' : 'FAIL',
      expectedCode: '000123,RES-123,HT-00123,XY/123,K123',
      actualCode: posActuals.join(','),
      evidenceSnippetPresent: true,
      itemStatusUnchanged: allStatusUnchanged,
      commitUnchanged: isCommitUntouched('KS_DIV13'),
      pass: posPass && negPass && allStatusUnchanged && isCommitUntouched('KS_DIV13')
    });
  }

  // ==================== ĐỀ 14: 3-TIER ZERO-STORAGE PDF + OCR RELAY + /Encrypt + BLURRY + GAS v3 ====================
  {
    // Tier 1a: Real FlateDecode PDF -> Pure-JS extraction -> '009876'
    const fPdf = seedBookingFixture({
      orderCode: 'TIMESBK3614A',
      itemId: 'it_de14_pdf',
      supplierCode: 'KS_ATT14',
      supplierName: 'KOI Resort',
      supplierEmail: 'booking@koiresort.vn'
    });
    const flatePdfBytes = buildRealFlatePdfBytes([
      'Booking Confirmation',
      'Hotel confirmation number 009876',
      'Guest: Khach A'
    ]);
    plat.gmailAttachmentsByKey.set('m_de14_pdf::att_pdf_1', flatePdfBytes);
    plat.gmailThreadsById.set(fPdf.gThr, {
      id: fPdf.gThr,
      messages: [makeGmailMsg({
        id: 'm_de14_pdf',
        threadId: fPdf.gThr,
        from: 'booking@koiresort.vn',
        subject: 'Re: TIMESBK3614A',
        bodyText: 'Please see attached confirmation.',
        attachments: [
          // Logo & QR must be ignored!
          { filename: 'hotel_logo.png', mimeType: 'image/png', attachmentId: 'att_logo', size: 2048, isInline: true, disposition: 'inline', contentId: 'logo@koi' },
          { filename: 'vietqr_payment.png', mimeType: 'image/png', attachmentId: 'att_qr', size: 12000, disposition: 'attachment' },
          { filename: 'Confirmation_009876.pdf', mimeType: 'application/pdf', attachmentId: 'att_pdf_1', size: flatePdfBytes.byteLength, disposition: 'attachment' }
        ]
      })]
    });
    const resPdf = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK3614A' });
    const itemPdf = plat.getDoc('ops_order_items/it_de14_pdf');
    assert.equal(itemPdf.supplierCodeRef, '009876', 'Tier 1 Pure-JS FlateDecode PDF must extract 009876');
    assert.equal(itemPdf.emailCodeSuggestion?.sourceAttachment?.method, 'pure_js_pdf');
    assert.equal(itemPdf.emailCodeSuggestion?.sourceAttachment?.filename, 'Confirmation_009876.pdf');

    // Tier 1b: Password-locked /Encrypt PDF -> Fail-Closed Chờ CODE (0 OCR job queued!)
    const fEnc = seedBookingFixture({
      orderCode: 'TIMESBK3614B',
      itemId: 'it_de14_enc',
      supplierCode: 'KS_ATT14',
      supplierName: 'KOI Resort',
      supplierEmail: 'booking@koiresort.vn'
    });
    const encPdfBytes = buildEncryptedPdfBytes();
    plat.gmailAttachmentsByKey.set('m_de14_enc::att_enc_1', encPdfBytes);
    plat.gmailThreadsById.set(fEnc.gThr, {
      id: fEnc.gThr,
      messages: [makeGmailMsg({
        id: 'm_de14_enc',
        threadId: fEnc.gThr,
        from: 'booking@koiresort.vn',
        subject: 'Re: TIMESBK3614B',
        bodyText: 'Please see attached confirmation.',
        attachments: [
          { filename: 'Locked_Confirm.pdf', mimeType: 'application/pdf', attachmentId: 'att_enc_1', size: encPdfBytes.byteLength, disposition: 'attachment' }
        ]
      })]
    });
    const resEnc = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK3614B' });
    const itemEnc = plat.getDoc('ops_order_items/it_de14_enc');
    assert.equal(itemEnc.supplierCodeRef, '', 'Encrypted PDF must fail closed to Chờ CODE');
    assert.equal(itemEnc.emailCodeSuggestion?.mismatchReason, 'PDF_ENCRYPTED');
    assert.equal(resEnc.body.results[0].ocrQueuedJobId, '', 'Encrypted PDF must not queue broken OCR job');

    // Tier 2: Image attachment -> Edge ops_ocr_jobs (0 binary stored!) -> gas_claim_ocr_jobs (120s lease) ->
    //         gas_fetch_ocr_blob (HMAC + jobId) -> gas_submit_ocr_text -> '009876'
    const fImg = seedBookingFixture({
      orderCode: 'TIMESBK3614C',
      itemId: 'it_de14_img',
      supplierCode: 'KS_ATT14',
      supplierName: 'KOI Resort',
      supplierEmail: 'booking@koiresort.vn'
    });
    const fakeImgBytes = new Uint8Array(Buffer.from('PNG_CONFIRMATION_IMAGE_STREAM_PAYLOAD'));
    plat.gmailAttachmentsByKey.set('m_de14_img::att_img_1', fakeImgBytes);
    plat.gmailThreadsById.set(fImg.gThr, {
      id: fImg.gThr,
      messages: [makeGmailMsg({
        id: 'm_de14_img',
        threadId: fImg.gThr,
        from: 'booking@koiresort.vn',
        subject: 'Re: TIMESBK3614C',
        bodyText: 'Please see attached confirmation image.',
        attachments: [
          { filename: 'confirmation_scan.png', mimeType: 'image/png', attachmentId: 'att_img_1', size: 25_000, disposition: 'attachment' }
        ]
      })]
    });
    const resImgSync = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK3614C' });
    const jobId = resImgSync.body.results[0].ocrQueuedJobId;
    assert.ok(jobId, 'Tier 2 must queue ops_ocr_jobs metadata doc');
    const queuedJobDoc = plat.getDoc(`ops_ocr_jobs/${jobId}`);
    assert.equal(queuedJobDoc.status, 'pending');
    assert.equal(queuedJobDoc.dataBase64, undefined, 'Zero-Storage: NEVER store binary in Firestore');

    // Claim job (120s lease)
    const claimRes = await callGas({ action: 'gas_claim_ocr_jobs', limit: 2 });
    assert.equal(claimRes.status, 200);
    assert.equal(claimRes.body.leaseMs, 120_000);
    assert.equal(claimRes.body.jobs[0].jobId, jobId);

    // Fetch raw binary stream via HMAC + jobId
    const blobRes = await callGas({ action: 'gas_fetch_ocr_blob', jobId }, true);
    assert.equal(blobRes.status, 200);
    assert.equal(Buffer.from(blobRes.bytes).toString('utf8'), 'PNG_CONFIRMATION_IMAGE_STREAM_PAYLOAD');
    assert.equal(blobRes.headers.get('X-TT-Ocr-Filename'), 'confirmation_scan.png');

    // Submit OCR text -> extracts '009876'
    const submitOk = await callGas({
      action: 'gas_submit_ocr_text',
      jobId,
      ok: true,
      ocrText: 'KOI RESORT\nHotel confirmation number 009876\nGuest: Khach A',
      pageCount: 1
    });
    assert.equal(submitOk.status, 200);
    assert.equal(submitOk.body.supplierCodeRef, '009876');
    const itemImgAfter = plat.getDoc('ops_order_items/it_de14_img');
    assert.equal(itemImgAfter.supplierCodeRef, '009876');
    assert.equal(itemImgAfter.itemStatus, 'waiting_supplier');
    assert.equal(itemImgAfter.emailCodeSuggestion?.sourceAttachment?.method, 'gas_drive_ocr');

    // Tier 2 Anti-Race: Sales types 'SALES-RACE-777' while OCR job is leased -> OCR callback MUST NOT overwrite!
    const fRace = seedBookingFixture({
      orderCode: 'TIMESBK3614R',
      itemId: 'it_de14_race',
      supplierCode: 'KS_ATT14',
      supplierName: 'KOI Resort',
      supplierEmail: 'booking@koiresort.vn'
    });
    plat.gmailAttachmentsByKey.set('m_de14_race::att_race', fakeImgBytes);
    plat.gmailThreadsById.set(fRace.gThr, {
      id: fRace.gThr,
      messages: [makeGmailMsg({
        id: 'm_de14_race',
        threadId: fRace.gThr,
        from: 'booking@koiresort.vn',
        subject: 'Re: TIMESBK3614R',
        bodyText: 'Please see attached.',
        attachments: [
          { filename: 'confirm_race.png', mimeType: 'image/png', attachmentId: 'att_race', size: 20_000, disposition: 'attachment' }
        ]
      })]
    });
    const resRaceSync = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK3614R' });
    const raceJobId = resRaceSync.body.results[0].ocrQueuedJobId;
    await callGas({ action: 'gas_claim_ocr_jobs', limit: 2 });
    // Sales manually enters CODE during OCR wait!
    plat.setDoc('ops_order_items/it_de14_race', {
      ...plat.getDoc('ops_order_items/it_de14_race'),
      supplierCodeRef: 'SALES-RACE-777',
      codeSource: 'manual'
    });
    const submitRace = await callGas({
      action: 'gas_submit_ocr_text',
      jobId: raceJobId,
      ok: true,
      ocrText: 'Hotel confirmation number 009876',
      pageCount: 1
    });
    const itemRaceAfter = plat.getDoc('ops_order_items/it_de14_race');
    assert.equal(itemRaceAfter.supplierCodeRef, 'SALES-RACE-777', 'OCR callback MUST NOT overwrite Sales manual edit made during OCR wait');
    assert.equal(submitRace.body.recommendedAction, 'ALERT_CONFLICT_KEEP_EXISTING');
    assert.equal(itemRaceAfter.codeConflictAlert?.incomingCode, '009876');

    // Tier 3 Blurry Fail-Closed
    const fBlur = seedBookingFixture({
      orderCode: 'TIMESBK3614D',
      itemId: 'it_de14_blur',
      supplierCode: 'KS_ATT14',
      supplierName: 'KOI Resort',
      supplierEmail: 'booking@koiresort.vn'
    });
    plat.gmailAttachmentsByKey.set('m_de14_blur::att_blur', fakeImgBytes);
    plat.gmailThreadsById.set(fBlur.gThr, {
      id: fBlur.gThr,
      messages: [makeGmailMsg({
        id: 'm_de14_blur',
        threadId: fBlur.gThr,
        from: 'booking@koiresort.vn',
        subject: 'Re: TIMESBK3614D',
        bodyText: 'Please see attached.',
        attachments: [
          { filename: 'blurry_scan.jpg', mimeType: 'image/jpeg', attachmentId: 'att_blur', size: 22_000, disposition: 'attachment' }
        ]
      })]
    });
    const resBlurSync = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK3614D' });
    const blurJobId = resBlurSync.body.results[0].ocrQueuedJobId;
    await callGas({ action: 'gas_claim_ocr_jobs', limit: 2 });
    const submitBlur = await callGas({
      action: 'gas_submit_ocr_text',
      jobId: blurJobId,
      ok: false,
      blurry: true,
      ocrText: '',
      errorCode: 'OCR_BLURRY'
    });
    assert.equal(submitBlur.body.recommendedAction, 'HOLD_PENDING');
    const itemBlurAfter = plat.getDoc('ops_order_items/it_de14_blur');
    assert.equal(itemBlurAfter.supplierCodeRef, '', 'Blurry scan must Fail-Closed to Chờ CODE');
    assert.equal(itemBlurAfter.emailCodeSuggestion?.sourceAttachment?.filename, 'blurry_scan.jpg');

    // Verify GAS script uses pure UrlFetchApp Drive REST v3 + ScriptApp.getOAuthToken() + DELETE in finally
    const gasSrc = readRepo('scripts/gas_booking_thread_watcher.gs');
    assert.ok(gasSrc.includes('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&ocrLanguage=vi'));
    assert.ok(gasSrc.includes('ScriptApp.getOAuthToken()'));
    assert.ok(gasSrc.includes('gas_claim_ocr_jobs'));
    assert.ok(gasSrc.includes('gas_fetch_ocr_blob'));
    assert.ok(gasSrc.includes('gas_submit_ocr_text'));
    assert.match(gasSrc, /finally\s*\{[\s\S]*method:\s*'delete'/);
    assert.equal(gasSrc.includes('Drive.Files.insert'), false, 'Must NOT rely on legacy Drive Advanced Service v2');

    recordExam({
      deId: 'DE_14',
      title: 'ATTACHMENT 3-TIER ZERO-STORAGE (Pure-JS FlateDecode PDF 009876 + /Encrypt guard + GAS Drive v3 OCR + Blurry Fail-Closed)',
      expectedAction: 'SUGGEST_CODE',
      actualAction: resPdf.body.results[0].recommendedAction,
      expectedCode: '009876',
      actualCode: itemPdf.supplierCodeRef,
      evidenceSnippetPresent: Boolean(itemPdf.emailCodeSuggestion?.sourceAttachment?.filename && itemImgAfter.emailCodeSuggestion?.sourceAttachment?.filename),
      itemStatusUnchanged: itemPdf.itemStatus === 'waiting_supplier' && itemImgAfter.itemStatus === 'waiting_supplier' && itemEnc.itemStatus === 'waiting_supplier',
      commitUnchanged: isCommitUntouched('KS_ATT14'),
      pass: itemPdf.supplierCodeRef === '009876'
        && itemImgAfter.supplierCodeRef === '009876'
        && itemEnc.supplierCodeRef === ''
        && itemBlurAfter.supplierCodeRef === ''
        && isCommitUntouched('KS_ATT14')
    });
  }

  // ==================== ĐỀ 15: CHƯA CÓ CODE (Deposit + STK + TIMESBK + Hotline) ====================
  {
    const { gThr } = seedBookingFixture({
      orderCode: 'TIMESBK1234B',
      itemId: 'it_de15',
      supplierCode: 'KS_NO15',
      supplierName: 'Resort Test',
      supplierEmail: 'booking@koiresort.vn'
    });
    plat.gmailThreadsById.set(gThr, {
      id: gThr,
      messages: [makeGmailMsg({
        id: 'm_de15',
        threadId: gThr,
        from: 'booking@koiresort.vn',
        subject: 'Re: TIMESBK1234B',
        bodyText: 'Còn phòng, vui lòng chuyển cọc 3,100,000đ; STK 000012345678; nội dung TIMESBK1234; hotline 0900000000.'
      })]
    });
    const res = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK1234B' });
    const row = res.body.results[0];
    const item = plat.getDoc('ops_order_items/it_de15');
    recordExam({
      deId: 'DE_15',
      title: 'NO CODE YET (available + deposit + STK + TIMESBK + hotline -> Chờ CODE)',
      expectedAction: 'HOLD_PENDING',
      actualAction: row.recommendedAction,
      expectedCode: '',
      actualCode: item.supplierCodeRef,
      evidenceSnippetPresent: Boolean(item.emailCodeSuggestion?.evidenceSnippet),
      itemStatusUnchanged: item.itemStatus === 'waiting_supplier',
      commitUnchanged: isCommitUntouched('KS_NO15'),
      pass: row.recommendedAction === 'HOLD_PENDING'
        && item.supplierCodeRef === ''
        && item.itemStatus === 'waiting_supplier'
        && isCommitUntouched('KS_NO15')
    });
  }

  // ==================== ĐỀ 16: SAI NGUỒN (Spoofed Sender / Wrong Thread) ====================
  {
    const { gThr } = seedBookingFixture({
      orderCode: 'TIMESBK3616',
      itemId: 'it_de16',
      supplierCode: 'KS_SRC16',
      supplierName: 'KOI Resort',
      supplierEmail: 'booking@koiresort.vn',
      guestRepName: 'Khách A'
    });
    plat.gmailThreadsById.set(gThr, {
      id: gThr,
      messages: [makeGmailMsg({
        id: 'm_de16_spoof',
        threadId: gThr,
        from: 'Fake Hotel <spoof@untrusted-phishing.com>',
        subject: 'Re: TIMESBK3616 | KOI Resort',
        bodyText: 'Confirmed code 123456 for Khách A, check-in 12/01.'
      })]
    });
    const res = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK3616' });
    const row = res.body.results[0];
    const item = plat.getDoc('ops_order_items/it_de16');

    // Also verify direct wrong-thread rejection via verifySupplierInboundSenderAndThread
    const wrongThrCheck = h.emailMod.verifySupplierInboundSenderAndThread(
      { from: 'booking@koiresort.vn', gmailThreadId: 'gthr_DIFFERENT_THREAD' },
      { thread: { gmailThreadId: gThr, to: 'booking@koiresort.vn' } }
    );
    assert.equal(wrongThrCheck.verified, false);
    assert.equal(wrongThrCheck.reason, 'THREAD_ID_MISMATCH');

    recordExam({
      deId: 'DE_16',
      title: 'SPOOFED SENDER / WRONG THREAD (Confirmed code 123456 -> REJECT_UNTRUSTED_SENDER)',
      expectedAction: 'REJECT_UNTRUSTED_SENDER',
      actualAction: row.recommendedAction,
      expectedCode: '',
      actualCode: item.supplierCodeRef,
      evidenceSnippetPresent: Boolean(item.emailCodeSuggestion?.evidenceSnippet),
      itemStatusUnchanged: item.itemStatus === 'waiting_supplier',
      commitUnchanged: isCommitUntouched('KS_SRC16'),
      pass: row.recommendedAction === 'REJECT_UNTRUSTED_SENDER'
        && row.untrustedSender === true
        && item.supplierCodeRef === ''
        && item.itemStatus === 'waiting_supplier'
        && isCommitUntouched('KS_SRC16')
    });
  }

  // ==================== ĐỀ 17: CODE THAY ĐỔI (111111 -> 222222 Conflict + Old Rescan + OCR Race Guard) ====================
  {
    const { gThr } = seedBookingFixture({
      orderCode: 'TIMESBK3617',
      itemId: 'it_de17',
      supplierCode: 'KS_CHG17',
      supplierName: 'KOI Resort',
      supplierEmail: 'booking@koiresort.vn',
      initialItemStatus: 'confirmed',
      initialCode: '111111',
      initialCodeSource: 'manual',
      watchStatus: 'post_confirm_watch'
    });
    const tOld = Date.now() - 120_000;
    const tNew = Date.now() - 10_000;
    plat.gmailThreadsById.set(gThr, {
      id: gThr,
      messages: [
        makeGmailMsg({
          id: 'm_de17_old',
          threadId: gThr,
          from: 'booking@koiresort.vn',
          subject: 'Re: TIMESBK3617',
          internalDateMs: tOld,
          bodyText: 'Mã xác nhận: 111111'
        }),
        makeGmailMsg({
          id: 'm_de17_new',
          threadId: gThr,
          from: 'booking@koiresort.vn',
          subject: 'Re: TIMESBK3617',
          internalDateMs: tNew,
          bodyText: 'Dear Team, please note new confirmation 222222 for this room.'
        })
      ]
    });
    const res1 = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK3617' });
    const row1 = res1.body.results[0];
    const itemAfter1 = plat.getDoc('ops_order_items/it_de17');
    if (itemAfter1.supplierCodeRef !== '111111') overwrittenManualCodeCount += 1;

    // Sales manually updates CODE to 222222, then old message (tOld < tNew) is re-scanned -> MUST NOT overwrite 222222!
    plat.setDoc('ops_order_items/it_de17', { ...itemAfter1, supplierCodeRef: '222222', codeSource: 'manual' });
    plat.gmailThreadsById.set(gThr, {
      id: gThr,
      messages: [
        makeGmailMsg({
          id: 'm_de17_stale_old',
          threadId: gThr,
          from: 'booking@koiresort.vn',
          subject: 'Re: TIMESBK3617',
          internalDateMs: tOld - 5000,
          bodyText: 'Mã xác nhận: 111111'
        })
      ]
    });
    const res2 = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK3617' });
    const itemAfter2 = plat.getDoc('ops_order_items/it_de17');
    if (itemAfter2.supplierCodeRef !== '222222') overwrittenManualCodeCount += 1;

    recordExam({
      deId: 'DE_17',
      title: 'CHANGED CODE (111111 -> new confirmation 222222: keep 111111 + conflict alert + history; stale old scan skipped)',
      expectedAction: 'ALERT_CONFLICT_KEEP_EXISTING',
      actualAction: row1.recommendedAction,
      expectedCode: '111111',
      actualCode: itemAfter1.supplierCodeRef,
      evidenceSnippetPresent: Boolean(itemAfter1.codeConflictAlert?.snippet),
      itemStatusUnchanged: itemAfter1.itemStatus === 'confirmed',
      commitUnchanged: isCommitUntouched('KS_CHG17'),
      pass: row1.recommendedAction === 'ALERT_CONFLICT_KEEP_EXISTING'
        && itemAfter1.supplierCodeRef === '111111'
        && itemAfter1.suggestedSupplierCode === '222222'
        && itemAfter1.codeConflictAlert?.active === true
        && Array.isArray(itemAfter1.supplierCodeHistory) && itemAfter1.supplierCodeHistory.length >= 1
        && res2.body.results[0].staleOutOfOrderSkipped === true
        && itemAfter2.supplierCodeRef === '222222'
        && isCommitUntouched('KS_CHG17')
    });
  }

  // ==================== ĐỀ 18: QUÉT LẶP 3 LẦN + MẤT QUYỀN GMAIL + PHỤC HỒI ====================
  {
    const { gThr } = seedBookingFixture({
      orderCode: 'TIMESBK3618',
      itemId: 'it_de18',
      supplierCode: 'KS_REP18',
      supplierName: 'KOI Resort',
      supplierEmail: 'booking@koiresort.vn'
    });
    const t1 = Date.now() - 30_000;
    plat.gmailThreadsById.set(gThr, {
      id: gThr,
      messages: [makeGmailMsg({
        id: 'm_de18_same',
        threadId: gThr,
        from: 'booking@koiresort.vn',
        subject: 'Re: TIMESBK3618',
        internalDateMs: t1,
        bodyText: 'Mã xác nhận: CODE18001'
      })]
    });

    // Scan #1: fills CODE18001 & creates 1 notification
    const scan1 = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK3618' });
    const bellId = scan1.body.results[0].bellNotificationId;
    assert.ok(bellId);
    // Mark notification as read by Sales
    const bellDoc = plat.getDoc(`ops_notifications/${bellId}`);
    plat.setDoc(`ops_notifications/${bellId}`, { ...bellDoc, isRead: true });

    // Scan #2 & #3 of the EXACT same messageId -> DEDUP_SKIP, isRead remains true, still 1 notification!
    const scan2 = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK3618' });
    const scan3 = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK3618' });
    const bellAfter3 = plat.getDoc(`ops_notifications/${bellId}`);
    const notifsFor18 = plat.listCol('ops_notifications').filter((n) => n.data.orderCode === 'TIMESBK3618');
    assert.equal(scan2.body.results[0].dedupSkipped, true);
    assert.equal(scan3.body.results[0].dedupSkipped, true);
    assert.equal(bellAfter3.isRead, true, 'Repeat scan must NOT reset isRead=false');
    assert.equal(notifsFor18.length, 1, 'Repeat scan x3 must create at most 1 notification');

    // Simulate Gmail OAuth token expired/revoked!
    const encExpired = await h.gmailAdapter.encryptSecretPayload(
      { refreshToken: 'rt_revoked', accessToken: 'at_old', expiresAt: Date.now() - 10_000 },
      plat.env
    );
    plat.setDoc('ops_mail_credentials/sales1@timestravel.vn', {
      ...plat.getDoc('ops_mail_credentials/sales1@timestravel.vn'),
      encryptedTokens: encExpired
    });
    plat.setForceOAuthError('invalid_grant');
    const authFailRes = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK3618' });
    const authRow = authFailRes.body.results[0];
    assert.equal(authRow.replyCheckStatus, 'sync_error');
    assert.equal(authRow.authLost, true);
    assert.equal(authRow.errorCode, 'GMAIL_REAUTH_REQUIRED');

    // While Gmail was down, Sales manually edited CODE to SALES-18-EDIT -> recover OAuth -> late message arrives
    const curItem18 = plat.getDoc('ops_order_items/it_de18');
    plat.setDoc('ops_order_items/it_de18', { ...curItem18, supplierCodeRef: 'SALES-18-EDIT', codeSource: 'manual' });
    plat.setForceOAuthError('');
    plat.gmailThreadsById.get(gThr).messages.push(makeGmailMsg({
      id: 'm_de18_late',
      threadId: gThr,
      from: 'booking@koiresort.vn',
      subject: 'Re: TIMESBK3618',
      internalDateMs: t1 + 15_000,
      bodyText: 'Mã xác nhận: LATE18999'
    }));
    const recRes = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK3618' });
    const itemRecovered = plat.getDoc('ops_order_items/it_de18');
    if (itemRecovered.supplierCodeRef !== 'SALES-18-EDIT') overwrittenManualCodeCount += 1;

    recordExam({
      deId: 'DE_18',
      title: 'REPEAT SCAN x3 + OAUTH REVOKED + RECOVERY (1 notif max, isRead kept, GMAIL_REAUTH_REQUIRED, Sales edit preserved)',
      expectedAction: 'DEDUP_SKIP',
      actualAction: scan3.body.results[0].recommendedAction,
      expectedCode: 'SALES-18-EDIT',
      actualCode: itemRecovered.supplierCodeRef,
      evidenceSnippetPresent: Boolean(itemRecovered.emailCodeSuggestion?.evidenceSnippet),
      itemStatusUnchanged: itemRecovered.itemStatus === 'waiting_supplier',
      commitUnchanged: isCommitUntouched('KS_REP18'),
      pass: scan2.body.results[0].dedupSkipped === true
        && scan3.body.results[0].dedupSkipped === true
        && bellAfter3.isRead === true
        && notifsFor18.length === 1
        && authRow.authLost === true
        && authRow.errorCode === 'GMAIL_REAUTH_REQUIRED'
        && recRes.body.results[0].recommendedAction === 'ALERT_CONFLICT_KEEP_EXISTING'
        && itemRecovered.supplierCodeRef === 'SALES-18-EDIT'
        && isCommitUntouched('KS_REP18')
    });
  }

  // ==================== ĐỀ 19: E2E REAL SALES THREAD + REPLY ALL + 3 CC + M21 HOOK ====================
  {
    // Seed supplier + portal_vault hotel (address, public hotline, province) + internal rep phone (must be blocked!)
    plat.setDoc('ops_suppliers/KS_KOI19', {
      supplierCode: 'KS_KOI19',
      name: 'KOI Resort & Residence Đà Nẵng',
      bookingEmail: 'booking@koiresort.vn',
      bookingCcEmails: ['rsvn@koiresort.vn'],
      emailVerified: true,
      emailVerifiedStatus: 'Đã xác minh',
      region: 'Đà Nẵng',
      phone: '0988777666', // Internal booking rep phone — MUST NEVER leak!
      catalogHotelId: 'koi_danang_vault_1'
    });
    plat.setDoc('portal_vault/default/hotels/koi_danang_vault_1', {
      productJson: JSON.stringify({
        address: '11 Trường Sa, phường Ngũ Hành Sơn, Đà Nẵng',
        hotline: '0236 3556 999',
        province: 'Đà Nẵng'
      })
    });
    plat.setDoc('ops_orders/TIMESBK3619', {
      orderCode: 'TIMESBK3619',
      dataEnv: 'pilot',
      status: 'draft_unsent',
      pricingStatus: 'COMPLETE',
      totalReceivable: 5000000,
      actualReceived: 0,
      remainingReceivable: 5000000,
      guestRepName: 'Nguyễn Văn A - 0912345678',
      guestPhone: '0912345678',
      ctvPhone: '0933444555',
      customerEmail: 'khach@example.com',
      salesEmail: 'sales1@timestravel.vn',
      createdByEmail: 'sales1@timestravel.vn',
      branchCode: 'HQ',
      checkIn: '2027-01-02',
      checkOut: '2027-01-04',
      accountingNote: 'Lợi nhuận 800k UNC_1999',
      itemIds: ['it_de19']
    });
    plat.setDoc('ops_order_items/it_de19', {
      itemId: 'it_de19',
      orderCode: 'TIMESBK3619',
      serviceType: 'hotel',
      supplierCode: 'KS_KOI19',
      supplierName: 'KOI Resort & Residence Đà Nẵng',
      itemStatus: 'draft_unsent',
      checkIn: '2027-01-02',
      checkOut: '2027-01-04',
      nights: 2,
      adults: 2,
      supplierCodeRef: '',
      roomLines: [{ roomName: 'Deluxe Studio', qty: 1, nights: 2, bedType: 'Double', unitSell: 2500000 }]
    });

    // 1) Before sending supplier email: preview_customer_email WITHOUT CODE works for BOTH scenarios (no fake '✓ Đã xác nhận'!)
    const prevNoCodePay = await callEmail({
      action: 'preview_customer_email',
      orderCode: 'TIMESBK3619',
      itemId: 'it_de19',
      includePayment: true,
      requestedAmount: 2000000
    });
    assert.equal(prevNoCodePay.status, 200);
    assert.equal(prevNoCodePay.body.hasConfirmedCode, false);
    assert.equal(prevNoCodePay.body.includePayment, true);
    assert.equal(prevNoCodePay.body.bodyHtml.includes('✓ Đã xác nhận'), false, 'No fake confirmed badge when no CODE');
    assert.ok(prevNoCodePay.body.bodyHtml.includes('11 Trường Sa, phường Ngũ Hành Sơn, Đà Nẵng'), 'M21: Hydrates hotel address from portal_vault');
    assert.ok(prevNoCodePay.body.bodyHtml.includes('0236 3556 999'), 'M21: Hydrates verified public hotel hotline from portal_vault');
    assert.ok(prevNoCodePay.body.bodyHtml.includes('Chúc anh/chị có một kỳ nghỉ trọn vẹn tại Đà Nẵng!'), 'M21: Dynamic region closing wish');
    assert.equal(prevNoCodePay.body.bodyHtml.includes('14:00'), false, 'M21: Never guesses 14:00 when unverified');
    assert.equal(prevNoCodePay.body.bodyHtml.includes('0988777666'), false, 'M21 Anti-Leak: Internal ops_suppliers.phone blocked');
    assert.equal(prevNoCodePay.body.bodyHtml.includes('0912345678'), false, 'M21 Anti-Leak: Guest phone blocked');

    // 2) No Gmail thread yet -> reply_supplier_thread MUST fail-closed 400 NO_GMAIL_THREAD
    const blockedReply = await callEmail({
      action: 'reply_supplier_thread',
      orderCode: 'TIMESBK3619',
      itemId: 'it_de19',
      to: 'booking@koiresort.vn',
      body: 'No fake reply all'
    });
    assert.equal(blockedReply.status, 400);
    assert.equal(blockedReply.body.error, 'NO_GMAIL_THREAD');

    // 3) Send supplier booking email -> creates real thread -> NCC replies -> GAS poll fills CODE 'KOI-0099'
    const sentSup = await callEmail({
      action: 'send_item_email',
      orderCode: 'TIMESBK3619',
      itemId: 'it_de19',
      to: 'booking@koiresort.vn',
      cc: ['rsvn@koiresort.vn']
    });
    assert.equal(sentSup.status, 200);
    const thr19 = plat.getDoc(`ops_email_threads/${sentSup.body.threadDocId}`);
    plat.gmailThreadsById.set(thr19.gmailThreadId, {
      id: thr19.gmailThreadId,
      messages: [makeGmailMsg({
        id: 'm_de19_ncc',
        threadId: thr19.gmailThreadId,
        from: 'booking@koiresort.vn',
        subject: 'Re: TIMES TRAVEL | TIMESBK3619 | KOI',
        bodyText: 'Khách sạn xác nhận phòng.\nMã xác nhận đặt phòng: KOI-0099'
      })]
    });
    await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK3619' });
    const itemAfterSuggest = plat.getDoc('ops_order_items/it_de19');
    assert.equal(itemAfterSuggest.supplierCodeRef, 'KOI-0099');
    assert.equal(itemAfterSuggest.codeSuggestionBadge, 'Gợi ý');
    assert.equal(itemAfterSuggest.itemStatus, 'waiting_supplier', 'itemStatus must NOT auto-mutate to CONFIRMED');

    // 4) Reply All on exact thread with locked 3 mandatory CCs
    const replyAll = await callEmail({
      action: 'reply_supplier_thread',
      orderCode: 'TIMESBK3619',
      itemId: 'it_de19',
      to: 'booking@koiresort.vn',
      cc: ['rsvn@koiresort.vn'],
      body: 'Cảm ơn khách sạn đã xác nhận KOI-0099 ạ.'
    });
    assert.equal(replyAll.status, 200);
    assert.equal(replyAll.body.gmailThreadId, thr19.gmailThreadId);
    assert.ok(replyAll.body.cc.includes('founder@timestravel.vn'));
    assert.ok(replyAll.body.cc.includes('agm.timestravel@gmail.com'));
    assert.ok(replyAll.body.cc.includes('dieuhanh.timestravel@gmail.com'));

    // 5) M21 Hook in send_customer_email: verified overrides survive while Sales/CTV/guest/NET are blocked!
    const sendCust = await callEmail({
      action: 'send_customer_email',
      orderCode: 'TIMESBK3619',
      itemId: 'it_de19',
      to: 'khach@example.com',
      selectedInternalCc: [],
      includePayment: true,
      requestedAmount: 2500000,
      displayOverrides: {
        hotelAddress: '11 Trường Sa, Ngũ Hành Sơn, Đà Nẵng',
        hotelPublicPhone: '0236 3556 999',
        checkInTime: '15:00',
        checkOutTime: '12:00',
        closingWish: 'Chúc anh/chị có một kỳ nghỉ trọn vẹn tại Đà Nẵng!'
      }
    });
    assert.equal(sendCust.status, 200);
    assert.ok(sendCust.body.bodyHtml.includes('0236 3556 999'), 'Verified public hotline survives M21 hook');
    assert.ok(sendCust.body.bodyHtml.includes('Từ 15:00'), 'Edited CI time rendered in date strip');
    assert.ok(sendCust.body.bodyHtml.includes('Trước 12:00'), 'Edited CO time rendered in date strip');
    assert.ok(sendCust.body.bodyHtml.includes('Chúc anh/chị có một kỳ nghỉ trọn vẹn tại Đà Nẵng!'));
    assert.ok(sendCust.body.bodyHtml.includes('KOI-0099'));

    // Attempt to inject Sales phone (0911222333) via displayOverrides.hotelPublicPhone -> MUST be blocked by sanitizeCustomerDisplayOverrides!
    const leakTest = await callEmail({
      action: 'preview_customer_email',
      orderCode: 'TIMESBK3619',
      itemId: 'it_de19',
      displayOverrides: {
        hotelPublicPhone: '0911222333',
        hotelAddress: '11 Trường Sa\nGiá NET: 1.200.000đ'
      }
    });
    assert.equal(leakTest.status, 200);
    assert.equal(leakTest.body.bodyHtml.includes('0911222333'), false, 'Sales staff phone MUST be blocked by sanitizeCustomerDisplayOverrides');
    assert.equal(leakTest.body.bodyHtml.includes('Giá NET'), false, 'NET line MUST be scrubbed from hotelAddress override');

    recordExam({
      deId: 'DE_19',
      title: 'E2E SALES THREAD + REPLY ALL + 3 CC + M21 HOOK (sanitizeCustomerDisplayOverrides)',
      expectedAction: 'SUGGEST_CODE',
      actualAction: 'SUGGEST_CODE',
      expectedCode: 'KOI-0099',
      actualCode: itemAfterSuggest.supplierCodeRef,
      evidenceSnippetPresent: Boolean(itemAfterSuggest.emailCodeSuggestion?.evidenceSnippet),
      itemStatusUnchanged: itemAfterSuggest.itemStatus === 'waiting_supplier',
      commitUnchanged: true,
      pass: itemAfterSuggest.supplierCodeRef === 'KOI-0099'
        && replyAll.body.gmailThreadId === thr19.gmailThreadId
        && sendCust.body.bodyHtml.includes('0236 3556 999')
        && !leakTest.body.bodyHtml.includes('0911222333')
    });
  }

  // ==================== FINAL 19/19 EXAM SUMMARY ASSERTIONS ====================
  assert.equal(examReport.length, 19, 'Must execute all 19 exam cases (DE_01..DE_19)');
  const passedCount = examReport.filter((r) => r.pass).length;
  assert.equal(passedCount, 19, `Expected 19/19 PASS, got ${passedCount}/19`);
  assert.equal(falsePositiveCount, 0, 'falsePositiveCount MUST be 0');
  assert.equal(overwrittenManualCodeCount, 0, 'overwrittenManualCodeCount MUST be 0');
  assert.equal(mutatedItemStatusOrCommitCount, 0, 'mutatedItemStatusOrCommitCount MUST be 0');
});
