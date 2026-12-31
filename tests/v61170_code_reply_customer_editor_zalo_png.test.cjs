'use strict';

/**
 * Times Travel CTV v6.11.70 — Groups 4, 5 & 6 Verification Suite
 *   TC01 (Group 4 UI): resolveCurrentItemSupplierCode (TIMESBK5126 / 669766), Order List hydration,
 *        multi-service selector pills, strict Real Gmail Thread Guard (NO fake Reply All, honest CTA).
 *   TC02 (Group 4 Backend E2E): 400 NO_GMAIL_THREAD fail-closed + complete isolated E2E chain
 *        (send_item_email -> NCC reply CODE auto-suggest -> no overwrite of existing CODE ->
 *         Sales edit -> reply_supplier_thread Reply All + locked 3 CC -> Excel export reads current CODE).
 *   TC03 (Group 5 Editor & Backend): Full 12-field Customer Email Editor live HTML preview +
 *        paymentAmountVnd / transferContent sync & QR invalidation + backend honor & forbidden scrubber.
 *   TC04 (Group 5 Copy & Zalo PNG): Copyable bank/code controls + pure-JS 2x Retina 1280px
 *        renderCustomerConfirmationCardToPngBlob (0 CDN, 0 NET/UNC/phone leak, QR embedded) +
 *        Sao chép ảnh (success + blocked fallback) + Tải PNG (XacNhan_<orderCode>.png).
 *   TC05 (Group 6 Fail-Closed): Attachments in ALL 3 flows (initial Gửi NCC, Reply NCC, Send Customer)
 *        never show success toast on error + QR failure/mismatch fail-closed proof.
 *   TC06 (Hygiene Gate): 0 Unicode Emoji, 0 External CDN, 0 /functions/_lib/ browser import.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 45) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const CDN_RE = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;

const SAMPLE_PDF_B64 = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF').toString('base64');
const SAMPLE_PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89
]);

const SHARED_RSA = (() => {
  const kid = 'kid-v61170-e2e';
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
      updateTime: '2026-12-31T07:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v70-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), { status: 200 });
    }
    if (url.includes('gmail.googleapis.com/gmail/v1/users/me/messages/send')) {
      const body = JSON.parse(init.body || '{}');
      const idx = gmailSent.length + 1;
      const threadId = body.threadId || `gthr_v70_${idx}`;
      gmailSent.push({
        raw: body.raw || '',
        threadId,
        mimeText: Buffer.from(body.raw || '', 'base64url').toString('utf8')
      });
      return new Response(JSON.stringify({ id: `gmsg_v70_${idx}`, threadId }), { status: 200 });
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
      return new Response(JSON.stringify({ writeResults: (body.writes || []).map(() => ({ updateTime: '2026-12-31T07:00:00Z' })) }), { status: 200 });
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
    OPS_GAS_WEBHOOK_SECRET: 'v70-gas-webhook-secret'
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
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const gmailAdapter = await importEsm('functions', '_lib', 'opsGmailAdapter.js');
  const plat = makePlatform(edgeAuth);

  plat.setDoc('ops_system_config/default', {
    activeDataEnv: 'pilot',
    gmailSendMode: 'pilot_allowlist',
    pilotEmailAllowlist: [
      'booking@koiresort.vn',
      'rsvn@koiresort.vn',
      'rsvn@furama.vn',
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

  const callReports = async (payload, jwt = salesJwt) => {
    const res = await reportsMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-reports', jwt, payload),
      env: plat.env,
      fetcher: plat.fetcher
    });
    return { status: res.status, body: await res.json() };
  };

  return { plat, emailMod, reportsMod, gmailAdapter, callEmail, callReports, salesJwt };
}

function withDom(width, height, fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
    win.innerWidth = width;
    win.innerHeight = height;
    const keys = [
      'window', 'document', 'navigator', 'Event', 'Node',
      'HTMLElement', 'Element', 'MouseEvent', 'KeyboardEvent',
      'CustomEvent', 'sessionStorage', 'localStorage', 'FileReader',
      'Blob', 'URL'
    ];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of keys) {
      if (k === 'window' || k === 'document') continue;
      if (win[k]) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
    }
    try {
      await fn(win, win.document);
    } finally {
      for (const k of keys) {
        if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
        else delete globalThis[k];
      }
      try { await win.happyDOM.close(); } catch (_) { /* ignore */ }
    }
  };
}

function makeFakeFile({ name, type, content = 'PDF_SAMPLE_BYTES', size = null, failRead = false }) {
  const bytes = Buffer.from(content, 'utf8');
  return {
    name,
    type,
    size: size !== null ? size : bytes.length,
    async arrayBuffer() {
      if (failRead) throw new Error('Simulated disk read error');
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    }
  };
}

function installCanvasRecorder(doc) {
  const canvases = [];
  const origCreate = doc.createElement.bind(doc);
  doc.createElement = (tagName, ...rest) => {
    const el = origCreate(tagName, ...rest);
    if (String(tagName || '').toLowerCase() === 'canvas') {
      const ops = [];
      const ctx2d = {
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        font: '',
        textAlign: 'left',
        textBaseline: 'top',
        scale(sx, sy) { ops.push({ op: 'scale', sx, sy }); },
        fillRect(x, y, w, h) { ops.push({ op: 'fillRect', x, y, w, h, fillStyle: this.fillStyle }); },
        strokeRect(x, y, w, h) { ops.push({ op: 'strokeRect', x, y, w, h, strokeStyle: this.strokeStyle }); },
        fillText(text, x, y) { ops.push({ op: 'fillText', text: String(text), x, y, fillStyle: this.fillStyle }); },
        measureText(text) { return { width: String(text || '').length * 7 }; },
        beginPath() {},
        moveTo() {},
        lineTo() {},
        quadraticCurveTo() {},
        closePath() {},
        fill() { ops.push({ op: 'fill', fillStyle: this.fillStyle }); },
        stroke() { ops.push({ op: 'stroke', strokeStyle: this.strokeStyle }); },
        drawImage(img, x, y, w, h) { ops.push({ op: 'drawImage', x, y, w, h, src: img?.src || '' }); }
      };
      el.getContext = (kind) => (kind === '2d' ? ctx2d : null);
      el.toBlob = (cb, mime = 'image/png') => {
        cb(new Blob([SAMPLE_PNG_BYTES], { type: mime }));
      };
      el.toDataURL = () => `data:image/png;base64,${SAMPLE_PNG_BYTES.toString('base64')}`;
      el.__recordedOps = ops;
      canvases.push(el);
    }
    return el;
  };
  return {
    canvases,
    restore() {
      doc.createElement = origCreate;
    }
  };
}

