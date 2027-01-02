'use strict';

/**
 * Times Travel CTV v6.11.99 — Verification Suite for Item #18 + Flow 1 + Flow 2:
 *  - Item #18:
 *      * catalog-edge.js buildPublicSalesDirectory() returns 0-PII active Sales list for guest & unassigned CTV
 *      * SharedBookingRequestModal.js falls back to siteContent/window/DEFAULT directory when activeSalesList is empty,
 *        shows "Không đổi Sales quản lý lâu dài" note for assigned CTV, and NEVER lets opts.onSubmit block POST /api/submit-ticket
 *      * pilot5.js & prompt4.js propagate assignedSalesEmail + activeSalesList across all entry points
 *      * 3-channel notifications (Email + Bell + Push + bumpNotifStamp) on legacy submit-ticket #3,
 *        handleRespondCtvRequest (Sales -> CTV/Guest), and handleRespondCtvInquiry (Sales -> CTV/Guest)
 *  - Flow 1 (CTV Room Inquiry -> Sales Reply -> Customer Confirm -> Sales Clicks "Tạo đơn" in KLV):
 *      * computeRequestLifecycleAndOverdue keeps replied ROOM_INQUIRY without linkedOrderCode as in_progress (NOT done)
 *      * OpsCtvRequestsView renders "Tạo đơn" directly on every GIA request without linkedOrderCode and calls
 *        onOpenDetailedOrder(buildOrderPrefillFromRequest(req)) with full CTV/RETAIL/items/cartLines/sourceCtvRequestId prefill
 *      * Linked GIA requests render "Mở đơn <CODE>" calling onOpenOrderDetail directly without swallowing RBAC errors
 *      * ops-orders.js handleCreateDetailed enforces conv_lock__${dataEnv}__${requestId} (409 + existingOrderCode on dup),
 *        writes back linkedOrderCode + status='Đã tạo đơn', and NEVER auto-sends NCC email
 *  - Flow 2 (Internal Sales Checkout on CTV Portal -> KLV, 0 new buttons):
 *      * ServiceCartDrawer routes existing checkout button to onSalesCheckoutToKlv when internal Sales, preserves CTV modal otherwise
 *      * CtvTools & ComboQuoteView route existing "Chốt đơn" button to onSalesCheckoutToKlv for internal Sales, keep CTV flow otherwise
 *      * prompt4.js checks lookup_order_or_quote to open existing order-detail or create-order
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const readRepo = (...parts) => fs.readFileSync(resolveRepo(...parts), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|stackpath\.bootstrapcdn\.com)/i;

function makeMockKv() {
  const store = new Map();
  return {
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async put(k, v) { store.set(k, String(v)); },
    async delete(k) { store.delete(k); }
  };
}

function makeTestRsaKeyPair() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid: 'kid-v61199', alg: 'RS256', use: 'sig' };
  return { pem, pubJwk };
}

function signTestJwt(payload, privatePem, kid = 'kid-v61199') {
  const b64u = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const header = { alg: 'RS256', typ: 'JWT', kid };
  const body = `${b64u(header)}.${b64u(payload)}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(body), privatePem).toString('base64url');
  return `${body}.${sig}`;
}

function createInMemoryFirestore({ edgeAuth, pubJwk = null } = {}) {
  const docs = new Map();
  const gmailSent = [];
  let txSeq = 1;

  function setDoc(relPath, obj) {
    docs.set(relPath, structuredClone(obj));
  }
  function getDoc(relPath) {
    return docs.has(relPath) ? structuredClone(docs.get(relPath)) : null;
  }
  function listCol(col) {
    const out = [];
    for (const [k, v] of docs.entries()) {
      if (k.startsWith(`${col}/`) && !k.slice(col.length + 1).includes('/')) {
        out.push({ id: k.slice(col.length + 1), data: structuredClone(v) });
      }
    }
    return out;
  }
  function toFsDoc(relPath, obj) {
    const fields = {};
    for (const [k, v] of Object.entries(obj || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${relPath}`,
      fields,
      updateTime: new Date().toISOString()
    };
  }
  function fromFsFields(fields = {}) {
    return edgeAuth.parseFirestoreDoc({ fields });
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('googleapis.com/robot/v1/metadata/jwk') || url.includes('service_accounts/v1/jwk')) {
      return new Response(JSON.stringify({ keys: pubJwk ? [pubJwk] : [] }), { status: 200 });
    }
    if (url.includes('gmail.googleapis.com/gmail/v1/users/me/messages/send')) {
      const bodyJson = JSON.parse(String(init.body || '{}'));
      const mimeText = bodyJson.raw ? Buffer.from(bodyJson.raw, 'base64url').toString('utf8') : '';
      gmailSent.push({ bodyJson, mimeText });
      return new Response(JSON.stringify({ id: `gmail_${gmailSent.length}`, threadId: `thr_${gmailSent.length}` }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: Buffer.from(`tx_${txSeq++}`).toString('base64') }), { status: 200 });
    }
    if (url.endsWith(':batchGet')) {
      const body = JSON.parse(String(init.body || '{}'));
      const arr = [];
      for (const fullName of (body.documents || [])) {
        const rel = String(fullName).split('/documents/')[1] || '';
        if (docs.has(rel)) {
          arr.push({ found: toFsDoc(rel, docs.get(rel)) });
        } else {
          arr.push({ missing: fullName });
        }
      }
      return new Response(JSON.stringify(arr), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const body = JSON.parse(String(init.body || '{}'));
      for (const w of (body.writes || [])) {
        if (w.update) {
          const rel = String(w.update.name || '').split('/documents/')[1] || '';
          const parsed = fromFsFields(w.update.fields || {});
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const cur = docs.get(rel);
            for (const fp of w.updateMask.fieldPaths) {
              if (Object.prototype.hasOwnProperty.call(parsed, fp)) cur[fp] = parsed[fp];
            }
            docs.set(rel, cur);
          } else {
            docs.set(rel, parsed);
          }
        } else if (w.delete) {
          const rel = String(w.delete).split('/documents/')[1] || '';
          docs.delete(rel);
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      return new Response(JSON.stringify({}), { status: 200 });
    }
    if (url.includes('/documents/')) {
      const after = url.split('/documents/')[1];
      const [pathPart, qs] = after.split('?');
      const params = new URLSearchParams(qs || '');
      const segments = pathPart.split('/').filter(Boolean).map((s) => {
        try { return decodeURIComponent(s); } catch (_) { return s; }
      });

      if (method === 'GET' && segments.length === 1) {
        const col = segments[0];
        const items = listCol(col).map((it) => toFsDoc(`${col}/${it.id}`, it.data));
        return new Response(JSON.stringify({ documents: items }), { status: 200 });
      }
      if (method === 'GET' && segments.length >= 2) {
        const rel = segments.join('/');
        if (!docs.has(rel)) return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
        return new Response(JSON.stringify(toFsDoc(rel, docs.get(rel))), { status: 200 });
      }
      if (method === 'POST' && segments.length === 1) {
        const col = segments[0];
        const docId = params.get('documentId') || `auto_${Date.now()}`;
        const body = JSON.parse(String(init.body || '{}'));
        const parsed = fromFsFields(body.fields || {});
        const rel = `${col}/${docId}`;
        docs.set(rel, parsed);
        return new Response(JSON.stringify(toFsDoc(rel, parsed)), { status: 200 });
      }
      if (method === 'PATCH' && segments.length >= 2) {
        const rel = segments.join('/');
        const body = JSON.parse(String(init.body || '{}'));
        const parsed = fromFsFields(body.fields || {});
        const cur = docs.has(rel) ? docs.get(rel) : {};
        docs.set(rel, { ...cur, ...parsed });
        return new Response(JSON.stringify(toFsDoc(rel, docs.get(rel))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ ok: false, url }), { status: 404 });
  }

  return { docs, gmailSent, setDoc, getDoc, listCol, fetcher };
}

function setupDom(t, url = 'https://ctv.timestravel.vn/') {
  const win = new Window({ url });
  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    navigator: globalThis.navigator,
    localStorage: globalThis.localStorage,
    sessionStorage: globalThis.sessionStorage,
    CustomEvent: globalThis.CustomEvent
  };
  globalThis.window = win;
  globalThis.document = win.document;
  Object.defineProperty(globalThis, 'navigator', { value: win.navigator, configurable: true, writable: true });
  globalThis.localStorage = win.localStorage;
  globalThis.sessionStorage = win.sessionStorage;
  globalThis.CustomEvent = win.CustomEvent;
  t.after(async () => {
    globalThis.window = prev.window;
    globalThis.document = prev.document;
    Object.defineProperty(globalThis, 'navigator', { value: prev.navigator, configurable: true, writable: true });
    globalThis.localStorage = prev.localStorage;
    globalThis.sessionStorage = prev.sessionStorage;
    globalThis.CustomEvent = prev.CustomEvent;
    try { await win.happyDOM.close(); } catch (_) {}
  });
  return { win, doc: win.document };
}

test('Item #18 [1/6]: catalog-edge buildPublicSalesDirectory returns 0-PII active Sales only (no phone/salary/departed)', async () => {
  const edgeMod = await importEsm('functions', 'api', 'catalog-edge.js');
  const rawDir = {
    staff: [
      {
        staffId: 'NV010',
        name: 'Ngọc Hoa',
        email: 'sales08@timestravel.vn',
        phone: '0969024222',
        salary: 15000000,
        office: 'Đà Nẵng',
        role: 'Sales tư vấn',
        groupKey: 'sales_product',
        acceptingOrders: true,
        active: true
      },
      {
        staffId: 'NV099',
        name: 'Nhân sự đã nghỉ',
        email: 'departed@timestravel.vn',
        phone: '0900000000',
        office: 'Hà Nội',
        role: 'Sales',
        groupKey: 'sales_product',
        acceptingOrders: true,
        active: false,
        departed: true
      },
      {
        staffId: 'NV055',
        name: 'Kế toán nội bộ',
        email: 'kt@timestravel.vn',
        phone: '0911111111',
        office: 'Đà Nẵng',
        role: 'Kế toán thanh toán',
        groupKey: 'accounting',
        acceptingOrders: false,
        active: true
      }
    ]
  };

  const publicSales = edgeMod.buildPublicSalesDirectory(rawDir);
  assert.ok(Array.isArray(publicSales) && publicSales.length >= 1, 'Must return at least 1 active Sales');
  assert.equal(publicSales.some((s) => s.email === 'departed@timestravel.vn'), false, 'Departed staff must be excluded');
  assert.equal(publicSales.some((s) => s.email === 'kt@timestravel.vn'), false, 'Non-sales acceptingOrders=false must be excluded');
  for (const s of publicSales) {
    assert.deepEqual(
      Object.keys(s).sort(),
      ['displayName', 'email', 'office', 'roleLabel', 'staffId'],
      'publicSales entries must contain strictly 5 non-PII fields'
    );
    assert.equal('phone' in s, false);
    assert.equal('salary' in s, false);
  }
});

test('Item #18 [2/6]: SharedBookingRequestModal falls back to active Sales list, shows assigned note, and opts.onSubmit NEVER blocks POST /api/submit-ticket', async (t) => {
  const { win, doc } = setupDom(t);
  win.__ttActiveSalesList = [
    { email: 'sales08@timestravel.vn', name: 'Ngọc Hoa', active: true, groupKey: 'sales_product', acceptingOrders: true },
    { email: 'sales09@timestravel.vn', name: 'Minh Thư', active: true, groupKey: 'sales_product', acceptingOrders: true }
  ];
  const mod = await importEsm('src', 'views', 'SharedBookingRequestModal.js');

  // Case A: Founder / unassigned CTV / guest passes empty activeSalesList -> STILL gets full active Sales + Admin queue!
  const founderHandle = mod.openSharedBookingRequestModal({
    document: doc,
    entryPoint: 'ctv_corner',
    productTitle: 'Hỏi Sales tư vấn phòng Đà Nẵng',
    assignedSalesEmail: '',
    activeSalesList: []
  });
  const founderSel = doc.querySelector('[data-tt-sbm="sales-select"]');
  const founderOpts = Array.from(founderSel.options).map((o) => o.value);
  assert.ok(founderOpts.includes('sales08@timestravel.vn'), 'Founder must see active Sales in dropdown');
  assert.ok(founderOpts.includes('sales09@timestravel.vn'), 'Founder must see all active Sales');
  assert.ok(founderOpts.includes('__ADMIN_QUEUE__'), 'Admin queue option must remain available');
  assert.equal(doc.querySelector('[data-tt-sbm="sales-override-note"]'), null);
  founderHandle.close();

  // Case B: Assigned CTV gets pre-selected Sales + "Không đổi Sales quản lý lâu dài" note,
  // AND providing opts.onSubmit does NOT block POST /api/submit-ticket when transport is present!
  const transportCalls = [];
  const onSubmitCalls = [];
  const ctvHandle = mod.openSharedBookingRequestModal({
    document: doc,
    entryPoint: 'hotel',
    quoteCode: 'BG001888',
    productTitle: 'Melia Danang Beach Resort',
    stayDates: '10/01/2027 - 12/01/2027',
    totalVnd: 5400000,
    assignedSalesEmail: 'sales08@timestravel.vn',
    activeSalesList: [],
    transport: async (url, init) => {
      transportCalls.push({ url, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ ok: true, requestId: 'GIA0088', shortCode: 'GIA0088', bellNotified: true }), { status: 201 });
    },
    onSubmit: async (payload, serverRes) => {
      onSubmitCalls.push({ payload, serverRes });
    }
  });
  const ctvSel = doc.querySelector('[data-tt-sbm="sales-select"]');
  assert.equal(ctvSel.value, 'sales08@timestravel.vn');
  const noteEl = doc.querySelector('[data-tt-sbm="sales-override-note"]');
  assert.ok(noteEl, 'Assigned CTV must see override note');
  assert.match(noteEl.textContent, /Không đổi Sales quản lý lâu dài/);

  const submitRes = await ctvHandle.submitChannel('web');
  assert.equal(submitRes.ok, true);
  assert.equal(transportCalls.length, 1, 'POST /api/submit-ticket MUST fire even when opts.onSubmit is provided');
  assert.equal(transportCalls[0].url, '/api/submit-ticket');
  assert.equal(transportCalls[0].body.assignedSalesEmail, 'sales08@timestravel.vn');
  assert.equal(onSubmitCalls.length, 1, 'Secondary opts.onSubmit hook still runs after server submit');
  ctvHandle.close();
});

test('Item #18 [3/6]: 3-channel Email + Bell + Stamp notifications fire for legacy submit-ticket #3 AND Sales->CTV replies (respond_ctv_request & respond_ctv_inquiry)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const gmailMod = await importEsm('functions', '_lib', 'opsGmailAdapter.js');
  const bridgeMod = await importEsm('functions', '_lib', 'opsCtvNotificationBridge.js');
  const submitMod = await importEsm('functions', 'api', 'submit-ticket.js');
  const coreMod = await importEsm('functions', '_lib', 'ctvRequestsCore.js');

  edgeAuth.clearEdgeAuthCachesForTest();
  bridgeMod.clearNotifStampCacheForTest();

  const { pem } = makeTestRsaKeyPair();
  const db = createInMemoryFirestore({ edgeAuth });
  const env = {
    TT_SEC_KV: makeMockKv(),
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    GOOGLE_OAUTH_CLIENT_ID: 'mock-client-id',
    GOOGLE_OAUTH_CLIENT_SECRET: 'mock-client-secret',
    OPS_OAUTH_MASTER_KEY: Buffer.from('0123456789abcdef0123456789abcdef').toString('base64')
  };

  const encryptedTokens = await gmailMod.encryptSecretPayload({ refreshToken: 'mock-refresh-tok' }, env);
  db.setDoc('ops_mail_credentials/booking@timestravel.vn', {
    companyEmail: 'booking@timestravel.vn',
    mailboxScope: 'shared_desk',
    active: true,
    verified: true,
    encryptedTokens
  });
  db.setDoc('ops_system_config/default', {
    activeDataEnv: 'pilot',
    pilotEmailAllowlist: ['sales08@timestravel.vn', 'ctv.client@gmail.com', 'founder@timestravel.vn']
  });

  // (a) Legacy #3 ticket in submit-ticket.js -> sends Email 0-CC + Bell + bumpNotifStamp
  const legacyReq = new Request('https://ctv.timestravel.vn/api/submit-ticket', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://ctv.timestravel.vn' },
    body: JSON.stringify({
      kind: 'room_check',
      name: 'CTV Minh Anh',
      phone: '0969024222',
      email: 'ctv.client@gmail.com',
      hotelName: 'Bliss Hoi An',
      assignedSalesEmail: 'sales08@timestravel.vn',
      notes: 'Hỏi phòng 2 đêm cuối tuần'
    })
  });
  const legacyRes = await submitMod.onRequestPost({ request: legacyReq, env, fetcher: db.fetcher });
  const legacyJson = await legacyRes.json();
  assert.equal(legacyRes.status, 201);
  assert.equal(legacyJson.ok, true);
  assert.equal(legacyJson.bellNotified, true);
  assert.equal(legacyJson.deliveryLog?.email?.sent, true, 'Legacy #3 must dispatch 0-CC Email');
  assert.ok(legacyJson.deliveryLog?.stamp?.rev > 0, 'Legacy #3 must bump notif_stamp');
  assert.ok(db.gmailSent.length === 1);
  assert.equal(/^Cc:/mi.test(db.gmailSent[0].mimeText), false, 'Email must have 0 Cc header');

  // (c1) Sales -> CTV reply via handleRespondCtvRequest
  db.setDoc('ops_pilot_ctv_requests/req_reply_1', {
    requestId: 'req_reply_1',
    shortCode: 'GIA0041',
    shortPrefix: 'GIA',
    requestKind: 'ROOM_INQUIRY',
    dataEnv: 'pilot',
    hotelName: 'Radisson Blu Phu Quoc',
    ctvUid: 'uid-ctv-41',
    ctvEmail: 'ctv.client@gmail.com',
    ctvName: 'CTV Minh Anh',
    assignedSalesEmail: 'sales08@timestravel.vn',
    status: 'Đang xử lý',
    createdAt: '2027-01-01T08:00:00Z'
  });
  const salesActor = {
    email: 'sales08@timestravel.vn',
    name: 'Ngọc Hoa',
    staffId: 'NV008',
    staffRole: 'sales',
    isSales: true
  };
  const cfg = { activeDataEnv: 'pilot', pilotEmailAllowlist: ['sales08@timestravel.vn', 'ctv.client@gmail.com'] };
  const resp1 = await coreMod.handleRespondCtvRequest(
    env,
    'mock-sa-token',
    salesActor,
    { requestId: 'req_reply_1', publicReply: 'Dạ còn phòng Deluxe 2.450.000đ/đêm ạ.', availabilityOutcome: 'available' },
    cfg,
    db.fetcher,
    {}
  );
  const resp1Json = await resp1.json();
  assert.equal(resp1.status, 200);
  assert.equal(resp1Json.ctvBellNotified, true);
  assert.equal(resp1Json.deliveryLog?.email?.sent, true, 'Sales reply must email CTV/guest');
  assert.equal(resp1Json.deliveryLog?.email?.to, 'ctv.client@gmail.com');
  assert.ok(resp1Json.deliveryLog?.stamp?.rev > 0, 'Sales reply must bump CTV notif_stamp');

  // (c2) Sales -> CTV inquiry reply via handleRespondCtvInquiry
  const resp2 = await coreMod.handleRespondCtvInquiry(
    env,
    'mock-sa-token',
    salesActor,
    { requestId: 'req_reply_1', result: 'CON_PHONG', note: 'Giữ phòng đến 17h' },
    cfg,
    db.fetcher,
    {}
  );
  const resp2Json = await resp2.json();
  assert.equal(resp2.status, 200);
  assert.ok(resp2Json.notificationId);
  assert.equal(resp2Json.deliveryLog?.email?.sent, true, 'Inquiry response must email CTV/guest');
  assert.equal(resp2Json.deliveryLog?.email?.to, 'ctv.client@gmail.com');
  assert.ok(resp2Json.deliveryLog?.stamp?.rev > 0, 'Inquiry response must bump CTV notif_stamp');
});

test('Flow 1 [4/6]: ROOM_INQUIRY stays actionable after reply; OpsCtvRequestsView renders "Tạo đơn" / "Mở đơn"; ops-orders.js locks conv_lock (409) & writes back linkedOrderCode with 0 NCC auto-email', async (t) => {
  const coreMod = await importEsm('functions', '_lib', 'ctvRequestsCore.js');
  const opsReqMod = await importEsm('src', 'views', 'ops', 'OpsCtvRequestsView.js');
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsOrdersMod = await importEsm('functions', 'api', 'ops-orders.js');

  // 1. computeRequestLifecycleAndOverdue MUST NOT mark replied ROOM_INQUIRY as done when linkedOrderCode is absent
  const lcReplied = coreMod.computeRequestLifecycleAndOverdue({
    requestKind: 'ROOM_INQUIRY',
    inquiryResult: 'CON_PHONG',
    inquiryRespondedAt: '2027-01-01T09:00:00Z',
    status: 'Chờ khách chốt',
    linkedOrderCode: ''
  });
  assert.equal(lcReplied.lifecycleStatus, 'in_progress');
  assert.equal(lcReplied.isActionable, true);

  const lcLinked = coreMod.computeRequestLifecycleAndOverdue({
    requestKind: 'ROOM_INQUIRY',
    inquiryResult: 'CON_PHONG',
    linkedOrderCode: 'TIMESBK2701'
  });
  assert.equal(lcLinked.lifecycleStatus, 'done');

  // 2. OpsCtvRequestsView: "Tạo đơn" directly on row for GIA without linkedOrderCode; "Mở đơn <CODE>" when linked
  const { doc } = setupDom(t);
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const detailedPrefills = [];
  const openedOrderCodes = [];

  const handle = opsReqMod.renderOpsCtvRequestsView(host, {
    doc,
    statusFilter: 'all',
    actor: { email: 'sales08@timestravel.vn', name: 'Ngọc Hoa', staffRole: 'sales', isSales: true },
    onOpenDetailedOrder: (prefill) => detailedPrefills.push(prefill),
    onOpenOrderDetail: (code) => openedOrderCodes.push(code),
    requests: [
      {
        requestId: 'req_flow1_open',
        shortCode: 'GIA0101',
        shortPrefix: 'GIA',
        requestKind: 'ROOM_INQUIRY',
        sourceType: 'CTV',
        hotelId: 'ht-shilla',
        hotelName: 'Shilla Monogram Da Nang',
        roomName: 'Superior Twin',
        checkIn: '2027-01-10',
        checkOut: '2027-01-12',
        roomsCount: 2,
        adults: 4,
        baseCtvTotal: 12400000,
        quoteCode: 'BG009911',
        ctvUid: 'uid-ctv-101',
        ctvName: 'CTV Lan Anh',
        ctvEmail: 'lananh@gmail.com',
        guestRepName: 'Anh Quốc Bảo',
        claimedByEmail: 'sales08@timestravel.vn',
        customerConfirmed: true,
        status: 'Khách đã chốt — chờ Sales xử lý',
        createdAt: '2027-01-01T08:00:00Z'
      },
      {
        requestId: 'req_flow1_linked',
        shortCode: 'GIA0102',
        shortPrefix: 'GIA',
        hotelName: 'Bliss Hoi An',
        linkedOrderCode: 'TIMESBK2705',
        status: 'Đã tạo đơn',
        createdAt: '2027-01-01T07:00:00Z'
      }
    ]
  });

  const createBtn = host.querySelector('[data-action="create-order-from-request"][data-request-id="req_flow1_open"]');
  assert.ok(createBtn, 'GIA request without linkedOrderCode MUST show direct "Tạo đơn" button on row');
  assert.equal(createBtn.textContent, 'Tạo đơn');
  createBtn.click();

  assert.equal(detailedPrefills.length, 1);
  const pf = detailedPrefills[0];
  assert.equal(pf.customerType, 'CTV');
  assert.equal(pf.customerSource, 'online_web');
  assert.equal(pf.sourceCtvRequestId, 'req_flow1_open');
  assert.equal(pf.sourceQuoteCode, 'BG009911');
  assert.equal(pf.guestRepName, 'Anh Quốc Bảo');
  assert.equal(pf.autoSendSupplierEmail, false);
  assert.equal(pf.items.length, 1);
  assert.equal(pf.items[0].supplierName, 'Shilla Monogram Da Nang');
  assert.equal(pf.items[0].roomLines[0].roomName, 'Superior Twin');
  assert.equal(pf.items[0].roomLines[0].qty, 2);
  assert.equal(pf.items[0].roomLines[0].unitNet, null);

  const openLinkedBtn = host.querySelector('[data-action="open-linked-order"][data-request-id="req_flow1_linked"]');
  assert.ok(openLinkedBtn, 'Linked GIA request MUST show "Mở đơn <CODE>" button');
  assert.equal(openLinkedBtn.textContent, 'Mở đơn TIMESBK2705');
  openLinkedBtn.click();
  assert.deepEqual(openedOrderCodes, ['TIMESBK2705']);
  handle.destroy();

  // 3. ops-orders.js handleCreateDetailed: conv_lock__pilot__<reqId> prevents duplicate (409) & writes back linkedOrderCode
  edgeAuth.clearEdgeAuthCachesForTest();
  const { pem, pubJwk } = makeTestRsaKeyPair();
  const db = createInMemoryFirestore({ edgeAuth, pubJwk });
  const env = {
    TT_SEC_KV: makeMockKv(),
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem
  };
  db.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  db.setDoc('portal_admins/sales08@timestravel.vn', {
    email: 'sales08@timestravel.vn',
    name: 'Ngọc Hoa',
    staffId: 'NV008',
    staffRole: 'sales',
    active: true,
    canCreateEditOrder: true
  });
  db.setDoc('ops_suppliers/SUP_SHILLA', {
    supplierCode: 'SUP_SHILLA',
    name: 'Shilla Monogram Da Nang',
    status: 'active'
  });
  db.setDoc('ops_pilot_ctv_requests/req_flow1_open', {
    requestId: 'req_flow1_open',
    shortCode: 'GIA0101',
    shortPrefix: 'GIA',
    dataEnv: 'pilot',
    hotelName: 'Shilla Monogram Da Nang',
    status: 'Khách đã chốt — chờ Sales xử lý',
    createdAt: '2027-01-01T08:00:00Z'
  });

  const nowSec = Math.floor(Date.now() / 1000);
  const jwt = signTestJwt({
    iss: 'https://securetoken.google.com/timestravelctv',
    aud: 'timestravelctv',
    sub: 'uid-sales08',
    user_id: 'uid-sales08',
    email: 'sales08@timestravel.vn',
    email_verified: true,
    iat: nowSec - 10,
    exp: nowSec + 3600
  }, pem);

  const createBody = {
    action: 'create_detailed',
    sourceCtvRequestId: 'req_flow1_open',
    guestRepName: 'Anh Quốc Bảo',
    customerType: 'CTV',
    customerSource: 'online_web',
    ctvUid: 'uid-ctv-101',
    ctvName: 'CTV Lan Anh',
    items: [{
      serviceType: 'hotel',
      supplierCode: 'SUP_SHILLA',
      supplierName: 'Shilla Monogram Da Nang',
      checkIn: '2027-01-10',
      checkOut: '2027-01-12',
      roomsCount: 2,
      adults: 4,
      roomLines: [{ roomName: 'Superior Twin', qty: 2, nights: 2, unitSell: 3100000 }]
    }]
  };

  const r1 = await opsOrdersMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}`, Origin: 'https://ctv.timestravel.vn' },
      body: JSON.stringify(createBody)
    }),
    env,
    fetcher: db.fetcher
  });
  const j1 = await r1.json();
  assert.equal(r1.status, 201, `Expected 201 create_detailed, got ${r1.status}: ${JSON.stringify(j1)}`);
  assert.equal(j1.emailAutoSent, false, 'Creating order must NEVER auto-send NCC email');
  assert.ok(/^TIMESBK/.test(j1.orderCode), `Expected TIMESBK code, got ${j1.orderCode}`);

  // Verify conv_lock & writeback onto original request
  const lockDoc = db.getDoc('ops_idempotency/conv_lock__pilot__req_flow1_open');
  assert.equal(lockDoc?.linkedOrderCode, j1.orderCode);
  const reqAfter = db.getDoc('ops_pilot_ctv_requests/req_flow1_open');
  assert.equal(reqAfter?.linkedOrderCode, j1.orderCode);
  assert.equal(reqAfter?.status, 'Đã tạo đơn');
  assert.equal(db.gmailSent.length, 0, '0 emails sent to NCC');

  // Second attempt with same sourceCtvRequestId -> 409 + existingOrderCode!
  const r2 = await opsOrdersMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}`, Origin: 'https://ctv.timestravel.vn' },
      body: JSON.stringify(createBody)
    }),
    env,
    fetcher: db.fetcher
  });
  const j2 = await r2.json();
  assert.equal(r2.status, 409, 'Duplicate conversion of same sourceCtvRequestId must return 409');
  assert.equal(j2.existingOrderCode, j1.orderCode);
});

test('Flow 2 [5/6]: Internal Sales checkout on ServiceCartDrawer / CtvTools / ComboQuoteView routes existing Chốt đơn to KLV (0 new buttons), while CTV/Pilot-CTV keeps existing request modal', async (t) => {
  const { doc } = setupDom(t);
  const cartStoreMod = await importEsm('src', 'utils', 'ServiceCartStore.js');
  const cartMod = await importEsm('src', 'views', 'ServiceCartDrawer.js');

  const cart = cartStoreMod.getSharedServiceCart('test_flow2_sales');
  cart.clearAll();
  cart.addLine({
    serviceType: 'hotel',
    productId: 'ht-melia',
    productName: 'Melia Danang',
    roomOrVariant: 'Deluxe Ocean',
    checkIn: '2027-02-10',
    checkOut: '2027-02-12',
    nights: 2,
    qty: 1,
    totalVnd: 5200000,
    priceConfirmed: true,
    quoteCode: 'BG005501'
  });

  // 1. Internal Sales -> existing checkout button routes straight to onSalesCheckoutToKlv(prefill)
  const klvPrefills = [];
  const salesDrawer = cartMod.openServiceCartDrawer({
    doc,
    cart,
    initialView: 'full',
    isInternalSalesCheckoutActor: () => true,
    onSalesCheckoutToKlv: (prefill) => {
      klvPrefills.push(prefill);
      return { opened: 'create-order' };
    }
  });
  const checkoutBtnsSales = doc.querySelectorAll('[data-cart-submit-selected="1"]');
  assert.equal(checkoutBtnsSales.length, 1, 'Must keep exact existing single checkout button (0 new buttons)');
  salesDrawer.triggerSendSelected();
  assert.equal(klvPrefills.length, 1);
  assert.equal(klvPrefills[0].sourceQuoteCode, 'BG005501');
  assert.equal(klvPrefills[0].autoSendSupplierEmail, false);
  assert.equal(klvPrefills[0].items.length, 1);
  assert.equal(klvPrefills[0].items[0].supplierName, 'Melia Danang');
  assert.equal(klvPrefills[0].items[0].roomLines[0].unitNet, null);
  assert.equal(doc.getElementById('tt-shared-booking-request-modal'), null, 'Sales checkout must NOT open CTV request modal');

  // 2. CTV / Pilot-CTV (isInternalSalesCheckoutActor = false) -> keeps existing CTV request modal
  const ctvDrawer = cartMod.openServiceCartDrawer({
    doc,
    cart,
    initialView: 'full',
    isInternalSalesCheckoutActor: () => false,
    onSalesCheckoutToKlv: () => { throw new Error('CTV must NEVER trigger KLV sales checkout'); },
    modalOptions: {
      activeSalesList: [{ email: 'sales08@timestravel.vn', name: 'Ngọc Hoa', active: true }]
    }
  });
  ctvDrawer.triggerSendSelected();
  assert.ok(doc.getElementById('tt-shared-booking-request-modal'), 'CTV/Pilot-CTV must keep existing SharedBookingRequestModal');
  doc.getElementById('tt-shared-booking-request-modal')?.remove();

  // 3. Static wiring verification across prompt4.js, CtvTools.js, ComboQuoteView.js, BenchmarkHub.js, pilot5.js
  const prompt4 = readRepo('assets', 'prompt4.js');
  const pilot5 = readRepo('assets', 'pilot5.js');
  const ctvTools = readRepo('src', 'views', 'CtvTools.js');
  const comboView = readRepo('src', 'views', 'ComboQuoteView.js');

  assert.match(prompt4, /function isInternalSalesCheckoutActor\(\)\{\s*return Boolean\(isEffectiveAdminSession\(\)&&!isPilotCtvPersonaActive\(\)&&canOpenOpsWorkspace\(\)\);/);
  assert.match(prompt4, /action:'lookup_order_or_quote'/);
  assert.match(prompt4, /openLazyOpsWorkspace\('order-detail',\{orderCode:linkedOrderCode\}\)/);
  assert.match(prompt4, /openLazyOpsWorkspace\('create-order',\{/);
  assert.match(pilot5, /assignedSalesEmail,/);
  assert.match(pilot5, /activeSalesList,/);
  assert.match(ctvTools, /onSalesCheckoutToKlv/);
  assert.match(comboView, /buildComboKlvOrderPrefill/);
});

test('Hygiene Gate [6/6]: Zero Unicode Emoji & Zero External CDN across all modified owned files', () => {
  const owned = [
    ['assets', 'pilot5.js'],
    ['assets', 'prompt4.js'],
    ['src', 'views', 'BenchmarkHub.js'],
    ['src', 'views', 'CtvTools.js'],
    ['src', 'views', 'ComboQuoteView.js'],
    ['src', 'views', 'CtvHub.js'],
    ['src', 'views', 'SupportIntake.js'],
    ['src', 'views', 'ServiceCartDrawer.js'],
    ['src', 'views', 'SharedBookingRequestModal.js'],
    ['src', 'views', 'ops', 'OpsCtvRequestsView.js'],
    ['functions', 'api', 'catalog-edge.js'],
    ['functions', 'api', 'submit-ticket.js'],
    ['functions', '_lib', 'ctvRequestsCore.js'],
    ['functions', 'api', 'ops-orders.js'],
    ['tests', 'v61199_hoisales_and_2flows.test.cjs']
  ];
  for (const parts of owned) {
    const src = readRepo(...parts);
    const label = parts.join('/');
    const em = src.match(STRICT_EMOJI_RE);
    assert.equal(em, null, `Disallowed Unicode Emoji "${em?.[0]}" in ${label}`);
    if (label !== 'tests/v61199_hoisales_and_2flows.test.cjs') {
      const cdn = src.match(EXTERNAL_CDN_RE);
      assert.equal(cdn, null, `Disallowed External CDN "${cdn?.[0]}" in ${label}`);
    }
  }
});
