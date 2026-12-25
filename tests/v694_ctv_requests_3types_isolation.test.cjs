'use strict';

/**
 * Times Travel CTV v6.9.4 (Wave 1 Batch 2 — T23-M06 + [6.1])
 * Covers:
 *  1. Atomic 2-Sales concurrent claim (booking + support) -> strictly 1x 200 + 1x 409 ALREADY_CLAIMED_BY_SALES with claimedByName/Email/At
 *  2. 2-way Pilot <-> Live isolation on portal_support_requests (legacy Live doc without dataEnv ALWAYS normalizes to 'live'; Pilot blocked 404 & hidden in list_ctv_requests)
 *  3. 0-byte internalNotes & internal financial leak across submit-ticket.js, ops-orders.js, loyalty-ledger.js (CTV token endpoints + CTV Bell)
 *  4. urgent_support & feedback_support blocked 400 SUPPORT_REQUEST_NO_BOOKING on convert_ctv_request / convert_ctv_request_to_order + reply_ctv_request availabilityOutcome & internal-only note
 *  5. DOM tests for OpsCtvRequestsView.js: 3 KPIs, 4 non-overlapping type tabs, merged filter bar (role-gated assignee), inline row quick buttons, 409 toast + row auto-refresh, Detail view yellow internal box & no "Tao booking" on support/urgent
 *  6. Policy hygiene: 0 Unicode Emoji, 0 External CDN across all 6 owned files
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readText = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const tick = (ms = 25) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)/i;

function makeRsa(kid = 'kid-v694-ctvr') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa('kid-v694-ctvr');

async function mintJwt(edgeAuth, { uid, email, name = '', role = 'sales', isSuperAdmin = false }) {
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

function makeOccFirestore(edgeAuth, pubJwk) {
  const docs = new Map();
  const versions = new Map();
  const txReads = new Map();
  let txSeq = 1;

  const setDoc = (rel, data) => {
    docs.set(rel, structuredClone(data));
    versions.set(rel, (versions.get(rel) || 0) + 1);
  };
  const getDoc = (rel) => (docs.has(rel) ? structuredClone(docs.get(rel)) : null);
  const listCol = (colName) => {
    const out = [];
    for (const [k, v] of docs.entries()) {
      if (k.startsWith(`${colName}/`) && !k.slice(colName.length + 1).includes('/')) {
        out.push({ id: k.slice(colName.length + 1), data: structuredClone(v) });
      }
    }
    return out;
  };

  function toDocPayload(rel, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${rel}`,
      fields,
      updateTime: '2026-12-25T10:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v694-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      const txId = `tx_${txSeq++}`;
      txReads.set(txId, new Map());
      return new Response(JSON.stringify({ transaction: txId }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      const body = JSON.parse(init.body || '{}');
      if (body.transaction) txReads.delete(body.transaction);
      return new Response('{}', { status: 200 });
    }
    const prefix = 'projects/timestravelctv/databases/(default)/documents/';
    if (url.endsWith(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const txId = body.transaction || '';
      const readMap = txId ? txReads.get(txId) : null;
      const out = (body.documents || []).map((full) => {
        const rel = full.startsWith(prefix) ? full.slice(prefix.length) : full;
        if (readMap && !readMap.has(rel)) {
          readMap.set(rel, versions.get(rel) || 0);
        }
        if (docs.has(rel)) return { found: toDocPayload(rel, docs.get(rel)) };
        return { missing: full };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      const txId = body.transaction || '';
      const readMap = txId ? txReads.get(txId) : null;
      if (readMap) {
        for (const [rel, snapVer] of readMap.entries()) {
          if ((versions.get(rel) || 0) !== snapVer) {
            txReads.delete(txId);
            return new Response(
              JSON.stringify({ error: { code: 409, status: 'ABORTED', message: `Concurrent modification on ${rel}` } }),
              { status: 409 }
            );
          }
        }
      }
      for (const w of (body.writes || [])) {
        if (w.delete) {
          const rel = w.delete.startsWith(prefix) ? w.delete.slice(prefix.length) : w.delete;
          docs.delete(rel);
          versions.set(rel, (versions.get(rel) || 0) + 1);
        } else if (w.update?.name) {
          const rel = w.update.name.startsWith(prefix) ? w.update.name.slice(prefix.length) : w.update.name;
          const parsed = edgeAuth.parseFirestoreDoc({ fields: w.update.fields || {} }) || {};
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const cur = structuredClone(docs.get(rel));
            for (const fp of w.updateMask.fieldPaths) cur[fp] = parsed[fp];
            docs.set(rel, cur);
          } else {
            docs.set(rel, parsed);
          }
          versions.set(rel, (versions.get(rel) || 0) + 1);
        }
      }
      if (txId) txReads.delete(txId);
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }
    if (url.endsWith(':runQuery')) {
      const body = JSON.parse(init.body || '{}');
      const col = body?.structuredQuery?.from?.[0]?.collectionId || '';
      const rows = listCol(col).map((entry) => ({ document: toDocPayload(`${col}/${entry.id}`, entry.data) }));
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    if (url.includes('/documents/')) {
      const u = new URL(url);
      const after = u.pathname.split('/documents/')[1] || '';
      const segs = after.split('/').filter(Boolean).map(decodeURIComponent);
      if (method === 'GET' && segs.length === 1) {
        const col = segs[0];
        const documents = listCol(col).map((entry) => toDocPayload(`${col}/${entry.id}`, entry.data));
        return new Response(JSON.stringify({ documents }), { status: 200 });
      }
      if (method === 'POST' && segs.length === 1) {
        const col = segs[0];
        const docId = u.searchParams.get('documentId') || `auto_${Date.now()}`;
        const parsed = edgeAuth.parseFirestoreDoc(JSON.parse(init.body || '{}')) || {};
        setDoc(`${col}/${docId}`, parsed);
        return new Response(JSON.stringify(toDocPayload(`${col}/${docId}`, parsed)), { status: 200 });
      }
      if (method === 'GET' && segs.length === 2) {
        const rel = `${segs[0]}/${segs[1]}`;
        if (!docs.has(rel)) return new Response('{}', { status: 404 });
        return new Response(JSON.stringify(toDocPayload(rel, docs.get(rel))), { status: 200 });
      }
      if (method === 'PATCH' && segs.length === 2) {
        const rel = `${segs[0]}/${segs[1]}`;
        const parsed = edgeAuth.parseFirestoreDoc(JSON.parse(init.body || '{}')) || {};
        const prev = docs.has(rel) ? structuredClone(docs.get(rel)) : {};
        setDoc(rel, { ...prev, ...parsed });
        return new Response(JSON.stringify(toDocPayload(rel, docs.get(rel))), { status: 200 });
      }
    }
    return new Response('{}', { status: 404 });
  }

  return { docs, setDoc, getDoc, listCol, fetcher };
}

function makeEnv(kv = makeMockKv()) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    SESSION_HMAC_SECRET: 'v694-sess-secret',
    TT_SEC_KV: kv,
    OPS_GMAIL_SEND_MODE: 'preview_only'
  };
}

function withDom(fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 1280, height: 900 });
    const keys = ['window', 'document', 'Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage'];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of ['Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage']) {
      if (win[k]) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
    }
    try {
      await fn(win, win.document);
    } finally {
      for (const k of keys) {
        if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
        else delete globalThis[k];
      }
      try { await win.happyDOM.close(); } catch (_) {}
    }
  };
}

test('v6.9.4 [1/6] Atomic 2-Sales concurrent claim (booking + support): strictly 1x 200 + 1x 409 ALREADY_CLAIMED_BY_SALES with Sales name', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = makeOccFirestore(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  db.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  db.setDoc('portal_admins/salesa@timestravel.vn', { email: 'salesa@timestravel.vn', name: 'Nguyễn Thị Hương', staffRole: 'sales', branchCode: 'VPĐN', active: true });
  db.setDoc('portal_admins/salesb@timestravel.vn', { email: 'salesb@timestravel.vn', name: 'Trần Minh Quân', staffRole: 'sales', branchCode: 'VPĐN', active: true });

  // Case A: Booking inquiry concurrent claim
  db.setDoc('ops_pilot_ctv_requests/REQ_RACE_CLAIM_YC', {
    requestId: 'REQ_RACE_CLAIM_YC',
    requestCode: 'YC000901',
    dataEnv: 'pilot',
    isPilotTest: true,
    requestKind: 'CONFIRM_BOOKING',
    requestType: 'booking_inquiry',
    status: 'Mới nhận',
    hotelName: 'KS Mẫu Đà Nẵng',
    ctvUid: 'u-ctv-race',
    ctvEmail: 'ctv.race@gmail.com',
    ctvName: 'CTV An Nhiên',
    assignedSalesEmail: '',
    createdAt: '2026-12-25T08:00:00Z'
  });

  // Case B: Urgent support concurrent claim_and_reply
  db.setDoc('portal_support_requests/TT-000902', {
    id: 'TT-000902',
    requestId: 'TT-000902',
    requestCode: 'TT-000902',
    dataEnv: 'pilot',
    isPilotTest: true,
    requestType: 'urgent_support',
    priority: 'urgent',
    status: 'NEW',
    title: 'Khách cần hỗ trợ giờ nhận phòng',
    ctvUid: 'u-ctv-race',
    ctvEmail: 'ctv.race@gmail.com',
    ctvName: 'CTV Minh Anh',
    assignedSalesEmail: '',
    publicReplies: [],
    internalNotes: [],
    createdAt: '2026-12-25T08:05:00Z'
  });

  const tokA = await mintJwt(edgeAuth, { uid: 'u-sa', email: 'salesa@timestravel.vn', name: 'Nguyễn Thị Hương', role: 'sales' });
  const tokB = await mintJwt(edgeAuth, { uid: 'u-sb', email: 'salesb@timestravel.vn', name: 'Trần Minh Quân', role: 'sales' });

  const call = (tok, payload) => ordersMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),
    env,
    fetcher: db.fetcher
  });

  // Concurrent claim on YC000901
  const [r1, r2] = await Promise.all([
    call(tokA, { action: 'claim_ctv_request', requestId: 'REQ_RACE_CLAIM_YC', claimOnly: true }),
    call(tokB, { action: 'claim_ctv_request', requestId: 'REQ_RACE_CLAIM_YC', claimOnly: true })
  ]);
  const [j1, j2] = await Promise.all([r1.json(), r2.json()]);
  assert.deepEqual([r1.status, r2.status].sort((a, b) => a - b), [200, 409]);
  const winYc = r1.status === 200 ? j1 : j2;
  const loseYc = r1.status === 409 ? j1 : j2;
  assert.equal(loseYc.ok, false);
  assert.equal(loseYc.error, 'ALREADY_CLAIMED_BY_SALES');
  assert.equal(loseYc.claimedByEmail, winYc.claimedByEmail);
  assert.equal(loseYc.claimedByName, winYc.claimedByName);
  assert.ok(loseYc.claimedAt, '409 payload must include claimedAt');
  assert.ok(loseYc.message.includes(winYc.claimedByName), '409 message must display winning Sales name');

  // Concurrent claim_and_reply on TT-000902 (urgent_support)
  const [s1, s2] = await Promise.all([
    call(tokA, { action: 'claim_and_reply', requestId: 'TT-000902', publicReply: 'Hương đang hỗ trợ gấp ạ.' }),
    call(tokB, { action: 'claim_and_reply', requestId: 'TT-000902', publicReply: 'Quân đang hỗ trợ gấp ạ.' })
  ]);
  const [sj1, sj2] = await Promise.all([s1.json(), s2.json()]);
  assert.deepEqual([s1.status, s2.status].sort((a, b) => a - b), [200, 409]);
  const winSup = s1.status === 200 ? sj1 : sj2;
  const loseSup = s1.status === 409 ? sj1 : sj2;
  assert.equal(loseSup.error, 'ALREADY_CLAIMED_BY_SALES');
  assert.equal(loseSup.claimedByName, winSup.claimedByName);
  assert.equal(loseSup.claimedByEmail, winSup.claimedByEmail);
  assert.ok(loseSup.message.includes(winSup.claimedByName));
});

test('v6.9.4 [2/6] 2-way Pilot <-> Live isolation: legacy Live ticket without dataEnv ALWAYS normalizes to live and Pilot gets 404 + hidden from list', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');
  const submitMod = await importEsm('functions', 'api', 'submit-ticket.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = makeOccFirestore(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  db.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  db.setDoc('portal_admins/book.timestravel@gmail.com', { email: 'book.timestravel@gmail.com', name: 'Founder', staffRole: 'super_admin', active: true });

  // Legacy Live support ticket WITHOUT dataEnv field!
  db.setDoc('portal_support_requests/TT-LIVE-LEGACY', {
    id: 'TT-LIVE-LEGACY',
    requestId: 'TT-LIVE-LEGACY',
    requestCode: 'TT-LIVE-LEGACY',
    status: 'NEW',
    title: 'Ticket Live cũ không có dataEnv',
    ctvEmail: 'ctv.live@gmail.com',
    ctvName: 'CTV Live',
    publicReplies: [],
    internalNotes: [{ body: 'Ghi chú Live tuyệt mật' }],
    createdAt: '2026-12-20T08:00:00Z'
  });
  db.setDoc('portal_support_requests/TT-LIVE-EXPLICIT', {
    id: 'TT-LIVE-EXPLICIT',
    requestId: 'TT-LIVE-EXPLICIT',
    requestCode: 'TT-LIVE-EXPLICIT',
    dataEnv: 'live',
    status: 'NEW',
    title: 'Ticket Live có dataEnv live',
    ctvEmail: 'ctv.live@gmail.com',
    publicReplies: [],
    internalNotes: [],
    createdAt: '2026-12-21T08:00:00Z'
  });
  db.setDoc('portal_support_requests/TT-PILOT-SAFE', {
    id: 'TT-PILOT-SAFE',
    requestId: 'TT-PILOT-SAFE',
    requestCode: 'TT-PILOT-SAFE',
    dataEnv: 'pilot',
    isPilotTest: true,
    status: 'NEW',
    title: 'Ticket Pilot thử nghiệm',
    ctvEmail: 'ctv.pilot@gmail.com',
    publicReplies: [],
    internalNotes: [],
    createdAt: '2026-12-25T08:00:00Z'
  });

  const adminTok = await mintJwt(edgeAuth, { uid: 'u-admin', email: 'book.timestravel@gmail.com', name: 'Founder', role: 'super_admin', isSuperAdmin: true });
  const ctvTok = await mintJwt(edgeAuth, { uid: 'u-ctv-p', email: 'ctv.pilot@gmail.com', name: 'CTV Pilot', role: 'ctv' });

  const callOrders = (payload) => ordersMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),
    env,
    fetcher: db.fetcher
  });

  // 1. Pilot list_ctv_requests MUST return ONLY TT-PILOT-SAFE (0 Live tickets!)
  const pilotList = await (await callOrders({ action: 'list_ctv_requests', unified: true, statusFilter: 'all' })).json();
  assert.equal(pilotList.ok, true);
  assert.deepEqual(pilotList.items.map((x) => x.requestCode), ['TT-PILOT-SAFE']);

  // 2. Pilot attempts to claim/reply/support-mutate legacy Live ticket (even as SuperAdmin!) -> MUST be 404!
  assert.equal((await callOrders({ action: 'claim_ctv_request', requestId: 'TT-LIVE-LEGACY', claimOnly: true })).status, 404);
  assert.equal((await callOrders({ action: 'claim_and_reply', requestId: 'TT-LIVE-LEGACY', publicReply: 'leak' })).status, 404);
  assert.equal((await callOrders({ action: 'reply_ctv_request', requestId: 'TT-LIVE-LEGACY', publicReply: 'leak' })).status, 404);
  assert.equal((await callOrders({ action: 'claim_support', requestId: 'TT-LIVE-LEGACY' })).status, 404);
  assert.equal((await callOrders({ action: 'claim_ctv_request', requestId: 'TT-LIVE-EXPLICIT', claimOnly: true })).status, 404);
  assert.equal(db.getDoc('portal_support_requests/TT-LIVE-LEGACY').status, 'NEW', 'Legacy Live doc must remain 100% untouched');

  // 3. submit-ticket.js stamps dataEnv + isPilotTest + internalNotes: [] on BOTH support intake and legacy paths
  const supRes = await submitMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctvTok}`, 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.91' },
      body: JSON.stringify({
        action: 'submit_support_intake',
        requestType: 'urgent_support',
        title: 'Hỗ trợ check-in sớm',
        message: 'Khách đến lúc 10h sáng'
      })
    }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(supRes.status, 201);
  const supJson = await supRes.json();
  const savedSup = db.getDoc(`portal_support_requests/${supJson.requestId}`);
  assert.equal(savedSup.dataEnv, 'pilot');
  assert.equal(savedSup.isPilotTest, true);
  assert.deepEqual(savedSup.internalNotes, []);

  const legacyRes = await submitMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctvTok}`, 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.92' },
      body: JSON.stringify({
        kind: 'support',
        name: 'CTV Pilot',
        phone: '0912345678',
        notes: 'Legacy support ticket'
      })
    }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(legacyRes.status, 201);
  const legJson = await legacyRes.json();
  const savedLeg = db.getDoc(`portal_support_requests/${legJson.id}`);
  assert.equal(savedLeg.dataEnv, 'pilot');
  assert.equal(savedLeg.isPilotTest, true);
  assert.deepEqual(savedLeg.internalNotes, []);

  // 4. On Live mode, list_ctv_requests shows BOTH Live tickets and ZERO Pilot tickets
  db.setDoc('ops_system_config/default', { activeDataEnv: 'live' });
  const liveList = await (await callOrders({ action: 'list_ctv_requests', unified: true, statusFilter: 'all' })).json();
  assert.deepEqual(liveList.items.map((x) => x.requestCode).sort(), ['TT-LIVE-EXPLICIT', 'TT-LIVE-LEGACY']);
});

test('v6.9.4 [3/6] Zero-byte internalNotes & internal financial leak across submit-ticket.js, ops-orders.js, loyalty-ledger.js (CTV side)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const submitMod = await importEsm('functions', 'api', 'submit-ticket.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');
  const loyaltyMod = await importEsm('functions', 'api', 'loyalty-ledger.js');
  const sanitizer = await importEsm('functions', '_lib', 'ctvRequestSanitizer.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const SECRET_NOTE = 'SECRET_INTERNAL_NOTE_ALPHA_991_KHONG_DUOC_LO';
  const SECRET_NET = 'SECRET_NET_COST_BETA_882_NCC_ONLY';
  const SECRET_AUDIT = 'SECRET_AUDIT_GAMMA_773_INTERNAL';

  const db = makeOccFirestore(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  db.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  db.setDoc('portal_admins/salesa@timestravel.vn', { email: 'salesa@timestravel.vn', name: 'Sales A', staffRole: 'sales', branchCode: 'VPĐN', active: true });

  // Seed CTV request in ops_pilot_ctv_requests & support ticket in portal_support_requests WITH secret internalNotes & costs
  db.setDoc('ops_pilot_ctv_requests/REQ_LEAK_CHECK_1', {
    requestId: 'REQ_LEAK_CHECK_1',
    requestCode: 'YC000501',
    dataEnv: 'pilot',
    isPilotTest: true,
    requestKind: 'ROOM_INQUIRY',
    requestType: 'booking_inquiry',
    status: 'Chờ khách chốt',
    hotelName: 'InterContinental Đà Nẵng',
    ctvUid: 'uid-ctv-safe',
    ctvEmail: 'ctv.safe@gmail.com',
    ctvName: 'CTV An Toàn',
    assignedSalesEmail: 'salesa@timestravel.vn',
    claimedBySalesEmail: 'salesa@timestravel.vn',
    publicReplies: [
      { replyId: 'p1', body: 'Phòng Deluxe còn trống ạ.', visibleToCtv: true },
      { replyId: 'p_int', body: SECRET_NOTE, isInternal: true, visibility: 'internal' }
    ],
    internalNotes: [{ noteId: 'i1', body: SECRET_NOTE, internalOnly: true }],
    internalNote: SECRET_NOTE,
    opsAudit: [{ note: SECRET_AUDIT }],
    orderProfit: 1200000,
    totalPayable: 3500000,
    netCost: 3500000,
    createdAt: '2026-12-25T08:00:00Z'
  });

  db.setDoc('portal_support_requests/TT-LEAK-01', {
    id: 'TT-LEAK-01',
    requestId: 'TT-LEAK-01',
    requestCode: 'TT-LEAK-01',
    dataEnv: 'pilot',
    isPilotTest: true,
    requestType: 'feedback_support',
    status: 'IN_PROGRESS',
    title: 'Cần bổ sung bảng giá',
    ctvUid: 'uid-ctv-safe',
    ctvEmail: 'ctv.safe@gmail.com',
    ctvName: 'CTV An Toàn',
    assignedSalesEmail: 'salesa@timestravel.vn',
    claimedBySalesEmail: 'salesa@timestravel.vn',
    publicReplies: [{ replyId: 'p1', body: 'Phòng Sản phẩm đang kiểm tra ạ.' }],
    internalNotes: [{ noteId: 'i1', body: SECRET_NOTE, internalOnly: true }],
    opsAudit: [{ detail: SECRET_AUDIT }],
    createdAt: '2026-12-25T08:10:00Z'
  });

  // Seed loyalty-ledger docs with planted secret internalNotes / netCost / orderProfit / totalPayable / opsAudit
  db.setDoc('portal_ctv_accounts/uid-ctv-safe', {
    uid: 'uid-ctv-safe',
    email: 'ctv.safe@gmail.com',
    name: 'CTV An Toàn',
    status: 'APPROVED',
    assignedSalesEmail: 'salesa@timestravel.vn',
    internalNotes: [{ body: SECRET_NOTE }],
    internalNote: SECRET_NOTE,
    opsAudit: [{ detail: SECRET_AUDIT }],
    netCost: SECRET_NET,
    orderProfit: 999999,
    totalPayable: 888888
  });
  db.setDoc('portal_ctv_rewards/uid-ctv-safe', {
    uid: 'uid-ctv-safe',
    usablePoints: 120,
    pendingPoints: 0,
    tierPoints: 120,
    pointDebt: 0,
    completedOrdersCount: 4,
    totalRoomNights: 24,
    recentLedger: [
      { entryId: 'l1', orderCode: 'TIMESBK001', pointsDelta: 15, internalNote: SECRET_NOTE, orderProfit: 500000, totalPayable: 2000000, netCost: 2000000 }
    ],
    recentNotifications: [
      { id: 'n1', title: 'Cộng 15 điểm', message: 'Đơn TIMESBK001 đã cộng điểm.', createdAt: '2026-12-25T08:00:00Z' },
      { id: 'n_int', title: 'Nội bộ', message: SECRET_NOTE, isInternal: true, internalOnly: true, createdAt: '2026-12-25T08:01:00Z' }
    ],
    internalNotes: [{ body: SECRET_NOTE }]
  });
  db.setDoc('portal_loyalty_ledger/led_1', {
    entryId: 'led_1',
    ctvUid: 'uid-ctv-safe',
    orderCode: 'TIMESBK001',
    type: 'CREDIT',
    roomNights: 3,
    pointsDelta: 15,
    sourceChannel: 'web',
    internalNote: SECRET_NOTE,
    orderProfit: 900000,
    createdAt: '2026-12-25T08:00:00Z'
  });

  const ctvTok = await mintJwt(edgeAuth, { uid: 'uid-ctv-safe', email: 'ctv.safe@gmail.com', name: 'CTV An Toàn', role: 'ctv' });
  const salesTok = await mintJwt(edgeAuth, { uid: 'u-sa', email: 'salesa@timestravel.vn', name: 'Sales A', role: 'sales' });

  // 1. submit-ticket.js (list_my_pilot_requests + list_my_requests + get_my_request_detail)
  for (const body of [
    { action: 'list_my_pilot_requests' },
    { action: 'list_my_requests' },
    { action: 'get_my_request_detail', requestId: 'TT-LEAK-01' }
  ]) {
    const res = await submitMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ctvTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      }),
      env,
      fetcher: db.fetcher
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(sanitizer.hasForbiddenCtvInternalLeak(json, [SECRET_NOTE, SECRET_NET, SECRET_AUDIT]), false, `Leak in submit-ticket ${body.action}`);
  }

  // 2. ops-orders.js CTV self-read (ctv_list_my_requests + ctv_request_detail) + CTV Bell on reply_ctv_request
  for (const body of [
    { action: 'ctv_list_my_requests' },
    { action: 'ctv_request_detail', requestId: 'REQ_LEAK_CHECK_1' },
    { action: 'ctv_request_detail', requestId: 'TT-LEAK-01' }
  ]) {
    const res = await ordersMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ops-orders', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ctvTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      }),
      env,
      fetcher: db.fetcher
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(sanitizer.hasForbiddenCtvInternalLeak(json, [SECRET_NOTE, SECRET_NET, SECRET_AUDIT]), false, `Leak in ops-orders ${body.action}`);
  }

  // Sales sends reply_ctv_request with internalNote -> CTV bell must have 0 bytes of SECRET_NOTE
  const repRes = await ordersMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'reply_ctv_request',
        requestId: 'REQ_LEAK_CHECK_1',
        availabilityOutcome: 'available',
        publicReply: 'Hạng phòng hiện còn trống nhé anh/chị.',
        internalNote: SECRET_NOTE
      })
    }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(repRes.status, 200);
  const repJson = await repRes.json();
  const ctvNotif = db.getDoc(`ops_notifications/${repJson.ctvNotificationId}`);
  assert.equal(JSON.stringify(ctvNotif).includes(SECRET_NOTE), false);

  // 3. loyalty-ledger.js (ctv_header_summary + ctv_detail) -> 0 bytes leaked & public points intact!
  for (const action of ['ctv_header_summary', 'ctv_detail']) {
    const res = await loyaltyMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/loyalty-ledger', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ctvTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action })
      }),
      env,
      fetcher: db.fetcher
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(sanitizer.hasForbiddenCtvInternalLeak(json, [SECRET_NOTE, SECRET_NET, SECRET_AUDIT]), false, `Leak in loyalty-ledger ${action}`);
    assert.equal(json.summary.usablePoints, 120, 'Public CTV points must stay 100% intact');
    assert.equal(json.summary.tierKey, 'GOLD');
    if (action === 'ctv_detail') {
      assert.equal(json.account.name, 'CTV An Toàn');
      assert.equal(json.orderHistory.length, 1);
      assert.equal(json.orderHistory[0].pointsDelta, 15);
      assert.equal(json.recentNotifications.length, 1, 'Internal-only notification must be stripped');
    }
  }
});

test('v6.9.4 [4/6] urgent_support & feedback_support blocked 400 SUPPORT_REQUEST_NO_BOOKING + quick reply availabilityOutcome & internal-only note', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = makeOccFirestore(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  db.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  db.setDoc('portal_admins/salesa@timestravel.vn', { email: 'salesa@timestravel.vn', name: 'Sales A', staffRole: 'sales', branchCode: 'VPĐN', active: true });

  db.setDoc('portal_support_requests/TT-URGENT-01', {
    id: 'TT-URGENT-01',
    requestId: 'TT-URGENT-01',
    requestCode: 'TT-URGENT-01',
    dataEnv: 'pilot',
    isPilotTest: true,
    requestType: 'urgent_support',
    priority: 'urgent',
    status: 'IN_PROGRESS',
    title: 'Khách cần hỗ trợ giờ nhận phòng',
    assignedSalesEmail: 'salesa@timestravel.vn',
    claimedByEmail: 'salesa@timestravel.vn',
    ctvEmail: 'ctv1@gmail.com',
    publicReplies: [],
    internalNotes: []
  });
  db.setDoc('portal_support_requests/TT-FEEDBACK-01', {
    id: 'TT-FEEDBACK-01',
    requestId: 'TT-FEEDBACK-01',
    requestCode: 'TT-FEEDBACK-01',
    dataEnv: 'pilot',
    isPilotTest: true,
    requestType: 'feedback_support',
    status: 'IN_PROGRESS',
    title: 'Cần bổ sung bảng giá khách sạn',
    assignedSalesEmail: 'salesa@timestravel.vn',
    claimedByEmail: 'salesa@timestravel.vn',
    ctvEmail: 'ctv1@gmail.com',
    publicReplies: [],
    internalNotes: []
  });
  db.setDoc('ops_pilot_ctv_requests/REQ_BOOK_01', {
    requestId: 'REQ_BOOK_01',
    requestCode: 'YC000777',
    dataEnv: 'pilot',
    isPilotTest: true,
    requestKind: 'ROOM_INQUIRY',
    requestType: 'booking_inquiry',
    status: 'Đang xử lý',
    hotelName: 'KS Mẫu Phú Quốc',
    assignedSalesEmail: 'salesa@timestravel.vn',
    claimedBySalesEmail: 'salesa@timestravel.vn',
    ctvEmail: 'ctv1@gmail.com',
    publicReplies: [],
    internalNotes: []
  });

  const salesTok = await mintJwt(edgeAuth, { uid: 'u-sa', email: 'salesa@timestravel.vn', name: 'Sales A', role: 'sales' });
  const call = (payload) => ordersMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),
    env,
    fetcher: db.fetcher
  });

  // Both urgent_support and feedback_support MUST return 400 SUPPORT_REQUEST_NO_BOOKING
  for (const [action, reqId] of [
    ['convert_ctv_request', 'TT-URGENT-01'],
    ['convert_ctv_request_to_order', 'TT-URGENT-01'],
    ['convert_ctv_request', 'TT-FEEDBACK-01'],
    ['convert_ctv_request_to_order', 'TT-FEEDBACK-01']
  ]) {
    const res = await call({ action, requestId: reqId });
    assert.equal(res.status, 400, `${action} on ${reqId} must return 400`);
    const j = await res.json();
    assert.equal(j.error, 'SUPPORT_REQUEST_NO_BOOKING');
  }
  assert.equal(db.listCol('ops_orders').length, 0, 'Support/urgent tickets must NEVER create ops_orders');

  // Quick reply availabilityOutcome='available' updates status to 'Chờ khách chốt' & sends CTV bell
  const rAvail = await (await call({
    action: 'reply_ctv_request',
    requestId: 'REQ_BOOK_01',
    availabilityOutcome: 'available',
    publicReply: 'Hạng Deluxe còn phòng giá tốt ạ.'
  })).json();
  assert.equal(rAvail.ok, true);
  assert.equal(rAvail.availabilityOutcome, 'available');
  assert.equal(rAvail.status, 'Chờ khách chốt');
  assert.equal(rAvail.ctvBellNotified, true);

  // add_ctv_request_internal_note saves internalNote ONLY and fires ZERO CTV bell
  const rInt = await (await call({
    action: 'add_ctv_request_internal_note',
    requestId: 'REQ_BOOK_01',
    internalNote: 'Chưa giữ phòng, chờ CTV xác nhận.'
  })).json();
  assert.equal(rInt.ok, true);
  assert.equal(rInt.publicReplySaved, false);
  assert.equal(rInt.internalNoteSaved, true);
  assert.equal(rInt.ctvBellNotified, false);
});

test('v6.9.4 [5/6] OpsCtvRequestsView DOM: 3 KPIs, 4 non-overlapping type tabs, merged filter bar, inline quick buttons, 409 toast refresh & Detail view', withDom(async (win, doc) => {
  const { renderOpsCtvRequestsView, computeCtvRequestTypeCounts } = await importEsm('src', 'views', 'ops', 'OpsCtvRequestsView.js');

  const sampleItems = [
    {
      requestId: 'req_urgent_1',
      requestCode: 'TT-000102',
      requestType: 'urgent_support',
      priority: 'urgent',
      status: 'NEW',
      title: 'Khách cần hỗ trợ giờ nhận phòng',
      ctvName: 'CTV Minh Anh',
      relatedOrderCode: 'TIMESBK-MAU',
      note: 'Khách đến sớm, nhờ kiểm tra hỗ trợ nhận phòng trước giờ.',
      createdAt: '2026-12-25T09:18:00Z'
    },
    {
      requestId: 'req_book_claimed',
      requestCode: 'YC000001',
      requestType: 'booking_inquiry',
      requestKind: 'ROOM_INQUIRY',
      status: 'Chờ khách chốt',
      hotelName: 'KS mẫu Đà Nẵng',
      roomName: 'Deluxe Twin',
      checkIn: '2026-12-27',
      checkOut: '2026-12-29',
      adults: 2,
      ctvName: 'CTV An Nhiên',
      guestRepName: 'Khách mẫu',
      quoteCode: 'BG000128',
      claimedByEmail: 'salesa@timestravel.vn',
      claimedByName: 'Sales A',
      assignedSalesEmail: 'salesa@timestravel.vn',
      assignedSalesName: 'Sales A',
      publicReplies: [{ body: 'Dạ, em đã tiếp nhận và đang kiểm tra phòng.', authorName: 'Sales A', createdAt: '2026-12-25T09:07:00Z' }],
      internalNotes: [{ body: 'Chưa giữ phòng. Chờ CTV xác nhận trước khi tạo booking.' }],
      note: 'Nhờ kiểm tra phòng Deluxe Twin ngày 27-29/12.',
      createdAt: '2026-12-25T09:05:00Z'
    },
    {
      requestId: 'req_fb_claimed',
      requestCode: 'TT-000103',
      requestType: 'feedback_support',
      status: 'Đang xử lý',
      title: 'Cần bổ sung bảng giá khách sạn',
      supportTypeLabel: 'Cần bổ sung bảng giá khách sạn',
      ctvName: 'Đại lý Bình Minh',
      ownerTeam: 'product',
      ownerLabel: 'Phòng Sản phẩm',
      claimedByEmail: 'product@timestravel.vn',
      claimedByName: 'Phòng Sản phẩm',
      isOverdue30m: true,
      note: 'Mình muốn Times bổ sung giá khách sạn này cho kỳ nghỉ tháng 1/2027.',
      internalNotes: [{ body: 'Kiểm nguồn giá hợp lệ trước khi đăng web.' }],
      createdAt: '2026-12-25T08:40:00Z'
    },
    {
      requestId: 'req_book_2',
      requestCode: 'REQ-A1B2C3D4',
      requestType: 'booking_inquiry',
      requestKind: 'CONFIRM_BOOKING',
      status: 'Đang xử lý',
      hotelName: 'Khách sạn mẫu Phú Quốc',
      roomName: '2 phòng',
      ctvName: 'CTV Hà My',
      claimedByEmail: 'salesb@timestravel.vn',
      claimedByName: 'Sales B',
      assignedSalesEmail: 'salesb@timestravel.vn',
      assignedSalesName: 'Sales B',
      createdAt: '2026-12-25T09:10:00Z'
    }
  ];

  // Verify non-overlapping 3-type count math: 2 + 1 + 1 === 4
  const counts = computeCtvRequestTypeCounts(sampleItems);
  assert.equal(counts.all, 4);
  assert.equal(counts.booking_inquiry, 2);
  assert.equal(counts.urgent_support, 1);
  assert.equal(counts.feedback_support, 1);
  assert.equal(counts.booking_inquiry + counts.urgent_support + counts.feedback_support, counts.all);

  // Part A: Manager view (assignee filter visible) + 409 ALREADY_CLAIMED_BY_SALES toast & auto-update + inline composer + detail views
  const toasts = [];
  let reloadCount = 0;
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const handle = renderOpsCtvRequestsView(host, {
    doc,
    actor: { email: 'mgr@timestravel.vn', name: 'Quản lý', staffRole: 'manager', isManager: true },
    requests: sampleItems,
    client: {
      async claimCtvRequest() {
        const err = new Error('Yêu cầu đã được Sales Hương tiếp nhận.');
        err.status = 409;
        err.code = 'ALREADY_CLAIMED_BY_SALES';
        err.payload = {
          ok: false,
          error: 'ALREADY_CLAIMED_BY_SALES',
          claimedByName: 'Sales Hương',
          claimedByEmail: 'huong@timestravel.vn',
          message: 'Yêu cầu đã được Sales Hương tiếp nhận.'
        };
        throw err;
      },
      async respondCtvRequest(payload) {
        return { ok: true, status: 'Chờ khách chốt', payload };
      }
    },
    onToast(msg, type) { toasts.push({ msg, type }); },
    onReload() { reloadCount += 1; }
  });

  // 1. 3 KPI cards
  assert.equal(host.querySelectorAll('[data-ctv-kpi]').length, 3);
  assert.ok(host.querySelector('[data-ctv-kpi="actionable"]').textContent.includes('Cần xử lý'));
  assert.ok(host.querySelector('[data-ctv-kpi="unassigned"]').textContent.includes('Chưa tiếp nhận'));
  assert.ok(host.querySelector('[data-ctv-kpi="overdue_30m"]').textContent.includes('Quá 30 phút'));

  // 2. 4 Type tabs with non-overlapping counts
  assert.equal(host.querySelectorAll('[data-ctv-type-tab]').length, 4);
  assert.equal(host.querySelector('[data-ctv-type-tab="all"]').getAttribute('data-ctv-type-count'), '4');
  assert.equal(host.querySelector('[data-ctv-type-tab="booking_inquiry"]').getAttribute('data-ctv-type-count'), '2');
  assert.equal(host.querySelector('[data-ctv-type-tab="urgent_support"]').getAttribute('data-ctv-type-count'), '1');
  assert.equal(host.querySelector('[data-ctv-type-tab="feedback_support"]').getAttribute('data-ctv-type-count'), '1');

  // 3. Merged filter bar: 1 search + 1 status select + 1 assignee select (enabled for Manager)
  assert.equal(host.querySelectorAll('[data-ctv-unified-search="1"]').length, 1);
  assert.equal(host.querySelectorAll('[data-ctv-status-select="1"]').length, 1);
  const mgrAssigneeSel = host.querySelector('[data-ctv-assignee-select="1"]');
  assert.ok(mgrAssigneeSel && !mgrAssigneeSel.hidden && !mgrAssigneeSel.disabled);

  // 4. Inline row quick buttons:
  //    - Unclaimed urgent_support has "Nhan & phan hoi" -> clicking gets 409 -> toast shows Sales Huong & row auto-updates
  const urgentRow = host.querySelector('[data-ctv-request-id="req_urgent_1"]');
  const claimBtn = urgentRow.querySelector('[data-action="claim-ctv-request"]');
  assert.equal(claimBtn.textContent.trim(), 'Nhận & phản hồi');
  claimBtn.click();
  await tick(30);
  assert.ok(toasts.some((t) => t.msg.includes('Sales Hương')), '409 toast must show claiming Sales name');
  assert.ok(reloadCount >= 1, '409 must trigger row refresh');
  assert.equal(host.querySelector('[data-ctv-row-owner="req_urgent_1"]').textContent.trim(), 'Sales Hương');

  //    - Claimed booking_inquiry has 4 quick buttons (Con phong / Het phong / Co thay doi / Phan hoi) -> opens inline composer
  const bookRow = host.querySelector('[data-ctv-request-id="req_book_claimed"]');
  assert.ok(bookRow.querySelector('[data-quick-outcome="available"]').textContent.includes('Còn phòng'));
  assert.ok(bookRow.querySelector('[data-quick-outcome="sold_out"]').textContent.includes('Hết phòng'));
  assert.ok(bookRow.querySelector('[data-quick-outcome="changed"]').textContent.includes('Có thay đổi'));
  assert.ok(bookRow.querySelector('[data-quick-outcome="custom"]').textContent.includes('Phản hồi'));
  bookRow.querySelector('[data-quick-outcome="available"]').click();
  const inlineBox = host.querySelector('[data-ctv-inline-composer="req_book_claimed"]');
  assert.ok(inlineBox, 'Clicking Con phong must open inline quick-reply composer right inside row');
  assert.ok(inlineBox.querySelector('[data-field="publicReply"]').value.includes('còn phòng'));
  assert.equal(inlineBox.querySelector('[data-action="submit-ctv-reply"]').textContent.trim(), 'Gửi phản hồi CTV');

  //    - Claimed feedback_support has "Phan hoi ngay" and ZERO "Tao booking" button
  const fbRow = host.querySelector('[data-ctv-request-id="req_fb_claimed"]');
  assert.equal(fbRow.querySelector('[data-quick-reply="support"]').textContent.trim(), 'Phản hồi ngay');
  assert.equal(fbRow.querySelector('[data-action="convert-ctv-to-booking"]'), null, 'Feedback/support row must NOT render Tao booking');

  // 5. Detail view for feedback_support: yellow internal notes box + "Hoan tat yeu cau" + "Khong sinh booking" + ZERO "Tao booking"
  fbRow.querySelector('[data-action="open-ctv-request-detail"]').click();
  const fbDetail = host.querySelector('[data-ctv-detail-view="req_fb_claimed"]');
  assert.ok(fbDetail);
  const intBox = fbDetail.querySelector('[data-ctv-internal-notes-box="1"]');
  assert.ok(intBox && intBox.textContent.includes('Ghi chú nội bộ · CTV không thấy'));
  assert.ok(intBox.querySelector('[data-action="toggle-add-internal-note"]').textContent.includes('Thêm ghi chú +'));
  assert.equal(fbDetail.querySelector('[data-action="convert-ctv-to-booking"]'), null, 'Support detail must NEVER show Tao booking');
  const resolveBtn = fbDetail.querySelector('[data-action="detail-resolve-request"]');
  assert.ok(resolveBtn && resolveBtn.textContent.includes('Hoàn tất yêu cầu'));
  assert.ok(fbDetail.textContent.includes('Không sinh booking'));

  // Back to list & open booking_inquiry detail -> DOES have "Tao booking"
  host.querySelector('[data-action="back-to-ctv-list"]').click();
  host.querySelector('[data-ctv-request-id="req_book_claimed"] [data-action="open-ctv-request-detail"]').click();
  const bkDetail = host.querySelector('[data-ctv-detail-view="req_book_claimed"]');
  assert.ok(bkDetail.querySelector('[data-action="convert-ctv-to-booking"]'), 'Booking detail must show Tao booking');
  handle.destroy();

  // Part B: Normal Sales -> assignee dropdown is hidden & locked
  const hostSales = doc.createElement('div');
  doc.body.appendChild(hostSales);
  const salesHandle = renderOpsCtvRequestsView(hostSales, {
    doc,
    actor: { email: 'salesa@timestravel.vn', name: 'Sales A', staffRole: 'sales', isSales: true },
    requests: [sampleItems[1]]
  });
  const salesAssigneeSel = hostSales.querySelector('[data-ctv-assignee-select="1"]');
  assert.equal(salesAssigneeSel.hidden, true, 'Sales must have assignee filter hidden');
  assert.equal(salesAssigneeSel.disabled, true, 'Sales must have assignee filter locked');
  salesHandle.destroy();
}));

test('v6.9.4 [6/6] Hygiene: Zero Unicode Emoji and Zero External CDN across all 6 owned files', () => {
  const ownedFiles = [
    'src/views/ops/OpsCtvRequestsView.js',
    'src/views/ops/OpsOrderListView.js',
    'functions/api/ops-orders.js',
    'functions/api/submit-ticket.js',
    'functions/api/loyalty-ledger.js',
    'tests/v694_ctv_requests_3types_isolation.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const src = readText(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Disallowed Unicode Emoji found in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `Disallowed External CDN URL found in ${rel}`);
  }
});

test('v6.9.4 [7/7] Verifier QA Regression: Support RBAC blocks Sales A respond/resolve/claim on Sales B ticket + Pilot overlay preserves replies/notes + Detail dropdowns call updateCtvRequestMeta', async (t) => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');
  const { renderOpsCtvRequestsView } = await importEsm('src', 'views', 'ops', 'OpsCtvRequestsView.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = makeOccFirestore(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  db.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  db.setDoc('portal_admins/salesa@timestravel.vn', { email: 'salesa@timestravel.vn', name: 'Sales A', staffRole: 'sales', branchCode: 'VPĐN', active: true });
  db.setDoc('portal_admins/salesb@timestravel.vn', { email: 'salesb@timestravel.vn', name: 'Sales B', staffRole: 'sales', branchCode: 'VPĐN', active: true });
  db.setDoc('portal_admins/mgr@timestravel.vn', { email: 'mgr@timestravel.vn', name: 'Manager', staffRole: 'manager', branchCode: 'VPĐN', canViewAllBranches: true, active: true });

  // Ticket assigned to Sales B via assignedOwnerEmail (not yet claimedByEmail)
  db.setDoc('portal_support_requests/TT-SALESB-1', {
    id: 'TT-SALESB-1',
    requestId: 'TT-SALESB-1',
    requestCode: 'TT-SALESB-1',
    dataEnv: 'pilot',
    isPilotTest: true,
    requestType: 'urgent_support',
    status: 'NEW',
    assignedOwnerEmail: 'salesb@timestravel.vn',
    assignedOwnerName: 'Sales B',
    ctvEmail: 'ctv@gmail.com',
    publicReplies: [],
    internalNotes: [],
    createdAt: '2026-12-25T08:00:00Z'
  });

  // Legacy portal_orders doc in Pilot mode to test overlay preservation (zero wipe!)
  db.setDoc('portal_orders/PO_PILOT_OV_1', {
    requestId: 'PO_PILOT_OV_1',
    requestCode: 'YC000777',
    requestKind: 'ROOM_INQUIRY',
    status: 'Mới nhận',
    hotelName: 'Bliss Hội An',
    ctvEmail: 'ctv@gmail.com',
    createdAt: '2026-12-25T08:00:00Z'
  });

  const salesATok = await mintJwt(edgeAuth, { uid: 'u-sa', email: 'salesa@timestravel.vn', name: 'Sales A', role: 'sales' });
  const salesBTok = await mintJwt(edgeAuth, { uid: 'u-sb', email: 'salesb@timestravel.vn', name: 'Sales B', role: 'sales' });
  const mgrTok = await mintJwt(edgeAuth, { uid: 'u-mgr', email: 'mgr@timestravel.vn', name: 'Manager', role: 'manager' });

  const callAs = (tok, payload) => ordersMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),
    env,
    fetcher: db.fetcher
  });

  // A. Sales A MUST be blocked from claiming (409), responding (403) or resolving (403) Sales B's support ticket!
  const claimHijack = await callAs(salesATok, { action: 'claim_support', requestId: 'TT-SALESB-1' });
  assert.equal(claimHijack.status, 409, 'Sales A must get 409 ALREADY_CLAIMED_BY_SALES on Sales B assignedOwnerEmail');
  const respondHijack = await callAs(salesATok, { action: 'respond_support', requestId: 'TT-SALESB-1', publicReply: 'hijack' });
  assert.equal(respondHijack.status, 403, 'Sales A must get 403 FORBIDDEN on respond_support for Sales B ticket');
  const resolveHijack = await callAs(salesATok, { action: 'resolve_support', requestId: 'TT-SALESB-1', publicReply: 'hijack close' });
  assert.equal(resolveHijack.status, 403, 'Sales A must get 403 FORBIDDEN on resolve_support for Sales B ticket');
  assert.equal(db.getDoc('portal_support_requests/TT-SALESB-1').publicReplies.length, 0, 'Hijack attempt must write zero replies');

  // Sales B (owner) succeeds respond_support (200) & Manager succeeds resolve_support (200)
  assert.equal((await callAs(salesBTok, { action: 'respond_support', requestId: 'TT-SALESB-1', publicReply: 'Sales B phan hoi hop le' })).status, 200);
  assert.equal((await callAs(mgrTok, { action: 'resolve_support', requestId: 'TT-SALESB-1', publicReply: 'Manager chot' })).status, 200);

  // B. Pilot portal_orders: claim_and_reply persists replies/notes in overlay AND update_ctv_request_meta NEVER wipes them!
  const claimAndReply = await callAs(salesATok, {
    action: 'claim_and_reply',
    requestId: 'PO_PILOT_OV_1',
    publicReply: 'Con phong gia tot',
    internalNote: 'Gia net 2tr'
  });
  assert.equal(claimAndReply.status, 200);

  const metaUpd = await callAs(mgrTok, {
    action: 'update_ctv_request_meta',
    requestId: 'PO_PILOT_OV_1',
    status: 'Chờ khách chốt',
    assignedSalesEmail: 'salesb@timestravel.vn',
    assignedSalesName: 'Sales B'
  });
  assert.equal(metaUpd.status, 200);

  const ovDoc = db.getDoc('ops_idempotency/req_reply__pilot__PO_PILOT_OV_1');
  assert.ok(ovDoc, 'Pilot reply overlay doc must exist');
  assert.equal(ovDoc.publicReplies.length, 1, 'update_ctv_request_meta MUST NOT wipe publicReplies');
  assert.equal(ovDoc.publicReplies[0].body, 'Con phong gia tot');
  assert.equal(ovDoc.internalNotes.length, 1, 'update_ctv_request_meta MUST NOT wipe internalNotes');
  assert.equal(ovDoc.internalNotes[0].body, 'Gia net 2tr');
  assert.equal(ovDoc.status, 'Chờ khách chốt');
  assert.equal(ovDoc.assignedSalesEmail, 'salesb@timestravel.vn');

  // C. OpsCtvRequestsView Detail dropdowns (detailStatus & detailAssignee) invoke updateCtvRequestMeta
  await withDom(async (win, doc) => {
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const metaCalls = [];
    const handle = renderOpsCtvRequestsView(host, {
      doc,
      actor: { email: 'mgr@timestravel.vn', name: 'Manager', staffRole: 'manager', isManager: true },
      initialRequestId: 'req_meta_1',
      requests: [
        {
          requestId: 'req_meta_1',
          requestCode: 'YC000901',
          requestType: 'booking_inquiry',
          hotelName: 'Bliss Hội An',
          ctvName: 'CTV Minh',
          assignedSalesEmail: 'salesa@timestravel.vn',
          assignedSalesName: 'Sales A',
          status: 'Đang xử lý',
          createdAt: '2026-12-25T08:00:00Z'
        },
        {
          requestId: 'req_meta_2',
          requestCode: 'YC000902',
          requestType: 'booking_inquiry',
          hotelName: 'Shilla Monogram',
          ctvName: 'CTV Lan',
          assignedSalesEmail: 'salesb@timestravel.vn',
          assignedSalesName: 'Sales B',
          status: 'Đang xử lý',
          createdAt: '2026-12-25T08:10:00Z'
        }
      ],
      client: {
        updateCtvRequestMeta: async (payload) => {
          metaCalls.push(payload);
          return { ok: true, ...payload };
        }
      }
    });

    const statusSel = host.querySelector('[data-field="detailStatus"]');
    assert.ok(statusSel && !statusSel.disabled);
    statusSel.value = 'Hoàn tất';
    statusSel.dispatchEvent(new win.Event('change', { bubbles: true }));
    await tick(20);
    assert.equal(metaCalls.length, 1);
    assert.equal(metaCalls[0].requestId, 'req_meta_1');
    assert.equal(metaCalls[0].status, 'Hoàn tất');

    const assigneeSel = host.querySelector('[data-field="detailAssignee"]');
    assert.ok(assigneeSel && !assigneeSel.disabled);
    assigneeSel.value = 'salesb@timestravel.vn';
    assigneeSel.dispatchEvent(new win.Event('change', { bubbles: true }));
    await tick(20);
    assert.equal(metaCalls.length, 2);
    assert.equal(metaCalls[1].assignedSalesEmail, 'salesb@timestravel.vn');
    handle.destroy();
  })(t);
});