// ============================================================================
// TC01: Group 4 UI — TIMESBK5126 (669766) CODE Resolver, Order List Hydration,
//       Multi-Service Pills & Strict Real Gmail Thread Guard (NO Fake Reply All!)
// ============================================================================
test('v6.11.70 [TC01] Group 4 UI: resolveCurrentItemSupplierCode (669766), Order List hydration, multi-service pills & NO Fake Reply All guard', withDom(1366, 768, async (win, doc) => {
  const emailMod = await importEsm('src', 'views', 'ops', 'OpsEmailPreviewView.js');

  // 1) Exhaustive helper checks
  assert.equal(emailMod.resolveCurrentItemSupplierCode({ supplierCodeRef: 'REF01' }, {}), 'REF01');
  assert.equal(emailMod.resolveCurrentItemSupplierCode({ supplierCodes: ['669766', 'ALT02'] }, {}), '669766');
  assert.equal(emailMod.resolveCurrentItemSupplierCode({ bookingCode: 'BK777' }, {}), 'BK777');
  assert.equal(emailMod.resolveCurrentItemSupplierCode({ confirmationCode: 'CONF888' }, {}), 'CONF888');
  assert.equal(emailMod.resolveCurrentItemSupplierCode({ code: 'CD999' }, {}), 'CD999');
  assert.equal(
    emailMod.resolveCurrentItemSupplierCode({}, { primarySupplierCodeRef: '669766' }, []),
    '669766',
    'Must fall back to order.primarySupplierCodeRef when opened from Order List without hydrated items'
  );
  assert.equal(
    emailMod.resolveCurrentItemSupplierCode({}, { supplierCodeRef: '669766' }, []),
    '669766'
  );
  assert.equal(
    emailMod.resolveCurrentItemSupplierCode({}, { supplierCodes: ['669766'] }, []),
    '669766'
  );
  // Multi-service isolation: non-primary sibling with empty code MUST NOT inherit order.primarySupplierCodeRef
  assert.equal(
    emailMod.resolveCurrentItemSupplierCode(
      { itemId: 'it2', supplierCodeRef: '' },
      { primaryItemId: 'it1', primarySupplierCodeRef: '669766' },
      [{ itemId: 'it1', supplierCodeRef: '669766' }, { itemId: 'it2', supplierCodeRef: '' }]
    ),
    '',
    'Sibling service without CODE must not inherit primary service CODE'
  );

  // 2) Open modal from Order List for TIMESBK5126 (items NOT hydrated yet, order has 669766, svc1 has NO Gmail thread, svc2 HAS Gmail thread)
  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  doc.body.appendChild(root);

  const openedNewEmailCalls = [];
  const replyApiCalls = [];
  let detailFetchCount = 0;

  const svc1 = {
    itemId: 'item_5126_1',
    orderCode: 'TIMESBK5126',
    supplierName: 'KOI Resort & Residence Đà Nẵng',
    supplierCodes: ['669766'],
    supplierCodeRef: '', // intentionally empty to prove supplierCodes[0] + order fallback works!
    verifiedSupplierEmail: 'booking@koiresort.vn',
    checkIn: '2027-01-02',
    checkOut: '2027-01-04',
    nights: 2,
    roomLines: [{ roomName: 'Deluxe Studio', qty: 1, nights: 2, bedType: 'Double', unitSell: 23000 }]
  };
  const svc2 = {
    itemId: 'item_5126_2',
    orderCode: 'TIMESBK5126',
    supplierName: 'Furama Resort Đà Nẵng',
    bookingCode: 'FUR888',
    verifiedSupplierEmail: 'rsvn@furama.vn',
    gmailThreadId: 'gthr_furama_2',
    checkIn: '2027-01-04',
    checkOut: '2027-01-06',
    nights: 2,
    roomLines: [{ roomName: 'Garden Deluxe', qty: 1, nights: 2, bedType: 'Twin', unitSell: 30000 }]
  };

  const ctx = {
    doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    bootstrap: { config: { activeDataEnv: 'live' } },
    onToast: () => {},
    onOpenEmailPreview: (args) => { openedNewEmailCalls.push(args); },
    client: {
      getOrderDetail: async (oc) => {
        detailFetchCount += 1;
        assert.equal(oc, 'TIMESBK5126');
        return {
          ok: true,
          order: {
            orderCode: 'TIMESBK5126',
            guestRepName: 'Nguyễn Văn A',
            primarySupplierCodeRef: '669766',
            totalReceivable: 106000,
            actualReceived: 0,
            remainingReceivable: 106000
          },
          items: [svc1, svc2]
        };
      },
      getEmailThread: async (_oc, iid) => {
        if (iid === 'item_5126_2') {
          return {
            ok: true,
            gmailThreadId: 'gthr_furama_2',
            gmailWebUrl: 'https://mail.google.com/mail/u/0/#inbox/gthr_furama_2',
            messages: [{
              direction: 'inbound',
              from: 'Furama RSVN <rsvn@furama.vn>',
              subject: 'Re: FURAMA | TIMESBK5126',
              sentAt: '2026-12-31T04:00:00Z',
              bodyText: 'Xác nhận mã FUR888'
            }]
          };
        }
        // svc1 has NO Gmail thread!
        return { ok: true, thread: null, messages: [] };
      },
      _request: async (path, init) => {
        replyApiCalls.push({ path, init });
        return { ok: true };
      }
    }
  };

  try {
    const ctrl = emailMod.openSupplierReplyModal(ctx, {
      orderCode: 'TIMESBK5126',
      order: {
        orderCode: 'TIMESBK5126',
        primarySupplierCodeRef: '669766',
        primaryServiceName: 'KOI Resort & Residence Đà Nẵng'
      }
      // items intentionally omitted to simulate opening from Order List!
    });
    await tick(60);

    const modal = root.querySelector('[data-ops-modal="supplier-reply"]');
    assert.ok(modal);
    assert.equal(detailFetchCount, 1, 'Must fetch getOrderDetail immediately when opened without hydrated items');

    // Per-item switcher pills rendered for both services with each service's OWN CODE
    const pills = Array.from(modal.querySelectorAll('[data-reply-item-pill]'));
    assert.equal(pills.length, 2);
    assert.ok(pills[0].textContent.includes('669766'));
    assert.ok(pills[1].textContent.includes('FUR888'));

    // svc1 (NO real Gmail thread):
    assert.equal(modal.querySelector('[data-reply-code-status-label="true"]').textContent, 'CODE NCC · ĐÃ XÁC NHẬN');
    assert.equal(modal.querySelector('[data-reply-code-value="true"]').textContent, '669766');
    assert.ok(modal.querySelector('[data-action="open-send-code-customer"]'), 'Gửi CODE cho khách must stay available');

    const warnBox = modal.querySelector('[data-no-gmail-thread-warning="true"]');
    assert.equal(warnBox.hidden, false, 'Honest no-thread warning must be visible');
    assert.ok(warnBox.textContent.includes('Chưa có chuỗi email gửi/nhận với nhà cung cấp trên Gmail cho dịch vụ này. Hệ thống không tạo Reply All giả.'));

    const sendBtn = modal.querySelector('[data-action="send-supplier-reply"]');
    assert.equal(sendBtn.disabled, true, 'Gửi trả lời MUST be disabled when no Gmail thread');
    assert.equal(sendBtn.getAttribute('data-no-gmail-thread'), 'true');
    assert.equal(modal.querySelector('.ops-v69-reply-all-tag').hidden, true, 'Fake Reply All tag MUST be hidden');

    // Attempt click -> 0 API calls
    sendBtn.click();
    await tick(20);
    assert.equal(replyApiCalls.length, 0);

    // Switch to svc2 (HAS real Gmail thread) -> warning disappears, Reply All enabled, CODE = FUR888
    pills[1].click();
    await tick(50);
    assert.equal(modal.querySelector('[data-reply-code-value="true"]').textContent, 'FUR888');
    assert.equal(warnBox.hidden, true, 'Warning hides on service with real Gmail thread');
    assert.equal(sendBtn.disabled, false, 'Gửi trả lời enabled on service with real Gmail thread');
    assert.equal(sendBtn.getAttribute('data-no-gmail-thread'), null);
    assert.equal(modal.querySelector('.ops-v69-reply-all-tag').hidden, false);

    // Switch back to svc1 & test honest CTA "Gửi email mới cho NCC"
    pills[0].click();
    await tick(50);
    const newMailBtn = modal.querySelector('[data-action="open-new-supplier-email"]');
    assert.ok(newMailBtn && newMailBtn.textContent.includes('Gửi email mới cho NCC'));
    newMailBtn.click();
    await tick(20);
    assert.equal(root.querySelector('[data-ops-modal="supplier-reply"]'), null, 'Modal closes on CTA click');
    assert.equal(openedNewEmailCalls.length, 1);
    assert.equal(openedNewEmailCalls[0].orderCode, 'TIMESBK5126');
    assert.equal(openedNewEmailCalls[0].itemId, 'item_5126_1');
    assert.equal(openedNewEmailCalls[0].mode, 'compose');

    // Re-open svc1 & verify "Gửi CODE cho khách" still transitions cleanly with CODE 669766
    emailMod.openSupplierReplyModal(ctx, {
      orderCode: 'TIMESBK5126',
      itemId: 'item_5126_1',
      order: { orderCode: 'TIMESBK5126', guestRepName: 'Nguyễn Văn A', primarySupplierCodeRef: '669766' },
      item: svc1,
      items: [svc1]
    });
    await tick(40);
    root.querySelector('[data-action="open-send-code-customer"]').click();
    await tick(30);
    const custModal = root.querySelector('[data-ops-modal="customer-email"]');
    assert.ok(custModal);
    assert.equal(custModal.querySelector('[data-customer-modal-code-pill="true"]').textContent, '669766');

    ctrl.close();
  } finally {
    root.remove();
  }
}));

// ============================================================================
// TC02: Group 4 Backend Isolated Complete E2E Chain (0 real emails) +
//       400 NO_GMAIL_THREAD Fail-Closed + Excel Export Reads Current CODE
// ============================================================================
test('v6.11.70 [TC02] Group 4 Backend E2E: 400 NO_GMAIL_THREAD, send_item_email -> NCC reply CODE -> no overwrite -> Sales edit -> Reply All locked 3 CC -> Excel export reads current CODE', async () => {
  const { plat, callEmail, callReports } = await setupApiEnv();

  plat.setDoc('ops_orders/TIMESBK5126', {
    orderCode: 'TIMESBK5126',
    dataEnv: 'pilot',
    status: 'draft_unsent',
    guestRepName: 'Nguyễn Văn A',
    salesEmail: 'sales1@timestravel.vn',
    createdByEmail: 'sales1@timestravel.vn',
    branchCode: 'HQ',
    checkIn: '2027-01-02',
    checkOut: '2027-01-04',
    totalReceivable: 1000000,
    actualReceived: 0,
    remainingReceivable: 1000000,
    itemIds: ['item_5126_a', 'item_5126_b']
  });
  plat.setDoc('ops_order_items/item_5126_a', {
    itemId: 'item_5126_a',
    orderCode: 'TIMESBK5126',
    serviceType: 'hotel',
    supplierCode: 'KS_KOI',
    supplierName: 'KOI Resort & Residence Đà Nẵng',
    itemStatus: 'draft_unsent',
    checkIn: '2027-01-02',
    checkOut: '2027-01-04',
    nights: 2,
    adults: 2,
    supplierCodeRef: '',
    roomLines: [{ roomName: 'Deluxe Studio', qty: 1, nights: 2, bedType: 'Double', unitSell: 500000 }]
  });
  plat.setDoc('ops_order_items/item_5126_b', {
    itemId: 'item_5126_b',
    orderCode: 'TIMESBK5126',
    serviceType: 'hotel',
    supplierCode: 'KS_FURAMA',
    supplierName: 'Furama Resort Đà Nẵng',
    itemStatus: 'confirmed',
    checkIn: '2027-01-04',
    checkOut: '2027-01-06',
    nights: 2,
    adults: 2,
    supplierCodeRef: 'KEEP999',
    codeSource: 'manual',
    roomLines: [{ roomName: 'Garden Deluxe', qty: 1, nights: 2, bedType: 'Twin', unitSell: 500000 }]
  });

  // 1) Attempting reply_supplier_thread BEFORE any real Gmail thread -> MUST fail closed 400 NO_GMAIL_THREAD!
  const noThreadRes = await callEmail({
    action: 'reply_supplier_thread',
    orderCode: 'TIMESBK5126',
    itemId: 'item_5126_a',
    to: 'booking@koiresort.vn',
    body: 'Trying fake reply all without thread'
  });
  assert.equal(noThreadRes.status, 400);
  assert.equal(noThreadRes.body.error, 'NO_GMAIL_THREAD');
  assert.equal(plat.gmailSent.length, 0, 'Must send 0 Gmail messages when thread missing');

  // 2) send_item_email for item_5126_a & item_5126_b -> creates real Gmail threads
  const sendA = await callEmail({
    action: 'send_item_email',
    orderCode: 'TIMESBK5126',
    itemId: 'item_5126_a',
    to: 'booking@koiresort.vn',
    cc: ['rsvn@koiresort.vn']
  });
  assert.equal(sendA.status, 200);
  const thrA = plat.getDoc(`ops_email_threads/${sendA.body.threadDocId}`);
  assert.ok(thrA?.gmailThreadId);

  const sendB = await callEmail({
    action: 'send_item_email',
    orderCode: 'TIMESBK5126',
    itemId: 'item_5126_b',
    to: 'rsvn@furama.vn'
  });
  assert.equal(sendB.status, 200);
  const thrB = plat.getDoc(`ops_email_threads/${sendB.body.threadDocId}`);
  assert.ok(thrB?.gmailThreadId);

  // 3) Simulate NCC replies: item_5126_a gets CODE 669766 (empty -> auto-fills with Gợi ý);
  //    item_5126_b gets DIFFERENT CODE DIFF111 (existing KEEP999 -> NEVER overwritten!)
  const b64u = (str) => Buffer.from(str, 'utf8').toString('base64url');
  plat.gmailThreadsById.set(thrA.gmailThreadId, {
    id: thrA.gmailThreadId,
    messages: [{
      id: 'in_5126_a',
      threadId: thrA.gmailThreadId,
      internalDate: String(Date.now()),
      snippet: 'Mã xác nhận: 669766',
      payload: {
        mimeType: 'text/plain',
        headers: [
          { name: 'From', value: 'booking@koiresort.vn' },
          { name: 'Subject', value: 'Re: TIMES TRAVEL | TIMESBK5126 | KOI RESORT' },
          { name: 'Message-ID', value: '<koi-reply-5126@koiresort.vn>' }
        ],
        body: { data: b64u('Dear Team,\nKhách sạn xác nhận phòng.\nMã xác nhận: 669766\nTrân trọng.') }
      }
    }]
  });
  plat.gmailThreadsById.set(thrB.gmailThreadId, {
    id: thrB.gmailThreadId,
    messages: [{
      id: 'in_5126_b',
      threadId: thrB.gmailThreadId,
      internalDate: String(Date.now()),
      snippet: 'Confirmation Code: DIFF111',
      payload: {
        mimeType: 'text/plain',
        headers: [
          { name: 'From', value: 'rsvn@furama.vn' },
          { name: 'Subject', value: 'Re: TIMES TRAVEL | TIMESBK5126 | FURAMA' },
          { name: 'Message-ID', value: '<fur-reply-5126@furama.vn>' }
        ],
        body: { data: b64u('Dear Team,\nConfirmation Code: DIFF111\nRegards.') }
      }
    }]
  });

  const syncRes = await callEmail({ action: 'sync_supplier_replies', orderCode: 'TIMESBK5126' });
  assert.equal(syncRes.status, 200);

  const itemAAfterSync = plat.getDoc('ops_order_items/item_5126_a');
  assert.equal(itemAAfterSync.supplierCodeRef, '669766', 'Empty CODE auto-fills 669766 on exact item');
  assert.equal(itemAAfterSync.codeSuggestionBadge, 'Gợi ý');

  const itemBAfterSync = plat.getDoc('ops_order_items/item_5126_b');
  assert.equal(itemBAfterSync.supplierCodeRef, 'KEEP999', 'Existing different CODE MUST NEVER be overwritten');
  assert.equal(itemBAfterSync.suggestedSupplierCode, 'DIFF111');
  assert.equal(itemBAfterSync.codeSuggestionPending, true);

  // 4) Sales edits CODE to 669766-A & sends Reply All on exact thread with locked 3 CC
  const replyRes = await callEmail({
    action: 'reply_supplier_thread',
    orderCode: 'TIMESBK5126',
    itemId: 'item_5126_a',
    to: 'booking@koiresort.vn',
    cc: ['rsvn@koiresort.vn'], // intentionally omits mandatory 3 CCs to prove server locks them
    body: 'Em đã nhận CODE 669766-A. Cảm ơn khách sạn ạ!',
    confirmCode: '669766-A'
  });
  assert.equal(replyRes.status, 200);
  assert.equal(replyRes.body.sent, true);
  assert.equal(replyRes.body.gmailThreadId, thrA.gmailThreadId, 'Reply All must stay in exact Gmail thread');
  assert.equal(replyRes.body.supplierCodeRef, '669766-A');
  assert.ok(replyRes.body.cc.includes('founder@timestravel.vn'));
  assert.ok(replyRes.body.cc.includes('agm.timestravel@gmail.com'));
  assert.ok(replyRes.body.cc.includes('dieuhanh.timestravel@gmail.com'));
  assert.ok(replyRes.body.cc.includes('rsvn@koiresort.vn'));

  const itemAConfirmed = plat.getDoc('ops_order_items/item_5126_a');
  assert.equal(itemAConfirmed.supplierCodeRef, '669766-A');
  assert.equal(itemAConfirmed.codeConfirmedBySales, true);

  // 5) Excel export helper (ops-reports excel_export_data) reads the exact current CODEs!
  const exportRes = await callReports({ action: 'excel_export_data', dataEnv: 'pilot' });
  assert.equal(exportRes.status, 200);
  const allRows = (exportRes.body?.sheets || []).flatMap((sh) => sh.rows || []);
  const orderRow = allRows.find((r) => r.orderCode === 'TIMESBK5126');
  assert.ok(orderRow, 'TIMESBK5126 must appear in Excel export dataset');
  const exportedCodeStr = String(orderRow.supplierCodeRef || orderRow.primarySupplierCodeRef || '');
  assert.ok(exportedCodeStr.includes('669766-A'), `Excel export must include updated CODE 669766-A, got: ${exportedCodeStr}`);
});

// ============================================================================
// TC03: Group 5 — Full 12-Field Customer Email Editor + Backend Honor & Scrubber
// ============================================================================
test('v6.11.70 [TC03] Group 5: Full 12-field Customer Email Editor updates live preview, invalidates QR, & backend honors edits while scrubbing NET/UNC/phone', withDom(1366, 768, async (win, doc) => {
  const emailMod = await importEsm('src', 'views', 'ops', 'OpsEmailPreviewView.js');
  const { plat, callEmail } = await setupApiEnv();

  plat.setDoc('ops_orders/TIMESBK5127', {
    orderCode: 'TIMESBK5127',
    dataEnv: 'pilot',
    status: 'confirmed',
    pricingStatus: 'COMPLETE',
    guestRepName: 'Nguyễn Văn A',
    customerEmail: 'khach@example.com',
    salesEmail: 'sales1@timestravel.vn',
    createdByEmail: 'sales1@timestravel.vn',
    branchCode: 'HQ',
    totalReceivable: 2500000,
    actualReceived: 500000,
    remainingReceivable: 2000000,
    accountingNote: 'SECRET_ACC_NOTE_5127',
    itemIds: ['item_5127_1']
  });
  plat.setDoc('ops_order_items/item_5127_1', {
    itemId: 'item_5127_1',
    orderCode: 'TIMESBK5127',
    serviceType: 'hotel',
    supplierName: 'KOI Resort & Residence Đà Nẵng',
    supplierCodeRef: '669766',
    checkIn: '2027-01-02',
    checkOut: '2027-01-04',
    nights: 2,
    adults: 2,
    children: 1,
    childAgesText: '8',
    entitlements: 'Ăn sáng',
    itemStatus: 'confirmed',
    roomLines: [{ roomName: 'Deluxe Studio', qty: 1, nights: 2, bedType: 'Double', unitSell: 1250000 }]
  });

  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  doc.body.appendChild(root);

  const sentPayloads = [];
  const ctx = {
    doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    bootstrap: { config: { activeDataEnv: 'live' } },
    onToast: () => {},
    client: {
      createTingeeDynamicQr: async (args) => ({ ok: true, paymentIntentId: `pi_${args.amount}`, amount: args.amount, qrCode: '' }),
      sendCustomerEmail: async (payload) => {
        sentPayloads.push(payload);
        // Forward directly to real backend handler to verify end-to-end honor + scrubbing!
        const res = await callEmail({ action: 'send_customer_email', ...payload });
        assert.equal(res.status, 200, `Backend rejected edited email: ${JSON.stringify(res.body)}`);
        return res.body;
      }
    }
  };

  try {
    const ctrl = emailMod.openCustomerEmailModal(ctx, {
      orderCode: 'TIMESBK5127',
      itemId: 'item_5127_1',
      order: plat.getDoc('ops_orders/TIMESBK5127'),
      item: plat.getDoc('ops_order_items/item_5127_1'),
      items: [plat.getDoc('ops_order_items/item_5127_1')],
      defaultMode: 'confirm_payment'
    });
    await tick(40);

    const modal = root.querySelector('[data-ops-modal="customer-email"]');
    // Generate initial QR for 2.000.000
    modal.querySelector('[data-action="generate-customer-qr"]').click();
    await tick(40);
    assert.ok(modal.querySelector('[data-customer-qr-chip="true"]'));

    // Toggle Chỉnh sửa -> verify ALL 12 fields exist
    modal.querySelector('[data-action="toggle-edit-customer-body"]').click();
    const editor = modal.querySelector('[data-cust-modal-editor="true"]');
    assert.equal(editor.hidden, false);

    const setField = (name, val) => {
      const el = modal.querySelector(`[data-cust-modal-field="${name}"]`);
      assert.ok(el, `Editor field ${name} must exist`);
      el.value = val;
      el.dispatchEvent(new win.Event('input', { bubbles: true }));
    };

    // Edit EVERY visible field, including forbidden phone/NET/UNC baits!
    setField('guestRepName', 'Trần Minh Quân 0905123456');
    setField('supplierName', 'InterContinental Đà Nẵng Sun Peninsula');
    setField('code', 'ICDN8899');
    setField('stayDatesText', '10/03/2027 - 12/03/2027 · 2 đêm nghỉ dưỡng');
    setField('roomInfoText', '2 phòng Classic Ocean View · 1 Double + 1 Twin');
    setField('guestCountText', '4 người lớn · 2 trẻ em (5 tuổi, 9 tuổi)');
    setField('entitlementsText', 'Buffet sáng + Đưa đón sân bay');
    setField('specialRequestText', 'Ưu tiên phòng thông nhau.\nGiá NET: 1.500.000đ\nUNC_9988');
    setField('greeting', 'Thân gửi gia đình anh Trần Minh Quân,');
    setField('footerNote', 'Quý khách vui lòng mang theo CCCD khi nhận phòng. SĐT: 0912345678');
    setField('paymentAmountVnd', '1.500.000');
    setField('transferContent', 'TIMESBK5127 DOT 1');
    await tick(30);

    // Editing paymentAmountVnd synced with requestedAmount AND invalidated old QR immediately!
    assert.equal(modal.querySelector('[data-cust-modal-field="requestedAmount"]').value, '1.500.000');
    assert.equal(modal.querySelector('[data-customer-qr-chip="true"]'), null, 'Stale QR must be invalidated immediately');

    // Re-generate QR for new amount & transferContent
    modal.querySelector('[data-action="generate-customer-qr"]').click();
    await tick(40);
    assert.ok(modal.querySelector('[data-customer-qr-chip="true"]').textContent.includes('1.500.000đ'));

    // Live HTML preview shows EVERY edited field & ZERO leaks!
    const html = modal.querySelector('[data-cust-html-preview="true"]').innerHTML;
    assert.ok(html.includes('Trần Minh Quân'));
    assert.ok(html.includes('InterContinental Đà Nẵng Sun Peninsula'));
    assert.ok(html.includes('ICDN8899'));
    assert.ok(html.includes('10/03/2027 - 12/03/2027 · 2 đêm nghỉ dưỡng'));
    assert.ok(html.includes('2 phòng Classic Ocean View · 1 Double + 1 Twin'));
    assert.ok(html.includes('4 người lớn · 2 trẻ em (5 tuổi, 9 tuổi)'));
    assert.ok(html.includes('Buffet sáng + Đưa đón sân bay'));
    assert.ok(html.includes('Ưu tiên phòng thông nhau.'));
    assert.ok(html.includes('Thân gửi gia đình anh Trần Minh Quân,'));
    assert.ok(html.includes('Quý khách vui lòng mang theo CCCD khi nhận phòng.'));
    assert.ok(html.includes('1.500.000 đ'));
    assert.ok(html.includes('TIMESBK5127 DOT 1'));
    // ZERO leaks!
    assert.equal(html.includes('0905123456'), false, 'Phone in guestRepName must be scrubbed');
    assert.equal(html.includes('0912345678'), false, 'Phone in footerNote must be scrubbed');
    assert.equal(html.includes('Giá NET'), false, 'NET in specialRequest must be scrubbed');
    assert.equal(html.includes('UNC_9988'), false, 'UNC in specialRequest must be scrubbed');
    assert.equal(html.includes('SECRET_ACC_NOTE_5127'), false);

    // Send email -> verify backend response HTML ALSO honors all 12 edits & scrubs forbidden content!
    modal.querySelector('[data-action="send-customer-modal-email"]').click();
    await tick(60);

    assert.equal(sentPayloads.length, 1);
    assert.equal(sentPayloads[0].requestedAmount, 1500000);
    assert.equal(sentPayloads[0].transferContent, 'TIMESBK5127 DOT 1');
    assert.equal(sentPayloads[0].displayOverrides.code, 'ICDN8899');

    // Verify actual MIME sent via Gmail in backend!
    assert.equal(plat.gmailSent.length, 1);
    const outboxDocs = plat.listCol('ops_outbound_outbox');
    assert.equal(outboxDocs.length, 1);
    assert.equal(outboxDocs[0].data.requestedAmount, 1500000);
    assert.equal(outboxDocs[0].data.transferContent, 'TIMESBK5127 DOT 1');
    assert.ok(outboxDocs[0].data.bodyText.includes('ICDN8899'));
    assert.ok(outboxDocs[0].data.bodyText.includes('InterContinental Đà Nẵng Sun Peninsula'));
    assert.ok(outboxDocs[0].data.bodyText.includes('TIMESBK5127 DOT 1'));
    assert.equal(outboxDocs[0].data.bodyText.includes('0905123456'), false);
    assert.equal(outboxDocs[0].data.bodyText.includes('0912345678'), false);
    assert.equal(outboxDocs[0].data.bodyText.includes('Giá NET'), false);
    assert.equal(outboxDocs[0].data.bodyText.includes('UNC_9988'), false);

    ctrl.close();
  } finally {
    root.remove();
  }
}));

// ============================================================================
// TC04: Group 5 — Copyable Bank/Code Controls + Pure-JS 2x Retina 1280px PNG
//       (renderCustomerConfirmationCardToPngBlob, Sao chép ảnh, Tải PNG)
// ============================================================================
test('v6.11.70 [TC04] Group 5: Copyable Bank/Code controls, pure-JS 1280px 2x PNG canvas (0 NET/UNC/phone leak, QR embedded), Sao chép ảnh & Tải PNG', withDom(1366, 768, async (win, doc) => {
  const emailMod = await importEsm('src', 'views', 'ops', 'OpsEmailPreviewView.js');
  const qrMod = await importEsm('src', 'utils', 'OpsVietQr.js');

  // Verify CSS preserves user-select: text on preview frame
  const cssSrc = readRepo('assets/ops-workspace.css');
  assert.match(cssSrc, /\.ops-v69-html-preview-frame[\s\S]*?user-select:\s*text/i);

  const recorder = installCanvasRecorder(doc);
  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  doc.body.appendChild(root);

  const copiedTexts = [];
  const copiedClipboardItems = [];
  let blockImageClipboard = false;
  const toasts = [];
  const downloadedFiles = [];

  class FakeClipboardItem {
    constructor(map) { this.map = map; }
  }
  const origClipboardItem = globalThis.ClipboardItem;
  globalThis.ClipboardItem = FakeClipboardItem;
  win.ClipboardItem = FakeClipboardItem;

  Object.defineProperty(win.navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async (t) => { copiedTexts.push(String(t)); },
      write: async (items) => {
        if (blockImageClipboard) throw new Error('NotAllowedError');
        copiedClipboardItems.push(items);
      }
    }
  });

  const origCreateObjectURL = win.URL.createObjectURL;
  const origRevokeObjectURL = win.URL.revokeObjectURL;
  win.URL.createObjectURL = () => 'blob:https://ctv.timestravel.vn/fake-png-url';
  win.URL.revokeObjectURL = () => {};
  const origAppend = doc.body.appendChild.bind(doc.body);
  doc.body.appendChild = (node) => {
    if (node?.tagName === 'A' && node.getAttribute?.('data-downloaded-png')) {
      downloadedFiles.push({ filename: node.download, href: node.href });
    }
    return origAppend(node);
  };

  try {
    // 1) Direct test of renderCustomerConfirmationCardToPngBlob with dirty input + QR payload
    const builtQr = qrMod.buildVietQrPayload({
      dataEnv: 'live',
      bankAccount: qrMod.OFFICIAL_COMPANY_MB_ACCOUNT,
      amount: 3900000,
      orderCode: 'TIMESBK5126',
      allowOverRemaining: true
    });
    assert.equal(builtQr.ok, true);

    const pngBlob = await emailMod.renderCustomerConfirmationCardToPngBlob({
      orderCode: 'TIMESBK5126',
      hasCode: true,
      code: '669766',
      supplierName: 'KOI Resort & Residence Đà Nẵng',
      guestName: 'Nguyễn Văn A 0905123456',
      greetingLine: 'Kính gửi anh/chị Nguyễn Văn A,',
      introText: 'Times Travel xin xác nhận đặt phòng.',
      checkInDate: '02/01/2027',
      checkInWeekday: 'Thứ Bảy',
      checkOutDate: '04/01/2027',
      checkOutWeekday: 'Thứ Hai',
      nights: 2,
      detailRows: [
        ['Khách nhận phòng', 'Nguyễn Văn A 0905123456'],
        ['Hạng phòng', '1 phòng Deluxe Studio']
      ],
      specialRequestText: 'Tầng cao.\nGiá NET: 2.000.000đ\nUNC_5512',
      footerNote: 'Mang theo CCCD.',
      isPaymentTemplate: true,
      payAmount: 3900000,
      transferContent: 'TIMESBK5126',
      includeQr: true,
      qrPayload: builtQr.qrPayload
    }, '', { doc });

    assert.ok(pngBlob instanceof Blob);
    assert.equal(pngBlob.type, 'image/png');
    assert.ok(pngBlob.size > 0);

    const drawCanvas = recorder.canvases[recorder.canvases.length - 1];
    assert.equal(drawCanvas.width, 1280, 'Canvas must be 2x Retina 1280px wide');
    const ops = drawCanvas.__recordedOps;
    assert.ok(ops.some((o) => o.op === 'fillRect' && o.fillStyle === '#9B1D3D'), 'Must draw burgundy top bar');
    const allTexts = ops.filter((o) => o.op === 'fillText').map((o) => o.text).join('\n');
    assert.ok(allTexts.includes('TIMES TRAVEL'));
    assert.ok(allTexts.includes('timestravel.vn'));
    assert.ok(allTexts.includes('669766'));
    assert.ok(allTexts.includes('9991995119999'));
    assert.ok(allTexts.includes('CTY TNHH TIMES TRAVEL VIET NAM'));
    assert.ok(allTexts.includes('MB Bank – Chi nhánh Việt Trì'));
    assert.ok(allTexts.includes('TIMESBK5126'));
    assert.ok(allTexts.includes('Quét mã VietQR để chuyển khoản nhanh'));
    // ZERO NET/UNC/phone leak on canvas!
    assert.equal(allTexts.includes('0905123456'), false, 'PNG canvas must NEVER leak guest phone');
    assert.equal(allTexts.includes('Giá NET'), false, 'PNG canvas must NEVER leak NET');
    assert.equal(allTexts.includes('UNC_5512'), false, 'PNG canvas must NEVER leak UNC');
    // QR modules drawn as black fillRects!
    const qrModuleRects = ops.filter((o) => o.op === 'fillRect' && o.fillStyle === '#111827');
    assert.ok(qrModuleRects.length > 50, 'Must draw crisp QR matrix modules directly on canvas');

    // 2) Interactive modal controls: Sao chép số TK, Sao chép nội dung CK, Sao chép CODE, Sao chép ảnh, Tải PNG
    const ctrl = emailMod.openCustomerEmailModal({
      doc,
      actor: { email: 'sales1@timestravel.vn', staffRole: 'sales' },
      bootstrap: { config: { activeDataEnv: 'live' } },
      onToast: (m, t) => toasts.push({ m, t }),
      client: { sendCustomerEmail: async () => ({ ok: true }) }
    }, {
      orderCode: 'TIMESBK5126',
      itemId: 'item_5126_1',
      order: {
        orderCode: 'TIMESBK5126',
        guestRepName: 'Nguyễn Văn A',
        primarySupplierCodeRef: '669766',
        totalReceivable: 3900000,
        actualReceived: 0,
        remainingReceivable: 3900000
      },
      item: {
        itemId: 'item_5126_1',
        supplierName: 'KOI Resort & Residence Đà Nẵng',
        supplierCodes: ['669766'],
        checkIn: '2027-01-02',
        checkOut: '2027-01-04',
        nights: 2,
        roomLines: [{ roomName: 'Deluxe Studio', qty: 1, nights: 2, bedType: 'Double', unitSell: 1950000 }]
      },
      defaultMode: 'confirm_payment'
    });
    await tick(40);

    const modal = root.querySelector('[data-ops-modal="customer-email"]');
    modal.querySelector('[data-action="copy-bank-account"]').click();
    modal.querySelector('[data-action="copy-transfer-content"]').click();
    modal.querySelector('[data-action="copy-supplier-code"]').click();
    await tick(25);
    assert.deepEqual(copiedTexts, ['9991995119999', 'TIMESBK5126', '669766']);

    // Sao chép ảnh (success path)
    modal.querySelector('[data-action="copy-customer-card-png"]').click();
    await tick(40);
    assert.equal(copiedClipboardItems.length, 1);
    assert.ok(copiedClipboardItems[0][0].map['image/png'] instanceof Blob);
    assert.ok(toasts.some((t) => t.t === 'success' && t.m.includes('Zalo')));

    // Sao chép ảnh (blocked clipboard fallback -> honest error, NO success toast!)
    const prevSuccessCount = toasts.filter((t) => t.t === 'success').length;
    blockImageClipboard = true;
    modal.querySelector('[data-action="copy-customer-card-png"]').click();
    await tick(40);
    assert.equal(toasts.filter((t) => t.t === 'success').length, prevSuccessCount, 'Blocked clipboard must NOT fire success toast');
    assert.equal(modal.querySelector('[data-customer-modal-feedback="true"]').hidden, false);
    assert.ok(modal.querySelector('[data-customer-modal-feedback="true"]').textContent.includes('Tải PNG'));

    // Tải PNG -> downloads XacNhan_TIMESBK5126.png
    modal.querySelector('[data-action="download-customer-card-png"]').click();
    await tick(40);
    assert.equal(downloadedFiles.length, 1);
    assert.equal(downloadedFiles[0].filename, 'XacNhan_TIMESBK5126.png');

    ctrl.close();
  } finally {
    doc.body.appendChild = origAppend;
    win.URL.createObjectURL = origCreateObjectURL;
    win.URL.revokeObjectURL = origRevokeObjectURL;
    if (origClipboardItem === undefined) delete globalThis.ClipboardItem;
    else globalThis.ClipboardItem = origClipboardItem;
    recorder.restore();
    root.remove();
  }
}));

// ============================================================================
// TC05: Group 6 — QR & Real Attachments Fail-Closed Proof Across ALL 3 Flows
// ============================================================================
test('v6.11.70 [TC05] Group 6: Fail-closed attachments in ALL 3 flows (0 false success toast) & QR failure/mismatch rejection', withDom(1366, 768, async (win, doc) => {
  const emailMod = await importEsm('src', 'views', 'ops', 'OpsEmailPreviewView.js');
  const { plat, callEmail } = await setupApiEnv();

  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  const host = doc.createElement('div');
  root.appendChild(host);
  doc.body.appendChild(root);

  const origFR = globalThis.FileReader;
  globalThis.FileReader = undefined;

  try {
    // 1) Initial Gửi NCC: bad attachment blocks send & API failure NEVER shows success toast
    const toasts1 = [];
    let sendItemCalls = 0;
    const dispose1 = emailMod.renderOpsEmailPreviewView(host, {
      doc,
      actor: { email: 'sales1@timestravel.vn', staffRole: 'sales' },
      bootstrap: { config: { activeDataEnv: 'live', gmailSendMode: 'live' } },
      onToast: (m, t) => toasts1.push({ m, t }),
      onOpenOrderDetail: () => {},
      navigate: () => {},
      client: {
        previewBookingEmail: async () => ({
          preview: {
            subject: 'TIMES TRAVEL | TIMESBK7001 | KOI',
            bodyText: 'Dear Team,\n- Mã nội bộ: TIMESBK7001',
            to: 'booking@koiresort.vn',
            supplierCc: [],
            supplierEmailVerified: true,
            itemStatus: 'draft_unsent',
            dataEnv: 'live',
            cc: []
          }
        }),
        sendItemEmail: async () => {
          sendItemCalls += 1;
          throw new Error('Backend rejected attachment');
        }
      }
    }, { orderCode: 'TIMESBK7001', itemId: 'item_7001', items: [{ itemId: 'item_7001', supplierName: 'KOI' }] });
    await tick(60);

    const supPanel = host.querySelector('[data-email-panel="supplier"]');
    const fInp1 = supPanel.querySelector('[data-attachment-input="true"]');
    Object.defineProperty(fInp1, 'files', {
      configurable: true,
      value: [makeFakeFile({ name: 'bad.exe', type: 'application/octet-stream', content: 'MZ' })]
    });
    fInp1.dispatchEvent(new win.Event('change', { bubbles: true }));
    await tick(30);
    supPanel.querySelector('[data-email-action="send"]').click();
    await tick(30);
    assert.equal(sendItemCalls, 0, 'Initial Gửi NCC must block send when attachment picker has error');
    assert.equal(toasts1.filter((t) => t.t === 'success').length, 0);

    // Clear with valid file -> API rejects -> NEVER fires success toast!
    Object.defineProperty(fInp1, 'files', {
      configurable: true,
      value: [makeFakeFile({ name: 'ok.pdf', type: 'application/pdf', content: 'PDF' })]
    });
    fInp1.dispatchEvent(new win.Event('change', { bubbles: true }));
    await tick(30);
    supPanel.querySelector('[data-email-action="send"]').click();
    await tick(40);
    assert.equal(sendItemCalls, 1);
    assert.equal(toasts1.filter((t) => t.t === 'success').length, 0, 'Initial Gửi NCC failure MUST NEVER fire success toast');
    dispose1();

    // 2) Reply NCC: API failure NEVER fires success toast & keeps modal open
    const toasts2 = [];
    const replyCtrl = emailMod.openSupplierReplyModal({
      doc,
      actor: { email: 'sales1@timestravel.vn', staffRole: 'sales' },
      bootstrap: { config: { activeDataEnv: 'live' } },
      onToast: (m, t) => toasts2.push({ m, t }),
      client: {
        getEmailThread: async () => ({
          ok: true,
          gmailThreadId: 'gthr_7002',
          messages: [{ direction: 'inbound', from: 'booking@koiresort.vn', subject: 'Re: KOI', bodyText: 'OK' }]
        }),
        _request: async () => { throw new Error('Simulated Gmail failure'); }
      }
    }, {
      orderCode: 'TIMESBK7002',
      itemId: 'item_7002',
      order: { orderCode: 'TIMESBK7002', primarySupplierCodeRef: 'C7002' },
      item: { itemId: 'item_7002', supplierName: 'KOI', supplierCodeRef: 'C7002', gmailThreadId: 'gthr_7002', verifiedSupplierEmail: 'booking@koiresort.vn' }
    });
    await tick(50);
    const replyModal = root.querySelector('[data-ops-modal="supplier-reply"]');
    replyModal.querySelector('[data-action="send-supplier-reply"]').click();
    await tick(40);
    assert.equal(toasts2.filter((t) => t.t === 'success').length, 0, 'Reply NCC error MUST NEVER fire success toast');
    assert.ok(root.querySelector('[data-ops-modal="supplier-reply"]'), 'Reply modal must stay open on error');
    assert.equal(replyModal.querySelector('[data-reply-feedback="true"]').hidden, false);
    replyCtrl.close();

    // 3) Send Customer: QR generation failure ({ ok: false } OR throw) NEVER attaches broken/fake QR + API failure NEVER shows success toast
    const toasts3 = [];
    let qrFailMode = 'ok_false';
    const custCtrl = emailMod.openCustomerEmailModal({
      doc,
      actor: { email: 'sales1@timestravel.vn', staffRole: 'sales' },
      bootstrap: { config: { activeDataEnv: 'live' } },
      onToast: (m, t) => toasts3.push({ m, t }),
      client: {
        createTingeeDynamicQr: async () => {
          if (qrFailMode === 'ok_false') return { ok: false, error: 'TINGEE_DOWN', message: 'Cổng tạo QR tạm gián đoạn.' };
          throw new Error('Network error during QR generation');
        },
        sendCustomerEmail: async () => { throw new Error('Simulated SMTP error'); }
      }
    }, {
      orderCode: 'TIMESBK7003',
      itemId: 'item_7003',
      order: {
        orderCode: 'TIMESBK7003',
        guestRepName: 'Nguyễn Văn A',
        customerEmail: 'khach@example.com',
        totalReceivable: 500000,
        actualReceived: 0,
        remainingReceivable: 500000
      },
      item: {
        itemId: 'item_7003',
        supplierName: 'KOI',
        supplierCodeRef: 'C7003',
        checkIn: '2027-01-02',
        checkOut: '2027-01-04',
        nights: 2,
        roomLines: [{ roomName: 'Deluxe', qty: 1, nights: 2, unitSell: 250000 }]
      },
      defaultMode: 'confirm_payment'
    });
    await tick(40);

    const custModal = root.querySelector('[data-ops-modal="customer-email"]');
    // QR returns { ok: false } -> honest error, ZERO broken QR chip!
    custModal.querySelector('[data-action="generate-customer-qr"]').click();
    await tick(40);
    assert.equal(custModal.querySelector('[data-customer-qr-chip="true"]'), null, 'Failed QR ({ ok: false }) must NEVER attach fake QR');
    assert.ok(custModal.querySelector('[data-customer-modal-feedback="true"]').textContent.includes('tạm gián đoạn'));

    // QR throws -> honest error, ZERO broken QR chip!
    qrFailMode = 'throw';
    custModal.querySelector('[data-action="generate-customer-qr"]').click();
    await tick(40);
    assert.equal(custModal.querySelector('[data-customer-qr-chip="true"]'), null, 'Thrown QR must NEVER attach fake QR');
    assert.ok(custModal.querySelector('[data-customer-modal-feedback="true"]').textContent.includes('Network error'));

    // Send Customer API failure -> NEVER shows success toast, keeps modal open!
    custModal.querySelector('[data-action="send-customer-modal-email"]').click();
    await tick(40);
    assert.equal(toasts3.filter((t) => t.t === 'success').length, 0, 'Send Customer error MUST NEVER fire success toast');
    assert.ok(root.querySelector('[data-ops-modal="customer-email"]'));
    custCtrl.close();

    // 4) Backend QR amount mismatch & transferContent mismatch rejected fail-closed (400)
    plat.setDoc('ops_orders/TIMESBK7004', {
      orderCode: 'TIMESBK7004',
      dataEnv: 'pilot',
      status: 'confirmed',
      pricingStatus: 'COMPLETE',
      guestRepName: 'Nguyễn Văn A',
      customerEmail: 'khach@example.com',
      salesEmail: 'sales1@timestravel.vn',
      createdByEmail: 'sales1@timestravel.vn',
      branchCode: 'HQ',
      totalReceivable: 1000000,
      actualReceived: 0,
      remainingReceivable: 1000000,
      itemIds: ['item_7004']
    });
    plat.setDoc('ops_order_items/item_7004', {
      itemId: 'item_7004',
      orderCode: 'TIMESBK7004',
      serviceType: 'hotel',
      supplierName: 'KOI',
      supplierCodeRef: 'C7004',
      itemStatus: 'confirmed'
    });

    const amtMismatch = await callEmail({
      action: 'send_customer_email',
      orderCode: 'TIMESBK7004',
      itemId: 'item_7004',
      to: 'khach@example.com',
      includePayment: true,
      requestedAmount: 500000,
      includeQr: true,
      qrAmount: 500000,
      qrMeta: { amount: 700000, orderCode: 'TIMESBK7004', transferContent: 'TIMESBK7004' }
    });
    assert.equal(amtMismatch.status, 400);
    assert.equal(amtMismatch.body.error, 'QR_AMOUNT_MISMATCH');

    const tcMismatch = await callEmail({
      action: 'send_customer_email',
      orderCode: 'TIMESBK7004',
      itemId: 'item_7004',
      to: 'khach@example.com',
      includePayment: true,
      requestedAmount: 500000,
      transferContent: 'TIMESBK7004 DOT 2',
      includeQr: true,
      qrAmount: 500000,
      qrMeta: { amount: 500000, orderCode: 'TIMESBK7004', transferContent: 'TIMESBK7004 DOT 1' }
    });
    assert.equal(tcMismatch.status, 400);
    assert.equal(tcMismatch.body.error, 'QR_TRANSFER_CONTENT_MISMATCH');
    assert.equal(plat.gmailSent.length, 0);
  } finally {
    globalThis.FileReader = origFR;
    root.remove();
  }
}));

// ============================================================================
// TC06: Strict Hygiene Gate across ALL v6.11.70 Owned Files
// ============================================================================
test('v6.11.70 [TC06] Strict Hygiene Gate: ZERO Unicode Emoji, ZERO External CDN, ZERO /functions/_lib/ browser import', () => {
  const browserFiles = [
    'src/views/ops/OpsEmailPreviewView.js',
    'src/views/ops/OpsOrderDetailView.js',
    'assets/ops-workspace.css',
    'tests/v61170_code_reply_customer_editor_zalo_png.test.cjs'
  ];
  for (const rel of browserFiles) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }
  for (const rel of ['src/views/ops/OpsEmailPreviewView.js', 'src/views/ops/OpsOrderDetailView.js']) {
    const src = readRepo(rel);
    assert.equal(/functions\/_lib\//.test(src), false, `Browser code ${rel} must NEVER import /functions/_lib/`);
  }
  for (const rel of ['functions/_lib/opsEmailTemplates.js', 'functions/api/ops-email.js']) {
    const src = readRepo(rel);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});
